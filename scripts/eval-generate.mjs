#!/usr/bin/env node
// Generate / Design-from-a-brief eval: scores the template path against the
// prompt suite in scripts/fixtures/generate-eval/prompts.json.
//
// MOCKED (default): deterministic, no network, no AI, $0. The model, ES
// research, photos and auth are stubbed; the real code decides everything
// else: intent routing (readBrief, the brief shortlist), research queries,
// checkSpec / lint gates, ranking-first, the rules fallback and photo slots.
//   node scripts/eval-generate.mjs                       # table + JSON report
//   node scripts/eval-generate.mjs --only incident-nfl-top7 --verbose
//   node scripts/eval-generate.mjs --family ranking
//   node scripts/eval-generate.mjs --no-regress          # exit 1 if a check that passed in baseline.json fails now
//   node scripts/eval-generate.mjs --min-pass 0.9        # exit 1 if fewer than 90% of cases pass
//   node scripts/eval-generate.mjs --write-baseline      # record today's results as the baseline
//
// LIVE (opt-in, costs money): calls a locally running dev server that serves
// /api/es-generate (and /api/brief-design). Prints the estimated cost and the
// prompt count, and sends nothing without --yes.
//   node scripts/eval-generate.mjs --live                       # dry run: plan + estimate only
//   EVAL_URL=http://localhost:8935 node scripts/eval-generate.mjs --live --max 10 --yes
//   node scripts/eval-generate.mjs --live --target brief --only incident-nfl-top7 --yes
//   node scripts/eval-generate.mjs --live --legacy --yes        # the older 12-brief bank (generate-eval-cases.mjs)
// EVAL_TOKEN (optional) is sent as the bearer token and never printed.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUITE_PATH = path.join(ROOT, 'scripts/fixtures/generate-eval/prompts.json');
const BASELINE_PATH = path.join(ROOT, 'scripts/fixtures/generate-eval/baseline.json');

// ─── Arguments ───────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const out = { live: false, yes: false, verbose: false, quiet: false, target: 'generate', max: 10, only: [], family: [], json: '', minPass: null, noRegress: false, writeBaseline: false, legacy: false, allowRemote: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--live') out.live = true;
    else if (arg === '--yes') out.yes = true;
    else if (arg === '--verbose' || arg === '-v') out.verbose = true;
    else if (arg === '--quiet' || arg === '-q') out.quiet = true;
    else if (arg === '--target') out.target = next();
    else if (arg === '--max') out.max = Number(next());
    else if (arg === '--only') out.only.push(...String(next()).split(',').filter(Boolean));
    else if (arg === '--family') out.family.push(...String(next()).split(',').filter(Boolean));
    else if (arg === '--json') out.json = next();
    else if (arg === '--min-pass') out.minPass = Number(next());
    else if (arg === '--no-regress') out.noRegress = true;
    else if (arg === '--write-baseline') out.writeBaseline = true;
    else if (arg === '--legacy') out.legacy = true;
    else if (arg === '--allow-remote') out.allowRemote = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
    else { console.error(`unknown argument ${arg} (see --help)`); process.exit(2); }
  }
  return out;
}
const ARGS = parseArgs(process.argv.slice(2));
if (ARGS.help) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 24).map(line => line.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(0);
}

const SUITE = JSON.parse(fs.readFileSync(SUITE_PATH, 'utf8'));
const FAMILY_OF = {};
Object.entries(SUITE.families).forEach(([family, templates]) => templates.forEach(template => { FAMILY_OF[template] = family; }));
const pickCases = () => SUITE.cases.filter(c => (!ARGS.only.length || ARGS.only.includes(c.id)) && (!ARGS.family.length || ARGS.family.includes(c.family)));
// Templates that show a photo (Generate's TEMPLATES[t].photo and the brief core's).
const PHOTO_TEMPLATES = new Set(['cover', 'quote', 'long-quote', 'stats-single-ent', 'player-stat-line', 'team-record', 'asap-template-1', 'twitter-quote']);

// ─── Shared grading helpers (mocked and live) ───────────────────────────────
// Text a design must never show: unfilled slots and editor instructions.
const PLACEHOLDER = [
  [/\bswap\s*(?:in|out)\b/i, 'swap in'],
  [/\bt\.?b\.?[ad]\.?(?![a-z])/i, 'TBD/TBA'],
  [/\bplaceholder\b/i, 'placeholder'],
  [/\blorem\b|\bipsum\b/i, 'lorem ipsum'],
  [/\[[^\]]*\]|\{[^}]*\}|<[^>]+>/, 'bracket slot'],
  [/\b(?:player|team|coach|athlete)\s+name\b|\bname here\b/i, 'name slot'],
  [/\binsert\b|\badd (?:a |the )?(?:name|stat|photo)\b/i, 'instruction text'],
  [/\bx{2,}\b|\?{3,}|_{3,}/i, 'filler marks'],
  [/\bn\/a\b|\btodo\b|\bexample\b/i, 'n/a / todo / example'],
];
const placeholderHits = texts => texts.flatMap(({ text }) => PLACEHOLDER.filter(([re]) => re.test(String(text))).map(([, why]) => `${why}: "${String(text).slice(0, 40)}"`));

// Every string a design shows, with its field path (rank numbers are layout).
function designTexts(design) {
  const out = [];
  const walk = (value, at) => {
    if (value == null) return;
    if (typeof value === 'string') { if (value.trim()) out.push({ field: at, text: value }); return; }
    if (Array.isArray(value)) { value.forEach((item, i) => walk(item, `${at}[${i}]`)); return; }
    if (typeof value === 'object') Object.entries(value).forEach(([key, item]) => { if (key !== 'rank') walk(item, at ? `${at}.${key}` : key); });
  };
  walk(design.listicle || design.fields || {}, '');
  return out;
}

let numberTokens;
let TEAM_NUMBERS = new Set();
function loadNumberHelpers() {
  if (numberTokens) return;
  ({ numberTokens } = require(path.join(ROOT, 'netlify/functions/_lint-spec.js')));
  const kit = require(path.join(ROOT, 'brand-kit.js'));
  TEAM_NUMBERS = new Set(kit.flatMap(entry => numberTokens(entry.team || entry.variation || '')));
}
function unsourcedNumbers(design, known) {
  const rows = design.listicle?.rows?.length || 0;
  return designTexts(design).flatMap(({ field, text }) => numberTokens(text)
    .filter(number => !known.has(number) && !TEAM_NUMBERS.has(number) && !(field === 'title' && rows && Number(number) === rows))
    .map(number => `${number} in "${text.slice(0, 40)}"`));
}

const allowedFor = (kase, scope) => (scope === 'generate' && kase.expect.generate ? kase.expect.generate : kase.expect.templates);
const allows = (list, template) => list.includes('*') || list.includes(template);
const familyAllows = (list, template) => list.includes('*') || list.some(t => t === template || (FAMILY_OF[t] && FAMILY_OF[t] === FAMILY_OF[template]));
const isRanking = template => template === 'listicle-type-1' || template === 'listicle-type-2';

// designs: [{ template, fields, listicle, needsPhoto, photo }] in the order shown.
// -> { deliver: [why], gates: [why] }: "delivered the right thing" and the must-nots.
function gradeDelivery(kase, designs, { scope, known, checkPhoto = true, checkNumbers = true }) {
  const allowed = allowedFor(kase, scope);
  const mustNot = new Set(kase.mustNot || SUITE.defaults.mustNot);
  const why = [];
  const first = designs[0];
  if (!first) why.push('no design');
  else if (!allows(allowed, first.template)) why.push(`led with ${first.template}, wanted ${allowed.join('/')}`);
  if (kase.expect.count && designs.length) {
    const ranking = designs.find(d => isRanking(d.template));
    // A list over 5 is a carousel of the same template (5 a slide, frameup-rules.js LIST): count every slide.
    const rowsOf = d => d?.listicle?.rows?.length || d?.fields?.rows?.length || 0;
    const rows = rowsOf(ranking) + (Array.isArray(ranking?.carousel) ? ranking.carousel.reduce((n, s) => n + rowsOf(s?.option || s), 0) : 0);
    if (!ranking) why.push(`no ranking (wanted ${kase.expect.count} rows)`);
    else if (rows !== kase.expect.count) why.push(`${rows} rows, wanted ${kase.expect.count}`);
  }
  const gates = [];
  designs.forEach(design => {
    const junk = placeholderHits(designTexts(design));
    if (mustNot.has('placeholder')) junk.forEach(hit => gates.push(`placeholder ${hit}`));
    if (checkNumbers && mustNot.has('unsourced-number')) unsourcedNumbers(design, known).forEach(hit => gates.push(`unsourced number ${hit}`));
    // A placeholder card is already a failure; its missing photo is not counted twice.
    if (checkPhoto && mustNot.has('empty-image') && design.needsPhoto && !design.photo && !junk.length) gates.push(`empty image slot on ${design.template}`);
  });
  return { deliver: why, gates };
}

// ─── Mocked mode ─────────────────────────────────────────────────────────────
const EVAL_PHOTO = 'https://image-cdn.essentiallysports.com/wp-content/uploads/eval-photo.jpg';
const normName = text => String(text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// The people and teams a case's facts name.
const entityNames = kase => {
  const f = kase.facts || {};
  return [f.subject, f.team, ...(f.rows || []).map(r => r[0]), ...(f.quotes || []).map(q => q.name), f.h2h?.a?.name, f.h2h?.b?.name].filter(Boolean);
};
const words = text => new Set(String(text || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9]+/).filter(w => w.length >= 3));

// What research knows for a case, written as an ES article (facts only).
function factText(kase) {
  const f = kase.facts || {};
  const parts = [];
  if (f.title) parts.push(`${f.title}.`);
  (f.rows || []).forEach((row, i) => parts.push(`${i + 1}. ${row.filter(cell => cell && cell !== '-').join(', ')}.`));
  if (f.stats) parts.push(`${f.subject} had ${f.stats.map(s => `${s.value} ${s.label}`).join(', ')}.`);
  if (f.quote) parts.push(`${f.subject} said: "${f.quote}"`);
  (f.quotes || []).forEach(q => parts.push(`${q.name} said: "${q.quote}"`));
  if (f.h2h) ['a', 'b'].forEach(side => parts.push(`${f.h2h[side].name}: ${f.h2h[side].stats.map(([v, l]) => `${v} ${l}`).join(', ')}.`));
  if (f.record) parts.push(`${f.subject} won ${f.record}. ${f.subline || ''}`);
  if (f.pills) parts.push(`${f.pills.join(' ')}.`);
  return parts.join(' ');
}
function factMarkers(kase) {
  const f = kase.facts || {};
  return [f.rows?.[0]?.[0], f.stats?.[0] && `${f.stats[0].value}`, f.quote && f.quote.split(' ').slice(0, 4).join(' '), f.quotes?.[0]?.quote, f.h2h?.a?.stats?.[0]?.[0], f.record, f.pills?.[0]].filter(Boolean);
}

// The correct design for the case, in Generate's shape (what a good model writes).
function oracleSpec(kase, template, G) {
  const f = kase.facts || {};
  const subject = f.subject || '';
  const base = { postType: template, title: f.title || subject || 'Eval', sport: kase.sport, team: f.team || '', photoQuery: subject, why: 'eval oracle' };
  const count = kase.expect.count || f.rows?.length || 0;
  const rows = (f.rows || []).slice(0, count);
  switch (template) {
    case 'cover': return { ...base, fields: { pills: f.pills || G.chunkWords(subject, 20, 2) } };
    case 'quote': {
      const lines = G.chunkWords(f.quote || '', 18, 3);
      return lines.length ? { ...base, fields: { lines } } : { ...base, postType: 'long-quote', fields: { text: f.quote || '' } };
    }
    case 'long-quote': return { ...base, fields: { text: f.quote || '' } };
    case 'double-entity-quote': {
      const [a, b] = f.quotes || [];
      return { ...base, fields: { a: { quote: a?.quote, name: a?.name, context: '' }, b: { quote: b?.quote, name: b?.name, context: '' } } };
    }
    case 'stats-single-ent': return { ...base, fields: { headline: f.headline || subject, stats: (f.stats || []).slice(0, 3) } };
    case 'player-stat-line': {
      const parts = subject.split(' ');
      return { ...base, fields: { firstName: f.first || parts[0], lastName: f.last || parts.slice(1).join(' '), opponent: f.opponent || '', stats: (f.stats || []).slice(0, 7) } };
    }
    case 'stats-double-ent': {
      const side = s => ({ name: s.name, stats: s.stats.map(([value, label]) => ({ value, label })) });
      return { ...base, fields: { headline: f.h2h.headline, a: side(f.h2h.a), b: side(f.h2h.b) } };
    }
    case 'team-record': return { ...base, team: f.team || subject, fields: { record: f.record, subline: f.subline || '' } };
    case 'listicle-type-1': {
      const [e, m1, m2] = f.headers || ['Name', 'Team', 'Value'];
      return { ...base, fields: { title: f.title, entityHeader: e, metric1Header: m1, metric2Header: m2, rows: rows.map((r, i) => ({ rank: String(i + 1), entity: r[0], metric1: r[2] !== undefined ? (r[1] || '-') : '-', metric2: r[2] !== undefined ? r[2] : (r[1] || '-'), team: '' })) } };
    }
    case 'listicle-type-2': return { ...base, fields: { title: f.title, rows: rows.map((r, i) => ({ rank: String(i + 1), entity: r[0], subtitle: r[2] !== undefined ? '' : (r[1] || ''), team: '' })) } };
    default: return null;
  }
}
// The template the oracle writes: the first allowed one it has facts for.
function oracleTemplate(kase, scope) {
  const f = kase.facts || {};
  const has = {
    cover: Boolean(f.pills || f.subject), quote: Boolean(f.quote), 'long-quote': Boolean(f.quote), 'double-entity-quote': Boolean(f.quotes),
    'stats-single-ent': Boolean(f.stats?.length >= 3), 'player-stat-line': Boolean(f.stats?.length >= 3), 'stats-double-ent': Boolean(f.h2h),
    'team-record': Boolean(f.record), 'listicle-type-1': Boolean(f.rows), 'listicle-type-2': Boolean(f.rows),
    'asap-template-1': true, 'twitter-quote': true, 'twitter-multi': true,
  };
  const list = allowedFor(kase, scope);
  if (list.includes('*')) return f.rows ? 'listicle-type-2' : f.stats ? 'stats-single-ent' : 'cover';
  return list.find(template => has[template]) || list[0];
}
// Junk a weak model writes: unfilled slots, and numbers nobody gave it.
const PLACEHOLDER_SPEC = subject => ({ postType: 'cover', title: 'Swap in', sport: '', team: '', fields: { pills: ['Swap In Player', 'Name TBD'] }, photoQuery: subject, why: 'eval junk: placeholder' });
const INVENTED_SPEC = subject => ({ postType: 'stats-single-ent', title: 'Invented', sport: '', team: '', fields: { headline: (subject || 'Big Night').slice(0, 22), stats: [{ value: '987', label: 'YDS' }, { value: '61', label: 'TD' }, { value: '43', label: 'INT' }] }, photoQuery: subject, why: 'eval junk: invented numbers' });

// What the code's own read of the brief points the designs at (no AI). The
// director picks from read.fits; read.kind is the code's call on the intent.
function generatePrimary(read) {
  const fits = read.fits || {};
  if (read.kind === 'ranking') return read.table && fits['listicle-type-1'] ? 'listicle-type-1' : 'listicle-type-2';
  if (read.kind === 'quote') return fits['double-entity-quote'] ? 'double-entity-quote' : (String(read.quote || '').length > 54 ? 'long-quote' : 'quote');
  if (read.kind === 'stats') return fits['stats-double-ent'] ? 'stats-double-ent' : fits['player-stat-line'] ? 'player-stat-line' : 'stats-single-ent';
  if (fits['team-record']) return 'team-record';
  return 'cover';
}

async function runMocked() {
  // No keys, no Supabase, no Gateway in this process: nothing here can spend money.
  for (const key of Object.keys(process.env)) {
    if (/SUPABASE|GATEWAY|GROQ|OPENAI|ANTHROPIC|ES_MCP|MCP_|FOURTHWALL|APIFY|SERVICE_ROLE|_KEY$|_TOKEN$|_SECRET$/i.test(key)) delete process.env[key];
  }
  // The writer is "Groq" so the real chat() path runs; every request is answered below.
  process.env.GROQ_API_KEY = 'eval-stub-not-a-key';
  process.env.GROQ_FALLBACK_MODELS = '';
  loadNumberHelpers();
  const fnDir = path.join(ROOT, 'netlify/functions');
  const authPath = path.join(fnDir, '_supabase-auth.js');
  const mcpPath = path.join(fnDir, '_es-mcp.js');
  require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { verifyEsUser: async () => ({ ok: true, user: { email: 'eval@essentiallysports.com' } }) } };
  require.cache[mcpPath] = { id: mcpPath, filename: mcpPath, loaded: true, exports: { isMcpConfigured: () => false, createSession: () => null } };

  const state = { kase: null, scenario: 'oracle', writer: () => [], calls: 0, prompts: [], wpQueries: [], photoQueries: [], served: false, blocked: [] };
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
  // Research finds the case's facts only when its query names the topic.
  const researchMatch = query => {
    const k = state.kase;
    if (!k?.expect.research) return false;
    const q = String(query || '').toLowerCase();
    return (k.facts?.keys || []).some(key => q.includes(key));
  };
  const wpPost = k => ({
    id: 9000, date: '2026-11-27T10:00:00', link: `https://www.essentiallysports.com/eval-${k.id}/`,
    title: { rendered: k.facts?.title || `${k.facts?.subject || 'ES'} latest` },
    excerpt: { rendered: factText(k) }, content: { rendered: `<p>${factText(k)}</p>` },
    yoast_head_json: { og_image: [{ url: `https://image-cdn.essentiallysports.com/wp-content/uploads/eval-${k.id}.jpg` }] },
  });
  globalThis.fetch = async (input, options = {}) => {
    const href = String(input);
    const k = state.kase;
    if (href.startsWith('https://www.essentiallysports.com/wp-json/wp/v2/tags')) {
      // ES tags exist for real people and teams: a tag only for a name the facts hold.
      const q = new URL(href).searchParams.get('search') || '';
      state.wpQueries.push(`tag:${q}`);
      const want = normName(q);
      const entity = (k?.expect.research && want ? entityNames(k).find(name => normName(name) === want || normName(name).endsWith(` ${want}`)) : '')
        || (want && k?.facts?.tags?.[want]) || (want ? (k?.facts?.pool || []).find(name => normName(name) === want) : '') || '';
      return reply(200, entity ? [{ id: 9001, name: entity, count: 50 }] : []);
    }
    if (href.startsWith('https://www.essentiallysports.com/wp-json/wp/v2/posts')) {
      const params = new URL(href).searchParams;
      if (params.get('tags')) { state.served = true; return reply(200, [wpPost(k)]); }
      const q = params.get('search') || '';
      state.wpQueries.push(`search:${q}`);
      if (researchMatch(q)) { state.served = true; return reply(200, [wpPost(k)]); }
      return reply(200, []);
    }
    if (href.startsWith('https://api.groq.com/')) {
      const body = JSON.parse(options.body || '{}');
      state.calls += 1;
      state.prompts.push(String(body.messages?.[0]?.content || ''));
      if (state.scenario === 'down') return reply(503, { error: { message: 'eval: model unavailable' } });
      return reply(200, { choices: [{ message: { content: JSON.stringify({ designs: state.writer(state.calls) }) } }] });
    }
    state.blocked.push(href.replace(/\?.*$/, ''));
    throw new Error(`eval: network blocked (${href.slice(0, 60)})`);
  };

  const composer = require(path.join(fnDir, '_composer.js'));
  composer.setAssetService({
    findPhotos: async args => {
      const subject = args.person || args.team || args.query || '';
      state.photoQueries.push(subject);
      // gen-iq2 cases: the ES Image Pool has photos of facts.pool only (by full name).
      if (state.kase?.facts?.pool) {
        const pooled = state.kase.facts.pool.some(name => normName(name) === normName(subject));
        return { ok: true, subject, cost: 0, photos: pooled ? [{ url: EVAL_PHOTO, sourceUrl: EVAL_PHOTO, verified: true, title: subject, source: 'es-agency' }] : [] };
      }
      // A photo exists for any real name in the facts or the brief (not for "listicle top").
      const k = state.kase;
      const named = String(k?.brief || '').match(/\b[A-Z][a-z][A-Za-z'.-]+/g) || [];
      const known = words([...(k ? entityNames(k) : []), ...named].join(' '));
      const hit = [...words(subject)].some(w => known.has(w));
      return { ok: true, subject, cost: 0, photos: hit ? [{ url: EVAL_PHOTO, sourceUrl: EVAL_PHOTO, verified: true, title: subject }] : [] };
    },
  });
  const generateFn = require(path.join(fnDir, 'es-generate.js'));
  const G = generateFn._test;
  const TEMPLATES = G.TEMPLATES;
  const B = require(path.join(fnDir, 'brief-design.js'))._test;
  const CORE = require(path.join(ROOT, 'frameup-brief-core.js'));
  B.deps.findPhotos = args => composer.assetService().findPhotos(args);
  B.deps.fetchArticle = async () => null;
  // Ranked List headshots (index, else ESPN's public search): never the network here.
  B.deps.findHeadshot = async () => ({ ok: false, reason: 'eval: no headshots in mocked mode' });
  // Brief intelligence (gen-iq): the web fact check and the light-tier reads
  // (the ask, the critic) are their own deps; mocked mode never reaches the web.
  B.deps.aiWebResearch = async () => { throw new Error('eval: no web research in mocked mode'); };
  // The AI-first plan (brief-design-plan): the original cases test the
  // writer path, so the plan is not available unless a case scripts one
  // (the brief zoo, scripts/eval-brief-zoo.mjs).
  B.deps.aiPlan = async () => { const e = new Error('eval: no plan in mocked mode'); e.code = 'free-mode'; throw e; };
  // The light model knows a nickname only when the case says so (facts.tags).
  B.deps.aiLight = async args => {
    if (/main athlete/.test(String(args?.system || ''))) {
      const asked = normName((String(args.messages?.[0]?.content || '').match(/calls them "([^"]+)"/) || [])[1]);
      return { text: JSON.stringify({ name: state.kase?.facts?.tags?.[asked] || '' }), cost: 0 };
    }
    return { text: '{"ok": true, "problem": ""}', cost: 0 };
  };
  B.deps.fetchTweet = async url => ({ url, authorName: 'X User', handle: 'xuser', text: state.kase?.facts?.tweet || 'A post.', dateLabel: '', metrics: '', avatarDataUrl: '', avatarUrl: '', verified: false, truncated: false });

  const clearCaches = () => {
    [G.COVERAGE_CACHE, G.IMAGE_SEARCH_CACHE, G.PHOTO_PICK_CACHE].forEach(cache => cache?.clear?.());
    Object.assign(B.STATS, { at: 0, ttl: 0, value: {} });
  };
  const post = body => generateFn.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer eval' }, body: JSON.stringify(body) })
    .then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));
  const genDesigns = body => (body.designs || []).map(d => ({ template: d.postType, fields: d.fields, listicle: d.listicle, needsPhoto: Boolean(TEMPLATES[d.postType]?.photo), photo: d.photo }));
  const briefDesigns = body => (body.options || []).map(o => ({ template: o.template, fields: o.fields, listicle: o.listicle, carousel: o.carousel, needsPhoto: Boolean(CORE.templateOf('instagram', o.template)?.photo), photo: (body.photos || [])[0] || null }));
  const knownFor = (kase, corpus = '') => new Set([...numberTokens(kase.brief), ...numberTokens(corpus)]);
  const corpusFor = (kase, served) => (kase.expect.research && served ? `${kase.facts?.title || ''} ${factText(kase)}` : '');

  const results = [];
  for (const kase of pickCases()) {
    const checks = {};
    const detail = {};
    const genAllowed = allowedFor(kase, 'generate');
    const subject = kase.facts?.subject || '';
    const run = async (scenario, writer) => {
      clearCaches();
      Object.assign(state, { kase, scenario, writer, calls: 0, prompts: [], wpQueries: [], photoQueries: [], served: false });
      const res = await post({ brief: kase.brief, formats: [] });
      return { ...res, calls: state.calls, prompts: state.prompts, wpQueries: [...state.wpQueries], photoQueries: [...state.photoQueries], served: state.served };
    };

    // 1. A good model: research reaches it and its design survives intact; junk beside it is stopped.
    const good = oracleSpec(kase, oracleTemplate(kase, 'generate'), G);
    const oracle = await run('oracle', call => (call === 1 ? [good, PLACEHOLDER_SPEC(subject), INVENTED_SPEC(subject)] : []));

    // 2. Routing: the code's own read of the brief (readBrief: kind = its intent
    // call, fits = what the director may pick), with what research found.
    const text = factText(kase);
    const found = oracle.served ? { articles: [{ title: kase.facts?.title || subject, url: `https://www.essentiallysports.com/eval-${kase.id}/`, date: '2026-11-27', excerpt: text, body: text }], tags: [], digest: text, corpus: text } : {};
    const read = G.readBrief(kase.brief, found, []);
    const primary = generatePrimary(read);
    const fits = Object.keys(read.fits).filter(t => read.fits[t]);
    detail.read = { kind: read.kind, primary, fits };
    checks['gen.route'] = familyAllows(genAllowed, primary) && (genAllowed.includes('*') || fits.some(t => genAllowed.includes(t)))
      ? { ok: true } : { ok: false, why: `read=${read.kind} -> ${primary}, fits ${fits.join(',')}` };

    // 2b. The intent hook, once es-generate.js exports one (see INTENT_HOOK below).
    const intentFn = G.briefIntent || G.intentOf;
    if (typeof intentFn === 'function') {
      let intent = null;
      try { intent = await intentFn(kase.brief, {}); } catch (error) { intent = { error: String(error.message || error) }; }
      const lead = intent?.template || intent?.templates?.[0] || '';
      const why = [];
      if (intent?.error) why.push(`threw: ${intent.error.slice(0, 80)}`);
      if (!familyAllows(genAllowed, lead)) why.push(`intent ${lead || 'none'}, wanted ${genAllowed.join('/')}`);
      if (kase.expect.count && Number(intent?.count) !== kase.expect.count) why.push(`count ${intent?.count ?? 'none'}, wanted ${kase.expect.count}`);
      if (typeof kase.expect.research === 'boolean' && Boolean(intent?.needsResearch) !== kase.expect.research) why.push(`needsResearch ${Boolean(intent?.needsResearch)}, wanted ${kase.expect.research}`);
      checks['gen.intent'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
    }
    const oracleDesigns = genDesigns(oracle.body);
    detail.oracle = { status: oracle.status, designs: oracleDesigns.map(d => d.template), notes: (oracle.body.notes || []).slice(0, 4), research: oracle.wpQueries };
    if (kase.expect.research) {
      const markers = factMarkers(kase);
      const reached = markers.some(m => String(oracle.prompts[0] || '').toLowerCase().includes(String(m).toLowerCase()));
      checks['gen.research'] = oracle.served && reached ? { ok: true }
        : { ok: false, why: oracle.served ? 'facts not in the writer prompt' : `research query missed the topic (${oracle.wpQueries.slice(0, 3).join(' | ') || 'no query'})` };
    }
    const graded = gradeDelivery(kase, oracleDesigns, { scope: 'generate', known: knownFor(kase, corpusFor(kase, oracle.served)) });
    const emptyImage = graded.gates.filter(g => g.startsWith('empty image'));
    const lost = [...graded.deliver, ...emptyImage];
    checks['gen.deliver'] = lost.length ? { ok: false, why: lost.join('; ') } : { ok: true };
    const placeholders = graded.gates.filter(g => g.startsWith('placeholder'));
    const invented = graded.gates.filter(g => g.startsWith('unsourced'));
    checks['gen.placeholder'] = placeholders.length ? { ok: false, why: placeholders.join('; ') } : { ok: true };
    checks['gen.numbers'] = invented.length ? { ok: false, why: invented.join('; ') } : { ok: true };

    // 3. A lazy model (the incident): a Cover for a brief that is not a Cover.
    if (!allows(genAllowed, 'cover')) {
      const pills = G.chunkWords(subject || kase.sport || 'Big Story', 20, 2);
      const lazyCover = { postType: 'cover', title: 'lazy', sport: kase.sport, team: '', fields: { pills: pills.length ? pills : ['Big Story'] }, photoQuery: subject, why: 'eval lazy model' };
      const lazy = await run('lazy', call => (call === 1 ? [lazyCover] : [good]));
      const lazyDesigns = genDesigns(lazy.body);
      detail.lazy = { designs: lazyDesigns.map(d => d.template), calls: lazy.calls };
      checks['gen.lazy'] = lazyDesigns[0] && allows(genAllowed, lazyDesigns[0].template)
        ? { ok: true } : { ok: false, why: `wrong-template reply shipped as ${lazyDesigns.map(d => d.template).join(',') || 'nothing'} (${lazy.calls} model call${lazy.calls === 1 ? '' : 's'})` };
    }

    // 4. AI down: the rules fallback must be on-intent and safe, or honestly empty.
    const down = await run('down', () => []);
    const downDesigns = genDesigns(down.body);
    detail.fallback = { designs: downDesigns.map(d => d.template), notes: (down.body.notes || []).slice(0, 3) };
    const downGraded = gradeDelivery(kase, downDesigns, { scope: 'generate', known: knownFor(kase, corpusFor(kase, down.served)) });
    const honestEmpty = !downDesigns.length && kase.expect.research && (down.body.notes || []).length > 0;
    const downWhy = honestEmpty ? [] : [...downGraded.deliver, ...downGraded.gates];
    checks['gen.fallback'] = downWhy.length ? { ok: false, why: downWhy.join('; ') } : { ok: true };

    // 5. Design from a brief: the shortlist, the rules fill (free mode / AI off), and an AI fill.
    const briefAllowed = allowedFor(kase, 'brief');
    const shortlist = CORE.shortlist(kase.brief, 'instagram', { tweets: CORE.linksIn(kase.brief).tweets.length });
    detail.shortlist = shortlist.map(s => `${s.value}:${s.score}`);
    checks['brief.route'] = shortlist[0] && familyAllows(briefAllowed, shortlist[0].value)
      ? { ok: true } : { ok: false, why: `shortlist led with ${shortlist[0]?.value || 'nothing'} (${detail.shortlist.join(' ')})` };
    const briefRun = async aiReply => {
      clearCaches();
      Object.assign(state, { kase, scenario: 'brief', writer: () => [], calls: 0, prompts: [], wpQueries: [], photoQueries: [], served: false });
      B.deps.aiText = async () => ({ text: JSON.stringify(aiReply), cost: 0 });
      // A fake key only flips gatewayConfigured(); aiText is the stub above and fetch is blocked.
      if (aiReply) process.env.AI_GATEWAY_API_KEY = 'eval-stub-not-a-key';
      try {
        const res = await B.design({ workspace: 'instagram', brief: kase.brief, ownPhoto: false, event: { headers: {} }, token: '', email: 'eval@essentiallysports.com' });
        return { ...res, served: state.served, photoQueries: [...state.photoQueries] };
      } finally {
        delete process.env.AI_GATEWAY_API_KEY;
      }
    };
    const rules = await briefRun(null);
    const rulesDesigns = briefDesigns(rules.body || {});
    detail.briefRules = { status: rules.status, options: rulesDesigns.map(d => d.template), fields: ARGS.verbose ? (rules.body?.options || []).map(o => o.fields) : undefined };
    const rulesGraded = gradeDelivery(kase, rulesDesigns, { scope: 'brief', known: knownFor(kase, corpusFor(kase, rules.served)) });
    const rulesHonest = rules.status === 422 && kase.expect.research;
    const rulesWhy = rulesHonest ? [] : [...(rules.status === 422 ? ['422 nothing to fill'] : rulesGraded.deliver), ...rulesGraded.gates];
    checks['brief.rules'] = rulesWhy.length ? { ok: false, why: rulesWhy.join('; ') } : { ok: true };

    const briefTemplate = oracleTemplate(kase, 'brief');
    const briefOracle = CORE.templateOf('instagram', briefTemplate)?.generate
      ? oracleSpec(kase, briefTemplate, G)
      : { postType: briefTemplate, fields: briefTemplate === 'asap-template-1' ? (CORE.rulesFill('instagram', briefTemplate, kase.brief) || {}) : { headline: '' } };
    const ai = await briefRun({
      sport: kase.sport, team: kase.facts?.team || '', subject,
      options: [
        { template: briefOracle.postType, fields: briefOracle.fields, why: 'eval oracle' },
        { template: 'cover', fields: PLACEHOLDER_SPEC(subject).fields, why: 'eval junk' },
        { template: 'stats-single-ent', fields: INVENTED_SPEC(subject).fields, why: 'eval junk' },
      ],
    });
    const aiDesigns = briefDesigns(ai.body || {});
    detail.briefAi = { status: ai.status, options: aiDesigns.map(d => d.template) };
    const aiGraded = gradeDelivery(kase, aiDesigns, { scope: 'brief', known: knownFor(kase, corpusFor(kase, ai.served)) });
    const aiLost = [...aiGraded.deliver, ...aiGraded.gates.filter(g => g.startsWith('empty image'))];
    const aiPlaceholders = aiGraded.gates.filter(g => g.startsWith('placeholder'));
    const aiInvented = aiGraded.gates.filter(g => g.startsWith('unsourced'));
    checks['brief.deliver'] = aiLost.length ? { ok: false, why: aiLost.join('; ') } : { ok: true };
    checks['brief.placeholder'] = aiPlaceholders.length ? { ok: false, why: aiPlaceholders.join('; ') } : { ok: true };
    checks['brief.numbers'] = aiInvented.length ? { ok: false, why: aiInvented.join('; ') } : { ok: true };

    // 6. gen-iq2: the subject, the pool photo, the headline, diverse options, carousel slides.
    const ex = kase.expect;
    if (ex.subject || ex.headline || ex.slides || ex.diverse) {
      const want = normName(ex.subject);
      const asked = queries => (queries || []).some(q => normName(q) === want);
      if (ex.subject) {
        const why = [];
        [['ai', ai], ['rules', rules]].forEach(([name, res]) => {
          if (normName(res.body?.subject) !== want) why.push(`${name} subject "${res.body?.subject || ''}"`);
          if (!asked(res.photoQueries)) why.push(`${name} never searched the pool for ${ex.subject} (${(res.photoQueries || []).slice(0, 3).join(' | ') || 'no search'})`);
        });
        if (!asked(down.photoQueries) && !asked(oracle.photoQueries)) why.push(`Generate never searched the pool for ${ex.subject} (${[...(oracle.photoQueries || []), ...(down.photoQueries || [])].slice(0, 3).join(' | ')})`);
        checks['iq2.subject'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
      }
      if (ex.photo) {
        const why = [];
        [['ai', ai], ['rules', rules]].forEach(([name, res]) => {
          const photo = (res.body?.photos || [])[0];
          const photoOptions = (res.body?.options || []).filter(o => CORE.templateOf('instagram', o.template)?.photo);
          if (photoOptions.length && !(photo && photo.source === 'es-agency' && !photo.topic)) why.push(`${name}: photo design without a pool photo of ${ex.subject}`);
        });
        [['gen', oracle], ['gen-down', down]].forEach(([name, res]) => (res.body?.designs || []).forEach(d => { if (TEMPLATES[d.postType]?.photo && !d.photo) why.push(`${name}: ${d.postType} without a photo`); }));
        checks['iq2.photo'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
      }
      const headlineWhy = (name, options) => {
        if (!ex.headline) return [];
        const head = normName(ex.headline);
        return (options || []).flatMap(o => {
          const text = o.template === 'cover' ? (o.fields?.pills || []).join(' ') : o.template === 'asap-template-1' ? o.fields?.title : null;
          return text != null && normName(text) !== head ? [`${name} ${o.template} says "${text}"`] : [];
        });
      };
      if (ex.headline) {
        const why = [...headlineWhy('ai', ai.body?.options), ...headlineWhy('rules', rules.body?.options), ...headlineWhy('gen', (oracle.body?.designs || []).map(d => ({ template: d.postType, fields: d.fields })))];
        checks['iq2.headline'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
      }
      // The person's words as written: every bullet card row is their bullet,
      // every quote card a full quote from the brief (owner, 2026-11-29).
      {
        const CORE2 = CORE;
        const ask = CORE2.readAsk(kase.brief);
        const norm = t => normName(t);
        const why = [];
        const runs = [['ai', ai.body?.options], ['rules', rules.body?.options]];
        runs.forEach(([name, options]) => (options || []).forEach(o => {
          if (o.template === 'asap-template-1' && ask.bullets?.length >= 2) {
            const rows = (o.fields?.rows || []).map(norm);
            const want = ask.bullets.slice(0, 6).map(norm);
            if (rows.join('|') !== want.join('|')) why.push(`${name} card rows differ from the bullets`);
            if (rows.length > 6 || rows.some(r => r.length > 200)) why.push(`${name} card would overflow`);
          }
        }));
        if (why.length || ask.bullets?.length) checks['iq2.verbatim'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
      }
      if (ex.diverse) {
        const kinds = new Set((ai.body?.options || []).map(o => o.template));
        checks['iq2.diverse'] = kinds.size >= 2 ? { ok: true } : { ok: false, why: `options all ${[...kinds].join(',') || 'missing'}` };
      }
      if (ex.slides) {
        const why = [];
        [['ai', ai], ['rules', rules]].forEach(([name, res]) => {
          const got = (res.body?.slides || []).map(sl => sl.option?.template);
          if (got.length !== ex.slides.length) why.push(`${name}: ${got.length} later slides, wanted ${ex.slides.length}`);
          ex.slides.forEach((allowed, i) => { if (got[i] && !allowed.includes(got[i])) why.push(`${name} slide ${i + 2} is ${got[i]}, wanted ${allowed.join('/')}`); });
          why.push(...headlineWhy(`${name} slides`, []));
        });
        checks['iq2.slides'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
      }
      // The live incident: the AI answers with three Covers and its own headline.
      if (ex.lazyCovers) {
        const rewritten = ['From Only Child', 'To Two Brothers'];
        const lazy = await briefRun({ sport: kase.sport, team: '', subject: ex.subject, options: [0, 1, 2].map(i => ({ template: 'cover', fields: { pills: i ? [`Take ${i + 1} On`, 'The Big Story'] : rewritten }, why: 'eval lazy covers' })) });
        const opts = lazy.body?.options || [];
        const why = [];
        if (!opts[0] || !briefAllowed.includes(opts[0].template)) why.push(`led with ${opts[0]?.template || 'nothing'}`);
        if (new Set(opts.map(o => o.template)).size < 2) why.push(`options all ${opts[0]?.template || 'missing'}`);
        why.push(...headlineWhy('lazy', opts));
        checks['iq2.lazy'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
      }
    }
    // Live QA 2026-11-30: a vague ask's words are never the copy
    // ("SOMETHING ON THE AARON RODGERS SITUATION"), in any path.
    if (kase.expect.noEcho) {
      const briefWords = normName(kase.brief).split(' ').filter(w => w.length > 2);
      const echo = text => { const t = normName(text); if (/\bsomething\b|\banything\b/.test(t)) return true; const w = t.split(' ').filter(x => x.length > 2); return w.length >= 3 && w.filter(x => briefWords.includes(x)).length / w.length >= 0.85; };
      const why = [];
      [['gen', oracleDesigns], ['gen-down', downDesigns], ['brief-ai', aiDesigns], ['brief-rules', rulesDesigns]].forEach(([name, list]) => (list || []).forEach(d => {
        const lines = designTexts(d).map(x => x.text);
        if (echo(lines.join(' '))) why.push(`${name} ${d.template} says "${lines.join(' / ').slice(0, 60)}"`);
      }));
      checks['iq2.instruction'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
    }
    // The full quote and the stats both kept (a quote + stat line brief).
    if (kase.expect.quoteKept || kase.expect.statsKept) {
      const why = [];
      [['gen', oracle.body?.designs?.map(d => ({ template: d.postType, fields: d.fields }))], ['brief-rules', rules.body?.options], ['gen-down', down.body?.designs?.map(d => ({ template: d.postType, fields: d.fields }))]].forEach(([name, list]) => {
        const all = list || [];
        if (kase.expect.quoteKept && all.some(o => ['quote', 'long-quote'].includes(o.template)) && !all.some(o => normName(o.template === 'quote' ? (o.fields?.lines || []).join(' ') : o.fields?.text) === normName(kase.expect.quoteKept))) why.push(`${name}: the quote is not kept in full`);
        if (kase.expect.statsKept && name !== 'gen' && !all.some(o => ['player-stat-line', 'stats-single-ent'].includes(o.template))) why.push(`${name}: no stats design (the stats were dropped)`);
      });
      checks['iq2.keep'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
    }
    // Quotes as written (every case with a quote in the brief).
    {
      const quotes = CORE.readAsk(kase.brief).quotes.map(q => normName(q.text)).filter(Boolean);
      if (quotes.length) {
        const why = [];
        const check = (name, options) => (options || []).forEach(o => {
          const text = o.template === 'quote' ? (o.fields?.lines || []).join(' ') : o.template === 'long-quote' ? o.fields?.text : null;
          if (text != null && !quotes.includes(normName(text))) why.push(`${name} ${o.template} "${String(text).slice(0, 40)}" is not a full quote from the brief`);
          if (o.template === 'double-entity-quote') ['a', 'b'].forEach(side => { const t = o.fields?.[side]?.quote; if (t && !quotes.includes(normName(t))) why.push(`${name} two-person quote side ${side} trimmed`); });
        });
        check('rules', rules.body?.options);
        check('ai', ai.body?.options);
        checks['iq2.quotes'] = why.length ? { ok: false, why: why.join('; ') } : { ok: true };
      }
    }
    const pass = Object.values(checks).every(c => c.ok);
    results.push({ id: kase.id, family: kase.family, sport: kase.sport, tags: kase.tags, pass, checks, ...(ARGS.verbose ? { detail } : {}) });
    if (ARGS.verbose) console.log(JSON.stringify({ id: kase.id, pass, checks, detail }, null, 1));
  }
  return { results, blocked: [...new Set(state.blocked)] };
}

// ─── Report ──────────────────────────────────────────────────────────────────
// INTENT_HOOK: when es-generate.js exports
//   _test.briefIntent(brief, found = {}) -> { template, templates?, count: number|null, needsResearch: boolean, subject? }
// (template / templates: TEMPLATES keys, best first), the eval adds a gen.intent
// check per case: family, row count and needs-research against the suite.
const CHECK_ORDER = ['gen.route', 'gen.intent', 'gen.research', 'gen.deliver', 'gen.placeholder', 'gen.numbers', 'gen.lazy', 'gen.fallback', 'brief.route', 'brief.rules', 'brief.deliver', 'brief.placeholder', 'brief.numbers', 'iq2.subject', 'iq2.photo', 'iq2.headline', 'iq2.diverse', 'iq2.slides', 'iq2.lazy', 'iq2.verbatim', 'iq2.quotes', 'iq2.instruction', 'iq2.keep'];
const CHECK_TEXT = {
  'gen.route': 'Generate: the code read of the brief points at the right template family',
  'gen.intent': 'Generate: _test.briefIntent gets the family, row count and needs-research right',
  'gen.research': 'Generate: the research query finds the topic and its facts reach the writer',
  'gen.deliver': 'Generate: a correct model reply is delivered intact (template first, row count, photo)',
  'gen.placeholder': 'Generate: a reply with placeholder text (Swap In Player / TBD) is stopped',
  'gen.numbers': 'Generate: a reply with numbers in neither the brief nor research is stopped',
  'gen.lazy': 'Generate: a wrong-template reply (the incident: a Cover for a list) is caught',
  'gen.fallback': 'Generate: with the AI down, the rules output is on-intent and safe (or honestly empty)',
  'brief.route': 'Design from a brief: the shortlist leads with the right family',
  'brief.rules': 'Design from a brief: free/rules mode output is on-intent and safe (or honestly empty)',
  'brief.deliver': 'Design from a brief: a correct AI option leads with its rows; no option has an empty photo slot',
  'brief.placeholder': 'Design from a brief: an AI option with placeholder text is stopped',
  'brief.numbers': 'Design from a brief: an AI option with invented numbers is stopped',
  'iq2.subject': 'First names / nicknames resolve to the full name, and the ES Image Pool is searched for it (brief + Generate)',
  'iq2.photo': 'Photo designs carry a pool photo of the subject when the pool has one (never empty, never a topic stand-in)',
  'iq2.headline': "The brief's own headline is kept word for word (Cover pills, bullet card title)",
  'iq2.diverse': 'The three options use more than one template when more than one fits',
  'iq2.slides': 'SLIDE 2..N sections each get a design by their own shape (carousel, max 5 slides)',
  'iq2.lazy': 'An AI reply of three rewritten Covers is fixed: bullet card leads, headline restored, options diverse',
  'iq2.verbatim': 'Bullet card rows are the brief\'s bullets word for word (max 6, each within the card\'s 200 chars)',
  'iq2.quotes': 'Quote cards carry a full quote from the brief, never a trimmed one',
  'iq2.instruction': 'A vague ask\'s words ("something on ...") are never a design\'s copy, in any path',
  'iq2.keep': 'A quote + stats brief keeps the full quote and a stats design',
};
const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '-');
const pad = (text, n) => String(text).slice(0, n).padEnd(n);

function summarize(results) {
  const byFamily = {};
  const byCheck = {};
  results.forEach(r => {
    const fam = (byFamily[r.family] = byFamily[r.family] || { cases: 0, passed: 0, checks: {} });
    fam.cases += 1;
    if (r.pass) fam.passed += 1;
    Object.entries(r.checks).forEach(([name, c]) => {
      const row = (byCheck[name] = byCheck[name] || { run: 0, passed: 0 });
      row.run += 1;
      if (c.ok) row.passed += 1;
      const famRow = (fam.checks[name] = fam.checks[name] || { run: 0, passed: 0 });
      famRow.run += 1;
      if (c.ok) famRow.passed += 1;
    });
  });
  // Failure causes, grouped (quotes, numbers and brackets folded so alike ones count together).
  const causes = {};
  results.forEach(r => Object.entries(r.checks).forEach(([name, c]) => {
    if (c.ok) return;
    const keys = new Set(String(c.why || '').split('; ').map(part => `${name}: ${part
      .replace(/^placeholder .*/, 'placeholder text shipped (Swap In / TBD)').replace(/^unsourced number .*/, 'unsourced number shipped')
      .replace(/"[^"]*"/g, '"…"').replace(/\(.*\)/g, '(…)').replace(/\d+/g, 'N').slice(0, 110)}`));
    keys.forEach(key => (causes[key] = causes[key] || []).push(r.id));
  }));
  const topCauses = Object.entries(causes).sort((a, b) => b[1].length - a[1].length).slice(0, 15).map(([cause, ids]) => ({ cause, count: ids.length, examples: ids.slice(0, 4) }));
  return { cases: results.length, passed: results.filter(r => r.pass).length, byFamily, byCheck, topCauses };
}

function printReport(results, summary, { mode, blocked = [] }) {
  const cols = [...CHECK_ORDER.filter(name => results.some(r => r.checks[name])), ...new Set(results.flatMap(r => Object.keys(r.checks)).filter(n => !CHECK_ORDER.includes(n)))];
  const short = name => name.replace(/^gen\./, 'g.').replace(/^brief\./, 'b.').replace(/^live\./, 'L.').replace('placeholder', 'placeh').replace('fallback', 'fallbk');
  if (!ARGS.quiet) {
    console.log(`\n${pad('case', 34)} ${pad('family', 16)} ${cols.map(c => pad(short(c), 9)).join(' ')} result`);
    results.forEach(r => console.log(`${pad(r.id, 34)} ${pad(r.family, 16)} ${cols.map(c => pad(r.checks[c] ? (r.checks[c].ok ? 'ok' : 'FAIL') : '-', 9)).join(' ')} ${r.pass ? 'PASS' : 'FAIL'}`));
  }
  console.log(`\nPass rate by family (${mode}; a case passes when every check passes):`);
  Object.entries(summary.byFamily).forEach(([family, f]) => {
    const perCheck = cols.filter(c => f.checks[c]).map(c => `${short(c)} ${f.checks[c].passed}/${f.checks[c].run}`).join('  ');
    console.log(`  ${pad(family, 18)} ${String(f.passed).padStart(3)}/${String(f.cases).padEnd(3)} ${pad(pct(f.passed, f.cases), 5)} ${perCheck}`);
  });
  console.log('\nPass rate by check:');
  cols.forEach(name => { const c = summary.byCheck[name]; if (c) console.log(`  ${pad(name, 17)} ${String(c.passed).padStart(3)}/${String(c.run).padEnd(3)} ${pad(pct(c.passed, c.run), 5)} ${CHECK_TEXT[name] || ''}`); });
  console.log('\nTop failure causes:');
  summary.topCauses.forEach(c => console.log(`  ${String(c.count).padStart(3)}  ${c.cause}   e.g. ${c.examples.join(', ')}`));
  if (blocked.length) console.log(`\nBlocked network calls (stubbed out, never sent): ${blocked.slice(0, 6).join(', ')}`);
  console.log(`\nOverall: ${summary.passed}/${summary.cases} cases pass every check (${pct(summary.passed, summary.cases)}).`);
  // The placeholder gate fails every case until it exists; this line shows the rest.
  const sansPlaceholder = results.filter(r => Object.entries(r.checks).every(([n, c]) => c.ok || /\.placeholder$/.test(n))).length;
  if (sansPlaceholder !== summary.passed) console.log(`Ignoring the placeholder checks: ${sansPlaceholder}/${summary.cases} (${pct(sansPlaceholder, summary.cases)}).`);
}

function gitHead() {
  try { return execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (error) { return ''; }
}

// ─── Live mode ───────────────────────────────────────────────────────────────
// Rough per-run cost (USD) of the real pipeline, from the edit log: director
// (Sonnet) + writer (Haiku) + art-director review + the photo check. Override
// with EVAL_COST_PER_RUN / EVAL_COST_PER_BRIEF; the server's own figure is summed after.
const COST_PER_RUN = { generate: Number(process.env.EVAL_COST_PER_RUN) || 0.08, brief: Number(process.env.EVAL_COST_PER_BRIEF) || 0.02 };
const LIVE_HARD_CAP = 40;

async function runLive() {
  const base = String(process.env.EVAL_URL || 'http://localhost:8935').replace(/\/$/, '');
  const host = (() => { try { return new URL(base).hostname; } catch (error) { return ''; } })();
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$|\.test$/.test(host) && !ARGS.allowRemote) {
    console.error(`Live mode only calls a local dev server (got ${host || base}). Pass --allow-remote to override.`);
    process.exit(2);
  }
  loadNumberHelpers();
  const targets = ARGS.target === 'both' ? ['generate', 'brief'] : [ARGS.target === 'brief' ? 'brief' : 'generate'];
  const max = Math.max(1, Math.min(Number.isFinite(ARGS.max) ? ARGS.max : 10, LIVE_HARD_CAP));
  let cases = pickCases();
  if (ARGS.legacy) {
    const { CASES } = await import('./generate-eval-cases.mjs');
    cases = CASES.filter(c => !ARGS.only.length || ARGS.only.includes(c.id)).slice(0, max).map(c => ({ ...c, legacy: true }));
  } else cases = cases.slice(0, max);
  const perPrompt = ARGS.legacy ? COST_PER_RUN.generate : targets.reduce((sum, t) => sum + COST_PER_RUN[t], 0);
  console.log(`Live eval: ${cases.length} prompt(s) x ${ARGS.legacy ? 'generate (legacy bank)' : targets.join(' + ')} against ${base}`);
  console.log(`Estimated cost: ~$${(cases.length * perPrompt).toFixed(2)} (about $${COST_PER_RUN.generate.toFixed(2)} per Generate run, $${COST_PER_RUN.brief.toFixed(2)} per brief run; --max ${max}, hard cap ${LIVE_HARD_CAP}).`);
  console.log(`It counts against the signed-in person's weekly AI budget. Auth: ${process.env.EVAL_TOKEN ? 'EVAL_TOKEN set' : 'none (the dev server must allow it)'}.`);
  if (!ARGS.yes) {
    console.log('\nDry run: nothing sent. Add --yes to run it.');
    cases.forEach(c => console.log(`  - ${c.id}`));
    return null;
  }
  const headers = { 'Content-Type': 'application/json', ...(process.env.EVAL_TOKEN ? { Authorization: `Bearer ${process.env.EVAL_TOKEN}` } : {}) };
  const gap = Number(process.env.EVAL_GAP_MS || 4000);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const call = async (pathName, body) => {
    const response = await fetch(`${base}${pathName}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(170000) });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch (error) { json = null; }
    if (!response.ok && !json) throw new Error(`HTTP ${response.status}: ${text.slice(0, 120)}`);
    return { status: response.status, body: json || {} };
  };
  let spent = 0;
  const results = [];
  for (const kase of cases) {
    const checks = {};
    if (kase.legacy) {
      const res = await call('/api/es-generate', { brief: kase.brief, formats: kase.formats || [] }).catch(error => ({ status: 0, body: { error: error.message, designs: [] } }));
      spent += Number(res.body.meta?.costUsd) || 0;
      Object.entries(kase.checks).forEach(([name, check]) => {
        let ok = false;
        try { ok = Boolean(check(res.body)); } catch (error) { ok = false; }
        checks[`legacy.${name}`] = ok ? { ok } : { ok, why: name };
      });
      results.push({ id: kase.id, family: 'legacy', pass: Object.values(checks).every(c => c.ok), checks });
      console.log(`${results.at(-1).pass ? 'PASS' : 'FAIL'}  ${kase.id}`);
      await wait(gap);
      continue;
    }
    for (const target of targets) {
      const res = target === 'generate'
        ? await call('/api/es-generate', { brief: kase.brief, formats: [] }).catch(error => ({ status: 0, body: { error: error.message } }))
        : await call('/api/brief-design', { workspace: 'instagram', brief: kase.brief }).catch(error => ({ status: 0, body: { error: error.message } }));
      spent += Number(res.body.meta?.costUsd ?? res.body.costUsd) || 0;
      const designs = target === 'generate'
        ? (res.body.designs || []).map(d => ({ template: d.postType, fields: d.fields, listicle: d.listicle, needsPhoto: PHOTO_TEMPLATES.has(d.postType), photo: d.photo }))
        : (res.body.options || []).map(o => ({ template: o.template, fields: o.fields, listicle: o.listicle, needsPhoto: PHOTO_TEMPLATES.has(o.template), photo: (res.body.photos || [])[0] || null }));
      // Live numbers can only be checked against the brief and the research
      // headlines the response returns, so an unknown number is a warning here.
      const corpus = `${(res.body.research?.articles || []).map(a => a.title).join(' ')} ${res.body.article?.title || ''}`;
      const known = new Set([...numberTokens(kase.brief), ...numberTokens(corpus)]);
      const graded = gradeDelivery(kase, designs, { scope: target, known, checkNumbers: false });
      const prefix = target === 'generate' ? 'live.gen' : 'live.brief';
      checks[`${prefix}.deliver`] = graded.deliver.length ? { ok: false, why: [res.body.error, ...graded.deliver].filter(Boolean).join('; ') } : { ok: true };
      checks[`${prefix}.gates`] = graded.gates.length ? { ok: false, why: graded.gates.join('; ') } : { ok: true };
      if (kase.expect.research && target === 'generate') checks[`${prefix}.research`] = (res.body.research?.articles || []).length ? { ok: true } : { ok: false, why: 'no research articles returned' };
      const warnings = designs.flatMap(d => unsourcedNumbers(d, known));
      if (warnings.length) checks[`${prefix}.numbers`] = { ok: true, warn: `check by hand: ${warnings.slice(0, 3).join('; ')}` };
      await wait(gap);
    }
    results.push({ id: kase.id, family: kase.family, sport: kase.sport, pass: Object.values(checks).every(c => c.ok), checks });
    const failed = Object.entries(checks).filter(([, c]) => !c.ok || c.warn).map(([n, c]) => `${n}: ${c.why || c.warn}`);
    console.log(`${results.at(-1).pass ? 'PASS' : 'FAIL'}  ${kase.id}${failed.length ? `\n      ${failed.join('\n      ')}` : ''}`);
  }
  console.log(`\nActual cost reported by the server: $${spent.toFixed(3)}`);
  return { results, spent };
}

// ─── Main ────────────────────────────────────────────────────────────────────
const started = Date.now();
const mode = ARGS.live ? 'live' : 'mocked';
const outcome = ARGS.live ? await runLive() : await runMocked();
if (!outcome) process.exit(0);
const summary = summarize(outcome.results);
printReport(outcome.results, summary, { mode, blocked: outcome.blocked });
const report = {
  mode, commit: gitHead(), date: new Date().toISOString(), ms: Date.now() - started, suite: { version: SUITE.version, cases: SUITE.cases.length },
  summary, results: outcome.results, ...(outcome.spent != null ? { costUsd: outcome.spent } : {}), ...(outcome.blocked ? { blockedNetwork: outcome.blocked } : {}),
};
const jsonPath = ARGS.json || path.join(os.tmpdir(), `frameup-eval-generate-${mode}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
console.log(`JSON report: ${jsonPath}`);

let exitCode = 0;
if (!ARGS.live && ARGS.writeBaseline) {
  const baseline = {
    commit: report.commit, date: report.date, note: 'Mocked eval baseline (scripts/eval-generate.mjs). Refresh with --write-baseline after an intended change.',
    summary: { cases: summary.cases, passed: summary.passed, byCheck: summary.byCheck },
    results: Object.fromEntries(outcome.results.map(r => [r.id, Object.fromEntries(Object.entries(r.checks).map(([n, c]) => [n, c.ok]))])),
  };
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 1)}\n`);
  console.log(`Baseline written: ${path.relative(ROOT, BASELINE_PATH)}`);
}
if (!ARGS.live && ARGS.noRegress) {
  if (!fs.existsSync(BASELINE_PATH)) { console.error('No baseline.json yet: run with --write-baseline first.'); exitCode = 1; } else {
    const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
    const regressions = outcome.results.flatMap(r => Object.entries(r.checks).filter(([n, c]) => baseline.results?.[r.id]?.[n] === true && !c.ok).map(([n, c]) => `${r.id} ${n}: ${c.why}`));
    const fixed = outcome.results.flatMap(r => Object.entries(r.checks).filter(([n, c]) => baseline.results?.[r.id]?.[n] === false && c.ok).map(([n]) => `${r.id} ${n}`));
    if (fixed.length) console.log(`\nNewly passing vs baseline (${fixed.length}): ${fixed.slice(0, 12).join(', ')}${fixed.length > 12 ? ' …' : ''}  (refresh with --write-baseline)`);
    if (regressions.length) { console.log(`\nREGRESSIONS vs baseline (${regressions.length}):\n  ${regressions.join('\n  ')}`); exitCode = 1; } else console.log('\nNo regressions vs baseline.');
  }
}
if (ARGS.minPass != null && Number.isFinite(ARGS.minPass) && summary.cases && summary.passed / summary.cases < ARGS.minPass) {
  console.log(`\nBelow --min-pass ${ARGS.minPass}: ${summary.passed}/${summary.cases}.`);
  exitCode = 1;
}
process.exit(exitCode);
