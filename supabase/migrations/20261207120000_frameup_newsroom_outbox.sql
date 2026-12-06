-- Newsroom Outbox: a shared queue of Newsroom posts (NEWSROOM lane, 2026-12-07).
-- DRAFT - NOT APPLIED. Needs the owner's sign-off before anyone runs it.
--
-- Why: ES Newsroom has an Outbox the desk shares (queued posts; "by hand"
-- posts for pages not connected to ES Social Post, with Copy caption,
-- Download card and Remove). FrameUp's Newsroom page (phase 1) builds no
-- Outbox UI: FEATURES.newsroomOutbox stays false until this table exists.
-- Nothing in FrameUp reads or writes this table yet, and nothing posts or
-- schedules anywhere.
--
-- What this does:
--   1. public.frameup_newsroom_outbox: one row per queued post.
--      status: queued | by-hand | posted | removed. "removed" is a soft
--      delete; there is no delete policy, so rows are never hard-deleted
--      from the page.
--   2. RLS on. Dashboard admins (public.is_es_designer_admin(), the same
--      check the Newsroom function uses) may select, insert and update.
--      No anon grants. authenticated may select and insert, and may UPDATE
--      only status, caption and card_path (a column grant), so nobody can
--      rewrite who created a row or when.
--
-- Safe to run more than once.
--
-- Undo:
--   drop table if exists public.frameup_newsroom_outbox;   -- loses the queue

create table if not exists public.frameup_newsroom_outbox (
  id uuid primary key default gen_random_uuid(),
  story_id text not null check (char_length(story_id) between 1 and 80),
  page_id text not null check (char_length(page_id) between 1 and 40),
  caption text not null default '' check (char_length(caption) <= 2200),
  card_path text check (card_path is null or char_length(card_path) <= 400),
  status text not null default 'queued' check (status in ('queued', 'by-hand', 'posted', 'removed')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists frameup_newsroom_outbox_page_created_idx
  on public.frameup_newsroom_outbox (page_id, created_at desc);

create or replace function public.frameup_newsroom_outbox_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists frameup_newsroom_outbox_touch on public.frameup_newsroom_outbox;
create trigger frameup_newsroom_outbox_touch
  before update on public.frameup_newsroom_outbox
  for each row execute function public.frameup_newsroom_outbox_touch();

alter table public.frameup_newsroom_outbox enable row level security;

revoke all on public.frameup_newsroom_outbox from anon;
revoke all on public.frameup_newsroom_outbox from public;
grant select, insert on public.frameup_newsroom_outbox to authenticated;
-- Column grant: created_by, created_at, story_id and page_id can't be changed after insert.
revoke update on public.frameup_newsroom_outbox from authenticated;
grant update (status, caption, card_path) on public.frameup_newsroom_outbox to authenticated;

drop policy if exists frameup_newsroom_outbox_admin_select on public.frameup_newsroom_outbox;
create policy frameup_newsroom_outbox_admin_select
  on public.frameup_newsroom_outbox
  for select
  to authenticated
  using (public.is_es_designer_admin());

drop policy if exists frameup_newsroom_outbox_admin_insert on public.frameup_newsroom_outbox;
create policy frameup_newsroom_outbox_admin_insert
  on public.frameup_newsroom_outbox
  for insert
  to authenticated
  with check (public.is_es_designer_admin() and created_by = auth.uid());

drop policy if exists frameup_newsroom_outbox_admin_update on public.frameup_newsroom_outbox;
create policy frameup_newsroom_outbox_admin_update
  on public.frameup_newsroom_outbox
  for update
  to authenticated
  using (public.is_es_designer_admin())
  with check (public.is_es_designer_admin());

-- No delete policy: rows leave the queue with status = 'removed'.
