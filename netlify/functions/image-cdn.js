// GET /i/<path>: FrameUp's cached front for the public `frameup-links` bucket.
//
// Why: newsletter images used to be embedded straight from Supabase public
// storage, so every email open was a Supabase egress hit. Served from here,
// Vercel's edge keeps each image for a year (object names are unique and
// never overwritten), so Supabase sees about one fetch per edge region per image.
//
// vercel.json rewrites /i/:path* to /api/image-cdn?__p=:path* (api/image-cdn.js adapter).
//
// OFF by default (2026-11-30, coordinator: Vercel CDN egress may cost 5-12x
// Supabase's cached egress per GB, and Vercel's terms may exclude media-heavy
// CDN use). It answers 404 (never cached) unless env FRAMEUP_IMAGE_ROUTE=on.
// Links only point here when FRAMEUP_IMAGE_BASE / frameup-image-url.js says so.
//
// Not an open proxy:
//   - one fixed upstream: <SUPABASE_URL>/storage/v1/object/public/frameup-links/<path>;
//   - only the object names FrameUp writes (frameup-image-url.js PATTERNS), else 404;
//   - no query string is ever forwarded; utm_* tags (the UTM toggle) are ignored, any other key is a 404;
//   - only image/jpeg, image/png, image/webp come back, else 404;
//   - at most MAX_BYTES (Vercel functions can't return more than 4.5 MB); a bigger
//     object is a redirect to its Supabase URL, so the image still shows;
//   - GET and HEAD only; no auth (these objects are already public).
const crypto = require('crypto');
const { authConfig } = require('./_supabase-auth.js');
const LINKS = require('../../frameup-image-url.js');

const MAX_BYTES = 4 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 8000;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const YEAR = 'public, max-age=31536000, immutable';
// Query keys that may ride along (ignored): the internal rewrite param and UTM tags.
const ALLOWED_QUERY = /^(?:__p|utm_(?:source|medium|campaign|content|term|id))$/;

function plain(statusCode, text, cache) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': cache,
      // Rejected names never become valid; the edge may keep the 404 too.
      'CDN-Cache-Control': cache,
      'Vercel-CDN-Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
    },
    body: text,
  };
}
const notFound = (cache = 'public, max-age=3600, s-maxage=86400') => plain(404, 'Not found', cache);

function routeOn(env = process.env) {
  return String(env.FRAMEUP_IMAGE_ROUTE || '').toLowerCase() === 'on';
}

function upstreamUrl(path) {
  return `${authConfig().url}/storage/v1/object/public/${LINKS.BUCKET}/${path}`;
}

// The object path from the rewrite, or '' when the request isn't one we serve.
function requestedPath(query) {
  const q = query || {};
  for (const key of Object.keys(q)) {
    if (!ALLOWED_QUERY.test(key)) return '';
  }
  const raw = q.__p;
  if (typeof raw !== 'string') return ''; // missing, or repeated (an array)
  let path = raw;
  try { path = decodeURIComponent(raw); } catch { return ''; }
  path = path.replace(/^\/+/, '');
  return LINKS.isServablePath(path) ? path : '';
}

async function readCapped(response, cap) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buffer = Buffer.from(await response.arrayBuffer());
    return buffer.length > cap ? null : buffer;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      try { await reader.cancel(); } catch { /* ignore */ }
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function header(headers, name) {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === wanted) return Array.isArray(value) ? value[0] : value;
  }
  return '';
}

async function handler(event = {}) {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    const refused = plain(405, 'Method not allowed', 'no-store');
    refused.headers.Allow = 'GET, HEAD';
    return refused;
  }
  if (!routeOn()) return notFound('no-store');
  const path = requestedPath(event.queryStringParameters);
  if (!path) return notFound();

  const source = upstreamUrl(path);
  let response;
  try {
    response = await fetch(source, {
      method: 'GET',
      headers: { Accept: 'image/webp,image/png,image/jpeg' },
      redirect: 'follow',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return plain(502, 'Image temporarily unavailable', 'no-store');
  }
  if (response.status === 404 || response.status === 400) {
    // Supabase answers 400 "Object not found" for a missing public object.
    return notFound('public, max-age=60, s-maxage=60');
  }
  if (!response.ok) return plain(502, 'Image temporarily unavailable', 'no-store');

  const type = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES.has(type)) return notFound('public, max-age=60, s-maxage=300');

  const tooBig = () => ({
    statusCode: 302,
    headers: { Location: source, 'Cache-Control': 'public, max-age=3600', 'CDN-Cache-Control': 'public, max-age=86400', 'Vercel-CDN-Cache-Control': 'public, max-age=86400' },
    body: '',
  });
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_BYTES) {
    try { await response.body?.cancel?.(); } catch { /* ignore */ }
    return tooBig();
  }
  const bytes = await readCapped(response, MAX_BYTES).catch(() => undefined);
  if (bytes === undefined) return plain(502, 'Image temporarily unavailable', 'no-store');
  if (bytes === null) return tooBig();

  const etag = response.headers.get('etag') || `"${crypto.createHash('sha1').update(bytes).digest('hex')}"`;
  const headers = {
    'Content-Type': type,
    'Content-Length': String(bytes.length),
    // Browsers and email proxies: a year, never revalidate (names are immutable).
    'Cache-Control': YEAR,
    // Vercel's edge (and any CDN in front): a year too.
    'CDN-Cache-Control': YEAR,
    'Vercel-CDN-Cache-Control': YEAR,
    ETag: etag,
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
  };
  const lastModified = response.headers.get('last-modified');
  if (lastModified) headers['Last-Modified'] = lastModified;

  const ifNoneMatch = header(event.headers, 'if-none-match');
  if (ifNoneMatch && ifNoneMatch.split(',').map(s => s.trim()).includes(etag)) {
    const { 'Content-Length': _omit, ...rest } = headers;
    return { statusCode: 304, headers: rest, body: '' };
  }
  // HEAD gets the same answer; the HTTP layer drops the body.
  return { statusCode: 200, headers, body: bytes.toString('base64'), isBase64Encoded: true };
}

module.exports = { handler, _test: { requestedPath, upstreamUrl, routeOn, MAX_BYTES, ALLOWED_QUERY } };
