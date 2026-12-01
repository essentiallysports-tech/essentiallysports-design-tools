#!/usr/bin/env node
// Reels Studio DIRECTOR lane (2026-12-01): the AI chooses the whole edit.
//   schema whitelists   transitions / camera / layout / pace are whitelisted
//                       and fitted to the beat (director and engine agree)
//   video first         >= 50% of beats are clip / presser when the sport has
//                       clip search; data beats keep their module over a clip
//   critic no-swap      the critic can never turn a clip / presser into a
//                       photo, cards, a cut-out or none
//   US English          on-screen words in US spelling and league terms; the
//                       script itself never changes (a note only)
//   flow                hook headline by 0.5 s, re-hook near 40%, the fans' call
//   pace                the engine reads each chapter's pace
//   transitions         every transition and camera move draws with no NaN,
//                       on the duration scale, deterministic per frame; old
//                       plans build exactly as before
//   critic frames       key frames ride as images (cleaned, capped, cached)
//   Ready               clip time >= 40% or an honest reason
//   performance         the posted join for the lessons job
// The Gateway is mocked; no network.
//   node scripts/test-reel-director-edits.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { REELS, REEL_ORDER, ASSETS, optsFor } from './lib/reel-v4-samples.mjs';

const require = createRequire(import.meta.url);
process.env.AI_GATEWAY_API_KEY = 'gw-test';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const gateway = require('../netlify/functions/_ai-gateway.js');
const D4 = require('../netlify/functions/_reel-director4.js');
const PERF = require('../netlify/functions/_reel-performance.js');
const E4 = require('../reel-es4.js');
const R = require('../reel-render.js');
const SB = require('../reel-storyboard.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✅ ${name}`); } catch (error) { console.error(`❌ ${name}\n   ${error.stack}`); process.exitCode = 1; }
}
const real = { aiText: gateway.aiText, gatewayConfigured: gateway.gatewayConfigured };
function mockAi(replies) {
  const calls = [];
  gateway.aiText = async opts => {
    calls.push(opts);
    const next = typeof replies === 'function' ? replies(opts) : replies.shift();
    return { text: JSON.stringify(next), model: 'anthropic/claude-opus-5.5', cost: 0.15 };
  };
  return calls;
}
const restore = () => Object.assign(gateway, real);
const allBeats = plan => plan.chapters.flatMap(c => c.beats);
const allVo = plan => allBeats(plan).map(b => b.vo).join(' ');

const SCRIPT = [
  'Dallas blew a 21-point lead to the Eagles, and everyone blamed the fourth down.',
  'But the fourth down is not what lost this game.',
  'Start with the run.',
  'The Cowboys ran it 35 times in the first half and just 8 times after it, while the Eagles kept coming.',
  'Then the throw.',
  'On fourth and one, Dak Prescott dropped back, held it, and got sacked for minus nine yards.',
  'Dallas went from a 47% chance to win to 57% for Philadelphia in one snap.',
  'And then the choice.',
  'Mike McCarthy kicked on 4th down with the lead instead of trusting his offense, and Jake Elliott hit a 59-yard field goal with two seconds left.',
  '"We had them," Prescott said after the game.',
  'So who do you blame, McCarthy or Prescott?',
].join(' ');
const TOPIC = 'Eagles beat Cowboys 24-21 after Dallas led 21-0. Jake Elliott 59-yard field goal, 0:02 left.';
const segs = D4.segmentScript(SCRIPT);
const startOf = re => segs.findIndex(s => re.test(s));
const read = D4.readV4({ script: SCRIPT, topic: TOPIC });
// A reply that leans on photos and bare modules (what video first must fix), with edit choices.
function photoReply(edit = {}) {
  const ph = name => ({ kind: 'photo', subject: { type: 'player', name } });
  return {
    title: 'Dallas blew it', team: 'Dallas Cowboys',
    treatment: { summary: 'A collapse told in three parts.', why: ['the run, the throw, the choice'], recipe: 'breakdown', skin: 'clean', marker: 'numbered', pace: 'steady', format: 'breakdown' },
    chapters: [
      { headline: 'DALLAS BLEW A *21-POINT* LEAD', tone: 'red', beats: [{ start: 0, media: ph('Dak Prescott'), edit: { transition: 'whip', camera: 'speedRamp', layout: 'full' } }] },
      { label: 'THE RUN', headline: 'THE *RUN* DISAPPEARED', pace: 'fast', beats: [
        { start: startOf(/^But the fourth/), media: ph('Dak Prescott'), edit: { transition: 'whip', camera: 'zoomy', layout: 'bogus' } },
        { start: startOf(/ran it 35/), media: { kind: 'none' }, module: { type: 'bars', title: 'RUNS', rows: [{ label: '1ST HALF', value: 35 }, { label: '2ND HALF', value: 8, tone: 'red' }] }, edit: { transition: 'slab', camera: 'panToFace', layout: 'split' }, ...edit },
      ] },
      { label: 'THE THROW', headline: 'THE *THROW*', pace: 'calm', beats: [
        { start: startOf(/^Then the throw/), media: ph('Dak Prescott'), edit: { transition: 'zoomPunch', camera: 'punchIn' } },
        { start: startOf(/47% chance/), media: { kind: 'none' }, module: { type: 'compare', from: { value: '47%', label: 'DALLAS' }, to: { value: '57%', label: 'PHILLY' } }, rehook: "But here's the catch" },
      ] },
      { label: 'THE CHOICE', headline: 'THE *CHOICE*', pace: 'nope', beats: [
        { start: startOf(/^And then the choice/), media: ph('Mike McCarthy'), edit: { transition: 'clayPop', camera: 'pull' } },
        { start: startOf(/^"We had them/), media: { kind: 'presser', subject: { type: 'player', name: 'Dak Prescott' } }, module: { type: 'quote', text: 'We had them', who: 'Dak Prescott' } },
      ] },
    ],
    close: { prompt: 'WHO LOST IT?', options: [{ text: 'BLAME MCCARTHY' }, { text: 'BLAME DAK' }], comment: 'COMMENT: WHO LOST IT?' },
  };
}

console.log('schema whitelists');
await test('the director and the engine share one edit vocabulary; the schema asks for it', () => {
  assert.deepEqual(D4.TRANSITION_KINDS, [...E4.TRANSITION_KINDS]);
  assert.deepEqual(D4.CAMERA_MOVES, [...E4.CAMERAS]);
  assert.deepEqual(D4.PACES, [...E4.PACES]);
  const sys = D4.v4System();
  ['slab|cut|whip|match|zoomPunch|clayPop', 'push|pull|panToFace|punchIn|speedRamp', 'full|card|split', '"pace":"fast|steady|calm"', '"format":"hype|news|breakdown"', '"rehook"'].forEach(s => assert.ok(sys.includes(s), s));
  const schema = JSON.parse(sys.split('exactly this schema:\n')[1].split('\n')[0]);
  assert.ok(schema.chapters[0].beats[0].edit);
});
await test('shapeEdit: unknown values dropped; slab only between chapters; moves fitted to the media', () => {
  const clip = { media: { kind: 'clip' } };
  const photo = { media: { kind: 'photo' } };
  const none = { media: { kind: 'none' }, module: { type: 'statTiles' } };
  assert.deepEqual(D4.shapeEdit({ transition: 'dissolve', camera: 'zoom', layout: 'wide' }, clip), { transition: '', camera: '', layout: '' });
  assert.equal(D4.shapeEdit({ transition: 'slab' }, clip, { first: false }).transition, 'match');
  assert.equal(D4.shapeEdit({ transition: 'slab' }, clip, { first: true }).transition, 'slab');
  assert.equal(D4.shapeEdit({ transition: 'whip' }, clip, { first: true, hook: true }).transition, '');
  assert.equal(D4.shapeEdit({ camera: 'speedRamp' }, photo).camera, 'push');
  assert.equal(D4.shapeEdit({ camera: 'speedRamp' }, clip).camera, 'speedRamp');
  assert.equal(D4.shapeEdit({ camera: 'panToFace' }, none).camera, 'punchIn');
  assert.equal(D4.shapeEdit({ layout: 'full' }, { media: { kind: 'clip' }, module: { type: 'bars' } }).layout, '', 'full-bleed only without a module');
  assert.equal(D4.shapeEdit({ layout: 'full' }, clip).layout, 'full');
  assert.equal(D4.shapeEdit({ layout: 'split' }, { media: { kind: 'clip' }, module: { type: 'dotGrid' } }).layout, '', 'split only with a compact module');
  assert.equal(D4.shapeEdit({ layout: 'split' }, { media: { kind: 'clip' }, module: { type: 'statTiles' } }).layout, 'split');
  assert.equal(D4.shapeEdit({ layout: 'card' }, clip).layout, '');
});
await test('engine normalize keeps only whitelisted edit fields', () => {
  const p = E4.normalize({ v: 4, chapters: [{ headline: 'A *B*', pace: 'warp', beats: [{ vo: 'x', media: { kind: 'clip' }, transition: 'spin', camera: 'orbit' }] }, { headline: 'C *D*', pace: 'fast', beats: [{ vo: 'y', media: { kind: 'clip' }, transition: 'whip', camera: 'speedRamp', rehook: true }] }] });
  assert.equal(p.chapters[0].pace, undefined);
  assert.equal(p.chapters[0].beats[0].transition, undefined);
  assert.equal(p.chapters[0].beats[0].camera, undefined);
  assert.equal(p.chapters[1].pace, 'fast');
  assert.equal(p.chapters[1].beats[0].transition, 'whip');
  assert.equal(p.chapters[1].beats[0].camera, 'speedRamp');
  assert.equal(p.chapters[1].beats[0].rehook, true);
});

console.log('video first, the flow, US English');
await test('validateV4: video first (>= 50% clip / presser for NFL), data beats keep their module over the clip, vo untouched', () => {
  const out = D4.validateV4(photoReply(), { script: SCRIPT, read, auto: { pick: D4.pickTreatment(SCRIPT), variant: 0 } });
  const beats = allBeats(out.plan);
  const video = beats.filter(b => ['clip', 'presser'].includes(b.media && b.media.kind)).length;
  assert.ok(video / beats.length >= 0.5, `${video}/${beats.length}`);
  const bars = beats.find(b => b.module && b.module.type === 'bars');
  assert.equal(bars.media.kind, 'clip', 'the bare data beat now has a clip under its module');
  assert.equal(allVo(out.plan), SCRIPT, 'the script is never changed');
  assert.ok(out.issues.some(i => /Video first/.test(i)));
});
await test('video first leaves sports without clip search alone', () => {
  const plan = { sport: 'cricket', chapters: [{ beats: [{ vo: 'a b c', media: { kind: 'photo' } }, { vo: 'd e f', media: { kind: 'none' }, module: { type: 'statTiles' } }] }] };
  assert.equal(D4.videoFirst(plan), 0);
  assert.equal(plan.chapters[0].beats[0].media.kind, 'photo');
});
await test('validateV4: the edit is whitelisted per beat, the pace per chapter, the hook has no transition', () => {
  const out = D4.validateV4(photoReply(), { script: SCRIPT, read, auto: { pick: D4.pickTreatment(SCRIPT), variant: 0 } });
  const [c1, c2, c3, c4] = out.plan.chapters;
  assert.equal(c1.beats[0].transition, undefined, 'the hook opens the reel: no transition');
  assert.equal(c2.pace, 'fast');
  assert.equal(c3.pace, 'calm');
  assert.equal(c4.pace, undefined, 'an unknown pace is dropped (the treatment pace applies)');
  assert.equal(c2.beats[0].transition, 'whip');
  assert.ok(D4.CAMERA_MOVES.includes(c2.beats[0].camera), 'an unknown camera gets a fitting default');
  assert.equal(c2.beats[0].layout, undefined, 'an unknown layout is dropped');
  assert.equal(c2.beats[1].transition, 'match', 'slab inside a chapter becomes a plain morph');
  allBeats(out.plan).forEach(b => {
    if (b.transition) assert.ok(D4.TRANSITION_KINDS.includes(b.transition));
    assert.ok(D4.CAMERA_MOVES.includes(b.camera), `every beat has a camera move (${b.id})`);
    if (b.camera === 'speedRamp') assert.equal(b.media.kind, 'clip');
    if (b.layout) assert.ok(['full', 'split'].includes(b.layout));
  });
  const mv = D4.motionVariety(out.plan);
  assert.ok(mv.cameras >= 2 && mv.transitions >= 2, JSON.stringify(mv));
});
await test('the flow: the hook is a clip or a number, a re-hook near 40%, "<TEAM> FANS: YOUR CALL"', () => {
  const out = D4.validateV4(photoReply(), { script: SCRIPT, read, auto: { pick: D4.pickTreatment(SCRIPT), variant: 0 } });
  const beats = allBeats(out.plan);
  assert.ok(['clip', 'presser'].includes(beats[0].media.kind) || beats[0].module, 'the hook');
  const i = beats.findIndex(b => b.rehook);
  assert.ok(i > 0, 'a re-hook beat');
  const total = beats.reduce((n, b) => n + b.vo.split(' ').length, 0);
  const at = beats.slice(0, i).reduce((n, b) => n + b.vo.split(' ').length, 0) / total;
  assert.ok(at >= 0.25 && at <= 0.6, `re-hook at ${at}`);
  assert.equal(beats[i].tag.text, "BUT HERE'S THE CATCH");
  assert.equal(out.plan.close.prompt, 'COWBOYS FANS: YOUR CALL');
  assert.deepEqual(out.plan.close.options.map(o => o.text), ['BLAME MCCARTHY', 'BLAME DAK'], 'the vote stays the director\'s');
  assert.equal(out.plan.treatment.format, 'breakdown');
  assert.deepEqual(out.plan.pacing.target, [80, 100]);
});
await test('the hook headline is on screen by 0.5 s (engine)', () => {
  const out = D4.validateV4(photoReply(), { script: SCRIPT, read, auto: { pick: D4.pickTreatment(SCRIPT), variant: 0 } });
  const tl = R.buildTimeline(out.plan, { style: 'es', corpus: SCRIPT });
  assert.equal(tl.directed, true);
  const head = tl.els.find(e => e.layer === 0 && e.id === 'head');
  assert.ok(E4.stateAt(head, 500).alpha >= 0.99);
});
await test('US English: AI-written on-screen words fixed (RUMOUR -> RUMOR); script words, names and verbs never touched', () => {
  assert.equal(D4.usLint('RUMOUR MILL', 'nfl').text, 'RUMOR MILL');
  assert.equal(D4.usLint('Defence wins', '').text, 'Defense wins');
  assert.equal(D4.usLint('THE PLAY-OFFS', 'nfl').text, 'THE PLAYOFFS');
  assert.equal(D4.usLint('PLAY OFF THE BENCH', 'nfl').text, 'PLAY OFF THE BENCH', 'a verb stays');
  assert.deepEqual(D4.usLint('PLAYOFFS', 'nfl').hits, [], 'already US: no hit');
  assert.equal(D4.usLint('FIXTURES', 'nfl').text, 'GAMES');
  assert.equal(D4.usLint('GOALKEEPER', 'nhl').text, 'GOALIE');
  assert.equal(D4.usLint('GOALKEEPER', 'soccer').text, 'GOALKEEPER', 'league terms only for US leagues');
  assert.equal(D4.usLint("CAN'T MATCH THAT", 'nfl').text, "CAN'T MATCH THAT", 'a verb is never "fixed"');
  assert.equal(D4.usLint('GENERAL MANAGER', 'nfl').text, 'GENERAL MANAGER');
  assert.equal(D4.usLint('COLOURFUL', 'nfl').text, 'COLOURFUL', 'whole words only');
  // Names: the reviewer's probes.
  ['ROGERS CENTRE', 'BELL CENTRE', 'GREY CUP', 'TYRE PHILLIPS', 'UNDER ARMOUR'].forEach(t => assert.equal(D4.usLint(t, 'nfl').text, t, t));
  const sys = D4.v4System();
  assert.ok(!/RUMOUR/.test(sys) && /"RUMOR"/.test(sys));
  // In a plan: an AI tag with a British word the script does not use is fixed; the script's own words are not.
  const script = `${SCRIPT} The rumour is the defence quit, and Tyre Phillips saw it from the Rogers Centre.`;
  const r = D4.readV4({ script, topic: TOPIC });
  const reply = photoReply();
  reply.chapters[1].headline = 'THE *RUMOUR* MILL';
  reply.chapters[1].beats[0].tag = { text: 'FAVOURITE TARGET', tone: 'red' };
  reply.chapters[2].beats[0].tag = { text: 'TYRE PHILLIPS', tone: 'ink' };
  reply.chapters[3].beats[0].tag = { text: 'ROGERS CENTRE', tone: 'ink' };
  const out = D4.validateV4(reply, { script, read: r, auto: { pick: D4.pickTreatment(script), variant: 0 } });
  assert.equal(out.plan.chapters[1].headline, 'THE *RUMOUR* MILL', 'a word the script says stays as the voiceover says it');
  assert.equal(out.plan.chapters[1].beats[0].tag.text, 'FAVORITE TARGET', 'an AI-only word is US English');
  assert.equal(out.plan.chapters[2].beats[0].tag.text, 'TYRE PHILLIPS');
  assert.equal(out.plan.chapters[3].beats[0].tag.text, 'ROGERS CENTRE');
  assert.equal(allVo(out.plan), D4.normScript(script), 'the voiceover keeps "rumour"');
  assert.ok(out.scriptNotes.some(n => /"rumour" reads as "rumor"/.test(n)), JSON.stringify(out.scriptNotes));
  assert.ok(!out.scriptNotes.some(n => /Tyre|Centre/i.test(n)), 'names are never flagged');
  // A different script without "rumour": the AI's RUMOUR headline becomes RUMOR.
  const r2 = D4.validateV4(Object.assign(photoReply(), { chapters: photoReply().chapters.map((c, i) => (i === 1 ? { ...c, headline: 'THE *RUMOUR* MILL' } : c)) }), { script: SCRIPT, read, auto: { pick: D4.pickTreatment(SCRIPT), variant: 0 } });
  assert.equal(r2.plan.chapters[1].headline, 'THE *RUMOR* MILL');
});
await test('the code plan never changes headline words the script says (captions and headline agree)', () => {
  const script = `${SCRIPT.replace('Then the throw.', 'Then the defence folded.')}`;
  const plan = D4.scriptToV4(script, { read: D4.readV4({ script, topic: TOPIC }), auto: true, sport: 'nfl' });
  const heads = plan.chapters.map(c => c.headline).join(' ');
  assert.ok(!/DEFENSE/.test(heads), heads);
});
await test('the code plan gets the same edit rules ($0)', () => {
  const plan = D4.scriptToV4(SCRIPT, { read, auto: true, sport: 'nfl' });
  const beats = allBeats(plan);
  assert.ok(beats.filter(b => ['clip', 'presser'].includes(b.media && b.media.kind)).length / beats.length >= 0.5);
  assert.ok(beats.every(b => D4.CAMERA_MOVES.includes(b.camera)));
  assert.ok(plan.chapters.slice(1).every(c => D4.TRANSITION_KINDS.includes(c.beats[0].transition)));
  assert.equal(allVo(plan), SCRIPT);
});

console.log('critic');
await test('critic no-swap: a clip or presser never becomes a photo, cards, a cut-out or none', () => {
  const out = D4.validateV4(photoReply(), { script: SCRIPT, read, auto: { pick: D4.pickTreatment(SCRIPT), variant: 0 } });
  const plan = JSON.parse(JSON.stringify(out.plan));
  const set = D4.sourceNumbers(`${SCRIPT}\n${TOPIC}`);
  const corpusSq = ` ${`${SCRIPT} ${TOPIC}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const clipBeat = allBeats(plan).find(b => b.media.kind === 'clip' && b.module);
  ['photo', 'none', 'cards', 'cutout'].forEach(kind => assert.equal(D4.applyFix(plan, { op: 'mediaKind', beat: clipBeat.id, value: kind }, { set, corpusSq }), false, kind));
  assert.equal(clipBeat.media.kind, 'clip');
  assert.equal(D4.applyFix(plan, { op: 'mediaKind', beat: clipBeat.id, value: 'presser' }, { set, corpusSq }), true, 'clip -> presser is still video');
  const pressBeat = allBeats(plan).find(b => b.media.kind === 'presser' && b !== clipBeat);
  if (pressBeat) assert.equal(D4.applyFix(plan, { op: 'mediaKind', beat: pressBeat.id, value: 'photo' }, { set, corpusSq }), false);
  assert.equal(D4.applyFix(plan, { op: 'camera', beat: clipBeat.id, value: 'orbit' }, { set, corpusSq }), false, 'an unknown camera is not applied');
  assert.equal(D4.applyFix(plan, { op: 'closePrompt', value: 'WHO WINS?' }, { set, corpusSq }), false, 'the close stays the fans\' call');
  assert.match(D4.criticSystem(), /NEVER change a clip or presser to photo/);
  assert.doesNotMatch(D4.criticSystem(), /media none or a photo of the subject/);
});
await test('critic scores hook, re-hook, video share and motion variety; frames ride as images, capped and cached', async () => {
  const out = D4.validateV4(photoReply(), { script: SCRIPT, read, auto: { pick: D4.pickTreatment(SCRIPT), variant: 0 } });
  ['hook', 'rehook', 'videoShare', 'motionVariety'].forEach(k => assert.ok(D4.CRITIC_KEYS.includes(k), k));
  const jpeg = `data:image/jpeg;base64,${'A'.repeat(4000)}`;
  const frames = [...Array(8)].map((_, i) => ({ t: i * 1000, label: `f${i}`, data: jpeg }));
  assert.equal(D4.cleanFrames(frames).length, 6, 'at most 6 frames');
  assert.equal(D4.cleanFrames([{ data: 'https://evil.example/x.jpg' }, { data: `data:image/jpeg;base64,${'A'.repeat(70000)}` }, { data: 'data:text/html;base64,AAAA' }]).length, 0, 'only small data-URL images');
  const scores = { hook: 4, rehook: 4, oneIdea: 4, mediaWords: 4, moduleClaim: 4, pacing: 4, videoShare: 5, motionVariety: 4, close: 4 };
  const calls = mockAi([{ scores, fixes: [{ op: 'mediaKind', beat: allBeats(out.plan).find(b => b.media.kind === 'clip').id, value: 'photo', why: 'x' }] }]);
  const res = await D4.critiqueV4({ plan: out.plan, corpus: TOPIC, aiAllowed: true, frames });
  restore();
  assert.equal(calls.length, 1, 'one call (no repair needed)');
  const content = calls[0].messages[0].content;
  assert.ok(Array.isArray(content));
  assert.equal(content.filter(b => b.type === 'image').length, 6);
  assert.equal(content[0].type, 'text');
  assert.equal(res.frames, 6);
  assert.deepEqual(res.applied, []);
  assert.equal(res.suggestions[0].op, 'mediaKind', 'the swap is only a suggestion');
  assert.ok(res.scores.videoShare >= 4 && res.scores.rehook >= 1);
  // Same plan and frames: cached ($0); other frames: a new call.
  const again = mockAi([{ scores, fixes: [] }]);
  const cached = await D4.critiqueV4({ plan: out.plan, corpus: TOPIC, aiAllowed: true, frames });
  assert.equal(again.length, 0);
  assert.equal(cached.cached, true);
  await D4.critiqueV4({ plan: out.plan, corpus: TOPIC, aiAllowed: true, frames: frames.slice(0, 2) });
  restore();
  assert.equal(again.length, 1);
});
await test('code critique: a saved reel (no edit, no re-hook) is not scored on the new keys', () => {
  const plan = { sport: 'nfl', chapters: [{ id: 'c1', headline: 'A *B*', beats: [{ id: 'b1', vo: 'one two three', media: { kind: 'photo' } }, { id: 'b2', vo: 'four five six', media: { kind: 'photo' } }, { id: 'b3', vo: 'seven eight nine', media: { kind: 'clip' } }, { id: 'b4', vo: 'ten', media: { kind: 'photo' } }] }], close: { kind: 'yourCall', options: [{}, {}] }, script: { text: 'one two three four five six seven eight nine ten' } };
  const c = D4.codeCritique(plan);
  assert.deepEqual(c.na.sort(), ['motionVariety', 'rehook', 'videoShare']);
  assert.ok(!c.issues.some(i => ['videoShare', 'rehook', 'motionVariety'].includes(i.key)));
});
await test('critic: the 12 reference reels pass and score exactly as on main (new scores n/a, video share advisory)', async () => {
  const fs = await import('node:fs');
  const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/reels4/reference-plans.json', import.meta.url), 'utf8')).plans;
  // Measured on origin/main (de10736) with aiAllowed false.
  const MAIN = { rams: [true, 4.83], dallas: [true, 4.83], kittle: [true, 4.83], rodgers: [false, 4.33], chiefs: [false, 4.33], ravens: [true, 4.83], 'rams-1-in-100': [true, 4.83], 'dallas-21-point-lead': [true, 4.83], 'kittle-outlier': [false, 4.33], 'rodgers-who-should-call': [true, 4.83], 'chiefs-shortest-throw': [true, 4.83], 'ravens-perfect-cover': [true, 4.83] };
  const plans = [...REEL_ORDER.map(rid => [rid, REELS[rid].plan]), ...FIX.map(p => [p.id, p.plan || p])];
  for (const [rid, p] of plans) {
    const out = await D4.critiqueV4({ plan: { ...p, v: 4 }, aiAllowed: false });
    assert.deepEqual([out.pass, out.score], MAIN[rid], rid);
    ['rehook', 'videoShare', 'motionVariety'].forEach(k => assert.equal(out.scores[k], undefined, `${rid} ${k} n/a`));
  }
});
await test('critic: low video share lowers the mean but never fails the pass alone; no clip search = n/a', () => {
  const beats = n => [...Array(n)].map((_, i) => ({ id: `b${i + 1}`, vo: 'one two three four five', media: { kind: i === 0 ? 'clip' : 'photo' }, camera: ['push', 'pull', 'panToFace'][i % 3], ...(i === 2 ? { rehook: true } : {}) }));
  const plan = sport => ({ sport, chapters: [{ id: 'c1', headline: 'A *B*', beats: beats(5) }, { id: 'c2', headline: 'C *D*', beats: [{ id: 'b9', vo: 'x y z', media: { kind: 'clip' }, transition: 'whip', camera: 'speedRamp' }] }], close: { kind: 'yourCall', options: [{}, {}] }, script: { text: [...Array(5)].map(() => 'one two three four five').join(' ') + ' x y z' } });
  const c = D4.codeCritique(plan('nfl'));
  assert.ok(c.scores.videoShare <= 3);
  assert.deepEqual(D4.CRITIC_ADVISORY, ['videoShare']);
  const nba = D4.codeCritique(plan('cricket'));
  assert.equal(nba.scores.videoShare, undefined, 'no clip search: not scored');
  assert.ok(nba.na.includes('videoShare'));
});
await test('critic rehook op never overwrites another tag', () => {
  const plan = { sport: 'nfl', chapters: [{ id: 'c1', headline: 'A *B*', beats: [{ id: 'b1', vo: 'a', media: { kind: 'clip' }, tag: { text: '4TH & 1', tone: 'red' } }, { id: 'b2', vo: 'b', media: { kind: 'clip' } }] }], close: { kind: 'yourCall', options: [] } };
  const ctx = { set: new Set(), corpusSq: ' a b ' };
  assert.equal(D4.applyFix(plan, { op: 'rehook', beat: 'b1', value: 'BUT WAIT' }, ctx), false);
  assert.equal(plan.chapters[0].beats[0].tag.text, '4TH & 1');
  assert.equal(D4.applyFix(plan, { op: 'rehook', beat: 'b2', value: 'BUT WAIT' }, ctx), true);
  assert.equal(plan.chapters[0].beats[1].tag.text, 'BUT WAIT');
  assert.equal(D4.applyFix(plan, { op: 'rehook', beat: 'b2', value: 'BUT WAIT' }, ctx), true, 'the same words again are fine');
});
await test('a long beat split keeps the model\'s edit on its first part', () => {
  const long = Array.from({ length: 6 }, (_, i) => `Dak Prescott threw the ball deep down the right sideline on play number ${i + 1} of the drive.`).join(' ');
  const script = `Dallas blew it. ${long} Who do you blame?`;
  const sg = D4.segmentScript(script);
  const r = D4.readV4({ script, topic: TOPIC });
  const reply = { title: 'x', team: 'Dallas Cowboys', chapters: [{ headline: 'DALLAS *BLEW* IT', beats: [{ start: 0, media: { kind: 'clip' } }] }, { headline: 'THE *DRIVE*', beats: [{ start: 1, media: { kind: 'clip', subject: { type: 'player', name: 'Dak Prescott' } }, edit: { transition: 'whip', camera: 'speedRamp' } }, { start: sg.length - 1, media: { kind: 'clip' } }] }], close: {} };
  const out = D4.validateV4(reply, { script, read: r, auto: { pick: D4.pickTreatment(script), variant: 0 } });
  const first = out.plan.chapters[1].beats[0];
  assert.ok(out.plan.chapters[1].beats.length >= 3, 'the long beat was split');
  assert.equal(first.transition, 'whip');
  assert.equal(first.camera, 'speedRamp');
});

console.log('engine: pace, transitions, camera, speed ramp');
const id = REEL_ORDER[0];
function directed(planIn, { kinds = E4.TRANSITION_KINDS, pace = null } = {}) {
  const plan = JSON.parse(JSON.stringify(planIn));
  plan.chapters.forEach((c, ci) => {
    if (pace) c.pace = pace;
    c.beats.forEach((b, bi) => { b.camera = E4.CAMERAS[(ci + bi) % E4.CAMERAS.length]; b.transition = bi === 0 ? kinds[ci % kinds.length] : ['match', 'whip', 'zoomPunch', 'clayPop'][bi % 4]; });
  });
  return plan;
}
await test('pace: the engine reads each chapter\'s pace (fast < steady < calm), and the treatment\'s as a fallback', () => {
  const base = REELS[id].plan;
  const dur = pace => R.buildTimeline(directed(base, { kinds: ['slab'], pace }), optsFor(id)).durationMs;
  const fast = dur('fast'); const steady = dur('steady'); const calm = dur('calm');
  assert.ok(fast < steady && steady < calm, `${fast} ${steady} ${calm}`);
  const tl = R.buildTimeline(directed(base, { pace: 'calm' }), optsFor(id));
  assert.ok(tl.chapters.every(c => c.pace === 'calm'));
  const viaTreatment = directed(base, { kinds: ['slab'] });
  viaTreatment.treatment = { summary: 'x', pace: 'fast' };
  assert.equal(R.buildTimeline(viaTreatment, optsFor(id)).durationMs, fast, 'treatment.pace applies when a chapter has none');
});
await test('old plans (no edit) build exactly as before: no directed flag, slab wipes only', () => {
  REEL_ORDER.forEach(rid => {
    const tl = R.buildTimeline(REELS[rid].plan, optsFor(rid));
    assert.equal(tl.directed, false, rid);
    assert.deepEqual(tl.accents, []);
    assert.ok(tl.wipes.every(w => w.ms === 640 && w.kind === undefined), rid);
  });
});
// A canvas context that throws on any non-finite number and logs every call.
function strictCtx(log) {
  const target = { canvas: { width: 1080, height: 1920 }, measureText: t => ({ width: String(t).length * 20 }), createPattern: () => null, createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), getImageData: () => ({ data: [] }), globalAlpha: 1 };
  return new Proxy(target, {
    get: (o, k) => (k in o ? o[k] : (typeof k === 'string' ? ((...a) => { a.forEach(v => { if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`NaN in ${k}(${a.join(',')})`); }); if (log) log.push(`${k}(${a.map(v => (typeof v === 'number' ? v.toFixed(3) : typeof v)).join(',')})`); }) : undefined)),
    set: (o, k, v) => { if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`NaN set ${String(k)}`); o[k] = v; if (log && k === 'globalAlpha') log.push(`a=${Number(v).toFixed(3)}`); return true; },
  });
}
const images = Object.fromEntries(Object.keys(ASSETS).map(k => [k, { width: ASSETS[k].kind === 'clip' ? 1600 : 1200, height: ASSETS[k].kind === 'clip' ? 900 : 1500 }]));
await test('every transition and camera move draws with no NaN, on the duration scale; the lint passes', () => {
  E4.TRANSITION_KINDS.forEach(kind => {
    REEL_ORDER.slice(0, 3).forEach(rid => {
      const tl = R.buildTimeline(directed(REELS[rid].plan, { kinds: [kind, kind] }), optsFor(rid));
      assert.ok(tl.wipes.every(w => E4.DURATIONS.includes(w.ms) && w.ms === E4.transitionMs(w.kind)), `${kind} ${rid}`);
      assert.ok(tl.wipes.slice(0, -1).every(w => w.kind === kind), 'each chapter opens on its transition');
      assert.equal(tl.wipes[tl.wipes.length - 1].kind, 'slab', 'the close opens on the slab');
      assert.ok(tl.accents.every(a => a.ms === 400 && ['whip', 'zoomPunch', 'clayPop'].includes(a.kind)));
      const crit = E4.checks(tl).filter(i => i.severity === 'critical' && /^motion/.test(i.id));
      assert.deepEqual(crit, [], `${kind} ${rid}: ${JSON.stringify(crit)}`);
      for (let t = 0; t < tl.durationMs; t += 33) R.drawFrame(strictCtx(null), tl, t, { images, videos: {}, cutouts: {} });
      tl.wipes.forEach(w => { for (let t = w.at - w.ms / 2 - 40; t <= w.at + w.ms / 2 + 40; t += 8) R.drawFrame(strictCtx(null), tl, t, { images, videos: {}, cutouts: {} }); });
    });
  });
});
await test('frames are deterministic (preview = export): the same t draws the same calls', () => {
  const tl = R.buildTimeline(directed(REELS[id].plan), optsFor(id));
  const ts = [0, 500, ...tl.wipes.map(w => w.at - 10), ...tl.accents.map(a => a.at + 120), tl.durationMs - 1];
  ts.forEach(t => {
    const a = []; const b = [];
    R.drawFrame(strictCtx(a), tl, t, { images, videos: {}, cutouts: {} });
    R.drawFrame(strictCtx(b), tl, t, { images, videos: {}, cutouts: {} });
    assert.deepEqual(a, b, `t=${t}`);
  });
});
await test('camera moves blend at beat changes (no jump) and stay in range', () => {
  const tl = R.buildTimeline(directed(REELS[id].plan), optsFor(id));
  tl.tracks.video.forEach(shot => {
    const isClip = Boolean(shot.clip);
    let prev = null;
    for (let t = shot.inMs; t < shot.outMs; t += 8) {
      const c = E4.directedCamera(tl, shot, isClip, t, true);
      assert.ok(Number.isFinite(c.z) && Number.isFinite(c.f));
      assert.ok(c.z >= 0.99 && c.z <= 1.2, `zoom ${c.z}`);
      if (prev) assert.ok(Math.abs(c.z - prev.z) < 0.02 && Math.abs(c.f - prev.f) < 0.12, `jump at ${t}: ${prev.z}->${c.z} ${prev.f}->${c.f}`);
      prev = c;
    }
  });
});
await test('frame-level fx start and end exactly at rest (no jump at q = 0 or 1) and move smoothly', () => {
  const rest = fx => assert.ok(Math.abs(fx.sc - 1) < 1e-9 && Math.abs(fx.dx) < 1e-9 && !(fx.cover && fx.cover.a > 1e-9) && !(fx.streak > 1e-9), JSON.stringify(fx));
  E4.TRANSITION_KINDS.forEach(k => { rest(E4.transitionFx(k, 0)); rest(E4.transitionFx(k, 1)); });
  ['whip', 'zoomPunch', 'clayPop', 'match', 'cut'].forEach(k => { rest(E4.accentFx(k, 0)); rest(E4.accentFx(k, 1)); });
  // Smooth: per 1/120 step, no scale or shift jump, except where the layers swap under a full cover.
  E4.TRANSITION_KINDS.forEach(k => {
    for (let i = 1; i <= 120; i += 1) {
      const a = E4.transitionFx(k, (i - 1) / 120); const b = E4.transitionFx(k, i / 120);
      const covered = (a.cover && a.cover.a >= 0.999) || (b.cover && b.cover.a >= 0.999) || (k === 'whip' && Math.abs(i / 120 - 0.5) < 0.01);
      if (!covered) assert.ok(Math.abs(b.sc - a.sc) < 0.05 && Math.abs(b.dx - a.dx) < 120, `${k} at ${i / 120}: ${a.sc}->${b.sc} ${a.dx}->${b.dx}`);
    }
  });
  ['whip', 'zoomPunch', 'clayPop'].forEach(k => { for (let i = 1; i <= 100; i += 1) { const a = E4.accentFx(k, (i - 1) / 100); const b = E4.accentFx(k, i / 100); assert.ok(Math.abs(b.sc - a.sc) < 0.006 && Math.abs(b.dx - a.dx) < 6, `${k} accent at ${i}`); } });
  assert.ok(E4.accentFx('clayPop', 0.3).sc < 1, 'the clay pop dips');
  assert.ok(Math.abs(E4.transitionFx('clayPop', 0.999).sc - 1) < 0.001, 'the clay pop ends on 1, no snap');
});
await test('speed ramp: the clip slows to 0.35x through the middle, its time never runs backwards, the preview rate matches', () => {
  assert.equal(E4.rampRate(0.5), 0.35);
  assert.equal(E4.rampRate(0), 1);
  assert.ok(Math.abs(E4.rampLoss(1000, 1000) - 292.5) < 1e-6);
  const plan = JSON.parse(JSON.stringify(REELS[id].plan));
  plan.chapters.forEach(c => c.beats.forEach(b => { b.camera = b.media && b.media.kind === 'clip' ? 'speedRamp' : 'push'; }));
  const tl = R.buildTimeline(plan, optsFor(id));
  const shot = tl.tracks.video.find(s => s.clip && tl.beats.some(b => b.cam === 'speedRamp' && b.inMs < s.outMs && b.outMs > s.inMs));
  assert.ok(shot, 'a clip shot under a speed-ramp beat');
  let prev = -1; let slow = false;
  for (let t = shot.inMs; t < shot.outMs; t += 10) {
    const x = E4.clipTime(shot, t, tl);
    const span = shot.clip.durSec - shot.clip.inSec;
    if (prev >= 0 && x >= prev) assert.ok(x - prev <= 0.0105, 'never faster than real time');
    if (prev >= 0 && x < prev) assert.ok(prev - x > span * 0.5, 'only a loop wraps back');
    const r = E4.clipRate(shot, t, tl);
    assert.ok(r >= 0.35 && r <= 1);
    if (r < 0.5) slow = true;
    prev = x;
  }
  assert.ok(slow, 'the ramp slows the clip');
  const times = E4.clipTimes(tl, shot.inMs + 50);
  assert.ok(times.every(c => typeof c.rate === 'number'));
});

console.log('Ready and performance');
await test('Ready needs clip time >= 40% or an honest reason', () => {
  const base = { beats: [{ id: 'b1', ok: true }], clipCount: 2, critic: { aiChecked: true, pass: true, score: 4 }, critical: 0, warnings: 0, gated: true, aiBuilt: true, requireAi: true };
  assert.equal(SB.readiness({ ...base, clipShare: 0.25 }).state, 'clipshare');
  assert.equal(SB.readiness({ ...base, clipShare: 0.25 }).ready, false);
  assert.ok(SB.readiness({ ...base, clipShare: 0.25 }).actions.includes('find-clips'));
  assert.equal(SB.readiness({ ...base, clipShare: 0.45 }).state, 'ready');
  const honest = SB.readiness({ ...base, clipShare: 0.2, clipShareReason: 'no clip search for NBA yet' });
  assert.equal(honest.state, 'ready');
  assert.ok(honest.checks.some(c => c.id === 'clipshare' && /no clip search for NBA/.test(c.label)));
  assert.equal(SB.readiness({ ...base }).state, 'ready', 'an old caller (no clipShare) is unchanged');
  assert.equal(SB.CLIP_SHARE_READY, D4.READY_CLIP_SHARE);
});
await test('performance: posted reels join their links and imported numbers by reel id; missing tables are soft', async () => {
  assert.equal(PERF.reelIdOf('reel-abc-123'), 'abc-123');
  assert.equal(PERF.reelIdOf('gen-abc'), '');
  const api = { url: 'https://x.supabase.co/rest/v1', headers: () => ({}) };
  const seen = [];
  const fetchImpl = async url => {
    seen.push(url);
    if (url.includes('frameup_post_links')) return new Response(JSON.stringify([{ task_id: 'reel-a', platform: 'instagram', url: 'https://instagram.com/reel/A' }, { task_id: 'reel-b', platform: 'instagram', url: 'https://instagram.com/reel/B' }, { task_id: 'reel-c', platform: 'x', url: 'https://x.com/1' }, { task_id: 'reel-d', platform: 'x', url: 'https://x.com/2' }]), { status: 200 });
    if (url.includes('frameup_post_results')) return new Response(JSON.stringify([{ task_id: 'reel-a', metrics: { views: '12,000' } }, { task_id: 'reel-b', metrics: { impressions: 900 } }, { task_id: 'reel-c', metrics: { views: 4000 } }, { task_id: 'reel-d', metrics: { views: 100 } }]), { status: 200 });
    return new Response('{"code":"PGRST205"}', { status: 404 });
  };
  const rows = [{ event: 'posted', reel_id: 'a', style: 'breakdown', after: { clipShare: 0.7, transitions: { whip: 2 } } }, { event: 'posted', reel_id: 'd', after: { clipShare: 0.1 } }];
  const perf = await PERF.loadPerformance({ api, since: '2026-11-01T00:00:00Z', rows, fetchImpl });
  assert.equal(perf.installed.social, false, 'the social table is a stub until it exists');
  const sum = PERF.performanceSummary(perf);
  assert.equal(sum.posted, 4);
  assert.equal(sum.withNumbers, 4);
  assert.equal(sum.best[0].reach, 12000);
  assert.equal(sum.best[0].edit.clipShare, 0.7);
  assert.equal(sum.weakest[sum.weakest.length - 1].reach, 100);
  const none = await PERF.loadPerformance({ api, since: '2026-11-01T00:00:00Z', rows: [], fetchImpl: async () => new Response('x', { status: 404 }) });
  assert.equal(PERF.performanceSummary(none), null);
});

console.log('hotfix 2026-12-01: the live director (messy output, timing, error codes)');
const NBA = 'Shai Gilgeous-Alexander dropped 40 on the Lakers last night. The Thunder are 18-2 and nobody is talking about it. SGA is shooting 54 percent from the field. Oklahoma City has the best net rating in the league. But here is the thing: they are doing it without Chet Holmgren. Thunder fans, is this the year?';
function messyReplies(script) {
  const sg = D4.segmentScript(script);
  const n = sg.length;
  return [
    { chapters: [{ headline: 'SGA *40*', beats: [{ start: 0, media: { kind: 'clip', subject: 'SGA' }, edit: 'whip' }] }, { headline: 'X', pace: 9, beats: [{ start: 1, edit: { transition: 'fade', camera: null, layout: 7, extra: true }, rehook: 12, module: { type: 'statTiles', tiles: 'no' } }, { start: 2, media: null, edit: [], extra: 1 }] }], close: 'x', treatment: 'y', unknownKey: { a: 1 } },
    { chapters: [{ beats: [{ start: '0', media: { kind: 'video' }, rehook: { text: 'BUT' } }, { start: 3, edit: { transition: 'slab', camera: 'speedRamp', layout: 'split' } }, { start: 99 }, { start: -1 }, { start: 'x' }] }], close: { options: 'a' } },
    { chapters: 'nope' },
    { chapters: [{ headline: null, pace: 'fast', beats: null }, null, 7, { beats: [null, 'beat', { start: 4, edit: { transition: 'whip', camera: 'punchIn', layout: 'full' }, module: { type: 'bars' } }] }] },
    {},
    { title: 5, team: { name: 'x' }, treatment: { format: 'tiktok', pace: 'warp', recipe: 9 }, chapters: Array.from({ length: 12 }, (_, i) => ({ headline: `H ${i}`, beats: Array.from({ length: 5 }, (_, j) => ({ start: Math.min(n - 1, i * 2 + j), edit: { transition: ['zoomPunch', 'nope', null][j % 3], camera: ['pull', 7, 'panToFace'][j % 3] }, media: { kind: ['clip', 'photo', 'none', 'cards', 'presser'][j], subject: { name: ['Lakers', 'Shai Gilgeous-Alexander', '', null, 'Nobody'][j] }, cards: [{ name: 'Chet Holmgren' }, null] } })) })), close: { prompt: 7, options: [null, { text: 'NO' }, 'YES'] }, scriptNotes: 'x' },
  ];
}
await test('messy model output (missing / unknown / extra fields, wrong beat counts) never throws through validateV4 + directEdits', () => {
  [[NBA, 'nba'], [SCRIPT, 'nfl']].forEach(([script]) => {
    const r = D4.readV4({ script, topic: '' });
    messyReplies(script).forEach((reply, i) => {
      [null, { pick: D4.pickTreatment(script), variant: 0 }].forEach(auto => {
        let out;
        assert.doesNotThrow(() => { out = D4.validateV4(reply, { script, read: r, auto }); }, `reply ${i} auto ${Boolean(auto)}`);
        out.plan.chapters.flatMap(c => c.beats).forEach(b => {
          if (b.transition) assert.ok(D4.TRANSITION_KINDS.includes(b.transition), `${i}: ${b.transition}`);
          if (b.camera) assert.ok(D4.CAMERA_MOVES.includes(b.camera), `${i}: ${b.camera}`);
          if (b.layout) assert.ok(['full', 'split'].includes(b.layout));
        });
        out.plan.chapters.forEach(c => { if (c.pace) assert.ok(D4.PACES.includes(c.pace)); });
        if (out.plan.chapters.length) assert.equal(allVo(out.plan), D4.normScript(script), `reply ${i}: the script word for word`);
      });
    });
  });
});
await test('the director call is sized so the Gateway never skips Opus for lack of time (any script length)', () => {
  const ch = gateway.modelChain({ feature: 'reels-director', legacyModel: 'anthropic/claude-opus-5.5' }).chain;
  assert.equal(ch[0].model, 'anthropic/claude-opus-5.5');
  [2, 6, 12, 24, 48].forEach(n => {
    const c = D4.directorCall(n);
    const need = ch.map(s => gateway.expectedMs(s.model, c.maxTokens));
    const slice = c.timeoutMs - Math.max(need[need.length - 1], 0.25 * c.timeoutMs);
    assert.ok(slice >= need[0], `${n} segments: Opus needs ${need[0]} ms, gets ${slice}`);
    assert.ok(c.maxTokens >= 5000 && c.maxTokens <= 9000);
  });
  [['reels-critique', D4.CRITIC_CALL], ['reels-script-draft', D4.DRAFT_CALL]].forEach(([feature, c]) => {
    const chain = gateway.modelChain({ feature, legacyModel: 'anthropic/claude-opus-5.5' }).chain;
    const need = chain.map(s => gateway.expectedMs(s.model, c.maxTokens));
    const slice = c.timeoutMs - Math.max(need[need.length - 1], 0.25 * c.timeoutMs);
    assert.equal(chain[0].model, 'anthropic/claude-opus-5.5', feature);
    assert.ok(slice >= need[0], `${feature}: Opus needs ${need[0]} ms, gets ${slice}`);
  });
  assert.ok(2 * D4.CRITIC_CALL.timeoutMs <= 150000, 'the critic and its repair fit the page\'s 150 s wait');
  assert.ok(D4.DIRECTOR_BUDGET_MS - D4.DIRECTOR_CALL.timeoutMs >= 60000, 'time left for one repair turn');
  assert.ok(D4.DIRECTOR_BUDGET_MS < 300000, 'inside the function\'s maxDuration');
});
await test('runDirectorV4: messy JSON still makes an AI plan; a failure reports a safe error code in debug', async () => {
  let calls = mockAi([messyReplies(NBA)[0], messyReplies(NBA)[5]]);
  const ok = await D4.runDirectorV4({ script: NBA, auto: true });
  restore();
  assert.notEqual(ok.source, 'code', JSON.stringify(ok.debug));
  assert.ok(calls.length <= 2);
  assert.ok(ok.debug.maxTokens >= 5000);
  const boom = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  gateway.aiText = async () => { throw boom; };
  const bad = await D4.runDirectorV4({ script: NBA, auto: true });
  restore();
  assert.equal(bad.source, 'code');
  assert.equal(bad.reason, 'error');
  assert.equal(bad.debug.error, 'timeout');
  assert.equal(D4.errorCode(Object.assign(new Error('AI request failed: 529'), { status: 529 })), 'http-529');
  assert.equal(D4.errorCode(new Error('The AI reply was cut off.')), 'cutoff');
  calls = mockAi(['not json at all', 'still not json']);
  const weak = await D4.runDirectorV4({ script: NBA, auto: true });
  restore();
  assert.equal(weak.reason, 'weak');
  assert.equal(weak.debug.weak, 'no-valid-json');
});

await test('hotfix 2: Opus gets at most 75 s and Sonnet always keeps a real slice (>= 55 s) in the same call', async () => {
  const ch = gateway.modelChain({ feature: 'reels-director', legacyModel: 'anthropic/claude-opus-5.5' });
  assert.equal(ch.routed.route.latencyMs, 75000);
  const c = D4.directorCall(7);
  assert.equal(c.effort, 'low', 'Opus 5.5 always thinks; low effort keeps a plan inside its slice');
  let t = 0;
  const slices = [];
  const out = await gateway.runChain({
    chain: ch.chain, timeoutMs: c.timeoutMs, latencyMs: ch.routed.route.latencyMs, needMs: step => gateway.expectedMs(step.model, c.maxTokens), now: () => t,
    attempt: async (step, slice) => { slices.push([step.model, slice]); if (/opus/.test(step.model)) { t += slice; throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); } t += 20000; return { text: '{}' }; },
  });
  assert.equal(out.step.model, 'anthropic/claude-sonnet-5.5');
  assert.ok(slices[0][1] <= 75000, `Opus slice ${slices[0][1]}`);
  assert.ok(slices[1][1] >= 55000, `Sonnet slice ${slices[1][1]}`);
  assert.ok(t <= 100000, `answered by ${t} ms`);
});
await test('hotfix 2: slow Opus (timeout) + fast Sonnet through the real Gateway call = a director plan, not the code plan; debug lists each attempt', async () => {
  const segsN = D4.segmentScript(NBA);
  const plan = { title: 'Thunder', team: 'Oklahoma City Thunder', treatment: { summary: 'A hot start told in parts.', recipe: 'breakdown', skin: 'clean', marker: 'numbered', pace: 'fast', format: 'hype' },
    chapters: [{ headline: 'SGA DROPPED *40*', beats: [{ start: 0, media: { kind: 'clip', subject: { type: 'player', name: 'Shai Gilgeous-Alexander' } }, module: { type: 'statTiles', tiles: [{ value: '40', label: 'POINTS' }] } }] },
      { label: 'THE RUN', headline: 'THE THUNDER ARE *18-2*', beats: segsN.slice(1).map((_, i) => ({ start: i + 1, media: { kind: 'clip', subject: { type: 'team', name: 'Oklahoma City Thunder' } }, edit: { camera: 'push' } })) }],
    close: { options: [{ text: 'THIS IS THE YEAR' }, { text: 'NOT YET' }] } };
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push(body.model);
    if (/opus/.test(body.model)) throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(plan) }], stop_reason: 'end_turn', usage: { input_tokens: 8000, output_tokens: 1500 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const t0 = Date.now();
  let out;
  try { out = await D4.runDirectorV4({ script: NBA, auto: true, sport: 'nba', track: { email: 'qa@example.com', token: 't' } }); } finally { globalThis.fetch = realFetch; }
  assert.ok(Date.now() - t0 < 5000);
  assert.ok(['director', 'director-repaired'].includes(out.source), `${out.source} ${out.reason} ${JSON.stringify(out.debug)}`);
  assert.match(out.model, /sonnet/);
  assert.equal(seen[0], 'anthropic/claude-opus-5.5', 'Opus is tried first');
  assert.ok(out.debug.attempts.some(a => /opus/.test(a.model) && a.outcome === 'timeout'), JSON.stringify(out.debug.attempts));
  assert.ok(out.debug.attempts.some(a => /sonnet/.test(a.model) && a.outcome === 'ok'));
  assert.equal(allVo(out.plan), D4.normScript(NBA));
});
await test('hotfix 2: when every model fails, debug still lists the attempts', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); };
  let out;
  try { out = await D4.runDirectorV4({ script: NBA, auto: true, sport: 'nba', track: { email: 'qa@example.com', token: 't' } }); } finally { globalThis.fetch = realFetch; }
  assert.equal(out.source, 'code');
  assert.equal(out.debug.error, 'timeout');
  assert.deepEqual(out.debug.attempts.map(a => [a.model, a.outcome]), [['claude-opus-5.5', 'timeout'], ['claude-sonnet-5.5', 'timeout']]);
});

console.log(`\n${passed} DIRECTOR lane tests passed.`);
