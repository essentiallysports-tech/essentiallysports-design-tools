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
- A clear grid (8px steps, 50px margins, 24px gutters); align edges; equal rhythm for repeated items.
- One focal point (the hero number, the photo, or the headline), strong hierarchy (sizes step down 1.5x or more), high contrast, real negative space. Never clutter: fewer, bigger elements.
- The layout fits the text, never the reverse: size boxes for the real words (long bullets need wide boxes; short labels can be big).
- Readable on a 390px phone: sentences (body, quote) at least ${LAYOUT.MIN_BODY}px on the 1080 canvas (minSize >= 28), labels at least 24px. Scale type UP to fill the room it has: short lines and few items deserve big display type, not small text in big boxes.
- Use the WHOLE canvas: content (words, panels, photo) runs down to about y=1200; the lower third is never empty (checked: at least ${Math.round(LAYOUT.MIN_LOWER_FILL * 100)}% filled). Distribute rows over the full height, grow cards to fill, or add a photo band when a photo exists.
- Long headlines in narrow columns become towers of tiny pills: give a long headline a wide column (2-4 lines), or a smaller pill size.

## ES style references (our templates and the ES board)
- ${STYLE_REFS}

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
- Bind EVERY bullet / step / row / quote / metric / side fact (factsA, factsB) in the data (none dropped), each exactly once. Bind the headline once when the data has one. Two sides (versus): each side's name and facts stay on that side (left = versus.a, photo "subject"; right = versus.b, photo "subject.1").
- "text" is only for short design copy where the brief gives none (a kicker like "FAMILY TIES", "BEFORE", "VS", a title when there is no headline), at most 6 words, never a paraphrase of the person's text.
- Numbers only from the data (stats, rows, record, the brief). Ordinals 1..N come from "item.n" / "item.rank". Never invent a number, a name or a fact.
- No placeholders, no empty boxes: every text layer has words, every photo slot a listed photo.

## Output
Return ONLY JSON: {"structure":"<the structure id you were given>","name":"<2-4 word layout name>","why":"<one line: why this layout fits this data>","tone":"dark|light|paper|vivid|esblue|editorial","layers":[...]}. At most 26 top-level layers. Coordinates are integers.

## Example (a 4-bullet story, vertical timeline)
{"structure":"vertical-timeline","name":"Story timeline","why":"Four steps in order read as a journey.","tone":"dark","layers":[{"type":"background","fill":{"kind":"linear","colors":["$bg2","$bg"],"angle":90}},{"type":"text","role":"headline","bind":"headline","x":50,"y":214,"w":980,"h":250,"font":"pill","size":88,"minSize":44,"maxLines":4,"color":"$boxInk","box":{"color":"$box"},"align":"left","valign":"top"},{"type":"shape","shape":"rect","x":117,"y":520,"w":6,"h":640,"color":"$rule"},{"type":"repeat","over":"bullets","x":0,"y":500,"dy":175,"layers":[{"type":"shape","shape":"circle","x":100,"y":6,"w":40,"h":40,"color":"$accent"},{"type":"text","role":"body","bind":"item.text","x":170,"y":0,"w":860,"h":155,"font":"body","size":36,"minSize":24,"maxLines":4,"lineHeight":1.18,"color":"$ink","align":"left","valign":"top"}]}]}`;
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
  const list = (name, arr, fields) => {
    if (!arr?.length) return;
    lines.push(`${name} (${arr.length}; item fields: ${fields.join(', ')}, n):`);
    arr.forEach((it, i) => lines.push(`  ${name}.${i}: ${fields.map(f => `${f}="${clean(it[f]).slice(0, 220)}"${f === 'text' && it[f] ? ` (${clean(it[f]).length} chars)` : ''}`).filter(x => !x.endsWith('=""')).join(' | ')}`));
  };
  list('bullets', data.bullets, ['text']);
  list('timeline', data.timeline, ['date', 'text']);
  list('rows', data.rows, ['rank', 'name', 'team', 'value', 'note']);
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
  lines.push(`## Photos (ES Image Pool, checked as the person named)\n${photos.length ? photos.map((p, i) => `subject${i ? `.${i}` : ''}: ${clean(p.title).slice(0, 90) || 'photo'}${who(p, i)}`).join('\n') : 'none: design without a subject photo layer'}`);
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
    const teams = read.teams.filter(t => t.kind === 'team');
    // One team: its colours. Several teams or none: the neutral ES look.
    if (teams.length === 1) return COMPOSER.paletteFor(read, null, { team: teams[0] });
    return { colors: ['#033162', '#0A7DFA', '#FFFFFF'], name: 'ES' };
  } catch (error) {
    return { colors: ['#033162', '#0A7DFA', '#FFFFFF'], name: 'ES' };
  }
}
const PHOTO_SHAPES = new Set(['bullets', 'story', 'quote', 'quote-stat', 'hero-stat', 'before-after', 'timeline', 'versus']);

// deps: { aiCall(args), subjectPhotos(subject, opts) -> { photos, cost }, resolveSubject(intent) -> name, readIntent(brief) }
// ask / versus: the brief's AI plan read (brief-design.js, _brief-plan.js
// layoutInput) instead of the code's readAsk: its headline, bullets, quotes
// and the two sides of a comparison, word for word. timeoutMs caps each
// designer call (the brief's own minute).
async function design({ brief, research = null, rows = null, photos = null, subject = '', swipe = false, structures = null, track = {}, deps = {}, free = false, ask: givenAsk = null, versus = null, timeoutMs = 0, count = 2 } = {}) {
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
  let pool = Array.isArray(photos) ? photos.filter(p => p && p.url && p.verified !== false) : [];
  if (!pool.length && who && PHOTO_SHAPES.has(shape) && deps.subjectPhotos) {
    const found = await timebox(deps.subjectPhotos(who, { track, ms: LIMITS.photoWaitMs }), LIMITS.photoWaitMs + 500, null);
    if (found?.photos?.length) pool = found.photos.filter(p => p.verified !== false);
    cost += Number(found?.cost) || 0;
  }
  const data = LAYOUT.dataFrom({ brief, ask, research, rows, subject: who, photos: pool.slice(0, 4), versus });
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
      const messages = [{ role: 'user', content: dataBlock(data, { structure, other, photos: data.photos }) }];
      try {
        const reply = await deps.aiCall({ feature: FEATURE, system: systemPrompt(), messages, json: true, maxTokens: MAX_TOKENS.design, timeoutMs: designMs, track: { ...track, task: FEATURE }, workspace: 'instagram' });
        cost += Number(reply?.cost) || 0;
        spec = extractJson(reply?.text);
        if (spec) result = check(spec, data, { palette, swipe, structure });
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
          const result2 = spec2 ? check(spec2, data, { palette, swipe, structure }) : null;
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
  const layouts = (await Promise.all(picks.map(one))).filter(Boolean).filter(l => l.ok);
  // dataModel: the same data the page re-checks edits and the critic's ops against.
  return { layouts, data: summary(data, shape), dataModel: data, structures: picks, photos: data.photos, palette, notes, ms: clock.now() - started, costUsd: Number(cost.toFixed(5)) };
}
function check(spec, data, { palette, swipe, structure }) {
  const s = { ...spec, structure: spec.structure || structure };
  if (!Array.isArray(s.layers)) return { ok: false, errors: [{ rule: 'schema', msg: 'no "layers" array' }], warnings: [], scene: null };
  const { scene, issues } = LAYOUT.compile(s, data, { palette, swipe });
  const v = LAYOUT.validate(scene, data);
  const errors = [...issues, ...v.errors];
  return { ok: !errors.length, errors, warnings: v.warnings, fixes: v.fixes, scene: v.scene };
}
// What the page needs to know about the data (ranking, the panel labels).
function summary(data, shape) {
  return {
    shape, subject: data.subject, headline: data.headline,
    counts: { bullets: data.bullets.length, timeline: data.timeline.length, rows: data.rows.length, stats: data.stats.length, quotes: data.quotes.length, schedule: data.schedule.length, metrics: data.compare?.metrics?.length || 0, photos: data.photos.length },
  };
}

// ─── The visual critic ────────────────────────────────────────────────────
const RUBRIC = ['hierarchy', 'balance', 'brand', 'data', 'clean'];
function criticPrompt(brief, items) {
  return `You are the ES art director. Judge each rendered 1080x1350 Social layout (shown small) for a phone feed. Score 1-10 on:
- hierarchy: one clear focal point; headline and key numbers legible at phone size (390px wide); sentences at least ${LAYOUT.MIN_BODY}px on the 1080 canvas, type scaled to its box (no tiny text in big cards);
- balance: the whole canvas used (no empty lower third or dead half), grid, alignment, whitespace, no crowding; a long headline reads in 2-4 lines, not a tower of narrow pills;
- brand: ES look (Acumin condensed caps, ES pill boxes, team / ES palette, 90% mist), modern, not generic;
- data: shows the brief's data correctly and completely (compare with the brief and the layer list), word for word;
- clean: no overlaps, nothing clipped or cut off, nothing in the logo corners or the bottom-right swipe zone.
Then give up to 5 improvement ops for the ONE improvement round, using only these (layer ids from the list):
{"op":"move","id":"L4","x":50,"y":300} | {"op":"resize","id":"L4","w":980,"h":200} | {"op":"size","id":"L4","size":80,"minSize":36,"maxLines":3} | {"op":"color","id":"L4","color":"$accent"} | {"op":"align","id":"L4","align":"center"} | {"op":"valign","id":"L4","valign":"middle"} | {"op":"remove","id":"L7"} (decorative shapes only) | {"op":"tone","tone":"dark|light|paper|vivid|esblue|editorial"} | {"op":"fix","name":"add-scrim|more-contrast|bigger-headline|darker-mist"}.
Never change words. Return ONLY JSON: {"layouts":[{"id":"<id>","score":<0-10 overall>,"scores":{"hierarchy":n,"balance":n,"brand":n,"data":n,"clean":n},"issues":["<short>"],"ops":[...]}]}

The brief:
${String(brief || '').slice(0, 1200)}

${items.map(it => `${it.id} (${it.name}): layers ${it.layers.map(l => `${l.id} ${l.type}${l.role ? `:${l.role}` : ''} @${Math.round(l.x || 0)},${Math.round(l.y || 0)} ${Math.round(l.w || 0)}x${Math.round(l.h || 0)}${l.text ? ` "${clean(l.text).slice(0, 50)}"` : ''}`).join('; ')}${it.measured?.length ? `. Measured problems: ${it.measured.join('; ')}` : ''}`).join('\n')}`;
}
async function critic({ brief, layouts = [], track = {}, deps = {} } = {}) {
  const started = clock.now();
  const items = layouts.slice(0, 3).filter(l => l && /^data:image\/(?:jpeg|png|webp);base64,/.test(String(l.image || '')) && String(l.image).length < 600000).map(l => ({
    id: String(l.id).slice(0, 60), name: clean(l.name).slice(0, 40), image: l.image,
    layers: (l.scene?.layers || []).slice(0, 40).map(x => ({ id: x.id, type: x.type, role: x.role, x: x.x, y: x.y, w: x.w || x.maxW, h: x.h, text: x.text || (x.type === 'number' ? `${x.value || ''} ${x.label || ''}` : '') })),
    measured: (Array.isArray(l.measured) ? l.measured : []).slice(0, 6).map(m => clean(m).slice(0, 100)),
  }));
  if (!items.length) return { verdicts: [], costUsd: 0, ms: 0, source: 'none' };
  const content = [{ type: 'text', text: criticPrompt(brief, items) }];
  // One real ES post as the bar (not scored).
  const ref = BOARD?.refsFor ? (BOARD.refsFor(['stats'], 1) || [])[0] : null;
  if (ref?.data) content.push({ type: 'text', text: 'Reference: a real ES post (the bar, not scored):' }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: ref.data } });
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
    return { id: it.id, score: Number(score.toFixed(1)), scores, issues: (Array.isArray(v.issues) ? v.issues : []).slice(0, 5).map(x => clean(x).slice(0, 140)), ops: (Array.isArray(v.ops) ? v.ops : []).slice(0, 5).filter(o => o && LAYOUT.OPS.includes(o.op)) };
  });
  return { verdicts, costUsd: Number((Number(reply?.cost) || 0).toFixed(5)), ms: clock.now() - started, source: 'vision', model: reply?.model || '' };
}

module.exports = { FEATURE, CRITIC_FEATURE, LIMITS, MAX_TOKENS, clock, systemPrompt, dataBlock, design, critic, criticPrompt, check, paletteFor, extractJson, summary, RUBRIC };
