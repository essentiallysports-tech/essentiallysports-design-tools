/* Reels Studio shell (UX4, 2026-12-01; SIMPLE, 2026-12-01). Page behaviour for
   the fixed-height layout: the reel settings row on Review (Captions switch,
   Voice / Music / How the AI built this / More popovers), Left / Right between scenes, a plain
   progress line while the reel is made, and issues that jump to their scene.
   It reads the page through window.ReelMakerCtx (reel-maker.js) and the DOM;
   it never touches planning, sourcing, the engine or export. Layout lives in
   reel-maker.css (the "UX4" block at the end). */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);

  // What the AI is doing at each Make step, in plain words.
  const DOING = {
    'Reading your script': 'Counting your words, spotting numbers and sources.',
    'Planning the scenes': 'The AI is choosing scenes, clips and pace around your words.',
    'Recording the voice': 'An ES voice is reading your script out loud.',
    'Finding clips': 'Looking for verified official clips for each scene.',
    'Checking every scene': 'Matching each picture to its words and checking every number.',
    'Building your reel': 'Putting the scenes together.',
  };
  // SIMPLE (2026-12-01): Scene is always shown; Voice, Music, How the AI built
  // this and More open as popovers over it from one row of reel settings.
  const POPS = ['audio', 'music', 'plan', 'more'];

  function boot(ctx) {
    if (!ctx || boot.done) return;
    boot.done = true;
    const { state } = ctx;
    const pane = $('rm-pane-edit');
    const tabs = $('rm-insp-tabs');
    const lint = $('rm-lint');
    const ready = $('rm-ready');

    // ── Reel settings: one popover at a time (Voice · Music · How the AI built this · More) ──
    let opener = null;
    function showTab(name, { focus = false } = {}) {
      if (!pane || !tabs) return;
      const pop = POPS.includes(name) ? name : '';
      pane.dataset.tab = pop || 'scene';
      tabs.querySelectorAll('[data-tab]').forEach(btn => btn.setAttribute('aria-expanded', String(btn.dataset.tab === pop)));
      POPS.forEach(t => { const panel = $(`rm-itab-${t}`); if (panel) panel.hidden = t !== pop; });
      if (pop) {
        closePop();
        const panel = $(`rm-itab-${pop}`);
        const top = $('rm-insp-top');
        if (top) pane.style.setProperty('--rm-pop-top', `${top.offsetTop + top.offsetHeight + 8}px`);
        // A popover shows its sections open (their headers are the popover's own title).
        panel?.querySelectorAll('details.rm-fold').forEach(d => { d.open = true; });
        if (focus) panel?.focus({ preventScroll: true });
      }
    }
    function closeTab({ restore = true } = {}) {
      const open = pane?.dataset.tab;
      if (!open || open === 'scene') return;
      showTab('scene');
      if (restore) $(`rm-itab-${open}-tab`)?.focus({ preventScroll: true });
    }
    if (tabs) {
      tabs.addEventListener('click', event => {
        const btn = event.target.closest('[data-tab]');
        if (!btn) return;
        opener = btn;
        if (pane.dataset.tab === btn.dataset.tab) closeTab();
        else showTab(btn.dataset.tab, { focus: event.detail === 0 });
      });
    }
    pane?.addEventListener('click', event => { if (event.target.closest('[data-pop-close]')) closeTab(); });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !pane || !pane.dataset.tab || pane.dataset.tab === 'scene' || document.querySelector('dialog[open]')) return;
      if (lint && !lint.hidden) return;
      event.preventDefault();
      closeTab();
    });
    document.addEventListener('pointerdown', event => {
      if (!pane || !pane.dataset.tab || pane.dataset.tab === 'scene') return;
      if (event.target.closest('.rm-pop, #rm-insp-tabs, .es-toast, #rm-toasts, dialog')) return;
      closeTab({ restore: false });
    });

    // ── Captions On / Off (the engine reads the plan's captions flag; REELS-DESIGN adds ctx.setCaptions) ──
    const capBtn = $('rm-captions-toggle');
    const capsOn = () => !(state.plan && state.plan.captions === false);
    function paintCaptions() {
      if (!capBtn) return;
      const on = capsOn();
      capBtn.setAttribute('aria-checked', String(on));
      capBtn.title = on ? 'Captions are on. Click to turn them off.' : 'Captions are off. Click to turn them on.';
      const meta = $('rm-captions-meta');
      if (meta) meta.textContent = on ? 'On' : 'Off';
    }
    capBtn?.addEventListener('click', () => {
      if (!state.plan) return;
      const on = !capsOn();
      if (typeof ctx.setCaptions === 'function') ctx.setCaptions(on);
      state.plan.captions = on;
      if (typeof ctx.setCaptions !== 'function') ctx.rebuild?.();
      paintCaptions();
      ctx.logEvent?.('edit', { what: on ? 'captions-on' : 'captions-off' });
      ctx.toast?.(on ? 'Captions on.' : 'Captions off. Your reel exports without them.');
    });
    ctx.on('plan', paintCaptions);
    ctx.on('rebuild', paintCaptions);
    paintCaptions();

    // A new reel opens on Scene. Choosing a scene, or Swap on a card, shows the scene editor.
    ctx.on('plan', () => showTab('scene'));
    document.addEventListener('click', event => {
      const t = event.target;
      if (!t.closest) return;
      if (t.closest('#rm-scenes [data-beat-select], #rm-scenes [data-visual], [data-goto]')) {
        showTab('scene');
        closePop();
      }
      // On Export, picking a scene goes back to Review to edit it.
      if (state.step === 'export' && t.closest('#rm-scenes [data-beat-select]')) ctx.goStep('edit', { focus: false });
    }, true);

    // ── Ready to post: the details open over the inspector; Escape or a click outside closes it ──
    function closePop() {
      if (!lint || lint.hidden) return;
      lint.hidden = true;
      ready?.setAttribute('aria-expanded', 'false');
    }
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && lint && !lint.hidden && !document.querySelector('dialog[open]')) {
        closePop();
        ready?.focus();
      }
    });
    ready?.addEventListener('click', () => { if (pane?.dataset.tab && pane.dataset.tab !== 'scene') showTab('scene'); });
    document.addEventListener('pointerdown', event => {
      if (!lint || lint.hidden) return;
      if (event.target.closest('#rm-lint, #rm-ready, #rm-actions')) return;
      closePop();
    });
    // A whole issue row is a button to its scene (the "Scene N" button inside stays the keyboard path).
    $('rm-issues')?.addEventListener('click', event => {
      if (event.target.closest('button, a')) return;
      event.target.closest('.rm-issue')?.querySelector('[data-goto]')?.click();
    });
    const markIssues = () => $('rm-issues')?.querySelectorAll('.rm-issue').forEach(li => li.classList.toggle('is-go', Boolean(li.querySelector('[data-goto]'))));
    if ($('rm-issues') && window.MutationObserver) new MutationObserver(markIssues).observe($('rm-issues'), { childList: true });
    markIssues();

    // Passed checks fold into one line, so the list leads with what needs a look.
    const list = $('rm-checklist');
    let grouping = false;
    function groupChecks() {
      if (!list || grouping) return;
      const ok = [...list.children].filter(li => li.classList.contains('is-ok'));
      if (ok.length < 3) return;
      grouping = true;
      const fold = document.createElement('li');
      fold.className = 'rm-checks-ok';
      fold.innerHTML = `<details><summary>${ok.length} checks passed</summary><ul></ul></details>`;
      ok.forEach(li => fold.querySelector('ul').appendChild(li));
      list.appendChild(fold);
      grouping = false;
    }
    if (list && window.MutationObserver) new MutationObserver(groupChecks).observe(list, { childList: true });
    groupChecks();

    // ── Keyboard: Left / Right between scenes (Space plays; reel-maker.js) ───
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (state.step !== 'edit' && state.step !== 'export') return;
      if (!state.plan || state.view === 'carousel') return;
      const t = event.target;
      if (t.closest?.('input, textarea, select, [contenteditable], [role="radio"], [role="tab"], [role="slider"], [role="switch"], dialog, .rm-pop, #rm-device, #rm-transport')) return;
      const list = state.plan.beats || [];
      const at = list.findIndex(b => b.id === state.selected);
      const next = list[at + (event.key === 'ArrowRight' ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      if (state.step === 'export') ctx.goStep('edit', { focus: false });
      showTab('scene');
      ctx.selectBeat(next.id, { seek: true });
      document.querySelector(`#rm-scenes [data-beat="${CSS.escape(next.id)}"] [data-sb-face]`)?.focus({ preventScroll: true });
    });

    // ── Make: one progress line and what the AI is doing now ───────────────
    const steps = $('rm-making');
    function paintMaking() {
      const items = steps ? [...steps.querySelectorAll('.rm-making__step')] : [];
      if (!items.length) return;
      const done = items.filter(li => /is-(done|skipped)/.test(li.className)).length;
      const active = items.find(li => li.classList.contains('is-active'));
      const bar = $('rm-making-bar');
      if (bar) bar.firstElementChild.style.width = `${Math.round(((done + (active ? 0.5 : 0)) / items.length) * 100)}%`;
      const label = active?.querySelector('.rm-making__label')?.textContent.trim() || '';
      const now = $('rm-making-now');
      if (now) now.textContent = DOING[label] || '';
    }
    if (steps && window.MutationObserver) new MutationObserver(paintMaking).observe(steps, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    paintMaking();

    showTab('scene');
    window.ReelShell = { showTab };
  }

  if (window.ReelMakerCtx) boot(window.ReelMakerCtx);
  else document.addEventListener('reelmaker:ready', event => boot(event.detail.ctx), { once: true });
})();
