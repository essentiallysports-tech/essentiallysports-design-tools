'use strict';
// AI-TOOLS lane: what every non-Generate AI feature tells its model about
// FrameUp, and one structured-output helper.
//
//   toolCall(opts)  AI-CORE's aiCall (_ai-call.js): the feature's route tier
//     (or the marked tier the caller passes: reason | fast | vision | search),
//     the shared FrameUp context pack (_frameup-context.js) as the cached first
//     system block, then the feature's own prompt. Budgets, free mode, kill
//     switches, usage rows and the model fallback chain all apply.
//   frameupContext(tool, opts)  the AI-TOOLS "tool brief" that rides in the
//     feature's own prompt, after the shared pack: what this tool is for, the
//     facts and rights rule, and how FrameUp uses the answer. The pack already
//     carries the product, brand, voice and templates, so those blocks are
//     opt-in here (opts.brand / opts.voice / opts.templates). Static text.
//   jsonCall({ ask, messages, validate })  one model call, strict JSON parse,
//     the caller's validation, and at most ONE repair pass that sends the exact
//     problems back. Returns { value, result, cost, repaired, errors }.
//   extractJson(text)  the first JSON object / array in a reply (fences and
//     stray prose tolerated).
//
// Owner directive (2026-11-29, AI-TOOLS lane): best models, full FrameUp
// context, it must actually work. Each feature keeps its tier in one marked
// constant in its own file, as an AI-CORE route tier, and calls toolCall.

let RULES = null;
try { RULES = require('../../frameup-rules.js'); } catch { RULES = null; }
let GUIDE = null;
try { GUIDE = require('../../es-guidelines.js'); } catch { GUIDE = null; }

// What each tool is for, in the words a new ES designer would be told.
const TOOLS = Object.freeze({
  'video-ads': 'Video Ads makes short newsletter sign-up video ads for ES newsletters (Essentially CFB for college football fans, ES Dugout for baseball fans, The Huddle for NFL fans). The ad plays over a fresh official sports clip, an animated team-colour background or a photo, in 9:16, 4:5 and 1:1. The only goal is a free newsletter sign-up. Many readers are 55+, so plain, calm, easy-to-read copy wins over clever copy.',
  'competitor-ads': 'Competitor ads reads what other sports newsletters and media brands are running on Meta (Facebook / Instagram) from the public Ad Library, so the ES growth team can learn what works and write better ES newsletter ads. Meta publishes no results: how long an ad has run is the only signal of what works.',
  'ad-rating': 'Ad rating reviews an ES newsletter sign-up video ad from a few frames before it runs, the way an experienced performance-creative reviewer would, so the editor can fix it first.',
  merch: 'Merch Designs turns an ES story, quote or trend into fan-first shirts, hoodies, posters, stickers and mugs for the ES Fourthwall shop. Every design is a stack of ES pills (heavy condensed caps on solid sharp boxes) in team colours on a garment. A person checks rights and mockups before anything goes on sale; products are created hidden.',
  newsroom: 'Newsroom is the ES desk for ES Facebook fan pages: it ranks the ES newspaper feed per page, and the AI editor writes one card idea (kicker, headline, highlight, dek) per story for one page, using only that story\'s own facts, so an editor can design the post in one click.',
  heroFi: 'Hero FI makes the ES homepage hero feature image: licensed ES photos of 1-4 people, cut out, faces and skin in black and white, team colours kept, grey paper grain and a fade to black, at the desktop and mobile hero sizes. Admins only for now.',
  trends: 'Trends shows ES social editors what US sports fans are talking about right now (ES and other outlets, search trends) and turns each story into ready headlines, a reel hook and an ES angle, so an editor can make a post in one click.',
  'design-assistant': 'The design assistant edits ONE composed Instagram design (1080 wide) inside Generate Creative when an editor types an instruction. It never draws pixels: it returns a small patch of JSON ops that the engine applies and re-checks against the ES rules.',
  onbrand: 'Bring it on-brand: an editor uploads a social design made outside ES tools (often by another AI, sometimes a carousel). You read it exactly, judge it against the ES design guidelines, and FrameUp rebuilds the same story in ES templates from what you read.',
  'scene-image': 'Scene images are AI backgrounds for ES social designs (places and objects only, never people). The ES template draws the headline pills, mist and logo on top.',
});

// The ES editor templates (Generate, the editor, Bring it on-brand).
const TEMPLATE_LINES = Object.freeze([
  'cover (Cover): a headline in stacked pills over a big photo; a hook of 2-8 words.',
  'quote (Quote): one short quote with the speaker.',
  'long-quote (Long Quote): a longer quote with a byline.',
  'double-entity-quote (Two-Person Quote): two people, one quote each.',
  'stats-single-ent (Player Stats): one player, a headline and up to 4 big numbers with real stat labels.',
  'stats-double-ent (Head-to-Head): two players or teams compared on the same stats.',
  'player-stat-line (Player Stat Line): one player\'s game line with team logos.',
  'team-record (Team Record / Score): a final score, result or season record.',
  'listicle-type-1 (Rankings Table): a ranked table with stats.',
  'listicle-type-2 (Ranked List): a ranked list of names.',
  'stat-table (Stat Table): 2-5 players in rows, headshot + name + the same 1-4 stat columns.',
  'bullets-photo (Bullets + Photo): a headline, 1-4 bulleted points with grey-highlighted key words, a tall photo.',
  'three-up (Three-Up Panels): 2-4 tall player photos with blue name pills and a caption each (an injury report).',
  'power-rankings (Power Rankings Grid): a whole league ranked as a team-logo grid with up / down moves.',
]);

const BRAND_LINES = Object.freeze([
  'EssentiallySports (ES) is a US sports media brand: its core sports are the NFL, college football, MLB, NBA, WNBA, golf, tennis and NASCAR, for US sports fans. ES centres fans.',
  'ES look: ES blue #0A7DFA, black #000000 and white #FFFFFF (ES navy #033162 as a dark field); otherwise the team\'s official brand-kit colours. No purple, no off-palette accents.',
  'ES type: headlines in Acumin Pro Condensed Black, uppercase, no letter-spacing, set on solid, sharp-cornered "pills" (one box per line, no rounded corners, outlines, gradients or shadows); Roboto Condensed for labels. No outlined or stroked headline type.',
  'ES logo: top-right (top-left when a swipe button is there), 50px clear space, never recoloured, stretched or given effects. Instagram canvas 1080x1350 with a 50px safe area; stories and reels 1080x1920; YouTube 1280x720.',
]);

function voiceLines() {
  const voice = (RULES && Array.isArray(RULES.VOICE) ? RULES.VOICE : []).slice();
  const banned = (RULES && Array.isArray(RULES.BANNED) ? RULES.BANNED : []).map(b => b.why).filter(Boolean);
  return [
    ...voice,
    banned.length ? `The code rejects: ${[...new Set(banned)].join('; ')}.` : '',
  ].filter(Boolean);
}

const FACT_LINES = Object.freeze([
  'Facts: every number, score, stat, record, date, result and quote must come from the sources given in the request. Quotes are copied word for word and attributed. When a fact is missing, leave it out; never guess, round or "fill in". A plain line without a number beats an invented one.',
  'Never imply a player, team, league or coach endorses ES or a product. No league or event marks and no words that claim a licence (official, licensed, authentic, authorized, endorsed, ®, ™) unless the tool says otherwise.',
]);

const HOW_LINES = Object.freeze([
  'How your answer is used: FrameUp parses your JSON, checks every field in code against these rules and the sources, drops anything that fails, and shows the rest to an ES editor who decides. Follow the shape exactly; an invalid field is wasted.',
]);

// tool: a TOOLS key. opts.templates adds the template list; opts.brand / opts.voice
// can switch those blocks off (e.g. a proofreader does not need the visual rules).
function frameupContext(tool, { templates = false, brand = false, voice = false, facts = true } = {}) {
  const lines = [
    'FRAMEUP TOOL BRIEF',
    'Every FrameUp output is checked by a person before it is posted; your job is to hand them the strongest, on-brand, factually safe draft.',
    TOOLS[tool] ? `This tool: ${TOOLS[tool]}` : '',
    ...(brand ? ['ES BRAND', ...BRAND_LINES] : []),
    ...(voice ? ['ES VOICE', ...voiceLines()] : []),
    ...(facts ? ['FACTS AND RIGHTS', ...FACT_LINES] : []),
    ...(templates ? ['ES TEMPLATES (id (name): what it is for)', ...TEMPLATE_LINES.map(t => `- ${t}`)] : []),
    ...HOW_LINES,
    'END TOOL BRIEF',
  ];
  return lines.filter(Boolean).join('\n');
}

// The first JSON value in a model reply, or null. Tolerates ```json fences,
// prose around the JSON and a trailing stray character.
function extractJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(raw); } catch { /* fall through */ }
  const start = raw.search(/[{[]/);
  if (start < 0) return null;
  for (let end = raw.length; end > start; end -= 1) {
    const ch = raw[end - 1];
    if (ch !== '}' && ch !== ']') continue;
    try { return JSON.parse(raw.slice(start, end)); } catch { /* shrink */ }
  }
  return null;
}

// Runs a validator safely: a throw or a falsy verdict is a failed check with a reason.
function runCheck(validate, parsed, result, label) {
  let check;
  try { check = validate(parsed, result); } catch (error) { check = { ok: false, errors: [`the ${label} could not be checked (${String(error?.message || error).slice(0, 80)})`] }; }
  if (!check || typeof check !== 'object') check = { ok: false, errors: [] };
  if (check.ok) return check;
  const errors = Array.isArray(check.errors) ? check.errors.filter(Boolean) : [];
  if (parsed == null) errors.unshift(`the ${label} was not valid JSON (or it was cut off)`);
  else if (!errors.length) errors.push(`the ${label} did not match the required shape`);
  return { ...check, errors };
}

// One call + strict validation + at most one repair pass.
//   ask(messages) -> aiText-style result { text, cost, model, truncated? }
//   validate(parsed, result) -> { ok: true, value } | { ok: false, errors: [string], value? }
//     parsed is extractJson(result.text) and may be null (the validator can still
//     salvage a cut-off reply from result.text). value on a failed check = the part
//     worth keeping if the repair fails too.
//   shouldRepair(check, result) -> false skips the repair (e.g. no time left, or
//     what passed is good enough). Default: always repair a failed check.
//   score(value) -> number: when both attempts fail, the higher-scoring partial
//     value is kept (default: array length / object key count).
// Throws only what ask() throws on the FIRST call (budget, feature-off, network),
// so callers keep their own error handling. A failed repair call returns the
// first attempt's verdict instead of throwing.
async function jsonCall({ ask, messages, validate, shouldRepair = () => true, score = null, maxErrors = 10 }) {
  const first = await ask(messages);
  const check = runCheck(validate, extractJson(first.text), first, 'reply');
  let cost = Number(first.cost) || 0;
  if (check.ok) return { value: check.value, result: first, cost, repaired: false, errors: [] };
  const errors = check.errors.filter(Boolean).slice(0, maxErrors);
  if (!shouldRepair(check, first)) return { value: check.value, result: first, cost, repaired: false, errors };
  const repairTurns = [
    ...messages,
    { role: 'assistant', content: String(first.text || '').slice(0, 12000) || '(empty reply)' },
    { role: 'user', content: `Your reply failed FrameUp's checks:\n- ${errors.join('\n- ')}\nFix exactly these problems and keep everything that already passed. Return the corrected, complete JSON only, same shape, no prose.` },
  ];
  let second;
  try {
    second = await ask(repairTurns);
  } catch (error) {
    return { value: check.value, result: first, cost, repaired: false, errors, repairError: String(error?.message || error) };
  }
  cost += Number(second.cost) || 0;
  const recheck = runCheck(validate, extractJson(second.text), second, 'repaired reply');
  if (recheck.ok) return { value: recheck.value, result: second, cost, repaired: true, errors: [] };
  // Keep whichever attempt kept more (the validator's partial value), the first on a tie.
  const size = typeof score === 'function' ? v => (v == null ? -1 : Number(score(v)) || 0) : v => (Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : v ? 1 : 0);
  const keep = size(recheck.value) > size(check.value) ? recheck : check;
  return { value: keep.value, result: keep === recheck ? second : first, cost, repaired: true, errors: recheck.errors.slice(0, maxErrors) };
}

// AI-CORE's aiCall with the AI-TOOLS defaults. feature comes from opts.feature
// or track.feature (it picks the route, the context slices and the usage row).
// tier: an AI-CORE route tier ('reason' | 'fast' | 'vision' | 'search'); omit
// it to use the feature's route. fallbackTier: the last model ('main' = Haiku,
// 'light' for tiny jobs). Set maxTokens / timeoutMs to what the call needs:
// the router runs the best model only when its expected time fits.
function toolCall({ feature, track = {}, tier, fallbackTier = 'main', ...rest } = {}) {
  const { aiCall } = require('./_ai-call.js');
  return aiCall({ ...rest, feature: feature || track.feature, track, ...(tier ? { tier } : {}), fallbackTier });
}

module.exports = { toolCall, frameupContext, jsonCall, extractJson, TOOLS, TEMPLATE_LINES, BRAND_LINES, FACT_LINES };
