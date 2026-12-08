// Hero FI (fi-render.js + netlify/functions/fi-restyle.js), offline.
// Part A: the pixel pipeline on small licensed ES fixtures (scripts/fixtures/fi,
// a photo and its cached Gemini restyle, 200 px wide). Part B: the endpoint
// with global fetch stubbed (Supabase auth, admin RPC, caps, ES CDN, Gateway).
// No network, never calls the Gateway.
// Run: perl -e 'alarm 300; exec @ARGV' node scripts/test-feature-image.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import crypto from 'node:crypto';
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
const fx = { manningSrc: fixture('manning-src'), manningAi: fixture('manning-ai'), burrowSrc: fixture('burrow-src'), burrowAi: fixture('burrow-ai'), dakSrc: fixture('dak-src'), dakAi: fixture('dak-ai') };
const solid = (w, h, rgb) => F.makeImage(w, h, [...rgb, 255]);

await check('grain is seeded, mean ~236, sd 4-6', () => {
  const a = F.grain(300, 200, { seed: 7 });
  const b = F.grain(300, 200, { seed: 7 });
  const c = F.grain(300, 200, { seed: 8 });
  const hash = x => crypto.createHash('sha1').update(x).digest('hex');
  assert.equal(hash(a), hash(b), 'same seed, same grain');
  assert.notEqual(hash(a), hash(c), 'other seed, other grain');
  const mean = a.reduce((s, v) => s + v, 0) / a.length;
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length);
  assert.ok(Math.abs(mean - 236) < 1.5, `mean ${mean}`);
  assert.ok(sd >= 4 && sd <= 6.5, `sd ${sd}`);
});

await check('fade matches the measured hero (D 45/50/70/82/87%, M black by 72%)', () => {
  const lum = (share, kind) => 236 * (1 - F.fadeAt(share, kind));
  assert.ok(Math.abs(lum(0.44, 'd') - 236) <= 6);
  assert.ok(Math.abs(lum(0.5, 'd') - 190) <= 6);
  assert.ok(Math.abs(lum(0.7, 'd') - 125) <= 6);
  assert.ok(Math.abs(lum(0.82, 'd') - 27) <= 6);
  assert.equal(lum(0.87, 'd'), 0);
  assert.equal(lum(0.99, 'd'), 0);
  assert.ok(lum(0.27, 'm') > 230 && lum(0.5, 'm') > 230, 'M light where the people are');
  assert.equal(lum(0.72, 'm'), 0);
  assert.equal(F.fadeAt(0.95, 'n'), 0, 'newsletter has no fade');
});

await check('grade gives neutral grey (zero chroma) on skin', () => {
  const skin = solid(40, 40, [205, 150, 120]);
  const out = F.gradeWithKeep(skin, null, null, 'es');
  for (let i = 0; i < out.data.length; i += 4) assert.ok(out.data[i] === out.data[i + 1] && out.data[i + 1] === out.data[i + 2]);
  const curveEs = F.curve('es');
  assert.ok(curveEs[40] < 40 && curveEs[215] > 215, 'contrast: darks darker, lights lighter');
});

await check('Manning: the AI guide lines up (score >= 0.6), keeps the orange jersey, greys the face', () => {
  const prep = F.prepareSubject({ src: fx.manningSrc, ai: fx.manningAi });
  assert.ok(prep.aligned, `aligned (score ${prep.score})`);
  assert.ok(prep.score >= F.ALIGN_MIN, `score ${prep.score}`);
  assert.equal(prep.cutout, 'ai');
  assert.ok(prep.keepShare > 0.1 && prep.keepShare < 0.7, `keep share ${prep.keepShare}`);
  const r = F.renderSubject({ src: fx.manningSrc, ai: fx.manningAi, prepared: prep });
  const { width: w, data: d } = r.img;
  const at = (fxs, fys) => { const i = (Math.round(fys * r.img.height) * w + Math.round(fxs * w)) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const jersey = at(0.33, 0.55); // left chest, burnt orange
  assert.ok(jersey[0] - jersey[2] > 40 && jersey[3] > 200, `jersey kept orange ${jersey}`);
  const face = at(0.47, 0.37); // cheek
  assert.ok(Math.max(face[0], face[1], face[2]) - Math.min(face[0], face[1], face[2]) <= 6 && face[3] > 200, `face is grey ${face}`);
  const crowd = at(0.04, 0.1); // top-left crowd
  assert.ok(crowd[3] < 40, `background cut out (alpha ${crowd[3]})`);
});

await check('Burrow: enclosed background (hands on hips) is cut out, not shown', () => {
  const prep = F.prepareSubject({ src: fx.burrowSrc, ai: fx.burrowAi });
  assert.ok(prep.aligned, `aligned (score ${prep.score})`);
  const sil = F.aiSilhouette(fx.burrowAi);
  assert.ok(sil.removedShare > 0.4, `most of the frame is background (${sil.removedShare})`);
});

await check('a mismatched pair scores far below a real one (< 0.5) and falls back to the rule', () => {
  const score = F.alignScore(fx.manningSrc, fx.burrowAi);
  assert.ok(score < 0.5, `mismatch score ${score}`);
  const flat = solid(120, 80, [236, 236, 236]);
  const prep = F.prepareSubject({ src: fx.manningSrc, ai: flat });
  assert.equal(prep.aligned, false, 'a blank AI image is never trusted');
  const r = F.renderSubject({ src: fx.manningSrc, ai: flat, prepared: prep });
  assert.equal(r.fallback, true);
  assert.ok(r.notes.join(' ').includes('Check colours'));
});

await check('rule fallback keeps blue and green, drops skin (known limit: orange)', () => {
  const blue = F.hueKeepFallback(solid(10, 10, [20, 60, 200]));
  const green = F.hueKeepFallback(solid(10, 10, [20, 140, 60]));
  const skin = F.hueKeepFallback(solid(10, 10, [205, 150, 120]));
  const orange = F.hueKeepFallback(solid(10, 10, [191, 87, 0]));
  assert.equal(blue[55], 255);
  assert.equal(green[55], 255);
  assert.equal(skin[55], 0);
  assert.equal(orange[55], 0, 'documented limit: burnt orange sits in the skin band');
  const picked = F.hueKeepFallback(solid(10, 10, [191, 87, 0]), { keepHues: [27] });
  assert.equal(picked[55], 255, 'the eyedropper hue brings it back');
});

// Synthetic cut-out: a "person" (head disc + shoulders) on transparent.
function person(w = 400, h = 500) {
  const img = F.makeImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const head = (x - w / 2) ** 2 + (y - 90) ** 2 < 60 ** 2;
    const body = y > 150 && Math.abs(x - w / 2) < 60 + (y - 150) * 0.6;
    if (head || body) { const i = (y * w + x) * 4; img.data[i] = 120; img.data[i + 1] = 120; img.data[i + 2] = 120; img.data[i + 3] = 255; }
  }
  return img;
}

await check('Dak: white shoulder panels next to the grey background survive the cut-out; specks dropped', () => {
  const at = (mask, img, x, y) => mask[Math.round(y * img.height) * img.width + Math.round(x * img.width)];
  const sil = F.aiSilhouette(fx.dakAi);
  for (const [x, y] of [[0.24, 0.5], [0.22, 0.52]]) assert.equal(at(sil.alpha, fx.dakAi, x, y), 255, `white shoulder kept at ${x},${y}`);
  assert.equal(at(sil.alpha, fx.dakAi, 0.05, 0.1), 0, 'background removed');
  // The old single loose tolerance (26, no flatness test) ate the panel.
  const old = F.aiSilhouette(fx.dakAi, { tolerance: 26, edge: 255 });
  assert.equal(at(old.alpha, fx.dakAi, 0.24, 0.5), 0, 'regression guard: the old rule removed it');
  const prep = F.prepareSubject({ src: fx.dakSrc, ai: fx.dakAi });
  assert.ok(prep.aligned, `aligned ${prep.score}`);
  assert.ok(at(prep.alpha, fx.dakSrc, 0.24, 0.5) > 200, 'shoulder in the photo-space cut-out');
  // A detached speck far from the person is dropped.
  const speck = { width: 120, height: 80, data: new Uint8ClampedArray(120 * 80 * 4) };
  for (let p = 0; p < 120 * 80; p++) { speck.data.set([232, 232, 230, 255], p * 4); }
  const paint = (x0, y0, x1, y1, rgb) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) speck.data.set([...rgb, 255], (y * 120 + x) * 4); };
  paint(40, 20, 80, 80, [40, 40, 90]); // the person, to the bottom edge
  paint(10, 50, 12, 52, [250, 250, 250]); // a 2x2 sliver
  const cut = F.aiSilhouette(speck);
  assert.equal(cut.alpha[51 * 120 + 11], 0, 'speck dropped');
  assert.equal(cut.alpha[50 * 120 + 60], 255, 'person kept');
});

await check('a tight photo is enlarged to reach the fade, never pushed below the lead head line', () => {
  // A chest-up photo: the body ends just under the shoulders.
  const tight = (k = 1) => {
    const w = 300 * k; const h = 260 * k;
    const img = F.makeImage(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const head = (x - w / 2) ** 2 + (y - 90 * k) ** 2 < (60 * k) ** 2;
      const body = y > 150 * k && Math.abs(x - w / 2) < 100 * k;
      if (head || body) img.data.set([120, 120, 120, 255], (y * w + x) * 4);
    }
    return img;
  };
  for (const target of [F.TARGETS.d, F.TARGETS.m]) {
    const boxes = F.layout([{ img: person(), lead: true }, { img: tight() }, { img: tight() }], target, F.VARIANTS[0]);
    const lead = boxes.find(b => b.lead);
    for (const b of boxes.filter(item => !item.lead)) {
      const line = Math.max(lead.headTop, F.LAYOUTS[target.kind].side.top * target.height);
      assert.ok(b.headTop <= line + 1, `side head ${b.headTop} not pushed below its line ${line} (${target.id})`);
      assert.ok(b.headW <= lead.headW + 1, 'side never larger than the lead');
    }
  }
  const big = tight(2);
  const one = F.layout([{ img: big, lead: true }], F.TARGETS.d, F.VARIANTS[0])[0];
  const plain = F.LAYOUTS.d.one.head * F.TARGETS.d.height / F.headInfo(big).width;
  assert.ok(one.scale > plain * 1.05, `enlarged (${one.scale} vs ${plain})`);
  assert.ok(Math.abs(one.headTop - F.LAYOUTS.d.one.top * F.TARGETS.d.height) < 2, 'head line kept, not moved down');
});

await check('layout for 1-4 people: heads >= 8% from the top, lead centred, larger and in front, inside the canvas', () => {
  for (let n = 1; n <= 4; n++) {
    const subjects = Array.from({ length: n }, (_, i) => ({ img: person(), lead: i === 0 }));
    for (const target of [F.TARGETS.d, F.TARGETS.m]) {
      const boxes = F.layout(subjects, target, F.VARIANTS[0]);
      assert.equal(boxes.length, n);
      const lead = boxes.find(b => b.lead);
      assert.equal(boxes[boxes.length - 1], lead, 'lead drawn last (in front)');
      // Odd counts (and every M) put the lead dead centre; even D counts use the most central slot.
      const centred = n % 2 === 1 || target.kind === 'm';
      assert.ok(Math.abs(lead.headCx - target.width / 2) < target.width * (centred ? 0.02 : 0.15), `lead centred (${target.id}, n=${n})`);
      for (const b of boxes) assert.ok(Math.abs(lead.headCx - target.width / 2) <= Math.abs(b.headCx - target.width / 2) + 1, 'lead is the most central');
      for (const b of boxes) {
        assert.ok(b.headTop >= target.height * F.LAYOUTS[target.kind].minTop - 1, `head top ${b.headTop} (${target.id}, n=${n})`);
        assert.ok(b.headCx > 0 && b.headCx < target.width, 'head inside the canvas');
        if (!b.lead) assert.ok(b.headW <= lead.headW + 1, 'lead is the largest');
      }
      if (target.kind === 'm' && n >= 3) {
        const sides = boxes.filter(b => !b.lead);
        assert.ok(sides.some(b => b.x < 0) && sides.some(b => b.x + b.w > target.width), 'M sides partly off the edges');
      }
    }
  }
  const left = F.layout([{ img: person(), lead: true }, { img: person() }], F.TARGETS.d, F.VARIANTS.find(v => v.id === 'left'));
  assert.ok(left.find(b => b.lead).headCx < F.TARGETS.d.width * 0.4, 'lead-left variant');
});

await check('composeFI: exact export sizes, grey paper top, solid black bottom (D, M), no fade (newsletter)', () => {
  const subjects = [{ img: person(), lead: true }];
  for (const id of ['d', 'm', 'newsletter']) {
    const t = F.TARGETS[id];
    const small = { ...t, width: Math.round(t.width / 8), height: Math.round(t.height / 8) };
    const { image } = F.composeFI(subjects, small, F.VARIANTS[0]);
    assert.equal(image.width, small.width);
    assert.equal(image.height, small.height);
    const px = (x, y) => image.data[(y * image.width + x) * 4];
    assert.ok(Math.abs(px(2, 2) - F.PAPER[t.kind]) < 20, `paper at top-left (${id}) ${px(2, 2)}`);
    if (t.kind !== 'n') assert.equal(px(2, image.height - 2), 0, `black at the bottom (${id})`);
    else assert.ok(px(2, image.height - 2) > 200, 'newsletter bottom stays paper');
  }
  assert.deepEqual([F.TARGETS.d.width, F.TARGETS.d.height, F.TARGETS.m.width, F.TARGETS.m.height, F.TARGETS.newsletter.width, F.TARGETS.newsletter.height], [2560, 1240, 1478, 2560, 1347, 654]);
});

await check('file names follow the WordPress convention; cost estimate', () => {
  assert.equal(F.fileName([{ name: 'Shedeur Sanders', expression: 'celebrating' }, { name: 'Joe Burrow', expression: 'angry' }], 'D'), 'Shedeur Sanders celebrating Joe Burrow angry D.jpg');
  assert.equal(F.fileName([], 'M'), 'Hero FI M.jpg');
  assert.equal(F.estimateUsd(3, 0.042), 0.13);
  assert.deepEqual(Object.keys(F.TARGETS), ['d', 'm', 'newsletter'], 'only the sizes the page ships');
  assert.deepEqual(F.VARIANTS.map(v => v.id), ['centre', 'left']);
});

// ─── Part B: /api/fi-restyle ────────────────────────────────────────────
process.env.SUPABASE_URL = 'https://db.example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'pk-test';
const KEY_SENTINEL = 'gw-SECRET-sentinel-123';
process.env.AI_GATEWAY_API_KEY = KEY_SENTINEL;
for (const name of ['GENERATE_AI', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'SUPABASE_SERVICE_ROLE_KEY', 'FRAMEUP_AI_SHARED_CACHE', 'AI_FAIL_CLOSED', 'AI_ECONOMY', 'AI_ROUTING', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'VERCEL', 'NETLIFY', 'AWS_LAMBDA_FUNCTION_NAME', 'FRAMEUP_FI', 'AI_FI_RESTYLE_MODEL', 'AI_FI_RESTYLE_FALLBACK_MODEL']) delete process.env[name];

const JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, 0x4A, 0x46, 0x49, 0x46, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const PNG_DATA_URL = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3]).toString('base64')}`;
let weeklyUsd = 0;
let gatewayCalls = [];
let gatewayReply = () => ({ status: 200, body: { choices: [{ message: { images: [{ image_url: { url: PNG_DATA_URL } }] } }], usage: { cost: 0.0422 } } });
let usageRows = [];
let cdnCalls = 0;
let gatewayHang = () => false;
let articlePages = {};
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
    if (gatewayHang(body)) {
      return new Promise((_, reject) => {
        const signal = options.signal;
        const fail = () => reject(signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (signal?.aborted) fail(); else signal?.addEventListener('abort', fail, { once: true });
      });
    }
    if (href.endsWith('/chat/completions') && !body.modalities) return jsonReply(200, { choices: [{ message: { content: '[{"name":"Joe Burrow","expression":"angry","team":"Bengals"},{"name":"Made Up Person","expression":"smiling"}]' } }], usage: { prompt_tokens: 50, completion_tokens: 30 } });
    const reply = gatewayReply(body);
    return jsonReply(reply.status, reply.body);
  }
  if (articlePages[href]) { const page = articlePages[href]; return new Response(page.body || '', { status: page.status || 200, headers: page.headers || { 'content-type': 'text/html' } }); }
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
async function call({ method = 'POST', token = 'admin-tok', body = null } = {}) {
  const res = await FI.handler({ httpMethod: method, headers: token ? { authorization: `Bearer ${token}` } : {}, queryStringParameters: {}, body: body == null ? null : JSON.stringify(body) });
  bodies.push(res.body || '');
  return { ...res, json: res.body ? JSON.parse(res.body) : null };
}
function fresh() { gatewayCalls = []; usageRows = []; cdnCalls = 0; weeklyUsd = 0; T.cache.clear(); T.recent.clear(); gatewayHang = () => false; articlePages = {}; gatewayReply = () => ({ status: 200, body: { choices: [{ message: { images: [{ image_url: { url: PNG_DATA_URL } }] } }], usage: { cost: 0.0422 } } }); }
const ES_PHOTO = 'https://image-cdn.essentiallysports.com/wp-content/uploads/test-photo.jpg';

await check('401 without a session, 403 for non-ES and for non-admins while FI_ACCESS is admins', async () => {
  fresh();
  assert.equal((await call({ token: '' , body: { op: 'restyle', imageUrl: ES_PHOTO } })).statusCode, 401);
  const outside = await call({ token: 'outside-tok', body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.ok([401, 403].includes(outside.statusCode));
  assert.equal(T.FI_ACCESS, 'admins');
  const user = await call({ token: 'user-tok', body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(user.statusCode, 403);
  assert.equal(user.json.reason, 'admins');
  assert.equal(gatewayCalls.length, 0);
});

await check('GET reports config to admins (no key), off switch answers 404', async () => {
  fresh();
  const res = await call({ method: 'GET' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.configured, true);
  assert.equal(res.json.model, 'google/gemini-nano-banana-2.1');
  assert.ok(res.json.perSubjectUsd > 0);
  process.env.FRAMEUP_FI = 'off';
  assert.equal((await call({ method: 'GET' })).statusCode, 404);
  delete process.env.FRAMEUP_FI;
});

await check('400 for a non-ES photo link and for uploads without rights or credit; 413 for oversized uploads', async () => {
  fresh();
  for (const imageUrl of ['https://example.com/a.jpg', 'http://image-cdn.essentiallysports.com/a.jpg', 'https://image-cdn.essentiallysports.com.evil.com/a.jpg']) {
    const res = await call({ body: { op: 'restyle', imageUrl } });
    assert.equal(res.statusCode, 400, imageUrl);
  }
  const upload = `data:image/jpeg;base64,${JPEG.toString('base64')}`;
  assert.equal((await call({ body: { op: 'restyle', imageDataUrl: upload, credit: 'Imago' } })).statusCode, 400, 'no rights');
  assert.equal((await call({ body: { op: 'restyle', imageDataUrl: upload, rightsConfirmed: true } })).statusCode, 400, 'no credit');
  const big = `data:image/jpeg;base64,${Buffer.alloc(T.MAX_UPLOAD_BYTES + 1024, 0xFF).toString('base64')}`;
  assert.equal((await call({ body: { op: 'restyle', imageDataUrl: big, credit: 'Imago', rightsConfirmed: true } })).statusCode, 413);
  const notImage = `data:image/png;base64,${Buffer.from('hello world').toString('base64')}`;
  assert.equal((await call({ body: { op: 'restyle', imageDataUrl: notImage, credit: 'Imago', rightsConfirmed: true } })).statusCode, 400, 'bytes must be an image');
  assert.equal(gatewayCalls.length, 0);
});

await check('restyle: server fetches the ES photo, one Gemini edit with the photo, logs fi-restyle at usage.cost', async () => {
  fresh();
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO, team: 'Bengals' } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.image, PNG_DATA_URL);
  assert.equal(res.json.model, 'google/gemini-nano-banana-2.1');
  assert.equal(res.json.costUsd, 0.0422);
  assert.equal(res.json.cached, false);
  assert.match(res.json.disclosure, /AI-restyled/);
  assert.equal(cdnCalls, 1);
  assert.equal(gatewayCalls.length, 1);
  const sent = gatewayCalls[0].body;
  assert.deepEqual(sent.modalities, ['text', 'image']);
  const parts = sent.messages[0].content;
  assert.equal(parts[0].type, 'text');
  assert.match(parts[0].text, /Keep the same person/);
  assert.match(parts[0].text, /Team colours to keep: Bengals\./);
  assert.equal(parts[1].type, 'image_url');
  assert.match(parts[1].image_url.url, /^data:image\/jpeg;base64,/);
  const row = usageRows.find(r => r.feature === 'fi-restyle' && r.ok);
  assert.ok(row, 'usage row');
  assert.equal(row.cost_usd, 0.0422);
  assert.equal(row.images, 1);
});

await check('list price when the Gateway gives no cost; cache hit costs 0 and makes no Gateway call', async () => {
  fresh();
  gatewayReply = () => ({ status: 200, body: { choices: [{ message: { images: [{ image_url: { url: PNG_DATA_URL } }] } }] } });
  const first = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(first.json.costUsd, 0.0336);
  const second = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(second.json.cached, true);
  assert.equal(second.json.costUsd, 0);
  assert.equal(gatewayCalls.length, 1);
});

await check('fallback model on a primary failure', async () => {
  fresh();
  gatewayReply = body => (body.model === 'google/gemini-nano-banana-2.1'
    ? { status: 500, body: { error: { message: 'upstream error' } } }
    : { status: 200, body: { choices: [{ message: { images: [{ image_url: { url: PNG_DATA_URL } }] } }], usage: { cost: 0.067 } } });
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.model, 'google/gemini-3.1-flash-image');
  assert.deepEqual(gatewayCalls.map(c => c.body.model), ['google/gemini-nano-banana-2.1', 'google/gemini-3.1-flash-image']);
  assert.ok(usageRows.some(r => r.ok === false && r.model === 'google/gemini-nano-banana-2.1'), 'the failed try is logged');
});

await check('both models fail: calm 502, no image', async () => {
  fresh();
  gatewayReply = () => ({ status: 500, body: { error: { message: 'down' } } });
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 502);
  assert.ok(!res.json.image);
});

await check('over the weekly cap: free mode skips the restyle (no Gateway call); subjects still answer by rule', async () => {
  fresh();
  weeklyUsd = 999;
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.mode, 'free');
  assert.equal(res.json.skipped, true);
  const subjects = await call({ body: { op: 'subjects', text: 'Joe Burrow loses it at Bengals sideline' } });
  assert.equal(subjects.statusCode, 200);
  assert.equal(subjects.json.subjects[0].name, 'Joe Burrow');
  assert.equal(subjects.json.source, 'rules');
  assert.equal(gatewayCalls.length, 0);
});

await check('per-person hourly restyle limit', async () => {
  fresh();
  for (let i = 0; i < 40; i++) T.recent.set('admin@essentiallysports.com', [...(T.recent.get('admin@essentiallysports.com') || []), Date.now()]);
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 429);
});

await check('subjects: names only from the headline (an invented name is dropped), headline returned verbatim', async () => {
  fresh();
  const text = 'NFL Sunday: Joe Burrow LOSES it at Bengals sideline — more';
  const res = await call({ body: { op: 'subjects', text } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.headline, text);
  assert.deepEqual(res.json.subjects.map(s => s.name), ['Joe Burrow']);
  assert.equal(res.json.subjects[0].expression, 'angry');
  assert.ok(usageRows.some(r => r.feature === 'fi-subjects'));
  const offsite = await call({ body: { op: 'subjects', text: 'https://example.com/story' } });
  assert.equal(offsite.statusCode, 400, 'only ES article links are read');
  assert.deepEqual(T.guessSubjects('Shedeur Sanders celebrates as Caitlin Clark smiles').map(s => s.name), ['Shedeur Sanders', 'Caitlin Clark']);
});

await check('a hanging primary: one shared deadline, no fallback started late, calm JSON 502, cost logged at list price', async () => {
  fresh();
  const saved = { ...T.TIMING };
  Object.assign(T.TIMING, { budgetMs: 1500, primaryMs: 600, fallbackMinMs: 1200, minStartMs: 300, marginMs: 50 });
  gatewayHang = body => body.model === 'google/gemini-nano-banana-2.1';
  const started = Date.now();
  const keepAlive = setInterval(() => {}, 50); // AbortSignal.timeout timers do not hold the event loop
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  clearInterval(keepAlive);
  Object.assign(T.TIMING, saved);
  assert.ok(Date.now() - started < 1500, `answered inside the budget (${Date.now() - started} ms)`);
  assert.equal(res.statusCode, 502);
  assert.ok(res.json.error, 'JSON error body');
  assert.deepEqual(gatewayCalls.map(c => c.body.model), ['google/gemini-nano-banana-2.1'], 'no fallback after a timeout');
  const row = usageRows.find(r => r.feature === 'fi-restyle' && r.ok === false);
  assert.ok(row, 'the timed-out call is logged');
  assert.equal(row.cost_usd, 0.0336, 'timeout counts the list price for the caps');
  assert.match(row.error, /estimated/);
});

await check('fallback only on fast failures: not on 429; the backup model price is reported', async () => {
  fresh();
  gatewayReply = () => ({ status: 429, body: { error: { message: 'rate limited' } } });
  const res = await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(res.statusCode, 502);
  assert.equal(gatewayCalls.length, 1, 'a 429 does not try the dearer backup');
  assert.ok(usageRows.every(r => r.cost_usd === 0 || r.ok), 'an HTTP error costs 0');
  const config = await call({ method: 'GET' });
  assert.equal(config.json.fallbackUsd, 0.067);
  assert.equal(config.json.promptVersion, T.PROMPT_VERSION);
});

await check('the per-person limit counts paid calls only (bad input and cache hits are free)', async () => {
  fresh();
  await call({ body: { op: 'restyle', imageUrl: 'https://example.com/a.jpg' } });
  assert.equal((T.recent.get('admin@essentiallysports.com') || []).length, 0, 'bad input not counted');
  await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  await call({ body: { op: 'restyle', imageUrl: ES_PHOTO } });
  assert.equal(T.recent.get('admin@essentiallysports.com').length, 1, 'cache hit not counted');
});

await check('article links: apostrophes kept in og:title, ES-only redirects followed', async () => {
  fresh();
  assert.equal(T.headlineFromHtml(`<meta property="og:title" content="Mahomes' wife reacts to the win - EssentiallySports">`), "Mahomes' wife reacts to the win");
  assert.equal(T.headlineFromHtml(`<meta content='He said "no" again' property='og:title'>`), 'He said "no" again');
  assert.equal(T.headlineFromHtml('<title>Joe Burrow&#8217;s night | EssentiallySports</title>'), 'Joe Burrow’s night');
  articlePages = {
    'https://essentiallysports.com/nfl-story': { status: 301, headers: { location: 'https://www.essentiallysports.com/nfl-story/' } },
    'https://www.essentiallysports.com/nfl-story/': { body: `<meta property="og:title" content="Mahomes' wife reacts to Joe Burrow">` },
    'https://www.essentiallysports.com/away': { status: 302, headers: { location: 'https://evil.example.com/x' } },
  };
  const res = await call({ body: { op: 'subjects', text: 'https://essentiallysports.com/nfl-story' } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json.headline, "Mahomes' wife reacts to Joe Burrow");
  const away = await call({ body: { op: 'subjects', text: 'https://www.essentiallysports.com/away' } });
  assert.equal(away.statusCode, 502, 'a redirect off ES is not followed');
});

await check('page: no stale results, honest statuses, credits match the picture, cache key from the server', async () => {
  const page = readFileSync(path.join(root, 'fi-studio.js'), 'utf8');
  assert.ok(page.includes(`promptVersion: '${T.PROMPT_VERSION}'`), 'the page default prompt version equals PROMPT_VERSION');
  assert.match(page, /status\.data\?\.promptVersion/, 'the page takes the version from GET');
  assert.match(page, /crypto\.subtle\.digest\('SHA-256'/, 'uploads keyed on a hash of the whole photo');
  assert.match(page, /CACHE_KEEP = 30/, 'browser cache is pruned');
  assert.match(page, /person\.photo\?\.upload/, 'an upload survives a new search');
  assert.match(page, /const stale = \(\) =>/, 'late replies are dropped');
  assert.doesNotMatch(page, /Ready \(no AI/, 'a person left out is never shown as Ready');
  assert.match(page, /person\.src && person\.prep\?\.alpha\)\.sort/, 'credits / file names use the rendered people');
  assert.match(page, /AI-retouched/, 'AI retouch travels with the copied credits');
  assert.doesNotMatch(page + readFileSync(path.join(root, 'netlify/functions/fi-restyle.js'), 'utf8'), /Plain B&W still works|colours are picked by rule\./, 'no promise of a non-AI fallback');
});

await check('adapter, vercel.json, routing and price table', async () => {
  const adapter = readFileSync(path.join(root, 'api/fi-restyle.js'), 'utf8');
  assert.match(adapter, /require\('\.\.\/netlify\/functions\/fi-restyle\.js'\)/);
  const vercel = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  assert.equal(vercel.functions['api/fi-restyle.js'].maxDuration, 60);
  const gw = require(path.join(root, 'netlify/functions/_ai-gateway.js'));
  assert.equal(gw.routeFor({ feature: 'fi-restyle' }).tier, 'image');
  assert.ok(gw.matchRoute('fi-subjects'));
  assert.equal(gw.IMAGE_PRICES['google/gemini-nano-banana-2.1'], 0.0336);
  assert.equal(typeof gw.aiImageEdit, 'function');
  const shell = readFileSync(path.join(root, 'app-shell.js'), 'utf8');
  assert.match(shell, /webFi: 'admins'/);
  assert.match(shell, /id: 'hero-fi'[^\n]*adminOnly: true/);
  assert.match(shell, /'fi-studio\.html': 'hero-fi'/);
});

await check('no secret in any reply or log line', async () => {
  const all = [...bodies, ...logs].join('\n');
  assert.ok(!all.includes(KEY_SENTINEL), 'gateway key leaked');
});

console.log(`test-feature-image: ${passed} checks passed`);
