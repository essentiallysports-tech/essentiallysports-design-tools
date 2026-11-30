'use strict';
// /api/supabase-usage: "Supabase usage this cycle" (USAGE-WATCH lane).
//
//   GET  (admin)                      -> { ok, configured, setup, summary, checkedAt }
//        Reads the stored daily snapshots (frameup_supabase_usage); the
//        Management API is only called when the newest one is over 26 h old.
//   POST (admin) { action: 'refresh' } -> reads everything again (at most
//        every 10 minutes per server).
//   POST (admin) { action: 'record', values: { egress: <bytes>, ... } }
//        -> saves figures an admin copied from Supabase -> Usage.
//   GET  with "Authorization: Bearer <CRON_SECRET>" (Vercel cron, daily):
//        takes the snapshot, then Slack alerts (70% / 90% projected, sudden
//        jumps) through the existing SLACK_AI_ALERTS_WEBHOOK_URL.
//
// configured: false means SUPABASE_MGMT_TOKEN isn't set; the card then says
// exactly what to add. Logic: netlify/functions/_supabase-usage.js.
const crypto = require('node:crypto');
const { verifyEsUser, bearerToken, authConfig } = require('./_supabase-auth.js');
const watch = require('./_supabase-usage.js');

function json(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}

function header(headers, name) {
  const key = Object.keys(headers || {}).find(k => k.toLowerCase() === name);
  const value = key ? headers[key] : '';
  return Array.isArray(value) ? String(value[0] || '') : String(value || '');
}

function cronAuthorized(headers, secret = process.env.CRON_SECRET) {
  const expected = String(secret || '').trim();
  if (!expected) return false;
  const given = ((header(headers, 'authorization').match(/^Bearer\s+(.+)$/i) || [])[1] || '').trim();
  if (!given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

async function isAdmin(token) {
  const config = authConfig();
  try {
    const response = await fetch(`${config.url}/rest/v1/rpc/is_es_designer_admin`, {
      method: 'POST',
      headers: { apikey: config.publishableKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
    });
    if (!response.ok) return false;
    return (await response.json().catch(() => false)) === true;
  } catch (error) {
    return false;
  }
}

function publicView(result) {
  return {
    ok: true,
    configured: Boolean(result.cfg.token),
    setup: result.setup,
    summary: result.summary,
    checkedAt: result.checkedAt,
    throttled: Boolean(result.throttled),
  };
}

exports.handler = async function handler(event = {}) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' }, body: '' };
  if (!['GET', 'POST'].includes(event.httpMethod)) return json(405, { ok: false, error: 'Method not allowed.' });

  // The daily cron.
  if (cronAuthorized(event.headers)) {
    try {
      const result = await watch.getUsage({ mode: 'cron' });
      const alerts = await watch.sendAlerts({ summary: result.summary, cycle: result.cycle, now: Date.now(), cfg: result.cfg });
      console.log(JSON.stringify({ event: 'supabase-usage-cron', tracked: result.summary.trackedCount, worst: result.summary.worst, alerts: alerts.sent.length, skipped: alerts.skipped, setup: result.setup }));
      return json(200, { ok: true, configured: Boolean(result.cfg.token), worst: result.summary.worst, alertsSent: alerts.sent.length, alertsSkipped: alerts.skipped });
    } catch (error) {
      console.warn(JSON.stringify({ event: 'supabase-usage-cron', error: String(error?.message || error).slice(0, 200) }));
      return json(502, { ok: false, error: 'The usage snapshot failed.' });
    }
  }

  const auth = await verifyEsUser(event);
  if (!auth.ok) return json(auth.statusCode, { ok: false, error: auth.error });
  if (!(await isAdmin(bearerToken(event.headers)))) return json(403, { ok: false, error: 'Admins only.' });

  try {
    if (event.httpMethod === 'GET') return json(200, publicView(await watch.getUsage({ mode: 'view' })));
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { ok: false, error: 'Invalid request.' }); }
    if (body?.action === 'refresh') return json(200, publicView(await watch.getUsage({ mode: 'refresh' })));
    if (body?.action === 'record') {
      const saved = await watch.recordManual({ values: body.values, email: auth.user.email });
      if (!saved.ok) return json(saved.status || 400, { ok: false, error: saved.error });
      return json(200, publicView(await watch.getUsage({ mode: 'view' })));
    }
    return json(400, { ok: false, error: 'Unknown action.' });
  } catch (error) {
    console.warn(JSON.stringify({ event: 'supabase-usage', error: String(error?.message || error).slice(0, 200) }));
    return json(502, { ok: false, error: 'Supabase usage couldn’t load right now.' });
  }
};

exports._test = { cronAuthorized, isAdmin };
