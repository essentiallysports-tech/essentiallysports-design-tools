#!/usr/bin/env node
// Supabase scale guards (SCALE-AUDIT lane, 2026-11-30). Mocked Supabase, no network.
//   1. Dashboard live sync (dashboard-data.js refreshCloudDashboardData delta):
//      after a full read, a sync reads only rows changed since then (tasks by
//      updated_at, activity by created_at, presence by last_seen_at without the
//      avatar column), merges them into what is shown, and gives the same
//      lists a full read would; full read again after 10 min, on a new person,
//      for another account, or after a failed delta.
//   2. Presence heartbeat: the profile row is written only when name /
//      designation / avatar change or every 5 min; the presence row carries the
//      avatar only on the first beat or when it changed; heartbeat is 30 s.
//   3. AI gateway counters (_ai-gateway.js): see test-ai-counter-cache.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);
const Track = requireCjs('../frameup-track.js');

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const dashboardSource = read('dashboard-data.js');
const DOMAIN = 'essentiallysports.com';
const person = name => `${name}@${DOMAIN}`;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; } catch (error) { console.error(`FAIL ${name}`); throw error; }
}

// ── Mock Supabase (tables in memory; records every read and write) ──────────
function createDb(tables) {
  const reads = [];
  const writes = [];
  function builder(table) {
    const q = { table, cols: '*', gte: null, range: null, limit: null, order: null };
    const api = {
      select(cols = '*') { q.cols = cols; return api; },
      gte(col, value) { q.gte = [col, value]; return api; },
      eq(col, value) { (q.eq ||= []).push([col, value]); return api; },
      order(col, opts = {}) { q.order = [col, opts.ascending !== false]; return api; },
      range(from, to) { q.range = [from, to]; return api; },
      limit(n) { q.limit = n; return api; },
      upsert(row, options) { writes.push({ table, row: { ...row }, options }); return Promise.resolve({ error: null }); },
      update(patch) { q.update = patch; return api; },
      single() { return run().then(r => ({ ...r, data: (r.data || [])[0] || null })); },
      then(resolve, reject) { return run().then(resolve, reject); },
    };
    async function run() {
      reads.push({ ...q });
      if (q.update) {
        const row = (tables[table] || []).find(r => q.eq?.every?.(([c, v]) => r[c] === v) ?? true);
        if (row) Object.assign(row, q.update);
      }
      if (db.fail?.(q)) return { data: null, error: { message: 'boom' } };
      let rows = (tables[table] || []).map(row => ({ ...row }));
      if (q.gte) rows = rows.filter(row => String(row[q.gte[0]] || '') >= q.gte[1]);
      if (q.order) rows.sort((a, b) => (q.order[1] ? 1 : -1) * String(a[q.order[0]] || '').localeCompare(String(b[q.order[0]] || '')));
      if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1);
      if (q.limit) rows = rows.slice(0, q.limit);
      if (q.cols !== '*') {
        const keep = q.cols.split(',').map(c => c.trim().split(':')[0]);
        rows = rows.map(row => Object.fromEntries(Object.entries(row).filter(([k]) => keep.includes(k))));
      }
      return { data: rows, error: null };
    }
    return api;
  }
  const db = { reads, writes, fail: null, client: { from: builder, rpc: async () => ({ data: false, error: null }) } };
  return db;
}

function storage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } };
}

function loadDashboard(db, { email = person('lead'), now } = {}) {
  let session = { token: 't', user: { email, name: 'Lead' } };
  const window = {
    location: { pathname: '/dashboard.html', hash: '', href: 'https://x/dashboard.html' },
    localStorage: storage(), sessionStorage: storage(),
    ESAuth: { getSupabaseClient: () => db.client, getSession: async () => session },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    matchMedia: () => ({ matches: false }), navigator: { userAgent: 'node' },
  };
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now()])); }
    static now() { return now(); }
  }
  const context = vm.createContext({
    window, Date: FakeDate,
    document: { readyState: 'complete', visibilityState: 'visible', hidden: false, title: 'Dashboard', documentElement: { classList: { toggle() {} } }, querySelectorAll: () => [], addEventListener() {} },
    CustomEvent: class { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    URL, Math, JSON, Object, Array, String, Boolean, Number, Map, Set, Promise, console,
  });
  vm.runInContext(dashboardSource, context, { filename: 'dashboard-data.js' });
  return { api: window.ESDashboardData, setUser(next, name) { session = { token: `t-${name}`, user: { email: next, name } }; } };
}

const iso = ms => new Date(ms).toISOString();
const T0 = Date.parse('2026-11-30T10:00:00Z');
function seed(clock) {
  const avatar = `data:image/webp;base64,${'A'.repeat(4000)}`;
  return {
    es_designer_profiles: [
      { email: person('ana'), name: 'Ana', designation: 'Designer', access_role: 'Associate', avatar_url: avatar, last_seen_at: iso(clock - 3600e3), updated_at: iso(clock - 3600e3) },
      { email: person('bo'), name: 'Bo', designation: 'Editor', access_role: 'Admin', avatar_url: '', last_seen_at: iso(clock - 86400e3), updated_at: iso(clock - 86400e3) },
    ],
    es_designer_presence: [
      { email: person('ana'), name: 'Ana', designation: 'Designer', avatar_url: avatar, page_path: '/index.html#instagram', workspace: 'Social Media workspace', device: 'desktop', last_seen_at: iso(clock - 20e3), updated_at: iso(clock - 20e3) },
      { email: person('bo'), name: 'Bo', designation: 'Editor', avatar_url: '', page_path: '/gallery.html', workspace: 'Gallery', device: 'desktop', last_seen_at: iso(clock - 86400e3), updated_at: iso(clock - 86400e3) },
    ],
    es_designer_tasks: Array.from({ length: 30 }, (_, i) => ({
      id: `EXP-${i}`, task_type: 'exported_design', title: `Design ${i}`, status: 'Done', workspace: 'Social Media',
      creator_email: person('ana'), created_at: iso(clock - (i + 1) * 3600e3), updated_at: iso(clock - (i + 1) * 3600e3),
    })),
    es_designer_activity: Array.from({ length: 5 }, (_, i) => ({ id: `ACT-${i}`, event_type: 'export', label: `Export ${i}`, created_at: iso(clock - (i + 1) * 60e3) })),
  };
}

// Arrays from the page's vm realm: compare as plain JSON strings.
const project = list => Array.from(list, item => JSON.stringify(item)).sort();
const ids = list => Array.from(list, item => item.id);

// ── 1. Dashboard delta sync ─────────────────────────────────────────────────
await test('delta sync reads only what changed and matches a full read', async () => {
  let clock = T0;
  const tables = seed(clock);
  const db = createDb(tables);
  const { api } = loadDashboard(db, { now: () => clock });
  await api.refreshCloudDashboardData({ fetchPeople: true, presence: false });
  assert.equal(api.getCloudSnapshot().tasks.length, 30);
  assert.ok(db.reads.some(r => r.table === 'es_designer_profiles' && r.cols === '*'), 'first read is full');

  // 30 s later: one task changed, one new task, a new activity row, Ana beat again.
  clock += 30e3;
  tables.es_designer_tasks[3] = { ...tables.es_designer_tasks[3], status: 'Review', updated_at: iso(clock - 5e3) };
  tables.es_designer_tasks.push({ id: 'EXP-new', task_type: 'exported_design', title: 'New one', status: 'Done', workspace: 'Social Media', creator_email: person('bo'), created_at: iso(clock - 2e3), updated_at: iso(clock - 2e3) });
  tables.es_designer_activity.push({ id: 'ACT-new', event_type: 'export', label: 'Export new', created_at: iso(clock - 1e3) });
  tables.es_designer_presence[0] = { ...tables.es_designer_presence[0], page_path: '/generate.html', workspace: 'Generate', last_seen_at: iso(clock - 1e3), updated_at: iso(clock - 1e3) };
  db.reads.length = 0;
  await api.refreshCloudDashboardData({ fetchPeople: true, presence: false, delta: true });
  const deltaReads = db.reads;
  assert.ok(!deltaReads.some(r => r.table === 'es_designer_profiles'), 'no profile read in a delta');
  const presenceRead = deltaReads.find(r => r.table === 'es_designer_presence');
  assert.equal(presenceRead.gte[0], 'last_seen_at', 'presence: only recent beats');
  assert.ok(!/avatar/.test(presenceRead.cols), 'presence delta never downloads avatars');
  const taskRead = deltaReads.find(r => r.table === 'es_designer_tasks');
  assert.equal(taskRead.gte[0], 'updated_at', 'tasks: only changed rows');
  assert.ok(!/previewDataUrl/.test(taskRead.cols), 'no preview images in the list');
  assert.equal(deltaReads.find(r => r.table === 'es_designer_activity').gte[0], 'created_at');

  const delta = { tasks: api.getCloudSnapshot().tasks, people: api.getCloudSnapshot().people, activity: api.getCloudSnapshot().activity };
  assert.ok(delta.tasks.some(t => t.id === 'EXP-new') && delta.tasks.find(t => t.id === 'EXP-3').status === 'Review');
  // The same moment through a fresh full read.
  const fresh = loadDashboard(createDb(tables), { now: () => clock }).api;
  await fresh.refreshCloudDashboardData({ fetchPeople: true, presence: false });
  assert.deepEqual(project(delta.tasks), project(fresh.getCloudSnapshot().tasks), 'tasks identical to a full read');
  assert.deepEqual(ids(delta.tasks), ids(fresh.getCloudSnapshot().tasks), 'same order (newest first)');
  assert.deepEqual(project(delta.activity), project(fresh.getCloudSnapshot().activity), 'activity identical');
  assert.deepEqual(project(delta.people), project(fresh.getCloudSnapshot().people), 'people identical (avatar kept from the full read)');
});

await test('someone who stops beating goes offline in a delta', async () => {
  let clock = T0;
  const db = createDb(seed(clock));
  const { api } = loadDashboard(db, { now: () => clock });
  await api.refreshCloudDashboardData({ fetchPeople: true, presence: false });
  assert.equal(api.getCloudSnapshot().people.find(p => p.email === person('ana')).online, true);
  clock += 3 * 60e3; // Ana closed her tab 3 minutes ago
  await api.refreshCloudDashboardData({ fetchPeople: true, presence: false, delta: true });
  assert.equal(api.getCloudSnapshot().people.find(p => p.email === person('ana')).online, false);
});

await test('full read again: after 10 min, a new person, a failed delta, another account, no delta flag', async () => {
  let clock = T0;
  const tables = seed(clock);
  const db = createDb(tables);
  const dash = loadDashboard(db, { now: () => clock });
  const api = dash.api;
  const fullRead = () => db.reads.some(r => r.table === 'es_designer_profiles');
  const sync = async (delta = true) => { clock += 30e3; db.reads.length = 0; await api.refreshCloudDashboardData({ fetchPeople: true, presence: false, delta }).catch(() => {}); };
  await api.refreshCloudDashboardData({ fetchPeople: true, presence: false });

  await sync();
  assert.equal(fullRead(), false, 'delta');
  clock += 10 * 60e3;
  await sync();
  assert.equal(fullRead(), true, 'full after 10 min');

  tables.es_designer_profiles.push({ email: person('cy'), name: 'Cy', designation: 'Designer', access_role: 'Associate', avatar_url: '', last_seen_at: iso(clock), updated_at: iso(clock) });
  tables.es_designer_presence.push({ email: person('cy'), name: 'Cy', avatar_url: '', page_path: '/', workspace: 'Home', last_seen_at: iso(clock + 30e3), updated_at: iso(clock + 30e3) });
  await sync();
  assert.equal(fullRead(), true, 'a new person: profiles read');
  assert.ok(api.getCloudSnapshot().people.some(p => p.email === person('cy') && p.designation === 'Designer'));

  db.fail = q => q.table === 'es_designer_tasks';
  await sync();
  db.fail = null;
  await sync();
  assert.equal(fullRead(), true, 'after a failed delta: full');

  await sync();
  assert.equal(fullRead(), false, 'back to deltas');
  dash.setUser(person('other'), 'Other');
  await sync();
  assert.equal(fullRead(), true, 'another account: full');

  await sync(false);
  assert.equal(fullRead(), true, 'without delta (load, Refresh button): full');
});

await test('dashboard.html live sync asks for delta and pauses while hidden', () => {
  const html = read('dashboard.html');
  assert.match(html, /refreshCloudDashboardData\?\.\(\{ silent: true, fetchPeople: true, presence: false, delta: true \}\)/);
  assert.match(html, /if \(document\.hidden \|\| Date\.now\(\) - lastRefreshAt < 10000\) return;/);
});

// ── 2. Presence heartbeat ───────────────────────────────────────────────────
await test('heartbeat: profile at most every 5 min; avatar only on the first beat', async () => {
  let clock = T0;
  const db = createDb({});
  const { api } = loadDashboard(db, { now: () => clock, email: person('ana') });
  const beat = async () => { db.writes.length = 0; await api.upsertSupabaseProfileAndPresence(); return db.writes; };
  let w = await beat();
  assert.deepEqual(w.map(x => x.table), ['es_designer_profiles', 'es_designer_presence'], 'first beat writes both');
  assert.ok('avatar_url' in w[1].row, 'first presence write carries the avatar');
  clock += 30e3;
  w = await beat();
  assert.deepEqual(w.map(x => x.table), ['es_designer_presence'], 'next beat: presence only');
  assert.ok(!('avatar_url' in w[0].row), 'and without the avatar');
  assert.ok(w[0].row.last_seen_at && 'page_path' in w[0].row, 'presence still carries last_seen_at and the page');
  clock += 5 * 60e3;
  w = await beat();
  assert.deepEqual(w.map(x => x.table), ['es_designer_profiles', 'es_designer_presence'], 'profile again after 5 min');
  const src = read('dashboard-data.js');
  assert.match(src, /const PRESENCE_HEARTBEAT_MS = 30 \* 1000;/);
  assert.match(src, /const PROFILE_WRITE_MS = 5 \* 60 \* 1000;/);
});

await test('heartbeat: a changed name is written straight away, avatar included', async () => {
  let clock = T0;
  const db = createDb({});
  const dash = loadDashboard(db, { now: () => clock, email: person('ana') });
  await dash.api.upsertSupabaseProfileAndPresence();
  clock += 30e3;
  dash.setUser(person('ana'), 'Ana Renamed');
  db.writes.length = 0;
  await dash.api.upsertSupabaseProfileAndPresence();
  assert.deepEqual(db.writes.map(x => x.table), ['es_designer_profiles', 'es_designer_presence']);
  assert.equal(db.writes[0].row.name, 'Ana Renamed');
  assert.ok('avatar_url' in db.writes[1].row);
});

// ── 3. Usage thumbnails as files (frameup-track.js storeThumb) ──────────────
function trackerWith(storeThumb) {
  const sent = [];
  const jobs = [];
  const t = Track.createTracker({
    getClient: async () => ({ client: { from: () => ({ upsert: async rows => { sent.push(...rows); return { error: null }; } }) }, email: person('ana'), userId: 'u-1' }),
    schedule: fn => { jobs.push(fn); return jobs.length; }, cancel() {},
    page: 'index', device: 'desktop', sessionId: 's', storeThumb,
  });
  return { t, sent, run: async () => { while (jobs.length) await jobs.shift()(); } };
}
const DATA_THUMB = `data:image/jpeg;base64,${'Q'.repeat(400)}`;

await test('thumbnails: stored as a file and the row carries its https link', async () => {
  const stored = [];
  const { t, sent, run } = trackerWith(async (ctx, row) => { stored.push({ user: ctx.userId, id: row.id }); return `https://x.supabase.co/storage/v1/object/public/frameup-usage-thumbs/u-1/${row.id}.jpg`; });
  const row = t.exported({ tool: 'generate', format: 'png', thumb: DATA_THUMB });
  await run();
  assert.equal(stored.length, 1);
  assert.equal(sent[0].id, row.id);
  assert.match(sent[0].thumb, /^https:\/\/.*frameup-usage-thumbs\/u-1\/.+\.jpg$/);
  assert.equal(t.status().thumbStore, 'ready');
});

await test('thumbnails: before the bucket exists the data URL is kept, and no more tries this page', async () => {
  let tries = 0;
  const { t, sent, run } = trackerWith(async () => { tries += 1; return null; });
  t.exported({ tool: 'generate', format: 'png', thumb: DATA_THUMB });
  await run();
  t.exported({ tool: 'generate', format: 'png', thumb: DATA_THUMB });
  await run();
  assert.equal(tries, 1);
  assert.ok(sent.every(row => row.thumb === DATA_THUMB), 'exactly as before the migration');
  assert.equal(t.status().thumbStore, 'missing');
});

await test('thumbnails: a failed upload keeps the data URL; https thumbs are left alone', async () => {
  const { t, sent, run } = trackerWith(async () => { throw new Error('network'); });
  t.exported({ tool: 'generate', format: 'png', thumb: DATA_THUMB });
  t.exported({ tool: 'merch', format: 'product', thumb: 'https://cdn.example.com/p.jpg' });
  await run();
  assert.equal(sent[0].thumb, DATA_THUMB);
  assert.equal(sent[1].thumb, 'https://cdn.example.com/p.jpg');
});

await test('thumbnails: migration file adds a write-once, own-folder bucket and changes no rows', () => {
  const sql = read('supabase/migrations/20261130170000_frameup_usage_thumb_files.sql');
  assert.match(sql, /'frameup-usage-thumbs'/);
  assert.match(sql, /storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)\)::text/);
  assert.doesNotMatch(sql, /^\s*(update|delete)\s+(from\s+)?public\./im, 'no data changes (the backfill is a separate script)');
  assert.doesNotMatch(sql, /for (update|delete)/i, 'write-once from the browser');
});

// ── 4. AI usage and error logs on the Dashboard (60 s) ──────────────────────
await test('logs: after a full read only new rows are read; same rows as a full read', async () => {
  let clock = T0;
  const usage = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, created_at: iso(clock - (40 - i) * 60e3), user_email: person('ana'), feature: 'generate', model: 'm', ok: true, input_tokens: 1, output_tokens: 1, images: 0, cost_usd: 0.01 }));
  const errors = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, created_at: iso(clock - (5 - i) * 3600e3), kind: 'error', message: `E${i}`, stack: 'x'.repeat(500) }));
  const tables = { frameup_ai_usage: usage, frameup_client_errors: errors };
  const db = createDb(tables);
  const { api } = loadDashboard(db, { now: () => clock });
  const week = iso(T0 - 3 * 86400e3);
  const first = await api.fetchAiUsage({ sinceIso: week });
  assert.equal(first.rows.length, 40);
  clock += 60e3;
  usage.push({ id: 41, created_at: iso(clock - 5e3), user_email: person('bo'), feature: 'trend-enrich', model: 'm', ok: true, input_tokens: 1, output_tokens: 1, images: 0, cost_usd: 0.02 });
  db.reads.length = 0;
  const second = await api.fetchAiUsage({ sinceIso: week });
  const read = db.reads.find(r => r.table === 'frameup_ai_usage');
  assert.ok(read.gte[1] > week, 'only rows since the newest seen (minus slack)');
  const full = await loadDashboard(createDb(tables), { now: () => clock }).api.fetchAiUsage({ sinceIso: week });
  assert.deepEqual(Array.from(second.rows, r => r.id), Array.from(full.rows, r => r.id), 'same rows, same order');

  // Errors: "last 7 days" moves forward each call; still a delta, old rows drop out.
  const e1 = await api.fetchClientErrors({ sinceIso: iso(clock - 7 * 86400e3) });
  assert.equal(e1.rows.length, 5);
  clock += 60e3;
  errors.push({ id: 6, created_at: iso(clock - 1e3), kind: 'api', message: 'E new', stack: '' });
  db.reads.length = 0;
  const e2 = await api.fetchClientErrors({ sinceIso: iso(clock - 7 * 86400e3) });
  assert.ok(db.reads.find(r => r.table === 'frameup_client_errors').gte[1] > iso(clock - 2 * 3600e3), 'errors: delta read');
  assert.deepEqual(Array.from(e2.rows, r => r.id), [6, 5, 4, 3, 2, 1]);
  const e3 = await api.fetchClientErrors({ sinceIso: iso(clock - 2.5 * 3600e3) });
  assert.deepEqual(Array.from(e3.rows, r => r.id), [6, 5, 4], 'a narrower window drops older rows');

  clock += 10 * 60e3;
  db.reads.length = 0;
  await api.fetchAiUsage({ sinceIso: week });
  assert.equal(db.reads.find(r => r.table === 'frameup_ai_usage').gte[1], week, 'full read again after 10 min');
});

await test('admin edit: the update sends back the list columns, not the whole row', async () => {
  const clock = T0;
  const tables = seed(clock);
  const db = createDb(tables);
  const { api } = loadDashboard(db, { now: () => clock });
  await api.refreshCloudDashboardData({ fetchPeople: true, presence: false });
  assert.match(read('dashboard-data.js'), /\.update\(patch\)\s*\.eq\('id', id\)\s*\.select\(TASK_LIST_COLUMNS\)/);
  assert.doesNotMatch(read('dashboard-data.js'), /\.update\(patch\)\s*\.eq\('id', id\)\s*\.select\('\*'\)/);
});

console.log(`supabase scale: ${passed} tests passed`);
