// FrameUp NL Puzzle: the newsletter "guess who" puzzle image.
// A square crop of the photo is cut into 3x3 pieces. One piece is hidden; the
// other eight are shuffled into the grid (no piece in its own place) around a
// dark green "?" tile. The question and 3 or 4 answers sit on the right.
//
// Pure helpers (planTiles, clampCrop, wrapText, layoutText, ...) run in Node for
// the tests; drawPuzzle needs a 2D canvas context (browser).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NLPuzzleRender = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // The export, matched to the designers' current puzzle asset (1344 x 704).
  const WIDTH = 1344;
  const HEIGHT = 704;
  const GRID = 3;
  const PAD = 8;          // grid inset from the image edge
  const TILE = 220;       // tile side
  const GAP = 14;         // white gap between tiles
  const RADIUS = 18;      // tile corner radius
  const TEXT_X = 736;     // text column left
  const TEXT_RIGHT = WIDTH - 8;
  const MIN_OPTIONS = 3;
  const MAX_OPTIONS = 4;
  const MAX_ZOOM = 3;
  const MAX_BLUR = 10;
  const DEFAULT_BLUR = 3;
  const Q_SLOT = 4;       // the "?" sits in the centre slot
  const COLORS = Object.freeze({
    paper: '#FBF4EA',
    tileEmpty: '#E9DFD1',
    markFill: '#013A12',
    mark: '#F6EFDA',
    ink: '#111111',
    placeholder: '#A39A8F',
    pill: '#FFFFFF',
    pillLine: '#EADFCF',
  });
  const FONT = '"Roboto", "Helvetica Neue", Arial, sans-serif';

  // The newsletters, copied from NEWSLETTER_BRANDS in index.html (the
  // Newsletter editor; scripts/test-nl-puzzle.mjs fails if they drift).
  // ES Daily New is left out: it is a Tag FI outline style only.
  const PUBLICATIONS = Object.freeze([
    { id: 'essentiallysports', label: 'EssentiallySports', background: '#0A7DFA', foreground: '#FFFFFF', fi: { primary: '#0066FF', onPrimary: '#FFFFFF', secondary: '#033162', onSecondary: '#FFFFFF' } },
    { id: 'es-daily-evening-send', label: 'ES Daily Evening Send', background: '#404060', foreground: '#FFF5EF' },
    { id: 'es-daily-morning', label: 'ES Daily Morning', background: '#DAEBFE', foreground: '#033162', fi: { primary: '#0066FF', onPrimary: '#FFFFFF', secondary: '#033162', onSecondary: '#FFFFFF' } },
    { id: 'essentially-cfb', label: 'Essentially CFB', background: '#C9A874', foreground: '#762222', fi: { primary: '#6D2020', onPrimary: '#CDB286', secondary: '#CDB286', onSecondary: '#6D2020' } },
    { id: 'essentially-dunk', label: 'Essentially Dunk', background: '#253B73', foreground: '#FFFFFF', fi: { primary: '#253B73', onPrimary: '#FFFFFF', secondary: '#C61130', onSecondary: '#FFFFFF' } },
    { id: 'essentially-golf', label: 'Essentially Golf', background: '#008F00', foreground: '#FFFFFF', fi: { primary: '#008F00', onPrimary: '#FFFFFF', secondary: '#0B3316', onSecondary: '#FFFFFF' } },
    { id: 'es-golf-evening', label: 'ES Golf Evening', background: '#396123', foreground: '#FFFFFF' },
    { id: 'inside-talks', label: 'Inside Talks', background: '#073968', foreground: '#FFFFFF' },
    { id: 'lucky-dog-on-track', label: 'Lucky Dog On Track', background: '#FCD53D', foreground: '#000000', fi: { primary: '#FCD53D', onPrimary: '#210909', secondary: '#210909', onSecondary: '#FCD53D' } },
    { id: 'she-got-game', label: 'Essentially W', background: '#F74600', foreground: '#FFFFFF', fi: { primary: '#F74600', onPrimary: '#FFFFFF', secondary: '#000000', onSecondary: '#FFFFFF' } },
    { id: 'essentially-w-ncaa', label: 'Essentially W NCAA', background: '#021F41', foreground: '#FFFFFF' },
    { id: 'break-point', label: 'Break Point', background: '#DFFB35', foreground: '#133A58', fi: { primary: '#10314C', onPrimary: '#CDD95E', secondary: '#DFEF4A', onSecondary: '#10314C' } },
    { id: 'buckeye-daily', label: 'Buckeye Daily', background: '#C70837', foreground: '#FFFFFF' },
    { id: 'steelers-huddle', label: 'Steelers Huddle', background: '#F4B000', foreground: '#000000', fi: { primary: '#000000', onPrimary: '#F0AE00', secondary: '#F0AE00', onSecondary: '#000000' } },
    { id: 'chiefs-huddle', label: 'Chiefs Huddle', background: '#E31836', foreground: '#FFFBE0', fi: { primary: '#E31836', onPrimary: '#FFFFFF', secondary: '#040404', onSecondary: '#FFFFFF' } },
    { id: 'cowboys-huddle', label: 'Cowboys Huddle', background: '#E7F0F4', foreground: '#063162', fi: { primary: '#002A5B', onPrimary: '#C0CED5', secondary: '#C0CED5', onSecondary: '#002A5B' } },
    { id: 'essentially-mma', label: 'Essentially MMA', background: '#D90606', foreground: '#FFFFFF' },
    { id: 'essentially-athletics', label: 'Essentially Athletics', background: '#0E8CC3', foreground: '#FFFFFF', fi: { primary: '#0D47A1', onPrimary: '#FFFFFF', secondary: '#0A2B5E', onSecondary: '#FFFFFF' } },
    { id: 'the-huddle', label: 'The Huddle', background: '#252D47', foreground: '#FFFFFF', fi: { primary: '#252D47', onPrimary: '#FFFFFF', secondary: '#E31836', onSecondary: '#FFFFFF' } },
    { id: 'es-think-tank', label: 'ES Think Tank', background: '#005AAE', foreground: '#FFFFFF', fi: { primary: '#005AAE', onPrimary: '#FFFFFF', secondary: '#033162', onSecondary: '#FFFFFF' } },
  ]);
  // Paper and pill border from the newsletter's Trivia widget (TRIVIA_BRANDS
  // in index.html), where one exists.
  const TRIVIA_PAPER = Object.freeze({
    'she-got-game': { paper: '#FFF6F0', line: '#FFB293' },
    'essentially-w-ncaa': { paper: '#F4F9FF', line: '#EEEEEE' },
    'essentially-golf': { paper: '#FFFCF3', line: '#E5D8B5' },
    'es-golf-evening': { paper: '#FFFCF3', line: '#E5D8B5' },
    'the-huddle': { paper: '#F4F7FB', line: '#D5DCE3' },
  });
  const DEFAULT_PUBLICATION = 'essentially-golf';

  function hexRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbHex(rgb) { return `#${rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`; }
  function luminance(hex) {
    const rgb = hexRgb(hex); if (!rgb) return 1;
    const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrast(a, b) { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  // `share` of colour over white.
  function tint(hex, share) { const rgb = hexRgb(hex) || [0, 0, 0]; return rgbHex(rgb.map(v => 255 - (255 - v) * share)); }

  // The puzzle colours for a newsletter. The "?" tile takes the brand colour
  // when it stands out on light paper (contrast >= 3), else the brand's darker
  // infographic colour; its "?" takes that colour's paired text colour.
  // Essentially Golf keeps the original approved puzzle look.
  function paletteFor(id) {
    const pub = PUBLICATIONS.find(p => p.id === id) || PUBLICATIONS.find(p => p.id === DEFAULT_PUBLICATION);
    if (pub.id === DEFAULT_PUBLICATION) return Object.freeze({ id: pub.id, label: pub.label, ...COLORS });
    const pairs = [[pub.background, pub.foreground]];
    if (pub.fi) pairs.push([pub.fi.primary, pub.fi.onPrimary], [pub.fi.secondary, pub.fi.onSecondary]);
    const [mark, onMark] = pairs.find(([c]) => contrast(c, '#FFFFFF') >= 3)
      || pairs.slice().sort((a, b) => luminance(a[0]) - luminance(b[0]))[0];
    const glyph = contrast(onMark, mark) >= 3 ? onMark : (luminance(mark) > 0.4 ? '#111111' : '#FFFFFF');
    const trivia = TRIVIA_PAPER[pub.id];
    return Object.freeze({
      id: pub.id,
      label: pub.label,
      paper: trivia ? trivia.paper : tint(mark, 0.05),
      tileEmpty: tint(mark, 0.14),
      markFill: mark,
      mark: glyph,
      ink: COLORS.ink,
      placeholder: COLORS.placeholder,
      pill: COLORS.pill,
      pillLine: trivia ? trivia.line : tint(mark, 0.24),
    });
  }

  // Small seeded PRNG so a shuffle is repeatable (tests, reshuffle).
  function rng(seed) {
    let a = (Number(seed) >>> 0) || 1;
    return function next() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // slots[i] = the piece shown in grid slot i, or -1 for the "?" slot.
  // `hidden` is the piece left out (default: the centre of the crop, usually
  // the face). No shown piece lands in its own slot.
  function planTiles(seed, hidden = Q_SLOT, qSlot = Q_SLOT) {
    const n = GRID * GRID;
    const hide = Number.isInteger(hidden) && hidden >= 0 && hidden < n ? hidden : Q_SLOT;
    const pieces = [];
    for (let i = 0; i < n; i++) if (i !== hide) pieces.push(i);
    const open = [];
    for (let i = 0; i < n; i++) if (i !== qSlot) open.push(i);
    const random = rng(seed);
    let order = pieces.slice();
    for (let attempt = 0; attempt < 200; attempt++) {
      order = pieces.slice();
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      if (order.every((piece, k) => piece !== open[k])) break;
    }
    // Still a fixed point after 200 tries (practically never): rotate by one,
    // which moves every piece because the open slots are distinct.
    if (order.some((piece, k) => piece === open[k])) order = order.slice(1).concat(order[0]);
    const slots = new Array(n).fill(-1);
    open.forEach((slot, k) => { slots[slot] = order[k]; });
    return slots;
  }

  // The square crop of the photo, in image pixels. zoom 1 = the biggest square
  // that fits; cx / cy = its centre as a share of the image (0..1).
  function clampCrop(imageW, imageH, crop = {}) {
    const zoom = Math.min(MAX_ZOOM, Math.max(1, Number(crop.zoom) || 1));
    const side = Math.min(imageW, imageH) / zoom;
    const cx = Number.isFinite(crop.cx) ? crop.cx : 0.5;
    const cy = Number.isFinite(crop.cy) ? crop.cy : 0.5;
    const x = Math.min(imageW - side, Math.max(0, cx * imageW - side / 2));
    const y = Math.min(imageH - side, Math.max(0, cy * imageH - side / 2));
    return { x, y, side, zoom, cx: (x + side / 2) / imageW, cy: (y + side / 2) / imageH };
  }

  function tileRect(slot) {
    const col = slot % GRID;
    const row = Math.floor(slot / GRID);
    return { x: PAD + col * (TILE + GAP), y: PAD + row * (TILE + GAP), w: TILE, h: TILE };
  }

  // Greedy word wrap. measure(text) -> width. A word wider than maxWidth gets
  // its own line (the caller shrinks the font until nothing overflows).
  function wrapText(measure, text, maxWidth) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (!line || measure(next) <= maxWidth) line = next;
      else { lines.push(line); line = word; }
    }
    if (line) lines.push(line);
    return lines;
  }

  function cleanOptions(options) {
    const list = (Array.isArray(options) ? options : []).slice(0, MAX_OPTIONS).map(v => String(v == null ? '' : v));
    while (list.length < MIN_OPTIONS) list.push('');
    return list;
  }

  // Lays out the question and the answer pills in the text column.
  // measureAt(size, text) -> width at that font size (bold).
  function layoutText(measureAt, headline, options) {
    const list = cleanOptions(options);
    const width = TEXT_RIGHT - TEXT_X;
    const pillH = list.length > 3 ? 74 : 86;
    const pillGap = list.length > 3 ? 14 : 17;
    const pillsH = list.length * pillH + (list.length - 1) * pillGap;
    const gapToPills = list.length > 3 ? 28 : 36;
    const room = HEIGHT - 2 * 40 - pillsH - gapToPills;
    let head = null;
    for (let size = 60; size >= 30; size -= 2) {
      const lines = wrapText(text => measureAt(size, text), headline, width);
      const lineH = Math.round(size * 1.22);
      const fits = lines.every(line => measureAt(size, line) <= width);
      if ((lines.length <= 4 && fits && lines.length * lineH <= room) || size === 30) { head = { size, lineH, lines }; break; }
    }
    const headH = head.lines.length * head.lineH;
    const blockH = headH + (head.lines.length ? gapToPills : 0) + pillsH;
    const top = Math.round((HEIGHT - blockH) / 2);
    const pills = list.map((text, i) => {
      const y = top + headH + (head.lines.length ? gapToPills : 0) + i * (pillH + pillGap);
      const inner = width - 2 * 36;
      let size = list.length > 3 ? 28 : 30;
      while (size > 18 && measureAt(size, text) > inner) size -= 1;
      return { x: TEXT_X, y, w: width, h: pillH, text, size };
    });
    return { headline: { x: TEXT_X, top, ...head }, pills };
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function makeCanvas(w, h) {
    if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    return canvas;
  }

  // The whole crop at grid size plus a margin of real neighbouring pixels (or
  // stretched edge pixels at the photo edge), blurred once, so tile edges
  // never blur into transparency.
  function blurredCrop(image, crop, blur) {
    const side = GRID * TILE;
    const margin = Math.ceil(blur * 3) + 2;
    const size = side + 2 * margin;
    const scale = side / crop.side;
    const a = makeCanvas(size, size);
    const ac = a.getContext('2d');
    ac.imageSmoothingQuality = 'high';
    const ox = margin - crop.x * scale;
    const oy = margin - crop.y * scale;
    const iw = (image.naturalWidth || image.width) * scale;
    const ih = (image.naturalHeight || image.height) * scale;
    ac.drawImage(image, ox, oy, iw, ih);
    // Stretch edge pixels into any margin the photo does not cover.
    const left = Math.max(0, Math.ceil(ox));
    const top = Math.max(0, Math.ceil(oy));
    const right = Math.min(size, Math.floor(ox + iw));
    const bottom = Math.min(size, Math.floor(oy + ih));
    if (left > 0) ac.drawImage(a, left, 0, 1, size, 0, 0, left, size);
    if (right < size) ac.drawImage(a, right - 1, 0, 1, size, right, 0, size - right, size);
    if (top > 0) ac.drawImage(a, 0, top, size, 1, 0, 0, size, top);
    if (bottom < size) ac.drawImage(a, 0, bottom - 1, size, 1, 0, bottom, size, size - bottom);
    if (!(blur > 0)) return { canvas: a, margin };
    const b = makeCanvas(size, size);
    const bc = b.getContext('2d');
    if (typeof bc.filter === 'string') {
      bc.filter = `blur(${blur}px)`;
      bc.drawImage(a, 0, 0);
      bc.filter = 'none';
    } else {
      // No canvas filter (older Safari): shrink and grow back.
      const k = Math.max(1, Math.round(blur));
      const s = makeCanvas(Math.ceil(size / (k + 1)), Math.ceil(size / (k + 1)));
      const sc = s.getContext('2d');
      sc.imageSmoothingQuality = 'high';
      sc.drawImage(a, 0, 0, s.width, s.height);
      bc.imageSmoothingQuality = 'high';
      bc.drawImage(s, 0, 0, size, size);
    }
    return { canvas: b, margin };
  }

  function drawMark(ctx, rect, colors) {
    ctx.save();
    roundRect(ctx, rect.x, rect.y, rect.w, rect.h, RADIUS * 0.4);
    ctx.fillStyle = colors.markFill;
    ctx.fill();
    ctx.fillStyle = colors.mark;
    ctx.font = `700 ${Math.round(rect.h * 0.66)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText('?');
    const asc = m.actualBoundingBoxAscent || rect.h * 0.48;
    const desc = m.actualBoundingBoxDescent || 0;
    ctx.fillText('?', rect.x + rect.w / 2, rect.y + rect.h / 2 + (asc - desc) / 2);
    ctx.restore();
  }

  // state: { publication, image, crop: {zoom,cx,cy}, seed, hidden, blur, headline, options }
  // opts.placeholders: draw grey hints for empty text (preview only).
  function drawPuzzle(ctx, state = {}, opts = {}) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const colors = paletteFor(state.publication);
    ctx.fillStyle = colors.paper;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const slots = planTiles(state.seed, state.hidden);
    const image = state.image;
    let source = null;
    let crop = null;
    if (image && (image.naturalWidth || image.width)) {
      crop = clampCrop(image.naturalWidth || image.width, image.naturalHeight || image.height, state.crop);
      const blur = Math.min(MAX_BLUR, Math.max(0, Number(state.blur ?? DEFAULT_BLUR)));
      source = blurredCrop(image, crop, blur);
    }
    slots.forEach((piece, slot) => {
      const rect = tileRect(slot);
      if (piece < 0) { drawMark(ctx, rect, colors); return; }
      ctx.save();
      roundRect(ctx, rect.x, rect.y, rect.w, rect.h, RADIUS);
      ctx.clip();
      if (source) {
        const sx = source.margin + (piece % GRID) * TILE;
        const sy = source.margin + Math.floor(piece / GRID) * TILE;
        ctx.drawImage(source.canvas, sx, sy, TILE, TILE, rect.x, rect.y, rect.w, rect.h);
      } else {
        ctx.fillStyle = colors.tileEmpty;
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      }
      ctx.restore();
    });

    const headline = String(state.headline || '').trim();
    const options = cleanOptions(state.options).map(v => v.trim());
    const shownHead = headline || (opts.placeholders ? 'Type your question' : '');
    const shownOptions = options.map((v, i) => v || (opts.placeholders ? `Answer ${i + 1}` : ''));
    const measureAt = (size, text) => { ctx.font = `700 ${size}px ${FONT}`; return ctx.measureText(text).width; };
    const lay = layoutText(measureAt, shownHead, shownOptions);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 ${lay.headline.size}px ${FONT}`;
    ctx.fillStyle = headline ? colors.ink : colors.placeholder;
    lay.headline.lines.forEach((line, i) => {
      ctx.fillText(line, lay.headline.x, lay.headline.top + i * lay.headline.lineH + lay.headline.size * 0.98);
    });
    lay.pills.forEach((pill, i) => {
      roundRect(ctx, pill.x + 1, pill.y + 1, pill.w - 2, pill.h - 2, pill.h / 2);
      ctx.fillStyle = colors.pill;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = colors.pillLine;
      ctx.stroke();
      ctx.font = `700 ${pill.size}px ${FONT}`;
      ctx.fillStyle = options[i] ? colors.ink : colors.placeholder;
      ctx.textBaseline = 'middle';
      ctx.fillText(pill.text, pill.x + 36, pill.y + pill.h / 2 + 1, pill.w - 72);
      ctx.textBaseline = 'alphabetic';
    });
    ctx.restore();
    return { slots, crop, colors };
  }

  // Map a point on the crop picker (fitted photo) to a crop piece 0..8, or -1.
  function pieceAt(crop, px, py) {
    if (!crop) return -1;
    const col = Math.floor(((px - crop.x) / crop.side) * GRID);
    const row = Math.floor(((py - crop.y) / crop.side) * GRID);
    if (col < 0 || row < 0 || col >= GRID || row >= GRID) return -1;
    return row * GRID + col;
  }

  function fileName(headline, publication) {
    const pub = PUBLICATIONS.some(p => p.id === publication) ? `-${publication}` : '';
    const slug = String(headline || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
    return `nl-puzzle${pub}${slug ? `-${slug}` : ''}`;
  }

  return Object.freeze({
    WIDTH, HEIGHT, GRID, TILE, GAP, PAD, RADIUS, TEXT_X, Q_SLOT, MIN_OPTIONS, MAX_OPTIONS, MAX_ZOOM, MAX_BLUR, DEFAULT_BLUR, COLORS,
    PUBLICATIONS, TRIVIA_PAPER, DEFAULT_PUBLICATION, paletteFor, contrast,
    rng, planTiles, clampCrop, tileRect, wrapText, cleanOptions, layoutText, drawPuzzle, pieceAt, fileName,
  });
});
