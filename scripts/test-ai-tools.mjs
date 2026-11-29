#!/usr/bin/env node
// AI-TOOLS lane: the prompt contracts of every non-Generate AI feature, all
// mocked (no AI Gateway, no Supabase, no Fourthwall, no feeds):
//   _ai-tools-context.js (the FrameUp context block, extractJson, jsonCall's
//   strict check + ONE repair pass), and per feature: the tier from its marked
//   constant, the FrameUp context and examples in the system prompt, the
//   output schema checked in code, and the single repair turn when a reply
//   fails (and what is returned when the repair fails too).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const fnDir = path.resolve('netlify/functions');
const p = name => path.join(fnDir, name);

const logs = [];
for (const k of ['log', 'warn', 'error', 'info']) {
  const orig = console[k].bind(console);
  console[k] = (...a) => { logs.push(a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); if (process.env.AI_TOOLS_TEST_VERBOSE) orig(...a); };
}

// ─── Mocks ────────────────────────────────────────────────────────────────
const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
let aiCalls = [];
let usageRows = [];
let messagesHandler = () => { throw new Error('unexpected AI call'); };
let chatHandler = () => { throw new Error('unexpected chat call'); };
let imageHandler = () => { throw new Error('unexpected image call'); };
globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  if (href.includes('/rest/v1/rpc/is_es_designer_admin')) return reply(200, false);
  if (href.includes('/rest/v1/rpc/frameup_my_ai_calls_last_hour')) return reply(200, 0);
  if (href.includes('/rest/v1/rpc/frameup_my_ai_spend') || href.includes('/rest/v1/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: 0 }]);
  if (href.includes('/rest/v1/frameup_ai_usage')) { usageRows.push(JSON.parse(options.body)); return reply(201, {}); }
  if (href.includes('/rest/v1/')) return reply(200, []);
  if (href.startsWith('https://ai-gateway.vercel.sh/v1/messages')) { const b = JSON.parse(options.body); aiCalls.push(b); return messagesHandler(b); }
  if (href.startsWith('https://ai-gateway.vercel.sh/v1/chat/completions')) { const b = JSON.parse(options.body); aiCalls.push(b); return chatHandler(b); }
  if (href.startsWith('https://ai-gateway.vercel.sh/v1/images/generations')) { const b = JSON.parse(options.body); aiCalls.push(b); return imageHandler(b); }
  if (href.startsWith('https://api.fourthwall.com/')) return reply(404, { code: 'NOT_MOCKED' });
  throw new Error(`unexpected fetch ${href}`);
};
const authPath = p('_supabase-auth.js');
delete require.cache[authPath];
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: {
  authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }),
  bearerToken: () => 'tok',
  verifyEsUser: async () => ({ ok: true, user: { id: '0b4f6a2e-1c3d-4e5f-8a9b-0c1d2e3f4a5b', email: 'designer@essentiallysports.com' } }),
} };
for (const k of ['FOURTHWALL_API_USERNAME', 'FOURTHWALL_API_PASSWORD', 'MERCH_PUSHERS', 'MERCH_RIGHTS_POLICY', 'MERCH_TEMPLATES', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'GENERATE_AI', 'X_BEARER_TOKEN']) delete process.env[k];
process.env.AI_GATEWAY_API_KEY = 'test-gateway-key';

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed += 1; } catch (error) { process.stderr.write(`FAIL ${name}\n`); throw error; }
};
const textReply = (text, usage = { input_tokens: 2000, output_tokens: 600 }) => reply(200, { stop_reason: 'end_turn', usage, content: [{ type: 'text', text }] });
const aiJson = obj => () => textReply(JSON.stringify(obj));
// Replies in order (the last one repeats).
const sequence = list => { let n = 0; return body => { const next = list[Math.min(n, list.length - 1)]; n += 1; return typeof next === 'function' ? next(body) : textReply(typeof next === 'string' ? next : JSON.stringify(next)); }; };
const sysText = call => (Array.isArray(call.system) ? call.system.map(x => x.text).join('') : String(call.system || ''));
const lastUser = call => { const m = call.messages[call.messages.length - 1]; return Array.isArray(m.content) ? m.content.map(x => x.text || '').join('') : String(m.content); };
const fresh = () => { aiCalls = []; usageRows = []; delete process.env.AI_DISABLE; };

// ─── _ai-tools-context.js ──────────────────────────────────────────────────
const AIX = require(p('_ai-tools-context.js'));
await test('context: the tool brief names the tool, facts and how answers are used; brand / voice / templates opt-in (the shared pack has them)', () => {
  const merch = AIX.frameupContext('merch');
  for (const re of [/^FRAMEUP TOOL BRIEF/, /This tool: Merch Designs/, /never guess/, /How your answer is used/, /END TOOL BRIEF$/]) assert.match(merch, re);
  for (const re of [/ES TEMPLATES/, /ES BRAND/, /ES VOICE/]) assert.ok(!re.test(merch), `${re} only on request`);
  assert.match(AIX.frameupContext('onbrand', { templates: true }), /listicle-type-2 \(Ranked List\)/);
  assert.match(AIX.frameupContext('video-ads', { brand: true, voice: true }), /#0A7DFA[\s\S]*No emojis/);
  assert.equal(AIX.frameupContext('merch'), AIX.frameupContext('merch'), 'static (cacheable)');
  for (const tool of Object.keys(AIX.TOOLS)) assert.match(AIX.frameupContext(tool), /This tool: /, tool);
});
await test('context: extractJson tolerates fences, prose and a stray tail', () => {
  assert.deepEqual(AIX.extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(AIX.extractJson('Here you go: {"a":[1,2]} thanks'), { a: [1, 2] });
  assert.deepEqual(AIX.extractJson('[{"x":1}]'), [{ x: 1 }]);
  assert.equal(AIX.extractJson('no json at all'), null);
  assert.equal(AIX.extractJson('{"cut": [1, 2'), null);
});
await test('context: jsonCall passes, repairs once with the exact problems, keeps the better partial', async () => {
  const validate = v => (v?.n === 2 ? { ok: true, value: v } : { ok: false, value: v?.n ? { n: v.n } : undefined, errors: [`n must be 2, got ${v?.n}`] });
  const turns = [];
  const ask = replies => { let i = 0; return async messages => { turns.push(messages); const text = replies[Math.min(i, replies.length - 1)]; i += 1; return { text, cost: 0.01, model: 'm' }; }; };
  let r = await AIX.jsonCall({ ask: ask(['{"n":2}']), messages: [{ role: 'user', content: 'go' }], validate });
  assert.deepEqual([r.value, r.repaired, r.cost], [{ n: 2 }, false, 0.01]);
  turns.length = 0;
  r = await AIX.jsonCall({ ask: ask(['{"n":1}', '{"n":2}']), messages: [{ role: 'user', content: 'go' }], validate });
  assert.deepEqual([r.value, r.repaired, r.cost], [{ n: 2 }, true, 0.02]);
  assert.equal(turns[1].length, 3, 'ask, the bad reply, the problems');
  assert.equal(turns[1][1].role, 'assistant');
  assert.match(turns[1][2].content, /n must be 2, got 1/);
  assert.match(turns[1][2].content, /Return the corrected, complete JSON only/);
  turns.length = 0;
  r = await AIX.jsonCall({ ask: ask(['not json', 'still not']), messages: [{ role: 'user', content: 'go' }], validate });
  assert.equal(turns.length, 2, 'exactly one repair');
  assert.equal(r.value, undefined);
  assert.match(turns[1][2].content, /not valid JSON/);
  // shouldRepair false: no second call.
  turns.length = 0;
  r = await AIX.jsonCall({ ask: ask(['{"n":1}']), messages: [{ role: 'user', content: 'go' }], validate, shouldRepair: () => false });
  assert.deepEqual([turns.length, r.value, r.repaired], [1, { n: 1 }, false]);
  // A failing repair call returns the first verdict; a failing first call throws.
  let calls = 0;
  r = await AIX.jsonCall({ ask: async () => { calls += 1; if (calls > 1) throw new Error('down'); return { text: '{"n":1}', cost: 0 }; }, messages: [], validate });
  assert.deepEqual([r.value, r.repairError], [{ n: 1 }, 'down']);
  await assert.rejects(AIX.jsonCall({ ask: async () => { throw Object.assign(new Error('budget'), { code: 'free-mode' }); }, messages: [], validate }), /budget/);
  // score: the partial with more good items wins.
  r = await AIX.jsonCall({ ask: ask(['{"good":3}', '{"good":1}']), messages: [], validate: v => ({ ok: false, value: v, errors: ['x'] }), score: v => v.good });
  assert.equal(r.value.good, 3);
});

// ─── Merch Designs ─────────────────────────────────────────────────────────
{
  [p('merch.js'), p('_ai-gateway.js')].forEach(f => delete require.cache[f]);
  const { handler, _test: M } = require(p('merch.js'));
  const call = async body => {
    const res = await handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) });
    return { status: res.statusCode, body: JSON.parse(res.body || '{}') };
  };
  const SOURCE = 'Magic Johnson won 5 titles with the Lakers wearing number 32. After Game 6 he said "We just played Showtime basketball." Fans still call that era Showtime.';
  const good = {
    collection: 'replay', title: 'Showtime', label: 'Stacked words', team: { id: 'lal', name: 'Lakers' },
    palette: { a: '#552583', b: '#FDB927', ink: '#ffffff' }, garment: { color: '#ffffff', name: 'White' },
    stack: [{ text: 'SHOWTIME', size: 'big', fill: 'a', ink: 'white' }, { text: '5 TITLES', size: 'mid', fill: 'a', ink: 'white' }],
    align: 'left', rights: [{ kind: 'team', text: 'Lakers' }], why: 'The era every Lakers fan replays.',
  };
  const invented = { ...good, title: 'Seven', stack: [{ text: '7 TITLES', size: 'big', fill: 'a', ink: 'white' }] };
  const resetMerch = () => { fresh(); M.reset(); };

  await test('merch: one marked tier table of AI-CORE route tiers (reason; fast for the two chats; Haiku + search for the web check)', () => {
    assert.deepEqual({ ...M.MERCH_TIERS }, { basic: 'reason', pro: 'reason', refine: 'fast', moments: 'reason', copy: 'reason', brainstorm: 'fast', brainstormPro: 'reason', webCheck: 'search' });
    assert.equal(M.AI_TIER, 'main'); assert.equal(M.PRO_TIER, 'reason');
    assert.ok(M.MERCH_TIMEOUTS.pro >= 120000 && M.MERCH_TIMEOUTS.pro + M.MERCH_TIMEOUTS.basic <= 285000, 'Pro + its Basic fallback fit the 300 s function');
  });
  await test('merch concepts: the system prompt carries the FrameUp context, the guidelines, worked examples and the quality bar', async () => {
    resetMerch();
    messagesHandler = aiJson({ concepts: [good] });
    const r = await call({ mode: 'concepts', content: SOURCE });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sys = sysText(aiCalls[0]);
    for (const re of [/^# FrameUp context[\s\S]*## Merch Designs/, /FRAMEUP TOOL BRIEF/, /This tool: Merch Designs/, /THE ES PILL/, /WORKED EXAMPLE/, /Rejected by the checks/, /QUALITY BAR/, /word for word/]) assert.match(sys, re);
    assert.ok(!/PRO ELEMENTS/.test(sys), 'Basic stays pills only');
    assert.match(aiCalls[0].model, /opus/, 'aiCall: the reason tier');
    assert.ok(aiCalls[0].system[0].cache_control, 'the shared pack is the cached first block');
    // The worked example's own JSON passes the code checks against its source (it teaches a valid shape).
    const ex = sys.split('\n').filter(l => l.startsWith('{"collection"')).map(l => JSON.parse(l));
    assert.equal(ex.length, 2);
    ex.forEach(c => assert.ok(M.shapeConcept(c, { content: '"We don\'t blink," Marcus Reed said after the Harbor City Gulls beat the Rivals 34-10 to clinch the division.', mode: 'basic' }).concept, `example "${c.title}" passes`));
  });
  await test('merch concepts: every concept rejected -> ONE repair turn naming each rejection -> repaired designs', async () => {
    resetMerch();
    messagesHandler = sequence([{ concepts: [invented, { ...good, collection: 'merch' }] }, { concepts: [good] }]);
    const r = await call({ mode: 'concepts', content: SOURCE });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(aiCalls.length, 2);
    const fix = lastUser(aiCalls[1]);
    assert.match(fix, /concept 1 \("Seven"\) was rejected: it uses a number that is not written in the source/);
    assert.match(fix, /concept 2 \("Showtime"\) was rejected: collection must be/);
    assert.equal(aiCalls[1].messages[1].role, 'assistant');
    assert.equal(r.body.concepts.length, 1); assert.equal(r.body.repaired, true);
    // Still nothing valid after the repair: the free (code) designs, no third call.
    resetMerch();
    messagesHandler = aiJson({ concepts: [invented] });
    const v = await call({ mode: 'concepts', content: SOURCE });
    assert.equal(aiCalls.length, 2); assert.equal(v.body.free, true); assert.equal(v.body.reason, 'ai-invalid');
  });
  await test('merch concepts pro: Opus; garbled twice -> one Basic run; an Opus error falls to Sonnet inside the call', async () => {
    resetMerch();
    const isPro = b => /PRO ELEMENTS/.test(JSON.stringify(b.system));
    messagesHandler = b => (isPro(b) ? textReply('sorry, no designs') : aiJson({ concepts: [good] })());
    const r = await call({ mode: 'concepts', content: SOURCE, designMode: 'pro' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(aiCalls.map(c => [c.model.split('/')[1].split('-')[1], isPro(c)]), [['opus', true], ['opus', true], ['opus', false]]);
    resetMerch();
    messagesHandler = b => (/opus/.test(b.model) ? reply(529, { error: { message: 'overloaded' } }) : aiJson({ concepts: [good] })());
    const f = await call({ mode: 'concepts', content: SOURCE, designMode: 'pro' });
    assert.equal(f.body.designMode, 'pro', 'the chain answered on Sonnet: no Basic fallback needed');
    assert.deepEqual(aiCalls.map(c => c.model.split('/')[1].split('-')[1]), ['opus', 'sonnet']);
    resetMerch();
    messagesHandler = b => (isPro(b) ? textReply('sorry, no designs') : aiJson({ concepts: [good] })());
    await call({ mode: 'concepts', content: SOURCE, designMode: 'pro' });
    assert.equal(r.body.designMode, 'basic'); assert.equal(r.body.fellBack, 'ai');
    assert.match(sysText(aiCalls[0]), /PRO ELEMENTS/);
  });
  await test('merch refine: a rejected change gets one repair turn before the person sees an error', async () => {
    resetMerch();
    const bad = { concept: { ...good, stack: [{ text: '23 TITLES', size: 'big', fill: 'a', ink: 'white' }] }, note: 'x' };
    messagesHandler = sequence([bad, { concept: { ...good, stack: [{ text: 'SHOWTIME ERA', size: 'big', fill: 'a', ink: 'white' }] }, note: 'Used words from the story instead.' }]);
    const r = await call({ mode: 'refine', concept: good, content: SOURCE, instruction: 'say he won more titles' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(aiCalls.length, 2);
    assert.match(lastUser(aiCalls[1]), /the changed design was rejected: it uses a number that is not written in the source/);
    assert.match(sysText(aiCalls[0]), /# FrameUp context[\s\S]*FRAMEUP TOOL BRIEF/);
    assert.match(aiCalls[0].model, /sonnet/, 'the chat stays on the fast tier');
    assert.equal(r.body.concept.stack[0].text, 'SHOWTIME ERA');
    resetMerch();
    messagesHandler = aiJson(bad);
    const v = await call({ mode: 'refine', concept: good, content: SOURCE, instruction: 'say he won more titles' });
    assert.equal(v.status, 422); assert.equal(aiCalls.length, 2);
  });
  await test('merch copy: licence words get one repair; still bad -> the code copy', async () => {
    resetMerch();
    messagesHandler = sequence([{ title: 'Official Showtime Tee', description: 'The licensed tee.' }, { title: 'Showtime Tee', description: 'The era fans replay. Printed on a soft tee.', adLine: 'Showtime, on a tee' }]);
    const r = await call({ mode: 'copy', concept: good, content: SOURCE, blank: 'tee' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.ai, true, JSON.stringify(r.body));
    assert.equal(aiCalls.length, 2);
    assert.match(lastUser(aiCalls[1]), /claims a licence/);
    assert.equal(r.body.copy.title, 'Showtime Tee'); assert.equal(r.body.copy.adLine, 'Showtime, on a tee');
    assert.match(sysText(aiCalls[0]), /# FrameUp context[\s\S]*FRAMEUP TOOL BRIEF/);
    assert.match(aiCalls[0].model, /opus/);
    resetMerch();
    messagesHandler = aiJson({ title: 'Official Showtime Tee', description: 'The licensed tee.' });
    const v = await call({ mode: 'copy', concept: good, content: SOURCE, blank: 'tee' });
    assert.deepEqual([v.body.ai, v.body.reason, aiCalls.length], [false, 'ai-invalid', 2]);
  });
  await test('merch moments: a reply with no items gets one repair turn', async () => {
    resetMerch();
    const FEED = { updatedAt: '2026-11-29T10:00:00Z', items: [{ id: 'trend-1', title: 'Bengals sweep Steelers: "We run this division"', category: 'nfl', rank: 9, team: { name: 'Cincinnati Bengals' } }] };
    M.setTrendsSource(() => FEED);
    messagesHandler = sequence(['I could not do it.', { items: [{ key: 'm1', kind: 'quote', score: 88, lines: [{ text: 'We run this division', angle: 'quote' }], why: 'A sweep line.', audience: 'Bengals fans', timing: 'week', collection: 'quote' }] }]);
    const r = await call({ mode: 'moments' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(aiCalls.length, 2);
    assert.match(lastUser(aiCalls[1]), /not valid JSON|needs \{"items"/);
    assert.equal(r.body.moments[0].ai, true); assert.equal(r.body.moments[0].score, 88);
    assert.match(sysText(aiCalls[0]), /WORKED EXAMPLE/);
  });
}

// ─── Video Ads ─────────────────────────────────────────────────────────────
{
  process.env.CLIPS_LIBRARY = 'off';
  process.env.CLIPS_EXTRA_SOURCES = 'off';
  [p('video-ads.js'), p('_ai-gateway.js')].forEach(f => delete require.cache[f]);
  const { handler, _test: V } = require(p('video-ads.js'));
  V.useLearning({});
  const post = body => handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
  const goodVariant = style => ({ style, headline: style === 'highlight' ? 'THE GULLS CAME ALL THE WAY BACK' : 'The Gulls came all the way back.', highlight: style === 'highlight' ? 'CAME ALL THE WAY BACK' : '', body: ['The Huddle is a free email for NFL fans.', 'One email with the games that matter.'], cta: 'SIGN UP THE HUDDLE', why: 'the moment' });
  await test('video ads: one marked tier table (reason copy, fast chat / grammar / titles, find-clips unchanged)', () => {
    assert.deepEqual({ ...V.VIDEO_ADS_TIERS }, { copy: 'reason', chat: 'fast', grammar: 'fast', momentTitles: 'fast', findClips: 'search' });
    const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
    assert.ok(vercel.functions['api/video-ads.js'].maxDuration >= 2 * V.VIDEO_ADS_TIMEOUTS.copy / 1000, 'two Opus copy attempts fit the function');
  });
  await test('video ads copy: Opus, the FrameUp context + worked examples in the cached system prompt; one repair turn names the broken rules', async () => {
    fresh(); V.COPY_CACHE.clear();
    const broken = { style: 'simple', headline: 'The Gulls won by 99 points.', body: ['The Huddle is free.'], cta: 'SIGN UP THE HUDDLE', why: 'x' };
    messagesHandler = sequence([{ variants: [broken, broken, broken] }, { variants: ['simple', 'condensed', 'highlight'].map(goodVariant) }]);
    const r = await post({ mode: 'copy', brandId: 'the-huddle', sport: 'nfl', trend: { title: 'Harbor City Gulls rally from 17 down', sport: 'nfl' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(aiCalls[0].model, /opus/);
    const sys = sysText(aiCalls[0]);
    for (const re of [/^# FrameUp context[\s\S]*## Video Ads/, /FRAMEUP TOOL BRIEF/, /This tool: Video Ads/, /newsletter sign-up video ads/, /WORKED EXAMPLE/, /Rejected by the checks/, /Before you answer, check every variant/]) assert.match(sys, re);
    assert.ok(!/ES BRAND rules/.test(sys), 'ad copy gets the Video Ads slice, not the pill rules');
    assert.ok(aiCalls[0].system[0].cache_control);
    assert.equal(aiCalls.length, 2, "one repair turn"); assert.match(lastUser(aiCalls[1]), /broke the rules: the number 99 is not in the moment/);
    assert.ok(r.body.variants.length >= 2);
  });
  await test('video ads chat: Sonnet; a patch the checks reject gets one repair turn with the exact problem', async () => {
    fresh();
    const layout = { style: 'condensed', headline: 'The offseason moves fast.', highlight: '', body: ['One free email.'], cta: 'SIGN UP ES DUGOUT' };
    const trend = { id: 't1', title: 'Skubal hits free agency', sport: 'mlb', related: [] };
    messagesHandler = sequence([{ reply: 'Added a stat.', patch: { headline: 'Skubal threw 99 mph.' } }, { reply: 'No stat in the story, so I made it sharper instead.', patch: { headline: 'Skubal is a free agent.' } }]);
    const r = await post({ mode: 'chat', brandId: 'es-dugout', trend, layout, messages: [{ role: 'user', content: 'Add a stat' }] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(aiCalls.length, 2);
    assert.match(aiCalls[0].model, /sonnet/);
    assert.match(lastUser(aiCalls[1]), /patch: .*99/);
    assert.deepEqual(r.body.patch, { headline: 'Skubal is a free agent.' });
    assert.equal(r.body.repaired, true);
    // Not JSON at all: one repair, then the text stands as the reply.
    fresh();
    messagesHandler = aiJson('plain words, no JSON');
    messagesHandler = () => textReply('plain words, no JSON');
    const t = await post({ mode: 'chat', brandId: 'es-dugout', trend, layout, messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(aiCalls.length, 2); assert.equal(t.body.reply, 'plain words, no JSON');
  });
  await test('video ads grammar: Sonnet, context + example in the prompt; a non-JSON reply gets one repair', async () => {
    fresh();
    messagesHandler = sequence(['Looks fine to me!', { issues: [{ field: 'body', index: 0, original: 'Its free', suggestion: "It's free", reason: 'Missing apostrophe' }] }]);
    const r = await post({ mode: 'grammar', brandId: 'the-huddle', copy: { headline: 'GULLS ARE BACK', body: ['Its free for fans.'], cta: 'SIGN UP THE HUDDLE' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(aiCalls.length, 2);
    assert.match(aiCalls[0].model, /sonnet/);
    assert.match(sysText(aiCalls[0]), /FRAMEUP TOOL BRIEF/); assert.match(sysText(aiCalls[0]), /Subject-verb agreement/);
    assert.deepEqual(r.body.issues.map(i => i.suggestion), ["It's free"]);
  });
  await test('video ads moment titles: the titler knows the moments rail and the grounding rule', () => {
    assert.match(V.MOMENT_TITLE_SYSTEM, /moments rail in FrameUp Video Ads/);
    assert.match(V.MOMENT_TITLE_SYSTEM, /ONLY names, teams and numbers that appear/);
    assert.match(V.MOMENT_TITLE_SYSTEM, /"titles":\[\{"i":1,"title":"\.\.\."\}\]/);
  });
}

// ─── Ad rating ─────────────────────────────────────────────────────────────
{
  delete require.cache[p('_ad-rating.js')];
  const R = require(p('_ad-rating.js'));
  await test('ad rating: Opus vision from one marked constant, FrameUp context ahead of the unchanged rubric', () => {
    assert.equal(R.AD_RATING_TIER, 'vision');
    assert.ok(R.SYSTEM_FULL.startsWith('FRAMEUP TOOL BRIEF') && R.SYSTEM_FULL.endsWith(R.SYSTEM_PROMPT));
    assert.match(R.SYSTEM_FULL, /This tool: Ad rating/);
    assert.equal(R.RUBRIC_VERSION, 'frameup-newsletter-v1.0.0', 'scores stay comparable');
    const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
    assert.ok(vercel.functions['api/ad-rating.js'].maxDuration * 1000 >= 2 * R.AD_RATING_TIMEOUT_MS, 'two attempts fit');
  });
}

// ─── Competitor ads (meta-ads analyze) ─────────────────────────────────────
{
  [p('meta-ads.js'), p('_ai-gateway.js')].forEach(f => delete require.cache[f]);
  const { handler, _test: MA } = require(p('meta-ads.js'));
  const post = body => handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
  const day = 86400e3;
  const ad = (id, days, body) => ({ id, pageName: 'Sample Daily', body, title: '', ctaText: 'Sign Up', mediaType: 'video', isActive: true, platforms: ['facebook'], startDate: new Date(Date.now() - days * day).toISOString().slice(0, 10), daysRunning: days });
  const ads = [ad('101', 60, 'The 5 stories fans need, free every morning.'), ad('102', 3, 'Join the smartest fans. Free.')];
  const ideas = brand => ({ brand, angle: 'Save time', headline: 'Every story you need, in one short email. Free.', highlight: 'in one short email.', body: ['Skip the endless scroll.'], cta: '' });
  const full = { headline: 'They sell time saved, in short video.', working: [{ id: '101', why: 'Leads with "5 stories" and free.' }], testing: [{ id: '102', what: 'Social proof.' }], trends: [{ label: 'Offers', detail: 'Free in the first line.' }], notWorking: [], ideas: ['the-huddle', 'es-dugout', 'essentially-cfb', 'the-huddle', 'es-dugout'].map(ideas) };
  await test('competitor ads: Opus, medium effort, FrameUp context; too few usable ideas -> one repair turn', async () => {
    fresh(); MA.resetCache();
    assert.equal(MA.ANALYZE_TIER, 'reason');
    messagesHandler = sequence([{ ...full, ideas: [{ ...ideas('the-huddle'), headline: 'Join 2 million fans.' }] }, full]);
    const r = await post({ mode: 'analyze', target: 'Sample Daily', ads: MA.cleanAds(ads) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(aiCalls.length, 2);
    assert.match(aiCalls[0].model, /opus/); assert.equal(aiCalls[0].output_config.effort, 'medium');
    assert.match(sysText(aiCalls[0]), /^# FrameUp context[\s\S]*FRAMEUP TOOL BRIEF[\s\S]*This tool: Competitor ads[\s\S]*performance-ad strategist/);
    assert.match(lastUser(aiCalls[1]), /only 0 ideas passed/);
    assert.equal(r.body.analysis.ideas.length, 5); assert.equal(r.body.repaired, true);
  });
}

// ─── Bring it on-brand (_onbrand.js) ───────────────────────────────────────
{
  [p('_onbrand.js'), p('_ai-gateway.js')].forEach(f => delete require.cache[f]);
  const OB = require(p('_onbrand.js'));
  const images = [{ mediaType: 'image/jpeg', data: '/9j/AAAA' }];
  const RAW = { read: { subject: 'Caitlin Clark', team: 'Indiana Fever', sport: 'WNBA', story: 'Record audience' }, headline: 'Clark Effect', slides: [{ role: 'stats', text: ['CLARK EFFECT', '2.6M', 'AVERAGE VIEWERS'], numbers: [{ value: '2.6M', label: 'AVERAGE VIEWERS' }], quote: '', entities: [] }], issues: [{ rule: 'font-family', slide: 1, what: 'Wide grotesque headline', why: 'ES uses Acumin only' }], keep: ['The 2.6M number'] };
  await test('on-brand: the vision tier (Opus) with the shared pack (templates) + tool brief; an unusable read gets one repair turn', async () => {
    fresh();
    assert.deepEqual({ ...OB.ONBRAND_TIERS }, { read: 'vision' });
    messagesHandler = sequence(['Looks nice!', RAW]);
    const r = await OB.critique({ images, note: 'Fever vs Dream' });
    assert.equal(aiCalls.length, 2);
    assert.match(aiCalls[0].model, /opus/);
    assert.match(sysText(aiCalls[0]), /^# FrameUp context[\s\S]*## Templates[\s\S]*FRAMEUP TOOL BRIEF[\s\S]*creative director of EssentiallySports[\s\S]*Example of an exact read/);
    assert.match(lastUser(aiCalls[1]), /nothing usable came back/);
    assert.equal(aiCalls[1].messages[0].content.filter(b => b.type === 'image').length, 1, 'the repair turn still has the slide');
    assert.equal(r.critique.slides[0].numbers[0].value, '2.6M'); assert.equal(r.repaired, true);
  });
  await test('on-brand: Opus down (not the budget) -> Sonnet reads in the same call; a budget error is not retried', async () => {
    fresh();
    messagesHandler = b => (/opus/.test(b.model) ? reply(529, { error: { message: 'overloaded' } }) : textReply(JSON.stringify(RAW)));
    const r = await OB.critique({ images });
    assert.deepEqual(aiCalls.map(c => c.model.split('-')[1]), ['opus', 'sonnet']);
    assert.ok(r.critique && /sonnet/.test(r.model));
    fresh();
    messagesHandler = () => reply(402, { error: { message: 'Spend limit reached' } });
    const b = await OB.critique({ images });
    assert.equal(b.error, 'budget'); assert.equal(aiCalls.length, 1);
  });
}

// ─── Trends (trend-design.js) ──────────────────────────────────────────────
{
  [p('trend-design.js'), p('_ai-gateway.js')].forEach(f => delete require.cache[f]);
  const { _test: T } = require(p('trend-design.js'));
  const stories = [{ id: 't1', title: 'Harbor City Gulls rally from 17 down to beat the Rivals 24-20', related: [], sport: 'NFL' }, { id: 't2', title: 'Rivals coach on the collapse', related: [], sport: 'NFL' }];
  const entry = id => ({ id, why: 'A comeback that matters to fans', titles: ['Gulls rally past Rivals 24-20', 'Gulls erase 17-point hole', 'Rivals let one slip'], hook: 'Down 17, the Gulls refused to fold.' });
  await test('trends: Sonnet first with the FrameUp context + example; one repair when under half the stories come back', async () => {
    fresh(); T.reset();
    assert.deepEqual({ ...T.TRENDS_TIERS }, { primary: 'fast', fallback: 'light', backup: 'backup' });
    messagesHandler = sequence(['nope', { items: [entry('t1'), entry('t2')] }]);
    const r = await T.enrich(stories, { feature: 'trend-enrich' });
    assert.equal(aiCalls.length, 2);
    assert.match(aiCalls[0].model, /sonnet/);
    assert.match(sysText(aiCalls[0]), /^# FrameUp context[\s\S]*FRAMEUP TOOL BRIEF[\s\S]*This tool: Trends[\s\S]*Example \(made-up story/);
    assert.match(lastUser(aiCalls[1]), /needs \{"items"/);
    assert.deepEqual(Object.keys(r.items).sort(), ['t1', 't2']);
  });
  await test('trends: Sonnet down -> the light model answers in the same aiCall', async () => {
    fresh(); T.reset();
    messagesHandler = () => reply(500, { error: { message: 'overloaded' } });
    chatHandler = () => reply(200, { choices: [{ message: { content: JSON.stringify({ items: [entry('t1'), entry('t2')] }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 100 } });
    const r = await T.enrich(stories, { feature: 'trend-enrich' });
    assert.deepEqual(aiCalls.map(c => c.model), ['anthropic/claude-sonnet-5.5', 'openai/gpt-oss-20b']);
    assert.equal(Object.keys(r.items).length, 2);
    chatHandler = () => { throw new Error('unexpected chat call'); };
  });
}

// ─── Scene images (es-generate-image.js) ───────────────────────────────────
{
  const { _test: IMG } = require(p('es-generate-image.js'));
  await test('scene image: Gemini 3.1 Flash Image first, FLUX Klein fallback; the prompt knows the ES template', () => {
    assert.deepEqual({ ...IMG.SCENE_IMAGE_MODELS }, { primary: 'google/gemini-3.1-flash-image', fallback: 'bfl/flux-3-image-klein' });
    const prompt = IMG.scenePrompt('empty stadium at night');
    for (const re of [/EssentiallySports Instagram post \(portrait, 4:5\)/, /lower third stays simple/, /top-right corner stays plain/, /no people in focus/, /no logos/, /no text/]) assert.match(prompt, re);
  });
}

process.stdout.write(`test-ai-tools: ${passed} passed\n`);
