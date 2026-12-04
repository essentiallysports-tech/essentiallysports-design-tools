#!/usr/bin/env node
// Fixes from the Social template audit (project-docs/template-audit-social.md):
//   1. two players with the same 2-3 stats on one line ("LeBron 27.1 PPG 7.4
//      RPG 7.3 APG, Jordan 30.1 PPG ...") are a Stat Table (both players), not
//      one player's Player Stats; exactly 4 shared stats stay the Head-to-Head;
//      one player's two games never become two rows;
//   2. a headline with bullet facts whose record sits in a bullet ("The Rams
//      are 6-6") leads with the bullet card, not Team Record / Score; a record
//      in the headline is still a result;
//   3. Design from a brief puts a Long Quote's speaker on its name tag (it used
//      to read "BY ES STAFF" under a player's words); no named speaker: a new
//      design gets the default tag (2026-12-04 follow-up, frameup-spec.js
//      applyNameTag; more in scripts/test-long-quote-speaker.mjs);
//   4. every logo-library file is a real WebP (nba/mil.webp was 0 bytes):
//      covered in scripts/test-logo-library.mjs.
// No AI, no network: frameup-brief-core.js in Node, frameup-brief-apply.js in a vm.
// Run: node scripts/test-social-template-audit.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const Core = require(path.join(ROOT, 'frameup-brief-core.js'));
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed += 1; };
const eq = (a, b, what) => { assert.deepEqual(a, b, what); passed += 1; };
const first = brief => Core.shortlist(brief, 'instagram')[0]?.value;
const has = (brief, value) => Core.shortlist(brief, 'instagram').some(item => item.value === value);

// ─── 1. Two players, the same 2-3 stats, one line ─────────────────────────
{
  const brief = 'LeBron vs Jordan at 30: LeBron 27.1 PPG 7.4 RPG 7.3 APG 4 rings, Jordan 30.1 PPG 6.2 RPG 5.3 APG 6 rings';
  const ask = Core.readAsk(brief);
  eq(ask.format, 'stat-rows', 'two players x 3 stats: stat rows');
  eq(ask.statRows.columns, ['PPG', 'RPG', 'APG'], 'the brief\'s own labels are the columns');
  eq(ask.statRows.rows, [{ name: 'LeBron', stats: ['27.1', '7.4', '7.3'] }, { name: 'Jordan', stats: ['30.1', '6.2', '5.3'] }], 'one row a player, values verbatim');
  eq(first(brief), 'stat-table', 'the Stat Table leads');
  ok(!has(brief, 'stats-single-ent') && !has(brief, 'player-stat-line'), 'no one-player stat template for a two-player comparison');
  const fill = Core.rulesFill('instagram', 'stat-table', brief);
  ok(fill && fill.rows.length === 2, 'free mode fills both rows');
  const checked = Core.checkFields('instagram', 'stat-table', fill);
  ok(!checked.error, `the filled table passes the checker (${checked.error || ''})`);

  const two = 'Josh Allen 3,200 YDS 28 TD vs Lamar Jackson 3,050 YDS 30 TD';
  eq(Core.readAsk(two).statRows?.rows.map(r => r.name), ['Josh Allen', 'Lamar Jackson'], 'two stats each, full names');
  eq(first(two), 'stat-table', 'two stats each: the Stat Table leads');

  // Exactly 4 shared stats: still the Head-to-Head.
  const h2h = 'Allen 300 YDS 3 TD 1 INT 110 RTG, Mahomes 280 YDS 2 TD 0 INT 105 RTG';
  eq(Core.readAsk(h2h).format, 'comparison', '4 shared stats: comparison');
  eq(first(h2h), 'stats-double-ent', '4 shared stats: Head-to-Head leads');

  // One player's two games ("he had") never become two rows.
  const one = 'SGA: 45 PTS, 8 REB, 9 AST. Last game he had 30 PTS, 5 REB, 7 AST';
  ok(!Core.readAsk(one).statRows, 'one player, two games: no stat rows');
  eq(Core.readAsk(one).format, 'stats', 'one player, two games: a stat line');
  // Different labels per player: no table.
  ok(!Core.readAsk('Jalen Brunson 44 PTS 8 AST and Josh Hart 20 PTS 12 REB').statRows, 'different labels: no stat rows');
  // The slash lines still read as before.
  eq(first('Sixers stat leaders tonight: Maxey 38/5/9, Embiid 27/12/4, George 18/6/5'), 'stat-table', 'slash lines: the Stat Table');
}

// ─── 2. A record inside a bullet ──────────────────────────────────────────
{
  const brief = 'Aaron Donald has already completed 2 workouts with the Rams\n- Donald retired after the 2023 season with 111 career sacks\n- He was spotted at the team facility twice this week\n- Sean McVay said the door is always open\n- The Rams are 6-6';
  eq(Core.readAsk(brief).format, 'bullets', 'a record in a bullet: still the bullet facts');
  eq(first(brief), 'asap-template-1', 'the bullet card leads');
  const fill = Core.rulesFill('instagram', 'asap-template-1', brief);
  eq(fill?.rows.length, 4, 'every bullet is a row');
  ok(fill.rows.includes('The Rams are 6-6'), 'the record bullet is kept word for word');

  const headlineRecord = 'Lions improve to 12-1 with a win over the Packers\n- Jared Goff threw for 300 yards\n- Detroit has won 11 straight';
  eq(Core.readAsk(headlineRecord).format, 'result', 'a record in the headline: still a result');
  eq(first(headlineRecord), 'team-record', 'a record in the headline: Team Record leads');
  eq(first('The Detroit Lions are 12-1, their best start in franchise history'), 'team-record', 'a plain record: Team Record');
}

// ─── 3. Long Quote: the speaker on the name tag ────────────────────────────
{
  const makeEditor = () => {
    const input = { value: 'BY ES STAFF' };
    const ctx = {
      console, setTimeout, clearTimeout, Promise,
      requestAnimationFrame: fn => setTimeout(fn, 0),
      FrameUpBriefCore: Core,
      // The spec bridge sets the tag (frameup-spec.js applyNameTag, run for real below).
      FrameUpSpec: { SUPPORTED: ['cover', 'quote', 'long-quote'], apply: async spec => ctx.applyNameTag(spec), ready: async () => {} },
      LONG_QUOTE_TEMPLATE: { byline: { defaultText: 'BY ES STAFF' } },
      activeWorkspace: 'instagram',
      state: { longQuoteName: 'BY ES STAFF', postType: 'long-quote' },
      document: { readyState: 'complete', fonts: { ready: Promise.resolve() }, getElementById: id => (id === 'long-quote-name' ? input : null), querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
      addEventListener: () => {},
      render: () => {},
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    const spec = read('frameup-spec.js');
    vm.runInContext(`${spec.slice(spec.indexOf('  function applyNameTag(spec) {'), spec.indexOf('  // ── Team graphic'))}\nwindow.applyNameTag = applyNameTag;`, ctx, { filename: 'frameup-spec.js#applyNameTag' });
    vm.runInContext(read('frameup-brief-apply.js'), ctx, { filename: 'frameup-brief-apply.js' });
    return { ctx, input };
  };
  const text = 'I have never been part of a locker room that believes in each other like this one does.';
  {
    const { ctx, input } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow({ template: 'long-quote', fields: { text }, lines: [text] }, { workspace: 'instagram', brief: `Mahomes on the locker room: "${text}"`, subject: 'Patrick Mahomes' });
    eq(ctx.state.longQuoteName, 'PATRICK MAHOMES', 'the speaker (full name from the subject) is the name tag');
    eq(input.value, 'PATRICK MAHOMES', 'the panel field shows it');
  }
  {
    const { ctx } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow({ template: 'long-quote', fields: { text }, lines: [text] }, { workspace: 'instagram', brief: `Travis Kelce after the game: "${text}"`, subject: 'Patrick Mahomes' });
    eq(ctx.state.longQuoteName, 'TRAVIS KELCE', 'the brief\'s speaker wins over a subject with another surname');
  }
  {
    const { ctx } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow({ template: 'long-quote', fields: { text }, lines: [text] }, { workspace: 'instagram', brief: `"${text}"`, subject: '' });
    eq(ctx.state.longQuoteName, 'BY ES STAFF', 'no named speaker: the default tag (a new design; edits: scripts/test-long-quote-speaker.mjs)');
  }
  {
    const { ctx } = makeEditor();
    await ctx.FrameUpBriefApply.applyNow({ template: 'quote', fields: {}, lines: ['WE ARE NOT', 'DONE YET'] }, { workspace: 'instagram', brief: 'Mahomes: "We are not done yet"', subject: 'Patrick Mahomes' });
    eq(ctx.state.longQuoteName, 'BY ES STAFF', 'other templates leave the Long Quote tag alone');
  }
}

// ─── 5. Brief templates (2026-12-05): row highlight, 4 tweets, quote people ─
{
  const T4 = require(path.join(ROOT, 'social-templates-4.js'));
  const makeEditor = (postType, extra = {}) => {
    const synced = [];
    const ctx = {
      console, setTimeout, clearTimeout, Promise,
      requestAnimationFrame: fn => setTimeout(fn, 0),
      FrameUpBriefCore: Core,
      ESSocialTemplates4: T4,
      FrameUpSpec: { SUPPORTED: ['listicle-type-1', 'listicle-type-2'], apply: async () => {}, ready: async () => {}, brand: () => {} },
      activeWorkspace: 'instagram',
      state: { postType, ...extra },
      document: { readyState: 'complete', fonts: { ready: Promise.resolve() }, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} },
      addEventListener: () => {},
      render: () => {},
      syncListicleControls: () => synced.push(1), syncListicleType2Controls: () => synced.push(2), syncMultiTweetFields: () => synced.push(3),
      switchInstagramPostType: () => {}, activateWorkspace: () => {}, call: () => {},
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('frameup-brief-apply.js'), ctx, { filename: 'frameup-brief-apply.js' });
    return { ctx, synced };
  };
  const rows = ['Owen Larch', 'Matthias Kepler', 'Rui Okafor'].map((entity, i) => ({ rank: String(i + 1), entity, subtitle: 'Team', highlight: '' }));
  {
    // The person's spelling differs from the row ("Mathias"): the row still matches.
    const { ctx, synced } = makeEditor('listicle-type-2', { listicleType2Data: { title: 'T', rows: rows.map(r => ({ ...r })) } });
    await ctx.FrameUpBriefApply.applyNow({ template: 'listicle-type-2', fields: {}, listicle: {} }, { workspace: 'instagram', brief: 'Top 3 keepers\n1. Owen Larch\n2. Matthias Kepler\n3. Rui Okafor\n(highlight Mathias Kepler in teal)' });
    eq(ctx.state.listicleType2Data.rows.map(r => r.highlight), ['', '#0FA3A3', ''], 'the brief\'s highlight colours the matched row only');
    ok(synced.includes(2), 'the ranked list panel re-syncs');
  }
  {
    const { ctx } = makeEditor('listicle-type-1', { listicleData: { title: 'T', rows: rows.map(r => ({ ...r })) } });
    await ctx.FrameUpBriefApply.applyNow({ template: 'listicle-type-1', fields: {}, listicle: { highlight: { row: 'rui okafor', color: '#123456' } } }, { workspace: 'instagram', brief: 'x' });
    eq(ctx.state.listicleData.rows.map(r => r.highlight), ['', '', '#123456'], 'a plan highlight (hex) lands on its row');
  }
  {
    const { ctx } = makeEditor('listicle-type-1', { listicleData: { title: 'T', rows: rows.map(r => ({ ...r })) } });
    await ctx.FrameUpBriefApply.applyNow({ template: 'listicle-type-1', fields: {}, listicle: { highlight: { row: 'Nobody Here', color: 'red' } } }, { workspace: 'instagram', brief: 'x' });
    eq(ctx.state.listicleData.rows.map(r => r.highlight), ['', '', ''], 'a highlight that names no row changes nothing');
  }
  {
    // Integration (2026-12-05): a later slide's own directions from the server plan reach the page.
    const { ctx } = makeEditor('listicle-type-2', { listicleType2Data: { title: 'T', rows: rows.map(r => ({ ...r })) } });
    const slots = [];
    ctx.switchInstagramSlide = slot => slots.push(slot);
    const out = {};
    const n = await ctx.FrameUpBriefApply.applySlides([{ n: 2, slot: 1, option: { template: 'listicle-type-2', fields: {}, listicle: {} }, directions: { highlight: [{ text: 'Rui Okafor', color: 'teal' }] } }], () => ({ workspace: 'instagram', brief: 'SLIDE 1 - a\nSLIDE 2 - b' }), task => task(), out);
    eq(n, 1, 'applySlides: the slide is filled');
    eq(ctx.state.listicleType2Data.rows.map(r => r.highlight), ['', '', '#0FA3A3'], 'applySlides: the slide\'s own highlight direction colours its row');
    eq([...out.slots], [1], 'applySlides: the slot is recorded');
  }
  {
    // A tweet card shows its own slide's posts: option.tweets first, else the slide's links.
    const posts = [1, 2, 3, 4].map(i => ({ url: `https://x.com/a${i}/status/10${i}`, authorName: `A${i}`, handle: `a${i}`, text: `post ${i}` }));
    const { ctx } = makeEditor('twitter-multi', { multiTweets: [null, null, null, null] });
    ctx.createTweetQuoteDefaults = () => ({});
    await ctx.FrameUpBriefApply.applyNow({ template: 'twitter-multi', fields: { headline: 'H' }, tweets: posts.slice(2) }, { workspace: 'instagram', brief: 'x', tweets: posts });
    eq([...ctx.state.multiTweets].filter(Boolean).map(t => t.text), ['post 3', 'post 4'], 'tweet card: the option\'s own posts win over the brief-wide list');
    const two = makeEditor('twitter-multi', { multiTweets: [null, null, null, null] }).ctx;
    two.createTweetQuoteDefaults = () => ({});
    await two.FrameUpBriefApply.applyNow({ template: 'twitter-multi', fields: { headline: 'H' } }, { workspace: 'instagram', brief: 'x', tweets: posts, slideTweets: ['https://twitter.com/a2/status/102?s=20', 'https://x.com/a4/status/104'] });
    eq([...two.state.multiTweets].filter(Boolean).map(t => t.text), ['post 2', 'post 4'], 'tweet card: the slide\'s links pick its posts from the fetched list');
  }
  // Generate's own listicle check keeps a highlight that names a row.
  const Gen = require(path.join(ROOT, 'netlify/functions/es-generate.js'));
  const check = Gen.checkFields || Gen._test?.checkFields;
  if (check) {
    const out = check('listicle-type-2', { title: 'Top three', rows: rows.map(r => ({ rank: r.rank, entity: r.entity, subtitle: 'Team' })), highlight: { row: 'Kepler', color: 'green' } });
    eq(out.listicle?.highlight, { row: 'Matthias Kepler', color: '#13A538' }, 'es-generate keeps the highlight on the matched entity');
  }
  // Stat Table's checker keeps it too.
  const st = Core.checkFields('instagram', 'stat-table', { title: 'Leaders tonight', columns: ['PTS'], rows: [{ name: 'Ada Brooks', stats: ['31'] }, { name: 'Cy Moreno', stats: ['22'] }], highlight: { row: 'cy moreno', color: 'Orange' } });
  eq(st.fields.highlight, { row: 'Cy Moreno', color: '#F26B1D' }, 'stat table: the highlight names its row, colour as a hex');
  // Multiple Tweets takes up to 4 posts.
  ok(/data-multi-tweet="3"/.test(read('index.html')), 'index.html: a 4th tweet slot');
  ok(/slice\(0, 4\)\.map\(tweetCard\)/.test(read('frameup-brief-apply.js')), 'apply: up to 4 posts on Multiple Tweets');
}

// ─── 4. Wiring ─────────────────────────────────────────────────────────────
ok(/<script src="frameup-brief\.js\?v=20\d{6}-[a-z0-9]+"><\/script>/.test(read('index.html')), 'index.html: frameup-brief.js with a dated cache key (it loads -core / -apply at its own key)');

console.log(`social template audit: ${passed} checks passed`);
