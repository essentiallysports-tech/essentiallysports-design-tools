#!/usr/bin/env node
// The brief zoo: Design from a brief on ~40 messy, real-style briefs in formats
// nobody coded for (scripts/fixtures/brief-zoo/briefs.json): Google Doc
// posts, Slack one-liners, emoji and markdown labels, photo notes, Left /
// Right, Q&A, tables, schedules, prose, multi-post docs. It measures
// ADAPTIVITY: did the design use the person's copy word for word, never print
// an instruction, fit, follow the photo notes, and match the brief's shape?
//
// MOCKED (default, $0, in the release suite): the real brief-design server
// with the model stubbed by an oracle plan (what a model that understood the
// brief returns: its copy, instructions, photos, and a design per slide, or
// "no template fits" so FrameUp designs a new layout), the ES Image Pool
// stubbed, the AI judge stubbed (it passes when the code checks pass). Every
// case must pass the code checks on that path (exit 1 otherwise). The no-AI
// fallback (both plan attempts down) is reported too; there only "no empty
// photo slot" and an honest answer are required. The live failures of
// 2026-11-30 (cases with liveBad) are replayed as the model's real misreading
// (blocking): the plan repair must catch it, whether the repair comes back
// right or not.
//   node scripts/check-brief-zoo.mjs
//   node scripts/check-brief-zoo.mjs --only owner-wagler-left-right --verbose
//
// LIVE (opt-in, costs money, never in the suite): each brief goes to a running
// FrameUp (EVAL_URL, bearer EVAL_TOKEN) with the real model; the code checks run
// on the reply; the lead design is rendered in the real editor (headless
// Chrome, the reply served to the page) and judged by Opus vision through the
// AI Gateway (AI_GATEWAY_API_KEY): "Did it understand what was asked? Is the
// template right? Would an ES editor post it?" Prints the plan and an estimate,
// and sends nothing without --yes.
//   EVAL_URL=https://frameup.essentiallysports.com EVAL_TOKEN=... AI_GATEWAY_API_KEY=... \
//     node scripts/check-brief-zoo.mjs --live --max 10 --yes
// Estimate: ~$0.12-0.25 per brief (plan + layouts) + ~$0.02 for the judge.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUITE = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/brief-zoo/briefs.json'), 'utf8'));
const fnDir = path.join(ROOT, 'netlify/functions');

const ARGS = (() => {
  const out = { live: false, yes: false, only: [], max: 0, verbose: false, quiet: false, json: '' };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === '--live') out.live = true;
    else if (a[i] === '--yes') out.yes = true;
    else if (a[i] === '--verbose' || a[i] === '-v') out.verbose = true;
    else if (a[i] === '--quiet' || a[i] === '-q') out.quiet = true;
    else if (a[i] === '--only') out.only.push(...String(a[++i]).split(','));
    else if (a[i] === '--max') out.max = Number(a[++i]) || 0;
    else if (a[i] === '--json') out.json = a[++i];
  }
  return out;
})();
const cases = SUITE.cases.filter(c => !ARGS.only.length || ARGS.only.includes(c.id)).slice(0, ARGS.max || undefined);

// ─── The fixture is well formed ─────────────────────────────────────────────
{
  const ids = new Set();
  SUITE.cases.forEach(c => {
    assert.ok(c.id && !ids.has(c.id), `case id missing or repeated: ${c.id}`);
    ids.add(c.id);
    assert.ok(String(c.brief || '').trim(), `${c.id}: empty brief`);
    (c.expect.copy || []).forEach(([text]) => assert.ok(c.brief.toLowerCase().includes(String(text).toLowerCase()), `${c.id}: copy "${text}" is not in the brief`));
    (c.expect.never || []).forEach(text => assert.ok(c.brief.toLowerCase().includes(String(text).toLowerCase()), `${c.id}: never "${text}" is not in the brief`));
  });
  assert.ok(SUITE.cases.length >= 40, `the zoo has ${SUITE.cases.length} briefs; keep 40+`);
}

// ─── The checks (shared by both modes) ──────────────────────────────────────
const norm = t => String(t ?? '').normalize('NFKC').replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
const squash = t => ` ${norm(t).replace(/[^a-z0-9]+/g, ' ').trim()} `;
function stringsIn(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach(x => stringsIn(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach(x => stringsIn(x, out));
  return out;
}
// Everything a design shows: its fields (or rows) and an AI layout's text layers.
const textsOf = option => [...stringsIn(option?.fields || {}), ...stringsIn(option?.listicle?.rows || []), ...(option?.scene?.layers || []).map(l => (l.type === 'number' ? `${l.prefix || ''}${l.value || ''}${l.suffix || ''} ${l.label || ''}` : l.text)).filter(Boolean)];
const PHOTO_TEMPLATES = new Set(['cover', 'quote', 'long-quote', 'stats-single-ent', 'player-stat-line', 'team-record', 'asap-template-1']);
const TWO_SIDED = new Set(['stats-double-ent', 'double-entity-quote']);
// The new layouts that keep two sides (people) or two states (Before / After).
const TWO_SIDED_LAYOUTS = new Set(['split-facts', 'versus-cards', 'split-versus', 'comparison-grid', 'before-after']);
const FAMILY = {
  quote: o => ['quote', 'long-quote', 'double-entity-quote'].includes(o.template) || (o.template === 'ai-layout' && /quote/.test(o.structure || '')),
  stats: o => ['player-stat-line', 'stats-single-ent', 'stats-double-ent'].includes(o.template) || (o.template === 'ai-layout' && /stat|number|bars/.test(o.structure || '')),
  list: o => o.template !== 'cover',
  comparison: o => TWO_SIDED.has(o.template) || (o.template === 'ai-layout' && Boolean(o.layoutData?.versus || o.layoutData?.sides?.length === 2 || TWO_SIDED_LAYOUTS.has(o.structure || ''))),
};
// -> { ok, checks: { name: { ok, why } } }
function grade(kase, status, body, { photoQueries = null, looseNames = false } = {}) {
  const ex = kase.expect;
  const checks = {};
  const options = body?.options || [];
  const slideOption = n => (n === 1 ? options[0] : (body?.slides || []).find(s => s.n === n)?.option);
  const all = [...options, ...(body?.slides || []).map(s => s.option)].filter(Boolean);
  const set = (name, why) => { checks[name] = why.length ? { ok: false, why: why.join('; ') } : { ok: true }; };
  // An honest answer: designs, or (a research ask) a clear 422.
  set('answer', status === 200 && options.length ? [] : ex.research && status === 422 ? [] : [`status ${status}, ${options.length} option(s): ${body?.error || ''}`]);
  // The person's copy on its slide's design, word for word.
  set('copy', ex.research ? [] : (ex.copy || []).filter(([, role]) => role !== 'caption').flatMap(([text, , slide]) => {
    const o = slideOption(slide || 1);
    if (!o) return [`slide ${slide || 1} has no design for "${text}"`];
    return squash(textsOf(o).join(' ')).includes(squash(text)) ? [] : [`"${text}" is not on slide ${slide || 1}'s design (${o.template}${o.structure ? `:${o.structure}` : ''})`];
  }));
  // Instructions are never printed, on any design.
  set('never', (ex.never || []).flatMap(text => all.filter(o => norm(textsOf(o).join(' \n ')).includes(norm(text))).map(o => `"${text}" printed on ${o.template}`)));
  // Fits: no photo template with an empty slot; the bullet card holds its words.
  set('fit', all.flatMap(o => {
    const why = [];
    if (PHOTO_TEMPLATES.has(o.template) && !(body?.photos || []).length) why.push(`${o.template} with no photo`);
    if (o.template === 'asap-template-1') { const n = String(o.fields?.title || '').length + (o.fields?.rows || []).join('').length; if (n > 620) why.push(`the bullet card holds ${n} characters (overflow)`); }
    return why;
  }));
  // The photo notes are followed: one search per named person, never "X and Y".
  if (photoQueries) {
    const asked = new Set(photoQueries.map(q => norm(q)));
    // looseNames (the code's own read of the sides): "Jokic" is a search for Nikola Jokic.
    const searched = who => asked.has(norm(who)) || (looseNames && [...asked].some(q => q === norm(who.split(' ').slice(-1)[0])));
    set('photos', [
      ...(ex.photos || []).filter(([who]) => !searched(who)).map(([who]) => `never searched the pool for ${who}`),
      ...photoQueries.filter(q => / and | & /i.test(q)).map(q => `searched "${q}" as one person`),
    ]);
  } else {
    const shown = new Set([...(body?.photos || []).map(p => norm(p.person || p.title)), ...(body?.sidePhotos || []).map(s => norm(s.who))]);
    set('photos', (ex.photos || []).filter(([who]) => !(kase.noPhoto || []).includes(who) && ![...shown].some(s => s.includes(norm(who)))).map(([who]) => `no photo of ${who} came back`));
  }
  // The shape: two sides stay two sides (with both names), a carousel has its slides.
  const lead = options[0];
  const shape = [];
  if (ex.structure === 'carousel' && Number(body?.slideCount || 0) !== ex.slides) shape.push(`${body?.slideCount || 0} slides, the brief has ${ex.slides}`);
  if (lead && FAMILY[ex.structure] && !ex.research && !FAMILY[ex.structure](lead)) shape.push(`the lead is ${lead.template}${lead.structure ? `:${lead.structure}` : ''}, not a ${ex.structure} design`);
  if (lead && ex.structure === 'comparison') (ex.photos || []).forEach(([who]) => { if (!squash(textsOf(lead).join(' ')).includes(squash(who.split(' ').slice(-1)[0]))) shape.push(`${who}'s name is not on the lead`); });
  set('structure', shape);
  return { ok: Object.values(checks).every(c => c.ok), checks };
}

// ─── The oracle plan (what a model that understood the brief returns) ───────
function oraclePlan(kase, CORE) {
  const ex = kase.expect;
  if (ex.research) return { structure: ex.structure || 'ask', copy: [], instructions: [], photos: [], research: [kase.brief], slides: [], notes: [] };
  const copy = (ex.copy || []).map(([text, role, slide], i) => ({ id: `c${i + 1}`, slide: slide || 1, role, text }));
  const n = Math.max(1, ...copy.map(c => c.slide));
  const slides = [];
  for (let s = 1; s <= n; s += 1) {
    const mine = copy.filter(c => c.slide === s);
    const of = role => mine.filter(c => c.role === role);
    const head = of('headline')[0] || of('title')[0];
    const rows = [...of('bullet'), ...of('subhead'), ...of('text')];
    const quotes = of('quote');
    const uses = mine.filter(c => c.role !== 'speaker' && c.role !== 'caption').map(c => c.id);
    let designs = [];
    if (of('left').length && of('right').length) designs = [];
    else if (quotes.length === 2) {
      const sp = of('speaker');
      if (sp.length === 2) designs = [{ template: 'double-entity-quote', uses: [...uses, ...sp.map(c => c.id)], why: 'Both quotes', fields: { a: { quote: quotes[0].text.replace(/[.]+$/, ''), name: sp[0].text, context: '' }, b: { quote: quotes[1].text.replace(/[.]+$/, ''), name: sp[1].text, context: '' } } }];
    } else if (quotes.length === 1 && !rows.length) {
      const q = quotes[0].text.replace(/[.,;:!]+$/, '');
      const lines = CORE.chunkWords(q, 18, 3);
      designs = [lines.length ? { template: 'quote', uses, why: 'Their words', fields: { lines } } : { template: 'long-quote', uses, why: 'Their words', fields: { text: q } }];
    } else if (head && rows.length && rows.length <= 6) designs = [{ template: 'asap-template-1', uses, why: 'The headline with its facts', fields: { title: head.text, rows: rows.map(r => r.text) } }];
    else if (head && !rows.length && !of('stat').length) {
      const pills = CORE.chunkWords(head.text, 20, 4);
      if (pills.length) designs = [{ template: 'cover', uses, why: 'The headline over a photo', fields: { pills } }];
    }
    slides.push({ n: s, shape: ex.structure, fit: designs.length ? 'good' : 'none', designs });
  }
  return {
    structure: ex.structure, posts: /post 2/i.test(kase.brief) && /post 1/i.test(kase.brief) ? 2 : 1, post: 1, subject: (ex.photos[0] || [''])[0], sport: '', team: '',
    copy, instructions: (ex.never || []).map(text => ({ text, kind: 'label' })),
    photos: (ex.photos || []).map(([who, slot, slide]) => ({ slide: slide || 1, slot, who })),
    sides: (ex.sides || []).map(([name, side, person]) => ({ slide: 1, side, name, person })),
    research: [], slides, notes: [],
  };
}

// ─── The live failures (live run 2026-11-30, 36/42) as a model reply ────────
// What the model really returned for the two-sided briefs it misread:
//   stats   the plan says comparison, but each side's lines came back as
//           stats (no left / right copy) and one side's photo only
//           (left-right-stats, layout-hint-sides: a hero stat with one photo);
//   labels  every brief line as copy with its side label ("Player A: …",
//           "Left: Cooper Flagg", "Jokic: …", "Before: …"), read as one list
//           (player-ab, versus-colon, lendeborg-not-found, before-after).
function badPlan(kase, CORE) {
  const o = oraclePlan(kase, CORE);
  if (kase.liveBad === 'stats') return { ...o, structure: 'comparison', copy: o.copy.map(c => (['left', 'right'].includes(c.role) ? { ...c, role: 'stat' } : c)), photos: o.photos.filter(p => p.slot === 'right'), sides: [], slides: [{ n: 1, shape: 'stats', fit: 'none', designs: [] }] };
  const head = o.copy.find(c => c.role === 'headline');
  const lines = kase.brief.split('\n').map(l => l.replace(/^\s*[-•*]\s*/, '').trim()).filter(l => l && !/^(?:headline|layout)\s*:/i.test(l));
  const copy = [...(head ? [head] : []), ...lines.map((text, i) => ({ id: `b${i + 1}`, slide: 1, role: 'bullet', text }))];
  const rows = copy.filter(c => c.role === 'bullet');
  const designs = head && rows.length <= 6 ? [{ template: 'asap-template-1', uses: copy.map(c => c.id), why: 'The headline with its facts', fields: { title: head.text, rows: rows.map(r => r.text) } }] : [];
  return { ...o, structure: 'list', copy, photos: o.photos.slice(-1), sides: [], slides: [{ n: 1, shape: 'list', fit: designs.length ? 'good' : 'none', designs }] };
}

// ─── Mocked run ─────────────────────────────────────────────────────────────
async function runMocked() {
  for (const name of ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'AI_FAIL_CLOSED', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'ES_MCP_ACCESS_TOKEN', 'ES_MCP_REFRESH_TOKEN', 'ES_MCP_CLIENT_ID', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'GENERATE_AI']) delete process.env[name];
  process.env.AI_GATEWAY_API_KEY = 'zoo-stub-not-a-key';
  const authPath = path.join(fnDir, '_supabase-auth.js');
  const realAuth = require(authPath);
  require.cache[authPath].exports = { ...realAuth, authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }), verifyEsUser: async () => ({ ok: true, user: { id: 'u1', email: 'zoo@essentiallysports.com' } }) };
  const blocked = [];
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async url => {
    const href = String(url);
    if (href.endsWith('/rpc/frameup_my_ai_spend')) return reply(200, [{ total_usd: 0, by_feature: {}, calls: 1 }]);
    if (href.endsWith('/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: 0 }]);
    if (href.endsWith('/rpc/frameup_my_ai_calls_last_hour')) return reply(200, 0);
    if (href.includes('/rest/v1/') || href.includes('/wp-json/wp/v2/')) return reply(200, []);
    blocked.push(href);
    throw new Error(`zoo: offline (${href})`);
  };
  const quiet = console.error;
  console.error = () => {};
  console.warn = () => {};
  const CORE = require(path.join(ROOT, 'frameup-brief-core.js'));
  const Brief = require(path.join(fnDir, 'brief-design.js'));
  const T = Brief._test;
  let kase = null;
  let mode = 'plan';
  let photoQueries = [];
  let repairMode = 'fixes';
  let fixCalls = 0;
  let planOverride = null;
  let noPhotoOverride = null;
  let atFix = null;
  let photoDelay = {};
  let photoArgs = [];
  T.deps.aiPlan = async args => {
    if (planOverride) {
      if (args.track?.task === 'plan-fix') { fixCalls += 1; atFix = [...photoQueries]; return { text: JSON.stringify(oraclePlan(kase, CORE)), cost: 0 }; }
      if (args.track?.feature === 'brief-design-plan-repair') return { text: JSON.stringify({ slides: [] }), cost: 0 };
      return { text: JSON.stringify(planOverride), cost: 0 };
    }
    if (mode === 'bad') {
      // The plan-level repair (plan-fix): it comes back right, or as wrong as before.
      if (args.track?.task === 'plan-fix') { fixCalls += 1; return { text: JSON.stringify(repairMode === 'fixes' ? oraclePlan(kase, CORE) : badPlan(kase, CORE)), cost: 0 }; }
      if (args.track?.feature === 'brief-design-plan-repair') return { text: JSON.stringify({ slides: [] }), cost: 0 };
      return { text: JSON.stringify(badPlan(kase, CORE)), cost: 0 };
    }
    if (mode !== 'plan') throw new Error('zoo: the model is down');
    return { text: JSON.stringify(oraclePlan(kase, CORE)), cost: 0 };
  };
  T.deps.aiText = async () => { throw new Error('zoo: no writer'); };
  T.deps.aiLight = async () => ({ text: '{"ok": true, "problem": "", "name": ""}', cost: 0 });
  T.deps.aiLayout = async () => { throw new Error('zoo: the designer is stubbed (FrameUp\'s own version stands in)'); };
  T.deps.aiWebResearch = async () => { throw new Error('zoo: no web'); };
  T.deps.esCoverage = async () => ({ articles: [] });
  T.deps.esTags = async () => [];
  T.deps.fetchTweet = async () => null;
  T.deps.findHeadshot = async () => ({ ok: false, reason: 'not-found' }); // headshots stay offline in the zoo
  T.deps.findPhotos = async args => {
    const who = String(args.person || args.team || args.query || '');
    if (args.person) { photoQueries.push(who); photoArgs.push({ person: who, team: args.team || '' }); }
    if (photoDelay[who]) await new Promise(r => setTimeout(r, photoDelay[who]));
    if ((noPhotoOverride || kase.noPhoto || []).some(n => norm(n) === norm(who))) return { ok: true, photos: [] };
    const slug = encodeURIComponent(who);
    return { ok: true, cost: 0, photos: [{ url: `/api/es-image-search?image=${slug}`, sourceUrl: `https://image-cdn.essentiallysports.com/${slug}.jpg`, title: `${who} photo`, verified: true, kind: 'portrait', source: 'es-agency' }], cutouts: [] };
  };
  const call = async body => {
    const res = await Brief.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer zoo' }, body: JSON.stringify(body) });
    return { status: res.statusCode, body: JSON.parse(res.body) };
  };
  const results = [];
  for (const c of cases) {
    kase = c;
    const runs = {};
    for (const m of ['plan', 'fallback']) {
      mode = m;
      photoQueries = [];
      T.STATS.at = 0; T.STATS.ttl = 0;
      const res = await call({ mode: 'design', workspace: 'instagram', brief: c.brief });
      const g = grade(c, res.status, res.body, { photoQueries });
      // The judge (stubbed): passes when the code checks pass. Live mode asks Opus.
      g.judge = { understood: g.ok, template: g.checks.structure.ok, postable: g.ok, source: 'stub' };
      runs[m] = { ...g, status: res.status, path: res.body?.debug?.path || '', lead: res.body?.options?.[0] ? `${res.body.options[0].template}${res.body.options[0].structure ? `:${res.body.options[0].structure}` : ''}` : '-' };
    }
    results.push({ id: c.id, kind: c.kind, plan: runs.plan, fallback: runs.fallback });
  }
  // The live failures replayed: the model's misreading must be caught (one
  // plan repair) and end in a two-sided design with no label printed, whether
  // the repair comes back right or not (then: the code's read of the sides).
  const guards = [];
  for (const c of SUITE.cases.filter(x => x.liveBad && (!ARGS.only.length || ARGS.only.includes(x.id)))) {
    kase = c;
    mode = 'bad';
    for (const r of ['fixes', 'fails']) {
      repairMode = r;
      photoQueries = [];
      fixCalls = 0;
      T.STATS.at = 0; T.STATS.ttl = 0;
      const res = await call({ mode: 'design', workspace: 'instagram', brief: c.brief });
      const g = grade(c, res.status, res.body, { photoQueries, looseNames: r === 'fails' });
      const want = r === 'fixes' ? 'repaired' : 'fallback-versus';
      if (fixCalls !== 1) g.checks.repair = { ok: false, why: `${fixCalls} plan repair call(s), want 1` };
      else if (res.body?.debug?.planFix !== want) g.checks.repair = { ok: false, why: `planFix ${res.body?.debug?.planFix || '(none)'}, want ${want}` };
      else g.checks.repair = { ok: true };
      g.ok = Object.values(g.checks).every(x => x.ok);
      guards.push({ id: c.id, repair: r, ok: g.ok, checks: g.checks, lead: res.body?.options?.[0] ? `${res.body.options[0].template}${res.body.options[0].structure ? `:${res.body.options[0].structure}` : ''}` : '-' });
    }
  }
  // Live round 2 (2026-11-30, 37/42). Each guard: [id, name, setup, check(body)].
  const layer = (o, slot) => (o?.scene?.layers || []).find(l => l.type === 'photo' && l.photoSlot === slot);
  const slug = who => encodeURIComponent(who);
  const round2 = [
    // A side with no photo keeps its slot: the found side's photo stays on its own side.
    ['player-ab', 'left side has no photo', () => { noPhotoOverride = ["Ja'Marr Chase"]; }, body => {
      const o = body.options?.[0];
      const b = layer(o, 'subject.1');
      return [
        ...(!b || !String(b.src).includes(slug('Justin Jefferson')) ? [`Jefferson's photo is not on the right side (${(o?.scene?.layers || []).filter(l => l.type === 'photo').map(l => `${l.photoSlot}=${l.src}`).join(', ') || 'no photo layers'})`] : []),
        ...(layer(o, 'subject') ? ['the left side shows a photo, but Chase has none'] : []),
        ...(!(body.sidePhotos || []).some(sp => sp.who === 'Justin Jefferson') ? ['no sidePhotos for Jefferson'] : []),
      ];
    }],
    ['lendeborg-not-found', 'right side has no photo', () => {}, body => {
      const o = body.options?.[0];
      const a = layer(o, 'subject');
      return [...(!a || !String(a.src).includes(slug('Cooper Flagg')) ? ['Flagg\'s photo is not on the left side'] : []), ...(layer(o, 'subject.1') ? ['the right side shows a photo, but Bailey has none'] : [])];
    }],
    // Each side's search starts when the plan lands, before the plan repair.
    ['player-ab', 'searches before the repair', () => {
      const o = oraclePlan(kase, CORE);
      planOverride = { ...o, copy: o.copy.map(c => (c.text === '1,708 yards' ? { ...c, text: "Player A: Ja'Marr Chase - 1,708 yards" } : c)) };
    }, () => [
      ...(fixCalls !== 1 ? [`${fixCalls} plan repair call(s), want 1`] : []),
      ...["Ja'Marr Chase", 'Justin Jefferson'].filter(who => !(atFix || []).includes(who)).map(who => `${who}'s photo search had not started when the plan repair was asked`),
    ]],
    // The plan wants research but designed the person's own headline: the plan is used.
    ['plain-headline', 'plan with a research wish', () => {
      const o = oraclePlan(kase, CORE);
      planOverride = { ...o, research: ["the name of the coach who was fired"] };
    }, body => (body.debug?.path === 'legacy' ? [`path legacy (planSkip ${body.debug?.planSkip})`] : [])],
    // Nothing planned for slide 1 (fit good, no designs): a new layout is tried;
    // whatever path designs it, the headline stays word for word.
    ['plain-headline', 'plan with no designs', () => {
      const o = oraclePlan(kase, CORE);
      planOverride = { ...o, slides: [{ n: 1, shape: 'single', fit: 'good', designs: [] }] };
      T.deps.aiText = async () => ({ text: JSON.stringify({ subject: '', sport: 'NBA', team: 'Milwaukee Bucks', options: [{ template: 'cover', why: 'News', fields: { pills: ['Bucks Fire', 'Head Coach'] } }] }), cost: 0 });
    }, body => {
      const o = body.options?.[0];
      return [...(!body.debug?.planSkip && body.debug?.path === 'legacy' ? ['legacy without a planSkip reason'] : []), ...(o && !squash(textsOf(o).join(' ')).includes(squash('Bucks fire their head coach')) ? [`the lead (${o.template}) says "${textsOf(o).join(' / ')}"`] : [])];
    }],
    // The plan only asks for research: the legacy writer runs, and its Cover
    // keeps the headline the plan read, word for word (live: "Bucks Fire" / "Head Coach").
    ['plain-headline', 'legacy writer rewords the headline', () => {
      planOverride = { structure: 'single', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Bucks fire their head coach' }], instructions: [], photos: [], research: ['the name of the coach'], slides: [], notes: [] };
      T.deps.aiText = async () => ({ text: JSON.stringify({ subject: '', sport: 'NBA', team: 'Milwaukee Bucks', options: [{ template: 'cover', why: 'News', fields: { pills: ['Bucks Fire', 'Head Coach'] } }] }), cost: 0 });
    }, body => {
      const o = body.options?.[0];
      return o && !squash(textsOf(o).join(' ')).includes(squash('Bucks fire their head coach')) ? [`the lead (${o.template}) says "${textsOf(o).join(' / ')}"`] : [];
    }],
  ];
  // Live round 3 (2026-11-30, 38/42): the pool has the people, the side path lost them.
  const traceOf = (body, role) => (body.debug?.sidePhotoTrace || []).find(t => t.role === role) || null;
  const savedLimits = { ...T.LIMITS };
  round2.push(
    // A cold search slower than the layout's wait: the reply still gets the
    // photo, and the layout is made again with both sides' photos.
    ['player-ab', 'slow left search (re-laid out)', () => {
      Object.assign(T.LIMITS, { photoMs: 1500, photoFastMs: 800 });
      photoDelay = { "Ja'Marr Chase": 3200 };
    }, body => {
      const o = body.options?.[0];
      const a = layer(o, 'subject');
      const b = layer(o, 'subject.1');
      const t = traceOf(body, 'left');
      return [
        ...(!(body.photos || []).some(x => x.person === "Ja'Marr Chase") ? ['the reply has no photo of Chase'] : []),
        ...(!a || !String(a.src).includes(slug("Ja'Marr Chase")) ? ['Chase\'s photo is not on the lead\'s left side'] : []),
        ...(!b || !String(b.src).includes(slug('Justin Jefferson')) ? ['Jefferson\'s photo is not on the lead\'s right side'] : []),
        ...(!t || t.layout !== 'late: re-laid out' || !t.reply ? [`trace left: ${JSON.stringify(t)}`] : []),
      ];
    }],
    // Each side searches with its own team, never the post's one team.
    ['player-ab', 'each side its own team', () => {
      const o = oraclePlan(kase, CORE);
      planOverride = { ...o, team: 'Minnesota Vikings', photos: [{ slide: 1, slot: 'left', who: "Ja'Marr Chase", team: 'Cincinnati Bengals' }, { slide: 1, slot: 'right', who: 'Justin Jefferson', team: 'Minnesota Vikings' }] };
    }, () => {
      const bad = photoArgs.filter(a => a.person === "Ja'Marr Chase" && /vikings/i.test(a.team));
      return bad.length ? [`Chase was searched with the Vikings (${bad.length}x)`] : [];
    }],
    // The trace the live run reads: per side who, query, each search's count and ms, layout, reply.
    ['lendeborg-not-found', 'sidePhotoTrace', () => {}, body => {
      const l = traceOf(body, 'left');
      const r = traceOf(body, 'right');
      const fine = t => t && t.who && t.query && t.caption && typeof t.caption.ms === 'number' && typeof t.caption.found === 'number' && t.vision && 'layout' in t && 'reply' in t;
      return [
        ...(!fine(l) || l.who !== 'Cooper Flagg' || !l.reply || l.layout !== 'placed' ? [`left trace ${JSON.stringify(l)}`] : []),
        ...(!fine(r) || r.who !== 'Ace Bailey' || r.reply || r.caption.found !== 0 ? [`right trace ${JSON.stringify(r)}`] : []),
      ];
    }],
  );
  for (const [id, name, setup, check] of round2) {
    const c = SUITE.cases.find(x => x.id === id);
    if (!c || (ARGS.only.length && !ARGS.only.includes(id))) continue;
    kase = c; mode = 'plan'; planOverride = null; noPhotoOverride = null; atFix = null; fixCalls = 0; photoQueries = []; photoArgs = []; photoDelay = {};
    const writer = T.deps.aiText;
    setup();
    T.STATS.at = 0; T.STATS.ttl = 0;
    const res = await call({ mode: 'design', workspace: 'instagram', brief: c.brief });
    const g = grade(c, res.status, res.body, { photoQueries });
    if (noPhotoOverride) g.checks.photos = { ok: true };
    const why = check(res.body);
    g.checks.guard = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
    g.ok = Object.values(g.checks).every(x => x.ok);
    guards.push({ id: c.id, repair: name, ok: g.ok, checks: g.checks, lead: res.body?.options?.[0] ? `${res.body.options[0].template}${res.body.options[0].structure ? `:${res.body.options[0].structure}` : ''}` : '-' });
    T.deps.aiText = writer; planOverride = null; noPhotoOverride = null; photoDelay = {}; Object.assign(T.LIMITS, savedLimits);
  }
  console.error = quiet;
  return { results, blocked, guards };
}

// ─── Live run ───────────────────────────────────────────────────────────────
async function runLive() {
  const url = process.env.EVAL_URL;
  console.log(`brief zoo LIVE: ${cases.length} brief(s) -> ${url || '(set EVAL_URL)'}; judge: Opus vision via the AI Gateway${process.env.AI_GATEWAY_API_KEY ? '' : ' (set AI_GATEWAY_API_KEY)'}.`);
  console.log(`estimate: ~$${(cases.length * 0.14).toFixed(2)}-${(cases.length * 0.27).toFixed(2)} (design ~$0.12-0.25 + judge ~$0.02 per brief).`);
  if (!ARGS.yes || !url) { console.log('dry run: nothing sent (add --yes and EVAL_URL to run).'); return null; }
  const { findChrome, startServer, startChrome, sleep, FAKE_SESSION, BRIEF_BOX } = await import('./_qa-chrome.mjs');
  const { aiCall } = require(path.join(fnDir, '_ai-call.js'));
  const CHROME = findChrome();
  let current = null;
  const { server, base } = await startServer({ api: async (req, u, body) => (u.pathname === '/api/brief-design' ? (body?.mode === 'design' ? { status: 200, body: current } : { status: 200, body: { layouts: [], verdicts: [] } }) : null) });
  const chrome = CHROME ? await startChrome(CHROME) : null;
  const results = [];
  for (const c of cases) {
    const t0 = Date.now();
    const res = await fetch(`${url.replace(/\/$/, '')}/api/brief-design`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.EVAL_TOKEN ? { Authorization: `Bearer ${process.env.EVAL_TOKEN}` } : {}) }, body: JSON.stringify({ mode: 'design', workspace: 'instagram', brief: c.brief, layouts: true }) });
    const body = await res.json().catch(() => ({}));
    const g = grade(c, res.status, body);
    let judge = { source: 'none' };
    if (chrome && body?.options?.length && process.env.AI_GATEWAY_API_KEY) {
      current = body;
      const { send, evaluate: ev } = chrome;
      await send('Page.navigate', { url: `${base}/__blank` }); await sleep(150);
      await ev(FAKE_SESSION);
      await ev(BRIEF_BOX);
      await ev("sessionStorage.setItem('frameup.autosave.skipRestore','1'); sessionStorage.setItem('frameup.tours.offered','1'); true");
      await send('Page.navigate', { url: `${base}/index.html#instagram` });
      for (let t = 0; t < 40000; t += 250) { if (await ev('Boolean(window.FrameUpEditorUI?.ready && window.FrameUpBriefApply && window.FrameUpLayoutAI)').catch(() => false)) break; await sleep(250); }
      await ev(`(() => { document.querySelector('.fu-brief__launch')?.click(); return true; })()`); await sleep(300);
      await ev(`(() => { const i = document.querySelector('.fu-brief__input'); i.value = ${JSON.stringify(c.brief)}; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-brief="go"]').click(); return true; })()`);
      for (let t = 0; t < 30000; t += 250) { if (await ev(`!document.querySelector('.fu-brief__result').hidden`).catch(() => false)) break; await sleep(250); }
      await sleep(1500);
      const png = String(await ev(`document.getElementById('preview').toDataURL('image/png')`) || '').split(',')[1] || '';
      if (png) {
        const prompt = `You are the EssentiallySports art director. A teammate pasted this brief into FrameUp's "Design from a brief":\n-----\n${c.brief}\n-----\nThe image is the design FrameUp made (option 1). Judge it as an ES editor would. Labels, photo notes and designer notes in the brief are instructions, not copy. Answer: did it understand what was asked; is the template / layout right for this content; would an ES editor post it as is? Reply with JSON only: {"understood": true|false, "template": true|false, "postable": true|false, "score": 0-10, "issues": ["short"]}`;
        try {
          const r = await aiCall({ feature: 'brief-zoo-judge', tier: 'vision', context: false, json: true, maxTokens: 500, timeoutMs: 45000, messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }] }], track: { feature: 'brief-zoo-judge' } });
          const m = String(r.text || '').match(/\{[\s\S]*\}/);
          judge = { ...(m ? JSON.parse(m[0]) : {}), source: 'vision', model: r.model || '', cost: r.cost || 0 };
        } catch (error) { judge = { source: 'error', error: String(error?.message || error).slice(0, 120) }; }
      }
    }
    results.push({ id: c.id, kind: c.kind, live: { ...g, judge, status: res.status, path: body?.debug?.path || '', ms: Date.now() - t0, costUsd: body?.costUsd || 0, lead: body?.options?.[0] ? `${body.options[0].template}${body.options[0].structure ? `:${body.options[0].structure}` : ''}` : '-' } });
    if (!ARGS.quiet) console.log(`${g.ok ? 'ok  ' : 'FAIL'} ${c.id.padEnd(28)} ${String(body?.debug?.path || '').padEnd(15)} ${results[results.length - 1].live.lead.padEnd(28)} judge ${judge.source === 'vision' ? `${judge.understood ? 'U' : '-'}${judge.template ? 'T' : '-'}${judge.postable ? 'P' : '-'} ${judge.score ?? ''}` : judge.source}${g.ok ? '' : `  ${Object.entries(g.checks).filter(([, v]) => !v.ok).map(([k, v]) => `${k}: ${v.why}`).join(' | ').slice(0, 220)}`}`);
  }
  chrome?.close();
  server.close();
  return { results, blocked: [] };
}

// ─── Report ─────────────────────────────────────────────────────────────────
const out = ARGS.live ? await runLive() : await runMocked();
if (!out) process.exit(0);
const { results, blocked, guards = [] } = out;
if (ARGS.json) fs.writeFileSync(ARGS.json, JSON.stringify({ at: new Date().toISOString(), mode: ARGS.live ? 'live' : 'mocked', results }, null, 1));
if (!ARGS.live) {
  const names = ['answer', 'copy', 'never', 'fit', 'photos', 'structure'];
  const rate = (key, name) => `${results.filter(r => r[key].checks[name]?.ok).length}/${results.length}`;
  if (!ARGS.quiet || results.some(r => !r.plan.ok)) {
    results.forEach(r => {
      if (!ARGS.verbose && r.plan.ok && ARGS.quiet) return;
      const bad = Object.entries(r.plan.checks).filter(([, v]) => !v.ok);
      console.log(`${r.plan.ok ? 'ok  ' : 'FAIL'} ${r.id.padEnd(28)} plan ${r.plan.path.padEnd(15)} ${r.plan.lead.padEnd(30)} fallback ${r.fallback.path.padEnd(15)} ${r.fallback.lead}${bad.length ? `\n       ${bad.map(([k, v]) => `${k}: ${v.why}`).join('\n       ')}` : ''}`);
    });
  }
  console.log(`\nbrief zoo (mocked), ${results.length} briefs. AI path (oracle plan): ${names.map(n => `${n} ${rate('plan', n)}`).join(', ')}.`);
  console.log(`No-AI fallback (report): ${names.map(n => `${n} ${rate('fallback', n)}`).join(', ')}.`);
  // The live failures replayed (blocking).
  guards.forEach(gd => {
    if (gd.ok && ARGS.quiet) return;
    const bad = Object.entries(gd.checks).filter(([, v]) => !v.ok);
    console.log(`${gd.ok ? 'ok  ' : 'FAIL'} guard ${gd.id.padEnd(24)} ${gd.repair.padEnd(36)} ${gd.lead}${bad.length ? `\n       ${bad.map(([k, v]) => `${k}: ${v.why}`).join('\n       ')}` : ''}`);
  });
  const guardFails = guards.filter(gd => !gd.ok);
  console.log(`Live-failure guards (the model's misreadings replayed; side photos, early searches, the plan over legacy): ${guards.length - guardFails.length}/${guards.length}.`);
  const planFails = results.filter(r => !r.plan.ok);
  // The fallback's safety rules: an honest answer and never an empty photo slot.
  const fallbackFails = results.filter(r => !r.fallback.checks.fit.ok || (!r.fallback.checks.answer.ok && r.fallback.status !== 422));
  if (blocked.length) console.log(`the mocked run tried the network: ${[...new Set(blocked)].slice(0, 3).join(', ')}`);
  if (planFails.length || fallbackFails.length || guardFails.length || blocked.length) {
    console.log(`brief zoo: FAIL (${planFails.length} AI-path case(s), ${fallbackFails.length} fallback safety case(s), ${guardFails.length} live-failure guard(s))`);
    process.exit(1);
  }
  console.log('brief zoo: ok');
} else {
  const n = results.length;
  const ok = results.filter(r => r.live.ok).length;
  const judged = results.filter(r => r.live.judge.source === 'vision');
  console.log(`\nbrief zoo LIVE: code checks ${ok}/${n}; judge (Opus vision) understood ${judged.filter(r => r.live.judge.understood).length}/${judged.length}, template ${judged.filter(r => r.live.judge.template).length}/${judged.length}, postable ${judged.filter(r => r.live.judge.postable).length}/${judged.length}; cost $${results.reduce((a, r) => a + (r.live.costUsd || 0) + (r.live.judge.cost || 0), 0).toFixed(2)}.`);
}
