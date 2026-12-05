/*
 * FrameUp Compose: Generate's "Creative" output. A composed design is a JSON
 * scene spec (canvas size + ordered layers) that this file builds from a
 * composition archetype, checks against the ES guidelines, and draws on a
 * canvas (the Generate preview and the 1080+ export use the same code).
 *
 *   FrameUpCompose.ARCHETYPES            the composition library (29 recipes + 17 v3 looks)
 *   FrameUpCompose.TONES / tonePalette   v3 tone families, contrast-checked
 *   FrameUpCompose.normalizeInput(input) the shared input shape (photos / cutouts / headshots / logos with url)
 *   FrameUpCompose.fits(id, input)       can this archetype be made from it?
 *   FrameUpCompose.build(id, input, v)   -> scene (v = variant 0..2)
 *   FrameUpCompose.candidates(id, input) -> 2-3 scenes (variants)
 *   FrameUpCompose.makePalette(colors)   -> palette from team / league colours
 *   FrameUpCompose.checkScene(scene)     -> { ok, errors, fixes } (ES guideline gate)
 *   FrameUpCompose.applyFix(scene, op)   -> scene (the art director's one fix)
 *   FrameUpCompose.render(scene, canvas, { scale }) -> report (browser only)
 *   FrameUpCompose.scoreReport(report)   -> free heuristic score (0-5) + issues
 *
 * Layers: background, photo, cutout, text, number, shape, logo, chart, pill.
 * Effects (layer.fx): shadow, glow, inner shadow, opacity, blend, rotate,
 * 3D tilt. Photo / cut-out treatments: duotone and tritone gradient maps with
 * an S-curve, auto levels, depth blur, newsprint halftone, gradient (fade)
 * masks, shape masks, vignette, rim light and die-cut sticker edges on
 * cut-outs, photo-in-type knockouts. Shapes add light leaks, starbursts,
 * gauges, film sprockets, ticket perforations and foil sheen. Type is set on
 * cap-height boxes with size-aware tracking, balanced lines and no widows; a
 * render-time contrast guard recolours (flat field) or scrims (busy photo)
 * any text that measures under 3:1 (4.5:1 small). Fonts (owner, 2026-12-01):
 * every word on a design is Acumin Pro Condensed Black ("Acumin Post" 900,
 * fonts/acumin-post-legacy.otf); the roles below only change tracking and
 * leading. If the face does not load, render() throws (no Roboto artwork).
 * Every pill is the editor's Cover pill (frameup-rules PILL). The ES logo is never a free layer: the renderer always draws the ES
 * mark top-right (top-left with a swipe button), 122x104, 50px in, last.
 * UMD: window.FrameUpCompose in the browser, module.exports under Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FrameUpCompose = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = '2026-11-23-gen5';
  const SIZES = { portrait: { w: 1080, h: 1350 }, story: { w: 1080, h: 1920 }, square: { w: 1080, h: 1080 } };
  const SAFE = 50;
  const LOGO = { w: 122, h: 104 };
  // The ES pill (frameup-rules.js PILL: the editor's Cover pill). Node
  // requires the rulebook; the browser reads window.FrameUpRules when the page
  // loads it; a page that loads only this file uses the same numbers inline
  // (scripts/test-pill-rules.mjs keeps the copies equal).
  const RULES = (() => {
    try { if (typeof module === 'object' && module.exports && typeof require === 'function') return require('./frameup-rules.js'); } catch (error) { /* inline copy below */ }
    return typeof self !== 'undefined' && self.FrameUpRules ? self.FrameUpRules : null;
  })();
  const PILL = RULES?.PILL || Object.freeze({
    family: 'Acumin Post', file: 'fonts/acumin-post-legacy.otf', weight: 900, upper: true, letterSpacing: 0, radius: 0,
    size: 130, height: 122, padLeft: 18.4, padRight: 21.88, edgeGap: 1, rowGap: 1, minSize: 84,
    heightRatio: 122 / 130, padLeftRatio: 18.4 / 130, padRightRatio: 21.88 / 130, bestChars: [10, 16], mistContrast: 2.4,
  });
  // ── gen-type (LANE 1, 2026-12-01): Acumin Pro Condensed Black for all artwork text ──
  // One face for every role (headlines, labels, numbers, names, body lines).
  // The role keys stay so layouts keep their tracking and leading; each one is
  // the same Black face at 900. No Roboto in the stack: a face that fails to
  // load blocks the render (ensureFonts) instead of drawing a fallback.
  const ARTWORK_FONT = Object.freeze({ family: PILL.family || 'Acumin Post', file: PILL.file || 'fonts/acumin-post-legacy.otf', weight: 900, name: 'Acumin Pro Condensed Black' });
  const ARTWORK_STACK = `"${ARTWORK_FONT.family}", sans-serif`;
  const FONTS = { display: ARTWORK_STACK, condensed: ARTWORK_STACK, body: ARTWORK_STACK, pill: ARTWORK_STACK };
  const FONT_WEIGHT = { display: 900, condensed: 900, body: 900, pill: 900 };
  // ── end gen-type block ──
  const LAYER_TYPES = ['background', 'photo', 'cutout', 'text', 'number', 'shape', 'logo', 'chart', 'pill'];
  const ROLES = ['kicker', 'headline', 'highlight', 'body', 'number', 'label', 'quote', 'name'];
  const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'hard-light', 'lighten', 'darken', 'color-dodge'];
  const MAX_LAYERS = 34;
  // Effect limits the gate enforces (pro finish, never at the cost of reading).
  const FX_LIMITS = {
    textRotate: 8, imageRotate: 12, skew: 0.12, photoBlur: 28, grain: 0.14, grit: 0.22, texture: 0.26, leak: 0.6, glowAlpha: 0.85, glowBlur: 100,
    mist: 0.9, minType: 22,
  };
  // Fixes the art director may ask for (one round, applied in code).
  const FIXES = ['bigger-number', 'bigger-headline', 'shorter-headline', 'darker-mist', 'more-contrast', 'less-clutter', 'swap-palette', 'move-headline-up', 'brighten-photo', 'darken-photo', 'more-depth', 'add-scrim'];
  // ES vector art (no AI, free): the zero-cost stand-in for concept art.
  const PROC_ART = ['trophy', 'golf-ball', 'football', 'basketball', 'lights', 'cards', 'money'];

  // ─── Colour helpers ─────────────────────────────────────────────────────
  const hexRe = /^#[0-9a-f]{6}$/i;
  const normHex = value => {
    const text = String(value || '').trim();
    if (/^#[0-9a-f]{3}$/i.test(text)) return `#${text.slice(1).split('').map(c => c + c).join('')}`.toUpperCase();
    return hexRe.test(text) ? text.toUpperCase() : '';
  };
  const rgb = hex => {
    const h = normHex(hex) || '#000000';
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  };
  const toHex = ([r, g, b]) => `#${[r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  const mix = (a, b, t) => toHex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t));
  const lum = hex => {
    const [r, g, b] = rgb(hex).map(v => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const sat = hex => {
    const [r, g, b] = rgb(hex).map(v => v / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    return max === 0 ? 0 : (max - min) / max;
  };
  const rgba = (hex, alpha) => `rgba(${rgb(hex).join(',')},${alpha})`;

  const ES = { blue: '#0A7DFA', navy: '#033162', black: '#000000', white: '#FFFFFF', ink: '#111111', paper: '#F4F2EE', grey: '#9AA3AE' };

  // ─── ES pills (the editor's rules, frameup-rules.js) ───────────────────
  // pillMetrics(size, cap): box height, side padding, top padding, baseline and
  // the touching row step for one pill row. pillTextColor(pair, others): the
  // pair's mist when it reads (>= 2.4:1), else white or black.
  const pillMetrics = RULES?.pillMetrics || ((size, cap, scale = 1) => {
    const h = size * PILL.heightRatio;
    const capH = cap > 0 ? cap : size * 0.68;
    const topPad = Math.max(0, Math.round((h - capH) * 0.5));
    const baseline = Math.min(topPad + capH, h - Math.round(2 * scale));
    const step = Math.max(Math.round(h * 0.55), h - topPad + Math.round(PILL.edgeGap * scale)) + Math.round(PILL.rowGap * scale);
    return { size, h, padLeft: size * PILL.padLeftRatio, padRight: size * PILL.padRightRatio, topPad, baseline, step, cap: capH };
  });
  const pillTextColor = RULES?.pillTextColor || ((pair = {}, others = []) => {
    const bg = pair?.background || '#1A1A1A';
    const low = String(bg).toLowerCase();
    let mist = pair.mist && pair.mist.toLowerCase() !== low ? pair.mist : '';
    if (!mist) mist = (others || []).find(o => o?.background && o.background.toLowerCase() !== low)?.background || '';
    if (!mist) mist = pair.foreground && pair.foreground.toLowerCase() !== low ? pair.foreground : low === '#000000' ? '#FFFFFF' : '#000000';
    if (mist.toLowerCase() !== low && contrast(bg, mist) >= PILL.mistContrast) return mist;
    const candidates = [mist, '#FFFFFF', '#000000'].filter((c, i, arr) => c && c.toLowerCase() !== low && arr.findIndex(x => x.toLowerCase() === c.toLowerCase()) === i);
    return candidates.sort((a, b) => contrast(bg, b) - contrast(bg, a))[0] || '#FFFFFF';
  });
  // The text on a pill of colour bg: the brand-kit pair's rule when bg is the
  // pair's background, else the same rule with the layer's colour as the mist.
  function pillInk(bg, preferred, palette = {}) {
    const pair = palette?.pair;
    if (pair?.background && normHex(pair.background) === normHex(bg)) return pillTextColor(pair, palette.pairs || []);
    return pillTextColor({ background: normHex(bg) || '#1A1A1A', mist: normHex(preferred) || '' });
  }

  // A palette from up to three brand colours (team kit, logo library, league).
  // Roles: bg (dark field), bg2 (second field), ink (text on bg), accent
  // (highlight / numbers on bg), paper (light band), paperInk, mist (bg at 90%).
  // allowed: every colour the scene may use (the palette, its shades, ES colours).
  // pair / pairs: the brand-kit pair ({ background, foreground, mist }) and
  // the rest of its entry's pairs; pills use it as the editor does.
  const cleanPair = x => (x && normHex(x.background) ? { background: normHex(x.background), foreground: normHex(x.foreground) || '', mist: normHex(x.mist) || '' } : null);
  function makePalette(colors = [], { name = '', mode = 'dark', pair = null, pairs = [] } = {}) {
    const list = colors.map(normHex).filter(Boolean);
    const base = list.length ? list : [ES.navy, ES.blue];
    const byDark = [...base].sort((a, b) => lum(a) - lum(b));
    let bg = byDark[0];
    // A field needs to be dark enough for white type; deepen bright team colours.
    if (lum(bg) > 0.08) bg = mix(bg, '#000000', lum(bg) > 0.3 ? 0.72 : 0.45);
    const accentPool = base.filter(c => contrast(c, bg) >= 3).sort((a, b) => (sat(b) + lum(b) * 0.4) - (sat(a) + lum(a) * 0.4));
    let accent = accentPool[0] || (contrast(ES.blue, bg) >= 3 ? ES.blue : '#FFFFFF');
    if (normHex(accent) === normHex(bg)) accent = '#FFFFFF';
    const accent2 = accentPool.find(c => c !== accent) || mix(accent, '#FFFFFF', 0.35);
    const ink = contrast('#FFFFFF', bg) >= contrast('#000000', bg) ? '#FFFFFF' : '#000000';
    const lightPool = base.filter(c => lum(c) > 0.45);
    const paper = lightPool[0] && sat(lightPool[0]) > 0.25 ? lightPool[0] : ES.paper;
    const paperInk = contrast(bg, paper) >= 4.5 ? bg : '#000000';
    const bg2 = mix(bg, accent, 0.18);
    const palette = { name: name || 'ES', bg, bg2, ink, accent, accent2, paper, paperInk, mist: bg, mode, base: base.slice(0, 4) };
    if (cleanPair(pair)) Object.assign(palette, { pair: cleanPair(pair), pairs: (pairs || []).map(cleanPair).filter(Boolean).slice(0, 8) });
    if (mode === 'light') Object.assign(palette, { bg: paper, ink: paperInk, paper: bg, paperInk: ink, bg2: mix(paper, accent, 0.12) });
    finishPalette(palette, base);
    // Variants and the swap-palette fix draw with the flipped palette: allow its roles too.
    palette.allowed = flipPalette(palette).allowed;
    return palette;
  }
  // Derived roles every archetype can lean on, all contrast-checked:
  //   onAccent  text on an accent block (pills, bands): the best of bg / white / black
  //   inkSoft   secondary text on bg (ink pulled 25% toward bg, still >= 4.5:1)
  //   deep      a darker bg for depth (vignettes, under-bands)
  //   tone      tritone ramp for photos: deep shadow, team colour mid, light
  //   rim       rim-light colour for cut-outs (the accent, lifted)
  function finishPalette(p, base = []) {
    // Text on an accent pill, the editor's rule: the brand-kit pair's text when
    // the accent is the pair's background, else the field colour when it reads
    // (purple on gold, >= 2.4:1), else white or black.
    const pair = cleanPair(p.pair);
    p.onAccent = pair && pair.background === normHex(p.accent) ? pillTextColor(pair, p.pairs || []) : pillTextColor({ background: normHex(p.accent) || '#FFFFFF', mist: normHex(p.bg) });
    // The brand-kit pill: the pair's background when it stands off the field, else the accent.
    p.pillBg = pair && contrast(pair.background, p.bg) >= 1.5 ? pair.background : p.accent;
    p.pillInk = pillInk(p.pillBg, p.onAccent, p);
    p.inkSoft = contrast(mix(p.ink, p.bg, 0.25), p.bg) >= 4.5 ? mix(p.ink, p.bg, 0.25) : p.ink;
    p.deep = mix(p.bg, '#000000', 0.45);
    p.rim = mix(p.accent, '#FFFFFF', 0.35);
    p.tone = [mix(p.bg, '#000000', 0.55), sat(p.accent) > 0.35 ? mix(p.accent, p.bg, 0.35) : mix(p.bg, '#FFFFFF', 0.35), mix(p.accent, '#FFFFFF', 0.82)];
    const shades = [];
    base.concat([p.bg, p.accent, p.accent2, p.paper]).forEach(c => [0.2, 0.45, 0.7].forEach(t => shades.push(mix(c, '#000000', t), mix(c, '#FFFFFF', t))));
    // Panel tints: the field lifted toward its ink / accent (cards, tracks, slabs).
    for (let k = 0; k <= 12; k += 1) shades.push(mix(p.bg, p.ink, 0.04 + k * 0.02));
    [0.08, 0.12, 0.18, 0.28, 0.35].forEach(t => shades.push(mix(p.bg, p.accent, t), mix(p.accent, p.bg, t)));
    p.allowed = [...new Set([...base, p.bg, p.bg2, p.ink, p.accent, p.accent2, p.paper, p.paperInk, p.onAccent, p.inkSoft, p.deep, p.rim, p.pillBg, p.pillInk, ...(pair ? [pair.background, pair.foreground, pair.mist] : []), ...p.tone, ES.blue, ES.black, ES.white, ES.ink, ES.paper, ES.navy, ES.grey, '#000000', '#FFFFFF', ...shades, ...(p.allowed || [])].filter(Boolean).map(normHex))];
    return p;
  }
  // The same palette, light/dark swapped (a variant and the swap-palette fix).
  function flipPalette(p) {
    const flipped = { ...p, bg: p.paper, ink: p.paperInk, paper: p.bg, paperInk: p.ink, bg2: mix(p.paper, p.accent, 0.12), mode: p.mode === 'light' ? 'dark' : 'light' };
    if (contrast(flipped.accent, flipped.bg) < 2.6) flipped.accent = contrast(p.bg, flipped.bg) >= 3 ? p.bg : flipped.ink;
    return finishPalette(flipped, []);
  }

  // ─── Small text helpers ─────────────────────────────────────────────────
  const clean = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim();
  // Caps as typed: a name particle the person typed ("McDavid") and an
  // acronym's plural ("MVPs") keep their small letters (same as the layout core).
  const upper = value => {
    const t = clean(value);
    let u = t.toUpperCase();
    for (const m of t.matchAll(/\bMc(?=[A-Z])|\b[A-Z]{2,}(s)\b/g)) u = `${u.slice(0, m.index)}${m[0]}${u.slice(m.index + m[0].length)}`;
    return u;
  };
  const words = value => clean(value).split(' ').filter(Boolean);
  const squashed = value => clean(value).toLowerCase();
  const digitsIn = text => (String(text || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []);

  // ─── Inputs ─────────────────────────────────────────────────────────────
  // input = {
  //   size: 'portrait'|'story'|'square', palette, sport,
  //   kicker, headline, highlight: [words], body, label,
  //   number: { prefix, value, suffix, label, factId },     // the hero number
  //   numbers: [{ value, display, label, factId }],          // grids / charts
  //   compare: { title, a: { label, value, display }, b: {...}, unit },
  //   score: { a: { name, value, logo }, b: { name, value, logo }, tag },
  //   record: { value, label, logo },
  //   quote: { text, by },
  //   photo: { src, focus: {x, y} }, photos: [{ src, label, focus }],
  //   cutout: { src }, art: { src } ('proc:trophy' = ES vector art),
  //   logos: [{ src, name }], sides: [{ title, number, label, logo, photo, palette }],
  //   facts: [{ id, text, source }], swipe: false,
  // }
  const has = {
    number: i => Boolean(i.number?.value),
    numbers: (i, n) => (i.numbers || []).filter(x => x?.display || x?.value).length >= n,
    photo: i => Boolean(i.photo?.src),
    photos: (i, n) => (i.photos || []).filter(x => x?.src).length >= n,
    cutout: i => Boolean(i.cutout?.src),
    art: i => Boolean(i.art?.src),
    compare: i => Boolean(i.compare?.a?.value && i.compare?.b?.value),
    score: i => Boolean(i.score?.a?.value && i.score?.b?.value),
    record: i => Boolean(i.record?.value),
    quote: i => Boolean(i.quote?.text),
    sides: i => (i.sides || []).filter(s => s?.number?.value || s?.title).length >= 2,
    headline: i => Boolean(clean(i.headline)),
    units: i => {
      const n = Number(String(i.number?.value || '').replace(/,/g, ''));
      return Number.isInteger(n) && n >= 8 && n <= 200 && !i.number?.prefix && !i.number?.suffix;
    },
  };

  // Common pieces every archetype uses.
  function frame(input) {
    const size = SIZES[input.size] || SIZES.portrait;
    let palette = input.palette?.allowed ? input.palette : makePalette(input.palette?.colors || []);
    if (!palette.onAccent) palette = finishPalette({ ...palette }, []);
    return { W: size.w, H: size.h, p: palette };
  }
  const kickerPill = (input, p, x = SAFE, y = SAFE + 12, opts = {}) => (clean(input.kicker) ? {
    type: 'pill', role: 'kicker', text: upper(input.kicker), x, y, h: opts.h || 58, color: opts.color || p.onAccent, bg: opts.bg || p.accent, maxW: opts.maxW || 700, align: opts.align || 'left',
  } : null);
  // ES mist: the team colour, peaking at exactly 90% (SM-04). strength is kept
  // for old callers but never exceeds the guideline.
  const mist = (W, H, p, from = 0.45, strength = 0.9, color = null) => {
    const peak = Math.min(FX_LIMITS.mist, strength);
    return { type: 'shape', shape: 'gradient', mist: true, x: 0, y: Math.round(H * from), w: W, h: H - Math.round(H * from), color: color || p.mist, stops: [[0, 0], [0.42, peak * 0.62], [0.7, peak * 0.92], [1, peak]] };
  };
  const headlineText = (input, p, box, opts = {}) => ({
    type: 'text', role: 'headline', text: upper(input.headline), ...box,
    font: 'display', size: opts.size || 150, minSize: opts.minSize || 56, maxLines: opts.maxLines || 3, lineHeight: opts.lineHeight || 0.9,
    color: opts.color || p.ink, align: opts.align || 'left', valign: opts.valign || 'bottom',
    highlight: { words: (input.highlight || []).map(upper), color: opts.highlightColor || p.accent },
    ...(opts.box ? { box: opts.box } : {}),
    ...(opts.fx ? { fx: opts.fx } : {}),
  });
  const numberLayer = (n, box, color, opts = {}) => ({
    type: 'number', role: 'number', prefix: clean(n.prefix), value: clean(n.value), suffix: clean(n.suffix), label: upper(opts.noLabel ? '' : n.label),
    factId: n.factId || '', ...box, color, unitColor: opts.unitColor || color, labelColor: opts.labelColor || color,
    align: opts.align || 'left', size: opts.size || 600, labelSize: opts.labelSize || 40, ...(opts.fx ? { fx: opts.fx } : {}),
  });
  const grain = (opacity = 0.08) => ({ type: 'shape', shape: 'grain', x: 0, y: 0, w: 0, h: 0, opacity });
  // gen5: the board's gritty print texture (overlay, under the type layers' reading).
  const grit = (opacity = 0.12) => ({ type: 'shape', shape: 'grain', kind: 'grit', x: 0, y: 0, w: 0, h: 0, opacity });


  // ─── Generate v3: shared input shape + tone families ───────────────────
  // The shared input (agents B / C) carries photos / cut-outs / headshots /
  // logos as { url, ... }; older callers use { src }. normalizeInput accepts
  // both, fills input.photo / input.cutout from the ranked lists when they are
  // missing, and never fails on absent fields (each branch works alone).
  //   input.photos    = [{ url, width, height, person?, team?, kind, focal?, score, source, rights }]
  //   input.cutouts   = [{ url, width, height, person?, fromPhoto, bbox? }]
  //   input.headshots = [{ url, person, team? }]
  //   input.logos     = [{ url, team, league }]
  //   input.tone      = 'light'|'paper'|'vivid'|'dark'|'duotone'|'editorial'|'esblue'
  const TONES = ['light', 'paper', 'vivid', 'dark', 'duotone', 'editorial', 'esblue'];
  const LIGHT_TONES = new Set(['light', 'paper', 'editorial']);
  // gen4 (owner: "no sport tag on designs"): a kicker that is only a sport,
  // league or tour name is dropped; "CHIEFS · NFL" keeps "CHIEFS" only when
  // it is more than a tag (the composer drops team-only kickers itself).
  const SPORT_TAG = /^(?:nfl|nba|mlb|nhl|wnba|mls|nwsl|pga|pga tour|lpga|lpga tour|liv|liv golf|atp|wta|f1|formula 1|formula one|nascar|indycar|ufc|wwe|boxing|mma|ncaa|ncaaf|ncaab|cfb|cbb|cbb men|cbb women|college football|college basketball|golf|tennis|soccer|football|basketball|baseball|hockey|racing|motorsport|epl|premier league|la liga|serie a|bundesliga|ligue 1|uefa|fifa|olympics|xfl|ufl|big 12|big ten|sec|acc|pac-12)$/i;
  function cleanKicker(kicker, sport = '') {
    const parts = clean(kicker).split(/\s*[·|•\/]\s*/).map(clean).filter(Boolean);
    const sportName = clean(sport).toLowerCase();
    const kept = parts.filter(part => !SPORT_TAG.test(part) && part.toLowerCase() !== sportName);
    return kept.length === parts.length ? clean(kicker) : kept.join(' · ');
  }
  const srcOf = x => (x && typeof x === 'object' ? String(x.src || x.url || '') : typeof x === 'string' ? x : '');
  function normalizeInput(input = {}) {
    if (!input || typeof input !== 'object') return {};
    const out = { ...input };
    const asImage = x => {
      const src = srcOf(x);
      if (!src) return null;
      if (!x || typeof x !== 'object') return { src };
      // Framing: the box with its head point folded into focus (see focusOf).
      const focus = focusOf(x);
      const same = JSON.stringify(focus) === JSON.stringify(x.focus);
      return x.src === src && same ? x : { ...x, src, ...(focus && !same ? { focus } : {}) };
    };
    const uniq = list => {
      const seen = new Set();
      return list.filter(x => x && !seen.has(x.src) && seen.add(x.src));
    };
    const extra = uniq((Array.isArray(input.photos) ? input.photos : []).map(asImage));
    const hero = asImage(input.photo);
    if (hero) {
      out.photo = hero;
      if (Array.isArray(input.photos)) out.photos = extra.filter(p => p.src !== hero.src);
    } else if (extra.length) {
      // Ranked list (shared shape): the best photo is the hero, the rest support it.
      out.photo = extra[0];
      out.photos = extra.slice(1);
    }
    const cuts = uniq([asImage(input.cutout), ...(Array.isArray(input.cutouts) ? input.cutouts : []).map(asImage)]);
    if (cuts.length) {
      // Prefer the cut-out made from the hero photo (same light, same moment).
      const own = out.photo ? cuts.find(c => c.fromPhoto && c.fromPhoto === out.photo.src) : null;
      out.cutout = asImage(input.cutout) || own || cuts[0];
      out.cutouts = cuts;
    }
    if (Array.isArray(input.headshots)) out.headshots = uniq(input.headshots.map(asImage));
    // Split screens and quote pairs carry their own photos: framed the same way.
    if (Array.isArray(input.sides)) out.sides = input.sides.map(sd => (sd?.photo && typeof sd.photo === 'object' && asImage(sd.photo) ? { ...sd, photo: asImage(sd.photo) } : sd));
    if (Array.isArray(input.quotes)) out.quotes = input.quotes.map(q => (q?.photo && typeof q.photo === 'object' && asImage(q.photo) ? { ...q, photo: asImage(q.photo) } : q));
    if (Array.isArray(input.logos)) out.logos = input.logos.map(l => { const im = asImage(l); return im ? { ...im, name: l.name || l.team || '' } : null; }).filter(Boolean);
    if (input.tone != null && !TONES.includes(input.tone)) delete out.tone;
    // gen4: never a sport / league tag ("MLB", "CHIEFS · NFL") as a kicker.
    if ('kicker' in input) out.kicker = cleanKicker(input.kicker, input.sport);
    return out;
  }
  const allPhotos = i => [i.photo, ...(i.photos || [])].filter(x => x?.src);
  const allCutouts = i => (i.cutouts?.length ? i.cutouts : i.cutout?.src ? [i.cutout] : []).filter(x => x?.src);
  // The photo a cut-out came from (the blurred field behind it), else the hero photo.
  const sourcePhoto = i => {
    const from = i.cutout?.fromPhoto;
    return (from && allPhotos(i).find(p => p.src === from)) || (from ? { src: from } : null) || i.photo || null;
  };

  // A colour pushed toward black or white until it reads on `on` at `need`:1.
  function readable(color, on, need = 4.5) {
    let c = normHex(color) || '#000000';
    const toward = lum(on) > 0.35 ? '#000000' : '#FFFFFF';
    for (let k = 0; k < 14 && contrast(c, on) < need; k += 1) c = mix(c, toward, 0.14);
    return contrast(c, on) >= need ? c : toward;
  }
  const bestInk = (on, list = ['#FFFFFF', '#000000']) => list.map(normHex).filter(Boolean).sort((a, b) => contrast(b, on) - contrast(a, on))[0];
  // The team's colours (primary first) behind a palette.
  function teamColors(p = {}) {
    const list = (p.base?.length ? p.base : [p.accent, p.bg, p.accent2]).map(normHex).filter(Boolean);
    return list.length ? [...new Set(list)] : [ES.blue, ES.navy];
  }
  // The colour a team is known by: the first colour unless it is near black,
  // near white or grey, then the most saturated.
  function signature(cols) {
    const first = cols[0];
    if (first && sat(first) > 0.25 && lum(first) > 0.02 && lum(first) < 0.8) return first;
    return cols.slice().sort((a, b) => sat(b) - sat(a))[0] || ES.blue;
  }

  // A palette for one tone family. Every role is contrast-checked:
  //   ink on bg 4.5:1 (ES blue: 3:1, display sizes only; inkSmall is 4.5:1), accent on bg 3:1 (display sizes), boxInk on box 4.5:1,
  //   boxHi on box 3:1, tagInk on tag 4.5:1.
  // Extra roles: box / boxInk / boxHi (ES highlight boxes behind headline
  // lines), tag / tagInk (small label tags under numbers), rule (hairlines),
  // treat (photo treatment the tone asks for), tone (the family name).
  function tonePalette(p, tone = 'dark') {
    const cols = teamColors(p);
    const sig = signature(cols);
    const byDark = cols.slice().sort((a, b) => lum(a) - lum(b));
    const darkest = byDark[0];
    const other = cols.find(c => c !== sig && Math.sqrt(colorDist(c, sig)) > 90) || '';
    let r;
    switch (tone) {
      case 'light':
      case 'paper':
      case 'editorial': {
        const bg = tone === 'paper' ? '#EBEAE6' : '#FFFFFF';
        const ink = tone === 'editorial' ? '#000000' : ES.ink;
        const reads = cols.filter(c => contrast(c, bg) >= 3).sort((a, b) => sat(b) - sat(a));
        const accent = contrast(sig, bg) >= 3 ? sig : reads.find(c => sat(c) > 0.25) || (reads[0] && sat(sig) < 0.5 ? reads[0] : readable(tone === 'editorial' && sat(sig) < 0.2 ? ES.blue : sig, bg, 3));
        const box = tone === 'editorial' ? '#FFFFFF' : lum(darkest) < 0.06 ? darkest : readable(sig, '#FFFFFF', 4.5);
        r = {
          bg, bg2: mix(bg, '#000000', 0.06), ink, accent, accent2: other ? readable(other, bg, 3) : accent,
          paper: '#FFFFFF', paperInk: ink, mist: bg, mode: 'light',
          box, boxInk: tone === 'editorial' ? '#000000' : '#FFFFFF', boxHi: tone === 'editorial' ? accent : '', tag: ink, tagInk: bg, rule: mix(ink, bg, 0.2),
          treat: tone === 'editorial' ? 'mono' : '',
        };
        break;
      }
      case 'vivid': {
        // The team colour as the field (OKC orange, Lakers gold): never murky.
        let bg = sig;
        if (lum(bg) > 0.7) bg = mix(bg, '#000000', 0.25);
        const ink = bestInk(bg, ['#FFFFFF', '#000000', ...cols.filter(c => c !== bg)]);
        const accentPool = cols.filter(c => c !== sig && contrast(c, bg) >= 3);
        const accent = accentPool[0] || ink;
        r = {
          bg, bg2: mix(bg, '#000000', 0.22), ink, accent, accent2: ink,
          paper: '#FFFFFF', paperInk: readable(darkest, '#FFFFFF', 4.5), mist: bg, mode: 'dark',
          box: '#FFFFFF', boxInk: readable(bg, '#FFFFFF', 4.5), boxHi: '', tag: '#FFFFFF', tagInk: readable(bg, '#FFFFFF', 4.5), rule: ink,
          treat: '',
        };
        break;
      }
      case 'esblue': {
        r = {
          bg: ES.blue, bg2: mix(ES.blue, ES.navy, 0.45), ink: '#FFFFFF', accent: '#FFFFFF', accent2: ES.navy,
          paper: '#FFFFFF', paperInk: ES.navy, mist: ES.navy, mode: 'dark',
          box: '#FFFFFF', boxInk: ES.navy, boxHi: readable(sig, '#FFFFFF', 3), tag: ES.navy, tagInk: '#FFFFFF', rule: '#FFFFFF',
          treat: '',
        };
        break;
      }
      case 'duotone':
      case 'dark':
      default: {
        const bg = lum(darkest) < 0.012 ? darkest : mix(darkest, '#000000', lum(darkest) > 0.15 ? 0.78 : 0.55);
        const accent = readable(sig, bg, 3);
        const box = sig;
        r = {
          bg, bg2: mix(bg, sig, 0.18), ink: '#FFFFFF', accent, accent2: other ? readable(other, bg, 3) : mix(accent, '#FFFFFF', 0.35),
          paper: ES.paper, paperInk: '#000000', mist: bg, mode: 'dark',
          box, boxInk: bestInk(box), boxHi: '', tag: accent, tagInk: bestInk(accent), rule: mix('#FFFFFF', bg, 0.55),
          treat: tone === 'duotone' ? 'duotone' : '',
        };
      }
    }
    // Pills in the brand-kit pair (the editor's Cover pill) when the pair's
    // background stands off this tone's field; ES blue keeps its own boxes.
    const kit = cleanPair(p.pair);
    if (kit && tone !== 'esblue' && contrast(kit.background, r.bg) >= 1.5) {
      r.box = kit.background;
      r.boxInk = pillTextColor(kit, p.pairs || []);
    }
    // A second colour for highlighted words inside a box, only when it reads.
    if (!r.boxHi) {
      const hi = cols.concat([ES.blue]).filter(c => normHex(c) !== normHex(r.box) && contrast(c, r.box) >= 3).sort((a, b) => sat(b) - sat(a))[0];
      r.boxHi = hi || r.boxInk;
    }
    if (contrast(r.boxHi, r.box) < 3) r.boxHi = r.boxInk;
    // Small type (under 60px) straight on the field: ink when it reaches 4.5:1,
    // else the better of black / white (white on ES blue is 3.9:1, display only).
    r.inkSmall = contrast(r.ink, r.bg) >= 4.5 ? r.ink : bestInk(r.bg);
    const pal = finishPalette({ name: p.name || 'ES', base: cols, ...r, toneName: tone, ...(kit ? { pair: kit, pairs: p.pairs || [] } : {}) }, cols);
    // Duotone ramp (photo shadows in the field colour, highlights in the team colour).
    pal.duo = [mix(pal.bg, '#000000', 0.4), readable(sig, '#000000', 3.2), mix(sig, '#FFFFFF', 0.86)];
    pal.allowed = [...new Set([...pal.allowed, ...[r.box, r.boxInk, r.boxHi, r.tag, r.tagInk, r.rule, r.inkSmall, ...pal.duo, '#EBEAE6', mix('#EBEAE6', '#000000', 0.06), mix('#FFFFFF', '#000000', 0.06)].map(normHex).filter(Boolean)])];
    return pal;
  }
  // Which tone an archetype draws: the director's input.tone when the archetype
  // supports it, else its first tone. Variant 2 crosses light/dark so the three
  // candidates never share one mood.
  function toneFor(archetype, input = {}, variant = 0) {
    const list = archetype.tones || ['dark'];
    const want = input.tone && list.includes(input.tone) ? input.tone : list[0];
    if (variant !== 2 || list.length < 2) return want;
    const cross = list.find(t => LIGHT_TONES.has(t) !== LIGHT_TONES.has(want));
    return cross || list[(list.indexOf(want) + 1) % list.length];
  }
  // Photo treatment props for a tone (mono = editorial B&W, duotone = team ramp).
  const treatFor = (pal, extra = {}) => (pal.treat === 'mono' ? { grayscale: true, levels: true, ...extra } : pal.treat === 'duotone' ? { tritone: pal.duo, curve: 1.2, ...extra } : { ...extra });

  // ─── The composition library ────────────────────────────────────────────
  // Each archetype: id, name, what it is, focal element, needs (fits), and a
  // build(input, variant) that returns layers. Variants: 0 default, 1 mirrored
  // or re-cropped, 2 palette swap / alternate emphasis.
  const ARCHETYPES = [
    {
      id: 'hero-number', name: 'Hero cut-out + giant number', focal: 'athlete',
      about: 'A player cut out in front of a giant stat number, headline low.',
      needs: 'a person with an ES photo (cut out) + one number',
      kinds: ["count", "money", "pct", "person"],
      fits: i => has.cutout(i) && has.number(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const mirror = v === 1;
        const pal = v === 2 ? flipPalette(p) : p;
        const numBox = { x: SAFE, y: 150, w: W - SAFE * 2, h: 620 };
        return [
          { type: 'background', fill: { kind: 'radial', colors: [pal.bg2, pal.bg], at: { x: mirror ? 0.3 : 0.7, y: 0.35 } }, texture: 'halftone', textureColor: pal.accent, textureOpacity: 0.16 },
          numberLayer(input.number, numBox, pal.accent, { align: mirror ? 'left' : 'right', size: 640, noLabel: true, fx: { opacity: 0.96 } }),
          { type: 'cutout', src: input.cutout.src, x: mirror ? 280 : 0, y: 210, w: 800, h: H - 210, anchor: 'bottom', fx: { shadow: { color: '#000000', blur: 40, x: 0, y: 18, alpha: 0.55 } } },
          mist(W, H, pal, 0.62, 0.95),
          kickerPill(input, pal),
          headlineText(input, pal, { x: SAFE, y: H - 440, w: W - SAFE * 2, h: 260 }, { size: 140, maxLines: 2 }),
          { type: 'text', role: 'label', text: upper(input.number.label), x: SAFE, y: H - SAFE - 92, w: W - SAFE * 2, h: 60, font: 'condensed', size: 40, minSize: 26, maxLines: 1, color: pal.accent, align: 'left', tracking: 2 },
          { type: 'shape', shape: 'rect', x: SAFE, y: H - SAFE - 18, w: 160, h: 10, color: pal.accent },
          grain(0.07),
        ];
      },
    },
    {
      id: 'prize-poster', name: 'Prize focus', focal: 'art',
      about: 'The prize (trophy, cheque, cards) as hero art with the money number over it.',
      needs: 'a money / prize number (+ concept art)',
      kinds: ["money"],
      fits: i => has.number(i) && (has.art(i) || has.photo(i)),
      build(input, v) {
        const { W, H, p } = frame(input);
        const pal = v === 2 ? flipPalette(p) : p;
        const art = input.art?.src || input.photo.src;
        const isArt = Boolean(input.art?.src);
        const artBox = v === 1 ? { x: 140, y: 110, w: 800, h: 660 } : { x: 190, y: 130, w: 700, h: 620 };
        return [
          { type: 'background', fill: { kind: 'radial', colors: [mix(pal.bg, pal.accent, 0.28), pal.bg], at: { x: 0.5, y: 0.4 } }, texture: 'rays', textureColor: pal.accent, textureOpacity: 0.12 },
          isArt
            ? { type: 'photo', role: 'art', src: art, ...artBox, mask: 'none', fit: 'contain', fx: { glow: { color: pal.accent, blur: 90, alpha: 0.55 } } }
            : { type: 'photo', src: art, x: 0, y: 0, w: W, h: 980, mask: 'rect', duotone: [pal.bg, pal.accent], fx: { opacity: 0.75 } },
          mist(W, H, pal, 0.5, 0.96),
          kickerPill(input, pal),
          numberLayer(input.number, { x: SAFE, y: v === 1 ? 640 : 690, w: W - SAFE * 2, h: 420 }, pal.ink, { align: 'center', size: 440, unitColor: pal.accent, labelColor: pal.accent, labelSize: 42, fx: { shadow: { color: '#000000', blur: 34, x: 0, y: 12, alpha: 0.55 } } }),
          headlineText(input, pal, { x: SAFE, y: H - SAFE - 180, w: W - SAFE * 2, h: 180 }, { size: 96, maxLines: 2, align: 'center' }),
          ...(input.logos?.[0]?.src ? [{ type: 'logo', kind: 'league', src: input.logos[0].src, x: SAFE, y: H - SAFE - 230, w: 0, h: 0, hidden: true }] : []),
          grain(0.08),
        ];
      },
    },
    {
      id: 'big-number', name: 'Big-number poster', focal: 'number',
      about: 'A single number fills the poster; a short line explains it.',
      needs: 'one number',
      kinds: ["count", "money", "pct", "record"],
      fits: i => has.number(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const pal = v === 1 ? flipPalette(p) : p;
        // gen4: the photo used to sit behind the number at 38% (washed out,
        // "murky"); the big-number poster is now the clean type-and-data
        // option and the planner gives photos to the photo-led looks.
        const photo = false;
        // gen4: with the player's cut-out, the board's "1000+" stats post: the
        // number on the left, the player standing on the right (never washed out).
        const cutOn = has.cutout(input) && H >= 1300 && H < 1900;
        // Vertical rhythm per canvas. 4:5 is the original poster, unchanged.
        // 9:16 grows the number, the headline and the body into the extra
        // height (the 4:5 positions left the lower third empty); 1:1 tightens
        // the stack so the headline and the body no longer collide. Every box
        // stays inside the 50px safe area and clear of the ES mark zone.
        const L = H >= 1900
          ? { bar: [320, 760], num: [290, 820], size: 760, labelSize: 56, rule: 1190, head: [1230, 500], headSize: 170, headLines: 4, body: [H - SAFE - 100, 100], bodySize: 40 }
          : H <= 1100
            ? { bar: [230, 400], num: [212, 440], size: 470, labelSize: 40, rule: 690, head: [714, 220], headSize: 104, headLines: 2, body: [H - SAFE - 56, 56], bodySize: 30 }
            : { bar: [220, 520], num: [200, 600], size: 640, labelSize: 48, rule: 880, head: [910, 330], headSize: 130, headLines: 3, body: [H - SAFE - 60, 60], bodySize: 34 };
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, texture: 'grain', textureOpacity: 0.1 },
          ...(photo ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', duotone: [pal.bg, mix(pal.bg, pal.ink, 0.55)], fx: { opacity: 0.38, blend: pal.mode === 'light' ? 'multiply' : 'screen' } }] : []),
          ...(cutOn ? [{ type: 'cutout', src: input.cutout.src, x: Math.round(W * 0.44), y: Math.round(H * 0.24), w: Math.round(W * 0.56), h: H - Math.round(H * 0.24), anchor: 'bottom', fx: { shadow: { color: '#000000', blur: 34, x: 0, y: 14, alpha: 0.45 } } }, mist(W, H, pal, 0.62, 0.9)] : []),
          { type: 'shape', shape: 'rect', x: SAFE, y: L.bar[0], w: 14, h: L.bar[1], color: pal.accent },
          kickerPill(input, pal),
          numberLayer(input.number, { x: SAFE + 40, y: L.num[0], w: cutOn ? Math.round(W * 0.44) - SAFE - 40 : W - SAFE * 2 - 40, h: L.num[1] }, pal.accent, { size: L.size, labelColor: pal.ink, labelSize: L.labelSize }),
          { type: 'shape', shape: 'rect', x: SAFE, y: L.rule, w: W - SAFE * 2, h: 4, color: pal.ink, opacity: 0.5 },
          headlineText(input, pal, { x: SAFE, y: L.head[0], w: W - SAFE * 2, h: L.head[1] }, { size: L.headSize, maxLines: L.headLines, valign: 'top' }),
          ...(clean(input.body) ? [{ type: 'text', role: 'body', text: clean(input.body), x: SAFE, y: L.body[0], w: W - SAFE * 2, h: L.body[1], font: 'body', size: L.bodySize, minSize: 24, maxLines: 2, color: pal.ink, align: 'left', valign: 'bottom', fx: { opacity: 0.85 } }] : []),
        ];
      },
    },
    {
      id: 'split-versus', name: 'Split screen', focal: 'contrast',
      about: 'Two sides on a diagonal split: two stories, teams or players, each with its number.',
      needs: 'two stories, teams or players, each with a number',
      kinds: ["money", "count"],
      fits: i => has.sides(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const [a, b] = input.sides;
        const pa = a.palette?.allowed ? a.palette : p;
        const pb = b.palette?.allowed ? b.palette : flipPalette(p);
        const cut = v === 1 ? [[0, 0], [W, 0], [W, 560], [0, 760]] : [[0, 0], [W, 0], [W, 600], [0, 720]];
        const band = H - 290;
        const sideLayers = (side, pal, top) => {
          const list = [];
          // Top side: logo + title, then its number. Bottom side (under the cut): the same, right-aligned.
          const head = top ? 150 : cut[2][1] + 40;
          const numY = top ? 270 : cut[2][1] + 150;
          const numH = top ? 300 : band - numY - 30;
          if (side.photo?.src) list.push({ type: 'photo', src: side.photo.src, focus: side.photo.focus, x: 0, y: top ? 0 : cut[2][1] - 40, w: W, h: top ? cut[3][1] : band - cut[2][1] + 40, mask: top ? 'poly' : 'rect', points: top ? cut : null, duotone: [pal.bg, mix(pal.bg, pal.ink, 0.45)], fx: { opacity: top ? 0.6 : 0.4 } });
          if (side.logo?.src) list.push({ type: 'logo', kind: 'league', src: side.logo.src, x: top ? SAFE : W - SAFE - 110, y: head, w: 110, h: 110 });
          if (side.title) list.push({ type: 'text', role: 'kicker', text: upper(side.title), x: top ? SAFE + (side.logo?.src ? 130 : 0) : W - SAFE - 130 - 560, y: head + 22, w: 560, h: 66, font: 'condensed', size: 50, minSize: 28, maxLines: 1, color: pal.ink, align: top ? 'left' : 'right', valign: 'middle', tracking: 2 });
          if (side.number?.value) list.push(numberLayer(side.number, { x: SAFE, y: numY, w: W - SAFE * 2, h: numH }, pal.accent, { align: top ? 'left' : 'right', size: 330, labelColor: pal.ink, labelSize: 40 }));
          return list;
        };
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pb.bg] }, texture: 'grain', textureOpacity: 0.08 },
          ...sideLayers(b, pb, false),
          { type: 'shape', shape: 'poly', points: cut, color: pa.bg, x: 0, y: 0, w: W, h: 0 },
          ...sideLayers(a, pa, true),
          { type: 'shape', shape: 'poly', points: [[0, cut[3][1]], [W, cut[2][1]], [W, cut[2][1] + 16], [0, cut[3][1] + 16]], color: pa.accent, x: 0, y: 0, w: W, h: 0 },
          { type: 'shape', shape: 'rect', x: 0, y: band, w: W, h: H - band, color: mix(pa.bg, '#000000', 0.35) },
          { type: 'shape', shape: 'rect', x: 0, y: band, w: W, h: 10, color: pa.accent },
          headlineText(input, { ...pa, ink: '#FFFFFF' }, { x: SAFE, y: band + 40, w: W - SAFE * 2, h: H - band - 40 - SAFE }, { size: 110, maxLines: 2, align: 'left', valign: 'middle' }),
          grain(0.06),
        ];
      },
    },
    {
      id: 'magazine-cover', name: 'Magazine cover', focal: 'athlete',
      about: 'Full-bleed photo, a masthead-size kicker, a stacked cover headline and cover lines.',
      needs: 'an ES photo of the subject',
      kinds: ["person", "score", "none"],
      fits: i => has.photo(i) && has.headline(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const lines = (input.numbers || []).filter(n => n.display).slice(0, 2);
        const right = v === 1;
        return [
          { type: 'background', fill: { kind: 'solid', colors: [p.bg] } },
          { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', ...(v === 2 ? { duotone: [p.bg, mix(p.accent, '#FFFFFF', 0.35)] } : {}) },
          { type: 'shape', shape: 'gradient', x: 0, y: 0, w: W, h: 330, color: p.bg, stops: [[0, 0.75], [1, 0]] },
          mist(W, H, p, 0.48, 0.94),
          { type: 'text', role: 'kicker', text: upper(input.kicker), x: SAFE, y: SAFE + 4, w: 760, h: 120, font: 'display', size: 120, minSize: 60, maxLines: 1, color: p.ink, align: 'left', tracking: 1, fx: { shadow: { color: '#000000', blur: 18, x: 0, y: 4, alpha: 0.35 } } },
          { type: 'shape', shape: 'rect', x: SAFE, y: SAFE + 136, w: 220, h: 12, color: p.accent },
          ...lines.map((n, k) => ({ type: 'text', role: 'label', text: upper(`${n.display} ${n.label || ''}`), x: right ? SAFE : W - SAFE - 330, y: 660 + k * 110, w: 330, h: 96, font: 'condensed', size: 40, minSize: 26, maxLines: 2, color: p.ink, align: right ? 'left' : 'right', highlight: { words: [upper(n.display)], color: p.accent } })),
          headlineText(input, p, { x: SAFE, y: H - SAFE - 400, w: W - SAFE * 2, h: 400 }, { size: 170, maxLines: 3 }),
          grain(0.06),
        ];
      },
    },
    {
      id: 'scoreboard', name: 'Scoreboard', focal: 'number',
      about: 'A final score as a broadcast scoreboard: logos, both scores, the key stats as a ticker.',
      needs: 'a final score between two teams',
      kinds: ["score"],
      fits: i => has.score(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const { a, b } = input.score;
        const win = Number(a.value) >= Number(b.value) ? 'a' : 'b';
        const chips = (input.numbers || []).filter(n => n.display).slice(0, 3);
        const row = (team, y, isWin) => [
          { type: 'shape', shape: 'rect', x: SAFE, y, w: W - SAFE * 2, h: 190, color: isWin ? p.accent : mix(p.bg, '#FFFFFF', 0.08), radius: 10 },
          ...(team.logo ? [{ type: 'logo', kind: 'team', src: team.logo, x: SAFE + 30, y: y + 25, w: 140, h: 140 }] : []),
          { type: 'text', role: 'name', text: upper(team.name), x: SAFE + 200, y: y + 40, w: 520, h: 110, font: 'display', size: 100, minSize: 50, maxLines: 1, color: isWin ? p.bg : p.ink, align: 'left', valign: 'middle' },
          { type: 'number', role: 'number', value: clean(team.value), prefix: '', suffix: '', label: '', x: W - SAFE - 260, y: y + 12, w: 230, h: 166, color: isWin ? p.bg : p.ink, align: 'right', size: 170, factId: input.score.factId || '' },
        ];
        return [
          { type: 'background', fill: { kind: 'linear', colors: [p.bg, mix(p.bg, '#000000', 0.5)], angle: 90 }, texture: 'grid', textureColor: p.accent, textureOpacity: 0.08 },
          ...(has.cutout(input) && v !== 2 ? [
            { type: 'text', role: 'label', text: upper(input.score.a.name), x: SAFE, y: 150, w: W - SAFE * 2, h: 330, font: 'display', size: 330, minSize: 120, maxLines: 1, color: p.accent, align: 'center', valign: 'middle', fx: { opacity: 0.16 } },
            { type: 'cutout', src: input.cutout.src, x: v === 1 ? 60 : 200, y: 110, w: 680, h: 560, anchor: 'bottom', fx: { opacity: 1, shadow: { color: '#000000', blur: 30, x: 0, y: 10, alpha: 0.5 } } }] : []),
          ...(has.photo(input) && !has.cutout(input) ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: 660, mask: 'rect', duotone: [p.bg, mix(p.bg, p.accent, 0.7)], fx: { opacity: 0.6 } }] : []),
          { type: 'shape', shape: 'gradient', x: 0, y: 420, w: W, h: 260, color: p.bg, stops: [[0, 0], [1, 1]] },
          { type: 'pill', role: 'kicker', text: upper(input.score.tag || input.kicker || 'FINAL'), x: SAFE, y: SAFE + 14, h: 56, color: p.bg, bg: p.accent },
          ...row(a, 660, win === 'a'),
          ...row(b, 870, win === 'b'),
          ...chips.map((n, k) => ({ type: 'pill', role: 'label', text: upper(`${n.who ? `${n.who} ` : ''}${n.display} ${n.label || ''}`), x: SAFE + k * 330, y: 1100, h: 50, color: p.ink, bg: mix(p.bg, '#FFFFFF', 0.14), maxW: 316 })),
          headlineText(input, p, { x: SAFE, y: 1170, w: W - SAFE * 2, h: 130 }, { size: 74, maxLines: 2, valign: 'bottom' }),
          grain(0.06),
        ];
      },
    },
    {
      id: 'by-the-numbers', name: 'By the numbers', focal: 'data',
      about: 'A grid of the story\'s real numbers, each with its label, under a short title.',
      needs: '3+ numbers from the brief',
      kinds: ["count", "compare"],
      fits: i => has.numbers(i, 3),
      build(input, v) {
        const { W, H, p } = frame(input);
        const list = input.numbers.filter(n => n.display || n.value).slice(0, 4);
        const pal = v === 2 ? flipPalette(p) : p;
        const cols = 2;
        const top = has.cutout(input) || has.photo(input) ? 560 : 420;
        const cellW = (W - SAFE * 2 - 24) / cols;
        const rows = Math.ceil(list.length / cols);
        const cellH = Math.min(300, (H - SAFE - top - 24 * (rows - 1)) / rows);
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, texture: 'grain', textureOpacity: 0.08 },
          ...(has.cutout(input) && v !== 1 ? [{ type: 'cutout', src: input.cutout.src, x: 420, y: 60, w: 640, h: top - 40, anchor: 'bottom', fx: { shadow: { color: '#000000', blur: 26, x: 0, y: 10, alpha: 0.45 } } }]
            : has.photo(input) ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: top, mask: 'rect', duotone: v === 1 ? [pal.bg, pal.accent] : null }, { type: 'shape', shape: 'gradient', x: 0, y: top - 260, w: W, h: 260, color: pal.bg, stops: [[0, 0], [1, 1]] }] : []),
          kickerPill(input, pal),
          headlineText(input, pal, { x: SAFE, y: 150, w: has.cutout(input) && v !== 1 ? 520 : W - SAFE * 2, h: top - 190 }, { size: 120, maxLines: 4, valign: 'bottom' }),
          ...list.flatMap((n, k) => {
            const x = SAFE + (k % cols) * (cellW + 24);
            const y = top + Math.floor(k / cols) * (cellH + 24);
            return [
              { type: 'shape', shape: 'rect', x, y, w: cellW, h: cellH, color: k === 0 ? pal.accent : mix(pal.bg, pal.ink, 0.1), radius: 8 },
              numberLayer({ ...n, value: n.value || n.display, label: `${n.who ? `${n.who} ` : ''}${n.label || ''}` }, { x: x + 28, y: y + 22, w: cellW - 56, h: cellH - 44 }, k === 0 ? pal.bg : pal.ink, { size: 180, labelSize: 34, labelColor: k === 0 ? pal.bg : pal.accent }),
            ];
          }),
        ];
      },
    },
    {
      id: 'stat-bars', name: 'Compare bars', focal: 'data',
      about: 'Photo on top, a colour band, then two bars that compare two real numbers.',
      needs: 'two comparable numbers (e.g. 484-222 yards)',
      kinds: ["compare"],
      fits: i => has.compare(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const { a, b } = input.compare;
        const va = Number(String(a.value).replace(/[^\d.]/g, ''));
        const vb = Number(String(b.value).replace(/[^\d.]/g, ''));
        const max = Math.max(va, vb) || 1;
        const photoH = has.photo(input) || has.cutout(input) ? 600 : 360;
        const pal = v === 2 ? flipPalette(p) : p;
        const bar = (item, value, y, lead) => [
          { type: 'text', role: 'label', text: upper(item.label), x: SAFE, y: y + 40, w: 520, h: 54, font: 'condensed', size: 40, minSize: 26, maxLines: 1, color: pal.ink, align: 'left', valign: 'bottom' },
          { type: 'number', role: 'number', value: clean(item.display || item.value), prefix: '', suffix: '', label: '', x: W - SAFE - 480, y, w: 480, h: 120, size: 130, color: lead ? pal.accent : pal.ink, align: 'right', factId: item.factId || input.compare.factId || '' },
          { type: 'shape', shape: 'rect', x: SAFE, y: y + 128, w: W - SAFE * 2, h: 40, color: mix(pal.bg, pal.ink, 0.12), radius: 6 },
          { type: 'shape', shape: 'rect', x: SAFE, y: y + 128, w: Math.max(40, (W - SAFE * 2) * (value / max)), h: 40, color: lead ? pal.accent : mix(pal.ink, pal.bg, 0.4), radius: 6 },
        ];
        return [
          { type: 'background', fill: { kind: 'solid', colors: [mix(pal.bg, '#000000', 0.25)] }, texture: 'grain', textureOpacity: 0.07 },
          ...(has.photo(input) ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: photoH, mask: 'rect', ...(v === 1 ? { duotone: [pal.bg, mix(pal.accent, '#FFFFFF', 0.3)] } : {}) }] : []),
          ...(has.cutout(input) && !has.photo(input) ? [{ type: 'cutout', src: input.cutout.src, x: 200, y: 20, w: 680, h: photoH - 20, anchor: 'bottom' }] : []),
          kickerPill(input, pal),
          { type: 'shape', shape: 'rect', x: 0, y: photoH, w: W, h: 130, color: pal.accent },
          { type: 'text', role: 'headline', text: upper(input.compare.title || input.headline), x: SAFE, y: photoH + 18, w: W - SAFE * 2, h: 96, font: 'display', size: 92, minSize: 44, maxLines: 1, color: pal.bg, align: 'left', valign: 'middle' },
          { type: 'shape', shape: 'rect', x: 0, y: photoH + 130, w: W, h: 10, color: pal.ink, opacity: 0.85 },
          ...bar(a, va, photoH + 180, va >= vb),
          ...bar(b, vb, photoH + 380, vb > va),
          ...(clean(input.body) ? [{ type: 'text', role: 'body', text: clean(input.body), x: SAFE, y: H - SAFE - 80, w: W - SAFE * 2, h: 80, font: 'body', size: 32, minSize: 24, maxLines: 2, color: pal.ink, align: 'left', valign: 'bottom' }] : []),
        ];
      },
    },
    {
      id: 'quote-portrait', name: 'Quote with portrait', focal: 'type',
      about: 'Giant quote marks, the quote set big, the speaker cut out or framed.',
      needs: 'a quote (+ the speaker\'s photo)',
      kinds: ["quote"],
      fits: i => has.quote(i) && clean(i.quote.text).split(' ').length <= 32,
      build(input, v) {
        const { W, H, p } = frame(input);
        const portrait = has.cutout(input) ? 'cutout' : has.photo(input) ? 'photo' : '';
        const pal = v === 2 ? flipPalette(p) : p;
        const textW = portrait ? 600 : W - SAFE * 2;
        return [
          { type: 'background', fill: { kind: 'linear', colors: [pal.bg, pal.bg2], angle: 120 }, texture: 'lines', textureColor: pal.accent, textureOpacity: 0.07 },
          ...(portrait === 'cutout' ? [{ type: 'cutout', src: input.cutout.src, x: v === 1 ? -120 : 440, y: 300, w: 760, h: H - 300, anchor: 'bottom', fx: { shadow: { color: '#000000', blur: 30, x: 0, y: 10, alpha: 0.5 } } }] : []),
          ...(portrait === 'photo' ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: v === 1 ? 0 : 560, y: 0, w: 520, h: H, mask: v === 1 ? 'slant-r' : 'slant-l', duotone: [pal.bg, mix(pal.accent, '#FFFFFF', 0.3)] }] : []),
          kickerPill(input, pal, v === 1 && portrait ? W - SAFE - 700 : SAFE, SAFE + 14, { align: v === 1 && portrait ? 'right' : 'left' }),
          { type: 'shape', shape: 'quote', x: v === 1 && portrait ? W - SAFE - textW : SAFE, y: 160, w: 200, h: 150, color: pal.accent },
          { type: 'text', role: 'quote', text: upper(input.quote.text), x: v === 1 && portrait ? W - SAFE - textW : SAFE, y: 350, w: textW, h: 760, font: 'display', size: 150, minSize: 56, maxLines: 8, lineHeight: 0.92, color: pal.ink, align: 'left', valign: 'top', highlight: { words: (input.highlight || []).map(upper), color: pal.accent } },
          { type: 'shape', shape: 'rect', x: v === 1 && portrait ? W - SAFE - textW : SAFE, y: H - SAFE - 110, w: 90, h: 10, color: pal.accent },
          { type: 'text', role: 'name', text: upper(input.quote.by), x: v === 1 && portrait ? W - SAFE - textW : SAFE, y: H - SAFE - 86, w: textW, h: 80, font: 'condensed', size: 44, minSize: 28, maxLines: 2, color: pal.ink, align: 'left', valign: 'bottom', tracking: 1 },
          grain(0.06),
        ];
      },
    },
    {
      id: 'typographic', name: 'Typographic poster', focal: 'type',
      about: 'The headline is the image: giant stacked words filling the poster, one in the accent colour; with a named person, their cut-out (or photo) anchors the foot.',
      needs: 'a strong headline (3+ words)',
      kinds: ["quote", "none", "money", "count", "pct"],
      // gen4: never a poster of just a name ("JOSH ALLEN"): 3+ words.
      fits: i => has.headline(i) && words(i.headline).length >= 3,
      build(input, v) {
        const { W, H, p } = frame(input);
        const pal = v === 1 ? flipPalette(p) : p;
        // gen4 (owner: the Manfred poster): no faded art box, no empty lower
        // half. The person anchors the foot when ES has them; otherwise the
        // words fill the whole poster and a deck line closes it.
        const cut = has.cutout(input);
        const photo = !cut && has.photo(input);
        const stat = input.number?.value ? upper(`${input.number.prefix || ''}${input.number.value}${input.number.suffix || ''} ${input.number.label || ''}`) : '';
        const statLayer = (y, color) => (stat ? { type: 'text', role: 'label', text: stat, x: SAFE, y, w: W - SAFE * 2, h: 66, font: 'condensed', size: 46, minSize: 26, maxLines: 1, color, align: 'left', valign: 'bottom', tracking: 2, factId: input.number.factId || '' } : null);
        // Below the ES mark zone (50 + 104 + 50): the top rule never runs under the logo.
        const top = 230;
        if (cut || photo) {
          const imgY = Math.round(H * (H >= 1900 ? 0.5 : 0.47));
          const headH = imgY - top + 40;
          const left = v !== 1;
          return [
            { type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, texture: v === 2 ? 'halftone' : 'grain', textureColor: pal.accent, textureOpacity: v === 2 ? 0.14 : 0.1 },
            kickerPill(input, pal),
            { type: 'shape', shape: 'rect', x: SAFE, y: top - 26, w: W - SAFE * 2, h: 6, color: pal.ink },
            headlineText(input, pal, { x: SAFE, y: top, w: W - SAFE * 2, h: headH }, { size: 250, minSize: 90, maxLines: 4, valign: 'top', lineHeight: 0.86 }),
            ...(cut
              ? [
                { type: 'shape', shape: 'rect', x: 0, y: imgY + 120, w: W, h: H - imgY - 120, color: pal.accent },
                { type: 'cutout', src: input.cutout.src, x: left ? W - 860 : -40, y: imgY - 10, w: 900, h: H - imgY + 10, anchor: 'bottom', fx: { shadow: { color: '#000000', blur: 36, x: 0, y: 14, alpha: 0.45 } } },
              ]
              : [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: imgY + 40, w: W, h: H - imgY - 40, mask: 'rect', fx: { opacity: 1 } }]),
            mist(W, H, pal, 0.8, 0.9),
            statLayer(H - SAFE - 70, '#FFFFFF'),
          ];
        }
        const deck = clean(input.body);
        const foot = (stat ? 90 : 0) + (deck ? 130 : 0) + 40;
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, texture: v === 2 ? 'halftone' : 'grain', textureColor: pal.accent, textureOpacity: v === 2 ? 0.14 : 0.1 },
          ...(input.logos?.[0]?.src ? [{ type: 'logo', kind: 'league', src: input.logos[0].src, x: W - SAFE - 260, y: H - SAFE - foot - 280, w: 260, h: 260, fx: { opacity: 0.16 }, mono: pal.ink }] : []),
          kickerPill(input, pal),
          { type: 'shape', shape: 'rect', x: SAFE, y: top - 26, w: W - SAFE * 2, h: 6, color: pal.ink },
          headlineText(input, pal, { x: SAFE, y: top, w: W - SAFE * 2, h: H - top - SAFE - foot }, { size: 330, minSize: 90, maxLines: 6, valign: 'middle', lineHeight: 0.86 }),
          { type: 'shape', shape: 'rect', x: SAFE, y: H - SAFE - foot + 10, w: W - SAFE * 2, h: 6, color: pal.ink },
          ...(deck ? [{ type: 'text', role: 'body', text: deck, x: SAFE, y: H - SAFE - foot + 36, w: W - SAFE * 2, h: 110, font: 'body', size: 38, minSize: 26, maxLines: 2, color: pal.ink, align: 'left', valign: 'top' }] : []),
          statLayer(H - SAFE - 70, pal.accent),
        ];
      },
    },
    {
      id: 'collage-strip', name: 'Name + collage strip', focal: 'athlete',
      about: 'Giant name behind a cut-out, a strip of moments with labels, a colour band headline.',
      needs: 'a person with 2+ different ES photos',
      kinds: ["person"],
      fits: i => has.cutout(i) && has.photos(i, 2) && clean(i.name),
      build(input, v) {
        const { W, H, p } = frame(input);
        const tiles = input.photos.filter(x => x.src).slice(0, 3);
        const tileW = (W - SAFE * 2 - 20 * (tiles.length - 1)) / tiles.length;
        const pal = v === 2 ? flipPalette(p) : p;
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, texture: 'grain', textureOpacity: 0.08 },
          { type: 'text', role: 'name', text: upper(input.name), x: SAFE, y: 110, w: W - SAFE * 2, h: 420, font: 'display', size: 300, minSize: 120, maxLines: 2, lineHeight: 0.84, color: pal.accent, align: 'center', valign: 'top' },
          { type: 'cutout', src: input.cutout.src, x: 170, y: 170, w: 740, h: 650, anchor: 'bottom', duotone: v === 1 ? [pal.bg, '#FFFFFF'] : null, fx: { shadow: { color: '#000000', blur: 30, x: 0, y: 12, alpha: 0.5 } } },
          ...tiles.flatMap((t, k) => {
            const x = SAFE + k * (tileW + 20);
            return [
              { type: 'photo', src: t.src, focus: t.focus, x, y: 830, w: tileW, h: 170, mask: 'rect', border: { color: pal.ink, width: 4 } },
              ...(t.label ? [{ type: 'pill', role: 'label', text: upper(t.label), x: x + 8, y: 962, h: 34, color: '#FFFFFF', bg: pal.accent2 === pal.accent ? ES.blue : pal.accent2, maxW: tileW - 16, size: 22 }] : []),
            ];
          }),
          { type: 'shape', shape: 'rect', x: 0, y: 1030, w: W, h: H - 1030, color: pal.paper },
          ...(clean(input.kicker) ? [{ type: 'text', role: 'kicker', text: clean(input.kicker), x: SAFE, y: 1056, w: W - SAFE * 2, h: 48, font: 'condensed', size: 36, minSize: 24, maxLines: 1, color: pal.paperInk, align: 'left' }] : []),
          headlineText(input, { ...pal, ink: pal.paperInk }, { x: SAFE, y: 1104, w: W - SAFE * 2, h: 196 }, { size: 110, maxLines: 2, valign: 'top', highlightColor: contrast(pal.accent, pal.paper) >= 3 ? pal.accent : pal.bg }),
        ];
      },
    },
    {
      id: 'duotone-hero', name: 'Duotone hero', focal: 'athlete',
      about: 'The photo in two team colours, a number badge and a knock-out headline band.',
      needs: 'an ES photo',
      kinds: ["person", "score", "none"],
      fits: i => has.photo(i) || has.cutout(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const src = input.photo?.src || '';
        const badge = input.number?.value;
        return [
          { type: 'background', fill: { kind: 'solid', colors: [p.bg] } },
          ...(src ? [{ type: 'photo', src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', zoom: has.cutout(input) ? 1.7 : 1, duotone: v === 2 ? [p.bg, '#FFFFFF'] : [mix(p.bg, '#000000', 0.3), p.accent], fx: { opacity: has.cutout(input) ? 0.55 : 1 } }] : []),
          ...(has.cutout(input) ? [{ type: 'cutout', src: input.cutout.src, x: v === 1 ? -40 : 160, y: 180, w: 920, h: 1000, anchor: 'bottom', fx: { shadow: { color: '#000000', blur: 36, x: 0, y: 14, alpha: 0.5 } } }] : []),
          mist(W, H, p, 0.6, 0.95),
          ...(badge ? [
            { type: 'shape', shape: 'circle', x: v === 1 ? W - SAFE - 300 : SAFE, y: 190, w: 300, h: 300, color: p.accent, fx: { shadow: { color: '#000000', blur: 24, x: 0, y: 8, alpha: 0.4 } } },
            numberLayer(input.number, { x: (v === 1 ? W - SAFE - 300 : SAFE) + 30, y: 240, w: 240, h: 200 }, p.bg, { align: 'center', size: 150, labelSize: 26, labelColor: p.bg }),
          ] : []),
          kickerPill(input, p),
          { type: 'shape', shape: 'rect', x: 0, y: H - 360, w: W, h: 8, color: p.accent },
          headlineText(input, p, { x: SAFE, y: H - 330, w: W - SAFE * 2, h: 280 }, { size: 150, maxLines: 2 }),
          grain(0.07),
        ];
      },
    },
    {
      id: 'record-badge', name: 'Record badge', focal: 'logo',
      about: 'The team badge as a giant watermark, the record set huge, the star cut out beside it.',
      needs: 'a team record (12-2) + the team',
      kinds: ["record"],
      fits: i => has.record(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const logo = input.record.logo || input.logos?.[0]?.src || '';
        const left = v !== 1;
        return [
          { type: 'background', fill: { kind: 'radial', colors: [p.bg2, p.bg], at: { x: left ? 0.3 : 0.7, y: 0.45 } }, texture: 'grain', textureOpacity: 0.08 },
          ...(logo ? [{ type: 'logo', kind: 'team', src: logo, x: left ? -180 : 460, y: 200, w: 800, h: 800, fx: { opacity: 0.1 } }] : []),
          ...(has.cutout(input) && v !== 2 ? [{ type: 'cutout', src: input.cutout.src, x: left ? 470 : -40, y: 220, w: 650, h: H - 220, anchor: 'bottom', fx: { shadow: { color: '#000000', blur: 30, x: 0, y: 12, alpha: 0.5 } } }] : []),
          mist(W, H, p, 0.7, 0.9),
          ...(logo ? [{ type: 'logo', kind: 'team', src: logo, x: left ? SAFE : W - SAFE - 150, y: SAFE, w: 150, h: 150 }] : []),
          numberLayer({ value: input.record.value, label: input.record.label, factId: input.record.factId }, { x: left ? SAFE : W - SAFE - 620, y: 300, w: has.cutout(input) && v !== 2 ? 560 : W - SAFE * 2, h: 470 }, p.accent, { align: left ? 'left' : 'right', size: 400, labelColor: p.ink, labelSize: 46 }),
          headlineText(input, p, { x: SAFE, y: H - SAFE - 330, w: W - SAFE * 2, h: 330 }, { size: 130, maxLines: 3, align: left ? 'left' : 'right' }),
        ];
      },
    },
    {
      id: 'unit-grid', name: 'Unit chart', focal: 'data',
      about: 'The count drawn as that many units (cards, players), so the number is felt, not read.',
      needs: 'a count of 8-200 things (100 players, 40 wins)',
      kinds: ["count"],
      fits: i => has.units(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const n = Number(String(input.number.value).replace(/,/g, ''));
        const pal = v === 1 ? flipPalette(p) : p;
        const gridY = v === 2 ? 640 : 520;
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, texture: 'grain', textureOpacity: 0.09 },
          kickerPill(input, pal),
          numberLayer(input.number, { x: SAFE, y: 140, w: W - SAFE * 2, h: v === 2 ? 470 : 360 }, pal.accent, { size: v === 2 ? 470 : 360, labelColor: pal.ink, labelSize: 44 }),
          { type: 'chart', chart: 'units', count: n, unit: input.unit || 'card', x: SAFE, y: gridY, w: W - SAFE * 2, h: H - gridY - 330, color: pal.accent, track: mix(pal.bg, pal.ink, 0.12), factId: input.number.factId || '' },
          headlineText(input, pal, { x: SAFE, y: H - SAFE - 260, w: W - SAFE * 2, h: 260 }, { size: 120, maxLines: 2 }),
        ];
      },
    },
    // ─── v2 styles (2026-11-19): 15 more archetypes, all ES-gated ─────────
    {
      id: 'pill-stack', name: 'ES pill headline', focal: 'athlete',
      about: 'The ES house look: a full-bleed photo, team mist at 90% and the headline broken into stacked highlight pills.',
      needs: 'an ES photo + a headline',
      kinds: ['person', 'none', 'score', 'record'],
      fits: i => has.photo(i) && has.headline(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const right = v === 1;
        const two = v === 2;
        // The editor's Cover pill: the brand-kit pair (one colour, no second-colour words).
        // gen-variety (owner review: navy pills on a navy mist): the pair must read and stand off the mist.
        // The team's brand-kit pill (its highlight pair) when it has one, else ES blue, else white;
        // never a tone pulled from the photo / field.
        const kit = cleanPair(p.pair);
        const { bg: pillBg, ink: pillText } = kit ? pillOn(p, p.mist, [kit.background])
          : { bg: '#FFFFFF', ink: [p.accent, p.deep, ES.navy, '#000000'].map(normHex).filter(Boolean).find(c => sat(c) > 0.35 && contrast(c, '#FFFFFF') >= 4.5) || ES.navy };
        return [
          { type: 'background', fill: { kind: 'solid', colors: [p.bg] } },
          { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', flip: right, vignette: 0.25 },
          mist(W, H, p, 0.42),
          kickerPill(input, { ...p, accent: p.ink, onAccent: p.bg }),
          {
            type: 'text', role: 'headline', text: upper(input.headline), x: SAFE, y: H - SAFE - 450, w: W - SAFE * 2 - 80, h: 450,
            font: 'pill', size: 128, minSize: 64, maxLines: 4, color: pillText, align: right ? 'right' : 'left', valign: 'bottom',
            // v2: the editor's staggered stack (rows offset, same colour).
            box: { color: pillBg, ...(two ? { stagger: [0, 60] } : {}) },
          },
          grain(0.05),
        ];
      },
    },
    {
      id: 'versus-split', name: 'Split-tone versus', focal: 'contrast',
      about: 'A final as a diagonal split: the winner in the team colour, the other side in deep tone, both crests, both scores, VS at the cut.',
      needs: 'a final score between two teams',
      kinds: ['score'],
      fits: i => has.score(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const { a, b } = input.score;
        const band = H - 250;
        const flip = v === 1;
        const top = flip ? W - 380 : 700;
        const bottom = flip ? W - 700 : 380;
        const cut = [[0, 0], [top, 0], [bottom, band], [0, band]];
        const other = [[top, 0], [W, 0], [W, band], [bottom, band]];
        const winBg = v === 2 ? p.bg : p.accent;
        const winInk = v === 2 ? p.ink : p.onAccent;
        const loseBg = v === 2 ? p.deep : p.deep;
        const side = (team, isA) => {
          const left = isA !== flip;
          const ink = isA ? winInk : p.ink;
          const y0 = isA ? 220 : 520;
          const x = left ? SAFE : W - SAFE - 440;
          return [
            ...(team.logo ? [
              { type: 'logo', kind: 'team', src: team.logo, x: left ? -120 : W - 520, y: isA ? 80 : 420, w: 640, h: 640, fx: { opacity: isA ? 0.1 : 0.05 }, mono: ink },
              { type: 'logo', kind: 'team', src: team.logo, x: left ? SAFE : W - SAFE - 170, y: y0, w: 170, h: 170, align: left ? 'left' : 'right', fx: { shadow: { color: '#000000', blur: 20, x: 0, y: 8, alpha: 0.35 } } },
            ] : []),
            { type: 'text', role: 'name', text: upper(team.name), x, y: y0 + 196, w: 440, h: 76, font: 'display', size: 76, minSize: 40, maxLines: 1, color: ink, align: left ? 'left' : 'right', valign: 'top' },
            { type: 'number', role: 'number', value: clean(team.value), prefix: '', suffix: '', label: '', x, y: y0 + 290, w: 440, h: 300, size: 360, color: isA ? winInk : p.accent, align: left ? 'left' : 'right', valign: 'top', factId: input.score.factId || '' },
          ];
        };
        const mid = { x: (top + bottom) / 2, y: band / 2 };
        return [
          { type: 'background', fill: { kind: 'solid', colors: [loseBg] }, texture: 'lines', textureColor: p.ink, textureOpacity: 0.04 },
          { type: 'shape', shape: 'poly', points: other, color: loseBg, x: 0, y: 0, w: 0, h: 0 },
          { type: 'shape', shape: 'poly', points: cut, color: winBg, x: 0, y: 0, w: 0, h: 0, fx: { inner: { color: '#000000', blur: 60, alpha: 0.35 } } },
          ...(has.photo(input) && v === 1 ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: band, mask: 'poly', points: cut, tritone: [mix(winBg, '#000000', 0.55), winBg, mix(winBg, '#FFFFFF', 0.6)], fx: { opacity: 0.38, blend: 'multiply' } }] : []),
          { type: 'shape', shape: 'leak', x: flip ? W - 520 : -120, y: -120, w: 640, h: 520, color: mix(winBg, '#FFFFFF', 0.7), opacity: 0.35 },
          ...side(a, true),
          ...side(b, false),
          { type: 'shape', shape: 'poly', points: [[top - 7, 0], [top + 7, 0], [bottom + 7, band], [bottom - 7, band]], color: p.ink, x: 0, y: 0, w: 0, h: 0 },
          { type: 'shape', shape: 'circle', x: mid.x - 72, y: mid.y - 72, w: 144, h: 144, color: p.ink, fx: { shadow: { color: '#000000', blur: 30, x: 0, y: 10, alpha: 0.45 } } },
          { type: 'text', role: 'label', text: 'VS', x: mid.x - 72, y: mid.y - 72, w: 144, h: 144, font: 'display', size: 70, minSize: 40, maxLines: 1, color: p.bg === p.ink ? p.accent : p.bg, align: 'center', valign: 'middle' },
          { type: 'shape', shape: 'rect', x: 0, y: band, w: W, h: H - band, color: p.bg },
          { type: 'shape', shape: 'rect', x: 0, y: band, w: W, h: 10, color: p.accent },
          kickerPill({ kicker: input.score.tag || input.kicker || 'Final' }, p, SAFE, band + 40, { h: 48 }),
          headlineText(input, p, { x: SAFE, y: band + 104, w: W - SAFE * 2, h: H - band - 104 - SAFE }, { size: 92, minSize: 48, maxLines: 1, valign: 'bottom' }),
          grain(0.06),
        ];
      },
    },
    {
      id: 'trading-card', name: 'Trading card', focal: 'athlete',
      about: 'The player as a collectible card: foil border with a sheen, rim-lit cut-out, name banner, one stat, slight 3D tilt.',
      needs: 'a person with an ES photo (cut out ideally) + their name',
      kinds: ['person'],
      fits: i => (has.cutout(i) || has.photo(i)) && Boolean(clean(i.name)),
      build(input, v) {
        const { W, H, p } = frame(input);
        const tilt = v === 1 ? 4 : -4;
        const pal = v === 2 ? flipPalette(p) : p;
        const card = { x: 190, y: 140, w: 700, h: 930 };
        const pivot = { x: card.x + card.w / 2, y: card.y + card.h / 2 };
        const T = { rotate: tilt, tilt: { skewY: tilt > 0 ? -0.015 : 0.015 }, pivot };
        const inner = { x: card.x + 26, y: card.y + 26, w: card.w - 52, h: card.h - 52 };
        const art = { x: inner.x, y: inner.y, w: inner.w, h: inner.h - 200 };
        const n = input.number?.value ? input.number : (input.numbers || []).find(x => x.value || x.display);
        return [
          { type: 'background', fill: { kind: 'radial', colors: [pal.bg2, pal.bg], at: { x: 0.5, y: 0.45 } }, texture: 'dots', textureColor: pal.accent, textureOpacity: 0.12 },
          { type: 'shape', shape: 'starburst', x: W / 2 - 520, y: 110, w: 1040, h: 1040, points: 24, inner: 0.9, color: pal.accent, opacity: 0.1 },
          { type: 'shape', shape: 'rect', ...card, radius: 30, color: pal.accent, sheen: 0.55, fx: { ...T, shadow: { color: '#000000', blur: 60, x: 0, y: 30, alpha: 0.55 } } },
          { type: 'shape', shape: 'rect', ...inner, radius: 18, color: pal.deep, fx: { ...T, inner: { color: '#000000', blur: 30, alpha: 0.5 } } },
          ...(has.photo(input) ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, ...art, mask: 'round', radius: 18, blur: has.cutout(input) ? 7 : 0, tritone: pal.tone, fx: { ...T, opacity: has.cutout(input) ? 0.6 : 1 } }] : []),
          ...(has.cutout(input) ? [{ type: 'cutout', src: input.cutout.src, x: inner.x - 20, y: inner.y + 40, w: inner.w + 40, h: art.h - 40, anchor: 'bottom', rim: { color: pal.rim, width: 5, angle: -60, alpha: 0.9 }, fx: { ...T, shadow: { color: '#000000', blur: 24, x: 0, y: 10, alpha: 0.5 } } }] : []),
          { type: 'shape', shape: 'rect', x: inner.x, y: inner.y + inner.h - 200, w: inner.w, h: 200, radius: 0, color: pal.accent, fx: T },
          { type: 'text', role: 'name', text: upper(input.name), x: inner.x + 30, y: inner.y + inner.h - 186, w: inner.w - 60, h: 104, font: 'display', size: 104, minSize: 52, maxLines: 1, color: pal.onAccent, align: 'left', valign: 'middle', fx: T },
          ...(n ? [{ type: 'text', role: 'label', text: upper(`${n.prefix || ''}${n.value || n.display}${n.suffix || ''} ${n.label || ''}`), x: inner.x + 30, y: inner.y + inner.h - 78, w: inner.w - 60 - (input.logos?.[0]?.src ? 90 : 0), h: 50, font: 'condensed', size: 36, minSize: 24, maxLines: 1, color: pal.onAccent, align: 'left', valign: 'middle', factId: n.factId || '', fx: T }] : []),
          ...(input.logos?.[0]?.src ? [{ type: 'logo', kind: 'team', src: input.logos[0].src, x: inner.x + inner.w - 106, y: inner.y + inner.h - 96, w: 80, h: 80, fx: T }] : []),
          kickerPill(input, pal, SAFE, H - SAFE - 186, { h: 50 }),
          headlineText(input, pal, { x: SAFE, y: H - SAFE - 120, w: W - SAFE * 2, h: 120 }, { size: 96, minSize: 48, maxLines: 1, valign: 'bottom' }),
          grain(0.06),
        ];
      },
    },
    {
      id: 'lower-third', name: 'Broadcast lower-third', focal: 'athlete',
      about: 'A TV broadcast frame: full-bleed photo, a lower-third bar with the headline, a tag and a stat strap.',
      needs: 'an ES photo + a headline',
      kinds: ['person', 'score', 'none'],
      fits: i => has.photo(i) && has.headline(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const dark = v === 1;
        const bar = dark ? p.bg : ES.white;
        const barInk = dark ? p.ink : (contrast(p.bg, ES.white) >= 4.5 ? p.bg : ES.ink);
        const y = H - SAFE - 340;
        const logo = input.logos?.[0]?.src || input.record?.logo || '';
        const lw = logo ? 170 : 0;
        const n = input.number?.value ? input.number : (input.numbers || []).find(x => x.value || x.display);
        const strap = n ? upper(`${n.prefix || ''}${n.value || n.display}${n.suffix || ''} ${n.label || ''}`) : upper(input.name);
        return [
          { type: 'background', fill: { kind: 'solid', colors: [p.bg] } },
          { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', vignette: 0.35, ...(v === 2 ? { tritone: p.tone } : {}) },
          mist(W, H, p, 0.55),
          { type: 'shape', shape: 'texture', texture: 'scan', color: '#000000', opacity: 0.06 },
          { type: 'pill', role: 'kicker', text: upper(input.kicker || 'Live'), x: SAFE, y, h: 56, color: p.onAccent, bg: p.accent, maxW: 640 },
          ...(logo ? [
            { type: 'shape', shape: 'rect', x: SAFE, y: y + 66, w: lw, h: 170, color: p.accent },
            { type: 'logo', kind: 'team', src: logo, x: SAFE + 20, y: y + 86, w: lw - 40, h: 130 },
          ] : []),
          { type: 'shape', shape: 'rect', x: SAFE + lw, y: y + 66, w: W - SAFE * 2 - lw, h: 170, color: bar, fx: { shadow: { color: '#000000', blur: 30, x: 0, y: 12, alpha: 0.35 } } },
          { type: 'shape', shape: 'rect', x: SAFE + lw, y: y + 66, w: 12, h: 170, color: p.accent },
          { type: 'text', role: 'headline', text: upper(input.headline), x: SAFE + lw + 40, y: y + 66, w: W - SAFE * 2 - lw - 70, h: 170, font: 'display', size: 96, minSize: 50, maxLines: 2, color: barInk, align: 'left', valign: 'middle', highlight: { words: (input.highlight || []).map(upper), color: contrast(p.accent, bar) >= 3 ? p.accent : barInk } },
          { type: 'shape', shape: 'rect', x: SAFE + lw, y: y + 236, w: W - SAFE * 2 - lw, h: 74, color: p.deep },
          { type: 'text', role: 'label', text: strap, x: SAFE + lw + 40, y: y + 236, w: W - SAFE * 2 - lw - 80, h: 74, font: 'condensed', size: 36, minSize: 24, maxLines: 1, color: p.ink, align: 'left', valign: 'middle', factId: n?.factId || '' },
          grain(0.05),
        ];
      },
    },
    {
      id: 'front-page', name: 'Newspaper front page', focal: 'type',
      about: 'A broadsheet front page: masthead, double rule, a screaming headline, a halftone photo with caption and a column of copy.',
      needs: 'an ES photo + a strong headline',
      kinds: ['score', 'record', 'person', 'none', 'quote'],
      fits: i => has.photo(i) && has.headline(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const paper = ES.paper;
        const ink = ES.ink;
        const spot = contrast(p.accent, paper) >= 3 ? p.accent : contrast(p.bg, paper) >= 3 ? p.bg : ink;
        const n = input.number?.value ? input.number : null;
        const wide = v === 1;
        const photoBox = wide ? { x: SAFE, y: 690, w: W - SAFE * 2, h: 380 } : { x: SAFE, y: 690, w: 600, h: 500 };
        const col = { x: SAFE + 630, y: 690, w: W - SAFE * 2 - 630, h: 500 };
        const tone = v === 2 ? { tritone: [ink, mix(spot, ink, 0.2), paper], levels: true } : { halftone: { cell: 7, color: ink, angle: 45 }, grayscale: true, levels: true, curve: 1.4 };
        return [
          { type: 'background', fill: { kind: 'solid', colors: [paper] }, texture: 'grain', textureOpacity: 0.12 },
          { type: 'text', role: 'kicker', text: upper(input.kicker || 'ES Extra'), x: SAFE, y: SAFE, w: W - SAFE * 2 - 200, h: 104, font: 'display', size: 104, minSize: 50, maxLines: 1, color: ink, align: 'left', valign: 'middle', guard: false },
          { type: 'shape', shape: 'rect', x: SAFE, y: 178, w: W - SAFE * 2, h: 8, color: ink },
          { type: 'shape', shape: 'rect', x: SAFE, y: 192, w: W - SAFE * 2, h: 2, color: ink },
          { type: 'text', role: 'label', text: upper(input.kicker || input.name || ''), x: SAFE, y: 204, w: (W - SAFE * 2) * 0.62, h: 40, font: 'condensed', size: 26, minSize: 22, maxLines: 1, color: ink, align: 'left', valign: 'middle', guard: false },
          { type: 'text', role: 'label', text: upper(input.name && !squashed(input.kicker).includes(squashed(input.name).split(' ').pop()) ? input.name : 'Special edition'), x: SAFE + (W - SAFE * 2) * 0.62, y: 204, w: (W - SAFE * 2) * 0.38, h: 40, font: 'condensed', size: 26, minSize: 22, maxLines: 1, color: ink, align: 'right', valign: 'middle', guard: false },
          { type: 'shape', shape: 'rect', x: SAFE, y: 252, w: W - SAFE * 2, h: 2, color: ink },
          { type: 'text', role: 'headline', text: upper(input.headline), x: SAFE, y: 280, w: W - SAFE * 2, h: 380, font: 'display', size: 190, minSize: 80, maxLines: 3, lineHeight: 0.88, color: ink, align: 'left', valign: 'middle', highlight: { words: (input.highlight || []).map(upper), color: spot } },
          { type: 'photo', src: input.photo.src, focus: input.photo.focus, ...photoBox, mask: 'rect', ...tone },
          { type: 'shape', shape: 'frame', ...photoBox, color: ink, lineWidth: 2 },
          { type: 'text', role: 'label', text: upper(input.name || input.kicker || ''), x: photoBox.x, y: photoBox.y + photoBox.h + 10, w: photoBox.w, h: 34, font: 'condensed', size: 22, minSize: 22, maxLines: 1, color: ink, align: 'left', valign: 'top', guard: false },
          ...(!wide ? [
            { type: 'shape', shape: 'rect', x: col.x - 16, y: col.y, w: 2, h: col.h, color: ink, opacity: 0.6 },
            ...(n ? [numberLayer(n, { x: col.x, y: col.y, w: col.w, h: 250 }, spot, { size: 220, labelColor: ink, labelSize: 26, align: 'left' })] : []),
            ...(clean(input.body) ? [{ type: 'text', role: 'body', text: clean(input.body), x: col.x, y: col.y + (n ? 270 : 0), w: col.w, h: col.h - (n ? 270 : 0), font: 'body', size: 30, minSize: 22, maxLines: 9, lineHeight: 1.3, color: ink, align: 'left', valign: 'top', guard: false }] : []),
          ] : [
            ...(clean(input.body) ? [{ type: 'text', role: 'body', text: clean(input.body), x: SAFE, y: photoBox.y + photoBox.h + 56, w: W - SAFE * 2, h: H - SAFE - (photoBox.y + photoBox.h + 56), font: 'body', size: 32, minSize: 22, maxLines: 4, lineHeight: 1.3, color: ink, align: 'left', valign: 'top', guard: false }] : []),
          ]),
        ];
      },
    },
    {
      id: 'film-strip', name: 'Film-strip timeline', focal: 'athlete',
      about: 'Three moments as frames on a tilted strip of film with sprocket holes and labels, the headline above.',
      needs: 'a person or team with 3+ different ES photos',
      kinds: ['person'],
      fits: i => has.photo(i) && has.photos(i, 2) && has.headline(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const tiles = [input.photo, ...input.photos.filter(x => x.src)].slice(0, 3);
        const pal = v === 2 ? flipPalette(p) : p;
        const rot = v === 1 ? 3 : -3;
        const sy = 560;
        const sh = 520;
        const T = { rotate: rot, pivot: { x: W / 2, y: sy + sh / 2 } };
        const fw = 300;
        const gap = 30;
        const x0 = (W - (fw * 3 + gap * 2)) / 2;
        return [
          { type: 'background', fill: { kind: 'linear', colors: [pal.bg, pal.deep], angle: 90 }, texture: 'grain', textureOpacity: 0.1 },
          kickerPill(input, pal),
          headlineText(input, pal, { x: SAFE, y: 170, w: W - SAFE * 2, h: 320 }, { size: 136, maxLines: 3, valign: 'bottom' }),
          { type: 'shape', shape: 'rect', x: -80, y: sy, w: W + 160, h: sh, color: ES.ink, fx: { ...T, shadow: { color: '#000000', blur: 50, x: 0, y: 20, alpha: 0.6 } } },
          { type: 'shape', shape: 'sprockets', x: -60, y: sy + 22, w: W + 120, h: 30, color: mix(pal.paper, '#000000', 0.2), fx: T },
          { type: 'shape', shape: 'sprockets', x: -60, y: sy + sh - 52, w: W + 120, h: 30, color: mix(pal.paper, '#000000', 0.2), fx: T },
          ...tiles.flatMap((t, k) => {
            const x = x0 + k * (fw + gap);
            return [
              { type: 'photo', src: t.src, focus: t.focus, x, y: sy + 80, w: fw, h: sh - 160, mask: 'rect', ...(v === 2 ? { tritone: pal.tone } : {}), fx: T },
              ...(t.label ? [{ type: 'pill', role: 'label', text: upper(t.label), x: x + 12, y: sy + sh - 136, h: 40, color: pal.onAccent, bg: pal.accent, maxW: fw - 24, fx: T }] : []),
            ];
          }),
          ...(input.number?.value ? [{ type: 'text', role: 'label', text: upper(`${input.number.prefix || ''}${input.number.value}${input.number.suffix || ''} ${input.number.label || ''}`), x: SAFE, y: H - SAFE - 90, w: W - SAFE * 2, h: 90, font: 'display', size: 84, minSize: 40, maxLines: 1, color: pal.accent, align: 'left', valign: 'bottom', factId: input.number.factId || '' }]
            : clean(input.body) ? [{ type: 'text', role: 'body', text: clean(input.body), x: SAFE, y: H - SAFE - 110, w: W - SAFE * 2, h: 110, font: 'body', size: 32, minSize: 24, maxLines: 2, color: pal.ink, align: 'left', valign: 'bottom' }] : []),
          { type: 'shape', shape: 'rect', x: SAFE, y: H - SAFE - 124, w: 120, h: 8, color: pal.accent },
        ];
      },
    },
    {
      id: 'neon-night', name: 'Neon night game', focal: 'type',
      about: 'Prime-time energy: a dark, depth-blurred photo, scanlines, and the headline glowing like neon in the team colour.',
      needs: 'a headline + an ES photo, a cut-out or a number',
      kinds: ['score', 'person', 'none', 'count'],
      fits: i => has.headline(i) && (has.photo(i) || has.cutout(i) || has.number(i)),
      build(input, v) {
        const { W, H, p } = frame(input);
        const neon = sat(p.accent) > 0.3 ? p.accent : ES.blue;
        const core = mix(neon, '#FFFFFF', 0.7);
        const cut = has.cutout(input) && v === 1;
        const n = input.number?.value ? input.number : null;
        const glow = { color: neon, blur: 46, alpha: 0.85 };
        return [
          { type: 'background', fill: { kind: 'radial', colors: [mix(p.deep, neon, 0.12), mix(p.bg, '#000000', 0.7)], at: { x: 0.5, y: 0.4 } } },
          ...(has.photo(input) ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', blur: 5, tritone: ['#000000', mix(p.bg, neon, 0.25), mix(neon, '#FFFFFF', 0.3)], vignette: 0.7, fx: { opacity: 0.55 } }] : []),
          { type: 'shape', shape: 'texture', texture: 'scan', color: '#000000', opacity: 0.22 },
          ...(cut ? [{ type: 'cutout', src: input.cutout.src, x: 140, y: 560, w: 800, h: H - 560, anchor: 'bottom', rim: { color: core, width: 6, angle: -90, alpha: 0.95 }, fx: { shadow: { color: neon, blur: 60, x: 0, y: 0, alpha: 0.45 } } }, mist(W, H, { ...p, mist: '#000000' }, 0.82, 0.9)] : []),
          { type: 'pill', role: 'kicker', text: upper(input.kicker || ''), x: SAFE, y: SAFE + 12, h: 52, color: '#000000', bg: core, maxW: 640 },
          { type: 'shape', shape: 'rect', x: SAFE, y: cut ? 196 : 300, w: W - SAFE * 2, h: 6, color: core, fx: { glow } },
          {
            type: 'text', role: 'headline', text: upper(input.headline), x: SAFE, y: cut ? 220 : 330, w: W - SAFE * 2, h: cut ? 330 : 520,
            font: 'display', size: 200, minSize: 70, maxLines: cut ? 3 : 4, lineHeight: 0.88, color: core, core, align: v === 2 ? 'left' : 'center', valign: 'middle', fx: { glow }, highlight: { words: [], color: core },
          },
          { type: 'shape', shape: 'rect', x: SAFE, y: cut ? 566 : 880, w: W - SAFE * 2, h: 6, color: core, fx: { glow } },
          ...(n && !cut ? [numberLayer(n, { x: SAFE, y: 920, w: W - SAFE * 2, h: H - SAFE - 920 }, core, { align: v === 2 ? 'left' : 'center', size: 300, labelColor: core, labelSize: 40, fx: { glow: { color: neon, blur: 50, alpha: 0.85 } } })]
            : !cut && clean(input.body) ? [{ type: 'text', role: 'body', text: clean(input.body), x: SAFE + 60, y: 940, w: W - SAFE * 2 - 120, h: 200, font: 'body', size: 34, minSize: 24, maxLines: 3, color: core, align: 'center', valign: 'top' }] : []),
          grain(0.08),
        ];
      },
    },
    {
      id: 'swiss-grid', name: 'Minimal Swiss grid', focal: 'type',
      about: 'International style: a strict 12-column grid, generous white, one accent, a flush-left headline and the number set like a specimen.',
      needs: 'a strong headline (+ a number or a photo)',
      kinds: ['count', 'money', 'pct', 'record', 'none'],
      fits: i => has.headline(i),
      build(input, v) {
        const { W, H } = frame(input);
        const base = frame(input).p;
        // Swiss is white paper and black ink; the team colour is the one spot colour (v2: dark).
        const p = v === 2 ? base : { ...base, bg: '#FFFFFF', ink: ES.ink, inkSoft: mix('#000000', '#FFFFFF', 0.2), mode: 'light' };
        const light = p.mode === 'light';
        const ink = p.ink;
        const spots = [base.accent, base.accent2, base.bg, ES.blue].filter(c => contrast(c, p.bg) >= 3);
        const accent = spots[0] || ink; // team colour first, ES blue only as a last resort
        const colW = (W - SAFE * 2 - 11 * 20) / 12;
        const cx = c => SAFE + c * (colW + 20);
        const span = c => c * colW + (c - 1) * 20;
        const n = input.number?.value ? input.number : null;
        const photo = has.photo(input) && v !== 1;
        return [
          { type: 'background', fill: { kind: 'solid', colors: [p.bg] }, texture: 'grain', textureOpacity: light ? 0.06 : 0.08 },
          { type: 'shape', shape: 'rect', x: SAFE, y: SAFE + 22, w: 26, h: 26, color: accent },
          { type: 'text', role: 'kicker', text: upper(input.kicker || ''), x: SAFE + 44, y: SAFE + 14, w: span(8), h: 42, font: 'condensed', size: 30, minSize: 22, maxLines: 1, color: ink, align: 'left', valign: 'middle' },
          { type: 'shape', shape: 'rect', x: SAFE, y: 196, w: W - SAFE * 2, h: 3, color: ink },
          ...(photo ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: cx(6), y: 236, w: span(6), h: 470, mask: 'rect', grayscale: true, curve: 1.4 }] : []),
          ...(n ? [numberLayer(n, { x: SAFE, y: 236, w: photo ? span(6) - 10 : W - SAFE * 2, h: 470 }, accent, { size: photo ? 300 : 520, labelColor: ink, labelSize: 32, valign: 'top' })]
            : [{ type: 'text', role: 'label', text: upper(input.name || ''), x: SAFE, y: 236, w: photo ? span(6) - 10 : W - SAFE * 2, h: 470, font: 'display', size: 210, minSize: 80, maxLines: 3, lineHeight: 0.86, color: accent, align: 'left', valign: 'top' }]),
          { type: 'shape', shape: 'rect', x: SAFE, y: 740, w: W - SAFE * 2, h: 3, color: ink },
          { type: 'text', role: 'headline', text: upper(input.headline), x: SAFE, y: 780, w: span(9), h: H - SAFE - 780, font: 'display', size: 128, minSize: 60, maxLines: 4, color: ink, align: 'left', valign: 'top', highlight: { words: (input.highlight || []).map(upper), color: accent } },
          ...(clean(input.body) ? [{ type: 'text', role: 'body', text: clean(input.body), x: cx(9) + 10, y: 786, w: span(3) - 10, h: H - SAFE - 786, font: 'body', size: 24, minSize: 22, maxLines: 10, lineHeight: 1.32, color: p.inkSoft || ink, align: 'left', valign: 'top' }] : []),
        ];
      },
    },
    {
      id: 'quote-marks', name: 'Oversized quote marks', focal: 'type',
      about: 'The quote alone, set big between oversized quote marks in the team colour; the speaker in an ES pill.',
      needs: 'a quote from the brief (no photo needed)',
      kinds: ['quote'],
      fits: i => has.quote(i) && clean(i.quote.text).split(' ').length <= 34,
      build(input, v) {
        const { W, H } = frame(input);
        const base = frame(input).p;
        const p = v === 1 ? flipPalette(base) : base;
        const logo = input.logos?.[0]?.src || '';
        return [
          { type: 'background', fill: { kind: 'radial', colors: [p.bg2, p.bg], at: { x: 0.2, y: 0.25 } }, texture: 'grain', textureOpacity: 0.08 },
          ...(v === 2 && logo ? [{ type: 'logo', kind: 'team', src: logo, x: W - 640, y: H - 700, w: 760, h: 760, fx: { opacity: 0.08 }, mono: p.ink }] : []),
          { type: 'shape', shape: 'quote', x: SAFE - 6, y: 150, w: 400, h: 300, color: p.accent },
          kickerPill(input, p, SAFE + 430, 330, { h: 50 }),
          {
            type: 'text', role: 'quote', text: upper(input.quote.text), x: SAFE, y: 490, w: W - SAFE * 2, h: 560, font: 'display', size: 120, minSize: 54, maxLines: 7, lineHeight: 0.94,
            color: p.ink, align: 'left', valign: 'top', highlight: { words: (input.highlight || []).map(upper), color: p.accent },
          },
          { type: 'shape', shape: 'quote', flip: true, x: W - SAFE - 300, y: H - SAFE - 330, w: 300, h: 225, color: p.accent, opacity: 0.9 },
          { type: 'text', role: 'name', text: upper(input.quote.by), x: SAFE, y: H - SAFE - 64, w: W - SAFE * 2 - 340, h: 64, font: 'condensed', size: 38, minSize: 24, maxLines: 1, color: p.onAccent, align: 'left', valign: 'bottom', box: { color: p.accent } },
        ];
      },
    },
    {
      id: 'record-gauge', name: 'Record-breaker gauge', focal: 'data',
      about: 'A dial that fills to the share one side owns (484 of 706 yards), with the leading number set big inside it.',
      needs: 'two comparable numbers (484-222) or a percentage',
      kinds: ['compare', 'pct'],
      fits: i => has.compare(i) || (has.number(i) && /%/.test(`${i.number.suffix || ''}${i.number.value}`)),
      build(input, v) {
        const { W, H, p } = frame(input);
        const pal = v === 2 ? flipPalette(p) : p;
        const num = x => Number(String(x || '').replace(/[^\d.]/g, '')) || 0;
        let value = 0;
        let lead;
        let rest = null;
        if (has.compare(input)) {
          const { a, b } = input.compare;
          const [hi, lo] = num(a.value) >= num(b.value) ? [a, b] : [b, a];
          value = num(hi.value) / Math.max(1, num(hi.value) + num(lo.value));
          lead = { value: clean(hi.display || hi.value), label: hi.label, factId: hi.factId || input.compare.factId };
          rest = lo;
        } else {
          value = Math.min(1, num(input.number.value) / 100);
          lead = input.number;
        }
        const g = { x: SAFE + 20, y: 520, w: W - SAFE * 2 - 40, h: 480 };
        return [
          { type: 'background', fill: { kind: 'radial', colors: [pal.bg2, pal.bg], at: { x: 0.5, y: 0.7 } }, texture: 'grain', textureOpacity: 0.08 },
          ...(has.photo(input) && v !== 1 ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: 560, mask: 'rect', tritone: pal.tone, fade: { to: 'bottom', from: 0.35 }, fx: { opacity: 0.55 } }] : []),
          kickerPill(input, pal),
          headlineText({ ...input, headline: input.compare?.title || input.headline }, pal, { x: SAFE, y: 170, w: W - SAFE * 2, h: 290 }, { size: 130, maxLines: 2, valign: 'bottom' }),
          { type: 'shape', shape: 'arc', ...g, lineWidth: 64, value: 1, color: mix(pal.bg, pal.ink, 0.14), ticks: 10, track: mix(pal.bg, pal.ink, 0.14) },
          { type: 'shape', shape: 'arc', ...g, lineWidth: 64, value, color: pal.accent, fx: { glow: { color: pal.accent, blur: 40, alpha: 0.55 } } },
          numberLayer({ value: lead.value, prefix: lead.prefix, suffix: lead.suffix, label: lead.label, factId: lead.factId }, { x: g.x + 150, y: g.y + 170, w: g.w - 300, h: 310 }, pal.ink, { align: 'center', size: 260, labelColor: pal.accent, labelSize: 36, valign: 'bottom' }),
          { type: 'shape', shape: 'rect', x: 0, y: H - SAFE - 200, w: W, h: 2, color: pal.ink, opacity: 0.25 },
          ...(rest ? [
            { type: 'text', role: 'label', text: upper(rest.label), x: SAFE, y: H - SAFE - 160, w: 620, h: 60, font: 'condensed', size: 38, minSize: 24, maxLines: 1, color: pal.inkSoft || pal.ink, align: 'left', valign: 'middle' },
            { type: 'number', role: 'number', value: clean(rest.display || rest.value), prefix: '', suffix: '', label: '', x: W - SAFE - 360, y: H - SAFE - 180, w: 360, h: 120, size: 130, color: pal.ink, align: 'right', factId: rest.factId || input.compare.factId || '' },
          ] : clean(input.body) ? [{ type: 'text', role: 'body', text: clean(input.body), x: SAFE, y: H - SAFE - 170, w: W - SAFE * 2, h: 170, font: 'body', size: 32, minSize: 24, maxLines: 3, color: pal.ink, align: 'left', valign: 'middle' }] : []),
        ];
      },
    },
    {
      id: 'photo-mosaic', name: 'Photo mosaic', focal: 'athlete',
      about: 'An editorial mosaic: one hero frame and two support frames on a tight grid, the headline in a clean band below.',
      needs: 'a person or team with 3+ different ES photos',
      kinds: ['person'],
      fits: i => has.photo(i) && has.photos(i, 2) && has.headline(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const tiles = [input.photo, ...input.photos.filter(x => x.src)].slice(0, 3);
        const mirror = v === 1;
        const grade = v === 2 ? { tritone: p.tone } : {};
        const top = 190;
        // render1: on 1:1 the frames give the headline band room (it had 4px).
        const big = { w: 600, h: Math.min(760, H - top - 276) };
        const small = { w: W - SAFE * 2 - big.w - 20, h: (big.h - 20) / 2 };
        const bx = mirror ? W - SAFE - big.w : SAFE;
        const sx = mirror ? SAFE : SAFE + big.w + 20;
        const band = top + big.h + 40;
        return [
          { type: 'background', fill: { kind: 'solid', colors: [p.bg] }, texture: 'grain', textureOpacity: 0.08 },
          kickerPill(input, p),
          { type: 'photo', src: tiles[0].src, focus: tiles[0].focus, x: bx, y: top, w: big.w, h: big.h, mask: 'round', radius: 10, ...grade },
          { type: 'photo', src: tiles[1].src, focus: tiles[1].focus, x: sx, y: top, w: small.w, h: small.h, mask: 'round', radius: 10, ...grade },
          { type: 'photo', src: tiles[2].src, focus: tiles[2].focus, x: sx, y: top + small.h + 20, w: small.w, h: small.h, mask: 'round', radius: 10, ...(v === 0 ? { tritone: p.tone } : grade) },
          ...[tiles[1], tiles[2]].map((t, k) => (t.label ? { type: 'pill', role: 'label', text: upper(t.label), x: sx + 14, y: top + k * (small.h + 20) + small.h - 54, h: 40, color: p.onAccent, bg: p.accent, maxW: small.w - 28 } : null)).filter(Boolean),
          { type: 'shape', shape: 'rect', x: SAFE, y: band, w: 140, h: 10, color: p.accent },
          headlineText(input, p, { x: SAFE, y: band + 36, w: W - SAFE * 2, h: H - SAFE - band - 36 }, { size: 124, maxLines: 2, valign: 'top' }),
        ];
      },
    },
    {
      id: 'sticker-collage', name: 'Sticker collage', focal: 'athlete',
      about: 'Playful and loud: the player die-cut like a sticker on a starburst, ES pills for the stat and the name.',
      needs: 'a person with an ES photo (cut out) + a headline',
      kinds: ['person', 'count', 'record'],
      fits: i => has.cutout(i) && has.headline(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const pal = v === 2 ? flipPalette(p) : p;
        const mirror = v === 1;
        const n = input.number?.value ? input.number : (input.numbers || []).find(x => x.value || x.display);
        const stat = n ? upper(`${n.prefix || ''}${n.value || n.display}${n.suffix || ''} ${n.label || ''}`) : '';
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, texture: 'halftone', textureColor: pal.accent, textureOpacity: 0.2 },
          { type: 'shape', shape: 'starburst', x: mirror ? 60 : 160, y: 170, w: 860, h: 860, points: 22, inner: 0.82, color: pal.accent, fx: { rotate: mirror ? -8 : 8 } },
          { type: 'shape', shape: 'circle', x: mirror ? 210 : 310, y: 320, w: 560, h: 560, color: mix(pal.accent, pal.bg, 0.35), opacity: 0.5 },
          { type: 'cutout', src: input.cutout.src, x: mirror ? 40 : 200, y: 180, w: 840, h: 860, anchor: 'bottom', sticker: { color: '#FFFFFF', width: 14 }, fx: { rotate: mirror ? 3 : -3, shadow: { color: '#000000', blur: 30, x: 8, y: 16, alpha: 0.45 } } },
          // Pills stay ES pills here too: straight, solid, no shadow (owner 2026-11-25).
          ...(stat ? [{ type: 'pill', role: 'label', text: stat, x: mirror ? W - SAFE - 470 : SAFE, y: 600, h: 70, color: pal.bg, bg: '#FFFFFF', maxW: 470, factId: n.factId || '' }] : []),
          ...(clean(input.name) ? [{ type: 'pill', role: 'name', text: upper(input.name), x: mirror ? SAFE : W - SAFE - 420, y: Math.min(860, H - SAFE - 230 - 84), h: 64, color: pal.pillInk || pal.onAccent, bg: pal.pillBg || pal.accent, maxW: 420 }] : []),
          kickerPill(input, { ...pal, accent: '#FFFFFF', onAccent: pal.bg }),
          {
            // gen-type: the headline band keeps 230px on every canvas (1:1 had 20px: always cut off).
            type: 'text', role: 'headline', text: upper(input.headline), x: SAFE, y: Math.min(1010, H - SAFE - 230), w: W - SAFE * 2, h: H - SAFE - Math.min(1010, H - SAFE - 230), font: 'pill', size: 110, minSize: 56, maxLines: 2,
            color: pal.pillInk || pal.onAccent, align: 'center', valign: 'bottom', box: { color: pal.pillBg || pal.accent },
          },
          grain(0.07),
        ];
      },
    },
    {
      id: 'type-knockout', name: 'Photo in type', focal: 'type',
      about: 'The headline set huge with the ES photo showing through the letters (a knockout), on a quiet team-colour field.',
      needs: 'an ES photo + a short headline (2-5 words)',
      kinds: ['person', 'none', 'score'],
      fits: i => has.photo(i) && has.headline(i) && words(i.headline).length <= 6,
      build(input, v) {
        const { W, H, p } = frame(input);
        const pal = v === 2 ? flipPalette(p) : p;
        const tone = pal.mode === 'light' ? [mix(pal.paperInk, '#000000', 0.45), pal.paperInk, mix(pal.accent, pal.paperInk, 0.3)] : [mix(pal.accent, '#000000', 0.2), mix(pal.accent, '#FFFFFF', 0.2), '#FFFFFF'];
        return [
          { type: 'background', fill: { kind: 'radial', colors: [pal.bg2, pal.bg], at: { x: 0.5, y: 0.45 } }, texture: 'grain', textureOpacity: 0.09 },
          { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', grayscale: true, blur: 10, fx: { opacity: 0.12, blend: pal.mode === 'light' ? 'multiply' : 'screen' } },
          kickerPill(input, pal),
          {
            // gen4: with no tag above it, the words start at the top (no empty top band).
            type: 'text', role: 'headline', text: upper(input.headline), x: SAFE, y: clean(input.kicker) ? 200 : 170, w: W - SAFE * 2, h: H - (clean(input.kicker) ? 200 : 170) - 230, font: 'display', size: clean(input.kicker) ? 380 : 420, minSize: 120, maxLines: 4, lineHeight: 0.84,
            color: pal.ink, align: v === 1 ? 'left' : 'center', valign: clean(input.kicker) ? 'middle' : 'top', knockout: { src: input.photo.src, focus: input.photo.focus, levels: true, ...(v === 1 ? {} : { tritone: tone, curve: 1.1 }) },
            fx: { shadow: { color: '#000000', blur: 30, x: 0, y: 12, alpha: pal.mode === 'light' ? 0.18 : 0.5 } },
          },
          { type: 'shape', shape: 'rect', x: SAFE, y: H - SAFE - 150, w: W - SAFE * 2, h: 3, color: pal.ink, opacity: 0.6 },
          { type: 'text', role: 'label', text: upper(input.name || input.kicker || ''), x: SAFE, y: H - SAFE - 120, w: W - SAFE * 2, h: 120, font: 'display', size: 76, minSize: 40, maxLines: 1, color: pal.accent, align: v === 1 ? 'left' : 'center', valign: 'middle' },
        ];
      },
    },
    {
      id: 'stat-tower', name: 'Stacked stat tower', focal: 'data',
      about: 'Every real number as a stepped slab rising beside the rim-lit cut-out: the first stat in the team colour leads.',
      needs: '3+ numbers from the brief (+ a cut-out)',
      kinds: ['count', 'compare'],
      fits: i => has.numbers(i, 3) && has.headline(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const list = input.numbers.filter(n => n.display || n.value).slice(0, 4);
        const pal = v === 2 ? flipPalette(p) : p;
        const right = v !== 1;
        const top = 470;
        const gap = 16;
        const rowH = Math.min(210, (H - SAFE - top - gap * (list.length - 1)) / list.length);
        const cut = has.cutout(input);
        return [
          { type: 'background', fill: { kind: 'linear', colors: [pal.bg2, pal.bg], angle: 90 }, texture: 'grain', textureOpacity: 0.08 },
          ...(cut ? [{ type: 'cutout', src: input.cutout.src, x: right ? 420 : -40, y: 150, w: 700, h: H - 150, anchor: 'bottom', align: right ? 'right' : 'left', rim: { color: pal.rim, width: 5, angle: right ? -140 : -40, alpha: 0.9 }, fx: { shadow: { color: '#000000', blur: 40, x: 0, y: 16, alpha: 0.55 } } }] : []),
          kickerPill(input, pal),
          headlineText(input, pal, { x: SAFE, y: 160, w: cut ? 640 : W - SAFE * 2, h: 270 }, { size: 120, maxLines: 3, valign: 'bottom', align: right ? 'left' : 'left' }),
          ...list.flatMap((n, k) => {
            const y = top + k * (rowH + gap);
            const w = (cut ? 720 : W - SAFE * 2) - k * 60;
            const x = right ? SAFE : W - SAFE - w;
            const lead = k === 0;
            const fill = lead ? pal.accent : mix(pal.bg, pal.ink, 0.1 + k * 0.04);
            const ink = lead ? pal.onAccent : pal.ink;
            return [
              { type: 'shape', shape: 'rect', x, y, w, h: rowH, color: fill, fx: { shadow: { color: '#000000', blur: 24, x: 0, y: 10, alpha: 0.35 } } },
              { type: 'number', role: 'number', value: clean(n.value || n.display), prefix: clean(n.prefix), suffix: clean(n.suffix), label: '', x: x + 28, y: y + 18, w: w * 0.48, h: rowH - 36, size: 170, color: ink, align: 'left', factId: n.factId || '' },
              { type: 'text', role: 'label', text: upper(`${n.who ? `${n.who} ` : ''}${n.label || ''}`), x: x + w * 0.5, y: y + 10, w: w * 0.5 - 28, h: rowH - 20, font: 'condensed', size: 40, minSize: 24, maxLines: 2, lineHeight: 1.04, color: lead ? pal.onAccent : contrast(pal.accent, fill) >= 4.5 ? pal.accent : pal.ink, align: 'right', valign: 'middle' },
            ];
          }),
        ];
      },
    },
    {
      id: 'ticket-stub', name: 'Game ticket', focal: 'number',
      about: 'The result as a game ticket: both crests and the score on the face, a perforated stub with the headline, tilted with a real shadow.',
      needs: 'a final score between two teams',
      kinds: ['score'],
      fits: i => has.score(i),
      build(input, v) {
        const { W, H, p } = frame(input);
        const { a, b } = input.score;
        const rot = v === 1 ? 4 : -4;
        const pal = v === 2 ? flipPalette(p) : p;
        const t = { x: SAFE + 20, y: 250, w: W - SAFE * 2 - 40, h: 860 };
        const tear = t.y + 560;
        const pivot = { x: t.x + t.w / 2, y: t.y + t.h / 2 };
        const T = { rotate: rot, pivot };
        const face = ES.paper;
        const ink = ES.ink;
        const spot = contrast(pal.accent, face) >= 3 ? pal.accent : contrast(pal.bg, face) >= 3 ? pal.bg : ink;
        const team = (side, left) => [
          ...(side.logo ? [{ type: 'logo', kind: 'team', src: side.logo, x: left ? t.x + 40 : t.x + t.w - 40 - 170, y: t.y + 150, w: 170, h: 170, fx: T }] : []),
          { type: 'text', role: 'name', text: upper(side.name), x: left ? t.x + 40 : t.x + t.w - 40 - 300, y: t.y + 350, w: 300, h: 60, font: 'condensed', size: 40, minSize: 24, maxLines: 1, color: ink, align: left ? 'left' : 'right', valign: 'top', fx: T, guard: false },
        ];
        return [
          { type: 'background', fill: { kind: 'radial', colors: [pal.bg2, pal.bg], at: { x: 0.5, y: 0.45 } }, texture: 'lines', textureColor: pal.accent, textureOpacity: 0.06 },
          { type: 'shape', shape: 'rect', ...t, radius: 26, color: face, fx: { ...T, shadow: { color: '#000000', blur: 60, x: 0, y: 30, alpha: 0.6 } } },
          { type: 'shape', shape: 'rect', x: t.x, y: t.y, w: t.w, h: 92, radius: 0, color: spot, fx: T },
          { type: 'text', role: 'kicker', text: upper(input.score.tag || input.kicker || 'Final'), x: t.x + 40, y: t.y + 10, w: t.w - 80, h: 72, font: 'display', size: 58, minSize: 34, maxLines: 1, color: contrast('#FFFFFF', spot) >= contrast(ink, spot) ? '#FFFFFF' : ink, align: 'left', valign: 'middle', fx: T, guard: false },
          ...team(a, true),
          ...team(b, false),
          { type: 'number', role: 'number', value: clean(a.value), prefix: '', suffix: '', label: '', x: t.x + 230, y: t.y + 130, w: pivot.x - 40 - (t.x + 230), h: 220, size: 230, color: spot, align: 'right', factId: input.score.factId || '', fx: T },
          { type: 'shape', shape: 'rect', x: pivot.x - 16, y: t.y + 236, w: 32, h: 10, color: ink, fx: T },
          { type: 'number', role: 'number', value: clean(b.value), prefix: '', suffix: '', label: '', x: pivot.x + 40, y: t.y + 130, w: t.x + t.w - 230 - (pivot.x + 40), h: 220, size: 230, color: ink, align: 'left', factId: input.score.factId || '', fx: T },
          { type: 'shape', shape: 'barcode', x: t.x + 60, y: t.y + 440, w: t.w - 120, h: 70, color: ink, opacity: 0.85, seed: 9, fx: T },
          { type: 'shape', shape: 'perforation', x: t.x + 30, y: tear - 5, w: t.w - 60, h: 10, color: pal.bg, fx: T },
          { type: 'shape', shape: 'circle', x: t.x - 30, y: tear - 30, w: 60, h: 60, color: pal.bg, fx: T },
          { type: 'shape', shape: 'circle', x: t.x + t.w - 30, y: tear - 30, w: 60, h: 60, color: pal.bg, fx: T },
          { type: 'text', role: 'headline', text: upper(input.headline), x: t.x + 50, y: tear + 40, w: t.w - 100, h: t.h - 560 - 80, font: 'display', size: 120, minSize: 54, maxLines: 2, color: ink, align: 'left', valign: 'middle', highlight: { words: (input.highlight || []).map(upper), color: spot }, fx: T, guard: false },
          grain(0.07),
        ];
      },
    },
  ];

  // ─── Generate v3 looks: ES Figma board categories ──────────────────────
  // Modelled on the ES board (STATS POST, COVER IMAGE, QUOTES, GRID, LISTICLE,
  // BAR GRAPH, EXTRA POSTS, LIFESTYLE) plus outside style research. Every look
  // declares its tone families (input.tone picks one), its ES category
  // (family) and works from real ES photos and cut-outs. Cut-out craft: the
  // subject sharp over a blurred field made from its own photo, a rim light in
  // the team colour, a ground shadow, and the figure overlapping the number
  // or breaking its frame (depth); headlines sit in ES highlight boxes.
  const heroStat = i => (i.record?.value ? { value: clean(i.record.value), label: i.record.label || '', factId: i.record.factId || '' } : i.number?.value ? i.number : null);
  const statList = (i, n = 5) => (i.numbers || []).filter(x => x && (x.display || x.value)).slice(0, n);
  const statText = s => clean(s.display || `${s.prefix || ''}${s.value}${s.suffix || ''}`);
  const topX = i => (i.swipe ? SAFE + LOGO.w + SAFE : SAFE);
  const topW = (i, W) => (i.swipe ? W - SAFE - topX(i) : W - SAFE * 2 - LOGO.w - SAFE);
  const darkTone = pal => !LIGHT_TONES.has(pal.toneName);
  // A cut-out with the ES finish: ground shadow, rim light on dark fields.
  const cutLayer = (cut, box, pal, opts = {}) => ({
    type: 'cutout', src: cut.src, ...box, anchor: opts.anchor || 'bottom', ...(opts.align ? { align: opts.align } : {}), ...(opts.flip ? { flip: true } : {}),
    ...(opts.mono ? { duotone: ['#000000', '#FFFFFF'], curve: 1.1 } : {}),
    ...(darkTone(pal) && opts.rim !== false ? { rim: { color: pal.toneName === 'esblue' ? '#FFFFFF' : pal.rim, width: 4, angle: opts.flip ? -125 : -55, alpha: 0.7 } } : {}),
    fx: { shadow: { color: '#000000', blur: darkTone(pal) ? 48 : 34, x: 0, y: darkTone(pal) ? 22 : 16, alpha: darkTone(pal) ? 0.55 : 0.28 } },
  });
  // The subject's own photo, blurred and toned, as the field behind its cut-out.
  const fieldPhoto = (i, pal, W, H, opts = {}) => {
    const src = sourcePhoto(i);
    if (!src?.src) return null;
    return { type: 'photo', src: src.src, focus: src.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', zoom: opts.zoom || 1.12, blur: opts.blur ?? 16, vignette: 0.35, ...treatFor(pal), fx: { opacity: opts.opacity ?? 0.85 } };
  };
  // ES highlight-box headline: one solid box per line, lines staggered. The
  // boxes are ES pills (Acumin Black, the editor's padding, touching rows);
  // phrase breaks lean toward 10-16 characters a line (frameup-rules VOICE).
  const esHead = (text, pal, box, opts = {}) => ({
    type: 'text', role: opts.role || 'headline', text: upper(text), ...box,
    font: 'pill', size: opts.size || 120, minSize: opts.minSize || 52, maxLines: opts.maxLines || 3, lineHeight: 0.9,
    color: opts.ink || pal.boxInk, align: opts.align || 'left', valign: opts.valign || 'bottom',
    // gen5: every boxed headline breaks at phrase boundaries (one idea a line).
    phrase: true,
    ...(opts.keep ? { keep: opts.keep } : {}),
    ...(opts.quoteMarks ? { quoteMarks: true } : {}),
    box: { color: opts.bg || pal.box, ...(opts.board ? { style: 'board' } : {}), ...(opts.colors ? { colors: opts.colors } : {}), ...(opts.cascade ? { cascade: opts.cascade } : opts.stagger ? { stagger: opts.stagger } : {}) },
    highlight: { words: (opts.words || []).map(upper), color: opts.hi || pal.boxHi },
    ...(opts.fx ? { fx: opts.fx } : {}),
  });
  // gen-edit (SM-11): the official ES swipe asset, 200x56, bottom-right, 50px in (see swipeLayer below).
  const swipePill = (i, pal, W, H) => (i.swipe ? swipeLayer(W, H) : null);
  const tagPill = (text, x, y, pal, opts = {}) => (clean(text) ? { type: 'pill', role: 'label', text: upper(text), x, y, h: opts.h || 42, maxW: opts.maxW || 360, align: opts.align || 'left', color: opts.ink || pal.tagInk, bg: opts.bg || pal.tag } : null);
  const paperBg = pal => ({ type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, ...(pal.toneName === 'paper' ? { texture: 'grain', textureOpacity: 0.12 } : {}) });
  // Ranks / positions are ordinals, not claims: the fact gate lets 1-30 through.
  const rankSquare = (n, x, y, size, color, pal) => [
    { type: 'shape', shape: 'rect', x, y, w: size, h: size, color },
    { type: 'text', role: 'label', ordinal: true, text: String(n), x: x + 4, y: y + size * 0.16, w: size - 8, h: size * 0.68, font: 'display', size: size * 0.78, minSize: 24, maxLines: 1, color: bestInk(color, ['#FFFFFF', '#000000', pal.ink]), align: 'center', valign: 'middle', guard: false },
  ];
  const nameOf = h => clean(h?.person || h?.name || h?.label || '');


  // ─── gen5: the ES board system ──────────────────────────────────────────
  // Measured on the owner's Figma board (file ZtArAy8Oa52pOF92FPl7Zo, section
  // 2335:229, 1080x1350 frames; scratchpad gen5-out/board/measurements.md):
  //   cover 2335:1869  headline 140px Acumin Condensed Black in touching boxes
  //                    (pad ~0.17 cap x, ~0.15 cap y), steps of ~1 cap, team
  //                    colour box with the second team colour as type.
  //   stats 2335:798   team-colour field + the photo blurred 12-17px, number
  //                    431px (+ full size) under the ES mark, the cut-out
  //                    1000-1550px tall from y~300 (head over the number's
  //                    foot), caption 57px, white label box 108-164px in a
  //                    team colour, a 404px team-colour fade at the foot.
  //   quote 2335:1418  dark portrait, white boxes 131px #0A0807, 115px quote
  //                    squares at 65% black, credit line 45px.
  //   bar   2335:1297  #E8E8E8 + grit, title box 107px, subtitle 49px, bars
  //                    106px with a 2px rule, values 90px, year tags 39px.
  // gen5: the photo a look wants (agent A's photo.kind / verified when
  // present): a quote wants the speaker's portrait, a cover the action. A photo
  // marked verified: false is never picked over the hero; unknown is fine.
  function pickPhoto(input, kinds = []) {
    const list = [input.photo, ...(input.photos || [])].filter(p => p?.src && p.verified !== false);
    if (!list.length) return input.photo;
    for (const k of kinds) { const hit = list.find(p => p.kind === k); if (hit) return hit; }
    return list[0];
  }
  const BOARD = { head: 140, quote: 131, label: 120, number: 431, caption: 57, credit: 45, overlay: 404, red: '#F83B0F', tag: '#CC2B31', paper: '#E8E8E8', ink: '#0A0807' };
  // The board's colour roles from the team colours (ES blue stays the mark).
  function boardColors(pal, input = {}) {
    // The team's own colours (the composer passes them even when the tone is
    // ES blue): the board's field is always the team, ES blue is the mark.
    const raw = (Array.isArray(input.teamColors) && input.teamColors.length ? input.teamColors.map(normHex).filter(Boolean) : teamColors(pal)).filter(c => !(lum(c) > 0.8 && sat(c) < 0.15) && !(lum(c) < 0.004));
    const pool = raw.length ? raw : [ES.navy, ES.blue];
    const sig = signature(pool);
    const carriesWhite = c => contrast('#FFFFFF', c) >= 3 && sat(c) > 0.18;
    const field = carriesWhite(sig) ? sig : pool.filter(carriesWhite).sort((a, b) => sat(b) - sat(a))[0] || mix(sig, '#000000', 0.5);
    const second = pool.filter(c => normHex(c) !== normHex(field) && Math.sqrt(colorDist(c, field)) > 80).sort((a, b) => contrast(b, field) - contrast(a, field))[0] || '';
    // Cover boxes: the darker team colour as the box, the brighter as the type
    // (Browns brown box / orange type, Lakers purple / gold); white type when
    // the pair does not read at display size.
    // The brand-kit pair wins when the palette carries one (the editor's pill).
    const kit = cleanPair(pal.pair);
    const pair = kit ? [kit.background, pillTextColor(kit, pal.pairs || [])] : second && contrast(second, field) >= 4.5 ? (lum(field) <= lum(second) ? [field, second] : [second, field]) : [field, '#FFFFFF'];
    const labelInk = [sig, field, second].filter(Boolean).find(c => contrast(c, '#FFFFFF') >= 3 && sat(c) > 0.3) || readable(field, '#FFFFFF', 4.5);
    return { field, deep: mix(field, '#000000', 0.55), second, sig, box: pair[0], boxInk: pair[1], invBox: pair[1] === '#FFFFFF' ? '#FFFFFF' : pair[1], invInk: pair[0], labelInk };
  }
  // The board's foot: the team colour rising 404px (scaled) from the bottom.
  const boardFade = (W, H, color, reach = 1) => {
    const h = Math.round(BOARD.overlay * (H / 1350) * reach);
    return { type: 'shape', shape: 'gradient', mist: true, x: 0, y: H - h, w: W, h, color, stops: [[0, 0], [0.3, 0.58], [0.62, 0.86], [1, 0.9]] };
  };
  // Box steps in cap heights: the board's descending cascade (2335:1869), a
  // flush stack, or the LeBron zigzag (2335:1881). Never a few stray pixels.
  const CASCADES = [[0, 0, 0.9, 1.25], null, [0, 0.55, 0.25, 0.5]];
  // Names that stay on one line inside a boxed headline.
  // An abbreviation stays with its noun ("UK SUPPLIERS", "NFL RECORD"), read
  // from the copy before it is set in caps.
  const abbrevPairs = text => [...String(text || '').matchAll(/\b([A-Z]{2,4})\s+([A-Za-z][\w'-]*)/g)].map(m => `${m[1]} ${m[2]}`);
  const keepOf = i => [i.name, i.quote?.by, ...(i.logos || []).map(l => l.name), ...(i.keep || []), ...abbrevPairs(i.headline), ...abbrevPairs(i.quote?.text)].map(clean).filter(n => n && n.includes(' '));
  // A stats post's label box: the director's hook ("MVP CALLING?") when it is
  // one, else the headline (the story), never a sport tag.
  const isHook = t => /[!?]$/.test(clean(t)) && words(t).length <= 5;
  const isRank = st => /^(?:#|no\.?)$/i.test(clean(st?.prefix)) || /^(?:no\.|#)/i.test(clean(st?.value));

  const LOOKS = [
    {
      id: 'name-stack', name: 'Name behind the player', focal: 'athlete', family: 'extra', looks: true,
      about: 'ES stats-post build without a number: the surname set huge under the ES mark, the player cut out over it, the headline in white label boxes at the foot.',
      needs: 'a named person with a cut-out + a headline',
      kinds: ['person', 'none', 'quote'],
      tones: ['vivid', 'dark', 'duotone'],
      fits: i => has.cutout(i) && words(i.name).length >= 2 && words(i.name).slice(-1)[0].length <= 9 && has.headline(i),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const surname = upper(words(input.name).slice(-1)[0]);
        const top = SAFE + LOGO.h + SAFE + 2;
        const nameH = H >= 1900 ? 420 : H <= 1100 ? 250 : 300;
        const lblH = H <= 1100 ? 210 : 250;
        const cutTop = Math.round(top + nameH * 0.72);
        const src = sourcePhoto(input);
        return [
          { type: 'background', fill: { kind: 'solid', colors: [bc.field] } },
          ...(src?.src ? [{ type: 'photo', src: src.src, focus: src.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', zoom: 1.25, blur: 18, fx: { opacity: 0.5 } }] : []),
          { type: 'shape', shape: 'gradient', x: 0, y: 0, w: W, h: Math.round(H * 0.5), color: bc.deep, stops: [[0, 0.55], [1, 0]] },
          { type: 'text', role: 'name', text: surname, x: SAFE, y: top, w: W - SAFE * 2, h: nameH, font: 'display', size: 520, minSize: 120, maxLines: 1, lineHeight: 0.8, color: v === 1 ? bc.second && contrast(bc.second, bc.field) >= 3 ? bc.second : '#FFFFFF' : '#FFFFFF', align: v === 2 ? 'left' : v === 1 ? 'right' : 'center', valign: 'top', guard: false },
          { ...cutLayer(input.cutout, { x: v === 2 ? 160 : 0, y: cutTop, w: v ? W - 160 : W, h: H - cutTop }, pal, { align: v === 2 ? 'right' : v === 1 ? 'left' : 'center', rim: false }), bleed: true, maxW: Math.round(W * 1.05) },
          boardFade(W, H, bc.field, 1.2),
          esHead(input.headline, pal, { x: SAFE, y: H - SAFE - 24 - lblH - (input.swipe ? 56 : 0), w: W - SAFE * 2, h: lblH }, { size: 110, minSize: 56, maxLines: 2, bg: '#FFFFFF', ink: bc.labelInk, hi: bc.labelInk, align: 'center', board: true, keep: keepOf(input) }),
          swipePill(input, pal, W, H),
          grit(0.13),
        ];
      },
    },
    {
      id: 'team-post', name: 'Team-colour post', focal: 'type', family: 'extra', looks: true,
      about: 'ES extra post: a gritty team-colour page, the headline stacked big in boxes at the top, the photo rising from the foot into the colour.',
      needs: 'a headline (+ an ES photo)',
      kinds: ['none', 'person', 'money', 'score', 'quote'],
      tones: ['vivid', 'dark'],
      fits: i => has.headline(i) && words(i.headline).length >= 3 && has.photo(i),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const photoY = Math.round(H * 0.34);
        const inv = v === 1;
        return [
          { type: 'background', fill: { kind: 'linear', colors: [bc.field, bc.deep], angle: 90 } },
          { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: photoY, w: W, h: H - photoY, mask: 'rect', levels: true, fade: { to: 'top', from: 0.42 } },
          boardFade(W, H, bc.deep, 0.7),
          esHead(input.headline, pal, { x: SAFE, y: SAFE + LOGO.h + SAFE + 2, w: W - SAFE * 2, h: Math.round(H * 0.44) }, { size: BOARD.head, minSize: 76, maxLines: 4, valign: 'top', bg: inv ? bc.box : '#FFFFFF', ink: inv ? bc.boxInk : bc.labelInk, hi: inv ? bc.boxInk : bc.labelInk, board: true, cascade: CASCADES[(v + 2) % 3], keep: keepOf(input) }),
          swipePill(input, pal, W, H),
          grit(0.16),
        ];
      },
    },
    {
      id: 'stat-stack', name: 'Stat stack with cut-out', focal: 'athlete', family: 'stats', looks: true,
      about: 'ES stats post: the record or stat set huge at the top, the player cut out over it (number behind the head), the headline in a highlight box.',
      needs: 'a person with a cut-out + one real stat or record',
      kinds: ['record', 'count', 'pct', 'person', 'money'],
      tones: ['vivid', 'dark', 'esblue', 'duotone'],
      // gen5: a rank ("No. 3 Texas") is not a player's stat: no stats post for it.
      fits: i => has.cutout(i) && Boolean(heroStat(i)) && !isRank(heroStat(i)) && has.headline(i),
      build(input, v) {
        // gen5 board STATS POST (2335:230 "1000+", 2335:798 "25-2").
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const st = heroStat(input);
        const numTop = SAFE + LOGO.h + SAFE + 2;
        const numH = H >= 1900 ? 420 : H <= 1100 ? 240 : 300;
        const caption = st.label || input.label || '';
        const hook = isHook(input.kicker) ? input.kicker : '';
        const label = hook || input.headline;
        const lblH = H <= 1100 ? 200 : 230;
        const cutTop = Math.round(numTop + numH * 0.58);
        const src = sourcePhoto(input);
        return [
          { type: 'background', fill: { kind: 'solid', colors: [bc.field] } },
          ...(src?.src ? [{ type: 'photo', src: src.src, focus: src.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', zoom: 1.25, blur: 16, fx: { opacity: 0.6 } }] : []),
          { type: 'shape', shape: 'gradient', x: 0, y: 0, w: W, h: Math.round(H * 0.5), color: bc.deep, stops: [[0, 0.55], [1, 0]] },
          { ...numberLayer({ ...st, label: '' }, { x: SAFE, y: numTop, w: W - SAFE * 2, h: numH }, '#FFFFFF', { align: v === 1 ? 'left' : v === 2 ? 'right' : 'center', size: 700, noLabel: true }), valign: 'top', board: true, overlap: 0.42 },
          { ...cutLayer(input.cutout, { x: v === 1 ? 140 : 0, y: cutTop, w: v ? W - 140 : W, h: H - cutTop }, pal, { align: v === 1 ? 'right' : v === 2 ? 'left' : 'center', rim: false }), bleed: true, maxW: Math.round(W * 1.05) },
          boardFade(W, H, bc.field, 1.15),
          ...(caption ? [{ type: 'text', role: 'label', text: upper(caption), x: v === 1 || v === 2 ? SAFE : W - SAFE - 440, y: numTop + numH + 22, w: 440, h: 104, font: 'display', size: BOARD.caption, minSize: 34, maxLines: 2, lineHeight: 0.86, color: '#FFFFFF', align: v === 1 || v === 2 ? 'left' : 'right', valign: 'top', phrase: true, fx: { shadow: { color: '#000000', blur: 18, x: 0, y: 4, alpha: 0.45 } } }] : []),
          esHead(label, pal, { x: SAFE, y: H - SAFE - 24 - lblH - (input.swipe ? 56 : 0), w: W - SAFE * 2, h: lblH }, { role: hook ? 'kicker' : 'headline', size: hook ? 150 : 112, minSize: 60, maxLines: hook ? 1 : 2, bg: '#FFFFFF', ink: bc.labelInk, hi: bc.labelInk, align: 'center', board: true, keep: keepOf(input) }),
          swipePill(input, pal, W, H),
          grit(0.13),
        ];
      },
    },
    {
      id: 'stat-column', name: 'Stat column', focal: 'data', family: 'stats', looks: true,
      about: 'ES stats post: a framed column of 2-3 stats down one side (13 PTS / 9 AST / 4 MVP), the player large beside it, a highlight-box headline.',
      needs: 'a person (cut-out or photo) + 2-3 real stats',
      kinds: ['count', 'person', 'compare'],
      tones: ['vivid', 'dark', 'esblue', 'duotone'],
      fits: i => (has.cutout(i) || has.photo(i)) && statList(i).filter(st => !isRank(st)).length >= 2 && has.headline(i),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const stats = statList(input, H <= 1100 ? 2 : 3);
        const right = v === 1;
        const colW = 250;
        const colX = right ? W - SAFE - colW : SAFE;
        const colY = input.swipe || right ? 230 : 180;
        const headH = 240;
        const colH = Math.min(stats.length * 230, H - colY - headH - SAFE - 70);
        const cell = colH / stats.length;
        const cut = has.cutout(input);
        return [
          { type: 'background', fill: { kind: 'linear', colors: [pal.bg2, pal.bg], angle: 90 } },
          cut ? fieldPhoto(input, pal, W, H, { opacity: 0.55 })
            : { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', ...treatFor(pal) },
          ...(cut ? [cutLayer(input.cutout, { x: right ? 0 : 260, y: 170, w: 820, h: H - 170 }, pal, { align: right ? 'left' : 'right' })] : []),
          { type: 'shape', shape: 'rect', x: colX, y: colY, w: colW, h: colH, color: '#000000', opacity: 0.7 },
          { type: 'shape', shape: 'frame', x: colX, y: colY, w: colW, h: colH, color: boardColors(pal, input).labelInk, lineWidth: 4 },
          ...stats.slice(1).map((s, k) => ({ type: 'shape', shape: 'rect', x: colX + 24, y: Math.round(colY + cell * (k + 1)), w: colW - 48, h: 3, color: pal.accent, opacity: 0.7 })),
          ...stats.map((s, k) => numberLayer({ value: statText(s), label: s.label, factId: s.factId }, { x: colX + 14, y: Math.round(colY + cell * k + 22), w: colW - 28, h: cell - 44 }, '#FFFFFF', { align: 'center', size: 170, labelSize: 30, labelColor: pal.toneName === 'esblue' ? '#FFFFFF' : readable(pal.accent, pal.deep, 4.5) })),
          mist(W, H, pal, 0.72, 0.9),
          esHead(input.headline, pal, { x: SAFE, y: H - SAFE - headH - (input.swipe ? 56 : 0), w: W - SAFE * 2, h: headH }, { size: 120, minSize: 60, maxLines: 2, words: input.highlight, align: 'center', bg: '#FFFFFF', ink: boardColors(pal, input).labelInk, hi: boardColors(pal, input).labelInk, board: true, keep: keepOf(input) }),
          swipePill(input, pal, W, H),
          grit(0.12),
        ];
      },
    },
    {
      id: 'cover-boxes', name: 'Cover with highlight boxes', focal: 'athlete', family: 'cover', looks: true,
      about: 'ES cover image: a full-bleed action photo, the team colour rising from the bottom, the headline stacked in staggered highlight boxes.',
      needs: 'an ES photo + a headline',
      kinds: ['person', 'score', 'none', 'record', 'quote', 'money', 'count'],
      tones: ['dark', 'vivid', 'duotone'],
      fits: i => has.photo(i) && has.headline(i),
      build(input, v) {
        // gen5 board COVER IMAGE (2335:1869 Browns, 2335:1881 Lakers, 2335:740).
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const inv = v === 2 && bc.invBox !== '#FFFFFF';
        const box = inv ? bc.invBox : bc.box;
        const ink = inv ? bc.invInk : bc.boxInk;
        const headH = H >= 1900 ? 720 : H <= 1100 ? 400 : 540;
        const mono = pal.toneName === 'editorial';
        const hero = pickPhoto(input, ['action', 'celebration', 'portrait']);
        return [
          { type: 'background', fill: { kind: 'solid', colors: [bc.deep] } },
          { type: 'photo', src: hero.src, focus: hero.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', levels: true, vignette: 0.25, ...(mono ? { grayscale: true } : {}) },
          { type: 'shape', shape: 'gradient', x: 0, y: 0, w: W, h: 300, color: '#000000', stops: [[0, 0.42], [1, 0]] },
          boardFade(W, H, mono ? '#000000' : bc.field, 1.35),
          esHead(input.headline, pal, { x: SAFE, y: H - SAFE - 64 - headH - (input.swipe ? 40 : 0), w: W - SAFE * 2, h: headH }, {
            size: BOARD.head, minSize: 78, maxLines: 4, words: input.highlight, bg: box, ink, hi: ink, board: true, cascade: CASCADES[v % 3], keep: keepOf(input),
          }),
          swipePill(input, pal, W, H),
          grit(0.12),
        ];
      },
    },
    {
      id: 'frame-break', name: 'Cut-out breaks the frame', focal: 'athlete', family: 'cover', looks: true,
      about: 'The photo in an inset frame with the player cut out of it in register, so the head and shoulders rise out of the frame; the headline boxed across the frame foot.',
      needs: 'a person with an ES photo and its cut-out + a headline',
      kinds: ['person', 'record', 'score', 'none', 'count'],
      tones: ['dark', 'vivid', 'paper', 'esblue', 'duotone'],
      fits: i => has.cutout(i) && Boolean(sourcePhoto(i)?.src) && has.headline(i),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const src = sourcePhoto(input);
        const top = input.swipe ? 214 : 150;
        const lift = H <= 1100 ? 0.16 : 0.2;
        const headH = H >= 1900 ? 470 : H <= 1100 ? 250 : 330;
        const fx = v === 1 ? 130 : 80;
        const fw = W - fx * 2;
        const fh = Math.round((H - SAFE - headH + 90 - top) / (1 + lift));
        const fy = H - SAFE - headH + 90 - fh;
        const t = treatFor(pal);
        return [
          { type: 'background', fill: { kind: 'radial', colors: [pal.bg2, pal.bg], at: { x: 0.5, y: 0.35 } }, texture: darkTone(pal) ? 'halftone' : 'grain', textureColor: pal.accent, textureOpacity: darkTone(pal) ? 0.14 : 0.12 },
          kickerPill(input, pal, topX(input), SAFE + 12, { bg: pal.box, color: pal.boxInk, maxW: topW(input, W) }),
          {
            ...cutLayer(input.cutout, { x: fx, y: fy, w: fw, h: fh }, pal, { align: 'center' }),
            breakout: { photo: src.src, focus: src.focus, frame: { x: fx, y: fy, w: fw, h: fh }, lift, shade: 0.45, border: { color: darkTone(pal) ? '#FFFFFF' : pal.ink, width: 10 }, ...(t.tritone ? { tritone: t.tritone } : t.grayscale ? { grayscale: true } : {}), levels: true },
          },
          esHead(input.headline, pal, { x: SAFE, y: fy + fh - 70, w: W - SAFE * 2, h: H - SAFE - (fy + fh - 70) - (input.swipe ? 56 : 0) }, { size: 124, maxLines: 3, words: input.highlight, align: 'center', valign: 'top', stagger: v === 2 ? [0, 50] : null }),
          swipePill(input, pal, W, H),
          grain(0.05),
        ];
      },
    },
    {
      id: 'quote-boxes', name: 'Quote in boxes over portrait', focal: 'type', family: 'quote', looks: true,
      about: 'ES quote post: the speaker full-bleed, the quote set in white highlight boxes with quote marks, the context line under it.',
      needs: 'a quote + a photo of the speaker',
      kinds: ['quote'],
      tones: ['dark', 'vivid', 'editorial', 'esblue'],
      fits: i => has.quote(i) && has.photo(i) && words(i.quote.text).length <= 18,
      build(input, v) {
        // gen5 board QUOTE (2335:1395 / 2335:1418): dark portrait, the quote in
        // white boxes with quote squares, the credit line under it.
        const { W, H } = frame(input);
        const pal = input.palette;
        const qH = H >= 1900 ? 700 : H <= 1100 ? 400 : 520;
        const qY = H - SAFE - 110 - qH;
        const speaker = pickPhoto(input, ['portrait', 'action', 'celebration']);
        return [
          { type: 'background', fill: { kind: 'solid', colors: ['#0A0A0A'] } },
          { type: 'photo', src: speaker.src, focus: speaker.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', levels: true, vignette: 0.5 },
          { type: 'shape', shape: 'gradient', x: 0, y: Math.round(H * 0.3), w: W, h: H - Math.round(H * 0.3), color: '#000000', stops: [[0, 0], [0.45, 0.55], [1, 0.9]] },
          esHead(input.quote.text, pal, { x: SAFE, y: qY, w: W - SAFE * 2, h: qH }, { role: 'quote', size: BOARD.quote, minSize: 60, maxLines: 4, words: input.highlight, bg: '#FFFFFF', ink: BOARD.ink, hi: readable(boardColors(pal, input).labelInk, '#FFFFFF', 3), align: v === 1 ? 'left' : 'center', valign: 'bottom', board: true, quoteMarks: true, cascade: v === 2 ? [0, 0.35, 0.15] : null, keep: keepOf(input) }),
          { type: 'text', role: 'name', text: upper(input.quote.by), x: SAFE, y: H - SAFE - 74, w: W - SAFE * 2 - (input.swipe ? 220 : 0), h: 50, font: 'display', size: BOARD.credit, minSize: 28, maxLines: 1, color: '#FFFFFF', align: v === 1 ? 'left' : 'center', valign: 'bottom' },
          swipePill(input, pal, W, H),
          grit(0.12),
        ];
      },
    },
    {
      id: 'quote-card', name: 'Quote card on photo', focal: 'type', family: 'quote', looks: true,
      about: 'ES quote card: the speaker on the top two-thirds, a light card across the foot with a quote tag, the quote and the speaker name tag.',
      needs: 'a quote + a photo of the speaker',
      kinds: ['quote'],
      tones: ['dark', 'paper', 'vivid', 'esblue'],
      fits: i => has.quote(i) && has.photo(i) && words(i.quote.text).length <= 34,
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const cardH = H >= 1900 ? 640 : H <= 1100 ? 400 : 470;
        const cardY = H - SAFE - cardH - (input.swipe ? 60 : 0);
        const card = pal.toneName === 'paper' ? '#FFFFFF' : '#EBEAE6';
        const tagC = readable(signature(teamColors(pal)), card, 4.5);
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, ...(pal.toneName === 'paper' ? { texture: 'grain', textureOpacity: 0.12 } : {}) },
          { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: pal.toneName === 'paper' ? SAFE : 0, y: pal.toneName === 'paper' ? (input.swipe ? 214 : 170) : 0, w: pal.toneName === 'paper' ? W - SAFE * 2 : W, h: pal.toneName === 'paper' ? cardY + 120 - (input.swipe ? 214 : 170) : H, mask: pal.toneName === 'paper' ? 'round' : 'rect', radius: 10, vignette: pal.toneName === 'paper' ? 0 : 0.35, ...treatFor(pal) },
          ...(pal.toneName === 'paper' ? [{ type: 'text', role: 'kicker', text: upper(input.kicker || ''), x: topX(input), y: SAFE + 14, w: topW(input, W), h: 70, font: 'display', size: 72, minSize: 40, maxLines: 1, color: pal.ink, align: 'left', valign: 'top' }] : [mist(W, H, pal, 0.45, 0.9, pal.toneName === 'vivid' ? pal.bg : pal.toneName === 'esblue' ? ES.navy : '#000000')]),
          { type: 'shape', shape: 'rect', x: SAFE, y: cardY, w: W - SAFE * 2, h: cardH, color: card, radius: 14, fx: { shadow: { color: '#000000', blur: 40, x: 0, y: 16, alpha: 0.35 } } },
          { type: 'shape', shape: 'rect', x: v === 1 ? W / 2 - 32 : SAFE + 40, y: cardY + 36, w: 64, h: 52, color: tagC },
          { type: 'shape', shape: 'quote', x: v === 1 ? W / 2 - 22 : SAFE + 50, y: cardY + 46, w: 44, h: 32, color: bestInk(tagC) },
          { type: 'text', role: 'quote', text: upper(input.quote.text), x: SAFE + 40, y: cardY + 116, w: W - SAFE * 2 - 80, h: cardH - 116 - 90, font: 'display', size: 84, minSize: 36, maxLines: 5, lineHeight: 0.95, color: '#111111', align: v === 1 ? 'center' : 'left', valign: 'top', highlight: { words: (input.highlight || []).map(upper), color: tagC } },
          tagPill(input.quote.by, SAFE + 40, cardY + cardH - 74, pal, { bg: tagC, ink: bestInk(tagC), h: 40, maxW: W - SAFE * 2 - 80, align: v === 1 ? 'center' : 'left' }),
          swipePill(input, pal, W, H),
        ];
      },
    },
    {
      id: 'quote-duo', name: 'Two voices', focal: 'type', family: 'quote', looks: true,
      about: 'ES dual-portrait quote: a checkerboard of two portraits and two light quote panels, each quote with its speaker tag.',
      needs: 'two quotes from two people + a photo of each',
      kinds: ['quote'],
      tones: ['paper', 'light', 'dark'],
      fits: i => duoVoices(i).length === 2,
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const [a, b] = duoVoices(input);
        const half = W / 2;
        const midY = Math.round(H / 2);
        const panel = pal.bg;
        const ink = pal.ink;
        const tag = readable(signature(teamColors(pal)), panel, 4.5);
        const quoteText = (q, x, y, h, flip) => [
          { type: 'shape', shape: 'quote', x: x + SAFE, y: flip ? y + h - 130 : y + (x > 10 || input.swipe ? 120 : 60), w: 100, h: 74, color: ink, ...(flip ? { flip: true } : {}) },
          { type: 'text', role: 'quote', text: upper(q.text), x: x + SAFE, y: y + (flip ? 50 : (x > 10 || input.swipe ? 220 : 170)), w: half - SAFE * 2, h: h - (flip ? 50 : (x > 10 || input.swipe ? 220 : 170)) - (flip ? 170 : 70), font: 'display', size: 80, minSize: 30, maxLines: 6, lineHeight: 0.92, color: ink, align: 'left', valign: 'top' },
          tagPill(q.by, x + SAFE, flip ? y + h - 200 : y + h - 64, pal, { bg: tag, ink: bestInk(tag), h: 38, maxW: half - SAFE * 2 }),
        ];
        const photo = (p, x, y) => ({ type: 'photo', src: p.src, focus: p.focus || { x: 0.5, y: 0.3 }, x, y, w: half, h: H - midY, mask: 'rect', ...treatFor(pal) });
        const yTop = 0;
        return [
          { type: 'background', fill: { kind: 'solid', colors: [panel] }, texture: 'grain', textureOpacity: 0.1 },
          photo(a.photo, v === 1 ? 0 : half, yTop),
          photo(b.photo, v === 1 ? half : 0, midY),
          ...quoteText(a, v === 1 ? half : 0, yTop, midY, false),
          ...quoteText(b, v === 1 ? 0 : half, midY, H - midY, true),
        ];
      },
    },
    {
      id: 'headshot-grid', name: 'Headshot grid', focal: 'athlete', family: 'grid', looks: true,
      about: 'ES grid: a title over a tight grid of player headshots (2x2 to 4x3), each tile in a team colour with a name tag.',
      needs: '4+ headshots (or photos) of different people + a headline',
      kinds: ['person', 'none', 'count'],
      tones: ['paper', 'light', 'dark', 'esblue'],
      fits: i => gridPeople(i).length >= 4 && has.headline(i),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const people = gridPeople(input);
        const n = people.length >= 12 && H >= 1300 ? 12 : people.length >= 9 ? 9 : people.length >= 6 ? 6 : 4;
        const cols = n === 4 ? 2 : n === 12 ? 4 : 3;
        const rows = Math.ceil(n / cols);
        const titleY = input.swipe ? 214 : SAFE;
        const top = titleY + 210;
        const gap = 16;
        const gw = W - SAFE * 2;
        const cw = (gw - gap * (cols - 1)) / cols;
        const ch = Math.min(cw * 1.08, (H - SAFE - top - gap * (rows - 1)) / rows);
        const gx = SAFE + (gw - (cw * cols + gap * (cols - 1))) / 2;
        const tiles = teamColors(pal);
        const tileColor = k => (v === 1 ? pal.box : mix(tiles[k % tiles.length], '#000000', lum(tiles[k % tiles.length]) > 0.5 ? 0.3 : 0.05));
        return [
          paperBg(pal),
          { type: 'text', role: 'headline', text: upper(input.headline), x: topX(input), y: titleY, w: topW(input, W), h: 150, font: 'display', size: 84, minSize: 44, maxLines: 2, lineHeight: 0.92, color: pal.ink, align: 'left', valign: 'top', highlight: { words: (input.highlight || []).map(upper), color: pal.accent } },
          { type: 'shape', shape: 'rect', x: SAFE, y: titleY + 166, w: W - SAFE * 2, h: 4, color: pal.ink },
          ...people.slice(0, n).flatMap((p, k) => {
            const x = Math.round(gx + (k % cols) * (cw + gap));
            const y = Math.round(top + Math.floor(k / cols) * (ch + gap));
            const name = nameOf(p);
            return [
              { type: 'shape', shape: 'rect', x, y, w: cw, h: ch, color: tileColor(k), radius: 8 },
              p.cut ? { type: 'cutout', src: p.src, x: x + 6, y: y + 10, w: cw - 12, h: ch - 10, anchor: 'bottom', fx: { shadow: { color: '#000000', blur: 14, x: 0, y: 6, alpha: 0.35 } } }
                : { type: 'photo', src: p.src, focus: p.focus || { x: 0.5, y: 0.25 }, x, y, w: cw, h: ch, mask: 'round', radius: 8, zoom: 1.15 },
              ...(name && n <= 9 ? [tagPill(name, x + 10, y + ch - 46, pal, { h: 34, maxW: cw - 20, bg: '#FFFFFF', ink: '#111111' })] : []),
            ];
          }),
        ];
      },
    },
    {
      id: 'ranked-table', name: 'Ranked table', focal: 'data', family: 'listicle', looks: true,
      about: 'ES listicle: a light paper table, title over a rule, rows with a coloured rank square, logo, name, value and a headshot at the row end.',
      needs: '3-8 ranked rows (input.rows: name, value, logo, headshot) or numbers for 3+ different people + a headline',
      kinds: ['count', 'money', 'compare', 'none'],
      tones: ['paper', 'light', 'dark'],
      fits: i => tableRows(i).length >= 3 && has.headline(i),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const maxRows = H >= 1900 ? 8 : H <= 1100 ? 5 : 6;
        const rows = tableRows(input).slice(0, maxRows);
        const titleY = input.swipe ? 214 : SAFE;
        const head = titleY + 196;
        const avail = H - SAFE - head;
        const rowH = Math.min(H >= 1900 ? 230 : 200, avail / rows.length);
        const sq = Math.round(Math.min(96, rowH * 0.56));
        const hasLogo = rows.some(r => r.logo);
        const hasShot = rows.some(r => r.headshot);
        const nameX = SAFE + sq + 24 + (hasLogo ? sq + 20 : 0);
        const shotW = hasShot ? Math.round(rowH * 1.05) : 0;
        const valueW = rows.some(r => r.value) ? 250 : 0;
        const valueX = W - SAFE - valueW - (hasShot ? shotW + 10 : 0);
        const rule = darkTone(pal) ? mix('#FFFFFF', pal.bg, 0.7) : mix(pal.ink, pal.bg, 0.78);
        const cols = teamColors(pal);
        // Rows fill the page; a short table sits under the title, the rest is air at the foot only when rows are few.
        return [
          paperBg(pal),
          v === 1
            ? esHead(input.headline, pal, { x: topX(input), y: titleY, w: topW(input, W), h: 170 }, { size: 84, minSize: 40, maxLines: 2, valign: 'top' })
            : { type: 'text', role: 'headline', text: upper(input.headline), x: topX(input), y: titleY, w: topW(input, W), h: 160, font: 'display', size: 90, minSize: 44, maxLines: 2, lineHeight: 0.92, color: pal.ink, align: 'left', valign: 'top', highlight: { words: (input.highlight || []).map(upper), color: pal.accent } },
          { type: 'shape', shape: 'rect', x: SAFE, y: head - 18, w: W - SAFE * 2, h: 5, color: pal.ink },
          ...rows.flatMap((r, k) => {
            const y = Math.round(head + k * rowH);
            const sqColor = r.color && hexRe.test(r.color) ? normHex(r.color) : v === 2 ? pal.box : readable(cols[k % cols.length], pal.bg, 3);
            return [
              ...rankSquare(r.rank || k + 1, SAFE, y + (rowH - sq) / 2, sq, sqColor, pal),
              ...(r.logo ? [{ type: 'logo', kind: 'team', src: r.logo, x: SAFE + sq + 20, y: y + (rowH - sq) / 2, w: sq, h: sq }] : []),
              { type: 'text', role: 'label', text: upper(r.name), x: nameX, y: y + 14, w: valueX - nameX - 16, h: rowH - 28, font: 'display', size: Math.round(rowH * 0.34), minSize: 26, maxLines: 2, lineHeight: 0.92, color: pal.ink, align: 'left', valign: 'middle' },
              ...(r.value ? [{ type: 'text', role: 'label', text: upper(r.value), x: valueX, y: y + 18, w: valueW, h: rowH - 36, font: 'display', size: Math.round(rowH * 0.4), minSize: 28, maxLines: 1, color: readable(pal.accent, pal.bg, 3), align: 'right', valign: 'middle' }] : []),
              ...(r.headshot ? [r.headshotCut
                ? { type: 'cutout', src: r.headshot, x: W - SAFE - shotW, y: y + 4, w: shotW, h: rowH - 6, anchor: 'bottom', fx: { shadow: { color: '#000000', blur: 12, x: 0, y: 4, alpha: 0.25 } } }
                : { type: 'photo', src: r.headshot, focus: r.headshotFocus || { x: 0.5, y: 0.22 }, x: W - SAFE - shotW, y: y + 10, w: shotW, h: rowH - 18, mask: 'round', radius: 6, zoom: 1.25 }] : []),
              { type: 'shape', shape: 'rect', x: SAFE, y: y + rowH - 2, w: W - SAFE * 2, h: 2, color: rule },
            ];
          }),
        ];
      },
    },
    {
      id: 'bar-race', name: 'Bar graph with cut-out', focal: 'data', family: 'bar-graph', looks: true,
      about: 'ES bar graph: a boxed title, 2-4 bars of ONE measure (seasons, or different players) on a light page, values inside, label tags at the bar ends, the player cut out at the foot.',
      needs: 'one measure across 2-4 seasons or players (input.bars, or numbers labelled by year / person) + a headline',
      kinds: ['compare', 'pct', 'count', 'money'],
      tones: ['paper', 'light', 'esblue', 'dark'],
      fits: i => barStats(i).length >= 2 && has.headline(i),
      build(input, v) {
        // gen5 board BAR GRAPH (2335:1297 / 2335:1324): light grey grit page,
        // a black title box and a white subtitle box, framed 106px bars in the
        // team colour with the value inside, a tag box over each bar's end, the
        // player cut out at the foot.
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const dark = darkTone(pal);
        const bars = barStats(input).slice(0, H <= 1100 ? 3 : 4);
        const max = Math.max(...bars.map(b => b.n));
        const titleY = input.swipe ? 214 : SAFE;
        const sub = clean(input.kicker) || clean(input.label);
        const top = titleY + (sub ? 290 : 250);
        const cutH = has.cutout(input) ? Math.round(H * 0.48) : 0;
        // No image at the foot: the bars take the page (bigger, more air).
        const bare = !has.cutout(input) && !has.photo(input);
        const barH = bare ? Math.min(150, (H - top - SAFE) / bars.length - 70) : Math.max(70, Math.min(106, (H - top - SAFE - cutH * 0.45) / bars.length - 58));
        const step = barH + (bare ? 70 : 58);
        const barW = W - SAFE * 2;
        const fill = v === 2 ? BOARD.tag : dark ? bc.labelInk : readable(bc.field, BOARD.paper, 3);
        const tagBg = v === 2 ? bc.field : fill === BOARD.tag ? '#111111' : BOARD.tag;
        const page = dark ? bc.deep : BOARD.paper;
        return [
          { type: 'background', fill: { kind: 'solid', colors: [page] } },
          grit(dark ? 0.12 : 0.2),
          esHead(input.headline, pal, { x: topX(input), y: titleY, w: topW(input, W), h: 190 }, { size: 107, minSize: 52, maxLines: 2, valign: 'top', bg: dark ? '#FFFFFF' : '#000000', ink: dark ? '#000000' : '#FFFFFF', hi: dark ? '#000000' : '#FFFFFF', board: true, keep: keepOf(input) }),
          ...(sub ? [esHead(sub, pal, { x: topX(input), y: titleY + 196, w: topW(input, W), h: 52 }, { role: 'kicker', size: 49, minSize: 30, maxLines: 1, valign: 'top', bg: dark ? bc.field : '#FFFFFF', ink: dark ? '#FFFFFF' : '#000000', board: true })] : []),
          ...(has.cutout(input) ? [{ ...cutLayer(input.cutout, { x: v === 1 ? 0 : W - 620, y: H - cutH, w: 620, h: cutH }, pal, { align: v === 1 ? 'left' : 'right', mono: v !== 2, rim: false }), maxW: 760 }]
            : has.photo(input) ? [{ type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: Math.round(top + bars.length * step + 10), w: W, h: H - Math.round(top + bars.length * step + 10), mask: 'rect', grayscale: v !== 2, levels: true, fade: { to: 'top', from: 0.3 } }] : []),
          ...bars.flatMap((b, k) => {
            const y = Math.round(top + k * step);
            const w = Math.max(220, Math.round((barW * b.n) / max));
            return [
              { type: 'shape', shape: 'rect', x: SAFE, y, w: barW, h: barH, color: dark ? mix(page, '#FFFFFF', 0.1) : '#FFFFFF', opacity: dark ? 1 : 0.35 },
              { type: 'shape', shape: 'rect', x: SAFE, y, w, h: barH, color: fill },
              { type: 'shape', shape: 'frame', x: SAFE, y, w: barW, h: barH, color: dark ? '#FFFFFF' : '#000000', lineWidth: 2 },
              { type: 'text', role: 'label', text: upper(b.text), ...(b.factId ? { factId: b.factId } : {}), x: SAFE + 40, y: y + barH * 0.14, w: Math.max(180, w - 60), h: barH * 0.72, font: 'display', size: 90, minSize: 30, maxLines: 1, color: bestInk(fill), align: 'left', valign: 'middle', guard: false },
              tagPill(b.label, SAFE + w - 380, y - 40, pal, { h: 36, maxW: 380, align: 'right', bg: tagBg, ink: bestInk(tagBg) }),
            ];
          }),
        ];
      },
    },
    {
      id: 'post-card', name: 'Social post card', focal: 'type', family: 'extra', looks: true,
      about: 'ES extra post: a real social post (account name + text) as a white card over the subject photo, blurred and dimmed, with the headline boxed above.',
      needs: 'a real social post (input.post: name, text) + a photo',
      kinds: ['quote', 'none'],
      tones: ['dark', 'vivid', 'esblue'],
      fits: i => Boolean(clean(i.post?.text) && clean(i.post?.name)) && has.photo(i),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const post = input.post;
        const text = clean(post.text);
        const cardW = W - SAFE * 2 - 40;
        const size = text.length < 140 ? 52 : text.length < 260 ? 44 : 36;
        const lines = Math.min(10, Math.ceil((text.length * size * 0.5) / (cardW - 80)) + 1);
        const cardH = Math.min(H * 0.62, 190 + lines * size * 1.22 + 50);
        const head = clean(input.headline) ? 1 : 0;
        const top = 214;
        const headH = H <= 1100 ? 190 : 240;
        const cardY = v === 1 || !head ? Math.round(Math.max(top, (H - cardH) / 2 - (head ? 120 : 0))) : Math.round(top + headH + 40);
        const cx = (W - cardW) / 2;
        const logo = input.logos?.[0]?.src;
        const avatar = post.avatar || '';
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pal.bg] } },
          { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', blur: v === 2 ? 0 : 22, zoom: 1.1, vignette: 0.5, ...treatFor(pal) },
          { type: 'shape', shape: 'rect', x: 0, y: 0, w: W, h: H, color: pal.toneName === 'vivid' ? pal.bg : pal.deep, opacity: v === 2 ? 0.55 : 0.4 },
          ...(head ? [esHead(input.headline, pal, v === 1 ? { x: SAFE, y: cardY + cardH + 50, w: W - SAFE * 2, h: H - SAFE - cardY - cardH - 50 - (input.swipe ? 56 : 0) } : { x: SAFE, y: top, w: W - SAFE * 2, h: headH }, { size: 110, minSize: 44, maxLines: 2, words: input.highlight, valign: v === 1 ? 'top' : 'bottom' })] : []),
          { type: 'shape', shape: 'rect', x: cx, y: cardY, w: cardW, h: cardH, color: '#FFFFFF', radius: 22, fx: { shadow: { color: '#000000', blur: 50, x: 0, y: 20, alpha: 0.45 } } },
          ...(avatar ? [{ type: 'photo', src: avatar, focus: allPhotos(input).concat(input.headshots || []).find(p => p.src === avatar)?.focus || { x: 0.5, y: 0.25 }, x: cx + 40, y: cardY + 40, w: 90, h: 90, mask: 'circle', zoom: 1.3 }]
            : logo ? [{ type: 'shape', shape: 'circle', x: cx + 40, y: cardY + 40, w: 90, h: 90, color: '#F2F2F2' }, { type: 'logo', kind: 'team', src: logo, x: cx + 52, y: cardY + 52, w: 66, h: 66 }]
              : [{ type: 'shape', shape: 'circle', x: cx + 40, y: cardY + 40, w: 90, h: 90, color: readable(signature(teamColors(pal)), '#FFFFFF', 3) }]),
          { type: 'text', role: 'name', text: clean(post.name), x: cx + 150, y: cardY + 50, w: cardW - 190, h: 42, font: 'body', size: 36, minSize: 24, maxLines: 1, color: '#111111', align: 'left', valign: 'top' },
          ...(clean(post.handle) ? [{ type: 'text', role: 'label', text: clean(post.handle), x: cx + 150, y: cardY + 96, w: cardW - 190, h: 34, font: 'body', size: 28, minSize: 22, maxLines: 1, color: '#536471', align: 'left', valign: 'top' }] : []),
          { type: 'text', role: 'body', text, x: cx + 40, y: cardY + 160, w: cardW - 80, h: cardH - 200, font: 'body', size, minSize: 26, maxLines: 10, lineHeight: 1.22, color: '#111111', align: 'left', valign: 'top' },
          swipePill(input, pal, W, H),
        ];
      },
    },
    {
      id: 'stat-sheet', name: 'Stat sheet', focal: 'data', family: 'extra', looks: true,
      about: 'ES stat composite: a logo tile and name block, a grid of 3-5 different stats with label tags, the subject large on the other side.',
      needs: 'a person or team (cut-out or photo) + 3-5 different real stats',
      kinds: ['count', 'record', 'person', 'compare'],
      tones: ['dark', 'vivid', 'esblue', 'duotone'],
      fits: i => (has.cutout(i) || has.photo(i)) && sheetStats(i).length >= 3,
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const stats = sheetStats(input).slice(0, H <= 1100 ? 4 : 5);
        const logo = input.logos?.[0]?.src;
        const name = clean(input.name || input.logos?.[0]?.name || '');
        const top = input.swipe ? 214 : 150;
        const gridY = top + 270;
        const rowsN = Math.ceil(stats.length / 2);
        const cellH = Math.min(250, (H - gridY - SAFE) / rowsN);
        const colW = 300;
        const cut = has.cutout(input);
        const right = v !== 1;
        const gx = right ? SAFE : W - SAFE - colW * 2;
        const nameW = Math.min(right ? 640 : colW * 2, W - SAFE - LOGO.w - SAFE - gx);
        return [
          { type: 'background', fill: { kind: 'linear', colors: [pal.bg2, pal.bg], angle: 90 } },
          cut ? fieldPhoto(input, pal, W, H, { opacity: 0.45, blur: 20 }) : { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', ...treatFor(pal), fx: { opacity: 0.9 } },
          { type: 'shape', shape: 'gradient', x: 0, y: 0, w: W, h: H, color: pal.deep, dir: right ? 'left' : 'right', stops: [[0, 0], [0.45, 0.55], [1, 0.9]] },
          ...(cut ? [{ ...cutLayer(input.cutout, { x: right ? W - 560 : 0, y: 230, w: 560, h: H - 230 }, pal, { align: right ? 'right' : 'left' }), maxW: 640 }] : []),
          ...(logo ? [{ type: 'shape', shape: 'rect', x: gx, y: top, w: 130, h: 130, color: '#FFFFFF', radius: 10 }, { type: 'logo', kind: 'team', src: logo, x: gx + 14, y: top + 14, w: 102, h: 102 }] : []),
          ...(name ? [{ type: 'text', role: 'name', text: upper(name), x: gx + (logo ? 150 : 0), y: top, w: nameW - (logo ? 150 : 0), h: 140, font: 'display', size: 76, minSize: 40, maxLines: 2, lineHeight: 0.9, color: '#FFFFFF', align: 'left', valign: 'middle' }] : []),
          ...(clean(input.kicker) ? [{ type: 'text', role: 'kicker', text: upper(input.kicker), x: gx, y: top + 160, w: colW * 2, h: 40, font: 'condensed', size: 32, minSize: 22, maxLines: 1, color: '#FFFFFF', align: 'left', valign: 'top' }] : []),
          ...stats.flatMap((s, k) => {
            const x = gx + (k % 2) * colW;
            const y = Math.round(gridY + Math.floor(k / 2) * cellH);
            return [
              numberLayer({ value: statText(s), label: '', factId: s.factId }, { x, y, w: colW - 50, h: cellH - 76 }, '#FFFFFF', { align: 'left', size: 160, noLabel: true, fx: { shadow: { color: '#000000', blur: 20, x: 0, y: 6, alpha: 0.4 } } }),
              tagPill(s.label, x, y + cellH - 66, pal, { h: 40, maxW: colW - 50 }),
            ];
          }),
          swipePill(input, pal, W, H),
          grain(0.05),
        ];
      },
    },
    {
      id: 'record-alert', name: 'Record alert', focal: 'number', family: 'stats', looks: true,
      about: 'Loud and celebratory for a record or milestone: the number centred on rays in the team colour, its label tag, a tilted RECORD ALERT box, the player rising from the foot.',
      needs: 'a record / milestone story (input.record, or record words in the brief) + a cut-out (or photo)',
      kinds: ['record', 'count', 'money'],
      tones: ['vivid', 'esblue', 'dark'],
      fits: i => Boolean(heroStat(i)) && !isRank(heroStat(i)) && has.cutout(i) && has.headline(i) && isRecordStory(i),
      build(input, v) {
        // gen5 board stats post with a label box ("HISTORY" 2335:779,
        // "RECORD ALERT!" 2335:1725): the number huge, the player bleeding off
        // the foot, a white box with the alert in the team colour.
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const st = heroStat(input);
        const numTop = SAFE + LOGO.h + SAFE + 2;
        const numH = H >= 1900 ? 420 : H <= 1100 ? 240 : 300;
        const cut = has.cutout(input);
        const alert = isHook(input.kicker) ? upper(input.kicker) : /\bhistory|historic|first\b/i.test(input.headline || '') ? 'HISTORY' : 'RECORD ALERT!';
        const cutTop = Math.round(numTop + numH * 0.58);
        const src = sourcePhoto(input);
        const caption = st.label || input.label || '';
        return [
          { type: 'background', fill: { kind: 'solid', colors: [bc.field] } },
          ...(src?.src ? [{ type: 'photo', src: src.src, focus: src.focus, x: 0, y: 0, w: W, h: H, mask: 'rect', zoom: 1.25, blur: cut ? 16 : 0, levels: !cut, fx: { opacity: cut ? 0.6 : 0.9 } }] : []),
          { type: 'shape', shape: 'gradient', x: 0, y: 0, w: W, h: Math.round(H * 0.5), color: bc.deep, stops: [[0, 0.6], [1, 0]] },
          { ...numberLayer({ ...st, label: '' }, { x: SAFE, y: numTop, w: W - SAFE * 2, h: numH }, '#FFFFFF', { align: 'center', size: 700, noLabel: true }), valign: 'top', board: true, overlap: 0.42 },
          ...(cut ? [{ ...cutLayer(input.cutout, { x: 0, y: cutTop, w: W, h: H - cutTop }, pal, { align: v === 1 ? 'right' : 'center', rim: false }), bleed: true, maxW: Math.round(W * 1.05) }] : []),
          boardFade(W, H, bc.field, 1.2),
          ...(caption ? [{ type: 'text', role: 'label', text: upper(caption), x: W - SAFE - 440, y: numTop + numH + 22, w: 440, h: 104, font: 'display', size: BOARD.caption, minSize: 34, maxLines: 2, lineHeight: 0.86, color: '#FFFFFF', align: 'right', valign: 'top', phrase: true, fx: { shadow: { color: '#000000', blur: 18, x: 0, y: 4, alpha: 0.45 } } }] : []),
          esHead(alert, pal, { x: SAFE, y: H - SAFE - 250 - (input.swipe ? 56 : 0), w: W - SAFE * 2, h: 170 }, { role: 'kicker', size: 164, minSize: 70, maxLines: 1, bg: v === 2 ? bc.labelInk : '#FFFFFF', ink: v === 2 ? '#FFFFFF' : bc.labelInk, hi: v === 2 ? '#FFFFFF' : bc.labelInk, align: 'center', board: true }),
          // Never the same phrase twice: a headline that is the alert itself is not repeated.
          squashed(input.headline).replace(/[^a-z ]/g, '').trim() === squashed(alert).replace(/[^a-z ]/g, '').trim() ? null : { type: 'text', role: 'headline', text: upper(input.headline), x: SAFE, y: H - SAFE - 64 - (input.swipe ? 56 : 0), w: W - SAFE * 2, h: 64, font: 'display', size: 50, minSize: 30, maxLines: 1, color: '#FFFFFF', align: 'center', valign: 'bottom', phrase: true },
          swipePill(input, pal, W, H),
          grit(0.13),
        ];
      },
    },
    {
      id: 'editorial-feature', name: 'Lifestyle editorial', focal: 'athlete', family: 'lifestyle', looks: true,
      about: 'A clean magazine feature: the photo across the top, a white page below with a small kicker, a big black headline, one line of body and a second photo inset over the seam.',
      needs: 'an ES photo + a headline (+ a second photo)',
      kinds: ['person', 'none', 'quote', 'money'],
      tones: ['editorial', 'light', 'paper'],
      fits: i => has.photo(i) && has.headline(i),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const photoH = Math.round(H * (H <= 1100 ? 0.5 : clean(input.body) ? 0.56 : words(input.headline).length <= 4 ? 0.66 : 0.6));
        // gen-photo (2026-12-01): the inset goes on the side away from the
        // hero's face (a centred face: v1 left, else right) and is always a
        // framed photo; with no face to go by there is no inset. It is optional:
        // the renderer drops it when no crop keeps the face clear (planFaces).
        const side = faceSide(input.photo);
        const inset = v !== 2 && side ? (input.photos || []).find(p => isFramed(p.focus)) : null;
        const insetLeft = side === 'right' || (side === 'centre' && v === 1);
        const insetW = 300;
        const insetH = 360;
        const textY = photoH + 50;
        const textW = inset ? W - SAFE * 2 - insetW - 30 : W - SAFE * 2;
        const insetX = insetLeft ? SAFE : W - SAFE - insetW;
        const textX = inset && insetLeft ? SAFE + insetW + 30 : SAFE;
        return [
          paperBg(pal),
          { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: 0, y: 0, w: W, h: photoH, mask: 'rect', levels: true, ...(pal.toneName === 'editorial' && v === 2 ? { grayscale: true } : {}) },
          { type: 'shape', shape: 'gradient', x: 0, y: 0, w: W, h: 230, color: '#000000', stops: [[0, 0.4], [1, 0]] },
          ...(inset ? [{ type: 'photo', src: inset.src, focus: inset.focus, x: insetX, y: photoH - 200, w: insetW, h: insetH, mask: 'rect', inset: true, optional: true, border: { color: pal.bg, width: 12 }, fx: { shadow: { color: '#000000', blur: 30, x: 0, y: 14, alpha: 0.3 } } }] : []),
          { type: 'text', role: 'kicker', text: upper(input.kicker || ''), x: textX, y: textY, w: textW, h: 40, font: 'condensed', size: 32, minSize: 24, maxLines: 1, color: pal.accent, align: 'left', valign: 'top', tracking: 3 },
          { type: 'text', role: 'headline', text: upper(input.headline), x: textX, y: textY + 56, w: textW, h: H - SAFE - textY - 56 - (clean(input.body) ? 110 : 0), font: 'display', size: 150, minSize: 50, maxLines: 4, lineHeight: 0.9, color: pal.ink, align: 'left', valign: 'top', highlight: { words: (input.highlight || []).map(upper), color: pal.accent } },
          ...(clean(input.body) ? [{ type: 'text', role: 'body', text: clean(input.body), x: SAFE, y: H - SAFE - 90, w: W - SAFE * 2, h: 90, font: 'body', size: 30, minSize: 24, maxLines: 2, color: mix(pal.ink, pal.bg, 0.2), align: 'left', valign: 'bottom' }] : []),
        ];
      },
    },
    {
      id: 'split-panel', name: 'Magazine split', focal: 'athlete', family: 'cover', looks: true,
      about: 'Half colour panel, half photo; the name stacked big in the panel, the player cut out in register so the figure steps over the seam into the panel.',
      needs: 'a person with an ES photo (+ its cut-out) + a headline',
      kinds: ['person', 'money', 'count', 'record', 'none'],
      tones: ['vivid', 'light', 'esblue', 'dark', 'paper'],
      fits: i => has.photo(i) && has.headline(i) && Boolean(clean(i.name)),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const right = v === 1;
        const pw = Math.round(W * 0.47);
        const px = right ? W - pw : 0;
        const ox = right ? 0 : pw;
        const st = heroStat(input);
        const cut = has.cutout(input);
        const src = cut ? sourcePhoto(input) : input.photo;
        const tx = px + (right ? 34 : SAFE);
        const tw = pw - SAFE - 34;
        const nameY = input.swipe && !right ? 214 : SAFE + 10;
        // Never the name twice: when the headline already says it, the panel leads with the kicker.
        const surname = squashed(input.name).split(' ').pop();
        const dup = surname && squashed(input.headline).split(/[^a-z'.-]+/).includes(surname);
        const lead = dup ? clean(input.kicker) : clean(input.name);
        const nameW = right ? Math.min(tw, W - SAFE - LOGO.w - SAFE - tx) : tw - (input.swipe ? topX(input) - SAFE : 0);
        const t = treatFor(pal);
        const photoBox = { x: ox, y: 0, w: W - pw, h: H };
        return [
          { type: 'background', fill: { kind: 'solid', colors: [pal.bg] }, ...(pal.toneName === 'paper' ? { texture: 'grain', textureOpacity: 0.12 } : {}) },
          cut
            ? { ...cutLayer(input.cutout, photoBox, pal, { rim: false }), fx: { shadow: { color: '#000000', blur: 30, x: right ? 12 : -12, y: 10, alpha: 0.4 } }, breakout: { photo: src.src, focus: src.focus, frame: photoBox, lift: -0.1, spill: 0.14, ...(t.tritone ? { tritone: t.tritone } : t.grayscale ? { grayscale: true } : {}) } }
            : { type: 'photo', src: src.src, focus: src.focus, ...photoBox, mask: 'rect', ...t },
          { type: 'shape', shape: 'rect', x: right ? W - pw : pw - 10, y: 0, w: 10, h: H, color: pal.accent },
          !lead ? null : { type: 'text', role: dup ? 'kicker' : 'name', text: upper(lead), x: right ? tx : topX(input) === SAFE ? tx : topX(input), y: nameY, w: nameW, h: 380, font: 'display', size: 170, minSize: 40, maxLines: 3, lineHeight: 0.86, color: pal.accent, align: 'left', valign: 'top' },
          // gen4: no tag to lead with (no sport kicker any more): the headline leads
          // the panel big at the top and the stat closes it at the foot.
          ...(st ? [numberLayer({ ...st, label: st.label }, lead ? { x: tx, y: nameY + 420, w: tw, h: 300 } : { x: tx, y: H - SAFE - 300 - (input.swipe ? 56 : 0), w: tw, h: 300 }, pal.ink, { align: 'left', size: 260, labelSize: 34 })] : []),
          lead
            ? { type: 'text', role: 'headline', text: upper(input.headline), x: tx, y: H - SAFE - 330 - (input.swipe ? 56 : 0), w: tw, h: 330, font: 'display', size: 96, minSize: 40, maxLines: 5, lineHeight: 0.9, color: pal.ink, align: 'left', valign: 'bottom', highlight: { words: (input.highlight || []).map(upper), color: pal.accent } }
            : { type: 'text', role: 'headline', text: upper(input.headline), x: right ? tx : topX(input) === SAFE ? tx : topX(input), y: nameY, w: nameW, h: st ? H - nameY - SAFE - 340 : H - nameY - SAFE, font: 'display', size: 170, minSize: 44, maxLines: 6, lineHeight: 0.86, color: pal.accent, align: 'left', valign: st ? 'top' : 'middle', highlight: { words: (input.highlight || []).map(upper), color: pal.ink } },
          swipePill(input, pal, W, H),
        ];
      },
    },
    {
      id: 'print-collage', name: 'Photo collage', focal: 'athlete', family: 'extra', looks: true,
      about: '3-5 ES photos as tilted prints with white borders and soft shadows, the subject cut out over the pile, the headline boxed below.',
      needs: '3+ ES photos (+ a cut-out) + a headline',
      kinds: ['person', 'none', 'score', 'record'],
      tones: ['paper', 'dark', 'vivid', 'esblue'],
      fits: i => allPhotos(i).length >= 3 && has.headline(i),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const shots = allPhotos(input).slice(0, H <= 1100 ? 3 : 4);
        const top = input.swipe ? 214 : 150;
        const areaH = H - top - (H <= 1100 ? 300 : 380);
        const pw = 520;
        const ph = Math.min(400, areaH * 0.62);
        const spots = [
          { x: SAFE + 10, y: top + 10, r: -6 }, { x: W - SAFE - pw - 10, y: top + 40, r: 5 },
          { x: SAFE + 60, y: top + areaH - ph - 10, r: 4 }, { x: W - SAFE - pw - 40, y: top + areaH - ph + 20, r: -5 },
        ];
        const order = v === 1 ? [1, 0, 3, 2] : [0, 1, 2, 3];
        const cut = has.cutout(input) && v !== 2;
        return [
          paperBg(pal),
          ...(darkTone(pal) ? [{ type: 'background', fill: { kind: 'radial', colors: [pal.bg2, pal.bg], at: { x: 0.5, y: 0.4 } }, texture: 'grain', textureOpacity: 0.1 }] : []),
          ...shots.map((p, k) => {
            const s = spots[order[k]];
            return { type: 'photo', src: p.src, focus: p.focus, x: s.x, y: s.y, w: pw, h: ph, mask: 'rect', border: { color: '#FFFFFF', width: 14 }, ...treatFor(pal), fx: { rotate: s.r, shadow: { color: '#000000', blur: 30, x: 0, y: 14, alpha: 0.35 } } };
          }),
          ...(cut ? [cutLayer(input.cutout, { x: 180, y: top + 120, w: W - 360, h: H - top - 120 - (H <= 1100 ? 160 : 210) }, pal, { align: 'center' })] : []),
          kickerPill(input, pal, topX(input), SAFE + 12, { bg: pal.box, color: pal.boxInk, maxW: topW(input, W) }),
          esHead(input.headline, pal, { x: SAFE, y: H - SAFE - (H <= 1100 ? 250 : 310) - (input.swipe ? 56 : 0), w: W - SAFE * 2, h: H <= 1100 ? 250 : 310 }, { size: 120, maxLines: 3, words: input.highlight, align: 'center', stagger: [0, 40] }),
          swipePill(input, pal, W, H),
        ];
      },
    },
    {
      id: 'light-stat', name: 'Light stat card', focal: 'number', family: 'stats', looks: true,
      about: 'A light page with the stat huge in the team colour, its label in a tag, the player cut out of a team-colour panel so the head rises above the panel edge.',
      needs: 'one real stat + a cut-out (or photo)',
      kinds: ['count', 'money', 'pct', 'record'],
      tones: ['light', 'paper', 'editorial'],
      fits: i => Boolean(heroStat(i)) && !isRank(heroStat(i)) && has.cutout(i) && has.headline(i),
      build(input, v) {
        // gen5: the board's light page (bar graph 2335:1297 / listicle 2335:2341):
        // #E8E8E8 with grit, a black title box under the top edge, the number
        // huge in the team colour, its label in a white box, the player cut out
        // in black and white rising from the foot.
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const st = heroStat(input);
        const cut = has.cutout(input);
        const right = v !== 1;
        const top = input.swipe ? 214 : SAFE;
        const numColor = readable(bc.field, BOARD.paper, 3);
        const numH = H <= 1100 ? 230 : H >= 1900 ? 380 : 300;
        const numY = Math.max(top + 230, Math.round(H * 0.56 - numH / 2));
        const cutTop = Math.round(H * 0.3);
        return [
          { type: 'background', fill: { kind: 'solid', colors: [BOARD.paper] } },
          grit(0.2),
          esHead(input.headline, pal, { x: topX(input), y: top, w: topW(input, W), h: 200 }, { size: 107, minSize: 54, maxLines: 2, valign: 'top', bg: v === 2 ? numColor : '#000000', ink: '#FFFFFF', hi: '#FFFFFF', board: true, keep: keepOf(input) }),
          { ...numberLayer({ ...st, label: '' }, { x: SAFE, y: numY, w: W - SAFE * 2, h: numH }, numColor, { align: right ? 'left' : 'right', size: 520, noLabel: true }), valign: 'top', board: true, overlap: 0.3 },
          ...(st.label ? [esHead(st.label, pal, { x: right ? SAFE : W - SAFE - 520, y: numY + numH + 18, w: 520, h: 64 }, { role: 'label', size: 52, minSize: 30, maxLines: 1, valign: 'top', align: right ? 'left' : 'right', bg: '#FFFFFF', ink: '#000000', hi: '#000000', board: true })] : []),
          cut
            ? { ...cutLayer(input.cutout, { x: right ? Math.round(W * 0.22) : 0, y: cutTop, w: Math.round(W * 0.78), h: H - cutTop }, pal, { align: right ? 'right' : 'left', mono: true, rim: false }), bleed: true, maxW: Math.round(W * 0.85) }
            : { type: 'photo', src: input.photo.src, focus: input.photo.focus, x: right ? Math.round(W * 0.42) : 0, y: cutTop, w: Math.round(W * 0.58), h: H - cutTop, mask: 'rect', grayscale: true, levels: true, fade: { to: 'top', from: 0.25 } },
        ];
      },
    },
  ];
  // Two voices for quote-duo: input.quotes [{ text, by, photo? }] or sides
  // [{ quote: { text, by }, photo }], each with a photo of that speaker.
  function duoVoices(i) {
    const people = allPhotos(i).concat((i.headshots || []).map(h => ({ ...h })));
    const photoFor = (q, k) => {
      const own = q.photo?.src || q.photo?.url ? { src: q.photo.src || q.photo.url, focus: q.photo.focus } : null;
      const byName = people.find(p => p.person && q.by && squashed(q.by).includes(squashed(p.person).split(' ').pop()));
      return own || byName || null;
    };
    const list = (Array.isArray(i.quotes) ? i.quotes : Array.isArray(i.sides) ? i.sides.map(s => ({ ...(s.quote || {}), photo: s.photo })) : [])
      .filter(q => clean(q?.text) && clean(q?.by) && words(q.text).length <= 22);
    const out = list.slice(0, 2).map((q, k) => ({ text: clean(q.text), by: clean(q.by), photo: photoFor(q, k) }));
    return out.length === 2 && out.every(q => q.photo?.src) && out[0].photo.src !== out[1].photo.src && squashed(out[0].by) !== squashed(out[1].by) ? out : [];
  }
  // People for a grid: headshots first (cut-outs welcome), else people photos.
  function gridPeople(i) {
    const shots = (i.headshots || []).filter(h => h?.src).map(h => ({ ...h, cut: /\.png(\?|$)/i.test(h.src) || h.cutout === true }));
    if (shots.length >= 4) return shots;
    const photos = allPhotos(i).filter(p => p.person);
    const seen = new Set();
    return shots.concat(photos.filter(p => !seen.has(p.person) && seen.add(p.person)));
  }
  // Ranked rows: input.rows, else the numbers list (label = name, display = value).
  function tableRows(i) {
    const people = statList(i, 8).filter(s => clean(s.who));
    const rows = Array.isArray(i.rows) && i.rows.length ? i.rows
      : new Set(people.map(s => squashed(s.who))).size >= 3 ? people.map(s => ({ name: s.who, value: statText(s), factId: s.factId })) : [];
    const logoFor = r => srcOf(r.logo) || (i.logos || []).find(l => r.team && squashed(l.name) === squashed(r.team))?.src || '';
    const shotFor = r => {
      const own = srcOf(r.headshot);
      if (own) return { src: own, focus: typeof r.headshot === 'object' ? focusOf(r.headshot) : undefined };
      const hit = (i.headshots || []).find(h => h.person && r.name && squashed(h.person) === squashed(r.name));
      return { src: hit?.src || '', focus: hit ? focusOf(hit) : undefined };
    };
    return rows.filter(r => clean(r?.name)).map(r => {
      const shot = shotFor(r);
      const headshot = shot.src;
      return { rank: r.rank, name: clean(r.name), value: clean(r.value || ''), logo: logoFor(r), headshot, ...(shot.focus ? { headshotFocus: shot.focus } : {}), headshotCut: /\.png(\?|$)/i.test(headshot), color: r.color || '' };
    });
  }
  // Bars: numbers that share a unit (all % / all $ / all plain), largest first kept in order.
  function barStats(i) {
    const explicit = Array.isArray(i.bars) && i.bars.length >= 2;
    const season = /^(?:19|20)\d\d(?:\s*[-/–]\s*\d{2,4})?$/;
    const pool = explicit ? i.bars : statList(i, 5);
    // A bar chart compares ONE measure: seasons ("2022"), or different people.
    const bySeason = pool.filter(s => season.test(clean(s.label)));
    const byPerson = pool.filter(s => clean(s.who));
    const chosen = explicit ? pool : bySeason.length >= 2 ? bySeason : new Set(byPerson.map(s => squashed(s.who))).size >= 2 ? byPerson.map(s => ({ ...s, label: s.who })) : [];
    const list = chosen.map(s => {
      const n = Number(String(s.value ?? s.display ?? '').replace(/[^0-9.]/g, ''));
      const unit = `${clean(s.prefix)}|${clean(s.suffix)}|${/%/.test(s.display || '') ? '%' : ''}`;
      return { n, unit, text: statText(s), label: s.label || s.who || '', factId: s.factId };
    }).filter(s => Number.isFinite(s.n) && s.n > 0);
    // gen5: a two-sided comparison (a final score, yards gained) is the
    // board's bar graph too: one bar a side, the side as its tag.
    if (list.length < 2 && i.compare?.a?.value && i.compare?.b?.value) {
      const side = x => ({ n: Number(String(x.value).replace(/[^0-9.]/g, '')), unit: '', text: clean(x.display || x.value), label: clean(x.label), factId: x.factId || i.compare.factId || '' });
      const pair = [side(i.compare.a), side(i.compare.b)].filter(x => Number.isFinite(x.n) && x.n > 0);
      return pair.length === 2 ? pair : [];
    }
    if (list.length < 2) return [];
    const unit = list[0].unit;
    const same = list.filter(s => s.unit === unit);
    return same.length >= 2 ? same : [];
  }
  // Different stats for a sheet: the record first, no value shown twice.
  function sheetStats(i) {
    const out = [];
    const seen = new Set();
    [...(i.record?.value ? [{ value: i.record.value, label: i.record.label || 'record', factId: i.record.factId }] : []), ...statList(i, 6)].forEach(s => {
      const key = statText(s).replace(/[^0-9.%$-]/g, '');
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(s);
    });
    return out;
  }
  // A record story: a record field, or record words in the copy.
  const isRecordStory = i => /\b(?:record|records|milestone|all-time|history|historic|first ever|most ever|career-high)\b/i.test(`${i.kicker || ''} ${i.headline || ''}`) || /\b(?:all-time|career|most ever|record)\b/i.test(i.number?.label && !/^record$/i.test(clean(i.number.label)) ? i.number.label : '');

  ARCHETYPES.push(...LOOKS);

  // ─── gen-variety (2026-12-01, owner: "i dont wanna see same 4 templates
  // everytime"): five more ES-board looks for stories with no stat and no
  // quote, and a two-person versus. Append-only. Every word on them is Acumin
  // Pro Condensed Black (font 'pill': boxed headlines, name tags, the
  // reaction); the canvas, 50px safe area, ES mark top-right and team palette
  // are the composer's own. Face rule: text and boxes sit on colour bands or
  // at the very foot of a photo slot (its lowest ~12%), never across the upper
  // part where a head is; photos are framed by their own focus box (photo
  // verify / Lane 2 face boxes) through coverRect.
  // The person's second photo (another person): versus-duo's right side.
  // gen-photo (Lane 2): every slot in these looks is a partial slot, so only
  // photos with framing data (a head / face) fill them; fewer framed photos and
  // the look does not fit (the gate refuses an unframed partial slot).
  const framedOf = i => allPhotos(i).filter(p => isFramed(p.focus));
  const otherPerson = i => framedOf(i).find(p => clean(p.person) && squashed(p.person) !== squashed(i.name) && p.src !== i.photo?.src) || null;
  // A reaction: a short quoted word or phrase ("'NOTHING'"), from input.reaction,
  // the headline's own quoted words, or a quote of 5 words or fewer.
  const QUOTED = /(?:^|[\s(:])['"“‘]([^'"”’]{2,28})['"”’](?=[\s.,!?:;)]|$)/;
  function reactionOf(i) {
    const own = clean(i.reaction);
    if (own && words(own).length <= 4) return own;
    const m = clean(i.headline).match(QUOTED);
    if (m && words(m[1]).length <= 4 && /[a-z]/i.test(m[1])) return clean(m[1]);
    if (clean(i.quote?.text) && words(i.quote.text).length <= 5) return clean(i.quote.text);
    return '';
  }
  // One clean photo slot (no tilt, no border): framed by its focus box.
  // A narrow slot under the ES mark's corner starts below the mark and its clear
  // space (204px), so the mark never sits on a head (top-left with a swipe).
  const slot = (p, box, pal, extra = {}, input = {}) => {
    const W = 1080;
    const zone = input.swipe ? { x0: 0, x1: SAFE + LOGO.w + SAFE } : { x0: W - SAFE - LOGO.w - SAFE, x1: W };
    const under = box.y < SAFE + LOGO.h + SAFE && box.w < W * 0.75 && box.x < zone.x1 && box.x + box.w > zone.x0;
    const b = under ? { ...box, y: SAFE + LOGO.h + SAFE, h: box.h - (SAFE + LOGO.h + SAFE - box.y) } : box;
    return { type: 'photo', src: p.src, focus: p.focus, ...(p.focal ? { focal: p.focal } : {}), ...(p.box ? { box: p.box } : {}), ...b, mask: 'rect', levels: true, ...treatFor(pal), ...extra };
  };
  const surnameOf = name => upper(words(name).slice(-1)[0] || '');
  const fieldOf = (pal, bc) => (darkTone(pal) ? bc.field : pal.bg);
  // A box colour that is never its container's (SM-06): the team box, else white, else black.
  const boxOn = (bc, container) => {
    const far = c => Math.sqrt(colorDist(normHex(c), normHex(container))) > 60 && contrast(c, container) >= 1.4;
    if (far(bc.box)) return { bg: bc.box, ink: bc.boxInk };
    if (far('#FFFFFF')) return { bg: '#FFFFFF', ink: readable(bc.labelInk, '#FFFFFF', 4.5) };
    return { bg: '#000000', ink: '#FFFFFF' };
  };
  // A pill pair that reads (text >= 4.5:1 on the box) and stands off what is
  // behind it (box >= 1.5:1 against the mist / field): the preferred box, the
  // palette's pill, the team accent, ES blue, white. Never the photo's dark tone.
  function pillOn(p, behind, prefer = []) {
    const boxes = [...prefer, p.pillBg, p.accent, ES.blue, '#FFFFFF'].map(normHex).filter(Boolean);
    for (const bg of boxes) {
      if (behind && contrast(bg, behind) < 1.5) continue;
      const ink = [p.pillInk, p.onAccent, '#FFFFFF', '#000000'].map(normHex).filter(Boolean).find(c => contrast(c, bg) >= 4.5);
      if (ink) return { bg, ink };
    }
    return { bg: '#FFFFFF', ink: '#000000' };
  }
  const LOOKS_GENVAR = [
    {
      id: 'magazine-split', name: 'Magazine split (boxed)', focal: 'athlete', family: 'lifestyle', looks: true,
      about: 'A magazine page: the photo fills one side of the top 60%, the name set big in Acumin Black beside it, the headline stacked in ES boxes across the foot.',
      needs: 'a named person with an ES photo + a headline',
      kinds: ['person', 'none', 'quote', 'versus'],
      tones: ['paper', 'light', 'editorial', 'vivid', 'dark'],
      fits: i => has.photo(i) && framedOf(i).length >= 1 && has.headline(i) && words(i.name).length >= 2 && words(i.headline).length >= 3,
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const right = v === 1;
        const pw = Math.round(W * 0.58);
        const ph = Math.round(H * (H <= 1100 ? 0.52 : 0.6));
        const px = right ? W - pw : 0;
        const colX = right ? SAFE : pw + 34;
        const colW = W - pw - 34 - SAFE;
        const colTop = right ? (input.swipe ? 214 : SAFE + 10) : SAFE + LOGO.h + SAFE + 2;
        const field = fieldOf(pal, bc);
        const nameInk = darkTone(pal) ? bestInk(field, ['#FFFFFF', bc.second || '#FFFFFF']) : readable(bc.field, field, 4.5);
        const headY = ph + 34;
        return [
          darkTone(pal) ? { type: 'background', fill: { kind: 'solid', colors: [field] } } : paperBg(pal),
          grit(darkTone(pal) ? 0.12 : 0.16),
          slot(framedOf(input)[0] || input.photo, { x: px, y: 0, w: pw, h: ph }, pal, {}, input),
          { type: 'shape', shape: 'rect', x: right ? px - 10 : pw, y: 0, w: 10, h: ph, color: bc.field === field ? bc.second || '#FFFFFF' : bc.field },
          { type: 'text', role: 'name', text: words(input.name).flatMap(w => upper(w).split(/(?<=-)/)).join(' '), x: colX, y: colTop, w: colW, h: ph - colTop - 20, font: 'pill', size: 150, minSize: 60, maxLines: 4, lineHeight: 0.86, color: nameInk, align: right ? 'left' : 'left', valign: v === 2 ? 'bottom' : 'top', keep: [] },
          esHead(input.headline, pal, { x: SAFE, y: headY, w: W - SAFE * 2, h: H - SAFE - headY - (input.swipe ? 56 : 0) }, {
            size: 140, minSize: 70, maxLines: 4, valign: 'top', words: input.highlight, bg: boxOn(bc, field).bg, ink: boxOn(bc, field).ink, hi: boxOn(bc, field).ink, board: true, cascade: CASCADES[(v + 1) % 3], keep: keepOf(input),
          }),
          swipePill(input, pal, W, H),
        ];
      },
    },
    {
      id: 'photo-collage', name: 'Photo grid collage', focal: 'athlete', family: 'grid', looks: true,
      about: 'An ES grid: one big photo and two smaller ones in a clean 3-up grid with thin gutters, the headline stacked in ES boxes on the colour band below.',
      needs: '3 ES photos + a headline',
      kinds: ['person', 'none', 'score', 'record'],
      tones: ['paper', 'light', 'dark', 'esblue'],
      fits: i => framedOf(i).length >= 3 && has.headline(i) && words(i.headline).length >= 3,
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const shots = framedOf(input).slice(0, 3);
        const g = 10;
        // The grid starts under the ES mark's band (204px), so no slot is cut short
        // under the mark and no face sits beneath it (Lane 2 resize check, 1:1).
        const top = SAFE + LOGO.h + SAFE;
        const gridH = Math.round(H * (H <= 1100 ? 0.44 : 0.5));
        const field = fieldOf(pal, bc);
        let boxes;
        if (v === 2) {
          // Three tall columns (never a wide band that would crop a standing figure's head).
          const cw = Math.round((W - g * 2) / 3);
          boxes = [0, 1, 2].map(k => ({ x: k * (cw + g), y: top, w: k === 2 ? W - 2 * (cw + g) : cw, h: gridH }));
        } else {
          const bigW = Math.round(W * 0.6);
          const bigX = v === 1 ? W - bigW : 0;
          const sx = v === 1 ? 0 : bigW + g;
          const sw = W - bigW - g;
          const sh = Math.round((gridH - g) / 2);
          boxes = [{ x: bigX, y: top, w: bigW, h: gridH }, { x: sx, y: top, w: sw, h: sh }, { x: sx, y: top + sh + g, w: sw, h: gridH - sh - g }];
        }
        const headY = top + gridH + 40;
        return [
          darkTone(pal) ? { type: 'background', fill: { kind: 'solid', colors: [field] } } : paperBg(pal),
          ...shots.map((p, k) => slot(p, boxes[k], pal, {}, input)),
          { type: 'shape', shape: 'rect', x: 0, y: top + gridH, w: W, h: 10, color: bc.field === field ? bc.second || '#FFFFFF' : bc.field },
          esHead(input.headline, pal, { x: SAFE, y: headY, w: W - SAFE * 2, h: H - SAFE - headY - (input.swipe ? 56 : 0) }, {
            size: 124, minSize: 70, maxLines: 4, valign: 'top', align: v === 1 ? 'right' : 'left', words: input.highlight, bg: boxOn(bc, field).bg, ink: boxOn(bc, field).ink, hi: boxOn(bc, field).ink, board: true, cascade: CASCADES[v % 3], keep: keepOf(input),
          }),
          swipePill(input, pal, W, H),
          grit(0.1),
        ];
      },
    },
    {
      id: 'photo-diptych', name: 'Two-photo diptych', focal: 'athlete', family: 'grid', looks: true,
      about: 'Two ES photos side by side under or over a team-colour seam, the headline in ES boxes on its own band (above or below the photos).',
      needs: '2 ES photos + a headline',
      kinds: ['person', 'none', 'versus', 'score'],
      tones: ['dark', 'light', 'esblue', 'paper'],
      fits: i => framedOf(i).length >= 2 && has.headline(i) && words(i.headline).length >= 3,
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const [a, b] = framedOf(input);
        const field = fieldOf(pal, bc);
        const seam = bc.field === field ? bc.second || '#FFFFFF' : bc.field;
        const ink = boxOn(bc, field);
        if (v === 1) {
          // The headline band on top (clear of the ES mark), the two photos side by side below it.
          const top = Math.round(H * (H <= 1100 ? 0.4 : 0.34));
          const half = Math.round((W - 12) / 2);
          return [
            { type: 'background', fill: { kind: 'solid', colors: [field] } },
            esHead(input.headline, pal, { x: topX(input), y: SAFE + 10, w: topW(input, W) - 40, h: top - SAFE - 40 }, { size: 116, minSize: 64, maxLines: 3, valign: 'top', align: 'left', words: input.highlight, bg: ink.bg, ink: ink.ink, hi: ink.ink, board: true, keep: keepOf(input) }),
            slot(a, { x: 0, y: top, w: half, h: H - top }, pal, {}, input),
            slot(b, { x: W - half, y: top, w: half, h: H - top }, pal, {}, input),
            { type: 'shape', shape: 'rect', x: half, y: top, w: W - half * 2, h: H - top, color: seam },
            { type: 'shape', shape: 'rect', x: 0, y: top - 12, w: W, h: 12, color: seam },
            swipePill(input, pal, W, H),
            grit(0.1),
          ];
        }
        const ph = Math.round(H * (H <= 1100 ? 0.56 : 0.64));
        const half = Math.round((W - 12) / 2);
        const headY = ph + 40;
        return [
          darkTone(pal) ? { type: 'background', fill: { kind: 'solid', colors: [field] } } : paperBg(pal),
          slot(a, { x: 0, y: 0, w: half, h: ph }, pal, {}, input),
          slot(b, { x: W - half, y: 0, w: half, h: ph }, pal, {}, input),
          { type: 'shape', shape: 'rect', x: half, y: 0, w: W - half * 2, h: ph, color: seam },
          { type: 'shape', shape: 'rect', x: 0, y: ph, w: W, h: 12, color: seam },
          esHead(input.headline, pal, { x: SAFE, y: headY, w: W - SAFE * 2, h: H - SAFE - headY - (input.swipe ? 56 : 0) }, { size: 124, minSize: 70, maxLines: 4, valign: 'top', align: v === 2 ? 'center' : 'left', words: input.highlight, bg: ink.bg, ink: ink.ink, hi: ink.ink, board: true, cascade: v === 2 ? null : CASCADES[0], keep: keepOf(input) }),
          swipePill(input, pal, W, H),
          grit(0.1),
        ];
      },
    },
    {
      id: 'reaction-card', name: 'Reaction card', focal: 'type', family: 'extra', looks: true,
      about: 'A reaction post: the photo across the top, one short quoted word or phrase from the story ("NOTHING") huge in a white ES box on the seam, the headline in team boxes below.',
      needs: 'an ES photo + a headline with a short quoted word or phrase (or a quote of 5 words or fewer)',
      kinds: ['person', 'none', 'quote', 'versus'],
      tones: ['vivid', 'dark', 'light', 'esblue'],
      fits: i => has.photo(i) && framedOf(i).length >= 1 && has.headline(i) && Boolean(reactionOf(i)),
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const field = fieldOf(pal, bc);
        const said = reactionOf(input);
        const side = v === 1;
        const ph = Math.round(H * (H <= 1100 ? 0.5 : 0.56));
        const rH = H <= 1100 ? 170 : 210;
        const rY = side ? Math.round(H * 0.3) : ph - Math.round(rH * 0.42);
        const photoBox = side ? { x: Math.round(W * 0.46), y: 0, w: W - Math.round(W * 0.46), h: H } : { x: 0, y: 0, w: W, h: ph };
        const textW = side ? Math.round(W * 0.46) - SAFE - 24 : W - SAFE * 2;
        const headY = side ? rY + rH + 40 : ph + Math.round(rH * 0.58) + 30;
        const rb = boxOn({ ...bc, box: '#FFFFFF', boxInk: readable(bc.labelInk, '#FFFFFF', 4.5) }, field);
        return [
          { type: 'background', fill: { kind: 'solid', colors: [field] } },
          grit(0.14),
          slot(framedOf(input)[0] || input.photo, photoBox, pal, {}, input),
          ...(side ? [] : [{ type: 'shape', shape: 'gradient', mist: true, x: 0, y: ph - 180, w: W, h: 180, color: field, stops: [[0, 0], [0.6, 0.6], [1, 0.9]] }]),
          esHead(said, pal, { x: SAFE, y: rY, w: side ? textW : W - SAFE * 2, h: rH }, { role: 'quote', size: side ? 150 : 190, minSize: 84, maxLines: 2, valign: 'middle', align: side ? 'left' : 'center', bg: rb.bg, ink: rb.ink, hi: rb.ink, board: true, quoteMarks: true }),
          esHead(input.headline, pal, { x: SAFE, y: headY, w: textW, h: H - SAFE - headY - (input.swipe ? 56 : 0) }, {
            size: side ? 96 : 110, minSize: 64, maxLines: side ? 6 : 4, valign: 'top', align: side ? 'left' : 'center', words: [], bg: boxOn(bc, field).bg, ink: boxOn(bc, field).ink, hi: boxOn(bc, field).ink, board: true, cascade: v === 2 ? CASCADES[2] : null, keep: keepOf(input),
          }),
          swipePill(input, pal, W, H),
        ];
      },
    },
    {
      id: 'versus-duo', name: 'Two-person versus', focal: 'contrast', family: 'extra', looks: true,
      about: 'Two named people face off: each one\'s photo on a half, a team-colour seam with a VS box, surname tags at the foot of each half, the headline in ES boxes below. For "X vs Y" and "compared to" stories.',
      needs: 'two named people, each with an ES photo + a headline',
      kinds: ['versus'],
      tones: ['dark', 'vivid', 'esblue'],
      fits: i => has.photo(i) && isFramed(i.photo.focus) && has.headline(i) && words(i.name).length >= 1 && Boolean(otherPerson(i)) && words(i.headline).length >= 3,
      build(input, v) {
        const { W, H } = frame(input);
        const pal = input.palette;
        const bc = boardColors(pal, input);
        const b = otherPerson(input);
        // Photos at the foot (v2) only where the canvas is tall enough for the tags to sit low.
        const low = v === 2 && H > 1100;
        const [L, R] = v === 1 ? [{ p: b, name: b.person }, { p: input.photo, name: input.name }] : [{ p: input.photo, name: input.name }, { p: b, name: b.person }];
        const top = low ? Math.round(H * 0.34) : 0;
        const ph = low ? H - top : Math.round(H * (H <= 1100 ? 0.58 : 0.66));
        const half = Math.round((W - 14) / 2);
        const seam = bc.second && contrast(bc.second, bc.field) >= 2 ? bc.second : '#FFFFFF';
        const tagH = H <= 1100 ? 56 : 70;
        const tagY = Math.min(top + ph - (H <= 1100 ? 6 : 20) - tagH, H - SAFE - tagH - (input.swipe ? 70 : 0));
        const vs = boxOn(bc, seam);
        const vsY = tagY;
        const headBox = low
          ? { x: topX(input), y: SAFE + 10, w: topW(input, W) - 40, h: top - SAFE - 30 }
          : { x: SAFE, y: ph + 34, w: W - SAFE * 2, h: H - SAFE - ph - 34 - (input.swipe ? 56 : 0) };
        return [
          { type: 'background', fill: { kind: 'solid', colors: [bc.deep] } },
          slot(L.p, { x: 0, y: top, w: half, h: ph }, pal, {}, input),
          slot(R.p, { x: W - half, y: top, w: half, h: ph }, pal, {}, input),
          { type: 'shape', shape: 'gradient', mist: true, x: 0, y: top + ph - 200, w: W, h: 200, color: bc.deep, stops: [[0, 0], [0.6, 0.6], [1, 0.9]] },
          { type: 'shape', shape: 'rect', x: half, y: top, w: W - half * 2, h: ph, color: seam },
          { type: 'pill', role: 'label', text: 'VS', x: Math.round(W / 2 - 60), y: vsY, h: tagH, maxW: 120, align: 'center', color: vs.ink, bg: vs.bg },
          { type: 'pill', role: 'name', text: surnameOf(L.name), x: SAFE, y: tagY, h: tagH, maxW: half - SAFE - 80, align: 'left', color: '#000000', bg: '#FFFFFF' },
          { type: 'pill', role: 'name', text: surnameOf(R.name), x: W - SAFE - (half - SAFE - 80), y: tagY, h: tagH, maxW: half - SAFE - 80, align: 'right', color: '#000000', bg: '#FFFFFF' },
          esHead(input.headline, pal, headBox, { size: 116, minSize: 64, maxLines: low ? 3 : 4, valign: 'top', align: 'left', words: input.highlight, bg: '#FFFFFF', ink: bc.labelInk, hi: bc.labelInk, board: true, cascade: low ? null : CASCADES[v === 2 ? 0 : 2], keep: keepOf(input) }),
          swipePill(input, pal, W, H),
          grit(0.1),
        ];
      },
    },
  ];
  LOOKS.push(...LOOKS_GENVAR);
  ARCHETYPES.push(...LOOKS_GENVAR);
  // Every archetype names its ES board category and the tones it draws. The
  // v1/v2 archetypes build their own team palette (dark field; variant 2 or the
  // swap-palette fix flips it light) and do not read input.tone.
  // v1/v2 archetypes: ES board category and the tones they can take (the same
  // maps gen-director uses as its fallback). They read input.tone only when it
  // is one of theirs; with no tone they build exactly as before.
  const FAMILY_OF = {
    'hero-number': 'stats', 'big-number': 'stats', 'prize-poster': 'stats', 'record-badge': 'stats', 'stat-tower': 'stats', 'trading-card': 'stats', 'sticker-collage': 'stats', 'swiss-grid': 'stats',
    'magazine-cover': 'cover', 'duotone-hero': 'cover', 'pill-stack': 'cover', 'lower-third': 'cover', 'type-knockout': 'cover', 'neon-night': 'cover', typographic: 'cover', 'front-page': 'lifestyle',
    'quote-portrait': 'quote', 'quote-marks': 'quote',
    'collage-strip': 'grid', 'photo-mosaic': 'grid', 'film-strip': 'grid',
    'by-the-numbers': 'listicle',
    'stat-bars': 'bar-graph', 'record-gauge': 'bar-graph', 'unit-grid': 'bar-graph',
    scoreboard: 'extra', 'versus-split': 'extra', 'split-versus': 'extra', 'ticket-stub': 'extra',
  };
  const LIGHT_OK = new Set(['by-the-numbers', 'typographic', 'big-number', 'swiss-grid', 'quote-marks', 'quote-portrait', 'stat-tower', 'stat-bars', 'unit-grid', 'record-gauge', 'scoreboard', 'record-badge', 'prize-poster']);
  const PHOTO_FIELD = new Set(['magazine-cover', 'duotone-hero', 'lower-third', 'type-knockout', 'neon-night', 'film-strip', 'photo-mosaic', 'pill-stack']);
  const oldTones = id => (id === 'front-page' ? ['paper', 'editorial', 'light'] : PHOTO_FIELD.has(id) ? ['dark', 'duotone', 'vivid'] : LIGHT_OK.has(id) ? ['light', 'paper', 'editorial', 'vivid', 'dark', 'esblue'] : ['dark', 'vivid', 'esblue', 'duotone']);
  // Looks read the shared input shape: their fits normalise first, so a direct
  // a.fits(input) call with { url } photos works the same as COMPOSE.fits().
  LOOKS.forEach(a => { const raw = a.fits; a.fits = input => raw(normalizeInput(input)); });
  ARCHETYPES.forEach(a => {
    if (!a.family) a.family = FAMILY_OF[a.id] || 'extra';
    if (!a.tones) a.tones = oldTones(a.id);
  });
  const FAMILIES = ['stats', 'cover', 'quote', 'grid', 'listicle', 'bar-graph', 'lifestyle', 'extra'];
  const BY_ID = Object.fromEntries(ARCHETYPES.map(a => [a.id, a]));
  // What each archetype needs from the brief (for the art director's catalogue)
  // and the story kinds it serves (for the no-AI plan's priority lists).
  const NEEDS = Object.fromEntries(ARCHETYPES.map(a => [a.id, a.needs]));

  // A photo / art layer drawn faded inside a box (not a full-bleed field): the
  // "washed-out trophy box over the headline" class. Full-bleed fields (a
  // blurred own-photo behind a cut-out, a knockout texture) are kept.
  function fadedImage(layer, W, H) {
    if (layer.type !== 'photo') return false;
    const opacity = layer.fx?.opacity ?? 1;
    const fullBleed = (layer.w || 0) >= W * 0.95 && (layer.h || 0) >= H * 0.6;
    if (layer.role === 'art') return opacity < 0.5;
    return !fullBleed && opacity < 0.5;
  }
  const fits = (id, input = {}) => Boolean(BY_ID[id] && BY_ID[id].fits(normalizeInput(input)) && photoFits(id, input));
  const fitting = (input = {}) => { const i = normalizeInput(input); return ARCHETYPES.filter(a => a.fits(i)).map(a => a.id); };

  // A scene from an archetype and its inputs (variant 0-2).
  // gen5 (owner: "a stray short ES-blue rule sits top-left with nothing
  // attached"): a short accent rule stays only next to words it underlines.
  function dropOrphanRules(layers) {
    const words = layers.filter(l => (l.type === 'text' || l.type === 'pill' || l.type === 'number') && clean(l.text || l.value || ''));
    return layers.filter(l => {
      if (!(l.type === 'shape' && l.shape === 'rect' && (l.h || 0) <= 14 && (l.w || 0) <= 300 && (l.w || 0) > (l.h || 0))) return true;
      return words.some(t => {
        const tx = t.x || 0; const ty = t.y || 0; const tw = t.w || t.maxW || 0; const th = t.h || 0;
        const near = l.y >= ty - 60 && l.y <= ty + th + 60;
        const across = l.x < tx + tw + 20 && l.x + l.w > tx - 20;
        return near && across;
      });
    });
  }
  function build(id, input = {}, variant = 0) {
    const archetype = BY_ID[id];
    if (!archetype) throw new Error(`Unknown composition "${id}".`);
    let norm = normalizeInput(input);
    const { W, H, p: base } = frame(norm);
    // Looks always draw in a tone; v1/v2 archetypes only when the director asks for one they support.
    const tone = archetype.looks ? toneFor(archetype, norm, variant) : norm.tone && archetype.tones.includes(norm.tone) ? norm.tone : '';
    const p = tone ? tonePalette(base, tone) : base;
    const make = from => dropOrphanRules(archetype.build({ ...from, palette: p }, variant).filter(Boolean))
      .filter(layer => !layer.hidden)
      // gen4: no empty tag boxes, and no washed-out picture boxes (an image
      // that is not a full-bleed field is either shown properly or not at all).
      .filter(layer => !((layer.type === 'text' || layer.type === 'pill') && !clean(layer.text)))
      .filter(layer => !fadedImage(layer, W, H))
      // Every pill follows the editor's rules (Acumin Black, straight, one colour).
      .map(pillStyle);
    // gen-photo: each photo's safe rect; an unframed hero in a partial slot
    // gives way to a framed photo of the input when there is one.
    let safety = photoSafety(id, make(norm), norm, W, H);
    const framedAlt = safety.hero ? (norm.photos || []).find(ph => isFramed(ph.focus) && (!norm.photo?.person || ph.person === norm.photo.person)) : null;
    if (framedAlt) {
      norm = { ...norm, photo: framedAlt, photos: [...(norm.photos || []).filter(ph => ph !== framedAlt), norm.photo] };
      safety = photoSafety(id, make(norm), norm, W, H);
    }
    const layers = safety.layers;
    // Looks derive every colour in code from the tone palette (team colours,
    // their readable shades, ES colours, neutrals): register them as allowed.
    if (archetype.looks) p.allowed = [...new Set([...p.allowed, ...layers.flatMap(sceneColors)])];
    return {
      v: 1,
      kind: 'composed',
      archetype: id,
      archetypeName: archetype.name,
      focal: archetype.focal,
      family: archetype.family,
      tone: tone || (p.mode === 'light' ? 'light' : 'dark'),
      variant,
      size: { w: W, h: H },
      palette: p,
      facts: Array.isArray(input.facts) ? input.facts.map(f => ({ id: f.id, text: clean(f.text), source: f.source || 'brief' })) : [],
      swipe: Boolean(input.swipe),
      layers,
    };
  }

  // 2-3 candidates for one direction: the archetype's variants (no AI).
  // offset (0-2, the run's seed): which variant leads, so two runs of the same
  // brief do not open on the same variant; 0 = the old order [0, 1, 2].
  function candidates(id, input = {}, count = 3, offset = 0) {
    const k = ((Math.floor(Number(offset) || 0) % 3) + 3) % 3;
    return [0, 1, 2].map(i => (i + k) % 3).slice(0, Math.max(1, Math.min(3, count))).map(variant => build(id, input, variant));
  }

  // ─── The ES guideline gate for composed designs ─────────────────────────
  // Hard errors drop the design; fixes are applied and listed.
  //   fonts:     Acumin Pro Condensed Black only (every role); any other font is an error
  //   colours:   every colour from the scene palette (team / league / ES), its shades
  //   logo:      no free ES logo layer (the renderer places the one ES mark)
  //   type:      no stroked / outlined text; no rotated text over 8 degrees
  //   safe area: text, numbers, pills and charts inside 50px; clear of the logo zone
  //   numbers:   every digit on the design comes from a fact (brief / research)
  //   size:      known canvas sizes; at most 28 layers
  const COLOR_KEYS = ['color', 'bg', 'unitColor', 'labelColor', 'textureColor', 'track'];
  function sceneColors(layer) {
    return [...COLOR_KEYS.map(k => layer[k]), layer.border?.color, layer.box?.color, ...(layer.box?.colors || []), layer.highlight?.color, layer.rim?.color, layer.breakout?.border?.color]
      .filter(c => typeof c === 'string').map(normHex).filter(Boolean);
  }
  function logoZone(scene) {
    const W = scene.size?.w || 1080;
    return scene.swipe ? { x: 0, y: 0, w: SAFE + LOGO.w + SAFE, h: SAFE + LOGO.h + SAFE } : { x: W - SAFE - LOGO.w - SAFE, y: 0, w: SAFE + LOGO.w + SAFE, h: SAFE + LOGO.h + SAFE };
  }
  const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const TEXTISH = new Set(['text', 'number', 'pill', 'chart']);

  function textOf(layer) {
    if (layer.type === 'number') return `${layer.prefix || ''}${layer.value || ''}${layer.suffix || ''} ${layer.label || ''}`;
    return String(layer.text || '');
  }

  // ─── Rules and text (render1, 2026-11-30) ───────────────────────────────
  // A rule is a thin divider: a rect / line at most 14px thick and 60px+ long.
  // No rule may cross a text box. A rule near a box's edge (the outer 35%) is
  // cleared by trimming the box to that side of it (12px gap; the text refits);
  // one through the middle, or one that would leave too little room, is
  // reported (checkScene: rule text-over-rule, the candidate is swapped out).
  const RULE_GAP = 12;
  const isRule = l => Boolean(l) && l.type === 'shape' && (l.shape === 'rect' || l.shape === 'line') && Math.min(Number(l.w) || 0, Number(l.h) || 0) <= 14 && Math.max(Number(l.w) || 0, Number(l.h) || 0) >= 60;
  function clearOfRules(scene) {
    const fixed = [];
    const crossing = [];
    const layers = scene?.layers || [];
    const rules = layers.filter(isRule);
    if (!rules.length) return { fixed, crossing };
    layers.forEach((t, index) => {
      if (t.type !== 'text' || !clean(t.text) || !(t.w > 0) || !(t.h > 0)) return;
      const tag = `text${t.role ? `:${t.role}` : ''} #${index + 1}`;
      rules.forEach(r => {
        // Boxed words (ES pills) drawn after the rule cover it with their own box.
        if (t.box && layers.indexOf(r) < index) return;
        const box = { x: t.x, y: t.y, w: t.w, h: t.h };
        const ix = Math.min(r.x + r.w, box.x + box.w) - Math.max(r.x, box.x);
        const iy = Math.min(r.y + r.h, box.y + box.h) - Math.max(r.y, box.y);
        if (ix <= 2 || iy <= 0) return;
        const flat = r.w >= r.h; // a horizontal rule trims the box's height, a vertical one its width
        const [pos, len, rp, rl] = flat ? ['y', 'h', r.y, r.h] : ['x', 'w', r.x, r.w];
        const at = (rp + rl / 2 - box[pos]) / box[len];
        const least = flat ? Math.max(40, (t.minSize || 24) * 1.1) : Math.max(120, (t.minSize || 24) * 3);
        let start = box[pos];
        let size = box[len];
        if (at <= 0.35) { const top = rp + rl + RULE_GAP; size -= top - start; start = top; }
        else if (at >= 0.65) size = rp - RULE_GAP - start;
        else size = -1;
        if (size < least) { crossing.push({ tag, rule: r, layer: t }); return; }
        t[pos] = Math.round(start);
        t[len] = Math.round(size);
        fixed.push({ rule: 'text-over-rule', what: `${tag}: kept clear of a divider rule` });
      });
    });
    return { fixed, crossing };
  }

  function checkScene(scene, { facts = null, report = null } = {}) {
    const errors = [];
    const fixes = [];
    // gen-type (LANE 1): with a render report (the browser), text that did not
    // fit its box is a hard error, like a stray number. (A missing artwork font
    // never gets this far: render() throws.)
    if (report) {
      (report.items || []).filter(i => i.overflow).forEach(i => errors.push({ rule: 'text-fit', msg: `${i.role || i.type}: does not fit its box (no line is dropped; the design is held back)` }));
    }
    if (!scene || typeof scene !== 'object' || !Array.isArray(scene.layers)) return { ok: false, errors: [{ rule: 'es-template', msg: 'not a scene' }], fixes };
    const size = scene.size || {};
    if (!Object.values(SIZES).some(s => s.w === size.w && s.h === size.h)) errors.push({ rule: 'canvas-size', msg: `canvas ${size.w}x${size.h} is not an ES size` });
    if (scene.layers.length > MAX_LAYERS) errors.push({ rule: 'composition', msg: `too many layers (${scene.layers.length})` });
    const allowed = new Set((scene.palette?.allowed || []).map(normHex));
    const known = facts || scene.facts || [];
    const factDigits = new Set(known.flatMap(f => digitsIn(f.text)));
    const zone = logoZone(scene);
    const W = size.w || 1080;
    const H = size.h || 1350;
    scene.layers = scene.layers.filter(layer => {
      if (!LAYER_TYPES.includes(layer?.type)) {
        fixes.push({ rule: 'composition', what: `removed an unknown layer (${String(layer?.type || '?').slice(0, 20)})` });
        return false;
      }
      if (layer.type === 'logo' && (layer.kind === 'es' || /essentiallysports|brand-logo|es-rounded/i.test(String(layer.src || '')))) {
        fixes.push({ rule: 'logo-placement', what: 'removed a free ES logo layer; the ES mark is placed by the template rules' });
        return false;
      }
      return true;
    });
    scene.layers.forEach((layer, index) => {
      const tag = `${layer.type}${layer.role ? `:${layer.role}` : ''} #${index + 1}`;
      // gen-type (LANE 1): every word is Acumin Pro Condensed Black. Any other
      // font (an unknown role, a family override) is a hard error: the design
      // is dropped, never quietly reset. A weight is ignored (the face is 900).
      if (layer.font && !FONTS[layer.font]) errors.push({ rule: 'font-family', msg: `${tag}: "${String(layer.font).slice(0, 30)}" is not ${ARTWORK_FONT.name}` });
      if ('fontFamily' in layer && String(layer.fontFamily || '').replace(/["']/g, '').trim() !== ARTWORK_FONT.family) errors.push({ rule: 'font-family', msg: `${tag}: font family "${String(layer.fontFamily || '').slice(0, 30)}" is not ${ARTWORK_FONT.name}` });
      if (layer.weight != null && Number(layer.weight) !== ARTWORK_FONT.weight) {
        delete layer.weight;
        fixes.push({ rule: 'font-weight', what: `${tag}: set in ${ARTWORK_FONT.name} (900)` });
      }
      ['fontFamily', 'stroke', 'outline', 'textStroke'].forEach(key => {
        if (key in layer) {
          delete layer[key];
          fixes.push({ rule: key === 'fontFamily' ? 'font-family' : 'no-outlined-type', what: `${tag}: removed ${key}` });
        }
      });
      if (layer.fx?.rotate && (TEXTISH.has(layer.type) || layer.type === 'logo') && Math.abs(layer.fx.rotate) > 8) {
        fixes.push({ rule: 'type-hierarchy', what: `${tag}: rotation limited to 8 degrees` });
        layer.fx.rotate = Math.sign(layer.fx.rotate) * 8;
      }
      if (layer.fx?.blend && !BLENDS.includes(layer.fx.blend)) delete layer.fx.blend;
      checkEffects(layer, tag, fixes);
      // Colours: from the palette (or its shades). Off-palette colours snap to the nearest allowed one.
      if (allowed.size) {
        COLOR_KEYS.forEach(key => {
          const value = layer[key];
          if (typeof value !== 'string' || !value || /^rgba\(/.test(value)) return;
          const hex = normHex(value);
          if (!hex) return;
          if (!allowed.has(hex)) {
            const nearest = [...allowed].sort((a, b) => colorDist(a, hex) - colorDist(b, hex))[0];
            fixes.push({ rule: 'team-palette', what: `${tag}: ${hex} is off-palette; used ${nearest}` });
            layer[key] = nearest;
          }
        });
      }
      if (TEXTISH.has(layer.type)) {
        // Safe area: keep inside 50px.
        const box = { x: layer.x || 0, y: layer.y || 0, w: layer.w || layer.maxW || 0, h: layer.h || 0 };
        if (layer.type !== 'pill' && (box.x < SAFE - 1 || box.y < SAFE - 1 || box.x + box.w > W - SAFE + 1 || box.y + box.h > H - SAFE + 1)) {
          const nx = Math.max(SAFE, Math.min(box.x, W - SAFE - box.w));
          const ny = Math.max(SAFE, Math.min(box.y, H - SAFE - box.h));
          layer.x = nx;
          layer.y = ny;
          if (box.w > W - SAFE * 2) layer.w = W - SAFE * 2;
          if (box.h > H - SAFE * 2) layer.h = H - SAFE * 2;
          fixes.push({ rule: 'safe-area', what: `${tag}: moved inside the 50px safe area` });
        }
        // The logo zone is the ES mark's (with its 50px clear space).
        const after = { x: layer.x, y: layer.y, w: layer.w || layer.maxW || 0, h: layer.h || 0 };
        if (overlaps(after, zone)) {
          if (!scene.swipe && after.x + after.w > zone.x) layer.w = Math.max(80, zone.x - after.x);
          else if (scene.swipe) {
            layer.y = Math.max(layer.y, zone.y + zone.h);
          }
          fixes.push({ rule: 'logo-clear-space', what: `${tag}: kept clear of the ES logo` });
        }
        // Numbers come only from facts.
        if (known.length || facts) {
          // A rank square's position (1-30) is an ordinal, not a claim.
          const digits = layer.ordinal && /^\d{1,2}$/.test(clean(layer.text)) && Number(layer.text) >= 1 && Number(layer.text) <= 30 ? [] : digitsIn(textOf(layer));
          const stray = digits.filter(d => !factDigits.has(d));
          if (stray.length) errors.push({ rule: 'real-facts', msg: `${tag}: "${stray.join(', ')}" is not a number from the brief or ES research` });
        }
        if (layer.type === 'chart' && layer.chart === 'units' && known.length && !factDigits.has(String(layer.count))) errors.push({ rule: 'real-facts', msg: `${tag}: unit chart of ${layer.count} has no fact behind it` });
      }
    });
    checkBusyText(scene, fixes);
    pillGate(scene, errors, fixes);
    // Text vs rules: trim a box off a rule at its edge; a rule through the words fails.
    const ruled = clearOfRules(scene);
    fixes.push(...ruled.fixed);
    ruled.crossing.forEach(c => errors.push({ rule: 'text-over-rule', msg: `${c.tag}: a divider rule runs through the text` }));
    // gen-photo: a photo with no framing data only in a full-bleed portrait slot (photoSafety marks the rest).
    scene.layers.forEach((layer, index) => { if (layer.type === 'photo' && layer.unframed) errors.push({ rule: 'image-framing', msg: `photo #${index + 1}: no framing data for a partial slot (its face could be cut)` }); });
    return { ok: !errors.length, errors, fixes, scene };
  }

  // gen-variety gate (owner review 2026-12-01): every pill (a pill layer or a
  // boxed text line) reads, >= 4.5:1 text on its box, and stands off what is
  // drawn under it (the last solid field, rect or mist below the pill, >= 1.5:1;
  // a bare photo is not measured here, the renderer's contrast guard is).
  // The new looks also keep their top pills clear of the ES mark and its 50px
  // clear space (the box's own right padding counted).
  const GENVAR_LOOKS = new Set(['magazine-split', 'photo-collage', 'photo-diptych', 'reaction-card', 'versus-duo']);
  function pillGate(scene, errors, fixes = []) {
    const layers = scene.layers || [];
    const pal = scene.palette || {};
    const W = scene.size?.w || 1080;
    const zone = logoZone(scene);
    const pills = layers.map((l, i) => ({ l, i })).filter(({ l }) => (l.type === 'pill' && l.bg) || (l.type === 'text' && l.box?.color));
    pills.forEach(({ l, i }) => {
      const tag = `${l.type}${l.role ? `:${l.role}` : ''} #${i + 1}`;
      let box = normHex(l.type === 'pill' ? l.bg : l.box.color);
      let ink = normHex(l.color);
      const area = { x: l.x || 0, y: l.y || 0, w: l.w || l.maxW || 0, h: l.h || 0 };
      const under = layers.slice(0, i).filter(u => {
        if (u.type === 'background') return true;
        if (u.type === 'photo' || u.type === 'cutout') return overlaps(area, { x: u.x || 0, y: u.y || 0, w: u.w || 0, h: u.h || 0 });
        return u.type === 'shape' && ['rect', 'gradient'].includes(u.shape) && (u.w || 0) > 0 && overlaps(area, { x: u.x || 0, y: u.y || 0, w: u.w, h: u.h || 0 });
      });
      const top = under[under.length - 1];
      const behind = !top ? '' : top.type === 'background' ? normHex(top.fill?.colors?.[0]) : top.type === 'shape' ? normHex(top.color) : '';
      // Classic ES pairs are kept as designed (coordinator review: never lose
      // the white-on-ES-blue cover box or a team's own box / type pair, e.g.
      // Lakers purple / gold): ES blue / navy / white / black with each other,
      // the brand-kit pair, or a team-colour box with team-colour, white or
      // black type. They need 3:1 (large display type) and may sit on their
      // own team fade (the board's cover). Every other pill: 4.5:1 and >= 1.5:1
      // against what is under it, else recoloured.
      const team = new Set([...teamColors(pal), ...(Array.isArray(pal.colors) ? pal.colors : [])].map(normHex).filter(Boolean));
      const kit = cleanPair(pal.pair);
      const esSet = new Set([ES.blue, ES.navy, '#FFFFFF', '#000000'].map(normHex));
      const classic = box && ink && ((esSet.has(box) && esSet.has(ink)) || (kit && normHex(kit.background) === box && [normHex(kit.foreground), normHex(pal.pillInk)].includes(ink))
        || (team.has(box) && (team.has(ink) || ink === '#FFFFFF' || ink === '#000000')));
      const readsAt = classic ? 3 : 4.5;
      if (box && ink && (contrast(box, ink) < readsAt || (!classic && behind && contrast(box, behind) < 1.5))) {
        const next = pillOn(pal, behind, behind && contrast(box, behind) < 1.5 ? [] : [box]);
        const was = `${ink} on ${box}`;
        if (l.type === 'pill') l.bg = next.bg; else l.box = { ...l.box, color: next.bg };
        l.color = next.ink;
        box = next.bg; ink = next.ink;
        fixes.push({ rule: 'pill-contrast', what: `${tag}: pill ${was} -> ${ink} on ${box} (reads 4.5:1, stands off ${behind || 'the field'})` });
      }
      const kept = classic && contrast(box, ink) >= readsAt;
      if (box && ink && !kept && contrast(box, ink) < 4.5) errors.push({ rule: 'pill-contrast', msg: `${tag}: pill text ${ink} on ${box} reads ${contrast(box, ink).toFixed(2)}:1 (needs 4.5:1)` });
      if (box && behind && !kept && contrast(box, behind) < 1.5) errors.push({ rule: 'pill-contrast', msg: `${tag}: the pill ${box} does not stand off ${behind} behind it (${contrast(box, behind).toFixed(2)}:1)` });
      if (GENVAR_LOOKS.has(scene.archetype) && area.y < zone.y + zone.h) {
        const pad = (l.size || 0) * (PILL.padRightRatio || 0);
        const left = scene.swipe ? zone.x + zone.w : 0;
        const right = scene.swipe ? W : zone.x;
        if (!scene.swipe && area.x + area.w + pad > right + 0.5) errors.push({ rule: 'logo-clear-space', msg: `${tag}: runs into the ES mark's 50px clear space` });
        if (scene.swipe && area.x - pad < left - 0.5) errors.push({ rule: 'logo-clear-space', msg: `${tag}: runs into the ES mark's 50px clear space` });
      }
    });
  }
  // Effects stay inside the ES finish: the subject sharp, type never blurred or
  // over-glowed, textures quiet, tilts subtle, mist at exactly 90%.
  function checkEffects(layer, tag, fixes) {
    const L = FX_LIMITS;
    const fx = layer.fx || {};
    const note = what => fixes.push({ rule: 'composed-effects', what: `${tag}: ${what}` });
    if (fx.rotate && (layer.type === 'photo' || layer.type === 'cutout') && Math.abs(fx.rotate) > L.imageRotate) { fx.rotate = Math.sign(fx.rotate) * L.imageRotate; note(`image tilt limited to ${L.imageRotate} degrees`); }
    if (fx.tilt) ['skewX', 'skewY'].forEach(k => { if (Math.abs(fx.tilt[k] || 0) > L.skew) { fx.tilt[k] = Math.sign(fx.tilt[k]) * L.skew; note('3D tilt limited'); } });
    if (layer.blur != null) {
      if (layer.type !== 'photo') { delete layer.blur; note(layer.type === 'cutout' ? 'the subject stays sharp (blur removed)' : 'removed blur'); } else if (layer.blur > L.photoBlur) { layer.blur = L.photoBlur; note('depth blur limited'); }
    }
    if (layer.rim && layer.type !== 'cutout') { delete layer.rim; note('rim light is for cut-outs only'); }
    if (layer.sticker && layer.type !== 'cutout') { delete layer.sticker; note('sticker edge is for cut-outs only'); }
    if (layer.knockout && layer.type !== 'text') { delete layer.knockout; note('photo-in-type is for text only'); }
    if (fx.glow) {
      if ((fx.glow.alpha ?? 0.5) > L.glowAlpha) { fx.glow.alpha = L.glowAlpha; note('glow strength limited'); }
      if ((fx.glow.blur || 0) > L.glowBlur) { fx.glow.blur = L.glowBlur; note('glow size limited'); }
    }
    // gen5: the board's print grit (a texture, not noise) may run a little heavier.
    const grainCap = layer.kind === 'grit' ? L.grit : L.grain;
    if (layer.type === 'shape' && layer.shape === 'grain' && (layer.opacity ?? 0) > grainCap) { layer.opacity = grainCap; note('grain limited'); }
    if (layer.type === 'shape' && layer.shape === 'leak' && (layer.opacity ?? 1) > L.leak) { layer.opacity = L.leak; note('light leak limited'); }
    if (layer.type === 'background' && layer.texture) {
      const cap = layer.texture === 'grain' ? L.grain : L.texture;
      if ((layer.textureOpacity ?? 0.1) > cap) { layer.textureOpacity = cap; note('texture limited'); }
    }
    if (layer.type === 'shape' && layer.mist && Array.isArray(layer.stops)) {
      const peak = Math.max(...layer.stops.map(st => st[1]));
      if (peak && Math.abs(peak - L.mist) > 0.001) {
        layer.stops = layer.stops.map(([at, a]) => [at, Number(((a / peak) * L.mist).toFixed(3))]);
        fixes.push({ rule: 'mist-opacity', what: `${tag}: mist set to 90%` });
      }
    }
    if (TEXTISH.has(layer.type) && layer.type === 'text' && (layer.minSize || 0) && layer.minSize < L.minType) {
      layer.minSize = L.minType;
      fixes.push({ rule: 'text-fit', what: `${tag}: smallest type raised to ${L.minType}px` });
    }
  }

  // Text over a busy photo with nothing between (no mist, band or box) gets a
  // soft shadow; the renderer's contrast guard then adds a scrim if it still
  // measures under 3:1 (4.5:1 for small type).
  const coverage = (a, b) => {
    const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
    const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    return a.w * a.h ? (w * h) / (a.w * a.h) : 0;
  };
  function layerBox(l, W, H) {
    if (l.points?.length) {
      const xs = l.points.map(p => p[0]);
      const ys = l.points.map(p => p[1]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    if (l.shape === 'vignette' || l.shape === 'grain' || l.shape === 'texture') return { x: 0, y: 0, w: W, h: H };
    return { x: l.x || 0, y: l.y || 0, w: l.w || l.maxW || 0, h: l.h || 0 };
  }
  function checkBusyText(scene, fixes) {
    const W = scene.size?.w || 1080;
    const H = scene.size?.h || 1350;
    scene.layers.forEach((t, i) => {
      if (t.type !== 'text' || t.box || t.knockout || t.guard === false || (t.fx?.opacity ?? 1) < 0.6 || t.fx?.shadow || t.fx?.glow) return;
      if (!['headline', 'quote', 'kicker', 'body', 'name', 'label'].includes(t.role)) return;
      const tb = layerBox(t, W, H);
      const below = scene.layers.slice(0, i);
      const photoAt = below.map((l, k) => ({ l, k })).filter(({ l }) => (l.type === 'photo' || l.type === 'cutout') && !l.halftone && (l.blur || 0) < 8 && (l.fx?.opacity ?? 1) >= 0.5 && coverage(tb, layerBox(l, W, H)) > 0.25).map(x => x.k);
      if (!photoAt.length) return;
      const last = Math.max(...photoAt);
      const shielded = below.slice(last + 1).some(l => l.type === 'shape' && coverage(tb, layerBox(l, W, H)) > 0.6 && (
        (l.shape === 'gradient' && Math.max(...(l.stops || [[0, 0]]).map(st => st[1])) >= 0.6)
        || (['rect', 'poly', 'circle'].includes(l.shape) && (l.opacity ?? l.fx?.opacity ?? 1) >= 0.8)));
      if (shielded) return;
      t.fx = { ...(t.fx || {}), shadow: { color: lum(normHex(t.color) || '#FFFFFF') > 0.3 ? '#000000' : '#FFFFFF', blur: 26, x: 0, y: 6, alpha: 0.55 } };
      fixes.push({ rule: 'composed-contrast', what: `${t.type}:${t.role} #${i + 1}: text over a busy photo; added a soft shadow (the renderer adds a scrim if it still reads under 3:1)` });
    });
  }
  function colorDist(a, b) {
    const x = rgb(a);
    const y = rgb(b);
    return (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2;
  }

  // ─── The art director's one fix (code, whitelisted) ─────────────────────
  function applyFix(scene, op) {
    const next = JSON.parse(JSON.stringify(scene));
    const find = pred => next.layers.filter(pred);
    const W = next.size.w;
    switch (op) {
      case 'bigger-number':
        find(l => l.type === 'number').slice(0, 1).forEach(l => {
          const grow = 1.14;
          const nw = Math.min(W - SAFE * 2, l.w * grow);
          l.x = Math.max(SAFE, l.x - (nw - l.w) / 2);
          l.w = nw;
          l.h *= grow;
          l.size = Math.round((l.size || 300) * grow);
        });
        break;
      case 'bigger-headline':
        find(l => l.role === 'headline').forEach(l => { l.size = Math.round((l.size || 120) * 1.15); l.minSize = Math.round((l.minSize || 56) * 1.1); });
        break;
      case 'shorter-headline':
        find(l => l.role === 'headline').forEach(l => { l.maxLines = Math.max(1, (l.maxLines || 3) - 1); l.size = Math.round((l.size || 120) * 1.1); });
        next.layers = next.layers.filter(l => l.role !== 'body');
        break;
      case 'darker-mist':
        find(l => l.shape === 'gradient').forEach(l => { l.stops = (l.stops || [[0, 0], [1, 0.9]]).map(([at, a]) => [at, Math.min(1, a + 0.12)]); l.y = Math.max(0, l.y - 80); l.h += 80; });
        break;
      case 'more-contrast':
        find(l => l.role === 'headline' || l.role === 'quote').forEach(l => { l.fx = { ...(l.fx || {}), shadow: { color: '#000000', blur: 22, x: 0, y: 6, alpha: 0.6 } }; });
        find(l => l.type === 'photo' && l.mask === 'rect').forEach(l => { l.fx = { ...(l.fx || {}), opacity: Math.min(l.fx?.opacity ?? 1, 0.7) }; });
        break;
      case 'less-clutter':
        next.layers = next.layers.filter(l => !(l.type === 'pill' && l.role === 'label') && !(l.type === 'text' && l.role === 'body') && !(l.type === 'shape' && l.shape === 'grain'));
        break;
      case 'swap-palette': {
        const flipped = flipPalette(next.palette);
        const map = new Map([[normHex(next.palette.bg), flipped.bg], [normHex(next.palette.ink), flipped.ink], [normHex(next.palette.paper), flipped.paper]]);
        next.layers.forEach(l => COLOR_KEYS.forEach(key => { if (map.has(normHex(l[key]))) l[key] = map.get(normHex(l[key])); }));
        next.layers.forEach(l => { if (l.fill?.colors) l.fill.colors = l.fill.colors.map(c => map.get(normHex(c)) || c); });
        next.palette = flipped;
        break;
      }
      case 'move-headline-up':
        // Up to 90px, never past a divider rule above it (the rule stays above the words).
        find(l => l.role === 'headline').forEach(l => {
          const gap = next.layers.filter(r => isRule(r) && r.w >= r.h && r.y + r.h <= l.y + 1 && r.x < l.x + l.w && l.x < r.x + r.w)
            .reduce((lim, r) => Math.max(lim, r.y + r.h + Math.max(RULE_GAP, Math.min(l.y - r.y - r.h, 40))), SAFE);
          l.y = Math.max(gap, l.y - 90);
        });
        break;
      case 'brighten-photo':
        // Auto levels, full opacity, half the vignette; the mist starts lower (still 90%).
        find(l => l.type === 'photo' || l.type === 'cutout').filter(l => l.role !== 'art').forEach(l => {
          l.levels = true;
          if (l.vignette) l.vignette = Number((l.vignette / 2).toFixed(2));
          if (l.fx?.opacity != null && l.fx.opacity < 1) l.fx = { ...l.fx, opacity: Math.min(1, l.fx.opacity + 0.25) };
        });
        find(l => l.mist).forEach(l => { const dy = Math.round(l.h * 0.12); l.y += dy; l.h -= dy; });
        break;
      case 'darken-photo':
        find(l => l.type === 'photo' && l.role !== 'art').forEach(l => { l.vignette = Math.min(0.75, (l.vignette || 0) + 0.35); });
        find(l => l.mist).forEach(l => { const dy = Math.min(l.y, 120); l.y -= dy; l.h += dy; });
        break;
      case 'more-depth': {
        // Depth of field behind a cut-out, a rim light on it, a vignette over the field.
        const hasCut = next.layers.some(l => l.type === 'cutout');
        find(l => l.type === 'photo' && l.role !== 'art' && hasCut).forEach(l => { l.blur = Math.max(l.blur || 0, 6); });
        find(l => l.type === 'cutout').forEach(l => { l.rim = l.rim || { color: next.palette?.rim || '#FFFFFF', width: 5, angle: -55, alpha: 0.85 }; });
        const at = next.layers.findIndex(l => TEXTISH.has(l.type));
        next.layers.splice(at < 0 ? next.layers.length : at, 0, { type: 'shape', shape: 'vignette', x: 0, y: 0, w: 0, h: 0, color: next.palette?.deep || '#000000', opacity: 0.55 });
        break;
      }
      case 'add-scrim': {
        // Text protection: a soft palette gradient under the headline (or quote).
        const at = next.layers.findIndex(l => l.role === 'headline' || l.role === 'quote');
        if (at < 0) return next;
        const t = next.layers[at];
        const pad = 70;
        next.layers.splice(at, 0, { type: 'shape', shape: 'gradient', x: 0, y: Math.max(0, t.y - pad), w: W, h: t.h + pad * 2, color: next.palette?.deep || '#000000', stops: [[0, 0], [0.3, 0.6], [0.7, 0.7], [1, 0]] });
        break;
      }
      default:
        return next;
    }
    clearOfRules(next); // a fix never lays words over a divider rule
    next.fixApplied = op;
    return next;
  }

  function emptyHalf(report = {}, scene = {}) {
    const W = scene.size?.w || 1080;
    const H = scene.size?.h || 1350;
    const boxes = (report.items || []).map(i => i.box).filter(Boolean)
      .concat((scene.layers || []).filter(l => ['photo', 'cutout', 'logo', 'chart'].includes(l.type) || (l.type === 'shape' && !['grain', 'texture'].includes(l.shape) && !l.mist && !((l.w || 0) >= W * 0.95 && (l.h || 0) >= H * 0.95)))
        .filter(l => (l.fx?.opacity ?? l.opacity ?? 1) >= 0.3 && (l.w || 0) > 0 && (l.h || 0) > 0)
        .map(l => ({ x: l.x || 0, y: l.y || 0, w: l.w, h: l.h })));
    const cover = (x0, y0, x1, y1) => {
      let hit = 0; let total = 0;
      for (let i = 0; i < 12; i += 1) for (let j = 0; j < 12; j += 1) {
        const x = x0 + (i + 0.5) * (x1 - x0) / 12; const y = y0 + (j + 0.5) * (y1 - y0) / 12;
        total += 1;
        if (boxes.some(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) hit += 1;
      }
      return hit / total;
    };
    if (cover(0, H * 0.55, W, H) < 0.12) return 'lower';
    if (cover(0, 0, W, H * 0.45) < 0.08) return 'upper';
    return '';
  }

  // ─── Free heuristic score (pre-filter and the no-AI judge) ──────────────
  // report: from render() (measured text sizes, overflow, contrast samples).
  function scoreReport(report = {}, scene = {}) {
    const issues = [];
    let score = 4.4;
    const items = report.items || [];
    // gen-type (LANE 1): hard errors. Text that does not fit its box (any role)
    // blocks the design: score 1, blocked, never shown or exported.
    const errors = [];
    items.filter(i => i.overflow).forEach(i => errors.push({ rule: 'text-fit', what: `${i.role || i.type} does not fit its box`, fix: i.role === 'headline' || i.role === 'quote' ? 'shorter-headline' : 'less-clutter' }));
    const W = scene.size?.w || 1080;
    const phone = 390 / W; // what a 1080 design is at phone width
    const headline = items.find(i => i.role === 'headline' || i.role === 'quote');
    if (headline) {
      if (headline.overflow) { score -= 1.2; issues.push({ fix: 'shorter-headline', what: 'the headline does not fit its box' }); }
      if (headline.size * phone < 22) { score -= 0.6; issues.push({ fix: 'shorter-headline', what: `the headline is ${Math.round(headline.size * phone)}px on a phone` }); }
      if (headline.contrast && headline.contrast < 3) { score -= 0.8; issues.push({ fix: 'more-contrast', what: `headline contrast ${headline.contrast.toFixed(1)}:1` }); }
    }
    const number = items.find(i => i.type === 'number');
    if (number && number.size * phone < 40 && scene.focal === 'number') { score -= 0.5; issues.push({ fix: 'bigger-number', what: 'the hero number is small at phone size' }); }
    items.filter(i => i.contrast && i.contrast < 2.2 && i.role !== 'headline').forEach(i => { score -= 0.25; issues.push({ fix: 'more-contrast', what: `${i.role || i.type} contrast ${i.contrast.toFixed(1)}:1` }); });
    items.filter(i => i.overflow && i.role !== 'headline').forEach(i => { score -= 0.3; issues.push({ fix: 'less-clutter', what: `${i.role || i.type} is cut off` }); });
    const textLayers = (scene.layers || []).filter(l => TEXTISH.has(l.type)).length;
    if (textLayers > 9) { score -= 0.4; issues.push({ fix: 'less-clutter', what: `${textLayers} text elements` }); }
    if ((report.missing || []).length) { score -= 0.8; issues.push({ fix: '', what: `missing image (${report.missing.length})` }); }
    // gen4: an empty half (the Manfred poster's blank lower half). Measured text
    // boxes plus the image and shape layers; backgrounds and textures never count.
    const empty = emptyHalf(report, scene);
    if (empty) { score -= 0.9; issues.push({ fix: 'bigger-headline', what: `the ${empty} half is empty` }); }
    if (errors.length) return { score: 1, issues: [...errors.map(e => ({ fix: e.fix, what: e.what })), ...issues], fix: errors.find(e => e.fix)?.fix || issues.find(i => i.fix)?.fix || '', blocked: true, errors };
    return { score: Math.max(1, Math.min(5, Number(score.toFixed(2)))), issues, fix: issues.find(i => i.fix)?.fix || '', blocked: false, errors };
  }

  // ─── Renderer (browser) ─────────────────────────────────────────────────
  const imageCache = new Map();
  const loaded = new Map(); // src -> decoded image (sync access while drawing)
  const ES_MARK = (box = '#0A7DFA', type = 'white') => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg width="123" height="105" viewBox="0 0 123 105" xmlns="http://www.w3.org/2000/svg"><path d="M122.332 0H0V104.066H122.332V0Z" fill="${box}"/><path d="M54.1567 57.7938H31.2568V75.8168H57.1807L55.1537 89.8498H14.2188V14.2178H55.1977V28.4348H31.2568V43.6498H54.1567V57.7938Z" fill="${type}"/><path d="M78.0299 67.9531C78.4659 74.1651 80.2329 78.4391 85.4259 78.4391C90.4709 78.4391 92.0879 75.0431 92.0879 70.7441C92.0879 65.5101 89.4569 62.4321 80.5609 57.8731C67.4239 51.0901 62.4629 45.3651 62.4629 34.2501C62.4629 21.3121 70.3689 12.8281 85.3519 12.8281C102.977 12.8281 108.02 23.8411 108.164 35.4551H91.4339C91.1449 30.1881 90.1819 25.6621 85.2459 25.6621C81.3809 25.6621 79.6519 28.1691 79.6519 32.3891C79.6519 36.7211 81.3409 38.9551 89.5659 43.0661C103.584 50.1251 109.535 56.0941 109.535 68.8101C109.535 81.3121 102.228 91.2741 85.2519 91.2741C66.8589 91.2741 61.2479 80.7941 60.8789 67.9541H78.0289L78.0299 67.9531Z" fill="${type}"/></svg>`)}`;

  function loadImage(src) {
    if (!src) return Promise.resolve(null);
    if (imageCache.has(src)) return imageCache.get(src);
    const promise = new Promise(resolve => {
      if (String(src).startsWith('proc:')) { const art = procArt(String(src).slice(5)); loaded.set(src, art); return resolve(art); }
      const img = new Image();
      if (/^https?:/i.test(src) && !src.startsWith(location.origin)) img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => { loaded.set(src, img); resolve(img); };
      img.onerror = () => resolve(null);
      img.src = src;
    });
    imageCache.set(src, promise);
    return promise;
  }

  const makeCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  };

  // ES vector art (no AI): drawn shapes for concept art when no AI image exists.
  function procArt(kind) {
    const c = makeCanvas(800, 800);
    const g = c.getContext('2d');
    const gold = (y0, y1) => {
      const grad = g.createLinearGradient(0, y0, 0, y1);
      grad.addColorStop(0, '#FFF1B8');
      grad.addColorStop(0.35, '#F5C542');
      grad.addColorStop(0.7, '#C8901E');
      grad.addColorStop(1, '#8A5A0B');
      return grad;
    };
    const sheen = (x, y, w, h) => {
      const grad = g.createLinearGradient(x, 0, x + w, 0);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
      grad.addColorStop(0.55, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(x, y, w, h);
    };
    if (kind === 'trophy') {
      g.save();
      // Handles
      g.lineWidth = 34;
      g.strokeStyle = gold(120, 420);
      g.beginPath(); g.moveTo(230, 170); g.bezierCurveTo(90, 170, 90, 380, 270, 400); g.stroke();
      g.beginPath(); g.moveTo(570, 170); g.bezierCurveTo(710, 170, 710, 380, 530, 400); g.stroke();
      // Cup
      g.fillStyle = gold(110, 520);
      g.beginPath();
      g.moveTo(210, 110); g.lineTo(590, 110);
      g.bezierCurveTo(590, 360, 520, 470, 430, 500);
      g.lineTo(370, 500);
      g.bezierCurveTo(280, 470, 210, 360, 210, 110);
      g.closePath(); g.fill();
      g.save(); g.clip(); sheen(250, 100, 160, 420); g.restore();
      g.fillStyle = '#FFF4CC'; g.fillRect(200, 96, 400, 26);
      // Stem + knot
      g.fillStyle = gold(500, 640);
      g.fillRect(372, 500, 56, 110);
      g.beginPath(); g.ellipse(400, 560, 58, 22, 0, 0, Math.PI * 2); g.fill();
      // Base
      g.fillStyle = gold(600, 760);
      g.beginPath(); g.moveTo(290, 610); g.lineTo(510, 610); g.lineTo(540, 690); g.lineTo(260, 690); g.closePath(); g.fill();
      g.fillStyle = '#2A1B05'; g.fillRect(230, 690, 340, 74);
      g.fillStyle = gold(690, 770); g.fillRect(230, 690, 340, 10);
      g.restore();
    } else if (kind === 'golf-ball') {
      const grad = g.createRadialGradient(330, 300, 40, 400, 400, 330);
      grad.addColorStop(0, '#FFFFFF'); grad.addColorStop(0.7, '#E9EDF1'); grad.addColorStop(1, '#A9B3BD');
      g.fillStyle = grad; g.beginPath(); g.arc(400, 400, 320, 0, Math.PI * 2); g.fill();
      g.save(); g.beginPath(); g.arc(400, 400, 320, 0, Math.PI * 2); g.clip();
      for (let y = 100; y < 720; y += 46) for (let x = 100 + ((y / 46) % 2) * 23; x < 720; x += 46) {
        const d = Math.hypot(x - 400, y - 400) / 320;
        if (d > 1) continue;
        g.fillStyle = `rgba(80,95,110,${0.12 + d * 0.18})`;
        g.beginPath(); g.ellipse(x, y, 13 * (1 - d * 0.45), 13, Math.atan2(y - 400, x - 400), 0, Math.PI * 2); g.fill();
      }
      g.restore();
    } else if (kind === 'football') {
      const grad = g.createLinearGradient(0, 200, 0, 600);
      grad.addColorStop(0, '#9B5A2B'); grad.addColorStop(1, '#4E2A10');
      g.fillStyle = grad; g.save(); g.translate(400, 400); g.rotate(-0.5);
      g.beginPath(); g.ellipse(0, 0, 340, 200, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#FFFFFF'; g.fillRect(-220, -8, 40, 16); g.fillRect(180, -8, 40, 16);
      g.fillRect(-70, -6, 140, 12);
      for (let x = -55; x <= 55; x += 22) g.fillRect(x - 4, -26, 8, 52);
      g.restore();
    } else if (kind === 'basketball') {
      const grad = g.createRadialGradient(330, 300, 40, 400, 400, 330);
      grad.addColorStop(0, '#FF9A3D'); grad.addColorStop(1, '#B4480C');
      g.fillStyle = grad; g.beginPath(); g.arc(400, 400, 320, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#2A1205'; g.lineWidth = 14;
      g.beginPath(); g.arc(400, 400, 320, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(80, 400); g.lineTo(720, 400); g.stroke();
      g.beginPath(); g.moveTo(400, 80); g.lineTo(400, 720); g.stroke();
      g.beginPath(); g.ellipse(160, 400, 120, 300, 0, -Math.PI / 2, Math.PI / 2); g.stroke();
      g.beginPath(); g.ellipse(640, 400, 120, 300, 0, Math.PI / 2, Math.PI * 1.5); g.stroke();
    } else if (kind === 'lights') {
      for (let k = 0; k < 9; k += 1) {
        const a = -Math.PI / 2 + (k - 4) * 0.16;
        const grad = g.createLinearGradient(400, 60, 400 + Math.cos(a) * 760, 60 + Math.sin(-a) * 760);
        grad.addColorStop(0, 'rgba(255,255,255,0.55)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.beginPath(); g.moveTo(400, 60); g.lineTo(400 + Math.cos(a - 0.04) * 900, 60 - Math.sin(a - 0.04) * -900); g.lineTo(400 + Math.cos(a + 0.04) * 900, 60 - Math.sin(a + 0.04) * -900); g.closePath(); g.fill();
      }
    } else if (kind === 'cards') {
      for (let k = -2; k <= 2; k += 1) {
        g.save(); g.translate(400, 560); g.rotate(k * 0.16);
        g.fillStyle = k === 0 ? '#FFFFFF' : '#E7ECF2';
        g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 24;
        g.fillRect(-150, -420, 300, 420);
        g.shadowBlur = 0;
        g.fillStyle = '#0A7DFA'; g.fillRect(-150, -420, 300, 60);
        g.fillStyle = '#C9D3DD'; g.fillRect(-110, -320, 220, 18); g.fillRect(-110, -280, 160, 18); g.fillRect(-110, -240, 190, 18);
        g.restore();
      }
    } else if (kind === 'money') {
      for (let k = 0; k < 7; k += 1) {
        g.save(); g.translate(400, 620 - k * 46); g.rotate((k % 2 ? 1 : -1) * 0.03);
        g.fillStyle = '#2F6B3C'; g.fillRect(-300, -40, 600, 80);
        g.fillStyle = '#5FA36E'; g.fillRect(-286, -30, 572, 60);
        g.fillStyle = '#2F6B3C'; g.beginPath(); g.arc(0, 0, 24, 0, Math.PI * 2); g.fill();
        g.restore();
      }
    }
    return c;
  }

  // ─── Pixel tools (all in-canvas, no ctx.filter needed: Safari-safe) ────
  // Seeded noise so a design exports the same pixels every time.
  function prng(seed = 7) {
    let t = seed >>> 0;
    return () => {
      t += 0x6D2B79F5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Texture patterns (made once per kind / colour).
  const textures = new Map();
  function texture(kind, color = '#FFFFFF') {
    const key = `${kind}|${color}`;
    if (textures.has(key)) return textures.get(key);
    let c;
    if (kind === 'grain') {
      // Film grain: soft, near-gaussian, mid-grey centred (overlay-neutral).
      c = makeCanvas(256, 256);
      const g = c.getContext('2d');
      const img = g.createImageData(256, 256);
      const rnd = prng(11);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = 128 + ((rnd() + rnd() + rnd()) / 3 - 0.5) * 190;
        img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    } else if (kind === 'grit') {
      // gen5 board grit: print-worn blotches (value noise, 3 octaves) plus a
      // hard speckle, mid-grey centred so it reads in overlay on any colour.
      const N = 384;
      c = makeCanvas(N, N);
      const g = c.getContext('2d');
      const img = g.createImageData(N, N);
      const rnd = prng(29);
      const octave = cells => {
        const grid = Array.from({ length: (cells + 1) * (cells + 1) }, () => rnd());
        const at = (i, j) => grid[(j % cells) * (cells + 1) + (i % cells)];
        return (x, y) => {
          const fx = (x / N) * cells; const fy = (y / N) * cells;
          const i = Math.floor(fx); const j = Math.floor(fy);
          const u = fx - i; const v = fy - j;
          const sm = t => t * t * (3 - 2 * t);
          const a = at(i, j) + (at(i + 1, j) - at(i, j)) * sm(u);
          const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sm(u);
          return a + (b - a) * sm(v);
        };
      };
      const o1 = octave(6); const o2 = octave(16); const o3 = octave(48);
      for (let y = 0; y < N; y += 1) {
        for (let x = 0; x < N; x += 1) {
          const blot = o1(x, y) * 0.5 + o2(x, y) * 0.3 + o3(x, y) * 0.2;
          let v = 128 + (blot - 0.5) * 150 + (rnd() - 0.5) * 70;
          if (rnd() < 0.012) v = rnd() < 0.5 ? 20 : 235;
          const i = (y * N + x) * 4;
          img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
        }
      }
      g.putImageData(img, 0, 0);
    } else if (kind === 'grid') {
      c = makeCanvas(60, 60);
      const g = c.getContext('2d');
      g.strokeStyle = color; g.lineWidth = 2;
      g.strokeRect(0, 0, 60, 60);
    } else if (kind === 'lines') {
      c = makeCanvas(48, 48);
      const g = c.getContext('2d');
      g.strokeStyle = color; g.lineWidth = 6;
      g.beginPath(); g.moveTo(-12, 48); g.lineTo(48, -12); g.moveTo(12, 60); g.lineTo(60, 12); g.stroke();
    } else if (kind === 'scan') {
      // Broadcast scanlines.
      c = makeCanvas(8, 6);
      const g = c.getContext('2d');
      g.fillStyle = color; g.fillRect(0, 0, 8, 2);
    } else if (kind === 'dots') {
      c = makeCanvas(24, 24);
      const g = c.getContext('2d');
      g.fillStyle = color;
      g.beginPath(); g.arc(6, 6, 3, 0, Math.PI * 2); g.arc(18, 18, 3, 0, Math.PI * 2); g.fill();
    }
    textures.set(key, c);
    return c;
  }

  let filterOk = null;
  function canFilter() {
    if (filterOk != null) return filterOk;
    try {
      const g = makeCanvas(2, 2).getContext('2d');
      g.filter = 'blur(2px)';
      filterOk = g.filter === 'blur(2px)';
    } catch (error) { filterOk = false; }
    return filterOk;
  }
  // Gaussian-ish blur of a canvas (edge-extended so borders never go dark).
  function blurCanvas(src, radius) {
    if (!(radius > 0.5)) return src;
    const pad = Math.ceil(radius * 3);
    const big = makeCanvas(src.width + pad * 2, src.height + pad * 2);
    const bg = big.getContext('2d');
    bg.drawImage(src, 0, 0, big.width, big.height);
    bg.drawImage(src, pad, pad);
    const out = makeCanvas(src.width, src.height);
    const og = out.getContext('2d');
    if (canFilter()) {
      og.filter = `blur(${radius}px)`;
      og.drawImage(big, -pad, -pad);
      og.filter = 'none';
      return out;
    }
    // Fallback: downsample / upsample twice (box-filter cascade).
    const f = Math.max(2, Math.round(radius / 1.6));
    const small = makeCanvas(big.width / f, big.height / f);
    const sg = small.getContext('2d');
    sg.imageSmoothingQuality = 'high';
    sg.drawImage(big, 0, 0, small.width, small.height);
    const mid = makeCanvas(small.width, small.height);
    mid.getContext('2d').drawImage(small, 0, 0);
    og.imageSmoothingQuality = 'high';
    og.drawImage(mid, 0, 0, mid.width, mid.height, -pad, -pad, big.width, big.height);
    return out;
  }

  // Gradient map (duotone = 2 stops, tritone = 3) with levels and an S-curve,
  // like a Photoshop Gradient Map over Curves. Alpha is kept (cut-outs stay cut).
  function toneLut(stops, curve = 1.3) {
    const cols = stops.map(rgb);
    const lut = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i += 1) {
      let t = Math.min(1, Math.max(0, (i / 255 - 0.05) / 0.9));
      t = t < 0.5 ? 0.5 * (2 * t) ** curve : 1 - 0.5 * (2 * (1 - t)) ** curve;
      const seg = Math.min(cols.length - 2, Math.floor(t * (cols.length - 1)));
      const u = t * (cols.length - 1) - seg;
      for (let k = 0; k < 3; k += 1) lut[i * 3 + k] = cols[seg][k] + (cols[seg + 1][k] - cols[seg][k]) * u;
    }
    return lut;
  }
  function toneMap(canvas, stops, curve) {
    const g = canvas.getContext('2d');
    try {
      const data = g.getImageData(0, 0, canvas.width, canvas.height);
      const lut = toneLut(stops, curve);
      const d = data.data;
      for (let i = 0; i < d.length; i += 4) {
        const l = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) * 3;
        d[i] = lut[l]; d[i + 1] = lut[l + 1]; d[i + 2] = lut[l + 2];
      }
      g.putImageData(data, 0, 0);
    } catch (error) {
      // Cross-origin pixels: a colour wash keeps the look.
      g.save();
      g.globalCompositeOperation = 'color';
      g.fillStyle = stops[stops.length - 1];
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.restore();
    }
    return canvas;
  }
  // Auto levels: stretch the 2nd-98th luminance percentiles to full range
  // (a dark arena photo still reads as a halftone or a tone map).
  function autoLevels(canvas) {
    const g = canvas.getContext('2d');
    try {
      const data = g.getImageData(0, 0, canvas.width, canvas.height);
      const d = data.data;
      const hist = new Uint32Array(256);
      let n = 0;
      for (let i = 0; i < d.length; i += 16) { if (d[i + 3] > 20) { hist[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])] += 1; n += 1; } }
      let lo = 0; let hi = 255; let acc = 0;
      for (let k = 0; k < 256; k += 1) { acc += hist[k]; if (acc > n * 0.02) { lo = k; break; } }
      acc = 0;
      for (let k = 255; k >= 0; k -= 1) { acc += hist[k]; if (acc > n * 0.02) { hi = k; break; } }
      if (hi - lo < 40 || (lo < 8 && hi > 247)) return canvas;
      const f = 255 / (hi - lo);
      for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c += 1) d[i + c] = (d[i + c] - lo) * f;
      g.putImageData(data, 0, 0);
    } catch (error) { /* cross-origin */ }
    return canvas;
  }
  // Kept for callers of the old API (luminance dark -> light).
  function duotone(img, dark, light, w, h) {
    const c = makeCanvas(w, h);
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return toneMap(c, [dark, light], 1.15);
  }

  // Newsprint halftone: dots on a rotated grid, radius from darkness.
  function halftone(canvas, cell, color, angle = 45) {
    const w = canvas.width;
    const h = canvas.height;
    const out = makeCanvas(w, h);
    const og = out.getContext('2d');
    let d;
    try { d = canvas.getContext('2d').getImageData(0, 0, w, h).data; } catch (error) { og.drawImage(canvas, 0, 0); return out; }
    const a = (angle * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const reach = Math.hypot(w, h);
    og.fillStyle = color;
    for (let v = -reach; v < reach; v += cell) {
      for (let u = -reach; u < reach; u += cell) {
        const x = w / 2 + u * cos - v * sin;
        const y = h / 2 + u * sin + v * cos;
        if (x < -cell || y < -cell || x > w + cell || y > h + cell) continue;
        const px = Math.min(w - 1, Math.max(0, Math.round(x)));
        const py = Math.min(h - 1, Math.max(0, Math.round(y)));
        const i = (py * w + px) * 4;
        if (d[i + 3] < 20) continue;
        const l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
        const r = cell * 0.56 * Math.sqrt(Math.max(0, 1 - l));
        if (r < 0.35) continue;
        og.beginPath(); og.arc(x, y, r, 0, Math.PI * 2); og.fill();
      }
    }
    return out;
  }

  // Gradient (alpha) mask: fade a buffer toward one edge.
  function fadeMask(canvas, fade) {
    const g = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const to = fade.to || 'bottom';
    const grad = to === 'top' ? g.createLinearGradient(0, h, 0, 0) : to === 'left' ? g.createLinearGradient(w, 0, 0, 0) : to === 'right' ? g.createLinearGradient(0, 0, w, 0) : g.createLinearGradient(0, 0, 0, h);
    const from = Math.min(0.95, Math.max(0, fade.from ?? 0.55));
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(from, 'rgba(0,0,0,1)');
    grad.addColorStop(Math.min(1, from + (1 - from) * 0.55), 'rgba(0,0,0,0.35)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.save();
    g.globalCompositeOperation = 'destination-in';
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.restore();
  }

  // Rim light on a cut-out: the silhouette's edge that faces the light.
  function rimLight(src, color, width, angle, alpha) {
    const c = makeCanvas(src.width, src.height);
    const g = c.getContext('2d');
    const a = ((angle ?? -50) * Math.PI) / 180;
    const pass = (wd, al) => {
      const t = makeCanvas(src.width, src.height);
      const tg = t.getContext('2d');
      tg.drawImage(src, 0, 0);
      tg.globalCompositeOperation = 'destination-out';
      tg.drawImage(src, -Math.cos(a) * wd, -Math.sin(a) * wd);
      tg.globalCompositeOperation = 'source-in';
      tg.fillStyle = color;
      tg.fillRect(0, 0, t.width, t.height);
      g.globalAlpha = al;
      g.drawImage(t, 0, 0);
    };
    pass(width * 2.4, alpha * 0.35);
    pass(width, alpha);
    return c;
  }

  // gen-type: every role is the Black face at 900 (a layer's own weight is ignored).
  function fontString(font, size) {
    return `${ARTWORK_FONT.weight} ${Math.round(size * 100) / 100}px ${FONTS[font] || FONTS.display}`;
  }

  // ─── Type engine ────────────────────────────────────────────────────────
  // Figma-style text boxes: all-caps lines are set cap-top to baseline (no
  // phantom ascender space), so a headline's last baseline sits exactly on its
  // box bottom and its first cap on its box top. Tracking follows size (tight
  // at poster sizes, open for small caps labels). Lines are balanced; body copy
  // never ends on a one-word widow.
  let fontsReady = false;
  const capCache = {};
  function capRatio(g, font) {
    if (capCache[font]) return capCache[font];
    const prev = g.font;
    g.font = fontString(font, 200);
    // Pills centre on the cap height of "A", as the editor's drawPills does.
    const m = g.measureText(font === 'pill' ? 'A' : 'HEXB');
    const r = m.actualBoundingBoxAscent > 0 ? m.actualBoundingBoxAscent / 200 : (font === 'display' ? 0.72 : 0.71);
    g.font = prev;
    if (fontsReady) capCache[font] = r;
    return r;
  }
  function autoTracking(font, size) {
    if (font === 'pill') return PILL.letterSpacing * size;
    if (font === 'display') return size >= 260 ? -0.022 * size : size >= 160 ? -0.016 * size : size >= 96 ? -0.01 * size : size >= 60 ? -0.004 * size : 0.006 * size;
    if (font === 'condensed') return size <= 30 ? 0.08 * size : size <= 52 ? 0.05 * size : 0.02 * size;
    return 0;
  }
  const setTracking = (g, px) => { if ('letterSpacing' in g) g.letterSpacing = `${px}px`; };
  const isCaps = text => text === text.toUpperCase();
  // measureText width minus the trailing letter-space (so alignment is true).
  const textW = (g, text, track) => g.measureText(text).width - (text ? track : 0);

  // Greedy wrap; returns lines or null when a single word is too wide.
  function wrap(g, text, width, track = 0) {
    const list = words(text);
    const lines = [];
    let line = '';
    for (const word of list) {
      const next = line ? `${line} ${word}` : word;
      if (textW(g, next, track) <= width || !line) {
        if (!line && textW(g, word, track) > width) return null;
        line = next;
      } else {
        // A later word wider than the box on its own does not fit either.
        if (textW(g, word, track) > width) return null;
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    return lines;
  }
  // Balanced wrap: the narrowest width that keeps the line count (even rag).
  function balance(g, lines, width, track = 0) {
    if (!lines || lines.length < 2) return lines;
    const all = lines.join(' ');
    let lo = width * 0.45;
    let hi = width;
    let best = lines;
    for (let k = 0; k < 12; k += 1) {
      const mid = (lo + hi) / 2;
      const tryLines = wrap(g, all, mid, track);
      if (tryLines && tryLines.length === lines.length) { best = tryLines; hi = mid; } else lo = mid;
    }
    return best;
  }
  // No widows: pull a word down so the last line has at least two words.
  function unwidow(g, lines, width, track = 0) {
    if (!lines || lines.length < 2 || lines[lines.length - 1].split(' ').length > 1) return lines;
    const prev = lines[lines.length - 2].split(' ');
    if (prev.length < 3) return lines;
    const moved = prev.pop();
    const last = `${moved} ${lines[lines.length - 1]}`;
    if (textW(g, last, track) > width) return lines;
    return [...lines.slice(0, -2), prev.join(' '), last];
  }

  // Highlight boxes are ES pills (the editor's Cover pill, frameup-rules PILL):
  // a box of 122/130 of the type size, 18.4 / 21.88 (of 130) side padding, the
  // cap height centred, and stacked rows that touch (each row starts just under
  // the letters above). Board boxes (gen5) follow the same rule.
  function boxMetrics(layer, cap, size) {
    const m = pillMetrics(size, cap);
    return { ...m, padX: (m.padLeft + m.padRight) / 2, padY: m.topPad, gap: m.step - m.h };
  }
  const isPillLayer = l => Boolean(l && (l.type === 'pill' || (l.type === 'text' && l.box)));
  // Pills are solid, straight and one colour, like the editor: Acumin Black,
  // uppercase, no tracking, no tilt / shadow / glow, no second-colour words,
  // no alternating box colours. Applied to every built scene.
  function pillStyle(layer) {
    if (!isPillLayer(layer)) return layer;
    const out = { ...layer, text: upper(layer.text), font: 'pill' };
    delete out.weight;
    delete out.tracking;
    delete out.radius;
    if (out.fx) {
      const { rotate, tilt, shadow, glow, ...rest } = out.fx;
      if (Object.keys(rest).length) out.fx = rest; else delete out.fx;
    }
    if (out.type === 'text') {
      const { colors, ...box } = out.box;
      out.box = { ...box, color: box.color || (colors || [])[0] };
      if (out.highlight) out.highlight = { ...out.highlight, words: [] };
    }
    return out;
  }
  // ES staggered boxes: each line steps in by box.stagger[i] px (cycled), or
  // by box.cascade[i] cap heights (gen5: the board's deliberate steps, 0.4-1.4
  // caps, never a few accidental pixels).
  const staggerList = (layer, cap = 0) => (Array.isArray(layer.box?.cascade) && layer.box.cascade.length && cap
    ? layer.box.cascade.map(n => Math.round((Number(n) || 0) * cap))
    : Array.isArray(layer.box?.stagger) ? layer.box.stagger.map(n => Number(n) || 0) : []);
  const staggerMax = (layer, cap = 0) => { const list = staggerList(layer, cap); return list.length ? Math.max(0, ...list) : 0; };
  const staggerAt = (layer, i, cap = 0) => { const list = staggerList(layer, cap); return list.length ? list[i % list.length] : 0; };

  // gen5 phrase breaks (the board stacks one idea per line: "PERFECT / TIMING /
  // TO SACK / SANDERS!", "LEBRON / TO BREAK / ANOTHER / NBA RECORD"). Lines
  // break after punctuation or before a joining word, never after one ("TO",
  // "THE") and never inside a name (layer.keep).
  const JOIN_AFTER = new Set(['A', 'AN', 'THE', 'TO', 'OF', 'IN', 'ON', 'AT', 'BY', 'FOR', 'WITH', 'FROM', 'HIS', 'HER', 'THEIR', 'ITS', 'OUR', 'MY', 'YOUR', 'AND', 'OR', 'BUT', 'AS', 'VS', 'VS.', 'THAN', 'INTO', 'NO.', 'MR.', 'DR.', 'ST.', 'NOT', 'WILL', 'CAN', 'IS', 'ARE', 'WAS', 'WERE', 'BE', 'HAS', 'HAVE', 'HAD', 'BEFORE', 'AFTER', 'OVER', 'AGAINST', 'WHILE', 'DESPITE', 'DURING', 'UNTIL', 'SINCE', 'BEHIND', 'WHEN', 'IF', 'ABOUT', 'WITHOUT', 'UNDER', 'PAST', 'WHO', 'WHICH', 'THAT', 'THIS', 'THESE']);
  const BREAK_BEFORE = new Set(['AS', 'AFTER', 'BEFORE', 'WITH', 'WHILE', 'BUT', 'AND', 'FOR', 'TO', 'IN', 'ON', 'AT', 'BY', 'FROM', 'OVER', 'VS', 'VS.', 'AGAINST', 'THAN', 'WHO', 'WHICH', 'DESPITE', 'SINCE', 'DURING', 'INTO', 'BEHIND', 'UNTIL', 'WHEN', 'IF', 'OR', 'THEN', 'YET', 'SO']);
  function breakCost(tokens, i, keepPairs) {
    const a = tokens[i];
    const b = tokens[i + 1] || '';
    if (keepPairs.has(i)) return 12;
    if (/[.,:;!?]["”']?$/.test(a) || /^["“]/.test(b) || b === '-' || a === '-') return 0;
    const A = a.toUpperCase().replace(/[^\w.']/g, '');
    const B = b.toUpperCase().replace(/[^\w.']/g, '');
    if (JOIN_AFTER.has(A)) return 9;
    if (/^[$#]?\d[\d,.]*[+%]?$/.test(a) && /^[A-Z]/i.test(b)) return 6;
    if (BREAK_BEFORE.has(B)) return 1;
    return 3;
  }
  // Pairs of token indexes that must stay on one line (names in layer.keep).
  function keepPairsOf(tokens, keep = []) {
    const out = new Set();
    const norm = t => t.toUpperCase().replace(/[^\w']/g, '');
    const toks = tokens.map(norm);
    (keep || []).map(k => words(k).map(norm)).filter(k => k.length > 1).forEach(k => {
      for (let i = 0; i + k.length <= toks.length; i += 1) {
        if (k.every((w, j) => toks[i + j] === w || toks[i + j] === `${w}S` || toks[i + j] === `${w}'S`)) for (let j = 0; j < k.length - 1; j += 1) out.add(i + j);
      }
    });
    return out;
  }
  // Best line breaks at one size: every line fits, at most maxLines lines,
  // the least total break cost (plus a little rag). null when nothing fits.
  // target [lo, hi]: pill lines read best at 10-16 characters (frameup-rules
  // VOICE); a line outside that costs a little, so breaks lean toward it.
  function phraseWrap(g, text, width, track, maxLines, keep, target = null) {
    const tokens = words(text);
    const n = tokens.length;
    if (!n) return null;
    const keepPairs = keepPairsOf(tokens, keep);
    const widthOf = (i, j) => textW(g, tokens.slice(i, j).join(' '), track);
    // best[j][k] = min cost to set tokens[0..j) in k lines.
    const best = Array.from({ length: n + 1 }, () => Array(maxLines + 1).fill(null));
    best[0][0] = { cost: 0, worst: 0, prev: -1 };
    for (let j = 1; j <= n; j += 1) {
      for (let i = j - 1; i >= 0; i -= 1) {
        const w = widthOf(i, j);
        if (w > width) break;
        const brk = j < n ? breakCost(tokens, j - 1, keepPairs) : 0;
        const chars = target ? tokens.slice(i, j).join(' ').length : 0;
        const aim = target ? 0.12 * Math.max(0, chars - target[1], target[0] - chars) : 0;
        const rag = (j < n ? 1.2 * (1 - w / width) ** 2 : 0) + (j - i === 1 && tokens[i].replace(/[^\w]/g, '').length <= 4 && n > 2 ? 4 : 0) + aim;
        for (let k = 1; k <= maxLines; k += 1) {
          const from = best[i][k - 1];
          if (!from) continue;
          const cost = from.cost + brk + rag;
          const cur = best[j][k];
          const orphan = j - i === 1 && j < n && n > 2 && tokens[i].replace(/[^\w]/g, '').length <= 4 ? 9 : 0;
          if (!cur || cost < cur.cost - 1e-9) best[j][k] = { cost, worst: Math.max(from.worst, brk, orphan), prev: i };
        }
      }
    }
    let pick = null;
    let lines = 0;
    for (let k = 1; k <= maxLines; k += 1) {
      const c = best[n][k];
      // One more line costs a little: fewer, fuller lines win ties.
      if (c && (!pick || c.cost + k * 0.4 < pick.cost + lines * 0.4)) { pick = c; lines = k; }
    }
    if (!pick) return null;
    const out = [];
    let j = n;
    for (let k = lines; k >= 1; k -= 1) {
      const c = best[j][k];
      out.unshift(tokens.slice(c.prev, j).join(' '));
      j = c.prev;
    }
    return { lines: out, cost: pick.cost, worst: pick.worst };
  }
  // Vertical metrics for one size: where the first baseline sits from the box
  // top, the line step, and the block height for n lines. Boxed text is set as
  // ES pills (Acumin Black, uppercase, touching rows).
  // render1 (2026-11-30): the first and last line are measured with the
  // font's real glyph bounds (canvas measureText), so caps text keeps room for
  // what drops below the baseline (commas, semicolons, Q, J, $, low quotes) and
  // what rises above the cap height (accents, tall quotes). Before, caps had
  // no room at all below the baseline: a comma or a Q tail ran onto a rule.
  const inkCache = {};
  const DESCENDS = /[,;QJ()[\]{}\/|@_$\u201E\u201A]/;
  function inkRatio(g, font, weight, text) {
    const key = `${font}|${weight || ''}|${text}`;
    if (inkCache[key]) return inkCache[key];
    let out = null;
    try {
      const prev = g.font;
      g.font = fontString(font, 200, weight);
      const m = g.measureText(text);
      g.font = prev;
      if (typeof m.actualBoundingBoxDescent === 'number' && typeof m.actualBoundingBoxAscent === 'number' && (m.actualBoundingBoxAscent > 0 || !text.trim())) out = { asc: Math.max(0, m.actualBoundingBoxAscent / 200), desc: Math.max(0, m.actualBoundingBoxDescent / 200) };
    } catch (error) {
      out = null;
    }
    // No glyph metrics (an old canvas): a safe tail when the line has a descender.
    if (!out) out = { asc: 0, desc: DESCENDS.test(text) ? 0.22 : /[a-z]/.test(text) ? 0.22 : 0.02 };
    if (fontsReady) inkCache[key] = out;
    return out;
  }
  function vMetrics(g, layer, size) {
    const font = layer.box ? 'pill' : layer.font || 'display';
    const caps = Boolean(layer.box) || isCaps(clean(layer.text));
    const cap = capRatio(g, font) * size;
    const lh = layer.lineHeight || (font === 'display' ? 0.9 : 1.18);
    const box = layer.box ? boxMetrics(layer, cap, size) : null;
    const step = box ? box.step : Math.max(size * lh, caps ? cap * 1.12 : size);
    const first = box ? box.baseline : caps ? cap : size * 0.78;
    const tail = box ? box.h - box.baseline : caps ? 0 : size * 0.22;
    // With the lines known: the first baseline clears the first line's tallest
    // glyph and the block ends below the last line's lowest one.
    const firstOf = lines => {
      if (box || !lines?.length) return first;
      return Math.max(first, inkRatio(g, font, layer.weight, String(lines[0])).asc * size);
    };
    const tailOf = lines => {
      if (box || !lines?.length) return tail;
      return Math.max(tail, inkRatio(g, font, layer.weight, String(lines[lines.length - 1])).desc * size);
    };
    return { font, caps, cap, lh, step, first, tail, box, firstOf, height: (n, lines) => firstOf(lines) + (n - 1) * step + tailOf(lines) };
  }

  function fitText(g, layer) {
    const font = layer.box ? 'pill' : layer.font || 'display';
    const pill = font === 'pill';
    const text = pill ? upper(layer.text) : layer.text;
    const phrased = Boolean(layer.phrase) && (font === 'display' || pill);
    const maxLines = layer.maxLines || 3;
    const start = layer.size || 100;
    const ownMin = layer.minSize || Math.min(start, 24);
    // A headline pill never drops below the rulebook's Cover pill minimum
    // (84px on the 1080 canvas) unless its words would not fit at all.
    const floor = pill && layer.role === 'headline' ? Math.min(start, Math.max(ownMin, PILL.minSize)) : ownMin;
    const attempt = (sz, ml = maxLines) => {
      const vm = vMetrics(g, layer, sz);
      const track = pill ? autoTracking('pill', sz) : layer.tracking ?? autoTracking(font, sz);
      g.font = fontString(font, sz, pill ? undefined : layer.weight);
      setTracking(g, track);
      // Quote squares: one pill height beside the words (both sides when centred).
      const markW = layer.quoteMarks && vm.box ? vm.box.h * (layer.align === 'center' ? 2 : 1) : 0;
      const avail = layer.w - (vm.box ? vm.box.padLeft + vm.box.padRight + staggerMax(layer, vm.cap) : 0) - markW;
      if (phrased) {
        const pw = phraseWrap(g, text, avail, track, ml, layer.keep, pill ? PILL.bestChars : null);
        return { vm, track, avail, lines: pw ? pw.lines : wrap(g, text, avail, track), worst: pw ? pw.worst : 99, phrased: Boolean(pw) };
      }
      const lines = wrap(g, text, avail, track);
      return { vm, track, avail, lines };
    };
    const finish = (sz, a, overflow) => {
      // No empty or space-padded lines: in a pill stack they draw a stray strip of box.
      let lines = (a.lines || [text]).map(line => String(line).trim()).filter(Boolean);
      if (!lines.length) lines = [text];
      if (!overflow && a.phrased) return { size: sz, lines, lh: a.vm.lh, vm: a.vm, track: a.track, overflow };
      if (!overflow) {
        const set = layer.role === 'body' || font === 'body' ? unwidow(g, lines, a.avail, a.track) : (layer.balance === false ? lines : balance(g, lines, a.avail, a.track));
        // Rebalanced lines must still fit (their last line may have a comma or a Q).
        if (a.vm.height(set.length, set) <= layer.h + 1 || a.vm.height(lines.length, lines) > layer.h + 1) lines = set;
      }
      return { size: sz, lines, lh: a.vm.lh, vm: a.vm, track: a.track, overflow };
    };
    // gen5: phrase-set display lines (layer.phrase): the largest size that
    // fits wins unless its breaks split a phrase; then up to 22% smaller for
    // clean breaks, else the largest fit.
    const search = (min, ml = maxLines, from = start) => {
      let size = from;
      let first = null;
      while (size >= min) {
        const a = attempt(size, ml);
        if (a.lines && a.lines.length <= ml && a.vm.height(a.lines.length, a.lines) <= layer.h + 1) {
          if (!phrased || a.worst < 9) return finish(size, a, false);
          if (!first) first = { size, a };
          if (size < first.size * 0.78) break;
        }
        size -= Math.max(1, Math.round(size * 0.04));
      }
      return first ? finish(first.size, first.a, false) : null;
    };
    const found = search(floor) || (floor > ownMin ? search(ownMin) : null);
    if (found) return found;
    // render1: nothing fits at the minimum size. Reflow first (up to two more
    // lines at the minimum), then set smaller (to 70% of the minimum), so the
    // words stay inside their box instead of running over rules or the next block.
    const hardMin = Math.max(16, Math.round(ownMin * 0.7));
    const reflowed = search(ownMin, maxLines + 2, ownMin) || search(hardMin, maxLines + 2, Math.max(hardMin, ownMin - 1));
    if (reflowed) return reflowed;
    // gen-type (LANE 1): never drop lines. Every word is kept; text that still
    // does not fit is marked overflow, a hard error (scoreReport.blocked) that
    // keeps the design from being shown or exported.
    const a = attempt(hardMin, maxLines + 2);
    const lines = a.lines || [text];
    const overflow = !a.lines || lines.length > maxLines + 2 || a.vm.height(lines.length, lines) > layer.h + 1;
    a.lines = lines;
    return finish(hardMin, a, overflow);
  }

  // Colour statistics under a box: 3x3 samples -> mean, every sample, busyness.
  function sampleStats(g, x, y, w, h, scale) {
    try {
      const cols = [];
      let sum = 0; let sq = 0;
      [0.12, 0.5, 0.88].forEach(py => [0.1, 0.5, 0.9].forEach(px => {
        const d = g.getImageData(Math.round((x + w * px) * scale), Math.round((y + h * py) * scale), 1, 1).data;
        const hex = toHex([d[0], d[1], d[2]]);
        cols.push(hex);
        const l = lum(hex);
        sum += l; sq += l * l;
      }));
      const mean = sum / cols.length;
      const r = cols.reduce((acc, c) => acc.map((v, i) => v + rgb(c)[i] / cols.length), [0, 0, 0]);
      return { mean: toHex(r), cols, busy: Math.sqrt(Math.max(0, sq / cols.length - mean * mean)) };
    } catch (error) {
      return null;
    }
  }
  // The colour under a box (for the contrast check): mean of a few samples.
  function sampleColor(g, x, y, w, h, scale) {
    const st = sampleStats(g, x, y, w, h, scale);
    return st ? st.mean : '';
  }

  function applyFx(g, fx = {}, s) {
    if (fx.opacity != null) g.globalAlpha = Math.max(0, Math.min(1, fx.opacity));
    if (fx.blend && BLENDS.includes(fx.blend) && fx.blend !== 'normal') g.globalCompositeOperation = fx.blend;
    const shadow = fx.shadow || fx.glow;
    if (shadow) {
      g.shadowColor = rgba(shadow.color || '#000000', shadow.alpha ?? 0.5);
      g.shadowBlur = (shadow.blur || 20) * s;
      g.shadowOffsetX = (shadow.x || 0) * s;
      g.shadowOffsetY = (shadow.y || 0) * s;
    }
  }

  // A photo's framing, 0..1 of the image. focus is either a point { x, y }
  // (the crop centres on it) or the subject's box { x, y, w, h } (top-left and
  // size, from the vision check) with an optional head point { hx, hy }.
  // gen-photo (2026-12-01): focus may also carry the vision check's face box
  // (face: { x, y, w, h }) and over: true when arms or a trophy are raised
  // above the head.
  // -> { head, box } (null when not known), plus face when the check gave one.
  // Without a head point the head is estimated near the top of the box, except
  // on an arms-up photo (over), where the box top is the trophy: that framing
  // is unknown ({ head: null, box: null, unknown: true }) and the photo is
  // treated as unframed.
  const unitOf = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(1, Number(v))));
  function unitBox(b) {
    if (!b || typeof b !== 'object') return null;
    const x = unitOf(b.x);
    const y = unitOf(b.y);
    if (x == null || y == null) return null;
    const w = Math.min(Number(b.w), 1 - x);
    const h = Math.min(Number(b.h), 1 - y);
    return w > 0.005 && h > 0.005 ? { x, y, w, h } : null;
  }
  function framingOf(focus) {
    const none = { head: null, box: null };
    if (!focus || typeof focus !== 'object') return none;
    const face = unitBox(focus.face);
    const faceMid = face ? { x: face.x + face.w / 2, y: face.y + face.h / 2 } : null;
    const withFace = face ? { face } : {};
    const x = unitOf(focus.x);
    const y = unitOf(focus.y);
    if (x == null || y == null) return face ? { head: faceMid, box: face, face } : none;
    const w = Math.min(Number(focus.w), 1 - x);
    const h = Math.min(Number(focus.h), 1 - y);
    if (!(w > 0.005 && h > 0.005)) return face ? { head: faceMid, box: null, face } : { head: { x, y }, box: null };
    const box = { x, y, w, h };
    const hx = unitOf(focus.hx);
    const hy = unitOf(focus.hy);
    const over = focus.over ? { over: true } : {};
    if (hx != null && hy != null) return { head: { x: hx, y: hy }, box, ...withFace, ...over };
    if (face) return { head: faceMid, box, face, ...over };
    if (focus.over) return { head: null, box: null, unknown: true };
    return { head: { x: x + w / 2, y: y + Math.min(h, 0.5) * 0.3 }, box };
  }
  // Does this focus frame the photo (a head, a face or a box we can trust)?
  const isFramed = focus => Boolean(framingOf(focus).head);
  // The renderer's focus for an image the composer gave: its box with the head
  // point folded in ({ x, y, w, h, hx, hy }), else its point, else nothing.
  //   accepts { focus, focal, box, head } as the composer / gen-imagery send them,
  //   and the face box (faceBox, or focus.face) and the arms-up flag (overhead).
  const pointOf = f => (f && Number.isFinite(Number(f.x)) && Number.isFinite(Number(f.y)) ? { x: Number(f.x), y: Number(f.y) } : null);
  const boxOfFocus = f => (pointOf(f) && Number(f.w) > 0 && Number(f.h) > 0 ? { x: Number(f.x), y: Number(f.y), w: Number(f.w), h: Number(f.h) } : null);
  function focusOf(p) {
    if (!p || typeof p !== 'object') return undefined;
    const box = boxOfFocus(p.box) || boxOfFocus(p.focus);
    const head = pointOf(p.head) || pointOf(p.focal) || (p.focus && Number.isFinite(Number(p.focus.hx)) ? { x: Number(p.focus.hx), y: Number(p.focus.hy) } : null);
    const face = boxOfFocus(p.faceBox) || boxOfFocus(p.focus?.face) || boxOfFocus(p.face);
    const over = Boolean(p.overhead || p.over || p.focus?.over);
    const extra = { ...(face ? { face } : {}), ...(over ? { over: true } : {}) };
    if (box) return { ...box, ...(head ? { hx: head.x, hy: head.y } : {}), ...extra };
    if (face) return { ...face, ...(head ? { hx: head.x, hy: head.y } : {}), ...extra };
    const point = head || pointOf(p.focus);
    return point ? { ...point, ...extra } : undefined;
  }
  // The face on the image, in pixels: the vision check's face box, else a
  // square around the head point, sized from the subject's box (a head is about
  // a third of a standing figure's width), else from the image (a headshot).
  function faceRectOf(fr, iw, ih) {
    if (fr.face) return { x: fr.face.x * iw, y: fr.face.y * ih, w: fr.face.w * iw, h: fr.face.h * ih, est: false };
    if (!fr.head) return null;
    const side = fr.box ? Math.max(Math.min(iw, ih) * 0.06, Math.min(fr.box.w * iw * 0.36, fr.box.h * ih * 0.22)) : Math.min(iw, ih) * 0.16;
    return { x: fr.head.x * iw - side / 2, y: fr.head.y * ih - side / 2, w: side, h: side, est: true };
  }
  const rectsMeet = (a, b, pad = 0) => a.x < b.x + b.w - pad && b.x < a.x + a.w - pad && a.y < b.y + b.h - pad && b.y < a.y + a.h - pad;

  // Cover-crop source rect for a box (w x h) from an image (iw x ih).
  //   focus = a point: centred on it (as before).
  //   focus = the subject's box: the head about a third down and centred across,
  //     then the crop moves so the whole box is inside when it fits; a box larger
  //     than the crop keeps its top (the head) in.
  //   no focus: a centred crop at 0.35 of the height (gen-photo: was the top 8%
  //     for a wide slot, which showed a trophy and cut the face; unframed photos
  //     now only go into full-bleed portrait slots, see photoSafety).
  // gen-photo: the face is never cut. opts = { safe, avoid, headroom } in slot
  // fractions (0-1): safe = the part of the slot nothing covers (default all of
  // it), avoid = rects drawn over the photo (an inset, a strong fade, text).
  // The crop keeps the face, with headroom (8% of the slot) above it, inside
  // safe and clear of avoid; the nearest crop that does wins. A zoomed slot
  // zooms out (to 1) before it gives up. The result says how it went:
  // faceFit 'ok' | 'tight' (no headroom left) | 'covered' | 'cut' (when a face is known).
  // The crop always stays inside the image (the photo covers the slot).
  const FACE_RANK = { ok: 0, tight: 1, covered: 2, cut: 3 };
  function coverRect(iw, ih, w, h, focus = {}, zoom = 1, opts = {}) {
    const fr = framingOf(focus);
    const face = faceRectOf(fr, iw, ih);
    const zooms = face && zoom > 1 ? [zoom, (zoom + 1) / 2, 1] : [zoom];
    let best = null;
    for (const z of zooms) {
      const r = cropAt(iw, ih, w, h, fr, z, face, opts || {});
      if (!best || FACE_RANK[r.faceFit] < FACE_RANK[best.faceFit]) best = r;
      if (!face || r.faceFit === 'ok') break;
    }
    return best;
  }
  function cropAt(iw, ih, w, h, fr, zoom, face, opts) {
    const scale = Math.max(w / iw, h / ih) * zoom;
    const sw = w / scale;
    const sh = h / scale;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const { head, box } = fr;
    let sx;
    let sy;
    if (box) {
      const bx = box.x * iw; const bw = box.w * iw;
      const by = box.y * ih; const bh = box.h * ih;
      const hx = head.x * iw; const hy = head.y * ih;
      sx = hx - sw / 2;
      if (bw <= sw) sx = clamp(sx, bx + bw - sw, bx);
      sy = hy - sh * 0.36;
      if (bh <= sh) sy = clamp(sy, by + bh - sh, by);
      else sy = clamp(by - sh * 0.04, hy - sh * 0.45, hy - sh * 0.12);
    } else if (head) {
      sx = iw * head.x - sw / 2;
      sy = ih * head.y - sh / 2;
    } else {
      sx = iw * 0.5 - sw / 2;
      sy = ih * 0.35 - sh / 2;
    }
    sx = clamp(sx, 0, iw - sw);
    sy = clamp(sy, 0, ih - sh);
    if (!face) return { sx, sy, sw, sh };
    const safe = opts.safe || { x: 0, y: 0, w: 1, h: 1 };
    const avoid = (opts.avoid || []).filter(a => a && a.w > 0 && a.h > 0);
    const room = opts.headroom ?? 0.08;
    const e = 0.002;
    const grade = (cx, cy) => {
      const f = { x: (face.x - cx) / sw, y: (face.y - cy) / sh, w: face.w / sw, h: face.h / sh };
      if (f.x < -e || f.x + f.w > 1 + e || f.y < -e || f.y + f.h > 1 + e) return 'cut';
      const inSafe = f.x >= safe.x - e && f.x + f.w <= safe.x + safe.w + e && f.y >= safe.y - e && f.y + f.h <= safe.y + safe.h + e;
      if (!inSafe || avoid.some(a => rectsMeet(f, a))) return 'covered';
      return f.y - safe.y >= room - e && !avoid.some(a => rectsMeet({ ...f, y: f.y - room, h: room }, a)) ? 'ok' : 'tight';
    };
    // Arms or a trophy raised above the head (over): the crop moves up to take
    // in the subject box's top too, as long as the face keeps the same fit
    // (headroom, safe rect, keep-outs). If both cannot fit, the face wins.
    const lift = (cx, cy, g) => {
      if (!fr.over || !box) return { sx: cx, sy: cy, sw, sh, faceFit: g };
      const want = clamp(box.y * ih - sh * 0.03, 0, ih - sh);
      if (want >= cy) return { sx: cx, sy: cy, sw, sh, faceFit: g };
      for (let i = 0; i <= 24; i += 1) {
        const ty = want + ((cy - want) * i) / 24;
        if (FACE_RANK[grade(cx, ty)] <= FACE_RANK[g]) return { sx: cx, sy: ty, sw, sh, faceFit: grade(cx, ty) };
      }
      return { sx: cx, sy: cy, sw, sh, faceFit: g };
    };
    const first = grade(sx, sy);
    if (first === 'ok') return lift(sx, sy, first);
    // The nearest crop that frames the face: a grid over every crop position,
    // plus the positions that put the face exactly at an edge of safe or of an
    // avoid rect (the feasible band can be narrower than a grid step).
    const xs = new Set([sx]);
    const ys = new Set([sy]);
    const N = 32;
    for (let i = 0; i <= N; i += 1) { xs.add(((iw - sw) * i) / N); ys.add(((ih - sh) * i) / N); }
    const edgesX = [safe.x, safe.x + safe.w, ...avoid.flatMap(a => [a.x, a.x + a.w])];
    const edgesY = [safe.y + room, safe.y + safe.h, ...avoid.flatMap(a => [a.y, a.y + a.h, a.y + a.h + room])];
    edgesX.forEach(t => { xs.add(face.x - t * sw - 1); xs.add(face.x + face.w - t * sw + 1); });
    edgesY.forEach(t => { ys.add(face.y - t * sh - 1); ys.add(face.y + face.h - t * sh + 1); });
    // A subject that fits the crop stays whole when it can (a big penalty, not a rule).
    const whole = box && box.w * iw <= sw + 0.5 && box.h * ih <= sh + 0.5
      ? (cx, cy) => box.x * iw >= cx - 0.5 && (box.x + box.w) * iw <= cx + sw + 0.5 && box.y * ih >= cy - 0.5 && (box.y + box.h) * ih <= cy + sh + 0.5
      : () => true;
    let pick = { sx, sy, g: first, d: whole(sx, sy) ? 0 : 10 };
    for (const cx0 of xs) {
      const cx = clamp(cx0, 0, iw - sw);
      for (const cy0 of ys) {
        const cy = clamp(cy0, 0, ih - sh);
        const g = grade(cx, cy);
        const d = Math.abs(cx - sx) / sw + Math.abs(cy - sy) / sh + (whole(cx, cy) ? 0 : 10);
        if (FACE_RANK[g] < FACE_RANK[pick.g] || (g === pick.g && d < pick.d)) pick = { sx: cx, sy: cy, g, d };
      }
    }
    return lift(pick.sx, pick.sy, pick.g);
  }
  // A photo layer's crop options (coverRect opts) from its declared safe rect
  // and keep-out rects (canvas px; photoSafety, planFaces), as slot fractions
  // (mirrored for a flipped layer, so they match the drawn photo).
  function photoOpts(layer, slot) {
    const rel = r => {
      const x = (r.x - slot.x) / slot.w;
      const w = r.w / slot.w;
      return { x: layer.flip ? 1 - x - w : x, y: (r.y - slot.y) / slot.h, w, h: r.h / slot.h };
    };
    const opts = {};
    let safe = layer.safe ? rel(layer.safe) : null;
    const kept = fadeKeep(layer.fade);
    if (kept) safe = safe ? (() => { const x0 = Math.max(safe.x, kept.x); const y0 = Math.max(safe.y, kept.y); return { x: x0, y: y0, w: Math.min(safe.x + safe.w, kept.x + kept.w) - x0, h: Math.min(safe.y + safe.h, kept.y + kept.h) - y0 }; })() : kept;
    if (safe) {
      const x0 = Math.max(0, safe.x); const y0 = Math.max(0, safe.y);
      opts.safe = { x: x0, y: y0, w: Math.max(0.05, Math.min(1, safe.x + safe.w) - x0), h: Math.max(0.05, Math.min(1, safe.y + safe.h) - y0) };
    }
    const avoid = [...(layer.keepOut || []), ...(layer._avoid || [])].filter(r => r && r.w > 0 && r.h > 0).map(rel);
    if (avoid.length) opts.avoid = avoid;
    return opts;
  }
  // Where a photo's subject lands on the canvas: the head point and the box,
  // mapped through the crop into the layer's slot (x, y, w, h; flip mirrors),
  // and (gen-photo) the face: the check's face box, else estimated round the head.
  function framedOnCanvas(iw, ih, slot, crop, focus, flip = false) {
    const fr = framingOf(focus);
    const { head, box } = fr;
    const mx = px => { const t = (px * iw - crop.sx) / crop.sw; return slot.x + (flip ? 1 - t : t) * slot.w; };
    const my = py => slot.y + ((py * ih - crop.sy) / crop.sh) * slot.h;
    const r = v => Math.round(v * 10) / 10;
    const out = { head: null, box: null };
    if (head) out.head = { x: r(mx(head.x)), y: r(my(head.y)) };
    if (box) {
      const xa = mx(box.x); const xb = mx(box.x + box.w);
      out.box = { x: r(Math.min(xa, xb)), y: r(my(box.y)), w: r(Math.abs(xb - xa)), h: r(my(box.y + box.h) - my(box.y)) };
      // Fits = the subject is no bigger than the crop (then all of it must show).
      out.fits = box.w * iw <= crop.sw + 0.5 && box.h * ih <= crop.sh + 0.5;
    }
    const face = faceRectOf(fr, iw, ih);
    if (face) {
      const xa = mx(face.x / iw); const xb = mx((face.x + face.w) / iw);
      out.face = { x: r(Math.min(xa, xb)), y: r(my(face.y / ih)), w: r(Math.abs(xb - xa)), h: r(my((face.y + face.h) / ih) - my(face.y / ih)) };
      out.faceEst = face.est;
    }
    return out;
  }
  // A field photo (blurred or faint backdrop, concept art) has no face to keep.
  const isFieldPhoto = layer => layer.role === 'art' || String(layer.src || '').startsWith('proc:') || (layer.blur || 0) >= 4 || (layer.fx?.opacity ?? layer.opacity ?? 1) < 0.6 || layer.fit === 'contain';
  // The part of a photo its own fade mask (layer.fade, fadeMask) leaves mostly
  // opaque (>= ~0.7), as slot fractions: a face in the faded part is lost.
  function fadeKeep(fade) {
    if (!fade) return null;
    const from = Math.min(0.95, Math.max(0, fade.from ?? 0.55));
    const keep = Math.min(1, from + (1 - from) * 0.25);
    const to = fade.to || 'bottom';
    if (to === 'top') return { x: 0, y: 1 - keep, w: 1, h: keep };
    if (to === 'left') return { x: 1 - keep, y: 0, w: keep, h: 1 };
    if (to === 'right') return { x: 0, y: 0, w: keep, h: 1 };
    return { x: 0, y: 0, w: 1, h: keep };
  }
  function reportPhoto(report, img, layer, slot, focus, zoom, how) {
    if (!report || !img?.width) return;
    const crop = coverRect(img.width, img.height, slot.w, slot.h, focus, zoom || 1, how === 'photo' ? photoOpts(layer, slot) : {});
    const at = framedOnCanvas(img.width, img.height, slot, crop, focus, Boolean(layer.flip));
    const r = v => Math.round(v * 10) / 10;
    const fr = framingOf(focus);
    report.photos = (report.photos || []).concat([{
      src: layer.src || '', layer: report.layerIndex, how, slot: { x: slot.x, y: slot.y, w: slot.w, h: slot.h },
      crop: { sx: r(crop.sx), sy: r(crop.sy), sw: r(crop.sw), sh: r(crop.sh), iw: img.width, ih: img.height },
      framing: fr.box ? 'box' : fr.head ? 'point' : 'default',
      head: at.head, box: at.box, fits: Boolean(at.fits),
      // gen-photo: the face on the canvas, how the crop placed it, what is drawn after it.
      ...(at.face ? { face: at.face, faceEst: Boolean(at.faceEst), faceFit: crop.faceFit || '' } : {}),
      ...(fr.unknown ? { unknown: true } : {}),
      at: (report.items || []).length,
      field: how !== 'photo' || isFieldPhoto(layer),
      ...(layer.flip ? { flip: true } : {}),
    }]);
  }

  // ─── gen-photo: faces on photo layers (2026-12-01) ──────────────────────
  // The same rule as cut-outs: no inset photo, text, pill, number or strong
  // fade drawn over a photo's face, and no slot edge through it.
  // What is drawn over a canvas rect after layer index `from`: later photo
  // slots (insets), measured text / pill / number boxes, strong fades (alpha
  // >= 0.5) and solid shapes. Cut-outs are the same person in register.
  const FADE_STRONG = 0.5;
  function fadeBand(l) {
    const stops = (l.stops || [[0, 0], [1, 0.9]]).map(([at, a]) => [Number(at) || 0, (Number(a) || 0) * (l.opacity ?? l.fx?.opacity ?? 1)]).sort((p, q) => p[0] - q[0]);
    // The part of the gradient (0-1 along its direction) where it is strong.
    let lo = null; let hi = null;
    for (let i = 0; i <= 40; i += 1) {
      const t = i / 40;
      let a = stops[0][1];
      for (let k = 1; k < stops.length; k += 1) if (t >= stops[k - 1][0]) a = t >= stops[k][0] ? stops[k][1] : stops[k - 1][1] + ((stops[k][1] - stops[k - 1][1]) * (t - stops[k - 1][0])) / Math.max(1e-6, stops[k][0] - stops[k - 1][0]);
      if (a >= FADE_STRONG) { if (lo == null) lo = t; hi = t; }
    }
    if (lo == null) return null;
    const { x = 0, y = 0, w = 0, h = 0 } = l;
    const dir = l.dir || 'down';
    if (dir === 'right') return { x: x + lo * w, y, w: (hi - lo) * w, h };
    if (dir === 'left') return { x: x + (1 - hi) * w, y, w: (hi - lo) * w, h };
    if (dir === 'up') return { x, y: y + (1 - hi) * h, w, h: (hi - lo) * h };
    return { x, y: y + lo * h, w, h: (hi - lo) * h };
  }
  // Shapes that never hide a face: textures, light effects, outlines and thin lines.
  const SOFT_SHAPES = new Set(['grain', 'texture', 'vignette', 'leak', 'ring', 'arc', 'line', 'rule', 'gradient', 'frame', 'outline', 'border', 'corners', 'bracket']);
  function coversAfter(scene, report, p) {
    const W = scene.size?.w || 1080;
    const H = scene.size?.h || 1350;
    const out = [];
    (report.items || []).slice(p.at || 0).forEach(i => {
      if (i.box && i.box.w > 1 && i.box.h > 1 && ['text', 'pill', 'number', 'chart'].includes(i.type)) out.push({ box: i.box, what: i.role || i.type, kind: 'item' });
    });
    (report.photos || []).forEach(q => {
      if (q === p || q.layer == null || p.layer == null || q.layer <= p.layer || q.how !== 'photo') return;
      if (q.slot.w >= W * 0.95 && q.slot.h >= H * 0.95) return;
      out.push({ box: q.slot, what: 'inset photo', kind: 'photo', layer: q.layer });
    });
    out.push({ box: esMarkBox(W, scene.swipe), what: 'ES logo', kind: 'logo' });
    // gen-edit: the ES swipe button (SM-11) covers what is under it too.
    if (scene.swipe) out.push({ box: swipeBox(scene), what: 'swipe button', kind: 'logo' });
    (scene.layers || []).forEach((l, index) => {
      if (p.layer == null || index <= p.layer || l.type !== 'shape' || l.mist || l.blend || l.fx?.blend) return;
      if (l.shape === 'gradient') { const band = fadeBand(l); if (band && band.w > 1 && band.h > 1) out.push({ box: band, what: 'fade', kind: 'shape', layer: index }); return; }
      if (SOFT_SHAPES.has(l.shape) || Math.min(l.w || 0, l.h || 0) < 12) return;
      if ((l.w || 0) >= W * 0.95 && (l.h || 0) >= H * 0.95) return;
      if ((l.opacity ?? l.fx?.opacity ?? 1) < 0.6) return;
      out.push({ box: { x: l.x || 0, y: l.y || 0, w: l.w, h: l.h }, what: `${l.shape || 'shape'}`, kind: 'shape', layer: index });
    });
    return out;
  }
  const faceCore = (f, est) => (est ? { x: f.x + f.w * 0.15, y: f.y + f.h * 0.25, w: f.w * 0.7, h: f.h * 0.65 } : { x: f.x + f.w * 0.1, y: f.y + f.h * 0.1, w: f.w * 0.8, h: f.h * 0.8 });
  // Marks each reported photo: faceCut (a slot or canvas edge through the face)
  // and faceCovered (what is drawn over it), so the QA check, the judge's
  // inputs and planFaces read the same facts.
  function faceCheck(scene, report) {
    const W = scene.size?.w || 1080;
    const H = scene.size?.h || 1350;
    (report.photos || []).forEach(p => {
      if (!p.face || p.field) return;
      const f = p.face;
      const vis = { x: Math.max(0, p.slot.x), y: Math.max(0, p.slot.y), x1: Math.min(W, p.slot.x + p.slot.w), y1: Math.min(H, p.slot.y + p.slot.h) };
      p.faceCut = f.x < vis.x - 1 || f.y < vis.y - 1 || f.x + f.w > vis.x1 + 1 || f.y + f.h > vis.y1 + 1;
      // The face's core against everything drawn after: a 10% margin round the
      // check's face box (hairline to chin); an estimated face is a square round
      // the head point with the hair in it, so its core is the lower part.
      const core = faceCore(f, p.faceEst);
      const over = coversAfter(scene, report, p).filter(c => rectsMeet(core, c.box, 1));
      // The photo's own fade mask: a face in its faded part is lost.
      const kept = fadeKeep(scene.layers?.[p.layer]?.fade);
      if (kept) {
        const k = { x: p.slot.x + kept.x * p.slot.w, y: p.slot.y + kept.y * p.slot.h, w: kept.w * p.slot.w, h: kept.h * p.slot.h };
        const inKept = core.x >= k.x - 1 && core.y >= k.y - 1 && core.x + core.w <= k.x + k.w + 1 && core.y + core.h <= k.y + k.h + 1;
        if (!inKept) over.push({ box: core, what: 'photo fade', kind: 'fade' });
      }
      p.faceCovered = over.map(c => c.what);
      p._covers = over;
    });
  }
  // The free check's verdict with the faces in it: a cut or covered face is
  // image score 1 (the judge's rule), the design scores 1 and its fix is
  // swap-photo, so the page ranks another candidate first and, without a
  // vision judge, swaps the photo (repair).
  function faceIssues(report, heuristic) {
    const bad = (report.photos || []).filter(p => p.face && !p.field && (p.faceCut || (p.faceCovered || []).length));
    if (!bad.length) return heuristic;
    const issues = bad.map(p => ({ fix: 'swap-photo', what: p.faceCut ? 'the photo crop cuts through the face' : `the face is covered by ${p.faceCovered.join(', ')}` }));
    return { ...heuristic, score: 1, issues: [...issues, ...(heuristic.issues || [])], fix: 'swap-photo', face: true };
  }
  // After a first pass: a photo whose face is cut or covered is re-cropped
  // round what covers it (_avoid); a partial slot anchored to the foot of the
  // canvas may slide down (the photo rising into the colour); the photo's own
  // fade (layer.fade) is pulled back above the face; when nothing clears it,
  // an optional layer over it (the editorial inset) is dropped.
  // null = nothing to change.
  const OK_FIT = new Set(['ok', 'tight']);
  // A fade whose opaque part reaches the face (with 6% headroom), for a face
  // at `face` (canvas) in `slot`; never fades more than the look asked.
  function fadeClear(fade, face, slot) {
    if (!fade) return fade;
    const to = fade.to || 'bottom';
    const room = 0.06;
    const need = to === 'top' ? 1 - ((face.y - slot.y) / slot.h - room)
      : to === 'bottom' ? (face.y + face.h - slot.y) / slot.h + room
        : to === 'left' ? 1 - ((face.x - slot.x) / slot.w - room)
          : (face.x + face.w - slot.x) / slot.w + room;
    const from = Math.min(0.95, Math.max(fade.from ?? 0.55, (need - 0.25) / 0.75));
    return from > (fade.from ?? 0.55) + 0.005 ? { ...fade, from: Number(from.toFixed(3)) } : fade;
  }
  function planFaces(scene, report) {
    const H = scene.size?.h || 1350;
    const changed = {};
    const drop = new Set();
    (report.photos || []).forEach(p => {
      if (!p.face || p.field || p.layer == null || (!p.faceCut && !(p.faceCovered || []).length)) return;
      const layer = scene.layers[p.layer];
      if (!layer || layer.type !== 'photo') return;
      const covers = p._covers || [];
      const real = covers.filter(c => c.what !== 'photo fade');
      const boxes = list => list.map(c => ({ x: Math.round(c.box.x), y: Math.round(c.box.y), w: Math.round(c.box.w), h: Math.round(c.box.h) }));
      // The fade is pulled back afterwards, so the crop is found without it.
      const attempt = (list, dy = 0) => {
        const lay = { ...layer, fade: undefined, y: layer.y + dy, h: layer.h - dy, _avoid: [...(layer._avoid || []), ...boxes(list)] };
        const slot = { x: lay.x, y: lay.y, w: lay.w, h: lay.h };
        const crop = coverRect(p.crop.iw, p.crop.ih, slot.w, slot.h, layer.focus, layer.zoom || 1, photoOpts(lay, slot));
        if (!OK_FIT.has(crop.faceFit)) return null;
        const at = framedOnCanvas(p.crop.iw, p.crop.ih, slot, crop, layer.focus, Boolean(layer.flip));
        return { _avoid: lay._avoid, ...(dy ? { y: lay.y, h: lay.h, _slid: dy } : {}), ...(layer.fade && at.face ? { fade: fadeClear(layer.fade, at.face, slot) } : {}) };
      };
      let next = attempt(real);
      // The smallest slide (up to 45% of the slot) that clears the face.
      if (!next && layer.y > 0 && layer.y + layer.h >= H - 1 && !layer.safe) {
        for (let k = 1; k <= 9 && !next; k += 1) next = attempt(real, Math.round(layer.h * 0.05 * k));
      }
      if (!next) {
        const optional = real.filter(c => c.layer != null && scene.layers[c.layer]?.optional);
        if (optional.length) {
          next = attempt(real.filter(c => !optional.includes(c)));
          if (next) optional.forEach(c => drop.add(c.layer));
        }
      }
      if (next) changed[p.layer] = next;
    });
    if (!Object.keys(changed).length && !drop.size) return null;
    return {
      ...scene,
      layers: scene.layers.map((layer, i) => (changed[i] ? { ...layer, ...changed[i] } : layer)).filter((layer, i) => !drop.has(i)),
    };
  }

  // ─── gen-photo: per-look photo safe rects (2026-12-01) ──────────────────
  // Every photo layer gets, at build time, the part of its slot that must stay
  // uncovered: `safe` (PHOTO_SAFE, when a look declares one) and `keepOut`
  // (from the look's own layers drawn after the photo: inset photos, strong
  // fades, solid panels, and the ES mark). coverRect keeps the face, with 8%
  // headroom, inside safe and clear of keepOut (photoOpts). Text is measured
  // at render time and handled by planFaces.
  // Unframed photos (no head, face or trusted box) go only into full-bleed
  // portrait slots: anywhere else a framed photo from the input takes their
  // place (build), an optional layer (an inset) is dropped, or the layer is
  // marked unframed and checkScene drops the design.
  const PHOTO_SAFE = {
    // Lifestyle editorial: the hero's face stays below the darkest part of the
    // top fade (the ES mark's band) and above the paper seam; the inset is
    // placed away from the face in the look's build and kept out here.
    'editorial-feature': (layer, W) => (layer.inset ? null : { x: 0, y: SAFE, w: W, h: Math.max(80, layer.h - SAFE) }),
  };
  // Which side of the frame a photo's face is on: 'left' | 'right' | 'centre',
  // '' when the photo has no framing.
  function faceSide(photo) {
    const fr = framingOf(photo?.focus);
    const x = fr.face ? fr.face.x + fr.face.w / 2 : fr.head?.x;
    if (x == null) return '';
    return x < 0.42 ? 'left' : x > 0.58 ? 'right' : 'centre';
  }
  const isFullBleedPortrait = (layer, W, H) => (layer.x || 0) <= W * 0.03 && (layer.y || 0) <= H * 0.03
    && (layer.w || 0) >= W * 0.95 && (layer.h || 0) >= H * 0.9 && (layer.h || 0) >= (layer.w || 0) * 1.1; // portrait: 4:5 or 9:16, not 1:1
  const esMarkBox = (W, swipe) => (swipe ? { x: SAFE, y: SAFE, w: LOGO.w, h: LOGO.h } : { x: W - SAFE - LOGO.w, y: SAFE, w: LOGO.w, h: LOGO.h });
  function staticCovers(layers, from, W, H, swipe) {
    const slot = layers[from];
    const out = [];
    layers.forEach((l, index) => {
      if (index <= from) return;
      let box = null;
      if (l.type === 'photo' && !isFieldPhoto(l) && !((l.w || 0) >= W * 0.95 && (l.h || 0) >= H * 0.95)) box = { x: l.x || 0, y: l.y || 0, w: l.w || 0, h: l.h || 0 };
      else if (l.type === 'shape' && !l.mist && !l.blend && !l.fx?.blend) {
        if (l.shape === 'gradient') box = fadeBand(l);
        else if (!SOFT_SHAPES.has(l.shape) && Math.min(l.w || 0, l.h || 0) >= 12 && !((l.w || 0) >= W * 0.95 && (l.h || 0) >= H * 0.95) && (l.opacity ?? l.fx?.opacity ?? 1) >= 0.6) box = { x: l.x || 0, y: l.y || 0, w: l.w, h: l.h };
      }
      if (box && box.w > 1 && box.h > 1 && rectsMeet(box, slot)) out.push({ x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) });
    });
    const mark = esMarkBox(W, swipe);
    if (rectsMeet(mark, slot)) out.push(mark);
    return out;
  }
  // fits() side: a look that would put an unframed photo into a partial slot
  // (with no framed photo of the person to stand in) does not fit, so the
  // planners pick another look instead of losing the design at the gate.
  // Only built when the input has an unframed photo; memoised per input.
  const photoFitMemo = new WeakMap();
  function photoFits(id, input) {
    if (!input || typeof input !== 'object') return true;
    const norm = normalizeInput(input);
    if (![norm.photo, ...(norm.photos || [])].some(ph => ph && ph.src && !isFramed(ph.focus))) return true;
    let memo = photoFitMemo.get(input);
    if (!memo) { memo = new Map(); photoFitMemo.set(input, memo); }
    if (!memo.has(id)) {
      let ok = true;
      try { ok = !build(id, input, 0).layers.some(l => l.type === 'photo' && l.unframed); } catch (error) { ok = true; }
      memo.set(id, ok);
    }
    return memo.get(id);
  }
  // -> { layers, unframed: [index], hero: true when the unframed one is the input's hero photo }
  function photoSafety(id, layers, input = {}, W = 1080, H = 1350) {
    const declared = PHOTO_SAFE[id];
    const unframed = [];
    let hero = false;
    const out = [];
    layers.forEach((layer, i) => {
      if (layer.type !== 'photo' || isFieldPhoto(layer)) { out.push(layer); return; }
      if (!isFramed(layer.focus) && !isFullBleedPortrait(layer, W, H)) {
        if (layer.optional) return;
        unframed.push(out.length);
        if (input.photo && layer.src === input.photo.src) hero = true;
        out.push({ ...layer, unframed: true });
        return;
      }
      const next = { ...layer };
      const safe = declared ? declared(layer, W, H) : null;
      if (safe) next.safe = safe;
      const keep = staticCovers(layers, i, W, H, Boolean(input.swipe));
      if (keep.length) next.keepOut = keep;
      out.push(next);
    });
    return { layers: out, unframed, hero };
  }

  function maskPath(g, layer, s) {
    const { x, y, w, h } = layer;
    g.beginPath();
    switch (layer.mask) {
      case 'circle': g.ellipse((x + w / 2) * s, (y + h / 2) * s, (w / 2) * s, (h / 2) * s, 0, 0, Math.PI * 2); break;
      case 'arch': g.moveTo(x * s, (y + h) * s); g.lineTo(x * s, (y + w / 2) * s); g.arc((x + w / 2) * s, (y + w / 2) * s, (w / 2) * s, Math.PI, 0); g.lineTo((x + w) * s, (y + h) * s); g.closePath(); break;
      case 'slant-l': g.moveTo((x + w * 0.22) * s, y * s); g.lineTo((x + w) * s, y * s); g.lineTo((x + w) * s, (y + h) * s); g.lineTo(x * s, (y + h) * s); g.closePath(); break;
      case 'slant-r': g.moveTo(x * s, y * s); g.lineTo((x + w) * s, y * s); g.lineTo((x + w * 0.78) * s, (y + h) * s); g.lineTo(x * s, (y + h) * s); g.closePath(); break;
      case 'poly': (layer.points || []).forEach(([px, py], i) => (i ? g.lineTo(px * s, py * s) : g.moveTo(px * s, py * s))); g.closePath(); break;
      case 'round': if (g.roundRect) g.roundRect(x * s, y * s, w * s, h * s, (layer.radius || 24) * s); else g.rect(x * s, y * s, w * s, h * s); break;
      default: g.rect(x * s, y * s, w * s, h * s);
    }
  }

  async function drawBackground(g, layer, W, H, s) {
    const fill = layer.fill || { kind: 'solid', colors: ['#000000'] };
    const colors = fill.colors?.length ? fill.colors : ['#000000'];
    if (fill.kind === 'linear') {
      const a = ((fill.angle ?? 90) * Math.PI) / 180;
      const grad = g.createLinearGradient(W * s / 2 - Math.cos(a) * W * s / 2, H * s / 2 - Math.sin(a) * H * s / 2, W * s / 2 + Math.cos(a) * W * s / 2, H * s / 2 + Math.sin(a) * H * s / 2);
      colors.forEach((c, i) => grad.addColorStop(i / Math.max(1, colors.length - 1), c));
      g.fillStyle = grad;
    } else if (fill.kind === 'radial') {
      const at = fill.at || { x: 0.5, y: 0.4 };
      const grad = g.createRadialGradient(W * at.x * s, H * at.y * s, 0, W * at.x * s, H * at.y * s, Math.max(W, H) * (fill.reach || 0.85) * s);
      colors.forEach((c, i) => grad.addColorStop(i / Math.max(1, colors.length - 1), c));
      g.fillStyle = grad;
    } else {
      g.fillStyle = colors[0];
    }
    g.fillRect(0, 0, W * s, H * s);
    if (layer.image?.src) {
      const img = await loadImage(layer.image.src);
      if (img) {
        g.save();
        g.globalAlpha = layer.image.opacity ?? 1;
        const buf = photoBuffer(img, { ...layer.image, x: 0, y: 0, w: W, h: H }, s);
        g.drawImage(buf, 0, 0);
        g.restore();
      }
    }
    if (layer.texture) drawTexture(g, layer.texture, layer.textureColor || '#FFFFFF', layer.textureOpacity ?? 0.1, W, H, s, layer.fill?.at);
  }

  function drawTexture(g, kind, color, opacity, W, H, s, at = { x: 0.5, y: 0.4 }) {
    g.save();
    g.globalAlpha = opacity;
    if (kind === 'grain' || kind === 'grit') {
      g.globalCompositeOperation = 'overlay';
      const pat = g.createPattern(texture(kind), 'repeat');
      if (kind === 'grit' && pat.setTransform && typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix().scale(Math.max(1, s * 1.4), Math.max(1, s * 1.4)));
      g.fillStyle = pat;
      g.fillRect(0, 0, W * s, H * s);
    } else if (kind === 'halftone') {
      g.fillStyle = color;
      const step = 22 * s;
      for (let y = 0; y < H * s; y += step) {
        for (let x = (Math.round(y / step) % 2) * step / 2; x < W * s; x += step) {
          const t = Math.max(0, 1 - Math.hypot(x / s - W, y / s - 0) / (W * 1.1));
          const r = step * 0.42 * t;
          if (r < 0.6) continue;
          g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        }
      }
    } else if (kind === 'rays') {
      const cx = W * (at?.x ?? 0.5) * s;
      const cy = H * (at?.y ?? 0.4) * s;
      g.fillStyle = color;
      for (let k = 0; k < 24; k += 1) {
        const a0 = (k / 24) * Math.PI * 2;
        g.beginPath(); g.moveTo(cx, cy);
        g.lineTo(cx + Math.cos(a0) * 2000 * s, cy + Math.sin(a0) * 2000 * s);
        g.lineTo(cx + Math.cos(a0 + 0.09) * 2000 * s, cy + Math.sin(a0 + 0.09) * 2000 * s);
        g.closePath(); g.fill();
      }
    } else if (kind === 'grid' || kind === 'lines' || kind === 'scan' || kind === 'dots') {
      const pat = g.createPattern(texture(kind, color), 'repeat');
      if (pat.setTransform && typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix().scale(s, s));
      g.fillStyle = pat;
      g.fillRect(0, 0, W * s, H * s);
    }
    g.restore();
  }

  // A shape's outline as a path (rect / round rect / circle / poly).
  function shapePath(g, layer, s) {
    const { x = 0, y = 0, w = 0, h = 0 } = layer;
    g.beginPath();
    if (layer.shape === 'circle') g.ellipse((x + w / 2) * s, (y + h / 2) * s, (w / 2) * s, (h / 2) * s, 0, 0, Math.PI * 2);
    else if (layer.shape === 'poly') (layer.points || []).forEach(([px, py], i) => (i ? g.lineTo(px * s, py * s) : g.moveTo(px * s, py * s)));
    else if (layer.radius && g.roundRect) g.roundRect(x * s, y * s, w * s, h * s, layer.radius * s);
    else g.rect(x * s, y * s, w * s, h * s);
    g.closePath();
  }
  // Inner shadow: clip to the shape, cast a shadow from a ring just outside it.
  function innerShadow(g, layer, s, inner) {
    g.save();
    shapePath(g, layer, s);
    g.clip();
    g.shadowColor = rgba(inner.color || '#000000', inner.alpha ?? 0.45);
    g.shadowBlur = (inner.blur || 24) * s;
    g.shadowOffsetX = (inner.x || 0) * s;
    g.shadowOffsetY = (inner.y || 0) * s;
    g.lineWidth = 200 * s;
    g.strokeStyle = '#000000';
    const { x = 0, y = 0, w = 0, h = 0 } = layer;
    if (layer.shape === 'circle') { g.beginPath(); g.ellipse((x + w / 2) * s, (y + h / 2) * s, (w / 2 + 100) * s, (h / 2 + 100) * s, 0, 0, Math.PI * 2); g.stroke(); } else g.strokeRect((x - 100) * s, (y - 100) * s, (w + 200) * s, (h + 200) * s);
    g.restore();
  }

  function drawShape(g, layer, W, H, s) {
    g.save();
    applyFx(g, { opacity: layer.opacity, ...(layer.fx || {}) }, s);
    if (layer.blend) g.globalCompositeOperation = layer.blend;
    const { x = 0, y = 0, w = 0, h = 0 } = layer;
    if (layer.shape === 'grain') {
      g.restore();
      drawTexture(g, layer.kind === 'grit' ? 'grit' : 'grain', '#FFFFFF', layer.opacity ?? 0.08, W, H, s);
      return;
    }
    if (layer.shape === 'texture') {
      g.restore();
      drawTexture(g, layer.texture || 'dots', layer.color || '#FFFFFF', layer.opacity ?? 0.1, W, H, s, layer.at);
      return;
    }
    if (layer.shape === 'gradient') {
      const dir = layer.dir || 'down';
      const grad = dir === 'right' ? g.createLinearGradient(x * s, 0, (x + w) * s, 0) : dir === 'left' ? g.createLinearGradient((x + w) * s, 0, x * s, 0) : dir === 'up' ? g.createLinearGradient(0, (y + h) * s, 0, y * s) : g.createLinearGradient(0, y * s, 0, (y + h) * s);
      (layer.stops || [[0, 0], [1, 0.9]]).forEach(([at, alpha]) => grad.addColorStop(at, rgba(layer.color, alpha)));
      g.fillStyle = grad;
      g.fillRect(x * s, y * s, w * s, h * s);
    } else if (layer.shape === 'vignette') {
      const cx = (W / 2) * s;
      const cy = (H * (layer.cy ?? 0.45)) * s;
      const grad = g.createRadialGradient(cx, cy, Math.min(W, H) * 0.32 * s, cx, cy, Math.hypot(W, H) * 0.62 * s);
      grad.addColorStop(0, rgba(layer.color || '#000000', 0));
      grad.addColorStop(1, rgba(layer.color || '#000000', 1));
      g.fillStyle = grad;
      g.fillRect(0, 0, W * s, H * s);
    } else if (layer.shape === 'leak') {
      // Light leak: warm film burn from one edge, screened in.
      g.globalCompositeOperation = 'screen';
      const blob = (bx, by, r, col, a) => {
        const grad = g.createRadialGradient(bx * s, by * s, 0, bx * s, by * s, r * s);
        grad.addColorStop(0, rgba(col, a));
        grad.addColorStop(0.45, rgba(col, a * 0.45));
        grad.addColorStop(1, rgba(col, 0));
        g.fillStyle = grad;
        g.fillRect((bx - r) * s, (by - r) * s, r * 2 * s, r * 2 * s);
      };
      blob(x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.6, layer.color || '#FFFFFF', 0.9);
      blob(x + w * 0.2, y + h * 0.8, Math.max(w, h) * 0.35, layer.color2 || layer.color || '#FFFFFF', 0.7);
    } else if (layer.shape === 'circle') {
      g.fillStyle = layer.color;
      shapePath(g, layer, s); g.fill();
    } else if (layer.shape === 'ring') {
      g.strokeStyle = layer.color; g.lineWidth = (layer.lineWidth || 8) * s;
      g.beginPath(); g.ellipse((x + w / 2) * s, (y + h / 2) * s, (w / 2) * s, (h / 2) * s, 0, 0, Math.PI * 2); g.stroke();
    } else if (layer.shape === 'arc') {
      // Gauge: a track and a value arc (value 0..1) on a semicircle, round caps.
      const cx = (x + w / 2) * s;
      const cy = (y + h) * s;
      const r = (Math.min(w / 2, h) - (layer.lineWidth || 40) / 2) * s;
      const a0 = Math.PI;
      g.lineCap = 'round';
      g.lineWidth = (layer.lineWidth || 40) * s;
      if (layer.track) { g.strokeStyle = layer.track; g.beginPath(); g.arc(cx, cy, r, a0, 2 * Math.PI); g.stroke(); }
      g.strokeStyle = layer.color;
      g.beginPath(); g.arc(cx, cy, r, a0, a0 + Math.PI * Math.max(0.01, Math.min(1, layer.value ?? 1))); g.stroke();
      if (layer.ticks) {
        g.lineWidth = 4 * s; g.lineCap = 'butt';
        g.strokeStyle = layer.track || layer.color;
        for (let k = 0; k <= layer.ticks; k += 1) {
          const t = a0 + (Math.PI * k) / layer.ticks;
          const r0 = r + (layer.lineWidth || 40) * 0.75 * s;
          g.beginPath(); g.moveTo(cx + Math.cos(t) * r0, cy + Math.sin(t) * r0); g.lineTo(cx + Math.cos(t) * (r0 + 18 * s), cy + Math.sin(t) * (r0 + 18 * s)); g.stroke();
        }
      }
    } else if (layer.shape === 'starburst') {
      const n = layer.points || 18;
      const cx = (x + w / 2) * s;
      const cy = (y + h / 2) * s;
      const ro = (Math.min(w, h) / 2) * s;
      const ri = ro * (layer.inner || 0.84);
      g.fillStyle = layer.color;
      g.beginPath();
      for (let k = 0; k < n * 2; k += 1) {
        const r = k % 2 ? ri : ro;
        const t = (Math.PI * k) / n - Math.PI / 2;
        if (k) g.lineTo(cx + Math.cos(t) * r, cy + Math.sin(t) * r); else g.moveTo(cx + Math.cos(t) * r, cy + Math.sin(t) * r);
      }
      g.closePath(); g.fill();
    } else if (layer.shape === 'sprockets') {
      // Film-strip holes along a band.
      const n = layer.count || Math.max(4, Math.round(w / 46));
      const hw = (w / n) * 0.5;
      g.fillStyle = layer.color;
      for (let k = 0; k < n; k += 1) {
        const hx = x + (w / n) * k + (w / n - hw) / 2;
        g.beginPath();
        if (g.roundRect) g.roundRect(hx * s, y * s, hw * s, h * s, 4 * s); else g.rect(hx * s, y * s, hw * s, h * s);
        g.fill();
      }
    } else if (layer.shape === 'perforation') {
      // Ticket tear line: a row (or column) of punched dots.
      const vertical = h > w;
      const len = vertical ? h : w;
      const r = (vertical ? w : h) / 2;
      const n = Math.max(3, Math.floor(len / (r * 3.2)));
      g.fillStyle = layer.color;
      for (let k = 0; k < n; k += 1) {
        const t = (len / n) * (k + 0.5);
        g.beginPath(); g.arc((vertical ? x + r : x + t) * s, (vertical ? y + t : y + r) * s, r * s, 0, Math.PI * 2); g.fill();
      }
    } else if (layer.shape === 'barcode') {
      // Decorative ticket barcode (seeded bars, never digits).
      const rnd = prng(layer.seed || 5);
      g.fillStyle = layer.color;
      for (let bx = x; bx < x + w;) {
        const bw = 3 + Math.floor(rnd() * 3) * 3;
        if (rnd() > 0.35) g.fillRect(bx * s, y * s, bw * s, h * s);
        bx += bw + 3;
      }
    } else if (layer.shape === 'poly') {
      g.fillStyle = layer.color;
      shapePath(g, layer, s); g.fill();
    } else if (layer.shape === 'quote') {
      // Two solid quote marks (drawn, so any font works).
      g.fillStyle = layer.color;
      const mark = (ox) => {
        const r = (h * 0.32);
        g.beginPath(); g.arc((ox + r) * s, (y + h - r) * s, r * s, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.moveTo((ox + r * 0.2) * s, (y + h - r) * s); g.quadraticCurveTo((ox + r * 0.1) * s, (y + h * 0.1) * s, (ox + r * 2) * s, y * s); g.lineTo((ox + r * 2) * s, (y + h * 0.18) * s); g.quadraticCurveTo((ox + r * 0.9) * s, (y + h * 0.3) * s, (ox + r * 1.4) * s, (y + h - r * 1.6) * s); g.closePath(); g.fill();
      };
      if (layer.flip) { g.translate((x + w / 2) * s, (y + h / 2) * s); g.rotate(Math.PI); g.translate(-(x + w / 2) * s, -(y + h / 2) * s); }
      mark(x);
      mark(x + w * 0.52);
    } else if (layer.shape === 'frame') {
      g.strokeStyle = layer.color; g.lineWidth = (layer.lineWidth || 6) * s;
      if (layer.radius && g.roundRect) { g.beginPath(); g.roundRect(x * s, y * s, w * s, h * s, layer.radius * s); g.stroke(); } else g.strokeRect(x * s, y * s, w * s, h * s);
    } else {
      g.fillStyle = layer.color;
      shapePath(g, layer, s); g.fill();
    }
    g.restore();
    if (layer.fx?.inner) innerShadow(g, layer, s, layer.fx.inner);
    if (layer.sheen) {
      // Foil sheen: a soft diagonal highlight clipped to the shape.
      g.save();
      shapePath(g, layer, s); g.clip();
      const grad = g.createLinearGradient(x * s, y * s, (x + w) * s, (y + h) * s);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.42, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5, `rgba(255,255,255,${layer.sheen})`);
      grad.addColorStop(0.58, 'rgba(255,255,255,0)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.globalCompositeOperation = 'screen';
      g.fillStyle = grad;
      g.fillRect(x * s, y * s, w * s, h * s);
      g.restore();
    }
  }

  // The photo, treated, in its own buffer (box size): crop, depth blur, tone,
  // halftone, gradient mask and shape mask, then composited with its fx.
  const bufferCache = new Map();
  function photoBuffer(img, layer, s) {
    const { x, y, w, h } = layer;
    const key = JSON.stringify([img.src || img.width, w, h, s, layer.focus, layer.zoom, layer.blur, layer.levels, layer.duotone, layer.tritone, layer.curve, layer.grayscale, layer.halftone, layer.fade, layer.mask, layer.points, layer.radius, layer.vignette, x, y, layer.flip, layer.safe, layer.keepOut, layer._avoid]);
    if (img.src && bufferCache.has(key)) return bufferCache.get(key);
    const bw = Math.max(1, Math.round(w * s));
    const bh = Math.max(1, Math.round(h * s));
    let buf = makeCanvas(bw, bh);
    const bg = buf.getContext('2d');
    bg.imageSmoothingQuality = 'high';
    const { sx, sy, sw, sh } = coverRect(img.width, img.height, w, h, layer.focus, layer.zoom || 1, photoOpts(layer, { x, y, w, h }));
    if (layer.flip) { bg.translate(bw, 0); bg.scale(-1, 1); }
    bg.drawImage(img, sx, sy, sw, sh, 0, 0, bw, bh);
    bg.setTransform(1, 0, 0, 1, 0, 0);
    if (layer.blur) buf = blurCanvas(buf, layer.blur * s);
    if (layer.levels) autoLevels(buf);
    const tone = layer.tritone || layer.duotone || (layer.grayscale ? ['#000000', '#FFFFFF'] : null);
    if (tone) toneMap(buf, tone, layer.curve || (layer.tritone ? 1.35 : 1.2));
    if (layer.vignette) {
      const vg = buf.getContext('2d');
      const grad = vg.createRadialGradient(bw / 2, bh * 0.42, Math.min(bw, bh) * 0.3, bw / 2, bh * 0.42, Math.hypot(bw, bh) * 0.6);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${layer.vignette})`);
      vg.fillStyle = grad;
      vg.fillRect(0, 0, bw, bh);
    }
    if (layer.halftone) buf = halftone(buf, Math.max(3, (layer.halftone.cell || 12) * s), layer.halftone.color || '#000000', layer.halftone.angle ?? 45);
    if (layer.fade) fadeMask(buf, layer.fade);
    if (layer.mask && !['rect', 'none'].includes(layer.mask)) {
      const mg = buf.getContext('2d');
      mg.save();
      mg.globalCompositeOperation = 'destination-in';
      mg.translate(-x * s, -y * s);
      maskPath(mg, layer, s);
      mg.fillStyle = '#000000';
      mg.fill();
      mg.restore();
    }
    if (img.src) {
      if (bufferCache.size > 80) bufferCache.delete(bufferCache.keys().next().value);
      bufferCache.set(key, buf);
    }
    return buf;
  }

  async function drawPhoto(g, layer, s, report) {
    const img = await loadImage(layer.src);
    if (!img) { report.missing.push(layer.src); return; }
    const { x, y, w, h } = layer;
    g.save();
    applyFx(g, layer.fx, s);
    if (layer.fit === 'contain') {
      const scale = Math.min(w / img.width, h / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      g.drawImage(img, (x + (w - dw) / 2) * s, (y + (h - dh) / 2) * s, dw * s, dh * s);
      g.restore();
      return;
    }
    g.drawImage(photoBuffer(img, layer, s), x * s, y * s);
    g.restore();
    reportPhoto(report, img, layer, { x, y, w, h }, layer.focus, layer.zoom, 'photo');
    if (layer.border) {
      g.save();
      g.strokeStyle = layer.border.color; g.lineWidth = layer.border.width * s;
      maskPath(g, layer, s); g.stroke();
      g.restore();
    }
  }

  // Frame break: the photo shown inside a frame, and its own cut-out drawn in
  // register on top so the subject's head / shoulders rise out of the frame.
  // The cut-out must be the photo's full-size mask (same aspect); otherwise the
  // cut-out is fitted into the frame as usual (never mis-registered).
  //   breakout: { photo, frame: {x,y,w,h}, lift (-0.3..0.4 of frame height above the top), spill (0..0.5 of frame width past the sides),
  //               border: {color, width}, shade (0..1 bottom darkening), tone props (duotone / tritone / grayscale / levels) }
  async function drawBreakout(g, layer, s, report) {
    const b = layer.breakout;
    const F = b.frame || { x: layer.x, y: layer.y, w: layer.w, h: layer.h };
    const [cut, ph] = await Promise.all([loadImage(layer.src), loadImage(b.photo)]);
    if (!ph) report.missing.push(b.photo);
    if (!cut) report.missing.push(layer.src);
    if (!cut || !ph) return;
    const trimmed = trim(cut);
    const box = trimmed.bounds;
    const registered = box && Math.abs(cut.width / cut.height - ph.width / ph.height) < 0.012;
    // The photo, cover-cropped (or registered to the subject), toned, in the frame.
    let sc = 1; let offX = F.x; let offY = F.y;
    if (registered) {
      const lift = Math.max(-0.3, Math.min(0.4, b.lift ?? 0.2));
      sc = (F.h * (1 + lift)) / box.h;
      sc = Math.min(sc, (F.w * 1.45) / box.w);
      sc = Math.max(sc, F.w / cut.width, F.h / cut.height);
      offX = F.x + F.w / 2 - (box.x + box.w / 2) * sc;
      offY = F.y - F.h * lift - box.y * sc;
      offX = Math.min(F.x, Math.max(F.x + F.w - cut.width * sc, offX));
      offY = Math.min(F.y, Math.max(F.y + F.h - cut.height * sc, offY));
    }
    const bw = Math.max(1, Math.round(F.w * s));
    const bh = Math.max(1, Math.round(F.h * s));
    let buf = makeCanvas(bw, bh);
    const bg = buf.getContext('2d');
    bg.imageSmoothingQuality = 'high';
    if (registered) {
      const k = ph.width / cut.width;
      bg.drawImage(ph, ((F.x - offX) / sc) * k, ((F.y - offY) / sc) * k, (F.w / sc) * k, (F.h / sc) * k, 0, 0, bw, bh);
    } else {
      const { sx, sy, sw, sh } = coverRect(ph.width, ph.height, F.w, F.h, b.focus, b.zoom || 1);
      bg.drawImage(ph, sx, sy, sw, sh, 0, 0, bw, bh);
      reportPhoto(report, ph, { src: b.photo }, F, b.focus, b.zoom, 'breakout');
      // Not in register: the photo becomes a soft field, so the subject never doubles.
      buf = blurCanvas(buf, 18 * s);
    }
    const bgx = buf.getContext('2d');
    if (b.levels) autoLevels(buf);
    const tone = b.tritone || b.duotone || (b.grayscale ? ['#000000', '#FFFFFF'] : null);
    if (tone) toneMap(buf, tone, b.curve || 1.2);
    if (b.shade) {
      const grad = bgx.createLinearGradient(0, 0, 0, bh);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.8, b.shade)})`);
      bgx.fillStyle = grad;
      bgx.fillRect(0, 0, bw, bh);
    }
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.4)';
    g.shadowBlur = 40 * s;
    g.shadowOffsetY = 16 * s;
    g.drawImage(buf, F.x * s, F.y * s);
    g.restore();
    if (b.border?.width) {
      g.save();
      g.strokeStyle = b.border.color || '#FFFFFF';
      g.lineWidth = b.border.width * s;
      g.strokeRect((F.x + b.border.width / 2) * s, (F.y + b.border.width / 2) * s, (F.w - b.border.width) * s, (F.h - b.border.width) * s);
      g.restore();
    }
    // The subject, in register: only what lies outside the frame is new.
    let dx; let dy; let dw; let dh;
    if (registered) {
      dx = offX + box.x * sc; dy = offY + box.y * sc; dw = box.w * sc; dh = box.h * sc;
    } else {
      const fit = Math.min((F.h * 1.15) / trimmed.height, (F.w * 1.1) / trimmed.width);
      dw = trimmed.width * fit; dh = trimmed.height * fit; dx = F.x + (F.w - dw) / 2; dy = F.y + F.h - dh;
    }
    const cw = Math.max(1, Math.round(dw * s));
    const ch = Math.max(1, Math.round(dh * s));
    const src = makeCanvas(cw, ch);
    const sg = src.getContext('2d');
    sg.imageSmoothingQuality = 'high';
    sg.drawImage(trimmed, 0, 0, cw, ch);
    g.save();
    g.beginPath();
    const spill = Math.max(0, Math.min(0.5, b.spill ?? 0.35));
    g.rect((F.x - F.w * spill) * s, 0, F.w * (1 + spill * 2) * s, (F.y + F.h) * s);
    g.clip();
    g.save();
    applyFx(g, layer.fx, s);
    g.drawImage(src, dx * s, dy * s);
    g.restore();
    if (layer.rim) {
      g.globalCompositeOperation = 'screen';
      g.drawImage(rimLight(src, layer.rim.color || '#FFFFFF', Math.max(1.5, (layer.rim.width || 5) * s), layer.rim.angle, layer.rim.alpha ?? 0.85), dx * s, dy * s);
    }
    g.restore();
    report.cutouts = (report.cutouts || []).concat([{ x: dx, y: dy, w: dw, h: dh, registered: Boolean(registered) }]);
  }

  async function drawCutout(g, layer, s, report) {
    if (layer.breakout?.photo) return drawBreakout(g, layer, s, report);
    const img = await loadImage(layer.src);
    if (!img) { report.missing.push(layer.src); return; }
    // Trim to the subject's own box, then fit the box (anchored bottom).
    const trimmed = trim(img);
    const { x, y, w, h } = layer;
    // maxW lets a wide subject (a swing, a stretch) grow past its box width.
    // gen5 bleed (the board's stats posts): a full-length figure is set larger
    // than its box, head at the box top and legs past the canvas foot, so the
    // head and torso fill the post. A tight (half-body) cut-out fits as before.
    // A bust or half-body cut-out (cut by its photo's frame) sits on the canvas
    // foot so its straight edge is the canvas edge, never a line mid-post.
    const aspect = trimmed.height / Math.max(1, trimmed.width);
    const full = aspect > 1.7;
    const bleed = layer.bleed ? (full ? 1.5 : aspect > 1.25 ? 1.0 : 0.95) : 1;
    // A figure set to one side is never wider than the canvas (else its far
    // side, often the face, runs off the edge).
    const sided = layer.align === 'left' || layer.align === 'right';
    const maxW = sided ? Math.min(layer.maxW || w, report.size?.w || Infinity) : (layer.maxW || w);
    const scale = Math.min((h * bleed) / trimmed.height, maxW / trimmed.width);
    const dw = trimmed.width * scale;
    const dh = trimmed.height * scale;
    let dx = layer.align === 'left' ? x : layer.align === 'right' ? x + w - dw : x + (w - dw) / 2;
    let dy = layer.bleed ? (full ? y : y + h - dh) : layer.anchor === 'center' ? y + (h - dh) / 2 : layer.anchor === 'top' ? y : y + h - dh;
    // Work at the drawn size (sharp, and the rim width is in canvas px).
    const cw = Math.max(1, Math.round(dw * s));
    const ch = Math.max(1, Math.round(dh * s));
    let src = makeCanvas(cw, ch);
    const sg = src.getContext('2d');
    sg.imageSmoothingQuality = 'high';
    if (layer.flip) { sg.translate(cw, 0); sg.scale(-1, 1); }
    sg.drawImage(trimmed, 0, 0, cw, ch);
    if (layer.levels) autoLevels(src);
    if (layer.duotone || layer.tritone) toneMap(src, layer.tritone || layer.duotone, layer.curve || 1.25);
    if (layer.fade) fadeMask(src, layer.fade);
    // render() may move the figure so its head and face stay clear of the
    // numbers behind it and the text over it (layer._move, a second pass).
    if (layer._move) { dx += layer._move.x; dy += layer._move.y; }
    const head = headZone(src, s);
    if (layer.sticker) {
      // Die-cut sticker edge: the silhouette grown in 24 directions, filled.
      const sw = Math.max(1, (layer.sticker.width || 14) * s);
      const edge = makeCanvas(cw + sw * 2 + 2, ch + sw * 2 + 2);
      const eg = edge.getContext('2d');
      for (let k = 0; k < 24; k += 1) eg.drawImage(src, sw + Math.cos((k / 24) * Math.PI * 2) * sw, sw + Math.sin((k / 24) * Math.PI * 2) * sw);
      eg.globalCompositeOperation = 'source-in';
      eg.fillStyle = layer.sticker.color || '#FFFFFF';
      eg.fillRect(0, 0, edge.width, edge.height);
      g.save();
      applyFx(g, layer.fx, s);
      g.drawImage(edge, dx * s - sw, dy * s - sw);
      g.restore();
    }
    g.save();
    applyFx(g, layer.sticker ? { ...(layer.fx || {}), shadow: null } : layer.fx, s);
    g.drawImage(src, dx * s, dy * s);
    g.restore();
    if (layer.rim) {
      g.save();
      g.globalCompositeOperation = 'screen';
      g.drawImage(rimLight(src, layer.rim.color || '#FFFFFF', Math.max(1.5, (layer.rim.width || 5) * s), layer.rim.angle, layer.rim.alpha ?? 0.85), dx * s, dy * s);
      g.restore();
    }
    report.cutouts = (report.cutouts || []).concat([{ x: dx, y: dy, w: dw, h: dh, head: head ? { x: dx + head.x, y: dy + head.y, w: head.w, h: head.h } : null, moved: layer._move || null, at: report.items.length, layer: report.layerIndex }]);
    src = null;
  }

  // The head (and face) of a cut-out figure, in scene units relative to the
  // drawn figure: the top of the first solid band of the silhouette (a raised
  // arm, club or bat above it is too thin to count), about a head tall, across
  // the columns around the band's peak. null when there is no clear figure.
  function headZone(canvas, s) {
    let data;
    try { data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; } catch (error) { return null; }
    const cw = canvas.width;
    const ch = canvas.height;
    const step = Math.max(1, Math.round(Math.max(cw, ch) / 320));
    const solid = (xx, yy) => data[(yy * cw + xx) * 4 + 3] > 96;
    const rows = [];
    for (let yy = 0; yy < ch; yy += step) {
      let n = 0;
      for (let xx = 0; xx < cw; xx += step) if (solid(xx, yy)) n += 1;
      rows.push(n * step);
    }
    const widest = Math.max(...rows);
    if (widest < 4) return null;
    const firstRow = rows.findIndex(n => n >= 0.16 * widest);
    if (firstRow < 0) return null;
    const top = firstRow * step;
    const rest = ch - top;
    // About a head tall: a full figure's head is short, a bust's is large.
    const bh = Math.max(step * 2, Math.min(0.34 * rest, 0.45 * widest));
    const cols = new Array(Math.ceil(cw / step)).fill(0);
    for (let yy = top; yy < Math.min(ch, top + bh); yy += step) {
      for (let xx = 0, k = 0; xx < cw; xx += step, k += 1) if (solid(xx, yy)) cols[k] += 1;
    }
    const peak = Math.max(...cols);
    if (!peak) return null;
    const at = cols.indexOf(peak);
    let a = at; let b = at;
    while (a > 0 && cols[a - 1] >= peak * 0.4) a -= 1;
    while (b < cols.length - 1 && cols[b + 1] >= peak * 0.4) b += 1;
    const x0 = a * step; const x1 = Math.min(cw, (b + 1) * step);
    const padX = (x1 - x0) * 0.06;
    return { x: (x0 - padX) / s, y: top / s, w: (x1 - x0 + padX * 2) / s, h: bh / s };
  }
  const boxesMeet = (a, b, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  // After a first pass: where a cut-out's head sits under a number drawn
  // behind it, or its face under text drawn over it, the smallest move of the
  // figure (down, sideways, or both) that clears them, keeping the head on the
  // design and most of the figure in frame. When no move clears a number, the
  // number is set smaller, above the head. null = nothing to change.
  const faceOf = h => ({ x: h.x + h.w * 0.15, y: h.y + h.h * 0.2, w: h.w * 0.7, h: h.h * 0.7 });
  function planHeadroom(scene, report) {
    const W = scene.size?.w || 1080;
    const H = scene.size?.h || 1350;
    const GAP = 14;
    const items = report.items || [];
    const moves = {};
    const shrink = {};
    (report.cutouts || []).forEach(cut => {
      if (!cut.head || cut.layer == null) return;
      const nums = items.slice(0, cut.at).filter(i => i.type === 'number' && i.box && i.layer != null);
      const over = items.slice(cut.at).filter(i => i.box && i.box.w > 1 && i.box.h > 1 && ['text', 'pill', 'number'].includes(i.type));
      // The head fully on the canvas, and at least 85% of the figure's width.
      const headIn = (mx, my) => {
        const head = { ...cut.head, x: cut.head.x + mx, y: cut.head.y + my };
        if (head.x < 0 || head.x + head.w > W || head.y < 0 || head.y + head.h * 0.8 > H - SAFE * 0.5) return false;
        return Math.min(W, cut.x + mx + cut.w) - Math.max(0, cut.x + mx) >= cut.w * 0.85;
      };
      const fits = (mx, my, withNums = true) => {
        const head = { ...cut.head, x: cut.head.x + mx, y: cut.head.y + my };
        if (!headIn(mx, my)) return false;
        // gen5: a board number may sit behind the head (n.overlap of its foot).
        if (withNums && nums.some(n => boxesMeet(head, n.overlap ? { ...n.box, h: n.box.h * (1 - n.overlap) } : n.box, n.overlap ? 0 : GAP))) return false;
        const face = faceOf(head);
        return !over.some(i => boxesMeet(face, i.box, 4));
      };
      if (fits(0, 0)) return;
      // Side moves are capped (a quarter of the figure) so the face never
      // slides off the edge; down moves up to half the figure; up moves only
      // when the head sits too low on the canvas.
      const tries = [];
      for (let iy = cut.head.y + cut.head.h * 0.8 > H - SAFE * 0.5 ? -8 : 0; iy <= 20; iy += 1) {
        for (let ix = -10; ix <= 10; ix += 1) tries.push({ x: (ix / 40) * cut.w, y: (iy / 40) * cut.h, cost: Math.abs(iy / 40) * cut.h * (iy < 0 ? 3 : 1) + Math.abs(ix / 40) * cut.w * 1.3 });
      }
      tries.sort((p, q) => p.cost - q.cost);
      let best = tries.find(t => fits(t.x, t.y));
      if (!best) {
        // No move clears the numbers: the lowest spot where the face stays
        // clear (the most room above the head), then the numbers it still
        // meets are set smaller, above the head. Failing that, the smallest
        // move that keeps the head on the canvas.
        const open = tries.filter(t => fits(t.x, t.y, false));
        best = open.length ? open.reduce((p, q) => (q.y > p.y || (q.y === p.y && Math.abs(q.x) < Math.abs(p.x)) ? q : p))
          : tries.find(t => headIn(t.x, t.y)) || { x: 0, y: 0 };
        const head = { ...cut.head, x: cut.head.x + best.x, y: cut.head.y + best.y };
        nums.filter(n => boxesMeet(head, n.box, GAP)).forEach(n => {
          const room = head.y - GAP - n.top;
          if (room >= n.box.h * 0.35) shrink[n.layer] = Math.min(shrink[n.layer] ?? Infinity, room);
        });
      }
      if (best.x || best.y) moves[cut.layer] = { x: Math.round(best.x), y: Math.round(best.y) };
    });
    if (!Object.keys(moves).length && !Object.keys(shrink).length) return null;
    return {
      ...scene,
      layers: scene.layers.map((layer, i) => (moves[i] ? { ...layer, _move: moves[i] }
        : shrink[i] != null ? { ...layer, h: Math.max(40, Math.round(shrink[i])), valign: 'top', _shrunk: true } : layer)),
    };
  }

  const trimCache = new WeakMap();
  function trim(img) {
    if (trimCache.has(img)) return trimCache.get(img);
    const c = makeCanvas(img.width, img.height);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    let out = c;
    try {
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let minX = c.width; let minY = c.height; let maxX = 0; let maxY = 0;
      for (let yy = 0; yy < c.height; yy += 2) {
        for (let xx = 0; xx < c.width; xx += 2) {
          if (d[(yy * c.width + xx) * 4 + 3] > 24) {
            if (xx < minX) minX = xx; if (xx > maxX) maxX = xx;
            if (yy < minY) minY = yy; if (yy > maxY) maxY = yy;
          }
        }
      }
      if (maxX > minX && maxY > minY) {
        out = makeCanvas(maxX - minX + 2, maxY - minY + 2);
        out.getContext('2d').drawImage(c, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
        out.bounds = { x: minX, y: minY, w: out.width, h: out.height, iw: c.width, ih: c.height };
      }
    } catch (error) { /* cross-origin: draw as is */ }
    trimCache.set(img, out);
    return out;
  }

  async function drawLogo(g, layer, s, report) {
    const img = await loadImage(layer.src);
    if (!img) { report.missing.push(layer.src); return; }
    const { x, y, w, h } = layer;
    const scale = Math.min(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    g.save();
    applyFx(g, layer.fx, s);
    let src = img;
    if (layer.mono) {
      const c = makeCanvas(img.width, img.height);
      const cg = c.getContext('2d');
      cg.drawImage(img, 0, 0);
      cg.globalCompositeOperation = 'source-in';
      cg.fillStyle = layer.mono;
      cg.fillRect(0, 0, c.width, c.height);
      src = c;
    }
    const lx = layer.align === 'left' ? x : layer.align === 'right' ? x + w - dw : x + (w - dw) / 2;
    g.drawImage(src, lx * s, (y + (h - dh) / 2) * s, dw * s, dh * s);
    g.restore();
  }

  // Text that must read: headline, quote, kicker, body, name, label.
  const GUARD_ROLES = new Set(['headline', 'highlight', 'quote', 'kicker', 'body', 'name', 'label']);

  function drawText(g, layer, s, report) {
    if (!clean(layer.text)) return;
    // Boxed text is an ES pill stack: solid, straight, one colour (pillStyle).
    if (layer.box) layer = pillStyle(layer);
    const fit = fitText(g, layer);
    const { vm } = fit;
    const block = vm.height(fit.lines.length, fit.lines);
    const firstBase = vm.firstOf(fit.lines);
    let y0 = layer.y;
    if (layer.valign === 'bottom') y0 = layer.y + layer.h - block;
    else if (layer.valign === 'middle') y0 = layer.y + (layer.h - block) / 2;
    const key = w => w.replace(/[^\w$%'-]/g, '').replace(/^'+|'+$/g, '').toUpperCase();
    const hl = new Set((layer.highlight?.words || []).flatMap(w => words(w)).map(key).filter(Boolean));
    const weight = vm.box ? undefined : layer.weight;
    g.font = fontString(vm.font, fit.size, weight);
    setTracking(g, fit.track);
    const placed = fit.lines.map((line, i) => {
      const width = textW(g, line, fit.track);
      const mark = layer.quoteMarks && vm.box && layer.align !== 'center' ? vm.box.h : 0;
      const shift = vm.box ? staggerAt(layer, i, vm.cap) * (layer.align === 'right' ? -1 : layer.align === 'center' ? 0.5 : 1) : 0;
      let lx;
      if (vm.box) {
        // Pill rows: the editor's left / right padding around the words.
        const boxW = width + vm.box.padLeft + vm.box.padRight;
        lx = layer.align === 'center' ? layer.x + (layer.w - boxW) / 2 + vm.box.padLeft : layer.align === 'right' ? layer.x + layer.w - width - vm.box.padRight - mark : layer.x + vm.box.padLeft + mark;
      } else lx = layer.align === 'center' ? layer.x + (layer.w - width) / 2 : layer.align === 'right' ? layer.x + layer.w - width : layer.x;
      return { line, width, lx: lx + shift, base: y0 + firstBase + i * vm.step };
    });
    const minX = Math.min(...placed.map(p => p.lx));
    const maxX = Math.max(...placed.map(p => p.lx + p.width));
    const inkBox = { x: minX, y: y0 + (vm.box ? vm.box.padY : 0), w: maxX - minX, h: Math.max(1, block - (vm.box ? vm.box.padY * 2 : 0)) };
    // Contrast guard: over a busy or low-contrast area, lay a feathered scrim
    // under the words (text protection), never change the copy or palette.
    const decorative = (layer.fx?.opacity ?? 1) < 0.6 || layer.guard === false || Boolean(layer.knockout);
    let stats = sampleStats(g, inkBox.x, inkBox.y, inkBox.w, inkBox.h, s);
    let guarded = '';
    // Pill text follows the editor's pair rule (mist when it reads, else white / black).
    let color = vm.box ? pillInk(layer.box.color, layer.color, report.palette || {}) : layer.color;
    if (stats && !vm.box && !decorative && GUARD_ROLES.has(layer.role)) {
      const worst = Math.min(...stats.cols.map(c => contrast(layer.color, c)));
      const need = fit.size >= 60 ? 3 : 4.5;
      const pal = report.palette || {};
      if (worst < need && stats.busy <= 0.05) {
        // Flat field: swap to the closest palette ink that reads (team dark first).
        const pool = [pal.bg, pal.ink, pal.paperInk, pal.accent, ES.ink, '#FFFFFF', '#000000'].filter(Boolean).map(normHex);
        color = pool.find(c => contrast(c, stats.mean) >= need) || pool.sort((a, b) => contrast(b, stats.mean) - contrast(a, stats.mean))[0];
        guarded = 'recolor';
      } else if (worst < need && (stats.busy > 0.05 || contrast(layer.color, stats.mean) < need)) {
        const options = [report.palette?.deep || '#000000', '#000000', report.palette?.paper || '#FFFFFF'];
        const col = layer.scrim || options.sort((a, b) => contrast(layer.color, b) - contrast(layer.color, a))[0];
        const alpha = Math.min(0.8, 0.42 + stats.busy * 1.6 + (need - worst) * 0.06);
        const pad = Math.max(24, fit.size * 0.45);
        // A feathered block: a rounded rect blurred in its own buffer.
        const bw = (inkBox.w + pad * 2.4) * s;
        const bh = (inkBox.h + pad * 2) * s;
        const feather = makeCanvas(bw, bh);
        const fg = feather.getContext('2d');
        fg.fillStyle = rgba(col, 1);
        fg.beginPath();
        if (fg.roundRect) fg.roundRect(pad * 0.6 * s, pad * 0.5 * s, (inkBox.w + pad * 1.2) * s, (inkBox.h + pad) * s, pad * s); else fg.rect(pad * 0.6 * s, pad * 0.5 * s, (inkBox.w + pad * 1.2) * s, (inkBox.h + pad) * s);
        fg.fill();
        g.save();
        g.globalAlpha = alpha;
        g.drawImage(blurCanvas(feather, pad * 0.55 * s), (inkBox.x - pad * 1.2) * s, (inkBox.y - pad) * s);
        g.restore();
        guarded = 'scrim';
        stats = sampleStats(g, inkBox.x, inkBox.y, inkBox.w, inkBox.h, s) || stats;
      }
    }
    g.save();
    applyFx(g, { ...(layer.fx || {}), shadow: null, glow: null }, s);
    g.font = fontString(vm.font, fit.size * s, weight);
    setTracking(g, fit.track * s);
    g.textBaseline = 'alphabetic';
    // Highlight boxes (ES pills): one solid, sharp box per line in one colour,
    // the editor's padding, rows touching (the next row covers the bottom
    // padding of the one above, never its letters).
    const rows = [];
    if (vm.box) {
      g.fillStyle = layer.box.color;
      placed.forEach(p => {
        const row = { x: p.lx - vm.box.padLeft, y: p.base - vm.box.baseline, w: p.width + vm.box.padLeft + vm.box.padRight, h: vm.box.h };
        rows.push(row);
        g.fillRect(row.x * s, row.y * s, row.w * s, row.h * s);
      });
      // gen5 board quote squares (2335:1418): 65% black, the size of a box
      // line, before the first line and after the last.
      if (layer.quoteMarks && placed.length) {
        const side = vm.box.h;
        const mark = (x, y, glyph) => {
          g.save();
          g.fillStyle = 'rgba(0,0,0,0.65)';
          g.fillRect(x * s, y * s, side * s, side * s);
          // The glyph stays inside its square (touching pill rows sit right above it).
          g.beginPath();
          g.rect(x * s, y * s, side * s, side * s);
          g.clip();
          g.fillStyle = '#FFFFFF';
          g.font = fontString('display', side * 2.1 * s);
          setTracking(g, 0);
          g.textAlign = 'center';
          g.textBaseline = 'alphabetic';
          g.fillText(glyph, (x + side / 2) * s, (y + side * 1.38) * s);
          g.restore();
        };
        const a = placed[0];
        const z = placed[placed.length - 1];
        mark(a.lx - vm.box.padLeft - side, a.base - vm.box.baseline, '\u201C');
        mark(z.lx + z.width + vm.box.padRight, z.base - vm.box.baseline, '\u201D');
      }
    }
    const paint = (fillFor) => placed.forEach(p => {
      let cursor = p.lx;
      p.line.split(' ').forEach((word, k) => {
        const piece = k ? ` ${word}` : word;
        g.fillStyle = fillFor(word);
        g.fillText(piece, cursor * s, p.base * s);
        cursor += g.measureText(piece).width / s;
      });
    });
    const fillFor = word => (!vm.box && hl.has(key(word)) && (!guarded || guarded === 'scrim') ? layer.highlight.color : color);
    const glow = layer.fx?.glow;
    const shadow = layer.fx?.shadow;
    if (glow) {
      // Neon: a wide bloom, a tight halo, then the hot core on top.
      [[glow.blur || 40, (glow.alpha ?? 0.8) * 0.7], [(glow.blur || 40) * 0.3, glow.alpha ?? 0.8]].forEach(([blur, alpha]) => {
        g.save();
        g.shadowColor = rgba(glow.color || layer.color, alpha);
        g.shadowBlur = blur * s;
        paint(fillFor);
        g.restore();
      });
    } else if (shadow) {
      g.save();
      g.shadowColor = rgba(shadow.color || '#000000', shadow.alpha ?? 0.5);
      g.shadowBlur = (shadow.blur || 20) * s;
      g.shadowOffsetX = (shadow.x || 0) * s;
      g.shadowOffsetY = (shadow.y || 0) * s;
      paint(fillFor);
      g.restore();
    }
    const koImg = layer.knockout?.src ? loaded.get(layer.knockout.src) : null;
    if (koImg) {
      // Photo in type: the glyphs become a window onto the photo.
      const cv = g.canvas;
      const buf = makeCanvas(cv.width, cv.height);
      const bg = buf.getContext('2d');
      bg.setTransform(g.getTransform ? g.getTransform() : new DOMMatrix());
      bg.font = g.font;
      setTracking(bg, fit.track * s);
      bg.textBaseline = 'alphabetic';
      placed.forEach(p => { bg.fillStyle = '#FFFFFF'; bg.fillText(p.line, p.lx * s, p.base * s); });
      bg.setTransform(1, 0, 0, 1, 0, 0);
      bg.globalCompositeOperation = 'source-in';
      const box = { x: minX, y: y0, w: Math.max(1, maxX - minX), h: block };
      bg.drawImage(photoBuffer(koImg, { ...layer.knockout, ...box, mask: 'rect' }, s), box.x * s, box.y * s);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(buf, 0, 0);
    } else paint(glow && layer.core ? () => layer.core : fillFor);
    g.restore();
    const under = stats?.mean || '';
    const worstC = stats ? Math.min(...stats.cols.map(c => contrast(color, c))) : 0;
    report.items.push({
      type: 'text', role: layer.role, size: fit.size, lines: fit.lines.length, overflow: fit.overflow, contrast: vm.box ? contrast(color, layer.box.color) : under ? contrast(color, under) : 0, worst: vm.box ? 0 : worstC, busy: stats?.busy || 0, guarded, box: { x: minX, y: y0, w: maxX - minX, h: block },
      ...(vm.box ? { pill: { font: fontString(vm.font, fit.size, weight), tracking: fit.track, ink: color, bg: layer.box.color, padLeft: vm.box.padLeft, padRight: vm.box.padRight, rows, text: fit.lines } } : {}),
    });
  }

  // A single ES pill (kicker, label, name tag, swipe): the editor's Cover pill
  // scaled to the layer's height. Acumin Black 900, uppercase, no tracking,
  // type at 130/122 of the pill height, the editor's side padding, the cap
  // height centred, a sharp solid box; no tilt, shadow or glow. When the words
  // are wider than maxW the type shrinks inside the same pill (as drawPills).
  function drawPill(g, layer, s, report) {
    if (!clean(layer.text)) return;
    layer = pillStyle(layer);
    const text = layer.text;
    const h = layer.h || 52;
    const nominal = h / PILL.heightRatio;
    const padLeft = nominal * PILL.padLeftRatio;
    const padRight = nominal * PILL.padRightRatio;
    let size = nominal;
    const track = sz => autoTracking('pill', sz);
    g.save();
    applyFx(g, layer.fx, s);
    g.font = fontString('pill', size);
    setTracking(g, track(size));
    let width = textW(g, text, track(size));
    while (layer.maxW && width + padLeft + padRight > layer.maxW && size > 14) {
      size -= 1;
      g.font = fontString('pill', size);
      setTracking(g, track(size));
      width = textW(g, text, track(size));
    }
    const cap = capRatio(g, 'pill') * size;
    const topPad = Math.max(0, Math.round((h - cap) * 0.5));
    const baseline = Math.min(topPad + cap, h - 2);
    const w = width + padLeft + padRight;
    const x = layer.align === 'right' ? layer.x + (layer.maxW || w) - w : layer.align === 'center' ? layer.x + ((layer.maxW || w) - w) / 2 : layer.x;
    g.fillStyle = layer.bg;
    g.fillRect(x * s, layer.y * s, w * s, h * s);
    g.font = fontString('pill', size * s);
    setTracking(g, track(size) * s);
    // The editor's pair rule: the mist when it reads (>= 2.4:1), else white / black.
    const ink = pillInk(layer.bg, layer.color, report.palette || {});
    g.fillStyle = ink;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillText(text, (x + padLeft) * s, (layer.y + baseline) * s);
    g.restore();
    report.items.push({
      type: 'pill', role: layer.role, size, overflow: false, contrast: contrast(ink, layer.bg), box: { x, y: layer.y, w, h },
      pill: { font: fontString('pill', size), tracking: track(size), ink, bg: layer.bg, padLeft, padRight, rows: [{ x, y: layer.y, w, h }], text: [text] },
    });
  }

  function drawNumber(g, layer, s, report) {
    const value = clean(layer.value);
    if (!value) return;
    const prefix = clean(layer.prefix);
    const suffix = clean(layer.suffix);
    const label = clean(layer.label);
    const labelSize = label ? (layer.labelSize || 40) : 0;
    const labelGap = label ? labelSize * 0.5 : 0;
    const labelCap = label ? labelSize * 0.72 : 0;
    const avail = layer.h - labelCap - labelGap;
    const ratio = capRatio(g, 'display');
    let size = Math.min(layer.size || 400, avail / ratio);
    // gen5: the board sets a "+" at full size ("1000+"); other units half size.
    const us = layer.unitScale || (suffix === '+' && layer.board ? 1 : 0.5);
    const measure = sz => {
      g.font = fontString('display', sz);
      const tr = autoTracking('display', sz);
      setTracking(g, tr);
      const main = textW(g, value, tr);
      g.font = fontString('display', sz * 0.5);
      setTracking(g, autoTracking('display', sz * 0.5));
      const pre = prefix ? textW(g, prefix, autoTracking('display', sz * 0.5)) + sz * 0.03 : 0;
      g.font = fontString('display', sz * us);
      const suf = suffix ? textW(g, suffix, autoTracking('display', sz * us)) + sz * 0.035 : 0;
      return { main, pre, suf, total: main + pre + suf };
    };
    let m = measure(size);
    while (m.total > layer.w && size > 30) { size *= 0.96; m = measure(size); }
    const capH = size * ratio;
    const block = capH + labelGap + labelCap;
    const top = layer.valign === 'top' ? layer.y : layer.valign === 'bottom' ? layer.y + layer.h - block : layer.y + (layer.h - block) / 2;
    const x0 = layer.align === 'center' ? layer.x + (layer.w - m.total) / 2 : layer.align === 'right' ? layer.x + layer.w - m.total : layer.x;
    const base = top + capH;
    // Contrast guard for numbers (same rule as text): on a flat field where the
    // figure reads under 3:1 (e.g. after a palette flip), swap to the closest
    // palette ink that reads. Busy photos and decorative numbers are left alone.
    const decorative = (layer.fx?.opacity ?? 1) < 0.6 || layer.guard === false;
    const nStats = decorative ? null : sampleStats(g, x0, top, m.total, capH, s);
    if (nStats && nStats.busy <= 0.05 && Math.min(...nStats.cols.map(c => contrast(layer.color, c))) < 3) {
      const pal = report.palette || {};
      const pool = [pal.bg, pal.ink, pal.paperInk, pal.accent, ES.ink, '#FFFFFF', '#000000'].filter(Boolean).map(normHex);
      const numColor = pool.find(c => contrast(c, nStats.mean) >= 3) || pool.sort((a, b) => contrast(b, nStats.mean) - contrast(a, nStats.mean))[0];
      layer = { ...layer, color: numColor, unitColor: layer.unitColor && contrast(layer.unitColor, nStats.mean) >= 3 ? layer.unitColor : numColor };
    }
    g.save();
    applyFx(g, layer.fx, s);
    g.textBaseline = 'alphabetic';
    // Units: half size, cap-top aligned with the figure (the money / % look).
    const unitBase = top + size * 0.5 * ratio;
    if (prefix) {
      g.font = fontString('display', size * 0.5 * s);
      setTracking(g, autoTracking('display', size * 0.5) * s);
      g.fillStyle = layer.unitColor || layer.color;
      g.fillText(prefix, x0 * s, unitBase * s);
    }
    g.font = fontString('display', size * s);
    setTracking(g, autoTracking('display', size) * s);
    g.fillStyle = layer.color;
    g.fillText(value, (x0 + m.pre) * s, base * s);
    if (suffix) {
      g.font = fontString('display', size * us * s);
      setTracking(g, autoTracking('display', size * us) * s);
      g.fillStyle = layer.unitColor || layer.color;
      g.fillText(suffix, (x0 + m.pre + m.main + size * 0.035) * s, (us >= 1 ? base : top + size * us * ratio) * s);
    }
    g.restore();
    if (label) {
      drawText(g, { type: 'text', role: 'label', text: label, x: layer.x, y: base + labelGap, w: layer.w, h: labelCap * 2 + labelSize * 0.5, font: 'condensed', size: labelSize, minSize: Math.min(labelSize, 22), maxLines: 2, lineHeight: 1.05, color: layer.labelColor || layer.color, align: layer.align, valign: 'top', guard: layer.guard }, s, report);
    }
    report.items.push({ type: 'number', role: 'number', size, overflow: m.total > layer.w + 1, contrast: 0, box: { x: x0, y: top, w: m.total, h: capH }, layer: report.layerIndex, top: layer.y, overlap: Math.max(0, Math.min(0.45, Number(layer.overlap) || 0)) });
  }

  function drawChart(g, layer, s, report) {
    if (layer.chart === 'units') {
      const n = Math.max(1, Math.min(200, Number(layer.count) || 0));
      const cols = layer.unit === 'card' ? (n > 120 ? 15 : 10) : (n > 60 ? 20 : n > 30 ? 10 : 8);
      const rows = Math.ceil(n / cols);
      const gap = 8;
      let cw = (layer.w - gap * (cols - 1)) / cols;
      const aspect = layer.unit === 'card' ? 0.62 : 1;
      let ch = cw * aspect;
      if (rows * ch + (rows - 1) * gap > layer.h) {
        ch = (layer.h - gap * (rows - 1)) / rows;
        cw = ch / aspect;
      }
      const totalW = cols * cw + (cols - 1) * gap;
      const x0 = layer.x + (layer.w - totalW) / 2;
      g.save();
      for (let i = 0; i < n; i += 1) {
        const cx = x0 + (i % cols) * (cw + gap);
        const cy = layer.y + Math.floor(i / cols) * (ch + gap);
        g.fillStyle = layer.color;
        if (layer.unit === 'card') {
          g.beginPath();
          if (g.roundRect) g.roundRect(cx * s, cy * s, cw * s, ch * s, 3 * s); else g.rect(cx * s, cy * s, cw * s, ch * s);
          g.fill();
          // A tour card: a darker stripe and a chip, so 100 reads as 100 cards.
          g.fillStyle = rgba('#000000', 0.22);
          g.fillRect(cx * s, (cy + ch * 0.2) * s, cw * s, ch * 0.16 * s);
          g.fillStyle = rgba('#FFFFFF', 0.55);
          g.fillRect((cx + cw * 0.1) * s, (cy + ch * 0.52) * s, cw * 0.18 * s, ch * 0.24 * s);
        } else {
          g.beginPath(); g.arc((cx + cw / 2) * s, (cy + ch / 2) * s, (Math.min(cw, ch) / 2) * s, 0, Math.PI * 2); g.fill();
        }
      }
      g.restore();
      report.items.push({ type: 'chart', role: 'chart', size: cw, overflow: false, contrast: 0, box: { x: x0, y: layer.y, w: totalW, h: rows * ch } });
    }
  }

  async function drawEsLogo(g, scene, s) {
    const W = scene.size.w;
    const x = scene.swipe ? SAFE : W - SAFE - LOGO.w;
    const y = SAFE;
    // Blue mark by default; black when the area under it is ES blue-ish (no contrast).
    const under = sampleColor(g, x, y, LOGO.w, LOGO.h, s);
    const blue = !under || Math.sqrt(colorDist(under, ES.blue)) > 120;
    const img = await loadImage(ES_MARK(blue ? ES.blue : ES.black, '#FFFFFF'));
    if (img) g.drawImage(img, x * s, y * s, LOGO.w * s, LOGO.h * s);
  }

  // Acumin is self-hosted (fonts/): registered here so any page can render.
  const SCRIPT_BASE = typeof document !== 'undefined' && document.currentScript?.src ? document.currentScript.src.replace(/[^/]*$/, '') : '';
  let fontsAdded = false;
  // ── gen-type (LANE 1): the artwork face must load, or nothing is drawn ──
  // Every role is Acumin Pro Condensed Black. A failed load is reported
  // (fontStatus().error, console) and render() throws, so no design is shown
  // or exported in a fallback face. The next render tries the load again.
  let fontError = '';
  const artworkFaceLoaded = () => [...document.fonts].some(face => String(face.family).replace(/["']/g, '') === ARTWORK_FONT.family && face.status === 'loaded');
  async function ensureFonts() {
    if (typeof document === 'undefined' || !document.fonts?.load) return;
    if (!fontsAdded && typeof FontFace !== 'undefined') {
      fontsAdded = true;
      const has = family => [...document.fonts].some(face => String(face.family).replace(/["']/g, '') === family);
      if (!has(ARTWORK_FONT.family)) {
        try {
          const face = new FontFace(ARTWORK_FONT.family, `url(${SCRIPT_BASE}${ARTWORK_FONT.file}) format("opentype")`, { weight: String(ARTWORK_FONT.weight), style: 'normal' });
          document.fonts.add(await face.load());
        } catch (error) { fontError = `${ARTWORK_FONT.name} (${ARTWORK_FONT.file}) did not load: ${error?.message || error}`; }
      }
    }
    await document.fonts.load(fontString('pill', 100)).catch(error => { fontError = fontError || `${ARTWORK_FONT.name} did not load: ${error?.message || error}`; });
    if (!artworkFaceLoaded()) {
      fontError = fontError || `${ARTWORK_FONT.name} did not load`;
      fontsAdded = false; // try again on the next render
      fontsReady = false;
      try { console.error('[FrameUpCompose] artwork-font-missing:', fontError); } catch (e) { /* no console */ }
      const error = new Error(`${ARTWORK_FONT.name} did not load, so this design cannot be drawn or exported. Reload the page and try again.`);
      error.code = 'artwork-font-missing';
      throw error;
    }
    fontError = '';
    fontsReady = true;
  }
  const fontStatus = () => ({ family: ARTWORK_FONT.family, name: ARTWORK_FONT.name, weight: ARTWORK_FONT.weight, file: ARTWORK_FONT.file, ready: fontsReady, error: fontError });
  // ── end gen-type block ──

  // Rotation / 3D tilt for any layer, around its centre (or fx.pivot).
  function layerTransform(g, layer, s) {
    const fx = layer.fx || {};
    if (!fx.rotate && !fx.tilt) return;
    const pts = layer.points || [];
    const bx = layer.w ? layer.x + layer.w / 2 : pts.length ? pts.reduce((a, p) => a + p[0], 0) / pts.length : layer.x || 0;
    const by = layer.h ? layer.y + layer.h / 2 : pts.length ? pts.reduce((a, p) => a + p[1], 0) / pts.length : layer.y || 0;
    const px = fx.pivot?.x ?? bx;
    const py = fx.pivot?.y ?? by;
    g.translate(px * s, py * s);
    if (fx.rotate) g.rotate((fx.rotate * Math.PI) / 180);
    if (fx.tilt) g.transform(1, fx.tilt.skewY || 0, fx.tilt.skewX || 0, 1, 0, 0);
    g.translate(-px * s, -py * s);
  }

  // Draw a scene. canvas: an HTMLCanvasElement (resized here). scale: 1 = 1080 wide.
  // Returns a report: measured text sizes, overflow, contrast, missing images.
  // logo: false leaves the ES mark to the host (the editor's ai-layout post
  // type draws its own brand logo picker mark and swipe button).
  async function render(scene, canvas, { scale = 1, pass = 1, logo = true } = {}) {
    const W = scene.size?.w || 1080;
    const H = scene.size?.h || 1350;
    canvas.width = Math.round(W * scale);
    canvas.height = Math.round(H * scale);
    const g = canvas.getContext('2d', { willReadFrequently: true });
    await ensureFonts();
    // Images load in parallel before drawing in order.
    await Promise.all(scene.layers.flatMap(l => [l.src, l.image?.src, l.knockout?.src, l.breakout?.photo].filter(Boolean)).map(loadImage));
    const report = { items: [], missing: [], palette: scene.palette || null, size: { w: W, h: H } };
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingQuality = 'high';
    for (const [index, layer] of scene.layers.entries()) {
      report.layerIndex = index;
      g.save();
      try {
        if (layer.type !== 'background' && !isPillLayer(layer)) layerTransform(g, layer, scale);
        if (layer.type === 'background') await drawBackground(g, layer, W, H, scale);
        else if (layer.type === 'shape') drawShape(g, layer, W, H, scale);
        else if (layer.type === 'photo') await drawPhoto(g, layer, scale, report);
        else if (layer.type === 'cutout') await drawCutout(g, layer, scale, report);
        else if (layer.type === 'logo') await drawLogo(g, layer, scale, report);
        else if (layer.type === 'text') drawText(g, layer, scale, report);
        else if (layer.type === 'pill') drawPill(g, layer, scale, report);
        else if (layer.type === 'number') drawNumber(g, layer, scale, report);
        else if (layer.type === 'chart') drawChart(g, layer, scale, report);
      } finally {
        g.restore();
      }
    }
    delete report.layerIndex;
    // gen-photo: every photo's face, cut or covered (the same rule as cut-outs).
    faceCheck(scene, report);
    // Heads and faces stay clear of numbers and text: one more pass when needed.
    const roomy = pass === 1 && report.cutouts?.length ? planHeadroom(scene, report) : null;
    const framed = pass === 1 && report.photos?.length ? planFaces(roomy || scene, report) : null;
    if (roomy || framed) return render(framed || roomy, canvas, { scale, pass: 2, logo });
    (report.photos || []).forEach(p => { delete p._covers; });
    if (logo !== false) await drawEsLogo(g, scene, scale);
    delete report.palette;
    delete report.size;
    report.heuristic = faceIssues(report, scoreReport(report, scene));
    return report;
  }

  // A small JPEG of a scene (for the vision judge and the card preview).
  async function toDataUrl(scene, { width = 360, type = 'image/jpeg', quality = 0.82 } = {}) {
    const canvas = makeCanvas(1, 1);
    const report = await render(scene, canvas, { scale: width / (scene.size?.w || 1080) });
    return { dataUrl: canvas.toDataURL(type, quality), report };
  }

  // The editable text of a scene (for inline editing on the card).
  function editableText(scene) {
    return (scene.layers || []).map((layer, index) => ({ index, layer }))
      .filter(({ layer }) => (layer.type === 'text' || layer.type === 'pill') && ['kicker', 'headline', 'quote', 'body', 'name'].includes(layer.role))
      .map(({ index, layer }) => ({ index, role: layer.role, text: layer.text }));
  }
  function setText(scene, index, text) {
    const next = JSON.parse(JSON.stringify(scene));
    const layer = next.layers[index];
    if (!layer || !(layer.type === 'text' || layer.type === 'pill')) return next;
    const value = clean(text).slice(0, 220);
    layer.text = layer.role === 'body' ? value : value.toUpperCase();
    return next;
  }
  // Swap the photo (and its cut-out) everywhere it is used.
  // The new photo's framing goes with it (photo: { focus, focal, box } as the
  // plan's swaps carry it, or focus); the old photo's framing never stays.
  function swapPhoto(scene, { from, to, cutout = '', focus, photo } = {}) {
    const next = JSON.parse(JSON.stringify(scene));
    const framed = focusOf(photo) || focusOf({ focus });
    const setFocus = obj => { if (framed) obj.focus = { ...framed }; else delete obj.focus; };
    next.layers.forEach(layer => {
      if (layer.type === 'photo' && layer.role !== 'art' && (!from || layer.src === from)) { layer.src = to; setFocus(layer); }
      if (layer.type === 'cutout' && cutout) {
        layer.src = cutout;
        if (layer.breakout) { layer.breakout.photo = to; setFocus(layer.breakout); }
      }
    });
    return next;
  }

  // ─── gen4: design-time repairs ─────────────────────────────────────────
  // The judge's (and the free checks') repairable issues, applied while
  // designing so nobody sees a design that needs a small fix. Pure: returns
  // { scene, applied: [{ op, issue }], skipped: [{ op, issue, why }] }.
  //   repairs: [{ op, issue, text?, nth? }]
  //     op: one of FIXES, or 'flip-tone' | 'headline' (text) | 'label' (nth, text)
  //         | 'drop-stat' (nth) | 'remove-tag' | 'drop-image' | 'swap-photo'
  //         | 'use-cutout' | 'use-photo'
  //   ctx: { input (the direction's composer input), photos: [{ src, cutout }], facts, avoid (looks the set already uses) }
  // Every step is re-checked with checkScene (numbers stay facts); a step that
  // fails the gate is skipped, never applied.
  const REPAIR_OPS = [...FIXES, 'flip-tone', 'headline', 'label', 'drop-stat', 'remove-tag', 'drop-image', 'swap-photo', 'use-cutout', 'use-photo'];
  // The looks to rebuild into when a design must show the person.
  const PERSON_LOOKS = ['cover-boxes', 'stat-stack', 'frame-break', 'hero-number', 'magazine-cover', 'editorial-feature', 'pill-stack', 'lower-third', 'record-alert', 'light-stat', 'quote-boxes', 'duotone-hero', 'split-panel'];
  function repair(scene, repairs = [], ctx = {}) {
    let current = scene;
    const applied = [];
    const skipped = [];
    const facts = ctx.facts || scene?.facts || [];
    const factDigits = new Set(facts.flatMap(f => digitsIn(f.text)));
    const shows = sc => (sc?.layers || []).some(l => l.type === 'cutout' || (l.type === 'photo' && l.role !== 'art' && (l.fx?.opacity ?? 1) >= 0.5));
    const rebuild = (id, input, variant = 0) => {
      try {
        if (!fits(id, input)) return null;
        const built = build(id, input, variant);
        const checked = checkScene(built, { facts: input.facts || facts });
        return checked.ok ? Object.assign(checked.scene, { id: current.id, ...(current.extra ? { extra: current.extra } : {}) }) : null;
      } catch (error) { return null; }
    };
    const seen = new Set();
    for (const raw of Array.isArray(repairs) ? repairs.slice(0, 6) : []) {
      const r = typeof raw === 'string' ? { op: raw } : (raw || {});
      const op = String(r.op || '');
      const issue = clean(r.issue || r.text || op).slice(0, 160);
      const key = `${op}|${r.nth ?? ''}`;
      if (!REPAIR_OPS.includes(op) || seen.has(key)) { skipped.push({ op, issue, why: 'unknown or repeated' }); continue; }
      seen.add(key);
      let next = null;
      const copy = () => JSON.parse(JSON.stringify(current));
      if (FIXES.includes(op)) next = applyFix(current, op);
      else if (op === 'flip-tone') next = applyFix(current, 'swap-palette');
      else if (op === 'headline') {
        const text = clean(r.text).replace(/[“”"]/g, '');
        const stray = digitsIn(text).filter(d => !factDigits.has(d));
        if (text && words(text).length <= 9 && !stray.length) {
          next = copy();
          const layer = next.layers.find(l => l.role === 'headline');
          if (layer) { layer.text = upper(text); if (layer.highlight) layer.highlight.words = (layer.highlight.words || []).filter(w => upper(text).includes(w)); } else next = null;
        }
      } else if (op === 'label') {
        const text = clean(r.text);
        if (text && !/\d/.test(text) && words(text).length <= 4) {
          next = copy();
          const nums = next.layers.filter(l => l.type === 'number' && l.label);
          const layer = nums[Number(r.nth) || 0];
          if (layer) layer.label = upper(text); else next = null;
        }
      } else if (op === 'drop-stat') {
        next = copy();
        const nums = next.layers.filter(l => l.type === 'number');
        const layer = nums[Number(r.nth) || 0];
        if (layer && nums.length > 1) next.layers = next.layers.filter(l => l !== layer); else next = null;
      } else if (op === 'remove-tag') {
        next = copy();
        const before = next.layers.length;
        next.layers = next.layers.filter(l => l.role !== 'kicker');
        if (next.layers.length === before) next = null;
      } else if (op === 'drop-image' || op === 'swap-photo') {
        const pool = (ctx.photos || []).filter(p => p?.src && p.src !== mainPhoto(current) && p.src !== ctx.input?.photo?.src);
        if (op === 'swap-photo' && pool.length && mainPhoto(current)) {
          next = swapPhoto(current, { from: mainPhoto(current), to: pool[0].src, cutout: pool[0].cutout || '', photo: pool[0] });
        } else if (ctx.input) {
          // Rebuild the same composition without the weak image (it reflows), else
          // with the next ES photo, else drop the boxed image layers.
          const without = { ...ctx.input, photo: null, photos: [], art: null };
          if (!without.cutout) without.cutouts = [];
          next = rebuild(current.archetype, without, current.variant || 0);
          if (!next && pool.length) next = rebuild(current.archetype, { ...ctx.input, photo: { src: pool[0].src }, cutout: pool[0].cutout ? { src: pool[0].cutout } : ctx.input.cutout }, current.variant || 0);
        }
        if (!next) {
          next = copy();
          const W = next.size?.w || 1080; const H = next.size?.h || 1350;
          const before = next.layers.length;
          next.layers = next.layers.filter(l => !(l.type === 'photo' && (l.role === 'art' || !((l.w || 0) >= W * 0.95 && (l.h || 0) >= H * 0.6))));
          if (next.layers.length === before) next = null;
        }
      } else if (op === 'use-cutout' || op === 'use-photo') {
        const input = ctx.input;
        if (input && (input.cutout?.src || (op === 'use-photo' && input.photo?.src))) {
          // gen-final: never into a look another design in the set already uses (ctx.avoid).
          const avoid = new Set(Array.isArray(ctx.avoid) ? ctx.avoid : []);
          const order = [current.archetype, ...PERSON_LOOKS.filter(id => id !== current.archetype && !avoid.has(id))];
          for (const id of order) {
            const candidate = rebuild(id, input, 0);
            if (candidate && (op === 'use-photo' ? shows(candidate) : candidate.layers.some(l => l.type === 'cutout')) && !(id === current.archetype && shows(current) === shows(candidate))) { next = candidate; break; }
          }
        }
      }
      if (!next) { skipped.push({ op, issue, why: 'not possible on this design' }); continue; }
      const checked = checkScene(next, { facts });
      if (!checked.ok) { skipped.push({ op, issue, why: 'failed the ES check' }); continue; }
      current = Object.assign(checked.scene, { id: scene.id, ...(scene.tone && !checked.scene.tone ? { tone: scene.tone } : {}) });
      applied.push({ op, issue });
    }
    if (applied.length) current.repaired = [...(scene.repaired || []), ...applied.map(a => a.issue)];
    return { scene: current, applied, skipped };
  }

  // The photo a card's Swap photo replaces (never concept art).
  function mainPhoto(scene) {
    const layer = (scene.layers || []).find(l => l.type === 'photo' && l.role !== 'art' && !String(l.src || '').startsWith('proc:'));
    return layer ? layer.src : '';
  }

  // ─── LANE 3 · gen-edit (2026-12-01): swipe button, highlight, locked copy ──
  // Pure helpers for Generate's per-design Edit panel (generate-creative.js),
  // the focus view and the server's locked-copy pass (_composer.js lockCopy).
  //   swipeLayer / setSwipe: the official ES swipe asset (SM-11) at exactly
  //     200x56, 50px in from the bottom-right; the ES mark moves top-left
  //     (scene.swipe, SM-02). The corner is kept clear of text, numbers, pills
  //     and charts: a box is narrowed or lifted, or the change is refused.
  //   setHighlight / highlightColors: the headline's highlight words, in the
  //     team palette only, readable on what they sit on.
  //   copyHeld / copyFit: the person's own copy, word for word (case and
  //     spacing aside: ES type is set in capitals), and whether the measured
  //     render fits it (the live fit meter, the no-fit note).
  //   faceCut: is the subject's face outside its photo slot after a crop?
  const SWIPE = Object.freeze({ w: 200, h: 56, src: 'swipe-button-200x56.webp', from: 'swipe-button-blue-background.webp' });
  const isSwipeLayer = l => Boolean(l) && ((l.type === 'logo' && l.kind === 'swipe') || ((l.type === 'pill' || l.type === 'text') && /^SWIPE\s*>>$/i.test(clean(l.text))));
  function swipeBox(scene) {
    const W = scene?.size?.w || 1080;
    const H = scene?.size?.h || 1350;
    return { x: W - SAFE - SWIPE.w, y: H - SAFE - SWIPE.h, w: SWIPE.w, h: SWIPE.h };
  }
  function swipeLayer(W = 1080, H = 1350) {
    return { type: 'logo', kind: 'swipe', src: `${SCRIPT_BASE}${SWIPE.src}`, x: W - SAFE - SWIPE.w, y: H - SAFE - SWIPE.h, w: SWIPE.w, h: SWIPE.h };
  }
  const SWIPE_KEEP_OUT = new Set(['text', 'number', 'pill', 'chart']);
  const boxOf = l => ({ x: l.x || 0, y: l.y || 0, w: l.w || l.maxW || 0, h: l.h || 0 });
  // Layers (indexes) whose box runs into the swipe corner.
  function swipeClear(scene) {
    if (!scene?.swipe) return [];
    const zone = swipeBox(scene);
    return (scene.layers || []).map((l, i) => ({ l, i }))
      .filter(({ l }) => SWIPE_KEEP_OUT.has(l.type) && !isSwipeLayer(l) && clean(l.text || l.value || l.label || (l.type === 'chart' ? 'chart' : '')) && overlaps(boxOf(l), zone))
      .map(({ i }) => i);
  }
  // A copy of the scene with the swipe button on or off. { scene, fixes, errors }.
  function setSwipe(scene, on) {
    const next = JSON.parse(JSON.stringify(scene));
    const fixes = [];
    const errors = [];
    next.layers = (next.layers || []).filter(l => !isSwipeLayer(l));
    next.swipe = Boolean(on);
    const W = next.size?.w || 1080;
    const H = next.size?.h || 1350;
    // gen-photo x gen-edit: the face-safe crop's keep-outs follow the ES mark
    // (top-right <-> top-left) and the swipe corner, so the photo shifts round
    // them at render (coverRect) instead of the toggle being refused.
    swipeKeepOuts(next, W, H);
    if (!on) return { scene: next, fixes, errors };
    const zone = swipeBox(next);
    swipeClear(next).forEach(i => {
      const l = next.layers[i];
      const b = boxOf(l);
      const tag = `${l.type}${l.role ? `:${l.role}` : ''} #${i + 1}`;
      const narrower = zone.x - b.x;
      const lifted = b.y + b.h - zone.y;
      if (b.x < zone.x && narrower >= Math.max(120, b.w * 0.6) && l.type !== 'number') {
        if (l.maxW && !l.w) l.maxW = narrower; else l.w = narrower;
        fixes.push({ rule: 'swipe-clear', what: `${tag}: narrowed to keep the swipe button clear` });
      } else if (b.y - lifted >= SAFE) {
        l.y = b.y - lifted;
        fixes.push({ rule: 'swipe-clear', what: `${tag}: lifted to keep the swipe button clear` });
      } else errors.push({ rule: 'swipe-clear', msg: `${tag} sits where the swipe button goes` });
    });
    next.layers.push(swipeLayer(W, H));
    return { scene: next, fixes, errors };
  }

  // Every framed photo's keepOut: both ES mark positions and the swipe corner
  // out, then the current ones in (when they meet its slot). Unframed photos
  // and blurred fields have no face rule and keep what they had.
  function swipeKeepOuts(scene, W, H) {
    const marks = [esMarkBox(W, false), esMarkBox(W, true), swipeBox(scene)];
    const same = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
    (scene.layers || []).forEach(l => {
      if (l.type !== 'photo' || l.unframed || isFieldPhoto(l) || !isFramed(l.focus)) return;
      const slot = { x: l.x || 0, y: l.y || 0, w: l.w || 0, h: l.h || 0 };
      const keep = (l.keepOut || []).filter(r => !marks.some(m => same(r, m)));
      const now = [esMarkBox(W, scene.swipe), ...(scene.swipe ? [swipeBox(scene)] : [])].filter(m => rectsMeet(m, slot));
      const next = [...keep, ...now];
      if (next.length) l.keepOut = next; else delete l.keepOut;
      // An earlier re-crop round the old mark no longer applies.
      if (l._avoid) { l._avoid = l._avoid.filter(r => !marks.some(m => same(r, m))); if (!l._avoid.length) delete l._avoid; }
    });
    return scene;
  }

  // Highlight colours: the team palette (team colours and the look's accents),
  // only those readable on the headline's own box or the background.
  function highlightColors(scene, teamColors = []) {
    const pal = scene?.palette || {};
    const allowed = new Set((pal.allowed || []).map(normHex).filter(Boolean));
    const head = (scene?.layers || []).find(l => l.role === 'headline' && (l.type === 'text' || l.type === 'pill'));
    const under = normHex(head?.box?.color || head?.bg || pal.bg || '#000000') || '#000000';
    const ink = normHex(head?.color || pal.ink || '#FFFFFF');
    const pool = [...(teamColors || []), pal.accent, pal.accent2, head?.highlight?.color].map(normHex).filter(Boolean);
    return [...new Set(pool)].filter(c => (!allowed.size || allowed.has(c) || (teamColors || []).map(normHex).includes(c)) && contrast(c, under) >= 3 && c !== ink).slice(0, 6);
  }
  // The headline's highlight: words (kept to those in the headline, 3 at most) and colour.
  function setHighlight(scene, { words: list = [], color = '' } = {}) {
    const next = JSON.parse(JSON.stringify(scene));
    const key = w => clean(w).replace(/[^\w$%'-]/g, '').replace(/^'+|'+$/g, '').toUpperCase();
    next.layers.filter(l => l.role === 'headline' && (l.type === 'text' || l.type === 'pill')).forEach(l => {
      const have = new Set(words(l.text).map(key));
      const keep = [...new Set((list || []).map(key))].filter(w => w && have.has(w)).slice(0, 3);
      const hex = normHex(color) || l.highlight?.color || scene.palette?.accent || '';
      l.highlight = { words: keep, color: hex };
    });
    if (normHex(color) && next.palette && Array.isArray(next.palette.allowed) && !next.palette.allowed.map(normHex).includes(normHex(color))) next.palette.allowed = [...next.palette.allowed, normHex(color)];
    return next;
  }

  // The person's own copy ({ headline, subhead, body }) on a scene, word for
  // word. subhead sits in the kicker, body in the body text.
  const COPY_ROLES = { headline: ['headline'], subhead: ['kicker'], body: ['body'] };
  const same = v => clean(v).toUpperCase();
  function copyHeld(scene, copy = {}) {
    const missing = [];
    Object.entries(COPY_ROLES).forEach(([field, roles]) => {
      const want = clean(copy?.[field]);
      if (!want) return;
      const got = (scene?.layers || []).filter(l => roles.includes(l.role) && (l.type === 'text' || l.type === 'pill')).map(l => clean(l.text)).join(' ');
      if (same(got) !== same(want)) missing.push(field);
    });
    return { ok: !missing.length, missing };
  }
  // Fit of each editable text layer from a render report: the fit meter.
  //   { index, role, status: 'fits' | 'tight' | 'small' | 'over', size, max, min, lines }
  function copyFit(scene, report = {}) {
    const items = (report.items || []).filter(it => it.type === 'text');
    const drawn = (scene?.layers || []).map((l, index) => ({ l, index })).filter(({ l }) => l.type === 'text' && clean(l.text));
    return drawn.map(({ l, index }, k) => {
      const it = items[k];
      if (!it || !['headline', 'kicker', 'body', 'quote', 'name'].includes(l.role)) return null;
      const max = l.size || 100;
      // The ES floor: a boxed headline never goes under the Cover pill minimum (84px).
      const own = l.minSize || Math.min(max, 24);
      const min = l.box && l.role === 'headline' ? Math.min(max, Math.max(own, PILL.minSize)) : own;
      // 'small': set under the ES minimum to stay inside its box (fitText's last resort).
      const status = it.overflow ? 'over' : it.size < min - 0.5 ? 'small' : it.size <= min + 0.5 ? 'tight' : 'fits';
      return { index, role: l.role, status, size: Math.round(it.size), max, min, lines: it.lines || 0 };
    }).filter(Boolean);
  }
  // Is the face (head point, else the top of the subject's box) outside the
  // photo slot? photo: one report.photos entry; focus: the photo's own framing.
  function faceCut(photo, focus) {
    if (!photo?.crop?.iw || !photo.slot) return { known: false, cut: false };
    const f = framingOf(focus || {});
    if (!f.head && !f.box) return { known: false, cut: false };
    const at = framedOnCanvas(photo.crop.iw, photo.crop.ih, photo.slot, photo.crop, focus, false);
    const s = photo.slot;
    const margin = 8;
    const inside = p => p.x >= s.x + margin && p.x <= s.x + s.w - margin && p.y >= s.y + margin && p.y <= s.y + s.h - margin;
    let cut = false;
    if (at.head) cut = !inside(at.head);
    if (!cut && at.box) {
      const faceH = at.box.h * 0.22; // the head: about the top fifth of a person's box
      cut = at.box.y < s.y - 2 || at.box.y + faceH > s.y + s.h || at.box.x + at.box.w < s.x + 4 || at.box.x > s.x + s.w - 4;
    }
    return { known: true, cut, head: at.head, box: at.box };
  }
  const editKit = { SWIPE, swipeBox, swipeLayer, swipeClear, setSwipe, swipeKeepOuts, isSwipeLayer, highlightColors, setHighlight, copyHeld, copyFit, faceCut, COPY_ROLES };
  // ─── end LANE 3 · gen-edit ──────────────────────────────────────────────

  return {
    mainPhoto, repair, REPAIR_OPS, PERSON_LOOKS, cleanKicker,
    VERSION, SIZES, SAFE, LOGO, FONTS, FONT_WEIGHT, ARTWORK_FONT, fontStatus, LAYER_TYPES, ROLES, FIXES, FX_LIMITS, PROC_ART, ARCHETYPES, BY_ID, NEEDS, TONES, FAMILIES,
    // ES pills (the editor's rules) and their renderer, for tests.
    PILL, pillMetrics, pillTextColor, pillInk, pillStyle, isPillLayer, _pill: { drawText, drawPill, fitText, vMetrics },
    normalizeInput, tonePalette, toneFor,
    fits, fitting, build, candidates, makePalette, flipPalette, checkScene, applyFix, scoreReport,
    render, toDataUrl, editableText, setText, swapPhoto,
    BOARD, CASCADES, boardColors, pickPhoto, dropOrphanRules,
    _test: { contrast, mix, lum, normHex, digitsIn, logoZone, coverRect, readable, phraseWrap, keepPairsOf, isRule, clearOfRules },
    // Photo framing (tests): the crop, the subject on the canvas, cut-out headroom.
    _framing: { coverRect, framingOf, focusOf, framedOnCanvas, planHeadroom, planFaces, faceCheck, faceCore, faceIssues, photoOpts, photoSafety, isFramed, fadeBand, PHOTO_SAFE },
    // LANE 3 · gen-edit: swipe button, highlight, locked copy, fit meter, face check.
    edit: editKit,
  };
}));
