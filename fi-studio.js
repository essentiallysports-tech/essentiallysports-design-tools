// FrameUp Hero FI page (fi-studio.html): pick 1-4 people, one licensed ES
// photo each, one AI restyle each (/api/fi-restyle), then four free layouts
// (desktop + mobile) rendered in the browser by fi-render.js and downloaded
// as JPG. Nothing is uploaded or stored: the files are made here.
//
// Rights and likeness: photos come only from the ES Image Pool (or an upload
// the person confirms ES holds the rights to, with a credit). By default the
// face and every pixel are the licensed photo's own ("Original face"); the AI
// image only says where team colours stay and where the background is.
// "AI retouch" (opt-in) uses the AI pixels and says so in the disclosure.
(() => {
  'use strict';
  const F = window.FrameUpFI;
  if (!F) return;
  const $ = id => document.getElementById(id);
  const view = $('fi-view');
  const MAX_PEOPLE = 4;
  const MAX_SIDE = 1600;
  const PREVIEW = { d: 1280, m: 640 };
  const EXPRESSIONS = ['serious', 'smiling', 'celebrating', 'angry', 'focused', 'sad', 'neutral'];
  const STATUS_TEXT = { idle: '', photo: 'Loading the photo…', restyle: 'Restyling (about 20 s)…', align: 'Lining up…', ready: 'Ready', free: 'Ready (no AI: check colours)', error: 'Failed' };

  const state = {
    people: [],
    perSubjectUsd: 0.042,
    face: 'original',
    grade: 'es',
    keepHues: [],
    variant: 0,
    renders: [], // [{ d: canvas, m: canvas }] previews per variant
    headline: '',
    busy: false,
    nextId: 1,
  };

  // ─── Small helpers ─────────────────────────────────────────────────────
  function announce(text) { $('fi-announce').textContent = text; }
  function notice(text, tone = '') {
    const box = $('fi-notice');
    box.hidden = !text;
    box.textContent = text || '';
    box.dataset.tone = tone;
  }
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
  async function token() {
    const auth = window.ESAuth;
    try {
      const client = (await auth?.ensureSupabaseReady?.()) ? auth.getSupabaseClient() : null;
      const session = client ? (await client.auth.getSession()).data?.session : null;
      return session?.access_token || '';
    } catch { return ''; }
  }
  async function api(body, method = 'POST') {
    const response = await fetch('/api/fi-restyle', {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` },
      body: method === 'POST' ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    return { status: response.status, ok: response.ok, data };
  }
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('The photo could not be loaded.'));
      img.src = src;
    });
  }
  // Pixels of an image, fitted inside MAX_SIDE (never upscaled).
  function pixels(img, maxSide = MAX_SIDE) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    return { width: w, height: h, data: data.data };
  }
  function toCanvas(image, canvas = document.createElement('canvas')) {
    canvas.width = image.width; canvas.height = image.height;
    canvas.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    return canvas;
  }

  // Browser copy of AI results (per photo + prompt version), so reopening
  // the page never pays twice for the same photo. No server storage.
  const DB = 'frameup-fi';
  function idb(mode, fn) {
    return new Promise(resolve => {
      try {
        const open = indexedDB.open(DB, 1);
        open.onupgradeneeded = () => open.result.createObjectStore('restyles');
        open.onerror = () => resolve(null);
        open.onsuccess = () => {
          try {
            const tx = open.result.transaction('restyles', mode);
            const req = fn(tx.objectStore('restyles'));
            tx.oncomplete = () => resolve(req?.result ?? null);
            tx.onerror = () => resolve(null);
          } catch { resolve(null); }
        };
      } catch { resolve(null); }
    });
  }
  const cacheGet = key => idb('readonly', store => store.get(key));
  const cachePut = (key, value) => idb('readwrite', store => store.put(value, key));

  // ─── People ────────────────────────────────────────────────────────────
  function addPerson({ name, expression = 'serious', team = '' }) {
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!clean) return;
    if (state.people.length >= MAX_PEOPLE) { notice('Up to 4 people fit in a hero image.'); return; }
    const person = {
      id: state.nextId++, name: clean, expression: EXPRESSIONS.includes(expression) ? expression : 'serious', team,
      lead: !state.people.length, photos: [], photo: null, searching: false, status: 'idle', error: '', notes: [],
    };
    state.people.push(person);
    renderPeople();
    searchPhotos(person);
  }

  async function searchPhotos(person) {
    person.searching = true;
    renderPeople();
    const query = `${person.name} ${person.expression === 'neutral' ? '' : person.expression}`.trim();
    try {
      const response = await fetch(`/api/es-image-search?query=${encodeURIComponent(query)}&per_page=12`, { headers: { Authorization: `Bearer ${await token()}` } });
      const data = await response.json().catch(() => ({}));
      let results = (data.results || []).filter(item => item.sourceUrl && item.proxyUrl);
      if (!results.length && query !== person.name) {
        const again = await fetch(`/api/es-image-search?query=${encodeURIComponent(person.name)}&per_page=12`, { headers: { Authorization: `Bearer ${await token()}` } });
        results = ((await again.json().catch(() => ({}))).results || []).filter(item => item.sourceUrl && item.proxyUrl);
      }
      // Prefer upper-body shots: landscape or near-square photos first.
      person.photos = results.slice(0, 6);
      if (!person.photo || person.photo.upload) person.photo = person.photos[0] || person.photo;
    } catch {
      person.photos = [];
    }
    person.searching = false;
    resetResult(person);
    renderPeople();
  }

  function resetResult(person) {
    person.status = 'idle';
    person.src = null; person.ai = null; person.prep = null; person.aiMeta = null; person.error = ''; person.notes = [];
  }

  function removePerson(person) {
    state.people = state.people.filter(item => item !== person);
    if (state.people.length && !state.people.some(item => item.lead)) state.people[0].lead = true;
    renderPeople();
    renderVariants();
  }

  function setLead(person) {
    state.people.forEach(item => { item.lead = item === person; });
    renderPeople();
    if (state.people.some(item => item.prep || item.src)) renderVariants();
  }

  // Upload: shrunk in the browser to 1600 px, credit + rights confirmation required.
  function uploadBox(person) {
    const id = `fi-up-${person.id}`;
    const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', id: `${id}-file`, class: 'fi-file' });
    const credit = el('input', { class: 'es-input', type: 'text', id: `${id}-credit`, placeholder: 'Imago / Getty / photographer', autocomplete: 'off' });
    const rights = el('input', { type: 'checkbox', id: `${id}-rights` });
    const error = el('p', { class: 'es-field__error', hidden: true });
    const use = el('button', {
      class: 'es-btn es-btn--sm', type: 'button', text: 'Use this photo',
      onclick: async () => {
        error.hidden = true;
        const chosen = file.files?.[0];
        if (!chosen) { error.textContent = 'Choose a photo first.'; error.hidden = false; return; }
        if (!credit.value.trim()) { error.textContent = 'Add the photo credit.'; error.hidden = false; return; }
        if (!rights.checked) { error.textContent = 'Confirm ES holds the rights to this photo.'; error.hidden = false; return; }
        try {
          const url = URL.createObjectURL(chosen);
          const img = await loadImage(url);
          const px = pixels(img, MAX_SIDE);
          URL.revokeObjectURL(url);
          const canvas = toCanvas(px);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
          person.photo = { upload: true, dataUrl, credit: credit.value.trim().slice(0, 160), title: chosen.name, thumbUrl: dataUrl };
          resetResult(person);
          renderPeople();
        } catch (err) { error.textContent = err.message; error.hidden = false; }
      },
    });
    return el('details', { class: 'fi-upload' }, [
      el('summary', { text: 'Upload a licensed photo' }),
      el('div', { class: 'fi-upload__body' }, [
        el('label', { class: 'es-field__label', for: file.id, text: 'Photo (JPG, PNG or WebP)' }), file,
        el('label', { class: 'es-field__label', for: credit.id, text: 'Credit' }), credit,
        el('label', { class: 'fi-check', for: rights.id }, [rights, el('span', { text: 'ES holds the rights to this photo' })]),
        error, use,
      ]),
    ]);
  }

  function renderPeople() {
    const list = $('fi-people');
    list.replaceChildren();
    $('fi-people-empty').hidden = state.people.length > 0;
    state.people.forEach((person, index) => {
      const select = el('select', { class: 'es-select es-select--sm', 'aria-label': `Expression for ${person.name}`, onchange: event => { person.expression = event.target.value; searchPhotos(person); } },
        EXPRESSIONS.map(value => el('option', { value, text: value[0].toUpperCase() + value.slice(1), selected: value === person.expression })));
      const strip = el('div', { class: 'fi-photos', role: 'radiogroup', 'aria-label': `Photos of ${person.name}` });
      if (person.searching) strip.append(el('p', { class: 'fi-empty', text: 'Finding ES photos…' }));
      else if (!person.photos.length && !person.photo) strip.append(el('p', { class: 'fi-empty', text: 'No ES photos found. Try the full name, or upload one.' }));
      const shown = person.photo?.upload ? [person.photo, ...person.photos] : person.photos;
      shown.forEach(photo => {
        const picked = person.photo === photo;
        strip.append(el('button', {
          class: 'fi-photo', type: 'button', role: 'radio', 'aria-checked': picked ? 'true' : 'false',
          'aria-label': `${photo.title || 'ES photo'}${photo.credit ? `, credit ${photo.credit}` : ''}`,
          onclick: () => { person.photo = photo; resetResult(person); renderPeople(); },
        }, [el('img', { src: photo.upload ? photo.dataUrl : (photo.thumbUrl || photo.sourceUrl), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })]));
      });
      const chip = person.status !== 'idle' ? el('span', { class: `fi-status fi-status--${person.status}`, text: person.status === 'error' ? `Failed: ${person.error}` : STATUS_TEXT[person.status] }) : null;
      const redo = ['ready', 'free', 'error'].includes(person.status) && !state.busy
        ? el('button', { class: 'es-btn es-btn--sm es-btn--tertiary', type: 'button', text: 'Redo', 'aria-label': `Redo ${person.name} (about $${state.perSubjectUsd.toFixed(2)})`, onclick: () => makeOne(person, { fresh: true }).then(renderVariants) })
        : null;
      list.append(el('li', { class: 'fi-person' }, [
        el('div', { class: 'fi-person__head' }, [
          el('button', { class: 'fi-star', type: 'button', 'aria-pressed': person.lead ? 'true' : 'false', 'aria-label': person.lead ? `${person.name} is the lead` : `Make ${person.name} the lead`, title: 'Lead (centre, in front)', onclick: () => setLead(person) },
            [el('span', { 'aria-hidden': 'true', text: person.lead ? '★' : '☆' })]),
          el('span', { class: 'fi-person__name', text: person.name }),
          select,
          el('button', { class: 'es-btn es-btn--sm es-btn--tertiary', type: 'button', text: 'Remove', 'aria-label': `Remove ${person.name}`, onclick: () => removePerson(person) }),
        ]),
        strip,
        el('div', { class: 'fi-person__foot' }, [
          el('span', { class: 'fi-credit', text: person.photo ? `Credit: ${person.photo.credit || 'ES Image Pool'}` : '' }),
          chip, redo,
        ]),
        uploadBox(person),
        ...person.notes.map(text => el('p', { class: 'fi-note', text })),
      ]));
      void index;
    });
    const ready = state.people.filter(person => person.photo).length;
    $('fi-make').disabled = !ready || state.busy;
    const est = F.estimateUsd(ready, state.perSubjectUsd);
    $('fi-make').textContent = ready ? `Make Hero FI  ·  ≈ $${est.toFixed(2)}` : 'Make Hero FI';
    renderDisclosure();
  }

  // ─── Make ──────────────────────────────────────────────────────────────
  async function makeOne(person, { fresh = false } = {}) {
    if (!person.photo) return;
    person.error = ''; person.notes = [];
    try {
      person.status = 'photo'; renderPeople();
      const srcImg = await loadImage(person.photo.upload ? person.photo.dataUrl : person.photo.proxyUrl);
      person.src = pixels(srcImg);
      const key = `fi-bw-2|${person.photo.upload ? person.photo.dataUrl.slice(-120) : person.photo.sourceUrl}|${person.team || ''}`;
      let aiUrl = fresh ? null : await cacheGet(key);
      person.aiMeta = aiUrl ? { cached: true, costUsd: 0 } : null;
      if (!aiUrl) {
        person.status = 'restyle'; renderPeople();
        const body = person.photo.upload
          ? { op: 'restyle', imageDataUrl: person.photo.dataUrl, credit: person.photo.credit, rightsConfirmed: true, team: person.team }
          : { op: 'restyle', imageUrl: person.photo.sourceUrl, team: person.team };
        const reply = await api(body);
        if (reply.data?.skipped || reply.data?.mode === 'free' && !reply.data?.image) {
          person.ai = null;
        } else if (!reply.ok || !reply.data?.image) {
          throw new Error(reply.data?.error || 'The photo could not be restyled.');
        } else {
          aiUrl = reply.data.image;
          person.aiMeta = { cached: Boolean(reply.data.cached), costUsd: Number(reply.data.costUsd) || 0, model: reply.data.model };
          cachePut(key, aiUrl);
        }
      }
      person.ai = aiUrl ? pixels(await loadImage(aiUrl)) : null;
      person.status = 'align'; renderPeople();
      await nextFrame();
      person.prep = F.prepareSubject({ src: person.src, ai: person.ai });
      person.status = person.prep.aligned ? 'ready' : 'free';
      if (person.ai && !person.prep.aligned) person.notes.push('The AI version did not line up with this photo, so colours were picked by rule. Check colours, or try another photo.');
      if (!person.ai) person.notes.push('AI is paused (or off), so colours were picked by rule and the background was not removed. Check the result.');
    } catch (error) {
      person.status = 'error';
      person.error = error.message || 'Something went wrong.';
    }
    renderPeople();
  }

  async function makeAll() {
    if (state.busy) return;
    state.busy = true;
    notice('');
    renderPeople();
    announce('Making your Hero FI. This takes about 20 seconds.');
    await Promise.all(state.people.filter(person => person.photo).map(person => makeOne(person)));
    state.busy = false;
    renderPeople();
    await renderVariants();
    const spent = state.people.reduce((sum, person) => sum + (person.aiMeta?.costUsd || 0), 0);
    announce(`Done. Four layouts are ready. AI cost about $${spent.toFixed(2)}.`);
  }

  // ─── Variants ──────────────────────────────────────────────────────────
  function subjectsFor(grade) {
    return state.people.filter(person => person.src && person.prep?.alpha).map(person => {
      const keepHues = state.keepHues;
      const rendered = F.renderSubject({ src: person.src, ai: person.ai, mode: state.face, preset: grade, keepHues, prepared: person.prep });
      return { img: rendered.img, lead: person.lead, name: person.name, expression: person.expression };
    });
  }
  function scaledTarget(target, width) {
    const k = width / target.width;
    return { ...target, width: Math.round(target.width * k), height: Math.round(target.height * k) };
  }

  async function renderVariants() {
    const wrap = $('fi-variants');
    const ready = state.people.filter(person => person.src && person.prep?.alpha);
    const missing = state.people.filter(person => person.src && !person.prep?.alpha);
    if (missing.length) notice(`${missing.map(p => p.name).join(', ')}: no cut-out yet (AI paused or failed), so ${missing.length === 1 ? 'this person is' : 'they are'} left out. Redo when AI is back.`, 'warn');
    if (!ready.length) { wrap.replaceChildren(); $('fi-variants-empty').hidden = false; $('fi-preview').hidden = true; state.renders = []; return; }
    $('fi-variants-empty').hidden = true;
    await nextFrame();
    const byGrade = {};
    const gradeFor = variant => (variant.grade === 'punchy' ? 'punchy' : state.grade);
    state.renders = [];
    wrap.replaceChildren();
    for (const [index, variant] of F.VARIANTS.entries()) {
      const grade = gradeFor(variant);
      byGrade[grade] = byGrade[grade] || subjectsFor(grade);
      const d = F.composeFI(byGrade[grade], scaledTarget(F.TARGETS.d, PREVIEW.d), variant);
      const m = F.composeFI(byGrade[grade], scaledTarget(F.TARGETS.m, PREVIEW.m), variant);
      state.renders.push({ variant, d: toCanvas(d.image), m: toCanvas(m.image), warnings: [...new Set([...d.warnings, ...m.warnings])] });
      const picked = index === state.variant;
      const card = el('button', {
        class: 'fi-variant', type: 'button', role: 'radio', 'aria-checked': picked ? 'true' : 'false', tabindex: picked ? '0' : '-1',
        'aria-label': `Layout ${index + 1}: ${variant.label}`,
        onclick: () => pickVariant(index),
        onkeydown: event => {
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
          if (!step) return;
          event.preventDefault();
          pickVariant((state.variant + step + F.VARIANTS.length) % F.VARIANTS.length);
          wrap.querySelectorAll('.fi-variant')[state.variant]?.focus();
        },
      }, [
        el('span', { class: 'fi-variant__images' }, [state.renders[index].d, state.renders[index].m]),
        el('span', { class: 'fi-variant__label', text: `${index + 1}. ${variant.label}` }),
      ]);
      state.renders[index].d.className = 'fi-variant__d';
      state.renders[index].m.className = 'fi-variant__m';
      wrap.append(card);
      await nextFrame();
    }
    pickVariant(Math.min(state.variant, F.VARIANTS.length - 1));
  }

  function pickVariant(index) {
    state.variant = index;
    $('fi-variants').querySelectorAll('.fi-variant').forEach((card, i) => {
      card.setAttribute('aria-checked', i === index ? 'true' : 'false');
      card.tabIndex = i === index ? 0 : -1;
    });
    const render = state.renders[index];
    if (!render) return;
    $('fi-preview').hidden = false;
    for (const kind of ['d', 'm']) {
      const target = $(`fi-slot-${kind}`);
      target.width = render[kind].width; target.height = render[kind].height;
      target.getContext('2d').drawImage(render[kind], 0, 0);
    }
    paintOverlay();
    const warn = $('fi-warn');
    const lines = [];
    if (render.warnings.includes('upscale')) lines.push('A photo is enlarged more than 1.6x here, so it may look soft. A bigger or tighter photo of that person will look sharper.');
    if (render.warnings.includes('short')) lines.push('A photo ends above the fade, so its bottom edge is softened. A photo showing more of the body fits better.');
    warn.hidden = !lines.length;
    warn.textContent = lines.join(' ');
  }

  function paintOverlay() {
    // The person's own words, as typed: never changed, never baked in.
    const text = $('fi-overlay').value;
    $('fi-slot-d-text').textContent = text;
    $('fi-slot-m-text').textContent = text;
  }

  // ─── Downloads (full size) ─────────────────────────────────────────────
  async function fullSize(targetId) {
    const variant = F.VARIANTS[state.variant];
    const grade = variant.grade === 'punchy' ? 'punchy' : state.grade;
    const subjects = subjectsFor(grade);
    const out = F.composeFI(subjects, F.TARGETS[targetId], variant);
    const canvas = toCanvas(out.image);
    return new Promise(resolve => canvas.toBlob(blob => resolve(blob), 'image/jpeg', 0.86));
  }
  function names() {
    return state.people.filter(person => person.src).sort((a, b) => Number(b.lead) - Number(a.lead));
  }
  function save(blob, name, info = {}) {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url });
    a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    try {
      window.FrameUpTrack?.exported?.({ tool: 'hero-fi', format: info.format || 'jpg', label: info.label || name, dest: 'download', width: info.width, height: info.height, bytes: blob.size, count: info.count || 1, meta: { people: names().length, face: state.face }, thumb: info.thumb });
    } catch {}
  }
  async function download(kind) {
    const button = { d: 'fi-dl-d', m: 'fi-dl-m', n: 'fi-dl-n', both: 'fi-dl-both' }[kind];
    $(button).disabled = true;
    announce('Making the full-size files…');
    await nextFrame();
    try {
      const people = names();
      if (kind === 'both') {
        const d = new Uint8Array(await (await fullSize('d')).arrayBuffer());
        const m = new Uint8Array(await (await fullSize('m')).arrayBuffer());
        const zip = window.FrameUpZip.zip([{ name: F.fileName(people, 'D'), data: d, date: new Date() }, { name: F.fileName(people, 'M'), data: m, date: new Date() }]);
        save(new Blob([zip], { type: 'application/zip' }), F.fileName(people, 'D + M').replace(/\.jpg$/, '.zip'), { format: 'zip', label: 'D + M', count: 2 });
      } else {
        const id = { d: 'd', m: 'm', n: 'newsletter' }[kind];
        const size = F.TARGETS[id] || {};
        const blob = await fullSize(id);
        save(blob, F.fileName(people, { d: 'D', m: 'M', n: 'Newsletter FI' }[kind]), { format: 'jpg', label: { d: 'D', m: 'M', n: 'Newsletter' }[kind], width: size.width, height: size.height, thumb: blob });
      }
      announce('Downloaded.');
    } catch {
      notice('The download could not be made. Try again.', 'bad');
    }
    $(button).disabled = false;
  }

  function creditsText() {
    return names().map(person => `${person.name}: ${person.photo?.credit || 'ES Image Pool'}`).join(' · ');
  }
  function renderDisclosure() {
    const ai = state.face === 'ai';
    const anyAi = state.people.some(person => person.ai);
    $('fi-disclosure-text').textContent = ai
      ? 'AI retouched these licensed photos and may alter details (faces included). Cut-out and kept colours by AI.'
      : anyAi || !state.people.length
        ? 'Cut-out and kept colours chosen by AI from the licensed photo. Faces and every pixel are the original photo.'
        : 'Colours picked by rule from the licensed photo (no AI).';
    const credits = creditsText();
    $('fi-credits').textContent = credits ? `Photo credits: ${credits}` : 'Photo credits appear here.';
  }

  // ─── Wiring ────────────────────────────────────────────────────────────
  function segmented(id, attr, onPick) {
    const group = $(id);
    const items = [...group.querySelectorAll('[role="radio"]')];
    const pick = item => {
      items.forEach(other => { other.setAttribute('aria-checked', other === item ? 'true' : 'false'); other.tabIndex = other === item ? 0 : -1; });
      onPick(item.dataset[attr]);
    };
    items.forEach((item, i) => {
      item.addEventListener('click', () => pick(item));
      item.addEventListener('keydown', event => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = items[(i + step + items.length) % items.length];
        next.focus(); pick(next);
      });
    });
  }
  function hueOf(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16 & 255) / 255; const g = (n >> 8 & 255) / 255; const b = (n & 255) / 255;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const c = max - min;
    if (!c) return null;
    let h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
    h *= 60;
    return h < 0 ? h + 360 : h;
  }

  async function findPeople() {
    const text = $('fi-headline').value.trim();
    if (!text) { $('fi-headline').focus(); return; }
    const button = $('fi-find');
    button.disabled = true;
    button.textContent = 'Finding…';
    try {
      const reply = await api({ op: 'subjects', text });
      if (!reply.ok || !reply.data?.subjects) throw new Error(reply.data?.error || 'People could not be found. Add names instead.');
      if (reply.data.headline && !$('fi-overlay').value) $('fi-overlay').value = reply.data.headline;
      if (!reply.data.subjects.length) notice('No names found in that headline. Add the people below.');
      reply.data.subjects.forEach(item => {
        if (!state.people.some(person => person.name.toLowerCase() === item.name.toLowerCase())) addPerson(item);
      });
      paintOverlay();
    } catch (error) {
      notice(error.message, 'warn');
    }
    button.disabled = false;
    button.textContent = 'Find people';
  }

  async function init() {
    view.dataset.state = 'loading';
    const status = await api(null, 'GET').catch(() => ({ status: 0, data: {} }));
    if (status.status === 403) { view.dataset.state = 'blocked'; notice('Hero FI is open to admins only for now.'); $('fi-grid').hidden = true; return; }
    if (status.status === 404) { view.dataset.state = 'blocked'; notice('Hero FI is switched off.'); $('fi-grid').hidden = true; return; }
    if (status.data?.perSubjectUsd) state.perSubjectUsd = Math.max(0.042, Number(status.data.perSubjectUsd));
    if (status.ok && status.data?.configured === false) notice('AI is not set up here, so colours are picked by rule.', 'warn');
    view.dataset.state = 'ready';
    $('fi-cost').textContent = `One AI restyle per person, about $${state.perSubjectUsd.toFixed(2)} each (a 3-person FI is about $${F.estimateUsd(3, state.perSubjectUsd).toFixed(2)}). Layouts, grades and downloads are free.`;
    renderPeople();
  }

  $('fi-find').addEventListener('click', findPeople);
  $('fi-headline').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); findPeople(); } });
  const add = () => { addPerson({ name: $('fi-name').value }); $('fi-name').value = ''; };
  $('fi-add').addEventListener('click', add);
  $('fi-name').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); add(); } });
  $('fi-make').addEventListener('click', makeAll);
  segmented('fi-face', 'face', value => { state.face = value; renderDisclosure(); renderVariants(); });
  segmented('fi-grade', 'grade', value => { state.grade = value; renderVariants(); });
  $('fi-keep-add').addEventListener('click', () => {
    const hue = hueOf($('fi-keep').value);
    if (hue == null) { notice('Pick a colour, not a grey.'); return; }
    state.keepHues = [...state.keepHues, hue].slice(-3);
    $('fi-keep-clear').hidden = false;
    renderVariants();
  });
  $('fi-keep-clear').addEventListener('click', () => { state.keepHues = []; $('fi-keep-clear').hidden = true; renderVariants(); });
  $('fi-overlay').addEventListener('input', paintOverlay);
  $('fi-dl-d').addEventListener('click', () => download('d'));
  $('fi-dl-m').addEventListener('click', () => download('m'));
  $('fi-dl-n').addEventListener('click', () => download('n'));
  $('fi-dl-both').addEventListener('click', () => download('both'));
  $('fi-copy-credit').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(creditsText()); announce('Credits copied.'); window.FrameUpTrack?.track?.('copy', { tool: 'hero-fi', action: 'credits' }); } catch { notice('Copy failed. Select the credits below instead.'); }
  });

  window.FrameUpFIStudio = { state, addPerson, renderVariants, makeAll };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
