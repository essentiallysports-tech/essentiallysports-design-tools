#!/usr/bin/env node
// Editor right panel. Since 2026-12-11 the panel is one scrolling pane on every
// screen (frameup-panel-one.css, html[data-panel="one"]): the original Post type /
// Newsletter asset dropdowns, Text, Photo, Text placement, Brand, Export pinned at
// the bottom; no steps, no Content / Photos / Style tabs. The guided Steps panel
// (frameup-panel-ux.js / .css) is no longer loaded; its pure helpers are still
// checked below so the file stays usable if it is ever brought back.
// Geometry: node scripts/check-panel-spacing.mjs and scripts/check-panel-one-pane.mjs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = require('../frameup-panel-ux.js');

// ─── mode ────────────────────────────────────────────────────────────────
assert.deepEqual(P.resolveMode('', null), { mode: 'steps', store: null });
assert.deepEqual(P.resolveMode('', 'classic'), { mode: 'classic', store: null });
assert.deepEqual(P.resolveMode('', 'steps'), { mode: 'steps', store: null });
assert.deepEqual(P.resolveMode('?panel=classic', null), { mode: 'classic', store: 'classic' });
assert.deepEqual(P.resolveMode('?x=1&panel=STEPS', 'classic'), { mode: 'steps', store: 'steps' });
assert.deepEqual(P.resolveMode('?panel=tabs', 'classic'), { mode: 'classic', store: null }); // retired prototype flags are ignored
assert.deepEqual(P.resolveMode('?mypanel=classic', null), { mode: 'steps', store: null });
assert.equal(P.MODE_KEY, 'frameup.panel');

// ─── groups ──────────────────────────────────────────────────────────────
assert.equal(P.groupOf('template'), 'template');
assert.equal(P.groupOf('section:content'), 'text');
assert.equal(P.groupOf('section:widgetMain'), 'text');
assert.equal(P.groupOf('section:layout'), 'text', 'Text placement lives in the Text step');
assert.equal(P.groupOf('section:brand'), 'style');
assert.equal(P.groupOf('section:images'), 'photo');
assert.equal(P.groupOf('photo'), 'photo');
assert.equal(P.groupOf('pool'), 'photo');

// ─── steps: nothing lost (every block in exactly one step) ───────────────
const cover = ['template', 'section:content', 'section:layout', 'section:brand', 'photo', 'pool'];
const twoPlayers = ['template', 'section:content', 'section:brand', 'section:images', 'photo', 'pool'];
const widget = ['template', 'section:widgetMain', 'section:widgetPicks'];
for (const blocks of [cover, twoPlayers, widget]) {
  const steps = P.stepsFor(blocks, 'instagram');
  const seen = steps.flatMap(s => s.blocks);
  assert.deepEqual([...seen].sort(), [...blocks].sort(), 'every block of ' + blocks.join(','));
  assert.equal(new Set(seen).size, seen.length, 'no block in two steps');
  assert.ok(steps.every(s => s.blocks.length && s.title && s.intro && s.label), 'every step has blocks, a title and an instruction');
}
assert.deepEqual(P.stepsFor(cover).map(s => s.id), ['template', 'text', 'photo', 'style']);
assert.deepEqual(P.stepsFor(widget).map(s => s.id), ['template', 'text']);
assert.deepEqual(P.stepsFor(twoPlayers, 'youtube').find(s => s.id === 'photo').blocks, ['section:images', 'photo', 'pool']);
assert.equal(P.stepsFor(cover, 'youtube').find(s => s.id === 'photo').label, 'Photos');
assert.equal(P.stepsFor(cover, 'instagram').find(s => s.id === 'photo').label, 'Photo');

// ─── summaries ───────────────────────────────────────────────────────────
assert.deepEqual(P.summaryFor('template', { name: 'Cover Image', visited: true }), { complete: true, summary: 'Cover Image' });
assert.equal(P.summaryFor('template', { name: 'Cover Image' }).complete, false);
assert.deepEqual(P.summaryFor('text', { total: 1, filled: 1, lines: 2 }), { complete: true, summary: '2 lines' });
assert.equal(P.summaryFor('text', { total: 1, filled: 1, lines: 1 }).summary, '1 line');
assert.deepEqual(P.summaryFor('text', { total: 5, filled: 0 }), { complete: false, summary: 'Not started' });
assert.equal(P.summaryFor('text', { total: 5, filled: 3 }).summary, '3 of 5 filled');
assert.equal(P.summaryFor('text', { total: 5, filled: 5 }).summary, 'All filled');
assert.deepEqual(P.summaryFor('text', { total: 0 }), { complete: true, summary: 'Checked' });
assert.deepEqual(P.summaryFor('photo', { count: 0 }), { complete: false, summary: 'No photo yet' });
assert.equal(P.summaryFor('photo', { count: 1 }).summary, 'Photo added');
assert.equal(P.summaryFor('photo', { count: 2 }).summary, '2 photos added');
assert.deepEqual(P.summaryFor('style', { visited: false }), { complete: false, summary: 'Optional' });
assert.deepEqual(P.summaryFor('style', { visited: true, team: 'Bears' }), { complete: true, summary: 'Bears' });
assert.deepEqual(P.summaryFor('text', { error: true, total: 2, filled: 2 }), { complete: false, error: true, summary: 'Check this step' });

// ─── step states ─────────────────────────────────────────────────────────
assert.equal(P.stepState(1, 1, { complete: true }), 'current');
assert.equal(P.stepState(0, 2, { complete: true }), 'done');
assert.equal(P.stepState(1, 2, { complete: false }), 'skipped');
assert.equal(P.stepState(3, 1, { complete: false }), 'upcoming');
assert.equal(P.stepState(2, 0, { complete: true }), 'done'); // filled ahead of time
assert.equal(P.stepState(0, 0, { complete: true }), 'current');
assert.equal(P.stepState(2, 1, { error: true }), 'error');

// ─── selection -> step, roving focus ─────────────────────────────────────
const steps = P.stepsFor(cover);
assert.equal(P.stepForBlock(steps, 'section:brand'), 'style');
assert.equal(P.stepForBlock(steps, 'section:content'), 'text');
assert.equal(P.stepForBlock(steps, 'photo'), 'photo');
assert.equal(P.stepForBlock(P.stepsFor(widget), 'photo'), '');
assert.equal(P.nextIndex(0, 'ArrowRight', 4), 1);
assert.equal(P.nextIndex(3, 'ArrowRight', 4), 0);
assert.equal(P.nextIndex(0, 'ArrowLeft', 4), 3);
assert.equal(P.nextIndex(2, 'Home', 4), 0);
assert.equal(P.nextIndex(1, 'End', 4), 3);
assert.equal(P.nextIndex(1, 'Enter', 4), -1);

// ─── Step 1 picker groups (one picker: group tabs + cards) ────────────────
const social = ['cover', 'quote', 'long-quote', 'double-entity-quote', 'stats-single-ent', 'twitter-quote', 'ai-layout'].map(v => ({ value: v, label: v, group: '' }));
const team = [{ value: 'team-layout:a1', label: 'Week 12 hero', group: 'Team templates' }, { value: 'team-layout:b2', label: 'Derby day', group: 'Team templates' }];
const sg = P.templateGroups('instagram', [...social, ...team]);
assert.deepEqual(sg.map(g => g.id), ['covers', 'stats', 'tweets', 'team-templates', 'more'], 'Social groups, then any <optgroup> (team templates), then the rest');
assert.deepEqual(sg.map(g => g.label), ['Covers & quotes', 'Stats', 'Tweets', 'Team templates', 'More']);
assert.deepEqual(sg[0].options.map(o => o.value), ['cover', 'quote', 'long-quote', 'double-entity-quote']);
assert.deepEqual(sg.find(g => g.id === 'team-templates').options.map(o => o.value), ['team-layout:a1', 'team-layout:b2']);
assert.deepEqual(sg.find(g => g.id === 'more').options.map(o => o.value), ['ai-layout']);
const everyOption = sg.flatMap(g => g.options.map(o => o.value));
assert.equal(new Set(everyOption).size, social.length + team.length, 'every option in exactly one group (nothing lost)');
assert.equal(P.groupOfValue(sg, 'quote'), 'covers');
assert.equal(P.groupOfValue(sg, 'team-layout:b2'), 'team-templates');
assert.equal(P.groupOfValue(sg, 'nope'), 'covers', 'unknown value: first group');
const news = [
  { value: 'feature-image', label: 'Feature Image', group: 'Feature images' },
  { value: 'ig-two-photo-split', label: 'Two Photo Split FI', group: 'Infographic FIs' },
  { value: 'widgets', label: 'Desktop News Layout', group: 'HTML widgets' },
];
assert.deepEqual(P.templateGroups('newsletter', news).map(g => g.id), ['feature-images', 'infographic-fis', 'html-widgets'], 'Newsletter: the dropdown optgroups');
assert.deepEqual(P.templateGroups('newsletter', [{ value: 'a', label: 'A', group: '' }]).map(g => g.label), ['Templates'], 'no groups at all: one "Templates" group');

const slide = P.templateGroups('instagram', [{ value: 'ai-layout', label: 'AI layout · Derby day', group: 'On this slide' }, ...social.filter(o => o.value !== 'ai-layout'), ...team]);
assert.ok(slide.some(g => g.id === 'on-this-slide' && g.options[0].value === 'ai-layout'), 'the AI layout on the slide gets its own group (renderPicker puts it first)');
assert.ok(!slide.some(g => g.id === 'more'), 'no "More" once the blank AI Layout option is gone');

// ─── no text fields: photo controls join the Photo step, otherwise "Settings" ─
const collage = P.stepsFor(['template', 'section:content', 'photo', 'pool'], 'newsletter');
const merged = P.refineSteps(collage, { textFields: 0, textHasPhotos: true });
assert.deepEqual(merged.map(st => st.id), ['template', 'photo'], 'a photo collage has no Text step');
assert.deepEqual(merged.find(st => st.id === 'photo').blocks, ['section:content', 'photo', 'pool'], 'its photo controls lead the Photo step');
const empty = P.refineSteps(P.stepsFor(['template', 'section:content'], 'instagram'), { textFields: 0, textHasPhotos: false });
assert.equal(empty.find(st => st.id === 'text').label, 'Settings');
assert.ok(/no text to type/i.test(empty.find(st => st.id === 'text').intro), 'explains instead of "Write the text"');
assert.deepEqual(P.refineSteps(collage, { textFields: 2 }), collage, 'templates with text fields are unchanged');
assert.ok(!/Nothing to type/.test(JSON.stringify(P.summaryFor('text', { total: 0 }))), 'no "Nothing to type"');

// ─── wiring: one pane ────────────────────────────────────────────────────
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const head = html.slice(0, html.indexOf('</head>'));
assert.ok(!/frameup-panel-ux\.(css|js)/.test(html), 'the Steps panel is not loaded');
assert.ok(!/data-panel-ux/.test(html), 'nothing sets html[data-panel-ux]');
assert.ok(/setAttribute\('data-panel', 'one'\)/.test(head), 'one-pane mode set in <head> before first paint');
assert.ok(/localStorage\.removeItem\('frameup\.panel'\)/.test(head), 'the old Steps / classic choice is cleared');
assert.ok(/<link rel="stylesheet" href="frameup-panel-one\.css\?v=[^"]+">/.test(head), 'one-pane CSS in <head>');
assert.ok(head.indexOf('frameup-panel-one.css') > head.indexOf('editor-polish.css'), 'one-pane CSS loads after editor-polish.css');
assert.ok(/const studioOnePane = document\.documentElement\.dataset\.panel === 'one'/.test(html), 'the panel code knows the one-pane mode');
assert.ok(/if \(studioDesktopTabs\.matches\) \{\n\s+const target = nextMode === 'ai'/.test(html), 'desktop: one long list; phones keep their bottom-bar sheets');
assert.ok(/STUDIO_SECTIONS_START_CLOSED = new Set\(\['layout', 'brand'\]\)/.test(html), 'Text placement and Brand start folded');
for (const id of ['instagram-post-type-select', 'newsletter-asset-select', 'newsletter-brand-select', 'youtube-variation-select', 'reels-format-select']) {
  assert.ok(html.includes('id="' + id + '"'), 'the original dropdown is still in the page: ' + id);
}

const css = fs.readFileSync(path.join(root, 'frameup-panel-one.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
assert.ok(/^\s*@media \(min-width: 901px\) \{/.test(css), 'desktop only: phones and tablets keep their sheets');
const flat = css.replace(/@media[^{]*\{/g, '');
for (const rule of flat.split('}')) {
  const sel = rule.split('{')[0].trim();
  if (!sel) continue;
  const parts = []; let depth = 0, cur = '';
  for (const ch of sel) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur); cur = ''; } else cur += ch; }
  parts.push(cur);
  for (const part of parts.map(x => x.trim()).filter(Boolean)) {
    assert.ok(/^html\[data-panel="one"\]/.test(part), 'CSS rule not scoped to the one-pane panel: ' + part);
  }
}
assert.ok(/\.studio-inspector-tabs \{ display: none !important; \}/.test(css), 'no tab bar');
assert.ok(/\.studio-export-section \{[^}]*position: sticky !important;[^}]*bottom: 0 !important;/.test(css), 'Export pinned to the bottom');
assert.ok(/prefers-reduced-motion: reduce/.test(css), 'reduced motion respected');
assert.ok(!/#[0-9a-f]{3,8}\b/i.test(css), 'tokens only, no hard-coded colours');
const order = name => Number((css.match(new RegExp(name.replace(/[[\]"=.]/g, m => '\\' + m) + ' \\{ order: (\\d+); \\}')) || [])[1]);
assert.ok(order('.studio-primary-controls') < order('.studio-accordion-section'), 'Template first');
assert.ok(order('.studio-accordion-section') < order('[data-studio-accordion-section="images"]'), 'Text before Photo');
assert.ok(order('.studio-ai-section') < order('[data-studio-accordion-section="layout"]'), 'Photo before Text placement');
assert.ok(order('[data-studio-accordion-section="layout"]') < order('[data-studio-accordion-section="brand"]'), 'Text placement before Brand');
assert.ok(order('[data-studio-accordion-section="brand"]') < order('.studio-export-section'), 'Export last');

const tours = fs.readFileSync(path.join(root, 'tours/tours.js'), 'utf8');
assert.ok(!/pux-stepper/.test(tours), 'the tour no longer points at the Steps bar');

console.log('test-panel-ux: ok');
