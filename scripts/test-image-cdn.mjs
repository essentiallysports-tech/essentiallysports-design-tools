// /i/<path>: FrameUp's cached front for the public frameup-links bucket
// (netlify/functions/image-cdn.js + api/image-cdn.js + vercel.json rewrite),
// and the one helper that builds image links (frameup-image-url.js, off by default).
// Supabase is mocked: no network.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const root = new URL('..', import.meta.url);
const LINKS = require('../frameup-image-url.js');
const { handler, _test } = require('../netlify/functions/image-cdn.js');
const adapter = require('../api/image-cdn.js');

const SUPA = 'https://xtdusejokbhtjlmijdca.supabase.co/storage/v1/object/public/frameup-links/';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 0xff, 0xd9]);
const realFetch = globalThis.fetch;
let calls = [];
let reply = () => new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(JPEG.length), etag: '"abc123"', 'last-modified': 'Mon, 30 Nov 2026 10:00:00 GMT' } });
globalThis.fetch = async (url, options = {}) => {
  calls.push({ url: String(url), options });
  return reply(String(url), options);
};
const get = (p, extra = {}, method = 'GET', headers = {}) => handler({ httpMethod: method, headers, queryStringParameters: { __p: p, ...extra } });
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };

// ── 1. The helper: only FrameUp's own object names ──────────────────────────
for (const good of [
  '2026/11/bears-vs-packers-trivia.jpeg',
  '2026/11/bears-vs-packers-trivia-2.jpeg',
  '2026/01/newsletter-graphic-x7k2.png',
  '2026/12/a.jpg',
  '2026/12/a.webp',
  `gen-assets/${'a'.repeat(64)}.jpg`,
  `gen-assets/${'0f'.repeat(32)}.webp`,
  `gen-assets/cutouts/${'b'.repeat(40)}.png`,
]) ok(LINKS.isServablePath(good), `servable: ${good}`);
for (const bad of [
  '', '/2026/11/a.jpeg', '2026/13/a.jpeg', '2026/00/a.jpeg', '26/11/a.jpeg', '2026/11/A.jpeg', '2026/11/a.JPEG',
  '2026/11/a.svg', '2026/11/a.gif', '2026/11/a.html', '2026/11/a.jpeg.html', '2026/11/../../secret.png',
  '2026/11/sub/a.jpeg', '2026//11/a.jpeg', '2026/11/a b.jpeg', '2026/11/a%2e.jpeg', '2026/11/-a.jpeg',
  'gen-assets/abc.jpg', `gen-assets/${'a'.repeat(64)}.svg`, `gen-assets/cutouts/${'b'.repeat(40)}.jpg`,
  'other-bucket/2026/11/a.jpeg', 'frameup-links/2026/11/a.jpeg', 'https://evil.example/a.png',
  `2026/11/${'a'.repeat(200)}.png`,
]) ok(!LINKS.isServablePath(bad), `not servable: ${bad}`);

// Off by default: '' = the caller uses Supabase's URL, exactly as before.
ok(LINKS.DEFAULT_BASE === '', 'browser default is off');
ok(LINKS.publicImageUrl('2026/11/bears-trivia.jpeg', { env: {} }) === '', 'no base -> Supabase URL');
// One config value points every new link at a CDN (FrameUp route, Bunny, CloudFront).
ok(LINKS.publicImageUrl('2026/11/bears-trivia.jpeg', { env: { FRAMEUP_IMAGE_BASE: LINKS.FRAMEUP_ROUTE_BASE } }) === 'https://frameup.essentiallysports.com/i/2026/11/bears-trivia.jpeg', 'FrameUp route base');
ok(LINKS.publicImageUrl('2026/11/a.jpeg', { env: { FRAMEUP_IMAGE_BASE: 'https://es-frameup.b-cdn.net/' } }) === 'https://es-frameup.b-cdn.net/2026/11/a.jpeg', 'Bunny base');
ok(LINKS.publicImageUrl('../x.png', { env: { FRAMEUP_IMAGE_BASE: 'https://cdn.example' } }) === '', 'unknown path -> Supabase URL');
for (const badBase of ['http://cdn.example', 'javascript:alert(1)', 'https://cdn.example/?q=1', ' ']) {
  ok(LINKS.publicImageUrl('2026/11/a.jpeg', { env: { FRAMEUP_IMAGE_BASE: badBase } }) === '', `bad base ignored: ${badBase}`);
}

// Browser build of the helper (window global).
{
  const src = readFileSync(new URL('frameup-image-url.js', root), 'utf8');
  const win = {};
  vm.runInNewContext(src, { self: win });
  ok(win.FrameUpImageUrl.publicImageUrl('2026/11/a.jpeg') === '', 'browser: off by default');
  win.FRAMEUP_IMAGE_BASE = 'https://frameup.essentiallysports.com/i';
  ok(win.FrameUpImageUrl.publicImageUrl('2026/11/a.jpeg') === 'https://frameup.essentiallysports.com/i/2026/11/a.jpeg', 'browser: base switch');
}

// ── 2. Route: OFF unless FRAMEUP_IMAGE_ROUTE=on ─────────────────────────────
{
  delete process.env.FRAMEUP_IMAGE_ROUTE;
  calls = [];
  const off = await get('2026/11/bears-trivia.jpeg');
  ok(off.statusCode === 404 && off.headers['Cache-Control'] === 'no-store', 'route off: 404, never cached');
  ok(calls.length === 0, 'route off: Supabase never called');
  process.env.FRAMEUP_IMAGE_ROUTE = 'on';
}

// Allowed path -> bytes, year-long caching, type, ETag.
{
  calls = [];
  const res = await get('2026/11/bears-trivia.jpeg');
  ok(res.statusCode === 200, 'served');
  ok(calls.length === 1 && calls[0].url === `${SUPA}2026/11/bears-trivia.jpeg`, 'one fixed upstream URL, no query');
  ok(!calls[0].options.headers?.Authorization && !calls[0].options.headers?.apikey, 'no credentials sent upstream');
  ok(res.isBase64Encoded && Buffer.from(res.body, 'base64').equals(JPEG), 'bytes passed through');
  ok(res.headers['Content-Type'] === 'image/jpeg', 'content type');
  ok(res.headers['Content-Length'] === String(JPEG.length), 'content length');
  for (const name of ['Cache-Control', 'CDN-Cache-Control', 'Vercel-CDN-Cache-Control']) {
    ok(res.headers[name] === 'public, max-age=31536000, immutable', `${name} is a year, immutable`);
  }
  ok(res.headers.ETag === '"abc123"', 'upstream ETag kept');
  ok(res.headers['Last-Modified'], 'last-modified kept');
  ok(res.headers['Access-Control-Allow-Origin'] === '*', 'CORS for canvas use');
  ok(!Object.keys(res.headers).some(k => /set-cookie/i.test(k)), 'no cookies (would stop edge caching)');
}
// ETag computed when upstream has none; If-None-Match -> 304.
{
  reply = () => new Response(JPEG, { status: 200, headers: { 'content-type': 'image/png' } });
  const res = await get('2026/11/a.png');
  ok(/^"[a-f0-9]{40}"$/.test(res.headers.ETag), 'computed ETag');
  ok(res.headers['Content-Type'] === 'image/png', 'png type');
  const again = await get('2026/11/a.png', {}, 'GET', { 'If-None-Match': res.headers.ETag });
  ok(again.statusCode === 304 && !again.body, '304 on matching ETag');
  ok(again.headers['Cache-Control'].includes('immutable'), '304 keeps cache headers');
}
// HEAD works; utm_* tags are ignored (never forwarded).
{
  reply = () => new Response(JPEG, { status: 200, headers: { 'content-type': 'image/webp' } });
  calls = [];
  const head = await get('2026/11/a.webp', {}, 'HEAD');
  ok(head.statusCode === 200 && head.headers['Content-Type'] === 'image/webp', 'HEAD');
  const utm = await get('2026/11/a.webp', { utm_source: 'frameup', utm_medium: 'newsletter', utm_campaign: 'x' });
  ok(utm.statusCode === 200, 'UTM-tagged link still served');
  ok(calls.every(c => !c.url.includes('?') && !c.url.includes('utm')), 'query never forwarded');
}

// ── 3. Route: rejected requests are 404, without touching Supabase ──────────
{
  calls = [];
  const rejected = [
    await get('2026/11/../../x.png'),
    await get('2026/11/a.svg'),
    await get('other/a.png'),
    await get('2026/11/a.png', { download: '1' }),
    await get('2026/11/a.png', { width: '100' }),
    await get('2026/11/a.png', { token: 'x' }),
    await handler({ httpMethod: 'GET', queryStringParameters: { __p: ['2026/11/a.png', '2026/11/b.png'] } }),
    await handler({ httpMethod: 'GET', queryStringParameters: {} }),
    await handler({ httpMethod: 'GET' }),
    await get('2026%2F11%2F..%2F..%2Fx.png'),
  ];
  rejected.forEach((res, i) => ok(res.statusCode === 404, `rejected #${i} is 404`));
  ok(calls.length === 0, 'Supabase never called for a rejected request');
  const post = await get('2026/11/a.png', {}, 'POST');
  ok(post.statusCode === 405 && post.headers.Allow === 'GET, HEAD', 'POST refused');
}
// Upstream not found / wrong type / error.
{
  reply = () => new Response('{"error":"not_found"}', { status: 400, headers: { 'content-type': 'application/json' } });
  const missing = await get('2026/11/missing.png');
  ok(missing.statusCode === 404 && /s-maxage=60/.test(missing.headers['Cache-Control']), 'missing object: short-cached 404');
  reply = () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } });
  ok((await get('2026/11/a.png')).statusCode === 404, 'non-image content type -> 404');
  reply = () => new Response('<svg/>', { status: 200, headers: { 'content-type': 'image/svg+xml' } });
  ok((await get('2026/11/a.png')).statusCode === 404, 'svg content type -> 404');
  reply = () => new Response('oops', { status: 503 });
  const down = await get('2026/11/a.png');
  ok(down.statusCode === 502 && down.headers['Cache-Control'] === 'no-store', 'Supabase down: 502, never cached');
  reply = () => { throw new Error('timeout'); };
  ok((await get('2026/11/a.png')).statusCode === 502, 'fetch error: 502');
}
// Size cap: declared or streamed over the cap -> redirect to the Supabase URL (never cached bytes).
{
  const big = Buffer.alloc(_test.MAX_BYTES + 1, 1);
  reply = () => new Response(big, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(big.length) } });
  const declared = await get('2026/11/huge.png');
  ok(declared.statusCode === 302 && declared.headers.Location === `${SUPA}2026/11/huge.png`, 'declared too big -> Supabase redirect');
  reply = () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(big)); c.close(); } }), { status: 200, headers: { 'content-type': 'image/png' } });
  const streamed = await get('2026/11/huge.png');
  ok(streamed.statusCode === 302, 'streamed too big -> Supabase redirect');
  ok(_test.MAX_BYTES <= 4.5 * 1024 * 1024, 'cap under the Vercel 4.5 MB response limit');
}

// ── 4. Vercel adapter sends binary bytes and headers ────────────────────────
{
  reply = () => new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  const res = { headers: {}, statusCode: 0, payload: null, setHeader(n, v) { this.headers[n.toLowerCase()] = v; }, status(c) { this.statusCode = c; return this; }, send(p) { this.payload = p; return this; } };
  await adapter({ method: 'GET', headers: {}, query: { __p: '2026/11/a.jpeg' } }, res);
  ok(res.statusCode === 200 && Buffer.isBuffer(res.payload) && res.payload.equals(JPEG), 'adapter sends a Buffer');
  ok(res.headers['vercel-cdn-cache-control'].includes('31536000'), 'adapter keeps edge cache header');
}

// ── 5. vercel.json: /i/* rewrites to the function ───────────────────────────
{
  const config = JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8'));
  const rule = (config.rewrites || []).find(r => r.source === '/i/:path*');
  ok(rule && rule.destination === '/api/image-cdn?__p=:path*', 'rewrite /i/:path* -> /api/image-cdn');
  ok(config.functions['api/image-cdn.js'], 'function listed');
}

// ── 6. Upload URLs go through the one helper; default stays Supabase ────────
{
  const html = readFileSync(new URL('index.html', root), 'utf8');
  ok(/<script src="frameup-image-url\.js\?v=[\w.-]+"><\/script>/.test(html), 'index.html loads the helper');
  const line = html.split('\n').find(l => l.includes('const publicUrl =') && l.includes('FRAMEUP_LINKS_BUCKET'));
  ok(line && /FrameUpImageUrl\?\.publicImageUrl\?\.\(path\)\s*\|\|\s*client\.storage\.from\(FRAMEUP_LINKS_BUCKET\)\.getPublicUrl/.test(line), 'Copy link: helper first, Supabase URL when it says no');

  process.env.SUPABASE_URL = 'https://xtdusejokbhtjlmijdca.supabase.co';
  delete process.env.FRAMEUP_IMAGE_BASE;
  const svc = require('../netlify/functions/_asset-service.js');
  const path = `gen-assets/${'c'.repeat(64)}.jpg`;
  ok(svc._test.publicUrl(path) === `${SUPA}${path}`, 'gen-assets: Supabase URL by default');
  ok(!svc._test.referenceAllowed(`https://frameup.essentiallysports.com/i/${path}`), 'no base: a CDN URL is not ours');
  process.env.FRAMEUP_IMAGE_BASE = LINKS.FRAMEUP_ROUTE_BASE;
  ok(svc._test.publicUrl(path) === `https://frameup.essentiallysports.com/i/${path}`, 'gen-assets: configured base');
  ok(svc._test.storageUrl(path) === `${SUPA}${path}`, 'existence check / upload stay on Supabase');
  ok(svc._test.referenceAllowed(`https://frameup.essentiallysports.com/i/${path}`), 'style transfer from a CDN background');
  ok(svc._test.referenceAllowed(`${SUPA}${path}`), 'style transfer from a Supabase background');
  ok(!svc._test.referenceAllowed('https://frameup.essentiallysports.com/i/2026/11/a.jpeg'), 'never from a Copy-link image');
  delete process.env.FRAMEUP_IMAGE_BASE;
}

globalThis.fetch = realFetch;
console.log(`test-image-cdn: ${passed} checks passed`);
