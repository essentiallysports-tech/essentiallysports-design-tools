#!/usr/bin/env node
// Reels CLIPS lane (2026-12-01). Owner: "more videos than images", "never saw
// it getting a video, it should get video and put the clip in the video".
//
// Live diagnosis (production, Eagles NFL script, fresh tab): 6 beats planned,
// 22 candidates judged by Opus for $0.31, 0 clips placed. Causes covered here:
//   (a) a team beat's moment never reached the judge, and a missing moment
//       was read as a refusal;
//   (b) a beat could only take its own candidates (no reel-wide pool);
//   (c) a clip was never reused, even on another part of it;
//   (d) first-name matches ("Jalen Coker") counted as player candidates;
//   (e) the judge cap was per browser tab, not per reel;
//   (f) everything was dropped past the page's 200 s deadline;
//   (h) only NFL / CFB / MLB had trusted clip sources;
//   (i) AI b-roll was off unless switched on;
//   (j) clips played in a 960x540 card;
//   (k)(l)(m) AI-led search, Grok on every subject, the AI pre-screen.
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
const LIB = require('../netlify/functions/_reel-clip-confirmed.js');
const SPORT = require('../netlify/functions/_reel-sport.js');
const TEAMS = require('../netlify/functions/_clip-teams.js');
const TRUST = require('../netlify/functions/_clip-trust.js');
const SOURCES = require('../video-ads-sources.js');
const MEDIA = require('../netlify/functions/_reel-media.js');
const gw = require('../netlify/functions/_ai-gateway.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✅ ${name}`); } catch (error) { console.error(`❌ ${name}\n   ${error.stack}`); process.exitCode = 1; }
}

// ─── The live Eagles fixture ────────────────────────────────────────────
const EAGLES = 'Philadelphia Eagles';
const sub = (type, name, moment = '') => ({ type, name, team: EAGLES, ...(moment ? { moment } : {}) });
const PLAN = {
  v: 4, sport: 'nfl', team: { name: EAGLES }, esStyle: 'breakdown', title: 'Eagles beat Dallas',
  chapters: [{ id: 'c1', beats: [
    { id: 'b1', vo: 'Jalen Hurts ran the show in Dallas on Sunday.', media: { kind: 'clip', subject: sub('player', 'Jalen Hurts', 'Eagles vs Cowboys on Sunday') } },
    { id: 'b2', vo: 'His touchdown pass broke it open.', media: { kind: 'clip', subject: sub('player', 'Jalen Hurts', 'touchdown pass against the Cowboys') } },
    { id: 'b3', vo: 'Saquon Barkley did the rest on the ground.', media: { kind: 'clip', subject: sub('player', 'Saquon Barkley', 'rushing against the Cowboys') } },
    { id: 'b4', vo: 'And the defense never let Dallas breathe.', media: { kind: 'clip', subject: sub('team', EAGLES, 'defense against the Cowboys') } },
  ] }, { id: 'c2', beats: [
    { id: 'b5', vo: 'The Eagles sit at the top of the NFC East.', media: { kind: 'photo', subject: sub('team', EAGLES) } },
    { id: 'b6', vo: 'Hurts said it was their best game yet.', media: { kind: 'presser', subject: sub('player', 'Jalen Hurts') } },
  ] }],
};
const vid = id => [{ url: `https://video.twimg.com/${id}.mp4`, width: 720, height: 1280 }];
const xclip = (id, handle, text, teams, extra = {}) => ({ url: `https://x.com/${handle}/status/${id}`, handle, text, source: 'official', platform: 'x', ageHours: 30, durationMs: 20000, shortSide: 720, teams, variants: vid(id), ...extra });
// The real Eagles-at-Cowboys clips (team accounts + the league) and the wrong game.
const E = [1, 2, 3, 4].map(i => xclip(`e${i}`, i % 2 ? 'Eagles' : 'NFL', i % 2 ? 'Eagles at Cowboys: the drive' : 'PHI vs DAL highlights', [EAGLES, 'Dallas Cowboys']));
const WRONG = [
  xclip('p1', 'Panthers', 'Jalen Coker toe-tap TD', ['Carolina Panthers', 'Tampa Bay Buccaneers']),
  xclip('p2', 'Panthers', 'Tyrel Dodson pick six', ['Carolina Panthers', 'Tampa Bay Buccaneers']),
];
// Live judge outputs: the Eagles clips score the team 8-9, the players 3-5, NO moment keys.
const LIVE_REL = [
  { 'philadelphia eagles': 9, 'jalen hurts': 5, 'saquon barkley': 4 },
  { 'philadelphia eagles': 8, 'jalen hurts': 4, 'saquon barkley': 5 },
  { 'philadelphia eagles': 9, 'jalen hurts': 4, 'saquon barkley': 3 },
  { 'philadelphia eagles': 8, 'jalen hurts': 5, 'saquon barkley': 4 },
];
const judgeFor = url => {
  const i = E.findIndex(c => c.url === url);
  // actionTeam (2026-12-01 follow-up): the judge says whose play it is; the team gate needs it.
  if (i >= 0) return { kind: 'game-action', quality: 8, action: [4, 9, 5], relevance: LIVE_REL[i], teams: ['Philadelphia Eagles', 'Dallas Cowboys'], players: [], actionTeam: 'Philadelphia Eagles' };
  return { kind: 'game-action', quality: 7, action: [6, 6, 6], relevance: { 'philadelphia eagles': 0, 'jalen hurts': 1, 'saquon barkley': 0 }, teams: ['Carolina Panthers'], players: [url.includes('p1') ? 'Jalen Coker' : 'Tyrel Dodson'] };
};
const photo = name => ({ url: `/api/es-image-search?image=${name}`, sourceUrl: `https://image-cdn.essentiallysports.com/${name}.jpg`, title: name, verified: true, verifiedBy: 'vision', focus: { x: 0.3, y: 0.1, w: 0.4, h: 0.6 } });

function deps({ calls = {}, bySubject = {}, aiCall = null, aiText = null } = {}) {
  calls.find = []; calls.ai = [];
  return {
    teams: require('../video-ads-teams.js'),
    clipTeams: TEAMS,
    sources: SOURCES,
    clipSearch: SEARCH,
    judgeCache: new Map(),
    log: line => { calls.log = line; },
    gateway: { gatewayConfigured: () => true, featureDisabled: () => false, aiText: aiText || (async args => { calls.ai.push(args.track && args.track.feature); return { text: '{}', cost: 0 }; }) },
    ...(aiCall ? { aiCall: async args => { calls.ai.push(args.feature); return aiCall(args); } } : {}),
    rosterTeam: require('./_reel-roster-mock.cjs').rosterTeam, // players' own teams (no network)
    confirmed: { keysFor: LIB.keysFor, read: async () => [] },
    findClips: async (body, track) => {
      calls.find.push({ subject: body.subject.name, query: body.query || '', team: body.team || '', accounts: body.accounts || [], windowHours: body.windowHours || 0, live: !track.freeOnly, grok: track.grok === true });
      return { ok: true, clips: bySubject[body.subject.name] || [], cost: track.freeOnly ? (track.grok ? 0.01 : 0) : 0.04 };
    },
    findPhotos: async args => ({ ok: true, photos: [photo((args.person || args.team || args.query || 'x').replace(/\W+/g, '-'))], cost: 0 }),
    verifyWithVision: async () => ({ verdicts: new Map(), cost: 0 }),
  };
}
const BY_SUBJECT = { 'Jalen Hurts': [WRONG[0], E[0]], 'Saquon Barkley': [WRONG[1], E[1]], [EAGLES]: [E[0], E[1], E[2], E[3]] };

async function runReel({ api: wrap = null, calls = {}, opts = {} } = {}) {
  const d = deps({ calls, bySubject: BY_SUBJECT });
  const judgeCalls = [];
  const api = async body => {
    if (body.mode === 'scene-media') return SRC.sceneMedia(body, { deps: d, aiAllowed: true });
    if (body.mode === 'clip-judge') {
      judgeCalls.push(body);
      const judgements = {};
      body.clips.forEach(c => { judgements[c.url] = judgeFor(c.url); });
      return { ok: true, judgements, cost: 0.08 };
    }
    return { ok: true };
  };
  const sample = async () => ({ frames: ['data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,AAAA'], times: [3, 10, 17], samples: [{ t: 1, motion: 0.3 }, { t: 5, motion: 0.8 }, { t: 10, motion: 0.6 }, { t: 15, motion: 0.9 }, { t: 19, motion: 0.4 }] });
  const out = await RS.mediaFor(PLAN, 'breakdown', { api: wrap ? wrap(api) : api, loadVideo: async () => ({ duration: 20 }), sampleClip: sample, ai: true, ...opts });
  return { out, judgeCalls, calls };
}

await test('live Eagles fixture: >= 4 clips placed, team footage labelled as the team, no Panthers clip anywhere', async () => {
  RS._test.reset();
  const { out, calls } = await runReel();
  const picks = Object.entries(out.beats).map(([id, b]) => ({ id, ...b.pick }));
  const clips = picks.filter(p => p.kind === 'clip');
  assert.ok(clips.length >= 4, `clips placed: ${clips.length} (${picks.map(p => `${p.id}:${p.kind}/${p.gate || ''}`).join(' ')})`);
  assert.ok(clips.every(p => E.some(e => e.url === p.clip.url)), 'only the real Eagles-at-Cowboys clips');
  // Honest labels: a player beat carrying team footage says the team, never the player.
  ['b1', 'b2', 'b3'].forEach(id => {
    const p = out.beats[id].pick;
    assert.equal(p.kind, 'clip', id);
    assert.equal(p.gate, 'team', `${id}: team footage (the judge could not identify the player)`);
    assert.equal(p.label, 'PHILADELPHIA EAGLES');
    assert.equal(C.isConfirmedPick(p), false, 'team footage is never counted as a confirmed clip of the player');
    assert.match(C.clipStatus(p, out.beats[id].subject.name).text, /^Team clip, not /);
  });
  const b4 = out.beats.b4.pick;
  assert.equal(b4.kind, 'clip', 'the team beat takes its own team clip (moment not scored = cannot tell)');
  assert.equal(b4.gate, 'judge');
  // The Panthers clips were dropped before the judge (tagged with other teams only).
  assert.ok(!Object.values(out.beats).some(b => (b.clips || []).some(c => /Panthers/.test(c.handle))), 'other-team candidates never reach a beat');
  assert.ok(/"otherTeams":[1-9]/.test(calls.log), calls.log);
  // Distinct parts when a clip is reused.
  const seen = new Map();
  clips.forEach(p => { const list = seen.get(p.clip.url) || []; list.forEach(r => assert.ok(p.segment.inSec >= r[1] - 0.01 || p.segment.outSec <= r[0] + 0.01, 'a reused clip plays another part')); seen.set(p.clip.url, [...list, [p.segment.inSec, p.segment.outSec]]); });
});

await test('a wrong player is never labelled as that player (Jalen Coker judged for a Hurts beat)', () => {
  const s = { type: 'player', name: 'Jalen Hurts', team: EAGLES, teamVerified: true, key: 'jalen hurts', moment: 'touchdown pass' };
  const coker = { ...WRONG[0], teams: [] };
  const scenes = [{ beatId: 'b1', subject: s, wants: 'clip', clips: [coker], durMs: 3000 }];
  const picks = C.gatedPicks(scenes, { judgements: { [coker.url]: { ...C.validateJudgement(judgeFor(coker.url)) } } });
  assert.notEqual(picks.b1.kind, 'clip', 'relevance 1 for Hurts, 0 for the Eagles: refused');
  // Even with the judge down, a first-name caption never passes the text gate.
  const p2 = C.gatedPicks(scenes, { judgements: {}, judgeAvailable: true, judgeFailed: true });
  assert.notEqual(p2.b1.kind, 'clip');
  // And a clip that passes only for the team is labelled with the team.
  const e = E[0];
  const p3 = C.gatedPicks([{ ...scenes[0], clips: [e] }], { judgements: { [e.url]: C.validateJudgement(judgeFor(e.url)) } });
  assert.equal(p3.b1.gate, 'team');
  assert.equal(p3.b1.label, 'PHILADELPHIA EAGLES');
  assert.doesNotMatch(p3.b1.why, /^judge confirmed/);
});

await test('(a) moment gate: a missing moment = cannot tell (5); each distinct moment of a subject is judged under its own key', async () => {
  const s = { type: 'team', name: EAGLES, key: 'philadelphia eagles', moment: 'defense against the Cowboys' };
  assert.equal(C.passesGate({ kind: 'game-action', relevance: { 'philadelphia eagles': 8 }, moment: {} }, s), true);
  assert.equal(C.passesGate({ kind: 'game-action', relevance: { 'philadelphia eagles': 8 }, moment: { 'philadelphia eagles': 2 } }, s), false, 'a wrong moment still fails');
  assert.equal(C.passesGate({ kind: 'game-action', relevance: { 'jalen hurts': 9 }, moment: { 'jalen hurts': 9, 'jalen hurts#2': 1 } }, { type: 'player', name: 'Jalen Hurts', key: 'jalen hurts', momentKey: 'jalen hurts#2', moment: 'TD pass' }), false, 'the second moment reads its own key');
  const res = await SRC.sceneMedia({ plan: PLAN }, { deps: deps({ bySubject: BY_SUBJECT }), aiAllowed: true });
  const keys = res.subjects.map(x => x.key);
  assert.ok(keys.includes('jalen hurts') && keys.includes('jalen hurts#2'), keys.join(', '));
  assert.equal(res.subjects.find(x => x.key === 'jalen hurts').moment, 'Eagles vs Cowboys on Sunday');
  assert.equal(res.subjects.find(x => x.key === 'jalen hurts#2').moment, 'touchdown pass against the Cowboys');
  const team = res.subjects.find(x => x.key === 'philadelphia eagles');
  assert.equal(team.moment, 'defense against the Cowboys', 'the team row keeps the team beat\'s moment (live: it was lost)');
  assert.equal(res.beats.find(b => b.beatId === 'b2').subject.momentKey, 'jalen hurts#2');
  assert.deepEqual(res.beats.find(b => b.beatId === 'b3').subject.opponents, ['Dallas Cowboys'], 'the opponent from the moment');
});

await test('(b) reel-wide pool: a beat takes a judged clip found for another beat; never an unjudged one', () => {
  const j = C.validateJudgement(judgeFor(E[2].url));
  const scenes = [
    { beatId: 'b1', subject: { type: 'team', name: EAGLES, key: 'philadelphia eagles' }, wants: 'clip', clips: [E[2]], durMs: 3000 },
    { beatId: 'b2', subject: { type: 'player', name: 'Saquon Barkley', team: EAGLES, teamVerified: true, key: 'saquon barkley' }, wants: 'clip', clips: [], durMs: 3000 },
  ];
  const picks = C.gatedPicks(scenes, { judgements: { [E[2].url]: j } });
  assert.equal(picks.b2.kind, 'clip', 'Barkley\'s beat had no candidates of its own');
  assert.equal(picks.b2.gate, 'team');
  assert.equal(picks.b2.shared, true);
  const none = C.gatedPicks(scenes, { judgements: {}, judgeAvailable: false });
  assert.notEqual(none.b2.kind, 'clip', 'the pool never lends an unjudged clip');
});

await test('(c) reuse: a clip may carry another beat on a part that does not overlap; a short clip is never reused', () => {
  const j = C.validateJudgement(judgeFor(E[0].url));
  const team = { type: 'team', name: EAGLES, key: 'philadelphia eagles' };
  const scenes = ['b1', 'b2', 'b3'].map(id => ({ beatId: id, subject: team, wants: 'clip', clips: [E[0]], durMs: 4000 }));
  const samples = { [E[0].url]: [0, 4, 8, 12, 16, 19].map(t => ({ t, motion: 0.5 })) };
  const picks = C.gatedPicks(scenes, { judgements: { [E[0].url]: j }, samples });
  const segs = ['b1', 'b2', 'b3'].map(id => picks[id]).filter(p => p.kind === 'clip').map(p => [p.segment.inSec, p.segment.outSec]);
  assert.equal(segs.length, 3, 'a 20 s clip carries three 4 s beats');
  segs.forEach((a, i) => segs.forEach((b, k) => { if (i < k) assert.ok(a[1] <= b[0] + 0.01 || b[1] <= a[0] + 0.01, `parts ${a} and ${b} overlap`); }));
  assert.equal(picks.b2.reused, 1);
  const short = { ...E[0], durationMs: 5000 };
  const p2 = C.gatedPicks(scenes.map(s => ({ ...s, clips: [short] })), { judgements: { [short.url]: j } });
  assert.equal(['b1', 'b2', 'b3'].filter(id => p2[id].kind === 'clip').length, 1, 'a 5 s clip cannot give two 4 s parts');
  // Parts already on other beats (the page sends them) are avoided too.
  const p3 = C.gatedPicks([scenes[0]], { judgements: { [E[0].url]: j }, samples, used: new Set([E[0].url]), usedSegments: { [E[0].url]: [[0, 10]] } });
  assert.ok(p3.b1.segment.inSec >= 10 - 0.01, `took ${p3.b1.segment.inSec}`);
  // The page: the refusal of a used clip only applies to the same part.
  const page = fs.readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  assert.match(page, /partOverlaps\(pick\.segment, usedParts\.get\(pick\.clip\.url\)/);
  // assign() keeps its own different-part rule.
  const a = C.assign([E[0]], [{ id: 'x1', durMs: 4000, subject: team }, { id: 'x2', durMs: 4000, subject: team }], {}, { judgements: { [E[0].url]: j }, samples, minScore: 0 });
  if (a.x1 && a.x2) assert.ok(!C.overlapsAny(a.x2.segment, [[a.x1.segment.inSec, a.x1.segment.outSec]]));
});

await test('(d) search precision: only full-name / team matches count as enough; other-team clips are dropped before judging', async () => {
  const hurts = { type: 'player', name: 'Jalen Hurts', team: EAGLES, key: 'jalen hurts' };
  const d = deps({});
  assert.equal(SRC.otherTeamOnly(WRONG[0], hurts, ['philadelphia eagles', 'eagles'], d), true, 'Jalen Coker (Panthers) for a Hurts beat');
  assert.equal(SRC.otherTeamOnly(E[0], hurts, ['philadelphia eagles', 'eagles'], d), false);
  assert.equal(SRC.otherTeamOnly({ ...WRONG[0], text: 'Jalen Hurts and the Eagles next' }, hurts, ['philadelphia eagles'], d), false, 'naming the subject in full keeps it');
  assert.equal(SRC.otherTeamOnly({ ...E[0], teams: [], handle: 'NFL' }, hurts, ['philadelphia eagles'], d), false, 'no tags: the judge decides');
  assert.equal(SRC.otherTeamOnly(xclip('c1', 'dallascowboys', 'Cowboys drive', ['Dallas Cowboys']), { ...hurts, opponents: ['Dallas Cowboys'] }, ['philadelphia eagles', 'dallas cowboys'], d), false, 'the opponent\'s footage of the game stays');
  // "Jalen ..." first-name hits never stop the ladder.
  const calls = {};
  const d2 = deps({ calls, bySubject: { 'Jalen Hurts': [xclip('j1', 'NFL', 'Jalen Carter sack', []), xclip('j2', 'NFL', 'Jalen Ramsey pick', [])] } });
  const r = await SRC.clipsForSubject(hurts, 'clip', { deps: d2, sport: 'nfl', track: {}, exclude: new Set(), claimLive: () => false, refundLive: () => {}, deadlineAt: Date.now() + 60000, now: () => Date.now(), need: 3 });
  assert.equal(r.rungs.length, C.ladderFor(hurts, 'clip').length, `the ladder kept going: ${r.rungs.map(x => x.rung).join(',')}`);
  // Two full-name hits do stop it (need 2 for one beat).
  const d3 = deps({ bySubject: { 'Jalen Hurts': [xclip('h1', 'Eagles', 'Jalen Hurts keeper', [EAGLES]), xclip('h2', 'Eagles', 'Jalen Hurts to Brown', [EAGLES])] } });
  const r3 = await SRC.clipsForSubject(hurts, 'clip', { deps: d3, sport: 'nfl', track: {}, exclude: new Set(), claimLive: () => false, refundLive: () => {}, deadlineAt: Date.now() + 60000, now: () => Date.now(), need: 2 });
  assert.equal(r3.rungs.length, 1, 'enough after the first rung');
});

await test('(e) judge budget per reel: a 2nd and 3rd reel in the same tab are still judged; Find clips judges only its beats', async () => {
  RS._test.reset();
  const one = await runReel();
  assert.ok(one.judgeCalls.length >= 1);
  const two = await runReel();
  assert.ok(two.judgeCalls.length >= 1, 'the 2nd reel in the tab is judged (was capped per tab)');
  const three = await runReel();
  assert.ok(three.judgeCalls.length >= 1);
  assert.ok(RS.spent.judge <= C.JUDGE.maxUsdPerReel + 1e-9, 'the cap still holds within one reel');
  RS._test.reset();
  const only = await runReel({ opts: { beatIds: ['b3'] } });
  const urls = only.judgeCalls.flatMap(c => c.clips.map(x => x.url));
  assert.ok(urls.length && urls.every(u => BY_SUBJECT['Saquon Barkley'].some(c => c.url === u)), `only b3's candidates: ${urls.join(', ')}`);
});

await test('(f) past the deadline the clips judged so far are kept (partial), never dropped', async () => {
  RS._test.reset();
  let release;
  const gate = new Promise(r => { release = r; });
  const wrap = api => async body => { if (body.mode === 'clip-judge' && body.clips.some(c => c.url === E[3].url)) await gate; return api(body); };
  const run = runReel({ api: wrap });
  await new Promise(r => setTimeout(r, 200));
  const part = RS.partial(PLAN);
  assert.ok(part && part.beats, 'a partial answer is available while the run is still going');
  release();
  await run;
  // An internal budget: no new wave starts past it; what was judged is used.
  RS._test.reset();
  const late = await runReel({ opts: { budgetMs: 1 } });
  assert.ok(late.out.notes.some(n => /ran long/.test(n)), late.out.notes.join(' | '));
  const page = fs.readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  assert.match(page, /\.catch\(\(\) => \(SRC\(\) && typeof SRC\(\)\.partial === 'function' \? SRC\(\)\.partial\(plan\) : null\)\)/);
});

await test('(g) bigger pools: 6 live searches, the reel window is 21-30 days, ladder goal scales with beats', async () => {
  assert.equal(SRC.LIMITS.liveSearches, 6);
  assert.equal(SRC.reelWindowHours('nfl', Date.UTC(2026, 11, 1)), 21 * 24);
  assert.equal(SRC.reelWindowHours('mlb', Date.UTC(2026, 11, 1)), 30 * 24, 'MLB offseason');
  assert.equal(SRC.reelWindowHours('nba', Date.UTC(2026, 11, 1)), 21 * 24);
  assert.equal(SRC.reelWindowHours('wnba', Date.UTC(2026, 11, 1)), 30 * 24, 'WNBA offseason');
  const calls = {};
  await SRC.sceneMedia({ plan: PLAN }, { deps: deps({ calls, bySubject: BY_SUBJECT }), aiAllowed: true });
  assert.ok(calls.find.every(c => c.windowHours >= 21 * 24), calls.find.map(c => c.windowHours).join(','));
  const va = fs.readFileSync(new URL('../netlify/functions/video-ads.js', import.meta.url), 'utf8');
  assert.match(va, /const hit = fromCache\(key\);/, 'free-only runs read the 30-minute cache');
  const LIBS = require('../netlify/functions/_clip-library.js');
  assert.equal(LIBS.KEEP_DAYS, 30);
});

await test('(h) all sports: league / team / network accounts and official sites are trusted; sport keys everywhere', () => {
  ['nba', 'wnba', 'nhl', 'mls', 'golf', 'tennis', 'f1'].forEach(s => {
    assert.ok(SPORT.CLIP_SPORTS.includes(s), `_reel-sport ${s}`);
    assert.ok(TEAMS.CLIP_SPORTS.includes(s), `_clip-teams ${s}`);
    assert.ok(require('../netlify/functions/_clip-library.js').SPORTS?.includes?.(s) ?? true);
    assert.ok(SOURCES.sourcesFor(s).league.length >= 1, `${s} league accounts`);
  });
  const va = require('../netlify/functions/video-ads.js').clipPipeline;
  assert.ok(['nba', 'nhl', 'golf', 'f1'].every(s => va.CLIP_SPORTS.includes(s)));
  assert.deepEqual(va.AD_SPORTS, ['nfl', 'cfb', 'mlb'], 'the Video Ads page keeps its three tabs');
  [['Lakers', 'official'], ['NBA', 'league'], ['NHL', 'league'], ['PGATOUR', 'league'], ['LPGA', 'league'], ['ATPTour', 'league'], ['WTA', 'league'], ['F1', 'league'], ['MLS', 'league'], ['Wimbledon', 'league'], ['TheMasters', 'league']]
    .forEach(([h, kind]) => { const t = TRUST.classify({ platform: 'x', handle: h }); assert.equal(t.trusted, true, h); assert.equal(t.kind, kind, h); });
  ['nba.com', 'wnba.com', 'nhl.com', 'pgatour.com', 'lpga.com', 'atptour.com', 'wtatennis.com', 'masters.com', 'wimbledon.com', 'usopen.org', 'rolandgarros.com', 'ausopen.com', 'formula1.com', 'mlssoccer.com']
    .forEach(d => assert.equal(TRUST.classify({ url: `https://www.${d}/video/x` }).trusted, true, d));
  assert.equal(TRUST.classify({ platform: 'x', handle: 'nbafanpage123' }).trusted, false, 'fans stay untrusted');
  assert.equal(TEAMS.findTeam('Panthers', 'nhl').name, 'Florida Panthers', 'a lookup in a sport stays in it');
  assert.equal(TEAMS.findTeam('Panthers', 'nfl').name, 'Carolina Panthers');
  assert.equal(SPORT.inferSport('Connor McDavid scored a hat trick for the Edmonton Oilers').sport, 'nhl');
  assert.equal(SPORT.inferSport('Scottie Scheffler birdied the 18th to win the Masters').sport, 'golf');
  assert.equal(SPORT.inferSport('Max Verstappen took pole position at the Las Vegas Grand Prix').sport, 'f1');
  assert.equal(SPORT.inferSport('The Panthers won again').sport, 'nfl', 'a shared nickname falls back to the bigger ES sport');
  // Season windows per league.
  assert.equal(TEAMS.windowHours('nba', Date.UTC(2026, 11, 1)), 120);
  assert.equal(TEAMS.windowHours('wnba', Date.UTC(2026, 11, 1)), 720, 'offseason: 30 days');
  assert.equal(TEAMS.windowHours('golf', Date.UTC(2026, 6, 1)), 168);
});

await test('(i) AI b-roll: on by default, max 4, only beats with no real clip and no named person; AI label + rights', () => {
  const st = MEDIA.clipsStatus({ AI_GATEWAY_API_KEY: 'k' });
  assert.equal(st.ready, true);
  assert.equal(st.max, 4);
  assert.equal(st.perClip, 0.12, 'Veo 3.1 Lite 720p, no audio: $0.03/s (live Gateway list) x 4 s');
  assert.equal(MEDIA.clipsStatus({ AI_GATEWAY_API_KEY: 'k', REELS_AI_CLIPS: 'off' }).ready, false, 'REELS_AI_CLIPS=off pauses it');
  assert.equal(MEDIA.clipsStatus({ AI_GATEWAY_API_KEY: 'k', REELS_AI_CLIPS_MAX: '9' }).max, 6, 'never above 6');
  const plan = { v: 4, chapters: [{ id: 'c1', beats: [
    { id: 'p1', vo: 'Hurts', media: { kind: 'clip', subject: { type: 'player', name: 'Jalen Hurts', team: EAGLES } } },
    { id: 't1', vo: 'The Eagles', media: { kind: 'clip', subject: { type: 'team', name: EAGLES } } },
    { id: 't2', vo: 'The crowd', media: { kind: 'photo', subject: { type: 'team', name: EAGLES } } },
    { id: 'g1', vo: 'The game', media: { kind: 'clip', subject: { type: 'game', name: 'Eagles at Cowboys', team: EAGLES } } },
    { id: 'm1', vo: 'Numbers', module: { type: 'bars' }, media: { kind: 'none' } },
    { id: 'c2', vo: 'Cards', media: { kind: 'cards', cards: [{ name: 'Jalen Hurts' }] } },
    { id: 'pr', vo: 'Presser', media: { kind: 'presser', subject: { type: 'team', name: EAGLES } } },
    { id: 'x1', vo: 'Clip', media: { kind: 'clip', subject: { type: 'team', name: EAGLES } } },
    { id: 'x2', vo: 'More', media: { kind: 'clip', subject: { type: 'team', name: EAGLES } } },
  ] }] };
  const picks = { p1: { kind: 'photo' }, t1: { kind: 'none' }, t2: { kind: 'photo' }, g1: { kind: 'none' }, x1: { kind: 'clip', clip: { url: 'u' } }, x2: { kind: 'none' } };
  const t = C.brollTargets(plan, picks, { max: 4 });
  const ids = t.map(x => x.beatId);
  assert.ok(!ids.includes('p1'), 'a named person never gets AI b-roll');
  assert.ok(!ids.includes('x1'), 'a beat with a real clip keeps it');
  assert.ok(!ids.includes('m1') && !ids.includes('c2') && !ids.includes('pr'));
  assert.deepEqual(ids, ['t1', 'g1', 'x2', 't2'], 'empty beats first, then photo beats; at most 4');
  assert.ok(t.every(x => C.BROLL.scenes.includes(x.scene)));
  assert.equal(C.brollTargets(plan, picks, { max: 4, used: 3 }).length, 1, 'the cap counts clips already made');
  // Prompts never carry names; the rights record says AI.
  const F = require('../reel-formats.js');
  assert.doesNotMatch(F.scenePrompt({ scene: 'Jalen Hurts', sport: 'nfl', motion: true }).prompt, /Hurts/);
  const page = fs.readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  assert.match(page, /aiClips: true, aiClipsUsed: 0/, 'on by default on the page');
  assert.match(page, /function autoBroll\(plan, rows = \{\}\)/);
  assert.match(page, /label: `AI b-roll \(/, 'labelled AI b-roll');
});

await test('(j) full-bleed: a clip beat with no module fills the frame width; a module beat keeps the card', () => {
  const ES4 = require('../reel-es4.js');
  const src = fs.readFileSync(new URL('../reel-es4.js', import.meta.url), 'utf8');
  // REELS-DESIGN 2026-12-01: the full window stops above its own caption band
  // (1080 x 880), and needs a source that covers it sharply (else 'wide' 16:9).
  assert.deepEqual(ES4.LAYOUTS.full.media, { x: 0, y: 600, w: 1080, h: 880, full: 1 });
  assert.equal(ES4.LAYOUTS.full.cap, 1560);
  assert.match(src, /if \(hasMedia && isClip && \['clip', 'presser', 'auto', 'photo'\]\.includes\(b\.media\.kind\)\) return sharpEnough\('full', src\) \? 'full'/);
  assert.ok(ES4, 'the engine loads');
});

await test('(k) AI-led search: one plan of precise queries + trusted accounts per reel; bad queries and invented accounts are dropped', async () => {
  const calls = {};
  const aiCall = async args => {
    assert.equal(args.feature, 'reels-clip-search');
    assert.match(args.messages[0].content, /ACCOUNTS: .*@Eagles/);
    return { text: JSON.stringify({ subjects: [
      { id: 's1', queries: ['"Jalen Hurts" Cowboys Week 13 touchdown pass', '"Jalen" highlights'], accounts: ['Eagles', 'NFL', 'randomfan123'] },
      { id: 's3', queries: ['"Saquon Barkley" rushing vs Cowboys Week 13'], accounts: ['NFLonFOX'] },
    ] }), cost: 0.03, model: 'anthropic/claude-opus-5.5' };
  };
  const d = deps({ calls, bySubject: BY_SUBJECT, aiCall });
  const res = await SRC.sceneMedia({ plan: PLAN }, { deps: d, aiAllowed: true });
  const hurts = calls.find.filter(c => c.subject === 'Jalen Hurts');
  // 2026-12-01: the ladder no longer waits for the plan; its queries join as soon as it arrives.
  const aiRung = hurts.find(c => c.query === '"Jalen Hurts" Cowboys Week 13 touchdown pass');
  assert.ok(aiRung, 'the AI query is searched');
  assert.ok(hurts.indexOf(aiRung) <= 2, `soon after the plan arrives (${hurts.map(c => c.query || c.team).join(' | ')})`);
  assert.ok(!hurts.some(c => c.query === '"Jalen" highlights'), 'a query without the full name is dropped');
  assert.deepEqual(aiRung.accounts, ['Eagles', 'NFL'], 'only trusted accounts ride along');
  assert.ok(res.costs.ai >= 0.03);
  assert.ok(res.search.aiPlan >= 1);
  // AI off: no planner call, today's ladder.
  const calls2 = {};
  await SRC.sceneMedia({ plan: PLAN }, { deps: deps({ calls: calls2, bySubject: BY_SUBJECT, aiCall }), aiAllowed: false });
  assert.equal(calls2.ai.length, 0, 'AI off: no AI search plan, no pre-screen');
  assert.ok(!calls2.find.some(c => c.query === '"Jalen Hurts" Cowboys Week 13 touchdown pass'), 'AI off: no AI query (the code\'s own quoted queries are free)');
  // Unit: query fit.
  assert.equal(SEARCH.queryFits('"Jalen Hurts" vs Dallas', { type: 'player', name: 'Jalen Hurts' }), true);
  assert.equal(SEARCH.queryFits('Jalen Coker TD', { type: 'player', name: 'Jalen Hurts' }), false);
  assert.equal(SEARCH.queryFits('Eagles defense vs Cowboys', { type: 'team', name: EAGLES, team: EAGLES }, 'Eagles'), true);
});

await test('(l) Grok on every distinct subject, capped at 8 a reel; live searches capped at 6; costs tracked', async () => {
  const names = ['Jalen Hurts', 'Saquon Barkley', 'A.J. Brown', 'DeVonta Smith', 'Dallas Goedert', 'Jalen Carter', 'Zack Baun', 'Cooper DeJean', 'Lane Johnson'];
  const plan = { v: 4, sport: 'nfl', team: { name: EAGLES }, esStyle: 'breakdown', chapters: [{ id: 'c1', beats: names.map((n, i) => ({ id: `b${i + 1}`, vo: `${n} played well.`, media: { kind: 'clip', subject: { type: 'player', name: n, team: EAGLES } } })) }] };
  const calls = {};
  const res = await SRC.sceneMedia({ plan }, { deps: deps({ calls }), aiAllowed: true });
  const grok = calls.find.filter(c => c.grok);
  assert.ok(grok.length <= SRC.LIMITS.grokCalls && grok.length === Math.min(SRC.LIMITS.grokCalls, SRC.LIMITS.subjects), `grok runs: ${grok.length}`);
  assert.equal(new Set(grok.map(c => c.subject)).size, grok.length, 'one Grok run per subject');
  assert.ok(calls.find.filter(c => c.live).length <= SRC.LIMITS.liveSearches);
  assert.equal(res.search.grok, grok.length);
  assert.ok(res.cost > 0 && Number.isFinite(res.costs.clips));
  // video-ads: Grok may run on a free rung when the reel asks (and only Grok).
  const va = fs.readFileSync(new URL('../netlify/functions/video-ads.js', import.meta.url), 'utf8');
  assert.match(va, /if \(grok === true && s\.id === 'grok' && paid\) return true;/);
});

await test('(m) AI pre-screen: drops the Panthers clips, keeps every Eagles-at-Cowboys clip, never drops a team / game match', async () => {
  const hurts = { type: 'player', name: 'Jalen Hurts', team: EAGLES, opponents: ['Dallas Cowboys'] };
  const untag = c => ({ ...c, teams: [], handle: 'NFL', thumb: `https://pbs.twimg.com/${c.url.slice(-2)}.jpg` });
  const pairs = [...WRONG.map(untag), ...E.map(untag), untag(xclip('u1', 'NFL', 'What a throw', []))].map(clip => ({ clip, sub: hurts }));
  let seen = '';
  const aiCall = async args => {
    assert.equal(args.feature, 'reels-clip-prescreen');
    seen = args.messages[0].content.filter(p => p.type === 'text').map(p => p.text).join('\n');
    // A model that tries to drop EVERYTHING it was shown.
    const ids = [...seen.matchAll(/^c(\d+):/gm)].map(m => Number(m[1]));
    return { text: JSON.stringify({ drop: [...ids, 2, 3, 4, 5].map(c => ({ c, why: 'x' })) }), cost: 0.02, model: 'anthropic/claude-sonnet-5.5' };
  };
  const res = await SEARCH.prescreen(pairs, { sport: 'nfl', aiAllowed: true, deps: { aiCall, teams: TEAMS } });
  assert.ok(res.drop.has(0) && res.drop.has(1), 'Jalen Coker / Tyrel Dodson (Panthers) dropped');
  [2, 3, 4, 5].forEach(i => assert.ok(!res.drop.has(i), `Eagles clip ${i} kept: its caption names the team or the game`));
  assert.doesNotMatch(seen, /Eagles at Cowboys|PHI vs DAL/, 'tied candidates are never even sent');
  assert.match(seen, /Jalen Coker/);
  assert.ok(res.cost > 0);
  // Off paths.
  assert.equal((await SEARCH.prescreen(pairs, { aiAllowed: false, deps: { aiCall } })).skipped, 'ai-off');
  assert.equal((await SEARCH.prescreen(pairs, { aiAllowed: true, deps: { aiCall, gateway: { gatewayConfigured: () => false } } })).skipped, 'no-gateway');
  // Cap: at most 48 candidates and 24 thumbnails a reel.
  let parts = 0;
  const many = Array.from({ length: 70 }, (_, i) => ({ clip: untag(xclip(`z${i}`, 'NFL', `Random clip ${i}`, [])), sub: hurts }));
  await SEARCH.prescreen(many, { aiAllowed: true, deps: { aiCall: async args => { parts = args.messages[0].content.filter(p => p.type === 'image').length; seen = args.messages[0].content.filter(p => p.type === 'text').length; return { text: '{"drop":[]}', cost: 0.01 }; }, teams: TEAMS } });
  assert.ok(seen <= SEARCH.LIMITS.prescreenPairs + 1, `candidates sent: ${seen - 1}`);
  assert.ok(parts <= SEARCH.LIMITS.prescreenThumbs);
});

await test('routing: the new AI features have routes (reason for the search plan, fast for the pre-screen) and readable names', () => {
  assert.equal(gw.matchRoute('reels-clip-search').tier, 'fast', 'Sonnet: the Opus plan outlived the wait live (2026-12-01)');
  assert.equal(gw.matchRoute('reels-clip-prescreen').tier, 'fast');
  assert.ok(gw.matchRoute('reels-clip-search').timeoutMs > 0 && gw.matchRoute('reels-clip-prescreen').timeoutMs > 0);
  assert.equal(SEARCH.SEARCH_FEATURE, 'reels-clip-search');
  assert.equal(SEARCH.PRESCREEN_FEATURE, 'reels-clip-prescreen');
});

// ─── Review fixes (2026-12-01, independent review) ──────────────────────
const SHARED = [
  ['Panthers', 'FlaPanthers', 'nhl', 'Panthers', 'nfl', 'Carolina Panthers'],
  ['Kings', 'LAKings', 'nhl', 'SacramentoKings', 'nba', 'Sacramento Kings'],
  ['Rangers', 'NYRangers', 'nhl', 'Rangers', 'mlb', 'Texas Rangers'],
  ['Jets', 'NHLJets', 'nhl', 'nyjets', 'nfl', 'New York Jets'],
  ['Cardinals', 'Cardinals', 'mlb', 'AZCardinals', 'nfl', 'Arizona Cardinals'],
  ['Giants', 'SFGiants', 'mlb', 'Giants', 'nfl', 'New York Giants'],
];
await test('review 1: a shared nickname never crosses sports (Panthers, Kings, Rangers, Jets, Cardinals, Giants)', () => {
  const P = require('../netlify/functions/video-ads.js').clipPipeline;
  const d = deps({});
  SHARED.forEach(([nick, otherHandle, otherSport, ownHandle, sport, teamName]) => {
    assert.equal(SOURCES.classifyHandle(otherHandle, sport), 'other', `@${otherHandle} in ${sport}`);
    assert.equal(SOURCES.classifyHandle(ownHandle, sport), 'official', `@${ownHandle} in ${sport}`);
    assert.equal(SOURCES.otherSport(otherHandle, sport), true);
    assert.equal(TRUST.classify({ platform: 'x', handle: otherHandle }).trusted, true, 'still a trusted account (for its own sport)');
    const post = { ok: true, platform: 'x', handle: otherHandle, url: `https://x.com/${otherHandle}/status/1`, text: `${nick} win it in overtime! Highlights`, postedAt: new Date(Date.now() - 3600e3).toISOString(), durationMs: 20000, variants: [{ url: 'https://video.twimg.com/a.mp4', width: 1280, height: 720 }] };
    assert.equal(P.assessClip(post, { sport }).reason, 'otherSport', `${otherHandle} dropped from a ${sport} search`);
    const clip = { ...post, source: SOURCES.classifyHandle(otherHandle, sport), teams: [teamName] };
    const sub = { type: 'team', name: teamName, team: teamName, key: C.norm(teamName) };
    assert.equal(SRC.otherTeamOnly(clip, sub, [C.norm(teamName), C.norm(nick)], d, sport), true, `${otherHandle} is another team's clip for the ${teamName}`);
    assert.equal(SRC.otherTeamOnly(clip, sub, [C.norm(teamName), C.norm(nick)], d), true, 'the sport comes from the subject\'s team when the reel has none');
    assert.equal(SRC.teamMatch(clip, [C.norm(teamName), C.norm(nick)], d, sport), false);
    assert.equal(C.textGate({ ...clip, otherSport: true }, sub, 'clip'), false);
    assert.equal(C.textGate(clip, sub, 'clip'), false, 'not official in this sport: the caption gate refuses it');
    assert.equal(SEARCH.tiedToSubject(clip, sub, TEAMS, sport, SOURCES), false, `the pre-screen never ties @${otherHandle} on "${nick}"`);
    // The team's own account still counts.
    const own = { ...clip, handle: ownHandle, url: `https://x.com/${ownHandle}/status/2` };
    assert.equal(SRC.otherTeamOnly(own, sub, [C.norm(teamName), C.norm(nick)], d, sport), false);
  });
  const va = fs.readFileSync(new URL('../netlify/functions/video-ads.js', import.meta.url), 'utf8');
  assert.match(va, /if \(SOURCES\.otherSport\(clip\.handle, sport\)\) return \[\];/, 'clipTeams: no nickname tags from another sport\'s account');
  assert.match(va, /c\.via !== 'older' && !SOURCES\.otherSport\(c\.handle, sport\)/, 'saveToLibrary never stores it under the wrong sport');
  // General networks stay usable in every sport.
  ['espn', 'SportsCenter'].forEach(h => ['nfl', 'nba', 'golf', 'f1'].forEach(sp => assert.equal(SOURCES.otherSport(h, sp), false, `${h} ${sp}`)));
});

await test('review 2: the AI planner only keeps accounts from its menu (this sport); find-clips filters by sport too', async () => {
  const aiCall = async () => ({ text: JSON.stringify({ subjects: [{ id: 's1', queries: ['"Carolina Panthers" overtime win'], accounts: ['FlaPanthers', 'NHL', 'LAKings', 'Panthers', 'SportsCenter'] }] }), cost: 0.01 });
  const r = await SEARCH.planSearches([{ id: 's1', name: 'Carolina Panthers', type: 'team', team: 'Carolina Panthers', sport: 'nfl', wants: 'clip' }], { sport: 'nfl', deps: { aiCall, teams: TEAMS } });
  assert.deepEqual(r.plans.s1.accounts, ['Panthers', 'SportsCenter']);
  assert.ok(!SEARCH.accountMenu('nhl', ['Carolina Panthers']).includes('Panthers'), 'the menu never offers another sport\'s team account');
  const va = fs.readFileSync(new URL('../netlify/functions/video-ads.js', import.meta.url), 'utf8');
  assert.match(va, /SOURCES\.classifyHandle\(h, sport\) !== 'other'/, 'findClipsCore keeps only this sport\'s accounts');
});

await test('review 3: per-reel caps hold: live <= 6 (no refund on failure or timeout), Grok <= 8 (live rungs count)', async () => {
  const run = async (reply) => {
    let live = 0; let liveCalls = 0; let grokRuns = 0; let gN = 0;
    const claimLive = () => (live >= 6 ? false : (live += 1, true));
    const refundLive = () => { live = Math.max(0, live - 1); };
    const claimGrok = () => (gN < 8 ? (gN += 1, true) : false);
    const findClips = async (body, track) => { if (!track.freeOnly) liveCalls += 1; if (track.grok === true || (!track.freeOnly && track.grok !== false)) grokRuns += 1; return reply(); };
    const d = { findClips, clipTeams: TEAMS, sources: SOURCES, confirmed: { read: async () => [] } };
    const subs = ['Jalen Hurts', 'A.J. Brown', 'DeVonta Smith', 'Saquon Barkley', 'Jordan Davis', 'Jalen Carter', 'Zack Baun', 'Cooper DeJean', 'Lane Johnson'].map(n => ({ type: 'player', name: n, team: EAGLES, key: n.toLowerCase(), moment: 'win over the Cowboys' }));
    await Promise.all(subs.map(sub => SRC.clipsForSubject(sub, 'clip', { deps: d, sport: 'nfl', track: {}, exclude: new Set(), claimLive, refundLive, claimGrok, deadlineAt: Date.now() + 100000, now: Date.now, need: 2, plan: { queries: [`"${sub.name}" touchdown`, `"${sub.name}" highlights`], accounts: [] } })));
    return { liveCalls, grokRuns, gN };
  };
  const failing = await run(() => ({ ok: false, error: 'upstream 500' }));
  assert.ok(failing.liveCalls <= 6, `live searches run: ${failing.liveCalls}`);
  assert.ok(failing.grokRuns <= 8 && failing.gN <= 8, `Grok runs: ${failing.grokRuns}`);
  const timedOut = await run(() => null);
  assert.ok(timedOut.liveCalls <= 6, 'a timed-out search keeps its live slot');
  // A genuine cache / library answer gives the slot back (no search ran).
  const cached = await run(() => ({ ok: true, clips: [], cost: 0, cached: true }));
  assert.ok(cached.liveCalls > 6, 'cache answers do not use the live cap');
  const va = fs.readFileSync(new URL('../netlify/functions/video-ads.js', import.meta.url), 'utf8');
  assert.match(va, /if \(s\.id === 'grok' && grok === false\) return false;/, 'grok: false keeps Grok off a live rung');
});

await test('review 5: autoBroll never re-targets a rendering beat or a Swap pick; the AI clip slot is reserved before any await', () => {
  const page = fs.readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  const auto = page.slice(page.indexOf('function autoBroll('), page.indexOf('function autoBroll(') + 2200);
  assert.match(auto, /state\.aiClipJobs && state\.aiClipJobs\.has\(b\.id\)\) \|\| \(state\.swapped && state\.swapped\[b\.id\]\)/);
  const clip = page.slice(page.indexOf('async function aiClip('), page.indexOf('async function aiClip(') + 2600);
  const reserve = clip.indexOf('state.aiClipsUsed += 1;');
  assert.ok(reserve > 0 && reserve < clip.indexOf('await aiScene(beat)'), 'the slot is taken before the first await');
  assert.match(clip, /mode: 'ai-clip-start'[^\n]*used \}\)/, 'the start call sends the reserved count');
  assert.match(clip, /catch \(error\) \{ releaseClip\(\); unreserve\(\);/, 'a failed start gives the slot back');
  assert.match(page, /state\.swapped = \{ \.\.\.\(state\.swapped \|\| \{\}\), \[beatId\]: true \}/, 'Swap picks are remembered');
});

await test('review 6: b-roll prompts name each sport\'s venue; the crowd scene has no people', () => {
  const F = require('../reel-formats.js');
  const p = (scene, sport) => F.scenePrompt({ scene, sport }).prompt;
  assert.match(p('field', 'nba'), /basketball hardwood court/);
  assert.match(p('field', 'nhl'), /ice hockey rink/);
  assert.match(p('field', 'mls'), /soccer grass pitch/);
  assert.match(p('field', 'f1'), /Formula 1 race track/);
  assert.match(p('ball', 'golf'), /golf ball resting on the putting green/);
  assert.match(p('field', 'tennis'), /tennis court/);
  assert.match(p('stadium', 'wnba'), /basketball arena/);
  ['nfl', 'nba', 'nhl', 'mls', 'golf', 'tennis', 'f1', ''].forEach(sp => {
    const crowd = p('crowd', sp);
    assert.doesNotMatch(crowd, /silhouette|crowd of|fans|faces visible/i, sp);
    assert.match(crowd, /empty/);
    assert.match(crowd, /No people/);
  });
});

await test('review 7: team-only scripts keep a sport: other signals first, else the bigger ES sport', () => {
  assert.equal(SPORT.inferSport('The Panthers won in overtime last night').sport, 'nfl');
  assert.equal(SPORT.inferSport('The Panthers won in overtime last night').team.name, 'Carolina Panthers');
  assert.equal(SPORT.inferSport('The Jets lost again. Aaron Glenn under pressure.').sport, 'nfl');
  assert.equal(SPORT.inferSport('The Panthers won in overtime last night', { hint: 'nhl' }).team.name, 'Florida Panthers', 'the plan\'s sport decides');
  assert.equal(SPORT.inferSport('Rangers rally late; Igor Shesterkin makes 35 saves').sport, 'nhl', 'league words still win');
  assert.equal(SPORT.inferSport('The Kings lost again').sport, 'nba');
  assert.equal(SPORT.inferSport('Florida Panthers: Barkov scores twice').sport, 'nhl', 'a full name decides');
  assert.equal(SPORT.inferSport('Virat Kohli scored a century').sport, '', 'no clip sport stays honest');
});

await test('review 8: an abandoned run never overwrites the newer run\'s result or spend', async () => {
  RS._test.reset();
  let releaseA;
  const holdA = new Promise(r => { releaseA = r; });
  const d = deps({ bySubject: BY_SUBJECT });
  let n = 0;
  const mk = slow => async body => {
    if (body.mode === 'scene-media') { if (slow) await holdA; return SRC.sceneMedia(body, { deps: d, aiAllowed: true }); }
    if (body.mode === 'clip-judge') { const judgements = {}; body.clips.forEach(c => { judgements[c.url] = judgeFor(c.url); }); n += 1; return { ok: true, judgements, cost: slow ? 0.3 : 0.01 }; }
    return { ok: true };
  };
  const sample = async () => ({ frames: ['data:image/jpeg;base64,AAAA'], times: [3], samples: [{ t: 1, motion: 0.5 }, { t: 10, motion: 0.5 }] });
  const a = RS.mediaFor(PLAN, 'breakdown', { api: mk(true), loadVideo: async () => ({ duration: 20 }), sampleClip: sample, ai: true });
  const b = await RS.mediaFor(PLAN, 'breakdown', { api: mk(false), loadVideo: async () => ({ duration: 20 }), sampleClip: sample, ai: true });
  const spentB = RS.spent.judge;
  releaseA();
  await a;
  assert.equal(RS.last, b, 'the older run did not replace the newer result');
  assert.equal(RS.spent.judge, spentB, 'the older run did not add to the newer run\'s spend');
  const srv = fs.readFileSync(new URL('../netlify/functions/_reel-sourcing.js', import.meta.url), 'utf8');
  assert.match(srv, /if \(searchPlan\.skipped === 'timeout'\) \{ costs\.ai \+= \(searchMod && searchMod\.LIMITS\.estPlanUsd\)/, 'a plan call past the wait is still counted');
  assert.match(srv, /if \(!res\) \{ const est = searchMod\.LIMITS\.estPrescreenUsd/, 'so is a pre-screen call');
});

await test('review 9: the page uses the shared clip sport list (config.clipSports), its fallback matches the server', () => {
  const page = fs.readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /const CLIP_SPORTS = \['nfl', 'cfb', 'mlb'\];/);
  const fb = page.match(/const CLIP_SPORTS_FALLBACK = (\[[^\]]*\]);/);
  assert.ok(fb);
  assert.deepEqual(JSON.parse(fb[1].replace(/'/g, '"')), TEAMS.CLIP_SPORTS, 'the fallback list is in sync with _clip-teams.js');
  assert.match(page, /if \(!clipSports\(\)\.includes\(plan\.sport\)\) return plan\.sport \?/);
  assert.match(page, /clipSports\(\)\.includes\(own\)\) libTabs\.push/, 'the library panel shows the reel\'s own sport tab');
  const srv = fs.readFileSync(new URL('../netlify/functions/reel-maker.js', import.meta.url), 'utf8');
  assert.match(srv, /clipSports: require\('\.\/_clip-teams\.js'\)\.CLIP_SPORTS/);
});

await test('review 10: the first use of a short clip leaves room for a second, distinct part', () => {
  const sub = { type: 'player', name: 'Jalen Hurts', team: EAGLES, key: 'jalen hurts' };
  const run = (clipMs, beatMs, n, samples, seg0) => {
    const url = 'https://x.com/Eagles/status/9';
    const clip = { url, durationMs: clipMs, text: 'Jalen Hurts TD', source: 'official', variants: [{ url: 'x' }] };
    const j = C.validateJudgement({ kind: 'game-action', relevance: { [sub.key]: 9 }, action: [6, 7, 8] });
    if (seg0) j.segment = seg0;
    const scenes = Array.from({ length: n }, (_, i) => ({ beatId: `b${i}`, subject: sub, wants: 'clip', durMs: beatMs, clips: [clip] }));
    const picks = C.gatedPicks(scenes, { judgements: { [url]: j }, samples: samples ? { [url]: samples } : {} });
    return scenes.map(s => picks[s.beatId]).filter(p => p.kind === 'clip').map(p => [p.segment.inSec, p.segment.outSec]);
  };
  const sm = len => Array.from({ length: len + 1 }, (_, k) => ({ t: k, motion: 0.5 }));
  const ok = parts => parts.every((a, i) => parts.every((b, k) => i >= k || a[1] <= b[0] + 0.01 || b[1] <= a[0] + 0.01));
  const seven = run(7000, 3000, 3, sm(7));
  assert.equal(seven.length, 2, `7 s clip, 3 s beats: two parts (${JSON.stringify(seven)})`);
  assert.ok(ok(seven));
  const judged = run(7000, 3000, 3, null, { start: 1, end: 4 });
  assert.deepEqual(judged, [[1, 4], [4, 7]], 'the judge\'s 1-4 s, then 4-7 s');
  const noSamples = run(12000, 3000, 3, null);
  assert.equal(noSamples.length, 3, 'without samples the first use is one beat long, not the whole clip');
  assert.ok(ok(noSamples));
  assert.equal(run(5000, 3000, 2, sm(5)).length, 1, 'too short for two parts: used once');
});

console.log(`\n${passed} Reels clips (pool, reuse, sports, b-roll, AI search) tests passed.`);
