#!/usr/bin/env node
// Two-Person Quote / Head-to-Head: photos from a brief and the empty-side
// stand-in (audit 2026-12-04, project-docs/template-audit-social.md):
//   1. each photo goes to the side that names its person; a photo whose
//      person is on neither side stays off the design (it used to go on
//      side A); a photo of this brief that an earlier design left on a side
//      it does not match comes off; the person's own upload stays;
//   2. a brief Head-to-Head forgets Team selects picked for earlier players
//      (the stand-in shows the initials card, not that team);
//   3. index.html wiring: a side with a photo draws through drawImageCoverRect
//      exactly as before; a side without one draws the stand-in; export waits
//      for its logo; the frameup-brief.js cache key.
// The pixels (byte-identical with photos, the stand-ins) are checked in real
// headless Chrome by scripts/check-two-side-standin.mjs.
// No AI, no network: frameup-brief-apply.js in a vm.
// Run: node scripts/test-two-side-standin.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed += 1; };
const eq = (a, b, what) => { assert.deepEqual(a, b, what); passed += 1; };

// ─── 1-2. frameup-brief-apply.js setTwoPhotos ──────────────────────────────
const makeEditor = (initial = {}) => {
  const loaded = [];
  const ctx = {
    console, setTimeout, clearTimeout, Promise, URL,
    requestAnimationFrame: fn => setTimeout(fn, 0),
    FrameUpSpec: { SUPPORTED: ['cover', 'double-entity-quote', 'stats-double-ent'], apply: async () => {}, ready: async () => {} },
    activeWorkspace: 'instagram',
    state: { postType: 'double-entity-quote', photo: null, entityPhoto2: null, statsDoublePrimaryTeamChosen: false, statsDoubleSecondaryTeamChosen: false, ...initial },
    // The page's loader: an <img> whose src is the absolute URL.
    loadImageFromUrl: async url => { loaded.push(url); return { src: new URL(url, 'http://localhost/').href, width: 10, height: 10 }; },
    document: { readyState: 'complete', fonts: { ready: Promise.resolve() }, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
    addEventListener: () => {},
    render: () => {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('frameup-brief-apply.js'), ctx, { filename: 'frameup-brief-apply.js' });
  return { ctx, loaded };
};
const MAHOMES = { url: 'https://photos.example/mahomes.jpg', title: 'Mahomes' };
const ALLEN = { url: 'https://photos.example/allen.jpg', title: 'Allen' };
const KELCE = { url: 'https://photos.example/kelce.jpg', title: 'Kelce' };
const CHIEFS = { url: 'https://photos.example/chiefs.jpg', title: 'Chiefs' };
const quote = { template: 'double-entity-quote', fields: { a: { quote: 'We are not done', name: 'Patrick Mahomes' }, b: { quote: 'Respect', name: 'Josh Allen' } }, lines: [] };
const h2h = { template: 'stats-double-ent', fields: { headline: 'Mahomes vs Allen', a: { name: 'Patrick Mahomes', stats: [] }, b: { name: 'Josh Allen', stats: [] } }, lines: [] };
const src = img => img?.src || null;
const apply = (ctx, option, c) => ctx.FrameUpBriefApply.applyNow(option, { workspace: 'instagram', ...c });

{
  // The main photo names side A's person: side A only.
  const { ctx } = makeEditor();
  await apply(ctx, quote, { photo: MAHOMES, photoWho: 'Patrick Mahomes', subject: 'Patrick Mahomes' });
  eq(src(ctx.state.photo), MAHOMES.url, 'matched: Mahomes on side A');
  eq(ctx.state.entityPhoto2, null, 'matched: side B stays empty (stand-in), not Mahomes again');
}
{
  // The main photo names side B's person: side B only.
  const { ctx } = makeEditor();
  await apply(ctx, quote, { photo: ALLEN, photoWho: 'Josh Allen', subject: 'Josh Allen' });
  eq(ctx.state.photo, null, 'side B\'s person: side A stays empty');
  eq(src(ctx.state.entityPhoto2), ALLEN.url, 'side B\'s person: Allen on side B');
}
{
  // A photo of someone on neither side: off the design (it used to go on side A).
  for (const option of [quote, h2h]) {
    const { ctx, loaded } = makeEditor({ postType: option.template });
    await apply(ctx, option, { photo: KELCE, photoWho: 'Travis Kelce', subject: 'Travis Kelce' });
    eq([ctx.state.photo, ctx.state.entityPhoto2], [null, null], `${option.template}: an unmatched photo goes on neither side`);
    eq(loaded, [], `${option.template}: an unmatched photo is not even loaded`);
  }
  // Two photos, neither matching (a nickname / a team): both off.
  const { ctx } = makeEditor();
  await apply(ctx, { ...quote, fields: { a: { name: 'The King' }, b: { name: 'Chef' } } }, { photo: MAHOMES, photoWho: 'Patrick Mahomes', sidePhoto: { ...ALLEN, who: 'Josh Allen' } });
  eq([ctx.state.photo, ctx.state.entityPhoto2], [null, null], 'names that match no photo: both sides get the stand-in');
}
{
  // Main photo unmatched, the other person's photo matched: only that side.
  const { ctx } = makeEditor();
  await apply(ctx, quote, { photo: KELCE, photoWho: 'Travis Kelce', subject: 'Travis Kelce', sidePhoto: { ...ALLEN, who: 'Josh Allen' } });
  eq([src(ctx.state.photo), src(ctx.state.entityPhoto2)], [null, ALLEN.url], 'Kelce off, Allen on side B');
}
{
  // Both matched, in brief order and reversed.
  const { ctx } = makeEditor();
  await apply(ctx, quote, { photo: ALLEN, photoWho: 'Josh Allen', sidePhoto: { ...MAHOMES, who: 'Patrick Mahomes' } });
  eq([src(ctx.state.photo), src(ctx.state.entityPhoto2)], [MAHOMES.url, ALLEN.url], 'each photo on its own person\'s side');
}
{
  // An earlier design of this brief (a Cover) left its photo in the slot: it
  // comes off a side it does not match.
  const { ctx } = makeEditor({ photo: { src: KELCE.url }, photoName: 'Kelce' });
  await apply(ctx, quote, { photo: KELCE, photoWho: 'Travis Kelce', subject: 'Travis Kelce' });
  eq(ctx.state.photo, null, 'a stale brief photo of someone on neither side comes off side A');
  eq(ctx.state.photoName, '', 'its name goes too');
  // A topic photo (team / place) from the Cover: off as well.
  const topic = makeEditor({ photo: { src: CHIEFS.url } });
  await apply(topic.ctx, quote, { photo: CHIEFS, photoTopic: true, subject: 'Patrick Mahomes' });
  eq(topic.ctx.state.photo, null, 'a stale topic photo comes off side A');
  // Side B left with this brief's other photo after names changed.
  const moved = makeEditor({ entityPhoto2: { src: ALLEN.url } });
  await apply(moved.ctx, { ...quote, fields: { a: { name: 'Patrick Mahomes' }, b: { name: 'Travis Kelce' } } }, { photo: MAHOMES, photoWho: 'Patrick Mahomes', sidePhoto: { ...ALLEN, who: 'Josh Allen' } });
  eq([src(moved.ctx.state.photo), moved.ctx.state.entityPhoto2], [MAHOMES.url, null], 'a side photo whose person left the design comes off');
}
{
  // The person's own upload (not a photo of this brief) is never removed.
  const upload = { src: 'data:image/png;base64,AAAA' };
  const { ctx } = makeEditor({ photo: upload, entityPhoto2: upload });
  await apply(ctx, quote, { photo: KELCE, photoWho: 'Travis Kelce' });
  ok(ctx.state.photo === upload && ctx.state.entityPhoto2 === upload, 'uploads stay on both sides');
  const none = makeEditor({ photo: upload });
  await apply(none.ctx, quote, {});
  ok(none.ctx.state.photo === upload, 'no brief photo at all: the side is left as it was');
}
{
  // 2. A brief Head-to-Head forgets Team selects picked for earlier players.
  const { ctx } = makeEditor({ postType: 'stats-double-ent', statsDoublePrimaryTeamChosen: true, statsDoubleSecondaryTeamChosen: true });
  await apply(ctx, h2h, { photo: MAHOMES, photoWho: 'Patrick Mahomes' });
  eq([ctx.state.statsDoublePrimaryTeamChosen, ctx.state.statsDoubleSecondaryTeamChosen], [false, false], 'Head-to-Head from a brief: picked teams are forgotten');
  eq(src(ctx.state.photo), MAHOMES.url, 'Head-to-Head: Mahomes on the top side');
  const tpq = makeEditor({ statsDoublePrimaryTeamChosen: true });
  await apply(tpq.ctx, quote, {});
  eq(tpq.ctx.state.statsDoublePrimaryTeamChosen, true, 'other templates leave the Head-to-Head selects alone');
}

// ─── 3. index.html wiring ──────────────────────────────────────────────────
{
  const html = read('index.html');
  const fn = name => {
    const at = html.indexOf(`function ${name}(`);
    assert.ok(at >= 0, `index.html has ${name}`);
    return html.slice(at, html.indexOf('\n}\n', at) + 2);
  };
  const side = fn('drawDoubleEntitySide');
  ok(/if \(img\) \{\s*drawImageCoverRect\(ctx, img, rect, scale, offsetX, offsetY, zoom\);\s*return;\s*\}\s*drawDoubleEntityStandIn\(ctx, rect, scale, standIn\);/.test(side), 'a side with a photo draws through drawImageCoverRect, unchanged; only an empty side draws the stand-in');
  ok(!/drawDoubleEntityStandIn|getDoubleEntityStandInTeam/.test(fn('drawImageCoverRect')), 'drawImageCoverRect itself is unchanged (no stand-in inside)');
  for (const name of ['drawDoubleEntityQuotePost', 'drawStatsDoubleEntPost']) {
    const body = fn(name);
    ok(!/drawImageCoverRect\(/.test(body), `${name}: both sides go through drawDoubleEntitySide`);
    eq((body.match(/drawDoubleEntitySide\(ctx, state\.(photo|entityPhoto2), t\.(top|bottom)Image, scale, state\.(photoOffsetX|entityOffsetX2), state\.(photoOffsetY|entityOffsetY2), state\.(photoScale|entityScale2),/g) || []).length, 2, `${name}: the same photo, rect, offsets and zoom as before`);
  }
  const standIn = fn('drawDoubleEntityStandIn');
  ok(/`900 \$\{fontSize\}px "\$\{POST_FONT_FAMILY\}"/.test(standIn), 'the initials use the ES post font (Acumin Condensed Black)');
  ok(!/#[0-9a-f]{6}/i.test(standIn.replace(/'#000000'/g, '')), 'the stand-in has no hard-coded colours beyond its ES constants and the team colour');
  ok(/const DOUBLE_ENTITY_STAND_IN = \{ field: \['#1F2126', '#101114'\], ink: '#0A7DFA' \};/.test(html), 'ES colours: charcoal field, ES blue initials');
  ok(/if \(isDoubleEntityStandInLoading\(\)\) return true;/.test(fn('isBrandLogoLoading')), 'export waits for a stand-in\'s team logo');
  const team = fn('getDoubleEntityStandInTeam');
  ok(/!state\[keys\.chosen\]/.test(team), 'the team stand-in needs a team picked in the side\'s select');
  ok(/state\[keys\.chosen\] = true;/.test(fn('onStatsDoubleTeamChange')), 'picking a team marks it chosen');
  ok(/state\[keys\.chosen\] = false;/.test(fn('onStatsDoubleSportChange')), 'changing the sport (team = first of the list) is not a choice');
  ok(/statsDoublePrimaryTeamChosen: false,/.test(html) && /statsDoubleSecondaryTeamChosen: false,/.test(html), 'new designs start with no team chosen');
  ok(/<script src="frameup-brief\.js\?v=20261204-standin1"><\/script>/.test(html), 'index.html: frameup-brief.js at 20261204-standin1 (it loads -apply at its own key)');
}

console.log(`two side stand-in: ${passed} checks passed`);
