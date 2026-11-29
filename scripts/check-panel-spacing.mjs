// Editor right-panel geometry guard: Social Media, YouTube and Newsletter,
// every template, light and dark, at 1440 / 1280 / 1024 / 768 / 390, in real
// headless Chrome (CDP, no npm deps); 1000 / 960 / 920 guard the narrow-laptop range (901-1023). Each state fills sample text (so the
// "Text placement" sliders exist) and pushes every slider to its minimum (the
// widest readout, e.g. "-500"), then opens every section (desktop: every
// accordion; tablet / phone: every bottom-nav sheet, with its accordions open).
// Fails on:
//   clipped     a panel control or text whose box is cut by a clipping or
//               scrolling ancestor (sideways), by a hidden-overflow ancestor
//               (up / down), or by the viewport edge; text cut inside its own
//               box (no ellipsis)
//   overflow-x  sideways scroll of the page, the panel or any panel scroller
//   inset       a section header whose leading edge does not line up with the
//               left edge of its own content; sections in one panel on
//               different grids; content wider than its header row
//   header      section headers that do not share one style (fill, radius,
//               padding, height, type), open, closed or hovered
//   spacing     a field label that is not one --panel-label-gap above its control
//   swatch      a colour swatch as light / dark as the panel without a 3:1 ring
//   wrap        a segmented option ("Two players + background") on 3+ lines
//   overlap     a toast ("Restored your work") over the panel or an open sheet
//   bar         canvas bar: every button whole inside the bar; one row at 1440+
//   brief       the brief panel, open (first template per editor): inside the
//               viewport, off the canvas column on desktop, nothing cut sideways
// Run:   node scripts/check-panel-spacing.mjs     (skips if Chrome isn't installed)
// Narrow: PANEL_ONLY=1024:dark:youtube[:template]
// Screenshots: PANEL_SHOTS=/abs/dir  (one panel shot per section per state; use with PANEL_ONLY)
// Panel mode: the guided Steps panel is the desktop default; every step is audited on its own.
//   PANEL_UX=classic opens index.html?panel=classic (the one long panel). Phones / tablets keep the sheets.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(process.env.PANEL_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const CHROME = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean).find(p => fs.existsSync(p));
if (!CHROME) { console.log('panel spacing: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('panel spacing: skipped (needs Node with WebSocket)'); process.exit(0); }

const WIDTHS = (process.env.PANEL_WIDTHS || '1440,1280,1024,1000,960,920,768,390').split(',').map(Number);
const THEMES = ['light', 'dark'];
const WORKSPACES = ['instagram', 'youtube', 'newsletter'];
const ONLY = (process.env.PANEL_ONLY || '').split(':').map(s => s.trim());
const SHOTS = process.env.PANEL_SHOTS || '';
const UX = process.env.PANEL_UX === 'classic' ? 'classic' : '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.otf': 'font/otf', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__blank') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>blank</title>'); return; }
  if (url.pathname.startsWith('/api/')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return; }
  const file = path.join(ROOT, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://localhost:${server.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fu-panel-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1440,1000', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = '';
  chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) resolve(m[1]); });
  setTimeout(() => reject(new Error('Chrome did not start')), 15000);
});
const cdpPort = new URL(wsUrl).port;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cleanup = () => { try { chrome.kill(); } catch {} server.close(); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} };

async function openTab() {
  const t = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  let id = 0; const pending = new Map();
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    // A beforeunload / confirm dialog (unsaved-work guard, template switch) blocks the page: accept it.
    if (m.method === 'Page.javascriptDialogOpening') ws.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept: true } }));
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  // Every CDP call times out (a stuck page must fail the state, never hang the suite).
  const send = (method, params = {}) => new Promise((r, reject) => { const i = ++id; const t = setTimeout(() => { pending.delete(i); reject(new Error(method + ' timed out')); }, Number(process.env.PANEL_CALL_MS || 30000)); pending.set(i, m => { clearTimeout(t); r(m); }); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 120000 });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text + ' ' + (r.result.exceptionDetails.exception?.description || ''));
    return r.result?.result?.value;
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*://*.supabase.co/*'] }); // never touch production data
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  return { ws, send, evaluate, targetId: t.id };
}

// A fake, unexpired, unsigned session: only the page's own gate reads it (APIs are stubbed).
const SESSION = `(() => { const b64=o=>btoa(JSON.stringify(o)).replace(/=+$/,'').replace(/\\+/g,'-').replace(/\\//g,'_'); const exp=Math.floor(Date.now()/1000)+86400; const email='qa@essentiallysports.com'; const at=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:'00000000-0000-0000-0000-000000000001',email,exp,role:'authenticated',aud:'authenticated'})+'.sig'; localStorage.setItem('sb-xtdusejokbhtjlmijdca-auth-token', JSON.stringify({access_token:at,refresh_token:'x',expires_at:exp,expires_in:86400,token_type:'bearer',user:{id:'00000000-0000-0000-0000-000000000001',email,aud:'authenticated',role:'authenticated'}}));
  let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; }
  const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup.tours.v1:u'+h.toString(36), never); localStorage.setItem('frameup.tours.v1:device', never); sessionStorage.setItem('frameup.tours.offered','1'); return true; })()`;

// ── In-page geometry audit ──────────────────────────────────────────────
const AUDIT = String.raw`(() => {
  if (window.__panelAudit) return true;
  const up = a => a.parentElement || (a.getRootNode && a.getRootNode() !== document && a.getRootNode().host) || null;
  const deepAll = root => { const out = []; const walk = n => { for (const e of n.querySelectorAll('*')) { out.push(e); if (e.shadowRoot) walk(e.shadowRoot); } }; walk(root); return out; };
  const shownSlow = e => { for (let a = e; a && a !== document.documentElement; a = up(a)) { if (a.hidden) return false; const pa = up(a); if (pa && pa.tagName === 'DETAILS' && !pa.open && a.tagName !== 'SUMMARY') return false; const s = getComputedStyle(a); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false; } const r = e.getBoundingClientRect(); return r.width > 0.5 && r.height > 0.5; };
  const name = e => { const id = e.id ? '#' + e.id : ''; const cls = typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : ''; const t = (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28); return e.tagName.toLowerCase() + id + cls + (t ? ' "' + t + '"' : ''); };
  const directText = e => { let t = ''; for (const n of e.childNodes) if (n.nodeType === 3) t += n.nodeValue; return t.replace(/\s+/g, ' ').trim(); };
  const textRect = e => { const rg = document.createRange(); let box = null; for (const n of e.childNodes) { if (n.nodeType !== 3 || !n.nodeValue.trim()) continue; rg.selectNodeContents(n); for (const q of rg.getClientRects()) { if (!q.width) continue; box = box ? { left: Math.min(box.left, q.left), right: Math.max(box.right, q.right), top: Math.min(box.top, q.top), bottom: Math.max(box.bottom, q.bottom) } : { left: q.left, right: q.right, top: q.top, bottom: q.bottom }; } } return box; };
  const ellipsis = el => { const s = getComputedStyle(el); return s.textOverflow === 'ellipsis' || +s.webkitLineClamp > 0; };
  // Visually hidden helpers and decorative, off-canvas or input-internal nodes.
  const srOnly = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return (r.width <= 1 && r.height <= 1) || (s.position === 'absolute' && /rect\(0|inset\(50%/.test(s.clip + s.clipPath)); };
  const CONTROL = 'input:not([type=hidden]):not([type=file]), select, textarea, button, [role=switch], [role=tab], [role=radio], [role=button], .slider-val, label';
  const IGNORE = '[data-qa-ignore], [aria-hidden=true], .sr-only, .visually-hidden, .es-toast, .fu-tour-toast, .fu-offer, .select-dropdown-menu, [role=listbox], [role=menu]';
  const clipMargin = s => parseFloat(s.overflowClipMargin) || 0;

  // The brief panel (frameup-brief.js) open: inside the viewport, off the
  // canvas column on desktop, nothing in it cut sideways, no sideways scroll.
  window.__briefAudit = function briefAudit() {
    const issues = []; const add = (c, m) => issues.push(c + ': ' + m);
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    const dock = document.querySelector('.fu-brief-dock');
    if (!dock || dock.hidden || getComputedStyle(dock).display === 'none') return { issues: ['setup: the brief panel did not open'] };
    const d = dock.getBoundingClientRect();
    if (d.left < -1 || d.right > vw + 1 || d.top < -1 || d.bottom > vh + 1) add('clipped', 'brief panel ' + Math.round(d.left) + '..' + Math.round(d.right) + ' x ' + Math.round(d.top) + '..' + Math.round(d.bottom) + ' outside the ' + vw + 'x' + vh + ' viewport');
    const canvas = document.querySelector('.app[data-workspace] > .canvas-panel');
    if (vw > 900 && canvas) { const c = canvas.getBoundingClientRect(); if (d.left < c.right - 1 && d.right > c.left + 1) add('overlap', 'brief panel covers the canvas column (' + Math.round(d.left) + ' < ' + Math.round(c.right) + ')'); }
    if (document.scrollingElement.scrollWidth > vw + 1) add('overflow-x', 'page is ' + document.scrollingElement.scrollWidth + 'px wide with the brief panel open');
    for (const e of [dock, ...dock.querySelectorAll('*')]) {
      if (!e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') continue;
      const s = getComputedStyle(e);
      if (/auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) add('overflow-x', 'brief panel: ' + name(e) + ' scrolls sideways');
      if (!e.matches('button, input, textarea, select, label, img') && !directText(e)) continue;
      const r = e.getBoundingClientRect(); if (r.width < 1) continue;
      if (r.left < d.left - 1 || r.right > d.right + 1) add('clipped', 'brief panel: ' + name(e) + ' outside the panel (' + Math.round(r.left) + '..' + Math.round(r.right) + ')');
    }
    return { issues: [...new Set(issues)] };
  };
  window.__panelAudit = function audit(opts = {}) {
    // Walk only rendered subtrees (display:none, [hidden] and closed <details>
    // bodies are skipped whole: the logo library alone holds thousands of nodes),
    // and remember each visibility answer for this pass.
    const deepAll = root => { const out = []; const walk = n => { for (const e of n.children) { if (e.hidden) continue; if (n.tagName === 'DETAILS' && !n.open && e.tagName !== 'SUMMARY') continue; if (getComputedStyle(e).display === 'none') continue; out.push(e); walk(e); if (e.shadowRoot) walk(e.shadowRoot); } }; walk(root); return out; };
    const seen = new Map(); const shown = e => { if (!seen.has(e)) seen.set(e, shownSlow(e)); return seen.get(e); };
    const issues = []; const add = (cls, msg) => issues.push(cls + ': ' + msg);
    const vw = document.documentElement.clientWidth, vh = innerHeight;
    let panel = document.querySelector('.app[data-workspace] > .panel');
    if (opts.dockOnly) panel = null;
    else if (!panel || !shown(panel)) return { issues: ['setup: no visible panel'], geo: null };

    // overflow-x: the page, the panel, any scroller in the panel.
    const se = document.scrollingElement;
    if (se.scrollWidth > vw + 1) add('overflow-x', 'page is ' + se.scrollWidth + 'px wide at ' + vw);
    // The canvas dock (slide pager, zoom, image buttons) counts too: it is the panel's partner on tablets.
    const dock = document.querySelector('.canvas-stack > .canvas-bottom-actions');
    for (const root of [panel, dock].filter(Boolean)) for (const e of [root, ...deepAll(root)]) {
      if (root === dock && e.closest('.canvas-ai-search-form, [hidden]')) continue;
      if (!shown(e)) continue;
      const s = getComputedStyle(e);
      if (/auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) add('overflow-x', name(e) + ' scrolls sideways (' + e.scrollWidth + ' > ' + e.clientWidth + ')');
      if (root === dock && e.matches('button, input, select') && !srOnly(e)) { const q = e.getBoundingClientRect(); if (q.right > vw + 1 || q.left < -1) add('overflow-x', name(e) + ' runs off the viewport (' + Math.round(q.left) + '..' + Math.round(q.right) + ' of ' + vw + ')'); }
    }

    // Canvas bar v2: every bar button whole inside the bar (the phone bar is a
    // fixed 54px with hidden overflow: a wrapped Clear slide used to be cut off),
    // and one row on wide screens.
    if (dock && shown(dock) && !dock.classList.contains('is-ai-search-expanded')) {
      const d = dock.getBoundingClientRect();
      for (const k of dock.querySelectorAll('button')) {
        if (!shown(k) || srOnly(k) || k.closest('.canvas-ai-search-form, [hidden], [role="menu"]')) continue;
        const q = k.getBoundingClientRect();
        if (q.top < d.top - 1 || q.bottom > d.bottom + 1 || q.left < d.left - 1 || q.right > d.right + 1) add('clipped', 'canvas bar: ' + name(k) + ' cut by the bar (' + Math.round(q.top) + '..' + Math.round(q.bottom) + ' vs ' + Math.round(d.top) + '..' + Math.round(d.bottom) + ')');
      }
      if (vw >= 1440 && d.height > 56) add('wrap', 'canvas bar wraps to ' + Math.round(d.height) + 'px at ' + vw + 'px (one row expected)');
    }

    // overlap: a toast ("Restored your work") must not cover the panel or an open sheet.
    const panelEl = document.querySelector('.app[data-workspace] > .panel');
    for (const t of document.querySelectorAll('.es-toast-region .es-toast')) {
      if (!shown(t) || !panelEl || !shown(panelEl)) continue;
      const a = t.getBoundingClientRect(), b = panelEl.getBoundingClientRect();
      const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left), iy = Math.min(a.bottom, Math.min(b.bottom, vh)) - Math.max(a.top, Math.max(b.top, 0));
      if (ix > 1 && iy > 1) add('overlap', 'toast "' + t.textContent.trim().slice(0, 28) + '" covers the panel (' + Math.round(ix) + 'x' + Math.round(iy) + 'px)');
      if (a.right > vw + 1 || a.left < -1) add('clipped', 'toast runs off the viewport');
    }
    // The editor top bar (undo / redo / template chip / safe zones): nothing
    // past its ends or under the panel, and the template name readable.
    const bar = document.querySelector('.es-topbar');
    if (bar && shown(bar) && vw > 900) {
      const br = bar.getBoundingClientRect();
      for (const k of bar.querySelectorAll('button')) { if (!shown(k)) continue; const q = k.getBoundingClientRect(); if (q.left < br.left - 1 || q.right > br.right + 1) add('clipped', 'top bar: ' + name(k) + ' outside the bar (' + Math.round(q.left) + '..' + Math.round(q.right) + ' vs ' + Math.round(br.left) + '..' + Math.round(br.right) + ')'); }
      const lab = bar.querySelector('.fu-format-chip__label');
      // A long name may end in an ellipsis (full name in the tooltip), but never a bare cut or a stub.
      if (lab && shown(lab) && lab.scrollWidth > lab.clientWidth + 1 && (!ellipsis(lab) || lab.clientWidth < 44)) add('clipped', 'top bar: template name "' + lab.textContent.trim() + '" cut to ' + lab.clientWidth + 'px' + (ellipsis(lab) ? '' : ' without an ellipsis'));
      const ap = document.querySelector('.app[data-workspace] > .panel');
      if (ap && shown(ap) && br.right > ap.getBoundingClientRect().left + 1) add('overlap', 'top bar runs under the panel');
    }
    if (!panel) return { issues: [...new Set(issues)], geo: [], headerStyles: [] };
    // swatch: a colour swatch that matches the panel needs a ring at 3:1 (white on white, navy on dark).
    { const rgb = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
      const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const over = (t, u) => [t[0] * t[3] + u[0] * (1 - t[3]), t[1] * t[3] + u[1] * (1 - t[3]), t[2] * t[3] + u[2] * (1 - t[3]), 1];
      const bgOf = e => { for (let a = e; a; a = a.parentElement) { const c = rgb(getComputedStyle(a).backgroundColor); if (c && c[3] > 0.9) return c; } return [255, 255, 255, 1]; };
      for (const sw of deepAll(panel).filter(k => k.matches('.palette-row .swatch, .stats-double-palette-row .swatch') && shown(k))) {
        const inner = sw.querySelector('.swatch-inner') || sw; const fill = rgb(getComputedStyle(inner).backgroundColor); if (!fill || fill[3] < 0.5) continue;
        const bg = bgOf(sw.parentElement); if (ratio(fill, bg) >= 1.5) continue;
        const sh = getComputedStyle(sw, '::after').boxShadow + ' ' + getComputedStyle(sw).boxShadow;
        const rings = [...sh.matchAll(/rgba?\([^)]+\)/g)].map(m => rgb(m[0])).map(c => ratio(over(c, fill), bg));
        if (!rings.length || Math.max(...rings) < 3) add('swatch', name(sw) + ' (' + getComputedStyle(inner).backgroundColor + ') has no visible ring on the panel (best ' + (rings.length ? Math.max(...rings).toFixed(2) : 0) + ':1)');
      } }
    // wrap: a segmented option's label takes more than two lines.
    for (const o of deepAll(panel).filter(k => k.matches('.select-chips .select-chip, .stat-template-count .post-type-option, .ticker-direction-options > button, .image-asset-tabs > button') && shown(k))) {
      const rg = document.createRange(); rg.selectNodeContents(o);
      const tops = new Set([...rg.getClientRects()].filter(q => q.width > 1).map(q => Math.round(q.top)));
      if (tops.size > 2) add('wrap', name(o) + ' wraps to ' + tops.size + ' lines');
    }
    // clipped: every panel control and text box against its clipping ancestors and the viewport.
    const items = deepAll(panel).filter(e => !e.closest(IGNORE) && (e.matches(CONTROL) || directText(e)) && shown(e) && !srOnly(e));
    for (const e of items) {
      const s = getComputedStyle(e);
      const text = directText(e);
      // Ellipsised text overflows its box on purpose: measure the box, not the text run.
      const ell = ellipsis(e) || (up(e) && ellipsis(up(e)));
      const tr = text && !ell && !e.matches('input, select, textarea, button') ? textRect(e) : null;
      const r = tr || e.getBoundingClientRect();
      if (r.right - r.left < 1) continue;
      // Text cut inside its own box (no ellipsis).
      if (text && !e.matches('input, select, textarea') && /hidden|clip/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1 && !ellipsis(e)) add('clipped', name(e) + ' text cut inside its box (' + e.scrollWidth + ' > ' + e.clientWidth + ')');
      else if (text && !e.matches('input, select, textarea') && ellipsis(e) && e.scrollWidth > e.clientWidth + 1 && e.matches('.slider-val, .card-title, .section-label, label, .studio-accordion-trigger *, .tod-label, .color-group-label')) add('clipped', name(e) + ' label truncated with an ellipsis');
      // Inside a folded (zero-height, clipping) block: not on screen, nothing to check.
      let folded = false;
      for (let a = up(e); a && a !== panel; a = up(a)) { const as = getComputedStyle(a); if (/hidden|clip/.test(as.overflowY) && a.clientHeight <= 4) { folded = true; break; } }
      if (folded) continue;
      // Ancestors that clip or scroll.
      for (let a = up(e); a && a !== document.documentElement; a = up(a)) {
        const as = getComputedStyle(a);
        const ox = as.overflowX, oy = as.overflowY;
        if (ox === 'visible' && oy === 'visible') continue;
        const ar = a.getBoundingClientRect();
        const m = /clip/.test(ox + oy) ? clipMargin(as) : 0;
        const left = ar.left + parseFloat(as.borderLeftWidth) - m, right = ar.left + parseFloat(as.borderLeftWidth) + a.clientWidth + m;
        if (ox !== 'visible' && (r.left < left - 1 || r.right > right + 1)) { add('clipped', name(e) + ' cut ' + (r.right > right + 1 ? 'on the right by ' + Math.round(r.right - right) : 'on the left by ' + Math.round(left - r.left)) + 'px by ' + name(a)); break; }
        if (/hidden|clip/.test(oy) && !/auto|scroll/.test(oy)) {
          const top = ar.top + parseFloat(as.borderTopWidth) - m, bottom = ar.top + parseFloat(as.borderTopWidth) + a.clientHeight + m;
          if (a.clientHeight > 4 && (r.top < top - 1 || r.bottom > bottom + 1)) { add('clipped', name(e) + ' cut ' + (r.bottom > bottom + 1 ? 'at the bottom' : 'at the top') + ' by ' + name(a)); break; }
        }
        if (a === panel) break;
      }
      if (r.right > vw + 1 || r.left < -1) add('clipped', name(e) + ' runs off the viewport (' + Math.round(r.left) + '..' + Math.round(r.right) + ' of ' + vw + ')');
    }

    // inset + header: one grid for every section in the panel, one header style.
    const leadingLeft = box => { // left edge of the first visible thing (icon or text) inside box
      let best = Infinity;
      for (const k of deepAll(box)) { if (!shown(k) || srOnly(k)) continue; if (k.matches('svg, img, i, [class*=icon]') || directText(k)) { const q = directText(k) && !k.matches('svg') ? (textRect(k) || k.getBoundingClientRect()) : k.getBoundingClientRect(); best = Math.min(best, q.left); } }
      return best;
    };
    const sections = [...panel.querySelectorAll('.studio-accordion-section')].filter(shown);
    const geo = [];
    const headerStyles = new Map();
    for (const sec of sections) {
      const trig = sec.querySelector(':scope > .studio-accordion-trigger, :scope > * > .studio-accordion-trigger');
      const body = sec.querySelector('.studio-accordion-body');
      if (!trig || !shown(trig)) continue;
      const label = (trig.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      const open = trig.getAttribute('aria-expanded') === 'true';
      const ts = getComputedStyle(trig);
      const tr = trig.getBoundingClientRect();
      const key = [ts.backgroundColor, ts.borderTopLeftRadius, ts.paddingLeft, ts.paddingRight, Math.round(tr.height), ts.fontSize, ts.fontWeight, ts.borderTopWidth + ' ' + ts.borderTopStyle, ts.boxShadow === 'none' ? 'none' : 'shadow'].join(' | ');
      (headerStyles.get(key) || headerStyles.set(key, []).get(key)).push(label + (open ? ' (open)' : ' (closed)'));
      // The header's leading edge: its content box (the section icon is a ::before), else its first icon / text.
      const head = getComputedStyle(trig, '::before').content !== 'none' && getComputedStyle(trig, '::before').display !== 'none' ? tr.left + parseFloat(ts.borderLeftWidth) + parseFloat(ts.paddingLeft) : leadingLeft(trig);
      const chev = trig.querySelector('.studio-accordion-chevron');
      const headRight = chev && shown(chev) ? chev.getBoundingClientRect().right : tr.right - parseFloat(ts.paddingRight);
      const g = { label, open, head: Math.round(head), headRight: Math.round(headRight) };
      if (open && body && shown(body)) {
        const leaves = deepAll(body).filter(k => !k.closest(IGNORE) && shown(k) && !srOnly(k) && (k.matches(CONTROL + ', img, svg, canvas, .photo-drop, [class*=swatch]') || directText(k)));
        let L = Infinity, R = -Infinity;
        for (const k of leaves) { const q = directText(k) && !k.matches('input, select, textarea, button') ? (textRect(k) || k.getBoundingClientRect()) : k.getBoundingClientRect(); L = Math.min(L, q.left); R = Math.max(R, q.right); }
        if (Number.isFinite(L)) {
          g.content = Math.round(L); g.contentRight = Math.round(R);
          if (Math.abs(L - head) > 1.5) add('inset', '"' + label + '" header starts at ' + Math.round(head) + ' but its content at ' + Math.round(L) + ' (' + (L > head ? '+' : '') + Math.round(L - head) + 'px)');
          if (R > headRight + 1.5) add('inset', '"' + label + '" content reaches ' + Math.round(R) + ', past its header row end ' + Math.round(headRight));
        }
      }
      if (open && body && shown(body)) {
        // Vertical gaps between the body's visible blocks (display:contents wrappers flattened).
        const kids = []; const flat = n => { for (const k of n.children) { if (getComputedStyle(k).display === 'contents') flat(k); else if (shown(k) && !srOnly(k) && getComputedStyle(k).position !== 'absolute' && getComputedStyle(k).position !== 'fixed') kids.push(k); } }; flat(body);
        g.gaps = []; for (let i = 1; i < kids.length; i++) g.gaps.push([Math.round(kids[i].getBoundingClientRect().top - kids[i - 1].getBoundingClientRect().bottom), name(kids[i - 1]).slice(0, 40), name(kids[i]).slice(0, 40)]);
        const bs = getComputedStyle(body); g.pad = [bs.paddingTop, bs.paddingBottom, bs.rowGap].join('/');
      }
      geo.push(g);
    }
    // spacing: a field label sits one token (--panel-label-gap, 4px) above its own control.
    const tokenPx = (v, d) => { const n = parseFloat(getComputedStyle(panel).getPropertyValue(v)); return Number.isFinite(n) ? n : d; };
    const LABEL_GAP = tokenPx('--panel-label-gap', 4);
    const LABELS = '.card-title, .section-label, .tod-label, .color-group-label, .widget-field-label, .slider-label-row, .listicle-field-label, .ig-label, .listicle-asset-label, .stats-entry-grid-label, .ig-cell-label';
    const CTLS = 'input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), select, textarea, .select-dropdown-trigger, .brand-logo-options, .palette-row, .photo-drop, .select-chips, [role=radiogroup], .logo-slot, .image-asset-tabs, .stat-template-count';
    const ctls = deepAll(panel).filter(c => c.matches(CTLS) && shown(c) && !srOnly(c) && c.getBoundingClientRect().height > 8 && !c.closest(IGNORE));
    const labels = deepAll(panel).filter(l => l.matches(LABELS) && shown(l) && !l.closest(IGNORE + ', .studio-accordion-trigger'));
    for (const L of labels) {
      // The label's own line box: its box, or (a <label> wrapping its input) its text line.
      const wraps = ctls.some(c => L.contains(c));
      let lr = L.getBoundingClientRect(), lb = lr.bottom;
      if (wraps) { const t = textRect(L) || (L.firstElementChild && L.firstElementChild.getBoundingClientRect()); if (!t) continue; const lh = parseFloat(getComputedStyle(L).lineHeight) || (t.bottom - t.top); lr = t; lb = t.bottom + Math.max(0, (lh - (t.bottom - t.top)) / 2); if (!directText(L) && L.firstElementChild) lb = L.firstElementChild.getBoundingClientRect().bottom; }
      // The next thing under it: its control, or the next label (a group title such as "Pill position").
      const below = [...ctls.filter(c => !L.contains(c) || wraps), ...labels.filter(o => o !== L && !o.contains(L) && !L.contains(o))].map(c => [c, c.getBoundingClientRect()]).filter(([, q]) => q.top >= lb - 1 && q.left < lr.left + 24 && q.right > lr.left).sort((a, b) => a[1].top - b[1].top)[0];
      if (!below) continue;
      const gap = below[1].top - lb;
      if (gap > 40) continue; // no control right under this label
      if (Math.abs(gap - LABEL_GAP) > 1.5) add('spacing', name(L) + ' sits ' + Math.round(gap) + 'px above its control ' + name(below[0]).replace(/ ".*$/, '') + ' (token ' + LABEL_GAP + 'px)' + (window.__panelDebug ? ' [parent ' + name(up(L)).replace(/ ".*$/, '') + ' ' + getComputedStyle(up(L)).display + ' gap ' + getComputedStyle(up(L)).rowGap + '; label ' + getComputedStyle(L).display + ' mb ' + getComputedStyle(L).marginBottom + ' gap ' + getComputedStyle(L).rowGap + ']' : ''));
    }
    const heads = [...new Set(geo.map(g => g.head))];
    if (heads.length > 1 && Math.max(...heads) - Math.min(...heads) > 1) add('inset', 'section headers on different grids: ' + geo.map(g => g.label + '@' + g.head).join(', '));
    const conts = [...new Set(geo.filter(g => g.content != null).map(g => g.content))];
    if (conts.length > 1 && Math.max(...conts) - Math.min(...conts) > 1) add('inset', 'section content on different grids: ' + geo.filter(g => g.content != null).map(g => g.label + '@' + g.content).join(', '));
    return { issues: [...new Set(issues)], geo, headerStyles: [...headerStyles.entries()] };
  };
  return true;
})()`;

// ── Per-state driver (in page) ──────────────────────────────────────────
const DRIVER = String.raw`(() => {
  if (window.__panelDrive) return true;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const vis = e => e && e.isConnected && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  // Two frames, but never wait on rAF alone: a background tab may not paint, and rAF then never fires.
  const idle = () => Promise.race([new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))), sleep(250)]);
  const pickerFor = ws => document.querySelector({ instagram: '#instagram-post-type-select', youtube: '#youtube-variation-select', newsletter: '#newsletter-asset-select' }[ws]);
  const panel = () => document.querySelector('.app[data-workspace] > .panel');
  const triggers = () => [...document.querySelectorAll('.app[data-workspace] > .panel .studio-accordion-trigger')].filter(vis);
  const fill = async () => {
    // Sample text: the Social pill text gets two lines, so the Text placement sliders exist.
    const ta = document.getElementById('pill-text');
    if (ta && vis(ta) && !ta.value.trim()) { ta.value = "NFL'S BEST\nTOP 5 QUARTERBACKS"; ta.dispatchEvent(new Event('input', { bubbles: true })); await idle(); }
    // Every slider to its minimum: the widest readout ("-500").
    for (const r of panel().querySelectorAll('input[type=range]')) { if (!vis(r) || r.disabled) continue; r.value = r.min || '-100'; r.dispatchEvent(new Event('input', { bubbles: true })); }
    await idle();
  };
  const closedStyles = () => window.__panelAudit().headerStyles;
  const openAll = async () => { for (const t of triggers()) if (t.getAttribute('aria-expanded') === 'false') t.click(); await idle(); await sleep(200); };
  const auditTwice = async () => { let r = window.__panelAudit(); if (r.issues.length) { await sleep(600); r = window.__panelAudit(); } return r; };
  const headerCheck = (closed, open) => { // one header style across sections, open or closed
    const keys = new Map();
    for (const [k, labels] of [...(closed || []), ...(open || [])]) keys.set(k, [...(keys.get(k) || []), ...labels]);
    if (keys.size <= 1) return [];
    return ['header: ' + keys.size + ' header styles: ' + [...keys.entries()].map(([k, l]) => '[' + l.slice(0, 4).join(', ') + '] ' + k).join('  //  ')];
  };
  window.__panelDrive = {
    templates(ws) { const s = pickerFor(ws); return s ? [...s.options].filter(o => !o.disabled && !o.hidden).map(o => o.value) : ['']; },
    async select(ws, value) {
      const s = pickerFor(ws);
      if (s && value && s.value !== value) { s.value = value; s.dispatchEvent(new Event('change', { bubbles: true })); await sleep(450); }
      return true;
    },
    async desktop() {
      await fill();
      // Close all first to read the closed header style, then open all.
      for (const t of triggers()) if (t.getAttribute('aria-expanded') === 'true') t.click();
      await idle(); await sleep(120);
      const closed = triggers().length ? closedStyles() : [];
      await openAll(); await fill();
      this.toast(true);
      const r = await auditTwice();
      this.toast(false);
      r.issues.push(...headerCheck(closed, r.headerStyles));
      return { panel: r };
    },
    // Hover: the first open header's centre (for a real mouse move from Node), then the style check.
    hoverTarget() { const t = triggers().find(x => { const r = x.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }); if (!t) return null; const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
    hoverCheck() {
      const ts = triggers(); if (ts.length < 1) return [];
      const hovered = ts.find(t => t.matches(':hover')); if (!hovered) return [];
      const paint = t => { const s = getComputedStyle(t); return [s.backgroundColor, s.boxShadow, s.borderTopColor + ' ' + s.borderTopWidth].join(' | '); };
      const rest = ts.filter(t => t !== hovered).map(paint);
      // Compare against a resting header (or the same header once the mouse leaves: done by the caller).
      const base = rest[0] || window.__panelRestPaint;
      const now = paint(hovered);
      return base && now !== base ? ['header: hovering "' + hovered.textContent.trim().slice(0, 24) + '" paints the header differently (' + now + ' vs ' + base + ')'] : [];
    },
    restPaint() { const t = triggers()[0]; if (t) { const s = getComputedStyle(t); window.__panelRestPaint = [s.backgroundColor, s.boxShadow, s.borderTopColor + ' ' + s.borderTopWidth].join(' | '); } return true; },
    async brief(keep) {
      const open = [...document.querySelectorAll('[data-brief="open"]')].find(vis);
      if (!open) return { issues: [] }; // no brief strip on this template
      open.click(); await idle(); await sleep(350);
      const r = window.__briefAudit();
      if (keep) return r;
      return this.briefClose().then(() => r);
    },
    async briefClose() {
      const close = [...document.querySelectorAll('.fu-brief-dock [data-brief="close"]')].find(vis);
      if (close) close.click(); else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(250);
      return true;
    },
    toast(on) {
      document.querySelectorAll('.es-toast[data-panel-qa]').forEach(n => n.remove());
      if (!on) return true;
      let region = document.getElementById('es-toast-region');
      if (!region) { region = document.createElement('div'); region.id = 'es-toast-region'; region.className = 'es-toast-region'; document.body.appendChild(region); }
      const t = document.createElement('div'); t.className = 'es-toast is-success es-toast--action'; t.dataset.panelQa = '1';
      t.innerHTML = '<span>Restored your work from 10:42 AM</span><button type="button" class="es-toast-action">Start fresh</button>';
      region.appendChild(t); return true;
    },
    async canvas() { await fill(); const r = window.__panelAudit({ dockOnly: true }); return r; },
    sheets() { return [...document.querySelectorAll('[data-mobile-editor-trigger]')].filter(vis).map(t => t.dataset.mobileEditorTrigger); },
    async sheet(key) {
      const t = document.querySelector('[data-mobile-editor-trigger="' + key + '"]');
      if (!t) return { issues: ['setup: no ' + key + ' sheet trigger'] };
      if (!(document.body.classList.contains('is-mobile-sheet-open') && document.body.dataset.mobileEditorPanel === key)) { t.click(); await sleep(450); }
      await fill();
      const closed = triggers().some(x => x.getAttribute('aria-expanded') === 'false') ? closedStyles().filter(([, l]) => l.some(x => /closed/.test(x))) : [];
      await openAll(); await fill();
      this.toast(true);
      const r = await auditTwice();
      this.toast(false);
      r.issues.push(...headerCheck(closed, r.headerStyles));
      return r;
    },
    async closeSheet(key) { const t = document.querySelector('[data-mobile-editor-trigger="' + key + '"]'); if (t && document.body.classList.contains('is-mobile-sheet-open')) { t.click(); await sleep(350); } return true; },
    // For screenshots: the panel's scroller and each section's box.
    sectionsForShots() {
      const p = panel(); const out = [];
      let sc = p; for (const e of [p, ...p.querySelectorAll('*')]) { const s = getComputedStyle(e); if (/auto|scroll/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4 && vis(e)) { sc = e; break; } }
      sc.scrollTop = 0;
      const pr = p.getBoundingClientRect();
      return { scroller: sc === p ? 'panel' : 'inner', panel: { x: pr.left, y: Math.max(0, pr.top), w: pr.width, h: Math.min(innerHeight, pr.bottom) - Math.max(0, pr.top) }, count: [...p.querySelectorAll('.studio-accordion-section')].filter(vis).length };
    },
    scrollToSection(i) {
      const p = panel(); const secs = [...p.querySelectorAll('.studio-accordion-section')].filter(vis);
      if (secs[i]) {
        secs[i].scrollIntoView({ block: 'start' });
        // Back off the sticky Export bar / selection strip so the header shows.
        const pr = p.getBoundingClientRect();
        const stick = [...p.querySelectorAll('*')].filter(e => getComputedStyle(e).position === 'sticky' && vis(e)).reduce((m, e) => Math.max(m, e.getBoundingClientRect().bottom - pr.top), 0);
        let sc = secs[i].parentElement; while (sc && sc !== document.body && !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
        if (sc && sc !== document.body) sc.scrollTop -= stick + 8;
      }
      return secs[i] ? (secs[i].querySelector('.studio-accordion-trigger')?.textContent || '').trim().replace(/\W+/g, '-').slice(0, 24) : '';
    },
  };
  return true;
})()`;

async function bootTab(tab, width, theme, ws) {
  const height = width < 768 ? 844 : 900;
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  if (width < 768) await tab.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  await tab.send('Page.navigate', { url: `${base}/__blank` });
  for (let i = 0; i < 40 && (await tab.evaluate('location.href').catch(() => '')) !== `${base}/__blank`; i++) await sleep(150);
  await tab.evaluate(SESSION);
  await tab.evaluate(`(() => { try { localStorage.setItem('frameup.theme', ${JSON.stringify(theme)}); localStorage.setItem('es-theme', ${JSON.stringify(theme)}); } catch {} return 1; })()`);
  await tab.send('Page.navigate', { url: `${base}/index.html${UX ? '?panel=' + UX : ''}#${ws}` });
  for (let i = 0; i < 60; i++) { await sleep(400); const ok = await tab.evaluate("Boolean(document.querySelector('.app[data-workspace] > .panel')) && document.documentElement.style.visibility !== 'hidden' && Boolean(window.FrameUpEditorUI?.ready) && (document.documentElement.dataset.panelUx !== 'steps' || Boolean(window.FrameUpPanelUX?.ready))").catch(() => false); if (ok) break; }
  const where = await tab.evaluate('location.pathname + location.hash');
  if (/login/.test(where)) throw new Error('page went to ' + where + ' (sign-in gate)');
  await tab.evaluate(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)})`);
  await sleep(900);
  // No animations: measure settled layout. Classic 15px scrollbars (Windows, or a Mac with a mouse):
  // overlay scrollbars hide content that a real scrollbar would push or cut.
  await tab.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*,*::before,*::after{animation:none!important;transition:none!important} ::-webkit-scrollbar{width:15px;height:15px} ::-webkit-scrollbar-thumb{background:#8a919e}'; document.head.appendChild(s); document.querySelectorAll('.fu-tour-toast, .fu-offer').forEach(n => n.remove()); return 1; })()`);
  await tab.evaluate(AUDIT); await tab.evaluate(DRIVER);
  if (process.env.PANEL_DEBUG) await tab.evaluate('window.__panelDebug = true');
}

async function hover(tab, where, tag) {
  if (where === '390') return [];
  await tab.evaluate('window.__panelDrive.restPaint()');
  const pt = await tab.evaluate('window.__panelDrive.hoverTarget()');
  if (!pt) return [];
  await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
  await sleep(80);
  const out = await tab.evaluate('window.__panelDrive.hoverCheck()');
  if (SHOTS && tag) { const p = (await tab.evaluate('window.__panelDrive.sectionsForShots()')).panel; if (p.w > 10) await shoot(tab, path.join(SHOTS, `${tag}--hover.png`), { x: p.x, y: p.y, width: p.w, height: p.h }); }
  await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  return out;
}
async function shoot(tab, file, clip) {
  const s = await tab.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  if (s.result?.data) fs.writeFileSync(file, Buffer.from(s.result.data, 'base64'));
}
async function shots(tab, tag, sections = true) {
  if (!SHOTS) return;
  await shoot(tab, path.join(SHOTS, `${tag}--page.png`));
  if (!sections) return;
  const info = await tab.evaluate('window.__panelDrive.sectionsForShots()');
  for (let i = 0; i < info.count; i++) {
    const sec = await tab.evaluate(`window.__panelDrive.scrollToSection(${i})`);
    await sleep(120);
    const p = info.panel; if (p.w < 10 || p.h < 10) continue;
    await shoot(tab, path.join(SHOTS, `${tag}--${i}-${sec}.png`), { x: p.x, y: p.y, width: p.w, height: p.h });
  }
}

const failures = []; let states = 0;
// One state: the page as left by the previous state, this template selected.
async function runState(tab, width, theme, ws, v, first) {
  const out = []; let n = 0; const where = `${width}/${theme}/${ws}/${v}`;
  await tab.evaluate(`window.__panelDrive.select(${JSON.stringify(ws)}, ${JSON.stringify(v)})`);
  if (width > 900) {
    // Classic panel: one pass. Steps: one pass per step.
    const steps = await tab.evaluate("document.documentElement.dataset.panelUx === 'steps' && Boolean(window.FrameUpPanelUX?.ready)");
    const views = steps ? await tab.evaluate('window.FrameUpPanelUX.refresh()') : [''];
    if (steps && !views.length) out.push(`${where}: steps: no steps`);
    for (const view of views) {
      if (view) { await tab.evaluate(`window.FrameUpPanelUX.show(${JSON.stringify(view)})`); await sleep(150); }
      const at = view ? `${where}[${view}]` : where; const tag = `${width}-${theme}-${ws}-${v}${view ? '-' + view : ''}`;
      const res = await tab.evaluate('window.__panelDrive.desktop()'); n++;
      for (const m of [...res.panel.issues, ...await hover(tab, String(width), tag)]) out.push(`${at}: ${m}`);
      if (process.env.PANEL_DEBUG) console.log(at, JSON.stringify(res.panel.geo));
      await shots(tab, tag);
    }
    if (steps && views.length) await tab.evaluate(`window.FrameUpPanelUX.show(${JSON.stringify(views[0])})`);
  } else {
    // No sheet open: the canvas and its dock (slide pager) on their own.
    const c = await tab.evaluate('window.__panelDrive.canvas()'); n++;
    for (const m of c.issues) out.push(`${where}/canvas: ${m}`);
    await shots(tab, `${width}-${theme}-${ws}-${v}-canvas`, false);
    for (const key of await tab.evaluate('window.__panelDrive.sheets()')) {
      const r = await tab.evaluate(`window.__panelDrive.sheet(${JSON.stringify(key)})`); n++;
      if (process.env.PANEL_DEBUG) console.log(where, key, JSON.stringify(r.geo));
      for (const m of r.issues) out.push(`${where}/sheet:${key}: ${m}`);
      await shots(tab, `${width}-${theme}-${ws}-${v}-${key}`);
      await tab.evaluate(`window.__panelDrive.closeSheet(${JSON.stringify(key)})`);
    }
  }
  if (first) {
    // The brief panel open (desktop: over the settings column; <= 900: a bottom sheet).
    const b = await tab.evaluate('window.__panelDrive.brief(true)'); n++;
    for (const m of b.issues) out.push(`${where}/brief: ${m}`);
    if (SHOTS) await shots(tab, `${width}-${theme}-${ws}-${v}-brief`, false);
    await tab.evaluate('window.__panelDrive.briefClose()');
  }
  return { out, n };
}

const closeTab = async tab => { try { tab.ws.close(); } catch {} await fetch(`http://127.0.0.1:${cdpPort}/json/close/${tab.targetId}`).catch(() => {}); };
async function runCombo(width, theme) {
  let tab = await openTab();
  try {
    for (const ws of WORKSPACES) {
      if (ONLY[2] && ONLY[2] !== ws) continue;
      await bootTab(tab, width, theme, ws);
      const values = (await tab.evaluate(`window.__panelDrive.templates(${JSON.stringify(ws)})`)).filter(v => !ONLY[3] || v === ONLY[3]);
      for (const v of values) {
        const where = `${width}/${theme}/${ws}/${v}`;
        if (process.env.PANEL_VERBOSE) console.log('state ' + where);
        // Headless Chrome can stall a tab under heavy machine load (timers and
        // frames stop): a stuck state gets a fresh tab and one more try.
        for (let attempt = 1; attempt <= 2; attempt++) {
          try { const r = await runState(tab, width, theme, ws, v, v === values[0]); states += r.n; failures.push(...r.out); break; }
          catch (err) {
            await closeTab(tab); tab = await openTab(); await bootTab(tab, width, theme, ws);
            if (attempt === 2) failures.push(`${where}: driver error ${err.message.slice(0, 200)}`);
            else if (process.env.PANEL_VERBOSE) console.log('  retry after ' + err.message.slice(0, 80));
          }
        }
      }
    }
  } finally { await closeTab(tab); }
}

const started = Date.now();
const combos = [];
for (const w of WIDTHS) for (const t of THEMES) if ((!ONLY[0] || +ONLY[0] === w) && (!ONLY[1] || ONLY[1] === t)) combos.push([w, t]);
try {
  const queue = [...combos];
  const lanes = Math.max(1, Number(process.env.PANEL_TABS || 5));
  await Promise.all(Array.from({ length: lanes }, async () => { while (queue.length) { const [w, t] = queue.shift(); await runCombo(w, t); } }));
} catch (err) {
  console.log('panel spacing: ' + err.message); cleanup(); process.exit(1);
}
cleanup();
const uniq = [...new Set(failures)];
for (const f of uniq) console.log('FAIL ' + f);
console.log(`panel spacing: ${states} states in ${Math.round((Date.now() - started) / 1000)}s (${combos.length} width/theme combos); ${uniq.length} problem(s)`);
process.exit(uniq.length ? 1 : 0);
