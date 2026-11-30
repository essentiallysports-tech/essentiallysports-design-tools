// Generate speed + photo + scene image checks, with every network call mocked:
// ES tag research (and its cache), the Gateway path (Claude writes, Claude
// picks the photo, Groq takes over calmly when the weekly budget runs out),
// "fresh take" retries, and the Scene image function (never people or logos,
// logged with images: 1).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
// Generate's understand step (generate-plan) is tested in test-brief-plan; this file counts the writer's own calls.
process.env.GENERATE_PLAN = 'off';

const require = createRequire(import.meta.url);
// This file checks the feature's own flow on its callers' tiers; model routing
// (best model per feature, _ai-gateway.js) is tested in test-ai-routing.mjs.
process.env.AI_ROUTING = 'off';
// These cover the template look's fallback photo pick (no asset service);
// the verified path (classicPhotos + asset service) is in test-generate-classic-photos.mjs.
require('../netlify/functions/_composer.js').setAssetService(null);
const fnDir = path.resolve('netlify/functions');
const genPath = path.join(fnDir, 'es-generate.js');
const imgPath = path.join(fnDir, 'es-generate-image.js');
const gwPath = path.join(fnDir, '_ai-gateway.js');
const mcpPath = path.join(fnDir, '_es-mcp.js');
const authPath = path.join(fnDir, '_supabase-auth.js');

const IMG = n => `https://image-cdn.essentiallysports.com/wp-content/uploads/clark-${n}.jpg`;
const POSTS = [1, 2, 3].map(n => ({
  id: n, date: `2026-11-1${n}T10:00:00`, link: `https://www.essentiallysports.com/wnba-news-clark-${n}/`,
  title: { rendered: `Caitlin Clark story ${n} with the Indiana Fever` }, excerpt: { rendered: '<p>Clark and the Fever.</p>' },
  yoast_head_json: { og_image: [{ url: IMG(n) }] },
}));
const DESIGNS = { designs: [
  { postType: 'stats-single-ent', sport: 'WNBA', team: 'Indiana Fever', fields: { headline: 'Clark Delivers', stats: [{ value: '30', label: 'PTS' }, { value: '9', label: 'AST' }, { value: '6', label: 'REB' }] }, photoQuery: 'Caitlin Clark Fever', scene: 'Empty basketball arena under bright lights, Indiana Fever logo at center court', why: 'Three real numbers.' },
  { postType: 'cover', sport: 'WNBA', team: 'Indiana Fever', fields: { pills: ['Can Anyone', 'Stop Caitlin Clark?'] }, photoQuery: 'Caitlin Clark', why: 'A hook.' },
] };

let calls = [];
let gatewayMode = 'ok'; // ok | budget | gemini-down
const imageModels = [];
let usageRows = [];
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  calls.push(href);
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (href.includes('/wp-json/wp/v2/tags')) {
    const q = new URL(href).searchParams.get('search');
    if (/caitlin clark/i.test(q)) return reply(200, [{ id: 9, name: 'Caitlin Clark fan page', count: 0 }, { id: 42888, name: 'Caitlin Clark', count: 5239 }]);
    if (/^lakers$/i.test(q)) return reply(200, [{ id: 4378, name: 'Los Angeles Lakers', count: 692 }]);
    return reply(200, []);
  }
  if (href.includes('/wp-json/wp/v2/posts')) {
    const tags = new URL(href).searchParams.get('tags');
    if (tags) return reply(200, POSTS);
    return reply(200, []);
  }
  if (href.startsWith('https://ai-gateway.vercel.sh/v1/messages')) {
    const body = JSON.parse(options.body);
    if (gatewayMode === 'budget') return reply(402, { error: { message: 'Spend limit reached for this API key' } });
    const content = body.messages[0].content;
    if (Array.isArray(content)) {
      assert.ok(content.some(block => block.type === 'image' && block.source.url === IMG(1)), 'the photo pick sees the ES photos');
      return reply(200, { content: [{ type: 'text', text: '{"best": 2}' }], usage: { input_tokens: 4000, output_tokens: 50 } });
    }
    return reply(200, { content: [{ type: 'text', text: JSON.stringify(DESIGNS) }], usage: { input_tokens: 5000, output_tokens: 1200 } });
  }
  if (href.startsWith('https://api.groq.com/')) return reply(200, { choices: [{ message: { content: JSON.stringify(DESIGNS) } }] });
  // AI-TOOLS: scene images on Gemini 3.1 Flash Image (chat/completions with an image modality).
  if (href.startsWith('https://ai-gateway.vercel.sh/v1/chat/completions') && JSON.parse(options.body).modalities) {
    const body = JSON.parse(options.body);
    imageModels.push(body.model);
    if (gatewayMode === 'budget') return reply(402, { error: { message: 'Spend limit reached' } });
    assert.equal(body.model, 'google/gemini-3.1-flash-image', 'AI-TOOLS: the best priced image model');
    assert.deepEqual(body.modalities, ['text', 'image']);
    const prompt = body.messages[0].content;
    assert.match(prompt, /no people in focus/); assert.match(prompt, /no logos/); assert.match(prompt, /top-right corner stays plain/);
    assert.doesNotMatch(prompt, /Fever|Clark/, 'no names or teams reach the image model');
    if (gatewayMode === 'gemini-down') return reply(503, { error: { message: 'overloaded' } });
    return reply(200, { choices: [{ message: { images: [{ image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }] } }] });
  }
  if (href.startsWith('https://ai-gateway.vercel.sh/v1/images/generations')) {
    const body = JSON.parse(options.body);
    imageModels.push(body.model);
    if (gatewayMode === 'budget') return reply(402, { error: { message: 'Spend limit reached' } });
    assert.equal(body.model, 'bfl/flux-3-image-klein', 'the fallback image model');
    assert.match(body.prompt, /no people in focus/);
    assert.match(body.prompt, /no logos/);
    assert.doesNotMatch(body.prompt, /Fever|Clark/, 'no names or teams reach the image model');
    return reply(200, { data: [{ b64_json: '/9j/AAAA' }] });
  }
  if (href.includes('/rest/v1/frameup_ai_usage')) {
    usageRows.push(JSON.parse(options.body));
    return reply(201, {});
  }
  throw new Error(`unexpected fetch ${href}`);
};

process.env.AI_GATEWAY_API_KEY = 'gw-test';
process.env.GROQ_API_KEY = 'groq-test';
function load() {
  [genPath, imgPath, gwPath, mcpPath, authPath].forEach(p => delete require.cache[p]);
  require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }), verifyEsUser: async () => ({ ok: true, user: { email: 'a@essentiallysports.com' } }) } };
  require.cache[mcpPath] = { id: mcpPath, filename: mcpPath, loaded: true, exports: { isMcpConfigured: () => false, createSession: () => null } };
  return { gen: require(genPath), img: require(imgPath) };
}
// Each request starts cold: the photo caches would otherwise answer a later
// scenario with an earlier one's pick.
const coldCaches = () => { gen?._test?.PHOTO_PICK_CACHE?.clear(); gen?._test?.IMAGE_SEARCH_CACHE?.clear(); };
const post = (handler, body) => (coldCaches(), handler)({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));

let { gen, img } = load();
const t = gen._test;

// 1. Names in briefs, including Trend Design's labelled briefs.
assert.deepEqual(t.nameCandidates('Caitlin Clark scores 30 PTS 9 AST 6 REB against the Sky'), ['Caitlin Clark']);
assert.equal(t.nameCandidates('Headline: Are The Lakers Already Cooked?\nStory: Lakers drop fifth straight as LeBron James sits\nSport: NBA')[0], 'LeBron James', 'full names first');
assert.ok(t.nameCandidates('Headline: Are The Lakers Already Cooked?\nSport: NBA').includes('Lakers'));
assert.ok(!t.nameCandidates('Sport: NBA').includes('NBA'), 'the Sport label is not a name');
assert.deepEqual(t.nameCandidates('make a post about the lakers losing streak').slice(0, 1), ['lakers losing']);

// 2. Scene text never carries a name, team or brand.
assert.equal(t.sceneText('Empty basketball arena, Indiana Fever logo at center court'), 'empty basketball arena, logo at center court');
assert.equal(t.sceneText('Caitlin Clark'), '');

// 3. ES research by tag: exact tag (most used), newest tagged posts, cached.
calls = [];
const coverage = await t.esCoverage('Caitlin Clark scores 30 PTS against the Sky');
assert.deepEqual(coverage.tags.map(tag => tag.name), ['Caitlin Clark']);
assert.equal(coverage.articles.length, 3);
assert.ok(calls.some(url => url.includes('tags=42888')), 'posts come from the Caitlin Clark tag');
assert.ok(!calls.some(url => /posts\?search=/.test(url)), 'no slow full-text search when a tag matches');
calls = [];
await t.esCoverage('Caitlin Clark scores 30 PTS against the Sky');
assert.equal(calls.length, 0, 'the same brief is served from the research cache');
assert.equal((await t.esCoverage('make a post about the lakers losing streak')).tags[0].name, 'Los Angeles Lakers', 'a nickname finds the team tag');

// 4. Full run on the Gateway: Claude writes, Claude picks the photo (in parallel), cost reported.
t.COVERAGE_CACHE.clear();
usageRows = [];
let res = await post(gen.handler, { brief: 'Caitlin Clark scores 30 PTS 9 AST 6 REB against the Sky' });
assert.equal(res.status, 200);
assert.equal(res.body.brain, 'gateway:anthropic/claude-haiku-5.5');
assert.deepEqual(res.body.designs.map(d => d.postType), ['stats-single-ent', 'cover']);
const [stats] = res.body.designs;
assert.equal(stats.photo.sourceUrl, IMG(2), "Claude's pick (photo 2) is used");
assert.equal(stats.photos[0].sourceUrl, IMG(2), 'the pick leads the photo choices');
assert.equal(stats.photos.length, 3);
assert.equal(stats.scene, 'empty basketball arena under bright lights, logo at center court');
assert.equal(res.body.photo.picked, true);
assert.equal(res.body.ai.fallback, '');
// The creative director (Sonnet) runs first on a 4-design run; here its reply
// has no concepts, so the writer runs as before. Still a few cents at most.
assert.ok(res.body.meta.costUsd > 0 && res.body.meta.costUsd < 0.03, 'a run with the director stays under 3 cents');
assert.equal(res.body.direction.source, 'none', 'no usable concepts: the old single-call path');
assert.ok(res.body.meta.ms.total >= 0);
// Writer, photo pick and the art-director review are each tracked (the review
// is a separate, cheaper model from a different family).
assert.deepEqual(usageRows.map(row => row.feature).filter(f => f !== 'generate-escalate' && f !== 'generate-director').sort(), ['generate', 'generate-photo-pick', 'generate-review'], 'every AI call is tracked');
assert.ok(usageRows.some(row => row.feature === 'generate-director'), 'the director call is tracked under its own feature');

// 5. Retry asks for a fresh take.
let prompt = '';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url).endsWith('/v1/messages') && typeof JSON.parse(options.body).messages[0].content === 'string') prompt = JSON.parse(options.body).messages[0].content;
  return realFetch(url, options);
};
await post(gen.handler, { brief: 'Caitlin Clark scores 30 PTS 9 AST 6 REB against the Sky', formats: ['stats-single-ent'], count: 1, avoid: ['Clark Delivers'] });
assert.match(prompt, /fresh take: do not reuse these lines: "Clark Delivers"/);
globalThis.fetch = realFetch;

// 6. Weekly budget used up: Groq writes, the page is told why, no second Gateway try.
gatewayMode = 'budget';
calls = [];
res = await post(gen.handler, { brief: 'Caitlin Clark scores 30 PTS 9 AST 6 REB against the Sky' });
assert.equal(res.status, 200);
assert.match(res.body.brain, /^groq:/);
assert.equal(res.body.ai.fallback, 'budget');
assert.equal(res.body.designs.length, 2);
assert.equal(res.body.designs[0].photo, null, 'without a pick, no unchecked photo is placed');
assert.equal(res.body.designs[0].photos[0].sourceUrl, IMG(1), 'the newest ES photo is offered in the picker');
// The photo pick may start before or after the director's 402 (then it sees
// the budget is out and never calls): at most one, never a retry.
const msgCalls = calls.filter(url => url.endsWith('/v1/messages')).length;
assert.ok(msgCalls >= 1 && msgCalls <= 2, `the director (402, hands the writer to Groq) + at most one photo pick, no retries (got ${msgCalls})`);

// 7. Scene image: one click, one image, tracked with images: 1.
gatewayMode = 'ok';
usageRows = [];
res = await post(img.handler, { scene: 'Empty basketball arena, Indiana Fever logo', sport: 'WNBA' });
assert.equal(res.status, 200);
assert.equal(res.body.dataUrl, 'data:image/png;base64,iVBORw0KGgo=');
assert.equal(res.body.model, 'google/gemini-3.1-flash-image');
assert.deepEqual(imageModels, ['google/gemini-3.1-flash-image'], 'one image call');
assert.equal(usageRows.length, 1);
assert.equal(usageRows[0].images, 1);
assert.equal(usageRows[0].feature, 'generate-scene-image');
assert.equal(usageRows[0].cost_usd, 0.067);
// Gemini down (not the budget): FLUX Klein makes it instead.
gatewayMode = 'gemini-down';
imageModels.length = 0;
res = await post(img.handler, { scene: 'empty football stadium at night' });
assert.equal(res.status, 200, JSON.stringify(res.body));
assert.deepEqual(imageModels, ['google/gemini-3.1-flash-image', 'bfl/flux-3-image-klein']);
assert.equal(res.body.dataUrl, 'data:image/jpeg;base64,/9j/AAAA');
gatewayMode = 'ok';
res = await post(img.handler, { scene: 'Caitlin Clark', sport: 'WNBA' });
assert.equal(res.status, 200, 'a name-only scene falls back to an empty arena for the sport');
assert.equal(res.body.scene, 'empty wnba stadium at night under bright floodlights');
gatewayMode = 'budget';
res = await post(img.handler, { scene: 'empty football stadium at night' });
assert.equal(res.status, 200, 'Gateway budget used up: free mode (ai-free-mode)');
assert.equal(res.body.mode, 'free');
assert.equal(res.body.reason, 'gateway-budget');
assert.equal(res.body.skipped, true);
assert.equal((await img.handler({ httpMethod: 'GET', headers: {} })).statusCode, 405);

// 8. The per-user hourly cap.
gatewayMode = 'ok';
process.env.GENERATE_IMAGE_HOURLY_LIMIT = '1';
({ img } = load());
assert.equal((await post(img.handler, { scene: 'empty football stadium at night' })).status, 200);
assert.equal((await post(img.handler, { scene: 'empty football stadium at night' })).status, 429);

// 9. _ai-gateway stays backward compatible for Trend Design.
const gw = require(gwPath);
assert.equal(typeof gw.aiText, 'function');
assert.equal(typeof gw.gatewayConfigured, 'function');
assert.equal(gw.isBudgetError({ status: 402 }), true);
assert.equal(gw.isBudgetError(new Error('The operation timed out')), false);

console.log('es-generate fast research, photo pick and scene image checks passed');
