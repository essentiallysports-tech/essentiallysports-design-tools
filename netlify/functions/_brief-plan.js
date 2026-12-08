'use strict';
// Design from a brief, AI-first (owner 2026-11-30: "Every brief will be
// different; we need to adapt it through AI. That is the whole purpose.").
//
// ONE "understand the brief" call on the best model (aiCall, feature
// brief-design-plan = reason tier, with the FrameUp context pack and every
// template's fields and limits) reads ANY brief: a Google Doc paste, a Slack
// line, labels ("Headline:", "Left:", "Cover:"), photo notes ("(pic left: X)"),
// multi-post docs ("Post 2 / Cover: … / SLIDE 1 - …"), Q&A, tables, prose.
// It returns a design plan:
//   copy          every text the person wrote that should appear, exactly as
//                 written, each with its role (headline, subhead, bullet, left,
//                 right, quote, speaker, stat, caption, title, text) and slide
//   instructions  labels, photo directives, layout / colour wishes, notes:
//                 NEVER printed
//   structure     the data shape; posts -> slides (slide 1 = the cover)
//   slides        per carousel slide: 2-3 designs (template + filled fields +
//                 the copy ids each holds + why) for slide 1, the best one
//                 (and at most one alternative) for the later slides
//   research      facts to look up (non-empty: the research path runs)
//   photos        per slot: who and what moment
//
// Code then only VALIDATES hard constraints against the AI's own plan (it
// never rewrites the mapping from the raw brief lines):
//   - every copy item is an exact substring of the brief (else it is not copy);
//   - every copy item a design says it holds is on it word for word, and no
//     copy line of that slide is dropped (captions and speakers excepted);
//   - no instruction text (or a "Label:" prefix) is printed;
//   - the template's field limits, the ES brand lint and sourced numbers
//     (brief-design.js checkOption) and a card fit estimate (no overflow).
// What fails goes back to the model ONCE with the exact problems (repair);
// what still fails is left out. The regex readers (frameup-brief-core.js
// readAsk) are only a hint in the prompt and the no-AI fallback.
const CORE = require('../../frameup-brief-core.js');
const RULES = require('../../frameup-rules.js');
// The brief's structure read by code (sections, directions, X links, tables):
// a hint the model must respect, and the yardstick the plan is checked against.
const STRUCT = require('./_brief-structure.js');

// A carousel holds 10 slides (shared contract: FrameUpRules.LIST.maxSlides on the page).
const MAX_SLIDES = STRUCT.MAX_SLIDES;
// Model notes: at most this many reach the person (plain, true, only when they must act or know).
const MAX_NOTES = 2;
const ROLES = ['headline', 'subhead', 'bullet', 'left', 'right', 'quote', 'speaker', 'stat', 'caption', 'title', 'text', 'name'];
// Roles that must be on the slide's design (a caption goes with the post; a
// quote template may show no speaker).
const REQUIRED_ROLES = new Set(['headline', 'subhead', 'bullet', 'left', 'right', 'quote', 'stat', 'title', 'text']);
// Each template slot takes copy of these roles only (QA 2026-11-30: "Pick
// No. 5, Clippers" was printed as a QUOTE on the Two-Person Quote). A path
// ending in "*" covers every item of a list. Slots not listed take any role.
const SLOT_ROLES = {
  quote: { 'lines': ['quote'] },
  'long-quote': { text: ['quote'] },
  // (A quote-card heading may echo the quote's own words: "I HAVE A BLACK MOTHER".)
  'quote-card': { quote: ['quote', 'headline', 'title', 'subhead'] },
  'double-entity-quote': { 'a.quote': ['quote'], 'b.quote': ['quote'], 'a.name': ['speaker', 'name', 'left'], 'b.name': ['speaker', 'name', 'right'] },
  'stats-single-ent': { 'stats': ['stat'], headline: ['headline', 'title', 'name', 'subhead'] },
  'stats-double-ent': { 'a.stats': ['stat', 'left'], 'b.stats': ['stat', 'right'], headline: ['headline', 'title', 'subhead'], 'a.name': ['name', 'left', 'speaker'], 'b.name': ['name', 'right', 'speaker'] },
  'player-stat-line': { stats: ['stat'] },
  'team-record': { record: ['stat', 'headline', 'text'] },
  'asap-template-1': { title: ['headline', 'title', 'subhead'] },
  'stat-table': { title: ['headline', 'title', 'subhead'], 'rows.stats': ['stat'] },
  'bullets-photo': { title: ['headline', 'title', 'subhead'], bullets: ['bullet', 'text', 'subhead', 'stat'] },
  'three-up': { title: ['headline', 'title', 'subhead'] },
  'power-rankings': { title: ['headline', 'title', 'subhead'] },
};

// Same text, ignoring case, spacing, curly quotes and dash styles.
const norm = text => String(text ?? '').normalize('NFKC')
  .replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―−]/g, '-')
  .replace(/\s+/g, ' ').trim().toLowerCase();
// Words only (for slot checks that may split a line: "Age 19" -> 19 | AGE).
const squash = text => ` ${norm(text).replace(/[^a-z0-9]+/g, ' ').trim()} `;
const wordsOf = text => squash(text).trim().split(' ').filter(Boolean);
// A NAME compared across spellings: accents folded ("Jokić" = "Jokic"). Live
// zoo 2026-12-01 (versus-colon): the plan named "Nikola Jokić" while the brief
// wrote "Jokic:"; squash cut the ć ("joki"), so the side label went unseen and
// the side's name was dropped. Only for names: copy stays word for word.
const unaccent = text => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
const nameKey = text => squash(unaccent(text));
const nameWords = text => nameKey(text).trim().split(' ').filter(Boolean);

function stringsIn(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach(item => stringsIn(item, out));
  else if (value && typeof value === 'object') Object.values(value).forEach(item => stringsIn(item, out));
  return out;
}

// ─── The prompt ────────────────────────────────────────────────────────────
function systemPrompt(workspace, generateShapes = {}) {
  const values = Object.keys(CORE.templatesFor(workspace));
  const has = id => values.includes(id);
  // Template choice by what the slide holds (only ids this editor has).
  const picks = [
    `a quote with its speaker -> ${has('quote-card') ? 'quote-card (the quote, the speaker, 1-2 photos, an optional headline)' : 'long-quote'}${has('quote-card') ? ', or long-quote for the quote alone' : ''}; two people quoted against each other -> double-entity-quote`,
    'a headline with 1-4 points about one person -> bullets-photo; a headline with 5-6 points or dated moments -> asap-template-1',
    `a pasted table or ranking -> listicle-type-1 only when every row has a name + exactly 2 values / listicle-type-2 when each row has a name + ONE value (that value is the row's subtitle, as written, marks such as "*" kept) or no value / stat-table (2-5 players x 1-4 short stat columns); keep the table's own rank text ("T-1"); a highlight wish on a row -> fields.highlight {"row": "<that row's name exactly as printed>", "color": "<the colour asked for>"}`,
    'a short list of bare names, one a line (3-10 teams or people, no sentences) -> listicle-type-2 (one row a name, subtitle empty: each row gets the team\'s logo or the person\'s headshot), never the bullet card',
    has('multi-panel') ? 'grouped sections (a short header and its own lines, 2-4 times: trade packages, landing spots, team-by-team facts) -> multi-panel' : 'grouped sections -> three-up only when each group fits a name and a short caption, else fit "none"',
    has('bracket') ? 'a seeded playoff bracket -> bracket (it may run over 2 slides)' : 'a seeded playoff bracket -> fit "none" (FrameUp lays it out)',
    has('question') ? 'a closing question or call to action in the person\'s words -> question' : 'a closing question -> cover (its words as pills) when it fits',
    'only X posts -> twitter-quote (1) / twitter-multi (2-3)',
  ];
  return [
    `You are the senior designer-editor at EssentiallySports (ES). A teammate pasted a brief into the FrameUp ${CORE.WORKSPACES[workspace]} editor. Briefs come in every shape: Google Doc pastes, Slack one-liners, labelled fields, photo notes, multi-post docs, Q&A, tables, emoji, prose. Read it like an experienced editor, then plan the design.`,
    '',
    'STEP 1. Separate COPY from INSTRUCTIONS (directions).',
    '- copy = the words the person wants ON the design, exactly as they wrote them (same words, same order, same marks such as a trailing "*"; you may not fix, shorten or reword them). Give each its role: headline, subhead, bullet, left (a left-side item of a comparison), right, name (a person or side named in the copy), quote (words someone actually SAID), speaker, stat, caption (post caption, not on the design), title (a list title), text. A slot only takes copy of its own kind: a quote slot only a quote, a stat slot only a stat; never print a fact as a quote.',
    '- instructions (directions) = everything that tells the designer what to do and is NEVER printed: slide and section labels ("Headline:", "Left:", "Cover:", "COVER:", "Cover Slide", "SLIDE 2 –", "Slide 3:", "POST 2", "Title:", "Bullets:", "Caption:"), photo notes ("(pic left: X)", "Image- X", "PHOTO OF THE TWO OF THEM (CELEBRATING)", "(image of A and B)", "use a celebration photo"), highlight and colour wishes ("(Highlight X in Green)"), "Reference" lines (with or without a link), design notes ("The layout should…", "these slides should read as one piece"), and requests for facts the brief does not give ("pull their latest numbers", "find a quote from him": a gap for research, never printed). A label is not part of the copy that follows it: "Headline: June 2026" -> the headline is "June 2026". After a bare "Reference" line, the lines that follow are still copy unless they tell the designer what to do.',
    '- HONOUR the directions: a photo note fills "photos" for that slide with EVERY person it names (two people -> two photo entries), and its mood ("CELEBRATING", "dejected") in "moment"; "both" means the two people the slide is about. A highlight wish becomes fields.highlight on a table template. A design note shapes your template choice (it is never printed).',
    '- Names in a photo note are WHO the photo shows. They may also label a side of a comparison when the copy needs it (a side\'s name field), but the note itself is never printed.',
    '',
    'STEP 2. The structure.',
    `- FrameUp reads the brief's sections for you (below the brief): slide N is the N-th section in order, whatever its label says ("Cover", "SLIDE 2", "Slide 3:", "POST 2" headers). Plan exactly those slides: one slide per section, never merged, never dropped, never reordered, at most ${MAX_SLIDES}. Copy for slide N comes only from slide N's own text. A single pasted section (for example only "Slide 3") is one post: it is slide 1. Never write a note about slide numbers or labels.`,
    '- A slide FrameUp marks as X posts only: design it as twitter-quote (1 post) or twitter-multi (2-3 posts); its headline is the slide\'s own title when it has one of 22 characters or less, else empty (FrameUp puts a longer title on its own card before the posts). The posts themselves come from the links.',
    '- A section FrameUp marks as "may fill 2 carousel slides" (a bracket, or a design note asking for two slides): you may give it two slides, both with that section\'s "n", the second with "part": 2; between them they hold every line once. No other section is ever split by you.',
    '- Left / Right blocks = a two-person (or two-team) comparison: a template that shows two sides side by side. Never one list that prints "LEFT:" and "RIGHT:".',
    '- ANY two-sided brief is structure "comparison", whatever its side labels: Left / Right, Left side / Right side, Player A / Player B, Team 1 / Team 2, Option A / B, "X vs Y" followed by a line per name ("X: …", "Y: …"), and Before / After or Then / Now (a two-state contrast of one subject). Stats or name + stat lines do not make it a stats post: two sides stay two sides.',
    '- In a comparison each side\'s own lines are copy with role "left" / "right": only the words after the side label, verbatim ("Player A: Ja\'Marr Chase - 1,708 yards" -> side name "Ja\'Marr Chase", left copy "1,708 yards"; "Jokic: 26.4 PPG, 12.4 RPG" -> side "Jokic", left copy "26.4 PPG, 12.4 RPG"; "Before: an only child" -> side "Before", left copy "an only child"). The side labels ("Left:", "Left side:", "Player A:", "Jokic:", "Before:") are instructions: no copy line starts with one. Give "sides" (one entry per side: its name as the brief names it; person false for a state such as Before / After) and one photo per person side (slot left / right, one person each); a two-state contrast of one person has one main photo of that person.',
    '- A photo\'s "who" is the person\'s full name as the ES Image Pool captions it, even when the brief uses a surname or a nickname ("Jokic" -> "Nikola Jokic", "SGA" -> "Shai Gilgeous-Alexander"); the copy keeps the brief\'s own words.',
    '',
    'STEP 3. Designs. For slide 1 give 2-3 designs with DIFFERENT templates that can each hold ALL of that slide\'s copy within the hard limits below (1 only when truly nothing else fits). For each later slide give the best design (one alternative at most). Each design holds every copy line of its slide word for word (only casing and line breaks may change; a stat line may be split into its value and label, e.g. "Age 19" -> {"value": "19", "label": "AGE"}). Every printed field comes from that slide\'s copy: never add a column, a row, a team, a label or a line the brief does not have (a table keeps exactly its own columns and every row). If no template holds the copy as written, set fit "none" (FrameUp designs a new layout for that slide) rather than cut a line or invent one. No text may overflow: if the copy is long, choose the template that fits it.',
    '- Pick the template that matches what the slide holds, and vary them across a carousel when the content allows (a carousel of only bullet cards is dull):',
    ...picks.map(line => `  - ${line}`),
    '- stats-double-ent (Head-to-Head Stats) and double-entity-quote (Two-Person Quote) show the two people side by side (a photo of each can be placed); the bullet card (asap-template-1) shows one photo.',
    '- stat-table shows 2-5 players\' rows with a headshot each, three-up shows 2-4 players with a photo each (FrameUp finds those photos by name), power-rankings shows a whole league as a logo grid, bullets-photo shows a headline, 1-4 points and one photo.',
    '- "fit" per slide: "good" when a design holds the copy AND its structure (two sides stay two sides, a quote stays a quote, groups stay groups); "partial" when the closest template holds the words but loses the structure (e.g. two players\' facts merged into one list); "none" when nothing holds it. For partial / none, FrameUp designs a NEW layout for that slide from your copy and photos, so give only designs that honestly fit (or none).',
    '',
    'Templates (ids, exact field shapes; character limits are hard limits):',
    CORE.promptTemplates(workspace, values, generateShapes),
    '',
    'Rules:',
    ...RULES.VOICE.map(line => `- ${line}`),
    '- Facts, names, numbers and quotes come ONLY from the brief, the X posts or the facts given. Never invent or round a number, and never add a name or a team the brief does not give.',
    '- research: list the facts you would need to look up (a current ranking, this season\'s numbers, an exact quote) ONLY when the brief asks for something it does not give; then designs may be empty. When the brief gives the copy (a table, a list, written slides), research is [].',
    '- Every field is finished copy: never a placeholder, "TBD", or a note to the editor.',
    `- notes: at most ${MAX_NOTES}, in plain words, only when the teammate must act or know something (what was left out and why). Never about slide numbers, labels, links, posts or how you read the brief.`,
    '',
    'Reply with JSON only, this shape:',
    '{"structure": "single|carousel|comparison|list|quote|stats|story|ask", "posts": 1, "post": 1, "subject": "main person or team, as named", "sport": "NFL|NBA|WNBA|… or empty", "team": "full team name or empty",',
    ' "copy": [{"id": "c1", "slide": 1, "role": "headline", "text": "exact words"}],',
    ' "instructions": [{"text": "exact instruction text", "kind": "label|photo|layout|colour|note|reference"}],',
    ' "photos": [{"slide": 1, "slot": "main|left|right", "who": "full name", "team": "the team or school to look for them with (helps find the photo), or empty", "moment": "short"}],',
    ' "sides": [{"slide": 1, "side": "left|right", "name": "the side as the brief names it (a comparison only, else [])", "person": true}],',
    ' "research": [],',
    ' "slides": [{"n": 1, "part": 1, "shape": "comparison", "fit": "good|partial|none", "designs": [{"template": "<id>", "layout": "<layout id if listed>", "uses": ["c1", "c2"], "why": "max 140 chars, a finished statement", "fields": {...}}]}],',
    ' "notes": []}',
  ].join('\n');
}

// A compact read from the code (a hint, never the answer).
function hintOf(brief) {
  try {
    const ask = CORE.readAsk(brief);
    const parts = [];
    if (ask.sections?.length) parts.push(`${ask.sections.length} "SLIDE" header(s)`);
    if (ask.table) parts.push(`a table of ${ask.table.rows?.length || 0} rows`);
    if (ask.quotes?.length) parts.push(`${ask.quotes.length} quote(s)`);
    if (ask.stats?.length) parts.push(`${ask.stats.length} stat(s)`);
    return parts.length ? `A quick code read (a hint only; it can be wrong): ${parts.join(', ')}.` : '';
  } catch (error) {
    return '';
  }
}

// skeleton (optional): the code's structure read (_brief-structure.js
// readSkeleton); tweets: the fetched X posts ({ url, authorName, handle, text }).
function userPrompt({ brief, facts = '', tweets = [], ownPhoto = false, skeleton = null }) {
  const byUrl = tweetMap(tweets);
  const placed = new Set((skeleton?.slides || []).flatMap(s => s.tweets));
  const loose = tweets.filter(t => t && !placed.has(t.link || t.url));
  return [
    hintOf(brief),
    ownPhoto ? 'The teammate attached their own photo: it fills the main photo slot.' : '',
    `Brief (between the lines):\n-----\n${brief}\n-----`,
    skeleton ? STRUCT.promptBlock(skeleton, byUrl) : '',
    loose.length ? `X posts linked:\n${loose.map((t, i) => `${i + 1}. ${t.authorName} (@${t.handle}): ${String(t.text || '').slice(0, 280)}`).join('\n')}` : '',
    facts ? `ES facts you may use:\n${facts}` : '',
  ].filter(Boolean).join('\n\n');
}
const tweetMap = tweets => new Map((tweets || []).filter(t => t && (t.link || t.url)).map(t => [t.link || t.url, t]));

// ─── Reading the reply ─────────────────────────────────────────────────────
function extractJson(text) {
  const raw = String(text || '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(raw.slice(start, end + 1)); } catch (error) { return null; }
}

// -> a normalised plan, or null when the reply is not a plan at all.
// Copy that is not in the brief word for word is not copy: it is dropped and
// reported (problems.copy), so a repair can fix it. Copy that is not inside
// any of the brief's sections (a photo note, a highlight wish, a reference
// line) is a direction, never copy.
// opts: { skeleton (readSkeleton of the brief; read here when not given),
//         tweets (fetched X posts) }. With a skeleton, the plan's slide
// numbers follow the brief's sections (a plan that numbered "SLIDE 2" as 2
// while the brief has no cover is moved back to slide 1), slides past the
// carousel's 10 are left out (never merged into the last one), every section
// gets a slide, a slide of only X posts gets its tweet card, and each slide
// carries its directions and X links.
function normalisePlan(parsed, brief, opts = {}) {
  if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.copy) && !Array.isArray(parsed.slides))) return null;
  const skeleton = opts.skeleton || STRUCT.readSkeleton(brief);
  const source = norm(brief);
  // Every section's words, those past the carousel's 10 included (their copy is left out, not merged).
  // (Slide breaks the code was not sure of: the plan's own slides stand, nothing is moved onto one section.)
  const sectionText = skeleton.unsure ? [] : [...(skeleton.slides || []).map(sk => norm([sk.title, ...sk.items].join('\n'))), ...(skeleton.extra || []).map(norm)];
  const inSections = text => !sectionText.length || sectionText.some(t => t.includes(norm(text))) || norm(skeleton.docTitle || '').includes(norm(text));
  const copy = [];
  const notCopy = [];
  const directionCopy = [];
  const seen = new Set();
  (Array.isArray(parsed.copy) ? parsed.copy : []).slice(0, 120).forEach((item, i) => {
    let text = CORE.clean(item?.text);
    if (!text) return;
    // A section header given as copy ("Slide 2: The price tag"): the copy is its words after the label.
    if (!inSections(text)) { const head = STRUCT.readHeader(text, { bare: true }); if (head?.rest && inSections(head.rest)) text = head.rest; }
    const id = String(item?.id || `c${i + 1}`).slice(0, 12);
    if (seen.has(id)) return;
    seen.add(id);
    const role = ROLES.includes(item?.role) ? item.role : 'text';
    const slide = Math.max(1, Number(item?.slide) || 1);
    if (!source.includes(norm(text))) { notCopy.push({ id, text }); return; }
    if (!inSections(text)) { directionCopy.push({ id, text }); return; }
    copy.push({ id, role, slide, text });
  });
  const instructions = (Array.isArray(parsed.instructions) ? parsed.instructions : []).slice(0, 40)
    .map(item => ({ text: CORE.clean(typeof item === 'string' ? item : item?.text), kind: String(item?.kind || 'note').slice(0, 12) }))
    .filter(item => item.text);
  directionCopy.forEach(item => { if (!instructions.some(x => norm(x.text) === norm(item.text))) instructions.push({ text: item.text, kind: 'note' }); });
  let photos = (Array.isArray(parsed.photos) ? parsed.photos : []).slice(0, 2 * MAX_SLIDES)
    .map(p => ({ slide: Math.max(1, Number(p?.slide) || 1), slot: ['main', 'left', 'right'].includes(p?.slot) ? p.slot : 'main', who: CORE.clean(p?.who).slice(0, 60), team: CORE.clean(p?.team).slice(0, 60), moment: CORE.clean(p?.moment).slice(0, 80) }))
    .filter(p => p.who);
  // The two sides of a comparison: named from the brief (at least one of the
  // name's words is in it), one per side per slide.
  let sides = [];
  (Array.isArray(parsed.sides) ? parsed.sides : []).slice(0, 2 * MAX_SLIDES).forEach(item => {
    const name = CORE.clean(item?.name).replace(/[:\-–—\s]+$/, '').slice(0, 60);
    const side = ['left', 'right'].includes(item?.side) ? item.side : '';
    const slide = Math.max(1, Number(item?.slide) || 1);
    if (!name || !side || sides.some(x => x.slide === slide && x.side === side)) return;
    if (!nameWords(name).some(word => word.length > 1 && nameKey(brief).includes(` ${word} `))) return;
    sides.push({ slide, side, name, person: item?.person !== false });
  });
  let slides = (Array.isArray(parsed.slides) ? parsed.slides : []).slice(0, 2 * MAX_SLIDES).map((slide, i) => ({
    n: Math.max(1, Number(slide?.n) || i + 1),
    // The second half of a section that may fill 2 slides (a bracket).
    ...(Number(slide?.part) === 2 ? { part: 2 } : {}),
    shape: CORE.clean(slide?.shape).slice(0, 24),
    fit: ['good', 'partial', 'none'].includes(slide?.fit) ? slide.fit : 'good',
    designs: (Array.isArray(slide?.designs) ? slide.designs : []).slice(0, 3)
      .filter(d => d && typeof d.template === 'string' && d.fields && typeof d.fields === 'object')
      .map(d => ({ template: d.template.trim(), layout: d.layout, why: CORE.clean(d.why).slice(0, 160), uses: (Array.isArray(d.uses) ? d.uses : []).map(String).slice(0, 40), fields: d.fields })),
  }));
  // The plan's slide numbers, moved onto the brief's own sections.
  const homeOf = text => { const at = sectionText.map((t, i) => (t.includes(norm(text)) ? i + 1 : 0)).filter(Boolean); return at.length === 1 ? at[0] : 0; };
  const map = slideMap(copy, homeOf, sectionText.length);
  if (map) {
    copy.forEach(c => { c.slide = homeOf(c.text) || map.get(c.slide) || c.slide; });
    slides.forEach(sl => { sl.n = map.get(sl.n) || sl.n; });
    photos = photos.map(p => ({ ...p, slide: map.get(p.slide) || p.slide }));
    sides = sides.map(x => ({ ...x, slide: map.get(x.slide) || x.slide }));
  } else if (sectionText.length) {
    copy.forEach(c => { const home = homeOf(c.text); if (home) c.slide = home; });
  }
  // Past the carousel: left out, never merged into the last slide.
  const overflow = copy.filter(c => c.slide > MAX_SLIDES);
  const kept = copy.filter(c => c.slide <= MAX_SLIDES);
  // (A second half is kept only for a section that may fill 2 slides.)
  const twoSlides = n => Boolean((skeleton.slides || []).find(sk => sk.n === n)?.twoSlides);
  slides = slides.filter((sl, i, all) => sl.n <= MAX_SLIDES && all.findIndex(x => x.n === sl.n && (x.part || 1) === (sl.part || 1)) === i && (sl.part !== 2 || twoSlides(sl.n)));
  photos = photos.filter(p => p.slide <= MAX_SLIDES).slice(0, 8 + MAX_SLIDES);
  sides = sides.filter(x => x.slide <= MAX_SLIDES);
  const plan = {
    structure: CORE.clean(parsed.structure).slice(0, 20) || 'single',
    posts: Math.max(1, Number(parsed.posts) || 1),
    post: Math.max(1, Number(parsed.post) || 1),
    subject: CORE.clean(parsed.subject).slice(0, 60),
    sport: CORE.clean(parsed.sport).slice(0, 20),
    team: CORE.clean(parsed.team).slice(0, 40),
    copy: kept, notCopy, overflow, instructions, photos, sides, slides,
    research: (Array.isArray(parsed.research) ? parsed.research : []).map(r => CORE.clean(typeof r === 'string' ? r : r?.fact || r?.text)).filter(Boolean).slice(0, 6),
    notes: cleanNotes(parsed.notes),
  };
  // The structure read travels with the plan (not enumerable: it stays out of
  // JSON replies and repair prompts).
  Object.defineProperty(plan, 'read', { value: { skeleton, brief: String(brief || ''), tweets: Array.isArray(opts.tweets) ? opts.tweets.filter(Boolean) : [] }, enumerable: false, writable: true });
  return skeleton.slides?.length ? restoreDropped(applyStructure(plan)) : plan;
}

// Every line the person wrote on a slide is its copy, whatever the model did
// with it (owner, 2026-12-05: the plan left the quote "But you have to deal
// with a Black wife..." out of its copy, so every design and both new layouts
// ended on "But Hart had a different take:"). A slide line that no copy item
// holds and that is not a direction comes back as copy, in its place: a
// quoted line as the quote, the rest as a bullet. A quoted line is never an
// instruction, and a whole quoted sentence filed as the speaker is the quote.
// (Tables, grouped sections and X-post slides keep their own reading.)
const STOP_WORDS = new Set('the and but for with from that this was were are has had have who what when his her their they them you your our its into over after before about than then just also not all out off one two'.split(' '));
const QUOTED_LINE = /^\s*["“'‘].{8,}["”'’]\s*[.!?]?\s*$/;
// A line ending in ":" right before a quoted line: the quote's lead-in.
const leadsQuote = (lines, i) => /:\s*$/.test(String(lines[i] || '')) && QUOTED_LINE.test(String(lines[i + 1] || ''));
function restoreDropped(plan) {
  if (!plan || !plan.read?.skeleton?.slides?.length || plan.read.skeleton.unsure) return plan;
  let added = 0;
  const source = norm(plan.read.brief || '');
  plan.read.skeleton.slides.forEach(sk => {
    const n = sk.n;
    if (!n || n > MAX_SLIDES || sk.table || sk.groups || sk.tweetsOnly) return;
    const mine = () => plan.copy.filter(c => c.slide === n);
    // (A section the model planned nothing for is FrameUp's own fill, from these lines.)
    if (!mine().length) return;
    // A whole quoted sentence filed as the speaker / caption: the quote.
    mine().forEach(c => { if (['speaker', 'caption'].includes(c.role) && QUOTED_LINE.test(c.text) && wordsOf(c.text).length >= 4) c.role = 'quote'; });
    const lines = [sk.title, ...(sk.items || [])].map(line => CORE.clean(line)).filter(Boolean);
    lines.forEach((line, li) => {
      const quoted = QUOTED_LINE.test(line);
      const words = wordsOf(line);
      // A lead-in right before a quote ("Fury told reporters:") is copy: the
      // quote's attribution, printed as typed, never a label, an instruction
      // or a speaker name that absorbs the whole line (review, 2026-12-05).
      const lead = leadsQuote(lines, li);
      if (words.length < 2 || !source.includes(norm(line))) return;
      if (!quoted && !lead && CORE.isDirectionLine && CORE.isDirectionLine(line)) return;
      // (A slide label filed with its heading, "SLIDE 1 - THE CENTER", tells
      // only the label: the heading is copy and comes back.)
      const told = plan.instructions.find(i => { const t = norm(i.kind === 'label' ? headerLabelOnly(i.text) : i.text); return t && (t.includes(norm(line)) || (norm(line).includes(t) && t.length > 6)); });
      if (told && !quoted && !lead) return;
      // (A bare lead-in such as "Left:" is a label, not a line.)
      if (!lead && /^[^:]{1,40}:\s*$/.test(line) && words.length <= 3) return;
      // Held: its words are in the slide's copy (one item, or spread over several
      // as stats are), its sides' names or its photo directions. (A lead-in is
      // held only by printed copy: a speaker "Fury" does not hold "Fury told reporters:".)
      const printedCopy = lead ? mine().filter(c => !['speaker', 'name', 'caption'].includes(c.role)) : mine();
      const have = new Set([...printedCopy.map(c => c.text), ...(lead ? [] : [...(plan.sides || []).filter(x => x.slide === n).map(x => x.name), ...(plan.photos || []).filter(x => x.slide === n).map(x => x.who)])].flatMap(wordsOf));
      // (Lost: most of its own words are nowhere in the copy. A line the model
      // trimmed to a headline, or spread over stats, is held.)
      const key = words.filter(w => w.length > 2 && !STOP_WORDS.has(w));
      // (A heading the model filed inside a slide label, "SLIDE 1 - THE
      // CENTER", is held only by copy that has it whole: "This center has 4
      // points" shares a word with it, but the heading is not on the slide.)
      const inLabel = plan.instructions.some(i => i.kind === 'label' && norm(i.text) !== norm(line) && norm(i.text).includes(norm(line)) && headerLabelOnly(i.text) !== String(i.text || ''));
      const held = inLabel ? printedCopy.some(c => norm(c.text).includes(norm(line)))
        : (key.length ? key : words).filter(w => !have.has(w)).length * 2 < (key.length ? key : words).length;
      if (held) return;
      if (told) plan.instructions = plan.instructions.filter(i => i !== told);
      const text = line.replace(LABEL_LEAD, '');
      const role = quoted ? 'quote' : (line === CORE.clean(sk.title) && !mine().some(c => ['headline', 'title'].includes(c.role)) ? 'headline' : 'bullet');
      // In its place: after the slide's last copy item that comes earlier in
      // the brief (never pushed to the end, which reorders the slide's copy).
      const item = { id: `k${added += 1}`, role, slide: n, text, restored: true };
      const at = t => source.indexOf(norm(t));
      const here = at(line);
      let pos = -1;
      plan.copy.forEach((c, k) => { if (c.slide === n && at(c.text) >= 0 && at(c.text) < here) pos = k; });
      if (pos < 0) pos = plan.copy.findIndex(c => c.slide === n && at(c.text) > here) - 1;
      if (pos < -1 || here < 0) plan.copy.push(item); else plan.copy.splice(pos + 1, 0, item);
    });
  });
  return plan;
}

// Model slide number -> the brief's section, when the plan's copy says so
// consistently (each model slide's copy found in one section, no two model
// slides on one section). -> Map | null (null: nothing to move).
function slideMap(copy, homeOf, sections) {
  if (!sections) return null;
  const votes = new Map();
  copy.forEach(c => {
    const home = homeOf(c.text);
    if (!home) return;
    if (!votes.has(c.slide)) votes.set(c.slide, new Map());
    const v = votes.get(c.slide);
    v.set(home, (v.get(home) || 0) + 1);
  });
  if (!votes.size) return sections === 1 ? new Map([...new Set(copy.map(c => c.slide))].map(n => [n, 1])) : null;
  const map = new Map();
  votes.forEach((v, n) => { map.set(n, [...v.entries()].sort((a, b) => b[1] - a[1])[0][0]); });
  const targets = [...map.values()];
  if (new Set(targets).size !== targets.length) return null;
  if ([...map.entries()].every(([n, home]) => n === home)) return null;
  // A model slide with no copy of its own follows the same shift.
  const shifts = [...map.entries()].map(([n, home]) => home - n);
  const shift = shifts.every(x => x === shifts[0]) ? shifts[0] : 0;
  if (shift) for (let n = 1; n <= MAX_SLIDES + 5; n += 1) if (!map.has(n) && n + shift >= 1 && !targets.includes(n + shift)) map.set(n, n + shift);
  return map;
}

// Model notes the person sees: at most 2, plain and true. A note is left out
// for WHAT it is, never for a common word in it (a true "Slide 4's quote runs
// over two slides" stays):
//   internal   template ids, field / copy ids, JSON, the plan's own workings;
//   reading    how the brief was read (labels, numbering, posts);
//   FrameUp's  what FrameUp tells the person itself, once (an unreadable X
//              post or link, a list spread over slides);
//   filler     what the design visibly does with the person's own words or photo.
// Claims are then checked against the reply itself (brief-design.js): a
// note naming a design, a name or a quoted line the reply does not have is dropped.
const NOTE_INTERNAL = /\b(?:json|fields?|copy ids?|c\d{1,2}|template (?:ids?|limits?)|character limit|skeleton|listicle-type-\d|asap-template-\d|bullets-photo|quote-card|multi-panel|twitter-(?:quote|multi)|stats-(?:single|double)-ent|double-entity-quote|ai-layout|long-quote|team-record|player-stat-line|stat-table|power-rankings|three-up|image pool|new layout)\b/i;
const NOTE_READING = /\b(?:label(?:l)?ed|labels?|designed as slide|slide numbers?|numbered|numbering|posts? is|this is post|treated as|read as|interpreted|the brief (?:has|holds) (?:one|a single) slide|only one slide|as the brief is one)\b/i;
// (FrameUp says everything about X posts itself, once: a model note on them is a second, often wrong, copy.)
const NOTE_FRAMEUP_SAYS = /\bx\s+posts?\b|\btweets?\b|\b(?:posts?|links?)\b[^.]*\b(?:could\s+not|couldn'?t|can'?t|cannot|not)\s+(?:be\s+)?(?:read|loaded|fetched|opened|found)\b|\b(?:essentiallysports|es)\s+links\b|\blinks?\s+(?:are|is)\s+(?:not\s+)?read\b|\bsplit\s+(?:it|them|the\s+(?:list|table|rows))\b|\b\d+\s*\+\s*\d+\b|\bcheck\s+(?:their|the|its)\s+links?\b/i;
const NOTE_FILLER = /\b(?:word for word|unchanged|as written|exactly as (?:written|typed)|(?:you|your) (?:attached|uploaded|own) photo|attached photo|photo you attached|fills? the (?:main )?(?:photo )?slot|pills?)\b/i;
const noteKind = note => (NOTE_INTERNAL.test(note) ? 'internal' : NOTE_READING.test(note) ? 'reading' : NOTE_FRAMEUP_SAYS.test(note) ? 'frameup' : NOTE_FILLER.test(note) ? 'filler' : '');
function cleanNotes(notes) {
  return (Array.isArray(notes) ? notes : []).map(n => CORE.clean(typeof n === 'string' ? n : n?.text)).filter(n => n && n.length <= 220 && !noteKind(n)).slice(0, MAX_NOTES);
}

// ─── The brief's structure, applied to the plan ────────────────────────────
// Every section of the brief has a slide (a missing one gets no design yet:
// FrameUp's own fill or a new layout holds it); a slide of only X posts gets
// its tweet card; each slide carries its directions and X links; a highlight
// wish lands on the table row it names.
function applyStructure(plan) {
  const { skeleton, tweets } = plan.read;
  const byUrl = tweetMap(tweets);
  skeleton.slides.forEach(sk => {
    let slide = plan.slides.find(sl => sl.n === sk.n && sl.part !== 2);
    // (added: the model planned nothing for this section; FrameUp's own fill holds it.)
    if (!slide) { slide = { n: sk.n, shape: sk.tweetsOnly ? 'tweets' : '', fit: 'good', designs: [], added: true }; plan.slides.push(slide); }
    const dir = STRUCT.publicDirections(sk.dir);
    if (dir) slide.directions = dir;
    if (sk.tweets.length) slide.tweets = sk.tweets.slice();
    if (sk.tweetsOnly) {
      const found = sk.tweets.map(u => byUrl.get(u)).filter(Boolean);
      const own = tweetDesign(sk, found.length || sk.tweets.length);
      // The model's own tweet card (its headline) is kept when it is the right one.
      const model = slide.designs.find(d => d.template === own.template);
      slide.designs = [model ? { ...model, fields: { ...model.fields, headline: own.fields.headline }, ...(own.titleCard ? { titleCard: own.titleCard } : {}) } : own];
      slide.fit = 'good';
      slide.shape = 'tweets';
    }
    // Photo directions the model did not turn into photos: every person named.
    if (sk.dir.photo?.people?.length) {
      const have = plan.photos.filter(p => p.slide === sk.n).map(p => nameKey(p.who));
      sk.dir.photo.people.forEach(who => {
        if (have.some(h => h.includes(nameKey(who)) || nameKey(who).includes(h))) return;
        plan.photos.push({ slide: sk.n, slot: 'main', who, team: '', moment: sk.dir.photo.mood || '' });
      });
    }
    if (sk.dir.photo?.mood) plan.photos.forEach(p => { if (p.slide === sk.n && !p.moment) p.moment = sk.dir.photo.mood; });
    // A Rankings Table with only one value column is a Ranked List (the value
    // as each row's subtitle): the table needs two values a row, and a blank
    // or "-" column would be invented.
    slide.designs = slide.designs.map(oneValueList);
    // A pasted table, or a short list of bare names: FrameUp's own list
    // design always rides along (the model's list design first when it has
    // one), so the slide is shown as a list whatever the model's designs do
    // (live: a 10-row table came back as one AI layout with no list at all).
    // A list template holds it, so no new layout is needed for it.
    if (!sk.tweetsOnly && ((sk.table && sk.table.rows.length >= 3) || sk.names)) {
      const own = fallbackDesigns(sk).filter(way => way.length === 1 && LIST_TEMPLATES.has(way[0].template)).map(way => way[0]);
      if (own.length) {
        const modelList = slide.designs.some(d => LIST_TEMPLATES.has(d.template));
        // (Bare names: the list leads over a bullet card; a table: the model's own list design goes first.)
        slide.designs = sk.names && !modelList ? [...own, ...slide.designs] : [...slide.designs, ...own];
        slide.fit = 'good';
      }
    }
    // A quote and who said it: a quote design leads (the model's, else
    // FrameUp's own Quote Card), a bullet card stays as the alternative.
    if (quoteOnly(sk) && !slide.designs.some(d => QUOTE_TEMPLATES.has(d.template))) {
      const own = fallbackDesigns(sk).find(way => way.length === 1 && way[0].template === 'quote-card');
      if (own) slide.designs = [own[0], ...slide.designs];
    } else if (quoteOnly(sk)) slide.designs = [...slide.designs.filter(d => QUOTE_TEMPLATES.has(d.template)), ...slide.designs.filter(d => !QUOTE_TEMPLATES.has(d.template))];
    if (sk.dir.highlight.length) slide.designs.forEach(d => applyHighlight(d, sk.dir.highlight));
  });
  plan.slides.sort((a, b) => a.n - b.n || (a.part || 1) - (b.part || 1));
  return plan;
}
// A tweet card for a slide of only X posts: 1 -> twitter-quote, 2-3 -> twitter-multi.
// Its headline is the slide's own title when it fits (22 characters); a
// longer title goes on its own card before the posts (titleCard: a Cover with
// the title as pills, word for word), never dropped.
function tweetDesign(sk, count) {
  const title = CORE.clean(sk.title);
  const fits = title.length <= 22;
  const pills = !fits ? CORE.chunkWords(title, 20, 4) : [];
  const titleCard = !fits && pills.length && squash(pills.join(' ')) === squash(title)
    ? { template: 'cover', layout: 'default', why: 'The slide title, before its X posts', uses: [], fields: { pills }, built: 'structure' } : null;
  return {
    template: count > 1 ? 'twitter-multi' : 'twitter-quote',
    layout: 'default',
    why: count > 1 ? 'The X posts from the brief, stacked' : 'The X post from the brief',
    uses: [],
    fields: { headline: fits ? title : '' },
    tweetUrls: sk.tweets.slice(),
    built: 'structure',
    ...(titleCard ? { titleCard } : {}),
    ...(!fits && title && !titleCard ? { lostTitle: title } : {}),
  };
}
const LIST_TEMPLATES = new Set(['listicle-type-1', 'listicle-type-2', 'stat-table', 'power-rankings']);
const QUOTE_TEMPLATES = new Set(['quote-card', 'long-quote', 'quote', 'double-entity-quote']);
// A listicle-type-1 design whose rows carry one value each (the other column
// empty or a bare dash on every row) -> the same rows as a listicle-type-2,
// that value as the subtitle, word for word. Anything else is returned as is.
function oneValueList(design) {
  if (design?.template !== 'listicle-type-1' || !Array.isArray(design.fields?.rows) || !design.fields.rows.length) return design;
  const blank = v => !CORE.clean(v) || /^[-–—]$/.test(CORE.clean(v));
  const rows = design.fields.rows;
  const col = ['metric1', 'metric2'].filter(k => rows.some(r => !blank(r?.[k])));
  if (col.length !== 1) return design;
  const { entityHeader, metric1Header, metric2Header, ...rest } = design.fields;
  return {
    ...design,
    template: 'listicle-type-2',
    fields: { ...rest, rows: rows.map(r => ({ rank: r?.rank, entity: r?.entity, subtitle: blank(r?.[col[0]]) ? '' : CORE.clean(r[col[0]]), team: r?.team || '' })) },
  };
}
// fields.highlight { row, color } on a table design: the row whose name the
// wish names (spelling slips allowed: "Mathew" finds "Matthew").
function applyHighlight(design, wishes) {
  if (!LIST_TEMPLATES.has(design.template) || !Array.isArray(design.fields?.rows)) return design;
  const names = design.fields.rows.map(r => String(r?.entity ?? r?.name ?? r?.team ?? ''));
  for (const wish of wishes) {
    const at = matchRow(names, wish.text);
    const by = at >= 0 ? at : rowByCell(design.fields.rows, wish.text);
    if (by >= 0) { design.fields = { ...design.fields, highlight: { row: names[by], color: wish.color || '' } }; break; }
  }
  return design;
}
// A wish that names the row by another of its cells ("highlight the Heat
// guard": the one row whose team cell is "Heat"). A whole word cell, not a
// number, on exactly one row.
function rowByCell(rows, wanted) {
  const want = new Set(nameWords(wanted));
  const hit = rows.map(r => ['subtitle', 'metric1', 'metric2', 'team'].map(k => String(r?.[k] ?? '')).filter(c => c && !/\d/.test(c))
    .some(c => { const w = nameWords(c); return w.length && w.join('').length >= 3 && w.every(x => want.has(x)); }));
  return hit.filter(Boolean).length === 1 ? hit.indexOf(true) : -1;
}
// The index of the row a name means, or -1. Whole words, accents folded; a
// word may differ by one or two letters ("Mathew" / "Matthew"). An exact word
// beats a near one, the exact full name beats everything, and a wish that
// fits two rows equally ("Jalen" with two Jalens) picks none.
function matchRow(names, wanted) {
  const want = nameWords(wanted).filter(w => w.length > 1);
  if (!want.length) return -1;
  const close = (a, b) => a.length >= 4 && b.length >= 4 && editDistance(a, b) <= (Math.min(a.length, b.length) >= 6 ? 2 : 1);
  const word = (w, have) => (have.includes(w) ? 1 : have.some(h => close(w, h)) ? 0.6 : 0);
  const scores = names.map(name => {
    const have = nameWords(name);
    if (!have.length) return 0;
    if (have.join(' ') === want.join(' ')) return 100;
    const hits = want.map(w => word(w, have));
    if (!hits.some(Boolean)) return 0;
    const lastA = have[have.length - 1];
    const lastB = want[want.length - 1];
    const last = lastA === lastB ? 0.5 : close(lastA, lastB) ? 0.3 : 0;
    return hits.reduce((a, b) => a + b, 0) + last;
  });
  const best = Math.max(0, ...scores);
  if (best < (want.length === 1 ? 0.6 : 1.2)) return -1;
  const at = scores.indexOf(best);
  return scores.filter(x => x === best).length > 1 ? -1 : at;
}
function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

// FrameUp's own designs for a slide nothing else held (no AI, or every AI
// design failed and no new layout came back), from that slide's own words
// only. -> [[design, ...parts]] best first: each entry is one way to show
// the slide; more than one part means the slide is spread over that many
// carousel slides (every line kept, never cut).
function fallbackDesigns(sk, { tweets = [] } = {}) {
  if (!sk) return [];
  const out = [];
  const title = CORE.clean(sk.title);
  const why = text => text;
  if (sk.tweets.length && !sk.items.length) {
    const card = tweetDesign(sk, (tweets.length || sk.tweets.length));
    // A title too long for the card's headline: its own card first, then the posts.
    out.push(card.titleCard ? [card.titleCard, card] : [card]);
  }
  // Grouped sections (a team and its assets, a city and its facts): every
  // group keeps its own header with its own lines, never one group's header
  // over another's lines. With a slide title: the title on each card, each
  // group's header as a row before its lines, cards cut only between groups.
  // Without one: one card per group, the group's header as its title.
  if (sk.groups && sk.groups.length >= 2) {
    const cards = [];
    if (title) {
      let rows = [];
      const flush = () => { if (rows.length) cards.push(rows); rows = []; };
      sk.groups.forEach(g => {
        const block = [g.title, ...g.lines];
        if (block.length > 6) {
          flush();
          splitEven(g.lines, 5).forEach(part => cards.push([g.title, ...part]));
          return;
        }
        if (rows.length + block.length > 6) flush();
        rows.push(...block);
      });
      flush();
      out.push(cards.map(rows => ({ template: 'asap-template-1', why: 'Each group with its own lines', uses: [], built: 'structure', fields: { title, rows } })));
    } else {
      sk.groups.forEach(g => splitEven(g.lines, 6).forEach(part => cards.push({ template: 'asap-template-1', why: 'Each group with its own lines', uses: [], built: 'structure', fields: { title: g.title, rows: part } })));
      out.push(cards);
    }
    return withTweetPart(out, sk, tweets);
  }
  if (sk.table && sk.table.rows.length >= 3) {
    const t = sk.table;
    const width = Math.max(...t.rows.map(r => r.cells.length));
    const rowsOf = list => list.map((r, i) => ({ rank: r.rank || String(i + 1), cells: r.cells }));
    const chunks = splitEven(rowsOf(t.rows), 10);
    // (An untitled list slide takes the carousel's headline, never one of its own rows.)
    const firstIsRow = line => t.rows.some(r => r.cells[0] && squash(line).includes(squash(r.cells[0])));
    const listTitle = title || sk.carouselTitle || (skTitleLine(sk) && !firstIsRow(skTitleLine(sk)) && !(t.headers || []).length ? CORE.clean(skTitleLine(sk)) : '');
    if (width === 1 || width === 2) {
      out.push(chunks.map(rows => withHighlight({ template: 'listicle-type-2', why: why('Your table, in your order'), uses: [], built: 'structure', fields: { title: listTitle, rows: rows.map(r => ({ rank: r.rank, entity: r.cells[0] || '', subtitle: r.cells[1] || '', team: '' })) } }, sk)));
    }
    if (width === 3 && t.headers.length >= 3) {
      out.push(chunks.map(rows => withHighlight({ template: 'listicle-type-1', why: why('Your table, with its columns'), uses: [], built: 'structure', fields: { title: listTitle, entityHeader: t.headers[0], metric1Header: t.headers[1], metric2Header: t.headers[2], rows: rows.map(r => ({ rank: r.rank, entity: r.cells[0], metric1: r.cells[1], metric2: r.cells[2], team: '' })) } }, sk)));
    }
  }
  // A short list of bare names: a Ranked List, the brief's order, a logo
  // (team) or headshot (person) a row; nothing added to a row.
  if (sk.names && title) {
    out.push([{ template: 'listicle-type-2', why: why('Your list, in your order, a logo or photo a row'), uses: [], built: 'structure', fields: { title, rows: sk.names.map((name, i) => ({ rank: String(i + 1), entity: name, subtitle: '', team: name })) } }]);
  }
  const lines = sk.items;
  // A slide that is a quote and who said it (and at most its heading): their
  // words on a quote design, the speaker named, first.
  if (quoteOnly(sk)) out.push([{ template: 'quote-card', why: 'Their words, with who said them', uses: [], built: 'structure', fields: { title, quote: sk.quote.text, speaker: sk.quote.speaker, context: sk.quote.context && sk.quote.context.length <= 60 ? sk.quote.context : '', people: [sk.quote.speaker] } }]);
  if (lines.length && !sk.table && !sk.groups) {
    const head = title || (lines.length > 1 ? lines[0] : '');
    const rows = title ? lines : lines.slice(1);
    if (head && rows.length) {
      if (rows.length <= 4 && rows.every(r => r.length >= 8 && r.length <= 170)) out.push([{ template: 'bullets-photo', why: 'The headline with its points', uses: [], built: 'structure', fields: { title: head, bullets: rows } }]);
      out.push(splitEven(rows, 6).map(part => ({ template: 'asap-template-1', why: 'The headline with its facts, as bullets', uses: [], built: 'structure', fields: { title: head, rows: part } })));
    }
    // (Not when the brief names who said it: the Long Quote has no line for
    // the speaker, so the attribution was lost; the Quote Card above keeps it.)
    if (sk.quote && !sk.quote.speaker && !title && lines.length <= 2) out.push([{ template: 'long-quote', why: 'Their words, as said', uses: [], built: 'structure', fields: { text: sk.quote.text } }]);
  }
  // A slide of one line: its title alone, or one untitled line under a bare
  // "SLIDE 2" label (live: 4 of 8 one-sentence slides were left out, "could
  // not be made from their words"). The line itself is the slide.
  // (ES designs carry no emojis: a "👇" after the words is left off, the words stay.)
  const noEmoji = text => CORE.clean(String(text || '').replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu, ''));
  const statement = noEmoji(title && !lines.length ? title : (!title && lines.length === 1 && !sk.quote ? CORE.clean(lines[0]) : ''));
  if (statement && !sk.tweets.length) {
    if (sk.question) out.push([{ template: 'question', why: 'Your closing question', uses: [], built: 'structure', fields: { question: statement, text: statement } }]);
    const pills = CORE.chunkWords(statement, 20, 4);
    const coverHolds = pills.length && squash(pills.join(' ')) === squash(statement);
    if (coverHolds) out.push([{ template: 'cover', why: 'The slide title over a photo', uses: [], built: 'structure', fields: { pills } }]);
    // An untitled later line too long for a Cover's pills: the line as the
    // point under the carousel's own headline. Only then: as a variety swap it
    // printed the cover's headline again on every third slide (live
    // 2026-12-08), so a line a Cover holds stays a Cover like its siblings.
    if (!coverHolds && !title && !sk.question && sk.carouselTitle && statement.length >= 8 && statement.length <= 170 && squash(statement) !== squash(sk.carouselTitle)) out.push([{ template: 'bullets-photo', why: 'Your line under the carousel headline', uses: [], built: 'structure', fields: { title: CORE.clean(sk.carouselTitle), bullets: [statement] } }]);
    // (No Question card for a line that is not a question: as a variety swap
    // it put stats and team needs in the closing-question block, in capitals
    // the person never typed (round 2, 2026-12-08). A run of one-line Covers
    // breaks with a new layout where the words have a number, else stays.)
  }
  return withTweetPart(out, sk, tweets);
}
// A slide with its own lines AND X posts: the posts follow the lines on a
// tweet card of their own (the person linked them: never left out).
function withTweetPart(ways, sk, tweets = []) {
  if (!sk.tweets.length || !sk.items.length) return ways;
  const card = tweetDesign({ ...sk, title: '' }, tweets.length || sk.tweets.length);
  return ways.map(parts => (parts.some(p => TWEET_TEMPLATES.has(p.template)) ? parts : [...parts, card]));
}
const skTitleLine = sk => sk.items[0] || '';
// A slide whose lines are only a quote and its speaker line (a heading aside).
function quoteOnly(sk) {
  if (!sk?.quote?.speaker || sk.table || sk.groups || sk.tweets?.length) return false;
  const q = squash(sk.quote.text);
  const by = squash(sk.quote.speaker);
  return sk.items.every(line => { const l = squash(line); return l.includes(q) || (l.includes(by) && wordsOf(line).length <= 14); });
}
const withHighlight = (design, sk) => (sk.dir?.highlight?.length ? applyHighlight(design, sk.dir.highlight) : design);
// A list split into the fewest parts of at most max, as even as possible (8 -> 4 + 4).
function splitEven(list, max) {
  if (list.length <= max) return [list];
  const parts = Math.ceil(list.length / max);
  const base = Math.floor(list.length / parts);
  let extra = list.length % parts;
  const out = [];
  let at = 0;
  for (let p = 0; p < parts; p += 1) { const size = base + (extra-- > 0 ? 1 : 0); out.push(list.slice(at, at + size)); at += size; }
  return out;
}

// ─── Copy as typed ─────────────────────────────────────────────────────────
// The model re-cases and re-punctuates the person's words when it fits them
// to a design (live: "The pass rush has 24 sacks in that stretch." came back
// as pills "The Pass Rush" / "Has 24 Sacks" / "In That Stretch"; "THE
// EXPANSION DRAFT, TEAM BY TEAM" lost its comma). The checks compare words
// only, so such a design passed. Every copy field that is a run of the
// person's words takes those words back exactly as typed (case, punctuation,
// quotes), from the slide's own lines first, then the brief. Paired *emphasis*
// is a styling mark: kept when the person marked it, dropped when the person
// marks their own emphasis elsewhere but not there, kept when the brief marks none.
const VERBATIM_SKIP_KEY = /^(?:colou?rs?|accents?|palette|league|logos?|logoSrc|images?|photos?|photoUrl|src|url|href|layout|variant|align|id|template|kind|type|style|slot|theme|teamId|abbr|tweets|highlight|focus|size|font|tone|mode|winner|seed|rank|score|credit|teamColors|people|directions)$/i;
const tokenKey = tok => norm(String(tok).replace(/\*/g, '')).replace(/[^a-z0-9]+/g, '');
function asTyped(leaf, sources, { briefStars = false, split = false, keepQuotes = true } = {}) {
  const raw = String(leaf ?? '');
  const toks = raw.trim().split(/\s+/).filter(Boolean);
  if (!toks.length) return raw;
  const keys = toks.map(tokenKey);
  // (A lone dash or bullet token can't be matched one to one: left as is.)
  if (keys.some(k => !k) || (keys.length === 1 && keys[0].length <= 3)) return raw;
  for (const src of sources) {
    const stoks = String(src || '').trim().split(/\s+/).filter(Boolean);
    const skeys = stoks.map(tokenKey);
    for (let i = 0; i + keys.length <= skeys.length; i += 1) {
      if (!keys.every((k, j) => skeys[i + j] === k)) continue;
      const typed = stoks.slice(i, i + keys.length);
      // The run's outer edges: a leading bullet / quote mark or a trailing
      // label colon / closing quote is not part of the words (kept only when
      // the field has it too); sentence marks after the last word stay.
      const edge = /^[^\p{L}\p{N}*]*/u;
      const tail = /[^\p{L}\p{N}*]*$/u;
      const last = typed.length - 1;
      // A quote the person typed in quote marks keeps them wherever it is
      // printed outside a quote field (live: Brunson's line on a bullet card
      // lost its marks and read as ES's own voice). A quote field's design
      // draws its own marks.
      const quoted = keepQuotes && /^[^\p{L}\p{N}]*["“]/u.test(typed[0]) && /["”][^\p{L}\p{N}]*$/u.test(typed[last]);
      const firstLead = typed[0].match(edge)[0];
      if (firstLead && !toks[0].startsWith(firstLead) && !quoted) typed[0] = typed[0].slice(firstLead.length);
      const srcTail = typed[last].match(tail)[0];
      const leafTail = toks[last].replace(/\*+$/, '').match(tail)[0];
      if (srcTail && srcTail !== leafTail) {
        let keep = '';
        // (A comma after the last word is the line's own only where one line
        // is cut into pieces, like a Cover's pills; after a row's name it is a separator.)
        for (const ch of srcTail) { if ((split ? /[.!?…%,;:]/ : /[.!?…%]/).test(ch) || leafTail.includes(ch) || (quoted && /["”]/.test(ch))) keep += ch; else break; }
        typed[last] = typed[last].slice(0, typed[last].length - srcTail.length) + keep;
      }
      const srcStars = typed.some(t => t.includes('*'));
      const leafStars = toks.some(t => t.includes('*'));
      if (srcStars || !leafStars || briefStars) return typed.join(' ');
      // The model's emphasis on a brief that marks none: kept, on the typed words.
      // (A star may sit inside the token's punctuation: "*8 or more blocks*."
      // closes before the full stop, so the stars go around the word itself.)
      return typed.map((t, j) => {
        const pre = (toks[j].match(/^[^\p{L}\p{N}*]*(\*+)/u) || ['', ''])[1];
        const post = (toks[j].match(/(\*+)[^\p{L}\p{N}*]*$/u) || ['', ''])[1];
        if (!pre && !post) return t;
        const m = t.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u);
        return m ? `${m[1]}${pre}${m[2]}${post}${m[3]}` : `${pre}${t}${post}`;
      }).join(' ');
    }
  }
  return raw;
}
// The fields a quote design draws its own quote marks around (template ->
// field keys): the person's marks stay off them, never doubled.
const QUOTE_FIELDS = { 'quote-card': ['quote'], 'long-quote': ['text'], quote: ['lines'], 'double-entity-quote': ['quote'] };
// One typed line the model cut into pieces (a Cover's pills, a title and its
// first bullet): each piece is matched word by word, so a lone dash or a
// comma between two pieces was lost ("Kai Brenner - 41% from three" came
// back as "Kai Brenner" / "41% from three", not word for word). When the
// pieces' words, in order, are a run of one typed line, every piece takes
// the typed tokens back (punctuation between pieces opens the next one, as
// typed). A piece with the model's *emphasis* keeps its own text.
// -> the pieces (a new array when one changed).
function rejoinPieces(pieces, sources) {
  const list = (pieces || []).map(p => String(p ?? ''));
  if (list.length < 2) return pieces;
  const keysOf = text => text.trim().split(/\s+/).filter(Boolean).map(tokenKey).filter(Boolean);
  const pkeys = list.map(keysOf);
  if (pkeys.some(k => !k.length)) return pieces;
  const flat = pkeys.flat();
  for (const src of sources) {
    const stoks = String(src || '').trim().split(/\s+/).filter(Boolean);
    const at = [];
    stoks.forEach((t, i) => { if (tokenKey(t)) at.push(i); });
    const words = at.map(i => tokenKey(stoks[i]));
    for (let s = 0; s + flat.length <= words.length; s += 1) {
      if (!flat.every((k, j) => words[s + j] === k)) continue;
      let w = s;
      let from = at[s];
      const out = pkeys.map((k, p) => {
        const end = at[w + k.length - 1];
        const typed = stoks.slice(from, end + 1).join(' ');
        w += k.length;
        from = end + 1;
        return list[p].includes('*') ? list[p] : typed;
      });
      return out.some((t, i) => t !== list[i]) ? out : pieces;
    }
  }
  return pieces;
}
// Two pieces (a title, then a bullet) whose words in order are one typed
// line with only a standalone separator token between them ("-", "–", "—",
// "|", "/", "·", "•"): -> { lead: the typed words before it, sep } or null.
const SEP_TOKEN = /^[-–—|/·•]+$/;
function lostSeparator(head, first, sources) {
  const keysOf = text => String(text || '').trim().split(/\s+/).filter(Boolean).map(tokenKey).filter(Boolean);
  const hk = keysOf(head);
  const fk = keysOf(first);
  if (!hk.length || !fk.length) return null;
  const flat = [...hk, ...fk];
  for (const src of sources) {
    const stoks = String(src || '').trim().split(/\s+/).filter(Boolean);
    const at = [];
    stoks.forEach((t, i) => { if (tokenKey(t)) at.push(i); });
    const words = at.map(i => tokenKey(stoks[i]));
    for (let s = 0; s + flat.length <= words.length; s += 1) {
      if (!flat.every((k, j) => words[s + j] === k)) continue;
      const headEnd = at[s + hk.length - 1];
      const between = stoks.slice(headEnd + 1, at[s + hk.length]);
      if (!between.length || !between.every(t => SEP_TOKEN.test(t))) return null;
      return { lead: stoks.slice(at[s], headEnd + 1).join(' '), sep: between.join(' ') };
    }
  }
  return null;
}
// A heading the model cut a word or two out of ("Top 5 scorers this week"
// came back "Top scorers this week"): when the field's words, in order, sit
// inside one run of a typed line with at most two typed words missing between
// them, the typed run comes back whole (the person's words, never fewer).
// -> { text, dropped: [words] } (text unchanged and dropped [] when no run).
function nearTyped(leaf, sources) {
  const raw = String(leaf ?? '');
  const toks = raw.trim().split(/\s+/).filter(Boolean);
  const keys = toks.map(tokenKey).filter(Boolean);
  if (keys.length < 2) return { text: raw, dropped: [] };
  for (const src of sources) {
    const stoks = String(src || '').trim().split(/\s+/).filter(Boolean);
    const skeys = stoks.map(tokenKey);
    for (let i = 0; i < skeys.length; i += 1) {
      if (skeys[i] !== keys[0]) continue;
      let j = i;
      let k = 1;
      const skipped = [];
      for (let q = i + 1; q < skeys.length && k < keys.length && skipped.length <= 2; q += 1) {
        if (!skeys[q]) continue;
        if (skeys[q] === keys[k]) { k += 1; j = q; } else skipped.push(stoks[q]);
      }
      if (k < keys.length || !skipped.length || skipped.length > 2) continue;
      // (A bracketed word, "(image)" / "[pic]", is a direction, never put back.)
      if (skipped.some(w => /[()[\]{}]/.test(w))) continue;
      // (Only words missing inside the run: the run ends on the field's last word.)
      const typed = stoks.slice(i, j + 1).join(' ').replace(/:$/, toks[toks.length - 1].endsWith(':') ? ':' : '');
      return { text: typed, dropped: skipped.map(w => w.replace(/[^\p{L}\p{N}#%'-]+/gu, '')).filter(Boolean) };
    }
  }
  return { text: raw, dropped: [] };
}
function restoreTyped(fields, sources, opts = {}) {
  const briefStars = /\*[^*\n]+\*/.test(sources.join('\n'));
  const { template = '', ...rest } = opts;
  const quoteKeys = QUOTE_FIELDS[template] || [];
  const walk = (value, key = '', split = false, inQuote = false) => {
    if (key && VERBATIM_SKIP_KEY.test(key)) return value;
    if (typeof value === 'string') return asTyped(value, sources, { briefStars, split, keepQuotes: !inQuote, ...rest });
    if (Array.isArray(value)) return value.map(v => walk(v, '', /^(?:pills|lines)$/i.test(key), inQuote || quoteKeys.includes(key)));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k, false, inQuote || quoteKeys.includes(k))]));
    return value;
  };
  const out = walk(fields || {});
  // One typed line cut over pieces: the punctuation between them comes back.
  if (Array.isArray(out.pills)) out.pills = rejoinPieces(out.pills, sources);
  if (Array.isArray(out.lines) && !quoteKeys.includes('lines')) out.lines = rejoinPieces(out.lines, sources);
  for (const k of ['bullets', 'rows']) {
    if (typeof out.title !== 'string' || !Array.isArray(out[k]) || typeof out[k][0] !== 'string') continue;
    const [title] = rejoinPieces([out.title, out[k][0]], sources);
    if (title !== out.title) out.title = title;
    // A title + first bullet cut from one typed line at its separator ("Kai
    // Brenner - 41% from three" -> "Kai Brenner" / "41% from three"): the
    // card draws no separator, so the line was no longer as typed (live eval
    // 2026-12-08). The bullet takes the whole line back, separator and all,
    // under the name as its heading.
    const lost = lostSeparator(out.title, out[k][0], sources);
    if (lost) out[k] = [`${lost.lead} ${lost.sep} ${String(out[k][0]).replace(/^\s*[-–—|/·•]+\s*/, '')}`, ...out[k].slice(1)];
  }
  // Cover pills cut from one line: restored punctuation may push a pill past
  // its 20 characters; then the line itself is cut again at word boundaries.
  if (Array.isArray(out.pills) && out.pills.some(p => String(p).length > 20)) {
    const whole = squash(out.pills.join(' '));
    const line = sources.find(src => squash(src) === whole);
    const again = line ? CORE.chunkWords(line, 20, 4) : [];
    if (again.length) out.pills = again;
  }
  return out;
}

// ─── Validation (hard constraints only) ────────────────────────────────────
// A "Label:" printed on a design ("HEADLINE: JUNE 2026", "LEFT:").
// Side labels count too ("PLAYER A:", "LEFT SIDE:", "BEFORE:"; live zoo 2026-11-30).
const LABEL_WORDS = 'headline|subhead(?:ing|line)?|sub-?head|title|left(?:\\s+side)?|right(?:\\s+side)?|cover|slide\\s*\\d{0,2}|post\\s*\\d{0,2}|bullets?|caption|kicker|photo|pic|image|quote|stats?|body|copy|dek|deck|note|(?:player|team|side|option)\\s+(?:[a-d]|[1-4])|before|after';
const LABEL_PRINTED = new RegExp(`(?:^|\\s)(?:${LABEL_WORDS})\\s*:`, 'i');
// A copy line that still starts with a label ("Player A: Ja'Marr Chase - …",
// "Before - an only child"): the label is an instruction, the copy is what follows.
const LABEL_LEAD = new RegExp(`^\\s*(?:${LABEL_WORDS}|then|now)\\s*(?::|\\s[-–—])\\s*(?=\\S)`, 'i');

// Is this copy item on the design? Exact (casing / spacing / line breaks may
// change), or, for a slot that splits a line (a stat's value and label), every
// one of its words present.
function holds(text, item) {
  const shown = squash(text);
  if (shown.includes(squash(item.text))) return true;
  const want = wordsOf(item.text);
  const have = new Set(shown.trim().split(' '));
  return want.length > 0 && want.length <= 6 && want.every(word => have.has(word)) && ['stat', 'left', 'right'].includes(item.role);
}

// A bracket stores each game as { a: { seed, name }, b, winner, score }; it
// prints "(1) Panthers vs (8) Senators" with the pick and score beside it, so
// a brief line "(1) Panthers vs (8) Senators  Panthers in 5" is on it.
function bracketLines(design) {
  if (design?.template !== 'bracket' || !design.fields) return [];
  const out = [];
  const team = t => (t && t.name ? `${t.seed ? `(${t.seed}) ` : ''}${t.name}` : '');
  const game = g => {
    if (!g || typeof g !== 'object') return;
    const a = team(g.a);
    const b = team(g.b);
    const won = g.winner === 'a' ? g.a?.name : g.winner === 'b' ? g.b?.name : '';
    if (a && b) out.push(`${a} vs ${b}${won ? ` ${won}${g.score ? ` ${g.score}` : ''}` : ''}`, `${a} vs ${b}`);
    if (won) out.push(`${won}${g.score ? ` ${g.score}` : ''}`);
  };
  const f = design.fields;
  (Array.isArray(f.sides) ? f.sides : []).forEach(sd => (sd?.rounds || []).forEach(r => (r?.games || []).forEach(game)));
  (f.final?.games || []).forEach(game);
  return out;
}

// The bullet card's rows wrap and its type steps down, but not forever: a
// card with more words than this would spill out of the frame.
const CARD_FIT_CHARS = 620;

// -> [{ code, msg }] for one design of slide n. partner (optional): the
// other half of a section that fills 2 slides (a bracket): the slide's lines
// are looked for across both halves.
function designProblems(design, plan, n, { partner = null } = {}) {
  const problems = [];
  const text = [...stringsIn(design.fields), ...bracketLines(design), ...(partner ? [...stringsIn(partner.fields), ...bracketLines(partner)] : [])].join('\n');
  const flat = squash(text);
  // Instructions are never printed. (A table's column header or a line the
  // brief writes as a whole line of a slide is the person's copy even when
  // the model filed it as a label: live, "Career Losses" was a "label", so
  // every list titled "...Most Career Losses" failed and an AI layout won.)
  blockingInstructions(plan).forEach(item => {
    const words = squash(item.text.replace(/^[([{\s]+|[)\]}\s:]+$/g, ''));
    if (words.trim().split(' ').length >= 2 && flat.includes(words)) problems.push({ code: 'instruction', msg: `it prints the instruction "${item.text}" (instructions are never copy)` });
  });
  stringsIn(design.fields).forEach(value => {
    const m = String(value).match(LABEL_PRINTED);
    if (m && !plan.copy.some(c => norm(c.text).includes(norm(m[0]).trim()))) problems.push({ code: 'instruction', msg: `"${CORE.clean(value).slice(0, 60)}" prints the label "${m[0].trim()}"` });
  });
  // Copy it says it holds, word for word.
  const byId = new Map(plan.copy.map(c => [c.id, c]));
  design.uses.forEach(id => {
    const item = byId.get(id);
    if (item && !holds(text, item)) problems.push({ code: 'copy', msg: `copy ${id} "${item.text}" is not on it word for word` });
  });
  // No copy line of this slide dropped.
  plan.copy.filter(c => c.slide === n && REQUIRED_ROLES.has(c.role)).forEach(item => {
    if (!holds(text, item) && !design.uses.includes(item.id)) problems.push({ code: 'dropped', msg: `it leaves out the ${item.role} "${item.text}" (every line of the slide is used)` });
  });
  // Slot roles: a quote slot holds only quote copy, a stat slot only stats.
  roleProblems(design, plan).forEach(p => problems.push(p));
  // Nothing invented: every printed string comes from this slide's own words
  // (or its X posts). An added column ("TEAM"), row, name or line is refused.
  inventedStrings(design.fields, sourceOf(plan, n)).forEach(value => problems.push({ code: 'invented', msg: `"${CORE.clean(value).slice(0, 60)}" is not in slide ${n}'s words (print only the brief's own words: no added column, row, name or line)` }));
  // A footnote mark or *emphasis* the person wrote stays ("123*").
  plan.copy.filter(c => c.slide === n && /\*/.test(c.text) && (design.uses.includes(c.id) || holds(text, c))).forEach(c => {
    const marked = c.text.match(/[^\s*]*\*+[^\s]*/g) || [];
    if (marked.some(tok => !text.toLowerCase().includes(tok.toLowerCase()))) problems.push({ code: 'copy', msg: `"${c.text}" loses its "*" mark (keep the person's marks)` });
  });
  // Every line of the slide, for a written carousel slide or a table / groups.
  const sk = skeletonSlide(plan, n);
  if (sk && !TWEET_TEMPLATES.has(design.template)) {
    if (sk.table && LIST_TEMPLATES.has(design.template)) {
      const rows = Array.isArray(design.fields.rows) ? design.fields.rows.length : 0;
      if (rows < Math.min(sk.table.rows.length, 10)) problems.push({ code: 'dropped', msg: `it shows ${rows} of the table's ${sk.table.rows.length} rows: keep every row` });
      tableProblems(design, sk.table).forEach(p => problems.push(p));
    }
    // (Every slide, a one-slide brief too: live, a one-slide brief lost its quote unseen.)
    {
      const words = new Set(squash(text).trim().split(' '));
      const told = plan.instructions.map(i => norm(i.text));
      const lines = [sk.title, ...sk.items].filter(Boolean).filter(line => !told.some(t => t && (t.includes(norm(line)) || norm(line).includes(t) && t.length > 6)));
      // (A bare lead-in such as "Left:" or "They receive:" may sit as a panel's label: not counted.)
      // (A one-slide brief: a line counts as left out when most of its own words
      // are missing, so a quote dropped whole is caught and a trimmed title is not.)
      const one = plan.read.skeleton.slides.length <= 1 && !sk.table && !sk.groups;
      const missing = lines.filter(line => !/^[^:]{1,40}:\s*$/.test(line) || line.split(' ').length > 3).map(line => line.replace(LABEL_LEAD, '')).filter(line => {
        const want = wordsOf(line).filter(w => w.length > 1);
        if (one) { const key = want.filter(w => w.length > 2 && !STOP_WORDS.has(w)); const k = key.length ? key : want; return k.length >= 2 && k.filter(w => !words.has(w)).length * 2 >= k.length; }
        return want.length && want.filter(w => !words.has(w)).length > (want.length > 8 ? 1 : 0);
      });
      if (sk.table && LIST_TEMPLATES.has(design.template)) missing.length = 0;
      missing.slice(0, 3).forEach(line => problems.push({ code: 'dropped', msg: `it leaves out "${CORE.clean(line).slice(0, 80)}" (every line of the slide is used)` }));
    }
  } else if (sk && sk.tweetsOnly === false && TWEET_TEMPLATES.has(design.template) && !sk.tweets.length) {
    problems.push({ code: 'rule', msg: `slide ${n} has no X post, so a tweet card can't show it` });
  }
  // A team on a list row draws its logo: only a team the slide's words name.
  if (TEAM_ROW_TEMPLATES.has(design.template)) {
    const src = squash(sourceOf(plan, n));
    const teams = [design.fields.team, ...(Array.isArray(design.fields.rows) ? design.fields.rows.map(r => r?.team) : [])].map(t => CORE.clean(t)).filter(Boolean);
    [...new Set(teams)].filter(t => !src.includes(squash(t))).slice(0, 3).forEach(t => problems.push({ code: 'invented', msg: `the team "${t}" is not in slide ${n}'s words (leave a row's team empty when the brief doesn't name it)` }));
  }
  if (sk && sk.tweetsOnly && !TWEET_TEMPLATES.has(design.template)) problems.push({ code: 'rule', msg: `slide ${n} is only X posts: show them as twitter-quote (1) or twitter-multi (2-3)` });
  // A text card prints each line once (live: a bullet card whose two rows
  // both repeated its title).
  if (TEXT_CARDS.has(design.template)) {
    const f = design.fields || {};
    const printed = [f.title, f.headline, f.question, f.body, f.quote, f.text, ...[f.rows, f.bullets, f.pills].flatMap(list => (Array.isArray(list) ? list : []))]
      .map(v => (typeof v === 'string' ? v : v?.text)).filter(v => typeof v === 'string' && wordsOf(v).length >= 2).map(v => squash(v));
    const twice = printed.find((v, i) => printed.indexOf(v) !== i);
    if (twice) problems.push({ code: 'duplicate', msg: `"${twice.trim().slice(0, 60)}" is printed twice (each line of the slide once)` });
  }
  // A list's title is never its own rows (live: an untitled list's title
  // was "1. Noah Kessler - 9.71\n2. Andre Baptiste - 9.74"): each line of a
  // multi-line field is checked against the rows.
  if (LIST_TEMPLATES.has(design.template) && Array.isArray(design.fields?.rows)) {
    const titleLines = String(design.fields.title || '').split(/\n/).map(squash).filter(l => l.trim());
    const rowHit = design.fields.rows.find(r => {
      const name = squash(r?.entity ?? r?.name ?? r?.team ?? '');
      const value = squash(r?.subtitle ?? r?.metric1 ?? (Array.isArray(r?.stats) ? r.stats[0] : '') ?? '');
      return name.trim() && titleLines.some(l => l === name || (value.trim() && l.includes(name) && l.includes(value)));
    });
    if (rowHit) problems.push({ code: 'duplicate', msg: `the title repeats the row "${CORE.clean(rowHit.entity || rowHit.name || '')}" (a list's title is its heading${sk?.carouselTitle ? `, here "${sk.carouselTitle}"` : ''}, never a row)` });
  }
  // A heading that is a group's label line ("Wizards receive:") is never the
  // slide's title: it reads as a cut-off sentence.
  const head = labelTitle(design, sk);
  if (head) problems.push({ code: 'duplicate', msg: `the title "${head}" is a label line of the slide, not its heading (use ${sk?.carouselTitle ? `the carousel headline "${sk.carouselTitle}"` : 'the slide\'s own heading'})` });
  // Fit: the bullet card.
  if (design.template === 'asap-template-1') {
    const rows = Array.isArray(design.fields.rows) ? design.fields.rows : [];
    const chars = String(design.fields.title || '').length + rows.reduce((sum, row) => sum + String(typeof row === 'string' ? row : row?.text || '').length, 0);
    if (chars > CARD_FIT_CHARS) problems.push({ code: 'overflow', msg: `the bullet card holds about ${CARD_FIT_CHARS} characters; this has ${chars}, so it would overflow: pick a template that fits` });
  }
  return problems;
}

// The design's title when it is one of the slide's label lines: a line that
// ends with ":" ("Wizards receive:"), or a group's sub-label line. -> the title or ''.
function labelTitle(design, sk) {
  const title = CORE.clean(design?.fields?.title || design?.fields?.headline || '');
  if (!title) return '';
  if (/:\s*$/.test(title)) return title;
  const subs = (Array.isArray(design?.fields?.sections) ? design.fields.sections : []).map(x => squash(x?.sub || '')).filter(x => x.trim());
  return subs.includes(squash(title)) ? title : '';
}
// A label-line title replaced by the carousel's headline (or the slide's own
// title) before the checks: the person's heading, never a cut-off label.
function fixLabelTitle(design, sk) {
  if (!labelTitle(design, sk)) return design;
  const key = design.fields.title != null ? 'title' : 'headline';
  const better = CORE.clean(sk?.title && !/:\s*$/.test(sk.title) ? sk.title : sk?.carouselTitle || '');
  return better ? { ...design, fields: { ...design.fields, [key]: better } } : design;
}
const TWEET_TEMPLATES = new Set(['twitter-quote', 'twitter-multi']);
const TEXT_CARDS = new Set(['asap-template-1', 'bullets-photo', 'cover', 'question', 'quote-card']);
const TEAM_ROW_TEMPLATES = new Set(['listicle-type-1', 'listicle-type-2', 'stat-table']);
// A pasted table on a list design: each printed row is one of the table's
// rows (found by its name), each table row is printed once, nothing is added,
// and each row's values come from that same row (a swapped stat or a copied
// row is refused, not only a missing one). -> [{ code, msg }]
const ROW_KEYS = new Set(['rank', 'team', 'photo', 'image', 'logo', 'src', 'url', 'id', 'change', 'league', 'color', 'colour']);
function tableProblems(design, table) {
  const rows = Array.isArray(design.fields?.rows) ? design.fields.rows : [];
  if (!rows.length || !table?.rows?.length) return [];
  const out = [];
  const src = table.rows.map(r => ({ cells: [r.rank, ...r.cells].filter(Boolean), key: squash([r.rank, ...r.cells].join(' ')) }));
  const nameOf = r => CORE.clean(r?.entity ?? r?.name ?? r?.player ?? '');
  const cellMatch = (cell, name) => {
    const a = nameKey(cell).trim();
    const b = nameKey(name).trim();
    if (!a || !b) return 0;
    if (a === b) return 2;
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    return short.length >= 4 && ` ${long} `.includes(` ${short} `) ? 1 : 0;
  };
  const used = new Set();
  rows.forEach(r => {
    const name = nameOf(r);
    if (!name) return;
    const scored = src.map((row, i) => ({ i, score: Math.max(0, ...row.cells.map(c => cellMatch(c, name))) })).filter(x => x.score && !used.has(x.i)).sort((a, b) => b.score - a.score);
    if (!scored.length) {
      const twice = src.some((row, i) => used.has(i) && row.cells.some(c => cellMatch(c, name)));
      out.push({ code: twice ? 'dropped' : 'invented', msg: twice ? `"${name}" is printed twice (each row of the table once)` : `the row "${name}" is not in the table (print only the table's own rows)` });
      return;
    }
    const at = scored[0].i;
    used.add(at);
    // Its values: from this row of the table.
    const values = [];
    Object.entries(r || {}).forEach(([k, v]) => { if (!ROW_KEYS.has(k.toLowerCase()) && !['entity', 'name', 'player'].includes(k)) values.push(...stringsIn(v)); });
    const wrong = values.map(v => CORE.clean(v)).filter(v => squash(v).trim() && !src[at].key.includes(squash(v)));
    if (wrong.length) out.push({ code: 'invented', msg: `"${name}" shows ${wrong.slice(0, 2).map(v => `"${v}"`).join(', ')}, which ${wrong.length > 1 ? 'are' : 'is'} not in ${name}'s row of the table (keep each row's own values)` });
  });
  const missing = src.length - used.size;
  if (missing > 0 && used.size < Math.min(src.length, 10)) out.push({ code: 'dropped', msg: `${missing} of the table's rows ${missing > 1 ? 'are' : 'is'} not on it: print every row once` });
  return out.slice(0, 4);
}
const skeletonSlide = (plan, n) => (plan?.read?.skeleton?.slides || []).find(sk => sk.n === n) || null;
// Slide n's own words: its section of the brief and its X posts (no
// skeleton: the whole brief, as written in the plan's copy and instructions).
function sourceOf(plan, n) {
  const sk = skeletonSlide(plan, n);
  const tweets = plan?.read?.tweets || [];
  if (!sk) return [plan?.read?.brief || '', ...plan.copy.map(c => c.text), ...tweets.map(t => t.text || '')].join('\n');
  const mine = tweets.filter(t => sk.tweets.includes(t.link || t.url));
  // The people a photo note names may label a side ("Keaton Wagler: Pick No. 5").
  const named = [...(sk.dir?.photo?.people || []), ...(plan.sides || []).filter(x => x.slide === n).map(x => x.name)];
  // (Slide 1 also owns the words written above its cover: the doc's title.)
  const docTitle = n === 1 ? (plan.read?.skeleton?.docTitle || '') : '';
  // (An untitled later slide may carry the carousel's headline as its heading.)
  return [docTitle, sk.title, sk.carouselTitle || '', ...sk.items, ...named, ...mine.map(t => `${t.text || ''} ${t.authorName || ''} ${t.handle || ''}`)].join('\n');
}
// The plan's instructions that may never be printed: not a table's column
// header (or its rank header) nor a group's title, which the brief writes as
// its own copy line even when the model filed it as a label. Labels FrameUp
// strips ("SLIDE 2 –", "Cover:"), photo notes, wishes and any other line the
// model calls a direction stay blocking.
// Words that make a short line a direction or a doc label, never a heading.
const HEADING_NOT_COPY = /\b(?:slide|post|cover|headline|title|pic|pics|picture|image|img|photo|ref|reference|highlight|colou?r|make|design|note|frames?|layout|mood|caption|swipe|tweet|link)\b|^\(|\)$/i;
function blockingInstructions(plan) {
  const sks = plan?.read?.skeleton?.slides || [];
  if (!sks.length) return plan.instructions;
  const key = t => norm(String(t || '').replace(/[:\s]+$/, ''));
  const lines = new Set();
  const rows = new Set();
  sks.forEach(sk => {
    if (sk.table) [sk.table.rankHeader, ...(sk.table.headers || [])].map(key).filter(Boolean).forEach(k => lines.add(k));
    // (The whole header row, "Team | GP | W | L | OTL | PTS", filed as one
    // note: the table's own column names, never a direction. Live round 2:
    // every table design was refused and the reply fell back to two Covers.)
    if (sk.table && (sk.table.headers || []).length) rows.add(squash([sk.table.rankHeader, ...sk.table.headers].filter(Boolean).join(' ')).trim()).add(squash(sk.table.headers.join(' ')).trim());
    (sk.groups || []).forEach(g => { const k = key(g.title); if (k) lines.add(k); });
    // A short heading line of the slide with lines under it ("Semifinal 1",
    // "Round 1", "Final") that the model filed as a label is the person's
    // section title, not a direction (live: the draw's round names were cut).
    const own = [sk.title, ...sk.items].map(x => CORE.clean(x || ''));
    own.forEach((line, i) => {
      const words = line.split(' ').filter(Boolean);
      if (!line || words.length > 4 || i === own.length - 1 || /[:→=@#]|https?:|\/\/|--/.test(line) || HEADING_NOT_COPY.test(line)) return;
      lines.add(key(line));
    });
  });
  return plan.instructions.filter(i => !(lines.has(key(i.text)) && (i.kind === 'label' || sks.some(sk => sk.table || sk.groups))) && !rows.has(squash(i.text).trim()));
}
// A skeleton slide without the lines the plan filed as directions ("image of
// ohtani bat flip", "use headshots for each player, ES blue bg"), so
// FrameUp's own designs of it (fallbackDesigns) never print a note as a
// bullet or a row. A table's headers and a group's title stay (they are copy
// the model may file as a label). -> the slide (a copy when lines went).
const HEADER_LABEL_RE = /^\s*((?:cover(?:\s+(?:slide|page))?|slide\s*#?\s*\d{1,2}|post\s*#?\s*\d{1,2}|page\s*\d{1,2})\s*(?:[:.\-\u2013\u2014|]+|\s)\s*)(\S.*)$/i;
function headerLabelOnly(text) {
  const m = String(text || '').match(HEADER_LABEL_RE);
  return m ? m[1].replace(/[\s:.\-\u2013\u2014|]+$/, '') : String(text || '');
}
function withoutInstructions(plan, sk) {
  if (!sk || !plan || !Array.isArray(plan.instructions) || !plan.instructions.length) return sk;
  // (A slide label the model filed with its heading, "SLIDE 5 - THE POWER
  // FORWARD": the label part is the direction, the heading after it is copy.)
  const told = blockingInstructions(plan).map(i => norm(headerLabelOnly(i.text).replace(/[:\s]+$/, ''))).filter(t => t.length >= 4);
  if (!told.length) return sk;
  const isNote = line => {
    const l = norm(String(line || '').replace(/[:\s]+$/, ''));
    if (!l) return false;
    return told.some(t => t === l || (t.split(' ').length >= 3 && l.includes(t) && t.length >= l.length * 0.6) || (l.split(' ').length >= 3 && t.includes(l)));
  };
  const items = (sk.items || []).filter(line => !isNote(line));
  const title = isNote(sk.title) ? '' : sk.title;
  if (items.length === (sk.items || []).length && title === sk.title) return sk;
  return { ...sk, title, items };
}
// Field keys that are never printed copy (logo lookups, layout ids, colours,
// generated ranks, a highlight target that names a printed row).
// (A bracket game's "winner" is "a" or "b": which side won, never printed.)
const NOT_PRINTED = new Set(['rank', 'team', 'league', 'layout', 'color', 'colour', 'accent', 'highlight', 'url', 'src', 'image', 'photo', 'logo', 'logosrc', 'change', 'sport', 'id', 'answer', 'tweeturls', 'built', 'side', 'slot', 'winner', 'part']);
// -> the printed strings of fields that are not in source (word for word, or
// for a short value split from a line, every word in it).
function inventedStrings(fields, source) {
  const src = squash(source);
  const words = new Set(src.trim().split(' '));
  const out = [];
  const walk = (value, key) => {
    if (NOT_PRINTED.has(String(key || '').toLowerCase())) return;
    if (typeof value === 'string' || typeof value === 'number') {
      const text = String(value);
      const sq = squash(text);
      if (!sq.trim()) return;
      if (src.includes(sq)) return;
      // Pieces joined by a label mark or a dash ("Name: line", "A - B") each come from the brief.
      const pieces = text.split(/\s*[:|\n•–—/]\s*|\s+-\s+|,\s+/).map(squash).filter(p => p.trim());
      const fine = piece => src.includes(piece) || (piece.trim().split(' ').length <= 4 && piece.trim().split(' ').every(w => words.has(w)));
      if (pieces.length && pieces.every(fine)) return;
      out.push(text);
      return;
    }
    if (Array.isArray(value)) value.forEach(item => walk(item, key));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => walk(v, k));
  };
  walk(fields, '');
  return out.slice(0, 6);
}

// The strict form of inventedStrings, for the last check on every design
// shown: each printed string (or each piece of it, cut at a label mark, a
// dash, a pipe, a slash, a bullet or ", ") is a run of the source's words IN
// ORDER. A few brief words reshuffled into a new phrase are not the person's
// copy (live eval 2026-12-08: slide 1's second option printed "College
// football freshmen" from "9 Freshmen Who Changed College Football This
// Fall", which the word-bag check let through). Case, punctuation, *stars*
// and a number's thousands comma ("1,708" / "1708") do not count.
// -> the printed strings that are not traceable.
const traceKey = text => squash(String(text ?? '').replace(/(\d),(?=\d{3}\b)/g, '$1'));
function untracedStrings(fields, source) {
  const src = traceKey(source);
  const out = [];
  const walk = (value, key) => {
    const k = String(key || '');
    if (NOT_PRINTED.has(k.toLowerCase()) || (k && VERBATIM_SKIP_KEY.test(k))) return;
    if (typeof value === 'string' || typeof value === 'number') {
      const text = String(value);
      const sq = traceKey(text);
      // (Ranks, bare numbers and marks: "1.", "#3", "-".)
      if (!sq.trim() || /^[\d\s.,:%+\-#()/]+$/.test(text.replace(/\*/g, '').trim())) return;
      if (src.includes(sq)) return;
      const pieces = text.split(/\s*[:|\n•–—/]\s*|\s+-\s+|,\s+/).map(traceKey).filter(p => p.trim());
      if (pieces.length && pieces.every(p => src.includes(p))) return;
      out.push(text);
      return;
    }
    if (Array.isArray(value)) value.forEach(item => walk(item, key));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([kk, v]) => walk(v, kk));
  };
  walk(fields, '');
  return out;
}

// The strings at a slot path ("a.quote", "lines", "stats": every item).
function slotStrings(fields, path) {
  let cur = [fields];
  for (const key of path.split('.')) cur = cur.flatMap(v => (v && typeof v === 'object' ? (Array.isArray(v) ? v.map(x => x?.[key]) : [v[key]]) : []));
  return stringsIn(cur);
}
// -> [{ code: 'role', msg }] for copy placed in a slot of another kind.
function roleProblems(design, plan) {
  const slots = SLOT_ROLES[design.template];
  if (!slots) return [];
  const out = [];
  Object.entries(slots).forEach(([path, roles]) => {
    const text = squash(slotStrings(design.fields, path).join(' '));
    if (!text.trim()) return;
    plan.copy.forEach(item => {
      if (roles.includes(item.role) || wordsOf(item.text).length < 2 || !text.includes(squash(item.text))) return;
      out.push({ code: 'role', msg: `the ${item.role} "${item.text}" is in the ${path} slot, which only takes ${roles.join(' / ')} copy (a fact is never shown as a quote)` });
    });
  });
  return out;
}

// What a new layout needs from the plan for slide n (frameup-layout-ai-core
// dataFrom): the headline, bullets, quotes and, for a Left / Right slide, the
// two sides (each side's name from the copy or its photo directive, its facts
// word for word). -> { ask, versus, subject, photos: [{ slot, who }] }
function layoutInput(plan, n = 1) {
  const copy = plan.copy.filter(c => c.slide === n);
  const of = role => copy.filter(c => c.role === role).map(c => c.text);
  const left = of('left');
  const right = of('right');
  const photoFor = slot => plan.photos.find(p => p.slide === n && p.slot === slot) || null;
  const sideOf = slot => (plan.sides || []).find(x => x.slide === n && x.side === slot) || null;
  const names = of('name');
  // A two-state contrast of one subject (Before / After, Then / Now): the
  // sides are states, not people (the layout's BEFORE / AFTER tags, one photo).
  const states = Boolean(left.length && right.length && sideOf('left')?.person === false && sideOf('right')?.person === false);
  const nameOf = (slot, i) => sideOf(slot)?.name || photoFor(slot)?.who || names[i] || '';
  const versus = left.length && right.length && !states ? {
    a: { name: nameOf('left', 0), facts: left },
    b: { name: nameOf('right', 1), facts: right },
  } : null;
  // Who each side's photo search looks for: its photo directive, else the
  // side's name when the side is a person (never a state like "Before").
  // (A photo the plan gave without a side slot counts for the side it names: "Nikola Jokic" for side "Jokic".)
  const last = text => nameKey(text).trim().split(' ').pop() || '';
  const namedPhoto = name => (name ? plan.photos.find(p => p.slide === n && p.slot === 'main' && last(p.who) === last(name)) : null);
  const whoOf = (slot, i) => photoFor(slot)?.who || (sideOf(slot)?.person === false ? '' : (namedPhoto(nameOf(slot, i))?.who || nameOf(slot, i)));
  const sideWho = versus ? { left: whoOf('left', 0), right: whoOf('right', 1) } : null;
  const quotes = of('quote').map((text, i) => ({ text, name: of('speaker')[i] || '' }));
  // "38 PTS" -> { value: 38, label: PTS } (a stat the person wrote, split for the number layouts).
  // (A stat line that starts with its number is a big value and its label: "100 assists in a season".)
  const stats = of('stat').map(text => { const m = String(text).match(/^\s*([$£€]?[\d.,]+[%kKmM+]?)\s+(.{1,36})$/) || String(text).match(/^\s*(.{1,18}?)\s+([$£€]?[\d.,]+[%kKmM+]?)\s*$/); return m ? (/\d/.test(m[1]) ? { value: m[1], label: m[2] } : { value: m[2], label: m[1] }) : null; }).filter(Boolean);
  const sides = states ? [{ label: sideOf('left').name, text: left.join(' ') }, { label: sideOf('right').name, text: right.join(' ') }] : [];
  const headline = of('headline')[0] || of('title')[0] || '';
  // A pasted table goes to the layout as its rows (rank text as typed), never as bullets.
  const table = skeletonSlide(plan, n)?.table;
  const ask = { headline, bullets: versus || states || table ? [] : slideLines(plan, n, copy, headline), quotes, stats, ...(table ? { table: { headers: table.headers || [], rows: table.rows.map(r => ({ rank: r.rank, cells: r.cells.slice() })) } } : {}), ...(sides.length ? { sides } : {}) };
  const lead = photoFor('left') || photoFor('main') || plan.photos.find(p => p.slide === n) || null;
  return {
    ask, versus, sideWho,
    subject: sideWho?.left || versus?.a.name || lead?.who || plan.subject || '',
    photos: versus ? [sideWho.left ? (photoFor('left') || { who: sideWho.left }) : null, sideWho.right ? (photoFor('right') || { who: sideWho.right }) : null].filter(Boolean) : (lead ? [lead] : []),
  };
}

// A new layout's lines for slide n, in the brief's order. Grouped sections
// ("NEW YORK LIBERTY" + its bullets, 2-4 times) keep every section title
// right before its own lines (live: the plan called the team names "name"
// copy, the layout was never given them, and four teams' facts lost whose
// they were). Otherwise the slide's bullet / subhead / text copy, plus a
// name the person wrote as a whole line of the slide, sorted by where each
// sits in the brief.
function slideLines(plan, n, copy, headline) {
  const sk = skeletonSlide(plan, n);
  if (sk?.groups?.length >= 2) return sk.groups.flatMap(g => [g.title, ...g.lines]).map(CORE.clean).filter(line => line && norm(line) !== norm(headline));
  const whole = new Set((sk?.items || []).map(norm));
  const picked = copy.filter(c => ['bullet', 'subhead', 'text'].includes(c.role) || (c.role === 'name' && whole.has(norm(c.text))));
  const src = norm(sk ? [sk.title, ...sk.items].join('\n') : (plan.read?.brief || ''));
  const at = c => { const i = src.indexOf(norm(c.text)); return i < 0 ? Infinity : i; };
  return picked.map((c, i) => ({ c, i, at: at(c) })).sort((a, b) => (a.at - b.at) || (a.i - b.i)).map(x => x.c.text);
}
// Slide n's own words, for its new layout (the layout reads its story text
// from them): never the whole brief, whose other slides' copy and "SLIDE 2 -"
// labels would print on this slide. '' without a structure read.
function slideText(plan, n) {
  const sk = skeletonSlide(plan, n);
  if (!sk) return '';
  return [n === 1 ? plan.read?.skeleton?.docTitle || '' : '', sk.title, ...sk.items].filter(Boolean).join('\n');
}
// The slide's own lines a new layout leaves out (its scene's printed text,
// compared word by word, so a line split over two layers still counts):
// every section title and line of grouped sections, else every required
// copy line of the slide. A two-sided slide is checked by its own rules.
function layoutMisses(plan, n, scene) {
  if (!scene || isComparison(plan, n) || !keepsStructure(plan, { template: '' }, n)) return [];
  const printed = [];
  const walk = value => { if (!value || typeof value !== 'object') return; if (Array.isArray(value)) { value.forEach(walk); return; } if (typeof value.text === 'string') printed.push(value.text); Object.entries(value).forEach(([k, v]) => { if (k !== 'facts' && v && typeof v === 'object') walk(v); }); };
  walk(scene.layers || []);
  const have = new Set(squash(printed.join(' ')).trim().split(' '));
  const sk = skeletonSlide(plan, n);
  // (A table: every row's name and values, as typed.)
  // (And every other line of the slide, whatever role the plan gave it: live,
  // a layout printed a table's header row and footnote and none of its 6 rows.)
  const ownLines = slideOwnLines(plan, n);
  const want = sk?.groups?.length >= 2
    ? sk.groups.flatMap(g => [g.title, ...g.lines])
    : [...(sk?.table ? sk.table.rows.flatMap(r => r.cells) : []), ...plan.copy.filter(c => c.slide === n && ['headline', 'title', 'subhead', 'bullet', 'text', 'quote'].includes(c.role)).map(c => c.text), ...ownLines];
  return want.filter(line => { const w = wordsOf(line); return w.length && w.some(x => !have.has(x)); });
}

// The lines slide n prints, as the person wrote them (its title and items,
// minus instructions and a table's own cells): a new layout must hold every
// one (layoutMisses here, frameup-layout-ai-core validate via data.lines).
function slideOwnLines(plan, n) {
  const sk = skeletonSlide(plan, n);
  if (!sk) return [];
  const told = plan.instructions.map(i => norm(i.text));
  const tableWords = new Set(sk.table ? squash([...(sk.table.headers || []), sk.table.rankHeader || '', ...sk.table.rows.flatMap(r => [r.rank, ...r.cells])].join(' ')).trim().split(' ') : []);
  const all = [sk.title, ...sk.items].filter(Boolean);
  // (A quote's lead-in always prints, whatever the plan filed it as.)
  const lead = new Set(all.filter((line, i) => leadsQuote(all.map(CORE.clean), i)));
  // A table's rows are lines too (as typed: "1. Saquon Barkley 2,005"), so a
  // row read wrong (a name or value split at a thousands comma) fails validate.
  return all.filter(line => lead.has(line) || QUOTED_LINE.test(line) || !(CORE.isDirectionLine && CORE.isDirectionLine(CORE.clean(line)))).filter(line => lead.has(line) || !told.some(t => t && (t.includes(norm(line)) || (norm(line).includes(t) && t.length > 6)))).filter(line => !sk.table || (sk.table.rows.length <= 8 && /\d/.test(line) && /[A-Za-z]{2}/.test(line)) || !wordsOf(line).every(w => tableWords.has(w))).map(line => line.replace(LABEL_LEAD, ''));
}

// A new layout's own literal words that are not the person's (live: a
// kicker pill "CHIEFS DEFENSE" over "Opponents are converting just 29% of
// third downs."). -> the scene without those layers. Bound data is the
// person's copy (checked by layoutMisses); a short number or mark (a row
// index, "/") is the layout's own.
function dropInventedLayers(plan, n, scene, data = null) {
  if (!scene || !Array.isArray(scene.layers)) return { scene, dropped: [] };
  const have = new Set(squash(`${sourceOf(plan, n)}\n${slideText(plan, n)}`).trim().split(' '));
  const dropped = [];
  // The server's own guess bound in (the subject or team the layout names):
  // printed only when the slide's words name it.
  const guessed = layer => {
    const key = typeof layer?.bind === 'string' ? layer.bind.split('.')[0] : '';
    if (!data || !['subject', 'team'].includes(key)) return false;
    const words = wordsOf(data[key]);
    return words.length > 0 && words.some(w => !have.has(w));
  };
  const invented = layer => {
    if (guessed(layer)) return true;
    if (!layer || typeof layer.text !== 'string' || layer.bind || !(layer.type || layer.role)) return false;
    const words = wordsOf(layer.text);
    if (!words.length || (/^[\d\s.,:%+\-#()/|]+$/.test(layer.text) && layer.text.trim().length <= 3)) return false;
    return words.some(w => !have.has(w));
  };
  // A line the layout prints twice (a caps headline, then the same words as
  // body; live: slide 7's one sentence both ways): shown once, the first time.
  const seen = new Set();
  const repeat = layer => {
    if (!layer || typeof layer.text !== 'string' || !(layer.type || layer.role)) return false;
    const key = squash(layer.text).trim();
    if (key.split(' ').length < 4) return false;
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  };
  const layers = scene.layers.filter(layer => { if (invented(layer) || repeat(layer)) { dropped.push(layer.text || layer.bind); return false; } return true; });
  return { scene: dropped.length ? { ...scene, layers } : scene, dropped };
}

// ─── The plan's own reading, checked (hard constraints, no re-reading) ─────
// Slide n is a comparison by the plan's reading: its structure / slide shape,
// or two sides named.
const isComparison = (plan, n = 1) => Boolean(plan && ((n === 1 && plan.structure === 'comparison') || /comparison|versus/.test((plan.slides || []).find(sl => sl.n === n)?.shape || '') || (plan.sides || []).filter(x => x.slide === n).length === 2));
// The names a side label may carry: the plan's sides and photos (full name and
// surname), and the two people the brief itself sets against
// each other ("Jokic vs Embiid" + a "Name:" line each, readVersus). The brief's
// own read matters when the plan named only one person (live versus-colon:
// photos [Nikola Jokić] only, so "Embiid:" was never a name either).
const sideNames = (plan, n, brief = '') => {
  const v = brief ? CORE.readVersus(brief) : null;
  const fromBrief = v && !v.a.state && !v.b.state ? [v.a.name, v.b.name] : [];
  return [...(plan.sides || []).filter(x => x.slide === n).map(x => x.name), ...plan.photos.filter(p => p.slide === n).flatMap(p => [p.who, p.who.split(' ').slice(-1)[0]]), ...(n === 1 ? fromBrief : [])].filter(name => name && name.length > 2);
};
const escapeRe = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The label a copy line still starts with ("Player A: ", "Before - ", and in a
// comparison a side's own name + ":" as in "Jokic: 26.4 PPG"), or ''.
// Names match with accents folded ("Jokić" names the "Jokic:" line).
function labelLead(item, plan, brief = '') {
  if (item.role === 'caption') return '';
  const m = item.text.match(LABEL_LEAD);
  if (m) return m[0];
  // A person's name + ":" leading a fact or quote line ("Jokic: 26.4 PPG");
  // a headline may use one as style ("Embiid: the MVP case").
  if (['headline', 'title', 'subhead'].includes(item.role)) return '';
  const re = name => new RegExp(`^\\s*${escapeRe(unaccent(name))}\\s*:\\s*(?=\\S)`, 'i');
  const plain = unaccent(item.text);
  const name = sideNames(plan, item.slide, brief).find(nm => re(nm).test(plain));
  if (!name) return '';
  // The same span of the line as written (folding can change its length).
  const want = plain.match(re(name))[0].length;
  let at = 0;
  for (let used = 0; at < item.text.length && used < want; at += 1) used += unaccent(item.text[at]).length;
  return item.text.slice(0, at);
}
// -> [{ code, msg }]: copy that still carries a label, or a comparison whose
// sides have no copy of their own (it would be designed as one list).
// brief (optional): the brief, so the people it sets against each other count as side names.
function planProblems(plan, brief = '') {
  if (!plan) return [];
  const problems = [];
  plan.copy.forEach(item => {
    const lead = labelLead(item, plan, brief);
    // A side's label ("Player A:", "Left side:", "Before -", "Jokic:"): the sides were not separated.
    if (lead) problems.push({ code: /^\s*(?:headline|subhead|sub-?head|title|cover|slide|post|bullets?|caption|kicker|photo|pic|image|quote|stats?|body|copy|dek|deck|note)\b/i.test(lead) ? 'label' : 'side-label', id: item.id, msg: `copy ${item.id} "${item.text}" starts with the label "${lead.trim()}": a label is an instruction, the copy is only the words after it` });
  });
  const slides = [...new Set([1, ...plan.slides.map(sl => sl.n)])];
  // (A slide whose own design is a two-person template already keeps both sides.)
  slides.filter(n => isComparison(plan, n) && !(plan.slides.find(sl => sl.n === n)?.designs || []).some(d => TWO_SIDED.has(d.template))).forEach(n => {
    const has = role => plan.copy.some(c => c.slide === n && c.role === role);
    if (!has('left') || !has('right')) problems.push({ code: 'sides', msg: `slide ${n} is a comparison but its copy has no ${!has('left') ? 'left' : 'right'} side: give each side's own lines role "left" / "right" (without the side label), "sides" with each side's name, and one photo per person side` });
  });
  return problems;
}
// The one plan-level repair turn: the problems, back to the model for the whole plan.
function planRepairPrompt(plan, problems, brief) {
  return [
    `Brief (between the lines):\n-----\n${brief}\n-----`,
    `Your plan: ${JSON.stringify({ structure: plan.structure, copy: plan.copy.map(({ id, slide, role, text }) => ({ id, slide, role, text })), instructions: plan.instructions.map(i => i.text), photos: plan.photos, sides: plan.sides || [] }).slice(0, 9000)}`,
    `It breaks these rules: ${problems.map(p => p.msg).join(' | ')}`,
    'Return the whole plan again, corrected (same JSON shape as before, designs included), changing nothing else.',
  ].join('\n\n');
}
// Last resort when the repair did not come back clean: a copy line's leading
// label is cut (what is left is still the person's words, verbatim).
function stripLabels(plan, brief = '') {
  if (!plan) return plan;
  const copy = plan.copy.map(item => {
    const lead = labelLead(item, plan, brief);
    const rest = lead ? CORE.clean(item.text.slice(lead.length)) : '';
    return rest ? { ...item, text: rest } : item;
  });
  const next = { ...plan, copy };
  if (plan.read) Object.defineProperty(next, 'read', { value: plan.read, enumerable: false, writable: true });
  return next;
}
// A design that keeps two sides two sides: a two-person template, or a new
// layout with two sides (people, or Before / After states).
const sidedOption = option => Boolean(option && (TWO_SIDED.has(option.template) || (option.template === 'ai-layout' && (option.layoutData?.versus || option.layoutData?.sides?.length === 2 || /split-facts|versus|before-after|comparison/.test(option.structure || '')))));
// The code's own plan for a two-sided brief when the AI plan is unavailable
// (frameup-brief-core.js readVersus): the same shape the model returns, so the
// same checks, photo searches (one per side) and new layout run on it.
function planFromVersus(versus, brief) {
  if (!versus) return null;
  let id = 0;
  const item = (role, text) => ({ id: `c${id += 1}`, slide: 1, role, text });
  const copy = [
    ...(versus.headline ? [item('headline', versus.headline)] : []),
    ...versus.a.facts.map(t => item('left', t)),
    ...versus.b.facts.map(t => item('right', t)),
  ];
  // Before / After (states, not people): no photo search for a side.
  const photos = [['left', versus.a], ['right', versus.b]].filter(([, s]) => s.name && !s.state).map(([slot, s]) => ({ slide: 1, slot, who: s.name }));
  const sides = [['left', versus.a], ['right', versus.b]].filter(([, s]) => s.name).map(([side, s]) => ({ slide: 1, side, name: s.name, person: !s.state }));
  return normalisePlan({ structure: 'comparison', posts: 1, post: 1, subject: versus.a.state ? '' : versus.a.name || '', copy, instructions: [], photos, sides, research: [], slides: [{ n: 1, shape: 'comparison', fit: 'none', designs: [] }], notes: [] }, brief);
}
const TWO_SIDED = new Set(['stats-double-ent', 'double-entity-quote']);
// Slide n needs a new layout: the plan says no fixed template fits (or only
// loses the structure), nothing passed the checks, or a Left / Right slide
// has no two-sided design left.
function needsLayout(plan, kept, n = 1) {
  const slide = plan.slides.find(sl => sl.n === n);
  const mine = kept.filter(k => k.n === n);
  const sided = plan.copy.some(c => c.slide === n && c.role === 'left') && plan.copy.some(c => c.slide === n && c.role === 'right');
  if (slide && slide.fit !== 'good') return true;
  if (!mine.length) return true;
  return sided && !mine.some(k => TWO_SIDED.has(k.option.template));
}
// A fixed design honestly fits next to a new layout: it keeps a two-sided
// slide two-sided.
const keepsStructure = (plan, option, n = 1) => !(plan.copy.some(c => c.slide === n && c.role === 'left') && plan.copy.some(c => c.slide === n && c.role === 'right')) || TWO_SIDED.has(option.template);

// Every design of the plan, checked: the plan's own problems plus the
// caller's hard checks (checkOption: limits, brand lint, sourced numbers).
// -> { kept: [{ n, design, option }], failed: [{ n, design, problems }] }
function validate(plan, check) {
  const kept = [];
  const failed = [];
  plan.slides.forEach(slide => {
    // The other half of a section on 2 slides (its first design).
    const other = plan.slides.find(sl => sl !== slide && sl.n === slide.n && (sl.part === 2) !== (slide.part === 2));
    const partner = other?.designs?.[0] || null;
    slide.designs = slide.designs.map(d => fixLabelTitle(d, skeletonSlide(plan, slide.n)));
    slide.designs.forEach((design, index) => {
      const problems = designProblems(design, plan, slide.n, { partner });
      let option = null;
      if (!problems.length) {
        const result = check({ template: design.template, why: design.why, layout: design.layout, fields: design.fields }, slide.n, index);
        if (result.option) option = result.option;
        else (result.errors || ['it breaks a template rule']).forEach(msg => problems.push({ code: 'rule', msg }));
      }
      if (option) kept.push({ n: slide.n, design, option, ...(slide.part === 2 ? { part: 2 } : {}) });
      else failed.push({ n: slide.n, design, problems, ...(slide.part === 2 ? { part: 2 } : {}) });
    });
  });
  return { kept, failed };
}

// The one repair turn: the exact problems, back to the model.
function repairPrompt(plan, failed, brief) {
  return [
    `Brief (between the lines):\n-----\n${brief}\n-----`,
    `Your copy list: ${JSON.stringify(plan.copy.map(({ id, slide, role, text }) => ({ id, slide, role, text })))}`,
    plan.notCopy.length ? `These "copy" items are not in the brief word for word, so they are not copy: ${plan.notCopy.map(c => `${c.id} "${c.text}"`).join('; ')}.` : '',
    `Your instructions (never printed): ${JSON.stringify(plan.instructions.map(i => i.text))}`,
    'These designs failed a hard check. Fix each one (another template if this one cannot hold the copy), changing nothing else:',
    failed.map(f => `slide ${f.n}: ${JSON.stringify({ template: f.design.template, uses: f.design.uses, fields: f.design.fields }).slice(0, 900)}\nProblems: ${f.problems.map(p => p.msg).join(' | ')}`).join('\n\n'),
    'Reply with JSON only: {"slides": [{"n": <slide>, "designs": [{"template", "layout", "uses", "why", "fields"}]}]}',
  ].filter(Boolean).join('\n\n');
}

// ─── The understand step: Opus, then Sonnet ────────────────────────────────
// The plan on the reason tier (Opus 5.5), with time for a loaded day. If it
// fails, or has not answered after limits.planHedgeMs, the same call starts on
// the fast tier (Sonnet 5.5) and the first good plan wins. Every attempt is
// logged. Shared by Design from a brief (brief-design.js) and Generate
// (es-generate.js). deps: aiPlan(args) -> { text, cost, model }, isBudgetError,
// templates (Generate's shapes), limits { planMs, planFastMs, planHedgeMs,
// doneBy }, now(), feature ('brief-design-plan' | 'generate-plan').
// -> Promise<{ plan, tier, attempts }>
// skeleton / tweets (optional): the brief's structure read and its fetched X
// posts, given to the model and kept on the plan (plan.read).
function runPlan({ workspace = 'instagram', brief, ownPhoto = false, track = {}, elapsed, onCost = () => {}, limits, now = Date.now, templates = {}, aiPlan, isBudgetError = () => false, feature = 'brief-design-plan', log = () => {}, skeleton = null, tweets = [], facts = '' }) {
  const attempts = [];
  const system = systemPrompt(workspace, templates);
  const read = skeleton || STRUCT.readSkeleton(brief);
  const messages = [{ role: 'user', content: userPrompt({ brief, ownPhoto, skeleton: read, tweets, facts }) }];
  const attempt = tier => {
    const t0 = now();
    const timeoutMs = tier === 'fast'
      ? Math.max(6000, Math.min(limits.planFastMs, limits.doneBy - elapsed() - 14000))
      // (A long carousel's plan is a longer reply: up to 40 s, inside the reply's own deadline.)
      : Math.max(8000, Math.min(read.slides.length > 5 ? Math.max(limits.planMs, 40000) : limits.planMs, limits.doneBy - elapsed() - 16000));
    return Promise.resolve().then(() => aiPlan({ workspace, system, messages, maxTokens: read.slides.length > 5 ? 6000 : 3600, timeoutMs, ...(tier === 'fast' ? { tier: 'fast' } : {}), track: { ...track, feature: tier === 'fast' ? `${feature}-fast` : feature } }))
      .then(reply => {
        onCost(Number(reply?.cost) || 0);
        const plan = normalisePlan(extractJson(reply?.text), brief, { skeleton: read, tweets });
        attempts.push({ tier, ok: Boolean(plan), ms: now() - t0, model: String(reply?.model || ''), ...(plan ? {} : { error: 'the reply was not a plan' }) });
        return { plan };
      }, error => {
        attempts.push({ tier, ok: false, ms: now() - t0, error: String(error?.message || error).slice(0, 120) });
        if (isBudgetError(error) || error?.code === 'free-mode') return { plan: null, stop: true };
        log(tier, error);
        return { plan: null };
      });
  };
  return new Promise(resolve => {
    let done = false;
    let pending = 0;
    let fastStarted = false;
    let timer = null;
    const finish = value => { if (done) return; done = true; clearTimeout(timer); resolve({ ...value, attempts }); };
    const startFast = () => {
      if (fastStarted || done) return;
      fastStarted = true;
      clearTimeout(timer);
      if (limits.doneBy - elapsed() < 20000) { if (!pending) finish({ plan: null }); return; }
      run('fast');
    };
    function run(tier) {
      pending += 1;
      attempt(tier).then(res => {
        pending -= 1;
        if (res.plan) { finish({ plan: res.plan, tier: tier === 'fast' ? 'fast' : 'reason' }); return; }
        if (res.stop) { finish({ plan: null }); return; }
        if (!fastStarted) startFast();
        else if (!pending) finish({ plan: null });
      });
    }
    timer = setTimeout(startFast, limits.planHedgeMs);
    run('reason');
  });
}

// ─── Generate (es-generate.js): the plan as validation, never an override ──
// What the writer is told the planner read: the person's copy (word for
// word), the instructions (never printed), the photos and the shape.
function writerBlock(plan) {
  if (!plan || !plan.copy.length) return '';
  return [
    'The brief, read by the planner (follow it):',
    `- The person's copy, to use word for word when a design shows it (casing and line breaks may change; never reword): ${plan.copy.filter(c => c.role !== 'caption').map(c => `"${c.text}" (${c.role}${c.slide > 1 ? `, slide ${c.slide}` : ''})`).join('; ')}.`,
    plan.instructions.length ? `- Instructions, never printed on a design: ${plan.instructions.map(i => `"${i.text}"`).join('; ')}.` : '',
    plan.photos.length ? `- Photos: ${plan.photos.map(p => `${p.slot} = ${p.who}${p.moment ? ` (${p.moment})` : ''}`).join('; ')}.` : '',
    `- Shape: ${plan.structure}. A fact is never shown as a quote.`,
  ].filter(Boolean).join('\n');
}
// One Generate design checked against the plan: no instruction or label
// printed, copy only in a slot of its kind, the brief's headline word for word
// on the first Cover / bullet card, the bullets on a bullet card.
// -> [{ code, msg }]
function generateProblems(postType, fields, plan, { headlineHere = false } = {}) {
  if (!plan || !fields) return [];
  const design = { template: postType, fields, uses: [] };
  const problems = designProblems(design, { ...plan, copy: [] }, 0).filter(p => p.code === 'instruction' || p.code === 'overflow');
  problems.push(...roleProblems(design, plan));
  const head = (plan.copy.find(c => c.slide === 1 && c.role === 'headline') || {}).text || '';
  const bullets = plan.copy.filter(c => c.slide === 1 && c.role === 'bullet').slice(0, 6);
  const shown = postType === 'cover' ? (fields.pills || []).join(' ') : postType === 'asap-template-1' ? fields.title : null;
  if (head && headlineHere && shown != null && squash(shown) !== squash(head)) problems.push({ code: 'copy', msg: `use the brief's own headline word for word: "${head}"` });
  if (postType === 'asap-template-1' && bullets.length >= 1) {
    const rows = stringsIn(fields.rows || []).join(' ');
    bullets.forEach(b => { if (!squash(rows).includes(squash(b.text))) problems.push({ code: 'copy', msg: `the bullet card leaves out "${b.text}" (use the brief's bullets word for word)` }); });
  }
  return problems;
}

// A plan read the same way as another (same structure read and X posts):
// for a repair's reply, so its slides are checked against the same brief.
const normaliseLike = (parsed, brief, like) => normalisePlan(parsed, brief, like?.read ? { skeleton: like.read.skeleton, tweets: like.read.tweets } : {});
// The plan with other slides, keeping its structure read.
function withSlides(plan, slides) {
  const next = { ...plan, slides };
  if (plan?.read) Object.defineProperty(next, 'read', { value: plan.read, enumerable: false, writable: true });
  return next;
}

// ─── Two-photo Cover ───────────────────────────────────────────────────────
// Slide 1's photo note names two people ("IMAGE OF BOTH", "photo of A and B",
// "both players"): the Cover shows both, one verified ES photo each, side by
// side (or split on a diagonal when the note or headline sets them against
// each other). Only when each photo is a verified ES Image Pool photo of its
// own named person (two different photos); otherwise the single-photo Cover
// stays as it is. The headline (pills) is never touched.
// -> { options, applied, reason, split?, left?, right? }
const ES_PHOTO_HOSTS = new Set(['image-cdn.essentiallysports.com', 'www.essentiallysports.com', 'www.staging.essentiallysports.com']);
const ES_BUCKET_HOST = /^essentiallysports-images-v2prod\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/;
function esPhoto(p) {
  if (!p || p.verified !== true || p.topic || p.graphic === true) return false;
  let source;
  try { source = new URL(String(p.sourceUrl || '')); } catch (error) { return false; }
  if (source.protocol !== 'https:' || !(ES_PHOTO_HOSTS.has(source.hostname.toLowerCase()) || ES_BUCKET_HOST.test(source.hostname.toLowerCase()))) return false;
  const url = String(p.url || '');
  return url.startsWith('/api/es-image-search?image=') || url === String(p.sourceUrl);
}
// (Accents folded: "Jokić" = "Jokic".)
const lastOf = name => squash(String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')).trim().split(' ').pop() || '';
const RIVALRY = /\b(?:vs\.?|versus|rival\w*|feud\w*|face[- ]?off|facing\s+off|beef|showdown|duel\w*|clash\w*|head[- ]to[- ]head|square\s+off|staring\s+down|arguing|against\s+each\s+other)\b/i;
const TWO_PEOPLE = new Set(['stats-double-ent', 'double-entity-quote']);
const showsTwo = o => Boolean(o && (TWO_PEOPLE.has(o.template) || sidedOption(o) || o.twoPhoto || (o.template === 'quote-card' && (o.fields?.people || []).filter(Boolean).length >= 2)));
function twoPhotoCover(options, { people = [], main = null, mainWho = '', side = null, sideWho = '', mood = '', headline = '' } = {}) {
  const list = Array.isArray(options) ? options : [];
  const same = (a, b) => Boolean(lastOf(a) && lastOf(a) === lastOf(b));
  const two = (people || []).filter(Boolean).filter((p, i, all) => all.findIndex(q => same(q, p)) === i).slice(0, 2);
  if (two.length < 2) return { options: list, applied: false, reason: 'one-person' };
  const at = list.findIndex(o => o && o.template === 'cover' && !o.twoPhoto);
  if (at < 0) return { options: list, applied: false, reason: 'no-cover' };
  const mainAt = two.findIndex(p => same(p, mainWho));
  if (mainAt < 0 || !esPhoto(main)) return { options: list, applied: false, reason: 'no-main-photo' };
  const other = two[1 - mainAt];
  const second = same(sideWho, other) ? (side?.photos || []).find(esPhoto) : null;
  if (!second) return { options: list, applied: false, reason: 'no-second-photo', missing: other };
  if (String(second.sourceUrl) === String(main.sourceUrl)) return { options: list, applied: false, reason: 'same-photo', missing: other };
  const [side0, diag] = RULES.TWO_PHOTO?.splits || ['side', 'diagonal'];
  const split = RIVALRY.test(`${mood || ''} ${headline || ''}`) ? diag : side0;
  const cover = { ...list[at], twoPhoto: { split, left: two[0], right: two[1] }, why: `${two[0]} and ${two[1]}, a photo each, under your headline` };
  const rest = list.filter((_, i) => i !== at);
  // It leads, unless the lead already shows both people (a two-person template or a two-sided layout).
  const next = showsTwo(list[0]) && at > 0 ? [list[0], cover, ...rest.slice(1)] : [cover, ...rest];
  return { options: next, applied: true, reason: 'two-photo', split, left: two[0], right: two[1] };
}

// The copy that should be on slide n (for the reply and Edit with AI).
const slideCopy = (plan, n) => plan.copy.filter(c => c.slide === n);
const headlineOf = plan => (plan.copy.find(c => c.slide === 1 && c.role === 'headline') || {}).text || '';

module.exports = { untracedStrings, lostSeparator, twoPhotoCover, esPhoto, nearTyped, VERBATIM_SKIP_KEY, rejoinPieces, withoutInstructions, restoreDropped, slideOwnLines, dropInventedLayers, restoreTyped, asTyped, slideText, blockingInstructions, slideLines, layoutMisses, oneValueList, tableProblems, STRUCT, MAX_NOTES, cleanNotes, normaliseLike, withSlides, applyStructure, tweetDesign, applyHighlight, matchRow, fallbackDesigns, splitEven, inventedStrings, sourceOf, slideMap, planProblems, planRepairPrompt, stripLabels, isComparison, sidedOption, labelLead, LABEL_LEAD, systemPrompt, userPrompt, normalisePlan, extractJson, designProblems, roleProblems, validate, repairPrompt, slideCopy, headlineOf, holds, norm, squash, layoutInput, needsLayout, keepsStructure, planFromVersus, runPlan, writerBlock, generateProblems, LABEL_PRINTED, CARD_FIT_CHARS, MAX_SLIDES, SLOT_ROLES };
