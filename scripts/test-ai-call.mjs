// aiCall (netlify/functions/_ai-call.js): routing + the FrameUp context pack in one call.
//   1. planCall: the route's tier, timeout and effort; an explicit tier wins
//   2. aiCall through the real aiText (mocked fetch): the pack is the first system
//      block with cache_control, the feature prompt follows, the best model runs
//      with the route's time, the usage row carries the feature
//   3. options: context off, workspace slice, fallbackTier, env pin wins
//   4. a rejected cache hint is retried without the hints; OpenAI models get the text
//   5. research: aiWebResearch with the search route and the pack
// No AI, no database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const fnDir = path.resolve('netlify/functions');
const authPath = path.join(fnDir, '_supabase-auth.js');
process.env.AI_GATEWAY_API_KEY = 'gw-test';
for (const name of Object.keys(process.env)) if (/^AI_(ROUTE|TIER)_|^AI_ROUTING$|^AI_ECONOMY$|^GENERATE_AI$/.test(name)) delete process.env[name];

let calls = [];
let gatewayReply = null;
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
  calls.push({ href, body });
  if (href.includes('/rest/v1/')) return reply(201, {});
  if (href.startsWith('https://ai-gateway.vercel.sh/')) { const r = gatewayReply(body, href); return reply(r.status || 200, r.body); }
  throw new Error(`unexpected fetch ${href}`);
};
console.warn = () => {};
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }) } };
const { aiCall, planCall } = require(path.join(fnDir, '_ai-call.js'));
const Context = require(path.join(fnDir, '_frameup-context.js'));
const ai = () => calls.filter(c => c.href.startsWith('https://ai-gateway.vercel.sh/'));
const rows = () => calls.filter(c => c.href.includes('/frameup_ai_usage')).map(c => c.body);
const claude = text => ({ body: { content: [{ type: 'text', text }], usage: { input_tokens: 9000, output_tokens: 400, cache_read_input_tokens: 8000 }, stop_reason: 'end_turn' } });
const OPUS = 'anthropic/claude-opus-5.5';
const SONNET = 'anthropic/claude-sonnet-5.5';
const track = { email: 'd@essentiallysports.com', token: 'tok' };

// ── 1. planCall ────────────────────────────────────────────────────────────
{
  assert.deepEqual(planCall({ feature: 'brief-design' }), { route: { tier: 'reason', latencyMs: 22000 }, tier: 'reason', timeoutMs: 25000, effort: 'medium' });
  assert.equal(planCall({ feature: 'video-ads-chat' }).effort, 'low', 'fast tier: low effort');
  assert.equal(planCall({ feature: 'brief-design', tier: 'fast' }).tier, 'fast', 'explicit tier wins');
  assert.equal(planCall({ feature: 'brief-design', timeoutMs: 9000 }).timeoutMs, 9000, 'explicit timeout wins');
  assert.equal(planCall({ feature: 'no-such-feature' }).route, null, 'no route: the caller\'s model');
  assert.equal(planCall({ feature: 'no-such-feature' }).timeoutMs, 30000);
}

// ── 2. aiCall end to end ───────────────────────────────────────────────────
{
  calls = [];
  gatewayReply = () => claude('{"options":[]}');
  const out = await aiCall({ feature: 'brief-design', system: 'Fill the templates. JSON only.', messages: [{ role: 'user', content: 'Top 7 NFL players right now' }], json: true, maxTokens: 1800, track });
  assert.equal(out.model, OPUS, 'the route\'s best model, with the route\'s 25 s');
  const sent = ai()[0].body;
  assert.equal(sent.model, OPUS);
  assert.ok(Array.isArray(sent.system) && sent.system.length === 2, 'system blocks: pack + prompt');
  assert.equal(sent.system[0].text, Context.contextFor('brief-design').text, 'the pack for brief-design first');
  assert.deepEqual(sent.system[0].cache_control, { type: 'ephemeral' }, 'the pack is the cached prefix');
  assert.equal(sent.system[1].text, 'Fill the templates. JSON only.');
  assert.equal(sent.output_config.effort, 'medium');
  assert.equal(rows()[0].feature, 'brief-design', 'the usage row carries the feature');
  assert.equal(rows()[0].cache_read_tokens, 8000, 'cache reads are logged');
  assert.equal(out.context.version, Context.contextFor('brief-design').version);
  assert.ok(out.context.sections.includes('templates'));
  // Same call twice: byte-identical pack (cacheable).
  calls = [];
  await aiCall({ feature: 'brief-design', system: 'Another prompt', messages: [{ role: 'user', content: 'x' }], track });
  assert.equal(ai()[0].body.system[0].text, sent.system[0].text, 'the same prefix on every call');
  await assert.rejects(aiCall({ system: 'x', messages: [] }), /needs a feature/);
}

// ── 3. Options ─────────────────────────────────────────────────────────────
{
  calls = [];
  await aiCall({ feature: 'merch-copy', system: 'Write merch copy.', messages: [{ role: 'user', content: 'x' }], context: false, track });
  assert.equal(ai()[0].body.system, 'Write merch copy.', 'context: false sends the prompt only');
  calls = [];
  await aiCall({ feature: 'brief-design', system: 'x', messages: [{ role: 'user', content: 'x' }], workspace: 'newsletter', track });
  assert.match(ai()[0].body.system[0].text, /Newsletter templates/);
  assert.doesNotMatch(ai()[0].body.system[0].text, /Social Media templates/, 'workspace slice');
  calls = [];
  await aiCall({ feature: 'brief-design', contextSections: ['voice'], system: 'x', messages: [{ role: 'user', content: 'x' }], track });
  assert.doesNotMatch(ai()[0].body.system[0].text, /## Templates/, 'explicit sections');
  // Too little time for Opus: Sonnet runs; the fallback tier ends the chain.
  calls = [];
  const quick = await aiCall({ feature: 'brief-design', system: 'x', messages: [{ role: 'user', content: 'x' }], maxTokens: 1800, timeoutMs: 15000, fallbackTier: 'best', track });
  assert.equal(quick.model, SONNET, '15 s: Sonnet');
  // Env pin wins over the route.
  process.env.AI_ROUTE_BRIEF_DESIGN = 'legacy';
  calls = [];
  const pinned = await aiCall({ feature: 'brief-design', system: 'x', messages: [{ role: 'user', content: 'x' }], track });
  assert.equal(pinned.model, 'anthropic/claude-haiku-5.5', 'AI_ROUTE_BRIEF_DESIGN=legacy: the fallback tier only');
  delete process.env.AI_ROUTE_BRIEF_DESIGN;
  // Free mode and switched-off features behave as in aiText.
  process.env.AI_DISABLE = 'brief-design';
  await assert.rejects(aiCall({ feature: 'brief-design', system: 'x', messages: [{ role: 'user', content: 'x' }], track }), err => err.code === 'feature-off');
  delete process.env.AI_DISABLE;
}

// ── 4. Cache hint rejected; OpenAI models ──────────────────────────────────
{
  calls = [];
  gatewayReply = body => (Array.isArray(body.system) && body.system.some(b => b.cache_control) ? { status: 400, body: { error: { message: 'cache_control not supported' } } } : claude('ok'));
  const out = await aiCall({ feature: 'merch-copy', system: 'x', messages: [{ role: 'user', content: 'x' }], track });
  assert.equal(out.text, 'ok');
  assert.equal(ai().length, 2, 'one retry');
  assert.ok(ai()[1].body.system.every(b => !b.cache_control), 'the retry drops the hints, keeps the pack');
  calls = [];
  gatewayReply = () => ({ body: { choices: [{ message: { content: '{"score":4}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9000, completion_tokens: 50 } } });
  const review = await aiCall({ feature: 'generate-review', system: 'Review.', messages: [{ role: 'user', content: 'x' }], json: true, maxTokens: 1200, fallbackTier: 'review', track });
  assert.equal(review.model, 'openai/gpt-6.2-astra');
  const sys = ai()[0].body.messages[0];
  assert.equal(sys.role, 'system');
  assert.equal(typeof sys.content, 'string', 'OpenAI gets the system as text');
  assert.ok(sys.content.startsWith('# FrameUp context') && sys.content.endsWith('Review.'), 'pack then prompt');
}

// ── 5. Research ────────────────────────────────────────────────────────────
{
  calls = [];
  gatewayReply = () => ({ body: { content: [{ type: 'text', text: 'Found.' }], usage: { input_tokens: 9000, output_tokens: 200, server_tool_use: { web_search_requests: 1 } }, stop_reason: 'end_turn' } });
  const out = await aiCall({ feature: 'reels-factcheck', research: true, prompt: 'Check these numbers', system: 'You check facts.', maxUses: 2, maxTokens: 900, track });
  assert.equal(out.model, OPUS, 'search tier');
  const sent = ai()[0].body;
  assert.equal(sent.tools[0].name, 'web_search');
  assert.ok(Array.isArray(sent.system) && sent.system[0].cache_control, 'the pack goes with research too');
  assert.equal(sent.messages[0].content, 'Check these numbers');
}

console.log('test-ai-call: all checks passed');
