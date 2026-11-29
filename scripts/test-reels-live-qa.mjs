#!/usr/bin/env node
// Reels Studio live-QA fixes (2026-11-30). Every case is a real report from
// the live site, mocked here (no network, no AI):
//   1. Find clips hung on "Finding clips…" for 5+ minutes: every step of the
//      client sourcing chain has a deadline and the run always ends.
//   2. "Ready · 90 s" next to "4 to fix": one readiness verdict; Ready only
//      when the AI review has nothing open; clips the review flags as the
//      wrong subject never count as confirmed.
//   3. Free mode said "Ready to post · all checks pass": a code-laid-out reel,
//      a failed voice, or a critic that did not run / did not pass is never
//      Ready, and the page offers what clears it (Rebuild with AI, Retry voice).
//   4. Generic team posts labelled with the coach's name and "Checked: right
//      subject and moment": unjudged clips say so, team footage is labelled as
//      the team, and a team-key library row never confirms a person.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../reel-clips.js');
const SB = require('../reel-storyboard.js');
const FLOW = require('../reel-flow.js');
const RS = require('../reel-sourcing.js');
const SRV = require('../netlify/functions/_reel-sourcing.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✅ ${name}`); } catch (error) { console.error(`❌ ${name}\n   ${error.stack}`); process.exitCode = 1; }
}
const never = () => new Promise(() => {});
const clip = (id, text, extra = {}) => ({ url: `https://x.com/i/status/${id}`, text, handle: 'steelers', source: 'official', variants: [{ url: `https://video.twimg.com/${id}.mp4`, bitrate: 832000, contentType: 'video/mp4' }], durationMs: 9000, ...extra });
const MCCARTHY = { type: 'player', name: 'Mike McCarthy', team: 'Pittsburgh Steelers', key: 'mike mccarthy' };

// ─── 1. Find clips never hangs ───────────────────────────────────────────
await test('1a. a clip download that never answers ends as a timeout (no endless wait)', async () => {
  RS._test.LIMIT_MS.direct = 40;
  RS._test.LIMIT_MS.proxyChunk = 40;
  const t0 = Date.now();
  const out = await RS._test.fetchClipFile('https://video.twimg.com/a.mp4', { fetchImpl: never, proxy: never });
  assert.ok(Date.now() - t0 < 1500, 'returns quickly');
  assert.ok(out.error, `an error, not a hang (${JSON.stringify(out)})`);
});

await test('1b. mediaFor: scene-media that never answers, a clip that never loads and a sampler that never returns all end; the result comes back', async () => {
  RS._test.reset();
  Object.assign(RS._test.LIMIT_MS, { sceneMedia: 60, load: 40, sample: 40, judge: 60 });
  const plan = { v: 4, esStyle: 'hotseat', title: 'McCarthy', chapters: [{ id: 'c1', headline: 'THE *SEAT*', beats: [{ id: 'b1', vo: 'Mike McCarthy is out of answers.', media: { kind: 'clip', subject: MCCARTHY } }] }] };
  let t0 = Date.now();
  let out = await RS.mediaFor(plan, 'hotseat', { api: async body => (body.mode === 'scene-media' ? never() : { ok: true }) });
  assert.ok(Date.now() - t0 < 2000);
  assert.match(out.notes.join(' '), /too long/i, 'the person is told');
  // Scene-media answers; the clip never loads / never samples.
  const beats = [{ beatId: 'b1', wants: 'clip', kind: 'clip', subject: MCCARTHY, clips: [clip('1', 'Steelers practice')], photos: [], teamPhotos: [] }];
  const scene = { ok: true, esStyle: 'hotseat', subjects: [{ key: MCCARTHY.key, label: MCCARTHY.name, type: 'player', team: MCCARTHY.team }], judge: { ready: true, maxClips: 24, perCall: 4, maxUsdPerReel: 0.4 }, beats, judgeQueue: [{ url: beats[0].clips[0].url, beatIds: ['b1'], keys: [] }], cost: 0 };
  RS._test.reset();
  t0 = Date.now();
  out = await RS.mediaFor(plan, 'hotseat', { api: async body => (body.mode === 'scene-media' ? scene : { ok: true }), loadVideo: never });
  assert.ok(Date.now() - t0 < 2000, 'a clip that never loads does not hold the run');
  assert.ok(out.beats.b1, 'every scene still gets an answer');
  RS._test.reset();
  out = await RS.mediaFor(plan, 'hotseat', { api: async body => (body.mode === 'scene-media' ? scene : body.mode === 'clip-judge' ? never() : { ok: true }), loadVideo: async () => ({}), sampleClip: never });
  assert.ok(out.beats.b1);
  RS._test.reset();
  out = await RS.mediaFor(plan, 'hotseat', { api: async body => (body.mode === 'scene-media' ? scene : body.mode === 'clip-judge' ? never() : { ok: true }), loadVideo: async () => ({}), sampleClip: async () => ({ samples: [{ t: 1, motion: 0.5 }], frames: ['data:image/jpeg;base64,AA'], times: [1] }) });
  assert.equal(out.judgeFailed, true, 'a judge that never answers counts as failed; the run ends');
});

await test('1c. the page: Find clips has one state (running / done / failed), a whole-run deadline, Retry, and resets every button it touched', async () => {
  const src = require('node:fs').readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('async function findClips()'), src.indexOf('function rebuildWithAi()'));
  assert.match(body, /timeLimit\(fillVisuals\(/, 'the whole run has a deadline');
  assert.match(body, /finally \{[\s\S]*state\.clipsRun = failed \?[\s\S]*paintFindClips\(\)/, 'the buttons are repainted whatever happens');
  assert.match(body, /action: \{ label: 'Retry', run: \(\) => findClips\(\) \}/, 'Retry on failure');
  assert.match(body, /state\.srcRun = /, 'a stopped run cannot land late');
  assert.match(src, /function paintFindClips\(\)[\s\S]*querySelectorAll\('\[data-find-clips\]'\)[\s\S]*b\.disabled = running/, 'the header button is re-enabled too (it stayed "Finding clips…" forever)');
  assert.match(src, /const API_TIMEOUT_MS = \{[^}]*'scene-media'[^}]*'clip-judge'/, 'every server call has a deadline');
  assert.match(src, /'seeked'[^\n]*clearTimeout|setTimeout\(r, 3000\)/, 'the poster seek cannot wait forever');
});

// ─── 2. One source of truth for Ready ────────────────────────────────────
const okBeats = [{ id: 'b1', ok: true }, { id: 'b2', ok: true }];
const criticPass = { pass: true, score: 4.6, aiChecked: true };
await test('2a. open AI review findings: never Ready; the header line says the same as the badge', () => {
  const rd = SB.readiness({ beats: okBeats, clipCount: 5, critic: criticPass, critical: 0, warnings: 0, requireAi: true, aiBuilt: true, reviewOpen: 4 });
  assert.equal(rd.ready, false);
  assert.equal(rd.state, 'fix');
  assert.equal(rd.label, '4 to fix before posting');
  const line = FLOW.statusLine({ critical: 0, warnings: 0, seconds: 90, usd: 0, label: rd.ready ? '' : rd.label, ready: rd.ready });
  assert.ok(!/^Ready/.test(line) && !/all checks pass/.test(line), line);
  assert.match(line, /^4 to fix before posting · 90 s/);
  const ok = SB.readiness({ beats: okBeats, clipCount: 1, critic: criticPass, requireAi: true, aiBuilt: true, reviewOpen: 0 });
  assert.equal(ok.ready, true);
  assert.match(FLOW.statusLine({ seconds: 90, usd: 0, ready: true }), /^Ready · 90 s/);
});

await test('2b. clips the review flags as the wrong subject do not count as confirmed', () => {
  const rd = SB.readiness({ beats: okBeats, clipCount: 0, flagged: 5, critic: criticPass, requireAi: true, aiBuilt: true });
  assert.equal(rd.state, 'clips');
  assert.ok(rd.checks.find(c => c.id === 'clips').label.includes('flagged'), rd.checks.find(c => c.id === 'clips').label);
  const src = require('node:fs').readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  assert.match(src, /const clipCount = \(\) => [^\n]*a\.confirmed !== false && !a\.reviewFlag/, 'the page counts confirmed, unflagged clips');
  assert.match(src, /function markReviewFlags\(\)[\s\S]*i\.kind === 'media'/, 'open media findings flag the clip');
  assert.match(src.slice(src.indexOf('async function findClips()')), /runReview\(\)/, 'Find clips sends new clips through the AI review');
});

await test('2c. picks: only an AI judge check of the scene\'s own subject is a confirmed clip', () => {
  assert.equal(C.isConfirmedPick({ kind: 'clip', gate: 'judge' }), true);
  assert.equal(C.isConfirmedPick({ kind: 'clip', gate: 'library' }), true);
  assert.equal(C.isConfirmedPick({ kind: 'clip', gate: 'team', aiChecked: true }), false);
  assert.equal(C.isConfirmedPick({ kind: 'clip', gate: 'text' }), false);
});

// ─── 3. Free mode, failed voice, critic under the bar: never Ready ───────
await test('3a. a reel laid out by code (free mode / AI paused) is never Ready; it offers Rebuild with AI', () => {
  const rd = SB.readiness({ beats: okBeats, clipCount: 3, critic: { pass: true, score: 4.83, aiChecked: false }, requireAi: true, aiBuilt: false });
  assert.equal(rd.ready, false);
  assert.equal(rd.state, 'free');
  assert.match(rd.label, /without AI/i);
  assert.ok(rd.actions.includes('rebuild-ai'));
  assert.ok(rd.checks.some(c => c.id === 'ai' && !c.ok));
  const line = FLOW.statusLine({ seconds: 90, usd: 0, label: rd.label, ready: false });
  assert.ok(!/all checks pass/.test(line) && !/^Ready/.test(line), line);
});

await test('3b. the voice failed (captions only): never Ready; it offers Retry the voice', () => {
  const rd = SB.readiness({ beats: okBeats, clipCount: 3, critic: criticPass, requireAi: true, aiBuilt: true, voiceFailed: true });
  assert.equal(rd.state, 'voice');
  assert.equal(rd.ready, false);
  assert.ok(rd.actions.includes('retry-voice'));
});

await test('3c. a critic that only ran its code checks (AI capped) is not a pass; a failed critic is not Ready; scores read /5, not /10', () => {
  let rd = SB.readiness({ beats: okBeats, clipCount: 3, critic: { pass: true, score: 4.83, aiChecked: false }, requireAi: true, aiBuilt: true });
  assert.equal(rd.state, 'unchecked');
  assert.equal(rd.ready, false);
  assert.ok(rd.actions.includes('recheck'));
  rd = SB.readiness({ beats: okBeats, clipCount: 3, critic: { pass: false, score: 2.6, aiChecked: true }, requireAi: true, aiBuilt: true });
  assert.equal(rd.state, 'critic');
  rd = SB.readiness({ beats: okBeats, clipCount: 3, critic: criticPass, requireAi: true, aiBuilt: true });
  assert.equal(rd.ready, true);
  const label = rd.checks.find(c => c.id === 'critic').label;
  assert.match(label, /4\.6\/5/);
  assert.ok(!/\/10/.test(label));
  // AI is not set up on the site at all: the old rules (no AI check to wait for).
  assert.equal(SB.readiness({ beats: okBeats, clipCount: 1, critic: null, requireAi: false }).ready, true);
});

// ─── 4. Honest labels ────────────────────────────────────────────────────
await test('4a. a team-key library row on a person\'s scene is TEAM footage: labelled with the team, AI-checked for the team only, never confirmed for the person', () => {
  const steelers = clip('101', 'Steelers practice day', { confirmed: { relevance: 9, moment: null, key: 'team:pittsburgh steelers', kind: 'clip' } });
  const picks = C.gatedPicks([{ beatId: 'b1', wants: 'clip', kind: 'clip', subject: MCCARTHY, clips: [steelers], photos: [], teamPhotos: [] }], { judgeAvailable: true });
  const p = picks.b1;
  assert.equal(p.kind, 'clip');
  assert.equal(p.gate, 'team');
  assert.equal(p.label, 'PITTSBURGH STEELERS');
  assert.equal(C.isConfirmedPick(p), false);
  assert.match(p.why, /team footage, not Mike McCarthy/);
  // A person-key row still confirms the person.
  const own = clip('102', 'McCarthy at the podium', { confirmed: { relevance: 9, key: 'player:mike mccarthy', kind: 'clip' } });
  assert.equal(C.gatedPicks([{ beatId: 'b1', wants: 'clip', kind: 'clip', subject: MCCARTHY, clips: [own], photos: [], teamPhotos: [] }], { judgeAvailable: true }).b1.gate, 'library');
});

await test('4b. caption-only matches (judge down) say "not checked by AI"; team captions are team footage', () => {
  const teamPost = clip('103', 'Pittsburgh Steelers practice', { teams: ['Pittsburgh Steelers'], subjectHit: false });
  const p = C.gatedPicks([{ beatId: 'b1', wants: 'clip', kind: 'clip', subject: MCCARTHY, clips: [teamPost], photos: [], teamPhotos: [] }], { judgeAvailable: false }).b1;
  if (p.kind === 'clip') {
    assert.equal(p.gate, 'team');
    assert.equal(p.aiChecked, false);
    assert.match(C.clipStatus(p, 'Mike McCarthy').text, /^Team clip, not Mike McCarthy \(Pittsburgh Steelers\) · not checked by AI$/);
  }
  assert.equal(C.clipStatus({ gate: 'text' }, 'Mike McCarthy').text, 'Not checked by AI: its post names Mike McCarthy');
  assert.equal(C.clipStatus({ gate: 'judge' }, 'Aaron Rodgers').text, 'Checked by AI: shows Aaron Rodgers');
  assert.equal(C.clipStatus({ gate: 'team', team: 'Pittsburgh Steelers', aiChecked: true }, 'Mike McCarthy').tone, 'warn');
});

await test('4c. the page labels a team clip with the team (never the person) and the scene editor shows the honest status', () => {
  const src = require('node:fs').readFileSync(new URL('../reel-maker.js', import.meta.url), 'utf8');
  assert.match(src, /const teamName = pick\.gate === 'team' \?/);
  assert.match(src, /label: String\(pick\.label \|\| teamName\)\.toUpperCase\(\)/);
  const sb = require('node:fs').readFileSync(new URL('../reel-storyboard.js', import.meta.url), 'utf8');
  assert.match(sb, /function clipStatusHtml\(a\)[\s\S]*AI review: [\s\S]*clipStatus\(/);
  assert.match(sb, /const verified = Boolean\(asset && asset\.verified\) && !\(clip && \(asset\.confirmed === false \|\| asset\.reviewFlag\)\)/, 'no check mark on unconfirmed or flagged clips');
});

await test('4d. server: a team-key library row is judged for the person (not skipped) and its pick carries the team label; the review tells the model what kind of clip it is', async () => {
  const picks = { b1: { kind: 'clip', gate: 'team', team: 'Pittsburgh Steelers', relevance: 8, note: 'practice' } };
  const plan = { beats: [{ id: 'b1', kind: 'hook', text: 'THE SEAT', vo: 'Mike McCarthy is out of answers.', subject: MCCARTHY, block: { type: 'hook' } }, { id: 'b2', kind: 'point', text: 'X', vo: 'Y', block: { type: 'statement' } }] };
  const reviewed = SRV.codeReview(plan, { picks, corpus: '', style: 'hotseat' });
  assert.ok(!reviewed.issues.some(i => i.beatId === 'b1' && i.kind === 'media' && i.severity === 'critical'), 'honest team footage is not auto-repicked as "not confirmed"');
  assert.match(SRV.reviewRequest(plan, picks, ''), /TEAM FOOTAGE of Pittsburgh Steelers, not the person/);
});

// ─── 5. The Hot Seat look, even in the code path ─────────────────────────
const D = require('../netlify/functions/_reel-director4.js');
const HOT = 'Mike McCarthy is on the hot seat in Pittsburgh. The Steelers are 4 and 7 after losing to Cleveland on Sunday. After the game he said "We have to coach better, and that starts with me." Since 2023 the Steelers have missed the playoffs twice. In 2024 they lost in the wild card round. Art Rooney has never fired a head coach mid-season. Steelers fans, your call: fire McCarthy now, or let him finish the year?';
await test('5a. code path (free mode): Hot Seat opens in a press window, a quote is a presser with the words on screen, named years fill a timeline, the vote is the script\'s own question', () => {
  const p = D.scriptToV4(HOT, { esStyle: 'hotseat', length: 'full' });
  const beats = p.chapters.flatMap(c => c.beats);
  assert.equal(D.voMatchesScript(p), true, 'the script stays word for word');
  assert.equal(beats[0].media.kind, 'presser');
  assert.equal(beats[0].media.subject.name, 'Mike McCarthy');
  const q = beats.find(b => b.module && b.module.type === 'quote');
  assert.ok(q, 'the quote is on screen');
  assert.equal(q.module.text, 'We have to coach better, and that starts with me.');
  assert.equal(q.media.kind, 'presser');
  const tl = beats.filter(b => b.module && b.module.type === 'timeline');
  assert.ok(tl.length >= 2, 'a timeline across the chapter');
  assert.deepEqual(tl[0].module.slots.map(s => s.label), ['2023', '2024']);
  assert.deepEqual(tl[0].module.slots.map(s => s.filled), [true, false], 'it fills in');
  assert.deepEqual(tl[tl.length - 1].module.slots.map(s => s.filled), [true, true]);
  assert.equal(p.close.kind, 'yourCall');
  assert.equal(p.close.prompt, 'STEELERS FANS: YOUR CALL');
  assert.deepEqual(p.close.options.map(o => o.text), ['FIRE MCCARTHY NOW', 'LET HIM FINISH']);
});

await test('5b. AI path: a Hot Seat plan with no presser or timeline gets a repair note, and code fills in only what is missing', () => {
  const read = D.readV4({ script: HOT });
  const segs = D.segmentScript(HOT);
  const reply = { chapters: [{ headline: 'MCCARTHY ON THE *HOT SEAT*', beats: [{ start: 0, media: { kind: 'clip', subject: { type: 'team', name: 'Pittsburgh Steelers' } } }] }, { label: 'THE RECORD', headline: 'THE *RECORD*', beats: segs.slice(1).map((s, i) => ({ start: i + 1, media: { kind: 'clip', subject: { type: 'player', name: 'Mike McCarthy' } } })) }], close: { prompt: 'STEELERS FANS: YOUR CALL', options: [{ text: 'AGREE' }, { text: 'DISAGREE' }] } };
  const v = D.validateV4(reply, { script: HOT, read, esStyle: 'hotseat', length: 'full' });
  assert.ok(v.problems.some(x => /no beat is a press conference/.test(x)));
  assert.ok(v.problems.some(x => /timeline/.test(x)));
  const beats = v.plan.chapters.flatMap(c => c.beats);
  assert.ok(beats.some(b => b.media.kind === 'presser'), 'press windows filled in');
  assert.ok(beats.some(b => b.module && b.module.type === 'timeline'), 'timeline filled in');
  assert.deepEqual(v.plan.close.options.map(o => o.text), ['FIRE MCCARTHY NOW', 'LET HIM FINISH'], 'the generic vote is replaced by the script\'s question');
  // A plan that already has them is left alone.
  const good = structuredClone(reply);
  good.chapters[0].beats[0].media = { kind: 'presser', subject: { type: 'player', name: 'Mike McCarthy' } };
  good.close.options = [{ text: 'FIRE HIM' }, { text: 'ONE MORE YEAR' }];
  const v2 = D.validateV4(good, { script: HOT, read, esStyle: 'hotseat', length: 'full' });
  assert.ok(!v2.problems.some(x => /press conference/.test(x)));
  assert.deepEqual(v2.plan.close.options.map(o => o.text), ['FIRE HIM', 'ONE MORE YEAR'], 'the AI\'s own vote is kept');
});

console.log(`\n${passed} Reels live-QA tests passed.`);
