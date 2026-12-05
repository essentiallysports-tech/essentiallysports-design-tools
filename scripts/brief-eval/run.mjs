#!/usr/bin/env node
// Design from a brief: the generalised eval harness. See README.md.
//
//   node scripts/brief-eval/run.mjs --offline            (default; no AI, no network)
//   node scripts/brief-eval/run.mjs --live https://<host> --yes
//       [--only id,id] [--class bracket] [--max 10] [--concurrency 2] [--out dir]
//   BRIEF_EVAL_TOKEN=<bearer token> is required for --live.
//
// Flags: --verbose (every failing check), --json (print the summary as JSON),
// --strict (exit 1 when any product check fails; the default exits 1 only
// when the corpus itself is broken or the run crashed), --tweet-map file.json
// (live: swap the corpus's fake X links for reachable posts),
// --no-photo-service (the host has no ES photo service, e.g. a local shim
// with ownPhoto: the photos delivered are skipped, not failed; on by default
// for localhost / 127.0.0.1), --rescore report.json (score the replies a
// --keep-replies run kept again with the current scorer: no AI, no cost).
import fs from 'node:fs';
import path from 'node:path';
import { CASES, CLASS_TAGS } from './cases.mjs';
import { scoreResponse } from './scorer.mjs';
import { ROOT, loadProduct, checkCorpus, globalChecks, caseChecks } from './offline.mjs';

const argv = process.argv.slice(2);
const flag = name => argv.includes(`--${name}`);
const opt = name => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
const verbose = flag('verbose');
const liveUrl = opt('live');
if (flag('live') && !liveUrl) { console.log('--live needs the host to test, e.g. --live https://<host>. Nothing was run.'); process.exit(1); }
const only = (opt('only') || '').split(',').filter(Boolean);
const klass = opt('class');
const max = Number(opt('max')) || Infinity;
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');

const corpusProblems = checkCorpus(CASES, CLASS_TAGS);
if (corpusProblems.length) {
  console.log(`Corpus problems (${corpusProblems.length}): fix cases.mjs first.`);
  corpusProblems.forEach(p => console.log(`  - ${p}`));
  process.exit(1);
}
// --tweet-map file.json: { "<corpus X link>": "<reachable X link>" } swaps the
// corpus's fake links for real posts on a live run, so tweet cards can be judged.
const tweetMap = (() => {
  const file = opt('tweet-map');
  if (!file) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { console.log(`Could not read --tweet-map ${file}: ${error.message}`); process.exit(1); }
})();
const mapTweets = c => {
  if (!tweetMap) return c;
  let brief = c.brief;
  Object.entries(tweetMap).forEach(([from, to]) => { brief = brief.split(from).join(to); });
  return { ...c, brief };
};
const picked = CASES.filter(c => (!only.length || only.includes(c.id)) && (!klass || (c.classes || []).includes(klass))).slice(0, max);
if (!picked.length) { console.log('No cases match.'); process.exit(1); }

const isLocalHost = u => /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(String(u || ''));
const scoreOpts = base => ({ photos: !(flag('no-photo-service') || isLocalHost(base)) });
const rescoreFile = opt('rescore');
if (rescoreFile) await runLive(null, rescoreFile);
else if (liveUrl) await runLive(liveUrl.replace(/\/$/, ''));
else runOffline();

// ─── Offline ───────────────────────────────────────────────────────────────
function runOffline() {
  const P = loadProduct();
  const global = globalChecks(P);
  const results = picked.map(c => {
    const checks = caseChecks(c, P);
    const scored = checks.filter(x => !x.skip);
    const passed = scored.filter(x => x.pass).length;
    return { id: c.id, sport: c.sport, classes: c.classes, pass: passed === scored.length, passed, total: scored.length, skipped: checks.length - scored.length, checks };
  });
  const checksAll = results.reduce((n, r) => n + r.total, 0);
  const checksOk = results.reduce((n, r) => n + r.passed, 0);
  const casesOk = results.filter(r => r.pass).length;
  const globalScored = global.filter(g => !g.skip);
  const globalOk = globalScored.filter(g => g.pass).length;
  const skippedAll = results.reduce((n, r) => n + r.skipped, 0) + (global.length - globalScored.length);
  const byCheck = tally(results.flatMap(r => r.checks).filter(x => !x.skip), x => x.name.replace(/ \d+( read| speaker)$/, '$1').replace(/^quote \d+/, 'quote'));
  const byClass = classTally(results);
  const summary = { mode: 'offline', cases: results.length, casesPassed: casesOk, checks: checksAll, checksPassed: checksOk, casePassRate: pct(casesOk, results.length), checkPassRate: pct(checksOk, checksAll), global: { passed: globalOk, total: globalScored.length }, skipped: skippedAll };

  if (flag('json')) { console.log(JSON.stringify({ summary, global, byCheck, byClass, results }, null, 2)); return exit(summary); }
  console.log('Design from a brief: offline eval (no AI)');
  console.log(`Corpus: ${CASES.length} cases, ${new Set(CASES.map(c => c.sport)).size} sports, ${CLASS_TAGS.length} brief classes (corpus checks pass).`);
  console.log('');
  console.log(`Shared contract: ${globalOk}/${globalScored.length}`);
  global.forEach(g => console.log(`  ${g.skip ? 'skip' : g.pass ? 'ok  ' : 'FAIL'} ${g.name}${g.skip || !g.pass ? ` - ${g.detail}` : ''}`));
  console.log('');
  console.log('By check:');
  Object.entries(byCheck).sort((a, b) => a[1].rate - b[1].rate).forEach(([name, t]) => console.log(`  ${pad(`${t.ok}/${t.all}`, 7)} ${pad(pct(t.ok, t.all), 7)} ${name}`));
  console.log('');
  console.log('By brief class (cases fully passing):');
  Object.entries(byClass).forEach(([name, t]) => console.log(`  ${pad(`${t.ok}/${t.all}`, 7)} ${name}`));
  console.log('');
  results.forEach(r => {
    console.log(`${r.pass ? 'PASS' : 'FAIL'} ${pad(`${r.passed}/${r.total}`, 6)} ${r.id}`);
    if (verbose || !r.pass) r.checks.filter(x => !x.pass).slice(0, verbose ? 99 : 3).forEach(x => console.log(`       - ${x.name}: ${x.detail}`));
  });
  console.log('');
  console.log(`Offline pass rate: ${casesOk}/${results.length} cases (${summary.casePassRate}); ${checksOk}/${checksAll} checks (${summary.checkPassRate}); contract ${globalOk}/${globalScored.length}${skippedAll ? `; ${skippedAll} check(s) skipped (not judged)` : ''}.`);
  writeReport(opt('out'), summary, { global, byCheck, byClass, results }, 'offline');
  return exit(summary);
}

// ─── Live ──────────────────────────────────────────────────────────────────
async function runLive(base, rescore = null) {
  // --rescore: the kept replies of an earlier run, scored again (no calls).
  const kept = rescore ? (() => {
    try { return JSON.parse(fs.readFileSync(rescore, 'utf8')); } catch (error) { console.log(`Could not read --rescore ${rescore}: ${error.message}`); return process.exit(1); }
  })() : null;
  if (kept) {
    base = kept.summary?.base || '';
    const byId = new Map((kept.results || []).filter(r => r.reply).map(r => [r.id, r]));
    if (!byId.size) { console.log('That report kept no replies (run it with --keep-replies).'); process.exit(1); }
    const results = picked.filter(c => byId.has(c.id)).map(c => {
      const old = byId.get(c.id);
      const scored = scoreResponse(mapTweets(c), old.reply, scoreOpts(base));
      return { ...scored, sport: c.sport, classes: c.classes, status: old.status, ms: old.ms, costUsd: old.costUsd, path: old.path, notes: old.reply?.notes || [], reply: old.reply };
    });
    return reportLive(results, base, `rescored ${rescore}`);
  }
  const token = process.env.BRIEF_EVAL_TOKEN;
  if (!token) { console.log('Set BRIEF_EVAL_TOKEN to a signed-in bearer token for that host.'); process.exit(1); }
  if (!flag('yes')) {
    console.log(`This sends ${picked.length} briefs to ${base}/api/brief-design. Each live call costs about $0.02-0.31 of AI (up to ~$${(picked.length * 0.31).toFixed(2)} in all).`);
    console.log('Add --yes to run it, or --max N / --only id to send fewer.');
    process.exit(1);
  }
  const concurrency = Math.max(1, Number(opt('concurrency')) || 2);
  const timeoutMs = Number(opt('timeout')) || 90000;
  const results = new Array(picked.length);
  let next = 0;
  const worker = async () => {
    while (next < picked.length) {
      const i = next++;
      const c = mapTweets(picked[i]);
      const started = Date.now();
      let body = null;
      let status = 0;
      try {
        const res = await fetch(`${base}/api/brief-design`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ mode: 'design', workspace: 'instagram', brief: c.brief, layouts: true, ...(c.request || {}) }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        status = res.status;
        body = await res.json().catch(() => ({ error: `HTTP ${res.status} with no JSON body` }));
        if (!res.ok && !body.error) body.error = `HTTP ${res.status}`;
      } catch (error) {
        body = { error: error.name === 'TimeoutError' ? `no answer in ${timeoutMs / 1000} s` : error.message };
      }
      const scored = scoreResponse(c, body, scoreOpts(base));
      results[i] = { ...scored, sport: c.sport, classes: c.classes, status, ms: Date.now() - started, costUsd: Number(body?.costUsd) || 0, path: body?.debug?.path || '', notes: body?.notes || [], reply: flag('keep-replies') ? body : undefined };
      console.log(`${scored.pass ? 'PASS' : 'FAIL'} ${pad(`${scored.passed}/${scored.total}`, 6)} ${pad(`${((Date.now() - started) / 1000).toFixed(0)}s`, 5)} ${c.id}`);
      if (verbose || !scored.pass) scored.checks.filter(x => !x.pass).slice(0, verbose ? 99 : 4).forEach(x => console.log(`       - ${x.name}: ${x.detail}`));
      if (verbose) scored.checks.filter(x => x.skip).forEach(x => console.log(`       ~ skipped ${x.name}: ${x.detail}`));
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return reportLive(results, base, '');
}

function reportLive(results, base, rescored) {
  if (rescored) results.forEach(r => {
    console.log(`${r.pass ? 'PASS' : 'FAIL'} ${pad(`${r.passed}/${r.total}`, 6)} ${r.id}`);
    if (verbose || !r.pass) r.checks.filter(x => !x.pass).slice(0, verbose ? 99 : 4).forEach(x => console.log(`       - ${x.name}: ${x.detail}`));
  });
  const checksAll = results.reduce((n, r) => n + r.total, 0);
  const checksOk = results.reduce((n, r) => n + r.passed, 0);
  const casesOk = results.filter(r => r.pass).length;
  const cost = results.reduce((n, r) => n + r.costUsd, 0);
  const byCheck = tally(results.flatMap(r => r.checks).filter(x => !x.skip), x => x.name.replace(/^(slide \d+: )?line .*/, '$1line').replace(/^slide \d+: /, 'slide: ').replace(/^(line|direction hidden): .*/, '$1'));
  const byClass = classTally(results);
  const skippedLive = results.reduce((n, r) => n + (r.skipped || 0), 0);
  const summary = { mode: 'live', ...(rescored ? { rescored } : {}), skipped: skippedLive, base, at: new Date().toISOString(), cases: results.length, casesPassed: casesOk, checks: checksAll, checksPassed: checksOk, casePassRate: pct(casesOk, results.length), checkPassRate: pct(checksOk, checksAll), costUsd: Number(cost.toFixed(4)) };
  console.log('');
  console.log(`Live pass rate: ${casesOk}/${results.length} cases (${summary.casePassRate}); ${checksOk}/${checksAll} checks (${summary.checkPassRate}); AI cost $${summary.costUsd}${skippedLive ? `; ${skippedLive} check(s) skipped (e.g. X links that could not be fetched)` : ''}.`);
  writeReport(opt('out') || path.join(ROOT, 'scripts/brief-eval/reports'), summary, { byCheck, byClass, results }, 'live');
  return exit(summary);
}

// ─── Helpers ───────────────────────────────────────────────────────────────
function tally(checks, keyOf) {
  const out = {};
  checks.forEach(x => { const k = keyOf(x); out[k] = out[k] || { ok: 0, all: 0 }; out[k].all += 1; if (x.pass) out[k].ok += 1; });
  Object.values(out).forEach(t => { t.rate = t.all ? t.ok / t.all : 0; });
  return out;
}
function classTally(results) {
  const out = {};
  CLASS_TAGS.forEach(tag => {
    const rs = results.filter(r => (r.classes || []).includes(tag));
    if (rs.length) out[tag] = { ok: rs.filter(r => r.pass).length, all: rs.length };
  });
  return out;
}
function pad(s, n) { return String(s).padEnd(n); }

function writeReport(dir, summary, data, mode) {
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const base = path.join(dir, `brief-eval-${mode}-${stamp}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify({ summary, ...data }, null, 2));
  const md = [];
  md.push(`# Design from a brief: ${mode} eval`, '');
  md.push(`- When: ${new Date().toISOString()}${summary.base ? `\n- Host: ${summary.base}` : ''}`);
  md.push(`- Cases passing: ${summary.casesPassed}/${summary.cases} (${summary.casePassRate})`);
  md.push(`- Checks passing: ${summary.checksPassed}/${summary.checks} (${summary.checkPassRate})`);
  if (summary.skipped) md.push(`- Checks skipped (not judged, not counted): ${summary.skipped}`);
  if (summary.costUsd != null) md.push(`- AI cost: $${summary.costUsd}`);
  md.push('');
  if (data.global) {
    md.push('## Shared contract', '', '| Check | Result |', '|---|---|');
    data.global.forEach(g => md.push(`| ${g.name} | ${g.skip ? `skipped: ${esc(g.detail)}` : g.pass ? 'pass' : `FAIL: ${esc(g.detail)}`} |`));
    md.push('');
  }
  md.push('## By check', '', '| Check | Passing |', '|---|---|');
  Object.entries(data.byCheck).sort((a, b) => a[1].rate - b[1].rate).forEach(([k, t]) => md.push(`| ${esc(k)} | ${t.ok}/${t.all} |`));
  md.push('', '## By brief class', '', '| Class | Cases passing |', '|---|---|');
  Object.entries(data.byClass).forEach(([k, t]) => md.push(`| ${k} | ${t.ok}/${t.all} |`));
  md.push('', '## Cases', '');
  data.results.forEach(r => {
    md.push(`### ${r.pass ? 'PASS' : 'FAIL'} ${r.id} (${r.passed}/${r.total})${r.path ? ` · ${r.path}` : ''}${r.costUsd ? ` · $${r.costUsd}` : ''}`);
    r.checks.filter(x => !x.pass).forEach(x => md.push(`- ${esc(x.name)}: ${esc(x.detail)}`));
    r.checks.filter(x => x.skip).forEach(x => md.push(`- skipped ${esc(x.name)}: ${esc(x.detail)}`));
    if (r.notes?.length) md.push(`- notes shown: ${r.notes.map(n => `"${esc(n)}"`).join(' ')}`);
    md.push('');
  });
  fs.writeFileSync(`${base}.md`, md.join('\n'));
  console.log(`Report: ${base}.md and .json`);
}
function esc(s) { return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '); }

function exit(summary) {
  if (flag('strict') && summary.casesPassed < summary.cases) process.exit(1);
  return undefined;
}
