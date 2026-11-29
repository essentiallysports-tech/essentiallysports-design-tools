/* FrameUp editor: right-panel layout prototypes (PANEL-UX lane, 2026-11-29).
 *
 * Off by default. Loaded only when the page URL carries ?panel=tabs|focus|steps
 * (the tiny loader in index.html), so the live panel is untouched without it.
 *
 *   tabs   Content · Photo · Style tabs under the template picker (Figma /
 *          Webflow style). Every section of the chosen tab is open.
 *   focus  Essentials first: template + the text fields stay on the panel, the
 *          rest is a short menu of rows (Photo, Brand & colors, ...). A row
 *          opens that one group full-height with a Back button (iOS settings /
 *          Linear style). Picking a layer opens its group.
 *   steps  A guided 1-2-3-4 flow: Template -> Text -> Photo -> Style, one step
 *          at a time, Back / Next at the bottom, every step clickable.
 *
 * Adapter only: no control is copied or rebuilt. The existing blocks (template
 * picker, accordion sections, Photo tools, ES Image Pool) stay where they are;
 * this file marks the ones outside the current view with [data-pux-off]
 * (hidden by frameup-panel-ux.css) and opens accordions with their own
 * buttons. Desktop and narrow laptops (>= 901px) only: phones and tablets keep
 * the bottom-nav sheets, which already group the panel (Content / Media /
 * Format / Brand / More).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined' && window.document && window.top === window) {
    window.FrameUpPanelUX = api;
    const start = () => { try { api.install(window); } catch (error) { setTimeout(() => { throw error; }, 0); } };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else setTimeout(start, 0);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  const OPTIONS = ['tabs', 'focus', 'steps'];

  // ?panel=tabs -> 'tabs'; anything else (or none) -> '' (feature off).
  function parseFlag(search) {
    const m = /[?&]panel=([a-z]+)/i.exec(String(search || ''));
    const v = m ? m[1].toLowerCase() : '';
    return OPTIONS.includes(v) ? v : '';
  }

  // Which group a block belongs to. Accordion sections carry data-studio-tab
  // (index.html STUDIO_SECTION_TABS): content | style | image.
  function groupOf(block) {
    if (block === 'template') return 'template';
    if (block === 'photo' || block === 'pool') return 'photo';
    if (block === 'section:layout' || block === 'section:brand') return 'style';
    if (block === 'section:images') return 'photo';
    return 'content';
  }

  const PHOTO_LABEL = ws => (ws === 'youtube' ? 'Photos' : 'Photo');

  // The views of one option, given the blocks this template shows.
  // Each view: { id, label, blocks: [...] }. `blocks` keeps panel order.
  function viewsFor(option, blocks, ws = '') {
    const by = g => blocks.filter(b => groupOf(b) === g);
    if (option === 'tabs') {
      return [
        { id: 'content', label: 'Content', icon: 'content', blocks: by('content') },
        { id: 'photo', label: PHOTO_LABEL(ws), icon: 'image', blocks: by('photo') },
        { id: 'style', label: 'Style', icon: 'brand', blocks: by('style') },
      ].filter(v => v.blocks.length);
    }
    if (option === 'steps') {
      return [
        { id: 'template', label: 'Template', intro: 'Pick the template. You can switch any time.', blocks: by('template') },
        { id: 'text', label: 'Text', intro: 'Write what the design says.', blocks: by('content') },
        { id: 'photo', label: PHOTO_LABEL(ws), intro: 'Add a photo: upload one or pick from the ES Image Pool.', blocks: by('photo') },
        { id: 'style', label: 'Style', intro: 'Optional: logo, colours and where the text sits.', blocks: by('style') },
      ].filter(v => v.blocks.length);
    }
    if (option === 'focus') {
      const rows = [
        { id: 'photo', label: PHOTO_LABEL(ws), icon: 'image', hint: 'Upload, crop and place the photo', blocks: blocks.filter(b => b === 'photo') },
        { id: 'images', label: 'Photo layers', icon: 'players', hint: 'Player cut-outs on the design', blocks: blocks.filter(b => b === 'section:images') },
        { id: 'layout', label: 'Text placement', icon: 'layout', hint: 'Move and size the text', blocks: blocks.filter(b => b === 'section:layout') },
        { id: 'brand', label: 'Brand & colors', icon: 'brand', hint: 'Logo, team and text colours', blocks: blocks.filter(b => b === 'section:brand') },
        { id: 'pool', label: 'ES Image Pool', icon: 'search', hint: 'Find an approved ES photo', blocks: blocks.filter(b => b === 'pool') },
      ].filter(v => v.blocks.length);
      const home = { id: 'home', label: 'All settings', blocks: [...by('template'), ...by('content')] };
      return [home, ...rows];
    }
    return [];
  }

  // Roving focus for a row of tabs / steps.
  function nextIndex(index, key, count) {
    if (index < 0 || count < 1) return -1;
    if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count;
    if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count;
    if (key === 'Home') return 0;
    if (key === 'End') return count - 1;
    return -1;
  }

  // Which view holds a block (selection jumps there). '' when none.
  function viewForBlock(views, block) {
    const v = views.find(view => view.id !== 'home' && view.blocks.includes(block))
      || views.find(view => view.blocks.includes(block));
    return v ? v.id : '';
  }

  const pure = { OPTIONS, parseFlag, groupOf, viewsFor, nextIndex, viewForBlock };

  const ICON = {
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  };

  function install(win) {
    const doc = win.document;
    const option = parseFlag(win.location.search);
    if (!option || win.__frameupPanelUX) return;
    win.__frameupPanelUX = true;
    doc.documentElement.dataset.panelUx = option;

    const mq = win.matchMedia ? win.matchMedia('(min-width: 901px)') : { matches: true, addEventListener() {} };
    const panel = () => doc.querySelector('.app[data-workspace] > .panel');
    const dock = () => doc.querySelector('[data-studio-control-dock]');
    const workspace = () => doc.querySelector('.app[data-workspace]')?.dataset.workspace || doc.body.dataset.currentPage || '';
    const reduceMotion = () => Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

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
      return ['template',
        ...[...p.querySelectorAll('[data-studio-accordion-section]')].map(s => 'section:' + s.dataset.studioAccordionSection),
        'photo', 'pool'];
    };
    const css = el => win.getComputedStyle(el);
    // Shown by the template (measured with our own marks cleared).
    const available = block => {
      const el = nodeFor(block);
      if (!el || el.hidden) return false;
      if (css(el).display === 'none') return false;
      if (block === 'photo' && el.classList.contains('fi-section-empty')) return false;
      return true;
    };

    // Open an accordion section with its own button, without changing what the
    // default panel remembers (frameup.studioSections.v2) for later visits.
    const SECTIONS_KEY = 'frameup.studioSections.v2';
    function openQuiet(section) {
      if (!section || section.classList.contains('is-open')) return;
      let saved = null;
      try { saved = win.localStorage.getItem(SECTIONS_KEY); } catch (e) { /* storage off */ }
      section.querySelector('.studio-accordion-trigger')?.click();
      try { if (saved === null) win.localStorage.removeItem(SECTIONS_KEY); else win.localStorage.setItem(SECTIONS_KEY, saved); } catch (e) { /* storage off */ }
    }

    const state = { view: '', views: [], ui: null, applying: false, lastSig: '' };

    // ── UI ───────────────────────────────────────────────────────────────
    function ensureUI() {
      const d = dock(); const p = panel();
      if (!d || !p) return null;
      if (state.ui && state.ui.root.isConnected) return state.ui;
      const primary = d.querySelector('.studio-primary-controls');
      const ui = { root: null, bar: null, foot: null, menu: null, back: null };
      if (option === 'tabs') {
        ui.bar = doc.createElement('div');
        ui.bar.className = 'pux-tabs';
        ui.bar.setAttribute('role', 'tablist');
        ui.bar.setAttribute('aria-label', 'Settings groups');
        primary.insertAdjacentElement('afterend', ui.bar);
        ui.root = ui.bar;
      } else if (option === 'steps') {
        ui.bar = doc.createElement('nav');
        ui.bar.className = 'pux-steps';
        ui.bar.setAttribute('aria-label', 'Design steps');
        primary.insertAdjacentElement('beforebegin', ui.bar);
        ui.foot = doc.createElement('div');
        ui.foot.className = 'pux-steps-foot';
        ui.foot.innerHTML = '<button type="button" class="pux-btn" data-pux-prev>Back</button><span class="pux-steps-count" aria-live="polite" data-pux-count></span><button type="button" class="pux-btn pux-btn--primary" data-pux-next>Next</button>';
        d.appendChild(ui.foot);
        ui.foot.querySelector('[data-pux-prev]').addEventListener('click', () => step(-1));
        ui.foot.querySelector('[data-pux-next]').addEventListener('click', () => step(1));
        ui.root = ui.bar;
      } else if (option === 'focus') {
        ui.back = doc.createElement('div');
        ui.back.className = 'pux-back';
        ui.back.innerHTML = `<button type="button" class="pux-back__btn" data-pux-back aria-label="Back to all settings">${ICON.back}<span>All settings</span></button><h3 class="pux-back__title" data-pux-title></h3>`;
        primary.insertAdjacentElement('beforebegin', ui.back);
        ui.back.querySelector('[data-pux-back]').addEventListener('click', () => {
          const from = state.view;
          show('home');
          win.requestAnimationFrame(() => ui.menu?.querySelector(`[data-pux-row="${from}"]`)?.focus());
        });
        ui.menu = doc.createElement('div');
        ui.menu.className = 'pux-menu';
        ui.menu.setAttribute('role', 'list');
        ui.menu.setAttribute('aria-label', 'More settings');
        d.appendChild(ui.menu);
        ui.root = ui.menu;
      }
      state.ui = ui;
      return ui;
    }

    function renderNav() {
      const ui = ensureUI(); if (!ui) return;
      const views = state.views;
      if (option === 'tabs') {
        const sig = views.map(v => v.id + ':' + v.label).join('|');
        if (ui.bar.dataset.sig !== sig) {
          ui.bar.dataset.sig = sig;
          ui.bar.innerHTML = views.map(v => `<button type="button" role="tab" class="pux-tab" id="pux-tab-${v.id}" data-pux-view="${v.id}" aria-controls="${panelId()}"><span class="pux-ico pux-ico--${v.icon}" aria-hidden="true"></span><span>${v.label}</span></button>`).join('');
          ui.bar.querySelectorAll('[data-pux-view]').forEach(b => {
            b.addEventListener('click', () => show(b.dataset.puxView, { focusTop: false }));
            b.addEventListener('keydown', rove);
          });
        }
        ui.bar.hidden = views.length < 2;
        ui.bar.querySelectorAll('[data-pux-view]').forEach(b => {
          const on = b.dataset.puxView === state.view;
          b.setAttribute('aria-selected', on ? 'true' : 'false');
          b.tabIndex = on ? 0 : -1;
        });
      } else if (option === 'steps') {
        const sig = views.map(v => v.id + ':' + v.label).join('|');
        if (ui.bar.dataset.sig !== sig) {
          ui.bar.dataset.sig = sig;
          ui.bar.innerHTML = '<ol class="pux-steps__list">' + views.map((v, i) => `<li><button type="button" class="pux-step" data-pux-view="${v.id}"><span class="pux-step__n" aria-hidden="true">${i + 1}</span><span class="pux-step__label">${v.label}</span></button></li>`).join('') + '</ol><p class="pux-steps__intro" data-pux-intro></p>';
          ui.bar.querySelectorAll('[data-pux-view]').forEach(b => {
            b.addEventListener('click', () => show(b.dataset.puxView));
            b.addEventListener('keydown', rove);
          });
        }
        const idx = views.findIndex(v => v.id === state.view);
        ui.bar.querySelectorAll('[data-pux-view]').forEach((b, i) => {
          const on = i === idx;
          if (on) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
          b.dataset.done = i < idx ? 'true' : 'false';
          b.setAttribute('aria-label', `Step ${i + 1} of ${views.length}: ${views[i].label}${i < idx ? ' (done)' : ''}`);
        });
        const intro = ui.bar.querySelector('[data-pux-intro]');
        if (intro) intro.textContent = views[idx]?.intro || '';
        const prev = ui.foot.querySelector('[data-pux-prev]');
        const next = ui.foot.querySelector('[data-pux-next]');
        prev.disabled = idx <= 0;
        const last = idx >= views.length - 1;
        next.textContent = last ? 'Export' : `Next: ${views[idx + 1]?.label || ''}`;
        next.dataset.last = last ? 'true' : 'false';
        ui.foot.querySelector('[data-pux-count]').textContent = `Step ${idx + 1} of ${views.length}`;
      } else if (option === 'focus') {
        const rows = views.filter(v => v.id !== 'home');
        const sig = rows.map(v => v.id + ':' + v.label).join('|');
        if (ui.menu.dataset.sig !== sig) {
          ui.menu.dataset.sig = sig;
          ui.menu.innerHTML = (rows.length ? '<div class="pux-menu__title" role="presentation">More settings</div>' : '') + rows.map(v => `<div role="listitem"><button type="button" class="pux-row" data-pux-row="${v.id}"><span class="pux-ico pux-ico--${v.icon}" aria-hidden="true"></span><span class="pux-row__copy"><span class="pux-row__label">${v.label}</span><span class="pux-row__hint">${v.hint}</span></span><span class="pux-row__chev" aria-hidden="true">${ICON.chevron}</span></button></div>`).join('');
          ui.menu.querySelectorAll('[data-pux-row]').forEach(b => b.addEventListener('click', () => show(b.dataset.puxRow)));
        }
        const v = views.find(x => x.id === state.view);
        ui.back.querySelector('[data-pux-title]').textContent = v && v.id !== 'home' ? v.label : '';
      }
    }

    function panelId() {
      const p = panel(); if (!p) return '';
      if (!p.id) p.id = 'frameup-settings-panel';
      return p.id;
    }

    function rove(event) {
      const items = [...state.ui.bar.querySelectorAll('[data-pux-view]')].filter(b => !b.hidden);
      const next = nextIndex(items.indexOf(event.currentTarget), event.key, items.length);
      if (next < 0) return;
      event.preventDefault();
      items[next].focus();
      if (option === 'tabs') items[next].click();
    }

    function step(dir) {
      const idx = state.views.findIndex(v => v.id === state.view);
      if (dir > 0 && idx >= state.views.length - 1) {
        // Last step: the same Export button as the top bar (HTML widgets copy instead).
        const copy = doc.getElementById('widget-copy-btn');
        const target = copy && !copy.hidden && copy.getClientRects().length ? copy : doc.getElementById('studio-export-btn');
        target?.focus();
        target?.click();
        return;
      }
      const next = state.views[Math.max(0, Math.min(state.views.length - 1, idx + dir))];
      if (next) show(next.id, { focusTop: true });
    }

    // ── Apply a view ─────────────────────────────────────────────────────
    function clearMarks() {
      doc.querySelectorAll('[data-pux-off]').forEach(el => el.removeAttribute('data-pux-off'));
      doc.documentElement.removeAttribute('data-pux-view');
    }

    function apply() {
      const p = panel();
      if (!p || !dock()) return;
      if (!mq.matches) { clearMarks(); if (state.ui) Object.values(state.ui).forEach(n => { if (n && n.nodeType === 1) n.hidden = true; }); return; }
      state.applying = true;
      clearMarks();
      const blocks = ALL_BLOCKS().filter(available);
      state.views = viewsFor(option, blocks, workspace());
      if (!state.views.find(v => v.id === state.view)) state.view = state.views[0]?.id || '';
      const current = state.views.find(v => v.id === state.view) || { blocks: [] };
      const keep = new Set(current.blocks);
      // Tabs keep the template picker above the tabs in every view.
      if (option === 'tabs') keep.add('template');
      ALL_BLOCKS().forEach(b => { const el = nodeFor(b); if (el && !keep.has(b)) el.setAttribute('data-pux-off', ''); });
      const rootEl = p.querySelector('.studio-content-sections');
      if (rootEl && ![...keep].some(b => b.startsWith('section:'))) rootEl.setAttribute('data-pux-off', '');
      doc.documentElement.dataset.puxView = state.view;
      // The first block under the tabs / stepper / back bar drops its top hairline.
      doc.querySelectorAll('[data-pux-first]').forEach(el => el.removeAttribute('data-pux-first'));
      const firstBlock = ALL_BLOCKS().filter(b => keep.has(b) && b !== 'template' && available(b))[0];
      const firstEl = firstBlock && (firstBlock.startsWith('section:') ? rootEl : nodeFor(firstBlock));
      if (firstEl && !(option !== 'tabs' && keep.has('template'))) firstEl.setAttribute('data-pux-first', '');
      const exp = p.querySelector('[data-studio-export-section]');
      if (exp) p.style.setProperty('--pux-sticky', Math.round(exp.getBoundingClientRect().height) + 'px');
      if (state.ui) Object.values(state.ui).forEach(n => { if (n && n.nodeType === 1) n.hidden = false; });
      renderNav();
      // Every section of the view is open (focus: the one group).
      current.blocks.filter(b => b.startsWith('section:')).forEach(b => openQuiet(nodeFor(b)));
      // The Photo title is re-measured on a class change inside its block.
      const photo = nodeFor('photo');
      if (photo && keep.has('photo')) { photo.classList.toggle('pux-shown'); }
      state.applying = false;
    }

    function show(id, { focusTop = false } = {}) {
      if (!state.views.find(v => v.id === id)) return;
      state.view = id;
      apply();
      const p = panel();
      if (p) p.scrollTop = 0;
      if (option === 'focus' && id !== 'home') state.ui?.back?.querySelector('[data-pux-back]')?.focus();
      if (option === 'steps' && focusTop) state.ui?.bar?.querySelector('[aria-current="step"]')?.focus();
    }

    let queued = false;
    function queue() {
      if (queued || state.applying) return;
      queued = true;
      win.requestAnimationFrame(() => { queued = false; apply(); });
    }

    // Picking a layer (canvas or Layers panel): frameup-inspector.js marks the
    // section that holds its settings with [data-fi-active]; show that view.
    function followSelection() {
      if (!mq.matches) return;
      const marked = doc.querySelector('.panel [data-fi-active]');
      const sig = marked ? (marked.dataset.studioAccordionSection || 'photo') : '';
      if (sig === state.lastSig) return;
      state.lastSig = sig;
      if (!marked) return;
      const block = marked.dataset.studioAccordionSection ? 'section:' + marked.dataset.studioAccordionSection : 'photo';
      const id = viewForBlock(state.views, block);
      if (id && id !== state.view) {
        state.view = id;
        apply();
      }
      win.requestAnimationFrame(() => marked.scrollIntoView?.({ block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' }));
    }

    function boot() {
      if (!panel() || !dock() || !panel().querySelector('[data-studio-accordion-list]')) { win.setTimeout(boot, 120); return; }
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
      // fi-section-empty on the Photo block (template switch): only real flips.
      let photoEmpty = photo?.classList.contains('fi-section-empty');
      if (photo) new win.MutationObserver(() => { const now = photo.classList.contains('fi-section-empty'); if (now !== photoEmpty) { photoEmpty = now; queue(); } }).observe(photo, { attributes: true, attributeFilter: ['class'] });
      mq.addEventListener?.('change', queue);
      win.addEventListener('hashchange', queue);
      win.addEventListener('frameup:rendered', queue);
      doc.addEventListener('change', e => { if (e.target.closest?.('.studio-primary-controls')) queue(); }, true);
      api.ready = true;
    }

    const api = win.FrameUpPanelUX || {};
    Object.assign(api, {
      option,
      views: () => state.views.map(v => v.id),
      current: () => state.view,
      show: id => { show(id); return state.view; },
      refresh: () => { apply(); return state.views.map(v => v.id); },
    });
    win.FrameUpPanelUX = api;
    boot();
  }

  return { ...pure, install };
}));
