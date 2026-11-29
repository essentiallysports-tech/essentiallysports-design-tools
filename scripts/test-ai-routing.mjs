// Model routing in netlify/functions/_ai-gateway.js (AI-core lane, 2026-11-29).
//   1. tiers: every tier model is a real priced Gateway id with a speed estimate
//   2. coverage: every feature in code has a route, every route is used in code
//   3. routeFor: table, longest prefix, task first, env pins, AI_ROUTING=off, economy, -backup
//   4. aiText chain: best model first, fallback on error / refusal / cut-off,
//      budget reply stops, a model that can't fit its slice is skipped, latency cap
//   5. aiWebResearch: routed model only under the per-call $ cap
//   6. OpenAI content conversion (critic tier / vision override)
//   7. withAiMode: a Gateway budget reply or thrown budget error -> calm free mode
// All fetches are mocked: no AI, no database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const fnDir = path.resolve('netlify/functions');
const authPath = path.join(fnDir, '_supabase-auth.js');

process.env.AI_GATEWAY_API_KEY = 'gw-test';
for (const name of Object.keys(process.env)) {
  if (/^AI_(ROUTE|TIER)_/.test(name) || ['AI_ROUTING', 'AI_ECONOMY', 'GENERATE_AI', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_MAIN_MODEL', 'AI_LIGHT_MODEL', 'AI_BEST_MODEL', 'AI_SEARCH_MODEL', 'AI_REVIEW_MODEL'].includes(name)) delete process.env[name];
}

let calls = [];
let gatewayReply = null; // (body, href) -> { status, body } | Promise
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
  calls.push({ href, body, signal: options.signal });
  if (href.includes('/rest/v1/')) return reply(201, {});
  if (href.startsWith('https://ai-gateway.vercel.sh/')) {
    if (!gatewayReply) throw new Error('stop: AI reached');
    const r = await gatewayReply(body, href, options);
    return reply(r.status || 200, r.body);
  }
  throw new Error(`unexpected fetch ${href}`);
};
console.warn = () => {};
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: {
  authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }),
  bearerToken: () => '', isEsEmail: () => true, verifyEsUser: async () => ({ ok: true, user: { email: 'd@essentiallysports.com' } }),
} };
const gw = require(path.join(fnDir, '_ai-gateway.js'));
const aiCalls = () => calls.filter(c => c.href.startsWith('https://ai-gateway.vercel.sh/'));
const usageRows = () => calls.filter(c => c.href.includes('/frameup_ai_usage')).map(c => c.body);
const claude = text => ({ body: { content: [{ type: 'text', text }], usage: { input_tokens: 1000, output_tokens: 200 }, stop_reason: 'end_turn' } });
const track = feature => ({ feature, email: 'd@essentiallysports.com', token: 'tok' });
const OPUS = 'anthropic/claude-opus-5.5';
const SONNET = 'anthropic/claude-sonnet-5.5';
const HAIKU = 'anthropic/claude-haiku-5.5';

// ── 1. Tiers ───────────────────────────────────────────────────────────────
{
  assert.deepEqual({ ...gw.TIER_DEFAULTS }, {
    reason: OPUS, fast: SONNET, vision: OPUS, critic: 'openai/gpt-6.2-astra', search: OPUS,
  }, 'tier -> model (ids from ai-gateway.vercel.sh/v1/models, 2026-11-29)');
  for (const [tier, model] of Object.entries(gw.TIER_DEFAULTS)) {
    assert.ok(gw.PRICES[model], `${tier}: ${model} has a PRICES row`);
    assert.ok(gw.MODEL_SPEED[model], `${tier}: ${model} has a speed estimate`);
  }
  for (const model of Object.values(gw.MODELS)) if (model !== gw.MODELS.image) assert.ok(gw.MODEL_SPEED[model], `caller model ${model} has a speed estimate`);
  assert.equal(gw.tierModel('transcribe'), gw.TRANSCRIPTION_MODEL, 'transcription unchanged');
  assert.equal(gw.tierModel('reason', { AI_TIER_REASON_MODEL: 'anthropic/claude-fable-5.2' }), 'anthropic/claude-fable-5.2', 'per-tier env override');
  assert.equal(gw.tierModel('reason', { AI_TIER_REASON_MODEL: 'not a model' }), OPUS, 'a malformed override is ignored');
  // Every tier chain ends in fast (or reason for the critic), never loops.
  for (const tier of gw.TEXT_TIERS) {
    const seen = new Set();
    for (let t = tier; t; t = gw.TIER_FALLBACK[t]) { assert.ok(!seen.has(t), `${tier}: no loop`); seen.add(t); }
  }
  // Cost estimates for the new models (per 1M tokens, Gateway list prices).
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
  near(gw.costUsd('openai/gpt-6.2-astra', { input: 1e6, output: 1e6 }), 48, 'gpt-6.2-astra $8 / $40');
  near(gw.costUsd(OPUS, { input: 4000, output: 1500, cacheRead: 10000 }), 4000 * 4e-6 + 1500 * 20e-6 + 10000 * 0.2e-6, 'Opus with cache reads');
  assert.ok(gw.expectedMs(OPUS, 2000) > gw.expectedMs(SONNET, 2000) && gw.expectedMs(SONNET, 2000) > gw.expectedMs(HAIKU, 2000), 'Opus is slower than Sonnet, Sonnet than Haiku');
}

// ── 2. Coverage: code <-> routes ───────────────────────────────────────────
{
  const files = readdirSync(fnDir).filter(f => f.endsWith('.js'));
  const code = files.map(f => readFileSync(path.join(fnDir, f), 'utf8')).join('\n');
  const found = new Set();
  const add = (name, where) => { if (name && !/^(other|test)$/.test(name)) found.add(`${name}\u0000${where}`); };
  for (const f of files) {
    const src = readFileSync(path.join(fnDir, f), 'utf8');
    for (const m of src.matchAll(/\bfeature:\s*'([a-z0-9-]+)'/g)) add(m[1], f);
    for (const m of src.matchAll(/\bfeature:\s*`([a-z0-9-]+)-\$\{/g)) add(m[1], f);
    for (const m of src.matchAll(/\b[A-Z_]*FEATURE\s*=\s*'([a-z0-9-]+)'/g)) add(m[1], f);
    for (const m of src.matchAll(/\btitleFeature:\s*'([a-z0-9-]+)'/g)) add(m[1], f);
    for (const m of src.matchAll(/\bFEATURES\s*=\s*Object\.freeze\(\{([^}]*)\}/g)) for (const v of m[1].matchAll(/'([a-z0-9-]+)'/g)) add(v[1], f);
    for (const m of src.matchAll(/\?\s*'([a-z]+(?:-[a-z0-9]+)+)'\s*:\s*'([a-z]+(?:-[a-z0-9]+)+)'/g)) if (/feature/i.test(src.slice(Math.max(0, m.index - 80), m.index))) { add(m[1], f); add(m[2], f); }
  }
  const missing = [...found].map(item => item.split('\u0000')).filter(([name]) => !gw.matchRoute(name));
  assert.deepEqual(missing, [], `every feature in code has a route in FEATURE_ROUTES (feature, file): ${JSON.stringify(missing)}`);
  for (const [prefix] of require(path.join(fnDir, '_ai-gateway.js')).FEATURE_ROUTES.map(r => [r.feature])) {
    assert.ok(code.includes(prefix), `route "${prefix}" is used somewhere in netlify/functions (remove it if the feature is gone)`);
  }
  // Every switch-off name (FEATURE_NAMES) has a route too.
  const gwSrc = readFileSync(path.join(fnDir, '_ai-gateway.js'), 'utf8');
  const namesBlock = gwSrc.slice(gwSrc.indexOf('const FEATURE_NAMES = ['), gwSrc.indexOf('];', gwSrc.indexOf('const FEATURE_NAMES = [')));
  for (const m of namesBlock.matchAll(/\['([a-z0-9-]+)',/g)) assert.ok(gw.matchRoute(m[1]), `FEATURE_NAMES "${m[1]}" has a route`);
  for (const route of gw.FEATURE_ROUTES) {
    assert.ok([...gw.TEXT_TIERS, ...gw.OTHER_TIERS, 'legacy'].includes(route.tier), `${route.feature}: known tier ${route.tier}`);
    assert.ok(route.why, `${route.feature}: says why`);
    if (gw.TEXT_TIERS.includes(route.tier) && !route.direct) assert.ok(route.timeoutMs > 0, `${route.feature}: a text route gives the time its best model needs`);
  }
  assert.equal(new Set(gw.FEATURE_ROUTES.map(r => r.feature)).size, gw.FEATURE_ROUTES.length, 'no duplicate routes');
}

// ── 3. routeFor ────────────────────────────────────────────────────────────
{
  assert.equal(gw.routeFor({ feature: 'brief-design' }).tier, 'reason');
  assert.equal(gw.routeFor({ feature: 'generate-rewrite-shorter' }).route.feature, 'generate-rewrite', 'longest prefix');
  assert.equal(gw.routeFor({ feature: 'generate-review' }).tier, 'critic');
  assert.equal(gw.routeFor({ feature: 'design-research', task: 'design-research-intent' }).tier, 'fast', 'the task wins');
  assert.equal(gw.routeFor({ feature: 'generate-asset-guard', task: 'gen-assets' }).tier, 'vision', 'a non-text task route does not hide the text feature');
  assert.equal(gw.routeFor({ feature: 'generate-backup' }).tier, 'legacy', 'backup calls keep their model');
  assert.equal(gw.routeFor({ feature: 'trend-headlines-backup' }).tier, 'legacy');
  assert.equal(gw.routeFor({ feature: 'nothing-like-this' }).source, 'no-route');
  assert.equal(gw.routeFor({ feature: 'brief-design' }, { AI_ROUTE_BRIEF_DESIGN: 'fast' }).tier, 'fast', 'env pins a tier');
  assert.deepEqual(gw.routeFor({ feature: 'brief-design' }, { AI_ROUTE_BRIEF_DESIGN: 'openai/gpt-6.2-sol' }).model, 'openai/gpt-6.2-sol', 'env pins a model');
  assert.equal(gw.routeFor({ feature: 'generate-rewrite-best' }, { AI_ROUTE_GENERATE_REWRITE: 'legacy' }).tier, 'legacy', 'env pin on the route name');
  assert.equal(gw.routeFor({ feature: 'brief-design' }, { AI_ROUTE_BRIEF_DESIGN: 'banana' }).tier, 'reason', 'a bad pin is ignored');
  assert.equal(gw.routeFor({ feature: 'brief-design' }, { AI_ROUTING: 'off' }).tier, 'legacy', 'AI_ROUTING=off');
  assert.equal(gw.routeFor({ feature: 'brief-design' }, { AI_ECONOMY: '1' }).tier, 'legacy', 'economy turns upgrades off');
  assert.equal(gw.routeEnvName('generate-rewrite'), 'AI_ROUTE_GENERATE_REWRITE');
  const { chain } = gw.modelChain({ feature: 'video-ads-copy', legacyModel: HAIKU, env: {} });
  assert.deepEqual(chain.map(s => s.model), [OPUS, SONNET, HAIKU], 'reason -> fast -> the caller\'s model');
  assert.deepEqual(gw.modelChain({ feature: 'generate-review', legacyModel: 'openai/gpt-6-luna', env: {} }).chain.map(s => s.model), ['openai/gpt-6.2-astra', OPUS, SONNET, 'openai/gpt-6-luna']);
  assert.deepEqual(gw.modelChain({ feature: 'generate-director', legacyModel: SONNET, env: {} }).chain.map(s => s.model), [OPUS, SONNET], 'deduped');
  const summary = gw.routingSummary({ AI_ROUTE_BRIEF_DESIGN: 'fast', AI_GATEWAY_API_KEY: 'secret' });
  assert.equal(summary.on, true);
  assert.deepEqual(summary.pinned, ['AI_ROUTE_BRIEF_DESIGN']);
  assert.ok(!JSON.stringify(summary).includes('secret'), 'no secrets');
}

// ── 4. aiText chain ────────────────────────────────────────────────────────
{
  // Plenty of time: the best model runs first and is logged.
  calls = [];
  gatewayReply = () => claude('{"ok":true}');
  let out = await gw.aiText({ tier: 'main', messages: [{ role: 'user', content: 'hi' }], maxTokens: 1200, timeoutMs: 60000, track: track('video-ads-copy') });
  assert.equal(out.model, OPUS, 'reason tier first');
  assert.equal(out.tier, 'reason');
  assert.equal(aiCalls()[0].body.model, OPUS);
  assert.equal(aiCalls()[0].body.output_config.effort, 'low', 'the caller\'s effort is kept');
  assert.equal(usageRows().length, 1);
  assert.equal(usageRows()[0].model, OPUS, 'the row carries the model that ran');
  assert.ok(Math.abs(usageRows()[0].cost_usd - (1000 * 4e-6 + 200 * 20e-6)) < 1e-9, 'priced at Opus rates');

  // The best model errors: the next one runs; the failure is logged, cost 0.
  calls = [];
  gatewayReply = body => (body.model === OPUS ? { status: 529, body: { error: { message: 'Overloaded' } } } : claude('fine'));
  out = await gw.aiText({ tier: 'main', messages: [{ role: 'user', content: 'hi' }], maxTokens: 1200, timeoutMs: 60000, track: track('video-ads-copy') });
  assert.equal(out.model, SONNET, 'fallback to fast');
  assert.equal(out.fallbacks.length, 1);
  assert.deepEqual(usageRows().map(r => [r.model, r.ok]), [[OPUS, false], [SONNET, true]]);

  // Refusal, cut-off and empty replies also move on.
  for (const bad of [{ body: { content: [], stop_reason: 'refusal' } }, { body: { content: [{ type: 'text', text: '{"a":' }], stop_reason: 'max_tokens', usage: {} } }, { body: { content: [{ type: 'text', text: '  ' }], stop_reason: 'end_turn', usage: {} } }]) {
    calls = [];
    gatewayReply = body => (body.model === OPUS ? bad : claude('ok'));
    out = await gw.aiText({ messages: [{ role: 'user', content: 'x' }], maxTokens: 1000, timeoutMs: 60000, track: track('merch-copy') });
    assert.equal(out.model, SONNET);
  }

  // Every model fails: the last error is thrown.
  calls = [];
  gatewayReply = () => ({ status: 500, body: { error: { message: 'boom' } } });
  await assert.rejects(gw.aiText({ tier: 'main', messages: [{ role: 'user', content: 'x' }], maxTokens: 1000, timeoutMs: 60000, track: track('merch-copy') }), /boom/);
  assert.equal(aiCalls().length, 3, 'Opus, Sonnet, Haiku');

  // A Gateway budget reply stops at once and switches the request to free mode.
  calls = [];
  gatewayReply = () => ({ status: 402, body: { error: { message: 'Spend limit reached' } } });
  const handler = gw.withAiMode(async () => {
    try { await gw.aiText({ messages: [{ role: 'user', content: 'x' }], maxTokens: 1000, timeoutMs: 60000, track: track('merch-copy') }); } catch (error) { assert.equal(error.code, 'free-mode'); }
    return { statusCode: 200, body: JSON.stringify({ ok: true }) };
  });
  const res = await handler({}, {});
  assert.equal(aiCalls().length, 1, 'no second model after a budget reply');
  assert.equal(JSON.parse(res.body).mode, 'free');
  gw._resetFreeMode();

  // The caller's time is short: models that can't fit are skipped, the caller's model runs.
  calls = [];
  gatewayReply = () => claude('quick');
  out = await gw.aiText({ tier: 'main', messages: [{ role: 'user', content: 'x' }], maxTokens: 1800, timeoutMs: 7000, track: track('brief-design') });
  assert.equal(out.model, HAIKU, 'a 7 s call stays on Haiku');
  assert.deepEqual(out.skipped, [OPUS, SONNET]);
  assert.equal(aiCalls().length, 1, 'skipped models are never called');
  // Mid time: Sonnet fits, Opus does not.
  calls = [];
  out = await gw.aiText({ tier: 'main', messages: [{ role: 'user', content: 'x' }], maxTokens: 900, timeoutMs: 25000, track: track('video-ads-chat') });
  assert.equal(out.model, SONNET, 'video-ads-chat (fast) runs on Sonnet in 25 s');

  // A slow best model times out inside its slice; the caller's model still has its reserve.
  calls = [];
  gatewayReply = (body, href, options) => (body.model === OPUS
    ? new Promise((resolve, reject) => { options.signal.addEventListener('abort', () => reject(options.signal.reason)); })
    : claude('in time'));
  const started = Date.now();
  const keepAlive = setInterval(() => {}, 1000); // AbortSignal.timeout timers don't hold the process open
  out = await gw.aiText({ tier: 'main', messages: [{ role: 'user', content: 'x' }], maxTokens: 300, timeoutMs: 12000, track: track('reels-review') });
  clearInterval(keepAlive);
  const took = Date.now() - started;
  assert.notEqual(out.model, OPUS, 'fell back after the timeout');
  assert.ok(took < 12000, `inside the caller's limit (${took} ms)`);
  assert.equal(aiCalls()[0].body.model, OPUS, 'the slow model was tried first');
  assert.ok(took >= 8000, `Opus had its slice (${took} ms), then the caller's model ran in the reserve`);
  gatewayReply = null;

  // runChain: the route's latency budget caps the first model's slice; the rest
  // of the caller's time goes to the next models.
  {
    const slices = [];
    const r = await gw.runChain({
      chain: [{ model: 'a' }, { model: 'b' }, { model: 'c' }], timeoutMs: 60000, latencyMs: 5000, needMs: () => 1000,
      attempt: async (step, ms) => { slices.push([step.model, ms]); if (step.model !== 'c') throw new Error('nope'); return 'done'; },
    });
    assert.equal(r.result, 'done');
    assert.equal(slices[0][1], 5000, 'first model: the latency budget');
    assert.ok(slices[1][1] > 30000, 'second model: most of the rest, keeping a reserve');
    assert.ok(slices[2][1] >= 14000, 'the caller\'s model keeps at least a quarter of the time');
    await assert.rejects(gw.runChain({ chain: [{ model: 'a' }, { model: 'b' }], timeoutMs: 60000, needMs: () => 1000,
      attempt: async () => { throw Object.assign(new Error('paused'), { code: 'free-mode' }); } }), /paused/, 'free mode stops the chain');
  }

  // Routing off: exactly the old behaviour.
  process.env.AI_ROUTING = 'off';
  calls = [];
  gatewayReply = () => claude('old');
  out = await gw.aiText({ tier: 'main', messages: [{ role: 'user', content: 'x' }], maxTokens: 1000, timeoutMs: 60000, track: track('merch-copy') });
  assert.equal(out.model, HAIKU, 'AI_ROUTING=off: the caller\'s tier');
  delete process.env.AI_ROUTING;
  // An env pin.
  process.env.AI_ROUTE_MERCH_COPY = 'fast';
  calls = [];
  out = await gw.aiText({ tier: 'main', messages: [{ role: 'user', content: 'x' }], maxTokens: 1000, timeoutMs: 60000, track: track('merch-copy') });
  assert.equal(out.model, SONNET, 'AI_ROUTE_MERCH_COPY=fast');
  delete process.env.AI_ROUTE_MERCH_COPY;
  // An explicit route from aiCall.
  calls = [];
  out = await gw.aiText({ tier: 'main', messages: [{ role: 'user', content: 'x' }], maxTokens: 1000, timeoutMs: 60000, track: track('merch-copy'), route: { tier: 'fast' } });
  assert.equal(out.model, SONNET, 'route: { tier } from the caller');
  // A backup call keeps its model.
  calls = [];
  gatewayReply = () => ({ body: { choices: [{ message: { content: '{"x":1}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } } });
  out = await gw.aiText({ tier: 'backup', messages: [{ role: 'user', content: 'x' }], json: true, maxTokens: 1000, timeoutMs: 25000, track: track('generate-backup') });
  assert.equal(out.model, gw.MODELS.backup);
  gatewayReply = null;
}

// ── 5. aiWebResearch ───────────────────────────────────────────────────────
{
  const searchReply = () => ({ body: { content: [{ type: 'text', text: 'Found it.' }], usage: { input_tokens: 9000, output_tokens: 300, server_tool_use: { web_search_requests: 1 } }, stop_reason: 'end_turn' } });
  calls = [];
  gatewayReply = searchReply;
  let out = await gw.aiWebResearch({ tier: 'search', prompt: 'who won', maxUses: 2, maxTokens: 900, timeoutMs: 60000, track: track('reels-factcheck') });
  assert.equal(out.model, OPUS, 'search tier on Opus');
  assert.equal(aiCalls()[0].body.tools[0].type, 'web_search_20250305');
  // Under a tight $ cap the routed models are not tried.
  calls = [];
  out = await gw.aiWebResearch({ tier: 'search', prompt: 'who won', maxUses: 2, maxTokens: 900, timeoutMs: 60000, maxCostUsd: 0.03, track: track('video-ads-find-clips') });
  assert.equal(out.model, HAIKU, 'a $0.03 cap keeps Haiku');
  assert.equal(aiCalls().length, 1);
  gatewayReply = null;
}

// ── 6. OpenAI content conversion ───────────────────────────────────────────
{
  const parts = gw.toOpenAiContent([{ type: 'text', text: 'Photo 1:' }, { type: 'image', source: { type: 'url', url: 'https://x/y.jpg' } }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }]);
  assert.deepEqual(parts, [{ type: 'text', text: 'Photo 1:' }, { type: 'image_url', image_url: { url: 'https://x/y.jpg' } }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }]);
  assert.equal(gw.toOpenAiContent('plain'), 'plain');
  calls = [];
  gatewayReply = () => ({ body: { choices: [{ message: { content: '{"score":4}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 800, completion_tokens: 150 } } });
  const out = await gw.aiText({ tier: 'review', messages: [{ role: 'user', content: [{ type: 'text', text: 'rate' }] }], json: true, maxTokens: 1200, timeoutMs: 60000, track: track('generate-review') });
  assert.equal(out.model, 'openai/gpt-6.2-astra', 'critic tier');
  assert.ok(aiCalls()[0].href.endsWith('/chat/completions'));
  assert.deepEqual(aiCalls()[0].body.messages[0].content, [{ type: 'text', text: 'rate' }]);
  gatewayReply = null;
}

// ── 7. withAiMode: Gateway budget errors from tools that call the Gateway themselves ──
{
  const passOn = gw.withAiMode(async () => ({ statusCode: 502, body: JSON.stringify({ ok: false, error: 'Insufficient credit on this account' }) }));
  let body = JSON.parse((await passOn({}, {})).body);
  assert.deepEqual([body.ok, body.mode, body.reason, body.skipped, body.error], [true, 'free', 'gateway-budget', true, undefined], 'a passed-on budget reply is the calm note');
  gw._resetFreeMode();
  const status402 = gw.withAiMode(async () => ({ statusCode: 402, body: JSON.stringify({ ok: false, error: 'Payment Required' }) }));
  body = JSON.parse((await status402({}, {})).body);
  assert.equal(body.mode, 'free');
  gw._resetFreeMode();
  const thrown = gw.withAiMode(async () => { throw Object.assign(new Error('Your budget has been reached'), { status: 429 }); });
  const res = await thrown({}, {});
  assert.equal(res.statusCode, 200);
  body = JSON.parse(res.body);
  assert.deepEqual([body.ok, body.mode, body.reason], [true, 'free', 'gateway-budget'], 'a thrown budget error is the calm note');
  gw._resetFreeMode();
  const other = gw.withAiMode(async () => { throw new Error('a real bug'); });
  await assert.rejects(other({}, {}), /a real bug/, 'other errors still surface');
  const plain = gw.withAiMode(async () => ({ statusCode: 500, body: JSON.stringify({ ok: false, error: 'Template not found' }) }));
  assert.equal((await plain({}, {})).statusCode, 500, 'an unrelated 500 is left alone');
}

console.log('test-ai-routing: all checks passed');
