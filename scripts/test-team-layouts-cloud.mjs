#!/usr/bin/env node
// Team layouts in Supabase (frameup-layout-ai.js TeamLayouts, CLOUD_TEAM_LAYOUTS
// on since the frameup_team_layouts migration ran, 2026-11-30), mocked:
//   - the list is read from the table with the person's own session client
//     (ESAuth.getSupabaseClient), team rows first, this browser's after;
//   - "Save as template" inserts a row; a table error falls back to this
//     browser (localStorage) and says so;
//   - layouts saved in this browser before are offered ONCE for upload; a
//     yes inserts each and marks it a team row, a no keeps them local, and the
//     question never comes back;
//   - deleting a team row deletes it in the table (RLS decides who may);
//   - with the table unreachable, the browser's list still shows.
// No network: the Supabase client and the browser are stubs; the file runs in
// a vm context.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'frameup-layout-ai.js'), 'utf8');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
// Values from the vm context: compare as plain JSON (another realm).
const eq = (a, b, message) => { assert.deepEqual(JSON.parse(JSON.stringify(a ?? null)), b, message); passed += 1; };

// A tiny Supabase query builder over an in-memory table.
function fakeSupabase({ fail = false } = {}) {
  const rows = [];
  const calls = [];
  const from = table => {
    const q = { table, op: 'select', filters: [], payload: null };
    const run = async () => {
      calls.push({ table, op: q.op, payload: q.payload, filters: q.filters });
      if (fail) return { data: null, error: { message: 'relation does not exist' } };
      if (q.op === 'insert') { const row = { id: `uuid-${rows.length + 1}`, created_by_email: 'me@essentiallysports.com', created_at: new Date(Date.now() + rows.length).toISOString(), ...q.payload }; rows.push(row); return { data: q.single ? { id: row.id } : [row], error: null }; }
      if (q.op === 'delete') { const [k, v] = q.filters[0]; const at = rows.findIndex(r => r[k] === v); if (at >= 0) rows.splice(at, 1); return { data: null, error: null }; }
      return { data: [...rows].reverse(), error: null };
    };
    const api = {
      select() { return api; }, order() { return api; }, limit() { return api; },
      insert(payload) { q.op = 'insert'; q.payload = payload; return api; },
      delete() { q.op = 'delete'; return api; },
      eq(k, v) { q.filters.push([k, v]); return api; },
      single() { q.single = true; return api; },
      then(resolve, reject) { return run().then(resolve, reject); },
    };
    return api;
  };
  return { client: { from }, rows, calls };
}

function load({ supabase = null, local = [], uploaded = false, extra = {} } = {}) {
  const store = new Map();
  if (local.length) store.set('frameup.teamLayouts.v1', JSON.stringify(local));
  if (uploaded) store.set('frameup.teamLayouts.uploaded.v1', '1');
  const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const window = {
    ESAuth: supabase ? { ensureSupabaseReady: async () => true, getSupabaseClient: () => supabase.client } : null,
    addEventListener() {},
    ...extra,
  };
  window.top = window;
  const context = {
    window, localStorage, console,
    document: { currentScript: { src: 'https://frameup.test/frameup-layout-ai.js?v=t1' }, getElementById: () => null, querySelector: () => null, body: { contains: () => false, classList: { toggle() {} } }, createElement: () => ({ dataset: {}, classList: { add() {}, toggle() {} }, setAttribute() {}, appendChild() {} }), head: { appendChild() {} } },
    location: { search: '' },
    URLSearchParams,
    setTimeout: () => 0,
    performance: { now: () => 0 },
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return { T: window.FrameUpLayoutAI.TeamLayouts, store, AI: window.FrameUpLayoutAI, window };
}
// The page half with the brief flow: libraries present, the layout request captured.
function loadPage(posted) {
  const fetchWithAuth = async (url, init) => { posted.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ layouts: [], notes: [] }) }; };
  return load({ extra: { FrameUpCompose: {}, FrameUpLayoutCore: {}, FrameUpBriefCore: { readAsk: () => ({}) }, ESAuth: { fetchWithAuth } } });
}
const template = name => ({ kind: 'layout-template', name, structure: 'split-facts', spec: { layers: [] }, needs: {} });

{
  const { AI } = load();
  ok(AI.enabled(), 'AI layouts are on by default (owner, 2026-11-30)');
}
{
  // Read + save with the session client.
  const sb = fakeSupabase();
  const { T } = load({ supabase: sb, uploaded: true });
  const saved = await T.save(template('Draft night'));
  eq(saved.where, 'team', 'save: goes to the team table');
  eq(sb.calls.find(c => c.op === 'insert')?.payload?.name, 'Draft night', 'save: one row with the layout name');
  ok(!('created_by' in (sb.calls.find(c => c.op === 'insert')?.payload || {})), 'save: the owner comes from the session (RLS default), never the page');
  const list = await T.refresh();
  ok(list[0]?.cloud && list[0]?.name === 'Draft night' && list[0]?.by === 'me@essentiallysports.com', 'refresh: team rows from the table, with who saved them');
  await T.remove(list[0].id);
  ok(sb.calls.some(c => c.op === 'delete' && c.filters[0][1] === list[0].id) && !T.cachedList().some(t => t.id === list[0].id), 'delete: the team row is deleted in the table');
}
{
  // The table fails: this browser keeps working.
  const sb = fakeSupabase({ fail: true });
  const { T } = load({ supabase: sb, local: [{ ...template('Old one'), id: 'local-1' }], uploaded: true });
  const list = await T.refresh();
  eq(list.map(t => t.name), ['Old one'], 'table down: the layouts saved in this browser still show');
  ok(/couldn't be reached/.test(T.note()), 'table down: the note says so');
  const saved = await T.save(template('New one'));
  eq(saved.where, 'browser', 'table down: saving falls back to this browser');
}
{
  // One-time upload of this browser's layouts.
  const sb = fakeSupabase();
  const { T, store } = load({ supabase: sb, local: [{ ...template('Mine A'), id: 'local-a' }, { ...template('Mine B'), id: 'local-b' }] });
  let asked = 0;
  const r = await T.offerUpload(async count => { asked = count; return true; });
  eq([asked, r.uploaded], [2, 2], 'upload: asked once about both, both uploaded');
  ok(T.cachedList().every(t => t.cloud && /^uuid-/.test(t.id)), 'upload: they became team rows');
  eq(store.get('frameup.teamLayouts.uploaded.v1'), '1', 'upload: remembered');
  const again = await T.offerUpload(async () => { throw new Error('asked twice'); });
  eq(again.offered, false, 'upload: never asked again');
}
{
  const sb = fakeSupabase();
  const { T } = load({ supabase: sb, local: [{ ...template('Mine'), id: 'local-a' }] });
  const r = await T.offerUpload(async () => false);
  ok(r.offered && !r.uploaded && T.cachedList()[0].id === 'local-a' && !sb.calls.some(c => c.op === 'insert'), 'upload declined: they stay in this browser, nothing is sent');
  const again = await T.offerUpload(async () => true);
  eq(again.offered, false, 'upload declined: not asked again');
}
{
  // Signed out / no client: no question, local only.
  const { T } = load({ local: [{ ...template('Mine'), id: 'local-a' }] });
  const r = await T.offerUpload(async () => true);
  eq(r.offered, false, 'no session: nothing offered');
}
{
  // The page's own layout run (Design from a brief) waits for the brief
  // reply and sends its AI plan and the right-hand player's photo, so a
  // two-sided brief is never laid out as one list; when the server already
  // designed layouts it sends nothing.
  const posted = [];
  const { AI, window } = loadPage(posted);
  const run = AI.startBrief({ ws: 'instagram', brief: 'Left:\n• a\nRight:\n• b' });
  ok(run && posted.length === 0, 'page run: nothing is sent before the brief reply');
  run.reply({ options: [{ template: 'ai-layout' }], intent: { plan: { used: true, structure: 'comparison', copy: [{ id: 'c1', slide: 1, role: 'left', text: 'a' }], photos: [{ slide: 1, slot: 'left', who: 'X Y' }] } }, photos: [{ url: '/api/es-image-search?image=x', title: 'X Y', verified: true }], sidePhotos: [{ slot: 'right', who: 'Z W', photos: [{ url: '/api/es-image-search?image=z', title: 'Z W', verified: true }] }], subject: 'X Y' });
  await run.done;
  eq(posted.length, 1, 'page run: one layout request after the reply');
  eq(posted[0].plan?.structure, 'comparison', 'page run: it sends the AI plan');
  eq(posted[0].photos.map(p => p.url), ['/api/es-image-search?image=x', '/api/es-image-search?image=z'], 'page run: left photo first, the right-hand player second');
  const posted2 = [];
  const page2 = loadPage(posted2);
  const run2 = page2.AI.startBrief({ ws: 'instagram', brief: 'x' });
  run2.reply({ options: [{ template: 'ai-layout', serverLayout: true }] });
  await run2.done;
  eq(posted2.length, 0, 'page run: the server already made layouts, so none are asked for (no double cost)');
}
console.log(`team layouts cloud: ${passed} passed`);
