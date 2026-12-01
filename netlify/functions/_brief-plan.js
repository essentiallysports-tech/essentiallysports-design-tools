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

const MAX_SLIDES = 5;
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
  return [
    `You are the senior designer-editor at EssentiallySports (ES). A teammate pasted a brief into the FrameUp ${CORE.WORKSPACES[workspace]} editor. Briefs come in every shape: Google Doc pastes, Slack one-liners, labelled fields, photo notes, multi-post docs, Q&A, tables, emoji, prose. Read it like an experienced editor, then plan the design.`,
    '',
    'STEP 1. Separate COPY from INSTRUCTIONS.',
    '- copy = the words the person wants ON the design, exactly as they wrote them (same words, same order; you may not fix, shorten or reword them). Give each its role: headline, subhead, bullet, left (a left-side item of a comparison), right, name (a person or side named in the copy), quote (words someone actually SAID), speaker, stat, caption (post caption, not on the design), title (a list title), text. A slot only takes copy of its own kind: a quote slot only a quote, a stat slot only a stat; never print a fact as a quote.',
    '- instructions = everything that tells the designer what to do and is NEVER printed: labels ("Headline:", "Subhead:", "Left:", "Right:", "Cover:", "Slide 2:", "Post 2", "Title:", "Bullets:", "Caption:"), photo directives ("(pic left: Keaton Wagler on 2026 draft night)", "photo: …", "use a celebration photo"), layout and colour wishes, notes to the designer. A label is not part of the copy that follows it: "Headline: June 2026" -> the headline is "June 2026".',
    '- Names in a photo directive are WHO the photo shows (photos). They may also label a side of a comparison when the copy needs it (a side\'s name field), but the directive text itself is never printed.',
    '',
    'STEP 2. The structure.',
    '- A doc with several posts ("Post 1", "Post 2"): design the first post with content and say so in notes (posts = how many).',
    '- A carousel: the cover ("Cover: …") is slide 1, then "SLIDE 1 - …" is slide 2, and so on, in order; at most 5 slides. A doc with slides but no cover: its first slide is slide 1.',
    '- Left / Right blocks = a two-person (or two-team) comparison: a template that shows two sides side by side. Never one list that prints "LEFT:" and "RIGHT:".',
    '- ANY two-sided brief is structure "comparison", whatever its side labels: Left / Right, Left side / Right side, Player A / Player B, Team 1 / Team 2, Option A / B, "X vs Y" followed by a line per name ("X: …", "Y: …"), and Before / After or Then / Now (a two-state contrast of one subject). Stats or name + stat lines do not make it a stats post: two sides stay two sides.',
    '- In a comparison each side\'s own lines are copy with role "left" / "right": only the words after the side label, verbatim ("Player A: Ja\'Marr Chase - 1,708 yards" -> side name "Ja\'Marr Chase", left copy "1,708 yards"; "Jokic: 26.4 PPG, 12.4 RPG" -> side "Jokic", left copy "26.4 PPG, 12.4 RPG"; "Before: an only child" -> side "Before", left copy "an only child"). The side labels ("Left:", "Left side:", "Player A:", "Jokic:", "Before:") are instructions: no copy line starts with one. Give "sides" (one entry per side: its name as the brief names it; person false for a state such as Before / After) and one photo per person side (slot left / right, one person each); a two-state contrast of one person has one main photo of that person.',
    '- A photo\'s "who" is the person\'s full name as the ES Image Pool captions it, even when the brief uses a surname or a nickname ("Jokic" -> "Nikola Jokic", "SGA" -> "Shai Gilgeous-Alexander"); the copy keeps the brief\'s own words.',
    '',
    'STEP 3. Designs. For slide 1 give 2-3 designs with DIFFERENT templates that can each hold ALL of that slide\'s copy within the hard limits below (1 only when truly nothing else fits). For each later slide give the best design (one alternative at most). Each design holds every copy line of its slide word for word (only casing and line breaks may change; a stat line may be split into its value and label, e.g. "Age 19" -> {"value": "19", "label": "AGE"}). If no template holds the copy as written, pick the closest two-person / list template that holds it and say what it leaves out in notes; never cut a line to make it fit. No text may overflow: if the copy is long, choose the template that fits it.',
    '- stats-double-ent (Head-to-Head Stats) and double-entity-quote (Two-Person Quote) show the two people side by side (a photo of each can be placed); the bullet card (asap-template-1) shows one photo.',
    '- stat-table shows 2-5 players\' rows with a headshot each, three-up shows 2-4 players with a photo each (FrameUp finds those photos by name), power-rankings shows a whole league as a logo grid, bullets-photo shows a headline, 1-4 points and one photo.',
    '- "fit" per slide: "good" when a design holds the copy AND its structure (two sides stay two sides, a quote stays a quote); "partial" when the closest template holds the words but loses the structure (e.g. two players\' facts merged into one list); "none" when nothing holds it. For partial / none, FrameUp designs a NEW layout for that slide from your copy and photos (two photos side by side, each side its own facts), so give only designs that honestly fit (or none).',
    '',
    'Templates (ids, exact field shapes; character limits are hard limits):',
    CORE.promptTemplates(workspace, values, generateShapes),
    '',
    'Rules:',
    ...RULES.VOICE.map(line => `- ${line}`),
    '- Facts, names, numbers and quotes come ONLY from the brief or the facts given. Never invent or round a number.',
    '- research: list the facts you would need to look up (a current ranking, this season\'s numbers, an exact quote) ONLY when the brief asks for something it does not give; then designs may be empty. When the brief gives the copy, research is [].',
    '- Every field is finished copy: never a placeholder, "TBD", or a note to the editor.',
    '',
    'Reply with JSON only, this shape:',
    '{"structure": "single|carousel|comparison|list|quote|stats|story|ask", "posts": 1, "post": 1, "subject": "main person or team, as named", "sport": "NFL|NBA|WNBA|… or empty", "team": "full team name or empty",',
    ' "copy": [{"id": "c1", "slide": 1, "role": "headline", "text": "exact words"}],',
    ' "instructions": [{"text": "exact instruction text", "kind": "label|photo|layout|colour|note"}],',
    ' "photos": [{"slide": 1, "slot": "main|left|right", "who": "full name", "team": "the team or school to look for them with (helps find the photo), or empty", "moment": "short"}],',
    ' "sides": [{"slide": 1, "side": "left|right", "name": "the side as the brief names it (a comparison only, else [])", "person": true}],',
    ' "research": [],',
    ' "slides": [{"n": 1, "shape": "comparison", "fit": "good|partial|none", "designs": [{"template": "<id>", "layout": "<layout id if listed>", "uses": ["c1", "c2"], "why": "max 140 chars, a finished statement", "fields": {...}}]}],',
    ' "notes": ["short, plain notes for the teammate (what was left out and why), or none"]}',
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

function userPrompt({ brief, facts = '', tweets = [], ownPhoto = false }) {
  return [
    hintOf(brief),
    ownPhoto ? 'The teammate attached their own photo: it fills the main photo slot.' : '',
    `Brief (between the lines):\n-----\n${brief}\n-----`,
    tweets.length ? `X posts linked:\n${tweets.map((t, i) => `${i + 1}. ${t.authorName} (@${t.handle}): ${String(t.text || '').slice(0, 280)}`).join('\n')}` : '',
    facts ? `ES facts you may use:\n${facts}` : '',
  ].filter(Boolean).join('\n\n');
}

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
// reported (problems.copy), so a repair can fix it.
function normalisePlan(parsed, brief) {
  if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.copy) && !Array.isArray(parsed.slides))) return null;
  const source = norm(brief);
  const copy = [];
  const notCopy = [];
  const seen = new Set();
  (Array.isArray(parsed.copy) ? parsed.copy : []).slice(0, 80).forEach((item, i) => {
    const text = CORE.clean(item?.text);
    if (!text) return;
    const id = String(item?.id || `c${i + 1}`).slice(0, 12);
    if (seen.has(id)) return;
    seen.add(id);
    const role = ROLES.includes(item?.role) ? item.role : 'text';
    const slide = Math.max(1, Math.min(MAX_SLIDES, Number(item?.slide) || 1));
    if (!source.includes(norm(text))) { notCopy.push({ id, text }); return; }
    copy.push({ id, role, slide, text });
  });
  const instructions = (Array.isArray(parsed.instructions) ? parsed.instructions : []).slice(0, 40)
    .map(item => ({ text: CORE.clean(typeof item === 'string' ? item : item?.text), kind: String(item?.kind || 'note').slice(0, 12) }))
    .filter(item => item.text);
  const photos = (Array.isArray(parsed.photos) ? parsed.photos : []).slice(0, 8)
    .map(p => ({ slide: Math.max(1, Number(p?.slide) || 1), slot: ['main', 'left', 'right'].includes(p?.slot) ? p.slot : 'main', who: CORE.clean(p?.who).slice(0, 60), team: CORE.clean(p?.team).slice(0, 60), moment: CORE.clean(p?.moment).slice(0, 80) }))
    .filter(p => p.who);
  // The two sides of a comparison: named from the brief (at least one of the
  // name's words is in it), one per side per slide.
  const sides = [];
  (Array.isArray(parsed.sides) ? parsed.sides : []).slice(0, 2 * MAX_SLIDES).forEach(item => {
    const name = CORE.clean(item?.name).replace(/[:\-–—\s]+$/, '').slice(0, 60);
    const side = ['left', 'right'].includes(item?.side) ? item.side : '';
    const slide = Math.max(1, Math.min(MAX_SLIDES, Number(item?.slide) || 1));
    if (!name || !side || sides.some(x => x.slide === slide && x.side === side)) return;
    if (!nameWords(name).some(word => word.length > 1 && nameKey(brief).includes(` ${word} `))) return;
    sides.push({ slide, side, name, person: item?.person !== false });
  });
  const slides = (Array.isArray(parsed.slides) ? parsed.slides : []).slice(0, MAX_SLIDES).map((slide, i) => ({
    n: Math.max(1, Math.min(MAX_SLIDES, Number(slide?.n) || i + 1)),
    shape: CORE.clean(slide?.shape).slice(0, 24),
    fit: ['good', 'partial', 'none'].includes(slide?.fit) ? slide.fit : 'good',
    designs: (Array.isArray(slide?.designs) ? slide.designs : []).slice(0, 3)
      .filter(d => d && typeof d.template === 'string' && d.fields && typeof d.fields === 'object')
      .map(d => ({ template: d.template.trim(), layout: d.layout, why: CORE.clean(d.why).slice(0, 160), uses: (Array.isArray(d.uses) ? d.uses : []).map(String).slice(0, 40), fields: d.fields })),
  }));
  return {
    structure: CORE.clean(parsed.structure).slice(0, 20) || 'single',
    posts: Math.max(1, Number(parsed.posts) || 1),
    post: Math.max(1, Number(parsed.post) || 1),
    subject: CORE.clean(parsed.subject).slice(0, 60),
    sport: CORE.clean(parsed.sport).slice(0, 20),
    team: CORE.clean(parsed.team).slice(0, 40),
    copy, notCopy, instructions, photos, sides, slides,
    research: (Array.isArray(parsed.research) ? parsed.research : []).map(r => CORE.clean(typeof r === 'string' ? r : r?.fact || r?.text)).filter(Boolean).slice(0, 6),
    notes: (Array.isArray(parsed.notes) ? parsed.notes : []).map(n => CORE.clean(n)).filter(Boolean).slice(0, 4),
  };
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

// The bullet card's rows wrap and its type steps down, but not forever: a
// card with more words than this would spill out of the frame.
const CARD_FIT_CHARS = 620;

// -> [{ code, msg }] for one design of slide n.
function designProblems(design, plan, n) {
  const problems = [];
  const text = stringsIn(design.fields).join('\n');
  const flat = squash(text);
  // Instructions are never printed.
  plan.instructions.forEach(item => {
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
  // Fit: the bullet card.
  if (design.template === 'asap-template-1') {
    const rows = Array.isArray(design.fields.rows) ? design.fields.rows : [];
    const chars = String(design.fields.title || '').length + rows.reduce((sum, row) => sum + String(typeof row === 'string' ? row : row?.text || '').length, 0);
    if (chars > CARD_FIT_CHARS) problems.push({ code: 'overflow', msg: `the bullet card holds about ${CARD_FIT_CHARS} characters; this has ${chars}, so it would overflow: pick a template that fits` });
  }
  return problems;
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
  const stats = of('stat').map(text => { const m = String(text).match(/^\s*([$£€]?[\d.,]+[%kKmM+]?)\s+(.{1,18})$/) || String(text).match(/^\s*(.{1,18}?)\s+([$£€]?[\d.,]+[%kKmM+]?)\s*$/); return m ? (/\d/.test(m[1]) ? { value: m[1], label: m[2] } : { value: m[2], label: m[1] }) : null; }).filter(Boolean);
  const sides = states ? [{ label: sideOf('left').name, text: left.join(' ') }, { label: sideOf('right').name, text: right.join(' ') }] : [];
  const ask = { headline: (of('headline')[0] || of('title')[0] || ''), bullets: versus || states ? [] : [...of('bullet'), ...of('subhead'), ...of('text')], quotes, stats, ...(sides.length ? { sides } : {}) };
  const lead = photoFor('left') || photoFor('main') || plan.photos.find(p => p.slide === n) || null;
  return {
    ask, versus, sideWho,
    subject: sideWho?.left || versus?.a.name || lead?.who || plan.subject || '',
    photos: versus ? [sideWho.left ? (photoFor('left') || { who: sideWho.left }) : null, sideWho.right ? (photoFor('right') || { who: sideWho.right }) : null].filter(Boolean) : (lead ? [lead] : []),
  };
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
    `Your plan: ${JSON.stringify({ structure: plan.structure, copy: plan.copy.map(({ id, slide, role, text }) => ({ id, slide, role, text })), instructions: plan.instructions.map(i => i.text), photos: plan.photos, sides: plan.sides || [] }).slice(0, 3000)}`,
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
  return { ...plan, copy };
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
    slide.designs.forEach((design, index) => {
      const problems = designProblems(design, plan, slide.n);
      let option = null;
      if (!problems.length) {
        const result = check({ template: design.template, why: design.why, layout: design.layout, fields: design.fields }, slide.n, index);
        if (result.option) option = result.option;
        else (result.errors || ['it breaks a template rule']).forEach(msg => problems.push({ code: 'rule', msg }));
      }
      if (option) kept.push({ n: slide.n, design, option });
      else failed.push({ n: slide.n, design, problems });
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
function runPlan({ workspace = 'instagram', brief, ownPhoto = false, track = {}, elapsed, onCost = () => {}, limits, now = Date.now, templates = {}, aiPlan, isBudgetError = () => false, feature = 'brief-design-plan', log = () => {} }) {
  const attempts = [];
  const system = systemPrompt(workspace, templates);
  const messages = [{ role: 'user', content: userPrompt({ brief, ownPhoto }) }];
  const attempt = tier => {
    const t0 = now();
    const timeoutMs = tier === 'fast'
      ? Math.max(6000, Math.min(limits.planFastMs, limits.doneBy - elapsed() - 14000))
      : Math.max(8000, Math.min(limits.planMs, limits.doneBy - elapsed() - 16000));
    return Promise.resolve().then(() => aiPlan({ workspace, system, messages, maxTokens: 3600, timeoutMs, ...(tier === 'fast' ? { tier: 'fast' } : {}), track: { ...track, feature: tier === 'fast' ? `${feature}-fast` : feature } }))
      .then(reply => {
        onCost(Number(reply?.cost) || 0);
        const plan = normalisePlan(extractJson(reply?.text), brief);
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

// The copy that should be on slide n (for the reply and Edit with AI).
const slideCopy = (plan, n) => plan.copy.filter(c => c.slide === n);
const headlineOf = plan => (plan.copy.find(c => c.slide === 1 && c.role === 'headline') || {}).text || '';

module.exports = { planProblems, planRepairPrompt, stripLabels, isComparison, sidedOption, labelLead, LABEL_LEAD, systemPrompt, userPrompt, normalisePlan, extractJson, designProblems, roleProblems, validate, repairPrompt, slideCopy, headlineOf, holds, norm, squash, layoutInput, needsLayout, keepsStructure, planFromVersus, runPlan, writerBlock, generateProblems, LABEL_PRINTED, CARD_FIT_CHARS, MAX_SLIDES, SLOT_ROLES };
