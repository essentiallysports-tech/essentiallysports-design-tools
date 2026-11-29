#!/usr/bin/env node
// Design lint (site-polish, 2026-11-30): keeps page CSS from drifting off the
// ES design system (design-tokens.css, es-ui.css, the UI Library).
//
// Scans every UI stylesheet (*.css, ai-page/*.css) and every page's inline
// <style> blocks and style="" attributes, and counts per file:
//   colour     hex / rgb() / hsl() literals outside design-tokens.css token
//              definitions (rgb(var(--…)) is a token and is fine)
//   font       font families other than the ES ones (Roboto, Roboto Condensed,
//              Acumin inside artwork) or var(--es-font-*)
//   radius     border-radius values off the ES scale: var(--es-radius-*), 0,
//              1-4px hairline corners, 6 / 8 / 12px (chip / control /
//              container), 50%, 999px pills, inherit
//   important  !important declarations
//
// Old drift is baselined in scripts/design-lint-baseline.json; the check fails
// only when a count goes UP (or a new file starts with drift). When you clean
// a file up, lower its baseline with:
//   node scripts/check-design-lint.mjs --update
// Run: node scripts/check-design-lint.mjs        (no network, no browser)
//   DESIGN_LINT_VERBOSE=1   list every finding in files that went up
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = path.join(ROOT, 'scripts/design-lint-baseline.json');
const UPDATE = process.argv.includes('--update');
const VERBOSE = process.env.DESIGN_LINT_VERBOSE === '1';

const list = dir => fs.readdirSync(path.join(ROOT, dir)).map(f => path.posix.join(dir, f));
const FILES = [...list('.'), ...list('ai-page'), ...list('tours')]
  .map(f => f.replace(/^\.\//, ''))
  .filter(f => /\.(css|html)$/.test(f) && fs.statSync(path.join(ROOT, f)).isFile())
  .sort();

const OK_FONT = /^(?:"?roboto"?|"?roboto condensed"?|"?acumin[\w -]*"?|sans-serif|inherit|initial|unset|revert)$/i;
const BAD_FONT_IN_SHORTHAND = /(?:^|[\s,"'])(?:system-ui|-apple-system|blinkmacsystemfont|segoe ui|helvetica|arial|inter|georgia|times(?: new roman)?|monospace|ui-monospace|sfmono-regular|menlo|consolas|courier(?: new)?|sf pro[\w ]*|(?<!-)serif|cursive|fantasy)(?=$|[\s,"'])/i;
// Custom properties defined anywhere in the scanned files: a font-family of
// var(--x) is fine when every definition of --x is an ES font list.
const DEFS = new Map();
const OK_RADIUS_PART = /^(?:0|0px|[1-4]px|6px|8px|12px|50%|100%|999px|9999px|99px|inherit|initial|unset|var\(--es-radius-[\w-]+(?:,\s*[\w.%]+)?\))$/;
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\((?![^)]*var\()/g;

// Split a radius value into parts, keeping var(...) together.
function radiusParts(v) {
  const parts = [];
  let depth = 0, cur = '';
  for (const ch of v) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if ((ch === ' ' || ch === '/') && depth === 0) { if (cur) parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) parts.push(cur);
  return parts;
}

function fontFamilies(v) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of v) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map(s => s.replace(/'/g, '"'));
}

// declarations: [{ prop, value, line }]
function declarations(css, offsetLine = 0) {
  const out = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
  // Drop @font-face blocks: their font-family names a face, not a choice.
  const noFace = clean.replace(/@font-face\s*\{[^}]*\}/g, m => m.replace(/[^\n]/g, ' '));
  const re = /(^|[{;\s])(--[\w-]+|[a-z-]+)\s*:\s*([^;{}]+?)(?=;|}|$)/gm;
  let m;
  while ((m = re.exec(noFace))) {
    const line = offsetLine + noFace.slice(0, m.index).split('\n').length;
    out.push({ prop: m[2].toLowerCase(), value: m[3].trim(), line });
  }
  return out;
}

function fontOk(value, seen = new Set()) {
  return fontFamilies(value).every(f => {
    const v = f.match(/^var\((--[\w-]+)(?:,\s*(.+))?\)$/);
    if (!v) return OK_FONT.test(f);
    const defs = DEFS.get(v[1]);
    if (!defs || seen.has(v[1])) return v[2] ? fontOk(v[2], seen) : v[1].startsWith('--es-');
    seen.add(v[1]);
    return defs.every(d => fontOk(d, seen)) && (!v[2] || fontOk(v[2], seen));
  });
}

function lintDecls(decls, file) {
  const found = { colour: [], font: [], radius: [], important: [] };
  for (const d of decls) {
    const value = d.value.replace(/\s*!important\s*$/i, '');
    if (/!important/i.test(d.value)) found.important.push(d);
    const isTokenDef = d.prop.startsWith('--') && file === 'design-tokens.css';
    if (!isTokenDef) {
      // Skip url(...) payloads (data URIs carry their own colours).
      const v = value.replace(/url\([^)]*\)/g, '');
      const hits = v.match(COLOUR);
      if (hits) hits.forEach(() => found.colour.push(d));
    }
    if (d.prop === 'font-family') {
      if (!fontOk(value)) found.font.push(d);
    } else if (d.prop === 'font' && BAD_FONT_IN_SHORTHAND.test(value.replace(/var\([^)]*\)/g, ''))) {
      found.font.push(d);
    }
    if (/^border(?:-(?:top|bottom)-(?:left|right))?-radius$|^border-(?:start|end)-(?:start|end)-radius$/.test(d.prop)) {
      if (radiusParts(value).some(p => !OK_RADIUS_PART.test(p))) found.radius.push(d);
    }
  }
  return found;
}

function fileDecls(file) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  if (file.endsWith('.css')) return declarations(text);
  const decls = [];
  for (const m of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
    const line = text.slice(0, m.index).split('\n').length - 1;
    decls.push(...declarations(m[1], line));
  }
  for (const m of text.matchAll(/\sstyle="([^"]*)"/g)) {
    const line = text.slice(0, m.index).split('\n').length - 1;
    decls.push(...declarations(m[1], line));
  }
  return decls;
}

const KINDS = ['colour', 'font', 'radius', 'important'];
const counts = {};
const details = {};
const ALL = new Map(FILES.map(f => [f, fileDecls(f)]));
// Only font-ish custom properties feed the font check.
for (const decls of ALL.values()) for (const d of decls) {
  if (!d.prop.startsWith('--') || !/font|type|display|body|heading|condensed|family/.test(d.prop)) continue;
  if (/^\d|px|em\b|^\.|^var\(--es-type-[\w-]+-(?:size|line|weight|tracking)/.test(d.value)) continue;
  if (!DEFS.has(d.prop)) DEFS.set(d.prop, []);
  DEFS.get(d.prop).push(d.value.replace(/\s*!important\s*$/i, ''));
}
for (const f of FILES) {
  const r = lintDecls(ALL.get(f), f);
  const c = Object.fromEntries(KINDS.map(k => [k, r[k].length]));
  if (KINDS.some(k => c[k])) { counts[f] = c; details[f] = r; }
}

if (UPDATE) {
  fs.writeFileSync(BASELINE, JSON.stringify(counts, null, 1) + '\n');
  const tot = k => Object.values(counts).reduce((s, c) => s + c[k], 0);
  console.log(`design lint: baseline written (${Object.keys(counts).length} files; ${KINDS.map(k => `${k} ${tot(k)}`).join(', ')})`);
  process.exit(0);
}

const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
const problems = [];
const lower = [];
for (const f of new Set([...Object.keys(counts), ...Object.keys(base)])) {
  const now = counts[f] || { colour: 0, font: 0, radius: 0, important: 0 };
  const was = base[f] || { colour: 0, font: 0, radius: 0, important: 0 };
  for (const k of KINDS) {
    if (now[k] > was[k]) {
      problems.push(`${f}: ${k} ${was[k]} -> ${now[k]}`);
      if (VERBOSE) details[f][k].forEach(d => problems.push(`    line ${d.line}: ${d.prop}: ${d.value}`));
    } else if (now[k] < was[k]) lower.push(`${f} ${k} ${was[k]} -> ${now[k]}`);
  }
}
const tot = (o, k) => Object.values(o).reduce((s, c) => s + (c[k] || 0), 0);
console.log(`design lint: ${FILES.length} files; ${KINDS.map(k => `${k} ${tot(counts, k)} (baseline ${tot(base, k)})`).join(', ')}`);
if (lower.length) console.log(`  lower than baseline (run with --update to lock in): ${lower.length} counts`);
if (problems.length) {
  console.error('design lint FAILED: new off-system values (use the ES tokens in design-tokens.css):');
  problems.forEach(p => console.error('  ' + p));
  if (!VERBOSE) console.error('  (DESIGN_LINT_VERBOSE=1 lists each line)');
  process.exit(1);
}
console.log('design lint ok');
