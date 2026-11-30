// Supabase usage watch (USAGE-WATCH lane, 2026-11-30).
//   1. Maths (frameup-supa-usage.js): billing cycle (3rd -> 3rd), linear
//      projection (cumulative, level, edge-log days), 70% / 90% colours,
//      overage cost, spikes, the summary.
//   2. Server (/api/supabase-usage): admin only, a mocked Management API
//      (configured / not configured), snapshots from the table, the edge-log
//      egress estimate, manual figures, the daily cron and its Slack alerts.
//      The token never reaches a response.
//   3. Wiring: vercel.json (function + daily cron), the dashboard card,
//      Needs attention, the migration (RLS, service role writes).
// Offline: every network call is a stub.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve('.');
const U = require(path.join(ROOT, 'frameup-supa-usage.js'));
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const GB = 1e9;
const DAY = 864e5;

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`ok   ${name}`); } catch (error) { console.error(`FAIL ${name}`); throw error; }
}
const at = iso => Date.parse(iso);

// ── 1. Maths ────────────────────────────────────────────────────────────────
await test('billing cycle runs from the 3rd to the 3rd (UTC)', () => {
  let c = U.cycleFor(at('2026-11-30T12:00:00Z'));
  assert.equal(c.startIso, '2026-11-03T00:00:00.000Z');
  assert.equal(c.endIso, '2026-12-03T00:00:00.000Z');
  assert.equal(c.days, 30);
  assert.equal(c.dayNumber, 28);
  c = U.cycleFor(at('2026-12-02T23:59:00Z'));
  assert.equal(c.startIso, '2026-11-03T00:00:00.000Z');
  c = U.cycleFor(at('2026-12-03T00:00:00Z'));
  assert.equal(c.startIso, '2026-12-03T00:00:00.000Z');
  assert.equal(c.endIso, '2027-01-03T00:00:00.000Z');
  assert.equal(c.dayNumber, 1);
  c = U.cycleFor(at('2027-01-01T00:00:00Z'));
  assert.equal(c.startIso, '2026-12-03T00:00:00.000Z', 'year boundary');
  c = U.cycleFor(at('2027-02-10T00:00:00Z'));
  assert.equal(c.days, 28, 'February cycle');
});

await test('projection: cumulative metrics scale by days so far', () => {
  const cycle = U.cycleFor(at('2026-11-13T00:00:00Z')); // 10 days in, 30-day cycle
  const egress = U.BY_KEY.egress;
  assert.equal(U.project(egress, [{ at: at('2026-11-13T00:00:00Z'), value: 100 * GB }], cycle), 300 * GB);
  // A reading in the first hours counts as one day, not a fraction.
  assert.equal(U.project(egress, [{ at: at('2026-11-03T06:00:00Z'), value: 1 * GB }], cycle), 30 * GB);
  // At the cycle end the value is (almost exactly) final.
  assert.equal(Math.round(U.project(egress, [{ at: at('2026-12-03T00:00:00Z') - 1, value: 5 * GB }], cycle) / 1e6), 5000);
  assert.equal(U.project(egress, [], cycle), null);
});

await test('projection: edge-log estimates use the days actually read', () => {
  const cycle = U.cycleFor(at('2026-11-20T00:00:00Z'));
  const points = [{ at: at('2026-11-20T06:30:00Z'), value: 40 * GB, coveredDays: 4 }];
  assert.equal(U.project(U.BY_KEY.egress, points, cycle), 300 * GB, '10 GB a day x 30 days');
});

await test('projection: level metrics carry the growth since the first snapshot', () => {
  const cycle = U.cycleFor(at('2026-11-13T00:00:00Z'));
  const storage = U.BY_KEY.storage;
  const points = [
    { at: at('2026-11-03T00:00:00Z'), value: 50 * GB },
    { at: at('2026-11-13T00:00:00Z'), value: 60 * GB }, // +1 GB a day, 20 days left
  ];
  assert.equal(Math.round(U.project(storage, points, cycle) / GB), 80);
  // Shrinking or a single reading: stays where it is.
  assert.equal(U.project(storage, [{ at: points[0].at, value: 60 * GB }, { at: points[1].at, value: 55 * GB }], cycle), 55 * GB);
  assert.equal(U.project(storage, [points[1]], cycle), 60 * GB);
});

await test('colours: amber at 70% projected, red at 90%', () => {
  assert.equal(U.toneFor(0), 'good');
  assert.equal(U.toneFor(0.699), 'good');
  assert.equal(U.toneFor(0.7), 'warn');
  assert.equal(U.toneFor(0.899), 'warn');
  assert.equal(U.toneFor(0.9), 'bad');
  assert.equal(U.toneFor(1.4), 'bad');
  assert.equal(U.toneFor(NaN), 'neutral');
  assert.equal(U.AMBER, 0.7);
  assert.equal(U.RED, 0.9);
});

await test('overage: only above quota, at the plan prices', () => {
  assert.equal(U.overageUsd(U.BY_KEY.egress, 300 * GB), 4.5);        // 50 GB x $0.09
  assert.equal(U.overageUsd(U.BY_KEY.cached_egress, 260 * GB), 0.3); // 10 GB x $0.03
  assert.equal(U.overageUsd(U.BY_KEY.egress, 249 * GB), 0);
  assert.equal(U.overageUsd(U.BY_KEY.mau, 101000), 3.25);
  assert.equal(U.overageUsd(U.BY_KEY.realtime_messages, 6e6), 2.5);
});

await test('summary: newest value per metric, manual wins a tie, other cycles ignored', () => {
  const now = at('2026-11-13T12:00:00Z');
  const rows = [
    { metric: 'egress', value: 999 * GB, taken_at: '2026-11-01T00:00:00Z', source: 'manual' }, // last cycle
    { metric: 'egress', value: 100 * GB, taken_at: '2026-11-13T00:00:00Z', source: 'logs', covered_days: 10 },
    { metric: 'egress', value: 110 * GB, taken_at: '2026-11-13T00:00:00Z', source: 'manual' },
    { metric: 'storage', value: 10 * GB, taken_at: '2026-11-12T00:00:00Z', source: 'db' },
    { metric: 'nope', value: 1, taken_at: '2026-11-12T00:00:00Z', source: 'db' },
    { metric: 'mau', value: -4, taken_at: '2026-11-12T00:00:00Z', source: 'db' },
  ];
  const s = U.summarize(rows, { now });
  const egress = s.metrics.find(m => m.key === 'egress');
  assert.equal(egress.value, 110 * GB);
  assert.equal(egress.source, 'manual');
  assert.equal(egress.tone, 'bad', '110 GB in 10 days -> 330 GB projected');
  assert.ok(egress.overageUsd > 0);
  assert.deepEqual(s.alerts.map(a => a.key), ['egress']);
  assert.equal(s.worst, 'bad');
  assert.equal(s.metrics.find(m => m.key === 'mau').hasData, false);
  assert.equal(s.trackedCount, 2);
  assert.equal(s.overageUsd, egress.overageUsd);
  assert.equal(s.metrics.length, 8);
});

await test('spikes: a day 3x the usual one, above a floor', () => {
  const cycle = U.cycleFor(at('2026-11-10T12:00:00Z'));
  const day = n => new Date(at('2026-11-03T07:00:00Z') + n * DAY).toISOString();
  const steady = [1, 2, 3, 4].map((n, i) => ({ metric: 'egress', value: n * 2 * GB, taken_at: day(i), source: 'logs' }));
  assert.deepEqual(U.spikes(steady, cycle), []);
  const jump = steady.concat({ metric: 'egress', value: 8 * GB + 9 * GB, taken_at: day(4), source: 'logs' });
  const found = U.spikes(jump, cycle);
  assert.equal(found.length, 1);
  assert.equal(found[0].key, 'egress');
  assert.equal(found[0].lastDay, 9 * GB);
  // Tiny numbers never alert (under the 1 GB floor).
  const tiny = [1, 2, 3, 4, 40].map((n, i) => ({ metric: 'storage', value: n * 1e6, taken_at: day(i), source: 'db' }));
  assert.deepEqual(U.spikes(tiny, cycle), []);
  // A manual total among log estimates is a different series, not a jump.
  const mixed = steady.concat({ metric: 'egress', value: 40 * GB, taken_at: day(3.5), source: 'manual' }, { metric: 'egress', value: 10 * GB, taken_at: day(4), source: 'logs' });
  assert.deepEqual(U.spikes(mixed, cycle), []);
  // Too little history: no verdict.
  assert.deepEqual(U.spikes(jump.slice(2), cycle), []);
});

await test('card markup: loading keeps the same rows; banner says what to do', () => {
  const loading = U.cardMarkup(null);
  assert.equal((loading.match(/class="supa-row is-/g) || []).length, 8, 'eight placeholder rows');
  assert.match(loading, /supa-banner/);
  const now = at('2026-11-13T12:00:00Z');
  const s = U.summarize([{ metric: 'egress', value: 110 * GB, taken_at: '2026-11-13T00:00:00Z', source: 'manual' }], { now });
  const html = U.cardMarkup({ ok: true, configured: false, setup: { serviceKey: true, table: true }, summary: s, checkedAt: '2026-11-13T00:00:00Z' });
  assert.match(html, /supa-banner is-bad/);
  assert.match(html, /Projected over 90% of quota/);
  assert.match(html, /SUPABASE_MGMT_TOKEN/);
  assert.match(html, /Logs<\/em> and <em>Disk config<\/em> set to Read only/);
  assert.match(html, /role="meter"/);
  assert.match(html, /Not configured<\/span><span class="supa-meta">Add SUPABASE_MGMT_TOKEN in Vercel/, 'egress says not configured');
  assert.doesNotMatch(html, /<details class="supa-setup" open>/, 'closed: opening it later would move the page');
  assert.match(html, /about \$\d+\.\d\d over/);
  assert.equal((html.match(/class="supa-row is-/g) || []).length, 8);
  const ok = U.cardMarkup({ ok: true, configured: true, setup: { table: true }, summary: U.summarize([{ metric: 'storage', value: GB, taken_at: '2026-11-13T00:00:00Z', source: 'db' }], { now }) });
  assert.match(ok, /supa-banner is-good/);
  assert.doesNotMatch(ok, /SUPABASE_MGMT_TOKEN<\/code> in Vercel/);
  assert.match(U.cardMarkup({ error: 'Nope' }), /data-supa-retry/);
});

// ── 2. Server ───────────────────────────────────────────────────────────────
const TOKEN = 'sbp_test_management_token_value';
const fnDir = path.join(ROOT, 'netlify/functions');
const watch = require(path.join(fnDir, '_supabase-usage.js'));
const { handler } = require(path.join(fnDir, 'supabase-usage.js'));

function env(extra = {}) {
  for (const key of ['SUPABASE_MGMT_TOKEN', 'SUPABASE_PROJECT_REF', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'CRON_SECRET']) delete process.env[key];
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  Object.assign(process.env, extra);
  watch._reset();
}

// A fake world: Supabase auth + PostgREST + Management API + Slack.
function world({ admin = true, table = true, stored = [], logs = null, sizes = {}, disk = 3 * GB, stats = { db_size_bytes: 2 * GB, storage_bytes: 40 * GB, mau_estimate: 120 }, claimed = true } = {}) {
  const calls = [];
  const writes = [];
  const slack = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: u, init, body });
    const ok = data => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (u.endsWith('/auth/v1/user')) return ok({ id: 'u1', email: 'admin@essentiallysports.com' });
    if (u.endsWith('/rest/v1/rpc/is_es_designer_admin')) return ok(admin);
    if (u.includes('/rest/v1/frameup_supabase_usage?select=')) {
      if (!table) return new Response(JSON.stringify({ code: 'PGRST205', message: 'missing' }), { status: 404 });
      return ok(stored);
    }
    if (u.includes('/rest/v1/frameup_supabase_usage?on_conflict=')) { writes.push(...body); return new Response('', { status: 201 }); }
    if (u.endsWith('/rest/v1/rpc/frameup_supabase_usage_stats')) return ok([stats]);
    if (u.endsWith('/rest/v1/rpc/frameup_storage_object_sizes')) return ok(body.p_objects.filter(o => sizes[`${o.bucket}/${o.name}`]).map(o => ({ bucket_id: o.bucket, name: o.name, size_bytes: sizes[`${o.bucket}/${o.name}`] })));
    if (u.endsWith('/rest/v1/rpc/frameup_ai_alert_claim')) return ok(claimed);
    if (u.startsWith('https://api.supabase.com/v1/projects/')) {
      if (u.includes('/config/disk/util')) return ok({ timestamp: '2026-11-30T00:00:00Z', metrics: { fs_size_bytes: 8 * GB, fs_avail_bytes: 5 * GB, fs_used_bytes: disk } });
      if (u.includes('/analytics/endpoints/logs?')) return ok({ result: logs || [] });
      return new Response('{}', { status: 404 });
    }
    if (u.startsWith('https://hooks.slack.test/')) { slack.push(body); return new Response('ok', { status: 200 }); }
    throw new Error(`unexpected fetch ${u}`);
  };
  return { calls, writes, slack };
}
const userEvent = (method = 'GET', body) => ({ httpMethod: method, headers: { authorization: 'Bearer user-jwt' }, body: body ? JSON.stringify(body) : null });
const parse = res => JSON.parse(res.body);

await test('admin only: no session 401, signed in but not admin 403', async () => {
  env();
  world({ admin: false });
  assert.equal((await handler({ httpMethod: 'GET', headers: {} })).statusCode, 401);
  const res = await handler(userEvent());
  assert.equal(res.statusCode, 403);
  assert.equal(parse(res).error, 'Admins only.');
  assert.equal((await handler({ httpMethod: 'DELETE', headers: {} })).statusCode, 405);
});

await test('cron secret: a wrong or missing secret is treated as a person (401)', async () => {
  env({ CRON_SECRET: 'right-secret' });
  globalThis.fetch = async (url) => (String(url).endsWith('/auth/v1/user') ? new Response('{}', { status: 401 }) : new Response('false'));
  assert.equal((await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer wrong' } })).statusCode, 401);
});

await test('not configured: { configured: false }, Postgres figures still shown, no Management API call', async () => {
  env();
  const w = world({ table: false });
  const res = await handler(userEvent());
  assert.equal(res.statusCode, 200);
  const data = parse(res);
  assert.equal(data.configured, false);
  assert.equal(data.setup.mgmtToken, false);
  assert.equal(data.setup.table, false);
  assert.ok(!w.calls.some(c => c.url.startsWith('https://api.supabase.com')), 'no Management API without a token');
  const storage = data.summary.metrics.find(m => m.key === 'storage');
  assert.equal(storage.value, 40 * GB);
  assert.equal(data.summary.metrics.find(m => m.key === 'db_disk').source, 'db', 'database size stands in for disk');
  assert.equal(data.summary.metrics.find(m => m.key === 'mau').estimate, true);
  assert.equal(data.summary.metrics.find(m => m.key === 'egress').hasData, false, 'egress: not configured');
  // Second view within 15 minutes: served from memory.
  const before = w.calls.length;
  await handler(userEvent());
  assert.equal(w.calls.filter(c => c.url.includes('frameup_supabase_usage_stats')).length, 1);
  assert.ok(w.calls.length - before <= 3, 'auth + admin + table check only');
});

await test('configured: disk from the Management API, egress estimated from edge logs, snapshot stored', async () => {
  env({ SUPABASE_MGMT_TOKEN: TOKEN });
  const w = world({
    logs: [
      { path: '/storage/v1/object/public/frameup-assets/a.webp', cache: 'HIT', hits: 1000 },
      { path: '/storage/v1/object/public/frameup-assets/a.webp', cache: 'MISS', hits: 10 },
      { path: '/storage/v1/object/sign/exports/b%20c.png?token=x', cache: 'MISS', hits: 5 },
      { path: '/storage/v1/object/public/frameup-assets/gone.png', cache: 'MISS', hits: 7 },
    ],
    sizes: { 'frameup-assets/a.webp': 1e6, 'exports/b c.png': 2e6 },
  });
  const res = await handler(userEvent());
  const data = parse(res);
  assert.equal(data.configured, true);
  const mgmt = w.calls.filter(c => c.url.startsWith('https://api.supabase.com/v1/projects/xtdusejokbhtjlmijdca/'));
  assert.ok(mgmt.length >= 2, 'disk + logs');
  mgmt.forEach(c => assert.equal(c.init.headers.Authorization, `Bearer ${TOKEN}`));
  const logCall = mgmt.find(c => c.url.includes('/analytics/endpoints/logs?'));
  const q = new URL(logCall.url).searchParams;
  assert.match(q.get('sql'), /source_name = 'edge_logs'/);
  assert.match(q.get('iso_timestamp_start'), /T00:00:00Z$/);
  assert.ok(Date.parse(q.get('iso_timestamp_end')) - Date.parse(q.get('iso_timestamp_start')) < DAY, 'under 24 h per call');
  assert.equal(data.summary.metrics.find(m => m.key === 'db_disk').source, 'api');
  assert.equal(data.summary.metrics.find(m => m.key === 'db_disk').value, 3 * GB);
  // Stored: one upsert with every row, logs rows carry covered_days.
  const egressRow = w.writes.find(r => r.metric === 'egress' && r.source === 'logs');
  const cachedRow = w.writes.find(r => r.metric === 'cached_egress' && r.source === 'logs');
  const days = egressRow.covered_days;
  assert.ok(days >= 1 && days <= 7);
  assert.equal(egressRow.value, days * (10 * 1e6 + 5 * 2e6), 'misses x size per day');
  assert.equal(cachedRow.value, days * 1000 * 1e6, 'hits x size per day');
  w.writes.forEach(r => assert.deepEqual(Object.keys(r).sort(), ['covered_days', 'cycle_start', 'entered_by', 'metric', 'quota', 'source', 'taken_at', 'taken_on', 'value']));
  assert.ok(!res.body.includes(TOKEN), 'the token never reaches a response');
  assert.ok(!res.body.includes('test-service-role'));
});

await test('cached: a fresh snapshot means no Management API call on view', async () => {
  env({ SUPABASE_MGMT_TOKEN: TOKEN });
  const recent = new Date(Date.now() - 3600e3).toISOString();
  const w = world({ stored: [{ metric: 'storage', value: 10 * GB, source: 'db', taken_at: recent, taken_on: recent.slice(0, 10) }] });
  const data = parse(await handler(userEvent()));
  assert.equal(data.summary.metrics.find(m => m.key === 'storage').value, 10 * GB);
  assert.ok(!w.calls.some(c => c.url.startsWith('https://api.supabase.com')));
  assert.equal(w.writes.length, 0);
});

await test('refresh: reads again, at most every 10 minutes', async () => {
  env({ SUPABASE_MGMT_TOKEN: TOKEN });
  const recent = new Date(Date.now() - 3600e3).toISOString();
  const w = world({ stored: [{ metric: 'storage', value: 10 * GB, source: 'db', taken_at: recent, taken_on: recent.slice(0, 10) }] });
  await handler(userEvent('POST', { action: 'refresh' }));
  const first = w.calls.filter(c => c.url.includes('/config/disk/util')).length;
  assert.equal(first, 1);
  const again = parse(await handler(userEvent('POST', { action: 'refresh' })));
  assert.equal(again.throttled, true);
  assert.equal(w.calls.filter(c => c.url.includes('/config/disk/util')).length, 1);
});

await test('manual figures: saved as manual rows with the admin; need the table', async () => {
  env();
  const w = world();
  const res = await handler(userEvent('POST', { action: 'record', values: { egress: 120 * GB, realtime_peak: 80, bogus: 3, mau: -1 } }));
  assert.equal(res.statusCode, 200);
  const manual = w.writes.filter(r => r.source === 'manual');
  assert.deepEqual(manual.map(r => r.metric).sort(), ['egress', 'realtime_peak']);
  manual.forEach(r => assert.equal(r.entered_by, 'admin@essentiallysports.com'));
  assert.equal((await handler(userEvent('POST', { action: 'record', values: {} }))).statusCode, 400);
  env();
  world({ table: false });
  globalThis.fetch = (orig => async (url, init) => (String(url).includes('on_conflict') ? new Response(JSON.stringify({ code: 'PGRST205' }), { status: 404 }) : orig(url, init)))(globalThis.fetch);
  assert.equal((await handler(userEvent('POST', { action: 'record', values: { egress: GB } }))).statusCode, 503);
  assert.equal((await handler(userEvent('POST', { action: 'nope' }))).statusCode, 400);
});

await test('cron: snapshot + Slack once per threshold through the existing hook', async () => {
  env({ CRON_SECRET: 'cron-secret', SLACK_AI_ALERTS_WEBHOOK_URL: 'https://hooks.slack.test/abc' });
  const w = world({ stats: { db_size_bytes: 7.5 * GB, storage_bytes: 95 * GB, mau_estimate: 10 } });
  const res = await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer cron-secret' } });
  assert.equal(res.statusCode, 200);
  const data = parse(res);
  assert.equal(data.worst, 'bad');
  assert.ok(w.writes.length >= 3, 'snapshot stored');
  assert.equal(w.slack.length, 1, 'one message');
  assert.match(w.slack[0].text, /Storage: projected/);
  assert.match(w.slack[0].text, /Database disk: projected/);
  const claims = w.calls.filter(c => c.url.endsWith('frameup_ai_alert_claim')).map(c => c.body.p_key);
  assert.ok(claims.some(k => /^supabase:\d{4}-\d\d-03:storage:90$/.test(k)), claims.join(','));
  assert.ok(!w.calls.some(c => c.url.endsWith('/auth/v1/user')), 'cron path needs no user');
  // Already claimed: nothing posted.
  env({ CRON_SECRET: 'cron-secret', SLACK_AI_ALERTS_WEBHOOK_URL: 'https://hooks.slack.test/abc' });
  const w2 = world({ stats: { db_size_bytes: 7.5 * GB, storage_bytes: 95 * GB, mau_estimate: 10 }, claimed: false });
  await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer cron-secret' } });
  assert.equal(w2.slack.length, 0);
  // No Slack hook: no email, no other channel, just skipped.
  env({ CRON_SECRET: 'cron-secret' });
  const w3 = world({ stats: { db_size_bytes: 7.5 * GB, storage_bytes: 95 * GB, mau_estimate: 10 } });
  const r3 = parse(await handler({ httpMethod: 'GET', headers: { authorization: 'Bearer cron-secret' } }));
  assert.equal(r3.alertsSkipped, 'no-slack-hook');
  assert.equal(w3.slack.length, 0);
});

await test('alert candidates: 70% and 90% levels and spikes', () => {
  const now = at('2026-11-13T12:00:00Z');
  const cycle = U.cycleFor(now);
  const s = U.summarize([
    { metric: 'storage', value: 75 * GB, taken_at: '2026-11-13T00:00:00Z', source: 'db' },
    { metric: 'db_disk', value: 7.6 * GB, taken_at: '2026-11-13T00:00:00Z', source: 'api' },
    { metric: 'mau', value: 10, taken_at: '2026-11-13T00:00:00Z', source: 'db' },
  ], { now, cycle });
  const keys = watch.alertCandidates(s, cycle, now).map(a => a.key);
  assert.deepEqual(keys, ['supabase:2026-11-03:storage:70', 'supabase:2026-11-03:db_disk:90']);
});

await test('storage paths: public, signed and image renders; others ignored', () => {
  assert.deepEqual(watch.parseStoragePath('/storage/v1/object/public/b/x/y.png'), { bucket: 'b', name: 'x/y.png' });
  assert.deepEqual(watch.parseStoragePath('/storage/v1/object/sign/b/a%20b.png?token=1'), { bucket: 'b', name: 'a b.png' });
  assert.deepEqual(watch.parseStoragePath('/storage/v1/render/image/public/b/c.webp?width=200'), { bucket: 'b', name: 'c.webp' });
  assert.equal(watch.parseStoragePath('/rest/v1/table'), null);
  assert.equal(watch.isCacheHit('HIT'), true);
  assert.equal(watch.isCacheHit('MISS'), false);
});

// ── 3. Wiring ───────────────────────────────────────────────────────────────
await test('vercel.json: function entry and one daily cron', () => {
  const vercel = JSON.parse(read('vercel.json'));
  assert.ok(vercel.functions['api/supabase-usage.js']);
  const crons = vercel.crons.filter(c => c.path === '/api/supabase-usage');
  assert.equal(crons.length, 1);
  assert.match(crons[0].schedule, /^\d+ \d+ \* \* \*$/);
  assert.match(read('api/supabase-usage.js'), /netlify\/functions\/supabase-usage\.js/);
});

await test('dashboard: the card, its assets with cache keys, Needs attention', () => {
  const html = read('dashboard.html');
  assert.match(html, /id="dov-supa"/);
  assert.match(html, /Supabase usage this cycle/);
  assert.match(html, /frameup-supa-usage\.js\?v=/);
  assert.match(html, /frameup-supa-usage\.css\?v=/);
  assert.match(html, /supabaseUsage: window\.FrameUpSupaUsage/);
  const insights = require(path.join(ROOT, 'dashboard-insights.js'));
  const out = insights.computeInsights({ supabaseUsage: { alerts: [{ key: 'egress', label: 'Egress', projectedShare: 1.2 }], spikes: [], overageUsd: 4.5 } });
  const item = out.items.find(i => i.id === 'supabase');
  assert.equal(item.tone, 'bad');
  assert.match(item.detail, /Egress 120%/);
  assert.match(item.detail, /\$4\.50/);
  assert.equal(item.action.anchor, 'dov-supa-title');
  const spike = insights.computeInsights({ supabaseUsage: { alerts: [], spikes: [{ key: 'egress', label: 'Egress' }] } });
  assert.ok(spike.items.some(i => i.id === 'supabase-spike' && i.tone === 'warn'));
  assert.ok(!insights.computeInsights({ supabaseUsage: null }).items.some(i => /^supabase/.test(i.id)));
});

await test('migration: RLS on, admins read, only the service role writes', () => {
  const sql = read('supabase/migrations/20261130170000_frameup_supabase_usage.sql');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /for select\s+to authenticated\s+using \(public\.is_es_designer_admin\(\)\)/);
  assert.doesNotMatch(sql, /for (insert|update|delete|all)/i, 'no write policy');
  assert.match(sql, /revoke insert, update, delete on table public\.frameup_supabase_usage from authenticated/);
  assert.match(sql, /grant execute on function public\.frameup_supabase_usage_stats\(timestamptz\) to service_role/);
  assert.match(sql, /grant execute on function public\.frameup_storage_object_sizes\(jsonb\) to service_role/);
  assert.match(sql, /revoke all on function public\.frameup_storage_object_sizes\(jsonb\) from public, anon, authenticated/);
});

console.log(`\n${passed} Supabase usage tests passed`);
