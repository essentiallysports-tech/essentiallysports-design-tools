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

// Egress fix (2026-12-10). The 9 Dec card said "Sudden jump: Cached egress
// grew 1.5 GB in a day (usually 346 MB)" for a newsletter send (mail clients
// fetching the issue's link images) while the cycle was projected at ~11%.
// Edge-log rows: one a day, taken on day D, covering logs up to D - 1.
const logsSeries = (metric, perDay, { start = '2026-12-04T06:30:00Z' } = {}) => {
  let total = 0;
  return perDay.map((gb, i) => {
    total += gb * GB;
    const taken = new Date(at(start) + i * DAY).toISOString();
    return { metric, value: total, source: 'logs', taken_at: taken, taken_on: taken.slice(0, 10), covered_days: i + 1 };
  });
};
const DEC9 = at('2026-12-09T07:00:00Z');

await test('egress spikes: a newsletter send day far under quota stays On track', () => {
  const cycle = U.cycleFor(DEC9);
  // 3 Dec quiet, 4 Dec an earlier send, quiet days, 8 Dec the send (1.5 GB).
  const rows = logsSeries('cached_egress', [0.35, 2.5, 0.3, 0.35, 0.35, 1.5]);
  assert.deepEqual(U.spikes(rows, cycle), [], 'not bigger than the earlier send, and 1.5 GB a day is far from 250 GB');
  // Even the biggest day so far is no alarm while its pace stays under quota.
  const biggest = logsSeries('cached_egress', [0.35, 0.3, 0.3, 0.35, 0.35, 5]);
  assert.deepEqual(U.spikes(biggest, cycle), [], '5 GB a day x 30 = 150 GB, projected ~13%');
  const s = U.summarize(rows, { now: DEC9, cycle });
  assert.equal(s.metrics.find(m => m.key === 'cached_egress').tone, 'good');
  assert.ok(s.metrics.find(m => m.key === 'cached_egress').projectedShare < 0.15);
  const banner = U.bannerMarkup(s);
  assert.match(banner, /On track/);
  assert.doesNotMatch(banner, /Sudden jump/);
  // The old rule (3x the median day, 1 GB floor) would have fired here.
  const deltas = [0.35, 2.5, 0.3, 0.35, 0.35].sort((a, b) => a - b);
  assert.ok(1.5 >= 3 * deltas[2] && 1.5 >= 1, 'fixture is the case the old rule flagged');
});

await test('egress spikes: still flagged when the pace would use the quota or the cycle is past half', () => {
  const cycle = U.cycleFor(DEC9);
  // A sustained rise: the biggest day yet, at a pace that would use 250 GB.
  const rising = logsSeries('cached_egress', [0.4, 0.3, 0.35, 0.3, 0.35, 9]);
  const found = U.spikes(rising, cycle);
  assert.equal(found.length, 1);
  assert.equal(found[0].key, 'cached_egress');
  assert.equal(Math.round(found[0].lastDay / 1e6), 9000);
  // Not the biggest day, but the cycle is already projected past 50%.
  const heavy = logsSeries('egress', [5, 5, 20, 5, 5, 15]);
  const heavyFound = U.spikes(heavy, cycle);
  assert.deepEqual(heavyFound.map(s => s.key), ['egress']);
  // Counts (not egress) keep the plain 3x rule.
  const calls = logsSeries('edge_invocations', [0, 0, 0, 0, 0, 0]).map((r, i) => ({ ...r, source: 'manual', covered_days: undefined, value: [1, 2, 3, 4, 5, 6][i] * 2000 + (i === 5 ? 60000 : 0) }));
  assert.deepEqual(U.spikes(calls, cycle).map(s => s.key), ['edge_invocations']);
  assert.equal(U.EGRESS_SPIKE_SHARE, 0.5);
});

await test('egress spikes: a day at quota pace warns every day it lasts, not just the first', () => {
  // Review finding: day 2 and 3 of a 10 GB/day run said "On track" (the
  // projection averages the cycle and lagged at 34% / 44%).
  const cycle = U.cycleFor(at('2026-12-12T12:00:00Z'));
  const quiet = [0.3, 0.3, 0.3, 0.3, 0.3, 0.3];
  const run = perDay => {
    const rows = logsSeries('egress', perDay, { start: '2026-12-04T01:00:00Z' });
    const now = at(rows[rows.length - 1].taken_at) + 1000;
    const s = U.summarize(rows, { now, cycle: U.cycleFor(now) });
    return { s, spikes: s.spikes, banner: U.bannerMarkup(s), share: s.metrics.find(m => m.key === 'egress').projectedShare };
  };
  for (let n = 1; n <= 10; n += 1) {
    const r = run(quiet.concat(Array(n).fill(10)));
    assert.deepEqual(r.spikes.map(sp => sp.key), ['egress'], `10 GB/day, day ${n}: still flagged`);
    assert.equal(Math.round(r.spikes[0].lastDay / GB), 10);
    if (r.share < U.RED) assert.doesNotMatch(r.banner, /On track/, `day ${n}: not On track at ${Math.round(r.share * 100)}% projected`);
  }
  // Day 2 is still a 3x jump (the usual day is 0.3 GB): "Sudden jump".
  assert.match(run(quiet.concat([10, 10])).banner, /Sudden jump/);
  // Once 10 GB days are the usual ones it is no jump, but the pace still warns.
  const plateau = run(quiet.concat(Array(8).fill(10)));
  assert.equal(plateau.spikes[0].pace, true);
  assert.match(plateau.banner, /At quota pace:<\/strong> Egress grew 10\.0 GB in a day \(usually 10\.0 GB\), a pace of 310 GB this cycle \(quota 250 GB\)/);
  // A steady 7-9 GB a day: flagged every day (7 GB x 31 = 217 GB, 87% of the quota).
  for (const gb of [7, 8, 9]) {
    for (let n = 1; n <= 4; n += 1) {
      const r = run(quiet.concat(Array(n).fill(gb)));
      assert.deepEqual(r.spikes.map(sp => sp.key), ['egress'], `${gb} GB/day, day ${n}`);
    }
  }
  // A send day well under the pace stays quiet (1.5 and 2.5 GB; the line is ~5.6 GB a day).
  assert.equal(U.EGRESS_PACE_SHARE, U.AMBER);
  assert.deepEqual(run([0.3, 0.3, 2.5, 0.3, 0.3, 0.3, 1.5]).spikes, []);
  assert.deepEqual(run([0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 2.5]).spikes, []);
  // A steady low pace never warns, even late in the cycle.
  assert.deepEqual(run(Array(20).fill(2)).spikes, []);
  // Needs attention says which it is.
  const insights = require(path.join(ROOT, 'dashboard-insights.js'));
  const paceItem = insights.computeInsights({ supabaseUsage: { alerts: [], spikes: [{ key: 'egress', label: 'Egress', pace: true }] } }).items.find(i => i.id === 'supabase-spike');
  assert.match(paceItem.title, /egress at quota pace/);
  assert.match(paceItem.detail, /most of the quota/);
});

await test('egress spikes: the first day of logs counts as one day (covered_days), not two', () => {
  const cycle = U.cycleFor(DEC9);
  // 3 Dec 1.2 GB (read on 4 Dec), then 0.3, 1.0, and a 12 GB day.
  const rows = logsSeries('cached_egress', [1.2, 0.3, 1.0, 12]);
  const found = U.spikes(rows, cycle);
  assert.equal(found.length, 1);
  assert.equal(Math.round(found[0].typicalDay / 1e6), 1000, 'median of 1.2 / 0.3 / 1.0 GB (the old code halved the first day: 0.6)');
  // A run that read two days at once: the growth is per day of logs.
  const gap = logsSeries('cached_egress', [1, 1, 1, 1]);
  gap.push({ ...gap[3], taken_at: '2026-12-09T06:30:00Z', taken_on: '2026-12-09', covered_days: 6, value: gap[3].value + 2 * GB });
  assert.deepEqual(U.spikes(gap, cycle), [], 'two 1 GB days, not one 2 GB day');
  // A snapshot with no new day of logs is not a day without growth.
  const same = logsSeries('cached_egress', [0.4, 0.3, 0.35, 0.3]);
  same.push({ ...same[3], taken_at: '2026-12-08T06:30:00Z', taken_on: '2026-12-08' });
  same.push({ ...same[3], taken_at: '2026-12-09T06:30:00Z', taken_on: '2026-12-09', covered_days: 5, value: same[3].value + 9 * GB });
  assert.deepEqual(U.spikes(same, cycle).map(s => s.key), ['cached_egress']);
});

await test('egress spikes: the files behind the day are named when known', () => {
  const cycle = U.cycleFor(DEC9);
  const rows = logsSeries('cached_egress', [0.4, 0.3, 0.35, 0.3, 0.35, 9]);
  const top = { cached_egress: [
    { object: 'frameup-links/2026/12/es-newsletter-b.jpeg', hits: 20000, bytes: 1.2 * GB },
    { object: 'frameup-links/2026/12/es-newsletter-a.jpeg', hits: 25000, bytes: 7.5 * GB },
    { object: '', hits: 3, bytes: 1 }, { object: 'x/zero', hits: 3, bytes: 0 },
    ...[1, 2, 3, 4, 5].map(n => ({ object: `gen-assets/c${n}.png`, hits: n, bytes: n * 1e6 })),
  ] };
  const s = U.summarize(rows, { now: DEC9, cycle, top });
  const spike = s.spikes[0];
  assert.equal(spike.top.length, U.TOP_FILES);
  assert.equal(spike.top[0].object, 'frameup-links/2026/12/es-newsletter-a.jpeg', 'biggest first');
  assert.ok(spike.top.every(f => f.object && f.bytes > 0));
  const banner = U.bannerMarkup(s);
  assert.match(banner, /Sudden jump/);
  assert.match(banner, /mostly frameup-links\/2026\/12\/es-newsletter-a\.jpeg \(25,000 downloads, 7\.5 GB\), frameup-links\/2026\/12\/es-newsletter-b\.jpeg/);
  assert.equal((banner.match(/downloads?,/g) || []).length, 3, 'banner names three files');
  // Files read over more than one day of logs: the text says how many.
  const two = U.summarize(rows, { now: DEC9, cycle, top: { ...top, days: 2 } });
  assert.equal(two.spikes[0].topDays, 2);
  assert.match(U.bannerMarkup(two), /in a day \(usually [^)]+\); over the 2 days of logs read, mostly frameup-links/);
  assert.equal(s.spikes[0].topDays, undefined, 'one day: no extra words');
  // Unknown: the banner says what it knows, nothing invented.
  assert.doesNotMatch(U.bannerMarkup(U.summarize(rows, { now: DEC9, cycle })), /mostly/);
  assert.equal(U.topFilesText([{ object: 'b/one.png', hits: 1, bytes: 2e6 }]), 'b/one.png (1 download, 2 MB)');
  // Escaped in the page.
  const evil = U.summarize(rows, { now: DEC9, cycle, top: { cached_egress: [{ object: 'b/<img src=x>.png', hits: 1, bytes: 9e9 }] } });
  assert.doesNotMatch(U.bannerMarkup(evil), /<img/);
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
  assert.match(q.get('sql'), /source = 'edge_logs'/);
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
  // A day at quota pace alerts once a day while it lasts (one key per day).
  const pace = { metrics: [], spikes: [{ key: 'egress', label: 'Egress', unit: 'bytes', lastDay: 9 * GB, typicalDay: 9 * GB, pace: true, cycleDays: 30 }] };
  const day1 = watch.alertCandidates(pace, cycle, now);
  const day2 = watch.alertCandidates(pace, cycle, now + DAY);
  assert.deepEqual([day1[0].key, day2[0].key], ['supabase-spike:2026-11-13:egress', 'supabase-spike:2026-11-14:egress']);
  assert.match(day1[0].text, /^Egress grew 9\.0 GB in a day \(usually 9\.0 GB\), a pace of 270 GB this cycle \(quota 250 GB\)$/);
});

await test('storage paths: public, signed and image renders; others ignored', () => {
  assert.deepEqual(watch.parseStoragePath('/storage/v1/object/public/b/x/y.png'), { bucket: 'b', name: 'x/y.png' });
  assert.deepEqual(watch.parseStoragePath('/storage/v1/object/sign/b/a%20b.png?token=1'), { bucket: 'b', name: 'a b.png' });
  assert.deepEqual(watch.parseStoragePath('/storage/v1/render/image/public/b/c.webp?width=200'), { bucket: 'b', name: 'c.webp' });
  assert.equal(watch.parseStoragePath('/rest/v1/table'), null);
  assert.equal(watch.isCacheHit('HIT'), true);
  assert.equal(watch.isCacheHit('MISS'), false);
});

await test('estimate: the query counts 206s per row; 206 and resized images are an upper bound; sent bytes win', async () => {
  env({ SUPABASE_MGMT_TOKEN: TOKEN });
  assert.match(watch.EDGE_LOGS_SQL, /sum\(CASE WHEN log_attributes\['response\.status_code'\] = '206' THEN 1 ELSE 0 END\) AS partial/);
  assert.match(watch.EDGE_LOGS_SQL, /GROUP BY path, cache\n/, 'not split by status: the LIMIT keeps its room');
  assert.doesNotMatch(watch.EDGE_LOGS_SQL, /AS status/);
  assert.match(watch.EDGE_LOGS_SQL, /LIMIT 5000$/);
  assert.match(read('netlify/functions/_supabase-usage.js'), /TODO\(egress-bytes\)/, 'the missing response-length field is flagged');
  world({
    logs: [
      { path: '/storage/v1/object/public/frameup-links/n.jpeg', cache: 'HIT', hits: 100, partial: 0 },
      { path: '/storage/v1/object/public/frameup-links/n.jpeg', cache: 'MISS', status: '200', hits: 2 },
      { path: '/storage/v1/object/public/video/clip.mp4', cache: 'HIT', hits: 4, partial: '4' },
      { path: '/storage/v1/render/image/public/frameup-links/n.jpeg?width=300', cache: 'HIT', status: 200, hits: 10 },
      // A future query that returns the bytes sent: used as they are.
      { path: '/storage/v1/object/public/video/clip.mp4', cache: 'MISS', status: '206', hits: 3, bytes: 3e5 },
      { path: '/storage/v1/object/public/frameup-links/gone.png', cache: 'MISS', status: '200', hits: 9 },
      { path: '/rest/v1/nope', cache: 'MISS', status: '200', hits: 50 },
    ],
    sizes: { 'frameup-links/n.jpeg': 6e4, 'video/clip.mp4': 5e7 },
  });
  const est = await watch.estimateEgressDay(watch.config(), at('2026-12-08T00:00:00Z'), globalThis.fetch);
  assert.equal(est.cached_egress, 100 * 6e4 + 4 * 5e7 + 10 * 6e4, 'no length in the logs yet: full file size (upper bound)');
  assert.equal(est.egress, 2 * 6e4 + 3e5, 'misses x size, plus the bytes a row says it sent');
  assert.deepEqual(est.fullSize, { requests: 4 + 10, bytes: 4 * 5e7 + 10 * 6e4 });
  assert.equal(est.requests, 178);
  assert.equal(est.matched, 100 + 2 + 4 + 10 + 3);
  const top = watch.topOfDays([est, est]);
  assert.deepEqual(top.cached_egress.map(f => f.object), ['video/clip.mp4', 'frameup-links/n.jpeg']);
  assert.deepEqual(top.cached_egress[1], { object: 'frameup-links/n.jpeg', hits: 220, bytes: 2 * 110 * 6e4 }, 'object and render requests of one file add up; days add up');
  assert.deepEqual(top.egress.map(f => f.object), ['video/clip.mp4', 'frameup-links/n.jpeg']);
  assert.equal(top.days, 2);
  assert.equal(est.truncated, false);
  // A row with some 206s among its hits counts only those at the full size.
  world({ logs: [{ path: '/storage/v1/object/public/video/clip.mp4', cache: 'HIT', hits: 10, partial: 3 }], sizes: { 'video/clip.mp4': 5e7 } });
  const mixed = await watch.estimateEgressDay(watch.config(), at('2026-12-08T00:00:00Z'), globalThis.fetch);
  assert.deepEqual(mixed.fullSize, { requests: 3, bytes: 3 * 5e7 });
  // A day that fills the LIMIT is flagged (the least downloaded files are missing).
  const full = Array.from({ length: 5000 }, (_, i) => ({ path: `/storage/v1/object/public/b/f${i}.png`, cache: 'HIT', hits: 1, partial: 0 }));
  world({ logs: full, sizes: {} });
  assert.equal((await watch.estimateEgressDay(watch.config(), at('2026-12-08T00:00:00Z'), globalThis.fetch)).truncated, true);
  const note = U.cardMarkup({ ok: true, configured: true, setup: { table: true, logsTruncated: 2 }, summary: U.summarize([], { now: DEC9 }) });
  assert.match(note, /Egress may read low:<\/strong> on 2 days of the last read/);
  assert.doesNotMatch(U.cardMarkup({ ok: true, configured: true, setup: { table: true }, summary: U.summarize([], { now: DEC9 }) }), /may read low/);
});

// The daily cron on 9 Dec (logs read up to 8 Dec) with stored rows for 3-7 Dec.
const DEC9_CRON = at('2026-12-09T06:30:00Z');
function storedThroughDec7() {
  const cached = logsSeries('cached_egress', [0.35, 2.5, 0.3, 0.35, 0.35]);
  const plain = logsSeries('egress', [0.004, 0.004, 0.003, 0.004, 0.004]);
  return cached.concat(plain);
}
const sendLogs = hits => [
  { path: '/storage/v1/object/public/frameup-links/2026/12/es-newsletter-a.jpeg', cache: 'HIT', status: '200', hits },
  { path: '/storage/v1/object/public/frameup-links/2026/12/es-newsletter-a.jpeg', cache: 'MISS', status: '200', hits: 40 },
  { path: '/storage/v1/object/public/frameup-links/gen-assets/cutouts/p.png', cache: 'HIT', status: '200', hits: 20 },
];
const sendSizes = { 'frameup-links/2026/12/es-newsletter-a.jpeg': 6e4, 'frameup-links/gen-assets/cutouts/p.png': 1e6 };

await test('cron: a normal newsletter send (1.5 GB) is On track, no Slack alert', async () => {
  env({ SUPABASE_MGMT_TOKEN: TOKEN, SLACK_AI_ALERTS_WEBHOOK_URL: 'https://hooks.slack.test/abc' });
  const w = world({ stored: storedThroughDec7(), logs: sendLogs(25000), sizes: sendSizes });
  const result = await watch.getUsage({ mode: 'cron', now: DEC9_CRON });
  const logCalls = w.calls.filter(c => c.url.includes('/analytics/endpoints/logs?'));
  assert.equal(logCalls.length, 1, 'only 8 Dec is new');
  assert.match(new URL(logCalls[0].url).searchParams.get('iso_timestamp_start'), /^2026-12-08T00:00:00Z$/);
  const cachedRow = w.writes.find(r => r.metric === 'cached_egress' && r.source === 'logs');
  assert.equal(cachedRow.covered_days, 6);
  assert.deepEqual(result.summary.spikes, []);
  assert.equal(result.summary.worst, 'good');
  assert.match(U.bannerMarkup(result.summary), /On track/);
  const alerts = await watch.sendAlerts({ summary: result.summary, cycle: result.cycle, now: DEC9_CRON, cfg: result.cfg });
  assert.deepEqual(alerts.sent, []);
  assert.equal(w.slack.length, 0);
});

await test('cron: a real jump names the files behind it in the banner and on Slack', async () => {
  env({ SUPABASE_MGMT_TOKEN: TOKEN, SLACK_AI_ALERTS_WEBHOOK_URL: 'https://hooks.slack.test/abc' });
  const w = world({ stored: storedThroughDec7(), logs: sendLogs(200000), sizes: sendSizes });
  const result = await watch.getUsage({ mode: 'cron', now: DEC9_CRON });
  assert.deepEqual(result.summary.spikes.map(s => s.key), ['cached_egress']);
  const spike = result.summary.spikes[0];
  assert.equal(spike.top[0].object, 'frameup-links/2026/12/es-newsletter-a.jpeg');
  assert.equal(spike.top[0].hits, 200000);
  assert.equal(spike.top[1].object, 'frameup-links/gen-assets/cutouts/p.png');
  assert.match(U.bannerMarkup(result.summary), /mostly frameup-links\/2026\/12\/es-newsletter-a\.jpeg \(200,000 downloads, 12\.0 GB\)/);
  await watch.sendAlerts({ summary: result.summary, cycle: result.cycle, now: DEC9_CRON, cfg: result.cfg });
  assert.equal(w.slack.length, 1);
  assert.match(w.slack[0].text, /Cached egress grew 12\.0 GB in a day \(usually \d+ MB\), mostly frameup-links\/2026\/12\/es-newsletter-a\.jpeg \(200,000 downloads, 12\.0 GB\)/);
  assert.equal(spike.topDays, undefined, 'the cron read one day');
  // A later view reads the stored rows: the files aren't stored (no column), so none are named.
  const later = U.summarize(storedThroughDec7().concat(w.writes), { now: DEC9_CRON + 3600e3 });
  assert.equal(later.spikes.length, 1);
  assert.equal(later.spikes[0].top, undefined);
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
  const sql = read('supabase/migrations/20261130190000_frameup_supabase_usage.sql');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /for select\s+to authenticated\s+using \(public\.is_es_designer_admin\(\)\)/);
  assert.doesNotMatch(sql, /for (insert|update|delete|all)/i, 'no write policy');
  assert.match(sql, /revoke insert, update, delete on table public\.frameup_supabase_usage from authenticated/);
  assert.match(sql, /grant execute on function public\.frameup_supabase_usage_stats\(timestamptz\) to service_role/);
  assert.match(sql, /grant execute on function public\.frameup_storage_object_sizes\(jsonb\) to service_role/);
  assert.match(sql, /revoke all on function public\.frameup_storage_object_sizes\(jsonb\) from public, anon, authenticated/);
});

console.log(`\n${passed} Supabase usage tests passed`);
