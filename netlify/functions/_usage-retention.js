'use strict';
// Daily purge of the usage logs (frameup_usage_events, frameup_ai_usage):
// rows older than 8 days are deleted and added to the daily rollups
// (supabase/migrations/20261201100000_frameup_usage_retention.sql).
// Rides the daily /api/ai-budget-watch cron, for projects without pg_cron.
//
// ON by default since 2026-12-01 (owner: keep 1 week of usage history; the
// Dashboard reads the rollups). FRAMEUP_USAGE_RETENTION=off pauses it. Soft-fail:
// never throws; a missing function (migration not run) reports not_installed.
const REST = require('./_supabase-rest.js');

// 5 batches of 20,000 rows a day per table: a backlog clears over a few
// nights instead of one long call that could time out and roll back.
const MAX_BATCHES = 5;
const FUNCTIONS = ['frameup_purge_usage_events', 'frameup_purge_ai_usage'];

function enabled(env = process.env) {
  const v = String(env.FRAMEUP_USAGE_RETENTION ?? '').trim().toLowerCase();
  return !['off', '0', 'false', 'no'].includes(v);
}

async function runRetention({ env = process.env, rpc = REST.rpc } = {}) {
  if (!enabled(env)) return { ok: true, skipped: 'off' };
  if (!REST.serviceRoleKey(env)) return { ok: false, reason: 'no_service_key' };
  const purged = {};
  let ok = true;
  for (const name of FUNCTIONS) {
    try {
      const n = await rpc(name, { p_max_batches: MAX_BATCHES }, { service: true });
      purged[name] = Number(n) || 0;
    } catch (error) {
      ok = false;
      const missing = error?.code === 'not_installed'; // _supabase-rest.js: PGRST202 / 42883
      purged[name] = missing ? 'not_installed' : `error: ${String(error?.message || error).slice(0, 120)}`;
    }
  }
  return { ok, purged };
}

module.exports = { runRetention, enabled, MAX_BATCHES };
