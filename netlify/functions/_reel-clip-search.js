'use strict';
// Reels: AI-led clip search (owner 2026-12-01, "yes add ai-led search").
//
//   planSearches(groups, ctx) -> { plans: { [groupId]: { queries, accounts } }, cost, model, skipped? }
//     ONE call per reel (feature reels-clip-search, tier reason = Opus 5.5)
//     turns every clip subject (name, team, opponent, moment, date, what the
//     beat wants) into 1-2 precise search queries (the full name in quotes,
//     the opponent, the date or week, the play type) and the official accounts
//     to search (the team, the league, the network). Code then keeps only:
//       - queries that name the subject (a person's full name, else its team,
//         nickname or its own name);
//       - accounts that _clip-trust.js trusts (an invented or fan account is dropped).
//     The queries become the first rungs of the retry ladder, so they reach
//     the library match, the X / ESPN / site search and Grok.
//
//   prescreen(pairs, subjects, ctx) -> { drop: Set(pairIndex), why: { [i]: text }, cost, model, kept, skipped? }
//     ONE cheap call per reel (feature reels-clip-prescreen, tier fast =
//     Sonnet 5.5) reads each candidate's caption, account, teams and
//     thumbnail and flags the clear misses (another player with the same first
//     name, another game) before the Opus judge pays for them. Code keeps the
//     last word: a candidate whose caption or tags name the subject in full,
//     its team or the opponent is NEVER dropped (a team or game match is
//     enough to go on to the judge; a clip is never dropped only because the
//     player is not named).
//
// AI off, free mode, no Gateway: both return { skipped } and nothing changes
// (today's rules-only path). Caps: LIMITS (tokens, candidates, thumbnails),
// so the pair costs about $0.05-0.15 a reel. Both log under their feature.
const C = require('../../reel-clips.js');

const SEARCH_FEATURE = 'reels-clip-search';
const PRESCREEN_FEATURE = 'reels-clip-prescreen';
const LIMITS = {
  subjects: 8,
  queriesPerSubject: 2,
  accountsPerSubject: 6,
  // 2026-12-01: the live cause of aiPlan 'error' was "The AI reply was cut off" (8 subjects
  // did not fit 1,000-1,600 tokens); reproduced with the real Gateway. Room for 8 subjects.
  searchMaxTokens: 2000, // the router needs the model's expected time to fit its slice: Sonnet ~6.8 s at 1000 tokens
  searchTimeoutMs: 24000, // inside the 26 s wait (3.2 s locally, over 12 s live on 2026-12-01)
  prescreenPairs: 48,
  prescreenThumbs: 12, // 24 image fetches slowed the call past its wait (2026-12-01)
  prescreenMaxTokens: 900, // a short drop list; Sonnet ~6.3 s fits the 13 s call
  prescreenTimeoutMs: 13000, // inside the 15 s wait
  // Usual prices, counted when a call outlives the reel's wait (it is billed anyway).
  estPlanUsd: 0.01,
  estPrescreenUsd: 0.03,
};

const clean = (v, n = 200) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = v => C.norm(v);
const words = v => ` ${norm(v)} `;
function parseJson(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
}
const defaultAiCall = () => require('./_ai-call.js').aiCall;
const defaultTrust = () => require('./_clip-trust.js');
const defaultSources = () => require('../../video-ads-sources.js');

// The accounts the planner may pick from for a sport and its teams (all
// already on the trusted list): team accounts first, then league, then media.
function accountMenu(sport, teamNames = [], sources = defaultSources()) {
  const own = teamNames.map(t => sources.handleFor(t)).filter(h => h && !(sources.otherSport && sources.otherSport(h, sport)));
  const s = sources.sourcesFor(sport);
  return [...new Set([...own, ...s.league, ...s.media])].slice(0, 24);
}

const SEARCH_SYSTEM = [
  'You plan clip searches for EssentiallySports Reels Studio. Each subject is one scene of a vertical sports reel that needs real footage of exactly that player, team or play from an official team, league or network account.',
  'For every subject write 1-2 search queries that find THAT footage and nothing else: the full name in double quotes (never a first name alone), the opponent when known, the date or week, and the play type ("touchdown pass", "rushing", "goal", "press conference"). A team subject gets the team name in quotes plus the opponent and the play. Keep each query under 100 characters.',
  'Pick up to 4 accounts to search for each subject ONLY from its ACCOUNTS and the SPORT ACCOUNTS given (the team first, then the opponent, the league, the networks). Never invent an account.',
  'Be brief: at most 2 queries and 4 accounts a subject. Reply with ONE compact JSON object only (no spaces, no prose): {"subjects":[{"id":"<id>","queries":["..."],"accounts":["handle"]}]}',
].join('\n');

// Compact (2026-12-01 live: the plan timed out): the sport's league and
// network accounts are listed once; each subject lists only its own team's.
function searchRequest(groups, menus, shared = []) {
  const common = new Set(shared.map(h => h.toLowerCase()));
  const head = shared.length ? `SPORT ACCOUNTS (any subject): ${shared.map(h => `@${h}`).join(' ')}\n` : '';
  return head + groups.map(g => [
    `- id ${g.id}: ${g.type || 'player'} "${clean(g.name, 60)}"`,
    g.team ? ` team: ${clean(g.team, 60)}` : '',
    g.moment ? ` moment: ${clean(g.moment, 80)}` : '',
    g.date ? ` date: ${clean(g.date, 20)}` : '',
    g.wants === 'presser' ? ' wants: a press conference or interview' : ' wants: game footage',
    g.sport ? ` sport: ${g.sport}` : '',
    `\n  ACCOUNTS: ${(menus[g.id] || []).filter(h => !common.has(h.toLowerCase())).map(h => `@${h}`).join(' ') || '(sport accounts only)'}`,
  ].join('')).join('\n');
}

// Does a query stay on its subject? A person's query must carry the full name;
// a team's its team name (or nickname).
function queryFits(q, g, teamShort = '') {
  const hay = words(q);
  const name = norm(g.name);
  const isPerson = g.type === 'player' || g.type === 'person';
  if (isPerson) return Boolean(name) && hay.includes(` ${name} `);
  const team = norm(g.team || g.name);
  const short = norm(teamShort);
  return hay.includes(` ${name} `) || (team && hay.includes(` ${team} `)) || (short && hay.includes(` ${short} `));
}

// A safe error code (no message text, no keys) for logs and the reply
// (2026-12-01 live: aiPlanSkipped 'error' told nothing).
function errorCode(error) {
  const e = error || {};
  const msg = String(e.message || '');
  const status = Number(e.status) || 0;
  if (e.code === 'free-mode' || e.freeMode) return 'free-mode';
  if (e.code === 'feature-off') return 'feature-off';
  if (/AI_GATEWAY_API_KEY is not set/.test(msg)) return 'no-key';
  if (status === 402 || /budget|credit|quota/i.test(msg)) return 'budget';
  if (status === 429 || /rate.?limit|too many/i.test(msg)) return 'rate-limit';
  if (status === 401 || status === 403) return 'auth';
  if (e.code === 'timeout' || e.name === 'AbortError' || e.name === 'TimeoutError' || /time(?:d)? ?out|aborted|ran out of time/i.test(msg)) return 'timeout';
  if (/empty reply/i.test(msg)) return 'empty';
  if (/cut off|max_tokens|truncat/i.test(msg)) return 'cut-off';
  if (status >= 500) return 'http-5xx';
  if (status >= 400) return `http-${status}`;
  if (/model|not found|unknown/i.test(msg)) return 'model';
  return 'other';
}

// The code's own precise queries, available at once (the AI plan adds to
// them when it answers in time): the full name in quotes with the team's
// nickname, the moment when the beat names one, a postgame presser for a
// press-conference beat; the team's own account first.
function codePlans(groups = [], { sport = '', sources = defaultSources(), teams = null } = {}) {
  const out = {};
  (groups || []).forEach(g => {
    if (!g || !g.id || !g.name) return;
    const t = teams && g.team ? teams.findTeam(g.team, g.sport || sport) : null;
    const nick = t ? t.short : '';
    const isPerson = g.type === 'player' || g.type === 'person';
    const quoted = `"${clean(isPerson ? g.name : (t ? t.name : g.name), 60)}"`;
    const queries = g.wants === 'presser'
      ? [`${quoted} postgame press conference`]
      : [g.moment ? `${quoted} ${clean(g.moment, 60)}` : `${quoted} ${nick} highlights`.replace(/\s+/g, ' ').trim()];
    const own = g.team ? sources.handleFor(g.team) : '';
    const s = sources.sourcesFor(g.sport || sport);
    out[g.id] = { queries: queries.slice(0, 1), accounts: [own, ...s.league.slice(0, 2)].filter(Boolean).slice(0, LIMITS.accountsPerSubject), code: true };
  });
  return out;
}

async function planSearches(groups = [], { sport = '', track = null, aiAllowed = true, deps = {} } = {}) {
  const list = (Array.isArray(groups) ? groups : []).filter(g => g && g.id && g.name).slice(0, LIMITS.subjects);
  if (!list.length) return { plans: {}, cost: 0, model: '', skipped: 'no-subjects' };
  if (!aiAllowed) return { plans: {}, cost: 0, model: '', skipped: 'ai-off' };
  const gw = deps.gateway;
  if (gw && gw.gatewayConfigured && !gw.gatewayConfigured()) return { plans: {}, cost: 0, model: '', skipped: 'no-gateway' };
  if (gw && gw.featureDisabled && gw.featureDisabled(SEARCH_FEATURE)) return { plans: {}, cost: 0, model: '', skipped: 'feature-off' };
  const trust = deps.trust || defaultTrust();
  const sources = deps.sources || defaultSources();
  const teamsMod = deps.teams || null;
  const menus = {};
  list.forEach(g => {
    const named = [g.team, ...(g.opponents || [])].filter(Boolean);
    menus[g.id] = accountMenu(g.sport || sport, named, sources);
  });
  let reply;
  const ask = maxTokens => (deps.aiCall || defaultAiCall())({
    // tier fast (Sonnet 5.5): the live Opus plan outlived the reel's wait (2026-12-01);
    // writing a few quoted queries does not need Opus.
    feature: SEARCH_FEATURE, tier: 'fast', system: SEARCH_SYSTEM, context: false, json: true, effort: 'low',
    maxTokens, timeoutMs: LIMITS.searchTimeoutMs,
    messages: [{ role: 'user', content: `SUBJECTS:\n${searchRequest(list.map(g => ({ ...g, sport: g.sport || sport })), menus, (() => { const x = sources.sourcesFor(sport); return [...x.league, ...x.media].slice(0, 10); })())}` }],
    track: track || {},
  });
  try {
    reply = await ask(LIMITS.searchMaxTokens);
  } catch (error) {
    // One retry for a passing failure (a timeout, a 5xx, a cut-off model chain), smaller.
    const code = errorCode(error);
    // (Never after a timeout: no time is left for a second call inside the wait.)
    if (!['http-5xx', 'rate-limit', 'other', 'empty', 'cut-off'].includes(code)) return { plans: {}, cost: 0, model: '', skipped: 'error', errorCode: code };
    try { reply = await ask(code === 'cut-off' ? 3000 : Math.round(LIMITS.searchMaxTokens * 0.6)); } catch (error2) { return { plans: {}, cost: 0, model: '', skipped: 'error', errorCode: errorCode(error2), firstError: code }; }
  }
  if (!reply || !String(reply.text || '').trim()) return { plans: {}, cost: Number(reply && reply.cost) || 0, model: (reply && reply.model) || '', skipped: 'error', errorCode: 'empty' };
  const parsed = parseJson(reply && reply.text);
  if (!parsed || !Array.isArray(parsed.subjects)) return { plans: {}, cost: Number(reply.cost) || 0, model: reply.model || '', skipped: 'error', errorCode: 'bad-json' };
  const rows = parsed.subjects;
  const plans = {};
  rows.forEach(row => {
    const g = list.find(x => x.id === clean(row && row.id, 40));
    if (!g || plans[g.id]) return;
    const team = teamsMod && g.team ? teamsMod.findTeam(g.team, g.sport || sport) : null;
    const queries = (Array.isArray(row.queries) ? row.queries : []).map(q => clean(q, 120)).filter(q => q.length >= 4 && queryFits(q, g, team && team.short)).slice(0, LIMITS.queriesPerSubject);
    const menu = new Set((menus[g.id] || []).map(h => h.toLowerCase()));
    const accounts = (Array.isArray(row.accounts) ? row.accounts : []).map(h => clean(h, 20).replace(/^@/, ''))
      // Only accounts from the menu (this sport's team, opponent, league, networks):
      // a trusted account of another sport (@FlaPanthers for the NFL Panthers) is never searched.
      .filter(h => /^[A-Za-z0-9_]{1,15}$/.test(h) && menu.has(h.toLowerCase()) && trust.isTrusted({ platform: 'x', handle: h, purpose: g.wants === 'presser' ? 'presser' : '' }))
      .filter((h, i, a) => a.findIndex(x => x.toLowerCase() === h.toLowerCase()) === i).slice(0, LIMITS.accountsPerSubject);
    if (queries.length || accounts.length) plans[g.id] = { queries, accounts };
  });
  return { plans, cost: Number(reply && reply.cost) || 0, model: (reply && reply.model) || '' };
}

const PRESCREEN_SYSTEM = [
  'You pre-screen candidate sports clips for EssentiallySports Reels Studio before an expensive vision judge looks at them. Each candidate was found for one SUBJECT (a player, team or game) and comes with its post caption, the posting account, its tagged teams and sometimes a thumbnail.',
  'Flag a candidate ONLY when it is clearly about something else: a different player who shares a first or last name (e.g. "Jalen Coker" for a "Jalen Hurts" scene), or a game that involves neither the subject\'s team nor its opponent (e.g. Panthers vs Buccaneers for an Eagles scene).',
  'NEVER flag a candidate only because the player is not named: footage of the right team or the right game is useful. When unsure, do not flag.',
  'Reply with ONE JSON object only: {"drop":[{"c":<candidate number>,"why":"<= 8 words"}]}. Nothing to drop: {"drop":[]}.',
].join('\n');

// Does the candidate's own metadata tie it to the subject (full name, team,
// nickname or opponent)? Then the AI may not drop it.
// A team's broadcast abbreviation ("PHI", "DAL") from its ESPN logo key (pro leagues only).
const abbrOf = t => { const m = String((t && t.logo) || '').match(/\/(?:nfl|mlb|nba|wnba|nhl)\/500\/([a-z]{2,4})\.png$/); return m ? m[1] : ''; };
function tiedToSubject(clip = {}, sub = {}, teamsMod = null, sport = '', sources = null) {
  // Another sport's account is never tied by a shared nickname ("Panthers").
  if (sources && sources.otherSport && sport && (!clip.platform || clip.platform === 'x') && sources.otherSport(clip.handle, sport)) return false;
  const meta = words([clip.text, ...(clip.players || []), ...(clip.teams || [])].join(' '));
  const names = [sub.name, sub.team, ...(sub.opponents || [])].filter(Boolean);
  const abbrs = [];
  [sub.team, ...(sub.opponents || [])].filter(Boolean).forEach(n => { const t = teamsMod && teamsMod.findTeam(n, sport); if (t) { names.push(t.name, t.short); if (abbrOf(t)) abbrs.push(abbrOf(t)); } });
  return names.some(n => { const k = norm(n); return k.length >= 3 && meta.includes(` ${k} `); }) || abbrs.some(a => meta.includes(` ${a} `));
}

//   pairs: [{ clip, sub }]  (sub: { name, type, team, opponents?, moment? })
async function prescreen(pairs = [], { sport = '', track = null, aiAllowed = true, deps = {} } = {}) {
  const list = (Array.isArray(pairs) ? pairs : []).filter(p => p && p.clip && p.clip.url && p.sub).slice(0, LIMITS.prescreenPairs);
  const none = extra => ({ drop: new Set(), why: {}, cost: 0, model: '', kept: list.length, ...extra });
  if (!list.length) return none({ skipped: 'no-candidates' });
  if (!aiAllowed) return none({ skipped: 'ai-off' });
  const gw = deps.gateway;
  if (gw && gw.gatewayConfigured && !gw.gatewayConfigured()) return none({ skipped: 'no-gateway' });
  if (gw && gw.featureDisabled && gw.featureDisabled(PRESCREEN_FEATURE)) return none({ skipped: 'feature-off' });
  const teamsMod = deps.teams || null;
  const sources = deps.sources || defaultSources();
  // Only the candidates code cannot already vouch for go to the model.
  const open = list.map((p, i) => ({ p, i })).filter(({ p }) => !tiedToSubject(p.clip, p.sub, teamsMod, sport, sources));
  if (!open.length) return none({ skipped: 'all-tied' });
  const content = [{ type: 'text', text: `Candidates (${open.length}):` }];
  let thumbs = 0;
  open.forEach(({ p, i }) => {
    const c = p.clip;
    const s = p.sub;
    content.push({ type: 'text', text: `c${i}: SUBJECT ${s.type || 'player'} "${clean(s.name, 60)}"${s.team ? ` (team ${clean(s.team, 50)})` : ''}${s.moment ? ` [moment: ${clean(s.moment, 60)}]` : ''} | @${clean(c.handle, 30) || c.platform || 'site'}: "${clean(c.text, 200)}"${(c.teams || []).length ? ` | teams: ${c.teams.slice(0, 4).join(', ')}` : ''}${(c.players || []).length ? ` | players: ${c.players.slice(0, 4).join(', ')}` : ''}` });
    if (thumbs < LIMITS.prescreenThumbs && /^https:\/\//.test(String(c.thumb || ''))) { content.push({ type: 'image', source: { type: 'url', url: String(c.thumb) } }); thumbs += 1; }
  });
  let reply;
  const ask = parts => (deps.aiCall || defaultAiCall())({
    feature: PRESCREEN_FEATURE, system: PRESCREEN_SYSTEM, context: false, json: true, effort: 'low',
    maxTokens: LIMITS.prescreenMaxTokens, timeoutMs: LIMITS.prescreenTimeoutMs,
    messages: [{ role: 'user', content: parts }], track: track || {},
  });
  try {
    reply = await ask(content);
  } catch (error) {
    // A thumbnail the model host cannot fetch fails the whole call: once more, captions only.
    if (!thumbs) return none({ skipped: 'error', errorCode: errorCode(error) });
    try { reply = await ask(content.filter(p => p.type === 'text')); thumbs = 0; } catch (error2) { return none({ skipped: 'error', errorCode: errorCode(error2) }); }
  }
  const parsed = parseJson(reply && reply.text);
  const drop = new Set();
  const why = {};
  const openIdx = new Set(open.map(x => x.i));
  (Array.isArray(parsed && parsed.drop) ? parsed.drop : []).forEach(row => {
    const n = Number(String(row && row.c).replace(/^c/i, ''));
    if (!Number.isInteger(n) || !openIdx.has(n)) return; // a tied candidate is never dropped
    drop.add(n);
    why[n] = clean(row.why, 60);
  });
  return { drop, why, cost: Number(reply && reply.cost) || 0, model: (reply && reply.model) || '', kept: list.length - drop.size, thumbs };
}

module.exports = { codePlans, errorCode, planSearches, prescreen, accountMenu, queryFits, tiedToSubject, SEARCH_FEATURE, PRESCREEN_FEATURE, LIMITS, SEARCH_SYSTEM, PRESCREEN_SYSTEM };
