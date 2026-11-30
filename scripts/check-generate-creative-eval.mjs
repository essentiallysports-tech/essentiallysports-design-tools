#!/usr/bin/env node
// Creative eval (GATE lane, 2026-11-30). Measures what a person actually gets
// from Generate's Creative look, per brief: how many designs show the named
// person, type-only designs, duplicate designs, headline quality, who the
// brief was read as, the judge's lowest score, ES-look flags.
//
// Why: every older Generate gate is mocked in ways that hide the real failure
// (a fake pool with photos for any name, the judge stubbed at 4/5, no eval of
// Creative at all). Live, the owner's Steph Curry brief gave 0 photos because
// the captions say "Stephen Curry".
//
// MOCKED (default, CI, $0, no network): the real es-generate handler (mode
// 'creative' -> creative() -> composer.plan()) and the real asset service /
// imagery / photo-verify code run against
//   - scripts/fixtures/gen-creative/pool.json: an ES-pool-shaped photo search
//     (wire captions with full legal names, Title Case ES headlines with
//     nicknames, other-person photos, a team-only story, a newcomer with no
//     photos), ES tags for nickname lookups, and stored cut-outs;
//   - a vision check that answers from each photo's ground truth (only for the
//     photos the text check lets through, as in production);
//   - the art director: a recorded-style reply per brief (briefs.json
//     directorHeadlines, spare lines = directorHeadlines + directorSpares as
//     many as the request asks; looks chosen from what the request offers), and a
//     second run with the director down (the code plan alone);
//   - the judge (mode 'creative-judge'): varied scores from the design itself
//     (no photo of a named star -> image 2; tier-3 look -> board 2; a clone -> originality 2).
//
// Targets (blocking): count >= the count asked when the pool has the person
// or team; photoShare >= 3/4 when the pool has the person; <= 1
// type-only design when photos exist; 0 duplicates; headlines (no bare
// entity name, no truncated brief fragment, no raw brief unless the brief
// gave its headline, distinct); people (no division / team / one-word
// nickname read as a person, the subject read). judgeMin >= 3.5 among the
// SHOWN designs: pending (reported, not blocking) until the reply says which
// designs are shown / dropped (the SET lane's gate).
//
// Known failures: scripts/fixtures/gen-creative/known-failures.json lists the
// checks that fail on main today (until the PHOTO and SET lanes land).
//   node scripts/check-generate-creative-eval.mjs                 # strict: exits 1 on any failure
//   node scripts/check-generate-creative-eval.mjs --allow-known   # exits 1 only on a NEW failure (CI)
//   node scripts/check-generate-creative-eval.mjs --write-known   # record today's failures as known
//   node scripts/check-generate-creative-eval.mjs --only curry-owner,bron-40 --verbose
//   node scripts/check-generate-creative-eval.mjs --json out.json
//
// LIVE (--live): never run in CI and never from here (no session, no spend).
// It prints the request shape and how to run scripts/fixtures/gen-creative/live-runner.js
// from a signed-in FrameUp tab, which grades the live replies with the same metrics.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'scripts/fixtures/gen-creative');
const fnDir = path.join(ROOT, 'netlify/functions');
const argv = process.argv.slice(2);
const flag = name => argv.includes(name);
const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const BRIEFS = JSON.parse(fs.readFileSync(path.join(FIX, 'briefs.json'), 'utf8')).briefs;
const POOL = JSON.parse(fs.readFileSync(path.join(FIX, 'pool.json'), 'utf8'));
const KNOWN_PATH = path.join(FIX, 'known-failures.json');
const M = require(path.join(FIX, 'live-runner.js'));

if (flag('--live')) {
  const sample = M.requestFor(BRIEFS[0], 4);
  console.log([
    'Live Creative eval (costs AI money; run from a signed-in FrameUp tab, never in CI):',
    '  POST /api/es-generate (window.ESAuth.fetchWithAuth, the page session)',
    `  body: ${JSON.stringify({ ...sample, nonce: 'gate-<id>-<time>' })}`,
    `  briefs: ${BRIEFS.length} in scripts/fixtures/gen-creative/briefs.json (~$0.10-0.20 each: director + photo checks)`,
    '  1. paste scripts/fixtures/gen-creative/live-runner.js into the DevTools console',
    '  2. const out = await genCreativeLive(<the "briefs" array from briefs.json>, { count: 4 })',
    '  3. copy(JSON.stringify(out, null, 2)) and keep it as the run\'s baseline',
    'Metrics are the same as this script\'s (measure / checks in live-runner.js); judgeMin is pending live.',
  ].join('\n'));
  process.exit(0);
}

// ─── Mocks: auth, MCP, network ────────────────────────────────────────────
process.env.AI_GATEWAY_API_KEY = 'gw-eval-mock';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const authPath = path.join(fnDir, '_supabase-auth.js');
const mcpPath = path.join(fnDir, '_es-mcp.js');
require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }), verifyEsUser: async () => ({ ok: true, user: { email: 'eval@essentiallysports.com' } }) } };
require.cache[mcpPath] = { id: mcpPath, filename: mcpPath, loaded: true, exports: { isMcpConfigured: () => false, createSession: () => null } };

const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const URL_OF = p => `https://image-cdn.essentiallysports.com/wp-content/uploads/2025/11/${p.id}.jpg`;
const byId = new Map(POOL.photos.map(p => [p.id, p]));
// The asset service adds ?width=... to ES CDN links: look a photo up by its file name.
const byUrl = { get: u => byId.get((String(u || '').match(/\/uploads\/\d{4}\/\d{2}\/([^/?.]+)\.jpg/) || [])[1]) };
// The pool's search: every query word appears in the title or caption (substring, like WordPress).
const search = (q, src) => {
  const ws = fold(q).split(/\s+/).filter(Boolean);
  return POOL.photos.filter(p => p.src === src && ws.length && ws.every(w => fold(`${p.title} ${p.caption}`).includes(w)));
};
const tagSearch = q => POOL.tags.filter(t => fold(t.name).includes(fold(q).trim())).sort((a, b) => b.count - a.count).slice(0, 8);

const state = { blocked: [], ai: { director: 0, judge: 0, other: 0 }, directorDown: false, kase: null, judgeInfo: new Map() };
const reply = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });

// The mocked art director: answers the real request the composer sends.
function directorReply(request) {
  const grab = label => { const m = request.match(new RegExp(`^${label}: (.*)$`, 'm')); try { return m ? JSON.parse(m[1]) : []; } catch { return []; } };
  const stories = grab('Stories');
  const facts = grab('Facts');
  const photos = grab('Photos');
  const quotes = /^Quotes: /m.test(request);
  const want = Number((request.match(/Return (\d+) directions/) || [])[1]) || 4;
  const story = stories[0] || { id: 's1' };
  const people = photos.filter(p => !p.team);
  const stat = facts.find(f => f.story === story.id && f.stat);
  // What a director does with what it is offered: photo-led ES looks when there
  // are photos of the person, type-led looks when there are none.
  const looks = people.length || photos.length
    ? ['cover-boxes', people.some(p => p.cutout) ? 'stat-stack' : 'split-panel', quotes ? 'quote-boxes' : 'editorial-feature', 'frame-break', 'light-stat']
    : ['typographic', 'swiss-grid', 'stat-column', 'record-alert', 'team-post'];
  const heads = state.kase.directorHeadlines || [];
  const usable = [...people, ...photos.filter(p => p.team)];
  return {
    directions: looks.slice(0, want + 1).map((archetype, i) => ({
      story: story.id, archetype, headline: heads[i % heads.length] || story.text.split(/[,.]/)[0],
      ...(stat ? { numberFact: stat.id } : {}), factIds: facts.filter(f => f.story === story.id).map(f => f.id),
      ...(usable[i] ? { photo: usable[i].id } : {}), tone: i % 2 ? 'light' : 'team', kicker: '', note: '',
    })),
    // The spare lines the request asks for ("Return N directions and M spare
    // headlines"): the recorded lines plus briefs.json directorSpares.
    headlines: [...heads, ...(state.kase.directorSpares || [])].slice(0, Number((request.match(/and (\d+) spare headlines/) || [])[1]) || 0).map(text => ({ story: story.id, text })),
  };
}
// The mocked judge: varied, from what each design is (not a flat 4/5).
function judgeReply(content) {
  const text = content[0]?.text || '';
  const line = (text.match(/^Directions: (.*)$/m) || [])[1] || '';
  const directions = line.split('; ').map(part => {
    const [, id, archetype, items] = part.match(/^(\S+) \(([^,)]+)[^)]*\): (.*)$/) || [];
    if (!id) return null;
    const info = state.judgeInfo.get(id) || {};
    const tier = info.tier || 3;
    const s = {
      hierarchy: 4, focal: info.image ? 4 : 3, readability: 4, brand: tier >= 3 ? 3 : 4,
      originality: info.clone ? 2 : 4, image: info.image ? 4 : info.star ? 2 : 3, labels: 4, stats: 4,
      board: tier === 1 ? 4 : tier === 2 ? 3 : 2,
    };
    if (info.badHeadline) { s.readability = 2; s.board = Math.min(s.board, 2); }
    const ids = items.split(', ');
    return { id, best: ids[0], scores: Object.fromEntries(ids.map(c => [c, s])), note: '', repairs: [], idea: '', strengths: [], nextTime: '', archetype };
  }).filter(Boolean);
  return { set: { toneVariety: 4, change: '', why: '' }, directions };
}

globalThis.fetch = async (url, options = {}) => {
  const href = String(url);
  if (href.includes('/wp-json/wp/v2/tags')) return reply(200, tagSearch(new URL(href).searchParams.get('search') || '').map((t, i) => ({ id: 9000 + i, ...t })));
  if (href.includes('/wp-json/wp/v2/')) return reply(200, []);
  if (href.includes('/rest/v1/') || href.includes('/storage/v1/')) return reply(200, []);
  if (href.startsWith('https://ai-gateway.vercel.sh/')) {
    const body = JSON.parse(options.body || '{}');
    const content = body.messages?.[0]?.content;
    const system = Array.isArray(body.system) ? body.system.map(b => b.text || '').join('\n') : String(body.system || '');
    if (/art director of EssentiallySports/.test(system) && typeof content === 'string') {
      state.ai.director += 1;
      if (state.directorDown) return reply(503, { error: { message: 'eval: director down' } });
      return reply(200, { content: [{ type: 'text', text: JSON.stringify(directorReply(content)) }], usage: { input_tokens: 2500, output_tokens: 900 } });
    }
    if (Array.isArray(content) && /judging Instagram designs/.test(content[0]?.text || '')) {
      state.ai.judge += 1;
      return reply(200, { content: [{ type: 'text', text: JSON.stringify(judgeReply(content)) }], usage: { input_tokens: 3200, output_tokens: 400 } });
    }
    state.ai.other += 1;
    return reply(503, { error: { message: 'eval: no other AI in mocked mode' } });
  }
  state.blocked.push(href.replace(/\?.*$/, ''));
  throw new Error(`eval: network blocked (${href.slice(0, 60)})`);
};

const composer = require(path.join(fnDir, '_composer.js'));
const AS = require(path.join(fnDir, '_asset-service.js'));
const IMAGERY = require(path.join(fnDir, '_imagery.js'));
const gen = require(path.join(fnDir, 'es-generate.js'));
const stored = new Map(POOL.photos.filter(p => p.cutout).map(p => [IMAGERY.cutoutPath(URL_OF(p)), `https://db.example.supabase.co/storage/v1/object/public/gen-assets/cutouts/${p.id}.png`]));
// The agency's credit line is its own field (the caption is the sentence before it).
const raw = p => ({ id: p.id, sourceUrl: URL_OF(p), title: p.title, caption: p.caption.replace(/\s*Mandatory Credit:.*$/, ''), credit: (p.caption.match(/Mandatory Credit:\s*(.*)$/) || [])[1] || 'Imagn Images', date: '2025-11-20', width: 2400, height: 1600 });
const deps = {
  allowed: u => /^https:\/\/image-cdn\.essentiallysports\.com\//.test(String(u)),
  agency: async q => search(q, 'agency').map(raw),
  media: async q => search(q, 'media').map(raw),
  articles: async q => search(q, 'article').map(p => ({ url: `https://www.essentiallysports.com/${p.id}/`, image: URL_OF(p), title: p.title, date: '2025-11-20' })),
  tags: async q => tagSearch(q),
  probe: async () => ({ width: 2400, height: 1600 }),
  storageHas: async p => stored.get(p) || null,
  gate: async () => null,
  // Vision: the photo's ground truth (a real model knows Steph is Stephen Curry).
  verify: async (subject, photos, { stemOf = p => p.sourceUrl } = {}) => {
    const verdicts = new Map();
    photos.forEach(photo => {
      const p = byUrl.get(photo.sourceUrl);
      if (!p) return;
      const kase = state.kase;
      const subj = kase.subjects.find(s => M.isSubject(subject.name, [s])) || { name: subject.name, aliases: [] };
      // A team / league check: any photo of the club (its players included), as a real model answers.
      const yes = subject.kind === 'person' ? M.isSubject(p.truth, [subj]) : Boolean(p.team) || fold(`${p.title} ${p.caption}`).includes(fold(subject.full || subject.name));
      verdicts.set(stemOf(photo), { match: yes ? 'yes' : 'no', evidence: yes ? 'face matches' : `that is ${p.truth}`, people: p.kind === 'group' ? 2 : 1, main: p.kind !== 'group', role: 'player', kind: p.kind, focus: { x: 0.3, y: 0.08, w: 0.4, h: 0.8, fx: 0.5, fy: 0.22 }, head: { x: 0.5, y: 0.2 }, cutout: p.kind !== 'crowd', quality: 4, graphic: false });
    });
    return { verdicts, cost: 0, called: photos.length > 0 };
  },
};
composer.setAssetService({ ...AS, findPhotos: args => AS.findPhotos(args, { gated: true, deps }) });
const post = body => gen.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer eval' }, body: JSON.stringify(body) }).then(r => ({ status: r.statusCode, body: JSON.parse(r.body) }));

// ─── Reachable targets ────────────────────────────────────────────────────
// The fixture must not be harsher than production: searched by the canonical
// name (what the PHOTO lane resolves nicknames to), every in-pool subject gets
// verified photos through the real asset service. Otherwise the eval is broken.
const only = (opt('--only') || '').split(',').filter(Boolean);
const unreachable = [];
for (const kase of BRIEFS.filter(b => !only.length || only.includes(b.id))) {
  state.kase = kase;
  for (const s of kase.subjects.filter(x => x.inPool)) {
    const res = await AS.findPhotos(s.team ? { team: s.name } : { person: s.name, teams: kase.teams }, { gated: true, deps });
    const good = (res.photos || []).filter(p => M.isSubject(byUrl.get(p.sourceUrl)?.truth || '', [s]) || (s.team && byUrl.get(p.sourceUrl)?.team));
    if (!good.length) unreachable.push(`${kase.id}: ${s.name} (${(res.photos || []).length} photos, ${good.length} of them)`);
  }
}
if (unreachable.length) console.log(`pool check: no verified photo by the canonical name for ${unreachable.join('; ')}`);

// ─── Run ──────────────────────────────────────────────────────────────────
const variants = (opt('--variants') || 'director,code').split(',');
const quietLog = console.log;
const results = [];
const tiny = (id, cid) => `data:image/png;base64,${Buffer.from(`eval|${id}|${cid}`).toString('base64')}`;
for (const kase of BRIEFS.filter(b => !only.length || only.includes(b.id))) {
  for (const variant of variants) {
    state.kase = kase;
    state.directorDown = variant === 'code';
    composer.PLAN_CACHE.clear();
    composer.JUDGE_CACHE.clear();
    let plan;
    console.log = () => {};
    try { plan = await post({ mode: 'creative', brief: kase.brief, count: 4, fresh: true, nonce: `eval-${kase.id}` }); } finally { console.log = quietLog; }
    if (plan.status !== 200) { results.push({ id: kase.id, variant, error: `creative ${plan.status}: ${plan.body?.error || ''}` }); continue; }
    const r = plan.body;
    // The page renders each candidate and asks the judge; the judge mock scores what each design is.
    const pre = M.measure(kase, r, null);
    state.judgeInfo = new Map((r.directions || []).map((d, i, list) => [d.id, {
      tier: composer.tierOf(d.archetype), image: M.showsSubject(d, kase), star: kase.kind !== 'team' && kase.subjects.some(s => s.inPool),
      clone: list.slice(0, i).some(o => o.archetype === d.archetype && M.nearSame(o.headline, d.headline)),
      badHeadline: pre.headlineProblems.some(h => h.id === d.id),
    }]));
    const sets = (r.directions || []).map(d => ({ direction: d.id, archetype: d.archetype, tone: d.tone, headline: d.headline, items: (d.candidates || []).slice(0, 3).map(c => ({ id: c.id, image: tiny(kase.id, `${variant}-${c.id}`) })) }));
    console.log = () => {};
    let judged;
    try { judged = await post({ mode: 'creative-judge', brief: kase.brief, sets, heuristics: {}, sport: r.read?.sport || '', runId: r.runId }); } finally { console.log = quietLog; }
    const m = M.measure(kase, r, judged.status === 200 ? judged.body : null);
    results.push({ ...m, variant, director: r.director?.source || '', checks: M.checks(kase, m) });
  }
}

// ─── Report ───────────────────────────────────────────────────────────────
const known = fs.existsSync(KNOWN_PATH) ? JSON.parse(fs.readFileSync(KNOWN_PATH, 'utf8')) : { failures: [] };
const knownSet = new Set(known.failures || []);
const failing = [];
const pending = [];
const pad = (s, n) => String(s).padEnd(n).slice(0, n);
console.log(`Creative eval (mocked, $0): ${results.length} runs (${variants.join(' + ')}), director calls ${state.ai.director}, judge calls ${state.ai.judge}, other AI refused ${state.ai.other}`);
console.log(`${pad('brief/variant', 26)} ${pad('n', 4)} ${pad('pool', 4)} ${pad('share', 9)} ${pad('type', 4)} ${pad('dups', 4)} ${pad('hl', 3)} ${pad('jMin', 5)} looks`);
results.forEach(r => {
  const key = `${r.id}/${r.variant}`;
  if (r.error) { failing.push({ key: `${key}:error`, detail: r.error }); console.log(`${pad(key, 26)} ERROR ${r.error}`); return; }
  console.log(`${pad(key, 26)} ${pad(`${r.count}/${r.asked}`, 4)} ${pad(r.poolPhotos, 4)} ${pad(`${r.withSubject}/${r.shown}`, 9)} ${pad(r.typeOnly, 4)} ${pad(r.duplicates.length, 4)} ${pad(r.headlineProblems.length, 3)} ${pad(r.judgeMin ?? '-', 5)} ${r.looks.join(',')}`);
  r.checks.forEach(c => {
    if (c.ok) return;
    const id = `${key}:${c.check}`;
    (c.pending ? pending : failing).push({ key: id, detail: c.detail });
  });
  if (flag('--verbose')) {
    console.log(`    people ${JSON.stringify(r.people)} | headlines ${JSON.stringify(r.headlines)}${r.esFlags.length ? ` | ES flags: ${r.esFlags.join(', ')}` : ''}`);
    r.checks.filter(c => !c.ok).forEach(c => console.log(`    ${c.pending ? 'pending' : 'FAIL'} ${c.check}: ${c.detail}`));
  }
});
const fresh = failing.filter(f => !knownSet.has(f.key));
const fixed = [...knownSet].filter(k => results.some(r => k.startsWith(`${r.id}/${r.variant}:`)) && !failing.some(f => f.key === k));
console.log(`\nfailures: ${failing.length} (${failing.length - fresh.length} known, ${fresh.length} new); pending (not blocking): ${pending.length}`);
if (fresh.length) console.log(`new failures:\n  ${fresh.map(f => `${f.key}  ${f.detail}`).join('\n  ')}`);
if (fixed.length) console.log(`known failures now passing (remove them from known-failures.json):\n  ${fixed.join('\n  ')}`);
if (state.blocked.length) console.log(`the mocked run tried the network: ${[...new Set(state.blocked)].slice(0, 5).join(', ')}`);
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify({ results, failing, pending, fresh, fixed }, null, 2));
if (flag('--write-known')) {
  fs.writeFileSync(KNOWN_PATH, `${JSON.stringify({ about: 'Creative eval checks that fail on main today (2026-11-30), expected until the PHOTO and SET lanes land. check-generate-creative-eval --allow-known fails only on a check not listed here; remove lines as lanes fix them.', failures: failing.map(f => f.key).sort() }, null, 2)}\n`);
  console.log(`wrote ${path.relative(ROOT, KNOWN_PATH)} (${failing.length})`);
}
const broken = state.blocked.length > 0 || results.some(r => r.error) || unreachable.length > 0;
if (broken) { console.log('check-generate-creative-eval: the eval is broken (network or a failed request).'); process.exit(1); }
if (flag('--allow-known')) {
  console.log(fresh.length ? 'check-generate-creative-eval: NEW failures (not in known-failures.json).' : 'check-generate-creative-eval: no new failures (known ones listed above).');
  process.exit(fresh.length ? 1 : 0);
}
console.log(failing.length ? 'check-generate-creative-eval: FAIL (strict mode; --allow-known tolerates the recorded ones).' : 'check-generate-creative-eval: all targets met.');
process.exit(failing.length ? 1 : 0);
