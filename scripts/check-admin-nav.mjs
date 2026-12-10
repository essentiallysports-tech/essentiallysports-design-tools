// Admin-only nav items (Newsroom, Hero FI, Dashboard) on every page, in real
// headless Chrome. Owner report 2026-12-09: they showed on Home only, and
// vanished on any other page. app-shell.js read the navbar's Dashboard link
// once, 2.5 s after load, and only dashboard-data.js (Home and a few pages)
// ever revealed it.
// The role check is stubbed: window.ESAuth is wrapped as es-auth.js sets it,
// and its Supabase client answers is_es_designer_admin after a delay longer
// than the old 2.5 s timer. Every other Supabase request is blocked, every
// /api/* call is answered locally. No AI, no Supabase, no network.
// Checks:
//   - generate.html / fi-studio.html (no dashboard-data.js) and index.html
//     (dashboard-data.js): an admin sees the items in the sidebar, the phone
//     menu and the ⌘K palette once the slow check answers;
//   - a non-admin never sees them; one RPC per page load;
//   - the last-known flag (a hash, never the email) shows them early for the
//     same user only; signing out drops it; a "no" from the server hides them
//     and drops the flag;
//     a flag for a different user is ignored and dropped; a failed check
//     leaves things as they were (servers enforce admin anyway);
//   - a failed check on Home (dashboard-data.js answers "no") hides the items
//     but keeps the flag; no SDK session while the tab is signed in keeps it;
//     Generate's framed editor (index.html?embed=) never drops it;
//   - a user switch in one tab: the previous user's late "yes" never shows.
// Run: node scripts/check-admin-nav.mjs   (skips without Chrome)
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('admin nav: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('admin nav: skipped (needs Node with WebSocket)'); process.exit(0); }

const CACHE_KEY = 'frameup.shellAdmin.v1';
const EMAIL = 'qa@essentiallysports.com';
const DELAY = 4000; // longer than the old one-shot 2.5 s timer

const api = (req, url) => {
  if (url.pathname === '/api/fi-restyle' && req.method === 'GET') return { status: 200, body: { configured: true, access: 'admins', model: 'stub', promptVersion: 'stub', perSubjectUsd: 0.0336 } };
  return null;
};
const { server, base } = await startServer({ api });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
});

// Wraps ESAuth the moment es-auth.js publishes it: the Supabase client's
// is_es_designer_admin answers from localStorage '__qa_admin' after its delay.
const STUB = `(() => {
  let cfg = {};
  try { cfg = JSON.parse(localStorage.getItem('__qa_admin') || '{}'); } catch (e) {}
  window.__qaRpc = [];
  window.__qaRelease = () => { const held = window.__qaHeld || []; window.__qaHeld = []; held.forEach(answer => answer()); return held.length; };
  let real;
  Object.defineProperty(window, 'ESAuth', { configurable: true, enumerable: true, get() { return real; }, set(value) {
    if (!value || value.__qa) { real = value; return; }
    const getClient = value.getSupabaseClient;
    const getSession = value.getSession;
    real = Object.freeze({ ...value, __qa: true, async getSession(...args) {
      // A user switch in this tab: window.__qaUser is the new signed-in email.
      if (window.__qaUser) return { user: { email: window.__qaUser } };
      // The SDK has no session right now (a refresh failed offline).
      if (cfg.noSession) return null;
      return getSession(...args);
    }, getSupabaseClient() {
      const client = getClient();
      if (!client) return client;
      return new Proxy(client, { get(target, key) {
        if (key === 'rpc') return (name, ...args) => {
          if (name !== 'is_es_designer_admin') return target.rpc(name, ...args);
          window.__qaRpc.push(performance.now());
          // The answer is fixed when asked: a framed page uses frameAdmin when
          // set, and window.__qaAdminNow overrides both (a user switch).
          const framed = window.self !== window.top;
          const admin = window.__qaAdminNow !== undefined ? window.__qaAdminNow : (framed && cfg.frameAdmin !== undefined ? cfg.frameAdmin : cfg.admin);
          return new Promise(resolve => {
            const answer = () => (window.__qaAnswered = (window.__qaAnswered || 0) + 1, resolve(admin === 'error' ? { data: null, error: { message: 'stub failure' } } : { data: admin === true, error: null }));
            // delay 'manual': held until the test calls __qaRelease(), so the
            // "before the answer" state is checked without racing a timer.
            if (cfg.delay === 'manual' && !framed) (window.__qaHeld = window.__qaHeld || []).push(answer);
            else setTimeout(answer, cfg.delay || 0);
          });
        };
        const v = Reflect.get(target, key);
        return typeof v === 'function' ? v.bind(target) : v;
      } });
    } });
  } });
})();`;

const failures = [];
let passed = 0;
const expect = (ok, what) => { if (ok) passed += 1; else failures.push(what); };
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(100); } return false; };

const shown = sel => `(() => { const a = document.querySelector(${JSON.stringify(sel)}); return Boolean(a) && !a.hidden; })()`;
const hidden = sel => `(() => { const a = document.querySelector(${JSON.stringify(sel)}); return Boolean(a) && a.hidden; })()`;
const SIDEBAR_NEWS = '.es-sidebar [data-shell-id="newsroom"]';
const SIDEBAR_FI = '.es-sidebar [data-shell-id="hero-fi"]';
const SIDEBAR_DASH = '.es-sidebar [data-shell-id="dashboard"]';
const PHONE_NEWS = '.es-mobile-nav [data-shell-id="newsroom"]';
const PHONE_FI = '.es-mobile-nav [data-shell-id="hero-fi"]';
const NAVBAR_DASH = '.navbar [data-admin-only]';
const cacheValue = `localStorage.getItem(${JSON.stringify(CACHE_KEY)})`;
const msSinceLoad = 'performance.now()';
const PALETTE_HAS = label => `(() => { window.FrameUpShell.openPalette(); const t = document.querySelector('.es-palette__list')?.textContent || ''; document.querySelector('.es-palette')?.close(); return t.includes(${JSON.stringify(label)}); })()`;

// cache: undefined = leave as is, null = remove, string = set.
async function open(page, { admin, delay = DELAY, cache, frameAdmin, noSession } = {}) {
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of ${JSON.stringify(EMAIL)}) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); localStorage.setItem('__qa_admin', ${JSON.stringify(JSON.stringify({ admin, delay, frameAdmin, noSession }))}); return true; })()`);
  if (cache === null) await evaluate(`localStorage.removeItem(${JSON.stringify(CACHE_KEY)}), true`);
  else if (typeof cache === 'string') await evaluate(`localStorage.setItem(${JSON.stringify(CACHE_KEY)}, ${JSON.stringify(cache)}), true`);
  await send('Page.navigate', { url: `${base}/${page}` });
  const ok = await waitFor(`document.readyState !== 'loading' && Boolean(document.querySelector(${JSON.stringify(SIDEBAR_NEWS)})) && Boolean(document.querySelector(${JSON.stringify(PHONE_NEWS)}))`, 30000);
  if (!ok) throw new Error(`${page} did not build the sidebar: ${await evaluate('location.href')}`);
}

let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*://*.supabase.co/*', '*://www.essentiallysports.com/*', '*://image-cdn.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*', '*cdn.jsdelivr.net*'] });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB });

  // ── 1. Generate (no dashboard-data.js), admin, slow check, nothing cached.
  // The answer is held until released, so "before the answer" is not a race.
  await open('generate.html', { admin: true, delay: 'manual', cache: null });
  await waitFor('window.__qaRpc.length > 0', 10000);
  await sleep(DELAY); // longer than the old one-shot 2.5 s timer
  expect(await evaluate(`!window.__qaAnswered && ${hidden(SIDEBAR_NEWS)} && ${hidden(SIDEBAR_FI)}`), 'generate admin: hidden while the check is still running (nothing cached)');
  await evaluate('window.__qaRelease()');
  expect(await waitFor(`${shown(SIDEBAR_NEWS)} && ${shown(SIDEBAR_FI)}`, 15000), 'generate admin: Newsroom and Hero FI appear in the sidebar after a slow check');
  const revealedAt = await evaluate(`window.__qaRpc[0]`);
  expect(await evaluate(`${msSinceLoad} - ${revealedAt} >= ${DELAY - 200}`), 'generate admin: revealed by the server answer (not before it)');
  expect(await evaluate(shown(SIDEBAR_DASH)), 'generate admin: Dashboard shows in the sidebar');
  expect(await evaluate(`${shown(PHONE_NEWS)} && ${shown(PHONE_FI)}`), 'generate admin: the phone menu shows Newsroom and Hero FI');
  expect(await evaluate(`(() => { const a = document.querySelector(${JSON.stringify(NAVBAR_DASH)}); return Boolean(a) && !a.hidden && a.classList.contains('is-admin-visible') && document.documentElement.classList.contains('has-dashboard-admin'); })()`), 'generate admin: the navbar Dashboard link is revealed too');
  expect(await evaluate(PALETTE_HAS('Newsroom')) && await evaluate(PALETTE_HAS('Hero FI')), 'generate admin: the ⌘K palette lists Newsroom and Hero FI');
  const cached = await evaluate(cacheValue);
  expect(Boolean(cached) && JSON.parse(cached).admin === true && !cached.includes('@') && !cached.toLowerCase().includes('qa'), `generate admin: the last-known flag is kept as a hash, no email (${cached})`);
  await sleep(600);
  expect(await evaluate('window.__qaRpc.length') === 1, `generate admin: one role check per page load (${await evaluate('window.__qaRpc.length')})`);

  // ── 2. Same user again: the flag shows the items before the server answers.
  await open('generate.html', { admin: true, delay: 'manual' });
  await waitFor('window.__qaRpc.length > 0', 10000);
  expect(await evaluate(`${shown(SIDEBAR_NEWS)} && ${shown(SIDEBAR_FI)} && ${shown(PHONE_NEWS)}`), 'cache: the same admin sees the items at once');
  expect(await evaluate(`!window.__qaAnswered`), 'cache: ...while the server check is still running');
  expect(await evaluate(`!document.querySelector(${JSON.stringify(NAVBAR_DASH)}).classList.contains('is-admin-visible')`), 'cache: the navbar Dashboard link waits for the server');
  // Signing out drops the flag (es-auth.js logout clears its storage at once).
  expect(await evaluate(`${cacheValue} !== null`), 'sign-out: (setup) the flag is there');
  expect(await evaluate(`(() => { window.ESAuth.logout().catch(() => {}); return ${cacheValue} === null; })()`), 'sign-out: signing out drops the last-known flag');

  // ── 3. The server now says no: the cached items go, and so does the flag.
  await open('generate.html', { admin: false, delay: 'manual', cache: cached });
  await waitFor('window.__qaRpc.length > 0', 10000);
  expect(await evaluate(shown(SIDEBAR_NEWS)), 'revoked: the flag shows the items early');
  await evaluate('window.__qaRelease()');
  expect(await waitFor(`${hidden(SIDEBAR_NEWS)} && ${hidden(SIDEBAR_FI)} && ${hidden(PHONE_NEWS)} && ${hidden(SIDEBAR_DASH)}`, 10000), 'revoked: the server "no" hides them');
  expect(await evaluate(`${cacheValue} === null`), 'revoked: the last-known flag is dropped');
  expect(await evaluate(PALETTE_HAS('Newsroom')) === false, 'revoked: the palette no longer lists Newsroom');

  // ── 4. Non-admin, nothing cached: never shown.
  await open('generate.html', { admin: false, delay: 3000, cache: null });
  await sleep(800);
  expect(await evaluate(`${hidden(SIDEBAR_NEWS)} && ${hidden(SIDEBAR_FI)} && ${hidden(PHONE_NEWS)}`), 'non-admin: hidden while checking');
  await sleep(3600);
  expect(await evaluate(`${hidden(SIDEBAR_NEWS)} && ${hidden(SIDEBAR_FI)} && ${hidden(PHONE_NEWS)} && ${hidden(SIDEBAR_DASH)} && ${hidden(NAVBAR_DASH)}`), 'non-admin: hidden after the check');
  expect(await evaluate(PALETTE_HAS('Hero FI')) === false, 'non-admin: the palette never lists Hero FI');

  // ── 5. A flag left by a different user: ignored and dropped.
  await open('generate.html', { admin: false, delay: 3000, cache: JSON.stringify({ user: 'someone-else', admin: true }) });
  await sleep(300);
  expect(await evaluate(hidden(SIDEBAR_NEWS)), 'other user: another account\'s flag does not show the items');
  expect(await waitFor(`${cacheValue} === null`, 6000), 'other user: the stale flag is dropped');

  // ── 6. The check fails (offline): an admin's cached items stay, a non-cached page stays hidden.
  await open('generate.html', { admin: true, delay: 200, cache: null });
  expect(await waitFor(shown(SIDEBAR_NEWS), 10000), 'error: (setup) admin flag stored');
  await open('generate.html', { admin: 'error', delay: 500 });
  await sleep(1500);
  expect(await evaluate(shown(SIDEBAR_NEWS)), 'error: a failed check leaves the admin\'s items in place');
  expect(await evaluate(`${cacheValue} !== null`), 'error: a failed check keeps the flag');
  await open('generate.html', { admin: 'error', delay: 500, cache: null });
  await sleep(1500);
  expect(await evaluate(hidden(SIDEBAR_NEWS)), 'error: nothing cached, a failed check shows nothing');

  // ── 7. Hero FI page, admin, slow check.
  await open('fi-studio.html', { admin: true, cache: null });
  expect(await waitFor(`${shown(SIDEBAR_FI)} && ${shown(SIDEBAR_NEWS)}`, 15000), 'fi-studio admin: Hero FI and Newsroom appear after a slow check');

  // ── 8. Home (dashboard-data.js decides), admin, slow check past 2.5 s.
  await open('index.html', { admin: true, cache: null });
  expect(await waitFor(`${shown(SIDEBAR_NEWS)} && ${shown(SIDEBAR_FI)} && ${shown(PHONE_NEWS)}`, 20000), 'home admin: the items appear after a check slower than 2.5 s');
  expect(await evaluate('window.__qaRpc.length') === 1, `home: dashboard-data.js and the shell share one role check (${await evaluate('window.__qaRpc.length')})`);
  await open('index.html', { admin: false, delay: 1500, cache: null });
  await sleep(2500);
  expect(await evaluate(`${hidden(SIDEBAR_NEWS)} && ${hidden(SIDEBAR_FI)}`), 'home non-admin: hidden');

  // ── 9. Home, the check fails: dashboard-data.js counts that as "no", so the
  // items hide, but the flag stays for the next page (one outage on Home must
  // not wipe it everywhere).
  await open('index.html', { admin: 'error', delay: 200, cache: cached });
  await waitFor('window.__qaAnswered > 0', 10000);
  expect(await waitFor(`${hidden(SIDEBAR_NEWS)} && ${hidden(SIDEBAR_FI)}`, 10000), 'home error: dashboard-data\'s "no" hides the items');
  await sleep(800);
  expect(await evaluate(`${cacheValue} === ${JSON.stringify(cached)}`), 'home error: a failed check on Home keeps the flag');

  // ── 10. Generate's hidden editor (index.html?embed=) only reads the flag:
  // its own check answering "no" (or failing) never drops it.
  await open('generate.html', { admin: 'error', frameAdmin: false, delay: 200, cache: cached });
  await waitFor('window.__qaAnswered > 0', 10000);
  await evaluate(`(() => { const f = document.createElement('iframe'); f.id = '__qaFrame'; f.src = 'index.html?embed=generate#instagram'; f.style.cssText = 'position:fixed;left:-9999px;width:800px;height:600px'; document.body.appendChild(f); return true; })()`);
  const frameAnswered = await waitFor(`(() => { try { return (document.getElementById('__qaFrame').contentWindow.__qaAnswered || 0) > 0; } catch (e) { return false; } })()`, 20000);
  expect(frameAnswered, 'framed: (setup) the framed editor ran its own role check');
  await sleep(1500);
  expect(await evaluate(`${cacheValue} === ${JSON.stringify(cached)}`), 'framed: the framed editor\'s "no" leaves the flag in place');
  expect(await evaluate(shown(SIDEBAR_NEWS)), 'framed: the visible page keeps the admin items (its own check failed, flag kept)');

  // ── 10b. The SDK gives no session right now but the tab is still signed in:
  // unknown, so the flag and the items stay.
  await open('generate.html', { admin: true, delay: 200, cache: cached, noSession: true });
  await sleep(2000);
  expect(await evaluate(`${cacheValue} === ${JSON.stringify(cached)} && ${shown(SIDEBAR_NEWS)}`), 'no session yet: the flag and the items stay (unknown, not no)');

  // ── 11. A different user signs in inside this tab while A's check is in
  // flight: A's late "yes" must never show the items to B.
  const OTHER = 'other@essentiallysports.com';
  await open('generate.html', { admin: true, delay: 'manual', cache: null });
  await waitFor('window.__qaRpc.length > 0', 10000);
  await evaluate(`(() => {
    window.__qaEverShown = false;
    window.__qaEvents = [];
    window.addEventListener('es:auth-updated', e => window.__qaEvents.push('updated:' + e.detail?.email));
    window.addEventListener('es:auth-ready', () => window.__qaEvents.push('ready'));
    const watch = () => { for (const s of [${JSON.stringify(SIDEBAR_NEWS)}, ${JSON.stringify(PHONE_NEWS)}, ${JSON.stringify(NAVBAR_DASH)}]) { const el = document.querySelector(s); if (el && !el.hidden) window.__qaEverShown = true; } };
    new MutationObserver(watch).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
    window.__qaAdminNow = false;
    window.__qaUser = ${JSON.stringify(OTHER)};
    for (const k of Object.keys(localStorage).filter(k => /^sb-.*-auth-token$/.test(k))) { try { const v = JSON.parse(localStorage.getItem(k)); v.user.email = ${JSON.stringify(OTHER)}; localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
    sessionStorage.setItem(window.ESAuth.AUTH_STORAGE_KEY, JSON.stringify({ user: { email: ${JSON.stringify(OTHER)} }, mode: 'supabase' }));
    window.dispatchEvent(new CustomEvent('es:auth-updated', { detail: { email: ${JSON.stringify(OTHER)} } }));
    return true;
  })()`);
  expect(await evaluate('window.__qaRelease()') === 1, 'user switch: (setup) A\'s answer was held');
  expect(await waitFor('window.__qaRpc.length >= 2', 10000), 'user switch: the shell asks again for the new user');
  await evaluate('window.__qaRelease()');
  await sleep(800);
  expect(await evaluate(`!window.__qaEverShown && ${hidden(SIDEBAR_NEWS)} && ${hidden(PHONE_NEWS)} && ${hidden(NAVBAR_DASH)}`), 'user switch: the previous user\'s "yes" never shows the items to the new user');
  expect(await evaluate(`${cacheValue} === null`), 'user switch: no flag stored from the previous user\'s answer');
  // 2 normally; 3 when es-auth re-mirrors its own stored session mid-check (a
  // stubbed switch only): the stale-answer retry is capped, so never more.
  expect(await evaluate('window.__qaRpc.length') <= 3, `user switch: the re-ask is bounded, no loop (${await evaluate('window.__qaRpc.length')}; ${await evaluate('window.__qaEvents.join(", ")')})`);

  // ── Static: no one-shot timer left.
  const fs = await import('node:fs');
  const shellSrc = fs.readFileSync(new URL('../app-shell.js', import.meta.url), 'utf8');
  expect(!/setTimeout\([^\n]*isAdmin\(\)[^\n]*2500\)/.test(shellSrc), 'static: no 2.5 s one-shot admin reveal');
  expect(/new MutationObserver/.test(shellSrc) && /es:auth-updated/.test(shellSrc), 'static: the shell follows the navbar link and auth updates');
  const authSrc = fs.readFileSync(new URL('../es-auth.js', import.meta.url), 'utf8');
  expect(authSrc.includes(`SHELL_ADMIN_KEY = '${CACHE_KEY}'`) && shellSrc.includes(`ADMIN_CACHE_KEY = '${CACHE_KEY}'`), 'static: es-auth.js clears the same key the shell writes');
  // Every page that loads the shell loads the same build of it.
  const pages = fs.readdirSync(new URL('..', import.meta.url)).filter(f => f.endsWith('.html')).map(f => f)
    .concat(fs.readdirSync(new URL('../ai-page', import.meta.url)).filter(f => f.endsWith('.html')).map(f => `ai-page/${f}`));
  const keys = new Set(pages.map(f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').match(/app-shell\.js\?v=([^"]+)"/)?.[1]).filter(Boolean));
  expect(keys.size === 1, `static: one app-shell.js cache key on every page (${[...keys].join(', ')})`);

  const real = errors.filter(e => !/supabase|Failed to fetch|ERR_BLOCKED|NetworkError/i.test(e));
  expect(!real.length, `no uncaught page errors (${real.slice(0, 3).join(' | ')})`);
} catch (error) {
  failures.push(`crashed: ${error.message}`);
} finally {
  browser.close();
  server.close();
}

if (failures.length) {
  console.log(`admin nav: ${failures.length} failed, ${passed} passed`);
  failures.forEach(f => console.log('  FAIL ' + f));
  exitCode = 1;
} else {
  console.log(`admin nav: ${passed} checks passed`);
}
process.exit(exitCode);
