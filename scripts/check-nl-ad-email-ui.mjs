// NL Ad Mockups step 4 (the mockup inside a beehiiv issue) in headless Chrome.
// /api/nl-ad-newsletter is mocked with a small beehiiv-like email (no beehiiv
// calls), unless NLAD_LIVE=1: then the real function runs with the key in
// .env.local (read only, never printed) and the sign-in check skipped.
//   - the step loads when it comes into view; Lite picks the newest Lite issue
//   - the ad section (a "Pairings" header) is replaced by the mockup; the rest stays
//   - "In partnership with" logo -> the uploaded partner logo
//   - Destination picks the Destination issue; Ad goes -> another place
//   - Ad area (PNG, PDF) and full email (JPG, PDF), 2x, tracked
//   - photos the CDN serves without a CORS header to the preview still export;
//     one that can't be read is reported
//   - UI scan at 1440/1024/768/375, light and dark
// Run: node scripts/check-nl-ad-email-ui.mjs   (NLAD_SHOTS=<dir> saves screenshots;
//   NLAD_PUB=<newsletter id> with NLAD_LIVE=1 picks the newsletter,
//   NLAD_ISSUE=<edition number> the issue)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, findChrome, startServer, startChrome, sleep, FAKE_SESSION } from './_qa-chrome.mjs';

const CHROME = findChrome() || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => fs.existsSync(p)) || '';
if (!CHROME) { console.log('nl ad email ui: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('nl ad email ui: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.NLAD_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const LIVE = process.env.NLAD_LIVE === '1';
const PUB = process.env.NLAD_PUB || 'essentially-golf';

// ── A small beehiiv-like email: banner section headers (wide SVGs), a card
// for the ad section, "In partnership with" + logo at the top.
const svg = (w, h, fill, text) => 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${fill}"/><text x="12" y="${Math.round(h * 0.7)}" font-family="Arial" font-weight="700" font-size="${Math.round(h * 0.6)}" fill="#fff">${text}</text></svg>`).toString('base64');
const header = (file, text) => `<tr><td style="padding:12px 10px 4px"><img src="/__hdr/${encodeURIComponent(text)}/${file}?t=1" alt="" width="300" style="display:block;width:300px"/></td></tr>`;
const para = text => `<tr><td style="padding:6px 10px;font:16px/1.5 Arial;color:#2D2D2D">${text}</td></tr>`;
const photo = (fill = '#9AA') => `<tr><td style="padding:6px 10px"><img src="${svg(1200, 630, fill, '')}" alt="" width="620" style="display:block;width:100%"/></td></tr>`;
const CDN_PHOTO = 'https://media.beehiiv.com/cdn-cgi/image/fit=scale-down,format=auto,width=1280/uploads/asset/file/story.jpg?t=1';
function email(kind) {
  const masthead = kind === 'destination' ? 'THE MONDAY BRIEF' : 'ESSENTIALLY GOLF';
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{background:#FBF4EA}</style></head><body>
<table role="none" width="100%" style="background:#FBF4EA"><tr><td align="center">
<table role="none" width="640" style="background:#fff;width:640px">
<tr><td align="center" style="padding:10px;font:14px Arial">In partnership with</td></tr>
<tr><td align="center"><img src="${svg(800, 160, '#222', 'OLD LOGO')}" alt="" width="200" style="width:200px"/></td></tr>
<tr><td><img src="${svg(1280, 400, '#0B7A0B', masthead)}" alt="" width="640" style="display:block;width:100%"/></td></tr>
${para('Edition #' + (kind === 'destination' ? '367' : '599') + ' · Hey golf fans, here is today.')}
${header('Highlight_of_the_Day.png', 'HIGHLIGHT')}<tr><td style="padding:6px 10px"><img src="${CDN_PHOTO}" alt="" width="620" style="display:block;width:100%"/></td></tr>${para('A story about golf.')}
${header('Your_Voice.png', 'YOUR VOICE')}${para('Do you want more events? Yes / No')}
<tr><td style="padding:10px"><table role="none" width="100%" style="border:1px solid #ccc;border-radius:8px"><tbody>
${header('Pairings.png', 'PAIRINGS')}<tr><td style="padding:6px 10px"><h3 style="font:700 20px Arial">OLD PARTNER AD TITLE</h3></td></tr>${photo('#C33')}${para('Old partner copy that should be gone.')}
</tbody></table></td></tr>
${header('PLAYZONE.png', 'PLAYZONE')}${photo('#77A')}${para('Who is the only golfer?')}
${header('Quote_of_the_Day.png', 'QUOTE')}${para('“Play one round.”')}
${para('Thank you for reading.')}
</table></td></tr></table></body></html>`;
}
const ISSUES = [
  { id: 'post_lite-0001', title: 'Justin Thomas WDs From His Favorite Event', date: '2026-12-11T12:00:00.000Z', number: 599, edition: 'lite', url: '' },
  { id: 'post_lite-0002', title: 'Nelly’s Big Feat - LITE', date: '2026-12-10T12:00:00.000Z', number: 598, edition: 'lite', url: '' },
  { id: 'post_dest-0003', title: 'Tiger’s Return Was Bigger Than the Result', date: '2026-12-07T12:00:00.000Z', number: 367, edition: 'destination', url: '' },
];

let liveFn = null;
if (LIVE) {
  const env = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
  const key = (env.match(/^BEEHIIV_API_KEY=(.*)$/m) || [])[1]?.trim().replace(/^["']|["']$/g, '');
  if (!key) { console.log('nl ad email ui: NLAD_LIVE needs BEEHIIV_API_KEY in .env.local'); process.exit(1); }
  process.env.BEEHIIV_API_KEY = key;
  liveFn = createRequire(import.meta.url)('../netlify/functions/nl-ad-newsletter.js');
}
const calls = [];
async function api(req, url) {
  if (LIVE && url.pathname === '/api/es-image-search') {
    const r = await createRequire(import.meta.url)('../netlify/functions/es-image-search.js').handler({ httpMethod: 'GET', headers: {}, queryStringParameters: { image: url.searchParams.get('image') } });
    return { status: r.statusCode, type: r.headers['Content-Type'], body: r.isBase64Encoded ? Buffer.from(r.body, 'base64') : r.body };
  }
  if (url.pathname !== '/api/nl-ad-newsletter') return null;
  const publication = url.searchParams.get('publication');
  const issue = url.searchParams.get('issue');
  calls.push(issue ? `issue:${issue}` : `list:${publication}`);
  if (LIVE) {
    const list = await liveFn.listIssues(publication);
    if (!list) return { status: 404, body: { ok: false, error: "This newsletter isn't on beehiiv." } };
    if (!issue) return { body: { ok: true, newsletter: list.newsletter, issues: list.issues } };
    return { body: { ok: true, issue: list.issues.find(i => i.id === issue), html: await liveFn.issueHtml(list.publicationId, issue) } };
  }
  if (!req.headers.authorization) return { status: 401, body: { ok: false, error: 'Authentication required.' } };
  if (!issue) return { body: { ok: true, newsletter: 'Essentially Golf', issues: ISSUES } };
  const found = ISSUES.find(i => i.id === issue);
  return { body: { ok: true, issue: found, html: email(found.edition) } };
}
const LOGO = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="120"><rect width="600" height="120" fill="#fff"/><text x="10" y="90" font-family="Arial" font-weight="700" font-size="90" fill="#E4002B">PARTNER</text></svg>`);
const extra = url => {
  if (url.pathname === '/__logo.svg') return { type: 'image/svg+xml', body: LOGO };
  const m = url.pathname.match(/^\/__hdr\/([^/]+)\//);
  if (m) return { type: 'image/svg+xml', body: Buffer.from(svg(1200, 160, '#0B7A0B', decodeURIComponent(m[1])).split(',')[1], 'base64') };
  return null;
};

const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').split('\n')[0].slice(0, 200));
});
const BLOCKED = ['*://*.supabase.co/*', '*://www.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*'];
// Mocked beehiiv CDN: like the real one, the URL the preview used has no CORS
// header afterwards; the export's own URL does. cdnDown: no readable copy at all.
let cdnDown = false;
const cdnAsked = [];
const MAGENTA = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#FF00FF"/></svg>').toString('base64');
if (!LIVE) browser.on(m => {
  if (m.method !== 'Fetch.requestPaused') return;
  const { url } = m.params.request;
  cdnAsked.push(url);
  const readable = /[?&]fu=/.test(url) && !cdnDown;
  send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, body: MAGENTA, responseHeaders: [{ name: 'Content-Type', value: 'image/svg+xml' }, ...(readable ? [{ name: 'Access-Control-Allow-Origin', value: '*' }] : [])] });
});
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); };
const waitFor = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(150); } return false; };

const fiCheck = fs.readFileSync(path.join(ROOT, 'scripts/check-fi-ui.mjs'), 'utf8');
const SCAN = fiCheck.match(/const SCAN = (`[\s\S]*?\}\)\(\)`);/)[1]
  .replace("getElementById('fi-view')", "getElementById('na-view')")
  .replace("'no fi view'", "'no na view'")
  .replace("'.fi-step, .fi-person, .fi-downloads, .fi-row'", "'.na-step, .na-downloads, .na-email__controls'");
const scanExpr = eval(SCAN);
const WIDTHS = [1440, 1024, 768, 375];
const uiIssues = [];
async function setSize(w) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 500 ? 812 : 900, deviceScaleFactor: 1, mobile: w < 500 }); }
const setTheme = theme => evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply(${JSON.stringify(theme)}) : (document.documentElement.dataset.theme = ${JSON.stringify(theme)}), true)`);
async function shot(file, selector = '#na-email-section') {
  if (!SHOTS) return;
  const box = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; })()`);
  const r = await send('Page.captureScreenshot', { format: 'png', clip: { ...box, height: Math.min(box.height, 4000), scale: 1 }, captureBeyondViewport: true });
  if (r.result?.data) fs.writeFileSync(path.join(SHOTS, file), Buffer.from(r.result.data, 'base64'));
}
async function sweep(stateName) {
  for (const w of WIDTHS) {
    await setSize(w);
    await sleep(500);
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      await sleep(250);
      let r = await evaluate(scanExpr);
      if (r.issues.length) { await sleep(800); r = await evaluate(scanExpr); }
      r.issues.forEach(issue => uiIssues.push(`${stateName} ${w} ${theme}: ${issue}`));
      await shot(`email-${stateName}-${w}-${theme}.png`);
    }
  }
  await setSize(1440);
  await setTheme('light');
}
const type = (sel, text) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const inFrame = expr => evaluate(`(() => { const doc = document.getElementById('na-email').contentDocument; return (${expr}); })()`);

// The picture inside a downloaded file (a PDF holds one JPEG).
const PDF_IMAGE = `const picture = async blob => { if (blob.type !== 'application/pdf') return blob; const b = new Uint8Array(await blob.arrayBuffer()); let i = 0; while (!(b[i] === 0xFF && b[i + 1] === 0xD8 && b[i + 2] === 0xFF)) i++; return new Blob([b.slice(i)], { type: 'image/jpeg' }); };`;
let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  if (!LIVE) await send('Fetch.enable', { patterns: [{ urlPattern: 'https://media.beehiiv.com/*' }] });
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); localStorage.setItem('frameup.nlAd.publication', ${JSON.stringify(PUB)}); return true; })()`);
  await send('Page.navigate', { url: `${base}/nl-ad.html` });
  const ok = await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpNLAdEmail) && document.getElementById('na-view').dataset.state !== 'loading'`, 30000);
  if (!ok) throw new Error('nl-ad did not load: ' + await evaluate('location.href'));
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove();
    window.__downloads = []; window.__tracked = []; const blobs = new Map(); const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = b => { const u = make(b); blobs.set(u, b); return u; };
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__downloads.push({ name: this.download, blob: blobs.get(this.href) }); };
    Object.defineProperty(window, 'FrameUpTrack', { configurable: true, writable: true, value: { track: () => null, exported: info => { window.__tracked.push(info); return null; } } });
    return true; })()`);

  // ── Lazy: nothing asked of beehiiv until the step is on screen.
  await sleep(500);
  if (!LIVE) expect(!calls.length, `lazy: no beehiiv call before the step is in view (${calls.join(', ')})`);
  await evaluate(`document.getElementById('na-email-section').scrollIntoView(); true`);
  expect(await waitFor(`Boolean(FrameUpNLAdEmail.view.ready)`, LIVE ? 90000 : 20000), 'lite: the newest Lite issue loads with the ad in place: ' + await evaluate(`document.getElementById('na-email-status').textContent`));
  const lite = await evaluate(`(() => { const v = FrameUpNLAdEmail.view; const i = v.issues.find(x => x.id === v.issueId); return { edition: i.edition, first: v.issues.find(x => x.edition === 'lite').id === v.issueId, slot: document.getElementById('na-slot').selectedOptions[0]?.textContent, sections: v.sections.length }; })()`);
  expect(lite.edition === 'lite' && lite.first, `lite: picks the newest Lite issue (${JSON.stringify(lite)})`);
  if (!LIVE) {
    expect(/Pairings/i.test(lite.slot || ''), `slot: the Pairings section is picked (${lite.slot})`);
    expect(await inFrame(`doc.querySelectorAll('[data-na-ad]').length === 1 && !doc.body.innerText.includes('OLD PARTNER AD TITLE') && doc.body.innerText.includes('Who is the only golfer') && doc.body.innerText.includes('Do you want more events')`), 'slot: the old ad is gone, the mockup is in, the sections around it stay');
  } else {
    expect(await inFrame(`doc.querySelectorAll('[data-na-ad]').length === 1`), `live: the mockup is in the issue (${lite.slot})`);
  }

  if (LIVE && process.env.NLAD_ISSUE) {
    const id = await evaluate(`FrameUpNLAdEmail.view.issues.find(i => i.number === ${Number(process.env.NLAD_ISSUE)})?.id || ''`);
    await evaluate(`FrameUpNLAdEmail.loadIssue(${JSON.stringify(id)}).then(() => true)`);
    expect(id && await evaluate(`FrameUpNLAdEmail.view.ready && FrameUpNLAdEmail.view.issueId === ${JSON.stringify(id)}`), `live: issue ${process.env.NLAD_ISSUE} opens`);
  }

  // Fill the ad: the mockup in the email follows the editor.
  await type('#na-ad-title', 'Most Powerful Crypto Miners Just Released!');
  await type('#na-copy', 'A new generation of **mining hardware** has entered the market.\nDiscover the new machines today.');
  await type('#na-cta', 'Check Out The New Way To Mine');
  await evaluate(`(async () => { const c = document.createElement('canvas'); c.width = 1200; c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#2C5F8A'; x.fillRect(0, 0, 1200, 600); x.fillStyle = '#F2B134'; x.fillRect(200, 150, 800, 300); const b = await new Promise(r => c.toBlob(r, 'image/png')); const dt = new DataTransfer(); dt.items.add(new File([b], 'partner.png', { type: 'image/png' })); document.getElementById('na-drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
  expect(await waitFor(`!document.getElementById('na-email-dl-ad').disabled`, 8000), 'downloads: on once the ad is filled in');
  await sleep(600);
  expect(await inFrame(`(() => { const img = doc.querySelector('.na-email-ad'); return img && img.src === document.getElementById('na-canvas').toDataURL('image/png'); })()`), 'mockup: the email shows the current mockup');

  // Partner logo.
  await evaluate(`(async () => { const b = await (await fetch('/__logo.svg')).blob(); const dt = new DataTransfer(); dt.items.add(new File([b], 'partner-logo.svg', { type: 'image/svg+xml' })); document.getElementById('na-logo-drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true; })()`);
  expect(await waitFor(`(() => { const img = FrameUpNLAdEmail.view.logoImg; return Boolean(img && img.src.startsWith('data:image/svg+xml')); })()`, 5000), 'logo: the "In partnership with" logo is the uploaded one');
  if (SHOTS) await shot('email-frame-lite.png', '#na-email-stage');
  await sweep('lite');

  // A photo that can't be read: saved, said, and tried again next time.
  if (!LIVE) {
    cdnDown = true;
    await evaluate(`document.getElementById('na-email-dl-full').click(); true`);
    expect(await waitFor(`/one image in the newsletter didn't load/.test(document.getElementById('na-email-status').textContent)`), 'photo not readable: the page says so');
    cdnDown = false;
    errors.splice(0, errors.length, ...errors.filter(e => !/CORS/.test(e)));
    await waitFor(`!document.getElementById('na-email-dl-full').disabled`);
    await evaluate(`window.__downloads.length = 0; window.__tracked.length = 0; true`);
  }

  // Downloads.
  for (const [btn, fmt, mime, kind] of [['#na-email-dl-ad', 'png', 'image/png', 'ad-area'], ['#na-email-dl-ad-pdf', 'pdf', 'application/pdf', 'ad-area'], ['#na-email-dl-full', 'jpg', 'image/jpeg', 'email'], ['#na-email-dl-full-pdf', 'pdf', 'application/pdf', 'email']]) {
    await waitFor(`!document.querySelector(${JSON.stringify(btn)}).disabled`);
    await evaluate(`document.querySelector(${JSON.stringify(btn)}).click(); true`);
    expect(await waitFor(`window.__downloads.some(d => d.name.endsWith('-${kind}.${fmt}'))`, 30000), `download: ${kind} ${fmt} saved`);
    const info = await evaluate(`(async () => { const d = window.__downloads.find(d => d.name.endsWith('-${kind}.${fmt}')); ${PDF_IMAGE} const bmp = await createImageBitmap(await picture(d.blob)); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const x = c.getContext('2d'); x.drawImage(bmp, 0, 0); let ink = 0, photo = 0; const data = x.getImageData(0, 0, c.width, Math.min(c.height, 3000)).data; for (let i = 0; i < data.length; i += 4 * 97) { if (data[i] < 200) ink++; if (data[i] > 230 && data[i + 1] < 40 && data[i + 2] > 230) photo++; } return { name: d.name, type: d.blob.type, w: bmp.width, h: bmp.height, ink, photo }; })()`);
    expect(info && info.w === 1360 && info.type === mime && info.ink > 50, `download: ${kind} is 1360 px wide ${mime} with content (${JSON.stringify(info)})`);
    if (!LIVE && kind === 'email') expect(info?.photo > 500, `download: the story photo is in the full email ${fmt} (${JSON.stringify(info)})`);
    if (SHOTS && info) {
      const b64 = await evaluate(`(async () => { const d = window.__downloads.find(d => d.name.endsWith('-${kind}.${fmt}')); return await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(d.blob); }); })()`);
      fs.writeFileSync(path.join(SHOTS, `download-${kind}.${fmt}`), Buffer.from(b64, 'base64'));
    }
  }
  const snap = await evaluate('FrameUpNLAdEmail.view.lastSnapshot');
  if (LIVE) console.log('  export assets:', JSON.stringify(snap));
  else expect(snap.blank.length === 0, `download: no blank images (${JSON.stringify(snap.blank)})`);
  if (!LIVE) expect(cdnAsked.some(u => /anim=false/.test(u) && /fu=export/.test(u)), 'download: asks the CDN for its own still copy');
  expect(await evaluate(`window.__tracked.length === 4 && window.__tracked.every(t => t.tool === 'nl-ad' && t.meta.partnerLogo === true && /newsletter-/.test(t.meta.view))`), 'download: all tracked as exported nl-ad');

  // Destination.
  const hasDest = await evaluate(`FrameUpNLAdEmail.view.issues.some(i => i.edition === 'destination')`);
  if (hasDest) {
    await evaluate(`document.querySelector('[data-edition="destination"]').click(); true`);
    expect(await waitFor(`(() => { const v = FrameUpNLAdEmail.view; const i = v.issues.find(x => x.id === v.issueId); return v.ready && i.edition === 'destination'; })()`, LIVE ? 60000 : 15000), 'destination: picks the Destination issue');
    expect(await evaluate(`document.querySelector('[data-edition="destination"]').getAttribute('aria-checked') === 'true'`), 'destination: the toggle shows it');
    expect(await inFrame(`doc.querySelectorAll('[data-na-ad]').length === 1 && (!FrameUpNLAdEmail.view.logoImg || FrameUpNLAdEmail.view.logoImg.src.startsWith('data:image/svg'))`), 'destination: mockup in, logo kept across issues');
    if (SHOTS) await shot('email-frame-destination.png', '#na-email-stage');
  } else if (!LIVE) failures.push('destination: the mocked list has one');

  // Ad goes -> add between sections.
  if (!LIVE) {
    await evaluate(`(() => { const s = document.getElementById('na-slot'); s.value = 'b:1'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    expect(await waitFor(`FrameUpNLAdEmail.view.ready && FrameUpNLAdEmail.view.slot === 'b:1'`, 10000), 'slot: can be moved');
    expect(await inFrame(`doc.querySelectorAll('[data-na-ad]').length === 1 && doc.body.innerText.includes('OLD PARTNER AD TITLE')`), 'slot: between sections keeps the issue own ad');
  }

  expect(!errors.length, 'no page errors: ' + errors.join(' | '));
} catch (error) {
  failures.push('crashed: ' + (error.stack || error.message));
} finally {
  browser.close();
  server.close();
}

if (failures.length || uiIssues.length) {
  failures.forEach(f => console.log('  FAIL ' + f));
  uiIssues.forEach(i => console.log('  UI   ' + i));
  exitCode = 1;
}
console.log(`nl ad email ui${LIVE ? ' (live beehiiv)' : ''}: ${failures.length} failures, ${uiIssues.length} UI issues`);
process.exit(exitCode);
