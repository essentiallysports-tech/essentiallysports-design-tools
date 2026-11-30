'use strict';

// Short-lived, per-server-instance memo for Supabase reads that run on every
// API call (scale, 2026-11-30): the verified user behind a token
// (_supabase-auth.js) and the AI guard counters (_ai-gateway.js: hourly call
// count, weekly spend). At 400 people each AI request paid 3-4 extra
// Supabase round trips before doing any work.
//
// Rules:
// - Keys are a SHA-256 of the access token, never the token itself.
// - Only good answers are kept; failures and "unknown" are never cached.
// - Entries live a few seconds (TTL per use), capped at MAX_ENTRIES.
// - On by default only in a deployed function (Vercel / Netlify / Lambda).
//   Locally and in tests it is off unless SUPABASE_INSTANCE_CACHE_MS is set,
//   so tests that change a mocked answer between calls keep working.
//   SUPABASE_INSTANCE_CACHE_MS=0 switches it off everywhere.

const crypto = require('node:crypto');

const MAX_ENTRIES = 5000;
const store = new Map(); // key -> { at, ttl, value }

function deployed() {
  return Boolean(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

// The TTL to use for a cache whose default is `defaultMs`: 0 = off.
function cacheMs(defaultMs) {
  const raw = process.env.SUPABASE_INSTANCE_CACHE_MS;
  if (raw != null && String(raw).trim() !== '') {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(defaultMs, n);
  }
  return deployed() ? defaultMs : 0;
}

function tokenKey(scope, token) {
  return `${scope}:${crypto.createHash('sha256').update(String(token || '')).digest('base64url')}`;
}

function get(key, now = Date.now()) {
  const hit = store.get(key);
  if (!hit) return undefined;
  if (now - hit.at >= hit.ttl) { store.delete(key); return undefined; }
  return hit.value;
}

function set(key, value, ttl, now = Date.now()) {
  if (!(ttl > 0)) return;
  if (store.size >= MAX_ENTRIES) {
    for (const [k, v] of store) if (now - v.at >= v.ttl) store.delete(k);
    while (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value);
  }
  store.set(key, { at: now, ttl, value });
}

function clear() { store.clear(); }

// Seconds-since-epoch `exp` claim of a JWT, or 0 (not verified: only used to
// keep a cached answer from outliving the token).
function tokenExpiryMs(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split('.')[1] || '', 'base64url').toString('utf8'));
    return Number(payload?.exp) > 0 ? Number(payload.exp) * 1000 : 0;
  } catch {
    return 0;
  }
}

module.exports = { cacheMs, tokenKey, get, set, clear, tokenExpiryMs, size: () => store.size, MAX_ENTRIES };
