-- Shared cache for paid AI results (SCALE-AUDIT lane, 2026-11-30).
-- NOT APPLIED and NOT USED by any code yet: a proposal for Suhail's OK.
--
-- Why: the serverless functions keep ~45 in-memory caches (photo picks,
-- vision checks, imagery tags, image searches, clip judges, reel plans and
-- critiques, voice takes, merch / trend / meta-ads AI answers...). Each server
-- instance starts empty and instances are short-lived and many, so the same
-- vision or text call (same image, same prompt) is paid for again on another
-- instance. A shared table lets an instance reuse an answer another one
-- already paid for.
--
-- Shape: one row per cached answer.
--   key         sha256 of (feature, model, prompt / image hash...) made by the
--               caller; never raw prompts, emails or tokens
--   feature     the AI feature (photo-pick, imagery-vision, clip-judge...)
--   value       the answer (jsonb, at most 64 KB; images stay in Storage)
--   expires_at  per feature (e.g. vision 30 days, research 1 day)
--   hits        how often it was reused (to see it pays)
-- Service role only (the functions); browsers can't read or write it.
-- Rows past expires_at are ignored by readers and deleted by
-- frameup_ai_cache_purge() (call it from the existing daily job). Expected
-- size at 400 people: ~10-50k live rows, under ~100 MB with the 64 KB cap.
--
-- How it would be used (later, one feature at a time, measured first):
--   read:  select value from frameup_ai_cache where key = $1 and expires_at > now()
--   write: insert ... on conflict (key) do update set value = excluded.value,
--          expires_at = excluded.expires_at
-- with the in-memory Map kept in front, so a warm instance still answers
-- without a database round trip. Start with the vision calls (the most
-- expensive per call and the most repeated: the same ES Image Pool photos).
--
-- Safe to run more than once.
--
-- Undo:
--   drop function if exists public.frameup_ai_cache_purge();
--   drop table if exists public.frameup_ai_cache;

create table if not exists public.frameup_ai_cache (
  key text primary key,
  feature text not null,
  value jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  hits integer not null default 0,
  constraint frameup_ai_cache_key_ok check (key ~ '^[A-Za-z0-9_-]{16,128}$'),
  constraint frameup_ai_cache_feature_ok check (char_length(feature) between 1 and 60),
  constraint frameup_ai_cache_value_size check (pg_column_size(value) <= 65536),
  constraint frameup_ai_cache_ttl_ok check (expires_at > created_at and expires_at <= created_at + interval '90 days')
);

create index if not exists frameup_ai_cache_expires_idx on public.frameup_ai_cache (expires_at);
create index if not exists frameup_ai_cache_feature_idx on public.frameup_ai_cache (feature, created_at desc);

alter table public.frameup_ai_cache enable row level security;
-- No policies: only the service role (which bypasses RLS) reaches it.
revoke all on table public.frameup_ai_cache from anon, authenticated;

create or replace function public.frameup_ai_cache_purge()
returns integer
language sql
security definer
set search_path = public
as $$
  with gone as (
    delete from public.frameup_ai_cache where expires_at < now() returning 1
  )
  select count(*)::integer from gone;
$$;

revoke all on function public.frameup_ai_cache_purge() from public, anon, authenticated;
