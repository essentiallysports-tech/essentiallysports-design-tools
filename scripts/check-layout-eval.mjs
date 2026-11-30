// Layout AI eval (mocked, no network): every case in
// scripts/fixtures/layout-eval/cases.json through _layout-ai.js design().
// Checks per case:
//   layout.shape      the data shape is read right (bullets, ranked, timeline...)
//   layout.structure  both layouts use structures that fit that shape, and differ
//   layout.valid      both pass the ES checks (fonts, colours, zones, balance, type size)
//   layout.verbatim   every headline / bullet / step / quote / row name / metric is on
//                     the design exactly as written, none dropped
//   layout.numbers    every digit comes from the brief or the research
//   layout.guard      a "lazy model" reply (retyped text, an invented number, words in
//                     the logo corner) never reaches the page: repaired or replaced
//   layout.free       free mode still gives two layouts, with no AI call
// Run: node scripts/check-layout-eval.mjs   (exit 1 on any failure)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const L = require('../frameup-layout-ai-core.js');
const AI = require('../netlify/functions/_layout-ai.js');
const CORE = require('../frameup-brief-core.js');
const { cases } = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/layout-eval/cases.json'), 'utf8'));

const score = {};
const fails = [];
const mark = (check, ok, what) => { score[check] = score[check] || [0, 0]; score[check][1] += 1; if (ok) score[check][0] += 1; else fails.push(`${check}: ${what}`); };
const structureOf = ask => (String(ask).match(/## Your structure: ([a-z-]+)/) || [])[1];

for (const c of cases) {
  const photos = (c.photos || []).map((title, i) => ({ url: `https://img.test/${c.id}-${i}.jpg`, title, verified: true }));
  const rows = c.rowPhotos && c.research?.items ? c.research.items.map((it, i) => ({ rank: String(it.rank), name: it.name, team: it.team, value: it.value, photo: `https://img.test/${c.id}-r${i}.jpg` })) : null;
  const data = L.dataFrom({ brief: c.brief, ask: CORE.readAsk(c.brief), research: c.research || null, rows, subject: c.subject || '', photos });
  const args = { brief: c.brief, research: c.research || null, rows, photos, subject: c.subject || '' };
  const good = async ({ messages }) => ({ text: JSON.stringify(L.fallbackSpec(structureOf([].concat(messages[0].content || '').map(x => (typeof x === 'string' ? x : x?.text || '')).join('\n')), data)), cost: 0 });
  const out = await AI.design({ ...args, deps: { aiCall: good } });
  mark('layout.shape', out.data.shape === c.expect.shape, `${c.id}: ${out.data.shape} (want ${c.expect.shape})`);
  const structs = out.layouts.map(l => l.structure);
  mark('layout.structure', structs.length === 2 && structs[0] !== structs[1] && structs.every(s => c.expect.structures.includes(s)), `${c.id}: ${structs}`);
  for (const l of out.layouts) {
    const v = L.validate(JSON.parse(JSON.stringify(l.scene)), out.dataModel);
    mark('layout.valid', v.ok, `${c.id}/${l.structure}: ${v.errors.map(e => e.msg).slice(0, 2)}`);
    const need = L.requiredSlots(out.dataModel).filter(n => !n.soft);
    const texts = l.scene.layers.filter(x => x.text).map(x => L.norm(x.text));
    const missing = need.filter(n => !texts.includes(L.norm(n.text)));
    mark('layout.verbatim', !missing.length, `${c.id}/${l.structure}: missing ${missing.map(m => m.slot)}`);
    const facts = new Set(out.dataModel.facts.flatMap(f => L.digitsIn(f.text)));
    const stray = l.scene.layers.filter(x => !x.ordinal && (x.text || x.value)).flatMap(x => L.digitsIn(x.type === 'number' ? `${x.value} ${x.label || ''}` : x.text)).filter(dg => !facts.has(dg));
    mark('layout.numbers', !stray.length, `${c.id}/${l.structure}: ${stray}`);
  }
  // A lazy model: retypes the first user text, adds an invented number and a corner label.
  const lazy = async ({ messages, feature }) => {
    const spec = L.fallbackSpec(structureOf([].concat(messages[0].content || '').map(x => (typeof x === 'string' ? x : x?.text || '')).join('\n')), data);
    if (feature === 'brief-design-layout') {
      const first = spec.layers.find(x => x.bind && /^(headline|bullets|timeline|quotes|rows)/.test(x.bind)) || spec.layers.find(x => x.type === 'repeat');
      if (first?.bind) { delete first.bind; first.text = 'A SHORTER VERSION OF YOUR WORDS'; }
      spec.layers.push({ type: 'text', role: 'kicker', text: 'TOP 99', x: 900, y: 60, w: 120, h: 60, font: 'display', size: 40, color: '$ink' });
    }
    return { text: JSON.stringify(spec), cost: 0 };
  };
  const guarded = await AI.design({ ...args, deps: { aiCall: lazy } });
  const leaked = guarded.layouts.some(l => l.scene.layers.some(x => /A SHORTER VERSION|TOP 99/.test(x.text || '')));
  mark('layout.guard', !leaked && guarded.layouts.length === 2 && guarded.layouts.every(l => l.repaired || l.source !== 'ai'), `${c.id}: leaked ${leaked}, ${guarded.layouts.map(l => `${l.source}${l.repaired ? '+repair' : ''}`)}`);
  let called = 0;
  const free = await AI.design({ ...args, free: true, deps: { aiCall: async () => { called += 1; return { text: '{}' }; } } });
  mark('layout.free', free.layouts.length === 2 && !called, `${c.id}: ${free.layouts.length} layouts, ${called} AI calls`);
}

const rows = Object.entries(score).map(([k, [a, b]]) => `  ${k.padEnd(18)} ${a}/${b}`);
console.log(`layout eval: ${cases.length} cases\n${rows.join('\n')}`);
if (fails.length) { console.log(fails.map(f => `  FAIL ${f}`).join('\n')); process.exit(1); }
