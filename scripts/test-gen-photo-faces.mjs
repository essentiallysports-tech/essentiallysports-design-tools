// gen-photo (2026-12-01): faces are never cut or covered. The owner's card 3
// (Lifestyle editorial) cropped Serena's face out of a trophy lift and put the
// inset photo over it. Covers:
//   - the vision check (same call) returns a face box and an arms-up flag;
//   - the face box and flag reach the renderer (gen-imagery, the composer);
//   - an arms-up photo with only a box is unframed (its box top is the trophy);
//   - coverRect keeps the face, with 8% headroom, inside the slot's safe part
//     and clear of keep-out rects, for random faces and slots (never cut);
//   - no framing: a centred crop at 0.35; unframed photos only in full-bleed
//     portrait slots (a framed photo takes the slot, else the design is dropped);
//   - Lifestyle editorial: the inset goes on the side away from the face;
//   - planFaces re-crops round measured text, slides a foot-anchored photo,
//     or drops an optional inset; faceCheck reports cut / covered faces;
//   - the judge scores a cut or covered face 1 and swaps the photo; the
//     image-framing guideline is a must.
// Pure Node: no Chrome, no network, no AI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fixturePhoto, PHOTO_FIXTURES, TRUE_FACE } from './_qa-photo-fixtures.mjs';

const require = createRequire(import.meta.url);
const C = require('../frameup-compose.js');
const V = require('../netlify/functions/_photo-verify.js');
const IM = require('../netlify/functions/_imagery.js');
const COMP = require('../netlify/functions/_composer.js');
const G = require('../es-guidelines.js');
const { coverRect, framingOf, focusOf, framedOnCanvas, planFaces, faceCheck, photoOpts, photoSafety, isFramed } = C._framing;

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1; };
const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a, b, e = 1) => a.x >= b.x - e && a.y >= b.y - e && a.x + a.w <= b.x + b.w + e && a.y + a.h <= b.y + b.h + e;
// The face on the canvas from the real (ground truth) face, through the crop.
function trueFaceOn(id, slot, crop) {
  const t = TRUE_FACE[id];
  const k = slot.w / crop.sw;
  return { x: slot.x + (t.x - crop.sx) * k, y: slot.y + (t.y - crop.sy) * (slot.h / crop.sh), w: t.w * k, h: t.h * (slot.h / crop.sh) };
}

// ── 1. The vision check asks for the face box and the arms-up flag (same call) ──
{
  const prompt = V.verifyPrompt({ kind: 'person', name: 'Serena Williams' }, [{ sourceUrl: 'x' }]);
  ok(/"face": \[x, y, w, h\]/.test(prompt) && /"overhead": true/.test(prompt), 'the prompt asks for the face box and the overhead flag');
  ok(/never used to tell who it is/.test(prompt), 'the face box is a position only');
  const row = V._test.normalizeRow({ match: 'yes', main: true, people: 1, box: [0.23, 0.04, 0.53, 0.96], head: [0.5, 0.42], face: [0.41, 0.35, 0.18, 0.13], overhead: true, quality: 4 });
  assert.deepEqual(row.faceBox, { x: 0.41, y: 0.35, w: 0.18, h: 0.13 }); n += 1;
  ok(row.overhead === true, 'overhead kept');
  ok(V._test.normalizeRow({ box: [0.2, 0.1, 0.3, 0.3], face: [0.7, 0.7, 0.1, 0.1] }).faceBox === null, 'a face outside the subject box is dropped');
  ok(V._test.normalizeRow({ face: [0.1, 0.1, 0.8, 0.8] }).faceBox === null, 'a "face" the size of the frame is dropped');
  ok(V._test.normalizeRow({ box: [0.2, 0.1, 0.6, 0.9], head: [0.3, 0.2], face: [0.6, 0.6, 0.1, 0.1] }).faceBox === null, 'a face far from the head point is dropped');
  ok(V._test.normalizeRow({ overhead: 'yes' }).overhead === false, 'overhead must be true');
  // Same call: still one aiText call; the reply room grew for the two fields.
  const src = fs.readFileSync(new URL('../netlify/functions/_photo-verify.js', import.meta.url), 'utf8');
  ok((src.match(/gateway\.aiText\(/g) || []).length === 1 && /maxTokens: 2000/.test(src), 'one vision call, 2000 tokens');
  // decide() carries them.
  const ev = V.evidence({ title: 'Serena Williams lifts the trophy', caption: '', sourceUrl: 'https://x/serena.jpg', source: 'es-media' }, { name: 'Serena Williams', kind: 'person' });
  const d = V.decide({ title: 'Serena Williams lifts the trophy' }, { name: 'Serena Williams', kind: 'person' }, ev, row, {});
  ok(d.faceBox && d.overhead === true, 'decide keeps the face box and the flag');
}

// ── 2. They reach the renderer: gen-imagery's contract, the composer, focusOf ──
{
  const p = IM.contractPhoto({ url: 'u', kind: 'action', focus: { x: 0.2, y: 0.04, w: 0.6, h: 0.96 }, focal: { x: 0.5, y: 0.42 }, faceBox: { x: 0.41, y: 0.35, w: 0.18, h: 0.13 }, overhead: true });
  ok(p.faceBox && p.overhead === true, 'contractPhoto passes faceBox and overhead');
  const read = COMP.readCreative('Serena Williams lifts the Australian Open trophy for her 23rd Grand Slam title.\nSport: Tennis', {});
  const story = read.stories?.[0]?.id || 's1';
  let input = null;
  try { input = COMP.inputsFor({ story, archetype: 'editorial-feature', headline: 'SERENA LIFTS NUMBER 23', photo: { src: '/a.jpg', ...fixturePhoto('trophy-face') }, photos: [{ src: '/b.jpg', ...fixturePhoto('inset') }] }, read, {}); } catch (e) { input = null; }
  ok(input && input.photo?.faceBox && input.photo.overhead === true, 'the composer keeps faceBox / overhead on the design input');
  const f = focusOf(input.photo);
  ok(f.face && f.over === true && f.hx === 0.5, 'focusOf folds the face box and the flag into focus');
  // An arms-up photo with only a box: the box top is the trophy, so unknown.
  const boxOnly = framingOf(focusOf(fixturePhoto('trophy-box')));
  ok(boxOnly.unknown === true && !boxOnly.head && !isFramed(focusOf(fixturePhoto('trophy-box'))), 'arms-up + box only = unframed');
  // A face box alone gives the head (its centre).
  const fb = framingOf({ face: { x: 0.4, y: 0.3, w: 0.2, h: 0.1 } });
  ok(Math.abs(fb.head.x - 0.5) < 1e-9 && Math.abs(fb.head.y - 0.35) < 1e-9, 'face centre is the head');
  // gen-imagery never estimates the head from the box top of an arms-up photo.
  const src = fs.readFileSync(new URL('../netlify/functions/_imagery.js', import.meta.url), 'utf8');
  ok(/focus && !overhead \?/.test(src), 'no box-top head estimate when overhead');
}

// ── 3. The audit's case: 800 x 1200 portrait, face at 42%, into the 1080 x 810 editorial slot ──
{
  const slot = { x: 0, y: 0, w: 1080, h: 810 };
  const inset = { x: 730, y: 610, w: 300, h: 360 };
  const focus = { x: 0.2, y: 0.04, w: 0.6, h: 0.96, hx: 0.5, hy: 0.42, face: { x: 0.42, y: 0.36, w: 0.16, h: 0.12 }, over: true };
  const layer = { ...slot, focus, keepOut: [inset] };
  const crop = coverRect(800, 1200, 1080, 810, focus, 1, photoOpts(layer, slot));
  const at = framedOnCanvas(800, 1200, slot, crop, focus);
  ok(crop.faceFit === 'ok', `face fits (${crop.faceFit})`);
  ok(inside(at.face, slot) && !meets(at.face, inset), `face in the slot and clear of the inset (${JSON.stringify(at.face)})`);
  ok(at.face.y >= 0.08 * 810 - 1, '8% headroom above the face');
  // Without the face box the old box-top guess would aim at the trophy: now unframed.
  ok(!isFramed({ x: 0.2, y: 0.04, w: 0.6, h: 0.96, over: true }), 'box-only arms-up photo is not framed');
}

// ── 3b. Arms up (overhead): the trophy stays in when the face still fits; else the face wins ──
{
  const f = PHOTO_FIXTURES['trophy-face'];
  const hero = { x: 0, y: 0, w: 1080, h: 810, keepOut: [{ x: 730, y: 610, w: 300, h: 360 }] };
  const focus = focusOf(fixturePhoto('trophy-face'));
  const crop = coverRect(f.width, f.height, 1080, 810, focus, 1, photoOpts(hero, hero));
  const boxTop = focus.y * f.height;
  ok(crop.sy <= boxTop, `the raised trophy (box top ${boxTop}) is inside the crop (sy ${crop.sy.toFixed(1)})`);
  ok(crop.faceFit === 'ok', 'the face still fits with headroom');
  const face = trueFaceOn('trophy-face', hero, crop);
  ok(inside(face, hero) && !meets(face, hero.keepOut[0]), 'the real face is in the slot and clear of the inset');
  // Without the flag the crop is the face-led one (the trophy may be cut).
  const plain = coverRect(f.width, f.height, 1080, 810, { ...focus, over: undefined }, 1, photoOpts(hero, hero));
  ok(plain.sy > crop.sy, 'over lifts the crop');
  // A slot too short for both: the face keeps its fit, the trophy is cut.
  const short = { x: 0, y: 0, w: 1080, h: 400 };
  const c2 = coverRect(f.width, f.height, 1080, 400, focus, 1, photoOpts(short, short));
  const f2 = trueFaceOn('trophy-face', short, c2);
  ok(['ok', 'tight'].includes(c2.faceFit) && inside(f2, short) && c2.sy > boxTop, 'face wins when both cannot fit');
}

// ── 4. No framing: centred crop at 0.35 of the height ───────────────────────
{
  const c = coverRect(900, 1200, 1080, 810, undefined);
  ok(Math.abs(c.sy - Math.max(0, 1200 * 0.35 - c.sh / 2)) < 0.01 && Math.abs(c.sx) < 0.01, 'centred at 0.35');
}

// ── 5. Never cut (random faces and slots), safe rects and keep-outs respected ──
{
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  let feasible = 0;
  for (let i = 0; i < 600; i += 1) {
    const iw = 600 + Math.round(rnd() * 1400);
    const ih = 600 + Math.round(rnd() * 1400);
    const w = 200 + Math.round(rnd() * 900);
    const h = 200 + Math.round(rnd() * 1200);
    const fw = 0.05 + rnd() * 0.2;
    const fh = fw * (iw / ih) * (0.9 + rnd() * 0.4);
    const fx = rnd() * (1 - fw);
    const fy = rnd() * Math.max(0.001, 1 - fh);
    if (fy + fh > 1) continue;
    const focus = { x: Math.max(0, fx - 0.1), y: Math.max(0, fy - 0.05), w: Math.min(1 - Math.max(0, fx - 0.1), fw + 0.2), h: Math.min(1 - Math.max(0, fy - 0.05), 0.8), face: { x: fx, y: fy, w: fw, h: fh } };
    const zoom = rnd() < 0.3 ? 1.25 : 1;
    const crop = coverRect(iw, ih, w, h, focus, zoom);
    const face = { x: fx * iw, y: fy * ih, w: fw * iw, h: fh * ih };
    const fitsAtAll = face.w <= iw * Math.min(1, (w / h) / (iw / ih)) && face.h <= ih * Math.min(1, (h / w) / (ih / iw));
    if (!fitsAtAll) continue;
    feasible += 1;
    ok(crop.sx >= -0.01 && crop.sy >= -0.01 && crop.sx + crop.sw <= iw + 0.01 && crop.sy + crop.sh <= ih + 0.01, 'crop inside the image');
    ok(crop.faceFit !== 'cut' && inside(face, { x: crop.sx, y: crop.sy, w: crop.sw, h: crop.sh }, 1), `never cut: ${JSON.stringify({ iw, ih, w, h, focus, crop })}`);
  }
  ok(feasible > 300, `enough feasible random cases (${feasible})`);
  // A keep-out over the default spot: the face moves clear of it when the photo has room.
  const focus = { x: 0.3, y: 0.1, w: 0.4, h: 0.8, face: { x: 0.42, y: 0.2, w: 0.16, h: 0.1 } };
  const slot = { x: 0, y: 0, w: 1080, h: 600 };
  const block = { x: 0, y: 0, w: 1080, h: 260 };
  const crop = coverRect(1000, 1500, 1080, 600, focus, 1, photoOpts({ ...slot, keepOut: [block] }, slot));
  const at = framedOnCanvas(1000, 1500, slot, crop, focus);
  ok(['ok', 'tight'].includes(crop.faceFit) && at.face.y >= 260, `the face clears the keep-out (${at.face.y})`);
}

// ── 6. Unframed photos only in full-bleed portrait slots ────────────────────
{
  const base = { headline: 'Serena lifts number 23', kicker: 'AUSTRALIAN OPEN', name: 'Serena Williams' };
  // A framed photo of the same person takes the unframed hero's partial slot.
  const swapped = C.build('editorial-feature', { ...base, photo: fixturePhoto('unframed'), photos: [fixturePhoto('inset')] }, 0);
  const hero = swapped.layers.find(l => l.type === 'photo');
  ok(/inset\.svg$/.test(hero.src) && C.checkScene(swapped).ok, 'the framed photo takes the partial slot');
  ok(!swapped.layers.some(l => l.type === 'photo' && /unframed\.svg$/.test(l.src)), 'the unframed photo is not inset either');
  // No framed alternative: the design is dropped by the gate.
  const alone = C.build('editorial-feature', { ...base, photo: fixturePhoto('unframed'), photos: [] }, 0);
  const gate = C.checkScene(alone);
  ok(!gate.ok && gate.errors.some(e => e.rule === 'image-framing'), 'unframed hero in a partial slot: dropped');
  // The arms-up photo with only a box is unframed too.
  const boxed = C.checkScene(C.build('editorial-feature', { ...base, photo: fixturePhoto('trophy-box'), photos: [] }, 0));
  ok(!boxed.ok, 'arms-up box-only photo in a partial slot: dropped');
  // A full-bleed portrait slot takes an unframed photo.
  const full = C.build('magazine-cover', { ...base, photo: fixturePhoto('unframed') }, 0);
  const fullPhoto = full.layers.find(l => l.type === 'photo');
  ok(fullPhoto && !fullPhoto.unframed && C.checkScene(full).errors.every(e => e.rule !== 'image-framing'), 'full-bleed portrait: allowed');
  // fits(): the planners never pick a partial-slot look for an unframed photo alone.
  ok(C.fits('editorial-feature', { ...base, photo: fixturePhoto('unframed') }) === false, 'fits: editorial needs a framed photo');
  ok(C.fits('editorial-feature', { ...base, photo: fixturePhoto('unframed'), photos: [fixturePhoto('inset')] }) === true, 'fits: a framed photo of the person stands in');
  ok(C.fits('magazine-cover', { ...base, photo: fixturePhoto('unframed') }) === true, 'fits: full-bleed portrait takes it');
  // Another person's framed photo never stands in for the hero.
  const other = C.build('editorial-feature', { ...base, photo: fixturePhoto('unframed'), photos: [fixturePhoto('inset', 'Venus Williams')] }, 0);
  ok(!C.checkScene(other).ok, 'no swap to another person');
}

// ── 7. Lifestyle editorial: the inset away from the face, optional ───────────
{
  const base = { headline: 'Serena lifts number 23', kicker: 'AUSTRALIAN OPEN', name: 'Serena Williams' };
  const insetOf = s => s.layers.find(l => l.type === 'photo' && l.inset);
  // Face on the right (the wide photo): the inset goes left, for every variant that has one.
  for (const v of [0, 1]) {
    const s = C.build('editorial-feature', { ...base, photo: fixturePhoto('wide'), photos: [fixturePhoto('inset')] }, v);
    const inset = insetOf(s);
    ok(inset && inset.x < 540 && inset.optional === true, `v${v}: inset on the left, away from the face`);
    const head = s.layers.find(l => l.role === 'headline');
    ok(head.x >= inset.x + inset.w, `v${v}: the text sits beside the inset`);
  }
  // A face on the left: inset right.
  const left = { ...fixturePhoto('wide'), focal: { x: 0.25, y: 0.3 }, faceBox: { x: 0.2, y: 0.2, w: 0.11, h: 0.2 }, focus: { x: 0.1, y: 0.1, w: 0.3, h: 0.9 } };
  ok(insetOf(C.build('editorial-feature', { ...base, photo: left, photos: [fixturePhoto('inset')] }, 0)).x > 540, 'face left: inset right');
  // The hero's slot keeps the inset and the ES mark out.
  const s = C.build('editorial-feature', { ...base, photo: fixturePhoto('trophy-face'), photos: [fixturePhoto('inset')] }, 0);
  const hero = s.layers.find(l => l.type === 'photo' && !l.inset);
  ok(hero.keepOut?.some(r => r.w === 300 && r.h === 360) && hero.safe, 'the hero declares its safe rect and keeps the inset out');
  // Every variant, every size: the trophy-lift face is inside the slot and clear of the inset.
  for (const size of ['portrait', 'story', 'square']) {
    for (const v of [0, 1, 2]) {
      const sc = C.build('editorial-feature', { ...base, size, photo: fixturePhoto('trophy-face'), photos: [fixturePhoto('inset')] }, v);
      const h = sc.layers.find(l => l.type === 'photo' && !l.inset);
      const f = PHOTO_FIXTURES['trophy-face'];
      const crop = coverRect(f.width, f.height, h.w, h.h, h.focus, h.zoom || 1, photoOpts(h, h));
      const face = trueFaceOn('trophy-face', h, crop);
      const inset = insetOf(sc);
      ok(inside(face, { x: 0, y: 0, w: h.w, h: h.h }), `${size} v${v}: the real face is inside the slot`);
      ok(!inset || !meets(face, inset), `${size} v${v}: the inset is clear of the real face`);
    }
  }
}

// ── 8. faceCheck + planFaces (render-time, with a synthetic report) ──────────
{
  const W = 1080; const H = 1350;
  const focus = { x: 0.3, y: 0.05, w: 0.4, h: 0.9, hx: 0.5, hy: 0.2, face: { x: 0.43, y: 0.15, w: 0.14, h: 0.1 } };
  const photo = { type: 'photo', src: 'p.jpg', focus, x: 0, y: 459, w: W, h: 891, mask: 'rect' };
  const scene = { size: { w: W, h: H }, layers: [{ type: 'background' }, photo, { type: 'text', role: 'headline', text: 'X', x: 50, y: 204, w: 980, h: 594 }] };
  const crop = coverRect(1200, 1600, photo.w, photo.h, focus, 1, photoOpts(photo, photo));
  const at = framedOnCanvas(1200, 1600, photo, crop, focus);
  const report = {
    items: [{ type: 'text', role: 'headline', box: { x: 50, y: 204, w: 980, h: Math.max(10, at.face.y + at.face.h - 150) } }],
    photos: [{ src: 'p.jpg', layer: 1, how: 'photo', slot: { x: 0, y: 459, w: W, h: 891 }, crop: { ...crop, iw: 1200, ih: 1600 }, face: at.face, at: 0, field: false }],
  };
  faceCheck(scene, report);
  ok(report.photos[0].faceCovered.includes('headline'), 'faceCheck: the headline covers the face');
  const next = planFaces(scene, report);
  ok(next && next.layers[1]._avoid?.length, 'planFaces: the photo is re-cropped (or slid) round the headline');
  const l = next.layers[1];
  const c2 = coverRect(1200, 1600, l.w, l.h, l.focus, 1, photoOpts(l, l));
  const at2 = framedOnCanvas(1200, 1600, l, c2, l.focus);
  ok(['ok', 'tight'].includes(c2.faceFit) && !meets(at2.face, report.items[0].box), `the face clears the headline after the second pass (${JSON.stringify(at2.face)})`);
  // An optional inset over a face no crop can clear is dropped.
  const tight = { type: 'photo', src: 'q.jpg', focus: { x: 0.4, y: 0.4, w: 0.2, h: 0.2, face: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } }, x: 0, y: 0, w: 1080, h: 1350 };
  const ins = { type: 'photo', src: 'i.jpg', x: 300, y: 400, w: 500, h: 600, optional: true, inset: true };
  const sc2 = { size: { w: W, h: H }, layers: [tight, ins] };
  const cr = coverRect(1080, 1350, 1080, 1350, tight.focus, 1, {});
  const at3 = framedOnCanvas(1080, 1350, tight, cr, tight.focus);
  const rep2 = { items: [], photos: [{ src: 'q.jpg', layer: 0, how: 'photo', slot: { x: 0, y: 0, w: 1080, h: 1350 }, crop: { ...cr, iw: 1080, ih: 1350 }, face: at3.face, at: 0, field: false }, { src: 'i.jpg', layer: 1, how: 'photo', slot: { x: 300, y: 400, w: 500, h: 600 }, crop: { sx: 0, sy: 0, sw: 1, sh: 1, iw: 1, ih: 1 }, at: 0, field: false }] };
  faceCheck(sc2, rep2);
  ok(rep2.photos[0].faceCovered.includes('inset photo'), 'faceCheck: the inset covers the face');
  const dropped = planFaces(sc2, rep2);
  ok(dropped && dropped.layers.length === 1 && !dropped.layers.some(x => x.inset), 'planFaces: the optional inset is dropped');
  // A face cut by the slot edge is reported.
  const rep3 = { items: [], photos: [{ ...rep2.photos[0], face: { x: -40, y: 100, w: 120, h: 120 } }] };
  faceCheck({ size: { w: W, h: H }, layers: [tight] }, rep3);
  ok(rep3.photos[0].faceCut === true, 'faceCheck: a slot edge through the face is a cut');
}

// ── 9. photoSafety: keep-outs from the look's own layers ─────────────────────
{
  const layers = [
    { type: 'photo', src: 'a', focus: { x: 0.5, y: 0.3 }, x: 0, y: 0, w: 1080, h: 1350 },
    { type: 'shape', shape: 'gradient', x: 0, y: 800, w: 1080, h: 550, stops: [[0, 0], [1, 0.9]] },
    { type: 'shape', shape: 'gradient', mist: true, x: 0, y: 0, w: 1080, h: 1350, stops: [[0, 0.9], [1, 0.9]] },
    { type: 'shape', shape: 'frame', x: 40, y: 40, w: 1000, h: 1270 },
  ];
  const out = photoSafety('magazine-cover', layers, {}, 1080, 1350).layers[0];
  ok(out.keepOut.some(r => r.y > 800 && r.h < 550), 'a strong fade is kept out (its strong part only)');
  ok(!out.keepOut.some(r => r.h >= 1270), 'mist and outline frames are not covers');
  ok(out.keepOut.some(r => r.w === 122 && r.h === 104), 'the ES mark is kept out');
}

// ── 10. The judge and the guideline ─────────────────────────────────────────
{
  const p = COMP.judgePrompt([{ direction: 'd1', archetype: 'editorial-feature', items: [{ id: 'd1c1' }] }], 'brief');
  ok(/face cut by the frame edge, or covered by an inset photo, text, a pill, the logo or a dark fade, scores 1 and needs the repair swap-photo/.test(p), 'judge: a cut or covered face scores image 1 and swaps the photo');
  ok(/always when a face is cut or covered/.test(p), 'judge: swap-photo for a cut or covered face');
  const rule = (G.RULES || G.rules || []).find(r => r.id === 'image-framing');
  ok(rule && rule.level === 'must' && /never cut/.test(rule.rule), 'es-guidelines: image-framing is a must');
}

console.log(`gen photo faces: ${n} checks ok`);
