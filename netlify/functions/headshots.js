'use strict';
// GET /api/headshots?name=Steph%20Curry[&team=Warriors][&league=nba]
//   -> { ok, best: { name, team, league, url, thumbUrl, proxyUrl, credit, source, teamColors, transparent },
//        alternates: [...], source: 'index' | 'espn-live', credit }
// GET /api/headshots?img=<headshot URL>
//   -> the image bytes, for sources whose CDN sends no CORS header (NHL), so a canvas can use them.
//
// Lookups need a signed-in ES session (the table's RLS: ES staff read). Their answers are cached in
// the browser (private, 1 h) and per instance; they are small JSON (~1-2 KB). A shared edge cache is
// not used for them because the answer is behind a login and must not be served to anyone else.
// Image bytes ARE edge-cached (30 days, public): they are public pictures from an allow-list of
// headshot paths (_headshots.js IMAGE_SOURCES), never an open proxy. ESPN and MLB headshots send
// CORS *, so the API hands out their CDN URL directly and FrameUp serves no bytes for them.
// Supabase Storage is never involved (the index stores URLs only).
const H = require('./_headshots.js');
const { verifyEsUser, bearerToken } = require('./_supabase-auth.js');

const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const IMAGE_CACHE = 'public, max-age=86400, stale-while-revalidate=604800';
const IMAGE_EDGE_CACHE = 'public, max-age=2592000, stale-while-revalidate=604800';
const LOOKUP_CACHE = 'private, max-age=3600';
const LIMIT_PER_MIN = 60;
const HITS = new Map();

function json(statusCode, body, cache = 'no-store') {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': cache, 'Access-Control-Allow-Origin': '*', Vary: 'Origin, Authorization' },
    body: JSON.stringify(body),
  };
}
function plain(statusCode, text, cache) {
  return {
    statusCode,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': cache, 'CDN-Cache-Control': cache, 'Vercel-CDN-Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' },
    body: text,
  };
}

function limited(key, now) {
  const recent = (HITS.get(key) || []).filter(t => now - t < 60000);
  if (recent.length >= LIMIT_PER_MIN) { HITS.set(key, recent); return true; }
  recent.push(now);
  HITS.set(key, recent);
  if (HITS.size > 2000) HITS.delete(HITS.keys().next().value);
  return false;
}

async function proxyImage(url, fetchImpl = fetch) {
  if (!H.imageSourceOf(url) || !H.enabledSources().has(H.imageSourceOf(url))) return plain(404, 'Not found', 'public, max-age=3600, s-maxage=86400');
  let response;
  try {
    // A redirect means "no photo" (NHL sends its generic silhouette that way): not followed.
    response = await fetchImpl(url, { method: 'GET', redirect: 'manual', credentials: 'omit', headers: { 'User-Agent': H.UA, Accept: 'image/png,image/webp,image/jpeg;q=0.9' }, signal: AbortSignal.timeout(8000) });
  } catch (error) {
    return plain(502, 'Image temporarily unavailable', 'no-store');
  }
  if (response.status >= 300 && response.status < 400) return plain(404, 'No headshot', 'public, max-age=86400');
  if (response.status === 404 || response.status === 410) return plain(404, 'No headshot', 'public, max-age=86400');
  if (!response.ok) return plain(502, 'Image temporarily unavailable', 'no-store');
  const type = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES.has(type)) return plain(404, 'Not an image', 'public, max-age=3600');
  if (Number(response.headers.get('content-length') || 0) > MAX_BYTES) return plain(413, 'Too large', 'no-store');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_BYTES) return plain(413, 'Too large', 'no-store');
  return {
    statusCode: 200,
    headers: {
      'Content-Type': type,
      'Cache-Control': IMAGE_CACHE,
      'CDN-Cache-Control': IMAGE_EDGE_CACHE,
      'Vercel-CDN-Cache-Control': IMAGE_EDGE_CACHE,
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
    body: buffer.toString('base64'),
    isBase64Encoded: true,
  };
}

async function handle(event, ctx = {}) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' }, body: '' };
  }
  if (!['GET', 'HEAD'].includes(event.httpMethod)) return json(405, { ok: false, error: 'Method not allowed.' });
  const q = event.queryStringParameters || {};
  if (typeof q.img === 'string') return proxyImage(q.img, ctx.fetchImpl);

  const verify = ctx.verifyEsUser || verifyEsUser;
  const auth = await verify(event);
  if (!auth.ok) return json(auth.statusCode || 401, { ok: false, error: auth.error });
  const now = (ctx.now || Date.now)();
  if (limited(auth.user?.email || 'anon', now)) return json(429, { ok: false, reason: 'limit', error: 'Too many headshot searches this minute.' });

  const name = String(q.name || q.q || '').slice(0, 120).trim();
  if (!name) return json(400, { ok: false, reason: 'bad-query', error: 'Type a player name.' });
  const result = await H.findHeadshot(name, {
    team: String(q.team || '').slice(0, 80),
    league: String(q.league || '').slice(0, 40).toLowerCase(),
    token: bearerToken(event.headers),
    ctx,
  });
  if (!result.ok) {
    const status = result.reason === 'not-found' ? 404 : (result.reason === 'bad-query' ? 400 : 502);
    return json(status, result, status === 404 ? 'private, max-age=600' : 'no-store');
  }
  return json(200, result, LOOKUP_CACHE);
}

exports.handler = event => handle(event);
exports._test = { handle, proxyImage, IMAGE_CACHE, IMAGE_EDGE_CACHE, LOOKUP_CACHE, HITS };
