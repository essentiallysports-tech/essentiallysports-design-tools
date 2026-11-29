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
await test('context: the FrameUp block names the tool, the ES brand, voice, facts and (opt-in) templates', () => {
  const merch = AIX.frameupContext('merch');
  for (const re of [/^FRAMEUP CONTEXT/, /internal AI design studio/, /This tool: Merch Designs/, /#0A7DFA/, /Acumin Pro Condensed Black/, /No emojis/, /never guess/, /END FRAMEUP CONTEXT$/]) assert.match(merch, re);
  assert.ok(!/ES TEMPLATES/.test(merch), 'templates only on request');
  assert.match(AIX.frameupContext('onbrand', { templates: true }), /listicle-type-2 \(Ranked List\)/);
  assert.ok(!/ES BRAND/.test(AIX.frameupContext('video-ads', { brand: false })));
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

  await test('merch: one marked tier table (Sonnet Basic / chat, Opus Pro, Haiku + search for the web check)', () => {
    assert.deepEqual({ ...M.MERCH_TIERS }, { basic: 'best', pro: 'top', refine: 'best', moments: 'best', copy: 'best', brainstorm: 'best', brainstormPro: 'top', webCheck: 'search' });
    assert.equal(M.AI_TIER, 'best'); assert.equal(M.PRO_TIER, 'top');
    assert.ok(M.MERCH_TIMEOUTS.pro >= 120000 && M.MERCH_TIMEOUTS.pro + M.MERCH_TIMEOUTS.basic <= 285000, 'Pro + its Basic fallback fit the 300 s function');
  });
  await test('merch concepts: the system prompt carries the FrameUp context, the guidelines, worked examples and the quality bar', async () => {
    resetMerch();
    messagesHandler = aiJson({ concepts: [good] });
    const r = await call({ mode: 'concepts', content: SOURCE });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sys = sysText(aiCalls[0]);
    for (const re of [/FRAMEUP CONTEXT/, /This tool: Merch Designs/, /THE ES PILL/, /WORKED EXAMPLE/, /Rejected by the checks/, /QUALITY BAR/, /word for word/]) assert.match(sys, re);
    assert.ok(!/PRO ELEMENTS/.test(sys), 'Basic stays pills only');
    assert.match(aiCalls[0].model, /sonnet/);
    assert.ok(aiCalls[0].system[0].cache_control, 'static system prompt is cached');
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
  await test('merch concepts pro: Opus; garbled twice -> one Basic (Sonnet) run', async () => {
    resetMerch();
    messagesHandler = b => (/opus/.test(b.model) ? textReply('sorry, no designs') : aiJson({ concepts: [good] })());
    const r = await call({ mode: 'concepts', content: SOURCE, designMode: 'pro' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(aiCalls.map(c => c.model.split('/')[1].split('-')[1]), ['opus', 'opus', 'sonnet']);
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
    assert.match(sysText(aiCalls[0]), /FRAMEUP CONTEXT/);
    assert.match(aiCalls[0].model, /sonnet/);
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
    assert.match(sysText(aiCalls[0]), /FRAMEUP CONTEXT/);
    assert.match(aiCalls[0].model, /sonnet/);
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

process.stdout.write(`test-ai-tools: ${passed} passed\n`);
