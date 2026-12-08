#!/usr/bin/env node
// The editor's "Describe what you need" box picks and fills the Newsletter
// text block Quote of the Day (ig-quote-of-the-day) with the person's own
// words, cut straight out of the brief:
//   1. core (frameup-brief-core.js): readQuoteOfTheDay, the shortlist, the
//      checker (the reader's words replace the AI's; otherwise the AI's text
//      must be in the brief word for word), rules fill, local options, colour
//   2. server (netlify/functions/brief-design.js, AI mocked): an AI-reworded
//      quote is replaced by the exact words; free mode and an AI timeout give
//      the exact text too; style words in the person's quote are theirs
//   3. client (frameup-brief-apply.js in a vm): header / quote / attribution /
//      header colour land in the template's fields
//   4. wiring: the frameup-brief.js cache key
// Every network call is mocked: no AI, no Supabase, no WordPress.
// Run: node scripts/test-qotd-brief.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const Core = require('../frameup-brief-core.js');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };

const QOTD = 'ig-quote-of-the-day';
const top = (text, ws = 'newsletter') => Core.shortlist(text, ws)[0]?.value;

// ─── 1. Core ───────────────────────────────────────────────────────────────
const CASES = [
  // [brief, quote, attribution, why]
  ['Quote of the day: "To be number one, you have to train like you\'re number two." - Maurice Greene', '"To be number one, you have to train like you\'re number two."', '- Maurice Greene', 'straight quotes, a hyphen'],
  ['Quote of the day “Rest at the end, not in the middle.” — Kobe Bryant', '“Rest at the end, not in the middle.”', '— Kobe Bryant', 'curly quotes, an em dash'],
  ['QOTD: “Hard work beats talent when talent doesn’t work hard.” – Tim Notke', '“Hard work beats talent when talent doesn’t work hard.”', '– Tim Notke', 'QOTD, an en dash'],
  ['Daily quote „Never give up“ —Ken Griffey Jr.', '„Never give up“', '—Ken Griffey Jr.', '„…“ marks, a dash with no space, Jr. kept'],
  ['Quote by Kobe Bryant: "Rest at the end, not in the middle."', '"Rest at the end, not in the middle."', '– Kobe Bryant', 'quote by X: an en dash is added'],
  ['Michael Jordan said: «Talent wins games, but teamwork wins championships.»', '«Talent wins games, but teamwork wins championships.»', '– Michael Jordan', 'X said: with «» marks'],
  ['"Talent wins games, but teamwork wins championships," said Michael Jordan', '"Talent wins games, but teamwork wins championships,"', '– Michael Jordan', 'said X after the quote'],
  ['Quote of the day: Rest at the end, not in the middle. – Kobe Bryant', 'Rest at the end, not in the middle.', '– Kobe Bryant', 'no quote marks, one line'],
  ['Quote of the day:\nRest at the end,\nnot in the middle.\n— Kobe Bryant', 'Rest at the end,\nnot in the middle.', '— Kobe Bryant', 'no quote marks, its own lines and line breaks'],
  ['"The harder the battle, the sweeter the victory."\n- Les Brown', '"The harder the battle, the sweeter the victory."', '- Les Brown', 'the attribution on the next line'],
];
for (const [brief, quote, attribution, why] of CASES) {
  const read = Core.readQuoteOfTheDay(brief);
  ok(read, `read: ${why}`);
  eq(read.quote, quote, `quote verbatim: ${why}`);
  eq(read.attribution, attribution, `attribution as typed: ${why}`);
  eq(read.header, 'QUOTE OF THE DAY', `header falls back to the default: ${why}`);
  eq(top(brief), QOTD, `picked: ${why}`);
  eq(Core.rulesFill('newsletter', QOTD, brief), { header: 'QUOTE OF THE DAY', quote, attribution }, `rules fill: ${why}`);
  const local = Core.localOptions('newsletter', brief);
  eq(local[0]?.template, QOTD, `local options lead with it: ${why}`);
  eq(local[0].fields, { header: 'QUOTE OF THE DAY', quote, attribution }, `local options: the same fill: ${why}`);
  eq(Core.quoteOfTheDayColour(brief, ['ES Blue', 'ES Navy', 'Black']), '', `no colour named: ${why}`);
}
// The phrase scores 5, a quote with who said it 3.5 (over a Player Quote's 3).
eq(Core.shortlist(CASES[0][0], 'newsletter').find(i => i.value === QOTD).score, 5, 'score 5 for the phrase');
eq(Core.shortlist(CASES[6][0], 'newsletter').find(i => i.value === QOTD).score, 3.5, 'score 3.5 for a quote with an attribution');
// Never through clean(): en / em dashes stay.
ok(!/–|—/.test(Core.clean('– —')), '(clean() would turn the dashes into "-")');
eq(Core.checkFields('newsletter', QOTD, {}, { brief: CASES[2][0] }).fields.attribution, '– Tim Notke', 'checker keeps the en dash');
// Header.
eq(Core.readQuoteOfTheDay('Header: Monday Motivation\nQOTD: "Rest at the end, not in the middle." – Kobe Bryant').header, 'Monday Motivation', 'header: from "header: X", as typed');
eq(Core.readQuoteOfTheDay('Quote of the day: "Win the day." – Oregon. Header: "Words to live by"').header, 'Words to live by', 'header: its quote marks are not the quote');
eq(Core.readQuoteOfTheDay('Quote of the day: "Win the day." – Oregon. Header: "Words to live by"').quote, '"Win the day."', 'header: the quote is still the quote');
eq(Core.readQuoteOfTheDay('Quote of the day: "Win the day." – Oregon. Header: "Words to live by"').attribution, '– Oregon', 'attribution stops at the instruction');
// Not picked.
const NOT = [
  ['LeBron James drops 41 points as the Lakers beat the Suns', 'a plain newsletter brief'],
  ['The Lakers sale to a new owner closes at 10 billion', 'money news'],
  ['NBA trivia about LeBron James records', 'trivia'],
  ['Kelce on retirement: "I still love this game"', 'the Kelce quote (no speaker after it)'],
  ['LeBron James – "I am not done" – speaks after the win', 'a dash followed by a sentence, not a name'],
];
for (const [brief, why] of NOT) {
  eq(Core.readQuoteOfTheDay(brief), null, `not read: ${why}`);
  ok(!Core.shortlist(brief, 'newsletter').some(i => i.value === QOTD), `not on the shortlist: ${why}`);
  ok(!Core.localOptions('newsletter', brief).some(o => o.template === QOTD), `not a local option: ${why}`);
}
eq(top('Kelce on retirement: "I still love this game"'), 'ig-player-quote', 'Kelce stays a Player Quote');
eq(Core.readQuoteOfTheDay('Quote of the day: something motivational from Kobe'), null, 'no marks and no name: not read (may be an instruction)');
for (const ws of ['instagram', 'youtube']) {
  ok(!Core.shortlist(CASES[0][0], ws).some(i => i.value === QOTD), `${ws}: never offered`);
  ok(!Core.templateOf(ws, QOTD), `${ws}: not a template there`);
  ok(!Core.localOptions(ws, CASES[0][0]).some(o => o.template === QOTD), `${ws}: no local option`);
}
// Template entry.
const own = Core.templateOf('newsletter', QOTD);
eq([own.label, own.photo, own.verbatim], ['Quote of the Day', false, true], 'template: label, no photo, verbatim');
ok(own.use && own.shape && /header/.test(own.shape) && /quote/.test(own.shape) && /attribution/.test(own.shape), 'template: use and shape');
const keys = Object.keys(Core.templatesFor('newsletter'));
eq(keys.indexOf(QOTD), keys.indexOf('ig-player-quote') + 1, 'template: right after ig-player-quote');
// Checker: the reader's words replace the AI's.
const BRIEF = CASES[0][0];
const reworded = { header: 'Quote Of The Day', quote: 'Train like you are number two', attribution: 'Maurice Greene, sprinter' };
eq(Core.checkFields('newsletter', QOTD, reworded, { brief: BRIEF }).fields, { header: 'QUOTE OF THE DAY', quote: CASES[0][1], attribution: CASES[0][2] }, 'checker: the brief\'s words replace the AI\'s');
// Without a reading (no attribution, no marks): the AI's text must be in the brief.
const loose = 'Make a quote of the day from this line Rest at the end, not in the middle';
eq(Core.readQuoteOfTheDay(loose), null, '(this brief is not read by the code)');
ok(Core.checkFields('newsletter', QOTD, { quote: 'Rest at the end, not in the middle' }, { brief: loose }).fields, 'checker: a verbatim AI quote passes');
ok(Core.checkFields('newsletter', QOTD, { quote: 'Rest at the end, never in the middle' }, { brief: loose }).error, 'checker: a reworded AI quote is refused');
eq(Core.checkFields('newsletter', QOTD, { quote: 'Rest at the end, not in the middle', header: 'MONDAY VIBES' }, { brief: loose }).fields.header, 'QUOTE OF THE DAY', 'checker: an invented header falls back to the default');
ok(Core.checkFields('newsletter', QOTD, { quote: 'x'.repeat(221) }).error, 'checker: quote max 220');
ok(Core.checkFields('newsletter', QOTD, { quote: '"Hi there"', attribution: 'y'.repeat(81) }).error, 'checker: attribution max 80');
// headerColor: kept only when the brief names it (outside the quote).
eq(Core.checkFields('newsletter', QOTD, { headerColor: 'ES Navy' }, { brief: BRIEF }).fields.headerColor, undefined, 'colour: dropped when the brief does not name it');
eq(Core.checkFields('newsletter', QOTD, { headerColor: 'ES Navy' }, { brief: `${BRIEF}. Use ES Navy for the header` }).fields.headerColor, 'ES Navy', 'colour: kept when the brief names it');
const mamba = 'Quote of the day: "Black Mamba mentality means never quitting." – Kobe Bryant';
eq(Core.checkFields('newsletter', QOTD, { headerColor: 'Black' }, { brief: mamba }).fields.headerColor, undefined, 'colour: a name inside the quote is not a colour pick');
eq(Core.quoteOfTheDayColour(mamba, ['ES Blue', 'ES Navy', 'Black']), '', 'colour: nothing outside the quote');
eq(Core.quoteOfTheDayColour(`${mamba}\nheader in black`, ['ES Blue', 'Black']), 'Black', 'colour: named outside the quote (any case)');
eq(Core.quoteOfTheDayColour('QOTD in Essentially W NCAA colours: "Go" – Coach K', ['Essentially W', 'Essentially W NCAA']), 'Essentially W NCAA', 'colour: the longest name wins');
eq(Core.quoteOfTheDayColour('QOTD: "Be like Black Sabbath" – Ozzy Osbourne', ['Black']), '', 'colour: inside the quote only');

// ─── 2. Server (AI mocked) ─────────────────────────────────────────────────
for (const name of ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'AI_FAIL_CLOSED', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'ES_MCP_ACCESS_TOKEN', 'ES_MCP_REFRESH_TOKEN', 'ES_MCP_CLIENT_ID', 'SLACK_AI_ALERTS_WEBHOOK_URL']) delete process.env[name];
process.env.AI_GATEWAY_API_KEY = 'gw-test';
let mySpend = 0;
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async url => {
  const href = String(url);
  if (href.endsWith('/rpc/frameup_my_ai_spend')) return reply(200, [{ total_usd: mySpend, by_feature: {}, calls: 1 }]);
  if (href.endsWith('/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: 0 }]);
  if (href.endsWith('/rpc/frameup_my_ai_calls_last_hour')) return reply(200, 0);
  if (href.includes('/rest/v1/rpc/')) return reply(200, null);
  if (href.includes('/wp-json/wp/v2/')) return reply(200, []);
  if (href.startsWith('https://ai-gateway.vercel.sh/')) throw new Error('stop: a real AI call was attempted');
  throw new Error(`offline in tests: ${href}`);
};
const authPath = path.join(ROOT, 'netlify/functions/_supabase-auth.js');
const realAuth = require(authPath);
require.cache[authPath].exports = {
  ...realAuth,
  authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }),
  verifyEsUser: async () => ({ ok: true, user: { id: 'u1', email: 'designer@essentiallysports.com' } }),
};
const quiet = { error: console.error, warn: console.warn };
console.error = () => {};
console.warn = () => {};
const Brief = require('../netlify/functions/brief-design.js');
const T = Brief._test;
const call = async body => {
  const res = await Brief.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};
let aiQueue = [];
let aiCalls = [];
T.deps.aiText = async args => {
  aiCalls.push(args);
  const next = aiQueue.shift();
  if (!next) throw new Error('no mock reply left');
  if (next instanceof Error) throw next;
  return { text: typeof next === 'string' ? next : JSON.stringify(next), cost: 0.0012, model: 'anthropic/claude-sonnet-5.5' };
};
T.deps.findPhotos = async () => ({ ok: true, cost: 0, photos: [] });
T.deps.esCoverage = async () => ({ articles: [] });
T.deps.fetchTweet = async () => null;
const reset = () => { aiQueue = []; aiCalls = []; mySpend = 0; };
// (No ES photos in these tests: when every other option needs one the reply is a 422 with no options.)
const qotdOf = body => (body.options || []).find(o => o.template === QOTD);

try {
  {
    // The AI rewords the quote: the exact words ship.
    reset();
    aiQueue.push({ subject: 'Maurice Greene', sport: '', options: [
      { template: QOTD, why: 'A quote of the day', fields: reworded },
      { template: 'ig-headline-photo', why: 'A headline', fields: { line1: 'Train Like', line2: 'Number Two' } },
    ] });
    aiQueue.push({ options: [] });
    const { status, body } = await call({ mode: 'design', workspace: 'newsletter', brief: BRIEF });
    eq(status, 200, 'server: 200');
    ok(/ig-quote-of-the-day/.test(aiCalls[0].system), 'server: the template is in the AI\'s list');
    ok(/Shortlist from the rules[^\n]*ig-quote-of-the-day/.test(aiCalls[0].messages[0].content), 'server: the rules shortlist names it');
    eq(body.options[0].template, QOTD, 'server: it leads');
    eq(body.options[0].source, 'ai', 'server: the AI picked it');
    eq(body.options[0].fields, { header: 'QUOTE OF THE DAY', quote: CASES[0][1], attribution: CASES[0][2] }, 'server: the AI\'s rewording is replaced by the exact words');
    eq(body.options[0].lines, ['QUOTE OF THE DAY', CASES[0][1], CASES[0][2]], 'server: the lines are the exact words');
  }
  {
    // Style words are the person's own; a hashtag still is not allowed.
    reset();
    const hype = 'Quote of the day: "That comeback was insane!!" – Jalen Brunson';
    aiQueue.push({ options: [{ template: QOTD, why: 'Quote', fields: { quote: 'x' } }] });
    aiQueue.push({ options: [] });
    let res = await call({ mode: 'design', workspace: 'newsletter', brief: hype });
    eq(qotdOf(res.body)?.fields.quote, '"That comeback was insane!!"', 'server: hype words and "!!" in the person\'s quote are kept');
    ok(!(qotdOf(res.body)?.warnings || []).some(w => /filler/.test(w)), 'server: no filler-word warnings on their words');
    reset();
    aiQueue.push({ options: [{ template: QOTD, why: 'Quote', fields: { quote: 'x' } }] });
    aiQueue.push({ options: [] });
    res = await call({ mode: 'design', workspace: 'newsletter', brief: 'Quote of the day: "Mamba forever #24" – Kobe Bryant' });
    ok(!qotdOf(res.body), 'server: a hashtag is still refused');
  }
  {
    // A colour the AI names but the brief does not: dropped. Named: kept.
    reset();
    aiQueue.push({ options: [{ template: QOTD, why: 'Quote', fields: { ...reworded, headerColor: 'ES Navy' } }] });
    aiQueue.push({ options: [] });
    let res = await call({ mode: 'design', workspace: 'newsletter', brief: BRIEF });
    eq(qotdOf(res.body).fields.headerColor, undefined, 'server: an unasked colour is dropped');
    reset();
    aiQueue.push({ options: [{ template: QOTD, why: 'Quote', fields: { ...reworded, headerColor: 'ES Navy' } }] });
    aiQueue.push({ options: [] });
    res = await call({ mode: 'design', workspace: 'newsletter', brief: `${BRIEF}\nHeader colour ES Navy` });
    eq(qotdOf(res.body).fields.headerColor, 'ES Navy', 'server: the asked colour is kept');
  }
  {
    // Edit with AI (_brief-edit.js ctx.edit): the asked-for change is kept,
    // never put back to the words read from the brief.
    const ctxOf = edit => ({ brief: BRIEF, corpus: '', leads: new Map(), tweets: [], urls: new Set(), sport: '', team: '', ...(edit ? { edit: true } : {}) });
    const asked = { template: QOTD, why: '', fields: { header: 'MONDAY MOTIVATION', quote: CASES[0][1], attribution: CASES[0][2], headerColor: 'ES Navy' } };
    const edited = T.checkOption('newsletter', asked, ctxOf(true), 0).option;
    eq([edited.fields.header, edited.fields.headerColor], ['MONDAY MOTIVATION', 'ES Navy'], 'edit: the new header and colour stay');
    const designed = T.checkOption('newsletter', asked, ctxOf(false), 0).option;
    eq([designed.fields.header, designed.fields.headerColor], ['QUOTE OF THE DAY', undefined], 'design: the brief\'s reading wins');
    ok(/edit: true/.test(read('netlify/functions/_brief-edit.js')), 'edit: its check context is marked');
  }
  {
    // Free mode: no AI, the exact words.
    reset();
    mySpend = 55;
    const { status, body } = await call({ mode: 'design', workspace: 'newsletter', brief: CASES[1][0] });
    eq(status, 200, 'free: 200');
    eq(aiCalls.length, 0, 'free: no AI call');
    eq(body.mode, 'free', 'free: free mode');
    eq(body.options[0].template, QOTD, 'free: it leads');
    eq(body.options[0].fields, { header: 'QUOTE OF THE DAY', quote: CASES[1][1], attribution: CASES[1][2] }, 'free: the exact words, the em dash kept');
  }
  {
    // The AI times out: the exact words.
    reset();
    aiQueue.push(new Error('timeout'));
    const { status, body } = await call({ mode: 'design', workspace: 'newsletter', brief: CASES[7][0] });
    eq(status, 200, 'timeout: 200');
    eq(body.engine, 'rules', 'timeout: engine rules');
    eq(body.options[0].template, QOTD, 'timeout: it leads');
    eq(body.options[0].fields, { header: 'QUOTE OF THE DAY', quote: CASES[7][1], attribution: CASES[7][2] }, 'timeout: the exact words (no quote marks typed, none added)');
  }
  {
    // The Kelce brief stays a Player Quote on the server too.
    reset();
    mySpend = 55;
    const { body } = await call({ mode: 'design', workspace: 'newsletter', brief: 'Kelce on retirement: "I still love this game"' });
    ok(!qotdOf(body), 'server: Kelce is not a Quote of the Day');
  }
} finally {
  console.error = quiet.error;
  console.warn = quiet.warn;
}

// ─── 3. Client: frameup-brief-apply.js in a vm ─────────────────────────────
{
  const tplSandbox = { window: {} };
  vm.runInNewContext(read('infographic-templates.js'), tplSandbox);
  const template = tplSandbox.window.ES_INFOGRAPHIC_TEMPLATES.find(t => t.id === 'quote-of-the-day');
  ok(template, '(the real Quote of the Day template)');
  const makeEditor = () => {
    const store = { values: {}, photos: {}, adjust: {} };
    const select = { value: '', options: [{ value: 'tag-fi' }, { value: QOTD }] };
    const ctx = {
      console,
      setTimeout,
      clearTimeout,
      Promise,
      requestAnimationFrame: fn => setTimeout(fn, 0),
      FrameUpBriefCore: Core,
      postFontLoaded: true,
      activeWorkspace: 'newsletter',
      activeNewsletterAsset: 'tag-fi',
      state: {},
      document: {
        readyState: 'complete',
        fonts: { ready: Promise.resolve() },
        getElementById: id => (id === 'preview' ? {} : id === 'newsletter-asset-select' ? select : null),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
      },
      addEventListener: () => {},
      calls: [],
    };
    ctx.window = ctx;
    Object.assign(ctx, {
      activateWorkspace: ws => { ctx.activeWorkspace = ws; },
      switchNewsletterAsset: asset => { ctx.activeNewsletterAsset = asset; ctx.calls.push(['switch', asset]); },
      getInfographicTemplate: id => (id === QOTD ? template : null),
      getInfographicStore: () => store,
      getInfographicValues: () => store.values,
      setInfographicText: (tpl, id, value) => { store.values[id] = value; },
      getInfographicSwatchOptions: () => ['ES Blue', 'ES Navy', 'Black', 'Essentially Golf'].map(key => ({ key })),
      loadImageFromUrl: async () => { throw new Error('no photos in this test'); },
      render: () => { ctx.calls.push(['render']); },
      syncInfographicAfterHistory: () => { ctx.calls.push(['sync']); },
    });
    vm.createContext(ctx);
    vm.runInContext(read('frameup-brief-apply.js'), ctx, { filename: 'frameup-brief-apply.js' });
    return { ctx, store, select };
  };
  {
    const { ctx, store, select } = makeEditor();
    const option = { template: QOTD, layout: 'default', fields: { header: 'QUOTE OF THE DAY', quote: CASES[1][1], attribution: CASES[1][2] } };
    await ctx.FrameUpBriefApply.applyNow(option, { workspace: 'newsletter', brief: CASES[1][0] });
    eq(select.value, QOTD, 'client: the template is selected');
    eq(ctx.activeNewsletterAsset, QOTD, 'client: the editor switched to it');
    eq({ header: store.values.header, quote: store.values.quote, attribution: store.values.attribution }, option.fields, 'client: header, quote and attribution land verbatim');
    eq(store.values.headerColor, 'ES Blue', 'client: no colour named -> the template default');
    ok(ctx.calls.some(c => c[0] === 'render'), 'client: rendered');
    eq([...ctx.FrameUpBriefApply.currentText()], ['QUOTE OF THE DAY', CASES[1][1], CASES[1][2]], 'client: its text is read back for the learning loop');
  }
  {
    const { ctx, store } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow({ template: QOTD, fields: { header: '', quote: '"Go"', attribution: '– Coach' } }, { workspace: 'newsletter', brief: 'QOTD in essentially golf: "Go" – Coach' });
    eq(store.values.header, 'QUOTE OF THE DAY', 'client: an empty header becomes QUOTE OF THE DAY');
    eq(store.values.headerColor, 'Essentially Golf', 'client: a colour named in the brief (any case)');
  }
  {
    const { ctx, store } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow({ template: QOTD, fields: { header: 'QUOTE OF THE DAY', quote: '"Go"', attribution: '', headerColor: 'es navy' } }, { workspace: 'newsletter', brief: 'QOTD: "Go" – Coach. Header ES Navy' });
    eq(store.values.headerColor, 'ES Navy', 'client: the option\'s colour when it is a known brand name');
    const { ctx: ctx2, store: store2 } = makeEditor();
    await ctx2.FrameUpBriefApply.applyNow({ template: QOTD, fields: { header: 'QUOTE OF THE DAY', quote: '"Black is beautiful"', attribution: '– Someone', headerColor: 'Teal' } }, { workspace: 'newsletter', brief: 'QOTD: "Black is beautiful" – Someone' });
    eq(store2.values.headerColor, 'ES Blue', 'client: an unknown colour and a name only inside the quote -> the default');
  }
}

// ─── 4. Wiring ─────────────────────────────────────────────────────────────
{
  const html = read('index.html');
  ok(/<script src="frameup-brief\.js\?v=(?:20261201-qotdai1|20261203-grid1|20261204-audit1|20261204-tmpl1|20261205-merge1|20261205-iq1|20261207-nr1|20261208-bh1|20261208-two1|20261208-bh2|20261208-bh3|20261208-bh4)"><\/script>/.test(html), 'index.html: frameup-brief.js at 20261201-qotdai1 (it loads -core / -apply at its own key)');
  ok(/CORE\.checkFields\(workspace, template, fields, \{ brief: ctx\.edit \? '' : ctx\.brief \}\)/.test(read('netlify/functions/brief-design.js')), 'brief-design.js: checkOption passes the brief (not for Edit with AI)');
  ok(/'newsletter\/ig-quote-of-the-day'/.test(read('netlify/functions/_frameup-context.js')), 'context pack: a guide entry');
}

console.log(`test-qotd-brief: ${passed} checks passed`);
