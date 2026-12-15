// FrameUp NL Ad Mockups page (nl-ad.html). Drawn in the browser by
// nl-ad-render.js. No AI, no cost. (nl-ad-email.js adds the beehiiv preview.)
(function () {
  'use strict';
  const R = window.NLAdRender;
  const $ = id => document.getElementById(id);
  const PUB_KEY = 'frameup.nlAd.publication';

  const state = {
    publication: savedPublication(),
    label: 'PAIRINGS',
    title: '',
    image: null,
    body: '',
    cta: '',
  };
  const els = {};
  const listeners = new Set();

  function savedPublication() {
    try {
      const id = localStorage.getItem(PUB_KEY) || localStorage.getItem('frameup.nlPuzzle.publication');
      if (R.PUBLICATIONS.some(p => p.id === id)) return id;
    } catch { /* storage blocked */ }
    return R.DEFAULT_PUBLICATION;
  }
  function el(tag, attrs = {}) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value);
    }
    return node;
  }
  function announce(text) { els.announce.textContent = ''; setTimeout(() => { els.announce.textContent = text; }, 30); }
  function notice(text, tone = 'warn') {
    els.notice.textContent = text || '';
    els.notice.dataset.tone = tone;
    els.notice.hidden = !text;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => (img.naturalWidth ? resolve(img) : reject(new Error('empty image')));
      img.onerror = () => reject(new Error('image failed'));
      img.src = src;
    });
  }
  async function useFile(file) {
    if (!file || !/^image\//.test(file.type) || /svg/.test(file.type)) { notice('Use a JPG, PNG or WebP image.'); return; }
    try {
      state.image = await loadImage(URL.createObjectURL(file));
      els.dropHint.textContent = `${file.name} (${state.image.naturalWidth}×${state.image.naturalHeight})`;
      notice('');
      sync();
      announce('Partner image added.');
    } catch { notice('That image could not be opened. Try another file.'); }
  }

  function bold() {
    const t = els.copy;
    const out = R.toggleBold(t.value, t.selectionStart, t.selectionEnd);
    if (out.text === t.value) { announce('Select the words to make bold first.'); t.focus(); return; }
    t.value = out.text;
    t.focus();
    t.setSelectionRange(out.start, out.end);
    state.body = t.value;
    sync();
  }

  let raf = 0;
  function missingFields() {
    const missing = [];
    if (!state.label.trim()) missing.push('the section name');
    if (!state.title.trim()) missing.push('the ad title');
    if (!state.image) missing.push('the partner image');
    if (!state.body.trim()) missing.push('the ad copy');
    if (!state.cta.trim()) missing.push('the button text');
    return missing;
  }
  function sync() {
    const missing = missingFields();
    els.missing.textContent = missing.length ? `Add ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')} to download.` : '';
    els.dlPng.disabled = els.dlJpg.disabled = els.dlPdf.disabled = missing.length > 0;
    els.view.dataset.state = state.image ? 'ready' : 'empty';
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); });
  }
  function draw() {
    const canvas = els.canvas;
    const ctx = canvas.getContext('2d');
    const size = R.sizeFor(ctx, state, { placeholders: true });
    if (canvas.width !== size.width || canvas.height !== size.height) { canvas.width = size.width; canvas.height = size.height; }
    canvas.style.aspectRatio = `${size.width} / ${size.height}`;
    R.drawAd(ctx, state, { placeholders: true });
    listeners.forEach(fn => { try { fn(); } catch (error) { console.warn(error); } });
  }

  async function download(format) {
    if (els.dlPng.disabled) return;
    try { await Promise.race([document.fonts?.load?.('700 37px "Acumin Post"'), new Promise(r => setTimeout(r, 3000))]); } catch { /* draw with what is loaded */ }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const size = R.sizeFor(ctx, state);
    canvas.width = size.width; canvas.height = size.height;
    R.drawAd(ctx, state);
    let blob = null;
    try {
      blob = format === 'pdf'
        ? await window.NLAdPdf.fromCanvas(canvas, { cssWidth: size.width / 2, title: state.title.trim() })
        : await new Promise(resolve => canvas.toBlob(resolve, format === 'jpg' ? 'image/jpeg' : 'image/png', 0.92));
    } catch { blob = null; }
    if (!blob) { notice('The mockup could not be saved. Try again, or use another image.', 'bad'); return; }
    const name = `${R.fileName(state.title, state.publication)}.${format}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    announce(`Downloaded ${name}.`);
    try {
      const thumb = document.createElement('canvas');
      thumb.width = 160; thumb.height = Math.round(160 * size.height / size.width);
      thumb.getContext('2d').drawImage(canvas, 0, 0, thumb.width, thumb.height);
      window.FrameUpTrack?.exported?.({ tool: 'nl-ad', format, label: name, dest: 'download', width: size.width, height: size.height, bytes: blob.size, count: 1, meta: { publication: state.publication, boldWords: (state.body.match(/\*\*(.+?)\*\*/g) || []).length }, thumb: thumb.toDataURL('image/jpeg', 0.7) });
    } catch { /* tracking is optional */ }
  }

  function boot() {
    Object.assign(els, {
      view: $('na-view'), notice: $('na-notice'), announce: $('na-announce'),
      publication: $('na-publication'), label: $('na-label'), title: $('na-ad-title'),
      file: $('na-file'), drop: $('na-drop'), dropHint: $('na-drop-hint'),
      copy: $('na-copy'), bold: $('na-bold'), cta: $('na-cta'),
      canvas: $('na-canvas'), missing: $('na-missing'), dlPng: $('na-dl-png'), dlJpg: $('na-dl-jpg'), dlPdf: $('na-dl-pdf'),
    });
    R.PUBLICATIONS.forEach(p => els.publication.append(el('option', { value: p.id, text: p.label })));
    els.publication.value = state.publication;
    els.publication.addEventListener('change', () => {
      state.publication = els.publication.value;
      try { localStorage.setItem(PUB_KEY, state.publication); } catch { /* storage blocked */ }
      sync();
      announce(`Colours set for ${R.adColors(state.publication).label}.`);
    });
    const bind = (input, key) => input.addEventListener('input', () => { state[key] = input.value; sync(); });
    bind(els.label, 'label'); bind(els.title, 'title'); bind(els.copy, 'body'); bind(els.cta, 'cta');
    els.label.addEventListener('blur', () => { els.label.value = els.label.value.toUpperCase(); });
    els.bold.addEventListener('mousedown', event => event.preventDefault()); // keep the selection
    els.bold.addEventListener('click', bold);
    els.copy.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'b') { event.preventDefault(); bold(); }
    });
    els.file.addEventListener('change', () => { useFile(els.file.files?.[0]); els.file.value = ''; });
    ['dragenter', 'dragover'].forEach(type => els.drop.addEventListener(type, event => { event.preventDefault(); els.drop.dataset.over = 'true'; }));
    ['dragleave', 'drop'].forEach(type => els.drop.addEventListener(type, () => { delete els.drop.dataset.over; }));
    els.drop.addEventListener('drop', event => { event.preventDefault(); useFile(event.dataTransfer?.files?.[0]); });
    document.addEventListener('paste', event => {
      const file = [...(event.clipboardData?.files || [])].find(f => /^image\//.test(f.type));
      if (file) { event.preventDefault(); useFile(file); }
    });
    els.dlPng.addEventListener('click', () => download('png'));
    els.dlJpg.addEventListener('click', () => download('jpg'));
    els.dlPdf.addEventListener('click', () => download('pdf'));
    sync();
    if (document.fonts?.load) Promise.all([document.fonts.load('700 20px Roboto'), document.fonts.load('400 20px Roboto'), document.fonts.load('700 37px "Acumin Post"'), document.fonts.ready]).then(sync, () => {});
  }

  window.FrameUpNLAd = { state, sync, missingFields, canvas: () => els.canvas, onDraw: fn => listeners.add(fn), announce: text => announce(text) };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
