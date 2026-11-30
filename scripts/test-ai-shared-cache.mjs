#!/usr/bin/env node
// Shared AI result cache (netlify/functions/_ai-shared-cache.js) and the call
// sites wired to it: the photo right-person check (_photo-verify.js), the
// Generate photo pick (es-generate.js pickPhoto) and the Reels clip judge
// (_reel-clip-judge.js); plus the daily purge in ai-budget-watch.js.
// Supabase is a mocked in-memory PostgREST; no network, no real keys.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
process.env.SUPABASE_URL = 'https://cache-test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test-key';
process.env.FRAMEUP_AI_SHARED_CACHE = '1';
process.env.AI_GATEWAY_API_KEY = 'gw-test';
// Nothing in this test may reach a real host.
globalThis.fetch = async () => { throw new Error('no network in tests'); };

const S = require('../netlify/functions/_ai-shared-cache.js');

// ─── Mock PostgREST for frameup_ai_cache ───────────────────────────────────
const db = new Map(); // key -> row
const requests = [];
let mode = 'ok'; // ok | error | hang
let clockMs = Date.parse('2026-11-30T12:00:00Z');
S._test.setNow(() => clockMs);
function reply(status, body) { return new Response(body === undefined ? '' : JSON.stringify(body), { status }); }
async function mockFetch(url, opts = {}) {
  requests.push({ url: String(url), method: opts.method || 'GET', body: opts.body || '', headers: opts.headers || {} });
  if (mode === 'error') return reply(500, { message: 'boom' });
  if (mode === 'hang') return new Promise((_, reject) => { opts.signal?.addEventListener('abort', () => reject(new Error('aborted'))); });
  const u = new URL(url);
  const path = u.pathname.replace('/rest/v1/', '');
  if (path === 'rpc/frameup_ai_cache_purge') {
    let n = 0;
    for (const [k, row] of db) if (Date.parse(row.expires_at) < clockMs) { db.delete(k); n += 1; }
    return reply(200, n);
  }
  assert.equal(path, 'frameup_ai_cache');
  const method = opts.method || 'GET';
  if (method === 'GET') {
    const keys = (u.searchParams.get('key') || '').replace(/^in\.\(|\)$/g, '').split(',');
    const after = Date.parse(decodeURIComponent((u.searchParams.get('expires_at') || '').replace(/^gt\./, '')));
    return reply(200, keys.map(k => db.get(k)).filter(row => row && Date.parse(row.expires_at) > after).map(({ key, value, hits }) => ({ key, value, hits })));
  }
  if (method === 'POST') {
    for (const row of JSON.parse(opts.body)) {
      assert.match(row.key, /^[A-Za-z0-9_-]{16,128}$/, 'key fits the table check');
      assert.ok(Buffer.byteLength(JSON.stringify(row.value)) <= 65536, 'value fits the table check');
      db.set(row.key, { ...(db.get(row.key) || { hits: 0 }), ...row });
    }
    return reply(201);
  }
  if (method === 'PATCH') {
    const key = (u.searchParams.get('key') || '').replace(/^eq\./, '');
    const hits = Number((u.searchParams.get('hits') || '').replace(/^eq\./, ''));
    const row = db.get(key);
    if (row && row.hits === hits) row.hits = JSON.parse(opts.body).hits;
    return reply(204);
  }
  return reply(405);
}
S._test.setFetch(mockFetch);
const flush = () => new Promise(resolve => setTimeout(resolve, 5));
function fresh() { db.clear(); requests.length = 0; mode = 'ok'; S._test.reset(); }

let passed = 0;
async function test(name, fn) {
  try { fresh(); await fn(); passed += 1; console.log(`ok - ${name}`); } catch (error) { console.error(`not ok - ${name}`); throw error; }
}

// ─── Helper ─────────────────────────────────────────────────────────────────
await test('miss, then set, then hit (and the hit counter goes up, fire-and-forget)', async () => {
  const parts = ['anthropic/claude-opus-5.5', 'v1', 'https://img/a.jpg'];
  assert.equal(await S.get('photo-verify', parts), undefined);
  assert.equal(await S.set('photo-verify', parts, { match: 'yes' }, 30), true);
  assert.deepEqual(await S.get('photo-verify', parts), { match: 'yes' });
  await flush();
  assert.equal(db.get(S.cacheKey('photo-verify', parts)).hits, 1);
  // Another model or prompt version is another key.
  assert.equal(await S.get('photo-verify', ['other-model', 'v1', 'https://img/a.jpg']), undefined);
  assert.equal(await S.get('photo-verify', ['anthropic/claude-opus-5.5', 'v2', 'https://img/a.jpg']), undefined);
  // getMany keeps order; one request for the lot.
  requests.length = 0;
  const many = await S.getMany('photo-verify', [['x'], parts, ['y']]);
  assert.deepEqual(many, [undefined, { match: 'yes' }, undefined]);
  assert.equal(requests.filter(r => r.method === 'GET').length, 1);
  assert.equal(S._test.stats.hits, 2);
});

await test('fail-open: a database error is a miss, a failed write is false, then it rests', async () => {
  mode = 'error';
  assert.equal(await S.get('clip-judge', ['m', 'v', 'u']), undefined);
  mode = 'ok';
  const before = requests.length;
  assert.equal(await S.get('clip-judge', ['m', 'v', 'u']), undefined, 'paused after an error');
  assert.equal(await S.set('clip-judge', ['m', 'v', 'u'], { a: 1 }, 14), false);
  assert.equal(requests.length, before, 'no request while paused');
  clockMs += 61 * 1000;
  assert.equal(await S.set('clip-judge', ['m', 'v', 'u'], { a: 1 }, 14), true, 'back after the pause');
  S._test.reset();
  mode = 'error';
  assert.equal(await S.set('clip-judge', ['m', 'v', 'u2'], { a: 1 }, 14), false);
});

await test('fail-open: a reply slower than 400 ms is a miss (bounded wait)', async () => {
  mode = 'hang';
  const started = Date.now();
  assert.equal(await S.get('photo-pick', ['m', 'v', 'p']), undefined);
  const took = Date.now() - started;
  assert.ok(took >= S.TIMEOUT_MS - 20 && took < S.TIMEOUT_MS + 300, `waited ${took} ms`);
  S._test.reset();
  const t2 = Date.now();
  assert.equal(await S.set('photo-pick', ['m', 'v', 'p'], { index: 1 }, 30), false);
  assert.ok(Date.now() - t2 < S.TIMEOUT_MS + 300);
});

await test('off without the service key or with FRAMEUP_AI_SHARED_CACHE=0; off locally unless asked', async () => {
  const saved = { ...process.env };
  try {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    assert.equal(S.enabled(), false);
    assert.equal(await S.get('photo-pick', ['a']), undefined);
    assert.equal(await S.set('photo-pick', ['a'], { x: 1 }, 1), false);
    assert.equal(requests.length, 0);
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
    process.env.FRAMEUP_AI_SHARED_CACHE = '0';
    process.env.VERCEL = '1';
    assert.equal(S.enabled(), false);
    delete process.env.FRAMEUP_AI_SHARED_CACHE;
    assert.equal(S.enabled(), true, 'on when deployed');
    delete process.env.VERCEL; delete process.env.NETLIFY; delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    assert.equal(S.enabled(), false, 'off locally by default');
    assert.equal(await S.purge(), null);
  } finally {
    Object.keys(process.env).forEach(k => { if (!(k in saved)) delete process.env[k]; });
    Object.assign(process.env, saved);
  }
});

await test('the key is a sha256 hex: no raw prompt, person, email or token in the URL or body', async () => {
  const prompt = 'Which photo best shows Josh Allen for a sports Instagram post? secret-token-123 someone@essentiallysports.com';
  const parts = ['model', S.promptVersion(prompt), 'josh allen', 'https://img/b.jpg'];
  const key = S.cacheKey('photo-pick', parts);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(key, S.cacheKey('photo-pick', [...parts]), 'deterministic');
  await S.set('photo-pick', [...parts, prompt], { index: 0, picked: true }, 30);
  await S.get('photo-pick', [...parts, prompt]);
  const wire = requests.map(r => `${r.url} ${r.body}`).join('\n');
  for (const raw of ['Josh Allen', 'josh allen', 'secret-token-123', 'someone@essentiallysports.com', 'Which photo']) assert.ok(!wire.includes(raw), `${raw} is not sent`);
  assert.ok(!wire.includes('service-test-key') || requests.every(r => !r.url.includes('service-test-key')), 'the service key never goes in a URL');
});

await test('size cap: values over 60 KB are not stored', async () => {
  const big = { text: 'x'.repeat(61 * 1024) };
  assert.equal(await S.set('clip-judge', ['big'], big, 14), false);
  assert.equal(requests.length, 0, 'no write sent');
  assert.equal(S._test.stats.skipped, 1);
  const ok = { text: 'x'.repeat(59 * 1024) };
  assert.equal(await S.set('clip-judge', ['ok'], ok, 14), true);
  assert.equal(S._test.sizeOk(big), false);
  // setMany drops only the big one.
  assert.equal(await S.setMany('clip-judge', [{ keyParts: ['a'], value: big }, { keyParts: ['b'], value: { y: 1 } }], 14), true);
  assert.equal(JSON.parse(requests.at(-1).body).length, 1);
});

await test('TTL: expires_at = now + days (clamped to 89), expired rows are a miss and purged daily', async () => {
  await S.set('photo-verify', ['ttl'], { v: 1 }, 30);
  const row = db.get(S.cacheKey('photo-verify', ['ttl']));
  assert.equal(Date.parse(row.expires_at) - Date.parse(row.created_at), 30 * 24 * 3600e3);
  await S.set('photo-verify', ['long'], { v: 1 }, 400);
  const long = db.get(S.cacheKey('photo-verify', ['long']));
  assert.equal(Date.parse(long.expires_at) - Date.parse(long.created_at), 89 * 24 * 3600e3, 'under the table\'s 90 days');
  assert.equal(S._test.ttlMs(0), 24 * 3600e3, 'a bad TTL is one day');
  clockMs += 31 * 24 * 3600e3;
  assert.equal(await S.get('photo-verify', ['ttl']), undefined, 'expired');
  assert.deepEqual(await S.get('photo-verify', ['long']), { v: 1 });
  assert.equal(await S.purge(), 1);
  assert.ok(requests.some(r => r.url.endsWith('/rest/v1/rpc/frameup_ai_cache_purge') && r.method === 'POST'));
  assert.equal(db.size, 1);
});

await test('ai-budget-watch (the existing daily cron) calls the purge, soft-fail', () => {
  const src = readFileSync(new URL('../netlify/functions/ai-budget-watch.js', import.meta.url), 'utf8');
  assert.match(src, /require\('\.\/_ai-shared-cache\.js'\)\.purge\(\)/);
  assert.match(src, /ai-cache-purge-in-budget-watch/);
  const vercel = readFileSync(new URL('../vercel.json', import.meta.url), 'utf8');
  const crons = JSON.parse(vercel).crons || [];
  assert.ok(crons.some(c => c.path === '/api/ai-budget-watch'), 'rides the existing budget-watch cron');
  assert.ok(!crons.some(c => /cache/i.test(c.path)), 'no new cron');
});

// ─── Wired call sites ─────────────────────────────────────────────────────
const V = require('../netlify/functions/_photo-verify.js');
await test('photo-verify: a verdict paid on one instance is reused on another (30 days)', async () => {
  V.VERDICTS.clear();
  let calls = 0;
  const gateway = {
    aiText: async args => {
      calls += 1;
      const n = args.messages[0].content.filter(c => c.type === 'image').length;
      return { text: JSON.stringify({ photos: Array.from({ length: n }, (_, i) => ({ n: i + 1, match: 'yes', evidence: 'Bills #17', people: 1, main: true, role: 'player', kind: 'action', box: [0.2, 0.1, 0.5, 0.8], cutout: true, quality: 4 })) }), cost: 0.02 };
    },
  };
  const subject = { name: 'Josh Allen', kind: 'person', team: 'Buffalo Bills' };
  const photos = [1, 2].map(i => ({ sourceUrl: `https://image-cdn.essentiallysports.com/p${i}.jpg`, caption: `Josh Allen ${i}` }));
  const first = await V.verifyWithVision(subject, photos, { gateway });
  assert.equal(calls, 1);
  assert.equal(first.called, true);
  assert.equal(db.size, 2, 'one row per photo');
  const row = [...db.values()][0];
  assert.equal(row.feature, 'photo-verify');
  assert.equal(Date.parse(row.expires_at) - Date.parse(row.created_at), V._test.SHARED_TTL_DAYS * 24 * 3600e3);
  assert.equal(V._test.SHARED_TTL_DAYS, 30);
  assert.ok(!JSON.stringify([...db.values()]).includes('Josh Allen'), 'no raw names in rows');
  V.VERDICTS.clear(); // a new instance
  const second = await V.verifyWithVision(subject, photos, { gateway });
  assert.equal(calls, 1, 'no second paid call');
  assert.equal(second.called, false);
  assert.equal(second.verdicts.size, 2);
  assert.equal(second.verdicts.get(photos[0].sourceUrl).match, 'yes');
  // Another subject (or team) is another key.
  V.VERDICTS.clear();
  await V.verifyWithVision({ ...subject, team: 'Kansas City Chiefs' }, photos, { gateway });
  assert.equal(calls, 2);
  // The cache down: the call still runs.
  V.VERDICTS.clear();
  mode = 'error';
  const down = await V.verifyWithVision({ name: 'Other Person', kind: 'person' }, photos, { gateway });
  assert.equal(calls, 3);
  assert.equal(down.called, true);
});

const G = require('../netlify/functions/es-generate.js')._test;
await test('photo pick: a pick stored by another instance is reused (30 days); a failed call is not stored', async () => {
  G.PHOTO_PICK_CACHE.clear();
  const candidates = [1, 2, 3].map(i => ({ sourceUrl: `https://image-cdn.essentiallysports.com/q${i}.jpg` }));
  await S.set('photo-pick', G.photoPickParts('Josh Allen', candidates), { index: 2, picked: true, rejected: false }, S.TTL_DAYS.vision);
  const hit = await G.pickPhoto('Josh Allen', candidates, {});
  assert.deepEqual({ index: hit.index, picked: hit.picked, cached: hit.cached, cost: hit.cost }, { index: 2, picked: true, cached: true, cost: 0 });
  // A miss goes to the model (here it fails: no network) and nothing is stored.
  G.PHOTO_PICK_CACHE.clear();
  const before = db.size;
  const miss = await G.pickPhoto('Someone Else', candidates, {});
  assert.equal(miss.picked, false);
  assert.equal(db.size, before);
  assert.notEqual(S.cacheKey('photo-pick', G.photoPickParts('Josh Allen', candidates)), S.cacheKey('photo-pick', G.photoPickParts('Josh Allen', candidates.slice(0, 2))), 'other photos, other key');
});

const J = require('../netlify/functions/_reel-clip-judge.js');
await test('clip judge: a judgement paid on one instance is reused for the same subjects (14 days)', async () => {
  J.CACHE.clear();
  const frame = `data:image/jpeg;base64,${'A'.repeat(200)}`;
  let sent = 0;
  const fetchImpl = async () => {
    sent += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ clips: [{ i: 0, kind: 'game-action', quality: 8, action: [8, 8, 8], relevance: { 'aaron rodgers': 9 }, moment: { 'aaron rodgers': 7 } }] }) } }], usage: { prompt_tokens: 3000, completion_tokens: 200 } }), { status: 200 });
  };
  const clips = [{ url: 'https://x.com/clip1', text: 'Aaron Rodgers', frames: [frame, frame, frame], times: [1, 2, 3] }];
  const subjects = [{ key: 'aaron rodgers', label: 'Aaron Rodgers', moment: '2011 season' }];
  const first = await J.judgeClips({ clips, subjects, budgetUsd: 0.4, fetchImpl, track: null });
  assert.equal(first.ok, true);
  assert.equal(sent, 1);
  assert.equal(db.size, 1);
  const row = [...db.values()][0];
  assert.equal(row.feature, 'clip-judge');
  assert.equal(J._test.SHARED_TTL_DAYS, 14);
  assert.equal(Date.parse(row.expires_at) - Date.parse(row.created_at), 14 * 24 * 3600e3);
  assert.ok(!JSON.stringify(row).includes('data:image'), 'no frames stored');
  J.CACHE.clear(); // a new instance
  const second = await J.judgeClips({ clips, subjects, budgetUsd: 0.4, fetchImpl, track: null });
  assert.equal(sent, 1, 'no second paid call');
  assert.equal(second.cached, 1);
  assert.equal(second.judgements['https://x.com/clip1'].relevance['aaron rodgers'], 9);
  // Another moment: another key, a fresh look.
  J.CACHE.clear();
  await J.judgeClips({ clips, subjects: [{ ...subjects[0], moment: 'injury' }], budgetUsd: 0.4, fetchImpl, track: null });
  assert.equal(sent, 2);
  // The cache slow: the judge still answers.
  J.CACHE.clear();
  mode = 'hang';
  const slow = await J.judgeClips({ clips, subjects: [{ key: 'packers', label: 'Packers', moment: '' }], budgetUsd: 0.4, fetchImpl, track: null });
  assert.equal(slow.ok, true);
  assert.equal(sent, 3);
});

console.log(`\n${passed} shared AI cache tests passed`);
