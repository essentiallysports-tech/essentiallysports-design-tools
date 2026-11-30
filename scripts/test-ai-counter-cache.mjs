#!/usr/bin/env node
// Per-instance caches for the Supabase reads every API call makes (scale,
// 2026-11-30): netlify/functions/_instance-cache.js, used by
//   _ai-gateway.js   hourly AI call count, weekly user / team spend
//   _supabase-auth.js the verified user behind a token
// fetch is mocked; no network.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.SUPABASE_INSTANCE_CACHE_MS = '15000';
const cache = require('../netlify/functions/_instance-cache.js');
const gateway = require('../netlify/functions/_ai-gateway.js');
const auth = require('../netlify/functions/_supabase-auth.js');

let passed = 0;
async function test(name, fn) {
  cache.clear();
  try { await fn(); passed += 1; } catch (error) { console.error(`FAIL ${name}`); throw error; }
}

// Mocked Supabase: answers per RPC, counts calls.
const answers = { hour: 10, mine: 5, team: 50, user: { id: 'u1', email: 'designer@essentiallysports.com' }, status: 200 };
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, '');
  calls.push(path);
  const body = value => ({ ok: answers.status === 200, status: answers.status, json: async () => value, text: async () => JSON.stringify(value) });
  if (path.endsWith('/rpc/frameup_my_ai_calls_last_hour')) return body(answers.hour);
  if (path.endsWith('/rpc/frameup_my_ai_spend')) return body([{ total_usd: answers.mine, by_feature: {}, calls: 1 }]);
  if (path.endsWith('/rpc/frameup_team_ai_spend')) return body([{ total_usd: answers.team }]);
  if (path.endsWith('/auth/v1/user')) return body(answers.user);
  return body({});
};
const count = suffix => calls.filter(path => path.endsWith(suffix)).length;
const reset = () => { calls.length = 0; Object.assign(answers, { hour: 10, mine: 5, team: 50, status: 200, user: { id: 'u1', email: 'designer@essentiallysports.com' } }); };

await test('hourly count: one read per instance burst while far from the cap', async () => {
  reset();
  for (let i = 0; i < 5; i += 1) assert.equal(await gateway.userOverHourlyLimit('tok-a', 400), false);
  assert.equal(count('frameup_my_ai_calls_last_hour'), 1);
  await gateway.userOverHourlyLimit('tok-b', 400);
  assert.equal(count('frameup_my_ai_calls_last_hour'), 2, 'per person (token)');
});

await test('hourly count: near the cap every call reads the database, so the cap trips exactly', async () => {
  reset();
  answers.hour = 395;
  for (let i = 0; i < 3; i += 1) assert.equal(await gateway.userOverHourlyLimit('tok-a', 400), false);
  assert.equal(count('frameup_my_ai_calls_last_hour'), 3, 'not cached at >= 90% of the cap');
  answers.hour = 400;
  assert.equal(await gateway.userOverHourlyLimit('tok-a', 400), true, 'blocked at the cap');
});

await test('hourly count: failures are never cached', async () => {
  reset();
  answers.status = 500;
  await gateway.userOverHourlyLimit('tok-a', 400);
  await gateway.userOverHourlyLimit('tok-a', 400);
  assert.equal(count('frameup_my_ai_calls_last_hour'), 2);
});

await test('spend gate: user and team totals read once per burst, fresh near a cap', async () => {
  reset();
  for (let i = 0; i < 4; i += 1) assert.equal(await gateway.aiSpendGate('tok-a', {}), null);
  assert.equal(count('frameup_my_ai_spend'), 1);
  assert.equal(count('frameup_team_ai_spend'), 1);
  cache.clear(); reset();
  answers.mine = 49; // 98% of $50
  await gateway.aiSpendGate('tok-a', {});
  await gateway.aiSpendGate('tok-a', {});
  assert.equal(count('frameup_my_ai_spend'), 2, 'near the weekly cap: no cache');
  answers.mine = 50;
  const gate = await gateway.aiSpendGate('tok-a', {});
  assert.equal(gate?.reason, 'weekly-limit', 'blocked at the cap, as before');
  cache.clear(); reset();
  answers.team = 299;
  await gateway.aiSpendGate('tok-a', {});
  await gateway.aiSpendGate('tok-a', {});
  assert.equal(count('frameup_team_ai_spend'), 2, 'near the team cap: no cache');
});

await test('spend: unknown answers are never cached', async () => {
  reset();
  answers.status = 503;
  await gateway.aiSpendGate('tok-a', {});
  await gateway.aiSpendGate('tok-a', {});
  assert.equal(count('frameup_my_ai_spend'), 2);
});

await test('entries expire', async () => {
  reset();
  const now = Date.now();
  cache.set('x', 1, 1000, now);
  assert.equal(cache.get('x', now + 500), 1);
  assert.equal(cache.get('x', now + 1000), undefined);
});

await test('verified user: one Auth round trip per token per minute, failures not cached', async () => {
  reset();
  const event = token => ({ headers: { authorization: `Bearer ${token}` } });
  const a = await auth.verifyEsUser(event('tok-a'));
  const b = await auth.verifyEsUser(event('tok-a'));
  assert.deepEqual(a, b);
  assert.equal(a.user.email, 'designer@essentiallysports.com');
  assert.equal(count('/auth/v1/user'), 1);
  b.user.email = 'changed';
  assert.equal((await auth.verifyEsUser(event('tok-a'))).user.email, 'designer@essentiallysports.com', 'callers get a copy');
  answers.status = 401;
  await auth.verifyEsUser(event('tok-bad'));
  await auth.verifyEsUser(event('tok-bad'));
  assert.equal(count('/auth/v1/user'), 3, 'rejected tokens are checked every time');
  answers.status = 200;
  answers.user = { id: 'u2', email: 'someone@example.com' };
  assert.equal((await auth.verifyEsUser(event('tok-outside'))).ok, false, 'non-ES users still refused');
});

await test('verified user: never cached past the token expiry', async () => {
  reset();
  const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const soon = `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3 })}.sig`;
  await auth.verifyEsUser({ headers: { authorization: `Bearer ${soon}` } });
  await auth.verifyEsUser({ headers: { authorization: `Bearer ${soon}` } });
  assert.equal(count('/auth/v1/user'), 2, 'a token expiring within 5 s is not cached');
});

await test('keys never hold the raw token; off unless deployed or asked', async () => {
  const key = cache.tokenKey('es-user', 'secret-token-value');
  assert.ok(!key.includes('secret-token-value'));
  const saved = { ...process.env };
  delete process.env.SUPABASE_INSTANCE_CACHE_MS; delete process.env.VERCEL; delete process.env.NETLIFY; delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  assert.equal(cache.cacheMs(15000), 0, 'tests / local: off');
  process.env.VERCEL = '1';
  assert.equal(cache.cacheMs(15000), 15000, 'deployed: on');
  process.env.SUPABASE_INSTANCE_CACHE_MS = '0';
  assert.equal(cache.cacheMs(15000), 0, 'kill switch');
  Object.keys(process.env).forEach(k => { if (!(k in saved)) delete process.env[k]; });
  Object.assign(process.env, saved);
});

console.log(`ai counter cache: ${passed} tests passed`);
