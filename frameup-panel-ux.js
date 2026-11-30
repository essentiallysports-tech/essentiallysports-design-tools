/* FrameUp editor: the guided right panel ("Steps", PANEL-UX lane).
 *
 * Desktop and narrow laptops (>= 901px), Social Media / YouTube / Newsletter:
 *   1 Template -> 2 Text -> 3 Photo -> 4 Style, one step at a time, a stepper
 *   with done / current / skipped / error states and a short summary per step,
 *   a calm sticky footer (Back, "Next: Photo"), and a last step that ends at
 *   Export (Copy HTML for HTML widgets). Picking a layer jumps to its step.
 * Phones and tablets keep the bottom-nav sheets (already grouped).
 *
 * Mode: Steps is the default. `?panel=classic` (remembered in localStorage
 * `frameup.panel`) brings back the one long panel; `?panel=steps` returns.
 * The inline loader in index.html's <head> resolves the mode before first
 * paint and sets html[data-panel-ux="steps"]; in classic this file does
 * nothing at all.
 *
 * Adapter only: no control is copied or rebuilt. The existing blocks (template
 * picker, accordion sections, Photo tools, ES Image Pool) stay where they are;
 * blocks outside the current step get [data-pux-off] (hidden by
 * frameup-panel-ux.css) and sections are opened with their own buttons.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined' && window.document && window.top === window) {
    window.FrameUpPanelUX = api;
    // Same task as the editor shell builds the panel (its DOMContentLoaded
    // listener is registered before this deferred file runs), so the steps
    // are in place before first paint.
    const start = () => { try { api.install(window); } catch (error) { setTimeout(() => { throw error; }, 0); } };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else setTimeout(start, 0);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  const MODE_KEY = 'frameup.panel';
  const MODES = ['steps', 'classic'];

  // URL flag wins (and is remembered); otherwise the remembered choice; else Steps.
  function resolveMode(search, stored) {
    const m = /[?&]panel=([a-z]+)/i.exec(String(search || ''));
    const flag = m ? m[1].toLowerCase() : '';
    if (MODES.includes(flag)) return { mode: flag, store: flag };
    return { mode: stored === 'classic' ? 'classic' : 'steps', store: null };
  }

  // Which step a panel block belongs to. Accordion sections carry
  // data-studio-tab (index.html STUDIO_SECTION_TABS): content | style | image.
  function groupOf(block) {
    if (block === 'template') return 'template';
    if (block === 'photo' || block === 'pool' || block === 'section:images') return 'photo';
    // Text placement sits with the text it moves (owner, 2026-11-30); Style keeps logo and colours.
    if (block === 'section:brand') return 'style';
    return 'text';
  }

  function stepsFor(blocks, ws = '') {
    const by = g => blocks.filter(b => groupOf(b) === g);
    const many = ws === 'youtube';
    return [
      { id: 'template', label: 'Template', title: 'Choose a template', intro: ws === 'instagram' ? 'Pick a layout for this slide. You can switch at any time.' : 'Pick a layout. You can switch at any time.', blocks: by('template') },
      { id: 'text', label: 'Text', title: 'Write the text', intro: 'Type what the design says and place it. The preview updates as you type.', blocks: by('text') },
      { id: 'photo', label: many ? 'Photos' : 'Photo', title: many ? 'Add photos' : 'Add a photo', intro: 'Upload your own or pick an approved photo from the ES Image Pool.', blocks: by('photo') },
      { id: 'style', label: 'Style', title: 'Final touches', intro: 'Optional: logo and colours. Then export.', blocks: by('style') },
    ].filter(s => s.blocks.length);
  }

  // A template with no text fields (photo collages, a layout still empty):
  // its "Text" step would say "Write the text" over photo buttons. Photo
  // controls join the Photo step instead; anything else becomes "Settings".
  function refineSteps(steps, { textFields = 1, textHasPhotos = false } = {}) {
    const text = steps.find(st => st.id === 'text');
    if (!text || textFields > 0) return steps;
    const photo = steps.find(st => st.id === 'photo');
    if (textHasPhotos && photo) {
      return steps.filter(st => st !== text).map(st => (st === photo ? { ...st, blocks: [...text.blocks, ...st.blocks] } : st));
    }
    return steps.map(st => (st === text ? { ...st, label: 'Settings', title: 'Settings', intro: 'This template has no text to type. Its settings are below.', noText: true } : st));
  }

  // Facts (read from the page) -> { complete, summary, error }.
  function summaryFor(id, f = {}) {
    if (f.error) return { complete: false, error: true, summary: 'Check this step' };
    if (id === 'template') return { complete: Boolean(f.visited), summary: f.name || 'Template' };
    if (id === 'text') {
      if (!f.total) return { complete: true, summary: 'Checked' };
      if (f.lines) return { complete: true, summary: f.lines === 1 ? '1 line' : `${f.lines} lines` };
      if (!f.filled) return { complete: false, summary: 'Not started' };
      return { complete: true, summary: f.filled >= f.total ? 'All filled' : `${f.filled} of ${f.total} filled` };
    }
    if (id === 'photo') {
      if (!f.count) return { complete: false, summary: 'No photo yet' };
      return { complete: true, summary: f.count === 1 ? 'Photo added' : `${f.count} photos added` };
    }
    if (id === 'style') return { complete: Boolean(f.visited), summary: f.team || (f.visited ? 'Checked' : 'Optional') };
    return { complete: false, summary: '' };
  }

  function stepState(index, current, { complete = false, error = false } = {}) {
    if (error) return 'error';
    if (index === current) return 'current';
    if (complete && index < current) return 'done';
    if (complete && index > current && index !== 0) return 'done';
    if (index < current) return 'skipped';
    return 'upcoming';
  }

  function nextIndex(index, key, count) {
    if (index < 0 || count < 1) return -1;
    if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count;
    if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count;
    if (key === 'Home') return 0;
    if (key === 'End') return count - 1;
    return -1;
  }

  function stepForBlock(steps, block) {
    const s = steps.find(step => step.blocks.includes(block));
    return s ? s.id : '';
  }

  // Step 1 picker groups. Social keeps the Browse dialog's groups (short chip
  // names); any <optgroup> in the dropdown (Newsletter's groups, the LAYOUT-AI
  // lane's team templates) is a group of its own; anything left is "More".
  const SOCIAL_GROUPS = [
    ['covers', 'Covers & quotes', ['cover', 'quote', 'long-quote', 'double-entity-quote']],
    ['stats', 'Stats', ['stats-single-ent', 'stats-double-ent', 'player-stat-line', 'team-record', 'stat-table']],
    ['lists', 'Lists & timelines', ['listicle-type-1', 'listicle-type-2', 'power-rankings', 'asap-template-1', 'bullets-photo', 'three-up']],
    ['tweets', 'Tweets', ['twitter-quote', 'twitter-multi']],
  ];
  const slug = t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'group';
  // options: [{ value, label, group (optgroup label or '') }] in dropdown order.
  function templateGroups(ws, options) {
    const groups = [];
    const used = new Set();
    if (ws === 'instagram') {
      SOCIAL_GROUPS.forEach(([id, label, values]) => {
        const items = values.map(v => options.find(o => o.value === v && !o.group)).filter(Boolean);
        items.forEach(o => used.add(o.value));
        if (items.length) groups.push({ id, label, options: items });
      });
    }
    options.forEach(o => {
      if (used.has(o.value) || !o.group) return;
      let g = groups.find(x => x.label === o.group);
      if (!g) { g = { id: slug(o.group), label: o.group, options: [] }; groups.push(g); }
      g.options.push(o); used.add(o.value);
    });
    const rest = options.filter(o => !used.has(o.value));
    if (rest.length) groups.push({ id: 'more', label: groups.length ? 'More' : 'Templates', options: rest });
    return groups;
  }
  function groupOfValue(groups, value) {
    const g = groups.find(x => x.options.some(o => o.value === value));
    return g ? g.id : (groups[0]?.id || '');
  }

  const pure = { MODE_KEY, resolveMode, groupOf, stepsFor, summaryFor, stepState, nextIndex, stepForBlock, templateGroups, groupOfValue, refineSteps, SOCIAL_GROUPS };

  const SVG = (d, w = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    check: SVG('<path d="M20 6 9 17l-5-5"/>', 2.6),
    alert: SVG('<path d="M12 8v5"/><path d="M12 16.5h.01"/>', 2.6),
    back: SVG('<path d="m15 18-6-6 6-6"/>'),
    next: SVG('<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>'),
    export: SVG('<path d="M12 15V3"/><path d="m7 10 5 5 5-5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>'),
    copy: SVG('<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'),
    text: SVG('<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>', 1.8),
    photo: SVG('<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>', 1.8),
    style: SVG('<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2a10 10 0 0 0 0 20c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.83-.44-1.12-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2A5.56 5.56 0 0 0 22 10.83C22 6 17.46 2 12 2z"/>', 1.8),
    template: SVG('<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>', 1.8),
  };
  const THUMB = (ws, v) => `assets/template-thumbs/${ws}-${v}.webp?v=20261111-2`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function install(win) {
    const doc = win.document;
    if (win.__frameupPanelUX) return;
    let stored = null;
    try { stored = win.localStorage.getItem(MODE_KEY); } catch (e) { /* storage off */ }
    const { mode, store } = resolveMode(win.location.search, stored);
    if (store) { try { win.localStorage.setItem(MODE_KEY, store); } catch (e) { /* storage off */ } }
    if (mode !== 'steps') { doc.documentElement.removeAttribute('data-panel-ux'); return; }
    win.__frameupPanelUX = true;
    doc.documentElement.dataset.panelUx = 'steps';

    const mq = win.matchMedia ? win.matchMedia('(min-width: 901px)') : { matches: true, addEventListener() {} };
    const panel = () => doc.querySelector('.app[data-workspace] > .panel');
    const dock = () => doc.querySelector('[data-studio-control-dock]');
    const workspace = () => doc.querySelector('.app[data-workspace]')?.dataset.workspace || doc.body.dataset.currentPage || '';
    const reduceMotion = () => Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const vis = el => Boolean(el) && !el.hidden && el.getClientRects().length > 0;
    const PICKERS = { instagram: 'instagram-post-type-select', youtube: 'youtube-variation-select', newsletter: 'newsletter-asset-select' };
    const picker = () => doc.getElementById(PICKERS[workspace()] || '');

    const nodeFor = block => {
      const p = panel(); if (!p) return null;
      if (block === 'template') return p.querySelector('.studio-control-dock > .studio-primary-controls');
      if (block === 'photo') return p.querySelector('.studio-control-dock > .studio-dock-section');
      if (block === 'pool') return p.querySelector('.studio-control-dock > .studio-ai-section');
      if (block.startsWith('section:')) return p.querySelector(`[data-studio-accordion-section="${block.slice(8)}"]`);
      return null;
    };
    const ALL_BLOCKS = () => {
      const p = panel(); if (!p) return [];
      return ['template', ...[...p.querySelectorAll('[data-studio-accordion-section]')].map(s => 'section:' + s.dataset.studioAccordionSection), 'photo', 'pool'];
    };
    const available = block => {
      const el = nodeFor(block);
      if (!el || el.hidden || win.getComputedStyle(el).display === 'none') return false;
      if (block === 'photo' && el.classList.contains('fi-section-empty')) return false;
      return true;
    };

    // Open a section with its own button without changing what the classic
    // panel remembers for later visits.
    const SECTIONS_KEY = 'frameup.studioSections.v2';
    function openQuiet(section) {
      if (!section || section.classList.contains('is-open')) return;
      let saved = null;
      try { saved = win.localStorage.getItem(SECTIONS_KEY); } catch (e) { /* storage off */ }
      section.querySelector('.studio-accordion-trigger')?.click();
      try { if (saved === null) win.localStorage.removeItem(SECTIONS_KEY); else win.localStorage.setItem(SECTIONS_KEY, saved); } catch (e) { /* storage off */ }
    }

    const state = { step: '', steps: [], visited: new Set(), ui: null, applying: false, lastSig: '', ws: '', pickGroup: '', pickFor: '', textFacts: null };

    // ── Facts for the summaries ──────────────────────────────────────────
    // Shown by the template (ignores our own [data-pux-off] on the step's blocks).
    function shownWithin(el, stops) {
      for (let a = el; a && !stops.includes(a); a = a.parentElement) {
        if (a.hidden) return false;
        const cs = win.getComputedStyle(a);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        if (a.parentElement?.tagName === 'DETAILS' && !a.parentElement.open && a.tagName !== 'SUMMARY') return false;
      }
      return true;
    }
    function facts(step) {
      const blocks = step.blocks.map(nodeFor).filter(Boolean);
      const error = blocks.some(el => el.querySelector('[aria-invalid="true"]'));
      if (step.id === 'template') {
        const s = picker();
        return { error, visited: state.visited.has('template') && state.step !== 'template', name: s?.selectedOptions?.[0]?.textContent.trim() || '' };
      }
      if (step.id === 'text') {
        const fields = blocks.flatMap(el => [...el.querySelectorAll('textarea, input:not([type]), input[type="text"], input[type="url"], input[type="search"]')])
          .filter(f => !f.readOnly && !f.disabled && f.type !== 'hidden' && shownWithin(f, blocks));
        const pill = doc.getElementById('pill-text');
        const lines = pill && fields.includes(pill) ? pill.value.split('\n').filter(l => l.trim()).length : 0;
        return { error, total: fields.length, filled: fields.filter(f => f.value.trim()).length, lines };
      }
      if (step.id === 'photo') {
        const keys = ['background', 'foreground-1', 'foreground-2'];
        const count = keys.filter(k => {
          const empty = doc.querySelector(`.panel [data-image-empty="${k}"]`);
          if (!empty || !empty.hidden) return false;
          const tool = empty.closest('.image-tool-section, .card, [id^="entity-image-card"]');
          return k === 'background' || !tool || win.getComputedStyle(tool).display !== 'none';
        }).length;
        return { error, count };
      }
      if (step.id === 'style') {
        const team = blocks.flatMap(el => [...el.querySelectorAll('select')]).find(s => /team/i.test(s.id + ' ' + (s.getAttribute('aria-label') || '') + ' ' + (s.closest('label, .field, .card')?.textContent || '').slice(0, 40)));
        const t = team?.selectedOptions?.[0]?.textContent.trim();
        return { error, visited: state.visited.has('style'), team: t && !/^(select|none|—)/i.test(t) ? t : '' };
      }
      return { error };
    }

    // ── UI ───────────────────────────────────────────────────────────────
    function ensureUI() {
      const d = dock(); const p = panel();
      if (!d || !p) return null;
      if (state.ui && state.ui.bar.isConnected) return state.ui;
      const primary = d.querySelector('.studio-primary-controls');
      const ui = {};
      ui.bar = doc.createElement('nav');
      ui.bar.className = 'pux-stepper';
      ui.bar.setAttribute('aria-label', 'Design steps');
      ui.bar.innerHTML = '<ol class="pux-stepper__list" data-pux-list></ol>';
      ui.head = doc.createElement('header');
      ui.head.className = 'pux-head';
      ui.head.innerHTML = '<p class="pux-head__eyebrow" data-pux-eyebrow></p><h2 class="pux-head__title" data-pux-title tabindex="-1"></h2><p class="pux-head__intro" data-pux-intro></p>';
      primary.insertAdjacentElement('beforebegin', ui.bar);
      primary.insertAdjacentElement('beforebegin', ui.head);
      // Step 1: one visual picker (group tabs + a grid of templates). It
      // replaces the dropdown, which stays in the page as the data source.
      ui.extra = doc.createElement('section');
      ui.extra.className = 'pux-template';
      ui.extra.setAttribute('aria-label', 'Templates');
      primary.insertAdjacentElement('beforebegin', ui.extra);
      ui.recap = doc.createElement('section');
      ui.recap.className = 'pux-recap';
      ui.recap.setAttribute('aria-label', 'Checklist');
      d.appendChild(ui.recap);
      ui.foot = doc.createElement('div');
      ui.foot.className = 'pux-foot';
      ui.foot.innerHTML = `<button type="button" class="pux-foot__back" data-pux-prev>${ICON.back}<span>Back</span></button><button type="button" class="pux-foot__next" data-pux-next><span data-pux-next-label>Next</span><span class="pux-foot__icon" data-pux-next-icon>${ICON.next}</span></button>`;
      d.appendChild(ui.foot);
      ui.foot.querySelector('[data-pux-prev]').addEventListener('click', () => go(-1));
      ui.foot.querySelector('[data-pux-next]').addEventListener('click', () => go(1));
      ui.bar.addEventListener('click', e => { const b = e.target.closest('[data-pux-step]'); if (b) show(b.dataset.puxStep, { focus: 'title' }); });
      ui.bar.addEventListener('keydown', e => {
        const items = [...ui.bar.querySelectorAll('[data-pux-step]')];
        const n = nextIndex(items.indexOf(e.target.closest('[data-pux-step]')), e.key, items.length);
        if (n < 0) return;
        e.preventDefault(); items[n].focus();
      });
      ui.extra.addEventListener('click', e => {
        const b = e.target.closest('[data-pux-pick]');
        if (b) { pickTemplate(b.dataset.puxPick); return; }
        const chip = e.target.closest('[data-pux-group]');
        if (chip) { showGroup(chip.dataset.puxGroup); return; }
        if (e.target.closest('[data-pux-browse]')) doc.querySelector('.panel .template-browse-btn')?.click();
      });
      ui.extra.addEventListener('keydown', e => {
        const chip = e.target.closest('[data-pux-group]');
        if (!chip) return;
        const chips = [...ui.extra.querySelectorAll('[data-pux-group]')];
        const n = nextIndex(chips.indexOf(chip), e.key, chips.length);
        if (n < 0) return;
        e.preventDefault();
        showGroup(chips[n].dataset.puxGroup, true);
      });
      // A template without a preview picture shows an icon instead.
      ui.extra.addEventListener('error', e => {
        const img = e.target;
        if (img?.tagName !== 'IMG') return;
        img.parentElement?.classList.add('is-missing');
        img.remove();
      }, true);
      ui.recap.addEventListener('click', e => {
        const b = e.target.closest('[data-pux-goto]');
        if (b) { show(b.dataset.puxGoto, { focus: 'title' }); return; }
        if (e.target.closest('[data-pux-classic]')) setMode('classic');
      });
      state.ui = ui;
      return ui;
    }

    function pickTemplate(value) {
      const s = picker();
      if (!s || s.value === value) return;
      const opt = [...s.options].find(o => o.value === value);
      if (!opt || opt.disabled) return;
      s.value = value;
      s.dispatchEvent(new Event('change', { bubbles: true }));
    }

    const PICKER_SELECT = { instagram: 'instagram-post-type-select', newsletter: 'newsletter-asset-select' };
    // The dropdown's options. A disabled option is skipped, except the one on
    // the slide (an AI layout shows there by name, not pickable again): it
    // leads the picker as "On this slide".
    function pickerOptions(sel) {
      return [...sel.options].filter(o => !o.hidden && (!o.disabled || o.selected)).map(o => ({
        value: o.value,
        label: o.textContent.trim(),
        group: o.disabled ? 'On this slide' : (o.parentElement?.tagName === 'OPTGROUP' ? o.parentElement.label : ''),
        thumb: o.dataset.thumb || '',
        locked: o.dataset.tag === 'locked',
        fixed: o.disabled,
      }));
    }
    function thumbFor(ws, o) {
      if (o.thumb) return o.thumb;
      if (o.value.includes(':')) { try { return win.FrameUpLayoutAI?.thumbFor?.(o.value) || ''; } catch (e) { return ''; } } // a saved team template
      if (o.fixed) return '';
      return THUMB(ws, o.value);
    }
    function showGroup(id, focus = false) {
      state.pickGroup = id;
      renderPicker(true);
      if (focus) state.ui?.extra.querySelector(`[data-pux-group="${id}"]`)?.focus();
    }
    // Step 1: group tabs and a grid of template cards (current one ticked), plus
    // one "See all templates" entry for the Browse dialog. YouTube keeps its
    // Layout chips (no template pictures) and gets no picker.
    function renderPicker(force = false) {
      const ui = state.ui; const ws = workspace();
      const sel = PICKER_SELECT[ws] ? doc.getElementById(PICKER_SELECT[ws]) : null;
      if (!sel) {
        doc.documentElement.removeAttribute('data-pux-picker');
        ui.extra.hidden = true;
        ui.extra.innerHTML = ''; ui.extra.dataset.sig = '';
        return;
      }
      doc.documentElement.setAttribute('data-pux-picker', '');
      const options = pickerOptions(sel);
      const groups = templateGroups(ws, options);
      const onSlide = groups.findIndex(g => g.id === 'on-this-slide');
      if (onSlide > 0) groups.unshift(...groups.splice(onSlide, 1));
      const current = sel.value;
      // Open on the current template's group; a group the person chose stays
      // open until the template changes.
      if (state.pickFor !== `${ws}|${current}` || !groups.some(g => g.id === state.pickGroup)) {
        if (state.pickFor !== `${ws}|${current}`) state.pickGroup = '';
        state.pickFor = `${ws}|${current}`;
        if (!groups.some(g => g.id === state.pickGroup)) state.pickGroup = groupOfValue(groups, current);
      }
      const group = groups.find(g => g.id === state.pickGroup) || groups[0];
      const sig = `${ws}|${current}|${group?.id}|${options.map(o => o.value + (o.thumb ? '*' : '')).join(',')}`;
      if (!force && ui.extra.dataset.sig === sig) return;
      ui.extra.dataset.sig = sig;
      ui.extra.dataset.ws = ws;
      const hasBrowse = Boolean(doc.querySelector('.panel .template-browse-btn'));
      const chips = groups.length > 1 ? `<div class="pux-chips" role="tablist" aria-label="Template groups">${groups.map(g => {
        const on = g.id === group.id;
        const hasCurrent = g.options.some(o => o.value === current);
        return `<button type="button" role="tab" class="pux-chip" id="pux-chip-${g.id}" data-pux-group="${g.id}" aria-selected="${on}" aria-controls="pux-grid" tabindex="${on ? 0 : -1}">${esc(g.label)}${hasCurrent && !on ? '<span class="pux-chip__dot" aria-hidden="true"></span>' : ''}</button>`;
      }).join('')}</div>` : '';
      const cards = (group?.options || []).map(o => {
        const on = o.value === current;
        const src = thumbFor(ws, o);
        return `<li><button type="button" class="pux-card" data-pux-pick="${esc(o.value)}" aria-pressed="${on}"${o.fixed ? ' aria-disabled="true"' : ''} aria-label="${esc(o.label)}${on ? ', current template' : ''}${o.locked ? ', view only' : ''}">
          <span class="pux-card__thumb${src ? '' : ' is-missing'}">${src ? `<img alt="" loading="lazy" decoding="async" src="${esc(src)}">` : ''}<span class="pux-card__fallback" aria-hidden="true">${ICON.template}</span>${on ? `<span class="pux-card__tick" aria-hidden="true">${ICON.check}</span>` : ''}${o.locked ? '<span class="pux-card__tag" aria-hidden="true">View only</span>' : ''}</span>
          <span class="pux-card__name">${esc(o.label)}</span></button></li>`;
      }).join('');
      ui.extra.innerHTML = `${chips}<div class="pux-grid" id="pux-grid" ${chips ? `role="tabpanel" aria-labelledby="pux-chip-${group.id}"` : ''}><ul class="pux-cards" role="list">${cards}</ul></div>${hasBrowse ? '<button type="button" class="pux-link pux-picker__all" data-pux-browse>See all templates</button>' : ''}`;
    }

    function renderRecap(results) {
      const ui = state.ui;
      const exportLabel = isWidget() ? 'Copy HTML' : 'Export';
      ui.recap.innerHTML = `<div class="pux-recap__head"><span class="pux-label">Before you ${isWidget() ? 'copy' : 'export'}</span></div>
        <ul class="pux-recap__list">${state.steps.map((s, i) => {
          const r = results[i];
          const st = r.error ? 'error' : r.complete ? 'done' : 'todo';
          return `<li data-state="${st}"><span class="pux-recap__mark" aria-hidden="true">${st === 'done' ? ICON.check : st === 'error' ? ICON.alert : ''}</span><span class="pux-recap__copy"><span class="pux-recap__name">${esc(s.label)}</span><span class="pux-recap__sum">${esc(r.summary)}</span></span>${st !== 'done' && s.id !== state.step ? `<button type="button" class="pux-link" data-pux-goto="${s.id}">${st === 'error' ? 'Fix' : 'Go'}</button>` : ''}</li>`;
        }).join('')}</ul>
        <p class="pux-recap__note">${exportLabel} uses the button below or the one at the top.</p>
        <button type="button" class="pux-link pux-recap__classic" data-pux-classic>Prefer every setting on one page? Use the classic panel</button>`;
    }

    const isWidget = () => {
      const copy = doc.getElementById('widget-copy-btn');
      return Boolean(copy && !copy.hidden && copy.getClientRects().length);
    };

    function renderNav() {
      const ui = ensureUI(); if (!ui) return;
      const steps = state.steps;
      const idx = Math.max(0, steps.findIndex(s => s.id === state.step));
      const results = steps.map(s => summaryFor(s.id, facts(s)));
      const list = ui.bar.querySelector('[data-pux-list]');
      const sig = steps.map(s => s.id + ':' + s.label).join('|');
      if (list.dataset.sig !== sig) {
        list.dataset.sig = sig;
        list.innerHTML = steps.map((s, i) => `<li class="pux-stepper__item"><button type="button" class="pux-step" data-pux-step="${s.id}"><span class="pux-step__badge"><span class="pux-step__n">${i + 1}</span><span class="pux-step__tick">${ICON.check}</span><span class="pux-step__alert">${ICON.alert}</span></span><span class="pux-step__label">${esc(s.label)}</span><span class="pux-step__sum" data-pux-sum></span></button></li>`).join('');
      }
      list.style.setProperty('--pux-count', String(steps.length));
      list.style.setProperty('--pux-progress', steps.length > 1 ? String(idx / (steps.length - 1)) : '0');
      [...list.querySelectorAll('.pux-stepper__item')].forEach((li, i) => {
        const r = results[i]; const st = stepState(i, idx, r);
        li.dataset.state = st;
        li.dataset.reached = i <= idx ? 'true' : 'false';
        const b = li.querySelector('[data-pux-step]');
        if (i === idx) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
        const words = { current: 'current step', done: 'done', skipped: 'not done yet', upcoming: 'upcoming', error: 'needs a fix' }[st];
        b.setAttribute('aria-label', `Step ${i + 1} of ${steps.length}: ${steps[i].label}, ${words}${r.summary ? '. ' + r.summary : ''}`);
        const sum = li.querySelector('[data-pux-sum]');
        const text = st === 'upcoming' ? (steps[i].id === 'style' ? 'Optional' : '') : st === 'current' ? (r.complete && i > 0 ? r.summary : '') : r.summary;
        if (sum.textContent !== text) sum.textContent = text;
      });
      const step = steps[idx];
      ui.head.querySelector('[data-pux-eyebrow]').textContent = `Step ${idx + 1} of ${steps.length}`;
      ui.head.querySelector('[data-pux-title]').textContent = step?.title || '';
      ui.head.querySelector('[data-pux-intro]').textContent = step?.intro || '';
      const last = idx >= steps.length - 1;
      const prev = ui.foot.querySelector('[data-pux-prev]');
      prev.hidden = idx <= 0;
      const next = ui.foot.querySelector('[data-pux-next]');
      next.dataset.last = last ? 'true' : 'false';
      ui.foot.querySelector('[data-pux-next-label]').textContent = last ? (isWidget() ? 'Copy HTML' : 'Export') : `Next: ${steps[idx + 1]?.label || ''}`;
      ui.foot.querySelector('[data-pux-next-icon]').innerHTML = last ? (isWidget() ? ICON.copy : ICON.export) : ICON.next;
      ui.extra.hidden = step?.id !== 'template';
      if (step?.id === 'template') renderPicker();
      else doc.documentElement.removeAttribute('data-pux-picker');
      ui.recap.hidden = !last || steps.length < 2;
      if (last && steps.length >= 2) renderRecap(results);
    }

    function go(dir) {
      const idx = state.steps.findIndex(s => s.id === state.step);
      if (dir > 0 && idx >= state.steps.length - 1) {
        const target = isWidget() ? doc.getElementById('widget-copy-btn') : doc.getElementById('studio-export-btn');
        target?.click();
        return;
      }
      const next = state.steps[Math.max(0, Math.min(state.steps.length - 1, idx + dir))];
      if (next) show(next.id, { focus: 'title' });
    }

    // ── Apply the current step ───────────────────────────────────────────
    function clearMarks() {
      doc.querySelectorAll('[data-pux-off], [data-pux-first]').forEach(el => { el.removeAttribute('data-pux-off'); el.removeAttribute('data-pux-first'); });
      doc.documentElement.removeAttribute('data-pux-step');
      doc.documentElement.removeAttribute('data-pux-solo');
      doc.documentElement.removeAttribute('data-pux-picker');
    }
    const setUIHidden = hidden => { if (state.ui) ['bar', 'head', 'foot'].forEach(k => { state.ui[k].hidden = hidden; }); if (state.ui && hidden) { state.ui.extra.hidden = true; state.ui.recap.hidden = true; } };

    function apply() {
      const p = panel();
      if (!p || !dock()) return;
      if (!mq.matches || doc.documentElement.dataset.panelUx !== 'steps') { clearMarks(); setUIHidden(true); return; }
      state.applying = true;
      clearMarks();
      const ws = workspace();
      if (ws !== state.ws) { state.ws = ws; state.visited = new Set(); state.step = ''; }
      const blocks = ALL_BLOCKS().filter(available);
      state.steps = stepsFor(blocks, ws);
      const textStep = state.steps.find(st => st.id === 'text');
      if (textStep) {
        const tf = facts(textStep);
        const els = textStep.blocks.map(nodeFor).filter(Boolean);
        const textHasPhotos = els.some(el => [...el.querySelectorAll('button[aria-label*="photo" i], button[aria-label*="image" i], [data-image-empty]')].some(b => shownWithin(b, els)));
        state.steps = refineSteps(state.steps, { textFields: tf.total, textHasPhotos });
      }
      if (!state.steps.find(s => s.id === state.step)) state.step = state.steps[0]?.id || '';
      state.visited.add(state.step);
      const current = state.steps.find(s => s.id === state.step) || { blocks: [] };
      const keep = new Set(current.blocks);
      ALL_BLOCKS().forEach(b => { const el = nodeFor(b); if (el && !keep.has(b)) el.setAttribute('data-pux-off', ''); });
      const rootEl = p.querySelector('.studio-content-sections');
      const sections = current.blocks.filter(b => b.startsWith('section:'));
      if (rootEl && !sections.length) rootEl.setAttribute('data-pux-off', '');
      doc.documentElement.dataset.puxStep = state.step;
      // One section in the step: the step title replaces its header.
      if (sections.length === 1 && current.blocks.length === 1) doc.documentElement.dataset.puxSolo = '';
      const first = current.blocks[0];
      const firstEl = first && (first.startsWith('section:') ? rootEl : nodeFor(first));
      if (firstEl) firstEl.setAttribute('data-pux-first', '');
      const exp = p.querySelector('[data-studio-export-section]');
      if (exp) p.style.setProperty('--pux-sticky', Math.round(exp.getBoundingClientRect().height) + 'px');
      setUIHidden(false);
      renderNav();
      sections.forEach(b => openQuiet(nodeFor(b)));
      const photo = nodeFor('photo');
      if (photo && keep.has('photo')) photo.classList.toggle('pux-shown');
      state.applying = false;
    }

    function animateIn() {
      if (reduceMotion()) return;
      const p = panel(); if (!p) return;
      const els = [state.ui?.head, state.ui?.extra, state.ui?.recap, ...ALL_BLOCKS().map(nodeFor), p.querySelector('.studio-content-sections')].filter(el => el && !el.hasAttribute('data-pux-off') && !el.hidden);
      els.forEach(el => { el.removeAttribute('data-pux-in'); void el.offsetWidth; el.setAttribute('data-pux-in', ''); });
      win.setTimeout(() => els.forEach(el => el.removeAttribute('data-pux-in')), 400);
    }

    function show(id, { focus = '' } = {}) {
      if (!state.steps.find(s => s.id === id)) return;
      const changed = id !== state.step;
      state.step = id;
      apply();
      const p = panel();
      if (p && changed) p.scrollTop = 0;
      if (changed) animateIn();
      if (focus === 'title') state.ui?.head?.querySelector('[data-pux-title]')?.focus({ preventScroll: true });
    }

    function setMode(next) {
      try { win.localStorage.setItem(MODE_KEY, next); } catch (e) { /* storage off */ }
      if (next === 'classic') {
        doc.documentElement.removeAttribute('data-panel-ux');
        clearMarks(); setUIHidden(true);
      } else {
        doc.documentElement.dataset.panelUx = 'steps';
        apply();
      }
      return next;
    }

    let queued = false;
    function queue() {
      if (queued || state.applying) return;
      queued = true;
      const run = () => { if (queued) { queued = false; apply(); } };
      win.requestAnimationFrame(run);
      win.setTimeout(run, 160);
    }
    // Typing / photo changes only refresh the summaries.
    let navQueued = false;
    function queueNav() {
      if (navQueued) return;
      navQueued = true;
      win.setTimeout(() => { navQueued = false; if (mq.matches && doc.documentElement.dataset.panelUx === 'steps' && state.ui) renderNav(); }, 180);
    }

    // Picking a layer: frameup-inspector.js marks the block that holds its
    // settings with [data-fi-active]; go to that step.
    function followSelection() {
      if (!mq.matches) return;
      const marked = doc.querySelector('.panel [data-fi-active]');
      const sig = marked ? (marked.dataset.studioAccordionSection || 'photo') : '';
      if (sig === state.lastSig) return;
      state.lastSig = sig;
      if (!marked) return;
      const block = marked.dataset.studioAccordionSection ? 'section:' + marked.dataset.studioAccordionSection : 'photo';
      const id = stepForBlock(state.steps, block);
      if (id && id !== state.step) show(id);
      win.requestAnimationFrame(() => marked.scrollIntoView?.({ block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' }));
    }

    function boot() {
      if (!panel() || !dock() || !panel().querySelector('[data-studio-accordion-list]')) { win.setTimeout(boot, 60); return; }
      ensureUI();
      apply();
      const obs = new win.MutationObserver(muts => {
        if (state.applying) return;
        if (muts.some(m => m.attributeName === 'data-fi-active')) followSelection();
        if (muts.some(m => m.attributeName !== 'data-fi-active')) queue();
      });
      panel().querySelectorAll('[data-studio-accordion-section]').forEach(s => obs.observe(s, { attributes: true, attributeFilter: ['hidden', 'data-fi-active'] }));
      const photo = nodeFor('photo');
      if (photo) obs.observe(photo, { attributes: true, attributeFilter: ['data-fi-active'] });
      obs.observe(doc.body, { attributes: true, attributeFilter: ['data-current-page', 'data-newsletter-asset', 'data-instagram-post-type', 'data-youtube-variation', 'data-youtube-quote', 'data-photos-tab', 'data-style-tab', 'data-content-tab'] });
      let photoEmpty = photo?.classList.contains('fi-section-empty');
      if (photo) new win.MutationObserver(() => { const now = photo.classList.contains('fi-section-empty'); if (now !== photoEmpty) { photoEmpty = now; queue(); } }).observe(photo, { attributes: true, attributeFilter: ['class'] });
      // Photo presence (empty-state blocks flip `hidden`) and field errors.
      const watch = new win.MutationObserver(queueNav);
      panel().querySelectorAll('[data-image-empty]').forEach(el => watch.observe(el, { attributes: true, attributeFilter: ['hidden'] }));
      panel().addEventListener('input', queueNav, true);
      panel().addEventListener('change', e => { if (e.target.closest?.('.studio-primary-controls')) queue(); else queueNav(); }, true);
      mq.addEventListener?.('change', queue);
      win.addEventListener('hashchange', queue);
      win.addEventListener('frameup:rendered', queueNav);
      api.ready = true;
    }

    const api = win.FrameUpPanelUX || {};
    Object.assign(api, {
      mode: () => (doc.documentElement.dataset.panelUx === 'steps' ? 'steps' : 'classic'),
      views: () => state.steps.map(s => s.id),
      current: () => state.step,
      show: id => { show(id); return state.step; },
      refresh: () => { apply(); return state.steps.map(s => s.id); },
      setMode,
    });
    win.FrameUpPanelUX = api;
    boot();
  }

  return { ...pure, install };
}));
