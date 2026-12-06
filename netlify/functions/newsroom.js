'use strict';
// Newsroom in FrameUp (phase 1, admins only, nothing outward-facing).
//
// GET /api/newsroom         the ES newspaper feed for the Newsroom page: stories,
//                           ES fan pages, the API's own per-page picks and a
//                           per-page ranking. No AI on read.
// GET /api/newsroom?fresh=1 refetch upstream (only when the copy is over 60 s old).
// GET /api/newsroom?diag=1  admins: which env var NAMES matched and how the last
//                           fetch went. Names, forms, the feed HOST (on
//                           purpose, the spec asks for it) and codes only:
//                           never a value, a key or the full URL.
// POST /api/newsroom        { mode:'editor', page, edition } on an explicit click:
//                           one capped, cached AI pass that writes card copy for
//                           the page's top 6 stories without an API pick. Every
//                           number and quote must be in that story's own data.
//
// Gates, in order: OPTIONS -> 204; FRAMEUP_NEWSROOM=off -> 404; a signed-in ES
// user (verifyEsUser); a dashboard admin (is_es_designer_admin(), fails closed).
//
// Caching: data replies are `private, max-age=60`, never public or s-maxage:
// the reply sits behind the auth and admin checks, so a CDN copy could reach
// non-admins (a deliberate difference from Trends; the owner should know).
// Errors, diag and the not-configured state are no-store. In memory: fresh 5
// min; up to 30 min old it is served at once while one shared rebuild runs;
// fresh=1 refetches only data older than 60 s.
//
// Env (the owner put the ES newspaper API in Vercel as "NEWSPAPER_APi"):
// resolveEnv() tries NEWSPAPER_APi first (exact case), then NEWSPAPER_API,
// then a few fixed URL/key pairs. A value may be a URL, a key or JSON {url, key}.
// A key only goes to the URL of its own source (same JSON value or fixed pair),
// with one auth header; it is never logged or echoed.
// Feed text is untrusted: every string is stripped of tags and control
// characters and capped, links must be https, photos must be on an ES photo
// host, colours must be #RRGGBB.

const crypto = require('node:crypto');
const { verifyEsUser, bearerToken, authConfig } = require('./_supabase-auth.js');
const gateway = require('./_ai-gateway.js');
const AIX = require('./_ai-tools-context.js');
const sharedCache = require('./_ai-shared-cache.js');
const { PHOTO_HOSTS } = require('./_trend-context.js');
const { captionFor } = require('../../newsroom-caption.js');

const { withAiMode, featureDisabled, gatewayConfigured, aiSpendGate, freeModeGate, userOverHourlyLimit, featureOffMessage, freeModeNotice } = gateway;

// ─── Settings ───────────────────────────────────────────────────────────────
const FEATURE = 'newsroom-editor';
const FRESH_MS = 5 * 60 * 1000;
const STALE_MAX_MS = 30 * 60 * 1000;
const FORCE_MIN_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const MAX_BYTES = 8 * 1024 * 1024;
const RANKED_MAX = 30;
const EDITOR_STORIES = 6;
const EDITOR_MAX_TOKENS = 1800;
const EDITOR_TIMEOUT_MS = 25000;
const EDITOR_CACHE_MS = 6 * 60 * 60 * 1000;
const DEFAULT_WINDOW_H = 36;
const DEFAULT_ACCENT = '#0A7DFA';
const DEFAULT_BASE = '#0B1F3A';
const DEFAULT_PATH = '/api/news';
const UA = 'FrameUpNewsroom/1.0';
const CACHE_DATA = 'private, max-age=60';
const NO_STORE = 'no-store';

const MESSAGES = {
  notConfigured: "Newsroom isn't connected yet.",
  adminOnly: 'Newsroom is for admins for now.',
  upstream: "The ES newspaper feed didn't answer. Try again in a minute.",
  aiFailed: "The AI editor couldn't answer. Try again.",
  noGateway: "The AI editor isn't set up on this server.",
  hourly: "You've made a lot of AI requests this hour. Try the AI editor again in a little while.",
  editionChanged: 'The feed has a new edition. Reload to see it.',
};

// ─── Env resolver ───────────────────────────────────────────────────────────
// A key only ever goes to the URL of its OWN source: one JSON value {url, key},
// or a fixed pair of names. URL and key are never mixed across sources, so a
// key held for another service can't reach the feed host (or the reverse).
// Sources are tried in order; the first one with a usable https URL wins.
//   primary: one var whose value may be a URL, a key or JSON {url, key}
//            (the owner's "NEWSPAPER_APi" first, exact case).
//   url/key: the fixed partner names for that source.
const SOURCES = Object.freeze([
  Object.freeze({ primary: 'NEWSPAPER_APi', url: 'NEWSPAPER_API_URL', key: 'NEWSPAPER_API_KEY' }),
  Object.freeze({ primary: 'NEWSPAPER_API', url: 'NEWSPAPER_API_URL', key: 'NEWSPAPER_API_KEY' }),
  Object.freeze({ url: 'NEWSPAPER_API_URL', key: 'NEWSPAPER_API_KEY' }),
  Object.freeze({ url: 'FRAMEUP_NEWSROOM_API_URL', key: 'FRAMEUP_NEWSROOM_API_KEY' }),
  Object.freeze({ url: 'ES_NEWSPAPER_API_URL', key: 'ES_NEWSPAPER_API_KEY' }),
]);
// Every name the resolver reads (diag lists them).
const ENV_ORDER = Object.freeze([...new Set(SOURCES.flatMap(s => [s.primary, s.url, s.key].filter(Boolean)))]);
// Diag: env NAMES (never values) that look related. NEWSLETTER_* is left out
// (unrelated newsletter secrets).
const MATCH_ENV = /NEWS(?!LETTER)|PAPER|WIRE|NEWSROOM/i;
const JSON_URL_KEYS = ['url', 'URL', 'baseUrl', 'base_url', 'endpoint', 'apiUrl', 'api_url'];
const JSON_KEY_KEYS = ['key', 'apiKey', 'api_key', 'token', 'apiToken', 'api_token', 'secret'];

// A URL value: https, parseable, no user:password. Returns { url } or { why }.
function checkUrl(value) {
  let url;
  try { url = new URL(value); } catch { return { why: 'bad-url' }; }
  if (url.protocol !== 'https:') return { why: 'not-https' };
  if (url.username || url.password) return { why: 'userinfo' };
  return { url };
}
const looksLikeUrl = value => /^[a-z][a-z0-9+.-]*:\/\//i.test(value);

// What one env value holds: { form, url?, key?, why? } (form 'url' | 'key' | 'json').
function classify(value, role) {
  if (role === 'key') return { form: 'key', key: value };
  if (role === 'any' && value.startsWith('{')) {
    let parsed = null;
    try { parsed = JSON.parse(value); } catch { return { form: 'json', why: 'bad-json' }; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { form: 'json', why: 'bad-json' };
    const rawUrl = JSON_URL_KEYS.map(k => parsed[k]).find(v => typeof v === 'string' && v.trim());
    const rawKey = JSON_KEY_KEYS.map(k => parsed[k]).find(v => typeof v === 'string' && v.trim());
    const out = { form: 'json' };
    if (rawUrl) {
      const checked = checkUrl(rawUrl.trim());
      if (checked.url) out.url = checked.url; else out.why = checked.why;
    }
    if (rawKey) out.key = rawKey.trim();
    if (!out.url && !out.key && !out.why) out.why = 'empty';
    return out;
  }
  if (looksLikeUrl(value)) {
    const checked = checkUrl(value);
    return checked.url ? { form: 'url', url: checked.url } : { form: 'url', why: checked.why };
  }
  // A 'url' var holding something that is not a URL is skipped (never sent anywhere).
  if (role === 'url') return { form: 'key', why: 'not-a-url' };
  return { form: 'key', key: value };
}

// One auth header by default (Authorization: Bearer). NEWSROOM_API_AUTH may
// pick x-api-key, both, query:<param> or none.
function authMode(env, hasKey) {
  if (!hasKey) return { mode: 'none', param: '' };
  const raw = String(env.NEWSROOM_API_AUTH || '').trim();
  if (/^x-api-key$/i.test(raw)) return { mode: 'x-api-key', param: '' };
  if (/^(both|bearer\+x-api-key)$/i.test(raw)) return { mode: 'bearer+x-api-key', param: '' };
  if (/^none$/i.test(raw)) return { mode: 'none', param: '' };
  const query = raw.match(/^query:([A-Za-z0-9_-]{1,40})$/i);
  if (query) return { mode: 'query', param: query[1] };
  return { mode: 'bearer', param: '' };
}

// Optional host lock: NEWSROOM_API_HOST=<host> sends the key only to that host
// (or its subdomains). Unset: the source pairing alone decides.
function hostAllowed(env, url) {
  const lock = String(env.NEWSROOM_API_HOST || '').trim().toLowerCase().replace(/^\.+/, '');
  if (!lock) return true;
  const host = url.hostname.toLowerCase();
  return host === lock || host.endsWith(`.${lock}`);
}

// One source's { url, key, urlVar, keyVar, matched, skipped }.
function readSource(env, source) {
  const out = { url: null, key: '', urlVar: null, keyVar: null, matched: null, skipped: [] };
  const read = name => {
    if (!name || !Object.prototype.hasOwnProperty.call(env, name)) return null;
    const value = String(env[name] == null ? '' : env[name]).trim();
    if (!value) { out.skipped.push({ name, why: 'empty' }); return null; }
    return value;
  };
  const take = (name, role) => {
    const value = read(name);
    if (value == null) return;
    const got = classify(value, role);
    if (got.why) out.skipped.push({ name, why: got.why });
    if (!out.matched && (got.url || got.key)) out.matched = { name, form: got.form };
    if (got.url && !out.url) { out.url = got.url; out.urlVar = name; }
    if (got.key && !out.key) { out.key = got.key; out.keyVar = name; }
  };
  take(source.primary, 'any');
  take(source.url, 'url');
  take(source.key, 'key');
  return out;
}

// The resolved config. url and key are internal: never put them in a reply.
function resolveEnv(env = process.env) {
  const skipped = [];
  let chosen = null;
  let keyOnly = null;
  for (const source of SOURCES) {
    // A source with a primary name only counts when that var is set.
    if (source.primary && !Object.prototype.hasOwnProperty.call(env, source.primary)) continue;
    const got = readSource(env, source);
    got.skipped.forEach(s => { if (!skipped.some(k => k.name === s.name)) skipped.push(s); });
    if (got.url) { chosen = got; break; }
    if (got.key && !keyOnly) keyOnly = got;
  }
  let url = chosen ? chosen.url : null;
  let key = chosen ? chosen.key : '';
  let keyVar = chosen ? chosen.keyVar : null;
  let keyBlocked = false;
  if (url && key && !hostAllowed(env, url)) { key = ''; keyVar = null; keyBlocked = true; }
  let pathAppended = false;
  if (url && (url.pathname === '/' || url.pathname === '')) {
    const custom = String(env.NEWSROOM_API_PATH || '').trim();
    url.pathname = /^\/[\w\-./]{0,120}$/.test(custom) ? custom : DEFAULT_PATH;
    pathAppended = true;
  }
  const auth = authMode(env, Boolean(key));
  const configured = Boolean(url);
  const matched = chosen ? chosen.matched : (keyOnly ? keyOnly.matched : null);
  return {
    configured,
    reason: configured ? null : (keyOnly ? 'url-missing' : 'not-configured'),
    url: url ? url.href : '',
    key,
    host: url ? url.hostname : null,
    urlVar: chosen ? chosen.urlVar : null,
    keyVar,
    keyBlocked,
    matched,
    form: matched ? matched.form : null,
    skipped,
    auth: auth.mode,
    authParam: auth.param,
    pathAppended,
  };
}

// ─── Sanitising (the _trend-context text() rules) ───────────────────────────
// (plus: script / style blocks lose their contents, not just their tags).
const text = (value, max) => String(value == null ? '' : value)
  .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
  .replace(/<[^>]*>/g, ' ')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u001f\u007f]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);
function httpsUrl(value, max = 600) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > max) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
const hostOf = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const isEsUrl = url => { const host = hostOf(url); return host === 'essentiallysports.com' || host.endsWith('.essentiallysports.com'); };
const isPhotoHost = url => { try { return PHOTO_HOSTS.has(new URL(url).hostname); } catch { return false; } };
const count = (value, max) => { const n = Math.round(Number(value)); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0; };
const clamp01 = value => { const n = Number(value); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0; };
const hex = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(String(value || '').trim()) ? String(value).trim().toUpperCase() : fallback);
const isoDate = value => { const t = Date.parse(value); return Number.isFinite(t) ? new Date(t).toISOString() : ''; };
const cleanId = (value, max = 80) => text(value, max).replace(/[^\w:.-]/g, '');
const pageIdOf = value => text(value, 40).replace(/[^\w-]/g, '');

const BUCKETS = Object.freeze(['STATS', 'QUOTE', 'REPORT', 'FEATURE', 'THROWBACK', 'COMPARISON', 'UPDATE']);
const HOOKS = Object.freeze(['CURIOSITY', 'PRIDE', 'TWO_SIDES', 'INJUSTICE', 'NOSTALGIA', 'MILESTONE', 'DRAMA', 'HUMOR', 'DEBATE', 'SURPRISE', 'UNDERDOG', 'RESPECT', 'RIVALRY', 'UPDATE']);
const SENSITIVE_OK = 'none';

function tagsOf(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || '').split(/[\s,]+/);
  const out = [];
  list.forEach(tag => {
    const word = String(tag || '').replace(/^#+/, '').trim();
    if (/^[A-Za-z0-9_]{1,40}$/.test(word) && !out.includes(word)) out.push(word);
  });
  return out.slice(0, 8);
}

function normalisePage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = pageIdOf(raw.id);
  if (!id) return null;
  return {
    id,
    name: text(raw.name, 80) || `Page ${id}`,
    accent: hex(raw.accent, DEFAULT_ACCENT),
    base: hex(raw.base, DEFAULT_BASE),
    tags: tagsOf(raw.tags || raw.tag),
    dna: text(raw.dna, 300),
    hasPicks: false,
  };
}

function normaliseFace(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const box = Array.isArray(raw.box) && raw.box.length === 4 ? raw.box.map(clamp01).map(n => Math.round(n * 1000) / 1000) : null;
  return { ok: raw.ok === true, faces: count(raw.faces, 20), box };
}

function widthUrl(src, width) {
  const url = new URL(src);
  url.searchParams.set('width', String(width));
  return url.href;
}

function normaliseImage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const src = httpsUrl(raw.src);
  if (!src || !isPhotoHost(src)) return null;
  const id = typeof raw.media_id === 'number' && Number.isFinite(raw.media_id) ? raw.media_id : cleanId(raw.media_id ?? raw.id, 40);
  return {
    id,
    src,
    thumb: widthUrl(src, 480),
    design: `/api/es-image-search?image=${encodeURIComponent(widthUrl(src, 1080))}`,
    alt: text(raw.alt || raw.caption, 160),
    credit: text(raw.credit, 120),
    licensed: raw.licensed === true,
    subjectOk: raw.subject_ok === true,
    w: count(raw.w, 20000),
    h: count(raw.h, 20000),
    verified: raw.verified === true,
    face: normaliseFace(raw.face),
  };
}

function normaliseCoverage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = text(raw.title, 300);
  if (title.length < 3) return null;
  const item = { source: text(raw.source, 80), title, link: httpsUrl(raw.link), date: isoDate(raw.date) };
  const s = raw.social;
  if (s && typeof s === 'object') {
    item.social = {
      platform: text(s.platform, 20).toLowerCase().replace(/[^a-z]/g, ''),
      sub: text(s.sub, 60),
      upvotes: count(s.upvotes, 1e9),
      comments: count(s.comments, 1e9),
      url: httpsUrl(s.url),
    };
  }
  return item;
}

function normaliseEd(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw.data && typeof raw.data === 'object' ? raw.data : {};
  const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
  const quoteText = raw.quote && typeof raw.quote === 'object' ? text(raw.quote.text, 400) : '';
  return {
    facts: list(raw.facts, 6).map(f => text(f, 300)).filter(f => f.length >= 3),
    quote: quoteText ? { text: quoteText, speaker: text(raw.quote.speaker, 80) } : null,
    data: {
      stats: list(data.stats, 8).map(s => ({ value: text(s && s.value, 24), label: text(s && s.label, 40) })).filter(s => s.value),
      timeline: list(data.timeline, 8).map(t => ({ when: text(t && t.when, 40), what: text(t && t.what, 200) })).filter(t => t.what),
      roles: list(data.roles, 8).map(r => ({ name: text(r && r.name, 80), line: text(r && r.line, 200) })).filter(r => r.name),
    },
    checked: Boolean(raw.check && typeof raw.check === 'object' && raw.check.status === 'ok'),
    // The fact-checker's notes (kept, so a "checked" story with a note shows it).
    issues: (raw.check && typeof raw.check === 'object' && Array.isArray(raw.check.issues) ? raw.check.issues.slice(0, 8) : [])
      .map(i => text(i, 200)).filter(i => i.length >= 3).slice(0, 4),
    sensitive: (text(raw.sensitive, 40).toLowerCase().replace(/[^a-z-]/g, '') || SENSITIVE_OK),
    upcoming: raw.upcoming === true,
  };
}

function normaliseSig(raw, outlets) {
  if (!raw || typeof raw !== 'object') return null;
  const lunar = raw.lunar && typeof raw.lunar === 'object' ? raw.lunar : {};
  const trend = String(lunar.trend || raw.trend || '').toLowerCase();
  const heat = Number(raw.heat);
  return {
    heat: Number.isFinite(heat) ? Math.round(Math.min(100, Math.max(0, heat))) : 0,
    trend: trend === 'up' || trend === 'down' ? trend : '',
    i24: count(lunar.i24 ?? raw.i24, 1e12),
    outlets: count(raw.outlets, 999) || outlets,
  };
}

// A story with no editor data: flag likely-sensitive titles so the sober tone
// rule and the "post with care" state still apply.
const SENSITIVE_WORDS = /\b(?:carted off|injur(?:y|ies|ed)|torn|tears? (?:his|her) |acl|achilles|concussion|surgery|hospitali[sz]ed|hospital|arrest(?:ed)?|charged|jail|lawsuit|sued|assault|domestic|suspen(?:ded|sion)|dies|died|death|dead|passed away|funeral|cancer|overdose|shooting|crash(?:ed)? (?:victim|death))\b/i;
function sensitiveOf(story) {
  if (story.ed) return story.ed.sensitive;
  return SENSITIVE_WORDS.test(`${story.title} ${story.summary}`) ? 'possible' : SENSITIVE_OK;
}

function suggestedBucket(story) {
  if (story.ed?.quote) return 'QUOTE';
  if ((story.ed?.data?.stats || []).length >= 2) return 'STATS';
  return 'REPORT';
}

function normaliseStory(raw, pageIds) {
  if (!raw || typeof raw !== 'object') return null;
  const id = cleanId(raw.id);
  const title = text(raw.title, 300);
  if (!id || title.length < 3) return null;
  const link = httpsUrl(raw.link);
  const source = text(raw.source, 80);
  const cast = (Array.isArray(raw.cast) ? raw.cast : []).slice(0, 8)
    .map(c => (c && typeof c === 'object' ? { name: text(c.name, 80), lead: c.lead === true, inTitle: c.in_title === true || c.inTitle === true } : null))
    .filter(c => c && c.name);
  const pages = [...new Set((Array.isArray(raw.pages) ? raw.pages : []).map(pageIdOf).filter(Boolean))];
  const outlets = count(raw.outlets, 999);
  const story = {
    id,
    source,
    sport: text(raw.sport, 20),
    title,
    link,
    date: isoDate(raw.date),
    summary: text(raw.summary, 600),
    isEs: source === 'EssentiallySports' || (link && isEsUrl(link)) || /^es-/.test(id),
    hero: raw.hero && typeof raw.hero === 'object' && text(raw.hero.name, 80) ? { name: text(raw.hero.name, 80) } : null,
    cast,
    pages: pageIds ? pages.filter(p => pageIds.has(p)) : pages,
    cats: [...new Set((Array.isArray(raw.cats) ? raw.cats : []).map(c => text(c, 60).toLowerCase()).filter(c => /^[a-z0-9-]{1,60}$/.test(c)))].slice(0, 12),
    outlets,
    coverage: (Array.isArray(raw.coverage) ? raw.coverage : []).slice(0, 24).map(normaliseCoverage).filter(Boolean).slice(0, 12),
    images: (Array.isArray(raw.images) ? raw.images : []).slice(0, 16).map(normaliseImage).filter(Boolean).slice(0, 8),
    ed: normaliseEd(raw.ed),
    sig: normaliseSig(raw.sig, outlets),
    bucket: 'REPORT',
    sensitive: SENSITIVE_OK,
    esLink: '',
  };
  story.bucket = suggestedBucket(story);
  story.sensitive = sensitiveOf(story);
  // The link an ES page may share: the story's own when it is an ES story, else
  // an ES article in its coverage, else none (never a competitor's link).
  story.esLink = story.isEs && link && isEsUrl(link) ? link : ((story.coverage.find(c => c.link && isEsUrl(c.link)) || {}).link || '');
  return story;
}

// ─── Grounding: card copy must be traceable to the story's own data ──────────
// The corpus is real story text only. AI-written ideas (angle, why, hook) are
// never in it.
function corpusOf(story) {
  const ed = story.ed || {};
  const data = ed.data || {};
  return [
    story.title,
    story.summary,
    ...(ed.facts || []),
    ed.quote ? ed.quote.text : '',
    ...(data.stats || []).map(s => `${s.value} ${s.label}`),
    ...(data.timeline || []).map(t => `${t.when} ${t.what}`),
    ...(data.roles || []).map(r => `${r.name} ${r.line}`),
    ...(story.coverage || []).map(c => c.title),
  ].filter(Boolean).join('\n');
}
// Same rule as trend-design numbersIn: thousands commas folded, decimals kept.
const numbersIn = value => (String(value || '').replace(/,(?=\d{3})/g, '').match(/\d+(?:\.\d+)?/g) || []);
const CLICKBAIT = /\b(?:breaking|you won['’]t believe|shocking|insane|must[- ]see|jaw[- ]dropping|gone wrong|what happened next)\b/i;
const squash = value => String(value || '').toLowerCase().replace(/[“”„‟"]/g, '"').replace(/[‘’‛]/g, "'").replace(/\s+/g, ' ').trim();
const quotedIn = value => [...String(value || '').matchAll(/["“”]([^"“”]{2,})["“”]/g)].map(m => m[1].trim());

// Problems with a card's copy against one story: [] when it is grounded.
function cardIssues(card, story) {
  const corpus = corpusOf(story);
  const known = new Set(numbersIn(corpus));
  const plain = squash(corpus);
  const quote = squash(story.ed?.quote?.text || '');
  const fields = [card.kicker, card.headline, card.highlight, card.dek].filter(Boolean);
  const issues = [];
  const seenNumbers = new Set();
  fields.forEach(field => {
    numbersIn(field).forEach(n => {
      if (!known.has(n) && !seenNumbers.has(n)) { seenNumbers.add(n); issues.push(`${n} isn't in the story`); }
    });
    quotedIn(field).forEach(q => {
      const want = squash(q).replace(/[.,!?;:]+$/, '');
      if (want && !quote.includes(want) && !plain.includes(want)) issues.push(`The quote "${q.slice(0, 60)}" isn't in the story`);
    });
    if (CLICKBAIT.test(field)) issues.push(`"${field.slice(0, 40)}" reads as clickbait`);
  });
  return issues;
}
function grounded(card, story) {
  return cardIssues(card, story).length === 0;
}

function normaliseCard(raw) {
  const card = raw && typeof raw === 'object' ? raw : {};
  return { kicker: text(card.kicker, 40), headline: text(card.headline, 80), highlight: text(card.highlight, 60), dek: text(card.dek, 200) };
}

// One API pick for a page, with its grounding verdict.
function normalisePick(raw, story) {
  const card = normaliseCard(raw.card);
  const bucket = String(raw.bucket || '').toUpperCase();
  const hook = String(raw.hook || '').toUpperCase();
  const score = Number(raw.score);
  const heat = Number(raw.heat);
  const issues = card.headline ? cardIssues(card, story) : ['There is no card copy'];
  return {
    id: story.id,
    selected: raw.selected === true,
    bucket: /^[A-Z_]{3,20}$/.test(bucket) ? bucket : story.bucket,
    template: text(raw.template, 40).replace(/[^\w-]/g, ''),
    hook: /^[A-Z_]{3,20}$/.test(hook) ? hook : '',
    angle: text(raw.angle, 300),
    why: text(raw.why, 300),
    card,
    score: Number.isFinite(score) ? Math.round(Math.min(100, Math.max(0, score))) : 0,
    heat: Number.isFinite(heat) ? Math.round(Math.min(100, Math.max(0, heat))) : 0,
    from: 'api',
    grounded: issues.length === 0,
    issues,
  };
}

// ─── Normaliser ─────────────────────────────────────────────────────────────
// Accepts { news:{stories,pages,...}, picks, ai, editorial_at }, { stories, pages, picks }
// or a bare array of stories. Returns null when there are no stories to read
// (bad shape). Dropped: page login / logo / registry, feeds, tag_lookups, ai
// cards, hero / cast ids, picks whose story is missing (counted), unknown page ids.
function normalise(raw, { now = Date.now() } = {}) {
  let news;
  let rawPicks = {};
  let editorialAt = '';
  if (Array.isArray(raw)) news = { stories: raw };
  else if (raw && typeof raw === 'object' && raw.news && typeof raw.news === 'object' && Array.isArray(raw.news.stories)) {
    news = raw.news;
    rawPicks = raw.picks;
    editorialAt = raw.editorial_at;
  } else if (raw && typeof raw === 'object' && Array.isArray(raw.stories)) {
    news = raw;
    rawPicks = raw.picks;
  } else return null;

  let pages = (Array.isArray(news.pages) ? news.pages : []).slice(0, 200).map(normalisePage).filter(Boolean);
  const pageSeen = new Set();
  pages = pages.filter(p => (pageSeen.has(p.id) ? false : pageSeen.add(p.id)));
  const derived = !pages.length;
  const stories = [];
  const storySeen = new Set();
  for (const item of news.stories.slice(0, 600)) {
    const story = normaliseStory(item, derived ? null : pageSeen);
    if (!story || storySeen.has(story.id)) continue;
    storySeen.add(story.id);
    stories.push(story);
  }
  // No page list: pages come from the stories' page ids, with the default colours.
  if (derived) {
    stories.forEach(s => s.pages.forEach(id => {
      if (!pageSeen.has(id)) { pageSeen.add(id); pages.push(normalisePage({ id, name: `Page ${id}` })); }
    }));
  }
  const byId = new Map(stories.map(s => [s.id, s]));
  const picks = {};
  let orphanPicks = 0;
  if (rawPicks && typeof rawPicks === 'object' && !Array.isArray(rawPicks)) {
    Object.keys(rawPicks).slice(0, 200).forEach(key => {
      const pageId = pageIdOf(key);
      const list = Array.isArray(rawPicks[key]) ? rawPicks[key].slice(0, 60) : [];
      list.forEach(rawPick => {
        if (!rawPick || typeof rawPick !== 'object') return;
        const story = byId.get(cleanId(rawPick.id));
        if (!story || !pageSeen.has(pageId)) { orphanPicks += 1; return; }
        if ((picks[pageId] || []).some(p => p.id === story.id)) return;
        (picks[pageId] = picks[pageId] || []).push(normalisePick(rawPick, story));
      });
    });
  }
  pages.forEach(p => { p.hasPicks = Boolean(picks[p.id]?.length); });
  const rawSources = Array.isArray(news.sources) ? news.sources : [];
  const sources = [...new Set((rawSources.length ? rawSources : stories.map(s => s.source)).map(s => text(s, 80)).filter(Boolean))].sort().slice(0, 300);
  const windowHours = count(news.window_hours, 168) || DEFAULT_WINDOW_H;
  // The edition: the feed's own build time, else a hash of what is in it (so it
  // only changes when the stories do).
  const edition = isoDate(news.generated_at) || isoDate(editorialAt)
    || `nr-${crypto.createHash('sha256').update(stories.map(s => `${s.id}@${s.date}`).sort().join('|')).digest('hex').slice(0, 16)}`;
  return {
    edition,
    fetchedAt: new Date(now).toISOString(),
    windowHours,
    sources,
    pages,
    stories,
    picks,
    counts: { stories: stories.length, sources: sources.length, pages: pages.length, orphanPicks },
  };
}

// ─── Ranker (deterministic, no AI) ──────────────────────────────────────────
const SPORT_WORDS = new Set(['nfl', 'nba', 'mlb', 'wnba', 'nhl', 'cfb', 'ncaa', 'nascar', 'indycar', 'f1', 'formula', 'motorsport', 'racing', 'golf', 'pga', 'lpga', 'liv', 'tennis', 'atp', 'wta', 'boxing', 'ufc', 'mma', 'wwe', 'aew', 'wrestling', 'soccer', 'football', 'basketball', 'baseball', 'hockey', 'gymnastics', 'olympics', 'cricket', 'cycling', 'athletics']);
const DNA_STOP = new Set('only and the for with from that this into over after about than their them they his her its are was were has have had not but who what when where why how will would could should just more most very news current first page pages post posts stories story topic unknown pick picks hand delivered yet takes goes involves involve life lives field off on all any other no anti fans fan go to of in a an or so it be is as at by athlete athletes triggered tour first'.split(' '));
const words = value => String(value || '').toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean);
// Whole-word matching with plurals folded (legends ~ legend, crashes ~ crash,
// penalties ~ penalty). No 4-letter stems: "legacy" never matches "legal".
function singular(word) {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(?:sh|ch|ss|x|z)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}
const norm = value => words(value).map(singular);
// Retro / nostalgia vocabulary: a page whose rule is about the past (legends,
// throwbacks, golden era ...) matches any of these, as whole words or phrases.
// ("made history" is everyday news, so "history" marks a retro RULE but is
// not a retro hit in a story.)
const RETRO_TERMS = Object.freeze(['legend', 'legendary', 'retro', 'throwback', 'nostalgia', 'nostalgic', 'golden era', 'where are they now', 'hall of fame', 'hall of famer', 'all time', 'year ago', 'anniversary', 'vintage', 'old school', 'remember', 'former', 'retired'].map(t => norm(t).join(' ')));
const RETRO_SET = new Set([...RETRO_TERMS, ...['history', 'historic', 'classic', 'golden age', 'old', 'era'].map(t => norm(t).join(' '))]);
const hasPhrase = (hay, phrase) => ` ${hay} `.includes(` ${phrase} `);

// A page's topic rule (its dna), read once:
//   terms     whole words and phrases a story must mention ("michael jordan"
//             is one phrase, never "michael" or "jordan" alone);
//   retro     the rule is about the past: the retro vocabulary counts as a hit;
//   only      "X only": a story without a hit doesn't fit;
//   noCurrent "No current NBA news.": a story with no retro words doesn't fit.
// Negative sentences ("Anti-LeBron takes go to ...") add no terms.
function parseDna(dna) {
  const raw = String(dna || '');
  const rule = { terms: [], retro: false, only: false, noCurrent: /\bno\s+(?:current|live|breaking|recent)\b[^.!?]*\bnews\b/i.test(raw) };
  const add = term => { if (term && !rule.terms.includes(term)) rule.terms.push(term); };
  raw.split(/(?<=[.!?;])\s+/).filter(Boolean).forEach(sentence => {
    if (/^\s*(?:no|not|never|anti|avoid|except)\b/i.test(sentence)) return;
    if (/\bonly\b/i.test(sentence)) rule.only = true;
    let rest = sentence;
    // Names: two or more Capitalised words in a row ("Michael Jordan").
    rest = rest.replace(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g, name => { add(norm(name).join(' ')); return ' '; });
    // Hyphenated ideas ("where-are-they-now", "golden-era", "on-track").
    rest = rest.replace(/\b[A-Za-z]+(?:-[A-Za-z]+)+\b/g, hy => {
      const phrase = norm(hy.replace(/-/g, ' ')).join(' ');
      if (RETRO_SET.has(phrase)) { rule.retro = true; return ' '; }
      const parts = norm(hy.replace(/-/g, ' ')).filter(w => w.length >= 5 && !DNA_STOP.has(w) && !SPORT_WORDS.has(w));
      if (parts.length) parts.forEach(add); else if (phrase.split(' ').some(w => !DNA_STOP.has(w))) add(phrase);
      return ' ';
    });
    words(rest).forEach(w => {
      if (w.length < 4 || DNA_STOP.has(w) || SPORT_WORDS.has(w)) return;
      const one = singular(w);
      if (RETRO_SET.has(one)) { rule.retro = true; return; }
      add(one);
    });
  });
  return rule;
}
// Kept for callers and tests: the rule's words and phrases.
const dnaWords = dna => parseDna(dna).terms;
const dnaOnly = dna => parseDna(dna).only;

// The story text a rule is matched against: title, summary, facts, people, categories.
function storyHay(story) {
  return norm([
    story.title, story.summary, ...(story.ed?.facts || []),
    story.hero?.name, ...(story.cast || []).map(c => c.name),
    ...(story.cats || []).map(c => c.replace(/-/g, ' ')),
  ].filter(Boolean).join(' ')).join(' ');
}
const retroHit = hay => RETRO_TERMS.some(t => hasPhrase(hay, t));
// { hit, retro } for one story against one parsed rule.
function ruleHit(rule, story) {
  const hay = storyHay(story);
  const retro = retroHit(hay);
  const hit = rule.terms.some(t => hasPhrase(hay, t)) || (rule.retro && retro);
  return { hit, retro };
}
// Back-compat: true when the story mentions one of the rule's terms.
function dnaHit(rule, story) {
  const parsed = Array.isArray(rule) ? { terms: rule, retro: false } : rule;
  return ruleHit(parsed, story).hit;
}

function storyTokens(story) {
  const title = words(story.title);
  const tokens = new Set([...title, ...words(story.sport)]);
  for (let i = 0; i + 1 < title.length; i += 1) tokens.add(title[i] + title[i + 1]);
  (story.cats || []).forEach(c => { tokens.add(c.replace(/-/g, '')); c.split('-').forEach(part => tokens.add(part)); });
  return tokens;
}
function pageSportWords(page) {
  return [...new Set([...words(page.name), ...page.tags.map(t => t.toLowerCase())].filter(w => SPORT_WORDS.has(w)))];
}

function bestPhotoValue(story) {
  let best = 0;
  (story.images || []).forEach(img => {
    if (img.verified && img.face?.ok) best = Math.max(best, 1);
    else if (img.licensed && img.subjectOk) best = Math.max(best, 0.5);
  });
  return best;
}

const ageHoursOf = (story, now) => { const t = Date.parse(story.date); return Number.isFinite(t) ? Math.max(0, (now - t) / 3600000) : Infinity; };
const NO_CURRENT_HOURS = 7 * 24;
// Score multipliers for warnings (they also show as a warning pill on the page).
const PENALTY = Object.freeze({ sensitive: 0.6, unchecked: 0.85, wire: 0.5, offRule: 0.3 });

// One story for one page: { score 0-100, reasons, offRule } or null when it
// does not fit. offRule: the API put it on the page but it misses the page's
// topic rule (shown in a collapsed group, never in the main ranking).
function scoreStory(page, story, { now = Date.now(), windowHours = DEFAULT_WINDOW_H, rule = null } = {}) {
  const age = ageHoursOf(story, now);
  if (!(age <= windowHours)) return null;
  const reasons = [];
  let fit = 0;
  let weak = false;
  if (story.pages.includes(page.id)) { fit = 1; reasons.push('page'); }
  else {
    const tokens = storyTokens(story);
    const tagHit = page.tags.some(t => tokens.has(t.toLowerCase()));
    const sportHit = pageSportWords(page).some(w => tokens.has(w));
    if (tagHit || sportHit) { fit = 0.6; weak = true; reasons.push(tagHit ? 'tag' : 'sport'); }
  }
  if (!fit) return null;
  const parsed = rule || parseDna(page.dna);
  let offRule = false;
  if (parsed.terms.length || parsed.retro || parsed.noCurrent) {
    const got = ruleHit(parsed, story);
    const missOnly = parsed.only && (parsed.terms.length || parsed.retro) && !got.hit;
    const missCurrent = parsed.noCurrent && !got.retro && age < NO_CURRENT_HOURS;
    if (missOnly || missCurrent) {
      // A story matched by tag alone is left out; one the API put on the page
      // goes to the "doesn't fit the topic rule" group.
      if (weak) return null;
      offRule = true;
      reasons.push('dna-miss');
    } else if (got.hit) { fit *= 1.15; reasons.push('dna-hit'); }
  }
  const recency = Math.exp(-Math.LN2 * age / 8);
  const reach = Math.min(1, Math.log2(1 + story.outlets) / Math.log2(13));
  const heat = story.sig ? story.sig.heat / 100 : reach;
  const photo = bestPhotoValue(story);
  const es = story.isEs ? 1 : 0;
  let score = 100 * Math.min(1, fit) * (0.40 * recency + 0.20 * reach + 0.20 * heat + 0.12 * photo + 0.08 * es);
  if (age < 3) reasons.push('fresh');
  if (story.outlets >= 3) reasons.push('outlets');
  if (story.sig && story.sig.heat >= 70) reasons.push('heat');
  if (photo === 1) reasons.push('photo');
  if (es) reasons.push('es');
  // Warnings: each lowers the score.
  if ((story.sensitive || SENSITIVE_OK) !== SENSITIVE_OK) { score *= PENALTY.sensitive; reasons.push('sensitive'); }
  if (!story.ed || !story.ed.checked) { score *= PENALTY.unchecked; reasons.push('unchecked'); }
  if (!story.isEs && !story.esLink) { score *= PENALTY.wire; reasons.push('wire'); }
  if (offRule) score *= PENALTY.offRule;
  return { score: Math.round(score), reasons, offRule };
}

const byDateDesc = (a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0);
const UNSELECTED_AFTER = 3;

// The page's order (at most RANKED_MAX):
//   1. API picks the API editor SELECTED (by pick score);
//   2. AI editor picks (in the ranker's order);
//   3. the ranker's stories by score (ties: newer, then id), with the API's
//      unselected picks placed after the ranker's top 3;
//   4. stories that miss the page's topic rule (offRule: true), last.
// Each entry: { id, score, from 'pick'|'ai'|'rank', reasons, selected?, offRule? }.
// score is the pick's own score for from:'pick' (a "Pick score") and the
// ranker's fit score otherwise (a "Fit score"): the page labels them apart.
function rank(page, stories, { picks = [], aiPicks = [], now = Date.now(), windowHours = DEFAULT_WINDOW_H, max = RANKED_MAX } = {}) {
  const byId = new Map(stories.map(s => [s.id, s]));
  const rule = parseDna(page.dna);
  const scored = new Map();
  stories.forEach(story => { const got = scoreStory(page, story, { now, windowHours, rule }); if (got) scored.set(story.id, got); });
  const out = [];
  const used = new Set();
  const push = (id, from, fallbackScore, extra = {}) => {
    if (used.has(id) || !byId.has(id)) return;
    used.add(id);
    const got = scored.get(id);
    const score = from === 'pick' ? fallbackScore : (got ? got.score : fallbackScore);
    out.push({ id, score, from, reasons: got ? got.reasons : ['page'], ...extra });
  };
  const sortedPicks = [...picks].sort((a, b) => (b.score - a.score) || a.id.localeCompare(b.id));
  sortedPicks.filter(p => p.selected).forEach(p => push(p.id, 'pick', p.score, { selected: true }));
  const rankedIds = [...scored.entries()]
    .map(([id, got]) => ({ id, got, story: byId.get(id) }))
    .sort((a, b) => (b.got.score - a.got.score) || byDateDesc(a.story, b.story) || a.id.localeCompare(b.id));
  const aiIds = new Set(aiPicks.map(p => p.id));
  rankedIds.filter(r => aiIds.has(r.id)).forEach(r => push(r.id, 'ai', r.got.score));
  aiPicks.forEach(p => push(p.id, 'ai', p.score || 0));
  const unselected = sortedPicks.filter(p => !p.selected && !used.has(p.id));
  const unselectedIds = new Set(unselected.map(p => p.id));
  const main = rankedIds.filter(r => !r.got.offRule && !used.has(r.id) && !unselectedIds.has(r.id));
  main.slice(0, UNSELECTED_AFTER).forEach(r => push(r.id, 'rank', r.got.score));
  unselected.forEach(p => push(p.id, 'pick', p.score, { selected: false }));
  main.slice(UNSELECTED_AFTER).forEach(r => push(r.id, 'rank', r.got.score));
  rankedIds.filter(r => r.got.offRule).forEach(r => push(r.id, 'rank', r.got.score, { offRule: true }));
  return out.slice(0, max);
}

function rankAll(data, aiPicksFor = () => [], now = Date.now()) {
  const ranked = {};
  data.pages.forEach(page => {
    const list = rank(page, data.stories, { picks: data.picks[page.id] || [], aiPicks: aiPicksFor(page.id), now, windowHours: data.windowHours });
    if (list.length) ranked[page.id] = list;
  });
  return ranked;
}

// ─── AI editor (explicit click only) ────────────────────────────────────────
const EDITOR_SYSTEM = [
  'You are the ES Newsroom editor for ONE ES Facebook fan page. For each story given, write one post card idea that suits this page\'s fans.',
  'Return JSON only, no prose:',
  '{"picks":[{"id":"<story id>","bucket":"<bucket>","hook":"<hook>","angle":"<one sentence: the angle for this page>","why":"<one short reason it suits the page>","card":{"kicker":"<at most 24 characters>","headline":"<at most 48 characters and 7 words>","highlight":"<a word or short phrase copied from the headline>","dek":"<at most 140 characters>"}}]}',
  `bucket is one of: ${BUCKETS.join(', ')}. QUOTE only when the story block has a Quote line; STATS only when it has at least two Stats.`,
  `hook is one of: ${HOOKS.join(', ')}.`,
  'FACTS: use only what that story\'s block says (title, summary, facts, quote, stats, timeline, roles, other outlets\' headlines). Never add a number, score, date, record, money figure, name or result the block does not state. A line without a number beats an invented one.',
  'QUOTES: put quote marks only around words copied exactly from the story\'s Quote line or text. Never invent or reword a quote.',
  'TOPIC: respect the page\'s topic rule. Leave out a story that does not suit the page.',
  'WIRE: a story marked "Outlet: other" comes from another outlet. Write its headline in your own plain words from the facts; never copy that outlet\'s headline.',
  'VOICE: plain, calm English for US sports fans. No clickbait ("shocking", "you won\'t believe", "breaking"), no emojis, no hashtags. Injury, death, legal or other sensitive stories: sober and respectful.',
  'angle and why are your ideas for the editor; they are shown as ideas, not facts, and must not add facts either.',
].join('\n');
const PROMPT_VERSION = `nr1-${sharedCache.promptVersion(EDITOR_SYSTEM)}`;

function storyBlock(story) {
  const ed = story.ed || {};
  const data = ed.data || {};
  return [
    `id: ${story.id}`,
    story.sport ? `Sport: ${story.sport}` : '',
    story.isEs ? '' : 'Outlet: other',
    `Title: ${story.title}`,
    story.summary ? `Summary: ${story.summary}` : '',
    ...(ed.facts || []).map(f => `Fact: ${f}`),
    ed.quote ? `Quote: "${ed.quote.text}"${ed.quote.speaker ? ` (${ed.quote.speaker})` : ''}` : '',
    ...(data.stats || []).map(s => `Stat: ${s.value} ${s.label}`),
    ...(data.timeline || []).map(t => `Timeline: ${t.when} - ${t.what}`),
    ...(data.roles || []).map(r => `Role: ${r.name}: ${r.line}`),
    ...(story.coverage || []).slice(0, 4).map(c => `Other outlet: ${c.title}${c.source ? ` (${c.source})` : ''}`),
    (story.sensitive || SENSITIVE_OK) !== SENSITIVE_OK ? `Sensitive: ${story.sensitive}` : '',
  ].filter(Boolean).join('\n');
}

// { system, user } for one page and its candidate stories.
function buildEditorPrompt(page, stories) {
  const system = [AIX.frameupContext('newsroom'), EDITOR_SYSTEM].join('\n\n');
  const user = [
    `Page: ${page.name}`,
    page.tags.length ? `Page hashtags: ${page.tags.map(t => `#${t}`).join(' ')}` : '',
    page.dna ? `Page topic rule: ${page.dna}` : '',
    `Stories (${stories.length}):`,
    stories.map(storyBlock).join('\n\n'),
  ].filter(Boolean).join('\n');
  return { system, user };
}

const cleanLine = (value, max) => text(String(value || '').replace(/[#\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ''), max + 40);
const wordCount = value => String(value || '').split(/\s+/).filter(Boolean).length;

// Validates the AI editor's reply. Returns { picks, errors }: picks that pass
// every check (from:'ai', grounded), errors naming each dropped entry's problem.
function parseEditor(parsed, storiesById, allowedIds) {
  const picks = [];
  const errors = [];
  const list = parsed && typeof parsed === 'object' && Array.isArray(parsed.picks) ? parsed.picks : (Array.isArray(parsed) ? parsed : null);
  if (!list) return { picks, errors: ['the reply needs {"picks": [...]}'] };
  const seen = new Set();
  list.slice(0, 20).forEach(entry => {
    if (!entry || typeof entry !== 'object') return;
    const id = cleanId(entry.id);
    const story = storiesById.get(id);
    if (!story || !allowedIds.includes(id)) { errors.push(`${id || '(no id)'}: not one of the stories given`); return; }
    if (seen.has(id)) return;
    const problems = [];
    const bucket = String(entry.bucket || '').toUpperCase().trim();
    const hook = String(entry.hook || '').toUpperCase().trim().replace(/[\s-]+/g, '_');
    if (!BUCKETS.includes(bucket)) problems.push(`bucket must be one of ${BUCKETS.join(', ')}`);
    if (bucket === 'QUOTE' && !story.ed?.quote) problems.push('QUOTE needs a story with a quote');
    if (bucket === 'STATS' && (story.ed?.data?.stats || []).length < 2) problems.push('STATS needs a story with at least two stats');
    if (!HOOKS.includes(hook)) problems.push(`hook must be one of ${HOOKS.join(', ')}`);
    const rawCard = entry.card && typeof entry.card === 'object' ? entry.card : {};
    const card = {
      kicker: cleanLine(rawCard.kicker, 24),
      headline: cleanLine(rawCard.headline, 48),
      highlight: cleanLine(rawCard.highlight, 48),
      dek: cleanLine(rawCard.dek, 140),
    };
    if (!card.headline) problems.push('the headline is missing');
    if (card.kicker.length > 24) problems.push(`kicker "${card.kicker}" is over 24 characters`);
    if (card.headline.length > 48 || wordCount(card.headline) > 7) problems.push(`headline "${card.headline}" is over 48 characters or 7 words`);
    if (card.dek.length > 140) problems.push('dek is over 140 characters');
    if (card.highlight && !card.headline.toLowerCase().includes(card.highlight.toLowerCase())) problems.push(`highlight "${card.highlight}" is not in the headline`);
    problems.push(...cardIssues(card, story));
    if (problems.length) { errors.push(`${id}: ${problems.join('; ')}`); return; }
    seen.add(id);
    // Ideas: kept only when they add no number the story lacks and put no words in a mouth.
    const known = new Set(numbersIn(corpusOf(story)));
    const idea = (value, max) => {
      const line = text(value, max);
      return line && numbersIn(line).every(n => known.has(n)) && !/["“”]/.test(line) && !CLICKBAIT.test(line) ? line : '';
    };
    picks.push({
      id,
      selected: false,
      bucket,
      template: '',
      hook,
      angle: idea(entry.angle, 200),
      why: idea(entry.why, 200),
      card,
      score: 0,
      heat: story.sig ? story.sig.heat : 0,
      from: 'ai',
      grounded: true,
      issues: [],
    });
  });
  if (!picks.length && !errors.length) errors.push('no usable picks');
  return { picks, errors };
}

// ─── State, deps, cache ─────────────────────────────────────────────────────
const deps = { fetch: null, toolCall: null, now: () => Date.now(), env: null };
const envOf = () => deps.env || process.env;
const nowMs = () => deps.now();
const doFetch = (...args) => (deps.fetch || globalThis.fetch)(...args);
const state = { data: null, at: 0, inflight: null, lastFetch: null, ranked: null };
const aiPicks = new Map(); // `${edition}|${pageId}` -> picks (merged into GET replies)
const editorMemo = new Map(); // cache key -> { at, picks }
const editorInflight = new Map(); // cache key -> the running call (concurrent clicks share it)

class UpstreamError extends Error {
  constructor(code, status = 0) { super(code); this.code = code; this.status = status; }
}

async function readCapped(response) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BYTES) throw new UpstreamError('too-large', response.status);
  const body = await response.text();
  if (Buffer.byteLength(body, 'utf8') > MAX_BYTES) throw new UpstreamError('too-large', response.status);
  return body;
}

// One fetch of the ES newspaper API. The key goes only to cfg.url.
async function fetchUpstream(cfg) {
  const started = nowMs();
  const url = new URL(cfg.url);
  const headers = { Accept: 'application/json', 'User-Agent': UA };
  if (cfg.key) {
    if (cfg.auth === 'bearer' || cfg.auth === 'bearer+x-api-key') headers.Authorization = `Bearer ${cfg.key}`;
    if (cfg.auth === 'x-api-key' || cfg.auth === 'bearer+x-api-key') headers['X-API-Key'] = cfg.key;
    if (cfg.auth === 'query' && cfg.authParam) url.searchParams.set(cfg.authParam, cfg.key);
  }
  const record = { at: new Date(started).toISOString(), status: 0, ms: 0, bytes: 0, shapeOk: false, error: null };
  state.lastFetch = record;
  try {
    let response;
    try {
      response = await doFetch(url.href, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch (error) {
      const name = String(error?.name || '');
      if (name === 'TimeoutError' || name === 'AbortError') throw new UpstreamError('timeout');
      if (/redirect/i.test(String(error?.message || '')) || /redirect/i.test(String(error?.cause?.message || ''))) throw new UpstreamError('redirect');
      throw new UpstreamError('network');
    }
    record.status = response.status;
    if (response.status >= 300 && response.status < 400) throw new UpstreamError('redirect', response.status);
    if (!response.ok) throw new UpstreamError(`http-${response.status}`, response.status);
    const body = await readCapped(response);
    record.bytes = Buffer.byteLength(body, 'utf8');
    let raw;
    try { raw = JSON.parse(body); } catch { throw new UpstreamError('bad-json', response.status); }
    const data = normalise(raw, { now: nowMs() });
    if (!data) throw new UpstreamError('bad-shape', response.status);
    record.shapeOk = true;
    return data;
  } catch (error) {
    record.error = error instanceof UpstreamError ? error.code : 'network';
    throw error instanceof UpstreamError ? error : new UpstreamError('network');
  } finally {
    record.ms = Math.max(0, nowMs() - started);
  }
}

const aiFor = edition => pageId => aiPicks.get(`${edition}|${pageId}`) || [];
function rerank() {
  if (state.data) state.ranked = rankAll(state.data, aiFor(state.data.edition), nowMs());
}

function rebuild(cfg) {
  if (!state.inflight) {
    state.inflight = fetchUpstream(cfg)
      .then(data => { state.data = data; state.at = nowMs(); rerank(); return data; })
      .finally(() => { state.inflight = null; });
  }
  return state.inflight;
}

// The current edition: { data, stale?, revalidating? }. Throws UpstreamError
// when there is no copy and the fetch fails.
async function getData(cfg, { fresh = false } = {}) {
  const age = state.data ? nowMs() - state.at : Infinity;
  if (state.data && (fresh ? age < FORCE_MIN_MS : age < FRESH_MS)) return { data: state.data };
  if (state.data && !fresh && age < STALE_MAX_MS) {
    rebuild(cfg).catch(() => { /* recorded in state.lastFetch */ });
    return { data: state.data, revalidating: true };
  }
  try {
    return { data: await rebuild(cfg) };
  } catch (error) {
    if (state.data) return { data: state.data, stale: true };
    throw error;
  }
}

// The reply for the page (no internal fields).
function replyFrom({ data, stale, revalidating }) {
  const picks = {};
  Object.keys(data.picks).forEach(id => { picks[id] = data.picks[id].slice(); });
  data.pages.forEach(page => {
    const ai = aiPicks.get(`${data.edition}|${page.id}`);
    if (ai?.length) picks[page.id] = [...(picks[page.id] || []), ...ai];
  });
  if (!state.ranked) rerank();
  return {
    ok: true,
    configured: true,
    admin: true,
    edition: data.edition,
    fetchedAt: data.fetchedAt,
    windowHours: data.windowHours,
    counts: data.counts,
    sources: data.sources,
    pages: data.pages,
    stories: data.stories,
    picks,
    ranked: state.ranked || {},
    publish: { connected: false },
    ...(stale ? { stale: true } : {}),
    ...(revalidating ? { revalidating: true } : {}),
  };
}

// ─── HTTP ───────────────────────────────────────────────────────────────────
function json(statusCode, body, cache = NO_STORE) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': cache, Vary: 'Authorization' },
    body: statusCode === 204 ? '' : JSON.stringify(body),
  };
}

// The database decides who is an admin (same RPC as ai-status.js). Any failure means "not an admin".
async function isAdmin(token) {
  if (!token) return false;
  try {
    const config = authConfig();
    const response = await fetch(`${config.url}/rest/v1/rpc/is_es_designer_admin`, {
      method: 'POST',
      headers: { apikey: config.publishableKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return false;
    return (await response.json()) === true;
  } catch {
    return false;
  }
}

function notConfiguredReply(cfg) {
  return json(200, {
    ok: true, configured: false, admin: true, reason: cfg.reason === 'url-missing' ? 'url-missing' : 'not-configured',
    message: MESSAGES.notConfigured, stories: [], pages: [], picks: {}, ranked: {}, publish: { connected: false },
  }, NO_STORE);
}

function upstreamReason(error) {
  const code = error?.code || 'network';
  if (code === 'timeout') return 'timeout';
  if (code === 'bad-shape' || code === 'bad-json') return 'bad-shape';
  return 'upstream';
}

async function diagReply(cfg) {
  const env = envOf();
  // A test fetch when the last one is over a minute old (read-only GET of the configured feed).
  if (cfg.configured && (!state.lastFetch || nowMs() - Date.parse(state.lastFetch.at) > FORCE_MIN_MS)) {
    try { await getData(cfg, { fresh: true }); } catch { /* recorded in state.lastFetch */ }
  }
  const editorPages = [...aiPicks.keys()].filter(k => state.data && k.startsWith(`${state.data.edition}|`)).length;
  return json(200, {
    ok: true,
    diag: {
      configured: cfg.configured,
      reason: cfg.reason,
      matched: cfg.matched,
      form: cfg.form,
      host: cfg.host,
      urlVar: cfg.urlVar,
      keyVar: cfg.keyVar,
      skipped: cfg.skipped,
      keyBlocked: cfg.keyBlocked,
      sources: SOURCES.map(src => ({ ...(src.primary ? { primary: src.primary } : {}), url: src.url, key: src.key })),
      matchingEnvNames: Object.keys(env).filter(name => MATCH_ENV.test(name)).sort(),
      auth: cfg.auth,
      pathAppended: cfg.pathAppended,
      cache: {
        hasData: Boolean(state.data),
        ageSec: state.data ? Math.round((nowMs() - state.at) / 1000) : null,
        edition: state.data ? state.data.edition : null,
        stories: state.data ? state.data.stories.length : 0,
      },
      lastFetch: state.lastFetch ? { ...state.lastFetch } : null,
      aiEditor: { gateway: gatewayConfigured(), switchedOff: featureDisabled(FEATURE), cachedPages: editorPages },
    },
  }, NO_STORE);
}

async function handleGet(event, cfg) {
  const params = event.queryStringParameters || {};
  if (params.diag === '1' || params.diag === 'true') return diagReply(cfg);
  if (!cfg.configured) return notConfiguredReply(cfg);
  try {
    const got = await getData(cfg, { fresh: String(params.fresh || '') === '1' });
    return json(200, replyFrom(got), CACHE_DATA);
  } catch (error) {
    return json(502, { ok: false, configured: true, reason: upstreamReason(error), error: MESSAGES.upstream }, NO_STORE);
  }
}

function rememberAi(edition, pageId, picks) {
  const key = `${edition}|${pageId}`;
  aiPicks.set(key, picks);
  // Keep a few editions at most.
  while (aiPicks.size > 400) aiPicks.delete(aiPicks.keys().next().value);
  if (state.data && state.data.edition === edition) rerank();
}

function limited(kind, message) {
  return json(200, { ok: true, ai: false, limited: kind, message }, NO_STORE);
}

async function handleEditor(event, cfg, auth, body) {
  const pageId = pageIdOf(body.page);
  const edition = text(body.edition, 60);
  if (!pageId || !edition || pageId !== String(body.page || '')) return json(400, { ok: false, reason: 'bad-request', error: 'Pick a page first.' });
  if (!cfg.configured) return notConfiguredReply(cfg);
  let got;
  try { got = await getData(cfg); } catch (error) {
    return json(502, { ok: false, configured: true, reason: upstreamReason(error), error: MESSAGES.upstream });
  }
  const data = got.data;
  if (edition !== data.edition) return json(409, { ok: false, reason: 'edition-changed', edition: data.edition, error: MESSAGES.editionChanged });
  const page = data.pages.find(p => p.id === pageId);
  if (!page) return json(400, { ok: false, reason: 'unknown-page', error: 'That page is not in the feed.' });
  // The page's top stories that have no API pick (the ranker's own order, AI picks left out).
  const ranked = rank(page, data.stories, { picks: data.picks[page.id] || [], now: nowMs(), windowHours: data.windowHours });
  const candidates = ranked.filter(r => r.from === 'rank' && !r.offRule).slice(0, EDITOR_STORIES);
  if (!candidates.length) return json(400, { ok: false, reason: 'no-stories', error: `No stories for ${page.name} need the AI editor.` });
  const byId = new Map(data.stories.map(s => [s.id, s]));
  const stories = candidates.map(c => byId.get(c.id));
  const ids = stories.map(s => s.id);
  // One run per page per edition: the key leaves out the candidate ids, so the
  // ranker's drift within an edition (recency) never pays for a second run.
  const keyParts = [PROMPT_VERSION, data.edition, page.id];
  const memoKey = keyParts.join('|');
  const scoreOf = new Map(candidates.map(c => [c.id, c.score]));
  const finish = (picks, cached, calls) => {
    rememberAi(data.edition, page.id, picks);
    return json(200, { ok: true, ai: true, cached, calls, page: page.id, edition: data.edition, picks }, NO_STORE);
  };

  // Cached (this instance, then the shared cache): free, no gates.
  const memo = editorMemo.get(memoKey);
  if (memo && nowMs() - memo.at < EDITOR_CACHE_MS) return finish(memo.picks, true, 0);
  const shared = await sharedCache.get(FEATURE, keyParts);
  if (Array.isArray(shared) && shared.length) {
    editorMemo.set(memoKey, { at: nowMs(), picks: shared });
    return finish(shared, true, 0);
  }

  if (featureDisabled(FEATURE)) return limited('off', featureOffMessage(FEATURE));
  if (!gatewayConfigured()) return limited('no-gateway', MESSAGES.noGateway);
  // Two tabs or two admins clicking the same page and edition at once share one call.
  const running = editorInflight.get(memoKey);
  if (running) {
    const shared2 = await running.catch(() => null);
    return shared2 && shared2.picks.length ? finish(shared2.picks, true, 0) : json(502, { ok: false, reason: 'ai-failed', error: MESSAGES.aiFailed });
  }
  const token = bearerToken(event.headers);
  const [gate, overHour] = await Promise.all([aiSpendGate(token, { feature: FEATURE }), userOverHourlyLimit(token)]);
  if (freeModeGate(gate)) return limited('free', freeModeNotice(gate.free));
  if (gate) return json(gate.status, { ok: false, reason: gate.reason, error: gate.error });
  if (overHour) return limited('hourly', MESSAGES.hourly);
  // Re-check after the gates (another request may have started meanwhile).
  const late = editorInflight.get(memoKey);
  if (late) {
    const shared3 = await late.catch(() => null);
    return shared3 && shared3.picks.length ? finish(shared3.picks, true, 0) : json(502, { ok: false, reason: 'ai-failed', error: MESSAGES.aiFailed });
  }

  const { system, user } = buildEditorPrompt(page, stories);
  const call = deps.toolCall || AIX.toolCall;
  // At most 2 model calls per click: the answer, plus one repair turn only when
  // fewer than half of the stories got a usable card.
  const enough = Math.ceil(ids.length / 2);
  const work = (async () => {
    const run = await AIX.jsonCall({
      ask: messages => call({
        feature: FEATURE,
        tier: 'fast',
        fallbackTier: 'light',
        system,
        messages,
        json: true,
        maxTokens: EDITOR_MAX_TOKENS,
        timeoutMs: EDITOR_TIMEOUT_MS,
        context: false,
        track: { feature: FEATURE, email: auth.user?.email, token },
      }),
      messages: [{ role: 'user', content: user }],
      validate: parsed => {
        const { picks, errors } = parseEditor(parsed, byId, ids);
        return picks.length >= enough ? { ok: true, value: picks } : { ok: false, value: picks, errors: errors.length ? errors : ['no usable picks'] };
      },
    });
    const picks = (Array.isArray(run.value) ? run.value : []).map(p => ({ ...p, score: scoreOf.get(p.id) || 0 }));
    return { picks, calls: 1 + (run.repaired ? 1 : 0) };
  })();
  editorInflight.set(memoKey, work);
  let result;
  try {
    result = await work;
  } catch (error) {
    // Budget / switch-off errors are turned into the calm free-mode reply by withAiMode.
    if (error?.code === 'free-mode' || error?.code === 'feature-off') throw error;
    return json(502, { ok: false, reason: 'ai-failed', error: MESSAGES.aiFailed });
  } finally {
    editorInflight.delete(memoKey);
  }
  const { picks, calls } = result;
  if (!picks.length) return json(502, { ok: false, reason: 'ai-failed', error: MESSAGES.aiFailed });
  editorMemo.set(memoKey, { at: nowMs(), picks });
  while (editorMemo.size > 300) editorMemo.delete(editorMemo.keys().next().value);
  sharedCache.set(FEATURE, keyParts, picks, 1).catch(() => {});
  return finish(picks, false, calls);
}

async function handler(event) {
  const method = String(event.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') return json(204, null);
  const env = envOf();
  if (/^(off|0|false|no)$/i.test(String(env.FRAMEUP_NEWSROOM || '').trim())) return json(404, { ok: false, reason: 'off' });
  if (method !== 'GET' && method !== 'POST') return json(405, { ok: false, error: 'Use GET or POST.' });
  const auth = await verifyEsUser(event);
  if (!auth.ok) return json(auth.statusCode, { ok: false, error: auth.error });
  if (!(await isAdmin(bearerToken(event.headers)))) return json(403, { ok: false, reason: 'admin-only', error: MESSAGES.adminOnly });
  const cfg = resolveEnv(env);
  if (method === 'GET') return handleGet(event, cfg);
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { ok: false, reason: 'bad-request', error: 'Invalid request.' }); }
  if (!body || typeof body !== 'object' || body.mode !== 'editor') return json(400, { ok: false, reason: 'bad-request', error: 'Unknown request.' });
  return handleEditor(event, cfg, auth, body);
}

exports.handler = withAiMode(handler);

exports._test = {
  resolveEnv, classify, normalise, rank, rankAll, scoreStory, grounded, cardIssues, corpusOf, numbersIn,
  dnaWords, dnaHit, parseDna, ruleHit, singular, SOURCES, PENALTY, buildEditorPrompt, parseEditor, captionFor, isAdmin, storyBlock,
  BUCKETS, HOOKS, ENV_ORDER, PROMPT_VERSION, EDITOR_SYSTEM, MESSAGES,
  FRESH_MS, STALE_MAX_MS, FORCE_MIN_MS, RANKED_MAX, EDITOR_STORIES, EDITOR_MAX_TOKENS,
  reset() {
    state.data = null; state.at = 0; state.inflight = null; state.lastFetch = null; state.ranked = null;
    aiPicks.clear(); editorMemo.clear(); editorInflight.clear();
    deps.fetch = null; deps.toolCall = null; deps.now = () => Date.now(); deps.env = null;
  },
  setDeps(next = {}) {
    if ('fetch' in next) deps.fetch = next.fetch;
    if ('toolCall' in next) deps.toolCall = next.toolCall;
    if ('aiText' in next) deps.toolCall = next.aiText;
    if ('now' in next) deps.now = next.now || (() => Date.now());
    if ('env' in next) deps.env = next.env;
  },
  setCacheAge(ms) { if (state.data) state.at = nowMs() - ms; },
  state,
};
