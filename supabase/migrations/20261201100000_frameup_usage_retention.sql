-- FrameUp usage logs: keep 8 days of rows, keep daily counts forever
-- (USAGE-RETENTION lane, 2026-12-01). DRAFT - NOT APPLIED. Owner decision
-- 2026-12-01: "keep 1 week of usage history".
--
-- Why: frameup_usage_events (everything people take, one row each, with a
-- small thumb) and frameup_ai_usage (one row per AI call) are append-only
-- logs with no retention. At ~400 people they grow without limit.
--
-- THIS FILE DELETES NOTHING ON ITS OWN. It only creates the tables and
-- functions. Deleting starts when one of these is switched on, after the
-- Dashboard reads the rollups and its "counted from <date>" notices are fixed:
--   a. 20261201100100_frameup_usage_retention_schedule.sql (pg_cron), or
--   b. FRAMEUP_USAGE_RETENTION=on in Vercel: the daily /api/ai-budget-watch
--      cron then calls the two purge functions (netlify/functions/_usage-retention.js).
-- Either works alone; both together are harmless (a purge is idempotent).
--
-- What this does:
--   1. Two daily rollup tables, so counts older than a week survive (nothing
--      reads them yet; see "Follow-up" in project-docs/ai-edit-log.md):
--        frameup_usage_daily     day x tool x category x action x person
--                                x exported (meta.out) x dest x format
--                                x template x asset x brand x ws
--                                -> n (rows), files (sum of meta.count), kept
--        frameup_ai_usage_daily  day x feature x model x person -> calls,
--                                failed, tokens, images, cost
--      The extra keys keep what the Dashboard counts by: Exports (out, dest,
--      format, files), Newsletter (asset, brand, template), the brief-design
--      learning loop (template, ws, kept).
--      LOST for rows older than the window, for good: each row's own label,
--      thumb, size, task id and session (the Exports list, the Newsletter
--      list of items, thumbnails). Only their counts remain.
--      Admins read; nobody writes except the purge functions.
--   2. frameup_purge_usage_events(p_keep, p_max_batches) and
--      frameup_purge_ai_usage(p_keep, p_max_batches): delete rows older than
--      the keep window AND add them to the daily rollup in the same statement
--      (delete ... returning -> upsert, adding to what is there), so a row is
--      counted exactly once even when it arrives late (frameup-track.js sends
--      queued rows with their original created_at). Default keep: 8 days.
--      The cutoff is a UTC midnight: rows before
--        date_trunc('day', now() at utc) - p_keep
--      go. With 8 days that keeps today plus the 8 full days before it, so
--      the weekly AI caps (Monday 00:00 UTC to now, never more than 7 days)
--      always see every row of the current week, with a day to spare. The
--      cutoff helper refuses anything under 8 days.
--      Batches of 20,000 rows, p_max_batches (default 50, max 50) per call.
--   3. frameup_usage_retention_preview(p_keep): dry run. Counts what each
--      purge would delete (and how many thumb files are older), changes
--      nothing.
--   4. frameup_usage_thumb_files_to_remove(p_keep, p_limit): lists
--      frameup-usage-thumbs files older than the window. SQL can't delete
--      Storage files (Supabase blocks deletes on storage.objects), so a
--      server job must remove them through the Storage API. Not wired yet.
--   5. frameup_purge_frameup_events(p_keep): frameup_events (Impact tab:
--      export_done with time-to-export, generate_run, posted) default 120
--      days, because Impact reads 120 days. NOT scheduled anywhere; the owner
--      decides whether this table counts as "usage history".
--
-- Not touched: frameup_supabase_usage (daily snapshots, already an
-- aggregate), frameup_ai_cache (own purge), frameup_ai_alerts (one tiny
-- row per alert), es_designer_tasks (exported designs, the Gallery; its
-- metadata.previewDataUrl is a separate disk question, not usage history).
--
-- Dry run first:  select * from public.frameup_usage_retention_preview();
--
-- Safe to run more than once.
--
-- Undo (unschedule first if the schedule file ran):
--   drop function if exists public.frameup_usage_retention_preview(interval);
--   drop function if exists public.frameup_usage_thumb_files_to_remove(interval, integer);
--   drop function if exists public.frameup_purge_frameup_events(interval);
--   drop function if exists public.frameup_purge_ai_usage(interval, integer);
--   drop function if exists public.frameup_purge_usage_events(interval, integer);
--   drop function if exists public.frameup_usage_retention_cutoff(interval);
--   drop table if exists public.frameup_ai_usage_daily;   -- loses the rolled-up history
--   drop table if exists public.frameup_usage_daily;      -- loses the rolled-up history
-- Rows already purged can't be brought back (only their daily counts remain).

-- ── 1. Daily rollups ────────────────────────────────────────────────────────

create table if not exists public.frameup_usage_daily (
  day date not null,
  tool text not null,
  category text not null,
  action text not null default '',
  user_email text not null,
  exported boolean not null default false,   -- meta.out (exported(): a finished asset copied / linked / published)
  dest text not null default '',             -- meta.dest (download, clipboard, link, ...)
  format text not null default '',           -- meta.format
  template text not null default '',         -- meta.template
  asset text not null default '',            -- meta.asset (Newsletter)
  brand text not null default '',            -- meta.brand (Newsletter)
  ws text not null default '',               -- meta.ws (brief-design workspace)
  n integer not null default 0 check (n >= 0),          -- rows
  files integer not null default 0 check (files >= 0),  -- sum of meta.count (at least 1 a row), as the Exports view counts files
  kept integer not null default 0 check (kept >= 0),    -- rows with meta.kept = true (brief-design learning loop)
  primary key (day, tool, category, action, user_email, exported, dest, format, template, asset, brand, ws)
);
create index if not exists frameup_usage_daily_day_idx on public.frameup_usage_daily (day desc);

create table if not exists public.frameup_ai_usage_daily (
  day date not null,
  feature text not null,
  model text not null,
  user_email text not null,
  calls integer not null default 0,
  failed integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  cache_write_tokens bigint not null default 0,
  images integer not null default 0,
  cost_usd numeric(14, 6) not null default 0,
  primary key (day, feature, model, user_email)
);
create index if not exists frameup_ai_usage_daily_day_idx on public.frameup_ai_usage_daily (day desc);

alter table public.frameup_usage_daily enable row level security;
alter table public.frameup_ai_usage_daily enable row level security;
revoke all on table public.frameup_usage_daily from anon, authenticated;
revoke all on table public.frameup_ai_usage_daily from anon, authenticated;
grant select on table public.frameup_usage_daily to authenticated;
grant select on table public.frameup_ai_usage_daily to authenticated;

drop policy if exists "frameup usage daily: admins read" on public.frameup_usage_daily;
create policy "frameup usage daily: admins read"
  on public.frameup_usage_daily for select
  to authenticated
  using (public.is_es_designer_admin());

drop policy if exists "frameup ai usage daily: admins read" on public.frameup_ai_usage_daily;
create policy "frameup ai usage daily: admins read"
  on public.frameup_ai_usage_daily for select
  to authenticated
  using (public.is_es_designer_admin());

-- ── 2. Purge functions ──────────────────────────────────────────────────────

-- The UTC midnight before which rows go. Never less than 8 days back, so a
-- typo can't break the weekly AI caps.
create or replace function public.frameup_usage_retention_cutoff(p_keep interval default interval '8 days')
returns timestamptz
language sql
stable
set search_path = public
as $$
  select (date_trunc('day', now() at time zone 'utc')
          - greatest(coalesce(p_keep, interval '8 days'), interval '8 days')) at time zone 'utc';
$$;

drop function if exists public.frameup_purge_usage_events(interval);
create or replace function public.frameup_purge_usage_events(
  p_keep interval default interval '8 days',
  p_max_batches integer default 50
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  cutoff timestamptz := public.frameup_usage_retention_cutoff(p_keep);
  batch integer;
  total integer := 0;
  i integer := 0;
begin
  loop
    with gone as (
      delete from public.frameup_usage_events e
      where e.id in (
        select id from public.frameup_usage_events
        where created_at < cutoff
        order by created_at
        limit 20000
      )
      returning e.created_at, e.tool, e.category, e.action, lower(e.user_email) as user_email, e.meta
    ), keyed as (
      select (created_at at time zone 'utc')::date as day, tool, category, coalesce(action, '') as action, user_email,
        coalesce(meta->>'out', '') = 'true' as exported,
        left(lower(coalesce(meta->>'dest', '')), 40) as dest,
        left(lower(coalesce(meta->>'format', '')), 20) as format,
        left(coalesce(meta->>'template', ''), 60) as template,
        left(coalesce(meta->>'asset', ''), 60) as asset,
        left(lower(coalesce(meta->>'brand', '')), 60) as brand,
        left(coalesce(meta->>'ws', ''), 30) as ws,
        case when coalesce(meta->>'count', '') ~ '^[0-9]{1,6}(\.[0-9]+)?$'
          then least(greatest(1, round((meta->>'count')::numeric)), 1000)::integer else 1 end as files,
        case when coalesce(meta->>'kept', '') = 'true' then 1 else 0 end as kept
      from gone
    ), counted as (
      select day, tool, category, action, user_email, exported, dest, format, template, asset, brand, ws,
        count(*)::integer as n, sum(files)::integer as files, sum(kept)::integer as kept
      from keyed
      group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
    ), saved as (
      insert into public.frameup_usage_daily as d
        (day, tool, category, action, user_email, exported, dest, format, template, asset, brand, ws, n, files, kept)
      select day, tool, category, action, user_email, exported, dest, format, template, asset, brand, ws, n, files, kept
      from counted
      on conflict (day, tool, category, action, user_email, exported, dest, format, template, asset, brand, ws)
      do update set n = d.n + excluded.n, files = d.files + excluded.files, kept = d.kept + excluded.kept
      returning 1
    )
    select coalesce((select sum(n) from counted), 0)::integer into batch;
    total := total + batch;
    i := i + 1;
    exit when batch < 20000 or i >= least(greatest(coalesce(p_max_batches, 50), 1), 50);
  end loop;
  return total;
end;
$$;

drop function if exists public.frameup_purge_ai_usage(interval);
create or replace function public.frameup_purge_ai_usage(
  p_keep interval default interval '8 days',
  p_max_batches integer default 50
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  cutoff timestamptz := public.frameup_usage_retention_cutoff(p_keep);
  batch integer;
  total integer := 0;
  i integer := 0;
begin
  loop
    with gone as (
      delete from public.frameup_ai_usage u
      where u.id in (
        select id from public.frameup_ai_usage
        where created_at < cutoff
        order by created_at
        limit 20000
      )
      returning u.created_at, u.feature, u.model, lower(u.user_email) as user_email, u.ok,
        u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_write_tokens, u.images, u.cost_usd
    ), counted as (
      select (created_at at time zone 'utc')::date as day, feature, model, user_email,
        count(*)::integer as calls,
        count(*) filter (where not ok)::integer as failed,
        coalesce(sum(input_tokens), 0)::bigint as input_tokens,
        coalesce(sum(output_tokens), 0)::bigint as output_tokens,
        coalesce(sum(cache_read_tokens), 0)::bigint as cache_read_tokens,
        coalesce(sum(cache_write_tokens), 0)::bigint as cache_write_tokens,
        coalesce(sum(images), 0)::integer as images,
        coalesce(sum(cost_usd), 0)::numeric(14, 6) as cost_usd
      from gone
      group by 1, 2, 3, 4
    ), saved as (
      insert into public.frameup_ai_usage_daily as d
        (day, feature, model, user_email, calls, failed, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, images, cost_usd)
      select day, feature, model, user_email, calls, failed, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, images, cost_usd
      from counted
      on conflict (day, feature, model, user_email) do update set
        calls = d.calls + excluded.calls,
        failed = d.failed + excluded.failed,
        input_tokens = d.input_tokens + excluded.input_tokens,
        output_tokens = d.output_tokens + excluded.output_tokens,
        cache_read_tokens = d.cache_read_tokens + excluded.cache_read_tokens,
        cache_write_tokens = d.cache_write_tokens + excluded.cache_write_tokens,
        images = d.images + excluded.images,
        cost_usd = d.cost_usd + excluded.cost_usd
      returning 1
    )
    select coalesce((select sum(calls) from counted), 0)::integer into batch;
    total := total + batch;
    i := i + 1;
    exit when batch < 20000 or i >= least(greatest(coalesce(p_max_batches, 50), 1), 50);
  end loop;
  return total;
end;
$$;

-- frameup_events: the Impact tab reads 120 days. Not scheduled (see header).
create or replace function public.frameup_purge_frameup_events(p_keep interval default interval '120 days')
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer := 0;
begin
  if to_regclass('public.frameup_events') is null then return 0; end if;
  delete from public.frameup_events
  where created_at < public.frameup_usage_retention_cutoff(p_keep);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ── 3. Thumb files (Storage API removes them; SQL only lists) ──────────────

create or replace function public.frameup_usage_thumb_files_to_remove(
  p_keep interval default interval '8 days',
  p_limit integer default 1000
)
returns table (name text, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select o.name, o.created_at
  from storage.objects o
  where o.bucket_id = 'frameup-usage-thumbs'
    and o.created_at < public.frameup_usage_retention_cutoff(p_keep)
  order by o.created_at
  limit least(greatest(coalesce(p_limit, 1000), 1), 1000);
$$;

-- ── 4. Dry run ──────────────────────────────────────────────────────────────

create or replace function public.frameup_usage_retention_preview(p_keep interval default interval '8 days')
returns table (what text, rows_to_remove bigint, rows_total bigint, cutoff_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c timestamptz := public.frameup_usage_retention_cutoff(p_keep);
  c120 timestamptz := public.frameup_usage_retention_cutoff(interval '120 days');
begin
  what := 'frameup_usage_events'; cutoff_at := c;
  select count(*) filter (where e.created_at < c), count(*) into rows_to_remove, rows_total from public.frameup_usage_events e;
  return next;
  what := 'frameup_ai_usage'; cutoff_at := c;
  select count(*) filter (where u.created_at < c), count(*) into rows_to_remove, rows_total from public.frameup_ai_usage u;
  return next;
  what := 'frameup-usage-thumbs files'; cutoff_at := c;
  select count(*) filter (where o.created_at < c), count(*) into rows_to_remove, rows_total
  from storage.objects o where o.bucket_id = 'frameup-usage-thumbs';
  return next;
  if to_regclass('public.frameup_events') is not null then
    what := 'frameup_events (120 days, not scheduled)'; cutoff_at := c120;
    select count(*) filter (where f.created_at < c120), count(*) into rows_to_remove, rows_total from public.frameup_events f;
    return next;
  end if;
end;
$$;

revoke all on function public.frameup_usage_retention_cutoff(interval) from public, anon, authenticated;
revoke all on function public.frameup_purge_usage_events(interval, integer) from public, anon, authenticated;
revoke all on function public.frameup_purge_ai_usage(interval, integer) from public, anon, authenticated;
revoke all on function public.frameup_purge_frameup_events(interval) from public, anon, authenticated;
revoke all on function public.frameup_usage_thumb_files_to_remove(interval, integer) from public, anon, authenticated;
revoke all on function public.frameup_usage_retention_preview(interval) from public, anon, authenticated;
grant execute on function public.frameup_usage_retention_cutoff(interval) to service_role;
grant execute on function public.frameup_purge_usage_events(interval, integer) to service_role;
grant execute on function public.frameup_purge_ai_usage(interval, integer) to service_role;
grant execute on function public.frameup_purge_frameup_events(interval) to service_role;
grant execute on function public.frameup_usage_thumb_files_to_remove(interval, integer) to service_role;
grant execute on function public.frameup_usage_retention_preview(interval) to service_role;

-- ── 5. No schedule here ─────────────────────────────────────────────────────
-- Deleting is switched on separately (see the header):
-- 20261201100100_frameup_usage_retention_schedule.sql or FRAMEUP_USAGE_RETENTION=on.

notify pgrst, 'reload schema';
