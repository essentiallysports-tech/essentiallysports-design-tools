-- FrameUp team layouts: "Save as template" on an AI layout (frameup-layout-ai.js).
-- A row is the layout's structure only: frameup-layout-ai-core.js slotify()
-- replaces every word with its slot and every photo with its slot, so no
-- person's text or photo URL is stored. The whole ES team can reuse a layout
-- from the Social post-type picker ("Team layouts") and from Design from a brief.
--
-- NOT RUN YET: needs the owner's approval. Until it runs (and CLOUD_TEAM_LAYOUTS
-- in frameup-layout-ai.js is flipped to true), layouts are kept in each
-- browser's localStorage ('frameup.teamLayouts.v1').
--
-- Access: ES (essentiallysports.com) accounts read every team layout; each
-- person adds their own and can rename / delete their own; ES admins can
-- delete any (to tidy the shared list). No anon access.
-- Size: the template JSON up to 64 KB, names up to 60 characters, at most
-- 200 layouts per person.
--
-- Safe to run more than once.
--
-- Undo:
--   drop table if exists public.frameup_team_layouts;   -- also drops its triggers and policies
--   drop function if exists public.frameup_team_layouts_touch();
--   drop function if exists public.frameup_team_layouts_limit();

-- ─── Table ────────────────────────────────────────────────────────────────
create table if not exists public.frameup_team_layouts (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_by_email text not null default lower(coalesce(auth.jwt() ->> 'email', ''))
    check (char_length(created_by_email) <= 320),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  structure text not null default 'custom' check (structure ~ '^[a-z][a-z-]{1,39}$'),
  template jsonb not null check (
    jsonb_typeof(template) = 'object'
    and template ->> 'kind' = 'layout-template'
    and pg_column_size(template) <= 65536
  ),
  use_count integer not null default 0 check (use_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists frameup_team_layouts_created_idx
  on public.frameup_team_layouts (created_at desc);
create index if not exists frameup_team_layouts_owner_idx
  on public.frameup_team_layouts (created_by, created_at desc);

-- ─── RLS ──────────────────────────────────────────────────────────────────
alter table public.frameup_team_layouts enable row level security;

drop policy if exists "frameup team layouts: es users read all" on public.frameup_team_layouts;
create policy "frameup team layouts: es users read all"
  on public.frameup_team_layouts for select
  to authenticated
  using (public.is_es_designer_domain_user());

drop policy if exists "frameup team layouts: es users insert own" on public.frameup_team_layouts;
create policy "frameup team layouts: es users insert own"
  on public.frameup_team_layouts for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and public.is_es_designer_domain_user()
    and lower(created_by_email) = lower(coalesce((select auth.jwt()) ->> 'email', ''))
  );

drop policy if exists "frameup team layouts: owner updates own" on public.frameup_team_layouts;
create policy "frameup team layouts: owner updates own"
  on public.frameup_team_layouts for update
  to authenticated
  using (created_by = (select auth.uid()) and public.is_es_designer_domain_user())
  with check (created_by = (select auth.uid()) and public.is_es_designer_domain_user());

drop policy if exists "frameup team layouts: owner or admin deletes" on public.frameup_team_layouts;
create policy "frameup team layouts: owner or admin deletes"
  on public.frameup_team_layouts for delete
  to authenticated
  using (
    public.is_es_designer_domain_user()
    and (created_by = (select auth.uid()) or public.is_es_designer_admin())
  );

revoke all on table public.frameup_team_layouts from anon, authenticated;
grant select, insert, delete on table public.frameup_team_layouts to authenticated;
-- Only the name changes after saving.
grant update (name) on table public.frameup_team_layouts to authenticated;

-- updated_at follows renames (server clock).
create or replace function public.frameup_team_layouts_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists frameup_team_layouts_touch on public.frameup_team_layouts;
create trigger frameup_team_layouts_touch
  before update on public.frameup_team_layouts
  for each row execute function public.frameup_team_layouts_touch();

-- At most 200 layouts per person.
create or replace function public.frameup_team_layouts_limit()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (select count(*) from public.frameup_team_layouts where created_by = new.created_by) >= 200 then
    raise exception 'team layout limit reached (200 per person)' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists frameup_team_layouts_limit on public.frameup_team_layouts;
create trigger frameup_team_layouts_limit
  before insert on public.frameup_team_layouts
  for each row execute function public.frameup_team_layouts_limit();
