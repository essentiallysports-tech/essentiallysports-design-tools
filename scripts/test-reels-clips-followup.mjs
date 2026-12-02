#!/usr/bin/env node
// Reels CLIPS follow-up (2026-12-01, live NBA Thunder/SGA reel after the hotfix):
//   1. "Day'Ron Sharpe elevates for the big-time swat" (a NETS block, from a
//      Thunder-Nets game) went on a Chet Holmgren beat labelled THUNDER.
//   2. The AI search plan errored (aiPlanSkipped 'error', no code).
//   3. 254 s from Make to media ready (scene-media + judging ~165 s).
//   4. b2 (SGA) was judge-rejected; the failure said nothing more.
//   5. The press-conference beat found no candidates and went to a photo.
// Every network and AI call is mocked.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
process.env.AI_GATEWAY_API_KEY = 'gw-test';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const C = require('../reel-clips.js');
const RS = require('../reel-sourcing.js');
const SRC = require('../netlify/functions/_reel-sourcing.js');
const SEARCH = require('../netlify/functions/_reel-clip-search.js');
const JUDGE = require('../netlify/functions/_reel-clip-judge.js');
const TEAMS = require('../netlify/functions/_clip-teams.js');
const SOURCES = require('../video-ads-sources.js');
const LIB = require('../netlify/functions/_reel-clip-confirmed.js');
const gw = require('../netlify/functions/_ai-gateway.js');
const { rosterTeam } = require('./_reel-roster-mock.cjs');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✅ ${name}`); } catch (error) { console.error(`❌ ${name}\n   ${error.stack}`); process.exitCode = 1; }
}
const THUNDER = 'Oklahoma City Thunder';
const NETS = 'Brooklyn Nets';
const ROSTER = { "Day'Ron Sharpe": NETS, 'Chet Holmgren': THUNDER, 'Shai Gilgeous-Alexander': THUNDER, 'Ajay Mitchell': THUNDER };
const roster = async name => (ROSTER[name] ? { team: ROSTER[name] } : rosterTeam(name));
const espn = (id, text, teams, durationMs = 18000) => ({ url: `https://www.espn.com/video/clip/_/id/${id}`, platform: 'espn', handle: '', text, source: 'media', sourceKind: 'media', ageHours: 20, durationMs, shortSide: 720, teams, variants: [{ url: `https://espnmedia-cdn.akamaized.net/${id}.mp4`, width: 1280, height: 720 }] });
const SHARPE = espn('50640001', "Day'Ron Sharpe elevates for the big-time swat", [THUNDER, NETS]);
const MITCHELL = espn('50640002', 'Ajay Mitchell gets the hoop and the harm', [THUNDER, NETS]);
const holmgren = { type: 'player', name: 'Chet Holmgren', team: THUNDER, teamVerified: true, key: 'chet holmgren' };
const thunderTeam = { type: 'team', name: THUNDER, team: THUNDER, key: 'oklahoma city thunder' };
const PLAN = {
  v: 4, sport: 'nba', team: { name: THUNDER }, esStyle: 'breakdown',
  chapters: [{ id: 'c1', beats: [
    { id: 'b1', vo: 'Shai Gilgeous-Alexander is the MVP again.', media: { kind: 'clip', subject: { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER } } },
    { id: 'b4', vo: 'Chet Holmgren added 4 blocks.', media: { kind: 'clip', subject: { type: 'player', name: 'Chet Holmgren', team: THUNDER } } },
    { id: 'b5', vo: 'He said it was about defense.', media: { kind: 'presser', subject: { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER } } },
  ] }],
};
function sceneDeps({ aiCall = null, byKind = {} } = {}) {
  return {
    teams: require('../video-ads-teams.js'), clipTeams: TEAMS, sources: SOURCES, clipSearch: SEARCH, judgeCache: new Map(), log: () => {},
    gateway: { gatewayConfigured: () => true, featureDisabled: () => false, aiText: async () => ({ text: '{}', cost: 0 }) },
    ...(aiCall ? { aiCall } : {}),
    rosterTeam: roster,
    confirmed: { keysFor: LIB.keysFor, read: async () => [] },
    findClips: async body => ({ ok: true, clips: byKind[body.kind === 'presser' ? 'presser' : 'clip'] || [], cost: 0 }),
    findPhotos: async () => ({ ok: true, photos: [], cost: 0 }),
    verifyWithVision: async () => ({ verdicts: new Map(), cost: 0 }),
  };
}


await test('1. the Sharpe swat (a Nets play) never goes on a Holmgren beat or the Thunder team beat', async () => {
  // What the judge says now: the featured play is the Nets'.
  const raw = { kind: 'highlight-replay', quality: 8, action: [7, 9, 6], relevance: { 'chet holmgren': 4, 'oklahoma city thunder': 8 }, teams: [THUNDER, NETS], players: ["Day'Ron Sharpe"], actionPlayer: "Day'Ron Sharpe", actionTeam: NETS, note: 'Sharpe blocks a Thunder shot' };
  const judgements = { [SHARPE.url]: raw };
  await SRC.annotatePlayerTeams(judgements, 'nba', { rosterTeam: roster, clipTeams: TEAMS });
  assert.deepEqual(judgements[SHARPE.url].playerTeams, { "Day'Ron Sharpe": NETS }, 'the roster names the featured player\'s team');
  const j = C.validateJudgement(judgements[SHARPE.url]);
  assert.equal(j.actionTeam, NETS);
  const scenes = [
    { beatId: 'b4', subject: holmgren, wants: 'clip', clips: [SHARPE], durMs: 3000 },
    { beatId: 'b3', subject: thunderTeam, wants: 'clip', clips: [SHARPE], durMs: 3000 },
  ];
  const picks = C.gatedPicks(scenes, { judgements: { [SHARPE.url]: j } });
  assert.notEqual(picks.b4.kind, 'clip', 'never on the Holmgren beat');
  assert.notEqual(picks.b3.kind, 'clip', 'never on the Thunder team beat');
  assert.ok(picks.b4.failures.includes('other-team-play'), picks.b4.failures.join(','));
  // Even if the judge did not say whose play (old judgement): the roster's team of the named player decides.
  const noAction = C.validateJudgement({ ...raw, actionTeam: '', actionPlayer: '', playerTeams: { "Day'Ron Sharpe": NETS } });
  assert.notEqual(C.gatedPicks([scenes[1]], { judgements: { [SHARPE.url]: noAction } }).b3.kind, 'clip', 'the only named player is a Net');
  // And the team gate on a player's beat needs the judge to say the play is the team's.
  const silent = C.validateJudgement({ ...raw, players: [], actionTeam: '', actionPlayer: '' });
  assert.notEqual(C.gatedPicks([scenes[0]], { judgements: { [SHARPE.url]: silent } }).b4.kind, 'clip', 'no actionTeam: no team gate');
});

await test('1. a real Thunder play still carries a Thunder player\'s beat as team footage', async () => {
  const raw = { kind: 'game-action', quality: 8, action: [8, 9, 7], relevance: { 'chet holmgren': 4, 'oklahoma city thunder': 9 }, teams: [THUNDER, NETS], players: ['Ajay Mitchell'], actionPlayer: 'Ajay Mitchell', actionTeam: THUNDER };
  const judgements = { [MITCHELL.url]: raw };
  await SRC.annotatePlayerTeams(judgements, 'nba', { rosterTeam: roster, clipTeams: TEAMS });
  const picks = C.gatedPicks([{ beatId: 'b4', subject: holmgren, wants: 'clip', clips: [MITCHELL], durMs: 3000 }], { judgements: { [MITCHELL.url]: C.validateJudgement(judgements[MITCHELL.url]) } });
  assert.equal(picks.b4.kind, 'clip');
  assert.equal(picks.b4.gate, 'team');
  assert.equal(picks.b4.label, 'OKLAHOMA CITY THUNDER');
  // "Thunder" for "Oklahoma City Thunder" is the same team.
  assert.equal(C.sameTeam('Thunder', THUNDER), true);
  assert.equal(C.sameTeam('Nets', THUNDER), false);
  // The judge prompt asks for it.
  assert.match(JUDGE.SYSTEM, /actionTeam/);
  assert.match(fs.readFileSync(new URL('../netlify/functions/reel-maker.js', import.meta.url), 'utf8'), /sourcing\.annotatePlayerTeams\(result\.judgements/);
  // The confirmed-clip library never keeps another team's play either.
  const src = fs.readFileSync(new URL('../netlify/functions/_reel-sourcing.js', import.meta.url), 'utf8');
  assert.match(src, /if \(!C\.playFits\(j, 'judge', sub, sub\.team\)\) return;/);
  // Old browser-cached judgements (no actionTeam) are judged again.
  assert.match(fs.readFileSync(new URL('../reel-clips.js', import.meta.url), 'utf8'), /frameup\.reelClipJudge\.v2/);
});

await test('2. the AI search plan reports a safe error code, retries a passing failure once, and says bad JSON', async () => {
  let n = 0;
  const flaky = async () => { n += 1; if (n === 1) throw Object.assign(new Error('Gateway error'), { status: 503 }); return { text: '{"subjects":[{"id":"s1","queries":["\\"Chet Holmgren\\" block"],"accounts":["okcthunder"]}]}', cost: 0.005, model: 'anthropic/claude-sonnet-5.5' }; };
  const g = [{ id: 's1', name: 'Chet Holmgren', type: 'player', team: THUNDER, sport: 'nba', wants: 'clip' }];
  const ok = await SEARCH.planSearches(g, { sport: 'nba', deps: { aiCall: flaky, teams: TEAMS } });
  assert.equal(n, 2, 'one retry after a 5xx (never after a timeout: no time left in the wait)');
  assert.deepEqual(ok.plans.s1.queries, ['"Chet Holmgren" block']);
  const limited = await SEARCH.planSearches(g, { sport: 'nba', deps: { aiCall: async () => { throw Object.assign(new Error('Too many requests'), { status: 429 }); }, teams: TEAMS } });
  assert.equal(limited.errorCode, 'rate-limit');
  const off = await SEARCH.planSearches(g, { sport: 'nba', deps: { aiCall: async () => { throw Object.assign(new Error('x'), { code: 'feature-off' }); }, teams: TEAMS } });
  assert.equal(off.errorCode, 'feature-off');
  const junk = await SEARCH.planSearches(g, { sport: 'nba', deps: { aiCall: async () => ({ text: 'Sure! Here are queries', cost: 0.004 }), teams: TEAMS } });
  assert.equal(junk.errorCode, 'bad-json');
  assert.ok(!JSON.stringify(limited).includes('Too many requests'), 'never the raw message');
  // scene-media carries it.
  const d = sceneDeps({ aiCall: async () => { throw Object.assign(new Error('boom'), { status: 500 }); } });
  const res = await SRC.sceneMedia({ plan: PLAN }, { deps: d, aiAllowed: true });
  assert.equal(res.search.aiPlanSkipped, 'error');
  assert.equal(res.search.aiPlanError, 'http-5xx');
  // The call fits its route: Sonnet's expected time fits the router's slice, and the call ends inside the wait.
  const route = gw.matchRoute('reels-clip-search');
  assert.equal(route.tier, 'fast');
  const reserve = Math.max(gw.expectedMs('anthropic/claude-haiku-5.5', SEARCH.LIMITS.searchMaxTokens), 0.25 * SEARCH.LIMITS.searchTimeoutMs);
  assert.ok(SEARCH.LIMITS.searchTimeoutMs - reserve >= gw.expectedMs('anthropic/claude-sonnet-5.5', SEARCH.LIMITS.searchMaxTokens), 'Sonnet is not skipped by the router');
  const reserve2 = Math.max(gw.expectedMs('anthropic/claude-haiku-5.5', SEARCH.LIMITS.prescreenMaxTokens), 0.25 * SEARCH.LIMITS.prescreenTimeoutMs);
  assert.ok(SEARCH.LIMITS.prescreenTimeoutMs - reserve2 >= gw.expectedMs('anthropic/claude-sonnet-5.5', SEARCH.LIMITS.prescreenMaxTokens), 'the pre-screen runs on Sonnet too');
  assert.ok(SEARCH.LIMITS.searchTimeoutMs < SRC.LIMITS.planMs && SEARCH.LIMITS.prescreenTimeoutMs < SRC.LIMITS.prescreenMs);
});

await test('3. speed: scene-media budget 60 s; judging starts while clips still load; at most 4 judge calls at once; the cap holds', async () => {
  assert.equal(SRC.LIMITS.budgetMs, 60000);
  assert.ok(SRC.LIMITS.planMs <= 26000 && SRC.LIMITS.searchMs <= 25000);
  assert.ok(RS._test.LIMIT_MS.sceneMedia <= 90000 && RS._test.LIMIT_MS.run <= 150000);
  // Pipeline: 12 clips, slow loads; the first judge call must start before the last clip loads.
  RS._test.reset();
  const clips = Array.from({ length: 12 }, (_, i) => espn(`6000${i}`, `Thunder play ${i}`, [THUNDER]));
  const media = {
    ok: true, v: 4, sport: 'nba', judge: { ready: true }, subjects: [{ key: 'oklahoma city thunder', label: THUNDER, type: 'team' }],
    beats: [{ beatId: 'b1', subject: thunderTeam, wants: 'clip', clips }],
    judgeQueue: clips.map(c => ({ url: c.url, beatIds: ['b1'], keys: ['oklahoma city thunder'] })),
  };
  const events = [];
  let live = 0; let maxLive = 0;
  const api = async body => {
    if (body.mode === 'scene-media') return media;
    if (body.mode === 'clip-judge') {
      events.push('judge'); live += 1; maxLive = Math.max(maxLive, live);
      await new Promise(r => setTimeout(r, 30));
      live -= 1;
      const judgements = {};
      body.clips.forEach(c => { judgements[c.url] = { kind: 'game-action', quality: 8, action: [8], relevance: { 'oklahoma city thunder': 9 }, actionTeam: THUNDER }; });
      return { ok: true, judgements, cost: 0.02 };
    }
    return { ok: true };
  };
  const plan = { v: 4, sport: 'nba', chapters: [{ id: 'c1', beats: [{ id: 'b1', vo: 'The Thunder', media: { kind: 'clip', subject: thunderTeam } }] }] };
  let loaded = 0;
  const out = await RS.mediaFor(plan, 'breakdown', { api, loadVideo: async () => { await new Promise(r => setTimeout(r, 10 + loaded * 5)); loaded += 1; events.push('load'); return { duration: 18 }; }, sampleClip: async () => ({ frames: ['data:image/jpeg;base64,AAAA'], times: [5], samples: [{ t: 1, motion: 0.5 }, { t: 17, motion: 0.5 }] }), ai: true });
  const firstJudge = events.indexOf('judge');
  const lastLoad = events.lastIndexOf('load');
  assert.ok(firstJudge >= 0 && firstJudge < lastLoad, `judging starts before every clip has loaded (${events.join(',')})`);
  assert.ok(maxLive <= 4, `at most 4 judge calls at once (${maxLive})`);
  assert.equal(out.judged, 12, 'every clip judged');
  assert.ok(RS.spent.judge <= C.JUDGE.maxUsdPerReel);
});

await test('4. why a beat got no clip: moment mismatch, another team\'s play, or a clip with no free part', () => {
  const sga = { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER, teamVerified: true, key: 'shai gilgeous alexander', momentKey: 'shai gilgeous alexander#2', moment: '38 points on the Lakers' };
  const clip = espn('50650001', 'Shai Gilgeous-Alexander gets the and-1 to fall', [THUNDER], 8000);
  const j = C.validateJudgement({ kind: 'game-action', quality: 8, action: [8], relevance: { 'shai gilgeous alexander': 9 }, moment: { 'shai gilgeous alexander': 8, 'shai gilgeous alexander#2': 2 } });
  const p = C.gatedPicks([{ beatId: 'b2', subject: sga, wants: 'clip', clips: [clip], durMs: 5000 }], { judgements: { [clip.url]: j } });
  assert.notEqual(p.b2.kind, 'clip');
  assert.ok(p.b2.failures.includes('moment-mismatch'), p.b2.failures.join(','));
  // Two beats on one 8 s clip with 5 s beats: no second part fits -> said so.
  const sga1 = { ...sga, momentKey: undefined, moment: '' };
  const two = C.gatedPicks([{ beatId: 'b1', subject: sga1, wants: 'clip', clips: [clip], durMs: 5000 }, { beatId: 'b2', subject: sga1, wants: 'clip', clips: [clip], durMs: 5000 }], { judgements: { [clip.url]: j } });
  assert.equal(two.b1.kind, 'clip');
  assert.ok(two.b2.failures.includes('reuse-no-room'), two.b2.failures.join(','));
  // A 19 s clip does carry both beats on different parts.
  const long = { ...clip, durationMs: 19000 };
  const both = C.gatedPicks([{ beatId: 'b1', subject: sga1, wants: 'clip', clips: [long], durMs: 5000 }, { beatId: 'b2', subject: sga1, wants: 'clip', clips: [long], durMs: 5000 }], { judgements: { [long.url]: j } });
  assert.equal(both.b2.kind, 'clip');
  assert.ok(!C.overlapsAny(both.b2.segment, [[both.b1.segment.inSec, both.b1.segment.outSec]]));
});

await test('5. a press-conference beat with no presser anywhere takes the player\'s game footage instead (never a photo first)', async () => {
  const sgaClip = espn('50660001', 'Shai Gilgeous-Alexander gets the and-1 to fall', [THUNDER]);
  const res = await SRC.sceneMedia({ plan: PLAN }, { deps: sceneDeps({ byKind: { presser: [], clip: [sgaClip] } }), aiAllowed: true });
  const b5 = res.beats.find(b => b.beatId === 'b5');
  assert.equal(b5.wants, 'clip', 'the beat switched to game footage');
  assert.equal(b5.presserFallback, true);
  assert.ok(b5.clips.some(c => c.url === sgaClip.url));
  const page = fs.readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  assert.match(page, /if \(pick\.kind === 'clip' && beat\.media && beat\.media\.kind === 'presser'\)/, 'the page drops the press-conference framing for game footage');
  // NBA team and league accounts are trusted for pressers (team accounts post postgame pressers).
  const TRUST = require('../netlify/functions/_clip-trust.js');
  ['okcthunder', 'NBA', 'NBATV', 'ESPNNBA'].forEach(h => assert.equal(TRUST.classify({ platform: 'x', handle: h, purpose: 'presser' }).trusted, true, h));
});

// ─── Follow-up 2 (live after 9b3cd1c): old cached / library judgements had no
// actionTeam, so "Brayden Burries with the and-1 bucket" (a BUCKS play) went
// on an SGA beat as OKLAHOMA CITY THUNDER. Every gate now checks the play.
const BUCKS = 'Milwaukee Bucks';
const BURRIES = espn('50670001', 'Brayden Burries with the and-1 bucket', [BUCKS, THUNDER]);
const CLIFFORD = espn('50670002', 'Nique Clifford knocks down the corner 3', [THUNDER, BUCKS]);
const roster2 = async name => ({ 'Brayden Burries': { team: BUCKS }, 'Nique Clifford': { team: THUNDER } }[name] || roster(name));
const sga = { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER, teamVerified: true, key: 'shai gilgeous alexander' };

await test('f2. the title names the featured player; the roster gives his team', async () => {
  assert.equal(C.featuredFromText(BURRIES.text), 'Brayden Burries');
  assert.equal(C.featuredFromText("Day'Ron Sharpe elevates for the big-time swat"), "Day'Ron Sharpe");
  assert.equal(C.featuredFromText('Shai Gilgeous-Alexander gets the and-1 to fall'), 'Shai Gilgeous-Alexander');
  assert.equal(C.featuredFromText('Thunder vs. Nets highlights'), '');
  const clips = [{ ...BURRIES }, { ...CLIFFORD }, espn('50670003', 'Oklahoma City Thunder win again', [THUNDER])];
  await SRC.annotateFeatured(clips, 'nba', { rosterTeam: roster2, clipTeams: TEAMS });
  assert.deepEqual(clips[0].featured, { name: 'Brayden Burries', team: BUCKS });
  assert.deepEqual(clips[1].featured, { name: 'Nique Clifford', team: THUNDER });
  assert.equal(clips[2].featured.team, THUNDER, 'a team named first is its own team');
});

await test('f2. live Burries case, cached judgement with no actionTeam: refused on the SGA beat; a Clifford (OKC) clip still passes', async () => {
  const clips = [{ ...BURRIES }, { ...CLIFFORD }];
  await SRC.annotateFeatured(clips, 'nba', { rosterTeam: roster2, clipTeams: TEAMS });
  const old = { kind: 'game-action', quality: 8, action: [7], relevance: { 'shai gilgeous alexander': 4, 'oklahoma city thunder': 8 } }; // an old judgement: no actionTeam
  const judgements = Object.fromEntries(clips.map(c => [c.url, C.validateJudgement(old)]));
  const one = C.gatedPicks([{ beatId: 'b2', subject: sga, wants: 'clip', clips: [clips[0]], durMs: 3000 }], { judgements });
  assert.notEqual(one.b2.kind, 'clip', 'the Bucks play never carries an SGA beat');
  assert.ok(one.b2.failures.includes('other-team-play'));
  const both = C.gatedPicks([{ beatId: 'b2', subject: sga, wants: 'clip', clips, durMs: 3000 }], { judgements });
  assert.equal(both.b2.clip.url, CLIFFORD.url);
  assert.equal(both.b2.gate, 'team');
  assert.equal(both.b2.label, 'OKLAHOMA CITY THUNDER');
  // No featured player and no actionTeam: no team gate.
  const vague = espn('50670004', 'What a finish in OKC', [THUNDER]);
  assert.notEqual(C.gatedPicks([{ beatId: 'b2', subject: sga, wants: 'clip', clips: [vague], durMs: 3000 }], { judgements: { [vague.url]: C.validateJudgement(old) } }).b2.kind, 'clip');
  // The subject's own play (his name leads the title) still passes on its own gate.
  const own = espn('50670005', 'Shai Gilgeous-Alexander gets the and-1 to fall', [THUNDER, BUCKS]);
  await SRC.annotateFeatured([own], 'nba', { rosterTeam: roster2, clipTeams: TEAMS });
  const pj = C.validateJudgement({ ...old, relevance: { 'shai gilgeous alexander': 9 } });
  assert.equal(C.gatedPicks([{ beatId: 'b2', subject: sga, wants: 'clip', clips: [own], durMs: 3000 }], { judgements: { [own.url]: pj } }).b2.gate, 'judge');
});

await test('f2. live Burries case through the confirmed library (team row, no judge call): refused; Clifford placed', async () => {
  const rows = [BURRIES, CLIFFORD].map(c => ({ key: 'team:oklahoma city thunder', url: c.url, kind: 'clip', clip: { ...c }, relevance: 8, moment: null, segment: null, rank: 1 }));
  const plan = { v: 4, sport: 'nba', team: { name: THUNDER }, esStyle: 'breakdown', chapters: [{ id: 'c1', beats: [
    { id: 'b1', vo: 'Shai Gilgeous-Alexander is the MVP again.', media: { kind: 'clip', subject: { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER } } },
    { id: 'b2', vo: 'He dropped 38.', media: { kind: 'clip', subject: { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER } } },
  ] }] };
  const d = { ...sceneDeps({}), rosterTeam: roster2, confirmed: { keysFor: LIB.keysFor, read: async keys => rows.filter(r => keys.includes(r.key)) } };
  RS._test.reset();
  let judgeCalls = 0;
  const api = async body => {
    if (body.mode === 'scene-media') return SRC.sceneMedia(body, { deps: d, aiAllowed: false });
    if (body.mode === 'clip-judge') { judgeCalls += 1; return { ok: true, judgements: {}, cost: 0 }; }
    return { ok: true };
  };
  const out = await RS.mediaFor(plan, 'breakdown', { api, loadVideo: async () => ({ duration: 18 }), sampleClip: async () => ({ frames: [], times: [], samples: [{ t: 1, motion: 0.5 }, { t: 17, motion: 0.5 }] }), ai: false });
  assert.equal(judgeCalls, 0, 'no judge ran (as live)');
  const placed = Object.values(out.beats).map(b => b.pick).filter(p => p.kind === 'clip');
  assert.ok(!placed.some(p => p.clip.url === BURRIES.url), 'the Bucks play is never placed');
  assert.ok(placed.some(p => p.clip.url === CLIFFORD.url && p.label === 'OKLAHOMA CITY THUNDER'), 'the Clifford clip is, as Thunder team footage');
  // The server's own candidate view marks it too.
  const res = await SRC.sceneMedia({ plan }, { deps: d, aiAllowed: false });
  const bur = res.beats[0].clips.find(c => c.url === BURRIES.url);
  assert.equal(bur.gate, '');
  assert.equal(bur.otherTeamPlay, true);
});

await test('f2. whose play it is is stored with confirmed rows; the planner never blocks the ladder', async () => {
  let written = null;
  const store = { keysFor: LIB.keysFor, confirm: async entries => { written = entries; return { written: entries.length }; } };
  const TRUST = require('../netlify/functions/_clip-trust.js');
  const url = 'https://x.com/okcthunder/status/77';
  const j = C.validateJudgement({ kind: 'game-action', quality: 8, action: [8], relevance: { 'oklahoma city thunder': 9 }, actionTeam: THUNDER, actionPlayer: 'Nique Clifford', playerTeams: { 'Nique Clifford': THUNDER } });
  await SRC.confirmJudged({ clips: [{ url, handle: 'okcthunder', text: 'Nique Clifford corner 3', meta: { handle: 'okcthunder', platform: 'x', text: 'Nique Clifford corner 3', variants: [{ url: 'https://video.twimg.com/77.mp4', width: 1280, height: 720 }] } }], subjects: [{ key: 'oklahoma city thunder', label: THUNDER, type: 'team' }], judgements: { [url]: j }, sport: 'nba' }, { deps: { confirmed: store, trust: TRUST } });
  assert.ok(written && written.length, 'confirmed');
  assert.equal(written[0].clip.play.actionTeam, THUNDER);
  assert.deepEqual(written[0].clip.play.playerTeams, { 'Nique Clifford': THUNDER });
  const kept = require('../netlify/functions/_reel-clip-confirmed.js');
  assert.ok(fs.readFileSync(new URL('../netlify/functions/_reel-clip-confirmed.js', import.meta.url), 'utf8').includes("'play'"), 'the row keeps it');
  assert.ok(kept);
  // Planner: a slow plan never holds the clip searches.
  let release;
  const slow = new Promise(r => { release = r; });
  const calls = [];
  const d = { ...sceneDeps({ aiCall: async () => { await slow; return { text: '{"subjects":[]}', cost: 0.005 }; } }), findClips: async body => { calls.push(Date.now()); return { ok: true, clips: [], cost: 0 }; } };
  const t0 = Date.now();
  const run = SRC.sceneMedia({ plan: PLAN }, { deps: d, aiAllowed: true });
  await new Promise(r => setTimeout(r, 300));
  assert.ok(calls.length >= 1 && calls[0] - t0 < 300, 'the code rungs started while the plan was still out');
  release();
  const res = await run;
  assert.ok(res.ok);
  assert.ok(SRC.LIMITS.planMs >= 20000, 'the plan may take longer now');
  assert.ok(SEARCH.LIMITS.searchTimeoutMs < SRC.LIMITS.planMs);
  const timedOut = await SRC.sceneMedia({ plan: PLAN }, { deps: sceneDeps({ aiCall: () => new Promise(() => {}) }), aiAllowed: true, budgetMs: 25000 });
  assert.equal(timedOut.search.aiPlanSkipped, 'timeout');
  assert.equal(timedOut.search.aiPlanError, 'timeout', 'the code is shown');
});

// ─── Follow-up 3 (live after 59b3fc5): production-shaped, no judge calls ───
// The same clip sits in several subjects' pools as separate objects; only one
// copy was annotated, so the Thunder team beat took Burries (no featured field)
// and SGA's own clip was refused on the SGA beats.
const SGA_CLIP = espn('50680002', 'Shai Gilgeous-Alexander gets the and-1 to fall', [BUCKS, THUNDER]);
const BUR3 = espn('50680001', 'Brayden Burries with the and-1 bucket', [BUCKS, THUNDER]);
const CLI3 = espn('50680003', 'Nique Clifford knocks down the 3', [BUCKS, THUNDER]);
const PLAN3 = { v: 4, sport: 'nba', team: { name: THUNDER }, esStyle: 'breakdown', chapters: [{ id: 'c1', beats: [
  { id: 'b1', vo: 'Shai Gilgeous-Alexander is the MVP again.', media: { kind: 'clip', subject: { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER } } },
  { id: 'b2', vo: 'He dropped 38 points on the Lakers.', media: { kind: 'clip', subject: { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER, moment: '38 points on the Lakers' } } },
  { id: 'b3', vo: 'Oklahoma City is now 18 and 3.', media: { kind: 'clip', subject: { type: 'team', name: THUNDER, team: THUNDER } } },
] }] };
async function liveRun({ rosterFails = false } = {}) {
  SRC.ROSTER_CACHE.clear();
  const fresh = () => [BUR3, SGA_CLIP, CLI3].map(c => ({ ...c }));
  const rows = fresh().map(c => ({ key: 'team:oklahoma city thunder', url: c.url, kind: 'clip', clip: c, relevance: 8, moment: null, segment: null, rank: 1 }));
  const r = rosterFails ? async name => (name === 'Shai Gilgeous-Alexander' ? { team: THUNDER } : (() => { throw new Error('roster down'); })()) : roster2;
  const d = { ...sceneDeps({}), rosterTeam: r, findClips: async () => ({ ok: true, clips: fresh(), cost: 0 }), confirmed: { keysFor: LIB.keysFor, read: async keys => rows.filter(x => keys.includes(x.key)) } };
  RS._test.reset();
  let judgeCalls = 0;
  const api = async body => {
    if (body.mode === 'scene-media') return SRC.sceneMedia(body, { deps: d, aiAllowed: false });
    if (body.mode === 'clip-judge') { judgeCalls += 1; return { ok: true, judgements: {}, cost: 0 }; }
    return { ok: true };
  };
  const out = await RS.mediaFor(PLAN3, 'breakdown', { api, durations: { b1: 3000, b2: 3000, b3: 3000 }, loadVideo: async () => ({ duration: 18 }), sampleClip: async () => ({ frames: [], times: [], samples: [{ t: 1, motion: 0.5 }, { t: 17, motion: 0.5 }] }), ai: false });
  return { out, judgeCalls };
}
await test('f3. live, no judge calls: Burries never on the Thunder or SGA beats; SGA\'s own clip on the SGA beats; every copy annotated', async () => {
  const { out, judgeCalls } = await liveRun();
  assert.equal(judgeCalls, 0);
  const picks = Object.fromEntries(Object.entries(out.beats).map(([id, b]) => [id, b.pick]));
  Object.values(picks).forEach(p => assert.ok(!(p.kind === 'clip' && p.clip.url === BUR3.url), 'Burries is never placed'));
  assert.equal(picks.b1.clip && picks.b1.clip.url, SGA_CLIP.url, 'SGA beat b1: his own clip');
  assert.equal(picks.b2.clip && picks.b2.clip.url, SGA_CLIP.url, 'SGA beat b2: his own clip, another part');
  assert.ok(!C.overlapsAny(picks.b2.segment, [[picks.b1.segment.inSec, picks.b1.segment.outSec]]));
  assert.equal(picks.b3.clip && picks.b3.clip.url, CLI3.url, 'the Thunder beat: a Thunder player\'s play');
  Object.values(out.beats).forEach(b => (b.clips || []).forEach(c => assert.ok(c.featured, `${b.subject.name}: ${c.text} carries featured`)));
});

await test('f3. roster down (slow or failing): fail closed: a title-led player who is not the subject is refused through every gate', async () => {
  const { out } = await liveRun({ rosterFails: true });
  const picks = Object.fromEntries(Object.entries(out.beats).map(([id, b]) => [id, b.pick]));
  Object.values(picks).forEach(p => assert.ok(!(p.kind === 'clip' && [BUR3.url, CLI3.url].includes(p.clip.url)), 'no unverified title player is placed'));
  assert.equal(picks.b1.clip && picks.b1.clip.url, SGA_CLIP.url, 'the subject\'s own clip still passes');
  // The rule itself, with no annotation at all (the field never arrived): the title is read in the browser.
  const bare = { ...BUR3 };
  delete bare.featured;
  assert.equal(C.playFits(null, 'library', { type: 'team', name: THUNDER }, '', bare), false);
  assert.equal(C.playFits(null, 'team', { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER }, THUNDER, bare), false);
  assert.equal(C.playFits(null, 'text', { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER }, THUNDER, { ...SGA_CLIP }), true);
  assert.equal(C.playFits(null, 'team', { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER }, THUNDER, { ...SGA_CLIP }), true, 'his own play passes even through the team gate');
});

await test('f3. roster lookups: one per name in flight, warmed as candidates arrive, failures retried soon', async () => {
  SRC.ROSTER_CACHE.clear();
  let calls = 0;
  const slowRoster = async name => { calls += 1; await new Promise(r => setTimeout(r, 30)); return ROSTER[name] ? { team: ROSTER[name] } : null; };
  await Promise.all([SRC.rosterLookup("Day'Ron Sharpe", 'nba', { rosterTeam: slowRoster }), SRC.rosterLookup("Day'Ron Sharpe", 'nba', { rosterTeam: slowRoster })]);
  assert.equal(calls, 1, 'one lookup for two callers');
  await SRC.rosterLookup("Day'Ron Sharpe", 'nba', { rosterTeam: slowRoster });
  assert.equal(calls, 1, 'cached');
  const failing = async () => { throw new Error('down'); };
  const e = await SRC.rosterLookup('Brayden Burries', 'nba', { rosterTeam: failing });
  assert.equal(e.failed, true, 'a failure is not "no team"');
  const src = fs.readFileSync(new URL('../netlify/functions/_reel-sourcing.js', import.meta.url), 'utf8');
  assert.match(src, /prefetchFeatured\(c, sport, \{ rosterTeam: deps\.rosterTeam/, 'warmed as soon as a candidate is kept');
  assert.match(src, /const all = live0\.flatMap\(g => groupClips\[g\.key\] \|\| \[\]\);/, 'every copy is annotated');
});

await test('f3. planner: the live error was a cut-off reply (8 subjects did not fit the token cap); now room for 8, code queries at once', async () => {
  assert.ok(SEARCH.LIMITS.searchMaxTokens >= 2000, 'room for 8 subjects (692 tokens measured for 8 on Sonnet, 2026-12-01)');
  let sizes = [];
  const cut = async a => { sizes.push(a.maxTokens); if (sizes.length === 1) throw new Error('The AI reply was cut off.'); return { text: '{"subjects":[{"id":"s1","queries":["\\"Chet Holmgren\\" block"],"accounts":["okcthunder"]}]}', cost: 0.004 }; };
  const r = await SEARCH.planSearches([{ id: 's1', name: 'Chet Holmgren', type: 'player', team: THUNDER, sport: 'nba', wants: 'clip' }], { sport: 'nba', deps: { aiCall: cut, teams: TEAMS } });
  assert.equal(SEARCH.errorCode(new Error('The AI reply was cut off.')), 'cut-off');
  assert.ok(sizes[1] > sizes[0], 'the retry gets more room');
  assert.deepEqual(r.plans.s1.queries, ['"Chet Holmgren" block']);
  // The code's own quoted queries exist at once (no AI needed).
  const cp = SEARCH.codePlans([{ id: 's1', name: 'Chet Holmgren', type: 'player', team: THUNDER, sport: 'nba', wants: 'clip' }, { id: 's2', name: 'Shai Gilgeous-Alexander', type: 'player', team: THUNDER, sport: 'nba', wants: 'presser' }], { sport: 'nba', sources: SOURCES, teams: TEAMS });
  assert.deepEqual(cp.s1.queries, ['"Chet Holmgren" Thunder highlights']);
  assert.deepEqual(cp.s2.queries, ['"Shai Gilgeous-Alexander" postgame press conference']);
  assert.equal(cp.s1.accounts[0], 'okcthunder');
});

// ─── Label (live recheck on 01c5480): "Alex Caruso skies for big dunk" on an SGA
// beat with NO label. Another player's play on a person's beat is always team
// footage, labelled with the team, whatever gate passed it.
const CARUSO = espn('50690001', 'Alex Caruso skies for big dunk', [THUNDER, BUCKS]);
const OWN = espn('50690002', 'Shai Gilgeous-Alexander gets the and-1 to fall', [THUNDER, BUCKS]);
const VAGUE = espn('50690003', 'What a finish in OKC', [THUNDER]);
const roster4 = async name => ({ 'Alex Caruso': { team: THUNDER }, 'Shai Gilgeous-Alexander': { team: THUNDER } }[name] || roster(name));
const sgaSub = { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER, teamVerified: true, key: 'shai gilgeous alexander' };
const annotated = async list => { const out = list.map(c => ({ ...c })); SRC.ROSTER_CACHE.clear(); await SRC.annotateFeatured(out, 'nba', { rosterTeam: roster4, clipTeams: TEAMS }); return out; };

await test('label: another player\'s play on a person\'s beat is labelled with the team through every gate (library, judge, pool)', async () => {
  const [caruso, own, vague] = await annotated([CARUSO, OWN, VAGUE]);
  const beat = clips => [{ beatId: 'b2', subject: sgaSub, wants: 'clip', clips, durMs: 3000 }];
  const check = (p, what) => { assert.equal(p.kind, 'clip', what); assert.equal(p.gate, 'team', what); assert.equal(p.label, 'OKLAHOMA CITY THUNDER', what); assert.equal(C.isConfirmedPick(p), false, `${what}: never counted as a clip of SGA`); };
  // 1. Library row confirmed under SGA's own key (the live path), no judge call.
  const lib = { ...caruso, confirmed: { relevance: 8, moment: null, rank: 1, kind: 'clip', key: 'player:shai gilgeous alexander' } };
  check(C.gatedPicks(beat([lib]), { judgements: {} }).b2, 'library');
  // 2. A judgement that rated SGA 8 on a Caruso dunk.
  const j = { [caruso.url]: C.validateJudgement({ kind: 'game-action', quality: 8, action: [8], relevance: { 'shai gilgeous alexander': 8, 'oklahoma city thunder': 9 } }) };
  check(C.gatedPicks(beat([caruso]), { judgements: j }).b2, 'judge');
  // 3. The reel-wide pool (found for another beat).
  const other = { beatId: 'b4', subject: { type: 'team', name: THUNDER, team: THUNDER, key: 'oklahoma city thunder' }, wants: 'clip', clips: [caruso], durMs: 3000 };
  const pool = C.gatedPicks([{ beatId: 'b2', subject: sgaSub, wants: 'clip', clips: [], durMs: 3000 }, other], { judgements: j });
  if (pool.b2.kind === 'clip') check(pool.b2, 'pool');
  // 4. The caption gate (judge down): a trusted post naming SGA in full, led by Caruso.
  const cap = C.gatedPicks(beat([{ ...caruso, source: 'official', text: 'Alex Caruso skies for big dunk off a Shai Gilgeous-Alexander feed' }]), { judgements: {}, judgeAvailable: true, judgeFailed: true }).b2;
  if (cap.kind === 'clip') check(cap, 'text');
  // His own clip, and a clip that names no one but was confirmed for him: no label.
  const ownPick = C.gatedPicks(beat([{ ...own, confirmed: { relevance: 8, rank: 1, kind: 'clip', key: 'player:shai gilgeous alexander' } }]), { judgements: {} }).b2;
  assert.equal(ownPick.gate, 'library');
  assert.equal(ownPick.label, undefined, 'his own play carries no team label');
  const vaguePick = C.gatedPicks(beat([{ ...vague, confirmed: { relevance: 8, rank: 1, kind: 'clip', key: 'player:shai gilgeous alexander' } }]), { judgements: {} }).b2;
  assert.equal(vaguePick.gate, 'library', 'no identifiable featured player: the subject\'s own clip');
  // No verified team to name it by: another player's clip is never placed unlabelled.
  const unverified = { ...sgaSub, teamVerified: false };
  const p5 = C.gatedPicks([{ beatId: 'b2', subject: unverified, wants: 'clip', clips: [lib], durMs: 3000 }], { judgements: {} }).b2;
  assert.notEqual(p5.kind, 'clip');
});

await test('label: live end to end (library only, no judge): the Caruso dunk on the SGA beat is THUNDER team footage; the server view agrees', async () => {
  const rows = [CARUSO, OWN].map(c => ({ key: 'player:shai gilgeous-alexander', url: c.url, kind: 'clip', clip: { ...c }, relevance: 8, moment: null, segment: null, rank: 1 }));
  const plan = { v: 4, sport: 'nba', team: { name: THUNDER }, esStyle: 'breakdown', chapters: [{ id: 'c1', beats: [
    { id: 'b1', vo: 'Shai Gilgeous-Alexander is the MVP again.', media: { kind: 'clip', subject: { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER } } },
    { id: 'b2', vo: 'He dropped 38.', media: { kind: 'clip', subject: { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER } } },
  ] }] };
  SRC.ROSTER_CACHE.clear();
  const d = { ...sceneDeps({}), rosterTeam: roster4, confirmed: { keysFor: LIB.keysFor, read: async keys => rows.filter(r => keys.includes(r.key)) } };
  RS._test.reset();
  const api = async body => (body.mode === 'scene-media' ? SRC.sceneMedia(body, { deps: d, aiAllowed: false }) : { ok: true });
  const out = await RS.mediaFor(plan, 'breakdown', { api, durations: { b1: 3000, b2: 3000 }, loadVideo: async () => ({ duration: 18 }), sampleClip: async () => ({ frames: [], times: [], samples: [{ t: 1, motion: 0.5 }, { t: 17, motion: 0.5 }] }), ai: false });
  Object.entries(out.beats).forEach(([id, b]) => {
    const p = b.pick;
    if (p.kind !== 'clip') return;
    if (p.clip.url === CARUSO.url) { assert.equal(p.gate, 'team', id); assert.equal(p.label, 'OKLAHOMA CITY THUNDER', id); }
    if (p.clip.url === OWN.url) assert.ok(!p.label, `${id}: his own clip, no label`);
  });
  assert.ok(Object.values(out.beats).some(b => b.pick.kind === 'clip' && b.pick.clip.url === OWN.url), `his own clip is used: ${JSON.stringify(Object.values(out.beats).map(b => [b.pick.kind, b.pick.gate, b.pick.clip && b.pick.clip.text, b.failures, (b.clips||[]).map(c => c.text + '|' + JSON.stringify(c.featured) + '|' + JSON.stringify(c.confirmed))]))}`);
  const res = await SRC.sceneMedia({ plan }, { deps: d, aiAllowed: false });
  const view = res.beats[0].clips.find(c => c.url === CARUSO.url);
  assert.equal(view.gate, 'team', 'the server candidate view labels it team footage too');
  // The page labels any team-gate pick with the team (teamFootage).
  const page = fs.readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  assert.match(page, /const teamName = pick\.gate === 'team' \? \(pick\.team \|\| \(subject && subject\.team\) \|\| ''\) : '';/);
  assert.match(page, /teamFootage: Boolean\(teamName\)/);
});

console.log(`\n${passed} Reels clips follow-up tests passed.`);
