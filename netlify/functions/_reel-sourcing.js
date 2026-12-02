'use strict';
// Reels v3 sourcing (server): the right picture for every scene, and the
// review pass that makes a reel "Ready to post" in one go.
//
//   sceneMedia({ plan, esStyle, judgements, exclude }, ctx)
//     Per scene: its subject (the director's, else derived), what the style
//     wants there (clip / photo / none), trusted clip candidates for that
//     subject (video-ads find-clips: the shared library first, live search
//     for at most LIMITS.liveSearches subjects; _clip-trust.js unchanged),
//     verified photos (_asset-service findPhotos -> _photo-verify: only
//     photos verified to show the person / team, with their focus and head
//     boxes) and the pick. A clip is picked only when the vision judge
//     confirmed its subject and moment (reel-clips.js GATE); the browser
//     samples the frames of `judgeQueue` and sends them to clip-judge. No
//     relevant clip -> a verified photo -> an infographic block. Never a
//     random clip, never an unverified photo.
//   review({ plan, picks, corpus }, ctx)
//     Code checks (media relevance, sourced numbers, text on the scale,
//     brand colours and order) plus one model call (REVIEW_TIER, Opus 5.5,
//     feature reels-review) that reads the scenes against their pictures and
//     sources. Safe fixes are applied; media problems come back as 'repick'.
//     A locked script (every v4 reel) never gets a voiceover rewrite.
//
// Costs (logged in frameup_ai_usage): clip search as video-ads-find-clips
// (cached 30 min per team, library first, $0.06 cap a live search), photo
// verification as reels-photo-verify (vision for at most LIMITS.visionSubjects
// subjects x 6 photos, ~$0.015 each; the rest by caption evidence, $0), the clip judge as
// reels-clip-judge ($0.03 a reel), the review as reels-review (~$0.001).
const C = require('../../reel-clips.js');
const F = require('../../reel-formats.js');
const RULES = require('../../frameup-rules.js');
const gatewayModule = () => require('./_ai-gateway.js');

// ─── Models: the one place this file picks them (AI-CORE's tier table later) ─
// Owner (2026-11-29): the best models. Photo verification for Reels runs on
// Opus 5.5 vision (Generate's own default stays 'best' in _photo-verify.js);
// the review on Opus 5.5. Opus always thinks: the caps leave room for it.
const REEL_PHOTO_VERIFY_TIER = 'top';
const PHOTO_VERIFY_CALL = { maxTokens: 6000, timeoutMs: 35000 };
const REVIEW_TIER = 'top';
const REVIEW_CALL = { effort: 'low', maxTokens: 6000, timeoutMs: 45000 };
const PHOTO_FEATURE = 'reels-photo-verify';
const REVIEW_FEATURE = 'reels-review';
const LIMITS = {
  scenes: 32, // v4 reels run 80-100 s in chapters
  subjects: 8, // clip subjects per reel (each walks the ladder)
  photoSubjects: 8, // photo searches per reel (subjects, cards, teams)
  budgetMs: 60000, // the whole scene-media call (2026-12-01 speed: was 100 s; media ready ~90 s after the plan)
  // 2026-12-01 (live: 0 clips placed): 6 paid live searches a reel (was 2),
  // Grok on every distinct subject up to grokCalls, the AI search plan and the
  // AI pre-screen once each (about $0.10-0.20 more a reel in all).
  liveSearches: 6, // paid live clip searches per reel (the rest: library + free sources)
  grokCalls: 8, // Grok (X search) runs per reel: one per subject, even on a free rung
  // The AI search plan's wait. The ladders no longer wait for it (its queries join when it
  // arrives), so it may take longer: live Sonnet timed out at 12 s (2026-12-01).
  planMs: 26000,
  prescreenMs: 15000,
  broadExtraSearches: 1, // "Find clips" (the person asked): one more live search ($0.06 cap)
  visionSubjects: 3, // photo vision checks per reel (Opus 5.5, ~$0.005 a photo; 3 x 4 photos ~ $0.06; verdicts cached 7 days per photo)
  visionPhotos: 4, // photos per vision check (Generate uses 12; a scene needs one good photo)
  clipsPerScene: 12,
  photosPerSubject: 4,
  searchMs: 25000,
  photoMs: 30000,
  reviewCorpus: 8000,
};
// Every clip sport (2026-12-01: NBA, WNBA, NHL, MLS, golf, tennis, F1 joined).
const CLIP_SPORTS = require('./_reel-sport.js').CLIP_SPORTS;
// Reels search windows: 21 days in season, 30 out of it (career and season
// scripts found nothing in the sports' own 5-7 days). A named older moment
// keeps its own window (ladderFor).
const REEL_WINDOW = { season: 21 * 24, offseason: 30 * 24 };
const BASE_SEASONS = { nfl: ['09-01', '02-15'], cfb: ['08-20', '01-25'], mlb: ['02-20', '11-05'] };
function reelWindowHours(sport, now = Date.now()) {
  const d = new Date(now);
  const md = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const base = BASE_SEASONS[sport];
  let inSeason;
  if (base) inSeason = base[0] <= base[1] ? md >= base[0] && md <= base[1] : md >= base[0] || md <= base[1];
  else { try { inSeason = require('../../clip-sports-more.js').inSeason(sport, now); } catch { inSeason = true; } }
  return inSeason ? REEL_WINDOW.season : REEL_WINDOW.offseason;
}
const AWAY_VIA = ['sport', 'colorx', 'color']; // find-clips widening: other teams' clips, never about the subject

const clean = (v, n = 200) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const money = usd => Number((Number(usd) || 0).toFixed(6));
const withTimeout = (promise, ms, fallback) => {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback).finally(() => clearTimeout(timer)),
    new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]);
};

// ─── Defaults (tests inject their own) ──────────────────────────────────
function defaultDeps() {
  return {
    findClips: (body, track) => require('./video-ads.js').findClipsFor(body, track),
    rosterTeam: rosterTeamDefault,
    clipSearch: require('./_reel-clip-search.js'),
    clipTeams: require('./_clip-teams.js'),
    sources: require('../../video-ads-sources.js'),
    findPhotos: (args, ctx) => require('./_asset-service.js').findPhotos(args, ctx),
    verifyWithVision: (subject, photos, opts) => require('./_photo-verify.js').verifyWithVision(subject, photos, opts),
    judgeCache: require('./_reel-clip-judge.js').CACHE,
    confirmed: require('./_reel-clip-confirmed.js'),
    teams: require('../../video-ads-teams.js'),
    gateway: gatewayModule(),
    now: () => Date.now(),
    log: line => console.log(line),
  };
}

// The Gateway with every call logged under the Reels feature (photo-verify
// logs as generate-photo-pick by itself; read-only reuse, no change there).
function trackedGateway(gateway, feature) {
  return { ...gateway, aiText: args => gateway.aiText({ ...args, track: { ...(args && args.track), feature } }) };
}
// Photo verification for Reels: Opus 5.5 vision, with room for its thinking.
function photoVerifyGateway(gateway) {
  const tracked = trackedGateway(gateway, PHOTO_FEATURE);
  return { ...tracked, aiText: args => tracked.aiText({ ...args, tier: REEL_PHOTO_VERIFY_TIER, maxTokens: Math.max(Number(args && args.maxTokens) || 0, PHOTO_VERIFY_CALL.maxTokens), timeoutMs: Math.max(Number(args && args.timeoutMs) || 0, PHOTO_VERIFY_CALL.timeoutMs) }) };
}

const CLIP_FIELDS = ['url', 'handle', 'text', 'variants', 'durationMs', 'source', 'sourceKind', 'platform', 'teams', 'players', 'postedAt', 'ageHours', 'shortSide', 'via', 'subjectHit', 'trust', 'quality', 'rung', 'confirmed', 'thumb', 'play', 'featured'];
const slimClip = c => Object.fromEntries(CLIP_FIELDS.filter(k => c[k] !== undefined).map(k => [k, c[k]]));
// Only real photos of the named person / team go on a reel (bug 2026-11-27:
// an ES stat-card graphic "45 PTS / 9 AST / 4 MVP" passed as a verified photo
// of Aaron Rodgers on its title alone). A photo is kept when:
//   - it is not a graphic: the vision check did not flag it, the file is not
//     a PNG / GIF / SVG (ES graphics and templates), and its title, caption
//     and file name carry no graphic / stat-card words;
//   - and the vision check confirmed it, or (no vision for this subject) a
//     photo-agency caption names the subject. A title or file name alone is
//     never enough (graphics are titled with the player's name too).
// -> { ok, reason }
const GRAPHIC_WORDS = /\b(graphics?|infographic|stat ?cards?|stats? (?:card|graphic|line)|template|collage|screenshot|screen shot|poster|wallpaper|logo|thumbnail|illustration|vector|render(?:ing)?|mock-?up|edit|photoshop|quote card|tweet|meme|power rankings?|ranking graphic|split|side[- ]by[- ]side|vs\.? graphic)\b/i;
const STAT_TEXT = /\b\d+(?:\.\d+)?\s*(?:pts|ast|reb|yds|tds?|ints?|mvps?|ppg|rpg|apg|era|hrs?|rbis?)\b/i;
const GRAPHIC_FILE = /\.(?:png|gif|svg|webp)(?:$|[?#])/i;
function reelPhotoOk(p = {}) {
  if (!p || p.verified !== true) return { ok: false, reason: 'photo-unverified' };
  if (p.graphic === true || p.kind === 'graphic') return { ok: false, reason: 'graphic' };
  const file = String(p.sourceUrl || p.url || '');
  let fileName = '';
  try { fileName = decodeURIComponent(new URL(file, 'https://x.invalid').pathname.split('/').pop() || ''); } catch { fileName = file; }
  if (GRAPHIC_FILE.test(fileName)) return { ok: false, reason: 'graphic' };
  const text = `${p.title || ''} ${p.caption || ''} ${fileName.replace(/[-_]+/g, ' ')}`;
  if (GRAPHIC_WORDS.test(text) || STAT_TEXT.test(text)) return { ok: false, reason: 'graphic' };
  if (p.verifiedBy === 'vision') return { ok: true, reason: '' };
  if (p.verifiedBy === 'caption' && String(p.caption || '').trim().length >= 40) return { ok: true, reason: '' };
  return { ok: false, reason: 'photo-unverified' };
}
function photoOut(p) {
  return {
    url: p.url || p.src, sourceUrl: p.sourceUrl, verified: true, verifiedBy: p.verifiedBy || '',
    // What the UI may say: 'vision' = "Checked: shows the right person"; 'caption' = "Matched by its caption".
    checkedBy: p.verifiedBy === 'vision' ? 'vision' : 'caption',
    focus: p.focus || null, head: p.focal || p.head || null, kind: p.kind || '', shot: p.shot || p.detail || '',
    title: clean(p.title, 160), caption: clean(p.caption, 220), credit: clean(p.credit, 120), width: p.width || null, height: p.height || null,
    main: Boolean(p.main), rights: p.rights || null,
  };
}

// The search one subject needs (v3 helper, kept for the old tests / callers).
function searchKey(subject, sport, teams) {
  const teamName = subject.type === 'team' ? subject.name : subject.team;
  const team = teamName && teams && teams.findTeam ? teams.findTeam(teamName, sport) : null;
  return team ? `team:${team.name}` : `q:${C.norm([subject.name, subject.moment].filter(Boolean).join(' ')).slice(0, 80)}`;
}
const subjectHitLocal = (clip, subject) => {
  const name = C.norm(subject.name);
  if (!name) return false;
  return ` ${C.norm([clip.text, ...(clip.players || [])].join(' '))} `.includes(` ${name} `);
};
const isPerson = sub => sub && (sub.type === 'player' || sub.type === 'person');

// One subject's clip candidates: the confirmed library first (free, already
// judged), then the retry ladder (the AI search plan's queries first, then
// player+moment -> player+game -> team+game -> team), one find-clips call per
// rung, until a rung gives enough.
//   -> { clips, cost, rungs: [{ rung, n, cost, ms, error? }], reason, dropped }
// broad (the person pressed "Find clips"): every rung runs (no early stop on
// "enough") and recent rungs look back BROAD_WINDOW_HOURS instead of the
// sport's few days.
// need: how many on-subject candidates count as "enough" (scales with the
// beats this subject fills). Only a full-name match (a person) or a team
// match (a team) counts; a first-name hit ("Jalen Coker" for Jalen Hurts)
// never does, and a candidate tagged only with other teams is dropped before
// any judge sees it (2026-12-01 live: half the Eagles candidates were Panthers
// vs Buccaneers).
const BROAD_WINDOW_HOURS = 21 * 24;
function subjectTeamNames(sub, { sport, deps }) {
  const out = [];
  const add = name => {
    if (!name) return;
    out.push(name);
    const t = deps.clipTeams ? deps.clipTeams.findTeam(name, sport) : (deps.teams && deps.teams.findTeam ? deps.teams.findTeam(name, sport) : null);
    if (t) out.push(t.name, t.short);
  };
  add(sub.type === 'team' ? sub.name : sub.team);
  (sub.opponents || []).forEach(add);
  return [...new Set(out.map(n => C.norm(n)).filter(n => n.length >= 3))];
}
// The subject's sport: the reel's, else its team's (a nickname never crosses sports).
function sportOfSub(sub = {}, sport = '', deps = {}) {
  if (sport) return sport;
  const t = deps.clipTeams && (sub.team || sub.name) ? deps.clipTeams.findTeam(sub.team || sub.name) : null;
  return t ? t.sport : '';
}
// 2026-12-01 review: an account of another sport (@FlaPanthers for the NFL
// Panthers, @LAKings for the NBA Kings) is another team's clip, whatever its
// caption's nickname says.
const fromOtherSport = (c, sport, deps) => Boolean(sport && deps.sources && deps.sources.otherSport && (!c.platform || c.platform === 'x') && deps.sources.otherSport(c.handle, sport));
function teamMatch(c, names, deps, sport = '') {
  if (!names.length || fromOtherSport(c, sport, deps)) return false;
  const own = deps.sources && deps.sources.teamForHandle ? deps.sources.teamForHandle(c.handle) : '';
  const tags = [...(c.teams || []), own].filter(Boolean).map(t => C.norm(t));
  const text = ` ${C.norm(c.text)} `;
  return tags.some(t => names.includes(t)) || names.some(n => text.includes(` ${n} `));
}
// Clearly another team's clip: it comes from another sport's account, or it
// carries team tags (or a team account) and none of them, nor its caption,
// names the subject's team or opponent, nor does it name the subject in full.
function otherTeamOnly(c, sub, names, deps, sport = '') {
  const sp = sportOfSub(sub, sport, deps);
  if (fromOtherSport(c, sp, deps)) return true;
  if (!names.length || subjectHitLocal(c, sub)) return false;
  const own = deps.sources && deps.sources.teamForHandle ? deps.sources.teamForHandle(c.handle) : '';
  const tags = [...(c.teams || []), own].filter(Boolean);
  if (!tags.length) return false; // nothing says which team: the pre-screen / judge decide
  return !teamMatch(c, names, deps, sp);
}
// planP: the AI plan for this subject as a promise (2026-12-01 live: the plan
// timed out while every ladder waited for it): the code rungs start at once,
// the plan's queries join the ladder whenever they arrive.
async function clipsForSubject(sub, wants, { deps, sport, track, exclude, claimLive, refundLive, claimGrok = () => false, deadlineAt, now, broad = false, need = 2, plan = null, planP = null }) {
  const pool = new Map();
  const tried = [];
  let cost = 0;
  let dropped = 0;
  const names = subjectTeamNames(sub, { sport, deps });
  const keep = (c, rung, extra = {}) => {
    if (!c || !c.url || exclude.has(c.url) || pool.has(c.url)) return;
    if (!Array.isArray(c.variants) || !c.variants.length || AWAY_VIA.includes(c.via)) return;
    if (fromOtherSport(c, sport, deps) || (!extra.confirmed && otherTeamOnly(c, sub, names, deps, sport))) { dropped += 1; return; }
    pool.set(c.url, { ...slimClip(c), subjectHit: subjectHitLocal(c, sub), rung, ...extra });
    // Warm the roster for its title player now (annotateFeatured reads it later).
    prefetchFeatured(c, sport, { rosterTeam: deps.rosterTeam, token: track && track.token, clipTeams: deps.clipTeams });
  };
  // 1. Confirmed library.
  try {
    const keys = deps.confirmed ? deps.confirmed.keysFor(sub, { sport }) : [];
    const rows = keys.length ? await withTimeout(deps.confirmed.read(keys, { kind: wants === 'presser' ? 'presser' : 'clip', token: track && track.token }), 2500, []) : [];
    (rows || []).forEach(r => keep({ ...r.clip, url: r.url }, 'library', { confirmed: { relevance: r.relevance, moment: r.moment, segment: r.segment, rank: r.rank, kind: r.kind, key: r.key } }));
  } catch { /* the library never blocks a search */ }
  const goal = Math.max(2, Math.min(6, Number(need) || 2));
  const enough = () => {
    const list = [...pool.values()];
    if (list.filter(c => c.confirmed).length >= goal) return true;
    const onSubject = isPerson(sub) ? list.filter(c => c.confirmed || c.subjectHit) : list.filter(c => c.confirmed || teamMatch(c, names, deps, sport));
    return onSubject.length >= (isPerson(sub) ? goal : goal + 2);
  };
  if (enough() && !broad) return { clips: [...pool.values()], cost, rungs: [{ rung: 'library', n: pool.size }], reason: '', dropped };
  if (!sport) return { clips: [...pool.values()], cost, rungs: tried, reason: pool.size ? '' : 'no-sport', dropped };
  // 2. The ladder: the AI plan's queries lead; its trusted accounts ride on every rung.
  let accounts = plan && Array.isArray(plan.accounts) ? plan.accounts : [];
  const reelWin = reelWindowHours(sport, now());
  const seenQ = new Set();
  const aiSteps = p => (p && Array.isArray(p.queries) ? p.queries : []).filter(q => { const k = C.norm(q); if (seenQ.has(k)) return false; seenQ.add(k); return true; })
    .map(q => ({ rung: p.code ? 'quoted' : 'ai', body: { query: q, ...(wants === 'presser' ? { kind: 'presser' } : {}) } }));
  const steps = [...aiSteps(plan), ...C.ladderFor(sub, wants, { now: now() })];
  let aiAdded = !planP;
  let planReady = aiAdded;
  let lateP = null;
  if (planP) planP.then(p => { lateP = p; planReady = true; }, () => { planReady = true; });
  let grokUsed = false;
  for (let i = 0; ; i += 1) {
    // The plan arrived: its queries go next, its trusted accounts ride on every later rung.
    if (!aiAdded && planReady) { aiAdded = true; steps.splice(i, 0, ...aiSteps(lateP)); if (lateP && Array.isArray(lateP.accounts) && lateP.accounts.length) accounts = lateP.accounts; }
    if (i >= steps.length) {
      // The code rungs are done and the plan is still coming: wait for it while there is time.
      if (!aiAdded && planP && deadlineAt - now() > 8000 && !(enough() && !broad)) { await withTimeout(planP, deadlineAt - now() - 8000, null); await Promise.resolve(); i -= 1; if (!planReady) break; continue; }
      break;
    }
    const step = steps[i];
    const left = deadlineAt - now();
    if (left < 4000) { tried.push({ rung: step.rung, n: 0, error: 'deadline' }); break; }
    const live = claimLive();
    // Grok (per-reel cap, LIMITS.grokCalls): once per subject on its first
    // searching rung, and on every live rung (a live search runs Grok too, so
    // it counts). Past the cap a rung is sent with grok: false (no Grok at all).
    const grok = (!grokUsed || live) ? claimGrok() : false;
    if (grok) grokUsed = true;
    const started = now();
    const win = step.body.windowHours ? step.body.windowHours : (broad ? Math.max(BROAD_WINDOW_HOURS, reelWin) : reelWin);
    const body = { ...step.body, windowHours: win, ...(accounts.length ? { accounts } : {}) };
    const res = await withTimeout(deps.findClips({ mode: 'find-clips', sport, subject: { type: isPerson(sub) ? 'player' : (sub.type === 'game' || sub.type === 'moment' ? 'moment' : sub.type), name: sub.name, team: sub.team || '', moment: sub.moment || '' }, ...body },
      { ...(track || {}), freeOnly: !live, grok, deadlineAt: deadlineAt - 1500 }), Math.min(LIMITS.searchMs, left - 1000), null);
    const spent = res && res.ok ? Number(res.cost) || 0 : 0;
    // The live slot comes back ONLY for a genuine cache or library answer (no
    // search ran). A failure or a timeout keeps it: a timed-out search keeps
    // running and billing (2026-12-01 review: 30 live searches for a cap of 6).
    if (live && res && res.ok && !spent && (res.cached === true || res.fromLibrary === true)) refundLive();
    cost += spent;
    const before = pool.size;
    if (res && res.ok) (res.clips || []).forEach(c => keep(c, step.rung));
    tried.push({ rung: step.rung, n: pool.size - before, cost: money(spent), ms: now() - started, ...(res ? (res.ok ? {} : { error: clean(res.error || 'failed', 60) }) : { error: 'timeout' }), ...(live ? { live: true } : {}), ...(grok ? { grok: true } : {}) });
    if (enough() && !broad) break;
  }
  const reason = pool.size ? '' : (tried.some(t => t.error === 'deadline') ? 'deadline' : tried.length && tried.every(t => t.error === 'timeout') ? 'timeout' : dropped ? 'other-teams' : 'no-candidates');
  return { clips: [...pool.values()], cost, rungs: tried, reason, dropped };
}

// ─── A player's OWN team, verified (2026-12-01 live bug) ─────────────────
// A code plan gave every player the first team its script named (the
// opponent): 5 Thunder beats got a Rockets-Lakers game labelled "LOS ANGELES
// LAKERS". A player's team now comes from the roster index (_headshots.js:
// frameup_headshots, else ESPN's public player search, by league) and only
// when the name matches. No verified team = no team gate, no team search, no
// team photo for that player: their own clips, else their photo.
//   -> { team, source } | null
async function rosterTeamDefault(name, sport, { token = '' } = {}) {
  const H = require('./_headshots.js');
  const r = await H.findHeadshot(name, { league: sport, token });
  if (!r || !r.ok || !r.best || !r.best.team) return null;
  const a = H.norm(name);
  const b = H.norm(r.best.name || '');
  if (!a || !b || (a !== b && H.jaroWinkler(a, b) < 0.94)) return null;
  return { team: r.best.team, source: r.source || 'roster' };
}
const ROSTER_MS = 5000;
// The roster team of every player a judgement names (its featured player
// first), so the picker can refuse another team's play on a player's or a
// team's beat (2026-12-01 live: a Nets block on a Thunder beat). Cached per
// name for 6 h; at most 8 lookups a call, 4 s each, in parallel.
const ROSTER_CACHE = new Map();
async function annotatePlayerTeams(judgements = {}, sport = '', { rosterTeam = rosterTeamDefault, token = '', clipTeams = null } = {}) {
  if (!sport || !judgements || typeof judgements !== 'object') return judgements;
  const teams = clipTeams || require('./_clip-teams.js');
  const names = new Set();
  Object.values(judgements).forEach(j => { if (j && typeof j === 'object') [j.actionPlayer, ...(Array.isArray(j.players) ? j.players : [])].map(n => clean(n, 40)).filter(n => n.split(' ').length >= 2).forEach(n => names.add(n)); });
  const list = [...names].slice(0, 8);
  const now = Date.now();
  await Promise.all(list.map(async n => {
    const key = `${sport}|${C.norm(n)}`;
    const hit = ROSTER_CACHE.get(key);
    if (hit && now - hit.at < 6 * 3600e3) return;
    const r = await withTimeout(Promise.resolve().then(() => rosterTeam(n, sport, { token })), 4000, null);
    const t = r && r.team ? (teams.findTeam(r.team, sport) || { name: clean(r.team, 60) }).name : '';
    ROSTER_CACHE.set(key, { at: now, team: t });
    if (ROSTER_CACHE.size > 500) ROSTER_CACHE.delete(ROSTER_CACHE.keys().next().value);
  }));
  Object.values(judgements).forEach(j => {
    if (!j || typeof j !== 'object') return;
    const pt = {};
    [j.actionPlayer, ...(Array.isArray(j.players) ? j.players : [])].map(n => clean(n, 40)).filter(Boolean).forEach(n => { const e = ROSTER_CACHE.get(`${sport}|${C.norm(n)}`); if (e && e.team) pt[n] = e.team; });
    if (Object.keys(pt).length) j.playerTeams = pt;
  });
  return judgements;
}
// The player each clip's title leads with ("Brayden Burries with the and-1
// bucket"), with that player's roster team: clip.featured { name, team }.
// A team named first ("Oklahoma City Thunder win again") is its own team.
// Every pick then checks it, whatever gate it comes through (2026-12-01 live:
// old cached / library rows without actionTeam put a Bucks play on an SGA beat).
// One roster lookup per (sport, name) at a time, shared by every caller:
// found teams are kept 6 h, a miss 1 h, a failure or timeout 2 min (it is
// retried soon, never trusted as "no team").
const ROSTER_PENDING = new Map();
function rosterLookup(name, sport, { rosterTeam = rosterTeamDefault, token = '', clipTeams = null, ms = 8000 } = {}) {
  const key = `${sport}|${C.norm(name)}`;
  const hit = ROSTER_CACHE.get(key);
  const now = Date.now();
  if (hit && now - hit.at < (hit.team ? 6 * 3600e3 : hit.failed ? 120e3 : 3600e3)) return Promise.resolve(hit);
  if (ROSTER_PENDING.has(key)) return ROSTER_PENDING.get(key);
  const teams = clipTeams || require('./_clip-teams.js');
  const job = withTimeout(Promise.resolve().then(() => rosterTeam(name, sport, { token })).then(r => ({ r, ok: true }), () => ({ ok: false })), ms, { ok: false })
    .then(({ r, ok }) => {
      const t = r && r.team ? (teams.findTeam(r.team, sport) || { name: clean(r.team, 60) }).name : '';
      const entry = { at: Date.now(), team: t, ...(ok ? {} : { failed: true }) };
      ROSTER_CACHE.set(key, entry);
      if (ROSTER_CACHE.size > 500) ROSTER_CACHE.delete(ROSTER_CACHE.keys().next().value);
      return entry;
    })
    .finally(() => ROSTER_PENDING.delete(key));
  ROSTER_PENDING.set(key, job);
  return job;
}
// Starts the lookup for a candidate's title player as soon as the candidate
// is found (clipsForSubject), so annotateFeatured finds it warm.
function prefetchFeatured(clip, sport, opts = {}) {
  if (!sport || !clip || !opts.rosterTeam) return;
  const n = C.featuredFromText(clip.text);
  const teams = opts.clipTeams || require('./_clip-teams.js');
  if (n && !teams.findTeam(n, sport)) rosterLookup(n, sport, opts).catch(() => {});
}
// The player each clip's title leads with ("Brayden Burries with the and-1
// bucket"), with that player's roster team: clip.featured { name, team }.
// A team named first ("Oklahoma City Thunder win again") is its own team.
// EVERY clip object is annotated (2026-12-01 live: the same clip sits in
// several subjects' pools as separate objects; only one copy was annotated).
// A lookup that did not answer leaves team '' and the picker fails closed.
async function annotateFeatured(clips = [], sport = '', { rosterTeam = rosterTeamDefault, token = '', clipTeams = null, max = 32, ms = 10000 } = {}) {
  if (!sport) return clips;
  const teams = clipTeams || require('./_clip-teams.js');
  const list = (clips || []).filter(Boolean);
  const nameOf = new Map();
  list.forEach(c => { if (!nameOf.has(c.url)) nameOf.set(c.url, C.featuredFromText(c.text)); });
  const ask = [...new Set([...nameOf.values()].filter(Boolean))].filter(n => !teams.findTeam(n, sport)).slice(0, max);
  await withTimeout(Promise.all(ask.map(n => rosterLookup(n, sport, { rosterTeam, token, clipTeams: teams }))), ms, null);
  list.forEach(c => {
    const n = nameOf.get(c.url);
    if (!n) return;
    const asTeam = teams.findTeam(n, sport);
    const e = ROSTER_CACHE.get(`${sport}|${C.norm(n)}`);
    c.featured = { name: n, team: asTeam ? asTeam.name : (e && e.team) || '', ...(asTeam ? { isTeam: true } : {}), ...(!asTeam && (!e || e.failed) ? { unknown: true } : {}) };
  });
  return clips;
}
async function verifyPlayerTeams(scenes, { sport, deps, track, plan }) {
  const people = scenes.filter(s => isPerson(s.subject));
  const names = [...new Set(people.map(s => s.subject.name).filter(Boolean))].slice(0, 12);
  const found = new Map();
  if (sport && deps.rosterTeam) {
    await Promise.all(names.map(async n => {
      const r = await withTimeout(Promise.resolve().then(() => deps.rosterTeam(n, sport, { token: track && track.token })), ROSTER_MS, null);
      if (r && r.team) {
        const t = deps.clipTeams ? deps.clipTeams.findTeam(r.team, sport) : null;
        found.set(n, t ? t.name : clean(r.team, 60));
      }
    }));
  }
  people.forEach(s => {
    const sub = s.subject;
    const team = found.get(sub.name);
    if (sub.team && sub.team !== team) sub.scriptTeam = sub.team;
    if (team) { sub.team = team; sub.teamVerified = true; } else { delete sub.team; sub.teamVerified = false; }
    sub.key = sub.key || C.subjectKey(sub);
  });
  // Game / moment scenes: a team only when it is the script's own team (never an opponent), never verified for the team gate.
  return { verified: found.size, asked: names.length };
}

// The clip sport of a plan without one: its team, then its words.
function sportOfPlan(plan, beats = []) {
  try {
    const SPORT = require('./_reel-sport.js');
    const teamName = clean(plan.team && plan.team.name, 80);
    if (teamName) {
      const hits = SPORT.teamsNamed(teamName).filter(h => CLIP_SPORTS.includes(h.team.sport));
      if (hits.length && hits.every(h => h.team.sport === hits[0].team.sport)) return hits[0].team.sport;
    }
    const text = [plan.title, plan.script && plan.script.text, ...beats.map(b => [b.vo, b.text, b.media && b.media.subject && b.media.subject.team].filter(Boolean).join(' '))].filter(Boolean).join('\n').slice(0, 8000);
    return SPORT.inferSport(text).sport || '';
  } catch { return ''; }
}

async function sceneMedia(body = {}, ctx = {}) {
  const deps = { ...defaultDeps(), ...(ctx.deps || {}) };
  const now = deps.now || (() => Date.now());
  const started = now();
  const deadlineAt = started + (Number(ctx.budgetMs) || LIMITS.budgetMs);
  const plan = body.plan && typeof body.plan === 'object' ? body.plan : null;
  const allBeats = plan ? C.beatsOf(plan) : [];
  if (!plan || !allBeats.length) return { ok: false, status: 400, error: 'There is no reel to find pictures for yet.' };
  const style = C.styleOf(plan, body.esStyle || body.style || '');
  const exclude = new Set((Array.isArray(body.exclude) ? body.exclude : []).map(u => clean(u, 400)).filter(Boolean));
  const track = ctx.track || null;
  const aiAllowed = ctx.aiAllowed !== false;
  // No clip sport on the plan (a page-built plan, an older reel, a script
  // that names a player but no team): the plan's own words decide it. Before
  // 2026-11-28 such a reel searched nothing and every scene went static.
  const sport = CLIP_SPORTS.includes(plan.sport) ? plan.sport : (clean(plan.sport, 20) ? '' : sportOfPlan(plan, allBeats));
  // "Find clips": one more live search, every rung, a wider window.
  const broad = body.broaden === true || body.ladder === 'broad' || body.findClips === true;
  const capped = { clips: false, photos: false };
  const costs = { clips: 0, photos: 0, ai: 0 };

  const scenes = allBeats.slice(0, LIMITS.scenes).map(b => {
    const subject = C.subjectOfBeat(b, plan);
    const media = b.media && typeof b.media === 'object' ? b.media : {};
    const kind = C.MEDIA_KINDS.includes(media.kind) ? media.kind : '';
    const cards = kind === 'cards' ? (Array.isArray(media.cards) ? media.cards : []).slice(0, 4).map(c => ({ name: clean(c && c.name, 60), ...(c && c.tag ? { tag: clean(c.tag, 30) } : {}), ...(c && c.sticker ? { sticker: clean(c.sticker, 16) } : {}), photos: [] })).filter(c => c.name) : [];
    return {
      beatId: clean(b.id, 40), beat: b, block: b.block ? b.block.type || '' : '', module: b.module ? b.module.type || '' : '', kind, subject, wants: C.wantsFor(b, style),
      durMs: Number(b.durMs) || 0, clips: [], photos: [], teamPhotos: [], cards, noClipReason: '',
    };
  });
  // The reel's own team: the one its words are about (never the opponent the
  // script names first); then every player's own team from the roster.
  const planText = allBeats.map(b => b.vo || b.text || '').join(' ');
  let reelTeam = clean(plan.team && plan.team.name, 60);
  try {
    const st = require('./_reel-sport.js').scriptTeam(planText, sport);
    if (st.team) reelTeam = st.team.name;
    else if (reelTeam && st.opponents.some(t => t.name === reelTeam)) reelTeam = '';
    scenes.forEach(s => { if (!isPerson(s.subject) && s.subject.type !== 'team' && s.subject.team && st.opponents.some(t => t.name === s.subject.team)) delete s.subject.team; });
  } catch { /* keep the plan's team */ }
  const roster = await verifyPlayerTeams(scenes, { sport, deps, track, plan });
  // Moments (2026-12-01, live: the Eagles beat's moment never reached the
  // judge): every distinct moment of a subject key gets its own momentKey
  // (the first one the key itself, later ones "<key>#2" ...), so the judge
  // scores each moment and the gate reads the right one. Opponents named in a
  // moment ("against the Cowboys") are kept for the search and the team rules.
  const momentsByKey = new Map();
  scenes.forEach(s => {
    const sub = s.subject;
    if (sport && sub.moment) {
      try { const opp = require('./_reel-sport.js').teamsNamed(sub.moment).filter(h => h.team.sport === sport).map(h => h.team.name).filter(n => C.norm(n) !== C.norm(sub.team || sub.name)); if (opp.length) sub.opponents = [...new Set(opp)].slice(0, 2); } catch { /* no opponents */ }
    }
    if (!sub.moment) return;
    const list = momentsByKey.get(sub.key) || [];
    let i = list.findIndex(m => C.norm(m) === C.norm(sub.moment));
    if (i < 0) { list.push(sub.moment); i = list.length - 1; }
    momentsByKey.set(sub.key, list);
    sub.momentKey = i === 0 ? sub.key : `${String(sub.key).slice(0, 36)}#${i + 1}`;
  });
  const groupKey = s => `${s.wants === 'presser' ? 'p' : 'c'}|${s.subject.key}`;
  // ── Clips: per subject, confirmed library + the ladder ──
  const clipScenes = scenes.filter(s => s.wants === 'clip' || s.wants === 'presser');
  const groups = [...new Map(clipScenes.map(s => [groupKey(s), { key: groupKey(s), sub: s.subject, wants: s.wants }])).values()];
  groups.forEach(g => { g.beats = clipScenes.filter(s => groupKey(s) === g.key).length; });
  if (groups.length > LIMITS.subjects) capped.clips = true;
  let live = 0;
  const liveCap = LIMITS.liveSearches + (broad ? LIMITS.broadExtraSearches : 0);
  const claimLive = () => { if (!aiAllowed) return false; if (live >= liveCap) { capped.clips = true; return false; } live += 1; return true; };
  const refundLive = () => { live = Math.max(0, live - 1); };
  // Grok on every distinct subject (owner 2026-12-01), up to LIMITS.grokCalls a reel.
  let grokN = 0;
  const claimGrok = () => { if (!aiAllowed || grokN >= LIMITS.grokCalls) return false; grokN += 1; return true; };
  const ladders = {};
  const groupClips = {};
  const dropped = { otherTeams: 0, prescreen: 0 };
  // AI-led search (owner 2026-12-01): one Opus call turns every subject into
  // precise queries and the trusted accounts to search. AI off / free mode /
  // no answer in time: the code ladder alone, as before.
  const searchMod = deps.clipSearch || null;
  const aiCallVia = deps.aiCall || (args => require('./_ai-call.js').aiCall({ ...args, deps: { aiText: deps.gateway && deps.gateway.aiText } }));
  const aiDeps = { aiCall: aiCallVia, gateway: deps.gateway, teams: deps.clipTeams || deps.teams, sources: deps.sources };
  const live0 = groups.slice(0, LIMITS.subjects);
  // Speed (2026-12-01 live: 165 s): the plan call runs while the photos start;
  // each subject's ladder waits for it (Sonnet, a few seconds), never longer than planMs.
  let searchPlan = { plans: {}, cost: 0, skipped: aiAllowed ? 'none' : 'ai-off' };
  const planPromise = (searchMod && sport && aiAllowed && live0.length
    ? withTimeout(searchMod.planSearches(live0.map((g, i) => ({ id: `s${i + 1}`, name: g.sub.name, type: g.sub.type, team: g.sub.team || '', opponents: g.sub.opponents || [], moment: g.sub.moment || '', date: g.sub.date || '', wants: g.wants, sport })), { sport, track, aiAllowed, deps: aiDeps }), Math.min(LIMITS.planMs, Math.max(1000, deadlineAt - now() - 20000)), { plans: {}, cost: 0, skipped: 'timeout', errorCode: 'timeout' })
    : Promise.resolve(searchPlan)).then(r => {
    searchPlan = r || searchPlan;
    costs.ai += Number(searchPlan.cost) || 0;
    // A plan call that ran past our wait is still billed: its usual price is counted (estimated).
    if (searchPlan.skipped === 'timeout') { costs.ai += (searchMod && searchMod.LIMITS.estPlanUsd) || 0; costs.aiEstimated = true; }
    return searchPlan;
  });
  const codePlansAll = searchMod && searchMod.codePlans && sport ? searchMod.codePlans(live0.map((g, i) => ({ id: `s${i + 1}`, name: g.sub.name, type: g.sub.type, team: g.sub.team || '', moment: g.sub.moment || '', wants: g.wants, sport })), { sport, sources: deps.sources, teams: deps.clipTeams }) : {};
  const ladderDeadline = deadlineAt - (searchMod && aiAllowed ? LIMITS.prescreenMs + 3000 : 0);
  const clipWork = live0.map(async (g, i) => {
    const mine = scenes.filter(s => groupKey(s) === g.key); // fixed before a presser beat may switch to clip
    const planP = planPromise.then(sp => (sp && sp.plans && sp.plans[`s${i + 1}`]) || null);
    // The code's own quoted queries start at once; the AI plan's join when it answers.
    const codePlan = searchMod && searchMod.codePlans ? (codePlansAll[`s${i + 1}`] || null) : null;
    // The ladder stops early enough to leave the pre-screen its time (live 2026-12-01:
    // the searches ran to the deadline, so the pre-screen always timed out).
    let res = await clipsForSubject(g.sub, g.wants, { deps, sport, track, exclude, claimLive, refundLive, claimGrok, deadlineAt: ladderDeadline, now, broad, need: 1 + g.beats, plan: codePlan, planP });
    // A press-conference beat with no presser anywhere (live NBA 2026-12-01):
    // the person's own game footage instead of a photo (still checked by the judge).
    if (g.wants === 'presser' && !res.clips.length && isPerson(g.sub)) {
      const alt = await clipsForSubject(g.sub, 'clip', { deps, sport, track, exclude, claimLive, refundLive, claimGrok, deadlineAt: ladderDeadline, now, broad, need: 2, plan: null });
      if (alt.clips.length) {
        res = { ...alt, cost: res.cost + alt.cost, rungs: [...res.rungs, ...alt.rungs], dropped: (res.dropped || 0) + (alt.dropped || 0) };
        mine.forEach(s => { s.wants = 'clip'; s.presserFallback = true; });
      } else res = { ...res, cost: res.cost + alt.cost, rungs: [...res.rungs, ...alt.rungs] };
    }
    costs.clips += res.cost;
    dropped.otherTeams += res.dropped || 0;
    ladders[g.key] = res.rungs;
    const rungOrder = r => (['library', 'ai', 'quoted'].includes(r) ? -1 : C.RUNGS.indexOf(r));
    groupClips[g.key] = res.clips.sort((a, b) => (Boolean(b.confirmed) - Boolean(a.confirmed)) || (b.subjectHit - a.subjectHit) || (rungOrder(a.rung) - rungOrder(b.rung))).slice(0, LIMITS.clipsPerScene);
    mine.forEach(s => { s.clips = groupClips[g.key]; s.noClipReason = res.reason; s.ladderKey = g.key; });
    g.scenes = mine;
  });
  scenes.filter(s => (s.wants === 'clip' || s.wants === 'presser') && !live0.some(g => g.key === groupKey(s))).forEach(s => { s.noClipReason = 'subject-cap'; });
  // The cheap AI pre-screen (Sonnet), before the Opus judge pays for a clip:
  // drops clear wrong-player / wrong-game candidates. Library-confirmed clips
  // and candidates whose own caption or tags name the subject, its team or the
  // opponent are never sent to it (and never dropped).
  let prescreenInfo = { skipped: 'none', cost: 0 };
  const prescreenWork = Promise.all(clipWork).then(async () => {
    // Whose play each candidate's title shows (roster), before any pick or judge.
    try {
      const all = live0.flatMap(g => groupClips[g.key] || []);
      if (deps.rosterTeam) await annotateFeatured(all, sport, { rosterTeam: deps.rosterTeam, token: track && track.token, clipTeams: deps.clipTeams, ms: Math.max(3000, Math.min(12000, deadlineAt - now() - 2000)) });
    } catch { /* the judge's own actionTeam still applies */ }
    if (!searchMod || !aiAllowed) { prescreenInfo = { skipped: aiAllowed ? 'none' : 'ai-off', cost: 0 }; return; }
    const pairs = [];
    live0.forEach(g => (groupClips[g.key] || []).forEach(c => { if (!c.confirmed) pairs.push({ clip: c, sub: g.sub, gk: g.key }); }));
    if (!pairs.length) return;
    const res = await withTimeout(searchMod.prescreen(pairs, { sport, track, aiAllowed, deps: aiDeps }), Math.min(LIMITS.prescreenMs, Math.max(1000, deadlineAt - now() - 5000)), null);
    if (!res) { const est = searchMod.LIMITS.estPrescreenUsd || 0; costs.ai += est; costs.aiEstimated = true; prescreenInfo = { skipped: 'timeout', cost: est, estimated: true }; return; }
    prescreenInfo = { skipped: res.skipped || '', ...(res.errorCode ? { errorCode: res.errorCode } : {}), cost: res.cost || 0, dropped: res.drop ? res.drop.size : 0 };
    costs.ai += Number(res.cost) || 0;
    if (!res.drop || !res.drop.size) return;
    const gone = new Map();
    [...res.drop].forEach(i => { const p = pairs[i]; if (p) gone.set(p.gk, new Set([...(gone.get(p.gk) || []), p.clip.url])); });
    gone.forEach((urls, gk) => {
      dropped.prescreen += urls.size;
      groupClips[gk] = (groupClips[gk] || []).filter(c => !urls.has(c.url));
      (live0.find(g => g.key === gk)?.scenes || []).forEach(s => { s.clips = groupClips[gk]; if (!s.clips.length && !s.noClipReason) s.noClipReason = 'prescreen'; });
    });
  });

  // ── Photos: verified only ──
  // Who needs one, most important first: photo / cutout / cards beats, then
  // beats that would not move without a picture (the motion rule), then the
  // fallback for clip beats, then the teams (the last rung of the photo ladder).
  const photoGateway = deps.gateway && deps.gateway.gatewayConfigured && deps.gateway.gatewayConfigured() ? photoVerifyGateway(deps.gateway) : null;
  const needsMotion = s => s.wants === 'none' && !C.hasAnimatedModule(s.beat) && s.kind !== 'none';
  const wantPhoto = [];
  const addPhoto = (sub, why) => { if (sub && sub.name && !wantPhoto.some(w => w.sub.key === sub.key && w.sub.type === sub.type)) wantPhoto.push({ sub, why }); };
  scenes.filter(s => s.wants === 'photo' && s.kind !== 'cards').forEach(s => addPhoto(s.subject, 'photo'));
  scenes.filter(s => s.kind === 'cards').forEach(s => s.cards.forEach(c => addPhoto(C.subjectOfBeat({ subject: { type: 'player', name: c.name } }, plan), 'card')));
  scenes.filter(needsMotion).forEach(s => addPhoto(s.subject, 'motion'));
  clipScenes.forEach(s => addPhoto(s.subject, 'fallback'));
  const teamNames = [...new Set([reelTeam, ...scenes.map(s => s.subject.team)].map(t => clean(t, 60)).filter(Boolean))].slice(0, 2);
  teamNames.forEach(t => addPhoto({ type: 'team', name: t, team: t, key: C.subjectKey({ name: t }) }, 'team'));
  const photoSubjects = wantPhoto.slice(0, LIMITS.photoSubjects);
  if (wantPhoto.length > LIMITS.photoSubjects) capped.photos = true;
  const names = photoSubjects.filter(w => isPerson(w.sub)).map(w => w.sub.name);
  const photosByKey = new Map();
  const photoDrops = {};
  let visionUsed = 0;
  const photoWork = photoSubjects.map(async ({ sub }) => {
    const vision = aiAllowed && photoGateway && visionUsed < LIMITS.visionSubjects;
    if (vision) visionUsed += 1; else if (aiAllowed && photoGateway) capped.photos = true;
    const args = isPerson(sub)
      ? { person: sub.name, sport: plan.sport || '', teams: sub.team ? [sub.team] : [], others: names.filter(n => n !== sub.name), count: LIMITS.photosPerSubject }
      : sub.type === 'team' ? { team: sub.name, query: sub.name, sport: plan.sport || '', count: LIMITS.photosPerSubject }
        : { query: sub.name, team: sub.team || '', sport: plan.sport || '', count: LIMITS.photosPerSubject };
    const photoCtx = {
      email: track && track.email, token: track && track.token, gated: true,
      deps: { verify: vision ? (subject, photos, opts) => deps.verifyWithVision(subject, photos, { ...opts, max: Math.min(Number(opts && opts.max) || LIMITS.visionPhotos, LIMITS.visionPhotos), gateway: photoGateway }) : null, vision: null },
    };
    const res = await withTimeout(deps.findPhotos(args, photoCtx), Math.max(3000, Math.min(LIMITS.photoMs, deadlineAt - now())), null);
    if (!res || res.ok === false) return;
    costs.photos += Number(res.cost) || 0;
    const kept = [];
    (res.photos || []).forEach(p => {
      if (!p || !(p.url || p.src) || !p.sourceUrl || exclude.has(p.sourceUrl) || exclude.has(p.url)) return;
      const ok = reelPhotoOk(p);
      if (ok.ok) kept.push(photoOut(p)); else photoDrops[ok.reason] = (photoDrops[ok.reason] || 0) + 1;
    });
    photosByKey.set(`${sub.type === 'team' ? 'team' : 'x'}|${sub.key}`, kept);
  });
  await Promise.all([prescreenWork, ...photoWork]);
  const photosOf = sub => photosByKey.get(`x|${sub.key}`) || (sub.type === 'team' ? photosByKey.get(`team|${sub.key}`) : null) || [];
  scenes.forEach(s => {
    s.photos = photosOf(s.subject);
    // A player's team photo only from their verified team (never the reel's team as a guess).
    const team = clean(s.subject.team || (isPerson(s.subject) ? '' : reelTeam), 60);
    s.teamPhotos = team ? photosByKey.get(`team|${C.subjectKey({ name: team })}`) || [] : [];
    s.cards.forEach(c => { c.photos = photosByKey.get(`x|${C.subjectKey({ name: c.name })}`) || []; });
  });

  // ── Judgements: what the browser sent (validated) + this server's cache ──
  const judgements = {};
  const sent = body.judgements && typeof body.judgements === 'object' ? body.judgements : {};
  Object.entries(sent).slice(0, 60).forEach(([url, raw]) => { const j = C.validateJudgement(raw); if (j) judgements[clean(url, 400)] = j; });
  const t = now();
  scenes.forEach(s => s.clips.forEach(c => {
    if (judgements[c.url]) return;
    const hit = deps.judgeCache && deps.judgeCache.get(c.url);
    if (hit && t - hit.at < 6 * 3600e3) judgements[c.url] = hit.j;
  }));
  const gw = deps.gateway;
  const judgeAvailable = Boolean(aiAllowed && gw && gw.gatewayConfigured && gw.gatewayConfigured() && !(gw.featureDisabled && gw.featureDisabled('reels-clip-judge')));
  await planPromise; // its outcome is reported (it is bounded by planMs)
  const picks = C.gatedPicks(scenes, { judgements, judgeAvailable });
  const judgedFor = (url, key) => Boolean(judgements[url] && judgements[url].relevance && key in judgements[url].relevance);
  // A library row skips the judge only for the subject it was confirmed for
  // (a team-key row on a person's scene is judged for the person).
  const confirmsSubject = (s, c) => Boolean(c.confirmed) && !(isPerson(s.subject) && c.confirmed.key && !/^(?:player|person):/.test(String(c.confirmed.key)));
  const confirmedUrls = new Set(scenes.flatMap(s => s.clips.filter(c => confirmsSubject(s, c)).map(c => c.url)));
  // A person's clip is judged for their team too (the team gate): a verdict without the team key is judged again.
  const teamKeyOf = new Map(clipScenes.filter(s => C.teamGateOk(s.subject)).map(s => [s.subject.key, C.subjectKey({ name: s.subject.team })]));
  const judgeQueue = judgeAvailable ? C.judgeQueue(clipScenes, { judged: (url, key) => confirmedUrls.has(url) || (judgedFor(url, key) && (!teamKeyOf.has(key) || judgedFor(url, teamKeyOf.get(key)))) }) : [];

  // The judge's subject list: one row per key (its first moment, if any),
  // plus one row per further moment of that key under its momentKey, so every
  // distinct moment is scored (2026-12-01: rows deduped by key lost moments).
  const rowOf = (s, key, moment) => ({ key, label: s.subject.name, type: s.subject.type, ...(s.subject.team ? { team: s.subject.team } : {}), ...(s.subject.date ? { date: s.subject.date } : {}), ...(moment ? { moment } : {}), wants: s.wants });
  // The judge reads at most 12 rows, so the order matters: the clip beats'
  // subjects, then their teams (the team gate: live, the team carried every
  // clip), then further moments, then the other beats' subjects.
  const base = [];
  const teamRows = [];
  const extraMoments = [];
  const others = [];
  const has = key => [...base, ...teamRows, ...extraMoments, ...others].some(x => x.key === key);
  clipScenes.forEach(s => { const k = s.subject.key; if (!has(k)) base.push(rowOf(s, k, (momentsByKey.get(k) || [])[0] || '')); });
  // The team of every person (or game / moment) on a clip scene is judged too,
  // so a game clip of the right team can carry the scene when no clip shows
  // the subject (the ladder's team rung; before 2026-11-28 the judge rated
  // team clips only against the player, 5-6 of 10, and the gate refused every one).
  clipScenes.forEach(s => {
    const team = clean(s.subject.team, 60);
    if (!C.teamGateOk(s.subject) || !team) return;
    const key = C.subjectKey({ name: team });
    if (!has(key)) teamRows.push({ key, label: team, type: 'team', team, wants: s.wants === 'presser' ? 'presser' : 'clip' });
  });
  clipScenes.forEach(s => { const mk = s.subject.momentKey; if (mk && mk !== s.subject.key && !has(mk)) extraMoments.push(rowOf(s, mk, s.subject.moment)); });
  scenes.filter(s => !clipScenes.includes(s)).forEach(s => { const k = s.subject.key; if (!has(k)) others.push(rowOf(s, k, (momentsByKey.get(k) || [])[0] || '')); });
  const subjects = [...base, ...teamRows, ...extraMoments, ...others];
  const picksById = {};
  const beats = scenes.map(s => {
    const p = picks[s.beatId] || { kind: 'none', failures: [] };
    picksById[s.beatId] = p;
    const motion = C.motionFor(s.beat, p);
    const j = url => judgements[url];
    return {
      beatId: s.beatId, ...(s.beat.chapterId ? { chapterId: s.beat.chapterId } : {}), block: s.block, module: s.module, kind: s.kind || s.wants, wants: s.wants, subject: s.subject,
      clips: s.clips.map(c => {
        const jj = j(c.url);
        const rel = jj && jj.relevance && Number.isFinite(jj.relevance[s.subject.key]) ? jj.relevance[s.subject.key] : (c.confirmed ? c.confirmed.relevance : null);
        const mom = C.momentOf(jj, s.subject);
        const want = s.wants === 'presser' ? 'presser' : 'clip';
        const pass = jj && jj.relevance && s.subject.key in jj.relevance ? C.passesGate(jj, s.subject, C.GATE, want) : (confirmsSubject(s, c) ? true : (!judgeAvailable && C.textGate(c, s.subject, want)));
        const teamKey = C.teamGateOk(s.subject) ? C.subjectKey({ name: s.subject.team }) : '';
        const teamPass = !pass && teamKey && jj && jj.relevance && teamKey in jj.relevance && C.passesGate(jj, { type: 'team', name: s.subject.team, key: teamKey }, C.GATE, want);
        const teamLib0 = !pass && !teamPass && teamKey && c.confirmed && !confirmsSubject(s, c);
        // Whose play it is decides too, whatever the gate (2026-12-01).
        const fits = C.playFits(jj || null, (teamPass || teamLib0) ? 'team' : 'judge', s.subject, s.subject.team || '', c);
        const teamLib = teamLib0 && fits;
        if (!fits) return { ...c, relevance: rel, moment: mom, judged: Boolean(jj), gate: '', otherTeamPlay: true, aiChecked: Boolean(jj), score: 0 };
        // Another player's play on a person's beat is team footage, whatever passed it (2026-12-02).
        const fp = pass && isPerson(s.subject) ? C.playOf(jj || null, c).player : '';
        const asTeam = Boolean(fp && C.norm(fp) !== C.norm(s.subject.name));
        if (asTeam && !(teamKey && C.playFits(jj || null, 'team', s.subject, s.subject.team || '', c))) return { ...c, relevance: rel, moment: mom, judged: Boolean(jj), gate: '', otherPlayer: true, aiChecked: Boolean(jj), score: 0 };
        return { ...c, relevance: rel, moment: mom, judged: Boolean(jj), gate: asTeam ? 'team' : pass ? (jj ? 'judge' : confirmsSubject(s, c) ? 'library' : 'text') : (teamPass || teamLib) ? 'team' : '', aiChecked: Boolean((pass && (jj || confirmsSubject(s, c))) || teamPass || teamLib), score: C.judgedScore(c, C.subjectFor({ subject: s.subject }, plan), jj || null).score };
      }),
      photos: s.photos, teamPhotos: s.teamPhotos, ...(s.cards.length ? { cards: s.cards } : {}),
      pick: {
        kind: p.kind,
        ref: (p.kind === 'clip' || p.kind === 'presser') ? p.clip.url : (p.kind === 'photo' || p.kind === 'cutout') ? p.photo.url : '',
        ...(p.segment ? { segment: p.segment } : {}),
        ...((p.kind === 'clip' || p.kind === 'presser') ? { relevance: p.relevance, moment: p.moment, gate: p.gate, aiChecked: Boolean(p.aiChecked), confirmed: C.isConfirmedPick(p), ...(p.label ? { label: p.label, team: p.team } : {}), ...(p.rung ? { rung: p.rung } : {}) } : {}),
        ...(p.kenBurns ? { kenBurns: p.kenBurns } : {}),
        ...(p.cards ? { cards: p.cards } : {}),
        ...(p.cutout ? { cutout: true } : {}),
        ...(p.kind === 'none' && p.fallback ? { fallback: p.fallback } : {}),
        why: p.why || '',
      },
      motion, motionOk: motion !== 'none', failures: p.failures || [],
      ladder: ladders[s.ladderKey || groupKey(s)] || [],
      ...(s.presserFallback ? { presserFallback: true } : {}),
    };
  });
  const summary = C.motionSummary({ beats: scenes.map(s => s.beat) }, picksById);
  const stats = C.sourcingStats({ beats: scenes.map(s => s.beat) }, picksById);
  const cost = costs.clips + costs.photos + costs.ai;
  const ms = now() - started;
  if (deps.log) {
    // stage 'server': the picks before the browser's judge (the final shares are the page's).
    try { deps.log(`reels-sourcing ${JSON.stringify({ stage: 'server', roster, sport: sport || 'none', planSport: plan.sport || '', broad, beats: stats.beats, clip: stats.clip, photo: stats.photo, module: stats.module, none: stats.none, failures: stats.failures, rungs: stats.rungs, cost: money(cost), aiCost: money(costs.ai), ms, liveSearches: live, grok: grokN, aiPlan: Object.keys(searchPlan.plans || {}).length, aiPlanSkipped: searchPlan.skipped || '', aiPlanError: searchPlan.errorCode || '', prescreen: prescreenInfo, dropped })}`); } catch { /* logging never breaks sourcing */ }
  }
  return {
    ok: true, v: 4, esStyle: style, sport, broad, beats, judgeQueue, subjects, photoDrops,
    clipCount: summary.clipCount, needsClips: summary.needsClips, motionOk: summary.motionOk, actions: summary.actions, stats: { ...stats, stage: 'server' }, roster, reelTeam, ms,
    judge: { ready: judgeAvailable, maxClips: C.JUDGE.maxClips, perCall: C.JUDGE.perCall, maxUsdPerReel: C.JUDGE.maxUsdPerReel, threshold: { relevance: C.GATE.relevance, moment: C.GATE.moment } },
    cost: money(cost), costs: { clips: money(costs.clips), photos: money(costs.photos), ai: money(costs.ai), ...(costs.aiEstimated ? { aiEstimated: true } : {}) }, capped,
    search: { live, grok: grokN, aiPlan: Object.keys(searchPlan.plans || {}).length, ...(searchPlan.skipped ? { aiPlanSkipped: searchPlan.skipped } : {}), ...(searchPlan.errorCode ? { aiPlanError: searchPlan.errorCode } : {}), ...(searchPlan.model ? { aiPlanModel: searchPlan.model } : {}), prescreen: prescreenInfo, dropped },
  };
}

// ─── Confirmed-clip library: judge results + people's choices ───────────
// Clips that pass the gate for a subject are kept per subject key with their
// best segment (clip-judge mode). Only trusted clips whose files sit on a
// trusted media host are stored; relevance comes from our own judge.
//   clips: the judge request's clips ({ url, handle, text, meta? })
//   subjects: [{ key, label, type, team?, date?, moment?, wants? }]
async function confirmJudged({ clips = [], subjects = [], judgements = {}, sport = '' } = {}, { deps: injected } = {}) {
  const store = (injected && injected.confirmed) || require('./_reel-clip-confirmed.js');
  const TRUST = (injected && injected.trust) || require('./_clip-trust.js');
  const subs = (Array.isArray(subjects) ? subjects : []).slice(0, 12).map(s => ({ key: C.norm(s && s.key).slice(0, 40), name: clean(s && s.label, 60), type: ['player', 'person', 'team', 'game', 'moment'].includes(s && s.type) ? s.type : 'player', team: clean(s && s.team, 60), date: clean(s && s.date, 20), moment: clean(s && s.moment, 60), wants: s && s.wants === 'presser' ? 'presser' : 'clip' })).filter(s => s.key && s.name);
  const entries = [];
  (Array.isArray(clips) ? clips : []).slice(0, C.JUDGE.perCall).forEach(raw => {
    const url = clean(raw && raw.url, 400);
    const j = judgements[url];
    const meta = raw && raw.meta && typeof raw.meta === 'object' ? raw.meta : null;
    if (!j || !meta) return;
    const variants = (Array.isArray(meta.variants) ? meta.variants : []).filter(v => v && TRUST.mediaHostTrusted(String(v.url || '')));
    if (!variants.length) return;
    const platform = clean(meta.platform, 24) || 'x';
    const handle = clean(meta.handle || (raw && raw.handle), 40);
    subs.forEach(sub => {
      if (!C.passesGate(j, sub, C.GATE, sub.wants)) return;
      // Never keep another team's play under this subject (2026-12-01).
      if (!C.playFits(j, 'judge', sub, sub.team)) return;
      const trusted = TRUST.isTrusted({ platform, handle, url, mediaUrl: platform === 'x' ? '' : variants[0].url, purpose: sub.wants === 'presser' ? 'presser' : '' });
      if (!trusted) return;
      store.keysFor(sub, { sport }).forEach(key => entries.push({
        key, url, kind: sub.wants, sport, relevance: j.relevance[sub.key], moment: j.moment && Number.isFinite(j.moment[sub.key]) ? j.moment[sub.key] : null, segment: j.segment || null,
        clip: { ...meta, url, handle, platform, variants, text: clean(meta.text || (raw && raw.text), 280), ...(j.actionTeam || j.actionPlayer || j.playerTeams ? { play: { actionTeam: j.actionTeam || '', actionPlayer: j.actionPlayer || '', playerTeams: j.playerTeams || {} } } : {}) },
      }));
    });
  });
  if (!entries.length) return { written: 0 };
  return store.confirm(entries);
}

// ─── Same-origin clip proxy (the browser's fallback) ────────────────────
// The browser downloads clip files straight from the trusted video CDNs
// (CORS *). When that fails (a CDN without CORS, a 403 to the browser, a
// network policy), it asks this proxy for the file in chunks of at most
// PROXY.chunk bytes (a Vercel response is capped at 4.5 MB; base64 adds a
// third). Allow-listed hosts only: _clip-trust.js MEDIA_HOSTS plus the exact
// hosts in CLIPS_MEDIA_HOSTS, https on 443, every redirect re-checked.
const PROXY = { chunk: 3 * 1024 * 1024, timeoutMs: 15000, maxRedirects: 3 };
function proxyHostAllowed(raw, env = process.env) {
  let u;
  try { u = new URL(String(raw)); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const TRUST = require('./_clip-trust.js');
  const extra = String(env.CLIPS_MEDIA_HOSTS || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
  return TRUST.mediaHostTrusted(u.toString()) || extra.includes(u.hostname.toLowerCase());
}
async function clipProxy(body = {}, { fetchImpl = fetch, env = process.env } = {}) {
  let url = clean(body.url, 800);
  if (!proxyHostAllowed(url, env)) return { ok: false, status: 400, error: 'That file is not on a trusted video host.' };
  const start = Math.max(0, Math.floor(Number(body.start) || 0));
  const end = start + PROXY.chunk - 1;
  let response = null;
  try {
    for (let hop = 0; hop <= PROXY.maxRedirects; hop += 1) {
      response = await fetchImpl(url, { headers: { Range: `bytes=${start}-${end}`, 'User-Agent': 'FrameUp/1.0 (+https://frameup.essentiallysports.com)' }, redirect: 'manual', signal: AbortSignal.timeout(PROXY.timeoutMs) });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const next = response.headers.get('location');
      const target = next ? new URL(next, url).toString() : '';
      if (!target || !proxyHostAllowed(target, env)) return { ok: false, status: 502, reason: 'redirect', error: 'The video host redirected somewhere untrusted.' };
      url = target;
    }
  } catch (error) {
    return { ok: false, status: 504, reason: 'timeout', error: 'The video host did not answer.' };
  }
  if (!response || ![200, 206].includes(response.status)) {
    const status = response ? response.status : 0;
    return { ok: false, status: status === 404 || status === 410 ? 404 : 502, reason: status === 404 || status === 410 ? 'dead' : 'upstream', upstream: status, error: 'The clip file could not be fetched.' };
  }
  const type = response.headers.get('content-type') || 'video/mp4';
  if (!/video|octet-stream|binary|mp4/i.test(type)) return { ok: false, status: 502, reason: 'type', error: 'That is not a video file.' };
  // Read at most one chunk, even when the host ignored the Range header.
  const parts = [];
  let size = 0;
  const reader = response.body && response.body.getReader ? response.body.getReader() : null;
  if (reader) {
    while (size < PROXY.chunk) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(Buffer.from(value));
      size += value.length;
    }
    try { await reader.cancel(); } catch { /* already closed */ }
  } else {
    const buf = Buffer.from(await response.arrayBuffer());
    parts.push(buf); size = buf.length;
  }
  let bytes = Buffer.concat(parts);
  const range = response.status === 206 ? String(response.headers.get('content-range') || '') : '';
  const m = range.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/);
  let from = m ? Number(m[1]) : 0;
  let total = m && m[3] !== '*' ? Number(m[3]) : Number(response.headers.get('content-length')) || 0;
  if (!m && start > 0) {
    // The host sent the whole file from byte 0: skip to the asked start.
    bytes = bytes.subarray(Math.min(bytes.length, start));
    from = start;
  }
  bytes = bytes.subarray(0, PROXY.chunk);
  if (!bytes.length) return { ok: false, status: 416, reason: 'no-range', error: 'The video host does not serve parts of the file.' };
  if (!total) total = from + bytes.length;
  return { ok: true, bytes, from, to: from + bytes.length - 1, total, type: type.split(';')[0] };
}

// ─── Review ─────────────────────────────────────────────────────────────
// Numbers in the v3 blocks' fields (reel-formats numberFields knows the
// older blocks; these are checked here so a statTile cannot carry an
// unsourced number).
function v3BlockStrings(block) {
  const b = block && typeof block === 'object' ? block : {};
  const arr = v => (Array.isArray(v) ? v : []);
  const out = [];
  if (b.type === 'photoCard') out.push(b.label);
  if (b.type === 'statTiles') arr(b.tiles).forEach(t => out.push(t && t.value, t && t.label, t && t.chip));
  if (b.type === 'dotGrid') { out.push(b.total, b.title); arr(b.groups).forEach(g => out.push(g && g.n, g && g.label)); }
  if (b.type === 'streak') out.push(b.label);
  if (b.type === 'rankTile') out.push(b.kicker, b.rank, b.pos, b.chip);
  if (b.type === 'tagPill' || b.type === 'clipLabel') out.push(b.text);
  return out.filter(v => v != null && v !== '').map(String);
}
function unsourcedIn(beat, sourceSet, format) {
  const bad = new Set(F.unsourcedNumbers(beat, sourceSet, format));
  v3BlockStrings(beat.block).forEach(s => F.numbersIn(s).forEach(n => { if (!sourceSet.has(n)) bad.add(n); }));
  return [...bad];
}
const LINE_MAX = 14; // ES line / pill characters (reel-es LIMITS.lineChars)
const TEXT_WORDS = 9;
const SIGNALS = ['green', 'red'];
const KNOWN_BLOCKS = ['hook', 'statement', 'number', 'dots', 'compare', 'quote', 'endcard', 'photoCard', 'statTiles', 'dotGrid', 'streak', 'rankTile', 'tagPill', 'clipLabel'];

function wrapLines(text, max = LINE_MAX, n = 3) {
  const out = [];
  let line = '';
  String(text || '').split(/\s+/).filter(Boolean).forEach(w => {
    if (!line) line = w; else if (`${line} ${w}`.length <= max) line = `${line} ${w}`; else { out.push(line); line = w; }
  });
  if (line) out.push(line);
  return out.slice(0, n).map(l => l.slice(0, max + 6));
}
const stripNumber = (text, n) => String(text || '').replace(new RegExp(`[$#]?${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/,/g, ',?')}[%MK]?`, 'g'), '').replace(/\s+/g, ' ').trim();

// Code checks + safe fixes on a copy of the plan. -> { plan, issues }
function codeReview(planIn, { picks = {}, corpus = '', style = '' } = {}) {
  const plan = JSON.parse(JSON.stringify(planIn));
  const issues = [];
  const add = (beatId, kind, severity, problem, fix, fixed) => issues.push({ beatId, kind, severity, problem, fix, fixed: Boolean(fixed) });
  const sourceSet = F.numberSet(corpus);
  const haveCorpus = Boolean(String(corpus || '').trim());
  const beats = plan.beats || [];
  // Order: hook first, end card last.
  const hookAt = beats.findIndex(b => b && b.kind === 'hook');
  if (hookAt > 0) { beats.unshift(beats.splice(hookAt, 1)[0]); add(beats[0].id || 'b1', 'brand', 'warn', 'The hook was not the first scene.', 'reorder', true); }
  const ctaAt = beats.findIndex(b => b && b.kind === 'cta');
  if (ctaAt >= 0 && ctaAt !== beats.length - 1) { beats.push(beats.splice(ctaAt, 1)[0]); add(beats[beats.length - 1].id || '', 'brand', 'warn', 'The end card was not last.', 'reorder', true); }

  beats.forEach((beat, i) => {
    const id = beat.id || `b${i + 1}`;
    const block = beat.block && typeof beat.block === 'object' ? beat.block : null;
    // ── media ──
    const pick = picks[id];
    if (pick && (pick.kind === 'clip' || pick.kind === 'presser')) {
      // judge: under the gate is wrong; library: confirmed before; team: honest
      // team footage (labelled as the team); text: caption-matched, unjudged.
      const judgedOk = pick.gate === 'judge' ? Number(pick.relevance) >= C.GATE.relevance && (pick.moment == null || Number(pick.moment) >= C.GATE.moment) : ['library', 'team', 'text'].includes(pick.gate);
      if (!judgedOk) add(id, 'media', 'critical', 'This clip was not confirmed to show the scene\'s subject.', 'repick', false);
    } else if (pick && (pick.kind === 'photo' || pick.kind === 'cutout') && pick.verified !== true) {
      add(id, 'media', 'critical', 'This photo is not verified to show the subject.', 'repick', false);
    }
    // ── blocks we do not know draw as unknown boxes ──
    if (block && !KNOWN_BLOCKS.includes(block.type)) {
      beat.block = C.fallbackBlock({ ...beat, block: null });
      add(id, 'brand', 'critical', `Unknown block "${clean(block.type, 20)}".`, 'statement', true);
    }
    // ── facts ──
    if (haveCorpus) {
      const bad = unsourcedIn(beat, sourceSet, plan.format);
      if (bad.length) {
        const b = beat.block;
        if (b && b.type === 'statTiles') b.tiles = (b.tiles || []).filter(t => !bad.some(n => F.numbersIn(`${t.value} ${t.label} ${t.chip || ''}`).includes(n)));
        if (b && b.type === 'dotGrid' && bad.some(n => F.numbersIn(String(b.total)).includes(n))) beat.block = C.fallbackBlock({ ...beat, block: null, stat: null });
        if (b && b.type === 'rankTile' && bad.some(n => F.numbersIn(`${b.rank} ${b.chip}`).includes(n))) beat.block = C.fallbackBlock({ ...beat, block: null, stat: null });
        if (b && b.type === 'statTiles' && !b.tiles.length) beat.block = C.fallbackBlock({ ...beat, block: null, stat: null });
        bad.forEach(n => { beat.text = stripNumber(beat.text, n); beat.vo = stripNumber(beat.vo, n); });
        if (beat.stat && bad.some(n => F.numbersIn(String(beat.stat.value)).includes(n))) delete beat.stat;
        const still = unsourcedIn(beat, sourceSet, plan.format);
        add(id, 'fact', still.length ? 'critical' : 'warn', `Number${bad.length > 1 ? 's' : ''} not in the sources: ${bad.join(', ')}.`, 'drop-number', !still.length);
      }
    }
    // ── text on the scale ──
    if (F.wordCount(beat.text) > TEXT_WORDS) { beat.text = F.trimWords(beat.text, TEXT_WORDS); add(id, 'text', 'warn', 'On-screen line too long.', 'shorten', true); }
    const b = beat.block;
    if (b && Array.isArray(b.lines) && b.lines.some(l => String(l.text || '').length > LINE_MAX)) {
      const blue = (b.lines.find(l => l.color === 'blue') || {}).text || '';
      const lines = wrapLines(b.lines.map(l => l.text).join(' '));
      b.lines = lines.map((t, k) => ({ text: t, color: blue && blue.includes(t) ? 'blue' : (k === lines.length - 1 && lines.length > 1 && !blue ? 'blue' : 'ink') }));
      add(id, 'text', 'warn', 'A headline line was over 14 characters.', 'shorten', true);
    }
    if (b && Array.isArray(b.pills) && b.pills.some(p => String(p.text || '').length > LINE_MAX)) {
      b.pills = b.pills.map(p => ({ ...p, text: wrapLines(p.text, LINE_MAX, 1)[0] || p.text }));
      add(id, 'text', 'warn', 'A pill was over 14 characters.', 'shorten', true);
    }
    if (b && b.type === 'statTiles' && Array.isArray(b.tiles)) {
      if (b.tiles.length > 3) { b.tiles = b.tiles.slice(0, 3); add(id, 'brand', 'warn', 'More than 3 stat tiles.', 'trim', true); }
      b.tiles.forEach(t => { if (String(t.label || '').length > 18) { t.label = F.trimWords(t.label, 3).slice(0, 18); add(id, 'text', 'warn', 'A tile label was too long.', 'shorten', true); } });
    }
    if (b && (b.type === 'tagPill' || b.type === 'clipLabel') && String(b.text || '').length > 28) { b.text = String(b.text).slice(0, 28).replace(/\s+\S*$/, ''); add(id, 'text', 'warn', 'The pill text was too long.', 'shorten', true); }
    // ── brand colours: never yellow on screen; at most 2 signals ──
    if (b) {
      const colored = [...(b.pills || []), ...(b.lines || []), ...(b.items || []), ...(b.tiles || []), ...(b.type === 'number' ? [b] : [])];
      let yellow = false;
      colored.forEach(x => { ['color', 'tone'].forEach(k => { if (x[k] === 'yellow') { x[k] = 'blue'; yellow = true; } }); });
      if (b.type === 'tagPill' && b.tone === 'yellow') { b.tone = 'red'; yellow = true; }
      if (yellow) add(id, 'brand', 'warn', 'Yellow is for captions only.', 'recolor', true);
      const signals = new Set();
      let over = false;
      colored.forEach(x => ['color', 'tone'].forEach(k => {
        if (!SIGNALS.includes(x[k])) return;
        if (signals.size >= 2 && !signals.has(x[k])) { x[k] = 'ink'; over = true; } else signals.add(x[k]);
      }));
      if (over) add(id, 'brand', 'warn', 'More than two signal colours.', 'recolor', true);
    }
    // ── banned wording ──
    RULES.BANNED.forEach(rule => { if (rule.re.test(`${beat.text} ${beat.vo}`)) add(id, 'text', 'warn', rule.why, 'rewrite', false); });
  });
  // Video-first (Game Tape, and every v4 style): the motion rule wants at
  // least one confirmed clip in the reel (flagged, never blocked here).
  if (style === 'gametape' || C.STYLE_IDS.includes(style)) {
    const media = beats.filter(b => picks[b.id] && picks[b.id].kind !== undefined);
    const clips = media.filter(b => ['clip', 'presser'].includes(picks[b.id].kind)).length;
    if (style === 'gametape' && media.length >= 3 && clips / media.length < 0.5) add('', 'media', 'warn', `Only ${clips} of ${media.length} scenes have a relevant clip; the rest use verified photos or graphics.`, 'none', false);
    else if (media.length >= 2 && !clips) add('', 'media', 'warn', 'No scene has a confirmed clip yet: find clips before export.', 'find-clips', false);
  }
  plan.beats = beats;
  return { plan, issues };
}

const CTX = () => require('./_reel-ai-context.js');
let cachedReview = null;
function reviewSystem() {
  if (cachedReview) return cachedReview;
  const ctx = CTX();
  cachedReview = [
    'You are the last check on an EssentiallySports vertical sports reel before it is posted. Each scene has on-screen words, a voiceover line, a block or module, and the picture sourcing chose for it (a clip with what the vision judge saw and its score, a verified photo with its caption, or a graphic only).',
    ctx.PRODUCT,
    ctx.MOTION_BRAND,
    ctx.SOURCING,
    [
      'REPORT ONLY REAL PROBLEMS a viewer or the ES social team would notice:',
      '- media: the picture does not fit the words (wrong player, wrong team, wrong season or moment, a studio show or a graphic where footage of the play is needed). Judge from the judge note and caption; if they do not say, do not guess.',
      '- fact: an on-screen claim or number the SOURCES or the voiceover do not support.',
      '- text: on-screen words that are vague, too long, hype, or that contradict the voiceover.',
      'For a text problem you may give a fixed on-screen line ("text", 2-9 words, numbers only from SOURCES). When the scene says "script: locked" the voiceover is the editor\'s own words: NEVER give a "vo" for it. Otherwise you may give a fixed voiceover ("vo"). For a media problem give no text, only the problem.',
      'Reply with ONE JSON object only: {"issues":[{"beat":"<id>","kind":"media|fact|text","problem":"<= 14 words","text":"optional","vo":"optional, never for a locked script"}]}. No problems: {"issues":[]}.',
    ].join('\n'),
  ].join('\n\n');
  return cachedReview;
}
// A locked script: every v4 reel (plan.script.locked), or the page says so (keepVo).
const scriptLocked = (plan, body = {}) => Boolean(body.keepVo === true || plan.v === 4 || (plan.script && plan.script.locked) || Array.isArray(plan.chapters));

function reviewRequest(plan, picks, corpus, { locked = false } = {}) {
  const lines = (plan.beats || []).map((b, i) => {
    const id = b.id || `b${i + 1}`;
    const p = picks[id] || {};
    const how = p.gate === 'team' ? ` [TEAM FOOTAGE of ${p.team || 'the team'}, not the person; labelled as the team]` : p.gate === 'text' ? ' [not checked by the vision judge: its post names the subject]' : p.gate === 'library' ? ' [confirmed by the judge for this subject before]' : '';
    const pic = (p.kind === 'clip' || p.kind === 'presser') ? `${p.kind}: "${clean(p.note || p.text, 120)}"${p.relevance != null ? ` (judge ${p.relevance}/10)` : ''}${how}` : (p.kind === 'photo' || p.kind === 'cutout') ? `photo: "${clean(p.note || p.caption || p.title, 120)}"` : 'graphic only';
    const block = b.block && b.block.type ? b.block.type : b.kind;
    return `- ${id} [${block}] subject: ${clean(b.subject && b.subject.name, 60) || '-'} | text: "${clean(b.text, 90)}" | vo: "${clean(b.vo, 220)}" | picture: ${pic}`;
  });
  return [locked ? 'script: locked (the voiceover is the editor\'s own words; never give a "vo")' : 'script: editable', 'SCENES:', ...lines, 'SOURCES:', '<<<', clean(corpus, LIMITS.reviewCorpus) || '(none)', '>>>'].join('\n');
}

async function review(body = {}, ctx = {}) {
  const planIn = body.plan && typeof body.plan === 'object' ? body.plan : null;
  if (!planIn || !Array.isArray(planIn.beats) || !planIn.beats.length) return { ok: false, status: 400, error: 'There is no reel to review yet.' };
  const picksIn = body.picks && typeof body.picks === 'object' ? body.picks : {};
  const picks = {};
  Object.entries(picksIn).slice(0, 40).forEach(([id, p]) => {
    if (!p || typeof p !== 'object') return;
    picks[clean(id, 40)] = {
      kind: ['clip', 'presser', 'photo', 'cutout', 'cards', 'none'].includes(p.kind) ? p.kind : 'none', ref: clean(p.ref, 400),
      relevance: Number.isFinite(Number(p.relevance)) && p.relevance !== null ? Number(p.relevance) : null,
      moment: Number.isFinite(Number(p.moment)) && p.moment !== null ? Number(p.moment) : null,
      gate: ['judge', 'text', 'library', 'team'].includes(p.gate) ? p.gate : '', aiChecked: p.aiChecked === true, team: clean(p.team, 60), verified: p.verified === true, note: clean(p.note, 160),
    };
  });
  const corpus = clean(body.corpus, 12000);
  const style = C.styleOf(planIn, body.esStyle);
  const locked = scriptLocked(planIn, body);
  const checked = codeReview(planIn, { picks, corpus, style });
  const plan = checked.plan;
  const issues = checked.issues;
  let cost = 0;
  let model = '';
  const gw = (ctx.deps && ctx.deps.gateway) || gatewayModule();
  if (ctx.aiAllowed !== false && gw && gw.gatewayConfigured && gw.gatewayConfigured()) {
    try {
      const reply = await gw.aiText({
        tier: REVIEW_TIER, system: reviewSystem(), cacheSystem: true, json: true,
        messages: [{ role: 'user', content: reviewRequest(plan, picks, corpus, { locked }) }],
        effort: REVIEW_CALL.effort, maxTokens: REVIEW_CALL.maxTokens, timeoutMs: REVIEW_CALL.timeoutMs,
        track: ctx.track ? { ...ctx.track, feature: REVIEW_FEATURE } : undefined,
      });
      cost = Number(reply.cost) || 0;
      model = reply.model || '';
      const m = String(reply.text || '').match(/\{[\s\S]*\}/);
      let parsed = null;
      try { parsed = m ? JSON.parse(m[0]) : null; } catch { parsed = null; }
      const sourceSet = F.numberSet(corpus);
      (Array.isArray(parsed && parsed.issues) ? parsed.issues : []).slice(0, 10).forEach(row => {
        const beat = plan.beats.find((b, i) => (b.id || `b${i + 1}`) === clean(row && row.beat, 40));
        if (!beat) return;
        const id = beat.id || `b${plan.beats.indexOf(beat) + 1}`;
        const kind = ['media', 'fact', 'text'].includes(row.kind) ? row.kind : 'text';
        const problem = clean(row.problem, 120) || 'Flagged by the review.';
        if (kind === 'media') { add(id, 'media', 'critical', problem, 'repick', false); return; }
        // The editor's script is never rewritten (2026-11-29: the review could
        // replace a v4 beat's vo; the page then merged it in).
        const vo = row.vo && !locked ? row.vo : '';
        const next = { ...beat, text: row.text ? F.trimWords(clean(row.text, 90), TEXT_WORDS) : beat.text, vo: vo ? F.trimWords(clean(vo, 260), 40) : beat.vo };
        const safe = (row.text || vo) && !F.unsourcedNumbers({ text: next.text, vo: next.vo }, sourceSet, plan.format).length && !RULES.BANNED.some(r => r.re.test(`${next.text} ${next.vo}`));
        if (safe) {
          beat.text = next.text;
          beat.vo = next.vo;
          if (row.text && beat.block && beat.block.type === 'statement') {
            const lines = wrapLines(next.text.toUpperCase());
            beat.block.lines = lines.map((t, k) => ({ text: t, color: k === lines.length - 1 && lines.length > 1 ? 'blue' : 'ink' }));
          }
        }
        add(id, kind, kind === 'fact' && !safe ? 'critical' : 'warn', problem, 'rewrite', Boolean(safe));
      });
    } catch (error) {
      model = '';
    }
  }
  function add(beatId, kind, severity, problem, fix, fixed) { issues.push({ beatId, kind, severity, problem, fix, fixed: Boolean(fixed) }); }
  const ready = !issues.some(i => i.severity === 'critical' && !i.fixed);
  return { ok: true, ready, issues: issues.slice(0, 40), plan, cost: money(cost), model, esStyle: style };
}

module.exports = { rosterLookup, prefetchFeatured, ROSTER_PENDING, annotateFeatured, annotatePlayerTeams, ROSTER_CACHE, rosterTeamDefault, reelWindowHours, REEL_WINDOW, otherTeamOnly, teamMatch, fromOtherSport, REEL_PHOTO_VERIFY_TIER, REVIEW_TIER, REVIEW_CALL, PHOTO_VERIFY_CALL, reviewSystem, scriptLocked, sceneMedia, reelPhotoOk, confirmJudged, clipsForSubject, clipProxy, proxyHostAllowed, PROXY, review, codeReview, reviewRequest, get REVIEW_SYSTEM() { return reviewSystem(); }, PHOTO_FEATURE, REVIEW_FEATURE, LIMITS, v3BlockStrings, unsourcedIn, _test: { searchKey, trackedGateway, photoVerifyGateway, photoOut, wrapLines, stripNumber } };
