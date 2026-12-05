/*
 * The editor half of the four Social templates in social-templates-4.js:
 * Stat Table, Bullets + Photo, Three-Up Panels, Power Rankings Grid.
 *
 *   - drawing (1080 x 1350, every number in design px x scale): the shared ES
 *     list look (drawListicleTexture + drawListicleHeading: headline top-left,
 *     ES mark top-right, top-left with the swipe button), a 4px rule, the
 *     template, the swipe button;
 *   - photo slots (Stat Table rows, Three-Up panels): upload, ES Image Pool
 *     search, remove, zoom, and a focus point (click the face on the
 *     thumbnail). A photo is drawn by its crop rectangle, so it never leaves
 *     its box. Bullets + Photo uses the editor's main photo and image tools;
 *   - the panel for each template (built here into #<type>-fields);
 *   - Design from a brief: ESSocialTpl4.applyBrief(option, ctx) fills the
 *     data and looks up a photo per empty slot in the ES Image Pool.
 *
 * Loaded before the editor's main script (index.html registers the four in
 * INSTAGRAM_POST_TYPES with the draw functions below). Every editor helper is
 * looked up when it runs, never at load.
 */
(function () {
  'use strict';

  const T = window.ESSocialTemplates4;
  if (!T) return;
  const API = {
    'stat-table': T.statTable, 'bullets-photo': T.bulletsPhoto, 'three-up': T.threeUp, 'power-rankings': T.powerRankings,
    'quote-card': T.quoteCard, 'multi-panel': T.multiPanel, bracket: T.bracket, question: T.question,
  };
  const ALL = T.ALL_TYPES || T.TYPES;
  const isOwn = type => Object.prototype.hasOwnProperty.call(API, type);
  const g = name => (typeof window[name] === 'function' ? window[name] : null);
  const call = (name, ...args) => { const fn = g(name); try { return fn ? fn(...args) : undefined; } catch (error) { return undefined; } };
  const rerender = () => call('render');
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  // ─── Data on the current slide ───────────────────────────────────────────
  function dataOf(type, target) {
    const s = target || (typeof state !== 'undefined' ? state : null);
    if (!s || !isOwn(type)) return null;
    const key = T.STATE_KEYS[type];
    s[key] = API[type].normalizeData(s[key] || API[type].createDefaultData());
    return s[key];
  }
  function setData(type, next, { rebuild = false } = {}) {
    state[T.STATE_KEYS[type]] = API[type].normalizeData(next);
    if (rebuild) buildPanel(type);
    rerender();
  }
  const payloadOf = type => () => ({ type, schemaVersion: T.SCHEMA_VERSION, lines: T.textLines(type, dataOf(type)) });

  // ─── Images (slot photos) ────────────────────────────────────────────────
  const images = new Map(); // src -> { img, ready, failed }
  function imageFor(src) {
    if (!src) return null;
    let entry = images.get(src);
    if (!entry) {
      entry = { img: new Image(), ready: false, failed: false };
      images.set(src, entry);
      if (/^(?:https?:)?\/\//i.test(src) || /^\/api\//.test(src)) entry.img.crossOrigin = 'anonymous';
      entry.img.decoding = 'async';
      entry.img.onload = () => { entry.ready = true; rerender(); };
      entry.img.onerror = () => { entry.failed = true; };
      entry.img.src = src;
    }
    return entry.ready ? entry.img : null;
  }
  // Export waits for these (index.html isBrandLogoLoading).
  function isLoading() {
    if (typeof state === 'undefined' || !isOwn(state.postType)) return false;
    const d = dataOf(state.postType);
    const srcs = slotPhotos(state.postType, d).map(p => p.src).filter(Boolean);
    if (srcs.some(src => { const e = images.get(src); return !e || (!e.ready && !e.failed); })) return true;
    // Team logos (the grid, the headshot watermarks): wait until each is in or failed.
    const teamIds = state.postType === 'power-rankings' ? d.rows.map(r => r.team) : state.postType === 'stat-table' ? d.rows.map(r => r.team) : state.postType === 'multi-panel' ? d.sections.map(sec => sec.team) : [];
    return teamIds.filter(Boolean).some(id => {
      const src = teamSrc(teamOf(id));
      if (!src || !g('getListicleLogoImage')) return false;
      if (getListicleLogoImage(src)) return false;
      const entry = typeof listicleLogoCache !== 'undefined' ? listicleLogoCache.get(src) : null;
      return Boolean(entry && !entry.failed);
    });
  }
  function slotPhotos(type, data) {
    if (type === 'stat-table') return data.rows.map(r => r.photo);
    if (type === 'three-up') return data.panels.map(p => p.photo);
    if (type === 'quote-card') return data.photos;
    return [];
  }
  // The photo slots of a template and who each one shows (the search name).
  const SLOT_TYPES = ['stat-table', 'three-up', 'quote-card'];
  function slotItems(type, d) {
    if (type === 'stat-table') return d.rows.map(r => ({ name: r.name, photo: r.photo }));
    if (type === 'three-up') return d.panels.map(p => ({ name: p.name, photo: p.photo }));
    if (type === 'quote-card') return d.photos.map((photo, i) => ({ name: d.people[i] || (i === 0 ? d.speaker : '') || '', photo }));
    return [];
  }

  // A slot photo inside its box: the crop rectangle is mapped back to the
  // image, so the drawn rectangle IS the box (nothing outside it, no clip).
  const photoDraws = []; // (QA) the boxes photos were drawn into, at scale 1
  function drawSlotPhoto(ctx, photo, x, y, w, h, opts) {
    const img = imageFor(photo && photo.src);
    if (!img || !(img.naturalWidth > 0)) return false;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const r = T.cropRect(iw, ih, w, h, photo, opts);
    const k = r.w / iw;
    const sx = -r.x / k;
    const sy = -r.y / k;
    const sw = Math.min(iw - sx, w / k);
    const sh = Math.min(ih - sy, h / k);
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    photoDraws.push({ x, y, w, h });
    return true;
  }
  // The editor's main photo (Bullets + Photo) with its move / zoom tools, the
  // same geometry as drawCoverImageInRect, drawn as the part inside the box
  // (so nothing is ever drawn outside it, even zoomed or moved).
  function drawMainPhotoInBox(ctx, img, dx, dy, dw, dh) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!(iw > 0 && ih > 0)) return;
    const photoScale = Math.max(0.01, state.photoScale || 1);
    const cover = Math.max(dw / iw, dh / ih);
    const drawW = iw * cover * photoScale;
    const drawH = ih * cover * photoScale;
    const drawX = dx + (dw - drawW) / 2 + ((state.photoOffsetX || 0) / 100) * (Math.abs(drawW - dw) / 2);
    const drawY = dy + (dh - drawH) / 2 + ((state.photoOffsetY || 0) / 100) * (Math.abs(drawH - dh) / 2);
    call('registerImageEditBounds', ctx, img, { x: drawX, y: drawY, w: drawW, h: drawH });
    const x1 = Math.max(dx, drawX);
    const y1 = Math.max(dy, drawY);
    const x2 = Math.min(dx + dw, drawX + drawW);
    const y2 = Math.min(dy + dh, drawY + drawH);
    if (x2 <= x1 || y2 <= y1) return;
    const k = drawW / iw;
    ctx.drawImage(img, (x1 - drawX) / k, (y1 - drawY) / k, (x2 - x1) / k, (y2 - y1) / k, x1, y1, x2 - x1, y2 - y1);
    photoDraws.push({ x: dx, y: dy, w: dw, h: dh });
  }
  // An empty photo box: a quiet head-and-shoulders mark (never words on an export).
  function drawSilhouette(ctx, x, y, w, h, color) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = color;
    const cx = x + w / 2;
    const size = Math.min(w, h);
    const headR = size * 0.2;
    const headY = y + h * 0.5 - size * 0.12;
    ctx.beginPath();
    ctx.arc(cx, headY, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, headY + headR + size * 0.42, size * 0.42, size * 0.36, 0, Math.PI, 0);
    ctx.fill();
    ctx.restore();
  }

  // ─── Team data (logo library) ────────────────────────────────────────────
  const logos = () => window.FrameUpLogos || null;
  const teamOf = id => (id && logos() ? logos().get(id) : null);
  const teamSrc = entry => (entry && logos() ? logos().srcFor(entry) : '');
  function teamsOf(league) {
    const lib = logos();
    if (!lib) return [];
    return lib.search('', { league }).filter(e => e.kind === 'team').sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }
  function luminance(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return 0;
    const n = parseInt(m[1], 16);
    const ch = v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
  }
  const contrast = (a, b) => { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const inkOn = fill => (contrast(fill, '#FFFFFF') >= 3 ? '#FFFFFF' : '#08090A');
  // A team colour that reads as a box on the light grey page.
  function teamFill(entry, fallback) {
    const colors = (entry && entry.colors) || [];
    const usable = colors.find(c => /^#[0-9a-f]{6}$/i.test(c) && luminance(c) < 0.6);
    return usable || fallback;
  }

  // ─── Text ─────────────────────────────────────────────────────────────────
  const headFont = size => `900 ${Math.round(size)}px "${typeof POST_FONT_FAMILY !== 'undefined' ? POST_FONT_FAMILY : 'Acumin Post'}", "Roboto Condensed", sans-serif`;
  const boldFont = size => (g('statTemplateFont') ? statTemplateFont(700, size) : `700 ${Math.round(size)}px "Roboto Condensed", sans-serif`);
  // Largest size (step 1) at which every line fits maxW; sets ctx.font.
  function fitLines(ctx, lines, maxW, start, min, font) {
    let size = start;
    for (; size > min; size -= 1) {
      ctx.font = font(size);
      if (lines.every(line => ctx.measureText(line).width <= maxW)) break;
    }
    ctx.font = font(Math.max(min, size));
    return Math.max(min, size);
  }
  // Words into lines no wider than maxW (a word longer than the line gets its own line).
  function wrap(ctx, words, maxW) {
    const lines = [];
    let line = [];
    const width = list => ctx.measureText(list.map(w => w.text).join(' ')).width;
    words.forEach(word => {
      const next = line.concat([word]);
      if (line.length && width(next) > maxW) { lines.push(line); line = [word]; } else line = next;
    });
    if (line.length) lines.push(line);
    return lines;
  }
  const capOf = (ctx, size) => (ctx.measureText('H').actualBoundingBoxAscent || size * 0.7);

  // ─── The shared frame ─────────────────────────────────────────────────────
  // opts.showTitle false: measure the headline (so the rule sits where it
  // does on the slide before) but do not print it (a bracket's second slide).
  // opts.rule false: no rule (a template with no headline).
  function drawFrame(ctx, W, H, s, title, opts = {}) {
    const showTitle = opts.showTitle !== false;
    // opts.markLeft: SM-02, the ES mark moves top-left with the swipe button
    // and the headline sits right of it (48px gap), as the listicles do. The
    // four list-look templates above keep it top-right (owner decision
    // 2026-11-30); Quote Card, Multi-Panel, Bracket and Question follow SM-02.
    const markLeft = opts.markLeft === true;
    const drawMark = () => drawEsLogoMark(ctx, markLeft ? 50 * s : W - 50 * s - Math.round(122 * s), 50 * s, Math.round(122 * s), Math.round(104 * s), markLeft ? 'left' : 'right');
    call('ensureStatTemplateFonts');
    ctx.clearRect(0, 0, W, H);
    drawListicleTexture(ctx, W, H, s);
    if (opts.rule === false) {
      drawMark();
      return { ruleY: 154, top: 188 };
    }
    // Headline top-left, ES mark top-right, with or without the swipe button:
    // owner decision 2026-11-30 for these four templates (their references),
    // an explicit exception to SM-02 (mark top-left with the swipe button).
    // The headline box stops 48px short of the mark, as drawListicleHeading's does.
    let titleBottom = 154;
    const markW = g('getBrandMarkSize') ? getBrandMarkSize(122, 104).width : 122;
    if (g('fitListicleBlockInBox') && String(title || '').trim()) {
      const boxW = Math.min(810, W / s - 100 - markW - 48);
      const fit = fitListicleBlockInBox(ctx, title, boxW * s, 158 * s, 2, 88 * s, 42 * s);
      ctx.save();
      ctx.fillStyle = '#08090A';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = headFont(fit.size);
      const ascent = ctx.measureText(fit.lines[0] || 'A').actualBoundingBoxAscent || fit.capAscent;
      const titleX = markLeft ? 50 + markW + 48 : 50;
      if (showTitle) fit.lines.forEach((line, i) => ctx.fillText(line, titleX * s, 50 * s + ascent + i * fit.lineHeight));
      ctx.restore();
      titleBottom = 50 + fit.renderedHeight / s;
    }
    drawMark();
    const frame = T.frameFor(titleBottom);
    ctx.save();
    ctx.strokeStyle = T.COLORS.rule;
    ctx.lineWidth = Math.max(2, 4 * s);
    ctx.beginPath();
    ctx.moveTo((opts.ruleFrom ?? T.FRAME.left) * s, frame.ruleY * s);
    ctx.lineTo((opts.ruleTo ?? T.FRAME.right) * s, frame.ruleY * s);
    ctx.stroke();
    ctx.restore();
    return frame;
  }
  // The row the person asked to stand out: a tint of their colour with a
  // solid edge in it (reads for any colour on the light paper).
  const highlightDraws = []; // (QA) { x, y, w, h, color }
  function drawHighlightBand(ctx, x, y, w, h, color, s) {
    ctx.save();
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = color;
    ctx.fillRect(x * s, y * s, w * s, h * s);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, 5 * s);
    ctx.strokeRect(x * s, y * s, w * s, h * s);
    ctx.restore();
    highlightDraws.push({ x, y, w, h, color });
  }
  function rule(ctx, s, y, x1, x2, { dashed = false, width = 2, alpha = 1 } = {}) {
    ctx.save();
    ctx.strokeStyle = T.COLORS.rule;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = Math.max(1, width * s);
    if (dashed) ctx.setLineDash([10 * s, 8 * s]);
    ctx.beginPath();
    ctx.moveTo(x1 * s, y * s);
    ctx.lineTo(x2 * s, y * s);
    ctx.stroke();
    ctx.restore();
  }
  function finish(ctx, W, H, s) {
    drawSwipeButton(ctx, W, H, s);
    if (s === 1) { state.lastTextBounds = null; state.textHitRects = []; }
  }
  const swipeOn = () => Boolean(g('isSwipeButtonOn') && isSwipeButtonOn());

  // ─── Stat Table ───────────────────────────────────────────────────────────
  function drawStatTablePost(ctx, W, H, s) {
    photoDraws.length = 0;
    highlightDraws.length = 0;
    const data = dataOf('stat-table');
    const frame = drawFrame(ctx, W, H, s, data.title);
    const L = T.statTable.layout(data.rows.length, data.columns.length, swipeOn(), frame.top);
    const hiAt = data.highlight ? T.matchRow(data.rows.map(r => r.name), data.highlight.name) : -1;
    data.rows.forEach((row, i) => {
      const band = L.rows[i];
      if (i === hiAt) drawHighlightBand(ctx, T.FRAME.left, band.y + 6, T.FRAME.right - T.FRAME.left, band.h - 12, data.highlight.color, s);
      const team = teamOf(row.team);
      // Headshot box: team colour, a faint team logo, the photo on the face.
      const bx = L.shot.x * s;
      const by = (band.y + L.pad) * s;
      const bw = L.shot.w * s;
      const bh = L.shot.h * s;
      const fill = teamFill(team, row.photo.colors[0] || '#2A2D34');
      const cutout = row.photo.cutout && imageFor(row.photo.src);
      if (cutout && window.FrameUpHeadshots?.backdrop) {
        // A cut-out stands on the team-colour gradient the headshot library uses.
        const tone = FrameUpHeadshots.backdrop(team?.colors?.length ? team.colors : row.photo.colors);
        const grad = ctx.createRadialGradient(bx + bw / 2, by + bh * 0.42, 0, bx + bw / 2, by + bh * 0.42, Math.max(bw, bh) * 0.8);
        grad.addColorStop(0, tone.inner);
        grad.addColorStop(1, tone.outer);
        ctx.fillStyle = grad;
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = tone.base; // (recorded as the box colour for QA)
      } else {
        ctx.fillStyle = fill;
        ctx.fillRect(bx, by, bw, bh);
      }
      const logo = team ? g('getListicleLogoImage') && getListicleLogoImage(teamSrc(team)) : null;
      const hasPhoto = Boolean(row.photo.src && imageFor(row.photo.src));
      if (logo && logo.naturalWidth > 0) {
        // Behind a photo: a faint, large watermark (shows around cut-outs).
        // No photo yet: the team logo itself, centred (a clean team card).
        ctx.save();
        ctx.beginPath();
        ctx.rect(bx, by, bw, bh);
        ctx.clip();
        ctx.globalAlpha = hasPhoto ? 0.16 : 1;
        const size = hasPhoto ? bh * 1.05 : Math.min(bw, bh) * 0.62;
        const ratio = Math.min(size / logo.naturalWidth, size / logo.naturalHeight);
        const lw = logo.naturalWidth * ratio;
        const lh = logo.naturalHeight * ratio;
        if (hasPhoto) ctx.drawImage(logo, bx + bw - lw * 0.78, by + bh * 0.02, lw, lh);
        else ctx.drawImage(logo, bx + (bw - lw) / 2, by + (bh - lh) / 2, lw, lh);
        ctx.restore();
      }
      if (!drawSlotPhoto(ctx, row.photo, bx, by, bw, bh, { anchorY: 0.42, share: 0.5 }) && !(logo && logo.naturalWidth > 0)) drawSilhouette(ctx, bx, by, bw, bh, 'rgba(255,255,255,0.18)');
      // The team's colour stays visible under a full photo: a bar along the box's foot.
      if (team && !row.photo.cutout) {
        ctx.fillStyle = fill;
        ctx.fillRect(bx, by + bh - 8 * s, bw, 8 * s);
      }

      // Name: two lines, black condensed caps, fitted to its column.
      let lines = T.nameLines(row.name);
      if (lines.length) {
        const maxW = L.name.w * s;
        let size = fitLines(ctx, lines, maxW, Math.min(56, band.h * 0.27) * s, 20 * s, headFont);
        // A long hyphenated surname breaks after its hyphen rather than shrinking away.
        const split = T.nameLines(row.name, true);
        if (split.length > lines.length) {
          const tall = Math.min(56 * s, (L.shot.h * s) / (split.length * 0.98));
          const bigger = fitLines(ctx, split, maxW, Math.min(56 * s, tall), 20 * s, headFont);
          if (bigger > size * 1.15) { lines = split; size = bigger; }
          ctx.font = headFont(size);
        }
        const lh = size * 0.96;
        const cap = capOf(ctx, size);
        const blockH = cap + (lines.length - 1) * lh;
        const top = (band.y + band.h / 2) * s - blockH / 2;
        ctx.fillStyle = T.COLORS.ink;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        lines.forEach((line, n) => ctx.fillText(line, L.name.x * s, top + cap + n * lh));
      }

      // Stats: one grid for every row (same column x), blue label over a dark box.
      const groupH = L.stats.labelH + 8 + L.stats.boxH;
      const gy = band.y + (band.h - groupH) / 2;
      data.columns.forEach((label, c) => {
        const x = L.stats.colX[c] * s;
        const w = L.stats.boxW * s;
        if (label) {
          fitLines(ctx, [label], w, 27 * s, 16 * s, boldFont);
          ctx.fillStyle = T.COLORS.esBlue;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(label, x + w / 2, (gy + L.stats.labelH - 6) * s);
        }
        const boxY = (gy + L.stats.labelH + 8) * s;
        const boxH = L.stats.boxH * s;
        ctx.fillStyle = T.COLORS.statBox;
        ctx.fillRect(x, boxY, w, boxH);
        const value = row.stats[c] || '';
        if (value) {
          const size = fitLines(ctx, [value], w - 16 * s, Math.min(64, L.stats.boxH * 0.64) * s, 22 * s, boldFont);
          const cap = capOf(ctx, size);
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.fillText(value, x + w / 2, boxY + (boxH + cap) / 2);
        }
      });
      rule(ctx, s, band.ruleY, T.FRAME.left, T.FRAME.right, { width: 2 });
    });
    ctx.textAlign = 'left';
    finish(ctx, W, H, s);
  }

  // ─── Bullets + Photo ──────────────────────────────────────────────────────
  function drawBulletsPhotoPost(ctx, W, H, s) {
    photoDraws.length = 0;
    const data = dataOf('bullets-photo');
    const frame = drawFrame(ctx, W, H, s, data.title);
    const L = T.bulletsPhoto.layout(swipeOn(), frame.top);
    // The photo: the editor's main photo with its move / zoom tools.
    const px = L.photo.x * s;
    const py = L.photo.y * s;
    const pw = L.photo.w * s;
    const ph = L.photo.h * s;
    if (state.photo) {
      drawMainPhotoInBox(ctx, state.photo, px, py, pw, ph);
    } else {
      ctx.fillStyle = '#D3D4D6';
      ctx.fillRect(px, py, pw, ph);
      drawSilhouette(ctx, px, py + ph * 0.2, pw, ph * 0.8, '#BFC1C4');
    }

    // Paragraphs: one size for all, the largest that fits the column.
    // Units: a word plus anything glued to it ("ROUND" + ","), wrapped together.
    const unitsOf = tokens => tokens.reduce((list, t) => {
      const token = { text: t.text.toUpperCase(), em: t.em };
      if (t.tight && list.length) list[list.length - 1].parts.push(token);
      else list.push({ parts: [token], get text() { return this.parts.map(p => p.text).join(''); } });
      return list;
    }, []);
    const paras = data.bullets.map(T.parseEmphasis).filter(words => words.length).map(unitsOf);
    if (paras.length) {
      const maxW = L.text.w * s;
      const colH = (L.bottom - L.top) * s;
      const minGap = 56 * s;
      let size = 48 * s;
      let laid = [];
      for (; size >= 24 * s; size -= 1) {
        ctx.font = boldFont(size);
        laid = paras.map(units => wrap(ctx, units, maxW));
        const lh = size * 1.1;
        const total = laid.reduce((sum, lines) => sum + lines.length * lh, 0) + minGap * (paras.length - 1);
        if (total <= colH && laid.every(lines => lines.every(line => ctx.measureText(line.map(w => w.text).join(' ')).width <= maxW))) break;
      }
      size = Math.max(24 * s, size);
      ctx.font = boldFont(size);
      const lh = size * 1.1;
      const cap = capOf(ctx, size);
      const textH = laid.reduce((sum, lines) => sum + lines.length * lh, 0);
      const gap = paras.length > 1 ? Math.min(120 * s, Math.max(minGap, (colH - textH) / (paras.length - 1))) : 0;
      const blockH = textH + gap * (paras.length - 1);
      let y = L.top * s + Math.max(0, (colH - blockH) / 2) - (lh - cap) / 2;
      const space = ctx.measureText(' ').width;
      laid.forEach((lines, p) => {
        // ES square bullet (the guide's blue square), centred on the first line's caps.
        const first = y + (lh - cap) / 2 + cap;
        const sq = Math.round(Math.max(10, size * 0.32));
        ctx.fillStyle = T.COLORS.esBlue;
        ctx.fillRect(L.bulletX * s, first - cap / 2 - sq / 2, sq, sq);
        lines.forEach((line, n) => {
          const base = y + (lh - cap) / 2 + cap + n * lh;
          let x = L.text.x * s;
          // Emphasis: a grey marker behind each run of marked words.
          let run = null;
          const flush = () => {
            if (!run) return;
            ctx.fillStyle = '#C4C6C9';
            ctx.fillRect(run.x - 6 * s, base - cap - 7 * s, run.w + 12 * s, cap + 14 * s);
            run = null;
          };
          const runs = [];
          line.forEach((unit, i) => {
            unit.parts.forEach(part => {
              const w = ctx.measureText(part.text).width;
              if (part.em) {
                if (run) run.w = x + w - run.x; else run = { x, w };
              } else if (run) { runs.push(run); run = null; }
              x += w;
            });
            if (i < line.length - 1) x += space;
          });
          if (run) runs.push(run);
          runs.forEach(r => { run = r; flush(); });
          x = L.text.x * s;
          ctx.fillStyle = T.COLORS.ink;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          line.forEach(unit => {
            unit.parts.forEach(part => {
              ctx.fillText(part.text, x, base);
              x += ctx.measureText(part.text).width;
            });
            x += space;
          });
        });
        y += lines.length * lh;
        if (p < laid.length - 1) {
          rule(ctx, 1, (y + gap / 2) / 1, T.FRAME.left * s, (L.photo.x - 40) * s, { dashed: true, width: 2 * s, alpha: 0.5 });
          y += gap;
        }
      });
    }
    finish(ctx, W, H, s);
  }

  // ─── Three-Up Panels ──────────────────────────────────────────────────────
  const PILL_PAD = () => ({
    l: (typeof PILL_PAD_LEFT !== 'undefined' ? PILL_PAD_LEFT : 18.4) / 130,
    r: (typeof PILL_PAD_RIGHT !== 'undefined' ? PILL_PAD_RIGHT : 21.9) / 130,
  });
  // The largest pill size at which these name lines fit maxW (staggered).
  function pillSizeFor(ctx, lines, maxW, s) {
    const { l: padL, r: padR } = PILL_PAD();
    let size = 58 * s;
    for (; size > 24 * s; size -= 1) {
      ctx.font = headFont(size);
      const widest = Math.max(0, ...lines.map((line, i) => ctx.measureText(line).width + size * (padL + padR) + (i ? size * 0.38 : 0)));
      if (widest <= maxW) break;
    }
    return size;
  }
  function drawNamePills(ctx, lines, x, bottom, size, s) {
    if (!lines.length) return bottom;
    const { l: padL, r: padR } = PILL_PAD();
    // The ES stagger scales with the pill (22px at full size).
    const stagger = size * 0.38;
    ctx.font = headFont(size);
    const pillH = Math.round(size * 0.94);
    const cap = capOf(ctx, size);
    const gap = 2 * s;
    let y = bottom - lines.length * pillH - (lines.length - 1) * gap;
    const top = y;
    lines.forEach((line, i) => {
      const w = ctx.measureText(line).width + size * (padL + padR);
      const px = x + (i ? stagger : 0);
      ctx.fillStyle = T.COLORS.esBlue;
      ctx.fillRect(px, y, w, pillH);
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(line, px + size * padL, y + (pillH - cap) / 2 + cap);
      y += pillH + gap;
    });
    return top;
  }
  function drawThreeUpPost(ctx, W, H, s) {
    photoDraws.length = 0;
    const data = dataOf('three-up');
    const frame = drawFrame(ctx, W, H, s, data.title);
    const L = T.threeUp.layout(data.panels.length, swipeOn(), frame.top);
    // One type size for every panel's pills and captions (the smallest any
    // panel needs), and the pills on one line across the panels.
    const padOf = box => Math.max(14, Math.min(22, box.w * 0.07)) * s;
    const innerOf = box => box.w * s - padOf(box) * 2;
    // A long hyphenated surname may take a third pill rather than shrink every panel.
    // ONE pill size for the whole set (owner, 2026-11-30): the largest size at
    // which every panel's name fits its panel, each name breaking onto more
    // lines (first name / surname, then after a hyphen) before anything shrinks.
    const options = data.panels.map(p => {
      const two = T.nameLines(p.name);
      const three = T.nameLines(p.name, true);
      return three.length > two.length ? [two, three] : [two];
    });
    const bestFit = (opts, i) => Math.max(...opts.map(lines => pillSizeFor(ctx, lines, innerOf(L.panels[i]), s)));
    const pillSize = Math.min(...options.map(bestFit));
    // Each panel: the fewest lines that hold the name at that size.
    const pillLines = options.map((opts, i) => opts.find(lines => pillSizeFor(ctx, lines, innerOf(L.panels[i]), s) >= pillSize) || opts[opts.length - 1]);
    const pillFits = pillLines.map(() => pillSize);
    const captionFit = data.panels.map((p, i) => {
      const words = p.caption.split(/\s+/).filter(Boolean).map(text => ({ text }));
      let size = 32 * s;
      for (; size > 17 * s; size -= 1) {
        ctx.font = boldFont(size);
        const lines = wrap(ctx, words, innerOf(L.panels[i]));
        if (lines.length <= 3 && lines.every(line => ctx.measureText(line.map(w2 => w2.text).join(' ')).width <= innerOf(L.panels[i]))) break;
      }
      return size;
    });
    const captionSize = Math.max(17 * s, Math.min(...captionFit));
    ctx.font = boldFont(captionSize);
    const captionCap = capOf(ctx, captionSize);
    const captionLh = captionSize * 1.08;
    const captionLines = data.panels.map((p, i) => wrap(ctx, p.caption.split(/\s+/).filter(Boolean).map(text => ({ text })), innerOf(L.panels[i])));
    const maxCaptionLines = Math.max(0, ...captionLines.map(lines => lines.length));
    const captionBlock = maxCaptionLines ? captionCap + (maxCaptionLines - 1) * captionLh + 16 * s : 0;
    data.panels.forEach((panel, i) => {
      const box = L.panels[i];
      const x = box.x * s;
      const y = box.y * s;
      const w = box.w * s;
      const h = box.h * s;
      ctx.fillStyle = '#2A2D34';
      ctx.fillRect(x, y, w, h);
      if (!drawSlotPhoto(ctx, panel.photo, x, y, w, h, { anchorY: 0.34, share: 0 })) drawSilhouette(ctx, x, y + h * 0.08, w, h * 0.6, 'rgba(255,255,255,0.12)');
      // A dark fade for the words (inside the panel only).
      const fade = ctx.createLinearGradient(0, y + h, 0, y + h * 0.5);
      fade.addColorStop(0, 'rgba(0,0,0,0.88)');
      fade.addColorStop(0.55, 'rgba(0,0,0,0.5)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(x, y + h * 0.5, w, h * 0.5);

      const pad = padOf(box);
      const bottom = y + h - pad;
      // Caption: white caps, up to 3 lines, top-aligned under the pills.
      const pillsBottom = bottom - captionBlock;
      const lines = captionLines[i];
      if (lines.length) {
        ctx.font = boldFont(captionSize);
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        lines.forEach((line, n) => ctx.fillText(line.map(w2 => w2.text).join(' '), x + pad, pillsBottom + 16 * s + captionCap + n * captionLh));
      }
      drawNamePills(ctx, pillLines[i], x + pad, pillsBottom, Math.min(pillSize, pillFits[i]), s);
    });
    finish(ctx, W, H, s);
  }

  // ─── Power Rankings Grid ──────────────────────────────────────────────────
  // ES chevron: the "SWIPE >>" double chevron, turned up (green) or down (red).
  function drawChevron(ctx, x, y, w, h, dir, color) {
    const polys = T.chevronPolys(0.34);
    ctx.save();
    ctx.fillStyle = color;
    polys.forEach(poly => {
      ctx.beginPath();
      poly.forEach(([px, py], i) => {
        const yy = dir === 'down' ? 1 - py : py;
        if (i) ctx.lineTo(x + px * w, y + yy * h); else ctx.moveTo(x + px * w, y + yy * h);
      });
      ctx.closePath();
      ctx.fill();
    });
    ctx.restore();
  }
  const chevronDraws = []; // (QA) { dir, color, x, y, w, h }
  function drawPowerRankingsPost(ctx, W, H, s) {
    photoDraws.length = 0;
    chevronDraws.length = 0;
    const data = dataOf('power-rankings');
    const frame = drawFrame(ctx, W, H, s, data.title);
    const rows = data.rows.length ? data.rows : [];
    const L = T.powerRankings.layout(Math.max(1, rows.length), swipeOn(), frame.top);
    rows.forEach((row, i) => {
      const c = L.cells[i];
      const x = c.x * s;
      const y = c.y * s;
      const w = c.w * s;
      const h = c.h * s;
      const team = teamOf(row.team);
      const stripH = Math.round(Math.max(24, Math.min(40, c.h * 0.25))) * s;
      // Card + white strip.
      ctx.fillStyle = '#F7F7F7';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x, y + h - stripH, w, stripH);
      ctx.save();
      ctx.strokeStyle = 'rgba(17,17,17,0.12)';
      ctx.lineWidth = Math.max(1, s);
      ctx.beginPath();
      ctx.moveTo(x, y + h - stripH);
      ctx.lineTo(x + w, y + h - stripH);
      ctx.stroke();
      ctx.restore();

      // Logo, centred in the card above the strip (right of the rank tab).
      const tab = Math.round(Math.max(28, Math.min(48, c.h * 0.36))) * s;
      // Logos 15% larger than a padded fit (coordinator, 2026-11-30): they
      // may use the card down to 2px above the strip and reach the tab's edge.
      const areaY = y + 2 * s;
      const areaH = h - stripH - 4 * s;
      const padded = Math.min(h - stripH - 12 * s, w - tab * 2 - 12 * s);
      const logoBox = Math.min(padded * 1.15, areaH, w - tab * 2 + 4 * s);
      if (team) {
        call('drawStatTemplateLogo', ctx, { src: teamSrc(team) }, x + (w - logoBox) / 2, areaY + (areaH - logoBox) / 2, logoBox, logoBox, s);
      } else if (row.name) {
        const size = fitLines(ctx, [row.name.toUpperCase()], w - tab - 16 * s, 26 * s, 12 * s, boldFont);
        ctx.fillStyle = T.COLORS.ink;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(row.name.toUpperCase(), x + tab + (w - tab) / 2, areaY + areaH / 2);
        void size;
      }
      // Rank tab in the team's colour (white or black number, whichever reads).
      const fill = teamFill(team, T.COLORS.ink);
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, tab, tab);
      const rank = String(row.rank || i + 1);
      const rSize = fitLines(ctx, [rank], tab - 8 * s, tab * 0.66, 12 * s, boldFont);
      const rCap = capOf(ctx, rSize);
      ctx.fillStyle = inkOn(fill);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(rank, x + tab / 2, y + (tab + rCap) / 2);

      // Movement: ES chevron + number (green up, red down), a dash when level.
      const move = T.powerRankings.changeOf(row.change);
      const mSize = Math.round(stripH * 0.62);
      ctx.font = boldFont(mSize);
      const mCap = capOf(ctx, mSize);
      const midY = y + h - stripH / 2;
      ctx.textBaseline = 'alphabetic';
      if (move.dir === 'same') {
        ctx.fillStyle = T.COLORS.same;
        ctx.fillRect(x + w / 2 - 9 * s, midY - 1.5 * s, 18 * s, 3 * s);
      } else {
        const color = move.dir === 'up' ? T.COLORS.up : T.COLORS.down;
        const num = String(move.n);
        const chW = Math.round(stripH * 0.42);
        const chH = Math.round(stripH * 0.5);
        const numW = ctx.measureText(num).width;
        const total = chW + 6 * s + numW;
        const left = x + (w - total) / 2;
        drawChevron(ctx, left, midY - chH / 2, chW, chH, move.dir, color);
        chevronDraws.push({ dir: move.dir, color, x: left, y: midY - chH / 2, w: chW, h: chH, cell: i });
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.fillText(num, left + chW + 6 * s, midY + mCap / 2);
      }
    });
    ctx.textAlign = 'left';
    finish(ctx, W, H, s);
  }

  // ─── Shared text blocks ───────────────────────────────────────────────────
  // Paragraphs (the person's line breaks) wrapped to maxW: the largest size
  // from start down to min at which they fit maxH. -> { size, lh, paras, height, gap }
  function fitParagraphs(ctx, paragraphs, maxW, maxH, start, min, font, lhK = 1.16, paraGapK = 0.5) {
    const words = paragraphs.map(p => String(p).split(/\s+/).filter(Boolean).map(text => ({ text })));
    const measure = size => {
      ctx.font = font(size);
      const laid = words.map(list => wrap(ctx, list, maxW));
      const lh = size * lhK;
      const height = laid.reduce((sum, lines) => sum + lines.length * lh, 0) + size * paraGapK * Math.max(0, laid.length - 1);
      const wide = laid.every(lines => lines.every(line => ctx.measureText(line.map(w => w.text).join(' ')).width <= maxW));
      return { laid, lh, height, wide };
    };
    let size = start;
    for (; size > min; size -= 1) {
      const m = measure(size);
      if (m.height <= maxH && m.wide) break;
    }
    size = Math.max(min, size);
    const m = measure(size);
    return { size, lh: m.lh, paras: m.laid.map(lines => lines.map(line => line.map(w => w.text).join(' '))), height: m.height, gap: size * paraGapK };
  }
  // -> the y of the last baseline.
  function drawParagraphs(ctx, fit, x, y, color, font) {
    if (font) ctx.font = font(fit.size);
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const cap = capOf(ctx, fit.size);
    // The first line's caps sit at the top of the block.
    let yy = y + cap + (fit.lh - fit.size) / 2;
    let lastBase = yy;
    fit.paras.forEach((lines, p) => {
      lines.forEach(line => { ctx.fillText(line, x, yy); lastBase = yy; yy += fit.lh; });
      if (p < fit.paras.length - 1) yy += fit.gap;
    });
    return lastBase;
  }
  // One solid ES pill with its words (Acumin Black, caps). -> its box.
  function drawPill(ctx, text, x, y, size, s, { bg = T.COLORS.esBlue, ink = '#FFFFFF', maxW = 980 * s, alignRight = false } = {}) {
    const { l: padL, r: padR } = PILL_PAD();
    let fsize = size;
    ctx.font = headFont(fsize);
    while (fsize > 16 * s && ctx.measureText(text).width + fsize * (padL + padR) > maxW) { fsize -= 1; ctx.font = headFont(fsize); }
    const h = Math.round(fsize * 0.94);
    const w = ctx.measureText(text).width + fsize * (padL + padR);
    const left = alignRight ? x - w : x;
    ctx.fillStyle = bg;
    ctx.fillRect(left, y, w, h);
    const cap = capOf(ctx, fsize);
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, left + fsize * padL, y + (h - cap) / 2 + cap);
    return { x: left, y, w, h };
  }

  // ─── Quote Card ───────────────────────────────────────────────────────────
  function drawQuoteCardPost(ctx, W, H, s) {
    photoDraws.length = 0;
    const d = dataOf('quote-card');
    const hasTitle = Boolean(String(d.title || '').trim());
    const frame = drawFrame(ctx, W, H, s, d.title, { rule: hasTitle, markLeft: swipeOn() });
    const quote = String(d.quote || '').trim();
    const speaker = String(d.speaker || '').trim().toUpperCase();
    const context = String(d.context || '').trim().toUpperCase();
    const attrH = speaker ? 56 : 0;
    const attrGap = speaker ? 30 : 0;
    // The layout fits the quote: measured with the smallest photo band, then
    // the photos take every pixel the quote leaves (no empty gap under them).
    const minL = T.quoteCard.layout(d.photoCount, swipeOn(), frame.top, 0.4);
    const contentH = minL.bottom - minL.top;
    const minRoomTop = minL.photos[0].y + minL.photos[0].h + 50;
    const probe = fitParagraphs(ctx, quote ? quote.split('\n') : [], minL.text.w * s, (minL.bottom - minRoomTop - attrH - attrGap) * s, 60 * s, 24 * s, boldFont, 1.14, 0.45);
    const needH = probe.height / s + attrH + attrGap + 50 + 24;
    const L = T.quoteCard.layout(d.photoCount, swipeOn(), frame.top, (contentH - needH) / contentH);
    L.photos.forEach((box, i) => {
      const x = box.x * s; const y = box.y * s; const w = box.w * s; const h = box.h * s;
      ctx.fillStyle = '#2A2D34';
      ctx.fillRect(x, y, w, h);
      if (!drawSlotPhoto(ctx, d.photos[i], x, y, w, h, { anchorY: 0.36, share: 0 })) drawSilhouette(ctx, x, y + h * 0.1, w, h * 0.9, 'rgba(255,255,255,0.12)');
    });
    const bandBottom = L.photos[0].y + L.photos[0].h;
    // The ES blue rule under the photos ties the quote to them.
    ctx.fillStyle = T.COLORS.esBlue;
    ctx.fillRect(T.FRAME.left * s, bandBottom * s, (T.FRAME.right - T.FRAME.left) * s, 10 * s);
    const roomTop = bandBottom + 50;
    const roomH = L.bottom - roomTop - attrH - attrGap;
    // The quote, in the person's words and casing, as large as the room allows.
    const fit = fitParagraphs(ctx, quote ? quote.split('\n') : [], L.text.w * s, roomH * s, 60 * s, 24 * s, boldFont, 1.14, 0.45);
    const blockH = fit.height / s + attrH + attrGap;
    const startY = roomTop + Math.max(0, (L.bottom - roomTop - blockH) / 2);
    // The ES quote mark, ES blue, beside the first line.
    ctx.save();
    const markSize = Math.min(210, Math.max(120, fit.size / s * 3)) * s;
    ctx.font = headFont(markSize);
    ctx.fillStyle = T.COLORS.esBlue;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('“', T.FRAME.left * s, startY * s + markSize * 0.72);
    ctx.restore();
    if (quote) drawParagraphs(ctx, fit, L.text.x * s, startY * s, T.COLORS.ink, boldFont);
    if (speaker) {
      const y = (startY + fit.height / s + attrGap) * s;
      const pill = drawPill(ctx, speaker, L.text.x * s, y, 50 * s, s, { maxW: L.text.w * s });
      if (context) {
        const left = pill.x + pill.w + 18 * s;
        const room = L.text.x * s + L.text.w * s - left;
        if (room > 120 * s) {
          const size = fitLines(ctx, [context], room, 32 * s, 16 * s, boldFont);
          ctx.fillStyle = '#4A4E55';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(context, left, pill.y + (pill.h + capOf(ctx, size)) / 2);
        }
      }
    }
    ctx.textAlign = 'left';
    finish(ctx, W, H, s);
  }

  // ─── Multi-Panel ──────────────────────────────────────────────────────────
  const MULTI_FRAME = { headK: 0.15, headMin: 72, headMax: 96, pad: 22, bullet: 30 };
  function drawMultiPanelPost(ctx, W, H, s) {
    photoDraws.length = 0;
    const d = dataOf('multi-panel');
    const frame = drawFrame(ctx, W, H, s, d.title, { markLeft: swipeOn() });
    const L = T.multiPanel.layout(d.sections.length, swipeOn(), frame.top);
    const headOf = card => Math.round(Math.max(MULTI_FRAME.headMin, Math.min(MULTI_FRAME.headMax, card.h * MULTI_FRAME.headK)));
    const textW = card => (card.w - MULTI_FRAME.pad * 2 - MULTI_FRAME.bullet) * s;
    const wordsOf = line => line.toUpperCase().split(/\s+/).filter(Boolean).map(text => ({ text }));
    // One size for every card's lines: the largest at which each card's
    // sub-label and lines (2 lines each at most) fit its body.
    const fits = d.sections.map((sec, i) => {
      const card = L.cards[i];
      const bodyH = (card.h - headOf(card) - MULTI_FRAME.pad * 2) * s;
      let size = 56 * s;
      for (; size > 18 * s; size -= 1) {
        ctx.font = boldFont(size);
        const laid = sec.lines.filter(Boolean).map(line => wrap(ctx, wordsOf(line), textW(card)));
        if (laid.some(l => l.length > 2 || l.some(row => ctx.measureText(row.map(t => t.text).join(' ')).width > textW(card)))) continue;
        const total = laid.reduce((sum, l) => sum + l.length * size * 1.08, 0) + size * 0.62 * Math.max(0, laid.length - 1) + (sec.sub ? size * 1.5 : 0);
        if (total <= bodyH) break;
      }
      return size;
    });
    const lineSize = Math.max(18 * s, Math.min(...fits));
    // Short sections: the cards fit their words (never tall empty cards); the
    // grid sits a little above the middle of the frame.
    {
      ctx.font = boldFont(lineSize);
      const contentOf = (sec, card) => {
        const laid = sec.lines.filter(Boolean).map(line => wrap(ctx, wordsOf(line), textW(card)));
        return (laid.reduce((sum, l) => sum + l.length * lineSize * 1.08, 0) + lineSize * 0.62 * Math.max(0, laid.length - 1) + (sec.sub ? lineSize * 1.5 : 0)) / s;
      };
      const need = Math.max(...d.sections.map((sec, i) => headOf(L.cards[i]) + MULTI_FRAME.pad * 2 + contentOf(sec, L.cards[i]) + 24));
      const cardH = L.cards[0].h;
      if (need < cardH) {
        const gridH = L.rows * need + L.gap * (L.rows - 1);
        const shift = Math.max(0, (L.bottom - L.top - gridH) * 0.4);
        L.cards.forEach((card, i) => { const row = Math.floor(i / L.cols); card.h = need; card.y = L.top + shift + row * (need + L.gap); });
      }
    }
    const logoRoomOf = (card, team) => (team ? headOf(card) - 6 : 0);
    const headSize = Math.min(...d.sections.map((sec, i) => fitLines(ctx, [sec.head.toUpperCase() || ' '], (L.cards[i].w - MULTI_FRAME.pad * 2 - logoRoomOf(L.cards[i], teamOf(sec.team))) * s, 46 * s, 18 * s, headFont)));
    d.sections.forEach((sec, i) => {
      const card = L.cards[i];
      const x = card.x * s; const y = card.y * s; const w = card.w * s; const h = card.h * s;
      const hh = headOf(card) * s;
      const team = teamOf(sec.team);
      const fill = teamFill(team, T.COLORS.ink);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, w, hh);
      // The team's logo on a white tile at the bar's end.
      const logo = team && g('getListicleLogoImage') ? getListicleLogoImage(teamSrc(team)) : null;
      if (logo && logo.naturalWidth > 0) {
        const box = hh - 16 * s;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(x + w - box - 8 * s, y + 8 * s, box, box);
        const k = Math.min((box - 10 * s) / logo.naturalWidth, (box - 10 * s) / logo.naturalHeight);
        ctx.drawImage(logo, x + w - box - 8 * s + (box - logo.naturalWidth * k) / 2, y + 8 * s + (box - logo.naturalHeight * k) / 2, logo.naturalWidth * k, logo.naturalHeight * k);
      }
      if (sec.head) {
        ctx.font = headFont(headSize);
        const cap = capOf(ctx, headSize);
        ctx.fillStyle = inkOn(fill);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(sec.head.toUpperCase(), x + MULTI_FRAME.pad * s, y + (hh + cap) / 2);
      }
      // Body: the sub-label in ES blue, then square-bulleted lines.
      let yy = y + hh + MULTI_FRAME.pad * s;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      if (sec.sub) {
        const subSize = fitLines(ctx, [sec.sub.toUpperCase()], w - MULTI_FRAME.pad * 2 * s, lineSize * 0.86, 14 * s, boldFont);
        ctx.fillStyle = T.COLORS.esBlue;
        ctx.fillText(sec.sub.toUpperCase(), x + MULTI_FRAME.pad * s, yy + capOf(ctx, subSize));
        yy += lineSize * 1.5;
      }
      ctx.font = boldFont(lineSize);
      const cap = capOf(ctx, lineSize);
      const lines = sec.lines.filter(Boolean);
      lines.forEach((line, n) => {
        const rows = wrap(ctx, wordsOf(line), textW(card));
        const sq = Math.round(Math.max(8 * s, lineSize * 0.3));
        ctx.fillStyle = T.COLORS.esBlue;
        ctx.fillRect(x + MULTI_FRAME.pad * s, yy + cap / 2 - sq / 2, sq, sq);
        ctx.fillStyle = T.COLORS.ink;
        rows.forEach((row, r) => ctx.fillText(row.map(t => t.text).join(' '), x + (MULTI_FRAME.pad + MULTI_FRAME.bullet) * s, yy + cap + r * lineSize * 1.08));
        yy += rows.length * lineSize * 1.08 + (n < lines.length - 1 ? lineSize * 0.62 : 0);
      });
    });
    ctx.textAlign = 'left';
    finish(ctx, W, H, s);
  }

  // ─── Bracket ──────────────────────────────────────────────────────────────
  // One picture 1080 x span wide; this slide shows its part (0 or 1) of it.
  function drawBracketPost(ctx, W, H, s) {
    photoDraws.length = 0;
    const d = dataOf('bracket');
    const part = d.span === 2 ? d.part : 0;
    // The rule runs on across the seam so the two slides read as one picture.
    const frame = drawFrame(ctx, W, H, s, d.title, { markLeft: swipeOn(), showTitle: part === 0, ruleFrom: part === 1 ? 0 : T.FRAME.left, ruleTo: d.span === 2 && part === 0 ? 1080 : T.FRAME.right });
    const L = T.bracket.layout(d, swipeOn(), frame.top);
    const ink = T.COLORS.ink;
    ctx.save();
    ctx.translate(-part * 1080 * s, 0);
    // Labels: each side's name as an ink pill over its outer round, round names in ES blue.
    const labelY = frame.top;
    // One size for every round name (the longest sets it), so the columns read as a set.
    const roundSize = Math.min(26 * s, ...L.cols.map(col => fitLines(ctx, [String(col.round.name || '').toUpperCase() || ' '], col.w * s, 26 * s, 13 * s, boldFont)));
    L.cols.forEach(col => {
      const side = col.kind === 'round' ? d.sides[col.side] : null;
      if (side?.name && col.r === 0) drawPill(ctx, side.name.toUpperCase(), (col.dir === -1 ? col.x + col.w : col.x) * s, labelY * s, 40 * s, s, { bg: ink, maxW: col.w * s, alignRight: col.dir === -1 });
      const name = String(col.round.name || '').toUpperCase();
      if (!name) return;
      ctx.font = boldFont(roundSize);
      ctx.fillStyle = T.COLORS.esBlue;
      ctx.textAlign = col.dir === -1 ? 'right' : col.dir === 0 ? 'center' : 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(name, (col.dir === -1 ? col.x + col.w : col.dir === 0 ? col.x + col.w / 2 : col.x) * s, (labelY + 82) * s);
    });
    // Connectors: each game's inner edge to the next column's games (a bus line).
    ctx.strokeStyle = '#3A3D44';
    ctx.lineWidth = Math.max(1, 3 * s);
    // from: the outer column, to: the column nearer the final.
    const link = (from, to) => {
      const A = L.cards[from];
      const B = L.cards[to];
      if (!A?.length || !B?.length) return;
      const right = L.cols[to].x > L.cols[from].x;
      const ax = right ? A[0].x + A[0].w : A[0].x;
      const bx = right ? B[0].x : B[0].x + B[0].w;
      const mid = (ax + bx) / 2;
      ctx.beginPath();
      A.forEach(c => { ctx.moveTo(ax * s, c.cy * s); ctx.lineTo(mid * s, c.cy * s); });
      B.forEach(c => { ctx.moveTo(mid * s, c.cy * s); ctx.lineTo(bx * s, c.cy * s); });
      const ys = [...A, ...B].map(c => c.cy);
      ctx.moveTo(mid * s, Math.min(...ys) * s);
      ctx.lineTo(mid * s, Math.max(...ys) * s);
      ctx.stroke();
    };
    for (let i = 0; i < L.cols.length - 1; i += 1) {
      const a = L.cols[i];
      const b = L.cols[i + 1];
      if (a.kind === 'round' && b.kind === 'round' && a.side === b.side) { if (a.dir === 1) link(i, i + 1); else link(i + 1, i); }
      else if (b.kind === 'final' && a.kind === 'round') link(i, i + 1);
      else if (a.kind === 'final' && b.kind === 'round') link(i + 1, i);
    }
    // Game cards: two seeded rows, the pick in ink with an ES blue edge, the
    // other team greyed, the score in a dark box (a strip under the rows on
    // a narrow column, so the names keep their room). Every team name is
    // one size across the whole bracket (both slides).
    // Narrow anywhere: every card uses the score strip (both slides alike).
    const compactAll = L.cards.flat().some(card => card.w < 300);
    const geom = card => {
      const w = card.w * s; const h = card.h * s;
      const compact = compactAll;
      const stripH = compact && card.game.score ? Math.min(46 * s, h * 0.24) : 0;
      const scoreW = !compact && card.game.score ? Math.min(124, Math.max(72, card.w * 0.3)) * s : 0;
      const rowH = (h - stripH) / 2;
      const seedW = Math.min(rowH * 0.62, (compact ? 40 : 50) * s);
      const hasSeed = Boolean(card.game.a.seed || card.game.b.seed);
      const nameX = (hasSeed ? 28 * s + seedW : 22 * s);
      const nameW = w - scoreW - 10 * s - nameX;
      return { compact, stripH, scoreW, rowH, seedW, nameX, nameW };
    };
    const nameSizeAll = Math.min(...L.cards.flat().map(card => {
      const g = geom(card);
      return Math.min(...[card.game.a, card.game.b].map(t => fitLines(ctx, [String(t.name || '').toUpperCase() || ' '], g.nameW, Math.min(48 * s, g.rowH * 0.6), 12 * s, headFont)));
    }), 48 * s);
    L.cards.forEach((list, ci) => {
      const col = L.cols[ci];
      list.forEach(card => {
        const game = card.game;
        const x = card.x * s; const y = card.y * s; const w = card.w * s; const h = card.h * s;
        const g = geom(card);
        const { scoreW, rowH, seedW, stripH } = g;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(x, y, w, h);
        const nameX = x + g.nameX;
        const nameSize = nameSizeAll;
        ['a', 'b'].forEach((k, r) => {
          const t = game[k];
          const ry = y + r * rowH;
          const won = game.winner === k;
          if (won) { ctx.fillStyle = T.COLORS.esBlue; ctx.fillRect(x, ry, 8 * s, rowH); }
          if (t.seed) {
            ctx.fillStyle = won || !game.winner ? ink : '#9A9DA3';
            ctx.fillRect(x + 16 * s, ry + (rowH - seedW) / 2, seedW, seedW);
            const ss = fitLines(ctx, [t.seed], seedW - 8 * s, seedW * 0.62, 10 * s, boldFont);
            ctx.fillStyle = '#FFFFFF';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            ctx.fillText(t.seed, x + 16 * s + seedW / 2, ry + (rowH + capOf(ctx, ss)) / 2);
          }
          ctx.font = headFont(nameSize);
          ctx.fillStyle = won || !game.winner ? ink : '#8A8D93';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(String(t.name || '').toUpperCase(), nameX, ry + (rowH + capOf(ctx, nameSize)) / 2);
        });
        ctx.fillStyle = 'rgba(17,17,17,0.12)';
        ctx.fillRect(x + 8 * s, y + rowH - s, w - scoreW - 8 * s, Math.max(1, 2 * s));
        if (game.score && stripH) {
          ctx.fillStyle = T.COLORS.statBox;
          ctx.fillRect(x, y + h - stripH, w, stripH);
          const ss = fitLines(ctx, [game.score], w - 20 * s, stripH * 0.62, 12 * s, boldFont);
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(game.score, x + w / 2, y + h - stripH + (stripH + capOf(ctx, ss)) / 2);
        } else if (game.score) {
          ctx.fillStyle = T.COLORS.statBox;
          ctx.fillRect(x + w - scoreW, y, scoreW, h);
          const ss = fitLines(ctx, [game.score], scoreW - 14 * s, Math.min(44 * s, h * 0.3), 12 * s, boldFont);
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(game.score, x + w - scoreW / 2, y + (h + capOf(ctx, ss)) / 2);
        }
        // The final: its label and the champion as the person typed them, under the card.
        if (col.kind === 'final') {
          let yy = y + h + 34 * s;
          const label = String(d.final.label || '').toUpperCase();
          if (label) {
            const ls = fitLines(ctx, [label], w, 28 * s, 13 * s, boldFont);
            ctx.fillStyle = T.COLORS.esBlue;
            ctx.textAlign = 'center';
            ctx.fillText(label, x + w / 2, yy + capOf(ctx, ls));
            yy += Math.max(ls * 1.6, 34 * s);
          }
          const champ = String(d.final.champion || '').toUpperCase();
          if (champ) {
            const size = Math.min(60 * s, Math.max(24 * s, w * 0.15));
            ctx.font = headFont(size);
            const { l: padL, r: padR } = PILL_PAD();
            const pw = Math.min(w, ctx.measureText(champ).width + size * (padL + padR));
            drawPill(ctx, champ, x + (w - pw) / 2, yy, size, s, { maxW: w });
          }
        }
      });
    });
    ctx.restore();
    ctx.textAlign = 'left';
    finish(ctx, W, H, s);
  }

  // ─── Question ─────────────────────────────────────────────────────────────
  function drawQuestionPost(ctx, W, H, s) {
    photoDraws.length = 0;
    const d = dataOf('question');
    const hasTitle = Boolean(String(d.title || '').trim());
    const frame = drawFrame(ctx, W, H, s, d.title, { rule: hasTitle, markLeft: swipeOn() });
    const L = T.question.layout(swipeOn(), frame.top, Boolean(d.body));
    let top = L.top;
    if (d.body) {
      const fit = fitParagraphs(ctx, d.body.split('\n'), L.body.w * s, (L.bottom - L.top) * 0.38 * s, 46 * s, 26 * s, boldFont, 1.18, 0.4);
      drawParagraphs(ctx, fit, L.body.x * s, top * s, '#24272C', boldFont);
      top += fit.height / s + 46;
    }
    // The question: white Acumin caps in an ES blue block, as big as it fits.
    const q = String(d.question || '').toUpperCase();
    const pad = L.block.pad;
    const maxBlockH = L.bottom - top;
    const fit = fitParagraphs(ctx, q ? q.split('\n') : [], (L.block.w - pad * 2) * s, (maxBlockH - pad * 2) * s, 112 * s, 36 * s, headFont, 1, 0.3);
    const blockH = Math.min(maxBlockH, Math.max(300, fit.height / s + pad * 2));
    const by = top + Math.max(0, (maxBlockH - blockH) * (d.body ? 0.5 : 0.42));
    ctx.fillStyle = T.COLORS.esBlue;
    ctx.fillRect(L.block.x * s, by * s, L.block.w * s, blockH * s);
    if (q) drawParagraphs(ctx, fit, (L.block.x + pad) * s, (by + (blockH - fit.height / s) / 2) * s, '#FFFFFF', headFont);
    finish(ctx, W, H, s);
  }

  // ─── Panels ───────────────────────────────────────────────────────────────
  const CSS = `
    .tpl4-fields { gap: 14px; }
    .tpl4-fields .pill-entry { min-height: 42px; border-radius: 14px; }
    .tpl4-list { display: grid; gap: 10px; }
    .tpl4-card { display: grid; gap: 10px; padding: 12px; border: 1px solid var(--es-line); border-radius: 14px; background: var(--es-bg); }
    .tpl4-card__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--es-ink-2); font: 600 13px/1.2 var(--es-font-ui); }
    .tpl4-row2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; align-items: start; }
    .tpl4-row2 > label, .tpl4-stats > label { align-content: start; }
    body .app .panel .tpl4-fields > div.listicle-field-label { display: grid; gap: var(--panel-label-gap, 8px); align-content: start; }
    .tpl4-stats { display: grid; grid-template-columns: repeat(var(--tpl4-cols, 3), minmax(0, 1fr)); gap: 8px; }
    .tpl4-stats .pill-entry { text-align: center; padding-inline: 6px; }
    .tpl4-photo { display: grid; grid-template-columns: 64px minmax(0, 1fr); gap: 10px; align-items: start; }
    .tpl4-photo__thumb { position: relative; width: 64px; height: 64px; padding: 0; overflow: hidden; border: 1px solid var(--es-line); border-radius: 10px; background: #2A2D34; cursor: crosshair; }
    .tpl4-photo__thumb img { width: 100%; height: 100%; object-fit: contain; display: block; }
    .tpl4-photo__thumb[disabled] { cursor: default; }
    .tpl4-photo__dot { position: absolute; width: 12px; height: 12px; margin: -6px 0 0 -6px; border: 2px solid #FFFFFF; border-radius: 50%; box-shadow: 0 0 0 1px rgb(0 0 0 / .5); pointer-events: none; }
    .tpl4-photo__body { display: grid; gap: 6px; min-width: 0; }
    .tpl4-photo__name { overflow: hidden; color: var(--es-ink-3); font: 400 13px/1.3 var(--es-font-ui); text-overflow: ellipsis; white-space: nowrap; }
    .tpl4-photo__actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .tpl4-photo__zoom { display: flex; align-items: center; gap: 8px; color: var(--es-ink-3); font: 500 12px/1 var(--es-font-ui); }
    .tpl4-photo__zoom input { flex: 1; min-width: 0; }
    .tpl4-pool { display: grid; gap: 8px; grid-column: 1 / -1; }
    .tpl4-pool__form { display: flex; gap: 6px; }
    .tpl4-pool__form input { flex: 1; min-width: 0; }
    .tpl4-pool__grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
    .tpl4-pool__grid button { aspect-ratio: 1; padding: 0; overflow: hidden; border: 1px solid var(--es-line); border-radius: 8px; background: #2A2D34; cursor: pointer; }
    .tpl4-pool__grid img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .tpl4-pool__status { color: var(--es-ink-3); font: 400 13px/1.3 var(--es-font-ui); }
    .tpl4-cols { display: grid; grid-template-columns: repeat(var(--tpl4-cols, 3), minmax(0, 1fr)); gap: 8px; }
    .tpl4-fields .tpl4-cols .pill-entry { width: 100%; min-width: 0; text-align: center; padding-inline: 6px; }
    .tpl4-ranks { display: grid; gap: 6px; }
    .tpl4-rank { display: grid; grid-template-columns: 28px minmax(0, 1fr) 72px; gap: 6px; align-items: center; }
    .tpl4-rank__n { color: var(--es-ink-3); font: 600 13px/1 var(--es-font-ui); text-align: center; }
    .tpl4-rank select, .tpl4-rank input { min-height: 36px; height: 36px; }
    .tpl4-add { justify-self: start; }
    .tpl4-bullet-tools { display: flex; gap: 6px; align-items: center; justify-content: space-between; }
    .tpl4-paste { display: grid; gap: 8px; min-width: 0; }
    .tpl4-paste > summary { cursor: pointer; color: var(--es-ink-2); font: 600 13px/1.2 var(--es-font-ui); }
    .tpl4-paste .tpl4-bullet-tools { flex-wrap: wrap; justify-content: flex-start; }
    html[data-theme="dark"] .tpl4-card { border-color: #3B4049; background: #2A2D34; }
    html[data-theme="dark"] .tpl4-card__head, html[data-theme="dark"] .tpl4-paste__head, html[data-theme="dark"] .tpl4-photo__name, html[data-theme="dark"] .tpl4-rank__n { color: #BFC8D9; }
  `;
  function ensureCss() {
    if (document.getElementById('tpl4-css')) return;
    const style = document.createElement('style');
    style.id = 'tpl4-css';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  const btn = (label, attrs = '', variant = 'tertiary') => `<button type="button" class="es-btn es-btn--sm es-btn--${variant}" ${attrs}>${esc(label)}</button>`;
  function photoSlotHtml(type, index, photo, who) {
    const has = Boolean(photo.src);
    const focus = photo.focus;
    const dot = has && focus ? `<span class="tpl4-photo__dot" style="left:${((focus.x + focus.w / 2) * 100).toFixed(1)}%;top:${((focus.y + focus.h / 2) * 100).toFixed(1)}%"></span>` : '';
    return `<div class="tpl4-photo" data-tpl4-slot="${index}">
      <button type="button" class="tpl4-photo__thumb" data-tpl4-focus="${index}" ${has ? '' : 'disabled'} aria-label="${has ? `Photo ${index + 1}: click the face to centre the crop on it` : `No photo ${index + 1} yet`}" title="${has ? 'Click the face to centre the crop on it' : ''}">${has ? `<img src="${esc(photo.src)}" alt="">${dot}` : ''}</button>
      <div class="tpl4-photo__body">
        <span class="tpl4-photo__name">${has ? esc(photo.name || 'Photo added') : 'No photo yet'}</span>
        <div class="tpl4-photo__actions">
          ${btn(has ? 'Replace' : 'Upload', `data-tpl4-upload="${index}"`)}
          ${btn('Headshot', `data-tpl4-headshot="${index}"`)}
          ${btn('ES Image Pool', `data-tpl4-pool="${index}" data-tpl4-who="${esc(who)}"`)}
          ${has ? btn('Remove', `data-tpl4-remove="${index}"`) : ''}
        </div>
        ${has ? `<label class="tpl4-photo__zoom">Zoom <input type="range" min="100" max="300" step="5" value="${Math.round(photo.zoom * 100)}" data-tpl4-zoom="${index}" aria-label="Photo ${index + 1} zoom"></label>` : ''}
      </div>
      <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-tpl4-file="${index}">
      <div class="tpl4-pool" data-tpl4-pool-box="${index}" hidden></div>
    </div>`;
  }
  const titleHtml = (type, data, placeholder) => `<label class="listicle-field-label" for="tpl4-${type}-title">Headline
      <textarea id="tpl4-${type}-title" class="pill-entry listicle-title-input" rows="2" maxlength="80" placeholder="${esc(placeholder)}" spellcheck="true" data-tpl4-title>${esc(data.title)}</textarea>
    </label>`;
  function leagueOptions(selected, list) {
    return list.map(id => `<option value="${id}"${id === selected ? ' selected' : ''}>${id.toUpperCase()}</option>`).join('');
  }
  function teamOptions(league, selected) {
    const list = teamsOf(league);
    return `<option value="">No team</option>${list.map(e => `<option value="${esc(e.id)}"${e.id === selected ? ' selected' : ''}>${esc(e.short || e.name)}</option>`).join('')}`;
  }

  function panelHtml(type) {
    if (type === 'stat-table') {
      const d = dataOf(type);
      return `${titleHtml(type, d, 'UNSTOPPABLE ACROSS THE BOARD')}
        <div class="listicle-field-label"><span id="tpl4-st-cols-label">Stat columns (1-4)</span>
          <div class="tpl4-cols" role="group" aria-labelledby="tpl4-st-cols-label" style="--tpl4-cols:${d.columns.length}">
            ${d.columns.map((label, c) => `<input class="pill-entry" type="text" maxlength="5" value="${esc(label)}" aria-label="Column ${c + 1} label" spellcheck="false" data-tpl4-col="${c}">`).join('')}
          </div>
          <div class="tpl4-photo__actions">
            ${d.columns.length < 4 ? btn('Add column', 'data-tpl4-col-add') : ''}
            ${d.columns.length > 1 ? btn('Remove last column', 'data-tpl4-col-remove') : ''}
          </div>
        </div>
        <label class="listicle-field-label" for="tpl4-st-league">League (for the team lists)
          <select id="tpl4-st-league" data-tpl4-league>${leagueOptions(d.league, ['nba', 'nfl', 'mlb', 'nhl', 'wnba'])}</select>
        </label>
        <div class="tpl4-list">${d.rows.map((row, i) => `<section class="tpl4-card" aria-label="Row ${i + 1}">
            <div class="tpl4-card__head"><span>Row ${i + 1}</span>${d.rows.length > 2 ? btn('Remove', `data-tpl4-row-remove="${i}"`) : ''}</div>
            <div class="tpl4-row2">
              <label class="listicle-field-label">Player<input class="pill-entry" type="text" maxlength="28" value="${esc(row.name)}" spellcheck="false" data-tpl4-row="${i}" data-tpl4-key="name"></label>
              <label class="listicle-field-label">Team<select data-tpl4-row="${i}" data-tpl4-key="team">${teamOptions(d.league, row.team)}</select></label>
            </div>
            <div class="tpl4-stats" style="--tpl4-cols:${d.columns.length}">${d.columns.map((label, c) => `<label class="listicle-field-label">${esc(label || `Stat ${c + 1}`)}<input class="pill-entry" type="text" maxlength="6" inputmode="decimal" value="${esc(row.stats[c])}" spellcheck="false" data-tpl4-stat="${i}:${c}"></label>`).join('')}</div>
            ${photoSlotHtml(type, i, row.photo, row.name)}
          </section>`).join('')}</div>
        ${d.rows.length < 5 ? btn('+ Add row', 'data-tpl4-row-add', 'secondary') : ''}
        <p class="listicle-note">2-5 rows. Headshots crop to the face: click the face on a thumbnail to set it, then zoom. The box uses the team's colour and a faint logo.</p>`;
    }
    if (type === 'bullets-photo') {
      const d = dataOf(type);
      return `${titleHtml(type, d, 'HE HAD TO WAIT HIS TURN')}
        <div class="tpl4-list">${d.bullets.map((text, i) => `<section class="tpl4-card" aria-label="Bullet ${i + 1}">
            <div class="tpl4-card__head"><span>Bullet ${i + 1}</span>${d.bullets.length > 1 ? btn('Remove', `data-tpl4-bullet-remove="${i}"`) : ''}</div>
            <textarea class="pill-entry" rows="3" maxlength="182" spellcheck="true" data-tpl4-bullet="${i}" aria-label="Bullet ${i + 1}">${esc(text)}</textarea>
            <div class="tpl4-bullet-tools">${btn('Highlight selected words', `data-tpl4-em="${i}"`)}</div>
          </section>`).join('')}</div>
        ${d.bullets.length < 4 ? btn('+ Add bullet', 'data-tpl4-bullet-add', 'secondary') : ''}
        <p class="listicle-note">1-4 bullets. Wrap words in *asterisks* (or select them and press Highlight) to mark them in grey. Add the photo with the image tools (Upload or the ES Image Pool); move and zoom it there.</p>`;
    }
    if (type === 'three-up') {
      const d = dataOf(type);
      return `${titleHtml(type, d, 'THE INJURY REPORT')}
        <div class="tpl4-list">${d.panels.map((p, i) => `<section class="tpl4-card" aria-label="Panel ${i + 1}">
            <div class="tpl4-card__head"><span>Panel ${i + 1}</span>${d.panels.length > 2 ? btn('Remove', `data-tpl4-panel-remove="${i}"`) : ''}</div>
            <label class="listicle-field-label">Name<input class="pill-entry" type="text" maxlength="28" value="${esc(p.name)}" spellcheck="false" data-tpl4-panel="${i}" data-tpl4-key="name"></label>
            <label class="listicle-field-label">Caption<input class="pill-entry" type="text" maxlength="48" value="${esc(p.caption)}" spellcheck="true" data-tpl4-panel="${i}" data-tpl4-key="caption"></label>
            ${photoSlotHtml(type, i, p.photo, p.name)}
          </section>`).join('')}</div>
        ${d.panels.length < 4 ? btn('+ Add panel', 'data-tpl4-panel-add', 'secondary') : ''}
        <p class="listicle-note">2-4 panels. Photos stay inside their panels; click the face on a thumbnail to centre the crop on it.</p>`;
    }
    if (type === 'power-rankings') {
      const d = dataOf(type);
      return `${titleHtml(type, d, 'NFL WEEK 9 POWER RANKINGS')}
        <label class="listicle-field-label" for="tpl4-pr-league">League
          <select id="tpl4-pr-league" data-tpl4-pr-league>${leagueOptions(d.league, Object.keys(T.LEAGUES))}</select>
        </label>
        <details class="tpl4-paste"${d.rows.length ? '' : ' open'}>
          <summary class="tpl4-paste__head">Paste a ranking (fills the whole grid)</summary>
          <label class="listicle-field-label" for="tpl4-pr-paste">One team a line, or "1 Bills -, 2 Bears +2"
            <textarea id="tpl4-pr-paste" class="pill-entry" rows="4" spellcheck="false" placeholder="1 Bills -, 2 Bears +2, 3 Lions -1 …&#10;or one team a line: 1. Bills (up 2)" data-tpl4-pr-paste></textarea>
          </label>
          <div class="tpl4-bullet-tools">${btn('Use this ranking', 'data-tpl4-pr-apply', 'secondary')}<span class="tpl4-pool__status" data-tpl4-pr-status role="status" aria-live="polite"></span></div>
        </details>
        <div class="listicle-field-label"><span id="tpl4-pr-rows-label">Teams (rank, team, move: +2, -1 or blank)</span>
          <div class="tpl4-ranks" role="group" aria-labelledby="tpl4-pr-rows-label">${d.rows.map((row, i) => `<div class="tpl4-rank">
              <span class="tpl4-rank__n">${esc(row.rank)}</span>
              <select data-tpl4-pr-row="${i}" data-tpl4-key="team" aria-label="Rank ${esc(row.rank)} team">${teamOptions(d.league, row.team)}</select>
              <input class="pill-entry" type="text" maxlength="4" value="${esc(row.change || '–')}" spellcheck="false" data-tpl4-pr-row="${i}" data-tpl4-key="change" aria-label="Rank ${esc(row.rank)} move: +2 up, -1 down, – level">
            </div>`).join('')}</div>
        </div>
        <p class="listicle-note">Every team of the league (NFL and NHL 32, NBA and MLB 30); the grid sizes itself to the count. Moves show as ES chevrons: green up, red down.</p>`;
    }
    if (type === 'quote-card') {
      const d = dataOf(type);
      return `<label class="listicle-field-label" for="tpl4-qc-title">Headline (optional)
          <textarea id="tpl4-qc-title" class="pill-entry listicle-title-input" rows="2" maxlength="80" spellcheck="true" data-tpl4-title>${esc(d.title)}</textarea>
        </label>
        <label class="listicle-field-label" for="tpl4-qc-quote">Quote
          <textarea id="tpl4-qc-quote" class="pill-entry" rows="5" maxlength="360" spellcheck="true" data-tpl4-field="quote">${esc(d.quote)}</textarea>
        </label>
        <div class="tpl4-row2">
          <label class="listicle-field-label">Who said it<input class="pill-entry" type="text" maxlength="40" value="${esc(d.speaker)}" spellcheck="false" data-tpl4-field="speaker"></label>
          <label class="listicle-field-label">Their role (optional)<input class="pill-entry" type="text" maxlength="60" value="${esc(d.context)}" spellcheck="true" data-tpl4-field="context"></label>
        </div>
        <label class="listicle-field-label" for="tpl4-qc-count">Photos
          <select id="tpl4-qc-count" data-tpl4-field="photoCount"><option value="1"${d.photoCount === 1 ? ' selected' : ''}>One photo</option><option value="2"${d.photoCount === 2 ? ' selected' : ''}>Two photos side by side</option></select>
        </label>
        <div class="tpl4-list">${d.photos.map((photo, i) => `<section class="tpl4-card" aria-label="Photo ${i + 1}"><div class="tpl4-card__head"><span>Photo ${i + 1}</span></div>${photoSlotHtml(type, i, photo, d.people[i] || (i === 0 ? d.speaker : ''))}</section>`).join('')}</div>
        <p class="listicle-note">The quote prints exactly as typed. Line breaks start a new paragraph.</p>`;
    }
    if (type === 'multi-panel') {
      const d = dataOf(type);
      return `${titleHtml(type, d, 'THREE TRADE PACKAGES')}
        <div class="tpl4-list">${d.sections.map((sec, i) => `<section class="tpl4-card" aria-label="Section ${i + 1}">
            <div class="tpl4-card__head"><span>Section ${i + 1}</span>${d.sections.length > 2 ? btn('Remove', `data-tpl4-section-remove="${i}"`) : ''}</div>
            <div class="tpl4-row2">
              <label class="listicle-field-label">Title<input class="pill-entry" type="text" maxlength="40" value="${esc(sec.head)}" spellcheck="true" data-tpl4-section="${i}" data-tpl4-key="head"></label>
              <label class="listicle-field-label">Label (optional)<input class="pill-entry" type="text" maxlength="40" value="${esc(sec.sub)}" spellcheck="true" data-tpl4-section="${i}" data-tpl4-key="sub"></label>
            </div>
            <label class="listicle-field-label">Lines (one a line, up to 6)<textarea class="pill-entry" rows="4" spellcheck="true" data-tpl4-section="${i}" data-tpl4-key="lines">${esc(sec.lines.join('\n'))}</textarea></label>
          </section>`).join('')}</div>
        ${d.sections.length < 4 ? btn('+ Add section', 'data-tpl4-section-add', 'secondary') : ''}
        <p class="listicle-note">2-4 sections. A section titled with a team gets that team's colour and logo.</p>`;
    }
    if (type === 'bracket') {
      const d = dataOf(type);
      const games = [...d.sides.flatMap(sd => sd.rounds.map(r => `${sd.name ? `${sd.name} · ` : ''}${r.name || 'Round'}: ${r.games.length} game${r.games.length === 1 ? '' : 's'}`)), ...(d.final ? [`${d.final.name || 'Final'}: ${d.final.games.map(g0 => `${g0.a.name} vs ${g0.b.name}`).join('')}`] : [])];
      return `${titleHtml(type, d, 'PLAYOFF PREDICTIONS')}
        ${d.span === 2 ? `<label class="listicle-field-label" for="tpl4-br-part">This slide shows
          <select id="tpl4-br-part" data-tpl4-br-part><option value="0"${d.part === 0 ? ' selected' : ''}>Part 1 of 2 (left side)</option><option value="1"${d.part === 1 ? ' selected' : ''}>Part 2 of 2 (final and right side)</option></select>
        </label>` : ''}
        <details class="tpl4-paste">
          <summary class="tpl4-paste__head">Paste a bracket (replaces the games)</summary>
          <label class="listicle-field-label" for="tpl4-br-paste">Round names, then one game a line: "(1) Team vs (4) Team", the winner, the score
            <textarea id="tpl4-br-paste" class="pill-entry" rows="6" spellcheck="false" data-tpl4-br-paste></textarea>
          </label>
          <div class="tpl4-bullet-tools">${btn('Use this bracket', 'data-tpl4-br-apply', 'secondary')}<span class="tpl4-pool__status" data-tpl4-br-status role="status" aria-live="polite"></span></div>
        </details>
        <ul class="listicle-note">${games.map(line => `<li>${esc(line)}</li>`).join('')}</ul>
        <p class="listicle-note">A bracket wider than 4 rounds spans two slides that join into one picture.</p>`;
    }
    if (type === 'question') {
      const d = dataOf(type);
      return `<label class="listicle-field-label" for="tpl4-q-title">Headline (optional)
          <textarea id="tpl4-q-title" class="pill-entry listicle-title-input" rows="2" maxlength="80" spellcheck="true" data-tpl4-title>${esc(d.title)}</textarea>
        </label>
        <label class="listicle-field-label" for="tpl4-q-body">Lead-in (optional)
          <textarea id="tpl4-q-body" class="pill-entry" rows="3" maxlength="260" spellcheck="true" data-tpl4-field="body">${esc(d.body)}</textarea>
        </label>
        <label class="listicle-field-label" for="tpl4-q-question">Question
          <textarea id="tpl4-q-question" class="pill-entry" rows="3" maxlength="200" spellcheck="true" data-tpl4-field="question">${esc(d.question)}</textarea>
        </label>`;
    }
    return '';
  }

  const fieldsOf = type => document.getElementById(`${type}-fields`);
  const builtKey = new Map();
  function structureKey(type) {
    const d = dataOf(type);
    if (type === 'stat-table') return `${d.league}|${d.columns.join(',')}|${d.rows.map(r => `${r.photo.src.slice(-40)}:${r.photo.zoom}:${JSON.stringify(r.photo.focus)}`).join(',')}`;
    if (type === 'bullets-photo') return `${d.bullets.length}`;
    if (type === 'three-up') return `${d.panels.map(p => `${p.photo.src.slice(-40)}:${p.photo.zoom}:${JSON.stringify(p.photo.focus)}`).join(',')}`;
    if (type === 'power-rankings') return `${d.league}|${d.rows.map(r => r.team).join(',')}`;
    if (type === 'quote-card') return `${d.photoCount}|${d.photos.map(p => `${p.src.slice(-40)}:${p.zoom}:${JSON.stringify(p.focus)}`).join(',')}`;
    if (type === 'multi-panel') return `${d.sections.length}`;
    if (type === 'bracket') return `${d.span}|${d.part}|${JSON.stringify(d.sides).length}|${d.final ? d.final.games.length : 0}`;
    if (type === 'question') return 'q';
    return '';
  }
  function buildPanel(type) {
    const el = fieldsOf(type);
    if (!el) return;
    ensureCss();
    el.innerHTML = panelHtml(type);
    builtKey.set(type, structureKey(type));
  }
  // After Undo, a restore or a brief design: rebuild when the structure
  // changed, else refresh the values that are not being typed in.
  function syncControls(type) {
    if (!isOwn(type)) return;
    const el = fieldsOf(type);
    if (!el) return;
    if (!el.firstElementChild || builtKey.get(type) !== structureKey(type)) { buildPanel(type); return; }
    const d = dataOf(type);
    const set = (node, value) => { if (node && node !== document.activeElement && node.value !== value) node.value = value; };
    set(el.querySelector('[data-tpl4-title]'), d.title);
    if (type === 'stat-table') {
      el.querySelectorAll('[data-tpl4-col]').forEach(n => set(n, d.columns[Number(n.dataset.tpl4Col)] || ''));
      el.querySelectorAll('[data-tpl4-row]').forEach(n => set(n, d.rows[Number(n.dataset.tpl4Row)]?.[n.dataset.tpl4Key] || ''));
      el.querySelectorAll('[data-tpl4-stat]').forEach(n => { const [r, c] = n.dataset.tpl4Stat.split(':').map(Number); set(n, d.rows[r]?.stats[c] || ''); });
    }
    if (type === 'bullets-photo') el.querySelectorAll('[data-tpl4-bullet]').forEach(n => set(n, d.bullets[Number(n.dataset.tpl4Bullet)] || ''));
    if (type === 'three-up') el.querySelectorAll('[data-tpl4-panel]').forEach(n => set(n, d.panels[Number(n.dataset.tpl4Panel)]?.[n.dataset.tpl4Key] || ''));
    if (type === 'power-rankings') el.querySelectorAll('[data-tpl4-pr-row]').forEach(n => set(n, d.rows[Number(n.dataset.tpl4PrRow)]?.[n.dataset.tpl4Key] || (n.dataset.tpl4Key === 'change' ? '–' : '')));
    el.querySelectorAll('[data-tpl4-field]').forEach(n => set(n, String(d[n.dataset.tpl4Field] ?? '')));
    if (type === 'multi-panel') el.querySelectorAll('[data-tpl4-section]').forEach(n => { const sec = d.sections[Number(n.dataset.tpl4Section)]; set(n, n.dataset.tpl4Key === 'lines' ? (sec?.lines || []).join('\n') : sec?.[n.dataset.tpl4Key] || ''); });
  }
  // index.html syncWorkspaceControls: show the active template's fields.
  function syncAll(isInstagram, activeType) {
    ALL.forEach(type => {
      const el = fieldsOf(type);
      if (!el) return;
      const on = Boolean(isInstagram && activeType === type);
      el.classList.toggle('is-visible', on);
      if (on) syncControls(type);
    });
  }

  // ─── Photo slots: set, upload, ES Image Pool, focus, zoom ────────────────
  function slotGet(type, index) {
    const d = dataOf(type);
    return type === 'stat-table' ? d.rows[index]?.photo : type === 'quote-card' ? d.photos[index] : d.panels[index]?.photo;
  }
  // The data with one slot photo replaced (no render).
  function withSlot(type, d, index, photo) {
    if (type === 'stat-table') return T.statTable.updateRow(d, index, { photo });
    if (type === 'quote-card') return T.quoteCard.updatePhoto(d, index, photo);
    return T.threeUp.updatePanel(d, index, { photo });
  }
  function slotSet(type, index, photo) {
    setData(type, withSlot(type, dataOf(type), index, T.normalizePhoto(photo)), { rebuild: true });
  }
  // Uploads are scaled to 1600px at most and kept as a file link (blob:), so
  // autosave stores the file once and the cloud copy never carries it.
  function readUpload(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const max = 1600;
        const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        if (k >= 1 && /jpe?g|webp/i.test(file.type)) { resolve(url); return; }
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * k);
        canvas.height = Math.round(img.naturalHeight * k);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => { URL.revokeObjectURL(url); resolve(blob ? URL.createObjectURL(blob) : ''); }, 'image/jpeg', 0.9);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image could not be read.')); };
      img.src = url;
    });
  }
  async function poolSearch(query) {
    const search = g('searchEsStorageImages');
    if (!search || !query) return [];
    const payload = await search(query);
    return (payload?.results || []).filter(r => r && (r.proxyUrl || r.sourceUrl)).slice(0, 12);
  }
  // A player's transparent headshot (frameup-headshots.js, /api/headshots,
  // ESPN): -> a slot photo { cutout, auto: name, colors } or null.
  async function headshotFor(name, { team = '', league = '' } = {}) {
    const api = window.FrameUpHeadshots;
    const clean = String(name || '').replace(/\b(jr|sr|ii|iii)\.?$/i, '').trim();
    if (!api?.search || clean.length < 3) return null;
    const res = await api.search(clean, { team, league });
    const best = res?.ok ? res.results?.[0] : null;
    if (!best?.url) return null;
    return {
      src: best.proxyUrl || best.url,
      name: (api.creditLine?.(best) || best.name || clean),
      cutout: best.transparent !== false,
      auto: String(name || '').trim(),
      colors: Array.isArray(best.teamColors) ? best.teamColors : [],
    };
  }
  // Stat Table: a typed (or AI-filled) name brings its headshot, unless the
  // slot holds a photo the person chose. A new name replaces an auto one.
  async function autoHeadshot(index) {
    const d = dataOf('stat-table');
    const row = d.rows[index];
    if (!row?.name || (row.photo.src && !row.photo.auto) || row.photo.auto === row.name) return false;
    const team = teamOf(row.team);
    let photo = null;
    try { photo = await headshotFor(row.name, { team: team?.name || '', league: d.league }); } catch (error) { photo = null; }
    const now = dataOf('stat-table').rows[index];
    if (!photo || !now || now.name !== row.name || (now.photo.src && !now.photo.auto)) return false;
    slotSet('stat-table', index, photo);
    return true;
  }
  function renderPool(box, results, type, index) {
    const grid = results.length
      ? `<div class="tpl4-pool__grid">${results.map((r, i) => `<button type="button" data-tpl4-pool-pick="${index}:${i}" aria-label="Use ${esc(r.title || `photo ${i + 1}`)}"><img src="${esc(r.proxyUrl || r.sourceUrl)}" alt="" loading="lazy"></button>`).join('')}</div>`
      : '<p class="tpl4-pool__status">No ES photos found for that search.</p>';
    box.querySelector('[data-tpl4-pool-results]').innerHTML = grid;
    box._results = results;
    void type;
  }
  let poolTarget = null; // { type, index }: the slot whose pool button was used last
  function openPool(type, index, who) {
    poolTarget = { type, index };
    const el = fieldsOf(type);
    const box = el?.querySelector(`[data-tpl4-pool-box="${index}"]`);
    if (!box) return;
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `<form class="tpl4-pool__form" data-tpl4-pool-form="${index}"><input class="pill-entry" type="search" value="${esc(who)}" placeholder="Search the ES Image Pool" aria-label="Search the ES Image Pool for photo ${index + 1}">${btn('Search', '', 'secondary').replace('type="button"', 'type="submit"')}</form><div data-tpl4-pool-results></div>`;
    box.querySelector('input').focus();
    if (who) box.querySelector('form').requestSubmit();
  }

  // ─── Panel events ─────────────────────────────────────────────────────────
  function onInput(type, event) {
    const t = event.target;
    const d = dataOf(type);
    if (t.matches('[data-tpl4-title]')) { setData(type, API[type].updateField(d, 'title', t.value)); return; }
    if (type === 'stat-table') {
      if (t.matches('[data-tpl4-col]')) { const cols = d.columns.slice(); cols[Number(t.dataset.tpl4Col)] = t.value; setData(type, T.statTable.setColumns(d, cols)); return; }
      if (t.matches('[data-tpl4-row]')) { setData(type, T.statTable.updateRow(d, Number(t.dataset.tpl4Row), { [t.dataset.tpl4Key]: t.value })); return; }
      if (t.matches('[data-tpl4-stat]')) { const [r, c] = t.dataset.tpl4Stat.split(':').map(Number); setData(type, T.statTable.updateValue(d, r, c, t.value)); return; }
    }
    if (type === 'bullets-photo' && t.matches('[data-tpl4-bullet]')) { setData(type, T.bulletsPhoto.updateBullet(d, Number(t.dataset.tpl4Bullet), t.value)); return; }
    if (type === 'three-up' && t.matches('[data-tpl4-panel]')) { setData(type, T.threeUp.updatePanel(d, Number(t.dataset.tpl4Panel), { [t.dataset.tpl4Key]: t.value })); return; }
    if (t.matches('textarea[data-tpl4-field], input[data-tpl4-field]')) { setData(type, API[type].updateField(d, t.dataset.tpl4Field, t.value)); return; }
    if (type === 'multi-panel' && t.matches('[data-tpl4-section]')) {
      const key = t.dataset.tpl4Key;
      setData(type, T.multiPanel.updateSection(d, Number(t.dataset.tpl4Section), { [key]: key === 'lines' ? t.value.split('\n') : t.value }));
      return;
    }
    if (type === 'power-rankings' && t.matches('[data-tpl4-pr-row]')) {
      const patch = { [t.dataset.tpl4Key]: t.value };
      if (t.dataset.tpl4Key === 'change' && event.type === 'input') { state.powerRankingsData = { ...d, rows: d.rows.map((r, i) => (i === Number(t.dataset.tpl4PrRow) ? { ...r, change: T.powerRankings.normalizeChange(t.value) } : r)) }; rerender(); return; }
      setData(type, T.powerRankings.updateRow(d, Number(t.dataset.tpl4PrRow), patch));
      return;
    }
    if (t.matches('[data-tpl4-zoom]')) {
      const index = Number(t.dataset.tpl4Zoom);
      const photo = slotGet(type, index);
      if (!photo) return;
      const next = T.normalizePhoto({ ...photo, zoom: Number(t.value) / 100 });
      state[T.STATE_KEYS[type]] = withSlot(type, d, index, next);
      builtKey.set(type, structureKey(type));
      rerender();
    }
  }
  async function onChange(type, event) {
    const t = event.target;
    const d = dataOf(type);
    if (type === 'stat-table' && t.matches('[data-tpl4-league]')) { setData(type, T.statTable.updateField(d, 'league', t.value), { rebuild: true }); return; }
    if (type === 'stat-table' && t.matches('select[data-tpl4-row]')) { setData(type, T.statTable.updateRow(d, Number(t.dataset.tpl4Row), { team: t.value })); return; }
    if (type === 'stat-table' && t.matches('input[data-tpl4-row][data-tpl4-key="name"]')) { autoHeadshot(Number(t.dataset.tpl4Row)); return; }
    if (type === 'quote-card' && t.matches('select[data-tpl4-field="photoCount"]')) { setData(type, T.quoteCard.updateField(d, 'photoCount', Number(t.value)), { rebuild: true }); return; }
    if (type === 'bracket' && t.matches('[data-tpl4-br-part]')) { setData(type, T.bracket.updateField(d, 'part', Number(t.value)), { rebuild: true }); return; }
    if (type === 'power-rankings' && t.matches('[data-tpl4-pr-league]')) { setData(type, T.powerRankings.forLeague(d, t.value, teamsOf(t.value)), { rebuild: true }); return; }
    if (type === 'power-rankings' && t.matches('select[data-tpl4-pr-row]')) { setData(type, T.powerRankings.updateRow(d, Number(t.dataset.tpl4PrRow), { team: t.value }), { rebuild: true }); return; }
    if (type === 'power-rankings' && t.matches('input[data-tpl4-pr-row]')) { setData(type, T.powerRankings.updateRow(d, Number(t.dataset.tpl4PrRow), { change: t.value })); t.value = dataOf(type).rows[Number(t.dataset.tpl4PrRow)]?.change || '–'; return; }
    if (t.matches('[data-tpl4-file]') && t.files?.[0]) {
      const index = Number(t.dataset.tpl4File);
      const file = t.files[0];
      t.value = '';
      try {
        const src = await readUpload(file);
        if (src) slotSet(type, index, { src, name: file.name });
      } catch (error) { call('setStatus', error.message, 'err'); }
    }
  }
  function onClick(type, event) {
    const t = event.target.closest('button');
    if (!t) return;
    const d = dataOf(type);
    const ds = t.dataset;
    if (ds.tpl4Upload !== undefined) { fieldsOf(type)?.querySelector(`[data-tpl4-file="${ds.tpl4Upload}"]`)?.click(); return; }
    if (ds.tpl4Pool !== undefined) { openPool(type, Number(ds.tpl4Pool), ds.tpl4Who || ''); return; }
    if (ds.tpl4Remove !== undefined) { slotSet(type, Number(ds.tpl4Remove), null); return; }
    if (ds.tpl4Headshot !== undefined) {
      const index = Number(ds.tpl4Headshot);
      const item = slotItems(type, d)[index];
      if (!item?.name) { call('showToast', 'Type the player\'s name first'); return; }
      t.disabled = true;
      const team = type === 'stat-table' ? teamOf(item.team) : null;
      headshotFor(item.name, { team: team?.name || '', league: type === 'stat-table' ? d.league : '' })
        .then(photo => { if (photo) slotSet(type, index, photo); else call('showToast', `No headshot found for ${item.name}`); })
        .catch(() => call('showToast', 'Headshots could not be reached'))
        .finally(() => { t.disabled = false; });
      return;
    }
    if (ds.tpl4PoolPick !== undefined) {
      const [index, at] = ds.tpl4PoolPick.split(':').map(Number);
      const box = t.closest('[data-tpl4-pool-box]');
      const r = box?._results?.[at];
      if (r) slotSet(type, index, { src: r.proxyUrl || r.sourceUrl, name: r.title || 'ES photo', focus: r.focus || null });
      return;
    }
    if (ds.tpl4Focus !== undefined) {
      const index = Number(ds.tpl4Focus);
      const photo = slotGet(type, index);
      const img = t.querySelector('img');
      if (!photo?.src || !img) return;
      // Map the click on the contained thumbnail to the image (0-1).
      const rect = img.getBoundingClientRect();
      if (!(rect.width > 0 && img.naturalWidth > 0)) return;
      const nw = img.naturalWidth || 1;
      const nh = img.naturalHeight || 1;
      const k = Math.min(rect.width / nw, rect.height / nh);
      const ox = rect.left + (rect.width - nw * k) / 2;
      const oy = rect.top + (rect.height - nh * k) / 2;
      const fx = Math.max(0, Math.min(1, (event.clientX - ox) / (nw * k)));
      const fy = Math.max(0, Math.min(1, (event.clientY - oy) / (nh * k)));
      const fw = photo.focus?.w || Math.min(0.3, 0.22 * nh / nw);
      const fh = photo.focus?.h || 0.22;
      slotSet(type, index, { ...photo, focus: { x: Math.max(0, fx - fw / 2), y: Math.max(0, fy - fh / 2), w: fw, h: fh } });
      return;
    }
    if (type === 'stat-table') {
      if (ds.tpl4ColAdd !== undefined) { setData(type, T.statTable.setColumns(d, d.columns.concat(['STL'].filter(() => d.columns.length < 4))), { rebuild: true }); return; }
      if (ds.tpl4ColRemove !== undefined) { setData(type, T.statTable.setColumns(d, d.columns.slice(0, -1)), { rebuild: true }); return; }
      if (ds.tpl4RowAdd !== undefined) { setData(type, T.statTable.addRow(d), { rebuild: true }); return; }
      if (ds.tpl4RowRemove !== undefined) { setData(type, T.statTable.removeRow(d, Number(ds.tpl4RowRemove)), { rebuild: true }); return; }
    }
    if (type === 'bullets-photo') {
      if (ds.tpl4BulletAdd !== undefined) { setData(type, T.bulletsPhoto.addBullet(d), { rebuild: true }); return; }
      if (ds.tpl4BulletRemove !== undefined) { setData(type, T.bulletsPhoto.removeBullet(d, Number(ds.tpl4BulletRemove)), { rebuild: true }); return; }
      if (ds.tpl4Em !== undefined) {
        const area = fieldsOf(type)?.querySelector(`[data-tpl4-bullet="${ds.tpl4Em}"]`);
        if (!area) return;
        const { selectionStart: a, selectionEnd: b } = area;
        if (a === b) { call('showToast', 'Select the words to highlight first'); area.focus(); return; }
        const next = T.addEmphasis(area.value, a, b);
        area.value = next;
        setData(type, T.bulletsPhoto.updateBullet(d, Number(ds.tpl4Em), next));
        return;
      }
    }
    if (type === 'multi-panel') {
      if (ds.tpl4SectionAdd !== undefined) { setData(type, T.multiPanel.addSection(d), { rebuild: true }); return; }
      if (ds.tpl4SectionRemove !== undefined) { setData(type, T.multiPanel.removeSection(d, Number(ds.tpl4SectionRemove)), { rebuild: true }); return; }
    }
    if (type === 'bracket' && ds.tpl4BrApply !== undefined) {
      const el = fieldsOf(type);
      const parsed = T.bracket.parse(el.querySelector('[data-tpl4-br-paste]')?.value || '');
      const status = el.querySelector('[data-tpl4-br-status]');
      if (!parsed) { if (status) status.textContent = 'No games found. Write one game a line: (1) Team vs (4) Team.'; return; }
      setData(type, { ...d, sides: parsed.sides, final: parsed.final, part: 0 }, { rebuild: true });
      return;
    }
    if (type === 'three-up') {
      if (ds.tpl4PanelAdd !== undefined) { setData(type, T.threeUp.addPanel(d), { rebuild: true }); return; }
      if (ds.tpl4PanelRemove !== undefined) { setData(type, T.threeUp.removePanel(d, Number(ds.tpl4PanelRemove)), { rebuild: true }); return; }
    }
    if (type === 'power-rankings' && ds.tpl4PrApply !== undefined) {
      const el = fieldsOf(type);
      const text = el.querySelector('[data-tpl4-pr-paste]')?.value || '';
      const status = el.querySelector('[data-tpl4-pr-status]');
      const parsed = T.powerRankings.parseRanking(text, d.league, (name, league) => { const e = logos()?.findTeam(name, league); return e && e.kind === 'team' && e.league === league ? { id: e.id, short: e.short } : null; });
      if (!parsed.rows.length) { if (status) status.textContent = 'No teams found. One team a line, or "1 Bills -, 2 Bears +2".'; return; }
      setData(type, { ...d, rows: parsed.rows }, { rebuild: true });
      const after = fieldsOf(type)?.querySelector('[data-tpl4-pr-status]');
      if (after) after.textContent = `${parsed.rows.length} teams placed${parsed.unknown.length ? `; not found: ${parsed.unknown.slice(0, 4).join(', ')}` : ''}.`;
    }
  }
  async function onSubmit(type, event) {
    const form = event.target.closest('[data-tpl4-pool-form]');
    if (!form) return;
    event.preventDefault();
    const index = Number(form.dataset.tpl4PoolForm);
    const box = form.closest('[data-tpl4-pool-box]');
    const out = box.querySelector('[data-tpl4-pool-results]');
    out.innerHTML = '<p class="tpl4-pool__status">Searching the ES Image Pool…</p>';
    try { renderPool(box, await poolSearch(form.querySelector('input').value.trim()), type, index); }
    catch (error) { out.innerHTML = `<p class="tpl4-pool__status">${esc(error.message || 'The ES Image Pool could not be reached.')}</p>`; }
  }
  function init() {
    ALL.forEach(type => {
      const el = fieldsOf(type);
      if (!el || el.dataset.tpl4Wired) return;
      el.dataset.tpl4Wired = '1';
      el.addEventListener('input', event => onInput(type, event));
      el.addEventListener('change', event => onChange(type, event));
      el.addEventListener('click', event => onClick(type, event));
      el.addEventListener('submit', event => onSubmit(type, event));
    });
  }

  // ─── Design from a brief / Edit with AI ──────────────────────────────────
  const lastName = name => String(name || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/).pop() || '';
  // A photo's head point -> a head-sized focus box (headshots crop on the face).
  function focusFrom(photo) {
    const f = photo && photo.focus;
    const head = photo && photo.head;
    if (head && Number.isFinite(head.x) && Number.isFinite(head.y)) {
      const w = Math.max(0.08, (f?.w || 0.4) * 0.45);
      const h = Math.max(0.08, (f?.h || 0.6) * 0.22);
      return { x: head.x - w / 2, y: head.y - h / 2, w, h };
    }
    return f || null;
  }
  const resolveTeam = league => (name, lg) => {
    const e = logos()?.findTeam(name, lg || league);
    return e && e.kind === 'team' ? { id: e.id, short: e.short } : null;
  };
  // The checked fields (frameup-brief-core.js checkFields) -> the template's data.
  function dataFromFields(type, f, ctx = {}) {
    if (type === 'stat-table') {
      const league = String(f.league || ctx.sport || 'nba').toLowerCase();
      const columns = Array.isArray(f.columns) && f.columns.length ? f.columns : ['PTS', 'REB', 'AST'];
      const team = f.team ? resolveTeam(league)(f.team, league) : null;
      return T.statTable.normalizeData({
        title: f.title, league, columns,
        rows: (f.rows || []).map(r => ({ name: r.name, stats: r.stats, team: (r.team && resolveTeam(league)(r.team, league)?.id) || team?.id || '' })),
        highlight: highlightFrom(f.highlight, league),
      });
    }
    if (type === 'quote-card') {
      const people = (Array.isArray(f.people) ? f.people : []).filter(Boolean).slice(0, 2);
      return T.quoteCard.normalizeData({ title: f.title || '', quote: f.quote, speaker: f.speaker, context: f.context || '', people, photoCount: Math.max(1, people.length) });
    }
    if (type === 'multi-panel') {
      const league = String(ctx.sport || '').toLowerCase();
      return T.multiPanel.normalizeData({
        title: f.title,
        sections: (f.sections || []).map(sec => {
          // A section titled with a team ("2. Atlanta Hawks") gets its colour and logo.
          const name = String(sec.head || sec.title || '').replace(/^\s*#?\d{1,2}[.):-]?\s*/, '');
          const team = sec.team ? resolveTeam(league)(sec.team, league) : (name.split(/\s+/).length <= 4 ? resolveTeam(league)(name, league) : null);
          return { head: sec.head || sec.title, sub: sec.sub, lines: sec.lines, team: team?.id || '' };
        }),
      });
    }
    if (type === 'bracket') return T.bracket.normalizeData({ title: f.title, sides: f.sides, final: f.final, part: Number(f.part) || 0, slides: f.slides });
    if (type === 'question') return T.question.normalizeData({ title: f.title || '', body: f.body || '', question: f.question });
    if (type === 'bullets-photo') return T.bulletsPhoto.normalizeData({ title: f.title, bullets: f.bullets });
    if (type === 'three-up') return T.threeUp.normalizeData({ title: f.title, panels: (f.panels || []).map(p => ({ name: p.name, caption: p.caption })) });
    if (type === 'power-rankings') {
      const league = T.LEAGUES[String(f.league || '').toLowerCase()] ? String(f.league).toLowerCase() : 'nfl';
      const rows = (f.rows || []).map((r, i) => {
        const team = typeof r.team === 'string' && /^[a-z]+-/.test(r.team) ? { id: r.team } : resolveTeam(league)(r.team || r.name, league);
        return { rank: String(r.rank || i + 1), team: team?.id || '', name: team ? '' : String(r.team || r.name || ''), change: r.change };
      });
      return T.powerRankings.normalizeData({ title: f.title, league, rows });
    }
    return null;
  }
  // "Highlight X in Green" / { row, color: 'Lakers' }: a named colour, a hex,
  // or a team's own colour (the logo library).
  function highlightFrom(value, league) {
    const h = Array.isArray(value) ? value[0] : value;
    if (!h || typeof h !== 'object') return null;
    const row = h.row ?? h.text ?? h.name;
    let color = T.colorFor(h.color);
    if (!color && h.color) { const team = logos()?.findTeam(String(h.color), league) || logos()?.findTeam(String(h.color)); color = team ? teamFill(team, '') : ''; }
    return row && color ? { row, color } : null;
  }
  // Empty photo slots: the brief's own photo when it names that person, else
  // the first ES Image Pool result for the name (async; each lands when found).
  let autoJob = 0;
  async function autoPhotos(type, ctx = {}) {
    if (!SLOT_TYPES.includes(type)) return;
    const job = ++autoJob;
    const target = state;
    const d = dataOf(type, target);
    const items = slotItems(type, d);
    const given = [ctx.photo, ctx.sidePhoto, ...(Array.isArray(ctx.photos) ? ctx.photos : [])].filter(p => p && p.url && !p.topic);
    const taken = new Set(items.map(item => item.photo.src).filter(Boolean));
    const tasks = items.map(async (item, index) => {
      if (item.photo.src || !item.name) return;
      const mine = given.find(p => lastName(p.who || p.person || p.title) === lastName(item.name) && lastName(item.name));
      let photo = null;
      // Stat Table: the player's headshot (the reference look); else the brief's photo / the pool.
      if (type === 'stat-table') {
        try { photo = await headshotFor(item.name, { team: teamOf(item.team)?.name || '', league: d.league }); } catch (error) { photo = null; }
      }
      if (!photo && mine) photo = { src: mine.url, name: mine.title || item.name, focus: focusFrom(mine) };
      if (!photo) {
        try {
          // The photo note's mood first ("Name frustrated"), then the name alone;
          // never the photo another slot already took.
          const who = item.name.replace(/\b(jr|sr|ii|iii)\.?$/i, '').trim();
          const mood = type === 'quote-card' ? String(ctx.photoMood || '').replace(/[^a-z ,'-]/gi, ' ').split(',')[0].trim().slice(0, 30) : '';
          const fresh = list => list.find(r => !taken.has(r.proxyUrl || r.sourceUrl));
          let found = mood ? fresh(await poolSearch(`${who} ${mood}`)) : null;
          if (!found) found = fresh(await poolSearch(who));
          if (found) { taken.add(found.proxyUrl || found.sourceUrl); photo = { src: found.proxyUrl || found.sourceUrl, name: found.title || item.name, focus: found.focus || null }; }
        } catch (error) { photo = null; }
      }
      if (!photo || job !== autoJob || target !== state) return;
      const now = dataOf(type, target);
      const list = slotItems(type, now);
      if (!list[index] || list[index].photo.src || list[index].name !== item.name) return;
      target[T.STATE_KEYS[type]] = withSlot(type, now, index, T.normalizePhoto(photo));
      syncControls(type);
      rerender();
    });
    await Promise.allSettled(tasks);
  }
  async function applyBrief(option, ctx = {}) {
    const type = option && option.template;
    if (!isOwn(type)) return false;
    const data = dataFromFields(type, option.fields || {}, { sport: option.sport });
    if (!data) return false;
    // An edit of the same design (Edit with AI) keeps each person's photo.
    const before = state[T.STATE_KEYS[type]];
    const kept = new Map();
    if (before && SLOT_TYPES.includes(type)) { try { slotItems(type, API[type].normalizeData(before)).forEach(item => { if (item?.photo?.src && item.name) kept.set(item.name, item.photo); }); } catch (error) { /* a different shape */ } }
    let next = data;
    if (kept.size) slotItems(type, data).forEach((item, i) => { if (kept.has(item.name)) next = withSlot(type, next, i, T.normalizePhoto(kept.get(item.name))); });
    state[T.STATE_KEYS[type]] = next;
    buildPanel(type);
    autoPhotos(type, ctx);
    return true;
  }
  // Edit with AI reads the design back as fields.
  function fieldsOf2(type) {
    const d = dataOf(type);
    if (type === 'stat-table') return { title: d.title, columns: d.columns, rows: d.rows.map(r => ({ name: r.name, stats: r.stats })) };
    if (type === 'bullets-photo') return { title: d.title, bullets: d.bullets };
    if (type === 'three-up') return { title: d.title, panels: d.panels.map(p => ({ name: p.name, caption: p.caption })) };
    if (type === 'power-rankings') return { title: d.title, league: d.league, rows: d.rows.map(r => ({ rank: Number(r.rank), team: teamOf(r.team)?.short || r.name, change: r.change || '-' })) };
    if (type === 'quote-card') return { title: d.title, quote: d.quote, speaker: d.speaker, context: d.context, people: d.people };
    if (type === 'multi-panel') return { title: d.title, sections: d.sections.map(sec => ({ head: sec.head, sub: sec.sub, lines: sec.lines })) };
    if (type === 'bracket') return { title: d.title, sides: d.sides, final: d.final, part: d.part, ...(d.slides === 2 ? { slides: 2 } : {}) };
    if (type === 'question') return { title: d.title, body: d.body, question: d.question };
    return null;
  }

  // ─── Export check ─────────────────────────────────────────────────────────
  function exportIssues() {
    if (typeof state === 'undefined' || typeof activeWorkspace === 'undefined' || activeWorkspace !== 'instagram') return [];
    const type = state.postType;
    if (!SLOT_TYPES.includes(type)) return [];
    const d = dataOf(type);
    const items = slotItems(type, d);
    const empty = items.filter(item => !item.photo.src).length;
    if (!empty) return [];
    const noun = type === 'stat-table' ? ['headshot', 'headshots'] : type === 'quote-card' ? ['photo', 'photos'] : ['panel photo', 'panel photos'];
    return [{
      text: items.length === 1 ? `The ${noun[0]} is not added yet.` : empty === items.length ? `None of the ${items.length} ${noun[1]} is added yet.` : `${empty} of ${items.length} ${noun[1]} ${empty === 1 ? 'is' : 'are'} still empty.`,
      fix: { label: 'Add photos', run: () => { const i = items.findIndex(item => !item.photo.src); fieldsOf(type)?.querySelector(`[data-tpl4-pool="${i}"]`)?.click(); } },
    }];
  }
  // The editor's own ES Image Pool picker (the Photo step): a pick on a slot
  // template goes to the slot last opened, else the first empty one.
  async function takePoolImage(result) {
    if (!ownsPhotos() || !result) return false;
    const type = state.postType;
    if (type === 'power-rankings') { call('showToast', 'The grid uses team logos. Pick teams in the Text step.'); return true; }
    if (!SLOT_TYPES.includes(type)) { call('showToast', 'This template has no photo.'); return true; }
    const d = dataOf(type);
    const items = slotItems(type, d);
    let index = poolTarget && poolTarget.type === type && items[poolTarget.index] ? poolTarget.index : items.findIndex(item => !item.photo.src);
    if (index < 0) index = 0;
    slotSet(type, index, { src: result.proxyUrl || result.sourceUrl, name: result.title || 'ES photo', focus: result.focus || null });
    poolTarget = null;
    call('showToast', `Added to ${type === 'stat-table' ? 'row' : type === 'quote-card' ? 'photo' : 'panel'} ${index + 1}`);
    return true;
  }
  // Templates whose photos are their own slots (no main background photo).
  // (Multi-Panel, Bracket and Question carry no photo at all.)
  const ownsPhotos = () => typeof state !== 'undefined' && typeof activeWorkspace !== 'undefined' && activeWorkspace === 'instagram' && ['stat-table', 'three-up', 'power-rankings', 'quote-card', 'multi-panel', 'bracket', 'question'].includes(state.postType);

  // Globals for index.html's INSTAGRAM_POST_TYPES (resolved when it is built).
  window.drawStatTablePost = drawStatTablePost;
  window.drawBulletsPhotoPost = drawBulletsPhotoPost;
  window.drawThreeUpPost = drawThreeUpPost;
  window.drawPowerRankingsPost = drawPowerRankingsPost;
  window.drawQuoteCardPost = drawQuoteCardPost;
  window.drawMultiPanelPost = drawMultiPanelPost;
  window.drawBracketPost = drawBracketPost;
  window.drawQuestionPost = drawQuestionPost;
  window.ESSocialTpl4 = Object.freeze({
    TYPES: ALL, isOwn, dataOf, init, syncAll, syncControls, buildPanel,
    payload: type => payloadOf(type)(), payloadFor: payloadOf,
    applyBrief, dataFromFields, autoPhotos, fieldsOf: fieldsOf2, textLines: type => T.textLines(type, dataOf(type)),
    exportIssues, ownsPhotos, isLoading, takePoolImage, highlightFrom,
    // QA: what the last draw did.
    _qa: { photoDraws, chevronDraws, highlightDraws, images },
  });
})();
