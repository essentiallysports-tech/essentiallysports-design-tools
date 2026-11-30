-- FrameUp: Supabase usage watch (Dashboard -> "Supabase usage this cycle").
-- APPLIED 2026-11-30 (owner approved).
--
-- The owner wants an early warning before any Supabase Pro quota is hit
-- (the spend cap is off). A daily cron (/api/supabase-usage, vercel.json)
-- takes a snapshot of each metric and stores it here; the dashboard reads
-- these rows instead of calling the Supabase Management API on every view.
--
-- 1. frameup_supabase_usage: one row per day, metric and source.
--      taken_on     the UTC day of the snapshot (one row per day and source)
--      taken_at     when the value was read (manual rows: when it was entered)
--      cycle_start  the billing cycle the value belongs to (3rd -> 3rd)
--      metric       fixed list below
--      value        in base units: bytes for sizes, a count for the rest
--      quota        the plan quota at the time, same units
--      source       'api' (Management API: disk use), 'db' (Postgres, below),
--                   'logs' (egress estimated from edge logs: requests x
--                   object size) or 'manual' (an admin copied it from
--                   Supabase -> Organization -> Usage)
--      covered_days logs rows only: how many days of logs the cycle total
--                   adds up (logs are read one day at a time), so the
--                   forecast uses the daily rate even when a day is missing
--      entered_by   the admin's email for manual rows, '' otherwise
--    Written only by the server with the service role (RLS has no write
--    policy, so nobody else can write). Dashboard admins read it.
--
-- 2. frameup_supabase_usage_stats(p_since): what Postgres itself can tell:
--    database size, Storage bytes (sum of storage.objects sizes) and an
--    estimate of monthly active users (accounts that signed in since
--    p_since; Supabase also counts token refreshes, so the real MAU can be
--    a little higher). Aggregates only, no rows or emails. service_role only.
--
-- 3. frameup_storage_object_sizes(p_objects): the size of each Storage
--    object asked for ([{ "bucket": "...", "name": "..." }], at most 1000),
--    for the egress estimate. Sizes only. service_role only.
--
-- Safe to run more than once.
--
-- Undo:
--   drop function if exists public.frameup_storage_object_sizes(jsonb);
--   drop function if exists public.frameup_supabase_usage_stats(timestamptz);
--   drop table if exists public.frameup_supabase_usage;

create table if not exists public.frameup_supabase_usage (
  id bigint generated always as identity primary key,
  taken_on date not null default (now() at time zone 'utc')::date,
  taken_at timestamptz not null default now(),
  cycle_start date not null,
  metric text not null check (metric in (
    'cached_egress', 'egress', 'storage', 'db_disk', 'mau',
    'realtime_peak', 'realtime_messages', 'edge_invocations'
  )),
  value numeric not null check (value >= 0),
  quota numeric not null check (quota > 0),
  source text not null check (source in ('api', 'db', 'logs', 'manual')),
  covered_days numeric check (covered_days is null or covered_days > 0),
  entered_by text not null default '' check (char_length(entered_by) <= 200),
  constraint frameup_supabase_usage_one_a_day unique (taken_on, metric, source)
);

create index if not exists frameup_supabase_usage_taken_idx
  on public.frameup_supabase_usage (taken_at desc);

alter table public.frameup_supabase_usage enable row level security;

drop policy if exists "frameup supabase usage: admins read" on public.frameup_supabase_usage;
create policy "frameup supabase usage: admins read"
  on public.frameup_supabase_usage for select
  to authenticated
  using (public.is_es_designer_admin());

revoke all on table public.frameup_supabase_usage from anon;
revoke insert, update, delete on table public.frameup_supabase_usage from authenticated;
grant select on table public.frameup_supabase_usage to authenticated;
grant all on table public.frameup_supabase_usage to service_role;

create or replace function public.frameup_supabase_usage_stats(p_since timestamptz)
returns table (db_size_bytes bigint, storage_bytes bigint, mau_estimate bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    pg_database_size(current_database())::bigint,
    coalesce((select sum(coalesce((o.metadata ->> 'size')::bigint, 0)) from storage.objects o), 0)::bigint,
    (select count(*) from auth.users u where u.last_sign_in_at >= p_since)::bigint;
$$;

revoke all on function public.frameup_supabase_usage_stats(timestamptz) from public, anon, authenticated;
grant execute on function public.frameup_supabase_usage_stats(timestamptz) to service_role;

create or replace function public.frameup_storage_object_sizes(p_objects jsonb)
returns table (bucket_id text, name text, size_bytes bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select o.bucket_id, o.name, coalesce((o.metadata ->> 'size')::bigint, 0)
  from storage.objects o
  join (
    select distinct x ->> 'bucket' as bucket, x ->> 'name' as name
    from jsonb_array_elements(coalesce(p_objects, '[]'::jsonb)) with ordinality as t(x, n)
    where n <= 1000
  ) wanted on wanted.bucket = o.bucket_id and wanted.name = o.name;
$$;

revoke all on function public.frameup_storage_object_sizes(jsonb) from public, anon, authenticated;
grant execute on function public.frameup_storage_object_sizes(jsonb) to service_role;
