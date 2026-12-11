#!/usr/bin/env node
// FrameUp Assistant in the editor (frameup-assistant.js / .css): real headless
// Chrome, /api/assistant faked in the page (FrameUpAssistant._setTransport),
// nothing paid is called (the brief's own design runs its no-AI rules here).
//   on         the strip says "Ask FrameUp…"; the dock is the chat, the brief
//              composer, "Your brief" and Edit with AI's box are hidden
//   loop       a scripted reply runs design_from_brief → edit_design →
//              check_design → words; tool results go back; the canvas changed
//   undo       the action's Undo takes the edit back (Edit with AI's own undo)
//   tools      set_post_type switches the template; unknown names list choices
//   free       a { mode: 'free' } reply runs the words through the rules
//   errors     a server error leaves a note and no half reply
//   new chat   clears the thread
//   palette    ⌘K offers "Ask FrameUp"
//   off        ?assistant=off brings back the brief composer as it was
//   layout     1440 / 1024 / 768 / 375, light and dark: the dock and its message
//              box are in view, no sideways scroll, the title fits one line
// Run: node scripts/check-assistant.mjs
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, figureSvg } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('check-assistant: skipped (no Chrome; set CHROME_PATH)'); process.exit(0); }

// /api/brief-design (design): one Cover, as the brief checks stub it. Edit
// with AI's colour change runs in the page ($0), so no edit stub is needed.
const cover = (pills, id) => ({ template: 'cover', label: 'Cover Image', why: 'Headline over a photo', layout: 'stagger', fields: { pills }, lines: pills, listicle: null, sport: 'NBA', team: '', warnings: [], source: 'ai', id, rank: 0 });
const api = async (req, url, body) => {
  if (url.pathname !== '/api/brief-design') return null;
  if (body?.mode && body.mode !== 'design') return null;
  return { status: 200, delay: 100, body: { options: [cover(['LeBron drops 41', 'Lakers beat the Suns'], 'ai-0'), { ...cover(['LeBron drops 41'], 'ai-1'), rank: 1, layout: 'stack' }], photos: [{ url: '/__qa/photo/p-1.svg', title: 'A player' }], tweets: [], subject: 'LeBron James', notes: [], engine: 'ai', ms: 100, costUsd: 0.001 } };
};
const extra = url => (/^\/__qa\/photo\/[a-z0-9-]+\.svg$/.test(url.pathname) ? { type: 'image/svg+xml', body: figureSvg({ pose: 'bust', cutout: false }) } : null);
const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const waitFor = async (expr, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(150); } return false; };
const failures = [];
let checks = 0;
const expect = (cond, label) => { checks += 1; if (!cond) failures.push(label); };
await send('Page.enable');
await send('Network.enable');
await send('Network.setBlockedURLs', { urls: ['*://*.supabase.co/*', '*://*.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*'] });

async function open(ws = 'instagram', { query = '', theme = 'light', width = 1440, height = 900 } = {}) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(`(() => { localStorage.removeItem('frameup.assistant'); sessionStorage.removeItem('frameup.assistant.v1'); localStorage.setItem('frameup.whatsNew.seen', '9999'); return true; })()`);
  await send('Page.navigate', { url: `${base}/index.html${query}#${ws}` });
  const ready = await waitFor(`document.readyState === 'complete' && document.body.dataset.currentPage === '${ws}' && Boolean(document.querySelector('.fu-brief__launch'))`, 90000);
  if (!ready) throw new Error(`the ${ws} editor did not load`);
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); window.FrameUpTheme?.apply?.('${theme}'); document.querySelectorAll('[class*=tour-invite],[class*=whats-new-toast]').forEach(e => e.remove()); return true; })()`);
  await sleep(600);
}
// A scripted /api/assistant: each call takes the next reply.
const FAKE = replies => `(() => {
  window.__sent = []; window.__replies = ${JSON.stringify(replies)};
  window.FrameUpAssistant._setTransport(async (url, init) => {
    window.__sent.push(JSON.parse(init.body));
    const next = window.__replies.shift() || { body: { mode: 'ai', content: [{ type: 'text', text: 'ok' }] } };
    return new Response(JSON.stringify(next.body), { status: next.status || 200, headers: { 'content-type': 'application/json' } });
  });
  return true;
})()`;
const ai = content => ({ body: { mode: 'ai', model: 'sonnet', stopReason: 'end_turn', content } });
const sendChat = async text => {
  await evaluate(`(() => { if (!window.FrameUpBrief.isOpen()) document.querySelector('.fu-brief__launch').click(); window.FrameUpAssistant.send(${JSON.stringify(text)}); return true; })()`);
  await sleep(300);
  return waitFor('!window.FrameUpAssistant.busy()', 120000);
};
const chatNow = () => evaluate('window.FrameUpAssistant.chat()');

try {
  // ── on ──────────────────────────────────────────────────────────────────
  await open('instagram');
  const strip = await evaluate(`(() => ({ on: document.documentElement.dataset.assistant, text: document.querySelector('.fu-brief__launch-text')?.textContent, cta: document.querySelector('.fu-brief__launch-cta')?.textContent, edit: getComputedStyle(document.querySelector('.fu-brief__edit-launch')).display }))()`);
  expect(strip.on === 'on', 'on: html[data-assistant="on"] by default');
  expect(/Ask FrameUp/.test(strip.text || ''), `on: the strip says Ask FrameUp (got "${strip.text}")`);
  expect(strip.cta === 'Ask', `on: the strip button says Ask (got "${strip.cta}")`);
  expect(strip.edit === 'none', 'on: no separate Edit with AI button');
  await evaluate(`document.querySelector('.fu-brief__launch').click(), true`);
  await sleep(400);
  const dock = await evaluate(`(() => { const d = document.getElementById('fu-brief-dock'); const shown = el => el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0; return { open: !d.hidden, title: document.getElementById('fu-brief-title').textContent, by: d.querySelector('.fua__by')?.textContent, chat: shown(d.querySelector('.fua')), box: shown(d.querySelector('.fua__input')), composer: shown(d.querySelector('.fu-brief__composer')), starters: d.querySelectorAll('.fua__starters button').length }; })()`);
  expect(dock.open && dock.chat && dock.box, 'on: the dock opens on the chat with its message box');
  expect(dock.title === 'FrameUp Assistant' && dock.by === 'Powered by Claude', 'on: title and Powered by Claude');
  expect(!dock.composer, 'on: the brief composer is hidden');
  expect(dock.starters >= 3, 'on: starter ideas on an empty chat');

  // ── loop ────────────────────────────────────────────────────────────────
  await evaluate(FAKE([
    ai([{ type: 'thinking', thinking: '', signature: 'sig1' }, { type: 'text', text: 'On it.' }, { type: 'tool_use', id: 'tu1', name: 'design_from_brief', input: { brief: 'LeBron drops 41 as the Lakers beat the Suns 118-110' } }]),
    ai([{ type: 'tool_use', id: 'tu2', name: 'edit_design', input: { instruction: 'use Lakers colours' } }]),
    ai([{ type: 'tool_use', id: 'tu3', name: 'check_design', input: {} }]),
    ai([{ type: 'text', text: 'Done. A **Cover** in Lakers colours.' }]),
  ]));
  expect(await sendChat('LeBron drops 41 as the Lakers beat the Suns 118-110'), 'loop: the chat finishes');
  let chat = await chatNow();
  const sent = await evaluate('window.__sent');
  expect(sent.length === 4, `loop: four model turns (got ${sent.length})`);
  expect(sent[0].messages[0].content[0].text.includes('[Open now: Social Media editor'), 'loop: the first turn says what is open');
  expect(sent[1].messages[1].content[0].type === 'thinking' && sent[1].messages[1].content[0].signature === 'sig1', 'loop: the thinking block goes back unchanged');
  const results = sent[3].messages.filter(m => m.role === 'user').flatMap(m => m.content.filter(b => b.type === 'tool_result'));
  expect(results.length === 3 && results.every(r => JSON.parse(r.content).ok === true), `loop: three ok tool results (${results.map(r => r.content.slice(0, 80)).join(' / ')})`);
  expect(sent.every(s => s.workspace === 'instagram' && s.model === 'sonnet'), 'loop: workspace and model sent');
  const kinds = chat.log.map(l => l.kind).join(',');
  expect(kinds === 'user,reply,action,action,action,reply', `loop: the thread (got ${kinds})`);
  const canvas = await evaluate(`(() => ({ type: document.getElementById('instagram-post-type-select').selectedOptions[0].textContent.trim(), html: document.querySelector('.fua__log').innerHTML }))()`);
  expect(canvas.type === 'Cover Image', `loop: the canvas has the design (got ${canvas.type})`);
  expect(/<strong>Cover<\/strong>/.test(canvas.html) && !/\*\*/.test(canvas.html), 'loop: bold markdown shows as bold');
  const edited = chat.log.find(l => l.kind === 'action' && l.undo?.length);
  expect(Boolean(edited), 'loop: the colour change has an Undo');

  // ── undo ────────────────────────────────────────────────────────────────
  const hist = () => evaluate('window.FrameUpBriefEdit.history().filter(e => !e.undone).length');
  const before = await hist();
  await evaluate(`document.querySelector('.fua__undo').click(), true`);
  await waitFor(`window.FrameUpBriefEdit.history().filter(e => !e.undone).length === ${before - 1}`, 20000);
  expect((await hist()) === before - 1, 'undo: the edit is taken back');
  chat = await chatNow();
  expect(chat.log.some(l => l.undone), 'undo: the action says undone');
  expect(!(await evaluate(`Boolean(document.querySelector('.fua__undo'))`)), 'undo: its button goes');

  // ── tools ───────────────────────────────────────────────────────────────
  const set = await evaluate(`window.FrameUpAssistant._tools.set_post_type({ name: 'quote' })`);
  expect(set.ok && /Quote/i.test(set.template), `tools: set_post_type switches (got ${JSON.stringify(set).slice(0, 120)})`);
  const miss = await evaluate(`window.FrameUpAssistant._tools.set_post_type({ name: 'no such template zz' })`);
  expect(!miss.ok && Array.isArray(miss.available) && miss.available.length > 5, 'tools: an unknown name lists the templates');
  const read = await evaluate(`window.FrameUpAssistant._tools.read_canvas()`);
  expect(read.ok && read.editor === 'Social Media' && read.template, 'tools: read_canvas says what is open');

  // ── errors ──────────────────────────────────────────────────────────────
  await evaluate(FAKE([{ status: 502, body: { error: 'The assistant had a problem. Try again in a moment.', retryable: true } }]));
  const count = (await chatNow()).messages.length;
  await sendChat('make it pop');
  chat = await chatNow();
  expect(chat.log[chat.log.length - 1].kind === 'note' && /problem/.test(chat.log[chat.log.length - 1].text), 'errors: a note says what happened');
  expect(chat.messages.length === count + 1 && chat.messages[chat.messages.length - 1].role === 'user', 'errors: no half reply is kept');

  // ── new chat ────────────────────────────────────────────────────────────
  await evaluate(`document.querySelector('.fua__new').click(), true`);
  await sleep(200);
  chat = await chatNow();
  expect(chat.log.length === 0 && chat.messages.length === 0, 'new chat: the thread is cleared');
  expect(await evaluate(`!document.querySelector('.fua__intro').hidden`), 'new chat: the ideas show again');

  // ── free ────────────────────────────────────────────────────────────────
  await evaluate(FAKE([{ body: { mode: 'free', reply: 'AI is paused for now, so I used your words with the design rules instead.' } }]));
  await sendChat('use Lakers colours');
  chat = await chatNow();
  expect(chat.log.some(l => l.kind === 'note' && /paused/.test(l.text)), 'free: the chat says AI is paused');
  expect(chat.log.some(l => l.kind === 'action'), 'free: the words still went to the rules');
  expect(chat.messages.length === 0, 'free: nothing half-sent stays in the conversation');

  // ── palette ─────────────────────────────────────────────────────────────
  const palette = await evaluate(`(() => { try { const items = (window.FrameUpShell?._paletteItems?.() || []); return JSON.stringify(items); } catch (e) { return ''; } })()`);
  const briefSrc = await evaluate(`fetch('frameup-brief.js').then(r => r.text())`);
  expect(/label: assistantOn\(\) \? 'Ask FrameUp'/.test(briefSrc) || /Ask FrameUp/.test(palette), 'palette: ⌘K says Ask FrameUp');

  // ── off ─────────────────────────────────────────────────────────────────
  await open('instagram', { query: '?assistant=off' });
  const off = await evaluate(`(() => { document.querySelector('.fu-brief__launch').click(); return new Promise(r => setTimeout(() => { const d = document.getElementById('fu-brief-dock'); r({ attr: document.documentElement.dataset.assistant || '', chat: Boolean(d.querySelector('.fua')), composer: getComputedStyle(d.querySelector('.fu-brief__composer')).display !== 'none', title: document.getElementById('fu-brief-title').textContent, text: document.querySelector('.fu-brief__launch-text').textContent }); }, 400)); })()`);
  expect(!off.attr && !off.chat, 'off: no assistant');
  expect(off.composer && off.title === 'Design from a brief' && /Describe what you need/.test(off.text), 'off: the brief box as it was');
  await evaluate(`localStorage.removeItem('frameup.assistant'), true`);

  // ── layout ──────────────────────────────────────────────────────────────
  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [375, 812]]) {
    for (const theme of ['light', 'dark']) {
      await open('instagram', { theme, width, height });
      await evaluate(`document.querySelector('.fu-brief__launch').click(), true`);
      await sleep(500);
      const m = await evaluate(`(() => {
        const d = document.getElementById('fu-brief-dock'); const r = d.getBoundingClientRect();
        const box = d.querySelector('.fua__composer').getBoundingClientRect();
        const title = document.getElementById('fu-brief-title');
        const send = d.querySelector('.fua__send').getBoundingClientRect();
        return { inView: r.width > 200 && box.bottom <= innerHeight + 1 && box.top >= 0 && box.left >= -1 && box.right <= innerWidth + 1,
          sideways: document.documentElement.scrollWidth > innerWidth + 1 || d.scrollWidth > d.clientWidth + 1,
          oneLine: title.getBoundingClientRect().height <= 24, send: Math.round(send.width) };
      })()`);
      const tag = `layout ${width} ${theme}`;
      expect(m.inView, `${tag}: the dock and its message box are in view`);
      expect(!m.sideways, `${tag}: no sideways scroll`);
      expect(m.oneLine, `${tag}: the title fits one line`);
      if (width < 768) expect(m.send >= 44, `${tag}: a 44px send button on phones (got ${m.send})`);
    }
  }
} catch (error) {
  failures.push(`crashed: ${error.message}`);
} finally {
  browser.close();
  server.close();
}

if (failures.length) {
  console.error(`check-assistant: ${failures.length} of ${checks} failed`);
  failures.forEach(f => console.error(`  ✗ ${f}`));
  process.exit(1);
}
console.log(`check-assistant: ${checks} checks passed`);
