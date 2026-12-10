#!/usr/bin/env node
// Two-Person Quote / Head-to-Head: photos from a brief and the empty-side
// stand-in (audit 2026-12-04, project-docs/template-audit-social.md):
//   1. each photo goes to the side that names its person; a photo whose
//      person is on neither side stays off the design (it used to go on
//      side A); a photo of this brief that an earlier design left on a side
//      it does not match comes off; the person's own upload stays;
//      side b's photo name is the editor's entityPhotoName2; names match
//      full name first, then surname (same-surname players each get their
//      own side), with accents and a Jr./Sr./II-V suffix ignored;
//   2. a Head-to-Head team pick belongs to the player it was picked for: a
//      brief, Generate or Edit with AI with other players shows the initials
//      card, one that keeps the players keeps the team (applying a design no
//      longer resets the pick); the default team can be picked; retyping the
//      name keeps the pick; the library lookup is cached;
//   3. index.html wiring: a side with a photo draws through drawImageCoverRect
//      exactly as before; a side without one draws the stand-in; export waits
//      for its logo; initials skip a suffix; the frameup-brief.js cache key.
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
  eq([ctx.state.photoName, ctx.state.entityPhotoName2], ['Mahomes', 'Allen'], 'photo names on the editor\'s keys (photoName, entityPhotoName2)');
  ok(!('entityPhoto2Name' in ctx.state), 'no stray entityPhoto2Name key');
}
{
  // Name suffixes: "Marvin Harrison Jr." is a Harrison (it used to compare "jr").
  const HARRISON = { url: 'https://photos.example/harrison.jpg', title: 'Harrison' };
  const GRIFFEY = { url: 'https://photos.example/griffey.jpg', title: 'Griffey' };
  const { ctx } = makeEditor();
  await apply(ctx, { ...quote, fields: { a: { name: 'Patrick Mahomes II' }, b: { name: 'Marvin Harrison Jr.' } } }, { photo: HARRISON, photoWho: 'Marvin Harrison', sidePhoto: { ...MAHOMES, who: 'Patrick Mahomes' } });
  eq([src(ctx.state.photo), src(ctx.state.entityPhoto2)], [MAHOMES.url, HARRISON.url], 'suffixes (II, Jr.) on the design\'s names: each photo still on its side');
  const back = makeEditor();
  await apply(back.ctx, { ...quote, fields: { a: { name: 'Ken Griffey' }, b: { name: 'Josh Allen' } } }, { photo: GRIFFEY, photoWho: 'Ken Griffey Jr' });
  eq(src(back.ctx.state.photo), GRIFFEY.url, 'a suffix on the photo\'s person: still matched');
  const sr = makeEditor();
  await apply(sr.ctx, { ...quote, fields: { a: { name: 'Josh Allen' }, b: { name: 'Jr.' } } }, { photo: ALLEN, photoWho: 'Josh Allen' });
  eq(src(sr.ctx.state.photo), ALLEN.url, 'a one-word name that looks like a suffix is kept as the name');
  // Accents: "Luka Dončić" in the design, "Luka Doncic" on the photo.
  const LUKA = { url: 'https://photos.example/luka.jpg', title: 'Doncic' };
  const accent = makeEditor();
  await apply(accent.ctx, { ...quote, fields: { a: { name: 'Josh Allen' }, b: { name: 'Luka Dončić' } } }, { photo: LUKA, photoWho: 'Luka Doncic' });
  eq(src(accent.ctx.state.entityPhoto2), LUKA.url, 'accents ignored: Dončić matches Doncic');
}
{
  // Same surname: full name first, then surname (it used to put both on side A).
  const JASON = { url: 'https://photos.example/jason.jpg', title: 'Jason Kelce' };
  const kelces = { ...quote, fields: { a: { name: 'Jason Kelce' }, b: { name: 'Travis Kelce' } } };
  const { ctx } = makeEditor();
  await apply(ctx, kelces, { photo: KELCE, photoWho: 'Travis Kelce' });
  eq([src(ctx.state.photo), src(ctx.state.entityPhoto2)], [null, KELCE.url], 'Travis Kelce\'s photo on Travis\'s side (B), not side A');
  const both = makeEditor();
  await apply(both.ctx, kelces, { photo: KELCE, photoWho: 'Travis Kelce', sidePhoto: { ...JASON, who: 'Jason Kelce' } });
  eq([src(both.ctx.state.photo), src(both.ctx.state.entityPhoto2)], [JASON.url, KELCE.url], 'both Kelces: each on his own side');
  const surname = makeEditor();
  await apply(surname.ctx, kelces, { photo: KELCE, photoWho: 'Kelce', sidePhoto: { ...JASON, who: 'Kelce' } });
  eq([src(surname.ctx.state.photo), src(surname.ctx.state.entityPhoto2)], [KELCE.url, JASON.url], 'surname only: first photo on side A, the second on the free side B');
  // Review 2026-12-10: the main photo names only the surname (no photoWho, the
  // subject is "Kelce") and the side photo is Jason's. Jason's full name wins
  // side A before any surname is placed; the bare "Kelce" takes the free side.
  const mixed = makeEditor();
  await apply(mixed.ctx, kelces, { photo: KELCE, subject: 'Kelce', sidePhoto: { ...JASON, who: 'Jason Kelce' } });
  eq([src(mixed.ctx.state.photo), src(mixed.ctx.state.entityPhoto2)], [JASON.url, KELCE.url], 'main "Kelce" + side "Jason Kelce": Jason on his own side A, the other Kelce on B');
  // A full-name match never falls back to the other side when its own is taken.
  const taken = makeEditor();
  await apply(taken.ctx, kelces, { photo: KELCE, photoWho: 'Jason Kelce', sidePhoto: { ...JASON, who: 'Jason Kelce' } });
  eq([src(taken.ctx.state.photo), src(taken.ctx.state.entityPhoto2)], [KELCE.url, null], 'two photos of Jason: the first on his side, the second not on Travis\'s');
  // Someone else with the surname of both sides goes on neither.
  const DONNA = { url: 'https://photos.example/donna.jpg', title: 'Donna Kelce' };
  const donna = makeEditor();
  await apply(donna.ctx, kelces, { photo: DONNA, photoWho: 'Donna Kelce', subject: 'Donna Kelce' });
  eq([src(donna.ctx.state.photo), src(donna.ctx.state.entityPhoto2)], [null, null], 'Donna Kelce (neither side) goes on neither side');
}
{
  // An earlier design of this brief (a Cover) left its photo in the slot: it
  // comes off a side it does not match.
  const { ctx } = makeEditor({ photo: { src: KELCE.url }, photoName: 'Kelce' });
  await apply(ctx, quote, { photo: KELCE, photoWho: 'Travis Kelce', subject: 'Travis Kelce' });
  eq(ctx.state.photo, null, 'a stale brief photo of someone on neither side comes off side A');
  eq(ctx.state.photoName, null, 'its name goes too');
  // A topic photo (team / place) from the Cover: off as well.
  const topic = makeEditor({ photo: { src: CHIEFS.url } });
  await apply(topic.ctx, quote, { photo: CHIEFS, photoTopic: true, subject: 'Patrick Mahomes' });
  eq(topic.ctx.state.photo, null, 'a stale topic photo comes off side A');
  // Side B left with this brief's other photo after names changed.
  const moved = makeEditor({ entityPhoto2: { src: ALLEN.url } });
  await apply(moved.ctx, { ...quote, fields: { a: { name: 'Patrick Mahomes' }, b: { name: 'Travis Kelce' } } }, { photo: MAHOMES, photoWho: 'Patrick Mahomes', sidePhoto: { ...ALLEN, who: 'Josh Allen' } });
  eq([src(moved.ctx.state.photo), moved.ctx.state.entityPhoto2], [MAHOMES.url, null], 'a side photo whose person left the design comes off');
  eq(moved.ctx.state.entityPhotoName2, null, 'side B\'s photo name (the editor\'s entityPhotoName2) is cleared with it');
  ok(!('entityPhoto2Name' in moved.ctx.state), 'no stray entityPhoto2Name key');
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
  // 2. Applying a design (a brief, Edit with AI) leaves the team pick alone:
  // the pick is bound to its player in index.html (tested below), so an
  // Edit with AI that keeps the players keeps the team panel.
  const { ctx } = makeEditor({ postType: 'stats-double-ent', statsDoublePrimaryTeamChosen: true, statsDoublePrimaryTeamFor: 'patrick mahomes', statsDoubleSecondaryTeamChosen: true, statsDoubleSecondaryTeamFor: 'josh allen' });
  await apply(ctx, h2h, { photo: MAHOMES, photoWho: 'Patrick Mahomes' });
  eq([ctx.state.statsDoublePrimaryTeamChosen, ctx.state.statsDoubleSecondaryTeamChosen], [true, true], 'Head-to-Head from a brief / Edit with AI: the picks are not reset here');
  eq([ctx.state.statsDoublePrimaryTeamFor, ctx.state.statsDoubleSecondaryTeamFor], ['patrick mahomes', 'josh allen'], 'and stay bound to their players');
  eq(src(ctx.state.photo), MAHOMES.url, 'Head-to-Head: Mahomes on the top side');
  ok(!/TeamChosen\s*=\s*false/.test(read('frameup-brief-apply.js')), 'frameup-brief-apply.js no longer resets the picks');
  ok(!/entityPhoto2Name/.test(read('frameup-brief-apply.js')), 'frameup-brief-apply.js uses entityPhotoName2 everywhere (brief photos, YouTube cut-outs)');
}

// ─── 2b. index.html: the team pick is bound to its player ─────────────────
{
  const html = read('index.html');
  const fn = name => {
    const at = html.indexOf(`function ${name}(`);
    assert.ok(at >= 0, `index.html has ${name}`);
    return html.slice(at, html.indexOf('\n}\n', at) + 2);
  };
  const code = ['getStatsDoubleTeamKeys', 'getStatsDoubleNameKey', 'getStatsDoubleSideName', 'isStatsDoubleTeamPickFor', 'getDoubleEntityStandInTeam', 'onStatsDoubleTeamChange', 'onStatsDoubleSportChange', 'getDoubleEntityInitials'].map(fn).join('\n');
  const consts = ['const doubleEntityStandInTeams = new Map();', 'const DOUBLE_ENTITY_NAME_SUFFIX = /^(JR|SR|II|III|IV|V)$/;'];
  consts.forEach(line => ok(html.includes(line), `index.html: ${line.slice(6, 40)}`));
  let lookups = 0;
  const names = { primaryFirstName: 'Patrick', primaryLastName: 'Mahomes', secondaryFirstName: 'Josh', secondaryLastName: 'Allen' };
  const box = {
    state: { statsDoublePrimarySport: 'NFL', statsDoublePrimaryTeam: 'Kansas City Chiefs', statsDoublePrimaryTeamChosen: false, statsDoublePrimaryTeamFor: '', statsDoubleSecondarySport: 'NFL', statsDoubleSecondaryTeam: 'Buffalo Bills', statsDoubleSecondaryTeamChosen: false, statsDoubleSecondaryTeamFor: '' },
    getStatsDoubleEntData: () => ({ ...names }),
    getTeams: () => ['Arizona Cardinals', 'Buffalo Bills', 'Kansas City Chiefs'],
    syncStatsDoubleTeamControls: () => {}, render: () => {},
  };
  box.window = { FrameUpLogos: { findTeam: (team, sport) => { lookups += 1; return { id: `${sport}-${team}`, colors: ['#E31837', '#FFB81C'] }; } } };
  vm.createContext(box);
  vm.runInContext(`${consts.join('\n')}\n${code}\nthis.api = { getDoubleEntityStandInTeam, onStatsDoubleTeamChange, onStatsDoubleSportChange, getDoubleEntityInitials, getStatsDoubleNameKey };`, box);
  const { api, state } = box;
  const teamOf = group => api.getDoubleEntityStandInTeam(group)?.id || null;
  eq([teamOf('primary'), teamOf('secondary')], [null, null], 'nothing picked: no team stand-in');
  api.onStatsDoubleTeamChange('primary', 'Kansas City Chiefs');
  eq(state.statsDoublePrimaryTeamFor, 'patrick mahomes', 'a pick remembers the side\'s player');
  eq(teamOf('primary'), 'NFL-Kansas City Chiefs', 'the default team picked again (the dropdown fires change for it): the team stand-in');
  eq(teamOf('secondary'), null, 'the other side is not picked');
  names.primaryFirstName = 'Joe'; names.primaryLastName = 'Burrow';
  eq(teamOf('primary'), null, 'other players on the side (a brief, Generate, Edit with AI): no team stand-in, the initials card');
  names.primaryFirstName = 'PATRICK'; names.primaryLastName = 'Mahomes';
  eq(teamOf('primary'), 'NFL-Kansas City Chiefs', 'the same player again (Edit with AI that keeps the players, any case): the team stays');
  ok(api.getDoubleEntityStandInTeam('primary', 'Joe Burrow') === null, 'a name passed in is the one compared');
  const before = lookups;
  for (let i = 0; i < 5; i += 1) api.getDoubleEntityStandInTeam('primary', 'Patrick Mahomes');
  eq(lookups - before, 0, 'the library lookup is cached by sport|team (not every render)');
  api.onStatsDoubleSportChange('primary', 'NFL');
  eq([state.statsDoublePrimaryTeamChosen, state.statsDoublePrimaryTeamFor, teamOf('primary')], [false, '', null], 'a sport change forgets the pick');
  eq(api.getStatsDoubleNameKey('  Luka   Dončić! '), 'luka doncic', 'name key: case, accents and punctuation aside');
  eq(['Marvin Harrison Jr.', 'Patrick Mahomes II', 'Ken Griffey Jr', 'Davis Love III', 'Luka Dončić', 'Jr.', 'Neymar', ''].map(api.getDoubleEntityInitials), ['MH', 'PM', 'KG', 'DL', 'LD', 'J', 'N', ''], 'initials skip a suffix (Marvin Harrison Jr. -> MH)');
  // Retyping a side's name keeps its pick (the listener moves teamFor along).
  const listener = html.slice(html.indexOf("document.querySelectorAll('#stats-double-fields input')"), html.indexOf("document.getElementById('stats-double-sport-primary')"));
  ok(/isStatsDoubleTeamPickFor\(group, state\.lines\?\.\[group === 'secondary' \? 6 : 1\]\)/.test(listener) && /syncStatsDoubleEntLinesFromFields\(false\);\s*follow\.forEach\(group => \{ state\[getStatsDoubleTeamKeys\(group\)\.teamFor\] = getStatsDoubleNameKey\(getStatsDoubleSideName\(group\)\); \}\);\s*render\(\);/.test(listener), 'typing in a side\'s name keeps a pick that matched the name before');
  ok(/statsDoublePrimaryTeamFor: '',/.test(html) && /statsDoubleSecondaryTeamFor: '',/.test(html), 'new designs: no pick bound');
  const draw = fn('drawStatsDoubleEntPost');
  ok(/team: state\.photo \? null : getDoubleEntityStandInTeam\('primary', primaryName\)/.test(draw) && /team: state\.entityPhoto2 \? null : getDoubleEntityStandInTeam\('secondary', secondaryName\)/.test(draw), 'the team lookup runs only for a side with no photo');
  ok(/const team = img \? null : getDoubleEntityStandInTeam\(group\);/.test(fn('isDoubleEntityStandInLoading')), 'the export wait looks up a team only for a side with no photo');
  ok(/const initials = getDoubleEntityInitials\(standIn\.name\);/.test(fn('drawDoubleEntityStandIn')), 'the stand-in draws getDoubleEntityInitials');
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
  ok(/const DOUBLE_ENTITY_STAND_IN = \{ field: \['#1F2126', '#101114'\], ink: '#0A7DFA', label: '#FFFFFF' \};/.test(html), 'ES colours: charcoal field, ES blue initials, white stat labels when the accent is too dark');
  const draw = fn('drawStatsDoubleEntPost');
  ok(/state\.photo \? getStatsDoubleAccent\('primary'\) : getStatsDoubleStandInAccent\('primary'\)/.test(draw) && /state\.entityPhoto2 \? getStatsDoubleAccent\('secondary'\) : getStatsDoubleStandInAccent\('secondary'\)/.test(draw), 'Head-to-Head: a side with a photo keeps its accent; an empty side uses the stand-in accent');
  {
    // The stand-in accent changes only an accent under 3:1 against the
    // stand-in: to another colour of the same team first, white only when
    // the team has none that reads (review 2026-12-10: white had reached
    // about two-thirds of teams).
    const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    const kits = {
      Warriors: { primary: { background: '#1D428A', foreground: '#FDB927', mist: '#FDB927' }, palette: [{ background: '#1D428A', foreground: '#FDB927', mist: '#FDB927' }, { background: '#FDB927', foreground: '#1D428A', mist: '#1D428A' }] },
      Nets: { primary: { background: '#000000', foreground: '#FFFFFF', mist: '#FFFFFF' }, palette: [{ background: '#000000', foreground: '#000000', mist: '#000000' }] },
      Lakers: { primary: { background: '#FDB927', foreground: '#552583', mist: '#552583' }, palette: [{ background: '#FDB927', foreground: '#552583', mist: '#552583' }] },
    };
    const accentCtx = {
      state: { statsDoublePrimarySport: 'NBA', statsDoublePrimaryTeam: 'Warriors' },
      DOUBLE_ENTITY_STAND_IN: { field: ['#1F2126', '#101114'], ink: '#0A7DFA', label: '#FFFFFF' },
      contrastRatio: (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); },
      getStatsDoubleTeamKeys: () => ({ sport: 'statsDoublePrimarySport', team: 'statsDoublePrimaryTeam', palette: 'statsDoublePrimaryPalette', paletteIdx: 'statsDoublePrimaryPaletteIdx' }),
      getBrandEntry: (sport, team) => kits[team],
      getPaletteForWorkspace: entry => entry.palette,
      getStatsDoubleAccent: () => kits[accentCtx.state.statsDoublePrimaryTeam].palette[0].background,
    };
    vm.createContext(accentCtx);
    vm.runInContext(fn('getStatsDoubleStandInAccent'), accentCtx);
    const pick = team => { accentCtx.state.statsDoublePrimaryTeam = team; return accentCtx.getStatsDoubleStandInAccent('primary'); };
    eq(pick('Lakers'), '#FDB927', 'stand-in accent: a gold accent that reads stays as it is');
    eq(pick('Warriors'), '#FDB927', 'stand-in accent: the Warriors\' navy becomes their own gold, not white');
    eq(pick('Nets'), '#FFFFFF', 'stand-in accent: the Nets\' black becomes white (their own other colour)');
    kits.Nets.primary = { background: '#000000', foreground: '#000000', mist: '#000000' };
    eq(pick('Nets'), '#FFFFFF', 'stand-in accent: a team with no colour that reads falls back to the label white');
  }
  ok(/if \(isDoubleEntityStandInLoading\(\)\) return true;/.test(fn('isBrandLogoLoading')), 'export waits for a stand-in\'s team logo');
  const team = fn('getDoubleEntityStandInTeam');
  ok(/!state\[keys\.chosen\]/.test(team), 'the team stand-in needs a team picked in the side\'s select');
  ok(/state\[keys\.chosen\] = true;/.test(fn('onStatsDoubleTeamChange')), 'picking a team marks it chosen');
  ok(/state\[keys\.chosen\] = false;/.test(fn('onStatsDoubleSportChange')), 'changing the sport (team = first of the list) is not a choice');
  ok(/statsDoublePrimaryTeamChosen: false,/.test(html) && /statsDoubleSecondaryTeamChosen: false,/.test(html), 'new designs start with no team chosen');
  // A dated key from 2026-12-10 on that main has never shipped (a later merge
  // may bump it again). Keeping main's key when resolving the script tag would
  // leave browsers on the cached frameup-brief-apply.js.
  const key = (html.match(/<script src="frameup-brief\.js\?v=(\d{8}-[a-z0-9]+)"><\/script>/) || [])[1] || '';
  const SHIPPED = ['20261201-busy1', '20261201-qotdai1', '20261203-grid1', '20261204-audit1', '20261204-nlyt1', '20261204-split1', '20261204-split2', '20261204-tmpl1', '20261205-iq1', '20261205-merge1', '20261207-nr1', '20261208-bh1', '20261208-bh2', '20261208-bh3', '20261208-bh4', '20261208-two1', '20261210-err1', '20261210-table1', '20261210-table2', '20261210-table3'];
  ok(key.slice(0, 8) >= '20261210' && !SHIPPED.includes(key), `index.html: frameup-brief.js at a new key from 20261210 (it loads -apply at its own key; now ${key || 'missing'})`);
}

console.log(`two side stand-in: ${passed} checks passed`);
