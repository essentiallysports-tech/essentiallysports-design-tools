// Design from a brief (frameup-brief.js) in real headless Chrome: the brief
// box in the editor, with /api/* stubbed (no AI, no Supabase, no network).
// Behaviour:
//   the box mounts above the canvas on editors that have brief templates, and
//   not at all with the flag off; ⌘K lists "Design from brief";
//   a brief opens the best option in the editor as ONE undo step (Undo
//   restores the old design, Redo brings the brief design back), in under 8 s
//   with a 2.5 s server; three options show as thumbnails, best first;
//   picking another option, Rewrite (shorter) and Swap photo work; Export is the
//   editor's own row (none in the panel); a carousel shows its slides; a doc
//   with several posts shows a post picker;
//   an X post brief fills the tweet card from the link's data (no sample
//   numbers); free mode notes it; errors (500, 429) show a calm message with
//   Try again; the learning rows are queued (brief-design on open,
//   brief-export with kept / changed on export) and the export record carries
//   metadata.generated.source = 'brief'.
// Edit with AI (frameup-brief-edit.js): the box shows under the ready design
//   with chips; a simple ask ("move the text to the top") applies with no
//   server call; an AI ask ("shorten the headline") sends the design and
//   applies the patch; a patch that would change the person's words on a
//   style ask is refused in the page; an offer ("can't hold it, switch?")
//   applies in one click; every edit is listed with Undo, and Undo puts the
//   design back; the strip's "Edit with AI" works on a design that was not
//   made from a brief.
// Layout (brief UI v2): the strip at the top of the canvas column is 48 px in
//   every state and the canvas never moves (panel open, working, ready, a
//   2,000-character brief); the panel (desktop: over the settings column;
//   phones: a bottom sheet with the canvas scaled above it) never covers the
//   canvas; the composer grows then scrolls; the sent brief shows in full via
//   Show all; Edit brief / Cancel; Escape closes and focus returns to the strip;
//   every action has a text label.
// UI (idle, working, result, error) at 1440, 1024 and 375, light and dark:
//   fonts, contrast, clipped text, controls spilling out, misaligned buttons,
//   unlabelled controls, broken images, horizontal scroll, off-grid spacing
//   inside the brief box, console errors.
// Run: node scripts/check-brief-design.mjs  (skips without Chrome)
//   BRIEF_SHOTS=<dir> saves a screenshot of every state.
import fs from 'node:fs';
import path from 'node:path';
import { findChrome, startServer, startChrome, sleep, FAKE_SESSION, BRIEF_BOX, figureSvg } from './_qa-chrome.mjs';

const CHROME = findChrome();
if (!CHROME) { console.log('brief design: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('brief design: skipped (needs Node with WebSocket)'); process.exit(0); }

const SHOTS = process.env.BRIEF_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// ─── Stub server ───────────────────────────────────────────────────────────
const STAT_OPTION = {
  template: 'player-stat-line', label: 'Player Stat Line', why: 'Three stats from one game, with the team logo', layout: 'default',
  fields: { firstName: 'LeBron', lastName: 'James', opponent: 'V/S THE SUNS', stats: [{ value: '41', label: 'PTS' }, { value: '12', label: 'AST' }, { value: '9', label: 'REB' }] },
  lines: ['LeBron James', 'V/S THE SUNS', '41 | PTS', '12 | AST', '9 | REB'], listicle: null, sport: 'NBA', team: 'Los Angeles Lakers', warnings: [], source: 'ai',
};
const COVER_OPTION = {
  template: 'cover', label: 'Cover Image', why: 'A big headline over his photo', layout: 'stagger',
  fields: { pills: ['LeBron James', 'Drops 41', 'On The Suns'] }, lines: ['LeBron James', 'Drops 41', 'On The Suns'], listicle: null, sport: 'NBA', team: 'Los Angeles Lakers', warnings: ['the Cover runs 6 words'], source: 'ai',
};
const RECORD_OPTION = {
  template: 'team-record', label: 'Team Record / Score', why: 'The final score as one huge number', layout: 'default',
  fields: { record: '120-112', subline: 'LAKERS BEAT THE SUNS' }, lines: ['120-112', 'LAKERS BEAT THE SUNS'], listicle: null, sport: 'NBA', team: 'Los Angeles Lakers', warnings: [], source: 'ai',
};
const TWEET = { url: 'https://x.com/espn/status/1234567890', authorName: 'ESPN', handle: 'espn', text: 'LeBron James tonight: 41 points, 12 assists, 9 rebounds.', dateLabel: 'Nov 26, 2026', metrics: '', avatarDataUrl: '', avatarUrl: '', verified: true };
const TWEET_OPTION = { template: 'twitter-quote', label: 'Tweet / X Post', why: 'It links an X post', layout: 'default', fields: { headline: 'LeBron Goes Off' }, lines: ['LeBron Goes Off'], listicle: null, sport: 'NBA', team: '', warnings: [], source: 'ai' };
const NL_ITEMS = [1, 2, 3, 4, 5].map(n => ({ text: `Lakers story ${n}: LeBron James scores 41 in Phoenix`, url: `https://www.essentiallysports.com/nba-news-story-${n}/` }));
const NL_OPTIONS = [
  { template: 'tag-fi', label: 'Tag FI (Corner Label)', why: 'A feature image with a corner label', layout: 'default', fields: { tag: 'NBA' }, lines: ['NBA'], listicle: null, sport: 'NBA', team: '', warnings: [], source: 'ai' },
  { template: 'ig-headline-photo', label: 'Headline Photo FI', why: 'A boxed headline over his photo', layout: 'default', fields: { line1: 'LeBron Drops 41', line2: 'In Phoenix' }, lines: ['LeBron Drops 41', 'In Phoenix'], listicle: null, sport: 'NBA', team: '', warnings: [], source: 'ai' },
  { template: 'list', label: 'Headline List (Big Numbers)', why: 'Five ES stories from this week', layout: 'default', fields: { items: NL_ITEMS }, lines: NL_ITEMS.map(i => i.text), listicle: null, sport: 'NBA', team: '', warnings: [], source: 'ai' },
];
const YT_OPTIONS = [
  { template: 'variation-2', label: 'Player + background', why: 'LeBron cut out over the scene', layout: 'stagger', fields: { pills: ['LeBron Drops 41'] }, lines: ['LeBron Drops 41'], listicle: null, sport: 'NBA', team: 'Los Angeles Lakers', warnings: [], source: 'ai' },
  { template: 'quote', label: 'Quote thumbnail', why: 'His own words', layout: 'default', fields: { lines: ['We Got It', 'Done Tonight'] }, lines: ['We Got It', 'Done Tonight'], listicle: null, sport: 'NBA', team: 'Los Angeles Lakers', warnings: [], source: 'ai' },
  { template: 'variation-1', label: 'One image', why: 'One big photo with a headline', layout: 'aligned', fields: { pills: ['Lakers Beat', 'The Suns'] }, lines: ['Lakers Beat', 'The Suns'], listicle: null, sport: 'NBA', team: 'Los Angeles Lakers', warnings: [], source: 'ai' },
];
const withIds = list => list.map((option, rank) => ({ ...option, id: `brief-qa-${rank}`, rank }));

let mode = 'ok'; // ok | free | error500 | error500nolocal | error503off | error429 | tweet | carousel | slow
let calls = [];
const api = async (req, url, body) => {
  if (url.pathname !== '/api/brief-design') return null;
  calls.push(body);
  if (body?.mode === 'edit') {
    const said = String(body.instruction || '');
    if (/shorten/i.test(said)) return { status: 200, delay: 300, body: { ok: true, reply: 'Shortened the headline.', ops: [{ op: 'text', fields: { pills: ['LeBron 41'] }, lines: ['LeBron 41'], listicle: null }], kind: 'copy', engine: 'ai', tier: 'fast', copy: 'edit', costUsd: 0.004, ms: 300 } };
    // A misbehaving server: a style ask that rewrites the words. The page refuses it.
    if (/pop/i.test(said)) return { status: 200, delay: 200, body: { ok: true, reply: 'More punch.', ops: [{ op: 'text', fields: { pills: ['Huge Night'] }, lines: ['Huge Night'], listicle: null }], kind: 'copy', engine: 'ai', tier: 'fast', costUsd: 0.004, ms: 200 } };
    // Edit with AI on a later slide of a carousel: a line-break change to that slide (same words).
    if (body.design?.template === 'quote' && /tidy the quote lines/i.test(said)) return { status: 200, delay: 200, body: { ok: true, reply: 'Moved the line break.', ops: [{ op: 'reflow', lines: ['They', 'Are The Reason I Play'] }], kind: 'style', engine: 'ai', tier: 'fast', costUsd: 0.002, ms: 200 } };
    if (/score/i.test(said)) return { status: 200, delay: 200, body: { ok: false, reply: "The Cover can't hold the final score. Team Record / Score can: switch?", ops: [], kind: 'none', offer: { label: 'Switch to Team Record / Score', why: "The Cover can't hold the final score. Team Record / Score can: switch?", ops: [{ op: 'template', template: 'team-record', label: 'Team Record / Score', fields: { record: '120-112', subline: 'LAKERS BEAT THE SUNS' }, lines: ['120-112', 'LAKERS BEAT THE SUNS'], listicle: null, layout: 'default' }] }, engine: 'ai', tier: 'reason', costUsd: 0.02, ms: 200 } };
    return { status: 200, delay: 200, body: { ok: false, reply: 'Nothing changed.', ops: [], kind: 'none', engine: 'ai', tier: 'fast', costUsd: 0.003, ms: 200 } };
  }
  if (body?.mode === 'rewrite') {
    const option = body.option || {};
    if (body.how === 'punchier') return { status: 422, delay: 200, body: { error: 'No punchier version this time. Try another rewrite.', reason: 'same', how: 'punchier' } };
    if (option.template === 'cover') {
      const pills = ['LeBron 41', 'Vs Suns'];
      return { status: 200, delay: 400, body: { option: { ...option, fields: { pills }, lines: pills }, costUsd: 0.0006 } };
    }
    return { status: 422, body: { error: 'No better version this time. Try another.' } };
  }
  if (body?.workspace === 'youtube' && mode === 'ok') {
    return { status: 200, delay: 500, body: { options: withIds(YT_OPTIONS), photos: [{ url: '/__qa/photo/lebron-1.svg', title: 'LeBron James' }], cutouts: [{ url: '/__qa/photo/cutout-1.svg', person: 'LeBron James' }], tweets: [], subject: 'LeBron James', notes: [], engine: 'ai', ms: 500, costUsd: 0.001 } };
  }
  if (body?.workspace === 'newsletter' && mode === 'ok') {
    return { status: 200, delay: 500, body: { options: withIds(NL_OPTIONS), photos: [{ url: '/__qa/photo/lebron-1.svg', title: 'LeBron James', sourceUrl: 'https://image-cdn.essentiallysports.com/qa.jpg' }, { url: '/__qa/photo/lebron-2.svg', title: 'LeBron James', sourceUrl: 'https://image-cdn.essentiallysports.com/qa2.jpg' }], tweets: [], subject: 'LeBron James', notes: [], engine: 'ai', ms: 500, costUsd: 0.001 } };
  }
  // A raw server crash, as a broken deploy would send it.
  if (mode === 'error500' || mode === 'error500nolocal') return { status: 500, delay: 300, body: { error: 'Internal error: TypeError: x is undefined' } };
  if (mode === 'error503off') return { status: 503, delay: 200, body: { error: 'Design from a brief is switched off for now. Everything else in FrameUp still works.', reason: 'feature-off' } };
  if (mode === 'error429') return { status: 429, delay: 300, body: { error: "You've made a lot of designs this hour. Take a short break and try again soon.", reason: 'limit' } };
  if (mode === 'carousel') {
    const card = (title, rows) => ({ template: 'asap-template-1', label: 'Timeline', why: 'The headline with its facts, as bullets', layout: 'default', fields: { title, rows }, lines: [title, ...rows], listicle: null, sport: 'WNBA', team: '', warnings: [], source: 'ai' });
    const cover = { template: 'cover', label: 'Cover Image', why: 'Your headline over a photo', layout: 'stagger', fields: { pills: ['Azzi Went From Being', 'an Only Child to', 'Having Two Brothers'] }, lines: ['Azzi Went From Being', 'an Only Child to', 'Having Two Brothers'], listicle: null, sport: 'WNBA', team: '', warnings: [], source: 'rules' };
    const quote = { template: 'quote', label: 'Quote', why: 'Their words, as said', layout: 'logo-bottom', fields: { lines: ['They Are The', 'Reason I Play'] }, lines: ['They Are The', 'Reason I Play'], listicle: null, sport: 'WNBA', team: '', warnings: [], source: 'rules' };
    return { status: 200, delay: 400, body: {
      // The owner's four bullets, word for word (the longest is 111 chars).
      options: withIds([card('Azzi Went From Being an Only Child to Having Two Brothers', ['When Azzi was a toddler, she was adopted by Tim Fudd, who was married to Katie Smrcka-Duffy.', "Tim's mother, Georgia Hecker, regularly fostered children at her home outside Atlanta.", 'Before passing away from lung cancer in 2011, she was fostering two boys, Jon and Jose.', 'Tim and Katie eventually brought the boys, then aged 7 and 5, into their family through the foster care system.']), cover]),
      slides: [{ n: 2, title: 'THE BROTHERS ARE HER BIGGEST FANS', option: { ...card('The Brothers Are Her Biggest Fans', ['Jon and Jose travel to her games', 'Courtside for the title']), id: 'brief-qa-s2', rank: 0 } }, { n: 3, title: 'IN HER OWN WORDS', option: { ...quote, id: 'brief-qa-s3', rank: 0 } }],
      slideCount: 3, photos: [{ url: '/__qa/photo/lebron-1.svg', title: 'Azzi Fudd' }], tweets: [], subject: 'Azzi Fudd', notes: [], engine: 'ai', ms: 400, costUsd: 0.004,
    } };
  }
  if (mode === 'h2h') {
    // A Head-to-Head with a verified photo of each player (QA-EDITOR: sidePhotos).
    const fields = { headline: 'Mahomes vs Allen', a: { name: 'Patrick Mahomes', stats: [{ value: '320', label: 'YDS' }, { value: '3', label: 'TD' }, { value: '1', label: 'INT' }, { value: '110', label: 'RTG' }] }, b: { name: 'Josh Allen', stats: [{ value: '290', label: 'YDS' }, { value: '2', label: 'TD' }, { value: '0', label: 'INT' }, { value: '105', label: 'RTG' }] } };
    return { status: 200, delay: 300, body: { options: withIds([{ template: 'stats-double-ent', label: 'Head-to-Head Stats', why: 'Both players, the same four stats', layout: 'default', fields, lines: [], listicle: null, sport: 'NFL', team: '', warnings: [], source: 'ai' }]), photos: [{ url: '/__qa/photo/lebron-1.svg?who=mahomes', title: 'Patrick Mahomes', verified: true }], sidePhotos: [{ slot: 'right', who: 'Josh Allen', photos: [{ url: '/__qa/photo/lebron-2.svg?who=allen', title: 'Josh Allen', verified: true }] }], tweets: [], subject: 'Patrick Mahomes', notes: [], engine: 'ai', ms: 300, costUsd: 0.002 } };
  }
  if (mode === 'posts') {
    // A doc with two posts: the server designs one and lists both (the post picker).
    const chosen = Number.isInteger(body.post) ? body.post : 0;
    return { status: 200, delay: 300, body: { options: withIds([{ ...COVER_OPTION, warnings: [] }, RECORD_OPTION]), photos: [{ url: '/__qa/photo/lebron-1.svg', title: 'LeBron James' }], tweets: [], subject: 'LeBron James', notes: [], engine: 'ai', ms: 300, costUsd: 0.002, posts: [{ index: 0, title: 'The comeback', slides: [] }, { index: 1, title: 'The final score', slides: [] }], post: chosen } };
  }
  if (mode === 'tweet') return { status: 200, delay: 800, body: { options: withIds([TWEET_OPTION, COVER_OPTION]), photos: [], tweets: [TWEET], subject: 'LeBron James', notes: [], engine: 'ai', ms: 800, costUsd: 0.0011 } };
  if (mode === 'free') {
    return { status: 200, delay: 300, body: { options: withIds([{ ...COVER_OPTION, source: 'rules', why: 'A headline over a photo' }]), photos: [], tweets: [], subject: 'LeBron James', notes: [], engine: 'free', ms: 300, costUsd: 0, ok: true, mode: 'free', reason: 'user-limit', notice: 'You reached your AI limit for this week, so this was designed from your words without AI.' } };
  }
  return {
    status: 200,
    delay: mode === 'slow' ? 2500 : 600,
    body: {
      options: withIds([STAT_OPTION, COVER_OPTION, RECORD_OPTION]),
      photos: [{ url: '/__qa/photo/lebron-1.svg', title: 'LeBron James' }, { url: '/__qa/photo/lebron-2.svg', title: 'LeBron James' }],
      tweets: [], subject: 'LeBron James', notes: [], engine: 'ai', ms: 2500, costUsd: 0.0021,
      shortlist: [{ value: 'player-stat-line', score: 3 }, { value: 'cover', score: 1 }],
    },
  };
};
const extra = url => {
  const m = url.pathname.match(/^\/__qa\/photo\/([a-z0-9-]+)\.svg$/);
  if (!m) return null;
  return { type: 'image/svg+xml', body: figureSvg({ pose: m[1].endsWith('2') ? 'bust' : 'stand', cutout: m[1].startsWith('cutout'), colour: '#552583' === '' ? '#1D428A' : '#FDB927' }) };
};
const { server, base } = await startServer({ api, extra });
const browser = await startChrome(CHROME, { width: 1440, height: 900 });
const { send, evaluate } = browser;
const errors = [];
browser.on(m => {
  if (m.method === 'Runtime.exceptionThrown') errors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0].slice(0, 200));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').split('\n')[0].slice(0, 200));
});
const BLOCKED = ['*://*.supabase.co/*', '*://*.essentiallysports.com/*', '*vercel*', '*google-analytics*', '*googletagmanager*', '*fonts.googleapis.com*'];
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); };
const debug = async expr => { if (process.env.BRIEF_DEBUG) console.log('DEBUG', await evaluate(expr).catch(e => String(e))); };
const waitFor = async (expr, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(120); } return false; };

// ─── UI scan, scoped to the brief box ──────────────────────────────────────
const SCAN = `(() => {
  const issues = []; const grid = [];
  const box = document.querySelector('.fu-brief');
  if (!box) return { issues: ['no brief box'], grid };
  const dock = document.querySelector('.fu-brief-dock');
  const roots = [box, ...(dock && !dock.hidden ? [dock] : [])];
  const rgb = v => { const m = String(v).match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(',').map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = c => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const name = e => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/)[0] : '');
  const vis = e => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 1 && r.height > 1 && !e.closest('[hidden]') && !e.closest('.fu-brief__sr'); };
  const W = innerWidth;
  if (document.scrollingElement.scrollWidth > W + 1) issues.push('horizontal scroll: ' + document.scrollingElement.scrollWidth + ' at ' + W);
  const bgOf = e => { const layers = []; for (let a = e; a; a = a.parentElement) { const s = getComputedStyle(a); if (s.backgroundImage !== 'none') return null; const c = rgb(s.backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; } } let base = { r: 255, g: 255, b: 255 }; for (let i = layers.length - 1; i >= 0; i--) { const c = layers[i]; base = { r: c.r * c.a + base.r * (1 - c.a), g: c.g * c.a + base.g * (1 - c.a), b: c.b * c.a + base.b * (1 - c.a) }; } return base; };
  // The strip is one 48 px row in every state (the canvas never moves).
  if (Math.abs(box.getBoundingClientRect().height - 48) > 1) issues.push('the strip is ' + Math.round(box.getBoundingClientRect().height) + 'px tall, not 48');
  // The panel never covers the design.
  const c = document.getElementById('preview')?.getBoundingClientRect();
  if (dock && !dock.hidden && c && c.height > 0) { const d = dock.getBoundingClientRect(); const ox = Math.min(d.right, c.right) - Math.max(d.left, c.left); const oy = Math.min(d.bottom, c.bottom) - Math.max(d.top, c.top); if (ox > 2 && oy > 2) issues.push('the brief panel covers the canvas (' + Math.round(ox) + 'x' + Math.round(oy) + ')'); }
  for (const root of roots) {
    const br = root.getBoundingClientRect();
    if (br.left < -1 || br.right > W + 1) issues.push(name(root) + ' off screen ' + Math.round(br.left) + '..' + Math.round(br.right));
    const all = [root, ...root.querySelectorAll('*')].filter(e => !['svg', 'path', 'circle', 'rect'].includes(e.tagName.toLowerCase()) && vis(e));
    all.forEach(e => {
      const s = getComputedStyle(e);
      const text = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
      if (text) {
        const fam = s.fontFamily.split(',')[0].replace(/["']/g, '').trim();
        if (!/^(Roboto|Roboto Condensed|Acumin)/i.test(fam)) issues.push('font ' + fam + ' on ' + name(e));
        if (!e.closest(':disabled')) {
          const fg = rgb(s.color); const bg = bgOf(e);
          if (fg && bg) { let op = 1; for (let a = e; a; a = a.parentElement) op *= Number(getComputedStyle(a).opacity); const ink = { r: fg.r * op + bg.r * (1 - op), g: fg.g * op + bg.g * (1 - op), b: fg.b * op + bg.b * (1 - op) }; const size = parseFloat(s.fontSize); const need = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700) ? 3 : 4.5; const r = ratio(ink, bg); if (r < need - 0.02) issues.push('contrast ' + r.toFixed(2) + ' "' + text.slice(0, 24) + '" on ' + name(e)); }
        }
        if (/hidden|clip/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1 && s.textOverflow !== 'ellipsis') issues.push('clipped text "' + text.slice(0, 24) + '" on ' + name(e));
        const range = document.createRange(); range.selectNodeContents(e); const tr = range.getBoundingClientRect();
        if (tr.width && (tr.right > br.right + 1 || tr.left < br.left - 1) && s.textOverflow !== 'ellipsis') issues.push('text outside the box "' + text.slice(0, 24) + '"');
      }
      if (e.matches('button, textarea, input:not([type=hidden]):not([type=file]), [role=radio], [role=menuitem]')) {
        const lab = e.getAttribute('aria-label') || e.textContent.trim() || e.getAttribute('title') || [...(e.labels || [])].map(l => l.textContent.trim()).join(' ') || '';
        if (!lab) issues.push('unlabelled ' + name(e));
        // Inside its container, side to side (the panel body scrolls, so not top to bottom).
        const r = e.getBoundingClientRect(); const p = e.closest('[role=menu]') ? null : e.closest('.fu-brief__field, .fu-brief-dock__body, .fu-brief-dock__head, .fu-brief__launch, .fu-brief')?.getBoundingClientRect();
        if (p && p !== r && (r.left < p.left - 1 || r.right > p.right + 1)) issues.push('spills out: ' + name(e));
      }
      // Every action says what it does in words.
      if (e.matches('.fu-brief__act') && !e.textContent.trim()) issues.push('action without a text label: ' + e.dataset.brief);
      if (e.tagName === 'IMG' && e.getAttribute('src') && e.complete && !e.naturalWidth) issues.push('broken image');
      const sp = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].map(k => parseFloat(s[k]));
      if (/flex|grid/.test(s.display)) { const g1 = parseFloat(s.rowGap), g2 = parseFloat(s.columnGap); if (!isNaN(g1)) sp.push(g1); if (!isNaN(g2)) sp.push(g2); }
      if (!e.matches('textarea') && sp.some(v => v > 2.5 && Math.abs(v - Math.round(v / 4) * 4) > 0.6)) grid.push(name(e) + ' ' + sp.join('/'));
    });
    // Buttons in one row share a height.
    const rows = new Map();
    root.querySelectorAll('button').forEach(b => { if (!vis(b)) return; const p = b.parentElement; const r = b.getBoundingClientRect(); const key = p; if (!rows.has(key)) rows.set(key, []); rows.get(key).push(r); });
    for (const [p, rs] of rows) { const byTop = new Map(); rs.forEach(r => { const k = Math.round(r.top / 3); byTop.set(k, [...(byTop.get(k) || []), r.height]); }); for (const hs of byTop.values()) if (hs.length > 1 && Math.max(...hs) - Math.min(...hs) > 1.5) issues.push('misaligned buttons in ' + name(p) + ': ' + hs.map(Math.round).join('/')); }
  }
  // The canvas stays on screen (desktop).
  if (W > 900 && c && c.height > 0 && (c.bottom > innerHeight + 2 || c.width < 240)) issues.push('canvas pushed off screen (' + Math.round(c.top) + '..' + Math.round(c.bottom) + ')');
  return { issues: [...new Set(issues)], grid: [...new Set(grid)] };
})()`;

const WIDTHS = [1440, 1024, 375];
const THEMES = ['light', 'dark'];
const uiIssues = [];
const gridAll = new Set();
async function setSize(w) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: w < 500 ? 812 : 900, deviceScaleFactor: 1, mobile: w < 500 });
}
async function sweep(state, { widths = WIDTHS } = {}) {
  for (const w of widths) {
    await setSize(w);
    await sleep(350);
    for (const theme of THEMES) {
      await evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply(${JSON.stringify(theme)}) : (document.documentElement.dataset.theme = ${JSON.stringify(theme)}), true)`);
      await sleep(200);
      let r = await evaluate(SCAN);
      if (r.issues.length) { await sleep(800); r = await evaluate(SCAN); }
      r.issues.forEach(issue => uiIssues.push(`${state} ${w} ${theme}: ${issue}`));
      r.grid.forEach(g => gridAll.add(g));
      if (SHOTS) {
        await evaluate(`document.querySelector('.fu-brief')?.scrollIntoView({ block: 'nearest' }), true`);
        await sleep(300); // the phone sheet scales the canvas after a resize
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        if (shot.result?.data) fs.writeFileSync(path.join(SHOTS, `${state}-${w}-${theme}.png`), Buffer.from(shot.result.data, 'base64'));
      }
    }
  }
  await setSize(1440);
  await evaluate(`(window.FrameUpTheme?.apply ? window.FrameUpTheme.apply('light') : (document.documentElement.dataset.theme = 'light'), true)`);
  await sleep(200);
}

async function open(hash = 'instagram', query = '') {
  await send('Page.navigate', { url: `${base}/__blank` });
  await waitFor(`location.pathname === '/__blank'`);
  await evaluate(FAKE_SESSION);
  await evaluate(BRIEF_BOX);
  await evaluate(`(() => { let h = 0x811c9dc5; for (const ch of 'qa@essentiallysports.com') { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } for (const k of ['frameup.tours.v1:u' + h.toString(36), 'frameup.tours.v1:device']) localStorage.setItem(k, JSON.stringify({ welcome: 'never' })); localStorage.removeItem('frameup.usage.pending.v1'); return true; })()`);
  await send('Page.navigate', { url: `${base}/index.html${query}#${hash}` });
  const ok = await waitFor(`document.readyState === 'complete' && Boolean(window.FrameUpSpec) && document.body.dataset.currentPage === ${JSON.stringify(hash)}`, 30000);
  if (!ok) throw new Error('the editor did not load: ' + await evaluate('location.href'));
  await sleep(1200);
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{animation:none!important;transition:none!important}'; document.head.appendChild(s); document.querySelector('.fu-tour-toast, .fu-offer')?.remove(); return true; })()`);
}
const typeBrief = text => evaluate(`(() => { const b = document.getElementById('fu-brief-input'); b.focus(); b.value = ${JSON.stringify(text)}; b.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const submit = () => evaluate(`(() => { document.querySelector('.fu-brief-dock [data-brief="go"]').click(); return true; })()`);
const canvasBox = () => evaluate(`(() => { const r = document.getElementById('preview')?.getBoundingClientRect(); return r ? [Math.round(r.top), Math.round(r.height)].join(',') : ''; })()`);
const resultShown = `!document.querySelector('.fu-brief__result').hidden && !document.querySelector('.fu-brief').classList.contains('is-busy')`;
const idle = `!document.querySelector('.fu-brief').classList.contains('is-busy')`;
const queued = () => evaluate(`JSON.parse(localStorage.getItem('frameup.usage.pending.v1') || '[]').filter(r => r.category === 'generate' && /^brief-/.test(r.action)).map(r => ({ action: r.action, meta: r.meta }))`);

let exitCode = 0;
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  const started = Date.now();

  // How far the canvas moves while the editor loads (layout shifts whose
  // source is the canvas), so the box can be checked for pushing it down.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__canvasShift = 0; try { new PerformanceObserver(list => { for (const e of list.getEntries()) for (const src of (e.sources || [])) { const n = src.node; if (n && (n.id === 'preview' || (n.classList && n.classList.contains('canvas-wrap')))) window.__canvasShift = Math.max(window.__canvasShift, Math.abs(src.currentRect.y - src.previousRect.y)); } }).observe({ type: 'layout-shift', buffered: true }); } catch (e) {}` });

  // ── Flag off: nothing added.
  await open('instagram', '?brief=off');
  const shiftOff = await evaluate('window.__canvasShift || 0');
  expect(await evaluate(`!document.querySelector('.fu-brief') && !window.FrameUpBriefCore`), 'flag off: no brief box and no extra scripts');

  // ── Default for people (2026-12-24): no bar over the canvas, no FrameUp
  // Assistant; ⌘K "Design from brief" opens the same panel.
  await open('instagram', '?briefstrip=off');
  expect(await waitFor('Boolean(window.FrameUpBrief) && Boolean(window.FrameUpBriefCore)', 8000), 'no strip: the brief still loads');
  expect(await evaluate(`!document.querySelector('.fu-brief') && !document.querySelector('.fu-brief__launch') && !/Ask FrameUp/.test(document.body.innerText) && !window.FrameUpAssistant && !document.documentElement.dataset.assistant && ![...document.querySelectorAll('script[src], link[href]')].some(n => /frameup-assistant/.test(n.src || n.href))`), 'no strip: no bar, no Ask FrameUp, no assistant files');
  expect(await evaluate(`(() => { const s = document.querySelector('.canvas-stack'); const first = s?.firstElementChild; const r = first?.getBoundingClientRect(); return Boolean(s) && !first?.classList.contains('fu-brief') && r && r.height > 0 && Math.abs(r.top - s.getBoundingClientRect().top) <= 1; })()`), 'no strip: the canvas starts at the top of its column (no gap)');
  await evaluate(`window.FrameUpShell.openPalette(), true`);
  await sleep(200);
  await evaluate(`(() => { const i = document.querySelector('.es-palette input'); i.value = 'brief'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(200);
  expect(await evaluate(`(() => { const items = [...document.querySelectorAll('.es-palette .es-menu__item')]; return items.some(i => /Design from brief/.test(i.textContent)) && !items.some(i => /Ask FrameUp/.test(i.textContent)); })()`), 'no strip: ⌘K lists "Design from brief", not "Ask FrameUp"');
  await evaluate(`(() => { const item = [...document.querySelectorAll('.es-palette .es-menu__item')].find(i => /Design from brief/.test(i.textContent)); item?.click(); return true; })()`);
  expect(await waitFor(`!document.getElementById('fu-brief-dock').hidden && document.activeElement?.id === 'fu-brief-input'`, 4000), 'no strip: ⌘K opens the brief panel with the box focused');
  await evaluate(`(document.querySelector('.fu-brief-dock [data-brief="close"]').click(), true)`);
  expect(await waitFor(`document.getElementById('fu-brief-dock').hidden`, 3000), 'no strip: the panel closes from its own X');
  expect(await evaluate(`document.activeElement && document.activeElement !== document.body && !document.getElementById('fu-brief-dock').contains(document.activeElement)`), 'no strip: closing the panel keeps keyboard focus in the page (not <body>)');
  // Phones and tablets have no ⌘K: "Design from brief" is first in the More
  // sheet, opened by tapping (not FrameUpBrief.focus()), in both editors.
  for (const ws of ['instagram', 'newsletter']) {
    await setSize(375);
    await open(ws, '?briefstrip=off');
    await waitFor('Boolean(window.FrameUpBrief) && Boolean(document.querySelector(\'[data-mobile-editor-trigger="more"]\'))', 8000);
    await sleep(300);
    await evaluate(`(document.querySelector('[data-mobile-editor-trigger="more"]').click(), true)`);
expect(await waitFor(`(() => { const b = document.querySelector('[data-brief-mobile]'); const r = b?.getBoundingClientRect(); return Boolean(r && r.width > 0 && r.height >= 44 && r.bottom <= innerHeight && /Design from brief/.test(b.textContent)); })()`, 4000), `no strip 375 ${ws}: More lists a visible "Design from brief"`);
    expect(await evaluate(`document.querySelector('[data-mobile-editor-more-actions] > button')?.dataset.briefMobile === 'open'`), `no strip 375 ${ws}: "Design from brief" is first in More`);
    await evaluate(`(document.querySelector('[data-brief-mobile]').click(), true)`);
    expect(await waitFor(`!document.getElementById('fu-brief-dock').hidden && !document.body.classList.contains('is-mobile-sheet-open') && document.activeElement?.id === 'fu-brief-input'`, 4000), `no strip 375 ${ws}: tapping it opens the brief panel, box focused, More sheet shut`);
    await sleep(600);
    expect(await evaluate(`(() => { const c = document.getElementById('preview')?.getBoundingClientRect(); const top = document.querySelector('.mobile-editor-topbar')?.getBoundingClientRect().bottom || 56; const d = document.getElementById('fu-brief-dock').getBoundingClientRect(); return Boolean(c && c.top >= top - 1 && c.top <= top + 40 && c.bottom <= d.top); })()`), `no strip 375 ${ws}: the canvas sits under the top bar, above the panel`);
    await evaluate(`(document.querySelector('.fu-brief-dock [data-brief="close"]').focus(), document.querySelector('.fu-brief-dock [data-brief="close"]').click(), true)`);
    expect(await waitFor(`document.getElementById('fu-brief-dock').hidden && document.activeElement?.dataset?.mobileEditorTrigger === 'more'`, 3000), `no strip 375 ${ws}: closing returns focus to More`);
  }
  await setSize(1440);

  // ── Idle.
  await open('instagram');
  expect(await waitFor(`Boolean(document.querySelector('.canvas-stack > .fu-brief:first-child'))`, 8000), 'idle: the brief box sits at the top of the canvas column');
  expect(await evaluate(`document.getElementById('fu-brief-input').placeholder.startsWith('What should we make?')`), 'idle: placeholder "What should we make?…"');
  // P1 regression: the box is there from the first layout, so it never pushes the canvas down.
  const shiftOn = await evaluate('window.__canvasShift || 0');
  if (process.env.BRIEF_DEBUG) console.log('DEBUG shift', shiftOff, shiftOn);
  expect(shiftOn <= shiftOff + 4, `idle: the canvas does not move when the box mounts (shift ${Math.round(shiftOn)}px with the box, ${Math.round(shiftOff)}px without)`);
  await sweep('idle');

  const canvasIdle = await canvasBox();
  // ⌘K lists it.
  await evaluate(`window.FrameUpShell.openPalette(), true`);
  await sleep(200);
  await evaluate(`(() => { const i = document.querySelector('.es-palette input'); i.value = 'brief'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(200);
  expect(await evaluate(`[...document.querySelectorAll('.es-palette .es-menu__item')].some(i => /Design from brief/.test(i.textContent))`), '⌘K: "Design from brief" is listed');
  await evaluate(`(() => { const item = [...document.querySelectorAll('.es-palette .es-menu__item')].find(i => /Design from brief/.test(i.textContent)); item?.click(); return true; })()`);
  await sleep(200);
  expect(await evaluate(`document.activeElement?.id === 'fu-brief-input'`), '⌘K: "Design from brief" focuses the brief box');
  expect(await evaluate(`!document.querySelector('.fu-brief-dock').hidden && document.querySelector('.fu-brief__launch').getAttribute('aria-expanded') === 'true'`), '⌘K: the brief panel is open');
  expect(await canvasBox() === canvasIdle, `panel open: the canvas does not move (${canvasIdle} -> ${await canvasBox()})`);

  // Something on the canvas first, so Undo has a design to return to.
  await evaluate(`(() => { const t = document.getElementById('pill-text'); t.value = 'OLD HEADLINE'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(1300);
  expect(await evaluate(`JSON.stringify(state.lines) === '["OLD HEADLINE"]'`), 'setup: the old design is on the canvas');

  // ── Edit with AI on a design not made from a brief (the strip's entry).
  await evaluate(`document.querySelector('.fu-brief-dock [data-brief="close"]').click(), true`);
  await sleep(200);
  expect(await waitFor(`!document.querySelector('.fu-brief__edit-launch').hidden`, 4000), 'canvas edit: the strip shows "Edit with AI" for a design on the canvas');
  await sweep('canvas-strip', { widths: [1440, 375] });
  await evaluate(`document.querySelector('.fu-brief__edit-launch').click(), true`);
  expect(await waitFor(`!document.querySelector('.fu-brief__edit').hidden && document.querySelector('.fu-brief__opts').hidden && document.querySelector('.fu-brief__composer').hidden`, 4000), 'canvas edit: the panel opens on the edit box, no options, no composer');
  expect(await evaluate(`window.FrameUpBrief.session()?.fromCanvas === true && window.FrameUpBrief.session().options[0].template === 'cover'`), 'canvas edit: the design on the canvas is read as a Cover');
  calls = [];
  // A short headline already prints at the full pill size: said plainly, nothing changes.
  await evaluate(`window.FrameUpBriefEdit.run('make the headline bigger'), true`);
  expect(await waitFor(`/already at the biggest/.test(document.querySelector('.fu-brief__edit-status').textContent)`, 6000) && await evaluate(`JSON.stringify(state.lines) === '["OLD HEADLINE"]'`), 'canvas edit: "bigger headline" on a full-size headline says so and changes nothing');
  const photoBefore = await evaluate(`state.photo ? state.photo.src : ''`);
  await evaluate(`window.FrameUpBriefEdit.run('move the text to the top'), true`);
  expect(await waitFor(`state.textBlockY != null && state.textBlockY < 300 && document.querySelectorAll('.fu-brief__edit-item').length === 1`, 6000), 'canvas edit: "move the text to the top" moves the text, one edit listed');
  expect(await evaluate(`JSON.stringify(state.lines) === '["OLD HEADLINE"]' && (state.photo ? state.photo.src : '') === ${JSON.stringify(photoBefore)}`), 'canvas edit: in place: the words and the photo slot are as they were');
  expect(!calls.some(c => c.mode === 'edit'), 'canvas edit: a simple ask needs no server call');
  await sweep('canvas-edit', { widths: [1440, 1024, 375] });
  await evaluate(`document.querySelector('.fu-brief__edit-undo').click(), true`);
  expect(await waitFor(`(state.textBlockY == null || state.textBlockY > 600) && !document.querySelector('.fu-brief__edit-undo')`, 6000), 'canvas edit: Undo puts the text back and empties the list');
  await evaluate(`document.querySelector('.fu-brief-dock [data-brief="close"]').click(), true`);
  await sleep(200);
  await evaluate(`window.FrameUpBrief.focus(), true`);
  await sleep(200);

  // ── Working (slow server: the steps show), then ready.
  mode = 'slow';
  calls = [];
  await typeBrief('LeBron James drops 41 points, 12 assists and 9 rebounds as the Lakers beat the Suns 120-112');
  const t0 = Date.now();
  const canvasBefore = await canvasBox();
  await submit();
  expect(await waitFor(`!document.querySelector('.fu-brief__progress').hidden`, 2000), 'working: the progress line shows');
  expect(await evaluate(`document.querySelector('.fu-brief__steps li[data-state="now"]')?.getAttribute('aria-current') === 'step' && !document.querySelector('.fu-brief__sent').hidden && /LeBron James drops 41/.test(document.querySelector('.fu-brief__sent-text').textContent)`), 'working: the steps show and the brief you sent is above them');
  expect((await canvasBox()).split(',')[0] === canvasBefore.split(',')[0], 'working: the canvas does not move');
  await sleep(300);
  await sweep('working', { widths: [1440, 375] });
  expect(await waitFor(resultShown, 20000), 'ready: the result panel shows');
  expect((await canvasBox()).split(',')[0] === canvasBefore.split(',')[0], 'ready: the canvas does not move');
  expect(await evaluate(`/Player Stat Line/.test(document.querySelector('.fu-brief__launch').textContent) && /Option 1 of 3/.test(document.querySelector('.fu-brief__launch').textContent)`), 'ready: the strip names the template and the option');
  expect(await evaluate(`[...document.querySelectorAll('.fu-brief__act')].filter(b => !b.hidden).every(b => b.querySelector('.fu-brief__act-text')?.textContent.trim())`), 'ready: every action has a text label');
  // Panel UX (owner, 2026-12-05): the result first, one Export (the editor's own row), no "Ready" heading, at most two notes.
  expect(await evaluate(`!document.querySelector('.fu-brief-dock [data-brief="export"]') && !/Ready/.test(document.querySelector('.fu-brief__result').textContent)`), 'ready: no second Export in the panel and no "Ready" heading');
  expect(await evaluate(`(() => { const r = document.querySelector('.fu-brief__result'); const alts = document.querySelector('.fu-brief__alts'); const sent = document.querySelector('.fu-brief__sent'); return alts.getBoundingClientRect().top < document.querySelector('.fu-brief__edit').getBoundingClientRect().top && sent.getBoundingClientRect().top > r.getBoundingClientRect().top; })()`), 'ready: alternatives first, then Edit with AI, the brief under the result');
  expect(await evaluate(`/Alternatives/.test(document.querySelector('#fu-brief-opts-label').textContent) && !/Options/.test(document.querySelector('.fu-brief__launch-cta').textContent + document.querySelector('.fu-brief__result').textContent)`), 'ready: "Alternatives" names the variants; "Options" is not used');
  const readyMs = Number(await evaluate(`document.querySelector('.fu-brief').dataset.readyMs || 0`));
  expect(readyMs > 0 && readyMs < 8000, `ready in under 8 s (took ${readyMs} ms with a 2.5 s server)`);
  expect(calls[0]?.mode === 'design' && calls[0]?.workspace === 'instagram' && /LeBron/.test(calls[0]?.brief || ''), 'request: mode design, workspace, brief');
  await debug(`JSON.stringify({ t: state.postType, d: state.playerStatLineData, s: window.FrameUpBrief.session()?.current, f: window.FrameUpBrief.session()?.fixed, l: window.FrameUpBrief.session()?.left })`);
  expect(await evaluate(`state.postType === 'player-stat-line' && state.playerStatLineData.lastName === 'JAMES' && state.playerStatLineData.stats[0].value === '41'`), 'ready: the best option (Player Stat Line) is in the editor');
  expect(await evaluate(`document.querySelectorAll('.fu-brief__opt').length === 3 && document.querySelector('.fu-brief__opt[aria-checked="true"]')?.dataset.option === '0' && /Best match/.test(document.querySelector('.fu-brief__opt').textContent)`), 'ready: three options, best first and selected');
  expect(await waitFor(`[...document.querySelectorAll('.fu-brief__thumb')].every(img => img.getAttribute('src') && img.naturalWidth > 0)`, 25000), 'ready: all three thumbnails render (the hidden renderer)');
  // The picked alternative's name is on its preview; the line under the previews says why (not the name again).
  expect(await evaluate(`/Player Stat Line/.test(document.querySelector('.fu-brief__opt[aria-checked="true"]').textContent) && /Three stats/.test(document.querySelector('.fu-brief__why').textContent) && !/Player Stat Line/.test(document.querySelector('.fu-brief__why').textContent)`), 'ready: the picked alternative is named on its preview, its one-line reason under the previews');
  expect(await evaluate(`Boolean(state.photo) && /LeBron/.test(state.photoName)`), 'ready: the checked ES photo is on the design');
  let rows = await queued();
  expect(rows.some(r => r.action === 'brief-design' && r.meta.template === 'player-stat-line' && r.meta.ws === 'instagram' && r.meta.rank === 0), 'learning: a brief-design row is queued on open');
  await sweep('result');

  // One undo step.
  await evaluate(`document.querySelector('[data-history="undo"]').click(), true`);
  await sleep(700);
  expect(await evaluate(`state.postType === 'cover' && JSON.stringify(state.lines) === '["OLD HEADLINE"]'`), 'undo: ONE step returns to the old design');
  await evaluate(`document.querySelector('[data-history="redo"]').click(), true`);
  await sleep(700);
  expect(await evaluate(`state.postType === 'player-stat-line'`), 'redo: the brief design comes back');

  // Try another template (the next option: Cover).
  await evaluate(`document.querySelector('[data-brief="another"]').click(), true`);
  expect(await waitFor(`state.postType === 'cover' && JSON.stringify(state.lines) === '["LeBron James","Drops 41","On The Suns"]'`, 8000), 'try another: the Cover option opens');
  await waitFor(idle, 8000);
  expect(await evaluate(`document.querySelector('.fu-brief__opt[aria-checked="true"]')?.dataset.option === '1'`), 'try another: its thumbnail is selected');
  expect(await evaluate(`[...document.querySelectorAll('.fu-brief__note')].some(n => /6 words/.test(n.textContent) && !n.hidden)`), 'notes: the option warning shows as a small note');
  expect(await evaluate(`[...document.querySelectorAll('.fu-brief__note')].filter(n => !n.hidden).length <= 2`), 'notes: at most two show');

  // Rewrite: shorter.
  await evaluate(`document.querySelector('[data-brief="rewrite"]').click(), true`);
  expect(await evaluate(`!document.querySelector('.fu-brief__menu').hidden && document.activeElement?.dataset.how === 'shorter'`), 'rewrite: the menu opens with focus on Shorter');
  await sweep('rewrite-menu', { widths: [1440] });
  await evaluate(`document.querySelector('[data-how="shorter"]').click(), true`);
  expect(await waitFor(`JSON.stringify(state.lines) === '["LeBron 41","Vs Suns"]'`, 8000), 'rewrite: the shorter text is on the design');
  await waitFor(idle, 8000);
  expect(calls.some(c => c.mode === 'rewrite' && c.how === 'shorter' && c.option?.template === 'cover'), 'rewrite: sends the option and how');
  // Rewrite: punchier with no new version (live QA: the 422 showed nothing).
  await evaluate(`document.querySelector('[data-brief="rewrite"]').click(), true`);
  await evaluate(`document.querySelector('[data-how="punchier"]').click(), true`);
  expect(await waitFor(`/No punchier version this time/.test(document.querySelector('.fu-brief__note--act')?.textContent || '') && Boolean(document.querySelector('.fu-brief__note--act [data-how="shorter"]')) && Boolean(document.querySelector('.fu-brief__note--act [data-how="formal"]'))`, 6000), 'rewrite: "no punchier version" says so in the panel and offers Shorter and More formal');
  await waitFor(idle, 6000);
  await sweep('rewrite-same', { widths: [1440, 375] });
  calls = [];
  await evaluate(`document.querySelector('.fu-brief__note--act [data-how="shorter"]').click(), true`);
  expect(await waitFor(`!document.querySelector('.fu-brief__note--act')`, 8000) && calls.some(c => c.mode === 'rewrite' && c.how === 'shorter'), 'rewrite: one click on Shorter runs it and the note goes');
  await waitFor(idle, 8000);

  // Swap photo.
  const before = await evaluate(`state.photo?.src || ''`);
  await evaluate(`document.querySelector('[data-brief="swap"]').click(), true`);
  expect(await waitFor(`(state.photo?.src || '') !== ${JSON.stringify(before)} && /lebron-2/.test(state.photo?.src || '')`, 6000), 'swap photo: the next checked photo');
  await waitFor(idle, 8000);

  // ── Edit with AI on the brief design (the Cover with the rewritten text).
  expect(await waitFor(`!document.querySelector('.fu-brief__edit').hidden && document.querySelectorAll('.fu-brief__chip-btn').length >= 3`, 4000), 'edit: the box shows under the design with suggestion chips');
  expect(await evaluate(`[...document.querySelectorAll('.fu-brief__chip-btn')].some(b => /Bigger headline/.test(b.textContent))`), 'edit: the Cover suggests "Bigger headline"');
  calls = [];
  // A simple ask: done in the page, no server call.
  await evaluate(`(() => { const i = document.getElementById('fu-brief-edit-input'); i.value = 'move the text to the top'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);
  expect(await waitFor(`state.textBlockY != null && state.textBlockY < 300 && document.querySelectorAll('.fu-brief__edit-item').length === 1`, 6000), 'edit: "move the text to the top" moves the pills up, one edit listed');
  expect(!calls.some(c => c.mode === 'edit'), 'edit: the simple ask made no server call');
  expect(await evaluate(`JSON.stringify(state.lines) === '["LeBron 41","Vs Suns"]'`), 'edit: a position change never touches the words');
  // An AI ask: the design goes to the server, the patch comes back.
  await evaluate(`window.FrameUpBriefEdit.run('shorten the headline'), true`);
  expect(await waitFor(`JSON.stringify(state.lines) === '["LeBron 41"]'`, 8000), 'edit: "shorten the headline" applies the server patch');
  const editCall = calls.find(c => c.mode === 'edit');
  expect(editCall && editCall.design?.template === 'cover' && editCall.instruction === 'shorten the headline' && editCall.workspace === 'instagram' && /LeBron/.test(editCall.brief) && !String(JSON.stringify(editCall.design)).includes('data:image'), 'edit: the request carries the design (no photo data), the instruction and the brief');
  await waitFor(`document.querySelectorAll('.fu-brief__edit-item').length === 2`, 4000);
  expect(await evaluate(`state.textBlockY != null && state.textBlockY < 300`), 'edit: the earlier position edit stays on');
  // The copy rule in the page: a style ask may never reword.
  await evaluate(`window.FrameUpBriefEdit.run('make it pop'), true`);
  expect(await waitFor(`/would change your words/.test(document.querySelector('.fu-brief__edit-status').textContent)`, 6000), 'copy rule: a patch that rewords on a style ask is refused, with a plain message');
  expect(await evaluate(`JSON.stringify(state.lines) === '["LeBron 41"]' && document.querySelectorAll('.fu-brief__edit-item').length === 2`), 'copy rule: the words are untouched and nothing is listed');
  await sweep('edit', { widths: [1440, 1024, 375] });
  // Undo the newest edit (the shorter headline): the text comes back, the position stays.
  await evaluate(`document.querySelector('.fu-brief__edit-item .fu-brief__edit-undo').click(), true`);
  expect(await waitFor(`JSON.stringify(state.lines) === '["LeBron 41","Vs Suns"]' && document.querySelectorAll('.fu-brief__edit-item').length === 1`, 6000), 'undo: the newest edit is undone (the headline is back)');
  expect(await evaluate(`state.textBlockY != null && state.textBlockY < 300`), 'undo: the older edit stays');
  // Undo the older one too.
  await evaluate(`document.querySelector('.fu-brief__edit-item .fu-brief__edit-undo').click(), true`);
  expect(await waitFor(`!document.querySelector('.fu-brief__edit-item') && (state.textBlockY == null || state.textBlockY > 600)`, 6000), 'undo: the position edit is undone too');
  // An offer: the template that can hold it, one click.
  await evaluate(`window.FrameUpBriefEdit.run('add the final score'), true`);
  expect(await waitFor(`!document.querySelector('.fu-brief__edit-offer').hidden && /Team Record/.test(document.querySelector('.fu-brief__edit-offer').textContent)`, 6000), 'offer: "can\'t hold it, switch?" shows with a button');
  await evaluate(`document.querySelector('[data-edit="offer"]').click(), true`);
  expect(await waitFor(`state.postType === 'team-record' && state.teamRecordData.record === '120-112'`, 8000), 'offer: one click switches the template');
  await waitFor(idle, 8000);
  await evaluate(`document.querySelector('.fu-brief__edit-item .fu-brief__edit-undo').click(), true`);
  expect(await waitFor(`state.postType === 'cover' && JSON.stringify(state.lines) === '["LeBron 41","Vs Suns"]'`, 8000), 'offer: Undo goes back to the Cover');
  await waitFor(idle, 8000);

  // Pick option 3 by its thumbnail.
  await evaluate(`document.querySelector('.fu-brief__opt[data-option="2"]').click(), true`);
  expect(await waitFor(`state.postType === 'team-record' && state.teamRecordData.record === '120-112'`, 8000), 'pick: the third option opens');
  await waitFor(idle, 8000);

  // Export (the editor's own Export row, above the panel): the learning row and the export record.
  await evaluate(`window.downloadImage(), true`);
  await sleep(1500);
  rows = await queued();
  const exportRow = rows.find(r => r.action === 'brief-export');
  expect(exportRow && exportRow.meta.template === 'team-record' && exportRow.meta.kept === true, `export: a brief-export row, kept unchanged (${JSON.stringify(exportRow?.meta || null)})`);
  expect(rows.filter(r => r.action === 'brief-export').length === 1, 'export: one learning row per export');
  expect(await evaluate(`(() => { const list = JSON.parse(localStorage.getItem(window.ESDashboardData.DESIGNS_KEY) || '[]'); const g = list[0]?.metadata?.generated; return g?.source === 'brief' && g.template === 'team-record' && g.kept === true; })()`), 'export: the export record says it came from a brief');
  // An edit, then a second export: changed.
  await evaluate(`(() => { state.teamRecordData = { ...state.teamRecordData, subline: 'BIG WIN' }; render(); return true; })()`);
  await sleep(4500);
  await evaluate(`window.downloadImage(), true`);
  await sleep(1500);
  rows = await queued();
  const second = rows.filter(r => r.action === 'brief-export')[1];
  expect(second && second.meta.kept === false && second.meta.changed >= 1, `export after an edit: kept false (${JSON.stringify(second?.meta || null)})`);

  // Escape closes the panel; the design stays.
  await evaluate(`document.getElementById('fu-brief-input').focus(), document.getElementById('fu-brief-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true`);
  await sleep(200);
  expect(await evaluate(`document.querySelector('.fu-brief__panel').hidden && state.postType === 'team-record'`), 'Escape closes the panel and keeps the design');
  await evaluate(`document.querySelector('.fu-brief__launch').click(), true`);
  await sleep(200);
  expect(await evaluate(`!document.querySelector('.fu-brief-dock').hidden && !document.querySelector('.fu-brief__result').hidden && document.querySelector('.fu-brief__launch').getAttribute('aria-expanded') === 'true'`), 'the strip reopens the panel on the result');
  await evaluate(`(() => { const x = document.querySelector('.fu-brief-dock [data-brief="close"]'); x.focus(); x.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
  await sleep(200);
  expect(await evaluate(`document.querySelector('.fu-brief-dock').hidden && document.activeElement?.classList.contains('fu-brief__launch')`), 'keyboard: Escape closes the panel and focus returns to the strip');

  // ── An X post brief: the tweet card from the link, no sample numbers.
  mode = 'tweet';
  await typeBrief('LeBron reacts https://x.com/espn/status/1234567890');
  await submit();
  expect(await waitFor(resultShown, 15000), 'tweet: ready');
  expect(await evaluate(`state.postType === 'twitter-quote' && state.tweetQuote.text === ${JSON.stringify(TWEET.text)} && state.tweetQuote.headline === 'LeBron Goes Off' && state.tweetQuote.metrics === ''`), 'tweet: the card shows the linked post and the headline, never sample metrics');

  // ── A brief that needs the live web check: its steps say so.
  mode = 'slow';
  await typeBrief('make a listicle of 7 people top 7 nfl players currently');
  await submit();
  expect(await waitFor(`/Checking the web for current facts/.test(document.querySelector('.fu-brief__steps')?.textContent || '')`, 2000), 'research brief: the steps say the web is being checked');
  expect(await waitFor(resultShown, 15000), 'research brief: ready');
  await typeBrief('LeBron James drops 41 points');
  await submit();
  expect(await waitFor(`/Picking a template/.test(document.querySelector('.fu-brief__steps')?.textContent || '')`, 2000), 'plain brief: the usual steps come back');
  expect(await waitFor(resultShown, 15000), 'plain brief: ready');

  // ── A Google Doc carousel brief: slide 1 gets the options, slides 2-3 theirs.
  mode = 'carousel';
  // An earlier draft left slides 4-5 filled (QA 2026-11-30: they stayed after a 3-slide brief).
  await evaluate(`(() => { switchInstagramSlide(3); const t = document.getElementById('pill-text'); t.value = 'OLD SLIDE FOUR'; t.dispatchEvent(new Event('input', { bubbles: true })); flushPendingTextChange(); switchInstagramSlide(4); switchInstagramPostType('asap-template-1'); return true; })()`);
  await sleep(300);
  await evaluate(`switchInstagramSlide(2), true`);
  await typeBrief('SLIDE 1 - AZZI WENT FROM BEING AN ONLY CHILD TO HAVING TWO BROTHERS\n• When Azzi was a toddler, she was adopted by Tim Fudd.\n• Tim and Katie brought two boys into their family.\nSLIDE 2 - THE BROTHERS ARE HER BIGGEST FANS\n• They travel to her games.\n• Courtside for the title.\nSLIDE 3 - IN HER OWN WORDS\n"They are the reason I play," Azzi Fudd said.');
  await submit();
  expect(await waitFor(resultShown, 15000), 'carousel: ready');
  expect(await waitFor(`activeInstagramSlide === 0 && state.postType === 'asap-template-1'`, 8000), 'carousel: back on slide 1, the bullet card');
  // Owner, 2026-11-29: the full bullets, never cut, all inside the card.
  await evaluate(`render(), true`);
  expect(await evaluate(`state.asapTemplate1Data.rows.filter(r => r.text).map(r => r.text.length).join(',') === '92,86,87,111'`), 'bullet card: the four bullets are stored whole (no 90-char cut)');
  const fit = await evaluate(`JSON.stringify(window.FrameUpEditorBridge.asapTemplate1LastFit)`);
  if (SHOTS) { const png = await evaluate(`document.getElementById('preview').toDataURL('image/png')`); fs.writeFileSync(path.join(SHOTS, 'bullet-card-azzi.png'), Buffer.from(String(png).split(',')[1] || '', 'base64')); }
  expect(fit && !JSON.parse(fit).overflow && JSON.parse(fit).rows.length === 4 && JSON.parse(fit).rows.some(n => n > 1), `bullet card: every row fits inside the card, long ones wrap (${fit})`);
  expect(await evaluate(`instagramSlideStates[1].postType === 'asap-template-1' && instagramSlideStates[1].asapTemplate1Data.title === 'The Brothers Are Her Biggest Fans'`), 'carousel: slide 2 is its bullet card with its own title');
  expect(await evaluate(`instagramSlideStates[2].postType === 'quote'`), 'carousel: slide 3 is the quote');
  expect(await evaluate(`/Slides 2-3 of the carousel/.test(document.querySelector('.fu-brief-dock').textContent)`), 'carousel: the panel says slides 2-3 were filled');
  expect(await evaluate(`instagramSlideIsBlank(instagramSlideStates[3]) && instagramSlideIsBlank(instagramSlideStates[4])`), 'carousel: the stale slides 4-5 are emptied');
  expect(await evaluate(`/Slides 4-5 still held an earlier design/.test(document.querySelector('.fu-brief__note--act')?.textContent || '') && Boolean(document.querySelector('[data-brief-note="putback"]'))`), 'carousel: the panel says so, with "Put them back"');
  await sweep('stale-slides', { widths: [1440, 375] });
  await evaluate(`document.querySelector('[data-brief-note="putback"]').click(), true`);
  expect(await waitFor(`instagramSlideStates[3].lines[0] === 'OLD SLIDE FOUR' && instagramSlideStates[4].postType === 'asap-template-1' && activeInstagramSlide === 0`, 6000), 'carousel: "Put them back" restores slides 4-5 and returns to slide 1');
  expect(await waitFor(`/earlier slides are back/.test(document.querySelector('.fu-brief__note--act')?.textContent || '')`, 3000), 'carousel: the note confirms it');
  // The slide strip: every slide of the brief, slide 1 open; a click opens a slide.
  expect(await evaluate(`(() => { const s = [...document.querySelectorAll('.fu-brief__slide')]; return !document.querySelector('.fu-brief__slides').hidden && s.length === 3 && s[0].getAttribute('aria-current') === 'true' && /Slide 2 of 3/.test(s[1].getAttribute('aria-label')); })()`), 'slide strip: three slides, slide 1 open');
  expect(await waitFor(`[...document.querySelectorAll('.fu-brief__slide-img')].every(i => i.getAttribute('src') && i.naturalWidth > 0)`, 20000), 'slide strip: every slide has a preview');
  expect(await evaluate(`/3 slides/.test(document.querySelector('.fu-brief__launch').textContent) && /slide 1/i.test(document.querySelector('#fu-brief-opts-label').textContent)`), 'slide strip: the strip says 3 slides; the alternatives are slide 1\'s');
  await evaluate(`document.querySelector('.fu-brief__slide[data-slide="2"]').click(), true`);
  expect(await waitFor(`activeInstagramSlide === 2 && document.querySelector('.fu-brief__slide[data-slide="2"]').getAttribute('aria-current') === 'true'`, 4000), 'slide strip: a click opens that slide');
  // Slide 3 open: slide 1's alternatives fold to one line, Rewrite and Swap photo step aside.
  expect(await evaluate(`document.querySelector('.fu-brief__opts').hidden && !document.querySelector('[data-brief="slide-one"]').hidden && document.querySelector('[data-brief="rewrite"]').closest('.fu-brief__menu-wrap').hidden && /slide 3 only/i.test(document.querySelector('.fu-brief__edit-tip').textContent)`), 'slide strip: on slide 3 the alternatives fold, Rewrite steps aside, Edit with AI says it changes slide 3 only');
  await sweep('slides', { widths: [1440, 1024, 375] });
  // Edit with AI on slide 3 changes slide 3 only: slide 1's option, its preview and the slide itself stay.
  const slideOneBefore = await evaluate(`JSON.stringify({ o: window.FrameUpBrief.session().options[window.FrameUpBrief.session().current], t: window.FrameUpBrief.session().thumbs[window.FrameUpBrief.session().current] || '', s: designSignature(instagramSlideStates[0]) })`);
  calls = [];
  await evaluate(`window.FrameUpBriefEdit.run('tidy the quote lines'), true`);
  expect(await waitFor(`document.querySelectorAll('.fu-brief__edit-item').length === 1 && /^Slide 3:/.test(document.querySelector('.fu-brief__edit-said').textContent) && activeInstagramSlide === 2`, 8000), 'slide edit: the edit is listed as slide 3\'s and slide 3 stays open');
  const slideEditCall = calls.find(c => c.mode === 'edit');
  expect(slideEditCall && slideEditCall.design?.template === 'quote' && slideEditCall.fromCanvas === true && Array.isArray(slideEditCall.options) && !slideEditCall.options.length, 'slide edit: the request carries slide 3\'s design and no slide 1 alternatives');
  expect(await evaluate(`instagramSlideStates[2].postType === 'quote'`), 'slide edit: slide 3 is still the quote');
  expect(await evaluate(`JSON.stringify({ o: window.FrameUpBrief.session().options[window.FrameUpBrief.session().current], t: window.FrameUpBrief.session().thumbs[window.FrameUpBrief.session().current] || '', s: designSignature(instagramSlideStates[0]) })`) === slideOneBefore, 'slide edit: slide 1\'s option, its preview and the slide itself are unchanged');
  await evaluate(`document.querySelector('.fu-brief__edit-undo').click(), true`);
  expect(await waitFor(`!document.querySelector('.fu-brief__edit-item') && activeInstagramSlide === 2 && instagramSlideStates[2].postType === 'quote'`, 6000), 'slide edit: Undo takes it back on slide 3');
  await waitFor(idle, 8000);
  await evaluate(`document.querySelector('.fu-brief__opt[data-option="1"]').click(), true`);
  expect(await waitFor(`activeInstagramSlide === 0 && state.postType === 'cover' && instagramSlideStates[2].postType === 'quote'`, 8000), 'slide strip: picking an alternative goes back to slide 1 and leaves slide 3 as it was');
  await waitFor(idle, 8000);

  // ── A doc with two posts: the post picker, and choosing one runs it again.
  mode = 'posts';
  calls = [];
  await typeBrief('POST 1\nThe comeback\nPOST 2\nThe final score');
  await submit();
  expect(await waitFor(resultShown, 15000), 'posts: ready');
  expect(await evaluate(`(() => { const p = document.querySelector('.fu-brief__posts'); const o = [...document.querySelectorAll('.fu-brief__post-select option')]; return !p.hidden && o.length === 2 && o[0].textContent === 'Post 1 · The comeback' && o[0].selected; })()`), 'posts: the picker lists both posts, the first chosen');
  await sweep('posts', { widths: [1440, 375] });
  calls = [];
  await evaluate(`(() => { const s = document.querySelector('.fu-brief__post-select'); s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  expect(await waitFor(resultShown + ` && document.querySelector('.fu-brief__post-select').value === '1'`, 15000) && calls[0]?.post === 1 && /POST 2/.test(calls[0]?.brief || ''), 'posts: choosing post 2 runs the same brief again with post: 1');
  // Edit, then Design again: the chosen post stays chosen.
  calls = [];
  await evaluate(`document.querySelector('.fu-brief__sent [data-brief="edit"]').click(), true`);
  await sleep(200);
  await submit();
  expect(await waitFor(resultShown + ` && document.querySelector('.fu-brief__post-select').value === '1'`, 15000) && calls[0]?.post === 1, 'posts: Design again keeps post 2');
  // The one-line brief shows content, not the "POST 1" label.
  expect(await evaluate(`(() => { const lead = document.querySelector('.fu-brief__sent-lead'); return Boolean(lead) && getComputedStyle(lead).display === 'none' && /The comeback/.test(document.querySelector('.fu-brief__sent-text').textContent); })()`), 'posts: the one-line brief starts at its first content line');

  // ── Head-to-Head: each player's verified photo on his side (sidePhotos).
  mode = 'h2h';
  await typeBrief('Mahomes vs Allen this season: Patrick Mahomes 320 YDS, 3 TD, 1 INT, 110 RTG; Josh Allen 290 YDS, 2 TD, 0 INT, 105 RTG');
  await submit();
  expect(await waitFor(resultShown, 15000), 'h2h: ready');
  expect(await waitFor(`state.postType === 'stats-double-ent' && /who=mahomes/.test(state.photo?.src || '') && /who=allen/.test(state.entityPhoto2?.src || '')`, 8000), 'h2h: Mahomes\'s photo in his (top) slot, Allen\'s in the bottom slot');

  // ── Own photo.
  mode = 'ok';
  await evaluate(`(async () => { const svg = ${JSON.stringify(figureSvg({ pose: 'swing', cutout: false }))}; const blob = new Blob([svg], { type: 'image/svg+xml' }); const file = new File([blob], 'my-shot.svg', { type: 'image/svg+xml' }); const dt = new DataTransfer(); dt.items.add(file); const input = document.querySelector('.fu-brief__file'); input.files = dt.files; input.dispatchEvent(new Event('change')); return true; })()`);
  expect(await waitFor(`!document.querySelector('.fu-brief__chip').hidden`, 5000), 'own photo: the chip shows');
  await sweep('own-photo', { widths: [1440, 375] });
  calls = [];
  await typeBrief('LeBron James drops 41 points, 12 assists and 9 rebounds as the Lakers beat the Suns 120-112');
  await submit();
  expect(await waitFor(resultShown, 15000), 'own photo: ready');
  expect(calls[0]?.ownPhoto === true, 'own photo: the request says so');
  expect(await evaluate(`/^data:image\\/jpeg/.test(state.photo?.src || '')`), 'own photo: it is the photo on the design');

  // ── A draft restored underneath the editor ("Open the newer one", a reload):
  // the Content panel's row inputs match the canvas (QA 2026-11-30: the panel
  // kept the template's sample rows while the canvas showed the draft).
  await evaluate(`(async () => {
    switchInstagramSlide(0);
    const A = window.FrameUpAutosave;
    A.assignState(instagramSlideStates[0], { postType: 'asap-template-1', asapTemplate1Data: ESAsapTemplate1.normalizeData({ title: 'Restored draft headline', rows: ['Kicker one', 'Kicker two', 'Kicker three', 'Kicker four', 'Kicker five'].map(text => ({ text })) }) });
    A.resyncEditor();
    await new Promise(r => setTimeout(r, 800));
    return true;
  })()`);
  expect(await evaluate(`state.postType === 'asap-template-1' && [...document.querySelectorAll('[data-asap-template1-row]')].slice(0, 5).map(i => i.value).join('|') === 'Kicker one|Kicker two|Kicker three|Kicker four|Kicker five'`), 'restore: the bullet card rows in the Content panel match the restored draft');
  await evaluate(`(async () => {
    const A = window.FrameUpAutosave;
    const base = ESListicleType2.normalizeListicleData(state.listicleType2Data);
    const data = ESListicleType2.normalizeListicleData({ ...base, title: 'Restored list', rows: base.rows.map((r, i) => ({ ...r, entity: 'Restored player ' + (i + 1) })) });
    A.assignState(instagramSlideStates[0], { postType: 'listicle-type-2', listicleType2Data: data });
    A.resyncEditor();
    await new Promise(r => setTimeout(r, 800));
    return true;
  })()`);
  expect(await evaluate(`(() => { const inputs = [...document.querySelectorAll('[data-listicle-type2-row][data-listicle-type2-key="entity"]')]; return state.postType === 'listicle-type-2' && inputs.length > 0 && inputs.every(i => i.value === state.listicleType2Data.rows[Number(i.dataset.listicleType2Row)].entity) && /Restored player/.test(inputs[0].value); })()`), 'restore: the ranked list rows in the Content panel match the restored draft');

  // ── Free mode.
  mode = 'free';
  await typeBrief('LeBron James is unstoppable');
  await submit();
  expect(await waitFor(resultShown, 15000), 'free mode: ready');
  expect(await evaluate(`[...document.querySelectorAll('.fu-brief__note')].some(n => /without AI/.test(n.textContent)) && document.querySelectorAll('.fu-brief__opt').length === 1`), 'free mode: the note shows, one rules option');
  expect(await evaluate(`document.querySelector('[data-brief="another"]').disabled`), 'free mode: Try another is off with one option');
  await sweep('free');

  // ── Errors (P1 regression): a raw 500 never shows its text; the page
  // designs from the brief's own words instead, with one small note.
  mode = 'error500';
  calls = [];
  await typeBrief('Josh Allen 3 TDs as Bills beat Chiefs 30-21 in a wild Sunday night game at Arrowhead');
  await submit();
  expect(await waitFor(resultShown, 10000), 'error 500: a design opens anyway (rules fill in the page)');
  expect(await evaluate(`!/TypeError|Internal error|undefined/.test(document.body.innerText) && !/TypeError|Internal error/.test(document.querySelector('.fu-brief').textContent)`), 'error 500: no raw error text anywhere on the page');
  expect(await evaluate(`[...document.querySelectorAll('.fu-brief__note')].filter(n => /Filled without AI/.test(n.textContent)).length === 1`), 'error 500: one "Filled without AI" note');
  expect(await evaluate(`state.postType === 'cover' && state.lines[0] === 'Josh Allen 3 TDs as' && document.querySelector('.fu-brief__error').hidden`), 'error 500: the Cover from your words is on the canvas');
  await sweep('fallback', { widths: [1440, 375] });
  rows = await queued();
  expect(rows.some(r => r.action === 'brief-design' && r.meta.engine === 'local'), 'error 500: the learning row says it was filled without AI');
  // Nothing to fill from: one friendly message, shown once.
  mode = 'error500nolocal';
  await typeBrief('Supercalifragilisticexpialidocious');
  await submit();
  expect(await waitFor(`!document.querySelector('.fu-brief__error').hidden`, 8000), 'error 500 with nothing to fill: the error line shows');
  expect(await evaluate(`(() => { const t = document.querySelector('.fu-brief__error-text').textContent; const all = document.body.innerText; return /had a problem/.test(t) && !/TypeError|Internal error/.test(all) && (all.match(/had a problem/g) || []).length === 1; })()`), 'error 500 with nothing to fill: a friendly message, once');
  await sweep('error');
  // Network failure: the same fallback.
  mode = 'ok';
  await send('Network.setBlockedURLs', { urls: [...BLOCKED, '*/api/brief-design*'] });
  await typeBrief('Caitlin Clark is changing the WNBA forever');
  await submit();
  expect(await waitFor(resultShown, 10000) && await evaluate(`[...document.querySelectorAll('.fu-brief__note')].some(n => /Filled without AI/.test(n.textContent))`), 'network failure: filled without AI');
  await send('Network.setBlockedURLs', { urls: BLOCKED });
  // Switched off: the plain message, no fallback.
  mode = 'error503off';
  await typeBrief('Caitlin Clark is changing the WNBA forever');
  await submit();
  expect(await waitFor(`!document.querySelector('.fu-brief__error').hidden && /switched off/.test(document.querySelector('.fu-brief__error-text').textContent)`, 8000), 'switched off: its own message, no fill');
  mode = 'error429';
  await submit();
  expect(await waitFor(`/short break/.test(document.querySelector('.fu-brief__error-text').textContent)`, 8000), 'error 429: the hourly-limit message');
  mode = 'ok';
  await evaluate(`document.querySelector('[data-brief="retry"]').click(), true`);
  expect(await waitFor(resultShown, 15000), 'error: Try again recovers');
  await typeBrief('  ');
  await submit();
  expect(await waitFor(`!document.querySelector('.fu-brief__error').hidden && /few words/.test(document.querySelector('.fu-brief__error-text').textContent)`, 3000), 'empty brief: asks for a few words, no request');

  // ── A 12,000-character brief (the limit): the composer grows, then scrolls inside; the
  // brief you sent is there in full (preview, Show all); Edit brief and Cancel.
  mode = 'ok';
  const LONG = ('LeBron James drops 41 points, 12 assists and 9 rebounds as the Lakers beat the Suns 120-112 on Sunday night. Make it about the numbers, keep the headline short, use the team colours, and swap in the final list once the editors confirm it. ').repeat(60).slice(0, 12000);
  await evaluate(`(document.querySelector('.fu-brief__sent:not([hidden]) [data-brief="edit"]')?.click(), true)`);
  await sleep(150);
  await typeBrief(LONG.slice(0, 2000));
  await sleep(150);
  expect(await evaluate(`document.querySelector('.fu-brief__count').hidden`), 'brief counter: calm, hidden while the brief is far from the limit');
  await typeBrief(LONG);
  await sleep(250);
  expect(await evaluate(`(() => { const i = document.getElementById('fu-brief-input'); const max = parseFloat(getComputedStyle(i).maxHeight); return !document.querySelector('.fu-brief__composer').hidden && i.offsetHeight <= max + 2 && i.offsetHeight > 100 && i.scrollHeight > i.clientHeight; })()`), 'long brief: the composer grows to its max height, then scrolls inside');
  expect(await evaluate(`!document.querySelector('.fu-brief__count').hidden && /12,000 \\/ 12,000/.test(document.querySelector('.fu-brief__count').textContent)`), 'long brief: near the limit the counter shows 12,000 / 12,000');
  await sweep('long-compose', { widths: [1440, 1024, 375] });
  calls = [];
  const canvasLong = await canvasBox();
  await submit();
  expect(await waitFor(resultShown, 15000), 'long brief: ready');
  expect((calls[0]?.brief || '').length >= 11990, 'long brief: the whole brief is sent');
  expect((await canvasBox()).split(',')[0] === canvasLong.split(',')[0], 'long brief: the canvas does not move');
  await sleep(200);
  expect(await evaluate(`(() => { const t = document.querySelector('.fu-brief__sent-text'); return !document.querySelector('.fu-brief__sent').hidden && t.textContent.length >= 11990 && t.clientHeight < t.scrollHeight && !document.querySelector('[data-brief="more"]').hidden; })()`), 'long brief: the brief you sent is previewed, with Show all');
  await evaluate(`document.querySelector('[data-brief="more"]').click(), true`);
  await sleep(200);
  expect(await evaluate(`(() => { const t = document.querySelector('.fu-brief__sent-text'); return t.scrollHeight <= t.clientHeight + 1 && document.querySelector('[data-brief="more"]').getAttribute('aria-expanded') === 'true'; })()`), 'long brief: Show all shows all of it');
  await sweep('long-result', { widths: [1440, 1024, 375] });
  await evaluate(`document.querySelector('.fu-brief__sent [data-brief="edit"]').click(), true`);
  await sleep(200);
  expect(await evaluate(`!document.querySelector('.fu-brief__composer').hidden && document.activeElement?.id === 'fu-brief-input' && document.getElementById('fu-brief-input').value.length >= 11990 && !document.querySelector('[data-brief="discard"]').hidden && /Design again/.test(document.querySelector('[data-brief="go"]').textContent)`), 'long brief: Edit brief opens the composer with the brief, focused, Cancel and Design again');
  await evaluate(`document.querySelector('[data-brief="discard"]').click(), true`);
  await sleep(150);
  expect(await evaluate(`document.querySelector('.fu-brief__composer').hidden && !document.querySelector('.fu-brief__sent').hidden && !document.querySelector('.fu-brief__result').hidden`), 'long brief: Cancel puts the sent brief and the result back');

  // ── Newsletter (R2).
  mode = 'ok';
  await open('newsletter');
  expect(await waitFor(`Boolean(document.querySelector('.canvas-stack > .fu-brief:first-child'))`, 8000), 'newsletter: the brief box sits above the canvas');
  await sweep('nl-idle');
  await evaluate(`(() => { const s = document.getElementById('newsletter-asset-select'); s.value = 'section-header'; s.dispatchEvent(new Event('change', { bubbles: true })); const t = document.getElementById('pill-text'); t.value = 'OLD SECTION'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(1300);
  calls = [];
  await typeBrief('Top Lakers stories this week as LeBron James scores 41');
  await submit();
  expect(await waitFor(resultShown, 15000), 'newsletter: ready');
  expect(calls[0]?.workspace === 'newsletter', 'newsletter: the request names the editor');
  expect(await evaluate(`activeNewsletterAsset === 'tag-fi' && JSON.stringify(state.lines) === '["NBA"]' && Boolean(state.photo)`), 'newsletter: the Tag FI opens with its tag and the checked photo');
  expect(await waitFor(`[...document.querySelectorAll('.fu-brief__opt')].slice(0, 2).every(b => b.querySelector('img')?.naturalWidth > 0) && Boolean(document.querySelector('.fu-brief__opt.is-html .fu-brief__thumb-html'))`, 25000), 'newsletter: canvas thumbnails render; the HTML list shows its mark');
  await sweep('nl-result');
  await evaluate(`document.querySelector('[data-history="undo"]').click(), true`);
  await sleep(700);
  await debug(`JSON.stringify({ a: activeNewsletterAsset, l: state.lines, na: state.newsletterAsset })`);
  expect(await evaluate(`activeNewsletterAsset === 'section-header' && JSON.stringify(state.lines) === '["OLD SECTION"]'`), 'newsletter undo: ONE step back to the section header');
  await evaluate(`document.querySelector('[data-history="redo"]').click(), true`);
  await sleep(700);
  await evaluate(`document.querySelector('.fu-brief__opt[data-option="1"]').click(), true`);
  await sleep(2500); await debug(`JSON.stringify({ a: activeNewsletterAsset, v: getInfographicTemplate('ig-headline-photo') && getInfographicValues(getInfographicTemplate('ig-headline-photo')), busy: document.querySelector('.fu-brief').className, err: document.querySelector('.es-toast')?.textContent })`);
  expect(await waitFor(`activeNewsletterAsset === 'ig-headline-photo' && getInfographicValues(getInfographicTemplate('ig-headline-photo')).line1 === 'LeBron Drops 41'`, 8000), 'newsletter: the Headline Photo FI fills its fields');
  await waitFor(idle, 8000);
  expect(await evaluate(`Boolean(getInfographicStore(getInfographicTemplate('ig-headline-photo')).photos.photo?.img)`), 'newsletter: the infographic photo slot has the checked photo');
  const before2 = await evaluate(`getInfographicStore(getInfographicTemplate('ig-headline-photo')).photos.photo?.url || ''`);
  await evaluate(`document.querySelector('[data-brief="swap"]').click(), true`);
  expect(await waitFor(`(getInfographicStore(getInfographicTemplate('ig-headline-photo')).photos.photo?.url || '') !== ${JSON.stringify(before2)}`, 6000), 'newsletter: Swap photo changes the infographic photo');
  await waitFor(idle, 8000);
  const oldList = await evaluate(`listBuilderState.items[0].text`);
  await evaluate(`document.querySelector('.fu-brief__opt[data-option="2"]').click(), true`);
  expect(await waitFor(`activeNewsletterAsset === 'list' && listBuilderState.items[0].text === ${JSON.stringify(NL_ITEMS[0].text)} && listBuilderState.items[4].link === ${JSON.stringify(NL_ITEMS[4].url)}`, 8000), 'newsletter: the HTML list fills its five headlines and links');
  await waitFor(idle, 8000);
  await sleep(400);
  expect(await evaluate(`(() => { const b = document.querySelector('.fu-brief'); const p = document.getElementById('widget-preview-pane'); return b && b.nextElementSibling === p && b.getBoundingClientRect().height > 0 && b.classList.contains('is-widget'); })()`), 'newsletter: over an HTML widget the box sits above its preview');
  expect(await evaluate(`!document.querySelector('.fu-brief-dock [data-brief="export"]') && Boolean(document.getElementById('widget-copy-btn')) && !document.querySelector('[data-brief="restore"]').hidden`), 'newsletter: the widget is copied from the editor\'s own Copy HTML (no second one in the panel); Restore shows');
  await sweep('nl-widget');
  await evaluate(`document.getElementById('widget-copy-btn').click(), true`);
  await sleep(600);
  rows = await queued();
  expect(rows.some(r => r.action === 'brief-export' && r.meta.template === 'list' && r.meta.ws === 'newsletter'), 'newsletter: copying the widget logs the learning row');
  await evaluate(`document.querySelector('[data-brief="restore"]').click(), true`);
  await sleep(400);
  expect(await evaluate(`listBuilderState.items[0].text === ${JSON.stringify(oldList)} && document.querySelector('[data-list-field="items.0.text"]').value === ${JSON.stringify(oldList)}`), 'newsletter: Restore puts the old widget back');

  // ── YouTube (R3).
  await open('youtube');
  expect(await waitFor(`Boolean(document.querySelector('.canvas-stack > .fu-brief:first-child'))`, 8000), 'youtube: the brief box sits above the canvas');
  await sweep('yt-idle', { widths: [1440, 375] });
  await evaluate(`(() => { const t = document.getElementById('pill-text'); t.value = 'OLD THUMB'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await sleep(1300);
  const startVariation = await evaluate('activeYoutubeVariation');
  await typeBrief('LeBron James drops 41 points as the Lakers beat the Suns');
  await submit();
  expect(await waitFor(resultShown, 15000), 'youtube: ready');
  expect(await evaluate(`activeYoutubeVariation === 'variation-2' && JSON.stringify(state.lines) === '["LeBron Drops 41"]' && Boolean(state.entityPhoto) && Boolean(state.photo) && !state.youtubeQuote`), 'youtube: Player + background with the cut-out and the photo');
  expect(await waitFor(`[...document.querySelectorAll('.fu-brief__thumb')].every(img => img.naturalWidth > 0)`, 25000), 'youtube: three thumbnails');
  await sweep('yt-result');
  await evaluate(`document.querySelector('[data-history="undo"]').click(), true`);
  await sleep(700);
  await debug(`JSON.stringify({ l: state.lines, v: activeYoutubeVariation, sv: Object.keys(youtubeVariationStates).map(k => youtubeVariationStates[k].lines) })`);
  expect(await evaluate(`JSON.stringify(state.lines) === '["OLD THUMB"]' && activeYoutubeVariation === ${JSON.stringify('VAR')}`.replace('VAR', startVariation)), 'youtube undo: ONE step back to the old layout and text');
  expect(await evaluate(`youtubeVariationStates['variation-2'].lines.length === 0`), 'youtube undo: the brief layout is back to how it was');
  await evaluate(`document.querySelector('.fu-brief__opt[data-option="0"]').click(), true`);
  await waitFor(idle, 8000);
  await evaluate(`document.querySelector('.fu-brief__opt[data-option="1"]').click(), true`);
  expect(await waitFor(`state.youtubeQuote === true && JSON.stringify(state.lines) === '["We Got It","Done Tonight"]'`, 8000), 'youtube: the quote thumbnail switches on Quote Mode');
  await waitFor(idle, 8000);
  await evaluate(`document.querySelector('.fu-brief__opt[data-option="2"]').click(), true`);
  expect(await waitFor(`state.youtubeQuote === false && activeYoutubeVariation === 'variation-1' && JSON.stringify(state.lines) === '["Lakers Beat","The Suns"]'`, 8000), 'youtube: One image, Quote Mode off');
  await waitFor(idle, 8000);
  rows = await queued();
  expect(rows.some(r => r.action === 'brief-design' && r.meta.ws === 'youtube' && r.meta.template === 'variation-1'), 'youtube: learning rows');
  expect(Boolean(startVariation), 'youtube: started on a variation');

  const offGrid = [...gridAll];
  console.log(`brief design: ${failures.length} behaviour failure(s), ${uiIssues.length} UI issue(s), ${offGrid.length} off-grid value(s), ${errors.length} console error(s) in ${Math.round((Date.now() - started) / 1000)}s`);
  failures.forEach(f => console.log('FAIL ' + f));
  uiIssues.forEach(f => console.log('UI   ' + f));
  offGrid.forEach(f => console.log('GRID ' + f));
  errors.forEach(f => console.log('ERR  ' + f));
  if (failures.length || uiIssues.length || offGrid.length || errors.length) exitCode = 1;
} catch (error) {
  console.error('brief design: crashed:', error);
  exitCode = 1;
} finally {
  browser.close();
  server.close();
}
process.exit(exitCode);
