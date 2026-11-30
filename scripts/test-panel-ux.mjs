#!/usr/bin/env node
// Guided right panel (frameup-panel-ux.js / .css, "Steps", the desktop default;
// ?panel=classic for the long panel): the pure helpers (mode, groups, steps per
// template, summaries, step states, roving focus, selection -> step, template
// quick picks) and the wiring rules: the head loader resolves the mode before
// first paint, every CSS rule is scoped to html[data-panel-ux="steps"], and the
// adapter never touches the canvas, export, generate or brief code.
// Geometry per step: node scripts/check-panel-spacing.mjs (Steps is the default).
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

// ─── wiring ──────────────────────────────────────────────────────────────
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const head = html.slice(0, html.indexOf('</head>'));
assert.ok(/<link rel="stylesheet" href="frameup-panel-ux\.css\?v=[^"]+">/.test(head), 'Steps CSS in <head> (no flash)');
assert.ok(/setAttribute\('data-panel-ux', 'steps'\)/.test(head), 'mode resolved in <head> before first paint');
assert.ok(/localStorage\.getItem\('frameup\.panel'\) === 'classic'/.test(head), 'classic choice remembered');
assert.ok(/\[\?&\]panel=\(steps\|classic\)/.test(head), '?panel=steps|classic flag');
assert.ok(/<script src="frameup-panel-ux\.js\?v=[^"]+" defer><\/script>/.test(html), 'deferred adapter');
assert.ok(html.indexOf('frameup-panel-ux.js') > html.indexOf('frameup-inspector.js'), 'adapter after the inspector');

const css = fs.readFileSync(path.join(root, 'frameup-panel-ux.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const flat = css.replace(/@keyframes[^{]*\{[^{}]*(\{[^}]*\}[^{}]*)*\}/g, '').replace(/@media[^{]*\{/g, '');
for (const rule of flat.split('}')) {
  const sel = rule.split('{')[0].trim();
  if (!sel) continue;
  const parts = []; let depth = 0, cur = '';
  for (const ch of sel) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur); cur = ''; } else cur += ch; }
  parts.push(cur);
  for (const part of parts.map(x => x.trim()).filter(Boolean)) {
    assert.ok(/^html\[data-(theme="dark"\]\[data-)?panel-ux="steps"\]/.test(part), 'CSS rule not scoped to Steps: ' + part);
  }
}
assert.ok(/prefers-reduced-motion: reduce/.test(css), 'reduced motion respected');

const js = fs.readFileSync(path.join(root, 'frameup-panel-ux.js'), 'utf8');
for (const banned of ['drawCanvas', 'render(', 'exportCanvas', 'toDataURL', 'FrameUpBrief', 'frameup-brief', 'es-generate', 'fetch(']) {
  assert.ok(!js.includes(banned), 'adapter must not touch ' + banned);
}
assert.ok(!/setStudioInspectorMode|ESSetStudioInspectorMode/.test(js), 'desktop canvas modes (body[data-studio-inspector]) untouched');
assert.ok(!/\.cloneNode\(/.test(js), 'no control is cloned');

assert.ok(!/What you.ll make|pux-make/.test(js), 'no "What you\'ll make" card (the stepper already lists the steps)');
assert.ok(!/Browse all/.test(js), 'one "See all templates" entry only');
assert.ok(/See all templates/.test(js) && /role="tablist" aria-label="Template groups"/.test(js), 'group tabs + one See all templates entry');
assert.ok(/:is\(#post-type-control, #newsletter-asset-card\) \{ display: none; \}/.test(fs.readFileSync(path.join(root, 'frameup-panel-ux.css'), 'utf8')), 'the dropdown is hidden in Steps (kept as the data source)');

console.log('test-panel-ux: ok');
