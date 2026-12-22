// Usage history readers after the 8-day purge (USAGE-ROLLUP lane, 2026-12-01).
// The same synthetic usage events are counted twice:
//   a. raw-only (today: every row still in frameup_usage_events), and
//   b. after a simulated purge: rows before the cutoff day moved into
//      frameup_usage_daily rows with the same grouping as
//      supabase/migrations/20261201100000_frameup_usage_retention.sql.
// Totals, charts, by-type, tool x type, top people, filters, export counts,
// newsletter counts and the brief-design learning stats must be identical.
// Also: a missing rollup table falls back to raw rows with no error, the
// cutoff day is never counted twice, the views read the rollup and say when
// a list is cut by the window, and cache keys are bumped.
// Offline: Supabase is a stub. The parity checks run in several time zones
// (UTC, IST, US Pacific, UTC+14, UTC-11): the 30 / 90 d ranges start at a
// UTC midnight once they reach the rollup, so a local-time viewer gets the
// same numbers before and after the purge. Everything else runs in UTC.
process.env.TZ = 'UTC';
const ZONES = ['UTC', 'Asia/Kolkata', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ROOT = path.resolve('.');
const U = require(path.join(ROOT, 'frameup-usage.js'));
const S = require(path.join(ROOT, 'frameup-newsletter-stats.js'));
const CORE = require(path.join(ROOT, 'frameup-brief-core.js'));
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`ok   ${name}`); } catch (error) { console.error(`FAIL ${name}`); throw error; }
}

// ── Synthetic events ────────────────────────────────────────────────────────
const DAY = 86400000;
const NOW = Date.parse('2026-12-01T15:30:00Z');
const CUTOFF = U.rollupCutoffDay(NOW); // 2026-11-23
let seed = 7;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = list => list[Math.floor(rand() * list.length)];

const PEOPLE = ['ana@essentiallysports.com', 'Ben.Lee@EssentiallySports.com', 'cleo@essentiallysports.com', 'dev@essentiallysports.com', 'eli@essentiallysports.com'];
const KINDS = [
  { tool: 'social', category: 'export', action: 'png', meta: () => ({ out: true, dest: 'download', template: pick(['cover', 'quote', 'asap-template-1']), size: '1080x1350' }) },
  { tool: 'social', category: 'export', action: 'zip', meta: () => ({ out: true, dest: 'download', count: pick([2, 4, 6]) }) },
  { tool: 'video-ads', category: 'export', action: 'mp4', meta: () => ({ out: true, dest: 'download', sec: 15 }) },
  { tool: 'image-pool', category: 'download', action: 'photo', meta: () => ({}) },
  { tool: 'reels', category: 'download', action: 'srt', meta: () => ({ format: 'SRT' }) },
  { tool: 'generate', category: 'copy', action: 'headline', meta: () => ({}) },
  { tool: 'generate', category: 'copy', action: 'image', meta: () => ({ out: true, dest: 'clipboard', format: 'PNG' }) },
  { tool: 'merch', category: 'share', action: 'product', meta: () => ({ out: true, dest: 'publish' }) },
  { tool: 'trends', category: 'open', action: 'trend-post', meta: () => ({}) },
  { tool: 'generate', category: 'generate', action: 'brief-design', meta: () => ({ template: pick(['cover', 'quote', 'asap-template-1']), ws: pick(['instagram', 'newsletter', '']) }) },
  { tool: 'generate', category: 'generate', action: 'brief-export', meta: () => ({ template: pick(['cover', 'quote']), ws: 'instagram', kept: rand() < 0.5 }) },
  { tool: 'newsletter', category: 'copy', action: 'widget-html', meta: () => ({ out: true, dest: 'clipboard', asset: pick(['ticker', 'trivia', 'list2']), brand: pick(['essentially-golf', 'Steelers-Huddle', '']), template: 'Financial Ticker' }) },
  { tool: 'newsletter', category: 'share', action: 'image-link', meta: () => ({ out: true, dest: 'link', asset: pick(['feature-image', 'section-header', '']), brand: pick(['the-huddle', '']), format: 'JPG', size: '1200x630' }) },
  { tool: 'newsletter', category: 'export', action: 'jpg', meta: () => ({ out: true, dest: 'download' }) },
];

const EVENTS = [];
for (let d = 95; d >= 0; d -= 1) {
  const dayStart = Date.UTC(2026, 11, 1) - d * DAY;
  const perDay = 3 + Math.floor(rand() * 9);
  for (let i = 0; i < perDay; i += 1) {
    const kind = pick(KINDS);
    // Spread over the day, never in the future, plus rows right at both edges of the cutoff day.
    const at = Math.min(NOW - 60000, dayStart + Math.floor(rand() * DAY));
    EVENTS.push({ id: `e${EVENTS.length}`, created_at: new Date(at).toISOString(), user_email: pick(PEOPLE), category: kind.category, tool: kind.tool, action: kind.action, label: `${kind.tool} item ${EVENTS.length}`, meta: kind.meta() });
  }
}
// Rows at the hours where a local day and its UTC day differ, on the days a
// 30 or 90 d range starts in any of ZONES (the boundary day must not move).
for (const back of [31, 30, 29, 28, 91, 90, 89, 88]) {
  for (const minute of [30, 4 * 60 + 59, 5 * 60 + 31, 11 * 60, 13 * 60, 18 * 60 + 29, 20 * 60, 23 * 60 + 30]) {
    const kind = KINDS[(back + minute) % KINDS.length];
    const at = Date.UTC(2026, 11, 1) - back * DAY + minute * 60000;
    EVENTS.push({ id: `b${back}-${minute}`, created_at: new Date(at).toISOString(), user_email: PEOPLE[(back + minute) % PEOPLE.length], category: kind.category, tool: kind.tool, action: kind.action, label: `boundary ${back} ${minute}`, meta: kind.meta() });
  }
}
const cutoffMs = Date.parse(`${CUTOFF}T00:00:00Z`);
EVENTS.push({ id: 'edge-before', created_at: new Date(cutoffMs - 1).toISOString(), user_email: PEOPLE[0], category: 'export', tool: 'social', action: 'png', label: 'edge before', meta: { out: true, dest: 'download' } });
EVENTS.push({ id: 'edge-at', created_at: new Date(cutoffMs).toISOString(), user_email: PEOPLE[0], category: 'export', tool: 'social', action: 'png', label: 'edge at', meta: { out: true, dest: 'download' } });
// The very first event, at 00:30 UTC on its day.
EVENTS.push({ id: 'first', created_at: new Date(Date.UTC(2026, 11, 1) - 95 * DAY + 30 * 60000).toISOString(), user_email: PEOPLE[2], category: 'copy', tool: 'generate', action: 'headline', label: 'first', meta: {} });
EVENTS.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

// The purge, exactly as the SQL groups (frameup_purge_usage_events).
const left = (value, n) => String(value == null ? '' : value).slice(0, n);
function purge(events, cutoffDay) {
  const cut = Date.parse(`${cutoffDay}T00:00:00Z`);
  const raw = events.filter(row => Date.parse(row.created_at) >= cut);
  const groups = new Map();
  events.filter(row => Date.parse(row.created_at) < cut).forEach(row => {
    const meta = row.meta || {};
    const str = key => (meta[key] == null ? '' : String(meta[key]));
    const count = str('count');
    const key = {
      day: new Date(Date.parse(row.created_at)).toISOString().slice(0, 10),
      tool: row.tool,
      category: row.category,
      action: row.action == null ? '' : row.action,
      user_email: String(row.user_email).toLowerCase(),
      exported: str('out') === 'true',
      dest: left(str('dest').toLowerCase(), 40),
      format: left(str('format').toLowerCase(), 20),
      template: left(str('template'), 60),
      asset: left(str('asset'), 60),
      brand: left(str('brand').toLowerCase(), 60),
      ws: left(str('ws'), 30),
    };
    const files = /^[0-9]{1,6}(\.[0-9]+)?$/.test(count) ? Math.min(Math.max(1, Math.round(Number(count))), 1000) : 1;
    const id = JSON.stringify(key);
    const entry = groups.get(id) || { ...key, n: 0, files: 0, kept: 0 };
    entry.n += 1;
    entry.files += files;
    entry.kept += str('kept') === 'true' ? 1 : 0;
    groups.set(id, entry);
  });
  return { raw, daily: [...groups.values()] };
}
const { raw: RAW, daily: DAILY } = purge(EVENTS, CUTOFF);
const firstAt = EVENTS[EVENTS.length - 1].created_at;
const firstRawAt = RAW[RAW.length - 1].created_at;
const firstDailyDay = DAILY.map(row => row.day).sort()[0];

// Legacy export rows (es_designer_tasks) from before tracking began.
const TASKS = [
  { id: 't-old', title: 'Old cover', creator_email: 'ana@essentiallysports.com', workspace: 'Social Media', workspace_variant: 'cover', created_at: new Date(Date.parse(firstAt) - 3 * DAY).toISOString() },
  { id: 't-dup', title: 'Tracked', creator_email: 'ana@essentiallysports.com', workspace: 'Social Media', workspace_variant: 'cover', created_at: new Date(Date.parse(firstAt) + 2 * DAY).toISOString() },
];

const before = { events: EVENTS, tasks: TASKS, impactEvents: [], firstEventAt: firstAt, now: NOW };
const after = { events: RAW, daily: DAILY, tasks: TASKS, impactEvents: [], firstEventAt: firstRawAt, firstDailyDay, cutoffDay: CUTOFF, now: NOW };

const summaryShape = s => ({
  total: s.total,
  people: s.people,
  byCategory: s.byCategory,
  byTool: s.byTool,
  topPeople: s.topPeople.map(p => ({ email: p.email, name: p.name, count: p.count, tools: p.tools, categories: p.categories, topTool: p.topTool })).sort((a, b) => b.count - a.count || a.email.localeCompare(b.email)),
  series: s.series,
});

await test('the purge simulation really moved rows (and both edge rows sit on their own side)', () => {
  assert.ok(DAILY.length > 50 && RAW.length > 20, `${DAILY.length} rollup rows, ${RAW.length} raw rows`);
  assert.equal(DAILY.reduce((n, row) => n + row.n, 0) + RAW.length, EVENTS.length, 'every row is in exactly one table');
  assert.ok(RAW.some(row => row.id === 'edge-at') && !RAW.some(row => row.id === 'edge-before'));
  assert.equal(CUTOFF, '2026-11-23');
  assert.ok(DAILY.every(row => row.day < CUTOFF));
});

await test('cutoff day: UTC midnight today - 8 days, same in every reader', () => {
  assert.equal(U.rollupCutoffDay(Date.parse('2026-12-01T00:00:00Z')), '2026-11-23');
  assert.equal(U.rollupCutoffDay(Date.parse('2026-12-01T23:59:59Z')), '2026-11-23');
  assert.equal(U.rollupCutoffDay(Date.parse('2026-12-02T00:00:00Z')), '2026-11-24');
  assert.equal(S.rollupCutoffDay(NOW), U.rollupCutoffDay(NOW));
  assert.equal(U.KEEP_DAYS, 8);
  assert.match(read('supabase/migrations/20261201100000_frameup_usage_retention.sql'), /greatest\(coalesce\(p_keep, interval '8 days'\), interval '8 days'\)/, 'the SQL cutoff is still 8 days');
  const impact = read('frameup-impact-view.js');
  assert.match(impact, /- 8 \* DAY\)\.toISOString\(\)\.slice\(0, 10\)/);
  const brief = read('netlify/functions/brief-design.js');
  assert.match(brief, /const USAGE_KEEP_DAYS = 8;/);
});

for (const zone of ZONES) {
process.env.TZ = zone;
await test(`[${zone}] Usage tab: totals, daily chart by type, by type, tool x type, top people: same for 7 / 30 / 90 d`, () => {
  const a = U.combine(before);
  const b = U.combine(after);
  for (const days of [7, 30, 90]) {
    const range = U.rangeFor(days, NOW);
    const ra = U.applyFilters(a.rows, { from: range.from, to: range.to });
    const rb = U.applyFilters(b.rows, { from: range.from, to: range.to });
    const sa = U.summarize(ra, { from: range.from, to: range.to });
    const sb = U.summarize(rb, { from: range.from, to: range.to });
    assert.deepEqual(summaryShape(sb), summaryShape(sa), `${days} d`);
    assert.deepEqual(U.filterOptions(rb), U.filterOptions(ra), `${days} d filter menus`);
    if (days > 8) assert.ok(sb.rolled > 0, `${days} d uses the rollup`);
  }
});

await test(`[${zone}] Usage tab: filters (tool / type / person) give the same numbers`, () => {
  const a = U.combine(before);
  const b = U.combine(after);
  const range = U.rangeFor(90, NOW);
  const filters = [
    { tool: 'social' }, { tool: 'newsletter' }, { category: 'copy' }, { category: 'export' }, { category: 'generate' },
    { person: 'ben.lee@essentiallysports.com' }, { tool: 'generate', category: 'copy', person: 'ana@essentiallysports.com' },
  ];
  filters.forEach(f => {
    const sa = U.summarize(U.applyFilters(a.rows, { ...f, from: range.from, to: range.to }), { from: range.from, to: range.to });
    const sb = U.summarize(U.applyFilters(b.rows, { ...f, from: range.from, to: range.to }), { from: range.from, to: range.to });
    assert.deepEqual(summaryShape(sb), summaryShape(sa), JSON.stringify(f));
  });
});

await test(`[${zone}] Usage tab: the recent feed lists raw rows only`, () => {
  const b = U.combine(after);
  const range = U.rangeFor(90, NOW);
  const s = U.summarize(U.applyFilters(b.rows, { from: range.from, to: range.to }), { from: range.from, to: range.to, recent: 5000 });
  assert.ok(s.recent.every(row => !row.rollup));
  assert.equal(s.listable, s.recent.length);
  assert.equal(s.listable + s.rolled, s.total);
});

await test(`[${zone}] "counted from": the oldest of raw rows and rollup days; legacy rows not double counted`, () => {
  const a = U.combine(before);
  const b = U.combine(after);
  assert.equal(new Date(a.trackingSince).toISOString().slice(0, 10), firstDailyDay);
  assert.equal(new Date(b.trackingSince).toISOString().slice(0, 10), firstDailyDay, 'not the oldest raw row');
  assert.equal(U.dayKey(b.trackingLabelAt), firstDailyDay, 'the label shows the rollup day itself (its local date)');
  assert.equal(a.legacyCount, 1);
  assert.equal(b.legacyCount, 1, 'the old task counts once; the tracked one never');
  // Raw-only (no rollup yet): exactly as before.
  const c = U.combine({ events: EVENTS, tasks: TASKS, firstEventAt: firstAt, now: NOW });
  assert.equal(c.trackingSince, Date.parse(firstAt));
  // Views pass the oldest rollup day and use trackingLabelAt.
  ['frameup-usage-view.js', 'frameup-exports-view.js'].forEach(file => {
    const src = read(file);
    assert.match(src, /from\('frameup_usage_daily'\)\.select\('day'\)\.lt\('day', out\.cutoffDay\)\.order\('day', \{ ascending: true \}\)\.limit\(1\)/, `${file} reads the oldest rollup day`);
    assert.match(src, /firstDailyDay: firstDaily \|\| null/, file);
    assert.match(src, /dateLabel\(m\.combined\.trackingLabelAt \|\| m\.combined\.trackingSince\)/, file);
  });
});

await test(`[${zone}] Exports view: exported / dest / format / files and the export summary are the same`, () => {
  const a = U.combine(before);
  const b = U.combine(after);
  for (const days of [7, 30, 90]) {
    const range = U.rangeFor(days, NOW);
    const shape = s => ({ total: s.total, files: s.files, people: s.people, dests: s.dests, series: s.series, byTool: s.byTool.map(t => ({ key: t.key, count: t.count, files: t.files, formats: t.formats, dests: t.dests, people: t.people, formatList: t.formatList })) });
    const xa = U.exportSummary(U.applyFilters(a.rows, { from: range.from, to: range.to }).filter(U.isExport), { from: range.from, to: range.to });
    const xb = U.exportSummary(U.applyFilters(b.rows, { from: range.from, to: range.to }).filter(U.isExport), { from: range.from, to: range.to });
    assert.deepEqual(shape(xb), shape(xa), `${days} d`);
    assert.ok(xb.recent.every(row => !row.rollup), 'the list holds raw rows only');
    // Destination filter, as the view applies it.
    for (const dest of Object.keys(U.DEST_LABELS)) {
      const fa = U.exportSummary(U.applyFilters(a.rows, { from: range.from, to: range.to }).filter(U.isExport).filter(row => U.destOf(row) === dest), { from: range.from, to: range.to });
      const fb = U.exportSummary(U.applyFilters(b.rows, { from: range.from, to: range.to }).filter(U.isExport).filter(row => U.destOf(row) === dest), { from: range.from, to: range.to });
      assert.equal(fb.total, fa.total, `${days} d ${dest}`);
      assert.equal(fb.files, fa.files, `${days} d ${dest} files`);
    }
  }
});

await test(`[${zone}] Newsletter tab: 90-day counts by asset, brand, person, kind and the chart are the same`, () => {
  const a = S.combine({ events: EVENTS, now: NOW });
  const b = S.combine({ events: RAW, daily: DAILY, cutoffDay: CUTOFF, now: NOW });
  const shape = s => ({
    thisWeek: s.thisWeek, last7: s.last7, last30: s.last30, last90: s.last90, total: s.total, people: s.people, brandMissing: s.brandMissing,
    byAsset: s.byAsset.map(e => [e.key, e.label, e.count]), byPerson: s.byPerson.map(e => [e.key, e.count]).sort(),
    byBrand: s.byBrand.map(e => [e.key, e.label, e.count]).sort(), byKind: s.byKind.map(e => [e.key, e.count]), series: s.series,
  });
  for (const days of [7, 30, 90]) {
    assert.deepEqual(shape(S.summarize(b, { days, now: NOW })), shape(S.summarize(a, { days, now: NOW })), `${days} d`);
  }
  for (const filter of [{ asset: 'ticker' }, { brand: 'essentially-golf' }, { brand: '__none' }, { person: 'cleo@essentiallysports.com' }]) {
    assert.deepEqual(shape(S.summarize(S.applyFilters(b, filter), { days: 90, now: NOW })), shape(S.summarize(S.applyFilters(a, filter), { days: 90, now: NOW })), JSON.stringify(filter));
  }
  assert.ok(S.summarize(b, { days: 90, now: NOW }).rolled > 0);
});

}
process.env.TZ = 'UTC';

await test('range start over rollup days: UTC midnight of the first date, so one event an hour in is counted before and after', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');
  const cut = U.rollupCutoffDay(now);
  for (const zone of ZONES) {
    process.env.TZ = zone;
    for (const days of [30, 90]) {
      const range = U.rangeFor(days, now);
      const nr = S.rangeFor(days, now);
      assert.equal(range.from % DAY, 0, `${zone} ${days} d starts at a UTC midnight`);
      assert.equal(nr.from, range.from, `${zone} ${days} d newsletter range = usage range`);
      for (const offset of [1, -1]) {
        const at = range.from + offset * 3600000;
        const ev = { id: 'x', created_at: new Date(at).toISOString(), user_email: 'a@x.com', category: 'download', tool: 'newsletter', action: 'jpg', meta: {} };
        const nl = { ...ev, category: 'copy', action: 'widget-html', meta: { asset: 'ticker' } };
        const { raw, daily } = purge([ev, nl], cut);
        assert.equal(raw.length, 0);
        const count = rows => U.summarize(U.applyFilters(rows, range), { ...range, cutoffDay: cut }).total;
        assert.equal(count(U.combine({ events: [], daily, cutoffDay: cut, now }).rows), count(U.combine({ events: [ev, nl], now }).rows), `${zone} ${days} d ${offset > 0 ? 'inside' : 'outside'}`);
        const ns = list => S.summarize(list, { days, now, cutoffDay: cut });
        const na = ns(S.combine({ events: [nl], now }));
        const nb = ns(S.combine({ events: [], daily, cutoffDay: cut, now }));
        assert.deepEqual([nb.total, nb.last30, nb.last90], [na.total, na.last30, na.last90], `${zone} ${days} d newsletter`);
        assert.deepEqual(nb.series, na.series, `${zone} ${days} d newsletter chart`);
      }
    }
    // A short range that stays inside the raw days keeps its local-midnight start.
    const week = U.rangeFor(7, now);
    assert.equal(new Date(week.from).getHours(), 0, `${zone} 7 d starts at local midnight`);
  }
  process.env.TZ = 'UTC';
});

await test('Newsletter tab: titles / sizes only for raw rows; what the rollup cannot rebuild', () => {
  const row = S.fromDaily({ day: '2026-11-01', tool: 'newsletter', category: 'share', action: 'image-link', user_email: 'a@x.com', asset: '', brand: 'unknown-brand', format: 'jpg', n: 3 });
  assert.equal(row.title, '');
  assert.equal(row.size, '');
  assert.equal(row.n, 3);
  assert.equal(row.format, 'JPEG');
  assert.equal(row.brandLabel, 'Unknown brand', 'no meta.brandLabel in the rollup: label from the id');
  // An old widget copy whose asset was only in the label counts as Desktop News Layout.
  assert.equal(S.fromDaily({ day: '2026-11-01', tool: 'newsletter', category: 'copy', action: 'widget-html', user_email: 'a@x.com', n: 1 }).asset, 'widgets');
  assert.equal(S.fromDaily({ day: CUTOFF, tool: 'newsletter', category: 'copy', action: 'widget-html', user_email: 'a@x.com', n: 1 }, { cutoffDay: CUTOFF }), null, 'cutoff day: raw only');
  assert.equal(S.fromDaily({ day: '2026-11-01', tool: 'newsletter', category: 'export', action: 'jpg', user_email: 'a@x.com', n: 1 }), null, 'exports come from the task rows, as before');
});

await test('cutoff boundary: a rollup row on or after the cutoff day is never counted on top of raw rows', () => {
  const extra = [...DAILY, { day: CUTOFF, tool: 'social', category: 'export', action: 'png', user_email: 'ana@essentiallysports.com', exported: true, dest: 'download', format: '', template: '', asset: '', brand: '', ws: '', n: 99, files: 99, kept: 0 },
    { day: '2026-11-30', tool: 'social', category: 'export', action: 'png', user_email: 'ana@essentiallysports.com', exported: true, n: 50, files: 50, kept: 0 }];
  const b = U.combine({ ...after, daily: extra });
  const ok = U.combine(after);
  assert.equal(b.rows.length, ok.rows.length);
  assert.equal(b.rolledCount, ok.rolledCount);
  assert.equal(U.fromDaily({ day: CUTOFF, category: 'export', tool: 'social', n: 1 }, { cutoffDay: CUTOFF }), null);
  assert.ok(U.fromDaily({ day: '2026-11-22', category: 'export', tool: 'social', n: 1 }, { cutoffDay: CUTOFF }));
  // The cutoff day's raw rows are all in: the edge-at row is listed once.
  assert.equal(ok.rows.filter(row => row.id === 'edge-at').length, 1);
  // combine computes the cutoff itself when none is given.
  assert.equal(U.combine({ events: RAW, daily: extra, now: NOW }).rows.length, U.combine({ events: RAW, daily: DAILY, now: NOW }).rows.length);
});

await test('missing rollup table: daily = [] gives raw-only results exactly as today', () => {
  const a = U.combine({ events: EVENTS, tasks: TASKS, firstEventAt: firstAt, now: NOW });
  const b = U.combine({ events: EVENTS, daily: [], tasks: TASKS, firstEventAt: firstAt, firstDailyDay: null, now: NOW });
  const range = U.rangeFor(90, NOW);
  assert.deepEqual(U.summarize(b.rows, { from: range.from, to: range.to }), U.summarize(a.rows, { from: range.from, to: range.to }));
  assert.deepEqual(S.combine({ events: EVENTS, daily: [], now: NOW }), S.combine({ events: EVENTS, now: NOW }));
});

await test('brief-design learning loop: template / ws / kept stats are the same after the purge', async () => {
  for (const name of ['AI_DISABLE', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'SLACK_AI_ALERTS_WEBHOOK_URL']) delete process.env[name];
  const quiet = { warn: console.warn, error: console.error };
  console.warn = () => {}; console.error = () => {};
  let Brief;
  try { Brief = require(path.join(ROOT, 'netlify/functions/brief-design.js')); } finally { Object.assign(console, quiet); }
  const T = Brief._test;
  const learning = rows => rows.filter(row => row.category === 'generate' && ['brief-design', 'brief-export'].includes(row.action));
  const expected = CORE.statsFromRows(learning(EVENTS));
  const dailyLearning = DAILY.filter(row => row.category === 'generate' && ['brief-design', 'brief-export'].includes(row.action));
  const got = CORE.statsFromRows([...learning(RAW), ...T.rowsFromDaily(dailyLearning, CUTOFF)]);
  assert.deepEqual(got, expected);
  assert.ok(Object.keys(expected.instagram || {}).length >= 2, 'the fixture has learning rows');
  assert.deepEqual(T.rowsFromDaily([{ day: CUTOFF, action: 'brief-design', template: 'cover', n: 4 }], CUTOFF), [], 'cutoff day: raw only');
  // teamStats: raw + rollup, and a missing rollup table falls back to raw only (full cache time).
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test';
  const realRows = T.deps.usageRows;
  const realDaily = T.deps.usageDaily;
  const realNow = T.clock.now;
  try {
    T.clock.now = () => NOW;
    let asked = null;
    let askedSince = null;
    T.deps.usageRows = async since => { askedSince = since; return learning(RAW).map(row => ({ action: row.action, meta: row.meta })); };
    T.deps.usageDaily = async (sinceDay, cutoffDay) => { asked = { sinceDay, cutoffDay }; return dailyLearning; };
    T.STATS.at = 0; T.STATS.ttl = 0;
    assert.deepEqual(await T.teamStats(), expected);
    assert.equal(asked.cutoffDay, CUTOFF);
    assert.equal(asked.sinceDay, new Date(NOW - 90 * DAY).toISOString().slice(0, 10));
    assert.equal(askedSince, `${asked.sinceDay}T00:00:00.000Z`, 'raw rows from the same UTC midnight as the rollup days');
    T.deps.usageDaily = async () => { const error = new Error('Request tracking is not switched on yet.'); error.code = 'not_installed'; throw error; };
    T.STATS.at = 0; T.STATS.ttl = 0;
    assert.deepEqual(await T.teamStats(), CORE.statsFromRows(learning(RAW)));
    assert.equal(T.STATS.ttl, 6 * 60 * 60 * 1000, 'missing table: raw only, normal cache time');
    T.deps.usageDaily = async () => { throw new Error('timeout'); };
    T.STATS.at = 0; T.STATS.ttl = 0;
    assert.deepEqual(await T.teamStats(), CORE.statsFromRows(learning(RAW)));
    assert.equal(T.STATS.ttl, 10 * 60 * 1000, 'other failure: retried soon');
  } finally {
    T.deps.usageRows = realRows; T.deps.usageDaily = realDaily; T.clock.now = realNow;
    T.STATS.at = 0; T.STATS.ttl = 0;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  }
  assert.match(read('netlify/functions/brief-design.js'), /frameup_usage_daily\?select=day,action,template,ws,n,kept&category=eq\.generate&action=in\.\(brief-design,brief-export\)&day=gte\./, 'cheap rollup read');
});

// ── The views, run against a stub Supabase client ───────────────────────────
function stubClient(tables, log) {
  return {
    from(table) {
      const q = { table, filters: [], orders: [], lim: null, rng: null, cols: '' };
      const api = {
        select(cols) { q.cols = cols; return api; },
        gte(col, v) { q.filters.push(row => String(row[col]) >= String(v)); return api; },
        lt(col, v) { q.filters.push(row => String(row[col]) < String(v)); return api; },
        eq(col, v) { q.filters.push(row => row[col] === v); return api; },
        in(col, list) { q.filters.push(row => list.includes(row[col])); return api; },
        order(col, opts = {}) { q.orders.push([col, opts.ascending !== false]); return api; },
        limit(n) { q.lim = n; return api; },
        range(a, b) { q.rng = [a, b]; return api; },
        then(resolve, reject) {
          log.push(q);
          const source = tables[table];
          if (source && source.error) return Promise.resolve({ data: null, error: source.error }).then(resolve, reject);
          let rows = (source || []).filter(row => q.filters.every(f => f(row)));
          if (q.orders.length) {
            const [col, asc] = q.orders[0];
            rows = rows.slice().sort((x, y) => (String(x[col]) < String(y[col]) ? -1 : String(x[col]) > String(y[col]) ? 1 : 0) * (asc ? 1 : -1));
          }
          if (q.lim != null) rows = rows.slice(0, q.lim);
          if (q.rng) rows = rows.slice(q.rng[0], q.rng[1] + 1);
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return api;
    },
  };
}

function runView(files, { tables, sectionId, extraWindow = {} }) {
  const warnings = [];
  const log = [];
  const section = { id: sectionId, hidden: false, innerHTML: '', addEventListener() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [] };
  const client = stubClient(tables, log);
  const window = {
    ESAuth: { ensureSupabaseReady: async () => true, getSupabaseClient: () => client },
    addEventListener() {},
    ...extraWindow,
  };
  const context = {
    window,
    document: { readyState: 'complete', activeElement: null, getElementById: id => (id === sectionId ? section : null), addEventListener() {} },
    MutationObserver: class { observe() {} },
    IntersectionObserver: undefined,
    CSS: { escape: v => v },
    console: { log() {}, warn: (...args) => warnings.push(args.join(' ')), error: (...args) => warnings.push(args.join(' ')) },
    setTimeout, clearTimeout, Date, Intl, Promise, URL, Math, JSON, Number, String, Array, Object, Set, Map, RegExp,
  };
  context.window.FrameUpUsage = U;
  context.window.FrameUpNewsletterStats = S;
  vm.createContext(context);
  files.forEach(file => vm.runInContext(read(file), context, { filename: file }));
  return { section, warnings, log, window };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

// Dates relative to the real clock (the views use Date.now()).
const REAL_NOW = Date.now();
const SHIFT = REAL_NOW - NOW;
const shiftIso = iso => new Date(Date.parse(iso) + SHIFT).toISOString();
const realCutoff = U.rollupCutoffDay(REAL_NOW);
const viewEvents = EVENTS.map(row => ({ ...row, created_at: shiftIso(row.created_at) }));
const viewPurged = purge(viewEvents, realCutoff);

await test('Usage view: reads the rollup (cheap columns, days before the cutoff), same totals, window note', async () => {
  const rawOnly = runView(['frameup-usage-view.js'], { sectionId: 'usage-view', tables: { frameup_usage_events: viewEvents, frameup_usage_daily: { error: { code: 'PGRST205', message: "Could not find the table 'public.frameup_usage_daily' in the schema cache" } }, es_designer_tasks: [], frameup_events: [], es_designer_profiles: [] } });
  await settle();
  const purged = runView(['frameup-usage-view.js'], { sectionId: 'usage-view', tables: { frameup_usage_events: viewPurged.raw, frameup_usage_daily: viewPurged.daily, es_designer_tasks: [], frameup_events: [], es_designer_profiles: [] } });
  await settle();
  assert.deepEqual(rawOnly.warnings, [], 'missing rollup table: no warning');
  assert.deepEqual(purged.warnings, []);
  const kpis = html => [...html.matchAll(/<p class="dov-kpi-value">([^<]*)<\/p>/g)].map(m => m[1]);
  assert.deepEqual(kpis(purged.section.innerHTML), kpis(rawOnly.section.innerHTML), 'same KPI tiles (30 d)');
  assert.ok(!/Couldn’t load usage/.test(rawOnly.section.innerHTML));
  const dailyRead = purged.log.find(q => q.table === 'frameup_usage_daily' && q.rng);
  assert.equal(dailyRead.cols, 'day,tool,category,action,user_email,exported,dest,format,n,files');
  assert.equal(dailyRead.orders.length, 12, 'ordered by the whole primary key (stable paging)');
  // The 30-day feed has fewer than 40 raw items here only if the window cut it; check the note logic directly.
  const m = U.summarize(U.applyFilters(U.combine({ events: viewPurged.raw.slice(0, 5), daily: viewPurged.daily, now: REAL_NOW }).rows, U.rangeFor(30)), { ...U.rangeFor(30), recent: 40 });
  assert.ok(m.rolled > 0 && m.recent.length === m.listable && m.listable < 40);
  assert.match(read('frameup-usage-view.js'), /m\.summary\.rolled && m\.summary\.recent\.length >= m\.summary\.listable && m\.summary\.recent\.length < FEED_LENGTH/);
  assert.equal(U.WINDOW_NOTE, 'Items from the last 8 days. Older days show as daily totals.');
});

await test('Exports view: same KPI tiles, "Show more" counts listed items, note once the list is cut by the window', async () => {
  const base = { es_designer_tasks: [], frameup_events: [], es_designer_profiles: [] };
  const rawOnly = runView(['frameup-exports-view.js'], { sectionId: 'exports-view', tables: { ...base, frameup_usage_events: viewEvents, frameup_usage_daily: { error: { code: '42P01', message: 'relation "public.frameup_usage_daily" does not exist' } } } });
  await settle();
  const purged = runView(['frameup-exports-view.js'], { sectionId: 'exports-view', tables: { ...base, frameup_usage_events: viewPurged.raw, frameup_usage_daily: viewPurged.daily } });
  await settle();
  assert.deepEqual(rawOnly.warnings, []);
  assert.deepEqual(purged.warnings, []);
  const kpis = html => [...html.matchAll(/<p class="dov-kpi-(?:value|meta)">([^<]*)<\/p>/g)].map(m => m[1]);
  assert.deepEqual(kpis(purged.section.innerHTML), kpis(rawOnly.section.innerHTML), 'same KPI tiles and meta (30 d)');
  const toolRows = html => [...html.matchAll(/<td class="is-num"><strong>([^<]*)<\/strong><\/td>\s*<td class="is-num">([^<]*)<\/td>\s*<td class="is-num">([^<]*)<\/td>/g)].map(m => m.slice(1).join('|'));
  assert.deepEqual(toolRows(purged.section.innerHTML), toolRows(rawOnly.section.innerHTML), 'same per-tool exports / files / people');
  const dailyRead = purged.log.find(q => q.table === 'frameup_usage_daily' && q.rng);
  assert.equal(dailyRead.cols, 'day,tool,category,action,user_email,exported,dest,format,n,files');
  // A small raw set: the list shows everything it has, then the note.
  const few = runView(['frameup-exports-view.js'], { sectionId: 'exports-view', tables: { ...base, frameup_usage_events: viewPurged.raw.filter(U.isExport).slice(0, 3), frameup_usage_daily: viewPurged.daily } });
  await settle();
  assert.match(few.section.innerHTML, /Items from the last 8 days\. Older days show as daily totals\./);
  assert.ok(!/data-xv-more/.test(few.section.innerHTML), 'no "Show more" for rollup days');
  assert.ok(!/Items from the last 8 days/.test(rawOnly.section.innerHTML), 'no note without rollup rows');
});

await test('Newsletter view: reads newsletter copy / share rollup rows, same totals, raw-only list', async () => {
  const nlRaw = viewEvents.filter(row => row.tool === 'newsletter' && ['copy', 'share'].includes(row.category));
  const nlPurged = purge(nlRaw, realCutoff);
  const dashData = rows => ({
    ESDashboardData: {
      getDashboardState: () => ({ tasks: [], people: [], cloudSyncStatus: { ok: true } }),
      fetchUsageEvents: async () => ({ rows, ready: true }),
    },
  });
  const tables = daily => ({ frameup_usage_daily: daily });
  const a = runView(['frameup-newsletter-view.js'], { sectionId: 'newsletter-view', tables: tables({ error: { code: 'PGRST205', message: 'Could not find the table in the schema cache' } }), extraWindow: dashData(nlRaw) });
  await settle();
  const b = runView(['frameup-newsletter-view.js'], { sectionId: 'newsletter-view', tables: tables(nlPurged.daily), extraWindow: dashData(nlPurged.raw) });
  await settle();
  assert.deepEqual(a.warnings, []);
  assert.deepEqual(b.warnings, []);
  const kpis = html => [...html.matchAll(/<p class="dov-kpi-value">([^<]*)<\/p>/g)].map(m => m[1]);
  assert.deepEqual(kpis(b.section.innerHTML), kpis(a.section.innerHTML), 'same KPI tiles');
  const recentMeta = html => /Every newsletter export<\/h3><p class="dov-card-meta">([^<]*)</.exec(html)?.[1];
  assert.equal(recentMeta(b.section.innerHTML), recentMeta(a.section.innerHTML), 'same count over the recent list');
  const read1 = b.log.find(q => q.table === 'frameup_usage_daily');
  assert.equal(read1.cols, 'day,tool,category,action,user_email,format,template,asset,brand,n');
});

await test('Impact view: AI cost adds the daily rollup (days before the cutoff); runs stay raw', () => {
  const src = read('frameup-impact-view.js');
  assert.match(src, /from\('frameup_ai_usage_daily'\)\s*\.select\('day,cost_usd'\)\s*\.gte\('day', sinceDay\)\s*\.lt\('day', cutoffDay\)/);
  assert.match(src, /cost: I\.aiCostPerExport\(\{ usage: \[\.\.\.data\.usage, \.\.\.\(data\.aiDaily \|\| \[\]\)\], exports \}, since\)/);
  assert.match(src, /generate: I\.generateRunToExport\(\{ events: data\.events\.map\(e => \(\{ \.\.\.e, at: e\.created_at \}\)\), usage: data\.usage, exports \}, since\)/);
  // Cost is conserved: raw calls vs raw recent + daily totals over a window holding whole days.
  const I = require(path.join(ROOT, 'frameup-impact.js'));
  const calls = Array.from({ length: 60 }, (_, i) => ({ created_at: new Date(Date.parse('2026-11-05T00:00:00Z') + i * 9 * 3600000).toISOString(), cost_usd: 0.25 + (i % 4) * 0.1, feature: 'generate', user_email: 'a@x.com' }));
  const recent = calls.filter(row => row.created_at.slice(0, 10) >= CUTOFF);
  const byDay = new Map();
  calls.filter(row => row.created_at.slice(0, 10) < CUTOFF).forEach(row => byDay.set(row.created_at.slice(0, 10), (byDay.get(row.created_at.slice(0, 10)) || 0) + row.cost_usd));
  const daily = [...byDay].map(([day, cost]) => ({ at: `${day}T12:00:00Z`, cost_usd: cost, rollup: true }));
  const since = Date.parse('2026-11-01T00:00:00Z');
  assert.ok(Math.abs(I.aiCostPerExport({ usage: [...recent, ...daily], exports: [] }, since).spend - I.aiCostPerExport({ usage: calls, exports: [] }, since).spend) < 1e-9);
});

await test('weekly caps and the AI spend card still read raw rows only', () => {
  const dash = read('dashboard.html');
  assert.ok(!/frameup_ai_usage_daily/.test(dash));
  assert.ok(!/frameup_ai_usage_daily|frameup_usage_daily/.test(read('netlify/functions/_ai-gateway.js')));
  assert.ok(!/frameup_ai_usage_daily|frameup_usage_daily/.test(read('netlify/functions/_ai-alerts.js')));
  assert.ok(!/frameup_ai_usage_daily|frameup_usage_daily/.test(read('dashboard-data.js')));
});

await test('cache keys: every changed dashboard script is on 20261201-rollup1', () => {
  const dash = read('dashboard.html');
  // frameup-newsletter-stats.js moved on (Tennis Special Theme label, 2026-12-22).
  const key = file => file === 'frameup-newsletter-stats.js' ? '(?:20261201-rollup1|20261222-tennis2)' : '20261201-rollup1';
  ['frameup-usage.js', 'frameup-usage-view.js', 'frameup-exports-view.js', 'frameup-newsletter-stats.js', 'frameup-newsletter-view.js', 'frameup-impact-view.js'].forEach(file => {
    assert.match(dash, new RegExp(`<script src="${file.replace('.', '\\.')}\\?v=${key(file)}"></script>`), file);
    const pages = fs.readdirSync(ROOT).filter(name => name.endsWith('.html') && read(name).includes(`${file}?v=`));
    pages.forEach(page => assert.match(read(page), new RegExp(`${file.replace('.', '\\.')}\\?v=${key(file)}`), `${page} ${file}`));
  });
});

console.log(`\n${passed} passed`);
