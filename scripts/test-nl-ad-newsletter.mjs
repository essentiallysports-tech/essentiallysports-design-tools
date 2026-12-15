// /api/nl-ad-newsletter (NL Ad Mockups "See it in the newsletter").
// beehiiv and the sign-in check are mocked: no network, no key.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const fn = require('../netlify/functions/nl-ad-newsletter.js');
const adapter = require('../api/nl-ad-newsletter.js');
const vercel = require('../vercel.json');
const render = require('../nl-puzzle-render.js');

let passed = 0;
async function test(name, body) {
  try { await body(); passed++; } catch (error) { console.error(`FAIL ${name}\n  ${error.message}`); process.exitCode = 1; }
}

// ── Fake beehiiv + Supabase ──
const POSTS = [
  { id: 'post_a1', title: 'Justin Thomas WDs', publish_date: 1797000000, platform: 'both', web_url: 'https://x/p/a1', number: 599 },
  { id: 'post_a2', title: 'Justin Thomas WDs', publish_date: 1797000000, platform: 'email', web_url: '', number: 599 }, // segment duplicate
  { id: 'post_a3', title: 'Tiger Eyes a Win - LITE (60 Days, No Clicks)', publish_date: 1796990000, platform: 'email', number: 598 },
  { id: 'post_a4', title: 'Nelly - LITE', publish_date: 1796980000, platform: 'both', number: 597 },
  { id: 'post_d1', title: 'The Monday Brief', publish_date: 1796900000, platform: 'both', number: 367 },
  { id: 'post_w1', title: 'Web only', publish_date: 1796800000, platform: 'web', number: 596 },
  { id: 'post_a5', title: 'Core Team Test', publish_date: 1796700000, platform: 'email', number: 595 },
];
const EMAIL = n => `<html><head><style>@font-face{src:url('https://fonts.gstatic.com/r.woff2')}</style><link rel="stylesheet" href="https://fonts.googleapis.com/css?family=Roboto"><link rel="preload" href="https://evil.example/x.js"></head><body>
<script>alert(1)</script><img src="https://media.beehiiv.com/cdn-cgi/image/fit=scale-down,format=auto,onerror=redirect,quality=80,width=1920,height=3840/uploads/a.png" onerror="alert(2)">
<a href="https://track.example/?email={{subscriber_email}}" onclick="x()">Read</a><iframe src="https://evil.example"></iframe><form action="https://evil.example"><input></form>
<p>Publication by ES · Dec 11, 2026 | Edition <b>#</b><span>${n}</span></p></body></html>`;
const calls = [];
let beehiivStatus = 200;
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  calls.push(url);
  const ok = body => ({ ok: true, status: 200, json: async () => body });
  if (url.includes('/auth/v1/user')) {
    const auth = init.headers?.Authorization || '';
    return auth === 'Bearer good' ? ok({ id: 'u1', email: 'qa@essentiallysports.com' }) : { ok: false, status: 401, json: async () => ({}) };
  }
  assert.ok(url.startsWith('https://api.beehiiv.com/v2/'), `only beehiiv is called (${url})`);
  assert.equal(init.headers.Authorization, 'Bearer test-key');
  if (beehiivStatus !== 200) return { ok: false, status: beehiivStatus, json: async () => ({}) };
  if (url.includes('/publications?')) return ok({ data: [{ id: 'pub_golf', name: 'Essentially Golf' }, { id: 'pub_dunk', name: 'Essentially Dunk' }] });
  const one = url.match(/\/posts\/(post_[a-z0-9]+)\?expand=free_email_content/);
  if (one) { const p = POSTS.find(x => x.id === one[1]); return ok({ data: { id: p.id, content: { free: { email: EMAIL(p.number) } } } }); }
  if (/\/publications\/pub_golf\/posts\?/.test(url)) return ok({ data: POSTS.map(({ number, ...p }) => p) });
  if (/\/publications\/pub_dunk\/posts\?/.test(url)) return ok({ data: [] });
  throw new Error('unexpected ' + url);
};
const call = (query, token = 'good', method = 'GET') => fn.handler({ httpMethod: method, headers: token ? { authorization: `Bearer ${token}` } : {}, queryStringParameters: query })
  .then(r => ({ status: r.statusCode, body: JSON.parse(r.body || '{}') }));

process.env.BEEHIIV_API_KEY = 'test-key';

await test('sign-in is required', async () => {
  assert.equal((await call({ publication: 'essentially-golf' }, '')).status, 401);
  assert.equal((await call({ publication: 'essentially-golf' }, 'bad')).status, 401);
  assert.equal((await call({ publication: 'essentially-golf' }, 'good', 'POST')).status, 405);
});

await test('no key: 503, beehiiv never called', async () => {
  delete process.env.BEEHIIV_API_KEY;
  calls.length = 0;
  const r = await call({ publication: 'essentially-golf' });
  assert.equal(r.status, 503);
  assert.equal(r.body.configured, false);
  assert.ok(!calls.some(u => u.includes('beehiiv')));
  process.env.BEEHIIV_API_KEY = 'test-key';
});

await test('bad input is refused before beehiiv', async () => {
  assert.equal((await call({ publication: '../x' })).status, 400);
  assert.equal((await call({ publication: 'essentially-golf', issue: 'nope' })).status, 400);
  assert.equal((await call({ publication: 'es-think-tank' })).status, 404); // not on beehiiv
});

await test('lists recent issues: skips repeats, resends, tests and web-only posts; splits Lite and Destination', async () => {
  fn._clearCache();
  const r = await call({ publication: 'essentially-golf' });
  assert.equal(r.status, 200);
  assert.equal(r.body.newsletter, 'Essentially Golf');
  assert.deepEqual(r.body.issues.map(i => [i.id, i.number, i.edition]), [['post_a1', 599, 'lite'], ['post_a4', 597, 'lite'], ['post_d1', 367, 'destination']]);
  assert.equal(r.body.issues[0].date, new Date(1797000000 * 1000).toISOString());
  assert.ok(!('html' in r.body.issues[0]));
});

await test('cached: a second list and an issue read do not call beehiiv again', async () => {
  calls.length = 0;
  await call({ publication: 'essentially-golf' });
  const r = await call({ publication: 'es-golf-evening', issue: 'post_d1' }); // same beehiiv publication
  assert.equal(r.status, 200);
  assert.equal(r.body.issue.edition, 'destination');
  assert.ok(!calls.some(u => u.includes('beehiiv')), calls.join(' '));
});

await test('issue HTML is cleaned', async () => {
  const { body } = await call({ publication: 'essentially-golf', issue: 'post_a1' });
  const h = body.html;
  assert.ok(!/<script/i.test(h) && !/\son[a-z]+\s*=/i.test(h), 'no scripts or handlers');
  assert.ok(!/<iframe|<form/i.test(h), 'no frames or forms');
  assert.ok(!/href=/.test(h.replace(/<link[^>]+fonts\.googleapis[^>]+>/, '')), 'no links (except the font stylesheet)');
  assert.ok(!/evil\.example/.test(h), 'no other <link>');
  assert.ok(!/\{\{/.test(h), 'no merge tags');
  assert.ok(/width=1280,height=2560/.test(h) && !/width=1920/.test(h), 'images asked at 1280');
  assert.ok(/fonts\.gstatic\.com/.test(h), 'web fonts kept');
});

await test('an issue not in the recent list is 404', async () => {
  assert.equal((await call({ publication: 'essentially-golf', issue: 'post_zz99' })).status, 404);
});

await test('beehiiv refusing the key reads as not connected; other errors as try again', async () => {
  fn._clearCache();
  beehiivStatus = 401;
  assert.equal((await call({ publication: 'essentially-golf' })).status, 503);
  fn._clearCache();
  beehiivStatus = 500;
  assert.equal((await call({ publication: 'essentially-golf' })).status, 502);
  beehiivStatus = 200;
  fn._clearCache();
});

await test('classify: the biggest run of edition numbers is Lite; no numbers -> Lite', () => {
  const out = fn.classify([{ number: 10 }, { number: 400 }, { number: 401 }, { number: 399 }, { number: null }]);
  assert.deepEqual(out.map(i => i.edition), ['destination', 'lite', 'lite', 'lite', 'lite']);
  assert.ok(fn.classify([{ number: null }]).every(i => i.edition === 'lite'));
  assert.equal(fn.editionNumber('Edition <b>#</b> <span>42</span>'), 42);
});

await test('every FrameUp newsletter maps to beehiiv, or is knowingly not on it', () => {
  const missing = render.PUBLICATIONS.map(p => p.id).filter(id => !fn.BEEHIIV_NAMES[id]);
  assert.deepEqual(missing, ['es-think-tank']);
});

await test('Vercel adapter and function config', async () => {
  assert.ok(vercel.functions['api/nl-ad-newsletter.js']);
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, send(b) { this.body = b; return this; }, json(b) { this.body = b; return this; } };
  await adapter({ method: 'GET', headers: {}, query: { publication: 'essentially-golf' } }, res);
  assert.equal(res.code, 401);
});

await test('PDF: one page the size of the picture, JPEG untouched, offsets right', () => {
  const pdf = require('../nl-ad-pdf.js');
  const jpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 1, 2, 250, 0xFF, 0xD9]);
  const bytes = Buffer.from(pdf.fromJpeg(jpeg, { width: 1360, height: 11290, cssWidth: 680, title: 'Nelly’s (Big) Feat' }));
  const text = bytes.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4') && text.endsWith('%%EOF\n'));
  assert.match(text, /MediaBox \[0 0 510\.00 4233\.75\]/);
  assert.ok(bytes.includes(Buffer.from(jpeg)), 'JPEG bytes kept');
  const xref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.equal(text.slice(xref, xref + 4), 'xref');
  [...text.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => assert.ok(text.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
  assert.match(text, /Title <FEFF004E0065006C006C00792019/);
  assert.match(Buffer.from(pdf.fromJpeg(jpeg, { width: 100, height: 100000 })).toString('latin1'), /MediaBox \[0 0 14\.40 14400\.00\]/);
  assert.throws(() => pdf.fromJpeg(new Uint8Array([1, 2, 3, 4]), { width: 1, height: 1 }));
});

console.log(`nl ad newsletter: ${passed} passed${process.exitCode ? ', some failed' : ''}`);
