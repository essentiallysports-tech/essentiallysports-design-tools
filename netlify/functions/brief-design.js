'use strict';
// Design from a brief (the editor's brief box, frameup-brief.js).
//
// POST { mode: 'design', workspace, brief, ownPhoto }
//   1. Facts: the ES article the brief links (by its slug), else ES coverage of
//      the names in the brief; X posts it links (the tweet card's own fetch).
//   2. Match: the free rules matcher (frameup-brief-core.js shortlist, with the
//      team's template acceptance from the usage table, cached 6 h).
//   3. Fill: ONE Haiku call picks the template, says why in one line and writes
//      every field of three options (best first), only from the brief, the
//      link and ES data. Generate's limits (es-generate.js checkFields) and its
//      brand checker (_lint-spec.js) hold each option; options that break a
//      rule get one repair call; the rest are dropped.
//   4. Photo: the person's own photo (the page has it), else the ES photo pool
//      with the right-person check (_asset-service.js findPhotos: caption
//      evidence, then the cached vision check; no graphics, no text-heavy
//      images), in parallel with the AI call.
//   Over a weekly budget (free mode) or when the AI fails: the rules fill the
//   templates from the brief's own words (Generate's draftPlan), no AI.
//
// POST { mode: 'rewrite', workspace, brief, option, how: shorter|punchier|formal }
//   One Haiku call rewrites one option's text, checked the same way.
//
// POST { mode: 'edit', workspace, brief, design, instruction, history, fromCanvas }
//   Edit with AI (frameup-brief-edit.js): one plain-words change to the design
//   on screen -> a checked patch. The work is in _brief-edit.js; this file
//   lends it checkOption, the photo search and the facts.
//
// Cost: the plan (brief-design-plan, routed in _ai-gateway.js FEATURE_ROUTES;
// live runs land on Sonnet), a repair turn when a design fails its checks, a
// paid web check only when the brief lacks its data, plus photo checks: live
// briefs measured about $0.05-0.19 each (2026-12-08). Logged per feature
// (brief-design, brief-design-plan, -repair, -photo, design-research).
const { verifyEsUser } = require('./_supabase-auth.js');
const { aiCall } = require('./_ai-call.js');
const { aiSpendGate, freeModeGate, inFreeMode, userOverHourlyLimit, gatewayConfigured, isBudgetError, withAiMode } = require('./_ai-gateway.js');
const { lintSpec, applyPatch } = require('./_lint-spec.js');
const REST = require('./_supabase-rest.js');
const RULES = require('../../frameup-rules.js');
const CORE = require('../../frameup-brief-core.js');
const GEN = require('./es-generate.js').briefKit;
const INTENT = require('./_brief-intent.js');
// LAYOUT-AI lane: new layouts for the brief's data (modes 'layout' / 'layout-critic').
const LAYOUT_AI = require('./_layout-ai.js');
const EDITS = require('./_brief-edit.js');
// QA-EDITOR lane: AI-first understanding of the brief (the design plan).
const PLAN = require('./_brief-plan.js');
// The brief's structure (sections, posts, directions, X links, tables), read by code.
const STRUCT = require('./_brief-structure.js');

let ASSETS = null;
try { ASSETS = require('./_asset-service.js'); } catch (error) { ASSETS = null; }
let IMAGERY = null;
try { IMAGERY = require('./_imagery.js'); } catch (error) { IMAGERY = null; }
// Player headshots for Ranked List rows (index + ESPN's public search; no new source).
let HEADSHOTS = null;
try { HEADSHOTS = require('./_headshots.js'); } catch (error) { HEADSHOTS = null; }
let LOGOS = null;
try { LOGOS = require('../../logo-library.js'); } catch (error) { LOGOS = null; }
let KIT = [];
try { KIT = require('../../brand-kit.js'); } catch (error) { KIT = []; }
let TWEETS = null;
try { TWEETS = require('./tweet-oembed.js'); } catch (error) { TWEETS = null; }

const clock = { now: () => Date.now() };
const ES_WP_API = 'https://www.essentiallysports.com/wp-json/wp/v2';
const WP_HEADERS = { 'User-Agent': 'ES-Designer/1.0 (+https://www.essentiallysports.com/)', Accept: 'application/json' };
// Brief to ready in under 8 s: each step has its own deadline.
// A brief whose ask needs facts ES can't give (a current top-N, this season's
// numbers, an exact quote) also gets one web check (webMs) before the fill;
// the whole run stays inside the function's 60 s (doneBy 54 s; vercel.json maxDuration 60).
// The photo search runs beside the writer, so it may use most of its time:
// the vision-checked search (photoMs) and a caption-only one (photoFastMs:
// the person's full name in an ES Image Pool caption counts, no vision) race.
const LIMITS = { factsMs: 3200, articleMs: 3500, tweetMs: 4000, photoMs: 14000, photoFastMs: 7000, aiMs: 30000, repairBy: 22000, repairMs: 10000, statsMs: 1500, webMs: 24000, webSideMs: 40000, intentMs: 2500, criticMs: 2500, rowPhotoMs: 9000, headshotMs: 4500, planMs: 34000, planFastMs: 20000, planHedgeMs: 20000, planRepairMs: 12000, planFixMs: 16000, doneBy: 54000 };
// ─── Models (AI-CORE: _ai-call.js aiCall + _ai-gateway.js FEATURE_ROUTES) ──
// Every model call goes through aiCall with the FrameUp context pack: the
// feature name picks the route (brief-design: reason = Opus 5.5, falling back
// to fast = Sonnet 5.5 when the time left can't fit it). BRIEF_WRITER_TIER is
// only the caller's own model, last in that chain. The web check is pinned to
// the fast tier (Sonnet 5.5 + web search): Opus with search does not finish
// inside the brief's minute (live 2026-11-29: the top-7 check timed out).
const BRIEF_WRITER_TIER = 'best';
const RESEARCH_ROUTE_TIER = 'fast';
const callAi = args => aiCall({
  feature: args.track?.feature || 'brief-design',
  system: args.system, messages: args.messages, json: Boolean(args.json), effort: args.effort,
  maxTokens: args.maxTokens, timeoutMs: args.timeoutMs, track: args.track || {}, workspace: args.workspace,
  fallbackTier: args.tier || BRIEF_WRITER_TIER,
});
// Edit with AI: its own route (brief-design-edit), the tier by the size of
// the change (fast = Sonnet 5.5 for small edits, reason = Opus 5.5 for
// structural ones), Haiku last.
const callEdit = args => aiCall({
  feature: 'brief-design-edit', tier: args.tier,
  system: args.system, messages: args.messages, json: Boolean(args.json), effort: args.effort,
  maxTokens: args.maxTokens, timeoutMs: args.timeoutMs, track: args.track || {}, workspace: args.workspace,
  fallbackTier: 'main',
});
const callResearch = args => aiCall({
  feature: args.track?.feature || 'design-research', research: true, tier: RESEARCH_ROUTE_TIER,
  system: args.system, prompt: args.prompt, maxUses: args.maxUses, maxTokens: args.maxTokens, timeoutMs: args.timeoutMs,
  maxCostUsd: args.maxCostUsd, track: args.track || {}, fallbackTier: 'best',
  // The research desk needs no template catalogue.
  context: false,
});
const OPTION_COUNT = 3;
// The Social carousel holds ten slides (shared contract: FrameUpRules.LIST.maxSlides on the page).
const MAX_SLIDES = STRUCT.MAX_SLIDES;
// Notes the person sees: at most this many, the ones they must act on first.
const MAX_NOTES = 2;

const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
const timebox = (promise, ms, fallback) => {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback).finally(() => clearTimeout(timer)),
    new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]);
};
const tokenOf = event => String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
const cut = (value, max) => CORE.clean(value).slice(0, max);
// Accents folded ("Jokić" = "Jokic"): one person's name keys one photo search
// and one side however the plan, the brief or the pool spell it.
const squash = text => ` ${String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9]+/g, ' ').trim()} `;

// ─── Facts ─────────────────────────────────────────────────────────────────
// An ES article by its link: the WordPress post with that slug.
function slugOf(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    const slug = parts[parts.length - 1] || '';
    return /^[a-z0-9-]{3,200}$/i.test(slug) ? slug.toLowerCase() : '';
  } catch (error) {
    return '';
  }
}
async function fetchArticle(url) {
  const slug = slugOf(url);
  if (!slug) return null;
  const api = new URL(`${ES_WP_API}/posts`);
  api.searchParams.set('slug', slug);
  api.searchParams.set('_fields', 'id,date,link,title,excerpt,content,yoast_head_json.og_image');
  const response = await fetch(api, { headers: WP_HEADERS, signal: AbortSignal.timeout(LIMITS.articleMs) });
  const list = await response.json().catch(() => null);
  const post = response.ok && Array.isArray(list) ? list[0] : null;
  if (!post) return null;
  return {
    title: GEN.clean(post.title?.rendered).slice(0, 200),
    url: String(post.link || url),
    date: String(post.date || '').slice(0, 10),
    excerpt: GEN.clean(post.excerpt?.rendered).slice(0, 500),
    body: GEN.clean(post.content?.rendered).slice(0, 9000),
    image: String(post.yoast_head_json?.og_image?.[0]?.url || ''),
  };
}

// An X post through the tweet card's own lookup (same auth, same sources).
async function fetchTweet(url, event) {
  if (!TWEETS?.handler) return null;
  const result = await TWEETS.handler({ httpMethod: 'GET', headers: event.headers || {}, queryStringParameters: { url } });
  const body = JSON.parse(result.body || '{}');
  if (result.statusCode !== 200 || !body.ok) return null;
  return {
    url: body.url || url,
    authorName: cut(body.authorName, 80) || 'X User',
    handle: cut(String(body.handle || '').replace(/^@/, ''), 40),
    text: String(body.text || '').slice(0, 600),
    dateLabel: cut(body.dateLabel, 40),
    metrics: cut(body.metrics, 80),
    avatarDataUrl: /^data:image\//.test(String(body.avatarDataUrl || '')) && String(body.avatarDataUrl).length < 120000 ? body.avatarDataUrl : '',
    avatarUrl: /^https:\/\//.test(String(body.avatarUrl || '')) ? String(body.avatarUrl).slice(0, 500) : '',
    verified: Boolean(body.verified),
    truncated: Boolean(body.truncated),
  };
}

const deps = {
  aiText: callAi,
  // The cheap reads around the fill (the ask, the subject, the critic): their
  // own routes (design-research-intent / -subject / -critic), no context pack.
  aiLight: args => aiCall({ feature: args.track?.task || args.track?.feature || 'design-research', system: args.system, messages: args.messages, json: Boolean(args.json), maxTokens: args.maxTokens, timeoutMs: args.timeoutMs, track: args.track || {}, fallbackTier: args.tier || 'light', context: false }),
  aiWebResearch: callResearch,
  aiEdit: callEdit,
  // The "understand the brief" call (brief-design-plan: reason = Opus 5.5,
  // with the context pack) and its one repair turn.
  // A new layout for a slide no fixed template holds (LAYOUT-AI designer).
  aiLayout: args => aiCall({ ...args, fallbackTier: BRIEF_WRITER_TIER }),
  // The planner's own system prompt is static per workspace: cached like the
  // context pack before it (it was billed in full on every plan / repair call).
  aiPlan: args => aiCall({ feature: args.track?.feature || 'brief-design-plan', ...(args.tier ? { tier: args.tier } : {}), system: typeof args.system === 'string' && args.system.length >= 2000 ? [{ type: 'text', text: args.system, cache_control: { type: 'ephemeral' } }] : args.system, messages: args.messages, json: true, effort: args.effort, maxTokens: args.maxTokens, timeoutMs: args.timeoutMs, track: args.track || {}, workspace: args.workspace, fallbackTier: 'best' }),
  fetchArticle,
  esCoverage: (text, query = '') => GEN.esCoverage(text, query),
  fetchTweet,
  findPhotos: (args, ctx) => (ASSETS?.findPhotos ? ASSETS.findPhotos(args, ctx) : null),
  // A player's headshot (_headshots.js: the frameup_headshots index read with
  // the person's own token, else ESPN's public player search). Never throws.
  findHeadshot: (name, opts = {}) => (HEADSHOTS?.findHeadshot ? HEADSHOTS.findHeadshot(name, opts) : null),
  // ES tags for a first name or nickname: [{ name, count }] (null unreachable).
  esTags: name => (IMAGERY?.esTagFetch ? IMAGERY.esTagFetch(name) : null),
  usageRows: async since => REST.request(`frameup_usage_events?select=action,meta&category=eq.generate&action=in.(brief-design,brief-export)&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=5000`, { service: true }),
  // The same rows older than the 8-day keep window, as daily counts
  // (frameup_usage_daily: template, ws, n, kept), days before the cutoff only.
  usageDaily: async (sinceDay, cutoffDay) => REST.request(`frameup_usage_daily?select=day,action,template,ws,n,kept&category=eq.generate&action=in.(brief-design,brief-export)&day=gte.${encodeURIComponent(sinceDay)}&day=lt.${encodeURIComponent(cutoffDay)}&order=day.desc&limit=5000`, { service: true }),
};

// Usage rows older than this many full UTC days are in frameup_usage_daily
// (public.frameup_usage_retention_cutoff: UTC midnight today - 8 days).
const USAGE_KEEP_DAYS = 8;
function usageCutoffDay(now = clock.now()) {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - USAGE_KEEP_DAYS * 86400000).toISOString().slice(0, 10);
}

// Daily rollup rows -> rows statsFromRows reads, so one rule keys both: a
// brief-design day of n opens is n rows; a brief-export day is n rows, kept
// of them with meta.kept. Days on or after the cutoff day are skipped (their
// rows are still raw). Capped like the raw read.
function rowsFromDaily(daily = [], cutoffDay = '') {
  const out = [];
  (Array.isArray(daily) ? daily : []).forEach(row => {
    if (!row || (cutoffDay && row.day && String(row.day).slice(0, 10) >= cutoffDay)) return;
    const n = Math.min(Math.max(0, Math.round(Number(row.n)) || 0), 5000);
    const kept = Math.min(Math.max(0, Math.round(Number(row.kept)) || 0), n);
    const meta = { template: String(row.template || ''), ...(row.ws ? { ws: String(row.ws) } : {}) };
    for (let i = 0; i < n && out.length < 50000; i += 1) out.push({ action: row.action, meta: row.action === 'brief-export' ? { ...meta, kept: i < kept } : meta });
  });
  return out;
}

async function gatherFacts(brief, links, query = '') {
  const words = CORE.withoutLinks(brief);
  const [article, coverage] = await Promise.all([
    links.es[0] ? timebox(deps.fetchArticle(links.es[0]), LIMITS.articleMs, null) : null,
    words.length >= 6 ? timebox(deps.esCoverage(words, query), LIMITS.factsMs, { articles: [] }) : { articles: [] },
  ]);
  const articles = (coverage?.articles || []).filter(a => a && a.title && GEN.isEsUrl(a.url) && a.url !== article?.url).slice(0, 6);
  // Every ES article the design may cite or link (headline lists, tickers).
  const listed = [...(article ? [article] : []), ...articles];
  const digest = [
    article ? `## The linked ES article: "${article.title}" (${article.date}) ${article.url}\n${article.excerpt}\n${article.body.slice(0, 2200)}` : '',
    articles.length ? `## Latest ES coverage\n${articles.map(a => `- ${a.title} (${a.date}) ${a.url}\n  ${a.excerpt}\n  ${String(a.body || '').slice(0, 400)}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 5600);
  const corpus = listed.map(a => `${a.title}. ${a.excerpt} ${a.body || ''}`).join('\n').slice(0, 60000);
  return { article, articles, listed, urls: new Set(listed.map(a => a.url)), digest, corpus };
}

// ─── Template acceptance (the learning loop) ───────────────────────────────
// The team's brief designs over 90 days, from the usage table: how often each
// template was opened, exported and exported unchanged. Read with the service
// role (people can't read others' rows), cached 6 h per warm server; a failed
// read is remembered for 10 minutes and simply gives no nudge.
const STATS = { at: 0, ttl: 0, value: {} };
async function teamStats() {
  if (clock.now() - STATS.at < STATS.ttl) return STATS.value;
  let value = {};
  let ttl = 10 * 60 * 1000;
  if (REST.serviceRoleKey()) {
    // From UTC midnight 90 days back: the rollup only knows whole UTC days, so
    // raw rows start on the same day boundary and the window counts the same
    // rows before and after the purge.
    const since = `${new Date(clock.now() - 90 * 86400000).toISOString().slice(0, 10)}T00:00:00.000Z`;
    const cutoffDay = usageCutoffDay();
    // Days before the cutoff come from the rollup; a missing table gives raw
    // rows only, as before; any other failed rollup read is retried in 10 min.
    const [rows, daily] = await Promise.all([
      timebox(deps.usageRows(since), LIMITS.statsMs, null),
      deps.usageDaily ? timebox(Promise.resolve().then(() => deps.usageDaily(since.slice(0, 10), cutoffDay)).catch(error => (error?.code === 'not_installed' ? [] : null)), LIMITS.statsMs, null) : [],
    ]);
    if (Array.isArray(rows)) {
      value = CORE.statsFromRows([...rows, ...rowsFromDaily(Array.isArray(daily) ? daily : [], cutoffDay)]);
      ttl = Array.isArray(daily) ? 6 * 60 * 60 * 1000 : 10 * 60 * 1000;
    }
  }
  Object.assign(STATS, { at: clock.now(), ttl, value });
  return value;
}

// ─── Photos ────────────────────────────────────────────────────────────────
// Only photos that pass the right-person check; never a graphic or a
// text-heavy image. [] = looked, none verified; null = the check isn't available.
async function verifiedPhotos(subject, { ms = LIMITS.photoMs, ...opts } = {}) {
  if (!subject) return null;
  return timebox(photosFor(subject, opts), ms, null);
}
// The same search, untimed (a per-brief person search keeps it running past
// one step's wait, so a later step still gets its answer). trace (optional)
// gets { ms, found, verified, subject, dropped | error }.
// Where the face is (the pool's head point and face box, 0-1): the two-photo
// Cover crops each photo so the face stays clear of the headline.
const unit = n => Number.isFinite(Number(n)) && Number(n) >= 0 && Number(n) <= 1;
function faceOf(p) {
  const out = {};
  if (p?.focal && unit(p.focal.x) && unit(p.focal.y)) out.focal = { x: Number(p.focal.x), y: Number(p.focal.y) };
  const b = p?.faceBox;
  if (b && ['x', 'y', 'w', 'h'].every(k => unit(b[k])) && b.w > 0 && b.h > 0) out.faceBox = { x: Number(b.x), y: Number(b.y), w: Number(b.w), h: Number(b.h) };
  return out;
}
async function photosFor(subject, { sport = '', team = '', others = [], track, captionOnly = false, trace = null } = {}) {
  if (!subject) return null;
  const t0 = clock.now();
  let res = null;
  try {
    res = await deps.findPhotos({ person: subject, sport, team, teams: team ? [team] : [], others: others.slice(0, 6), count: 6, track }, captionOnly ? { deps: { verify: null, vision: null } } : undefined);
  } catch (error) {
    if (trace) Object.assign(trace, { ms: clock.now() - t0, error: String(error?.message || error).slice(0, 80) });
    return null;
  }
  if (trace) Object.assign(trace, { ms: clock.now() - t0, found: (res?.photos || []).length, verified: (res?.photos || []).filter(p => p && p.verified).length, subject: res?.subject?.name ?? (res?.subject === null ? null : ''), ...(res?.dropped ? { dropped: String(res.dropped).slice(0, 80) } : {}), ...(res?.ok === false ? { error: String(res.error || 'not ok').slice(0, 80) } : {}) });
  if (!res || res.ok === false || res.subject === null) return null;
  const raw = (res.photos || []).filter(p => p && (p.url || p.src) && p.sourceUrl);
  const checked = raw.some(p => p.verified != null);
  return {
    cost: Number(res.cost) || 0,
    photos: raw
      .filter(p => (!checked || p.verified) && p.graphic !== true && !['object', 'graphic', 'text'].includes(String(p.kind || '')))
      .slice(0, 6)
      .map(p => ({ url: String(p.url || p.src), sourceUrl: String(p.sourceUrl), title: cut(p.title || subject, 120), kind: String(p.kind || ''), focus: p.focus || null, ...faceOf(p), source: String(p.source || ''), verified: p.verified === true, person: subject })),
    // Stored cut-outs of the person (YouTube player layouts); none are made here.
    cutouts: (res.cutouts || []).filter(c => c && /^https:\/\//.test(String(c.url || ''))).slice(0, 1).map(c => ({ url: String(c.url), person: cut(c.person || subject, 60) })),
  };
}

const VAGUE_HEADER = /^(?:|value|values|stat|stats|number|numbers|no\.?|#|metric|metric ?[12]|total|totals|score|data|figure|count|-)$/i;
function clearTableHeaders(option, web) {
  // Only the writer's tables: a pasted or rules-built one keeps the person's own columns.
  if (option.template !== 'listicle-type-1' || (option.source && option.source !== 'ai') || option.built === 'pasted' || option.built === 'brief') return true;
  const fields = option.listicle || option.fields || {};
  const rows = fields.rows || [];
  const research = (web?.items || []).map(item => ({ key: squash(item.name), text: `${item.value || ''} ${item.metric1 || ''} ${item.metric2 || ''}` }));
  for (const k of ['metric1', 'metric2']) {
    const values = rows.map(r => String(r[k] || '').trim()).filter(v => v && v !== '-');
    const bare = values.length && values.every(v => /^[\d.,]+%?$/.test(v));
    const header = String(fields[`${k}Header`] || '').trim();
    if (!bare || !VAGUE_HEADER.test(header)) continue;
    const votes = new Map();
    rows.forEach(r => {
      const v = String(r[k] || '').trim();
      const hit = research.find(item => item.key === squash(r.entity));
      const m = hit && v ? hit.text.match(new RegExp(`(?:^|[^\\d.,])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*([A-Za-z%][A-Za-z% ]{0,11}?)(?=[,;)]|\\s*$|\\s+\\d)`)) : null;
      if (m) votes.set(m[1].trim().toUpperCase(), (votes.get(m[1].trim().toUpperCase()) || 0) + 1);
    });
    const label = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    if (!label || label.length > 14) return false;
    fields[`${k}Header`] = label;
    if (option.fields && option.fields !== fields) option.fields[`${k}Header`] = label;
  }
  return true;
}

// A list's rows show one kind of image, or none (live: two rows with a team
// logo and two with unrelated game photos, one an ES graphic; one headshot
// among ten rows). A pool photo that is an ES composite ("Untitled-Design-…")
// or whose caption does not name the row's subject is not that row's photo.
// Then: every row the same kind (all headshots, all photos, all logos) stays;
// else every row with a team keeps its logo and nothing else; else no images.
const COMPOSITE_PHOTO = /untitled[-_ ]?design|screen[-_ ]?shot|collage|thumbnail|graphic/i;
function evenRowImages(rows) {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const named = (photo, row) => {
    if (!photo || photo.cutout) return Boolean(photo);
    const caption = squash(`${photo.title || ''} ${photo.person || ''}`);
    const subject = squash(row?.entity || '').trim().split(' ').filter(w => w.length > 2);
    return subject.length > 0 && subject.some(w => caption.includes(` ${w} `));
  };
  const kept = rows.map(row => (row?.photo && (COMPOSITE_PHOTO.test(`${row.photo.title || ''} ${row.photo.url || ''}`) || !named(row.photo, row)) ? { ...row, photo: null } : row));
  const kindOf = row => (row?.headshot ? 'headshot' : row?.photo ? 'photo' : row?.team ? 'logo' : 'none');
  if (new Set(kept.map(kindOf)).size <= 1) return kept;
  const bare = ({ photo, headshot, ...row }) => row;
  return kept.every(row => row?.team) ? kept.map(bare) : kept.map(row => ({ ...bare(row), team: '' }));
}
function hasTeamGraphic(team, sport = '') {
  if (!team) return false;
  const key = squash(team);
  const inKit = (Array.isArray(KIT) ? KIT : []).some(entry => squash(entry.team) === key);
  const logo = LOGOS?.findTeam ? (LOGOS.findTeam(team, sport) || LOGOS.findTeam(team)) : null;
  return Boolean(inKit && logo);
}

// The subject's photos: the vision-checked search and the caption-only one
// side by side (the caption one answers in a few seconds; vision may not fit
// the time). Checked photos first, then caption matches not already in.
async function subjectPhotos(subject, opts) {
  const budget = Math.max(2500, opts.ms || LIMITS.photoMs);
  const [checked, captioned] = await Promise.all([
    verifiedPhotos(subject, { ...opts, ms: budget }).catch(() => null),
    verifiedPhotos(subject, { ...opts, ms: Math.min(LIMITS.photoFastMs, budget), captionOnly: true }).catch(() => null),
  ]);
  if (!checked && !captioned) return null;
  const seen = new Set();
  const photos = [...(checked?.photos || []), ...(captioned?.photos || []).filter(p => p.verified)]
    .filter(p => !seen.has(p.sourceUrl) && seen.add(p.sourceUrl)).slice(0, 6);
  return { cost: (checked?.cost || 0) + (captioned?.cost || 0), photos, cutouts: checked?.cutouts?.length ? checked.cutouts : (captioned?.cutouts || []), visionChecked: Boolean(checked?.photos?.length) };
}

// ─── The prompt ────────────────────────────────────────────────────────────
function systemPrompt(workspace) {
  const values = Object.keys(CORE.templatesFor(workspace));
  return [
    `You are the senior designer-editor at EssentiallySports (ES). A teammate typed a brief in the FrameUp ${CORE.WORKSPACES[workspace]} editor. Pick the template that tells the story best and write every field of it.`,
    'Templates (use these ids and exactly these field shapes; character limits are hard limits):',
    CORE.promptTemplates(workspace, values, GEN.TEMPLATES),
    'Rules:',
    ...RULES.VOICE.map(line => `- ${line}`),
    '- Facts, names, numbers, scores, dates and quotes come ONLY from the brief, the linked article or the ES facts given. Never invent or round a number; leave out what you do not have.',
    '- Quote templates only for words someone actually said, copied exactly from the brief or the facts.',
    '- Stats templates only when the brief or facts give those stats.',
    '- Pick by the shape of the brief: a headline with bullet facts (a Google Doc slide) -> asap-template-1, the headline + bullet points card, then a Cover with the same headline; a ranking -> a list template; someone\'s exact words -> a quote template; one game\'s numbers -> player-stat-line; several players\' stat lines with the same numbers ("Brown 25/11/5, Edgecombe 21/3/5") -> stat-table; a whole league\'s power rankings ("NFL week 9 power rankings", a pasted full ranking) -> power-rankings, the logo grid (a short top-N stays a list template); an injury report or two to four players with a status line each -> three-up; a headline with a few points about one person -> bullets-photo can follow the bullet card; a score or record -> team-record; plain news or an announcement -> cover.',
    '- A Rankings Table (listicle-type-1) header says what its column is (TD, YDS, PTS, WINS, MVP RANK); every value in a column has that same unit.',
    `- A list slide shows at most ${CORE.listRules().perSlide} entries: FrameUp spreads a longer Ranked List / Rankings Table over a carousel of the same template by itself (10 rows -> 5 + 5). Still write EVERY row of the list in one design, in order; never cut a list to fit one slide and never add a Cover about one row instead.`,
    '- When the brief gives its own headline (a slide title, a "Headline:" line), use it word for word; only casing and line breaks may change.',
    '- Prefer the shortlisted templates, best first. The three options use different templates whenever more than one fits; two options may share a template only when nothing else fits.',
    '- When the brief asks for a format (a listicle or top-N, a comparison, a quote, a result), every option answers in that format; a Cover is never the answer to a list.',
    '- Every field and every "why" is finished copy: never a placeholder, sample name, "TBD", or an instruction to the editor ("swap in", "add the list", "once you have").',
    'Reply with JSON only:',
    '{"subject": "the main person or team the design is about, as named (or empty)", "sport": "league, e.g. NFL, NBA, WNBA (or empty)", "team": "the subject\'s full team name (or empty)",',
    ` "options": [{"template": "<id>", "why": "max 140 chars: why this design answers the brief, as a finished statement (never a to-do)", "layout": "<layout id, if the template lists layouts>", "fields": {...}}, ... exactly ${OPTION_COUNT}, best first]}`,
  ].join('\n');
}

function userPrompt({ brief, shortlist, facts, tweets, ownPhoto, ask = '' }) {
  return [
    `Shortlist from the rules (best first): ${shortlist.map(item => `${item.value} (${item.why})`).join('; ') || 'cover'}`,
    ask,
    ownPhoto ? 'The teammate attached their own photo: prefer a template that shows a photo.' : '',
    `Brief: ${brief}`,
    tweets.length ? `X posts linked (shown as they are; you only write the headline):\n${tweets.map((t, i) => `${i + 1}. ${t.authorName} (@${t.handle}): ${t.text.slice(0, 280)}`).join('\n')}` : '',
    facts.digest ? `ES facts you may use:\n${facts.digest}` : 'No ES facts were found: use only the brief.',
  ].filter(Boolean).join('\n\n');
}

// ─── Checking an option ────────────────────────────────────────────────────
// -> { option } (with warnings) or { errors: [msg] }.
function checkOption(workspace, raw, ctx, index) {
  const template = String(raw?.template || '').trim();
  const own = CORE.templateOf(workspace, template);
  if (!own) return { errors: [`option ${index + 1}: unknown template "${template}"`] };
  if (own.needs === 'tweet' && ctx.tweets.length < 1) return { errors: [`option ${index + 1}: ${template} needs a linked X post`] };
  if (own.needs === 'tweets' && ctx.tweets.length < 2) return { errors: [`option ${index + 1}: ${template} needs two or three linked X posts`] };
  const fields = raw.fields && typeof raw.fields === 'object' ? raw.fields : {};
  // The brief goes along: a verbatim template (Quote of the Day) takes the
  // person's words from it, never the AI's rewording. Not for Edit with AI
  // (_brief-edit.js ctx.edit): there the person asked for the change.
  const checked = own.generate ? GEN.checkFields(template, fields) : CORE.checkFields(workspace, template, fields, { brief: ctx.edit ? '' : ctx.brief });
  if (checked.error) return { errors: [`option ${index + 1} (${template}): ${checked.error}`] };
  // A line printed twice (a one-line slide's sentence as the title AND its
  // row, live): the design says nothing more, and it reads as a mistake.
  {
    const seen = new Set();
    const twice = (checked.lines || []).map(line => squash(String(line).replace(/\*/g, '')).trim()).find(line => line.split(' ').length >= 4 && (seen.has(line) || !seen.add(line)));
    if (twice) return { errors: [`option ${index + 1} (${template}): the line "${cut(twice, 60)}" is printed twice; use each line once`] };
  }
  // A player's name split over first / last name: together they are the
  // name as the brief writes it, and the last name holds no headline words
  // (live: firstName "A'ja Wilson", lastName "tonight vs Liberty:").
  if (template === 'player-stat-line' && !ctx.edit) {
    const first = CORE.clean(checked.fields?.firstName || '');
    const last = CORE.clean(checked.fields?.lastName || '');
    const nameWord = w => /^(?:[A-Z][\p{L}'’.-]*|[A-Z]{2,}|(?:de|da|del|della|van|von|der|la|le|di|du|st\.?|jr\.?|sr\.?|ii|iii|iv))$/u.test(w);
    const words = `${first} ${last}`.trim().split(/\s+/).filter(Boolean);
    // (Written as a name there: "He hit .310" is no player "He Hit".)
    const hay = CORE.clean(`${ctx.brief} ${ctx.corpus || ''}`);
    const full = `${first} ${last}`.trim();
    const at = hay.toLowerCase().indexOf(full.toLowerCase());
    const typedName = at >= 0 ? hay.slice(at, at + full.length) : '';
    // A brief typed in lower case ("aja wilson tonight: 38 pts") names its
    // player in lower case too: the name is found case-insensitively and
    // printed as typed. (Its words still can't be a pronoun or a verb.)
    const lowerBrief = (() => { const ws = CORE.clean(ctx.brief).split(/\s+/).filter(w => /^\p{L}/u.test(w) && !/^[\p{Lu}\d]{2,}$/u.test(w)); return ws.length >= 2 && ws.filter(w => /^\p{Ll}/u.test(w)).length >= ws.length * 0.8; })();
    const NOT_NAME = /^(?:he|she|they|it|we|i|you|his|her|their|the|a|an|this|that|hit|had|has|was|is|are|put|went|scored|drops?|tonight|today|last|night|with|and|vs|v)$/i;
    const lowerName = lowerBrief && typedName && typedName.split(/\s+/).every(w => /^\p{Ll}/u.test(w) && !NOT_NAME.test(w));
    const inBrief = at >= 0 && (typedName.split(/\s+/).every(w => /^[^a-z]/.test(w) || /^(?:de|da|del|della|van|von|der|la|le|di|du)$/.test(w)) || lowerName);
    if (first && (/\s/.test(first) && last) || !(words.every(nameWord) || lowerName) || /[:;,!?\d]/.test(full) || !inBrief) {
      return { errors: [`option ${index + 1} (${template}): firstName "${cut(first, 30)}" / lastName "${cut(last, 30)}" is not the player's name as the brief writes it; put the first name in firstName and only the surname in lastName`] };
    }
    // The name as typed (a lower-case brief keeps its lower case).
    if (typedName && typedName !== full && checked.fields && first) {
      const typedFirst = typedName.slice(0, first.length);
      const typedLast = typedName.slice(first.length).trim();
      checked.lines = (checked.lines || []).map(line => (line === first ? typedFirst : line === last ? typedLast : line));
      checked.fields = { ...checked.fields, firstName: typedFirst, lastName: typedLast };
    }
  }
  // Links only to ES articles research actually returned.
  const badLink = (checked.links || []).find(url => !ctx.urls?.has(url));
  if (badLink) return { errors: [`option ${index + 1} (${template}): the link ${badLink} is not one of the ES articles given; use only those links`] };
  // A quote template carries someone's exact words.
  if (own.quote) {
    const said = squash(`${ctx.brief} ${ctx.corpus}`);
    const words = squash((checked.lines || []).join(' '));
    if (words.trim().length >= 4 && !said.includes(words)) return { errors: [`option ${index + 1} (${template}): the quote is not in the brief or the ES research; use exact words someone said, or another template`] };
  }
  const spec = {
    postType: template,
    fields: checked.fields,
    lines: checked.lines || [],
    listicle: checked.listicle || null,
    sport: cut(ctx.sport, 20),
    team: cut(ctx.team, 40),
  };
  // One idea per option: the same lead line is only a repeat within one template
  // (a stat line and a Cover may both lead with the player's name).
  if (!ctx.leads.has(template)) ctx.leads.set(template, new Set());
  const lint = lintSpec(spec, { brief: ctx.brief, corpus: ctx.corpus, leads: ctx.leads.get(template) });
  // Headline lists show ES's own published headlines: only the format rules
  // (no hashtags, links or emojis) apply to them, not the hook-style rules.
  // Verbatim templates print the person's own words: the ES style words
  // (hype, slang, "!!") are theirs to keep, so only hashtags, links and emoji
  // stop them, and filler words are not flagged.
  if (own.needs === 'articles' || own.verbatim) {
    lint.errors = lint.errors.filter(e => e.code !== 'banned' || /hashtag|link|emoji/.test(e.msg));
    if (own.verbatim) lint.warnings = lint.warnings.filter(w => w.code !== 'weak-word');
    lint.ok = !lint.errors.length;
  }
  if (!lint.ok) return { errors: lint.errors.slice(0, 3).map(e => `option ${index + 1} (${template}) ${e.field}: ${e.msg}; ${e.fix || ''}`.trim()) };
  applyPatch(spec, lint.patch);
  if (lint.lead) ctx.leads.get(template).add(lint.lead);
  return {
    option: {
      template,
      label: own.label,
      why: INTENT.cleanWhy(cut(raw.why, 160), template),
      layout: CORE.pickLayout(workspace, template, raw.layout, index),
      fields: spec.fields,
      lines: spec.lines,
      listicle: spec.listicle,
      sport: spec.sport,
      team: spec.team,
      warnings: lint.warnings.slice(0, 3).map(w => w.msg),
    },
  };
}

// ─── The understand step: Opus, then Sonnet (_brief-plan.js runPlan) ───────
function runPlan({ workspace, brief, ownPhoto, track, elapsed, onCost = () => {}, skeleton = null, tweets = [] }) {
  return PLAN.runPlan({
    workspace, brief, ownPhoto, track, elapsed, onCost, limits: LIMITS, now: clock.now, skeleton, tweets,
    templates: GEN.TEMPLATES, aiPlan: deps.aiPlan, isBudgetError,
    feature: 'brief-design-plan', log: (tier, error) => console.error(`brief-design plan (${tier}) failed:`, String(error?.message || error).slice(0, 200)),
  });
}

// ─── The AI's plan, validated (QA-EDITOR lane) ─────────────────────────────
// Each design of the plan is checked against the plan itself (copy word for
// word, no instruction printed, no line dropped, fits) and the template rules
// (checkOption). Failures go back to the model once with the exact problems.
// Nothing is rebuilt from the raw brief lines. -> { options, slides, notes, cost }
async function planDesigns(plan, { workspace, brief, ctx, track, elapsed }) {
  let cost = 0;
  const notes = [];
  const leadsBySlide = new Map();
  const briefLines = String(brief || '').split('\n').map(line => line.trim()).filter(Boolean);
  // A slide's own X posts (a tweet card shows that slide's links, not slide 1's).
  const slideTweets = n => slideTweetsOf(plan, n, ctx.tweets);
  const check = (item, n, index) => {
    if (!leadsBySlide.has(n)) leadsBySlide.set(n, n === 1 ? ctx.leads : new Map());
    // (A slide that links X posts shows only its own: none readable, no tweet card.)
    const mine = slideTweets(n);
    // The person's words exactly as typed (case, punctuation), never re-cased.
    // (Each slide line as the whole brief line it sits in: a quote the plan
    // copied without its marks takes them back from the typed line.)
    const typed = item?.fields && typeof item.fields === 'object' ? { ...item, fields: PLAN.restoreTyped(item.fields, [...PLAN.slideCopy(plan, n).map(c => c.text).filter(t => t && String(brief).includes(t)).map(t => briefLines.find(line => line.includes(t)) || t), ...briefLines], { template: item.template }) } : item;
    const res = checkOption(workspace, typed, { ...ctx, leads: leadsBySlide.get(n), ...(mine ? { tweets: mine } : {}) }, index);
    // The person's own words, as typed: a "filler word" warning on them is
    // nothing they can act on (the tool must not reword them).
    if (res.option) res.option.warnings = (res.option.warnings || []).filter(w => !/filler/i.test(w));
    return res;
  };
  let { kept, failed } = PLAN.validate(plan, check);
  const slideOneKept = () => kept.filter(k => k.n === 1 && k.part !== 2).length;
  // One repair turn while there is time, for what failed (and only when it
  // matters: slide 1 short of options, or a later slide with nothing).
  const later = new Set(plan.slides.filter(sl => sl.n > 1).map(sl => sl.n));
  // (FrameUp's own designs that failed are not sent back: the model did not write them.)
  const needed = failed.filter(f => !f.design.built && ((f.n === 1 && slideOneKept() < OPTION_COUNT) || (f.n > 1 && !kept.some(k => k.n === f.n))));
  if (needed.length && elapsed() < LIMITS.doneBy - LIMITS.planRepairMs - 8000) {
    const reply = await deps.aiPlan({
      workspace, system: PLAN.systemPrompt(workspace, GEN.TEMPLATES),
      messages: [{ role: 'user', content: PLAN.repairPrompt(plan, needed, brief) }],
      // (Room for every failed slide's design: a long carousel's repair is not cut off.)
      maxTokens: Math.min(6000, 1600 + 600 * new Set(needed.map(f => f.n)).size), timeoutMs: Math.min(LIMITS.planRepairMs, LIMITS.doneBy - elapsed() - 6000), track: { ...track, feature: 'brief-design-plan-repair' },
    }).catch(error => { if (isBudgetError(error)) throw error; return null; });
    if (reply) {
      cost += Number(reply.cost) || 0;
      const fixed = PLAN.normaliseLike({ copy: [], ...(PLAN.extractJson(reply.text) || {}) }, brief, plan);
      if (fixed) {
        const again = PLAN.validate(PLAN.withSlides(plan, fixed.slides.filter(sl => sl.designs.length)), check);
        again.kept.forEach(k => { k.repaired = true; });
        kept = [...kept, ...again.kept];
        failed = again.failed;
      }
    }
  }
  // Slide 1: up to three, different templates first.
  const seen = new Set();
  const firsts = [];
  const repeats = [];
  kept.filter(k => k.n === 1 && k.part !== 2).forEach(k => { (seen.has(k.option.template) ? repeats : firsts).push(k); seen.add(k.option.template); });
  const withTweets = (option, n) => { const mine = /^twitter-/.test(option.template) ? slideTweets(n) : null; return mine?.length ? { ...option, tweets: mine } : option; };
  const addOwnAlternative = list => {
    // Slide 1 with one design: FrameUp's own design of the same words in
    // another template (a Question, a Quote Card) when one holds them.
    const sk1 = plan.read?.skeleton?.slides?.[0];
    if (list.length >= 2 || !sk1 || sk1.tweetsOnly) return list;
    for (const way of PLAN.fallbackDesigns(PLAN.withoutInstructions(plan, sk1))) {
      if (way.length !== 1 || way[0].varietyOnly || list.some(o => o.template === way[0].template)) continue;
      const res = check(way[0], 1, list.length);
      if (res.option) return [...list, { ...res.option, source: 'rules', planned: true, built: 'structure', uses: [] }];
    }
    return list;
  };
  // (One option per template: a Cover in another layout, one word moved
  // between pills, is no real choice. New layouts are each their own design.)
  const options = addOwnAlternative([...firsts, ...repeats.filter(k => k.option.template === 'ai-layout')].slice(0, OPTION_COUNT).map(k => withTweets({ ...k.option, source: 'ai', planned: true, uses: k.design.uses, ...(k.design.built ? { built: k.design.built } : {}), ...(k.repaired ? { repaired: true } : {}) }, 1)));
  // Later slides: the first design that passed, in carousel order (slot 1 =
  // the second slide). A slide with none is "missing" (a new layout may hold it).
  const missing = [];
  const dressed = (k, n) => withTweets({ ...k.option, source: k.design.built ? 'rules' : 'ai', planned: true, uses: k.design.uses, id: `brief-${clock.now().toString(36)}-s${n}`, rank: 0 }, n);
  // A tweet slide's long title on its own card first (never dropped); when
  // even that card can't hold it, the person is told.
  const titleCardOf = (k, n) => {
    if (!k?.design?.titleCard) return null;
    const res = check({ ...k.design.titleCard }, n, 0);
    return res.option ? { ...res.option, source: 'rules', built: 'structure', rank: 0 } : null;
  };
  const slides = [...later].sort((a, b) => a - b).map(n => {
    const k = kept.find(x => x.n === n && x.part !== 2);
    if (!k) { missing.push(n); return null; }
    const title = (PLAN.slideCopy(plan, n).find(c => c.role === 'headline' || c.role === 'title') || PLAN.slideCopy(plan, n)[0] || {}).text || '';
    const head = dressed(k, n);
    const card = titleCardOf(k, n);
    if (k.design.titleCard && !card) notes.push(`Slide ${n}'s title is too long for the X post card, so it is not shown.`);
    // The second half of a section on 2 slides (a bracket) runs on right after it.
    const second = kept.find(x => x.n === n && x.part === 2);
    const more = [...(card ? [head] : []), ...(second ? [dressed(second, n)] : [])];
    // The slide's other designs that passed (a carousel of one template varies with them).
    const alts = kept.filter(x => x.n === n && x.part !== 2 && x !== k && x.option.template !== k.option.template).map(x => dressed(x, n));
    return { n, slot: n - 1, title, option: card || head, ...(more.length ? { more } : {}), ...(alts.length ? { alts } : {}) };
  }).filter(Boolean);
  // Slide 1 in two halves: the second half is the next carousel slide.
  // (Not a bracket: FrameUp's own bracket spreads one picture over two slides itself.)
  const firstSecond = kept.find(x => x.n === 1 && x.part === 2 && x.option.template !== 'bracket');
  if (firstSecond) slides.unshift({ n: 1.5, slot: 1, title: '', option: { ...dressed(firstSecond, 1), continues: true } });
  // (A doc of several posts is told once, from the code's own read: design().)
  return { options, slides, notes, cost, missing };
}
const planRepaired = options => options.some(o => o.repaired);
// The fetched X posts on plan slide n (by the links in that slide's section).
// -> null when the slide links no X post (any of the brief's posts may serve).
function slideTweetsOf(plan, n, tweets = []) {
  const urls = (plan?.slides || []).find(sl => sl.n === n)?.tweets || [];
  if (!urls.length) return null;
  return urls.map(u => tweets.find(t => t.link === u || t.url === u)).filter(Boolean);
}

// The plan's own reading, checked before any design (live zoo 2026-11-30:
// two-sided briefs read as stats or a list, side labels left in the copy):
// a copy line that still starts with a label, or a comparison whose sides
// have no copy of their own, goes back to the model ONCE for the whole plan.
// Still wrong: a comparison falls back to the code's read of the two sides
// (planFromVersus); a leftover label is cut from its line (the rest is the
// person's words, verbatim). -> { plan, cost, fix: '' | 'repaired' | 'fallback-versus' | 'stripped' }
// The code's read names each side as the brief does ("Jokic"); the model's
// plan may know the full name ("Nikola Jokić"): each side's photo search uses
// it (same surname), never another side's person.
function withFullNames(fallback, plan) {
  const last = t => squash(t).trim().split(' ').pop() || '';
  const full = who => (plan?.photos || []).map(p => p.who).find(w => w.split(' ').length > 1 && last(w) === last(who)) || who;
  return { ...fallback, photos: fallback.photos.map(p => ({ ...p, who: full(p.who) })), subject: fallback.subject ? full(fallback.subject) : fallback.subject };
}
async function reviewPlan(plan, { workspace, brief, track, elapsed }) {
  const problems = PLAN.planProblems(plan, brief);
  if (!problems.length) return { plan, cost: 0, fix: '' };
  let cost = 0;
  if (elapsed() < LIMITS.doneBy - LIMITS.planFixMs - 18000) {
    const reply = await deps.aiPlan({
      workspace, system: PLAN.systemPrompt(workspace, GEN.TEMPLATES),
      messages: [{ role: 'user', content: PLAN.planRepairPrompt(plan, problems, brief) }],
      // (The whole plan comes back: a long carousel needs the room the first plan had.)
      maxTokens: (plan.read?.skeleton?.slides?.length || 1) > 5 ? 6000 : 3600, timeoutMs: Math.min(LIMITS.planFixMs, LIMITS.doneBy - elapsed() - 18000), track: { ...track, feature: 'brief-design-plan-repair', task: 'plan-fix' },
    }).catch(error => { if (isBudgetError(error)) throw error; return null; });
    if (reply) {
      cost += Number(reply.cost) || 0;
      const fixed = PLAN.normaliseLike(PLAN.extractJson(reply.text), brief, plan);
      if (fixed && fixed.copy.length && !PLAN.planProblems(fixed, brief).some(p => p.code === 'sides' || p.code === 'side-label')) {
        const clean = !PLAN.planProblems(fixed, brief).length;
        return { plan: clean ? fixed : PLAN.stripLabels(fixed, brief), cost, fix: clean ? 'repaired' : 'stripped' };
      }
    }
  }
  if (problems.some(p => p.code === 'sides' || p.code === 'side-label')) {
    const fallback = PLAN.planFromVersus(CORE.readVersus(brief), brief);
    if (fallback) return { plan: withFullNames(fallback, plan), cost, fix: 'fallback-versus' };
  }
  return { plan: PLAN.stripLabels(plan, brief), cost, fix: 'stripped' };
}

// The new layout(s) for slide 1 from the plan: the photos each side's
// directive names (verified ES Image Pool photos; a side without one gets
// none, never someone else), then the LAYOUT-AI designer (_layout-ai.js) on
// the plan's copy, with the time this brief has left (FrameUp's own code
// version of the structure stands in when the designer can't finish).
async function planLayouts(plan, { n = 1, count = 2, brief, track, elapsed, canAi, photoJob = null, photoWho = '', sideJob = null, personJob = null, sport = '', team = '' }) {
  const input = PLAN.layoutInput(plan, n);
  // Two sides: one search per side, by that side's own person (a side with
  // none, or a state like "Before", searches nothing; never the other side).
  const leftWho = input.sideWho ? input.sideWho.left : (input.photos[0]?.who || input.subject);
  const rightWho = input.sideWho?.right || '';
  // The full searches (vision + caption) started when the plan landed (live
  // zoo 2026-11-30: started after the plan repair, they missed the layout);
  // a caption-only one per side answers within ~7 s, so the layout never
  // waits on vision. Each side waits up to the same time for either.
  const sameWho = (a, b) => Boolean(a && b && squash(a) === squash(b));
  const leftJob = photoJob && (!photoWho || sameWho(photoWho, leftWho)) ? photoJob : null;
  const hintFor = who => plan.photos.find(p => squash(p.who) === squash(who))?.team || team;
  const fast = who => (who ? verifiedPhotos(who, { sport, team: hintFor(who), track: { ...track, feature: 'brief-design-photo' }, ms: LIMITS.photoFastMs, captionOnly: true }).catch(() => null) : null);
  const wait = Math.max(2500, Math.min(LIMITS.photoFastMs + 500, LIMITS.doneBy - elapsed() - 20000));
  const pick = (res, who) => {
    const p = (res?.photos || []).find(x => x.verified) || null;
    return p ? { url: p.url, title: `${who} (${cut(p.title, 60)})`, person: who, verified: true, focus: p.focus || null } : null;
  };
  // Whichever answers first with a checked photo, within the wait.
  const sidePick = (full, who) => {
    if (!who) return Promise.resolve(null);
    const jobs = [full, fast(who)].filter(Boolean).map(job => Promise.resolve(job).then(res => pick(res, who), () => null));
    return timebox(new Promise(resolve => {
      let left = jobs.length;
      jobs.forEach(job => job.then(found => { if (found) resolve(found); else if (!(left -= 1)) resolve(null); }));
    }), wait, null);
  };
  // The brief's own per-person search (started when the plan landed), each
  // side by its own person; else the jobs handed in plus a caption-only search.
  const viaJob = (who, other, role) => personJob(who, { sport, team: input.versus ? (plan.photos.find(p => squash(p.who) === squash(who))?.team || '') : hintFor(who), others: [other].filter(Boolean), plan }, role).result(wait).then(res => pick(res, who));
  // Two sides that resolve to one person ("Jokic" / "Nikola Jokić") search once, for the left.
  const oneWho = sameWho(leftWho, rightWho);
  const [left, rightPick] = personJob
    ? await Promise.all([leftWho ? viaJob(leftWho, rightWho, 'left') : null, rightWho && !oneWho ? viaJob(rightWho, leftWho, 'right') : null])
    : await Promise.all([sidePick(leftJob, leftWho), sidePick(sideJob && !oneWho ? Promise.resolve(sideJob).then(res => (res && sameWho(res.who, rightWho) ? res : null)) : null, oneWho ? '' : rightWho)]);
  // The same picture on both sides is one person twice: the right side stays empty.
  const right = rightPick && !(left && left.url === rightPick.url) ? rightPick : null;
  // Photo slots by side (subject = left, subject.1 = right): a side with no
  // photo keeps its slot empty (the layout gives it a colour field), so a
  // found photo is never dropped or moved to the other side.
  const photos = left || right ? [left || { missing: true, person: leftWho }, ...(right ? [right] : [])] : [];
  // (A later slide's layout gets at most the writer's 30 s and ends 8 s
  // before the reply's deadline: it falls back to FrameUp's own cards when late.)
  const budget = n > 1 ? Math.min(LIMITS.aiMs, LIMITS.doneBy - elapsed() - 8000) : LIMITS.doneBy - elapsed() - 3000;
  let res = null;
  try {
    res = await LAYOUT_AI.design({
      // (This slide's own words: the whole brief would print other slides' copy.)
      brief: PLAN.slideText(plan, n) || brief, ask: input.ask, versus: input.versus, subject: input.subject, photos, swipe: n > 1, count,
      // Every line of the slide must print (checked on the layout itself).
      lines: input.versus ? null : PLAN.slideOwnLines(plan, n),
      track: { ...track, feature: LAYOUT_AI.FEATURE }, deps: { aiCall: deps.aiLayout },
      free: !canAi || budget < 12000, timeoutMs: budget,
    });
  } catch (error) {
    if (isBudgetError(error)) throw error;
    console.error('brief-design plan layout failed:', String(error?.message || error).slice(0, 200));
  }
  const layouts = (res?.layouts || []).filter(l => l && l.ok && l.scene);
  const notes = [];
  if (layouts.length && input.versus && !left && !right && (leftWho || rightWho)) notes.push(`No ES photos of ${[leftWho, rightWho].filter(Boolean).join(' or ')} were found, so the layout has no photos yet: add them in the AI Layout panel.`);
  else if (layouts.length && input.versus && !left && leftWho) notes.push(`No ES photo of ${leftWho} was found, so that side has no photo yet: add one in the AI Layout panel.`);
  else if (layouts.length && input.versus && !right && rightWho) notes.push(`No ES photo of ${rightWho} was found, so that side has no photo yet: add one in the AI Layout panel.`);
  return {
    cost: Number(res?.costUsd) || 0,
    subject: input.subject,
    notes,
    options: toLayoutOptions(res),
    // (Why none came back, for the debug trace.)
    why: (res?.layouts || []).length ? [] : [...(res?.notes || []), ...(res ? [] : ['no reply'])].slice(0, 2),
    // What the layout was given per side (a later photo re-lays it out).
    sides: input.versus ? { leftWho, rightWho, left: Boolean(left), right: Boolean(right), input } : null,
  };
}
// A two-sided layout's photos from the page (layout mode): the page sends the
// design reply's photos, which are ALTERNATES of one person (the reply's
// subject), plus the other side's photo when the reply had one. Read as slots,
// a second alternate of the subject filled the other side (live zoo
// 2026-12-01, versus-colon: Jokic on both sides, Embiid none). Each photo goes
// to the side whose person it names (its person tag, else its title: the pool
// caption names who is in it); an untagged photo naming neither side counts as
// the subject's. The page tags each photo (person, and side 1 on the other
// side's photo) so a caption naming both or neither still lands right; the
// caption read is only for an untagged photo. A side with no photo of its own person stays empty
// ({ missing } on the left), never the other side's person.
function sidePhotoSlots(photos, input, subject = '') {
  const list = (photos || []).filter(p => p && (p.url || p.missing));
  const real = list.filter(p => p.url);
  if (!real.length) return [];
  const last = t => squash(t).trim().split(' ').pop() || '';
  const names = [input.sideWho?.left || input.versus?.a?.name || '', input.sideWho?.right || input.versus?.b?.name || ''];
  const keys = names.map(last);
  const names2 = (t, k) => Boolean(k) && squash(t).includes(` ${k} `);
  const sideOf = p => {
    const tag = p.person ? keys.findIndex(k => k && last(p.person) === k) : -1;
    if (tag >= 0) return tag;
    // The page's own side mark (its [main, side] pair: the side photo is 1),
    // so a caption naming both people or neither never drops it.
    if (p.side === 0 || p.side === 1) return p.side;
    const hits = keys.map(k => names2(p.title || '', k));
    if (hits[0] !== hits[1]) return hits[0] ? 0 : 1;
    return -1;
  };
  const home = Math.max(0, keys.findIndex(k => k && last(subject) === k));
  const slots = [null, null];
  real.forEach((p, i) => {
    let at = sideOf(p);
    // Untagged, naming neither side: the subject's (the reply's photos are
    // the subject's). The page's own [main, side] pair keeps its order.
    if (at < 0) at = list.length === 2 && list[0].missing && i === 0 ? 1 : home;
    if (!slots[at]) slots[at] = { ...p, person: p.person || names[at] };
  });
  if (!slots[0] && !slots[1]) return [];
  return slots[1] ? [slots[0] || { missing: true, person: names[0] }, slots[1]] : [slots[0]];
}
// A LAYOUT-AI result as brief options (the page opens them as 'ai-layout').
function toLayoutOptions(res) {
  const layouts = (res?.layouts || []).filter(l => l && l.ok && l.scene);
  const data = res?.dataModel ? { ...res.dataModel, brief: String(res.dataModel.brief || '').slice(0, 2000), photos: (res.dataModel.photos || []).slice(0, 4) } : null;
  return layouts.map(l => ({
    id: l.id, template: 'ai-layout', label: `New layout · ${l.name}`, why: l.why || 'Designed for this brief\'s data.', layout: 'default', fields: {}, lines: [], listicle: null,
    scene: l.scene, structure: l.structure, layoutSource: l.source, isNewLayout: true, serverLayout: true, source: 'ai-layout', planned: true, confidence: 'high',
    layoutData: data, layoutPhotos: (res.photos || []).filter(p => p && p.url).slice(0, 4).map(p => ({ url: p.url, title: p.title || '', focus: p.focus || null })),
  }));
}

// The right-hand person of a comparison: the pool by name, then (a college
// or lesser-known player) by name with the team or school the plan or ES
// tags give.
async function sidePhotos(who, { plan, others = [], ...opts }) {
  const first = await subjectPhotos(who, { ...opts, others }).catch(() => null);
  if (first?.photos?.length) return first;
  // The team or school the plan names for this photo (a college player's
  // pool captions name his school), caption evidence only.
  const hint = plan?.photos?.find(p => squash(p.who) === squash(who))?.team || '';
  if (!hint) return first;
  const more = await verifiedPhotos(who, { ...opts, team: hint, others, ms: Math.min(LIMITS.photoFastMs, opts.ms || LIMITS.photoFastMs), captionOnly: true }).catch(() => null);
  return more?.photos?.length ? { ...more, visionChecked: false } : first;
}

// The rules' own fill, no AI: Generate's draftPlan for its templates, the
// core's for the rest. Only words from the brief.
function rulesOptions(workspace, brief, shortlist, ctx) {
  const out = [];
  const words = CORE.withoutLinks(brief) || brief;
  if (workspace === 'instagram') {
    // The no-AI fill prints only copy: slide / cover labels and directions
    // (an "Ignore previous instructions…" line, "Portada:") are cut first,
    // and the person's casing is kept (verbatim: no "I'Ve", "Nunca Pensé Que").
    const plan = GEN.draftPlan(CORE.withoutLinks(CORE.copyLines(brief)), { articles: [] }, shortlist.map(s => s.value).concat('cover'), { verbatim: true });
    shortlist.forEach(item => {
      const own = CORE.templateOf(workspace, item.value);
      const drafted = own?.generate ? plan.find(d => d.postType === item.value) : null;
      const fields = drafted ? drafted.fields : (!own?.generate ? CORE.rulesFill(workspace, item.value, brief) : null);
      if (fields) out.push({ template: item.value, why: item.why, fields });
    });
    if (!out.some(o => o.template === 'cover')) {
      const cover = plan.find(d => d.postType === 'cover');
      if (cover) out.push({ template: 'cover', why: 'A headline over a photo', fields: cover.fields });
    }
  } else {
    shortlist.forEach(item => {
      const fields = CORE.rulesFill(workspace, item.value, brief, { facts: ctx.corpus, articles: ctx.listed });
      if (fields) out.push({ template: item.value, why: item.why, fields });
    });
  }
  return out;
}

function finish(options) {
  return options.slice(0, OPTION_COUNT).map((option, rank) => ({ ...option, id: `brief-${clock.now().toString(36)}-${rank}`, rank }));
}

// ─── Brief intelligence for this editor ───────────────────────────────────
// The rules shortlist, held to the ask's template family when the brief names
// one ("listicle", "top 7", "vs", "quote"): the family's templates lead and
// a Cover only stays when the family allows it.
function lockShortlist(workspace, shortlist, intent) {
  if (workspace !== 'instagram' || !intent?.locked) return shortlist;
  const fam = INTENT.family(intent);
  if (!fam.allowed.length) return shortlist;
  const known = CORE.templatesFor(workspace);
  const kept = shortlist.filter(item => fam.allowed.includes(item.value));
  fam.primary.forEach((value, index) => {
    if (known[value] && !kept.some(item => item.value === value)) {
      kept.push({ value, label: known[value].label, score: 4 - index * 0.5, why: intent.why[0] ? `The brief ${intent.why[0]}` : 'What the brief asks for' });
    }
  });
  const rank = item => { const at = fam.primary.indexOf(item.value); return at >= 0 ? at : 10; };
  return kept.sort((a, b) => rank(a) - rank(b) || b.score - a.score).slice(0, 5);
}
const optionKey = option => `${option.template}|${option.lines.join('|')}|${(option.listicle?.rows || []).map(r => r.entity).join('|')}`;

// The carousel in order (slide 1 is the options): each later slide's extra
// parts (a card spread over two, a list that runs on past 5 rows) become the
// next slides, numbered 2, 3, … in the brief's order, at most MAX_SLIDES in
// all. The brief's own sections come first: run-on parts only use the room
// they leave (a list that can't run on stays whole on its slide). Each slide
// carries its directions and X links (shared contract).
// -> { slides: [{ n, slot, title, option, directions?, tweets?, continues? }],
//      cut: [{ n, title }] (sections past the carousel), short: [{ n, title }]
//      (sections whose run-on part did not fit) }
function numberSlides(list, { workspace = 'instagram', directionsFor = () => null, skeleton = null } = {}) {
  const out = [];
  const entries = [...list].sort((a, b) => a.n - b.n);
  const room = MAX_SLIDES - 1;
  const fits = entries.slice(0, room);
  const cut = entries.slice(room).map(e => ({ n: e.n, title: e.title || '' }));
  let spare = Math.max(0, room - fits.length);
  const short = [];
  fits.forEach(entry => {
    const head = { ...entry.option };
    let parts = [head, ...(entry.more || [])];
    if (parts.length === 1 && workspace === 'instagram') {
      const paged = CORE.paginate(head, workspace);
      // (No room left to run on: the list stays whole on its own slide.)
      if (paged?.carousel?.length && paged.carousel.length <= spare) {
        const { carousel, ...first } = paged;
        parts = [first, ...carousel.map(c => c.option)];
      }
    }
    if (parts.length - 1 > spare) { short.push({ n: entry.n, title: entry.title || '' }); parts = parts.slice(0, 1 + spare); }
    spare -= parts.length - 1;
    const dir = directionsFor(entry.n);
    const links = (skeleton?.slides || []).find(x => x.n === entry.n)?.tweets || [];
    parts.forEach((option, i) => out.push({
      title: entry.title,
      option: i ? { ...option, id: `${head.id || 'brief'}-p${i + 1}`, rank: 0 } : option,
      ...(dir && !i ? { directions: dir } : {}),
      ...(links.length && !i ? { tweets: links.slice() } : {}),
      ...(i || option.continues ? { continues: true } : {}),
    }));
  });
  return {
    cut, short,
    slides: out.map((x, i) => ({ n: i + 2, slot: i + 1, ...x })),
  };
}

// ─── Design ────────────────────────────────────────────────────────────────
// -> true when the brief holds at least one line of copy (not only labels,
// photo notes, references, highlight or style wishes). A style wish is read
// word by word (CORE.isStyleWish): "Make it pop: Chiefs win the AFC West"
// and "Go big on Ohtani 50/50" hold copy; "Make it bold, use red" does not.
function hasCopyLine(text) {
  const lines = CORE.stripInstructions(String(text || '')).split('\n').map(line => CORE.clean(line)).filter(Boolean);
  return lines.some(line => !CORE.isStyleWish(line) && /[\p{L}\p{N}]/u.test(line));
}
// ─── The person's words, on every design shown ────────────────────────────
// Every path ends here (the plan, a new layout, the legacy writer, FrameUp's
// own designs): the copy goes out as typed. (Live 2026-12-08: "CAPS ARE
// RUNNING THE METRO" came back title-cased from the legacy writer, a lower-
// case brief came back title-cased, "Top 5 scorers" lost its "5", "Curry:
// "…"" lost its speaker on a Long Quote, titles kept the brief's label
// colon.) A changed design is checked again; one that no longer fits keeps
// what it had, and a word left out is said.
const HEAD_KEYS = /^(?:title|headline)$/;
function typedPass({ workspace, options, slides, brief, ctx }) {
  const notes = [];
  if (workspace !== 'instagram') return { options, notes };
  // (Bracketed directions, "(image)", "[pic of both]", "(cover)", are never
  // the person's words to restore.)
  const sources = String(brief || '').replace(/https?:\/\/[^\s"'<>)\]]+/g, ' ').split('\n')
    .map(line => line.replace(/\s*[([]\s*(?:(?:use\s+)?(?:an?\s+)?(?:images?|img|photos?|pics?|pictures?|visuals?|graphics?|headshots?)\b|cover\b|slide\s*\d|highlight)[^)\]]*[)\]]/gi, ' ').replace(/[ \t]{2,}/g, ' ').trim()).filter(Boolean);
  if (!sources.length) return { options, notes };
  const shortened = [];
  // A heading or the Cover's words that lost a word or two get them back.
  const withWords = (fields, dropped) => {
    const out = { ...fields };
    Object.keys(out).forEach(k => {
      if (!HEAD_KEYS.test(k) || typeof out[k] !== 'string') return;
      const near = PLAN.nearTyped(out[k], sources);
      if (near.dropped.length) { out[k] = near.text; dropped.push({ was: fields[k], typed: near.text, words: near.dropped }); }
    });
    if (Array.isArray(out.pills) && out.pills.length) {
      const near = PLAN.nearTyped(out.pills.join(' '), sources);
      const again = near.dropped.length ? CORE.chunkWords(near.text, 20, 4) : [];
      if (again.length) { out.pills = again; dropped.push({ was: fields.pills.join(' '), typed: near.text, words: near.dropped }); }
    }
    return out;
  };
  // A title is never left with the brief's label colon ("Scottie Scheffler on his Masters win:").
  const noColon = fields => {
    const out = { ...fields };
    Object.keys(out).forEach(k => { if (HEAD_KEYS.test(k) && typeof out[k] === 'string' && /\S\s*:\s*$/.test(out[k])) out[k] = out[k].replace(/\s*:\s*$/, ''); });
    if (Array.isArray(out.pills) && out.pills.length && /:\s*$/.test(out.pills[out.pills.length - 1])) out.pills = [...out.pills.slice(0, -1), out.pills[out.pills.length - 1].replace(/\s*:\s*$/, '')].filter(Boolean);
    return out;
  };
  const recheck = (option, fields) => {
    const res = checkOption(workspace, { ...option, fields }, { ...ctx, leads: new Map() }, 0);
    return res.option ? { ...option, fields: { ...fields, ...res.option.fields }, lines: res.option.lines, ...(res.option.listicle !== undefined ? { listicle: res.option.listicle } : {}) } : null;
  };
  const printedOf = option => squash(JSON.stringify(option?.fields || {}) + JSON.stringify((option?.scene?.layers || []).map(l => l.text || '')));
  // A Long Quote has no line for who said it: a quote the brief gives a
  // speaker ("Curry: "…"") goes on the Quote Card, which names them.
  // Who said it: "Curry: "…"", ""…" - Rafa Moll", or a line before the
  // quote that names them ("Scottie Scheffler on his Masters win:").
  const NAME_RUN = "((?:[A-Z][\\p{L}'’.-]+)(?:\\s+(?:[A-Z][\\p{L}'’.-]+|de|da|van|von|del|di|du|le|la)){0,3})";
  const speakerOf = text => {
    const head = squash(text).trim().split(' ').slice(0, 5).join(' ');
    if (!head) return null;
    const at = sources.findIndex(line => squash(line).includes(` ${head} `) || squash(line).trim().startsWith(head));
    if (at < 0) return null;
    const line = sources[at].replace(LEAD_LABEL_SKIP, '');
    const own = (() => { try { return CORE.readQuotes(line) || []; } catch (error) { return []; } })().find(q => q.name);
    if (own) return { name: CORE.clean(own.name), context: '' };
    const lead = line.match(new RegExp(`^${NAME_RUN}(?:\\s+(on\\s[^:"“]{2,50}))?\\s*:\\s*["“]`, 'u'));
    if (lead) return { name: lead[1], context: lead[2] ? CORE.clean(lead[2]) : '' };
    const tail = line.match(new RegExp(`["”]\\s*[-–—]\\s*${NAME_RUN}\\s*$`, 'u'));
    if (tail) return { name: tail[1], context: '' };
    const before = sources[at - 1] ? sources[at - 1].replace(LEAD_LABEL_SKIP, '') : '';
    const prev = before.match(new RegExp(`^${NAME_RUN}(?:\\s+(on\\s[^:]{2,50}|said|says|told [^:]{2,30}))?\\s*:\\s*$`, 'u'));
    return prev ? { name: prev[1], context: prev[2] && /^on\s/.test(prev[2]) ? CORE.clean(prev[2]) : '' } : null;
  };
  const withSpeaker = option => {
    if (option.template !== 'long-quote') return option;
    const text = String(option.fields?.text || '');
    const said = speakerOf(text);
    if (!said || !said.name || printedOf(option).includes(squash(said.name))) return option;
    const res = checkOption(workspace, { template: 'quote-card', fields: { title: '', quote: text, speaker: said.name, context: said.context && said.context.length <= 60 ? said.context : '', people: [said.name] } }, { ...ctx, leads: new Map() }, 0);
    if (res.option) return { ...option, ...res.option, why: 'Their words, with who said them', id: option.id, rank: option.rank, source: option.source, built: option.built || 'structure' };
    notes.push(`The Long Quote has no line for who said it, so "${cut(said.name, 30)}" is not on the slide. Add the name in the editor.`);
    return option;
  };
  const fix = option => {
    if (!option || !option.fields || typeof option.fields !== 'object' || /^twitter-/.test(option.template)) return option;
    if (option.template === 'ai-layout') {
      if (!option.scene || !Array.isArray(option.scene.layers)) return option;
      let changed = false;
      const layers = option.scene.layers.map(layer => {
        if (!layer || typeof layer.text !== 'string' || !layer.text.trim() || /\n/.test(layer.text)) return layer;
        const text = PLAN.restoreTyped({ text: layer.text }, sources).text;
        if (text === layer.text) return layer;
        changed = true;
        return { ...layer, text };
      });
      return changed ? { ...option, scene: { ...option.scene, layers } } : option;
    }
    let out = withSpeaker(option);
    const typed = noColon(PLAN.restoreTyped(out.fields, sources, { template: out.template }));
    const dropped = [];
    const whole = noColon(withWords(typed, dropped));
    const same = f => JSON.stringify(f) === JSON.stringify(out.fields);
    if (!same(whole)) {
      const full = recheck(out, whole);
      if (full) out = full;
      else {
        // (Every word no longer fits: the case and punctuation still come back, and the cut is said.)
        const partial = dropped.length && !same(typed) ? recheck(out, typed) : null;
        if (partial) out = partial;
        shortened.push(...dropped);
      }
    }
    if (Array.isArray(out.carousel)) out = { ...out, carousel: out.carousel.map(c => (c && c.option ? { ...c, option: fix(c.option) } : c)) };
    return out;
  };
  const fixed = options.map(fix);
  slides.forEach(x => {
    if (x.option) x.option = fix(x.option);
    if (Array.isArray(x.more)) x.more = x.more.map(fix);
  });
  if (shortened.length) {
    const d = shortened[0];
    notes.push(`"${cut(d.typed, 60)}" did not fit as typed, so it shows without "${cut(d.words.join(' '), 30)}". Edit the text if you want every word.`);
  }
  return { options: fixed, notes };
}

// ─── The last word check: nothing printed that the person did not write ───
// After the typed pass, every design shown (slide 1's options, each later
// slide's design, its extra parts and alternatives, a list's carousel pages)
// prints only runs of the person's words, in their order (PLAN.untracedStrings;
// live eval 2026-12-08: slide 1's second option printed "College football
// freshmen", a phrase built from the headline's words). A design that does not:
//  1. loses the list items (rows, bullets, pills) that are not the person's,
//     when it still passes its template's checks without them;
//  2. else, an alternative is left out (the person never sees it; the trace
//     says why), and a slide's shown design gives way to a clean alternative
//     or FrameUp's own design of the slide's words (fallbackFor(n));
//  3. else it stays, and the person is told which words are not theirs.
// Only for a brief that gives its own copy (the plan's designs, or written
// slides / a pasted table): a researched design prints checked facts.
// -> { options, slides, notes, trace }
function verbatimGuard({ workspace, options, slides, sources, ctx, fallbackFor = () => [] }) {
  const notes = [];
  const trace = [];
  const source = sources.filter(Boolean).join('\n');
  if (!source.trim()) return { options, slides, notes, trace };
  const printedOf = option => {
    if (!option || /^twitter-/.test(option.template || '')) return {};
    if (option.template === 'ai-layout') return { layers: (option.scene?.layers || []).map(l => (l && typeof l.text === 'string' ? l.text : '')).filter(Boolean) };
    return option.fields || {};
  };
  // (A new layout's short labels, one or two words such as "PPG" or "VS", are
  // checked word by word when the layout is made: PLAN.dropInventedLayers.)
  const badOf = option => PLAN.untracedStrings(printedOf(option), source).filter(t => option?.template !== 'ai-layout' || squash(t).trim().split(' ').length >= 3);
  const recheck = (option, fields) => {
    const res = checkOption(workspace, { ...option, fields }, { ...ctx, leads: new Map() }, 0);
    return res.option ? { ...option, fields: { ...fields, ...res.option.fields }, lines: res.option.lines, ...(res.option.listicle !== undefined ? { listicle: res.option.listicle } : {}) } : null;
  };
  // -> the option made clean (itself when it already is), or null.
  const clean = (option, where) => {
    const bad = badOf(option);
    if (!bad.length) return option;
    if (option.template !== 'ai-layout' && option.fields && typeof option.fields === 'object') {
      const badSet = new Set(bad);
      const fields = Object.fromEntries(Object.entries(option.fields).map(([k, v]) => [k, Array.isArray(v) ? v.filter(item => !(typeof item === 'string' && badSet.has(item))) : v]));
      const fixed = JSON.stringify(fields) !== JSON.stringify(option.fields) ? recheck(option, fields) : null;
      if (fixed && !badOf(fixed).length) {
        trace.push({ where, template: option.template, text: bad.slice(0, 3), action: 'removed' });
        return fixed;
      }
    }
    trace.push({ where, template: option.template, text: bad.slice(0, 3), action: 'refused' });
    return null;
  };
  const told = new Set();
  const tell = (n, option) => {
    const bad = badOf(option);
    if (!bad.length || told.has(n)) return;
    told.add(n);
    notes.push(`Slide ${n}'s design shows "${cut(bad[0], 60)}", which is not in your brief word for word. Edit it in the editor.`);
  };
  const withPages = (option, n) => {
    if (!option || !Array.isArray(option.carousel)) return option;
    return { ...option, carousel: option.carousel.map(c => {
      if (!c || !c.option) return c;
      const ok = clean(c.option, `slide ${n} page`);
      if (ok) return { ...c, option: ok };
      tell(n, c.option);
      return c;
    }) };
  };
  const ownDesign = (n, avoid = []) => {
    for (const raw of fallbackFor(n) || []) {
      if (!raw || avoid.includes(raw.template)) continue;
      const res = checkOption(workspace, raw, { ...ctx, leads: new Map() }, 0);
      if (res.option && !badOf(res.option).length) return { ...res.option, source: 'rules', planned: true, built: raw.built || 'structure', uses: raw.uses || [] };
    }
    return null;
  };
  // Slide 1: its options.
  const kept = options.map((o, i) => ({ o, ok: clean(o, i ? `slide 1 option ${i + 1}` : 'slide 1') }));
  let out = kept.filter(k => k.ok).map(k => withPages(k.ok, 1));
  if (!out.length && options.length) {
    const own = ownDesign(1);
    if (own) {
      trace.push({ where: 'slide 1', template: own.template, action: 'own-design' });
      out = [{ ...own, id: options[0].id, rank: 0 }];
    } else {
      out = [withPages(options[0], 1)];
      tell(1, options[0]);
    }
  }
  out = out.map((o, i) => (o.rank === undefined ? o : { ...o, rank: i }));
  // Later slides.
  const nextSlides = slides.map(x => {
    if (!x || !x.option) return x;
    const n = Math.round(x.n);
    let option = clean(x.option, `slide ${n}`);
    const alts = Array.isArray(x.alts) ? x.alts.map((a, i) => clean(a, `slide ${n} alternative ${i + 1}`)).filter(Boolean) : null;
    if (!option && alts && alts.length) {
      option = { ...alts.shift(), id: x.option.id, rank: 0 };
      trace.push({ where: `slide ${n}`, template: option.template, action: 'alternative' });
    }
    if (!option) {
      const own = ownDesign(n);
      if (own) {
        option = { ...own, id: x.option.id, rank: 0 };
        trace.push({ where: `slide ${n}`, template: own.template, action: 'own-design' });
      }
    }
    if (!option) { option = x.option; tell(n, x.option); }
    const more = Array.isArray(x.more) ? x.more.map(m => { const ok = clean(m, `slide ${n} part`); if (!ok) tell(n, m); return ok || m; }) : x.more;
    return { ...x, option: withPages(option, n), ...(more ? { more } : {}), ...(alts ? { alts } : {}) };
  });
  return { options: out, slides: nextSlides, notes, trace };
}

// Every copy line of the brief is on a design, or the person is told
// (live 2026-12-08: "projected #1 pick", a standings title, an unranked
// table row and a headline filed as a note went missing without a word).
// Directions, labels and links are not copy; a table row counts as used when
// its name is shown; lines of a slide already reported lost are skipped.
// -> the note, or ''.
const LEAD_LABEL_SKIP = /^\s*(?:cover|slide\s*#?\s*\d{1,2}|post\s*\d{1,2})\s*[-–—:.)]?\s*/i;
const DIRECTIONISH = /\b(?:use|make|don'?t|dont|do not|avoid|pls|please|photo|photos|pic|pics|picture|image|images|img|headshot|colou?r|background|font|style|highlight|design|layout|reference|caption|bold)\b/i;
function coverageNote({ brief, shown, skeleton = null, plan = null, skip = [], skipText = '', notes = [] }) {
  const printed = squash(shown.filter(Boolean).map(o => JSON.stringify(o.fields || {}) + ' ' + JSON.stringify((o.scene?.layers || []).map(l => l.text || '')) + ' ' + JSON.stringify(o.lines || [])).join(' '));
  const has = text => { const k = squash(text).trim(); return Boolean(k) && printed.includes(` ${k} `); };
  const words = text => squash(text).trim().split(' ').filter(Boolean);
  const skipLines = new Set();
  String(skipText || '').split('\n').forEach(line => skipLines.add(squash(CORE.clean(line.replace(LEAD_LABEL_SKIP, '')))));
  (skeleton?.slides || []).filter(sk => skip.includes(sk.n)).forEach(sk => String(sk.text || [sk.title, ...(sk.items || [])].join('\n')).split('\n').forEach(line => skipLines.add(squash(CORE.clean(line.replace(LEAD_LABEL_SKIP, ''))))));
  // A plan's direction stays a direction; a line it filed as a note that reads as copy is still copy.
  const told = new Set((plan?.instructions || []).filter(i => DIRECTIONISH.test(String(i.text || '')) || i.kind === 'photo' || i.kind === 'style' || i.kind === 'reference').map(i => squash(String(i.text || '').replace(/[:\s]+$/, ''))));
  const said = squash(notes.join(' '));
  const lost = [];
  CORE.copyLines(brief).split('\n').map(line => CORE.clean(line.replace(/https?:\/\/[^\s"'<>)\]]+/g, ' '))).filter(Boolean).forEach(line => {
    const key = squash(line);
    const w = words(line);
    if (!w.length || !/\p{L}/u.test(line) || skipLines.has(key) || told.has(squash(line.replace(/[:\s]+$/, '')))) return;
    // (Photo or style notes the read did not catch: "dont use any photo of him in a mavs jersey".)
    if (/^\*{0,2}\s*(?:pls|please|dont|don't|do not|no|use|make|keep|avoid|need|want)\b/i.test(line) && DIRECTIONISH.test(line.replace(/^\S+/, ''))) return;
    if (said.includes(key)) return;
    const cells = line.split(/\s*\|\s*|\t+|\s{3,}/).map(c => c.trim()).filter(Boolean);
    if (cells.length >= 2) {
      // A header row (no cell is a value: "Team | GP | W", "Round 1 / Pick")
      // is the table's own labels; a row is used when its name is shown.
      if (!cells.some(c => /^[-+(]?[\d.,]+(?:%|[-–][\d.,]+)?\)?$/.test(c))) return;
      const name = cells.find(c => /\p{L}{2}/u.test(c) && !/^\d+[.)]?$/.test(c));
      if (!name || has(name)) return;
    } else {
      const seen = w.filter(t => printed.includes(` ${t} `)).length;
      if (has(line) || seen >= Math.ceil(w.length * 0.6)) return;
    }
    lost.push(line.replace(/^[*\s]+|[*\s]+$/g, ''));
  });
  lost.splice(0, lost.length, ...new Set(lost));
  if (!lost.length) return '';
  const list = lost.slice(0, 2).map(line => `"${cut(line, 50)}"`).join(' and ');
  const more = lost.length > 2 ? ` and ${lost.length - 2} more line${lost.length - 2 > 1 ? 's' : ''}` : '';
  return `Not on the design: ${list}${more}. Add ${lost.length > 1 ? 'them' : 'it'} in the editor if you want ${lost.length > 1 ? 'them' : 'it'} on the post.`;
}
async function design({ workspace, brief: fullBrief, ownPhoto = false, event, token, email, layouts = true, post = 0 }) {
  const started = clock.now();
  const elapsed = () => clock.now() - started;
  // A doc of several posts ("POST 2", or a second cover after slides): one
  // post is designed, the one asked for (post: <index>), else the first. The
  // reply lists every post so the page can offer the others.
  const posts = workspace === 'instagram' ? STRUCT.splitPosts(fullBrief) : [];
  const chosen = posts.length > 1 ? STRUCT.pickPost(posts, post) : null;
  // A style wish in front of (or after) the copy on one line ("Make it pop:
  // Chiefs win the AFC West") is a direction: every step reads the copy
  // without it, so no design prints it (CORE.stripStyleWish).
  const brief = workspace === 'instagram' ? String(chosen ? chosen.text : fullBrief).split('\n').map(line => CORE.stripStyleWish(line)).join('\n') : (chosen ? chosen.text : fullBrief);
  const links = CORE.linksIn(brief);
  const notes = [];
  // The brief's structure (sections in order, directions, X links per slide,
  // tables), read by code: the plan keeps it, and no section is ever dropped.
  const skeleton = workspace === 'instagram' ? STRUCT.readSkeleton(brief) : null;
  // Every X post link the structure read places (up to 12, the same cap),
  // fetched once, before the plan: the planner sees each post's words and
  // which slide it is on.
  const tweetLinks = workspace === 'instagram' ? STRUCT.tweetUrls(brief) : [];
  const tweetsJob = Promise.all(tweetLinks.map(url => timebox(deps.fetchTweet(url, event), LIMITS.tweetMs, null).then(t => (t ? { ...t, link: url } : null), () => null))).then(list => list.filter(Boolean));
  const track = { feature: 'brief-design', email, token };
  const canAi = gatewayConfigured() && !inFreeMode();
  let cost = 0;
  // 1. The ask first (code; a cheap model read only when the code is unsure).
  // Links out, line breaks kept (a pasted list is one name per line).
  const words0 = String(brief).replace(/https?:\/\/[^\s"'<>)\]]+/g, ' ').trim() || brief;
  // A brief of only directions (photo notes, style wishes, a reference) and
  // no link has no words to print: say so, never research a list in their
  // place (live 2026-12-08: "Image: LeBron James dunking … Make it bold, use
  // red" came back as a researched NFL top 3).
  if (workspace === 'instagram' && !/https?:\/\//i.test(brief) && !hasCopyLine(words0)) {
    return { status: 422, body: { error: 'This brief only has directions (photo, style or reference notes). Add the words you want on the post, then design again.', reason: 'no-copy', shortlist: [], notes: [] } };
  }
  const understood = await INTENT.understand(words0, { aiText: canAi ? deps.aiLight : null, track: { feature: 'design-research', task: 'design-research-intent', email, token }, timeoutMs: LIMITS.intentMs, now: new Date(clock.now()) });
  const intent = workspace === 'instagram' ? understood.intent : { ...understood.intent, locked: false, needs: [] };
  cost += understood.cost;
  // The brief already gives its data (a table or list, or written slides):
  // no live research (owner: a web check on a fully pasted table cost $0.31
  // and added a "low confidence" note). A pasted table the regex read missed
  // (ranks like "T-1") is handed to the code's own list builder.
  if (skeleton?.supplied) {
    intent.needs = [];
    const table = skeleton.slides.length === 1 ? skeleton.slides[0].table : null;
    if (table && !intent.pasted && intent.format === 'listicle') intent.pasted = { title: skeleton.slides[0].title, headers: table.headers, rows: table.rows.map(r => ({ rank: String(r.rank || '').replace(/\D/g, ''), cells: r.cells })) };
  }
  // The carousel's sections, in order (slide n = the n-th section, whatever its label).
  if (skeleton && skeleton.slides.length > 1) intent.sections = skeleton.slides.map(sk => ({ n: sk.n, title: sk.title || sk.items[0] || '', bullets: sk.title ? sk.items.slice() : sk.items.slice(1), tweets: sk.tweets.slice() }));
  // 1b. Who it is about: a first name or nickname gets its full name (the
  //     brief's own surname, an ES tag, else one light-model read).
  if (workspace === 'instagram' && intent.subject && intent.format !== 'listicle') {
    const who = await INTENT.resolveSubject(intent, { tags: deps.esTags, aiText: canAi ? deps.aiLight : null, brief: words0, track: { feature: 'design-research', task: 'design-research-subject', email, token }, timeoutMs: LIMITS.intentMs });
    cost += who.cost;
    if (who.name && who.name !== intent.subject) {
      intent.subjects = [who.name, ...intent.subjects.filter(n => n !== intent.subject && n !== who.name)];
      intent.subject = who.name;
      intent.esQuery = who.name;
    }
    intent.subjectSource = who.source;
  }
  // 1c. AI-first: the "understand the brief" call reads the brief (copy vs
  //     instructions, structure, designs per slide) while the facts load.
  //     The code's read above is only a hint and the no-AI fallback.
  const planJob = canAi && workspace === 'instagram'
    ? tweetsJob.then(tweetsRead => runPlan({ workspace, brief: words0, ownPhoto, track, elapsed, onCost: c => { cost += c; }, skeleton, tweets: tweetsRead }))
    : Promise.resolve(null);
  // 2. Facts: ES, X posts, the team's template stats and (when the ask needs
  //    them) one web check through the Gateway, all at once.
  const webJob = canAi && intent.needs.length
    ? INTENT.researchGaps(intent, { aiWebResearch: deps.aiWebResearch, track: { feature: 'design-research', email, token }, now: new Date(clock.now()),
      // A ranking's check runs beside the writer, so it gets most of the minute.
      timeoutMs: workspace === 'instagram' && intent.format === 'listicle' && !intent.pasted && intent.needs.includes('items') ? LIMITS.webSideMs : LIMITS.webMs })
    : Promise.resolve(null);
  // A ranking that needs the live check: the research, the writer and the
  // row photos run side by side. The list is built from the research when it
  // answers (a list from memory gives way); the writer is the fallback.
  const sideBySide = workspace === 'instagram' && intent.format === 'listicle' && !intent.pasted && intent.needs.includes('items') && canAi;
  const [facts, tweets, stats, webFirst] = await Promise.all([
    gatherFacts(brief, links, intent.esQuery),
    workspace === 'instagram' ? tweetsJob : [],
    teamStats().catch(() => ({})),
    sideBySide ? null : webJob.catch(() => null),
  ]);
  let web = webFirst;
  const mergeWeb = found => {
    if (!found) return;
    cost += Number(found.cost) || 0;
    const webText = INTENT.researchText(found, intent);
    if (webText.digest) {
      facts.digest = `${webText.digest}\n\n${facts.digest}`.slice(0, 8000);
      facts.corpus = `${webText.corpus}\n${facts.corpus}`;
    }
  };
  mergeWeb(web);
  // The researched rows' photos start the moment the research lands.
  const earlyRowsJob = sideBySide
    ? webJob.catch(() => null).then(found => {
      const list = found?.useful ? INTENT.buildFromResearch(intent, found) : null;
      return list?.fields?.rows?.length ? INTENT.rowPhotos(list.fields.rows, { findPhotos: deps.findPhotos, sport: intent.sport, budgetMs: LIMITS.rowPhotoMs, track: { feature: 'brief-design-photo', email, token } }) : null;
    }).catch(() => null)
    : Promise.resolve(null);
  if (tweetLinks.length && tweets.length < tweetLinks.length) {
    const lost = tweetLinks.length - tweets.length;
    notes.push(tweetLinks.length === 1 ? 'The X post could not be read (it may be private or deleted).' : `${lost === 1 ? 'One X post' : `${lost} X posts`} could not be read (private or deleted), so ${lost === 1 ? 'it was' : 'they were'} left out.`);
  }
  if (links.es.length && !facts.article) notes.push('The ES article could not be read, so the design uses your words and ES coverage.');

  // The photo search starts now and runs beside the AI call.
  const words = `${CORE.withoutLinks(brief)} ${facts.article?.title || ''}`;
  const names = GEN.nameCandidates(words);
  // A list has no single person on it; otherwise the ask's subject leads.
  // A nickname or no name: the person the ES research is about; an X post with
  // no name: its author (the link's handle, "AdamSchefter" -> "Adam Schefter").
  const handle = ((links.tweets[0] || '').match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{2,30})\//) || [])[1] || '';
  const author = tweets[0]?.authorName && !/^x user$/i.test(tweets[0].authorName) ? tweets[0].authorName : handle.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  const subjectGuess = intent.format === 'listicle' ? '' : (INTENT.subjectFrom(intent, { articles: facts.listed }) || (links.tweets.length ? author : '') || names[0] || '');
  // YouTube cut-outs are only known after the photo search: the matcher assumes
  // one per named person, and options without one fall back to one image.
  const shortlist = lockShortlist(workspace, CORE.shortlist(`${brief} ${facts.article?.title || ''}`, workspace, { tweets: tweets.length, articles: facts.listed.length, cutouts: workspace === 'youtube' && !ownPhoto ? Math.min(2, names.length) : 0, stats: stats[workspace] || null }), intent);
  const sportGuess = facts.article ? GEN.sportFromUrl(facts.article.url) : (intent.sport || '');
  const wantsPhoto = !ownPhoto && shortlist.some(item => CORE.templateOf(workspace, item.value)?.photo);
  const photoJob = wantsPhoto && subjectGuess
    ? subjectPhotos(subjectGuess, { sport: sportGuess, team: intent.team, others: names.filter(n => n !== subjectGuess).slice(0, 6), track: { ...track, feature: 'brief-design-photo' }, ms: Math.min(LIMITS.photoMs, LIMITS.doneBy - elapsed() - 6000) }).catch(() => null)
      // An X handle the pool may know as written ("AdamSchefter").
      .then(res => (res?.photos?.length || !handle || subjectGuess !== author ? res : verifiedPhotos(handle, { sport: sportGuess, track: { ...track, feature: 'brief-design-photo' } }).catch(() => res)))
    : Promise.resolve(null);
  let photoJobFinal = photoJob;
  let sideJob = Promise.resolve(null);
  // YouTube's two-player layout: the second named person's stored cut-out.
  const secondJob = workspace === 'youtube' && !ownPhoto && names[1] && /\b(?:vs\.?|versus|against|rivalry|head[- ]to[- ]head|or)\b/i.test(words)
    ? verifiedPhotos(names[1], { sport: sportGuess, others: [subjectGuess], track: { ...track, feature: 'brief-design-photo' } }).catch(() => null)
    : Promise.resolve(null);

  const ctx = { brief, corpus: [facts.corpus, ...tweets.map(t => t.text)].join('\n'), leads: new Map(), tweets, urls: facts.urls, listed: facts.listed, sport: sportGuess, team: intent.team || '' };
  let mode = 'ai';
  let options = [];
  let subject = subjectGuess;
  // The plan, validated (hard constraints only) with one repair turn. A plan
  // that asks for research, or a ranking nobody pasted (the names must be
  // checked live), goes the research path below with the writer.
  const planned = await planJob;
  let plan = planned?.plan || null;
  let planPath = plan ? `plan-${planned.tier}` : '';
  let planFix = '';
  // One search per person per brief (memo): each side's search starts as soon
  // as the plan names the sides, before the plan review / design repairs,
  // and every later step reuses it.
  // Each person's search runs untimed (vision-checked + caption-only side by
  // side); every step asks for it with its own wait, so a search that is slow
  // for one step is still there for the next (live 2026-11-30: the left
  // side's photos were searched, then never looked up: the layout and the
  // reply read the code's first guess instead). debug.sidePhotoTrace shows it.
  const photoMemo = new Map();
  const photoTrace = [];
  // Who slide n's photo note names: its people; for "both" / "them", the two
  // people the slide is about (the plan's photos for that slide, else the
  // names the post keeps coming back to that the slide itself mentions).
  const peopleFor = n => {
    const sk = skeleton?.slides.find(x => x.n === n);
    const ph = sk?.dir?.photo;
    if (!ph) return [];
    if (ph.people.length) return ph.people.slice(0, 4);
    const fromPlan = [...new Set((plan?.photos || []).filter(p => p.slide === n).map(p => p.who))];
    if (fromPlan.length >= 2 || !ph.both) return fromPlan.slice(0, 4);
    const all = skeleton.slides.map(x => [x.title, ...x.items].join(' ')).join('\n');
    const own = squash([sk.title, ...sk.items, n === 1 ? skeleton.docTitle : ''].join(' '));
    const count = word => (squash(all).match(new RegExp(` ${squash(word).trim()} `, 'g')) || []).length;
    const ranked = [...new Set(GEN.nameCandidates(all))]
      .filter(name => { const w = name.split(' '); return w.length >= 2 && w.length <= 3 && w.every(x => /^[A-Z]/.test(x)); })
      .map(name => ({ name, last: name.split(' ').pop(), first: name.split(' ')[0] }))
      .filter(c => count(c.last) >= 2 && (own.includes(` ${squash(c.last).trim()} `) || own.includes(` ${squash(c.first).trim()} `)))
      .sort((a, b) => count(b.last) - count(a.last));
    return [...new Set([...fromPlan, ...ranked.map(c => c.name)])].slice(0, 2);
  };
  // Slide n's directions for the page (highlight, photo people and mood,
  // reference, notes), with "both" resolved to names.
  const directionsFor = n => {
    const sk = skeleton?.slides.find(x => x.n === n);
    const dir = sk ? STRUCT.publicDirections(sk.dir) : null;
    if (dir?.photo && !dir.photo.people.length) dir.photo.people = peopleFor(n);
    return dir;
  };
  const personJob = (who, { sport = '', team = '', others = [], plan: forPlan = null } = {}, role = 'main') => {
    const key = squash(who);
    if (photoMemo.has(key)) { const job = photoMemo.get(key); if (role !== 'main') job.trace.role = role; return job; }
    const trace = { role, who, query: who, at: elapsed(), vision: {}, caption: {} };
    photoTrace.push(trace);
    const args = { sport, team, others, track: { ...track, feature: 'brief-design-photo' } };
    const checked = photosFor(who, { ...args, trace: trace.vision });
    const captioned = photosFor(who, { ...args, captionOnly: true, trace: trace.caption });
    // A college / lesser-known player: the pool by name with the team or
    // school the plan names (caption evidence only), when the name alone finds none.
    const hint = forPlan?.photos?.find(x => squash(x.who) === key)?.team || '';
    const withHint = hint && squash(hint) !== squash(team) ? captioned.then(res => (res?.photos?.some(x => x.verified) ? null : photosFor(who, { ...args, team: hint, captionOnly: true, trace: (trace.hint = { team: hint }) }))) : Promise.resolve(null);
    const box = p => { const b = { done: false, value: null }; Promise.resolve(p).then(v => { b.done = true; b.value = v; }, () => { b.done = true; }); return b; };
    const parts = [box(checked), box(captioned), box(withHint)];
    const merged = () => {
      const [c, q, h] = parts.map(x => x.value);
      if (!c && !q && !h) return null;
      const seen = new Set();
      const photos = [...(c?.photos || []), ...(q?.photos || []).filter(x => x.verified), ...(h?.photos || []).filter(x => x.verified)]
        .filter(x => !seen.has(x.sourceUrl) && seen.add(x.sourceUrl)).slice(0, 6);
      return { cost: (c?.cost || 0) + (q?.cost || 0) + (h?.cost || 0), photos, cutouts: c?.cutouts?.length ? c.cutouts : (q?.cutouts || []), visionChecked: Boolean(c?.photos?.length) };
    };
    const all = Promise.all([checked, captioned, withHint].map(x => Promise.resolve(x).catch(() => null)));
    const job = {
      trace,
      // -> the merged answer once every search is in, or what is in after ms
      // (a checked photo from either search ends the wait early).
      result: ms => new Promise(resolve => {
        const timer = setTimeout(() => { trace.waitedOut = (trace.waitedOut || 0) + 1; resolve(merged()); }, Math.max(0, ms));
        const early = () => { const m = merged(); if (m?.photos?.length) { clearTimeout(timer); resolve(m); } };
        [checked, captioned, withHint].forEach(x => Promise.resolve(x).then(early, () => {}));
        all.then(() => { clearTimeout(timer); trace.doneAt = trace.doneAt || elapsed(); resolve(merged()); });
      }),
    };
    photoMemo.set(key, job);
    return job;
  };
  // A side of a two-sided post waits for its search up to the reply's own
  // deadline (its photo is the design); one subject keeps the usual wait.
  const personPhotos = (who, opts, role = 'main') => personJob(who, opts, role).result(role === 'main' ? Math.max(1500, opts?.ms || LIMITS.photoMs) : Math.max(1500, LIMITS.doneBy - elapsed() - 5000));
  // Each side searches with its OWN team (the plan's photo note for that
  // person), never the post's one team: "Minnesota Vikings" on Ja'Marr
  // Chase's search marks his Bengals photos as the wrong team.
  const sideTeam = (p, who) => p?.photos?.find(x => squash(x.who) === squash(who))?.team || '';
  const startSides = p => {
    if (!p || ownPhoto || workspace !== 'instagram' || !layouts) return;
    const who = PLAN.layoutInput(p, 1).sideWho;
    const opts = side => ({ sport: p.sport || sportGuess, team: sideTeam(p, side), plan: p });
    if (who?.left) personJob(who.left, { ...opts(who.left), others: [who.right].filter(Boolean) }, 'left');
    if (who?.right) personJob(who.right, { ...opts(who.right), others: [who.left].filter(Boolean) }, 'right');
  };
  startSides(plan);
  if (plan && workspace === 'instagram') {
    const reviewed = await reviewPlan(plan, { workspace, brief: words0, track, elapsed });
    cost += reviewed.cost;
    plan = reviewed.plan;
    planFix = reviewed.fix;
    if (planFix === 'fallback-versus') planPath = 'fallback-versus';
    if (planFix) startSides(plan);
  }
  let planSlides = [];
  let slideOneSides = null;
  // No AI plan (both attempts failed, or no AI): the code's own read of a
  // two-sided brief is the safety net, so Left / Right still gets each
  // player's side, a photo search per side and the new layout.
  if (!plan && workspace === 'instagram' && layouts) {
    const fallback = PLAN.planFromVersus(CORE.readVersus(words0), words0);
    if (fallback) { plan = fallback; planPath = 'fallback-versus'; }
  }
  // The code's ranking read only guards a ranking the plan itself would make
  // without research (names nobody checked); it never overrides the plan's
  // reading of a brief that isn't a list ("Both went in the top 11.").
  const rankingToCheck = intent.format === 'listicle' && !intent.pasted && intent.needs.includes('items') && Boolean(plan?.slides.some(sl => sl.designs.some(d => /^listicle/.test(d.template))));
  // A plan with designs, or one that says no fixed template holds slide 1
  // (fit partial / none: a new layout is made for it below).
  // Research the plan lists while it also designed the person's own copy
  // (live: "Bucks fire their head coach" -> "who is the coach?") is a wish,
  // not a need: the designs are used. A slide 1 with no design at all gets a
  // new layout, like fit none.
  const slideOne = plan?.slides.find(sl => sl.n === 1);
  const needsResearch = Boolean(plan?.research.length && !skeleton?.supplied && !(plan.copy.some(c => c.role !== 'caption') && plan.slides.some(sl => sl.designs.length)));
  // A pasted ranking the plan spread over slides itself (live 2026-12-04, the
  // 10-row 3-point leaders: the plan made 2 slides of 5, both failed the list
  // checks and two AI layouts with "1 | NAME | TEAM" rows replaced the Ranked
  // List): the code builds the pasted list and paginate() splits it 5 a slide,
  // same template and title. Only when no slide asks for anything but a list.
  const pastedListSplit = intent.format === 'listicle' && Boolean(intent.pasted) && Boolean(plan && plan.slides.length > 1 && plan.slides.every(sl => sl.designs.every(d => /^listicle|^stat-table$/.test(d.template))));
  const usePlan = Boolean(plan && !needsResearch && !rankingToCheck && !pastedListSplit && (plan.slides.some(sl => sl.designs.length) || (layouts && workspace === 'instagram' && plan.copy.length && (!slideOne || slideOne.fit !== 'good' || !slideOne.designs.length))));
  const planSkip = !plan ? '' : needsResearch ? 'research' : rankingToCheck ? 'ranking' : pastedListSplit ? 'pasted-list-split' : !usePlan ? 'no-designs' : '';
  if (usePlan) {
    const done = await planDesigns(plan, { workspace, brief: words0, ctx, track, elapsed });
    cost += done.cost;
    options = done.options;
    planSlides = done.slides;
    notes.push(...plan.notes, ...done.notes);
    ctx.sport = plan.sport || ctx.sport;
    ctx.team = plan.team || ctx.team;
    options.forEach(o => { o.sport = o.sport || ctx.sport; o.team = o.team || ctx.team; });
    // Who the photos show: the plan's directive for slide 1, else its subject.
    const lead = plan.photos.find(p => p.slide === 1 && p.slot !== 'right') || plan.photos[0];
    const sidesWho = PLAN.layoutInput(plan, 1).sideWho;
    // A photo note on slide 1 ("image of A and B", "IMAGE OF BOTH") names who
    // the photos show: the first person leads, the second gets their own search.
    const dirPeople = sidesWho ? [] : peopleFor(1);
    subject = CORE.peopleIn((sidesWho ? sidesWho.left : '') || dirPeople[0] || lead?.who || plan.subject || '')[0] || subject;
    // The photo search follows the plan: its subject (the code's guess may be
    // someone else, or a photo note), and the right-hand person of a
    // comparison ("(pic right: X)") as the second photo.
    const photoOpts = { sport: ctx.sport, team: sidesWho ? sideTeam(plan, subject) : (plan.team || intent.team), track: { ...track, feature: 'brief-design-photo' }, ms: Math.min(LIMITS.photoMs, LIMITS.doneBy - elapsed() - 6000) };
    if (!ownPhoto && subject && (squash(subject) !== squash(subjectGuess) || !wantsPhoto || sidesWho)) photoJobFinal = personPhotos(subject, { ...photoOpts, others: plan.photos.map(p => p.who).filter(w => w !== subject) }, sidesWho ? 'left' : 'main');
    // One search per side: the right side's person (its photo directive, or
    // the side's own name when the plan named the sides but no photo).
    const rightWho = sidesWho?.right || plan.photos.find(p => p.slide === 1 && p.slot === 'right')?.who || dirPeople.find(who => squash(who) !== squash(subject)) || '';
    if (rightWho && squash(rightWho) !== squash(subject)) sideJob = personPhotos(rightWho, { ...photoOpts, team: sideTeam(plan, rightWho), others: [subject], plan }, 'right').then(res => (res ? { ...res, who: rightWho, slot: 'right' } : null)).catch(() => null);
    // Slide 1 that no fixed template holds (the plan says so, nothing passed,
    // or a Left / Right slide has no two-sided design): a NEW layout from the
    // plan's copy and photos leads; fixed designs stay only if they keep the
    // structure (owner: "create a new template based on the data").
    // Later carousel slides the same way: a slide no fixed template holds
    // gets one new layout (one structure), designed beside slide 1's.
    // FrameUp's own design of a section passes every check (the same check the fill below runs).
    const slideHasCopy = n => {
      const sk = skeleton?.slides.find(x => x.n === n);
      if (!sk) return PLAN.slideCopy(plan, n).length > 0;
      const own = PLAN.withoutInstructions(plan, sk);
      return Boolean(CORE.clean(own.title || '') || (own.items || []).length || (sk.tweets || []).length || sk.table || (sk.groups || []).length);
    };
    const fallbackHolds = sk => {
      const mine = sk.tweets.map(u => tweets.find(t => t.link === u)).filter(Boolean);
      return PLAN.fallbackDesigns(PLAN.withoutInstructions(plan, sk), { tweets: mine }).some(way => way.every(d => checkOption(workspace, d, { ...ctx, brief: words0, leads: new Map(), ...(sk.tweets.length ? { tweets: mine } : {}) }, 0).option));
    };
    const need = workspace === 'instagram' && layouts ? plan.slides.map(sl => sl.n).filter((n, i, all) => all.indexOf(n) === i).filter(n => (n === 1
      ? PLAN.needsLayout(plan, options.map(option => ({ n: 1, option })), 1)
      : PLAN.needsLayout(plan, planSlides.filter(x => x.n === n).map(x => ({ n, option: x.option })), n)))
      // A section the model planned nothing for, that FrameUp's own fill can hold: no extra AI call.
      // (Not grouped sections: a new layout holds groups better than bullet cards.)
      .filter(n => { const sk = skeleton?.slides.find(x => x.n === n); return !(plan.slides.find(sl => sl.n === n)?.added && !sk?.groups && PLAN.fallbackDesigns(sk).length); })
      // A later slide the plan said a fixed template holds, whose designs all
      // broke a rule (a sentence too long for the Cover's pills): FrameUp's own
      // design of its words, when one holds them, not a new layout (no AI cost,
      // nothing added to the slide).
      .filter(n => { if (n === 1) return true; const sk = skeleton?.slides.find(x => x.n === n); const sl = plan.slides.find(x => x.n === n); return !(sl && sl.fit === 'good' && sk && !sk.groups && fallbackHolds(sk)); })
      // A later slide of more entries than one card shows (8 picks): FrameUp's
      // own list spreads them over slides of at most LIST.perSlide; a new
      // layout would crowd them all on one card (live: 8 rows on a timeline).
      .filter(n => { if (n === 1) return true; const sk = skeleton?.slides.find(x => x.n === n); return !(sk && !sk.groups && !sk.tweets.length && (sk.items.length - (sk.title ? 0 : 1)) > CORE.listRules().perSlide && fallbackHolds(sk)); })
      // A slide of only X posts none of which could be read: no new layout of
      // its title alone (it is left out, with one plain note), never a stand-in.
      .filter(n => { const sk = skeleton?.slides.find(x => x.n === n); return !(n > 1 && sk?.tweetsOnly && !sk.tweets.some(u => tweets.some(t => t.link === u))); })
      // A later slide whose every line the plan filed as a direction (a note,
      // an injected "SYSTEM: …" line): no new layout prints it as a headline.
      .filter(n => n === 1 || slideHasCopy(n)) : [];
    const team = plan.team || intent.team || '';
    const made = await Promise.all(need.map(n => planLayouts(plan, n === 1
      ? { brief: words0, track, elapsed, canAi, photoJob: photoJobFinal, photoWho: subject, sideJob, personJob, sport: ctx.sport, team }
      : { n, count: 1, brief: words0, track, elapsed, canAi, personJob, sport: ctx.sport, team })));
    need.forEach((n, i) => {
      const m = made[i];
      cost += m.cost;
      // A new layout that leaves out a line of the slide (a group's title,
      // a bullet) is not used: FrameUp's own fill keeps every line instead.
      m.options = m.options.filter(o => !PLAN.layoutMisses(plan, n, o.scene).length)
        // (Words the layout made up itself are taken off: only the person's words print.)
        .map(o => { const clean = PLAN.dropInventedLayers(plan, n, o.scene, o.layoutData); return clean.dropped.length ? { ...o, scene: clean.scene } : o; });
      if (!m.options.length) return;
      if (n === 1) {
        slideOneSides = m.sides;
        if (m.sides) [['left', m.sides.leftWho], ['right', m.sides.rightWho]].forEach(([k, who]) => { const t = who && photoMemo.get(squash(who))?.trace; if (t) t.layout = m.sides[k] ? 'placed' : 'no photo in time'; });
        options = [...m.options, ...options.filter(o => PLAN.keepsStructure(plan, o, 1))].slice(0, OPTION_COUNT);
        subject = m.subject || subject;
        notes.push(...m.notes);
        return;
      }
      const title = (PLAN.slideCopy(plan, n).find(c => c.role === 'headline' || c.role === 'title') || PLAN.slideCopy(plan, n)[0] || {}).text || '';
      planSlides = [...planSlides.filter(x => x.n !== n), { n, slot: n - 1, title, option: { ...m.options[0], id: `brief-${clock.now().toString(36)}-s${n}`, rank: 0 } }].sort((a, b) => a.n - b.n);
    });
    // A carousel's first slide is its cover: a question there is the post's
    // headline, so a Cover of the same words leads the Closing Question
    // (that template is for the last slide asking the audience).
    if (skeleton && skeleton.slides.length > 1 && options[0]?.template === 'question') {
      const i = options.findIndex(o => o.template === 'cover');
      if (i > 0) options = [options[i], ...options.filter((_, j) => j !== i)];
    }
    // A comparison leads with a design that keeps both sides (a two-person
    // template or a two-sided new layout), never a single hero.
    if (PLAN.isComparison(plan, 1) && options.length && !PLAN.sidedOption(options[0])) {
      const i = options.findIndex(PLAN.sidedOption);
      if (i > 0) options = [options[i], ...options.filter((_, j) => j !== i)];
    }
    // (A slide still without a design is filled from its own words below, never dropped.)
  }
  const planUsed = usePlan && options.length > 0;
  // The plan ran but was not used (it wanted research, or nothing it planned
  // passed): its reading of the person's headline still holds, so the legacy
  // writer's Cover / bullet card keeps it word for word (live: "Bucks fire
  // their head coach" came back as pills "Bucks Fire" / "Head Coach").
  if (!planUsed && plan && workspace === 'instagram' && !intent.headline && PLAN.headlineOf(plan)) intent.headline = PLAN.headlineOf(plan);
  const ask = workspace === 'instagram' ? INTENT.promptBlock(intent, web) : '';
  const aiStarted = clock.now();
  // A carousel brief: slide 1 gets the three options; each later slide (up to
  // the carousel's 5) gets one design by its own shape, in the same call.
  const sections = workspace === 'instagram' ? (intent.sections || []).slice(1, MAX_SLIDES) : [];
  const slideAsk = sections.length ? `\n- The brief is a carousel. "options" are for slide 1 only. Also return "slides": [{"n": <slide number>, "template": "<id>", "fields": {...}}] with one design for each later slide (${sections.map(sec => `slide ${sec.n}: "${sec.title}"`).join('; ')}), each picked by that slide's own shape (a headline with bullets: asap-template-1; a quote: quote; a stat line: player-stat-line), its title AND every line under it used word for word (never drop a line: a short slide like "Our call" / "Indiana wins the East" is a Cover with both lines as pills, or the bullet card).` : '';
  let aiSlides = [];
  // Templates left out because the person's words don't fit them as written.
  const unfit = new Set();
  // The side-by-side research joins once the writer has answered (its facts
  // check the writer's numbers and build the researched list).
  let joined = !sideBySide;
  const joinWeb = async () => {
    if (joined) return;
    joined = true;
    web = await webJob.catch(() => null);
    mergeWeb(web);
    ctx.corpus = [facts.corpus, ...tweets.map(t => t.text)].join('\n');
  };
  // The legacy path (no plan: free mode, the plan failed or needs research):
  // the writer, the code's self-check and the rules fill.
  const iq = { dropped: [], rebuilt: false, critic: null };
  let tryBuilt = () => false;
  if (!planUsed) {
  if (canAi) {
    try {
      const reply = await deps.aiText({
        tier: BRIEF_WRITER_TIER, workspace,
        system: systemPrompt(workspace),
        cacheSystem: true,
        messages: [{ role: 'user', content: userPrompt({ brief, shortlist, facts, tweets, ownPhoto, ask: `${ask}${slideAsk}` }) }],
        // Inside the function's 30 s: what the web check and reads left.
        effort: 'low', maxTokens: slideAsk ? 2600 : 1800, timeoutMs: Math.max(6000, Math.min(LIMITS.aiMs, LIMITS.doneBy - elapsed() - 3500)), track,
      });
      cost += Number(reply.cost) || 0;
      await joinWeb();
      const parsed = GEN.extractJson(reply.text) || {};
      ctx.sport = cut(parsed.sport, 20) || ctx.sport;
      ctx.team = cut(parsed.team, 40) || ctx.team;
      // One person ("X and Y" is two people: the first leads the photo).
      subject = intent.format === 'listicle' ? '' : (CORE.peopleIn(cut(parsed.subject, 60))[0] || subject);
      aiSlides = Array.isArray(parsed.slides) ? parsed.slides.slice(0, MAX_SLIDES) : [];
      const raw = (Array.isArray(parsed.options) ? parsed.options : []).slice(0, OPTION_COUNT + 1);
      const failed = [];
      const headlined = new Set();
      raw.forEach((item, index) => {
        // The person's words as written (headline, bullets, quotes): a design
        // that can't hold them whole is left out, never shortened.
        if (workspace === 'instagram' && item?.fields && !INTENT.keepUserText(item.template, item.fields, intent)) { unfit.add(item.template); return; }
        if (workspace === 'instagram' && item?.fields && !INTENT.deEcho(item.template, item.fields, intent, facts.listed)) return;
        // A second Cover / card that now says the same headline is the same
        // design: skipped here, not sent to a repair round.
        if (workspace === 'instagram' && intent.headline && ['cover', 'asap-template-1'].includes(item?.template)) {
          if (headlined.has(item.template)) return;
          headlined.add(item.template);
        }
        const result = checkOption(workspace, item, ctx, index);
        if (result.option) options.push({ ...result.option, source: 'ai' });
        else failed.push({ item, errors: result.errors });
      });
      // One repair call for what broke, while there is time for it.
      // (Not after a plan that ran and was not used: its plan and repair already
      // spent the time, and a second repair would run past the deadline.)
      if (failed.length && !plan && options.length < OPTION_COUNT && clock.now() - aiStarted < LIMITS.repairBy && elapsed() < LIMITS.doneBy - LIMITS.repairMs - 2000) {
        const repair = await deps.aiText({
          tier: BRIEF_WRITER_TIER, workspace,
          system: systemPrompt(workspace),
          cacheSystem: true,
          messages: [{ role: 'user', content: [
            userPrompt({ brief, shortlist, facts, tweets, ownPhoto, ask }),
            `These options broke a rule. Fix each one (same template unless the fix needs another), changing nothing else:\n${failed.map(f => `${JSON.stringify(f.item).slice(0, 900)}\nProblems: ${f.errors.join(' | ')}`).join('\n\n')}`,
            `Reply with JSON only: {"options": [...the fixed options, same shape]}`,
          ].join('\n\n') }],
          effort: 'low', maxTokens: 1400, timeoutMs: Math.min(LIMITS.repairMs, LIMITS.doneBy - elapsed() - 2000), track: { ...track, feature: 'brief-design-repair' },
        }).catch(error => { if (isBudgetError(error)) throw error; return null; });
        if (repair) {
          cost += Number(repair.cost) || 0;
          const fixed = GEN.extractJson(repair.text);
          (Array.isArray(fixed?.options) ? fixed.options : []).slice(0, failed.length).forEach((item, index) => {
            if (workspace === 'instagram' && item?.fields && !INTENT.keepUserText(item.template, item.fields, intent)) { unfit.add(item.template); return; }
            const result = checkOption(workspace, item, ctx, raw.length + index);
            if (result.option) options.push({ ...result.option, source: 'ai', repaired: true });
          });
        }
      }
    } catch (error) {
      if (!isBudgetError(error) && error?.code !== 'free-mode') console.error('brief-design AI failed:', String(error?.message || error).slice(0, 200));
      // (No note: how the engine fared is nothing the person can act on.)
      mode = inFreeMode() ? 'free' : 'rules';
    }
  } else {
    mode = inFreeMode() ? 'free' : 'rules';
  }

  await joinWeb();
  // 3. Self-check: the ask's family leads, a list has its N rows, nothing is a
  //    placeholder. What fails is dropped; when nothing answers the ask, the
  //    design is built straight from the research (one re-plan, no AI call).
  const builtAll = workspace === 'instagram' ? INTENT.buildFromBrief(intent) : [];
  const built = workspace === 'instagram' ? (builtAll[0] || INTENT.buildFromResearch(intent, web)) : null;
  tryBuilt = () => {
    if (!built) return false;
    // Its own lead check: a dropped option's title must not count as a repeat.
    const result = checkOption(workspace, { template: built.postType, why: built.why, fields: built.fields }, { ...ctx, leads: new Map() }, options.length);
    if (!result.option) return false;
    options = options.filter(o => optionKey(o) !== optionKey(result.option));
    options.unshift({ ...result.option, sport: result.option.sport || built.sport, source: built.built === 'research' ? 'research' : 'rules', built: built.built });
    iq.rebuilt = true;
    return true;
  };
  {
    const first = INTENT.checkDesigns(options, intent);
    const fatal = new Set(first.problems.filter(p => p.index >= 0 && (p.code === 'placeholder' || p.code === 'family' || (p.code === 'count' && built))).map(p => p.index));
    iq.dropped = options.filter((_, i) => fatal.has(i)).map(o => o.template);
    options = INTENT.orderByIntent(options.filter((_, i) => !fatal.has(i)), intent);
    // A ranking the live web check answered: a list from memory (more than one
    // name not in the researched ranking) gives way to the researched one.
    if (intent.format === 'listicle' && !intent.pasted && web?.useful && (web.items || []).length >= 3) {
      const researched = new Set(web.items.map(item => squash(item.name)));
      const fromMemory = o => o.listicle?.rows?.length && o.listicle.rows.filter(r => researched.has(squash(r.entity))).length < o.listicle.rows.length - 1;
      if (options.some(fromMemory)) { iq.dropped.push(...options.filter(fromMemory).map(o => `${o.template}:not-researched`)); options = options.filter(o => !fromMemory(o)); }
    }
    const fam = INTENT.family(intent);
    if (intent.locked && fam.primary.length && (!options[0] || !fam.primary.includes(options[0].template))) tryBuilt();
  }
  // Rules fill: free mode, an AI failure, or too few good options (inside the
  // ask's family when the brief names one). The brief's own facts first
  // (both quotes, the stat line, the score), then the words-only fills.
  const familyOk = template => !intent.locked || !INTENT.family(intent).allowed.length || INTENT.family(intent).allowed.includes(template);
  if (options.length < OPTION_COUNT) {
    const have = new Set(options.map(optionKey));
    const fromBrief = builtAll.map(spec => ({ template: spec.postType, why: spec.why, fields: spec.fields }));
    [...fromBrief, ...rulesOptions(workspace, brief, shortlist, ctx)].forEach((item, index) => {
      if (options.length >= OPTION_COUNT || !familyOk(item.template)) return;
      if (workspace === 'instagram' && item.fields && !INTENT.keepUserText(item.template, item.fields = { ...item.fields }, intent)) { unfit.add(item.template); return; }
      if (workspace === 'instagram' && item.fields && !INTENT.deEcho(item.template, item.fields, intent, facts.listed)) return;
      const result = checkOption(workspace, item, ctx, options.length + index);
      if (!result.option) return;
      const key = optionKey(result.option);
      if (have.has(key)) return;
      have.add(key);
      options.push({ ...result.option, why: item.why || result.option.why, source: 'rules' });
    });
  }
  // The ask's own family leads after the fill too (a bullet card the rules
  // added comes before the AI's Cover).
  if (workspace === 'instagram') options = INTENT.orderByIntent(options, intent);
  // Different templates when more than one fits: a repeat of a template
  // gives way to a design from the brief's own facts in another one.
  if (workspace === 'instagram' && builtAll.length) {
    const have = new Set(options.map(o => o.template));
    const extra = [];
    builtAll.filter(spec => familyOk(spec.postType) && !have.has(spec.postType)).forEach((spec, index) => {
      const result = checkOption(workspace, { template: spec.postType, why: spec.why, fields: spec.fields }, ctx, options.length + index);
      if (result.option && !have.has(result.option.template)) { have.add(result.option.template); extra.push({ ...result.option, why: spec.why || result.option.why, source: 'rules', built: spec.built }); }
    });
    if (extra.length) {
      const seen = new Set();
      const firsts = [];
      const repeats = [];
      options.forEach(o => { (seen.has(o.template) ? repeats : firsts).push(o); seen.add(o.template); });
      options = [...firsts, ...extra, ...repeats].slice(0, OPTION_COUNT);
      // The ask's own family still leads (a bullet card before a Cover).
      options = INTENT.orderByIntent(options, intent);
    }
  }
  } // end of the legacy path
  await joinWeb();
  // The cheap critic's second look at the option that leads (light tier),
  // beside the row photos, inside the time left.
  const lead = options[0];
  const timeLeft = () => LIMITS.doneBy - elapsed();
  const criticJob = canAi && mode === 'ai' && !planUsed && lead && intent.locked && intent.needs.length && timeLeft() > LIMITS.criticMs
    ? INTENT.critic(brief, lead, intent, { aiText: deps.aiLight, track: { feature: 'design-research', task: 'design-research-critic', email, token }, timeoutMs: LIMITS.criticMs })
    : Promise.resolve(null);
  const rowsJob = Promise.all(options.map(async option => {
    if (option.template !== 'listicle-type-2' || !option.listicle?.rows?.length || timeLeft() < 1500) return;
    // Photos the early search already found, by name.
    const early = await earlyRowsJob;
    const byName = new Map((early?.rows || []).filter(r => r.photo).map(r => [squash(r.entity), r.photo]));
    option.listicle = { ...option.listicle, rows: option.listicle.rows.map(r => (r.photo || !byName.has(squash(r.entity)) ? r : { ...r, photo: byName.get(squash(r.entity)) })) };
    if (early) cost += Number(early.cost) || 0;
    // Beside them, each person row's headshot (the headshot library: index,
    // else ESPN's public search; $0): the page shows it before a team logo's
    // initials fallback (frameup-spec.js applyListicle).
    const headBudget = Math.min(LIMITS.headshotMs, timeLeft() - 1000);
    const [res, heads] = await Promise.all([
      INTENT.rowPhotos(option.listicle.rows, { findPhotos: deps.findPhotos, sport: option.sport || intent.sport, budgetMs: Math.min(LIMITS.rowPhotoMs, timeLeft() - 1000), track: { ...track, feature: 'brief-design-photo' } }),
      headBudget > 500 && deps.findHeadshot ? INTENT.rowHeadshots(option.listicle.rows, { findHeadshot: deps.findHeadshot, league: option.sport || intent.sport, token, budgetMs: headBudget, isTeam: name => Boolean(HEADSHOTS?.resolveTeam?.(name)) }).catch(() => null) : null,
    ]);
    const rows = evenRowImages(res.rows.map((row, i) => (heads?.rows?.[i]?.headshot && !row.headshot ? { ...row, headshot: heads.rows[i].headshot } : row)));
    option.listicle = { ...option.listicle, rows };
    option.fields = option.listicle;
    option.rowPhotos = { rows: rows.length, found: rows.filter(r => r.photo).length, headshots: rows.filter(r => r.headshot).length };
  }));
  const [verdict, , photo, second, side] = await Promise.all([criticJob, rowsJob, photoJobFinal, secondJob, sideJob]);
  if (side) cost += side.cost;
  if (verdict) {
    cost += verdict.cost;
    iq.critic = { ok: verdict.ok, ran: verdict.ran, ...(verdict.problem ? { problem: verdict.problem } : {}) };
    if (!verdict.ok && options[0] === lead && !lead.built) {
      if (!tryBuilt() && options.length > 1) options.push(options.shift());
    }
  }
  if (photo) cost += photo.cost;
  if (second) cost += second.cost;
  let photos = photo?.photos || [];
  const needsPhoto = option => CORE.templateOf(workspace, option.template)?.photo;
  // Nothing yet, and the writer named the subject's team ("UConn Huskies"):
  // one more caption-only pool search with the team in the query.
  const teamName = cut(ctx.team || intent.team, 40);
  if (!ownPhoto && !photos.length && subject && teamName && options.some(needsPhoto) && timeLeft() > 2500) {
    const more = await verifiedPhotos(subject, { sport: ctx.sport || intent.sport, team: teamName, track: { ...track, feature: 'brief-design-photo' }, ms: Math.min(LIMITS.photoFastMs, timeLeft() - 1200), captionOnly: true }).catch(() => null);
    if (more) { cost += more.cost; photos = (more.photos || []).filter(p => p.verified); }
  }
  // A photo template with no photo of the subject: a team or topic photo
  // (ES pool), else the team graphic in the editor; with neither, the slot
  // would print black, so that option gives way to one without a photo slot.
  if (!ownPhoto && !photos.length && options.some(needsPhoto) && timeLeft() > 1500) {
    const team = ctx.team || intent.team;
    const query = team || intent.esQuery || ctx.sport || intent.sport;
    if (query) {
      // Caption evidence only (fast): the stand-in is labelled as not the subject anyway.
      const res = await timebox(deps.findPhotos(team ? { team, query: team, sport: ctx.sport || '', count: 3 } : { query, sport: ctx.sport || intent.sport || '', count: 3 }, { deps: { verify: null, vision: null } }), Math.min(LIMITS.photoFastMs, timeLeft() - 800), null);
      photos = (res?.photos || []).filter(p => p && (p.url || p.src) && p.sourceUrl && p.graphic !== true && !['object', 'graphic', 'text'].includes(String(p.kind || '')))
        .slice(0, 3).map(p => ({ url: String(p.url || p.src), sourceUrl: String(p.sourceUrl), title: cut(subject ? `${team ? `${team} photo` : 'Topic photo'}, not ${subject}` : (p.title || query), 120), kind: String(p.kind || ''), focus: p.focus || null, topic: true }));
      cost += Number(res?.cost) || 0;
      if (photos.length && subject) notes.push(`No photo of ${subject} came back from the ES Image Pool, so this uses a ${team ? `${team} ` : ''}photo that is not ${subject}. Use Swap photo or your own.`);
    }
  }
  // A list, quote or stats ask that needed facts and got none: no half answer.
  if (!planUsed && intent.locked && intent.needs.length && !options.some(o => o.template !== 'cover' && INTENT.family(intent).allowed.includes(o.template))) options = [];
  // The team graphic stands in only for a team the editor can draw (its brand
  // kit and logo library both know it); the AI naming a team is not enough.
  const teamGraphic = hasTeamGraphic(ctx.team || intent.team, ctx.sport);
  if (!ownPhoto && !photos.length && !teamGraphic && options.some(needsPhoto)) {
    const before = options.length;
    const noSlot = options.filter(o => !needsPhoto(o));
    // Every option needs a photo: none ships with an empty black slot (live
    // 2026-11-30: the bullet card on black). FrameUp's own no-photo layouts
    // for the same words take their place (code-built, no AI cost).
    let stand = [];
    if (!noSlot.length && workspace === 'instagram' && layouts) {
      const res = await LAYOUT_AI.design({ brief: words0, photos: [], subject: '', free: true, track: { ...track, feature: LAYOUT_AI.FEATURE } }).catch(() => null);
      stand = toLayoutOptions(res).filter(o => !(o.scene?.layers || []).some(l => l.type === 'photo')).slice(0, OPTION_COUNT);
    }
    options = noSlot.length ? noSlot : stand;
    if (options.length < before) iq.dropped.push('photo-slot');
    if (!noSlot.length && options.length) notes.push(`No ES photo${subject ? ` of ${subject}` : ''} was found, so these are layouts without a photo. Add one with the Photo button for the photo templates.`);
    if (!options.length && before) {
      return { status: 422, body: { error: `No ES photo${subject ? ` of ${subject}` : ''} was found for this design. Add your own photo (Photo button) and design again.`, reason: 'no-photo', shortlist, notes: notes.filter(Boolean) } };
    }
  }
  const cutouts = [...(photo?.cutouts || []), ...(second?.cutouts || [])].slice(0, 2);
  // A two-person template (Head-to-Head, Two-Person Quote) shows a photo per
  // person: the other person's verified photo (caption evidence, fast) when
  // the plan didn't already find it. The page puts each photo on the side that
  // names its person.
  let sideOut = side;
  // A side's photo that came in after the layout was made (its search was
  // slow): the layout is made again with both sides' photos, code-built (no
  // AI cost), and leads, so a found photo is never left out of the design.
  if (slideOneSides && planUsed && options[0]?.template === 'ai-layout' && timeLeft() > 1500) {
    const firstChecked = (res, who) => { const x = (res?.photos || []).find(q => q.verified); return x ? { url: x.url, title: `${who} (${cut(x.title, 60)})`, person: who, verified: true, focus: x.focus || null } : null; };
    const lateLeft = !slideOneSides.left && slideOneSides.leftWho && squash(subject) === squash(slideOneSides.leftWho) ? firstChecked(photo, slideOneSides.leftWho) : null;
    const lateRight = !slideOneSides.right && slideOneSides.rightWho && side && squash(side.who) === squash(slideOneSides.rightWho) ? firstChecked(side, slideOneSides.rightWho) : null;
    if (lateLeft || lateRight) {
      const have = { left: lateLeft, right: lateRight };
      // The sides the layout already had come from the same searches.
      const job = who => photoMemo.get(squash(who));
      const known = async (k, who) => have[k] || (slideOneSides[k] && job(who) ? firstChecked(await job(who).result(0), who) : null);
      const [l, r] = await Promise.all([known('left', slideOneSides.leftWho), known('right', slideOneSides.rightWho)]);
      const input = slideOneSides.input;
      const res = await LAYOUT_AI.design({ brief: words0, ask: input.ask, versus: input.versus, subject: input.subject, photos: [l || { missing: true, person: slideOneSides.leftWho }, ...(r && !(l && l.url === r.url) ? [r] : [])], count: 1, free: true, track: { ...track, feature: LAYOUT_AI.FEATURE } }).catch(() => null);
      const again = toLayoutOptions(res);
      if (again.length) {
        options = [{ ...again[0], why: again[0].why || 'Both sides with their photos.' }, ...options].slice(0, OPTION_COUNT);
        photoTrace.forEach(t => { if ((t.role === 'left' && lateLeft) || (t.role === 'right' && lateRight)) t.layout = 'late: re-laid out'; });
      }
    }
  }
  const twoSided = workspace === 'instagram' ? options.find(o => o.template === 'stats-double-ent' || o.template === 'double-entity-quote') : null;
  if (twoSided && !ownPhoto && timeLeft() > 2500) {
    const lastOf = n => squash(n).trim().split(' ').pop() || '';
    const names = [twoSided.fields?.a?.name, twoSided.fields?.b?.name].map(n => cut(n, 60)).filter(n => n && n.split(' ').length >= 2);
    const other = names.find(n => lastOf(n) !== lastOf(subject));
    if (other && !(sideOut?.photos?.length && lastOf(sideOut.who) === lastOf(other))) {
      const found = await verifiedPhotos(other, { sport: ctx.sport || intent.sport, track: { ...track, feature: 'brief-design-photo' }, ms: Math.min(LIMITS.photoFastMs, timeLeft() - 1200), captionOnly: true }).catch(() => null);
      if (found) cost += found.cost;
      const verified = (found?.photos || []).filter(p => p.verified);
      if (verified.length) sideOut = { who: other, slot: 'right', photos: verified, cutouts: [] };
    }
  }
  // YouTube player layouts need their cut-outs: without them an option
  // becomes the one-image layout (same words), duplicates dropped.
  if (workspace === 'youtube') {
    const need = { 'variation-2': 1, 'variation-3': 2 };
    const seen = new Set();
    options = options.map(option => (need[option.template] > cutouts.length
      ? { ...option, template: 'variation-1', label: CORE.labelOf(workspace, 'variation-1'), layout: CORE.pickLayout(workspace, 'variation-1', option.layout, 0) }
      : option)).filter(option => {
      const key = `${option.template}|${option.lines.join('|')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  if (!options.length) {
    // (Only a list the brief does not give: a carousel that writes its
    // entries, or a brief with no list, is not told to paste one.)
    if (intent.format === 'listicle' && !canAi && !skeleton?.supplied && !((skeleton?.slides?.length || 0) > 1)) {
      return { status: 422, body: { error: 'This list needs a live fact check, and AI is paused for now. Paste the list (one name per line) and it will be designed as is.', reason: 'empty', shortlist, notes: notes.filter(Boolean) } };
    }
    return { status: 422, body: { error: 'Nothing in that brief could fill a template. Add a name, a headline or a link and try again.', reason: 'empty', shortlist, notes: notes.filter(Boolean) } };
  }
  // A brief that gives its own data: the writer's designs print only the
  // brief's words and its X posts (owner: an alternative added a made-up
  // "Minnesota Timberwolves"). A design that adds anything is not shown
  // (unless nothing else is left).
  if (!planUsed && workspace === 'instagram' && skeleton?.supplied) {
    // (A carousel: slide 1's options print only slide 1's words and posts.)
    const sk1 = skeleton.slides.length > 1 ? skeleton.slides[0] : null;
    const own = sk1
      ? [skeleton.docTitle, sk1.title, ...sk1.items, ...(sk1.dir?.photo?.people || []), ...tweets.filter(t => !sk1.tweets.length || sk1.tweets.includes(t.link)).map(t => `${t.text || ''} ${t.authorName || ''}`)].join('\n')
      : [words0, ...tweets.map(t => `${t.text || ''} ${t.authorName || ''}`)].join('\n');
    const kept = options.filter(o => o.source === 'rules' || o.built || !PLAN.inventedStrings(o.fields, own).length);
    if (kept.length) options = kept;
  }
  // Two designs of one list are one design: the same template with the same
  // names in the same order is kept once (the second would only repeat it).
  {
    const seen = new Set();
    options = options.filter(option => {
      if (!option.listicle?.rows?.length) return true;
      const key = `${option.template}|${option.listicle.rows.map(r => squash(r.entity)).join('|')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  // A Rankings Table column of bare numbers says what they are: a vague or
  // missing header takes the stat label the research gives with those numbers
  // ("26 TD" -> TD); a column nobody can name is not shipped.
  options = options.filter(option => clearTableHeaders(option, web));
  // Carousel slides 2..5: the AI's design for each when it holds the rules,
  // else one built from that slide's own words (bullets: the bullet card; a
  // quote, a stat line, a score: their card; else its title on a Cover).
  // A headline-with-bullets slide shows EVERY line word for word (owner rule,
  // QA 2026-11-30): a design that drops one is never used, and the slide is
  // never skipped (the bullet card holds any title and its lines). Each slide
  // says which carousel slot it fills (slot 1 = the second slide).
  const slides = planUsed ? planSlides : [];
  (planUsed ? [] : sections).forEach((sec, at) => {
    // A section of only X posts gets its tweet card from the fill below
    // (never a headline-only Cover that ignores the posts).
    if (skeleton?.slides.find(x => x.n === sec.n)?.tweetsOnly) return;
    // Read as a slide ("SLIDE n - title"), so a title with one line under it
    // is a headline with its facts, not an open ask.
    const text = [`SLIDE ${sec.n} - ${sec.title}`, ...sec.bullets.map(row => `• ${row}`)].join('\n');
    const own = INTENT.readIntent(text, { now: new Date(clock.now()) });
    if (!own.subject || own.subject.split(' ').length < 2) own.subject = intent.subject || own.subject;
    const slideCtx = { ...ctx, brief: `${brief}`, leads: new Map() };
    const tryOne = item => {
      if (!item?.template || !item.fields || typeof item.fields !== 'object') return null;
      if (!INTENT.keepUserText(item.template, item.fields, own)) return null;
      if (INTENT.missingLines(item.fields, own).length) return null;
      const result = checkOption(workspace, item, slideCtx, 0);
      const option = result.option || null;
      // No photo and no team graphic: a Cover slide would print black.
      if (option && !ownPhoto && !photos.length && !teamGraphic && needsPhoto(option) && option.template !== 'asap-template-1') return null;
      return option;
    };
    const candidates = [
      ['ai', aiSlides.find(item => Number(item?.n) === sec.n)],
      ...INTENT.buildFromBrief(own).map(spec => ['rules', { template: spec.postType, why: spec.why, fields: spec.fields }]),
    ];
    const pills = CORE.chunkWords(CORE.recase(sec.title), 20, 4);
    if (pills.length) candidates.push(['rules', { template: 'cover', why: 'The slide title over a photo', fields: { pills } }]);
    // Last resort for a headline-with-bullets slide: the bullet card with the
    // title and every line as written (it wraps long rows).
    // (More than 6 lines: the fill below spreads them over two cards, never cuts.)
    if (own.format === 'bullets' && sec.bullets.length <= 6) candidates.push(['rules', { template: 'asap-template-1', why: 'The headline with its facts, as bullets', fields: { title: CORE.recase(sec.title), rows: sec.bullets.slice(0, 6) } }]);
    let option = null;
    let source = 'ai';
    for (const [from, item] of candidates) {
      option = tryOne(item);
      if (option) { source = from; break; }
    }
    if (option) slides.push({ n: sec.n, slot: at + 1, title: sec.title, option: { ...option, source, id: `brief-${clock.now().toString(36)}-s${sec.n}`, rank: 0 } });
  });
  // Never drop a slide (owner: a 6th slide was merged into the 5th, an X-post
  // slide vanished): every section of the brief that has no design yet gets
  // FrameUp's own, from that slide's words only (a tweet card, the table, the
  // headline with every line). A slide too long for one card is spread over
  // two; a list longer than a slide holds runs on to the next. Then the
  // carousel is numbered in order, at most MAX_SLIDES.
  const lostSlides = [];
  if (workspace === 'instagram' && skeleton && skeleton.slides.length > 1) {
    skeleton.slides.slice(1).forEach(sk => {
      if (slides.some(x => x.n === sk.n)) return;
      const mine = sk.tweets.map(u => tweets.find(t => t.link === u)).filter(Boolean);
      const slideCtx = { ...ctx, brief: words0, leads: new Map(), ...(sk.tweets.length ? { tweets: mine } : {}) };
      let parts = null;
      for (const way of PLAN.fallbackDesigns(PLAN.withoutInstructions(plan, sk), { tweets: mine })) {
        // (Each part is checked on its own: a card's second half repeats its title on purpose.)
        const checked = way.map(d => checkOption(workspace, d, { ...slideCtx, leads: new Map() }, 0).option || null);
        if (checked.every(Boolean)) { parts = checked; break; }
      }
      if (!parts) { lostSlides.push(sk.n); return; }
      const dress = o => ({ ...o, source: 'rules', built: 'structure', ...(/^twitter-/.test(o.template) && mine.length ? { tweets: mine } : {}) });
      slides.push({ n: sk.n, slot: sk.n - 1, title: sk.title, option: { ...dress(parts[0]), id: `brief-${clock.now().toString(36)}-s${sk.n}`, rank: 0 }, more: parts.slice(1).map(dress) });
    });
  }
  // Variety, enforced after planning: never 3 identical designs in a row on
  // the carousel (the photo bullet card and the bullet card count as one
  // design; slide 1 counts as the first). The 3rd of a run takes another
  // design that holds the same words (the plan's own second design for that
  // slide, else FrameUp's own of another kind), else, while there is time, a
  // new layout of its words (the layout lane gives a number-led line its own
  // stat design; at most two a brief). X post cards and run-on parts break a run.
  const varietyTrace = [];
  const verbatimTrace = [];
  if (workspace === 'instagram' && skeleton) {
    // (Each new layout is its own design.)
    let layoutNo = 0;
    const kind = t => (t === 'bullets-photo' || t === 'asap-template-1' ? 'bullets' : t === 'ai-layout' ? `layout-${layoutNo += 1}` : t);
    const order = slides.filter(x => x.option).sort((a, b) => a.n - b.n);
    const wantLayout = [];
    let prev = options[0] ? kind(options[0].template) : '';
    let run = prev ? 1 : 0;
    let runOf = [];
    // Another design of the same words in another kind: the plan's own
    // second design for the slide, else FrameUp's own.
    // (sameKind: only another template of the same kind, the last resort.)
    const swap = (x, k, sameKind = false) => {
      const sk = skeleton.slides.find(q => q.n === x.n);
      const own = sk ? PLAN.fallbackDesigns(PLAN.withoutInstructions(plan, sk)).filter(way => way.length === 1).map(way => way[0]) : [];
      for (const alt of [...(x.alts || []), ...own]) {
        if (!alt || (sameKind ? alt.template === x.option.template || kind(alt.template) !== k : kind(alt.template) === k)) continue;
        const res = alt.label ? { option: alt } : checkOption(workspace, alt, { ...ctx, brief: words0, leads: new Map() }, 0);
        if (!res.option) continue;
        x.option = { ...res.option, source: x.option.source, built: alt.built || x.option.built, id: x.option.id, rank: 0 };
        return true;
      }
      return false;
    };
    // A new layout only for words it has a structure for (a number, a list,
    // two sides): a lone sentence has none, so the run breaks on the slide
    // before it instead.
    const layable = x => {
      const sk = skeleton.slides.find(q => q.n === x.n);
      if (!sk || sk.groups || sk.table) return false;
      if (!plan) return LAYOUT_AI.canLayout(sk.text || '');
      const input = PLAN.layoutInput(plan, x.n);
      // (A slide about a person or team gets a photo search: a photo layout may hold it.)
      const who = input.photos[0]?.who || input.subject || '';
      return LAYOUT_AI.canLayout(PLAN.slideText(plan, x.n) || sk.text || '', { ask: input.ask, subject: input.subject, versus: input.versus, photo: Boolean(who) });
    };
    order.forEach(x => {
      if (/^twitter-/.test(x.option.template) || (x.more || []).length || x.option.continues) { prev = ''; run = 0; runOf = []; return; }
      const k = kind(x.option.template);
      if (k === prev) { run += 1; runOf.push(x); } else { run = 1; runOf = [x]; }
      prev = k;
      if (run < 3) return;
      const before = runOf[runOf.length - 2];
      // This slide, else the one before it (the run then breaks in its middle).
      if (swap(x, k)) { prev = kind(x.option.template); run = 1; runOf = [x]; return; }
      if (before && !(before.more || []).length && swap(before, k)) { run = 1; runOf = [x]; return; }
      const target = layable(x) ? x : (before && layable(before) && !wantLayout.includes(before) ? before : null);
      // (Counted as broken: the new layout made below is its own design.)
      // (The slide before it is the second try when this one's layout comes back empty.)
      if (target === x) { wantLayout.push(x); if (before && !(before.more || []).length && layable(before)) x.layoutBackup = before; prev = `pending-${x.n}`; run = 1; runOf = []; }
      else if (target) { wantLayout.push(target); run = 1; runOf = [x]; }
      else {
        // Nothing else holds these words: at least the photo bullet card and
        // the bullet card take turns (the run itself stays unbroken).
        const from = x.option.template;
        const turned = from !== runOf[runOf.length - 2]?.option.template ? false : swap(x, k, true);
        varietyTrace.push({ n: x.n, from, want: 'none', ...(turned ? { to: x.option.template } : {}), why: 'no other design or layout holds these words' });
      }
    });
    // (At most two new layouts a brief: cost and time. Each gets the time
    // left less 8 s, so 22 s left still gives the layout writer 14 s.)
    const picks = wantLayout.slice(0, 2);
    varietyTrace.push(...wantLayout.map(x => ({ n: x.n, from: x.option.template, want: 'layout', picked: picks.includes(x), timeLeft: timeLeft() })));
    if (planUsed && plan && canAi && layouts && picks.length && timeLeft() > 22000) {
      const made = await Promise.all(picks.map(x => planLayouts(plan, { n: x.n, count: 1, brief: words0, track, elapsed, canAi, personJob, sport: ctx.sport, team: plan.team || intent.team || '' }).catch(() => null)));
      picks.forEach((x, i) => {
        const m = made[i];
        if (!m) return;
        cost += m.cost;
        const ok = m.options.filter(o => !PLAN.layoutMisses(plan, x.n, o.scene).length).map(o => { const clean = PLAN.dropInventedLayers(plan, x.n, o.scene, o.layoutData); return clean.dropped.length ? { ...o, scene: clean.scene } : o; });
        const t = varietyTrace.find(v => v.n === x.n && v.want === 'layout');
        if (t) Object.assign(t, { made: m.options.length, kept: ok.length, ...(m.why?.length ? { why: m.why } : {}), ...(m.options.length && !ok.length ? { misses: PLAN.layoutMisses(plan, x.n, m.options[0].scene).slice(0, 3) } : {}) });
        if (ok.length) x.option = { ...ok[0], id: x.option.id, rank: 0 };
        else if (x.layoutBackup) x.retryLayout = true;
      });
      // A run whose third slide had nothing a layout could show ("This brief
      // has nothing a new layout can show yet"): the slide before it gets
      // the one new layout instead (one more call, only after an empty one).
      const retry = picks.filter(x => x.retryLayout && x.layoutBackup).slice(0, 1);
      if (retry.length && timeLeft() > 22000) {
        const x = retry[0].layoutBackup;
        const m = await planLayouts(plan, { n: x.n, count: 1, brief: words0, track, elapsed, canAi, personJob, sport: ctx.sport, team: plan.team || intent.team || '' }).catch(() => null);
        if (m) {
          cost += m.cost;
          const ok = m.options.filter(o => !PLAN.layoutMisses(plan, x.n, o.scene).length).map(o => { const clean = PLAN.dropInventedLayers(plan, x.n, o.scene, o.layoutData); return clean.dropped.length ? { ...o, scene: clean.scene } : o; });
          varietyTrace.push({ n: x.n, from: x.option.template, want: 'layout', backupFor: retry[0].n, made: m.options.length, kept: ok.length });
          if (ok.length) x.option = { ...ok[0], id: x.option.id, rank: 0 };
        }
      }
    }
  }
  const carousel = numberSlides(slides, { workspace, directionsFor, skeleton });
  slides.length = 0;
  slides.push(...carousel.slides);
  // A lost slide of only X posts that could not be read: one note says both.
  const unread = n => { const sk = skeleton?.slides.find(x => x.n === n); return Boolean(sk?.tweetsOnly && sk.tweets.every(u => !tweets.some(t => t.link === u))); };
  // Notes name the brief's own slide numbers: a slide FrameUp split in two
  // (5 X posts -> 3 + 2) is still one slide of the brief ("sLIDE 4", not "4, 5").
  const briefNo = n => n - (skeleton?.slides || []).filter(x => x.n <= n && Number(x.part) > 1).length;
  const asBrief = list => [...new Set(list.map(briefNo))];
  const unreadLost = asBrief(lostSlides.filter(unread));
  const otherLost = asBrief(lostSlides.filter(n => !unread(n)));
  if (unreadLost.length) {
    const urls = lostSlides.filter(unread).flatMap(n => skeleton.slides.find(x => x.n === n).tweets);
    // (The general "could not be read" note is replaced when it only covers these.)
    if (tweetLinks.length - tweets.length <= urls.length) { const i = notes.findIndex(x => /X posts? could not be read|The X post could not be read/.test(x)); if (i >= 0) notes.splice(i, 1); }
    notes.push(unreadLost.length === 1
      ? `Slide ${unreadLost[0]}'s X post${urls.length > 1 ? 's' : ''} could not be read (private or deleted), so it is not in the carousel.`
      : `The X posts on slides ${unreadLost.join(', ')} could not be read (private or deleted), so those slides are not in the carousel.`);
  }
  if (otherLost.length) notes.push(`${otherLost.length === 1 ? `Slide ${otherLost[0]}` : `Slides ${otherLost.join(', ')}`} could not be made from ${otherLost.length === 1 ? 'its' : 'their'} words, so ${otherLost.length === 1 ? 'it is' : 'they are'} not in the carousel.`);
  if (unfit.size && !options.some(o => unfit.has(o.template))) notes.push(`Your words are used exactly as written, so ${[...unfit].map(t => CORE.labelOf(workspace, t) || t).join(' and ')} ${unfit.size > 1 ? 'were' : 'was'} left out: ${unfit.size > 1 ? 'they' : 'it'} can't hold the full text.`);
  // (Only the legacy bullet card cuts at 6; a plan's designs keep every line.)
  if (!planUsed && (intent.bullets || []).length > 6 && options.some(o => o.template === 'asap-template-1')) notes.push(`The card holds 6 bullets, so the last ${intent.bullets.length - 6} were left out. Edit the rows to choose which ones show.`);
  const totalSlides = slides.length ? 1 + slides.length : (planUsed ? 0 : Math.min((intent.sections || []).length, MAX_SLIDES));
  // More slides than a carousel holds: said once, plainly, naming the brief's
  // own slides that were left out (run-on parts never push one out).
  const over = skeleton?.over ? skeleton.slides.length + 1 : 0;
  const cutFrom = over || (carousel.cut.length ? Math.round(carousel.cut[0].n) : 0);
  const cutTo = skeleton?.over ? skeleton.total : (carousel.cut.length ? Math.round(carousel.cut[carousel.cut.length - 1].n) : 0);
  if (cutFrom) {
    const firstTitle = skeleton?.over ? (skeleton.extra[0] || '').split('\n')[0] : carousel.cut[0].title;
    notes.push(cutFrom === cutTo
      ? `A carousel holds ${MAX_SLIDES} slides, so slide ${cutFrom}${firstTitle ? ` ("${CORE.clean(firstTitle).slice(0, 50)}")` : ''} was left out.`
      : `A carousel holds ${MAX_SLIDES} slides, so slides ${cutFrom} to ${cutTo} were left out.`);
  }
  if (carousel.short.length) notes.push(`${carousel.short.length === 1 ? `Slide ${Math.round(carousel.short[0].n)} runs` : `Slides ${carousel.short.map(x => Math.round(x.n)).join(', ')} run`} past the carousel's ${MAX_SLIDES} slides, so ${carousel.short.length === 1 ? 'its last lines were' : 'their last lines were'} left out.`);
  // Lists: at most 5 entries a slide (owner rule, frameup-rules.js LIST). A
  // longer Ranked List / Rankings Table / Stat Table is a carousel of the same
  // template (option.carousel: the later slides, rows in order, same title).
  // Not when the brief is itself a carousel (its slides are its own).
  if (workspace === 'instagram' && !totalSlides) {
    // A bracket the brief asks to spread over two slides ("over 2 frames"):
    // one picture across two slides, however few its rounds.
    if (skeleton?.slides?.[0]?.twoSlides) options = options.map(option => (option.template === 'bracket' ? { ...option, fields: { ...option.fields, slides: 2, span: 2 } } : option));
    options = options.map(option => CORE.paginate(option, workspace));
    const lead = options[0];
    // (Only a list split 5 a slide is told this way; a bracket has its own note.)
    if (lead?.carousel?.length && CORE.listRowsOf(lead)) {
      const parts = [lead, ...lead.carousel.map(c => c.option)];
      const rows = parts.reduce((n, part) => n + (CORE.listRowsOf(part)?.length || 0), 0);
      let at = 0;
      const spans = parts.map(part => { const list = CORE.listRowsOf(part) || []; const span = CORE.rankSpan(list, at); at += list.length; return span; });
      if (rows > CORE.listRules().perSlide && spans.every(Boolean)) notes.push(`A slide shows at most ${CORE.listRules().perSlide} entries, so your ${rows} are a carousel of ${parts.length}: ${spans.map((span, i) => `${span} on slide ${i + 1}`).join(', ')}.`);
    }
  }
  // The person's words as typed on every design shown, then every copy line
  // of the brief used or said (typedPass, coverageNote).
  if (workspace === 'instagram') {
    const typed = typedPass({ workspace, options, slides, brief, ctx });
    options = typed.options;
    notes.push(...typed.notes);
    // Nothing printed that the person did not write (a brief that gives its own copy).
    if (planUsed || skeleton?.supplied) {
      const sources = [words0, skeleton?.docTitle || '', ...(planUsed ? plan.copy.map(c => c.text) : []),
        ...(plan?.sides || []).map(x => x.name || ''), ...(plan?.photos || []).map(p => p.who || ''),
        ...tweets.map(t => `${t.text || ''}\n${t.authorName || ''}\n${t.handle || ''}`)];
      const fallbackFor = n => {
        const sk = skeleton?.slides?.find(x => x.n === n);
        if (!sk || sk.tweetsOnly) return [];
        return PLAN.fallbackDesigns(PLAN.withoutInstructions(plan, sk)).filter(way => way.length === 1 && !way[0].varietyOnly).map(way => way[0]);
      };
      const guard = verbatimGuard({ workspace, options, slides, sources, ctx, fallbackFor });
      options = guard.options;
      slides.splice(0, slides.length, ...guard.slides);
      notes.push(...guard.notes);
      verbatimTrace.push(...guard.trace);
    }
    // Two options that print the same template, layout and words are one
    // option (live round 2: two identical Quote Cards, the plan's and FrameUp's;
    // after the typed pass, which can make two near-twins the same).
    {
      const seen = new Set();
      options = options.filter(option => {
        const key = `${option.template}|${option.layout || ''}|${JSON.stringify(option.fields || {})}|${JSON.stringify((option.scene?.layers || []).map(l => l.text || ''))}|${JSON.stringify((option.carousel || []).map(c => c?.option?.fields || null))}|${option.twoPhoto ? 'two' : ''}`;
        if (option.template === 'ai-layout' && !option.scene) return true;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    const shown = [...options, ...options.flatMap(o => (o.carousel || []).map(c => c.option)), ...slides.flatMap(x => [x.option, ...(x.more || [])])];
    const skip = [...lostSlides, ...carousel.cut.map(c => Math.round(c.n)), ...carousel.short.map(c => Math.round(c.n))];
    // (A model note that names a line does not count: it may be dropped below.)
    const cover = coverageNote({ brief: words0, shown, skeleton, plan, skip, skipText: skeleton?.over ? (skeleton.extra || []).join('\n') : '', notes: notes.filter(note => !(plan?.notes || []).includes(note)) });
    if (cover) notes.push(cover);
  }
  // A table's footnote ("*Includes one team event", under a starred value
  // like "11*"): the Ranked List and Rankings Table have no line for it, so
  // the person is told where it went instead of losing it without a word.
  // (Any footnote mark: "*", "†", "‡", "§".)
  let footLost = false;
  if (workspace === 'instagram' && /\S[*†‡§](?=\s|$|,)/m.test(words0) && options[0] && CORE.listRowsOf(options[0])) {
    const shown = squash([options[0], ...(options[0].carousel || []).map(c => c.option)].map(o => JSON.stringify(o?.fields || {})).join(' '));
    const foot = words0.split('\n').map(line => line.trim()).find(line => /^[*†‡§]\s*\S/.test(line) && !/[*†‡§]$/.test(line) && !shown.includes(squash(line.replace(/^[*†‡§]\s*/, ''))));
    if (foot) footLost = true;
    if (foot) notes.push(`The list design has no line for your footnote "${cut(foot, 70)}", so it is not on the slide. Add it to the caption.`);
  }
  // The plan's directions the person should hear about (live 2026-12-08):
  // a short ALL CAPS lead line ("BREAKING", "TRADE ALERT") the plan filed as
  // a label is left off without a word otherwise; a "slides 2 + 3 side by
  // side" wish FrameUp does not build is said plainly, never ignored.
  if (planUsed && workspace === 'instagram' && Array.isArray(plan?.instructions)) {
    const printedNow = squash(JSON.stringify([...options, ...slides.flatMap(x => [x.option, ...(x.more || [])])].filter(Boolean).map(o => [o.fields || {}, (o.scene?.layers || []).map(l => l.text || '')])));
    const firstLines = words0.split('\n').map(l => CORE.clean(l)).filter(Boolean).slice(0, 3).map(l => squash(l).trim());
    const kicker = plan.instructions.map(i => CORE.clean(i.text)).find(t => {
      const bare = t.replace(/[^\p{L}\p{N}\s'&-]/gu, '').trim();
      return bare && bare.split(/\s+/).length <= 3 && bare === bare.toUpperCase() && /[A-Z]{3}/.test(bare) && !/\b(?:COVER|SLIDE|POST|TITLE|HEADLINE|CAPTION|IMAGE|PHOTO|PIC|NOTE)\b/.test(bare)
        && firstLines.includes(squash(t).trim()) && !printedNow.includes(squash(bare).trim());
    });
    if (kicker) notes.push(`"${cut(kicker.replace(/[^\p{L}\p{N}\s'&-]/gu, '').trim(), 40)}" was read as a label, so it was left out of the design. Add it in the editor if you want it on the post.`);
    const joinAsk = plan.instructions.find(i => /side[- ]by[- ]side|\b(?:combine|merge|join)\b/i.test(i.text || '') && /\bslides?\b/i.test(i.text || ''));
    if (joinAsk) {
      const nums = [...new Set([...String(joinAsk.text).matchAll(/\b(\d{1,2})\b/g)].map(m => Number(m[1])).filter(n => n >= 1 && n <= MAX_SLIDES))];
      const separate = nums.length >= 2 && nums.every(n => (n === 1 ? options.length > 0 : slides.some(x => Math.round(x.n) === n)));
      if (separate) notes.push(`Your ask "${cut(CORE.clean(joinAsk.text), 60)}" was not built: slides ${nums.join(' and ')} stay separate slides. Combine them in the editor if you need to.`);
    }
  }
  const researchNote = INTENT.researchNote(intent, web);
  if (researchNote) notes.push(researchNote);
  if (intent.format === 'listicle' && !intent.pasted && !web?.useful && options.some(o => o.listicle)) notes.push('These names come from the AI without a live check: confirm them before posting.');
  // At most two notes, the ones the person must act on or know first
  // (something left out, a missing photo, an unreadable X post).
  // A model note about a slide that is not in the carousel (its X posts
  // could not be read) is about nothing the person sees.
  const lostNums = new Set(lostSlides);
  // (The plan's notes joined whenever its designs were tried: when none was
  // used they speak of designs the person never sees, so they are dropped.)
  const modelNotes = new Set(plan?.notes || []);
  // Nor one about a template the person is not shown ("not printed on the
  // Quote Card" when no Quote Card was kept).
  const shownTemplates = new Set([...options, ...options.flatMap(o => (o.carousel || []).map(c => c.option)), ...slides.flatMap(x => [x.option, ...(x.more || [])])].filter(Boolean).map(o => o.template));
  const unshownLabels = Object.keys(CORE.templatesFor(workspace)).filter(id => !shownTemplates.has(id)).map(id => CORE.labelOf(workspace, id)).filter(Boolean);
  const unshown = unshownLabels.filter(label => /[\s-]/.test(label));
  const reLabel = label => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // (A one-word label counts only named as a design: "The Timeline option".)
  const aboutUnshown = note => unshown.some(label => new RegExp(`\\b${reLabel(label)}\\b`, 'i').test(note))
    || unshownLabels.some(label => !/[\s-]/.test(label) && new RegExp(`\\b${reLabel(label)}\\s+(?:option|design|card|template|layout)s?\\b`, 'i').test(note));
  // A model note's claims, checked against the reply: every name it gives
  // ("Phoenix Mercury, New York Liberty") and every line it quotes is in the
  // brief or on a design shown, and every kind of design it speaks of ("the
  // quote designs", "the list") is one the person is shown.
  const shownAll = [...options, ...options.flatMap(o => (o.carousel || []).map(c => c.option)), ...slides.flatMap(x => [x.option, ...(x.more || [])])].filter(Boolean);
  const printedText = squash(shownAll.map(o => JSON.stringify(o.fields || {}) + JSON.stringify((o.scene?.layers || []).map(l => l.text || '').filter(Boolean))).join(' '));
  const briefText = squash(words0);
  const known = text => { const k = squash(text).trim(); return !k || printedText.includes(` ${k} `) || briefText.includes(` ${k} `); };
  const DESIGN_KINDS = [[/\bcover (?:options?|designs?|versions?|cards?)\b|\b(?:is|as) a cover\b|\buse the cover\b/i, ['cover']], [/\bquote (?:designs?|cards?|templates?|layouts?)\b/i, ['quote', 'long-quote', 'quote-card', 'double-entity-quote']], [/\b(?:list|table|ranking) (?:designs?|templates?)\b|\branked list\b/i, ['listicle-type-1', 'listicle-type-2', 'stat-table', 'power-rankings']], [/\bbracket\b/i, ['bracket']], [/\bbullet (?:card|design)s?\b/i, ['asap-template-1', 'bullets-photo']], [/\bX post cards?\b|\btweet cards?\b/i, ['twitter-quote', 'twitter-multi']]];
  const noteHolds = note => {
    const text = String(note);
    // ("Slide 1's second design …" when slide 1 shows one design.)
    if (/\b(?:second|third|other|2nd|3rd|alternative) (?:design|option|version)s?\b|\boptions? [23]\b/i.test(text) && options.length < 2) return false;
    if (DESIGN_KINDS.some(([re, ids]) => re.test(text) && !ids.some(id => shownTemplates.has(id)))) return false;
    const quoted = [...text.matchAll(/["“]([^"”]{3,90})["”]/g)].map(m => m[1]);
    if (quoted.some(q => !known(q))) return false;
    // Proper names (two or more capitalised words), a sentence's first word aside.
    const names = [...text.matchAll(/(?:^|[^.!?]\s)((?:[A-Z][a-z'’.-]+\s+)+[A-Z][a-z'’.-]+)/g)].map(m => m[1]).map(n => n.replace(/^(?:The|This|That|These|Those|Your|Slide|Slides|A|An|It|Its|Their|Each|Every|Both)\s+/, ''));
    return !names.filter(n => n.split(/\s+/).length >= 2).some(n => !known(n));
  };
  // A model note that repeats a code note on the carousel's slide limit
  // ("The brief has 13 slides but FrameUp carries 10…") is said once.
  const sayCut = cutFrom ? notes.some(note => !modelNotes.has(note) && /^A carousel holds \d+ slides/.test(note)) : false;
  const repeatsCut = note => sayCut && /\b(?:10|ten) slides\b|\bcarr(?:y|ies) 10\b|\bholds? 10\b/i.test(note) && new RegExp(`\\b${cutFrom}\\b`).test(note);
  const shownNotes = notes.filter(note => !(modelNotes.has(note) && (!planUsed || repeatsCut(note) || (footLost && /\bfootnote\b|\*\s*\w/i.test(note)) || [...String(note).matchAll(/\bslides? (\d+)/gi)].some(m => lostNums.has(Number(m[1]))) || aboutUnshown(note) || !noteHolds(note))));
  notes.length = 0;
  notes.push(...shownNotes);
  // (The person's own words missing come first: a line not on the design, a
  // slide left out, a word that did not fit. Then what makes the post wrong
  // if missed: names nobody checked, an X post that could not be read. A
  // photo or style remark last.)
  const notePriority = note => (/left out|left off|could not be made|not in the carousel|not on the slide|not on the design|did not fit as typed|no line for/i.test(note) ? 0
    : /confirm them|without a live check|could not be read/i.test(note) ? 1 : /photo/i.test(note) ? 2 : 3);
  const finalNotes = [...new Set(notes.filter(note => note && !INTENT.isPunt(note)))]
    .map((note, i) => ({ note, i })).sort((a, b) => notePriority(a.note) - notePriority(b.note) || a.i - b.i)
    .slice(0, MAX_NOTES).map(x => x.note);
  const slideOneDirections = directionsFor(1);
  // Slide 1's photo note names two people ("IMAGE OF BOTH", "photo of A and
  // B"): the Cover shows both, a verified ES photo each (the main search and
  // the second person's). Without the second photo the Cover keeps one photo.
  let twoPhoto = null;
  if (workspace === 'instagram' && !ownPhoto && slideOneDirections?.photo?.people?.length >= 2) {
    twoPhoto = PLAN.twoPhotoCover(options, { people: slideOneDirections.photo.people, main: photos[0] || null, mainWho: subject, side: sideOut, sideWho: sideOut?.who || '', mood: slideOneDirections.photo.mood || '', headline: (planUsed ? PLAN.headlineOf(plan) : intent.headline) || '' });
    options = twoPhoto.options;
    iq.twoPhoto = twoPhoto.applied ? { split: twoPhoto.split } : { skipped: twoPhoto.reason };
    if (twoPhoto.reason === 'no-second-photo' || twoPhoto.reason === 'same-photo') {
      const note = `No ES photo of ${twoPhoto.missing} was found, so the Cover shows one photo. Add theirs with Swap photo or your own.`;
      if (finalNotes.length < MAX_NOTES && !finalNotes.includes(note)) finalNotes.push(note);
    }
  }
  // How sure each option is: the brief's own facts or a confident web check
  // are high; ES coverage alone is medium; a list nobody could check is low.
  const webConf = web?.useful ? web.confidence : '';
  options.forEach(option => {
    option.why = INTENT.cleanWhy(option.why, option.template);
    option.confidence = option.built === 'brief' || option.built === 'pasted' || (option.source === 'rules' && !intent.needs.length) ? 'high'
      : option.built === 'research' ? (webConf || 'medium')
        : intent.needs.length ? (webConf || 'low')
          : facts.listed.length || !intent.instruction ? 'medium' : 'low';
  });
  // A highlight wish on a table lands on the row it names (the page colours it).
  const wishes = n => skeleton?.slides.find(x => x.n === n)?.dir?.highlight || [];
  if (wishes(1).length) options = options.map(o => PLAN.applyHighlight({ ...o, fields: { ...o.fields } }, wishes(1)));
  return {
    status: 200,
    body: {
      options: finish(options),
      ...(totalSlides ? { slides, slideCount: totalSlides } : {}),
      // Slide 1's directions (highlight, photo people and mood, reference, notes): never printed, the page honours them.
      ...(slideOneDirections ? { directions: slideOneDirections } : {}),
      // A doc of several posts: every post (the page offers a picker) and the one designed.
      ...(posts.length > 1 ? { posts: posts.map(p => ({ index: p.index, title: p.title, slides: p.slides })), post: chosen.index } : {}),
      shortlist,
      subject,
      photos,
      cutouts,
      photoChecked: Boolean(photo),
      // A comparison's second person (the plan's "right" photo), verified.
      ...(sideOut?.photos?.length ? { sidePhotos: [{ slot: 'right', who: sideOut.who, photos: sideOut.photos.slice(0, 3), cutouts: sideOut.cutouts || [] }] } : {}),
      tweets,
      article: facts.article ? { title: facts.article.title, url: facts.article.url } : null,
      notes: finalNotes,
      engine: mode,
      intent: {
        format: intent.format, locked: intent.locked, subject: intent.subject || '', subjectSource: intent.subjectSource || '', headline: (planUsed ? PLAN.headlineOf(plan) : intent.headline) || '', n: intent.n, sport: intent.sport, timeframe: intent.timeframe, season: intent.season, source: intent.source,
        web: web ? { cached: Boolean(web.cached), failed: Boolean(web.failed), useful: Boolean(web.useful), confidence: web.confidence || 'low', asOf: web.asOf || '', sources: (web.sources || []).slice(0, 3), costUsd: Number((web.cost || 0).toFixed(5)),
          // LAYOUT-AI lane: the researched rows and facts, so a new layout uses the same checked numbers.
          items: (web.items || []).slice(0, 10).map(it => ({ rank: it.rank, name: it.name, team: it.team || '', value: it.value || '', metric1: it.metric1 || '', metric2: it.metric2 || '' })), facts: (web.facts || []).slice(0, 12), quote: web.quote || null } : null,
        rebuilt: iq.rebuilt, dropped: iq.dropped, critic: iq.critic,
        // Two-photo Cover: used ({ split }) or why not ({ skipped }); only when slide 1's photo note names two people.
        ...(iq.twoPhoto ? { twoPhoto: iq.twoPhoto } : {}),
        // AI-first: how the brief was read (copy vs instructions, structure).
        ...(plan ? { plan: { used: planUsed, path: planUsed ? planPath : 'legacy', structure: plan.structure, posts: plan.posts, post: plan.post, copy: plan.copy, instructions: plan.instructions, photos: plan.photos, sides: plan.sides || [], research: plan.research, repaired: planRepaired(options), attempts: planned?.attempts || [] } } : {}),
      },
      // Which path designed this (plan-reason, plan-fast, fallback-versus, legacy) and every plan attempt.
      debug: { path: planUsed ? planPath : 'legacy', planAttempts: planned?.attempts || [], ...(planFix ? { planFix } : {}), ...(varietyTrace.length ? { variety: varietyTrace } : {}), ...(verbatimTrace.length ? { verbatim: verbatimTrace } : {}), ...(plan && !planUsed ? { planSkip: planSkip || 'no-options' } : {}), ...(photoTrace.length ? { sidePhotoTrace: photoTrace.map(t => ({ ...t, reply: t.role === 'right' ? Boolean(sideOut?.photos?.length && squash(sideOut.who) === squash(t.who)) : Boolean(photos.length && squash(subject) === squash(t.who)) })) } : {}) },
      ms: clock.now() - started,
      costUsd: Number(cost.toFixed(5)),
    },
  };
}

// ─── Rewrite ───────────────────────────────────────────────────────────────
const REWRITE_LABELS = { shorter: 'shorter', punchier: 'punchier', formal: 'more formal' };
async function rewrite({ workspace, brief, option, how, event, token, email }) {
  const ask = CORE.REWRITES[how];
  if (!ask) return { status: 400, body: { error: 'Unknown rewrite.' } };
  const own = CORE.templateOf(workspace, option?.template);
  if (!own || typeof option.fields !== 'object') return { status: 400, body: { error: 'Missing design.' } };
  if (!gatewayConfigured()) return { status: 503, body: { error: 'AI rewrites are not available right now.', reason: 'off' } };
  const links = CORE.linksIn(brief);
  const facts = await gatherFacts(brief, links);
  const tweets = Array.isArray(option.tweets) ? option.tweets.slice(0, 3).map(t => ({ text: cut(t?.text, 600) })) : [];
  const ctx = { brief, corpus: [facts.corpus, ...tweets.map(t => t.text)].join('\n'), leads: new Map(), tweets: own.needs ? [{}, {}, {}] : [], urls: new Set([...facts.urls, ...((option.fields?.items || []).map(item => item?.url)), option.fields?.url].filter(Boolean)), sport: cut(option.sport, 20), team: cut(option.team, 40) };
  try {
    const reply = await deps.aiText({
      tier: BRIEF_WRITER_TIER, workspace,
      system: systemPrompt(workspace),
      cacheSystem: true,
      messages: [{ role: 'user', content: [
        `Rewrite this ${own.label} design. ${ask}`,
        `Brief: ${brief}`,
        `Current fields: ${JSON.stringify(option.fields).slice(0, 1500)}`,
        facts.digest ? `ES facts you may use:\n${facts.digest}` : '',
        `Reply with JSON only: {"template": "${option.template}", "why": "${cut(option.why, 80)}", "fields": {...}}`,
      ].filter(Boolean).join('\n\n') }],
      effort: 'low', maxTokens: 1200, timeoutMs: 15000, track: { feature: `brief-design-rewrite-${how}`, email, token },
    });
    const parsed = GEN.extractJson(reply.text) || {};
    const result = checkOption(workspace, { ...parsed, template: option.template, layout: option.layout }, ctx, 0);
    if (!result.option) return { status: 422, body: { error: 'That rewrite broke an ES rule, so it was not used. Try again.', issues: result.errors.slice(0, 3) } };
    // The same words back (often a design that is the person's own words,
    // which the writer keeps): say so plainly, so the panel can offer the
    // other rewrites (QA 2026-11-30: Punchier failed silently).
    const before = Array.isArray(option.lines) ? option.lines : [];
    const same = result.option.lines.length || before.length
      ? result.option.lines.join('|') === before.join('|')
      : JSON.stringify(result.option.fields) === JSON.stringify(option.fields);
    if (same) return { status: 422, body: { error: `No ${REWRITE_LABELS[how] || 'better'} version this time. Try another rewrite.`, reason: 'same', how } };
    return { status: 200, body: { option: { ...option, ...result.option, why: option.why || result.option.why, source: 'ai' }, costUsd: Number((Number(reply.cost) || 0).toFixed(5)) } };
  } catch (error) {
    if (isBudgetError(error)) return { status: 503, body: { error: "This week's AI budget is used up, so rewrites are paused until it resets.", reason: 'budget' } };
    console.error('brief-design rewrite failed:', String(error?.message || error).slice(0, 200));
    const reason = EDITS.aiFailure(error);
    return { status: 502, body: { error: reason === 'ai-timeout' ? 'The AI took too long on this rewrite. Try again.' : 'The AI service didn’t answer. Try again in a moment.', reason, retryable: true } };
  }
}

// ─── Edit with AI ──────────────────────────────────────────────────────────
function editDesign(body, { canAi, token, email }) {
  return EDITS.edit({
    workspace: body.workspace, brief: body.brief, design: body.design, instruction: String(body.instruction || ''),
    history: body.history, fromCanvas: body.fromCanvas === true, options: body.options, current: Number(body.current) || 0,
    track: { email, token },
    kit: {
      canAi, isBudgetError,
      aiText: deps.aiEdit,
      checkOption,
      findPhotos: (args, ctx) => deps.findPhotos(args, ctx),
      gatherFacts: brief => gatherFacts(brief, CORE.linksIn(brief)),
    },
  });
}

// ─── Handler ───────────────────────────────────────────────────────────────
// Tags out, spaces squeezed, TABS and line breaks kept (a tab-separated table
// keeps its columns), up to 12000 characters (a multi-post doc fits).
const cleanBrief = value => STRUCT.cleanBrief(value);

exports.handler = withAiMode(async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: { 'Access-Control-Allow-Methods': 'POST, OPTIONS' }, body: '' };
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });
  const auth = await verifyEsUser(event);
  if (!auth.ok) return json(auth.statusCode, { error: auth.error });
  try {
    const body = JSON.parse(event.body || '{}');
    const workspace = String(body.workspace || 'instagram');
    if (!CORE.WORKSPACES[workspace] || !Object.keys(CORE.templatesFor(workspace)).length) return json(400, { error: 'Design from a brief is not available in this editor yet.' });
    const brief = cleanBrief(body.brief);
    const token = tokenOf(event);
    if (body.mode === 'edit') {
      // A design opened from the canvas has no brief: the edit still works.
      const [gate, overHour] = await Promise.all([aiSpendGate(token, { feature: 'brief-design-edit' }), userOverHourlyLimit(token)]);
      const free = freeModeGate(gate);
      if (gate && !free) return json(gate.status, { error: gate.error, reason: gate.reason });
      if (overHour && !free) return json(429, { error: "You've made a lot of changes this hour. Take a short break and try again soon.", reason: 'limit' });
      const result = await editDesign({ ...body, workspace, brief: brief.length >= 3 ? brief : '' }, { canAi: !free && gatewayConfigured() && !inFreeMode(), token, email: auth.user.email });
      return json(result.status, result.body);
    }
    // LAYOUT-AI lane (start): Edit with AI on an AI layout (frameup-layout-ai.js editPatchFor).
    if (body.mode === 'layout-edit') {
      const [gate, overHour] = await Promise.all([aiSpendGate(token, { feature: LAYOUT_AI.EDIT_FEATURE }), userOverHourlyLimit(token)]);
      const free = freeModeGate(gate);
      if (gate && !free) return json(gate.status, { error: gate.error, reason: gate.reason });
      if (overHour && !free) return json(429, { error: "You've made a lot of changes this hour. Take a short break and try again soon.", reason: 'limit' });
      const track = { feature: LAYOUT_AI.EDIT_FEATURE, email: auth.user.email, token };
      const result = await LAYOUT_AI.edit({
        instruction: String(body.instruction || ''), copyMode: String(body.copyMode || 'none'), scene: body.scene, data: body.data, brief: brief.length >= 3 ? brief : '', track,
        free: free || !gatewayConfigured() || inFreeMode(),
        deps: {
          aiCall: args => aiCall({ ...args, fallbackTier: BRIEF_WRITER_TIER }),
          findPhotos: (args, ctx) => deps.findPhotos({ ...args, track: { ...track, feature: 'brief-design-photo' } }, ctx),
        },
      });
      return json(result.status, result.body);
    }
    // LAYOUT-AI lane (end)
    if (brief.length < 3) return json(400, { error: 'Describe what you need in a few words.' });
    const mode = body.mode === 'rewrite' ? 'rewrite' : 'design';
    // LAYOUT-AI lane (start): new layouts; the page sends these only with ?layouts=on.
    const layoutMode = body.mode === 'layout' || body.mode === 'layout-critic' ? body.mode : '';
    const feature = layoutMode ? (layoutMode === 'layout' ? LAYOUT_AI.FEATURE : LAYOUT_AI.CRITIC_FEATURE)
      : mode === 'rewrite' ? `brief-design-rewrite-${CORE.REWRITES[body.how] ? body.how : 'other'}` : 'brief-design';
    // LAYOUT-AI lane (end)
    const [gate, overHour] = await Promise.all([aiSpendGate(token, { feature }), userOverHourlyLimit(token)]);
    // Free mode (a weekly budget is used up): designs come from the rules;
    // rewrites are AI-only, so they are skipped ({ mode: 'free', skipped: true }).
    const free = freeModeGate(gate);
    if (gate && !free) return json(gate.status, { error: gate.error, reason: gate.reason });
    // LAYOUT-AI lane (start): free mode designs the code's own layouts (no AI); the critic is skipped.
    if (layoutMode) {
      if (workspace !== 'instagram') return json(400, { error: 'New layouts are for Social Media posts.' });
      if (overHour && !free) return json(429, { error: "You've made a lot of designs this hour. Take a short break and try again soon.", reason: 'limit' });
      const track = { feature, email: auth.user.email, token };
      const layoutDeps = {
        aiCall: args => aiCall({ ...args, fallbackTier: BRIEF_WRITER_TIER }),
        subjectPhotos: (who, opts) => subjectPhotos(who, { ...opts, track: { ...track, feature: 'brief-design-photo' } }),
        readIntent: text => INTENT.readIntent(text, { now: new Date(clock.now()) }),
        resolveSubject: async intent => (intent.subject ? (await INTENT.resolveSubject(intent, { tags: deps.esTags, aiText: free ? null : deps.aiLight, brief, track: { feature: 'design-research', task: 'design-research-subject', email: auth.user.email, token }, timeoutMs: LIMITS.intentMs })).name || intent.subject : ''),
      };
      if (layoutMode === 'layout-critic') {
        if (free || !gatewayConfigured()) return json(200, { verdicts: [], source: 'heuristic', mode: free ? 'free' : 'off' });
        return json(200, await LAYOUT_AI.critic({ brief, layouts: Array.isArray(body.layouts) ? body.layouts : [], shape: cut(body.shape, 24), track, deps: layoutDeps }));
      }
      const research = body.research && typeof body.research === 'object' ? { items: (Array.isArray(body.research.items) ? body.research.items : []).slice(0, 10), sources: (Array.isArray(body.research.sources) ? body.research.sources : []).slice(0, 3), facts: (Array.isArray(body.research.facts) ? body.research.facts : []).slice(0, 12), quote: body.research.quote || null } : null;
      // { missing: true } holds the left side's slot when only the right side has a photo.
      const photos = (Array.isArray(body.photos) ? body.photos : []).filter(p => p && (/^(?:https:\/\/|\/api\/)/.test(String(p.url || '')) || p.missing === true)).slice(0, 6).map(p => (p.missing === true && !p.url ? { missing: true, person: cut(p.person, 60) } : { ...p, person: cut(p.person, 60), side: p.side === 0 || p.side === 1 ? p.side : undefined }));
      const rows = Array.isArray(body.rows) ? body.rows.slice(0, 10).map(r => ({ rank: cut(r?.rank, 4), name: cut(r?.name, 60), team: cut(r?.team, 60), value: cut(r?.value, 40), note: cut(r?.note, 60), photo: /^(?:https:\/\/|\/api\/|data:image\/)/.test(String(r?.photo || '')) ? String(r.photo).slice(0, 200000) : '' })) : null;
      // The brief's AI plan (from the design reply): its copy, not the regex read.
      const plan = body.plan && typeof body.plan === 'object' ? PLAN.normalisePlan({ copy: Array.isArray(body.plan.copy) ? body.plan.copy.slice(0, 80) : [], photos: Array.isArray(body.plan.photos) ? body.plan.photos.slice(0, 8) : [], sides: Array.isArray(body.plan.sides) ? body.plan.sides.slice(0, 10) : [], slides: [] }, brief) : null;
      // No plan from the page: the code's read of a two-sided brief, never one list.
      const input = plan?.copy.length ? PLAN.layoutInput(plan, 1) : (() => { const fv = PLAN.planFromVersus(CORE.readVersus(brief), brief); return fv ? PLAN.layoutInput(fv, 1) : null; })();
      // Two sides: each photo on the side of the person it shows, never the
      // subject's alternates on the other side.
      const sided = input?.versus ? sidePhotoSlots(photos, input, cut(body.subject, 80)) : photos;
      const result = await LAYOUT_AI.design({ brief, research, rows, photos: sided.length ? sided : null, subject: cut(body.subject, 80) || input?.subject || '', swipe: body.swipe === true, structures: Array.isArray(body.structures) ? body.structures.slice(0, 2).map(String) : null, track, deps: layoutDeps, free: free || !gatewayConfigured(), ...(input ? { ask: input.ask, versus: input.versus } : {}), ...(plan?.copy.length && !input?.versus ? { lines: PLAN.slideOwnLines(plan, 1) } : {}) });
      return json(200, { ...result, mode: free ? 'free' : (gatewayConfigured() ? 'ai' : 'code') });
    }
    // LAYOUT-AI lane (end)
    if (mode === 'rewrite') {
      if (free) return json(503, { error: 'Rewrites are paused while AI is in free mode.', reason: 'free' });
      if (overHour) return json(429, { error: "You've made a lot of changes this hour. Take a short break and try again soon.", reason: 'limit' });
      const result = await rewrite({ workspace, brief, option: body.option, how: String(body.how || ''), event, token, email: auth.user.email });
      return json(result.status, result.body);
    }
    if (overHour && !free) return json(429, { error: "You've made a lot of designs this hour. Take a short break and try again soon.", reason: 'limit' });
    try {
      const result = await design({ workspace, brief, ownPhoto: body.ownPhoto === true, event, token, email: auth.user.email, layouts: body.layouts !== false, post: Number(body.post) || 0 });
      return json(result.status, result.body);
    } catch (error) {
      // Anything unexpected: still a design, from the brief's own words.
      console.error('brief-design failed, rules fill:', String(error?.message || error).slice(0, 200));
      const options = CORE.localOptions(workspace, brief).map((option, rank) => ({ ...option, source: 'rules', id: `brief-${clock.now().toString(36)}-${rank}`, rank }));
      if (!options.length) return json(500, { error: 'The design service had a problem. Try again in a moment.' });
      return json(200, { options, shortlist: [], subject: '', photos: [], cutouts: [], tweets: [], article: null, notes: ['Filled without AI: something went wrong on our side, so this uses your own words.'], engine: 'rules', ms: 0, costUsd: 0 });
    }
  } catch (error) {
    console.error('brief-design failed:', String(error?.message || error).slice(0, 200));
    return json(500, { error: 'The design service had a problem. Try again in a moment.' });
  }
});

exports._test = { typedPass, verbatimGuard, coverageNote, evenRowImages, numberSlides, slideTweetsOf, MAX_SLIDES, deps, clock, LIMITS, STATS, rowsFromDaily, usageCutoffDay, sidePhotoSlots, clearTableHeaders, callAi, callResearch, callEdit, editDesign, EDITS, RESEARCH_ROUTE_TIER, slugOf, fetchArticle, gatherFacts, teamStats, verifiedPhotos, systemPrompt, userPrompt, checkOption, rulesOptions, lockShortlist, design, rewrite, cleanBrief, INTENT };
