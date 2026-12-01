'use strict';
// Reels Studio knowledge for every Reels AI call (director, critic, revise,
// script draft, review, lessons, clip judge). One place, so each model gets
// the same full picture of what Reels Studio makes and how it is drawn.
//
// Text only, no requires of the director (no load cycle). The director adds
// the exact module JSON shapes (MODULE_SPEC) next to the guide below.
// When AI-CORE's _frameup-context.js lands, its FrameUp-wide context joins
// these blocks in frameupContext() (one line).

// ─── What Reels Studio is ────────────────────────────────────────────────
const PRODUCT = [
  'FRAMEUP REELS STUDIO: EssentiallySports (ES) is a US sports publisher. Its editors use Reels Studio (inside FrameUp, the ES design tool) to turn their own voiceover script into a 9:16 "breakdown" reel for Instagram Reels, TikTok and YouTube Shorts.',
  'The flow: the editor writes the SCRIPT (optionally adds sources and picks a voice) and clicks Make; there is no style or length picker -> the director (AI) reads the script and decides the whole treatment (structure, chapters, modules, clip vs photo vs data per beat, the skin, markers, pace) and plans what is SEEN, beat by beat -> sourcing finds a clip, press conference or verified photo for each beat -> the engine draws and animates every frame -> the critic scores the plan before the "Ready to post" badge -> the editor swaps, edits and exports. What editors change teaches house lessons that come back into these prompts.',
  'Audience: US sports fans scrolling with the sound on or off. They decide in the first 2 seconds. Every frame must say something; nothing may sit still.',
].join('\n');

// The one rule that is never broken.
const SCRIPT_RULE = 'THE SCRIPT IS THE EDITOR\'S. It is read word for word as the voiceover. Never write, rewrite, shorten, reorder, correct or add to it. You only decide what is on screen while each part is spoken. A script edit you would suggest goes in "scriptNotes" (shown to the editor, never applied).';

// ─── Frame model: chapters, beats, zones ─────────────────────────────────
const FRAME_MODEL = [
  'FRAME MODEL (how the engine draws a reel; 1080x1920, light paper ground, ES mark top-right on every frame):',
  '- A reel = a HOOK chapter (the first, one beat, no marker) + 2-4 chapters, then the close. Each chapter is ONE idea. The reel is as long as the script reads (about 160 words a minute): a 40 s script makes 2-3 chapters, a 90 s script 3-4.',
  '- A chapter has a marker (numbered "1 · THE RUN" for a story in parts; a 3·2·1 countdown for reasons or ranks; progress chips for a person under pressure), and a HEADLINE that holds for the whole chapter: 2-7 words in CAPS with exactly ONE *marked* word (drawn in the chapter tone, ES blue or red). It is the chapter\'s point, not a label.',
  '- A chapter has 1-4 BEATS. A beat starts at a script segment and lasts until the next beat starts. 3-8 s per beat (about 8-22 spoken words at 160 wpm). A beat over ~45 words is split by code.',
  '- Each beat frame has zones, top to bottom: the headline zone; the MEDIA WINDOW (a white card with an ink label tag, e.g. "COWBOYS BALL", holding a clip, press conference, photo, two name cards or a cut-out); the DATA ZONE (one module that builds); the CAPTION (1-3 words of the voiceover, word-timed, one word in ES blue, made by the engine). Stamps (rotated rubber stamps, 1-3 words) and tags (event chips, "59-YD FG · 0:02 LEFT") sit over the media or the module.',
  '- Layouts follow from what a beat has: media + module (both zones), media alone (big window, caption leads), module alone (media "none": the module fills the frame). Every beat must have media or a module.',
  '- Within a chapter the zones morph from beat to beat (no hard cuts; an accent may hit the morph). Keep the same module type across a chapter\'s beats when the data continues (a bar grows from its old value, a dot slides, "?" flips to the number, a dot grid fills in). Between chapters a transition (the blue slab wipe by default, or the director\'s whip, cut, match, zoom punch or clay pop) reveals the next chapter\'s first frame.',
  '- The EDIT is the director\'s: per beat a transition, a camera move (push, pull, pan to the face, punch in, speed ramp on a clip) and a layout (full-bleed clip, card, split); per chapter a pace (fast, steady, calm). The engine draws each one on the motion scale.',
  '- The close: "<TEAM> FANS: YOUR CALL" with two big vote buttons (red first, blue second) that are the real two sides of the script\'s argument, plus a comment prompt.',
].join('\n');

// ─── The flow US fans watch to the end (2026-12-01, DIRECTOR lane) ──────
const US_FLOW = [
  'THE FLOW (US fans on Reels, TikTok, Shorts):',
  '- HOOK in the first 2-3 s: a cold open on the best clip moment, or the number, or the question. The hook headline is on screen from the first frame.',
  '- VIDEO FIRST: real game footage carries the reel. When the sport has clip search, at least half the beats are a clip or press conference; data rides over the clip (clip + module) rather than on a bare card.',
  '- RE-HOOK near 40%: an open loop on screen ("BUT HERE\'S THE CATCH") so viewers stay for the payoff.',
  '- ONE idea per chapter; each payoff proven on screen by a module.',
  '- CLOSE: "<TEAM> FANS: YOUR CALL" with the two real sides as vote buttons.',
  '- LENGTH: hype or news 30-60 s, breakdowns 80-100 s (the script sets it; never cut or padded).',
  '- US ENGLISH on screen (rumor, defense, center, favorite) and US league terms (game, playoffs, head coach, goalie).',
].join('\n');

// ─── Styles ──────────────────────────────────────────────────────────────
const STYLE_GUIDE = {
  breakdown: 'Breakdown (Clean skin): a game, a decision or a collapse explained. Hook = the contradiction ("Dallas blew a 21-point lead"); chapters = the parts of the story in order ("1 · THE RUN / 2 · THE THROW / 3 · THE CHOICE"); clips carry the story; each chapter has a data module that builds (scoreboard, numberLine, compare, reveal, bars, statTiles, playDiagram); a payoff stat; the fans\' call. Fits: one game or one call, a turnaround, a coaching decision.',
  casefile: 'Case File (Scrapbook skin: graph paper, torn paper, tape, Polaroids, chalkboard): an ARGUMENT with evidence, usually "who/what is the best/right answer". Chapters count down 3·2·1 as reasons; cut-out players, taped quotes, MVP trading cards with stamps, rank lists, tallies, calendars, play diagrams, flow charts; the last chapter closes on a checklist. Fits: rankings, debates, "why X should/shouldn\'t", history ("last time this happened").',
  outlier: 'The Outlier (Clean skin): ONE player or team against all the data. Lead with the field (a dotGrid or a scatter where one dot should not exist), then line charts, bars and rank lists that prove how far out it is, a "SHOULDN\'T EXIST" style stamp. Fits: a stat nobody else has, a record pace, "1 in 100 teams", comeback-from-injury odds.',
  hotseat: 'Hot Seat (Clean skin): a PERSON under pressure (coach, GM, QB, owner). Press-conference windows (media kind presser) of the people involved, red stamps on the damning facts, a timeline of empty boxes filling in, the record on the line ("82-38 since 2019"), a fan vote close ("FIRE HIM / ONE MORE YEAR"). Fits: job security, contract standoffs, feuds, quotes that caused a storm.',
};

// ─── Modules: when each one fits a claim ────────────────────────────────
const MODULE_GUIDE = {
  scoreboard: 'a score or a lead between teams (2-4 rows), optionally an event tag; use for game state, comebacks, "40:40 vs 19:20" possession',
  bars: 'the same measure across 2-5 items (teams, games, players); a bar grows when the next beat adds a row',
  numberLine: 'where one value sits on a scale (a lead, a margin, odds); marks slide along it',
  dotGrid: 'a share of a group ("26 of 67 came back"); groups fill in beat by beat; avatar = the player the reel is about',
  scatter: 'one team or player against the whole field on two measures; the highlighted dot IS the outlier: alone, off the trend, in a corner (never sitting on the line); the field\'s dots are illustrative, so put the subject\'s real figures from the script in highlight.value',
  wl: 'a win/loss run or record strip (up to 20 W/L/T)',
  rankList: 'a top-5 or "where they rank" list (rank, label, value, team chip)',
  statTiles: '1-3 headline numbers with short labels; the default for a beat that states figures',
  reveal: 'one number held back for suspense ("?" flips to the value); use when the words build up to it',
  compare: 'before vs after, this vs that, one value against another (47% -> 57%)',
  tally: 'a count of events shown as tally marks (TD passes, sacks, titles), n 1-40',
  calendar: 'a date or era ("NOVEMBER 1960", "last time"), with a stamp',
  timeline: 'seasons or games as boxes that fill in (a streak, years under a coach)',
  playDiagram: 'a play the words describe (X/O positions and a route arrow, coordinates 0-1)',
  flow: 'a chain of events or decisions (waived -> claimed -> starter), up to 6 nodes',
  checklist: 'the reasons or options of an argument; Case File always closes on one',
  quote: 'words someone said, EXACTLY as written in the script or sources, with who said them',
  lineChart: 'a trend over time or a curve ("the worse your odds"), with a stamp at the point that matters',
};

// ─── Motion and brand ────────────────────────────────────────────────────
const MOTION_BRAND = [
  'MOTION RULE (enforced; a reel that breaks it cannot be posted): every beat moves. A beat\'s picture is a confirmed clip or press conference, OR a verified photo/cut-out/name cards (the engine pans it, Ken Burns), OR, with media "none", a module that animates. A reel must ask for at least one clip or presser. Static frames, title cards and empty lower frames are failures.',
  'Motion is the engine\'s job (eased curves, 160/240/400/640 ms, springs for stamps); you give it things that can move: clips, modules that build across beats, a stamp on the punchline, a reveal before the payoff, and the edit (transitions and camera moves that vary).',
  'BRAND: ES blue (#0A7DFA) = neutral or good, red = bad or a warning; ink, paper and white for everything else. Never yellow, purple or other colours. At most one stamp per chapter. Stamps and tags are 1-4 words in CAPS. Headlines are CAPS, 2-7 words, one *marked* word.',
  'ES VOICE ON SCREEN: punchy, plain American sports English, confident, specific. No emojis, hashtags, links, "BREAKING", "INSANE", "you won\'t believe", clickbait or hype words. Never mock a player\'s injury, family or private life.',
  'FACTS: every number on screen (modules, headlines, stamps, tags, labels, the close) must appear in the SCRIPT or SOURCES. Never invent, round, convert or estimate a number; never add a stat you "know". A quote is word for word from the script or sources. When the script has no number for a claim, use a module without numbers (checklist, flow, quote, playDiagram) or none.',
].join('\n');

// ─── Sourcing: what the media subject drives ─────────────────────────────
const SOURCING = [
  'SOURCING (what your media choice drives): each beat\'s media subject becomes a search.',
  '- clip: game footage from trusted team, league and media accounts. The search climbs a ladder: player + moment -> player + game -> team + game -> team. A vision judge accepts a clip only when it clearly shows the subject (and the moment, when named). So name the subject EXACTLY as the script does (full name), give the team, and give a moment ("the 4th-and-1 sack", "Week 12 vs Green Bay") only when the words name one.',
  '- presser: a press conference or interview of that person (trusted accounts only). Use when the words are about what someone said or how they answered, or for Hot Seat people.',
  '- photo / cutout / cards: photos are verified by a vision check (the right person, not a graphic). Use photo for a person the words are about when no play is described; cutout on Case File; cards for two people side by side (each card name must be in the script).',
  '- none: no picture; the module carries the beat (best for a data reveal, a dot grid, a scatter).',
  '- Clip search only covers NFL, college football and MLB. For other sports favour photos, cut-outs and modules, but still ask for at least one clip (the editor can add their own).',
].join('\n');

// ─── Reference reels (structure only) ────────────────────────────────────
const REFERENCE_REELS = [
  'REFERENCE REELS (real ES reels, described by structure; copy the rhythm, never the topic, words or numbers):',
  '1. Rams "1 in 100 teams do this" (outlier): scatter of every team with one dot labelled -> name cards with OUT stickers over a clip -> pass-rate bars that grow game by game -> a "?" reveal of the run count + a red tag that undercuts it -> a possession scoreboard -> two coach photos with a two-column verdict.',
  '2. Dallas "blew a 21-point lead" (breakdown): scoreboard rows ending in a red event tag -> a stamp on the lead -> "4TH & 1 · DROPBACK" play card with a red stamp -> a number line with the lead as a red dot -> a 47% -> 57% compare -> chapters "1 · THE RUN / 2 · THE THROW / 3 · THE CHOICE" -> results list with a stamp.',
  '3. Kittle "shouldn\'t be this good again" (outlier): quote bar -> a dot grid of every comparable player (returned / didn\'t) -> "the worse your odds" line chart with a stamp -> photo card with a red tag and rank tiles -> bars with a stamp -> W/L strip -> the outlier dot with his avatar and the closing stamp.',
  '4. Rodgers "who should call" (casefile): taped quote and cut-out player -> MVP trading cards with a stamp -> chalkboard countdown 3·2·1 -> tally marks, a Polaroid with a sticky tag -> a dashed-arrow flow chart -> checklist close.',
  '5. Chiefs "shortest throw in football" (casefile): ranked bar list with team chips -> cut-out player -> X/O play diagram with a route arrow -> calendar page with a stamp -> a 32-team dot field -> Polaroids.',
  '6. Ravens "the perfect cover" (hotseat): press-conference windows of three people -> red stamps on the two damning facts -> a timeline of empty boxes filling in -> a record card -> the fans\' vote: the harsh option (red) vs the patient one (blue) + a comment prompt.',
].join('\n');

function styleLines(ids = Object.keys(STYLE_GUIDE)) {
  return ids.filter(id => STYLE_GUIDE[id]).map(id => `- ${id}: ${STYLE_GUIDE[id]}`).join('\n');
}
// type -> "when" plus (optional) the exact JSON shape.
function moduleLines(spec = {}) {
  return Object.keys(MODULE_GUIDE).map(type => `- ${type}: ${MODULE_GUIDE[type]}.${spec[type] ? ` Shape: ${spec[type]}` : ''}`).join('\n');
}
// The house lessons block (learned from what editors kept and changed).
function lessonsBlock(lessons, { n = 8, chars = 200 } = {}) {
  const items = (Array.isArray(lessons) ? lessons : []).slice(0, n)
    .map(l => String((l && (l.lesson || l.text)) || (typeof l === 'string' ? l : '')).replace(/\s+/g, ' ').trim().slice(0, chars)).filter(Boolean);
  return items.length ? ['HOUSE LESSONS (learned from what ES editors kept, swapped and changed in past reels; follow them unless the script makes one wrong):', ...items.map(l => `- ${l}`)].join('\n') : '';
}
// FrameUp-wide context (AI-CORE lane). Until it lands, the Reels blocks above
// stand alone; afterwards its text is prepended here.
function frameupContext() {
  try {
    const core = require('./_frameup-context.js');
    const text = typeof core.forFeature === 'function' ? core.forFeature('reels') : (typeof core.text === 'function' ? core.text() : '');
    return String(text || '').trim();
  } catch { return ''; }
}
// The full Reels Studio context, for a system prompt (stable text: it is
// cached by the Gateway; never put per-request values in it).
function reelsContext({ spec = null, styles = true, modules = true, sourcing = true, references = true } = {}) {
  return [
    frameupContext(),
    PRODUCT,
    SCRIPT_RULE,
    FRAME_MODEL,
    US_FLOW,
    styles ? `RECIPES (internal vocabularies, not user choices: nobody picks one; a treatment draws from and blends them as the script needs):\n${styleLines()}` : '',
    modules ? `MODULES (what each one is for${spec ? ', and its exact JSON fields' : ''}):\n${moduleLines(spec || {})}` : '',
    MOTION_BRAND,
    sourcing ? SOURCING : '',
    references ? REFERENCE_REELS : '',
  ].filter(Boolean).join('\n\n');
}

module.exports = { PRODUCT, SCRIPT_RULE, FRAME_MODEL, US_FLOW, STYLE_GUIDE, MODULE_GUIDE, MOTION_BRAND, SOURCING, REFERENCE_REELS, styleLines, moduleLines, lessonsBlock, frameupContext, reelsContext };

// ─── Structured output: ask, validate strictly, repair once ─────────────
// The Gateway's Claude route returns text; the JSON is read from it and
// checked by the caller's own validator. check(parsed) -> { value, problems }
// (problems: short model-facing sentences; [] = clean). On problems, one
// repair turn shows the model its reply and the problems and asks for the
// whole JSON again; the better of the two answers wins (fewer problems).
function extractJson(text) {
  const raw = String(text || '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  const start = raw.indexOf('{');
  if (start < 0) return null;
  for (let end = raw.length; end > start; end -= 1) {
    if (raw[end - 1] !== '}') continue;
    try { return JSON.parse(raw.slice(start, end)); } catch { /* keep shrinking */ }
  }
  return null;
}
function repairNote(problems) {
  return [
    'Your JSON has these problems (found by the validator; anything left wrong is dropped or replaced by code):',
    ...problems.slice(0, 14).map(p => `- ${p}`),
    'Return the COMPLETE corrected JSON only (same schema, every field, not a diff). Keep everything that was right. Do not change the script.',
  ].join('\n');
}
async function askJson({ api, tier, system, user, effort = 'medium', maxTokens = 8000, timeoutMs = 60000, track = null, check, repair = true, canRepair = () => true, cacheSystem = true }) {
  let cost = 0;
  let calls = 0;
  const fallbacks = [];
  // Every model attempt, in order (debug): { call: 1 | 2 (repair), model, ms, outcome: ok | skipped | <error> }.
  const attempts = [];
  const note = (call, list, outcome) => (Array.isArray(list) ? list : []).forEach(f => attempts.push({ call, model: String((f && f.model) || f || ''), ...(f && Number.isFinite(f.ms) ? { ms: f.ms } : {}), outcome: outcome || String((f && f.error) || 'error').slice(0, 80) }));
  const send = async (messages, task) => {
    calls += 1;
    const call = calls;
    let reply;
    try {
      reply = await api.aiText({ tier, system, cacheSystem, json: true, effort, maxTokens, timeoutMs, messages, track: track ? { ...track, ...(task ? { task } : {}) } : undefined });
    } catch (error) {
      note(call, error && error.skipped, 'skipped');
      note(call, error && error.attempts);
      try { if (error && typeof error === 'object') error.askAttempts = attempts.slice(); } catch { /* frozen */ }
      throw error;
    }
    cost += Number(reply.cost) || 0;
    if (Array.isArray(reply.fallbacks)) fallbacks.push(...reply.fallbacks); // models that failed before this one (debug)
    if (Array.isArray(reply.skipped)) reply.skipped.forEach(model => fallbacks.push({ model, error: 'skipped: not enough time' }));
    note(call, reply.skipped, 'skipped');
    note(call, reply.fallbacks);
    attempts.push({ call, model: reply.model || '', ...(Number.isFinite(reply.ms) ? { ms: reply.ms } : Number.isFinite(reply.durationMs) ? { ms: reply.durationMs } : {}), outcome: 'ok' });
    return reply;
  };
  const read = reply => {
    const parsed = extractJson(reply.text);
    const out = parsed ? (check(parsed) || {}) : { value: null, problems: ['The reply was not valid JSON. Return one JSON object only, no prose, no code fences.'] };
    return { parsed, value: out.value === undefined ? null : out.value, problems: Array.isArray(out.problems) ? out.problems : [], model: reply.model || '', text: reply.text };
  };
  const first = read(await send([{ role: 'user', content: user }]));
  let best = first;
  let repaired = false;
  let repairError = null;
  if (first.problems.length && repair && canRepair()) {
    try {
      const again = read(await send([
        { role: 'user', content: user },
        { role: 'assistant', content: String(first.text || '').trim().slice(0, 60000) || '{}' },
        { role: 'user', content: repairNote(first.problems) },
      ], 'repair'));
      repaired = true;
      if ((again.value && !best.value) || (again.value && again.problems.length < best.problems.length)) best = again;
    } catch (error) { repairError = error; }
  }
  return { value: best.value, parsed: best.parsed, problems: best.problems, model: best.model, cost, calls, repaired, repairUsed: best !== first, repairError, fallbacks, attempts };
}

module.exports.extractJson = extractJson;
module.exports.repairNote = repairNote;
module.exports.askJson = askJson;
