#!/usr/bin/env node
// One-pane right panel (2026-12-11, frameup-panel-one.css): real headless Chrome,
// Social Media / YouTube / Newsletter, light and dark, at 1440 / 1024 / 768 / 375.
// Fails when:
//   mode       the Steps panel or the Content / Photos / Style tab bar shows
//   dropdown   the workspace's original template dropdown is missing
//              (Post type, Newsletter asset + brand, YouTube Layout)
//   order      the pane is not Template → Text → Photo → Brand, top to bottom
//   folds      Text is not open or Brand is not folded on a first visit
//   phantom    a folded section still adds scroll height below Export
//   export     the Export row is not inside the visible pane (desktop)
//   overflow   sideways scroll of the page or the pane
// Phones / tablets (≤ 900px) keep their bottom-bar sheets: only mode, dropdown and
// overflow are checked there (the Format sheet, which holds the template dropdown). Every API is stubbed;
// nothing real is called. Run: node scripts/check-panel-one-pane.mjs
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('check-panel-one-pane: skipped (no Chrome; set CHROME_PATH)'); process.exit(0); }

const { server, base } = await startServer();
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const waitFor = async (expr, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(150); } return false; };

const failures = [];
let checks = 0;
const expect = (cond, label) => { checks += 1; if (!cond) failures.push(label); };

// Narrow with PANEL_ONE_ONLY=1440:newsletter:dark (any part may be left out).
const [onlyW, onlyWs, onlyTheme] = (process.env.PANEL_ONE_ONLY || '').split(':');
const SIZES = [[1440, 900], [1024, 768], [768, 1024], [375, 812]].filter(([w]) => !onlyW || String(w) === onlyW);
const WORKSPACES = ['instagram', 'youtube', 'newsletter', 'newsletter:ticker'].filter(ws => !onlyWs || ws === onlyWs);
const THEMES = ['light', 'dark'].filter(th => !onlyTheme || th === onlyTheme);

const MEASURE = `(() => {
  const p = document.querySelector('.app[data-workspace] > .panel');
  if (!p) return { error: 'no panel' };
  const shown = el => el && el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none' && !el.hidden;
  const items = [];
  const flat = el => { for (const c of el.children) { const cs = getComputedStyle(c); if (cs.display === 'contents') flat(c); else if (shown(c) && c.getBoundingClientRect().height > 0) items.push(c); } };
  flat(p);
  p.scrollTop = 0;
  const top = el => el.getBoundingClientRect().top + p.scrollTop;
  const key = c => c.dataset.studioAccordionSection || (c.classList.contains('studio-primary-controls') ? 'template'
    : c.classList.contains('studio-dock-section') ? 'photo' : c.classList.contains('studio-ai-section') ? 'pool'
    : c.classList.contains('studio-export-section') ? 'export' : '');
  const list = items.filter(c => key(c) && key(c) !== 'export').sort((a, b) => top(a) - top(b)).map(c => ({ key: key(c), open: c.classList.contains('is-open') }));
  const exportRow = items.find(c => key(c) === 'export');
  const ws = document.body.dataset.currentPage;
  const dropdowns = ws === 'instagram' ? ['#post-type-control'] : ws === 'newsletter' ? (innerWidth > 900 ? ['#newsletter-asset-card', '#newsletter-brand-select'] : ['#newsletter-asset-card']) : ['.youtube-control-row'];
  const dropdownShown = dropdowns.every(sel => { const el = document.querySelector(sel); return el && (shown(el) || shown(el.closest('.card')) || shown(el.parentElement?.querySelector('.select-dropdown'))); });
  p.scrollTop = p.scrollHeight;
  const er = exportRow?.getBoundingClientRect();
  const pr = p.getBoundingClientRect();
  const exportInView = Boolean(er) && er.top >= pr.top - 1 && er.bottom <= Math.min(pr.bottom, innerHeight) + 1;
  // Scrolled to the end, nothing should be left under the last row (a folded
  // section's hidden controls once added ~90px of empty scroll).
  const lastBottom = Math.max(...items.map(c => c.getBoundingClientRect().bottom));
  // The pane's own bottom padding (the phone sheet keeps 14px) is not a gap.
  const gapBelow = p.scrollHeight > p.clientHeight + 1 ? Math.round(pr.bottom - lastBottom - (parseFloat(getComputedStyle(p).paddingBottom) || 0)) : 0;
  p.scrollTop = 0;
  const er0 = exportRow?.getBoundingClientRect();
  const exportInViewTop = Boolean(er0) && er0.bottom <= Math.min(pr.bottom, innerHeight) + 1 && er0.top >= pr.top - 1;
  return {
    ws,
    panelMode: document.documentElement.dataset.panel || '',
    steps: Boolean(document.querySelector('.pux-stepper, [data-pux-step]')) || document.documentElement.hasAttribute('data-panel-ux'),
    tabs: shown(document.querySelector('.studio-inspector-tabs')),
    dropdownShown,
    list,
    exportInView, exportInViewTop,
    phantom: gapBelow,
    pageOverflow: document.documentElement.scrollWidth - innerWidth,
    paneOverflow: p.scrollWidth - p.clientWidth,
    photoless: document.body.dataset.photosTab === 'off',
    photoShown: shown(document.querySelector('.studio-dock-section')) || shown(document.querySelector('.studio-ai-section')),
  };
})()`;

const RANK = { template: 0, content: 1, widgetMain: 1, widgetPicks: 1, trivia: 1, ticker: 1, list: 1, list2: 1, images: 2, photo: 3, pool: 4, layout: 5, brand: 6 };

let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  for (const [w, h] of SIZES) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
    for (const wsKey of WORKSPACES) {
      const [ws, named] = wsKey.split(':');
      // Newsletter remembers the last asset: pin it so every run starts the same.
      const asset = named || (ws === 'newsletter' ? 'feature-image' : '');
      for (const theme of THEMES) {
        const where = `${w} ${wsKey} ${theme}`;
        if (process.env.PANEL_ONE_VERBOSE) console.log('…', where);
        await send('Page.navigate', { url: `${base}/__blank` });
        await waitFor(`location.pathname === '/__blank'`);
        await evaluate(FAKE_SESSION);
        // A first visit: no remembered folds, the old Steps choice still stored (it must be ignored).
        await evaluate(`localStorage.removeItem('frameup.studioSections.v2'); localStorage.setItem('frameup.panel', 'steps'); localStorage.setItem('frameup-tour-offer-dismissed', '1'); true`);
        await send('Page.navigate', { url: `${base}/index.html#${ws}` });
        const ready = await waitFor(`document.readyState === 'complete' && document.body.dataset.currentPage === '${ws}' && Boolean(document.querySelector('.app[data-workspace] > .panel [data-studio-accordion-list]')) && document.documentElement.style.visibility !== 'hidden'`, 90000);
        if (!ready) { failures.push(`${where}: the editor did not load`); continue; }
        await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); window.FrameUpTheme?.apply?.(${JSON.stringify(theme)}); return true; })()`);
        if (asset) {
          await evaluate(`(() => { const s = document.getElementById('newsletter-asset-select'); s.value = ${JSON.stringify(asset)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
        }
        await sleep(asset ? 1400 : 700);
        if (w <= 900) {
          // The template dropdown lives in the phone's Format sheet.
          await evaluate(`(() => { const b = document.querySelector('[data-mobile-editor-trigger="format"]') || document.querySelector('[data-mobile-editor-nav] button'); b?.click(); return Boolean(b); })()`);
          await sleep(600);
        }
        const m = await evaluate(MEASURE);
        if (m.error) { failures.push(`${where}: ${m.error}`); continue; }
        expect(m.panelMode === 'one' && !m.steps, `${where}: mode: one pane, no Steps (${m.panelMode}, steps=${m.steps})`);
        if (w > 900) expect(!m.tabs, `${where}: mode: no Content / Photos / Style tab bar`);
        expect(m.dropdownShown, `${where}: dropdown: the original template dropdown shows`);
        if (w <= 900) {
          expect(m.pageOverflow <= 0 && m.paneOverflow <= 0, `${where}: overflow: page ${m.pageOverflow}px, pane ${m.paneOverflow}px`);
          continue;
        }
        const ranks = m.list.map(s => RANK[s.key] ?? 9);
        expect(ranks.every((r, i) => !i || r >= ranks[i - 1]), `${where}: order: ${m.list.map(s => s.key).join(' > ')}`);
        expect(m.list[0]?.key === 'template', `${where}: order: Template first (${m.list[0]?.key})`);
        const text = m.list.find(s => RANK[s.key] === 1);
        const brand = m.list.find(s => s.key === 'brand');
        const single = m.list.filter(s => s.key in RANK && RANK[s.key] !== 0 && !['photo', 'pool'].includes(s.key)).length === 1;
        if (text) expect(text.open, `${where}: folds: ${text.key} starts open`);
        if (brand && !single) expect(!brand.open, `${where}: folds: Brand starts folded`);
        expect(m.phantom <= 2, `${where}: phantom: ${m.phantom}px of scroll below the last row`);
        if (w > 900) expect(m.exportInView && m.exportInViewTop, `${where}: export: the Export row stays in view (top ${m.exportInViewTop}, bottom ${m.exportInView})`);
        if (m.photoless) expect(!m.photoShown, `${where}: photo: no Photo group on a template without a photo`);
        expect(m.pageOverflow <= 0 && m.paneOverflow <= 0, `${where}: overflow: page ${m.pageOverflow}px, pane ${m.paneOverflow}px`);
      }
    }
  }
} catch (error) {
  failures.push('crashed: ' + (error.stack || error.message || error));
} finally {
  browser.close();
  server.close();
}

if (failures.length) {
  console.error(failures.map(f => '  FAIL ' + f).join('\n'));
  console.error(`check-panel-one-pane: ${failures.length} of ${checks} failed`);
  exitCode = 1;
} else {
  console.log(`check-panel-one-pane: ${checks} checks passed (${SIZES.length} sizes x ${WORKSPACES.length} workspaces x light/dark)`);
}
process.exit(exitCode);
