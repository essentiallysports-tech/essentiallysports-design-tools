'use strict';
// Reels Studio v4 director: the ES "breakdown" reels (reels4-contract.md).
//
// ═══ API CONTRACT: the AI decides the treatment (2026-11-30, REELS-AUTO) ═══
// Owner: "Let's not have styles. Instead let's have intelligence." There is
// no style picker and no Full / Short toggle. The person writes the script
// (read WORD FOR WORD, never rewritten), optionally adds sources and a voice,
// and clicks Make. The director reads the script and decides everything.
//
// REQUEST  POST /api/reel-maker { mode: 'plan', v: 4, script, topic?, links?,
//          trend?, sport?, factCheck?, speakSources?, tier?, steer?,
//          variant?: n,          // 0 first; n > 0 = "Try a different treatment"
//          avoid?: treatment,    // optional: the treatment on screen now
//          esStyle?, length? }   // OLD clients only: esStyle is a hint (a
//                                // tie-breaker), length is ignored
// RESPONSE { ok, v: 4, plan, treatment (= plan.treatment), esStyle, length:
//          'auto', variant, source: 'director'|'director-repaired'|'code',
//          reason, notice, issues, scriptNotes, pacing, sources, lint, cost, ... }
// plan.treatment = {
//   summary:  one plain sentence ("A comeback story told as a timeline with
//             one big payoff stat"), for "What the AI planned and why"
//   why:      1-2 short reasons tied to the script's words
//   skin:     'clean' | 'scrapbook' (also plan.skin; the engine draws it)
//   modules:  the module types the reel uses, in order (scoreboard, bars,
//             numberLine, dotGrid, scatter, wl, rankList, statTiles, reveal,
//             compare, tally, calendar, timeline, playDiagram, flow, checklist,
//             quote, lineChart)
//   elements: everything else on screen (clip, pressWindow, photo, nameCards,
//             cutout, stamp, tag, countdown, progress, yourCall)
//   pace:     'fast' | 'steady' | 'calm'
//   lengthSec: the script's own length at 160 wpm (no target length)
//   recipe:   the closest internal recipe (breakdown | casefile | outlier |
//             hotseat); the plan may blend all four
//   marker:   'numbered' | 'countdown' | 'progress' (chapter markers)
//   variant:  n, as asked;  source: 'director' | 'code'
// }
// plan.esStyle = treatment.recipe (back-compat: sourcing, lessons and old
// pages read it); plan.length = 'auto'; plan.pacing.auto = true.
// Saved reels without a treatment open as before (their esStyle maps through
// v4StyleOf / ReelThemes.styleOf); revising one keeps its old style, revising
// a treated reel keeps its treatment unless the note asks otherwise.
// A client must not overwrite plan.skin / plan.esStyle from a style picker
// for a plan that has a treatment.
// ═════════════════════════════════════════════════════════════════════════
//
// Owner decision: the person writes the script (the voiceover) and the AI
// never writes or rewrites it. The script is cut into numbered segments by
// code; the model only says where each beat STARTS (a segment index) and
// what the beat SHOWS. Every beat's vo is then rebuilt by code from the
// script's own segments, so the voiceover is the script, word for word, by
// construction (asserted in scripts/test-reel-director-v4.mjs).
//
//   segmentScript   code: sentences, long ones cut at a clause; join(' ') === script
//   scriptToV4      code only ($0): the script as v4 chapters (AI off, free mode, fallback)
//   runDirectorV4   Opus 5.5 (REEL_MODEL_TIER) with the full Reels Studio
//                   context; validated strictly, one repair turn on problems.
//                   Writes chapters, headlines, media kind + subject, modules
//                   (numbers from the script + sources only), stamps, tags,
//                   the yourCall close. Never throws; falls back to scriptToV4.
//   validateV4      never trusts the model: starts repaired, modules shaped and
//                   number-checked, quotes verbatim, motion rule, ≥1 clip asked.
//   critiqueV4      code checks + one Opus call: scores, safe auto-fixes on
//                   visuals / structure / on-screen text only (incl. a better
//                   module, number-checked); script edits are optional notes.
//                   Never touches vo.
//   reviseV4        "punchier headlines" etc.: the director again with a note and
//                   the full current plan; vo unchanged. A one-scene note changes
//                   that scene only (mergeBeatScope).
//   draftScript     the small "Need a script?" helper (one Opus call, optional).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const F = require('../../reel-formats.js');
const CLIPS = require('../../reel-clips.js');
const RULES = require('../../frameup-rules.js');
// Required when called, so tests can swap modules (and no load-time cycle).
const gateway = () => require('./_ai-gateway.js');
const D = () => require('./_reel-director.js');
const SPORT = () => require('./_reel-sport.js');
// The v3 engine's whole-phrase logic (phraseFor, DANGLE): headlines are
// complete phrases that never end on a word that leads into the next.
const ES = () => require('../../reel-es.js');
// Reels Studio knowledge shared by every Reels AI call, and askJson (ask,
// validate strictly, repair once).
const CTX = require('./_reel-ai-context.js');

// ─── Models: the one place this file picks them ──────────────────────────
// Owner (2026-11-29): the best models, cost is not the constraint, it must
// work. Gateway tier 'top' = anthropic/claude-opus-5.5 (AI_TOP_MODEL).
// AI-CORE's tier table (aiCall) replaces these tier names with a tiny diff.
// Opus 5.5 always thinks (adaptive): thinking tokens count against
// maxTokens, so the caps leave room for it. reel-maker's maxDuration is 300 s.
const REEL_MODEL_TIER = 'top'; // director, revise, critic, script draft
// Hotfix 2026-12-01 (live: director on Sonnet / timing out): the Gateway
// skips a model whose expected time (first token + maxTokens x 0.4 / tps)
// does not fit the window minus the fallback's reserve. At 16000 tokens Opus
// "needs" ~119 s of a 120 s window, so it was ALWAYS skipped and Sonnet ran
// the whole plan (or ran out the clock: 'error'). The output budget is now
// sized to the script (directorCall) and the window is 150 s, so Opus fits
// (~40-68 s expected of a ~100-120 s slice) with Sonnet still behind it.
// Hotfix 2 (live 49a06fc: Opus ran but did not finish a 7-beat plan in its
// ~112 s slice, and Sonnet's 37 s slice also timed out). The input is small
// (~6.7k system + ~1.5k request tokens), so the time is the model's own
// thinking: Opus 5.5 always thinks (adaptive; it cannot be turned off) and
// effort 'medium' spends it freely. Now: effort 'low' (far less thinking; the
// validator + one repair turn keep the plan honest), Opus's slice capped at
// 75 s (route latencyMs) and a 135 s window, so Sonnet always gets ~60 s in
// the same call. The code plan is the last resort only.
const DIRECTOR_CALL = { effort: 'low', maxTokens: 9000, minTokens: 5000, perSegment: 300, timeoutMs: 135000 };
function directorCall(segCount) {
  const maxTokens = Math.max(DIRECTOR_CALL.minTokens, Math.min(DIRECTOR_CALL.maxTokens, 3000 + Math.max(0, Number(segCount) || 0) * DIRECTOR_CALL.perSegment));
  return { effort: DIRECTOR_CALL.effort, maxTokens, timeoutMs: DIRECTOR_CALL.timeoutMs };
}
// Per-model attempts for the reply's debug: model, ms, outcome as a safe code.
function debugAttempts(list) {
  return (Array.isArray(list) ? list : []).slice(0, 8).map(a => ({ call: a.call || 1, model: String(a.model || '').replace(/^anthropic\//, '').slice(0, 40), ...(Number.isFinite(a.ms) ? { ms: Math.round(a.ms) } : {}), outcome: a.outcome === 'ok' || a.outcome === 'skipped' ? a.outcome : errorCode({ message: a.outcome }) }));
}
// A safe, short code for why the director call failed (shown in the reply's
// debug; never the raw message, which may echo prompt text).
function errorCode(error) {
  if (!error) return '';
  const m = String((error && error.message) || error);
  const status = Number(error && error.status) || 0;
  if (error.code === 'timeout' || error.name === 'TimeoutError' || error.name === 'AbortError' || /aborted|timed? ?out|ran out of time/i.test(m)) return 'timeout';
  if (/cut off/i.test(m)) return 'cutoff';
  if (/declined/i.test(m)) return 'refusal';
  if (/empty reply/i.test(m)) return 'empty';
  if (error.code === 'feature-off') return 'feature-off';
  if (error.code === 'free-mode') return 'free-mode';
  if (status) return `http-${status}`;
  if (/fetch failed|ECONN|ENOTFOUND|network/i.test(m)) return 'network';
  if (/validate:/i.test(m)) return 'validate';
  return 'other';
}
// Same skip (hotfix 2026-12-01): at 10000 / 75 s and 8000 / 60 s Opus never fit
// its window, so the critic and the script helper always ran on Sonnet. Their
// replies are small (scores + <= 8 fixes; a ~100-word script): sized to fit.
// The critic's two calls (first + repair) stay under the page's 150 s wait.
const CRITIC_CALL = { effort: 'medium', maxTokens: 4000, timeoutMs: 70000 };
const DRAFT_CALL = { effort: 'medium', maxTokens: 3000, timeoutMs: 60000 };
const DIRECTOR_BUDGET_MS = 250000; // one plan request: the call + one repair, under maxDuration 300 s

// ─── Styles, lengths, pacing ─────────────────────────────────────────────
const V4_STYLES = {
  breakdown: { label: 'Breakdown', skin: 'clean', marker: 'numbered', brief: 'Hook contradiction, then 2-4 chapters that each prove one part, a payoff stat, then the fans\' call. Clips carry the story; each chapter has a data module that builds (scoreboard, numberLine, compare, reveal, bars).', prefer: ['scoreboard', 'numberLine', 'compare', 'reveal', 'bars', 'statTiles', 'wl'] },
  casefile: { label: 'Case File', skin: 'scrapbook', marker: 'countdown', brief: 'An argument with evidence on a scrapbook: a 3·2·1 countdown of reasons, cut-out players, taped quotes, rank lists, tallies, calendars, play diagrams; the last chapter closes on a checklist.', prefer: ['rankList', 'checklist', 'tally', 'calendar', 'playDiagram', 'quote', 'flow', 'statTiles'] },
  outlier: { label: 'The Outlier', skin: 'clean', marker: 'numbered', brief: 'One player or team against the data: a dotGrid or scatter that shows the field and the one dot that should not exist, line charts and rank lists that prove it, a "SHOULDN\'T EXIST" style stamp.', prefer: ['dotGrid', 'scatter', 'lineChart', 'rankList', 'bars', 'statTiles'] },
  hotseat: { label: 'Hot Seat', skin: 'clean', marker: 'progress', brief: 'A person under pressure: press-conference windows (media kind presser), a timeline of empty boxes filling in, the record that is on the line, red stamps, and a fan vote close.', prefer: ['timeline', 'compare', 'statTiles', 'quote', 'wl', 'scoreboard'] },
};
const V4_IDS = Object.keys(V4_STYLES);
// The chapter markers a treatment can use (numbered "1 · THE RUN", a 3·2·1
// countdown of reasons, progress chips) and its pace words.
const MARKER_KINDS = ['numbered', 'countdown', 'progress'];
const PACES = ['fast', 'steady', 'calm'];
// 'clay' (2026-12-01, CLAY lane): the 3D clay world; REELS_CLAY=off pauses it (the director never picks it).
const CLAY_ON = String(process.env.REELS_CLAY || '').trim().toLowerCase() !== 'off';
const SKINS = CLAY_ON ? ['clean', 'scrapbook', 'clay'] : ['clean', 'scrapbook'];
// Old styles open in the closest new one (contract legacy map).
function v4StyleOf(id = '', plan = null) {
  const s = String(id || '').trim().toLowerCase();
  if (V4_IDS.includes(s)) return s;
  if (s === 'receipts' || s === 'statcard') {
    const types = JSON.stringify(plan || {});
    return /"type":"(?:dotGrid|scatter|dots)"/.test(types) ? 'outlier' : 'breakdown';
  }
  return 'breakdown';
}
// Full ~90 s, Short ~40 s, at the ES house voice's pace.
const WPM = 160;
const LENGTHS = {
  full: { id: 'full', label: 'Full', sec: 90, range: [80, 100], chapters: [3, 4], beatsPerChapter: [2, 4] },
  short: { id: 'short', label: 'Short', sec: 40, range: [30, 45], chapters: [2, 3], beatsPerChapter: [1, 3] },
};
// Auto length (2026-11-30 owner: no Full / Short toggle): the reel is as long
// as the script reads at the house pace; the chapter count follows from it.
// Only a script outside 15-110 s is flagged (too thin / longer than a reel).
function autoLength(text = '') {
  const n = words(plain(normScript(text))).length;
  const sec = Math.round((n / WPM) * 60);
  return {
    id: 'auto', label: 'Auto', sec, range: [15, 110],
    chapters: sec <= 30 ? [1, 2] : sec <= 55 ? [2, 3] : [3, 4],
    beatsPerChapter: sec <= 55 ? [1, 3] : [2, 4],
  };
}
const lengthOf = (id, text = '') => (id === 'auto' ? autoLength(text) : LENGTHS[id] || LENGTHS.full);
const MAX_SCRIPT_CHARS = 3600; // ~600 words, far past a 100 s reel
const MAX_SEGMENTS = 48;

// ─── Text helpers ────────────────────────────────────────────────────────
const str = (v, n) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/https?:\/\/\S+/gi, '').replace(/\p{Extended_Pictographic}/gu, '').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim().slice(0, n);
const up = (v, n) => str(v, n).toUpperCase();
const squash = text => ` ${String(text || '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9]+/g, ' ').trim()} `;
const words = text => String(text || '').trim().split(/\s+/).filter(Boolean);
const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
const normScript = s => String(s == null ? '' : s).replace(/\r/g, '').replace(/\s+/g, ' ').trim();
const plain = s => String(s || '').replace(/\*/g, '');

// Spelled numbers a script writes for the voice ("twenty-one point lead")
// count as sources for the digits on screen.
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function spelledNumbers(text) {
  const out = new Set();
  const t = String(text || '').toLowerCase().replace(/[^a-z\s-]/g, ' ');
  const re = /\b(?:(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-](one|two|three|four|five|six|seven|eight|nine))?|(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen))(?:\s+(hundred))?\b/g;
  let m;
  while ((m = re.exec(t))) {
    let n = m[1] ? TENS.indexOf(m[1]) * 10 + (m[2] ? ONES.indexOf(m[2]) : 0) : ONES.indexOf(m[3]);
    if (m[4]) n *= 100;
    out.add(String(n));
  }
  return out;
}
function sourceNumbers(corpus) {
  const set = F.numberSet(corpus);
  spelledNumbers(corpus).forEach(n => set.add(n));
  return set;
}
const unsourced = (fields, set, allowed = new Set()) => {
  const out = [];
  fields.filter(v => v != null && v !== '').forEach(f => F.numbersIn(String(f)).forEach(n => { if (!set.has(n) && !allowed.has(n) && !out.includes(n)) out.push(n); }));
  return out;
};

// ─── Credits: "Source: …", "Via …", URLs are not spoken and never a chapter ─
const CREDIT_START = /^(?:sources?|via|credits?|data|stats?|photos?|h\/t|hat tip)\s*[:\-–—]\s*/i;
const URL_RE = /\(?\bhttps?:\/\/[^\s)]+\)?|\bwww\.[^\s)]+/gi;
// script -> { spoken, credits: ['Pro Football Reference'], links: [url] }.
// A credit runs from "Source(s):", "Credit(s):", "Data:", "Via:" (at a line or
// sentence start) to the end of its line; a bare "Via X" (<= 6 words) only at the end.
function splitCredits(script) {
  const links = [];
  const credits = [];
  // Metadata lines ("Sport: Golf", "Tags: …") are neither spoken nor credits.
  const kept = String(script == null ? '' : script).replace(/\r/g, '').split('\n').filter(line => !/^\s*(?:sport|league|team|tags?|topic|format|style|length)\s*:/i.test(line)).map(line => {
    let text = line.replace(URL_RE, m => { links.push(m.replace(/^\(|\)$/g, '')); return ' '; });
    const at = text.search(/(?:^|(?<=[.!?]["”’)]*)\s+)(?:(?:sources?|credits?|data|stats?|photos?)\s*:|via\s*[:\-–—])\s*\S/i);
    if (at >= 0) { credits.push(text.slice(at).trim().replace(CREDIT_START, '').replace(/[.\s]+$/, '')); text = text.slice(0, at); }
    const bareVia = text.match(/(?:^|(?<=[.!?]["”’)]*)\s+)[Vv]ia\s+([A-Z@][^.!?,]{1,60})[.]?\s*$/);
    if (bareVia && words(bareVia[1]).length <= 6) { credits.push(bareVia[1].trim()); text = text.slice(0, bareVia.index); }
    return text;
  });
  return { spoken: normScript(kept.join('\n')), credits: credits.filter(Boolean).map(c => str(c, 80)), links: [...new Set(links)].slice(0, 6) };
}
const isCreditText = t => CREDIT_START.test(String(t || '').trim());
const sourceLineOf = credits => (credits.length ? up(`SOURCE: ${credits.join(' · ')}`, 90) : '');

// ─── Script → segments (code) ────────────────────────────────────────────
function splitLong(sentence, max = 24) {
  const w = words(sentence);
  if (w.length <= max) return [sentence];
  const mid = w.length / 2;
  let best = -1;
  w.forEach((x, i) => { if (i > 2 && i < w.length - 3 && /[,;:—–]$/.test(x) && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i; });
  if (best < 0) best = Math.floor(mid) - 1;
  return [w.slice(0, best + 1).join(' '), ...splitLong(w.slice(best + 1).join(' '), max)];
}
// Segments joined with single spaces equal the normalised script exactly.
// mergeTiny: very short pieces ride with the next one (the AI path's
// segments); the code path keeps one scene per sentence (mergeTiny false).
function segmentScript(script, { mergeTiny = true } = {}) {
  const text = normScript(script);
  if (!text) return [];
  const sentences = text.split(/(?<=[.!?…]["”’)*]*)\s+(?=["“(*]?[A-Z0-9$])/).map(s => s.trim()).filter(Boolean);
  // A claim then its proof ("…has no twin: 45 touchdowns, …") splits at the
  // colon, so the claim and the proof can be separate beats.
  const atColon = s0 => { const m = s0.match(/^(.{12,}?[^\d\s]):\s+(.+)$/); return m && words(m[1]).length >= 4 && words(m[2]).length >= 4 ? [`${m[1]}:`, m[2]] : [s0]; };
  let segs = sentences.flatMap(atColon).flatMap(s => splitLong(s));
  // Very short pieces ride with the next one ("Wait." + the sentence).
  const merged = [];
  segs.forEach(s => {
    const last = merged[merged.length - 1];
    if (mergeTiny && last != null && words(last).length < 3) merged[merged.length - 1] = `${last} ${s}`;
    else merged.push(s);
  });
  segs = merged;
  // A spoken credit ("Source: …") never stands alone: it rides with the line before.
  for (let i = segs.length - 1; i > 0; i -= 1) if (isCreditText(segs[i])) segs.splice(i - 1, 2, `${segs[i - 1]} ${segs[i]}`);
  // Too many: neighbours merge (shortest pair first) until under the cap.
  while (segs.length > MAX_SEGMENTS) {
    let at = 0;
    let bestLen = Infinity;
    for (let i = 0; i < segs.length - 1; i += 1) { const n = words(segs[i]).length + words(segs[i + 1]).length; if (n < bestLen) { bestLen = n; at = i; } }
    segs.splice(at, 2, `${segs[at]} ${segs[at + 1]}`);
  }
  return segs;
}
const scriptWords = script => words(plain(normScript(script))).length;
function pacingOf(script, length = 'full') {
  const L = lengthOf(length, script);
  const n = scriptWords(script);
  const estSec = Math.round((n / WPM) * 60);
  const lo = Math.round((L.range[0] / 60) * WPM);
  const hi = Math.round((L.range[1] / 60) * WPM);
  const fit = estSec < L.range[0] ? 'short' : estSec > L.range[1] ? 'long' : 'ok';
  return { words: n, estSec, targetSec: L.sec, range: L.range, wordsRange: [lo, hi], wpm: WPM, fit, ...(L.id === 'auto' ? { auto: true } : {}) };
}

// ─── Modules (ENGINE draws; numbers must be sourced) ─────────────────────
const TONES = ['blue', 'red', 'ink', 'grey'];
const tone = (v, d = 'blue', allowed = TONES) => (allowed.includes(v) ? v : d);
const numOf = v => { const n = Number(String(v == null ? '' : v).replace(/[,\s%$+]/g, '')); return Number.isFinite(n) ? n : NaN; };
const disp = (v, n = 10) => str(v, n);
const unit = v => Math.max(0, Math.min(1, Number(v) || 0));
const pt = p => (Array.isArray(p) && p.length >= 2 && p.every(x => Number.isFinite(Number(x))) ? [unit(p[0]), unit(p[1])] : null);

const MODULE_SPEC = {
  scoreboard: '{"type":"scoreboard","rows":[{"team":"Cowboys","value":"21"},{"team":"Eagles","value":"0"}],"tag":"59-YD FG · 0:02 LEFT"} 2-4 rows',
  bars: '{"type":"bars","title":"PASS RATE","rows":[{"label":"VS ARI","value":44,"tone":"blue"},{"label":"VS GB","value":47}],"unit":"%"} 2-5 rows',
  numberLine: '{"type":"numberLine","min":-10,"max":10,"marks":[{"label":"DALLAS","value":10,"tone":"red"}],"caption":"LEAD WHEN IT FLIPPED"}',
  dotGrid: '{"type":"dotGrid","total":67,"groups":[{"n":26,"tone":"blue","label":"BACK TO 90%"},{"n":26,"tone":"ink","label":"RETURNED"}],"avatar":"George Kittle"} total <= 1200',
  scatter: '{"type":"scatter","points":200,"highlight":{"label":"RAMS","x":0.9,"y":0.88,"value":"35 RUNS"},"axes":{"x":"RUN RATE","y":"SUCCESS"}} the highlighted subject IS the outlier: put it in a corner (x and y near 0.1 or 0.9), never on the field\'s trend; the field\'s dots are drawn as illustrative; value = the subject\'s own figure from the script (optional)',
  wl: '{"type":"wl","items":"WWLWWWWWWL","title":"49ERS · 9-1"} W/L/T, up to 20',
  rankList: '{"type":"rankList","title":"SHORTEST THROWS","rows":[{"rank":1,"label":"CHIEFS","value":"5.1 YDS","chip":"KC"}]} up to 5 rows',
  statTiles: '{"type":"statTiles","tiles":[{"value":"82-38","label":"SINCE 2019","tone":"blue"}]} 1-3 tiles',
  reveal: '{"type":"reveal","from":"?","to":"35","label":"2ND-HALF RUNS"}',
  compare: '{"type":"compare","from":{"value":"47%","label":"BEFORE"},"to":{"value":"57%","label":"AFTER"}}',
  tally: '{"type":"tally","n":4,"label":"TD PASSES"} n 1-40',
  calendar: '{"type":"calendar","month":"NOVEMBER","year":"1960","stamp":"LAST TIME"}',
  timeline: '{"type":"timeline","slots":[{"label":"2019","filled":true},{"label":"2020","filled":false}]} up to 12 slots',
  playDiagram: '{"type":"playDiagram","offense":[[0.5,0.6]],"defense":[[0.5,0.4]],"route":[[0.5,0.6],[0.7,0.3]],"label":"4TH & 1 · DROPBACK"} coordinates 0-1',
  flow: '{"type":"flow","nodes":[{"id":"a","text":"WAIVED","tone":"red"},{"id":"b","text":"CLAIMED","tone":"blue"}],"edges":[["a","b"]]} up to 6 nodes',
  checklist: '{"type":"checklist","rows":[{"rank":3,"text":"ACCURACY","checked":true}]} up to 5 rows',
  quote: '{"type":"quote","text":"exact words from SOURCES","who":"ANDY REID"}',
  lineChart: '{"type":"lineChart","points":[[1,90],[2,70],[3,40]],"label":"THE WORSE YOUR ODDS","stamp":"WORSE ODDS"} up to 12 points',
};
const MODULE_TYPES = Object.keys(MODULE_SPEC);

// The scatter's subject IS the outlier (2026-11-30 live QA: the subject sat on
// a positive trend while the script said "one dot on its own, in the
// corner"): it sits in a corner, off the field's trend. With real points the
// trend is their fit line; with a dot count the engine draws the field as a
// low band away from the subject, so any corner but bottom-left is clear.
const CORNERS = [{ x: 0.9, y: 0.88 }, { x: 0.9, y: 0.12 }, { x: 0.1, y: 0.88 }, { x: 0.1, y: 0.12 }];
function outlierSpot(h, points = null) {
  const given = h && h.x != null && h.y != null && h.x !== '' && h.y !== '' && Number.isFinite(Number(h.x)) && Number.isFinite(Number(h.y));
  const x = given ? unit(h.x) : NaN; const y = given ? unit(h.y) : NaN;
  const inCorner = given && (x >= 0.8 || x <= 0.2) && (y >= 0.8 || y <= 0.2);
  const dist = c => (given ? Math.hypot(c.x - x, c.y - y) : 0);
  if (Array.isArray(points) && points.length >= 3) {
    const n = points.length;
    const mx = points.reduce((a, p) => a + p.x, 0) / n; const my = points.reduce((a, p) => a + p.y, 0) / n;
    const vx = points.reduce((a, p) => a + (p.x - mx) ** 2, 0);
    const b = vx > 1e-9 ? points.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / vx : 0;
    const res = (px, py) => Math.abs(py - (my + b * (px - mx)));
    if (inCorner && res(x, y) >= 0.25) return { x, y };
    const best = CORNERS.slice().sort((p, q) => res(q.x, q.y) - res(p.x, p.y) || dist(p) - dist(q))[0];
    return { ...best };
  }
  if (inCorner && !(x <= 0.2 && y <= 0.2)) return { x, y };
  return { ...(given ? CORNERS.slice(0, 3).sort((p, q) => dist(p) - dist(q))[0] : CORNERS[0]) };
}
// Shape a module to exactly its fields. Returns null when it has no data.
function shapeModule(raw) {
  const m = raw && typeof raw === 'object' ? raw : {};
  const type = MODULE_TYPES.includes(m.type) ? m.type : '';
  if (!type) return null;
  if (type === 'scoreboard') {
    const rows = list(m.rows, 4).map(x => ({ team: up(x && x.team, 24), value: disp(x && x.value, 8), ...(x && x.logo && /^https:\/\//.test(String(x.logo)) ? { logo: String(x.logo).slice(0, 300) } : {}) })).filter(x => x.team && /\d/.test(x.value));
    return rows.length >= 2 ? { type, rows, ...(up(m.tag, 28) ? { tag: up(m.tag, 28) } : {}) } : null;
  }
  if (type === 'bars') {
    const rows = list(m.rows, 5).map(x => ({ label: up(x && x.label, 18), value: numOf(x && x.value), tone: tone(x && x.tone, 'blue') })).filter(x => x.label && Number.isFinite(x.value));
    if (rows.length < 2) return null;
    const out = { type, rows };
    if (up(m.title, 28)) out.title = up(m.title, 28);
    if (str(m.unit, 6)) out.unit = str(m.unit, 6);
    if (Number.isFinite(numOf(m.max)) && numOf(m.max) >= Math.max(...rows.map(r => r.value))) out.max = numOf(m.max);
    return out;
  }
  if (type === 'numberLine') {
    const min = numOf(m.min); const max = numOf(m.max);
    if (!(Number.isFinite(min) && Number.isFinite(max) && min < max)) return null;
    const marks = list(m.marks, 4).map(x => ({ label: up(x && x.label, 16), value: numOf(x && x.value), tone: tone(x && x.tone, 'blue') })).filter(x => x.label && Number.isFinite(x.value) && x.value >= min && x.value <= max);
    return marks.length ? { type, min, max, marks, ...(up(m.caption, 32) ? { caption: up(m.caption, 32) } : {}) } : null;
  }
  if (type === 'dotGrid') {
    const total = Math.round(numOf(m.total));
    if (!(total >= 2 && total <= 1200)) return null;
    let left = total;
    const groups = list(m.groups, 3).map((g, i) => {
      const n = Math.round(numOf(g && g.n));
      if (!(n >= 0) || n > left) return null;
      left -= n;
      return { n, tone: tone(g && g.tone, ['blue', 'ink', 'grey'][i], ['blue', 'ink', 'grey', 'red']), label: up(g && g.label, 20) };
    }).filter(Boolean);
    return groups.length ? { type, total, groups, ...(str(m.avatar, 60) ? { avatar: str(m.avatar, 60) } : {}) } : null;
  }
  if (type === 'scatter') {
    const h = m.highlight && typeof m.highlight === 'object' ? m.highlight : null;
    if (!h || !up(h.label, 16)) return null;
    const real = Array.isArray(m.points);
    const points = real ? m.points.slice(0, 300).map(p => (p && typeof p === 'object' && !Array.isArray(p) ? pt([p.x, p.y]) : pt(p))).filter(Boolean).map(([x, y]) => ({ x, y }))
      : Math.max(10, Math.min(1500, Math.round(numOf(m.points)) || 200));
    const spot = outlierSpot(h, real ? points : null);
    const value = up(h.value, 14);
    // Dot positions are illustrative unless the plan says they are real data.
    const illustrative = !(real && m.illustrative === false);
    return { type, points, highlight: { label: up(h.label, 16), x: spot.x, y: spot.y, ...(value ? { value } : {}) }, diagonal: m.diagonal === true, axes: { x: up(m.axes && m.axes.x, 18), y: up(m.axes && m.axes.y, 18) }, ...(illustrative ? { illustrative: true } : {}) };
  }
  if (type === 'wl') {
    const items = String(Array.isArray(m.items) ? m.items.join('') : m.items || '').toUpperCase().replace(/[^WLT]/g, '').slice(0, 20);
    return items ? { type, items, ...(up(m.title, 24) ? { title: up(m.title, 24) } : {}) } : null;
  }
  if (type === 'rankList') {
    const rows = list(m.rows, 5).map((x, i) => ({ rank: Math.max(1, Math.min(32, Math.round(numOf(x && x.rank)) || i + 1)), label: up(x && x.label, 20), value: disp(x && x.value, 12), ...(up(x && x.chip, 6) ? { chip: up(x.chip, 6) } : {}) })).filter(x => x.label);
    return rows.length >= 2 ? { type, title: up(m.title, 28), rows } : null;
  }
  if (type === 'statTiles') {
    const tiles = list(m.tiles, 3).map((t, i) => ({ value: disp(t && t.value, 8), label: up(t && t.label, 16), tone: tone(t && t.tone, i === 0 ? 'blue' : 'ink', ['blue', 'ink', 'red']) })).filter(t => /\d/.test(t.value));
    return tiles.length ? { type, tiles } : null;
  }
  if (type === 'reveal') {
    const to = disp(m.to, 10);
    return to ? { type, from: '?', to, label: up(m.label, 24) } : null;
  }
  if (type === 'compare') {
    const side = x => ({ value: disp(x && x.value, 10), label: up(x && x.label, 16) });
    const from = side(m.from); const to = side(m.to);
    return from.value && to.value ? { type, from, to } : null;
  }
  if (type === 'tally') { const n = Math.round(numOf(m.n)); return n >= 1 && n <= 40 ? { type, n, label: up(m.label, 24) } : null; }
  if (type === 'calendar') {
    const month = up(m.month, 10);
    const year = disp(m.year, 4); const day = disp(m.day, 2);
    return month && (/^\d{4}$/.test(year) || /^\d{1,2}$/.test(day)) ? { type, month, ...(/^\d{4}$/.test(year) ? { year } : { day }), ...(up(m.stamp, 18) ? { stamp: up(m.stamp, 18) } : {}) } : null;
  }
  if (type === 'timeline') {
    const slots = list(m.slots, 12).map(s => ({ label: up(s && s.label, 10), filled: Boolean(s && s.filled) })).filter(s => s.label);
    return slots.length >= 2 ? { type, slots } : null;
  }
  if (type === 'playDiagram') {
    const pts = (v, n) => list(v, n).map(pt).filter(Boolean);
    const offense = pts(m.offense, 11); const defense = pts(m.defense, 11); const route = pts(m.route, 8);
    return offense.length && route.length >= 2 ? { type, offense, defense, route, label: up(m.label, 28) } : null;
  }
  if (type === 'flow') {
    const nodes = list(m.nodes, 6).map((x, i) => ({ id: str(x && x.id, 8) || `n${i}`, text: up(x && x.text, 18), tone: tone(x && x.tone, 'ink', ['blue', 'red', 'ink']) })).filter(x => x.text);
    const ids = new Set(nodes.map(x => x.id));
    const edges = list(m.edges, 8).filter(e => Array.isArray(e) && ids.has(String(e[0])) && ids.has(String(e[1]))).map(e => [String(e[0]), String(e[1])]);
    return nodes.length >= 2 ? { type, nodes, edges } : null;
  }
  if (type === 'checklist') {
    const rows = list(m.rows, 5).map(x => ({ ...(x && x.rank != null && x.rank !== '' && Number.isFinite(numOf(x.rank)) ? { rank: Math.max(1, Math.min(9, Math.round(numOf(x.rank)))) } : {}), text: up(x && x.text, 24), checked: Boolean(x && x.checked) })).filter(x => x.text);
    return rows.length >= 2 ? { type, rows } : null;
  }
  if (type === 'quote') {
    const text = str(m.text, 140).replace(/^[“"]|[”"]$/g, '');
    return text ? { type, text, who: up(m.who, 28) } : null;
  }
  if (type === 'lineChart') {
    const points = list(m.points, 12).map(p => (Array.isArray(p) && p.length >= 2 && Number.isFinite(numOf(p[0])) && Number.isFinite(numOf(p[1])) ? [numOf(p[0]), numOf(p[1])] : null)).filter(Boolean);
    return points.length >= 2 ? { type, points, label: up(m.label, 28), ...(up(m.stamp, 18) ? { stamp: up(m.stamp, 18) } : {}) } : null;
  }
  return null;
}
// The fields of a module that state a claim (the number check walks these;
// coordinates, ranks, axis bounds and dot counts of a scatter are layout).
function moduleClaims(m) {
  if (!m) return [];
  const out = [];
  const t = m.type;
  if (t === 'scoreboard') { m.rows.forEach(r => out.push(r.team, r.value)); out.push(m.tag); }
  if (t === 'bars') { m.rows.forEach(r => out.push(r.label, String(r.value))); out.push(m.title); }
  if (t === 'numberLine') { m.marks.forEach(x => out.push(x.label, String(x.value))); out.push(m.caption); }
  if (t === 'dotGrid') { out.push(String(m.total)); m.groups.forEach(g => out.push(String(g.n), g.label)); }
  if (t === 'scatter') out.push(m.highlight.label, m.highlight.value, m.axes.x, m.axes.y);
  if (t === 'wl') out.push(m.title);
  if (t === 'rankList') { out.push(m.title); m.rows.forEach(r => out.push(r.label, r.value)); }
  if (t === 'statTiles') m.tiles.forEach(x => out.push(x.value, x.label));
  if (t === 'reveal') out.push(m.to, m.label);
  if (t === 'compare') out.push(m.from.value, m.from.label, m.to.value, m.to.label);
  if (t === 'tally') out.push(String(m.n), m.label);
  if (t === 'calendar') out.push(m.year, m.day, m.stamp);
  if (t === 'timeline') m.slots.forEach(s => out.push(s.label));
  if (t === 'playDiagram') out.push(m.label);
  if (t === 'flow') m.nodes.forEach(x => out.push(x.text));
  if (t === 'checklist') m.rows.forEach(x => out.push(x.text));
  if (t === 'quote') out.push(m.text, m.who);
  if (t === 'lineChart') { m.points.forEach(p => out.push(String(p[1]))); out.push(m.label, m.stamp); }
  return out.filter(v => v != null && v !== '');
}

// ─── Media, stamps, tags, headline, close ────────────────────────────────
const MEDIA_KINDS = ['clip', 'presser', 'photo', 'cards', 'cutout', 'none'];
function shapeMedia(raw, { read, team, vo }) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let kind = MEDIA_KINDS.includes(r.kind) ? r.kind : 'clip';
  const corpus = squash(read.corpus);
  const out = { kind };
  if (kind !== 'none') {
    out.subject = D().validSubject(r.subject, { text: plain(vo), vo: plain(vo) }, read, team);
    delete out.subject.key;
    if (up(r.label, 22)) out.label = up(r.label, 22);
  }
  if (kind === 'cards') {
    const cards = list(r.cards, 2).map(c => ({ name: str(c && c.name, 40), ...(up(c && c.tag, 14) ? { tag: up(c.tag, 14) } : {}), ...(up(c && c.sticker, 8) ? { sticker: up(c.sticker, 8) } : {}) })).filter(c => c.name && corpus.includes(squash(c.name)));
    if (cards.length) out.cards = cards; else { out.kind = 'photo'; }
  }
  return out;
}
const shapeStamp = raw => {
  const r = raw && typeof raw === 'object' ? raw : (typeof raw === 'string' ? { text: raw } : null);
  const text = r ? up(r.text, 24) : '';
  return text ? { text, tone: tone(r.tone, 'red', ['red', 'blue']), ...(['media', 'module'].includes(r.at) ? { at: r.at } : {}) } : null;
};
const shapeTag = raw => {
  const r = raw && typeof raw === 'object' ? raw : (typeof raw === 'string' ? { text: raw } : null);
  const text = r ? up(r.text, 28) : '';
  return text ? { text, tone: tone(r.tone, 'red', ['red', 'blue', 'ink']) } : null;
};
// One *marked* word per headline; with none, code marks a figure that is not
// a year, else the payoff word (the last key word). A headline never ends on
// a word that leads into the next ("…STILL HAS NO").
const YEAR = /^(?:19|20)\d\d$/;
const WEAK = new Set(['still', 'even', 'also', 'just', 'only', 'ever', 'never', 'again', 'more', 'most', 'much', 'many', 'every', 'there', 'here', 'they', 'them', 'some', 'same', 'does', 'did', 'done', 'gets', 'got', 'made', 'make', 'said', 'says']);
const bareLow = w => String(w || '').toLowerCase().replace(/^[^a-z0-9$#]+|[^a-z0-9%]+$/g, '');
const END_BAD = new Set(['he', 'she', 'it', 'they', 'we', 'i', 'you', 'whether', 'whose', 'not', 'no', 'also', 'still', 'just']);
const isDangle = w => ES().DANGLE.has(bareLow(plain(w))) || END_BAD.has(bareLow(plain(w)));
function trimDangleWords(list) {
  const out = list.slice();
  while (out.length > 1 && isDangle(out[out.length - 1])) out.pop();
  while (out.length > 1 && /^(?:and|but|so|then|or)$/.test(bareLow(plain(out[0])))) out.shift();
  return out;
}
function markIndex(w) {
  const fig = w.findIndex(x => /\d/.test(x) && !YEAR.test(bareLow(x)));
  if (fig >= 0) return fig;
  let best = -1;
  w.forEach((x, i) => { const b = bareLow(x); if (b.length >= 4 && !isDangle(x) && !WEAK.has(b) && !STOP.has(b)) best = i; });
  if (best >= 0) return best;
  return w.reduce((b, x, i) => (bareLow(x).length > bareLow(w[b]).length ? i : b), 0);
}
function shapeHeadline(raw, fallbackWords = '') {
  let text = up(raw, 60).replace(/\*{2,}/g, '*');
  if (isCreditText(plain(text))) text = '';
  if (!plain(text).trim()) text = up(fallbackWords, 60);
  if ((text.match(/\*/g) || []).length % 2) text = text.replace(/\*/g, '');
  text = trimDangleWords(words(text).map(x => x.replace(/[,;:]+$/, ''))).join(' ').replace(/[,;:.!?—–-]+$/, '');
  const marks = text.match(/\*[^*]+\*/g) || [];
  if (marks.length > 1) { let seen = false; text = text.replace(/\*([^*]+)\*/g, (all, inner) => { if (seen) return inner; seen = true; return all; }); }
  if (!marks.length) {
    const list = words(text);
    if (!list.length) return '';
    const at = markIndex(list);
    list[at] = `*${list[at].replace(/[.,!?:;]+$/, '')}*${(list[at].match(/[.,!?:;]+$/) || [''])[0]}`;
    text = list.join(' ');
  }
  return text.replace(/\*\s*\*/g, '').trim();
}
function shapeClose(raw, { team = '', sourceSet, question = '' } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const fans = team ? `${up(String(team).split(' ').pop(), 14)} FANS: YOUR CALL` : 'FANS: YOUR CALL';
  let prompt = up(r.prompt, 34) || fans;
  const opts = list(r.options, 2).map((o, i) => ({ text: up(o && (o.text || o), 22), tone: i === 0 ? 'red' : 'blue' })).filter(o => o.text);
  const options = opts.length === 2 ? opts : [{ text: 'AGREE', tone: 'red' }, { text: 'DISAGREE', tone: 'blue' }];
  let comment = up(r.comment, 64) || (question ? `COMMENT: ${up(question, 54)}` : 'COMMENT: WHO\'S RIGHT?');
  // Numbers on the close only when sourced.
  if (unsourced([prompt], sourceSet).length) prompt = fans;
  options.forEach(o => { if (unsourced([o.text], sourceSet).length) o.text = o.tone === 'red' ? 'AGREE' : 'DISAGREE'; });
  if (unsourced([comment], sourceSet).length) comment = 'COMMENT: WHO\'S RIGHT?';
  return { kind: 'yourCall', prompt, options, comment };
}
function markerFor(styleId, i, of, label = '', markerKind = '') {
  const kind = MARKER_KINDS.includes(markerKind) ? markerKind : (V4_STYLES[styleId] || V4_STYLES.breakdown).marker;
  if (i === 0) return undefined; // the hook chapter has no marker
  const n = i; const total = of - 1;
  if (kind === 'countdown') return { kind: 'countdown', n: total - n + 1, of: total };
  if (kind === 'progress') return { kind: 'progress', i: n, of: total };
  const name = up(label, 16).replace(/^\d+\s*·\s*/, '');
  return name ? `${n} · ${name}` : `${n}`;
}

// ─── Code-only path ($0): the script as v4 chapters ──────────────────────
const STOP = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'to', 'and', 'for', 'with', 'at', 'by', 'as', 'is', 'was', 'are', 'were', 'that', 'than']);
// Words that never name a figure (pronouns, helpers, wh-words, modals).
const FUNCTION = new Set(['he', 'she', 'it', 'they', 'we', 'i', 'you', 'him', 'her', 'them', 'us', 'his', 'their', 'whether', 'will', 'would', 'not', 'no', 'yes', 'here', 'there', 'who', 'what', 'which', 'why', 'how', 'did', 'does', 'do', 'had', 'has', 'have', 'been', 'being', 'went', 'lost', 'won', 'got', 'had', 'each', 'every', 'such', 'those', 'these', 'this', 'that']);
const NOT_LABEL = new Set(['up', 'down', 'off', 'out', 'just', 'only', 'about', 'nearly', 'almost', 'over', 'under', 'more', 'less', 'still', 'even', 'also', 'then', 'now', 'all', 'straight', 'total', 'career', 'minus', 'plus']);
// A script's own chapter cues ("Chapter one: the run", "Number three: …").
const CUE = /^(?:chapter|part|number|no\.|reason)\s+(one|two|three|four|five|six|1|2|3|4|5|6)\s*[:.,–—-]\s*(.*)$/i;
const FIG = /^\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:%|[KMB])?\+?$|^\d+-\d+(?:-\d+)?$/i;
const SEASON = /^(?:19|20)\d\d(?:-\d\d(?:\d\d)?)?$/;
const punctEnd = w => /[,;:.!?)”"']$/.test(w);
const bareFig = w => String(w || '').replace(/^[(“"'‘]+/, '').replace(/[,;:.!?)”"'’]+$/, '');
const labelWord = w => { const b = bareLow(w); return b && /^[a-z’'-]+$/.test(b) && !isDangle(b) && !STOP.has(b) && !NOT_LABEL.has(b) && !FUNCTION.has(b) && !/^(?:and|but|or|so|while|because|whether)$/.test(b); };
const verbish = w => /(?:ing|ed)$/i.test(bareLow(w));
const BREAK_BEFORE = /^(?:after|before|while|since|when|whose|who|which|whether|because|for|with|in|on|at|by|from|to|about|as|and|but|or|so|than|like|into|over|under|during|against)$/;
// The phrase cut to maxChars at a natural break (before a lead-in word or
// after punctuation), never ending on a lead-in word.
function fitPhrase(list, maxChars = 48) {
  const clean = list.map(x => x.replace(/[,;:]+$/, ''));
  if (clean.join(' ').length <= maxChars) return trimDangleWords(clean);
  let best = 0;
  for (let k = 2; k < list.length; k += 1) {
    if (clean.slice(0, k).join(' ').length > maxChars) break;
    if (BREAK_BEFORE.test(bareLow(list[k])) || punctEnd(list[k - 1])) best = k;
  }
  if (!best) { best = 1; while (best < clean.length && clean.slice(0, best + 1).join(' ').length <= maxChars) best += 1; }
  return trimDangleWords(clean.slice(0, best));
}
// A framing label at the start ("Press conference:", "Rumour:") becomes a tag.
function leadLabel(text) {
  const m = plain(text).match(/^([A-Z][A-Za-z’' -]{2,22}):\s+(\S.*)$/);
  return m && words(m[1]).length <= 2 ? { label: up(m[1], 20), rest: m[2] } : null;
}
// The chapter's headline in code: its strongest complete phrase (the v3
// engine's phraseFor: the whole sentence when it fits, else its best clause);
// the hook's is its first sentence (the claim), cut at a natural break.
function headlineFromWords(vo, maxWords = 9, { hook = false } = {}) {
  let text = plain(vo).replace(/[“”"]/g, '');
  const lead = leadLabel(text);
  if (lead) text = lead.rest;
  const cue = text.match(CUE);
  if (cue && words(cue[2]).length >= 2) text = cue[2];
  const sentences = text.split(/(?<=[.!?])\s+/).filter(x => !isCreditText(x));
  if (hook) return fitPhrase(words((sentences[0] || text).replace(/[.!?:]+$/, '')), 56).join(' ');
  const body = sentences.join(' ') || text;
  let list = [];
  try { list = ES().phraseFor(body, { maxWords, maxChars: 48 }); } catch { list = []; }
  if (!list.length) list = words(body);
  return fitPhrase(list, 48).join(' ').replace(/[,;:.!?—–]+$/, '');
}
// Figures in a beat's words, each with the noun phrase that names it:
// "45 touchdowns" -> 45 / TOUCHDOWNS, "a 122.5 passer rating" -> 122.5 /
// PASSER RATING, "a 15-1 record" -> 15-1 / RECORD, "win probability was 97%"
// -> 97% / WIN PROBABILITY, "11 under par" -> 11 / UNDER PAR, "minus nine
// yards" -> -9 / YARDS. Years and seasons are never stats; nor a chapter cue's
// number. A figure with no clean label is left out (no filler labels).
function figuresOf(vo) {
  const w = words(plain(vo).replace(/[“”"]/g, ''));
  const out = [];
  const skipNext = new Set();
  w.forEach((x, i) => {
    if (skipNext.has(i)) return;
    let value = bareFig(x);
    let spelled = false;
    if (!FIG.test(value)) {
      const sp = ES().spelledNumber ? ES().spelledNumber(x) : null;
      if (!sp || sp.ordinal) return;
      value = String(sp.value); spelled = true;
    }
    if (SEASON.test(value)) return;
    if (i > 0 && /^(?:chapter|part|number|no\.|reason)$/i.test(bareLow(w[i - 1]))) return;
    if (w[i + 1] && /^-/.test(w[i + 1])) return;
    if (/-(?:yard|point|game|man|year)/i.test(x)) return; // "59-yard": an adjective, said with its noun
    if (i > 0 && bareLow(w[i - 1]) === 'minus') value = `-${value}`;
    // A qualifier stays with its figure: "under 20 points" -> <20, "more than 4" -> >4.
    const q1 = bareLow(w[i - 1]); const q2 = `${bareLow(w[i - 2])} ${q1}`;
    if (!/^(?:under|over)$/.test(bareLow(w[i + 1]))) {
      if (q1 === 'under' || q2 === 'fewer than' || q2 === 'less than') value = `<${value}`;
      else if (q1 === 'over' || q2 === 'more than') value = `>${value}`;
    }
    // A share of a total: "7 of 10 games" -> 7/10 GAMES (the total is no tile of its own).
    if (/^of$/i.test(bareLow(w[i + 1])) && FIG.test(bareFig(w[i + 2] || '')) && !punctEnd(x)) { value = `${value}/${bareFig(w[i + 2])}`; skipNext.add(i + 2); x = w[i + 2]; i += 2; }
    if (skipNext.has(i) && !value.includes('/')) return;
    let j0 = i + 1;
    if (w[j0] && /^percent[,.;:!?]*$/i.test(w[j0])) { value = `${value}%`; j0 += 1; }
    const after = [];
    if (!punctEnd(x) && !(j0 > i + 1 && punctEnd(w[j0 - 1]))) {
      if (w[j0] && /^(?:under|over)$/i.test(w[j0]) && /^par\b/i.test(w[j0 + 1] || '')) { after.push(w[j0], 'par'); }
      else {
        for (let j = j0; j < w.length && after.length < 2; j += 1) {
          const y = w[j];
          if (!after.length && /^(?:straight|consecutive|such|more|total|career|other)$/i.test(bareLow(y)) && !punctEnd(y)) continue;
          if (FIG.test(bareFig(y)) || !labelWord(y)) break;
          after.push(bareFig(y));
          if (punctEnd(y)) break;
        }
      }
    }
    let label = after;
    let from = false;
    if (!label.length) {
      // The noun phrase before it ("win probability was 97%", "pass rate went
      // from 47"): skip helper words back, never across punctuation; no verbs.
      let j = i - 1;
      let skipped = 0;
      while (j >= 0 && skipped < 2 && !punctEnd(w[j]) && !labelWord(w[j]) && !FIG.test(bareFig(w[j]))) { if (/^from$/i.test(bareLow(w[j]))) from = true; j -= 1; skipped += 1; }
      if (j >= 0 && (punctEnd(w[j]) || !labelWord(w[j]))) j = -1; // never across a sentence or clause end
      const before = [];
      while (j >= 0 && before.length < 2 && labelWord(w[j]) && !verbish(w[j])) { before.unshift(bareFig(w[j])); if (j > 0 && punctEnd(w[j - 1])) break; j -= 1; }
      label = before;
    }
    const text = up(label.join(' '), 16);
    const fromTo = i > 0 && /^from$/i.test(bareLow(w[i - 1]));
    if (!label.length || words(text).length !== label.length) { if (!fromTo && !(i > 1 && /^to$/i.test(bareLow(w[i - 1])))) return; }
    const kind = /%$/.test(value) ? 'pct' : /^\d+-\d+/.test(value) ? 'record' : /\.\d/.test(value) ? 'rate' : 'count';
    out.push({ value: value.toUpperCase(), label: label.length ? text : '', kind, index: i, spelled, from: fromTo || from, to: i > 0 && /^to$/i.test(bareLow(w[i - 1])) });
  });
  // "from 13 wins to 20": the second figure takes the first one's label.
  out.forEach((f, k) => { if (!f.label && f.to && out[k - 1] && out[k - 1].label) f.label = out[k - 1].label; });
  return out.filter(f => f.label);
}
// The module a beat's claim needs (code): a change ("from 47 to 57 percent",
// "from 13 wins to 20") or two percentages -> compare; otherwise up to 3 stat
// tiles, the strongest (a record, a rate, the first count), in spoken order.
function moduleFor(vo, set) {
  const figs = figuresOf(vo).filter(f => f.spelled || !unsourced([f.value.replace(/^[-<>]/, '')], set).length);
  if (!figs.length) return null;
  const k = figs.findIndex((f, i) => f.to && i > 0);
  if (k > 0) {
    const a = figs[k - 1]; const b = figs[k];
    const unit = /%$/.test(b.value) && !/%$/.test(a.value) ? '%' : '';
    return { type: 'compare', from: { value: `${a.value}${unit}`, label: a.label }, to: { value: b.value, label: b.label } };
  }
  const pcts = figs.filter(f => f.kind === 'pct');
  if (pcts.length >= 2) return { type: 'compare', from: { value: pcts[0].value, label: pcts[0].label }, to: { value: pcts[1].value, label: pcts[1].label } };
  const score = (f, i) => (f.kind === 'record' ? 3 : 0) + (f.kind === 'rate' || f.kind === 'pct' ? 2 : 0) + (i === 0 ? 1.5 : 1);
  const best = figs.map((f, i) => ({ f, s: score(f, i), i })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, 3).sort((a, b) => a.i - b.i).map(x => x.f);
  return { type: 'statTiles', tiles: best.map((f, i) => ({ value: f.value, label: f.label, tone: i === 0 ? 'blue' : 'ink' })) };
}
// More modules from a beat's own words (code, no new facts), for a beat the
// figures above left without one:
//   "a 21-point lead", "a 59-yard field goal"  -> one stat tile (21 / POINT LEAD)
//   "went 15 and 1", "82 and 38"              -> a record tile (15-1)
//   "the play call or the players?"           -> a two-row checklist (the choice)
//   "flood the flat, get it out, yards after the catch" -> a checklist of the list
const ADJ_FIG = /\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty)-(point|yard|game|win|man|year|run|touchdown|catch|sack|strike)\s+([a-z]+)(?:\s+([a-z]+))?/i;
const SMALL = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const ARTICLE = /^(?:on |in |at |to |for )?(?:the |a |an |his |her |their |this |that )?/i;
function choiceText(raw) {
  const t = String(raw || '').replace(/[?!.,;:"“”]+/g, ' ').replace(/\s+/g, ' ').trim().replace(ARTICLE, '').trim();
  return t && words(t).length <= 4 ? t : '';
}
function extraModuleFor(vo, set) {
  const text = plain(vo).replace(/[“”"]/g, '');
  const adj = text.match(ADJ_FIG);
  if (adj && !/^(?:and|or|but|with|to|in|on|at|the|a)$/i.test(adj[3])) {
    const n = /^\d+$/.test(adj[1]) ? adj[1] : String(SMALL[adj[1].toLowerCase()] || '');
    const tail = adj[4] && /^(?:goal|lead|deficit|streak|run|drive|contract|deal|season|loss|win|score)$/i.test(adj[4]) ? ` ${adj[4]}` : '';
    if (n) return { type: 'statTiles', tiles: [{ value: n, label: `${adj[2]} ${adj[3]}${tail}`, tone: 'blue' }] };
  }
  const rec = text.match(/(?:^|[^\w-])(\d{1,3}) and (\d{1,3})\b/);
  if (rec && !/\b(?:between|from)\s*$/i.test(text.slice(0, rec.index + 1)) && /\b(?:went|record|since|wins?|won|losses|lost|games?|season|does not happen|happen)\b/i.test(text)) {
    return { type: 'statTiles', tiles: [{ value: `${rec[1]}-${rec[2]}`, label: 'RECORD', tone: 'blue' }] };
  }
  const q = /\?\s*$/.test(text) ? text.match(/^(?:so |but |and )?(?:was it|is it|is this|was this|who is it|which is it|is that)?\s*(.+?),?\s+or\s+(.+?)\?\s*$/i) : null;
  if (q) {
    const a = choiceText(q[1]); const b = choiceText(q[2]);
    if (a && b && a.toLowerCase() !== b.toLowerCase()) return { type: 'checklist', rows: [{ text: a, checked: false }, { text: b, checked: false }] };
  }
  const parts = text.replace(/[.!?]+\s*$/, '').split(/,\s*(?:and |or )?/).map(x => x.trim()).filter(Boolean);
  // The fans' question ("Heisman fans, your call: Jeanty, or Hunter?") is the
  // close, never a checklist of "FANS / YOUR CALL: JEANTY / HUNTER".
  if (/\byour call\b|\bfans\b.*\?/i.test(text)) return null;
  if (parts.length >= 3 && parts.length <= 5 && parts.every(x => words(x).length <= 5) && new Set(parts.map(x => x.toLowerCase())).size === parts.length) {
    return { type: 'checklist', rows: parts.map(x => ({ text: x.replace(ARTICLE, '') || x, checked: true })) };
  }
  return null;
}
// The close, from the script's own argument (code only, no new facts):
// "Cowboys fans, your call" -> the prompt; the hook's claim from its key word
// ("still has no twin") -> option one, against "NOT BUYING IT".
const CLAIM_KEY = /^(?:still|no|never|nobody|only|most|best|worst|first|last|longest|shortest|biggest|record|every|again)$/i;
function claimOption(hook) {
  const w = words(plain(hook).replace(/[“”"]/g, '').replace(/[.!?:;,]+$/, ''));
  const at = w.findIndex(x => CLAIM_KEY.test(bareLow(x)));
  if (at < 0) return 'AGREE';
  const list = fitPhrase(w.slice(at), 22);
  const out = up(list.join(' '), 22);
  return words(out).length >= 2 && out.length <= 22 && !/\d/.test(out) && !isDangle(list[list.length - 1]) ? out : 'AGREE';
}
function fansPrompt(text) {
  const m = plain(text).match(/\b((?:[A-Z][A-Za-z.'’-]+\s){0,2}[A-Z][A-Za-z.'’-]+)\s+fans,?\s+(?:it'?s\s+)?your\s+call\b/);
  return m ? up(`${m[1]} FANS: YOUR CALL`, 34) : '';
}
// The longest run of capitalised words (a name), possessives dropped.
// Words that start a sentence before a name ("Then Dak Prescott was sacked"):
// never part of the name (2026-11-28: the subject was "Then Dak Prescott").
const LEAD_WORDS = /^(?:the|a|an|number|chapter|part|rumou?r|press|then|but|and|so|now|when|after|before|if|still|yet|last|this|that|these|those|only|even|with|without|on|in|at|for|every|his|her|their|meanwhile|today|tonight|yesterday|sources?|via|per|why|how|what|who|where|while|since|until|because|as|by|from|to|of|or|nor|also|plus|here|there|it|its|was|is|are|were|did|does|do|ask|look|watch|remember|meet|forget|enter|imagine)$/i;
// A name that is a team ("Dallas Cowboys", "49ers"), not a player.
function isTeamName(name, sport = '') {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return false;
  // A city alone ("Oklahoma City") is a team too (2026-12-01: it was typed as a player).
  return SPORT().teamsNamed(name).some(h => h.team.name.toLowerCase() === n || h.team.short.toLowerCase() === n) || Boolean(SPORT().teamByMention(name, sport));
}
function properName(text) {
  // A spoken credit ("Source: Pro Football Reference") names no subject.
  const w = words(plain(text).replace(/\b(?:sources?|credits?|data|photos?|via)\s*:.*$/i, '').replace(/[“”"()]/g, ' '));
  const capWord = y => { const b = String(y || '').replace(/[,.!?;:]+$/, '').replace(/[’']s?$/, ''); return /^[A-Z][A-Za-z’'.-]+$/.test(b) && /[a-z]/.test(b); };
  let best = [];
  let run = [];
  const close = () => { if (run.length > best.length) best = run; run = []; };
  w.forEach((x, i) => {
    const bare = x.replace(/[,.!?;:]+$/, '').replace(/[’']s?$/, '');
    const sentenceStart = i === 0 || /[.!?:]$/.test(w[i - 1]);
    // A sentence's first word counts when a capitalised word follows ("Aaron Rodgers'"), never "The".
    const cap = capWord(x) && (!sentenceStart || capWord(w[i + 1])) && !(run.length === 0 && LEAD_WORDS.test(bare));
    if (cap) run.push(bare); else close();
    if (cap && /[,.!?;:]$/.test(x)) close();
  });
  close();
  return best.length >= 2 ? best.join(' ') : '';
}
// auto (or esStyle 'auto'): no style; pickTreatment reads the script's own
// signals and the plan mixes whatever modules its lines need (autoShape).
// hint: an old client's style, a tie-breaker only. variant n: a different
// treatment (the next-best recipe, the other skin on odd variants).
function scriptToV4(script, { esStyle = 'breakdown', length = 'full', read = null, team = null, title = '', sport = '', speakSources = false, auto = false, hint = '', variant = 0 } = {}) {
  const autoMode = auto === true || esStyle === 'auto';
  const cut = splitCredits(script);
  const text = speakSources ? normScript(String(script || '').replace(URL_RE, ' ')) : cut.spoken;
  const pick = autoMode ? pickTreatment(text, { hint, variant }) : null;
  const styleId = pick ? pick.recipe : v4StyleOf(esStyle);
  const markerKind = pick ? pick.marker : V4_STYLES[styleId].marker;
  const L = lengthOf(autoMode ? 'auto' : length, text);
  // One beat per sentence (a long one split at a clause), so the page's
  // per-scene voice and media flows line up with the script's sentences.
  const segs = segmentScript(text, { mergeTiny: false });
  const r = read || withSport({ corpus: text, text, sport, team });
  // The script's own team wins over a passed-in one; an opponent never is the team.
  const st = SPORT().scriptTeam(text, r.sport || sport);
  const opp = new Set(st.opponents.map(t => t.name));
  if (st.team) team = D().teamInfo(st.team.name, st.team.sport) || { name: st.team.name };
  else if (team && opp.has(team.name)) team = null;
  let teamName = (team && team.name) || (st.team ? st.team.name : '') || (r.team && !opp.has(r.team.name) ? r.team.name : '');
  // No team from the brief: a team nickname in the words ("Jets") names it.
  if (!teamName) {
    for (const x of words(plain(text))) {
      const b = x.replace(/[^A-Za-z]/g, '');
      if (!/^[A-Z][a-z]{2,}s$/.test(b)) continue;
      const hit = D().teamInfo(b, r.sport || sport);
      if (hit && hit.name && !opp.has(hit.name) && hit.name.toLowerCase().endsWith(` ${b.toLowerCase()}`)) { teamName = hit.name; team = team || hit; break; }
    }
  }
  // Still none: any nickname of the reel's sport ("49ers", "Red Sox").
  if (!teamName) {
    const hit = SPORT().teamIn(text, r.sport || sport);
    if (hit && !opp.has(hit.name) && (r.sport || sport || hit.sport !== 'cfb')) { teamName = hit.name; team = team || D().teamInfo(hit.name, hit.sport) || { name: hit.name }; }
  }
  const set = sourceNumbers(r.corpus || text);
  const reelSubject = properName(text) || teamName;
  const hookMoment = headlineFromWords(segs[0] || '', 6, { hook: true });
  // The script's own chapter cues ("Chapter one: the run") decide the
  // chapters when there are two or more; else the hook is the first sentence
  // alone and the rest split evenly.
  const cues = segs.map((s, i) => (CUE.test(plain(s)) ? i : -1)).filter(i => i > 0);
  let chapterGroups;
  if (cues.length >= 2) {
    const starts = [0, ...cues];
    chapterGroups = starts.map((st, k) => {
      const end = k + 1 < starts.length ? starts[k + 1] : segs.length;
      const idx = Array.from({ length: end - st }, (_, j) => st + j);
      return idx.map(i => [i]);
    });
  } else {
    const groups = segs.map((_, i) => [i]);
    const rest = groups.slice(1);
    const nCh = Math.max(1, Math.min(L.chapters[1], Math.max(L.chapters[0] - 1, Math.ceil(rest.length / L.beatsPerChapter[1]))));
    const perCh = Math.ceil(rest.length / nCh) || 1;
    chapterGroups = [groups.slice(0, 1)];
    for (let i = 0; i < rest.length; i += perCh) chapterGroups.push(rest.slice(i, i + perCh));
    // A closing line alone in its chapter rides with the chapter before.
    if (chapterGroups.length > 2 && chapterGroups[chapterGroups.length - 1].length === 1) chapterGroups[chapterGroups.length - 2].push(...chapterGroups.pop());
  }
  let bn = 0;
  chapterGroups = chapterGroups.filter(g => g.length);
  const of = chapterGroups.length;
  const chapters = chapterGroups.map((g, ci) => {
    const allVo = g.map(idx => idx.map(i => segs[i]).join(' ')).join(' ');
    const cue = plain(segs[g[0][0]]).match(CUE);
    let phrase = headlineFromWords(allVo, ci === 0 ? 9 : 7, { hook: ci === 0 });
    const beats = g.map((idx, bi) => {
      bn += 1;
      const vo = idx.map(i => segs[i]).join(' ');
      const beat = { id: `b${bn}`, vo };
      let mod = shapeModule(moduleFor(vo, set));
      if (mod && unsourced(moduleClaims(mod), set).length) mod = null;
      if (mod) beat.module = mod;
      const lead = bi === 0 ? leadLabel(vo) : null;
      if (lead) beat.tag = { text: lead.label, tone: /rumou?r|unconfirmed|report/i.test(lead.label) ? 'red' : 'ink' };
      const name = properName(vo);
      const typeOf = n => (n === teamName || isTeamName(n, r.sport || sport) ? 'team' : 'player');
      // A team named by its city or nickname gets its full name ("Oklahoma City" -> Oklahoma City Thunder).
      const teamFull = n => { const t = SPORT().teamByMention(n, r.sport || sport); return t ? t.name : n; };
      const subjectRaw = name ? (typeOf(name) === 'team' ? { type: 'team', name: teamFull(name), team: teamFull(name) } : { type: 'player', name }) : (reelSubject ? { type: typeOf(reelSubject), name: typeOf(reelSubject) === 'team' ? teamFull(reelSubject) : reelSubject, team: teamName } : { type: 'moment', name: hookMoment, team: teamName });
      // A data beat keeps the subject on screen (a verified photo, Ken Burns)
      // beside its module; with no subject the module carries it alone.
      let kind = beat.module ? (name ? 'clip' : (reelSubject ? 'photo' : 'none')) : 'clip';
      if (lead && /press|presser|interview|media day/i.test(lead.label)) kind = 'presser';
      beat.media = shapeMedia({ kind, subject: subjectRaw }, { read: r, team: teamName, vo });
      // The window's label tag names who is on screen (never the vo's first words).
      const who = beat.media.subject && ['player', 'team'].includes(beat.media.subject.type) ? beat.media.subject.name : '';
      if (who && beat.media.kind !== 'none' && !beat.media.label) beat.media.label = up(who, 22);
      return beat;
    });
    // A headline that only repeats the chapter's own tiles says nothing new:
    // the reel's subject "IN NUMBERS" instead (a summary, no new facts).
    const shown = new Set(beats.flatMap(b => (b.module ? moduleClaims(b.module) : [])).flatMap(f => F.numbersIn(f)));
    const said = F.numbersIn(phrase);
    if (ci > 0 && said.length && said.every(n => shown.has(n))) phrase = reelSubject ? `${String(reelSubject).split(' ').pop()} IN NUMBERS` : 'THE NUMBERS';
    else {
      // A tile the headline already shows is not said twice; a beat left
      // with no module and no media asks for a clip (ensureMotion).
      const inHead = sourceNumbers(phrase);
      beats.forEach(b => {
        if (!b.module || b.module.type !== 'statTiles') return;
        const tiles = b.module.tiles.filter(t => !F.numbersIn(t.value).every(n => inHead.has(n)));
        if (tiles.length) b.module = { ...b.module, tiles: tiles.map((t, k) => ({ ...t, tone: k === 0 ? 'blue' : 'ink' })) };
        else { delete b.module; if (b.media.kind === 'none' || b.media.kind === 'photo') b.media = { ...b.media, kind: 'clip' }; }
      });
    }
    const ch = { id: `c${ci + 1}`, headline: shapeHeadline('', phrase), tone: 'blue', beats };
    const mk = of <= 2 && !cue && markerKind === 'numbered' ? undefined : markerFor(styleId, ci, of, cue ? words(cue[2]).slice(0, 2).join(' ').replace(/[,.;:]+$/, '') : '', markerKind);
    if (mk !== undefined) ch.marker = mk;
    return ch;
  });
  const last = segs[segs.length - 1] || '';
  const prompt = fansPrompt(text);
  const question = /\?["”’]*$/.test(last) ? plain(last) : '';
  const optionA = claimOption(segs[0] || '');
  const plan = {
    v: 4, style: 'es', esStyle: styleId, skin: pick ? pick.skin : V4_STYLES[styleId].skin, length: L.id,
    title: str(title, 120) || plain(headlineFromWords(segs[0] || '', 9, { hook: true })),
    sport: sport || r.sport || '', team: team || r.team || null,
    chapters,
    close: shapeClose({ prompt: prompt || (teamName ? '' : 'YOUR CALL'), options: optionA === 'AGREE' ? ['AGREE', 'DISAGREE'] : [optionA, 'NOT BUYING IT'], comment: question ? '' : 'COMMENT: AGREE OR NOT?' }, { team: teamName, sourceSet: set, question }),
    script: { text, locked: true, ...(cut.credits.length ? { credits: cut.credits } : {}), ...(cut.links.length ? { links: cut.links } : {}) },
    pacing: pacingOf(text, L.id),
  };
  if (cut.credits.length) plan.sourceLine = sourceLineOf(cut.credits);
  // The lower frame never sits empty under a clip (2026-11-28): a module from
  // the beat's own words when they hold a figure, a choice or a list (never a
  // figure its chapter headline already shows); else the engine is told to
  // lead with the caption (captionLed).
  plan.chapters.forEach(ch => {
    const inHead = sourceNumbers(ch.headline);
    ch.beats.forEach(b => {
      if (b.module) return;
      let extra = shapeModule(extraModuleFor(b.vo, set));
      if (extra && (unsourced(moduleClaims(extra), set).length || (extra.type === 'statTiles' && extra.tiles.every(t => F.numbersIn(t.value).every(n => inHead.has(n)))))) extra = null;
      if (extra) b.module = extra; else b.captionLed = true;
    });
  });
  if (pick) {
    styleShape(plan, { styleId: 'breakdown', text, set, reelSubject, teamName });
    autoShape(plan, { pick, text, set, reelSubject, teamName });
  } else styleShape(plan, { styleId, text, set, reelSubject, teamName });
  // DIRECTOR lane: the same edit rules as the director's plan ($0, by code).
  const direct = directEdits(plan, { set, sig: pick ? pick.signals : treatmentSignals(text), corpus: r.corpus || '' });
  ensureMotion(plan, []);
  plan.pacing.format = direct.format;
  plan.pacing.target = REEL_FORMATS[direct.format].range;
  if (pick) { plan.treatment = buildTreatment(plan, { pick, source: 'code', reelSubject, teamName }); plan.treatment.format = direct.format; }
  return plan;
}

// ─── Style looks in the code path (2026-11-30 live QA: a Hot Seat reel laid
// out by code had no press windows, no timeline and an AGREE / DISAGREE vote)
// From the script's own words only (no new facts):
//   every style  the close's two options are the script's closing question
//                ("fire McCarthy now, or let him finish the year?")
//   hotseat      the person under pressure opens in a press-conference window;
//                a beat that quotes someone is a presser with the quote on
//                screen (word for word); two or more years named -> a timeline
//                that fills in across its chapter's beats.
const SAY_WORDS = /\b(?:said|says|told|asked|answered|admitted|insisted|added|explained|press conference|presser|podium|interview)\b/i;
function closingChoice(question) {
  const t = plain(question).replace(/^.*?:\s*/, '').replace(/[“”"]/g, '').trim();
  const m = t.match(/^(.+?),?\s+or\s+(.+?)\?\s*$/i);
  if (!m) return null;
  const opt = raw => { const w = words(String(raw).replace(/^(?:should (?:they|he|she|we)|do (?:they|you)|is it|was it)\s+/i, '')); const list = fitPhrase(w, 22); return list.length >= 1 && list.length <= 5 ? up(list.join(' '), 22) : ''; };
  const a = opt(m[1]); const b = opt(m[2]);
  return a && b && a !== b ? [a, b] : null;
}
// onlyMissing (the AI's plan): only what it left out is added: the close when
// it fell back to AGREE / DISAGREE, press windows when no beat is a presser,
// the timeline when there is none. The AI's own choices are kept.
function styleShape(plan, { styleId, text, set, reelSubject = '', teamName = '', onlyMissing = false }) {
  const all = () => plan.chapters.flatMap(c => c.beats);
  const last = all().slice(-2).map(b => b.vo).join(' ');
  const q = (last.match(/[^.!]*\?\s*["”’]*$/) || [''])[0];
  const choice = q ? closingChoice(q) : null;
  const generic = plan.close && Array.isArray(plan.close.options) && plan.close.options.every(o => ['AGREE', 'DISAGREE', 'NOT BUYING IT'].includes(o.text) || o.text === claimOption(all()[0] ? all()[0].vo : ''));
  if (choice && !unsourced(choice, set).length && plan.close && plan.close.kind === 'yourCall' && (!onlyMissing || generic)) plan.close.options = [{ text: choice[0], tone: 'red' }, { text: choice[1], tone: 'blue' }];
  if (styleId !== 'hotseat') return plan;
  const person = reelSubject && !isTeamName(reelSubject) && reelSubject !== teamName ? reelSubject : '';
  const presser = (b, name) => { b.media = shapeMedia({ kind: 'presser', subject: { type: 'player', name, team: teamName } }, { read: { corpus: text }, team: teamName, vo: b.vo }); b.media.label = up(name, 22); };
  const beats = all();
  const hasPresser = beats.some(b => b.media && b.media.kind === 'presser');
  const hasTimeline = beats.some(b => b.module && b.module.type === 'timeline');
  if (!(onlyMissing && hasPresser)) {
  // The person under pressure opens in a press window.
  if (person && beats[0]) presser(beats[0], person);
  // Quotes: the speaker at the podium, the words on screen.
  beats.forEach(b => {
    const qm = plain(b.vo).match(/[“"]([^”"]{12,140})[”"]/);
    if (!qm && !SAY_WORDS.test(b.vo)) return;
    const speaker = properName(b.vo) && !isTeamName(properName(b.vo)) ? properName(b.vo) : person;
    if (!speaker) return;
    presser(b, speaker);
    if (qm && (!b.module || b.module.type === 'statTiles')) {
      const m = shapeModule({ type: 'quote', text: qm[1], who: speaker });
      if (m && !unsourced(moduleClaims(m), set).length) { b.module = m; delete b.captionLed; }
    }
  });
  }
  // Years named -> the timeline that fills in (only the years the script says).
  const years = [...new Set((plain(text).match(/\b(?:19|20)\d\d\b/g) || []))].sort().slice(0, 8);
  if (years.length >= 2 && !(onlyMissing && hasTimeline)) {
    const ch = plan.chapters.find(c => c.beats.some(b => /\b(?:19|20)\d\d\b/.test(b.vo))) || null;
    if (ch) {
      const seen = new Set();
      let started = false;
      ch.beats.forEach(b => {
        (plain(b.vo).match(/\b(?:19|20)\d\d\b/g) || []).forEach(y => seen.add(y));
        if (!seen.size) return;
        started = true;
        if (b.module && b.module.type !== 'timeline') return;
        if (started) { b.module = { type: 'timeline', slots: years.map(y => ({ label: y, filled: seen.has(y) })) }; delete b.captionLed; }
      });
    }
  }
  return plan;
}

// Motion rule: every beat moves (media that is not 'none', or a module), and
// a reel asks for at least one clip or press conference.
function ensureMotion(plan, issues) {
  const all = plan.chapters.flatMap(c => c.beats);
  all.forEach(b => {
    if ((!b.media || b.media.kind === 'none') && !b.module) {
      b.media = { kind: 'clip', subject: (b.media && b.media.subject) || subjectFor(plan, b) };
      issues.push(`Beat ${b.id} had nothing moving, so it asks for a clip.`);
    }
  });
  if (all.length && !all.some(b => b.media && ['clip', 'presser'].includes(b.media.kind))) {
    const b = all.find(x => x.media && x.media.kind !== 'none') || all[0];
    b.media = { ...(b.media || {}), kind: 'clip', subject: (b.media && b.media.subject) || subjectFor(plan, b) };
    issues.push('A reel needs at least one clip, so the hook asks for one.');
  }
}
function subjectFor(plan, beat) {
  const s = CLIPS.subjectOfBeat({ text: plain(beat.vo), subject: null }, { team: plan.team, title: plan.title });
  delete s.key;
  return s;
}

// ─── Treatment: the AI decides how the reel is told (2026-11-30 owner) ───
// "Let's not have styles. Instead let's have intelligence." Nobody picks a
// style or a length any more. The director reads the script (and sources)
// and decides the treatment: structure and chapters, the modules each line
// needs, clip vs photo vs data per beat, the skin, the markers and the pace.
// The four old styles are internal RECIPES (vocabularies) a treatment draws
// from and blends. This section is the code read of the same decision ($0):
// free mode, AI off, the fallback, and the hints the director is shown.
//   treatmentSignals(script)  what the words hold (numbers, years, quotes...)
//   pickTreatment(script, { hint, variant })  recipe, skin, marker, pace
//   autoShape(plan, ...)      the signal-driven modules, any recipe
//   buildTreatment(plan, ...) plan.treatment (the shape the UI shows)
const RECIPE_MARKER = { breakdown: 'numbered', casefile: 'countdown', outlier: 'numbered', hotseat: 'progress' };
const SIG = {
  // A job or a person on the line (strong) and plain heat (weak).
  pressure: /\b(?:hot seat|job security|his job|her job|their jobs?|out of answers|ultimatum|lame duck|on notice|results by|calls? to fire|fired|firing|seat is|on the hot seat|under fire|contract standoff|hold-?out)\b/i,
  fireName: /\b[Ff]ire\s+(?:him|her|them|the (?:coach|manager|GM|gm)|[A-Z][a-z]+)/,
  heat: /\b(?:pressure|blame[ds]?|criticism|critics|backlash|feud|angry|furious)\b/i,
  outlier: /\b(?:only (?:one|1|team|player|man|woman|rookie|quarterback|qb|pitcher|driver)\b|only (?:\d{1,2}|two|three|four|five|six|seven|eight|nine|ten) (?:other )?(?:players|teams|men|women|rookies|quarterbacks|golfers|drivers|pitchers|coaches)\b|the only\b|nobody else|no one else|no other (?:team|player|rookie|quarterback|driver)|1 in \d+|one in (?:a )?(?:hundred|thousand|\d+)|all alone|on (?:its|his|her) own|in the corner|shouldn'?t (?:exist|be (?:this|possible))|outlier|never been done|first (?:ever|time in)|unprecedented|no (?:rookie|player|team|one) (?:had |has )?ever|nobody (?:had |has )?ever)/i,
  share: /\b(\d{1,4}) (?:of|out of) (?:the |their |his |her )?(\d{1,4})\b/,
  rank: /(?:#\d{1,2}\b|\bnumber (?:one|two|three|four|five|1|2|3|4|5)\b|\branked?\b|\branks\b|\b\d{1,2}(?:st|nd|rd|th) in (?:the )?(?:league|nfl|nba|mlb|nhl|wnba|country|nation|table|conference|division|standings)\b|\btop (?:three|five|ten|\d{1,2})\b|\bleads? (?:the|all) (?:league|country|nation|nfl|nba|mlb|nhl|wnba)\b)/i,
  argument: /\b(?:who (?:should|wins|is the best|deserves)|should (?:he|she|they|we|the)\b|the case (?:for|against)|better than|best (?:player|season|team) (?:ever|in)|debate|checklist|reasons?\b|verdict|who'?s right|exhibit)/i,
  game: /\b(?:lead|comeback|blew|quarter|halftime|second half|fourth down|4th down|field goal|touchdown|overtime|final score|tiebreak|match point|first set|second set|third set|inning|penalty|red zone|possession|pole|lap)\b/i,
  compare: /\bfrom \$?\d[\d.,]*%?(?: [a-z]+)? to \$?\d|\bvs\.?(?=\s)|\bversus\b|\bcompared (?:to|with)\b|\b\d[\d.,]*%? (?:more|fewer|less) than\b/i,
  history: /\b(?:last time|the last (?:team|player|time)|back in (?:19|20)\d\d|(?:january|february|march|april|may|june|july|august|september|october|november|december) (?:19|20)\d\d)\b/i,
  monthYear: /\b(january|february|march|april|may|june|july|august|september|october|november|december) ((?:19|20)\d\d)\b/i,
  high: /\b(?:most|best|highest|record|more than any|leads?|top)\b/i,
  // The script describes the plot itself ("one dot sits all alone in the corner").
  plot: /\b(?:plot|scatter|dots?|in the corner)\b/i,
  low: /\b(?:worst|lowest|fewest|least|last in)\b/i,
};
const countRe = (re, t) => (String(t || '').match(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)) || []).length;
function treatmentSignals(script) {
  const t = plain(normScript(script)).replace(/[“”]/g, '"');
  const segs = segmentScript(t, { mergeTiny: false });
  const n = words(t).length;
  const years = [...new Set(t.match(/\b(?:19|20)\d\d\b/g) || [])].sort();
  const pcts = (t.match(/\d+(?:\.\d+)?\s*(?:%|percent)/gi) || []).length;
  const shareM = t.match(SIG.share);
  const share = shareM && Number(shareM[1]) < Number(shareM[2]) && Number(shareM[2]) >= 2 && Number(shareM[2]) <= 1200 ? { n: Number(shareM[1]), total: Number(shareM[2]), text: shareM[0] } : null;
  const name = properName(t);
  return {
    words: n, estSec: Math.round((n / WPM) * 60), segments: segs.length,
    numbers: F.numbersIn(t).filter(x => !YEAR.test(x)).length, pcts,
    compare: countRe(SIG.compare, t) + (pcts >= 2 ? 1 : 0),
    years,
    quote: countRe(/"[^"]{12,200}"/, t) + segs.filter(x => SAY_WORDS.test(x)).length,
    pressure: countRe(SIG.pressure, t) + countRe(SIG.fireName, t),
    heat: countRe(SIG.heat, t),
    outlier: countRe(SIG.outlier, t),
    share,
    rank: countRe(SIG.rank, t),
    cues: segs.filter(x => CUE.test(x)).length,
    argument: countRe(SIG.argument, t),
    game: countRe(SIG.game, t),
    history: SIG.history.test(t),
    monthYear: SIG.monthYear.test(t),
    question: /\?/.test(t),
    endsQuestion: /\?["')\s]*$/.test(t),
    person: name && !isTeamName(name) ? name : '',
    avgWords: segs.length ? n / segs.length : n,
  };
}
// How strongly each recipe fits the words. An old client's style (hint) is a
// tie-breaker (+1), never the decision.
function recipeScores(sig, hint = '') {
  const sc = {
    breakdown: 1 + Math.min(sig.game, 4) * 0.75 + Math.min(sig.compare, 2) * 0.75,
    casefile: Math.min(sig.argument, 3) * 1.25 + (sig.cues >= 2 ? 2.5 : 0) + (sig.rank >= 2 ? 1 : 0) + (sig.history ? 0.75 : 0),
    outlier: Math.min(sig.outlier, 2) * 2.25 + (sig.share ? 1 : 0),
    hotseat: Math.min(sig.pressure, 2) * 2.5 + Math.min(sig.heat, 2) * 0.75 + (sig.quote ? (sig.pressure || sig.heat ? 1.5 : 0.5) : 0),
  };
  if (V4_IDS.includes(hint)) sc[hint] += 1;
  return sc;
}
// The code's treatment. variant n (Try a different treatment): the n-th best
// recipe, and on odd variants the other skin, so a retry looks different.
function pickTreatment(script, { hint = '', variant = 0, signals = null } = {}) {
  const sig = signals || treatmentSignals(script);
  const sc = recipeScores(sig, hint);
  const ranked = V4_IDS.slice().sort((a, b) => sc[b] - sc[a] || V4_IDS.indexOf(a) - V4_IDS.indexOf(b));
  const v = Math.max(0, Math.min(9, Math.round(Number(variant) || 0)));
  const recipe = ranked[v % ranked.length];
  let skin = V4_STYLES[recipe].skin;
  if (v % 2 === 1 && skin === V4_STYLES[ranked[0]].skin) skin = skin === 'clean' ? 'scrapbook' : 'clean';
  // A countdown only when the script counts reasons or ranks; progress chips
  // for a person under pressure; numbered chapters otherwise.
  let marker = RECIPE_MARKER[recipe];
  if (marker === 'countdown' && sig.cues < 2 && sig.argument < 1 && sig.rank < 2) marker = 'numbered';
  const pace = sig.avgWords < 11 ? 'fast' : sig.avgWords > 18 ? 'calm' : 'steady';
  return { recipe, skin, marker, pace, variant: v, ranked, scores: sc, signals: sig, hint: V4_IDS.includes(hint) ? hint : '' };
}
// The subject's short name for a dot label ("Ohtani", "Lions").
const shortName = (person, teamName) => up(person ? person.split(' ').pop() : (teamName ? String(teamName).split(' ').pop() : ''), 16);
// The field with one dot apart: illustrative positions (the engine draws the
// field away from it), the subject OFF the trend in a corner, its real figures
// from the beat's own words as the label's value.
function scatterFor(vo, { person = '', teamName = '', hook = '' } = {}) {
  const label = shortName(person, teamName);
  if (!label) return null;
  const said = `${plain(vo)} ${plain(hook)}`;
  const low = SIG.low.test(said) && !SIG.high.test(said);
  const corner = low ? { x: 0.9, y: 0.12 } : { x: 0.9, y: 0.88 };
  // The subject's own figures: the beat's, else the hook's ("54 home runs and
  // 59 steals"). Two of them name the axes (top-right: high on both).
  const own = figuresOf(vo).filter(f => !f.value.includes('/'));
  const figs = (own.length ? own : figuresOf(hook).filter(f => !f.value.includes('/'))).slice(0, 2);
  let value = '';
  let axes = { x: '', y: '' };
  if (figs.length === 2 && !low && figs[0].label !== figs[1].label) {
    axes = { x: up(figs[0].label, 18), y: up(figs[1].label, 18) };
    value = up(`${figs[0].value} · ${figs[1].value}`, 14);
  } else if (figs.length) value = up(`${figs[0].value} ${figs[0].label}`, 14);
  if (value.length > 14 || words(value).length > 3) value = up(figs[0] ? figs[0].value : '', 14);
  return { type: 'scatter', points: 160, highlight: { label, ...corner, ...(value ? { value } : {}) }, diagonal: false, axes, illustrative: true };
}
// onlyMissing (the director's plan): only the signal-driven pieces the AI left
// out are added (press windows for quotes, the timeline, the outlier's field);
// its own choices are kept. The code plan also gets ranks, scores, calendars
// and the recipe's flavour (a payoff reveal; bars on odd variants).
function autoShape(plan, { pick, text, set, reelSubject = '', teamName = '', onlyMissing = false }) {
  const sig = pick.signals;
  const beats = plan.chapters.flatMap(c => c.beats);
  const has = (...types) => beats.some(b => b.module && types.includes(b.module.type));
  const hasKind = kind => beats.some(b => b.media && b.media.kind === kind);
  const free = b => Boolean(b) && (!b.module || b.captionLed === true);
  const put = (b, m) => {
    const shaped = shapeModule(m);
    if (!shaped || unsourced(moduleClaims(shaped), set).length) return false;
    b.module = shaped;
    delete b.captionLed;
    return true;
  };
  const person = sig.person || (reelSubject && !isTeamName(reelSubject) && reelSubject !== teamName ? reelSubject : '');
  const presser = (b, name) => { b.media = shapeMedia({ kind: 'presser', subject: { type: 'player', name, team: teamName } }, { read: { corpus: text }, team: teamName, vo: b.vo }); b.media.label = up(name, 22); };
  // 1. Quotes: the speaker at the podium, the words on screen (word for word).
  if (sig.quote && !(onlyMissing && hasKind('presser'))) {
    if (person && (sig.pressure || sig.heat) && beats[0]) presser(beats[0], person);
    beats.forEach(b => {
      const qm = plain(b.vo).match(/[“"]([^”"]{12,140})[”"]/);
      if (!qm && !SAY_WORDS.test(b.vo)) return;
      const named = properName(b.vo);
      const speaker = named && !isTeamName(named) ? named : person;
      if (!speaker) return;
      presser(b, speaker);
      if (qm && (!b.module || b.module.type === 'statTiles' || b.captionLed)) put(b, { type: 'quote', text: qm[1], who: speaker });
    });
  }
  // 2. Seasons named across a story (pressure, history or three+ years) -> a
  // timeline that fills in (only the years the script says).
  const years = sig.years.slice(0, 8);
  if (years.length >= 2 && (sig.pressure || sig.heat || sig.history || years.length >= 3 || pick.recipe === 'hotseat') && !(onlyMissing && has('timeline'))) {
    const ch = plan.chapters.find(c => c.beats.some(b => /\b(?:19|20)\d\d\b/.test(b.vo)));
    if (ch) {
      const seen = new Set();
      ch.beats.forEach(b => {
        (plain(b.vo).match(/\b(?:19|20)\d\d\b/g) || []).forEach(y => seen.add(y));
        if (!seen.size || (b.module && b.module.type !== 'timeline' && !b.captionLed)) return;
        put(b, { type: 'timeline', slots: years.map(y => ({ label: y, filled: seen.has(y) })) });
      });
    }
  }
  // 3. A share of a group ("1 of the 30 teams") -> a dot grid (real numbers).
  if (sig.share && !(onlyMissing && has('dotGrid', 'scatter'))) {
    const b = beats.find(x => plain(x.vo).includes(sig.share.text));
    if (b && (free(b) || b.module.type === 'statTiles')) {
      const fig = figuresOf(b.vo).find(f => f.value.includes('/'));
      put(b, { type: 'dotGrid', total: sig.share.total, groups: [{ n: sig.share.n, tone: 'blue', label: fig ? fig.label : '' }] });
    }
  }
  // 4. One that stands alone -> the field with one dot apart. When the script
  // describes the plot ("one dot sits all alone in the corner") the scatter
  // goes on those words (and stays on the next line about the dot), even
  // beside a dot grid; otherwise only when there is no dot grid.
  const hookVo = beats[0] ? beats[0].vo : '';
  if (sig.outlier && !has('scatter')) {
    const plotAt = beats.findIndex(x => SIG.plot.test(plain(x.vo)) && SIG.outlier.test(plain(x.vo)));
    if (plotAt >= 0 && !(onlyMissing && has('dotGrid'))) {
      const m = scatterFor(beats[plotAt].vo, { person, teamName, hook: hookVo });
      [beats[plotAt], beats[plotAt + 1]].forEach((b, k) => { if (m && free(b) && (k === 0 || /\bdot\b/i.test(plain(b.vo)))) put(b, m); });
    } else if (!has('dotGrid')) {
      const at = beats.findIndex(x => SIG.outlier.test(plain(x.vo)));
      const b = [beats[at], beats[at + 1], beats[at - 1], beats[0]].find(free);
      if (b) put(b, scatterFor(b.vo, { person, teamName, hook: hookVo }));
    }
  }
  if (onlyMissing) return plan;
  // 5. Ranks ("27th in the league", "#1") -> a "?" that flips to the rank.
  beats.forEach(b => {
    if (!free(b)) return;
    const m = plain(b.vo).match(/#(\d{1,2})\b|\b(\d{1,2})(st|nd|rd|th) in (?:the )?(league|nfl|nba|mlb|nhl|wnba|country|nation|table|conference|division|standings)\b/i);
    if (m) put(b, { type: 'reveal', from: '?', to: m[1] ? `#${m[1]}` : `${m[2]}${m[3].toUpperCase()}`, label: m[1] ? 'RANK' : `IN THE ${m[4].toUpperCase()}` });
  });
  // 6. A final score between two named teams ("beat the Eagles 34-31").
  beats.forEach(b => {
    if (!free(b)) return;
    const vo = plain(b.vo);
    const score = vo.match(/\b(\d{1,3})-(\d{1,3})\b/);
    if (!score || !/\b(?:beat|beats|over|topped|edged|defeated|won|lost to|fell to)\b/i.test(vo)) return;
    const teams = SPORT().teamsNamed(vo).map(h => h.team.short).filter((x, i, a) => a.indexOf(x) === i);
    if (teams.length !== 2) return;
    const order = teams.map(x => vo.indexOf(x));
    const [first, second] = order[0] <= order[1] ? teams : [teams[1], teams[0]];
    const lost = /\b(?:lost to|fell to)\b/i.test(vo);
    const hi = Math.max(+score[1], +score[2]); const lo = Math.min(+score[1], +score[2]);
    put(b, { type: 'scoreboard', rows: [{ team: first, value: String(lost ? lo : hi) }, { team: second, value: String(lost ? hi : lo) }] });
  });
  // 7. A month and a year ("November 1960") -> a calendar page.
  beats.forEach(b => {
    if (!free(b)) return;
    const m = plain(b.vo).match(SIG.monthYear);
    if (m) put(b, { type: 'calendar', month: m[1], year: m[2] });
  });
  // 8. The recipe's flavour. Breakdown / Outlier land a payoff: the last
  // chapter's single stat flips from "?" (even variants). Odd variants show a
  // before / after as bars instead of a compare card.
  if (['breakdown', 'outlier'].includes(pick.recipe) && pick.variant % 2 === 0 && !has('reveal') && plan.chapters.length > 1) {
    const last = plan.chapters[plan.chapters.length - 1].beats.slice().reverse().find(b => b.module && b.module.type === 'statTiles' && b.module.tiles.length === 1);
    if (last) { const tile = last.module.tiles[0]; put(last, { type: 'reveal', from: '?', to: tile.value, label: tile.label }); }
  }
  if (pick.variant % 2 === 1) {
    beats.forEach(b => {
      if (!b.module || b.module.type !== 'compare') return;
      const a = numOf(b.module.from.value); const z = numOf(b.module.to.value);
      if (!Number.isFinite(a) || !Number.isFinite(z)) return;
      const pct = /%/.test(b.module.from.value) && /%/.test(b.module.to.value);
      put(b, { type: 'bars', rows: [{ label: b.module.from.label || 'BEFORE', value: a, tone: 'ink' }, { label: b.module.to.label || 'AFTER', value: z, tone: 'blue' }], ...(pct ? { unit: '%' } : {}) });
    });
  }
  return plan;
}
// plan.treatment: what the AI (or code) planned and why, for the UI's "What
// the AI planned and why". modules = the module types the reel uses, in
// order; elements = everything else on screen (press windows, name cards...).
const MODULE_WORDS = { scoreboard: 'a scoreboard', bars: 'bars', numberLine: 'a number line', dotGrid: 'a dot grid', scatter: 'a scatter of the field', wl: 'a win-loss strip', rankList: 'a rank list', statTiles: 'stat tiles', reveal: 'a payoff reveal', compare: 'before-and-after cards', tally: 'tally marks', calendar: 'a calendar page', timeline: 'a timeline', playDiagram: 'a play diagram', flow: 'a flow chart', checklist: 'a checklist', quote: 'quotes on screen', lineChart: 'a line chart' };
const listWords = xs => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
function treatmentParts(plan) {
  const beats = (plan.chapters || []).flatMap(c => c.beats || []);
  const modules = [];
  beats.forEach(b => { if (b.module && b.module.type && !modules.includes(b.module.type)) modules.push(b.module.type); });
  const elements = [];
  const add = x => { if (!elements.includes(x)) elements.push(x); };
  beats.forEach(b => {
    const k = b.media && b.media.kind;
    if (k === 'clip') add('clip'); if (k === 'presser') add('pressWindow'); if (k === 'photo') add('photo'); if (k === 'cards') add('nameCards'); if (k === 'cutout') add('cutout');
    if (b.stamp) add('stamp'); if (b.tag) add('tag');
  });
  if ((plan.chapters || []).some(c => c.marker && typeof c.marker === 'object' && c.marker.kind === 'countdown')) add('countdown');
  if ((plan.chapters || []).some(c => c.marker && typeof c.marker === 'object' && c.marker.kind === 'progress')) add('progress');
  if (plan.close && plan.close.kind === 'yourCall') add('yourCall');
  return { modules, elements, beats };
}
function codeSummary(plan, { recipe, reelSubject = '', teamName = '', signals = {} }) {
  const { modules, elements } = treatmentParts(plan);
  const hookVo = plan.chapters && plan.chapters[0] && plan.chapters[0].beats[0] ? plan.chapters[0].beats[0].vo : '';
  const hookName = properName(hookVo);
  const hookPerson = hookName && !isTeamName(hookName) && !(teamName && squash(teamName).includes(squash(hookName))) ? hookName : '';
  // A team stands in for the subject only where it reads right (an outlier
  // team, a club under pressure); an argument names a person or no one.
  const who = hookPerson || (recipe === 'hotseat' ? signals.person : '') || (recipe === 'casefile' ? '' : teamName) || '';
  const n = Math.max(1, (plan.chapters || []).length - 1);
  const parts = n === 1 ? 'one chapter' : `${['', 'one', 'two', 'three', 'four', 'five'][n] || n} chapters`;
  const lead = modules.filter(t => MODULE_WORDS[t]).slice(0, 2).map(t => MODULE_WORDS[t]);
  const scrap = plan.skin === 'scrapbook' ? ' on a scrapbook' : '';
  let s;
  if (recipe === 'hotseat') s = `${who || 'A person'} ${signals.pressure || signals.heat ? 'under pressure' : 'in the spotlight'}, told through ${elements.includes('pressWindow') ? 'press-conference windows' : 'clips'}${modules.includes('timeline') ? ', a timeline of the seasons' : ''} and a fan vote${scrap}.`;
  else if (recipe === 'outlier') s = `${who || 'One subject'} against the field: ${modules.includes('scatter') ? 'a scatter where one dot sits alone' : modules.includes('dotGrid') ? 'a dot grid of the whole group' : 'the numbers side by side'}, then the figures that prove it${scrap}.`;
  else if (recipe === 'casefile') s = `An argument${who ? ` about ${who}` : ''} built as ${elements.includes('countdown') ? 'a countdown of reasons' : 'a case with evidence'}${scrap}, closed by a fan vote.`;
  else s = `A ${signals.game >= 2 ? 'game' : 'story'} told in ${parts}${scrap}${lead.length ? `, with ${listWords(lead)} building as each point lands` : ''}.`;
  return str(s, 180);
}
function codeWhy(plan, { recipe, signals = {} }) {
  const { modules, elements } = treatmentParts(plan);
  const reasons = [];
  const add = (ok, text, first = false) => { if (ok) { if (first) reasons.unshift(text); else reasons.push(text); } };
  add(signals.pressure > 0 || (recipe === 'hotseat' && signals.heat > 0), 'The script is about a person under pressure, so the people involved speak from press windows.', recipe === 'hotseat');
  add(elements.includes('pressWindow') && !(signals.pressure > 0), 'It quotes someone, so they speak from a press window with the words on screen.');
  add(modules.includes('scatter'), 'It says one stands apart from everyone else, so the field is drawn with one dot alone.', recipe === 'outlier');
  add(modules.includes('dotGrid'), 'It gives a share of a group, so a dot grid fills in.', recipe === 'outlier' && !modules.includes('scatter'));
  add(elements.includes('countdown'), 'It argues a case point by point, so the reasons count down.', recipe === 'casefile');
  add(modules.includes('timeline'), 'It names several seasons, so they fill in on a timeline.');
  add(modules.includes('compare') || modules.includes('bars'), 'It compares numbers, so they build side by side.');
  add(modules.includes('scoreboard') || (recipe === 'breakdown' && signals.game >= 2), 'It walks through a game, so each turn gets its own chapter and clip.', recipe === 'breakdown');
  add(modules.includes('reveal'), 'It builds to a number, so the number is held back and revealed.');
  add(signals.endsQuestion, 'It ends on a question, so fans vote on the two sides.');
  add(plan.skin === 'scrapbook' && recipe !== 'casefile', 'A scrapbook look gives the argument a hand-made, evidence-board feel.');
  if (!reasons.length) reasons.push('The script states its point line by line, so each line gets its own picture and number.');
  return [...new Set(reasons)].slice(0, 2);
}
// Sanitise a treatment (from the model, a client, or a saved reel).
function cleanTreatment(raw, { set = null } = {}) {
  const t = raw && typeof raw === 'object' ? raw : null;
  if (!t) return null;
  const okText = v => v && !(set && unsourced([v], set).length) && !RULES.BANNED.some(r => r.re.test(v));
  const summary = str(t.summary, 180);
  const why = list(Array.isArray(t.why) ? t.why : (t.why ? [t.why] : []), 2).map(x => str(x, 140)).filter(okText);
  return {
    summary: okText(summary) ? summary : '',
    why,
    skin: SKINS.includes(t.skin) ? t.skin : 'clean',
    modules: list(t.modules, 18).filter(x => MODULE_TYPES.includes(x)),
    ...(Array.isArray(t.elements) ? { elements: list(t.elements, 12).map(x => str(x, 16)).filter(Boolean) } : {}),
    pace: PACES.includes(t.pace) ? t.pace : 'steady',
    lengthSec: Math.max(0, Math.min(600, Math.round(Number(t.lengthSec) || 0))),
    recipe: V4_IDS.includes(t.recipe) ? t.recipe : 'breakdown',
    marker: MARKER_KINDS.includes(t.marker) ? t.marker : 'numbered',
    variant: Math.max(0, Math.min(9, Math.round(Number(t.variant) || 0))),
    source: ['director', 'code'].includes(t.source) ? t.source : 'code',
  };
}
function buildTreatment(plan, { pick, source = 'code', summary = '', why = [], recipe = '', marker = '', pace = '', reelSubject = '', teamName = '' }) {
  const r = V4_IDS.includes(recipe) ? recipe : pick.recipe;
  const { modules, elements } = treatmentParts(plan);
  const ctx = { recipe: r, reelSubject, teamName: teamName || (plan.team && plan.team.name) || '', signals: pick.signals };
  return {
    summary: summary || codeSummary(plan, ctx),
    why: why && why.length ? why.slice(0, 2) : codeWhy(plan, ctx),
    skin: plan.skin,
    modules, elements,
    pace: PACES.includes(pace) ? pace : pick.pace,
    lengthSec: plan.pacing ? plan.pacing.estSec : pick.signals.estSec,
    recipe: r,
    marker: MARKER_KINDS.includes(marker) ? marker : pick.marker,
    variant: pick.variant,
    source,
  };
}
// How alike two treatments are (0-1): a "different treatment" must differ.
function treatmentOverlap(a, b) {
  if (!a || !b) return 0;
  const A = new Set(a.modules || []); const B = new Set(b.modules || []);
  const inter = [...A].filter(x => B.has(x)).length;
  const jac = A.size || B.size ? inter / new Set([...A, ...B]).size : 1;
  return (a.recipe === b.recipe ? 0.35 : 0) + (a.skin === b.skin ? 0.15 : 0) + 0.5 * jac;
}

// ─── Reference reels: structure-only few-shot ────────────────────────────
// QA writes scripts/fixtures/reels4/reference-plans.json; only the SHAPE of
// each plan reaches the prompt (media kinds, module types, stamps, markers),
// never its words. These built-in shapes stand in until that file exists.
const BUILTIN_SHAPES = [
  { name: 'Rams "1 in 100 teams"', esStyle: 'outlier', chapters: [['clip+scatter'], ['cards+tag', 'clip+bars'], ['clip+reveal+tag', 'none+scoreboard'], ['photo+compare+stamp']], close: 'yourCall' },
  { name: 'Dallas "blew a 21-point lead"', esStyle: 'breakdown', chapters: [['clip+scoreboard+tag'], ['clip+statTiles+stamp', 'clip+numberLine'], ['clip+playDiagram+stamp', 'clip+compare'], ['clip+reveal', 'none+rankList+stamp']], close: 'yourCall' },
  { name: 'Kittle "shouldn\'t be this good"', esStyle: 'outlier', chapters: [['clip+quote'], ['none+dotGrid', 'none+lineChart+stamp'], ['photo+statTiles+tag', 'clip+bars+stamp'], ['clip+wl', 'none+dotGrid+stamp']], close: 'yourCall' },
  { name: 'Rodgers "who should call"', esStyle: 'casefile', chapters: [['cutout+quote'], ['cards+statTiles+stamp'], ['photo+tally', 'cutout+rankList'], ['none+flow', 'none+checklist']], close: 'yourCall' },
  { name: 'Chiefs "shortest throw"', esStyle: 'casefile', chapters: [['clip+rankList'], ['cutout+playDiagram'], ['clip+calendar+stamp', 'none+dotGrid'], ['photo+checklist']], close: 'yourCall' },
  { name: 'Ravens "the perfect cover"', esStyle: 'hotseat', chapters: [['presser+tag'], ['presser+stamp', 'none+timeline'], ['clip+statTiles', 'presser+stamp'], ['clip+compare']], close: 'yourCall' },
];
let referencePlans = null;
function setReferencePlans(plans) { referencePlans = plans; cachedSystem = null; }
function loadReferencePlans() {
  if (referencePlans) return referencePlans;
  try {
    const file = path.join(__dirname, '../../scripts/fixtures/reels4/reference-plans.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    referencePlans = Array.isArray(data) ? data : (Array.isArray(data.plans) ? data.plans : Object.values(data || {}));
  } catch { referencePlans = []; }
  return referencePlans;
}
// A plan v4 -> its shape: no words survive (structure only).
function structureOf(plan) {
  const p = plan && typeof plan === 'object' ? (plan.plan && plan.plan.chapters ? plan.plan : plan) : {};
  const chapters = list(p.chapters, 6).map(c => list(c && c.beats, 5).map(b => [
    b && b.media && MEDIA_KINDS.includes(b.media.kind) ? b.media.kind : 'none',
    b && b.module && MODULE_TYPES.includes(b.module.type) ? b.module.type : '',
    b && b.stamp ? 'stamp' : '', b && b.tag ? 'tag' : '',
  ].filter(Boolean).join('+')));
  return { name: str(p.name || p.id || '', 40).replace(/[^A-Za-z0-9 "'-]/g, '') || 'reference', esStyle: v4StyleOf(p.esStyle), chapters, close: p.close && p.close.kind === 'endcard' ? 'endcard' : 'yourCall' };
}
function referenceShapes() {
  const fromQa = loadReferencePlans().map(structureOf).filter(s => s.chapters.length >= 2);
  return fromQa.length ? fromQa : BUILTIN_SHAPES;
}
const shapeLine = s => `- ${s.esStyle}: ${s.chapters.map((c, i) => `ch${i}[${c.join(', ')}]`).join(' ')} close:${s.close}`;

// ─── Prompt ──────────────────────────────────────────────────────────────
// The system prompt is stable text (cached by the Gateway): the full Reels
// Studio context, the director's job, the output schema, the rules and a
// self-check. Everything per request (style, length, script, sources,
// lessons, editor note) goes in the user message.
let cachedSystem = null;
const DIRECTOR_SCHEMA = '{"title":"short reel title, no numbers unless in the script","team":"the main team, exactly as in the script, or \\"\\"","treatment":{"summary":"one plain sentence on how this reel is told, e.g. A comeback story told as a timeline with one big payoff stat","why":["1-2 short reasons tied to the script\'s own words"],"recipe":"breakdown|casefile|outlier|hotseat (the closest recipe; you may blend)","skin":"clean|scrapbook|clay","marker":"numbered|countdown|progress","pace":"fast|steady|calm","format":"hype|news|breakdown"},"chapters":[{"label":"THE RUN (1-2 words; empty for the hook)","headline":"DALLAS BLEW A *21-POINT* LEAD","tone":"blue|red","pace":"fast|steady|calm","beats":[{"start":0,"why":"<= 12 words: what this beat shows and why","edit":{"transition":"slab|cut|whip|match|zoomPunch|clayPop","camera":"push|pull|panToFace|punchIn|speedRamp","layout":"full|card|split"},"media":{"kind":"clip|presser|photo|cards|cutout|none","subject":{"type":"player|team|moment|game","name":"Dak Prescott","team":"Dallas Cowboys","date":"","moment":"the 4th-and-1 sack"},"label":"COWBOYS BALL","cards":[{"name":"","tag":"","sticker":"OUT"}]},"module":{"type":"...","...":"exact fields below"},"stamp":{"text":"BAD CALL","tone":"red|blue","at":"media|module"},"tag":{"text":"59-YD FG · 0:02 LEFT","tone":"red|blue|ink"},"rehook":"only on the re-hook beat near 40%: 2-5 words, e.g. BUT HERE\'S THE CATCH"}]}],"close":{"prompt":"COWBOYS FANS: YOUR CALL","options":[{"text":"RED SIDE"},{"text":"BLUE SIDE"}],"comment":"COMMENT: WHO\'S TO BLAME?"},"scriptNotes":["optional script suggestion for the editor; never applied"]}';
function v4System() {
  if (cachedSystem) return cachedSystem;
  cachedSystem = [
    'You are the ES Reels director: the best short-form sports video producer at EssentiallySports. You plan everything the viewer SEES in a 9:16 breakdown reel while the editor\'s voiceover plays.',
    CTX.reelsContext({ spec: MODULE_SPEC }),
    [
      'YOUR JOB:',
      'The script comes as numbered SEGMENTS (s0, s1, ...), each with its word count. You decide:',
      '0. The TREATMENT. Editors do not pick a style or a length: you read the whole script and the sources and decide how this reel is best told: its structure and chapters, the module each line needs, clip vs photo vs data per beat, the skin (clean = white cards on light paper; scrapbook = graph paper, tape, Polaroids, chalk, for arguments, rankings and history; clay = a soft 3D clay world of puffy data, type and props, real players still in real clips, for light explainers, rankings and what-if stories, NEVER for injuries, deaths, legal trouble or other serious news), the chapter marker (numbered "1 · THE RUN" for a story in parts; a 3·2·1 countdown when the script gives reasons or ranks; progress chips for a person under pressure) and the pace. The RECIPES above are vocabularies, not boxes: blend them whenever the words ask for it (a game breakdown can put a quote in a press window, show the one stat nobody else has as a dot alone in a scatter, and fill in the seasons it names on a timeline). The length is the script\'s own (about 160 words a minute). Write treatment.summary as one plain sentence an editor understands, and treatment.why as 1-2 short reasons tied to the script\'s words. Plan exactly what the treatment says.',
      '1. Chapters and beats. Each beat starts at a segment ("start": its index). Starts strictly increase, the first beat starts at 0, and together the beats cover every segment (a beat runs until the next beat\'s start). The hook chapter is ONE beat: the claim or contradiction. Then the requested number of chapters, each one idea, 1-4 beats of 3-8 s (8-22 words).',
      '2. A headline per chapter that states its point (not a topic label): 2-7 words, CAPS, one *marked* word, the hook\'s headline is the reel\'s promise. A marker label (1-2 words) for every chapter after the hook.',
      '3. Per beat, the media: the kind that fits the words and the subject it must show, named exactly as in the script. VIDEO FIRST: when the sport has clip search, at least half the beats are a clip or presser. Prefer a clip whenever the words describe a play, a game moment or a run of games, and for data beats too: the clip of that player or team plays under the module (clip + module beats a module alone). Presser when they are about what someone said; photo/cutout/cards only for a person or two when no play or game is described; none only when no clip can show the beat (a field-wide dot grid or scatter).',
      '4. Per beat, at most one module that PROVES the beat\'s claim with that beat\'s own figures (see MODULES), chosen by what that line says, from any recipe. Keep one module type across a chapter while the data continues so it morphs. Fill every field the shape needs; leave the module out rather than guess. A scatter or dot grid for an outlier puts the subject AS the outlier: alone, off the trend, in a corner, never on the line.',
      '5. Stamps on punchlines (at most one per chapter) and tags for event details or framing ("RUMOR", "4TH & 1"). On-screen words are US English (rumor, defense, center, favorite) and US league terms (game not match, playoffs, head coach).',
      '6. The close: the two real sides of the script\'s argument as short vote buttons (red first, blue second), the fans prompt "<TEAM> FANS: YOUR CALL", a comment prompt.',
      '7. THE EDIT (you choose it; there are no styles). Per beat "edit": transition = how this beat arrives (on a chapter\'s first beat it is the move between chapters: slab = the blue slab wipe, cut = a hard cut on the beat, whip = a whip pan, match = the zones hold and the picture dissolves, zoomPunch = a punch to a white flash, clayPop = the frame pops like clay; on any other beat it is an accent on the morph: match = a plain morph, whip / zoomPunch / clayPop = a 400 ms hit; never slab inside a chapter); camera = the move on the picture (push in, pull out, panToFace from the centre to the face, punchIn = a snap in on the stat or the face, speedRamp = a clip slows through the key moment); layout = full (a full-bleed clip, no module), card (the window, with a module when there is one), split (picture and a compact module share the frame: statTiles, compare, wl, timeline, quote, scoreboard, bars). Per chapter "pace": fast (hype, a run of plays), steady, calm (a serious turn). Vary it: at least 3 camera moves and 2 chapter transitions across a reel, a speedRamp on the play that matters, a punchIn on the payoff number; never the same move on every beat.',
      '8. THE FLOW FOR US FANS: the HOOK lands in the first 2-3 s: open cold on the best clip moment, or lead with the number or the question (the hook headline is on screen from the first frame). A RE-HOOK near 40% of the script: an open loop on screen in that beat\'s "rehook" ("BUT HERE\'S THE CATCH", "IT GETS WORSE") so viewers stay for the payoff. ONE idea per chapter, each payoff proven by a module. The CLOSE is the fans\' call. treatment.format: hype or news (lands at 30-60 s) or breakdown (80-100 s); the script\'s length is its own (never cut or padded): if it reads outside its band, say so in scriptNotes.',
      '',
      `Return ONE JSON object only (no prose, no code fences), compact, exactly this schema:\n${DIRECTOR_SCHEMA}`,
      'Keep it compact (it must fit the output budget): no whitespace, omit any field you leave empty, omit "why", and omit an "edit" field you leave to the default.',
      '',
      'BEFORE YOU ANSWER, CHECK: the treatment block is filled and the plan does what it says (skin, marker, modules); starts increase from 0 and cover the script; the hook is one beat; the chapter count fits the length; every beat has media that is not "none" or a module; at least half the beats are a clip or presser when the sport has clip search (data beats keep the clip under the module); the hook is a clip moment or the number; a re-hook near 40%; edits vary (3+ camera moves, 2+ chapter transitions); on-screen words in US English; every number on screen is in the script or sources (spelled-out numbers in the script count); every quote is word for word; every name is spelled as in the script; one *marked* word per headline; at most one stamp per chapter.',
    ].join('\n'),
    'REFERENCE SHAPES (media+module+stamp/tag per beat, per chapter, from the reels above):',
    ...referenceShapes().map(shapeLine),
  ].join('\n\n');
  return cachedSystem;
}
function lessonsLines(lessons) { return CTX.lessonsBlock(lessons); }
// The current plan as the model's own schema (starts, full modules), for revise.
function planAsReply(plan, segs) {
  if (!plan || !Array.isArray(plan.chapters)) return null;
  const segStarts = [];
  let acc = 0;
  segs.forEach(s => { segStarts.push(acc); acc += words(s).length; });
  let pos = 0;
  // The segment a beat starts in (by word position; the nearest at or before it).
  const startOf = vo => { let best = 0; segStarts.forEach((w, i) => { if (w <= pos) best = i; }); pos += words(vo).length; return best; };
  return {
    title: plan.title || '', team: plan.team && plan.team.name ? plan.team.name : '',
    chapters: plan.chapters.map(c => ({
      label: typeof c.marker === 'string' ? c.marker.replace(/^\d+\s*·\s*/, '') : '', headline: c.headline, tone: c.tone, ...(c.pace ? { pace: c.pace } : {}),
      beats: (c.beats || []).map(b => ({ start: startOf(b.vo || ''), media: b.media || { kind: 'none' }, ...(b.module ? { module: b.module } : {}), ...(b.stamp ? { stamp: b.stamp } : {}), ...(b.tag ? { tag: b.tag } : {}), ...(b.transition || b.camera || b.layout ? { edit: { ...(b.transition ? { transition: b.transition } : {}), ...(b.camera ? { camera: b.camera } : {}), ...(b.layout ? { layout: b.layout } : {}) } } : {}), ...(b.rehook && b.tag ? { rehook: b.tag.text } : {}) })),
    })),
    close: plan.close || null,
  };
}
// What code read in the script, for the director (hints; it decides).
function signalLines(sig) {
  const out = [];
  if (sig.quote) out.push('quotes or reports what someone said');
  if (sig.pressure) out.push('a person or a job is under pressure');
  if (sig.years.length >= 2) out.push(`names the seasons ${sig.years.slice(0, 8).join(', ')}`);
  if (sig.outlier) out.push('says one player or team stands alone');
  if (sig.share) out.push(`gives a share of a group ("${sig.share.text}")`);
  if (sig.rank) out.push('ranks players or teams');
  if (sig.cues >= 2) out.push('counts its own parts ("number three", "chapter one")');
  if (sig.argument) out.push('argues a case');
  if (sig.game >= 2) out.push('walks through a game');
  if (sig.compare) out.push('compares numbers');
  if (sig.history) out.push('reaches back to a date in history');
  if (sig.endsQuestion) out.push('ends on a question to the fans');
  return out;
}
const treatmentLine = t => (t ? `${t.summary || ''} (recipe ${t.recipe}, ${t.skin} skin, ${t.marker} markers, modules: ${(t.modules || []).join(', ') || 'none'})` : '');
// auto: { pick, variant, avoid, keep, hint } (no style: the director decides
// the treatment). Without auto the old fixed-style request (old saved reels).
function directorRequestV4({ segs, read, styleId, length, steer = '', lessons = [], current = null, auto = null }) {
  const L = lengthOf(auto ? 'auto' : length, segs.join(' '));
  const pace = pacingOf(segs.join(' '), L.id);
  const fit = pace.fit === 'ok' ? '' : ` It reads ${pace.fit === 'long' ? 'longer' : 'shorter'} than ${L.label} (${L.range[0]}-${L.range[1]} s): keep every word anyway; mention it in scriptNotes.`;
  const sig = auto ? auto.pick.signals : null;
  const head = auto ? [
    'TREATMENT: nobody picked a style. Decide the treatment yourself from the script and sources (YOUR JOB 0) and return it in "treatment".',
    `CODE READ OF THE SCRIPT (hints only; you decide): ${signalLines(sig).join('; ') || 'a plain statement of a point'}. Closest recipe by code: ${auto.pick.recipe}.`,
    auto.hint ? `OLD-CLIENT HINT: the editor's page still sent the style "${auto.hint}". Treat it as a hint only; follow the script.` : '',
    auto.keep ? `CURRENT TREATMENT (keep it unless the editor note asks for something else): ${treatmentLine(auto.keep)}` : '',
    auto.variant > 0 ? `VARIANT ${auto.variant}: the editor asked for a genuinely DIFFERENT treatment of the same script.${auto.avoid ? ` The one before was: ${treatmentLine(auto.avoid)}.` : ''} Choose a different structure and different lead modules, and a different recipe or skin. Same words, same facts; only how it is told changes.` : '',
    `LENGTH: the script's own, about ${pace.estSec} s (${pace.words} words at ${WPM} wpm). The hook chapter (1 beat), then ${L.chapters[0]}-${L.chapters[1]} chapters of ${L.beatsPerChapter[0]}-${L.beatsPerChapter[1]} beats.${fit}`,
  ] : [
    `STYLE (chosen by the editor): ${styleId} (${V4_STYLES[styleId].label}, ${V4_STYLES[styleId].skin} skin). Favoured modules: ${V4_STYLES[styleId].prefer.join(', ')}. Plan in ${styleId}: treatment.recipe is "${styleId}", treatment.skin "${V4_STYLES[styleId].skin}".`,
    `LENGTH: ${L.label}, about ${L.sec} s. The hook chapter (1 beat), then ${L.chapters[0]}-${L.chapters[1]} chapters of ${L.beatsPerChapter[0]}-${L.beatsPerChapter[1]} beats. The script is ${pace.words} words (~${pace.estSec} s at ${WPM} wpm).${fit}`,
  ];
  return [
    ...head,
    read.sport ? `SPORT: ${String(read.sport).toUpperCase()}${hasClipSearch(read.sport) ? ` (clip search available: VIDEO FIRST, at least ${Math.ceil(Math.max(1, segs.length) * VIDEO_SHARE) > 1 ? 'half the beats' : 'one beat'} a clip or presser)` : ' (no clip search: lean on photos and modules, still ask for one clip)'}` : 'SPORT: not detected (clip search may not run: lean on photos and modules, still ask for one clip)',
    read.team ? `TEAM (guessed by code from the words; use the script's main team if this is wrong): ${read.team.name}` : '',
    lessonsLines(lessons),
    steer ? `EDITOR NOTE (do this): ${str(steer, 400)}` : '',
    current ? `CURRENT PLAN (the editor's reel now; keep everything the note does not ask to change, exactly):\n${JSON.stringify(current).slice(0, 16000)}` : '',
    'SCRIPT SEGMENTS (read word for word; you only choose where beats start):',
    ...segs.map((s, i) => `s${i} (${words(s).length}w): ${s}`),
    'SOURCES (facts you may put on screen besides the script; may be empty):',
    '<<<', str(read.sources || '', 12000) || '(none)', '>>>',
  ].filter(Boolean).join('\n');
}

// ─── The edit, video first, the US-fan flow (2026-12-01, DIRECTOR lane) ──
// Owner: "no styles, the intelligence chooses the whole video edits and
// motions and video clips"; "serve US audience ... the videos should have
// correct flows". The director now chooses, per beat, the transition, the
// camera move and the layout, and per chapter the pace (whitelisted here,
// drawn by reel-es4.js as motion primitives on the 160/240/400/640 ms scale).
// Code then holds the house rules, whatever the model said:
//   video first   when the sport has clip search, at least half the beats
//                 are a clip or press conference; a data beat keeps its
//                 module over a clip (clip + module), not a module alone
//   hook          the first beat is a clip or carries the number (module);
//                 its headline is on screen from frame one (engine)
//   re-hook       an open loop on the beat nearest 40% of the words (a short
//                 on-screen line + a zoom-punch accent and a punch-in)
//   close         "<TEAM> FANS: YOUR CALL"
//   US English    on-screen words in US spelling and US league terms (the
//                 script itself is never changed: a note for the editor)
//   length        hype / news 30-60 s, breakdowns 80-100 s (the script's own
//                 length is kept: a note when it reads outside its band)
// The script is never touched: only where beats start and the edit change.
const TRANSITION_KINDS = ['slab', 'cut', 'whip', 'match', 'zoomPunch', 'clayPop'];
const CAMERA_MOVES = ['push', 'pull', 'panToFace', 'punchIn', 'speedRamp'];
const LAYOUT_CHOICES = ['full', 'card', 'split'];
const REEL_FORMATS = { hype: { label: 'hype', range: [30, 60] }, news: { label: 'news', range: [30, 60] }, breakdown: { label: 'breakdown', range: [80, 100] } };
const VIDEO_SHARE = 0.5; // planned share of beats that are a clip or presser (sports with clip search)
const READY_CLIP_SHARE = 0.4; // clip time share the page needs for Ready (reel-storyboard.js readiness)
const REHOOK_AT = 0.4;
// Modules that fit a split's data zone (392 px; the engine checks again).
const SPLIT_MODULES = ['statTiles', 'compare', 'wl', 'timeline', 'quote', 'scoreboard', 'bars'];
const VIDEO_KINDS = ['clip', 'presser'];
const clipSports = () => { try { return SPORT().CLIP_SPORTS || ['nfl', 'cfb', 'mlb']; } catch { return ['nfl', 'cfb', 'mlb']; } };
const hasClipSearch = sport => clipSports().includes(String(sport || '').toLowerCase());
const isVideo = b => Boolean(b && b.media && VIDEO_KINDS.includes(b.media.kind));
function videoShare(plan) {
  const all = (plan.chapters || []).flatMap(c => c.beats || []);
  return all.length ? all.filter(isVideo).length / all.length : 0;
}
// ─── US English and US league terms (on-screen words only) ──────────────
// [British, US]; whole words, any case (the case of the original is kept).
// Never a word that is also a name or part of one: centre (Rogers Centre,
// Bell Centre), grey (Grey Cup), tyre (Tyre Phillips), armour (Under Armour)
// are left alone; so is "play off" ("play off the bench").
const US_SPELLING = [
  ['rumour', 'rumor'], ['rumours', 'rumors'], ['colour', 'color'], ['colours', 'colors'], ['favourite', 'favorite'], ['favourites', 'favorites'],
  ['honour', 'honor'], ['honours', 'honors'], ['behaviour', 'behavior'], ['neighbour', 'neighbor'],
  ['defence', 'defense'], ['offence', 'offense'], ['metre', 'meter'], ['metres', 'meters'],
  ['programme', 'program'], ['analyse', 'analyze'], ['analysed', 'analyzed'], ['organise', 'organize'], ['organised', 'organized'],
  ['realise', 'realize'], ['realised', 'realized'], ['recognise', 'recognize'], ['recognised', 'recognized'], ['criticise', 'criticize'],
  ['criticised', 'criticized'], ['apologise', 'apologize'], ['apologised', 'apologized'], ['emphasise', 'emphasize'],
  ['travelled', 'traveled'], ['travelling', 'traveling'], ['cancelled', 'canceled'], ['fuelled', 'fueled'], ['modelled', 'modeled'],
  ['licence', 'license'], ['whilst', 'while'], ['amongst', 'among'],
  ['learnt', 'learned'], ['judgement', 'judgment'], ['sceptic', 'skeptic'], ['sceptical', 'skeptical'], ['manoeuvre', 'maneuver'],
  ['practise', 'practice'], ['practised', 'practiced'], ['catalogue', 'catalog'], ['jewellery', 'jewelry'],
];
// League terms: [British / soccer word, US word, sports it applies to ('' = every US league)].
const US_LEAGUES = ['nfl', 'cfb', 'mlb', 'nba', 'wnba', 'nhl', 'cbb'];
// Only words with one meaning: "match" (also a verb), "manager" ("general
// manager"; MLB managers), "kit" (a name), "play off" (a verb) are left to the prompt.
const US_TERMS = [
  ['fixture', 'game', ''], ['fixtures', 'games', ''], ['play-offs', 'playoffs', ''],
  ['american football', 'football', ''], ['goalkeeper', 'goalie', 'nhl'], ['goalkeepers', 'goalies', 'nhl'],
];
// Words that make the one before them part of a name (venues, trophies, events).
const NAME_SUFFIX = new Set(['cup', 'trophy', 'centre', 'center', 'arena', 'stadium', 'field', 'park', 'garden', 'gardens', 'dome', 'bowl', 'classic', 'series', 'award', 'memorial', 'open', 'games', 'invitational', 'championship']);
function keepCase(from, to) {
  if (from === from.toUpperCase()) return to.toUpperCase();
  if (from[0] === from[0].toUpperCase()) return to[0].toUpperCase() + to.slice(1);
  return to;
}
// usLint(text, sport, { keep }) -> { text (fixed), hits: [{ from, to, kind }] }.
// keep({ word, prev, next }) -> true leaves that occurrence as it is.
function usLint(text, sport = '', { keep = null } = {}) {
  let out = String(text == null ? '' : text);
  const hits = [];
  const sp = String(sport || '').toLowerCase();
  const swap = (from, to, kind) => {
    const re = new RegExp(`(^|[^A-Za-z])(${from.replace(/[-]/g, '-').replace(/ /g, '\\s+')})(?=$|[^A-Za-z])`, 'gi');
    out = out.replace(re, (m, pre, word, at, all) => {
      if (word.toLowerCase().replace(/\s+/g, ' ') === to.toLowerCase()) return m; // already US
      const before = all.slice(0, at + pre.length).match(/([A-Za-z][A-Za-z'’.-]*)[^A-Za-z]*$/);
      const after = all.slice(at + m.length).match(/^[^A-Za-z]*([A-Za-z][A-Za-z'’.-]*)/);
      if (keep && keep({ word, prev: before ? before[1] : '', next: after ? after[1] : '' })) return m;
      hits.push({ from: word, to: keepCase(word, to), kind });
      return pre + keepCase(word, to);
    });
  };
  US_SPELLING.forEach(([b, a]) => swap(b, a, 'spelling'));
  if (!sp || US_LEAGUES.includes(sp)) US_TERMS.forEach(([b, a, only]) => { if (!only || (sp && only.split(' ').includes(sp))) swap(b, a, 'league'); });
  return { text: out, hits };
}
// Words written with a capital in the middle of a sentence in the script or
// sources (names, venues, trophies): "Tyre", "Grey", "Centre", "Rogers".
function properWords(corpus) {
  const set = new Set();
  String(corpus || '').split(/(?<=[.!?:;\n])\s+/).forEach(sent => {
    sent.split(/\s+/).forEach((w, i) => { const c = w.replace(/^[^A-Za-z]+|[^A-Za-z'’]+$/g, ''); if (i > 0 && /^[A-Z][a-z]/.test(c)) set.add(c.toLowerCase()); });
  });
  return set;
}
// The on-screen guard: an occurrence is kept as it is when the word is in the
// script or sources at all (the voiceover / the editor's words stay verbatim),
// or it sits in a name (a capitalised name word or a venue/trophy word next to it).
function screenKeep(corpus) {
  const sq = squash(corpus);
  const names = properWords(corpus);
  const isName = w => Boolean(w) && (names.has(w.toLowerCase()) || NAME_SUFFIX.has(w.toLowerCase()));
  return ({ word, prev, next }) => sq.includes(` ${squash(word).trim()} `) || isName(prev) || isName(next) || names.has(word.toLowerCase());
}
// AI-written on-screen words (headline, stamps, tags, the media label, the
// close's options and comment) in US English. Never the voiceover, never a
// quote, never the title; never a word the script or sources use, never a name.
function usFixPlan(plan, { corpus = '' } = {}) {
  const sport = plan.sport || '';
  const keep = screenKeep(`${(plan.script && plan.script.text) || ''}\n${corpus}`);
  const hits = [];
  const fix = v => { if (typeof v !== 'string' || !v) return v; const r = usLint(v, sport, { keep }); hits.push(...r.hits); return r.text; };
  (plan.chapters || []).forEach(c => {
    c.headline = fix(c.headline);
    (c.beats || []).forEach(b => {
      if (b.stamp) b.stamp.text = fix(b.stamp.text);
      if (b.tag) b.tag.text = fix(b.tag.text);
      if (b.media && b.media.label) b.media.label = fix(b.media.label);
    });
  });
  if (plan.close) {
    plan.close.comment = fix(plan.close.comment);
    (plan.close.options || []).forEach(o => { o.text = fix(o.text); });
  }
  return hits;
}
// The script's own British spellings: a note for the editor (never applied;
// names in the script are not flagged).
function usScriptNotes(text, sport = '') {
  const names = properWords(text);
  const seen = new Set();
  return usLint(text, sport, { keep: ({ word, prev, next }) => names.has(word.toLowerCase()) || [prev, next].some(w => w && (names.has(w.toLowerCase()) || NAME_SUFFIX.has(w.toLowerCase()))) }).hits
    .filter(h => { const k = h.from.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3)
    .map(h => `US ${h.kind === 'league' ? 'term' : 'spelling'}: "${h.from}" reads as "${h.to}" for US fans (your script is never changed).`);
}
// ─── Length by format ────────────────────────────────────────────────────
function formatOf(raw, sig) {
  if (REEL_FORMATS[raw]) return raw;
  const s = sig || {};
  if ((s.game || 0) >= 2 || (s.cues || 0) >= 2 || (s.rank || 0) >= 1 || (s.estSec || 0) >= 70) return 'breakdown';
  if ((s.heat || 0) + (s.pressure || 0) >= 1 && (s.estSec || 0) < 70) return 'news';
  return (s.estSec || 0) < 60 ? 'hype' : 'breakdown';
}
function lengthNote(format, estSec) {
  const f = REEL_FORMATS[format];
  if (!f || !(estSec > 0)) return '';
  const [lo, hi] = f.range;
  if (estSec >= lo && estSec <= hi) return '';
  return `A ${f.label} reel lands best at ${lo}-${hi} s; this script reads in about ${estSec} s. The reel keeps your words as they are.`;
}
// ─── Per-beat edit: whitelisted, then fitted to what the beat shows ──────
// raw: the model's beat.edit ({ transition, camera, layout }) or nothing.
function shapeEdit(raw, beat, { first = false, hook = false } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const kind = beat.media && beat.media.kind ? beat.media.kind : 'none';
  let transition = TRANSITION_KINDS.includes(r.transition) ? r.transition : '';
  if (hook) transition = '';
  else if (!first && transition === 'slab') transition = 'match'; // the slab is a chapter move
  let camera = CAMERA_MOVES.includes(r.camera) ? r.camera : '';
  if (camera === 'speedRamp' && kind !== 'clip') camera = kind === 'presser' ? 'panToFace' : 'push';
  if (camera === 'panToFace' && !['clip', 'presser', 'photo', 'cutout'].includes(kind)) camera = beat.module ? 'punchIn' : 'push';
  let layout = LAYOUT_CHOICES.includes(r.layout) ? r.layout : '';
  if (layout === 'full' && !(VIDEO_KINDS.includes(kind) && !beat.module)) layout = '';
  if (layout === 'split' && !(kind !== 'none' && kind !== 'cards' && beat.module && SPLIT_MODULES.includes(beat.module.type))) layout = '';
  return { transition, camera, layout: layout === 'card' ? '' : layout };
}
function setEdit(beat, e) {
  ['transition', 'camera'].forEach(k => { if (e[k]) beat[k] = e[k]; else delete beat[k]; });
  if (e.layout) beat.layout = e.layout; else delete beat.layout;
}
const CHAPTER_MOVES = ['slab', 'whip', 'zoomPunch', 'match', 'slab', 'cut'];
const PLAY_WORDS = /\b(?:threw|throws?|ran|runs?|run|catch(?:es)?|caught|sack(?:ed|s)?|scor(?:ed|es|ing)|touchdowns?|interceptions?|picks?|homers?|home runs?|struck out|strikeouts?|dunk(?:ed|s)?|goal|drive|snap|kick(?:ed)?|returned|fumbled?|blitz(?:ed)?|swing|pitch(?:ed)?)\b/i;
// The default edit for whatever the model left out (onlyMissing) or for the
// code plan: chapter moves vary, the camera follows what the beat shows.
function defaultEdits(plan) {
  let k = 0;
  plan.chapters.forEach((ch, ci) => {
    ch.beats.forEach((b, bi) => {
      const kind = b.media && b.media.kind ? b.media.kind : 'none';
      if (ci > 0 && bi === 0 && !b.transition) b.transition = CHAPTER_MOVES[(ci - 1) % CHAPTER_MOVES.length];
      if (!b.camera) {
        if (kind === 'clip') b.camera = PLAY_WORDS.test(plain(b.vo)) && k % 2 === 1 ? 'speedRamp' : (b.module ? 'punchIn' : 'push');
        else if (kind === 'presser' || kind === 'photo' || kind === 'cutout') b.camera = k % 2 ? 'pull' : 'panToFace';
        else b.camera = b.module ? 'punchIn' : 'push';
        k += 1;
      }
    });
  });
}
// Video first: below VIDEO_SHARE (sports with clip search), beats become
// clips in this order: a data beat with no picture (its module stays, over
// the clip), a photo or cut-out whose words describe a play, then any other
// photo or cut-out. Name cards (two people side by side) are kept.
function videoFirst(plan, { issues = [], problems = null } = {}) {
  if (!hasClipSearch(plan.sport)) return 0;
  const all = plan.chapters.flatMap(c => c.beats);
  if (!all.length) return 0;
  const need = Math.ceil(all.length * VIDEO_SHARE);
  let have = all.filter(isVideo).length;
  if (have >= need) return 0;
  // A repair turn only when far off (< 25%): code makes up the rest at $0.
  if (problems && have < all.length * 0.25) problems.push(`Video first: only ${have} of ${all.length} beats are a clip or presser; ${plan.sport.toUpperCase()} has clip search, so make at least ${need} of them clips (a data beat keeps its module over the clip).`);
  const order = [
    ...all.filter(b => (!b.media || b.media.kind === 'none') && b.module),
    ...all.filter(b => b.media && ['photo', 'cutout'].includes(b.media.kind) && PLAY_WORDS.test(plain(b.vo))),
    ...all.filter(b => b.media && ['photo', 'cutout'].includes(b.media.kind) && !PLAY_WORDS.test(plain(b.vo))),
  ];
  let changed = 0;
  for (const b of order) {
    if (have >= need) break;
    if (isVideo(b)) continue;
    const subject = (b.media && b.media.subject) || subjectFor(plan, b);
    b.media = { kind: 'clip', subject, ...(b.media && b.media.label ? { label: b.media.label } : {}) };
    if (b.camera === 'panToFace' || !b.camera) b.camera = b.module ? 'punchIn' : 'push';
    if (b.layout === 'full' && b.module) delete b.layout;
    delete b.captionLed;
    have += 1; changed += 1;
  }
  if (changed) issues.push(`Video first: ${changed} beat${changed > 1 ? 's' : ''} now ask${changed > 1 ? '' : 's'} for a clip.`);
  return changed;
}
// The beat nearest 40% of the words (never the hook).
function rehookIndex(plan) {
  const all = plan.chapters.flatMap(c => c.beats);
  const total = all.reduce((n, b) => n + words(b.vo).length, 0);
  if (all.length < 3 || !total) return -1;
  let acc = 0; let best = -1; let gap = Infinity;
  all.forEach((b, i) => { const at = acc / total; acc += words(b.vo).length; if (i === 0) return; const g = Math.abs(at - REHOOK_AT); if (g < gap) { gap = g; best = i; } });
  return best;
}
// rawText: the model's re-hook line (any beat). It moves to the beat near
// 40% if the model put it elsewhere; it is shaped like a tag (no unsourced
// numbers, no banned hype words, US English).
function applyRehook(plan, { rawText = '', set = null, corpus = '' } = {}) {
  const all = plan.chapters.flatMap(c => c.beats);
  all.forEach(b => { delete b.rehook; });
  const i = rehookIndex(plan);
  if (i < 0) return null;
  const b = all[i];
  b.rehook = true;
  const text = up(rawText, 28);
  const okText = text && !(set && unsourced([text], set).length) && !RULES.BANNED.some(r => r.re.test(text));
  if (okText && (!b.tag || b.tag.text === text)) b.tag = { text: usLint(text, plan.sport, { keep: screenKeep(`${(plan.script && plan.script.text) || ''}\n${corpus}`) }).text, tone: 'ink' };
  // No line from the model: the beat still gets the accent below (no repair turn for it, $0).
  // The accent: a zoom punch on the morph (a chapter's first beat keeps its chapter move) and a punch-in.
  const ch = plan.chapters.find(c => c.beats.includes(b));
  if (ch && ch.beats[0] !== b) b.transition = 'zoomPunch';
  if (!b.camera || b.camera === 'push') b.camera = 'punchIn';
  return b.id;
}
// The hook: a clip (cold open on the best moment) or the number on screen.
function shapeHook(plan, { problems = null } = {}) {
  const b = plan.chapters[0] && plan.chapters[0].beats[0];
  if (!b) return;
  if (isVideo(b) || b.module) return;
  if (problems) problems.push('The hook beat shows neither a clip nor the number: open cold on the best clip moment, or lead with the number (a module) in the first 2 seconds.');
  if (hasClipSearch(plan.sport)) { b.media = { kind: 'clip', subject: (b.media && b.media.subject) || subjectFor(plan, b) }; b.camera = 'punchIn'; }
}
// The close: "<TEAM> FANS: YOUR CALL" (the vote options stay the director's).
function fansClose(plan) {
  if (!plan.close || plan.close.kind !== 'yourCall') return;
  const team = plan.team && plan.team.name ? up(String(plan.team.name).split(' ').pop(), 14) : '';
  const want = team ? `${team} FANS: YOUR CALL` : 'FANS: YOUR CALL';
  if (!/\bFANS: YOUR CALL$/.test(plan.close.prompt || '')) plan.close.prompt = want;
}
// The whole pass, for the director's plan (raw: the model's flat beats, to
// read each beat's edit / rehook) and for the code plan (raw: none).
function directEdits(plan, { rawBeats = null, rawChapters = null, set = null, issues = [], problems = null, sig = null, rawFormat = '', corpus = '' } = {}) {
  const all = plan.chapters.flatMap(c => c.beats);
  let rehookText = '';
  plan.chapters.forEach((ch, ci) => {
    const rc = rawChapters ? rawChapters[ci] : null;
    if (rc && PACES.includes(rc.pace)) ch.pace = rc.pace;
    ch.beats.forEach((b, bi) => {
      const rb = rawBeats ? rawBeats.get(b) : null;
      setEdit(b, shapeEdit(rb && (rb.edit || rb), b, { first: bi === 0, hook: ci === 0 && bi === 0 }));
      if (rb && typeof rb.rehook === 'string' && !rehookText) rehookText = rb.rehook;
    });
  });
  videoFirst(plan, { issues, problems });
  shapeHook(plan, { problems: null }); // code fixes the hook; no repair turn for it
  defaultEdits(plan);
  applyRehook(plan, { rawText: rehookText, set, corpus });
  // An edit the model chose that no longer fits the media (after video first): fitted again.
  plan.chapters.forEach((ch, ci) => ch.beats.forEach((b, bi) => setEdit(b, shapeEdit({ transition: b.transition, camera: b.camera, layout: b.layout }, b, { first: bi === 0, hook: ci === 0 && bi === 0 }))));
  fansClose(plan);
  const hits = usFixPlan(plan, { corpus });
  if (hits.length) issues.push(`US English on screen: ${[...new Set(hits.map(h => `${h.from} -> ${h.to}`))].slice(0, 4).join(', ')}.`);
  const format = formatOf(rawFormat, sig);
  return { format, videoShare: videoShare(plan), beats: all.length };
}
function motionVariety(plan) {
  const all = plan.chapters.flatMap(c => c.beats);
  const moves = new Set(plan.chapters.slice(1).map(c => c.beats[0] && c.beats[0].transition).filter(Boolean));
  const cams = new Set(all.map(b => b.camera).filter(Boolean));
  return { transitions: moves.size, cameras: cams.size, accents: all.filter((b, i) => i > 0 && ['whip', 'zoomPunch', 'clayPop'].includes(b.transition)).length };
}

// ─── Validation ──────────────────────────────────────────────────────────
function extractJson(text) { return D()._test.extractJson(text); }
// auto: { pick, variant, avoid, keep } -> the model's treatment block decides
// the recipe, skin and markers (sanitised), the length is the script's own,
// and the signal checks replace the old per-style ones. Without auto: the
// old fixed style (old saved reels, direct callers).
function validateV4(parsed, { script, read, esStyle = 'breakdown', length = 'full', auto = null } = {}) {
  const text = normScript(script);
  const pRaw = parsed && typeof parsed === 'object' ? parsed : {};
  const tRaw = auto && pRaw.treatment && typeof pRaw.treatment === 'object' ? pRaw.treatment : null;
  const styleId = auto ? (tRaw && V4_IDS.includes(tRaw.recipe) ? tRaw.recipe : (auto.keep && V4_IDS.includes(auto.keep.recipe) ? auto.keep.recipe : auto.pick.recipe)) : v4StyleOf(esStyle);
  const markerKind = auto ? (tRaw && MARKER_KINDS.includes(tRaw.marker) ? tRaw.marker : (auto.keep && MARKER_KINDS.includes(auto.keep.marker) ? auto.keep.marker : RECIPE_MARKER[styleId])) : '';
  const skin0 = auto ? (tRaw && SKINS.includes(tRaw.skin) ? tRaw.skin : (auto.keep && SKINS.includes(auto.keep.skin) ? auto.keep.skin : V4_STYLES[styleId].skin)) : V4_STYLES[styleId].skin;
  // Clay is never the look of an injury or serious news, whatever the model said.
  const skin = skin0 === 'clay' && /\b(injur\w*|torn|tears?|surger\w*|died|death|dead|passed away|arrest\w*|charged|lawsuit|suspend\w*|abuse|crash\w*|concussion\w*|tragic|tragedy|ACL|Achilles)\b/i.test(text) ? 'clean' : skin0;
  const L = lengthOf(auto ? 'auto' : length, text);
  const segs = segmentScript(text);
  const issues = [];
  // problems: what the model got wrong, said to the model in the repair turn
  // (significant ones only; a dropped stamp is not worth a second call).
  const problems = [];
  let dropped = 0;
  const set = sourceNumbers(read.corpus);
  const corpusSq = squash(read.corpus);
  const teamName = str(parsed && parsed.team, 80) || (read.team && read.team.name) || '';
  const p = parsed && typeof parsed === 'object' ? parsed : {};
  // 1. Flatten the model's beats, keeping their chapter, then repair the
  // starts: strictly increasing, the first at 0. The vo is rebuilt from the
  // script, so it is the script word for word whatever the model said.
  const flat = [];
  list(p.chapters, 8).forEach((c, ci) => list(c && c.beats, 6).forEach(b => flat.push({ ci, c, b, start: Math.round(Number(b && b.start)) })));
  const kept = [];
  flat.forEach(x => {
    if (!Number.isFinite(x.start) || x.start < 0 || x.start >= segs.length) { dropped += 1; problems.push(`A beat had start ${JSON.stringify(x.b && x.b.start)}; starts are segment indexes 0-${segs.length - 1}.`); return; }
    const prev = kept[kept.length - 1];
    if (prev && x.start <= prev.start) { dropped += 1; issues.push(`A beat starting at s${x.start} overlapped the one before, so it was merged.`); problems.push(`A beat starts at s${x.start}, not after the beat before it (s${prev.start}); starts must strictly increase.`); return; }
    kept.push(x);
  });
  if (!kept.length || kept[0].start !== 0) {
    if (kept.length) { problems.push(`The first beat must start at s0 (it started at s${kept[0].start}).`); kept[0].start = 0; } else { issues.push('The model\'s beats did not fit the script.'); problems.push('No beat fitted the script: give chapters with beats whose "start" are segment indexes from 0.'); }
  }
  const chaptersOut = [];
  const rawBeats = new Map(); // DIRECTOR lane: each built beat -> the model's beat (its edit / rehook)
  let bn = 0;
  let modules = 0;
  kept.forEach((x, k) => {
    const end = k + 1 < kept.length ? kept[k + 1].start : segs.length;
    const vo = segs.slice(x.start, end).join(' ');
    bn += 1;
    const beat = { id: `b${bn}`, vo };
    const b = x.b || {};
    rawBeats.set(beat, b);
    let mod = shapeModule(b.module);
    if (b.module && b.module.type && !mod) { issues.push(`A ${str(b.module.type, 16)} module without its data was dropped.`); problems.push(MODULE_TYPES.includes(b.module.type) ? `Beat at s${x.start}: the ${b.module.type} module is missing required fields (shape: ${MODULE_SPEC[b.module.type]}).` : `Beat at s${x.start}: "${str(b.module.type, 20)}" is not a module type; use one of ${MODULE_TYPES.join(', ')}.`); dropped += 1; }
    if (mod) {
      const bad = unsourced(moduleClaims(mod), set);
      if (bad.length) { issues.push(`A ${mod.type} with ${bad.join(', ')} (not in the script or sources) was dropped.`); problems.push(`Beat at s${x.start}: the ${mod.type} shows ${bad.join(', ')}, which is not in the script or sources. Use only numbers written there, or another module.`); dropped += 1; mod = null; }
      else if (mod.type === 'quote' && !corpusSq.includes(squash(mod.text))) { issues.push('A quote that is not word for word in the sources was dropped.'); problems.push(`Beat at s${x.start}: the quote is not word for word in the script or sources; copy it exactly or drop it.`); dropped += 1; mod = null; }
      else if (mod.type === 'dotGrid' && mod.avatar && !corpusSq.includes(squash(mod.avatar))) delete mod.avatar;
    }
    if (mod) { beat.module = mod; modules += 1; }
    beat.media = shapeMedia(b.media, { read, team: teamName, vo });
    const askedName = b.media && b.media.subject && typeof b.media.subject === 'object' ? str(b.media.subject.name, 60) : '';
    if (askedName && beat.media.subject && squash(askedName) !== squash(beat.media.subject.name || '')) problems.push(`Beat at s${x.start}: the media subject "${askedName}" is not named in the script or sources; use a name exactly as written there.`);
    if (beat.media.kind === 'none' && !beat.module) { beat.media.kind = 'clip'; problems.push(`Beat at s${x.start}: media "none" needs a module (nothing would move).`); }
    if (beat.media.label && unsourced([beat.media.label], set).length) delete beat.media.label;
    const stamp = shapeStamp(b.stamp);
    if (stamp && !unsourced([stamp.text], set).length) beat.stamp = stamp;
    const tag = shapeTag(b.tag);
    if (tag && !unsourced([tag.text], set).length) beat.tag = tag;
    // Chapter: a new one when the model's chapter changes (the hook always alone first).
    const last = chaptersOut[chaptersOut.length - 1];
    if (!last || last.src !== x.ci) {
      chaptersOut.push({ src: x.ci, raw: x.c || {}, beats: [beat] });
    } else last.beats.push(beat);
  });
  // A beat that runs long (> 45 words) splits at a segment so the picture keeps moving.
  chaptersOut.forEach(ch => {
    const out = [];
    ch.beats.forEach(b => {
      const parts = segmentScript(b.vo);
      if (words(b.vo).length <= 45 || parts.length < 2) { out.push(b); return; }
      const half = Math.ceil(parts.length / 2);
      const head = { ...b, vo: parts.slice(0, half).join(' ') };
      if (rawBeats.has(b)) rawBeats.set(head, rawBeats.get(b)); // the model's edit / rehook ride on the first part
      out.push(head);
      out.push({ id: `${b.id}x`, vo: parts.slice(half).join(' '), media: { ...b.media } });
    });
    ch.beats = out;
  });
  // Too many chapters for the length: the extras join their neighbour.
  const maxCh = L.chapters[1] + 1;
  if (chaptersOut.length > maxCh) problems.push(`${chaptersOut.length - 1} chapters after the hook; ${L.label} takes ${L.chapters[0]}-${L.chapters[1]}.`);
  while (chaptersOut.length > maxCh) {
    const a = chaptersOut.pop();
    chaptersOut[chaptersOut.length - 1].beats.push(...a.beats);
    issues.push('Merged a chapter to fit the length.');
  }
  if (chaptersOut.length && chaptersOut.length < L.chapters[0] + 1 && segs.length >= 2 * (L.chapters[0] + 1)) problems.push(`Only ${Math.max(0, chaptersOut.length - 1)} chapter(s) after the hook; ${L.label} takes ${L.chapters[0]}-${L.chapters[1]}.`);
  if (chaptersOut[0] && chaptersOut[0].beats.length > 1 && chaptersOut.length > 1) problems.push(`The hook chapter has ${chaptersOut[0].beats.length} beats; it is one beat (the claim), the rest belong in chapter 1.`);
  // Ids in order; at most one stamp per chapter.
  let id = 0;
  chaptersOut.forEach(ch => { let stamped = false; ch.beats.forEach(b => { id += 1; b.id = `b${id}`; if (b.stamp) { if (stamped) delete b.stamp; stamped = true; } }); });
  const of = chaptersOut.length;
  const chapters = chaptersOut.map((ch, ci) => {
    const allVo = ch.beats.map(b => b.vo).join(' ');
    let headline = shapeHeadline(ch.raw.headline, headlineFromWords(allVo, ci === 0 ? 7 : 5));
    if (!plain(ch.raw.headline || '').trim()) problems.push(`Chapter ${ci + 1} has no headline.`);
    if (unsourced([headline], set).length) { issues.push(`Chapter ${ci + 1}'s headline had a number not in the script or sources, so it was rebuilt from the words.`); problems.push(`Chapter ${ci + 1}'s headline "${plain(headline)}" has a number not in the script or sources.`); headline = shapeHeadline('', headlineFromWords(allVo, 5)); }
    if (RULES.BANNED.some(rule => rule.re.test(plain(headline)))) { issues.push(`Chapter ${ci + 1}'s headline used banned wording.`); problems.push(`Chapter ${ci + 1}'s headline uses banned hype wording.`); headline = shapeHeadline('', headlineFromWords(allVo, 5)); }
    const out = { id: `c${ci + 1}`, headline, tone: ch.raw.tone === 'red' ? 'red' : 'blue', beats: ch.beats };
    const mk = markerFor(styleId, ci, of, ch.raw.label, markerKind);
    if (mk !== undefined) out.marker = mk;
    return out;
  });
  const lastSeg = segs[segs.length - 1] || '';
  const team = (teamName && D().teamInfo(teamName, read.sport)) || read.team || null;
  const plan = {
    v: 4, style: 'es', esStyle: styleId, skin, length: L.id,
    title: str(p.title, 120) || plain(chapters[0] ? chapters[0].headline : ''),
    sport: read.sport || '', team, chapters,
    close: shapeClose(p.close, { team: team ? team.name : '', sourceSet: set, question: /\?["”’]*$/.test(lastSeg) ? plain(lastSeg) : '' }),
    script: { text, locked: true },
    pacing: pacingOf(text, L.id),
  };
  if (unsourced([plan.title], set).length) plan.title = plain(chapters[0] ? chapters[0].headline : '');
  // Hot Seat's look (press windows, a timeline when years are named): told to
  // the model in the repair turn, and filled in by code if it still is not there.
  if (auto) {
    // The signals the script gives must show (told to the model in the repair
    // turn; whatever is still missing is filled in by code, onlyMissing).
    const sig = auto.pick.signals;
    const person = sig.person;
    const allBeats = plan.chapters.flatMap(c => c.beats);
    const hasMod = (...types) => allBeats.some(b => b.module && types.includes(b.module.type));
    if (!tRaw) problems.push('The "treatment" block is missing: decide the treatment (summary, why, recipe, skin, marker, pace) and plan what it says.');
    else if (!str(tRaw.summary, 180)) problems.push('treatment.summary is empty: one plain sentence on how this reel is told.');
    if (sig.quote && (person || allBeats.some(b => properName(b.vo))) && !allBeats.some(b => b.media && b.media.kind === 'presser')) problems.push('The script quotes or reports what someone said, but no beat is a press conference: put the speaker in a presser window on those beats (quote module with the exact words where they are quoted).');
    if (sig.years.length >= 2 && (sig.pressure || sig.heat || sig.history || sig.years.length >= 3) && !hasMod('timeline')) problems.push(`The script names ${sig.years.join(', ')}; show them as a timeline module that fills in across the chapter.`);
    if (sig.outlier && !hasMod('dotGrid', 'scatter')) problems.push(`The script says one stands alone ("${str((plain(text).match(SIG.outlier) || [''])[0], 40)}"): show the field with a dotGrid (when it gives "x of y") or a scatter with the subject alone in a corner.`);
    autoShape(plan, { pick: { ...auto.pick, recipe: styleId }, text, set, reelSubject: person, teamName: team ? team.name : '', onlyMissing: true });
    styleShape(plan, { styleId: 'breakdown', text, set, onlyMissing: true });
  } else if (styleId === 'hotseat') {
    const person = properName(text);
    const allBeats = plan.chapters.flatMap(c => c.beats);
    if (person && !isTeamName(person) && !allBeats.some(b => b.media && b.media.kind === 'presser')) problems.push(`Hot Seat: no beat is a press conference. Put ${person} (the person under pressure) in a presser window on the hook and on every beat about what someone said.`);
    const yrs = [...new Set(plain(text).match(/\b(?:19|20)\d\d\b/g) || [])];
    if (yrs.length >= 2 && !allBeats.some(b => b.module && b.module.type === 'timeline')) problems.push(`Hot Seat: the script names ${yrs.join(', ')}; show them as a timeline module that fills in across the chapter.`);
    styleShape(plan, { styleId, text, set, reelSubject: person, teamName: team ? team.name : '', onlyMissing: true });
  } else styleShape(plan, { styleId, text, set, onlyMissing: true });
  // DIRECTOR lane: the edit (transitions, camera, layout, pace), video first, the US-fan flow.
  const sigAll = auto ? auto.pick.signals : treatmentSignals(text);
  const direct = directEdits(plan, { rawBeats, rawChapters: chaptersOut.map(c => c.raw || {}), set, issues, problems, sig: sigAll, rawFormat: tRaw ? tRaw.format : '', corpus: read.corpus || '' });
  ensureMotion(plan, issues);
  plan.pacing.format = direct.format;
  plan.pacing.target = REEL_FORMATS[direct.format].range;
  const scriptNotes = [...list(p.scriptNotes, 4).map(n => str(n, 200)).filter(Boolean), lengthNote(direct.format, plan.pacing.estSec), ...usScriptNotes(text, read.sport)].filter(Boolean).slice(0, 6);
  // Weak: the model's structure did not hold, so Sonnet is asked (tier allowing).
  const nBeats = plan.chapters.reduce((n, c) => n + c.beats.length, 0);
  let weak = false;
  if (!kept.length || plan.chapters.length < Math.min(2, segs.length)) weak = true;
  if (modules === 0 && nBeats >= 3) { weak = true; issues.push('No chapter had a data module.'); problems.push('No beat has a module; most chapters need one that proves their claim.'); }
  if (dropped >= 3) weak = true;
  if (!p.chapters || !list(p.chapters, 8).some(c => list(c && c.beats, 6).some(b => b && b.media && ['clip', 'presser'].includes(b.media.kind)))) problems.push('No beat asks for a clip or presser; at least one must.');
  if (!auto && styleId === 'outlier' && !plan.chapters.some(c => c.beats.some(b => b.module && ['dotGrid', 'scatter'].includes(b.module.type)))) { issues.push('The Outlier works best with a dot grid or a scatter.'); if (/\b\d+\s+(?:of|out of)\s+\d+|\bevery\b|\bonly\b|\bnobody\b|\bno one\b|\b1 in \d+/i.test(text)) problems.push('The Outlier needs a dotGrid or scatter where the script gives a share or the field ("x of y", "only", "every"); add one with the script\'s numbers.'); }
  if (plan.pacing.fit !== 'ok') issues.push(`Your script reads in about ${plan.pacing.estSec} s; ${L.label} is ${L.range[0]}-${L.range[1]} s.`);
  if (auto) {
    const t = cleanTreatment(tRaw, { set });
    plan.treatment = buildTreatment(plan, { pick: { ...auto.pick, variant: auto.variant || 0 }, source: 'director', summary: t ? t.summary : '', why: t ? t.why : [], recipe: styleId, marker: markerKind, pace: t && tRaw && PACES.includes(tRaw.pace) ? t.pace : '' });
    plan.treatment.format = direct.format;
    if (auto.variant > 0 && auto.avoid && treatmentOverlap(plan.treatment, auto.avoid) >= 0.75) problems.push(`VARIANT: this treatment is almost the same as the one before (${treatmentLine(auto.avoid)}). Tell it differently: another structure, other lead modules, another recipe or skin.`);
  }
  return { plan, issues, problems: [...new Set(problems)], dropped, weak, scriptNotes, styleFit: str(p.styleFit, 160) };
}
// Assert: the beats read the script word for word, in order.
function voMatchesScript(plan) {
  const want = plan && plan.script && plan.script.text;
  if (!want) return true;
  const got = (plan.chapters || []).flatMap(c => c.beats || []).map(b => String(b.vo || '').trim()).filter(Boolean).join(' ');
  return normScript(got) === normScript(want);
}
// The flat beats a v3 consumer (lint, captions) can read.
function flattenV4(plan) {
  const beats = (plan.chapters || []).flatMap(c => c.beats.map((b, i) => ({ id: b.id, kind: i === 0 && c === plan.chapters[0] ? 'hook' : 'point', text: plain(c.headline), vo: b.vo, emphasis: '', photo: b.media && b.media.subject ? b.media.subject.name : '' })));
  return { ...plan, chapters: undefined, beats: [...beats, { id: 'end', kind: 'cta', text: plan.close ? plan.close.prompt : '', vo: '', emphasis: '', photo: '' }] };
}

// ─── Director ────────────────────────────────────────────────────────────
// The brief reader finds a sport only from a full team or city name; clip
// search needs one (no sport = no clips, 2026-11-28). A nickname ("49ers"),
// or plain sport words ("touchdowns", "tight end", "home runs") decide it.
// 2026-12-01 live bug: the reel's team is the team the script is ABOUT
// (_reel-sport scriptTeam: the "<X> fans" close, most mentions, its city),
// never the first team named ("38 points on the Lakers" made the Lakers the
// team of a Thunder reel). An opponent is never the reel's team.
function withSport(read) {
  if (!read) return read;
  if (!read.sport) {
    const hit = SPORT().inferSport(read.corpus || read.text || '');
    if (hit.sport) {
      read.sport = hit.sport;
      if (!read.team && hit.team) read.team = D().teamInfo(hit.team.name, hit.sport) || { name: hit.team.name };
    }
  }
  const st = SPORT().scriptTeam(read.text || read.corpus || '', read.sport || '');
  read.opponents = st.opponents.map(t => t.name);
  if (st.team) {
    if (!read.team || read.team.name !== st.team.name) read.team = D().teamInfo(st.team.name, st.team.sport) || { name: st.team.name };
  } else if (read.team && (read.opponents.includes(read.team.name) || Object.keys(st.scores).length > 1)) {
    // No clear team (a tie, or only an opponent): no reel team rather than a wrong one.
    read.team = null;
  }
  return read;
}
// sources: topic / trend / links text; facts: the capped fact check.
function readV4({ script, topic = '', trend = null, facts = '', sport = '' }) {
  const read = D().readReelBrief({ brief: [normScript(script), str(topic, 1200)].filter(Boolean).join('\n'), trend, facts, sport });
  withSport(read);
  read.sources = [str(topic, 1200), trend ? [trend.title, ...(trend.related || []).map(r => r.title), trend.why].filter(Boolean).join('\n') : '', str(facts, 4000)].filter(Boolean).join('\n');
  return read;
}
// auto (default when no esStyle is given): the director decides the treatment.
// hint: an old client's style (a hint only). variant n > 0: a genuinely
// different treatment (avoid: the one before). keep: the current treatment
// (revise keeps it unless the note asks otherwise).
async function runDirectorV4({ script = '', topic = '', trend = null, facts = '', sport = '', esStyle = '', length = 'full', tier = 'standard', steer = '', lessons = [], current = null, track = null, speakSources = false, timeoutMs = DIRECTOR_CALL.timeoutMs, startedAt = Date.now(), budgetMs = DIRECTOR_BUDGET_MS, now = () => Date.now(), auto = null, hint = '', variant = 0, avoid = null, keep = null } = {}) {
  // Credits ("Source: …", "Via …", URLs) are not spoken: they become the source line.
  const cut = splitCredits(script);
  const text = speakSources ? normScript(String(script || '').replace(URL_RE, ' ')) : cut.spoken;
  const credit = plan => {
    if (cut.credits.length) { plan.sourceLine = sourceLineOf(cut.credits); plan.script.credits = cut.credits; }
    if (cut.links.length) plan.script.links = cut.links;
    return plan;
  };
  topic = [str(topic, 2400), cut.credits.length ? `Source: ${cut.credits.join('; ')}` : ''].filter(Boolean).join('\n');
  const autoMode = auto === true || !esStyle || esStyle === 'auto';
  const styleId = v4StyleOf(esStyle);
  const L = lengthOf(autoMode ? 'auto' : length, text);
  const read = readV4({ script: text, topic, trend, facts, sport });
  const segs = segmentScript(text);
  const v = Math.max(0, Math.min(9, Math.round(Number(variant) || 0)));
  const hintId = V4_IDS.includes(hint) ? hint : '';
  const pick = autoMode ? pickTreatment(text, { hint: hintId, variant: v }) : null;
  const autoCtx = pick ? { pick, variant: v, hint: hintId, avoid: avoid ? cleanTreatment(avoid) : null, keep: keep ? cleanTreatment(keep) : null } : null;
  const result = { plan: null, read, model: '', cost: 0, source: 'code', issues: [], repaired: false, escalated: false, scriptNotes: [], debug: {} };
  const code = () => {
    const plan = scriptToV4(script, { esStyle: styleId, length: L.id, read, team: read.team, title: trend ? trend.title : '', sport: read.sport, speakSources, auto: autoMode, hint: hintId, variant: v });
    // Revise / keep: the code layout keeps the editor's current treatment's skin.
    if (autoCtx && autoCtx.keep && plan.treatment) { plan.skin = autoCtx.keep.skin; plan.treatment.skin = autoCtx.keep.skin; }
    return plan;
  };
  let api;
  try { api = gateway(); } catch { api = null; }
  if (!api || !api.gatewayConfigured() || segs.length < 2) return { ...result, plan: code(), reason: segs.length < 2 ? 'short' : 'off' };
  // One Opus call; on significant problems (beats off the script, modules
  // without data or with unsourced numbers, chapter count, no clip...) one
  // repair turn with the validator's findings, time allowing. The better
  // plan wins; validateV4 still repairs whatever is left, in code.
  let checked = null;
  // The validator never throws on what a model returns: anything unexpected
  // it cannot shape is a problem for the repair turn, never a failed plan.
  const check = parsed => {
    try { const out = validateV4(parsed, { script: text, read, esStyle: styleId, length: L.id, auto: autoCtx }); return { value: out, problems: out.problems }; } catch (error) {
      result.debug.validate = String((error && error.name) || 'Error').slice(0, 40);
      try { console.warn(JSON.stringify({ event: 'reels-director-validate-throw', error: String((error && error.stack) || error).slice(0, 400) })); } catch { /* logging only */ }
      return { value: null, problems: ['The JSON did not fit the schema; return the complete JSON object exactly in the schema.'] };
    }
  };
  const call = directorCall(segs.length);
  result.debug = { maxTokens: call.maxTokens, effort: call.effort };
  let out;
  const t0 = now();
  try {
    out = await CTX.askJson({
      api, tier: REEL_MODEL_TIER, system: v4System(), cacheSystem: true,
      user: directorRequestV4({ segs, read, styleId, length: L.id, steer, lessons, current, auto: autoCtx }),
      effort: call.effort, maxTokens: call.maxTokens, timeoutMs,
      track: track ? { ...track, feature: 'reels-director' } : null,
      check, repair: tier !== 'economy', canRepair: () => now() - startedAt < budgetMs - timeoutMs,
    });
    result.cost = out.cost;
    result.repaired = out.repaired;
    result.escalated = out.repaired; // older callers read "escalated"
    checked = out.value;
    Object.assign(result.debug, { ms: now() - t0, calls: out.calls, attempts: debugAttempts(out.attempts), ...(out.fallbacks && out.fallbacks.length ? { fallbacks: out.fallbacks.map(f => `${f.model}:${/^skipped/.test(f.error) ? 'skipped' : errorCode({ message: f.error })}`) } : {}), ...(out.repairError ? { repairError: errorCode(out.repairError) } : {}) });
    if (out.repairError && api.isBudgetError && api.isBudgetError(out.repairError)) result.reason = 'budget';
  } catch (error) {
    const codeName = errorCode(error);
    Object.assign(result.debug, { ms: now() - t0, error: codeName, attempts: debugAttempts(error && error.askAttempts) });
    try { console.warn(JSON.stringify({ event: 'reels-director-error', code: codeName, status: Number(error && error.status) || 0, ms: now() - t0, message: String((error && error.message) || error).slice(0, 200) })); } catch { /* logging only */ }
    return { ...result, plan: code(), reason: api.isBudgetError && api.isBudgetError(error) ? 'budget' : 'error' };
  }
  if (!checked || !checked.plan.chapters.length || !voMatchesScript(checked.plan)) { result.debug.weak = !checked ? 'no-valid-json' : !checked.plan.chapters.length ? 'no-chapters' : 'vo-mismatch'; return { ...result, plan: code(), reason: 'weak', issues: checked ? checked.issues : [] }; }
  return {
    ...result, plan: credit(checked.plan), model: out.model, source: out.repairUsed ? 'director-repaired' : 'director',
    issues: checked.issues, problems: checked.problems, weak: checked.weak, scriptNotes: checked.scriptNotes, styleFit: checked.styleFit || '',
  };
}

// Revise: the director again with the editor's note and the full current
// plan. The vo never changes (it is rebuilt from the script). A note about
// one scene (scope 'beat') changes that scene only: the rest of the reel is
// kept exactly as it was (mergeBeatScope).
const REVISE_PRESETS_V4 = {
  punchier: 'Make every headline, stamp and tag punchier: fewer words, stronger verbs. Keep the media and modules.',
  hook: 'Make the hook chapter land harder: a sharper headline (the reel\'s promise) and a module, tag or stamp that shows the contradiction.',
  visual: 'More motion: more modules that build across each chapter\'s beats, and clips wherever the words name a play or a game.',
  calmer: 'Calmer on-screen words, fewer stamps, like a studio analyst.',
};
const VISUAL_KEYS = ['media', 'module', 'stamp', 'tag', 'captionLed', 'transition', 'camera', 'layout']; // + the edit (DIRECTOR lane)
function mergeBeatScope(current, next, beatId) {
  const merged = JSON.parse(JSON.stringify(current));
  const target = merged.chapters.flatMap(c => c.beats).find(b => b.id === beatId);
  if (!target || !next || !Array.isArray(next.chapters)) return null;
  const nextBeats = next.chapters.flatMap(c => c.beats);
  // The new beat with the same words, else the one that starts inside them.
  const tv = normScript(target.vo);
  const hit = nextBeats.find(b => normScript(b.vo) === tv) || nextBeats.find(b => tv.includes(normScript(b.vo).slice(0, 40))) || null;
  if (!hit) return null;
  VISUAL_KEYS.forEach(k => { delete target[k]; if (hit[k] !== undefined) target[k] = JSON.parse(JSON.stringify(hit[k])); });
  ensureMotion(merged, []);
  return merged;
}
async function reviseV4({ plan, instruction = '', corpus = '', lessons = [], track = null, beatId = '' } = {}) {
  const note = REVISE_PRESETS_V4[instruction] || str(instruction, 300);
  if (!note) throw new Error('Say what to change.');
  const script = plan && plan.script && plan.script.text;
  if (!script) throw new Error('This reel has no script to keep.');
  const segs = segmentScript(normScript(script));
  const scoped = beatId && (plan.chapters || []).some(c => (c.beats || []).some(b => b.id === beatId));
  const current = planAsReply(plan, segs);
  const steer = scoped ? `${note}\nChange ONLY the beat that reads: "${str((plan.chapters.flatMap(c => c.beats).find(b => b.id === beatId) || {}).vo, 300)}". Keep every other beat, headline and the close exactly as in CURRENT PLAN.` : note;
  // A reel the AI treated (plan.treatment) is revised in auto mode, keeping its
  // treatment unless the note asks otherwise; an old saved reel keeps its style.
  const treated = Boolean(plan.treatment && typeof plan.treatment === 'object');
  const out = await runDirectorV4({ script, topic: str(corpus, 12000), esStyle: treated ? '' : v4StyleOf(plan.esStyle, plan), length: treated ? 'auto' : (LENGTHS[plan.length] ? plan.length : 'full'), auto: treated, keep: treated ? plan.treatment : null, tier: 'standard', steer, lessons, current, track: track ? { ...track } : null, sport: plan.sport || '' });
  // The AI did not answer (off, error, weak): the editor's reel stays as it
  // is rather than being replaced by the code layout.
  if (out.source === 'code') return { ...out, plan: null, issues: [...(out.issues || []), 'The AI could not revise this reel right now.'] };
  if (out.plan && plan.team && !out.plan.team) out.plan.team = plan.team;
  if (scoped) {
    const merged = mergeBeatScope(plan, out.plan, beatId);
    return merged ? { ...out, plan: merged, scope: 'beat' } : { ...out, plan: null, issues: [...(out.issues || []), 'That scene could not be matched in the new plan.'] };
  }
  return out;
}

// ─── Critic ──────────────────────────────────────────────────────────────
// DIRECTOR lane (2026-12-01): + rehook, videoShare, motionVariety (the US-fan flow and the edit).
const CRITIC_KEYS = ['hook', 'rehook', 'oneIdea', 'mediaWords', 'moduleClaim', 'pacing', 'videoShare', 'motionVariety', 'close'];
// The six the critic always scores (required in its reply); the three new ones are scored when
// the plan has something for them (codeCritique na) and videoShare never fails the pass alone.
const CRITIC_BASE_KEYS = ['hook', 'oneIdea', 'mediaWords', 'moduleClaim', 'pacing', 'close'];
const CRITIC_ADVISORY = ['videoShare'];
// The critic sees the same Reels Studio context as the director, so it
// judges against the real rules (frame model, modules, motion, brand,
// sourcing), not a generic idea of a good video.
const CRITIC_FIX_OPS = ['headline', 'stamp', 'tag', 'mediaKind', 'mediaSubject', 'module', 'dropModule', 'closePrompt', 'closeOptions', 'transition', 'camera', 'layout', 'rehook'];
let cachedCritic = null;
function criticSystem() {
  if (cachedCritic) return cachedCritic;
  cachedCritic = [
    'You are the ES Reels critic: a senior short-form sports editor at EssentiallySports. You review a planned 9:16 breakdown reel before it is built and shown, and you fix what is on screen. The voiceover is the editor\'s own script: never rewrite it; judge the plan around it.',
    CTX.reelsContext({ spec: MODULE_SPEC, references: false }),
    [
      'SCORE 1-5 each (5 = a reel the ES social team would post as is; 3 = acceptable; 1-2 = must change):',
      '- hook: the first chapter\'s headline + picture land the claim or contradiction in the first 2 seconds (a cold open on the best clip moment, or the number, or the question).',
      '- rehook: near 40% of the reel an open loop on screen keeps US fans watching for the payoff.',
      '- oneIdea: each chapter is one idea and its headline states that idea (not a vague label).',
      '- mediaWords: each beat\'s media kind and subject are what its words are about (a play -> a clip of that player/team; a quote -> presser; data -> a module over a clip of that player or team; a photo only for a person when no play or game is described).',
      '- moduleClaim: each module proves its beat\'s claim with the beat\'s own figures, is the right type for that claim, and builds across the chapter.',
      '- pacing: beats change every 3-8 s, chapters are balanced, nothing holds still; each chapter\'s pace fits its idea.',
      '- videoShare: real footage carries the reel (at least half the beats a clip or presser when the plan says clipSearch true; with clipSearch false score it 4).',
      '- motionVariety: the edit varies: different chapter transitions, camera moves that fit each beat (speed ramp on the key play, punch in on the payoff number), never one move everywhere.',
      '- close: the two vote options are the real two sides of the argument, short and punchy.',
      '',
      'FIXES: at most 8, each one raising a score. Ops and values:',
      '- headline (chapter): a CAPS line, 2-7 words, one *marked* word.',
      '- stamp / tag (beat): {"text","tone"} (stamp tone red|blue, tag tone red|blue|ink), or null to remove. At most one stamp per chapter.',
      '- mediaKind (beat): clip|presser|photo|cards|cutout|none ("none" only when the beat has a module). NEVER change a clip or presser to photo, cards, cutout or none (video first); you may turn a photo or none into a clip.',
      '- transition (beat): slab|cut|whip|match|zoomPunch|clayPop (slab only on a chapter\'s first beat). camera (beat): push|pull|panToFace|punchIn|speedRamp (speedRamp on clips only). layout (beat): full|card|split.',
      '- rehook (beat): 2-5 CAPS words of an open loop for the beat near 40%.',
      '- mediaSubject (beat): a person or team name exactly as written in the script.',
      '- module (beat): a full module object in its exact shape (set or replace the beat\'s module), numbers only from the script or sources.',
      '- dropModule (beat): remove a module that does not fit (the beat keeps its media).',
      '- closePrompt: "TEAM FANS: YOUR CALL". closeOptions: ["RED OPTION","BLUE OPTION"].',
      'Never add a number that is not in the script or sources. Never touch the voiceover. Use chapter ids (c1...) and beat ids (b1...) exactly as given.',
      '',
      'Return ONE JSON object only, no prose:',
      'KEY FRAMES: when frames are attached, they are the engine\'s real frames (the hook at about 1.5 s, each chapter\'s start, the close). Judge the hook, video share, motion variety and the look from them too. An empty "FIND A CLIP" window counts against video share ONLY when the plan says "clipSearch": true; with clipSearch false (e.g. NBA, no clip search yet) it is not the plan\'s fault: do not lower videoShare or the look for it.',
      '{"scores":{"hook":4,"rehook":3,"oneIdea":4,"mediaWords":3,"moduleClaim":4,"pacing":4,"videoShare":4,"motionVariety":3,"close":3},"verdict":"<= 20 words","fixes":[{"op":"headline|stamp|tag|mediaKind|mediaSubject|module|dropModule|closePrompt|closeOptions|transition|camera|layout|rehook","chapter":"c1","beat":"b2","value":"...","why":"<= 12 words"}],"scriptNotes":["optional suggestion for the editor\'s script; never applied"]}',
    ].join('\n'),
  ].join('\n\n');
  return cachedCritic;
}
function criticCheck(parsed, plan) {
  const problems = [];
  const s = parsed && parsed.scores && typeof parsed.scores === 'object' ? parsed.scores : null;
  if (!s) problems.push('"scores" is missing.');
  else CRITIC_KEYS.forEach(k => { if (s[k] == null && !CRITIC_BASE_KEYS.includes(k)) return; const n = Number(s[k]); if (!(Number.isFinite(n) && n >= 1 && n <= 5)) problems.push(`scores.${k} must be a number 1-5.`); });
  if (parsed && parsed.fixes != null && !Array.isArray(parsed.fixes)) problems.push('"fixes" must be an array.');
  const ids = new Set((plan.chapters || []).flatMap(c => [c.id, ...(c.beats || []).map(b => b.id)]));
  list(parsed && parsed.fixes, 8).forEach((f, i) => {
    // An unknown op is only a suggestion (never applied); a fix aimed at a
    // beat that does not exist, or a module without its data, is repaired.
    if (!f || !CRITIC_FIX_OPS.includes(f.op)) return;
    if (f.beat && !ids.has(String(f.beat))) problems.push(`fixes[${i}] names beat "${str(f.beat, 12)}", which is not in the reel.`);
    else if (f.op === 'module' && !shapeModule(f.value)) problems.push(`fixes[${i}]: the module value is not a complete module in its exact shape.`);
  });
  return { value: problems.length && !s ? null : parsed, problems };
}
const CRITIQUE_CACHE = new Map();
const CRITIQUE_TTL_MS = 30 * 60 * 1000;
// Code checks: free, always run.
function codeCritique(plan) {
  const issues = [];
  const chapters = plan.chapters || [];
  const all = chapters.flatMap(c => c.beats || []);
  if (!voMatchesScript(plan)) issues.push({ key: 'script', blocker: true, text: 'The voiceover no longer matches the script.' });
  if (!chapters[0] || !plain(chapters[0].headline).trim()) issues.push({ key: 'hook', blocker: true, text: 'The hook chapter has no headline.' });
  all.forEach(b => { if ((!b.media || b.media.kind === 'none') && !b.module) issues.push({ key: 'motion', blocker: true, beat: b.id, text: `Beat ${b.id} has nothing moving.` }); });
  if (!all.some(b => b.media && ['clip', 'presser'].includes(b.media.kind))) issues.push({ key: 'clips', blocker: true, text: 'No beat asks for a clip.' });
  chapters.forEach(c => { if ((c.beats || []).length > 5) issues.push({ key: 'oneIdea', text: `Chapter ${c.id} has ${c.beats.length} beats; split it.` }); });
  all.forEach(b => { if (words(b.vo).length > 45) issues.push({ key: 'pacing', beat: b.id, text: `Beat ${b.id} runs long on one picture.` }); });
  if (!plan.close || !Array.isArray(plan.close.options) || plan.close.options.length !== 2) issues.push({ key: 'close', blocker: true, text: 'The close needs two options.' });
  if (plan.pacing && plan.pacing.fit !== 'ok') issues.push({ key: 'pacing', text: `The script reads in ~${plan.pacing.estSec} s (target ${plan.pacing.range[0]}-${plan.pacing.range[1]} s).` });
  const modules = all.filter(b => b.module).length;
  // DIRECTOR lane: video share, the re-hook and the edit's variety (code reads; the AI scores too).
  // A score with nothing to score is left out (na): rehook when no beat is a re-hook, motionVariety
  // and videoShare on a plan without the director's edit (saved reels) or a sport with no clip search.
  // videoShare is advisory: it can lower the mean, never fail the pass alone (Ready's clip-time rule,
  // with its honest reason, enforces video share).
  const share = videoShare(plan);
  const clips = hasClipSearch(plan.sport);
  const directed = (plan.chapters || []).some(c => c.pace) || all.some(b => b.camera || b.transition);
  const rh = all.findIndex(b => b.rehook);
  const na = [];
  if (rh < 0) na.push('rehook');
  if (!directed) na.push('motionVariety');
  if (!directed || !clips) na.push('videoShare');
  if (!na.includes('videoShare') && all.length >= 2 && share < VIDEO_SHARE) issues.push({ key: 'videoShare', text: `Only ${Math.round(share * 100)}% of beats are clips or pressers (video first: at least ${Math.round(VIDEO_SHARE * 100)}%).` });
  const words0 = all.reduce((n, b) => n + words(b.vo).length, 0);
  const rhAt = rh > 0 ? all.slice(0, rh).reduce((n, b) => n + words(b.vo).length, 0) / Math.max(1, words0) : -1;
  const rhOk = rhAt >= 0.25 && rhAt <= 0.6;
  if (!na.includes('rehook') && !rhOk) issues.push({ key: 'rehook', text: 'The re-hook is not near 40% of the reel.' });
  const mv = motionVariety(plan);
  const varietyScore = Math.max(2, Math.min(5, 2 + (mv.cameras >= 3 ? 2 : mv.cameras >= 2 ? 1 : 0) + (mv.transitions >= 2 || plan.chapters.length <= 2 ? 1 : 0)));
  if (!na.includes('motionVariety') && varietyScore < 4) issues.push({ key: 'motionVariety', text: 'The edit repeats one move: vary the transitions and camera moves.' });
  const score = key => Math.max(1, 5 - issues.filter(i => i.key === key).length - (issues.some(i => i.key === key && i.blocker) ? 2 : 0));
  const scores = { hook: score('hook'), rehook: rhOk ? 5 : 3, oneIdea: score('oneIdea'), mediaWords: score('motion'), moduleClaim: modules ? 4 : 2, pacing: score('pacing'), videoShare: share >= VIDEO_SHARE ? 5 : share >= READY_CLIP_SHARE ? 4 : share >= 0.25 ? 3 : 2, motionVariety: varietyScore, close: score('close') };
  na.forEach(k => { delete scores[k]; });
  return { issues, scores, na, advisory: CRITIC_ADVISORY };
}
// Apply one fix when it is safe (never the vo; numbers sourced; names in the script).
function applyFix(plan, fix, { set, corpusSq, corpusRaw = '' }) {
  const f = fix && typeof fix === 'object' ? fix : {};
  const ch = plan.chapters.find(c => c.id === f.chapter) || plan.chapters.find(c => c.beats.some(b => b.id === f.beat));
  const beat = ch && ch.beats.find(b => b.id === f.beat);
  const ok = v => !unsourced([JSON.stringify(v == null ? '' : v)], set).length;
  switch (f.op) {
    case 'headline': {
      if (!ch) return false;
      const h = usLint(shapeHeadline(f.value), plan.sport, { keep: screenKeep(corpusRaw) }).text;
      if (!h || !ok(h) || RULES.BANNED.some(r => r.re.test(plain(h)))) return false;
      ch.headline = h; return true;
    }
    case 'stamp': case 'tag': {
      if (!beat) return false;
      if (f.value == null || f.value === '') { delete beat[f.op]; return true; }
      const v = f.op === 'stamp' ? shapeStamp(f.value) : shapeTag(f.value);
      if (!v || !ok(v.text)) return false;
      v.text = usLint(v.text, plan.sport, { keep: screenKeep(corpusRaw) }).text;
      if (f.op === 'stamp' && ch.beats.some(b => b !== beat && b.stamp)) return false;
      beat[f.op] = v; return true;
    }
    case 'mediaKind': {
      if (!beat || !MEDIA_KINDS.includes(f.value)) return false;
      if (f.value === 'none' && !beat.module) return false;
      // Video first (DIRECTOR lane): a clip or presser is never swapped for a photo, cards, a cut-out or none.
      if (isVideo(beat) && !VIDEO_KINDS.includes(f.value)) return false;
      beat.media = { ...(beat.media || {}), kind: f.value };
      if (f.value === 'none') { delete beat.media.subject; delete beat.media.label; }
      else if (!beat.media.subject) beat.media.subject = subjectFor(plan, beat);
      return true;
    }
    case 'mediaSubject': {
      const name = str(f.value && typeof f.value === 'object' ? f.value.name : f.value, 60);
      if (!beat || !name || !corpusSq.includes(squash(name)) || !beat.media || beat.media.kind === 'none') return false;
      const team = plan.team ? plan.team.name : '';
      beat.media.subject = { type: team && squash(team) === squash(name) ? 'team' : 'player', name, team: team || '' };
      return true;
    }
    case 'module': {
      if (!beat) return false;
      let m = shapeModule(f.value);
      if (!m || unsourced(moduleClaims(m), set).length) return false;
      if (m.type === 'quote' && !corpusSq.includes(squash(m.text))) return false;
      if (m.type === 'dotGrid' && m.avatar && !corpusSq.includes(squash(m.avatar))) { m = { ...m }; delete m.avatar; }
      beat.module = m;
      delete beat.captionLed;
      return true;
    }
    // DIRECTOR lane: the edit (whitelisted and fitted to the beat by shapeEdit).
    case 'transition': case 'camera': case 'layout': {
      if (!beat) return false;
      const first = ch.beats[0] === beat;
      const hook = first && plan.chapters[0] === ch;
      const want = { transition: beat.transition || '', camera: beat.camera || '', layout: beat.layout || '', [f.op]: str(f.value, 16) };
      const e = shapeEdit(want, beat, { first, hook });
      if (!e[f.op] && !(f.op === 'layout' && f.value === 'card')) return false;
      setEdit(beat, e);
      return true;
    }
    case 'rehook': {
      if (!beat) return false;
      const text = up(f.value, 28);
      if (!text || !ok(text) || RULES.BANNED.some(r => r.re.test(text))) return false;
      // Never over another tag (an event chip or the editor's own): only an empty slot or the same words.
      if (beat.tag && beat.tag.text && beat.tag.text !== text) return false;
      plan.chapters.flatMap(c => c.beats).forEach(b => { if (b !== beat) delete b.rehook; });
      beat.rehook = true;
      beat.tag = { text, tone: 'ink' };
      return true;
    }
    case 'dropModule': {
      if (!beat || !beat.module || !beat.media || beat.media.kind === 'none') return false;
      delete beat.module; return true;
    }
    case 'closePrompt': {
      const p = up(f.value, 34);
      if (!p || !ok(p) || !/\bFANS: YOUR CALL$/.test(p)) return false;
      plan.close.prompt = p; return true;
    }
    case 'closeOptions': {
      const o = list(f.value, 2).map(x => up(x && (x.text || x), 22)).filter(Boolean);
      if (o.length !== 2 || !ok(o)) return false;
      plan.close.options = [{ text: o[0], tone: 'red' }, { text: o[1], tone: 'blue' }]; return true;
    }
    default: return false;
  }
}
function critiqueSummary(plan) {
  return {
    style: plan.esStyle, length: plan.length, pacing: plan.pacing, ...(plan.treatment ? { treatment: { summary: plan.treatment.summary, skin: plan.treatment.skin, recipe: plan.treatment.recipe } } : {}),
    chapters: plan.chapters.map(c => ({ id: c.id, marker: c.marker, headline: c.headline, tone: c.tone, ...(c.pace ? { pace: c.pace } : {}), beats: c.beats.map(b => ({ id: b.id, words: words(b.vo).length, vo: b.vo, media: b.media ? [b.media.kind, b.media.subject && b.media.subject.name, b.media.subject && b.media.subject.moment, b.media.label].filter(Boolean).join(' · ') : 'none', module: b.module || null, stamp: b.stamp || null, tag: b.tag || null, captionLed: b.captionLed || undefined, ...(b.transition || b.camera || b.layout ? { edit: [b.transition, b.camera, b.layout].filter(Boolean).join(' · ') } : {}), ...(b.rehook ? { rehook: true } : {}) })) })),
    close: plan.close,
    videoShare: Number(videoShare(plan).toFixed(2)), clipSearch: hasClipSearch(plan.sport),
  };
}
// DIRECTOR lane: the critic sees frames. Up to 6 key frames the page drew
// with the real engine (the hook, each chapter's start, the close), small
// JPEGs (<= 60K base64 characters each, <= 1080 px), sent as images with
// the plan in the one critic call (and its one repair turn). Bounded cost:
// about 300-600 input tokens a frame, so ~$0.01 a reel on Opus.
const CRITIC_FRAMES = { max: 6, maxChars: 60000 };
const FRAME_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
function cleanFrames(frames) {
  return list(frames, CRITIC_FRAMES.max).map(f => {
    const raw = typeof f === 'string' ? f : (f && f.data);
    const m = typeof raw === 'string' && raw.length <= CRITIC_FRAMES.maxChars + 32 ? raw.match(FRAME_RE) : null;
    if (!m || m[2].length > CRITIC_FRAMES.maxChars || m[2].length < 200) return null;
    return { media: `image/${m[1]}`, data: m[2], label: str(f && f.label, 40), t: Math.max(0, Math.round(Number(f && f.t) || 0)) };
  }).filter(Boolean);
}
function frameBlocks(frames) {
  return frames.flatMap(f => [{ type: 'text', text: `FRAME ${f.label || ''} at ${(f.t / 1000).toFixed(1)} s:` }, { type: 'image', source: { type: 'base64', media_type: f.media, data: f.data } }]);
}
async function critiqueV4({ plan, corpus = '', lessons = [], aiAllowed = true, track = null, timeoutMs = CRITIC_CALL.timeoutMs, frames = [] } = {}) {
  if (!plan || plan.v !== 4 || !Array.isArray(plan.chapters)) return { ok: false, status: 400, error: 'There is no v4 reel to check.' };
  const fixed = JSON.parse(JSON.stringify(plan));
  const scriptBefore = fixed.script && fixed.script.text;
  const code = codeCritique(fixed);
  const out = { ok: true, plan: fixed, scores: code.scores, issues: code.issues, applied: [], suggestions: [], scriptNotes: [], aiChecked: false, cost: 0, model: '' };
  let api = null;
  try { api = gateway(); } catch { api = null; }
  if (aiAllowed && api && api.gatewayConfigured()) {
    const summary = critiqueSummary(fixed);
    const lessonText = lessonsLines(lessons);
    const shots = cleanFrames(frames);
    const key = crypto.createHash('sha256').update(JSON.stringify([summary, lessonText, shots.map(f => crypto.createHash('sha256').update(f.data).digest('hex'))])).digest('hex');
    const hit = CRITIQUE_CACHE.get(key);
    let parsed = null;
    if (hit && Date.now() - hit.at < CRITIQUE_TTL_MS) { parsed = hit.parsed; out.cached = true; out.model = hit.model; }
    else {
      try {
        const userText = [lessonText, fixed.treatment && fixed.treatment.summary ? `TREATMENT (decided by the director from the script; judge the plan against it and the script, not against one style): ${treatmentLine(fixed.treatment)}.` : `STYLE: ${fixed.esStyle} (${(V4_STYLES[fixed.esStyle] || V4_STYLES.breakdown).label}); favoured modules: ${(V4_STYLES[fixed.esStyle] || V4_STYLES.breakdown).prefer.join(', ')}.`, code.issues.length ? `CODE CHECKS ALREADY FOUND:\n${code.issues.map(i => `- ${i.text}`).join('\n')}` : '', `SOURCES:\n<<<\n${str(corpus, 12000) || '(none)'}\n>>>`, `SCRIPT (read word for word, never changed):\n${str(scriptBefore || '', 4000)}`, `REEL PLAN:\n${JSON.stringify(summary)}`].filter(Boolean).join('\n\n');
        const reply = await CTX.askJson({
          api, tier: REEL_MODEL_TIER, system: criticSystem(), cacheSystem: true,
          user: shots.length ? [{ type: 'text', text: userText }, ...frameBlocks(shots)] : userText,
          effort: CRITIC_CALL.effort, maxTokens: CRITIC_CALL.maxTokens, timeoutMs,
          track: track ? { ...track, feature: 'reels-critique' } : null,
          check: p => criticCheck(p, fixed),
        });
        out.cost = Number(reply.cost) || 0;
        out.model = reply.model || '';
        out.frames = shots.length;
        out.repaired = reply.repaired;
        parsed = reply.value;
        if (parsed && parsed.verdict) out.verdict = str(parsed.verdict, 160);
        if (parsed) { CRITIQUE_CACHE.set(key, { at: Date.now(), parsed, model: out.model }); if (CRITIQUE_CACHE.size > 200) CRITIQUE_CACHE.delete(CRITIQUE_CACHE.keys().next().value); }
      } catch (error) { out.aiError = api.isBudgetError && api.isBudgetError(error) ? 'budget' : 'error'; }
    }
    if (parsed) {
      out.aiChecked = true;
      const s = parsed.scores || {};
      CRITIC_KEYS.forEach(k => { if (code.na.includes(k)) return; const n = Math.round(Number(s[k])); if (n >= 1 && n <= 5) out.scores[k] = Math.min(out.scores[k] ?? 5, n); });
      const set = sourceNumbers([scriptBefore, corpus].join('\n'));
      const corpusSq = squash([scriptBefore, corpus].join('\n'));
      list(parsed.fixes, 8).forEach(f => {
        const fix = { op: str(f && f.op, 16), chapter: str(f && f.chapter, 8), beat: str(f && f.beat, 8), value: f && f.value, why: str(f && f.why, 140) };
        if (applyFix(fixed, fix, { set, corpusSq, corpusRaw: [scriptBefore, corpus].join('\n') })) out.applied.push(fix); else out.suggestions.push(fix);
      });
      out.scriptNotes = list(parsed.scriptNotes, 4).map(n => str(n, 200)).filter(Boolean);
    }
  }
  // The critic never touches the voiceover.
  if (!voMatchesScript(fixed) || (fixed.script && fixed.script.text) !== scriptBefore) { out.plan = plan; out.applied = []; out.issues.push({ key: 'script', text: 'A fix touched the script and was undone.' }); }
  const after = codeCritique(out.plan);
  out.issues = after.issues;
  const scored = CRITIC_KEYS.filter(k => !code.na.includes(k) && out.scores[k] != null);
  const vals = scored.map(k => out.scores[k]);
  out.score = Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
  // videoShare (advisory) counts in the mean, never in the floor.
  out.pass = !after.issues.some(i => i.blocker) && Math.min(...scored.filter(k => !CRITIC_ADVISORY.includes(k)).map(k => out.scores[k])) >= 3 && out.score >= 3.5;
  return out;
}

// ─── "Need a script?" helper ─────────────────────────────────────────────
// One Opus call writes a first draft of a voiceover from the sources. It is
// shown to the person to edit; the director only ever reads what they keep.
let cachedScript = null;
function scriptSystem() {
  if (cachedScript) return cachedScript;
  cachedScript = [
    'You write first-draft voiceover scripts for EssentiallySports breakdown reels. The editor will read your draft, change it, and record it; the director then plans the visuals around their final words.',
    CTX.PRODUCT,
    `STYLES (the structure a script should give the director):\n${CTX.styleLines()}`,
    [
      'WRITE FOR THE EAR: plain spoken American sports English, the ES voice: confident, specific, a little wry, never hype. Short sentences (6-18 words). One idea per sentence. Numbers written as a sportscaster says them ("a 21-point lead", "47 percent").',
      'STRUCTURE: a hook in the first sentence that states the contradiction or the surprising claim; then 2-4 parts that each prove one point with a concrete fact (a play, a number, a quote from SOURCES); a payoff line; end on a question to the fans that has two real sides ("Cowboys fans, your call: ...?").',
      'Give the director things to show: name players and teams in full the first time, name the game or play when a moment matters, and put each key number in its own sentence.',
      'FACTS: every number, quote, name and event must come from SOURCES. Never invent, estimate or add a stat you know from elsewhere; if SOURCES are thin, write a shorter script. No emojis, hashtags, links, "BREAKING", clickbait or hype words.',
      'Return ONE JSON object only: {"script":"the voiceover as one paragraph","style":"breakdown|casefile|outlier|hotseat (the best fit)","notes":"<= 20 words for the editor, e.g. what to check"}',
    ].join('\n'),
  ].join('\n\n');
  return cachedScript;
}
async function draftScript({ topic = '', trend = null, facts = '', length = 'full', track = null, timeoutMs = DRAFT_CALL.timeoutMs } = {}) {
  const L = lengthOf(length);
  const read = D().readReelBrief({ brief: str(topic, 2400), trend, facts });
  if (!read.corpus) return { ok: false, status: 400, error: 'Say what the reel is about first.' };
  const target = pacingOf('', L.id).wordsRange;
  const set = sourceNumbers(read.corpus);
  // Strict check: a script of the right length with no unsourced numbers.
  const check = parsed => {
    const raw = normScript(str(parsed && parsed.script, 4000));
    const problems = [];
    if (!raw) problems.push('"script" is empty.');
    const n = words(raw).length;
    if (raw && n < target[0] * 0.6) problems.push(`The script is ${n} words; aim for ${target[0]}-${target[1]}.`);
    if (n > target[1] * 1.3) problems.push(`The script is ${n} words; keep it to ${target[0]}-${target[1]}.`);
    const bad = unsourced([raw], set);
    if (bad.length) problems.push(`These numbers are not in SOURCES: ${bad.join(', ')}. Remove them or use only numbers from SOURCES.`);
    return { value: raw ? parsed : null, problems };
  };
  const reply = await CTX.askJson({
    api: gateway(), tier: REEL_MODEL_TIER, system: scriptSystem(), cacheSystem: true,
    user: `LENGTH: ${target[0]}-${target[1]} words (${L.label}, ~${L.sec} s at ${WPM} wpm).\nSOURCES:\n<<<\n${read.corpus}\n>>>`,
    effort: DRAFT_CALL.effort, maxTokens: DRAFT_CALL.maxTokens, timeoutMs,
    track: track ? { ...track, feature: 'reels-script-draft' } : null, check,
  });
  const raw = normScript(str((reply.value || {}).script, 4000));
  const issues = [];
  const kept = segmentScript(raw).filter(s0 => { const bad = unsourced([s0], set); if (bad.length) issues.push(`Left out a line with ${bad.join(', ')} (not in the sources).`); return !bad.length && !RULES.BANNED.some(r => r.re.test(s0)); });
  const style = V4_IDS.includes(reply.value && reply.value.style) ? reply.value.style : '';
  return { ok: true, script: kept.join(' '), issues, pacing: pacingOf(kept.join(' '), L.id), cost: Number(reply.cost) || 0, model: reply.model || '', ...(style ? { style } : {}), ...(reply.value && reply.value.notes ? { notes: str(reply.value.notes, 160) } : {}) };
}

module.exports = {
  V4_STYLES, V4_IDS, v4StyleOf, LENGTHS, WPM, autoLength, lengthOf, MARKER_KINDS, PACES, SKINS, RECIPE_MARKER, CORNERS, outlierSpot,
  treatmentSignals, recipeScores, pickTreatment, autoShape, scatterFor, buildTreatment, cleanTreatment, treatmentOverlap, treatmentParts, signalLines, treatmentLine, MAX_SCRIPT_CHARS, MODULE_SPEC, MODULE_TYPES, MEDIA_KINDS, BUILTIN_SHAPES, CRITIC_KEYS, REVISE_PRESETS_V4,
  splitCredits, figuresOf, moduleFor, claimOption, headlineFromWords, isCreditText,
  segmentScript, normScript, pacingOf, spelledNumbers, sourceNumbers, shapeModule, moduleClaims, shapeMedia, shapeHeadline, shapeClose, markerFor,
  scriptToV4, extraModuleFor, ensureMotion, structureOf, referenceShapes, setReferencePlans, v4System, directorRequestV4, lessonsLines, validateV4, voMatchesScript, flattenV4,
  readV4, runDirectorV4, reviseV4, codeCritique, applyFix, critiqueV4, CRITIQUE_CACHE, criticSystem, criticCheck, CRITIC_FIX_OPS, draftScript, mergeBeatScope, planAsReply,
  REEL_MODEL_TIER, DIRECTOR_CALL, directorCall, errorCode, CRITIC_CALL, DRAFT_CALL, DIRECTOR_BUDGET_MS,
  get CRITIC_SYSTEM() { return criticSystem(); }, get SCRIPT_SYSTEM() { return scriptSystem(); },
  // DIRECTOR lane (2026-12-01): the edit, video first, the US-fan flow, the critic's frames
  TRANSITION_KINDS, CAMERA_MOVES, LAYOUT_CHOICES, REEL_FORMATS, CRITIC_BASE_KEYS, CRITIC_ADVISORY, VIDEO_SHARE, READY_CLIP_SHARE, SPLIT_MODULES, usLint, usFixPlan, usScriptNotes, formatOf, lengthNote,
  shapeEdit, defaultEdits, videoFirst, videoShare, hasClipSearch, rehookIndex, applyRehook, shapeHook, fansClose, directEdits, motionVariety, cleanFrames, CRITIC_FRAMES,
};
