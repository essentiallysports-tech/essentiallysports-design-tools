/*
 * Generate: the Creative look (composed designs, art-directed).
 *
 *   1. POST /api/es-generate { mode: 'creative', count }: the art director's
 *      directions (one per story / idea), each with 2-3 candidate scenes.
 *   2. Here: every candidate is drawn small (frameup-compose.js) and scored by
 *      the free heuristic check (text fit, phone size, contrast).
 *   3. POST { mode: 'creative-judge' } with the small JPEGs: the vision pass
 *      picks one per direction, writes the director's note and names at most
 *      one fix, which is applied here in code. No AI key: the heuristic picks.
 *   4. Cards: big preview (click = the focus view, generate-focus.js), one badge
 *      row (layout · the judge's grade · score), the name, the story, the director's
 *      note with "What could be better" (Apply), and one labelled toolbar:
 *      Open, Try another composition, Edit, PNG, JPG.
 *   5. gen-edit (2026-12-01): "Your copy (used word for word)" (generate.html
 *      #gen-copy) is sent as copy: { headline, subhead, body } and is locked:
 *      only layouts that hold it are kept (measured here, lockedFit); a design
 *      that cannot hold it says so and is not exported. The Edit panel (card
 *      and focus view, editPanel): Edit text with a live fit meter, highlight
 *      words in team colours, the ES swipe button (the ES logo moves top-left,
 *      SM-02), Swap photo + a 3x3 crop grid with a face check, every layout
 *      that fits, and Reset to the AI version. No logo or credit controls.
 *
 * Every change to a design goes through commit(): a version in its history
 * (undo / redo / restore in the focus view), the card preview and the focus
 * view repaint, and a 'frameup:design-changed' event.
 *
 * Needs window.FrameUpGenerate (generate.html), window.FrameUpCompose and
 * window.FrameUpFocus (generate-focus.js).
 */
(function () {
  'use strict';

  const LOOK_KEY = 'frameup.generate.look.v1';
  const COUNT_KEY = 'frameup.generate.count.v1';
  const COUNTS = [1, 2, 4, 6, 8];
  const G = () => window.FrameUpGenerate;
  const C = () => window.FrameUpCompose;
  const F = () => window.FrameUpFocus;
  // gen-set: the quality gate (generate-gate.js), shared with the judge.
  const Q = () => window.FrameUpGenerateGate;
  const U = () => window.FrameUpFocus?.util;
  const svg = paths => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  // Lucide icons (ISC licence).
  const ICON = {
    shuffle: svg('<path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2"/><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"/>'),
    image: svg('<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>'),
    type: svg('<path d="M12 4v16"/><path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2"/><path d="M9 20h6"/>'),
    download: svg('<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>'),
    clapper: svg('<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'),
    check: svg('<path d="M20 6 9 17l-5-5"/>'),
    expand: svg('<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>'),
    wand: svg('<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>'),
    sparkles: svg('<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>'),
    star: svg('<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>'),
    chevron: svg('<path d="m6 9 6 6 6-6"/>'),
    pencil: svg('<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>'),
    gauge: svg('<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>'),
    reset: svg('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'),
    alert: svg('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>'),
    bulb: svg('<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>'),
  };

  let look = 'creative';
  try { look = localStorage.getItem(LOOK_KEY) === 'templates' ? 'templates' : 'creative'; } catch (error) { /* private mode */ }
  let count = 4;
  try { const saved = Number(localStorage.getItem(COUNT_KEY)); if (COUNTS.includes(saved)) count = saved; } catch (error) { /* private mode */ }
  const isOn = () => look === 'creative' && Boolean(C()) && Boolean(G());
  const state = { run: null, cards: [] };
  const registry = new Map(); // designId → card
  const esc = text => String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const money = value => `$${Number(value || 0).toFixed(value >= 0.1 ? 2 : 3)}`;
  const cleanStory = text => (U()?.cleanStory ? U().cleanStory(text) : String(text || '').replace(/^Story:\s*/i, ''));
  // How many designs this run makes: templates stop at 4 (the server cap there).
  const wanted = () => (look === 'templates' ? Math.min(count, 4) : count);
  // The cost per choice: Creative uses the assistant engine's costEstimate (the
  // same budget the server applies), shown as a range; templates one figure.
  const estLabel = n => {
    const range = U()?.estimateRange?.(n, look);
    if (range) return `${money(range.low)}–${money(range.high)}`;
    const est = U()?.estimateCost?.(n, look);
    return est != null ? money(est) : '';
  };

  // ETA (gen v4): seconds for n designs in this look, from the model and this
  // browser's past runs. A named person in the brief means photos + cut-outs.
  const people = () => Boolean(G()?.found?.()?.name);
  const etaFor = n => U()?.etaEstimate?.(U().etaHistory(), { look, count: n, people: people() }) || null;

  // ── Look switch and the number of designs (in the composer) ───────────────
  function mountSwitch() {
    const steer = document.getElementById('gen-steer');
    if (!steer || document.getElementById('gen-look')) return;
    const group = document.createElement('div');
    group.className = 'gen-steer__group gen-look';
    group.innerHTML = `
      <span class="gen-row__label" id="gen-look-label">Look</span>
      <div class="es-segmented" id="gen-look" role="radiogroup" aria-labelledby="gen-look-label" aria-describedby="gen-look-hint">
        <button class="es-segmented__item" type="button" role="radio" data-look="creative">Creative<span class="gen-look__new" aria-hidden="true">New</span></button>
        <button class="es-segmented__item" type="button" role="radio" data-look="templates">ES templates</button>
      </div>
      <span class="gen-sr" id="gen-look-hint">Creative composes new designs (cut-outs, big numbers, layered type) and an art director picks the best of 2 to 3 compositions per idea. ES templates fills the standard templates.</span>`;
    steer.prepend(group);
    const chips = [...group.querySelectorAll('[data-look]')];
    const paint = () => {
      chips.forEach(chip => {
        const on = chip.dataset.look === look;
        chip.setAttribute('aria-checked', String(on));
        chip.tabIndex = on ? 0 : -1;
      });
      document.getElementById('gen-form')?.classList.toggle('is-creative', look === 'creative');
      paintCount();
    };
    const choose = (value, focus) => {
      look = value;
      try { localStorage.setItem(LOOK_KEY, look); } catch (error) { /* private mode */ }
      paint();
      if (focus) chips.find(chip => chip.dataset.look === look)?.focus();
    };
    group.addEventListener('click', event => {
      const chip = event.target.closest('[data-look]');
      if (chip) choose(chip.dataset.look);
    });
    group.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const i = chips.findIndex(chip => chip.dataset.look === look);
      const next = chips[(i + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + chips.length) % chips.length];
      choose(next.dataset.look, true);
    });
    mountCount();
    paint();
  }

  // "Designs 1 2 4 6 8 · est. $0.14" in the composer's action bar.
  function mountCount() {
    const expect = document.getElementById('gen-expect');
    if (!expect || document.getElementById('gen-count')) return;
    expect.classList.add('gen-count-wrap');
    expect.innerHTML = `
      <span class="gen-row__label" id="gen-count-label">Designs</span>
      <div class="es-segmented gen-count" id="gen-count" role="radiogroup" aria-labelledby="gen-count-label" aria-describedby="gen-count-cost">
        ${COUNTS.map(n => `<button type="button" role="radio" class="es-segmented__item gen-count__item" data-count="${n}" aria-checked="false">${n}</button>`).join('')}
      </div>
      <span class="gen-count__cost" id="gen-count-cost" aria-live="polite"></span>`;
    const items = [...expect.querySelectorAll('[data-count]')];
    const choose = (n, focus) => {
      count = n;
      try { localStorage.setItem(COUNT_KEY, String(n)); } catch (error) { /* private mode */ }
      paintCount();
      if (focus) expect.querySelector(`[data-count="${n}"]`)?.focus();
    };
    expect.addEventListener('click', event => {
      const b = event.target.closest('[data-count]');
      if (b && !b.disabled) choose(Number(b.dataset.count));
    });
    expect.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) || !event.target.closest('[data-count]')) return;
      event.preventDefault();
      const enabled = items.filter(b => !b.disabled).map(b => Number(b.dataset.count));
      const i = enabled.indexOf(wanted());
      choose(enabled[(i + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) + enabled.length) % enabled.length], true);
    });
    // Hover / focus previews that choice's cost.
    const preview = n => {
      const est = estLabel(n);
      const cost = document.getElementById('gen-count-cost');
      const eta = etaFor(n);
      const time = eta ? U().etaLabel(eta.seconds) : '';
      if (cost && est) {
        cost.innerHTML = `<span class="gen-sr">Estimated AI cost for ${n} design${n === 1 ? '' : 's'}: </span>est. ${est}${time ? `<span class="gen-count__eta"><span class="gen-sr">, takes </span><span aria-hidden="true"> · </span>${time.replace(/^about /, '~')}</span>` : ''}<span class="gen-count__per" aria-hidden="true"> · ${look === 'creative' ? 'art-directed' : 'templates'}</span>`;
        cost.title = eta ? `${time.replace(/^a/, 'A')} for ${n} design${n === 1 ? '' : 's'}${people() ? ' with photos and cut-outs' : ''}. ${eta.learned >= 3 ? `Learned from your last ${eta.learned} runs.` : 'Gets more accurate as you run Generate.'}` : '';
      }
    };
    expect.addEventListener('pointerover', event => { const b = event.target.closest('[data-count]'); if (b && !b.disabled) preview(Number(b.dataset.count)); });
    expect.addEventListener('pointerleave', () => preview(wanted()));
    expect.addEventListener('focusin', event => { const b = event.target.closest('[data-count]'); if (b) preview(Number(b.dataset.count)); });
    expect.addEventListener('focusout', () => preview(wanted()));
    expect._preview = preview;
  }
  function paintCount() {
    const expect = document.getElementById('gen-expect');
    if (!expect?.querySelector('[data-count]')) return;
    if (!expect) return;
    const n = wanted();
    expect.querySelectorAll('[data-count]').forEach(b => {
      const value = Number(b.dataset.count);
      const off = look === 'templates' && value > 4;
      b.disabled = off;
      const eta = off ? null : etaFor(value);
      b.title = off ? 'ES templates make up to 4 designs' : `${value} design${value === 1 ? '' : 's'} · est. ${estLabel(value)}${eta ? ` · ${U().etaLabel(eta.seconds)}` : ''}`;
      b.setAttribute('aria-checked', String(value === n));
      b.tabIndex = value === n ? 0 : -1;
    });
    expect._preview?.(n);
  }

  // ── Rendering helpers ────────────────────────────────────────────────────
  async function small(scene) {
    return C().toDataUrl(scene, { width: 360, quality: 0.8 });
  }
  async function preview(card) {
    const media = card.querySelector('.gen-cc__media');
    const img = media.querySelector('img');
    const token = (card._previewToken = (card._previewToken || 0) + 1);
    media.classList.add('is-busy');
    try {
      const { dataUrl, report } = await C().toDataUrl(card._scene, { width: 720, quality: 0.9 });
      if (token !== card._previewToken) return;
      img.src = dataUrl;
      card._thumb = dataUrl;
      card._report = report;
      card.classList.remove('is-failed');
      paintWarn(card);
      paintCritique(card);
      refreshEditors(card, 'fit');
      // gen-edit: the person's locked copy must show whole (no-op without it).
      await lockedFit(card);
    } catch (error) {
      card.classList.add('is-failed');
    } finally {
      if (token === card._previewToken) {
        media.classList.remove('is-busy');
        media.classList.add('is-ready');
      }
    }
  }

  const textEl = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.textContent = text;
    return el;
  };

  function skeleton() {
    const card = document.createElement('article');
    card.className = 'gen-card gen-cc is-skeleton';
    card.setAttribute('aria-hidden', 'true');
    card.innerHTML = '<div class="gen-cc__media"></div><div class="gen-card__body"><span class="es-skeleton"></span><span class="es-skeleton"></span><span class="es-skeleton"></span></div>';
    return card;
  }

  // One toolbar: icon over a short label; the full action in the tooltip.
  const tool = (act, icon, label, tip, extra = '') => `<button class="gen-tool" type="button" data-cc="${act}" aria-label="${tip}" data-tip="${tip}" ${extra}>${icon}<span>${label}</span></button>`;

  function buildCard(dir, verdict) {
    const card = document.createElement('article');
    card.className = 'gen-card gen-cc';
    card.innerHTML = `
      <button class="gen-cc__media" type="button" data-cc="open"><img alt=""><span class="gen-cc__open" aria-hidden="true">${ICON.expand}Open</span></button>
      <div class="gen-card__body">
        <div class="gen-cc__badges">
          <span class="gen-card__type"></span>
          <span class="gen-card__guide" hidden>${ICON.check}<span class="gen-cc__grade"></span></span>
          <span class="gen-cc__score" hidden></span>
        </div>
        <div class="gen-cc__titles">
          <h3 class="gen-cc__name"></h3>
          <p class="gen-cc__story"></p>
        </div>
        <details class="gen-cc__director">
          <summary><span class="gen-cc__who">${ICON.clapper}Director</span><span class="gen-cc__lede"></span><span class="gen-cc__more" hidden></span><span class="gen-cc__chev" aria-hidden="true">${ICON.chevron}</span></summary>
          <div class="gen-cc__crit">
            <p class="gen-cc__fixed" hidden></p>
            <p class="gen-cc__note-text"></p>
            <ul class="gen-cc__good" hidden></ul>
            <div class="gen-cc__better" hidden><p class="gen-cc__eyebrow">Ideas to try</p><ul></ul></div>
            <p class="gen-cc__next" hidden></p>
          </div>
        </details>
        <p class="gen-cc__warn" hidden></p>
        <p class="gen-card__source gen-cc__source" hidden>Source: <a target="_blank" rel="noopener"></a></p>
        <div class="gen-cc__bar" role="toolbar" aria-label="Design actions">
          ${tool('open', ICON.expand, 'Open', 'Open the design to edit with AI')}
          ${tool('another', ICON.shuffle, 'Shuffle', 'Try another composition')}
          ${tool('edit', ICON.pencil, 'Edit', 'Edit text, swipe, photo, layout', 'aria-expanded="false"')}
          <span class="gen-cc__bar-sep" aria-hidden="true"></span>
          ${tool('download', ICON.download, 'PNG', 'Download PNG (1080)')}
          ${tool('jpeg', ICON.download, 'JPG', 'Download JPEG (1080)')}
        </div>
        <div class="gen-cc__panel gen-cc__edit" hidden></div>
      </div>`;
    card._dir = dir;
    card._verdict = verdict || {};
    card._index = Math.max(0, dir.candidates.findIndex(s => s.id === verdict?.best));
    card._scene = verdict?.scene || dir.candidates[card._index];
    card._designId = U()?.designIdFor ? U().designIdFor(state.run?.plan?.runId, dir.id) : `run-${dir.id}`;
    card.dataset.designId = card._designId;
    card._history = U()?.History ? new (U().History)(card._scene, 'Original') : null;
    registry.set(card._designId, card);
    // gen-brain: one critique ("what could be better") for the card, the
    // focus view and the assistant, so Apply ids match everywhere.
    const A = window.FrameUpAssistant;
    // gen v4: the server's design.review ({ autoFixed, suggestions }) wins:
    // small fixes were made while designing; only creative ideas are offered.
    card._critique = A?.reviewCritique ? A.reviewCritique(dir.critique, verdict?.critique, card._scene, verdict?.review, dir.review) : A?.designCritique ? A.designCritique(dir.critique, verdict?.critique, card._scene) : null;
    // The assistant changes this design only through C's commit() (one history).
    A?.register?.(card._designId, { getScene: () => card._scene, setScene: (scene, meta) => design(card._designId)?.setScene(scene, meta), runId: state.run?.plan?.runId || '', critique: card._critique });
    fill(card);
    return card;
  }

  function fill(card) {
    const dir = card._dir;
    const scene = card._scene;
    const layout = scene.archetypeName || dir.archetypeName;
    const typeEl = card.querySelector('.gen-card__type');
    typeEl.textContent = layout;
    typeEl.title = layout; // the badge shortens with an ellipsis on narrow cards
    const nameEl = card.querySelector('.gen-cc__name');
    nameEl.textContent = dir.name || dir.archetypeName;
    nameEl.title = nameEl.textContent;
    const story = cleanStory(dir.storyText);
    const storyEl = card.querySelector('.gen-cc__story');
    storyEl.textContent = story;
    storyEl.hidden = !story;
    storyEl.title = story;
    // gen-set: the badge is the art director's grade (Strong 4+, Good 3.5+,
    // Below the bar), never a fixed "On-brand". No judge score: no badge.
    const guide = card.querySelector('.gen-card__guide');
    const quality = card._verdict.quality || null;
    guide.hidden = !quality?.label;
    guide.dataset.tier = quality?.tier || '';
    card.querySelector('.gen-cc__grade').textContent = quality?.label || '';
    guide.title = quality?.label ? `Art director's grade: ${Number(quality.total).toFixed(1)} of 5${quality.board != null ? `, ${quality.board} of 5 next to real ES posts` : ''}` : '';
    const score = card.querySelector('.gen-cc__score');
    const total = scoreOf(card)?.total;
    // gen-edit: say which check scored it. "AI judge" = the vision art director
    // ran; "Quick check" = only the free layout check (it starts at 4.4 and
    // cannot see cut faces or wrong words), never shown as an AI grade.
    const judged = card._verdict.source === 'vision';
    score.hidden = !total;
    score.dataset.kind = judged ? 'judge' : 'quick';
    score.innerHTML = total ? `${judged ? ICON.star : ICON.gauge}<span class="gen-cc__score-kind">${judged ? 'AI judge' : 'Quick check'}</span><span>${Number(total).toFixed(1)}</span><span class="gen-cc__of">/5</span>` : '';
    score.title = judged ? 'Scored by the AI art director (vision), out of 5' : 'Quick check only (no AI judge ran): text fit, phone size and contrast, out of 5';
    score.setAttribute('aria-label', total ? `${judged ? 'AI judge score' : 'Quick check score, no AI judge'}: ${Number(total).toFixed(1)} of 5` : '');
    const cited = (dir.cited || []).find(c => /^https?:\/\//.test(c.url));
    const source = card.querySelector('.gen-cc__source');
    source.hidden = !cited;
    if (cited) {
      const a = source.querySelector('a');
      a.href = cited.url;
      a.textContent = cited.title || cited.url;
    }
    card.querySelector('[data-cc="another"]').disabled = dir.candidates.length < 2;
    const label = `${layout}: ${C().editableText(scene).map(t => t.text).join(' · ')}`;
    card.querySelector('img').alt = label;
    const media = card.querySelector('.gen-cc__media');
    media.setAttribute('aria-label', `Open ${dir.name || layout} to edit`);
    // The card shows the whole design at any size (4:5, 9:16, 1:1).
    media.style.aspectRatio = `${scene.size?.w || 1080} / ${scene.size?.h || 1350}`;
    paintCritique(card);
  }

  function scoreOf(card) {
    const s = card._verdict.scores?.[card._scene.id];
    if (!s) return null;
    const parts = {};
    ['hierarchy', 'focal', 'readability', 'brand', 'originality'].forEach(k => { if (Number.isFinite(Number(s[k]))) parts[k] = Number(s[k]); });
    return { total: s.total, parts: Object.keys(parts).length ? parts : null, source: card._verdict.source };
  }
  const noteOf = card => {
    const scene = card._scene;
    // The judge's in-code fix is listed under "Fixed while designing" instead.
    return String(card._verdict.note || card._dir.note || '').trim() || (scene.fixApplied && !card._critique ? `Fix applied: ${scene.fixApplied.replace(/-/g, ' ')}.` : '');
  };
  // card._critique is gen-brain's merged critique (director + judge, ids i1..),
  // the same object the assistant holds, so Apply ids match on both sides.
  const critiqueOf = card => {
    const crit = U()?.critiqueFor ? U().critiqueFor({ verdict: { ...card._verdict, critique: card._critique || card._verdict.critique }, dir: card._dir, scene: card._scene, report: card._report }) : { source: 'quick', strengths: [], improvements: [], nextTime: '' };
    return { ...crit, autoFixed: card._critique?.autoFixed || [] };
  };
  // A fix the composer can apply here, free: { op:'fix', name } (gen-brain) or
  // a bare { op:'<fix>' } (the quick check).
  const localFix = fix => { const name = fix?.op === 'fix' ? fix.name : fix?.op; return name && C()?.FIXES?.includes(name) ? name : ''; };

  // The director's note, collapsed to one line; open: what works, what could
  // be better (each with Apply), and the lesson for next time.
  function paintCritique(card) {
    const note = noteOf(card);
    const crit = critiqueOf(card);
    const fixed = window.FrameUpAssistant?.fixedLine ? window.FrameUpAssistant.fixedLine(crit.autoFixed) : '';
    card.querySelector('.gen-cc__lede').textContent = note || (crit.improvements[0]?.text ?? (fixed ? `Fixed while designing: ${fixed}` : 'No notes on this version.'));
    const fixedEl = card.querySelector('.gen-cc__fixed');
    fixedEl.hidden = !fixed;
    fixedEl.innerHTML = fixed ? `${ICON.check}<span><b>Fixed while designing:</b> ${G().esc(fixed)}</span>` : '';
    card.querySelector('.gen-cc__note-text').textContent = note;
    card.querySelector('.gen-cc__note-text').hidden = !note;
    const more = card.querySelector('.gen-cc__more');
    const toImprove = crit.improvements.filter(i => !isApplied(card, i.id)).length;
    more.hidden = !toImprove;
    more.textContent = toImprove ? `${toImprove} idea${toImprove === 1 ? '' : 's'}` : '';
    const good = card.querySelector('.gen-cc__good');
    good.hidden = !crit.strengths.length;
    good.innerHTML = crit.strengths.map(s => `<li>${ICON.check}<span>${G().esc(s)}</span></li>`).join('');
    const better = card.querySelector('.gen-cc__better');
    better.hidden = !crit.improvements.length;
    better.querySelector('.gen-cc__eyebrow').textContent = 'Ideas to try';
    const viaAssistant = typeof window.FrameUpAssistant?.applyImprovement === 'function';
    better.querySelector('ul').innerHTML = crit.improvements.map(i => {
      const local = localFix(i.fix);
      const button = viaAssistant || local
        ? `<button class="gen-cc__apply" type="button" data-cc="apply" data-id="${G().esc(i.id)}" title="${viaAssistant ? 'The AI assistant makes this change' : 'Apply the fix'}">${ICON.wand}Apply</button>`
        : `<button class="gen-cc__apply" type="button" data-cc="ask" data-id="${G().esc(i.id)}" title="Open the design and ask the AI assistant">${ICON.sparkles}Ask AI</button>`;
      const done = isApplied(card, i.id) ? `<span class="gen-cc__applied">${ICON.check}Applied</span>` : '';
      return `<li${done ? ' class="is-applied"' : ''}><span>${G().esc(i.text)}</span>${done || button}</li>`;
    }).join('');
    const next = card.querySelector('.gen-cc__next');
    next.hidden = !crit.nextTime;
    next.innerHTML = crit.nextTime ? `${ICON.bulb}<span><b>Next time</b> ${G().esc(crit.nextTime)}</span>` : '';
    const details = card.querySelector('.gen-cc__director');
    details.hidden = !note && !crit.improvements.length && !crit.strengths.length && !fixed;
  }

  // ── Every change goes through here ───────────────────────────────────────
  const LABELS = { another: 'Another composition', photo: 'Swapped photo', text: 'Edited text', size: 'Changed size', fix: 'Applied fix', assistant: 'AI assistant', undo: 'Undo', redo: 'Redo', restore: 'Restored', edit: 'Edit' };
  async function commit(card, scene, { label = '', source = 'edit', record = true, coalesce = false } = {}) {
    if (!scene || !Array.isArray(scene.layers)) return false;
    card._scene = scene;
    if (record && card._history) card._history.push(scene, label || LABELS[source] || 'Edit', source, { coalesce });
    fill(card);
    // A text edit keeps the field being typed in; anything else repaints the Edit panels.
    refreshEditors(card, source === 'text' ? 'fit' : 'all');
    const done = preview(card);
    F()?.refresh?.(card._designId, { parts: source === 'text' ? 'text' : 'all' });
    document.dispatchEvent(new CustomEvent('frameup:design-changed', { detail: { designId: card._designId, scene, label: label || LABELS[source] || 'Edit', source, origin: 'generate' } }));
    await done;
    return true;
  }

  // Numbers stay facts: a typed digit that is not on the design is refused.
  function digitError(card, value) {
    const first = card._history?.entries?.[0]?.scene || card._scene;
    const facts = new Set([first, card._scene].flatMap(s => s.layers).flatMap(l => String(`${l.text || ''} ${l.value || ''} ${l.label || ''}`).replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []));
    (card._scene.facts || []).forEach(f => String(f.text || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/g)?.forEach(d => facts.add(d)));
    const stray = (String(value).replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []).filter(d => !facts.has(d));
    return stray.length ? `Numbers must come from the brief (${stray.join(', ')} is not).` : '';
  }

  // An applied improvement shows "Applied" (not a second Apply) while the
  // version it made is current or behind the current one; undo brings Apply back.
  function isApplied(card, id) {
    const h = card._history;
    const entry = card._applied?.get(id);
    if (!h || !entry) return false;
    const at = h.entries.indexOf(entry);
    return at > 0 && at <= h.index;
  }
  function markApplied(card, id) {
    const h = card._history;
    if (!h) return;
    (card._applied ||= new Map()).set(id, h.entries[h.index]);
    paintCritique(card);
    F()?.refresh?.(card._designId, { parts: 'all' });
  }

  async function applyImprovement(card, id) {
    const crit = critiqueOf(card);
    const item = crit.improvements.find(i => i.id === id);
    if (!item) return false;
    if (typeof window.FrameUpAssistant?.applyImprovement === 'function') {
      try {
        // The assistant changes the design through design(id).setScene, so the
        // version lands in this card's History once.
        const res = await window.FrameUpAssistant.applyImprovement(card._designId, id);
        if (res?.ok !== false) {
          G().track('fix_applied', { runId: state.run?.plan?.runId, directionId: card._dir.id, payload: { id, text: item.text, via: 'assistant', cost: res?.cost || 0 } });
          markApplied(card, id);
          return true;
        }
        if (!localFix(item.fix)) { G().setNotice('Could not apply that', ` ${res?.reply || 'The assistant could not make that change.'}`); return false; }
      } catch (error) {
        if (!localFix(item.fix)) { G().setNotice('Could not apply that', ` ${error?.message || 'The assistant did not answer.'}`); return false; }
      }
    }
    const name = localFix(item.fix);
    if (name) {
      await commit(card, C().applyFix(card._scene, name), { label: `Fix: ${item.text}`, source: 'fix' });
      G().track('fix_applied', { runId: state.run?.plan?.runId, directionId: card._dir.id, payload: { id, text: item.text, fix: name, via: 'local' } });
      markApplied(card, id);
      return true;
    }
    return false;
  }

  // The facts a version may show: the scene's, the direction's input, and every
  // digit already on the original (so a checked edit is never refused for them).
  function factsFor(card) {
    const first = card._history?.entries?.[0]?.scene || card._scene;
    const onDesign = first.layers.map(l => `${l.prefix || ''}${l.value || ''}${l.suffix || ''} ${l.label || ''} ${l.text || ''}`).join(' ');
    return [...(card._scene.facts || []), ...(card._dir.input?.facts || []), { id: 'on-design', text: onDesign }];
  }
  // Composer input for a rebuild: the server's input for this direction, with
  // the current version's copy, photo and palette when they were edited.
  function inputFor(card) {
    const base0 = card._scene.input || card._dir.input || null;
    if (!base0) return null;
    // gen-edit: the swipe button and the highlight words come along on every rebuild.
    const base = { ...base0, swipe: Boolean(card._scene.swipe), highlight: highlightOf(card._scene).words.length ? highlightOf(card._scene).words : (base0.highlight || []) };
    const A = window.FrameUpAssistant;
    const first = card._history?.entries?.[0]?.scene;
    if (!A?.inputsFromScene || !first || JSON.stringify(first) === JSON.stringify(card._scene)) return base;
    const was = A.inputsFromScene(first);
    const now = A.inputsFromScene(card._scene);
    const out = { ...base };
    ['kicker', 'headline', 'body', 'name'].forEach(k => { if (now[k] !== was[k]) out[k] = now[k]; });
    if (now.photo?.src && now.photo.src !== was.photo?.src) out.photo = now.photo;
    if (now.cutout?.src !== was.cutout?.src) out.cutout = now.cutout;
    if (JSON.stringify(now.palette) !== JSON.stringify(was.palette)) out.palette = now.palette;
    return out;
  }

  // The design as the focus view and the assistant see it.
  function design(designId) {
    const card = registry.get(designId);
    if (!card || !card.isConnected) return null;
    return {
      designId,
      runId: state.run?.plan?.runId || '',
      card,
      title: card._dir.name || card._dir.archetypeName,
      layout: card._scene.archetypeName || card._dir.archetypeName,
      note: noteOf(card),
      source: (card._dir.cited || []).find(c => /^https?:\/\//.test(c.url)) || null,
      history: card._history,
      thumb: () => card._thumb || card.querySelector('.gen-cc__media img')?.src || '',
      getScene: () => card._scene,
      // The assistant (and anything else) sets a new scene here; it is checked
      // against the ES gate first, so a patch can never break the guidelines.
      setScene: (scene, meta = {}) => {
        const checked = C().checkScene?.(scene, { facts: factsFor(card) });
        if (checked && !checked.ok) throw new Error(checked.errors?.[0]?.msg || 'That change breaks the ES guidelines.');
        return commit(card, checked?.scene || scene, { label: meta.label || 'AI assistant', source: meta.source || 'assistant' });
      },
      critique: () => critiqueOf(card),
      score: () => scoreOf(card),
      photos: () => card._dir.photos || [],
      checkDigits: value => digitError(card, value),
      setText: (index, text) => checkedCommit(card, C().setText(card._scene, index, text), { label: 'Edited text', source: 'text', coalesce: true }),
      swapPhoto: index => {
        const photo = card._dir.photos?.[index];
        if (!photo) return false;
        return checkedCommit(card, C().swapPhoto(card._scene, { from: C().mainPhoto(card._scene), to: photo.src, cutout: photo.cutout || '', photo }), { label: 'Swapped photo', source: 'photo' });
      },
      resize: key => {
        // Built from its inputs when the server sends them (plan.directions[].input),
        // with this version's edits on top (text, photo, palette: the assistant
        // engine reads them off the scene); otherwise reframed.
        const input = inputFor(card);
        let next = null;
        try { next = input && C().build && C().fits?.(card._scene.archetype, { ...input, size: key }) !== false ? C().build(card._scene.archetype, { ...input, size: key }, card._scene.variant || 0) : U().reframe(card._scene, key); } catch (error) { next = null; }
        if (!next) { try { next = U().reframe(card._scene, key); } catch (error) { next = null; } }
        if (!next) return false;
        next = withEdits(card, next);
        if (!next) return false;
        const checked = C().checkScene?.(next, { facts: factsFor(card) });
        if (checked && !checked.ok) return false;
        const names = { portrait: '4:5 · 1080 × 1350', story: '9:16 · 1080 × 1920', square: '1:1 · 1080 × 1080' };
        commit(card, checked?.scene || next, { label: `Size ${names[key] || key}`, source: 'size' });
        return true;
      },
      undo: () => (card._history?.canUndo ? commit(card, card._history.undo(), { record: false, source: 'undo' }) : false),
      redo: () => (card._history?.canRedo ? commit(card, card._history.redo(), { record: false, source: 'redo' }) : false),
      restore: i => (card._history ? commit(card, card._history.restore(i), { record: false, source: 'restore' }) : false),
      applyImprovement: id => applyImprovement(card, id),
      isApplied: id => isApplied(card, id),
      export: type => exportCard(card, type),
      // gen-edit: the per-design Edit panel (the focus view mounts the same one).
      mountEdit: host => mountEdit(card, host),
      noFit: () => card._noFit || '',
    };
  }
  const designs = () => state.cards.filter(c => c.isConnected).map(c => design(c._designId)).filter(Boolean);

  // The assistant's own changes (when it does not go through setScene).
  document.addEventListener('frameup:design-changed', event => {
    const d = event.detail || {};
    if (d.origin === 'generate') return;
    const card = registry.get(d.designId);
    if (!card) return;
    if (d.scene && Array.isArray(d.scene.layers)) commit(card, d.scene, { label: d.label || 'AI assistant', source: 'assistant' });
    else { fill(card); preview(card); F()?.refresh?.(card._designId); }
  });

  function openFocus(card, tab = '') {
    if (!F()?.open) return;
    F().open(card._designId, { tab, opener: card.querySelector('.gen-cc__media') });
  }

  // ── The run ──────────────────────────────────────────────────────────────
  // Errors we catch but still want to see (Dashboard → Errors).
  function report(error, where) {
    try { window.FrameUpErrors?.report?.(error, { area: 'generate', where }); } catch (e) { /* never break the run */ }
    try { console.error(`[generate:${where}]`, error); } catch (e) { /* noop */ }
  }
  // ── Variety: what this browser was just shown (last 3 runs, 12 looks) ─────
  // A per-viewer convenience next to the server's own history (it logs every
  // run's looks); the server validates and caps what is sent.
  const LOOKS_KEY = 'frameup.generate.recentLooks.v1';
  function recentLooks() {
    try {
      const runs = JSON.parse(localStorage.getItem(LOOKS_KEY) || '[]');
      return (Array.isArray(runs) ? runs : []).slice(0, 3).flatMap(r => (Array.isArray(r?.looks) ? r.looks : []))
        .filter(l => l && typeof l.archetype === 'string').slice(0, 12).map(l => ({ archetype: l.archetype, tone: String(l.tone || '') }));
    } catch (error) { return []; }
  }
  function rememberLooks(looks) {
    if (!Array.isArray(looks) || !looks.length) return;
    try {
      const runs = JSON.parse(localStorage.getItem(LOOKS_KEY) || '[]');
      const next = [{ at: Date.now(), looks: looks.slice(0, 8).map(l => ({ archetype: String(l.archetype || ''), tone: String(l.tone || '') })) }, ...(Array.isArray(runs) ? runs : [])].slice(0, 3);
      localStorage.setItem(LOOKS_KEY, JSON.stringify(next));
    } catch (error) { /* storage blocked: the server history still works */ }
  }
  const runNonce = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  // gen-edit: the person's own copy from generate.html #gen-copy (null when empty).
  function yourCopy() {
    const val = id => String(document.getElementById(id)?.value || '').replace(/\s+/g, ' ').trim();
    const copy = { headline: val('gen-copy-headline'), subhead: val('gen-copy-subhead'), body: val('gen-copy-body') };
    return copy.headline || copy.subhead || copy.body ? copy : null;
  }
  function paintCopyState() {
    const copy = yourCopy();
    const el = document.getElementById('gen-copy-state');
    if (el) el.textContent = copy ? `Locked: ${['headline', 'subhead', 'body'].filter(k => copy[k]).join(', ')}` : 'Optional';
    document.getElementById('gen-copy')?.classList.toggle('is-set', Boolean(copy));
  }
  document.addEventListener('input', event => { if (event.target.closest?.('#gen-copy')) paintCopyState(); });

  async function run(brief) {
    const g = G();
    if (!g || g.isBusy()) return;
    const { els } = g;
    const n = wanted();
    const runStarted = Date.now();
    g.setBusy(true);
    g.setNotice('');
    els.empty.hidden = true;
    els.research.hidden = true;
    F()?.close?.();
    document.getElementById('gen-setbar')?.setAttribute('hidden', '');
    els.grid.replaceChildren(...Array.from({ length: n }, skeleton));
    els.grid.setAttribute('aria-busy', 'true');
    const withPeople = people();
    const eta = U()?.etaEstimate?.(U().etaHistory(), { look: 'creative', count: n, people: withPeople });
    const progress = g.startProgress(['Reading ES coverage', 'Art director planning', 'Composing candidates', 'Art director judging'], [2400, 9000], { eta: eta?.seconds || 0 });
    // The editor frame records exports in the Gallery; load it while we work.
    g.renderer?.().catch(() => {});
    let rendered = false;
    try {
      // Variety: every Generate / Try again is a fresh plan (no plan cache), seeded
      // by a nonce, told what this browser was just shown.
      // gen-edit: "Your copy (used word for word)": locked on every design.
      const copy = yourCopy();
      const plan = await g.callApi('/api/es-generate', { mode: 'creative', brief, count: n, steer: g.steer(), fresh: true, nonce: runNonce(), recent: recentLooks(), ...(copy ? { copy } : {}) });
      try { rememberLooks(plan?.looks || (plan?.directions || []).map(d => ({ archetype: d.archetype, tone: d.tone || '' }))); } catch (error) { /* history is optional */ }
      if (!plan?.directions?.length) {
        progress.stop();
        els.grid.replaceChildren();
        // Never leave someone empty-handed: Generate falls back to ES templates.
        return 'fallback';
      }
      // Imagery v3: cut out the hero subject(s) in the browser before composing.
      try { await addCutouts(plan); } catch (error) { report(error, 'creative-cutouts'); }
      progress.designing?.();
      // Every candidate small, with the free check.
      const sets = [];
      const heuristics = {};
      for (const dir of plan.directions) {
        const items = [];
        // gen-type (LANE 1): a candidate whose text does not fit its box is
        // held back (scoreReport.blocked); no line is ever dropped to make it fit.
        const kept = [];
        const blocked = [];
        for (const scene of dir.candidates) {
          const { dataUrl, report } = await small(scene);
          if (report.heuristic?.blocked) { blocked.push(scene); continue; }
          kept.push(scene);
          heuristics[scene.id] = { score: report.heuristic.score, fix: report.heuristic.fix };
          items.push({ id: scene.id, image: dataUrl });
        }
        // gen-edit: with the person's locked copy a design whose every candidate
        // overflows still gets its card: lockedFit tries the layouts that hold the
        // words, and when none does the card says so (download refused).
        if (!kept.length && blocked.length && plan.copy) { kept.push(blocked[0]); dir.copyBlocked = true; heuristics[blocked[0].id] = { score: 1, fix: '' }; }
        dir.candidates = kept;
        if (items.length) sets.push({ direction: dir.id, archetype: dir.archetype, headline: dir.headline || '', pictured: picturedOf(dir), items });
      }
      plan.directions = plan.directions.filter(dir => dir.candidates.length);
      if (!plan.directions.length) {
        progress.stop();
        els.grid.replaceChildren();
        return 'fallback';
      }
      let judged = { directions: [], cost: 0, source: 'heuristic' };
      try {
        judged = await g.callApi('/api/es-generate', { mode: 'creative-judge', brief, runId: plan.runId, sport: plan.read?.sport || '', sets, heuristics, spent: plan.cost?.total || 0, people: (plan.read?.people || []).slice(0, 8), setHeadlines: plan.directions.map(d => d.headline || '').filter(Boolean) });
      } catch (error) { /* the heuristic picks below */ }
      state.run = { brief, plan, judged };
      registry.clear();
      // gen4-quality: design-time repairs. The judge's repairable issues (and,
      // in free mode, the quick check's fix) are applied here in code before
      // anyone sees the design, then the repaired picks get ONE second look.
      const repaired = await repairPicks({ plan, judged, heuristics, brief, started: runStarted });
      // gen-final (2026-12-02): fewer than asked passed the bar (live: 2 of 4):
      // ONE refill round from the plan's reserve (new looks, photo matching
      // headline, composed by the server at no AI cost), judged once.
      let refill = { ran: false, reason: '', picks: [] };
      if (judged.source === 'vision' && Q()?.refillNeed && Q().refillNeed(repaired, n) > 0) {
        try { refill = await refillRound({ plan, judged, heuristics, brief, need: Q().refillNeed(repaired, n), started: runStarted, taken: repaired.map(p => p.scene?.archetype || p.dir.archetype), passingHeads: repaired.filter(p => !p.quality?.weak).map(p => headOf(p.scene, p.dir)) }); } catch (error) { report(error, 'creative-refill'); }
      }
      // gen-set: the quality gate. Weak designs (after their one extra pass)
      // are held back, collapsed under "Below the bar"; a set that is all weak
      // shows its best few, labelled honestly. gen-final: below-the-bar designs
      // show only when the refill could not reach the count.
      const gated = judged.source === 'vision' && Q()?.withRefill ? Q().withRefill(repaired, refill.picks || [], { want: n, ran: refill.ran, reason: refill.reason })
        : judged.source === 'vision' && Q()?.gate ? Q().gate(repaired) : { shown: repaired, below: [], note: '' };
      const toCard = ({ dir, verdict, best, scene, applied }) => {
        // Contract (gen4): design.review = { autoFixed, suggestions }; suggestions are creative only.
        const review = { autoFixed: [...new Set([...(dir.review?.autoFixed || []), ...applied.map(a => repairLabel(a))])], suggestions: (verdict.review?.suggestions || dir.review?.suggestions || []).slice(0, 2) };
        dir.review = review;
        const critique = { strengths: verdict.critique?.strengths || [], improvements: review.suggestions.map((text, i) => ({ id: `j${i + 1}`, text, fix: { op: 'assist', instruction: text }, source: 'judge' })), nextTime: verdict.critique?.nextTime || '' };
        const card = buildCard(dir, { ...verdict, critique, best: best.id, scene, source: judged.source, scores: verdict.scores || Object.fromEntries(dir.candidates.map(s => [s.id, { total: heuristics[s.id]?.score }])) });
        card._review = review;
        return card;
      };
      const cards = gated.shown.map(toCard);
      const held = gated.below.map(toCard);
      state.cards = cards;
      els.grid.replaceChildren(...cards);
      if (held.length) {
        const box = document.createElement('details');
        box.className = 'gen-cc__dropped gen-cc__below';
        box.append(textEl('summary', '', `${held.length} design${held.length === 1 ? '' : 's'} below the bar (art director score under 3.5)`));
        const inner = document.createElement('div');
        inner.className = 'gen-cc__below-grid';
        inner.append(...held);
        box.append(inner);
        els.grid.append(box);
      }
      // From here the designs are on screen: a later step failing must never
      // wipe them or switch Generate to the template flow (it used to: four
      // designs appeared, then the page fell back to "Directions first").
      rendered = true;
      for (const card of [...cards, ...held]) { try { await preview(card); } catch (error) { report(error, 'creative-preview'); } }
      const seconds = progress.stop();
      // Learn this browser's real run time for the next estimate (cached runs say little).
      if (!plan.cached) { try { U()?.etaSave?.({ look: 'creative', count: n, people: withPeople, s: seconds }); paintCount(); } catch (error) { /* optional */ } }
      try { g.rememberBrief?.(brief); } catch (error) { report(error, 'creative-remember'); }
      try { window.FrameUpPosted?.markGenerateRun?.({ count: cards.length, format: 'creative' }); } catch (error) { report(error, 'creative-posted'); }
      const cost = (plan.cost?.total || 0) + (judged.cost || 0);
      const composed = plan.directions.reduce((k, d) => k + d.candidates.length, 0);
      // gen-set: why fewer: the plan's note ("3 strong designs; a 4th would repeat one") or the gate's.
      const why = [cards.length >= n ? '' : plan.note, gated.note].filter(Boolean).join(' ');
      const fewer = cards.length < n || why ? ` <span class="gen-summary__muted">(${why ? esc(why) : `asked for ${n}; the brief had ${cards.length} strong idea${cards.length === 1 ? '' : 's'}`})</span>` : '';
      g.setSummary(`<span class="gen-mode is-ai">Creative</span><span class="gen-mode">${judged.source === 'vision' ? 'Art director · vision' : 'Quick check (no AI judge)'}</span>${plan.copy ? '<span class="gen-mode">Your copy, word for word</span>' : ''}<span><strong>${cards.length} design${cards.length === 1 ? '' : 's'}</strong> from ${composed} compositions · ${Math.max(1, Math.round(seconds))}s · ${plan.cached ? 'cached' : money(cost)}${fewer}</span><span class="gen-summary__hint">Click a design to open it</span>`);
      try { renderDropped(plan); } catch (error) { report(error, 'creative-dropped'); }
      try { if (plan.research?.articles) g.showResearch(plan.research.articles); } catch (error) { report(error, 'creative-research'); }
      try { g.track('directions_shown', { runId: plan.runId, payload: { look: 'creative', event: 'generate_run', designs: cards.length, asked: n, cost, judge: judged.source, looks: (plan.looks || []).slice(0, 8) } }); } catch (error) { /* tracking never matters */ }
    } catch (error) {
      progress.stop();
      // A limit or switched-off reply is the person's own state, not a bug:
      // it is shown, never logged as an error.
      const limited = error?.status === 429 || error?.status === 503 || /limit|budget|switched off/i.test(String(error?.message || ''));
      if (!limited) report(error, rendered ? 'creative-after-render' : 'creative-run');
      if (rendered) {
        // Designs are already showing: keep them, never fall back.
        g.setNotice('Some finishing touches did not load', ' Your designs are ready below.');
        return;
      }
      els.grid.replaceChildren();
      // A server timeout is not "Creative can't do this brief": say so and offer
      // a retry, instead of silently switching to the ES template flow.
      if (/\(504\)|timed? ?out|timeout/i.test(String(error?.message || '')) || error?.status === 504) {
        els.empty.hidden = false;
        g.setNotice('That took too long', ' The art director ran out of time on this brief. Try again: the second run is usually faster (photos are cached).', '', { label: 'Try again', run: () => run(brief) });
        return 'stop';
      }
      // A limit or switched-off reply is shown as is; any other failure falls
      // back to ES templates so Generate always produces something.
      if (limited) {
        els.empty.hidden = false;
        g.setNotice('Could not compose designs', ` ${error.message || 'Something went wrong.'} Your brief is still here.`, '', { label: 'Try again', run: () => run(brief) });
        return 'stop';
      }
      return 'fallback';
    } finally {
      els.grid.removeAttribute('aria-busy');
      g.setBusy(false);
      g.restoreFocus(els.grid.querySelector('.gen-cc .gen-cc__media') || els.submit);
    }
  }

  // ── Imagery v3: cut-outs the plan asked for (plan.imagery.cutoutPlan) ──────
  // Made here because only the browser can keep the photo's original pixels
  // (FrameUpAssets: AI mask, alignment checks, shared store so the next run gets
  // them at $0). Each direction of that person without a cut-out is rebuilt from
  // its input with the cut-out, through the same ES gate as the server. Photo /
  // cut-out preparation only: archetypes and layout are the composer's.
  // Without a server plan: each named person's lead photo (one per person, 3 at
  // most), never a team, crowd, venue or object photo, never one already cut out.
  function cutoutPlanFrom(plan) {
    const out = [];
    (plan?.directions || []).forEach(dir => {
      const photo = dir.photo;
      const person = photo?.person || '';
      const kind = String(dir.input?.photo?.kind || '');
      if (!person || !photo?.src || dir.input?.cutout || ['crowd', 'venue', 'object'].includes(kind)) return;
      if ((plan.read?.teams || []).some(t => t.name === person)) return;
      if (out.some(item => item.person === person) || out.length >= 3) return;
      const match = String(photo.src).match(/[?&]image=([^&]+)/);
      const sourceUrl = match ? decodeURIComponent(match[1]) : (/^https:\/\//.test(photo.src) ? photo.src : '');
      if (sourceUrl) out.push({ fromPhoto: photo.src, sourceUrl, person });
    });
    return out;
  }

  async function addCutouts(plan) {
    const items = plan?.imagery?.cutoutPlan?.length ? plan.imagery.cutoutPlan : cutoutPlanFrom(plan);
    const A = window.FrameUpAssets;
    if (!items.length || !A?.prepareCutouts || !C()?.candidates) return;
    let made;
    try { made = await A.prepareCutouts(items, { max: 3 }); } catch (error) { report(error, 'creative-cutouts'); return; }
    if (!made) return;
    plan.imagery = plan.imagery || {};
    plan.imagery.cutoutCost = made.cost || 0;
    if (plan.cost) plan.cost.total = Number(((plan.cost.total || 0) + (made.cost || 0)).toFixed(5));
    if (!made.cutouts?.length) return;
    const contract = made.cutouts.map(({ url, width, height, person, fromPhoto }) => ({ url, src: url, width, height, person, fromPhoto }));
    plan.directions.forEach(dir => {
      const person = dir.photo?.person || dir.input?.name || '';
      const mine = contract.filter(c => c.person && c.person === person);
      (dir.photos || []).forEach(p => { const hit = contract.find(c => c.fromPhoto === p.src); if (hit && !p.cutout) p.cutout = hit.url; });
      if (!mine.length || !dir.input || dir.input.cutout) return;
      const cut = mine.find(c => c.fromPhoto === dir.photo?.src) || mine[0];
      const input = { ...dir.input, cutout: { src: cut.url }, cutouts: mine };
      let rebuilt = [];
      try {
        rebuilt = C().candidates(dir.archetype, input, Math.max(2, dir.candidates.length))
          .filter(scene => C().checkScene(scene, { facts: input.facts }).ok)
          // gen-edit: a cut-out version keeps the person's locked copy too.
          .filter(scene => !plan.copy || !C().edit || C().edit.copyHeld(scene, plan.copy).ok);
      } catch (error) { rebuilt = []; }
      dir.input = input;
      if (!rebuilt.some(scene => scene.layers?.some(l => l.type === 'cutout'))) return;
      const was = dir.candidates[0] || {};
      dir.candidates = rebuilt.map((scene, i) => {
        const checked = C().checkScene(scene, { facts: input.facts });
        return Object.assign(scene, { id: `${dir.id}c${i + 1}`, ...(was.extra ? { extra: was.extra } : {}), guideline: { ok: true, fixes: (checked.fixes || []).map(({ rule, what }) => ({ rule, what })), version: was.guideline?.version } });
      });
      dir.cutout = { src: cut.url };
    });
  }

  // ── gen4-quality: repairs while designing ────────────────────────────────
  // One plain line per repair for "Fixed while designing: ...".
  const REPAIR_LABELS = {
    'drop-image': 'removed a weak photo', 'swap-photo': 'swapped in a better photo', 'use-cutout': 'brought in the player cut-out', 'use-photo': 'brought in a photo of the person',
    'remove-tag': 'removed a sport tag', headline: 'fixed the headline', label: 'fixed a stat label', 'drop-stat': 'removed a number that was not a stat',
    'flip-tone': 'changed the tone for variety', 'bigger-headline': 'made the headline bigger', 'bigger-number': 'made the number bigger', 'more-contrast': 'raised the contrast',
    'darker-mist': 'deepened the shade behind the text', 'brighten-photo': 'brightened the photo', 'darken-photo': 'darkened the photo', 'move-headline-up': 'moved the headline up',
    'less-clutter': 'removed clutter', 'shorter-headline': 'tightened the headline', 'swap-palette': 'flipped the palette', 'more-depth': 'added depth', 'add-scrim': 'added a shade behind the text',
  };
  const repairLabel = a => REPAIR_LABELS[a.op] || String(a.issue || a.op).replace(/-/g, ' ');
  // The second look runs only while the whole run is comfortably inside the
  // page's patience (the function limit is per call; this caps the wait).
  const RECHECK_BY_MS = 110000;
  // gen-final (2026-12-02): who a design's main photo shows (the server's
  // verified person; a versus look's second side too), for the judge's
  // subject-match check.
  const VERSUS = new Set(['versus-duo', 'split-versus', 'versus-split']);
  // gen-angles: a diptych / collage of verified photos of both people pictures both.
  const TWO_PERSON = new Set([...VERSUS, 'photo-diptych', 'photo-collage', 'collage-strip']);
  function picturedOf(dir = {}) {
    const who = p => (p && p.verified !== false && !p.team && typeof p.person === 'string' ? p.person : '');
    const out = [who(dir.photo)];
    if (VERSUS.has(dir.archetype)) (dir.input?.photos || []).forEach(p => out.push(who(p) || (typeof p?.label === 'string' ? p.label : '')));
    else if (TWO_PERSON.has(dir.archetype)) (dir.input?.photos || []).forEach(p => out.push(who(p)));
    return [...new Set(out.filter(Boolean))].slice(0, 2);
  }
  // gen-angles: the words a design shows NOW (a judge headline repair changes
  // the scene, not dir.headline): the second look and the refill check judge these.
  function headOf(scene, dir = {}) {
    const layer = (scene?.layers || []).find(l => l.role === 'headline' && typeof l.text === 'string' && l.text.trim());
    return layer ? layer.text : (dir.headline || '');
  }
  // The refill round: at most one, only when fewer than asked pass the bar.
  // Up to need + 1 reserve designs (4 at most), 2 candidates each, one judge
  // call (no second look). It starts only while the page is inside its time
  // budget (~150 s): started by REFILL_BY_MS, the judge capped at 15 s.
  // Cost: ~$0.02-0.03 on the Sonnet judge for 3 designs x 2 candidates
  // (composer.judgeEstimate), under the run cap (judgeTierFor gets `spent`).
  const REFILL_BY_MS = 120000;
  const REFILL_PER_DESIGN = 2;
  const REFILL_MAX = 4;
  async function refillRound({ plan, judged, heuristics, brief, need, started, taken = [], passingHeads = [] }) {
    const used = new Set(taken);
    // A reserve design never repeats the words of a design that passed.
    // gen-angles: nor the same angle in other words ("...LOOK TAME" / "...LOOK MILD").
    const squash = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const same = (a, b) => (Q()?.sameLine ? Q().sameLine(a, b) : squash(a) === squash(b));
    const pool = (plan.reserve || []).filter(d => d?.candidates?.length && !used.has(d.archetype) && !(passingHeads || []).some(h => same(h, d.headline)));
    if (!pool.length) return { ran: false, reason: 'no other look fits this brief', picks: [] };
    if (Date.now() - started > REFILL_BY_MS) return { ran: false, reason: 'out of time', picks: [] };
    const dirs = [];
    pool.forEach(d => { if (dirs.length < Math.min(REFILL_MAX, need + 1) && !dirs.some(o => o.archetype === d.archetype)) dirs.push(d); });
    const sets = [];
    const heur = {};
    for (const dir of dirs) {
      const items = [];
      const kept = [];
      for (const scene of dir.candidates.slice(0, REFILL_PER_DESIGN)) {
        const { dataUrl, report: rep } = await small(scene);
        if (rep.heuristic?.blocked) continue;
        kept.push(scene);
        heur[scene.id] = { score: rep.heuristic.score, fix: rep.heuristic.fix };
        items.push({ id: scene.id, image: dataUrl });
      }
      dir.candidates = kept;
      if (items.length) sets.push({ direction: dir.id, archetype: dir.archetype, tone: dir.tone || '', headline: dir.headline || '', pictured: picturedOf(dir), items });
    }
    if (!sets.length) return { ran: false, reason: 'no reserve design fit its text', picks: [] };
    const verdict = await G().callApi('/api/es-generate', { mode: 'creative-judge', refill: true, brief, runId: plan.runId, sport: plan.read?.sport || '', sets, heuristics: heur, spent: (plan.cost?.total || 0) + (judged.cost || 0), people: (plan.read?.people || []).slice(0, 8), setHeadlines: [...(passingHeads || []), ...dirs.map(d => d.headline || '')].filter(Boolean) });
    judged.cost = Number(((judged.cost || 0) + (Number(verdict?.cost) || 0)).toFixed(5));
    judged.refill = { designs: sets.length, cost: Number(verdict?.cost) || 0 };
    // Unjudged designs never stand in for judged ones.
    if (verdict?.source !== 'vision') return { ran: true, reason: 'the art director was unavailable', picks: [] };
    Object.assign(heuristics, heur);
    const judgedDirs = dirs.filter(d => d.candidates.length);
    // The refill's designs join the plan, so Edit, Swap photo and the assistant find them by id.
    plan.directions.push(...judgedDirs);
    const picks = await repairPicks({ plan: { ...plan, directions: judgedDirs }, judged: verdict, heuristics: heur, brief, started, secondLook: false, avoid: [...taken, ...plan.directions.map(d => d.archetype)] });
    return { ran: true, reason: '', picks };
  }
  async function repairPicks({ plan, judged, heuristics, brief, started, secondLook = true, avoid = [] }) {
    // gen-final: a repair that rebuilds into another look never takes a look
    // another design in the set (or the refill) already uses.
    const taken = dir => [...new Set([...avoid, ...(plan.directions || []).filter(o => o !== dir).map(o => o.archetype)])].filter(id => id !== dir.archetype);
    const fix1 = (scene, repairs, dir) => (C().repair ? C().repair(scene, repairs, { input: dir.input, photos: dir.photos || [], facts: scene.facts, avoid: taken(dir) })
      : { scene: repairs[0] && C().FIXES.includes(repairs[0].op) ? C().applyFix(scene, repairs[0].op) : scene, applied: repairs[0] && C().FIXES.includes(repairs[0].op) ? [repairs[0]] : [] });
    const picks = plan.directions.map(dir => {
      const verdict = (judged.directions || []).find(v => v.id === dir.id) || {};
      const ranked = [...dir.candidates].sort((a, b) => (heuristics[b.id]?.score || 0) - (heuristics[a.id]?.score || 0));
      const best = dir.candidates.find(s => s.id === verdict.best) || ranked[0];
      const repairs = Array.isArray(verdict.repairs) ? [...verdict.repairs] : [];
      const quick = verdict.fix || (judged.source !== 'vision' ? heuristics[best.id]?.fix : '');
      if (quick && !repairs.some(r => r.op === quick)) repairs.push({ op: quick, issue: quick });
      let res = { scene: best, applied: [] };
      try { res = fix1(best, repairs, dir); } catch (error) { report(error, 'creative-repair'); }
      // gen-edit: a repair never cuts or rewrites the person's locked copy.
      if (plan.copy && C().edit && !C().edit.copyHeld(res.scene, plan.copy).ok) res = { scene: best, applied: [] };
      return { id: dir.id, dir, verdict, best, scene: res.scene, applied: res.applied || [], quality: verdict.quality || null };
    });
    // gen-set: the one extra pass covers every repaired pick AND every weak
    // one (judge under 3.5, or board 2 or lower), so a weak design is
    // re-scored once before the gate holds it back.
    const again = new Set(Q()?.secondLookIds ? Q().secondLookIds(picks) : picks.filter(p => p.applied.length).map(p => p.id));
    const fixed = picks.filter(p => again.has(p.id));
    if (!secondLook || judged.source !== 'vision' || !fixed.length || Date.now() - started > RECHECK_BY_MS) return picks;
    try {
      const sets = [];
      for (const p of fixed) {
        const { dataUrl } = await small(p.scene);
        sets.push({ direction: p.dir.id, archetype: p.scene.archetype, tone: p.scene.tone || '', headline: headOf(p.scene, p.dir), pictured: picturedOf(p.dir), items: [{ id: p.scene.id, image: dataUrl }] });
      }
      const second = await G().callApi('/api/es-generate', { mode: 'creative-judge', recheck: true, brief, runId: plan.runId, sport: plan.read?.sport || '', sets, heuristics: {}, spent: (plan.cost?.total || 0) + (judged.cost || 0), people: (plan.read?.people || []).slice(0, 8), setHeadlines: picks.map(p => headOf(p.scene, p.dir)).filter(Boolean) });
      judged.cost = Number(((judged.cost || 0) + (Number(second?.cost) || 0)).toFixed(5));
      judged.recheck = { designs: sets.length, cost: Number(second?.cost) || 0 };
      (second?.directions || []).forEach(v => {
        const p = picks.find(x => x.dir.id === v.id);
        if (!p) return;
        // The second look's grade is of the repaired design: it replaces the first.
        if (v.quality && Q()?.afterSecondLook) {
          Object.assign(p, Q().afterSecondLook(p, v));
          p.verdict = { ...p.verdict, quality: p.quality, scores: { ...(p.verdict.scores || {}), ...(v.scores || {}) } };
        }
        if (!Array.isArray(v.repairs) || !v.repairs.length) return;
        const res = fix1(p.scene, v.repairs, p.dir);
        if (plan.copy && C().edit && !C().edit.copyHeld(res.scene, plan.copy).ok) return;
        p.scene = res.scene;
        p.applied.push(...(res.applied || []));
      });
    } catch (error) { /* the first repairs stand */ }
    return picks;
  }

  // Ideas the director had that code dropped (off-brief, invented numbers...).
  function renderDropped(plan) {
    const list = (plan.dropped || []).filter(d => d.why);
    if (!list.length) return;
    const box = document.createElement('details');
    box.className = 'gen-cc__dropped';
    box.append(textEl('summary', '', `${list.length} idea${list.length === 1 ? '' : 's'} left out by the fact check`));
    const ul = document.createElement('ul');
    list.forEach(d => ul.append(textEl('li', '', `${d.headline ? `“${d.headline}”` : d.archetype}: ${d.why}`)));
    box.append(ul);
    G().els.grid.append(box);
  }

  // ── Card actions ─────────────────────────────────────────────────────────
  async function exportCard(card, type) {
    // gen-edit: a design that would cut the person's own words is never exported.
    if (card._noFit) { G().setNotice('Not downloaded', ` ${card._noFit}`); return; }
    const scene = card._scene;
    const canvas = document.createElement('canvas');
    const started = performance.now();
    const rendered = await C().render(scene, canvas, { scale: 1 });
    // gen-type (LANE 1): text that does not fit blocks the download (never a cut-off line).
    if (rendered?.heuristic?.blocked) {
      G().setNotice('Download blocked', ` ${(rendered.heuristic.errors || []).map(e => e.what).join('; ') || 'Some text does not fit its box.'} Shorten the text or try another layout.`);
      return;
    }
    const blob = await new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Export failed.'))), type, type === 'image/jpeg' ? 0.92 : undefined));
    const slug = String(card._dir.name || scene.archetype).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'frameup';
    const filename = `frameup-${slug}-${scene.size.w}x${scene.size.h}.${type === 'image/jpeg' ? 'jpg' : 'png'}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    G().setSummary(`<span><strong>${type === 'image/jpeg' ? 'JPEG' : 'PNG'} downloaded</strong> · ${scene.size.w} × ${scene.size.h}</span>`);
    window.FrameUpTrack?.exported?.({ tool: 'generate', format: type === 'image/jpeg' ? 'jpg' : 'png', dest: 'download', label: card._dir.name || scene.archetypeName, width: scene.size.w, height: scene.size.h, bytes: blob.size, template: scene.archetypeName || scene.archetype, thumb: canvas, meta: { look: 'creative', file: filename } });
    // Gallery record (the editor frame has dashboard-data.js loaded).
    try {
      await Promise.race([G().renderer?.(), new Promise(resolve => setTimeout(resolve, 8000))]).catch(() => {});
      const frame = G().rendererFrame?.() || document.querySelector('iframe.gen-renderer');
      const data = frame?.contentWindow?.ESDashboardData || window.ESDashboardData;
      const thumb = await C().toDataUrl(scene, { width: 270, quality: 0.72 });
      await data?.recordDesignExport?.({
        workspace: 'instagram', workspaceVariant: `creative-${scene.archetype}`, title: C().editableText(scene).find(t => t.role === 'headline')?.text || card._dir.name,
        sport: state.run?.plan?.read?.sport || '', filename, imageWidth: canvas.width, imageHeight: canvas.height, mimeType: type,
        previewDataUrl: thumb.dataUrl, durationMs: performance.now() - started,
        metadata: { generated: { source: 'generate-creative', runId: state.run?.plan?.runId, archetype: scene.archetype, brief: (state.run?.brief || '').slice(0, 300), versions: card._history?.entries.length || 1 } },
      });
    } catch (error) { /* the download still happened */ }
    window.FrameUpPosted?.exported?.({ source: 'generate', title: card._dir.name || scene.archetypeName, template: `Creative · ${scene.archetypeName}`, style: scene.archetype, brand: 'essentiallysports', aiMade: 'generate' });
    G().track('design_exported', { runId: state.run?.plan?.runId, directionId: card._dir.id, payload: { look: 'creative', archetype: scene.archetype, fix: scene.fixApplied || '', versions: card._history?.entries.length || 1, size: `${scene.size.w}x${scene.size.h}` } });
    // gen4-learning hook: what went final (the diff vs the delivered design) -> the learning model (frameup-learning.js).
    if (window.FrameUpLearning) window.FrameUpLearning.capture({ event: 'download', designId: card._designId, format: type }); else window.FrameUpAssistant?.signal?.('export', card._designId);
  }

  // ── gen-edit: the per-design Edit panel (card + focus view) ──────────────
  // One panel, rendered into any host (the card's .gen-cc__edit, the focus
  // view's Edit tab) and repainted after every change. Every change is
  // checked by the ES gate (checkScene) and lands through commit(), so undo,
  // History and the focus view follow. No control moves or hides the ES logo
  // (SM-02: it moves top-left only with the swipe button); no credit line.
  const E = () => C()?.edit;
  const hosts = new Map(); // designId -> Set of mounted panel hosts
  const headIndex = scene => (scene.layers || []).findIndex(l => l.role === 'headline' && (l.type === 'text' || l.type === 'pill'));
  function highlightOf(scene) {
    const l = scene?.layers?.[headIndex(scene || {})];
    return { words: (l?.highlight?.words || []).slice(), color: l?.highlight?.color || '' };
  }
  const mainPhotoIndex = scene => (scene.layers || []).findIndex(l => l.type === 'photo' && l.role !== 'art' && !String(l.src || '').startsWith('proc:'));
  // The photo's own framing (face box / head point from the photo check), for the face check.
  function photoFocus(card, src) {
    const entry = (card._dir.photos || []).find(p => p.src === src) || (card._dir.photo?.src === src ? card._dir.photo : null);
    const F0 = C()?._framing;
    const own = entry && F0?.focusOf ? F0.focusOf(entry) : null;
    if (own) return own;
    const first = card._history?.entries?.[0]?.scene;
    return first?.layers?.find(l => l.type === 'photo' && l.src === src)?.focus || null;
  }
  function say(card, text, kind = 'info') {
    (hosts.get(card._designId) || new Set()).forEach(host => {
      const msg = host.querySelector('.gen-edit__msg');
      if (!msg) return;
      msg.textContent = text;
      msg.dataset.kind = kind;
    });
  }
  // Every Edit-panel change: the ES gate first, then commit (one History entry).
  async function checkedCommit(card, next, { label = 'Edit', source = 'edit', coalesce = false } = {}) {
    if (!next) return false;
    if (!next.facts?.length) next.facts = card._scene.facts;
    if (card._scene.id) next.id = card._scene.id;
    const checked = C().checkScene?.(next, { facts: factsFor(card) });
    if (checked && !checked.ok) { say(card, `Not applied: ${checked.errors?.[0]?.msg || 'that change breaks the ES guidelines.'}`, 'bad'); return false; }
    const scene = checked?.scene || next;
    // The gate's own moves must not put anything back into the swipe corner.
    if (scene.swipe && E()?.swipeClear(scene).length) { say(card, 'Not applied: text would sit under the swipe button. Try another layout.', 'bad'); return false; }
    say(card, '');
    return commit(card, scene, { label, source, coalesce });
  }
  // A rebuilt scene keeps this version's edits: id and facts, the highlight
  // colour, the swipe button, and the photo crop when it is the same photo.
  function withEdits(card, next) {
    if (!next) return null;
    let out = next;
    out.id = card._scene.id;
    if (!out.facts?.length) out.facts = card._scene.facts;
    // Only a colour the person picked comes along, and only while it reads on the new look.
    const hl = highlightOf(card._scene);
    if (E() && card._hiColor && headIndex(out) >= 0 && E().highlightColors(out, card._dir.input?.teamColors || []).includes(card._hiColor)) out = E().setHighlight(out, { words: highlightOf(out).words.length ? highlightOf(out).words : hl.words, color: card._hiColor });
    const was = card._scene.layers[mainPhotoIndex(card._scene)];
    const at = mainPhotoIndex(out);
    if (was?.cropSet && at >= 0 && out.layers[at].src === was.src) out.layers[at] = { ...out.layers[at], focus: was.focus, cropSet: was.cropSet };
    if (E() && card._scene.swipe) {
      const res = E().setSwipe(out, true);
      if (res.errors.length) return null;
      out = res.scene;
    }
    return out;
  }
  // Layouts that fit this design's inputs (and hold the person's locked copy).
  function layoutsFor(card) {
    const input = inputFor(card);
    if (!input || !C()?.fitting) return [];
    const copy = state.run?.plan?.copy;
    return C().fitting(input).filter(id => {
      if (id === card._scene.archetype) return true;
      if (!copy) return true;
      try { return E().copyHeld(C().build(id, input, 0), copy).ok; } catch (error) { return false; }
    }).slice(0, 24);
  }
  const FIT_TEXT = { fits: 'Fits', tight: 'Tight: at the smallest size', small: 'Too long: under the smallest ES size', over: 'Does not fit: words would be cut' };
  function fitHtml(f) {
    if (!f) return '<span class="gen-fit" data-status="none"><span class="gen-fit__bar" aria-hidden="true"><span></span></span><span class="gen-fit__text">Measuring…</span></span>';
    const pct = f.status === 'over' || f.status === 'small' ? 100 : Math.round(Math.min(100, Math.max(8, (1 - (f.size - f.min) / Math.max(1, f.max - f.min)) * 100)));
    return `<span class="gen-fit" data-status="${f.status}" style="--fit:${pct}%"><span class="gen-fit__bar" aria-hidden="true"><span></span></span><span class="gen-fit__text">${FIT_TEXT[f.status]}${f.status === 'over' ? '' : ` · ${f.size}px`}</span></span>`;
  }
  const roleLabel = role => ({ headline: 'Headline', kicker: 'Subhead', body: 'Body', quote: 'Quote', name: 'Name' }[role] || role);
  function editHtml(card) {
    const scene = card._scene;
    const id = card._designId;
    const fits = new Map((E()?.copyFit(scene, card._report || {}) || []).map(f => [f.index, f]));
    const copy = state.run?.plan?.copy;
    const fields = C().editableText(scene);
    const hi = highlightOf(scene);
    const hIdx = headIndex(scene);
    const headWords = hIdx >= 0 ? [...new Set(String(scene.layers[hIdx].text || '').split(/\s+/).map(w => w.replace(/[^\w$%'-]/g, '').toUpperCase()).filter(w => w.length > 1))] : [];
    const colors = hIdx >= 0 && E() ? E().highlightColors(scene, card._dir.input?.teamColors || []) : [];
    const photoAt = mainPhotoIndex(scene);
    const photo = photoAt >= 0 ? scene.layers[photoAt] : null;
    const current = C().mainPhoto(scene) || scene.layers.find(l => l.type === 'cutout')?.src || '';
    const photos = card._dir.photos || [];
    const canSwap = photos.length && (C().mainPhoto(scene) || scene.layers.some(l => l.type === 'cutout'));
    const cell = photo?.cropSet || '';
    const layouts = layoutsFor(card);
    const changed = (card._history?.entries?.length || 1) > 1 && card._history.index > 0;
    const sec = (key, title, body, extra = '') => `<section class="gen-edit__sec" aria-labelledby="ge-${id}-${key}"${extra}><h4 class="gen-edit__h" id="ge-${id}-${key}">${title}</h4>${body}</section>`;
    return `
      ${sec('text', 'Edit text', fields.length ? fields.map(f => {
        const locked = copy && ((f.role === 'headline' && copy.headline) || (f.role === 'kicker' && copy.subhead) || (f.role === 'body' && copy.body));
        const ctl = f.role === 'body' ? `<textarea rows="2" maxlength="220" data-edit="text" data-index="${f.index}">${esc(f.text)}</textarea>` : `<input type="text" maxlength="200" data-edit="text" data-index="${f.index}" value="${esc(f.text)}">`;
        return `<label class="gen-edit__field"><span class="gen-edit__label">${roleLabel(f.role)}${locked ? '<span class="gen-edit__tag">Your copy</span>' : ''}</span>${ctl}<span data-fit-index="${f.index}">${fitHtml(fits.get(f.index))}</span></label>`;
      }).join('') : '<p class="gen-edit__hint">This layout has no editable text.</p>')}
      ${hIdx >= 0 && headWords.length ? sec('hi', 'Highlight', `<div class="gen-edit__chips" role="group" aria-label="Highlight words (up to 3)">${headWords.map(w => { const on = hi.words.includes(w); return `<button class="es-chip gen-edit__chip" type="button" data-edit="hi-word" data-word="${esc(w)}" aria-pressed="${on}" ${!on && hi.words.length >= 3 ? 'disabled' : ''}>${esc(w)}</button>`; }).join('')}</div>
        ${colors.length ? `<div class="gen-edit__swatches" role="radiogroup" aria-label="Highlight colour (team palette)">${colors.map(c => `<button class="gen-edit__swatch" type="button" role="radio" data-edit="hi-color" data-color="${c}" aria-checked="${String(c).toUpperCase() === String(hi.color).toUpperCase()}" aria-label="Highlight colour ${c}" style="--sw:${c}"></button>`).join('')}</div>` : ''}
        <p class="gen-edit__hint">Team palette colours only.</p>`) : ''}
      ${sec('swipe', 'Swipe button', `<button class="gen-switch gen-edit__switch" type="button" role="switch" data-edit="swipe" aria-checked="${Boolean(scene.swipe)}"><span class="gen-switch__track" aria-hidden="true"></span>Swipe button</button>
        <p class="gen-edit__hint">The ES swipe button, 200 × 56 bottom-right. The ES logo moves top-left with it (SM-02).</p>`)}
      ${canSwap || photo ? sec('photo', 'Photo', `${canSwap ? `<div class="gen-photos__strip" role="group" aria-label="Swap photo">${photos.map((p, i) => `<button class="gen-thumb" type="button" data-edit="photo" data-index="${i}" aria-pressed="${p.src === current || p.cutout === current}" aria-label="${esc(`Swap photo: ES photo ${i + 1}${p.person ? ` of ${p.person}` : ''}`)}"><img src="${esc(p.src)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
        ${photo ? `<div class="gen-edit__crop"><div class="gen-edit__grid" role="group" aria-label="Photo crop: where the photo is centred">${[0, 1, 2].flatMap(r => [0, 1, 2].map(c => { const key = `${r}${c}`; const names = [['top left', 'top', 'top right'], ['left', 'centre', 'right'], ['bottom left', 'bottom', 'bottom right']]; return `<button type="button" class="gen-edit__cell" data-edit="crop" data-cell="${key}" aria-pressed="${cell === key}" aria-label="Crop to the ${names[r][c]}"></button>`; })).join('')}</div>
          <div class="gen-edit__crop-side"><p class="gen-edit__hint">Pick the part of the photo to keep in the frame.</p><p class="gen-edit__face" data-face hidden>${ICON.alert}<span>Face cut off: pick another crop or photo.</span></p>${cell ? '<button class="es-btn es-btn--sm es-btn--tertiary" type="button" data-edit="crop-auto">Auto crop</button>' : ''}</div></div>` : ''}`) : ''}
      ${layouts.length > 1 ? sec('layout', 'Layout', `<div class="gen-edit__chips" role="radiogroup" aria-label="Layouts that fit">${(card._allLayouts ? layouts : [scene.archetype, ...layouts.filter(l => l !== scene.archetype)].slice(0, 8)).map(lid => `<button class="es-chip gen-edit__chip" type="button" role="radio" data-edit="layout" data-id="${esc(lid)}" aria-checked="${lid === scene.archetype}">${esc(C().BY_ID?.[lid]?.name || lid)}</button>`).join('')}${!card._allLayouts && layouts.length > 8 ? `<button class="es-chip gen-edit__chip gen-edit__more" type="button" data-edit="layout-more">${layouts.length - 8} more</button>` : ''}</div>
        <p class="gen-edit__hint">${copy ? 'Only layouts that hold your copy word for word.' : 'Every layout this design can be made in.'}</p>`) : ''}
      <div class="gen-edit__foot">
        <button class="es-btn es-btn--sm" type="button" data-edit="reset" ${changed ? '' : 'disabled'}>${ICON.reset}Reset to the AI version</button>
        <p class="gen-edit__msg" role="status" aria-live="polite"></p>
      </div>`;
  }
  function mountEdit(card, host) {
    if (!card || !host || !C()) return false;
    host.classList.add('gen-edit');
    host.dataset.designId = card._designId;
    hosts.forEach(set => set.delete(host)); // a host (the focus view's tab) shows one design at a time
    if (!hosts.has(card._designId)) hosts.set(card._designId, new Set());
    hosts.get(card._designId).add(host);
    host.innerHTML = editHtml(card);
    paintFace(card, host);
    return true;
  }
  // parts 'fit': only the fit meters and the face check (keeps the field being typed in).
  function refreshEditors(card, parts = 'all') {
    const set = hosts.get(card._designId);
    if (!set) return;
    [...set].forEach(host => {
      if (!host.isConnected) { set.delete(host); return; }
      if (host.hidden && host.classList.contains('gen-cc__edit')) return;
      if (parts === 'fit') {
        const fits = new Map((E()?.copyFit(card._scene, card._report || {}) || []).map(f => [f.index, f]));
        host.querySelectorAll('[data-fit-index]').forEach(el => { el.innerHTML = fitHtml(fits.get(Number(el.dataset.fitIndex))); });
        paintFace(card, host);
        return;
      }
      const active = host.contains(document.activeElement) ? document.activeElement : null;
      const key = active?.dataset?.edit ? `[data-edit="${active.dataset.edit}"]${active.dataset.index != null ? `[data-index="${active.dataset.index}"]` : ''}${active.dataset.id ? `[data-id="${active.dataset.id}"]` : ''}${active.dataset.word ? `[data-word="${active.dataset.word}"]` : ''}${active.dataset.color ? `[data-color="${active.dataset.color}"]` : ''}${active.dataset.cell ? `[data-cell="${active.dataset.cell}"]` : ''}` : '';
      host.innerHTML = editHtml(card);
      paintFace(card, host);
      if (key) host.querySelector(key)?.focus({ preventScroll: true });
    });
  }
  function faceState(card) {
    const at = mainPhotoIndex(card._scene);
    const ph = at >= 0 ? (card._report?.photos || []).find(p => p.layer === at) : null;
    if (!ph || !E()) return { known: false, cut: false };
    return E().faceCut(ph, photoFocus(card, card._scene.layers[at].src));
  }
  function paintFace(card, host) {
    const el = host.querySelector('[data-face]');
    if (el) el.hidden = !faceState(card).cut;
  }

  // The card's warning line: a missing image, words that do not fit, a cut face, locked copy that does not fit.
  function paintWarn(card) {
    const warn = card.querySelector('.gen-cc__warn');
    const report = card._report || {};
    const over = (E()?.copyFit(card._scene, report) || []).filter(f => f.status === 'over' || f.status === 'small');
    const lines = [];
    // No fit: the note sits on the dimmed design itself (the card keeps its height in the row).
    const media = card.querySelector('.gen-cc__media');
    let flag = media.querySelector('.gen-cc__nofit');
    if (card._noFit && !flag) { flag = document.createElement('span'); flag.className = 'gen-cc__nofit'; flag.setAttribute('role', 'note'); media.append(flag); }
    if (flag) { flag.hidden = !card._noFit; flag.innerHTML = card._noFit ? `${ICON.alert}<span>${esc(card._noFit)}</span>` : ''; }
    if (card._noFit) { /* said on the design */ } else if (over.length) lines.push(`${roleLabel(over[0].role)} ${over[0].status === 'small' ? 'is under the smallest ES type size' : 'does not fit, so this design cannot be downloaded'}: shorten it or pick a roomier layout in Edit.`);
    else if (report.heuristic?.blocked) lines.push('Some text does not fit its box, so this design cannot be downloaded: edit it or pick another layout.');
    if (report.missing?.length) lines.push('An image did not load; swap the photo or try another composition.');
    if (faceState(card).cut) lines.push('The face is cut off by the crop; fix it in Edit · Photo.');
    warn.hidden = !lines.length;
    warn.textContent = lines.join(' ');
    card.classList.toggle('is-nofit', Boolean(card._noFit));
    // gen-type (LANE 1) blocks a design whose text overflows; the card's downloads say so too.
    const held = Boolean(card._noFit || report.heuristic?.blocked);
    card.classList.toggle('is-blocked', held);
    card.querySelectorAll('[data-cc="download"], [data-cc="jpeg"]').forEach(b => {
      b.disabled = held;
      if (card._noFit) b.dataset.tip = 'Shorten your copy first'; else if (held) b.dataset.tip = 'Text does not fit: edit it first'; else b.dataset.tip = b.dataset.cc === 'jpeg' ? 'Download JPEG (1080)' : 'Download PNG (1080)';
    });
  }

  // Locked copy, measured: the design must show the person's words whole.
  // First check after the first render: when a layout cuts them, the next
  // layout that holds them (measured) is used; none: the card says so and
  // export is held. Later edits re-measure without swapping the layout.
  // Not fitting = cut (over) or set under the ES minimum size (small).
  const overOf = (scene, report) => (E()?.copyFit(scene, report || {}) || []).filter(f => (f.status === 'over' || f.status === 'small') && ['headline', 'kicker', 'body'].includes(f.role));
  async function lockedFit(card) {
    const copy = state.run?.plan?.copy;
    if (!copy || !E()) return;
    const held = E().copyHeld(card._scene, copy).ok;
    if (card._copyChecked) {
      card._noFit = held && overOf(card._scene, card._report).length ? 'Your copy does not fit this layout at the smallest ES type size. Pick another layout or shorten it; your words are never cut.' : '';
      paintWarn(card);
      return;
    }
    card._copyChecked = true;
    // Measured here: the server's room check is only an estimate.
    if (held && !overOf(card._scene, card._report).length) { card._noFit = ''; paintWarn(card); return; }
    const input = inputFor(card);
    const tried = new Set([card._scene.archetype]);
    // Looks no other design in the set uses first (a repeat only when nothing else holds it).
    const inSet = new Set(state.cards.filter(c => c !== card).map(c => c._scene.archetype));
    const order = input ? C().fitting(input).filter(id => !tried.has(id)).sort((a, b) => Number(inSet.has(a)) - Number(inSet.has(b))) : [];
    for (const id of order.slice(0, 12)) {
      let next = null;
      try { next = withEdits(card, C().build(id, input, 0)); } catch (error) { next = null; }
      if (!next || !E().copyHeld(next, copy).ok) continue;
      const checked = C().checkScene(next, { facts: factsFor(card) });
      if (!checked.ok) continue;
      let report = null;
      try { report = (await small(checked.scene)).report; } catch (error) { continue; }
      if (overOf(checked.scene, report).length) continue;
      card._noFit = '';
      // This is the AI version the person sees first: History starts here, so Reset comes back to it.
      if (U()?.History) card._history = new (U().History)(checked.scene, `Original (${checked.scene.archetypeName || id}, holds your copy)`);
      await commit(card, checked.scene, { record: false, source: 'edit' });
      return;
    }
    card._noFit = card._dir.copyFit?.note || 'Your copy does not fit any layout for this design at the smallest ES type size. Shorten it to use this design; your words are never cut.';
    paintWarn(card);
  }

  // Panel events (card and focus view share them).
  let typing = null;
  document.addEventListener('input', event => {
    const input = event.target.closest?.('.gen-edit [data-edit="text"]');
    if (!input) return;
    const card = registry.get(input.closest('.gen-edit')?.dataset.designId);
    if (!card) return;
    const err = digitError(card, input.value);
    input.setCustomValidity(err);
    input.reportValidity();
    if (err) return;
    clearTimeout(typing);
    typing = setTimeout(async () => {
      const index = Number(input.dataset.index);
      const before = C().editableText(card._scene).find(f => f.index === index)?.text || '';
      let next = C().setText(card._scene, index, input.value);
      // The highlight words that are still in the headline stay highlighted.
      if (index === headIndex(card._scene) && E()) next = E().setHighlight(next, highlightOf(card._scene));
      await checkedCommit(card, next, { label: 'Edited text', source: 'text', coalesce: true });
      // gen-brain learning signal: one 'edit' per typing burst.
      clearTimeout(card._editSignal);
      if (card._editBefore == null) card._editBefore = before;
      card._editSignal = setTimeout(() => {
        window.FrameUpAssistant?.signal?.('edit', card._designId, { before: card._editBefore, after: input.value });
        card._editBefore = null;
      }, 4000);
    }, 250);
  });
  const CELLS = [0.17, 0.5, 0.83];
  document.addEventListener('click', async event => {
    const b = event.target.closest?.('.gen-edit [data-edit]');
    if (!b || b.disabled || b.dataset.edit === 'text') return;
    const card = registry.get(b.closest('.gen-edit')?.dataset.designId);
    if (!card) return;
    const act = b.dataset.edit;
    const scene = card._scene;
    if (act === 'hi-word') {
      const hl = highlightOf(scene);
      const w = b.dataset.word;
      const words = hl.words.includes(w) ? hl.words.filter(x => x !== w) : [...hl.words, w].slice(0, 3);
      await checkedCommit(card, E().setHighlight(scene, { words, color: hl.color }), { label: `Highlight: ${words.join(' ') || 'none'}` });
    } else if (act === 'hi-color') {
      const hl = highlightOf(scene);
      if (await checkedCommit(card, E().setHighlight(scene, { words: hl.words, color: b.dataset.color }), { label: `Highlight colour ${b.dataset.color}` })) card._hiColor = b.dataset.color;
    } else if (act === 'swipe') {
      const on = !scene.swipe;
      let res = E().setSwipe(scene, on);
      if (res.errors.length && on) {
        // The corner cannot be cleared as the design is: rebuild this layout with the swipe button in its plan.
        const input = inputFor(card);
        let next = null;
        try { next = input && C().fits(scene.archetype, { ...input, swipe: true }) ? C().build(scene.archetype, { ...input, swipe: true }, scene.variant || 0) : null; } catch (error) { next = null; }
        res = next ? E().setSwipe(withEdits(card, next) || next, true) : res;
      }
      if (res.errors.length) { say(card, 'The swipe button would cover text on this layout. Pick another layout first.', 'bad'); return; }
      // gen-photo x gen-edit: the crop moves round the logo's new corner and the
      // swipe button (setSwipe keep-outs); refused only when no crop keeps a face
      // clear that was clear before (measured, the same face rules as the gate).
      const hurt = p => p.face && !p.field && (p.faceCut || (p.faceCovered || []).length);
      const before = new Set((card._report?.photos || []).filter(hurt).map(p => p.layer));
      try {
        const { report } = await small(res.scene);
        if ((report.photos || []).some(p => hurt(p) && !before.has(p.layer))) { say(card, `Not applied: no crop keeps the face clear of the ${on ? 'swipe button and the logo' : 'logo'} on this layout. Try another layout or photo.`, 'bad'); return; }
      } catch (error) { /* no measure: the gate still checks the scene */ }
      await checkedCommit(card, res.scene, { label: on ? 'Swipe button on' : 'Swipe button off' });
    } else if (act === 'photo') {
      await design(card._designId)?.swapPhoto(Number(b.dataset.index));
    } else if (act === 'crop' || act === 'crop-auto') {
      const at = mainPhotoIndex(scene);
      if (at < 0) return;
      const next = JSON.parse(JSON.stringify(scene));
      const layer = next.layers[at];
      if (act === 'crop-auto') {
        layer.focus = photoFocus(card, layer.src) || undefined;
        delete layer.cropSet;
      } else {
        const [r, c] = b.dataset.cell.split('').map(Number);
        layer.focus = { x: CELLS[c], y: CELLS[r] };
        layer.cropSet = b.dataset.cell;
      }
      await checkedCommit(card, next, { label: act === 'crop-auto' ? 'Photo crop: auto' : 'Photo crop', source: 'photo' });
    } else if (act === 'layout') {
      const id = b.dataset.id;
      if (id === scene.archetype) return;
      const input = inputFor(card);
      let next = null;
      try { next = input ? withEdits(card, C().build(id, input, 0)) : null; } catch (error) { next = null; }
      if (!next) { say(card, 'That layout could not be made from this design (or the swipe button would cover its text).', 'bad'); return; }
      const copy = state.run?.plan?.copy;
      if (copy && !E().copyHeld(next, copy).ok) { say(card, 'That layout would not show your copy word for word.', 'bad'); return; }
      await checkedCommit(card, next, { label: `Layout: ${next.archetypeName || id}` });
    } else if (act === 'layout-more') {
      card._allLayouts = true;
      refreshEditors(card, 'all');
      (hosts.get(card._designId) || new Set()).forEach(h => h.querySelectorAll('[data-edit="layout"]')[8]?.focus({ preventScroll: true }));
    } else if (act === 'reset') {
      const first = card._history?.entries?.[0]?.scene;
      if (first) await checkedCommit(card, JSON.parse(JSON.stringify(first)), { label: 'Reset to the AI version', source: 'restore' });
    }
  });

  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-cc]');
    const card = button?.closest('.gen-cc');
    if (!card || button.disabled || card.classList.contains('is-skeleton')) return;
    const act = button.dataset.cc;
    if (act === 'open') {
      openFocus(card);
    } else if (act === 'download' || act === 'jpeg') {
      button.disabled = true;
      try {
        await exportCard(card, act === 'jpeg' ? 'image/jpeg' : 'image/png');
      } catch (error) {
        G().setNotice('Download failed', ` ${error.message || ''}`);
      } finally {
        setTimeout(() => { button.disabled = false; }, 800);
      }
    } else if (act === 'another') {
      // The next candidate (the art director ranked them); then the palette flip.
      const dir = card._dir;
      card._index = (card._index + 1) % (dir.candidates.length + 1);
      const raw = card._index < dir.candidates.length ? dir.candidates[card._index] : C().applyFix(dir.candidates[0], 'swap-palette');
      // gen-edit: the swipe button and a picked highlight colour stay on; the ES gate checks it.
      const next = withEdits(card, JSON.parse(JSON.stringify(raw))) || raw;
      await checkedCommit(card, next, { label: card._index < dir.candidates.length ? `Composition ${card._index + 1} of ${dir.candidates.length}` : 'Palette flip', source: 'another' });
      G().track('more_like_this', { runId: state.run?.plan?.runId, directionId: dir.id, payload: { look: 'creative', on: 'direction', candidate: card._scene.id || 'palette' } });
    } else if (act === 'edit') {
      const panel = card.querySelector('.gen-cc__edit');
      const open = panel.hidden;
      panel.hidden = !open;
      if (open) mountEdit(card, panel);
      button.setAttribute('aria-expanded', String(open));
      if (open) panel.querySelector('input, textarea, button:not(:disabled)')?.focus({ preventScroll: true });
    } else if (act === 'apply') {
      button.disabled = true;
      button.classList.add('is-busy');
      await applyImprovement(card, button.dataset.id);
      if (button.isConnected) { button.disabled = false; button.classList.remove('is-busy'); }
      else (card.querySelector('.gen-cc__better :is([data-cc="apply"], [data-cc="ask"])') || card.querySelector('.gen-cc__director > summary'))?.focus({ preventScroll: true });
    } else if (act === 'ask') {
      openFocus(card, 'assistant');
    }
  });

  window.FrameUpCreative = Object.freeze({
    isOn, run, mountSwitch, state,
    count: () => wanted(),
    // The brief changed (who it names): repaint the cost + time estimate.
    paintEstimate: () => paintCount(),
    design, designs,
    // gen-edit: the per-design Edit panel, mounted by the focus view's Edit tab.
    mountEdit: (designId, host) => mountEdit(registry.get(designId), host),
    yourCopy: () => yourCopy(),
    // gen4: design.review = { autoFixed, suggestions } for a design id.
    review: id => registry.get(id)?._review || null,
    track: (type, extra = {}) => G()?.track?.(type, { runId: state.run?.plan?.runId, ...extra }),
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountSwitch);
  else mountSwitch();
}());
