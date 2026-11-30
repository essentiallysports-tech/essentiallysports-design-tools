-- FrameUp exports: usage-event thumbnails as small files in Storage
-- (SCALE-AUDIT lane, 2026-11-30). APPLIED 2026-11-30 (owner approved).
--
-- Why: frameup_usage_events.thumb holds a 160 px JPEG as a base64 data URL
-- (4-20 KB, usually 6-10 KB) on every export row from every tool. At ~400
-- people and ~10 exports a person a day that is ~30-40 MB a day (~1 GB a
-- month) of database disk on a 8 GB plan, and the Exports view reads those
-- bytes from Postgres (uncached egress) every time it is opened.
--
-- What this does (nothing else):
--   1. a public bucket 'frameup-usage-thumbs' (32 KB a file, JPEG / WebP /
--      PNG), one folder per person: <auth uid>/<usage event id>.<ext>. The
--      event id is a random UUID, so a link can't be guessed; the images are
--      160 px previews of things people already exported. Public, so the
--      Exports view shows them with a plain <img> (served and cached by the
--      Storage CDN), like the newsletter link images.
--   2. ES-domain users may upload into their own folder only; write-once from
--      the browser (no update / delete policies). Admins can remove files in
--      the Storage UI.
-- No table, row or existing-policy changes. frameup_usage_events.thumb
-- already accepts an https URL (20261129120000_frameup_usage_thumbs.sql).
--
-- The app before and after:
--   * before this runs, frameup-track.js tries one upload per page, sees the
--     bucket is missing and keeps sending data URLs, exactly as today;
--   * after it runs, new export rows carry the file's https link (~130 chars)
--     instead of the data URL. Old rows keep their data URLs until the
--     backfill (scripts/backfill-usage-thumbs.mjs, dry run by default, run by
--     the owner with the service-role key from .env.local) moves them.
--
-- Safe to run more than once.
--
-- Undo (new rows then fall back to data URLs on their own):
--   drop policy if exists "frameup usage thumbs: es users upload own" on storage.objects;
--   delete from storage.buckets where id = 'frameup-usage-thumbs';  -- after emptying it (Storage UI)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('frameup-usage-thumbs', 'frameup-usage-thumbs', true, 32768, array['image/jpeg', 'image/webp', 'image/png'])
on conflict (id) do nothing;

drop policy if exists "frameup usage thumbs: es users upload own" on storage.objects;
create policy "frameup usage thumbs: es users upload own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'frameup-usage-thumbs'
    and public.is_es_designer_domain_user()
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
