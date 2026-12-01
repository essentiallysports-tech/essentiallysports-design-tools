// Reels Studio v4 UI sweep (QA lane, 2026-11-27). Real headless Chrome over
// CDP (scripts/_qa-chrome.mjs: Node's built-in WebSocket, no npm deps). A local
// static server serves the repo; /api/* is stubbed, never the network or AI:
//   plan        a plan v4 from scripts/fixtures/reels4/reference-plans.json
//               (scenario.ref: Breakdown = Dallas, Case File = Rodgers, The
//               Outlier = Kittle, Hot Seat = Ravens). The AI decides the
//               treatment (2026-11-30): the request carries no style or length;
//               the reply carries plan.esStyle 'auto' and, with
//               scenario.treatment, plan.treatment { summary, why, … } (the
//               REELS-AUTO contract); script mode and free / offline use the
//               server's own code plan (AI off), as v3 did;
//   scene-media per beat media in the v4 sourcing shape (kind, motionOk, judged
//               segment) plus clipCount / needsClips; scenario.clips = 'none'
//               answers with no clip anywhere until a "Find clips" request;
//   critique    the critic (pass, or a fail with fixes);
//   revise      Ask AI (a changed hook);
//   feedback    ReelFeedback.log events, recorded (the client is also wrapped).
//
// The journey (Write → Make → Review → Export, 2026-11-30):
//   Write    one script composer (#rm-prompt) with its word count and length,
//            sources, voice, Make my reel (#rm-make); "Need an idea?" opens a
//            side drawer (#rm-ideas: stories as sources, ideas, Draft a
//            script); no style cards and no Full / Short toggle.
//   Make     the honest steps (reading, planning, voice, clips, checking);
//            nothing from the last reel shows while a new one is made.
//   Review   "What the AI planned" (#rm-treatment: plan.treatment or the plan's
//            own facts) with Try a different treatment (variant n); the chapter strip (#rm-scenes: [data-chapter] groups of
//            [data-beat] cards, each with a media thumbnail, its module type and
//            its words) with Swap media / Edit / Change module / Ask AI; the
//            "Ready to post" badge (#rm-ready) that needs the motion rule, >= 1
//            clip and a critic pass (the critique call comes first); with no
//            clips it is not ready and offers "Find clips", which sources clips
//            and then lets it pass; a failing critic keeps it from passing.
//   Export   one Export button plus "Also export", Organic / Paid, rights.
//   Learning every Swap / Edit / Change module / Ask AI / export logs a feedback
//            event (swap_media, edit_text, change_module, regenerate, export)
//            with the reel, beat or chapter ids and the style.
// Every state is audited in light and dark (scripts/lib/reels-ui-audit.js).
// Run: node scripts/check-reels-ui.mjs   (skips if Chrome isn't installed)
// Env: REELS_SHOTS=<dir> saves a PNG per state; REELS_ONLY=1440 (or 1440,1024,375) picks widths.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, findChrome, startServer, startChrome, sleep, FAKE_SESSION } from './_qa-chrome.mjs';

const require = createRequire(import.meta.url);
const CHROME = findChrome();
if (!CHROME) { console.log('reels ui: skipped (no Chrome found; set CHROME_PATH)'); process.exit(0); }
if (typeof WebSocket !== 'function') { console.log('reels ui: skipped (needs Node with WebSocket)'); process.exit(0); }
const SHOTS = process.env.REELS_SHOTS || '';
const MEASURE = process.env.REELS_MEASURE || ''; // a JSON path: per-state page scrollHeight vs viewport
const measures = [];
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const WIDTHS = (process.env.REELS_ONLY || '1440,1024').split(',').map(Number);
const STYLE_IDS = ['breakdown', 'casefile', 'outlier', 'hotseat'];

// ─── Fixtures ────────────────────────────────────────────────────────────────
const server_ = require(path.join(ROOT, 'netlify/functions/reel-maker.js'))._test;
const REF = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/reels4/reference-plans.json'), 'utf8'));
const PLAN_FOR = { breakdown: 'dallas-21-point-lead', casefile: 'rodgers-who-should-call', outlier: 'kittle-outlier', hotseat: 'ravens-perfect-cover' };
const clone = o => JSON.parse(JSON.stringify(o));
const allBeats = plan => (plan && Array.isArray(plan.chapters) ? plan.chapters.flatMap(c => (c.beats || []).map(b => ({ ...b, chapterId: c.id }))) : (plan?.beats || []));
// v4 is script-first: the reference structure, with the person's script spread over the beats in
// order, word for word (sentences in contiguous runs; beats past the last sentence are dropped).
// The director's treatment (REELS-AUTO contract): what it planned and why.
const TREATMENT = { summary: 'A contradiction up front, then the three calls that explain it, closing on the win-chance swing.', why: ['The script opens on a lead that was lost, so the hook states the contradiction.', 'The 47% to 57% swing is the payoff, so it closes on a compare chart.'], skin: 'clean', modules: ['compare', 'scoreboard'], elements: ['clip', 'stamp'], pace: 'fast', lengthSec: 88, recipe: 'breakdown', marker: 'numbered', variant: 0, source: 'director' };
function fixturePlan(style, length, script = '') {
  const ref = REF.plans.find(p => p.id === PLAN_FOR[style]) || REF.plans[0];
  const plan = clone(ref.plan);
  // With a treatment (the REELS-AUTO server): plan.esStyle is its closest recipe; without one (an old server): 'auto'.
  plan.style = 'es';
  plan.esStyle = scenario.treatment ? TREATMENT.recipe : 'auto';
  if (scenario.treatment) plan.treatment = clone(TREATMENT);
  if (length === 'short') { plan.chapters = plan.chapters.slice(0, 2); plan.length = 'short'; } else plan.length = 'full';
  const text = String(script || '').replace(/\s+/g, ' ').trim();
  if (text) {
    const sentences = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g).map(x => x.trim()).filter(Boolean);
    const beats = plan.chapters.flatMap(c => c.beats);
    const n = Math.min(beats.length, sentences.length);
    const keep = new Set(beats.slice(0, n).map(b => b.id));
    beats.slice(0, n).forEach((b, i) => { const a = Math.floor(i * sentences.length / n), z = Math.floor((i + 1) * sentences.length / n); b.vo = sentences.slice(a, z).join(' '); });
    plan.chapters = plan.chapters.map(c => ({ ...c, beats: c.beats.filter(b => keep.has(b.id)) })).filter(c => c.beats.length);
    plan.script = text;
  }
  return plan;
}
const lengthOf = body => {
  const v = body.length ?? body.reelLength ?? body.duration ?? body.targetSec ?? body.plan?.length;
  if (v === 'short' || body.short === true || (Number(v) > 0 && Number(v) <= 60)) return 'short';
  if (v === 'full' || Number(v) > 60) return 'full';
  return '';
};

const now = Date.now();
const TRENDS = {
  ok: true, hours: 48, stale: false, updatedAt: new Date(now).toISOString(),
  items: [
    { id: 't1', sport: 'nfl', title: 'Cowboys blow a 21-point lead and lose to the Eagles on a 59-yard field goal', source: 'ESPN', url: 'https://example.com/a', publishedAt: new Date(now - 3600e3).toISOString(), team: 'Dallas Cowboys', format: 'explainer', related: [{ title: 'The fourth-and-1 call everyone is talking about', url: 'https://example.com/b', source: 'NFL' }] },
    { id: 't2', sport: 'nba', title: 'Victor Wembanyama has 5+ blocks in 9 straight games', source: 'NBA', url: 'https://example.com/c', publishedAt: new Date(now - 7200e3).toISOString(), team: 'San Antonio Spurs', format: 'stat', related: [] },
    { id: 't3', sport: 'wnba', title: 'Caitlin Clark sets the single-season assist record', source: 'WNBA', url: 'https://example.com/d', publishedAt: new Date(now - 10800e3).toISOString(), team: 'Indiana Fever', format: 'stat', related: [] },
    { id: 't4', sport: 'golf', title: 'Scottie Scheffler wins the Masters by four', source: 'PGA Tour', url: 'https://example.com/e', publishedAt: new Date(now - 14400e3).toISOString(), team: '', format: 'stat', related: [] },
  ],
};
const CLIP = { url: 'https://x.com/NFL/status/1855000000000000001', handle: 'NFL', text: 'Cowboys 4th and 1', thumb: '/design-request-hero.webp', postedAt: new Date(now - 3600e3).toISOString(), durationMs: 8000, variants: [{ url: '/design-request-banner.webm', width: 1280, height: 720 }] };
const PHOTOS = ['/how-step-choose.webp', '/how-step-content.webp', '/how-step-export.webp', '/how-step-format.webp', '/how-step-review.webp', '/login-artwork.webp'];
// v4 is script-first: the prompt is the voiceover script (the Dallas reference reel's words).
const BRIEF = REF.plans.find(p => p.id === 'dallas-21-point-lead').plan.script;

// ─── Stubbed API ─────────────────────────────────────────────────────────────
const scenario = { trends: 'ok', config: 'ok', slow: 0, planDelay: 0, planFrom: 'fixture', clips: 'ok', critic: 'pass', motion: 'ok', ref: 'breakdown', treatment: true };
const calls = []; // { path, mode, body } for every /api call
const findClipCalls = [];
const isFind = (pathname, body) => /find/i.test(String(body?.mode || '')) || body?.findClips === true || body?.retry === true || Boolean(body?.broaden) || (pathname === '/api/video-ads' && /find|search|clips/i.test(String(body?.mode || '')));
const v4Style = body => body.esStyle || (STYLE_IDS.includes(body.style) ? body.style : '') || body.plan?.esStyle || 'breakdown';
// Clips come from the confirmed-clip library (clip.confirmed { relevance, moment, kind }): the browser gate
// (reel-clips gatedPicks) passes them without the judge, as the SOURCING lane's library does.
function sceneMedia(body) {
  const style = v4Style(body);
  if (scenario.clips === 'none-once') { scenario.clips = 'none'; scenario.flipNext = true; } else if (scenario.flipNext) { scenario.clips = 'ok'; scenario.flipNext = false; }
  const clipsOn = scenario.clips === 'ok';
  const beats = allBeats(body.plan || {}).filter(b => !(b.kind === 'cta' || b.block?.type === 'endcard'));
  let clipCount = 0;
  const staticAt = beats.findIndex(b => !b.media || b.media.kind === 'none');
  const out = beats.map((b, i) => {
    const wants = b.media?.kind || (b.module ? 'none' : 'clip');
    const subject = b.media?.subject || { type: 'player', name: 'Dak Prescott', team: 'Dallas Cowboys' };
    const videoKind = ['clip', 'presser'].includes(wants);
    const clips = videoKind && clipsOn ? [0, 1].map(k => ({ ...CLIP, url: `${CLIP.url.slice(0, -1)}${i}${k}`, text: `${subject.name} clip ${k + 1} for beat ${b.id}`, relevance: 9 - k, moment: 8 - k, judged: true, confirmed: { relevance: 9 - k, moment: 8 - k, kind: wants, at: new Date(now).toISOString() }, gate: 'library', score: 90 - k, kind: wants, segment: { start: 0.4, end: 4.4 } })) : [];
    const photos = wants === 'none' ? [] : [0, 1, 2].map(k => ({ url: PHOTOS[(i + k) % PHOTOS.length], sourceUrl: `https://www.essentiallysports.com/photo-${i}-${k}`, verified: true, focus: { x: 0.3, y: 0.1, w: 0.4, h: 0.3 }, head: { x: 0.5, y: 0.22 }, kind: 'photo', title: `Photo ${k + 1}`, credit: 'ES', rights: { source: 'ES', licence: 'ES image pool', organic: true, paid: false } }));
    let pick;
    if (wants === 'none') pick = { kind: 'none', ref: '', why: 'module beat' };
    else if (clips.length) { pick = { kind: 'clip', ref: clips[0].url, segment: { inSec: 0.4, outSec: 4.4 }, why: 'qa' }; clipCount++; } else pick = { kind: 'photo', ref: photos[0].url, kenBurns: true, why: 'no clip: verified photo with Ken Burns' };
    return { motion: wants === 'none' ? 'module' : (clips.length ? 'clip' : 'kenburns'), failures: [], ladder: [{ rung: 'player+moment', n: clips.length, cost: 0, ms: 5 }], beatId: b.id, chapterId: b.chapterId, block: b.block || null, module: b.module || null, kind: wants, wants, subject: { ...subject, key: String(subject.name || '').toLowerCase() }, clips, photos, pick, motionOk: !(scenario.motion === 'static' && i === staticAt), ...(scenario.motion === 'static' && i === staticAt ? { motionWhy: 'a still photo with no Ken Burns and no module' } : {}), segment: clips[0]?.segment || null };
  });
  return {
    ok: true, esStyle: style, cost: 0, costs: { clips: 0, photos: 0 }, capped: { clips: false, photos: false },
    judge: { ready: true, maxClips: 24, perCall: 4, maxUsdPerReel: 0.03, threshold: { relevance: 7, moment: 5 } },
    judgeQueue: [], subjects: [{ key: 'dak prescott', label: 'Dak Prescott', moment: '4th and 1' }],
    beats: out, clipCount, needsClips: clipCount === 0, motionOk: scenario.motion !== 'static',
    v: 4, stats: { clips: clipCount }, ms: 5,
    actions: clipCount === 0 ? [{ action: 'find-clips', id: 'find-clips', beatIds: out.filter(x => ['clip', 'presser'].includes(x.kind)).map(x => x.beatId), label: 'Find clips' }] : [],
  };
}

const feedback = []; // every feedback event from the network
async function reelApi(pathname, body) {
  const free = scenario.config === 'free';
  const mode = body.mode;
  calls.push({ path: pathname, mode, body });
  if (scenario.config === 'offline') return { status: 404, body: '', type: 'text/plain' };
  if (isFind(pathname, body)) { findClipCalls.push({ path: pathname, mode, body }); scenario.clips = 'ok'; }
  if (mode === 'feedback' || pathname === '/api/reel-feedback') { (Array.isArray(body.events) ? body.events : [body]).forEach(e => feedback.push({ via: 'net', ...e })); return { status: 200, body: { ok: true } }; }
  if (mode === 'config') return { status: 200, body: { ok: true, ai: !free, voice: { mode: 'off', ready: false, label: 'Captions only', reason: 'Voice is not set up here.' }, music: { ready: false }, formats: [], dataFormats: [], formatModes: {}, aiClips: { ready: false }, scenes: { ready: false }, clipJudge: { ready: true }, sceneMedia: { ready: true }, review: { ready: true }, critique: { ready: true }, feedback: { ready: true } } };
  if (mode === 'trends') {
    if (scenario.slow) await sleep(scenario.slow);
    if (scenario.trends === 'error') return { status: 502, body: { ok: false, error: 'Trends are unavailable right now.' } };
    if (scenario.trends === 'empty') return { status: 200, body: { ...TRENDS, items: [] } };
    return { status: 200, body: TRENDS };
  }
  if (mode === 'plan') {
    if (scenario.planDelay) await sleep(scenario.planDelay);
    // v4 is script-first (AI lane): a v4 plan request needs the script (>= 6 words), word for word.
    const v4Req = body.v === 4 || STYLE_IDS.includes(String(body.esStyle || ''));
    if (v4Req && !free && String(body.script || '').trim().split(/\s+/).filter(Boolean).length < 6) return { status: 400, body: { ok: false, reason: 'need-script', error: 'Paste or write your script first: a sentence or two at least. It is read word for word.' } };
    if (scenario.planFrom === 'fixture' && !free) {
      const plan = fixturePlan(scenario.ref, lengthOf(body) || 'full', body.script);
      if (body.variant) { plan.treatment = { ...clone(TREATMENT), summary: `Treatment ${body.variant}: the three calls first, the lost lead as the payoff.`, skin: 'scrapbook', recipe: 'casefile', variant: body.variant }; plan.esStyle = 'casefile'; plan.skin = 'scrapbook'; }
      return { status: 200, body: { ok: true, v: 4, plan, treatment: plan.treatment || null, source: scenario.planSource || 'director', model: 'qa', esStyle: plan.esStyle, length: 'auto', variant: body.variant || 0, style: 'es', sources: plan.sources, corpus: BRIEF, issues: [], lint: { critical: 0, warnings: 0 }, costs: {}, cost: 0 } };
    }
    const r = await server_.plan(body, { email: 'qa@essentiallysports.com' }, free ? { free: true } : { off: true });
    if (r.plan && body.esStyle && !r.plan.esStyle) r.plan.esStyle = body.esStyle;
    if (r.plan && !r.plan.sourceLine && /Source: ([^.]+)/.test(body.brief || '')) r.plan.sourceLine = `Source: ${body.brief.match(/Source: ([^.]+)/)[1]}`;
    return { status: r.ok ? 200 : (r.status || 502), body: free ? { ...r, mode: 'free', reason: 'user-limit' } : r };
  }
  if (mode === 'scene-media' || (mode && /media|clips/i.test(mode) && pathname === '/api/reel-maker')) { if (scenario.planDelay) await sleep(scenario.planDelay / 2); return { status: 200, body: sceneMedia(body) }; }
  // SOURCING lane modes: clip-rank (kept / swapped clips) and clip-proxy (video bytes, the CORS fallback).
  if (mode === 'clip-rank') return { status: 200, body: { ok: true, rank: body.delta || 0 } };
  // The mocked clips are same-origin (no CORS failure), so the proxy should not be needed; it is recorded if it is.
  if (mode === 'clip-proxy') return { status: 206, type: 'video/webm', body: '' };
  if (mode === 'critique' && scenario.critic === 'error') return { status: 502, body: { ok: false, error: 'The critic is unavailable right now.' } };
  if (mode === 'script-draft') return { status: 200, body: { ok: true, script: BRIEF.replace(/ Source:.*$/, ''), cost: 0 } };
  if (mode === 'critique') {
    const pass = scenario.critic === 'pass';
    return { status: 200, body: { ok: true, pass, ready: pass, scores: { hook: pass ? 8 : 4, oneIdea: 8, mediaWords: 8, moduleClaim: 8, pacing: pass ? 8 : 5, close: 8 }, fixes: pass ? [] : [{ id: 'hook', chapterId: 'c1', text: 'The hook does not say the contradiction. Lead with the 21-point lead.', safe: false }], plan: body.plan, cost: 0, model: 'qa' } };
  }
  if (mode === 'review') return { status: 200, body: { ok: true, ready: true, issues: [], plan: body.plan, cost: 0, model: 'qa' } };
  if (mode === 'revise') {
    if (free) return { status: 200, body: { ok: true, skipped: true } };
    const plan = clone(body.plan || {});
    if (Array.isArray(plan.chapters) && plan.chapters[0]) {
      // Script-first: Ask AI may change what is on screen (headline, modules), never the voiceover words.
      plan.chapters[0].headline = 'DALLAS LED BY *21*';
    } else if (plan.beats?.[0]) { plan.beats[0].text = 'DALLAS LED BY 21'; plan.beats[0].vo = 'Dallas led by 21. They lost anyway.'; }
    return { status: 200, body: { ok: true, plan, cost: 0.001 } };
  }
  if (['event', 'project-save', 'projects'].includes(mode)) return { status: 200, body: { ok: true, cloud: false, projects: [] } };
  return { status: 503, body: { ok: false, reason: 'off', error: 'AI is not available right now.' } };
}
async function api(req, url, body) {
  if (url.pathname === '/api/reel-maker' || url.pathname === '/api/reel-feedback') return reelApi(url.pathname, body || {});
  if (url.pathname === '/api/video-ads') {
    calls.push({ path: url.pathname, mode: body?.mode, body });
    if (isFind(url.pathname, body)) { findClipCalls.push({ path: url.pathname, mode: body?.mode, body }); scenario.clips = 'ok'; }
    if (body?.mode === 'library') return { status: 200, body: { ok: true, clips: [CLIP] } };
    if (body?.mode === 'clip') return { status: 200, body: { ok: true, ...CLIP, url: body.url, thumbnail: CLIP.thumb } };
    return { status: 200, body: { ok: true, clips: scenario.clips === 'ok' ? [CLIP] : [], cost: 0 } };
  }
  if (url.pathname === '/api/es-image-search') return { status: 200, body: { source: 'es', results: PHOTOS.map((p, i) => ({ id: `p${i}`, proxyUrl: p, title: `Photo ${i + 1}`, credit: 'ES', width: 1600, height: 900 })) } };
  if (url.pathname === '/api/ai-status') return { status: 200, body: scenario.config === 'free' ? { ok: true, mode: 'free', reason: 'user-limit', userLimitUsd: 20 } : { ok: true, mode: 'ai', reason: null } };
  if (url.pathname === '/api/trend-design') return { status: 200, body: { ok: true, items: [] } };
  return null;
}

const { server, base } = await startServer({ api });
const page = await startChrome(CHROME, { width: 1440, height: 1000 });
const { send, evaluate } = page;
let consoleErrors = [];
const IGNORE_CONSOLE = [/supabase\.co\/rest\/v1\//, /fonts\.(googleapis|gstatic)/, /cdn\.jsdelivr/, /favicon/];
page.on(m => {
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push('uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).split('\n')[0]);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push('console: ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 200));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') { const t = `${m.params.entry.text} ${m.params.entry.url || ''}`; if (!IGNORE_CONSOLE.some(r => r.test(t)) && !(/Failed to load resource/.test(t) && /\/api\//.test(t))) consoleErrors.push('log: ' + t.slice(0, 200)); }
});
const cleanup = () => { page.close(); server.close(); };
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
// Never write to production Supabase with the fake session (usage tracker, spend meter, feedback table).
await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*://*.supabase.co/rest/v1/*'] });
await send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
const VH = Number(process.env.REELS_H) || 0;
async function setViewport(w) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: VH || (w < 768 ? 812 : 1000), deviceScaleFactor: 1, mobile: w < 768 }); }
await send('Page.navigate', { url: `${base}/__blank` });
for (let i = 0; i < 40 && (await evaluate('location.href')) !== `${base}/__blank`; i++) await sleep(150);
await evaluate(FAKE_SESSION);

// The client feedback hook: wrap ReelFeedback.log (fire-and-forget) so every event is seen even
// when it is batched or sent with sendBeacon. Events land in window.__qaFeedback.
const FEEDBACK_HOOK = `(() => { window.__qaFeedback = window.__qaFeedback || []; const wrap = () => { const F = window.ReelFeedback; if (!F || typeof F.log !== 'function' || F.log.__qa) return false; const orig = F.log; F.log = function (evt) { try { window.__qaFeedback.push(JSON.parse(JSON.stringify(evt || {}))); } catch { window.__qaFeedback.push({ event: String(evt && evt.event) }); } return orig.apply(this, arguments); }; F.log.__qa = true; return true; }; const wrapX = () => { const T = window.FrameUpTrack; if (!T || typeof T.exported !== 'function' || T.exported.__qa) return false; const o = T.exported; window.__qaExported = window.__qaExported || []; const ex = function (d) { try { window.__qaExported.push(JSON.parse(JSON.stringify(d || {}))); } catch {} return o.apply(T, arguments); }; ex.__qa = true; window.FrameUpTrack = Object.assign({}, T, { exported: ex }); return true; }; /* FrameUpTrack is frozen: the page gets a copy with exported() wrapped */ wrapX(); setTimeout(wrapX, 1500); if (!wrap()) { let n = 0; const t = setInterval(() => { if (wrap() || ++n > 100) clearInterval(t); }, 100); } return 1; })()`;
async function load(q = '') {
  await evaluate(`(() => { try { for (const k of Object.keys(localStorage)) if (/reel/i.test(k)) localStorage.removeItem(k); sessionStorage.clear(); sessionStorage.setItem('frameup.tours.offered', '1'); } catch {} return 1; })()`);
  await send('Page.navigate', { url: `${base}/reel-maker.html${q}` });
  for (let i = 0; i < 80; i++) {
    await sleep(200);
    const ok = await evaluate(`Boolean(window.ReelMakerPage && document.querySelector('#rm-pane-topic')) && document.documentElement.style.visibility !== 'hidden' && !/login/.test(location.pathname)`).catch(() => false);
    if (ok) break;
  }
  if (/login/.test(await evaluate('location.pathname'))) throw new Error('sign-in gate: reel-maker.html went to login');
  await evaluate(`(() => { const s = document.createElement('style'); s.id='qa-calm'; s.textContent='*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important}'; document.head.appendChild(s); return 1; })()`);
  await evaluate(FEEDBACK_HOOK);
  await sleep(600);
  consoleErrors = [];
  calls.length = 0; findClipCalls.length = 0; feedback.length = 0;
}
// Every feedback event so far (wrapped client + network).
async function feedbackEvents() {
  const client = (await evaluate('window.__qaFeedback || []').catch(() => [])) || [];
  return [...client.map(e => ({ via: 'client', ...e })), ...feedback];
}
const evName = e => String(e.event || e.type || e.kind || '');
async function expectFeedback(name, what) {
  const t0 = Date.now();
  let evs = [];
  while (Date.now() - t0 < 3000) { evs = await feedbackEvents(); if (evs.some(e => evName(e) === name)) break; await sleep(150); }
  let hit = evs.find(e => evName(e) === name);
  // What is actually sent: ReelFeedback normalises the event; check that copy when it exposes its queue or it went over the wire.
  const sent = feedback.find(e => evName(e) === name) || (await evaluate(`(window.ReelFeedback && window.ReelFeedback._queue || []).slice()`).catch(() => [])).find(e => evName(e) === name);
  if (hit && sent) hit = { ...sent, via: 'sent' };
  if (!hit) throw new Error(`${what}: no "${name}" feedback event (got ${[...new Set(evs.map(evName))].join(', ') || 'none'}; window.ReelFeedback is ${await evaluate('typeof window.ReelFeedback')})`);
  const bad = [];
  if (!(hit.reelId || hit.reel_id)) bad.push('reel id');
  if (['swap_media', 'edit_text', 'change_module', 'delete_beat'].includes(name) && !(hit.beatId || hit.beat_id || hit.chapterId || hit.chapter_id)) bad.push('beat / chapter id');
  if (!(hit.style || hit.esStyle)) bad.push('style');
  if (['swap_media', 'edit_text', 'change_module'].includes(name) && !('before' in hit || 'after' in hit)) bad.push('before / after');
  if (bad.length) throw new Error(`${what}: the "${name}" event has no ${bad.join(', ')}: ${JSON.stringify(hit).slice(0, 240)}`);
  const big = JSON.stringify({ before: hit.before, after: hit.after }).length;
  if (big > 4000) throw new Error(`${what}: before/after is ${big} bytes (contract: small JSON)`);
  return hit;
}

// ─── Audit ──────────────────────────────────────────────────────────────────
const AUDIT = fs.readFileSync(path.join(ROOT, 'scripts/lib/reels-ui-audit.js'), 'utf8');
const IGNORE = ['.rm-canvas', '.es-skeleton', '.es-sr-only', '[data-style-preview]', '[data-beat-thumb]'];
const KEY_ACTIONS = ['#rm-make', '#rm-next', '#rm-back', '#rm-export', '#rm-export-carousel'];
const results = [];
let stateCount = 0;
async function audit(name, w) {
  for (const theme of ['light', 'dark']) {
    await evaluate(`(() => { document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)}); window.FrameUpTheme?.apply?.(${JSON.stringify(theme)}); return 1; })()`).catch(() => {});
    await sleep(120);
    const run = () => evaluate(`(${AUDIT})({ roots: ['#main', '#rm-toasts', 'dialog[open]'], warns: ${theme === 'light'}, ignore: ${JSON.stringify(IGNORE)}, keyActions: ${JSON.stringify(KEY_ACTIONS)} })`);
    let r = await run();
    if (r.issues.length) { await sleep(700); r = await run(); }
    const head = await evaluate(`(() => { const h = document.querySelector('.rm-head'); if (!h) return ''; const kids = [...h.children].filter(k => k.getBoundingClientRect().height > 1 && getComputedStyle(k).display !== 'none' && getComputedStyle(k).position !== 'absolute'); const rs = kids.map(k => k.getBoundingClientRect()); return rs.some(a => rs.some(b => a.top >= b.bottom - 2)) ? 'the step bar wraps: ' + kids.map(k => k.className || k.tagName).join(' / ') : ''; })()`);
    if (head) r.issues.push(head);
    if (MEASURE && theme === 'light') measures.push({ state: name, width: w, ...(await evaluate('({ doc: document.documentElement.scrollHeight, vh: innerHeight, over: document.documentElement.scrollHeight - innerHeight, hscroll: document.documentElement.scrollWidth - innerWidth })')) });
    const errs = consoleErrors.splice(0);
    stateCount++;
    results.push({ state: name, width: w, theme, issues: [...r.issues, ...errs], warns: r.warns });
    if (SHOTS) {
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(path.join(SHOTS, `${w}-${theme}-${name.replace(/[^a-z0-9]+/gi, '_')}.png`), Buffer.from(shot.result.data, 'base64'));
    }
  }
  await evaluate(`document.documentElement.setAttribute('data-theme', 'light')`);
}

// ─── Page actions ───────────────────────────────────────────────────────────
const click = sel => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.scrollIntoView({ block: 'center' }); e.click(); return true; })()`);
const must = async (sel, what) => { if (!(await click(sel))) throw new Error(`${what || sel}: not found`); };
const waitFor = async (expr, ms = 15000, what = expr) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await evaluate(expr).catch(() => false)) return true; await sleep(150); } throw new Error(`timed out waiting for ${what}`); };
const typeInto = (sel, text) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.focus(); if ('value' in e) e.value = ${JSON.stringify(text)}; else e.textContent = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
const scrollTop = () => evaluate('(window.scrollTo(0, 0), document.querySelector("#rm-panel")?.scrollTo?.(0, 0), 1)');
const openFold = async (sel, open = true) => { await showTabOf(sel); return openFold0(sel, open); };
const openFold0 = (sel, open = true) => evaluate(`(() => { const d = document.querySelector(${JSON.stringify(sel)}); if (!d) return false; d.open = ${open}; d.scrollIntoView({ block: 'start' }); return true; })()`);
// Shown = laid out, not hidden, not inside a closed <details> body.
const SHOWN = `(e => { if (!e) return false; for (let a = e; a && a.nodeType === 1; a = a.parentElement) { const s = getComputedStyle(a); if (s.display === 'none' || s.visibility === 'hidden') return false; if (a.tagName === 'DETAILS' && !a.open && a !== e && !e.closest('summary')) return false; } const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; })`;
// Review's settings open as popovers (Voice · Music · How the AI built this · More): asking for a control in a closed one opens it first.
const showTabOf = sel => evaluate(`(sel => { const e = document.querySelector(sel); const p = e && e.closest && e.closest('.rm-itab'); if (p && p.hidden) document.querySelector('#rm-insp-tabs [data-tab="' + p.id.replace('rm-itab-', '') + '"]')?.click(); return 1; })(${JSON.stringify(sel)})`);
const visible = async sel => { await showTabOf(sel); return evaluate(`${SHOWN}(document.querySelector(${JSON.stringify(sel)}))`); };
const key = async (k, { code = k, vk = 0, shift = false, alt = false } = {}) => { const mod = (alt ? 1 : 0) | (shift ? 8 : 0); await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mod }); await sleep(60); };
const KEYS = { Tab: 9, Escape: 27, ArrowLeft: 37, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35 };
const press = (k, opts = {}) => key(k, { vk: KEYS[k] || k.toUpperCase().charCodeAt(0), code: KEYS[k] ? k : `Key${k.toUpperCase()}`, ...opts });
const expect = (ok, what) => { if (!ok) throw new Error(what); };
const behaviour = [];
async function step(name, fn) { try { await fn(); } catch (error) { behaviour.push(`${name}: ${error.message}`); } }
const ctx = expr => evaluate(`(() => { const c = window.ReelMakerCtx || window.ReelMakerPage; return ${expr}; })()`);
// The plan's beats in the page, flat, with their chapter id (v4 chapters, or a v3 plan's beats).
const PAGE_BEATS = `(p => (p && Array.isArray(p.chapters) ? p.chapters.flatMap(c => (c.beats || []).map(b => Object.assign({ chapterId: c.id }, b))) : (p && p.beats) || []))`;
const inReview = `${SHOWN}(document.querySelector('#rm-pane-edit')) && !document.querySelector('#rm-pane-edit').hidden`;
// style: which reference reel the stubbed director answers with (the page picks no style).
async function makeReel({ style = 'breakdown', text = BRIEF, script = false } = {}) {
  scenario.ref = style;
  if (await evaluate(`Boolean(document.querySelector('#rm-script-mode'))`)) await evaluate(`(() => { const s = document.querySelector('#rm-script-mode'); if (s.checked !== ${script}) s.click(); return 1; })()`);
  await typeInto('#rm-prompt', text);
  // The sources field (script-first Create): the reference reel's sourced claims, so the number lint has them.
  if (await evaluate(`Boolean(document.querySelector('#rm-topic'))`)) await typeInto('#rm-topic', (REF.plans.find(p => p.id === PLAN_FOR[style]) || REF.plans[0]).plan.sources.map(x => `${x.source}: ${x.claim}`).join('\n'));
  await must('#rm-make', 'Make my reel');
  await waitFor(inReview, 40000, 'the Review step');
}
// The chapter strip.
const CHAPTERS = `[...document.querySelectorAll('#rm-scenes [data-chapter], #rm-scenes [data-chap]')].filter(e => ${SHOWN}(e))`;
const BEAT_CARDS = `[...document.querySelectorAll('#rm-scenes [data-beat]')].filter(e => ${SHOWN}(e))`;
const beatCardExpr = idExpr => `document.querySelector('#rm-scenes [data-beat="' + ${idExpr} + '"]')`;
const beatCard = id => beatCardExpr(JSON.stringify(id));
// A control by what it says (text or aria-label), inside the beat card, the scene editor or an open dialog.
const ACTION = (re, beatId) => `(() => { const roots = [${beatId ? beatCard(beatId) : 'null'}, document.querySelector('#rm-scene-edit'), document.querySelector('#rm-beat-edit'), document.querySelector('dialog[open]'), document.querySelector('#rm-scenes')].filter(Boolean); for (const r of roots) { const b = [...r.querySelectorAll('button, [role="button"], [role="menuitem"], a[href]')].find(x => ${re}.test((x.textContent + ' ' + (x.getAttribute('aria-label') || '') + ' ' + (x.title || '')).replace(/\\s+/g, ' ')) && ${SHOWN}(x)); if (b) return b; } return null; })()`;
const clickAction = async (re, beatId, what) => { const ok = await evaluate(`(() => { const b = ${ACTION(re, beatId)}; if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; })()`); if (!ok) throw new Error(`${what}: no control matching ${re} on the beat or in its editor`); };
const selectBeat = id => evaluate(`(() => { const c = ${beatCard(id)}; if (!c) return false; c.scrollIntoView({ block: 'center' }); (c.querySelector('[data-beat-select]') || c).click(); return true; })()`);
// The words fields of the scene editor.
const FIELDS = id => `[...document.querySelectorAll('#rm-scene-edit textarea, #rm-scene-edit input[type="text"], #rm-beat-edit textarea, #rm-beat-edit input[type="text"], dialog[open] textarea, [data-edit-vo], [data-field="vo"], [contenteditable="true"]'), ...(${beatCard(id)} ? ${beatCard(id)}.querySelectorAll('textarea, input[type="text"]') : [])].filter(e => ${SHOWN}(e))`;
// The old v3 / 2.0 UI must be gone.
const OLD_UI = ['#rm-fmt-entry', '#rm-recipes', '#rm-recipe-sec', '#rm-looks', '#rm-styles', '#rm-styles-edit', '#rm-style-fold', '#rm-settings', '#rm-costs', '#rm-more', '#rm-export-all', '#rm-versions', '#rm-statusline', '#rm-source'];
const oldShown = () => evaluate(`${JSON.stringify(OLD_UI)}.filter(s => ${SHOWN}(document.querySelector(s)))`);
const readyText = () => evaluate(`(document.querySelector('#rm-ready')?.textContent || '').replace(/\\s+/g, ' ').trim()`);
const checklistText = () => evaluate(`[...document.querySelectorAll('#rm-checklist li, #rm-issues li, #rm-lint li')].map(l => l.textContent.replace(/\\s+/g, ' ').trim()).join(' / ')`);
const READY_RE = /^\s*ready to post\b/i;
const FIND_CLIPS = `[...document.querySelectorAll('#main button, #main a')].filter(b => /find clips/i.test(b.textContent + ' ' + (b.getAttribute('aria-label') || '')) && ${SHOWN}(b))`;

// ─── Fit mode (REELS_FIT=1): does each step fit the window? (2026-12-01, reels-ux4) ─────────
// Walks Write → Make → Review → Export once per size, measures the page's scrollHeight against the
// viewport (and what scrolls inside), and saves a PNG per state when REELS_SHOTS is set.
//   REELS_FIT_SIZES=1440x900,1280x800   REELS_FIT_JSON=<path>   REELS_SHOTS=<dir>   REELS_FIT_DARK=1   REELS_FIT_FULL=1
if (process.env.REELS_FIT) {
  const sizes = (process.env.REELS_FIT_SIZES || '1440x900,1280x800').split(',').map(x => x.split('x').map(Number));
  const rows = [];
  let cur = '';
  const measure = async (name, w, h) => {
    await sleep(350);
    const m = await evaluate(`(() => { const de = document.documentElement; const inner = [...document.querySelectorAll('#main *')].filter(e => { const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 2 && e.clientHeight > 40 && s.display !== 'none'; }).map(e => (e.id ? '#' + e.id : '.' + String(e.className).split(' ')[0])).slice(0, 6); return { doc: de.scrollHeight, vh: innerHeight, over: de.scrollHeight - innerHeight, hscroll: de.scrollWidth - innerWidth, inner }; })()`);
    rows.push({ size: `${w}x${h}`, state: name, ...m });
    if (SHOTS) {
      for (const theme of (process.env.REELS_FIT_DARK ? ['light', 'dark'] : ['light'])) {
        await evaluate(`(() => { document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)}); window.FrameUpTheme?.apply?.(${JSON.stringify(theme)}); return 1; })()`).catch(() => {});
        await sleep(120);
        // REELS_FIT_FULL=1: the whole page on narrow (stacked) widths, not just the first screen.
        const full = Boolean(process.env.REELS_FIT_FULL) && w < 1200;
        const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full, ...(full ? { clip: { x: 0, y: 0, width: w, height: Math.min(4000, await evaluate('document.documentElement.scrollHeight')), scale: 1 } } : {}) });
        fs.writeFileSync(path.join(SHOTS, `${w}x${h}-${theme}-${name}.png`), Buffer.from(shot.result.data, 'base64'));
      }
      await evaluate(`document.documentElement.setAttribute('data-theme', 'light')`);
    }
  };
  for (const [w, h] of sizes) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
    Object.assign(scenario, { trends: 'ok', config: 'ok', slow: 0, planDelay: 0, planFrom: 'fixture', clips: 'ok', critic: 'pass' });
    await load();
    await scrollTop();
    await measure('1-write-empty', w, h);
    await typeInto('#rm-prompt', BRIEF);
    await typeInto('#rm-topic', 'ESPN box score: Dallas led 21-0 early. Win probability 97% at the half.');
    await measure('2-write-filled', w, h);
    scenario.planDelay = 6000;
    await must('#rm-make', 'Make my reel');
    await waitFor(`${SHOWN}(document.querySelector('#rm-making')) && document.querySelectorAll('#rm-making li').length >= 3`, 6000, 'the making list').catch(e => behaviour.push(e.message));
    await sleep(2200);
    await measure('3-make', w, h);
    await waitFor(`!document.querySelector('#rm-making-plan')?.hidden`, 9000, 'the plan in the Make card').then(() => measure('3b-make-plan', w, h)).catch(() => {});
    scenario.planDelay = 0;
    await waitFor(inReview, 40000, 'Review').catch(e => behaviour.push(e.message));
    await sleep(900);
    await scrollTop();
    await measure('4-review', w, h);
    await click('#rm-ready'); await measure('5-review-ready-open', w, h); await click('#rm-ready');
    for (const tab of await evaluate(`[...document.querySelectorAll('#rm-insp-tabs [data-tab]')].map(b => b.dataset.tab)`)) {
      await evaluate(`(document.querySelector('#rm-insp-tabs [data-tab="${tab}"]').click(), 1)`);
      await measure(`6-review-tab-${tab}`, w, h);
    }
    await evaluate(`(document.querySelector('#rm-insp-tabs [data-tab="scene"]')?.click(), 1)`);
    await must('#rm-next', 'Next: Export');
    await waitFor(`${SHOWN}(document.querySelector('#rm-pane-export'))`, 5000, 'Export').catch(e => behaviour.push(e.message));
    await scrollTop();
    await measure('7-export', w, h);
  }
  cleanup();
  if (process.env.REELS_FIT_JSON) fs.writeFileSync(process.env.REELS_FIT_JSON, JSON.stringify(rows, null, 1));
  for (const r of rows) console.log(`${r.size.padEnd(9)} ${r.state.padEnd(24)} doc ${String(r.doc).padStart(4)} / vh ${r.vh}  over ${String(r.over).padStart(4)}  h-scroll ${r.hscroll}  inner: ${r.inner.join(' ')}`);
  for (const b of behaviour) console.log(`FAIL ${b}`);
  process.exit(behaviour.length ? 1 : 0);
}

// ─── The sweep ──────────────────────────────────────────────────────────────
const t0 = Date.now();
for (const w of WIDTHS) {
  const first = w === WIDTHS[0];
  await setViewport(w);
  Object.assign(scenario, { trends: 'ok', config: 'ok', slow: 4000, planDelay: 0, planFrom: 'fixture', clips: 'ok', critic: 'pass' });
  await load();
  await audit('create-trends-loading', w);
  await waitFor(`document.querySelector('#rm-trends')?.getAttribute('aria-busy') === 'false'`, 8000, 'trends').catch(e => behaviour.push(e.message));
  scenario.slow = 0;
  await scrollTop();
  await audit('create', w);

  await step('Write: four steps, Write → Make → Review → Export', async () => {
    const steps = await evaluate(`[...document.querySelectorAll('#rm-steps .rm-step')].map(b => b.textContent.replace(/\\d/g, '').trim())`);
    expect(steps.join('|') === 'Write|Make|Review|Export', `steps: ${steps.join(' | ')}`);
    expect(await evaluate(`document.querySelector('#rm-steps [data-step="topic"]').getAttribute('aria-current') === 'step'`), 'Write is not the current step');
    expect(await evaluate(`document.querySelector('#rm-steps [data-step="make"]').tagName !== 'BUTTON'`), 'Make should be a marker, not a button you can click');
  });
  await step('Write: one script composer and one Make my reel', async () => {
    expect(await visible('#rm-prompt'), 'the prompt (#rm-prompt) is not shown');
    expect(await visible('#rm-make'), 'Make my reel (#rm-make) is not shown');
    expect(/make my reel/i.test(await evaluate(`document.querySelector('#rm-make').textContent`)), 'the button does not say Make my reel');
    expect(await evaluate(`document.querySelector('#rm-make').matches('.es-btn--primary')`), 'Make my reel is not the primary button');
    expect(await evaluate(`[...document.querySelectorAll('#rm-pane-topic .es-btn--primary')].filter(b => ${SHOWN}(b)).length === 1`), 'more than one primary button on Write');
    expect(await visible('#rm-topic'), 'no sources field (#rm-topic)');
    expect(await visible('#rm-voicechoice'), 'no voice choice (#rm-voicechoice)');
  });
  await step('Write: no style cards and no Full / Short toggle (the AI decides)', async () => {
    const left = await evaluate(`[...document.querySelectorAll('#rm-styles4, #rm-length, [data-style4], [data-length]')].filter(e => ${SHOWN}(e)).length`);
    expect(!left, `${left} style / length controls are still shown`);
  });
  await step('Write: the meter shows the word count and the length as you type', async () => {
    await typeInto('#rm-prompt', BRIEF);
    await sleep(250);
    const m = await evaluate(`({ words: document.querySelector('#rm-meter-words').textContent, sec: document.querySelector('#rm-meter-sec').textContent, live: document.querySelector('#rm-script-meter').getAttribute('aria-live') })`);
    const n = BRIEF.trim().split(/\s+/).length;
    expect(m.words.replace(/,/g, '') === `${n} words`, `meter words: "${m.words}" (want ${n} words)`);
    expect(/about \d+:\d\d|about \d+ s/.test(m.sec), `meter length: "${m.sec}"`);
    expect(m.live === 'polite', 'the meter is not a polite live region');
    const grew = await evaluate(`document.querySelector('#rm-prompt').getBoundingClientRect().height`);
    expect(grew >= 280, `the script box did not grow with a long script (${grew}px)`);
    await typeInto('#rm-prompt', '');
  });
  await step('Write: the voice choice is one radio group (arrow keys move the pick)', async () => {
    await evaluate(`(document.querySelector('#rm-voicechoice [data-voicechoice="ai"]').focus(), 1)`);
    const r0 = await evaluate(`[...document.querySelectorAll('#rm-voicechoice [role="radio"]')].map(b => b.tabIndex)`);
    expect(r0.filter(t => t === 0).length <= 1, `roving tabindex: ${r0}`);
    expect(await evaluate(`document.querySelector('#rm-voicechoice').getAttribute('role') === 'radiogroup'`), 'the voice choice is not a radiogroup');
  });
  await step('Create: no Review controls, no old Start UI, nothing marked Soon', async () => {
    const folds = await evaluate(`['#rm-voice', '#rm-captions', '#rm-details', '#rm-revise', '#rm-ready', '#rm-scenes'].filter(s => ${SHOWN}(document.querySelector(s)))`);
    expect(!folds.length, `shown on Create: ${folds.join(', ')}`);
    const old = await oldShown();
    expect(!old.length, `old Start UI still shown: ${old.join(', ')}`);
    const soon = await evaluate(`[...document.querySelectorAll('#main *')].filter(e => e.children.length === 0 && /^\\s*soon\\s*$/i.test(e.textContent) && ${SHOWN}(e)).length`);
    expect(!soon, `${soon} "Soon" labels`);
  });
  await step('Need an idea? opens the drawer: stories as sources, Draft a script, Escape closes', async () => {
    expect(await visible('#rm-inspire-link'), '"Need an idea?" (#rm-inspire-link) is not shown');
    expect(!(await visible('#rm-trends')), 'stories are on Write, competing with the composer (they belong in the drawer)');
    await must('#rm-inspire-link');
    await waitFor(`Boolean(document.querySelector('dialog#rm-ideas[open]'))`, 3000, 'the ideas drawer');
    await waitFor(`document.querySelector('#rm-trends')?.getAttribute('aria-busy') === 'false'`, 8000, 'stories in the drawer');
    expect(await visible('#rm-trends'), 'no stories in the drawer');
    expect(/add a story as a source/i.test(await evaluate(`document.querySelector('#rm-ideas').textContent`)), 'no "Add a story as a source" heading in the drawer');
    expect(await evaluate(`document.querySelector('#rm-inspire-link').getAttribute('aria-expanded') === 'true'`), '"Need an idea?" does not say it is expanded');
    await audit('create-need-an-idea', w);
    // Pick a story: it becomes a source on the composer.
    await evaluate(`(document.querySelector('#rm-trends [data-trend]').click(), 1)`);
    await sleep(150);
    expect(await ctx('Boolean(c.state.trend)'), 'picking a story did not add it as a source');
    // Draft a script from it: the draft lands in the script box and the drawer closes.
    await must('#rm-draft-btn', 'Draft a script');
    await waitFor(`document.querySelector('#rm-prompt').value.length > 60 && !document.querySelector('dialog#rm-ideas[open]')`, 4000, 'the drafted script in the prompt, drawer closed');
    expect(calls.some(c => c.mode === 'script-draft'), 'no script-draft call');
    expect(await visible('#rm-picked'), 'the picked story does not show on the composer');
    await evaluate(`(document.querySelector('#rm-unpick')?.click(), 1)`);
    await typeInto('#rm-prompt', '');
    // Escape closes the drawer; focus goes back to "Need an idea?".
    await must('#rm-inspire-link');
    await waitFor(`Boolean(document.querySelector('dialog#rm-ideas[open]'))`, 3000, 'the drawer again');
    await press('Escape');
    await waitFor(`!document.querySelector('dialog[open]')`, 2000, 'the drawer to close');
    expect(await evaluate(`document.activeElement?.id === 'rm-inspire-link'`), `focus went to ${await evaluate('document.activeElement?.id || document.activeElement?.tagName')}`);
  });
  await step('empty prompt is refused', async () => {
    await typeInto('#rm-prompt', '');
    await must('#rm-make');
    await waitFor(`(document.querySelector('#rm-write-status')?.textContent || '').trim().length > 0`, 3000, 'a message under Make my reel');
    expect(!(await evaluate(inReview)), 'went to Review with no prompt');
  });
  await audit('create-empty-error', w);

  // Make → making checklist → Review (Breakdown, Full).
  await load();
  scenario.planDelay = 2500;
  await step('Make my reel shows the honest steps in place of the composer; Make is the current step', async () => {
    await typeInto('#rm-prompt', BRIEF);
    await must('#rm-make');
    await waitFor(`${SHOWN}(document.querySelector('#rm-making')) && document.querySelectorAll('#rm-making li').length >= 3`, 4000, 'the making checklist');
    const r = await evaluate(`({ steps: [...document.querySelectorAll('#rm-making .rm-making__label')].map(e => e.textContent), compose: ${SHOWN}(document.querySelector('#rm-compose')), cur: document.querySelector('#rm-steps [aria-current="step"]')?.dataset.step, chapters: document.querySelectorAll('#rm-making-chapters li').length })`);
    expect(r.steps.join('|') === 'Reading your script|Planning the scenes|Recording the voice|Finding clips|Checking every scene', `steps: ${r.steps.join(' | ')}`);
    expect(!r.compose, 'the composer still shows while the reel is made');
    expect(r.cur === 'make', `the step bar marks ${r.cur} (want make)`);
    expect(r.chapters === 0, `${r.chapters} chapters show before the plan is in`);
  });
  await audit('making', w);
  scenario.planDelay = 0;
  await step('… then Review', async () => { await waitFor(inReview, 40000, 'the Review step'); });
  await step('Review: a plan v4 in the director\'s treatment; the plan request carried no style or length', async () => {
    const p = await ctx(`(p => p && { v: p.v, esStyle: p.esStyle, style: p.style, chapters: Array.isArray(p.chapters) ? p.chapters.length : 0, treatment: Boolean(p.treatment) })(c.state.plan)`);
    expect(p && p.v === 4 && p.chapters >= 2, `plan in the page: ${JSON.stringify(p)} (want v 4 with chapters)`);
    expect(p.esStyle === TREATMENT.recipe && p.style === 'es' && p.treatment, `plan.esStyle ${p.esStyle} / plan.style ${p.style} / treatment ${p.treatment} (the director's choice stands)`);
    const pl = calls.find(c => c.mode === 'plan');
    expect(pl && !('esStyle' in pl.body) && !('length' in pl.body) && !('look' in pl.body), `the plan request still sends a style or length: ${JSON.stringify(Object.keys(pl.body))}`);
    expect(pl.body.v === 4, `the plan request has no v: 4 (v ${pl.body.v})`);
    expect(!pl.body.variant, `a new reel sent variant ${pl.body.variant}`);
    expect(String(pl.body.script || '').replace(/\s+/g, ' ').trim() === BRIEF, `the plan request does not carry the prompt as the script, word for word: "${String(pl.body.script || '').slice(0, 80)}"`);
  });
  await step('Review: "What the AI planned" shows the treatment summary and why', async () => {
    expect(await visible('#rm-treatment'), 'the treatment card (#rm-treatment) is not shown');
    const t = await evaluate(`document.querySelector('#rm-treatment').textContent.replace(/\\s+/g, ' ')`);
    expect(/what the ai planned/i.test(t), `card title: ${t.slice(0, 80)}`);
    expect(t.includes(TREATMENT.summary), `the summary is not plan.treatment.summary: ${t.slice(0, 160)}`);
    expect(TREATMENT.why.every(w => t.includes(w)), 'the reasons (plan.treatment.why) are not all listed');
    expect(/try a different treatment/i.test(t), 'no Try a different treatment');
  });
  await step('Review: sourcing (confirmed clips), then the critic, then Ready to post', async () => {
    await waitFor(`/ready to post/i.test(document.querySelector('#rm-ready')?.textContent || '')`, 8000, '"Ready to post"').catch(async e => { throw new Error(`${e.message} (badge "${await readyText()}"; checklist: ${await checklistText()})`); });
    const modes = calls.map(c => c.mode);
    expect(modes.includes('scene-media'), `no scene-media call (calls: ${[...new Set(modes)].join(',')})`);
    const ci = modes.indexOf('critique');
    expect(ci >= 0, `no critique call before Ready to post (calls: ${[...new Set(modes)].join(',')})`);
    expect(ci > modes.indexOf('plan'), 'the critique ran before the plan');
    const sm = calls.find(c => c.mode === 'scene-media');
    expect(STYLE_IDS.includes(v4Style(sm.body)), `scene-media sent esStyle ${sm.body.esStyle} (the engine maps 'auto' to a v4 style for sourcing)`);
    expect(sm.body.plan && Array.isArray(sm.body.plan.chapters), 'scene-media was not sent the v4 plan (chapters)');
  });
  await scrollTop();
  await audit('review', w);
  await step('Review: the badge expands to a checklist with the motion rule, the clip rule and the critic', async () => {
    await must('#rm-ready');
    await waitFor(`document.querySelector('#rm-ready').getAttribute('aria-expanded') === 'true'`, 2000, 'the checklist');
    const t = await checklistText();
    expect(/motion|moves|static/i.test(t), `no motion-rule row: ${t}`);
    expect(/clip/i.test(t), `no clip row: ${t}`);
    expect(/critic|hook|pacing|story/i.test(t), `no critic row: ${t}`);
  });
  await audit('review-ready-open', w);
  await click('#rm-ready');
  await step('Review: the chapter strip has one group per chapter and one card per beat', async () => {
    const r = await ctx(`({ ch: (c.state.plan.chapters || []).map(x => ({ id: x.id, n: x.beats.length })), groups: ${CHAPTERS}.map(g => ({ id: g.dataset.chapter || g.dataset.chap, n: g.querySelectorAll('[data-beat]').length })), cards: ${BEAT_CARDS}.length, shown: ${SHOWN}(document.querySelector('#rm-scenes')) })`);
    expect(r.shown, 'the chapter strip (#rm-scenes) is not shown');
    expect(r.groups.length === r.ch.length, `${r.groups.length} [data-chapter] / [data-chap] groups for ${r.ch.length} chapters`);
    r.ch.forEach((c, i) => {
      const g = r.groups[i];
      expect(g && g.id === c.id, `group ${i + 1} is chapter ${g && g.id} (want ${c.id})`);
      expect(g.n === c.n, `chapter ${c.id}: ${g.n} beat cards for ${c.n} beats`);
    });
  });
  await step('Review: every beat card shows a media thumbnail, its module type and its words', async () => {
    const r = await ctx(`${PAGE_BEATS}(c.state.plan).map(b => { const el = ${beatCardExpr('b.id')}; if (!el) return { id: b.id, missing: true }; const txt = el.textContent.replace(/\\s+/g, ' ').toLowerCase(); const words = String(b.vo || '').replace(/\\*/g, '').toLowerCase().split(/\\s+/).map(w => w.replace(/[^a-z0-9']/g, '')).filter(w => w.length > 3).slice(0, 4); const mt = b.module && b.module.type; const human = mt ? String(mt).replace(/([A-Z])/g, ' $1').toLowerCase().trim() : ''; return { id: b.id, thumb: Boolean(el.querySelector('img, canvas, video, [data-beat-thumb]')), module: !mt || txt.includes(mt.toLowerCase()) || txt.includes(human) || Boolean(el.querySelector('[data-module="' + mt + '"], [data-module-type="' + mt + '"]')), words: !words.length || words.some(w => txt.includes(w)), mt }; })`);
    const miss = r.filter(x => x.missing).map(x => x.id);
    expect(!miss.length, `no card for beat(s) ${miss.join(', ')}`);
    const noThumb = r.filter(x => !x.thumb).map(x => x.id);
    const noMod = r.filter(x => !x.module).map(x => `${x.id} (${x.mt})`);
    const noWords = r.filter(x => !x.words).map(x => x.id);
    expect(!noThumb.length && !noMod.length && !noWords.length, `beat cards missing: thumbnail ${noThumb.join(',') || '-'}; module type ${noMod.join(',') || '-'}; words ${noWords.join(',') || '-'}`);
  });

  // Per-beat actions (first width: the same page logic at every width).
  if (first) {
    await step('Review: Swap media gives other verified media, uses the one picked, logs swap_media', async () => {
      const target = await ctx(`(${PAGE_BEATS}(c.state.plan).find(b => b.media && ['clip', 'presser', 'photo'].includes(b.media.kind)) || {}).id`);
      expect(target, 'no media beat in the plan');
      await selectBeat(target);
      const snap = `JSON.stringify([(c.state.photos || {})[${JSON.stringify(target)}], (c.state.media || {})[${JSON.stringify(target)}], (${PAGE_BEATS}(c.state.plan).find(b => b.id === ${JSON.stringify(target)}) || {}).media])`;
      const before = await ctx(snap);
      // SIMPLE (2026-12-01): the scene panel says Change clip / Change picture / Add a clip (it is Swap underneath).
      await clickAction('/swap|change (clip|picture)|add a clip/i', target, 'Swap media');
      const CAND = `[...document.querySelectorAll('#rm-scenes [data-candidate], #rm-scene-edit [data-candidate], #rm-beat-edit [data-candidate], dialog[open] [data-candidate], [data-swap-pick], [data-swap-list] button, [role="listbox"] [role="option"]')].filter(e => ${SHOWN}(e))`;
      await waitFor(`${CAND}.length >= 1`, 4000, 'swap candidates ([data-candidate], [data-swap-pick], [data-swap-list] button or listbox options)');
      await audit('review-swap-open', w);
      await evaluate(`(() => { const list = ${CAND}; const pick = list.find(e => e.getAttribute('aria-selected') !== 'true' && e.getAttribute('aria-checked') !== 'true') || list[list.length - 1]; pick.click(); return 1; })()`);
      await sleep(400);
      expect((await ctx(snap)) !== before, `beat ${target} media did not change`);
      await expectFeedback('swap_media', 'Swap media');
    });
    await step('Review: Edit changes a beat\'s words and logs edit_text', async () => {
      const target = await ctx(`${PAGE_BEATS}(c.state.plan)[1].id`);
      await selectBeat(target);
      await clickAction('/^\\s*edit\\b|edit (words|text|beat|scene)/i', target, 'Edit');
      await waitFor(`${FIELDS(target)}.length >= 1`, 3000, 'a words field after Edit');
      const NEW = 'Dallas threw it away. Literally.';
      await evaluate(`(() => { const all = ${FIELDS(target)}; const f = all.find(e => /vo|voice|words|script|said/i.test((e.name || '') + (e.id || '') + (e.dataset.field || '') + (e.getAttribute('aria-label') || '') + ((e.closest('label') || {}).textContent || ''))) || all[0]; f.focus(); if ('value' in f) f.value = ${JSON.stringify(NEW)}; else f.textContent = ${JSON.stringify(NEW)}; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })); f.blur(); return 1; })()`);
      const saved = await evaluate(`(() => { const b = ${ACTION('/^\\s*(save|done|apply|update)\\b/i', target)}; if (b) { b.click(); return true; } return false; })()`);
      await sleep(400);
      const plan = await ctx(`JSON.stringify(c.state.plan)`);
      expect(/threw it away/i.test(plan), `the edit did not reach the plan (saved with a button: ${saved})`);
      await audit('review-edit', w);
      await expectFeedback('edit_text', 'Edit');
    });
    await step('Review: Change module offers module types and logs change_module', async () => {
      const target = await ctx(`(${PAGE_BEATS}(c.state.plan).find(b => b.module && b.module.type) || {}).id`);
      expect(target, 'no module beat in the plan');
      const before = await ctx(`(${PAGE_BEATS}(c.state.plan).find(b => b.id === ${JSON.stringify(target)}) || {}).module.type`);
      await selectBeat(target);
      await sleep(200);
      // SIMPLE (2026-12-01): Module lives under Advanced in the scene panel.
      await evaluate(`(() => { const d = document.querySelector('#rm-scene-edit details[data-sb-adv]'); if (d) d.open = true; return 1; })()`);
      const SELECT = `[...document.querySelectorAll('#rm-scene-edit select[data-sb-module], #rm-beat-edit select[data-sb-module], #rm-scenes select[data-sb-module], #rm-scene-edit select[id^="rm-module"]')].filter(e => ${SHOWN}(e))`;
      if (!(await evaluate(`${SELECT}.length`).catch(() => 0))) await clickAction('/module/i', target, 'Change module');
      const OPTS = `[...document.querySelectorAll('[data-module-pick], [data-module-option], [role="menu"] [role="menuitemradio"], [role="menu"] [role="menuitem"], [role="listbox"] [role="option"], dialog[open] [data-module], #rm-scene-edit select[data-sb-module] option, #rm-scene-edit select[id^="rm-module"] option, #rm-beat-edit select option')].filter(e => e.tagName === 'OPTION' || ${SHOWN}(e))`;
      await waitFor(`${OPTS}.length >= 2`, 3000, 'module choices ([data-module-pick] / menu / listbox / select)');
      await audit('review-change-module', w);
      const picked = await evaluate(`(() => { const list = ${OPTS}; const id = e => e.dataset.modulePick || e.dataset.moduleOption || e.dataset.module || e.value || e.textContent.trim(); const o = list.find(e => id(e) && id(e) !== ${JSON.stringify(before)} && !/^(cancel|close|none)/i.test(id(e))); if (!o) return ''; if (o.tagName === 'OPTION') { const s = o.closest('select'); s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); } else o.click(); return id(o); })()`);
      expect(picked, 'no other module to pick');
      await sleep(400);
      const after = await ctx(`((${PAGE_BEATS}(c.state.plan).find(b => b.id === ${JSON.stringify(target)}) || {}).module || {}).type`);
      expect(after && after !== before, `module type stayed ${before} (picked ${picked})`);
      await expectFeedback('change_module', 'Change module');
    });
    await step('Review: Ask AI revises the reel and logs regenerate', async () => {
      expect(await visible('#rm-revise'), 'Ask AI (#rm-revise) is not shown');
      await typeInto('#rm-ask-input', 'Lead with the 21-point lead');
      await evaluate(`(document.querySelector('#rm-ask').requestSubmit(), 1)`);
      const voBefore = await ctx(`${PAGE_BEATS}(c.state.plan).map(b => b.vo).join(' ')`);
      await waitFor(`JSON.stringify(window.ReelMakerCtx.state.plan).includes('DALLAS LED BY')`, 6000, 'the revised plan (new headline)');
      expect((await ctx(`${PAGE_BEATS}(c.state.plan).map(b => b.vo).join(' ')`)) === voBefore, 'Ask AI changed the voiceover words (script-first: they stay word for word)');
      const rv = calls.find(c => c.mode === 'revise');
      expect(rv && /21-point/.test(rv.body.instruction), `revise instruction: ${rv && rv.body.instruction}`);
      expect(rv.body.plan && Array.isArray(rv.body.plan.chapters), 'Ask AI did not send the v4 plan');
      expect((await ctx('c.state.plan.esStyle')) === TREATMENT.recipe && (await ctx('Boolean(c.state.plan.treatment)')), 'revise dropped the director\'s treatment (plan.treatment / plan.esStyle)');
      await expectFeedback('regenerate', 'Ask AI');
    });
    await step('Review: Ask AI on one beat is scoped to that beat', async () => {
      const target = await ctx(`${PAGE_BEATS}(c.state.plan)[2].id`);
      await selectBeat(target);
      const n0 = calls.filter(c => c.mode === 'revise').length;
      // The beat's own Ask AI: a form in its editor ([data-sb-ask]), or an "Ask AI" control that focuses the main box.
      const formSel = `[data-sb-ask]`;
      if (await evaluate(`${SHOWN}(document.querySelector(${JSON.stringify(formSel)}))`)) {
        await evaluate(`(() => { const f = document.querySelector('[data-sb-ask]'); const i = f.querySelector('input, textarea'); i.value = 'Make this beat punchier'; i.dispatchEvent(new Event('input', { bubbles: true })); f.requestSubmit ? f.requestSubmit() : f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); return 1; })()`);
      } else await clickAction('/ask ai/i', target, 'Ask AI on a beat');
      await sleep(200);
      if (calls.filter(c => c.mode === 'revise').length === n0 && await visible('#rm-ask-input')) {
        await typeInto('#rm-ask-input', 'Make this beat punchier');
        await evaluate(`(document.querySelector('#rm-ask').requestSubmit(), 1)`);
      }
      const t1 = Date.now();
      while (Date.now() - t1 < 4000 && calls.filter(c => c.mode === 'revise').length === n0) await sleep(150);
      const rv = calls.filter(c => c.mode === 'revise')[n0];
      expect(rv, 'no revise call from the beat\'s Ask AI');
      const named = rv.body.beatId || rv.body.beat || rv.body.target || '';
      expect(named && (rv.body.scope === 'beat' || /beat/i.test(Object.keys(rv.body).join(' '))), `the beat's Ask AI is not scoped to a beat (keys: ${Object.keys(rv.body).join(',')})`);
      expect(named === target, `the beat's Ask AI went to beat ${named}, the picked beat is ${target} (the editor shows another beat than the one picked?)`);
      expect(rv.body.keepVo === true, 'the beat\'s Ask AI does not ask to keep the voiceover words (keepVo)');
    });
    await step('Review: Delete beat (if offered) logs delete_beat', async () => {
      const target = await ctx(`(${PAGE_BEATS}(c.state.plan)[3] || {}).id`);
      await selectBeat(target);
      await evaluate(`(() => { const d = document.querySelector('#rm-scene-edit details[data-sb-adv]'); if (d) d.open = true; return 1; })()`);
      if (!(await evaluate(`Boolean(${ACTION('/delete scene|^\\s*delete\\s*$/i', target)})`))) return;
      await clickAction('/delete scene|^\\s*delete\\s*$/i', target, 'Delete');
      await sleep(200);
      await evaluate(`(() => { const b = [...document.querySelectorAll('dialog[open] button, [role="alertdialog"] button')].find(x => /delete|remove|yes/i.test(x.textContent)); if (b) b.click(); return 1; })()`);
      await sleep(300);
      expect(!(await ctx(`${PAGE_BEATS}(c.state.plan).some(b => b.id === ${JSON.stringify(target)})`)), `beat ${target} is still in the plan`);
      await expectFeedback('delete_beat', 'Delete beat');
    });
    await audit('review-after-edits', w);
  }
  await step('Review: exactly three folds (across the Voice and More popovers): Voice, Captions, Details', async () => {
    const folds = await evaluate(`[...document.querySelectorAll('#rm-pane-edit details.rm-fold')].filter(d => !d.closest('.rm-itab').parentElement.hidden).map(d => d.id + ':' + d.querySelector('summary').textContent.replace(/\\s+/g, ' ').trim())`);
    expect(folds.map(f => f.split(':')[0]).join() === 'rm-voice,rm-captions,rm-details', `folds: ${folds.join(' | ')}`);
  });
  for (const fold of ['#rm-voice', '#rm-captions', '#rm-details']) {
    if (!(await visible(fold))) continue;
    await openFold(fold);
    await audit(`review-fold-${fold.slice(4)}`, w);
    await openFold(fold, false);
  }
  await step('Review: admin-only controls stay hidden for a non-admin', async () => {
    const admin = await ctx(`Boolean(c.state.admin || c.state.isAdmin || (c.state.config && c.state.config.admin))`);
    if (admin) return;
    const shown = await evaluate(`[...document.querySelectorAll('[data-admin]')].filter(e => ${SHOWN}(e)).map(e => e.id || e.className)`);
    expect(!shown.length, `admin controls shown: ${shown.join(', ')}`);
  });
  await step('Review: no old UI', async () => { const old = await oldShown(); expect(!old.length, `old UI shown: ${old.join(', ')}`); });

  if (first) {
    await step('stage: scrubber keys and its spoken value', async () => {
      await evaluate(`(window.ReelMakerCtx.seek(0), document.querySelector('#rm-scrub').focus(), 1)`);
      const t = () => evaluate(`Math.round(window.ReelMakerCtx.state.t)`);
      await press('ArrowRight'); expect(await t() === 33, `one frame: ${await t()}`);
      await press('ArrowRight', { shift: true }); expect(await t() === 1033, `one second: ${await t()}`);
      await press('Home'); expect(await t() === 0, `Home: ${await t()}`);
      const vt = await evaluate(`document.querySelector('#rm-scrub').getAttribute('aria-valuetext')`);
      expect(/chapter 1|scene 1 of \d+/i.test(vt), `scrubber valuetext: ${vt}`);
    });
  }

  // Export (+ export feedback).
  await step('Export step', async () => { await must('#rm-next'); await waitFor(`${SHOWN}(document.querySelector('#rm-pane-export'))`, 4000, 'Export step'); });
  await scrollTop();
  await audit('export-organic', w);
  await step('Export: one Export button plus Also export', async () => {
    const r = await evaluate(`({ exports: [...document.querySelectorAll('#rm-pane-export button')].filter(b => ${SHOWN}(b) && /^\\s*export\\b/i.test(b.textContent) && !b.closest('#rm-also')).length, primary: document.querySelector('#rm-export')?.matches('.es-btn--primary'), also: ${SHOWN}(document.querySelector('#rm-also')), alsoText: document.querySelector('#rm-also')?.textContent.replace(/\\s+/g, ' ') || '', target: ${SHOWN}(document.querySelector('#rm-target')), rights: ${SHOWN}(document.querySelector('#rm-rights, #rm-rights-table')) })`);
    expect(r.exports === 1, `${r.exports} Export buttons outside "Also export"`);
    expect(r.primary, '#rm-export is not the primary button');
    expect(r.also && /also export/i.test(r.alsoText), 'no "Also export" group');
    expect(r.target, 'no Organic / Paid toggle (#rm-target)');
    expect(r.rights, 'no rights summary');
  });
  await step('Paid ad', async () => { await must('#rm-target [data-target="paid"]'); await waitFor(`document.querySelector('#rm-target [data-target="paid"]').getAttribute('aria-checked') === 'true'`, 2000, 'paid picked'); });
  await audit('export-paid', w);
  if (first) {
    // MP4 export on a short test reel (one beat + the close): headless Chrome encodes frame by frame.
    await load();
    Object.assign(scenario, { clips: 'ok', critic: 'pass', motion: 'ok' });
    await step('Export: a one-sentence script makes a short reel', async () => {
      await makeReel({ style: 'hotseat', text: 'Lamar Jackson is the perfect cover for Eric DeCosta.' });
      await must('#rm-next');
      await waitFor(`${SHOWN}(document.querySelector('#rm-pane-export'))`, 4000, 'Export step');
    });
    await step('Export MP4 (and the export feedback event)', async () => {
      // Headless Chrome encodes frame by frame: allow 10x the reel's length + 30 s.
      const reelMs = Number(await ctx('(c.state.timeline && c.state.timeline.durationMs) || 0')) || 90000;
      const exportMs = Math.round(reelMs * 10 + 30000);
      await must('#rm-export');
      await waitFor(`!document.querySelector('#rm-files')?.hidden || /fail|cancel|fix/i.test(document.querySelector('#rm-export-status')?.textContent || '')`, exportMs, `exported file row (${Math.round(exportMs / 1000)} s for a ${Math.round(reelMs / 1000)} s reel)`).catch(async e => { throw new Error(e.message + ' (status: "' + (await evaluate(`(document.querySelector('#rm-export-status')?.textContent || '') + '" gate: "' + (document.querySelector('#rm-gate')?.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 200)`)) + '")'); });
      const st = await evaluate(`document.querySelector('#rm-export-status').textContent`);
      expect(/^Exported/.test(st), `export said: ${st}`);
      await expectFeedback('export', 'Export');
      const ex = await evaluate('window.__qaExported || []');
      expect(ex.some(e => e.tool === 'reels-studio' && /mp4|webm/i.test(String(e.format || ''))), `FrameUpTrack.exported() did not fire for the MP4 (${JSON.stringify(ex).slice(0, 160)})`);
    });
    await sleep(900);
    await audit('export-done', w);
  }

  // The Ready to post gate: no clip → not ready → "Find clips" → ready.
  await load();
  Object.assign(scenario, { clips: 'none-once', critic: 'pass' }); // later sourcing calls (Find clips) find them
  await step('Ready gate: a reel with no confirmed clip is not Ready to post and offers Find clips', async () => {
    await makeReel({ style: 'hotseat' });
    await sleep(1500);
    const t = await readyText();
    expect(!READY_RE.test(t), `a draft with no confirmed clip says "Ready to post": "${t}"`);
    expect(/needs clips|draft/i.test(t), `the badge does not say Needs clips / Draft: "${t}"`);
    if (!(await evaluate(`${FIND_CLIPS}.length`))) { await click('#rm-ready'); await sleep(200); }
    expect(/clip/i.test(t + ' ' + await checklistText()), `the badge / checklist does not say a clip is needed: "${t}" / ${await checklistText()}`);
    expect(await evaluate(`${FIND_CLIPS}.length`) >= 1, 'no "Find clips" action on the badge, its checklist or the beats');
  });
  await scrollTop();
  await audit('review-needs-clips', w);
  await step('Ready gate: Export holds or warns while there is no clip', async () => {
    await must('#rm-next');
    await sleep(300);
    const r = await evaluate(`({ gate: (document.querySelector('#rm-gate')?.textContent || '').replace(/\\s+/g, ' ').trim(), pane: (document.querySelector('#rm-pane-export')?.textContent || '').replace(/\\s+/g, ' '), held: document.querySelector('#rm-export')?.getAttribute('aria-disabled') === 'true' || Boolean(document.querySelector('#rm-export')?.disabled) })`);
    expect(r.held || /clip/i.test(r.gate) || /find clips|no clip|needs? (a )?clip/i.test(r.pane), `Export shows no clip warning or hold (gate "${r.gate.slice(0, 120)}")`);
    await audit('export-needs-clips', w);
    await must('#rm-back');
    await waitFor(inReview, 4000, 'back to Review');
  });
  await step('Ready gate: Find clips sources clips and the badge turns Ready to post', async () => {
    const n0 = calls.length;
    const ok = await evaluate(`(() => { const b = ${FIND_CLIPS}[0]; if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; })()`);
    expect(ok, 'no Find clips control');
    await waitFor(`/^\\s*ready to post/i.test((document.querySelector('#rm-ready')?.textContent || '').trim())`, 10000, '"Ready to post" after Find clips').catch(async e => { throw new Error(`${e.message} (badge "${await readyText()}"; new calls: ${calls.slice(n0).map(c => c.path.replace('/api/', '') + ':' + c.mode).join(', ')})`); });
    const sourcing = calls.slice(n0).filter(c => /media|clip/i.test(String(c.mode)) || c.path === '/api/video-ads');
    expect(sourcing.length >= 1, `Find clips made no sourcing call (calls: ${calls.slice(n0).map(c => c.mode).join(',')})`);
  });
  await audit('review-found-clips', w);

  // A failing critic keeps the badge from passing (fixes shown).
  await load();
  Object.assign(scenario, { clips: 'ok', critic: 'fail' });
  await step('Ready gate: a critic fail is not Ready to post and shows the fix', async () => {
    await makeReel({ style: 'outlier' });
    const t1 = Date.now();
    while (Date.now() - t1 < 6000 && !calls.some(c => c.mode === 'critique')) await sleep(150);
    expect(calls.some(c => c.mode === 'critique'), 'no critique call');
    await sleep(800);
    const t = await readyText();
    expect(!READY_RE.test(t), `the badge says "${t}" though the critic failed`);
    expect(/critic flagged|to fix|story needs work/i.test(t), `the badge does not say "Story needs work" / "N to fix": "${t}"`);
    await click('#rm-ready'); await sleep(200);
    const list = await checklistText();
    expect(/hook|21-point|critic|fix/i.test(list + ' ' + t), `the critic's fix is not shown: "${t}" / ${list}`);
  });
  await audit('review-critic-fail', w);
  scenario.critic = 'pass';

  // A beat that does not move keeps the badge from passing (clips and critic fine).
  await load();
  Object.assign(scenario, { clips: 'ok', critic: 'pass', motion: 'static' });
  await step('Ready gate: a static beat (motionOk false) is not Ready to post and names the beat', async () => {
    await makeReel({ style: 'breakdown' });
    await sleep(1500);
    const t = await readyText();
    expect(!READY_RE.test(t), `the badge says "${t}" though a beat does not move`);
    await click('#rm-ready'); await sleep(200);
    const list = await checklistText();
    expect(/mov|static|motion|still/i.test(list + ' ' + t), `the motion problem is not shown: "${t}" / ${list}`);
    expect(/\d+ static scene|static|to fix/i.test(t), `the badge does not count the static scene ("N static scenes"): "${t}"`);
  });
  await audit('review-static-beat', w);
  scenario.motion = 'ok';

  // The critic did not run (an error): never Ready to post (2026-11-30, owner:
  // a reel the AI critic did not check is not ready); "Check again with AI"
  // runs the review and the critic again and the badge turns Ready.
  await load();
  Object.assign(scenario, { clips: 'ok', critic: 'error', motion: 'ok' });
  await step('Ready gate: a critic that did not run is not Ready to post; "Check again with AI" clears it', async () => {
    await makeReel({ style: 'hotseat' });
    await waitFor(`/not checked by (the )?ai/i.test(document.querySelector('#rm-ready')?.textContent || '')`, 8000, '"Not checked by AI yet" with the critic down').catch(async e => { throw new Error(`${e.message} (badge "${await readyText()}"; checklist: ${await checklistText()})`); });
    const header = await evaluate(`(document.querySelector('#rm-statusline-text')?.textContent || '')`);
    expect(!/all checks pass/i.test(header) && !/^\s*Ready\b/.test(header), `the header line still says ready: "${header}"`);
    scenario.critic = 'pass';
    await evaluate(`document.querySelector('[data-recheck-ai]')?.click()`);
    await waitFor(`/^\s*ready to post/i.test((document.querySelector('#rm-ready')?.textContent || '').trim())`, 10000, '"Ready to post" after Check again with AI').catch(async e => { throw new Error(`${e.message} (badge "${await readyText()}"; checklist: ${await checklistText()})`); });
  });
  scenario.critic = 'pass';

  // Free mode (the server laid the script out by code; AI capped): never
  // Ready to post; it says "Built without AI" and offers Rebuild with AI.
  await load();
  Object.assign(scenario, { clips: 'ok', critic: 'pass', motion: 'ok', planSource: 'code' });
  await step('Ready gate: a reel laid out by code (free mode) is never Ready to post and offers Rebuild with AI', async () => {
    await makeReel({ style: 'hotseat' });
    await waitFor(`/without ai/i.test(document.querySelector('#rm-ready')?.textContent || '')`, 8000, '"Built without AI"').catch(async e => { throw new Error(`${e.message} (badge "${await readyText()}"; checklist: ${await checklistText()})`); });
    expect(await evaluate(`Boolean(document.querySelector('[data-rebuild-ai]'))`), 'no Rebuild with AI button');
    const header = await evaluate(`(document.querySelector('#rm-statusline-text')?.textContent || '')`);
    expect(!/all checks pass/i.test(header), `the header line says "all checks pass": "${header}"`);
  });
  delete scenario.planSource;
  scenario.critic = 'pass';

  // Try a different treatment: the same words, variant 1; nothing old shows while it builds; Undo puts the first back.
  // Then a plan with no treatment (the director lane not landed): the card says what the plan holds.
  // Then an old reel saved in a v4 style opens in that style (first width only).
  if (first) {
    await load();
    Object.assign(scenario, { clips: 'ok', critic: 'pass', treatment: true });
    await step('Try a different treatment: same script, variant 1, a clean Make view, Undo', async () => {
      await makeReel({ style: 'breakdown' });
      await waitFor(`/ready to post/i.test(document.querySelector('#rm-ready')?.textContent || '')`, 8000, '"Ready to post"');
      const first = await ctx('c.state.plan.treatment.summary');
      const n0 = calls.length;
      scenario.planDelay = 1500;
      await must('[data-treatment-retry]', 'Try a different treatment');
      await waitFor(`${SHOWN}(document.querySelector('#rm-making'))`, 3000, 'the Make view');
      const during = await evaluate(`({ chapters: document.querySelectorAll('#rm-making-chapters li').length, beats: document.querySelectorAll('#rm-beats [data-beat]').length, plan: Boolean(window.ReelMakerCtx.state.plan), review: ${SHOWN}(document.querySelector('#rm-pane-edit')) })`);
      expect(!during.chapters && !during.beats && !during.plan && !during.review, `the last reel shows while the new one builds: ${JSON.stringify(during)}`);
      scenario.planDelay = 0;
      await waitFor(inReview, 40000, 'Review after the new treatment');
      const pl = calls.slice(n0).find(c => c.mode === 'plan');
      expect(pl && pl.body.variant === 1, `the plan request sent variant ${pl && pl.body.variant} (want 1)`);
      expect(pl.body.avoid && pl.body.avoid.summary === TREATMENT.summary, `the plan request did not send the treatment on screen as avoid: ${JSON.stringify(pl.body.avoid || null).slice(0, 120)}`);
      const kept = await ctx('({ skin: c.state.plan.skin, esStyle: c.state.plan.esStyle })');
      expect(kept.skin === 'scrapbook' && kept.esStyle === 'casefile', `the page overwrote the new treatment's skin / esStyle: ${JSON.stringify(kept)}`);
      expect(String(pl.body.script || '').replace(/\s+/g, ' ').trim() === BRIEF, 'a new treatment changed the script');
      const second = await ctx('c.state.plan.treatment.summary');
      expect(second !== first && /^Treatment 1/.test(second), `the card did not take the new treatment: ${second}`);
      const undo = await evaluate(`(() => { const b = [...document.querySelectorAll('#rm-toasts button')].find(x => /undo/i.test(x.textContent)); if (!b) return false; b.click(); return true; })()`);
      expect(undo, 'no Undo on the new-treatment toast');
      await waitFor(`window.ReelMakerCtx.state.plan && window.ReelMakerCtx.state.plan.treatment && window.ReelMakerCtx.state.plan.treatment.summary === ${JSON.stringify(TREATMENT.summary)}`, 6000, 'the first treatment back after Undo');
    });
    await scrollTop();
    await audit('review-new-treatment', w);
    await load();
    Object.assign(scenario, { clips: 'ok', critic: 'pass', treatment: false });
    await step('no plan.treatment: the card says what the plan holds (chapters, data), never a made-up reason', async () => {
      await makeReel({ style: 'outlier' });
      const t = await evaluate(`document.querySelector('#rm-treatment').textContent.replace(/\\s+/g, ' ')`);
      expect(/what the ai planned/i.test(t) && /in this plan/i.test(t) && !/\bwhy\b/i.test(t), `card: ${t.slice(0, 200)}`);
      expect(/chapters?:|scenes? built/i.test(t), `no summary from the chapters: ${t.slice(0, 160)}`);
    });
    scenario.treatment = true;
    await step('an old reel saved in Hot Seat opens in Hot Seat', async () => {
      const plan = fixturePlan('hotseat', 'full', '');
      plan.esStyle = 'hotseat'; delete plan.treatment;
      await ctx(`(c.restore({ id: 'qa-old-hotseat', status: 'draft', timeline: { v: 1, plan: ${JSON.stringify(plan)}, corpus: '', sources: [], photos: {}, assets: {}, planSource: 'ai' } }), 1)`);
      await waitFor(inReview, 6000, 'Review for the old reel');
      expect((await ctx('c.state.plan.esStyle')) === 'hotseat', `the old reel's style became ${await ctx('c.state.plan.esStyle')}`);
      expect(await visible('#rm-treatment'), 'the plan card is not shown for an old reel');
    });
  }

  // Script mode: the person's words, never rewritten.
  await load();
  scenario.planFrom = 'server';
  const SCRIPT = 'Dallas was up 21. They lost on a 59-yard field goal with two seconds left. Everyone blames the fourth down. It was not the fourth down.';
  await step('script mode keeps the words (and the page holds a v4 plan)', async () => {
    expect(await evaluate(`Boolean(document.querySelector('#rm-script-mode'))`), 'no "Use my exact words" switch (#rm-script-mode)');
    await makeReel({ style: 'breakdown', text: SCRIPT, script: true });
    const vo = await ctx(`${PAGE_BEATS}(c.state.plan).map(b => b.vo).filter(Boolean).join(' ')`);
    expect(vo.replace(/\*/g, '') === SCRIPT, `VO changed: ${vo}`);
    expect((await ctx('c.state.plan.v')) === 4, `the script plan is not v4 in the page (v ${await ctx('c.state.plan.v')}; ReelES.toV4 should convert it)`);
  });
  await scrollTop();
  await audit('script-review', w);

  // Trends empty / error, free mode, server offline.
  Object.assign(scenario, { trends: 'empty' }); await load(); await sleep(400); await audit('create-trends-empty', w);
  Object.assign(scenario, { trends: 'error' }); await load(); await sleep(400); await audit('create-trends-error', w);
  Object.assign(scenario, { trends: 'ok', config: 'free' }); await load(); await sleep(600);
  await audit('free-create', w);
  await step('free mode make', async () => { await makeReel({ style: 'outlier', text: 'Victor Wembanyama has 5+ blocks in 9 straight games, the longest streak since 1985-86.' }); });
  await scrollTop();
  await audit('free-review', w);
  Object.assign(scenario, { config: 'offline' }); await load(); await sleep(600);
  await audit('offline-create', w);
  await step('offline draft', async () => { await makeReel({ style: 'breakdown', text: 'Scottie Scheffler won the Masters by four shots for his third major.' }); });
  await scrollTop();
  await audit('offline-review', w);
  Object.assign(scenario, { config: 'ok', planFrom: 'fixture' });
  if (Date.now() - t0 > 900000 && w !== WIDTHS[WIDTHS.length - 1]) { behaviour.push('time budget hit: some widths not swept'); break; }
}

cleanup();
if (MEASURE) fs.writeFileSync(MEASURE, JSON.stringify(measures, null, 1));
const bad = results.filter(r => r.issues.length);
const warnTotal = results.reduce((n, r) => n + r.warns.length, 0);
for (const r of bad) console.log(`FAIL ${r.width}/${r.theme}/${r.state}: ${[...new Set(r.issues)].join(' | ')}`);
for (const b of [...new Set(behaviour)]) console.log(`FAIL behaviour: ${b}`);
if (process.env.REELS_WARN) for (const r of results.filter(x => x.warns.length)) console.log(`warn ${r.width}/${r.theme}/${r.state}: ${[...new Set(r.warns)].join(' | ')}`);
console.log(`reels ui: ${stateCount} states swept (${WIDTHS.join('/')} × light/dark), ${bad.length} with problems, ${behaviour.length} behaviour failures, ${warnTotal} off-grid spacing notes, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(bad.length || behaviour.length ? 1 : 0);
