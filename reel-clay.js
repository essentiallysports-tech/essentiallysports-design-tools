// Reels Studio: the CLAY skin (2026-12-01, owner: "lets introduce some 3d
// claymorphism styles"; decision: "Clay world, real people"). The AI director
// picks plan.skin 'clay' for explainers, rankings and what-if stories (never
// injuries or serious news); it is not a user style.
//
// reel-es4.js stays the engine: it builds the same timeline, then, for a clay
// frame, hands the visible elements to ReelClay.frame(). This file turns the
// bodies (cards, panels, bars, beads, chips, pills, rods, buttons, the clip
// window) into soft pastel clay, renders them in ONE WebGL pass (three.js from
// cdnjs, loaded lazily the first time a clay frame is drawn) offscreen, and
// draws that image into the 2D canvas under the words. The engine then draws
// the words, the real clips and photos (inside clay TVs and frames: no AI
// athlete likeness, ever), the captions and the flat ES mark. Headlines and
// big numbers are puffy 3D type (the ES display font, extruded and lit in 2D,
// cached).
//
// Mature clay (REELS-DESIGN, 2026-12-01, owner: "no floating graphics ... the
// motion should have good easing and mature motion, not cartoony"): the clay
// materials and type stay; the bobbing props (trophy, ball, jersey, stadium,
// clipboard), the squash and stretch on beads / chips / pills / buttons and
// the breathing dots are gone. Bodies move exactly as the engine's elements do
// (ES out / inOut curves, no overshoot).
//
// Deterministic: everything is a function of the timeline and t (no random,
// no wall clock), so the WebCodecs export draws exactly the preview's frames.
// Without WebGL (or while three.js loads) the same bodies are shaded in 2D
// (gradients and soft shadows). REELS_CLAY=off (server) stops the director
// choosing clay; saved clay reels still draw.
//
//   ReelClay.frame(ctx, tl, t, vis, kit) -> Map(visible item -> draw fn)
//   ReelClay.ground(ctx, tl, w, h)          the clay backdrop
//   ReelClay.load() / settle()              three.js (export awaits settle)
//   ReelClay.mode()                         'webgl' | '2d' | 'loading'
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReelClay = api;
}(typeof self !== 'undefined' ? self : this, root => {
  'use strict';

  const THREE_URL = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.170.0/three.module.min.js';
  const W = 1080;
  const H = 1920;

  // ─── Colour: ES colours tinted to soft pastel clay ─────────────────────
  const rgb = h => [1, 3, 5].map(i => parseInt(String(h).slice(i, i + 2), 16));
  const hex = a => `#${a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
  const mix = (a, b, e) => { const x = rgb(a); const y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * e)); };
  const isHex = v => /^#[0-9a-f]{6}$/i.test(String(v || ''));
  const ES = { blue: '#0A7DFA', ink: '#121212', paper: '#F1EFEA', red: '#E8322B', white: '#FFFFFF', grey: '#C9C5BC', green: '#1BC47D', yellow: '#FFC52F' };
  const CLAY = Object.freeze({
    cream: '#FFFDF8', paper: '#EEEAE2', groove: '#E2DDD3', blue: '#3F98FB', blueSoft: '#D9E9FD', red: '#EE625C', redSoft: '#FBE0DE',
    ink: '#33363E', grey: '#D9D5CD', gold: '#F4C75C', goldDeep: '#D9A53A', green: '#7FD3A6', brown: '#C99A6B', orange: '#F29A52', screen: '#1C1E24',
  });
  function clayOf(c) {
    const u = String(c || '').toUpperCase();
    if (!isHex(u)) return CLAY.cream;
    if (u === ES.white.toUpperCase()) return CLAY.cream;
    if (u === ES.paper.toUpperCase()) return CLAY.paper;
    if (u === ES.blue.toUpperCase()) return CLAY.blue;
    if (u === ES.red.toUpperCase()) return CLAY.red;
    if (u === ES.ink.toUpperCase() || u === '#000000') return CLAY.ink;
    if (u === ES.grey.toUpperCase()) return CLAY.grey;
    return mix(u, '#FFFFFF', 0.16);
  }
  const softOf = c => { const u = String(c || '').toUpperCase(); return u === ES.blue.toUpperCase() ? CLAY.blueSoft : u === ES.red.toUpperCase() ? CLAY.redSoft : mix(clayOf(c), CLAY.cream, 0.8); };
  // Words on clay: ES ink lifted a touch so the rounded edge reads (still ink).
  const TYPE_INK = '#202227';
  const faceOf = c => (String(c || '').toUpperCase() === ES.ink.toUpperCase() || !c ? TYPE_INK : c);
  const clamp01 = v => Math.max(0, Math.min(1, Number(v) || 0));

  // ─── Loading three.js (lazily, once) ───────────────────────────────────
  let T = null;
  let GL = null;
  let state = 'idle'; // idle | loading | webgl | 2d
  let loading = null;
  function hasWebGL() {
    try {
      if (typeof document === 'undefined') return false;
      const c = document.createElement('canvas');
      return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
    } catch (e) { return false; }
  }
  function load() {
    if (loading) return loading;
    if (typeof document === 'undefined' || !hasWebGL()) { state = '2d'; loading = Promise.resolve(false); return loading; }
    state = 'loading';
    loading = import(/* webpackIgnore: true */ THREE_URL).then(mod => {
      T = mod;
      GL = initGL();
      state = GL ? 'webgl' : '2d';
      if (typeof root.dispatchEvent === 'function' && typeof root.CustomEvent === 'function') root.dispatchEvent(new root.CustomEvent('reelclay:ready', { detail: { mode: state } }));
      return state === 'webgl';
    }).catch(error => {
      state = '2d';
      if (typeof console !== 'undefined') console.warn('Clay skin: three.js did not load; drawing the 2D clay look.', error && error.message);
      return false;
    });
    return loading;
  }
  const settle = () => (loading || Promise.resolve(state === 'webgl'));
  const mode = () => (state === 'idle' ? 'loading' : state);

  // ─── WebGL: renderer, camera (orthographic: 1 unit = 1 px), soft light ──
  function makeCanvas(w, h) {
    if (typeof document !== 'undefined' && document.createElement) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
    if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
    return null;
  }
  function initGL() {
    try {
      const canvas = makeCanvas(W, H);
      const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true, premultipliedAlpha: true });
      renderer.setPixelRatio(1);
      renderer.setSize(W, H, false);
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.toneMapping = T.NoToneMapping;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = T.VSMShadowMap;
      const scene = new T.Scene();
      // Screen px -> world: x = px, y = -py, z toward the viewer.
      const camera = new T.OrthographicCamera(0, W, 0, -H, -4000, 4000);
      camera.position.set(0, 0, 1500);
      // Soft key (top left, in front) and fill (right), a warm sky/ground
      // hemisphere for the ambient-occlusion feel (undersides fall darker).
      scene.add(new T.HemisphereLight(0xFFFBF2, 0xB9AE9E, 1.55));
      const key = new T.DirectionalLight(0xFFFFFF, 1.75);
      const target = new T.Object3D();
      target.position.set(W / 2, -H / 2, 0);
      scene.add(target);
      key.target = target;
      key.position.set(W / 2 - 700, -H / 2 + 900, 1500);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 2048);
      Object.assign(key.shadow.camera, { left: -1300, right: 1300, top: 1700, bottom: -1700, near: 10, far: 5000 });
      key.shadow.camera.updateProjectionMatrix();
      key.shadow.radius = 18;
      key.shadow.blurSamples = 20;
      key.shadow.bias = -0.0004;
      scene.add(key);
      const fill = new T.DirectionalLight(0xEAF2FF, 0.5);
      fill.target = target;
      fill.position.set(W / 2 + 900, -H / 2 - 200, 1300);
      scene.add(fill);
      // The shadow catcher: the clay ground itself is drawn in 2D underneath.
      const catcher = new T.Mesh(new T.PlaneGeometry(W * 3, H * 3), new T.ShadowMaterial({ color: 0x3A2E22, opacity: 0.2 }));
      catcher.position.set(W / 2, -H / 2, -1);
      catcher.receiveShadow = true;
      scene.add(catcher);
      const bodies = new T.Group();
      scene.add(bodies);
      return { canvas, renderer, scene, camera, bodies, pool: new Map(), sphere: new T.SphereGeometry(1, 28, 18), cone: new T.ConeGeometry(1, 1, 24) };
    } catch (error) {
      if (typeof console !== 'undefined') console.warn('Clay skin: WebGL could not start; drawing the 2D clay look.', error && error.message);
      return null;
    }
  }

  // Smooth normals for extruded shapes (ExtrudeGeometry is faceted): every
  // vertex at one position shares the averaged normal. The rounded outline
  // and the round bevel are tangent everywhere, so clay is smooth throughout.
  function smoothNormals(geo) {
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const acc = new Map();
    const k = i => `${Math.round(pos.getX(i) * 100)}|${Math.round(pos.getY(i) * 100)}|${Math.round(pos.getZ(i) * 100)}`;
    for (let i = 0; i < pos.count; i += 1) { const key = k(i); const a = acc.get(key) || [0, 0, 0]; const nx = nor.getX(i); const ny = nor.getY(i); const nz = nor.getZ(i); if (Number.isFinite(nx + ny + nz) && Math.hypot(nx, ny, nz) > 0.5) { a[0] += nx; a[1] += ny; a[2] += nz; } acc.set(key, a); }
    for (let i = 0; i < pos.count; i += 1) { const a = acc.get(k(i)); const l = Math.hypot(a[0], a[1], a[2]); if (l > 1e-6) nor.setXYZ(i, a[0] / l, a[1] / l, a[2] / l); }
    nor.needsUpdate = true;
    return geo;
  }
  function roundRectShape(x, y, w, h, r) {
    const s = new T.Shape();
    const rr = Math.max(0.01, Math.min(r, w / 2, h / 2));
    s.moveTo(x + rr, y);
    s.lineTo(x + w - rr, y);
    s.quadraticCurveTo(x + w, y, x + w, y + rr);
    s.lineTo(x + w, y + h - rr);
    s.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    s.lineTo(x + rr, y + h);
    s.quadraticCurveTo(x, y + h, x, y + h - rr);
    s.lineTo(x, y + rr);
    s.quadraticCurveTo(x, y, x + rr, y);
    return s;
  }
  // A puffy slab with corner radius r and depth d, built at its smallest size
  // and STRETCHED to any w x h by moving the right half right and the top half
  // up: the round corners and the bevel never distort (a bar can grow).
  const BASES = new Map();
  function baseSlab(r, d) {
    const rq = Math.max(2, Math.round(r / 2) * 2);
    const dq = Math.max(4, Math.round(d / 2) * 2);
    const key = `${rq}|${dq}`;
    if (BASES.has(key)) return BASES.get(key);
    const b = Math.max(1, Math.min(rq * 0.9, dq * 0.46));
    const rc = Math.max(0.6, rq - b);
    const half = rc + 0.5;
    const shape = roundRectShape(-half, -half, 2 * half, 2 * half, rc);
    shape.curves.forEach(c => { if (c.isQuadraticBezierCurve) c.arcLengthDivisions = 8; });
    const geo = new T.ExtrudeGeometry(shape, { depth: Math.max(0.5, dq - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 7, curveSegments: 10 });
    geo.translate(0, 0, b);
    smoothNormals(geo);
    const base = { geo, ext: half + b, d: dq, arr: Float32Array.from(geo.attributes.position.array) };
    BASES.set(key, base);
    return base;
  }
  function stretch(mesh, base, w, h) {
    const sx = Math.max(0, w / 2 - base.ext);
    const sy = Math.max(0, h / 2 - base.ext);
    const u = mesh.userData;
    if (u.base === base && Math.abs(u.w - w) < 0.25 && Math.abs(u.h - h) < 0.25) return;
    if (u.base !== base) {
      if (mesh.geometry && mesh.geometry !== base.geo) mesh.geometry.dispose();
      mesh.geometry = base.geo.clone();
    }
    const a = mesh.geometry.attributes.position.array;
    const o = base.arr;
    for (let i = 0; i < o.length; i += 3) { a[i] = o[i] + Math.sign(o[i]) * sx; a[i + 1] = o[i + 1] + Math.sign(o[i + 1]) * sy; a[i + 2] = o[i + 2]; }
    mesh.geometry.attributes.position.needsUpdate = true;
    u.base = base; u.w = w; u.h = h;
  }
  function clayMaterial(color, extra = {}) {
    return new T.MeshPhysicalMaterial({ color, roughness: 0.6, metalness: 0, sheen: 0.45, sheenRoughness: 0.85, sheenColor: new T.Color(0xFFFFFF), ...extra });
  }
  function meshFor(key, kind) {
    let m = GL.pool.get(key);
    if (!m || m.userData.kind !== kind) {
      if (m) { GL.bodies.remove(m); if (m.geometry && kind === 'slab') m.geometry.dispose(); }
      const geo = kind === 'bead' ? GL.sphere : kind === 'cone' ? GL.cone : new T.BufferGeometry();
      m = new T.Mesh(geo, clayMaterial(0xFFFFFF));
      m.userData = { kind };
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = true;
      GL.bodies.add(m);
      GL.pool.set(key, m);
    }
    m.visible = true;
    m.userData.used = true;
    return m;
  }
  function paint(m, p) {
    const mat = m.material;
    const c = p.color || CLAY.cream;
    if (m.userData.color !== c) { mat.color.set(c); m.userData.color = c; }
    const a = clamp01(p.alpha == null ? 1 : p.alpha);
    const tr = a < 0.995;
    if (mat.transparent !== tr) { mat.transparent = tr; mat.needsUpdate = true; }
    mat.opacity = a;
    const gloss = p.gloss || 0;
    if (mat.clearcoat !== gloss) { mat.clearcoat = gloss; mat.clearcoatRoughness = 0.25; }
    m.castShadow = a > 0.35 && !p.noShadow;
  }
  // One body per primitive: slab | bead | rod | cone.
  function glBody(p) {
    if (p.type === 'slab' || p.type === 'rod') {
      const m = meshFor(p.key, 'slab');
      const w = Math.max(1, p.w); const h = Math.max(1, p.h);
      const r = Math.max(1, Math.min(p.r, w / 2, h / 2));
      stretch(m, baseSlab(r, p.d), w, h);
      m.position.set(p.x, -p.y, p.z || 0);
      m.rotation.set(0, 0, -((p.rot || 0) * Math.PI) / 180);
      m.scale.set(p.sx || 1, p.sy || 1, 1);
      paint(m, p);
      return m;
    }
    if (p.type === 'bead') {
      const m = meshFor(p.key, 'bead');
      const r = Math.max(0.5, p.r);
      m.position.set(p.x, -p.y, (p.z || 0) + r * 0.62);
      m.rotation.set(0, 0, 0);
      m.scale.set(r * (p.sx || 1), r * (p.sy || 1), r * 0.78);
      paint(m, p);
      return m;
    }
    if (p.type === 'cone') {
      const m = meshFor(p.key, 'cone');
      m.position.set(p.x, -p.y, (p.z || 0) + p.r * 0.5);
      m.rotation.set(0, 0, -((p.rot || 0) * Math.PI) / 180 - Math.PI / 2);
      m.scale.set(p.r, p.len, p.r * 0.7);
      paint(m, p);
      return m;
    }
    return null;
  }

  // ─── 2D clay (no WebGL, and while three.js loads) ──────────────────────
  function rrPath(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function shade2d(ctx, p) {
    const a = clamp01(p.alpha == null ? 1 : p.alpha);
    if (a <= 0.002) return;
    ctx.save();
    ctx.globalAlpha *= a;
    const c = p.color || CLAY.cream;
    if (p.type === 'bead') {
      const r = p.r;
      ctx.translate(p.x, p.y); ctx.scale(p.sx || 1, p.sy || 1);
      ctx.shadowColor = 'rgba(58,46,34,0.22)'; ctx.shadowBlur = r * 0.9; ctx.shadowOffsetX = r * 0.18; ctx.shadowOffsetY = r * 0.32;
      const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.08, 0, 0, r * 1.05);
      g.addColorStop(0, mix(c, '#FFFFFF', 0.55)); g.addColorStop(0.45, c); g.addColorStop(1, mix(c, '#2A2018', 0.22));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      return;
    }
    const w = Math.max(1, p.w); const h = Math.max(1, p.h);
    const r = Math.min(p.r, w / 2, h / 2);
    ctx.translate(p.x, p.y);
    if (p.rot) ctx.rotate((p.rot * Math.PI) / 180);
    ctx.scale(p.sx || 1, p.sy || 1);
    const x = -w / 2; const y = -h / 2;
    const lift = Math.min(28, 6 + (p.d || 20) * 0.5);
    ctx.shadowColor = 'rgba(58,46,34,0.20)'; ctx.shadowBlur = lift * 1.6; ctx.shadowOffsetX = lift * 0.35; ctx.shadowOffsetY = lift * 0.6;
    rrPath(ctx, x, y, w, h, r);
    ctx.fillStyle = c; ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
    // Lit from the top left: a light top, a darker foot, a soft rim highlight.
    ctx.save();
    rrPath(ctx, x, y, w, h, r); ctx.clip();
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, 'rgba(255,255,255,0.34)'); g.addColorStop(Math.min(0.5, 30 / h + 0.08), 'rgba(255,255,255,0)'); g.addColorStop(Math.max(0.5, 1 - 26 / h), 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(40,28,16,0.16)');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.lineWidth = Math.max(2, Math.min(8, r * 0.3));
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    rrPath(ctx, x + 1.5, y + 1.5, w - 3, h - 3, Math.max(0, r - 1.5)); ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  // ─── Puffy type: the ES display font, extruded and lit (cached sprites) ─
  const SPRITES = new Map();
  const SPRITE_CAP = 260;
  // Draws a blurred copy of canvas `src` in colour `col` (the shadow trick:
  // works wherever canvas shadows do, no ctx.filter needed).
  function blurDraw(g, src, x, y, blur, col) {
    const off = src.width + 4000;
    g.save();
    g.shadowColor = col; g.shadowBlur = blur; g.shadowOffsetX = off; g.shadowOffsetY = 0;
    g.drawImage(src, x - off, y);
    g.restore();
  }
  function tinted(src, col, op = 'source-in') {
    const c = makeCanvas(src.width, src.height); const g = c.getContext('2d');
    g.drawImage(src, 0, 0); g.globalCompositeOperation = op; g.fillStyle = col; g.fillRect(0, 0, c.width, c.height);
    return c;
  }
  // face(g, ox, oy): draws the coloured words. box: { w, h } of the words, size: the type size.
  function puffy(key, box, size, face) {
    let sp = SPRITES.get(key);
    if (sp) { SPRITES.delete(key); SPRITES.set(key, sp); return sp; }
    const pad = Math.ceil(size * 0.22) + 8;
    const depth = Math.max(3, Math.round(size * 0.045));
    const cw = Math.ceil(box.w + pad * 2); const chh = Math.ceil(box.h + pad * 2 + depth);
    const F = makeCanvas(cw, chh); const fg = F.getContext('2d');
    fg.textBaseline = 'alphabetic'; fg.textAlign = 'left';
    face(fg, pad, pad);
    const out = makeCanvas(cw, chh); const g = out.getContext('2d');
    // The extrusion: the face in a deeper tone of its own colour, stacked
    // down (the clay's thickness), then the face on top.
    const side = tinted(F, 'rgba(24,16,10,0.26)', 'source-atop');
    for (let k = depth; k >= 1; k -= 1) g.drawImage(side, 0, k);
    g.drawImage(F, 0, 0);
    // The rounded edge: inside every letter, a broad soft light along the top
    // left edge and a soft shade along the bottom right (an inflated form).
    const o = Math.max(2, size * 0.05); const b = Math.max(4, size * 0.1);
    const lit = tinted(F, 'rgba(255,255,255,1)');
    const lg = lit.getContext('2d'); lg.globalCompositeOperation = 'destination-out'; blurDraw(lg, F, o, o * 1.2, b, '#000');
    const dark = tinted(F, 'rgba(16,10,4,1)');
    const dg = dark.getContext('2d'); dg.globalCompositeOperation = 'destination-out'; blurDraw(dg, F, -o * 0.8, -o, b, '#000');
    g.globalAlpha = 0.42; g.drawImage(dark, 0, 0);
    g.globalAlpha = 0.62; g.drawImage(lit, 0, 0);
    g.globalAlpha = 1;
    // A soft gloss on the upper half of every letter.
    const gl = tinted(F, 'rgba(255,255,255,1)');
    const glg = gl.getContext('2d'); glg.globalCompositeOperation = 'destination-in';
    const grad = glg.createLinearGradient(0, pad, 0, pad + box.h);
    grad.addColorStop(0, 'rgba(0,0,0,0.20)'); grad.addColorStop(0.45, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    glg.fillStyle = grad; glg.fillRect(0, 0, cw, chh);
    g.drawImage(gl, 0, 0);
    sp = { canvas: out, pad, depth };
    SPRITES.set(key, sp);
    if (SPRITES.size > SPRITE_CAP) SPRITES.delete(SPRITES.keys().next().value);
    return sp;
  }
  function blitPuffy(ctx, sp, x, y, size) {
    ctx.save();
    ctx.shadowColor = 'rgba(58,46,34,0.22)'; ctx.shadowBlur = Math.max(10, size * 0.2); ctx.shadowOffsetX = size * 0.04; ctx.shadowOffsetY = size * 0.1;
    ctx.drawImage(sp.canvas, x - sp.pad, y - sp.pad);
    ctx.restore();
  }

  // ─── The frame ─────────────────────────────────────────────────────────
  const CLEAR = 'rgba(0,0,0,0)';
  let lastKit = null;
  const zOf = z => Math.max(0, ((Number(z) || 20) - 10) * 2.6);
  // Bodies keep their shape: no squash and stretch (2026-12-01, mature clay).
  const REST = Object.freeze({ sx: 1, sy: 1 });
  function frame(ctx, tl, t, vis, kit) {
    if (state === 'idle') load();
    lastKit = kit;
    const own = new Map();
    const prims = [];
    const noop = () => {};
    const byId = new Map(vis.list.map(x => [x.el.id, x]));
    const isCheck = vis.list.some(x => /^mod\.ck\./.test(x.el.id));
    const add = (x, p) => { const o = kit.offsetOf(x); prims.push({ ...p, x: p.x + o.x, y: p.y + o.y }); };
    vis.list.forEach(x => {
      const { el, s } = x;
      const a = clamp01(s.alpha == null ? 1 : s.alpha);
      const sc = s.sc == null ? 1 : s.sc;
      const k = `${el.layer}|${el.id}`;
      const z = zOf(el.z);
      const dy = s.dy || 0;
      switch (el.kind) {
        case 'panel': case 'card': case 'field': case 'quotecard': {
          const cx = s.x + s.w / 2; const cy = s.y + s.h / 2 + dy;
          const W2 = s.w * sc * (s.sx == null ? 1 : s.sx); const H2 = s.h * sc * (s.sy == null ? 1 : s.sy);
          if (s.media) {
            const child = vis.list.find(c => c.el.kind === 'media' && c.el.parent === el.id);
            const asset = child && child.s.asset && tl.assets ? tl.assets[child.s.asset] : null;
            const tv = (asset && asset.kind === 'clip') || (child && /clip|presser/.test(child.s.kind || ''));
            add(x, { key: k, type: 'slab', x: cx, y: cy, w: W2, h: H2, r: tv ? 46 : 30, d: tv ? 40 : 26, z, color: tv ? CLAY.blue : CLAY.cream, alpha: a });
            add(x, { key: `${k}|screen`, type: 'slab', x: cx, y: cy, w: W2 - 2 * INSET(tv), h: H2 - 2 * INSET(tv), r: tv ? 26 : 12, d: 6, z: z + (tv ? 40 : 26) - 4, color: CLAY.screen, alpha: a, gloss: 0.8, noShadow: true });
            if (tv) [-1, 1].forEach(sd => add(x, { key: `${k}|foot${sd}`, type: 'slab', x: cx + sd * W2 * 0.32, y: cy + H2 / 2 + 12, w: 92, h: 30, r: 15, d: 26, z: Math.max(0, z - 6), color: mix(CLAY.blue, '#1B4F99', 0.35), alpha: a }));
            own.set(x, noop);
            return;
          }
          const chalk = clamp01(s.chalk);
          const checkBoard = isCheck && (el.id === 'mod.panel' || el.id === 'close.board');
          let color = chalk > 0.5 ? CLAY.ink : CLAY.cream;
          if (el.kind === 'field') color = CLAY.green;
          if (isHex(s.lead) && s.lead.toUpperCase() !== ES.white.toUpperCase()) color = softOf(s.lead);
          if (isHex(s.bar) && [ES.blue, ES.red].includes(s.bar.toUpperCase())) color = softOf(s.bar);
          if (checkBoard) {
            // The checklist is a clipboard: board, paper, metal clip.
            add(x, { key: k, type: 'slab', x: cx, y: cy, w: W2, h: H2, r: 34, d: 22, z, color: CLAY.brown, alpha: a });
            add(x, { key: `${k}|paper`, type: 'slab', x: cx, y: cy + 14, w: W2 - 48, h: H2 - 64, r: 16, d: 8, z: z + 22, color: chalk > 0.5 ? CLAY.ink : CLAY.cream, alpha: a });
            add(x, { key: `${k}|clip`, type: 'slab', x: cx, y: cy - H2 / 2 + 6, w: 190, h: 52, r: 18, d: 34, z: z + 24, color: CLAY.ink, alpha: a, gloss: 0.6 });
            add(x, { key: `${k}|ring`, type: 'bead', x: cx, y: cy - H2 / 2 - 18, r: 20, z: z + 26, color: CLAY.ink, alpha: a, gloss: 0.6 });
          } else {
            add(x, { key: k, type: 'slab', x: cx, y: cy, w: W2, h: H2, r: el.kind === 'card' ? Math.min(34, s.h / 3) : 40, d: el.kind === 'card' ? 26 : 22, z, color, alpha: a });
            if (isHex(s.bar)) add(x, { key: `${k}|bar`, type: 'slab', x: cx, y: s.y + dy + 22, w: Math.max(40, W2 - 64), h: 14, r: 7, d: 12, z: z + 24, color: clayOf(s.bar), alpha: a });
            if (isHex(s.lead) && s.lead.toUpperCase() !== ES.white.toUpperCase()) add(x, { key: `${k}|lead`, type: 'slab', x: s.x + 22, y: cy, w: 14, h: Math.max(20, H2 - 40), r: 7, d: 12, z: z + 24, color: clayOf(s.lead), alpha: a });
          }
          if (el.kind === 'field') own.set(x, () => kit.withState(ctx, s, s.x + s.w / 2, s.y + s.h / 2, () => {
            ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 5; ctx.lineCap = 'round';
            for (let i = 1; i < 5; i += 1) { const yy = s.y + (i * s.h) / 5; ctx.beginPath(); ctx.moveTo(s.x + 40, yy); ctx.lineTo(s.x + s.w - 40, yy); ctx.stroke(); }
          }));
          else own.set(x, noop);
          return;
        }
        case 'namecard': {
          add(x, { key: k, type: 'slab', x: s.x + s.w / 2, y: s.y + s.h / 2 + dy, w: s.w * sc, h: s.h * sc, r: 34, d: 26, z, color: CLAY.cream, alpha: a });
          own.set(x, () => kit.withState(ctx, s, s.x + s.w / 2, s.y + s.h / 2, () => {
            const pm = kit.PILL(kit.TS.caption);
            const photo = { x: s.x + 20, y: s.y + 20, w: s.w - 40, h: s.h - 40 - pm.h - 16 };
            const shot = tl.tracks.video.find(v => v.layer === el.layer && v.el === el.id);
            ctx.save(); rrPath(ctx, photo.x, photo.y, photo.w, photo.h, 22); ctx.clip();
            const logo = !s.asset && s.logo && kit.env.images ? kit.env.images[s.logo] : null;
            if (kit.mediaSize(logo)) { ctx.fillStyle = ES.paper; ctx.fillRect(photo.x, photo.y, photo.w, photo.h); kit.drawLogo(ctx, logo, photo.x + photo.w * 0.12, photo.y + photo.h * 0.12, photo.w * 0.76, photo.h * 0.76); } else kit.drawMediaInto(ctx, photo, { asset: s.asset, kind: 'photo' }, shot);
            ctx.restore();
            ctx.font = kit.dFont(kit.TS.caption); ctx.fillStyle = ES.ink; ctx.textAlign = 'left';
            ctx.fillText(s.name || '', s.x + 28, s.y + s.h - 26 - (pm.h - pm.baseline) + 4);
            if (s.tag) kit.drawPill(ctx, { x: s.x + 32, y: photo.y + photo.h - kit.PILL(kit.TS.body).h - 16, size: kit.TS.body, fill: kit.accent.fill, ink: kit.accent.ink, text: s.tag, alpha: 1 });
          }));
          return;
        }
        case 'media': {
          const ps = x.parentState;
          if (!ps) return;
          const asset = s.asset && tl.assets ? tl.assets[s.asset] : null;
          const tv = (asset && asset.kind === 'clip') || /clip|presser/.test(s.kind || '');
          const inset = INSET(tv);
          own.set(x, () => {
            const rect = { x: ps.x + inset, y: ps.y + inset + (ps.dy || 0), w: ps.w - 2 * inset, h: ps.h - 2 * inset };
            const shot = tl.tracks.video.find(v => v.layer === el.layer && v.el === el.id);
            kit.withState(ctx, { alpha: s.alpha * (ps.alpha == null ? 1 : ps.alpha), sc: ps.sc }, ps.x + ps.w / 2, ps.y + ps.h / 2, () => {
              ctx.save();
              rrPath(ctx, rect.x, rect.y, rect.w, rect.h, tv ? 24 : 12); ctx.clip();
              kit.drawMediaInto(ctx, rect, s, shot);
              if (asset) {
                // The screen's curve: a soft inner shade and a glass highlight.
                const g = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
                g.addColorStop(0, 'rgba(18,18,18,0.20)'); g.addColorStop(0.18, 'rgba(18,18,18,0)'); g.addColorStop(0.75, 'rgba(18,18,18,0)'); g.addColorStop(1, 'rgba(18,18,18,0.28)');
                ctx.fillStyle = g; ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
                if (tv) { const gl = ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w * 0.6, rect.y + rect.h * 0.5); gl.addColorStop(0, 'rgba(255,255,255,0.16)'); gl.addColorStop(0.5, 'rgba(255,255,255,0.04)'); gl.addColorStop(0.51, 'rgba(255,255,255,0)'); ctx.fillStyle = gl; ctx.fillRect(rect.x, rect.y, rect.w, rect.h); }
                if (asset.kind === 'clip' && shot) {
                  const a0 = kit.ambClock(shot.inMs); const span = Math.max(1, kit.ambClock(shot.outMs) - a0);
                  const qq = clamp01((kit.ambClock(t) - a0) / span);
                  ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(rect.x, rect.y + rect.h - 10, rect.w, 10);
                  ctx.fillStyle = kit.accent.fill; ctx.fillRect(rect.x, rect.y + rect.h - 10, rect.w * qq, 10);
                }
              }
              ctx.restore();
              // The bezel's lip over the picture edge.
              ctx.save(); ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(18,18,30,0.22)'; rrPath(ctx, rect.x + 1, rect.y + 1, rect.w - 2, rect.h - 2, tv ? 24 : 12); ctx.stroke(); ctx.restore();
            });
          });
          return;
        }
        case 'cutout': {
          // A TV cut-out: the real player stands in front of a clay TV.
          const bx = s.x + s.w * 0.08; const by = s.y + s.h * 0.24; const bw = s.w * 0.84; const bh = s.h * 0.74;
          add(x, { key: k, type: 'slab', x: bx + bw / 2, y: by + bh / 2 + dy, w: bw * sc, h: bh * sc, r: 44, d: 40, z, color: CLAY.blue, alpha: a });
          add(x, { key: `${k}|screen`, type: 'slab', x: bx + bw / 2, y: by + bh / 2 + dy, w: bw * sc - 56, h: bh * sc - 56, r: 24, d: 6, z: z + 36, color: CLAY.blueSoft, alpha: a, noShadow: true });
          own.set(x, () => kit.withState(ctx, s, s.x + s.w / 2, s.y + s.h / 2, () => {
            const cut = kit.env.cutouts && kit.env.cutouts[s.asset];
            const sz = kit.mediaSize(cut);
            if (sz) {
              const [iw, ih] = sz; const kk = Math.min((s.h * 1.06) / ih, s.w / iw);
              const dw = iw * kk; const dh = ih * kk;
              ctx.save(); ctx.shadowColor = 'rgba(40,30,20,0.30)'; ctx.shadowBlur = 34; ctx.shadowOffsetX = 12; ctx.shadowOffsetY = 18;
              ctx.drawImage(cut, s.x + (s.w - dw) / 2, s.y + s.h - dh, dw, dh); ctx.restore();
            } else {
              const shot = tl.tracks.video.find(v => v.layer === el.layer && v.el === el.id);
              const r2 = { x: bx + 28, y: by + 28, w: bw - 56, h: bh - 56 };
              ctx.save(); rrPath(ctx, r2.x, r2.y, r2.w, r2.h, 24); ctx.clip(); kit.drawMediaInto(ctx, r2, { asset: s.asset, kind: 'photo' }, shot); ctx.restore();
            }
          }));
          return;
        }
        case 'rect': {
          if (!(s.w > 1.5) || !(s.h > 0)) { own.set(x, noop); return; }
          const track = Boolean(s.track);
          const pill = Boolean(s.sheen) || /^mod\.q\.bar$/.test(el.id);
          const r = track || pill ? s.h / 2 : Math.min(12, s.h / 2);
          const w = Math.max(s.w, pill ? Math.min(s.h, s.w) : s.w);
          add(x, { key: k, type: 'slab', x: s.x + w / 2, y: s.y + s.h / 2 + dy, w, h: s.h, r, d: track ? 8 : Math.max(12, s.h * 0.86), z: track ? z : z + 4, color: track ? CLAY.groove : clayOf(s.fill), alpha: a, gloss: pill ? 0.15 : 0 });
          own.set(x, noop);
          return;
        }
        case 'dot': {
          if (/^mod\.sc\.p\d/.test(el.id)) return; // the scatter's field stays a fine print
          const q = REST;
          add(x, { key: k, type: 'bead', x: s.x, y: s.y + dy, r: Math.max(1, s.r * sc * (s.stroke ? 1.12 : 1)), z, color: clayOf(s.fill), alpha: a, sx: q.sx, sy: q.sy, gloss: 0.12 });
          own.set(x, noop);
          return;
        }
        case 'line': {
          if (s.dash) return;
          const p = s.p == null ? 1 : clamp01(s.p);
          if (p <= 0) { own.set(x, noop); return; }
          const x2 = s.x1 + (s.x2 - s.x1) * p; const y2 = s.y1 + (s.y2 - s.y1) * p;
          const len = Math.hypot(x2 - s.x1, y2 - s.y1);
          const th = Math.max(10, (s.lw || 4) * 1.5);
          const ang = (Math.atan2(y2 - s.y1, x2 - s.x1) * 180) / Math.PI;
          const lineA = a * (s.alpha == null ? 1 : 1);
          add(x, { key: k, type: 'rod', x: (s.x1 + x2) / 2, y: (s.y1 + y2) / 2 + dy, w: Math.max(th, len + th * 0.6), h: th, r: th / 2, d: th * 0.9, rot: ang, z: z + 2, color: clayOf(s.stroke), alpha: lineA });
          if (s.head && p > 0.6) add(x, { key: `${k}|head`, type: 'cone', x: x2, y: y2 + dy, r: th * 1.5 * clamp01((p - 0.6) / 0.4), len: th * 3, rot: ang, z: z + 2, color: clayOf(s.stroke), alpha: lineA });
          own.set(x, noop);
          return;
        }
        case 'chip': {
          const q = REST;
          add(x, { key: k, type: 'slab', x: s.x + s.w / 2, y: s.y + s.h / 2 + dy, w: s.w * sc, h: s.h * sc, r: Math.min(s.w, s.h) * 0.3, d: 26, z, color: clayOf(s.fill), alpha: a, sx: q.sx, sy: q.sy });
          own.set(x, () => kit.drawEl(ctx, { ...x, s: { ...s, fill: CLEAR, line: 0, sx: (s.sx == null ? 1 : s.sx) * q.sx, sy: (s.sy == null ? 1 : s.sy) * q.sy } }));
          return;
        }
        case 'teamchip': {
          const logo = s.logo && kit.env.images ? kit.env.images[s.logo] : null;
          const has = Boolean(kit.mediaSize(logo));
          add(x, { key: k, type: 'slab', x: s.x + s.w / 2, y: s.y + s.h / 2 + dy, w: (s.w + (has ? 16 : 0)) * sc, h: (s.h + (has ? 16 : 0)) * sc, r: s.w * 0.3, d: 24, z, color: has ? CLAY.cream : CLAY.ink, alpha: a });
          own.set(x, () => kit.withState(ctx, s, s.x + s.w / 2, s.y + s.h / 2, () => {
            if (has) { kit.drawLogo(ctx, logo, s.x, s.y, s.w, s.h); return; }
            if (!s.text) return;
            ctx.fillStyle = ES.white; ctx.font = kit.dFont(kit.TS.label); ctx.textAlign = 'center';
            ctx.fillText(s.text, s.x + s.w / 2, s.y + s.h / 2 + (kit.CAP * kit.TS.label) / 2);
            ctx.textAlign = 'left';
          }));
          return;
        }
        case 'slot': {
          add(x, { key: k, type: 'slab', x: s.x + s.w / 2, y: s.y + s.h / 2 + dy, w: s.w * sc, h: s.h * sc, r: 20, d: 22, z, color: CLAY.cream, alpha: a });
          const f = clamp01(s.f);
          if (f > 0.02) { const hh = (s.h - 20) * f; add(x, { key: `${k}|fill`, type: 'slab', x: s.x + s.w / 2, y: s.y + s.h - 10 - hh / 2 + dy, w: (s.w - 20) * sc, h: hh * sc, r: Math.min(14, hh / 2), d: 12, z: z + 22, color: clayOf(s.fill), alpha: a }); }
          own.set(x, noop);
          return;
        }
        case 'calendar': {
          add(x, { key: k, type: 'slab', x: s.x + s.w / 2, y: s.y + s.h / 2 + dy, w: s.w * sc, h: s.h * sc, r: 36, d: 28, z, color: CLAY.cream, alpha: a });
          add(x, { key: `${k}|band`, type: 'slab', x: s.x + s.w / 2, y: s.y + 62 + dy, w: s.w * sc - 28, h: 96, r: 26, d: 12, z: z + 28, color: CLAY.red, alpha: a });
          [0.25, 0.75].forEach((f, i) => add(x, { key: `${k}|ring${i}`, type: 'rod', x: s.x + s.w * f, y: s.y + dy, w: 22, h: 58, r: 11, d: 18, z: z + 34, color: CLAY.ink, alpha: a, gloss: 0.5 }));
          own.set(x, () => kit.withState(ctx, s, s.x + s.w / 2, s.y + s.h / 2, () => {
            ctx.fillStyle = ES.white; ctx.font = kit.dFont(kit.TS.caption); ctx.textAlign = 'center';
            ctx.fillText(`${s.month}${s.year ? ` ${s.year}` : ''}`, s.x + s.w / 2, s.y + 62 + (kit.CAP * kit.TS.caption) / 2);
            ctx.textAlign = 'left';
            const big = String(s.big || '');
            const size = big.length > 2 ? kit.TS.display : kit.TS.statXL;
            puffyText(ctx, kit, big, size, ES.ink, s.x + s.w / 2, s.y + 124 + (s.h - 124) / 2 + (kit.CAP * size) / 2, 'center');
          }));
          return;
        }
        case 'button': {
          const q = REST;
          add(x, { key: k, type: 'slab', x: s.x + s.w / 2, y: s.y + s.h / 2 + dy, w: s.w * sc, h: s.h * sc, r: 50, d: 44, z, color: clayOf(s.fill), alpha: a, sx: q.sx, sy: q.sy, gloss: 0.15 });
          own.set(x, () => kit.withState(ctx, { ...s, sx: (s.sx == null ? 1 : s.sx) * q.sx, sy: (s.sy == null ? 1 : s.sy) * q.sy }, s.x + s.w / 2, s.y + s.h / 2, () => {
            const logo = s.logo && kit.env.images ? kit.env.images[s.logo] : null;
            const plate = kit.mediaSize(logo) ? s.h - 48 : 0;
            if (plate) { ctx.save(); rrPath(ctx, s.x + 24, s.y + 24, plate, plate, 24); ctx.fillStyle = CLAY.cream; ctx.fill(); ctx.restore(); kit.drawLogo(ctx, logo, s.x + 24, s.y + 24, plate, plate); }
            const tx = s.x + (plate ? plate + 48 : 0); const tw = s.w - (plate ? plate + 48 : 0);
            const size = kit.tSize(s.text, [s.size || kit.TS.h2, kit.TS.caption], tw - 96);
            ctx.font = kit.dFont(size); ctx.fillStyle = s.ink || ES.white; ctx.textAlign = 'center';
            ctx.fillText(s.text, tx + tw / 2, s.y + s.h / 2 + (kit.CAP * size) / 2);
            ctx.textAlign = 'left';
          }));
          return;
        }
        case 'orchip': {
          add(x, { key: k, type: 'bead', x: s.x, y: s.y + dy, r: s.r * sc, z: z + 30, color: CLAY.ink, alpha: a, gloss: 0.3 });
          own.set(x, () => kit.withState(ctx, s, s.x, s.y, () => { ctx.font = kit.dFont(kit.TS.label); ctx.fillStyle = ES.white; ctx.textAlign = 'center'; ctx.fillText(s.text, s.x, s.y + (kit.CAP * kit.TS.label) / 2); ctx.textAlign = 'left'; }));
          return;
        }
        case 'pill': {
          const b = kit.pillBox(s);
          const q = REST;
          const ph = b.h;
          add(x, { key: k, type: 'slab', x: b.x + b.w / 2, y: b.y + ph / 2 + dy, w: b.w * sc, h: ph * sc, r: ph * 0.32, d: Math.min(26, ph * 0.42), z: z + 6, color: s.line ? CLAY.cream : clayOf(s.fill), alpha: a, sx: q.sx, sy: q.sy });
          own.set(x, () => kit.drawPill(ctx, { ...s, fill: CLEAR, line: 0, bubble: 0, sx: (s.sx == null ? 1 : s.sx) * q.sx, sy: (s.sy == null ? 1 : s.sy) * q.sy }));
          return;
        }
        case 'headline': {
          own.set(x, () => puffyPara(ctx, kit, { ...s, steps: kit.headSteps(s.lines), maxLines: s.lines || 2 }, true));
          return;
        }
        case 'para': {
          if (el.id === 'close.prompt') own.set(x, () => puffyPara(ctx, kit, s, false));
          return;
        }
        case 'text': {
          if ((s.size || 0) >= kit.TS.h2 && s.font !== 's' && !s.chip) own.set(x, () => puffyValue(ctx, kit, s));
          return;
        }
        default:
      }
    });
    if (state === 'webgl' && GL) {
      renderBodies(prims);
      ctx.drawImage(GL.canvas, 0, 0, W, H);
    } else {
      prims.sort((p, q) => (p.z || 0) - (q.z || 0)).forEach(p => shade2d(ctx, p));
    }
    return own;
  }
  const INSET = tv => (tv ? 30 : 20);
  function renderBodies(prims) {
    GL.pool.forEach(m => { m.userData.used = false; });
    prims.forEach(p => glBody(p));
    GL.pool.forEach(m => { if (!m.userData.used) m.visible = false; });
    GL.bodies.visible = true;
    GL.renderer.render(GL.scene, GL.camera);
  }
  // Puffy words: a paragraph (headline or the close prompt) laid out exactly
  // as the engine lays it (wrapEm), one cached sprite per layout.
  function puffyPara(ctx, kit, s, isHead) {
    const steps = s.steps || [kit.TS.h2, kit.TS.caption];
    const lay = kit.wrap(s.text, steps, s.w, s.maxLines || 2, isHead ? kit.TS.h2 : Infinity, s.h || Infinity);
    const lh = Math.round(lay.size * 0.92);
    const font = kit.dFont(lay.size);
    const boxH = (lay.lines.length - 1) * lh + kit.CAP * lay.size + lay.size * 0.12;
    const key = `P|${s.text}|${s.w}|${lay.size}|${lay.lines.length}|${s.align || ''}|${s.em || ''}|${s.color || ''}|${s.emLast || ''}`;
    const sp = puffy(key, { w: s.w, h: boxH }, lay.size, (g, ox, oy) => {
      g.font = font;
      lay.lines.forEach((line, i) => {
        let lx = ox + (s.align === 'center' ? (s.w - line.w) / 2 : 0);
        const ly = oy + kit.CAP * lay.size + i * lh;
        line.toks.forEach((tk, j) => {
          const em = tk.em || (s.emLast && i === lay.lines.length - 1 && !lay.lines.some(l => l.toks.some(q => q.em)));
          g.fillStyle = em ? (s.em || ES.blue) : faceOf(s.color);
          g.fillText(tk.w, lx, ly);
          lx += tk.ww + (j < line.toks.length - 1 ? lay.space : 0);
        });
      });
    });
    kit.withState(ctx, s, s.x + s.w / 2, s.y + (lay.lines.length * lh) / 2, () => blitPuffy(ctx, sp, s.x, s.y, lay.size));
  }
  function puffyText(ctx, kit, text, size, color, x, y, align = 'left') {
    const font = kit.dFont(size);
    const w = kit.M(text, font);
    const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    const top0 = y - kit.CAP * size;
    const sp = puffy(`T|${text}|${size}|${color}`, { w, h: kit.CAP * size + size * 0.12 }, size, (g, ox, oy) => { g.font = font; g.fillStyle = faceOf(color); g.fillText(text, ox, oy + kit.CAP * size); });
    blitPuffy(ctx, sp, left, top0, size);
    return { x: left, w };
  }
  function puffyValue(ctx, kit, s) {
    const text = kit.textOf(s);
    const size = kit.fitStep(text, s.size, s.maxW);
    const font = kit.dFont(size);
    const w = kit.M(text, font);
    const x = s.align === 'center' ? s.x - w / 2 : s.align === 'right' ? s.x - w : s.x;
    kit.withState(ctx, { ...s, rot: 0 }, x + w / 2, s.y - (kit.CAP * size) / 2, () => puffyText(ctx, kit, text, size, s.color || ES.ink, x, s.y, 'left'));
  }

  // A caption word on clay: the same ES pill box and fill (ink or ES blue),
  // with rounded ends, a lit top and a soft lift (2D: captions sit over everything).
  function capPill(ctx, x, top, w, h, fill) {
    shade2d(ctx, { type: 'slab', x: x + w / 2, y: top + h / 2, w: Math.ceil(w) - 3, h, r: h * 0.3, d: 22, color: fill, alpha: 1 });
  }

  // ─── The clay ground ───────────────────────────────────────────────────
  function ground(ctx, tl, w, h) {
    ctx.fillStyle = '#F3F0EA';
    ctx.fillRect(0, 0, w, h);
    if (typeof ctx.createLinearGradient !== 'function') return;
    const lin = ctx.createLinearGradient(0, 0, 0, h);
    lin.addColorStop(0, 'rgba(255,255,255,0.55)'); lin.addColorStop(0.5, 'rgba(255,255,255,0)'); lin.addColorStop(1, 'rgba(120,100,80,0.10)');
    ctx.fillStyle = lin; ctx.fillRect(0, 0, w, h);
    const g = ctx.createRadialGradient(w * 0.28, h * 0.22, 0, w * 0.28, h * 0.22, h * 0.75);
    g.addColorStop(0, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // A faint ES-blue glow behind the mark's corner: tinted, never a colour field.
    const b = ctx.createRadialGradient(w, 0, 0, w, 0, h * 0.5);
    b.addColorStop(0, 'rgba(10,125,250,0.07)'); b.addColorStop(1, 'rgba(10,125,250,0)');
    ctx.fillStyle = b; ctx.fillRect(0, 0, w, h);
    void tl;
  }

  return { frame, ground, capPill, load, settle, mode, hasWebGL, CLAY, THREE_URL, clayOf, get lastKit() { return lastKit; } };
}));
