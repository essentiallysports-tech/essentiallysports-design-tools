// Design from a brief: the checks that need no AI.
//
// Runs each case through the deterministic page and server code (brief-core's
// readers, the server's cleanBrief, the plan reader normalisePlan) and checks
// what those can decide on their own: nothing truncated, tabs kept, slides and
// posts found, directions removed, lines kept, X links read, quotes and their
// speakers, pasted tables, the 10-slide carousel, the plan keeping every
// slide's directions and links, the templates each slide needs, and no web
// check for a fully supplied brief.
//
// A missing feature is a FAIL with a plain reason, so the pass rate tracks the
// other lanes as they land.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normText, templatesForClasses, TEMPLATE_CLASSES } from './scorer.mjs';

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fnDir = path.join(ROOT, 'netlify/functions');
const has = (hay, needle) => normText(hay).includes(normText(needle));
const short = (s, n = 56) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// ─── Loading the product code ──────────────────────────────────────────────
export function loadProduct() {
  const quiet = [console.error, console.warn, console.log];
  const out = { CORE: null, PLAN: null, RULES: null, INTENT: null, BRIEF_TEST: null, cleanBrief: null, serverMaxSlides: null, clientMaxBrief: null, loadErrors: [] };
  try { out.CORE = require(path.join(ROOT, 'frameup-brief-core.js')); } catch (error) { out.loadErrors.push(`frameup-brief-core.js: ${error.message}`); }
  try { out.RULES = require(path.join(ROOT, 'frameup-rules.js')); } catch (error) { out.loadErrors.push(`frameup-rules.js: ${error.message}`); }
  console.error = () => {}; console.warn = () => {};
  try {
    // A signed-in stub so the function modules load without Supabase.
    const authPath = path.join(fnDir, '_supabase-auth.js');
    const realAuth = require(authPath);
    require.cache[authPath].exports = { ...realAuth, authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }), verifyEsUser: async () => ({ ok: true, user: { id: 'eval', email: 'eval@essentiallysports.com' } }) };
  } catch (error) { /* the plan reader may still load */ }
  try { out.INTENT = require(path.join(fnDir, '_brief-intent.js')); } catch (error) { out.loadErrors.push(`_brief-intent.js: ${error.message}`); }
  try { out.PLAN = require(path.join(fnDir, '_brief-plan.js')); } catch (error) { out.loadErrors.push(`_brief-plan.js: ${error.message}`); }
  try {
    const Brief = require(path.join(fnDir, 'brief-design.js'));
    out.BRIEF_TEST = Brief._test || null;
    out.cleanBrief = Brief._test?.cleanBrief || null;
    if (Number.isFinite(Brief._test?.MAX_SLIDES)) out.serverMaxSlides = Brief._test.MAX_SLIDES;
  } catch (error) { out.loadErrors.push(`brief-design.js: ${error.message}`); }
  [console.error, console.warn, console.log] = quiet;
  // Constants the modules don't export: read from the source.
  const src = file => { try { return fs.readFileSync(path.join(ROOT, file), 'utf8'); } catch (error) { return ''; } };
  if (out.serverMaxSlides == null) {
    const m = src('netlify/functions/brief-design.js').match(/const MAX_SLIDES\s*=\s*([^;\n]+)/);
    const v = m ? Number(m[1].trim()) : NaN;
    out.serverMaxSlides = Number.isFinite(v) ? v : (m && /\b10\b/.test(m[1]) ? 10 : null);
  }
  const mb = src('frameup-brief.js').match(/MAX_BRIEF\s*=\s*([\d_]+)/);
  out.clientMaxBrief = mb ? Number(mb[1].replace(/_/g, '')) : null;
  if (!out.cleanBrief) {
    // Fallback: the same expression as the server (read from the source).
    const m = src('netlify/functions/brief-design.js').match(/const cleanBrief = (value => [^\n]+);/);
    // eslint-disable-next-line no-new-func
    if (m) { try { out.cleanBrief = new Function(`return (${m[1]})`)(); } catch (error) { out.loadErrors.push(`cleanBrief: ${error.message}`); } }
  }
  return out;
}

// A deterministic post splitter, if a lane has added one. The shared
// contract only fixes the reply (posts: [{ index, title, slides }]), not a
// function name, so any exported function whose name says it reads or
// splits posts counts (brief-core, the plan reader, or brief-design _test).
// Not found = the post checks are SKIPPED with a note (a live run checks
// response.posts instead), never a hard fail on a naming guess.
const POST_FN = /^(?:read|split|find|parse)(?:Doc)?Posts?$|^posts(?:In|Of|From)$|^(?:readDocPosts|splitDoc)$/;
// (The server's splitter first: its post numbers are the ones the picker sends.)
export const postReader = P => {
  for (const mod of [P.PLAN?.STRUCT, P.CORE, P.PLAN, P.BRIEF_TEST]) {
    if (!mod) continue;
    const key = Object.keys(mod).find(k => POST_FN.test(k) && typeof mod[k] === 'function');
    if (key) return mod[key];
  }
  return null;
};
const postList = got => (Array.isArray(got) ? got : (got?.posts || []));
const postText = post => (typeof post === 'string' ? post : (post?.text || post?.brief || post?.body || (Array.isArray(post?.slides) ? post.slides.map(s => (typeof s === 'string' ? s : s?.text || '')).join('\n') : '')));

// ─── Corpus integrity (the harness's own data) ─────────────────────────────
export function checkCorpus(cases, CLASS_TAGS) {
  const problems = [];
  const ids = new Set();
  cases.forEach(c => {
    const e = c.expect || {};
    if (!c.id || ids.has(c.id)) problems.push(`${c.id}: missing or duplicate id`);
    ids.add(c.id);
    const lines = [...(e.must || []), ...(e.mustNot || []), ...(e.rows || []), ...(e.perSlide || []).flatMap(s => s.lines || []), ...(e.quotes || []).map(q => q.text), ...(e.highlight ? [] : [])];
    lines.forEach(line => { if (!has(c.brief, line)) problems.push(`${c.id}: "${short(line)}" is not in the brief`); });
    (e.must || []).forEach(line => (e.mustNot || []).forEach(no => { if (has(line, no)) problems.push(`${c.id}: must line "${short(line)}" contains the direction "${short(no)}"`); }));
    if (!Number.isFinite(e.slides)) problems.push(`${c.id}: no slide count`);
    (e.perSlide || []).forEach(s => { if (s.n > e.slides) problems.push(`${c.id}: perSlide n=${s.n} beyond ${e.slides} slides`); (s.templates || []).forEach(t => { if (!TEMPLATE_CLASSES[t]) problems.push(`${c.id}: unknown template class ${t}`); }); });
    (c.classes || []).forEach(t => { if (!CLASS_TAGS.includes(t)) problems.push(`${c.id}: unknown class ${t}`); });
    if (e.tweetLinks != null) {
      const n = (c.brief.match(/https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^\s]+\/status\/\d+[^\s]*/g) || []).length;
      if (n !== e.tweetLinks) problems.push(`${c.id}: tweetLinks ${e.tweetLinks} but the brief has ${n}`);
    }
  });
  const sports = new Set(cases.map(c => c.sport));
  ['nfl', 'nba', 'wnba', 'mlb', 'nhl', 'college', 'golf', 'tennis', 'f1', 'soccer'].forEach(s => { if (!sports.has(s)) problems.push(`no case for ${s}`); });
  CLASS_TAGS.forEach(t => { if (!cases.some(c => (c.classes || []).includes(t))) problems.push(`no case for class ${t}`); });
  if (!cases.some(c => (c.classes || []).includes('multi-post') && c.brief.length > 2000)) problems.push('no multi-post doc over 2000 chars');
  if (cases.length < 40) problems.push(`only ${cases.length} cases (40+ wanted)`);
  return problems;
}

// ─── Global checks (the shared contract, once) ─────────────────────────────
export function globalChecks(P) {
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail: pass ? '' : detail });
  P.loadErrors.forEach(err => add(`load ${err.split(':')[0]}`, false, err));
  add('server plan holds 10 slides', P.PLAN?.MAX_SLIDES >= 10, `_brief-plan.js MAX_SLIDES is ${P.PLAN?.MAX_SLIDES}`);
  add('server design holds 10 slides', P.serverMaxSlides >= 10, `brief-design.js MAX_SLIDES is ${P.serverMaxSlides}`);
  const listMax = P.RULES?.LIST?.maxSlides ?? P.CORE?.LIST_DEFAULT?.maxSlides;
  add('page rules hold 10 slides', listMax >= 10, `FrameUpRules.LIST.maxSlides is ${listMax}`);
  const long = 'Line of brief text. '.repeat(700).slice(0, 12000);
  const kept = P.cleanBrief ? P.cleanBrief(long).length : 0;
  add('server reads 12000 chars', kept >= 11990, `cleanBrief keeps ${kept} of 12000 chars`);
  add('page takes 12000 chars', P.clientMaxBrief >= 12000, `frameup-brief.js MAX_BRIEF is ${P.clientMaxBrief}`);
  const tabbed = P.cleanBrief ? P.cleanBrief('A\tB\tC') : '';
  add('server keeps tabs', tabbed.includes('\t'), 'cleanBrief turns tabs into spaces, so sheet columns are lost');
  const ig = P.CORE?.TEMPLATES?.instagram || {};
  ['quote-card', 'multi-panel', 'bracket', 'question'].forEach(id => {
    const t = ig[id];
    add(`template ${id} declared`, Boolean(t && (t.use || t.shape)), `TEMPLATES.instagram['${id}'] is ${t ? 'missing use/shape' : 'not declared'}`);
  });
  if (postReader(P)) add('post reader exists', true, '');
  else checks.push({ name: 'post reader exists', pass: true, skip: true, detail: 'no exported post splitter found (a function named like readPosts / splitPosts); post checks are skipped offline and scored on a live run' });
  return checks;
}

// ─── Per-case checks ───────────────────────────────────────────────────────
export function caseChecks(c, P) {
  const e = c.expect || {};
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail: pass ? '' : detail });
  const skip = (name, detail) => checks.push({ name, pass: true, skip: true, detail });
  const guard = (name, fn) => { try { fn(); } catch (error) { add(name, false, `threw: ${error.message}`); } };
  // Read what the SERVER reads: its cleanup first (tabs, length cap ...).
  const clean = P.cleanBrief ? P.cleanBrief(c.brief) : c.brief;
  const { CORE, PLAN } = P;
  const multi = (c.classes || []).includes('multi-post');
  const posts = postReader(P);

  // The server reads the whole brief (no silent cut).
  guard('nothing truncated', () => {
    if (!P.cleanBrief) return add('nothing truncated', false, 'cleanBrief could not be loaded');
    const lost = (e.must || []).filter(line => !has(clean, line));
    add('nothing truncated', !lost.length, `${lost.length} line(s) cut off by the server (e.g. "${short(lost[0])}"); brief is ${c.brief.length} chars, kept ${clean.length}`);
  });

  // Sheet columns survive the server's cleanup.
  if ((c.classes || []).includes('tab-table') && e.table) guard('tab columns kept', () => {
    const t = CORE.readTable(clean);
    const width = t?.rows?.[0] ? t.rows[0].cells.length + 1 : 0;
    add('tab columns kept', t && t.rows.length === e.table.rows && width === e.table.cols, `after the server's cleanup the table reads as ${t ? `${t.rows.length} rows x ${width} cols` : 'no table'}; expected ${e.table.rows} x ${e.table.cols}`);
  });

  // Posts in a multi-post doc.
  if (Number.isFinite(e.posts)) guard('posts found', () => {
    if (!posts) return skip('posts found', 'no exported post splitter; checked on a live run');
    const n = postList(posts(clean)).length;
    add('posts found', n === e.posts, `found ${n} posts, expected ${e.posts}`);
  });

  // The text one post / one slide set reads as (for the direction and line checks).
  let readText = null;
  guard('read', () => {
    let source = clean;
    if (multi) {
      if (!posts) return;
      const list = postList(posts(clean));
      const pick = Math.max(1, Number(c.request?.post) || 1);
      const post = list.find(p => Number(p?.index) === pick) || list[pick - 1];
      source = postText(post);
      if (!source) return;
    }
    const sections = CORE.readSections(source);
    readText = sections.length ? sections.map(s => s.text).join('\n') : CORE.stripInstructions(source);
    if (Number.isFinite(e.sections)) add('slides found', sections.length === e.sections, `found ${sections.length} labelled slide(s), expected ${e.sections}${sections.length ? ` (read: ${sections.map(s => s.n).join(', ')})` : ''}`);
  });
  if (readText != null) {
    const leaked = (e.mustNot || []).filter(line => has(readText, line));
    add('directions removed', !leaked.length, `still in the copy: ${leaked.map(l => `"${short(l, 40)}"`).join(', ')}`);
    const lost = (e.must || []).filter(line => !has(readText, line));
    add('lines kept', !lost.length, `dropped by the read: ${lost.slice(0, 3).map(l => `"${short(l, 40)}"`).join(', ')}`);
  } else if (multi && !posts) {
    skip('directions removed', 'no exported post splitter, so the chosen post cannot be read on its own offline');
    skip('lines kept', 'no exported post splitter, so the chosen post cannot be read on its own offline');
  } else if (multi) {
    add('directions removed', false, 'the post splitter returned no text for the chosen post');
  }

  // Every X link is read.
  if (Number.isFinite(e.tweetLinks)) guard('X links read', () => {
    const n = CORE.linksIn(clean).tweets.length;
    add('X links read', n === e.tweetLinks, `read ${n} of ${e.tweetLinks} X links`);
  });

  // Quotes and who said them.
  (e.quotes || []).forEach((q, i) => guard(`quote ${i + 1}`, () => {
    const found = CORE.readQuotes(clean).find(r => normText(r.text) === normText(q.text));
    const by = normText(q.by).split(' ').pop();
    add(`quote ${i + 1} read`, Boolean(found), `the quote "${short(q.text, 40)}" was not read whole`);
    if (found) add(`quote ${i + 1} speaker`, normText(found.name).includes(by), `speaker read as "${found.name || 'nobody'}", expected ${q.by}`);
  }));

  // Pasted tables: size, highlight row, asterisk markers.
  if (e.table) guard('table read', () => {
    const t = CORE.readTable(clean);
    const width = t?.rows?.[0] ? t.rows[0].cells.length + 1 : 0;
    add('table read', t && t.rows.length === e.table.rows && width === e.table.cols, `read as ${t ? `${t.rows.length} rows x ${width} cols` : 'no table'}; expected ${e.table.rows} x ${e.table.cols}`);
    if (t && e.highlight) add('highlight row exists', t.rows.some(r => r.cells.some(cell => has(cell, e.highlight.row) || has(e.highlight.row, cell))), `no row holds "${e.highlight.row}"`);
    const starred = (e.must || []).filter(line => /\*/.test(line) && !/\*\w[^*]*\*/.test(line) && !/^\s*\*\s*\S/.test(line));
    if (t && starred.length) add('asterisk kept', starred.every(s => t.rows.some(r => r.cells.some(cell => cell.includes(s)))), `the marker ${starred.join(', ')} was dropped from the table`);
    // The footnote that explains a marker ("* regular season only") is the person's copy too.
    const footnotes = (e.must || []).filter(line => /^\s*\*\s*\S/.test(line) && !/\*\s*$/.test(line));
    if (footnotes.length) {
      const kept = JSON.stringify(t || {}) + '\n' + (readText || '');
      const lostNote = footnotes.filter(f => !has(kept, f));
      add('footnote kept', !lostNote.length, `the footnote ${lostNote.map(f => `"${short(f, 40)}"`).join(', ')} was dropped by the read`);
    }
  });

  // The carousel holds the brief.
  if (e.slides > 5) {
    const max = Math.min(P.PLAN?.MAX_SLIDES ?? 0, P.serverMaxSlides ?? 0);
    add('carousel holds every slide', max >= e.slides, `the server holds ${max} slides; this brief has ${e.slides}`);
  }

  // The plan reader keeps every slide, its directions and its X links.
  if (PLAN?.normalisePlan) guard('plan keeps slides', () => {
    const plan = idealPlan(c, CORE);
    const words = clean.replace(/https?:\/\/[^\s"'<>)\]]+/g, ' ').trim() || clean;
    const got = PLAN.normalisePlan(plan, words);
    if (!got) return add('plan keeps slides', false, 'normalisePlan refused a well-formed plan');
    add('plan keeps copy', !got.notCopy.length, `verbatim copy refused: ${got.notCopy.slice(0, 2).map(x => `"${short(x.text, 40)}"`).join(', ')}`);
    const ns = got.slides.map(s => s.n);
    add('plan keeps slides', got.slides.length === e.slides && Math.max(0, ...ns) === e.slides, `the plan kept slides ${ns.join(',') || 'none'}; expected 1-${e.slides}`);
    const wrongSlide = plan.copy.filter(item => !got.copy.some(k => k.id === item.id && k.slide === item.slide));
    add('plan keeps copy on its slide', !wrongSlide.length, `${wrongSlide.length} copy item(s) moved off their slide (e.g. slide ${wrongSlide[0]?.slide})`);
    const wantDir = plan.slides.filter(s => s.directions);
    const lostDir = wantDir.filter(s => {
      const k = got.slides.find(x => x.n === s.n);
      if (!k?.directions) return true;
      if (s.directions.photo?.people?.length && (k.directions.photo?.people || []).length !== s.directions.photo.people.length) return true;
      if (s.directions.photo?.mood && !has(k.directions.photo?.mood || '', s.directions.photo.mood)) return true;
      if (s.directions.highlight?.length && !(k.directions.highlight || []).some(h => has(h.text || '', s.directions.highlight[0].text))) return true;
      return false;
    });
    if (wantDir.length) add('plan keeps directions', !lostDir.length, `slide ${lostDir.map(s => s.n).join(', ')} lost its directions (photo people / mood / highlight)`);
    const wantTw = plan.slides.filter(s => s.tweets?.length);
    const lostTw = wantTw.filter(s => (got.slides.find(x => x.n === s.n)?.tweets || []).length !== s.tweets.length);
    if (wantTw.length) add('plan keeps X links', !lostTw.length, `slide ${lostTw.map(s => s.n).join(', ')} lost its X links`);
    if (Number.isFinite(e.posts)) add('plan keeps posts', got.posts === e.posts && got.post === (Number(c.request?.post) || 1), `plan posts ${got.posts}/${got.post}, expected ${e.posts}/${Number(c.request?.post) || 1}`);
  });

  // A template exists for every kind of slide.
  guard('templates exist', () => {
    const ig = CORE.TEMPLATES?.instagram || {};
    const missing = (e.perSlide || []).filter(s => s.templates?.length && !templatesForClasses(s.templates).some(id => id !== 'ai-layout' && ig[id]));
    add('templates exist', !missing.length, `no fixed template for ${missing.map(s => `slide ${s.n} (${s.templates.join('/')})`).join(', ')}`);
  });

  // Nothing to look up.
  // The real gate is brief-design's webJob: intent.needs.length on the
  // cleaned brief with its links taken out (words0).
  if (e.research === false) guard('no research needed', () => {
    const words0 = clean.replace(/https?:\/\/[^\s"'<>)\]]+/g, ' ').trim() || clean;
    if (P.INTENT?.readIntent) {
      const intent = P.INTENT.readIntent(words0);
      // brief-design.js: a brief whose structure already supplies its data
      // (STRUCT.readSkeleton(...).supplied) runs no web check (instagram).
      const supplied = Boolean(P.PLAN?.STRUCT?.readSkeleton?.(clean)?.supplied);
      if (supplied) intent.needs = [];
      add('no research needed', !(intent.needs || []).length, `the server reads this as ${intent.format} and would run a web check for: ${(intent.needs || []).join(', ')}`);
    } else {
      const ask = CORE.readAsk(words0);
      add('no research needed', !ask.needsResearch, `the code read this as ${ask.format} and wants a web check`);
    }
  });
  return checks;
}

// A well-formed plan the model could return for this case, per the shared
// contract: verbatim copy per slide, a design per slide, and each slide's
// directions and X links.
export function idealPlan(c, CORE) {
  const e = c.expect || {};
  const copy = [];
  (e.perSlide || []).forEach(s => (s.lines || []).forEach(line => copy.push({ id: `c${copy.length + 1}`, role: 'text', slide: s.n, text: line })));
  const tweetsBySlide = splitTweetsBySlide(c, CORE);
  const slides = Array.from({ length: e.slides }, (_, i) => {
    const n = i + 1;
    const want = (e.perSlide || []).find(s => s.n === n) || {};
    const concrete = templatesForClasses(want.templates || ['text']).find(id => id !== 'ai-layout') || 'asap-template-1';
    const directions = {};
    if (want.people?.length || want.mood) directions.photo = { people: want.people || [], mood: want.mood || '' };
    if (n === 1 && e.highlight) directions.highlight = [{ text: e.highlight.row, color: e.highlight.color }];
    const slide = { n, shape: 'text', fit: 'good', designs: [{ template: concrete, fields: { title: 'x' }, uses: copy.filter(k => k.slide === n).map(k => k.id) }] };
    if (Object.keys(directions).length) slide.directions = directions;
    if (tweetsBySlide[n]?.length) slide.tweets = tweetsBySlide[n];
    return slide;
  });
  return { structure: e.slides > 1 ? 'carousel' : 'single', posts: e.posts || 1, post: Number(c.request?.post) || 1, copy, instructions: (e.mustNot || []).map(text => ({ text, kind: 'note' })), photos: [], slides, notes: [] };
}

// X links per slide, by the case's own perSlide tweet counts in brief order.
function splitTweetsBySlide(c, CORE) {
  const out = {};
  const all = (String(c.brief).match(/https?:\/\/\S+/g) || []).filter(u => /(?:x|twitter)\.com\/[^/]+\/status\/\d+/.test(u));
  let at = 0;
  (c.expect?.perSlide || []).filter(s => Number.isFinite(s.tweets)).sort((a, b) => a.n - b.n).forEach(s => { out[s.n] = all.slice(at, at + s.tweets); at += s.tweets; });
  return out;
}
