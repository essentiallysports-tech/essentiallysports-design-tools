'use strict';
// Reels v3: up to 4 clips per call, 24 per reel, $0.03 per reel; each
// judgement also rates the scene's moment ("moment": { key: 0-10 }) so the
// relevance gate (reel-clips.js GATE) can confirm subject AND moment.
//
// Reels Studio clip judge: a vision model looks at a few frames of each
// candidate clip (sampled in the browser: about 3 small JPEGs per clip) and
// says what is in it, how good the picture is, how much action each frame
// has and how well it fits each beat subject. The page ranks clips with that
// (reel-clips.js); with AI off it ranks with the free heuristic alone.
//
//   judgeClips({ clips: [{ url, text, handle, frames: [dataUrl], times }],
//                subjects: [{ key, label }], budgetUsd, track, model? })
//     -> { ok, judgements: { [url]: judgement }, cost, model, cached, skipped }
//
// Model: see "Models" below (REEL_JUDGE_MODEL; REELS_CLIP_JUDGE_MODEL
// overrides). One call per request (<= 4 clips). Cached per clip URL for
// 6 h on the warm server (the page caches 7 days). Every call is logged
// (feature reels-clip-judge). The caller checks aiSpendGate first; the
// per-reel cap (reel-clips.js JUDGE.maxUsdPerReel, $0.03) is enforced here
// from budgetUsd before any call, at the model's real price.
const { logUsage, featureDisabled, gatewayConfigured, PRICES: GATEWAY_PRICES } = require('./_ai-gateway.js');
const C = require('../../reel-clips.js');

// ─── Models: the one place this file picks them ──────────────────────────
// Owner (2026-11-30, approved in chat): the judge runs on Claude Opus 5.5
// (reel-clips.js JUDGE.model) with Gemini 3.8 Flash as the fallback, and the
// per-reel cap (JUDGE.maxUsdPerReel) is $0.40, enforced here from budgetUsd
// before any call at the model's real price. REELS_CLIP_JUDGE_MODEL overrides.
const REEL_JUDGE_BEST = 'anthropic/claude-opus-5.5';
const REEL_JUDGE_MODEL = C.JUDGE.model;
const REEL_JUDGE_FALLBACK = C.JUDGE.fallback;
const JUDGE_TIMEOUT_MS = 40000;

const GATEWAY = 'https://ai-gateway.vercel.sh/v1';
const FEATURE = 'reels-clip-judge';
const CACHE = new Map();
const TTL_MS = 6 * 3600e3;
const DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_FRAME_CHARS = 90000;

// Across instances (_ai-shared-cache.js): one row per clip judgement, 14 days.
// Key: the primary model, the prompt version, the clip URL and the subjects
// (key, label, moment), so another reel's subjects never reuse it.
const SHARED = require('./_ai-shared-cache.js');
const SHARED_CACHE_NS = 'clip-judge';
const SHARED_TTL_DAYS = SHARED.TTL_DAYS.judge;
const sharedParts = (model, url, subs) => [model, SHARED.promptVersion('v1', SYSTEM), url, subs.map(s => `${s.key}|${s.label}|${s.moment}`).sort()];

const clean = (v, n = 200) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const modelFor = () => clean(process.env.REELS_CLIP_JUDGE_MODEL, 80) || REEL_JUDGE_MODEL;
// Claude 5.5 models think (adaptive) and reject a non-default temperature.
const isClaude = model => /^anthropic\//.test(String(model || ''));

const SYSTEM = [
  'You are the clip judge for EssentiallySports (ES) Reels Studio. ES editors make 9:16 sports "breakdown" reels; each scene needs real footage of exactly what its words are about (a named player, team, game or play). You look at a few frames of each candidate clip (in time order, with their times) and its post text, and you say what it really shows. A clip you pass goes on air under that scene; a wrong player or a studio show on air is the worst outcome, a missed good clip is a smaller one.',
  'IDENTIFY ONLY FROM EVIDENCE: a jersey name or number you can read, a team uniform and colours plus a team logo or broadcast score bug, an on-screen caption, or the post text. Name a player only when one of those identifies them; otherwise leave players empty. Never guess from body type, position or "who it probably is". Uniform colours alone can name a team only when they are unmistakable and match the post text.',
  'Answer with ONE JSON object only (no prose): {"clips":[{"i":0,"kind":"game-action|highlight-replay|celebration|practice|press-conference|interview|crowd-stadium|graphic-or-text|studio-talk|other","teams":["..."],"players":["..."],"quality":0-10,"action":[0-10 per frame],"relevance":{"<subject key>":0-10},"moment":{"<subject key>":0-10},"segment":{"start":seconds,"end":seconds},"actionTeam":"...","actionPlayer":"...","textOverlay":true|false,"note":"<= 10 words: what it shows"}]}',
  'kind: game-action = live play from a broadcast or the stands; highlight-replay = a replay or a cut-down of plays; press-conference / interview = a person talking to media at a podium or on the field; studio-talk = analysts at a desk; graphic-or-text = a stat card, a slate, a tweet screenshot.',
  'quality 0-10: sharp, well framed, no big watermark, no letterbox bars, little burned-in text = high; blurry, tiny, filmed off a screen, mostly text = low.',
  'action 0-10 per frame: how much sport is happening (a snap, a catch, a run, a hit, a swing, a celebration = high; a scoreboard, a talking head, a logo slate, the crowd = low).',
  'relevance 0-10 for EVERY subject key given: the named player clearly on screen, or the named team playing = 8-10; the right team but another player, or the player not clearly identifiable = 5-6; another team or an unrelated clip = 0-2. A press conference of that person counts fully only when the subject is about what they said. Be strict: a clip is used only at 7 or more.',
  'moment 0-10 for every subject that names a moment (a season, a game, an opponent, a play, an injury): how well the clip shows THAT moment. 0 when it clearly shows something else, 5 when you cannot tell. Omit subjects without a moment.',
  'segment: the best 2-8 s of the clip for the subject, in seconds, from the frame times given (around the play, the catch, the answer). Omit when unsure.',
  'actionTeam / actionPlayer: the team (its full name) and the player who MAKE the featured play (the scorer, the shooter, the blocker), from the same evidence; "" when you cannot tell. A block by the opponent is the opponent\'s play.',
].join('\n');

function priceOf(model) { return C.PRICES[model] || (GATEWAY_PRICES && GATEWAY_PRICES[model]) || C.PRICES[C.JUDGE.model]; }
// The cap check for one call, at this model's real price (+ thinking for Claude).
function estimateFor(model, clips, frames) {
  const base = C.judgeCost({ clips, frames, model: C.PRICES[model] ? model : C.JUDGE.model });
  if (C.PRICES[model] || !priceOf(model)) return base;
  const p = priceOf(model);
  const input = C.JUDGE.promptTokens + clips * (frames * C.JUDGE.tokensPerFrame + 80);
  const output = clips * C.JUDGE.outTokensPerClip + (isClaude(model) ? 600 : 0);
  return (input * p.input + output * p.output) / 1e6;
}
function costOf(model, usage) { const p = priceOf(model); return ((usage.input || 0) * p.input + (usage.output || 0) * p.output) / 1e6; }

function userContent(clips, subjects) {
  const parts = [{ type: 'text', text: `Subjects (key: label [moment]): ${subjects.map(s => `${s.key}: ${s.label}${s.moment ? ` [moment: ${s.moment}]` : ''}`).join(' | ') || 'none'}\nClips: ${clips.length}` }];
  clips.forEach((clip, i) => {
    parts.push({ type: 'text', text: `Clip ${i} from @${clean(clip.handle, 40) || 'unknown'}: "${clean(clip.text, 220)}" (${clip.frames.length} frames${clip.times.length ? ` at ${clip.times.map(t => `${Number(t).toFixed(1)}s`).join(', ')}` : ''})` });
    clip.frames.forEach(url => parts.push({ type: 'image_url', image_url: { url } }));
  });
  return parts;
}

// One Gateway call (OpenAI-compatible: works for Gemini and Claude).
async function callModel({ model, clips, subjects, timeoutMs = JUDGE_TIMEOUT_MS, fetchImpl = fetch }) {
  const response = await fetchImpl(`${GATEWAY}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${process.env.AI_GATEWAY_API_KEY}` },
    body: JSON.stringify({
      // Claude: room for its (adaptive) thinking and no temperature (Claude
      // 5.5 models reject a non-default one: the Haiku fallback could never
      // have answered with temperature 0.1).
      model, max_tokens: isClaude(model) ? 3000 + clips.length * 400 : 300 + clips.length * 300,
      ...(isClaude(model) ? {} : { temperature: 0.1 }),
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: userContent(clips, subjects) }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(data?.error?.message || `Clip judge failed: ${response.status}`), { status: response.status });
  const text = String(data?.choices?.[0]?.message?.content || '');
  const u = data?.usage || {};
  const usage = { input: u.prompt_tokens || 0, output: u.completion_tokens || 0 };
  const m = text.match(/\{[\s\S]*\}/);
  let parsed = null;
  try { parsed = m ? JSON.parse(m[0]) : null; } catch { parsed = null; }
  if (!parsed || !Array.isArray(parsed.clips)) throw Object.assign(new Error('The clip judge returned no JSON.'), { usage });
  return { parsed, usage };
}

async function judgeClips({ clips = [], subjects = [], budgetUsd = C.JUDGE.maxUsdPerReel, track, fetchImpl = fetch, now = Date.now } = {}) {
  if (!gatewayConfigured()) return { ok: false, reason: 'off', error: 'AI is off: clips are ranked without the vision check.' };
  if (featureDisabled(FEATURE)) return { ok: false, reason: 'feature-off', error: 'The clip check is switched off: clips are ranked without it.' };
  const subs = (Array.isArray(subjects) ? subjects : []).slice(0, 12).map(s => ({ key: C.norm(s && s.key).slice(0, 40), label: clean(s && s.label, 60), moment: clean(s && s.moment, 60) })).filter(s => s.key);
  const list = (Array.isArray(clips) ? clips : []).slice(0, C.JUDGE.perCall).map(c => ({
    url: clean(c && c.url, 300), text: clean(c && c.text, 280), handle: clean(c && c.handle, 40),
    frames: (Array.isArray(c && c.frames) ? c.frames : []).filter(f => typeof f === 'string' && f.length <= MAX_FRAME_CHARS && DATA_URL.test(f)).slice(0, C.JUDGE.framesPerClip + 1),
    times: (Array.isArray(c && c.times) ? c.times : []).map(Number).filter(Number.isFinite).slice(0, C.JUDGE.framesPerClip + 1),
    // v4: the clip's length and the beat's, for the best segment.
    durationSec: Math.max(0, Math.min(600, Number(c && c.durationMs) / 1000 || 0)),
    wantSec: Math.max(0.5, Math.min(30, Number(c && c.wantMs) / 1000 || 2.5)),
  })).filter(c => /^https:\/\//.test(c.url) && c.frames.length);
  // v4: every judgement carries the best segment inside its clip ({start,end}
  // seconds): the model's when it gave one inside the clip, else the window
  // of the beat's length around the frame with the most action.
  const withSegment = (j, clip) => {
    if (!j) return j;
    const len = clip.durationSec || 0;
    const own = j.segment && (!len || j.segment.end <= len + 0.5) ? j.segment : null;
    const seg = own ? { ...own, ...(len && len < clip.wantSec - 0.05 ? { short: true } : {}) } : C.judgeSegment(j.action, clip.times, len, clip.wantSec);
    return seg ? { ...j, segment: seg } : j;
  };
  if (!list.length) return { ok: false, status: 400, error: 'No clip frames to judge.' };

  const judgements = {};
  const todo = [];
  list.forEach(c => {
    const hit = CACHE.get(c.url);
    if (hit && now() - hit.at < TTL_MS && subs.every(s => s.key in hit.j.relevance && (!s.moment || s.key in (hit.j.moment || {})))) judgements[c.url] = withSegment(hit.j, c);
    else todo.push(c);
  });
  const primary = modelFor();
  const covers = j => j && typeof j === 'object' && j.relevance && typeof j.relevance === 'object' && subs.every(s => s.key in j.relevance && (!s.moment || s.key in (j.moment || {})));
  if (todo.length) {
    const shared = await SHARED.getMany(SHARED_CACHE_NS, todo.map(c => sharedParts(primary, c.url, subs)));
    const still = [];
    todo.forEach((c, i) => {
      const j = shared[i];
      if (covers(j)) {
        CACHE.set(c.url, { at: now(), j });
        judgements[c.url] = withSegment(j, c);
      } else still.push(c);
    });
    todo.splice(0, todo.length, ...still);
  }
  if (!todo.length) return { ok: true, judgements, cost: 0, model: '', cached: list.length, skipped: 0 };

  // The per-reel cap: never start a call the budget cannot cover.
  const budget = Math.max(0, Math.min(C.JUDGE.maxUsdPerReel, Number(budgetUsd)));
  const estimate = estimateFor(primary, todo.length, Math.max(...todo.map(c => c.frames.length)));
  if (!(budget > 0) || estimate > budget) return { ok: true, judgements, cost: 0, model: '', cached: list.length - todo.length, skipped: todo.length, capped: true };

  let cost = 0;
  let used = '';
  for (const model of [primary, REEL_JUDGE_FALLBACK].filter((m, i, a) => a.indexOf(m) === i)) {
    const started = now();
    if (model !== primary && cost + estimateFor(model, todo.length, C.JUDGE.framesPerClip) > budget) break;
    try {
      const { parsed, usage } = await callModel({ model, clips: todo, subjects: subs, fetchImpl });
      const c = costOf(model, usage);
      cost += c;
      used = model;
      await logUsage(track && { ...track, feature: FEATURE }, { model, ok: true, input_tokens: usage.input, output_tokens: usage.output, cost_usd: Number(c.toFixed(6)), duration_ms: now() - started });
      const fresh = [];
      parsed.clips.forEach(row => {
        const clip = todo[Number(row && row.i)];
        if (!clip) return;
        const j = withSegment(C.validateJudgement(row, clip.frames.length), clip);
        if (!j) return;
        judgements[clip.url] = j;
        CACHE.set(clip.url, { at: now(), j });
        fresh.push({ keyParts: sharedParts(primary, clip.url, subs), value: j });
      });
      if (fresh.length) await SHARED.setMany(SHARED_CACHE_NS, fresh, SHARED_TTL_DAYS);
      if (CACHE.size > 600) [...CACHE.keys()].slice(0, 200).forEach(k => CACHE.delete(k));
      break;
    } catch (error) {
      const usage = error.usage || { input: 0, output: 0 };
      const c = costOf(model, usage);
      cost += c;
      await logUsage(track && { ...track, feature: FEATURE }, { model, ok: false, input_tokens: usage.input, output_tokens: usage.output, cost_usd: Number(c.toFixed(6)), duration_ms: now() - started, error: String(error.message || error).slice(0, 200) });
    }
  }
  if (!used) return { ok: false, reason: 'error', error: 'The clip check did not answer: clips are ranked without it.', cost: Number(cost.toFixed(6)) };
  return { ok: true, judgements, cost: Number(cost.toFixed(6)), model: used, cached: list.length - todo.length, skipped: 0 };
}

module.exports = { judgeClips, callModel, SYSTEM, FEATURE, CACHE, REEL_JUDGE_MODEL, REEL_JUDGE_BEST, REEL_JUDGE_FALLBACK, JUDGE_TIMEOUT_MS, _test: { userContent, costOf, estimateFor, isClaude, priceOf, sharedParts, SHARED_CACHE_NS, SHARED_TTL_DAYS } };
