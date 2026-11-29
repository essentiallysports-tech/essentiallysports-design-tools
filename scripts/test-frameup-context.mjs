// The FrameUp context pack (netlify/functions/_frameup-context.js) stays in step with the code:
//   1. every template in code (frameup-brief-core.js TEMPLATES, es-generate.js TEMPLATES,
//      frameup-spec.js SUPPORTED, es-guidelines.js TEMPLATES, the editor dropdowns in
//      index.html) is in the pack with "when to use" guidance, and the pack has no
//      template the code doesn't
//   2. Generate's field limits are the code's own (es-generate.js shape)
//   3. the sidebar tools match app-shell.js NAV
//   4. slices: per feature, per workspace, explicit sections
//   5. deterministic text (cacheable), systemBlocks puts the pack first with cache_control
//   6. every section builds in Node (no silent empty section)
// No AI, no network.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const fnDir = path.resolve('netlify/functions');
process.env.AI_GATEWAY_API_KEY = '';
console.warn = () => {};
const C = require(path.join(fnDir, '_frameup-context.js'));
const core = require(path.resolve('frameup-brief-core.js'));
const gen = require(path.join(fnDir, 'es-generate.js')).briefKit;
const guide = require(path.resolve('es-guidelines.js'));

const catalog = C.templateCatalog();
const key = t => `${t.workspace}/${t.id}`;
const inPack = new Set(catalog.map(key));

// ── 1. Templates: code <-> pack ────────────────────────────────────────────
{
  const fromCode = new Set();
  for (const [ws, list] of Object.entries(core.TEMPLATES)) for (const id of Object.keys(list)) fromCode.add(`${ws}/${id}`);
  for (const id of Object.keys(gen.TEMPLATES)) fromCode.add(`instagram/${id}`);
  const spec = readFileSync('frameup-spec.js', 'utf8').match(/const SUPPORTED = \[([^\]]+)\]/);
  assert.ok(spec, 'frameup-spec.js SUPPORTED is readable');
  for (const m of spec[1].matchAll(/'([a-z0-9-]+)'/g)) fromCode.add(`instagram/${m[1]}`);
  for (const id of guide.TEMPLATES) fromCode.add(`instagram/${id}`);
  // The editor dropdowns (index.html renderers).
  const html = readFileSync('index.html', 'utf8');
  const selects = { 'instagram-post-type-select': 'instagram', 'newsletter-asset-select': 'newsletter', 'youtube-variation-select': 'youtube', 'reels-format-select': 'reels' };
  for (const [id, ws] of Object.entries(selects)) {
    const block = html.match(new RegExp(`<select id="${id}"[\\s\\S]*?</select>`));
    assert.ok(block, `index.html has #${id}`);
    const values = [...block[0].matchAll(/<option value="([a-z0-9-]+)"/g)].map(m => m[1]);
    assert.ok(values.length >= 3, `#${id} lists its templates`);
    values.forEach(v => fromCode.add(`${ws}/${v}`));
  }
  const missing = [...fromCode].filter(k => !inPack.has(k));
  assert.deepEqual(missing, [], `every template in code is in the context pack: add it to frameup-brief-core.js or EDITOR_ONLY, and to GUIDE (${missing.join(', ')})`);
  const extra = [...inPack].filter(k => !fromCode.has(k));
  assert.deepEqual(extra, [], `the pack lists no template the code doesn't have (${extra.join(', ')})`);
  const guideKeys = Object.keys(C.GUIDE);
  assert.deepEqual(guideKeys.filter(k => !inPack.has(k)), [], 'GUIDE has no entry for a template that is gone');
  assert.deepEqual([...inPack].filter(k => !C.GUIDE[k]), [], 'every template has "when to use" guidance in GUIDE');
  for (const t of catalog) {
    assert.ok(t.label, `${key(t)}: label`);
    assert.ok(t.when, `${key(t)}: when to use`);
    if (t.ai) {
      assert.ok(t.fields, `${key(t)}: field limits`);
      assert.ok(t.example, `${key(t)}: an example brief`);
    }
  }
}

// ── 2. Field limits come from the code ─────────────────────────────────────
{
  for (const [id, t] of Object.entries(gen.TEMPLATES)) {
    const entry = catalog.find(c => c.workspace === 'instagram' && c.id === id);
    assert.equal(entry.fields, t.shape, `instagram/${id}: Generate's own field shape`);
    assert.equal(entry.use, t.use, `instagram/${id}: Generate's own description`);
  }
  for (const [ws, list] of Object.entries(core.TEMPLATES)) {
    for (const [id, t] of Object.entries(list)) {
      if (t.shape && !(ws === 'instagram' && gen.TEMPLATES[id])) assert.equal(catalog.find(c => c.workspace === ws && c.id === id).fields, t.shape, `${ws}/${id}: brief-core shape`);
      assert.equal(catalog.find(c => c.workspace === ws && c.id === id).photo, Boolean(t.photo), `${ws}/${id}: photo need`);
    }
  }
  const text = C.fullContext().text;
  for (const t of catalog) {
    assert.ok(text.includes(`- ${t.id}: ${t.label}`), `${key(t)} is in the pack text`);
  }
  assert.match(text, /Never a Cover/, 'the list rule (2026-11-28 incident) is in the pack');
}

// ── 3. Tools match the sidebar ─────────────────────────────────────────────
{
  const shell = readFileSync('app-shell.js', 'utf8');
  const navBlock = shell.slice(shell.indexOf('const NAV = ['), shell.indexOf('];', shell.indexOf('const NAV = [')));
  const nav = [...navBlock.matchAll(/\{ id: '([a-z0-9-]+)', label: (['"])(.+?)\2([^}]*)\}/g)].filter(m => !/sidebar: false/.test(m[4])).map(m => ({ id: m[1], label: m[3] }));
  assert.ok(nav.length >= 10, 'app-shell.js NAV is readable');
  const skip = new Set(['frames', 'how']); // Home and the guide page are not tools
  for (const item of nav.filter(n => !skip.has(n.id))) {
    const tool = C.TOOLS.find(t => t.id === item.id);
    assert.ok(tool, `sidebar tool "${item.label}" (${item.id}) is in TOOLS`);
    assert.equal(tool.label, item.label, `${item.id}: same label as the sidebar`);
  }
  for (const tool of C.TOOLS) assert.ok(nav.some(n => n.id === tool.id), `TOOLS "${tool.id}" is still in the sidebar`);
}

// ── 4. Slices ──────────────────────────────────────────────────────────────
{
  const brief = C.contextFor('brief-design');
  assert.ok(brief.sections.includes('templates') && brief.sections.includes('brand'));
  assert.match(brief.text, /Newsletter templates/, 'the brief box sees every editor');
  assert.match(brief.text, /YouTube templates/);
  const news = C.contextFor('brief-design', { workspace: 'newsletter' });
  assert.match(news.text, /Newsletter templates/);
  assert.doesNotMatch(news.text, /Social Media templates/, 'workspace narrows the templates');
  const generate = C.contextFor('generate-director');
  assert.equal(generate.workspace, 'instagram', 'Generate writes Social Media');
  assert.doesNotMatch(generate.text, /YouTube templates/);
  assert.ok(C.contextFor('reels-director').sections.includes('reels'));
  assert.ok(!C.contextFor('reels-director').sections.includes('templates'), 'reels do not carry the post templates');
  assert.ok(C.contextFor('merch-concepts').sections.includes('merch'));
  assert.ok(C.contextFor('video-ads-copy').sections.includes('videoAds'));
  assert.deepEqual(C.contextFor('anything-else').sections, ['product', 'tools', 'voice', 'ai'], 'unknown features get the basics');
  assert.deepEqual(C.contextFor('generate', { sections: ['voice', 'product', 'nope'] }).sections, ['product', 'voice'], 'explicit sections, canonical order');
  const full = C.fullContext();
  assert.deepEqual(full.sections, C.SECTION_IDS);
  assert.ok(full.chars > brief.chars);
  // Every feature routed to a text tier gets more than the default basics when it has a group.
  const gw = require(path.join(fnDir, '_ai-gateway.js'));
  for (const route of gw.FEATURE_ROUTES.filter(r => gw.TEXT_TIERS.includes(r.tier))) {
    const ctx = C.contextFor(route.feature);
    assert.ok(ctx.chars > 1000, `${route.feature}: a context slice`);
  }
}

// ── 5. Cacheable ───────────────────────────────────────────────────────────
{
  const a = C.contextFor('brief-design');
  C._resetCache();
  const b = C.contextFor('brief-design');
  assert.equal(a.text, b.text, 'byte-identical across builds');
  assert.equal(a.version, b.version);
  assert.doesNotMatch(C.fullContext().text, /\b20\d\d-\d\d-\d\dT|\bundefined\b|\[object Object\]|\bNaN\b/, 'no timestamps or broken values in the pack');
  const { blocks, context } = C.systemBlocks('brief-design', 'You fill templates. JSON only.');
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].text, context.text, 'the pack comes first');
  assert.deepEqual(blocks[0].cache_control, { type: 'ephemeral' }, 'and is the cached prefix');
  assert.equal(blocks[1].text, 'You fill templates. JSON only.');
  assert.equal(blocks[1].cache_control, undefined, 'the feature prompt is not part of the cached prefix');
  // Big enough to cache on Opus (4,096-token minimum; ~3.5 characters a token).
  assert.ok(C.contextFor('generate').chars > 4096 * 3.5, 'the Generate slice clears the Opus cache minimum');
}

// ── 6. Every section builds ────────────────────────────────────────────────
{
  const text = C.fullContext().text;
  for (const id of C.SECTION_IDS) assert.ok(text.includes(`## ${C.SECTION_TITLES[id]}`), `section "${id}" built`);
  assert.match(text, /New England Patriots/, 'teams from brand-kit.js');
  assert.match(text, /breakdown \(Breakdown\)/, 'Reels v4 styles from _reel-director4.js');
  assert.match(text, /scoreboard, bars, numberLine/, 'Reels modules from reel-es4.js');
  assert.match(text, /#0A7DFA/, 'ES blue from es-guidelines.js');
  assert.match(text, /no hashtags on the design/, 'banned list from frameup-rules.js');
}

console.log(`test-frameup-context: all checks passed (${catalog.length} templates, full pack ${C.fullContext().chars} chars)`);
