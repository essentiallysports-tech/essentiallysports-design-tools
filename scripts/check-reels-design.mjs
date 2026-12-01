#!/usr/bin/env node
// Reels design check (REELS-DESIGN lane, 2026-12-01). The owner's asks, as
// rules over the real engine (reel-es4.js through reel-render.js) in Node, on
// the 6 reference reels (scripts/fixtures/reels4) plus an NFL clip reel, in
// 9:16 and 4:5, plain and with every director transition and camera move:
//   logo-zone      no element box (headline, marker, tag, stamp, module, media,
//                  caption) enters the ES mark's exclusion zone on ANY frame
//                  (30 fps), and the mark is drawn 80 px, 50 px from the top and
//                  right edges, on every sampled frame and aspect
//   overshoot      no key uses the spring; no animated value goes past its
//                  target (every key sampled); the director's frame moves
//                  stay between rest and peak
//   float          nothing breathes, bobs or pulses: once a beat has built,
//                  an element keeps its size, and moves only with the camera
//                  (<= 2 x 4 px x the media parallax)
//   caption-clip   no caption pill on a clip's bottom 22% (score bug / lower third)
//   captions-off   captions off (opts or plan) draws no caption, every frame;
//                  the page stores it and exposes ReelMakerCtx.setCaptions
//   team-colour    pills, chips and caption highlights take the team colour;
//                  their text reads (>= 4.5:1, or >= 3:1 for display type);
//                  no team / an unreadable colour -> ES blue
//   logos          scoreboard, rank list, name cards, versus cards and the
//                  close's options draw the team's library logo at its own
//                  aspect inside padding, never initials; initials only
//                  without a logo
//   sharpness      a clip is never drawn above MAG_MAX (1.15x) its source
//                  pixels (cover scale x camera zoom), for 1080p and 720p
//                  sources, on every frame; 'full' needs the 1080p
// Run: node scripts/check-reels-design.mjs   (no browser needed; ~1 min)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R = require('../reel-render.js');
const E4 = require('../reel-es4.js');
const LOGOS = require('../logo-library.js');

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); } catch (error) { failures.push(name); console.error(`  FAIL ${name}\n       ${String(error.message).split('\n').slice(0, 4).join('\n       ')}`); }
}

// ─── Fixtures ────────────────────────────────────────────────────────────────
const FIX = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/reels4/reference-plans.json'), 'utf8')).plans;
// An NFL clip reel (scripts/fixtures/reels-design/nfl-clip-reel.json): clip
// beats with no module (the edge-to-edge window), a scoreboard, a rank list and
// versus cards of real teams, a fan vote.
const NFL = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/reels-design/nfl-clip-reel.json'), 'utf8'));
const REELS = [...FIX, NFL];

// Stand-in pictures (the engine only reads their size): clip sources at 1080p / 720p.
const pic = (w, h, name) => ({ width: w, height: h, naturalWidth: w, naturalHeight: h, qa: name });
const CLIP = { '1080': [1920, 1080], '720': [1280, 720] };
function inputs(entry, { clip = '1080', team = null, logos = true, captions = undefined, skin = null, edits = false, aspect = '' } = {}) {
  const plan = JSON.parse(JSON.stringify(entry.plan));
  if (skin) plan.skin = skin;
  const assets = {}; const photos = {}; const images = {}; const videos = {};
  plan.chapters.forEach((ch, ci) => ch.beats.forEach((b, bi) => {
    if (edits) { b.camera = E4.CAMERAS[(ci + bi) % E4.CAMERAS.length]; b.transition = bi === 0 ? E4.TRANSITION_KINDS[ci % E4.TRANSITION_KINDS.length] : ['match', 'whip', 'zoomPunch', 'clayPop'][bi % 4]; }
    const m = b.media;
    if (!m || m.kind === 'none') return;
    const isClip = m.kind === 'clip' || m.kind === 'presser';
    if (m.kind === 'cards') { if (entry.id !== NFL.id) (m.cards || []).forEach((c, i) => { const id = `card:${b.id}:${i}`; assets[id] = { kind: 'photo', rights: {} }; images[id] = pic(750, 1050, id); c.asset = id; }); return; }
    const id = `${isClip ? 'clip' : 'photo'}:${b.id}`;
    const [w, h] = isClip ? CLIP[clip] : [1200, 1500];
    assets[id] = { kind: isClip ? 'clip' : 'photo', durationMs: 8000, clipIn: 0.4, width: w, height: h, rights: {} };
    if (isClip) videos[id] = { ...pic(w, h, id), videoWidth: w, videoHeight: h, readyState: 4 }; else images[id] = pic(w, h, id);
    m.asset = id; photos[b.id] = [id];
  }));
  // Team logos the way the page resolves them (FrameUpLogos.findTeam).
  const teamLogos = {};
  if (logos) {
    const names = new Set();
    plan.chapters.forEach(ch => ch.beats.forEach(b => { const md = b.module || {}; (md.rows || []).forEach(r => names.add(r.team || r.label)); if (md.type === 'compare') { names.add(md.from.label); names.add(md.to.label); } ((b.media && b.media.cards) || []).forEach(c => names.add(c.name)); }));
    (plan.close.options || []).forEach(o => names.add(o.text));
    [...names].filter(Boolean).forEach(name => {
      const e = LOGOS.findTeam(name, plan.sport);
      if (!e) return;
      const id = `logo:lib:${e.id}`;
      assets[id] = { kind: 'logo', src: LOGOS.srcFor(e), rights: {} };
      images[id] = pic(600, 400, id); // wider than tall: the aspect must hold
      teamLogos[E4.logoKey(name)] = id;
    });
  }
  const opts = { style: 'es', esStyle: plan.esStyle, assets, photos, sources: plan.sources, sport: plan.sport, teamLogos, ...(team ? { team } : {}), ...(captions === false ? { captions: false } : {}), ...(aspect ? { aspect } : {}) };
  const tl = R.buildTimeline(plan, opts);
  return { plan, tl, env: { images, videos, cutouts: {}, stills: {} } };
}

// A recording canvas context: tracks the transform, fill colour and alpha;
// logs fillRect / fillText / drawImage in frame pixels.
function recorder() {
  const log = [];
  const stack = [];
  let m = [1, 0, 0, 1, 0, 0];
  const st = { fillStyle: '#000000', strokeStyle: '#000000', globalAlpha: 1, font: '', lineWidth: 1, textAlign: 'left' };
  const apply = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const sx = () => Math.hypot(m[0], m[1]); const sy = () => Math.hypot(m[2], m[3]);
  const target = {
    canvas: { width: 1080, height: 1920 },
    save() { stack.push([m.slice(), { ...st }]); },
    restore() { const p = stack.pop(); if (p) { m = p[0]; Object.assign(st, p[1]); } },
    translate(x, y) { m = [m[0], m[1], m[2], m[3], m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; },
    scale(a, b) { m = [m[0] * a, m[1] * a, m[2] * b, m[3] * b, m[4], m[5]]; },
    rotate(r) { const c = Math.cos(r); const s = Math.sin(r); m = [m[0] * c + m[2] * s, m[1] * c + m[3] * s, m[0] * -s + m[2] * c, m[1] * -s + m[3] * c, m[4], m[5]]; },
    setTransform(a, b, c, d, e, f) { m = [a, b, c, d, e, f]; },
    fillRect(x, y, w, h) { const [X, Y] = apply(x, y); log.push({ op: 'rect', x: X, y: Y, w: w * sx(), h: h * sy(), fill: String(st.fillStyle).toUpperCase(), a: st.globalAlpha }); },
    fillText(text, x, y) { const [X, Y] = apply(x, y); log.push({ op: 'text', text: String(text), x: X, y: Y, fill: String(st.fillStyle).toUpperCase(), font: st.font, a: st.globalAlpha, align: st.textAlign }); },
    drawImage(img, ...a) {
      let sw; let sh; let dx; let dy; let dw; let dh;
      if (a.length === 8) [, , sw, sh, dx, dy, dw, dh] = a; else if (a.length === 4) { [dx, dy, dw, dh] = a; sw = img.width; sh = img.height; } else return;
      const [X, Y] = apply(dx, dy);
      log.push({ op: 'image', src: img && img.qa, x: X, y: Y, w: dw * sx(), h: dh * sy(), local: Math.max(dw / sw, dh / sh), sw, sh, dw, dh, a: st.globalAlpha });
    },
    measureText: t => ({ width: String(t).length * 20 }),
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }), createPattern: () => null,
  };
  const ctx = new Proxy(target, {
    get: (o, k) => (k in o ? o[k] : (k in st ? st[k] : (typeof k === 'string' ? () => undefined : undefined))),
    set: (o, k, v) => { if (k in st) st[k] = v; else o[k] = v; return true; },
    has: (o, k) => k in o || k in st || k === 'imageSmoothingEnabled',
  });
  return { ctx, log };
}
const draw = (b, t) => { const r = recorder(); R.drawFrame(r.ctx, b.tl, t, b.env); return r.log; };
const frames = (tl, step = 1000 / 30) => { const out = []; for (let t = 0; t < tl.durationMs; t += step) out.push(Math.round(t)); return out; };
const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const BLUE = '#0A7DFA';
const FXSTEP = 8; // the whip's fastest slide per 1% of its 400 ms (ease.out starts at 4x)
const CHIEFS = { name: 'Kansas City Chiefs', colors: ['#E31837', '#FFB81C'] };

const VARIANTS = [{}, { edits: true }, { aspect: '4:5' }, { clip: '720' }];
const built = [];
REELS.forEach(entry => VARIANTS.forEach(v => built.push({ entry, v, ...inputs(entry, v) })));
console.log(`reels design: ${REELS.length} reels x ${VARIANTS.length} variants`);

console.log('the ES mark and its exclusion zone');
test('the mark: 80 px, 50 px from the top and right edges (9:16 and 4:5); its zone is the whole top band to y 180', () => {
  assert.deepEqual([E4.MARK.x, E4.MARK.y, E4.MARK.size, E4.MARK.margin], [950, 50, 80, 50]);
  assert.deepEqual([E4.EXCLUSION.x, E4.EXCLUSION.y, E4.EXCLUSION.w, E4.EXCLUSION.h], [0, 0, 1080, 180]);
  built.filter(b => !b.v.clip).forEach(b => {
    [0, 1500, b.tl.durationMs / 2, b.tl.durationMs - 1].forEach(t => {
      const mark = draw(b, t).filter(e => e.op === 'rect' && Math.abs(e.x - 950) < 0.5 && Math.abs(e.y - 50) < 0.5 && Math.abs(e.w - 80) < 0.5);
      assert.ok(mark.length, `${b.entry.id} ${b.v.aspect || '9:16'} @${t}: the mark is not at 950,50 (80 px)`);
    });
  });
});
test('no element box enters the exclusion zone on any frame (30 fps), every reel, every variant', () => {
  let n = 0;
  built.forEach(b => frames(b.tl).forEach(t => {
    const hits = E4.exclusionHits(b.tl, t);
    n += 1;
    assert.equal(hits.length, 0, `${b.entry.id} ${JSON.stringify(b.v)} @${t}: ${hits.map(h => `${h.id} y ${Math.round(h.y)}`).join(', ')}`);
  }));
  console.log(`       (${n} frames)`);
});

console.log('mature motion');
test('no key uses the spring; no animated value goes past its target (each key sampled at 21 points)', () => {
  built.filter(b => !b.v.clip && !b.v.aspect).forEach(b => b.tl.els.forEach(el => el.keys.forEach(k => {
    if (k.c === 'set' || !(k.d > 0)) return;
    assert.notEqual(k.c, 'spring', `${b.entry.id} ${el.id}: spring key`);
    const before = E4.stateAt(el, k.t - 0.001);
    Object.keys(k.p).forEach(p => {
      const a = before[p]; const z = k.p[p];
      if (typeof a !== 'number' || typeof z !== 'number') return;
      const lo = Math.min(a, z) - 1e-6; const hi = Math.max(a, z) + 1e-6;
      for (let i = 0; i <= 20; i += 1) {
        const q = i / 20; const e = E4.curveAt(k.c, q, k.d); const v = a + (z - a) * e;
        assert.ok(v >= lo && v <= hi, `${b.entry.id} ${el.id}.${p}: ${v} outside ${a}..${z} (${k.c} ${k.d} ms)`);
      }
    });
  })));
});
test('director transitions and accents run from rest to a calm peak and back (no overshoot, no flash, nothing cartoony)', () => {
  E4.TRANSITION_KINDS.forEach(kind => {
    let prev = null;
    for (let i = 0; i <= 100; i += 1) {
      const q = i / 100; const fx = E4.transitionFx(kind, q);
      assert.ok(fx.sc >= 1 - E4.FX.settle - 1e-9 && fx.sc <= 1 + E4.FX.punch + 1e-9, `${kind} sc ${fx.sc}`);
      assert.ok(Math.abs(fx.dx) <= E4.FX.slide + 1e-9, `${kind} dx ${fx.dx}`);
      if (fx.cover) assert.notEqual(fx.cover.color.toUpperCase(), '#FFFFFF', `${kind}: a paper wash, never a white flash`);
      if (prev && q !== 0.5 && q !== 0.51) assert.ok(Math.abs(fx.sc - prev.sc) < 0.01 && Math.abs(fx.dx - prev.dx) < FXSTEP, `${kind} jumps at ${q}`);
      prev = fx;
    }
    assert.deepEqual([E4.transitionFx(kind, 0).sc, E4.transitionFx(kind, 1).sc, E4.transitionFx(kind, 1).dx], [1, 1, 0], `${kind} rests at both ends`);
  });
  ['whip', 'zoomPunch', 'clayPop'].forEach(kind => { for (let i = 0; i <= 50; i += 1) { const fx = E4.accentFx(kind, i / 50); assert.ok(Math.abs(fx.sc - 1) <= 0.02 && Math.abs(fx.dx) <= 16, `${kind} accent ${JSON.stringify(fx)}`); } });
});
test('nothing floats: once built, an element keeps its size and moves only with the camera; no scale loops', () => {
  const drift = 2 * Math.max(E4.CAMERA.ax, E4.CAMERA.ay) * E4.PARALLAX.media + 0.5;
  assert.ok(Math.max(E4.CAMERA.ax, E4.CAMERA.ay) <= 4, 'camera drift <= 4 px');
  built.filter(b => !b.v.aspect && !b.v.clip).forEach(b => b.tl.beats.forEach(bt => {
    // The hold: after the beat's builds (the last 45% of the beat, before the exit).
    const t0 = bt.inMs + (bt.outMs - bt.inMs) * 0.55; const t1 = bt.outMs - 260;
    if (t1 - t0 < 400) return;
    const A = new Map(E4.elementBoxes(b.tl, t0).map(x => [`${x.layer}|${x.id}`, x]));
    E4.elementBoxes(b.tl, t1).forEach(x => {
      const a = A.get(`${x.layer}|${x.id}`);
      if (!a || x.kind === 'caption' || a.alpha < 0.99 || x.alpha < 0.99) return;
      const el = b.tl.els.find(e => e.layer === x.layer && e.id === x.id);
      if (el && el.keys.some(k => k.d > 0 && k.t < t1 && k.t + k.d > t0)) return; // a real move (a build, a morph)
      assert.ok(Math.abs(a.w - x.w) < 0.6 && Math.abs(a.h - x.h) < 0.6, `${b.entry.id} ${bt.id} ${x.id}: size changes while it holds (${a.w.toFixed(1)}x${a.h.toFixed(1)} -> ${x.w.toFixed(1)}x${x.h.toFixed(1)})`);
      assert.ok(Math.abs(a.x - x.x) <= drift && Math.abs(a.y - x.y) <= drift, `${b.entry.id} ${bt.id} ${x.id}: floats ${(x.x - a.x).toFixed(1)}, ${(x.y - a.y).toFixed(1)} px`);
    });
  }));
  built.forEach(b => b.tl.els.forEach(el => {
    const sc = el.keys.filter(k => k.d > 0 && k.p.sc != null);
    assert.ok(sc.length <= 2, `${b.entry.id} ${el.id}: ${sc.length} scale keys (a pulse or a breathing loop)`);
  }));
  const clay = fs.readFileSync(path.join(ROOT, 'reel-clay.js'), 'utf8');
  assert.ok(!/propsAt|PROPQ|const bob|function squash/.test(clay), 'reel-clay.js: no props, bob or squash');
  assert.match(clay, /const REST = Object\.freeze\(\{ sx: 1, sy: 1 \}\)/);
});

console.log('captions');
test('no caption pill sits on a clip\'s bottom 22% (every frame, 1080p and 720p clips, every variant)', () => {
  built.forEach(b => frames(b.tl).forEach(t => {
    const over = E4.captionOverClip(b.tl, t);
    assert.equal(over, null, `${b.entry.id} ${JSON.stringify(b.v)} @${t}: caption over ${over && over.id} (y ${over && Math.round(over.y)}-${over && Math.round(over.y + over.h)})`);
  }));
});
test('captions off (opts or plan) draws no caption on any frame; on by default', () => {
  const on = inputs(NFL);
  assert.equal(on.tl.captionsOn, true);
  const off = inputs(NFL, { captions: false });
  const planOff = (() => { const e = { ...NFL, plan: { ...NFL.plan, captions: false } }; return inputs(e); })();
  [off, planOff].forEach(b => {
    assert.equal(b.tl.captionsOn, false);
    frames(b.tl, 100).forEach(t => assert.equal(E4.captionBox(b.tl, t), null, `caption box @${t}`));
  });
  // Drawn: at a caption's time the "on" frame draws its words as pills; "off" does not.
  const card = on.tl.tracks.captions.cards[3];
  const t = card.s + 300;
  const words = card.words.map(i => on.tl.tracks.captions.words[i].w.toUpperCase().replace(/[.,;:!]+$/, ''));
  const capY = E4.capAt(on.tl, t);
  const capTexts = log => log.filter(e => e.op === 'text' && Math.abs(e.y - capY) < 60 && words.includes(e.text));
  assert.ok(capTexts(draw(on, t)).length >= 1, 'on: caption words drawn');
  assert.equal(capTexts(draw(off, t)).length, 0, 'off: no caption words');
  const page = fs.readFileSync(path.join(ROOT, 'reel-maker.js'), 'utf8');
  assert.match(page, /captions: state\.captionsOn,/, 'the page passes the setting to the engine (preview and export)');
  assert.match(page, /setCaptions, captionsOn: \(\) => state\.captionsOn,/, 'ReelMakerCtx.setCaptions');
  assert.match(page, /captions: state\.captionsOn, target/, 'saved with the project');
  assert.match(page, /if \(A11Y && state\.captionsOn\) A11Y\.captionGaps/, 'no caption-gap error when off');
});

console.log('team colours');
test('pills, chips and caption highlights take the team colour; their text reads', () => {
  const b = inputs(NFL, { team: CHIEFS });
  assert.equal(b.tl.accent.fill, '#E31837');
  let highlights = 0; let markers = 0;
  frames(b.tl, 250).forEach(t => {
    const log = draw(b, t);
    log.forEach((e, i) => {
      if (e.op !== 'rect' || e.h < 30 || e.h > 100 || e.w > 1000 || e.a < 0.5) return;
      // Pill fills: never ES blue (the mark, 80 x 80 at 950,50, and the slab are not pills).
      if (Math.abs(e.x - 950) < 1 && Math.abs(e.y - 50) < 1) return;
      assert.notEqual(e.fill, BLUE, `@${t}: an ES-blue pill at ${Math.round(e.x)},${Math.round(e.y)}`);
      if (e.fill === '#E31837') {
        const word = log.slice(i + 1).find(x => x.op === 'text' && x.x >= e.x - 1 && x.x <= e.x + e.w && x.y >= e.y && x.y <= e.y + e.h + 2);
        if (word) { assert.ok(contrast(word.fill, e.fill) >= 3, `@${t}: "${word.text}" ${word.fill} on ${e.fill} is ${contrast(word.fill, e.fill).toFixed(2)}:1`); if (Math.abs(e.y + e.h / 2 - E4.capAt(b.tl, t)) < 4) highlights += 1; else markers += 1; }
      }
    });
  });
  assert.ok(highlights > 5, `caption highlights in the team colour (${highlights})`);
  assert.ok(markers > 3, `markers / tags in the team colour (${markers})`);
});
test('team colour rules: brand-kit ink when it reads, else white / ink; too dark or too light -> the next colour; none -> ES blue', () => {
  assert.equal(E4.accentFor(null), null);
  assert.equal(E4.accentFor({ name: 'X', colors: [] }), null, 'no colour: ES blue');
  const sf = E4.accentFor({ name: 'San Francisco 49ers', colors: ['#930000', '#B3995D'], ink: '#E9CB94' });
  assert.equal(sf.fill, '#930000'); assert.equal(sf.ink, '#E9CB94', 'the kit foreground reads on its own background (4.5:1+)');
  const okc = E4.accentFor({ name: 'Oklahoma City Thunder', colors: ['#002D62', '#007AC1'], ink: '#F05133' });
  assert.equal(okc.fill, '#002D62', 'navy reads beside the ink pills');
  assert.equal(okc.ink, '#FFFFFF', 'the kit orange is under 4.5:1 on navy: white');
  assert.equal(E4.accentFor({ name: 'Bears', colors: ['#0B1C3A', '#E64100'] }).fill, '#E64100', 'near-black navy is too close to ink: the next colour');
  const lv = E4.accentFor({ name: 'Las Vegas Raiders', colors: ['#000000', '#A5ACAF'] });
  assert.equal(lv.fill, '#A5ACAF', 'black is too close to the ink pills: the next colour');
  assert.ok(E4.contrast(lv.fill, lv.ink) >= 4.5);
  assert.equal(lv.em, BLUE, 'a headline word never goes black or grey: ES blue');
  const pit = E4.accentFor({ name: 'Pittsburgh', colors: ['#FFFFFF', '#FFB612'] });
  assert.equal(pit.fill, '#FFB612', 'white is too close to paper');
  assert.equal(pit.ink, '#121212', 'ink on gold');
  assert.equal(inputs(NFL).tl.accent, null, 'no team: ES blue');
});

console.log('team logos');
test('scoreboard, rank list, name cards, versus cards and the close\'s options draw the library logo, never initials', () => {
  const b = inputs(NFL, { team: CHIEFS });
  const want = { n2: ['nfl-kc', 'nfl-buf'], n5: ['nfl-kc', 'nfl-buf', 'nfl-bal'], n6: ['nfl-kc', 'nfl-buf'] };
  Object.entries(want).forEach(([id, logos]) => {
    const bt = b.tl.beats.find(x => x.id === id);
    const log = draw(b, bt.outMs - 400);
    logos.forEach(l => assert.ok(log.some(e => e.op === 'image' && e.src === `logo:lib:${l}`), `${id}: ${l} logo drawn`));
    assert.ok(!log.some(e => e.op === 'text' && ['KAN', 'BUF', 'KC', 'CH', 'BI'].includes(e.text)), `${id}: no initials`);
    // Its own aspect (600 x 400 -> 3:2) inside its box with clear space.
    log.filter(e => e.op === 'image' && /^logo:/.test(e.src)).forEach(e => assert.ok(Math.abs(e.w / e.h - 1.5) < 0.01, `${id}: logo aspect ${(e.w / e.h).toFixed(3)}`));
  });
  const close = b.tl.beats[b.tl.beats.length - 1];
  const log = draw(b, close.outMs - 200);
  const opts = log.filter(e => e.op === 'rect' && e.w > 800 && e.h > 150 && e.h < 180);
  assert.equal(opts.length, 2, 'two option buttons');
  assert.notEqual(opts[0].fill, opts[1].fill, `the two options differ (${opts.map(o => o.fill).join(' / ')})`);
  ['nfl-kc', 'nfl-buf'].forEach(l => assert.ok(log.some(e => e.op === 'image' && e.src === `logo:lib:${l}`), `close: ${l} logo`));
  // Padding: a scoreboard chip's logo sits inside its chip with LOGO_PAD clear space.
  const chip = b.tl.els.find(e => /^mod\.sb\..*\.chip$/.test(e.id));
  assert.ok(chip && chip.final.logo, 'the scoreboard chip carries the logo');
});
test('without a logo the scoreboard falls back to initials (and only then)', () => {
  const b = inputs(NFL, { logos: false });
  const bt = b.tl.beats.find(x => x.id === 'n2');
  const log = draw(b, bt.outMs - 400);
  assert.ok(log.some(e => e.op === 'text' && e.text === 'KAN'), 'initials when there is no logo');
});

console.log('sharpness');
test('a clip is never drawn above 1.15x its source pixels (cover x camera), 1080p and 720p, every frame', () => {
  let worst = 0; let fullBeats = 0; let wideBeats = 0;
  built.forEach(b => {
    b.tl.tracks.graphics.forEach(g => { if (g.data.layout === 'full') fullBeats += 1; if (g.data.layout === 'wide') wideBeats += 1; });
    frames(b.tl, 100).forEach(t => draw(b, t).forEach(e => {
      if (e.op !== 'image' || !/^clip:/.test(e.src || '')) return;
      worst = Math.max(worst, e.local);
      assert.ok(e.local <= E4.MAG_MAX + 1e-6, `${b.entry.id} ${JSON.stringify(b.v)} @${t}: ${e.src} at ${e.local.toFixed(3)}x its source`);
    }));
  });
  console.log(`       (worst ${worst.toFixed(3)}x; full-window beats ${fullBeats}, 16:9-wide beats ${wideBeats})`);
  assert.ok(fullBeats > 0 && wideBeats > 0);
});
test('an edge-to-edge window never drifts: it covers x 0-1080 on every frame it is fully in', () => {
  // (Director transitions move the whole frame for 400 ms; checked apart above.)
  built.filter(x => !x.v.aspect).forEach(b => frames(b.tl, 100).filter(t => !E4.wipeAt(b.tl, t) && !(b.tl.accents || []).some(a => t >= a.at && t < a.at + a.ms)).forEach(t => E4.elementBoxes(b.tl, t).forEach(x => {
    if (x.kind !== 'card' || x.w < 1079 || x.alpha < 0.999) return;
    assert.ok(Math.abs(x.x) < 0.01 && Math.abs(x.w - 1080) < 0.01, `${b.entry.id} ${JSON.stringify(b.v)} @${t}: full window at x ${x.x.toFixed(2)}`);
  })));
});
test('layout: a 1080p clip gets the full window, a 720p clip the 16:9 wide window (never upscaled past 1.15x)', () => {
  const big = inputs(NFL, { clip: '1080' }); const small = inputs(NFL, { clip: '720' });
  const lay = (b, id) => b.tl.tracks.graphics.find(g => g.beat === id).data.layout;
  assert.equal(lay(big, 'n1'), 'full'); assert.equal(lay(small, 'n1'), 'wide');
  assert.ok(E4.coverScale(E4.LAYOUTS.full.media, [1920, 1080]) <= E4.MAG_MAX);
  assert.ok(E4.coverScale(E4.LAYOUTS.full.media, [1280, 720]) > E4.MAG_MAX);
  assert.ok(E4.coverScale(E4.LAYOUTS.wide.media, [1280, 720]) <= E4.MAG_MAX);
  const SRC = require('../reel-sourcing.js');
  const variants = [{ url: 'a.mp4', width: 1920, height: 1080, bitrate: 5e6 }, { url: 'b.mp4', width: 1280, height: 720, bitrate: 2e6 }, { url: 'c.mp4', width: 640, height: 360 }];
  assert.equal(SRC.pickVariant(variants, { large: true, seconds: 20 }).url, 'a.mp4', 'large: 1080p');
  assert.equal(SRC.pickVariant(variants).url, 'b.mp4', 'small: 720p');
  assert.equal(SRC.pickVariant([{ url: 'a.mp4', width: 1920, height: 1080, bitrate: 25e6 }, variants[1]], { large: true, seconds: 30 }).url, 'b.mp4', 'a 1080p file past the size limit: 720p');
});
test('the engine lint flags the new rules (no new critical on the reels)', () => {
  built.forEach(b => {
    const crit = E4.checks(b.tl).filter(i => ['logo-zone', 'caption-clip', 'logo', 'safe-frame'].includes(i.id));
    assert.deepEqual(crit.map(i => `${i.id} ${i.beat}`), [], `${b.entry.id} ${JSON.stringify(b.v)}`);
  });
});

console.log(failures.length ? `\nreels design: ${failures.length} FAILED (${passed} passed)` : `\nreels design: all ${passed} passed`);
process.exit(failures.length ? 1 : 0);
