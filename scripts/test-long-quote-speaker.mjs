#!/usr/bin/env node
// Long Quote speaker (audit follow-ups, project-docs/template-audit-social.md):
//   1. Generate's Long Quote names its speaker (es-generate fields.speaker):
//      only a name the brief or the research holds (the brief's own
//      attribution first, the writer's name when the brief or research has
//      it, a research quote's speaker), the full name when the run's person
//      shares the surname; a Long Quote that names nobody is dropped (never
//      "BY ES STAFF" under a player's words), with no repair call;
//   2. Design from a brief and Generate put the speaker on the name tag the
//      same way (frameup-spec.js applyNameTag); a NEW design with no speaker
//      gets the default tag back (a name typed for the last quote never stays);
//      an edit of a Long Quote keeps the name it has.
// No AI, no network: es-generate with Groq / the ES site mocked, the page
// files in a vm. The real editor is covered by scripts/check-long-quote-speaker.mjs.
// Run: node scripts/test-long-quote-speaker.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed += 1; };
const eq = (a, b, what) => { assert.deepEqual(a, b, what); passed += 1; };
// Objects made inside the vm have another realm's prototypes.
const plain = value => JSON.parse(JSON.stringify(value));

const QUOTE = 'We have to be better in the fourth quarter, and that starts with me.';
const fnDir = path.join(ROOT, 'netlify/functions');
const fnPath = path.join(fnDir, 'es-generate.js');

// ─── 1. es-generate: who said it ──────────────────────────────────────────
{
  const G = require(fnPath)._test;
  const { quoteSpeaker, nameSpeaker, speakerName, checkFields, TEMPLATES, writerShape } = G;

  // The writer is asked for the speaker; Design from a brief's prompt and the
  // context pack (TEMPLATES.shape) are unchanged.
  ok(!/speaker/.test(TEMPLATES['long-quote'].shape), 'shape: Design from a brief / context pack shape has no speaker (unchanged)');
  ok(/"speaker"/.test(writerShape('long-quote')), 'writer shape: Generate asks for the speaker');
  eq(writerShape('cover'), TEMPLATES.cover.shape, 'writer shape: other templates unchanged');
  const prompt = G.buildPrompt('Mahomes on the loss: "' + QUOTE + '"', { digest: '' }, [], 4);
  ok(prompt.includes(writerShape('long-quote')) && /Long Quote names only its "speaker"/.test(prompt), 'prompt: the writer sees the speaker field and the rule');
  ok(G.repairPrompt('b', [{ error: 'x', raw: { postType: 'long-quote', fields: { text: QUOTE } } }]).includes(writerShape('long-quote')), 'repair prompt: the same shape');

  // checkFields: a name only (shape); lines stay the quote.
  eq(checkFields('long-quote', { text: QUOTE, speaker: 'Patrick Mahomes' }), { lines: [QUOTE], fields: { text: QUOTE, speaker: 'Patrick Mahomes' } }, 'fields: a name is kept');
  eq(checkFields('long-quote', { text: QUOTE }).fields, { text: QUOTE }, 'fields: no speaker, no key (old shape)');
  for (const bad of ['BY ES STAFF', 'ES Staff', 'EssentiallySports', 'Make a long', 'a player', '<b>x</b> 123', '', 'x'.repeat(60)]) {
    eq(checkFields('long-quote', { text: QUOTE, speaker: bad }).fields, { text: QUOTE }, `fields: "${bad.slice(0, 20)}" is not a speaker`);
  }
  eq(['Kevin De Bruyne', 'Robin van Persie', "D'Angelo Russell", 'Luka Dončić', 'Shai Gilgeous-Alexander'].map(speakerName), ['Kevin De Bruyne', 'Robin van Persie', "D'Angelo Russell", 'Luka Dončić', 'Shai Gilgeous-Alexander'], 'names: particles, apostrophes, accents, hyphens');

  const brief = `Mahomes on the loss: "${QUOTE}"`;
  eq(quoteSpeaker(QUOTE, '', { brief, person: 'Patrick Mahomes' }), 'Patrick Mahomes', 'brief attribution + the run\'s person: full name');
  eq(quoteSpeaker(QUOTE, '', { brief }), 'Mahomes', 'brief attribution: the name as the brief writes it');
  eq(quoteSpeaker(QUOTE, 'Patrick Mahomes', { brief, corpus: 'Patrick Mahomes Leads Chiefs Past Raiders' }), 'Patrick Mahomes', 'the writer\'s full name, same person, in the research');
  eq(quoteSpeaker(QUOTE, 'Travis Kelce', { brief, corpus: 'Travis Kelce caught 8 passes' }), 'Mahomes', 'the brief says who said it: the writer\'s other name loses');
  eq(quoteSpeaker(QUOTE, 'Patrick Mahomes', { brief: `Chiefs QB Patrick Mahomes said: "${QUOTE}"` }), 'Patrick Mahomes', 'a long lead-in ("Chiefs QB Patrick") gives way to the writer\'s name');
  eq(quoteSpeaker(QUOTE, 'Josh Allen', { brief: `Make a long quote post on this: "${QUOTE}"` }), '', 'never invented: a name in neither the brief nor the research');
  eq(quoteSpeaker(QUOTE, 'Josh Allen', { brief: `Make a long quote post on this: "${QUOTE}"`, corpus: `Josh Allen told reporters: ${QUOTE}`, person: 'Josh Allen' }), 'Josh Allen', 'no attribution in the brief: the writer\'s name when it is the run\'s person and the research has it');
  eq(quoteSpeaker(QUOTE, 'Josh Allen', { brief: `Make a long quote post on this: "${QUOTE}"`, corpus: `Josh Allen told reporters: ${QUOTE}` }), '', 'no attribution and no main person: the writer\'s name is not taken on trust');

  // Review 2026-12-10: a name that only SHARES a word with the brief's never wins.
  eq(quoteSpeaker(QUOTE, 'Travis Kelce', { brief: `Jason Kelce on the loss: "${QUOTE}"`, corpus: 'Travis Kelce caught 8 passes', person: 'Travis Kelce' }), 'Jason Kelce', 'brief Jason Kelce, writer Travis Kelce (same surname): the brief wins');
  eq(quoteSpeaker(QUOTE, 'Patrick Mahomes', { brief: `Patrick Surtain after the game: "${QUOTE}"`, corpus: 'Patrick Mahomes threw for 280 yards', person: 'Patrick Mahomes' }), 'Patrick Surtain', 'brief Patrick Surtain, writer Patrick Mahomes (same first name): the brief wins');
  eq(quoteSpeaker(QUOTE, 'Travis Kelce', { brief: `Jason Kelce on Travis Kelce's loss: "${QUOTE}"` }), 'Jason Kelce', 'the other name written elsewhere in the lead-in is not the speaker');
  // Review 2 (2026-12-10): a bare surname that is the run's person's goes to the person, never to another, longer writer name.
  eq(quoteSpeaker(QUOTE, 'Travis Kelce', { brief: `Kelce on the loss: "${QUOTE}"`, corpus: 'Travis Kelce caught 8 passes', person: 'Jason Kelce' }), 'Jason Kelce', 'bare surname of the run\'s person (Jason Kelce): the person, not the writer\'s Travis Kelce');
  eq(quoteSpeaker(QUOTE, 'Travis Kelce', { brief: `Kelce on the loss: "${QUOTE}"`, corpus: 'Travis Kelce caught 8 passes' }), 'Travis Kelce', 'more of the brief\'s name (Kelce -> Travis Kelce) with no main person: the writer\'s fuller name');
  eq(quoteSpeaker(QUOTE, 'Patrick Mahomes', { brief: `Patrick on the loss: "${QUOTE}"`, corpus: 'Patrick Mahomes threw' }), 'Patrick Mahomes', 'more of the brief\'s name (Patrick -> Patrick Mahomes)');
  // Review 2026-12-10: a name the research only mentions is not who said the words.
  const aboutMahomes = { brief: `Make a long quote post about Mahomes: "${QUOTE}"`, corpus: 'Andy Reid praised Patrick Mahomes after the game.', person: 'Patrick Mahomes' };
  eq(quoteSpeaker(QUOTE, 'Andy Reid', aboutMahomes), '', 'no attribution: a name only mentioned in the research (Andy Reid) is rejected');
  eq(quoteSpeaker(QUOTE, 'Patrick Mahomes', aboutMahomes), 'Patrick Mahomes', 'no attribution: the run\'s own person is accepted');
  eq(quoteSpeaker(QUOTE, 'Mahomes', aboutMahomes), 'Patrick Mahomes', 'no attribution: the person\'s surname becomes the full name');
  eq(quoteSpeaker(QUOTE, 'Jason Kelce', { brief: `Long quote: "${QUOTE}"`, corpus: 'Jason Kelce and Travis Kelce', person: 'Travis Kelce' }), '', 'no attribution: the person\'s brother (same surname, other first name) is rejected');
  // Review 2 (2026-12-10): a lead-in that names someone else before the
  // speaker never puts the main person's name on the speaker's words.
  {
    const kelces = 'Travis Kelce caught 8 passes. Jason Kelce was on the sideline.';
    for (const lead of [`Travis Kelce's brother Jason Kelce said:`, `Jason Kelce, brother of Travis Kelce, said:`, `Travis Kelce watched as Jason Kelce said:`, `Travis Kelce looked on while his brother Jason Kelce, smiling, said:`]) {
      const ctx = { brief: `${lead} "${QUOTE}"`, corpus: kelces, person: 'Travis Kelce' };
      eq([quoteSpeaker(QUOTE, 'Travis Kelce', ctx), quoteSpeaker(QUOTE, 'Jason Kelce', ctx), quoteSpeaker(QUOTE, '', ctx)], ['Jason Kelce', 'Jason Kelce', 'Jason Kelce'], `"${lead}": Jason Kelce whatever the writer says`);
    }
    // An attribution that does not read cleanly: the writer's name only when it is the last name before the quote.
    const both = { brief: `Travis Kelce and Jason Kelce said: "${QUOTE}"`, corpus: kelces, person: 'Travis Kelce' };
    eq([quoteSpeaker(QUOTE, 'Travis Kelce', both), quoteSpeaker(QUOTE, 'Jason Kelce', both)], ['', ''], 'two people said it: nobody named, never the main person');
    const longLead = { brief: `Kansas City Chiefs Patrick Mahomes said: "${QUOTE}"`, corpus: 'Patrick Mahomes threw for 280 yards', person: 'Patrick Mahomes' };
    eq([quoteSpeaker(QUOTE, 'Patrick Mahomes', longLead), quoteSpeaker(QUOTE, '', longLead)], ['Patrick Mahomes', ''], 'a long lead-in ending in the person\'s name: the writer\'s name fits, no writer name: nobody');
    const other = { brief: `Patrick Mahomes walked off. Then the Chiefs Head Coach Andy Reid Spoke Up: "${QUOTE}"`, corpus: 'Patrick Mahomes Andy Reid', person: 'Patrick Mahomes' };
    eq(quoteSpeaker(QUOTE, 'Patrick Mahomes', other), '', 'another name right before the quote: the main person is not assumed');
    const reid = { brief: `Head coach Andy Reid said: "${QUOTE}"`, corpus: 'Andy Reid praised Patrick Mahomes', person: 'Patrick Mahomes' };
    eq([quoteSpeaker(QUOTE, 'Andy Reid', reid), quoteSpeaker(QUOTE, 'Patrick Mahomes', reid)], ['Andy Reid', 'Andy Reid'], 'Head coach Andy Reid said: Andy Reid');
    // "Chiefs QB Patrick Mahomes said:" read as "Chiefs QB Patrick" (review 2): the full name now.
    const qb = { brief: `Chiefs QB Patrick Mahomes said: "${QUOTE}"`, corpus: 'Patrick Mahomes threw for 280 yards', person: 'Patrick Mahomes' };
    eq([quoteSpeaker(QUOTE, '', qb), quoteSpeaker(QUOTE, 'Mahomes', qb), quoteSpeaker(QUOTE, 'Patrick Mahomes', qb)], ['Patrick Mahomes', 'Patrick Mahomes', 'Patrick Mahomes'], 'Chiefs QB Patrick Mahomes said: Patrick Mahomes (writer empty, surname or full name)');
    // The writer never shortens the brief's name, and a bare surname of the run's person goes to the person.
    eq(quoteSpeaker(QUOTE, 'Patrick', { brief: `Patrick Surtain said: "${QUOTE}"`, corpus: 'Patrick Surtain' }), 'Patrick Surtain', 'brief Patrick Surtain, writer Patrick: never fewer words than the brief');
    eq(quoteSpeaker(QUOTE, 'Pat Mahomes', { brief: `Mahomes on the loss: "${QUOTE}"`, corpus: 'Pat Mahomes Patrick Mahomes', person: 'Patrick Mahomes' }), 'Patrick Mahomes', 'brief Mahomes, person Patrick Mahomes, writer Pat Mahomes: the person');
    // readQuotes itself (frameup-brief-core.js, also behind Design from a brief).
    const C = require(path.join(ROOT, 'frameup-brief-core.js'));
    const who = brief => C.readQuotes(`${brief} "${QUOTE}"`)[0]?.name;
    eq(who('Chiefs QB Patrick Mahomes said:'), 'Patrick Mahomes', 'readQuotes: Chiefs QB Patrick Mahomes said: -> Patrick Mahomes');
    eq(who('Head coach Andy Reid said:'), 'Andy Reid', 'readQuotes: Head coach Andy Reid said: -> Andy Reid');
    eq(who(`Travis Kelce's brother Jason Kelce said:`), 'Jason Kelce', 'readQuotes: the name after "brother" speaks');
    eq(who('Travis Kelce watched as Jason Kelce said:'), 'Jason Kelce', 'readQuotes: the name right before "said" speaks');
    eq(who('Patrick Mahomes after the loss. Andy Reid:'), 'Andy Reid', 'readQuotes: a sentence that ended before the quote is not its attribution');
    eq(who('Mahomes and Kelce said:'), '', 'readQuotes: two names on one quote: nobody');
    eq(who('Kansas City Chiefs Patrick Mahomes said:'), '', 'readQuotes: more than 3 capitalised words: nobody (never a cut name)');
    eq(who('Long quote:'), '', 'readQuotes: "Long quote:" is a label, not a name');
    eq(who('Stephen A. Smith said:'), 'Stephen A Smith', 'readQuotes: an initial is not a sentence end');
    eq(who('Kelce praised Buffalo:'), 'Kelce', 'readQuotes: with no speech verb the first name stays the speaker');
    eq(who('LeBron James then calmly said:'), 'LeBron James', 'readQuotes: one name before the verb, words between: that name');
  }
  const prompt2 = G.buildPrompt('quote', { digest: '' }, [], 4);
  ok(/speaker is whoever the brief or the research says said those exact words/.test(prompt2) && !/speaker is that person/.test(prompt2), 'prompt: the speaker is who said the words, not "the main person"');
  eq(quoteSpeaker(QUOTE, '', { brief: `"${QUOTE}"`, person: 'Patrick Mahomes' }), '', 'no attribution: the run\'s person is NOT assumed');
  eq(quoteSpeaker(QUOTE, '', { brief: 'a quote from Kelce on the loss', corpus: `Quote by Travis Kelce: "${QUOTE}"`, quotes: [{ name: 'Travis Kelce', text: QUOTE }] }), 'Travis Kelce', 'the web research quote\'s speaker');
  eq(quoteSpeaker('Some other words he never said at all', '', { brief: 'quote', corpus: 'Quote by Travis Kelce', quotes: [{ name: 'Travis Kelce', text: QUOTE }] }), '', 'a research quote with other words names nobody');
  eq(quoteSpeaker(QUOTE.slice(0, 40), '', { brief }), 'Mahomes', 'a trimmed quote still finds its attribution');
  eq(quoteSpeaker(QUOTE, '', { brief: `Travis Kelce on the loss: "${QUOTE}"`, person: 'Jason Kelce' }), 'Travis Kelce', 'a full name is never swapped for the person\'s (same surname, other first name)');

  // nameSpeaker: the design and its alternatives.
  const alt = text => ({ fields: { text }, lines: [text], listicle: null });
  const spec = { postType: 'long-quote', fields: { text: QUOTE }, lines: [QUOTE], alts: [alt('We have to be better in the fourth quarter.'), alt('Defense wins championships and we did not defend.')] };
  const twoBrief = `Mahomes on the loss: "${QUOTE}" and Reid added: "Defense wins championships and we did not defend."`;
  eq(nameSpeaker(spec, { brief: twoBrief, person: 'Patrick Mahomes' }), 'Patrick Mahomes', 'nameSpeaker: the speaker');
  eq(spec.fields.speaker, 'Patrick Mahomes', 'nameSpeaker: on the fields');
  eq(spec.alts.map(a => a.fields.speaker), ['Patrick Mahomes', 'Reid'], 'nameSpeaker: an alt keeps the design\'s speaker; one attributed to someone else gets theirs');
  const nobody = { postType: 'long-quote', fields: { text: QUOTE, speaker: 'Josh Allen' }, lines: [QUOTE], alts: [alt(QUOTE)] };
  eq(nameSpeaker(nobody, { brief: `"${QUOTE}"` }), '', 'nameSpeaker: nobody named');
  ok(!('speaker' in nobody.fields) && nobody.alts.length === 0, 'nameSpeaker: an unknown name is removed, alts with nobody dropped');
  const rewrite = { postType: 'long-quote', fields: { text: QUOTE } };
  eq(nameSpeaker(rewrite, { brief: 'quote' }, 'Patrick Mahomes'), 'Patrick Mahomes', 'rewrite / second look: the design\'s own speaker carries over');
  eq(nameSpeaker({ postType: 'long-quote', fields: { text: QUOTE } }, { brief: 'quote' }, 'BY ES STAFF'), '', 'rewrite: "BY ES STAFF" is never carried as a speaker');
  eq(nameSpeaker({ postType: 'long-quote', fields: { text: QUOTE, speaker: 'Mahomes' } }, { brief, person: 'Patrick Mahomes' }, 'Patrick Mahomes'), 'Patrick Mahomes', 'rewrite: the design\'s full name is kept (never shortened to the brief\'s surname)');
  eq(nameSpeaker({ postType: 'cover', fields: { pills: ['A'] } }, { brief }), '', 'nameSpeaker: other templates untouched');

  // The rewrite and second-look paths call it (same rule, no new AI call).
  const src = read('netlify/functions/es-generate.js');
  ok(/spec\.postType === 'long-quote' && !nameSpeaker\(checked\.spec, \{ brief, corpus: found\.corpus \|\| found\.digest, person: speakerName\(spec\.fields\?\.speaker\) \}, spec\.fields\?\.speaker\)/.test(src), 'rewrite: keeps a named speaker (its own full name as the person) or refuses the rewrite');
  ok(/checked\.spec\.postType === 'long-quote' && !nameSpeaker\(checked\.spec, speakerCtx\(\), current\?\.fields\?\.speaker\)\) return null;/.test(src), 'second look: keeps a named speaker');
  ok(/const fixable = problem => !\/format not requested\|unsupported post type\|names no speaker\//.test(src), 'no speaker: skipped, never a repair call');
}

// ─── 2. es-generate run (Groq + ES site mocked) ────────────────────────────
{
  const IMAGE = 'https://image-cdn.essentiallysports.com/wp-content/uploads/mahomes.jpg';
  const ARTICLE = {
    id: 1, date: '2026-12-01T10:00:00', link: 'https://www.essentiallysports.com/nfl-news-mahomes-chiefs-loss/',
    title: { rendered: 'Patrick Mahomes Owns the Chiefs Loss' },
    excerpt: { rendered: '<p>Mahomes threw for 280 yards in the loss.</p>' },
    yoast_head_json: { og_image: [{ url: IMAGE }] },
  };
  const groqRequests = [];
  let groqReplies = [];
  const gatewayRequests = [];
  let gatewayReply = '{}';
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (href.startsWith('https://www.essentiallysports.com/wp-json/wp/v2/posts')) return reply(200, [ARTICLE]);
    if (href.startsWith('https://api.groq.com/openai/v1/chat/completions')) {
      groqRequests.push(JSON.parse(options.body));
      return reply(200, { choices: [{ message: { content: groqReplies.shift() || '{"designs": []}' } }] });
    }
    if (href.startsWith('https://ai-gateway.vercel.sh/v1/')) {
      gatewayRequests.push(JSON.parse(options.body));
      const usage = { input_tokens: 900, output_tokens: 60, prompt_tokens: 900, completion_tokens: 60 };
      return reply(200, { content: [{ type: 'text', text: gatewayReply }], choices: [{ message: { content: gatewayReply }, finish_reason: 'stop' }], usage });
    }
    return reply(404, {});
  };
  process.env.GROQ_API_KEY = 'groq-test';
  const mcpPath = path.join(fnDir, '_es-mcp.js');
  const authPath = path.join(fnDir, '_supabase-auth.js');
  const handlerFresh = () => {
    [fnPath, mcpPath, authPath].forEach(p => delete require.cache[p]);
    require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { verifyEsUser: async () => ({ ok: true, user: { email: 'a@essentiallysports.com' } }) } };
    require.cache[mcpPath] = { id: mcpPath, filename: mcpPath, loaded: true, exports: { isMcpConfigured: () => false, createSession: () => null } };
    require(path.join(fnDir, '_composer.js')).setAssetService(null);
    return require(fnPath).handler;
  };
  const post = (handler, body) => handler({ httpMethod: 'POST', headers: { authorization: 'Bearer x' }, body: JSON.stringify(body) }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
  const longQuote = speaker => ({ postType: 'long-quote', title: 'Mahomes', sport: 'NFL', team: 'Kansas City Chiefs', fields: { text: QUOTE, ...(speaker === undefined ? {} : { speaker }) }, photoQuery: 'Patrick Mahomes Chiefs', why: 'His words.' });

  // The writer names him; the tag gets his full name.
  groqReplies = [JSON.stringify({ designs: [longQuote('Mahomes')] })];
  let res = await post(handlerFresh(), { brief: `Patrick Mahomes on the loss: "${QUOTE}"`, formats: ['long-quote'] });
  eq(res.status, 200, 'run: 200');
  const lq = res.body.designs.find(d => d.postType === 'long-quote');
  ok(Boolean(lq), 'run: the Long Quote is kept');
  eq(lq?.fields.speaker, 'Patrick Mahomes', 'run: fields.speaker is the full name');
  eq(lq?.lines, [QUOTE], 'run: lines are the quote only (unchanged)');
  ok(/"speaker"/.test(groqRequests[0].messages[0].content), 'run: the writer is asked for the speaker');

  // Nobody named anywhere: the Long Quote is dropped, no repair call, a note says why.
  groqRequests.length = 0;
  groqReplies = [JSON.stringify({ designs: [longQuote('Josh Allen'), longQuote(undefined)] })];
  res = await post(handlerFresh(), { brief: `Long quote post: "${QUOTE}"`, formats: ['long-quote'] });
  eq(res.status, 200, 'run (no speaker): 200');
  ok(!res.body.designs.some(d => d.postType === 'long-quote'), 'run (no speaker): no Long Quote with nobody on its tag');
  eq(groqRequests.length, 1, 'run (no speaker): no repair or re-plan call (AI cost unchanged)');
  ok((res.body.notes || []).some(n => /names no speaker/.test(n)), 'run (no speaker): the skipped note says why');
  ok((res.body.notes || []).some(n => /^No Long Quote: .*Name the speaker in the brief/.test(n)), 'run (no speaker): a plain note says how to get one');

  // Review 2026-12-10: on Auto, a nameless Long Quote no longer turns off the
  // locked-intent re-plan; the re-plan leaves Long Quote out, so an
  // unattributed quote can come back as a Quote card (which shows no name).
  groqRequests.length = 0;
  groqReplies = [JSON.stringify({ designs: [longQuote(undefined)] }), JSON.stringify({ designs: [] })];
  res = await post(handlerFresh(), { brief: `Quote post: "${QUOTE}"` });
  eq(res.status, 200, 'run (Auto, no speaker): 200');
  eq(groqRequests.length, 2, 'run (Auto, no speaker): the locked-intent re-plan still runs');
  const replanAsk = groqRequests[1]?.messages?.[0]?.content || '';
  const replanList = (replanAsk.match(/Reply again using ONLY these templates: ([^.]*)\./) || [])[1] || '';
  ok(/\bquote\b/.test(replanList) && !/long-quote/.test(replanList), `run (Auto, no speaker): the re-plan asks for the other quote templates, not Long Quote (${replanList})`);
  ok(!res.body.designs.some(d => d.postType === 'long-quote'), 'run (Auto, no speaker): no nameless Long Quote');
  // A short unattributed quote on Auto: the Quote card (no name on it) is made.
  groqRequests.length = 0;
  const SHORT = 'We are not done yet. Not even close.';
  groqReplies = [JSON.stringify({ designs: [{ ...longQuote(undefined), fields: { text: SHORT } }] })];
  res = await post(handlerFresh(), { brief: `Quote post: "${SHORT}"` });
  ok(res.body.designs.some(d => d.postType === 'quote') && !res.body.designs.some(d => d.postType === 'long-quote'), 'run (Auto, short quote, no speaker): a Quote card, no nameless Long Quote');
  delete process.env.GROQ_API_KEY;

  // Rewrites (Gateway mocked): the speaker's full name stays; a design with
  // nothing to name is refused before any AI call; fields: null is a 400.
  process.env.AI_GATEWAY_API_KEY = 'gw-test';
  const rewriteSpec = { postType: 'long-quote', title: 'Mahomes', sport: 'NFL', team: 'Kansas City Chiefs', fields: { text: QUOTE, speaker: 'Patrick Mahomes' }, lines: [QUOTE], photoQuery: 'Patrick Mahomes Chiefs' };
  gatewayReply = JSON.stringify({ fields: { text: 'We have to be better in the fourth quarter.', speaker: 'Mahomes' } });
  res = await post(handlerFresh(), { mode: 'rewrite', instruction: 'shorter', brief: `Mahomes on the loss: "${QUOTE}"`, spec: rewriteSpec });
  eq(res.status, 200, `rewrite: 200 (${res.body.error || ''})`);
  eq(res.body.design?.fields?.speaker, 'Patrick Mahomes', 'rewrite: the speaker stays Patrick Mahomes (not shortened to the brief\'s "Mahomes")');
  gatewayRequests.length = 0;
  res = await post(handlerFresh(), { mode: 'rewrite', instruction: 'shorter', brief: `Mahomes on the loss: "${QUOTE}"`, spec: { ...rewriteSpec, fields: null } });
  eq([res.status, gatewayRequests.length], [400, 0], 'rewrite: fields null is a 400, no AI call');
  res = await post(handlerFresh(), { mode: 'rewrite', instruction: 'shorter', brief: `"${QUOTE}"`, spec: { ...rewriteSpec, fields: { text: QUOTE } } });
  eq([res.status, gatewayRequests.length], [422, 0], 'rewrite: an unnamed Long Quote and a brief naming nobody: refused before the AI call');
  ok(/does not say who said it/.test(res.body.error || ''), 'rewrite: the refusal says to add the speaker');
  delete process.env.AI_GATEWAY_API_KEY;
}

// ─── 3. The page: Design from a brief -> the spec bridge -> the name tag ──
{
  const Core = require(path.join(ROOT, 'frameup-brief-core.js'));
  // The real applyNameTag from frameup-spec.js, run on the stub editor.
  const specSrc = read('frameup-spec.js');
  const tagFn = specSrc.slice(specSrc.indexOf('  function applyNameTag(spec) {'), specSrc.indexOf('  // ── Team graphic'));
  ok(tagFn.length > 100 && /applyNameTag\(spec\);\s*await applyPhoto\(spec\);/.test(specSrc), 'spec bridge: every applied spec sets the name tag (after the text, before the render)');
  const makeEditor = (start = 'BY ES STAFF', postType = 'long-quote') => {
    const input = { value: start };
    const applied = [];
    const ctx = {
      console, setTimeout, clearTimeout, Promise,
      requestAnimationFrame: fn => setTimeout(fn, 0),
      FrameUpBriefCore: Core,
      activeWorkspace: 'instagram',
      LONG_QUOTE_TEMPLATE: { byline: { defaultText: 'BY ES STAFF' } },
      state: { longQuoteName: start, postType },
      document: { readyState: 'complete', fonts: { ready: Promise.resolve() }, getElementById: id => (id === 'long-quote-name' ? input : null), querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
      addEventListener: () => {},
      render: () => {},
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(`${tagFn}\nwindow.applyNameTag = applyNameTag;`, ctx, { filename: 'frameup-spec.js#applyNameTag' });
    ctx.FrameUpSpec = { SUPPORTED: ['cover', 'quote', 'long-quote'], apply: async spec => { applied.push(spec); ctx.applyNameTag(spec); ctx.state.postType = spec.postType; }, ready: async () => {} };
    vm.runInContext(read('frameup-brief-apply.js'), ctx, { filename: 'frameup-brief-apply.js' });
    return { ctx, input, applied };
  };
  const option = { template: 'long-quote', fields: { text: QUOTE }, lines: [QUOTE] };
  {
    const { ctx, input, applied } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow(option, { workspace: 'instagram', brief: `Mahomes on the loss: "${QUOTE}"`, subject: 'Patrick Mahomes' });
    eq(plain(applied[0].fields), { text: QUOTE, speaker: 'Patrick Mahomes' }, 'brief: the speaker goes to the spec bridge as fields.speaker');
    eq([ctx.state.longQuoteName, input.value], ['PATRICK MAHOMES', 'PATRICK MAHOMES'], 'brief: the name tag and the panel field');
  }
  {
    const { ctx } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow(option, { workspace: 'instagram', brief: `Travis Kelce on the loss: "${QUOTE}"`, subject: 'Jason Kelce' });
    eq(ctx.state.longQuoteName, 'TRAVIS KELCE', 'brief: a full name is never swapped for the subject\'s (same surname)');
  }
  {
    // Review 2 (2026-12-10): Design from a brief printed CHIEFS QB PATRICK.
    const { ctx, applied } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow(option, { workspace: 'instagram', brief: `Chiefs QB Patrick Mahomes said: "${QUOTE}"`, subject: 'Patrick Mahomes' });
    eq([applied[0].fields.speaker, ctx.state.longQuoteName], ['Patrick Mahomes', 'PATRICK MAHOMES'], 'brief: Chiefs QB Patrick Mahomes said: -> PATRICK MAHOMES (not CHIEFS QB PATRICK)');
  }
  {
    const { ctx } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow(option, { workspace: 'instagram', brief: `Travis Kelce's brother Jason Kelce said: "${QUOTE}"`, subject: 'Travis Kelce' });
    eq(ctx.state.longQuoteName, 'JASON KELCE', 'brief: Travis Kelce\'s brother Jason Kelce said: -> JASON KELCE');
  }
  {
    // A name typed for the last quote; a NEW brief design with no named speaker.
    const { ctx, input, applied } = makeEditor('TRAVIS KELCE');
    await ctx.FrameUpBriefApply.applyNow(option, { workspace: 'instagram', brief: `"${QUOTE}"`, subject: 'Patrick Mahomes' });
    eq(applied[0].keepName, false, 'new design: keepName is off');
    eq([ctx.state.longQuoteName, input.value], ['BY ES STAFF', 'BY ES STAFF'], 'new design, no speaker: the typed name is not carried over (default tag)');
  }
  {
    // An edit (Edit with AI, Undo, a rewrite) of the Long Quote on the canvas keeps its tag.
    const { ctx, applied } = makeEditor('TRAVIS KELCE');
    await ctx.FrameUpBriefApply.applyNow(option, { workspace: 'instagram', brief: `"${QUOTE}"`, edit: true });
    eq(applied[0].keepName, true, 'edit: keepName on');
    eq(ctx.state.longQuoteName, 'TRAVIS KELCE', 'edit of a Long Quote, no speaker: the name it has stays');
  }
  {
    // An edit that turns another template into a Long Quote: the old tag is not this quote's.
    const { ctx, applied } = makeEditor('TRAVIS KELCE', 'quote');
    await ctx.FrameUpBriefApply.applyNow(option, { workspace: 'instagram', brief: `"${QUOTE}"`, edit: true });
    eq([applied[0].keepName, ctx.state.longQuoteName], [false, 'BY ES STAFF'], 'edit into a Long Quote: default tag (the name was another design\'s)');
  }
  {
    const { ctx } = makeEditor('TRAVIS KELCE');
    await ctx.FrameUpBriefApply.applyNow(option, { workspace: 'instagram', brief: `Mahomes on the loss: "${QUOTE}"`, subject: 'Patrick Mahomes', edit: true });
    eq(ctx.state.longQuoteName, 'PATRICK MAHOMES', 'edit, the brief names the speaker: the speaker');
  }
  {
    // A speaker that is not the brief's own never reaches the tag.
    const { ctx, applied } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow({ ...option, fields: { text: QUOTE, speaker: 'Josh Allen' } }, { workspace: 'instagram', brief: `"${QUOTE}"` });
    ok(!('speaker' in applied[0].fields) && ctx.state.longQuoteName === 'BY ES STAFF', 'brief: a speaker the brief does not name is dropped');
  }
  {
    const { ctx, applied } = makeEditor('TRAVIS KELCE');
    await ctx.FrameUpBriefApply.applyNow({ template: 'quote', fields: {}, lines: ['WE ARE NOT', 'DONE YET'] }, { workspace: 'instagram', brief: 'Mahomes: "We are not done yet"' });
    ok(!('speaker' in applied[0].fields) && ctx.state.longQuoteName === 'TRAVIS KELCE', 'other templates leave the Long Quote tag alone');
  }
  {
    // Generate's spec (fields.speaker from es-generate) through the same function.
    const { ctx, input } = makeEditor('TRAVIS KELCE');
    ctx.applyNameTag({ postType: 'long-quote', lines: [QUOTE], fields: { text: QUOTE, speaker: 'Patrick Mahomes' } });
    eq([ctx.state.longQuoteName, input.value], ['PATRICK MAHOMES', 'PATRICK MAHOMES'], 'Generate: the speaker on the tag');
    ctx.applyNameTag({ postType: 'long-quote', lines: [QUOTE], fields: { text: QUOTE } });
    eq(ctx.state.longQuoteName, 'BY ES STAFF', 'Generate: a spec with no speaker (older saved designs) never keeps the last name');
  }
  // Wiring: openOption marks edits; the editor loads the new files.
  const brief = read('frameup-brief.js');
  ok(/let ctx = \{ \.\.\.ctxFor\(index\), edit: reason !== 'open' && reason !== 'pick' \};/.test(brief), 'frameup-brief.js: open / pick are new designs, every other reason an edit');
  const html = read('index.html');
  // Any dated key from this change on (2026MMDD-name), never the keys from before it.
  const keyOf = file => (html.match(new RegExp(`<script src="${file.replace(/\./g, '\\.')}\\?v=(20\\d{6}-[a-z0-9]+)"><\/script>`)) || [])[1] || '';
  ok(keyOf('frameup-spec.js') >= '20261204-speaker1' && keyOf('frameup-spec.js') !== '20261204-split1', `index.html: frameup-spec.js at a new dated key (${keyOf('frameup-spec.js')})`);
  ok(keyOf('frameup-brief.js') >= '20261210-quote1' && !['20261210-table3'].includes(keyOf('frameup-brief.js')), `index.html: frameup-brief.js at a new dated key, it loads -core / -apply at its key (${keyOf('frameup-brief.js')})`);
}

console.log(`long quote speaker: ${passed} checks passed`);
