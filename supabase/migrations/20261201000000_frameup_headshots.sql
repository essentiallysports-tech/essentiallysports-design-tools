-- Player headshot library index (HEADSHOTS lane, 2026-11-30).
-- APPLIED 2026-11-30 (owner approved; sources: ESPN only). Before it was applied, /api/headshots answered from ESPN's
-- public player search (live, cached per instance) and the sync does nothing.
--
-- What it stores: one row per player (names, aliases, team, colours, position, jersey, ESPN id)
-- and the headshot URLs on the source CDNs with their source and credit. NO image bytes:
-- images are linked from ESPN / MLB's CDNs (CORS-enabled) or served by /api/headshots?img=
-- with a long edge cache (NHL). Nothing goes to Supabase Storage.
--
-- Size: ~30k players at full coverage (NBA, WNBA, NFL, MLB, NHL, FBS football, men's and
-- women's college basketball, ATP / WTA top 150, the PGA field), ~0.6 KB a row = ~20 MB.
-- Written by netlify/functions/headshots-sync.js (service role) from the daily ai-budget-watch
-- cron, each league weekly (college every 30 days). Read by /api/headshots with the person's
-- own session (RLS: signed-in ES staff).
--
-- Safe to run more than once.
--
-- Undo:
--   drop table if exists public.frameup_headshots_sync;
--   drop table if exists public.frameup_headshots;

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.frameup_headshots (
  id text primary key,                         -- '<league>:<espn id>', e.g. 'nba:3975'
  league text not null,                        -- nba wnba nfl mlb nhl cfb mcbb wcbb atp wta pga
  sport text,
  name text not null,
  name_norm text not null,                     -- lower case, no accents / punctuation / Jr.
  aliases text[] not null default '{}',        -- normalised: 'steph curry', 'sga', 's curry', 'curry'
  team text,
  team_abbr text,
  team_id text,
  team_colors text[] not null default '{}',    -- ['#FDB927', '#1D428A']: the tile behind a cut-out
  position text,
  jersey text,
  espn_id text,
  headshots jsonb not null default '[]',       -- [{ source, url, credit, cors, transparent }]
  source text,                                 -- the first headshot's source (espn | nhl | mlb)
  credit text,                                 -- its credit ('ESPN')
  last_seen timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint frameup_headshots_id_ok check (id ~ '^[a-z]{2,5}:[0-9]{1,12}$'),
  constraint frameup_headshots_league_ok check (league in ('nba','wnba','nfl','mlb','nhl','cfb','mcbb','wcbb','atp','wta','pga')),
  constraint frameup_headshots_name_ok check (char_length(name) between 1 and 120),
  constraint frameup_headshots_headshots_size check (pg_column_size(headshots) <= 4096)
);

create index if not exists frameup_headshots_name_trgm_idx on public.frameup_headshots using gin (name_norm extensions.gin_trgm_ops);
create index if not exists frameup_headshots_aliases_idx on public.frameup_headshots using gin (aliases);
create index if not exists frameup_headshots_league_idx on public.frameup_headshots (league, last_seen desc);

create or replace function public.frameup_headshots_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists frameup_headshots_touch on public.frameup_headshots;
create trigger frameup_headshots_touch
  before update on public.frameup_headshots
  for each row execute function public.frameup_headshots_touch();

alter table public.frameup_headshots enable row level security;
revoke all on table public.frameup_headshots from anon, authenticated;
grant select on table public.frameup_headshots to authenticated;

drop policy if exists "frameup headshots: es users read" on public.frameup_headshots;
create policy "frameup headshots: es users read"
  on public.frameup_headshots
  for select
  to authenticated
  using (public.is_es_designer_domain_user());
-- No insert / update / delete policies: only the service role (the sync) writes.

-- Sync progress, one row per league (cursor into the team list, last full pass). Service role only.
create table if not exists public.frameup_headshots_sync (
  league text primary key,
  cursor integer not null default 0,
  teams jsonb,                                 -- the team list of the pass in progress
  alt jsonb,                                   -- official-source team keys (NHL abbreviations, MLB ids)
  started_at timestamptz,
  finished_at timestamptz,
  rows integer not null default 0,
  last_error text,
  constraint frameup_headshots_sync_league_ok check (league ~ '^[a-z]{2,5}$')
);

alter table public.frameup_headshots_sync enable row level security;
revoke all on table public.frameup_headshots_sync from anon, authenticated;
-- No policies: only the service role reaches it.
