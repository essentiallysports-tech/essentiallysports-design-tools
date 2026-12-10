#!/usr/bin/env node
// Update banner (frameup-update-check.js): a tab running an older FrameUp is
// told to reload. Runs the real file in a VM sandbox with a fake DOM, fetch,
// timers and visibility. No network, no browser.
//   node scripts/test-reload-banner.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const SOURCE = read('frameup-update-check.js');
let failed = 0;
const results = [];
function test(name, fn) { results.push([name, fn]); }

// ─── Tiny fake DOM ─────────────────────────────────────────────────────────
class FakeEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.dataset = {};
    this.listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.className = '';
    this._text = '';
    this.innerHTML = '';
    const self = this;
    this.classList = {
      toggle(name, on) { const set = new Set(self.className.split(/\s+/).filter(Boolean)); (on ?? !set.has(name)) ? set.add(name) : set.delete(name); self.className = [...set].join(' '); },
      contains(name) { return self.className.split(/\s+/).includes(name); },
    };
  }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this._text = String(v); this.children = []; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...nodes) { nodes.forEach(n => this.appendChild(n)); }
  appendChild(n) { n.parentNode = this; this.children.push(n); return n; }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(c => c !== this); this.parentNode = null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type, event = {}) { (this.listeners[type] || []).forEach(fn => fn(event)); }
  click() { if (!this.disabled) this.dispatch('click', {}); }
  focus() { this.ownerDoc && (this.ownerDoc.activeElement = this); }
  contains(n) { return n === this || this.children.some(c => c.contains(n)); }
  closest(sel) { for (let n = this; n && n.tagName; n = n.parentNode) if (matches(n, sel)) return n; return null; }
  all() { return [this, ...this.children.flatMap(c => c.all())]; }
  querySelector(sel) { return this.all().slice(1).find(n => matches(n, sel)) || null; }
}
function matches(n, sel) {
  return sel.split(',').map(s => s.trim()).some(s => {
    let m;
    if ((m = s.match(/^\[data-([a-z-]+)\]$/))) {
      const key = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      return key in n.dataset;
    }
    if (s === 'dialog[open]') return n.tagName === 'DIALOG' && 'open' in n.attrs;
    if (s === '[aria-modal="true"]') return n.attrs['aria-modal'] === 'true';
    if (s === '[aria-hidden="true"]') return n.attrs['aria-hidden'] === 'true';
    if (s === '[hidden]') return n.hidden === true;
    return false;
  });
}

// markers: what the server answers to each no-store HEAD of the page, in
// order (an Error = network failure, null = no ETag, { status } = non-2xx).
// running: the ETag of the browser's cached copy of the page (the version
// the tab runs); null = no cached copy. Defaults to the first marker.
// assets: { '/x.js?v=1': { running: 'X1', live: ['X1', 'X2'] } } for
// scripts loaded by other scripts; html: the cached page's text.
function makeEnv({ markers = [], running, protocol = 'https:', top = null, autosave, dialog = null, path = '/index.html', resources = [], assets = {}, html = '<script src="app-shell.js?v=1"></script>' } = {}) {
  const doc = {
    readyState: 'complete',
    visibilityState: 'visible',
    listeners: {},
    body: new FakeEl('body'),
    activeElement: null,
    createElement: tag => { const e = new FakeEl(tag); e.ownerDoc = doc; return e; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    querySelectorAll(sel) { return doc.body.all().slice(1).filter(n => matches(n, sel)); },
  };
  // Fake clock + timers.
  let clock = 1_000_000;
  let seq = 0;
  const timers = new Map();
  const setTimeout = (fn, ms = 0) => { const id = ++seq; timers.set(id, { fn, at: clock + ms }); return id; };
  const clearTimeout = id => { timers.delete(id); };
  const calls = [];
  const queue = [...markers];
  let fallback = markers.length ? markers[markers.length - 1] : 'A';
  let cachedPage = running === undefined ? (typeof markers[0] === 'string' ? markers[0] : 'A') : running;
  const assetState = Object.fromEntries(Object.entries(assets).map(([u, a]) => [u, { running: a.running, queue: [...(a.live || [])], fallback: (a.live || [a.running]).slice(-1)[0] }]));
  const answer = next => {
    if (next instanceof Error) throw next;
    if (next && typeof next === 'object') return { ok: false, status: next.status, headers: { get: () => '"x"' } };
    const etag = next && next.startsWith('raw:') ? next.slice(4) : `"${next}"`;
    return { ok: true, status: 200, headers: { get: name => (name.toLowerCase() === 'etag' && next ? etag : null) }, text: async () => html };
  };
  const fetch = async (url, options = {}) => {
    const kind = options.cache === 'only-if-cached' ? 'cache' : 'live';
    calls.push({ url, options, at: clock, kind });
    const asset = assetState[url];
    if (kind === 'cache') {
      // only-if-cached never reaches the network: no copy = a failed fetch.
      if (options.mode !== 'same-origin') throw new TypeError('only-if-cached needs same-origin');
      const value = asset ? asset.running : (url === `https://frameup.test${path}?w=newsletter` ? cachedPage : null);
      if (value == null) throw new TypeError('not in cache');
      return answer(value);
    }
    if (asset) return answer(asset.queue.length ? asset.queue.shift() : asset.fallback);
    return answer(queue.length ? queue.shift() : fallback);
  };
  const reloads = [];
  const events = [];
  const winListeners = {};
  const win = {
    document: doc,
    location: { protocol, pathname: path, search: '?w=newsletter', href: `https://frameup.test${path}?w=newsletter#top`, reload: () => reloads.push(clock) },
    fetch,
    setTimeout,
    clearTimeout,
    Date: { now: () => clock },
    Promise,
    URL,
    AbortController,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    dispatchEvent(event) { events.push(event); return true; },
    performance: { getEntriesByType: type => (type === 'resource' ? resources.map(name => ({ name: `https://frameup.test${name}`, initiatorType: name.endsWith('.css') ? 'link' : 'script' })) : []) },
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
  };
  win.window = win;
  win.top = top || win;
  if (autosave !== false) win.FrameUpAutosave = autosave || { saveNow: async () => {}, status: () => ({ enabled: true, failed: false, saving: false }) };
  if (dialog) win.showEsDialog = dialog;
  const context = vm.createContext(win);
  vm.runInContext(SOURCE, context, { filename: 'frameup-update-check.js' });
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(r => setImmediate(r)); };
  const advance = async ms => {
    const end = clock + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      clock = Math.max(clock, due[1].at);
      timers.delete(due[0]);
      due[1].fn();
      await flush();
    }
    clock = end;
    await flush();
  };
  const setVisible = async on => {
    doc.visibilityState = on ? 'visible' : 'hidden';
    (doc.listeners.visibilitychange || []).forEach(fn => fn());
    await flush();
  };
  const pageshow = async persisted => { (winListeners.pageshow || []).forEach(fn => fn({ persisted })); await flush(); };
  const pagehide = async () => { (winListeners.pagehide || []).forEach(fn => fn({ persisted: false })); await flush(); };
  const banner = () => doc.body.children.find(c => c.dataset && 'updateBanner' in c.dataset) || null;
  const bannerShown = () => Boolean(banner() && !banner().hidden);
  const heads = () => calls.filter(c => c.kind === 'live' && c.url === path);
  return { win, doc, calls, heads, reloads, events, pagehide, flush, advance, setVisible, pageshow, banner, bannerShown, queue, setFallback: v => { fallback = v; }, setCachedPage: v => { cachedPage = v; } };
}

const MIN = 60 * 1000;

// ─── Tests ─────────────────────────────────────────────────────────────────
test('first load: running version from the cached copy, live from one HEAD; no banner', async () => {
  const env = makeEnv({ markers: ['A'] });
  await env.flush();
  assert.equal(env.calls.length, 2);
  assert.equal(env.calls[0].url, 'https://frameup.test/index.html?w=newsletter', 'the URL the document came from, without the hash');
  assert.equal(env.calls[0].options.method, 'GET');
  assert.equal(env.calls[0].options.cache, 'only-if-cached');
  assert.equal(env.calls[0].options.mode, 'same-origin');
  assert.equal(env.calls[1].url, '/index.html');
  assert.equal(env.calls[1].options.method, 'HEAD');
  assert.equal(env.calls[1].options.cache, 'no-store');
  assert.equal(env.bannerShown(), false);
  assert.equal(env.win.FrameUpUpdate.isStale(), false);
});

test('banner after the ETag changes (10-minute interval while visible)', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.advance(10 * MIN);
  assert.equal(env.heads().length, 2);
  assert.equal(env.bannerShown(), true);
  const b = env.banner();
  assert.equal(b.getAttribute('role'), 'status');
  assert.match(b.textContent, /FrameUp was updated/);
  assert.ok(b.querySelector('[data-update-reload]'), 'Reload button');
  assert.equal(b.querySelector('[data-update-dismiss]').getAttribute('aria-label'), 'Dismiss');
  assert.equal(env.win.FrameUpUpdate.isStale(), true);
});

test('same ETag again: no banner', async () => {
  const env = makeEnv({ markers: ['A', 'A', 'A'] });
  await env.flush();
  await env.advance(30 * MIN);
  assert.equal(env.bannerShown(), false);
});

test('weak and strong forms of the same ETag are the same version', async () => {
  const env = makeEnv({ markers: ['raw:"abc"', 'raw:W/"abc"', 'raw:"abc"', 'raw:W/"abd"'] });
  await env.flush();
  await env.advance(20 * MIN);
  assert.equal(env.bannerShown(), false);
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), true, 'a different hash is a new version');
});

test('network errors, non-2xx and missing ETag never show the banner', async () => {
  const env = makeEnv({ markers: ['A', new Error('offline'), { status: 503 }, null, { status: 404 }] });
  await env.flush();
  await env.advance(40 * MIN);
  assert.ok(env.heads().length >= 5);
  assert.equal(env.bannerShown(), false);
  assert.equal(env.win.FrameUpUpdate.isStale(), false);
});

test('no cached copy and the load HEAD fails: a later version is never taken as this tab\'s own', async () => {
  const env = makeEnv({ markers: [new Error('offline'), 'B', 'B'], running: null });
  await env.flush();
  await env.advance(20 * MIN);
  assert.equal(env.bannerShown(), false, 'unknown: no banner');
  assert.equal(env.heads().length, 1, 'later checks only retry the cache, never adopt a network ETag');
  assert.ok(env.calls.filter(c => c.kind === 'cache').length >= 3);
  // The cache answers later (the copy this tab ran): now B is newer.
  env.setCachedPage('A');
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), true);
  assert.equal(env.win.FrameUpUpdate.isStale(), true);
});

test('stale page shown from the cache (Back / restored session): banner at once, uploads stopped', async () => {
  const asked = [];
  const env = makeEnv({ markers: ['B'], running: 'A', dialog: opts => asked.push(opts) });
  await env.flush();
  assert.equal(env.bannerShown(), true, 'the cached old page knows it is old');
  assert.equal(env.win.FrameUpUpdate.isStale(), true);
  let uploads = 0;
  assert.equal(await env.win.FrameUpUpdate.guardUpload(() => { uploads += 1; }), false);
  assert.equal(uploads, 0);
});

test('no cached copy: one network HEAD at load is the baseline; a later deploy shows the banner', async () => {
  const env = makeEnv({ markers: ['A', 'B'], running: null });
  await env.flush();
  assert.equal(env.heads().length, 1);
  assert.equal(env.bannerShown(), false);
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), true);
});

test('back / forward cache restore re-checks', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.advance(3 * MIN);
  await env.pageshow(true);
  assert.equal(env.heads().length, 2);
  assert.equal(env.bannerShown(), true);
});

test('roll back to the running version: not stale, banner gone, uploads allowed', async () => {
  const asked = [];
  const env = makeEnv({ markers: ['A', 'B', 'A', 'A'], dialog: opts => asked.push(opts) });
  await env.flush();
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), true);
  await env.advance(10 * MIN);
  assert.equal(env.win.FrameUpUpdate.isStale(), false);
  assert.equal(env.bannerShown(), false);
  let uploads = 0;
  await env.advance(1 * MIN);
  assert.equal(await env.win.FrameUpUpdate.guardUpload(() => { uploads += 1; }), true);
  assert.equal(uploads, 1);
  assert.equal(asked.length, 0);
});

test('a script loaded by another script changes (page HTML the same): banner', async () => {
  const env = makeEnv({
    path: '/merch.html',
    markers: ['M'],
    resources: ['/merch.js?v=1', '/merch-ads.js?v=1', '/es-ui.css?v=1', '/api/thing.js'],
    html: '<script src="merch.js?v=1"></script><link rel="stylesheet" href="es-ui.css?v=1">',
    assets: { '/merch-ads.js?v=1': { running: 'X1', live: ['X1', 'X2'] } },
  });
  await env.flush();
  assert.equal(env.bannerShown(), false);
  const assetCalls = env.calls.filter(c => c.url !== '/merch.html' && !c.url.includes('/merch.html?'));
  assert.deepEqual([...new Set(assetCalls.map(c => c.url))], ['/merch-ads.js?v=1'], 'only the script not written in the HTML is watched');
  assert.equal(assetCalls.find(c => c.kind === 'cache').options.cache, 'only-if-cached');
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), true);
  assert.equal(env.win.FrameUpUpdate.isStale(), true);
});

test('no checks while hidden; one check on return (if 2+ min since the last)', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.setVisible(false);
  await env.advance(60 * MIN);
  assert.equal(env.heads().length, 1, 'no requests while hidden');
  await env.setVisible(true);
  assert.equal(env.heads().length, 2);
  assert.equal(env.bannerShown(), true);
});

test('interval bounded: never more than one check per 2 min, ~6 per hour visible', async () => {
  const env = makeEnv({ markers: ['A'] });
  await env.flush();
  for (let i = 0; i < 30; i++) { await env.setVisible(false); await env.setVisible(true); await env.advance(10 * 1000); }
  const h = env.heads();
  const gaps = h.slice(1).map((c, i) => c.at - h[i].at);
  assert.ok(gaps.every(g => g >= 2 * MIN), `gaps ${gaps}`);
  const env2 = makeEnv({ markers: ['A'] });
  await env2.flush();
  await env2.advance(60 * MIN);
  assert.ok(env2.heads().length <= 7 && env2.heads().length >= 6, `calls per hour ${env2.heads().length}`);
});

test('not in iframes, not on file://', async () => {
  const frame = makeEnv({ markers: ['A'], top: {} });
  await frame.flush();
  assert.equal(frame.calls.length, 0);
  assert.equal(frame.win.FrameUpUpdate, undefined);
  const file = makeEnv({ markers: ['A'], protocol: 'file:' });
  await file.flush();
  assert.equal(file.calls.length, 0);
});

test('dismiss hides it until the next new version', async () => {
  const env = makeEnv({ markers: ['A', 'B', 'B', 'C'] });
  await env.flush();
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), true);
  env.banner().querySelector('[data-update-dismiss]').click();
  assert.equal(env.bannerShown(), false);
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), false, 'same new version stays dismissed');
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), true, 'a newer version shows it again');
});

test('Reload flushes the autosave first, then reloads; never auto-reloads', async () => {
  const order = [];
  const autosave = { saveNow: async () => { order.push('save'); }, status: () => ({ enabled: true, failed: false, saving: false }) };
  const env = makeEnv({ markers: ['A', 'B'], autosave });
  env.win.location.reload = () => order.push('reload');
  await env.flush();
  await env.advance(10 * MIN);
  await env.advance(60 * MIN);
  assert.deepEqual(order, [], 'no automatic reload');
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.deepEqual(order, ['save', 'reload']);
});

test('Reload waits when the save fails, and asks first', async () => {
  const autosave = { saveNow: async () => {}, status: () => ({ enabled: true, failed: true }) };
  const env = makeEnv({ markers: ['A', 'B'], autosave });
  await env.flush();
  await env.advance(10 * MIN);
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.equal(env.reloads.length, 0);
  assert.match(env.banner().textContent, /could not be saved/);
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.equal(env.reloads.length, 1, 'second click is the confirmation');
});

test('Reload waits while an upload runs or a dialog is open', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.advance(10 * MIN);
  const release = env.win.FrameUpUpdate.markBusy('upload');
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.equal(env.reloads.length, 0);
  assert.match(env.banner().textContent, /upload is running/);
  release();
  const dialog = env.doc.createElement('dialog');
  dialog.setAttribute('open', '');
  env.doc.body.appendChild(dialog);
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.equal(env.reloads.length, 0);
  assert.match(env.banner().textContent, /Close the open window/);
  dialog.remove();
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.equal(env.reloads.length, 1);
});

test('closed drawers / tour cards kept in the DOM do not block Reload', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.advance(10 * MIN);
  const drawer = env.doc.createElement('div');
  drawer.setAttribute('aria-hidden', 'true');
  const panel = env.doc.createElement('aside');
  panel.setAttribute('aria-modal', 'true');
  drawer.appendChild(panel);
  const tour = env.doc.createElement('div');
  tour.hidden = true;
  const card = env.doc.createElement('section');
  card.setAttribute('aria-modal', 'true');
  tour.appendChild(card);
  env.doc.body.append(drawer, tour);
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.equal(env.reloads.length, 1);
});

test('unsaved forms a page registered (log-out check) stop Reload and ask first', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  let message = 'You have unsaved changes on this page.';
  env.win.FrameUpProfileMenu = { unsavedWorkMessage: async () => message };
  await env.flush();
  await env.advance(10 * MIN);
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.equal(env.reloads.length, 0);
  assert.match(env.banner().textContent, /unsaved changes on this page\. Reload anyway\?/);
  assert.equal(env.banner().querySelector('[data-update-reload]').textContent, 'Reload anyway');
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.equal(env.reloads.length, 1);
  message = '';
});

test('upload guard: current tab uploads; stale tab is asked to reload first', async () => {
  const asked = [];
  const env = makeEnv({ markers: ['A', 'A', 'B'], dialog: opts => asked.push(opts) });
  await env.flush();
  let uploads = 0;
  await env.advance(1 * MIN);
  assert.equal(await env.win.FrameUpUpdate.guardUpload(() => { uploads += 1; }), true);
  assert.equal(uploads, 1);
  await env.advance(1 * MIN);
  assert.equal(await env.win.FrameUpUpdate.guardUpload(() => { uploads += 1; }), false);
  assert.equal(uploads, 1, 'no upload from a stale tab');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].title, 'FrameUp was updated');
  assert.equal(JSON.stringify(asked[0].actions.map(a => a.label)), JSON.stringify(['Not now', 'Reload']));
  assert.equal(env.bannerShown(), true);
  assert.ok(env.banner().classList.contains('is-prominent'));
});

test('upload guard: a failed check lets the upload go ahead', async () => {
  const env = makeEnv({ markers: ['A', new Error('offline')] });
  await env.flush();
  await env.advance(1 * MIN);
  let uploads = 0;
  await env.win.FrameUpUpdate.guardUpload(() => { uploads += 1; });
  assert.equal(uploads, 1);
});

test('pages that keep work in memory (Generate, Reels, Video Ads...): honest copy, Reload asks first', async () => {
  for (const path of ['/generate.html', '/reels.html', '/video-ads.html', '/reel-maker.html', '/merch.html']) {
    const env = makeEnv({ markers: ['A', 'B'], autosave: false, path });
    await env.flush();
    await env.advance(10 * MIN);
    assert.equal(env.bannerShown(), true, path);
    assert.doesNotMatch(env.banner().textContent, /saved first/, `${path}: never claims the work is saved`);
    assert.match(env.banner().textContent, /Save or export your work first/, path);
    env.banner().querySelector('[data-update-reload]').click();
    await env.flush();
    assert.equal(env.reloads.length, 0, `${path}: first click asks`);
    assert.match(env.banner().textContent, /will be lost\. Reload anyway\?/, path);
    assert.equal(env.banner().querySelector('[data-update-reload]').textContent, 'Reload anyway');
    env.banner().querySelector('[data-update-reload]').click();
    await env.flush();
    assert.equal(env.reloads.length, 1, `${path}: second click reloads`);
  }
  const view = makeEnv({ markers: ['A', 'B'], autosave: false, path: '/gallery.html' });
  await view.flush();
  await view.advance(10 * MIN);
  assert.equal(view.banner().querySelector('[data-update-message]').textContent, 'Reload to get the latest version.');
  view.banner().querySelector('[data-update-reload]').click();
  await view.flush();
  assert.equal(view.reloads.length, 1, 'a view page reloads at once');
});

test('page hooks that report unsaved work stop Reload (onBeforeReload)', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.advance(10 * MIN);
  const off = env.win.FrameUpUpdate.onBeforeReload(() => false);
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  assert.equal(env.reloads.length, 0);
  assert.match(env.banner().textContent, /Reload anyway\?/);
  off();
});

test('"Leave site?" cancelled: the banner stops saying "Saving your work"', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  env.win.location.reload = () => {}; // the person picked Stay
  await env.flush();
  await env.advance(10 * MIN);
  env.banner().querySelector('[data-update-reload]').click();
  await env.flush();
  await env.advance(2000);
  assert.doesNotMatch(env.banner().textContent, /Saving your work/);
  assert.match(env.banner().textContent, /Reload to get the latest version/);
  assert.equal(env.banner().querySelector('[data-update-reload]').getAttribute('aria-disabled'), null);
});

test('keyboard focus stays on Reload while it saves (aria-disabled, not disabled)', async () => {
  let finish;
  const autosave = { saveNow: () => new Promise(r => { finish = r; }), status: () => ({ enabled: true, failed: true }) };
  const env = makeEnv({ markers: ['A', 'B'], autosave });
  await env.flush();
  await env.advance(10 * MIN);
  const button = env.banner().querySelector('[data-update-reload]');
  button.focus();
  button.click();
  await env.flush();
  assert.equal(button.disabled, false, 'never disabled (that drops focus)');
  assert.equal(button.getAttribute('aria-disabled'), 'true');
  assert.equal(env.doc.activeElement, button);
  button.click();
  await env.flush();
  assert.equal(env.reloads.length, 0, 'a second click while saving does nothing');
  finish();
  await env.flush();
  assert.equal(button.getAttribute('aria-disabled'), null);
  assert.equal(env.doc.activeElement, button, 'focus still on the button after a failed save');
  assert.equal(button.textContent, 'Reload anyway');
});

test('phones: banner at the top, clear of the toasts, What\'s new and the editor tabs', () => {
  const css = read('es-ui.css');
  const block = css.slice(css.indexOf('/* ─── Update banner'));
  const phone = block.slice(block.indexOf('@media (max-width: 900px)'), block.indexOf('@media (prefers-reduced-motion'));
  assert.match(phone, /\.es-update-banner\s*\{[^}]*top:\s*calc\(64px/);
  assert.match(phone, /bottom:\s*auto/);
  assert.match(block, /\[aria-disabled="true"\]/);
});

test('wiring: every app-shell page loads the checker; editor guards Copy link', () => {
  const pages = fs.readdirSync(new URL('..', import.meta.url)).filter(f => f.endsWith('.html'));
  const shell = pages.filter(f => read(f).includes('src="app-shell.js'));
  assert.ok(shell.length >= 14, `shell pages ${shell.length}`);
  for (const page of shell) assert.match(read(page), /<script src="frameup-update-check\.js\?v=[\w-]+"><\/script>/, page);
  const index = read('index.html');
  const request = index.slice(index.indexOf('function requestImageLink'), index.indexOf('async function copyImageLink'));
  assert.match(request, /FrameUpUpdate\?\.guardUpload/);
  const copy = index.slice(index.indexOf('async function copyImageLink'), index.indexOf('function newsletterExportInfo'));
  assert.match(copy, /markBusy\?\.\('upload'\)/);
  assert.match(copy, /releaseBusy\?\.\(\)/);
  const save = index.slice(index.indexOf('function saveCanvasDownload'), index.indexOf('function saveCanvasDownload') + 900);
  assert.match(save, /markBusy\?\.\('work'\)/, 'downloads mark themselves busy');
  const slides = index.slice(index.indexOf('function exportInstagramSlides'), index.indexOf('function exportInstagramSlides') + 900);
  assert.match(slides, /markBusy\?\.\('work'\)/, 'slide exports mark themselves busy');
  assert.match(read('es-ui.css'), /\.es-update-banner\b/);
  assert.match(read('es-ui.css'), /html\[data-theme="dark"\] \.es-update-banner/);
});

// ─── Busy tokens (AI runs, recordings, renders, exports) ──────────────────
const reloadBtn = env => env.banner().querySelector('[data-update-reload]');
const messageText = env => env.banner().querySelector('[data-update-message]').textContent;

test('busy: overlapping runs each hold a token; Reload waits (aria-disabled + note) until the last ends', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), true);
  const api = env.win.FrameUpUpdate;
  assert.equal(api.isBusy(), false);
  const first = api.markBusy('run');
  const second = api.markBusy('run');
  assert.equal(api.isBusy(), true);
  assert.equal(reloadBtn(env).getAttribute('aria-disabled'), 'true', 'Reload waits while a run is on');
  assert.equal(reloadBtn(env).disabled, false, 'never disabled (keeps focus)');
  assert.equal(messageText(env), 'Finishing your current run. Reload when it’s done.');
  reloadBtn(env).click();
  await env.flush();
  assert.equal(env.reloads.length, 0, 'never reloads mid-run');
  first();
  first(); // a second call of the same release changes nothing
  assert.equal(api.isBusy(), true, 'the other run still holds its token');
  assert.equal(reloadBtn(env).getAttribute('aria-disabled'), 'true');
  second();
  assert.equal(api.isBusy(), false);
  assert.equal(reloadBtn(env).getAttribute('aria-disabled'), null, 'Reload is back when the last run ends');
  assert.match(messageText(env), /Reload to get the latest version/);
  assert.equal(env.reloads.length, 0, 'never reloads by itself');
  reloadBtn(env).click();
  await env.flush();
  assert.equal(env.reloads.length, 1);
});

test('busy: the note names the most important run; unknown labels count as exports', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.advance(10 * MIN);
  const api = env.win.FrameUpUpdate;
  const exp = api.markBusy('nonsense');
  assert.match(messageText(env), /export is running/);
  const run = api.markBusy('run');
  assert.match(messageText(env), /current run/);
  const rec = api.markBusy('recording');
  assert.match(messageText(env), /recording is running/);
  rec(); run();
  assert.match(messageText(env), /export is running/);
  exp();
  assert.equal(reloadBtn(env).getAttribute('aria-disabled'), null);
});

test('busy: a banner that appears during a run starts out waiting', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  const release = env.win.FrameUpUpdate.markBusy('run');
  await env.advance(10 * MIN);
  assert.equal(env.bannerShown(), true, 'the banner may show during a run');
  assert.equal(reloadBtn(env).getAttribute('aria-disabled'), 'true');
  assert.match(messageText(env), /Finishing your current run/);
  release();
  assert.equal(reloadBtn(env).getAttribute('aria-disabled'), null);
});

test('busy: pages that keep work in memory never reload mid-run, even after "Reload anyway"', async () => {
  const env = makeEnv({ markers: ['A', 'B'], autosave: false, path: '/generate.html' });
  await env.flush();
  await env.advance(10 * MIN);
  reloadBtn(env).click();
  await env.flush();
  assert.equal(reloadBtn(env).textContent, 'Reload anyway');
  const release = env.win.FrameUpUpdate.markBusy('run');
  reloadBtn(env).click();
  await env.flush();
  assert.equal(env.reloads.length, 0, 'Reload anyway waits for the run');
  assert.match(messageText(env), /Finishing your current run/);
  release();
  assert.equal(reloadBtn(env).textContent, 'Reload', 'back to the first step: the new result is in memory');
  reloadBtn(env).click();
  await env.flush();
  assert.equal(env.reloads.length, 0, 'asks again first');
  assert.match(messageText(env), /will be lost\. Reload anyway\?/);
  reloadBtn(env).click();
  await env.flush();
  assert.equal(env.reloads.length, 1);
});

test('busy: a run that starts while Reload is saving stops the reload', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.advance(10 * MIN);
  let release = null;
  env.win.FrameUpUpdate.onBeforeReload(async () => { if (!release) release = env.win.FrameUpUpdate.markBusy('run'); return true; });
  reloadBtn(env).click();
  await env.flush();
  assert.equal(env.reloads.length, 0);
  assert.match(messageText(env), /Finishing your current run/);
  release();
  reloadBtn(env).click();
  await env.flush();
  assert.equal(env.reloads.length, 1);
});

test('busy: every change fires frameup:busychange; pagehide drops all tokens', async () => {
  const env = makeEnv({ markers: ['A', 'B'] });
  await env.flush();
  await env.advance(10 * MIN);
  const api = env.win.FrameUpUpdate;
  api.markBusy('run');
  api.markBusy('upload');
  const changes = env.events.filter(e => e.type === 'frameup:busychange');
  assert.deepEqual(changes.map(e => [e.detail.busy, e.detail.label]), [[true, 'run'], [true, 'upload']]);
  await env.pagehide();
  assert.equal(api.isBusy(), false, 'leaving the page releases everything');
  const last = env.events.filter(e => e.type === 'frameup:busychange').pop();
  assert.deepEqual([last.detail.busy, last.detail.label], [false, '']);
  assert.equal(reloadBtn(env).getAttribute('aria-disabled'), null);
});

test('busy wiring: Generate, Reels, Reels Studio, Video Ads, Merch and the editor AI hold tokens for each run', () => {
  const optional = /FrameUpUpdate\?\.markBusy\?\.\(/;
  const generate = read('generate.html');
  const setBusy = generate.slice(generate.indexOf('function setBusy(value)'), generate.indexOf('function setBusy(value)') + 400);
  assert.match(setBusy, /FrameUpUpdate\?\.markBusy\?\.\('run'\)/, 'Generate runs (setBusy)');
  assert.match(setBusy, /releaseRun\(\)/);
  const callApi = generate.slice(generate.indexOf('async function callApi(path, body)'), generate.indexOf('function friendlyError'));
  assert.match(callApi, optional, 'every Generate AI call');
  assert.match(callApi, /finally \{\s*releaseBusy\?\.\(\);/);
  assert.match(generate, /markBusy\?\.\(button\.dataset\.act === 'download' \? 'work' : 'run'\)[\s\S]{0,80}finally \{ releaseBusy\?\.\(\); \}/, 'card actions');
  const zip = generate.slice(generate.indexOf("setBar.zip.addEventListener('click'"), generate.indexOf("setBar.zip.addEventListener('click'") + 2600);
  assert.match(zip, /markBusy\?\.\('work'\)/, 'set ZIP export');
  assert.match(zip, /finally \{\s*releaseBusy\?\.\(\);/);
  const assistant = read('generate-assistant.js');
  assert.equal((assistant.match(/FrameUpUpdate\?\.markBusy\?\.\('run'\)/g) || []).length, 2, 'assistant chat + improvements');
  const reels = read('reels.js');
  assert.match(reels, /window\.FrameUpUpdate\?\.markBusy\?\.\(label\) \|\| function \(\) \{\}/);
  for (const fn of ['transcribeVideo', 'applyIntelligence']) {
    const body = reels.slice(reels.indexOf(`async function ${fn}()`), reels.indexOf(`async function ${fn}()`) + 2500);
    assert.match(body, /var releaseBusy = markBusy\('run'\);[\s\S]*finally \{\s*releaseBusy\(\);/, fn);
  }
  assert.match(reels, /markBusy\('recording'\)/, 'Reels captioned export recording');
  assert.match(reels, /recorder\.onerror = function \(\) \{ if \(state\.releaseExport\) state\.releaseExport\(\); \}/);
  assert.match(reels, /try \{ saveExport\(\); \} finally \{ if \(state\.releaseExport\) state\.releaseExport\(\); \}/);
  const wrapped = (src, name, label) => assert.match(src, new RegExp(`async function ${name}\\((\\.\\.\\.args)?\\) \\{ const release = markBusy\\('${label}'\\); try \\{ return await ${name}Inner\\((\\.\\.\\.args)?\\); \\} finally \\{ release\\(\\); \\} \\}`), name);
  const studio = read('reel-maker.js');
  assert.match(studio, /const markBusy = label => window\.FrameUpUpdate\?\.markBusy\?\.\(label\) \|\| \(\(\) => \{\}\);/);
  for (const name of ['draftScript', 'makeReel', 'makeFromScript', 'makeDataReel', 'findClips', 'recheckWithAi', 'revise', 'reviseBeat', 'generateMusic', 'makeVoice']) wrapped(studio, name, 'run');
  for (const name of ['exportReel', 'exportOther', 'exportCarousel']) wrapped(studio, name, 'work');
  assert.match(studio, /async function api\(body\) \{\s*const release = QUIET_MODES\.has/);
  const voice = read('reel-voice-input.js');
  assert.match(voice, /markBusy\?\.\('recording'\)/, 'voice take recording');
  assert.match(voice, /addEventListener\('stop', \(\) => \{\s*releaseRecording\(\);/);
  assert.match(voice, /function stopStream\(\) \{\s*releaseRecording\(\);/);
  assert.match(read('reel-radar.js'), /path === '\/api\/reel-radar' \? window\.FrameUpUpdate\?\.markBusy\?\.\('run'\)/);
  const ads = read('video-ads.js');
  assert.match(ads, /const markBusy = label => window\.FrameUpUpdate\?\.markBusy\?\.\(label\) \|\| \(\(\) => \{\}\);/);
  for (const name of ['downloadClip', 'loadLink', 'findClips', 'generateDrafts', 'checkGrammar', 'sendChat', 'makeSet', 'applyFix', 'scoreAd', 'saveClaimsEdit']) wrapped(ads, name, 'run');
  wrapped(ads, 'exportSizes', 'work');
  assert.match(read('video-ads-competitors.js'), /body\.mode !== 'status' \? window\.FrameUpUpdate\?\.markBusy\?\.\('run'\)/);
  const merch = read('merch.js');
  for (const name of ['createDesigns', 'refine', 'runQuick', 'requestMockups']) wrapped(merch, name, 'run');
  wrapped(merch, 'createOnFourthwall', 'upload');
  assert.match(read('frameup-brief.js'), /async function post\(body, signal\) \{\s*const releaseBusy = window\.FrameUpUpdate\?\.markBusy\?\.\('run'\);\s*try \{ return await postInner\(body, signal\); \} finally \{ releaseBusy\?\.\(\); \}/);
  // The AI b-roll clip holds one token from ai-clip-start until its poll settles.
  const clip = studio.slice(studio.indexOf('async function aiClip('), studio.indexOf('async function aiClip(') + 3500);
  assert.match(clip, /const releaseClip = markBusy\('run'\);[\s\S]*catch \(error\) \{ releaseClip\(\);/, 'aiClip start failure releases');
  assert.match(clip, /const poll = async \(\) => \{ try \{ return await pollInner\(\); \} finally \{ releaseClip\(\);[^}]*\} \};/, 'aiClip poll releases');
  // The editor's AI layouts: every server call and the whole design -> critic run.
  const layoutAi = read('frameup-layout-ai.js');
  assert.match(layoutAi, /async function post\(body, signal\) \{\s*const releaseBusy = window\.FrameUpUpdate\?\.markBusy\?\.\('run'\);\s*try \{ return await postInner\(body, signal\); \} finally \{ releaseBusy\?\.\(\); \}/);
  assert.match(layoutAi, /setStep\('design'\);[\s\S]{0,400}const releaseBusy = window\.FrameUpUpdate\?\.markBusy\?\.\('run'\);\s*try \{[\s\S]*?\} finally \{ releaseBusy\?\.\(\); \}\s*\}\)\(\);/);
  // Generate: a throw after the directions call still ends the run.
  assert.match(read('generate.html'), /async function requestDirections\(options\) \{\s*try \{\s*return await requestDirectionsInner\(options\);\s*\} catch \(error\) \{[\s\S]{0,120}if \(busy\) setBusy\(false\);/);
  // Changed scripts load at the new key.
  const keys = { 'generate.html': ['generate-assistant.js'], 'reels.html': ['reels.js'], 'reel-maker.html': ['reel-maker.js', 'reel-voice-input.js', 'reel-radar.js'], 'video-ads.html': ['video-ads.js', 'video-ads-competitors.js'], 'merch.html': ['merch.js'], 'index.html': ['frameup-brief.js', 'frameup-layout-ai.js'] };
  // (frameup-brief.js moved on to 20261201-qotdai1: Quote of the Day from the AI box.)
  // (reel-maker.js moved on to 20261201-director1: the Reels DIRECTOR lane.)
  // (reel-maker.js moved on to 20261201-clips3: the CLIPS lane review fixes.)
  // (reel-maker.js moved on: DIRECTOR, UX4, CLIPS, CLAY, DESIGN, SIMPLE lanes.)
  const later = { 'generate-assistant.js': '|gentype1|genedit1|genphoto1|genvar1|genmix1|genall1', 'frameup-brief.js': '|qotdai1', 'reel-maker.js': '|director1|ux4|clips2|clips3|clips4|clips5|clay1|design1|simple1|simple2' };
  // Keys from a later day (frameup-brief.js 20261203-grid1: Power Rankings Grid edits; 20261204-split1/split2/audit1/nlyt1/tmpl1: lists split 5 a slide, template audits).
  // (20261205-iq1: the brief-IQ integration, frameup-brief.js and frameup-layout-ai.js, whose -core gained the new templates' direction filter.)
  // (20261207-nr1: Newsroom hand-off, frameup-brief.js start() and ctx.colors in -apply.)
  // (20261208-two1: two-photo Cover, ctx.sidePhoto face in frameup-brief.js, setCoverTwo in -apply.)
  // (20261205-lay1: layout director review fixes, frameup-layout-ai.js and its -core.)
  // (20261208-bh1: brief hardening, frameup-brief.js (and its -core / -edit / -edit-core) and frameup-layout-ai.js (and its -core).)
  // (20261208-bh2: brief hardening round 2, frameup-brief.js and its -core / -edit / -edit-core.)
  // (20261208-bh3: merge of brief hardening round 2 and the two-photo Cover; frameup-brief.js and frameup-rules.js.)
  const laterDays = { 'frameup-brief.js': '|20261203-grid1|20261204-split1|20261204-split2|20261204-audit1|20261204-nlyt1|20261204-tmpl1|20261205-merge1|20261205-iq1|20261207-nr1|20261208-bh1|20261208-two1|20261208-bh2|20261208-bh3|20261208-bh4', 'frameup-layout-ai.js': '|20261205-iq1|20261205-lay1|20261208-bh1' };
  // (frameup-brief.js changes often, so any dated key from 20261201 on passes: 2026MMDD-name.)
  const anyLater = { 'frameup-brief.js': '|202612\\d{2}-[a-z0-9]+' };
  for (const [page, files] of Object.entries(keys)) for (const file of files) assert.match(read(page), new RegExp(`src="${file.replace(/\./g, '\\.')}\\?v=(?:20261201-(?:busy1${later[file] || ''})${laterDays[file] || ''}${anyLater[file] || ''})"`), `${page} ${file}`);
});

test("the banner is lifted above the What's new card on mid-width screens", () => {
  const css = read('es-ui.css');
  assert.match(css, /@media \(min-width: 901px\) and \(max-width: 1180px\) \{\s*body:has\(\.fu-tour-toast\) \.es-update-banner \{\s*bottom: calc\(var\(--es-update-lift/);
  const js = read('frameup-update-check.js');
  assert.match(js, /banner\.hidden = false;\s*watchToast\(\);/);
  assert.match(js, /setProperty\('--es-update-lift'/);
});

for (const [name, fn] of results) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.error(`FAIL ${name}\n     ${error.stack || error.message}`); }
}
console.log(failed ? `\n${failed} failed` : `\nall ${results.length} passed`);
process.exit(failed ? 1 : 0);
