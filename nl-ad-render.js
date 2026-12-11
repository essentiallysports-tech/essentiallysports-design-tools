// FrameUp NL Ad Mockups: how a partner's ad looks in an ES newsletter.
// The master Ad Section (ES Design Team Files, NEWSLETTER frame): a section
// label in the newsletter's colour ("PAIRINGS"), the ad title, the partner's
// image, the body copy (chosen words in bold, as links), and the CTA link with
// an arrow and an underline. Only the colours change per newsletter.
//
// Pure helpers (parseRich, wrapRuns, layoutAd, adColors) run in Node for the
// tests; drawAd needs a 2D canvas context (browser).
(function (root, factory) {
  const brands = (typeof module === 'object' && module.exports) ? require('./nl-puzzle-render.js') : root.NLPuzzleRender;
  const api = factory(brands);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NLAdRender = api;
})(typeof self !== 'undefined' ? self : this, function (brands) {
  'use strict';

  // Measured on the master design (640 px wide card, 1x; pixel-measured on
  // the Essentially Golf export). Vertical rhythm is set by text baselines.
  // Export is 2x.
  const WIDTH = 640;
  const SCALE = 2;
  const PAD = 20;
  const INNER = WIDTH - 2 * PAD;
  const CARD_RADIUS = 12;
  const IMAGE_RADIUS = 8;
  // The section label is FrameUp's Newsletter Section Header (index.html
  // drawNewsletterSectionHeader): Acumin Post 700 37 px, 42 px block, 6 px
  // padding, baseline 33 px down, at least 93 px wide.
  const LABEL = { top: 23, h: 42, padX: 6, size: 37, baseline: 33, minW: 93 };
  // firstBaseline: from the label's bottom; gapToImage: last title baseline -> image top.
  const TITLE = { size: 22, line: 30, firstBaseline: 42, gapToImage: 24 };
  // firstBaseline: from the image's bottom; paraGap: extra space between paragraphs.
  const BODY = { size: 22, line: 34, paraGap: 20, firstBaseline: 40.5 };
  // after: last body baseline -> CTA baseline; underline under text + arrow + tail.
  const CTA = { size: 19, after: 45, arrow: 14, arrowGap: 7, tail: 6, underlineOffset: 11.5, underline: 1.5, bottom: 30.5 };
  const DEFAULT_IMAGE_RATIO = 600 / 299;
  const INK = { title: '#111111', body: '#1F1F1F', card: '#FFFFFF', placeholder: '#A0A0A0', imageEmpty: '#EEEEEE' };
  const GOLF_BORDER = '#D3D9C2'; // the master design's card edge
  const FONT = '"Roboto", "Helvetica Neue", Arial, sans-serif';
  const FONT_HEADER = '"Acumin Post", "Roboto Condensed", sans-serif';

  const PUBLICATIONS = brands.PUBLICATIONS;
  const DEFAULT_PUBLICATION = brands.DEFAULT_PUBLICATION;
  const contrast = brands.contrast;

  function tint(hex, share) {
    const n = parseInt(String(hex).slice(1), 16);
    const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.round(255 - (255 - v) * share));
    return `#${rgb.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  }

  // Section label = the newsletter's own background / foreground pair (as in
  // the Newsletter editor's headers). CTA text = the first brand colour dark
  // enough for body text (>= 4.5 on white); arrow + underline = the brand
  // colour when it shows on white (>= 3), else the CTA text colour.
  function adColors(id) {
    const pub = PUBLICATIONS.find(p => p.id === id) || PUBLICATIONS.find(p => p.id === DEFAULT_PUBLICATION);
    const candidates = [pub.fi?.secondary, pub.fi?.primary, pub.background, pub.foreground].filter(Boolean);
    const link = candidates.find(c => contrast(c, '#FFFFFF') >= 4.5) || '#111111';
    const accent = contrast(pub.background, '#FFFFFF') >= 3 ? pub.background : link;
    // The card edge is a light tint of the newsletter's dark colour (Golf: as measured).
    const border = pub.id === DEFAULT_PUBLICATION ? GOLF_BORDER : tint(link, 0.2);
    return Object.freeze({ id: pub.id, label: pub.label, labelFill: pub.background, labelText: pub.foreground, link, accent, border, ...INK });
  }

  // Body copy: one paragraph per line (blank lines ignored); **words** are bold.
  // An unmatched ** stays as typed.
  function parseRich(text) {
    return String(text || '').replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const runs = [];
      const re = /\*\*(.+?)\*\*/g;
      let at = 0;
      let m;
      while ((m = re.exec(line))) {
        if (m.index > at) runs.push({ text: line.slice(at, m.index), bold: false });
        runs.push({ text: m[1], bold: true });
        at = m.index + m[0].length;
      }
      if (at < line.length) runs.push({ text: line.slice(at), bold: false });
      return runs.filter(r => r.text);
    });
  }

  // Wrap styled runs into lines. measure(text, bold) -> width. Returns lines of
  // pieces { text, bold, x }. Spaces stay with the word before them, so a bold
  // phrase keeps its inner spaces bold.
  function wrapRuns(measure, runs, maxWidth) {
    const words = [];
    for (const run of runs) {
      const parts = run.text.split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) { if (words.length) words[words.length - 1].space = true; continue; }
        words.push({ text: part, bold: run.bold, space: false });
      }
    }
    const lines = [];
    let line = [];
    let x = 0;
    const spaceW = bold => measure(' ', bold);
    for (const word of words) {
      const w = measure(word.text, word.bold);
      const prev = line[line.length - 1];
      const gap = prev && prev.space ? spaceW(prev.bold) : 0;
      if (line.length && x + gap + w > maxWidth) { lines.push(line); line = []; x = 0; }
      const start = line.length ? x + (line[line.length - 1].space ? spaceW(line[line.length - 1].bold) : 0) : 0;
      line.push({ text: word.text, bold: word.bold, space: word.space, x: start, w });
      x = start + w;
    }
    if (line.length) lines.push(line);
    return lines;
  }

  // Positions of everything, at 1x. measure(text, font) -> width, where font is
  // one of 'label' | 'title' | 'body' | 'bodyBold' | 'cta'. Text is placed by
  // baselines.
  function layoutAd(measure, state = {}) {
    const label = String(state.label || '').trim().toUpperCase();
    const title = String(state.title || '').trim();
    const cta = String(state.cta || '').trim();
    const labelBox = { x: PAD, y: LABEL.top, w: Math.min(INNER, Math.max(LABEL.minW, Math.ceil(measure(label, 'label')) + 2 * LABEL.padX)), h: LABEL.h, text: label };
    const titleLines = wrapRuns(t => measure(t, 'title'), [{ text: title, bold: true }], INNER);
    let base = labelBox.y + labelBox.h + TITLE.firstBaseline;
    const titleBaselines = titleLines.map((_, i) => base + i * TITLE.line);
    base += Math.max(0, titleLines.length - 1) * TITLE.line;
    const ratio = state.imageRatio > 0 ? state.imageRatio : DEFAULT_IMAGE_RATIO;
    const image = { x: PAD, y: Math.round(base + TITLE.gapToImage), w: INNER, h: Math.round(INNER / ratio) };
    let next = image.y + image.h + BODY.firstBaseline;
    let last = image.y + image.h;
    const paragraphs = parseRich(state.body).map(runs => {
      const lines = wrapRuns((t, bold) => measure(t, bold ? 'bodyBold' : 'body'), runs, INNER);
      const baselines = lines.map((_, i) => next + i * BODY.line);
      last = baselines[baselines.length - 1];
      next = last + BODY.line + BODY.paraGap;
      return { baselines, lines, top: baselines[0] - BODY.size };
    });
    const ctaBaseline = (paragraphs.length ? last : image.y + image.h) + CTA.after;
    const textW = Math.ceil(measure(cta, 'cta'));
    const ctaBox = { x: PAD, baseline: ctaBaseline, y: ctaBaseline - CTA.size, textW, arrow: CTA.arrow, w: cta ? textW + CTA.arrowGap + CTA.arrow + CTA.tail : 0, text: cta };
    const height = ctaBaseline + CTA.underlineOffset + CTA.underline + CTA.bottom;
    return {
      width: WIDTH,
      height: Math.ceil(height),
      label: labelBox,
      title: { x: PAD, baselines: titleBaselines, lines: titleLines, top: titleBaselines[0] - TITLE.size },
      image,
      paragraphs,
      cta: ctaBox,
    };
  }

  const FONTS = {
    label: `700 ${LABEL.size}px ${FONT_HEADER}`,
    title: `700 ${TITLE.size}px ${FONT}`,
    body: `400 ${BODY.size}px ${FONT}`,
    bodyBold: `700 ${BODY.size}px ${FONT}`,
    cta: `700 ${CTA.size}px ${FONT}`,
  };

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

  // The empty-field hints shown in the preview (never in a download).
  const HINTS = Object.freeze({ label: 'SECTION', title: 'Ad title', body: 'The ad copy appears here. Put **bold words** between two stars.', cta: 'Button text' });

  function measurer(ctx) {
    return (text, font) => { ctx.font = FONTS[font]; return ctx.measureText(String(text)).width; };
  }

  // Draws the card. Size the canvas first with sizeFor(). opts.placeholders
  // fills empty fields with grey hints (preview only).
  function drawAd(ctx, state = {}, opts = {}) {
    const colors = adColors(state.publication);
    const hint = key => (!String(state[key] || '').trim() && opts.placeholders ? HINTS[key] : state[key]);
    const shown = { ...state, label: hint('label'), title: hint('title'), body: hint('body'), cta: hint('cta') };
    const img = state.image;
    if (img && (img.naturalWidth || img.width)) shown.imageRatio = (img.naturalWidth || img.width) / (img.naturalHeight || img.height);
    const scale = opts.scale || SCALE;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const lay = layoutAd(measurer(ctx), shown);
    const muted = key => !String(state[key] || '').trim();

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, lay.width, lay.height);
    roundRect(ctx, 0.5, 0.5, lay.width - 1, lay.height - 1, CARD_RADIUS);
    ctx.fillStyle = colors.card; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = colors.border; ctx.stroke();

    // Section label.
    ctx.fillStyle = muted('label') ? colors.imageEmpty : colors.labelFill;
    ctx.fillRect(lay.label.x, lay.label.y, lay.label.w, lay.label.h);
    ctx.font = FONTS.label;
    ctx.fillStyle = muted('label') ? colors.placeholder : colors.labelText;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(lay.label.text, lay.label.x + LABEL.padX, lay.label.y + LABEL.baseline);

    // Title.
    ctx.textBaseline = 'alphabetic';
    ctx.font = FONTS.title;
    ctx.fillStyle = muted('title') ? colors.placeholder : colors.title;
    lay.title.lines.forEach((line, i) => line.forEach(p => ctx.fillText(p.text, lay.title.x + p.x, lay.title.baselines[i])));

    // Image (the partner's creative, whole, at its own ratio).
    ctx.save();
    roundRect(ctx, lay.image.x, lay.image.y, lay.image.w, lay.image.h, IMAGE_RADIUS);
    ctx.clip();
    if (img && (img.naturalWidth || img.width)) {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, lay.image.x, lay.image.y, lay.image.w, lay.image.h);
    } else {
      ctx.fillStyle = colors.imageEmpty;
      ctx.fillRect(lay.image.x, lay.image.y, lay.image.w, lay.image.h);
      if (opts.placeholders) {
        ctx.fillStyle = colors.placeholder; ctx.font = FONTS.body; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('Partner image', lay.image.x + lay.image.w / 2, lay.image.y + lay.image.h / 2);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      }
    }
    ctx.restore();

    // Body copy.
    const bodyMuted = muted('body');
    lay.paragraphs.forEach(para => para.lines.forEach((line, i) => {
      const base = para.baselines[i];
      line.forEach(p => {
        ctx.font = p.bold ? FONTS.bodyBold : FONTS.body;
        ctx.fillStyle = bodyMuted ? colors.placeholder : colors.body;
        ctx.fillText(p.text, PAD + p.x, base);
      });
    }));

    // CTA: bold link text, a north-east arrow, an underline under both.
    const c = lay.cta;
    if (c.text) {
      const ctaMuted = muted('cta');
      const base = c.baseline;
      ctx.font = FONTS.cta;
      ctx.fillStyle = ctaMuted ? colors.placeholder : colors.link;
      ctx.fillText(c.text, c.x, base);
      const ax = c.x + c.textW + CTA.arrowGap; const ay = base - 1; const s = c.arrow * 0.95;
      ctx.strokeStyle = ctaMuted ? colors.placeholder : colors.accent;
      ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax + s, ay - s); ctx.moveTo(ax + 2, ay - s); ctx.lineTo(ax + s, ay - s); ctx.lineTo(ax + s, ay - 2); ctx.stroke();
      ctx.fillStyle = ctaMuted ? colors.placeholder : colors.accent;
      ctx.fillRect(c.x, base + CTA.underlineOffset, c.w, CTA.underline);
    }
    ctx.restore();
    return { layout: lay, colors };
  }

  // Canvas size (device pixels) for a state, measured with ctx.
  function sizeFor(ctx, state = {}, opts = {}) {
    const img = state.image;
    const ratio = img && (img.naturalWidth || img.width) ? (img.naturalWidth || img.width) / (img.naturalHeight || img.height) : 0;
    const hint = key => (!String(state[key] || '').trim() && opts.placeholders ? HINTS[key] : state[key]);
    const lay = layoutAd(measurer(ctx), { ...state, label: hint('label'), title: hint('title'), body: hint('body'), cta: hint('cta'), imageRatio: ratio });
    const scale = opts.scale || SCALE;
    return { width: Math.round(lay.width * scale), height: Math.round(lay.height * scale), css: { width: lay.width, height: lay.height } };
  }

  // Wrap the selection [start, end) of text in ** (or unwrap it when it is
  // already bold). Returns { text, start, end } for the new selection.
  function toggleBold(text, start, end) {
    const s = String(text || '');
    let a = Math.max(0, Math.min(start, end)); let b = Math.min(s.length, Math.max(start, end));
    while (a < b && /\s/.test(s[a])) a++;
    while (b > a && /\s/.test(s[b - 1])) b--;
    if (a === b) return { text: s, start, end };
    if (s.slice(a - 2, a) === '**' && s.slice(b, b + 2) === '**') {
      return { text: s.slice(0, a - 2) + s.slice(a, b) + s.slice(b + 2), start: a - 2, end: b - 2 };
    }
    const inner = s.slice(a, b);
    if (/^\*\*[\s\S]+\*\*$/.test(inner)) return { text: s.slice(0, a) + inner.slice(2, -2) + s.slice(b), start: a, end: b - 4 };
    return { text: `${s.slice(0, a)}**${inner.replace(/\*\*/g, '')}**${s.slice(b)}`, start: a + 2, end: a + 2 + inner.replace(/\*\*/g, '').length };
  }

  function fileName(title, publication) {
    const pub = PUBLICATIONS.some(p => p.id === publication) ? `-${publication}` : '';
    const slug = String(title || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
    return `nl-ad${pub}${slug ? `-${slug}` : ''}`;
  }

  return Object.freeze({
    WIDTH, SCALE, PAD, INNER, LABEL, TITLE, BODY, CTA, FONTS, HINTS, PUBLICATIONS, DEFAULT_PUBLICATION,
    adColors, parseRich, wrapRuns, layoutAd, drawAd, sizeFor, toggleBold, fileName,
  });
});
