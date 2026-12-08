'use strict';
// Layout AI: FrameUp designs a NEW Social layout for a brief's own data
// (owner, 2026-11-30: "create a NEW template based on the data, our old
// templates and our Social Media guidelines ... curates the best posts, in
// modern layouts"). Called through /api/brief-design (modes 'layout' and
// 'layout-critic', brief-design.js); behind the client flag ?layouts=on.
//
//   design({ brief, ... })   reads the brief (frameup-brief-core readAsk + the
//                            shared data model in frameup-layout-ai-core.js),
//                            picks two different structures for the data shape,
//                            and asks the reason tier (Opus 5.5, with the FrameUp
//                            context pack) for one scene spec per structure, in
//                            parallel. Each spec is compiled (user text bound word
//                            for word, colour tokens, photo slots from the ES Image
//                            Pool), validated (schema, bounds, ES fonts / colours,
//                            logo and swipe zones, safe area, overlaps, numbers
//                            from the sources, no empty slots) and checked by
//                            frameup-compose checkScene; a failing spec gets ONE
//                            repair turn with the exact errors, else the code's own
//                            version of that structure stands in.
//   critic({ layouts })      the page renders each layout (frameup-compose render)
//                            and sends small JPEGs; the vision tier (Opus 5.5)
//                            scores them against a short ES rubric and returns
//                            whitelisted improvement ops (applied in the page,
//                            re-validated) and a 0-10 score used for ranking.
//
// Free mode / no Gateway: the code-built layouts (fallbackSpec) and the page's
// heuristic score, no AI cost.
//
// Cost per run (estimates, Opus 5.5 at $4 / $20 per M; context pack cached):
// design 2 x (~5k in + ~2.2k out) ~= $0.13, a repair ~= $0.06 (Sonnet when time
// is short ~= $0.03), critic (2 images ~1.6k tokens + rubric, ~0.6k out) ~= $0.03.
// Typical run ~$0.16-0.22.
const CORE = require('../../frameup-brief-core.js');
const LAYOUT = require('../../frameup-layout-ai-core.js');
const GUIDE = require('../../es-guidelines.js');

let COMPOSER = null;
try { COMPOSER = require('./_composer.js'); } catch (error) { COMPOSER = null; }
let BOARD = null;
try { BOARD = require('./_board-refs.js'); } catch (error) { BOARD = null; }
let REFS = null;
try { REFS = require('./_layout-refs.js'); } catch (error) { REFS = null; }

const FEATURE = 'brief-design-layout';
const CRITIC_FEATURE = 'brief-design-layout-critic';
const LIMITS = { photoWaitMs: 6000, designMs: 38000, repairBy: 41000, repairMs: 14000, doneBy: 54000, criticMs: 28000 };
const MAX_TOKENS = { design: 3600, repair: 3400, critic: 1400 };
const clock = { now: () => Date.now() };

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const timebox = (promise, ms, fallback) => {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback).finally(() => clearTimeout(timer)),
    new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]);
};
function extractJson(text) {
  const raw = String(text || '').replace(/^```(?:json)?/m, '').replace(/```\s*$/m, '');
  const start = raw.indexOf('{');
  if (start < 0) return null;
  for (let end = raw.length; end > start; end -= 1) {
    if (raw[end - 1] !== '}') continue;
    try { return JSON.parse(raw.slice(start, end)); } catch (error) { /* shrink */ }
  }
  return null;
}

// ─── The designer's brief (system prompt, cached) ─────────────────────────
// Style references: what our 13 Social templates and the ES Figma board look
// like, in words (hierarchy, pills, blocks, spacing, photo treatment).
const STYLE_REFS = [
  'Cover Image: full-bleed ES photo of the subject, the team colour rising from the bottom as a 90% mist, the headline in touching ES pill boxes (Acumin Condensed Black, 120-140px, uppercase, one idea per line) low on the canvas.',
  'Quote / Long Quote: dark portrait, the exact quote in white pill boxes or big display type, oversized quote squares, a 45px credit line.',
  'Player Stats / Stat Line: team-colour field, the player large (cut-out or photo), 2-3 stats as giant numbers (300-430px) with short uppercase labels (PTS, YDS) in a framed column.',
  'Head-to-Head: two names, the same labels down the middle, values side by side.',
  'Rankings Table / Ranked List: light paper table, title over a 5px rule, rows with a coloured rank square, name in display caps, team in condensed, value right-aligned, a headshot at the row end, hairlines between rows.',
  'Timeline (bullet card): a headline plus bullet rows in a card over the subject photo, an accent line beside the rows.',
  'Team Record: the score huge, the matchup as a subline.',
  'Board rhythm: 8px grid, 50px safe margin, 24px gutters, generous negative space, one focal element, everything else clearly secondary. Type sizes step down by at least 1.5x between levels.',
].join('\n- ');
function guideRules() {
  const pick = new Set(['logo-placement', 'logo-clear-space', 'safe-area', 'font-family', 'no-outlined-type', 'uppercase', 'pill-system', 'pill-contrast', 'team-palette', 'mist-opacity', 'image-subject', 'image-real-photo', 'swipe-button', 'voice', 'banned-words', 'real-facts', 'text-fit']);
  const list = [...(GUIDE.RULE_LIST || []), ...(GUIDE.COMPOSED_RULES || [])].filter(r => pick.has(r.id) || /^composed/.test(r.id));
  return list.map(r => `- ${r.rule}`).join('\n');
}
function systemPrompt() {
  const Z = LAYOUT.ZONES;
  return `You are FrameUp's senior layout designer for EssentiallySports (ES) Social posts. You design ONE new, modern 1080x1350 layout that fits the brief's actual data, in ES brand language, as a JSON scene spec that FrameUp's renderer draws.

## Modern layout principles
- A clear grid (8px steps, 50px margins, 24px gutters); align edges; equal gaps between repeated items (the code re-spaces lists from their measured heights).
- One focal point (the hero number, the photo, or the headline), strong hierarchy (sizes step down 1.5x or more), high contrast, real negative space. Never clutter: fewer, bigger elements.
- The layout fits the text, never the reverse: size boxes for the real words (long bullets need wide boxes; short labels can be big).
- Readable on a 390px phone: sentences (body, quote) at least ${LAYOUT.MIN_BODY}px on the 1080 canvas (minSize >= 28), labels at least 24px. Scale type UP to fill the room it has: short lines and few items deserve big display type, not small text in big boxes.
- Use the WHOLE canvas: content (words, panels, photo) runs down to about y=1200; the lower third is never empty (checked: at least ${Math.round(LAYOUT.MIN_LOWER_FILL * 100)}% filled). Distribute rows over the full height, grow cards to fill, or add a photo band when a photo exists.
- Long headlines in narrow columns become towers of tiny pills: give a long headline a wide column (2-4 lines), or a smaller pill size.

## The ES visual language (match the reference posts you are shown; checked in code)
- Photo-led: when photos are listed, place them full-bleed (edge to edge, never a small framed box) so photos cover at least ${Math.round(LAYOUT.MIN_PHOTO_SHARE * 100)}% of the canvas. Two people = two halves (left / right, or top / bottom), one photo per person, each on that person's side with their name and facts.
- One photo layer per image (never a second, faded copy of the same photo). Fade a photo only with a team-colour mist: {"type":"shape","shape":"gradient","mist":true,"color":"$mist","stops":[[0,0],[0.35,0.72],[0.6,0.9],[1,0.9]]} rising from where the words start (peak exactly 0.9).
- Faces stay clear (checked: es-face). No words (headline, pills, facts) over a person's face. A photo's face zone is its subject box when the photo list gives one ("face box"), else the upper-middle third of the photo layer (middle third across, top third down). In a two-photo split (left / right or top / bottom) NEVER lay the headline pill across the seam over both faces: put it in a band above the faces (start the photos below it), in a band below them (e.g. y ~470-720 on a left / right split whose photos start at y=0), or on the seam only where neither face zone is.
- Photos stay visible (checked: es-overlay). Over a face the overlays (mist, gradients, see-through rects, a faded photo) average at most ${Math.round(LAYOUT.MAX_FACE_OVERLAY * 100)}% dark, and at least ${Math.round(LAYOUT.MIN_CLEAR_PHOTO * 100)}% of every photo shows through ${Math.round(LAYOUT.MAX_FACE_OVERLAY * 100)}% or less. The 90% mist belongs on the text side only (it starts below the faces); never a dark rect over a whole photo, never a photo faded (opacity) into a dark background. Both options are photo-led and bright: make the second option differ in composition (where the photos, headline and facts go), not by being darker.
- The headline is ES pills: {"type":"text","role":"headline","font":"pill","box":{"color":"$box"},"color":"$boxInk"} ($white boxes with $black words over a busy photo, $black with $white on paper), 2-4 lines, 84px or more, in a column wide enough for that (a 40+ character headline needs 700px or more).
- Name tags are pills ({"type":"pill","role":"name"}); dates and labels are small tag pills.
- Facts and supporting lines: Acumin ("font":"display") in white over the mist, or Roboto ("font":"body"). Caps only for headlines, labels, names and short lines (6 words or fewer); a sentence keeps its typed case ("case":"as-is"). Few, big, left-aligned to the grid.
- Lists read in the brief's order, top to bottom. A line ending in ":" is a lead-in: the next item follows it directly, and a design never ends on it. An item marked (quote) is the quote: set it as one (role "quote"), in its place in the list.
- Markers: ONE system per item, a dot on a rule OR a number, never both; each marker sits on its item's first line, inside the same repeat; a rule runs from the first marker to the last, no further.
- Team colours are the accents ($box, $accent, $mist); large fields only in $bg, $bg2, $deep, $mist, $paper, $box.
- Never a dashboard card: no floating rounded tiles as the structure, no thin vertical accent bars beside text, no rows of small grey boxes.
- Our templates and board, in words: ${STYLE_REFS}

## ES guidelines (enforced in code; a spec that breaks them is sent back)
${guideRules()}

## Canvas and reserved zones (1080 x 1350)
- Safe area: every word inside x 50..1030, y 50..1300.
- Logo corners: the editor draws the ES mark top-right, or top-left when the swipe button is on (carousels turn it on by themselves). NO words in x 0..${Z.logoLeft.w} or x ${Z.logoRight.x}..1080 above y ${Z.logoRight.h}. Start full-width words at y >= ${LAYOUT.CONTENT_TOP}. Photos, shapes and backgrounds may run under the corners.
- Swipe button zone (bottom-right): NO words inside x ${Z.swipe.x}..1080, y ${Z.swipe.y}..1350. Keep full-width text above y ${Z.swipe.y}, or end it before x ${Z.swipe.x}.
- Never add a logo, a swipe button or an "ES" mark yourself; never use cut-out layers.

## Layer types (drawn in order; the first layer is the background)
- {"type":"background","fill":{"kind":"solid|linear|radial","colors":["$bg","$bg2"],"angle":90},"texture":"grain|halftone|lines"?,"textureOpacity":0.06}
- {"type":"shape","shape":"rect|circle|ring|gradient|frame","x":..,"y":..,"w":..,"h":..,"color":"$accent","radius":8?,"opacity":1?,"stops":[[0,0],[1,0.9]] (gradient alpha stops),"dir":"down|up|left|right" (gradient),"lineWidth":6 (ring, frame)}. A team-colour mist is a gradient whose peak alpha is exactly 0.9.
- {"type":"photo","photo":"subject|subject.1|item|rows.N","x","y","w","h","mask":"rect|round|circle|arch","radius":24?,"focus":{"x":0.5,"y":0.3}?,"grayscale":true?,"duotone":["$deep","$accent"]?,"zoom":1.1?}. Only the ES Image Pool photos listed in the data; "item" inside a repeat over rows uses that row's photo.
- {"type":"text","role":"headline|kicker|body|label|quote|name|highlight|number","bind":"<slot>" OR "text":"<design copy>","x","y","w","h","font":"display|condensed|body|pill","size":96,"minSize":40,"maxLines":3,"lineHeight":0.92,"color":"$ink","align":"left|center|right","valign":"top|middle|bottom","box":{"color":"$box"}? (ES pill boxes behind each line),"case":"upper|as-is"?}. Text shrinks between size and minSize to fit its box and maxLines.
- {"type":"number","bind":"stats.0.value","labelBind":"stats.0.label"?,"x","y","w","h","size":360,"labelSize":44,"color":"$accent","labelColor":"$ink","align":"left|center|right"} (a giant stat with a small label under it).
- {"type":"pill","role":"label|kicker|name","bind":"<slot>" OR "text":"...","x","y","h":46,"maxW":400,"color":"$tagInk","bg":"$tag","align":"left|right"} (a single ES pill; Acumin Black, solid).
- Macro {"type":"repeat","over":"bullets|timeline|rows|stats|quotes|schedule|sides|metrics|factsA|factsB","from":0,"count":N?,"x":50,"y":480,"dy":120,"cols":1,"dx":0,"layers":[child layers with coordinates relative to the item origin, binding "item.<field>" / "item.n" (1,2,3...) / "item.rank", photo "item"]}. Use it for any list: it keeps the rhythm exact and the spec short.
- Macro {"type":"bars","over":"stats|rows","x","y","w","h","color":"$accent","track":"$bg2","labelColor":"$ink","valueColor":"$ink"} (a horizontal bar chart; the code sizes the bars from the real numbers).

## Fonts and colours
- Fonts: display (Acumin Pro Condensed: headlines, names, numbers), pill (Acumin Black in ES pill boxes), condensed (Roboto Condensed: labels, teams, dates), body (Roboto: bullet sentences, long lines). Nothing else.
- Colours: ONLY palette tokens: $bg $bg2 $ink $inkSmall $inkSoft $accent $accent2 $paper $paperInk $box $boxInk $boxHi $tag $tagInk $rule $deep $onAccent $mist $white $black $es-blue $es-navy. "tone" picks the palette mood: dark | light | paper | vivid (team colour field) | esblue | editorial. Use $ink on $bg, $boxInk on $box, $tagInk on $tag, $onAccent on $accent (they are contrast-checked pairs). Small text (< 60px) uses $ink or $inkSmall.

## Words and numbers (hard rules)
- The person's words (headline, bullets, quotes, steps) are used WORD FOR WORD: always "bind" their slot, never retype or shorten them. Only casing and line breaks may change.
- Bind EVERY bullet / step / row (and its value) / quote / metric / side fact (factsA, factsB) in the data (none dropped), each exactly once. Bind the headline once when the data has one, and the body once when the data has one. Never show the same words twice: no free text that repeats the headline, a quote or a bullet. Two sides (versus): each side's name and facts stay on that side (left = versus.a, photo "subject"; right = versus.b, photo "subject.1").
- "text" is only for short design copy where the brief gives none (a kicker like "FAMILY TIES", "BEFORE", "VS", a title when there is no headline), at most 6 words, never a paraphrase of the person's text.
- Numbers only from the data (stats, rows, record, the brief). Ordinals 1..N come from "item.n" / "item.rank". Never invent a number, a name or a fact; "subject" prints only when the brief typed that name.
- No placeholders, no empty boxes: every text layer has words, every photo slot a listed photo.

## Output
Return ONLY JSON: {"structure":"<the structure id you were given>","name":"<2-4 word layout name>","why":"<one line: why this layout fits this data>","tone":"dark|light|paper|vivid|esblue|editorial","layers":[...]}. At most 26 top-level layers. Coordinates are integers.

## Example (two players, two photos: the ES split; the faces keep the top third, the headline pill sits on the seam in the band below them)
{"structure":"split-facts","name":"Side by side","tone":"dark","why":"Each player on their own half: photo, name and facts.","layers":[{"type":"background","fill":{"kind":"solid","colors":["$mist"]}},{"type":"photo","photo":"subject","x":0,"y":0,"w":540,"h":1350,"mask":"rect","focus":{"x":0.5,"y":0.28}},{"type":"photo","photo":"subject.1","x":540,"y":0,"w":540,"h":1350,"mask":"rect","focus":{"x":0.5,"y":0.28}},{"type":"shape","shape":"gradient","mist":true,"x":0,"y":400,"w":1080,"h":950,"color":"$mist","dir":"down","stops":[[0,0],[0.35,0.72],[0.6,0.9],[1,0.9]]},{"type":"shape","shape":"rect","x":537,"y":0,"w":6,"h":1350,"color":"$white"},{"type":"text","role":"headline","x":50,"y":470,"w":980,"h":250,"font":"pill","size":100,"minSize":60,"maxLines":3,"lineHeight":0.9,"color":"$black","align":"center","valign":"middle","phrase":true,"box":{"color":"$white"},"bind":"headline"},{"type":"pill","role":"name","bind":"versus.a.name","x":50,"y":750,"h":66,"maxW":440,"color":"$boxInk","bg":"$box","align":"left"},{"type":"repeat","over":"factsA","x":50,"y":846,"dy":120,"layers":[{"type":"text","role":"body","bind":"item.text","x":0,"y":0,"w":440,"h":108,"font":"display","size":50,"minSize":30,"maxLines":3,"lineHeight":0.98,"color":"$white","align":"left","valign":"top","case":"upper"}]},{"type":"pill","role":"name","bind":"versus.b.name","x":580,"y":750,"h":66,"maxW":440,"color":"$boxInk","bg":"$box","align":"left"},{"type":"repeat","over":"factsB","x":580,"y":846,"dy":120,"layers":[{"type":"text","role":"body","bind":"item.text","x":0,"y":0,"w":440,"h":108,"font":"display","size":50,"minSize":30,"maxLines":3,"lineHeight":0.98,"color":"$white","align":"left","valign":"top","case":"upper"}]}]}`;
}

// ─── The data block (per call) ─────────────────────────────────────────────
function dataBlock(data, { structure, other, photos }) {
  const S = LAYOUT.STRUCTURE_BY_ID[structure] || {};
  const lines = [];
  lines.push(`## The brief (verbatim)\n${String(data.brief || '').slice(0, 1600)}`);
  lines.push('## Data slots (bind these; values shown for sizing only)');
  if (data.headline) lines.push(`headline: "${data.headline}" (${data.headline.length} chars)`);
  if (data.subject) lines.push(`subject: "${data.subject}"`);
  if (data.record) lines.push(`record: "${data.record}"`);
  if (data.body) lines.push(`body: "${clean(data.body).slice(0, 400)}" (${clean(data.body).length} chars; bind "body" once, a short paragraph under the headline)`);
  const list = (name, arr, fields) => {
    if (!arr?.length) return;
    lines.push(`${name} (${arr.length}; item fields: ${fields.join(', ')}, n):`);
    arr.forEach((it, i) => lines.push(`  ${name}.${i}: ${fields.map(f => `${f}="${clean(it[f]).slice(0, 220)}"${f === 'text' && it[f] ? ` (${clean(it[f]).length} chars)` : ''}`).filter(x => !x.endsWith('=""')).join(' | ')}${it.quote ? ' (quote)' : ''}`));
  };
  list('bullets', data.bullets, ['text']);
  list('timeline', data.timeline, ['date', 'text']);
  list('rows', data.rows, ['rank', 'name', 'team', 'value', 'note']);
  if (data.highlight && data.rows?.[data.highlight.index]) lines.push(`  highlight: the brief asks to highlight rows.${data.highlight.index} ("${clean(data.rows[data.highlight.index].name)}") in ${data.highlight.color}. Use a repeat over rows: that row gets a $highlight band automatically; give its name text "highlightRow": true to colour it $highlight. Never write the request itself on the design.`);
  if (data.rows?.length) lines.push(`  row photos: ${data.rows.filter(r => r.photo).length} of ${data.rows.length} rows have a checked ES photo (photo "item" inside a repeat over rows${data.rows.every(r => r.photo) ? '' : '; only use row photos if every shown row has one'})`);
  list('stats', data.stats, ['value', 'label', 'who']);
  list('quotes', data.quotes, ['text', 'by']);
  list('schedule', data.schedule, ['when', 'what', 'where']);
  list('sides', data.sides, ['label', 'text']);
  if (data.compare) {
    lines.push(`compare.a.name: "${data.compare.a.name}" | compare.b.name: "${data.compare.b.name}"`);
    list('metrics', data.compare.metrics, ['label', 'a', 'b']);
  }
  if (data.versus) {
    lines.push(`Two sides. versus.a.name: "${data.versus.a.name}" (left) | versus.b.name: "${data.versus.b.name}" (right)`);
    list('factsA', data.versus.a.facts, ['text']);
    list('factsB', data.versus.b.facts, ['text']);
  }
  const who = (p, i) => (data.versus ? ` (${i ? 'right side' : 'left side'}${p.person ? `: ${clean(p.person)}` : ''})` : '');
  lines.push(`## Photos (ES Image Pool, checked as the person named)\n${photos.length ? photos.map((p, i) => (p.url ? `subject${i ? `.${i}` : ''}: ${clean(p.title).slice(0, 90) || 'photo'}${who(p, i)}${faceNote(p)}` : `subject${i ? `.${i}` : ''}: none${who(p, i)}: no checked photo; give that side a colour field, never another photo`)).join('\n') : 'none: design without a subject photo layer'}`);
  lines.push(`## Your structure: ${structure} (${S.name})\n${S.about}\nGuide: ${S.guide}`);
  if (other) lines.push(`The other new layout for this brief is "${other}"; make yours clearly different in composition and tone.`);
  lines.push('Design it now. JSON only.');
  return lines.join('\n');
}

// ─── Inputs: the read, the subject, photos, the palette ───────────────────
function paletteFor(brief) {
  try {
    if (!COMPOSER) return { colors: ['#033162', '#0A7DFA', '#FFFFFF'], name: 'ES' };
    const read = COMPOSER.readCreative(brief, {});
    // Never a team from a stat label ("Aces 412 298" in a tennis table is a
    // stat row, not the Las Vegas Aces) or in an individual sport's post.
    const solo = /\b(?:tennis|atp|wta|grand slams?|wimbledon|roland garros|us open|australian open|golf|pga|lpga|masters|ryder cup|open championship|ufc|mma|boxing|boxer|fighter)\b/i.test(String(brief || ''));
    const statLabel = t => {
      const word = String(t.name || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!word) return false;
      const lines = String(brief || '').split('\n').filter(line => new RegExp(`\\b${word}\\b`, 'i').test(line));
      return lines.length > 0 && lines.every(line => new RegExp(`^\\s*${word}\\b[^A-Za-z]*\\d[\\d\\s.,%/-]*$`, 'i').test(line));
    };
    const teams = solo ? [] : read.teams.filter(t => t.kind === 'team' && !statLabel(t));
    // One team: its colours. Several teams or none: the neutral ES look.
    if (teams.length === 1) return COMPOSER.paletteFor(read, null, { team: teams[0] });
    return { colors: ['#033162', '#0A7DFA', '#FFFFFF'], name: 'ES' };
  } catch (error) {
    return { colors: ['#033162', '#0A7DFA', '#FFFFFF'], name: 'ES' };
  }
}
const PHOTO_SHAPES = new Set(['bullets', 'story', 'quote', 'quote-stat', 'hero-stat', 'before-after', 'timeline', 'versus']);

// The checked subject box (photo fractions), so the designer keeps words off the face.
const faceNote = p => {
  const f = p && p.focus;
  if (!(f && Number(f.w) > 0 && Number(f.h) > 0)) return ' (face: assume the upper-middle third of its photo layer)';
  const pc = v => Math.round(Number(v) * 100);
  return ` (face box in the photo: x ${pc(f.x)}-${pc(f.x + f.w)}%, y ${pc(f.y)}-${pc(f.y + f.h * 0.45)}%)`;
};
// deps: { aiCall(args), subjectPhotos(subject, opts) -> { photos, cost }, resolveSubject(intent) -> name, readIntent(brief) }
// ask / versus: the brief's AI plan read (brief-design.js, _brief-plan.js
// layoutInput) instead of the code's readAsk: its headline, bullets, quotes
// and the two sides of a comparison, word for word. timeoutMs caps each
// designer call (the brief's own minute).
async function design({ brief, research = null, rows = null, photos = null, subject = '', swipe = false, structures = null, track = {}, deps = {}, free = false, ask: givenAsk = null, versus = null, timeoutMs = 0, count = 2, lines = null } = {}) {
  const started = clock.now();
  const ask = givenAsk ? { ...CORE.readAsk(''), ...givenAsk } : CORE.readAsk(brief);
  // The whole time this run may take (the caller's budget, else the module's own).
  const budget = Number(timeoutMs) > 0 ? Math.min(LIMITS.doneBy, Number(timeoutMs)) : LIMITS.doneBy;
  const designMs = Math.max(4000, Math.min(LIMITS.designMs, budget - 1500));
  let cost = 0;
  const notes = [];
  // The subject (a first name completed from the brief / ES tags), when the client didn't send it.
  let who = clean(subject);
  if (!who && deps.readIntent) {
    try {
      const intent = deps.readIntent(brief);
      who = clean(intent.subject || '');
      if (deps.resolveSubject) who = clean(await timebox(deps.resolveSubject(intent), 2500, who)) || who;
    } catch (error) { /* the ask's own subject */ }
  }
  who = who || clean(ask.subject);
  const pre = LAYOUT.dataFrom({ brief, ask, research, rows, subject: who, versus });
  const shape = LAYOUT.shapeOf(pre);
  // Photos: the client's (the brief server already checked them), else a quick
  // ES Image Pool search for the subject (caption + vision checked by findPhotos).
  // A { missing: true } entry holds a side's slot (the left side with no
  // checked photo while the right side has one).
  let pool = Array.isArray(photos) ? photos.filter(p => p && ((p.url && p.verified !== false) || p.missing)) : [];
  if (!pool.some(p => p.url)) pool = [];
  if (!pool.length && who && PHOTO_SHAPES.has(shape) && deps.subjectPhotos) {
    const found = await timebox(deps.subjectPhotos(who, { track, ms: LIMITS.photoWaitMs }), LIMITS.photoWaitMs + 500, null);
    if (found?.photos?.length) pool = found.photos.filter(p => p.verified !== false);
    cost += Number(found?.cost) || 0;
  }
  const data = LAYOUT.dataFrom({ brief, ask, research, rows, subject: who, photos: pool.slice(0, 4), versus, lines });
  const palette = paletteFor(brief);
  const picks = (Array.isArray(structures) && structures.filter(id => LAYOUT.STRUCTURE_BY_ID[id]?.fits(data)).length ? structures.filter(id => LAYOUT.STRUCTURE_BY_ID[id]?.fits(data)) : LAYOUT.structuresFor(data, 2)).slice(0, Math.max(1, Math.min(2, Number(count) || 2)));
  if (!picks.length) return { layouts: [], data: summary(data, shape), notes: ['This brief has nothing a new layout can show yet.'], ms: clock.now() - started, costUsd: cost };
  const one = async (structure, index) => {
    const other = picks[1 - index] ? LAYOUT.STRUCTURE_BY_ID[picks[1 - index]].name : '';
    const t0 = clock.now();
    let source = 'ai';
    let spec = null;
    let result = null;
    let repaired = false;
    let error = '';
    if (!free && deps.aiCall) {
      // The data, then 3-4 of our own posts as visual references ("match this visual language").
      const refs = REFS ? REFS.contentFor(shape, 'Reference ES posts. Match this visual language (photo-led, full-bleed photos, team-colour mist, ES pill headlines and name tags, Acumin caps). Do not copy their words or numbers.', 4) : [];
      const messages = [{ role: 'user', content: refs.length ? [{ type: 'text', text: dataBlock(data, { structure, other, photos: data.photos }) }, ...refs] : dataBlock(data, { structure, other, photos: data.photos }) }];
      try {
        const reply = await deps.aiCall({ feature: FEATURE, system: systemPrompt(), messages, json: true, maxTokens: MAX_TOKENS.design, timeoutMs: designMs, track: { ...track, task: FEATURE }, workspace: 'instagram' });
        cost += Number(reply?.cost) || 0;
        spec = extractJson(reply?.text);
        if (spec) result = check(spec, data, { palette, swipe, structure, soft: true });
        // One repair turn with the exact errors, if there is time.
        if (result && !result.ok && clock.now() - started < Math.min(LIMITS.repairBy, budget - 9000)) {
          const left = budget - (clock.now() - started);
          const fix = await deps.aiCall({
            feature: `${FEATURE}-repair`, system: systemPrompt(), json: true, maxTokens: MAX_TOKENS.repair, timeoutMs: Math.min(LIMITS.repairMs, Math.max(6000, left - 2000)), track: { ...track, task: `${FEATURE}-repair` }, workspace: 'instagram',
            tier: left < 22000 ? 'fast' : undefined,
            messages: [...messages, { role: 'assistant', content: JSON.stringify(spec).slice(0, 12000) }, { role: 'user', content: `The code checks found these problems. Fix every one and return the whole corrected JSON spec:\n${result.errors.slice(0, 14).map(e => `- [${e.rule}] ${e.msg}`).join('\n')}` }],
          });
          cost += Number(fix?.cost) || 0;
          const spec2 = extractJson(fix?.text);
          const result2 = spec2 ? check(spec2, data, { palette, swipe, structure, soft: true }) : null;
          if (result2 && (result2.ok || result2.errors.length < result.errors.length)) { spec = spec2; result = result2; repaired = true; }
        }
      } catch (e) { error = String(e?.message || e).slice(0, 160); }
    }
    // The code's own version of the structure stands in for a failed or missing reply.
    if (!result || !result.ok) {
      const fb = LAYOUT.fallbackSpec(structure, data);
      const fbResult = fb ? check(fb, data, { palette, swipe, structure }) : null;
      if (fbResult && (fbResult.ok || !result || fbResult.errors.length < result.errors.length)) {
        if (result && !free) notes.push(`${LAYOUT.STRUCTURE_BY_ID[structure].name}: the AI's version broke a rule (${result.errors[0]?.msg || 'check'}), so FrameUp's own version is shown.`);
        result = fbResult; spec = fb; source = free || !deps.aiCall ? 'code' : 'code-fallback';
      }
    }
    if (!result) return null;
    return {
      id: `layout-${structure}-${clock.now().toString(36)}`, structure, name: result.scene.layout.name, why: result.scene.layout.why,
      scene: result.scene, source, repaired, ok: result.ok, errors: result.errors.slice(0, 8), warnings: result.warnings.slice(0, 6), fixes: (result.fixes || []).length, ms: clock.now() - t0, error,
    };
  };
  const made = (await Promise.all(picks.map(one))).filter(Boolean);
  const layouts = made.filter(l => l.ok);
  // Why a layout did not make it (logged in the reply, never silent).
  const dropped = [...picks.filter(id => !made.some(l => l.structure === id)).map(id => ({ structure: id, why: 'no version could be built' })), ...made.filter(l => !l.ok).map(l => ({ structure: l.structure, source: l.source, why: (l.errors[0]?.msg || 'check').slice(0, 160) }))];
  // dataModel: the same data the page re-checks edits and the critic's ops against.
  return { layouts, dropped, data: summary(data, shape), dataModel: data, structures: picks, photos: data.photos, palette, notes, ms: clock.now() - started, costUsd: Number(cost.toFixed(5)) };
}
// soft: the server's estimated-metric 'balance' problem is a warning (the
// page's real-measure tidy pass decides), so it never pays for a repair turn
// on its own (review, 2026-12-05: layout cost had doubled). The code's own
// stand-in is checked hard.
function check(spec, data, { palette, swipe, structure, soft = false }) {
  const s = { ...spec, structure: spec.structure || structure };
  if (!Array.isArray(s.layers)) return { ok: false, errors: [{ rule: 'schema', msg: 'no "layers" array' }], warnings: [], scene: null };
  const { scene, issues } = LAYOUT.compile(s, data, { palette, swipe });
  const v = LAYOUT.validate(scene, data);
  const errors = [...issues, ...v.errors];
  if (errors.length) return { ok: false, errors, warnings: v.warnings, fixes: v.fixes, scene: v.scene };
  // The QA pass (measured lists, markers on their items, typed case, seams);
  // what it cannot fix fails the layout like any rule (repair turn, then the
  // code's own version).
  const p = LAYOUT.polish(v.scene, data);
  const v2 = LAYOUT.validate(p.scene, data);
  const polished = v2.ok ? p.scene : v.scene;
  const all = v2.ok ? p.problems : LAYOUT.polish(v.scene, data, { checkOnly: true }).problems;
  const left = soft ? all.filter(e => e.rule !== 'balance') : all;
  return { ok: !left.length, errors: left, warnings: [...v.warnings, ...all.filter(e => !left.includes(e))], fixes: [...(v.fixes || []), ...(v2.ok ? p.fixes : [])], scene: polished, polished: v2.ok ? p.fixes : [], ...(v2.ok ? {} : { polishBroke: v2.errors.slice(0, 3) }) };
}
// What the page needs to know about the data (ranking, the panel labels).
function summary(data, shape) {
  return {
    shape, subject: data.subject, headline: data.headline,
    counts: { bullets: data.bullets.length, timeline: data.timeline.length, rows: data.rows.length, stats: data.stats.length, quotes: data.quotes.length, schedule: data.schedule.length, metrics: data.compare?.metrics?.length || 0, photos: data.photos.length },
  };
}

// ─── The visual critic ────────────────────────────────────────────────────
const RUBRIC = ['hierarchy', 'balance', 'brand', 'eslook', 'data', 'clean'];
// A layout the critic scores under this on the ES look is repaired once, else dropped (the page).
const ES_LOOK_MIN = 6;
function criticPrompt(brief, items) {
  return `You are the ES art director. Judge each rendered 1080x1350 Social layout (shown small) for a phone feed. Score 1-10 on:
- hierarchy: one clear focal point; headline and key numbers legible at phone size (390px wide); sentences at least ${LAYOUT.MIN_BODY}px on the 1080 canvas, type scaled to its box (no tiny text in big cards);
- balance: the whole canvas used (no empty lower third or dead half), grid, alignment, whitespace, no crowding; a long headline reads in 2-4 lines, not a tower of narrow pills;
- brand: Acumin condensed caps, ES pill boxes, team / ES palette, 90% mist, modern, not generic;
- eslook: does it look unmistakably like the reference ES posts (photo-led with full-bleed photos, one per person on their side; pill headline and name tags; mist into the words)? A dark dashboard card of tiles and thin accent bars, a missing photo, or a duplicated / ghost photo scores 3 or less;
- data: shows the brief's data correctly and completely (compare with the brief and the layer list), word for word;
- clean: no overlaps, nothing clipped or cut off, nothing in the logo corners or the bottom-right swipe zone.
Then give up to 5 improvement ops for the ONE improvement round, using only these (layer ids from the list):
{"op":"move","id":"L4","x":50,"y":300} | {"op":"resize","id":"L4","w":980,"h":200} | {"op":"size","id":"L4","size":80,"minSize":36,"maxLines":3} | {"op":"color","id":"L4","color":"$accent"} | {"op":"align","id":"L4","align":"center"} | {"op":"valign","id":"L4","valign":"middle"} | {"op":"remove","id":"L7"} (decorative shapes only) | {"op":"tone","tone":"dark|light|paper|vivid|esblue|editorial"} | {"op":"fix","name":"add-scrim|more-contrast|bigger-headline|darker-mist"}.
Never change words. Return ONLY JSON: {"layouts":[{"id":"<id>","score":<0-10 overall>,"scores":{"hierarchy":n,"balance":n,"brand":n,"eslook":n,"data":n,"clean":n},"issues":["<short>"],"ops":[...]}]}

The brief:
${String(brief || '').slice(0, 1200)}

${items.map(it => `${it.id} (${it.name}): layers ${it.layers.map(l => `${l.id} ${l.type}${l.role ? `:${l.role}` : ''} @${Math.round(l.x || 0)},${Math.round(l.y || 0)} ${Math.round(l.w || 0)}x${Math.round(l.h || 0)}${l.text ? ` "${clean(l.text).slice(0, 50)}"` : ''}`).join('; ')}${it.measured?.length ? `. Measured problems: ${it.measured.join('; ')}` : ''}`).join('\n')}`;
}
async function critic({ brief, layouts = [], shape = '', track = {}, deps = {} } = {}) {
  const started = clock.now();
  const items = layouts.slice(0, 3).filter(l => l && /^data:image\/(?:jpeg|png|webp);base64,/.test(String(l.image || '')) && String(l.image).length < 600000).map(l => ({
    id: String(l.id).slice(0, 60), name: clean(l.name).slice(0, 40), image: l.image,
    layers: (l.scene?.layers || []).slice(0, 40).map(x => ({ id: x.id, type: x.type, role: x.role, x: x.x, y: x.y, w: x.w || x.maxW, h: x.h, text: x.text || (x.type === 'number' ? `${x.value || ''} ${x.label || ''}` : '') })),
    measured: (Array.isArray(l.measured) ? l.measured : []).slice(0, 6).map(m => clean(m).slice(0, 100)),
  }));
  if (!items.length) return { verdicts: [], costUsd: 0, ms: 0, source: 'none' };
  const content = [{ type: 'text', text: criticPrompt(brief, items) }];
  // Our own posts as the bar for the ES look (not scored).
  const refs = REFS ? REFS.contentFor(shape || 'default', 'References: our own ES posts (the bar for "eslook", not scored).', 3) : [];
  if (refs.length) content.push(...refs);
  else {
    const ref = BOARD?.refsFor ? (BOARD.refsFor(['stats'], 1) || [])[0] : null;
    if (ref?.data) content.push({ type: 'text', text: 'Reference: a real ES post (the bar, not scored):' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: ref.data } });
  }
  items.forEach(it => {
    const [, mediaType, data] = it.image.match(/^data:(image\/[a-z]+);base64,(.*)$/) || [];
    content.push({ type: 'text', text: `${it.id}:` }, { type: 'image', source: { type: 'base64', media_type: mediaType, data } });
  });
  const reply = await deps.aiCall({ feature: CRITIC_FEATURE, messages: [{ role: 'user', content }], json: true, maxTokens: MAX_TOKENS.critic, timeoutMs: LIMITS.criticMs, track: { ...track, task: CRITIC_FEATURE }, context: false });
  const parsed = extractJson(reply?.text) || {};
  const verdicts = items.map(it => {
    const v = (parsed.layouts || []).find(x => String(x?.id) === it.id) || {};
    const scores = Object.fromEntries(RUBRIC.map(k => [k, Math.max(1, Math.min(10, Number(v.scores?.[k]) || 5))]));
    const avg = RUBRIC.reduce((a, k) => a + scores[k], 0) / RUBRIC.length;
    const score = Math.max(0, Math.min(10, Number(v.score) || avg));
    return { id: it.id, score: Number(score.toFixed(1)), scores, esFail: scores.eslook < ES_LOOK_MIN, issues: (Array.isArray(v.issues) ? v.issues : []).slice(0, 5).map(x => clean(x).slice(0, 140)), ops: (Array.isArray(v.ops) ? v.ops : []).slice(0, 5).filter(o => o && LAYOUT.OPS.includes(o.op)) };
  });
  return { verdicts, costUsd: Number((Number(reply?.cost) || 0).toFixed(5)), ms: clock.now() - started, source: 'vision', model: reply?.model || '' };
}

// ─── Edit with AI on an AI layout ─────────────────────────────────────────
// The page does the simple asks itself (colours, team colours, headline size
// and position, the next photo). This answers the rest:
//   a described photo ("a celebration photo")  one ES Image Pool search for the subject
//   a copy edit the person asked for           ("shorten the headline"): text ops on the slots they name
//   everything else                            ops on the scene (move / resize / size / colour / remove /
//                                              add a block / tone) or a whole new arrangement (a spec)
// Copy rule: with copyMode 'none' no text op applies and the person's words
// are checked word for word after the edit. Every result is validated
// (frameup-layout-ai-core validate); an edit that breaks an ES rule changes nothing.
const EDIT_FEATURE = 'brief-design-layout-edit';
const EDIT_LIMITS = { photoMs: 9000, aiMs: 26000, structuralMs: 34000, maxLayers: 120, maxChars: 200000 };
const EDIT_TOKENS = { ops: 1200, spec: 3400 };
const STRUCTURAL_EDIT = /\b(?:arrangement|rearrange|re-?arrange|layout|redesign|re-?do|restructure|different (?:design|look|structure|style)|another (?:design|look|structure|arrangement)|swap (?:the )?sides|mirror|flip|split|stack|grid|columns?|add (?:a |an |the )?(?:block|panel|section|band|stat|photo|row)|remove (?:the |a )?(?:block|panel|section|band|row|photo))\b/i;
function editPrompt() {
  return `${systemPrompt()}

## Editing an existing layout
You are editing the layout below, not starting over. Make the smallest change that does exactly what the person asked, keeping the ES look.
Return ONLY JSON, one of:
- {"reply":"<one short line: what you changed>","ops":[...]} with ops from: {"op":"move","id":"L4","x":..,"y":..} | {"op":"resize","id":"L4","w":..,"h":..} | {"op":"size","id":"L4","size":..,"minSize":..,"maxLines":..} | {"op":"color","id":"L4","color":"$token"} (add "key":"bg" for a pill's box) | {"op":"align","id":"L4","align":"left|center|right"} | {"op":"valign","id":"L4","valign":"top|middle|bottom"} | {"op":"remove","id":"L7"} (decorative layers, or a whole block: {"op":"remove","group":"factsA-2"} only when asked) | {"op":"add","layer":{...one layer in the spec format...}} | {"op":"tone","tone":"dark|light|paper|vivid|esblue|editorial"} | {"op":"text","id":"L4","text":"..."} (ONLY when the person asked to change those words);
- {"reply":"...","spec":{...a whole new spec in the spec format...}} only for a different arrangement / structure; keep every slot bound, the tone unless asked.
If the ask can't be done inside the ES rules, return {"reply":"<why, and what would work>","ops":[]}.`;
}
function editUser({ scene, data, instruction, copyMode, problems = '' }) {
  const layers = (scene.layers || []).map(l => {
    const out = { id: l.id, type: l.type };
    ['role', 'slot', 'photoSlot', 'group', 'shape', 'font', 'size', 'minSize', 'maxLines', 'align', 'valign', 'color', 'bg'].forEach(k => { if (l[k] != null && l[k] !== '') out[k] = l[k]; });
    ['x', 'y', 'w', 'h'].forEach(k => { if (Number.isFinite(Number(l[k]))) out[k] = Math.round(Number(l[k])); });
    if (l.text) out.text = clean(l.text).slice(0, 160);
    if (l.type === 'number') out.value = `${l.prefix || ''}${l.value || ''}${l.suffix || ''} ${l.label || ''}`.trim();
    if (l.box?.color) out.box = l.box.color;
    return out;
  });
  const copyLine = copyMode === 'edit' ? 'The person asked to change words: change ONLY the words they name, keep everything else word for word.'
    : copyMode === 'add' ? 'The person asked to add something: keep every existing word as it is.'
      : 'The person did NOT ask to change any words: no text ops; every word stays exactly as it is.';
  return `## The layout now (${scene.layout?.name || 'AI layout'}, structure ${scene.layout?.structure || 'custom'}, tone ${scene.tone || 'dark'})
${JSON.stringify(layers)}

## Data slots
${dataBlock(data, { structure: scene.layout?.structure && LAYOUT.STRUCTURE_BY_ID[scene.layout.structure] ? scene.layout.structure : (LAYOUT.structuresFor(data, 1)[0] || 'photo-split'), other: '', photos: data.photos || [] }).replace(/\nDesign it now\. JSON only\.$/, '')}

## The person's ask
"${clean(instruction).slice(0, 300)}"
${copyLine}${problems ? `\n\nYour last answer broke these rules; fix them:\n${problems}` : ''}`;
}
async function edit({ instruction, copyMode = 'none', scene: rawScene, data: rawData, brief = '', track = {}, deps = {}, free = false } = {}) {
  const started = clock.now();
  const said = clean(instruction).slice(0, 300);
  if (said.length < 2) return { status: 400, body: { error: 'Type what to change.' } };
  if (!rawScene || !Array.isArray(rawScene.layers) || !rawScene.layers.length) return { status: 400, body: { error: 'There is no AI layout to edit.' } };
  // A real layout has a few dozen layers: a crafted scene of thousands would
  // grow the prompt without limit and tie up the instance in validate.
  let size = 0;
  try { size = JSON.stringify(rawScene).length + JSON.stringify(rawData || {}).length; } catch (error) { size = Infinity; }
  if (rawScene.layers.length > EDIT_LIMITS.maxLayers || size > EDIT_LIMITS.maxChars) return { status: 400, body: { error: 'This layout is too large to edit with AI. Edit it by hand.', reason: 'too-large' } };
  const scene = JSON.parse(JSON.stringify(rawScene));
  const data = LAYOUT.dataFrom({ brief: rawData?.brief || brief, ask: { headline: rawData?.headline || '', bullets: (rawData?.bullets || []).map(b => b.text) }, subject: rawData?.subject || '', photos: rawData?.photos || [] });
  // The page's data model as it is (slots and facts), on top of a fresh base.
  Object.assign(data, JSON.parse(JSON.stringify(rawData || {})));
  const mode = ['edit', 'add'].includes(copyMode) ? copyMode : 'none';
  const before = LAYOUT.validate(JSON.parse(JSON.stringify(scene)), data).errors.length;
  let cost = 0;
  // 1. A described photo: one ES Image Pool search, no AI.
  const photoAsk = /\b(?:photo|picture|pic|image|shot)\b/i.test(said) && !/\b(?:brighter|darker|bigger|smaller|move|crop|zoom|remove|delete|drop)\b/i.test(said);
  if (photoAsk && deps.findPhotos && data.subject) {
    const query = said.toLowerCase().replace(/\b(?:use|try|give me|get|find|pick|show|put|a|an|the|different|another|other|new|next|change|swap|replace|photo|picture|pic|image|shot|please|of|him|her|them|his|their|with|one|instead|it|to|for|me|i|want|need|can|you|could|make|this|that|in|on|from|es|pool|better)\b/g, ' ').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
    const args = { person: data.subject, query, count: 4, exclude: (scene.layers || []).filter(l => l.type === 'photo').map(l => l.src) };
    const found = await timebox(deps.findPhotos(args), EDIT_LIMITS.photoMs, null);
    cost += Number(found?.cost) || 0;
    const photo = (found?.photos || []).find(p => p && (p.url || p.src) && p.verified !== false && !args.exclude.includes(String(p.url || p.src)));
    if (!photo) return { status: 200, body: { reply: `No ES photo of ${data.subject}${query ? ` matched "${query}"` : ''} passed the check, so the photo stays as it is.`, ops: [], costUsd: cost, ms: clock.now() - started } };
    const main = scene.layers.find(l => l.type === 'photo' && /^subject$/.test(l.photoSlot || 'subject')) || scene.layers.find(l => l.type === 'photo');
    if (!main) return { status: 200, body: { reply: 'This layout has no photo to swap.', ops: [], costUsd: cost, ms: clock.now() - started } };
    const next = LAYOUT.applyEditPatch(scene, { op: 'photo', id: main.id, url: String(photo.url || photo.src), focus: photo.focus || null }, { data }).scene;
    return { status: 200, body: { scene: next, data, photo: { url: String(photo.url || photo.src), title: clean(photo.title || data.subject).slice(0, 120), sourceUrl: String(photo.sourceUrl || '') }, reply: `Swapped in a${query ? ` ${query}` : 'nother'} photo of ${data.subject} from the ES Image Pool.`, costUsd: Number(cost.toFixed(5)), ms: clock.now() - started } };
  }
  if (free || !deps.aiCall) return { status: 503, body: { error: 'AI edits are paused right now (free mode). Simple ones still work: darker, lighter, team colours, bigger headline, headline to the top, another photo.', reason: 'free' } };
  // 2. One AI call (Opus for a new arrangement, Sonnet for a small change), one repair turn.
  const structural = STRUCTURAL_EDIT.test(said);
  const ask = problems => deps.aiCall({
    feature: EDIT_FEATURE, system: editPrompt(), messages: [{ role: 'user', content: editUser({ scene, data, instruction: said, copyMode: mode, problems }) }],
    json: true, maxTokens: structural ? EDIT_TOKENS.spec : EDIT_TOKENS.ops, timeoutMs: structural ? EDIT_LIMITS.structuralMs : EDIT_LIMITS.aiMs,
    tier: structural ? undefined : 'fast', track: { ...track, task: EDIT_FEATURE }, workspace: 'instagram',
  });
  const tryReply = reply => {
    const parsed = extractJson(reply?.text) || {};
    const words = clean(parsed.reply).slice(0, 200);
    const nextData = JSON.parse(JSON.stringify(data));
    let next = null;
    if (parsed.spec && Array.isArray(parsed.spec.layers)) {
      const compiled = LAYOUT.compile({ ...parsed.spec, tone: parsed.spec.tone || scene.tone }, nextData, { palette: scene.layout?.base || {} });
      if (compiled.issues.length) return { words, problems: compiled.issues.map(i => `- [${i.rule}] ${i.msg}`).join('\n') };
      next = compiled.scene;
    } else {
      const ops = (Array.isArray(parsed.ops) ? parsed.ops : []).slice(0, 10);
      if (!ops.length) return { words, none: true };
      const textOps = ops.filter(o => o && o.op === 'text');
      if (textOps.length && mode === 'none') return { words, problems: '- [user-text] The person did not ask to change any words: no text ops.' };
      const r = LAYOUT.applyEditPatch(scene, { ops }, { data: nextData });
      if (!r.applied.length) return { words, problems: r.skipped.map(x => `- ${x.why}`).join('\n') || '- nothing applied' };
      next = r.scene;
      // An asked-for copy edit: the data follows the new words.
      textOps.forEach(o => {
        const layer = next.layers.find(l => l.id === o.id);
        if (layer?.slot && !/\.(?:n|rank)$/.test(layer.slot)) LAYOUT.setSlot(nextData, layer.slot, o.text);
      });
    }
    next.layout = { ...(next.layout || {}), base: scene.layout?.base || next.layout?.base || null, ...(next.layout?.name ? {} : { name: scene.layout?.name }) };
    const v = LAYOUT.validate(JSON.parse(JSON.stringify(next)), nextData);
    if (v.errors.length > before) return { words, problems: v.errors.slice(0, 10).map(e => `- [${e.rule}] ${e.msg}`).join('\n') };
    return { words, scene: v.scene, data: nextData };
  };
  let first;
  try { first = await ask(''); } catch (error) { return { status: 200, body: { reply: 'The AI edit failed, so nothing changed. Try again.', ops: [], error: true, ms: clock.now() - started } }; }
  cost += Number(first?.cost) || 0;
  let out = tryReply(first);
  if (out.problems && clock.now() - started < 30000) {
    try {
      const second = await ask(out.problems);
      cost += Number(second?.cost) || 0;
      const again = tryReply(second);
      if (again.scene || again.none) out = again;
    } catch (error) { /* keep the first answer's outcome */ }
  }
  if (!out.scene) return { status: 200, body: { reply: out.none ? (out.words || 'Nothing to change for that.') : `That change would break an ES rule, so nothing changed.${out.words ? ` (${out.words})` : ''}`, ops: [], costUsd: Number(cost.toFixed(5)), ms: clock.now() - started } };
  return { status: 200, body: { scene: out.scene, data: out.data, reply: out.words || 'Done.', costUsd: Number(cost.toFixed(5)), ms: clock.now() - started, structural } };
}

// Whether a new layout has a structure for these words at all (no AI call):
// the same reading design() makes (the caller's ask, else the brief's), with
// a stand-in photo when the caller will search one. A lone sentence with no
// number, list or photo has none.
function canLayout(brief, { ask: givenAsk = null, subject = '', versus = null, photo = false } = {}) {
  try {
    const ask = givenAsk ? { ...CORE.readAsk(''), ...givenAsk } : CORE.readAsk(brief);
    const photos = photo ? [{ url: 'probe:photo', verified: true }] : [];
    return LAYOUT.structuresFor(LAYOUT.dataFrom({ brief, ask, subject: clean(subject || ask.subject), versus, photos }), 1).length > 0;
  } catch (error) { return false; }
}

module.exports = { canLayout, ES_LOOK_MIN, EDIT_FEATURE, EDIT_LIMITS, edit, editPrompt, editUser, FEATURE, CRITIC_FEATURE, LIMITS, MAX_TOKENS, clock, systemPrompt, dataBlock, design, critic, criticPrompt, check, paletteFor, extractJson, summary, RUBRIC };
