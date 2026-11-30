#!/usr/bin/env node
// Shrinks the heavy PNGs already sent in newsletters, IN PLACE, so every existing
// link keeps working (same path, same .png, same content type) with a 3-6x smaller
// file. Owner approval is needed before running it with --yes (it overwrites files).
//
//   DRY RUN (default, no writes): lists PNGs > 600 KB in the public bucket
//   `frameup-links` (dated link folders YYYY/MM/ only; never backup/ or gen-assets/),
//   downloads each from its public URL, re-encodes it in memory and prints
//   before / after sizes and the estimated saving.
//
//   --yes: for each file, in this order:
//     1. backup: the original bytes to backup/<path> (never overwritten), checked by HEAD;
//     2. replace: the email-width PNG at the same path and content type (upsert);
//     3. verify: cache-busted HEAD must show the new size and the same content type.
//   A file whose backup can't be written or checked is never replaced.
//
//   --restore [--yes]: puts every backup/<path> back over <path> (dry run without --yes).
//
// Re-encoding (scripts/ops/recompress-core.mjs): scaled to --width (default 1200 px,
// 2x a 600 px email column; never upscaled), then a 256-colour palette PNG when it is
// visually lossless (PSNR >= 32 dB), else a truecolor PNG at that width.
//
// Two ways to run it; neither reads .env or prints keys:
//
//   A. In the browser (preferred: the owner's own signed-in session, no keys):
//        node scripts/ops/recompress-public-images.mjs --browser-snippet > recompress.js
//      then paste recompress.js into the DevTools console of a signed-in FrameUp tab
//      (https://frameup.essentiallysports.com/index.html). It runs as a dry run; set
//      OPTIONS.mode = 'apply' at the top (and confirm the prompt) to replace files.
//      Needs storage policies on `frameup-links` for admins: see POLICIES below.
//
//   B. From a terminal, with keys the OWNER passes at run time (never written to disk):
//        SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<typed by the owner> \
//          node scripts/ops/recompress-public-images.mjs [--yes]
//      The service role bypasses RLS, so no policy change is needed for B.
//
// Options: --yes  --restore  --width 1200  --min-kb 600  --prefix 2026/11/ (repeatable)
//          --limit N  --paths <file with one object path per line>  --json <report file>
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, DEFAULTS } from './recompress-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Storage policies the BROWSER run needs (not applied by this script; the owner decides).
// Today the bucket has only "frameup links: approved users upload" (INSERT), so a browser
// session can write backup/… but can't overwrite (UPDATE) or list (SELECT) objects.
export const POLICIES = `-- Lets FrameUp admins (public.is_es_designer_admin()) list and overwrite
-- objects in frameup-links (needed by the browser recompress run). Undo: drop both policies.
create policy "frameup links: admins read" on storage.objects for select to authenticated
  using (bucket_id = 'frameup-links' and public.is_es_designer_admin());
create policy "frameup links: admins replace" on storage.objects for update to authenticated
  using (bucket_id = 'frameup-links' and public.is_es_designer_admin())
  with check (bucket_id = 'frameup-links' and public.is_es_designer_admin());`;

export function parseArgs(argv) {
  const out = { mode: 'dry', prefixes: [], apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--yes') out.apply = true;
    else if (a === '--restore') out.restore = true;
    else if (a === '--width') out.maxWidth = Number(next());
    else if (a === '--min-kb') out.minBytes = Number(next()) * 1024;
    else if (a === '--prefix') out.prefixes.push(next());
    else if (a === '--limit') out.limit = Number(next());
    else if (a === '--paths') out.pathsFile = next();
    else if (a === '--json') out.json = next();
    else if (a === '--browser-snippet') out.snippet = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  out.mode = out.restore ? 'restore' : out.apply ? 'apply' : 'dry';
  return out;
}

const encodePath = p => p.split('/').map(encodeURIComponent).join('/');

// Storage I/O over the REST API with a bearer key (service role, or a person's JWT + anon key).
export function restIo({ url, key, apikey = key, bucket = DEFAULTS.bucket, fetch = globalThis.fetch, paths = null, now = () => Date.now() }) {
  const base = String(url || '').replace(/\/+$/, '');
  const auth = { Authorization: `Bearer ${key}`, apikey };
  const publicUrl = p => `${base}/storage/v1/object/public/${bucket}/${encodePath(p)}`;
  async function listFolder(prefix, out) {
    for (let offset = 0; ; offset += 1000) {
      const res = await fetch(`${base}/storage/v1/object/list/${bucket}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }) });
      if (!res.ok) throw new Error(`list ${prefix || '/'} failed: ${res.status}`);
      const rows = await res.json();
      for (const row of rows) {
        const full = prefix ? `${prefix}${row.name}` : row.name;
        if (row.id == null) {
          if (!DEFAULTS.exclude.some(x => `${full}/`.startsWith(x))) await listFolder(`${full}/`, out);
        } else out.push({ path: full, size: row.metadata?.size, type: row.metadata?.mimetype });
      }
      if (rows.length < 1000) return out;
    }
  }
  return {
    publicUrl,
    async list(opts) {
      if (paths) return paths.map(p => ({ path: p }));
      const out = [];
      const roots = opts.prefixes && opts.prefixes.length ? opts.prefixes : [''];
      for (const r of roots) await listFolder(r, out);
      return out;
    },
    async head(p, { fresh } = {}) {
      const res = await fetch(fresh ? `${publicUrl(p)}?v=${now()}` : publicUrl(p), { method: 'HEAD', cache: 'no-store' });
      if (res.status === 404 || res.status === 400) return null;
      if (!res.ok) throw new Error(`HEAD ${p}: ${res.status}`);
      return { size: Number(res.headers.get('content-length')), type: res.headers.get('content-type') || '' };
    },
    async download(p) {
      const res = await fetch(`${publicUrl(p)}?v=${now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`GET ${p}: ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
    async upload(p, bytes, { contentType, upsert, cacheControl }) {
      const res = await fetch(`${base}/storage/v1/object/${bucket}/${encodePath(p)}`, {
        method: 'POST',
        headers: { ...auth, 'content-type': contentType, 'cache-control': `max-age=${cacheControl || '31536000'}`, 'x-upsert': upsert ? 'true' : 'false' },
        body: bytes,
      });
      if (!res.ok) throw new Error(`upload ${p}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    },
    deflate: async bytes => new Uint8Array(zlib.deflateSync(bytes, { level: 9 })),
    inflate: async bytes => new Uint8Array(zlib.inflateSync(bytes)),
  };
}

// The browser snippet: the core (exports stripped) + a runner on the page's own
// Supabase client and the person's session.
export function browserSnippet({ apply = false } = {}) {
  const core = fs.readFileSync(path.join(HERE, 'recompress-core.mjs'), 'utf8').replace(/^export /gm, '');
  const runner = fs.readFileSync(path.join(HERE, 'recompress-browser-runner.js'), 'utf8');
  return `// FrameUp: shrink the heavy newsletter PNGs in place (generated by scripts/ops/recompress-public-images.mjs).
// Paste into the DevTools console of a signed-in FrameUp tab. Dry run unless OPTIONS.mode = 'apply'.
(async () => {
const OPTIONS = { mode: ${JSON.stringify(apply ? 'apply' : 'dry')}, maxWidth: 1200, minBytes: 600 * 1024, sinceDays: 60, paths: [], limit: 0 };
${core}
${runner}
})();
`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\nimport ')[0]); return; }
  if (args.snippet) { process.stdout.write(browserSnippet({ apply: args.apply })); return; }
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ACCESS_TOKEN;
  if (!url || !key) {
    console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY when you run this (or use --browser-snippet). This script never reads .env.');
    process.exit(2);
  }
  const paths = args.pathsFile ? fs.readFileSync(args.pathsFile, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean) : null;
  const io = restIo({ url, key, apikey: process.env.SUPABASE_ANON_KEY || key, paths });
  const options = { mode: args.mode, apply: args.apply, prefixes: args.prefixes };
  for (const k of ['maxWidth', 'minBytes', 'limit']) if (args[k]) options[k] = args[k];
  const report = await run(io, options, line => console.log(line));
  console.table(report.items.map(i => ({ path: i.path, status: i.status, before_kb: Math.round((i.before || 0) / 1024), after_kb: i.after ? Math.round(i.after / 1024) : '', method: i.method || '', psnr: i.psnr ?? '', size: i.to || '' })));
  if (args.json) fs.writeFileSync(args.json, JSON.stringify(report, null, 1));
  if (args.mode === 'dry') console.log('Dry run: nothing was written. Re-run with --yes to back up and replace these files.');
  if (report.errors.length) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(String(error.message || error)); process.exit(1); });
}
