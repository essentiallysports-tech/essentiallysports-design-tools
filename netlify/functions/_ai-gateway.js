'use strict';
// FrameUp AI through the Vercel AI Gateway: one key (AI_GATEWAY_API_KEY, set in
// Vercel / .env.local) for every AI feature. FrameUp's own budgets (POLICY: $50
// per person, $300 team a week, owner 2026-11-29) sit under the Gateway account's
// own budget on Vercel (a hard stop the owner sets there). Over any of them, or
// when the Gateway reports its budget used up (a 402, or a 429/403 with budget
// words), FrameUp runs in free mode: every tool uses its no-AI path (rules,
// templates, ES photos, code ranking) and replies { ok: true, mode: 'free' }.
//
// Which model a call runs on: see "Model routing" below. Every feature is
// mapped to a tier (reason = Claude Opus 5.5, fast = Claude Sonnet 5.5, vision,
// critic, search, transcribe); the caller's own tier ('light' / 'main' / 'best'
// ...) is the last fallback. Inventory: project-docs/ai-models.md.
//
// Every call's token use and cost is saved to public.frameup_ai_usage (one row
// per call, written with the signed-in user's own session), which the
// Dashboard's "AI spend" panel reads.
//
// Guardrails (project-docs/ai-strategy-and-costs.md, "What shipped"):
//   aiSpendGate()  kill switch (AI_DISABLE) + per-person and team weekly $ caps
//                  (POLICY; AI_USER_WEEKLY_LIMIT_USD / AI_TEAM_WEEKLY_LIMIT_USD can
//                  only lower them), fail open with a warning event, or closed
//                  with AI_FAIL_CLOSED=1. Over a cap: { free } -> freeModeGate().
//   withAiMode()   wraps every AI handler: per-request free-mode store + reply shape.
//   AI_ECONOMY=1   routes the best (Sonnet) tier to main (Haiku) and turns the
//                  model-routing upgrades off.
//   aiText / aiWebResearch / aiImage refuse a switched-off feature before any fetch.

const { AsyncLocalStorage } = require('node:async_hooks');
const { authConfig } = require('./_supabase-auth.js');
const { teamThresholdAlert } = require('./_ai-alerts.js');
const instanceCache = require('./_instance-cache.js');

const GATEWAY = 'https://ai-gateway.vercel.sh/v1';
// The callers' own tiers (before routing). A routed call ends on the caller's
// tier model, so these stay as the proven fallback.
const MODELS = {
  light: process.env.AI_LIGHT_MODEL || 'openai/gpt-oss-20b',
  main: process.env.AI_MAIN_MODEL || 'anthropic/claude-haiku-5.5',
  // Cheap web search (Video Ads clip finding). Web search needs a Claude model,
  // so the cheapest Claude tier, not the (non-Claude) light model.
  search: process.env.AI_SEARCH_MODEL || 'anthropic/claude-haiku-5.5',
  // Generate's art-director review: a different model family from the writer,
  // so it does not just approve its own style.
  review: process.env.AI_REVIEW_MODEL || 'openai/gpt-6-luna',
  // Only for designs that still score low, or when someone asks for the best version.
  best: process.env.AI_BEST_MODEL || 'anthropic/claude-sonnet-5.5',
  // gen5: Generate's art director (owner: "use a good model if it's needed to
  // create good designs"). One call a run, logged and capped per run.
  top: process.env.AI_TOP_MODEL || 'anthropic/claude-opus-5.5',
  // Scene/background images, only on an explicit click. Cheapest good model.
  image: process.env.AI_IMAGE_MODEL || 'bfl/flux-3-image-klein',
  // Backup text model on the Gateway, used when Groq isn't configured (Generate
  // writer, Trends): an open-weights model from a different family than Claude.
  backup: process.env.AI_BACKUP_MODEL || 'openai/gpt-oss-120b',
};
// Speech to text on the Gateway (Reels captions). ElevenLabs Scribe v2 returns
// word-level timestamps by default, which the caption editor needs.
const TRANSCRIPTION_MODEL = process.env.AI_TRANSCRIPTION_MODEL || 'elevenlabs/scribe-v2';
// USD per generated image (Gateway list prices, 2026-11, ~1MP). Unknown models count at 0.07.
const IMAGE_PRICES = {
  'bfl/flux-3-image-klein': 0.011,
  'meta/muse-image-1.0': 0.01,
  'google/gemini-3.1-flash-lite-image': 0.034,
  'google/gemini-3.1-flash-image': 0.067,
  // Hero FI restyle (image edit, 1K). The Gateway's usage.cost wins when it is
  // in the reply (measured 0.0422 on 2026-12-08: list price plus reasoning tokens).
  'google/gemini-nano-banana-2.1': 0.0336,
  'openai/gpt-image-2': 0.05,
  // Newsletter cut-out (fi-restyle.js op 'cutout'): token-priced; measured
  // $0.0434-0.0435 for a 1536x1024 medium edit with a see-through background
  // (2026-12-24, providerMetadata.gateway.cost).
  'openai/gpt-image-2.6-sunburst': 0.044,
};
// USD per 1M tokens. Unknown models count at main rates (scripts/test-ai-guardrails.mjs
// fails if a default model has no entry).
// Anthropic rows are Anthropic's list prices (platform.claude.com/docs/en/about-claude/pricing,
// checked 2026-11-17); the Gateway bills provider list price with no markup:
//   Haiku 5.5   $0.10 in / $0.50 out for prompts up to 100K tokens ($0.50 / $2.50 above: longContext),
//               cache read 0.1x = $0.01, 5-minute cache write 1.25x = $0.125.
//   Sonnet 5.5  $2 / $10, cache read $0.10 (0.05x, was wrongly $0.20 here), cache write $2.50.
//   Opus 5.5    $4 / $20, cache read $0.20 (0.05x), cache write $5.
// The OpenAI rows are the Gateway's list prices (ai-gateway.vercel.sh/v1/models,
// checked 2026-11-29); re-check them in the monthly review.
// Cache writes are priced at the 5-minute TTL (the only TTL FrameUp sends).
// A model with no row (an env override) is priced at the reason tier (Opus
// rates), so a usage row over-counts rather than under-counts and caps hold.
const PRICES = {
  'openai/gpt-oss-20b': { input: 0.03, output: 0.14 },
  'openai/gpt-oss-120b': { input: 0.10, output: 0.50 },
  'openai/gpt-6-luna': { input: 0.10, output: 0.50, cacheRead: 0.01, cacheWrite: 0.125 },
  // critic tier (a second opinion from another model family) and its cheaper sibling.
  'openai/gpt-6.2-astra': { input: 8, output: 40, cacheRead: 0.40, cacheWrite: 10 },
  'openai/gpt-6.2-sol': { input: 2, output: 10, cacheRead: 0.10, cacheWrite: 2.5 },
  'anthropic/claude-haiku-5.5': { input: 0.10, output: 0.50, cacheRead: 0.01, cacheWrite: 0.125, longContext: { above: 100000, input: 0.50, output: 2.50, cacheRead: 0.05, cacheWrite: 0.625 } },
  'anthropic/claude-sonnet-5.5': { input: 2, output: 10, cacheRead: 0.10, cacheWrite: 2.5 },
  'anthropic/claude-opus-5.5': { input: 4, output: 20, cacheRead: 0.20, cacheWrite: 5 },
};
// USD per audio minute for speech to text. Gateway ids are from the live model
// list (ai-gateway.vercel.sh/v1/models, 2026-11-18: transcription_duration_cost_per_second
// x 60). Token-billed models (gpt-4o-*, gemini) are estimates from typical audio
// token rates. Bare ids are direct OpenAI (OPENAI_API_KEY). Groq Whisper is free.
const AUDIO_PRICES_PER_MIN = {
  'elevenlabs/scribe-v2': 0.0036667,
  'openai/whisper-1': 0.006,
  'openai/gpt-transcribe': 0.0045,
  'openai/gpt-4o-transcribe': 0.006,
  'openai/gpt-4o-mini-transcribe': 0.003,
  'google/gemini-3.5-transcribe': 0.004,
  'mistral/voxtral-mini-transcribe-3': 0.0035,
  'mistral/voxtral-small-transcribe-3': 0.004,
  'microsoft/mai-transcribe-2': 0.0016668,
  'spacexai/grok-stt': 0.00168,
  'fish-audio/transcribe-1': 0.006,
  'gpt-4o-transcribe': 0.006,
  'gpt-4o-mini-transcribe': 0.003,
  'whisper-1': 0.006,
};
function audioCostUsd(model, seconds) {
  const rate = AUDIO_PRICES_PER_MIN[model] ?? 0.006;
  return Math.max(0, Number(seconds) || 0) / 60 * rate;
}
const USAGE_TABLE = 'frameup_ai_usage';

// False in free mode too (over a weekly budget, see "Free mode" below), so every
// caller's existing no-AI path (rules, templates, code ranking) runs instead.
function gatewayConfigured() {
  return Boolean(process.env.AI_GATEWAY_API_KEY) && String(process.env.GENERATE_AI || '').toLowerCase() !== 'rules' && !freeModeReason();
}

function costUsd(model, usage = {}) {
  let price = PRICES[model] || PRICES[TIER_DEFAULTS.reason] || { input: 4, output: 20 };
  // Haiku 5.5 bills a whole request at the higher rate once the prompt passes 100K tokens.
  const prompt = (usage.input || 0) + (usage.cacheRead || 0) + (usage.cacheWrite || 0);
  if (price.longContext && prompt > price.longContext.above) price = { ...price, ...price.longContext };
  const perToken = rate => (rate || 0) / 1e6;
  return (usage.input || 0) * perToken(price.input)
    + (usage.output || 0) * perToken(price.output)
    + (usage.cacheRead || 0) * perToken(price.cacheRead ?? price.input)
    + (usage.cacheWrite || 0) * perToken(price.cacheWrite ?? price.input);
}

// ─── Guardrail settings (all env, read on every call so a redeploy is not needed in tests) ───
const envFlag = name => /^(1|true|yes|on)$/i.test(String(process.env[name] || '').trim());
// AI_DISABLE=video-ads-find-clips,trend-enrich switches features off. A name also
// covers its sub-features ("generate" covers "generate-director"); "all" or "*"
// switches every AI feature off.
function disabledFeatures() {
  return String(process.env.AI_DISABLE || process.env.AI_DISABLE_FEATURES || '')
    .split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
}
function featureDisabled(feature) {
  const name = String(feature || '').trim().toLowerCase().replace(/-backup$/, '');
  if (!name) return false;
  return disabledFeatures().some(off => off === 'all' || off === '*' || name === off || name.startsWith(`${off}-`));
}
const FEATURE_NAMES = [
  ['generate-rewrite', 'AI rewrites'],
  ['generate-creative', 'Creative designs'],
  ['generate-assistant', 'The design assistant'],
  ['generate-scene-image', 'AI scene images'],
  ['generate', 'AI design writing'],
  ['brief-design-edit', 'Edit with AI'],
  ['brief-design', 'Design from a brief'],
  // Generate + Design from a brief: the read of the ask, the web fact check
  // (current lists, season numbers, exact quotes) and the self-check critic.
  ['design-research', 'Web research for designs'],
  ['trend', 'AI headline ideas'],
  ['newsroom-editor', 'The Newsroom AI editor'],
  ['fi-restyle', 'Hero FI restyle'],
  ['fi-subjects', 'Hero FI subjects'],
  ['fi-cutout', 'Newsletter photo cut-out'],
  ['video-ads-find-clips', 'Clip search'],
  ['video-ads-moments-with-clips', 'Clip search'],
  ['video-ads-copy', 'AI ad copy'],
  ['video-ads-chat', 'The Video Ads assistant'],
  ['video-ads-grammar', 'The AI grammar check'],
  ['video-ads-rating', 'Ad rating'],
  ['meta-ads', 'Competitor ads'],
  ['merch-concepts', 'Merch design ideas'],
  ['merch-copy', 'Merch shop copy'],
  ['merch-refine', 'The merch design chat'],
  ['merch-moments', 'Merch moments'],
  // The context entry comes first: names match by prefix.
  ['merch-brainstorm-context', 'The merch brainstorm web check'],
  ['merch-brainstorm', 'The merch brainstorm room'],
  ['reels-transcription', 'Automatic captions'],
  ['reels-ideas', 'The Reels ideas room'],
  ['reels-radar', 'The Reels trend radar'],
  ['reels-voice-align', 'Voiceover sync'],
  ['reels-photo-verify', 'Reels photo check'],
  ['reels-review', 'The Reels review pass'],
  ['reels-clip-search', 'The Reels AI clip search'],
  ['reels-clip-prescreen', 'The Reels clip pre-screen'],
  // Reels v4: the director (prefix covers reels-director-sonnet), AI edits,
  // the critic, the "Need a script?" helper and the daily house lessons.
  ['reels-director', 'The Reels director'],
  ['reels-revise', 'Reels AI edits'],
  ['reels-critique', 'The Reels critic'],
  ['reels-script-draft', 'The Reels script helper'],
  ['reels-lessons', 'Reels house lessons'],
];
// A call is switched off when its feature or its task is listed.
function trackDisabled(track) {
  return featureDisabled(track?.feature) || featureDisabled(track?.task);
}
function featureOffMessage(feature) {
  const name = String(feature || '').toLowerCase();
  const label = (FEATURE_NAMES.find(([prefix]) => name === prefix || name.startsWith(`${prefix}-`)) || [])[1] || 'This AI feature';
  return `${label} is switched off for now. Everything else in FrameUp still works.`;
}
function featureOffError(feature) {
  return Object.assign(new Error(featureOffMessage(feature)), { status: 503, code: 'feature-off', feature });
}
// AI_ECONOMY=1 routes the expensive tier to a cheaper one: best (Sonnet) runs on
// main (Haiku). Logged rows carry the model that really ran.
const ECONOMY_ROUTES = { best: 'main', top: 'main' };
function economyMode() { return envFlag('AI_ECONOMY'); }
function modelFor(tier, fallback = 'light') {
  const routed = economyMode() && ECONOMY_ROUTES[tier] ? ECONOMY_ROUTES[tier] : tier;
  return MODELS[routed] || MODELS[fallback];
}
function failClosed() { return envFlag('AI_FAIL_CLOSED'); }

// ─── Model routing (AI-core lane, owner 2026-11-29) ─────────────────────────
// Owner: "wherever we are using AI for intelligence, let's use the best models.
// If they are costly, not a problem, but our things should actually work."
// One table (FEATURE_ROUTES) maps every feature to a tier; one table
// (TIER_DEFAULTS) maps every tier to a model. Inventory and the per-feature
// cost change: project-docs/ai-models.md.
//
// Tiers (ids checked against the Gateway's public list,
// ai-gateway.vercel.sh/v1/models, 2026-11-29):
//   reason     anthropic/claude-opus-5.5    planning, choosing, critiquing, writing
//   fast       anthropic/claude-sonnet-5.5  interactive paths with tight latency
//   vision     anthropic/claude-opus-5.5    photo checks, frame and design judging
//   critic     openai/gpt-6.2-astra         a second opinion from another family
//   search     anthropic/claude-opus-5.5    + Anthropic web search (aiWebResearch)
//   transcribe elevenlabs/scribe-v2         unchanged (word timings for captions)
//   image      MODELS.image                 unchanged (aiImage)
// Fallback between tiers: reason -> fast, vision -> fast, critic -> reason,
// search -> fast; then the caller's own model (what it ran on before routing).
//
// Env (read on every call):
//   AI_TIER_<TIER>_MODEL=provider/model    replaces a tier's model (AI_TIER_VISION_MODEL=openai/gpt-6.2-astra)
//   AI_ROUTE_<FEATURE>=<tier>|provider/model|legacy
//                                          pins one feature or task; FEATURE in
//                                          UPPER_SNAKE (AI_ROUTE_BRIEF_DESIGN=fast,
//                                          AI_ROUTE_GENERATE_REVIEW=legacy)
//   AI_ROUTING=off                         every call runs on its caller's tier, as before
//   AI_ECONOMY=1                           same as AI_ROUTING=off, plus best/top -> main
//   AI_ROUTE_OUTPUT_SHARE=0.4              share of maxTokens a reply is expected to use
//
// How one aiText / aiWebResearch call runs. The models are tried in order:
// routed tier, its fallback tier, the caller's own model. An error, timeout,
// refusal, cut-off or empty reply moves to the next; a budget reply (free mode)
// or a switched-off feature stops at once. The caller's timeoutMs is the hard
// limit for the whole call: a model is tried only when its expected time fits
// in its slice, and enough time is kept back for the caller's own model, so a
// slower best model never makes a call fail that worked before. Expected time =
// first-token delay + (maxTokens x OUTPUT_SHARE) at the model's speed
// (MODEL_SPEED: estimates; usage rows log duration_ms, so calibrate from them).
// A route's latencyMs caps the first model's slice on interactive paths, so a
// slow reply falls back to fast instead of keeping someone waiting.
// To give a feature its best model, give the call the timeout its route says
// (FEATURE_ROUTES[].timeoutMs): aiCall() (_ai-call.js) does that by default.
const TIER_DEFAULTS = Object.freeze({
  reason: 'anthropic/claude-opus-5.5',
  fast: 'anthropic/claude-sonnet-5.5',
  vision: 'anthropic/claude-opus-5.5',
  critic: 'openai/gpt-6.2-astra',
  search: 'anthropic/claude-opus-5.5',
});
const TEXT_TIERS = Object.keys(TIER_DEFAULTS);
// Tiers that are not text calls: listed so every feature has a tier, not routed by aiText.
const OTHER_TIERS = ['transcribe', 'image', 'speech', 'video'];
const TIER_FALLBACK = Object.freeze({ reason: 'fast', vision: 'fast', critic: 'reason', search: 'fast', fast: null });
function tierModel(tier, env = process.env) {
  if (tier === 'transcribe') return String(env.AI_TIER_TRANSCRIBE_MODEL || env.AI_TRANSCRIPTION_MODEL || TRANSCRIPTION_MODEL).trim();
  if (tier === 'image') return MODELS.image;
  if (!TIER_DEFAULTS[tier]) return null;
  const override = String(env[`AI_TIER_${tier.toUpperCase()}_MODEL`] || '').trim();
  return /^[a-z0-9-]+\/[a-z0-9.\-]+$/i.test(override) ? override : TIER_DEFAULTS[tier];
}
// Rough speed per model: delay to the first token and output tokens a second.
// Estimates for the gating rule above (not measured through the Gateway yet).
const MODEL_SPEED = Object.freeze({
  'anthropic/claude-opus-5.5': { firstMs: 2500, tps: 55 },
  'anthropic/claude-sonnet-5.5': { firstMs: 1500, tps: 75 },
  'anthropic/claude-haiku-5.5': { firstMs: 700, tps: 150 },
  'openai/gpt-6.2-astra': { firstMs: 3000, tps: 50 },
  'openai/gpt-6.2-sol': { firstMs: 1500, tps: 80 },
  'openai/gpt-6-luna': { firstMs: 700, tps: 150 },
  'openai/gpt-oss-20b': { firstMs: 400, tps: 250 },
  'openai/gpt-oss-120b': { firstMs: 500, tps: 200 },
});
function outputShare(env = process.env) {
  const value = Number(env.AI_ROUTE_OUTPUT_SHARE);
  return value > 0 && value <= 1 ? value : 0.4;
}
function expectedMs(model, maxTokens = 4000, env = process.env) {
  const speed = MODEL_SPEED[model] || { firstMs: 2000, tps: 60 };
  return Math.round(speed.firstMs + (Math.max(256, Number(maxTokens) || 4000) * outputShare(env) / speed.tps) * 1000);
}

// Every feature (and task) FrameUp logs, with its tier. Matched by the longest
// prefix of the call's task, then its feature ("generate-rewrite-shorter" ->
// generate-rewrite). `timeoutMs` is the per-call time the best model needs
// (aiCall uses it); `latencyMs` caps the first model on interactive paths.
// `direct: true` = the module calls its provider itself, not through
// aiText (listed so the tier is decided here; the feature lane wires it).
// scripts/test-ai-routing.mjs fails when a feature in code has no route.
const FEATURE_ROUTES = Object.freeze([
  // Generate (es-generate.js, 180 s function)
  { feature: 'generate', tier: 'reason', timeoutMs: 75000, why: 'Generate writer: the design copy' },
  { feature: 'generate-backup', tier: 'legacy', why: 'Generate writer backup model, a different family on purpose' },
  { feature: 'generate-plan', tier: 'reason', timeoutMs: 34000, latencyMs: 30000, why: 'AI-first: understands the brief (copy vs instructions, shape, photos) beside the research; the writer is told, the code validates' },
  { feature: 'generate-plan-fast', tier: 'fast', timeoutMs: 20000, why: 'The understand step again on Sonnet when Opus fails or is slow' },
  { feature: 'generate-director', tier: 'reason', timeoutMs: 45000, why: 'Creative director: picks the angles and templates' },
  { feature: 'generate-creative', tier: 'reason', timeoutMs: 45000, why: 'Creative designs' },
  { feature: 'generate-creative-director', tier: 'reason', timeoutMs: 45000, why: 'Art director: layouts from the read and assets' },
  { feature: 'generate-creative-director-repair', tier: 'legacy', timeoutMs: 15000, why: 'gen-variety: one cheap repair turn on the caller\'s tier (Haiku) when the set checks fail, before any code swap' },
  { feature: 'generate-creative-judge', tier: 'vision', timeoutMs: 45000, why: 'Judges rendered designs (images)' },
  { feature: 'generate-creative-recheck', tier: 'vision', timeoutMs: 40000, why: 'Re-judges fixed designs (images)' },
  { feature: 'generate-creative-refill', tier: 'vision', timeoutMs: 40000, why: 'gen-final: judges the one refill round of reserve designs when fewer than asked pass the bar (images)' },
  { feature: 'generate-photo-pick', tier: 'vision', timeoutMs: 30000, why: 'Picks / verifies the photo of the right person' },
  { feature: 'generate-asset-guard', tier: 'vision', timeoutMs: 20000, why: 'Checks AI art for people, logos, text' },
  { feature: 'generate-review', tier: 'critic', timeoutMs: 30000, why: 'Art-director review from another model family' },
  { feature: 'generate-escalate', tier: 'reason', timeoutMs: 45000, why: 'Rewrites low-scoring cards' },
  { feature: 'generate-rewrite', tier: 'reason', timeoutMs: 30000, latencyMs: 25000, why: 'Punchier / shorter / new angle (user click)' },
  { feature: 'generate-onbrand', tier: 'reason', timeoutMs: 40000, why: 'On-brand check and fixes' },
  { feature: 'generate-assistant', tier: 'fast', timeoutMs: 25000, latencyMs: 20000, why: 'Design assistant chat in the editor' },
  { feature: 'generate-scene-image', tier: 'image', why: 'AI scene images (aiImage)' },
  { feature: 'generate-direction-events', tier: 'legacy', why: 'Not an AI call (direction feedback rows)' },
  { feature: 'gen-variety-history', tier: 'legacy', why: 'Not an AI call (gen-variety: what Generate showed a person per story, kept in the shared cache)' },
  // Design from a brief (brief-design.js)
  { feature: 'brief-design', tier: 'reason', timeoutMs: 25000, latencyMs: 22000, why: 'Fills the shortlisted templates from the brief: picks the template' },
  { feature: 'brief-design-repair', tier: 'reason', timeoutMs: 15000, why: 'Repairs a fill that failed the checks' },
  { feature: 'brief-design-plan', tier: 'reason', timeoutMs: 34000, latencyMs: 30000, why: 'AI-first: understands any brief (copy vs instructions, structure) and plans the designs per slide' },
  { feature: 'brief-design-plan-repair', tier: 'reason', timeoutMs: 12000, why: 'One repair turn for plan designs that failed a hard check' },
  { feature: 'brief-design-plan-fast', tier: 'fast', timeoutMs: 20000, why: 'The understand step again on Sonnet when Opus fails or is slow (first good plan wins)' },
  { feature: 'brief-design-rewrite', tier: 'reason', timeoutMs: 20000, latencyMs: 15000, why: 'Rewrite buttons on a brief design' },
  { feature: 'brief-design-photo', tier: 'vision', timeoutMs: 20000, why: 'Photo pick for a brief design' },
  // Layout AI (_layout-ai.js via brief-design modes 'layout' / 'layout-critic', flag ?layouts=on)
  { feature: 'brief-design-layout', tier: 'reason', timeoutMs: 38000, why: 'Designs a new layout (scene spec) for the brief\'s data; one repair turn' },
  { feature: 'brief-design-layout-edit', tier: 'reason', timeoutMs: 34000, why: 'Edit with AI on an AI layout: a new arrangement on Opus; small edits pin the fast tier' },
  { feature: 'brief-design-layout-critic', tier: 'vision', timeoutMs: 28000, why: 'Judges the rendered new layouts (images) and suggests one improvement round' },
  // FrameUp Assistant (assistant.js): the editor chat; calls aiToolTurn itself (tool use), Sonnet unless the person picks Opus
  { feature: 'frameup-assistant', tier: 'fast', direct: true, timeoutMs: 45000, why: 'FrameUp Assistant chat in the editor: plans and calls the brief and Edit with AI tools' },
  { feature: 'brief-design-edit', tier: 'reason', timeoutMs: 18000, latencyMs: 14000, why: 'Edit with AI on a brief design: structural edits on reason, small ones pass tier fast' },
  // Generate + brief: the read of the ask, the web fact check, the critic
  { feature: 'design-research', tier: 'search', timeoutMs: 40000, why: 'Web fact check (current lists, season numbers, quotes)' },
  { feature: 'design-research-intent', tier: 'fast', timeoutMs: 8000, why: 'Reads an unclear instruction' },
  { feature: 'design-research-critic', tier: 'reason', timeoutMs: 15000, why: 'Self-check critic on locked asks' },
  // Trend Design (trend-design.js)
  { feature: 'trend', tier: 'fast', timeoutMs: 35000, why: 'Headline ideas per trend card (automatic, frequent)' },
  // Newsroom (newsroom.js, admins only)
  { feature: 'newsroom-editor', tier: 'fast', timeoutMs: 25000, why: 'Newsroom AI editor: card copy for one page (user click)' },
  // Video Ads (video-ads.js, _ad-rating.js)
  { feature: 'video-ads-find-clips', tier: 'search', timeoutMs: 45000, why: 'Finds the moment and where its clips live' },
  { feature: 'video-ads-find-clips-grok', tier: 'search', direct: true, why: 'X search through Grok (needs X access, so Grok stays)' },
  { feature: 'video-ads-clips', tier: 'search', direct: true, why: 'Clip source fetches per source (no LLM, or Grok)' },
  { feature: 'video-ads-moments-with-clips', tier: 'search', timeoutMs: 45000, why: 'Moments with clips (server mode)' },
  { feature: 'video-ads-moments-with-clips-titles', tier: 'fast', timeoutMs: 12000, why: 'Short clip titles' },
  { feature: 'video-ads-copy', tier: 'reason', timeoutMs: 40000, latencyMs: 30000, why: 'Ad copy variants' },
  { feature: 'video-ads-chat', tier: 'fast', timeoutMs: 25000, latencyMs: 20000, why: 'The Video Ads assistant chat' },
  { feature: 'video-ads-grammar', tier: 'fast', timeoutMs: 20000, why: 'Grammar check on ad copy' },
  { feature: 'video-ads-rating', tier: 'vision', timeoutMs: 40000, why: 'Rates ad frames (images)' },
  { feature: 'meta-ads', tier: 'reason', timeoutMs: 60000, why: 'Competitor ad analysis' },
  { feature: 'meta-ads-fetch', tier: 'legacy', why: 'Not an AI call (Apify ad library)' },
  // Merch (merch.js, _merch-brainstorm.js; 300 s function)
  { feature: 'merch-concepts', tier: 'reason', timeoutMs: 200000, why: 'Merch design concepts' },
  { feature: 'merch-copy', tier: 'reason', timeoutMs: 60000, why: 'Merch shop copy' },
  { feature: 'merch-refine', tier: 'reason', timeoutMs: 90000, why: 'The merch design chat' },
  { feature: 'merch-moments', tier: 'reason', timeoutMs: 90000, why: 'Merch moments from headlines' },
  { feature: 'merch-brainstorm', tier: 'reason', timeoutMs: 90000, why: 'The merch brainstorm room' },
  { feature: 'merch-brainstorm-context', tier: 'search', timeoutMs: 45000, why: 'Brainstorm web check' },
  { feature: 'merch-create', tier: 'legacy', why: 'Not an AI call (Fourthwall create)' },
  // Reels (reel-maker.js, reel-radar.js, es-video-intelligence.js)
  { feature: 'reels-transcription', tier: 'transcribe', why: 'Automatic captions (aiTranscribe; Groq Whisper first, free)' },
  { feature: 'reels-voice-align', tier: 'transcribe', why: 'Voiceover word timings' },
  { feature: 'reels-voice-sample', tier: 'speech', direct: true, why: 'ES house voice sample (TTS)' },
  { feature: 'reels-voice-diag', tier: 'speech', direct: true, why: 'Voice diagnostics' },
  { feature: 'reels-music', tier: 'speech', direct: true, why: 'AI music bed' },
  { feature: 'reels-ideas', tier: 'reason', timeoutMs: 40000, latencyMs: 30000, why: 'The Reels ideas room' },
  { feature: 'reels-radar', tier: 'reason', timeoutMs: 45000, why: 'The Reels trend radar briefs' },
  { feature: 'reels-radar-find', tier: 'legacy', why: 'Not an AI call (radar clip fetch)' },
  { feature: 'reels-photo-verify', tier: 'vision', timeoutMs: 30000, why: 'Reels photo check' },
  { feature: 'reels-review', tier: 'reason', timeoutMs: 20000, why: 'The Reels review pass on sourced clips' },
  // latencyMs caps Opus's slice (hotfix 2026-12-01) so Sonnet always keeps a real slice in the same call.
  { feature: 'reels-director', tier: 'reason', timeoutMs: 135000, latencyMs: 75000, why: 'The Reels director: the whole reel plan' },
  { feature: 'reels-revise', tier: 'reason', timeoutMs: 60000, why: 'Reels AI edits' },
  { feature: 'reels-critique', tier: 'reason', timeoutMs: 40000, why: 'The Reels critic' },
  { feature: 'reels-script-draft', tier: 'reason', timeoutMs: 40000, why: 'The "Need a script?" helper' },
  { feature: 'reels-lessons', tier: 'reason', timeoutMs: 60000, why: 'Daily house lessons (cron)' },
  { feature: 'reels-factcheck', tier: 'search', timeoutMs: 40000, why: 'Fact check of a reel plan' },
  { feature: 'reels-scene', tier: 'image', why: 'AI scene stills (aiImage)' },
  { feature: 'reels-ai-clip', tier: 'video', direct: true, why: 'AI video clips (Veo)' },
  { feature: 'reels-frame-pick', tier: 'vision', direct: true, why: 'Best frame of a clip (calls Gemini itself; Reels AI lane to wire)' },
  { feature: 'reels-clip-judge', tier: 'vision', direct: true, why: 'Judges clip frames (calls Gemini itself; Reels AI lane to wire)' },
  { feature: 'reels-clip-search', tier: 'fast', timeoutMs: 24000, why: 'Reels AI-led clip search: one plan of precise queries and trusted accounts per reel (Sonnet: Opus outlived the wait live)' },
  { feature: 'reels-clip-prescreen', tier: 'fast', timeoutMs: 13000, why: 'Reels clip pre-screen: drops clear wrong-player / wrong-game candidates before the judge' },
  // Clips library (clips-prefetch.js daily, _clip-classify.js)
  { feature: 'clips-classify', tier: 'vision', timeoutMs: 40000, why: 'Classifies clip thumbnails' },
  { feature: 'clips-prefetch', tier: 'vision', timeoutMs: 40000, why: 'Daily clip prefetch (classify step)' },
  // Images and cut-outs (not text calls)
  { feature: 'remove-bg', tier: 'image', direct: true, why: 'Background removal' },
  { feature: 'gen-assets', tier: 'image', direct: true, why: 'Generated art (_asset-service.js)' },
  // Hero FI (fi-restyle.js, admins first)
  { feature: 'fi-restyle', tier: 'image', why: 'Hero FI B&W restyle of one licensed photo (aiImageEdit)' },
  { feature: 'fi-subjects', tier: 'legacy', why: 'Hero FI: the people named in a headline (cheapest light model, JSON)' },
  { feature: 'fi-cutout', tier: 'image', why: 'Newsletter (NFL Scorecard) cut-out + ES B&W guide of one licensed photo (aiImageEdit, GPT Image)' },
]);
const ROUTE_TIERS = new Set([...TEXT_TIERS, ...OTHER_TIERS, 'legacy']);
function routeEnvName(name) { return `AI_ROUTE_${String(name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`; }
function matchRoute(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return null;
  let best = null;
  for (const route of FEATURE_ROUTES) {
    if ((key === route.feature || key.startsWith(`${route.feature}-`)) && (!best || route.feature.length > best.feature.length)) best = route;
  }
  return best;
}
function routingOff(env = process.env) {
  return /^(0|off|false|no|legacy)$/i.test(String(env.AI_ROUTING || '').trim()) || /^(1|true|yes|on)$/i.test(String(env.AI_ECONOMY || '').trim());
}
// The route for one call: { tier, model?, route, source }. tier 'legacy' (or null)
// means "the caller's own tier only". Never throws.
function routeFor({ feature, task } = {}, env = process.env) {
  const legacy = source => ({ tier: 'legacy', model: null, route: null, source });
  if (routingOff(env)) return legacy('routing-off');
  const names = [task, feature].map(name => String(name || '').trim().toLowerCase()).filter(Boolean);
  if (names.some(name => /-backup$/.test(name))) return legacy('backup');
  // The task's route first, unless it is not a text tier (the 'gen-assets' task
  // also tags the photo ranking and the art guard, which are text calls).
  const matches = names.map(matchRoute);
  const route = matches.find(match => match && TEXT_TIERS.includes(match.tier)) || matches.find(Boolean) || null;
  // Env pins: the exact task, the exact feature, then the matched route's name.
  for (const name of [...names, route?.feature].filter(Boolean)) {
    const pin = String(env[routeEnvName(name)] || '').trim();
    if (!pin) continue;
    if (/^[a-z0-9-]+\/[a-z0-9.\-]+$/i.test(pin)) return { tier: 'pinned', model: pin, route, source: 'env' };
    if (ROUTE_TIERS.has(pin.toLowerCase())) return { tier: pin.toLowerCase(), model: null, route, source: 'env' };
  }
  if (!route) return legacy('no-route');
  return { tier: route.tier, model: null, route, source: 'table' };
}
// The models one text call tries, in order (deduped): routed tier, fallback
// tiers, then the caller's own model.
function modelChain({ feature, task, legacyModel, env = process.env } = {}) {
  const routed = routeFor({ feature, task }, env);
  const chain = [];
  const add = (model, tier) => { if (model && !chain.some(step => step.model === model)) chain.push({ model, tier }); };
  if (routed.tier === 'pinned') add(routed.model, 'pinned');
  else if (TEXT_TIERS.includes(routed.tier)) {
    for (let tier = routed.tier; tier; tier = TIER_FALLBACK[tier]) add(tierModel(tier, env), tier);
  }
  add(legacyModel, 'caller');
  return { chain, routed };
}
// Errors that should not move on to the next model.
function stopsChain(error) {
  return error?.code === 'free-mode' || error?.code === 'feature-off' || /AI_GATEWAY_API_KEY is not set/.test(String(error?.message || ''));
}
// Runs the chain inside the caller's time limit. attempt(step, sliceMs) does one
// call; needMs(step) is how long that model is expected to take. Returns
// { result, step, failures, skipped }; throws the last error when every model fails.
async function runChain({ chain, timeoutMs, latencyMs, needMs, attempt, onFailure, now = () => Date.now() }) {
  const started = now();
  const deadline = started + Math.max(1000, Number(timeoutMs) || 25000);
  const last = chain[chain.length - 1];
  const failures = [];
  const skipped = [];
  let lastError = null;
  for (let index = 0; index < chain.length; index += 1) {
    const step = chain[index];
    const isLast = index === chain.length - 1;
    const remaining = deadline - now();
    if (remaining < 500) break;
    let slice = remaining;
    if (!isLast) {
      const reserve = Math.min(remaining, Math.max(needMs(last), 0.25 * (deadline - started)));
      slice = remaining - reserve;
      if (index === 0 && latencyMs > 0) slice = Math.min(slice, latencyMs);
      if (slice < needMs(step)) { skipped.push(step.model); continue; }
    }
    try {
      const result = await attempt(step, Math.round(slice));
      return { result, step, failures, skipped };
    } catch (error) {
      const record = { model: step.model, error: String(error?.message || error).slice(0, 160), ...(error && Number.isFinite(error.attemptMs) ? { ms: error.attemptMs } : {}), sliceMs: Math.round(slice) };
      // Every attempt rides on the error the caller gets (per-model debug: model, ms, outcome).
      if (stopsChain(error) || isLast) { try { if (error && typeof error === 'object') { error.attempts = [...failures, record]; error.skipped = skipped.slice(); } } catch { /* frozen */ } throw error; }
      lastError = error;
      failures.push(record);
      if (onFailure) await onFailure(step, error);
    }
  }
  const out = lastError || Object.assign(new Error('The AI ran out of time.'), { code: 'timeout' });
  try { out.attempts = failures.slice(); out.skipped = skipped.slice(); } catch { /* frozen */ }
  throw out;
}
// What /api/ai-status may show about routing (no secrets).
function routingSummary(env = process.env) {
  return {
    on: !routingOff(env),
    tiers: Object.fromEntries([...TEXT_TIERS, 'transcribe', 'image'].map(tier => [tier, tierModel(tier, env)])),
    pinned: Object.keys(env).filter(name => /^AI_ROUTE_[A-Z0-9_]+$/.test(name) && name !== 'AI_ROUTE_OUTPUT_SHARE').sort(),
  };
}

// ─── Budget policy (owner 2026-11-29: $50 a person, $300 the team). Set here, in code
// (was $20 / $45 from 2026-11-20). Over either FrameUp runs in free mode (no AI)
// instead of erroring. The Vercel AI Gateway account has its own weekly budget,
// a hard stop the owner sets on Vercel (gatewayWeeklyUsd records it; it was $50
// when the caps were raised, so until the owner raises it on Vercel the Gateway
// stops first and its budget reply also switches FrameUp to free mode, see
// isGatewayBudgetReply). To change a limit, change POLICY (and the Gateway
// budget on Vercel).
// AI_USER_WEEKLY_LIMIT_USD / AI_TEAM_WEEKLY_LIMIT_USD are optional overrides
// that can only LOWER a limit: a value above the policy (or 0, off, garbage)
// is ignored with a logged 'limit-env-ignored' event and shows in
// /api/ai-status as envIgnored, so an old env value never silently raises it.
const POLICY = Object.freeze({ userWeeklyUsd: 50, teamWeeklyUsd: 300, gatewayWeeklyUsd: 50 });
// Accepts "50", "$50", "50 USD", "50.00", "1,000". null when unset, NaN when unreadable.
function parseUsd(raw) {
  const text = String(raw ?? '').trim().replace(/^\$\s*/, '').replace(/\s*(usd|dollars?)$/i, '').replace(/,/g, '').trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : NaN;
}
function policyLimit(envName, ceiling, env = process.env) {
  const value = parseUsd(env[envName]);
  if (value === null) return { limit: ceiling, ignored: false };
  if (value > 0 && value <= ceiling) return { limit: value, ignored: false };
  return { limit: ceiling, ignored: true, why: value > ceiling ? 'above-policy' : 'not-a-positive-amount' };
}
function limitFor(envName, ceiling) {
  const result = policyLimit(envName, ceiling);
  if (result.ignored) warnEvent('limit-env-ignored', { env: envName, why: result.why, using: ceiling });
  return result.limit;
}
function userWeeklyLimitUsd() { return limitFor('AI_USER_WEEKLY_LIMIT_USD', POLICY.userWeeklyUsd); }
function teamWeeklyLimitUsd() { return limitFor('AI_TEAM_WEEKLY_LIMIT_USD', POLICY.teamWeeklyUsd); }
function envIgnored() {
  return ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD']
    .filter(name => policyLimit(name, name.includes('TEAM') ? POLICY.teamWeeklyUsd : POLICY.userWeeklyUsd).ignored);
}

// ─── Free mode ─────────────────────────────────────────────────────────────
// One request runs in free mode when the person or the team is over this
// week's budget, or the Gateway itself said its budget is used up. Handlers
// wrapped with withAiMode() get a per-request store; aiSpendGate() returns
// { free: reason } and freeModeGate(gate) switches the request to free mode.
// In free mode gatewayConfigured() is false and aiText / aiWebResearch /
// aiImage / aiTranscribe throw a 'free-mode' error before any fetch, so the
// callers' no-AI paths run. The handler's reply then carries
// { ok: true, mode: 'free', reason, notice, resetsAt } (see annotateFree).
const FREE_REASONS = ['user-limit', 'team-limit', 'gateway-budget'];
const FREE_NOTES = {
  user: "You've used this week's AI budget, so FrameUp is in free mode. AI features come back Monday.",
  team: "The team's AI budget for this week is used up, so FrameUp is in free mode. AI features come back Monday.",
};
function freeModeNotice(reason) { return reason === 'user-limit' ? FREE_NOTES.user : FREE_NOTES.team; }
const aiModeStore = new AsyncLocalStorage();
// A Gateway budget reply switches the rest of that request to free mode. The
// next request tries the Gateway again (a refused call costs nothing), so AI
// comes back as soon as the budget does. The time of the last budget reply is
// kept so /api/ai-status can say 'gateway-budget' for a while.
const GATEWAY_BUDGET_RECENT_MS = 10 * 60 * 1000;
let gatewayBudgetAt = 0;
function gatewayBudgetRecent(now = Date.now()) { return gatewayBudgetAt > 0 && now - gatewayBudgetAt < GATEWAY_BUDGET_RECENT_MS; }
function noteFree(reason) {
  const store = aiModeStore.getStore();
  if (store && !store.free) store.free = reason;
}
function markGatewayBudget() {
  gatewayBudgetAt = Date.now();
  warnEvent('gateway-budget', {});
  noteFree('gateway-budget');
}
function freeModeReason() {
  return aiModeStore.getStore()?.free || null;
}
function inFreeMode() { return Boolean(freeModeReason()); }
function enterFreeMode(reason) { if (FREE_REASONS.includes(reason)) noteFree(reason); }
function freeModeError(reason) {
  return Object.assign(new Error(freeModeNotice(reason)), { status: 402, code: 'free-mode', reason, freeMode: true });
}
// A Gateway reply that means "the account's budget / credit is used up":
// 402 always; 429 / 403 only with budget words (a plain rate limit is not it).
function isGatewayBudgetReply(status, message = '') {
  const code = Number(status || 0);
  if (code === 402) return true;
  return (code === 429 || code === 403) && /budget|quota|credit|spend|billing|insufficient|exceeded your|payment/i.test(String(message || ''));
}
// The error a failed Gateway reply throws. A budget reply switches the rest of
// the request to free mode.
function gatewayError(status, message, fallback) {
  if (isGatewayBudgetReply(status, message)) {
    markGatewayBudget();
    return freeModeError('gateway-budget');
  }
  return Object.assign(new Error(message || fallback), { status });
}
// Throws before any fetch when the request is in free mode.
function assertAiMode() {
  const reason = freeModeReason();
  if (reason) throw freeModeError(reason);
}
// For handlers: true (and the request is now in free mode) when the gate's
// reason is a budget; false for anything else (switched off, unknown spend).
function freeModeGate(gate) {
  if (!gate?.free) return false;
  enterFreeMode(gate.free);
  return true;
}
function freeModeInfo(reason) {
  return { mode: 'free', reason, notice: freeModeNotice(reason), resetsAt: nextWeekStartUtc().toISOString() };
}
// Turns a handler reply into the free-mode shape. A 2xx reply keeps its body
// and gains { mode, reason, notice, resetsAt }. An AI-only reply that could not
// run (429 / 500 / 502 / 503) becomes 200 { ok: true, mode: 'free', skipped: true }.
// Old-style budget replies (reason weekly-limit / team-limit / budget) from
// paths that did not enter free mode are converted too.
const SKIPPABLE = new Set([402, 429, 500, 502, 503]);
// The Gateway's (and providers') words for "the account's budget or credit is used up".
const GATEWAY_BUDGET_TEXT = /spend(ing)? limit|budget (has been |was )?(reached|exceeded|used up|exhausted)|insufficient (credit|funds|balance)|quota (exceeded|reached)|exceeded your (current )?quota|payment required|out of credits?/i;
function annotateFree(result, store = {}) {
  if (!result || typeof result.body !== 'string' || !result.body) return result;
  let body;
  try { body = JSON.parse(result.body); } catch { return result; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return result;
  let reason = store.free || null;
  if (!reason) {
    if (body.reason === 'weekly-limit') reason = 'user-limit';
    else if (body.reason === 'team-limit') reason = 'team-limit';
    else if (body.reason === 'budget' && /week|budget is used up|AI budget/i.test(String(body.error || ''))) { reason = 'gateway-budget'; markGatewayBudget(); }
    // A tool that called the Gateway itself and passed its budget reply on (a
    // 402, or the Gateway's own budget words): the Vercel hard stop shows as
    // the calm free-mode note, never as a raw error.
    // A reply that names its own reason (e.g. meta-ads 'apify-credit') is another
    // service's budget and is left alone.
    else if (Number(result.statusCode) >= 400 && (!body.reason || body.reason === 'gateway-budget') && (Number(result.statusCode) === 402 || GATEWAY_BUDGET_TEXT.test(String(body.error || body.detail || body.message || '')))) { reason = 'gateway-budget'; markGatewayBudget(); }
  }
  if (!reason) return result;
  const status = Number(result.statusCode || 200);
  let next;
  let statusCode = status;
  // A reply's own `mode` (e.g. es-generate 'direct') is kept as requestMode.
  const own = body.mode && body.mode !== 'free' ? { requestMode: body.mode } : {};
  if (status < 400) {
    next = { ...body, ...own, ok: body.ok !== false, ...freeModeInfo(reason) };
  } else if (SKIPPABLE.has(status)) {
    const { error, detail, ...rest } = body;
    next = { ...rest, ...own, ok: true, ...freeModeInfo(reason), skipped: true };
    statusCode = 200;
  } else {
    return result;
  }
  return { ...result, statusCode, headers: { ...(result.headers || {}), 'Cache-Control': 'no-store' }, body: JSON.stringify(next) };
}
// Wraps a Netlify-style handler: one free-mode store per request, reply annotated.
function withAiMode(handler) {
  const wrapped = async function aiModeHandler(event, context) {
    const store = { free: null };
    let result;
    try {
      result = await aiModeStore.run(store, () => handler(event, context));
    } catch (error) {
      // A handler that let a Gateway budget error escape still answers calmly.
      const ownReason = error?.reason && !FREE_REASONS.includes(error.reason);
      if (!(store.free || error?.code === 'free-mode' || (!ownReason && (isGatewayBudgetReply(error?.status, error?.message) || (Number(error?.status) >= 400 && GATEWAY_BUDGET_TEXT.test(String(error?.message || ''))))))) throw error;
      if (!store.free && error?.code === 'free-mode' && FREE_REASONS.includes(error.reason)) store.free = error.reason;
      if (!store.free) { markGatewayBudget(); store.free = 'gateway-budget'; }
      result = { statusCode: 503, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: false, error: 'AI is paused.' }) };
    }
    return annotateFree(result, store);
  };
  wrapped.inner = handler;
  return wrapped;
}

// Guard warnings ("spend could not be read", "cache hint rejected") go to the
// server log as one JSON line, at most once a minute per kind, and are counted
// for /api/ai-status.
const guardWarnings = {};
const warnedAt = {};
function warnEvent(kind, detail = {}) {
  guardWarnings[kind] = (guardWarnings[kind] || 0) + 1;
  const now = Date.now();
  if (warnedAt[kind] && now - warnedAt[kind] < 60000) return;
  warnedAt[kind] = now;
  console.warn(JSON.stringify({ event: 'ai-guard-warning', kind, count: guardWarnings[kind], failClosed: failClosed(), ...detail }));
}

// Saves one usage row. Never throws: tracking must not break the feature.
// The measurement columns (cache tokens, task, run id) come from migration
// 20261118120000_ai_guardrails.sql. Until it is applied PostgREST rejects them
// (PGRST204), so the row is re-sent without them and later rows skip them.
const EXTRA_USAGE_COLUMNS = ['cache_read_tokens', 'cache_write_tokens', 'task', 'run_id'];
const usageColumns = { extra: true };
async function logUsage(track, row) {
  if (!track?.token || !track?.email) return;
  const full = {
    user_email: track.email,
    feature: track.feature || 'other',
    ...(track.task ? { task: track.task } : {}),
    ...(track.runId ? { run_id: String(track.runId).slice(0, 80) } : {}),
    ...row,
  };
  const basic = Object.fromEntries(Object.entries(full).filter(([key]) => !EXTRA_USAGE_COLUMNS.includes(key)));
  const send = body => {
    const config = authConfig();
    return fetch(`${config.url}/rest/v1/${USAGE_TABLE}`, {
      method: 'POST',
      headers: {
        apikey: config.publishableKey,
        Authorization: `Bearer ${track.token}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });
  };
  try {
    const withExtra = usageColumns.extra && Object.keys(full).some(key => EXTRA_USAGE_COLUMNS.includes(key));
    const response = await send(withExtra ? full : basic);
    if (withExtra && response && response.status === 400) {
      const error = await response.json().catch(() => null);
      if (error?.code === 'PGRST204' || /column/i.test(String(error?.message || ''))) {
        usageColumns.extra = false;
        await send(basic);
      }
    }
  } catch { /* tracking is best effort */ }
}

// Per-person hourly cap on AI calls (all features), counted in the database so
// it holds across servers and cold starts. Uses the caller's own session and
// the frameup_my_ai_calls_last_hour() function. Fails open: if the count can't
// be read (function missing, timeout) the call goes ahead, so a database hiccup
// never blocks work. The weekly Gateway cap stays the hard limit.
// Owner (2026-11-30): 400 calls an hour per person (was 120) so a staffer can
// make ~10 reels an hour on the best models; the weekly $ caps still apply.
const USER_HOURLY_CALL_LIMIT = Number(process.env.AI_USER_HOURLY_LIMIT || 400);
// Scale (2026-11-30): the hourly count and the weekly spend reads ran on every
// gated AI request (3 Supabase RPCs, the team one summing the whole week).
// A good answer is now remembered for COUNTER_CACHE_MS on this server
// instance, per person (token), and only while it is below COUNTER_SAFE_SHARE
// of its limit: near a limit every request reads the database, so a cap
// trips exactly as before. Unreadable answers are never cached.
// _instance-cache.js: on in deployed functions, off in tests unless asked.
const COUNTER_CACHE_MS = 15 * 1000;
const COUNTER_SAFE_SHARE = 0.9;
async function userOverHourlyLimit(token, limit = USER_HOURLY_CALL_LIMIT) {
  if (!token || !(limit > 0)) return false;
  const ttl = instanceCache.cacheMs(COUNTER_CACHE_MS);
  const cacheKey = ttl ? instanceCache.tokenKey('ai-hour', token) : '';
  if (cacheKey) {
    const cached = instanceCache.get(cacheKey);
    if (cached != null && cached < limit * COUNTER_SAFE_SHARE) return false;
  }
  try {
    const config = authConfig();
    const response = await fetch(`${config.url}/rest/v1/rpc/frameup_my_ai_calls_last_hour`, {
      method: 'POST',
      headers: {
        apikey: config.publishableKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) { warnEvent('hourly-count-unreadable', { why: `http-${response.status}` }); return false; }
    const count = Number(await response.json());
    if (cacheKey && Number.isFinite(count) && count < limit * COUNTER_SAFE_SHARE) instanceCache.set(cacheKey, count, ttl);
    return Number.isFinite(count) && count >= limit;
  } catch {
    warnEvent('hourly-count-unreadable', { why: 'network' });
    return false;
  }
}

// Per-person weekly $ cap on AI spend (all features). The week starts Monday
// 00:00 UTC, the same period the sidebar's "AI usage" card shows. Reads the
// caller's own spend with frameup_my_ai_spend(p_since) and the caller's own
// session. The cap is POLICY.userWeeklyUsd ($50); AI_USER_WEEKLY_LIMIT_USD
// can only lower it (see POLICY above).
//
// When spend can't be read (function missing, timeout) the call goes ahead and
// a warning event is logged ("fails open", right while testing).
// AI_FAIL_CLOSED=1 blocks instead (aiSpendGate, reason "limit-unknown").
const money = limit => (Number.isInteger(limit) ? String(limit) : Number(limit).toFixed(2));
function weeklyLimitMessage(limit = userWeeklyLimitUsd()) {
  return `You've reached this week's $${money(limit)} AI limit. It resets Monday.`;
}
function teamLimitMessage(limit = teamWeeklyLimitUsd()) {
  return `The team has used this week's $${money(limit)} AI budget, so AI features are paused until Monday. Everything else still works.`;
}
const LIMIT_UNKNOWN_MESSAGE = "AI spend can't be checked right now, so AI features are paused for a moment. Try again shortly.";
// Monday 00:00 UTC on or before `now`.
function weekStartUtc(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return start;
}
// Next Monday 00:00 UTC: when this week's budgets reset.
function nextWeekStartUtc(now = new Date()) {
  const next = weekStartUtc(now);
  next.setUTCDate(next.getUTCDate() + 7);
  return next;
}
// Reads one spend RPC with the caller's session. Returns { total } or { unknown: why }.
// With a limit, a total under COUNTER_SAFE_SHARE of it is remembered briefly
// (see COUNTER_CACHE_MS above).
async function readSpend(rpc, token, limit = 0) {
  const since = weekStartUtc().toISOString();
  const ttl = limit > 0 ? instanceCache.cacheMs(COUNTER_CACHE_MS) : 0;
  const cacheKey = ttl ? instanceCache.tokenKey(`ai-spend:${rpc}:${since}`, token) : '';
  if (cacheKey) {
    const cached = instanceCache.get(cacheKey);
    if (cached != null && cached < limit * COUNTER_SAFE_SHARE) return { total: cached };
  }
  const result = await readSpendNow(rpc, token, since);
  if (cacheKey && Number.isFinite(result.total) && result.total < limit * COUNTER_SAFE_SHARE) instanceCache.set(cacheKey, result.total, ttl);
  return result;
}
async function readSpendNow(rpc, token, since) {
  try {
    const config = authConfig();
    const response = await fetch(`${config.url}/rest/v1/rpc/${rpc}`, {
      method: 'POST',
      headers: {
        apikey: config.publishableKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_since: since }),
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return { unknown: `http-${response.status}` };
    const data = await response.json();
    const row = Array.isArray(data) ? data[0] : data;
    const total = Number(row && typeof row === 'object' ? row.total_usd : row);
    if (row == null || (typeof row === 'object' && row.total_usd == null) || !Number.isFinite(total)) return { unknown: 'no-total' };
    return { total };
  } catch (error) {
    return { unknown: error?.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
}
async function checkUserWeekly(token, limit = userWeeklyLimitUsd()) {
  if (!token || !(limit > 0)) return { over: false, unknown: false };
  const spend = await readSpend('frameup_my_ai_spend', token, limit);
  if (spend.unknown) {
    warnEvent('user-spend-unreadable', { why: spend.unknown });
    return { over: false, unknown: true };
  }
  return { over: spend.total >= limit, unknown: false, total: spend.total };
}
// Team weekly $ cap (POLICY.teamWeeklyUsd, $300; AI_TEAM_WEEKLY_LIMIT_USD can lower it). Reads
// frameup_team_ai_spend(p_since), which returns only the team's total.
async function checkTeamWeekly(token, limit = teamWeeklyLimitUsd()) {
  if (!token || !(limit > 0)) return { over: false, unknown: false };
  const spend = await readSpend('frameup_team_ai_spend', token, limit);
  if (spend.unknown) {
    warnEvent('team-spend-unreadable', { why: spend.unknown });
    return { over: false, unknown: true };
  }
  return { over: spend.total >= limit, unknown: false, total: spend.total };
}
// Kept for callers and tests: true when the person is at or over their cap
// (or, with AI_FAIL_CLOSED=1, when their spend can't be read).
async function userOverWeeklyLimit(token, limit = userWeeklyLimitUsd()) {
  const result = await checkUserWeekly(token, limit);
  return result.over || (result.unknown && failClosed());
}
async function teamOverWeeklyLimit(token, limit = teamWeeklyLimitUsd()) {
  const result = await checkTeamWeekly(token, limit);
  return result.over || (result.unknown && failClosed());
}
// One check for every AI handler, before any AI call: the feature's kill
// switch, the person's weekly cap and the team's weekly cap. Returns null when
// the call may go ahead, else { status, reason, error, free? } for a calm reply:
//   feature-off (503), weekly-limit (429, free 'user-limit'), team-limit (429,
//   free 'team-limit'), limit-unknown (503, AI_FAIL_CLOSED=1 only).
// A gate with `free` means "run the no-AI path": pass it to freeModeGate().
async function aiSpendGate(token, { feature } = {}) {
  if (feature && featureDisabled(feature)) return { status: 503, reason: 'feature-off', error: featureOffMessage(feature) };
  const [user, team] = await Promise.all([checkUserWeekly(token), checkTeamWeekly(token)]);
  // Crossing 50/80/100% of the team cap posts a Slack alert straight away
  // (once per threshold per week; needs SLACK_AI_ALERTS_WEBHOOK_URL).
  if (Number.isFinite(team.total)) await teamThresholdAlert({ total: team.total, limit: teamWeeklyLimitUsd(), weekStart: weekStartUtc().toISOString() });
  if (user.over) return { status: 429, reason: 'weekly-limit', free: 'user-limit', error: weeklyLimitMessage() };
  if (team.over) return { status: 429, reason: 'team-limit', free: 'team-limit', error: teamLimitMessage() };
  if ((user.unknown || team.unknown) && failClosed()) return { status: 503, reason: 'limit-unknown', error: LIMIT_UNKNOWN_MESSAGE };
  return null;
}

// Daily cron jobs have no user session. They read the team's week total with
// the service role (frameup_ai_budget_summary) and skip AI work at or over the
// team cap. Never throws; unreadable spend lets the job go ahead (its own
// per-run $ cap still holds) unless AI_FAIL_CLOSED=1.
async function cronSpendGate({ feature } = {}) {
  if (feature && featureDisabled(feature)) return { status: 503, reason: 'feature-off', error: featureOffMessage(feature) };
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const limit = teamWeeklyLimitUsd();
  let total = NaN;
  if (serviceKey) {
    try {
      const config = authConfig();
      const response = await fetch(`${config.url}/rest/v1/rpc/frameup_ai_budget_summary`, {
        method: 'POST',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_since: weekStartUtc().toISOString() }),
        signal: AbortSignal.timeout(2500),
      });
      if (response.ok) total = Number((await response.json())?.total_usd);
    } catch { /* unreadable */ }
  }
  if (!Number.isFinite(total)) {
    warnEvent('team-spend-unreadable', { why: serviceKey ? 'cron-read-failed' : 'cron-no-service-key' });
    return failClosed() ? { status: 503, reason: 'limit-unknown', error: LIMIT_UNKNOWN_MESSAGE } : null;
  }
  if (total >= limit) return { status: 429, reason: 'team-limit', free: 'team-limit', error: teamLimitMessage(limit), total };
  return null;
}

// /api/ai-status: this person's and the team's week, and the mode the next AI
// call would run in. Spend that can't be read is null (and does not switch to free).
async function aiBudgetStatus(token) {
  const userLimit = userWeeklyLimitUsd();
  const teamLimit = teamWeeklyLimitUsd();
  const [mine, team] = token
    ? await Promise.all([readSpend('frameup_my_ai_spend', token, userLimit), readSpend('frameup_team_ai_spend', token, teamLimit)])
    : [{ unknown: 'no-session' }, { unknown: 'no-session' }];
  const userSpent = Number.isFinite(mine.total) ? Number(mine.total.toFixed(4)) : null;
  const teamSpent = Number.isFinite(team.total) ? Number(team.total.toFixed(4)) : null;
  let reason = null;
  if (userSpent != null && userSpent >= userLimit) reason = 'user-limit';
  else if (teamSpent != null && teamSpent >= teamLimit) reason = 'team-limit';
  else if (gatewayBudgetRecent()) reason = 'gateway-budget';
  return {
    mode: reason ? 'free' : 'ai',
    reason,
    notice: reason ? freeModeNotice(reason) : null,
    userLimitUsd: userLimit,
    userSpentUsd: userSpent,
    teamLimitUsd: teamLimit,
    teamSpentUsd: teamSpent,
    gatewayBudgetUsd: POLICY.gatewayWeeklyUsd,
    resetsAt: nextWeekStartUtc().toISOString(),
  };
}
// What the Dashboard and pages may know about the guardrails (no secrets).
function aiGuardConfig() {
  return {
    userWeeklyLimitUsd: userWeeklyLimitUsd(),
    teamWeeklyLimitUsd: teamWeeklyLimitUsd(),
    policy: { ...POLICY },
    envIgnored: envIgnored(),
    hourlyCallLimit: USER_HOURLY_CALL_LIMIT,
    disabled: disabledFeatures(),
    economy: economyMode(),
    routing: routingSummary(),
    failClosed: failClosed(),
    alertsConfigured: Boolean(process.env.SLACK_AI_ALERTS_WEBHOOK_URL),
    weekStart: weekStartUtc().toISOString(),
    warnings: { ...guardWarnings },
  };
}

// Backup providers (Groq, opt-in OpenAI) are called directly, not through the
// Gateway, so they log here instead. Tokens are recorded so the Dashboard counts
// every call; cost stays 0 while Groq is on its free tier (OpenAI is opt-in and
// not priced here). Rows use the feature name plus "-backup".
async function logBackupCall(track, { provider, model, ok, usage, started, error }) {
  if (!track) return;
  await logUsage(track, {
    feature: `${track.feature || 'other'}-backup`,
    model: `${provider}/${model}`,
    ok,
    input_tokens: usage?.prompt_tokens || 0,
    output_tokens: usage?.completion_tokens || 0,
    cost_usd: 0,
    duration_ms: Date.now() - started,
    ...(error ? { error: String(error).slice(0, 200) } : {}),
  });
}

// True when the Gateway refused because the key's spend cap (or credit) ran
// out, so callers can say so calmly instead of showing a raw error.
function isBudgetError(error) {
  if (error?.code === 'free-mode') return true;
  const status = Number(error?.status || 0);
  return status === 402 || /budget|spend|quota|credit|insufficient|spending limit|usage limit/i.test(String(error?.message || ''));
}

// 512 tokens is at least about 1,500 characters of English; under 1,024 characters it can't qualify.
const CACHE_MIN_CHARS = 1024;

// System blocks without their cache hints (the retry when the Gateway rejects them).
function stripCache(blocks) { return blocks.map(({ cache_control: _drop, ...rest }) => rest); }
// The text of a system prompt given as a string or as blocks (for OpenAI models).
function systemText(system) { return Array.isArray(system) ? system.map(block => block?.text || '').filter(Boolean).join('\n\n') : system; }
async function anthropicCall({ model, system, messages, effort, maxTokens, timeoutMs, cacheSystem, allowCutoff = false }) {
  const send = cache => fetch(`${GATEWAY}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.AI_GATEWAY_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      output_config: { effort },
      // cacheSystem marks the (large, unchanging) system prompt as cacheable: cached
      // reads cost 10% of normal input and come back faster. Below the model's
      // minimum size the hint is simply ignored.
      // A system given as blocks (aiCall: the FrameUp context pack first, with
      // its own cache_control) is sent as is; without cache, the hints are dropped.
      ...(system ? { system: Array.isArray(system) ? (cache ? system : stripCache(system)) : (cache ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] : system) } : {}),
      messages,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  // A prompt far below the 512-token cache minimum (Haiku / Sonnet / Opus 5.5)
  // would never cache, so the hint is not sent.
  const cacheable = Array.isArray(system)
    ? system.some(block => block && block.cache_control)
    : Boolean(cacheSystem && system && String(system).length >= CACHE_MIN_CHARS);
  let response = await send(cacheable);
  // If the Gateway rejects the cache hint, retry once as a plain request and say
  // so in the log: otherwise caching looks on while every call is billed twice.
  if (cacheable && response.status === 400) {
    warnEvent('cache-hint-rejected', { model });
    response = await send(false);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw gatewayError(response.status, data?.error?.message, `AI request failed: ${response.status}`);
  // A refusal or a cut-off reply counts as a failure so the caller falls back.
  // (It was billed all the same: the error carries its usage, so the caps count it.)
  const u = data?.usage || {};
  const usage = { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0 };
  if (data?.stop_reason === 'refusal') throw billedError('The AI declined this request.', usage);
  const truncated = data?.stop_reason === 'max_tokens';
  if (truncated && !allowCutoff) throw billedError('The AI reply was cut off.', usage);
  return {
    truncated,
    text: (data?.content || []).filter(block => block.type === 'text').map(block => block.text).join(''),
    usage,
  };
}

// One turn of a tool-using Claude conversation (FrameUp Assistant). Unlike
// anthropicCall it keeps every content block (text, tool_use, thinking), so the
// caller can run the tools and send the whole reply back unchanged next turn
// (thinking blocks must go back as they came). Prompt caching: the system
// blocks carry their own hints (the context pack); the tool list and the
// newest message get one each, so a long chat re-reads its history at 10%.
// A 400 with the hints on is retried once without them. Every attempt is
// logged (track) at its real cost; a refusal is returned, not thrown, so the
// chat can say so. Anthropic models only.
function withCacheHints(tools, messages) {
  const hinted = (tools || []).map((tool, i, all) => (i === all.length - 1 ? { ...tool, cache_control: { type: 'ephemeral' } } : tool));
  const last = messages[messages.length - 1];
  if (!last) return { tools: hinted, messages };
  const blocks = Array.isArray(last.content) ? last.content : [{ type: 'text', text: String(last.content || '') }];
  if (!blocks.length) return { tools: hinted, messages };
  const tail = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } };
  return { tools: hinted, messages: [...messages.slice(0, -1), { ...last, content: [...blocks.slice(0, -1), tail] }] };
}
async function aiToolTurn({ model, system, messages, tools = [], toolChoice = { type: 'auto' }, effort = 'low', maxTokens = 4000, timeoutMs = 45000, track } = {}) {
  if (!process.env.AI_GATEWAY_API_KEY) throw new Error('AI_GATEWAY_API_KEY is not set.');
  if (!String(model || '').startsWith('anthropic/')) throw new Error('aiToolTurn runs Claude models only.');
  if (trackDisabled(track)) throw featureOffError(track.feature || track.task);
  assertAiMode();
  const t0 = Date.now();
  const send = cache => {
    const hinted = cache ? withCacheHints(tools, messages) : { tools, messages };
    return fetch(`${GATEWAY}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.AI_GATEWAY_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        output_config: { effort },
        system: cache ? system : (Array.isArray(system) ? stripCache(system) : system),
        ...(hinted.tools.length ? { tools: hinted.tools, tool_choice: toolChoice } : {}),
        messages: hinted.messages,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  };
  let data = null;
  try {
    let response = await send(true);
    if (response.status === 400) {
      warnEvent('cache-hint-rejected', { model, feature: track?.feature || '' });
      response = await send(false);
    }
    data = await response.json().catch(() => null);
    if (!response.ok) throw gatewayError(response.status, data?.error?.message, `AI request failed: ${response.status}`);
  } catch (error) {
    await logUsage(track, { model, ok: false, input_tokens: 0, output_tokens: 0, cost_usd: 0, duration_ms: Date.now() - t0, error: String(error.message || error).slice(0, 200) });
    throw error;
  }
  const u = data?.usage || {};
  const usage = { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0 };
  const cost = costUsd(model, usage);
  const stopReason = String(data?.stop_reason || '');
  await logUsage(track, {
    model, ok: stopReason !== 'refusal',
    input_tokens: usage.input, output_tokens: usage.output, cache_read_tokens: usage.cacheRead, cache_write_tokens: usage.cacheWrite,
    cost_usd: Number(cost.toFixed(6)), duration_ms: Date.now() - t0,
    ...(stopReason === 'refusal' ? { error: 'refusal' } : {}),
  });
  return { content: Array.isArray(data?.content) ? data.content : [], stopReason, model, cost, usage, ms: Date.now() - t0 };
}

// Callers write messages in the Anthropic shape. When a route sends one to an
// OpenAI model (critic tier, or a vision override), image and text blocks are
// turned into chat-completions parts; plain strings pass through untouched.
function toOpenAiContent(content) {
  if (!Array.isArray(content)) return content;
  return content.map(block => {
    if (block?.type === 'image' && block.source) {
      const url = block.source.type === 'base64' ? `data:${block.source.media_type};base64,${block.source.data}` : block.source.url;
      return { type: 'image_url', image_url: { url } };
    }
    if (block?.type === 'text') return { type: 'text', text: block.text };
    return block;
  });
}
// An error for a reply the provider billed (cut off, refused, empty): it
// carries the usage so the failure is logged at its real cost.
function billedError(message, usage) {
  const error = new Error(message);
  if (usage && (usage.input || usage.output)) error.billedUsage = usage;
  return error;
}
async function openaiCall({ model, system, messages, json, maxTokens, timeoutMs }) {
  const response = await fetch(`${GATEWAY}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${process.env.AI_GATEWAY_API_KEY}` },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
      messages: [...(system ? [{ role: 'system', content: systemText(system) }] : []), ...messages.map(m => (Array.isArray(m?.content) ? { ...m, content: toOpenAiContent(m.content) } : m))],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw gatewayError(response.status, data?.error?.message, `AI request failed: ${response.status}`);
  const u = data?.usage || {};
  const usage = { input: u.prompt_tokens || 0, output: u.completion_tokens || 0 };
  if (data?.choices?.[0]?.finish_reason === 'length') throw billedError('The AI reply was cut off.', usage);
  return {
    text: String(data?.choices?.[0]?.message?.content || ''),
    usage,
  };
}

// tier: the caller's own tier ('light' | 'main' | 'review' | 'best' | 'top' |
// 'backup'), used as the last fallback; the model that runs first comes from
// the feature's route (see "Model routing"). messages: [{ role, content }].
// track: { feature, task, email, token, runId } for spend tracking and routing.
// Returns { text, model, cost, usage, truncated, tier, fallbacks }. Throws when
// every model in the chain fails (the last model's error).
// allowCutoff: return a reply cut off at maxTokens (truncated: true) instead of
// throwing, for callers that can use the complete part (e.g. a JSON list).
// route: optional { tier } or { model } from aiCall(), used instead of the table.
async function aiText({ tier = 'light', system, messages, json = false, effort = 'low', maxTokens = 4000, timeoutMs = 25000, track, cacheSystem = false, allowCutoff = false, route = null } = {}) {
  if (!process.env.AI_GATEWAY_API_KEY) throw new Error('AI_GATEWAY_API_KEY is not set.');
  if (trackDisabled(track)) throw featureOffError(track.feature || track.task);
  assertAiMode();
  const legacyModel = modelFor(tier, 'light');
  if (tier === 'image' || legacyModel === MODELS.image) throw new Error('Use aiImage for image models.');
  const { chain, routed } = textChain({ track, legacyModel, route });
  const started = Date.now();
  const latencyMs = routed.route?.latencyMs || 0;
  const attemptOne = async (step, sliceMs) => {
    const model = step.model;
    const t0 = Date.now();
    try {
      const call = model.startsWith('anthropic/') ? anthropicCall : openaiCall;
      const result = await call({ model, system, messages, json, effort, maxTokens, timeoutMs: sliceMs, cacheSystem, allowCutoff });
      if (!result.text.trim()) throw billedError('The AI returned an empty reply.', result.usage);
      const cost = costUsd(model, result.usage);
      await logUsage(track, {
        model, ok: true,
        input_tokens: result.usage.input, output_tokens: result.usage.output,
        cache_read_tokens: result.usage.cacheRead || 0, cache_write_tokens: result.usage.cacheWrite || 0,
        cost_usd: Number(cost.toFixed(6)), duration_ms: Date.now() - t0,
      });
      return { text: result.text, model, cost, usage: result.usage, truncated: Boolean(result.truncated), ms: Date.now() - t0 };
    } catch (error) {
      // A reply that was billed and then rejected (cut off, refused, empty) still counts against the caps.
      const billed = error && error.billedUsage;
      await logUsage(track, {
        model, ok: false,
        input_tokens: billed ? billed.input : 0, output_tokens: billed ? billed.output : 0,
        ...(billed ? { cache_read_tokens: billed.cacheRead || 0, cache_write_tokens: billed.cacheWrite || 0 } : {}),
        cost_usd: billed ? Number(costUsd(model, billed).toFixed(6)) : 0,
        duration_ms: Date.now() - t0, error: String(error.message || error).slice(0, 200),
      });
      try { if (error && typeof error === 'object') error.attemptMs = Date.now() - t0; } catch { /* frozen error */ }
      throw error;
    }
  };
  const out = await runChain({ chain, timeoutMs, latencyMs, needMs: step => expectedMs(step.model, maxTokens), attempt: attemptOne });
  if (out.failures.length) warnEvent('route-fallback', { feature: track?.feature || '', from: out.failures.map(f => f.model).join(','), to: out.step.model });
  return { ...out.result, tier: out.step.tier, fallbacks: out.failures, skipped: out.skipped, durationMs: Date.now() - started };
}
// The chain for one text call: an explicit route from aiCall wins over the
// table; an env pin (AI_ROUTE_<FEATURE>) or AI_ROUTING=off wins over both.
function textChain({ track, legacyModel, route }) {
  if (route && (route.model || route.tier) && !routingOff() && routeFor(track || {}).source !== 'env') {
    const chain = [];
    const add = (model, tier) => { if (model && !chain.some(step => step.model === model)) chain.push({ model, tier }); };
    if (route.model) add(route.model, 'pinned');
    for (let tier = TEXT_TIERS.includes(route.tier) ? route.tier : null; tier; tier = TIER_FALLBACK[tier]) add(tierModel(tier), tier);
    add(legacyModel, 'caller');
    const table = routeFor(track || {});
    return { chain, routed: { ...table, tier: route.model ? 'pinned' : route.tier, route: { ...(table.route || {}), ...(route.latencyMs ? { latencyMs: route.latencyMs } : {}) }, source: 'call' } };
  }
  return modelChain({ feature: track?.feature, task: track?.task, legacyModel });
}

// Web research: Claude with the built-in web search tool (Video Ads uses it to
// find what happened in a trending moment and where its clips live). maxUses
// caps the searches (each costs about $0.01 on top of tokens). Returns
// { text, urls:[{url,title}], searches, model, cost }. Throws on failure.
// maxCostUsd (optional): a hard per-call cap. A paused search is only continued
// while the spend so far is under the cap and searches are left, so one call
// never runs past maxUses searches; the result carries capped: true when it
// stopped early. With the cap set, a reply with cited links but no text is
// returned (text '') instead of throwing.
// allowedDomains (optional): limits the search tool to those sites (Anthropic
// web_search `allowed_domains`), e.g. ['x.com', 'twitter.com'] for clip search.
const WEB_SEARCH_USD = 0.01;
// Routing: the feature's route (search tier = Opus 5.5) first, then fast, then
// the caller's own tier. A Claude model is tried only when it fits the time
// (expected time + about 3 s a search) and, for a call with maxCostUsd, when
// maxUses searches on it are expected to stay under the cap (about 8k input
// tokens a search): one request can run all its searches, so the cap can't be
// enforced inside a request. Non-Claude models are skipped (web search is
// Anthropic's tool here).
const SEARCH_INPUT_TOKENS = 8000;
const SEARCH_MS = 3000;
async function aiWebResearch({ tier = 'main', system, prompt, maxUses = 4, maxTokens = 3000, timeoutMs = 45000, track, maxCostUsd, allowedDomains, route = null } = {}) {
  if (!process.env.AI_GATEWAY_API_KEY) throw new Error('AI_GATEWAY_API_KEY is not set.');
  if (trackDisabled(track)) throw featureOffError(track.feature || track.task);
  assertAiMode();
  const legacyModel = modelFor(tier, 'main');
  if (!legacyModel.startsWith('anthropic/')) throw new Error('Web research needs a Claude model.');
  const hasCap = Number.isFinite(maxCostUsd) && maxCostUsd > 0;
  const { chain: full, routed } = textChain({ track, legacyModel, route });
  const chain = full.filter(step => step.model.startsWith('anthropic/'))
    .filter(step => step.model === legacyModel || !hasCap || maxUses * (costUsd(step.model, { input: SEARCH_INPUT_TOKENS, output: 300 }) + WEB_SEARCH_USD) <= maxCostUsd);
  const out = await runChain({
    chain, timeoutMs, latencyMs: routed.route?.latencyMs || 0,
    needMs: step => expectedMs(step.model, maxTokens) + maxUses * SEARCH_MS,
    attempt: (step, sliceMs) => webResearchOnce({ model: step.model, system, prompt, maxUses, maxTokens, timeoutMs: sliceMs, track, maxCostUsd, allowedDomains }),
  });
  if (out.failures.length) warnEvent('route-fallback', { feature: track?.feature || '', from: out.failures.map(f => f.model).join(','), to: out.step.model });
  return { ...out.result, tier: out.step.tier, fallbacks: out.failures, skipped: out.skipped };
}
async function webResearchOnce({ model, system, prompt, maxUses, maxTokens, timeoutMs, track, maxCostUsd, allowedDomains }) {
  const started = Date.now();
  const messages = [{ role: 'user', content: prompt }];
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const texts = [];
  const urls = [];
  let searches = 0;
  let capped = false;
  const hasCap = Number.isFinite(maxCostUsd) && maxCostUsd > 0;
  try {
    // A long search can pause mid-turn; it is continued once.
    for (let round = 0; round < 2; round += 1) {
      const response = await fetch(`${GATEWAY}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': process.env.AI_GATEWAY_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          ...(system ? { system } : {}),
          messages,
          tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: maxUses, ...(Array.isArray(allowedDomains) && allowedDomains.length ? { allowed_domains: allowedDomains } : {}) }],
        }),
        // Both rounds share the call's time (a routed call gets a slice of the caller's limit).
        signal: AbortSignal.timeout(Math.max(1000, started + timeoutMs - Date.now())),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw gatewayError(response.status, data?.error?.message, `AI request failed: ${response.status}`);
      const u = data?.usage || {};
      usage.input += u.input_tokens || 0;
      usage.output += u.output_tokens || 0;
      usage.cacheRead += u.cache_read_input_tokens || 0;
      usage.cacheWrite += u.cache_creation_input_tokens || 0;
      searches += Number(u.server_tool_use?.web_search_requests || 0);
      (data?.content || []).forEach(block => {
        if (block.type === 'text' && block.text) texts.push(block.text);
        if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
          block.content.forEach(item => { if (item?.url) urls.push({ url: item.url, title: String(item.title || '').slice(0, 200) }); });
        }
      });
      if (data?.stop_reason !== 'pause_turn') break;
      if (hasCap && (costUsd(model, usage) + searches * WEB_SEARCH_USD >= maxCostUsd || searches >= maxUses)) { capped = true; break; }
      messages.push({ role: 'assistant', content: data.content });
    }
    const text = texts.join('\n').trim();
    if (!text && !(hasCap && urls.length)) throw new Error('The research returned no answer.');
    const cost = costUsd(model, usage) + searches * WEB_SEARCH_USD;
    await logUsage(track, {
      model, ok: true,
      input_tokens: usage.input, output_tokens: usage.output,
      cache_read_tokens: usage.cacheRead, cache_write_tokens: usage.cacheWrite,
      cost_usd: Number(cost.toFixed(6)), duration_ms: Date.now() - started,
    });
    return { text, urls, searches, model, cost, ...(hasCap ? { capped } : {}) };
  } catch (error) {
    // (Tokens and searches already billed count against the caps.)
    const spent = usage.input || usage.output || searches ? costUsd(model, usage) + searches * WEB_SEARCH_USD : 0;
    await logUsage(track, { model, ok: false, input_tokens: usage.input, output_tokens: usage.output, cache_read_tokens: usage.cacheRead, cache_write_tokens: usage.cacheWrite, cost_usd: Number(spent.toFixed(6)), duration_ms: Date.now() - started, error: String(error.message || error).slice(0, 200) });
    throw error;
  }
}

// Speech to text through the Gateway's transcription endpoint
// (vercel.com/docs/ai-gateway/modalities/speech-to-text, REST):
//   POST https://ai-gateway.vercel.sh/v4/ai/transcription-model
//   headers: Authorization: Bearer <key>, ai-gateway-protocol-version: 0.0.1,
//            ai-transcription-model-specification-version: 4, ai-model-id: <model>
//   body:    { audio: <base64>, mediaType, providerOptions? }
//   reply:   { text, segments: [{ text, startSecond, endSecond }], language,
//              durationInSeconds, warnings, providerMetadata }
// Word timing: ElevenLabs puts it in providerMetadata.elevenlabs.words
// ({ text, type, start, end }); whisper-1 gives it with
// providerOptions.openai.timestampGranularities ['word'].
// Returns { text, segments, words: [{ word, start, end }], language,
// durationInSeconds, model, cost }. Logged with the audio cost. Throws on failure.
const GATEWAY_TRANSCRIBE_URL = 'https://ai-gateway.vercel.sh/v4/ai/transcription-model';
function transcriptionWords(data) {
  const meta = data?.providerMetadata || {};
  const listed = [meta.elevenlabs?.words, meta.openai?.words, meta.azure?.words].find(list => Array.isArray(list) && list.length) || [];
  const words = listed
    .filter(item => !item.type || item.type === 'word')
    .map(item => ({ word: String(item.text ?? item.word ?? '').trim(), start: Number(item.start ?? item.startSecond) || 0, end: Number(item.end ?? item.endSecond) || 0 }))
    .filter(item => item.word);
  if (words.length) return words;
  // whisper-1 with word granularity comes back as one segment per word.
  const segments = Array.isArray(data?.segments) ? data.segments : [];
  if (segments.length && segments.every(seg => String(seg.text || '').trim().split(/\s+/).length <= 1)) {
    return segments.map(seg => ({ word: String(seg.text || '').trim(), start: Number(seg.startSecond) || 0, end: Number(seg.endSecond) || 0 })).filter(item => item.word);
  }
  return [];
}
async function aiTranscribe({ audio, mediaType = 'audio/wav', model = TRANSCRIPTION_MODEL, timeoutMs = 60000, track } = {}) {
  if (!process.env.AI_GATEWAY_API_KEY) throw new Error('AI_GATEWAY_API_KEY is not set.');
  if (trackDisabled(track)) throw featureOffError(track.feature || track.task);
  assertAiMode();
  const started = Date.now();
  const providerOptions = /^openai\/whisper/.test(model) ? { openai: { timestampGranularities: ['word', 'segment'] } } : undefined;
  try {
    const response = await fetch(GATEWAY_TRANSCRIBE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.AI_GATEWAY_API_KEY}`,
        'ai-gateway-protocol-version': '0.0.1',
        'ai-transcription-model-specification-version': '4',
        'ai-model-id': model,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ audio, mediaType, ...(providerOptions ? { providerOptions } : {}) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw gatewayError(response.status, data?.error?.message || data?.message, `Transcription failed: ${response.status}`);
    const words = transcriptionWords(data);
    const segments = Array.isArray(data?.segments) ? data.segments : [];
    const lastEnd = Math.max(0, ...words.map(word => word.end), ...segments.map(seg => Number(seg.endSecond) || 0));
    const seconds = Number(data?.durationInSeconds) > 0 ? Number(data.durationInSeconds) : lastEnd;
    const cost = audioCostUsd(model, seconds);
    await logUsage(track, { model, ok: true, input_tokens: 0, output_tokens: 0, cost_usd: Number(cost.toFixed(6)), duration_ms: Date.now() - started });
    return { text: String(data?.text || ''), segments, words, language: data?.language || '', durationInSeconds: seconds, model, cost };
  } catch (error) {
    await logUsage(track, { model, ok: false, input_tokens: 0, output_tokens: 0, cost_usd: 0, duration_ms: Date.now() - started, error: String(error.message || error).slice(0, 200) });
    throw error;
  }
}

// Which speech-to-text providers Reels captions try, in order. Groq first
// (free), then the Gateway, then direct OpenAI. REELS_TRANSCRIBE=gateway|groq|openai
// moves one provider to the front; the others stay as fallbacks. Each step says
// whether its key is present (booleans only) and whether it is billed.
const TRANSCRIBE_PROVIDERS = ['groq', 'gateway', 'openai'];
function transcriptionPlan(env = process.env) {
  const steps = {
    groq: { provider: 'groq', model: env.GROQ_TRANSCRIPTION_MODEL || 'whisper-large-v3-turbo', keyPresent: Boolean(env.GROQ_API_KEY), billed: false },
    gateway: { provider: 'gateway', model: env.AI_TRANSCRIPTION_MODEL || TRANSCRIPTION_MODEL, keyPresent: Boolean(env.AI_GATEWAY_API_KEY) && String(env.GENERATE_AI || '').toLowerCase() !== 'rules', billed: true },
    openai: { provider: 'openai', model: env.OPENAI_TRANSCRIPTION_MODEL || 'gpt-4o-transcribe', keyPresent: Boolean(env.OPENAI_API_KEY), billed: true },
  };
  const prefer = String(env.REELS_TRANSCRIBE || '').trim().toLowerCase();
  const order = TRANSCRIBE_PROVIDERS.includes(prefer) ? [prefer, ...TRANSCRIBE_PROVIDERS.filter(name => name !== prefer)] : TRANSCRIBE_PROVIDERS;
  return order.map(name => ({ ...steps[name], perMinuteUsd: steps[name].billed ? (AUDIO_PRICES_PER_MIN[steps[name].model] ?? 0.006) : 0 }));
}

// One generated image (scenes and backgrounds only; callers write the prompt).
// Image-only models use /images/generations; Gemini image models answer
// through /chat/completions with modalities. Returns { dataUrl, model, cost }.
// Throws on any failure. Logged with images: 1.
async function aiImage({ prompt, model = MODELS.image, size = '1024x1280', timeoutMs = 45000, track } = {}) {
  if (!process.env.AI_GATEWAY_API_KEY) throw new Error('AI_GATEWAY_API_KEY is not set.');
  if (trackDisabled(track)) throw featureOffError(track.feature || track.task);
  assertAiMode();
  const started = Date.now();
  const headers = { 'content-type': 'application/json', Authorization: `Bearer ${process.env.AI_GATEWAY_API_KEY}` };
  try {
    let dataUrl = '';
    if (model.startsWith('google/')) {
      const response = await fetch(`${GATEWAY}/chat/completions`, {
        method: 'POST', headers,
        body: JSON.stringify({ model, modalities: ['text', 'image'], messages: [{ role: 'user', content: prompt }] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw gatewayError(response.status, data?.error?.message, `Image request failed: ${response.status}`);
      dataUrl = String(data?.choices?.[0]?.message?.images?.[0]?.image_url?.url || '');
    } else {
      const response = await fetch(`${GATEWAY}/images/generations`, {
        method: 'POST', headers,
        body: JSON.stringify({ model, prompt, n: 1, size, response_format: 'b64_json', providerOptions: { blackForestLabs: { outputFormat: 'jpeg' } } }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw gatewayError(response.status, data?.error?.message, `Image request failed: ${response.status}`);
      const b64 = data?.data?.[0]?.b64_json;
      if (b64) dataUrl = `data:image/${b64.startsWith('/9j/') ? 'jpeg' : 'png'};base64,${b64}`;
    }
    if (!/^data:image\/(?:png|jpeg|webp);base64,/.test(dataUrl)) throw new Error('The image model returned no image.');
    const cost = IMAGE_PRICES[model] ?? 0.07;
    await logUsage(track, { model, ok: true, input_tokens: 0, output_tokens: 0, images: 1, cost_usd: cost, duration_ms: Date.now() - started });
    return { dataUrl, model, cost };
  } catch (error) {
    await logUsage(track, { model, ok: false, input_tokens: 0, output_tokens: 0, images: 0, cost_usd: 0, duration_ms: Date.now() - started, error: String(error.message || error).slice(0, 200) });
    throw error;
  }
}

// One image EDIT of a supplied photo (Hero FI restyle). Never used to draw a
// person from text: the caller sends a licensed photo and an edit prompt.
// google/* answers through /chat/completions with the photo as an image_url
// content part; openai/* and bfl/* use the JSON /images/edits form. Cost is
// the Gateway's own usage.cost when the reply has it, else IMAGE_PRICES.
// openai/* options (OpenAI image edit fields, sent only when given):
// background ('transparent' | 'opaque' | 'auto'), outputFormat ('png' |
// 'jpeg' | 'webp'), inputFidelity ('high' keeps faces and framing closer),
// quality (default 'medium').
// Returns { dataUrl, model, cost, ms }. Throws on any failure. Logged with images: 1.
async function aiImageEdit({ prompt, images = [], model = 'google/gemini-nano-banana-2.1', timeoutMs = 45000, size = '1536x1024', quality = 'medium', background = '', outputFormat = '', inputFidelity = '', track } = {}) {
  if (!process.env.AI_GATEWAY_API_KEY) throw new Error('AI_GATEWAY_API_KEY is not set.');
  if (trackDisabled(track)) throw featureOffError(track.feature || track.task);
  assertAiMode();
  const refs = (Array.isArray(images) ? images : [images]).map(String).filter(url => /^data:image\/(?:png|jpeg|webp);base64,/.test(url) || /^https:\/\//.test(url));
  if (!refs.length) throw new Error('aiImageEdit needs a photo.');
  const started = Date.now();
  const headers = { 'content-type': 'application/json', Authorization: `Bearer ${process.env.AI_GATEWAY_API_KEY}` };
  try {
    let dataUrl = '';
    let usageCost = NaN;
    if (model.startsWith('google/')) {
      const content = [{ type: 'text', text: prompt }, ...refs.map(url => ({ type: 'image_url', image_url: { url } }))];
      const response = await fetch(`${GATEWAY}/chat/completions`, {
        method: 'POST', headers,
        body: JSON.stringify({ model, modalities: ['text', 'image'], messages: [{ role: 'user', content }] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw gatewayError(response.status, data?.error?.message, `Image edit failed: ${response.status}`);
      dataUrl = String(data?.choices?.[0]?.message?.images?.[0]?.image_url?.url || '');
      usageCost = Number(data?.usage?.cost);
    } else {
      const response = await fetch(`${GATEWAY}/images/edits`, {
        method: 'POST', headers,
        body: JSON.stringify({
          model, prompt, images: refs.map(url => ({ image_url: url })), size, quality, n: 1,
          ...(background ? { background } : {}),
          ...(outputFormat ? { output_format: outputFormat } : {}),
          ...(inputFidelity ? { input_fidelity: inputFidelity } : {}),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw gatewayError(response.status, data?.error?.message, `Image edit failed: ${response.status}`);
      const b64 = data?.data?.[0]?.b64_json;
      if (b64) dataUrl = `data:image/${b64.startsWith('/9j/') ? 'jpeg' : b64.startsWith('UklGR') ? 'webp' : 'png'};base64,${b64}`;
      // OpenAI image models report the Gateway's cost in providerMetadata
      // (usage holds tokens only).
      usageCost = Number(data?.usage?.cost ?? data?.providerMetadata?.gateway?.cost);
    }
    if (!/^data:image\/(?:png|jpeg|webp);base64,/.test(dataUrl)) throw new Error('The image model returned no image.');
    const cost = Number.isFinite(usageCost) && usageCost > 0 ? Math.round(usageCost * 1e6) / 1e6 : (IMAGE_PRICES[model] ?? 0.07);
    const ms = Date.now() - started;
    await logUsage(track, { model, ok: true, input_tokens: 0, output_tokens: 0, images: 1, cost_usd: cost, duration_ms: ms });
    return { dataUrl, model, cost, ms };
  } catch (error) {
    // A client-side timeout / abort: the provider has usually started the
    // image and may still bill it, so the weekly caps count the list price
    // (marked estimated). HTTP errors returned before any generation cost 0.
    const aborted = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    const message = String(error.message || error).slice(0, 160);
    await logUsage(track, {
      model, ok: false, input_tokens: 0, output_tokens: 0, images: 0,
      cost_usd: aborted ? (IMAGE_PRICES[model] ?? 0.07) : 0,
      duration_ms: Date.now() - started,
      error: aborted ? `timeout (cost estimated at list price): ${message}` : message,
    });
    throw error;
  }
}

module.exports = {
  POLICY, parseUsd, policyLimit, userWeeklyLimitUsd, nextWeekStartUtc, cronSpendGate, aiBudgetStatus,
  withAiMode, annotateFree, freeModeGate, enterFreeMode, inFreeMode, freeModeReason, freeModeError, freeModeNotice, freeModeInfo,
  isGatewayBudgetReply, markGatewayBudget, gatewayBudgetRecent, FREE_REASONS, FREE_NOTES,
  _resetFreeMode() { gatewayBudgetAt = 0; },
  gatewayConfigured, aiText, aiToolTurn, aiImage, aiImageEdit, aiWebResearch, costUsd, audioCostUsd, isBudgetError, logBackupCall, logUsage,
  userOverHourlyLimit, userOverWeeklyLimit, teamOverWeeklyLimit, weeklyLimitMessage, teamLimitMessage, weekStartUtc,
  aiSpendGate, aiGuardConfig, featureDisabled, trackDisabled, featureOffMessage, featureOffError, modelFor, economyMode, failClosed, teamWeeklyLimitUsd, warnEvent,
  aiTranscribe, transcriptionPlan, transcriptionWords, TRANSCRIPTION_MODEL,
  MODELS, PRICES, IMAGE_PRICES, AUDIO_PRICES_PER_MIN, ECONOMY_ROUTES, CACHE_MIN_CHARS,
  // Model routing (see "Model routing" above).
  TIER_DEFAULTS, TEXT_TIERS, OTHER_TIERS, TIER_FALLBACK, FEATURE_ROUTES, MODEL_SPEED,
  tierModel, routeFor, modelChain, runChain, expectedMs, routingOff, routingSummary, routeEnvName, matchRoute, toOpenAiContent,
  // Kept for old callers: the per-person limit right now (read on every access).
  get USER_WEEKLY_LIMIT_USD() { return userWeeklyLimitUsd(); },
};
