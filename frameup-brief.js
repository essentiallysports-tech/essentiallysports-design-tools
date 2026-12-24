// FrameUp "Design from a brief": the brief box in the Social Media, Newsletter
// and YouTube editors (and ⌘K "Design from brief").
//
//   Brief   "Describe what you need…": words, an ES article link, X post
//           links, or the person's own photo (attach, drop or paste).
//   Match   /api/brief-design: the rules shortlist, then one Haiku call picks
//           the template (one-line reason) and fills three options.
//   Fill    every field within its limits, facts only from the brief, the link
//           or ES data; the photo is theirs, else a checked ES photo.
//   Check   ES brand nudges, text fit, safe zone, pill contrast (in the
//           editor, frameup-brief-apply.js); one automatic repair, the rest
//           become small notes.
//   Ready   the best option opens in the editor as ONE undo step. The panel
//           leads with the result: notes that need you (two at most), the
//           carousel's slides (click one to open it), the alternatives as
//           large previews (best first, Try another), a compact row (Rewrite,
//           Swap photo, Edit by hand), Edit with AI, then the brief on one
//           line. Export is the editor's own row, never repeated here. A doc
//           with several posts gets a post picker.
//   Where   ⌘K "Design from brief" opens a docked panel that never
//           covers the design: over the settings column on desktop, a bottom
//           sheet on phones and tablets (canvas scaled to fit above it).
//           The 48 px strip at the top of the canvas column that also opened
//           it is off since 2026-12-24 (?briefstrip=on brings it back).
//   Learn   a usage row when a brief design opens ('brief-design') and when it
//           is exported ('brief-export', kept or changed); the server folds
//           the team's acceptance per template into the matcher.
//
//   Edit    "Edit with AI" (frameup-brief-edit.js): plain-words changes to the
//           design on screen, one undo step each, with a short history. Also
//           reachable from the strip for a design not made from a brief.
//
// Feature flag: on by default; ?brief=off|on or localStorage
// 'frameup.brief.v1' = 'off'|'on' overrides it for one browser. Off = nothing
// is added to the page. This file loads frameup-brief-core.js,
// frameup-brief-apply.js, frameup-brief-edit-core.js and frameup-brief-edit.js
// itself, with its own ?v= cache key.
(() => {
  'use strict';

  const SCRIPT = document.currentScript;
  const SRC = SCRIPT?.src || '';
  const VERSION = (SRC.match(/[?&]v=([^&#]+)/) || [])[1] || 'dev';
  const BASE = SRC ? SRC.replace(/frameup-brief\.js(?:[?#].*)?$/, '') : '';
  const IN_FRAME = window.top !== window;

  // A child script that fails to load (a network blip) is tried once more
  // with a fresh key. The first tag is marked data-fallback, so the error
  // reporter (frameup-errors.js) only reports a load that stays broken.
  function load(name) {
    const attempt = (src, fallback) => new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = src;
      tag.async = false;
      if (fallback) tag.dataset.fallback = 'retry';
      tag.onload = () => resolve();
      tag.onerror = () => { tag.remove(); reject(new Error(`${name} did not load`)); };
      document.head.appendChild(tag);
    });
    return attempt(`${BASE}${name}?v=${VERSION}`, true)
      .catch(() => attempt(`${BASE}${name}?v=${VERSION}&r=${Date.now()}`, false));
  }
  // Each child script once: a script that already ran is not loaded again.
  const LIBS = { 'frameup-brief-core.js': 'FrameUpBriefCore', 'frameup-brief-apply.js': 'FrameUpBriefApply' };
  const EDIT_LIBS = { 'frameup-brief-edit-core.js': 'FrameUpBriefEditCore', 'frameup-brief-edit.js': 'FrameUpBriefEdit' };
  const loadAll = map => Promise.all(Object.entries(map).filter(([, global]) => !window[global]).map(([name]) => load(name)));
  // The promise is kept while it can still succeed and dropped when it
  // fails, so the next Design click tries again (as frameup-layout-ai.js libs()).
  let libsPromise = null;
  let onLibs = null; // set once the page is wired (the bottom of this file)
  function libs() {
    if (!libsPromise) {
      libsPromise = loadAll(LIBS).then(() => { try { onLibs?.(); } catch (error) { console.warn('[brief] could not start:', error); } });
      libsPromise.catch(() => { libsPromise = null; });
    }
    return libsPromise;
  }

  // ─── Feature flag ─────────────────────────────────────────────────────────
  const FLAG_KEY = 'frameup.brief.v1';
  const DEFAULT_ON = true;
  function enabled() {
    try {
      const param = new URLSearchParams(location.search).get('brief');
      if (param === 'off' || param === 'on') return param === 'on';
      const saved = localStorage.getItem(FLAG_KEY);
      if (saved === 'off' || saved === 'on') return saved === 'on';
    } catch (error) { /* storage blocked: the default */ }
    return DEFAULT_ON;
  }

  // Flag off: nothing loads. The renderer frame only needs the appliers.
  if (!IN_FRAME && !enabled()) return;
  libs().catch(error => console.warn('[brief] could not start:', error));
  if (IN_FRAME) return;
  // Edit with AI: only the editor page (the renderer frame never edits).
  // Retried the same way; a failure shows a note with Try again in the
  // edit box's place (paintResult).
  let editPromise = null;
  let editFailed = false;
  function editLibs() {
    if (!editPromise) {
      editFailed = false;
      editPromise = libs().then(() => loadAll(EDIT_LIBS));
      editPromise.catch(error => { editPromise = null; editFailed = true; console.warn('[brief] Edit with AI could not start:', error); });
    }
    return editPromise;
  }
  editLibs().catch(() => {});

  const API = '/api/brief-design';
  const TOOLS = { instagram: 'social', newsletter: 'newsletter', youtube: 'youtube' };
  const EDITORS = new Set(Object.keys(TOOLS));
  const Core = () => window.FrameUpBriefCore;
  const Apply = () => window.FrameUpBriefApply;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const page = () => document.body?.dataset.currentPage || '';

  const ICON = {
    spark: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>',
    image: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    swap: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h13l-3-3M20 17H7l3 3"/></svg>',
    pen: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
    grid: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
    download: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
    code: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/></svg>',
    undo: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    alert: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/></svg>',
    shuffle: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h4v4M4 20L20 4M20 16v4h-4M15 15l5 5M4 4l5 5"/></svg>',
    type: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7V5h12v2M10 5v14M7 19h6M15 13h6M18 13v6"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
    photo: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="13" height="13" rx="2"/><path d="M3 15l4-4 4 4M19 9v8a3 3 0 01-3 3H8"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10v16l-5-4-5 4z"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  };

  // ─── Pure helpers (also used by tests through window.FrameUpBrief) ───────
  // The steps shown while the request runs (the server does them in one go).
  const STEPS = ['Reading your brief', 'Picking a template', 'Writing it', 'Checking the design'];
  const STEP_AT_MS = [0, 1200, 2600];
  // A brief that needs a live web check (a current top N, this season's
  // numbers, an exact quote) takes longer: its steps say what is happening.
  const RESEARCH_STEPS = ['Reading your brief', 'Checking the web for current facts', 'Writing it and finding photos', 'Checking the design'];
  const RESEARCH_STEP_AT_MS = [0, 1500, 16000];
  // Option previews are drawn at this width (sharp at the panel's sizes);
  // carousel slide previews are smaller.
  const THUMB_W = 360;
  const SLIDE_W = 200;
  // The panel shows this many notes; the rest sit behind "Show N more".
  const NOTES_SHOWN = 2;
  // Notes in plain words, the ones that need you first: a notice (free mode,
  // a fallback), what is still left for you, the option's own warnings, the
  // server's notes, then what was adjusted for you (nothing to do there).
  function noteList({ notes = [], warnings = [], fixed = [], left = [], notice = '' } = {}) {
    const out = [];
    // lead: worth reading before the design (the AI-limit notice, what is still wrong).
    if (notice) out.push({ tone: 'info', text: notice, lead: true });
    left.forEach(issue => out.push({ tone: 'warn', text: issue.text, lead: true }));
    warnings.forEach(text => out.push({ tone: 'info', text }));
    notes.forEach(text => out.push({ tone: 'info', text }));
    if (fixed.length) {
      const names = { 'text-fit': 'the text size', contrast: 'the colour contrast', 'safe-zone': 'the space from the edges', 'banned-words': 'some wording' };
      const list = [...new Set(fixed.map(rule => names[rule] || rule))];
      const said = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
      out.push({ tone: 'good', text: `We adjusted ${said} so it reads well.` });
    }
    const seen = new Set();
    // Each note reads as a sentence (some come in lower case).
    return out.filter(item => item.text && !seen.has(item.text) && seen.add(item.text)).map(item => ({ ...item, text: item.text.charAt(0).toUpperCase() + item.text.slice(1) }));
  }
  // A colour option per option: a template repeated in a later option gets the
  // brand's next pair, so the three thumbnails differ.
  function paletteFor(options, index) {
    const template = options[index]?.template;
    const before = options.slice(0, index).filter(option => option.template === template).length;
    return before % 3;
  }

  // ─── Own photo: read, downscale (max 1600 px), keep as a data URL ────────
  function readPhoto(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type)) { reject(new Error('That file is not an image.')); return; }
      if (file.size > 25 * 1024 * 1024) { reject(new Error('That image is too large (25 MB max).')); return; }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve({ url: canvas.toDataURL('image/jpeg', 0.9), title: file.name ? file.name.replace(/\.[a-z0-9]+$/i, '') : 'Your photo', own: true });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image could not be read.')); };
      img.src = url;
    });
  }

  // ─── Network ──────────────────────────────────────────────────────────────
  // Server text is shown only when it is a plain sentence meant for people
  // (limits, switched off, nothing to design); never an internal error.
  const FRIENDLY = 'The design service had a problem. Try again in a moment.';
  const RAW = /\b(?:error|exception|undefined|null|stack|TypeError|ReferenceError|SyntaxError|at\s+\S+\s*\(|ECONN|fetch failed|Internal)\b/i;
  // The AI itself failed (brief-design edit / rewrite): the server says why
  // in a plain sentence, and Try again is the answer.
  const AI_FAILED = { 'ai-timeout': 'The AI took too long, so nothing changed. Try again.', 'ai-upstream': 'The AI service didn’t answer, so nothing changed. Try again in a moment.' };
  function friendlyMessage(status, data) {
    const text = String((data && (data.notice && data.skipped ? data.notice : data.error)) || '').trim();
    if (status === 429) return text && !RAW.test(text) ? text : 'Too many designs this hour. Take a short break and try again.';
    if (AI_FAILED[data?.reason]) return text && !RAW.test(text) && text.length <= 200 ? text : AI_FAILED[data.reason];
    if (text && !RAW.test(text) && text.length <= 200 && (status < 500 || data?.reason === 'feature-off' || data?.skipped)) return text;
    return FRIENDLY;
  }
  // The "FrameUp was updated" banner's Reload waits while the AI designs
  // (frameup-update-check.js markBusy; released on errors and aborts too).
  async function post(body, signal) {
    const releaseBusy = window.FrameUpUpdate?.markBusy?.('run');
    try { return await postInner(body, signal); } finally { releaseBusy?.(); }
  }
  async function postInner(body, signal) {
    const doFetch = window.ESAuth?.fetchWithAuth || fetch;
    let response;
    try {
      response = await doFetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), signal });
    } catch (cause) {
      if (cause?.name === 'AbortError') throw cause;
      // Offline / network failure: the page can still design without AI.
      throw Object.assign(new Error(FRIENDLY), { status: 0, fallback: true });
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.skipped) {
      const error = new Error(friendlyMessage(response.status, data));
      error.status = response.status;
      error.reason = data.reason || (data.skipped ? 'free' : '');
      // An AI timeout or upstream failure: worth one more try as it is.
      error.retryable = data.retryable === true || Boolean(AI_FAILED[error.reason]);
      // A server failure (not a limit, not a switch, not "nothing to design")
      // falls back to designing from the brief's own words.
      error.fallback = (response.status >= 500 && !['feature-off', 'off', 'limit-unknown'].includes(error.reason) && !data.skipped) || response.status === 0;
      throw error;
    }
    return data;
  }

  // ─── The renderer: the editor in a hidden frame, for thumbnails ──────────
  let rendererFor = '';
  let rendererPromise = null;
  function renderer(workspace) {
    if (rendererPromise && rendererFor === workspace) return rendererPromise;
    document.querySelector('iframe.fu-brief-renderer')?.remove();
    rendererFor = workspace;
    rendererPromise = new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.className = 'fu-brief-renderer';
      frame.title = 'Design preview renderer';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = 'position:fixed;left:-12000px;top:0;width:1280px;height:900px;border:0;visibility:hidden;pointer-events:none;';
      frame.src = `index.html?embed=brief#${workspace}`;
      const timer = setTimeout(() => reject(new Error('The preview renderer took too long to load.')), 45000);
      frame.addEventListener('load', async () => {
        try {
          for (let i = 0; i < 150 && !(frame.contentWindow.FrameUpBriefApply && frame.contentWindow.FrameUpSpec); i += 1) await new Promise(r => setTimeout(r, 100));
          const api = frame.contentWindow.FrameUpBriefApply;
          if (!api) throw new Error('The preview renderer is unavailable.');
          // Ready without switching editors (Social's own ready opens Social).
          await api.editorReady();
          clearTimeout(timer);
          resolve(api);
        } catch (error) {
          clearTimeout(timer);
          reject(error);
        }
      }, { once: true });
      document.body.appendChild(frame);
    });
    rendererPromise.catch(() => { rendererPromise = null; rendererFor = ''; });
    return rendererPromise;
  }

  // ─── One undo step ────────────────────────────────────────────────────────
  // History records a snapshot after edits settle; while a brief design opens
  // it is paused, then one snapshot is taken, so Undo returns to what was there.
  async function asOneStep(task) {
    try { flushPendingTextChange(); } catch (error) { /* nothing pending */ }
    try { recordDesignHistoryNow(); } catch (error) { /* history unavailable */ }
    let paused = false;
    try { clearTimeout(historySettleTimer); isApplyingHistory = true; paused = true; } catch (error) { paused = false; }
    try {
      return await task();
    } finally {
      if (paused) { try { clearTimeout(historySettleTimer); isApplyingHistory = false; } catch (error) { /* ignore */ } }
      try { recordDesignHistoryNow(); } catch (error) { /* history unavailable */ }
    }
  }

  // ─── Learning loop ────────────────────────────────────────────────────────
  let applied = null; // { ws, place, template, rank, baseline, at, brief, engine, viaSpec }
  let lastExportLog = 0;
  function track(action, meta, label) {
    try { window.FrameUpTrack?.track?.('generate', { tool: TOOLS[meta.ws] || 'other', action, label, meta }); } catch (error) { /* tracking never blocks */ }
  }
  function originNow() {
    if (!applied) return null;
    const A = Apply();
    if (!A) return null;
    let place = '';
    try { place = A.placeKey(); } catch (error) { return null; }
    if (place !== applied.place || Date.now() - applied.at > 3 * 60 * 60 * 1000) {
      // Not the brief design: never let it pass for a Generate design either.
      return applied.viaSpec ? { value: null } : null;
    }
    const now = A.currentText();
    const result = Core().outcome(applied.baseline, now, { template: applied.template, nowTemplate: A.currentTemplate() });
    // dashboard-data asks twice per export: log once.
    if (Date.now() - lastExportLog > 4000) {
      lastExportLog = Date.now();
      track('brief-export', { from: 'brief', ws: applied.ws, template: applied.template, rank: applied.rank, kept: result.kept, changed: result.changed, switched: result.switched, engine: applied.engine }, applied.label);
    }
    return {
      value: {
        source: 'brief',
        brief: applied.brief.slice(0, 600),
        postType: applied.ws === 'instagram' ? applied.template : '',
        workspace: applied.ws,
        template: applied.template,
        rank: applied.rank,
        aiText: applied.baseline.slice(0, 6).map(line => line.slice(0, 120)),
        kept: result.kept,
        changed: result.changed,
      },
    };
  }

  // ─── UI ───────────────────────────────────────────────────────────────────
  // Two parts, so the design is never covered and the canvas never moves:
  //   the strip   one 48 px row at the top of the canvas column, the same
  //               height in every state (idle, designing, ready, error). It
  //               opens the panel and says what the brief is doing.
  //   the panel   docked, never over the canvas: on desktop it sits over the
  //               editor's right-hand settings column (close it to fine-tune);
  //               on phones and tablets (the editor's 900 px sheet layout) it
  //               is a bottom sheet and the canvas is scaled to fit above it,
  //               like the editor's own sheets.
  // The panel holds the composer (grows with the brief, then scrolls), the
  // brief you sent (one line, Show all, Edit), the steps while it designs, a
  // plain error with Try again, and the result (see Ready above).
  // Long docs (several slides, several posts) fit whole; the server reads up
  // to the same length. The counter shows only near the end.
  const MAX_BRIEF = 12000;
  const COUNT_FROM = MAX_BRIEF - 1200;
  const HINT = 'Paste copy, a stat line, a Google Doc or an article or X link.';
  const PHONE = window.matchMedia('(max-width: 900px)');
  let root = null; // the strip (built even when it is off, kept out of the page)
  let mounted = false; // in an editor that has the brief (with or without the strip)
  let dock = null; // the panel
  let els = {};
  let ownPhoto = null;
  let session = null;
  let running = null; // AbortController
  let stepTimers = [];
  let view = 'compose'; // compose | progress | error | result
  let dockOpen = false;
  let editing = false; // the composer is open again over a sent brief
  let sentBrief = '';
  let sentOpen = false;
  let opener = null; // what had focus before the panel opened (strip off: focus goes back there)

  const firstLine = text => String(text || '').split('\n').find(line => line.trim()) || '';
  // The strip over the canvas is off (owner, 2026-12-24: remove the "Ask"
  // bar). The brief opens from ⌘K "Design from brief" (phones: the More
  // sheet) into the same docked panel, and the canvas starts at the top of
  // its column. ?briefstrip=on
  // (kept in localStorage 'frameup.brief.strip'; ?briefstrip=off undoes it)
  // brings the strip back for one browser (the browser checks use it).
  const STRIP_KEY = 'frameup.brief.strip';
  function stripOn() {
    try {
      const param = new URLSearchParams(location.search).get('briefstrip');
      if (param === 'off' || param === 'on') localStorage.setItem(STRIP_KEY, param);
      return localStorage.getItem(STRIP_KEY) === 'on';
    } catch (error) { return false; }
  }
  const STRIP = stripOn();
  const count = n => Number(n || 0).toLocaleString('en-US');

  function build() {
    const strip = document.createElement('section');
    strip.className = 'fu-brief';
    strip.setAttribute('aria-label', 'Design from a brief');
    strip.innerHTML = `
      <button type="button" class="fu-brief__launch" data-brief="open" aria-controls="fu-brief-dock" aria-expanded="false">
        <span class="fu-brief__launch-icon" aria-hidden="true"></span>
        <span class="fu-brief__launch-text"></span>
        <span class="fu-brief__launch-state" hidden></span>
        <span class="fu-brief__launch-cta"></span>
      </button>
      <button type="button" class="fu-brief__edit-launch" data-brief="edit-ai" aria-controls="fu-brief-dock" aria-label="Edit with AI" title="Tell the AI what to change on this design" hidden>${ICON.pen}<span class="fu-brief__edit-launch-text">Edit with AI</span></button>
      <p class="fu-brief__sr" role="status" aria-live="polite"></p>`;

    const panel = document.createElement('aside');
    panel.className = 'fu-brief-dock';
    panel.id = 'fu-brief-dock';
    panel.hidden = true;
    panel.setAttribute('aria-labelledby', 'fu-brief-title');
    panel.innerHTML = `
      <header class="fu-brief-dock__head">
        <span class="fu-brief-dock__grip" aria-hidden="true"></span>
        <span class="fu-brief-dock__mark" aria-hidden="true">${ICON.spark}</span>
        <h2 class="fu-brief-dock__title" id="fu-brief-title">Design from a brief</h2>
        <button type="button" class="fu-brief__x" data-brief="close" aria-label="Close the brief panel" title="Close (Esc)">${ICON.close}</button>
      </header>
      <div class="fu-brief-dock__body">
        <section class="fu-brief__sent" aria-labelledby="fu-brief-sent-label" hidden>
          <h3 class="fu-brief__eyebrow fu-brief__sent-label" id="fu-brief-sent-label">Your brief</h3>
          <p class="fu-brief__sent-text" id="fu-brief-sent-text"></p>
          <div class="fu-brief__sent-actions">
            <button type="button" class="fu-brief__link" data-brief="more" aria-expanded="false" aria-controls="fu-brief-sent-text" hidden>Show all</button>
            <button type="button" class="fu-brief__link" data-brief="edit" aria-label="Edit your brief">${ICON.pen}<span>Edit</span></button>
          </div>
        </section>
        <form class="fu-brief__composer" novalidate>
          <label class="fu-brief__eyebrow fu-brief__sr" for="fu-brief-input">Describe what you need</label>
          <div class="fu-brief__field">
            <textarea id="fu-brief-input" class="fu-brief__input" rows="3" maxlength="${MAX_BRIEF}" placeholder="What should we make? e.g. LeBron drops 41 as the Lakers beat the Suns" aria-describedby="fu-brief-hint fu-brief-count" autocomplete="off" spellcheck="true"></textarea>
            <div class="fu-brief__chip" hidden>
              <img alt="" class="fu-brief__chip-img">
              <span class="fu-brief__chip-text">Your photo</span>
              <button type="button" class="fu-brief__chip-x" data-brief="unattach" aria-label="Remove your photo" title="Remove your photo">${ICON.close}</button>
            </div>
            <div class="fu-brief__field-foot">
              <button type="button" class="fu-brief__tool" data-brief="attach" aria-label="Add your own photo" title="Add your own photo (or paste / drop one)">${ICON.image}</button>
              <input type="file" accept="image/*" class="fu-brief__file" tabindex="-1" aria-hidden="true" hidden>
              <span class="fu-brief__count" id="fu-brief-count" hidden>0 / ${count(MAX_BRIEF)}</span>
              <div class="fu-brief__composer-actions">
                <button type="button" class="fu-brief__btn" data-brief="discard" hidden>Cancel</button>
                <button type="submit" class="fu-brief__go" data-brief="go" title="Design (Enter). Shift + Enter adds a line.">${ICON.spark}<span class="fu-brief__go-text">Design</span></button>
              </div>
            </div>
          </div>
          <p class="fu-brief__hint" id="fu-brief-hint">${HINT}</p>
        </form>
        <div class="fu-brief__panel" hidden>
          <div class="fu-brief__progress" hidden>
            <div class="fu-brief__status-row">
              <span class="fu-brief__spinner" aria-hidden="true"></span>
              <h3 class="fu-brief__status">Designing from your brief</h3>
              <button type="button" class="fu-brief__btn" data-brief="cancel">Cancel</button>
            </div>
            <ol class="fu-brief__steps">${STEPS.map((step, i) => `<li data-step="${i}" data-state="next">${step}</li>`).join('')}</ol>
            <div class="fu-brief__skeletons" aria-hidden="true"><span></span><span></span><span></span></div>
          </div>
          <div class="fu-brief__error" role="alert" hidden>
            <span class="fu-brief__error-icon" aria-hidden="true">${ICON.alert}</span>
            <div class="fu-brief__error-body">
              <h3 class="fu-brief__status">That didn’t work</h3>
              <p class="fu-brief__error-text"></p>
              <div class="fu-brief__error-actions">
                <button type="button" class="fu-brief__btn" data-brief="retry">Try again</button>
                <button type="button" class="fu-brief__btn is-quiet" data-brief="edit" data-edit="error">Edit brief</button>
              </div>
            </div>
          </div>
          <div class="fu-brief__result" hidden>
            <div class="fu-brief__posts" hidden>
              <label class="fu-brief__eyebrow" for="fu-brief-post">Post</label>
              <span class="fu-brief__select">
                <select id="fu-brief-post" class="fu-brief__post-select" data-brief-posts></select>
                ${ICON.chevron}
              </span>
            </div>
            <ul class="fu-brief__notes" aria-label="Notes on this design"></ul>
            <section class="fu-brief__slides" aria-labelledby="fu-brief-slides-label" hidden>
              <div class="fu-brief__sec-head">
                <h3 class="fu-brief__eyebrow" id="fu-brief-slides-label">Slides</h3>
                <span class="fu-brief__sec-hint"></span>
              </div>
              <div class="fu-brief__slide-list"></div>
            </section>
            <section class="fu-brief__alts" aria-labelledby="fu-brief-opts-label">
              <div class="fu-brief__opts-head">
                <h3 class="fu-brief__eyebrow" id="fu-brief-opts-label">Alternatives</h3>
                <button type="button" class="fu-brief__act fu-brief__act--quiet" data-brief="another" title="Open the next alternative">${ICON.shuffle}<span class="fu-brief__act-text">Try another</span></button>
                <button type="button" class="fu-brief__act fu-brief__act--quiet" data-brief="slide-one" title="Open slide 1 to see its alternatives" hidden><span class="fu-brief__act-text">Open slide 1</span></button>
              </div>
              <div class="fu-brief__opts" role="radiogroup" aria-labelledby="fu-brief-opts-label"></div>
              <p class="fu-brief__why"></p>
            </section>
            <div class="fu-brief__layout-slot"></div>
            <div class="fu-brief__actions" role="group" aria-label="Change this design">
              <div class="fu-brief__menu-wrap">
                <button type="button" class="fu-brief__act" data-brief="rewrite" aria-haspopup="menu" aria-expanded="false" title="Rewrite the words on the design">${ICON.type}<span class="fu-brief__act-text">Rewrite</span>${ICON.chevron}</button>
                <div class="fu-brief__menu" role="menu" aria-label="Rewrite the words" hidden>
                  <button type="button" role="menuitem" data-how="shorter">Shorter</button>
                  <button type="button" role="menuitem" data-how="punchier">Punchier</button>
                  <button type="button" role="menuitem" data-how="formal">More formal</button>
                </div>
              </div>
              <div class="fu-brief__menu-wrap" data-swap-wrap>
                <button type="button" class="fu-brief__act" data-brief="swap">${ICON.photo}<span class="fu-brief__act-text">Swap photo</span></button>
                <div class="fu-brief__menu" role="menu" aria-label="Which photo to swap" data-swap-menu hidden></div>
              </div>
              <button type="button" class="fu-brief__act" data-brief="fields" title="Open this template's own fields: text, teams, logo and colours">${ICON.sliders}<span class="fu-brief__act-text">Edit by hand</span></button>
              <button type="button" class="fu-brief__act" data-brief="save-template" title="Save this new layout as a team template" hidden>${ICON.bookmark}<span class="fu-brief__act-text">Save as template</span></button>
              <button type="button" class="fu-brief__act" data-brief="restore" title="Put back the widget you had before" hidden>${ICON.undo}<span class="fu-brief__act-text">Restore</span></button>
            </div>
            <section class="fu-brief__edit" aria-labelledby="fu-brief-edit-label" hidden></section>
            <ul class="fu-brief__notes fu-brief__notes--quiet" aria-label="More about this design"></ul>
          </div>
        </div>
      </div>`;

    const s = selector => strip.querySelector(selector);
    const q = selector => panel.querySelector(selector);
    els = {
      launch: s('.fu-brief__launch'), launchIcon: s('.fu-brief__launch-icon'), launchText: s('.fu-brief__launch-text'),
      launchState: s('.fu-brief__launch-state'), launchCta: s('.fu-brief__launch-cta'), live: s('[role="status"]'),
      body: q('.fu-brief-dock__body'),
      sent: q('.fu-brief__sent'), sentText: q('.fu-brief__sent-text'), more: q('[data-brief="more"]'),
      form: q('.fu-brief__composer'), input: q('.fu-brief__input'), file: q('.fu-brief__file'), go: q('[data-brief="go"]'),
      discard: q('[data-brief="discard"]'), countLine: q('.fu-brief__count'), hint: q('.fu-brief__hint'),
      chip: q('.fu-brief__chip'), chipImg: q('.fu-brief__chip-img'), chipText: q('.fu-brief__chip-text'),
      panel: q('.fu-brief__panel'), progress: q('.fu-brief__progress'), steps: [...panel.querySelectorAll('.fu-brief__steps li')],
      error: q('.fu-brief__error'), errorText: q('.fu-brief__error-text'), retry: q('[data-brief="retry"]'), errorEdit: q('[data-edit="error"]'),
      result: q('.fu-brief__result'), why: q('.fu-brief__why'), opts: q('.fu-brief__opts'), notes: q('.fu-brief__notes:not(.fu-brief__notes--quiet)'),
      rewrite: q('[data-brief="rewrite"]'), menu: q('.fu-brief__menu'), swap: q('[data-brief="swap"]'), another: q('[data-brief="another"]'),
      swapWrap: q('[data-swap-wrap]'), swapMenu: q('[data-swap-menu]'),
      restoreBtn: q('[data-brief="restore"]'),
      editBox: q('.fu-brief__edit'), editLaunch: s('.fu-brief__edit-launch'),
      optsHead: q('.fu-brief__opts-head'), alts: q('.fu-brief__alts'), actions: q('.fu-brief__actions'),
      posts: q('.fu-brief__posts'), postSelect: q('.fu-brief__post-select'),
      quietNotes: q('.fu-brief__notes--quiet'), layoutSlot: q('.fu-brief__layout-slot'), slideOne: q('[data-brief="slide-one"]'),
      slides: q('.fu-brief__slides'), slideList: q('.fu-brief__slide-list'), slideHint: q('.fu-brief__slides .fu-brief__sec-hint'),
    };
    dock = panel;
    wire(strip, panel);
    return strip;
  }

  function announce(text) {
    if (!els.live) return;
    els.live.textContent = '';
    clearTimeout(announce.timer);
    setTimeout(() => { els.live.textContent = text; }, 30);
    // Read once, then cleared (no stale text left in the page).
    announce.timer = setTimeout(() => { if (els.live.textContent === text) els.live.textContent = ''; }, 6000);
  }
  function refit() {
    // The editor sizes the canvas to the free space (resize listener).
    window.dispatchEvent(new Event('resize'));
  }
  function autoGrow() {
    const input = els.input;
    if (!input) return;
    const n = input.value.length;
    // Calm: no counter until the brief is near the limit.
    els.countLine.textContent = `${count(n)} / ${count(MAX_BRIEF)}`;
    els.countLine.hidden = n < COUNT_FROM;
    els.countLine.toggleAttribute('data-near', n >= MAX_BRIEF);
    els.hint.textContent = n >= MAX_BRIEF ? `That’s the most one brief can hold (${count(MAX_BRIEF)} characters).` : HINT;
    if (!input.offsetParent) return; // hidden: measured when it shows
    input.style.height = 'auto';
    const max = parseFloat(getComputedStyle(input).maxHeight) || 320;
    input.style.height = `${Math.min(input.scrollHeight + 2, max)}px`;
  }

  // ─── Where the panel sits ─────────────────────────────────────────────────
  // Desktop: over the editor's settings column (.panel), under its Export row.
  // Phones / tablets: a bottom sheet above the editor's tab bar.
  function place() {
    if (!dock) return;
    const sheet = PHONE.matches;
    dock.classList.toggle('is-sheet', sheet);
    const set = (name, px) => dock.style.setProperty(name, `${Math.round(px)}px`);
    if (sheet) {
      const nav = document.querySelector('.mobile-editor-nav');
      const navRect = nav && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect() : null;
      set('--fbd-bottom', navRect && navRect.height ? Math.max(0, innerHeight - navRect.top) : 0);
      return;
    }
    const column = document.querySelector('.panel');
    const r = column && column.offsetParent !== null ? column.getBoundingClientRect() : null;
    if (r && r.width >= 240) {
      const head = column.querySelector('.studio-export-section');
      const hr = head && head.offsetParent !== null ? head.getBoundingClientRect() : null;
      const top = hr && hr.height && hr.bottom > r.top && hr.bottom < r.top + 160 ? hr.bottom : r.top;
      set('--fbd-left', r.left);
      set('--fbd-width', r.width);
      set('--fbd-top', Math.max(0, top));
      set('--fbd-bottom', Math.max(0, innerHeight - r.bottom));
    } else {
      const width = Math.min(380, innerWidth);
      set('--fbd-left', innerWidth - width);
      set('--fbd-width', width);
      set('--fbd-top', 0);
      set('--fbd-bottom', 0);
    }
  }

  // Phones: keep the whole canvas visible above the sheet (the same scale the
  // editor uses above its own sheets). Desktop never needs it.
  let fitted = false;
  let fitTimer = null;
  function fitCanvas() {
    const wrap = document.querySelector('.canvas-wrap');
    const strip = root?.isConnected ? root : null;
    const stack = strip ? (strip.parentElement?.classList.contains('canvas-stack') ? strip.parentElement : null) : document.querySelector('.canvas-stack');
    const want = wrap && PHONE.matches && dockOpen && dock && !dock.hidden && (strip || stack);
    if (!want) {
      if (fitted) {
        if (wrap) { wrap.style.transform = ''; wrap.style.transformOrigin = ''; }
        if (stack) stack.style.transform = '';
        fitted = false;
      }
      return;
    }
    // The editor's own canvas move (0.3 s) still running, e.g. just after the
    // More sheet shut: measure once it has landed, not halfway.
    const moving = [wrap, stack].flatMap(node => node?.getAnimations?.() || []).filter(a => a.playState === 'running');
    if (moving.length) {
      Promise.all(moving.map(a => a.finished.catch(() => {}))).then(() => { if (dockOpen) fitCanvas(); });
      return;
    }
    wrap.style.transform = '';
    if (stack) stack.style.transform = '';
    const headerBottom = document.querySelector('.mobile-editor-topbar')?.getBoundingClientRect().bottom || 56;
    const sheetTop = dock.getBoundingClientRect().top;
    // The strip and the canvas move up together under the top bar first
    // (a short canvas, like YouTube's, sits lower in the column)…
    // (No strip: the canvas column's own top.)
    const anchor = strip || stack;
    let anchorRect = anchor.getBoundingClientRect();
    if (stack && anchorRect.top > headerBottom + 8) {
      stack.style.transform = `translateY(${Math.round(headerBottom + 8 - anchorRect.top)}px)`;
      anchorRect = anchor.getBoundingClientRect();
      fitted = true;
    }
    // …then the canvas is scaled to the space left above the sheet.
    const top = strip ? anchorRect.bottom : anchorRect.top;
    const rect = wrap.getBoundingClientRect();
    if (rect.height <= 0) return;
    if (rect.top >= top && rect.bottom <= sheetTop - 8) return;
    const available = sheetTop - top - 16;
    const scale = Math.max(0.3, Math.min(1, available / rect.height));
    const targetTop = top + 8 + Math.max(0, (available - rect.height * scale) / 2);
    wrap.style.transformOrigin = 'top center';
    wrap.style.transform = `translateY(${Math.round(targetTop - rect.top)}px) scale(${scale.toFixed(3)})`;
    fitted = true;
  }
  // After the editor's own fit (it resets the transform 180 ms after a resize).
  // The dock follows the window at once (one frame); only the canvas fit waits
  // for the resize to settle. (A debounced place() kept being pushed back by
  // the ResizeObserver while thumbnails loaded, leaving the dock where the old
  // width had it: off screen after 1440 -> 1024 / 375 under load.)
  // (A frame, or 80 ms when frames don't run: a hidden or busy tab.)
  let placeFrame = 0;
  let placeTimer = null;
  const placeSoon = () => {
    if (placeFrame || placeTimer) return;
    const run = () => {
      if (placeFrame) cancelAnimationFrame(placeFrame);
      clearTimeout(placeTimer);
      placeFrame = 0;
      placeTimer = null;
      place();
    };
    placeFrame = requestAnimationFrame(run);
    placeTimer = setTimeout(run, 80);
  };
  const scheduleFit = () => { placeSoon(); clearTimeout(fitTimer); fitTimer = setTimeout(() => { place(); fitCanvas(); }, 240); };

  // ─── Paint: one place that turns the state into the page ─────────────────
  function paintStrip() {
    if (!root) return;
    const option = session && (session.options[session.current] || session.options[0]);
    let icon = ICON.spark;
    let text = '<span class="fu-brief__launch-placeholder">Describe what you need…</span>';
    let state = '';
    let cta = dockOpen ? 'Hide' : 'Design';
    let label = 'Design from a brief';
    root.dataset.state = running ? 'progress' : view;
    if (running) {
      icon = '<span class="fu-brief__spinner"></span>';
      text = '<strong>Designing from your brief…</strong>';
      cta = dockOpen ? 'Hide' : 'Show';
      label = 'Designing from your brief';
    } else if (view === 'error') {
      icon = ICON.alert;
      text = `<strong>That didn’t work</strong>${dockOpen ? '' : '<span class="fu-brief__launch-sub"> · open to see why</span>'}`;
      cta = dockOpen ? 'Hide' : 'Show';
      label = 'Design from a brief: that didn’t work';
    } else if (view === 'result' && option) {
      icon = ICON.check;
      text = `<strong>${esc(option.label)}</strong>`;
      // The pill says where you are; the button says what the panel offers.
      const slideCount = slideList().length;
      state = session.fromCanvas ? '' : slideCount ? `${slideCount} slides` : `Option ${session.current + 1} of ${session.options.length}`;
      cta = dockOpen ? 'Hide' : session.fromCanvas ? 'Edit with AI' : slideCount ? 'Slides' : session.options.length < 2 ? 'Edit with AI' : 'Alternatives';
      label = session.fromCanvas ? `Edit with AI: ${option.label} is on the canvas` : `Design from a brief: ${option.label} is on the canvas, ${slideCount ? `${slideCount} slides` : `option ${session.current + 1} of ${session.options.length}`}`;
    }
    els.launchIcon.innerHTML = icon;
    els.launchText.innerHTML = text;
    els.launchState.textContent = state;
    els.launchState.hidden = !state;
    els.launchCta.textContent = cta;
    els.launchCta.classList.toggle('is-primary', !dockOpen && !running && view === 'compose');
    els.launch.setAttribute('aria-expanded', String(dockOpen));
    els.launch.setAttribute('aria-label', `${label}. ${dockOpen ? 'Hide' : 'Show'} the brief panel`);
    els.launch.title = dockOpen ? 'Hide the brief panel' : 'Open the brief panel';
    // "Edit with AI" for a design not made from a brief here.
    const canEdit = !running && !session && view === 'compose' && Boolean(window.FrameUpBriefEdit?.canEditCanvas?.());
    els.editLaunch.hidden = !canEdit;
    root.classList.toggle('has-edit', canEdit);
  }

  function paint() {
    if (!dock) return;
    // A design opened from the canvas (Edit with AI) has no brief to show.
    const composing = (!sentBrief && !session?.fromCanvas) || editing;
    els.form.hidden = !composing;
    els.sent.hidden = composing || !sentBrief;
    els.discard.hidden = !(editing && sentBrief);
    els.go.querySelector('.fu-brief__go-text').textContent = sentBrief && editing ? 'Design again' : 'Design';
    if (sentBrief) paintSent();
    els.sent.classList.toggle('is-open', sentOpen);
    els.more.textContent = sentOpen ? 'Show less' : 'Show all';
    els.more.setAttribute('aria-expanded', String(sentOpen));
    els.panel.hidden = !dockOpen || view === 'compose';
    ['progress', 'error', 'result'].forEach(name => { els[name].hidden = name !== view; });
    dock.hidden = !dockOpen;
    dock.dataset.state = running ? 'progress' : view;
    root?.classList.toggle('is-open', dockOpen);
    paintStrip();
    if (dockOpen) {
      requestAnimationFrame(() => {
        autoGrow();
        // "Show all" only when the brief is longer than the preview.
        if (!sentOpen && !els.sent.hidden) els.more.hidden = !els.sentText.querySelector('.fu-brief__sent-lead') && els.sentText.scrollHeight <= els.sentText.clientHeight + 1;
        else if (els.sent.hidden) els.more.hidden = true;
        if (PHONE.matches) scheduleFit();
      });
    } else {
      fitCanvas();
    }
  }
  // Your brief on one line: leading lines that only label what follows
  // ("Post 1", "Slide 2:", "Brief:") are folded away until Show all, so the
  // line shows content. Display only: the text itself is whole and unchanged.
  const LABEL_LINE = /^(?:#+\s*)?(?:(?:post|slide|page|part|option)\s*#?\d+\s*[:.\-–—]?|[^\n]{1,40}:)\s*$/i;
  function paintSent() {
    const lines = sentBrief.split('\n');
    let cut = 0;
    while (cut < lines.length - 1 && (!lines[cut].trim() || LABEL_LINE.test(lines[cut].trim()))) cut += 1;
    if (!lines.slice(cut).some(line => line.trim())) cut = 0;
    const lead = lines.slice(0, cut).join('\n');
    els.sentText.innerHTML = cut ? `<span class="fu-brief__sent-lead">${esc(`${lead}\n`)}</span>${esc(lines.slice(cut).join('\n'))}` : esc(sentBrief);
  }
  function setView(next) {
    view = next;
    paint();
  }

  function openDock(focus = 'auto') {
    if (!dock) return;
    if (!dock.isConnected) document.body.appendChild(dock);
    const was = dockOpen;
    const from = document.activeElement;
    if (!was && from && from !== document.body && !dock.contains(from)) opener = from;
    dockOpen = true;
    place();
    paint();
    const ws = page();
    if (EDITORS.has(ws)) renderer(ws).catch(() => {});
    if (view === 'result' && session) { paintSlides(); captureSoon(); }
    if (focus === 'none') return;
    requestAnimationFrame(() => {
      if (focus === 'input' || (!els.form.hidden && (focus === 'auto'))) { els.input.focus({ preventScroll: true }); return; }
      if (was && focus === 'auto') return;
      const visible = node => node && node.offsetParent !== null;
      const target = (view === 'result' && [els.slideList.querySelector('[aria-current="true"]'), els.opts.querySelector('[aria-checked="true"]')].find(visible)) || (view === 'error' && els.retry && !els.retry.hidden && els.retry) || dock.querySelector('[data-brief="close"]');
      target?.focus({ preventScroll: true });
    });
  }
  function closeDock({ restoreFocus = true } = {}) {
    if (!dock) return;
    const hadFocus = dock.contains(document.activeElement);
    dockOpen = false;
    closeMenu();
    paint();
    if (!restoreFocus || !hadFocus) return;
    if (root?.isConnected) { els.launch.focus({ preventScroll: true }); return; }
    // Strip off: back to what opened the panel (⌘K came from there), else the
    // phone's More button (its sheet is shut by now), else the canvas column.
    const shown = node => node?.isConnected && node.getClientRects().length > 0 && !node.closest('[hidden], [inert]');
    const back = [opener, PHONE.matches && document.querySelector('[data-mobile-editor-trigger="more"]')].find(shown);
    opener = null;
    if (back) { back.focus({ preventScroll: true }); return; }
    const column = document.querySelector('.canvas-stack') || document.querySelector('.canvas-wrap');
    if (!column) return;
    if (!column.hasAttribute('tabindex')) column.setAttribute('tabindex', '-1');
    column.focus({ preventScroll: true });
  }
  // "Edit options": the template's own fields in the editor column (the
  // brief panel covers them). Text step first, where the rows and words are.
  function openFields() {
    closeDock({ restoreFocus: false });
    const ux = window.FrameUpPanelUX;
    try {
      if (ux?.mode?.() === 'steps') {
        // The steps are read afresh: an edit that just changed the design
        // (a merge, a split) can leave the list one frame stale, and a stale
        // list without "text" opened the Template step instead.
        const views = (typeof ux.refresh === 'function' ? ux.refresh() : null) || ux.views?.() || [];
        ux.show?.(views.includes('text') ? 'text' : views[0]);
      }
    } catch (error) { /* classic panel: the fields are already in view */ }
    requestAnimationFrame(() => {
      const target = document.querySelector('.pux-head__title')
        || document.querySelector('.panel .studio-accordion-section:not([hidden]) :is(input:not([type=hidden]), textarea)')
        || document.querySelector('.panel input:not([type=hidden]), .panel textarea, .panel select');
      try { target?.focus({ preventScroll: false }); target?.scrollIntoView?.({ block: 'nearest' }); } catch (error) { /* focus is a nicety */ }
    });
    announce(STRIP ? 'The template fields are open. Design from a brief is one click away above the canvas.'
      : PHONE.matches ? 'The template fields are open. Design from brief is under More.'
        : 'The template fields are open. Design from brief is in the ⌘K menu.');
  }
  // Kept for the earlier name (⌘K / Escape paths call it).
  function closePanel() { closeDock(); }

  function startEdit() {
    editing = true;
    if (!els.input.value.trim() && sentBrief) els.input.value = sentBrief;
    openDock('none');
    paint();
    requestAnimationFrame(() => {
      els.input.focus({ preventScroll: true });
      const end = els.input.value.length;
      try { els.input.setSelectionRange(end, end); } catch (error) { /* not a text field yet */ }
      autoGrow();
    });
  }
  function stopEdit() {
    editing = false;
    els.input.value = sentBrief;
    paint();
    requestAnimationFrame(() => dock.querySelector('.fu-brief__sent [data-brief="edit"]')?.focus({ preventScroll: true }));
  }

  function setOwnPhoto(photo) {
    ownPhoto = photo;
    els.chip.hidden = !photo;
    if (photo) {
      els.chipImg.src = photo.url;
      els.chipText.textContent = photo.label || 'Your photo';
    } else {
      els.chipImg.removeAttribute('src');
    }
  }
  async function takeFile(file) {
    try {
      setOwnPhoto(await readPhoto(file));
      if (sentBrief && !editing) startEdit(); else openDock('input');
      announce('Your photo is attached. It will be used on the design.');
    } catch (error) {
      window.showToast?.(error.message, 'error');
    }
  }

  function wire(strip, panel) {
    const onDragOver = event => { if ([...(event.dataTransfer?.items || [])].some(i => i.kind === 'file')) { event.preventDefault(); strip.classList.add('is-drop'); panel.classList.add('is-drop'); } };
    const onDragLeave = () => { strip.classList.remove('is-drop'); panel.classList.remove('is-drop'); };
    const onDrop = event => {
      const file = [...(event.dataTransfer?.files || [])].find(item => item.type.startsWith('image/'));
      onDragLeave();
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      takeFile(file);
    };
    [strip, panel].forEach(node => {
      node.addEventListener('dragover', onDragOver);
      node.addEventListener('dragleave', onDragLeave);
      node.addEventListener('drop', onDrop);
    });
    els.launch.addEventListener('click', () => { if (dockOpen) closeDock(); else openDock(); });
    els.editLaunch.addEventListener('click', () => { editCanvas(); });

    els.form.addEventListener('submit', event => { event.preventDefault(); run(); });
    els.input.addEventListener('input', autoGrow);
    els.input.addEventListener('focus', () => { const ws = page(); if (EDITORS.has(ws)) renderer(ws).catch(() => {}); });
    els.input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); run(); }
      else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (editing && sentBrief) stopEdit(); else closeDock();
      }
    });
    els.input.addEventListener('paste', event => {
      const file = [...(event.clipboardData?.files || [])].find(item => item.type.startsWith('image/'));
      if (file) { event.preventDefault(); takeFile(file); }
    });
    els.file.addEventListener('change', () => { const file = els.file.files?.[0]; els.file.value = ''; if (file) takeFile(file); });
    panel.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target.closest('[role="menu"]')) return;
      event.preventDefault();
      closeDock();
    });
    panel.addEventListener('click', event => {
      const noteButton = event.target.closest('[data-brief-note]');
      if (noteButton && panel.contains(noteButton)) { noteAction(noteButton.dataset.briefNote); return; }
      const slideButton = event.target.closest('[data-slide]');
      if (slideButton && panel.contains(slideButton)) { goSlide(Number(slideButton.dataset.slide)); return; }
      if (event.target.closest('[data-brief="notes-more"]')) { notesOpen = !notesOpen; paintNotes(); return; }
      const button = event.target.closest('[data-brief], [data-how], [data-option], [data-side]');
      if (!button || !panel.contains(button)) return;
      if (button.dataset.how) { closeMenu(); rewrite(button.dataset.how); return; }
      if (button.dataset.side) { closeMenu(); swapPhoto(button.dataset.side); return; }
      if (button.dataset.option != null) { pick(Number(button.dataset.option)); return; }
      switch (button.dataset.brief) {
        case 'attach': els.file.click(); break;
        case 'unattach': setOwnPhoto(null); els.input.focus(); break;
        case 'cancel': cancel(); break;
        case 'retry': retry(); break;
        case 'edit-retry': retryEdit(); break;
        case 'close': closeDock(); break;
        case 'more': sentOpen = !sentOpen; paint(); break;
        case 'edit': startEdit(); break;
        case 'discard': stopEdit(); break;
        case 'another': another(); break;
        case 'rewrite': toggleMenu(); break;
        case 'swap': swapPhoto(); break;
        case 'fields': openFields(); break;
        case 'save-template': window.FrameUpLayoutAI?.promptSave?.(); break; // LAYOUT-AI lane
        case 'restore': restoreWidget(); break;
        case 'slide-one': goSlide(homeSlot()); break;
        default: break;
      }
    });
    els.postSelect.addEventListener('change', () => {
      const post = Number(els.postSelect.value);
      if (!Number.isInteger(post) || !session) return;
      // Edits made with AI on this post would be replaced: say so first.
      const edits = (window.FrameUpBriefEdit?.history?.() || []).filter(entry => !entry.undone).length;
      if (!edits) { run({ brief: sentBrief, post }); return; }
      const name = els.postSelect.selectedOptions[0]?.textContent.split(' · ')[0] || 'that post';
      paintPosts();
      session.flash = { tone: 'info', text: `Designing ${name} replaces this design and your edits. Undo brings them back.`, actions: [{ label: `Design ${name}`, note: `post:${post}` }, { label: 'Keep this one', note: 'post-keep' }] };
      paintResult();
    });
    els.slideList.addEventListener('keydown', event => {
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      const list = slideList();
      if (!(event.key in keys) || !list.length) return;
      event.preventDefault();
      const at = Math.max(0, list.findIndex(item => item.slot === activeSlide()));
      const next = list[(at + keys[event.key] + list.length) % list.length];
      goSlide(next.slot);
      els.slideList.querySelector(`[data-slide="${next.slot}"]`)?.focus();
    });
    // The editor's own slide buttons (and Undo / Redo, edits by hand) change
    // what the slide strip shows.
    // Only for a carousel (a slide strip); the panel repaints when the open slide changed.
    let seenSlide = -1;
    const followEditor = ms => {
      if (!dockOpen || !session || view !== 'result' || !slideList().length) return;
      requestAnimationFrame(() => { const now = activeSlide(); if (now !== seenSlide) { seenSlide = now; paintResult(); } else paintSlides(); });
      captureSoon(ms);
    };
    document.addEventListener('click', event => { if (!panel.contains(event.target)) followEditor(450); });
    document.addEventListener('input', event => { if (!panel.contains(event.target)) followEditor(900); }, true);
    document.addEventListener('change', event => { if (!panel.contains(event.target)) followEditor(900); }, true);
    els.opts.addEventListener('load', paintShape, true);
    els.opts.addEventListener('keydown', event => {
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      if (!(event.key in keys) || !session) return;
      event.preventDefault();
      const next = (session.current + keys[event.key] + session.options.length) % session.options.length;
      pick(next).then(() => els.opts.querySelector(`[data-option="${next}"]`)?.focus());
    });
    document.addEventListener('click', event => { if (!event.target.closest?.('.fu-brief__menu-wrap')) closeMenu(); });
    [[els.menu, els.rewrite], [els.swapMenu, els.swap]].forEach(([menu, trigger]) => menu.addEventListener('keydown', event => {
      const items = [...menu.querySelectorAll('[role="menuitem"]:not(:disabled)')];
      const index = items.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' && items.length) { event.preventDefault(); items[(index + 1) % items.length].focus(); }
      else if (event.key === 'ArrowUp' && items.length) { event.preventDefault(); items[(index - 1 + items.length) % items.length].focus(); }
      else if (event.key === 'Escape') { event.preventDefault(); closeMenu(); trigger.focus(); }
    }));
    // Geometry follows the window and the editor's settings column.
    window.addEventListener('resize', () => { if (dockOpen) scheduleFit(); });
    PHONE.addEventListener?.('change', () => { place(); paint(); if (!PHONE.matches) fitCanvas(); });
    if ('ResizeObserver' in window) {
      const watch = new ResizeObserver(() => { if (dockOpen) scheduleFit(); });
      watch.observe(panel);
      const column = document.querySelector('.panel');
      if (column) watch.observe(column);
      // The canvas changes size when an option opens another template (a
      // transform doesn't change its layout size, so this never loops).
      const wrap = document.querySelector('.canvas-wrap');
      if (wrap) watch.observe(wrap);
    }
    // A phone editor sheet (Content, Media…) takes the bottom of the screen:
    // the brief sheet steps aside.
    new MutationObserver(() => {
      if (dockOpen && PHONE.matches && document.body.classList.contains('is-mobile-sheet-open')) closeDock({ restoreFocus: false });
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  // The Rewrite menu, or Swap photo's side menu (Two-Person Quote, Head-to-Head).
  function toggleMenu(menu = els.menu, trigger = els.rewrite) {
    const open = menu.hidden;
    closeMenu();
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
  }
  function closeMenu() {
    [[els?.menu, els?.rewrite], [els?.swapMenu, els?.swap]].forEach(([menu, trigger]) => {
      if (!menu || menu.hidden) return;
      menu.hidden = true;
      trigger?.setAttribute('aria-expanded', 'false');
    });
  }

  function markStep(index) {
    (els.steps || []).forEach((li, i) => {
      li.dataset.state = i < index ? 'done' : i === index ? 'now' : 'next';
      if (i === index) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
  }
  function setSteps(on, { research = false } = {}) {
    stepTimers.forEach(clearTimeout);
    stepTimers = [];
    if (!on) return;
    const labels = research ? RESEARCH_STEPS : STEPS;
    (els.steps || []).forEach((li, i) => { if (labels[i]) li.textContent = labels[i]; });
    markStep(0);
    (research ? RESEARCH_STEP_AT_MS : STEP_AT_MS).forEach((ms, i) => stepTimers.push(setTimeout(() => markStep(i), ms)));
  }
  function setBusy(busy) {
    root?.classList.toggle('is-busy', busy);
    dock?.classList.toggle('is-busy', busy);
    els.go.disabled = busy;
    els.input.setAttribute('aria-busy', String(busy));
    dock.querySelectorAll('.fu-brief__act, .fu-brief__opt, .fu-brief__slide').forEach(button => { button.disabled = busy || button.dataset.off === 'true'; });
    if (els.postSelect) els.postSelect.disabled = busy;
    paintStrip();
  }

  function cancel() {
    running?.abort();
    running = null;
    setSteps(false);
    setBusy(false);
    setView(session ? 'result' : 'compose');
    if (!session) { editing = Boolean(sentBrief); paint(); }
    announce('Stopped.');
  }
  function fail(error) {
    setSteps(false);
    setBusy(false);
    els.errorText.textContent = error.message || 'Something went wrong. Try again.';
    els.retry.hidden = error.reason === 'free' || error.reason === 'feature-off';
    // A script that didn't load: Try again loads it again; a second failure
    // offers Reload. Editing the brief can't help, so that button steps aside.
    const reload = error.reason === 'load' && loadFails > 1;
    els.retry.textContent = reload ? 'Reload' : 'Try again';
    els.retry.dataset.reload = String(reload);
    els.errorEdit.hidden = error.reason === 'load';
    if (error.reason !== 'load') retryLoad = null;
    if (!dockOpen) openDock('none');
    setView('error');
  }
  // A child script didn't load (after its own retry): a calm message with
  // Try again, never a dead Design button. again() repeats what was asked.
  const LOAD_FAILED = 'Part of FrameUp didn’t load. Check your connection and try again.';
  let loadFails = 0;
  let retryLoad = null;
  function loadFailed(error, again) {
    console.warn('[brief] could not load:', error);
    loadFails += 1;
    retryLoad = again;
    if (!mounted || !els.errorText) return;
    fail(Object.assign(new Error(LOAD_FAILED), { reason: 'load' }));
  }
  function retry() {
    if (els.retry.dataset.reload === 'true') { location.reload(); return; }
    const again = retryLoad;
    retryLoad = null;
    if (again) again(); else run(lastAsk);
  }

  // ─── Run ──────────────────────────────────────────────────────────────────
  // opts.post: one post of a doc that holds several (the post picker).
  let lastAsk = {};
  async function run(opts = {}) {
    const ws = page();
    const brief = String(opts.brief ?? els.input.value).trim().slice(0, MAX_BRIEF);
    // The post chosen in the picker stays chosen when the doc is designed
    // again (Edit, then Design again); the server says if it no longer exists.
    const firstLine = text => String(text || '').split('\n').map(line => line.trim()).find(Boolean) || '';
    const before = session && !session.fromCanvas && (session.posts || []).length > 1 && firstLine(session.brief) === firstLine(brief) ? session : null;
    const postIndex = Number.isInteger(opts.post) ? opts.post : before && Number.isInteger(before.post) ? before.post : null;
    lastAsk = postIndex == null ? {} : { brief, post: postIndex };
    if (!EDITORS.has(ws)) return;
    if (brief.length < 3) {
      editing = true;
      fail(new Error('Describe what you need in a few words, or paste a link.'));
      els.input.focus();
      return;
    }
    if (running) running.abort();
    const controller = new AbortController();
    running = controller;
    const started = performance.now();
    sentBrief = brief;
    sentOpen = false;
    editing = false;
    notesOpen = false;
    try {
      await libs();
    } catch (error) {
      if (running !== controller) return;
      running = null;
      loadFailed(error, () => run(opts));
      return;
    }
    if (running !== controller) return;
    loadFails = 0;
    renderer(ws).catch(() => {});
    setBusy(true);
    if (!dockOpen) openDock('none');
    setView('progress');
    let research = false;
    try { research = ws === 'instagram' && Boolean(Core()?.readAsk?.(brief)?.needsResearch); } catch (error) { research = false; }
    setSteps(true, { research });
    // LAYOUT-AI lane: two new layouts beside the template matches (flag ?layouts=on, frameup-layout-ai.js).
    const layoutRun = window.FrameUpLayoutAI?.startBrief?.({ ws, brief, signal: controller.signal }) || null;
    announce(research ? 'Designing from your brief. Checking the web for current facts first, which can take up to a minute.' : 'Designing from your brief.');
    // The server may take up to ~55 s when a brief needs a live web check.
    const timeout = setTimeout(() => controller.abort(), 60000);
    let data;
    try {
      // layouts: the AI-layouts switch (on unless ?layouts=off): the server may design a new layout for a slide no template holds.
      data = await post({ mode: 'design', workspace: ws, brief, ownPhoto: Boolean(ownPhoto), layouts: window.FrameUpLayoutAI?.enabled?.() !== false, ...(postIndex == null ? {} : { post: postIndex }) }, controller.signal);
    } catch (error) {
      clearTimeout(timeout);
      if (running !== controller) return;
      // The service failed or timed out: design from the brief's own words.
      const local = (error.fallback || error.name === 'AbortError') ? Core().localOptions(ws, brief) : [];
      if (!local.length) {
        running = null;
        fail(error.name === 'AbortError' ? new Error('That took too long. Try again, or shorten the brief.') : error);
        return;
      }
      // A carousel brief filled without AI gets slide 1 only: the later slides
      // are emptied (Put them back restores them), never left holding the last
      // brief's carousel, and the note says the rest needs a retry.
      let multi = 0;
      try { multi = ws === 'instagram' ? (Core().readSections?.(brief) || []).length : 0; } catch (err) { multi = 0; }
      data = { options: local.map((option, rank) => ({ ...option, id: `brief-local-${rank}`, rank })), photos: [], tweets: [], cutouts: [], subject: '', engine: 'local', localSlides: multi, notes: [multi >= 2 ? `Filled without AI: the AI didn’t answer, so only slide 1 uses your words as written. Try again for all ${multi} slides.` : 'Filled without AI: the AI didn’t answer, so this uses your words as written.'] };
    }
    clearTimeout(timeout);
    if (running !== controller) return;
    setSteps(false);
    markStep(3);
    // A list longer than a slide holds (5 entries, frameup-rules.js LIST) is
    // a carousel of the same template: option.carousel holds the later slides
    // (the server does it too; a local fill or an older reply is done here).
    // Not for a carousel brief: its slides are its own.
    const ownSlides = (Array.isArray(data.slides) && data.slides.length > 0) || data.slideCount > 1;
    const options = (data.options || []).filter(option => option && option.template).map(option => (ws === 'instagram' && !ownSlides && Core()?.paginate ? Core().paginate(option, ws) : option));
    if (!options.length) { running = null; fail(new Error('Nothing in that brief could fill a template. Add a name, a headline or a link.')); return; }
    const photos = [...(ownPhoto ? [ownPhoto] : []), ...(data.photos || []).map(p => ({ url: p.url, title: p.title, sourceUrl: p.sourceUrl || '', ...(p.topic ? { topic: true } : {}) }))];
    session = {
      ws, brief, options, photos, photoIndex: 0, current: -1, thumbs: [], startedAt: started,
      tweets: data.tweets || [], cutouts: data.cutouts || [], subject: data.subject || '', article: data.article || null,
      // The second person of a comparison (verified ES photo): the two-photo templates' other side.
      sidePhotos: Array.isArray(data.sidePhotos) ? data.sidePhotos : [],
      engine: data.mode === 'free' ? 'free' : (data.engine || 'ai'), notice: data.mode === 'free' ? (data.notice || 'AI is in free mode, so this was designed from your words.') : '',
      notes: data.notes || [], fixed: [], left: [], serverMs: data.ms || 0, costUsd: data.costUsd || 0,
      // The brief's own headline (Edit with AI keeps it word for word).
      intent: data.intent ? { headline: data.intent.headline || '' } : null,
      // A carousel brief's later slides (the slide strip), and a doc's posts (the post picker).
      planSlides: ws === 'instagram' && Array.isArray(data.slides) ? data.slides.map((slide, at) => (slide && slide.option ? { ...slide, at } : null)).filter(Boolean) : [],
      slideThumbs: {},
      // A reply for one post may leave the list out: the picker keeps the last one.
      posts: Array.isArray(data.posts) && data.posts.length ? data.posts.filter(item => item && Number.isInteger(item.index)) : postIndex != null && before ? before.posts : [],
      post: Number.isInteger(data.post) ? data.post : postIndex,
      directions: data.directions && typeof data.directions === 'object' ? data.directions : null,
      // Newsroom hand-off (start()): the fan page's colours for the design.
      colors: opts.colors || null,
    };
    // Which path designed it (plan-reason / plan-fast / fallback-versus / legacy), for QA.
    try { root.dataset.briefPath = data.debug?.path || ''; } catch (error) { /* no root */ }
    layoutRun?.reply(data); // LAYOUT-AI lane
    renderOptions();
    // A carousel brief: slide 1 of the carousel gets the options, the next
    // slides get theirs (frameup-brief-apply.js applySlides).
    // A long list: the first option's own carousel (same template, the next rows).
    const listSlides = ws === 'instagram' && !ownSlides && Array.isArray(options[0].carousel) ? options[0].carousel : [];
    const slides = ws === 'instagram' && Array.isArray(data.slides) && data.slides.length ? data.slides : listSlides;
    if (listSlides.length) session.listCarousel = 0;
    if (slides.length || data.slideCount > 1) { try { if (activeInstagramSlide !== 0) switchInstagramSlide(0); } catch (error) { /* not the Social editor */ } }
    session.slot = activeSlide();
    try {
      await openOption(0);
      const placed = {};
      if (slides.length) {
        const filled = await Apply().applySlides(slides, i => slideCtx(i, 0), asOneStep, placed);
        const missed = (placed.missed || []).map(slot => slot + 1);
        if (missed.length) session.notes = [`${missed.length === 1 ? `Slide ${missed[0]}` : `Slides ${missed.join(', ')}`} could not be designed from your brief, so ${missed.length === 1 ? 'it is' : 'they are'} empty.`, ...session.notes];
        const got = [...new Set(placed.slots || [])].sort((a, b) => a - b).map(slot => slot + 1);
        const gotRun = got.length && got[0] === 2 && got.every((n, i) => !i || n === got[i - 1] + 1);
        const gotText = got.length === 1 ? `Slide ${got[0]}` : gotRun ? `Slides 2-${got[got.length - 1]}` : `Slides ${got.slice(0, -1).join(', ')} and ${got[got.length - 1]}`;
        if (filled && !listSlides.length) session.notes = [`${gotText} of the carousel ${got.length === 1 ? 'was' : 'were'} filled from your brief (Undo works on each slide).`, ...session.notes];
        if (filled && listSlides.length && !session.notes.some(note => /at most \d+ entries/.test(note))) session.notes = [`A slide shows at most 5 entries, so the list continues on slide${filled > 1 ? 's' : ''} 2${filled > 1 ? `-${filled + 1}` : ''}.`, ...session.notes];
      }
      // A carousel brief of N slides: the slides after the last one still
      // holding an earlier draft are emptied (each its own undo step) so they
      // never ship with it; "Put them back" restores them in one click. The
      // last slide is the highest slot filled, so a gap (a slide that could
      // not be designed) never clears a slide just filled after it.
      const lastSlot = slides.reduce((most, s, i) => Math.max(most, Number.isInteger(s?.slot) && s.slot >= 1 ? s.slot : i + 1), 0);
      const count = data.localSlides >= 2 ? 1 : Math.min(Apply().carouselSize?.() || 10, Math.max(Number(data.slideCount) || 0, slides.length ? lastSlot + 1 : 0));
      if (count >= 2 || data.localSlides >= 2) {
        // Slots up to the last one the brief meant to fill but did not (a
        // slide that could not be designed, or a slot the reply skipped) are
        // emptied too, so an earlier design never sits inside the new carousel.
        const done = new Set(placed.slots || []);
        const gaps = Array.from({ length: Math.max(0, lastSlot) }, (_, i) => i + 1).filter(slot => !done.has(slot));
        const cleared = [...(Apply().clearSlides && gaps.length ? await Apply().clearSlides(gaps, asOneStep) : []), ...await Apply().clearSlidesAfter(count - 1, asOneStep)];
        if (cleared.length) {
          session.cleared = cleared;
          const nums = cleared.map(c => c.slot + 1);
          const run = nums.every((n, i) => !i || n === nums[i - 1] + 1);
          const which = nums.length === 1 ? `Slide ${nums[0]}` : run ? `Slides ${nums[0]}-${nums[nums.length - 1]}` : `Slides ${nums.slice(0, -1).join(', ')} and ${nums[nums.length - 1]}`;
          session.flash = { tone: 'info', text: `${which} still held an earlier design, so ${nums.length === 1 ? 'it was' : 'they were'} cleared.`, actions: [{ label: nums.length === 1 ? 'Put it back' : 'Put them back', note: 'putback' }] };
        }
      }
    } catch (error) {
      running = null;
      fail(new Error(error.message || 'The design could not be opened in the editor.'));
      return;
    }
    running = null;
    setBusy(false);
    // Newsroom page colours count for this first design only: later re-applies
    // (Edit with AI, another option, a swatch) keep what the editor chose.
    session.colors = null;
    session.readyMs = Math.round(performance.now() - started);
    root.dataset.readyMs = String(session.readyMs);
    setView('result');
    paintResult();
    announce(`Ready: ${options[0].label}. ${options.length} options. Undo returns to your previous design.`);
    renderThumbs(controller);
    // LAYOUT-AI lane: the new layouts join the options when they are ready.
    const layoutSession = session;
    layoutRun?.attach({ getSession: () => (session === layoutSession ? session : null), host: () => els.layoutSlot || null, refresh: () => { if (session === layoutSession) { renderOptions(); paintResult(); } }, announce });
    return true;
  }


  // A pool photo's face (0-1): its face box, else its head point, else the top
  // of the person's box. null when the reply has none.
  function faceFrom(p) {
    const unit = n => Number.isFinite(n) && n >= 0 && n <= 1;
    const b = p?.faceBox;
    if (b && unit(b.x) && unit(b.y) && unit(b.w) && unit(b.h) && b.w > 0 && b.h > 0) return { x: b.x + b.w / 2, y: b.y + b.h / 2, h: b.h };
    if (p?.focal && unit(p.focal.x) && unit(p.focal.y)) return { x: p.focal.x, y: p.focal.y, h: 0 };
    const f = p?.focus;
    if (f && !Array.isArray(f) && unit(f.x) && unit(f.y) && unit(f.w) && unit(f.h) && f.w > 0 && f.h > 0) return { x: f.x + f.w / 2, y: f.y + Math.min(f.h, 0.5) / 3, h: 0 };
    return null;
  }

  function ctxFor(index) {
    const photo = session.photos[session.photoIndex] || null;
    const option = session.options[index] || {};
    return {
      workspace: session.ws,
      brief: session.brief,
      subject: session.subject,
      tweets: session.tweets,
      cutouts: session.cutouts,
      photo: photo ? { url: photo.url, title: photo.title, sourceUrl: photo.sourceUrl || '', ...(Array.isArray(photo.focus) ? { focus: photo.focus } : {}) } : null,
      // Where the main photo's face is (the two-photo Cover keeps both faces clear of the headline).
      photoFace: photo ? faceFrom(photo) : null,
      // Head-to-Head / Two-Person Quote: who the main photo shows, and the other person's photo.
      photoWho: photo?.topic ? '' : (session.subject || ''),
      photoTopic: Boolean(photo?.topic),
      sidePhoto: (() => { const side = (session.sidePhotos || [])[0]; const p = side?.photos?.[0]; return p ? { url: p.url, title: p.title || side.who || '', who: side.who || '', verified: p.verified === true, face: faceFrom(p) } : null; })(),
      // Edit with AI keeps a colour pair / team on the option itself.
      palette: Number.isInteger(option.palette) ? option.palette : paletteFor(session.options, index),
      teamLocked: Boolean(option.teamLocked),
      // A design from the canvas keeps an empty photo slot empty (no team graphic).
      photoFallback: !session.fromCanvas,
      factsText: session.article?.title || '',
      // Slide 1's directions from the server plan (highlight, photo people and mood): never printed, honoured.
      ...(session.directions ? { directions: session.directions } : {}),
      // Newsroom: the page accent, first design only (frameup-brief-apply.js).
      ...(session.colors ? { colors: session.colors } : {}),
    };
  }

  // Newsroom hand-off (newsroom-handoff.js): fill the brief, attach the
  // verified ES photo (same-origin proxy, cropped around its face box) as the
  // design photo, use the page accent on this first design, then design.
  // Only called after a click in Newsroom. -> true when a design was made.
  async function start(opts = {}) {
    let missing = null;
    try { await libs(); } catch (error) { missing = error; }
    for (let i = 0; i < 50 && !mounted; i++) {
      try { mount(); } catch (error) { /* the editor is still loading */ }
      if (mounted) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!mounted || !els.input) return false;
    const brief = String(opts.brief || '').trim().slice(0, MAX_BRIEF);
    if (brief.length < 3) return false;
    els.input.value = brief;
    // A script didn't load: the panel says so, and Try again starts over.
    if (missing) { loadFailed(missing, () => start(opts)); return false; }
    const photo = opts.photo;
    const proxied = photo && typeof photo.url === 'string' && /^\/api\/es-image-search\?image=https%3A%2F%2F/.test(photo.url);
    // The face box (0..1 x, y, w, h): the apply step crops around it (setPhoto focus).
    const box = Array.isArray(photo?.face?.box) && photo.face.box.length === 4 && photo.face.box.every(n => Number.isFinite(Number(n))) ? photo.face.box.map(n => Math.min(1, Math.max(0, Number(n)))) : null;
    setOwnPhoto(proxied ? { url: photo.url, title: String(photo.title || '').slice(0, 120), sourceUrl: String(photo.sourceUrl || ''), own: true, label: 'ES photo', ...(box ? { focus: box } : {}) } : null);
    const hex = value => (/^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value).toUpperCase() : '');
    const colors = opts.palette && hex(opts.palette.accent) ? { accent: hex(opts.palette.accent) } : null;
    // true only when a design was made (run() returns early when this isn't an
    // editor or a newer run took over).
    return (await run({ brief, colors })) === true;
  }

  async function openOption(index, { reason = 'open' } = {}) {
    const A = Apply();
    const option = session.options[index];
    // An edit (Edit with AI, a rewrite, Undo) keeps a Long Quote's name tag;
    // a new design (open, pick) starts from the brief's speaker or the default.
    let ctx = { ...ctxFor(index), edit: reason !== 'open' && reason !== 'pick' };
    let fromVariation = '';
    try { fromVariation = session.ws === 'youtube' ? activeYoutubeVariation : ''; } catch (error) { fromVariation = ''; }
    // A YouTube layout keeps its own design and history: give the layout the
    // brief opens in a starting point, so Undo is there and returns to it.
    try {
      const target = session.ws === 'youtube' && option.template !== 'quote' ? option.template : '';
      if (target && target !== fromVariation && youtubeVariationStates[target]) {
        const history = getDesignHistory(youtubeVariationStates[target]);
        if (history && !history.current) {
          const snapshot = cloneDesignValue(youtubeVariationStates[target]);
          history.current = { snapshot, signature: designSignature(snapshot) };
        }
      }
    } catch (error) { /* history is optional */ }
    // Undo covers canvas designs, not the HTML widget forms: keep what was
    // there so Restore can put it back.
    if (A.isHtml(session.ws, option.template) && !session.restore?.[option.template]) {
      session.restore = { ...(session.restore || {}), [option.template]: A.widgetSnapshot(option.template) };
    }
    await asOneStep(async () => {
      await A.apply(option, ctx);
      let left = A.checks(session.ws, option);
      let fixed = [];
      if (left.length) {
        const repaired = await A.repair(session.ws, option, left, ctx);
        session.options[index] = repaired.option;
        ctx = repaired.ctx;
        fixed = repaired.fixed;
        left = repaired.left;
      }
      session.fixed = fixed;
      session.left = left;
    });
    session.current = index;
    session.paletteUsed = ctx.palette;
    const opened = session.options[index];
    applied = {
      ws: session.ws, place: A.placeKey(), template: opened.template, label: opened.label, rank: index,
      baseline: A.currentText(), at: Date.now(), brief: session.brief, engine: session.engine,
      fromVariation, variation: (() => { try { return session.ws === 'youtube' ? activeYoutubeVariation : ''; } catch (error) { return ''; } })(),
      viaSpec: session.ws === 'instagram' && Boolean(window.FrameUpSpec?.SUPPORTED?.includes(opened.template)),
    };
    track('brief-design', { from: 'brief', ws: session.ws, template: opened.template, rank: index, engine: session.engine, reason, photo: session.photos[session.photoIndex]?.own ? 'own' : (session.photos.length ? 'es' : 'none'), fixed: session.fixed.length, left: session.left.length, ms: Math.round(performance.now() - (reason === 'open' ? session.startedAt : performance.now())) }, opened.label);
    captureThumb(index);
  }
  // This option's thumbnail from the real canvas.
  function captureThumb(index) {
    const opened = session.options[index];
    const canvas = !opened || Apply().isHtml(session.ws, opened.template) ? null : document.getElementById('preview');
    if (!canvas) return;
    try {
      const out = document.createElement('canvas');
      out.width = THUMB_W;
      out.height = Math.round(THUMB_W * canvas.height / canvas.width);
      out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
      session.thumbs[index] = out.toDataURL('image/jpeg', 0.82);
    } catch (error) { /* a cross-origin photo taints the canvas: no thumb */ }
  }

  async function renderThumbs(controller) {
    const mine = session;
    const todo = mine.options.map((_, i) => i).filter(i => !mine.thumbs[i]);
    // (No option preview left to draw still leaves the slide strip: a
    // one-option carousel kept slides 2-N as grey tiles.)
    let api = null;
    if (todo.length) { try { api = await renderer(mine.ws); } catch (error) { api = null; } }
    for (const i of api ? todo : []) {
      if (session !== mine || controller.signal.aborted) return;
      try {
        // A new layout draws from its own scene (no editor frame needed).
        const option = mine.options[i];
        const shot = option.template === 'ai-layout' && option.scene && window.FrameUpLayoutAI?.snapshot
          ? await window.FrameUpLayoutAI.snapshot(option.scene, THUMB_W)
          : await api.thumb(option, ctxFor(i), THUMB_W);
        if (session !== mine) return;
        if (!shot) { els.opts.querySelector(`[data-option="${i}"]`)?.classList.remove('is-loading'); continue; }
        mine.thumbs[i] = shot.dataUrl;
        const img = els.opts.querySelector(`[data-option="${i}"] .fu-brief__thumb`);
        if (img) { img.src = shot.dataUrl; img.closest('.fu-brief__opt')?.classList.remove('is-loading'); }
      } catch (error) { /* the card keeps its label */ }
    }
    await renderSlideThumbs(controller.signal);
  }

  // The canvas shape, so the previews and their placeholders keep it.
  function canvasShape() {
    // The previews' own shape once one has loaded (newsletter options can
    // be other assets than the one on screen), else the canvas.
    const shot = [...(els.opts?.querySelectorAll('.fu-brief__thumb') || [])].find(img => img.naturalWidth);
    const canvas = document.getElementById('preview');
    const w = shot?.naturalWidth || canvas?.width || 4;
    const h = shot?.naturalHeight || canvas?.height || 5;
    return { ratio: `${w} / ${h}`, wide: w / h > 1.2 };
  }
  function paintShape() {
    const shape = canvasShape();
    dock?.style.setProperty('--fb-ar', shape.ratio);
    if (els.opts) els.opts.dataset.shape = shape.wide ? 'wide' : 'tall';
    dock?.querySelector('.fu-brief__skeletons')?.setAttribute('data-shape', shape.wide ? 'wide' : 'tall');
  }

  function renderOptions() {
    paintShape();
    els.opts.innerHTML = session.options.map((option, i) => {
      const html = Apply().isHtml(session.ws, option.template);
      return `
      <button type="button" class="fu-brief__opt${html ? ' is-html' : ' is-loading'}" role="radio" aria-checked="false" data-option="${i}" aria-label="${esc(`${option.label}${i === 0 ? ', best match' : ''}: ${option.why}`)}" title="${esc(`${option.label}: ${option.why}`)}">
        <span class="fu-brief__thumb-box">${html ? `<span class="fu-brief__thumb-html" aria-hidden="true">${ICON.code}<span>HTML</span></span>` : '<img class="fu-brief__thumb" alt="">'}</span>
        <span class="fu-brief__opt-text">
          <span class="fu-brief__opt-meta">${i === 0 ? 'Best match' : ''}${option.isNewLayout ? ` <span class="fu-layout-badge">${option.isTeamLayout ? 'Team layout' : 'New layout'}</span>` : ''}</span>
          <span class="fu-brief__opt-label">${esc(option.label)}</span>
        </span>
      </button>`;
    }).join('');
  }

  // ─── The carousel's slides (the slide strip) ─────────────────────────────
  // A carousel brief (the server's slides) or a long list spread over slides:
  // slide 1 plus the later slides, in order, within what the carousel holds
  // (frameup-rules.js LIST.maxSlides and the editor's own slide count).
  const activeSlide = () => { try { return Number(activeInstagramSlide) || 0; } catch (error) { return 0; } };
  function maxSlides() {
    let editor = 0;
    try { editor = instagramSlideStates.length; } catch (error) { editor = 0; }
    const rule = Number(window.FrameUpRules?.LIST?.maxSlides) || 10;
    return editor ? Math.min(rule, editor) : rule;
  }
  function slideList() {
    if (!session || session.ws !== 'instagram' || session.fromCanvas) return [];
    const option = session.options[session.current] || session.options[0];
    const list = Number.isInteger(session.listCarousel) && Array.isArray(option?.carousel) && option.carousel.length ? option.carousel : (session.planSlides || []);
    if (!list.length) return [];
    const max = maxSlides();
    const out = new Map([[0, { slot: 0, label: option?.label || '' }]]);
    list.forEach((slide, i) => {
      const slot = Number.isInteger(slide.slot) ? slide.slot : i + 1;
      if (slot > 0 && slot < max && !out.has(slot)) out.set(slot, { slot, label: slide.option?.label || '', option: slide.option, at: Number.isInteger(slide.at) ? slide.at : i });
    });
    return [...out.values()].sort((a, b) => a.slot - b.slot);
  }
  // Slide previews: from the real canvas when you are on that slide, else
  // drawn in the hidden renderer from the slide's design.
  async function renderSlideThumbs(signal) {
    const mine = session;
    const todo = slideList().filter(item => item.slot > 0 && item.option && !mine.slideThumbs[item.slot]);
    if (!todo.length) return;
    let api;
    try { api = await renderer(mine.ws); } catch (error) { return; }
    for (const item of todo) {
      if (session !== mine || signal?.aborted || mine.slideThumbs[item.slot]) continue;
      try {
        const base = slideCtx(item.at, Number.isInteger(mine.listCarousel) ? mine.listCarousel : 0);
        // (The same directions and X links the slide was filled with.)
        const ctx = { ...base, ...(item.directions ? { directions: item.directions } : {}), ...(Array.isArray(item.tweets) && item.tweets.length ? { slideTweets: item.tweets } : {}) };
        const shot = await api.thumb(item.option, ctx, SLIDE_W);
        if (session !== mine || !shot || mine.slideThumbs[item.slot]) continue;
        mine.slideThumbs[item.slot] = shot.dataUrl;
        paintSlides();
      } catch (error) { /* the slide keeps its number */ }
    }
  }
  function captureSlide() {
    if (!session || running || !dockOpen) return;
    const slot = activeSlide();
    const list = slideList();
    if (!list.some(item => item.slot === slot)) return;
    const canvas = document.getElementById('preview');
    if (!canvas?.width) return;
    try {
      const out = document.createElement('canvas');
      out.width = SLIDE_W;
      out.height = Math.round(SLIDE_W * canvas.height / canvas.width);
      out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
      session.slideThumbs[slot] = out.toDataURL('image/jpeg', 0.8);
    } catch (error) { return; /* a cross-origin photo taints the canvas */ }
    paintSlides();
  }
  let captureTimer = null;
  function captureSoon(ms = 450) {
    if (!session || session.ws !== 'instagram' || !slideList().length) return;
    clearTimeout(captureTimer);
    captureTimer = setTimeout(captureSlide, ms);
  }
  let slidesKey = '';
  function paintSlides() {
    if (!els.slides) return;
    const list = view === 'result' ? slideList() : [];
    els.slides.hidden = !list.length;
    if (!list.length) { slidesKey = ''; els.slideList.innerHTML = ''; return; }
    const now = activeSlide();
    const key = list.map(item => `${item.slot}:${item.label}`).join('|');
    if (key !== slidesKey) {
      slidesKey = key;
      const hadFocus = els.slideList.contains(document.activeElement) ? document.activeElement.dataset.slide : null;
      els.slideList.innerHTML = list.map((item, i) => `
        <button type="button" class="fu-brief__slide" data-slide="${item.slot}" aria-label="${esc(`Slide ${i + 1} of ${list.length}${item.label ? `: ${item.label}` : ''}`)}" title="${esc(`Slide ${i + 1}${item.label ? ` · ${item.label}` : ''}`)}">
          <span class="fu-brief__slide-thumb"><img class="fu-brief__slide-img" alt=""></span>
          <span class="fu-brief__slide-num" aria-hidden="true">${i + 1}</span>
        </button>`).join('');
      if (hadFocus != null) els.slideList.querySelector(`[data-slide="${hadFocus}"]`)?.focus({ preventScroll: true });
    }
    els.slideList.querySelectorAll('.fu-brief__slide').forEach(button => {
      const slot = Number(button.dataset.slide);
      const on = slot === now;
      if (on) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
      button.tabIndex = on || (!list.some(item => item.slot === now) && slot === 0) ? 0 : -1;
      const src = session.slideThumbs[slot] || (slot === 0 ? session.thumbs[session.current] : '');
      const img = button.querySelector('img');
      if (src && img.getAttribute('src') !== src) img.src = src;
      button.classList.toggle('is-loading', !src);
    });
    const at = list.findIndex(item => item.slot === now);
    els.slideHint.textContent = at >= 0 ? `Slide ${at + 1} of ${list.length} is open` : `${list.length} slides`;
  }
  function goSlide(slot) {
    // Not while a design or an edit is being applied: it would land on the slide you switched to.
    if (!session || running || !Number.isInteger(slot) || root?.classList.contains('is-busy') || window.FrameUpBriefEdit?.busy?.()) return;
    try { if (activeSlide() !== slot) switchInstagramSlide(slot); } catch (error) { return; }
    paintResult();
    captureSoon();
    const list = slideList();
    const at = list.findIndex(item => item.slot === slot);
    announce(`Slide ${at + 1} of ${list.length} is on the canvas.`);
  }
  // The slide the brief's design lives on (slide 1 of a carousel; for one
  // design, the slide that was open when it was made).
  const homeSlot = () => (session && Number.isInteger(session.slot) ? session.slot : 0);
  // The alternatives, Rewrite, Swap photo and Edit with AI on the design
  // itself belong to that slide: they go back to it first, so they never
  // land on another slide.
  function toHome() {
    if (!session || session.ws !== 'instagram' || activeSlide() === homeSlot()) return;
    try { switchInstagramSlide(homeSlot()); } catch (error) { /* not the Social editor */ }
  }
  // Another slide is open: Edit with AI changes that slide on its own.
  // -> { slot, number } or null.
  function slideScope() {
    if (!session || session.ws !== 'instagram') return null;
    const slot = activeSlide();
    if (slot === homeSlot()) return null;
    const at = slideList().findIndex(item => item.slot === slot);
    return { slot, number: at >= 0 ? at + 1 : slot + 1 };
  }
  // The apply context of a later slide: the same one the carousel was
  // filled with (i: the slide's place in the list the server sent).
  function slideCtx(i, index = 0) {
    const p = session.photos[(session.photoIndex + i + 1) % Math.max(1, session.photos.length)] || session.photos[session.photoIndex];
    // (Slide 1's directions stay on slide 1: a later slide gets its own from the plan.)
    const { directions, ...base } = ctxFor(index);
    return { ...base, photo: p ? { url: p.url, title: p.title, sourceUrl: p.sourceUrl || '' } : null, palette: 0 };
  }

  // A warning about the words (e.g. too long) is stale once the words
  // changed and nothing checked them again: it is dropped.
  function freshWarnings(next, prev) {
    if (!next || !prev || !Array.isArray(next.warnings) || !next.warnings.length) return next;
    const text = o => JSON.stringify([o.lines || [], o.fields || {}, o.listicle || null]);
    const same = JSON.stringify(next.warnings) === JSON.stringify(prev.warnings || []);
    return same && text(next) !== text(prev) ? { ...next, warnings: [] } : next;
  }

  // ─── Notes: what needs you first, at most two, the rest one click away ──
  // Above the result: the note that needs an answer, the AI-limit notice and
  // what is still wrong. Below Edit with AI, quietly: the rest (option
  // warnings, server notes, what was adjusted). A note the slide strip
  // already says (the carousel's "slides 2-N were filled") goes last.
  let notesOpen = false;
  const SAID_BY_STRIP = /\bof the carousel (?:was|were) filled\b/i;
  function paintNotes() {
    if (!session) return;
    const option = session.options[session.current] || session.options[0];
    const all = noteList({ notes: session.notes, warnings: option?.warnings || [], fixed: session.fixed, left: session.left, notice: session.notice });
    const strip = slideList().length > 0;
    const said = note => (strip && SAID_BY_STRIP.test(note.text) ? 1 : 0);
    const lead = all.filter(note => note.lead);
    const rest = all.filter(note => !note.lead).sort((a, b) => said(a) - said(b));
    const flash = session.flash;
    const flashHtml = flash ? `<li class="fu-brief__note fu-brief__note--act" data-tone="${flash.tone || 'info'}" role="status"><span class="fu-brief__note-text">${esc(flash.text)}</span>${(flash.actions || []).length ? `<span class="fu-brief__note-acts">${flash.actions.map(a => `<button type="button" class="fu-brief__btn fu-brief__note-btn"${a.how ? ` data-how="${esc(a.how)}"` : ''}${a.note ? ` data-brief-note="${esc(a.note)}"` : ''}>${esc(a.label)}</button>`).join('')}</span>` : ''}</li>` : '';
    const leadRoom = Math.max(0, NOTES_SHOWN - (flash ? 1 : 0));
    const restRoom = Math.max(0, leadRoom - lead.length);
    const extra = Math.max(0, lead.length - leadRoom) + Math.max(0, rest.length - restRoom);
    const li = (note, shown) => `<li class="fu-brief__note" data-tone="${note.tone}"${shown || notesOpen ? '' : ' hidden'}>${esc(note.text)}</li>`;
    const more = extra ? `<li class="fu-brief__notes-more"><button type="button" class="fu-brief__link" data-brief="notes-more" aria-expanded="${notesOpen}">${notesOpen ? 'Show fewer notes' : `Show ${extra} more note${extra > 1 ? 's' : ''}`}</button></li>` : '';
    els.notes.innerHTML = flashHtml + lead.map((note, i) => li(note, i < leadRoom)).join('') + (rest.length ? '' : more);
    els.notes.hidden = !lead.length && !flash;
    els.quietNotes.innerHTML = rest.map((note, i) => li(note, i < restRoom)).join('') + (rest.length ? more : '');
    els.quietNotes.hidden = !rest.length;
  }

  // ─── A doc with several posts: pick the one to design ─────────────────────
  function paintPosts() {
    const posts = session?.posts || [];
    els.posts.hidden = posts.length < 2;
    if (posts.length < 2) { els.postSelect.innerHTML = ''; return; }
    const chosen = posts.some(item => item.index === session.post) ? session.post : posts[0].index;
    els.postSelect.innerHTML = posts.map((item, i) => `<option value="${item.index}"${item.index === chosen ? ' selected' : ''}>${esc(`Post ${i + 1}${item.title ? ` · ${item.title}` : ''}${Array.isArray(item.slides) && item.slides.length > 1 ? ` (${item.slides.length} slides)` : ''}`)}</option>`).join('');
    els.postSelect.value = String(chosen);
  }

  function paintResult() {
    if (!session) return;
    const option = session.options[session.current] || session.options[0];
    paintShape();
    // Why the picked alternative fits, under the previews (its name is on its preview).
    els.why.textContent = option.why || '';
    els.opts.querySelectorAll('.fu-brief__opt').forEach(button => {
      const i = Number(button.dataset.option);
      const on = i === session.current;
      button.setAttribute('aria-checked', String(on));
      button.tabIndex = on ? 0 : -1;
      const img = button.querySelector('.fu-brief__thumb');
      if (session.thumbs[i] && img && img.src !== session.thumbs[i]) { img.src = session.thumbs[i]; button.classList.remove('is-loading'); }
    });
    const html = Apply().isHtml(session.ws, option.template);
    const kind = photoKindOf(option);
    const hasPhoto = Boolean(kind) || (html && ['ticker', 'trivia'].includes(option.template) && session.photos.some(p => p.sourceUrl))
      // LAYOUT-AI lane: an AI layout with a photo slot swaps it (frameup-layout-ai.js takes state.photo).
      || (option.template === 'ai-layout' && (option.scene?.layers || []).some(l => l.type === 'photo'));
    const saveTpl = dock.querySelector('[data-brief="save-template"]');
    if (saveTpl) saveTpl.hidden = option.template !== 'ai-layout';
    // An action that can't run is not shown (a greyed button reads as broken).
    // Another slide of the carousel is open: slide 1's alternatives fold to
    // one line, and Rewrite / Swap photo (slide 1's) step aside; Edit with
    // AI changes the open slide.
    const scope = slideScope();
    const swap = hasPhoto ? swapState(option, kind) : { off: true, title: 'This template has no photo', sides: [] };
    const swapOff = !hasPhoto || swap.off || Boolean(scope);
    els.swap.hidden = swapOff;
    els.swapWrap.hidden = swapOff;
    els.swap.dataset.off = String(swapOff);
    els.swap.disabled = swapOff;
    els.swap.title = swap.title;
    // Two photos: the button opens a menu to pick the side (no chevron: the
    // label would not fit at 1024).
    if (kind === 'two' && !swapOff) {
      els.swap.setAttribute('aria-haspopup', 'menu');
      if (!els.swap.hasAttribute('aria-expanded')) els.swap.setAttribute('aria-expanded', 'false');
      // Rebuilt only when it changes (a repaint never drops focus from an open menu).
      const menu = swap.sides.map(s => `<button type="button" role="menuitem" data-side="${s.side}"${s.next ? '' : ' disabled'} title="${esc(s.title)}">${esc(s.label)}</button>`).join('');
      if (els.swapMenu._html !== menu) { els.swapMenu.innerHTML = menu; els.swapMenu._html = menu; }
    } else {
      els.swap.removeAttribute('aria-haspopup');
      els.swap.removeAttribute('aria-expanded');
      els.swapMenu.hidden = true;
      els.swapMenu.innerHTML = '';
      els.swapMenu._html = '';
    }
    els.restoreBtn.hidden = !(html && session.restore?.[option.template]);
    const single = session.options.length < 2;
    els.another.dataset.off = String(single);
    els.another.disabled = single;
    // A design opened from the canvas: no alternatives, Edit with AI leads.
    const canvasOnly = Boolean(session.fromCanvas);
    els.result.classList.toggle('is-canvas', canvasOnly);
    // One design and no others: nothing to pick, so no alternatives section.
    els.alts.hidden = canvasOnly || single;
    els.optsHead.hidden = canvasOnly;
    els.opts.hidden = canvasOnly || Boolean(scope);
    els.why.hidden = canvasOnly || Boolean(scope) || !option.why;
    els.another.hidden = single || Boolean(scope);
    els.slideOne.hidden = !scope;
    els.alts.classList.toggle('is-folded', Boolean(scope));
    els.rewrite.closest('.fu-brief__menu-wrap').hidden = canvasOnly || !session.brief || Boolean(scope);
    // On a carousel the alternatives are slide 1's: the heading says so.
    const slides = slideList();
    els.alts.querySelector('#fu-brief-opts-label').textContent = slides.length ? 'Alternatives for slide 1' : 'Alternatives';
    const shownActs = [...els.actions.querySelectorAll('.fu-brief__act')].filter(button => !button.hidden && !button.closest('[hidden]')).length;
    els.actions.hidden = !shownActs;
    els.actions.dataset.count = String(shownActs);
    paintPosts();
    paintNotes();
    paintSlides();
    if (slides.length) captureSoon();
    // A new note that needs an answer is brought into view once.
    const flash = session.flash;
    if (flash && !flash.seen) {
      flash.seen = true;
      requestAnimationFrame(() => { try { els.notes.querySelector('.fu-brief__note--act')?.scrollIntoView({ block: 'nearest' }); } catch (error) { /* older browsers */ } });
    }
    try { window.FrameUpBriefEdit?.paint?.(); } catch (error) { /* the edit box is optional */ }
    paintEditMissing(html);
    paintStrip();
  }
  // Edit with AI didn't load: a note with Try again in its place (Reload
  // after a second failure). Once it loads, frameup-brief-edit.js builds the box.
  let editRetries = 0;
  function paintEditMissing(html) {
    if (window.FrameUpBriefEdit || !editFailed || !els.editBox) return;
    els.editBox.hidden = Boolean(html);
    const reload = editRetries > 0;
    els.editBox.innerHTML = `<p class="fu-brief__edit-status" data-tone="warn">Edit with AI didn’t load. Check your connection and try again.</p>
      <button type="button" class="fu-brief__btn is-quiet fu-brief__edit-retry" data-brief="edit-retry" data-reload="${reload}">${reload ? 'Reload' : 'Try again'}</button>`;
  }
  async function retryEdit() {
    const button = els.editBox.querySelector('[data-brief="edit-retry"]');
    if (button?.dataset.reload === 'true') { location.reload(); return; }
    if (button) { button.disabled = true; button.textContent = 'Loading…'; }
    try {
      await editLibs();
      announce('Edit with AI is ready.');
    } catch (error) {
      editRetries += 1;
      announce('Edit with AI still didn’t load. Reload the page to try again.');
    }
    if (session && view === 'result') paintResult();
    // Focus stays on the box: the edit input, or the new Reload button.
    requestAnimationFrame(() => {
      if (window.FrameUpBriefEdit) window.FrameUpBriefEdit.focus?.();
      else els.editBox.querySelector('[data-brief="edit-retry"]')?.focus({ preventScroll: true });
    });
  }

  async function pick(index) {
    if (!session || running || index === session.current || !session.options[index]) return;
    setBusy(true);
    try {
      toHome();
      await openOption(index, { reason: 'pick' });
      await listCarouselFor(index);
      // Slide 1 changed; a long list's later slides follow the option too.
      if (Number.isInteger(session.listCarousel)) { session.slideThumbs = {}; renderSlideThumbs(); } else delete session.slideThumbs[0];
      announce(`Opened ${session.options[index].label}.`);
    } catch (error) {
      window.showToast?.(error.message || 'That option could not be opened.', 'error');
    }
    setBusy(false);
    paintResult();
  }
  // A long list's carousel follows the option picked: the list option's own
  // later slides (same template, the next rows), or, when the option picked
  // has none, the slides the previous list filled are emptied (each its own
  // undo step) so rows 6-10 never ship under another design.
  async function listCarouselFor(index) {
    if (!session || session.ws !== 'instagram' || !Number.isInteger(session.listCarousel)) return;
    const later = Array.isArray(session.options[index]?.carousel) ? session.options[index].carousel : [];
    const before = session.options[session.listCarousel]?.carousel?.length || 0;
    const A = Apply();
    if (later.length) await A.applySlides(later, i => slideCtx(i, index), asOneStep);
    if (before > later.length) await A.clearSlidesAfter(later.length, asOneStep);
    session.listCarousel = index;
  }
  function another() {
    if (!session) return;
    pick((session.current + 1) % session.options.length);
  }

  // The flash note's own buttons.
  async function noteAction(what) {
    if (!session || running) return;
    if (/^post:-?\d+$/.test(what)) { session.flash = null; run({ brief: sentBrief, post: Number(what.slice(5)) }); return; }
    if (what === 'post-keep') { session.flash = null; paintResult(); return; }
    if (what === 'putback' && session.cleared?.length) {
      setBusy(true);
      const back = await Apply().putBackSlides(session.cleared, asOneStep).catch(() => 0);
      session.cleared = null;
      session.flash = back ? { tone: 'good', text: back === 1 ? 'The earlier slide is back.' : `The ${back} earlier slides are back.` } : { tone: 'warn', text: 'Those slides could not be put back. Undo on each slide still works.' };
      announce(session.flash.text);
      setBusy(false);
      paintResult();
    }
  }

  async function rewrite(how) {
    if (!session || running) return;
    const option = session.options[session.current];
    // LAYOUT-AI lane: Rewrite on an AI layout is an asked-for copy edit through Edit with AI.
    if (option?.template === 'ai-layout' && window.FrameUpBriefEdit?.run) {
      toHome();
      const ask = { shorter: 'Shorten the headline', punchier: 'Rewrite the headline to be punchier', formal: 'Rewrite the headline in a more formal tone' }[how] || 'Rewrite the headline';
      window.FrameUpBriefEdit.focus?.();
      await window.FrameUpBriefEdit.run(ask);
      return;
    }
    toHome();
    setBusy(true);
    session.flash = null;
    const label = { shorter: 'Making it shorter', punchier: 'Making it punchier', formal: 'Making it more formal' }[how] || 'Rewriting';
    announce(`${label}…`);
    els.why.textContent = `${label}…`;
    try {
      const data = await post({ mode: 'rewrite', workspace: session.ws, brief: session.brief, how, option: { ...option, tweets: session.tweets.map(t => ({ text: t.text })) } });
      session.options[session.current] = freshWarnings({ ...data.option, label: option.label, why: option.why }, option);
      delete session.thumbs[session.current];
      await openOption(session.current, { reason: `rewrite-${how}` });
      announce('Rewritten. Undo brings back the previous text.');
    } catch (error) {
      // Said in the panel, with the other rewrites one click away (live QA:
      // Punchier's "no better version" 422 showed nothing anyone noticed).
      const names = { shorter: 'shorter', punchier: 'punchier', formal: 'more formal' };
      const others = Object.keys(names).filter(k => k !== how).map(k => ({ label: k === 'formal' ? 'More formal' : k.charAt(0).toUpperCase() + k.slice(1), how: k }));
      const same = error.reason === 'same' || /^No (?:better|\w+(?: \w+)?) version/i.test(error.message || '');
      session.flash = same
        ? { tone: 'warn', text: `No ${names[how] || 'new'} version this time: the AI kept the same words. Try another rewrite.`, actions: others }
        : { tone: 'warn', text: error.message || 'The rewrite failed.', actions: [{ label: 'Try again', how }, ...others.slice(0, 1)] };
      announce(session.flash.text);
    }
    setBusy(false);
    paintResult();
  }

  // ─── Swap photo ──────────────────────────────────────────────────────────
  // What it changes depends on the template (frameup-brief-core.js photoKind,
  // audit X3): 'one' the main photo (the next checked one); 'two' the photo
  // on the side picked from a menu (Two-Person Quote, Head-to-Head); 'slots'
  // opens the row / panel photo picker (Stat Table, Three-Up); 'backdrop' the
  // blurred photo behind Multiple Tweets (each checked photo, then none).
  const photoKindOf = option => (option ? (Core()?.photoKind ? Core().photoKind(session.ws, option.template) : (Core()?.templateOf(session.ws, option.template)?.photo ? 'one' : '')) : '');
  const absUrl = url => { try { return new URL(url, location.href).href; } catch (error) { return String(url || ''); } };
  // A photo that failed to load is skipped by the next Swap photo (else every
  // click would retry it: the next photo is worked out from what is on screen).
  const broken = url => Boolean(url && session?.brokenPhotos?.includes(url));
  // Two photos: each side's checked photos (a side only takes its own
  // person's; your own photo fits either; names that match no photo: any).
  function sideChoices(option) {
    const A = Apply();
    const people = [
      ...session.photos.filter(p => !p.topic).map(p => ({ url: p.url, title: p.title, sourceUrl: p.sourceUrl || '', who: p.own ? '' : session.subject || '', own: Boolean(p.own) })),
      ...(session.sidePhotos || []).flatMap(side => (side.photos || []).map(p => ({ url: p.url, title: p.title || side.who || '', sourceUrl: p.sourceUrl || '', who: side.who || '' }))),
    ].filter((p, i, all) => p.url && !broken(p.url) && all.findIndex(o => o.url === p.url) === i);
    const at = people.map(p => (p.own ? -2 : A.sideIndex(option, p.who)));
    const matched = at.some(i => i >= 0);
    return ['a', 'b'].map((side, k) => {
      const pool = people.filter((p, i) => at[i] === k || at[i] === -2 || (!matched && at[i] === -1));
      const cur = pool.findIndex(p => absUrl(p.url) === A.sidePhotoSrc(side));
      const next = pool.length && !(cur >= 0 && pool.length < 2) ? pool[(cur + 1) % pool.length] : null;
      const name = String(option.fields?.[side]?.name || '').trim();
      const where = k ? 'Bottom' : 'Top';
      return {
        side, next, n: next ? pool.indexOf(next) + 1 : 0, of: pool.length, where, name,
        label: name ? `${where}: ${name}` : `${where} photo`,
        title: next ? `Use the next checked photo${name ? ` of ${name}` : ''}` : `No other checked photo${name ? ` of ${name}` : ''}`,
      };
    });
  }
  // Backdrop: the next checked photo after the one showing, then none.
  function backdropNext() {
    const now = Apply().sidePhotoSrc('a');
    const at = now ? session.photos.findIndex(p => absUrl(p.url) === now) : -1;
    let i = now ? at + 1 : 0;
    while (session.photos[i] && broken(session.photos[i].url)) i += 1;
    return { on: Boolean(now), photo: session.photos[i] || null, index: session.photos[i] ? i : -1 };
  }
  // -> { off, title, sides } for the Swap photo button.
  function swapState(option, kind) {
    if (kind === 'two') {
      const sides = sideChoices(option);
      const off = !sides.some(s => s.next);
      return { off, sides, title: off ? 'No other checked photos for this brief' : 'Choose which photo to swap' };
    }
    if (kind === 'slots') return { off: false, title: `Pick the photo for each ${option.template === 'stat-table' ? 'row' : 'panel'}` };
    if (kind === 'backdrop') {
      const next = backdropNext();
      return { off: !next.on && !next.photo, title: next.photo ? (next.on ? 'Use the next checked photo as the backdrop' : 'Add a checked photo as the blurred backdrop') : next.on ? 'Clear the backdrop' : 'No checked photos for this brief' };
    }
    const off = session.photos.length < 2;
    return { off, title: off ? 'No other checked photos for this brief' : 'Use the next checked photo' };
  }
  // Stat Table / Three-Up: a photo per row / panel with its own picker
  // (social-templates-4-editor.js). Opens the template fields and the ES Image
  // Pool search of the first slot with no photo (else the first slot).
  function openSlotPicker(option) {
    const type = option.template;
    const data = window.ESSocialTpl4?.dataOf?.(type);
    const items = (type === 'stat-table' ? data?.rows : data?.panels) || [];
    const index = Math.max(0, items.findIndex(item => !item?.photo?.src));
    openFields();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const fields = document.getElementById(`${type}-fields`);
      const box = fields?.querySelector(`[data-tpl4-pool-box="${index}"]`);
      if (box && !box.hidden) box.querySelector('input')?.focus();
      else fields?.querySelector(`[data-tpl4-pool="${index}"]`)?.click();
      try { fields?.querySelector(`[data-tpl4-slot="${index}"]`)?.scrollIntoView({ block: 'nearest' }); } catch (error) { /* scrolling is a nicety */ }
    }));
    announce(`Pick the photo for ${type === 'stat-table' ? 'row' : 'panel'} ${index + 1}: its ES Image Pool search is open in the template fields.`);
  }
  async function swapPhoto(side = '') {
    if (!session || running) return;
    const option = session.options[session.current];
    if (!option) return;
    const kind = photoKindOf(option);
    if (kind === 'slots') { openSlotPicker(option); return; }
    if (kind === 'two' && !side) { toggleMenu(els.swapMenu, els.swap); return; }
    let photo = null;
    let said = '';
    if (kind === 'two') {
      const pick = sideChoices(option).find(s => s.side === side);
      if (!pick?.next) return;
      photo = pick.next;
      said = `${pick.where} photo${pick.name ? ` (${pick.name})` : ''}: ${pick.n} of ${pick.of}.`;
    } else if (kind === 'backdrop') {
      const next = backdropNext();
      if (!next.photo && !next.on) return;
      photo = next.photo;
      said = photo ? `Backdrop: photo ${next.index + 1} of ${session.photos.length}.` : 'Backdrop cleared.';
    } else {
      if (session.photos.length < 2) return;
      session.photoIndex = (session.photoIndex + 1) % session.photos.length;
      photo = session.photos[session.photoIndex];
      said = photo.own ? 'Using your photo.' : `Photo ${session.photoIndex + 1} of ${session.photos.length}.`;
    }
    toHome();
    setBusy(true);
    try {
      await asOneStep(() => Apply().serial(async () => {
        if (!photo) await Apply().setPhoto(null);
        else await Apply().swapPhoto(session.ws, option, photo, kind === 'two' ? { side } : {});
        render();
        try { flushPendingRender(); } catch (error) { /* ignore */ }
      }));
      // A photo of the brief's subject (or the backdrop) is now its photo for
      // the other options too. Cleared backdrop: the brief's photo stays.
      if ((kind === 'two' || kind === 'backdrop') && photo) { const k = session.photos.findIndex(p => p.url === photo.url); if (k >= 0) session.photoIndex = k; }
      announce(said);
    } catch (error) {
      // Only a photo that failed to load is skipped next time (loadOrThrow in
      // frameup-brief-apply.js tags it with photoUrl), not any other error.
      if ((kind === 'two' || kind === 'backdrop') && error?.photoUrl) session.brokenPhotos = [...(session.brokenPhotos || []), error.photoUrl];
      window.showToast?.('That photo could not be loaded.', 'error');
    }
    setBusy(false);
    paintResult();
  }

  // Export lives in the editor's own Export row (above the panel; the top bar
  // on phones). HTML widgets are copied there, not exported as images: the
  // learning row for a widget from a brief is logged here.
  document.addEventListener('click', event => {
    if (!event.target.closest?.('#widget-copy-btn')) return;
    const option = session?.options[session.current];
    if (!session || !option || !Apply()?.isHtml(session.ws, option.template)) return;
    const value = originNow()?.value;
    if (!value) track('brief-export', { from: 'brief', ws: session.ws, template: option.template, rank: session.current, kept: true, changed: 0, engine: session.engine, dest: 'clipboard' }, option.label);
  }, true);

  function restoreWidget() {
    const option = session?.options[session.current];
    const saved = option ? session.restore?.[option.template] : null;
    if (!saved) return;
    const target = { list: () => listBuilderState, list2: () => list2BuilderState, ticker: () => tickerBuilderState, trivia: () => triviaBuilderState }[option.template]?.();
    if (!target) return;
    Object.assign(target, JSON.parse(JSON.stringify(saved)));
    try { window.FrameUpAutosave?.applyBuilders?.({ [option.template]: target }); } catch (error) { /* forms only */ }
    try { renderWidgetPreview(); } catch (error) { /* preview only */ }
    delete session.restore[option.template];
    applied = null;
    paintResult();
    announce('Restored what was there before.');
  }


  // ─── Edit with AI (frameup-brief-edit.js) ────────────────────────────────
  // The edit box lives in the result panel; these are the only ways it
  // changes the brief's state: put an edited option on the canvas as ONE undo
  // step (the same open path as picking an option: checks, repair, thumbnail),
  // and start a session from a design that is already on the canvas.
  // ops: style-only edits (line breaks, position, colours, team, layout,
  // photo) are applied in place, so what the person set by hand stays.
  // missed: an array that gets why a photo did not go on when other changes did.
  async function applyEdit(option, { photos = [], photoIndex = null, reason = 'ai-edit', ops = null, missed = null } = {}) {
    if (!session || running) throw new Error('Wait for the design to finish first.');
    const index = session.current >= 0 ? session.current : 0;
    photos.forEach(photo => { if (photo?.url && !session.photos.some(p => p.url === photo.url)) session.photos.push(photo); });
    const photoBefore = session.photoIndex;
    if (Number.isInteger(photoIndex) && session.photos[photoIndex]) session.photoIndex = photoIndex;
    toHome();
    session.options[index] = freshWarnings(option, session.options[index]);
    option = session.options[index];
    delete session.thumbs[index];
    setBusy(true);
    try {
      const A = Apply();
      if (ops && A.canApplyInPlace?.(ops)) {
        // A photo that did not go on (frameup-brief-apply.js applyInPlace
        // throws why): the brief keeps the photo it had.
        const ctx = { ...ctxFor(index), missed: [] };
        try { await asOneStep(() => A.serial(() => A.applyInPlace(session.ws, option, ops, ctx))); } catch (error) { session.photoIndex = photoBefore; throw error; }
        // The other changes went on but the photo did not: its index goes back too.
        if (ctx.missed.length) { session.photoIndex = photoBefore; if (Array.isArray(missed)) missed.push(...ctx.missed); }
        session.current = index;
        captureThumb(index);
      } else {
        await openOption(index, { reason });
      }
    } finally {
      setBusy(false);
      paintResult();
      // The option card's thumbnail follows the design.
      const img = els.opts.querySelector(`[data-option="${index}"] .fu-brief__thumb`);
      if (img && session.thumbs[index]) img.src = session.thumbs[index];
    }
    return session.options[index];
  }
  // Edit with AI on another slide of the carousel (slideScope): that slide
  // alone changes, as one undo step. Slide 1's alternatives, thumbnails and
  // the session's options stay as they are.
  async function applySlideEdit(option, { slot, ops = null, photo = null, missed = null } = {}) {
    if (!session || running) throw new Error('Wait for the design to finish first.');
    if (!Number.isInteger(slot) || slot === homeSlot()) throw new Error('That edit belongs to the design itself.');
    try { if (activeSlide() !== slot) switchInstagramSlide(slot); } catch (error) { throw new Error('That slide could not be opened.'); }
    const A = Apply();
    const ctx = { ...ctxFor(session.current >= 0 ? session.current : 0), photo: photo?.url ? { url: photo.url, title: photo.title || '', sourceUrl: photo.sourceUrl || '' } : null, palette: Number.isInteger(option.palette) ? option.palette : 0, photoFallback: false, missed: [] };
    setBusy(true);
    try {
      await asOneStep(async () => {
        if (ops && A.canApplyInPlace?.(ops)) { await A.serial(() => A.applyInPlace(session.ws, option, ops, ctx)); if (ctx.missed.length && Array.isArray(missed)) missed.push(...ctx.missed); return; }
        await A.apply(option, ctx);
        const left = A.checks(session.ws, option);
        if (left.length) await A.repair(session.ws, option, left, ctx);
      });
    } finally {
      setBusy(false);
      delete session.slideThumbs?.[slot];
      paintResult();
      captureSoon(200);
    }
    return option;
  }
  // A design on the canvas becomes a one-option session (no brief).
  async function editCanvas() {
    const ws = page();
    const read = window.FrameUpBriefEdit?.readCanvas?.();
    if (!EDITORS.has(ws) || !read?.option) { window.showToast?.('Edit with AI works on Design from a brief templates. Pick one of those first.', 'info'); return; }
    try { await libs(); } catch (error) { loadFailed(error, () => editCanvas()); return; }
    loadFails = 0;
    session = {
      ws, brief: '', options: [read.option], photos: read.photos || [], photoIndex: 0, current: 0, thumbs: [], startedAt: performance.now(),
      tweets: read.tweets || [], cutouts: read.cutouts || [], subject: read.subject || '', article: null,
      engine: 'canvas', notice: '', notes: [], fixed: [], left: [], serverMs: 0, costUsd: 0, fromCanvas: true, slot: activeSlide(),
    };
    notesOpen = false;
    sentBrief = '';
    editing = false;
    renderOptions();
    setView('result');
    openDock('none');
    paintResult();
    requestAnimationFrame(() => window.FrameUpBriefEdit?.focus?.());
  }

  // ─── Mount / unmount with the page ───────────────────────────────────────
  function available(ws) {
    const core = Core();
    // Before the core loads (first paint) every editor has brief templates.
    return EDITORS.has(ws) && (!core || Object.keys(core.templatesFor(ws)).length > 0);
  }
  function mount() {
    const ws = page();
    // HTML widgets hide the canvas stage: sit above their preview instead.
    const pane = document.getElementById('widget-preview-pane');
    const widgetMode = ws === 'newsletter' && pane && getComputedStyle(pane).display !== 'none' && document.querySelector('.canvas-stage') && getComputedStyle(document.querySelector('.canvas-stage')).display === 'none';
    const stack = widgetMode ? pane.parentElement : document.querySelector('.canvas-stack');
    const want = available(ws) && stack;
    if (!want) {
      mounted = false;
      syncMobileEntry();
      if (root?.isConnected) { root.remove(); refit(); }
      if (dockOpen) closeDock({ restoreFocus: false });
      return;
    }
    if (!root) root = build();
    if (!dock.isConnected) document.body.appendChild(dock);
    // Strip off: it stays built (its state drives the panel) but out of the
    // page; its status line (screen readers) lives in the body instead.
    if (!STRIP && els.live && els.live.parentElement !== document.body) document.body.appendChild(els.live);
    if (!STRIP && root.isConnected) { root.remove(); refit(); }
    const before = widgetMode ? pane : stack.firstElementChild;
    if (STRIP && (root.parentElement !== stack || (widgetMode && root.nextElementSibling !== pane))) {
      stack.insertBefore(root, before);
      refit();
    }
    mounted = true;
    syncMobileEntry();
    root.classList.toggle('is-widget', Boolean(widgetMode));
    root.dataset.workspace = ws;
    if (session && session.ws !== ws) {
      session = null;
      sentBrief = '';
      editing = false;
      view = 'compose';
      closeMenu();
    }
    paint();
  }

  // Phones and tablets (no ⌘K there): with the strip off, "Design from brief"
  // sits first in the editor's More sheet and opens the same panel.
  function syncMobileEntry() {
    const more = document.querySelector('[data-mobile-editor-more-actions]');
    let button = document.querySelector('[data-brief-mobile]');
    if (STRIP || !more) { button?.remove(); return; }
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.dataset.briefMobile = 'open';
      button.setAttribute('aria-controls', 'fu-brief-dock');
      button.innerHTML = `${ICON.spark}<span><strong>Design from brief</strong><small>Describe it, get a design</small></span>`;
      button.addEventListener('click', () => {
        // Shut the More sheet first (an open editor sheet closes the panel).
        // Closing it resets the canvas 180 ms later, so fit it again after.
        if (document.body.classList.contains('is-mobile-sheet-open')) document.querySelector('[data-mobile-editor-close]')?.click();
        focusBrief();
        scheduleFit();
      });
    }
    // First in the sheet, above the Layers list (added later), so it shows
    // without scrolling.
    if (more.firstElementChild !== button) more.prepend(button);
    if (!more.dataset.briefWatch) {
      more.dataset.briefWatch = '1';
      new MutationObserver(() => {
        const entry = more.querySelector(':scope > [data-brief-mobile]');
        if (entry && more.firstElementChild !== entry) more.prepend(entry);
      }).observe(more, { childList: true });
    }
    button.hidden = !mounted;
  }

  function focusBrief() {
    if (!EDITORS.has(page())) {
      const go = () => { mount(); focusBrief(); };
      window.addEventListener('hashchange', () => setTimeout(go, 120), { once: true });
      location.hash = 'instagram';
      return;
    }
    mount();
    // A new brief: the composer, with what was there selected.
    if (sentBrief || session?.fromCanvas) editing = true;
    openDock('input');
    requestAnimationFrame(() => els.input?.select());
  }

  // Newsletter: the asset is an editor global that Undo / Redo don't move, so
  // undoing a brief design that switched assets left the old asset's state
  // under the new asset's canvas. After Undo / Redo of a brief design, the
  // asset follows the restored state. (Only while a Newsletter brief design is
  // in play; the general fix belongs in index.html applyDesignHistoryEntry.)
  // YouTube: each layout (variation) keeps its own design and history, so a
  // brief design that moved to another layout is undone by moving back.
  function followYoutube(redo) {
    try {
      if (applied?.ws !== 'youtube' || activeWorkspace !== 'youtube' || !applied.fromVariation || applied.fromVariation === applied.variation) return false;
      if (redo) return false; // Redo stays in the layout you are on.
      const history = getDesignHistory();
      const [from, to] = [applied.variation, applied.fromVariation];
      // Only the Undo that takes the brief design off this layout moves back.
      if (activeYoutubeVariation !== from || (history?.past?.length || 0) !== 1) return false;
      setTimeout(() => {
        const select = document.getElementById('youtube-variation-select');
        if (select) select.value = to;
        switchYoutubeVariation(to);
        syncAllCustomSelects();
      }, 0);
      return true;
    } catch (error) { return false; }
  }
  function historyIntent(event) {
    if (event.type === 'click') return event.target.closest?.('[data-history]')?.dataset.history || '';
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return '';
    const key = (event.key || '').toLowerCase();
    return key === 'y' || (key === 'z' && event.shiftKey) ? 'redo' : key === 'z' ? 'undo' : '';
  }
  // Capture phase: decide before the editor's own Undo / Redo runs.
  ['click', 'keydown'].forEach(type => document.addEventListener(type, event => {
    const intent = historyIntent(event);
    if (intent) followYoutube(intent === 'redo');
  }, true));

  function followHistory() {
    if (applied?.ws !== 'newsletter') return;
    setTimeout(() => {
      try {
        const want = state.newsletterAsset;
        if (activeWorkspace !== 'newsletter' || !want || want === activeNewsletterAsset || !NEWSLETTER_ASSET_TYPES[want]) return;
        const select = document.getElementById('newsletter-asset-select');
        if (select) select.value = want;
        switchNewsletterAsset(want);
        syncAllCustomSelects();
      } catch (error) { /* the editor keeps its own state */ }
    }, 0);
  }
  document.addEventListener('click', event => { if (event.target.closest?.('[data-history]')) followHistory(); });
  document.addEventListener('keydown', event => { if ((event.metaKey || event.ctrlKey) && /^[zy]$/i.test(event.key || '')) followHistory(); });

  // Mount now, in the same task as the page's first layout (this script runs
  // after the editor markup and its router), so the canvas never moves down
  // when the box appears.
  try { mount(); } catch (error) { /* mounted again once the core loads */ }
  new MutationObserver(mount).observe(document.body, { attributes: true, attributeFilter: ['data-current-page', 'data-newsletter-asset'] });
  window.addEventListener('hashchange', () => setTimeout(mount, 60));

  // Once the scripts are in (now, or after a later Design click loaded what
  // failed the first time): mount, the export origin and ⌘K.
  onLibs = () => {
    onLibs = null;
    try { mount(); } catch (error) { /* mounted again on the next page change */ }
    // Loaded on a later try: Edit with AI (which waited for these) loads now too.
    if (editFailed) editLibs().then(() => { if (session && view === 'result') paintResult(); }, () => {});
    try { window.FrameUpSpec?.setOrigin?.(originNow); } catch (error) { /* export origin is optional */ }
    window.FrameUpShell?.addPaletteSource?.(() => [{
      label: 'AI',
      items: [{
        label: 'Design from brief',
        hint: 'Describe it, get a design',
        icon: ICON.spark,
        keywords: 'brief ai design describe write make generate prompt',
        run: focusBrief,
      }],
    }]);
  };

  window.FrameUpBrief = Object.freeze({
    VERSION, STEPS, noteList, paletteFor, focus: focusBrief, open: (focus = 'auto') => openDock(focus), close: () => closeDock(), start,
    dock: () => dock, isOpen: () => dockOpen, running: () => Boolean(running), view: () => view, mount: () => mount(),
    session: () => session, applied: () => applied, origin: originNow, enabled,
    // Edit with AI (frameup-brief-edit.js).
    edit: Object.freeze({
      box: () => els.editBox, post, announce, applyEdit, applySlideEdit, slideScope: () => slideScope(), editCanvas, ctxFor: index => (session ? ctxFor(index) : null),
      pick: index => pick(index), busy: () => Boolean(running) || Boolean(root?.classList.contains('is-busy')), asOneStep, paint: () => paintResult(),
      refresh: () => paint(), newBrief: () => { session = null; view = 'compose'; editing = false; openDock('input'); paint(); },
      ready: () => editLibs(),
      // Swap photo, as the button does (the "Different photo" chip on a Stat Table / Three-Up opens the slot picker).
      swap: side => swapPhoto(side),
      // A Stat Table / Three-Up on screen (the template it shows, which may not
      // be the brief's option): its row / panel picker. -> whether it opened
      // (not while a design is being made, nor for a template not on the canvas).
      openSlots: template => {
        if (!session || running || photoKindOf({ template }) !== 'slots' || Apply()?.currentTemplate?.() !== template || !document.getElementById(`${template}-fields`)) return false;
        openSlotPicker({ template });
        return true;
      },
    }),
  });
})();
