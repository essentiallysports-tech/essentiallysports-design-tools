#!/usr/bin/env node
// One-off backfill (SCALE-AUDIT lane, 2026-11-30). NOT RUN. For the owner.
//
// Moves old frameup_usage_events.thumb data URLs into the public
// 'frameup-usage-thumbs' bucket and replaces each with the file's https link.
// Needs supabase/migrations/20261130170000_frameup_usage_thumb_files.sql first.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfill-usage-thumbs.mjs          # dry run: counts only
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfill-usage-thumbs.mjs --apply  # does it
//
// The person running it sets the two variables themselves (the key lives only
// in Vercel and .env.local; this script never prints it). Files go to
// backfill/<event id>.<ext>; each row is updated only after its file is
// stored, one row at a time, so a stopped run can simply be run again (rows
// already holding a link are skipped; an existing file is reused).
// Exports look the same before and after: the same image, served from the
// Storage CDN instead of the database row.
const APPLY = process.argv.includes('--apply');
const BATCH = 100;
const url = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your shell first (nothing was changed).');
  process.exit(1);
}
const BUCKET = 'frameup-usage-thumbs';
const headers = { apikey: key, Authorization: `Bearer ${key}` };

async function page(afterId) {
  const query = new URLSearchParams({ select: 'id,thumb', thumb: 'like.data:image/*', order: 'id.asc', limit: String(BATCH) });
  if (afterId) query.append('id', `gt.${afterId}`);
  const response = await fetch(`${url}/rest/v1/frameup_usage_events?${query}`, { headers });
  if (!response.ok) throw new Error(`read failed: HTTP ${response.status}`);
  return response.json();
}

async function moveOne(row) {
  const match = /^data:(image\/(jpeg|webp|png));base64,(.+)$/.exec(row.thumb || '');
  if (!match) return 'skipped';
  const path = `backfill/${row.id}.${match[2] === 'jpeg' ? 'jpg' : match[2]}`;
  const upload = await fetch(`${url}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': match[1], 'Cache-Control': 'max-age=31536000', 'x-upsert': 'false' },
    body: Buffer.from(match[3], 'base64'),
  });
  if (!upload.ok && upload.status !== 409) {
    const text = await upload.text().catch(() => '');
    if (!/exists|duplicate/i.test(text)) throw new Error(`upload ${row.id} failed: HTTP ${upload.status}`);
  }
  const link = `${url}/storage/v1/object/public/${BUCKET}/${path}`;
  const patch = await fetch(`${url}/rest/v1/frameup_usage_events?id=eq.${encodeURIComponent(row.id)}&thumb=like.data:image/*`, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ thumb: link }),
  });
  if (!patch.ok) throw new Error(`update ${row.id} failed: HTTP ${patch.status}`);
  return 'moved';
}

let rows = 0;
let bytes = 0;
let moved = 0;
let afterId = '';
for (;;) {
  const list = await page(afterId);
  if (!list.length) break;
  for (const row of list) {
    rows += 1;
    bytes += String(row.thumb || '').length;
    if (APPLY && (await moveOne(row)) === 'moved') moved += 1;
  }
  afterId = list[list.length - 1].id;
  if (list.length < BATCH) break;
}
console.log(`${rows} rows with a data-URL thumbnail (${(bytes / 1048576).toFixed(1)} MB of text in the table).`);
console.log(APPLY ? `${moved} moved to ${BUCKET}.` : 'Dry run: nothing changed. Add --apply to move them.');
