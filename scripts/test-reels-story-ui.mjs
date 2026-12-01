// Reels Studio: the page's static contract (QA lane, 2026-11-27; revamp 2026-11-30).
// The markup the journey depends on (Write → Make → Review → Export, contract
// ids), what was removed (the style cards and the Full / Short toggle: the AI
// decides the treatment), and the few behaviours that can be read from the
// source: the treatment card, the chapter
// strip, the per-beat actions (Swap media / Edit / Change module / Ask AI),
// the Ready to post gate (motion rule, clips, critic, Find clips) and the
// feedback log calls. The real-browser walk is scripts/check-reels-ui.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(root, 'reel-maker.html'), 'utf8');
const css = readFileSync(path.join(root, 'reel-maker.css'), 'utf8');
const js = readFileSync(path.join(root, 'reel-maker.js'), 'utf8');
let n = 0;
const fails = [];
const t = (name, fn) => { try { fn(); n += 1; } catch (error) { fails.push(`${name}: ${error.message}`); } };
const once = id => assert.equal(html.split(`id="${id}"`).length, 2, `#${id} exactly once`);
const between = (from, to) => { const a = html.indexOf(from); const b = html.indexOf(to, a + 1); assert.ok(a > 0 && b > a, `${from} … ${to}`); return html.slice(a, b); };

t('page title is visually hidden but still the h1', () => {
  assert.match(html, /<h1 class="es-sr-only" id="rm-title">Reels Studio<\/h1>/);
});

t('four steps: Write, Make, Review, Export (Make is a marker, not a button; tour target #rm-steps stays)', () => {
  assert.match(html, /<nav class="rm-steps" id="rm-steps"/);
  assert.deepEqual([...html.matchAll(/class="rm-step" type="button" data-step="([a-z]+)"/g)].map(m => m[1]), ['topic', 'edit', 'export']);
  assert.match(html, /<span class="rm-step rm-step--make" data-step="make" aria-disabled="true">/);
  assert.match(html, />Write<\/span>[\s\S]*>Make<\/span>[\s\S]*>Review<\/span>[\s\S]*>Export<\/span>/);
});

t('the kept ids: canvas, play, scrub, export', () => {
  ['rm-steps', 'rm-canvas', 'rm-play', 'rm-scrub', 'rm-export'].forEach(once);
});

t('Write: one script composer, sources, voice, Make my reel; Need an idea? opens the drawer', () => {
  ['rm-pane-topic', 'rm-compose', 'rm-prompt', 'rm-topic', 'rm-voicechoice', 'rm-make', 'rm-inspire-link', 'rm-ideas', 'rm-trends', 'rm-draft-btn'].forEach(once);
  assert.match(html, /<textarea[^>]*id="rm-prompt"/, 'the prompt is a textarea');
  assert.match(html, /id="rm-script-meter"[^>]*aria-live="polite"/, 'the word count and length are announced');
  assert.match(html, /id="rm-make"[^>]*>[\s\S]*?<span id="rm-write-text">Make my reel</, 'the button says Make my reel');
  assert.match(html, /class="[^"]*es-btn--primary[^"]*"[^>]*id="rm-make"|id="rm-make"[^>]*class="[^"]*es-btn--primary/, 'Make my reel is the primary button');
  assert.match(html, /id="rm-inspire-link"[^>]*aria-haspopup="dialog"[^>]*>[\s\S]*?Need an idea\?/);
  const drawer = between('id="rm-ideas"', '</dialog>');
  assert.match(html, /<dialog class="rm-drawer rm-ideas" id="rm-ideas"/, 'the ideas are a side drawer');
  ['rm-trends', 'rm-leagues', 'rm-inspo-tabs', 'rm-radar-host', 'rm-ideas-host', 'rm-draft-btn'].forEach(id => assert.ok(drawer.includes(`id="${id}"`), `#${id} is in the drawer, not on the composer`));
  assert.match(drawer, /Add a story as a source/);
  const write = between('id="rm-compose"', 'id="rm-data-story"');
  assert.ok(!write.includes('id="rm-trends"'), 'stories do not compete with the composer');
});

t('Write: no style cards and no Full / Short toggle (the AI decides the treatment)', () => {
  for (const gone of ['rm-styles4', 'rm-length', 'rm-stylesec']) assert.ok(!html.includes(`id="${gone}"`) && !html.includes(`class="${gone}`), `#${gone} is gone`);
  assert.ok(!/data-style4=|data-length=/.test(html), 'no style or length options in the markup');
  assert.ok(!/renderStyles4|setStyle4|previewTick/.test(js), 'the style-card code is gone');
  const at = js.indexOf("const body = { mode: 'plan'");
  const body = js.slice(at, js.indexOf('\n', at));
  assert.ok(at > 0 && !/esStyle|length:|\blook:/.test(body), `the plan request sends no style or length: ${body}`);
  assert.match(body, /variant/, 'the plan request can carry a treatment variant');
});

t('Review: "What the AI planned" reads plan.treatment (summary, why) and offers Try a different treatment', () => {
  once('rm-treatment');
  assert.match(js, /plan\.treatment/, 'reads plan.treatment');
  assert.match(js, /t\.summary/, 'the summary');
  assert.match(js, /t\.why/, 'the reasons');
  assert.match(js, /Try a different treatment/);
  assert.match(js, /makeReel\(\{ variant: n, avoid: shown \}\)/, 'a new treatment is a plan request with variant n and the treatment on screen as avoid');
  assert.match(js, /function applyStyle[^\n]*\n[^\n]*\n\s*if \(!plan \|\| plan\.treatment\) return;/, 'the page never overwrites a treated plan\'s skin / esStyle');
  assert.match(js, /function treatmentOf[\s\S]*SBC\.chaptersOf/, 'without a treatment the card says what the plan holds (chapters, modules)');
});

t('Make: a new build clears the last reel first (no old chapters while the new one is made)', () => {
  const at = js.indexOf('function clearReelUi');
  assert.ok(at > 0, 'clearReelUi');
  const fn = js.slice(at, js.indexOf('\n  }\n', at));
  assert.match(fn, /makingChapters\.innerHTML = ''/, 'the chapter list is emptied');
  assert.match(fn, /state\.plan = null/, 'the old plan is dropped from the page (it is saved first)');
  assert.match(fn, /store\.set\(LOCAL_KEY/, 'the old reel is saved under Continue a reel');
  const mk = js.slice(js.indexOf('async function makeReel('), js.indexOf('async function makeReelRun('));
  assert.ok(mk.indexOf('clearReelUi()') > 0 && mk.indexOf('clearReelUi()') < mk.indexOf('startMaking()'), 'cleared before the Make view shows');
});

t('Review: the chapter strip groups beats by chapter', () => {
  const sb = js + readFileSync(path.join(root, 'reel-storyboard.js'), 'utf8');
  assert.match(sb, /data-chap(ter)?=/, 'chapter groups carry data-chapter (or data-chap)');
  assert.match(sb, /data-beat/, 'beat cards carry data-beat');
  assert.match(sb, /\.chapters\b/, 'the strip reads plan.chapters');
});

t('Review: every beat offers Swap media, Edit, Change module and Ask AI', () => {
  const sb = js + readFileSync(path.join(root, 'reel-storyboard.js'), 'utf8');
  assert.match(sb, /Swap( media)?/, 'Swap media');
  assert.match(sb, />\s*Edit( script)?\b|'Edit|"Edit|`Edit/, 'Edit');
  assert.match(sb, /Change module|data-sb-module|>Module</, 'Change module (a button or the Module select)');
  assert.match(sb, /Ask AI/, 'Ask AI');
});

t('Review: Ready to post needs the motion rule, a clip and the critic; offers Find clips', () => {
  assert.match(js, /Ready to post/, 'the badge says Ready to post');
  assert.match(js, /motionOk/, 'the gate reads motionOk');
  assert.match(js, /clipCount|needsClips/, 'the gate reads clipCount / needsClips');
  assert.match(js, /critique/, 'the critic runs (mode critique)');
  assert.match(js, /Find clips/, 'the Find clips action');
});

t('Learning: the page logs feedback for swap, edit, module, regenerate and export', () => {
  const src = js + readFileSync(path.join(root, 'reel-storyboard.js'), 'utf8');
  assert.match(src, /ReelFeedback\??\.log/, 'ReelFeedback.log is called');
  assert.match(html, /<script[^>]*src="reel-feedback\.js(\?[^"]*)?"/, 'reel-feedback.js is loaded on the page (else window.ReelFeedback is undefined and nothing is logged)');
  const fb = (() => { try { return readFileSync(path.join(root, 'reel-feedback.js'), 'utf8'); } catch { return ''; } })();
  if (fb) {
    assert.ok(!/ReelFeedback\??\.log\??\.?\(\{[^}]*\breel_id\b/.test(src) || /e\.reel_id/.test(fb), 'the page logs reel_id / beat_id but ReelFeedback.log reads reelId / beatId (the ids are dropped)');
    const evs = (fb.match(/EVENTS = \[([^\]]+)\]/) || [, ''])[1];
    for (const m of src.matchAll(/(?:ReelFeedback\??\.log\??\.?\(\{\s*event:\s*|feedback(?:Soon)?\()'([a-z_]+)'/g)) assert.ok(evs.includes(`'${m[1]}'`), `the page logs "${m[1]}", which ReelFeedback.log drops (not in its EVENTS)`);
  }
  for (const ev of ['swap_media', 'edit_text', 'change_module', 'regenerate', 'export']) assert.ok(src.includes(`'${ev}'`) || src.includes(`"${ev}"`), `logs ${ev}`);
});

t('old reels keep their style: the engine maps esStyle (v4 ids, v3 ids, auto)', () => {
  assert.match(js, /ES\.styleOf\(plan\)/, 'the page asks the engine for the style');
  assert.match(js, /STYLE_IDS\.includes\(plan\.esStyle\)\) \{ applyStyle\(plan, plan\.esStyle\)/, 'a saved v4 style stays');
  assert.ok(!/LOOK_IDS\.map|lookList\(\)\.map/.test(js), 'the old look picker is not drawn');
});

t('no settings rail, no looks, no recipes, no Start tiles, no "Soon" tiles', () => {
  for (const gone of ['rm-settings', 'rm-fmt-entry', 'rm-recipes', 'rm-looks', 'rm-style-fold', 'rm-costs', 'rm-more', 'rm-export-all', 'rm-versions', 'rm-statusline']) assert.ok(!html.includes(`id="${gone}"`), `#${gone} is retired`);
  assert.ok(!/<aside class="rm-rail"/.test(html), 'no rail');
  assert.ok(!/>\s*Soon\s*</.test(html), 'no "Soon" label in the markup');
});

t('Making: the step checklist with a live region; honest steps in the order they run', () => {
  once('rm-making');
  assert.match(html, /id="rm-making-live" aria-live="polite"/);
  for (const label of ['Reading your script', 'Planning the scenes', 'Recording the voice', 'Finding clips', 'Checking every scene']) assert.ok(js.includes(`'${label}'`), `step "${label}"`);
});

t('Review: chapter strip, Ready to post badge, Ask AI and three folds', () => {
  ['rm-pane-edit', 'rm-scenes', 'rm-beats', 'rm-ready', 'rm-actions', 'rm-panel', 'rm-revise', 'rm-ask', 'rm-ask-input', 'rm-voice', 'rm-captions', 'rm-details', 'rm-checklist', 'rm-lint'].forEach(once);
  assert.match(html, /id="rm-ready"[^>]*aria-controls="rm-lint"/, 'the badge controls the checklist');
  const review = between('id="rm-pane-edit"', 'id="rm-pane-export"');
  const folds = [...review.matchAll(/<details class="rm-fold" id="([\w-]+)"/g)].map(m => m[1]);
  assert.deepEqual(folds, ['rm-voice', 'rm-captions', 'rm-details'], `Review folds: ${folds}`);
  assert.match(review, /id="rm-voice"[\s\S]*?<span class="rm-fold__title">Voice</, 'the Voice popover');
  assert.match(review, /id="rm-captions-toggle"[^>]*role="switch"|role="switch"[^>]*id="rm-captions-toggle"/, 'a Captions on / off switch');
  assert.match(js, /Ready to post/, 'the badge says Ready to post');
  assert.match(js, /[Ss]wap/, 'scenes offer Swap');
});

t('Details holds size, sources and the admin-only controls', () => {
  const details = between('id="rm-details"', 'id="rm-admin"');
  ['rm-aspect', 'rm-sources-list', 'rm-extra-source'].forEach(id => assert.ok(details.includes(`id="${id}"`), `#${id} in Details`));
  assert.match(html, /id="rm-admin"[^>]*data-admin[^>]*hidden/, 'admin controls are hidden by default');
  const admin = html.slice(html.indexOf('id="rm-admin"'), html.indexOf('id="rm-pane-export"'));
  ['rm-cost', 'rm-tier', 'rm-factcheck'].forEach(id => assert.ok(admin.includes(`id="${id}"`), `#${id} is admin-only`));
});

t('Export: one Export button plus Also export, Organic / Paid and rights', () => {
  ['rm-pane-export', 'rm-also', 'rm-export-45', 'rm-export-captions', 'rm-target'].forEach(once);
  const exp = html.slice(html.indexOf('id="rm-pane-export"'));
  assert.match(exp, /Also export/);
  assert.equal((html.match(/es-btn--primary/g) || []).length, 2, 'Make my reel and Export MP4 are the only primaries in the markup');
  assert.match(exp, /id="rm-rights/, 'rights summary');
});

t('Make my reel stays a primary while busy (aria-disabled, never disabled)', () => {
  const at = js.indexOf('function setWriteBusy');
  assert.ok(at > 0, 'setWriteBusy');
  const fn = js.slice(at, js.indexOf('\n  }\n', at));
  assert.ok(fn.includes("'aria-busy'"));
  assert.ok(fn.includes("'aria-disabled'"));
  assert.ok(!fn.includes('.disabled ='), 'must not set disabled');
  assert.match(html, /class="rm-spin rm-write__spin"/);
});

t('the page calls the sourcing module, not the old clip pickers', () => {
  assert.match(html, /src="reel-sourcing\.js\?v=[\w-]+"/, 'reel-sourcing.js is loaded');
  assert.match(js, /ReelSourcing/);
  for (const gone of ['function pickClips', 'function nextClip', 'function stillChain']) assert.ok(!js.includes(gone), `${gone} is removed (sourcing owns media)`);
});

t('disclosure headers are inset rounded rows; focus ring; reduced motion', () => {
  const rule = (css.match(/\.rm-fold > summary \{[^}]*\}/) || [''])[0];
  assert.match(rule, /border-radius: var\(--es-radius/);
  assert.match(css, /\.rm-fold > summary:focus-visible \{ outline: var\(--es-focus-outline/);
  assert.match(css, /prefers-reduced-motion/);
});

for (const f of fails) console.log(`FAIL ${f}`);
console.log(fails.length ? `reels story ui: ${n}/${n + fails.length} passed` : `All ${n} Reels Studio page tests passed.`);
process.exit(fails.length ? 1 : 0);
