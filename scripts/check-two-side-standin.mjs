// Two-Person Quote / Head-to-Head: the stand-in for a side with no photo, in
// the real editor (index.html), headless Chrome over CDP. Nothing real is
// called: Supabase and https are answered locally, photos are SVG figures.
//   - both photos: the export is byte-identical to the old drawing (every side
//     through drawImageCoverRect), swipe off and on, teams picked or not, and
//     the stand-in is never drawn;
//   - one photo: the side with a photo is pixel-identical to the both-photo
//     export; the empty side is no longer the flat #777777 block but the ES
//     card (charcoal field, the person's initials in ES blue);
//   - Head-to-Head with a team picked in the side's Team select: the empty
//     side is that team's colour with its library logo; export waits for the
//     logo and stays exportable (no tainted canvas); a sport change forgets it;
//   - the pick belongs to its player: other names on the side (as a brief,
//     Generate or Edit with AI sets them) give the initials card, the same
//     names give the team back, retyping the name keeps it; the default team
//     can be picked from the dropdown;
//   - main: every both-photo export is byte-identical to the same export from
//     the merge-base's index.html (git show), not only to the patched old
//     drawing in this build.
// Run: node scripts/check-two-side-standin.mjs    (skips without Chrome)
//      STANDIN_SHOTS=<dir> saves each export as PNG.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, figureSvg, ROOT } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('two side stand-in: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('two side stand-in: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.STANDIN_SHOTS ? path.resolve(process.env.STANDIN_SHOTS) : '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// main's index.html (the merge-base with origin/main, else main) at /index.html?main=1.
let mainHtml = '';
let mainRef = '';
for (const ref of ['origin/main', 'main']) {
  try {
    mainRef = execFileSync('git', ['merge-base', 'HEAD', ref], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    mainHtml = execFileSync('git', ['show', `${mainRef}:index.html`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
    break;
  } catch (error) { mainHtml = ''; }
}
const { server, base } = await startServer({ extra: url => (url.pathname === '/index.html' && url.searchParams.has('main') && mainHtml ? { type: 'text/html; charset=utf-8', body: mainHtml } : null) });
// Software canvas: GPU canvas readback can differ by a few anti-aliased pixels run to run.
const chrome = await startChrome(CHROME, { args: ['--disable-gpu', '--disable-accelerated-2d-canvas'] });
const { send, evaluate: ev } = chrome;
const errors = [];
chrome.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]);
  if (m.method !== 'Fetch.requestPaused') return;
  const { requestId, request } = m.params;
  const u = new URL(request.url);
  if (/fonts\.(googleapis|gstatic)\.com/.test(u.host)) { send('Fetch.continueRequest', { requestId }); return; }
  send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: Buffer.from(u.pathname.startsWith('/rest/') ? '[]' : 'null').toString('base64') });
});
await send('Page.enable');
await send('Runtime.enable');
await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${base}/__blank` });
await sleep(200);
await ev(FAKE_SESSION);
await ev(`(() => { const email='qa@essentiallysports.com'; let h=0x811c9dc5; for (const ch of email) { h^=ch.codePointAt(0); h=Math.imul(h,0x01000193)>>>0; } const never=JSON.stringify({welcome:'never'}); localStorage.setItem('frameup.tours.v1:u'+h.toString(36), never); localStorage.setItem('frameup.tours.v1:device', never); sessionStorage.setItem('frameup.tours.offered','1'); sessionStorage.setItem('frameup.tours.versionChecked','1'); return true; })()`);
await send('Page.navigate', { url: `${base}/index.html#instagram` });

const fails = [];
let checks = 0;
const ok = (cond, what) => { checks += 1; if (!cond) fails.push(what); else console.log('ok  ', what); };
let ready = false;
for (let t = 0; t < 40000 && !ready; t += 200) { ready = await ev('Boolean(window.FrameUpEditorUI?.ready && typeof renderExportImage === "function" && postFontLoaded && window.FrameUpLogos)').catch(() => false); if (!ready) await sleep(200); }
if (!ready) { console.log('two side stand-in: editor did not load'); chrome.close(); server.close(); process.exit(1); }
await sleep(800);

const svg = colour => 'data:image/svg+xml;base64,' + Buffer.from(figureSvg({ pose: 'bust', cutout: false, colour })).toString('base64');
await ev(`(() => {
  const load = src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = src; });
  window.__A = load(${JSON.stringify(svg('#1D428A'))});
  window.__B = load(${JSON.stringify(svg('#CE1141'))});
  window.__setType = async type => { const s = document.getElementById('instagram-post-type-select'); s.value = type; s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 150)); return state.postType; };
  const real = window.drawDoubleEntityStandIn;
  window.__standIns = 0;
  window.drawDoubleEntityStandIn = function (...a) { window.__standIns += 1; return real.apply(this, a); };
  // The drawing before the stand-in: every side through drawImageCoverRect.
  window.__newSide = window.drawDoubleEntitySide;
  window.__oldSide = (ctx, img, rect, scale, ox, oy, zoom) => drawImageCoverRect(ctx, img, rect, scale, ox, oy, zoom);
  // setup(photoA, photoB, swipe): photos 'A' / 'B' / null.
  window.__setup = async (a, b, swipe) => {
    const A = await __A, B = await __B;
    Object.assign(state, { photo: a ? A : null, photoName: a ? 'a' : '', photoOffsetX: 0, photoOffsetY: 0, photoScale: 1, entityPhoto2: b ? B : null, entityOffsetX2: 0, entityOffsetY2: 0, entityScale2: 1 });
    state.swipeMode = 'manual';
    state.swipeButton = swipe ? 'dark' : 'none';
    if (typeof syncSwipeButtonControls === 'function') syncSwipeButtonControls();
  };
  // export(old): the full-size export canvas, drawn with the new or the old side drawing.
  window.__export = async old => {
    await document.fonts.ready;
    for (let i = 0; i < 60 && isBrandLogoLoading(); i += 1) { render(); await new Promise(r => setTimeout(r, 80)); }
    window.drawDoubleEntitySide = old ? __oldSide : __newSide;
    window.__standIns = 0;
    try {
      const { offscreen } = renderExportImage();
      return { canvas: offscreen, standIns: window.__standIns, loading: isBrandLogoLoading() };
    } finally { window.drawDoubleEntitySide = __newSide; }
  };
  // The same export until two in a row match (a font or the ES mark can land
  // between the first renders after a template switch); url = its PNG.
  window.__stable = async old => {
    let prev = '';
    let out = null;
    for (let i = 0; i < 8; i += 1) {
      out = await __export(old);
      const url = out.canvas.toDataURL('image/png');
      if (url === prev) return { ...out, url };
      prev = url;
      await new Promise(r => setTimeout(r, 150));
    }
    return { ...out, url: prev };
  };
  const near = (d, i, rgb, tol) => Math.abs(d[i] - rgb[0]) <= tol && Math.abs(d[i + 1] - rgb[1]) <= tol && Math.abs(d[i + 2] - rgb[2]) <= tol;
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  // Counts in a template-px rect (export scale applied).
  window.__count = (canvas, rect, colour, tol = 18) => {
    const s = canvas.width / 1080;
    const d = canvas.getContext('2d').getImageData(Math.round(rect.x * s), Math.round(rect.y * s), Math.round(rect.width * s), Math.round(rect.height * s)).data;
    let n = 0; const rgb = hex(colour);
    for (let i = 0; i < d.length; i += 4) if (near(d, i, rgb, tol)) n += 1;
    return { n, total: d.length / 4 };
  };
  // Where two canvases differ: { n, box } (for failure messages).
  window.__diff = (a, b) => {
    const da = a.getContext('2d').getImageData(0, 0, a.width, a.height).data, db = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
    let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let i = 0; i < da.length; i += 4) if (da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2] || da[i + 3] !== db[i + 3]) { n += 1; const p = i / 4, x = p % a.width, y = (p / a.width) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return n ? \`\${n} px in \${x0},\${y0}-\${x1},\${y1}\` : 'none';
  };
  window.__region = (canvas, rect) => { const s = canvas.width / 1080; return Array.from(canvas.getContext('2d').getImageData(Math.round(rect.x * s), Math.round(rect.y * s), Math.round(rect.width * s), Math.round(rect.height * s)).data).join(','); };
  return true;
})()`);

const save = async (name, expr) => {
  if (!SHOTS) return;
  const png = await ev(`(${expr}).toDataURL('image/png')`);
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
};
const run = async (body) => ev(`(async () => { ${body} })()`);

// ─── Two-Person Quote ──────────────────────────────────────────────────────
ok(await ev(`__setType('double-entity-quote')`) === 'double-entity-quote', 'Two-Person Quote on the canvas');
for (const swipe of [false, true]) {
  const r = await run(`await __setup('A', 'B', ${swipe}); const n = await __stable(false); const o = await __stable(true); window.__tpqBoth = n.canvas; return { same: n.url === o.url, standIns: n.standIns, diff: n.url === o.url ? '' : __diff(n.canvas, o.canvas) };`);
  ok(r.same, `Two-Person Quote, both photos, swipe ${swipe ? 'on' : 'off'}: export byte-identical to the old drawing${r.diff ? ` (differs: ${r.diff})` : ""}`);
  ok(r.standIns === 0, `Two-Person Quote, both photos, swipe ${swipe ? 'on' : 'off'}: no stand-in drawn`);
}
await run(`await __setup('A', 'B', false); window.__tpqBoth = (await __stable(false)).canvas; return true;`);
await save('tpq-both', 'window.__tpqBoth');
{
  const r = await run(`await __setup('A', null, false); const n = await __stable(false); const o = await __stable(true); window.__tpqTop = n.canvas;
    const t = DOUBLE_ENTITY_QUOTE_TEMPLATE;
    return {
      topSame: __region(n.canvas, t.topImage) === __region(__tpqBoth, t.topImage),
      changed: n.url !== o.url,
      oldGrey: __count(o.canvas, t.bottomImage, '#777777', 2), newGrey: __count(n.canvas, t.bottomImage, '#777777', 2),
      blue: __count(n.canvas, t.bottomImage, '#0A7DFA', 24), field: __count(n.canvas, t.bottomImage, '#181A1D', 14), standIns: n.standIns };`);
  ok(r.topSame, 'Two-Person Quote, side B empty: side A (with its photo) is pixel-identical to the both-photo export');
  ok(r.changed, 'Two-Person Quote, side B empty: the export changed (intended)');
  ok(r.oldGrey.n > r.oldGrey.total * 0.5, `before: side B was a flat grey block (${r.oldGrey.n}/${r.oldGrey.total} px #777777)`);
  ok(r.newGrey.n === 0, `after: no #777777 left on side B (${r.newGrey.n})`);
  ok(r.blue.n > r.blue.total * 0.05, `after: the initials in ES blue (${r.blue.n} px)`);
  ok(r.field.n > r.field.total * 0.4, `after: the ES charcoal field (${r.field.n} px)`);
  ok(r.standIns === 1, 'side B empty: one stand-in drawn');
  await save('tpq-side-b-empty', 'window.__tpqTop');
}
{
  const r = await run(`await __setup(null, null, true); const n = await __stable(false); window.__tpqNone = n.canvas; const t = DOUBLE_ENTITY_QUOTE_TEMPLATE;
    return { standIns: n.standIns, top: __count(n.canvas, t.topImage, '#0A7DFA', 24), bottom: __count(n.canvas, t.bottomImage, '#0A7DFA', 24) };`);
  ok(r.standIns === 2 && r.top.n > 1000 && r.bottom.n > 1000, 'Two-Person Quote, no photos: both sides get an initials card');
  await save('tpq-no-photos-swipe', 'window.__tpqNone');
}

// ─── Head-to-Head ──────────────────────────────────────────────────────────
ok(await ev(`__setType('stats-double-ent')`) === 'stats-double-ent', 'Head-to-Head on the canvas');
const celtics = await ev(`getTeams('NBA').find(t => /Celtics/.test(t)) || ''`);
ok(Boolean(celtics), `a Celtics team in the NBA list (${celtics})`);
for (const picked of [false, true]) {
  if (picked) await ev(`onStatsDoubleTeamChange('primary', state.statsDoublePrimaryTeam), onStatsDoubleTeamChange('secondary', ${JSON.stringify(celtics)}), true`);
  for (const swipe of [false, true]) {
    const r = await run(`await __setup('A', 'B', ${swipe}); const n = await __stable(false); const o = await __stable(true); return { same: n.url === o.url, standIns: n.standIns, diff: n.url === o.url ? '' : __diff(n.canvas, o.canvas) };`);
    ok(r.same, `Head-to-Head, both photos, teams ${picked ? 'picked' : 'default'}, swipe ${swipe ? 'on' : 'off'}: export byte-identical to the old drawing${r.diff ? ` (differs: ${r.diff})` : ""}`);
    ok(r.standIns === 0, `Head-to-Head, both photos, teams ${picked ? 'picked' : 'default'}, swipe ${swipe ? 'on' : 'off'}: no stand-in drawn`);
  }
}
// Teams back to "not picked" (a sport change forgets the pick).
await ev(`onStatsDoubleSportChange('primary', state.statsDoublePrimarySport), onStatsDoubleSportChange('secondary', 'NBA'), true`);
ok(await ev(`state.statsDoublePrimaryTeamChosen === false && state.statsDoubleSecondaryTeamChosen === false`), 'a sport change forgets the picked team');
{
  const r = await run(`await __setup('A', null, false); window.__h2hBoth = (await __stable(false)).canvas; await __setup('A', 'B', false); const both = (await __stable(false)).canvas; await __setup('A', null, false);
    const n = await __stable(false); const o = await __stable(true); window.__h2hInit = n.canvas; const t = DOUBLE_ENTITY_STATS_TEMPLATE;
    const art = { x: 842 - 172, y: 1050 - 172, width: 344, height: 344 };
    return { topSame: __region(n.canvas, t.topImage) === __region(both, t.topImage), changed: n.url !== o.url, d: __diff(n.canvas, both),
      blue: __count(n.canvas, art, '#0A7DFA', 24), oldBlue: __count(o.canvas, art, '#0A7DFA', 24), standIns: n.standIns, team: getDoubleEntityStandInTeam('secondary') };`);
  ok(r.topSame, `Head-to-Head, bottom side empty: the top side (with its photo) is pixel-identical to the both-photo export (whole-canvas diff: ${r.d})`);
  ok(r.changed && r.standIns === 1, 'Head-to-Head, bottom side empty: one stand-in, the export changed (intended)');
  ok(r.team === null, 'no team picked: no team stand-in (the select\'s default team is not the person\'s)');
  ok(r.blue.n > 2000 && r.oldBlue.n === 0, `no team picked: the initials card, right of the name and stats (${r.blue.n} ES-blue px)`);
  await save('h2h-bottom-empty-initials', 'window.__h2hInit');
}
{
  await ev(`onStatsDoubleTeamChange('secondary', ${JSON.stringify(celtics)}), true`);
  const r = await run(`await __setup('A', null, false); render(); const team = getDoubleEntityStandInTeam('secondary');
    const n = await __stable(false); window.__h2hTeam = n.canvas; const t = DOUBLE_ENTITY_STATS_TEMPLATE;
    const art = { x: 842 - 172, y: 1050 - 172, width: 344, height: 344 };
    let exportable = true; try { n.canvas.toDataURL('image/png'); } catch (e) { exportable = false; }
    return { id: team?.id || '', primary: team?.colors?.[0] || '', loading: n.loading, cached: listicleLogoCache.get(getDoubleEntityStandInLogoSrc(team))?.ready === true,
      teamPx: __count(n.canvas, t.bottomImage, team.colors[0], 20), logoPx: __count(n.canvas, art, team.colors[1] || '#FFFFFF', 20), blue: __count(n.canvas, art, '#0A7DFA', 24), exportable };`);
  ok(Boolean(r.id), `Celtics picked: the side's team is known (${r.id}, ${r.primary})`);
  ok(r.cached && !r.loading, 'Celtics picked: the logo loaded before export (export waits for it)');
  ok(r.teamPx.n > r.teamPx.total * 0.15, `Celtics picked: the side is the team colour (${r.teamPx.n}/${r.teamPx.total} px)`);
  ok(r.blue.n === 0, 'Celtics picked: no initials card');
  ok(r.exportable, 'Celtics picked: the export canvas is not tainted');
  await save('h2h-bottom-empty-team', 'window.__h2hTeam');
  const none = await run(`await __setup(null, null, true); onStatsDoubleTeamChange('primary', state.statsDoublePrimaryTeam); const n = await __stable(false); window.__h2hNone = n.canvas; return n.standIns;`);
  ok(none === 2, 'Head-to-Head, no photos, both teams picked: two team stand-ins');
  await save('h2h-no-photos-teams-swipe', 'window.__h2hNone');
}

// A black team accent (the Nets) on the near-black stand-in: the stat labels draw white.
{
  const nets = await ev(`getTeams('NBA').find(t => /Nets/.test(t)) || ''`);
  const r = await run(`await __setup('A', null, false); onStatsDoubleSportChange('secondary', 'NBA'); onStatsDoubleTeamChange('secondary', ${JSON.stringify(nets)});
    const accent = getStatsDoubleAccent('secondary'); const n = await __stable(false); window.__h2hNets = n.canvas;
    const label = { x: 96, y: 950, width: 160, height: 40 };
    await __setup('A', 'B', false); const withPhoto = await __stable(false);
    return { accent, white: __count(n.canvas, label, '#FFFFFF', 30).n, photoWhite: __count(withPhoto.canvas, label, '#FFFFFF', 30).n };`);
  ok(r.white > 150, `Nets picked (accent ${r.accent}), bottom side empty: the stat labels are readable (white, ${r.white} px)`);
  ok(r.photoWhite === 0, 'with a photo the Nets labels keep the team accent (unchanged)');
  await save('h2h-bottom-empty-nets', 'window.__h2hNets');
  await ev(`onStatsDoubleSportChange('secondary', 'NBA'), true`);
}

// ─── The pick belongs to its player; the default team can be picked ────────
{
  await ev(`onStatsDoubleSportChange('primary', 'NBA'), onStatsDoubleSportChange('secondary', 'NBA'), true`);
  // The custom dropdown: click the option that is already selected.
  const r = await run(`const select = document.getElementById('stats-double-team-primary'); const dropdown = select._customDropdown;
    dropdown.querySelector('.select-dropdown-trigger').click();
    const value = select.value; const button = [...dropdown.querySelectorAll('.select-dropdown-option')].find(b => b.dataset.value === value);
    button.click();
    return { value, team: state.statsDoublePrimaryTeam, chosen: state.statsDoublePrimaryTeamChosen, teamFor: state.statsDoublePrimaryTeamFor, name: getStatsDoubleNameKey(getStatsDoubleSideName('primary')) };`);
  ok(r.chosen && r.team === r.value && r.teamFor === r.name && Boolean(r.name), `the default team (${r.value}) picked again from the dropdown counts as a pick, for ${r.name}`);
  const art = '{ x: 842 - 172, y: 340 - 172, width: 344, height: 344 }';
  const look = `const n = await __stable(false); const team = getDoubleEntityStandInTeam('primary'); return { team: team?.id || null, standIns: n.standIns, blue: __count(n.canvas, ${art}, '#0A7DFA', 24).n, url: n.url };`;
  const picked = await run(`await __setup(null, 'B', false); ${look}`);
  ok(Boolean(picked.team) && picked.blue === 0, `top side empty, team picked for its player: the team stand-in (${picked.team})`);
  // Other players, as a brief / Generate / Edit with AI sets them (FrameUpSpec applyLines).
  const lines = names => JSON.stringify(['Who won?', names[0], '30 PTS', '8 AST', '7 REB', '1 MVP', names[1], '28 PTS', '9 AST', '6 REB', '0 MVP']);
  const saved = await ev(`JSON.stringify([...state.lines])`);
  const other = await run(`state.lines = ${lines(['Joe Burrow', 'Josh Allen'])}; syncStatsDoubleEntFieldsFromLines(); syncStatsDoubleEntLinesFromFields(false); ${look}`);
  ok(other.team === null && other.blue > 2000, `other players on the side: no team stand-in, the initials card (${other.blue} ES-blue px)`);
  ok(await ev(`state.statsDoublePrimaryTeamChosen === true`), 'the pick itself is kept (it comes back with its player)');
  const back = await run(`state.lines = ${saved}; syncStatsDoubleEntFieldsFromLines(); syncStatsDoubleEntLinesFromFields(false); ${look}`);
  ok(back.team === picked.team && back.url === picked.url, 'the same players again (Edit with AI that keeps them): the team stand-in, byte-identical');
  // Typing in the side's name keeps the pick.
  const typed = await run(`const input = document.getElementById('stats-double-first-name-primary'); input.value = 'Anthony'; input.dispatchEvent(new Event('input', { bubbles: true }));
    const last = document.getElementById('stats-double-last-name-primary'); last.value = 'Edwards'; last.dispatchEvent(new Event('input', { bubbles: true }));
    const out = await (async () => { ${look} })(); out.teamFor = state.statsDoublePrimaryTeamFor; return out;`);
  ok(typed.team === picked.team && typed.teamFor === 'anthony edwards', `retyping the side's name by hand keeps its team (${typed.teamFor})`);
  // Another player set by Edit with AI, then typing: the old pick does not come back.
  const retyped = await run(`state.lines = ${lines(['Joe Burrow', 'Josh Allen'])}; syncStatsDoubleEntFieldsFromLines(); syncStatsDoubleEntLinesFromFields(false);
    const input = document.getElementById('stats-double-first-name-primary'); input.value = 'Joey'; input.dispatchEvent(new Event('input', { bubbles: true })); ${look}`);
  ok(retyped.team === null, 'a side whose player changed, then retyped: the earlier pick stays off');
  await run(`state.lines = ${saved}; syncStatsDoubleEntFieldsFromLines(); syncStatsDoubleEntLinesFromFields(false); return true;`);
}

// ─── Both photos: byte-identical to main's index.html ─────────────────────
const SAMPLES = [
  ['double-entity-quote', false, false], ['double-entity-quote', true, false],
  ['stats-double-ent', false, false], ['stats-double-ent', true, false],
  ['stats-double-ent', false, true], ['stats-double-ent', true, true],
];
const sampleAll = async () => {
  const out = [];
  for (const [type, swipe, picked] of SAMPLES) {
    out.push(await run(`await __setType(${JSON.stringify(type)});
      if (${picked}) { onStatsDoubleTeamChange('primary', state.statsDoublePrimaryTeam); onStatsDoubleTeamChange('secondary', ${JSON.stringify(celtics)}); }
      else if (${JSON.stringify(type)} === 'stats-double-ent') { onStatsDoubleSportChange('primary', 'NBA'); onStatsDoubleSportChange('secondary', 'NBA'); }
      await __setup('A', 'B', ${swipe}); const n = await __plain();
      const bytes = new TextEncoder().encode(n); const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(b => b.toString(16).padStart(2, '0')).join('');
      return hash;`));
  }
  return out;
};
const PLAIN = `window.__plain = async () => { let prev = ''; for (let i = 0; i < 8; i += 1) { await document.fonts.ready; for (let j = 0; j < 60 && isBrandLogoLoading(); j += 1) { render(); await new Promise(r => setTimeout(r, 80)); } const url = renderExportImage().offscreen.toDataURL('image/png'); if (url === prev) return url; prev = url; await new Promise(r => setTimeout(r, 150)); } return prev; }; true`;
await ev(PLAIN);
const ours = await sampleAll();
ok(new Set(ours).size === SAMPLES.length, `the six samples are six different exports (${new Set(ours).size} distinct), so the comparison can tell them apart`);
if (!mainHtml) {
  console.log('skip  main comparison (git show of the merge-base failed)');
} else {
  await send('Page.navigate', { url: `${base}/index.html?main=1#instagram` });
  await sleep(500);
  let mainReady = false;
  for (let t = 0; t < 40000 && !mainReady; t += 200) { mainReady = await ev('Boolean(location.search.includes("main") && window.FrameUpEditorUI?.ready && typeof renderExportImage === "function" && postFontLoaded && window.FrameUpLogos)').catch(() => false); if (!mainReady) await sleep(200); }
  ok(mainReady && await ev('typeof drawDoubleEntitySide === "undefined"'), `main's index.html (${mainRef.slice(0, 7)}) loaded, without the stand-in`);
  await sleep(800);
  await ev(`(() => {
    const load = src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = src; });
    window.__A = load(${JSON.stringify(svg('#1D428A'))});
    window.__B = load(${JSON.stringify(svg('#CE1141'))});
    window.__setType = async type => { const s = document.getElementById('instagram-post-type-select'); s.value = type; s.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 150)); return state.postType; };
    window.__setup = async (a, b, swipe) => {
      const A = await __A, B = await __B;
      Object.assign(state, { photo: a ? A : null, photoName: a ? 'a' : '', photoOffsetX: 0, photoOffsetY: 0, photoScale: 1, entityPhoto2: b ? B : null, entityOffsetX2: 0, entityOffsetY2: 0, entityScale2: 1 });
      state.swipeMode = 'manual';
      state.swipeButton = swipe ? 'dark' : 'none';
      if (typeof syncSwipeButtonControls === 'function') syncSwipeButtonControls();
    };
    return true;
  })()`);
  await ev(PLAIN);
  const theirs = await sampleAll();
  SAMPLES.forEach(([type, swipe, picked], i) => ok(ours[i] === theirs[i], `${type}, both photos, swipe ${swipe ? 'on' : 'off'}${type === 'stats-double-ent' ? `, teams ${picked ? 'picked' : 'default'}` : ''}: export byte-identical to main's index.html`));
}

ok(!errors.length, `no uncaught errors (${errors.slice(0, 3).join(' | ')})`);
chrome.close();
server.close();
if (fails.length) { console.log(`two side stand-in: ${fails.length} of ${checks} checks failed`); fails.forEach(f => console.log('FAIL', f)); process.exit(1); }
console.log(`two side stand-in: ${checks} checks passed`);
