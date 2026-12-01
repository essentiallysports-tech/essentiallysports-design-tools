'use strict';
// Reels performance learning (DIRECTOR lane, 2026-12-01): what US audiences
// actually watched, joined into the daily house-lessons job (_reel-lessons.js,
// which rides the /api/ai-budget-watch cron). $0: plain reads, no AI call.
//
// What joins, by reel id (Reels Studio's project id):
//   frameup_reel_feedback 'posted' events   the reel's edit at posting time
//       (clip share, format, transitions, camera moves, re-hook, hook kind),
//       sent by reel-maker.js when the "Posted it?" link is saved
//   frameup_post_links (source 'reels', task_id 'reel-<id>')   where it went
//   frameup_post_results (task_id 'reel-<id>', metrics jsonb)   numbers an
//       admin imported (Meta Ads CSV today: impressions, reach, views, clicks)
//   SOCIAL (stub)   organic views and completion per post. The datalake's
//       social_post_performance table is NOT reachable from this server (no
//       connection or env for it). When a copy lands in Supabase as
//       FRAMEUP_SOCIAL_PERF_TABLE (default frameup_social_post_performance,
//       columns url, views, avg_watch_sec, completion_rate; joined by the
//       posted link's url), it is read here with no code change. Until then
//       the read answers { installed: false } and only the rows above join.
// Every read is soft: a missing table (404 / PGRST205 / 42P01) or any failure
// gives nothing, and the lessons job runs exactly as before.

const SOCIAL_TABLE = () => String(process.env.FRAMEUP_SOCIAL_PERF_TABLE || 'frameup_social_post_performance').replace(/[^a-z0-9_]/gi, '').slice(0, 63);
const LIMITS = { links: 2000, results: 2000, social: 2000, best: 4 };
const METRICS = ['views', 'impressions', 'reach', 'plays', 'clicks', 'completion_rate', 'avg_watch_sec'];
const num = v => { const t = String(v == null ? '' : v).replace(/[,%\s]/g, ''); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
const reelIdOf = taskId => { const m = String(taskId || '').match(/^reel-([A-Za-z0-9_.:-]{1,64})$/); return m ? m[1] : ''; };

async function getRows(api, path, fetchImpl, ms = 5000) {
  try {
    const response = await fetchImpl(`${api.url}/${path}`, { headers: api.headers(), signal: AbortSignal.timeout(ms) });
    if (!response.ok) return { installed: ![404, 400].includes(response.status) ? null : false, rows: [] };
    const rows = await response.json();
    return { installed: true, rows: Array.isArray(rows) ? rows : [] };
  } catch { return { installed: null, rows: [] }; }
}
// The numbers a row gives (whichever of METRICS it has).
function metricsOf(obj) {
  const out = {};
  const m = obj && typeof obj === 'object' ? obj : {};
  METRICS.forEach(k => { const v = num(m[k]); if (v != null) out[k] = v; });
  if (out.views == null && num(m.video_plays) != null) out.views = num(m.video_plays);
  return out;
}
// One reel's headline number: views, else plays, else impressions.
const reachOf = m => (m.views != null ? m.views : m.plays != null ? m.plays : m.impressions != null ? m.impressions : null);

// rows: the feedback rows the lessons job already read (posted events carry the edit).
async function loadPerformance({ api, since, rows = [], fetchImpl = fetch } = {}) {
  const posted = new Map();
  (rows || []).forEach(r => { if (r && r.event === 'posted' && r.reel_id && !posted.has(r.reel_id)) posted.set(r.reel_id, { style: r.style || '', edit: r.after && typeof r.after === 'object' ? r.after : {} }); });
  const sinceQ = encodeURIComponent(since);
  const links = await getRows(api, `frameup_post_links?select=task_id,platform,url,posted_at&source=eq.reels&task_id=like.reel-*&posted_at=gte.${sinceQ}&order=posted_at.desc&limit=${LIMITS.links}`, fetchImpl);
  const results = await getRows(api, `frameup_post_results?select=task_id,metrics&task_id=like.reel-*&limit=${LIMITS.results}`, fetchImpl);
  const urls = new Map();
  const reels = new Map();
  const reel = id => { if (!reels.has(id)) reels.set(id, { id, platforms: new Set(), metrics: {}, edit: (posted.get(id) || {}).edit || null, style: (posted.get(id) || {}).style || '' }); return reels.get(id); };
  links.rows.forEach(l => { const id = reelIdOf(l.task_id); if (!id) return; reel(id).platforms.add(String(l.platform || '')); if (l.url) urls.set(String(l.url), id); });
  posted.forEach((_, id) => reel(id));
  results.rows.forEach(r => { const id = reelIdOf(r.task_id); if (!id) return; Object.assign(reel(id).metrics, metricsOf(r.metrics)); });
  const social = await readSocialPerformance({ api, urls: [...urls.keys()], fetchImpl });
  social.rows.forEach(s => { const id = urls.get(String(s.url || '')); if (id) Object.assign(reel(id).metrics, metricsOf(s)); });
  return { installed: { links: links.installed, results: results.installed, social: social.installed }, reels: [...reels.values()] };
}
// The stub (see the header): reads the social table only when it exists.
async function readSocialPerformance({ api, urls = [], fetchImpl = fetch } = {}) {
  if (!urls.length) return { installed: null, rows: [] };
  const table = SOCIAL_TABLE();
  if (!table) return { installed: false, rows: [] };
  const list = urls.slice(0, 200).map(u => `"${String(u).replace(/["\\]/g, '')}"`).join(',');
  const got = await getRows(api, `${table}?select=url,views,avg_watch_sec,completion_rate&url=in.(${encodeURIComponent(list)})&limit=${LIMITS.social}`, fetchImpl);
  return { installed: got.installed, rows: got.rows };
}
// The lessons model's view: posted reels, the ones with numbers ranked, and
// the edit of the best and the weakest (no names, no scripts, no urls).
function performanceSummary(perf) {
  if (!perf || !Array.isArray(perf.reels) || !perf.reels.length) return null;
  const withNums = perf.reels.filter(r => reachOf(r.metrics) != null).sort((a, b) => reachOf(b.metrics) - reachOf(a.metrics));
  const line = r => ({ reach: reachOf(r.metrics), ...(r.metrics.completion_rate != null ? { completion: r.metrics.completion_rate } : {}), ...(r.metrics.avg_watch_sec != null ? { avgWatchSec: r.metrics.avg_watch_sec } : {}), style: r.style || '', platforms: [...r.platforms].filter(Boolean), edit: r.edit || {} });
  const n = Math.min(LIMITS.best, Math.floor(withNums.length / 2));
  return {
    posted: perf.reels.length,
    withNumbers: withNums.length,
    best: withNums.slice(0, n).map(line),
    weakest: n ? withNums.slice(-n).map(line) : [],
    sources: perf.installed,
  };
}

module.exports = { loadPerformance, readSocialPerformance, performanceSummary, metricsOf, reelIdOf, SOCIAL_TABLE, METRICS, LIMITS };
