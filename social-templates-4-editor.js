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
  const API = { 'stat-table': T.statTable, 'bullets-photo': T.bulletsPhoto, 'three-up': T.threeUp, 'power-rankings': T.powerRankings };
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
    const teamIds = state.postType === 'power-rankings' ? d.rows.map(r => r.team) : state.postType === 'stat-table' ? d.rows.map(r => r.team) : [];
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
  function drawFrame(ctx, W, H, s, title) {
    call('ensureStatTemplateFonts');
    ctx.clearRect(0, 0, W, H);
    drawListicleTexture(ctx, W, H, s);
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
      fit.lines.forEach((line, i) => ctx.fillText(line, 50 * s, 50 * s + ascent + i * fit.lineHeight));
      ctx.restore();
      titleBottom = 50 + fit.renderedHeight / s;
    }
    drawEsLogoMark(ctx, W - 50 * s - Math.round(122 * s), 50 * s, Math.round(122 * s), Math.round(104 * s), 'right');
    const frame = T.frameFor(titleBottom);
    ctx.save();
    ctx.strokeStyle = T.COLORS.rule;
    ctx.lineWidth = Math.max(2, 4 * s);
    ctx.beginPath();
    ctx.moveTo(T.FRAME.left * s, frame.ruleY * s);
    ctx.lineTo(T.FRAME.right * s, frame.ruleY * s);
    ctx.stroke();
    ctx.restore();
    return frame;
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
    const data = dataOf('stat-table');
    const frame = drawFrame(ctx, W, H, s, data.title);
    const L = T.statTable.layout(data.rows.length, data.columns.length, swipeOn(), frame.top);
    data.rows.forEach((row, i) => {
      const band = L.rows[i];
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
  }
  // index.html syncWorkspaceControls: show the active template's fields.
  function syncAll(isInstagram, activeType) {
    T.TYPES.forEach(type => {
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
    return type === 'stat-table' ? d.rows[index]?.photo : d.panels[index]?.photo;
  }
  function slotSet(type, index, photo) {
    const d = dataOf(type);
    const next = T.normalizePhoto(photo);
    if (type === 'stat-table') setData(type, T.statTable.updateRow(d, index, { photo: next }), { rebuild: true });
    else setData(type, T.threeUp.updatePanel(d, index, { photo: next }), { rebuild: true });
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
      if (type === 'stat-table') state.statTableData = T.statTable.updateRow(d, index, { photo: next });
      else state.threeUpData = T.threeUp.updatePanel(d, index, { photo: next });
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
      const item = type === 'stat-table' ? d.rows[index] : d.panels[index];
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
    T.TYPES.forEach(type => {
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
      });
    }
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
  // Empty photo slots: the brief's own photo when it names that person, else
  // the first ES Image Pool result for the name (async; each lands when found).
  let autoJob = 0;
  async function autoPhotos(type, ctx = {}) {
    if (type !== 'stat-table' && type !== 'three-up') return;
    const job = ++autoJob;
    const target = state;
    const d = dataOf(type, target);
    const items = type === 'stat-table' ? d.rows : d.panels;
    const given = [ctx.photo, ctx.sidePhoto, ...(Array.isArray(ctx.photos) ? ctx.photos : [])].filter(p => p && p.url && !p.topic);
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
          const found = (await poolSearch(item.name.replace(/\b(jr|sr|ii|iii)\.?$/i, '').trim()))[0];
          if (found) photo = { src: found.proxyUrl || found.sourceUrl, name: found.title || item.name, focus: found.focus || null };
        } catch (error) { photo = null; }
      }
      if (!photo || job !== autoJob || target !== state) return;
      const now = dataOf(type, target);
      const list = type === 'stat-table' ? now.rows : now.panels;
      if (!list[index] || list[index].photo.src || list[index].name !== item.name) return;
      if (type === 'stat-table') target.statTableData = T.statTable.updateRow(now, index, { photo });
      else target.threeUpData = T.threeUp.updatePanel(now, index, { photo });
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
    (type === 'stat-table' ? before?.rows : type === 'three-up' ? before?.panels : [])?.forEach(item => { if (item?.photo?.src && item.name) kept.set(item.name, item.photo); });
    if (kept.size) (type === 'stat-table' ? data.rows : data.panels).forEach(item => { if (kept.has(item.name)) item.photo = T.normalizePhoto(kept.get(item.name)); });
    state[T.STATE_KEYS[type]] = data;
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
    return null;
  }

  // ─── Export check ─────────────────────────────────────────────────────────
  function exportIssues() {
    if (typeof state === 'undefined' || typeof activeWorkspace === 'undefined' || activeWorkspace !== 'instagram') return [];
    const type = state.postType;
    if (type !== 'stat-table' && type !== 'three-up') return [];
    const d = dataOf(type);
    const items = type === 'stat-table' ? d.rows : d.panels;
    const empty = items.filter(item => !item.photo.src).length;
    if (!empty) return [];
    return [{
      text: empty === items.length ? `None of the ${items.length} ${type === 'stat-table' ? 'headshots' : 'panel photos'} is added yet.` : `${empty} of ${items.length} ${type === 'stat-table' ? 'headshots are' : 'panel photos are'} still empty.`,
      fix: { label: 'Add photos', run: () => { const i = items.findIndex(item => !item.photo.src); fieldsOf(type)?.querySelector(`[data-tpl4-pool="${i}"]`)?.click(); } },
    }];
  }
  // The editor's own ES Image Pool picker (the Photo step): a pick on a slot
  // template goes to the slot last opened, else the first empty one.
  async function takePoolImage(result) {
    if (!ownsPhotos() || !result) return false;
    const type = state.postType;
    if (type === 'power-rankings') { call('showToast', 'The grid uses team logos. Pick teams in the Text step.'); return true; }
    const d = dataOf(type);
    const items = type === 'stat-table' ? d.rows : d.panels;
    let index = poolTarget && poolTarget.type === type && items[poolTarget.index] ? poolTarget.index : items.findIndex(item => !item.photo.src);
    if (index < 0) index = 0;
    slotSet(type, index, { src: result.proxyUrl || result.sourceUrl, name: result.title || 'ES photo', focus: result.focus || null });
    poolTarget = null;
    call('showToast', `Added to ${type === 'stat-table' ? 'row' : 'panel'} ${index + 1}`);
    return true;
  }
  // Templates whose photos are their own slots (no main background photo).
  const ownsPhotos = () => typeof state !== 'undefined' && typeof activeWorkspace !== 'undefined' && activeWorkspace === 'instagram' && ['stat-table', 'three-up', 'power-rankings'].includes(state.postType);

  // Globals for index.html's INSTAGRAM_POST_TYPES (resolved when it is built).
  window.drawStatTablePost = drawStatTablePost;
  window.drawBulletsPhotoPost = drawBulletsPhotoPost;
  window.drawThreeUpPost = drawThreeUpPost;
  window.drawPowerRankingsPost = drawPowerRankingsPost;
  window.ESSocialTpl4 = Object.freeze({
    TYPES: T.TYPES, isOwn, dataOf, init, syncAll, syncControls, buildPanel,
    payload: type => payloadOf(type)(), payloadFor: payloadOf,
    applyBrief, dataFromFields, autoPhotos, fieldsOf: fieldsOf2, textLines: type => T.textLines(type, dataOf(type)),
    exportIssues, ownsPhotos, isLoading, takePoolImage,
    // QA: what the last draw did.
    _qa: { photoDraws, chevronDraws, images },
  });
})();
