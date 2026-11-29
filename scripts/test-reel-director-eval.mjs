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
  assert.match(req, /SPORT: NFL \(clip search available\)/);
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
