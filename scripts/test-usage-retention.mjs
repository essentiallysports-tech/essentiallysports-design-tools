#!/usr/bin/env node
// Usage-log retention (USAGE-RETENTION lane, 2026-12-01):
//   1. supabase/migrations/20261201100000_frameup_usage_retention.sql: the
//      8-day floor on the cutoff, SECURITY DEFINER + service-role-only
//      grants, the rollup keeps the meta the Dashboard counts by, and the
//      file schedules NOTHING (deleting is switched on separately)
//   2. ..._schedule.sql: the guarded pg_cron block, refuses without (1)
//   3. netlify/functions/_usage-retention.js: off unless
//      FRAMEUP_USAGE_RETENTION=on, small batches, soft-fail; ridden by the
//      daily /api/ai-budget-watch cron
//   4. optional: runs both files in PGlite (in-memory Postgres) when
//      FRAMEUP_PGLITE points at @electric-sql/pglite's dist/index.js, or the
//      package resolves; otherwise reported as skipped
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const MIG = 'supabase/migrations/20261201100000_frameup_usage_retention.sql';
const SCHED = 'supabase/migrations/20261201100100_frameup_usage_retention_schedule.sql';
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`ok   ${name}`); }
  catch (error) { console.error(`FAIL ${name}\n${error?.stack || error}`); process.exitCode = 1; }
}

const sql = readFileSync(MIG, 'utf8');
const sched = readFileSync(SCHED, 'utf8');
const code = sql.split('\n').filter(line => !line.trim().startsWith('--')).join('\n');

// ── 1. Main migration ───────────────────────────────────────────────────────
await test('cutoff never under 8 days (weekly caps read Monday 00:00 UTC, up to 7 days)', () => {
  assert.match(code, /greatest\(coalesce\(p_keep, interval '8 days'\), interval '8 days'\)/);
  assert.match(code, /date_trunc\('day', now\(\) at time zone 'utc'\)/, 'UTC-midnight cutoff');
  for (const fn of ['frameup_purge_usage_events', 'frameup_purge_ai_usage']) {
    assert.match(code, new RegExp(`function public\\.${fn}\\(\\s*p_keep interval default interval '8 days'`), `${fn} defaults to 8 days`);
  }
  // No usage-log function may default below 8 days.
  for (const m of code.matchAll(/p_keep interval default interval '(\d+) days'/g)) assert.ok(Number(m[1]) >= 8, `default ${m[1]} days`);
  const gw = readFileSync('netlify/functions/_ai-gateway.js', 'utf8');
  assert.match(gw, /function weekStartUtc/, 'weekly window still starts at a week start');
});

await test('every function is SECURITY DEFINER with a fixed search_path, service role only', () => {
  const sigs = {
    frameup_purge_usage_events: '(interval, integer)',
    frameup_purge_ai_usage: '(interval, integer)',
    frameup_purge_frameup_events: '(interval)',
    frameup_usage_thumb_files_to_remove: '(interval, integer)',
    frameup_usage_retention_preview: '(interval)',
  };
  for (const [fn, sig] of Object.entries(sigs)) {
    const body = code.slice(code.indexOf(`function public.${fn}(`));
    const head = body.slice(0, body.indexOf('as $$'));
    assert.match(head, /security definer/, `${fn} security definer`);
    assert.match(head, /set search_path = public/, `${fn} search_path`);
    const esc = sig.replace(/[()]/g, '\\$&');
    assert.match(code, new RegExp(`revoke all on function public\\.${fn}${esc} from public, anon, authenticated;`), `${fn} revoke`);
    assert.match(code, new RegExp(`grant execute on function public\\.${fn}${esc} to service_role;`), `${fn} grant`);
    assert.doesNotMatch(code, new RegExp(`grant execute on function public\\.${fn}\\b[^;]*to (authenticated|anon)`), `${fn} not callable by users`);
  }
});

await test('rollup keeps what the Dashboard counts by (Exports, Newsletter, brief-design)', () => {
  const table = code.slice(code.indexOf('create table if not exists public.frameup_usage_daily'), code.indexOf('create index if not exists frameup_usage_daily_day_idx'));
  for (const col of ['exported boolean', 'dest text', 'format text', 'template text', 'asset text', 'brand text', 'ws text', 'files integer', 'kept integer']) assert.ok(table.includes(col), col);
  assert.match(table, /primary key \(day, tool, category, action, user_email, exported, dest, format, template, asset, brand, ws\)/);
  for (const key of ['out', 'dest', 'format', 'template', 'asset', 'brand', 'ws', 'count', 'kept']) assert.match(code, new RegExp(`meta->>'${key}'`), `reads meta.${key}`);
  assert.match(code, /returning e\.created_at, e\.tool, e\.category, e\.action, lower\(e\.user_email\) as user_email, e\.meta/);
  assert.match(code, /do update set n = d\.n \+ excluded\.n, files = d\.files \+ excluded\.files, kept = d\.kept \+ excluded\.kept/, 'late rows add, never overwrite');
  // The readers this must keep in step with.
  const usage = readFileSync('frameup-usage.js', 'utf8');
  assert.match(usage, /row\.meta\?\.out === true/, 'Exports: meta.out');
  assert.match(usage, /row\.meta\?\.count/, 'Exports: meta.count = files');
  assert.match(usage, /row\.meta\?\.dest/, 'Exports: meta.dest');
});

await test('main migration deletes nothing on its own (no schedule)', () => {
  assert.doesNotMatch(code, /cron\.schedule/);
  assert.match(sql, /THIS FILE DELETES NOTHING ON ITS OWN/);
  assert.match(sql, /Undo/);
  assert.match(code, /create table if not exists public\.frameup_usage_daily/);
  assert.match(code, /enable row level security/);
  assert.match(code, /using \(public\.is_es_designer_admin\(\)\)/, 'admins read the rollups');
  assert.match(code, /least\(greatest\(coalesce\(p_max_batches, 50\), 1\), 50\)/, 'batch count bounded');
});

// ── 2. Schedule migration ───────────────────────────────────────────────────
await test('schedule file: guarded pg_cron block, needs the main file first', () => {
  assert.match(sched, /if exists \(select 1 from pg_extension where extname = 'pg_cron'\) then/);
  assert.match(sched, /cron\.schedule\('frameup-purge-usage-events'/);
  assert.match(sched, /cron\.schedule\('frameup-purge-ai-usage'/);
  assert.match(sched, /to_regprocedure\('public\.frameup_purge_usage_events\(interval, integer\)'\) is null/);
  assert.match(sched, /raise exception 'Run 20261201100000_frameup_usage_retention\.sql first\.'/);
  assert.match(sched, /FRAMEUP_USAGE_RETENTION=on/, 'points to the Vercel path when pg_cron is missing');
  assert.match(sched, /RUN THIS ONLY AFTER the Dashboard follow-up/);
});

// ── 3. Vercel-cron path ─────────────────────────────────────────────────────
const helper = require(path.resolve('netlify/functions/_usage-retention.js'));
await test('on by default; FRAMEUP_USAGE_RETENTION=off pauses it (no call at all)', async () => {
  let calls = 0;
  const rpc = async () => { calls += 1; return 0; };
  for (const v of ['off', ' OFF ', '0', 'false', 'no']) {
    const r = await helper.runRetention({ env: { FRAMEUP_USAGE_RETENTION: v, SUPABASE_SERVICE_ROLE_KEY: 'k' }, rpc });
    assert.deepEqual(r, { ok: true, skipped: 'off' }, String(v));
  }
  assert.equal(calls, 0);
  for (const v of [undefined, '', 'on', ' ON ']) assert.equal(helper.enabled({ FRAMEUP_USAGE_RETENTION: v }), true, String(v));
});

await test('on: both purges, small batches, as the service role', async () => {
  const seen = [];
  const rpc = async (name, args, opts) => { seen.push({ name, args, opts }); return name === 'frameup_purge_ai_usage' ? 7 : 3; };
  const r = await helper.runRetention({ env: { FRAMEUP_USAGE_RETENTION: 'on', SUPABASE_SERVICE_ROLE_KEY: 'k' }, rpc });
  assert.deepEqual(r, { ok: true, purged: { frameup_purge_usage_events: 3, frameup_purge_ai_usage: 7 } });
  assert.deepEqual(seen.map(s => s.name), ['frameup_purge_usage_events', 'frameup_purge_ai_usage']);
  assert.ok(seen.every(s => s.args.p_max_batches === helper.MAX_BATCHES && s.opts.service === true));
  assert.ok(helper.MAX_BATCHES >= 1 && helper.MAX_BATCHES <= 10);
  assert.equal(seen.some(s => 'p_keep' in s.args), false, 'never shortens the window');
});

await test('soft-fail: missing function / error / no service key never throw', async () => {
  const env = { FRAMEUP_USAGE_RETENTION: 'on', SUPABASE_SERVICE_ROLE_KEY: 'k' };
  const missing = await helper.runRetention({ env, rpc: async () => { throw Object.assign(new Error('x'), { code: 'not_installed' }); } });
  assert.equal(missing.ok, false);
  assert.equal(missing.purged.frameup_purge_usage_events, 'not_installed');
  const broken = await helper.runRetention({ env, rpc: async name => { if (name === 'frameup_purge_usage_events') throw new Error('timeout'); return 2; } });
  assert.equal(broken.ok, false);
  assert.match(broken.purged.frameup_purge_usage_events, /^error: timeout/);
  assert.equal(broken.purged.frameup_purge_ai_usage, 2, 'one failure does not stop the other');
  const nokey = await helper.runRetention({ env: { FRAMEUP_USAGE_RETENTION: 'on' }, rpc: async () => 1 });
  assert.deepEqual(nokey, { ok: false, reason: 'no_service_key' });
});

await test('the daily /api/ai-budget-watch cron runs it, soft-fail, no new cron', () => {
  const src = readFileSync('netlify/functions/ai-budget-watch.js', 'utf8');
  assert.match(src, /try \{\s*const retention = await require\('\.\/_usage-retention\.js'\)\.runRetention\(\);/);
  assert.match(src, /usage-retention-in-budget-watch/);
  assert.match(src, /return json\(result\.ok \? 200 : 502, result\)/, 'budget answer unchanged');
  const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
  assert.ok(vercel.crons.some(c => c.path === '/api/ai-budget-watch'));
});

// ── 4. Optional: run the SQL in PGlite ──────────────────────────────────────
async function loadPglite() {
  const hint = process.env.FRAMEUP_PGLITE;
  try {
    if (hint && existsSync(hint)) return (await import(pathToFileURL(hint).href)).PGlite;
    return (await import('@electric-sql/pglite')).PGlite;
  } catch { return null; }
}
const PGlite = await loadPglite();
if (!PGlite) {
  console.log('skip PGlite run (set FRAMEUP_PGLITE=/path/to/@electric-sql/pglite/dist/index.js to run it)');
} else {
  await test('PGlite: rollup keeps exported copies apart, files, asset/brand; cost conserved; idempotent', async () => {
    const db = new PGlite();
    const q = async (s, p) => (await db.query(s, p)).rows;
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema storage;
      create table storage.objects (bucket_id text, name text, created_at timestamptz default now());
      create function public.is_es_designer_admin() returns boolean language sql as $$ select true $$;
      create table public.frameup_ai_usage (id bigint generated always as identity primary key, created_at timestamptz not null default now(), user_email text not null, feature text not null, model text not null, ok boolean not null default true, input_tokens int not null default 0, output_tokens int not null default 0, images int not null default 0, cost_usd numeric(12,6) not null default 0, cache_read_tokens int, cache_write_tokens int);
      create table public.frameup_usage_events (id uuid primary key, created_at timestamptz not null default now(), user_email text not null, category text not null, tool text not null, action text not null default '', label text not null default '', meta jsonb not null default '{}');
      insert into public.frameup_ai_usage (created_at, user_email, feature, model, ok, input_tokens, cost_usd)
        select now() - (d || ' days')::interval, case when d % 2 = 0 then 'A@x.com' else 'a@x.com' end, 'generate', 'm', d % 3 <> 0, 10, 0.5
        from generate_series(0, 19) d;
      -- 12 days ago: a plain copy, an exported copy to the clipboard, a 6-file pack, a newsletter link
      insert into public.frameup_usage_events (id, created_at, user_email, category, tool, action, label, meta) values
        (gen_random_uuid(), now() - interval '12 days', 'a@x.com', 'copy', 'editor', 'png', 'x', '{}'),
        (gen_random_uuid(), now() - interval '12 days', 'a@x.com', 'copy', 'editor', 'png', 'x', '{"out": true, "dest": "clipboard"}'),
        (gen_random_uuid(), now() - interval '12 days', 'a@x.com', 'export', 'sizes', 'zip', 'x', '{"count": 6, "template": "story"}'),
        (gen_random_uuid(), now() - interval '12 days', 'B@x.com', 'share', 'newsletter', 'link', 'x', '{"asset": "hero", "brand": "NFL"}'),
        (gen_random_uuid(), now() - interval '12 days', 'b@x.com', 'generate', 'generate', 'brief-design', 'x', '{"template": "stat-table", "ws": "instagram", "kept": true}'),
        (gen_random_uuid(), now() - interval '2 days', 'a@x.com', 'copy', 'editor', 'png', 'x', '{}');
    `);
    await db.exec(sql);
    await db.exec(sql); // idempotent
    const [cut] = await q(`select public.frameup_usage_retention_cutoff('1 day') = public.frameup_usage_retention_cutoff() same,
      public.frameup_usage_retention_cutoff() <= (date_trunc('week', now() at time zone 'utc') at time zone 'utc') - interval '1 day' covers_week`);
    assert.equal(cut.same, true, '1 day is raised to 8');
    assert.equal(cut.covers_week, true, 'cutoff is a day before this week\'s Monday or earlier');
    const before = await q(`select count(*)::int n, sum(cost_usd)::numeric c from public.frameup_ai_usage`);
    const [{ n: ev }] = await q(`select public.frameup_purge_usage_events() n`);
    assert.equal(ev, 5);
    const roll = await q(`select category, exported, dest, files, n, asset, brand, template, ws, kept, user_email from public.frameup_usage_daily order by category, exported`);
    const copies = roll.filter(r => r.category === 'copy');
    assert.equal(copies.length, 2, 'exported copy and plain copy are separate rows');
    assert.deepEqual(copies.map(r => [r.exported, r.dest]), [[false, ''], [true, 'clipboard']]);
    assert.equal(roll.find(r => r.category === 'export').files, 6, 'meta.count kept as files');
    assert.equal(roll.find(r => r.category === 'export').template, 'story');
    const link = roll.find(r => r.category === 'share');
    assert.deepEqual([link.asset, link.brand, link.user_email], ['hero', 'nfl', 'b@x.com']);
    const gen = roll.find(r => r.category === 'generate');
    assert.deepEqual([gen.template, gen.ws, gen.kept], ['stat-table', 'instagram', 1]);
    await q(`select public.frameup_purge_ai_usage(interval '8 days', 1)`);
    const after = await q(`select count(*)::int n, coalesce(sum(cost_usd), 0)::numeric c from public.frameup_ai_usage`);
    const [r] = await q(`select sum(calls)::int calls, sum(cost_usd)::numeric c from public.frameup_ai_usage_daily`);
    assert.equal(after[0].n + r.calls, before[0].n, 'every call counted once');
    assert.equal(Number(after[0].c) + Number(r.c), Number(before[0].c), 'cost conserved');
    // A late row for a purged day is added, not overwritten.
    await db.exec(`insert into public.frameup_usage_events (id, created_at, user_email, category, tool, action, meta) values (gen_random_uuid(), now() - interval '12 days', 'a@x.com', 'copy', 'editor', 'png', '{"out": true, "dest": "clipboard"}')`);
    await q(`select public.frameup_purge_usage_events()`);
    const [late] = await q(`select n from public.frameup_usage_daily where category = 'copy' and exported`);
    assert.equal(late.n, 2);
    assert.equal((await q(`select public.frameup_purge_usage_events() n`))[0].n, 0, 'second run purges nothing');
    // Schedule file: no pg_cron in PGlite -> notice, nothing scheduled; refuses without the main file.
    await db.exec(sched);
    const bare = new PGlite();
    await assert.rejects(bare.exec(sched), /Run 20261201100000_frameup_usage_retention\.sql first/);
  });
}

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
