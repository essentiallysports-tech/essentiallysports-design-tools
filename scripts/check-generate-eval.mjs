#!/usr/bin/env node
// Release-suite hook for the Generate eval (scripts/eval-generate.mjs, mocked:
// no network, no AI, $0). NON-BLOCKING by default: it prints the pass rates
// and the top failure causes and exits 0 whatever they are. It exits 1 only
// when the eval itself is broken: the prompt suite is malformed, the grader
// crashes, or the mocked run tried to reach the network.
//
// Make it blocking (either or both):
//   EVAL_GENERATE_BLOCKING=1   fail on any check that passed in
//                              scripts/fixtures/generate-eval/baseline.json and fails now
//   EVAL_GENERATE_MIN_PASS=0.8 fail when fewer than 80% of cases pass every check
// After an intended improvement, refresh the baseline:
//   node scripts/eval-generate.mjs --write-baseline
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];

// 1. The prompt suite is well formed.
const suite = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/generate-eval/prompts.json'), 'utf8'));
const known = new Set(['*', ...Object.values(suite.families).flat()]);
const ids = new Set();
suite.cases.forEach(c => {
  if (!c.id || ids.has(c.id)) problems.push(`case id missing or repeated: ${c.id}`);
  ids.add(c.id);
  if (!suite.families[c.family]) problems.push(`${c.id}: unknown family ${c.family}`);
  if (!String(c.brief || '').trim()) problems.push(`${c.id}: empty brief`);
  const lists = [c.expect?.templates, c.expect?.generate].filter(Boolean);
  if (!c.expect?.templates?.length) problems.push(`${c.id}: expect.templates is empty`);
  lists.flat().forEach(t => { if (!known.has(t)) problems.push(`${c.id}: unknown template ${t}`); });
  if (c.expect?.count != null && !(c.expect.count >= 3 && c.expect.count <= 10)) problems.push(`${c.id}: expect.count must be 3-10 (the ranking templates' limit)`);
  if (typeof c.expect?.research !== 'boolean') problems.push(`${c.id}: expect.research must be true or false`);
  if (c.expect?.research && !c.facts?.keys?.length) problems.push(`${c.id}: research cases need facts.keys`);
});
if (suite.cases.length < 80) problems.push(`the suite has ${suite.cases.length} cases; keep 80+`);

// 2. The mocked eval runs (and, when asked, does not regress).
const jsonPath = path.join(os.tmpdir(), `frameup-check-generate-eval-${process.pid}.json`);
const args = ['scripts/eval-generate.mjs', '--quiet', '--json', jsonPath];
// Blocking by default since the GENERATE-IQ fix (107/107). EVAL_GENERATE_BLOCKING=0 reports only.
const blocking = !/^(0|false|no)$/i.test(process.env.EVAL_GENERATE_BLOCKING || '1');
if (blocking) args.push('--no-regress');
if (process.env.EVAL_GENERATE_MIN_PASS) args.push('--min-pass', process.env.EVAL_GENERATE_MIN_PASS);
const run = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: 5 * 60 * 1000 });
const output = `${run.stdout || ''}${run.stderr || ''}`.split('\n').filter(line => !/"event":"ai-guard-warning"/.test(line)).join('\n');
console.log(output.trim());
let report = null;
try { report = JSON.parse(fs.readFileSync(jsonPath, 'utf8')); fs.unlinkSync(jsonPath); } catch (error) { problems.push(`the eval wrote no report (exit ${run.status}): ${String(run.error?.message || '').slice(0, 120)}`); }
if (report) {
  if (report.results.length !== suite.cases.length) problems.push(`graded ${report.results.length} of ${suite.cases.length} cases`);
  if (report.blockedNetwork?.length) problems.push(`the mocked run tried the network: ${report.blockedNetwork.slice(0, 3).join(', ')}`);
}
const gateFailed = (blocking || process.env.EVAL_GENERATE_MIN_PASS) && run.status === 1 && report;

if (problems.length) {
  console.log(`\ncheck-generate-eval: the eval is broken:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
if (gateFailed) {
  console.log('\ncheck-generate-eval: BLOCKING mode and the gate failed (see above).');
  process.exit(1);
}
console.log(blocking || process.env.EVAL_GENERATE_MIN_PASS
  ? '\ncheck-generate-eval: BLOCKING mode, gate passed.'
  : '\ncheck-generate-eval: report only (non-blocking). Blocking: EVAL_GENERATE_BLOCKING=1 and/or EVAL_GENERATE_MIN_PASS=0.8.');
