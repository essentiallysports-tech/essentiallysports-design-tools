// FrameUp update check: tells a long-open tab that a newer FrameUp is live,
// with a small "FrameUp was updated" banner and a Reload button.
//
// Why (2026-11-30): a tab opened before a deploy kept running old code and
// uploaded full-size PNG newsletter images; that one tab used ~15 GB of
// Supabase egress in an hour. Nothing told it a new version was live.
//
// How it detects a new version:
//   - The version this tab is RUNNING comes from the browser's own copy of
//     the page: on load it reads the cached response the document came from
//     (fetch with cache: 'only-if-cached', never the network) and keeps its
//     ETag. A page shown again from the cache (Back / Forward, a restored
//     session) therefore keeps its own old ETag, not the one live now.
//     Only if the browser has no cached copy does it fall back to one
//     network HEAD at load (seconds after the page arrived). If that fails
//     too, the version stays unknown: later checks retry the cache only, so
//     a version deployed after the page loaded is never taken as its own.
//   - The version LIVE comes from a HEAD of the same path (cache: 'no-store',
//     no query). Vercel's ETag is a hash of the file. Compressed answers send
//     it weak (W/"…"), so only the hash is compared. Last-Modified is NOT
//     used: on Vercel / and /index.html give the same ETag but different
//     Last-Modified.
//   - Scripts and stylesheets loaded by other scripts (merch-ads.js,
//     generate-assistant.js, brand-kit.js, ...) have their ?v= key in JS, not
//     in the page, so the page's hash does not move when only they change.
//     Each one (same origin, not written in the page's HTML, up to 12) is
//     checked the same way: running version = its cached copy, live version =
//     a no-store HEAD. Only checked while the page itself is current.
//   - Every check uses the server's latest answer: after a roll back to the
//     version this tab runs, the tab is current again and the banner goes.
//   - It checks on load, when the tab becomes visible or comes back from the
//     back / forward cache (at most once every 2 minutes) and every 10
//     minutes while visible. Never while hidden.
//   - A failed request, a non-2xx answer or a missing ETag counts as
//     "unknown": the banner never shows on errors.
//   - Not in iframes (Generate renders previews in a hidden editor copy) and
//     not on file:// or other non-http pages.
//
// Safety: Reload never auto-runs. It first waits for anything open (a dialog,
// an upload, export, AI run or recording that called markBusy), then flushes the editor's
// autosave (FrameUpAutosave.saveNow), any page hook (onBeforeReload) and the
// unsaved-form checks pages register for log-out (FrameUpProfileMenu). If
// anything is left unsaved it asks again instead of reloading. Pages that
// keep work only in memory (Generate, Reels, Video Ads, Merch, ...) always
// ask "Reload anyway?" first, and their copy never says work is saved.
//
// Upload guard: guardUpload(proceed) re-checks the version; when the tab is
// stale it asks the person to reload before creating an image link.
//
// Busy (markBusy): markBusy(label) returns a release function. Each call is
// its own token, so overlapping runs work: Reload waits until every token is
// released. Release is safe to call twice. Labels: 'upload', 'recording',
// 'run' (AI generation, renders), 'work' (exports; the default). While any
// token is held the banner may still show, but Reload is aria-disabled with a
// short note, and it comes back by itself when the last token is released
// (it never reloads on its own: pages without autosave would lose the
// result). Every change fires a 'frameup:busychange' window event
// ({ detail: { busy, label } }). All tokens are dropped on pagehide.
//
// API: window.FrameUpUpdate = { check, isStale, isBusy, guardUpload,
//      markBusy, onBeforeReload, reload, dismiss }
(() => {
  'use strict';

  if (window.FrameUpUpdate) return;
  try { if (window.top !== window) return; } catch (error) { return; }
  if (!/^https?:$/.test(window.location?.protocol || '')) return;

  const INTERVAL_MS = 10 * 60 * 1000;   // while visible
  const MIN_GAP_MS = 2 * 60 * 1000;     // between visibility re-checks
  const GUARD_GAP_MS = 30 * 1000;       // an upload re-checks if older than this
  const TIMEOUT_MS = 8000;
  const SAVE_TIMEOUT_MS = 6000;
  const MAX_ASSETS = 12;                // scripts / styles loaded by scripts
  const RESTORE_MS = 1500;              // banner text back if "Leave site?" was cancelled

  // Pages with nothing to lose on a reload (lists, docs, read-only views).
  // Every other page without the editor's autosave asks before reloading.
  const VIEW_PAGES = new Set(['dashboard', 'design-system', 'gallery', 'how-frameup-works', 'image-pool', 'requests']);

  // Captured once at load: later pushState routes (Generate, the editor) may
  // not exist on the server, and the cached copy is keyed by the full URL.
  const docUrl = String(window.location.href || '').split('#')[0];
  const checkUrl = window.location.pathname || '/';
  const pageName = (checkUrl.split('/').pop() || 'index').replace(/\.html$/, '') || 'index';

  let baseline = '';          // hash of the HTML this tab is running
  let baselineFromCache = false;
  let latest = '';            // live hash, when it differs from baseline
  let dismissedMarker = '';   // the banner stays hidden for this version
  let htmlText = null;        // the running page's HTML (cached copy), to tell scripts loaded by JS
  const seenAtStart = new Set();
  const assets = new Map();   // path -> { baseline, latest } | null (not watched)
  let lastCheckAt = 0;
  let inFlight = null;
  let timer = null;
  let banner = null;
  let running = false;        // Reload is saving
  let restoreTimer = null;
  const busy = new Map();
  let busySeq = 0;
  const reloadHooks = new Set();

  const now = () => Date.now();
  const visible = () => document.visibilityState !== 'hidden';

  async function request(url, init, { text = false } = {}) {
    let controller = null;
    let abortTimer = null;
    try {
      controller = typeof AbortController === 'function' ? new AbortController() : null;
      if (controller) abortTimer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      const response = await fetch(url, { credentials: 'same-origin', ...init, signal: controller?.signal });
      if (!response || !response.ok) return null;
      const etag = normalizeEtag(response.headers?.get?.('etag'));
      let body = null;
      if (etag && text && typeof response.text === 'function') {
        try { body = await response.text(); } catch (error) { body = null; }
      }
      return etag ? { etag, body } : null;
    } catch (error) {
      return null;
    } finally {
      if (abortTimer) clearTimeout(abortTimer);
    }
  }

  // The browser's own copy (what this tab ran). Never goes to the network.
  const readCached = (url, opts) => request(url, { method: 'GET', cache: 'only-if-cached', mode: 'same-origin' }, opts);
  // What the server has now.
  const readLive = url => request(url, { method: 'HEAD', cache: 'no-store' });

  // Vercel sends the same hash as a strong ETag for uncompressed answers and
  // as a weak one (W/"…") for compressed ones: compare the hash only.
  function normalizeEtag(value) {
    return String(value || '').trim().replace(/^W\//i, '').replace(/^"|"$/g, '').trim();
  }

  async function loadBaseline({ allowNetwork }) {
    const cached = await readCached(docUrl, { text: true });
    if (cached) {
      baseline = cached.etag;
      baselineFromCache = true;
      if (typeof cached.body === 'string') htmlText = cached.body;
      return;
    }
    if (!allowNetwork) return;
    const live = await readLive(checkUrl);
    if (live) baseline = live.etag;
  }

  // Same-origin scripts / stylesheets this page has loaded.
  function resourceUrls() {
    try {
      const entries = window.performance?.getEntriesByType?.('resource') || [];
      return entries
        .filter(entry => ['script', 'link', 'css'].includes(entry.initiatorType))
        .map(entry => String(entry.name || ''));
    } catch (error) {
      return [];
    }
  }

  function assetPath(url) {
    try {
      const page = new URL(docUrl);
      const parsed = new URL(url, page);
      if (parsed.origin !== page.origin) return null;
      if (!/\.(js|css)$/i.test(parsed.pathname) || parsed.pathname.startsWith('/api/')) return null;
      return { url: parsed.pathname + parsed.search, written: parsed.pathname.replace(/^\//, '') + parsed.search };
    } catch (error) {
      return null;
    }
  }

  // Watches the ones NOT written in the page's HTML (loaded by other
  // scripts); the page's own hash already covers the rest.
  async function discoverAssets() {
    for (const url of resourceUrls()) {
      const path = assetPath(url);
      if (!path || assets.has(path.url)) continue;
      const written = htmlText != null ? htmlText.includes(path.written) : seenAtStart.has(path.url);
      if (written) { assets.set(path.url, null); continue; }
      if ([...assets.values()].filter(Boolean).length >= MAX_ASSETS) break;
      const cached = await readCached(path.url);
      assets.set(path.url, cached ? { baseline: cached.etag, latest: '' } : null);
    }
  }

  function versionKey() {
    const parts = [latest];
    for (const [url, asset] of assets) if (asset?.latest) parts.push(`${url}=${asset.latest}`);
    return parts.join('|');
  }

  // Resolves to true when a newer version is known, false otherwise
  // (including "unknown"). One request at a time.
  function check({ force = false, minGap = MIN_GAP_MS } = {}) {
    if (inFlight) return inFlight;
    if (!force && !visible()) return Promise.resolve(isStale());
    if (lastCheckAt && now() - lastCheckAt < minGap) return Promise.resolve(isStale());
    lastCheckAt = now();
    inFlight = runCheck().catch(() => isStale()).finally(() => { inFlight = null; });
    return inFlight;
  }

  async function runCheck() {
    if (!baseline) await loadBaseline({ allowNetwork: false });
    if (!baseline) return false;
    const live = await readLive(checkUrl);
    if (!live) return isStale();
    latest = live.etag !== baseline ? live.etag : '';
    if (!latest) {
      await discoverAssets();
      for (const [url, asset] of assets) {
        if (!asset) continue;
        const answer = await readLive(url);
        if (answer) asset.latest = answer.etag !== asset.baseline ? answer.etag : '';
      }
    }
    syncBanner();
    return isStale();
  }

  function isStale() {
    if (!baseline) return false;
    if (latest) return true;
    for (const asset of assets.values()) if (asset?.latest) return true;
    return false;
  }

  function syncBanner() {
    if (isStale()) {
      if (versionKey() !== dismissedMarker && (!banner || banner.hidden)) showBanner();
      return;
    }
    // Current again (e.g. a roll back): nothing to reload.
    if (banner && !banner.hidden && !running) banner.hidden = true;
  }

  function schedule() {
    clearTimeout(timer);
    timer = null;
    if (!visible()) return;
    timer = setTimeout(() => {
      timer = null;
      if (!visible()) return;
      check({ minGap: INTERVAL_MS - 1000 }).finally(schedule);
    }, INTERVAL_MS);
  }

  function onVisibility() {
    if (!visible()) { clearTimeout(timer); timer = null; return; }
    check().finally(schedule);
  }

  // ─── Busy state: uploads / exports in progress ──────────────────────────
  // Most important first: the note names the one that matters most.
  const BUSY_ORDER = ['upload', 'recording', 'run', 'work'];

  function markBusy(label = 'work') {
    const id = ++busySeq;
    busy.set(id, BUSY_ORDER.includes(String(label)) ? String(label) : 'work');
    busyChanged();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      busy.delete(id);
      busyChanged();
    };
  }

  const isBusy = () => busy.size > 0;

  function busyLabel() {
    if (!busy.size) return '';
    const labels = new Set(busy.values());
    return BUSY_ORDER.find(label => labels.has(label)) || 'work';
  }

  // Keeps a shown banner in step: Reload waits (aria-disabled + note) while
  // anything is busy and comes back when the last token is released.
  function busyChanged() {
    const label = busyLabel();
    try {
      const Event = window.CustomEvent;
      if (typeof Event === 'function') window.dispatchEvent?.(new Event('frameup:busychange', { detail: { busy: Boolean(label), label } }));
    } catch (error) { /* optional */ }
    if (!banner || banner.hidden || running) return;
    if (label) setWaiting(label);
    else if (banner.dataset.waiting) showBanner();
  }

  function setWaiting(label) {
    const { reloadBtn } = parts();
    if (!banner) return;
    if (label) {
      banner.dataset.waiting = label;
      reloadBtn?.setAttribute?.('aria-disabled', 'true');
      setMessage(BUSY_COPY[label] || BUSY_COPY.work);
    } else {
      delete banner.dataset.waiting;
      reloadBtn?.removeAttribute?.('aria-disabled');
    }
  }

  function busyReason() {
    if (busy.size) return busyLabel();
    try {
      const open = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')]
        .filter(el => isShown(el) && !(banner && banner.contains?.(el)));
      if (open.length) return 'dialog';
    } catch (error) { /* ignore */ }
    return '';
  }

  // Some pages keep closed drawers / the tour card in the DOM with
  // aria-modal="true" (hidden by a parent or by CSS): only a shown one counts.
  function isShown(el) {
    if (!el || el.hidden) return false;
    if (el.closest?.('[hidden], [aria-hidden="true"]')) return false;
    if (typeof el.checkVisibility === 'function') return el.checkVisibility();
    if (typeof el.getClientRects === 'function') return el.getClientRects().length > 0;
    return true;
  }

  const BUSY_COPY = {
    upload: 'An upload is running. Reload when it finishes.',
    work: 'An export is running. Reload when it finishes.',
    run: 'Finishing your current run. Reload when it’s done.',
    recording: 'A recording is running. Reload when it stops.',
    dialog: 'Close the open window first, then reload.',
  };

  function onBeforeReload(fn) {
    if (typeof fn === 'function') reloadHooks.add(fn);
    return () => reloadHooks.delete(fn);
  }

  function withTimeout(promise, ms) {
    return Promise.race([Promise.resolve(promise), new Promise(resolve => setTimeout(() => resolve('timeout'), ms))]);
  }

  // The editor saves designs on this device (frameup-autosave.js).
  function hasAutosave() {
    const autosave = window.FrameUpAutosave;
    if (!autosave || typeof autosave.saveNow !== 'function') return false;
    try { return autosave.status?.()?.enabled !== false; } catch (error) { return false; }
  }

  // Work on this page lives only in memory (no autosave, not a view page).
  const keepsWorkInMemory = () => !hasAutosave() && !VIEW_PAGES.has(pageName);

  // Saves work, then reloads.
  // Returns 'reloaded' | 'busy' | 'save-failed' | 'confirm' | 'running'.
  async function reload({ force = false } = {}) {
    if (running) return 'running';
    const reason = busyReason();
    if (reason) { setMessage(BUSY_COPY[reason]); return 'busy'; }
    running = true;
    setButtonsBusy(true);
    if (hasAutosave()) setMessage('Saving your work…');
    let saveFailed = false;
    let unsavedMessage = '';
    try {
      const autosave = window.FrameUpAutosave;
      if (hasAutosave()) {
        const result = await withTimeout(autosave.saveNow(), SAVE_TIMEOUT_MS);
        const status = typeof autosave.status === 'function' ? autosave.status() : null;
        if (result === 'timeout' || status?.failed || status?.saving) saveFailed = true;
      }
      for (const hook of reloadHooks) {
        const result = await withTimeout(hook(), SAVE_TIMEOUT_MS);
        if (result === false || result === 'timeout') saveFailed = true;
      }
      // Forms a page registered for the log-out check (site-chrome.js).
      const unsaved = window.FrameUpProfileMenu?.unsavedWorkMessage;
      if (!saveFailed && typeof unsaved === 'function') {
        const message = await withTimeout(unsaved(), SAVE_TIMEOUT_MS);
        if (message === 'timeout') saveFailed = true;
        else if (message) { saveFailed = true; unsavedMessage = String(message); }
      }
    } catch (error) {
      saveFailed = true;
    }
    running = false;
    setButtonsBusy(false);
    if (!force && saveFailed) {
      showBanner({ confirmUnsaved: true, message: unsavedMessage });
      return 'save-failed';
    }
    if (!force && keepsWorkInMemory()) {
      showBanner({ confirmUnsaved: true, message: COPY.memory });
      return 'confirm';
    }
    // A run may have started while the hooks were saving: never reload mid-run.
    const late = busyReason();
    if (late) { showBanner(); setMessage(BUSY_COPY[late]); return 'busy'; }
    try { window.location.reload(); } catch (error) { /* nothing more to do */ }
    // Still here a moment later: the person picked Stay on "Leave site?".
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(() => { if (banner && !banner.hidden) showBanner(); }, RESTORE_MS);
    return 'reloaded';
  }

  // ─── Banner ─────────────────────────────────────────────────────────────
  const COPY = {
    title: 'FrameUp was updated',
    saved: 'Reload to get the latest version. Your work is saved first.',
    plain: 'Reload to get the latest version.',
    memory: 'Anything you haven’t saved or exported on this page will be lost.',
    unsaved: 'Your latest changes could not be saved. Reload anyway?',
    upload: 'Reload before you create an image link, so it uses the latest version.',
  };

  function bodyCopy() {
    if (hasAutosave()) return COPY.saved;
    if (keepsWorkInMemory()) return `${COPY.plain} Save or export your work first.`;
    return COPY.plain;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function build() {
    const root = el('div', 'es-update-banner');
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    root.dataset.updateBanner = '';
    const text = el('div', 'es-update-banner__text');
    const title = el('strong', 'es-update-banner__title', COPY.title);
    const message = el('span', 'es-update-banner__message', bodyCopy());
    message.dataset.updateMessage = '';
    text.append(title, message);
    const actions = el('div', 'es-update-banner__actions');
    const reloadBtn = el('button', 'es-update-banner__reload', 'Reload');
    reloadBtn.type = 'button';
    reloadBtn.dataset.updateReload = '';
    reloadBtn.addEventListener('click', () => { reload({ force: root.dataset.confirm === 'unsaved' }); });
    const close = el('button', 'es-update-banner__close');
    close.type = 'button';
    close.dataset.updateDismiss = '';
    close.setAttribute('aria-label', 'Dismiss');
    close.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>';
    close.addEventListener('click', () => { if (!running) dismiss(); });
    actions.append(reloadBtn, close);
    root.append(text, actions);
    root.addEventListener('keydown', event => { if (event.key === 'Escape' && !running) dismiss(); });
    return root;
  }

  function parts() {
    return {
      message: banner?.querySelector?.('[data-update-message]'),
      reloadBtn: banner?.querySelector?.('[data-update-reload]'),
      close: banner?.querySelector?.('[data-update-dismiss]'),
    };
  }

  function setMessage(text) {
    const { message } = parts();
    if (message) message.textContent = text;
  }

  // aria-disabled, not disabled: disabling the focused button drops keyboard
  // focus to <body>; this way focus stays on Reload while it saves.
  function setButtonsBusy(on) {
    const { reloadBtn, close } = parts();
    for (const button of [reloadBtn, close]) {
      if (!button) continue;
      if (on) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute?.('aria-disabled');
    }
    banner?.setAttribute?.('aria-busy', on ? 'true' : 'false');
  }

  function showBanner({ confirmUnsaved = false, reason = '', focus = false, message = '' } = {}) {
    if (!document.body) return;
    clearTimeout(restoreTimer);
    if (!banner) banner = build();
    if (!banner.parentNode) document.body.appendChild(banner);
    banner.hidden = false;
    watchToast();
    banner.dataset.confirm = confirmUnsaved ? 'unsaved' : '';
    banner.classList.toggle('is-prominent', reason === 'upload');
    const { reloadBtn } = parts();
    if (reloadBtn) reloadBtn.textContent = confirmUnsaved ? 'Reload anyway' : 'Reload';
    setMessage(confirmUnsaved ? (message ? `${message} Reload anyway?` : COPY.unsaved) : reason === 'upload' ? COPY.upload : bodyCopy());
    if (!running) setWaiting(busyLabel());
    if (focus) reloadBtn?.focus?.();
  }

  // The What's new card sits bottom right; on mid-width screens the banner
  // is lifted just above it (es-ui.css). Keep the lift equal to its height.
  let toastWatch = null;
  function liftForToast() {
    if (!banner?.style) return;
    let box = null;
    try { box = document.querySelector?.('.fu-tour-toast')?.getBoundingClientRect?.() || null; } catch (error) { box = null; }
    if (box && box.height && window.innerHeight) banner.style.setProperty('--es-update-lift', `${Math.round(window.innerHeight - box.top + 12)}px`);
    else banner.style.removeProperty?.('--es-update-lift');
  }
  function watchToast() {
    liftForToast();
    if (toastWatch || typeof MutationObserver !== 'function' || !document.body?.nodeType) return;
    toastWatch = new MutationObserver(() => liftForToast());
    toastWatch.observe(document.body, { childList: true });
  }

  function dismiss() {
    dismissedMarker = versionKey();
    if (banner) banner.hidden = true;
  }

  // ─── Upload guard ───────────────────────────────────────────────────────
  // Calls proceed() unless this tab is known to be running an old version.
  // When it is, the person is asked to reload first (nothing is uploaded).
  async function guardUpload(proceed) {
    let stale = false;
    try { stale = await check({ force: true, minGap: GUARD_GAP_MS }); } catch (error) { stale = false; }
    if (!stale) { proceed?.(); return true; }
    showBanner({ reason: 'upload' });
    const ask = window.showEsDialog;
    if (typeof ask === 'function') {
      ask({
        title: COPY.title,
        body: hasAutosave() ? `${COPY.upload} Your work is saved first.` : COPY.upload,
        actions: [
          { label: 'Not now', variant: 'quiet', onClick: () => {} },
          { label: 'Reload', variant: 'primary', onClick: () => { reload(); } },
        ],
      });
    } else {
      showBanner({ reason: 'upload', focus: true });
    }
    return false;
  }

  window.FrameUpUpdate = Object.freeze({
    check: () => check({ force: true, minGap: 0 }),
    isStale,
    isBusy,
    guardUpload,
    markBusy,
    onBeforeReload,
    reload,
    dismiss,
  });

  function start() {
    for (const url of resourceUrls()) { const path = assetPath(url); if (path) seenAtStart.add(path.url); }
    lastCheckAt = now();
    inFlight = (async () => {
      await loadBaseline({ allowNetwork: true });
      // No cached copy, so the baseline came from the network just now.
      if (!baseline || !baselineFromCache) return false;
      return runCheck();
    })().catch(() => false).finally(() => { inFlight = null; });
    inFlight.finally(schedule);
    document.addEventListener('visibilitychange', onVisibility);
    // Shown again from the back / forward cache: this page kept running.
    window.addEventListener?.('pageshow', event => { if (event?.persisted) check().finally(schedule); });
    // Leaving the page: nothing is running here any more.
    window.addEventListener?.('pagehide', () => { if (busy.size) { busy.clear(); busyChanged(); } });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
