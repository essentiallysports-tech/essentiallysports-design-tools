// NFL Scorecard "Cut out + ES black & white", offline.
// Part A: fi-render.js with a see-through GPT image guide (a small licensed ES
// fixture: Patrick Queen, Steelers, and its real GPT Image 2.6 Sunburst cut-out,
// 240 px wide) and placeCutout's layouts on synthetic cut-outs.
// Part B: /api/fi-restyle op 'cutout' with global fetch stubbed (Supabase auth,
// caps, ES CDN, Gateway). Never calls the Gateway.
// Part C: wiring (template flag, page script, cache keys, nl-cutout.js links).
// Run: perl -e 'alarm 300; exec @ARGV' node scripts/test-nl-scorecard.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`ok   ${name}`);
}

// ─── Part A: fi-render.js ───────────────────────────────────────────────
const F = require(path.join(root, 'fi-render.js'));
function fixture(name) {
  const buf = zlib.gunzipSync(readFileSync(path.join(root, 'scripts/fixtures/fi', `${name}.rgba.gz`)));
  const width = buf.readUInt32LE(0);
  const height = buf.readUInt32LE(4);
  return { width, height, data: new Uint8ClampedArray(buf.buffer.slice(buf.byteOffset + 8, buf.byteOffset + 8 + width * height * 4)) };
}
const queenSrc = fixture('queen-src');
const queenGpt = fixture('queen-gpt');

// A see-through cut-out: an opaque rectangle (x0..x1, y0..y1) in a clear image.
function cutout(w, h, [x0, y0, x1, y1], rgb = [200, 40, 40]) {
  const img = F.makeImage(w, h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * w + x) * 4;
    img.data[i] = rgb[0]; img.data[i + 1] = rgb[1] + (y % 7); img.data[i + 2] = rgb[2]; img.data[i + 3] = 255;
  }
  return img;
}
const alphaAt = (img, x, y) => img.data[(y * img.width + x) * 4 + 3];

await check('a see-through GPT guide is its own silhouette (no grey flood fill)', () => {
  assert.equal(F.hasTransparency(queenGpt), true);
  assert.equal(F.hasTransparency(queenSrc), false, 'an opaque photo has no cut-out of its own');
  const sil = F.alphaSilhouette(queenGpt);
  assert.ok(sil.removedShare > 0.3 && sil.removedShare < 0.9, `background share ${sil.removedShare}`);
  assert.ok([...sil.alpha].every(v => v === 0 || v === 255), 'hard alpha');
});

await check('real fixture: the GPT guide lines up with the photo (s = 1, no shift), kit kept, people only', () => {
  const prep = F.prepareSubject({ src: queenSrc, ai: queenGpt });
  assert.equal(prep.guide, 'alpha');
  assert.equal(prep.aligned, true, `aligned (score ${prep.score})`);
  assert.ok(prep.score >= 0.85, `line-up score ${prep.score}`);
  assert.ok(Math.abs(prep.reg.s - 1) < 0.02 && Math.abs(prep.reg.dx) < 0.01 && Math.abs(prep.reg.dy) < 0.01, `no reframe ${JSON.stringify(prep.reg)}`);
  assert.ok(prep.keepShare > 0.02 && prep.keepShare < 0.4, `gold kit kept, black kit and skin grey (${prep.keepShare})`);
  let inside = 0;
  for (let p = 0; p < prep.alpha.length; p++) if (prep.alpha[p] > 128) inside++;
  const share = inside / prep.alpha.length;
  assert.ok(share > 0.1 && share < 0.7, `cut-out share ${share}`);
});

await check('original mode: every visible pixel is the graded photo, never the AI image (faces never redrawn)', () => {
  const prep = F.prepareSubject({ src: queenSrc, ai: queenGpt });
  const r = F.renderSubject({ src: queenSrc, ai: queenGpt, prepared: prep, mode: 'original', preset: 'es' });
  assert.equal(r.mode, 'original');
  const expected = F.gradeWithKeep(queenSrc, prep.keep, prep.alpha, 'es');
  let compared = 0; let same = 0;
  for (let p = 0; p < prep.alpha.length; p++) {
    if (r.img.data[p * 4 + 3] < 250) continue; // the edge ring is defringed from inside pixels
    compared++;
    const i = p * 4;
    if (Math.abs(r.img.data[i] - expected.data[i]) <= 1 && Math.abs(r.img.data[i + 1] - expected.data[i + 1]) <= 1 && Math.abs(r.img.data[i + 2] - expected.data[i + 2]) <= 1) same++;
  }
  assert.ok(compared > 1000 && same === compared, `${same} / ${compared} inside pixels are the graded photo`);
});

await check('placeCutout: an upper-body shot fills the height with heads near the top; a short one runs its last row to the bottom edge', () => {
  // Bodies run off the photo's bottom edge (open), centred, clear of the sides.
  const tall = F.placeCutout(cutout(800, 600, [300, 80, 500, 600]), { width: 1425, height: 663 });
  assert.equal(tall.cut.bottom, true);
  assert.ok(Math.abs(tall.box.y - 0.03 * 663) < 1, `heads near the top (${tall.box.y})`);
  assert.ok(tall.box.y + tall.box.h >= 662, 'fills the height');
  assert.equal(tall.extended, false);
  assert.ok(Math.abs(tall.box.x + tall.box.w / 2 - 712.5) < 1, 'centred');
  // A wide group stops short of the bottom: the last row continues, opaque.
  const wide = F.placeCutout(cutout(600, 200, [40, 100, 560, 200]), { width: 1425, height: 663 });
  assert.equal(wide.extended, true);
  const endY = Math.ceil(wide.box.y + wide.box.h);
  assert.ok(endY < 600, `bodies end at ${endY}`);
  const x = Math.round(wide.box.x + wide.box.w / 2);
  assert.equal(alphaAt(wide.image, x, 662), 255, 'extension reaches the bottom edge');
  assert.equal(alphaAt(wide.image, x, endY + 20), 255, 'opaque below the bodies');
  const left = Math.floor(wide.box.x) - 3;
  assert.equal(alphaAt(wide.image, left, 662), 0, 'nothing outside the bodies');
  const a = (wide.image.width * 640 + x) * 4; const b = (wide.image.width * 662 + x) * 4;
  assert.deepEqual([...wide.image.data.slice(a, a + 3)], [...wide.image.data.slice(b, b + 3)], 'one repeated row');
});

await check('placeCutout: a whole person stands on the bottom edge; side and top cuts run off that edge of the slot', () => {
  const whole = F.placeCutout(cutout(800, 800, [300, 80, 500, 720]), { width: 1425, height: 663 });
  assert.equal(whole.cut.bottom, false);
  assert.equal(whole.extended, false);
  assert.ok(Math.abs(whole.box.y + whole.box.h - 663) < 1, 'feet on the bottom edge');
  const right = F.placeCutout(cutout(400, 300, [200, 40, 400, 300]), { width: 1425, height: 663 });
  assert.equal(right.cut.right, true);
  assert.ok(Math.abs(right.box.x + right.box.w - 1425) < 1, 'runs off the right edge');
  const leftCut = F.placeCutout(cutout(400, 300, [0, 40, 180, 300]), { width: 1425, height: 663 });
  assert.ok(Math.abs(leftCut.box.x) < 1, 'runs off the left edge');
  const both = F.placeCutout(cutout(800, 600, [0, 0, 800, 600]), { width: 1425, height: 663 });
  assert.equal(both.cut.left && both.cut.right && both.cut.top, true);
  assert.ok(both.box.w >= 1424 && Math.abs(both.box.x) < 1 && Math.abs(both.box.y) < 1, `fills the width from the top (${JSON.stringify(both.box)})`);
  assert.equal(alphaAt(both.image, 2, 2), 255, 'no gap at the top-left corner');
  assert.equal(F.placeCutout(F.makeImage(50, 50), { width: 100, height: 50 }), null, 'empty cut-out');
});

await check('placeCutout: enlargement is capped at 2x and flagged soft past 1.6x', () => {
  const small = F.placeCutout(cutout(100, 60, [40, 10, 60, 60]), { width: 1425, height: 663 });
  assert.ok(small.scale <= 2 + 1e-9, `scale ${small.scale}`);
  assert.equal(small.upscale, true);
  assert.equal(small.extended, true, 'capped short of the bottom: the row runs on');
});

await check('Hero FI (grey Gemini guide) path is unchanged: a fixture still lines up with the flood fill', () => {
  const src = fixture('manning-src');
  const ai = fixture('manning-ai');
  assert.equal(F.hasTransparency(ai), false);
  const prep = F.prepareSubject({ src, ai });
  assert.equal(prep.guide, 'grey');
  assert.equal(prep.aligned, true);
});

// ─── Part B: /api/fi-restyle op 'cutout' ────────────────────────────────
process.env.SUPABASE_URL = 'https://db.example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'pk-test';
const KEY_SENTINEL = 'gw-SECRET-sentinel-456';
process.env.AI_GATEWAY_API_KEY = KEY_SENTINEL;
for (const name of ['GENERATE_AI', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'SUPABASE_SERVICE_ROLE_KEY', 'FRAMEUP_AI_SHARED_CACHE', 'AI_FAIL_CLOSED', 'AI_ECONOMY', 'AI_ROUTING', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'VERCEL', 'NETLIFY', 'AWS_LAMBDA_FUNCTION_NAME', 'FRAMEUP_FI', 'FRAMEUP_NL_CUTOUT', 'AI_NL_CUTOUT_MODEL']) delete process.env[name];

const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, 0x4A, 0x46, 0x49, 0x46, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const PNG_B64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3]).toString('base64');
let weeklyUsd = 0;
let gatewayCalls = [];
let usageRows = [];
let cdnCalls = 0;
let gatewayReply;
let gatewayHang = false;
const okReply = () => ({ status: 200, body: { created: 1, data: [{ b64_json: PNG_B64 }], usage: { input_tokens: 1249, output_tokens: 1132 }, providerMetadata: { gateway: { cost: '0.043445' } } } });
const jsonReply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  const auth = String(options.headers?.Authorization || options.headers?.authorization || '');
  if (href === 'https://db.example.supabase.co/auth/v1/user') {
    if (auth === 'Bearer admin-tok') return jsonReply(200, { id: 'a', email: 'admin@essentiallysports.com' });
    if (auth === 'Bearer user-tok') return jsonReply(200, { id: 'u', email: 'designer@essentiallysports.com' });
    if (auth === 'Bearer outside-tok') return jsonReply(200, { id: 'o', email: 'someone@gmail.com' });
    return jsonReply(401, { error: 'bad token' });
  }
  if (href.endsWith('/rest/v1/rpc/is_es_designer_admin')) return jsonReply(200, auth === 'Bearer admin-tok');
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_calls_last_hour')) return jsonReply(200, 0);
  if (href.endsWith('/rest/v1/rpc/frameup_my_ai_spend')) return jsonReply(200, [{ total_usd: weeklyUsd }]);
  if (href.endsWith('/rest/v1/rpc/frameup_team_ai_spend')) return jsonReply(200, [{ total_usd: 0 }]);
  if (href.includes('/rest/v1/frameup_ai_usage')) { usageRows.push(JSON.parse(options.body)); return new Response('', { status: 201 }); }
  if (href.startsWith('https://image-cdn.essentiallysports.com/')) { cdnCalls++; return new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } }); }
  if (href.startsWith('https://ai-gateway.vercel.sh/')) {
    const body = JSON.parse(options.body);
    gatewayCalls.push({ href, body });
    if (gatewayHang) {
      return new Promise((_, reject) => {
        const signal = options.signal;
        const fail = () => reject(signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (signal?.aborted) fail(); else signal?.addEventListener('abort', fail, { once: true });
      });
    }
    const reply = gatewayReply(body);
    return jsonReply(reply.status, reply.body);
  }
  throw new Error(`unexpected fetch ${href}`);
};
const logs = [];
for (const level of ['log', 'warn', 'error']) {
  const original = console[level];
  console[level] = (...args) => { logs.push(args.map(String).join(' ')); if (level === 'log') original(...args); };
}
const FI = require(path.join(root, 'netlify/functions/fi-restyle.js'));
const T = FI._test;
const bodies = [];
async function call({ method = 'POST', token = 'user-tok', body = null } = {}) {
  const res = await FI.handler({ httpMethod: method, headers: token ? { authorization: `Bearer ${token}` } : {}, queryStringParameters: {}, body: body == null ? null : JSON.stringify(body) });
  bodies.push(res.body || '');
  return { ...res, json: res.body ? JSON.parse(res.body) : null };
}
function fresh() { gatewayCalls = []; usageRows = []; cdnCalls = 0; weeklyUsd = 0; T.cache.clear(); T.recent.clear(); gatewayHang = false; gatewayReply = okReply; }
const ES_PHOTO = 'https://image-cdn.essentiallysports.com/wp-content/uploads/test-scorecard.jpg';

await check('cut-out: any ES person (not admin-only like Hero FI); 401 without a session, non-ES refused', async () => {
  fresh();
  assert.equal((await call({ token: '', body: { op: 'cutout', imageUrl: ES_PHOTO } })).statusCode, 401);
  const outside = await call({ token: 'outside-tok', body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.ok([401, 403].includes(outside.statusCode));
  const user = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(user.statusCode, 200, user.body);
  const hero = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(hero.statusCode, 403, 'Hero FI restyle stays admin-only');
  assert.equal(T.FI_ACCESS, 'admins');
  assert.equal(T.CUTOUT.access, true);
});

await check('cut-out: one GPT image edit, see-through PNG, high input fidelity, size from the photo shape', async () => {
  fresh();
  const res = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json.image, `data:image/png;base64,${PNG_B64}`);
  assert.equal(res.json.model, 'openai/gpt-image-2.6-sunburst');
  assert.equal(res.json.cached, false);
  assert.match(res.json.disclosure, /every pixel shown is from the photo/);
  assert.equal(cdnCalls, 1, 'the server fetches the ES photo itself');
  assert.equal(gatewayCalls.length, 1);
  const { href, body } = gatewayCalls[0];
  assert.match(href, /\/images\/edits$/);
  assert.equal(body.model, 'openai/gpt-image-2.6-sunburst');
  assert.equal(body.background, 'transparent');
  assert.equal(body.output_format, 'png');
  assert.equal(body.input_fidelity, 'high');
  assert.equal(body.quality, 'medium');
  assert.equal(body.size, '1536x1024');
  assert.match(body.images[0].image_url, /^data:image\/jpeg;base64,/);
  assert.match(body.prompt, /Keep the same people, poses, framing/);
  assert.match(body.prompt, /fully transparent/);
  assert.match(body.prompt, /helmet shells/);
  assert.equal(T.cutoutSize(0.66), '1024x1536');
  assert.equal(T.cutoutSize(1), '1024x1024');
  assert.equal(T.cutoutSize('x'), '1536x1024');
});

await check('cut-out cost: the Gateway cost from providerMetadata, logged as fi-cutout (counts in the weekly caps)', async () => {
  fresh();
  const res = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.equal(res.json.costUsd, 0.043445);
  const row = usageRows.find(r => r.feature === 'fi-cutout' && r.ok);
  assert.ok(row, 'usage row');
  assert.equal(row.cost_usd, 0.043445);
  assert.equal(row.images, 1);
  assert.equal(row.user_email, 'designer@essentiallysports.com');
  gatewayReply = () => ({ status: 200, body: { data: [{ b64_json: PNG_B64 }] } });
  T.cache.clear();
  const listed = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.equal(listed.json.costUsd, 0.044, 'list price when the Gateway gives no cost');
});

await check('cut-out cache: the same photo and shape is free the second time (no Gateway call, not counted)', async () => {
  fresh();
  await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  const again = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 1.5 } });
  assert.equal(again.json.cached, true);
  assert.equal(again.json.costUsd, 0);
  assert.equal(gatewayCalls.length, 1);
  assert.equal(T.recent.get('designer@essentiallysports.com').length, 1);
  await call({ body: { op: 'cutout', imageUrl: ES_PHOTO, aspect: 0.6 } });
  assert.equal(gatewayCalls.length, 2, 'another output shape is another edit');
});

await check('cut-out rights: ES photos only by link; uploads need credit and the rights confirmation', async () => {
  fresh();
  for (const imageUrl of ['https://example.com/a.jpg', 'https://image-cdn.essentiallysports.com.evil.com/a.jpg']) {
    assert.equal((await call({ body: { op: 'cutout', imageUrl } })).statusCode, 400, imageUrl);
  }
  const upload = `data:image/jpeg;base64,${JPEG.toString('base64')}`;
  assert.equal((await call({ body: { op: 'cutout', imageDataUrl: upload, credit: 'Imago' } })).statusCode, 400, 'no rights');
  assert.equal((await call({ body: { op: 'cutout', imageDataUrl: upload, rightsConfirmed: true } })).statusCode, 400, 'no credit');
  assert.equal(gatewayCalls.length, 0);
  const ok = await call({ body: { op: 'cutout', imageDataUrl: upload, credit: 'Imago', rightsConfirmed: true } });
  assert.equal(ok.statusCode, 200);
});

await check('cut-out off switch, free mode and budget: no Gateway call, the page keeps the plain photo', async () => {
  fresh();
  process.env.FRAMEUP_NL_CUTOUT = 'off';
  const off = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  delete process.env.FRAMEUP_NL_CUTOUT;
  assert.equal(off.statusCode, 404);
  assert.equal(off.json.reason, 'off');
  weeklyUsd = 999;
  const free = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.equal(free.statusCode, 200);
  assert.equal(free.json.skipped, true);
  assert.ok(!free.json.image);
  assert.equal(gatewayCalls.length, 0);
  weeklyUsd = 0;
  gatewayReply = () => ({ status: 402, body: { error: { message: 'Your spending limit has been reached' } } });
  const budget = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.ok([200, 503].includes(budget.statusCode), `budget reply ${budget.statusCode}`);
  if (budget.statusCode === 503) assert.match(budget.json.error, /plain photo is kept/);
});

await check('cut-out failures: calm JSON, "the plain photo is kept"; a hang ends inside the budget and is logged at list price', async () => {
  fresh();
  gatewayReply = () => ({ status: 500, body: { error: { message: 'upstream' } } });
  const down = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  assert.equal(down.statusCode, 502);
  assert.match(down.json.error, /plain photo is kept/);
  fresh();
  const saved = { ...T.TIMING };
  const savedCut = T.CUTOUT.timeoutMs;
  Object.assign(T.TIMING, { budgetMs: 1500, minStartMs: 300, marginMs: 50 });
  gatewayHang = true;
  const keepAlive = setInterval(() => {}, 50);
  const started = Date.now();
  const res = await call({ body: { op: 'cutout', imageUrl: ES_PHOTO } });
  clearInterval(keepAlive);
  Object.assign(T.TIMING, saved);
  assert.equal(T.CUTOUT.timeoutMs, savedCut);
  assert.ok(Date.now() - started < 2000, `answered inside the budget (${Date.now() - started} ms)`);
  assert.equal(res.statusCode, 504);
  assert.match(res.json.error, /took too long/);
  const row = usageRows.find(r => r.feature === 'fi-cutout' && r.ok === false);
  assert.ok(row && row.cost_usd === 0.044 && /estimated/.test(row.error), 'timeout logged at list price');
  assert.equal(gatewayCalls.length, 1, 'no second model');
});

await check('routing, price table and feature label for fi-cutout', () => {
  const gw = require(path.join(root, 'netlify/functions/_ai-gateway.js'));
  assert.equal(gw.routeFor({ feature: 'fi-cutout' }).tier, 'image');
  assert.equal(gw.IMAGE_PRICES['openai/gpt-image-2.6-sunburst'], 0.044);
  assert.match(gw.featureOffMessage('fi-cutout'), /cut-out/i);
});

await check('no secret in any reply or log line', () => {
  const all = [...bodies, ...logs].join('\n');
  assert.ok(!all.includes(KEY_SENTINEL), 'gateway key leaked');
});

// ─── Part C: wiring ─────────────────────────────────────────────────────
await check('template: the Scorecard photo slot offers the cut-out (on by default), listed under Scorecards', () => {
  const sandbox = { window: {}, console };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(root, 'infographic-templates.js'), 'utf8'), sandbox);
  const list = sandbox.window.ES_INFOGRAPHIC_TEMPLATES || sandbox.ES_INFOGRAPHIC_TEMPLATES;
  const template = (Array.isArray(list) ? list : Object.values(list || {})).find(t => t.id === 'nfl-scorecard');
  assert.ok(template, 'nfl-scorecard template');
  assert.equal(template.menu, 'scorecards');
  const photo = template.layers.find(l => l.type === 'photo');
  assert.equal(photo.aiCutout, true);
  assert.equal(photo.fit, 'auto');
  assert.equal(photo.takesUpload, true);
  assert.deepEqual([photo.w, photo.h], [1425, 663]);
});

await check('page: nl-cutout.js loaded with a fresh key; Hero FI page takes the new fi-render.js key', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /<script src="nl-cutout\.js\?v=20261224-nlcut1"><\/script>/);
  assert.match(html, /infographic-templates\.js\?v=20261224-nlcut1/);
  assert.match(html, /studio-inspector\.css\?v=20261224-nlcut1/);
  const fi = readFileSync(path.join(root, 'fi-studio.html'), 'utf8');
  assert.match(fi, /fi-render\.js\?v=20261224-nlcut1/);
  const tool = readFileSync(path.join(root, 'nl-cutout.js'), 'utf8');
  assert.match(tool, /fi-render\.js\?v=20261224-nlcut1/, 'the lazy fi-render load uses the same key');
  assert.match(tool, /mode: 'original'/, 'original pixels only');
  assert.match(tool, /op: 'cutout'/);
  assert.doesNotMatch(tool, /mode: 'ai'/);
  // The panel: switch, rights for uploads, a status line, retry; plain photo kept.
  for (const text of ['Cut out + ES black & white', 'ES holds the rights to this photo', "setAttribute('aria-live', 'polite')", 'Try again', 'startInfographicCutout(template, layer)']) assert.ok(html.includes(text), text);
  assert.match(html, /getInfographicPhoto\(template, layer\) !== entry \|\| !cut\.on/, 'late results for a replaced photo are dropped');
});

await check('nl-cutout.js: ES Image Pool picks are sent by link, uploads are not', () => {
  const sandbox = { window: {}, location: { href: 'https://frameup.essentiallysports.com/index.html', origin: 'https://frameup.essentiallysports.com' }, URL, console };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(root, 'nl-cutout.js'), 'utf8'), sandbox);
  const { esSourceUrl } = sandbox.window.FrameUpNlCutout;
  const es = 'https://image-cdn.essentiallysports.com/wp-content/uploads/a.jpg';
  assert.equal(esSourceUrl(`/api/es-image-search?image=${encodeURIComponent(es)}`), es, 'the proxy link gives the ES photo');
  assert.equal(esSourceUrl(es), es);
  assert.equal(esSourceUrl('data:image/png;base64,AAAA'), '');
  assert.equal(esSourceUrl('blob:https://frameup.essentiallysports.com/123'), '');
  assert.equal(esSourceUrl('https://example.com/a.jpg'), '');
  assert.equal(esSourceUrl(`/api/es-image-search?image=${encodeURIComponent('https://example.com/a.jpg')}`), '');
});

console.log(`test-nl-scorecard: ${passed} checks passed`);
