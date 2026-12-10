// FrameUp NL Puzzle page (nl-puzzle.html). Everything is drawn in the browser
// by nl-puzzle-render.js; the only network calls are the ES Image Pool search
// and its image proxy (/api/es-image-search). No AI, no cost.
(function () {
  'use strict';
  const R = window.NLPuzzleRender;
  const $ = id => document.getElementById(id);
  const ES_IMAGE_HOSTS = /^(image-cdn\.essentiallysports\.com|www\.essentiallysports\.com|www\.staging\.essentiallysports\.com)$/i;

  const PUB_KEY = 'frameup.nlPuzzle.publication';
  const state = {
    publication: savedPublication(),
    image: null,
    credit: '',
    crop: { zoom: 1, cx: 0.5, cy: 0.5 },
    seed: newSeed(),
    hidden: R.Q_SLOT,
    blur: R.DEFAULT_BLUR,
    headline: '',
    options: ['', '', ''],
  };
  const els = {};

  function savedPublication() {
    try {
      const id = localStorage.getItem(PUB_KEY);
      if (R.PUBLICATIONS.some(p => p.id === id)) return id;
    } catch { /* storage blocked */ }
    return R.DEFAULT_PUBLICATION;
  }
  function newSeed() { return (Math.random() * 4294967296) >>> 0; }
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === 'text') node.textContent = value;
      else if (key === 'class') node.className = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of [].concat(children)) if (child) node.append(child);
    return node;
  }
  function announce(text) { els.announce.textContent = ''; setTimeout(() => { els.announce.textContent = text; }, 30); }
  function notice(text, tone = 'warn') {
    els.notice.textContent = text || '';
    els.notice.dataset.tone = tone;
    els.notice.hidden = !text;
  }
  async function token() {
    const auth = window.ESAuth;
    try {
      const client = (await auth?.ensureSupabaseReady?.()) ? auth.getSupabaseClient() : null;
      const session = client ? (await client.auth.getSession()).data?.session : null;
      return session?.access_token || '';
    } catch { return ''; }
  }

  // ── Images ────────────────────────────────────────────────
  function loadImage(src, cors) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      if (cors) img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => (img.naturalWidth ? resolve(img) : reject(new Error('empty image')));
      img.onerror = () => reject(new Error('image failed'));
      img.src = src;
    });
  }
  function setImage(img, credit = '') {
    state.image = img;
    state.credit = credit;
    state.crop = { zoom: 1, cx: 0.5, cy: 0.5 };
    state.hidden = R.Q_SLOT;
    state.seed = newSeed();
    els.zoom.value = '1';
    notice('');
    sync();
    announce('Photo added. The puzzle is ready in the preview.');
  }
  async function useFile(file) {
    if (!file || !/^image\//.test(file.type) || /svg/.test(file.type)) { notice('Use a JPG, PNG or WebP image.'); return; }
    const url = URL.createObjectURL(file);
    try { setImage(await loadImage(url, false)); } catch { notice('That image could not be opened. Try another file.'); }
  }
  async function useLink(raw) {
    let parsed;
    try { parsed = new URL(String(raw || '').trim()); } catch { notice('Paste a full image link that starts with https://'); return; }
    if (parsed.protocol !== 'https:') { notice('Paste a full image link that starts with https://'); return; }
    const src = ES_IMAGE_HOSTS.test(parsed.hostname) ? `/api/es-image-search?image=${encodeURIComponent(parsed.href)}` : parsed.href;
    try { setImage(await loadImage(src, true)); } catch { notice('That link could not be used here. Download the image and upload it instead.'); }
  }
  async function search(query) {
    const q = String(query || '').trim();
    if (!q) return;
    els.searchStatus.textContent = 'Searching…';
    els.results.hidden = true;
    els.results.replaceChildren();
    try {
      const response = await fetch(`/api/es-image-search?query=${encodeURIComponent(q)}&per_page=12`, { headers: { Authorization: `Bearer ${await token()}` } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'search failed');
      const results = (data.results || []).filter(item => item.proxyUrl).slice(0, 12);
      if (!results.length) { els.searchStatus.textContent = `No ES photos found for "${q}".`; return; }
      results.forEach(item => {
        const button = el('button', {
          class: 'np-result', type: 'button', role: 'option', 'aria-selected': 'false',
          'aria-label': item.title || 'ES photo', title: item.credit ? `${item.title || ''} (${item.credit})`.trim() : (item.title || ''),
          onclick: async () => {
            els.results.querySelectorAll('.np-result').forEach(b => b.setAttribute('aria-selected', String(b === button)));
            try { setImage(await loadImage(item.proxyUrl, true), item.credit || ''); } catch { notice('That photo could not be loaded. Pick another one.'); }
          },
        }, el('img', { src: item.thumbUrl || item.proxyUrl, alt: '', loading: 'lazy' }));
        els.results.append(button);
      });
      els.results.hidden = false;
      els.searchStatus.textContent = `${results.length} photos. Pick one.`;
    } catch {
      els.searchStatus.textContent = 'Search is not available right now. Upload an image instead.';
    }
  }

  // ── Answers (3 to 4) ──────────────────────────────────────
  function trashIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }).forEach(([k, v]) => svg.setAttribute(k, v));
    ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'].forEach(d => {
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    });
    return svg;
  }
  function renderOptions(focusIndex) {
    const list = els.options;
    list.replaceChildren();
    state.options.forEach((value, i) => {
      const id = `np-option-${i}`;
      const input = el('input', { class: 'es-input', id, type: 'text', maxlength: '60', autocomplete: 'off', value, placeholder: `Answer ${i + 1}` });
      input.addEventListener('input', () => { state.options[i] = input.value; sync(); });
      const remove = el('button', {
        class: 'es-icon-btn es-icon-btn--plain np-remove', type: 'button', 'aria-label': `Delete answer ${i + 1}`, title: 'Delete answer',
        disabled: state.options.length <= R.MIN_OPTIONS,
        onclick: () => {
          if (state.options.length <= R.MIN_OPTIONS) return;
          state.options.splice(i, 1);
          renderOptions(Math.min(i, state.options.length - 1));
          sync();
          announce(`Answer deleted. ${state.options.length} answers.`);
        },
      });
      remove.append(trashIcon());
      list.append(el('li', { class: 'np-option' }, [el('label', { class: 'es-sr-only', for: id, text: `Answer ${i + 1}` }), input, remove]));
    });
    els.add.disabled = state.options.length >= R.MAX_OPTIONS;
    els.count.textContent = `(${state.options.length} of ${R.MAX_OPTIONS})`;
    if (focusIndex != null) list.querySelectorAll('input')[focusIndex]?.focus();
  }

  // ── Crop picker ───────────────────────────────────────────
  const picker = { fit: null, drag: null };
  function drawPicker() {
    const canvas = els.crop;
    const img = state.image;
    els.cropWrap.hidden = !img;
    els.cropEmpty.hidden = Boolean(img);
    if (!img) return;
    const iw = img.naturalWidth; const ih = img.naturalHeight;
    const boxW = Math.max(200, Math.round(els.cropWrap.clientWidth || 360));
    const scale = Math.min(boxW / iw, 320 / ih);
    const w = Math.round(iw * scale); const h = Math.round(ih * scale);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(img, 0, 0, w, h);
    const crop = R.clampCrop(iw, ih, state.crop);
    picker.fit = { scale, crop };
    const x = crop.x * scale; const y = crop.y * scale; const s = crop.side * scale;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.rect(x, y, s, s); ctx.fill('evenodd');
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, s - 2, s - 2);
    ctx.lineWidth = 1; ctx.beginPath();
    for (let k = 1; k < R.GRID; k++) { ctx.moveTo(x + (s * k) / R.GRID, y); ctx.lineTo(x + (s * k) / R.GRID, y + s); ctx.moveTo(x, y + (s * k) / R.GRID); ctx.lineTo(x + s, y + (s * k) / R.GRID); }
    ctx.stroke();
    const cell = s / R.GRID;
    const hx = x + (state.hidden % R.GRID) * cell; const hy = y + Math.floor(state.hidden / R.GRID) * cell;
    const colors = R.paletteFor(state.publication);
    ctx.globalAlpha = 0.82; ctx.fillStyle = colors.markFill; ctx.fillRect(hx + 1, hy + 1, cell - 2, cell - 2); ctx.globalAlpha = 1;
    ctx.fillStyle = colors.mark; ctx.font = `700 ${Math.round(cell * 0.6)}px Roboto, Arial, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('?', hx + cell / 2, hy + cell / 2 + 1);
  }
  function pickerPoint(event) {
    const rect = els.crop.getBoundingClientRect();
    const s = picker.fit.scale;
    return { x: (event.clientX - rect.left) / s, y: (event.clientY - rect.top) / s };
  }
  function moveCrop(dx, dy) {
    const img = state.image; if (!img) return;
    const c = R.clampCrop(img.naturalWidth, img.naturalHeight, { ...state.crop, cx: state.crop.cx + dx / img.naturalWidth, cy: state.crop.cy + dy / img.naturalHeight });
    state.crop = { zoom: c.zoom, cx: c.cx, cy: c.cy };
    sync();
  }
  function bindPicker() {
    const canvas = els.crop;
    canvas.addEventListener('pointerdown', event => {
      if (!picker.fit) return;
      try { canvas.setPointerCapture(event.pointerId); } catch { /* not a live pointer */ }
      picker.drag = { start: pickerPoint(event), last: pickerPoint(event), moved: false };
    });
    canvas.addEventListener('pointermove', event => {
      const drag = picker.drag; if (!drag) return;
      const p = pickerPoint(event);
      if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) * picker.fit.scale < 4) return;
      drag.moved = true;
      moveCrop(p.x - drag.last.x, p.y - drag.last.y);
      drag.last = p;
    });
    const end = event => {
      const drag = picker.drag; picker.drag = null;
      if (!drag || drag.moved || !picker.fit) return;
      const p = pickerPoint(event);
      const piece = R.pieceAt(picker.fit.crop, p.x, p.y);
      if (piece >= 0 && piece !== state.hidden) { state.hidden = piece; sync(); announce('Hidden tile changed.'); }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', () => { picker.drag = null; });
    canvas.addEventListener('keydown', event => {
      const step = state.image ? Math.min(state.image.naturalWidth, state.image.naturalHeight) / 40 : 0;
      const keys = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (!keys[event.key]) return;
      event.preventDefault();
      moveCrop(...keys[event.key]);
    });
  }

  // ── Preview, checks and download ──────────────────────────
  let raf = 0;
  function sync() {
    els.zoomOut.textContent = `${Number(state.crop.zoom).toFixed(1)}x`;
    els.blurOut.textContent = String(state.blur);
    els.credit.textContent = state.credit ? `Photo: ${state.credit}.` : '';
    const missing = [];
    if (!state.image) missing.push('a photo');
    if (!state.headline.trim()) missing.push('the question');
    const blanks = state.options.filter(v => !v.trim()).length;
    if (blanks) missing.push(blanks === 1 ? 'one answer' : `${blanks} answers`);
    els.missing.textContent = missing.length ? `Add ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')} to download.` : '';
    els.dlJpg.disabled = els.dlPng.disabled = missing.length > 0;
    els.view.dataset.state = state.image ? 'ready' : 'empty';
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawPicker(); R.drawPuzzle(els.canvas.getContext('2d'), state, { placeholders: true }); });
  }

  async function download(format) {
    if (els.dlJpg.disabled) return;
    const canvas = document.createElement('canvas');
    canvas.width = R.WIDTH; canvas.height = R.HEIGHT;
    R.drawPuzzle(canvas.getContext('2d'), state);
    const type = format === 'png' ? 'image/png' : 'image/jpeg';
    let blob = null;
    try { blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.92)); } catch { blob = null; }
    if (!blob) { notice('This image cannot be saved because of where it came from. Download the photo and upload it instead.', 'bad'); return; }
    const name = `${R.fileName(state.headline, state.publication)}.${format === 'png' ? 'png' : 'jpg'}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    announce(`Downloaded ${name}.`);
    try {
      const thumb = document.createElement('canvas'); thumb.width = 336; thumb.height = 176;
      thumb.getContext('2d').drawImage(canvas, 0, 0, 336, 176);
      window.FrameUpTrack?.exported?.({ tool: 'nl-puzzle', format: format === 'png' ? 'png' : 'jpg', label: name, dest: 'download', width: R.WIDTH, height: R.HEIGHT, bytes: blob.size, count: 1, meta: { publication: state.publication, answers: state.options.length, blur: state.blur, zoom: Number(state.crop.zoom) }, thumb: thumb.toDataURL('image/jpeg', 0.7) });
    } catch { /* tracking is optional */ }
  }

  function boot() {
    Object.assign(els, {
      publication: $('np-publication'),
      view: $('np-view'), notice: $('np-notice'), announce: $('np-announce'),
      file: $('np-file'), drop: $('np-drop'), searchForm: $('np-search-form'), search: $('np-search'), results: $('np-results'), searchStatus: $('np-search-status'),
      linkForm: $('np-link-form'), link: $('np-link'),
      crop: $('np-crop'), cropWrap: $('np-crop-wrap'), cropEmpty: $('np-crop-empty'),
      zoom: $('np-zoom'), zoomOut: $('np-zoom-out'), blur: $('np-blur'), blurOut: $('np-blur-out'), shuffle: $('np-shuffle'),
      headline: $('np-headline'), options: $('np-options'), add: $('np-add'), count: $('np-count'),
      canvas: $('np-canvas'), missing: $('np-missing'), dlJpg: $('np-dl-jpg'), dlPng: $('np-dl-png'), credit: $('np-credit'),
    });
    R.PUBLICATIONS.forEach(p => els.publication.append(el('option', { value: p.id, text: p.label })));
    els.publication.value = state.publication;
    els.publication.addEventListener('change', () => {
      state.publication = els.publication.value;
      try { localStorage.setItem(PUB_KEY, state.publication); } catch { /* storage blocked */ }
      sync();
      announce(`Colours set for ${R.paletteFor(state.publication).label}.`);
    });
    els.file.addEventListener('change', () => { useFile(els.file.files?.[0]); els.file.value = ''; });
    ['dragenter', 'dragover'].forEach(type => els.drop.addEventListener(type, event => { event.preventDefault(); els.drop.dataset.over = 'true'; }));
    ['dragleave', 'drop'].forEach(type => els.drop.addEventListener(type, () => { delete els.drop.dataset.over; }));
    els.drop.addEventListener('drop', event => { event.preventDefault(); useFile(event.dataTransfer?.files?.[0]); });
    document.addEventListener('paste', event => {
      const file = [...(event.clipboardData?.files || [])].find(f => /^image\//.test(f.type));
      if (file) { event.preventDefault(); useFile(file); }
    });
    els.searchForm.addEventListener('submit', event => { event.preventDefault(); search(els.search.value); });
    els.linkForm.addEventListener('submit', event => { event.preventDefault(); useLink(els.link.value); });
    els.zoom.addEventListener('input', () => { state.crop = { ...state.crop, zoom: Number(els.zoom.value) }; sync(); });
    els.blur.addEventListener('input', () => { state.blur = Number(els.blur.value); sync(); });
    els.shuffle.addEventListener('click', () => { state.seed = newSeed(); sync(); announce('Tiles shuffled.'); });
    els.headline.addEventListener('input', () => { state.headline = els.headline.value; sync(); });
    els.add.addEventListener('click', () => {
      if (state.options.length >= R.MAX_OPTIONS) return;
      state.options.push('');
      renderOptions(state.options.length - 1);
      sync();
      announce(`Answer added. ${state.options.length} answers.`);
    });
    els.dlJpg.addEventListener('click', () => download('jpg'));
    els.dlPng.addEventListener('click', () => download('png'));
    bindPicker();
    window.addEventListener('resize', () => { if (state.image) sync(); });
    renderOptions();
    sync();
    // Redraw once the fonts are in, so the preview uses Roboto, not the fallback.
    if (document.fonts?.load) Promise.all([document.fonts.load('700 52px Roboto'), document.fonts.ready]).then(sync, () => {});
  }

  window.FrameUpNLPuzzle = { state, sync, setImage, useLink };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
