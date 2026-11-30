'use strict';
// Player headshot library (server side). No AI, no image copies.
//
//   findHeadshot(name, { team, league, token, ctx })  -> { ok, best, alternates, source } | { ok: false, reason }
//   findHeadshots([{ name, team, league }], opts)    -> same, per person (for grids / stat tables)
//   parseQuery('Warriors\' Steph Curry')             -> { name: 'steph curry', team: 'Golden State Warriors', league: 'nba' }
//   rowsFromEspnRoster / rowsFromEspnRankings / rowsFromEspnSearch / mergeNhl / mergeMlb (sync + live fallback)
//
// Sources (public, unauthenticated GETs only; DATA_URL lists every endpoint we call):
//   ESPN site API rosters / rankings / search (the owner approved ESPN's public feed, with
//   attribution). Headshots: a.espncdn.com/i/headshots/{league}/players/full/{id}.png, transparent
//   PNG cut-outs, CORS *, so the browser links straight to ESPN's CDN (no FrameUp egress).
//   Alternates: NHL (api-web.nhle.com roster -> assets.nhle.com/mugs/nhl/{season}/{TEAM}/{id}.png,
//   no CORS header, so these go through /api/headshots?img= with a long edge cache) and MLB
//   (statsapi.mlb.com roster -> img.mlbstatic.com ... /people/{id}/headshot/silo/current, CORS *).
//   Each headshot records { source, credit }; the credit is shown in the picker and travels with it.
//
// Storage: the index lives in Supabase table frameup_headshots (names, teams, URLs; never image bytes).
// Until that migration is applied, lookups use ESPN's public player search live, cached per instance.
//
// HOW AI PATHS CALL IT (composer, brief-design, templates):
//   const { findHeadshot, findHeadshots, toComposeHeadshot } = require('./_headshots.js');
//   const hit = await findHeadshot('Steph Curry', { team: 'Warriors', league: 'nba', token });
//   if (hit.ok) input.headshots.push(toComposeHeadshot(hit.best));   // { url, src, person, team, cutout, teamColors, credit }
// The PNGs are transparent cut-outs: always place them on a team-colour tile / panel
// (best.teamColors[0], else the design's palette), never straight on a photo.

const UA = 'FrameUp-Headshots/1.0'; // ESPN's edge refuses agents with a URL in them; no contact data
const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const SEARCH = 'https://site.web.api.espn.com/apis/common/v3/search';
const NHL_API = 'https://api-web.nhle.com/v1';
const MLB_API = 'https://statsapi.mlb.com/api/v1';
const FETCH_TIMEOUT_MS = 8000;
const LIVE_TTL_MS = 24 * 3600 * 1000;
const MISS_TTL_MS = 3600 * 1000;
const TABLE = 'frameup_headshots';
const STALE_DAYS = 45; // rows not seen in a roster for this long rank below fresh ones

// Every data URL this module may GET. Anything else is refused before the network.
const DATA_URL = [
  /^https:\/\/site\.api\.espn\.com\/apis\/site\/v2\/sports\/[a-z-]+\/[a-z.-]+\/(?:teams(?:\?[\w=&]*)?|teams\/\d+\/roster|rankings|scoreboard)$/,
  /^https:\/\/site\.web\.api\.espn\.com\/apis\/common\/v3\/search\?query=[^&#]+&limit=\d+&type=player(?:&sport=[a-z-]+&league=[a-z.-]+)?$/,
  /^https:\/\/api-web\.nhle\.com\/v1\/(?:standings\/now|roster\/[A-Z]{3}\/current)$/,
  /^https:\/\/statsapi\.mlb\.com\/api\/v1\/teams(?:\?sportId=1|\/\d+\/roster\?rosterType=40Man)$/,
];
const isDataUrl = url => DATA_URL.some(re => re.test(String(url || '')));

// Image URLs we hand out / proxy: the headshot paths on each CDN, nothing else.
const IMAGE_SOURCES = {
  espn: { re: /^https:\/\/a\.espncdn\.com\/(?:i\/headshots\/[a-z-]+\/players\/full\/\d+\.png|combiner\/i\?img=\/i\/headshots\/[a-z-]+\/players\/full\/\d+\.png(?:&w=\d+&h=\d+)?)$/, cors: true, credit: 'ESPN', transparent: true },
  mlb: { re: /^https:\/\/img\.mlbstatic\.com\/mlb-photos\/image\/upload\/w_\d+,q_auto:best\/v1\/people\/\d+\/headshot\/silo\/current$/, cors: true, credit: 'MLB', transparent: true },
  nhl: { re: /^https:\/\/assets\.nhle\.com\/mugs\/nhl\/\d{8}\/[A-Z]{3}\/\d+\.png$/, cors: false, credit: 'NHL', transparent: true },
};
// Owner decision 2026-11-30: ESPN only for now. MLB (non-commercial terms)
// and NHL (robots use=reference) stay off until the owner approves them;
// HEADSHOT_SOURCES=espn,mlb,nhl turns them on without a code change.
function enabledSources(env = process.env) {
  const list = String(env.HEADSHOT_SOURCES || 'espn').toLowerCase().split(/[\s,]+/).filter(k => IMAGE_SOURCES[k]);
  return new Set(list.length ? list : ['espn']);
}
function imageSourceOf(url) {
  const value = String(url || '');
  for (const [name, spec] of Object.entries(IMAGE_SOURCES)) if (spec.re.test(value)) return name;
  return '';
}
const proxyUrl = url => `/api/headshots?img=${encodeURIComponent(url)}`;

// league key -> ESPN path. kind: roster (teams + rosters), rankings (tennis), field (golf: the
// current event's players). teams: 'espn' = ESPN's team list, 'logos:<l>' = the repo's
// logo-library teams (ESPN ids + colours; keeps college syncs to real programs).
const LEAGUES = {
  nba: { path: 'basketball/nba', kind: 'roster', teams: 'espn', label: 'NBA', days: 7 },
  wnba: { path: 'basketball/wnba', kind: 'roster', teams: 'espn', label: 'WNBA', days: 7 },
  nfl: { path: 'football/nfl', kind: 'roster', teams: 'espn', label: 'NFL', days: 7 },
  mlb: { path: 'baseball/mlb', kind: 'roster', teams: 'espn', label: 'MLB', days: 7, alt: 'mlb' },
  nhl: { path: 'hockey/nhl', kind: 'roster', teams: 'espn', label: 'NHL', days: 7, alt: 'nhl' },
  atp: { path: 'tennis/atp', kind: 'rankings', label: 'ATP', days: 7 },
  wta: { path: 'tennis/wta', kind: 'rankings', label: 'WTA', days: 7 },
  pga: { path: 'golf/pga', kind: 'field', label: 'PGA Tour', days: 7 },
  cfb: { path: 'football/college-football', kind: 'roster', teams: 'logos:cfb', label: 'College football', days: 30 },
  mcbb: { path: 'basketball/mens-college-basketball', kind: 'roster', teams: 'logos:cbb', label: "Men's college basketball", days: 30 },
  wcbb: { path: 'basketball/womens-college-basketball', kind: 'roster', teams: 'logos:cbb', label: "Women's college basketball", days: 30 },
};
// ESPN's league slugs (search results, headshot paths) -> our keys.
const ESPN_SLUG = {
  nba: 'nba', wnba: 'wnba', nfl: 'nfl', mlb: 'mlb', nhl: 'nhl', atp: 'atp', wta: 'wta', pga: 'pga',
  'college-football': 'cfb', 'mens-college-basketball': 'mcbb', 'womens-college-basketball': 'wcbb',
};
const LEAGUE_WORDS = { nba: 'nba', wnba: 'wnba', nfl: 'nfl', mlb: 'mlb', nhl: 'nhl', atp: 'atp', wta: 'wta', pga: 'pga', golf: 'pga', tennis: '', ncaaf: 'cfb', cfb: 'cfb', ncaab: 'mcbb', cbb: 'mcbb' };

// ─── Names ──────────────────────────────────────────────────────────────
function norm(value) {
  return String(value || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(?:jr|sr|ii|iii|iv)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
// First-name forms (both ways). Kept short and common.
const FIRST = [
  ['steph', 'stephen'], ['mike', 'michael'], ['matt', 'matthew'], ['chris', 'christopher'], ['nick', 'nicholas'],
  ['alex', 'alexander'], ['tony', 'anthony'], ['jim', 'james'], ['jimmy', 'james'], ['bill', 'william'], ['will', 'william'],
  ['bob', 'robert'], ['rob', 'robert'], ['joe', 'joseph'], ['dan', 'daniel'], ['danny', 'daniel'], ['dave', 'david'],
  ['ben', 'benjamin'], ['sam', 'samuel'], ['tom', 'thomas'], ['tommy', 'thomas'], ['zach', 'zachary'], ['zack', 'zachary'],
  ['nate', 'nathan'], ['jon', 'jonathan'], ['josh', 'joshua'], ['andy', 'andrew'], ['drew', 'andrew'], ['ed', 'edward'],
  ['greg', 'gregory'], ['jeff', 'jeffrey'], ['ken', 'kenneth'], ['larry', 'lawrence'], ['pat', 'patrick'], ['rick', 'richard'],
  ['steve', 'steven'], ['steve', 'stephen'], ['tim', 'timothy'], ['vince', 'vincent'], ['cam', 'cameron'], ['gabe', 'gabriel'],
];
const FIRST_FORMS = FIRST.reduce((map, [a, b]) => {
  (map[a] = map[a] || new Set()).add(b);
  (map[b] = map[b] || new Set()).add(a);
  return map;
}, {});
// Well-known nicknames / initials (normalised) -> the player's name.
const NICKNAMES = {
  sga: 'shai gilgeous alexander', kd: 'kevin durant', cp3: 'chris paul', wemby: 'victor wembanyama',
  'greek freak': 'giannis antetokounmpo', giannis: 'giannis antetokounmpo', 'king james': 'lebron james', bron: 'lebron james',
  lebron: 'lebron james', dame: 'damian lillard', 'ant man': 'anthony edwards', ant: 'anthony edwards', joker: 'nikola jokic',
  jokic: 'nikola jokic', luka: 'luka doncic', pg13: 'paul george', 'the brow': 'anthony davis', ad: 'anthony davis',
  'spida': 'donovan mitchell', jb: 'jaylen brown', cmc: 'christian mccaffrey', mahomes: 'patrick mahomes', ohtani: 'shohei ohtani',
  shohei: 'shohei ohtani', judge: 'aaron judge', ovi: 'alex ovechkin', mcdavid: 'connor mcdavid', scottie: 'scottie scheffler',
  rory: 'rory mcilroy', tiger: 'tiger woods', djokovic: 'novak djokovic', nole: 'novak djokovic', alcaraz: 'carlos alcaraz',
  sinner: 'jannik sinner', caitlin: 'caitlin clark', cc: 'caitlin clark', aja: 'aja wilson', 'a ja': 'aja wilson',
};

// Aliases stored with a row (normalised): first-name forms, initials of 3+ part names (SGA),
// "F. Last" short name, last name.
function aliasesFor(fullName, shortName = '') {
  const n = norm(fullName);
  const parts = n.split(' ').filter(Boolean);
  const out = new Set();
  if (parts.length >= 2) {
    const [first, ...rest] = parts;
    for (const form of FIRST_FORMS[first] || []) out.add([form, ...rest].join(' '));
    if (parts.length >= 3) out.add(parts.map(p => p[0]).join(''));
    out.add(parts[parts.length - 1]);
  }
  const sn = norm(shortName);
  if (sn && sn !== n) out.add(sn);
  for (const [nick, target] of Object.entries(NICKNAMES)) if (target === n) out.add(nick);
  out.delete(n);
  return [...out].slice(0, 12);
}

// ─── Teams (the repo's logo library: names, ESPN ids, colours) ──────────
let TEAM_INDEX = null;
function teamIndex() {
  if (TEAM_INDEX) return TEAM_INDEX;
  let data = [];
  try { data = require('../../logo-library-data.js'); } catch (error) { data = []; }
  const league = { cbb: 'mcbb' };
  TEAM_INDEX = data.filter(t => t && t.e && ['nba', 'wnba', 'nfl', 'mlb', 'nhl', 'cfb', 'cbb'].includes(t.l)).map(t => ({
    league: league[t.l] || t.l, logoLeague: t.l, espnId: String(t.e), name: t.n, short: t.s, nick: t.m, abbr: t.a,
    colors: (t.c || []).filter(Boolean),
    phrases: [...new Set([t.n, t.m, t.s].map(norm).filter(p => p && p.length >= 4))],
  }));
  return TEAM_INDEX;
}
function teamsFromLogos(logoLeague) {
  return teamIndex().filter(t => t.logoLeague === logoLeague).map(t => ({ id: t.espnId, name: t.name, abbr: t.abbr, colors: t.colors }));
}
// A team hint ('Warriors', 'GSW', 'Golden State Warriors') -> { name, league, colors } or null.
const ABBR_ALIASES = { gsw: 'gs', nyk: 'ny', sas: 'sa', nop: 'no', was: 'wsh', lvr: 'lv', tbb: 'tb', tbl: 'tb', njd: 'nj', sjs: 'sj', lak: 'la', kcc: 'kc', sfg: 'sf', sdp: 'sd', chw: 'chw', cws: 'chw' };
function resolveTeam(hint, league = '') {
  const h0 = norm(hint);
  const h = ABBR_ALIASES[h0] || h0;
  if (!h) return null;
  const pool = teamIndex().filter(t => !league || t.league === league);
  return pool.find(t => norm(t.name) === h) || pool.find(t => t.phrases.includes(h)) || pool.find(t => norm(t.abbr) === h || norm(t.abbr) === h0)
    || pool.find(t => t.phrases.some(p => p.endsWith(` ${h}`))) || null;
}
const sameTeam = (a, b) => {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x === y || x.endsWith(` ${y}`) || y.endsWith(` ${x}`)) return true;
  const t = resolveTeam(b);
  return Boolean(t && (norm(t.name) === x || t.phrases.includes(x)));
};

// "Warriors' Steph Curry", "Steph Curry (GSW)", "NBA: SGA" -> name + team / league hints.
function parseQuery(raw, hints = {}) {
  let text = String(raw || '').replace(/[[\]]/g, ' ').trim();
  let league = LEAGUES[hints.league] ? hints.league : (ESPN_SLUG[hints.league] || '');
  let team = String(hints.team || '').trim();
  const lead = text.match(/^\s*([A-Za-z]{2,5})\s*[:\-]\s*/);
  if (lead && LEAGUE_WORDS[lead[1].toLowerCase()] !== undefined) {
    league = league || LEAGUE_WORDS[lead[1].toLowerCase()];
    text = text.slice(lead[0].length);
  }
  let n = norm(text);
  for (const [word, key] of Object.entries(LEAGUE_WORDS)) {
    if (new RegExp(`(?:^| )${word}(?: |$)`).test(n) && n.split(' ').length > 1) {
      league = league || key;
      n = n.replace(new RegExp(`(?:^| )${word}(?= |$)`), ' ').trim();
    }
  }
  if (!team) {
    // A team written with the name: "Warriors' Steph Curry", "Steph Curry (GSW)", "Steph Curry, Warriors",
    // "Steph Curry of the Warriors", "Golden State Warriors Stephen Curry". Read on the raw text so
    // names that contain a team word ("Jazz Chisholm") stay whole.
    const raw = text.replace(/\s+/g, ' ').trim();
    const tries = [
      [/^(.+?)\s*\((.+?)\)\s*$/, 2, 1],
      [/^(.+?)['’]s?\s+(.+)$/, 1, 2],
      [/^(.+?)\s*(?:,|\s-\s|\s–\s|\s—\s|\|)\s*(.+)$/, 2, 1],
      [/^(.+?)\s+(?:of|from|for)\s+(?:the\s+)?(.+)$/i, 2, 1],
    ];
    for (const [re, ti, ni] of tries) {
      const m = raw.match(re);
      const t = m && resolveTeam(m[ti], league);
      if (t && norm(m[ni]).length >= 2) { team = t.name; league = league || t.league; n = norm(m[ni]); break; }
    }
    if (!team) {
      const words = raw.split(' ');
      for (let k = Math.min(4, words.length - 2); k >= 1; k -= 1) {
        const head = norm(words.slice(0, k).join(' '));
        const t = teamIndex().find(x => (!league || x.league === league) && (norm(x.name) === head || norm(x.nick) === head));
        const rest = norm(words.slice(k).join(' '));
        if (t && rest.split(' ').length >= 2) { team = t.name; league = league || t.league; n = rest; break; }
      }
    }
  }
  n = n.replace(/^(?:the )/, '').trim();
  const expanded = NICKNAMES[n] || '';
  return { name: n, expanded, team, league };
}

// ─── Similarity + scoring ───────────────────────────────────────────────
function jaroWinkler(a, b) {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array(a.length).fill(false);
  const bm = new Array(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i += 1) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j += 1) {
      if (!bm[j] && a[i] === b[j]) { am[i] = true; bm[j] = true; matches += 1; break; }
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!am[i]) continue;
    while (!bm[k]) k += 1;
    if (a[i] !== b[k]) t += 1;
    k += 1;
  }
  const m = matches;
  const jaro = (m / a.length + m / b.length + (m - t / 2) / m) / 3;
  let prefix = 0;
  while (prefix < 4 && a[prefix] === b[prefix]) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
}

// The query's name forms: as typed, the nickname's target, first-name forms.
function nameForms(q) {
  const forms = new Set([q.name]);
  if (q.expanded) forms.add(q.expanded);
  for (const f of [...forms]) {
    const [first, ...rest] = f.split(' ');
    if (rest.length) for (const alt of FIRST_FORMS[first] || []) forms.add([alt, ...rest].join(' '));
  }
  return [...forms].filter(Boolean);
}

function scoreRow(row, q, now = Date.now()) {
  const name = row.name_norm || norm(row.name);
  const aliases = row.aliases || [];
  const forms = nameForms(q);
  let score = 0;
  if (forms[0] === name) score = 100;
  else if (forms.includes(name)) score = 95;
  else if (forms.some(f => aliases.includes(f))) score = q.name.split(' ').length === 1 && !NICKNAMES[q.name] ? 62 : 90;
  else {
    const parts = name.split(' ');
    const last = parts[parts.length - 1];
    const qp = q.name.split(' ');
    if (qp.length >= 2 && qp[qp.length - 1] === last && qp[0][0] === parts[0][0]) score = 80;
    else score = Math.round(Math.max(...forms.map(f => jaroWinkler(f, name))) * 100) - 25; // 0.95 -> 70
  }
  if (q.team) score += sameTeam(row.team, q.team) ? 15 : -20;
  if (q.league && row.league && row.league !== q.league) score -= 30;
  const seen = Date.parse(row.last_seen || '') || 0;
  if (seen && now - seen > STALE_DAYS * 86400000) score -= 5;
  return score;
}
const MIN_SCORE = 60;

// ─── Rows ───────────────────────────────────────────────────────────────
const hex = c => (/^#?[0-9a-f]{6}$/i.test(String(c || '')) ? `#${String(c).replace('#', '').toUpperCase()}` : '');
function shot(source, url) {
  const spec = IMAGE_SOURCES[source];
  return spec && spec.re.test(url) ? { source, url, credit: spec.credit, cors: spec.cors, transparent: spec.transparent } : null;
}
function makeRow({ league, espnId, name, shortName, team, teamAbbr, teamId, colors, position, jersey, headshot, now }) {
  const first = shot('espn', headshot);
  if (!espnId || !name) return null;
  return {
    id: `${league}:${espnId}`,
    league,
    sport: (LEAGUES[league]?.path || '').split('/')[0],
    name: String(name).slice(0, 120),
    name_norm: norm(name),
    aliases: aliasesFor(name, shortName),
    team: team ? String(team).slice(0, 120) : null,
    team_abbr: teamAbbr || null,
    team_id: teamId ? String(teamId) : null,
    team_colors: (colors || []).map(hex).filter(Boolean).slice(0, 2),
    position: position || null,
    jersey: jersey ? String(jersey).slice(0, 4) : null,
    espn_id: String(espnId),
    headshots: first ? [first] : [],
    source: first ? 'espn' : null,
    credit: first ? first.credit : null,
    last_seen: new Date(now || Date.now()).toISOString(),
  };
}

// ESPN /teams/{id}/roster: athletes is a flat list (NBA, WNBA, college hoops) or groups with items (NFL, MLB, NHL, CFB).
function rowsFromEspnRoster(league, data, teamInfo = {}, now = Date.now()) {
  if (!data || !Array.isArray(data.athletes)) throw new Error('ESPN roster shape changed: athletes[]');
  const t = data.team || {};
  const team = teamInfo.name || t.displayName || '';
  const colors = teamInfo.colors && teamInfo.colors.length ? teamInfo.colors : [t.color, t.alternateColor];
  const flat = data.athletes.flatMap(a => (Array.isArray(a.items) ? a.items : [a]));
  return flat.map(a => makeRow({
    league, now, espnId: a.id, name: a.displayName || a.fullName, shortName: a.shortName,
    team, teamAbbr: teamInfo.abbr || t.abbreviation, teamId: teamInfo.id || t.id, colors,
    position: a.position?.abbreviation, jersey: a.jersey, headshot: a.headshot?.href,
  })).filter(Boolean);
}
// ESPN tennis /rankings: the top of each list (ESPN has headshots for about the top 50).
function rowsFromEspnRankings(league, data, now = Date.now()) {
  const list = data?.rankings?.[0]?.ranks;
  if (!Array.isArray(list)) throw new Error('ESPN rankings shape changed: rankings[0].ranks[]');
  return list.map(r => r.athlete).filter(Boolean).map(a => makeRow({
    league, now, espnId: a.id, name: a.displayName, shortName: a.shortname, team: a.citizenshipCountry || null,
    headshot: a.headshot?.href || (typeof a.headshot === 'string' ? a.headshot : ''),
  })).filter(r => r && r.headshots.length);
}
// ESPN golf /scoreboard: the current event's field (empty between events: the live search covers golf then).
function rowsFromEspnField(league, data, now = Date.now()) {
  const comps = data?.events?.[0]?.competitions?.[0]?.competitors || [];
  return comps.map(c => c.athlete).filter(Boolean).map(a => makeRow({
    league, now, espnId: a.id, name: a.displayName || a.fullName, shortName: a.shortName,
    headshot: a.headshot?.href || `https://a.espncdn.com/i/headshots/golf/players/full/${a.id}.png`,
  })).filter(Boolean);
}
// ESPN player search (the live fallback): our leagues only.
function rowsFromEspnSearch(data, now = Date.now()) {
  const items = Array.isArray(data?.items) ? data.items : [];
  return items.filter(i => i && i.type === 'player' && ESPN_SLUG[i.league]).map(i => {
    const t = (i.teamRelationships || [])[0] || {};
    const core = t.core || {};
    return makeRow({
      league: ESPN_SLUG[i.league], now, espnId: i.id, name: i.displayName, shortName: i.shortName,
      team: t.displayName || core.displayName || null, teamAbbr: core.abbreviation, teamId: core.id,
      colors: [core.color, core.alternateColor], headshot: i.headshot?.href,
    });
  }).filter(r => r && r.headshots.length);
}

// NHL alternates: the official roster's headshot for the same player (matched by name).
function mergeNhl(rows, nhlRoster) {
  const players = ['forwards', 'defensemen', 'goalies'].flatMap(k => (nhlRoster && Array.isArray(nhlRoster[k]) ? nhlRoster[k] : []));
  const byName = new Map(players.map(p => [norm(`${p.firstName?.default || ''} ${p.lastName?.default || ''}`), p]));
  let added = 0;
  for (const row of rows) {
    const p = byName.get(row.name_norm);
    const s = p && shot('nhl', p.headshot);
    if (s && !row.headshots.some(h => h.source === 'nhl')) { row.headshots.push(s); added += 1; }
    if (s && !row.source) { row.source = 'nhl'; row.credit = s.credit; }
  }
  return added;
}
const mlbHeadshot = id => `https://img.mlbstatic.com/mlb-photos/image/upload/w_426,q_auto:best/v1/people/${id}/headshot/silo/current`;
function mergeMlb(rows, mlbRoster) {
  const byName = new Map((mlbRoster?.roster || []).map(r => [norm(r.person?.fullName), r]));
  let added = 0;
  for (const row of rows) {
    const r = byName.get(row.name_norm);
    const s = r && /^\d+$/.test(String(r.person.id)) ? shot('mlb', mlbHeadshot(r.person.id)) : null;
    if (s && !row.headshots.some(h => h.source === 'mlb')) { row.headshots.push(s); added += 1; }
    if (s && !row.source) { row.source = 'mlb'; row.credit = s.credit; }
  }
  return added;
}

// ─── Fetch (public GETs only) ───────────────────────────────────────────
const INFLIGHT = new Map();
async function getJson(url, { fetchImpl = fetch, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  if (!isDataUrl(url)) throw Object.assign(new Error('Not an allowed public data URL.'), { status: 400, reason: 'not-allowed' });
  if (INFLIGHT.has(url)) return INFLIGHT.get(url);
  const run = (async () => {
    // No cookies, no Authorization, no API key: public, unauthenticated GETs only.
    const response = await fetchImpl(url, { method: 'GET', redirect: 'follow', credentials: 'omit', headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw Object.assign(new Error(`${new URL(url).hostname} ${response.status}`), { status: response.status });
    return response.json();
  })();
  INFLIGHT.set(url, run);
  try { return await run; } finally { INFLIGHT.delete(url); }
}

// ─── Lookup ─────────────────────────────────────────────────────────────
const LIVE = new Map(); // key -> { exp, rows }
function liveCacheGet(key, now) {
  const hit = LIVE.get(key);
  if (!hit) return null;
  if (now >= hit.exp) { LIVE.delete(key); return null; }
  return hit.rows;
}
function liveCacheSet(key, rows, now) {
  LIVE.set(key, { rows, exp: now + (rows.length ? LIVE_TTL_MS : MISS_TTL_MS) });
  while (LIVE.size > 500) LIVE.delete(LIVE.keys().next().value);
}

async function liveSearch(q, { fetchImpl = fetch, now = Date.now() } = {}) {
  const term = (q.expanded || q.name).slice(0, 60);
  const key = `${term}|${q.league || ''}`;
  const cached = liveCacheGet(key, now);
  if (cached) return { rows: cached, cached: true };
  const lg = LEAGUES[q.league];
  const scope = lg ? `&sport=${lg.path.split('/')[0]}&league=${lg.path.split('/')[1]}` : '';
  const data = await getJson(`${SEARCH}?query=${encodeURIComponent(term)}&limit=10&type=player${scope}`, { fetchImpl });
  const rows = rowsFromEspnSearch(data, now);
  liveCacheSet(key, rows, now);
  return { rows, cached: false };
}

// Candidate rows from the table (user's token: RLS = signed-in ES staff). null = table missing.
const TABLE_COLUMNS = 'id,league,name,name_norm,aliases,team,team_abbr,team_colors,position,jersey,espn_id,headshots,source,credit,last_seen';
async function tableCandidates(q, { restRequest, token, service = false }) {
  const words = nameForms(q).flatMap(f => f.split(' ')).filter(w => w.length >= 2);
  const last = (q.expanded || q.name).split(' ').filter(Boolean).pop() || q.name;
  const ors = [`name_norm.ilike.*${last.replace(/[^a-z0-9 ]/g, '')}*`, ...nameForms(q).map(f => `aliases.cs.{"${f.replace(/[^a-z0-9 ]/g, '')}"}`)];
  if (!last || !words.length) return [];
  const league = q.league ? `&league=eq.${q.league}` : '';
  const path = `${TABLE}?select=${TABLE_COLUMNS}&or=(${encodeURIComponent(ors.join(','))})${league}&limit=60`;
  try {
    const rows = await restRequest(path, { token, service });
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (error && (error.code === 'not_installed' || error.status === 404)) return null;
    throw error;
  }
}

function present(row, extra = {}) {
  const on = enabledSources();
  const shots = (row.headshots || []).filter(h => h && on.has(h.source) && IMAGE_SOURCES[h.source] && IMAGE_SOURCES[h.source].re.test(h.url));
  if (!shots.length) return null;
  const order = ['espn', 'mlb', 'nhl'];
  shots.sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
  const view = h => ({
    source: h.source,
    credit: `Headshot: ${IMAGE_SOURCES[h.source].credit}`,
    // CORS-enabled CDNs are linked directly (no FrameUp egress); others go through the cached proxy.
    url: IMAGE_SOURCES[h.source].cors ? h.url : proxyUrl(h.url),
    proxyUrl: proxyUrl(h.url),
    sourceUrl: h.url,
    thumbUrl: h.source === 'espn' && /\/i\/headshots\//.test(h.url) && !/combiner/.test(h.url)
      ? `https://a.espncdn.com/combiner/i?img=${new URL(h.url).pathname}&w=350&h=254` : (IMAGE_SOURCES[h.source].cors ? h.url : proxyUrl(h.url)),
    transparent: IMAGE_SOURCES[h.source].transparent,
  });
  const [first, ...rest] = shots.map(view);
  return {
    id: row.id, name: row.name, league: row.league || '', team: row.team || '', teamAbbr: row.team_abbr || '',
    teamColors: (row.team_colors && row.team_colors.length ? row.team_colors : (resolveTeam(row.team || '', row.league)?.colors || [])).map(hex).filter(Boolean),
    position: row.position || '', jersey: row.jersey || '', espnId: row.espn_id || '',
    ...first, otherSources: rest, ...extra,
  };
}

function rank(rows, q, now) {
  const seen = new Set();
  return rows
    .filter(row => !q.league || !row.league || row.league === q.league)
    .map(row => ({ row, score: scoreRow(row, q, now) }))
    .filter(x => x.score >= MIN_SCORE && !seen.has(x.row.id) && seen.add(x.row.id))
    .sort((a, b) => b.score - a.score);
}

// name: a player's name ("Steph Curry", "SGA", "Warriors' Steph Curry"). Never throws.
async function findHeadshot(name, opts = {}) {
  const { team = '', league = '', token = '', service = false, ctx = {} } = opts;
  const fetchImpl = ctx.fetchImpl || fetch;
  const now = (ctx.now || Date.now)();
  const restRequest = ctx.restRequest || require('./_supabase-rest.js').request;
  const q = parseQuery(name, { team, league });
  if (!q.name || q.name.length < 2) return { ok: false, reason: 'bad-query', error: 'Type a player name.' };
  let source = 'index';
  let rows = null;
  if (token || service) {
    try { rows = await tableCandidates(q, { restRequest, token, service }); } catch (error) { rows = null; }
  }
  let ranked = rows ? rank(rows, q, now) : [];
  let cached = false;
  if (!ranked.length) {
    source = rows === null ? 'espn-live' : 'espn-live-topup';
    try {
      const live = await liveSearch(q, { fetchImpl, now });
      cached = live.cached;
      ranked = rank(live.rows, q, now);
    } catch (error) {
      return { ok: false, reason: 'source-unavailable', error: 'Headshots are unavailable right now.', query: q };
    }
  }
  const people = ranked.map(x => present(x.row, { score: x.score })).filter(Boolean);
  if (!people.length) return { ok: false, reason: 'not-found', error: `No headshot found for ${String(name).slice(0, 80)}.`, query: q, source };
  const [best, ...alternates] = people;
  return { ok: true, query: q, source, cached, best, alternates: alternates.slice(0, 5), credit: best.credit };
}

async function findHeadshots(people, opts = {}) {
  const list = (Array.isArray(people) ? people : []).slice(0, 12);
  const out = [];
  for (const p of list) out.push(await findHeadshot(p.name || p.person || '', { ...opts, team: p.team || opts.team, league: p.league || opts.league }));
  return out;
}

// The composer's shared input shape (frameup-compose.js input.headshots): PNG = cut-out on a team-colour tile.
function toComposeHeadshot(best) {
  if (!best) return null;
  return { url: best.url, src: best.url, person: best.name, team: best.team || undefined, cutout: Boolean(best.transparent), teamColors: best.teamColors, credit: best.credit, source: best.source };
}

module.exports = {
  UA, LEAGUES, ESPN_SLUG, IMAGE_SOURCES, TABLE, DATA_URL, enabledSources,
  norm, aliasesFor, parseQuery, resolveTeam, sameTeam, teamsFromLogos, scoreRow, nameForms, jaroWinkler,
  rowsFromEspnRoster, rowsFromEspnRankings, rowsFromEspnField, rowsFromEspnSearch, mergeNhl, mergeMlb, mlbHeadshot,
  isDataUrl, imageSourceOf, proxyUrl, getJson, present, findHeadshot, findHeadshots, toComposeHeadshot,
  _test: { LIVE, rank, makeRow, SITE, SEARCH, NHL_API, MLB_API },
};
