#!/usr/bin/env node
// Reels v4 director eval (AI-REELS lane, 2026-11-29): 10 varied scripts
// across sports, styles and lengths. For every script:
//   structure   plan v4, chapter count in range, one *marked* word per
//               headline, unique beat ids, a two-option close
//   verbatim    the voiceover is the script, word for word
//   motion      every beat has media or a module; >= 1 clip / presser
//   no static   no beat is left with nothing that moves
//   module fit  every number on a module is in the script and in that beat's
//               (or its chapter's) own words; how many modules are the style's
//               favoured ones
//
// Default: MOCKED (no network). The mock "model" answers each script with a
// plan built from the script, with one realistic fault per case (a beat off
// the script, an invented number, a fake quote, too many chapters, no clip,
// a module without its data, a wrong name, junk instead of JSON...). The eval
// proves the pipeline: the validator finds the fault, the repair turn gets
// the findings, and whatever comes back the final plan holds every invariant.
//
// LIVE: EVAL_LIVE=1 with AI_GATEWAY_API_KEY already in the environment (this
// script never reads .env) runs the real director (Opus 5.5) on EVAL_LIVE_N
// scripts (default 2) and prints the same metrics, cost and time.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const LIVE = process.env.EVAL_LIVE === '1' && Boolean(process.env.AI_GATEWAY_API_KEY);
if (!LIVE) process.env.AI_GATEWAY_API_KEY = 'gw-test';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const gateway = require('../netlify/functions/_ai-gateway.js');
const D = require('../netlify/functions/_reel-director4.js');
const F = require('../reel-formats.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✅ ${name}`); } catch (error) { console.error(`❌ ${name}\n   ${error.stack}`); process.exitCode = 1; }
}

// ─── The 10 scripts (eval fixtures; written for the voice) ───────────────
const SCRIPTS = [
  { id: 'nfl-lions-4th', sport: 'NFL', esStyle: 'breakdown', length: 'full', fault: 'bad-start',
    script: 'The Detroit Lions went for it on fourth down six times on Sunday and converted all six. Nobody else in the league has done that this season. Chapter one: the first quarter. On fourth and two from their own 34, Jared Goff hit Amon-Ra St. Brown for nine yards. The crowd went silent, then loud. Chapter two: the second half. Dan Campbell kept his offense on the field three more times, and each time the run game got it. David Montgomery carried it on all three for 14 yards. Chapter three: the payoff. Detroit held the ball for 38 minutes and won by 10 points. Their win probability went from 41 percent to 88 percent. Lions fans, your call: is this bold, or is it reckless?' },
  { id: 'mlb-ohtani-outlier', sport: 'MLB', esStyle: 'outlier', length: 'full', fault: 'unsourced',
    script: 'Shohei Ohtani hit 54 home runs and stole 59 bases in the same season. Only 1 of the 30 teams had a single player reach even 40 and 40. Plot every season since 1900 by homers and steals and one dot sits all alone in the corner. That dot is Ohtani. His slugging percentage was .646, the best in the National League. He scored 134 runs and drove in 130 more. The Dodgers went 98 and 64 and won the World Series. Dodgers fans, your call: the best season ever, or just the best this year?' },
  { id: 'nba-coach-hotseat', sport: 'NBA', esStyle: 'hotseat', length: 'full', fault: 'quote',
    script: 'The Philadelphia 76ers are 3 and 12, and Nick Nurse is out of answers. Press conference: after the latest loss he said "We are not playing hard enough, and that is on me." Joel Embiid has played 4 games. Tyrese Maxey is carrying the scoring at 28 points a night. The defense gives up 121 points per game, 27th in the league. Daryl Morey built this roster for a title run. Now the front office has to decide if the coach is the problem. Sixers fans, your call: fire Nurse now, or give him until Embiid is back?' },
  { id: 'cfb-heisman-casefile', sport: 'CFB', esStyle: 'casefile', length: 'full', fault: 'none-no-module',
    script: 'Who wins the Heisman? Three names are left, and the case is closer than you think. Number three: Cam Ward. He leads the country with 39 touchdown passes for Miami. Number two: Travis Hunter. He plays both ways for Colorado, with 92 catches and 4 interceptions. Number one: Ashton Jeanty. He has 2,288 rushing yards for Boise State, the most since Barry Sanders. Voters love a story, and all three have one. The checklist: production, team success, and the moment. Jeanty checks all three. College football fans, your call: Jeanty, or Hunter?' },
  { id: 'golf-scheffler-outlier', sport: 'Golf', esStyle: 'outlier', length: 'short', fault: 'too-many-chapters',
    script: 'Scottie Scheffler won the Masters by 4 strokes, his third major title. He shot 11 under par on Sunday at Augusta. Only 4 players since 1980 have won 3 majors before turning 30. Golf fans, your call: is he already the best of his generation?' },
  { id: 'soccer-manager-hotseat', sport: 'Soccer', esStyle: 'hotseat', length: 'full', fault: 'no-clip',
    script: 'Manchester United have lost 5 of their last 7 league games, and Ruben Amorim is feeling it. He said "I know the fans are angry, and they have every right to be." United have scored just 9 goals in 12 games. They sit 14th in the table, 11 points from the top four. The board backed him in the summer with 200 million spent. Rumour: the owners want results by January. United fans, your call: back the project, or change the manager?' },
  { id: 'tennis-alcaraz-breakdown', sport: 'Tennis', esStyle: 'breakdown', length: 'full', fault: 'bad-module',
    script: 'Carlos Alcaraz had 2 match points in the semifinal and still lost. Start with the first set. He won it in a tiebreak, 7-6, and looked untouchable. Then the second set. His first-serve percentage dropped from 71 percent to 52 percent. The third set came down to another tiebreak. At 6-5 he netted a forehand on his first match point. On the second, his opponent hit an ace. After the match he said "I played the worst tennis of my season today and I still had match points." Tennis fans, your call: nerves, or just a bad day?' },
  { id: 'f1-verstappen-short', sport: 'F1', esStyle: 'breakdown', length: 'short', fault: 'wrong-name',
    script: 'Max Verstappen started the weekend 17th in practice and took pole in Brazil. McLaren had been fastest in every session. He beat Lando Norris by 0.084 seconds. F1 fans, your call: car, or driver?' },
  { id: 'nhl-mcdavid-casefile', sport: 'NHL', esStyle: 'casefile', length: 'short', fault: 'junk',
    script: 'Is Connor McDavid still the best player in hockey? Number two: Nathan MacKinnon, with 116 points last season. Number one: McDavid, with 132 points and a run to the Stanley Cup Final. The checklist: points, playoffs, and pressure. Hockey fans, your call: McDavid, or MacKinnon?' },
  { id: 'wnba-clark-outlier', sport: 'WNBA', esStyle: 'outlier', length: 'short', fault: 'none',
    script: 'Caitlin Clark set the WNBA rookie record with 337 assists. No rookie had ever passed 225. She also scored 769 points, 19.2 a game. Only 1 of 144 players in the league led her team in both. Fever fans, your call: rookie of the year, or MVP?' },
];
const TOPIC = 'Eval topic notes.';

// ─── The mock model ──────────────────────────────────────────────────────
// A plan the way a good model would answer: the script's own chapters (the
// code layout, translated into the model's schema) with the style's favoured
// module where the script has the data, then one fault per case.
function goodReplyFor(c) {
  const plan = D.scriptToV4(c.script, { esStyle: c.esStyle, length: c.length });
  const segs = D.segmentScript(D.splitCredits(c.script).spoken);
  const reply = D.planAsReply(plan, segs);
  // The style's favoured data where the words give it: "1 of 30" -> a dot grid.
  const share = c.script.match(/\b(\d+) of (?:the )?(\d+)\b/);
  if (c.esStyle === 'outlier' && share) {
    const beat = reply.chapters.flatMap(ch => ch.beats).find(b => segs[b.start] && segs[b.start].includes(share[0])) || reply.chapters[1].beats[0];
    beat.module = { type: 'dotGrid', total: Number(share[2]), groups: [{ n: Number(share[1]), tone: 'blue', label: 'DID IT' }] };
    beat.media = { kind: 'none' };
  }
  reply.chapters.forEach((ch, i) => { if (i > 0 && !ch.label) ch.label = `PART ${i}`; });
  return reply;
}
function faulty(reply, fault) {
  const r = structuredClone(reply);
  const beats = r.chapters.flatMap(ch => ch.beats);
  const b = beats[Math.min(1, beats.length - 1)];
  switch (fault) {
    case 'bad-start': r.chapters[1].beats.push({ start: 999, media: { kind: 'clip' } }); r.chapters[2].beats[0].start = 0; break;
    case 'unsourced': b.module = { type: 'statTiles', tiles: [{ value: '61', label: 'HOME RUNS' }] }; break;
    case 'quote': b.module = { type: 'quote', text: 'We will win the title this year', who: 'NICK NURSE' }; break;
    case 'none-no-module': b.media = { kind: 'none' }; delete b.module; break;
    case 'too-many-chapters': { const all = beats.map(x => ({ label: 'MORE', headline: 'ONE *MORE*', beats: [x] })); r.chapters = all.length >= 3 ? all : r.chapters; break; }
    case 'no-clip': beats.forEach(x => { x.media = { ...(x.media || {}), kind: 'photo' }; }); break;
    case 'bad-module': b.module = { type: 'bars', rows: [{ label: 'ONLY ONE', value: 71 }] }; beats[0].module = { type: 'sparkline', data: [1, 2] }; break;
    case 'wrong-name': b.media = { kind: 'clip', subject: { type: 'player', name: 'Lewis Hamilton', team: 'Ferrari' } }; break;
    case 'junk': return 'Sure! Here is the plan you asked for: chapters one to three with clips.';
    default: break;
  }
  return r;
}
const real = { aiText: gateway.aiText, gatewayConfigured: gateway.gatewayConfigured };
function mockModel(queue) {
  const calls = [];
  gateway.gatewayConfigured = () => true;
  gateway.aiText = async opts => {
    calls.push(opts);
    const next = queue.shift();
    if (next === undefined) throw new Error('no more mock replies');
    return { text: typeof next === 'string' ? next : JSON.stringify(next), model: 'anthropic/claude-opus-5.5', cost: 0.15 };
  };
  return calls;
}
const restore = () => Object.assign(gateway, real);

// ─── Metrics ─────────────────────────────────────────────────────────────
function metrics(plan, c) {
  const L = D.LENGTHS[c.length];
  const beats = plan.chapters.flatMap(ch => ch.beats);
  const set = D.sourceNumbers(c.script);
  const fails = [];
  if (plan.v !== 4 || !D.V4_IDS.includes(plan.esStyle)) fails.push('not a v4 plan');
  if (plan.chapters.length < 2 || plan.chapters.length > L.chapters[1] + 1) fails.push(`${plan.chapters.length} chapters`);
  plan.chapters.forEach(ch => { if ((String(ch.headline).match(/\*[^*]+\*/g) || []).length !== 1) fails.push(`headline "${ch.headline}" needs one marked word`); });
  if (new Set(beats.map(b => b.id)).size !== beats.length) fails.push('duplicate beat ids');
  if (!plan.close || !Array.isArray(plan.close.options) || plan.close.options.length !== 2) fails.push('close needs two options');
  const verbatim = D.voMatchesScript(plan) && plan.script.text === D.normScript(D.splitCredits(c.script).spoken);
  if (!verbatim) fails.push('vo is not the script');
  const moving = b => (b.media && b.media.kind && b.media.kind !== 'none') || Boolean(b.module);
  const stat = beats.filter(b => !moving(b));
  if (stat.length) fails.push(`${stat.length} static beat(s)`);
  const clip = beats.some(b => b.media && ['clip', 'presser'].includes(b.media.kind));
  if (!clip) fails.push('no clip or presser asked');
  // Module fit: numbers sourced, and said in the beat's own (or chapter's) words.
  let fit = 0;
  let mods = 0;
  let favoured = 0;
  plan.chapters.forEach(ch => ch.beats.forEach(b => {
    if (!b.module) return;
    mods += 1;
    if (D.V4_STYLES[plan.esStyle].prefer.includes(b.module.type)) favoured += 1;
    const claims = D.moduleClaims(b.module);
    const nums = claims.flatMap(x => F.numbersIn(String(x)));
    const local = D.sourceNumbers(ch.beats.map(x => x.vo).join(' '));
    const sourced = nums.every(n => set.has(n));
    if (!sourced) fails.push(`${b.id} ${b.module.type} has an unsourced number`);
    if (sourced && nums.every(n => local.has(n))) fit += 1;
  }));
  return { ok: !fails.length, fails, chapters: plan.chapters.length, beats: beats.length, modules: mods, moduleFit: mods ? fit / mods : 1, favoured: mods ? favoured / mods : 0, clip, verbatim, staticBeats: stat.length };
}

// ─── Mocked eval ─────────────────────────────────────────────────────────
const rows = [];
await test('the director prompt carries the full Reels Studio context (styles, every module, frame model, motion, brand, sourcing, references, self-check)', () => {
  const sys = D.v4System();
  for (const id of D.V4_IDS) assert.ok(sys.includes(`- ${id}:`), `style ${id}`);
  for (const type of D.MODULE_TYPES) assert.ok(sys.includes(`- ${type}:`), `module ${type}`);
  for (const part of ['FRAME MODEL', 'MOTION RULE', 'BRAND', 'ES VOICE', 'FACTS', 'SOURCING', 'player + moment -> player + game -> team + game -> team', 'REFERENCE REELS', 'REFERENCE SHAPES', 'BEFORE YOU ANSWER, CHECK', 'THE SCRIPT IS THE EDITOR\'S']) assert.ok(sys.includes(part), part);
  const req = D.directorRequestV4({ segs: D.segmentScript(SCRIPTS[0].script), read: D.readV4({ script: SCRIPTS[0].script }), styleId: 'breakdown', length: 'full', lessons: [{ lesson: 'Open on the clip of the play the hook names.' }] });
  assert.match(req, /HOUSE LESSONS[\s\S]*Open on the clip/);
  assert.match(req, /s0 \(\d+w\): The Detroit Lions/);
  assert.match(req, /SPORT: NFL \(clip search available: VIDEO FIRST/);
  console.log(`   system prompt ~${Math.round(sys.length / 4)} tokens (cached), request ~${Math.round(req.length / 4)} tokens`);
});

for (const c of SCRIPTS) {
  await test(`${c.id} (${c.sport}, ${c.esStyle}, ${c.length}; fault: ${c.fault}): invariants hold${c.fault === 'none' ? ', one call' : ', the fault reaches the repair turn'}`, async () => {
    const good = goodReplyFor(c);
    const first = faulty(good, c.fault);
    const calls = mockModel(c.fault === 'none' ? [first] : [first, good]);
    const out = await D.runDirectorV4({ script: c.script, topic: TOPIC, esStyle: c.esStyle, length: c.length, track: { email: 'eval@x.com', token: 't' } });
    restore();
    const m = metrics(out.plan, c);
    rows.push({ id: c.id, fault: c.fault, calls: calls.length, source: out.source, chapters: m.chapters, beats: m.beats, modules: m.modules, fit: `${Math.round(m.moduleFit * 100)}%`, favoured: `${Math.round(m.favoured * 100)}%`, ok: m.ok ? 'yes' : m.fails.join('; ') });
    assert.ok(m.ok, m.fails.join('; '));
    assert.equal(calls[0].tier, D.REEL_MODEL_TIER);
    if (c.fault === 'none') { assert.equal(calls.length, 1); assert.equal(out.source, 'director'); return; }
    assert.equal(calls.length, 2, 'one repair turn');
    assert.equal(calls[1].messages[1].role, 'assistant');
    const note = calls[1].messages[2].content;
    const expect = { 'bad-start': /start/, unsourced: /61[\s\S]*not in the script/, quote: /quote is not word for word/, 'none-no-module': /media "none" needs a module/, 'too-many-chapters': /chapters after the hook/, 'no-clip': /clip or presser/, 'bad-module': /missing required fields|not a module type/, 'wrong-name': /Lewis Hamilton[\s\S]*not named/, junk: /not valid JSON/ }[c.fault];
    assert.match(note, expect, `the repair note names the ${c.fault} fault`);
    assert.equal(out.source, 'director-repaired');
  });
}

await test('a repair that fails too: the code still repairs the plan (invariants hold), and junk twice falls back to the $0 code layout', async () => {
  const c = SCRIPTS[1];
  const bad = faulty(goodReplyFor(c), 'unsourced');
  let calls = mockModel([bad, bad]);
  let out = await D.runDirectorV4({ script: c.script, esStyle: c.esStyle, length: c.length });
  restore();
  assert.equal(calls.length, 2);
  assert.ok(metrics(out.plan, c).ok, metrics(out.plan, c).fails.join('; '));
  assert.ok(!JSON.stringify(out.plan).includes('"61"'), 'the invented number never reaches the screen');
  calls = mockModel(['junk', 'still junk']);
  out = await D.runDirectorV4({ script: c.script, esStyle: c.esStyle, length: c.length });
  restore();
  assert.equal(out.source, 'code');
  assert.equal(out.reason, 'weak');
  assert.ok(metrics(out.plan, c).ok);
});

await test('the code layout ($0: AI off, free mode, fallback) holds the same invariants on all 10 scripts', () => {
  SCRIPTS.forEach(c => {
    const plan = D.scriptToV4(c.script, { esStyle: c.esStyle, length: c.length });
    const m = metrics(plan, c);
    assert.ok(m.ok, `${c.id}: ${m.fails.join('; ')}`);
  });
});

await test('no repair turn when the request is out of time or economy', async () => {
  const c = SCRIPTS[0];
  const bad = faulty(goodReplyFor(c), 'unsourced');
  let calls = mockModel([bad]);
  await D.runDirectorV4({ script: c.script, esStyle: c.esStyle, length: c.length, startedAt: Date.now() - 200000 });
  restore();
  assert.equal(calls.length, 1, 'no time left for a second Opus call');
  calls = mockModel([bad]);
  await D.runDirectorV4({ script: c.script, esStyle: c.esStyle, length: c.length, tier: 'economy' });
  restore();
  assert.equal(calls.length, 1);
});

console.table(rows);

// ─── AUTO TREATMENT (2026-11-30 owner: no styles, no Full / Short) ───────
// The director decides the treatment from the script. 15 scripts across
// sports and structures; each says which signals it carries, and the eval
// checks the treatment fits them (code picker AND the mocked director), the
// modules mix sensibly, the vo is verbatim, nothing is static, the scatter's
// subject is the outlier (a corner, off the trend), old-style requests and
// old saved reels still work, and "Try a different treatment" differs.
const R = require('../reel-render.js');
const E4 = require('../reel-es4.js');
const API = require('../netlify/functions/reel-maker.js')._test;
const AUTO = [
  ...SCRIPTS.map(c => ({ id: c.id, script: c.script })),
  { id: 'nfl-mccarthy-years', script: 'Mike McCarthy is on the hot seat in Dallas. The Cowboys went 12 and 5 in 2021, 12 and 5 in 2022, and 12 and 5 in 2023. Every one of those seasons ended early in the playoffs. After the latest loss he said "We have to coach better, and that starts with me." Jerry Jones has not said a word since. Cowboys fans, your call: fire McCarthy now, or let him finish the year?' },
  { id: 'nfl-chiefs-history', script: 'The Kansas City Chiefs throw the shortest passes in football. Patrick Mahomes averages 5.1 air yards per attempt. The last time a contender threw this short was November 1960. Andy Reid says the quick game keeps his quarterback upright. Chiefs fans, your call: smart, or too safe?' },
  { id: 'nfl-bills-score', script: 'The Buffalo Bills beat the Kansas City Chiefs 31-28 in the snow on Sunday night. Josh Allen threw for 2 touchdowns and ran for another. Buffalo trailed by 11 points at halftime and outscored Kansas City 21-7 after the break. The defense held the Chiefs to 3 points in the fourth quarter. Bills fans, your call: statement win, or just one game?' },
  { id: 'nfl-ravens-rank', script: 'The Baltimore Ravens have a pass defense problem. They give up 278 passing yards a game, 31st in the league. Opponents complete 70 percent of their passes. The secondary was supposed to be the strength of this team. Ravens fans, your call: fix it with a trade, or trust the coaches?' },
  { id: 'nba-plain-opinion', script: 'Victor Wembanyama is already changing how teams play the Spurs. Guards stop driving when he is near the rim. Coaches build whole game plans around keeping him out of the paint. He does things nobody else his size has ever done. Spurs fans, your call: future MVP, or future champion first?' },
];
function autoMetrics(plan, c) {
  const fails = [];
  const text = D.normScript(D.splitCredits(c.script).spoken);
  const s = D.treatmentSignals(text);
  const t = plan.treatment;
  const beats = plan.chapters.flatMap(ch => ch.beats);
  if (!t) return { ok: false, fails: ['no treatment'] };
  // The treatment's shape (the UI contract).
  if (!t.summary || t.summary.length > 180) fails.push('summary');
  if (!Array.isArray(t.why) || t.why.length < 1 || t.why.length > 2) fails.push('why');
  if (!D.SKINS.includes(t.skin) || t.skin !== plan.skin) fails.push('skin');
  if (!D.V4_IDS.includes(t.recipe) || t.recipe !== plan.esStyle) fails.push('recipe / esStyle');
  if (!D.MARKER_KINDS.includes(t.marker) || !D.PACES.includes(t.pace)) fails.push('marker / pace');
  const used = [...new Set(beats.filter(b => b.module).map(b => b.module.type))];
  if (JSON.stringify(used) !== JSON.stringify(t.modules)) fails.push(`modules ${t.modules} vs used ${used}`);
  if (Math.abs(t.lengthSec - Math.round((s.words / D.WPM) * 60)) > 1) fails.push('lengthSec');
  if (plan.length !== 'auto') fails.push('length is not auto');
  // Length follows the words: chapter count from the script's own length.
  const L = D.autoLength(text);
  if (plan.chapters.length > L.chapters[1] + 1) fails.push(`${plan.chapters.length} chapters for ${L.sec} s`);
  // Verbatim, motion, no static beat.
  if (!(D.voMatchesScript(plan) && plan.script.text === text)) fails.push('vo is not the script');
  if (beats.some(b => !((b.media && b.media.kind !== 'none') || b.module))) fails.push('static beat');
  if (!beats.some(b => b.media && ['clip', 'presser'].includes(b.media.kind))) fails.push('no clip');
  // Numbers sourced.
  const set = D.sourceNumbers(text);
  beats.forEach(b => { if (b.module && D.moduleClaims(b.module).flatMap(x => F.numbersIn(String(x))).some(n => !set.has(n))) fails.push(`${b.id} unsourced`); });
  // The treatment fits the signals.
  const has = (...types) => types.some(x => used.includes(x));
  if (s.quote && s.person && !beats.some(b => b.media && b.media.kind === 'presser')) fails.push('quotes but no press window');
  if (s.outlier && !has('dotGrid', 'scatter')) fails.push('outlier but no dot grid / scatter');
  if (s.share && !has('dotGrid', 'scatter')) fails.push('share but no dot grid');
  if (s.years.length >= 3 && !has('timeline')) fails.push('seasons but no timeline');
  if (s.endsQuestion && !(plan.close && plan.close.kind === 'yourCall' && plan.close.options.length === 2)) fails.push('question but no fan vote');
  if (s.pressure && t.recipe !== 'hotseat') fails.push(`pressure but recipe ${t.recipe}`);
  if (s.cues >= 2 && s.argument && t.marker !== 'countdown' && t.recipe === 'casefile') fails.push('reasons but no countdown');
  // Mixed sensibly: one module per beat by construction; a chapter holds at
  // most 3 module types (it morphs, it does not jump around).
  plan.chapters.forEach(ch => { const k = new Set(ch.beats.filter(b => b.module).map(b => b.module.type)); if (k.size > 3) fails.push(`${ch.id} jumps between ${k.size} modules`); });
  // The scatter's subject is the outlier: a corner, never bottom-left (the field's band).
  beats.forEach(b => {
    if (!b.module || b.module.type !== 'scatter') return;
    const { x, y } = b.module.highlight;
    const corner = (x >= 0.8 || x <= 0.2) && (y >= 0.8 || y <= 0.2);
    if (!corner || (x <= 0.2 && y <= 0.2)) fails.push(`scatter subject at ${x},${y}`);
    if (!Array.isArray(b.module.points) && !b.module.illustrative) fails.push('a made-up field is not marked illustrative');
  });
  return { ok: !fails.length, fails, recipe: t.recipe, skin: t.skin, modules: used, sig: s };
}
// Recipes a reader would expect (any of).
const EXPECT = {
  'nfl-lions-4th': ['breakdown'], 'mlb-ohtani-outlier': ['outlier'], 'nba-coach-hotseat': ['hotseat'], 'cfb-heisman-casefile': ['casefile'],
  'golf-scheffler-outlier': ['outlier'], 'soccer-manager-hotseat': ['hotseat'], 'tennis-alcaraz-breakdown': ['breakdown'], 'f1-verstappen-short': ['breakdown'],
  'nhl-mcdavid-casefile': ['casefile'], 'wnba-clark-outlier': ['outlier'], 'nfl-mccarthy-years': ['hotseat'], 'nfl-chiefs-history': ['breakdown', 'casefile', 'outlier'],
  'nfl-bills-score': ['breakdown'], 'nfl-ravens-rank': ['breakdown', 'casefile'], 'nba-plain-opinion': ['outlier', 'breakdown'],
};
const autoRows = [];

await test(`code treatment ($0): ${AUTO.length} scripts, the treatment fits each script's signals and every invariant holds`, () => {
  assert.ok(AUTO.length >= 12);
  AUTO.forEach(c => {
    const plan = D.scriptToV4(c.script, { auto: true });
    const m = autoMetrics(plan, c);
    autoRows.push({ id: c.id, path: 'code', recipe: m.recipe, skin: m.skin, modules: (m.modules || []).join(' '), ok: m.ok ? 'yes' : m.fails.join('; ') });
    assert.ok(m.ok, `${c.id}: ${m.fails.join('; ')}`);
    assert.ok(EXPECT[c.id].includes(plan.treatment.recipe), `${c.id}: recipe ${plan.treatment.recipe}, expected ${EXPECT[c.id]}`);
  });
});

await test('the code mixes modules across the old styles when the words ask (no style boxes)', () => {
  const recipeOf = type => D.V4_IDS.filter(id => D.V4_STYLES[id].prefer.includes(type));
  let mixed = 0;
  AUTO.forEach(c => {
    const plan = D.scriptToV4(c.script, { auto: true });
    const own = D.V4_STYLES[plan.esStyle].prefer;
    const foreign = plan.treatment.modules.filter(t => !own.includes(t) && recipeOf(t).length);
    const pressers = plan.chapters.flatMap(ch => ch.beats).some(b => b.media && b.media.kind === 'presser');
    if (foreign.length || (pressers && plan.esStyle !== 'hotseat')) mixed += 1;
  });
  assert.ok(mixed >= 4, `only ${mixed} reels blend elements from more than one recipe`);
  // Specific blends: a game breakdown with the one-of-a-kind stat as a scatter;
  // a tennis breakdown with the player's quote in a press window.
  const lions = D.scriptToV4(AUTO.find(c => c.id === 'nfl-lions-4th').script, { auto: true });
  assert.equal(lions.esStyle, 'breakdown');
  assert.ok(lions.treatment.modules.includes('scatter') && lions.treatment.modules.includes('compare'));
  const tennis = D.scriptToV4(AUTO.find(c => c.id === 'tennis-alcaraz-breakdown').script, { auto: true });
  assert.ok(tennis.chapters.flatMap(ch => ch.beats).some(b => b.media.kind === 'presser' && b.module && b.module.type === 'quote'));
  const mcc = D.scriptToV4(AUTO.find(c => c.id === 'nfl-mccarthy-years').script, { auto: true });
  assert.ok(mcc.treatment.modules.includes('timeline') && mcc.treatment.elements.includes('pressWindow') && mcc.treatment.marker === 'progress');
  const chiefs = D.scriptToV4(AUTO.find(c => c.id === 'nfl-chiefs-history').script, { auto: true });
  assert.ok(chiefs.treatment.modules.includes('calendar'), 'November 1960 -> a calendar page');
  const bills = D.scriptToV4(AUTO.find(c => c.id === 'nfl-bills-score').script, { auto: true });
  const sb = bills.chapters.flatMap(ch => ch.beats).find(b => b.module && b.module.type === 'scoreboard');
  assert.ok(sb && sb.module.rows[0].team === 'BILLS' && sb.module.rows[0].value === '31' && sb.module.rows[1].value === '28', 'a final score -> a scoreboard, the right way round');
  const ravens = D.scriptToV4(AUTO.find(c => c.id === 'nfl-ravens-rank').script, { auto: true });
  assert.ok(ravens.chapters.flatMap(ch => ch.beats).some(b => b.module && ((b.module.type === 'reveal' && b.module.to === '31ST') || (b.module.type === 'statTiles'))), '31st in the league');
  const heis = D.scriptToV4(AUTO.find(c => c.id === 'cfb-heisman-casefile').script, { auto: true });
  assert.equal(heis.skin, 'scrapbook');
  assert.equal(heis.chapters[1].marker.kind, 'countdown');
});

await test('outlier: the scatter\'s subject sits alone in a corner, off the field\'s trend; the field is marked illustrative; real figures from the script label it', () => {
  const plan = D.scriptToV4(AUTO.find(c => c.id === 'mlb-ohtani-outlier').script, { auto: true });
  const sc = plan.chapters.flatMap(ch => ch.beats).find(b => b.module && b.module.type === 'scatter');
  assert.ok(sc, 'the script describes the plot ("one dot sits all alone in the corner") -> a scatter on those words');
  assert.match(sc.vo, /all alone in the corner/);
  assert.deepEqual([sc.module.highlight.x, sc.module.highlight.y], [0.9, 0.88]);
  assert.equal(sc.module.highlight.label, 'OHTANI');
  assert.equal(sc.module.highlight.value, '54 · 59', 'the real figures from the script');
  assert.deepEqual(sc.module.axes, { x: 'HOME RUNS', y: 'BASES' });
  assert.equal(sc.module.illustrative, true);
  // A model that puts the subject ON the trend is corrected (count field and real points).
  assert.deepEqual(D.shapeModule({ type: 'scatter', points: 300, highlight: { label: 'Rams', x: 0.5, y: 0.5 } }).highlight, { label: 'RAMS', x: 0.9, y: 0.88 });
  const line = Array.from({ length: 20 }, (_, i) => [i / 19, i / 19]);
  const fixed = D.shapeModule({ type: 'scatter', points: line, highlight: { label: 'Rams', x: 0.9, y: 0.9 } }).highlight;
  assert.ok(Math.abs(fixed.y - fixed.x) > 0.5, 'off the real points\' fit line');
  assert.deepEqual(D.shapeModule({ type: 'scatter', points: 300, highlight: { label: 'Rams', x: 0.9, y: 0.12 } }).highlight, { label: 'RAMS', x: 0.9, y: 0.12 }, 'a corner the model chose is kept');
  // The engine draws the field away from the subject and says it is illustrative.
  const tl = R.buildTimeline(plan, { style: 'es', corpus: plan.script.text });
  const hl = tl.els.find(e => e.id === 'mod.sc.hl');
  const dots = tl.els.filter(e => /^mod\.sc\.p\d+$/.test(e.id));
  assert.ok(hl && dots.length > 50);
  const near = dots.filter(d => Math.hypot(d.base.x - hl.base.x, d.base.y - hl.base.y) < 150).length;
  assert.equal(near, 0, 'a clear gap around the subject');
  assert.ok(tl.els.some(e => e.id === 'mod.sc.note'), 'ILLUSTRATIVE is drawn under the field');
  assert.ok(tl.els.find(e => e.id === 'mod.sc.hll').base.text === 'OHTANI · 54 · 59');
});

await test('engine: every auto reel builds in its own skin and in the other one (any mix of modules in one reel)', () => {
  AUTO.forEach(c => {
    const plan = D.scriptToV4(c.script, { auto: true });
    for (const skin of ['clean', 'scrapbook']) {
      const tl = R.buildTimeline({ ...plan, skin }, { style: 'es', corpus: plan.script.text });
      assert.equal(tl.v, 4, c.id);
      assert.equal(tl.skin, skin, `${c.id}: the reel's skin`);
      assert.deepEqual(tl.beats.map(x => x.id).filter(id => id !== 'close'), plan.chapters.flatMap(ch => ch.beats).map(x => x.id), `${c.id}: every beat drawn`);
      assert.ok(tl.durationMs > 5000);
      plan.treatment.modules.forEach(type => assert.ok(tl.els.some(e => String(e.id).startsWith('mod.')), `${c.id}: ${type} drawn`));
    }
    const n = E4.normalize(plan);
    assert.deepEqual(n.treatment.modules, plan.treatment.modules, 'the engine carries the treatment');
    assert.equal(n.skin, plan.skin);
  });
  // A hand-made reel mixing modules from all four old styles, both skins.
  const mix = { v: 4, esStyle: 'breakdown', skin: 'scrapbook', chapters: [
    { id: 'c1', headline: 'ONE *MIX*', beats: [{ id: 'b1', vo: 'Hook words here.', media: { kind: 'presser', subject: { type: 'player', name: 'A B' } }, module: { type: 'quote', text: 'Said this', who: 'A B' } }] },
    { id: 'c2', marker: { kind: 'countdown', n: 2, of: 2 }, headline: 'THE *FIELD*', beats: [
      { id: 'b2', vo: 'The field.', media: { kind: 'none' }, module: { type: 'scatter', points: 120, highlight: { label: 'X', x: 0.9, y: 0.88 }, illustrative: true } },
      { id: 'b3', vo: 'The years.', media: { kind: 'clip' }, module: { type: 'timeline', slots: [{ label: '2021', filled: true }, { label: '2022', filled: false }] } }] },
    { id: 'c3', marker: { kind: 'progress', i: 2, of: 2 }, headline: 'THE *CASE*', beats: [
      { id: 'b4', vo: 'The score.', media: { kind: 'clip' }, module: { type: 'scoreboard', rows: [{ team: 'A', value: '3' }, { team: 'B', value: '1' }] } },
      { id: 'b5', vo: 'The list.', media: { kind: 'photo' }, module: { type: 'checklist', rows: [{ text: 'ONE', checked: true }, { text: 'TWO', checked: false }] } }] }],
    close: { kind: 'yourCall', prompt: 'YOUR CALL', options: [{ text: 'YES', tone: 'red' }, { text: 'NO', tone: 'blue' }] }, treatment: { summary: 'A mix.', why: ['Test.'], skin: 'scrapbook', modules: ['quote', 'scatter', 'timeline', 'scoreboard', 'checklist'], recipe: 'breakdown' } };
  for (const skin of ['clean', 'scrapbook']) {
    const tl = R.buildTimeline({ ...mix, skin }, { style: 'es', corpus: '3 1 2021 2022' });
    ['mod.sc.hl', 'mod.sc.note'].forEach(id => assert.ok(tl.els.some(e => e.id === id), `${skin}: ${id}`));
    assert.ok(tl.els.some(e => /^mod\.(?:tl|time)/.test(e.id)) || tl.els.length > 40, skin);
  }
});

await test('old saved reels (old styles, no treatment) still open and build', () => {
  const old = D.scriptToV4(SCRIPTS[2].script, { esStyle: 'hotseat', length: 'full' });
  assert.equal(old.treatment, undefined, 'a fixed-style plan has no treatment');
  for (const esStyle of ['breakdown', 'casefile', 'outlier', 'hotseat', 'receipts', 'gametape', 'statcard', 'hypecut']) {
    const tl = R.buildTimeline({ ...old, esStyle, skin: undefined }, { style: 'es', corpus: old.script.text });
    assert.equal(tl.v, 4, esStyle);
    assert.ok(D.V4_IDS.includes(tl.esStyle), `${esStyle} opens as ${tl.esStyle}`);
    assert.equal(E4.normalize({ ...old, esStyle }).treatment, undefined);
  }
});

// The mocked director in auto mode: the reply carries a treatment block.
function autoReplyFor(c, { variant = 0, recipe = null, skin = null } = {}) {
  const plan = D.scriptToV4(c.script, { auto: true, variant });
  const segs = D.segmentScript(D.splitCredits(c.script).spoken);
  const reply = D.planAsReply(plan, segs);
  reply.chapters.forEach((ch, i) => { if (i > 0 && !ch.label) ch.label = `PART ${i}`; });
  reply.treatment = { summary: `Model: ${plan.treatment.summary}`, why: plan.treatment.why, recipe: recipe || plan.treatment.recipe, skin: skin || plan.treatment.skin, marker: plan.treatment.marker, pace: plan.treatment.pace };
  return reply;
}
for (const c of AUTO.slice(0, 15)) {
  await test(`director (auto, mocked) ${c.id}: the model's treatment drives the plan; invariants hold`, async () => {
    const calls = mockModel([autoReplyFor(c)]);
    const out = await D.runDirectorV4({ script: c.script, topic: TOPIC, track: { email: 'eval@x.com', token: 't' } });
    restore();
    const m = autoMetrics(out.plan, c);
    autoRows.push({ id: c.id, path: 'director', recipe: m.recipe, skin: m.skin, modules: (m.modules || []).join(' '), ok: m.ok ? 'yes' : m.fails.join('; ') });
    assert.ok(m.ok, m.fails.join('; '));
    assert.equal(out.plan.treatment.source, 'director');
    assert.match(out.plan.treatment.summary, /^Model: /, 'the model\'s own summary is kept');
    assert.match(calls[0].messages[0].content, /TREATMENT: nobody picked a style/);
    assert.doesNotMatch(calls[0].messages[0].content, /STYLE \(chosen by the editor\)/);
    assert.match(calls[0].messages[0].content, /LENGTH: the script's own/);
  });
}

await test('director (auto): no treatment block, a quote with no press window, a scatter subject on the line -> named in the repair turn, fixed by code if still wrong', async () => {
  const c = AUTO.find(x => x.id === 'nba-coach-hotseat');
  const bad = autoReplyFor(c);
  delete bad.treatment;
  bad.chapters.forEach(ch => ch.beats.forEach(b => { if (b.media && b.media.kind === 'presser') b.media = { ...b.media, kind: 'clip' }; }));
  let calls = mockModel([bad, bad]);
  let out = await D.runDirectorV4({ script: c.script });
  restore();
  assert.equal(calls.length, 2);
  const note = calls[1].messages[2].content;
  assert.match(note, /"treatment" block is missing/);
  assert.match(note, /no beat is a press conference/);
  const m = autoMetrics(out.plan, c);
  assert.ok(m.ok, m.fails.join('; '));
  assert.ok(out.plan.chapters.flatMap(ch => ch.beats).some(b => b.media.kind === 'presser'), 'code puts the speaker in a press window');
  // The Outlier on the line.
  const o = AUTO.find(x => x.id === 'mlb-ohtani-outlier');
  const r = autoReplyFor(o);
  r.chapters.forEach(ch => ch.beats.forEach(b => { if (b.module && b.module.type === 'scatter') b.module = { ...b.module, highlight: { label: 'OHTANI', x: 0.6, y: 0.6 } }; }));
  calls = mockModel([r]);
  out = await D.runDirectorV4({ script: o.script });
  restore();
  const sc = out.plan.chapters.flatMap(ch => ch.beats).find(b => b.module && b.module.type === 'scatter');
  assert.ok(sc && sc.module.highlight.x === 0.9 && sc.module.highlight.y === 0.88, 'moved off the trend into the corner');
});

await test('old clients: a style is a hint only, length is ignored; the response carries plan.treatment and plan.esStyle', async () => {
  const c = AUTO.find(x => x.id === 'nba-coach-hotseat');
  // The library: the hint rides in the request, the model still decides.
  const calls = mockModel([autoReplyFor(c, { recipe: 'hotseat' })]);
  const out = await D.runDirectorV4({ script: c.script, auto: true, hint: 'casefile' });
  restore();
  assert.match(calls[0].messages[0].content, /OLD-CLIENT HINT: the editor's page still sent the style "casefile"/);
  assert.equal(out.plan.esStyle, 'hotseat');
  // The code picker: a hint breaks ties only; it never overturns the script.
  assert.equal(D.pickTreatment(D.splitCredits(c.script).spoken, { hint: 'casefile' }).recipe, 'hotseat');
  // The API (free mode, $0): an old-client body with a style and a length.
  const gates = { free: true, off: false, weekly: false, hourly: false };
  const res = await API.planV4({ mode: 'plan', v: 4, script: c.script, esStyle: 'breakdown', length: 'short' }, null, gates, { loadLessons: async () => [] });
  assert.equal(res.ok, true);
  assert.equal(res.length, 'auto');
  assert.ok(res.treatment && res.plan.treatment && res.treatment === res.plan.treatment);
  assert.equal(res.esStyle, res.plan.esStyle);
  assert.equal(res.plan.esStyle, 'hotseat', 'the script decides, not the old style');
  assert.ok(res.voMatchesScript);
  // No style at all (the new page).
  const bare = await API.planV4({ mode: 'plan', v: 4, script: c.script }, null, gates, { loadLessons: async () => [] });
  assert.equal(bare.ok, true);
  assert.ok(bare.treatment.summary && bare.treatment.why.length);
  // The plan router sends a body with no v and no style but auto: true to v4.
  const routed = await API.plan({ mode: 'plan', auto: true, script: c.script }, null, gates);
  assert.equal(routed.v, 4);
});

await test('"Try a different treatment" (variant n): a genuinely different treatment, same words', async () => {
  for (const c of AUTO) {
    const a = D.scriptToV4(c.script, { auto: true, variant: 0 });
    const b = D.scriptToV4(c.script, { auto: true, variant: 1 });
    assert.equal(b.treatment.variant, 1);
    assert.ok(a.treatment.recipe !== b.treatment.recipe, `${c.id}: another recipe`);
    assert.ok(D.treatmentOverlap(a.treatment, b.treatment) < 0.75 || a.skin !== b.skin, `${c.id}: different enough`);
    assert.notEqual(a.treatment.summary, b.treatment.summary, `${c.id}: the summary says so`);
    assert.ok(D.voMatchesScript(b) && b.script.text === a.script.text);
  }
  // The director is told what to move away from; a near copy goes back once.
  const c = AUTO.find(x => x.id === 'nfl-lions-4th');
  const first = D.scriptToV4(c.script, { auto: true }).treatment;
  const same = autoReplyFor(c, { recipe: first.recipe, skin: first.skin });
  const diff = autoReplyFor(c, { variant: 1 });
  const calls = mockModel([same, diff]);
  const out = await D.runDirectorV4({ script: c.script, auto: true, variant: 1, avoid: first });
  restore();
  assert.match(calls[0].messages[0].content, /VARIANT 1: the editor asked for a genuinely DIFFERENT treatment[\s\S]*The one before was:/);
  assert.equal(calls.length, 2);
  assert.match(calls[1].messages[2].content, /VARIANT: this treatment is almost the same/);
  assert.ok(D.treatmentOverlap(out.plan.treatment, first) < 0.75);
  // The API remembers the last treatment per script (no avoid needed).
  API.LAST_TREATMENT.clear();
  const gates = { free: true, off: false, weekly: false, hourly: false };
  const r0 = await API.planV4({ mode: 'plan', v: 4, script: c.script }, null, gates, { loadLessons: async () => [] });
  const r1 = await API.planV4({ mode: 'plan', v: 4, script: c.script, variant: 1 }, null, gates, { loadLessons: async () => [] });
  assert.equal(r1.variant, 1);
  assert.notEqual(r0.treatment.recipe, r1.treatment.recipe);
});

await test('revise keeps a treated reel\'s treatment (auto) and an old reel\'s style', async () => {
  const c = AUTO.find(x => x.id === 'cfb-heisman-casefile');
  const plan = D.scriptToV4(c.script, { auto: true });
  let calls = mockModel([autoReplyFor(c)]);
  let out = await D.reviseV4({ plan, instruction: 'punchier' });
  restore();
  assert.match(calls[0].messages[0].content, /CURRENT TREATMENT \(keep it unless/);
  assert.ok(out.plan.treatment && out.plan.skin === 'scrapbook');
  const old = D.scriptToV4(c.script, { esStyle: 'outlier', length: 'full' });
  calls = mockModel([D.planAsReply(old, D.segmentScript(D.splitCredits(c.script).spoken))]);
  out = await D.reviseV4({ plan: old, instruction: 'punchier' });
  restore();
  assert.match(calls[0].messages[0].content, /STYLE \(chosen by the editor\): outlier/);
  assert.equal(out.plan.esStyle, 'outlier');
});
await test('the critic judges a treated reel against its treatment (not one style); the Heisman close is never a checklist', async () => {
  const c = AUTO.find(x => x.id === 'cfb-heisman-casefile');
  const plan = D.scriptToV4(c.script, { auto: true });
  assert.ok(!plan.chapters.flatMap(ch => ch.beats).some(b => b.module && b.module.type === 'checklist' && b.module.rows.some(r => /YOUR CALL|FANS/.test(r.text))), 'the fans\' question stays the close');
  D.CRITIQUE_CACHE.clear();
  const calls = mockModel([{ scores: { hook: 4, rehook: 4, oneIdea: 4, mediaWords: 4, moduleClaim: 4, pacing: 4, videoShare: 4, motionVariety: 4, close: 4 }, fixes: [] }]);
  const out = await D.critiqueV4({ plan, corpus: c.script });
  restore();
  assert.equal(out.ok, true);
  assert.match(calls[0].messages[0].content, /TREATMENT \(decided by the director from the script/);
  assert.doesNotMatch(calls[0].messages[0].content, /^STYLE: /m);
  assert.ok(D.voMatchesScript(out.plan));
});
console.table(autoRows);

// ─── Live (optional) ─────────────────────────────────────────────────────
if (LIVE) {
  const n = Math.max(1, Math.min(SCRIPTS.length, Number(process.env.EVAL_LIVE_N) || 2));
  const live = [];
  for (const c of SCRIPTS.slice(0, n)) {
    const t0 = Date.now();
    const out = await D.runDirectorV4({ script: c.script, esStyle: c.esStyle, length: c.length });
    const m = metrics(out.plan, c);
    live.push({ id: c.id, source: out.source, model: out.model, repaired: out.repaired, sec: Math.round((Date.now() - t0) / 1000), cost: Number(out.cost || 0).toFixed(3), chapters: m.chapters, modules: m.modules, fit: `${Math.round(m.moduleFit * 100)}%`, favoured: `${Math.round(m.favoured * 100)}%`, ok: m.ok ? 'yes' : m.fails.join('; '), problems: (out.problems || []).length });
    console.log(`\n${c.id}:\n${out.plan.chapters.map(ch => `  ${ch.marker ? (typeof ch.marker === 'string' ? ch.marker : JSON.stringify(ch.marker)) : 'HOOK'} | ${ch.headline}\n${ch.beats.map(b => `    ${b.id} [${b.media && b.media.kind}${b.media && b.media.subject ? `: ${b.media.subject.name}` : ''}] ${b.module ? b.module.type : '-'}${b.stamp ? ` stamp:${b.stamp.text}` : ''} | ${b.vo.slice(0, 70)}`).join('\n')}`).join('\n')}`);
  }
  console.table(live);
} else {
  console.log('\nLive director calls skipped (EVAL_LIVE=1 with AI_GATEWAY_API_KEY in the environment runs them; this script never reads .env).');
}
console.log(`\n${passed} Reels director eval checks passed.`);
