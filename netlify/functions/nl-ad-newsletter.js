'use strict';
// NL Ad Mockups: a real, recent beehiiv issue to show the partner's ad in.
// Read only: lists posts and reads their email HTML; never changes beehiiv.
//
//   GET /api/nl-ad-newsletter?publication=<FrameUp newsletter id>
//       -> { ok, newsletter, issues: [{ id, title, date, number, edition, url }] }
//          edition: 'lite' (the daily series) or 'destination' (an issue whose
//          "Edition #" number belongs to a smaller, separate series, e.g. Golf's
//          weekly Monday Brief #367 next to the daily #599).
//   GET /api/nl-ad-newsletter?publication=<id>&issue=<beehiiv post id>
//       -> { ok, issue, html }   the issue's email HTML, cleaned (no scripts,
//          no event handlers, no links, no merge tags).
//
// Any signed-in ES user. Env (server only): BEEHIIV_API_KEY.
const { verifyEsUser } = require('./_supabase-auth.js');

const API = 'https://api.beehiiv.com/v2';
const CACHE_MS = 10 * 60 * 1000;
const LIST_LIMIT = 30; // posts asked for
const ISSUES_SHOWN = 18; // newest issues read in full (for their edition number)
const SERIES_GAP = 40; // edition numbers further apart than this are a separate series

// FrameUp newsletter id (NEWSLETTER_BRANDS / NLPuzzleRender.PUBLICATIONS) -> beehiiv publication name.
const BEEHIIV_NAMES = Object.freeze({
  essentiallysports: 'EssentiallySports Daily',
  'es-daily-morning': 'EssentiallySports Daily',
  'es-daily-evening-send': 'EssentiallySports Daily',
  'essentially-cfb': 'Essentially CFB',
  'essentially-dunk': 'Essentially Dunk',
  'essentially-golf': 'Essentially Golf',
  'es-golf-evening': 'Essentially Golf',
  'inside-talks': 'EssentiallySports Inside Talks',
  'lucky-dog-on-track': 'Lucky Dog on Track',
  'she-got-game': 'Essentially W',
  'essentially-w-ncaa': 'Essentially W',
  'break-point': 'Break Point',
  'buckeye-daily': 'Buckeye Daily',
  'steelers-huddle': 'The Huddle',
  'the-huddle': 'The Huddle',
  'chiefs-huddle': 'Chiefs Huddle',
  'cowboys-huddle': 'Cowboys Huddle',
  'essentially-mma': 'Essentially MMA',
  'essentially-athletics': 'Essentially Athletics',
});

const cache = new Map();
function cached(key, make) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = Promise.resolve().then(make);
  cache.set(key, { until: Date.now() + CACHE_MS, value });
  value.catch(() => cache.delete(key));
  return value;
}

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  };
}

const apiKey = () => String(process.env.BEEHIIV_API_KEY || '').trim();

async function beehiiv(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(API + path, { headers: { Authorization: `Bearer ${apiKey()}`, Accept: 'application/json' } });
    if (response.status === 429 && attempt < 2) { await new Promise(r => setTimeout(r, 800 * (attempt + 1))); continue; }
    if (!response.ok) {
      const error = new Error(`beehiiv ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }
  throw new Error('beehiiv busy');
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

function publicationFor(newsletterId) {
  const name = BEEHIIV_NAMES[newsletterId];
  if (!name) return Promise.resolve(null);
  return cached('pubs', async () => (await beehiiv('/publications?limit=100')).data || [])
    .then(pubs => pubs.find(p => String(p.name).trim().toLowerCase() === name.toLowerCase()) || null);
}

const plainText = html => String(html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ');
function editionNumber(html) {
  const m = plainText(html).match(/Edition\s*#\s*(\d{1,6})/i);
  return m ? Number(m[1]) : null;
}

// Daily (Lite) issues share one running number; Destination has its own,
// smaller series. Group the numbers into runs; the run with the most issues
// is Lite, the rest Destination. No numbers -> all Lite.
function classify(issues) {
  const numbered = issues.filter(i => Number.isFinite(i.number)).sort((a, b) => a.number - b.number);
  const runs = [];
  for (const issue of numbered) {
    const run = runs[runs.length - 1];
    if (run && issue.number - run[run.length - 1].number <= SERIES_GAP) run.push(issue);
    else runs.push([issue]);
  }
  const main = runs.reduce((best, run) => (run.length > (best?.length || 0) ? run : best), null);
  return issues.map(i => ({ ...i, edition: !Number.isFinite(i.number) || !main || main.includes(i) ? 'lite' : 'destination' }));
}

// Make the email safe and quiet to show inside FrameUp (the page also shows
// it in a sandboxed frame with scripts off).
function cleanEmail(html) {
  return String(html || '')
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<(iframe|object|embed|form|frame|frameset|applet)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(iframe|object|embed|form|frame|base|meta\s+http-equiv)[^>]*>/gi, '')
    .replace(/<link\b[^>]*>/gi, tag => (/rel\s*=\s*["']?stylesheet/i.test(tag) && /href\s*=\s*["']https:\/\/fonts\.googleapis\.com\//i.test(tag) ? tag : ''))
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(<a\b[^>]*?)\s+href\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
    .replace(/(src|style)\s*=\s*("[^"]*javascript:[^"]*"|'[^']*javascript:[^']*')/gi, '')
    .replace(/\{\{[^{}]{0,120}\}\}/g, '')
    .replace(/width=1920,height=3840/g, 'width=1280,height=2560');
}

const SKIP_TITLE = /no clicks|\btest\b/i;

async function listIssues(newsletterId) {
  const pub = await publicationFor(newsletterId);
  if (!pub) return null;
  return cached(`issues:${pub.id}`, async () => {
    const posts = (await beehiiv(`/publications/${pub.id}/posts?limit=${LIST_LIMIT}&status=confirmed&order_by=publish_date&direction=desc`)).data || [];
    const seen = new Set();
    const picked = posts.filter(p => {
      if (!p?.id || SKIP_TITLE.test(p.title || '') || p.platform === 'web') return false;
      const key = `${String(p.title || '').trim().toLowerCase()}|${String(p.publish_date || '').slice(0, 5)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, ISSUES_SHOWN);
    const issues = await mapLimit(picked, 6, async post => {
      const html = await issueHtml(pub.id, post.id);
      return {
        id: post.id,
        title: String(post.title || '').trim(),
        date: post.publish_date ? new Date(post.publish_date * 1000).toISOString() : null,
        number: editionNumber(html),
        url: post.web_url || '',
      };
    });
    return { newsletter: pub.name, publicationId: pub.id, issues: classify(issues) };
  });
}

function issueHtml(publicationId, postId) {
  return cached(`html:${postId}`, async () => {
    const post = (await beehiiv(`/publications/${publicationId}/posts/${encodeURIComponent(postId)}?expand=free_email_content`)).data;
    return cleanEmail(post?.content?.free?.email || '');
  });
}

exports.BEEHIIV_NAMES = BEEHIIV_NAMES;
exports.classify = classify;
exports.cleanEmail = cleanEmail;
exports.editionNumber = editionNumber;
exports.listIssues = listIssues;
exports.issueHtml = issueHtml;
exports._clearCache = () => cache.clear();

exports.handler = async function handler(event = {}) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: { 'Access-Control-Allow-Methods': 'GET, OPTIONS' }, body: '' };
  if (event.httpMethod !== 'GET') return json(405, { ok: false, error: 'Method not allowed.' });

  const auth = await verifyEsUser(event);
  if (!auth.ok) return json(auth.statusCode, { ok: false, error: auth.error });
  if (!apiKey()) return json(503, { ok: false, configured: false, error: "Beehiiv isn't connected yet." });

  const query = event.queryStringParameters || {};
  const newsletterId = String(query.publication || '');
  const issueId = String(query.issue || '');
  if (!/^[a-z0-9-]{2,40}$/.test(newsletterId)) return json(400, { ok: false, error: 'Pick a newsletter.' });
  if (issueId && !/^post_[A-Za-z0-9-]{1,80}$/.test(issueId)) return json(400, { ok: false, error: 'Unknown issue.' });

  try {
    const list = await listIssues(newsletterId);
    if (!list) return json(404, { ok: false, error: "This newsletter isn't on beehiiv." });
    if (!issueId) return json(200, { ok: true, newsletter: list.newsletter, issues: list.issues });
    const issue = list.issues.find(i => i.id === issueId);
    if (!issue) return json(404, { ok: false, error: 'That issue is no longer in the recent list.' });
    const html = await issueHtml(list.publicationId, issueId);
    return json(200, { ok: true, issue, html });
  } catch (error) {
    console.error('nl-ad-newsletter', error.status || '', error.message);
    if (error.status === 401 || error.status === 403) return json(503, { ok: false, configured: false, error: "Beehiiv isn't connected yet." });
    return json(502, { ok: false, error: "Beehiiv didn't answer. Try again in a minute." });
  }
};
