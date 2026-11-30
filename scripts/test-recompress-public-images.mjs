#!/usr/bin/env node
// scripts/ops/recompress-public-images.mjs: codec, dry run (no writes), backups
// first, verify, permission stop, restore, and the browser snippet, all against a
// local mock of Supabase Storage. Never touches a real Supabase project.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import zlib from 'node:zlib';
import * as core from './ops/recompress-core.mjs';
import { restIo, parseArgs, browserSnippet, POLICIES } from './ops/recompress-public-images.mjs';

const deflate = async b => new Uint8Array(zlib.deflateSync(b, { level: 9 }));
const inflate = async b => new Uint8Array(zlib.inflateSync(b));
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };

// A photo-like test image: smooth gradients + soft blobs + a little noise.
function photo(width, height, { alpha = null } = {}) {
  const rgba = new Uint8Array(width * height * 4);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const blob = Math.exp(-(((x - width * 0.4) ** 2 + (y - height * 0.5) ** 2) / (2 * (width * 0.15) ** 2)));
    rgba[i] = Math.min(255, 40 + 180 * (x / width) + 30 * blob + rnd() * 6);
    rgba[i + 1] = Math.min(255, 60 + 120 * (y / height) + 80 * blob + rnd() * 6);
    rgba[i + 2] = Math.min(255, 120 + 100 * blob + rnd() * 6);
    rgba[i + 3] = alpha ? alpha(x, y) : 255;
  }
  return { width, height, rgba };
}

// --- codec ------------------------------------------------------------------
{
  const img = photo(64, 40);
  const png = await core.encodePngTruecolor(img, deflate);
  ok(core.isPng(png), 'truecolor PNG signature');
  const back = await core.decodePng(png, inflate);
  ok(back.width === 64 && back.height === 40 && Buffer.compare(Buffer.from(back.rgba), Buffer.from(img.rgba)) === 0, 'truecolor round trip is lossless');
  const q = core.quantize(img);
  const idx = await core.encodePngIndexed(q, deflate);
  const backIdx = await core.decodePng(idx, inflate);
  ok(Buffer.compare(Buffer.from(backIdx.rgba), Buffer.from(core.expandIndexed(q).rgba)) === 0, 'indexed round trip');
  ok(q.palette.length / 4 <= 256 && q.palette.length / 4 > 16, `palette uses many colours (${q.palette.length / 4})`);
  // Transparent pixels survive the palette (tRNS).
  const clear = photo(32, 32, { alpha: x => (x < 8 ? 0 : 255) });
  const qc = core.quantize(clear);
  const dc = await core.decodePng(await core.encodePngIndexed(qc, deflate), inflate);
  ok(dc.rgba[3] === 0 && dc.rgba[(8 * 4) + 3] === 255, 'transparent pixels stay transparent');
  // A PNG written by a real tool (repo asset) decodes.
  const asset = new Uint8Array(fs.readFileSync('listicle-type-1-preview.png'));
  const d = await core.decodePng(asset, inflate).catch(error => ({ error }));
  ok(d.error ? /unsupported/.test(d.error.message) : d.width > 0 && d.rgba.length === d.width * d.height * 4, 'decodes (or cleanly refuses) a real PNG');
}

// --- sizing and encoder choice ------------------------------------------------
{
  ok(JSON.stringify(core.targetSize(1920, 1280, 1200)) === JSON.stringify({ width: 1200, height: 800 }), '1920 -> 1200 wide');
  ok(JSON.stringify(core.targetSize(960, 640, 1200)) === JSON.stringify({ width: 960, height: 640 }), 'never upscaled');
  const big = photo(480, 320);
  const out = await core.reencode(big, { maxWidth: 240 }, deflate);
  ok(out.width === 240 && out.height === 160, 'scaled to the max width');
  ok(out.method === 'png-palette' && out.psnr >= core.DEFAULTS.minPsnr, `palette when visually lossless (psnr ${out.psnr})`);
  const strict = await core.reencode(big, { maxWidth: 240, minPsnr: 99 }, deflate);
  ok(strict.method === 'png-truecolor' && strict.paletteRejected, 'truecolor when the palette is not visually lossless');
  const soft = photo(64, 64, { alpha: x => x * 4 });
  ok((await core.reencode(soft, {}, deflate)).method === 'png-truecolor', 'soft alpha never goes to a palette');
  ok(core.eligible('2026/11/a.png') && !core.eligible('backup/2026/11/a.png') && !core.eligible('gen-assets/x.png') && !core.eligible('misc/a.png'), 'only dated link folders');
}

// --- mock Supabase Storage ----------------------------------------------------
const BASE = 'https://mock.supabase.test';
function mockStorage(files, { denyUpdate = false, failBackupHead = false } = {}) {
  const store = new Map(Object.entries(files));
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    calls.push({ method, path: u.pathname, upsert: init.headers?.['x-upsert'] });
    const pub = u.pathname.match(/^\/storage\/v1\/object\/public\/frameup-links\/(.+)$/);
    if (pub) {
      const p = decodeURIComponent(pub[1]);
      const f = store.get(p);
      if (!f || (failBackupHead && p.startsWith('backup/'))) return new Response('not found', { status: 400 });
      return new Response(method === 'HEAD' ? null : f.bytes, { status: 200, headers: { 'content-type': f.type, 'content-length': String(f.bytes.length) } });
    }
    if (u.pathname === '/storage/v1/object/list/frameup-links') {
      const { prefix } = JSON.parse(init.body);
      const names = new Map();
      for (const [p, f] of store) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        if (rest.includes('/')) names.set(rest.split('/')[0], { name: rest.split('/')[0], id: null });
        else names.set(rest, { name: rest, id: p, metadata: { size: f.bytes.length, mimetype: f.type } });
      }
      return new Response(JSON.stringify([...names.values()]), { status: 200 });
    }
    const up = u.pathname.match(/^\/storage\/v1\/object\/frameup-links\/(.+)$/);
    if (up && method === 'POST') {
      const p = decodeURIComponent(up[1]);
      const upsert = init.headers['x-upsert'] === 'true';
      if (store.has(p) && !upsert) return new Response('{"message":"The resource already exists"}', { status: 409 });
      if (store.has(p) && denyUpdate) return new Response('{"message":"new row violates row-level security policy"}', { status: 403 });
      store.set(p, { bytes: new Uint8Array(init.body), type: init.headers['content-type'], cache: init.headers['cache-control'] });
      return new Response('{}', { status: 200 });
    }
    return new Response('unexpected', { status: 500 });
  };
  const writes = () => calls.filter(c => c.method === 'POST' && c.path.startsWith('/storage/v1/object/frameup-links/'));
  return { store, calls, fetch, writes };
}

const heavy = await core.encodePngTruecolor(photo(1600, 1000), async b => new Uint8Array(zlib.deflateSync(b, { level: 0 })));
const files = () => ({
  '2026/11/she-got-game-four-photo-sequence-bqbi.png': { bytes: heavy, type: 'image/png' },
  '2026/11/small.png': { bytes: heavy.slice(0, 1000), type: 'image/png' },
  '2026/11/big.jpeg': { bytes: new Uint8Array(900 * 1024), type: 'image/jpeg' },
  'gen-assets/cutouts/x.png': { bytes: heavy, type: 'image/png' },
});
const KEY = 'test-key-not-real';
ok(heavy.length > 600 * 1024, `fixture is heavy (${Math.round(heavy.length / 1024)} KB)`);

// 1. Dry run: lists + estimates, makes NO writes.
{
  const m = mockStorage(files());
  const report = await core.run(restIo({ url: BASE, key: KEY, fetch: m.fetch }), { mode: 'dry' });
  ok(m.writes().length === 0, 'dry run makes no writes');
  ok(!m.calls.some(c => c.method === 'PUT' || c.method === 'DELETE'), 'dry run: no PUT / DELETE');
  ok(report.items.length === 1 && report.items[0].path === '2026/11/she-got-game-four-photo-sequence-bqbi.png', 'only the heavy dated PNG (not small, not JPEG, not gen-assets)');
  ok(report.items[0].status === 'would shrink' && report.items[0].to === '1200x750', 'scaled to 1200 wide in the estimate');
  ok(report.totals.after < report.totals.before / 3, `estimated saving (${report.summary})`);
  ok(m.store.get('2026/11/she-got-game-four-photo-sequence-bqbi.png').bytes === heavy, 'object untouched');
  ok(![...m.store.keys()].some(k => k.startsWith('backup/')), 'no backups in a dry run');
}

// 2. Apply: backup first, then replace at the same path + content type, then verify.
{
  const m = mockStorage(files());
  const report = await core.run(restIo({ url: BASE, key: KEY, fetch: m.fetch }), { mode: 'apply', probeOverwrite: true });
  const p = '2026/11/she-got-game-four-photo-sequence-bqbi.png';
  const order = m.writes().map(c => `${decodeURIComponent(c.path.replace('/storage/v1/object/frameup-links/', ''))}:${c.upsert}`);
  ok(order[0] === `backup/${p}:false`, 'backup written first, never as an overwrite');
  ok(order.at(-1) === `${p}:true`, 'then the original replaced in place');
  ok(Buffer.compare(Buffer.from(m.store.get(`backup/${p}`).bytes), Buffer.from(heavy)) === 0, 'backup holds the original bytes');
  const now = m.store.get(p);
  ok(now.type === 'image/png' && core.isPng(now.bytes) && now.bytes.length < heavy.length / 3, 'same path, still a PNG, much smaller');
  ok(now.cache === 'max-age=31536000', 'one-year cache on the replaced file');
  ok(report.items[0].status === 'shrunk' && report.errors.length === 0, 'verified');
  const decoded = await core.decodePng(now.bytes, inflate);
  ok(decoded.width === 1200 && decoded.height === 750, 'email width');
  // A second run finds nothing to do (the file is now small) and never touches the backup.
  const again = await core.run(restIo({ url: BASE, key: KEY, fetch: m.fetch }), { mode: 'apply' });
  ok(again.items.length === 0, 'idempotent');
  ok(Buffer.compare(Buffer.from(m.store.get(`backup/${p}`).bytes), Buffer.from(heavy)) === 0, 'backup still the original');

  // 3. Restore: dry run writes nothing; --yes puts the original back.
  const dryRestore = await core.run(restIo({ url: BASE, key: KEY, fetch: m.fetch }), { mode: 'restore' });
  ok(dryRestore.items.find(i => i.path === p)?.status === 'would restore', 'restore dry run');
  const writesBefore = m.writes().length;
  await core.run(restIo({ url: BASE, key: KEY, fetch: m.fetch }), { mode: 'restore', apply: true });
  ok(Buffer.compare(Buffer.from(m.store.get(p).bytes), Buffer.from(heavy)) === 0, 'restore puts the original back');
  ok(m.writes().length === writesBefore + 1, 'restore writes only the files with backups');
}

// 4. No UPDATE permission (browser session without the policy): stops before any original changes.
{
  const m = mockStorage(files(), { denyUpdate: true });
  const report = await core.run(restIo({ url: BASE, key: KEY, fetch: m.fetch }), { mode: 'apply', probeOverwrite: true });
  ok(report.stoppedOnPermission === true, 'stops on the permission error');
  ok(m.store.get('2026/11/she-got-game-four-photo-sequence-bqbi.png').bytes === heavy, 'original not replaced');
}

// 5. Backup can't be checked: the original is never replaced.
{
  const m = mockStorage(files(), { failBackupHead: true });
  const report = await core.run(restIo({ url: BASE, key: KEY, fetch: m.fetch }), { mode: 'apply' });
  ok(report.items[0].status === 'error' && /NOT replaced/.test(report.items[0].error), 'missing backup -> error');
  ok(m.store.get('2026/11/she-got-game-four-photo-sequence-bqbi.png').bytes === heavy, 'original kept');
}

// --- CLI ----------------------------------------------------------------------
{
  ok(parseArgs([]).mode === 'dry', 'dry run is the default');
  ok(parseArgs(['--yes']).mode === 'apply', '--yes applies');
  ok(parseArgs(['--restore']).mode === 'restore' && !parseArgs(['--restore']).apply, '--restore alone is a dry run');
  const src = fs.readFileSync('scripts/ops/recompress-public-images.mjs', 'utf8') + fs.readFileSync('scripts/ops/recompress-core.mjs', 'utf8') + fs.readFileSync('scripts/ops/recompress-browser-runner.js', 'utf8');
  ok(!/readFileSync\([^)]*\.env|dotenv|loadEnv/.test(src), 'never reads .env');
  ok(!/console\.(log|error|table)\([^)]*\bkey\b/.test(src), 'never prints keys');
  ok(/for update to authenticated/.test(POLICIES) && /for select to authenticated/.test(POLICIES) && /is_es_designer_admin/.test(POLICIES), 'policy draft for admins (not applied)');
  ok(!fs.readdirSync('supabase/migrations').some(f => /recompress|links_admin/.test(f)), 'no migration added');
}

// --- browser snippet: dry run in a fake signed-in tab -----------------------------
{
  const m = mockStorage(files());
  const uploads = [];
  const storeApi = {
    getPublicUrl: p => ({ data: { publicUrl: `${BASE}/storage/v1/object/public/frameup-links/${p.split('/').map(encodeURIComponent).join('/')}` } }),
    list: async () => ({ data: [], error: null }), // no SELECT policy today: empty listing
    upload: async (...a) => { uploads.push(a); return { error: null }; },
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { email: 'qa@essentiallysports.com' } } } }) },
    storage: { from: () => storeApi },
    from: table => {
      const q = { select: () => q, eq: () => q, gte: () => q, limit: async () => ({ data: table === 'frameup_usage_events' ? [{ meta: { file: '2026/11/she-got-game-four-photo-sequence-bqbi.png' } }, { meta: { file: '2026/11/big.jpeg' } }, { meta: {} }] : [], error: null }) };
      return q;
    },
  };
  let confirmed = 0;
  const window = { ESAuth: { ensureSupabaseReady: async () => true, getSupabaseClient: () => client }, confirm: () => { confirmed++; return false; } };
  const logs = [];
  const ctx = vm.createContext({ window, fetch: m.fetch, console: { log: (...a) => logs.push(a.join(' ')), table: () => {} }, Response, Blob, URL, CompressionStream, DecompressionStream, Uint8Array, Uint32Array, Int16Array, Float32Array, Float64Array, Math, JSON, Date, Promise, Map, Set, Number, String, Error, Infinity, Object, Array, Boolean });
  await vm.runInContext(browserSnippet(), ctx);
  for (let i = 0; i < 200 && !window.__recompressReport; i++) await new Promise(r => setTimeout(r, 50));
  const report = window.__recompressReport;
  ok(report && report.mode === 'dry', 'snippet runs a dry run by default');
  ok(uploads.length === 0 && m.writes().length === 0, 'snippet dry run makes no writes');
  ok(report.items.length === 1 && report.items[0].status === 'would shrink', 'found the heavy PNG through the usage log');
  ok(logs.some(l => /Dry run: nothing was written/.test(l)), 'says it was a dry run');
  // Apply mode asks first; cancelling writes nothing.
  const window2 = { ...window, __recompressReport: undefined };
  const ctx2 = vm.createContext({ ...ctx, window: window2 });
  await vm.runInContext(browserSnippet({ apply: true }), ctx2);
  for (let i = 0; i < 200 && !window2.__recompressReport; i++) await new Promise(r => setTimeout(r, 50));
  ok(confirmed === 1 && uploads.length === 0, 'apply asks once; cancel writes nothing');
}

console.log(`recompress public images: ${passed} checks passed`);
