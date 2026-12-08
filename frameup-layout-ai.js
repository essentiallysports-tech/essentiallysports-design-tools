// FrameUp Layout AI, the page half (the Social Media editor, index.html).
//
//   The "AI Layout" post type ('ai-layout'): a new layout designed for the
//   brief's data, drawn by frameup-compose.js into the editor canvas. Its
//   controls are one plain panel section (#ai-layout-fields, the same
//   .listicle-fields pattern as the other templates, so any panel layout can
//   host it): every text layer editable (text edits re-render), photos
//   replaceable, the colour mood, and "Save as template". The editor draws its
//   own ES mark (brand logo picker) and swipe button over it, so the swipe and
//   carousel rules hold; export (PNG / JPG, Export all) draws from a cached
//   render of the scene.
//
//   Design from a brief (Social): with the flag on, two new layouts are asked
//   for next to the template matches (/api/brief-design mode 'layout'), drawn
//   here, judged by the vision critic (mode 'layout-critic'), improved once and
//   added as options with a "New layout" badge, ranked by the critic's score.
//
//   Team layouts: "Save as template" keeps the scene's structure with every
//   word replaced by its slot (frameup-layout-ai-core.js slotify). Stored in
//   Supabase (frameup_team_layouts, supabase/migrations/20261130150000_*,
//   run 2026-11-30) with RLS, through the person's own session; this browser's
//   copy (localStorage) is the fallback. Listed in the post-type picker under
//   "Team layouts".
//
// Flag: ON for everyone (owner, 2026-11-30). ?layouts=off (remembered in
// localStorage 'frameup.layouts.v1') switches it off; ?layouts=on back on.
// Off: nothing is added to the brief flow or the picker and the brief server
// designs no layout; a design saved as an AI layout still draws.
// frameup-compose.js and frameup-layout-ai-core.js load on first use.
//
// For other lanes: window.FrameUpLayoutAI.applyEditPatch(patch) edits the
// AI layout on the canvas (text slots, tone, photo swap, add / remove a block,
// move / resize; see frameup-layout-ai-core.js applyEditPatch) and returns
// { applied, skipped }; .current() returns { scene, editable } or null.
(() => {
  'use strict';

  const SCRIPT = document.currentScript;
  const SRC = SCRIPT?.src || '';
  const VERSION = (SRC.match(/[?&]v=([^&#]+)/) || [])[1] || 'dev';
  const BASE = SRC ? SRC.replace(/frameup-layout-ai\.js(?:[?#].*)?$/, '') : '';
  const IN_FRAME = window.top !== window;
  const TYPE = 'ai-layout';
  const TEAM_PREFIX = 'team-layout:';
  const API = '/api/brief-design';
  const FLAG_KEY = 'frameup.layouts.v1';
  const STORE_KEY = 'frameup.teamLayouts.v1';
  // supabase/migrations/20261130150000_frameup_team_layouts.sql ran (owner
  // approved, 2026-11-30): team layouts live in frameup_team_layouts, read and
  // written with the person's own session (RLS); this browser's copy is the
  // fallback when the table can't be reached.
  const CLOUD_TEAM_LAYOUTS = true;
  const UPLOAD_KEY = 'frameup.teamLayouts.uploaded.v1';
  const RENDER_SCALE = 2; // cached render: 2160 x 2700 (covers retina preview and 2x export)
  const THUMB_W = 360;
  const CRITIC_W = 540;

  function enabled() {
    try {
      const param = new URLSearchParams(location.search).get('layouts');
      if (param === 'on' || param === 'off') {
        try { localStorage.setItem(FLAG_KEY, param); } catch (error) { /* not remembered */ }
        return param === 'on';
      }
      const saved = localStorage.getItem(FLAG_KEY);
      if (saved === 'on' || saved === 'off') return saved === 'on';
    } catch (error) { /* storage blocked */ }
    return true;
  }

  // ─── Libraries (on first use) ─────────────────────────────────────────────
  let libsPromise = null;
  function loadScript(name, key) {
    return new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = `${BASE}${name}?v=${key}`;
      tag.async = false;
      tag.onload = () => resolve();
      tag.onerror = () => reject(new Error(`${name} did not load`));
      document.head.appendChild(tag);
    });
  }
  function libs() {
    if (window.FrameUpCompose && window.FrameUpLayoutCore) return Promise.resolve();
    if (!libsPromise) {
      libsPromise = (async () => {
        if (!window.FrameUpCompose) await loadScript('frameup-compose.js', `${VERSION}-c`);
        if (!window.FrameUpLayoutCore) await loadScript('frameup-layout-ai-core.js', VERSION);
      })();
      libsPromise.catch(() => { libsPromise = null; });
    }
    return libsPromise;
  }
  const Core = () => window.FrameUpLayoutCore;
  const Compose = () => window.FrameUpCompose;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const call = (name, ...args) => { try { if (typeof window[name] === 'function') return window[name](...args); } catch (error) { /* optional editor helper */ } return undefined; };
  const toast = (text, tone = 'neutral') => call('showToast', text, tone);

  // ─── The render cache ─────────────────────────────────────────────────────
  // Compose draws asynchronously (fonts, photos); the editor draws
  // synchronously. Each scene is rendered once at 2x into a canvas the editor
  // copies from (preview, export, Export all).
  const cache = new Map(); // key -> { canvas, report }
  const inflight = new Map();
  function hash(text) {
    let h = 5381;
    for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  const keyOf = (scene, scale = RENDER_SCALE) => `${hash(JSON.stringify(scene))}@${scale}`;
  async function renderScene(scene, scale = RENDER_SCALE) {
    const key = keyOf(scene, scale);
    if (cache.has(key)) return cache.get(key);
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
      await libs();
      const canvas = document.createElement('canvas');
      const report = await Compose().render(JSON.parse(JSON.stringify(scene)), canvas, { scale, logo: false });
      const entry = { canvas, report };
      cache.set(key, entry);
      if (cache.size > 24) cache.delete(cache.keys().next().value);
      return entry;
    })();
    inflight.set(key, job);
    try { return await job; } finally { inflight.delete(key); }
  }
  // A JPEG of a scene with the ES mark (the critic and the option cards see what ships).
  async function snapshot(scene, width) {
    await libs();
    const canvas = document.createElement('canvas');
    const report = await Compose().render(JSON.parse(JSON.stringify(scene)), canvas, { scale: width / (scene.size?.w || 1080) });
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.82), report };
  }

  // ─── The post type ────────────────────────────────────────────────────────
  const sceneOf = target => target?.aiLayout?.scene || null;
  function bgColor(scene) {
    const bg = scene?.layers?.find(l => l.type === 'background');
    return bg?.fill?.colors?.[0] || '#033162';
  }
  function drawAiLayoutPost(ctx, W, H, scale) {
    const scene = sceneOf(state);
    ctx.clearRect(0, 0, W, H);
    if (!scene) {
      ctx.fillStyle = '#033162';
      ctx.fillRect(0, 0, W, H);
      call('drawLogo', ctx, W, H, scale);
      call('drawSwipeButton', ctx, W, H, scale);
      return;
    }
    const hit = cache.get(keyOf(scene));
    if (hit) ctx.drawImage(hit.canvas, 0, 0, W, H);
    else {
      ctx.fillStyle = bgColor(scene);
      ctx.fillRect(0, 0, W, H);
      renderScene(scene).then(() => { if (sceneOf(state) === scene) call('render'); }).catch(() => {});
    }
    call('drawLogo', ctx, W, H, scale);
    call('drawSwipeButton', ctx, W, H, scale);
  }
  function payload() {
    const scene = sceneOf(state);
    return scene ? { type: TYPE, layout: scene.layout, layers: scene.layers.length } : null;
  }
  // Every slide that holds an AI layout gets its render ready (Export all draws them synchronously).
  function warmAll() {
    try { (window.FrameUpEditorBridge?.instagramSlideStates || []).forEach(slide => { const s = sceneOf(slide); if (s) renderScene(s).catch(() => {}); }); } catch (error) { /* bridge missing */ }
    const own = sceneOf(state);
    if (own) renderScene(own).catch(() => {});
  }
  function register() {
    if (typeof INSTAGRAM_POST_TYPES === 'undefined' || INSTAGRAM_POST_TYPES[TYPE]) return Boolean(typeof INSTAGRAM_POST_TYPES !== 'undefined');
    INSTAGRAM_POST_TYPES[TYPE] = { label: 'AI Layout', placeholder: '', supportsSwipe: true, maxLines: 0, render: drawAiLayoutPost, getPayload: payload };
    return true;
  }

  // ─── The picker: the current AI layout by name, and "Team templates" ─────
  // Owner (2026-11-30): no blank "AI Layout" to pick. An AI layout exists only
  // when it comes from a brief, Edit with AI or a saved team template; while
  // one is on the slide the picker shows its name (not pickable again).
  const thumbs = new Map(); // team template id -> data URL
  function syncPicker() {
    const select = document.getElementById('instagram-post-type-select');
    if (!select) return;
    const scene = sceneOf(state);
    const onLayout = Boolean(scene) && (state.postType || 'cover') === TYPE;
    let opt = select.querySelector(`option[value="${TYPE}"]`);
    if (onLayout) {
      if (!opt) { opt = document.createElement('option'); opt.value = TYPE; select.appendChild(opt); }
      opt.textContent = `AI layout · ${scene.layout?.template?.name || scene.layout?.name || 'New layout'}`;
      opt.disabled = true;
      opt.dataset.browse = 'hide';
    } else if (opt) opt.remove();
    let group = select.querySelector('optgroup[data-team-layouts]');
    const list = TeamLayouts.cachedList();
    if (!list.length) group?.remove();
    else {
      if (!group) {
        group = document.createElement('optgroup');
        group.dataset.teamLayouts = '';
        select.appendChild(group);
      }
      group.label = 'Team templates';
      const html = list.map(t => `<option value="${TEAM_PREFIX}${esc(t.id)}"${thumbs.get(t.id) ? ` data-thumb="${esc(thumbs.get(t.id))}"` : ''}>${esc(t.name)}</option>`).join('');
      if (group.innerHTML !== html) group.innerHTML = html;
    }
    const want = state.postType || 'cover';
    if (select.value !== want && (want !== TYPE || onLayout)) select.value = want;
    call('syncCustomSelect', select, true);
  }
  // Real thumbnails for the team templates: the saved structure with sample content.
  let thumbJob = null;
  function renderTeamThumbs() {
    if (thumbJob) return thumbJob;
    const list = TeamLayouts.cachedList().filter(t => !thumbs.has(t.id));
    if (!list.length) return Promise.resolve();
    thumbJob = (async () => {
      await libs();
      for (const t of list.slice(0, 24)) {
        try {
          const { scene } = Core().fillTemplate(t, Core().dataFrom({ brief: '' }), { samples: true });
          const shot = await snapshot(scene, 270);
          thumbs.set(t.id, shot.dataUrl);
        } catch (error) { /* a card without a preview shows its name */ }
      }
      syncPicker();
    })().finally(() => { thumbJob = null; });
    return thumbJob;
  }
  // The template picker (frameup-templates.js) and the Steps panel read data-thumb.
  const thumbFor = id => thumbs.get(String(id).replace(TEAM_PREFIX, '')) || '';
  function wirePicker() {
    const select = document.getElementById('instagram-post-type-select');
    if (!select || select.dataset.layoutAiWired) return;
    select.dataset.layoutAiWired = '1';
    // A team layout is not a post type: open it as an AI layout instead.
    select.addEventListener('change', event => {
      const value = String(select.value || '');
      if (!value.startsWith(TEAM_PREFIX)) return;
      event.stopImmediatePropagation();
      openTeamLayout(value.slice(TEAM_PREFIX.length)).catch(error => toast(error.message || 'That layout could not be opened.', 'error'));
    }, true);
  }

  // ─── The panel section ────────────────────────────────────────────────────
  let section = null;
  let lastPanelKey = '';
  function ensureSection() {
    if (section && document.body.contains(section)) return section;
    const anchor = document.getElementById('asap-template1-fields');
    if (!anchor) return null;
    section = document.createElement('div');
    section.className = 'listicle-fields fu-layout-fields';
    section.id = 'ai-layout-fields';
    section.setAttribute('aria-label', 'AI layout');
    anchor.insertAdjacentElement('afterend', section);
    section.addEventListener('input', onPanelInput);
    section.addEventListener('change', onPanelChange);
    section.addEventListener('click', onPanelClick);
    return section;
  }
  const TONE_LABELS = { dark: 'Dark', light: 'Light', paper: 'Paper', vivid: 'Team colour', esblue: 'ES blue', editorial: 'Editorial' };
  function paintPanel(force = false) {
    const el = ensureSection();
    if (!el) return;
    const scene = sceneOf(state);
    const C = Core();
    if (!scene || !C) { el.innerHTML = scene ? '<p class="listicle-note">Loading the layout…</p>' : '<p class="listicle-note">No AI layout on this slide yet. Use Design from a brief, or pick one of the Team layouts.</p>'; lastPanelKey = ''; return; }
    const items = C.editable(scene);
    const key = `${scene.layout?.name}|${scene.tone}|${items.map(i => `${i.id}:${i.kind}`).join(',')}`;
    if (!force && key === lastPanelKey && el.contains(document.activeElement)) { syncValues(items); return; }
    lastPanelKey = key;
    const photos = state.aiLayout?.photos || [];
    const rows = items.map(item => {
      const label = C.labelFor(item);
      const id = `fu-layout-${item.id}`;
      if (item.kind === 'photo') {
        return `<div class="listicle-field-label fu-layout-photo"><span>${esc(label)}</span><span class="fu-layout-photo__actions">
          <button type="button" class="es-btn es-btn--sm es-btn--tertiary" data-layout-photo-next="${esc(item.id)}"${photos.length > 1 ? '' : ' disabled'}>Next ES photo</button>
          <label class="es-btn es-btn--sm es-btn--tertiary fu-layout-upload">Upload<input type="file" accept="image/*" data-layout-photo-file="${esc(item.id)}" hidden></label></span></div>`;
      }
      const field = item.multiline || String(item.text || '').length > 40
        ? `<textarea id="${id}" class="pill-entry" rows="${Math.min(4, Math.max(2, Math.ceil(String(item.text || '').length / 38)))}" data-layout-text="${esc(item.id)}" spellcheck="true">${esc(item.text)}</textarea>`
        : `<input id="${id}" class="pill-entry" type="text" value="${esc(item.text)}" data-layout-text="${esc(item.id)}" spellcheck="${item.kind === 'number' ? 'false' : 'true'}"${item.kind === 'number' ? ' inputmode="decimal"' : ''}>`;
      return `<label class="listicle-field-label" for="${id}">${esc(label)}${item.kind === 'number' && item.label ? ` <span class="fu-layout-sub">(${esc(item.label)})</span>` : ''}${field}</label>`;
    }).join('');
    const tone = scene.tone || 'dark';
    el.innerHTML = `
      <p class="listicle-note fu-layout-head"><strong>${esc(scene.layout?.name || 'AI layout')}</strong>${scene.layout?.template ? ' · team layout' : ''}. Edit the words; the design follows.</p>
      ${rows}
      <label class="listicle-field-label" for="fu-layout-tone">Colours
        <select id="fu-layout-tone" data-layout-tone aria-label="Layout colours">${C.TONES.map(t => `<option value="${t}"${t === tone ? ' selected' : ''}>${TONE_LABELS[t] || t}</option>`).join('')}</select>
      </label>
      <div class="fu-layout-save">
        <button type="button" class="es-btn es-btn--sm" data-layout-save>Save as template</button>
        <p class="listicle-note" data-layout-save-note>Saves this layout for the whole team (not your words or photos). It shows in the template picker under Team templates.</p>
      </div>`;
  }
  function syncValues(items) {
    items.forEach(item => {
      const field = section?.querySelector(`[data-layout-text="${CSS.escape(item.id)}"]`);
      if (field && field !== document.activeElement && field.value !== item.text) field.value = item.text;
    });
  }
  let inputTimer = null;
  function onPanelInput(event) {
    const id = event.target?.dataset?.layoutText;
    if (!id) return;
    clearTimeout(inputTimer);
    const value = event.target.value;
    inputTimer = setTimeout(() => {
      edit({ op: 'text', id, text: value });
    }, 120);
  }
  function onPanelChange(event) {
    const t = event.target;
    if (t?.dataset?.layoutTone !== undefined && t.matches('[data-layout-tone]')) { edit({ op: 'tone', tone: t.value }); return; }
    const fileFor = t?.dataset?.layoutPhotoFile;
    if (fileFor && t.files?.[0]) {
      const reader = new FileReader();
      reader.onload = () => edit({ op: 'photo', id: fileFor, url: String(reader.result || '') });
      reader.readAsDataURL(t.files[0]);
      t.value = '';
    }
  }
  function onPanelClick(event) {
    const next = event.target.closest?.('[data-layout-photo-next]');
    if (next) {
      const photos = state.aiLayout?.photos || [];
      const layer = sceneOf(state)?.layers.find(l => l.id === next.dataset.layoutPhotoNext);
      if (!layer || photos.length < 2) return;
      const at = photos.findIndex(p => p.url === layer.src);
      const photo = photos[(at + 1) % photos.length];
      edit({ op: 'photo', id: layer.id, url: photo.url, focus: photo.focus || null });
      return;
    }
    if (event.target.closest?.('[data-layout-save]')) promptSave();
  }
  // One edit: the scene changes, the canvas re-renders (history and autosave follow render()).
  function edit(patch) {
    const scene = sceneOf(state);
    const C = Core();
    if (!scene || !C) return { applied: [], skipped: [{ patch, why: 'no AI layout on this slide' }] };
    const result = C.applyEditPatch(scene, patch, { data: state.aiLayout?.data || {} });
    if (result.applied.length) {
      state.aiLayout = { ...state.aiLayout, scene: result.scene };
      renderScene(result.scene).then(() => call('render')).catch(() => call('render'));
      if (patch.op === 'tone' || patch.op === 'remove' || patch.op === 'add' || patch.ops) paintPanel(true);
    }
    return result;
  }
  function syncControls(active) {
    const el = active ? ensureSection() : section;
    if (el) el.classList.toggle('is-visible', Boolean(active));
    document.body.classList.toggle('is-ai-layout', Boolean(active));
    if (active) {
      if (!Core()) libs().then(() => paintPanel(true)).catch(() => {});
      paintPanel();
    }
    syncPicker();
  }

  // ─── Opening a layout on the canvas ──────────────────────────────────────
  // put({ scene, data, photos }) on the active Social slide as an AI layout.
  async function put({ scene, data = null, photos = [] }) {
    await libs();
    if (typeof activateWorkspace === 'function' && activeWorkspace !== 'instagram') activateWorkspace('instagram');
    if (!register()) throw new Error('The editor is still loading. Try again in a moment.');
    syncPicker();
    await renderScene(scene);
    if ((state.postType || 'cover') !== TYPE) {
      const select = document.getElementById('instagram-post-type-select');
      if (select) select.value = TYPE;
      call('switchInstagramPostType', TYPE);
    }
    state.aiLayout = { scene, data: data ? slimData(data) : null, photos: (photos || []).slice(0, 6).map(p => ({ url: p.url, title: p.title || '', focus: p.focus || null })), styleKey: styleKey() };
    call('saveTextContext');
    syncPicker();
    paintPanel(true);
    call('render');
    call('flushPendingRender');
  }
  // The data the edit checks need, without the long brief.
  const slimData = d => ({ ...d, brief: String(d.brief || '').slice(0, 2000), photos: (d.photos || []).slice(0, 4) });

  // ─── Team layouts (storage) ──────────────────────────────────────────────
  const TeamLayouts = (() => {
    let mem = null;
    let cloudNote = '';
    const read = () => {
      if (mem) return mem;
      try { mem = JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch (error) { mem = []; }
      if (!Array.isArray(mem)) mem = [];
      return mem;
    };
    const write = list => { mem = list; try { localStorage.setItem(STORE_KEY, JSON.stringify(list.slice(0, 60))); return true; } catch (error) { return false; } };
    async function client() {
      const auth = window.ESAuth;
      try {
        if (!CLOUD_TEAM_LAYOUTS || !auth?.ensureSupabaseReady || !(await auth.ensureSupabaseReady())) return null;
        return auth.getSupabaseClient?.() || null;
      } catch (error) { return null; }
    }
    async function refresh() {
      const c = await client();
      if (!c) return read();
      try {
        const { data, error } = await c.from('frameup_team_layouts').select('id,name,structure,template,created_by_email,created_at').order('created_at', { ascending: false }).limit(60);
        if (error) throw error;
        const cloud = (data || []).map(row => ({ ...row.template, id: row.id, name: row.name, by: row.created_by_email, cloud: true }));
        mem = [...cloud, ...read().filter(t => !t.cloud)];
        cloudNote = '';
      } catch (error) { cloudNote = 'Team layouts couldn\'t be reached, so this shows the ones saved in this browser.'; }
      return read();
    }
    async function save(template) {
      const c = await client();
      if (c) {
        try {
          const { data, error } = await c.from('frameup_team_layouts').insert({ name: template.name, structure: template.structure, template }).select('id').single();
          if (error) throw error;
          write([{ ...template, id: data.id, cloud: true }, ...read()]);
          return { where: 'team' };
        } catch (error) { /* falls back to this browser */ }
      }
      const id = `local-${Date.now().toString(36)}`;
      if (!write([{ ...template, id }, ...read()])) throw new Error('This browser could not save the layout (storage is full or blocked).');
      return { where: 'browser' };
    }
    async function remove(id) {
      const item = read().find(t => t.id === id);
      if (item?.cloud) {
        const c = await client();
        if (!c) throw new Error('Team layouts can\'t be reached right now. Try again in a moment.');
        const { error } = await c.from('frameup_team_layouts').delete().eq('id', id);
        if (error) throw new Error('Only the person who saved a team layout (or an admin) can delete it.');
      }
      write(read().filter(t => t.id !== id));
    }
    // Layouts saved in this browser before team storage: offered ONCE for
    // upload to the team (ask(count) -> true to upload). Uploaded ones become
    // team rows; the rest stay in this browser.
    async function offerUpload(ask) {
      let done = false;
      try { done = localStorage.getItem(UPLOAD_KEY) === '1'; } catch (error) { done = false; }
      const local = read().filter(t => !t.cloud);
      if (done || !local.length) return { offered: false, uploaded: 0 };
      const c = await client();
      if (!c) return { offered: false, uploaded: 0 };
      try { localStorage.setItem(UPLOAD_KEY, '1'); } catch (error) { /* asked once per session at worst */ }
      if (!(await ask(local.length))) return { offered: true, uploaded: 0 };
      let uploaded = 0;
      for (const t of local) {
        try {
          const { id, cloud, by, ...template } = t;
          const { data, error } = await c.from('frameup_team_layouts').insert({ name: t.name, structure: /^[a-z][a-z-]{1,39}$/.test(t.structure || '') ? t.structure : 'custom', template }).select('id').single();
          if (error) throw error;
          write(read().map(x => (x.id === t.id ? { ...x, id: data.id, cloud: true } : x)));
          uploaded += 1;
        } catch (error) { /* that one stays in this browser */ }
      }
      return { offered: true, uploaded };
    }
    return {
      cachedList: () => read(), refresh, save, remove, offerUpload, get: id => read().find(t => t.id === id) || null,
      note: () => cloudNote || (CLOUD_TEAM_LAYOUTS ? '' : 'Saved in this browser for now; team sharing comes with the team storage update.'),
    };
  })();
  // "Save as template" from anywhere (the panel section, the brief panel's ready
  // state): asks for a name, then saves for the team.
  function promptSave() {
    const scene = sceneOf(state);
    if (!scene) { toast('Open an AI-made design first.', 'info'); return; }
    if (typeof window.showEsDialog !== 'function') { saveCurrent(scene.layout?.name || 'Team template'); return; }
    window.showEsDialog({
      title: 'Save as a team template',
      body: 'Everyone at ES can start from it in the template picker. Your words and photos are not saved, only the layout.',
      field: { label: 'Template name', value: scene.layout?.template?.name || scene.layout?.name || '', placeholder: 'For example: Draft night split', maxLength: 60 },
      actions: [
        { label: 'Cancel', variant: 'quiet' },
        { label: 'Save for the team', variant: 'primary', onClick: value => saveCurrent(String(value || '').trim() || scene.layout?.name || 'Team template') },
      ],
    });
  }
  async function saveCurrent(givenName) {
    const scene = sceneOf(state);
    await libs();
    const C = Core();
    if (!scene || !C) return;
    const name = (typeof givenName === 'string' && givenName) || section?.querySelector('[data-layout-name]')?.value || scene.layout?.name || 'Team template';
    let by = '';
    try { by = window.ESAuth?.getCachedUser?.()?.email || ''; } catch (error) { by = ''; }
    const template = C.slotify(scene, { name, by });
    try {
      const where = await TeamLayouts.save(template);
      syncPicker();
      renderTeamThumbs();
      toast(where.where === 'team' ? `Saved for the team: "${template.name}" is in Team templates.` : `Saved "${template.name}" in this browser (team storage wasn't reachable).`, 'success');
    } catch (error) { toast(error.message || 'The layout could not be saved.', 'error'); }
  }
  async function openTeamLayout(id) {
    await libs();
    const template = TeamLayouts.get(id);
    if (!template) throw new Error('That team layout is no longer saved here.');
    const C = Core();
    const lines = (state.lines || []).map(l => String(l || '').trim()).filter(Boolean);
    const base = C.dataFrom({ brief: lines.join('\n'), ask: { headline: lines.join(' ') } });
    const data = C.withSamples(template, base);
    const { scene } = C.fillTemplate(template, data);
    await put({ scene, data, photos: data.photos || [] });
    toast(`Opened "${template.name}" with sample words and photos. Edit them in the Text and Photo steps.`, 'neutral');
  }

  // ─── Server calls ─────────────────────────────────────────────────────────
  // Every call holds a 'run' token, so the "FrameUp was updated" banner's
  // Reload waits for it (frameup-update-check.js markBusy; released on errors
  // and aborts too). A no-op when the checker did not load.
  async function post(body, signal) {
    const releaseBusy = window.FrameUpUpdate?.markBusy?.('run');
    try { return await postInner(body, signal); } finally { releaseBusy?.(); }
  }
  async function postInner(body, signal) {
    const doFetch = window.ESAuth?.fetchWithAuth || fetch;
    const response = await doFetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'New layouts are unavailable right now.'), { status: response.status });
    return data;
  }

  // ─── The QA pass with the renderer's own text metrics ────────────────────
  // frameup-layout-ai-core polish() measures with estimates on the server;
  // here it measures the real lines (frameup-compose fitText) before a
  // layout is drawn, scored or shown. -> measure(layer) for polish().
  function realMeasure() {
    const P = Compose()?._pill;
    if (!P?.fitText || typeof document === 'undefined') return null;
    const g = document.createElement('canvas').getContext('2d');
    return layer => {
      try {
        const fit = P.fitText(g, { ...layer, text: String(layer.text || '') });
        const n = fit.lines.length;
        const height = fit.vm.height(n, fit.lines);
        const firstMid = fit.vm.box ? (fit.vm.box.h || height / n) / 2 : fit.vm.firstOf(fit.lines) - fit.vm.cap / 2;
        return { size: fit.size, lines: n, height, firstMid, overflow: Boolean(fit.overflow) };
      } catch (error) { return null; }
    };
  }
  // -> { scene, problems }: the polished scene when it still passes every rule,
  // else the scene as it was (with what polish could not fix).
  function tidy(C, scene, data, measure) {
    if (!C.polish) return { scene, problems: [] };
    const opts = measure ? { measure } : {};
    const p = C.polish(scene, data || {}, opts);
    const v = C.validate(JSON.parse(JSON.stringify(p.scene)), data || {});
    if (v.ok) return { scene: v.scene, problems: p.problems, fixes: p.fixes };
    return { scene, problems: C.polish(scene, data || {}, { ...opts, checkOnly: true }).problems, fixes: [] };
  }

  // ─── The visual critic loop (one improvement round) ──────────────────────
  // layouts: [{ id, scene, name }] -> the same, improved, with score (0-10),
  // verdict and thumb. critique(body) defaults to the server; tests pass a stub.
  async function improve(layouts, { brief, data, signal, onStep = () => {}, critique = null } = {}) {
    await libs();
    const C = Core();
    onStep('draw');
    const drawn = [];
    // (One small render first: the fonts are loaded before anything is measured.)
    if (layouts[0]?.scene) await snapshot(layouts[0].scene, 54).catch(() => null);
    const measure = realMeasure();
    // A layout the QA pass cannot fix is dropped; when every one is, the one
    // whose only fault is empty space stays (never a silent empty result).
    const qaDropped = [];
    const ready = [];
    for (const raw of layouts) {
      const t = tidy(C, raw.scene, data, measure);
      if (t.problems.length) { qaDropped.push({ raw, t }); continue; }
      ready.push({ ...raw, scene: t.scene });
    }
    if (!ready.length && qaDropped.length) {
      const keep = qaDropped.filter(x => x.t.problems.every(p => p.rule === 'balance')).sort((a, b) => a.t.problems.length - b.t.problems.length)[0];
      if (keep) ready.push({ ...keep.raw, scene: keep.t.scene, qaKept: keep.t.problems.map(p => p.msg) });
    }
    for (const l of ready) {
      const shot = await snapshot(l.scene, CRITIC_W);
      const measured = (shot.report.items || []).filter(i => i.overflow).map(i => `${i.role || i.type} text is cut off at ${Math.round(i.size)}px`)
        .concat((shot.report.missing || []).map(() => 'a photo did not load'));
      drawn.push({ ...l, image: shot.dataUrl, report: shot.report, measured, heuristic: shot.report.heuristic });
    }
    onStep('critic');
    let verdicts = [];
    let critic = { source: 'heuristic', costUsd: 0 };
    try {
      const ask = critique || (body => post(body, signal));
      const reply = await ask({ mode: 'layout-critic', workspace: 'instagram', brief, shape: C.shapeOf(data || {}), layouts: drawn.map(d => ({ id: d.id, name: d.name, image: d.image, scene: { layers: d.scene.layers }, measured: d.measured })) });
      verdicts = reply?.verdicts || [];
      critic = { source: reply?.source || 'heuristic', costUsd: reply?.costUsd || 0, ms: reply?.ms || 0 };
    } catch (error) { if (error?.name === 'AbortError') throw error; }
    onStep('improve');
    const out = [];
    for (const d of drawn) {
      const v = verdicts.find(x => x.id === d.id) || null;
      let scene = d.scene;
      let applied = [];
      // Measured cut-offs first (code), then the critic's ops; each re-validated.
      const autoOps = (d.report.items || []).filter(i => i.overflow && Number.isInteger(i.layer)).map(i => scene.layers[i.layer]).filter(Boolean)
        .map(l => ({ op: 'size', id: l.id, minSize: C.MIN_TYPE, maxLines: Math.min(10, (l.maxLines || 2) + 1) }));
      const ops = [...autoOps, ...(v?.ops || [])];
      if (ops.length) {
        const r = C.applyOps(scene, ops, { data, gate: true });
        // The round's moves are re-checked by the QA pass; a round that leaves a fault is undone.
        const t2 = tidy(C, r.scene, data, measure);
        if (!t2.problems.length) { scene = t2.scene; applied = r.applied; }
      }
      // Not ES-looking (the critic's "eslook" under its bar): FrameUp's own ES
      // version of the same structure stands in, else the layout is dropped.
      let replaced = false;
      if (v?.esFail) {
        const spec = C.fallbackSpec(d.structure || scene.layout?.structure, data || {});
        const built = spec ? C.compile(spec, data || {}, { palette: scene.layout?.base || {} }) : null;
        const ok = built && !built.issues.length && C.validate(JSON.parse(JSON.stringify(built.scene)), data || {}).ok;
        if (!ok) continue;
        const t3 = tidy(C, built.scene, data, measure);
        if (t3.problems.length) continue;
        scene = t3.scene;
        applied = [];
        replaced = true;
      }
      const thumb = await snapshot(scene, THUMB_W);
      const heuristic = thumb.report.heuristic?.score || d.heuristic?.score || 3;
      const score = v ? Number(v.score) : Number((heuristic * 2).toFixed(1));
      out.push({ ...d, scene, score: replaced ? Math.max(6, Number((heuristic * 2).toFixed(1))) : score, verdict: v, applied, replaced, source: replaced ? 'code-eslook' : d.source, thumb: thumb.dataUrl, heuristic, image: undefined, report: undefined });
    }
    return { layouts: out, critic, qaDropped: qaDropped.length, ...(qaDropped.length ? { qaWhy: qaDropped.map(x => `${x.raw.structure || x.raw.name}: ${x.t.problems[0]?.msg || ''}`.slice(0, 160)) } : {}) };
  }

  // ─── Design from a brief: new layouts beside the template matches ────────
  const STEP_TEXT = {
    wait: 'New layouts: reading your brief first…',
    design: 'New layouts: designing two for your data…',
    draw: 'New layouts: drawing and checking them…',
    critic: 'New layouts: art-director pass…',
    improve: 'New layouts: one improvement round…',
  };
  let briefContext = { data: null, photos: [] };
  function rowsFrom(reply) {
    const web = reply?.intent?.web;
    const list = (reply?.options || []).find(o => o.listicle?.rows?.length || (o.template || '').startsWith('listicle'));
    const lrows = list?.listicle?.rows || list?.fields?.rows || [];
    const photoOf = name => (lrows.find(r => String(r.entity || r.name || '').toLowerCase() === String(name || '').toLowerCase()) || {}).photo || '';
    if (web?.items?.length >= 3) return web.items.map((it, i) => ({ rank: String(it.rank || i + 1), name: it.name, team: it.team || '', value: it.value || it.metric1 || '', note: it.metric2 || '', photo: /^(?:https:|\/api\/|data:image\/)/.test(photoOf(it.name)) ? photoOf(it.name) : '' }));
    return null;
  }
  // start({ ws, brief, signal }) when the brief is sent; .reply(data) with the
  // brief server's reply; .attach(hooks) once the options are on screen.
  function startBrief({ ws, brief, signal } = {}) {
    if (IN_FRAME || !enabled() || ws !== 'instagram') return null;
    let ask = null;
    try { ask = window.FrameUpBriefCore?.readAsk?.(brief) || null; } catch (error) { ask = null; }
    // The brief server's reply comes first: its AI plan (copy vs instructions,
    // Left / Right sides) and checked facts feed the layouts, and when it
    // already designed new layouts (a slide no template holds) none are added.
    const waitForFacts = true;
    let giveReply;
    const replied = new Promise(resolve => { giveReply = resolve; });
    let hooks = null;
    let step = waitForFacts ? 'wait' : 'design';
    let result = null;
    let failed = '';
    const setStep = s => { step = s; paintStatus(); };
    function paintStatus() {
      const host = hooks?.host?.();
      if (!host) return;
      let el = host.querySelector('.fu-layout-status');
      if (!el) {
        el = document.createElement('p');
        el.className = 'fu-layout-status';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        host.appendChild(el);
      }
      const text = failed || (result ? (!result.layouts?.length && result.qaDropped ? 'New layouts did not pass the layout checks this time; the template matches are ready. Try another for a fresh pair.' : '') : STEP_TEXT[step] || '');
      el.textContent = text;
      el.hidden = !text;
      el.dataset.state = failed ? 'error' : result ? 'done' : 'busy';
    }
    const run = (async () => {
      await libs();
      const body = { mode: 'layout', workspace: 'instagram', brief };
      if (waitForFacts) {
        const reply = await replied;
        if (!reply) return null;
        if ((reply.options || []).some(o => o.serverLayout)) return { layouts: [], skipped: true };
        const plan = reply.intent?.plan;
        if (plan?.used && Array.isArray(plan.copy) && plan.copy.length) body.plan = { structure: plan.structure, copy: plan.copy, photos: plan.photos || [], sides: plan.sides || [] };
        const web = reply.intent?.web;
        if (web?.items?.length || web?.facts?.length) body.research = { items: web.items || [], sources: web.sources || [], facts: web.facts || [], quote: web.quote || null };
        const rows = rowsFrom(reply);
        if (rows) body.rows = rows;
        // Each photo says who is in it (person): the server puts it on that
        // person's side instead of guessing from the caption.
        if (reply.photos?.length) body.photos = reply.photos.map(p => ({ url: p.url, title: p.title, verified: p.verified !== false, focus: p.focus || null, person: reply.subject || '' }));
        // A two-sided brief: the right-hand person's verified photo is the second slot (subject.1).
        const side = reply.sidePhotos?.[0]?.photos?.[0];
        // No left photo: the left slot stays empty ({ missing }), never the right photo moved left.
        if (side) body.photos = [body.photos?.[0] || { missing: true }, { url: side.url, title: side.title || reply.sidePhotos[0].who || '', verified: side.verified !== false, focus: side.focus || null, person: reply.sidePhotos[0].who || '', side: 1 }];
        if (reply.subject) body.subject = reply.subject;
      }
      // The brief run was stopped (the page's timeout fell back to the local
      // fill): no "designing two" status left behind for a run that never starts.
      if (signal?.aborted) return { layouts: [], aborted: true };
      setStep('design');
      // The whole design -> critic -> improve run holds one 'run' token (taken
      // only once the brief's reply is in, so a brief that fails never leaks it).
      const releaseBusy = window.FrameUpUpdate?.markBusy?.('run');
      try {
        const started = performance.now();
        const designed = await post(body, signal);
        if (!designed.layouts?.length) return { layouts: [], notes: designed.notes || [], designed };
        const C = Core();
        const data = designed.dataModel || C.dataFrom({ brief, ask, rows: body.rows || null, research: body.research || null, subject: designed.data?.subject || '', photos: designed.photos || [] });
        const improved = await improve(designed.layouts.map(l => ({ id: l.id, scene: l.scene, name: l.name, why: l.why, structure: l.structure, source: l.source })), { brief, data, signal, onStep: setStep });
        return { ...improved, data, photos: designed.photos || [], designed, ms: Math.round(performance.now() - started) };
      } finally { releaseBusy?.(); }
    })();
    run.then(r => { result = r || { layouts: [] }; if (hooks) deliver(); else paintStatus(); })
      .catch(error => { if (error?.name === 'AbortError') { result = { layouts: [], aborted: true }; paintStatus(); return; } failed = 'New layouts are unavailable right now; the template matches are ready.'; paintStatus(); });
    function deliver() {
      paintStatus();
      const session = hooks.getSession?.();
      if (!session || !result?.layouts?.length) return;
      const C = Core();
      const currentOption = session.options[session.current];
      // The brief server's own layouts (a slide no template holds) stay.
      const templateOptions = session.options.filter(o => !o.isNewLayout || o.serverLayout);
      const thumbsByOption = new Map(session.options.map((o, i) => [o, session.thumbs[i]]));
      const layoutOptions = result.layouts.map(l => ({
        id: l.id, template: TYPE, label: `New layout · ${l.name}`, why: l.verdict?.issues?.length && l.score < 7 ? `${l.why || 'Designed for this data.'}` : (l.why || 'Designed for this brief\'s data.'),
        isNewLayout: true, confidence: 'high', score: l.score, structure: l.structure, scene: l.scene, layoutSource: l.source, critic: result.critic?.source || 'heuristic',
      }));
      layoutOptions.forEach((o, i) => thumbsByOption.set(o, result.layouts[i].thumb));
      // Team layouts that hold this data, filled with it (checked like any layout).
      const team = [];
      TeamLayouts.cachedList().slice(0, 12).forEach(t => {
        try {
          const { scene, issues } = C.fillTemplate(t, result.data);
          const v = C.validate(JSON.parse(JSON.stringify(scene)), result.data);
          if (!issues.length && v.ok) team.push({ id: `team-${t.id}`, template: TYPE, label: `Team layout · ${t.name}`, why: 'Your team\'s saved layout, filled with this brief.', isNewLayout: true, isTeamLayout: true, confidence: 'high', score: 0, scene: v.scene });
        } catch (error) { /* a template that doesn't hold this data */ }
      });
      const order = C.rankOptions(layoutOptions, templateOptions, result.data);
      const next = order.map(x => x.item);
      team.slice(0, 2).forEach(o => next.push(o));
      session.options.length = 0;
      session.options.push(...next);
      session.thumbs = session.options.map(o => thumbsByOption.get(o) || '');
      session.current = Math.max(0, session.options.indexOf(currentOption));
      briefContext = { data: result.data, photos: result.photos || [] };
      session.layoutCostUsd = (result.designed?.costUsd || 0) + (result.critic?.costUsd || 0);
      hooks.refresh?.();
      // Thumbnails for team layouts.
      team.forEach(o => snapshot(o.scene, THUMB_W).then(s => { const i = session.options.indexOf(o); if (i >= 0) { session.thumbs[i] = s.dataUrl; hooks.refresh?.(); } }).catch(() => {}));
      const lead = session.options[0];
      hooks.announce?.(lead?.isNewLayout ? `A new layout fits this brief best: ${lead.label}. It is first in the options.` : `${layoutOptions.length} new layouts were added to the options.`);
    }
    return {
      reply(data) { giveReply(data || null); },
      attach(h) { hooks = h; paintStatus(); if (result) deliver(); },
      done: run,
    };
  }
  // The brief's applier: an 'ai-layout' option opens through put(); others go on as before.
  function hookBriefApply() {
    const A = window.FrameUpBriefApply;
    if (!A || A.APPLIERS.instagram?.layoutAi) return Boolean(A);
    const original = A.APPLIERS.instagram;
    const wrapped = async (option, ctx) => {
      if (option?.template !== TYPE) return original(option, ctx);
      // A layout the brief server designed carries its own data and photos.
      await put({ scene: option.scene, data: option.layoutData || briefContext.data, photos: option.layoutPhotos || briefContext.photos });
    };
    wrapped.layoutAi = true;
    A.APPLIERS.instagram = wrapped;
    return true;
  }

  // The one-time question about layouts saved in this browser.
  function askUpload(count) {
    return new Promise(resolve => {
      if (typeof window.showEsDialog !== 'function') { resolve(false); return; }
      window.showEsDialog({
        title: 'Share your saved layouts with the team?',
        body: `You have ${count === 1 ? '1 layout' : `${count} layouts`} saved in this browser. Team layouts are now shared with everyone at ES. Upload ${count === 1 ? 'it' : 'them'} so the team can use ${count === 1 ? 'it' : 'them'} too?`,
        actions: [
          { label: 'Keep in this browser', variant: 'quiet', onClick: () => resolve(false) },
          { label: 'Share with the team', variant: 'primary', onClick: () => resolve(true) },
        ],
        onClose: () => resolve(false),
      });
    });
  }


  // ─── Edit with AI on an AI layout (frameup-brief-edit.js) ────────────────
  // editPatchFor(instruction, design, ctx) -> { ops: [{ op: 'scene', scene, data, photo? }], reply, engine }
  //                                        | { ops: [{ op: 'undo' }] } | { ops: [], reply, tone }
  // Simple asks here, no AI: darker / lighter / other colours, team colours
  // (named, or the layout's own team), bigger / smaller headline, headline to
  // the top / bottom / middle, the next checked photo. The rest (shorten the
  // headline, a different arrangement, add / remove a block, a described
  // photo) go to /api/brief-design mode 'layout-edit'. The person's words stay
  // word for word unless they asked to change them (re-checked here).
  const TONE_ORDER = ['paper', 'light', 'editorial', 'esblue', 'vivid', 'dark']; // lightest -> darkest
  const cloneJ = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const clean = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  function teamsList() {
    try { return getSports().filter(sp => !/^(?:neutral|tennis|golf)$/i.test(sp)).flatMap(sp => getTeams(sp).map(team => ({ sport: sp, team }))); } catch (error) { return []; }
  }
  // A team's colours from the editor's brand kit: { colors, name, pair, pairs, sport }.
  function teamBase(sport, team, pairIndex = 0) {
    let entry = null;
    try { entry = getBrandEntry(sport, team); } catch (error) { entry = null; }
    if (!entry) return null;
    const pairs = (entry.palette || []).filter(p => p && p.background);
    const pair = pairs[Math.max(0, Math.min(pairs.length - 1, Number(pairIndex) || 0))] || null;
    const colors = [...new Set([pair?.background, pair?.foreground, entry.primary?.background, entry.primary?.foreground, ...pairs.map(p => p.background)].filter(Boolean))].slice(0, 4);
    return { colors, name: team, sport, pair, pairs: pairs.slice(0, 8) };
  }
  function rebase(scene, base, tone) {
    const next = cloneJ(scene);
    next.layout = { ...(next.layout || {}), base };
    return Core().retone(next, tone || (next.tone === 'esblue' ? 'dark' : next.tone) || 'dark');
  }
  const errorCount = (scene, data) => Core().validate(cloneJ(scene), data || {}).errors.length;
  // The scene to send: no uploaded photo bytes (put back by layer id after).
  function slimScene(scene) {
    const kept = {};
    const out = cloneJ(scene);
    out.layers.forEach(l => { if (l.type === 'photo' && /^data:/.test(String(l.src || ''))) { kept[l.id] = l.src; l.src = '/upload'; } });
    delete out.facts;
    out.palette = { ...out.palette, allowed: (out.palette?.allowed || []).slice(0, 200) };
    return { out, kept };
  }
  async function editPatchFor(instruction, design = {}, ctx = {}) {
    await libs();
    const C = Core();
    const E = window.FrameUpBriefEditCore;
    const said = clean(instruction).slice(0, 300);
    const text = said.toLowerCase();
    const onCanvas = (state?.postType || 'cover') === TYPE ? sceneOf(state) : null;
    const scene = onCanvas || design.scene;
    const data = cloneJ((onCanvas ? state.aiLayout?.data : design.layoutData) || briefContext.data || {});
    const no = (reply, tone = 'info') => ({ ops: [], reply, tone });
    if (!scene) return no('There is no AI layout on the canvas to edit.');
    const done = (next, reply, extra = {}) => ({ ops: [{ op: 'scene', scene: next, data: extra.data || data, ...(extra.photo ? { photo: extra.photo } : {}) }], reply, engine: extra.engine || 'rules' });
    const mode = E?.copyMode ? E.copyMode(said) : 'none';
    if (/^(?:undo|undo (?:that|it|the last (?:one|edit|change))|go back|revert(?: that| it)?|put it back)$/.test(text)) return { ops: [{ op: 'undo' }], reply: 'Undid the last AI edit.' };
    const before = errorCount(scene, data);
    const guard = (next, reply) => (errorCount(next, data) <= before ? done(next, reply) : no('That change would break an ES rule on this layout, so nothing changed.', 'warn'));
    if (mode === 'none') {
      // Colours.
      const colourWord = /\b(?:colou?rs?|palette|kit|scheme)\b/.test(text);
      const named = colourWord && E?.findTeam ? E.findTeam(said, teamsList(), scene.layout?.base?.sport || '') : null;
      if (named) {
        const base = teamBase(named.sport, named.team);
        if (base) return guard(rebase(scene, base), `Switched to the ${named.team} colours.`);
      }
      if (/\b(?:darker|lighter|brighter)\b|^(?:dark|light)(?: mode| version)?$/.test(text) && !/\b(?:photo|picture|image)\b/.test(text)) {
        const at = Math.max(0, TONE_ORDER.indexOf(scene.tone || 'dark'));
        const darker = /\bdark/.test(text);
        const tone = darker ? TONE_ORDER.slice(at + 1)[0] : TONE_ORDER.slice(0, at).pop();
        if (!tone) return no(darker ? 'It is already on the darkest ES colours.' : 'It is already on the lightest ES colours.');
        return guard(C.retone(scene, tone), darker ? 'Made it darker.' : 'Made it lighter.');
      }
      if (colourWord && /\b(?:team|their|his|her|own)\b/.test(text)) {
        const base = scene.layout?.base;
        const hit = base?.name && base.name !== 'ES' && E?.findTeam ? E.findTeam(base.name, teamsList(), base.sport || '') : null;
        const kit = hit ? teamBase(hit.sport, hit.team) : null;
        if (kit) return guard(rebase(scene, kit, scene.tone === 'esblue' || scene.tone === 'paper' || scene.tone === 'light' ? 'vivid' : scene.tone), `On the ${hit.team} colours.`);
        return no('This layout is on the ES colours. Name a team to switch, for example "Clippers colours".');
      }
      if (colourWord && /\b(?:other|another|different|new|next|swap|change|try)\b/.test(text)) {
        const list = C.TONES;
        return guard(C.retone(scene, list[(list.indexOf(scene.tone) + 1) % list.length]), 'Switched to another ES colour mood.');
      }
      // Headline size.
      const head = scene.layers.find(l => l.role === 'headline' && (l.type === 'text' || l.type === 'pill'));
      const bigger = /\b(?:bigger|larger|huge|enlarge|increase|more prominent)\b[^.]{0,24}\b(?:headline|title|text|pills?|type)\b|\b(?:headline|title)\b[^.]{0,16}\bbigger\b/.test(text);
      const smaller = /\b(?:smaller|shrink|reduce|tone down)\b[^.]{0,24}\b(?:headline|title|text|pills?|type)\b|\b(?:headline|title)\b[^.]{0,16}\bsmaller\b/.test(text);
      if ((bigger || smaller) && head) {
        const k = bigger ? 1.18 : 0.85;
        const r = C.applyEditPatch(scene, { op: 'size', id: head.id, size: Math.round((head.size || 100) * k), minSize: Math.max(C.MIN_TYPE, Math.round((head.minSize || 48) * k)) }, { data });
        const next = r.scene;
        const h = next.layers.find(l => l.id === head.id);
        if (bigger) { h.h = Math.round(h.h * 1.12); }
        return r.applied.length ? guard(next, bigger ? 'Made the headline bigger. Same words.' : 'Made the headline smaller. Same words.') : no('The headline is already as big as this layout allows.');
      }
      // Headline position.
      const at = /\b(?:to|at|on|towards?) the top\b|\bmove (?:it |the text |the headline )?up\b/.test(text) ? 'top'
        : /\b(?:to|at|on|towards?) the bottom\b|\bmove (?:it |the text |the headline )?down\b/.test(text) ? 'bottom'
          : /\b(?:to|in) the (?:middle|centre|center)\b/.test(text) ? 'middle' : '';
      if (at && head && /\b(?:text|headline|title|pills?|it|move)\b/.test(text)) {
        const y = at === 'top' ? C.CONTENT_TOP : at === 'bottom' ? C.H - 120 - head.h : Math.round((C.H - head.h) / 2);
        const next = C.applyEditPatch(scene, { op: 'move', id: head.id, y }, { data }).scene;
        if (errorCount(next, data) <= before) return done(next, `Moved the headline to the ${at}.`);
        return no(`The headline can't move to the ${at} on this layout without covering other words. Try "a different arrangement".`);
      }
      // The next checked photo (no description).
      if (/\b(?:photo|picture|pic|image|shot)\b/.test(text) && /\b(?:different|another|other|new|next|change|swap|replace)\b/.test(text)) {
        const described = text.replace(/\b(?:use|try|give me|get|find|pick|show|put|a|an|the|different|another|other|new|next|change|swap|replace|photo|picture|pic|image|shot|please|of|him|her|them|his|their|with|one|instead|it|to|for|me|i|want|need|can|you|could|make|this|that|in|on|from|es|pool|better)\b/g, ' ').replace(/[^a-z ]/g, ' ').trim();
        const pool = [...(ctx.photos || []), ...(state?.aiLayout?.photos || [])].filter(p => p?.url);
        const main = scene.layers.find(l => l.type === 'photo' && /^subject$/.test(l.photoSlot || 'subject'));
        const used = new Set(scene.layers.filter(l => l.type === 'photo').map(l => l.src));
        const nextPhoto = pool.find(p => !used.has(p.url));
        if (!described && main && nextPhoto) return done(C.applyEditPatch(scene, { op: 'photo', id: main.id, url: nextPhoto.url, focus: nextPhoto.focus || null }, { data }).scene, 'Swapped in the next checked photo.', { photo: nextPhoto });
        if (!described && main && !nextPhoto && !ctx.post) return no('There is no other checked photo for this brief yet. Try "a celebration photo".');
      }
    }
    // The server: copy edits, new arrangements, blocks, described photos.
    if (!ctx.post) return no('AI edits are not available here.', 'warn');
    const { out, kept } = slimScene(scene);
    const reply = await ctx.post({ mode: 'layout-edit', workspace: 'instagram', brief: ctx.brief || data.brief || '', instruction: said, copyMode: mode, scene: out, data: { ...data, brief: String(data.brief || '').slice(0, 1600) } });
    if (!reply?.scene) return no(reply?.reply || reply?.error || 'Nothing changed.', reply?.error ? 'warn' : 'info');
    const next = reply.scene;
    next.layers.forEach(l => { if (kept[l.id] && l.src === '/upload') l.src = kept[l.id]; });
    next.facts = scene.facts;
    const nextData = reply.data || data;
    const v = C.validate(cloneJ(next), nextData);
    if (v.errors.length > before) return no(`That change would break an ES rule (${v.errors[0].msg}), so nothing changed.`, 'warn');
    // The copy rule, again here: no words change unless the person asked.
    if (mode === 'none') {
      const words = sc => sc.layers.filter(l => l.user).map(l => C.norm(l.text)).sort().join('|');
      if (words(next) !== words(scene)) return no('That would change your words, so nothing changed. Ask to change the text if you want it reworded.', 'warn');
    }
    return done(v.scene, reply.reply || 'Done.', { data: nextData, engine: 'ai', photo: reply.photo || null });
  }
  // The Edit with AI hook (frameup-brief-edit-core.js registerApplier): a
  // 'scene' op puts the edited scene (and its data) on the design.
  function sceneApplier(design, ops = []) {
    let next = design;
    (ops || []).forEach(op => { if (op?.op === 'scene' && op.scene) next = { ...next, scene: op.scene, layoutData: op.data || next.layoutData }; });
    return next;
  }
  function hookEditCore() {
    const E = window.FrameUpBriefEditCore;
    if (!E?.registerApplier) return false;
    E.registerApplier(TYPE, sceneApplier);
    return true;
  }
  // The Style step's colours (team + colour pair) drive the AI layout on screen.
  function styleKey() { try { return `${state.sport || ''}|${state.team || ''}|${Number.isInteger(state.pillPaletteIdx) ? state.pillPaletteIdx : ''}`; } catch (error) { return ''; } }
  function followStyle() {
    const scene = sceneOf(state);
    if (!scene || !state.aiLayout || !Core()) return;
    const key = styleKey();
    if (state.aiLayout.styleKey == null) { state.aiLayout.styleKey = key; return; }
    if (state.aiLayout.styleKey === key) return;
    state.aiLayout.styleKey = key;
    const base = teamBase(state.sport, state.team, state.pillPaletteIdx || 0);
    if (!base) return;
    const next = rebase(scene, base);
    if (errorCount(next, state.aiLayout.data) > errorCount(scene, state.aiLayout.data)) return;
    state.aiLayout = { ...state.aiLayout, scene: next };
    renderScene(next).then(() => call('render')).catch(() => {});
  }

  // ─── Boot ─────────────────────────────────────────────────────────────────
  function boot() {
    if (!register()) return false;
    wirePicker();
    syncPicker();
    if (enabled()) {
      TeamLayouts.refresh().then(syncPicker).then(() => setTimeout(() => renderTeamThumbs().catch(() => {}), 2500)).then(() => TeamLayouts.offerUpload(askUpload)).then(r => { if (r?.uploaded) { syncPicker(); toast(`Shared ${r.uploaded === 1 ? '1 layout' : `${r.uploaded} layouts`} with the team.`, 'success'); } }).catch(() => {});
    }
    warmAll();
    return true;
  }
  let tries = 0;
  (function wait() {
    if (boot()) return;
    if ((tries += 1) < 100) setTimeout(wait, 100);
  })();
  (function waitApply() {
    if (hookBriefApply()) return;
    setTimeout(waitApply, 200);
  })();
  (function waitEdit(n = 0) {
    if (hookEditCore() || n > 600) return;
    setTimeout(() => waitEdit(n + 1), 250);
  })();
  // The canvas dock's Upload Image / ES Image Pool set state.photo: on an AI
  // layout that photo replaces the layout's main photo slot.
  let lastPhoto = null;
  window.addEventListener('frameup:rendered', () => {
    if ((state?.postType || 'cover') !== TYPE) { lastPhoto = state?.photo || null; return; }
    if (state.photo && state.photo !== lastPhoto && state.photo.src) {
      lastPhoto = state.photo;
      const layer = sceneOf(state)?.layers.find(l => l.type === 'photo' && /^subject/.test(l.photoSlot || 'subject'));
      if (layer && layer.src !== state.photo.src) edit({ op: 'photo', id: layer.id, url: state.photo.src });
    }
    followStyle();
    if (section?.classList.contains('is-visible')) paintPanel();
  });

  window.FrameUpLayoutAI = Object.freeze({
    VERSION, TYPE, enabled, libs, renderScene, snapshot, improve, startBrief, put, edit, warmAll, syncControls, syncPicker, TeamLayouts, openTeamLayout, saveCurrent, promptSave, renderTeamThumbs, thumbFor,
    editPatchFor, sceneApplier,
    isLayoutOn: () => Boolean(sceneOf(state)) && (state?.postType || 'cover') === TYPE,
    // For the "Edit with AI" box (AI-EDIT lane): structured patches on the AI layout on the canvas.
    applyEditPatch: patch => edit(patch),
    current: () => { const s = sceneOf(state); return s && Core() ? { scene: s, editable: Core().editable(s) } : null; },
  });
})();
