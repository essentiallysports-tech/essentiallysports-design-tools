#!/usr/bin/env node
// Reels CLIPS hotfix (2026-12-01, live): an NBA script about the Thunder
// ("38 points on the Lakers ... Thunder fans, your call") ran on the $0 code
// plan, which made the Lakers the reel's team and every player's team, typed
// "Oklahoma City" as a player, and then put a Rockets-Lakers game on five
// Shai Gilgeous-Alexander beats, labelled "LOS ANGELES LAKERS".
// Rules proven here (every network and AI call mocked):
//   - the reel's team is the team the script is about, never the opponent;
//   - a city ("Oklahoma City") is a team subject;
//   - a player's team comes from the roster, and only a verified team may
//     carry a player's beat (the team gate); no verified team = no team gate;
//   - no clip of another team is ever placed on, or labelled for, a player's beat;
//   - the final stats match the final picks.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
process.env.AI_GATEWAY_API_KEY = 'gw-test';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const C = require('../reel-clips.js');
const RS = require('../reel-sourcing.js');
const SRC = require('../netlify/functions/_reel-sourcing.js');
const D4 = require('../netlify/functions/_reel-director4.js');
const SPORT = require('../netlify/functions/_reel-sport.js');
const TEAMS = require('../netlify/functions/_clip-teams.js');
const SOURCES = require('../video-ads-sources.js');
const LIB = require('../netlify/functions/_reel-clip-confirmed.js');
const { rosterTeam } = require('./_reel-roster-mock.cjs');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✅ ${name}`); } catch (error) { console.error(`❌ ${name}\n   ${error.stack}`); process.exitCode = 1; }
}

const OKC = "Shai Gilgeous-Alexander is playing like the MVP again. He dropped 38 points on the Lakers last night, and the Thunder won by 15. Oklahoma City is now 18 and 3, the best record in the NBA. Chet Holmgren added 4 blocks. The question is simple: is anyone stopping this team? Thunder fans, your call.";
// The opponent named first, no "fans" close.
const OPP_FIRST = 'The Lakers had no answer for Shai Gilgeous-Alexander. He scored 38 against them and the Thunder won by 15. Oklahoma City is 18 and 3. Chet Holmgren blocked four shots.';
const OPP_FIRST_2 = 'Against the Lakers, Shai Gilgeous-Alexander scored 38. The Thunder are 18 and 3 and Chet Holmgren had four blocks.';
const THUNDER = 'Oklahoma City Thunder';
const LAKERS = 'Los Angeles Lakers';

const codePlan = script => { const read = D4.readV4({ script }); return D4.scriptToV4(script, { esStyle: 'breakdown', read, team: read.team, sport: read.sport }); };
const subjects = plan => plan.chapters.flatMap(c => c.beats).filter(b => b.media && b.media.subject).map(b => b.media.subject);

// ESPN clips from a Rockets-Lakers game (what the live reel got).
const espn = (id, text, teams) => ({ url: `https://www.espn.com/video/clip/_/id/${id}`, platform: 'espn', handle: '', text, source: 'media', sourceKind: 'media', ageHours: 20, durationMs: 18000, shortSide: 720, teams, variants: [{ url: `https://espnmedia-cdn.akamaized.net/${id}.mp4`, width: 1280, height: 720 }] });
const HOU_LAL = [
  espn('901', 'Alperen Sengun spins for the bucket', ['Houston Rockets', LAKERS]),
  espn('902', 'Tari Eason with the putback slam', ['Houston Rockets', LAKERS]),
  espn('903', 'Amen Thompson takes flight', ['Houston Rockets', LAKERS]),
];
const untag = c => ({ ...c, teams: [] });
// The judge sees a Rockets-Lakers game: the Lakers and Rockets yes, never OKC or SGA.
const judgeOf = () => ({ kind: 'game-action', quality: 8, action: [5, 8, 6], relevance: { 'los angeles lakers': 8, 'houston rockets': 8, 'shai gilgeous alexander': 1, 'chet holmgren': 0, 'oklahoma city thunder': 1 }, teams: ['Houston Rockets', 'Los Angeles Lakers'], players: ['Alperen Sengun'] });

function deps({ calls = {}, clips = HOU_LAL, roster = rosterTeam } = {}) {
  calls.find = [];
  return {
    teams: require('../video-ads-teams.js'), clipTeams: TEAMS, sources: SOURCES, judgeCache: new Map(),
    log: line => { calls.log = line; },
    gateway: { gatewayConfigured: () => true, featureDisabled: () => false, aiText: async () => ({ text: '{}', cost: 0 }) },
    rosterTeam: roster,
    confirmed: { keysFor: LIB.keysFor, read: async () => [] },
    findClips: async (body, track) => { calls.find.push({ subject: body.subject.name, team: body.team || '', query: body.query || '' }); return { ok: true, clips, cost: track.freeOnly ? 0 : 0.04 }; },
    findPhotos: async args => ({ ok: true, photos: [{ url: `/p/${args.person || args.team}`, sourceUrl: `https://image-cdn.essentiallysports.com/${encodeURIComponent(args.person || args.team || 'x')}.jpg`, title: args.person || args.team, verified: true, verifiedBy: 'vision' }], cost: 0 }),
    verifyWithVision: async () => ({ verdicts: new Map(), cost: 0 }),
  };
}
async function runReel(plan, opts = {}) {
  RS._test.reset();
  const d = deps(opts);
  const api = async body => {
    if (body.mode === 'scene-media') return SRC.sceneMedia(body, { deps: d, aiAllowed: true });
    if (body.mode === 'clip-judge') { const judgements = {}; body.clips.forEach(c => { judgements[c.url] = judgeOf(); }); return { ok: true, judgements, cost: 0.02 }; }
    return { ok: true };
  };
  const sample = async () => ({ frames: ['data:image/jpeg;base64,AAAA'], times: [5], samples: [{ t: 1, motion: 0.5 }, { t: 17, motion: 0.5 }] });
  return RS.mediaFor(plan, 'breakdown', { api, loadVideo: async () => ({ duration: 18 }), sampleClip: sample, ai: true });
}
const noOtherTeamClip = out => {
  Object.entries(out.beats).forEach(([id, b]) => {
    const p = b.pick || {};
    const sub = b.subject || {};
    if (p.kind === 'clip' || p.kind === 'presser') {
      assert.ok(!HOU_LAL.some(c => c.url === p.clip.url), `beat ${id} (${sub.name}) got a Rockets-Lakers clip`);
      if (p.label) assert.ok(!/LAKERS|ROCKETS/.test(p.label), `beat ${id} labelled ${p.label}`);
    }
  });
};

await test('code plan: the reel\'s team is the Thunder (the "fans" close, the most mentions, its city), never the Lakers it played', () => {
  const read = D4.readV4({ script: OKC });
  assert.equal(read.sport, 'nba');
  assert.equal(read.team.name, THUNDER);
  assert.deepEqual(read.opponents, [LAKERS]);
  const plan = codePlan(OKC);
  assert.equal(plan.team.name, THUNDER);
  subjects(plan).forEach(s => assert.notEqual(s.team, LAKERS, `${s.name} got the opponent as team`));
  const city = subjects(plan).find(s => /Oklahoma City/.test(s.name));
  assert.ok(city, 'the city beat has a subject');
  assert.equal(city.type, 'team', '"Oklahoma City" is a team, never a player');
  assert.equal(city.name, THUNDER);
  const sga = subjects(plan).find(s => s.name === 'Shai Gilgeous-Alexander');
  assert.equal(sga.type, 'player');
});

await test('code plan: a script that names the opponent first still gets its own team', () => {
  [OPP_FIRST, OPP_FIRST_2].forEach(script => {
    const plan = codePlan(script);
    assert.equal(plan.team && plan.team.name, THUNDER, script);
    subjects(plan).forEach(s => assert.notEqual(s.team, LAKERS, `${s.name}: ${script}`));
  });
  const st = SPORT.scriptTeam(OKC, 'nba');
  assert.equal(st.team.name, THUNDER);
  assert.ok(st.scores[THUNDER] > 0 && st.scores[LAKERS] < 0, JSON.stringify(st.scores));
  assert.equal(SPORT.teamByMention('Oklahoma City', 'nba').name, THUNDER);
  // Eagles-at-Cowboys stays right.
  assert.equal(SPORT.scriptTeam('The Eagles beat the Cowboys on Sunday. Jalen Hurts was sharp.', 'nfl').team.name, 'Philadelphia Eagles');
});

await test('live case: the Thunder reel never gets a Rockets-Lakers clip, tagged or not, and never a "LOS ANGELES LAKERS" label', async () => {
  const plan = codePlan(OKC);
  const tagged = await runReel(plan);
  noOtherTeamClip(tagged);
  const untagged = await runReel(plan, { clips: HOU_LAL.map(untag) });
  noOtherTeamClip(untagged);
  // The team rung searches the player's OWN team (from the roster), never the Lakers.
  const calls = {};
  await runReel(plan, { calls, clips: [] });
  assert.ok(!calls.find.some(c => c.team === LAKERS || /Lakers/.test(c.query)), JSON.stringify(calls.find));
  assert.ok(calls.find.some(c => c.subject === 'Shai Gilgeous-Alexander'), 'SGA is still searched for');
});

await test('an old plan that already says "Lakers" for every player: the roster puts SGA back on the Thunder; no Lakers clip, no Lakers label', async () => {
  const plan = codePlan(OKC);
  // Simulate the live plan: every subject's team (and the plan team) wrong.
  plan.team = { name: LAKERS };
  plan.chapters.forEach(c => c.beats.forEach(b => { if (b.media && b.media.subject) b.media.subject = { ...b.media.subject, team: LAKERS, ...(b.media.subject.type === 'team' ? {} : {}) }; }));
  const out = await runReel(plan, { clips: HOU_LAL.map(untag) });
  noOtherTeamClip(out);
  const sgaBeat = Object.values(out.beats).find(b => b.subject && b.subject.name === 'Shai Gilgeous-Alexander');
  assert.equal(sgaBeat.subject.team, THUNDER, 'the roster wins over the plan');
  assert.equal(sgaBeat.subject.teamVerified, true);
});

await test('roster unavailable: no team gate at all, even when the plan\'s team clip is judged 9/10 for that team', async () => {
  const plan = codePlan(OKC);
  plan.chapters.forEach(c => c.beats.forEach(b => { if (b.media && b.media.subject && b.media.subject.type === 'player') b.media.subject.team = LAKERS; }));
  const out = await runReel(plan, { clips: HOU_LAL.map(untag), roster: async () => null });
  Object.entries(out.beats).forEach(([id, b]) => {
    if (b.subject && b.subject.type === 'player') {
      assert.equal(b.subject.teamVerified, false, id);
      assert.ok(!(b.pick && b.pick.gate === 'team'), `${id}: no team gate without a verified team`);
      assert.ok(!(b.pick && (b.pick.kind === 'clip')), `${id}: no clip of another subject`);
    }
  });
  // The rule itself.
  assert.equal(C.teamGateOk({ type: 'player', name: 'X', team: THUNDER }), false);
  assert.equal(C.teamGateOk({ type: 'player', name: 'X', team: THUNDER, teamVerified: true }), true);
  assert.equal(C.teamGateOk({ type: 'game', name: 'X', team: THUNDER, teamVerified: true }), true);
  assert.equal(C.teamGateOk({ type: 'moment', name: 'X', team: THUNDER }), false);
});

await test('a verified Thunder player\'s beat takes Thunder footage (>= 7 for the Thunder) and labels it THUNDER; never a clip judged for another team', () => {
  const sub = { type: 'player', name: 'Shai Gilgeous-Alexander', team: THUNDER, teamVerified: true, key: 'shai gilgeous alexander' };
  const okc = espn('801', 'Thunder run in the 4th', [THUNDER]);
  const lal = untag(HOU_LAL[0]);
  const j = {
    [okc.url]: C.validateJudgement({ kind: 'game-action', quality: 8, action: [8], relevance: { 'shai gilgeous alexander': 5, 'oklahoma city thunder': 8 }, actionTeam: THUNDER }),
    [lal.url]: C.validateJudgement(judgeOf()),
  };
  const picks = C.gatedPicks([{ beatId: 'b1', subject: sub, wants: 'clip', clips: [lal, okc], durMs: 3000 }], { judgements: j });
  assert.equal(picks.b1.clip.url, okc.url);
  assert.equal(picks.b1.gate, 'team');
  assert.equal(picks.b1.label, 'OKLAHOMA CITY THUNDER', 'the label is the player\'s own team');
  const only = C.gatedPicks([{ beatId: 'b1', subject: sub, wants: 'clip', clips: [lal], durMs: 3000 }], { judgements: j });
  assert.notEqual(only.b1.kind, 'clip', 'a Rockets-Lakers clip never carries a Thunder player');
});

await test('stats: the final shares match the final picks (client-judged clips included)', async () => {
  const okcClips = [1, 2, 3].map(i => espn(`70${i}`, `Thunder highlights ${i}`, [THUNDER]));
  RS._test.reset();
  const d = deps({ clips: okcClips });
  const api = async body => {
    if (body.mode === 'scene-media') return SRC.sceneMedia(body, { deps: d, aiAllowed: true });
    if (body.mode === 'clip-judge') { const judgements = {}; body.clips.forEach(c => { judgements[c.url] = { kind: 'game-action', quality: 8, action: [7], relevance: { 'oklahoma city thunder': 9, 'shai gilgeous alexander': 5, 'chet holmgren': 4 } }; }); return { ok: true, judgements, cost: 0.02 }; }
    return { ok: true };
  };
  const out = await RS.mediaFor(codePlan(OKC), 'breakdown', { api, loadVideo: async () => ({ duration: 18 }), sampleClip: async () => ({ frames: ['data:image/jpeg;base64,AAAA'], times: [5], samples: [{ t: 1, motion: 0.5 }, { t: 17, motion: 0.5 }] }), ai: true });
  assert.ok(out.clipCount >= 1, `clips: ${out.clipCount}`);
  assert.equal(out.stats.clip, out.clipCount, 'stats count the same clips as clipCount');
  assert.equal(out.stats.shares.clip, Math.round((out.clipCount / out.stats.beats) * 100) / 100);
  const page = fs.readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  assert.match(page, /state\.sourcing = \{ \.\.\.state\.sourcing, clipCount: mc\.clipCount/, 'the page recomputes the stats from what is really on each beat');
  const srv = fs.readFileSync(new URL('../netlify/functions/_reel-sourcing.js', import.meta.url), 'utf8');
  assert.match(srv, /stats: \{ \.\.\.stats, stage: 'server' \}/, 'the server\'s numbers say they are pre-judge');
});

await test('timeouts: the search plan runs on Sonnet inside its wait; the ladder leaves the pre-screen its time', () => {
  const gw = require('../netlify/functions/_ai-gateway.js');
  const S = require('../netlify/functions/_reel-clip-search.js');
  assert.equal(gw.matchRoute('reels-clip-search').tier, 'fast');
  assert.ok(S.LIMITS.searchTimeoutMs < SRC.LIMITS.planMs, 'the call ends before the wait (no billed call outlives it)');
  assert.ok(S.LIMITS.prescreenTimeoutMs < SRC.LIMITS.prescreenMs);
  const srv = fs.readFileSync(new URL('../netlify/functions/_reel-sourcing.js', import.meta.url), 'utf8');
  assert.match(srv, /const ladderDeadline = deadlineAt - \(searchMod && aiAllowed \? LIMITS\.prescreenMs \+ 3000 : 0\);/);
  const cs = fs.readFileSync(new URL('../netlify/functions/_reel-clip-search.js', import.meta.url), 'utf8');
  assert.match(cs, /feature: SEARCH_FEATURE, tier: 'fast'/);
});

console.log(`\n${passed} Reels clips team-hotfix tests passed.`);
