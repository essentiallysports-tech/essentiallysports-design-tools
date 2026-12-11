#!/usr/bin/env node
// FrameUp Assistant server (netlify/functions/assistant.js + aiToolTurn in
// _ai-gateway.js), every network call mocked (no paid calls, no Supabase writes):
//   1. auth: a non-ES / signed-out person gets the auth error, no AI call
//   2. a turn: the system prompt is the context pack + the rules, tools sent,
//      content blocks (thinking, tool_use, text) returned as they came,
//      cache hints on the tools and the newest message, a usage row logged
//   3. the tool loop: tool_result turns pass back; past 6 rounds tool_choice is none
//   4. refusal: a plain reply, logged as not ok
//   5. a failed model: the other Claude model runs once; both failing -> 502
//   6. caps: over the weekly cap -> free mode reply; hourly limit -> 429
//   7. bad input: wrong roles / blocks / unknown tools -> 400; huge body -> 413
//   8. the adapter and vercel.json list the endpoint; the route exists
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const fnDir = path.resolve('netlify/functions');
const handlerPath = path.join(fnDir, 'assistant.js');
const gwPath = path.join(fnDir, '_ai-gateway.js');
const authPath = path.join(fnDir, '_supabase-auth.js');

process.env.AI_GATEWAY_API_KEY = 'test-key';
delete process.env.AI_DISABLE;

// ── Mocks ──────────────────────────────────────────────────────────────────
let signedIn = true;
let weekSpend = 0;
let callsLastHour = 0;
let gatewayQueue = [];
let gatewayCalls = [];
let usageRows = [];
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  if (href === 'https://ai-gateway.vercel.sh/v1/messages') {
    const body = JSON.parse(options.body);
    gatewayCalls.push(body);
    const next = gatewayQueue.shift();
    if (!next) throw new Error('no gateway reply queued');
    if (next.throws) throw new Error(next.throws);
    return reply(next.status || 200, next.body);
  }
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_spend') || href.endsWith('/rest/v1/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: weekSpend }]);
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_calls_last_hour')) return reply(200, callsLastHour);
  if (href.endsWith('/rest/v1/rpc/frameup_ai_budget_summary')) return reply(404, {});
  if (href.includes('/rest/v1/frameup_ai_usage')) { usageRows.push(JSON.parse(options.body)); return reply(201, {}); }
  if (href.includes('hooks.slack.com')) return reply(200, {});
  throw new Error(`unexpected fetch ${href}`);
};

[handlerPath, gwPath, authPath].forEach(p => delete require.cache[p]);
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: {
  authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }),
  bearerToken: headers => String(headers?.authorization || '').replace(/^Bearer\s+/i, ''),
  isEsEmail: email => /@essentiallysports\.com$/i.test(String(email || '')),
  verifyEsUser: async () => (signedIn ? { ok: true, user: { id: 'u1', email: 'designer@essentiallysports.com' } } : { ok: false, statusCode: 403, error: 'Use your EssentiallySports account.' }),
} };
const { handler, _test } = require(handlerPath);
const GW = require(gwPath);

let tokenN = 0;
const call = async (body, { raw } = {}) => {
  const res = await handler({ httpMethod: 'POST', headers: { authorization: `Bearer t${++tokenN}` }, body: raw ?? JSON.stringify(body) });
  return { status: res.statusCode, body: JSON.parse(res.body || '{}') };
};
const msg = (content, extra = {}) => ({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content, stop_reason: 'end_turn', usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 }, ...extra });
const reset = () => { gatewayQueue = []; gatewayCalls = []; usageRows = []; signedIn = true; weekSpend = 0; callsLastHour = 0; };
const user = text => ({ role: 'user', content: text });

// 1. auth
reset();
signedIn = false;
let r = await call({ messages: [user('hi')] });
assert.equal(r.status, 403);
assert.equal(gatewayCalls.length, 0, 'no AI call without an ES sign-in');

// 2. a turn
reset();
const thinking = { type: 'thinking', thinking: '', signature: 'sig-abc' };
const toolUse = { type: 'tool_use', id: 'toolu_1', name: 'design_from_brief', input: { brief: 'LeBron drops 41 as the Lakers beat the Suns' } };
gatewayQueue.push({ body: msg([thinking, { type: 'text', text: 'On it.' }, toolUse], { stop_reason: 'tool_use' }) });
r = await call({ messages: [user('LeBron drops 41 as the Lakers beat the Suns')], workspace: 'instagram' });
assert.equal(r.status, 200);
assert.equal(r.body.mode, 'ai');
assert.equal(r.body.model, 'sonnet');
assert.deepEqual(r.body.content, [thinking, { type: 'text', text: 'On it.' }, toolUse], 'blocks come back as they came');
assert.equal(r.body.rounds, 1);
const sent = gatewayCalls[0];
assert.equal(sent.model, 'anthropic/claude-sonnet-5.5');
assert.equal(sent.output_config.effort, 'low');
assert.ok(Array.isArray(sent.system) && sent.system.length === 2, 'system: the context pack then the rules');
assert.match(sent.system[0].text, /^# FrameUp context/);
assert.ok(sent.system[0].cache_control, 'the context pack is cached');
assert.match(sent.system[1].text, /You are FrameUp Assistant/);
assert.deepEqual(sent.tools.map(t => t.name), ['read_canvas', 'design_from_brief', 'edit_design', 'try_another_option', 'undo_last_change', 'set_post_type', 'check_design']);
assert.ok(sent.tools[sent.tools.length - 1].cache_control, 'the tool list is cached');
assert.deepEqual(sent.tool_choice, { type: 'auto' });
const lastBlock = sent.messages[sent.messages.length - 1].content.slice(-1)[0];
assert.ok(lastBlock.cache_control, 'the newest message carries a cache hint');
assert.equal(usageRows.length, 1, 'one usage row');
assert.equal(usageRows[0].feature, 'frameup-assistant');
assert.equal(usageRows[0].ok, true);
assert.ok(usageRows[0].cost_usd > 0, 'the row has its cost');

// Opus when picked
reset();
gatewayQueue.push({ body: msg([{ type: 'text', text: 'Done.' }]) });
r = await call({ messages: [user('redo it bigger')], model: 'opus' });
assert.equal(gatewayCalls[0].model, 'anthropic/claude-opus-5.5');
assert.equal(gatewayCalls[0].output_config.effort, 'medium');
assert.equal(r.body.model, 'opus');

// 3. the tool loop: results pass back; past the cap, words only
reset();
const history = [user('make 6 changes')];
for (let i = 0; i < 6; i++) {
  history.push({ role: 'assistant', content: [thinking, { type: 'tool_use', id: `toolu_${i}`, name: 'edit_design', input: { instruction: `change ${i}` } }] });
  history.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: '{"ok":true}' }] });
}
assert.equal(_test.roundsSincePerson(_test.cleanMessages(history).messages), 6);
gatewayQueue.push({ body: msg([{ type: 'text', text: 'All six are done.' }]) });
r = await call({ messages: history });
assert.equal(r.status, 200);
assert.deepEqual(gatewayCalls[0].tool_choice, { type: 'none' }, 'past 6 rounds: words only');
assert.deepEqual(gatewayCalls[0].messages[1].content[0], thinking, 'thinking goes back unchanged');
assert.equal(gatewayCalls[0].messages[2].content[0].type, 'tool_result');
reset();
gatewayQueue.push({ body: msg([{ type: 'text', text: 'ok' }]) });
await call({ messages: history.slice(0, 5) });
assert.deepEqual(gatewayCalls[0].tool_choice, { type: 'auto' }, 'under the cap: tools allowed');

// 4. refusal
reset();
gatewayQueue.push({ body: msg([], { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' } }) });
r = await call({ messages: [user('something off')] });
assert.equal(r.status, 200);
assert.equal(r.body.stopReason, 'refusal');
assert.match(r.body.content[0].text, /can't help/);
assert.equal(usageRows[0].ok, false, 'a refusal is logged as not ok');

// 5. a failed model falls back once; both failing -> 502
reset();
gatewayQueue.push({ status: 500, body: { error: { message: 'upstream error' } } }, { body: msg([{ type: 'text', text: 'Here you go.' }]) });
r = await call({ messages: [user('hi')] });
assert.equal(r.status, 200);
assert.equal(r.body.model, 'opus', 'Sonnet failed, Opus answered');
reset();
gatewayQueue.push({ throws: 'down' }, { throws: 'down' });
r = await call({ messages: [user('hi')] });
assert.equal(r.status, 502);
assert.equal(r.body.retryable, true);

// Cut off mid tool call: the half call is dropped
reset();
gatewayQueue.push({ body: msg([{ type: 'text', text: 'Making it' }, { type: 'tool_use', id: 'toolu_x', name: 'edit_design', input: {} }], { stop_reason: 'max_tokens' }) });
r = await call({ messages: [user('hi')] });
assert.ok(!r.body.content.some(b => b.type === 'tool_use'));

// 6. caps
reset();
weekSpend = 9999;
r = await call({ messages: [user('hi')] });
assert.equal(r.status, 200);
assert.equal(r.body.mode, 'free', 'over the cap: free mode, the page uses the rules');
assert.equal(gatewayCalls.length, 0);
GW._resetFreeMode();
reset();
callsLastHour = 100000;
r = await call({ messages: [user('hi')] });
assert.equal(r.status, 429);
assert.equal(gatewayCalls.length, 0);

// 7. bad input
reset();
for (const bad of [
  [],
  [{ role: 'system', content: 'x' }],
  [{ role: 'assistant', content: 'x' }],
  [user('a'), { role: 'assistant', content: 'b' }],
  [{ role: 'user', content: [{ type: 'image', source: {} }] }],
  [user('a'), { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'delete_everything', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x' }] }],
]) {
  r = await call({ messages: bad });
  assert.equal(r.status, 400, JSON.stringify(bad));
}
r = await call(null, { raw: 'x'.repeat(400001) });
assert.equal(r.status, 413);
assert.equal(gatewayCalls.length, 0);

// 8. wiring
assert.match(fs.readFileSync('api/assistant.js', 'utf8'), /netlify\/functions\/assistant\.js/);
assert.ok(JSON.parse(fs.readFileSync('vercel.json', 'utf8')).functions['api/assistant.js'], 'vercel.json lists the endpoint');
assert.equal(GW.routeFor({ feature: 'frameup-assistant' }).route?.feature, 'frameup-assistant');

console.log('test-assistant: ok');
