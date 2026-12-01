/* Reels Studio shell (UX4, 2026-12-01). Page behaviour for the fixed-height
   layout: the inspector tabs on Review, Left / Right between scenes, a plain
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
  const TABS = ['scene', 'plan', 'audio', 'more'];

  function boot(ctx) {
    if (!ctx || boot.done) return;
    boot.done = true;
    const { state } = ctx;
    const pane = $('rm-pane-edit');
    const tabs = $('rm-insp-tabs');
    const lint = $('rm-lint');
    const ready = $('rm-ready');

    // ── Inspector tabs: Scene · AI plan · Audio · More ─────────────────────
    function showTab(name, { focus = false } = {}) {
      if (!pane || !tabs || !TABS.includes(name)) return;
      pane.dataset.tab = name;
      tabs.querySelectorAll('[data-tab]').forEach(btn => {
        const on = btn.dataset.tab === name;
        btn.setAttribute('aria-selected', String(on));
        btn.tabIndex = on ? 0 : -1;
        if (on && focus) btn.focus();
      });
      TABS.forEach(t => { const panel = $(`rm-itab-${t}`); if (panel) panel.hidden = t !== name; });
    }
    if (tabs) {
      tabs.addEventListener('click', event => {
        const btn = event.target.closest('[data-tab]');
        if (btn) showTab(btn.dataset.tab);
      });
      tabs.addEventListener('keydown', event => {
        const at = TABS.indexOf(document.activeElement?.dataset?.tab);
        if (at < 0) return;
        const to = { ArrowRight: (at + 1) % TABS.length, ArrowLeft: (at + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }[event.key];
        if (to == null) return;
        event.preventDefault();
        showTab(TABS[to], { focus: true });
      });
    }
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
      if (t.closest?.('input, textarea, select, [contenteditable], [role="radio"], [role="tab"], [role="slider"], dialog, #rm-device, #rm-transport')) return;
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
