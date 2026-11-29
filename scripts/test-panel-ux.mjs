#!/usr/bin/env node
// Panel layout prototypes (frameup-panel-ux.js / .css, ?panel=tabs|focus|steps):
// the pure helpers (flag, groups, views per option, roving focus, selection ->
// view) and the wiring rules: nothing loads without the flag, every CSS rule is
// scoped to html[data-panel-ux], and the adapter never touches the canvas,
// export, generate or brief code. Geometry per view: PANEL_UX=<option>
// node scripts/check-panel-spacing.mjs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = require('../frameup-panel-ux.js');

// ─── flag ────────────────────────────────────────────────────────────────
assert.equal(P.parseFlag(''), '');
assert.equal(P.parseFlag('?panel=tabs'), 'tabs');
assert.equal(P.parseFlag('?x=1&panel=FOCUS'), 'focus');
assert.equal(P.parseFlag('?panel=steps&y=2'), 'steps');
assert.equal(P.parseFlag('?panel=rail'), '');
assert.equal(P.parseFlag('?panel='), '');
assert.equal(P.parseFlag('?mypanel=tabs'), '');

// ─── groups ──────────────────────────────────────────────────────────────
assert.equal(P.groupOf('template'), 'template');
assert.equal(P.groupOf('section:content'), 'content');
assert.equal(P.groupOf('section:widgetMain'), 'content');
assert.equal(P.groupOf('section:layout'), 'style');
assert.equal(P.groupOf('section:brand'), 'style');
assert.equal(P.groupOf('section:images'), 'photo');
assert.equal(P.groupOf('photo'), 'photo');
assert.equal(P.groupOf('pool'), 'photo');

// ─── views: nothing lost (every block lands in exactly one view per option) ──
const cover = ['template', 'section:content', 'section:layout', 'section:brand', 'photo', 'pool'];
const twoPlayers = ['template', 'section:content', 'section:brand', 'section:images', 'photo', 'pool'];
const widget = ['template', 'section:widgetMain', 'section:widgetPicks'];
for (const blocks of [cover, twoPlayers, widget]) {
  for (const opt of P.OPTIONS) {
    const views = P.viewsFor(opt, blocks, 'instagram');
    const seen = views.flatMap(v => v.blocks);
    const expected = opt === 'tabs' ? blocks.filter(b => b !== 'template') : blocks; // tabs: template sits above the tabs
    assert.deepEqual([...seen].sort(), [...expected].sort(), `${opt} covers every block of ${blocks.join(',')}`);
    assert.equal(new Set(seen).size, seen.length, `${opt}: no block in two views`);
    assert.ok(views.every(v => v.blocks.length), `${opt}: no empty view`);
  }
}
assert.deepEqual(P.viewsFor('tabs', cover).map(v => v.id), ['content', 'photo', 'style']);
assert.deepEqual(P.viewsFor('tabs', widget).map(v => v.id), ['content']); // one tab: the bar hides
assert.deepEqual(P.viewsFor('steps', cover).map(v => v.id), ['template', 'text', 'photo', 'style']);
assert.deepEqual(P.viewsFor('steps', widget).map(v => v.id), ['template', 'text']);
assert.deepEqual(P.viewsFor('focus', cover).map(v => v.id), ['home', 'photo', 'layout', 'brand', 'pool']);
assert.deepEqual(P.viewsFor('focus', twoPlayers).map(v => v.id), ['home', 'photo', 'images', 'brand', 'pool']);
assert.deepEqual(P.viewsFor('focus', cover)[0].blocks, ['template', 'section:content']);
assert.equal(P.viewsFor('tabs', cover, 'youtube')[1].label, 'Photos');
assert.equal(P.viewsFor('tabs', cover, 'instagram')[1].label, 'Photo');
assert.deepEqual(P.viewsFor('nope', cover), []);

// ─── selection -> view ───────────────────────────────────────────────────
assert.equal(P.viewForBlock(P.viewsFor('tabs', cover), 'section:brand'), 'style');
assert.equal(P.viewForBlock(P.viewsFor('focus', cover), 'section:brand'), 'brand');
assert.equal(P.viewForBlock(P.viewsFor('focus', cover), 'section:content'), 'home');
assert.equal(P.viewForBlock(P.viewsFor('steps', cover), 'photo'), 'photo');
assert.equal(P.viewForBlock(P.viewsFor('steps', widget), 'photo'), '');

// ─── roving focus ────────────────────────────────────────────────────────
assert.equal(P.nextIndex(0, 'ArrowRight', 3), 1);
assert.equal(P.nextIndex(2, 'ArrowRight', 3), 0);
assert.equal(P.nextIndex(0, 'ArrowLeft', 3), 2);
assert.equal(P.nextIndex(1, 'Home', 3), 0);
assert.equal(P.nextIndex(1, 'End', 3), 2);
assert.equal(P.nextIndex(1, 'Enter', 3), -1);
assert.equal(P.nextIndex(-1, 'ArrowRight', 3), -1);

// ─── wiring ──────────────────────────────────────────────────────────────
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
assert.ok(!/<script[^>]+src="frameup-panel-ux\.js/.test(html), 'no static script tag: loads only with the flag');
assert.ok(!/<link[^>]+href="frameup-panel-ux\.css/.test(html), 'no static stylesheet: loads only with the flag');
const loader = html.match(/<script>\(function \(\) \{ var m = \/\[\?&\]panel=\(tabs\|focus\|steps\)[^<]*<\/script>/);
assert.ok(loader, 'flag loader present');
assert.ok(/if \(!m\) return;/.test(loader[0]), 'loader returns before touching the page without the flag');

const css = fs.readFileSync(path.join(root, 'frameup-panel-ux.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
for (const rule of css.split('}')) {
  const sel = rule.split('{')[0].trim();
  if (!sel || sel.startsWith('@media') || /^(from|to|\d)/.test(sel)) continue;
  const parts = []; let depth = 0, cur = '';
  for (const ch of sel) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur); cur = ''; } else cur += ch; }
  parts.push(cur);
  for (const part of parts) {
    const s = part.trim();
    if (!s || s.startsWith('@')) continue;
    assert.ok(s.startsWith('html[data-panel-ux'), 'CSS rule not scoped to the flag: ' + s);
  }
}

const js = fs.readFileSync(path.join(root, 'frameup-panel-ux.js'), 'utf8');
for (const banned of ['drawCanvas', 'render(', 'exportCanvas', 'toDataURL', 'FrameUpBrief', 'frameup-brief', 'es-generate', 'fetch(']) {
  assert.ok(!js.includes(banned), 'adapter must not touch ' + banned);
}
assert.ok(!/setStudioInspectorMode|ESSetStudioInspectorMode/.test(js), 'desktop canvas modes (body[data-studio-inspector]) untouched');
assert.ok(!/\.cloneNode\(|innerHTML\s*=\s*[^;]*studio-accordion/.test(js), 'no control is cloned or rebuilt');

console.log('test-panel-ux: ok');
