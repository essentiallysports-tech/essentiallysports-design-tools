'use strict';
// Supabase usage watch (USAGE-WATCH lane, 2026-11-30): collects this billing
// cycle's usage, stores a daily snapshot, sends Slack alerts. Used by
// netlify/functions/supabase-usage.js (the admin card and the daily cron).
//
// Where each figure comes from (Supabase's public Management API has no
// billing-usage or invoice endpoint, and Supabase sends no early warnings):
//   * Postgres, with the service role (SUPABASE_SERVICE_ROLE_KEY):
//     frameup_supabase_usage_stats() -> database size, Storage bytes and an
//     MAU estimate (accounts that signed in this cycle).
//   * Management API, only when SUPABASE_MGMT_TOKEN is set (a scoped
//     personal access token, Read only on "Logs" and "Disk config"):
//       GET /v1/projects/{ref}/config/disk/util   -> metrics.fs_used_bytes
//       GET /v1/projects/{ref}/analytics/endpoints/logs?sql=&iso_timestamp_start=&iso_timestamp_end=
//         ClickHouse SQL over the unified `logs` table, at most 24 h per
//         call. Storage GET downloads per object and CDN cache status, x
//         the object's size (frameup_storage_object_sizes) = estimated
//         egress (cache MISS etc.) and cached egress (cache HIT) for a day.
//     Without the token those are "not configured".
//   * Manual: an admin copies totals from Supabase -> Organization -> Usage.
// Snapshots live in frameup_supabase_usage (migration
// 20261130190000_frameup_supabase_usage.sql). Before it runs, figures are
// read live and kept in memory for 15 minutes.
// The token is only ever sent to api.supabase.com; it is never logged or
// returned.

const USAGE = require('../../frameup-supa-usage.js');
const { authConfig } = require('./_supabase-auth.js');
const rest = require('./_supabase-rest.js');

const MGMT_BASE = 'https://api.supabase.com/v1';
const TABLE = 'frameup_supabase_usage';
const DAY = 24 * 3600 * 1000;
const STALE_MS = 26 * 3600 * 1000;   // a view re-reads when the newest snapshot is older
const MEMORY_MS = 15 * 60 * 1000;    // live figures kept in memory (no table yet)
const REFRESH_GAP_MS = 10 * 60 * 1000; // "Read again now" at most every 10 minutes
const MAX_LOG_DAYS = 7;              // Pro keeps 7 days of logs

// Storage downloads in the edge logs. Field names follow the edge_logs
// schema (request.path, request.method, response.status_code,
// response.headers.cf_cache_status) as keys of the flat log_attributes map.
// Partial responses are counted too (`partial`): a 206 (range request: part
// of a video or audio file) sends only part of the file. Counted in the row,
// not grouped by status, so a file stays one row per cache status and a send
// day doesn't push the long tail of small files past the LIMIT. A day that
// still returns LIMIT rows is reported as truncated (setup.logsTruncated).
// TODO(egress-bytes): sum the bytes each response actually sent and return
// them as `bytes` (estimateEgressDay already uses a row's `bytes` when it is
// there). No field for the response length is confirmed for this table yet:
// check one Storage line in Logs Explorer (e.g. a content_length or
// content_range response header) before adding it here. Until then 206s
// and /render/image (resized) responses count at the full file size, an
// upper bound reported as fullSize.
const EDGE_LOGS_LIMIT = 5000;
const EDGE_LOGS_SQL = [
  "SELECT log_attributes['request.path'] AS path,",
  "  log_attributes['response.headers.cf_cache_status'] AS cache,",
  '  count() AS hits,',
  "  sum(CASE WHEN log_attributes['response.status_code'] = '206' THEN 1 ELSE 0 END) AS partial",
  'FROM logs',
  "WHERE source = 'edge_logs'",
  "  AND log_attributes['request.method'] = 'GET'",
  "  AND (log_attributes['request.path'] LIKE '/storage/v1/object/%' OR log_attributes['request.path'] LIKE '/storage/v1/render/image/%')",
  "  AND log_attributes['response.status_code'] IN ('200', '206')",
  'GROUP BY path, cache',
  'ORDER BY hits DESC',
  `LIMIT ${EDGE_LOGS_LIMIT}`,
].join('\n');

function config(env = process.env) {
  const token = String(env.SUPABASE_MGMT_TOKEN || '').trim();
  let ref = String(env.SUPABASE_PROJECT_REF || '').trim();
  if (!ref) {
    try { ref = new URL(authConfig().url).hostname.split('.')[0]; } catch { ref = ''; }
  }
  return {
    token,
    ref: /^[a-z]{20}$/.test(ref) ? ref : '',
    serviceKey: String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
    webhook: String(env.SLACK_AI_ALERTS_WEBHOOK_URL || '').trim(),
  };
}

const dayIso = ms => new Date(ms).toISOString().slice(0, 10);
const startOfDay = ms => Math.floor(ms / DAY) * DAY;
const safeError = error => String(error?.message || error || 'failed').replace(/sbp_[A-Za-z0-9_]+/g, '[token]').slice(0, 160);

// ── Management API ─────────────────────────────────────────────────────────
async function mgmtGet(path, cfg, fetchImpl = fetch, timeoutMs = 10000) {
  const response = await fetchImpl(`${MGMT_BASE}/projects/${cfg.ref}${path}`, {
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`Management API ${response.status}`), { status: response.status });
  return data;
}

async function readDiskUsed(cfg, fetchImpl) {
  const data = await mgmtGet('/config/disk/util', cfg, fetchImpl);
  const used = Number(data?.metrics?.fs_used_bytes);
  if (!Number.isFinite(used) || used < 0) throw new Error('Disk figures missing');
  return used;
}

async function readEdgeLogDay(cfg, dayStart, fetchImpl) {
  const params = new URLSearchParams({
    sql: EDGE_LOGS_SQL,
    iso_timestamp_start: new Date(dayStart).toISOString().replace('.000Z', 'Z'),
    iso_timestamp_end: new Date(dayStart + DAY - 60000).toISOString().replace('.000Z', 'Z'),
  });
  // A whole day of edge logs can take well over 10 s to scan.
  const data = await mgmtGet(`/analytics/endpoints/logs?${params}`, cfg, fetchImpl, 25000);
  if (data?.error) throw new Error(typeof data.error === 'string' ? data.error : (data.error.message || 'Logs query failed'));
  return Array.isArray(data?.result) ? data.result : [];
}

// /storage/v1/object/{public|sign|authenticated}/<bucket>/<name>
// /storage/v1/render/image/{public|sign|authenticated}/<bucket>/<name>
function parseStoragePath(path) {
  const clean = String(path || '').split('?')[0];
  const match = clean.match(/^\/storage\/v1\/(?:object|render\/image)\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
  if (!match) return null;
  try { return { bucket: decodeURIComponent(match[1]), name: decodeURIComponent(match[2]) }; } catch { return null; }
}
const isCacheHit = cache => /^hit$/i.test(String(cache || '').trim());
// Partial (206) requests of a log row: its `partial` count, or all of its hits
// when the row carries a 206 `status` instead (one status per row).
const partialOf = (row, hits) => {
  const partial = Number(row?.partial);
  if (row?.partial != null && row.partial !== '' && Number.isFinite(partial)) return Math.min(hits, Math.max(0, partial));
  return String(row?.status ?? '').trim() === '206' ? hits : 0;
};
const isRender = path => /^\/storage\/v1\/render\/image\//.test(String(path || ''));

// One day's estimate: { egress, cached_egress, requests, matched, fullSize,
// files, truncated } (truncated: the log query hit its LIMIT, so the smallest
// files of the day are missing and the estimate reads low). A log row's bytes are what its responses sent, when the query
// returns them (`bytes`, see the TODO on EDGE_LOGS_SQL); otherwise each
// request counts at the file's size. fullSize: the partial (206) and resized
// (/render/image) requests counted at the full size, an upper bound.
// files: per file { object: 'bucket/name', hit, miss, hitBytes, missBytes }.
async function estimateEgressDay(cfg, dayStart, fetchImpl) {
  const logRows = await readEdgeLogDay(cfg, dayStart, fetchImpl);
  const objects = new Map();
  let requests = 0;
  logRows.forEach(row => {
    const hits = Number(row?.hits) || 0;
    const obj = parseStoragePath(row?.path);
    requests += hits;
    if (!obj || !hits) return;
    const key = `${obj.bucket}/${obj.name}`;
    const entry = objects.get(key) || { ...obj, hit: 0, miss: 0, sized: { hit: 0, miss: 0 }, sent: { hit: 0, miss: 0 }, sentHits: 0, full: 0 };
    const side = isCacheHit(row.cache) ? 'hit' : 'miss';
    entry[side] += hits;
    const sent = Number(row?.bytes);
    if (row?.bytes != null && row.bytes !== '' && Number.isFinite(sent) && sent >= 0) {
      entry.sent[side] += sent;
      entry.sentHits += hits;
    } else {
      entry.sized[side] += hits;
      entry.full += isRender(String(row?.path || '').split('?')[0]) ? hits : partialOf(row, hits);
    }
    objects.set(key, entry);
  });
  const wanted = [...objects.values()].slice(0, 1000).map(({ bucket, name }) => ({ bucket, name }));
  const sizes = new Map();
  if (wanted.length) {
    const rows = await rest.rpc('frameup_storage_object_sizes', { p_objects: wanted }, { service: true }, fetchImpl);
    (Array.isArray(rows) ? rows : []).forEach(r => sizes.set(`${r.bucket_id}/${r.name}`, Number(r.size_bytes) || 0));
  }
  let egress = 0;
  let cached = 0;
  let matched = 0;
  const fullSize = { requests: 0, bytes: 0 };
  const files = [];
  objects.forEach((entry, key) => {
    const size = sizes.get(key) || 0;
    matched += size ? entry.hit + entry.miss : entry.sentHits;
    const hitBytes = entry.sent.hit + entry.sized.hit * size;
    const missBytes = entry.sent.miss + entry.sized.miss * size;
    if (size && entry.full) { fullSize.requests += entry.full; fullSize.bytes += entry.full * size; }
    if (!hitBytes && !missBytes) return;
    egress += missBytes;
    cached += hitBytes;
    files.push({ object: key, hit: entry.hit, miss: entry.miss, hitBytes, missBytes });
  });
  return { egress, cached_egress: cached, requests, matched, fullSize, files, truncated: logRows.length >= EDGE_LOGS_LIMIT };
}

// The files behind some days of estimates, biggest first, per metric:
// { cached_egress: [{ object, hits, bytes }], egress: [...], days }
// (USAGE.topFiles). days: how many days they cover, so the alert can say
// so when a run read more than one (a missed run, a cycle's first run).
function topOfDays(ests) {
  const merged = new Map();
  (ests || []).forEach(est => (est?.files || []).forEach(f => {
    const m = merged.get(f.object) || { object: f.object, hit: 0, miss: 0, hitBytes: 0, missBytes: 0 };
    m.hit += f.hit; m.miss += f.miss; m.hitBytes += f.hitBytes; m.missBytes += f.missBytes;
    merged.set(f.object, m);
  }));
  const all = [...merged.values()];
  return {
    cached_egress: USAGE.topFiles(all.map(f => ({ object: f.object, hits: f.hit, bytes: f.hitBytes }))),
    egress: USAGE.topFiles(all.map(f => ({ object: f.object, hits: f.miss, bytes: f.missBytes }))),
    days: (ests || []).length,
  };
}

// ── Snapshot table ─────────────────────────────────────────────────────────
// Rows of this cycle, oldest first; null when the table isn't there yet.
async function readStored(cycle, fetchImpl) {
  try {
    const rows = await rest.request(`${TABLE}?select=metric,value,source,taken_at,taken_on,covered_days&taken_at=gte.${encodeURIComponent(cycle.startIso)}&order=taken_at.asc&limit=2000`, { service: true }, fetchImpl);
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (error?.code === 'not_installed') return null;
    throw error;
  }
}

async function storeRows(rows, fetchImpl) {
  if (!rows.length) return;
  await rest.request(`${TABLE}?on_conflict=taken_on,metric,source`, {
    method: 'POST', service: true, body: rows, prefer: 'resolution=merge-duplicates,return=minimal',
  }, fetchImpl);
}

function makeRow(metric, value, source, now, cycle, extra = {}) {
  return {
    metric, value: Math.max(0, Math.round(Number(value) || 0)), source,
    taken_at: new Date(now).toISOString(), taken_on: dayIso(now), cycle_start: dayIso(cycle.start),
    quota: USAGE.BY_KEY[metric].quota, covered_days: extra.covered_days ?? null, entered_by: extra.entered_by || '',
  };
}

// ── Collect ────────────────────────────────────────────────────────────────
// stored: this cycle's rows (or null: no table). withLogs: read the edge logs.
async function collect({ cfg, now, cycle, stored, withLogs, fetchImpl }) {
  const rows = [];
  const setup = { mgmtToken: Boolean(cfg.token), projectRef: Boolean(cfg.ref), serviceKey: Boolean(cfg.serviceKey), table: stored !== null, stats: null, disk: null, logs: null };
  let diskOk = false;
  if (cfg.token && cfg.ref) {
    try { rows.push(makeRow('db_disk', await readDiskUsed(cfg, fetchImpl), 'api', now, cycle)); diskOk = true; setup.disk = true; } catch (error) { setup.disk = false; setup.diskError = safeError(error); }
  }
  if (cfg.serviceKey) {
    try {
      const result = await rest.rpc('frameup_supabase_usage_stats', { p_since: cycle.startIso }, { service: true }, fetchImpl);
      const row = Array.isArray(result) ? result[0] : result;
      if (row) {
        rows.push(makeRow('storage', row.storage_bytes, 'db', now, cycle));
        rows.push(makeRow('mau', row.mau_estimate, 'db', now, cycle));
        if (!diskOk) rows.push(makeRow('db_disk', row.db_size_bytes, 'db', now, cycle));
      }
      setup.stats = true;
    } catch (error) {
      setup.stats = false;
      if (error?.code !== 'not_installed') setup.statsError = safeError(error);
    }
  }
  let top = null;
  if (withLogs && cfg.token && cfg.ref && cfg.serviceKey) {
    try {
      const est = await collectEgress({ cfg, now, cycle, stored, fetchImpl });
      rows.push(...est.rows);
      setup.logs = true;
      setup.logsDays = est.days;
      if (est.days) setup.logsFullSize = est.fullSize;
      if (est.truncated) setup.logsTruncated = est.truncated;
      top = est.top;
    } catch (error) {
      setup.logs = false;
      setup.logsError = safeError(error);
    }
  }
  return { rows, setup, top };
}

// Adds whole UTC days of edge logs not read yet (yesterday back to the cycle
// start, at most 7) onto the cycle's running estimate.
async function collectEgress({ cfg, now, cycle, stored, fetchImpl }) {
  const prior = (stored || []).filter(r => r.source === 'logs' && r.metric === 'egress' && Number(r.covered_days) > 0)
    .sort((a, b) => Date.parse(a.taken_at) - Date.parse(b.taken_at)).pop();
  const priorCached = prior && (stored || []).find(r => r.source === 'logs' && r.metric === 'cached_egress' && r.taken_on === prior.taken_on);
  const today = startOfDay(now);
  const lastComplete = today - DAY;
  // The prior snapshot taken on day D covered logs up to D - 1.
  let from = prior ? Date.parse(`${prior.taken_on}T00:00:00Z`) : Math.max(startOfDay(cycle.start), today - MAX_LOG_DAYS * DAY);
  if (stored === null) from = lastComplete; // nothing to add onto: one day only
  from = Math.max(from, startOfDay(cycle.start), today - MAX_LOG_DAYS * DAY);
  let egress = prior ? Number(prior.value) || 0 : 0;
  let cached = priorCached ? Number(priorCached.value) || 0 : 0;
  let covered = prior ? Number(prior.covered_days) : 0;
  let days = 0;
  // Days are read in parallel (each logs scan can take 10-25 s; the function
  // has 60 s). A day that fails stops the run, so a day is never skipped.
  const dayList = [];
  for (let day = from; day <= lastComplete; day += DAY) dayList.push(day);
  const ests = await Promise.all(dayList.map(day => estimateEgressDay(cfg, day, fetchImpl)));
  const fullSize = { requests: 0, bytes: 0 };
  let truncated = 0;
  for (const est of ests) {
    egress += est.egress;
    cached += est.cached_egress;
    fullSize.requests += est.fullSize?.requests || 0;
    fullSize.bytes += est.fullSize?.bytes || 0;
    if (est.truncated) truncated += 1;
    covered += 1;
    days += 1;
  }
  if (!days) return { rows: [], days: 0, top: null, fullSize, truncated };
  // The files behind the days just read. Kept for this run only (the alert
  // and this response): the snapshot table has no column for them.
  return {
    days,
    top: topOfDays(ests),
    fullSize,
    truncated,
    rows: [
      makeRow('egress', egress, 'logs', now, cycle, { covered_days: covered }),
      makeRow('cached_egress', cached, 'logs', now, cycle, { covered_days: covered }),
    ],
  };
}

// ── Alerts (Slack, the existing AI-alerts hook) ────────────────────────────
// Each fires once: 70% and 90% projected once per metric and cycle, a
// spike once per metric and day (claimed in frameup_ai_alerts).
function alertCandidates(summary, cycle, now) {
  const out = [];
  summary.metrics.filter(m => m.hasData).forEach(m => {
    const level = m.projectedShare >= USAGE.RED ? 90 : m.projectedShare >= USAGE.AMBER ? 70 : 0;
    if (!level) return;
    const cost = m.overageUsd > 0 ? `, about $${m.overageUsd.toFixed(2)} over` : '';
    out.push({ key: `supabase:${dayIso(cycle.start)}:${m.key}:${level}`, level, text: `${m.label}: projected ${USAGE.fmtValue(m.unit, m.projected)} by ${dayIso(cycle.end)} (${Math.round(m.projectedShare * 100)}% of ${USAGE.fmtValue(m.unit, m.quota)})${cost}` });
  });
  (summary.spikes || []).forEach(sp => {
    // One a day per metric while it lasts (a day at quota pace repeats daily).
    out.push({ key: `supabase-spike:${dayIso(now)}:${sp.key}`, level: 'spike', text: USAGE.spikeText(sp, USAGE.TOP_FILES) });
  });
  return out;
}

async function sendAlerts({ summary, cycle, now, cfg, fetchImpl = fetch }) {
  const candidates = alertCandidates(summary, cycle, now);
  if (!candidates.length) return { sent: [], skipped: null };
  if (!cfg.webhook) return { sent: [], skipped: 'no-slack-hook' };
  if (!cfg.serviceKey) return { sent: [], skipped: 'no-service-key' };
  const fresh = [];
  for (const item of candidates) {
    try {
      const claimed = await rest.rpc('frameup_ai_alert_claim', { p_key: item.key }, { service: true }, fetchImpl);
      if (claimed === true || (Array.isArray(claimed) && claimed[0] === true)) fresh.push(item);
    } catch (error) {
      return { sent: [], skipped: 'claim-failed' };
    }
  }
  if (!fresh.length) return { sent: [], skipped: null };
  const icon = fresh.some(i => i.level === 90) ? ':rotating_light:' : ':warning:';
  const text = `${icon} FrameUp Supabase usage (cycle ${dayIso(cycle.start)} to ${dayIso(cycle.end)}):\n${fresh.map(i => `• ${i.text}`).join('\n')}\nDashboard → Supabase usage this cycle.`;
  const response = await fetchImpl(cfg.webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(4000) });
  if (!response.ok) return { sent: [], skipped: 'slack-failed' };
  return { sent: fresh.map(i => i.key), skipped: null };
}

// ── Entry points ───────────────────────────────────────────────────────────
const memory = { at: 0, rows: [], setup: null, refreshedAt: 0 };

// mode: 'view' (dashboard GET), 'refresh' (admin asked), 'cron' (daily job).
async function getUsage({ env = process.env, now = Date.now(), mode = 'view', fetchImpl = fetch } = {}) {
  const cfg = config(env);
  const cycle = USAGE.cycleFor(now);
  let stored = null;
  let readError = '';
  if (cfg.serviceKey) {
    try { stored = await readStored(cycle, fetchImpl); } catch (error) { readError = safeError(error); stored = null; }
  }
  const tableKnown = cfg.serviceKey && !readError;
  const newestAuto = (stored || []).filter(r => r.source !== 'manual').reduce((max, r) => Math.max(max, Date.parse(r.taken_at) || 0), 0);
  let setup = memory.setup;
  let rows = stored || [];
  let collected = false;
  let top = null;

  const throttled = mode === 'refresh' && now - memory.refreshedAt < REFRESH_GAP_MS;
  const needs = mode === 'cron'
    || (mode === 'refresh' && !throttled)
    || (stored !== null && now - newestAuto > STALE_MS)
    || (stored === null && now - memory.at > MEMORY_MS);
  if (needs) {
    const result = await collect({ cfg, now, cycle, stored: tableKnown ? stored : null, withLogs: true, fetchImpl });
    setup = result.setup;
    top = result.top;
    collected = true;
    if (mode === 'refresh') memory.refreshedAt = now;
    if (stored !== null) {
      try { await storeRows(result.rows, fetchImpl); } catch (error) { setup.storeError = safeError(error); }
      rows = stored.concat(result.rows);
    } else {
      Object.assign(memory, { at: now, rows: result.rows });
      rows = result.rows;
    }
    memory.setup = setup;
  } else if (stored === null) {
    rows = memory.rows;
  }
  setup = { ...(setup || { mgmtToken: Boolean(cfg.token), serviceKey: Boolean(cfg.serviceKey), projectRef: Boolean(cfg.ref) }), table: stored !== null ? true : (tableKnown ? false : null) };
  if (readError) setup.readError = readError;
  const summary = USAGE.summarize(rows, { now, cycle, top });
  const checkedAt = rows.reduce((max, r) => Math.max(max, Date.parse(r.taken_at) || 0), 0);
  return { cfg, cycle, summary, setup, collected, throttled, checkedAt: checkedAt ? new Date(checkedAt).toISOString() : null };
}

// Manual figures from Supabase -> Usage (base units). Needs the table.
async function recordManual({ values, email, env = process.env, now = Date.now(), fetchImpl = fetch }) {
  const cfg = config(env);
  if (!cfg.serviceKey) return { ok: false, status: 503, error: 'The server can’t save figures yet (SUPABASE_SERVICE_ROLE_KEY is missing).' };
  const cycle = USAGE.cycleFor(now);
  const rows = Object.entries(values || {})
    .filter(([key, value]) => USAGE.BY_KEY[key] && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) < 1e15)
    .map(([key, value]) => makeRow(key, value, 'manual', now, cycle, { entered_by: String(email || '').slice(0, 200) }));
  if (!rows.length) return { ok: false, status: 400, error: 'Type at least one figure.' };
  try {
    await storeRows(rows, fetchImpl);
  } catch (error) {
    if (error?.code === 'not_installed') return { ok: false, status: 503, error: 'Figures can be saved once the Supabase usage migration runs.' };
    throw error;
  }
  return { ok: true, saved: rows.map(r => r.metric) };
}

module.exports = {
  config, getUsage, recordManual, sendAlerts, alertCandidates, collect, estimateEgressDay, topOfDays,
  parseStoragePath, isCacheHit, EDGE_LOGS_SQL, MGMT_BASE,
  _reset() { Object.assign(memory, { at: 0, rows: [], setup: null, refreshedAt: 0 }); },
};
