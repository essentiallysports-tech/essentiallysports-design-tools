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
  // Mood picks the PHOTO (it goes into the ES Image Pool search); it never
  // goes to the AI, which keeps the face as photographed. The Figma frames
  // name moods the same way: "Alyssa Thomas (smirk)", "... laugh".
  const EXPRESSIONS = ['serious', 'smiling', 'laughing', 'smirking', 'celebrating', 'angry', 'focused', 'sad', 'neutral'];
  const MOOD_WORDS = { smirk: 'smirking', smirking: 'smirking', laugh: 'laughing', laughing: 'laughing', smile: 'smiling', smiling: 'smiling', happy: 'smiling', sad: 'sad', angry: 'angry', mad: 'angry', serious: 'serious', focused: 'focused', celebrating: 'celebrating', celebrate: 'celebrating', neutral: 'neutral' };
  // "Alyssa Thomas (smirk)" -> { name: 'Alyssa Thomas', expression: 'smirking' }.
  function moodFromName(text) {
    const match = /^(.*?)\s*\(([^()]{1,20})\)\s*$/.exec(String(text || ''));
    if (!match) return null;
    const mood = MOOD_WORDS[match[2].trim().toLowerCase()];
    return mood ? { name: match[1], expression: mood } : null;
  }
  const STATUS_TEXT = { idle: '', photo: 'Loading the photo…', restyle: 'Restyling (about 20 s)…', align: 'Lining up…', ready: 'Ready', nocut: 'Left out: no cut-out', error: 'Failed' };

  const state = {
    people: [],
    perSubjectUsd: 0.042,
    fallbackUsd: 0.067,
    promptVersion: 'fi-bw-2', // replaced by the server's PROMPT_VERSION (GET)
    face: 'original',
    grade: 'es',
    keepHues: [],
    variant: 0,
    variantId: 'centre', // the picked layout card, kept by id across re-renders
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
  // Entries are { url, at }; the store keeps the newest CACHE_KEEP (each is
  // a 1-2 MB data URL).
  const CACHE_KEEP = 30;
  const cacheGet = async key => { const hit = await idb('readonly', store => store.get(key)); return typeof hit === 'string' ? hit : hit?.url || null; };
  async function cachePut(key, url) {
    await idb('readwrite', store => store.put({ url, at: Date.now() }, key));
    await idb('readwrite', store => {
      const req = store.openCursor();
      const all = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) { all.push({ key: cursor.key, at: Number(cursor.value?.at) || 0 }); cursor.continue(); return; }
        all.sort((a, b) => b.at - a.at).slice(CACHE_KEEP).forEach(item => store.delete(item.key));
      };
      return req;
    });
  }
  // Uploads are keyed on a SHA-256 of the whole data URL (not its tail).
  async function photoKey(photo) {
    if (!photo.upload) return photo.sourceUrl;
    if (photo.hash) return photo.hash;
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(photo.dataUrl));
      photo.hash = `sha256:${[...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')}`;
    } catch { photo.hash = `len:${photo.dataUrl.length}:${photo.dataUrl.slice(-512)}`; }
    return photo.hash;
  }

  // ─── People ────────────────────────────────────────────────────────────
  // The team's colours (hex, primary first) from video-ads-teams.js, for the
  // "Team colours" look: full or short name, then a loose "ends with" match
  // ("KC Chiefs", "the Jaguars"). null when unknown.
  function teamPalette(team) {
    const T = window.VideoAdsTeams;
    const key = String(team || '').trim().toLowerCase();
    if (!T || !key) return null;
    const hit = T.findTeam(key) || T.TEAMS.find(t => key.endsWith(t.short.toLowerCase()) || t.name.toLowerCase().endsWith(key));
    return hit ? hit.colors.slice() : null;
  }
  function addPerson({ name, expression = 'serious', team = '' }) {
    const hinted = moodFromName(name);
    if (hinted) ({ name, expression } = hinted);
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!clean) return;
    if (state.people.length >= MAX_PEOPLE) { notice('Up to 4 people fit in a hero image.'); return; }
    const person = {
      id: state.nextId++, name: clean, expression: EXPRESSIONS.includes(expression) ? expression : 'serious', team, palette: teamPalette(team),
      lead: !state.people.length, photos: [], photo: null, searching: false, status: 'idle', error: '', notes: [],
    };
    state.people.push(person);
    renderPeople();
    searchPhotos(person);
  }

  async function searchPhotos(person) {
    const before = person.photo;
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
      person.photos = results.slice(0, 6);
    } catch {
      person.photos = [];
    }
    if (person.removed) return;
    // Keep an upload (licensed, credited) as is. Keep an ES pick only if it
    // is still in the new results (same object, so its result stays), else
    // take the new top result.
    if (!person.photo?.upload) {
      const at = person.photo ? person.photos.findIndex(item => item.sourceUrl === person.photo.sourceUrl) : -1;
      if (at >= 0) person.photos[at] = person.photo;
      else person.photo = person.photos[0] || null;
    }
    person.searching = false;
    if (person.photo !== before) resetResult(person);
    renderPeople();
  }

  function resetResult(person) {
    person.run = (person.run || 0) + 1; // a restyle still running for the old photo is dropped
    person.running = false;
    person.status = 'idle';
    person.src = null; person.ai = null; person.prep = null; person.aiMeta = null; person.kit = null; person.error = ''; person.notes = [];
  }

  function removePerson(person) {
    person.run = (person.run || 0) + 1;
    person.removed = true;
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
      const redo = ['ready', 'nocut', 'error'].includes(person.status) && !state.busy && !person.running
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
    $('fi-make').disabled = !ready || state.busy || state.people.some(person => person.running);
    const est = F.estimateUsd(ready, state.perSubjectUsd);
    $('fi-make').textContent = ready ? `Make Hero FI  ·  ≈ $${est.toFixed(2)}` : 'Make Hero FI';
    renderDisclosure();
  }

  // ─── Make ──────────────────────────────────────────────────────────────
  async function makeOne(person, { fresh = false } = {}) {
    if (!person.photo || person.running) return;
    // Every await below re-checks that this person still has the same photo
    // (picking another photo, a new search or Remove bumps person.run), so a
    // late reply never lands on the wrong photo or credit.
    const run = (person.run || 0) + 1;
    person.run = run;
    const photo = person.photo;
    const stale = () => person.run !== run || person.photo !== photo || person.removed;
    person.running = true;
    person.error = ''; person.notes = [];
    person.src = null; person.ai = null; person.prep = null; person.aiMeta = null; person.kit = null;
    try {
      person.status = 'photo'; renderPeople();
      const srcImg = await loadImage(photo.upload ? photo.dataUrl : photo.proxyUrl);
      if (stale()) return;
      const src = pixels(srcImg);
      const key = `${state.promptVersion}|${await photoKey(photo)}|${person.team || ''}`;
      let aiUrl = fresh ? null : await cacheGet(key);
      if (stale()) return;
      let aiMeta = aiUrl ? { cached: true, costUsd: 0 } : null;
      if (!aiUrl) {
        person.status = 'restyle'; renderPeople();
        const body = photo.upload
          ? { op: 'restyle', imageDataUrl: photo.dataUrl, credit: photo.credit, rightsConfirmed: true, team: person.team }
          : { op: 'restyle', imageUrl: photo.sourceUrl, team: person.team };
        const reply = await api(body);
        // Paid even if the photo changed meanwhile: keep the guide for later.
        if (reply.ok && reply.data?.image) cachePut(key, reply.data.image);
        if (stale()) return;
        if (reply.data?.skipped || reply.data?.mode === 'free' && !reply.data?.image) {
          aiUrl = null;
        } else if (!reply.ok || !reply.data?.image) {
          throw new Error(reply.data?.error || 'The photo could not be restyled.');
        } else {
          aiUrl = reply.data.image;
          aiMeta = { cached: Boolean(reply.data.cached), costUsd: Number(reply.data.costUsd) || 0, model: reply.data.model };
        }
      }
      const ai = aiUrl ? pixels(await loadImage(aiUrl)) : null;
      if (stale()) return;
      person.status = 'align'; renderPeople();
      await nextFrame();
      if (stale()) return;
      const prep = F.prepareSubject({ src, ai });
      // The kit colour for the "Team colours" layout (null for white/black kits).
      Object.assign(person, { src, ai, prep, aiMeta, kit: prep.alpha ? F.kitColour(src, prep) : null });
      // No cut-out = the person is left out of every layout: say so, never "Ready".
      person.status = prep.alpha ? 'ready' : 'nocut';
      if (ai && !prep.alpha) person.notes.push('The AI version did not line up with this photo, so there is no cut-out and this person is left out. Try another photo (Redo may not line up either).');
      if (!ai) person.notes.push('AI is paused (or off), so there is no cut-out and this person is left out. Hero FI needs the AI restyle; try again when AI is back.');
      // QA: part of the cut-out did not match the person (someone in front).
      if (prep.alpha && prep.residueShare > 0.002) person.notes.push('Part of this photo inside the cut-out did not match the person (someone in front, or the crowd), so it was cut away. Check the edges, or pick a cleaner photo.');
    } catch (error) {
      if (stale()) return;
      person.status = 'error';
      person.error = error.message || 'Something went wrong.';
    } finally {
      if (person.run === run) person.running = false;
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
    announce(`Done. The layouts are ready. AI cost about $${spent.toFixed(2)}.`);
  }

  // ─── Variants ──────────────────────────────────────────────────────────
  function subjectsFor(grade) {
    return state.people.filter(person => person.src && person.prep?.alpha).map(person => {
      const keepHues = state.keepHues;
      const rendered = F.renderSubject({ src: person.src, ai: person.ai, mode: state.face, preset: grade, keepHues, prepared: person.prep });
      return { img: rendered.img, lead: person.lead, name: person.name, expression: person.expression, kit: person.kit || null, palette: person.palette || null };
    });
  }
  function scaledTarget(target, width) {
    const k = width / target.width;
    return { ...target, width: Math.round(target.width * k), height: Math.round(target.height * k) };
  }

  async function renderVariants() {
    const wrap = $('fi-variants');
    const ready = state.people.filter(person => person.src && person.prep?.alpha);
    const missing = state.people.filter(person => ['nocut', 'error'].includes(person.status));
    if (missing.length) notice(`${missing.map(p => p.name).join(', ')}: no cut-out (AI paused, failed or did not line up), so ${missing.length === 1 ? 'this person is' : 'they are'} left out. See the note under ${missing.length === 1 ? 'the name' : 'each name'}.`, 'warn');
    else notice('');
    if (!ready.length) { wrap.replaceChildren(); $('fi-variants-empty').hidden = false; $('fi-preview').hidden = true; state.renders = []; return; }
    $('fi-variants-empty').hidden = true;
    await nextFrame();
    const byGrade = {};
    const gradeFor = variant => (variant.grade === 'punchy' ? 'punchy' : state.grade);
    state.renders = [];
    wrap.replaceChildren();
    // "Team colours" only when someone pictured has a kit colour or a known team.
    const anyKit = state.people.some(person => (person.kit || person.palette) && person.src && person.prep?.alpha);
    const shown = F.VARIANTS.filter(variant => variant.look !== 'team' || anyKit);
    // The picked card is kept by id; if it is gone (Team colours after the
    // only kit was removed) fall back to its own layout ("Lead centre").
    let pickedIndex = shown.findIndex(variant => variant.id === state.variantId);
    if (pickedIndex < 0) {
      const gone = F.VARIANTS.find(variant => variant.id === state.variantId);
      pickedIndex = Math.max(0, shown.findIndex(variant => variant.id === (gone?.layout || 'centre')));
    }
    state.variant = pickedIndex;
    for (const [index, variant] of shown.entries()) {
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
          pickVariant((state.variant + step + shown.length) % shown.length);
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
    pickVariant(pickedIndex, { keepId: true });
  }

  function pickVariant(index, { keepId = false } = {}) {
    state.variant = index;
    // A user pick is remembered by id; an automatic fallback keeps the
    // original choice so it comes back when its card does.
    if (!keepId && state.renders[index]) state.variantId = state.renders[index].variant.id;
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
    if (render.warnings.includes('soft')) lines.push('A photo is enlarged past what looks sharp (over 2.4x), so it is too soft to ship as is. Pick a bigger ES photo of that person.');
    if (render.warnings.includes('short')) lines.push('A photo ends above the fade, so its body is continued down under the fade. A photo showing more of the body fits better.');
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
    const variant = state.renders[state.variant]?.variant || F.VARIANTS[0];
    const grade = variant.grade === 'punchy' ? 'punchy' : state.grade;
    const subjects = subjectsFor(grade);
    const out = F.composeFI(subjects, F.TARGETS[targetId], variant);
    const canvas = toCanvas(out.image);
    return new Promise(resolve => canvas.toBlob(blob => resolve(blob), 'image/jpeg', 0.86));
  }
  // Exactly the people in the image (same filter as subjectsFor), so credits,
  // file names and tracking never name someone who is not pictured.
  function names() {
    return state.people.filter(person => person.src && person.prep?.alpha).sort((a, b) => Number(b.lead) - Number(a.lead));
  }
  // The AI-retouch disclosure travels with the file name too.
  const fileName = (people, suffix) => F.fileName(people, state.face === 'ai' ? `AI retouch ${suffix}` : suffix);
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
        const zip = window.FrameUpZip.zip([{ name: fileName(people, 'D'), data: d, date: new Date() }, { name: fileName(people, 'M'), data: m, date: new Date() }]);
        save(new Blob([zip], { type: 'application/zip' }), fileName(people, 'D + M').replace(/\.jpg$/, '.zip'), { format: 'zip', label: 'D + M', count: 2 });
      } else {
        const id = { d: 'd', m: 'm', n: 'newsletter' }[kind];
        const size = F.TARGETS[id] || {};
        const blob = await fullSize(id);
        save(blob, fileName(people, { d: 'D', m: 'M', n: 'Newsletter FI' }[kind]), { format: 'jpg', label: { d: 'D', m: 'M', n: 'Newsletter' }[kind], width: size.width, height: size.height, thumb: blob });
      }
      announce('Downloaded.');
    } catch {
      notice('The download could not be made. Try again.', 'bad');
    }
    $(button).disabled = false;
  }

  function creditsText() {
    const credits = names().map(person => `${person.name}: ${person.photo?.credit || 'ES Image Pool'}`).join(' · ');
    return credits && state.face === 'ai' ? `${credits} · AI-retouched (faces redrawn by AI from the licensed photos)` : credits;
  }
  function renderDisclosure() {
    const ai = state.face === 'ai';
    const anyAi = state.people.some(person => person.ai);
    $('fi-disclosure-text').textContent = ai
      ? 'AI retouched these licensed photos and may alter details (faces included). Cut-out and kept colours by AI.'
      : anyAi || !state.people.length
        ? 'Cut-out and kept colours chosen by AI from the licensed photo. Faces and every pixel are the original photo.'
        : 'Hero FI needs the AI restyle for the cut-out.';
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
    if (status.data?.fallbackUsd) state.fallbackUsd = Number(status.data.fallbackUsd);
    if (status.data?.promptVersion) state.promptVersion = String(status.data.promptVersion).slice(0, 40);
    if (status.ok && status.data?.configured === false) notice('AI is not set up here. Hero FI needs the AI restyle for the cut-out, so it is paused until AI is configured.', 'warn');
    view.dataset.state = 'ready';
    $('fi-cost').textContent = `One AI restyle per person, about $${state.perSubjectUsd.toFixed(2)} each (up to $${state.fallbackUsd.toFixed(2)} if the backup model is needed; a 3-person FI is about $${F.estimateUsd(3, state.perSubjectUsd).toFixed(2)}). Layouts, grades and downloads are free.`;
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
