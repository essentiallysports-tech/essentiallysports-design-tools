'use strict';

// Shared cache for paid AI answers, across serverless instances (2026-11-30).
// Table: public.frameup_ai_cache (supabase/migrations/20261130180000_...),
// service role only. Each instance keeps its own in-memory Map in front
// (the call sites' existing caches); this is asked only on a Map miss, so the
// same vision / judge call is not paid for again on another instance.
//
//   get(feature, keyParts)                    -> value | undefined
//   getMany(feature, [keyParts, ...])         -> [value | undefined, ...]
//   set(feature, keyParts, value, ttlDays)    -> Promise<boolean> (never throws)
//   setMany(feature, [{ keyParts, value }], ttlDays)
//   purge()                                   -> rows deleted | null (daily job)
//
// keyParts: [model, promptVersion, ...inputs] (strings / numbers / arrays).
// The row key is sha256 hex of JSON [feature, ...keyParts]: no raw prompt,
// email or token is ever stored in the key. Put the model and a prompt
// version in keyParts so a model or prompt change starts a fresh cache.
//
// Fail-open: missing env, a network / database error or a reply slower than
// TIMEOUT_MS is a miss (get) or a skipped write (set); the AI call goes on as
// before. After an error the cache rests for ERROR_PAUSE_MS so a broken
// table never adds 400 ms to every call. Values over MAX_VALUE_BYTES (60 KB;
// the table allows 64 KB) are not stored. TTL is clamped to 1 minute..89 days
// (the table allows 90).
//
// On only in a deployed function (Vercel / Netlify / Lambda) with
// SUPABASE_SERVICE_ROLE_KEY set; FRAMEUP_AI_SHARED_CACHE=0 switches it off,
// =1 switches it on locally (tests inject fetch with _test.setFetch).

const crypto = require('node:crypto');
const { authConfig } = require('./_supabase-auth.js');
const { serviceRoleKey } = require('./_supabase-rest.js');

const TABLE = 'frameup_ai_cache';
const TIMEOUT_MS = 400;
const ERROR_PAUSE_MS = 60 * 1000;
const MAX_VALUE_BYTES = 60 * 1024;
const MAX_TTL_DAYS = 89;
const MIN_TTL_DAYS = 1 / (24 * 60);
const MAX_BATCH = 40;

let fetchImpl = (...args) => fetch(...args);
let now = () => Date.now();
let pausedUntil = 0;
const stats = { hits: 0, misses: 0, writes: 0, skipped: 0, errors: 0 };

function deployed(env = process.env) {
  return Boolean(env.VERCEL || env.NETLIFY || env.AWS_LAMBDA_FUNCTION_NAME);
}

function enabled(env = process.env) {
  const flag = String(env.FRAMEUP_AI_SHARED_CACHE ?? '').trim().toLowerCase();
  if (/^(0|off|false|no)$/.test(flag)) return false;
  if (!serviceRoleKey(env)) return false;
  return /^(1|on|true|yes)$/.test(flag) || deployed(env);
}

function cacheKey(feature, keyParts = []) {
  const parts = Array.isArray(keyParts) ? keyParts : [keyParts];
  return crypto.createHash('sha256').update(JSON.stringify([String(feature || ''), ...parts])).digest('hex');
}

function cleanFeature(feature) {
  return String(feature || 'ai').replace(/[^\w.-]+/g, '-').slice(0, 60) || 'ai';
}

// One PostgREST call as the service role, bounded by TIMEOUT_MS.
async function call(path, { method = 'GET', body, prefer = '' } = {}) {
  const key = serviceRoleKey();
  const { url } = authConfig();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { controller?.abort(); } catch { /* ignore */ }
      reject(Object.assign(new Error('shared cache timeout'), { code: 'timeout' }));
    }, TIMEOUT_MS);
  });
  try {
    const run = (async () => {
      const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' };
      if (prefer) headers.Prefer = prefer;
      const response = await fetchImpl(`${url}/rest/v1/${path}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller?.signal,
      });
      const text = await response.text().catch(() => '');
      if (!response.ok) throw Object.assign(new Error(`shared cache ${response.status}`), { status: response.status });
      return text ? JSON.parse(text) : null;
    })();
    run.catch(() => {}); // a late failure after the timeout is not unhandled
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function failed(error) {
  stats.errors += 1;
  pausedUntil = now() + ERROR_PAUSE_MS;
  if (process.env.FRAMEUP_AI_SHARED_CACHE_DEBUG) console.warn(JSON.stringify({ event: 'ai-shared-cache', error: String(error?.message || error).slice(0, 120) }));
}

function ready() {
  return enabled() && now() >= pausedUntil;
}

// Best-effort hit counter: compare-and-set on the old count, fire-and-forget.
function bumpHits(rows) {
  rows.forEach(row => {
    const hits = Number(row.hits) || 0;
    call(`${TABLE}?key=eq.${row.key}&hits=eq.${hits}`, { method: 'PATCH', body: { hits: hits + 1 }, prefer: 'return=minimal' }).catch(() => {});
  });
}

async function getMany(feature, list = []) {
  const keys = (Array.isArray(list) ? list : []).map(parts => cacheKey(feature, parts));
  const out = keys.map(() => undefined);
  if (!keys.length || !ready()) return out;
  try {
    const found = new Map();
    for (let i = 0; i < keys.length; i += MAX_BATCH) {
      const chunk = [...new Set(keys.slice(i, i + MAX_BATCH))];
      const nowIso = new Date(now()).toISOString();
      const rows = await call(`${TABLE}?select=key,value,hits&key=in.(${chunk.join(',')})&expires_at=gt.${encodeURIComponent(nowIso)}`);
      (Array.isArray(rows) ? rows : []).forEach(row => { if (row && row.key && row.value !== undefined && row.value !== null) found.set(row.key, row); });
    }
    keys.forEach((key, i) => {
      const row = found.get(key);
      if (row) { out[i] = row.value; stats.hits += 1; } else stats.misses += 1;
    });
    if (found.size) bumpHits([...found.values()]);
  } catch (error) {
    failed(error);
  }
  return out;
}

async function get(feature, keyParts) {
  const [value] = await getMany(feature, [keyParts]);
  return value;
}

function ttlMs(ttlDays) {
  const days = Number(ttlDays);
  const clamped = Math.max(MIN_TTL_DAYS, Math.min(MAX_TTL_DAYS, Number.isFinite(days) && days > 0 ? days : 1));
  return clamped * 24 * 3600e3;
}

function sizeOk(value) {
  try {
    const text = JSON.stringify(value);
    return typeof text === 'string' && Buffer.byteLength(text, 'utf8') <= MAX_VALUE_BYTES;
  } catch {
    return false;
  }
}

async function setMany(feature, entries = [], ttlDays = 1) {
  if (!ready()) return false;
  const at = now();
  const createdAt = new Date(at).toISOString();
  const expiresAt = new Date(at + ttlMs(ttlDays)).toISOString();
  const rows = [];
  const seen = new Set();
  (Array.isArray(entries) ? entries : []).forEach(entry => {
    if (!entry || entry.value === undefined || entry.value === null) return;
    if (!sizeOk(entry.value)) { stats.skipped += 1; return; }
    const key = cacheKey(feature, entry.keyParts);
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ key, feature: cleanFeature(feature), value: entry.value, created_at: createdAt, expires_at: expiresAt });
  });
  if (!rows.length) return false;
  try {
    for (let i = 0; i < rows.length; i += MAX_BATCH) {
      await call(`${TABLE}?on_conflict=key`, { method: 'POST', body: rows.slice(i, i + MAX_BATCH), prefer: 'resolution=merge-duplicates,return=minimal' });
    }
    stats.writes += rows.length;
    return true;
  } catch (error) {
    failed(error);
    return false;
  }
}

function set(feature, keyParts, value, ttlDays = 1) {
  return setMany(feature, [{ keyParts, value }], ttlDays);
}

// Deletes expired rows (from the daily cron). Not paused by earlier errors.
async function purge() {
  if (!enabled()) return null;
  try {
    const n = await call('rpc/frameup_ai_cache_purge', { method: 'POST', body: {} });
    return Number(n) || 0;
  } catch (error) {
    return null;
  }
}

// The first model a routed text call would try (the key's model part).
function routedModel({ feature, task, tier = 'main' } = {}) {
  try {
    const gateway = require('./_ai-gateway.js');
    const legacyModel = gateway.modelFor(tier, 'main');
    return gateway.modelChain({ feature, task, legacyModel }).chain[0]?.model || legacyModel || '';
  } catch {
    return '';
  }
}

// A short hash of prompt text, for the keyParts' prompt version.
function promptVersion(...texts) {
  return crypto.createHash('sha256').update(texts.map(t => String(t ?? '')).join('\n\u0000')).digest('hex').slice(0, 16);
}

module.exports = {
  get, getMany, set, setMany, purge, cacheKey, enabled, routedModel, promptVersion,
  TABLE, TIMEOUT_MS, MAX_VALUE_BYTES, MAX_TTL_DAYS,
  TTL_DAYS: { vision: 30, judge: 14, research: 1 },
  _test: {
    setFetch(fn) { fetchImpl = fn || ((...args) => fetch(...args)); },
    setNow(fn) { now = fn || (() => Date.now()); },
    reset() { pausedUntil = 0; Object.keys(stats).forEach(k => { stats[k] = 0; }); },
    stats,
    ttlMs,
    sizeOk,
  },
};
