'use strict';
// GET /api/headshots-sync: builds the player headshot index (table frameup_headshots) from
// ESPN's public rosters, with official NHL / MLB headshots added as alternates.
//
// Runs from the daily ai-budget-watch cron (no cron of its own). Weekly per league: a league is
// synced again only when its last full pass is older than LEAGUES[l].days (7; college 30), so most
// days the cron costs one small state read. Incremental and time-bounded: teams are walked in
// order from a saved cursor; a run stops starting teams when its budget is used and the next
// run continues where it stopped. Polite: one request at a time, a pause between requests, a
// plain User-Agent, public unauthenticated GETs only (_headshots.js DATA_URL); five failures in a
// row stop the run (rate limit / outage) and keep the cursor.
//
// Never stores images: only names, teams and the CDN URLs. Writes with the service role.
// Until the migration is applied it answers { ok: false, reason: 'not_installed' } and makes no
// ESPN calls. Direct calls need CRON_SECRET (Bearer or x-cron-secret), like ai-budget-watch;
// ?league=nba limits it to one league, ?force=1 ignores the weekly guard, ?budget=<s> (max 50).
const crypto = require('node:crypto');
const H = require('./_headshots.js');

const STATE_TABLE = 'frameup_headshots_sync';
const DEFAULT_BUDGET_MS = 20000;
const MAX_BUDGET_MS = 50000;
const DELAY_MS = 300; // ~3 requests a second at most
const STOP_AFTER_ERRORS = 5;
const PURGE_DAYS = 180;
const MAX_TEAMS = 400;

const sleepDefault = ms => new Promise(resolve => setTimeout(resolve, ms));
const iso = ms => new Date(ms).toISOString();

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
  const bearer = (header(headers, 'authorization').match(/^Bearer\s+(.+)$/i) || [])[1]?.trim() || '';
  const given = bearer || header(headers, 'x-cron-secret').trim();
  if (!given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

async function loadTeams(key, get) {
  const lg = H.LEAGUES[key];
  if (lg.teams && lg.teams.startsWith('logos:')) return H.teamsFromLogos(lg.teams.slice(6)).slice(0, MAX_TEAMS);
  const data = await get(`https://site.api.espn.com/apis/site/v2/sports/${lg.path}/teams?limit=1000`);
  const teams = data?.sports?.[0]?.leagues?.[0]?.teams;
  if (!Array.isArray(teams)) throw new Error('ESPN teams shape changed');
  return teams.map(t => t.team).filter(t => t && /^\d+$/.test(String(t.id))).slice(0, MAX_TEAMS).map(t => ({
    id: String(t.id), name: t.displayName, abbr: t.abbreviation, colors: [t.color, t.alternateColor].filter(Boolean).map(c => `#${String(c).replace('#', '')}`),
  }));
}

// Official-source team keys for the alternates (one GET per league pass).
async function loadAlt(key, get) {
  if (!H.enabledSources().has(H.LEAGUES[key].alt)) return null; // ESPN only unless the owner turns a source on
  if (H.LEAGUES[key].alt === 'nhl') {
    const data = await get('https://api-web.nhle.com/v1/standings/now');
    return Object.fromEntries((data?.standings || []).map(s => [H.norm(s.teamName?.default), s.teamAbbrev?.default]).filter(([n, a]) => n && /^[A-Z]{3}$/.test(a || '')));
  }
  if (H.LEAGUES[key].alt === 'mlb') {
    const data = await get('https://statsapi.mlb.com/api/v1/teams?sportId=1');
    return Object.fromEntries((data?.teams || []).map(t => [H.norm(t.name), String(t.id)]).filter(([n, id]) => n && /^\d+$/.test(id)));
  }
  return null;
}
function altKey(alt, teamName) {
  if (!alt) return '';
  const n = H.norm(teamName);
  if (alt[n]) return alt[n];
  const last = n.split(' ').pop();
  const hit = Object.keys(alt).find(k => k.endsWith(` ${last}`) || k === last);
  return hit ? alt[hit] : '';
}

async function runSync(options = {}) {
  const ctx = options.ctx || {};
  const fetchImpl = ctx.fetchImpl || fetch;
  const nowFn = ctx.now || Date.now;
  const sleep = ctx.sleep || sleepDefault;
  const rest = ctx.restRequest || require('./_supabase-rest.js').request;
  const delayMs = options.delayMs == null ? DELAY_MS : options.delayMs;
  const budgetMs = Math.max(0, Math.min(MAX_BUDGET_MS, options.budgetMs == null ? DEFAULT_BUDGET_MS : options.budgetMs));
  const started = nowFn();
  const timeLeft = () => budgetMs - (nowFn() - started);
  if (!ctx.restRequest && !String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()) return { ok: false, reason: 'not-configured' };
  const db = (path, init = {}) => rest(path, { service: true, ...init });

  let stateRows;
  try {
    stateRows = await db(`${STATE_TABLE}?select=league,cursor,teams,alt,started_at,finished_at,rows,last_error`);
  } catch (error) {
    if (error && error.code === 'not_installed') return { ok: false, reason: 'not_installed' };
    return { ok: false, reason: 'state-unavailable', error: String(error?.message || error).slice(0, 200) };
  }
  const state = Object.fromEntries((stateRows || []).map(r => [r.league, r]));
  let requests = 0;
  let errorsInRow = 0;
  const get = async url => {
    if (requests > 0 && delayMs) await sleep(delayMs);
    requests += 1;
    try {
      const data = await H.getJson(url, { fetchImpl });
      errorsInRow = 0;
      return data;
    } catch (error) {
      errorsInRow += 1;
      throw error;
    }
  };
  const saveState = row => db(`${STATE_TABLE}?on_conflict=league`, { method: 'POST', body: [row], prefer: 'resolution=merge-duplicates,return=minimal' });
  const upsert = rows => (rows.length ? db(`${H.TABLE}?on_conflict=id`, { method: 'POST', body: rows, prefer: 'resolution=merge-duplicates,return=minimal' }) : null);

  const only = options.league && H.LEAGUES[options.league] ? [options.league] : Object.keys(H.LEAGUES);
  const report = [];
  for (const key of only) {
    const lg = H.LEAGUES[key];
    const st = state[key] || { league: key, cursor: 0 };
    const finished = Date.parse(st.finished_at || '') || 0;
    const inProgress = Number(st.cursor) > 0;
    const due = options.force || inProgress || !finished || nowFn() - finished >= lg.days * 86400000;
    if (!due) continue;
    if (timeLeft() < 3000 || errorsInRow >= STOP_AFTER_ERRORS) break;
    const entry = { league: key, rows: 0, teams: 0, alternates: 0, errors: 0, done: false };
    report.push(entry);
    try {
      if (lg.kind !== 'roster') {
        const data = await get(`https://site.api.espn.com/apis/site/v2/sports/${lg.path}/${lg.kind === 'rankings' ? 'rankings' : 'scoreboard'}`);
        const rows = lg.kind === 'rankings' ? H.rowsFromEspnRankings(key, data, nowFn()) : H.rowsFromEspnField(key, data, nowFn());
        await upsert(rows);
        entry.rows = rows.length;
        entry.done = true;
        await saveState({ league: key, cursor: 0, teams: null, alt: null, started_at: iso(started), finished_at: iso(nowFn()), rows: rows.length, last_error: null });
        continue;
      }
      let teams = inProgress && Array.isArray(st.teams) ? st.teams : null;
      let alt = inProgress ? st.alt || null : null;
      let cursor = inProgress ? Number(st.cursor) : 0;
      let total = inProgress ? Number(st.rows) || 0 : 0;
      if (!teams) {
        teams = await loadTeams(key, get);
        if (lg.alt) alt = await loadAlt(key, get).catch(() => null);
        cursor = 0;
        await saveState({ league: key, cursor: 0, teams, alt, started_at: iso(nowFn()), finished_at: st.finished_at || null, rows: 0, last_error: null });
      }
      let lastError = null;
      while (cursor < teams.length && timeLeft() > 3000 && errorsInRow < STOP_AFTER_ERRORS) {
        const team = teams[cursor];
        try {
          const data = await get(`https://site.api.espn.com/apis/site/v2/sports/${lg.path}/teams/${team.id}/roster`);
          const rows = H.rowsFromEspnRoster(key, data, team, nowFn());
          const code = altKey(alt, team.name);
          if (code && lg.alt === 'nhl') entry.alternates += H.mergeNhl(rows, await get(`https://api-web.nhle.com/v1/roster/${code}/current`).catch(() => null));
          if (code && lg.alt === 'mlb') entry.alternates += H.mergeMlb(rows, await get(`https://statsapi.mlb.com/api/v1/teams/${code}/roster?rosterType=40Man`).catch(() => null));
          await upsert(rows);
          entry.rows += rows.length;
          total += rows.length;
        } catch (error) {
          entry.errors += 1;
          lastError = String(error?.message || error).slice(0, 200);
          if (errorsInRow >= STOP_AFTER_ERRORS) break; // keep the cursor on this team: retried next run
        }
        cursor += 1;
        entry.teams += 1;
        await saveState({ league: key, cursor: cursor >= teams.length ? 0 : cursor, rows: total, last_error: lastError, ...(cursor >= teams.length ? { teams: null, alt: null, finished_at: iso(nowFn()) } : {}) });
      }
      if (cursor >= teams.length) {
        entry.done = true;
        // Players gone from every roster for half a year drop out of the index.
        await db(`${H.TABLE}?league=eq.${key}&last_seen=lt.${encodeURIComponent(iso(nowFn() - PURGE_DAYS * 86400000))}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => null);
      }
    } catch (error) {
      entry.errors += 1;
      entry.error = String(error?.message || error).slice(0, 200);
      await saveState({ league: key, last_error: entry.error }).catch(() => null);
    }
  }
  return { ok: true, requests, ms: nowFn() - started, stopped: errorsInRow >= STOP_AFTER_ERRORS ? 'errors' : (timeLeft() <= 3000 ? 'budget' : ''), leagues: report };
}

exports.handler = async function handler(event) {
  if (!['GET', 'POST'].includes(event.httpMethod)) return json(405, { ok: false, error: 'Method not allowed.' });
  if (!String(process.env.CRON_SECRET || '').trim()) return json(503, { ok: false, reason: 'not-configured', error: 'The headshot sync is not set up (CRON_SECRET is missing).' });
  if (!cronAuthorized(event.headers)) return json(401, { ok: false, error: 'Unauthorized.' });
  const q = event.queryStringParameters || {};
  const budget = Math.min(MAX_BUDGET_MS, Math.max(1000, (Number(q.budget) || DEFAULT_BUDGET_MS / 1000) * 1000));
  const result = await runSync({ league: q.league, force: q.force === '1', budgetMs: budget });
  return json(result.ok ? 200 : (result.reason === 'not_installed' ? 503 : 502), result);
};

exports._test = { runSync, cronAuthorized, loadTeams, altKey, STATE_TABLE };
exports.runSync = runSync;
