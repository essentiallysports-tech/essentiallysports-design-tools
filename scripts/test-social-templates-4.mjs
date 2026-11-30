#!/usr/bin/env node
// Stat Table, Bullets + Photo, Three-Up Panels, Power Rankings Grid
// (social-templates-4.js + social-templates-4-editor.js), in Node:
//   1. fields: defaults, limits, rows / columns / panels / bullets counts, a
//      long headline is cut on a word, never mid-word;
//   2. *emphasis* words, the photo crop (always covers its box, centres the
//      focus box), the ranking paste parser and moves, the grid for 32 / 30
//      teams, layouts inside the safe area and above the swipe button, the
//      ES chevron shape;
//   3. wiring: the dropdown, INSTAGRAM_POST_TYPES, the fields, default state,
//      script tags, picker groups and thumbnails, What's new;
//   4. the AI catalogue: brief-core shapes and checkers, the context pack,
//      the plan's slot roles, the rules shortlist on mocked eval briefs, and
//      Design from a brief end to end with the model mocked.
// No AI, no network, no browser (scripts/check-social-templates-4.mjs draws them).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = require('../social-templates-4.js');
const Core = require('../frameup-brief-core.js');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };

// ─── 1. Fields ─────────────────────────────────────────────────────────────
{
  eq(T.TYPES, ['stat-table', 'bullets-photo', 'three-up', 'power-rankings']);
  const st = T.statTable.createDefaultData();
  eq([st.title, st.league, st.columns, st.rows.length], ['UNSTOPPABLE ACROSS THE BOARD', 'nba', ['PTS', 'REB', 'AST'], 4], 'stat table defaults');
  ok(st.rows.every(r => r.stats.length === 3 && r.team === 'nba-phi' && r.photo.src === ''), 'rows: a value per column, team, empty photo');
  eq(T.statTable.setColumns(st, ['pts', 'reb', 'ast', 'stl', 'blk']).columns, ['PTS', 'REB', 'AST', 'STL'], 'columns: at most 4, upper case');
  eq(T.statTable.setColumns(st, ['yds']).rows[0].stats, ['31'], 'one column keeps the first value');
  eq(T.statTable.setColumns(st, []).columns.length, 3, 'never no column');
  let five = st;
  for (let i = 0; i < 4; i += 1) five = T.statTable.addRow(five);
  eq(five.rows.length, 5, 'rows: at most 5');
  let two = st;
  for (let i = 0; i < 4; i += 1) two = T.statTable.removeRow(two, 0);
  eq(two.rows.length, 2, 'rows: at least 2');
  eq(T.statTable.updateValue(st, 0, 1, '1234567').rows[0].stats[1], '123456', 'a value is at most 6 chars');
  eq(T.statTable.updateRow(st, 0, { name: 'x'.repeat(40) }).rows[0].name.length, 28, 'a name is at most 28 chars');
  eq(T.statTable.updateRow(st, 0, { team: 'not a team' }).rows[0].team, '', 'a team must be a logo id');
  eq(T.statTable.normalizeData({ rows: [{ name: 'Solo' }] }).rows.length, 2, 'one row is padded to two');
  const long = T.statTable.updateField(st, 'title', 'The Sixers stat leaders tonight in a wild double overtime win at home over Boston again');
  ok(long.title.length <= 80 && !/\s$/.test(long.title) && /AT HOME OVER$|OVER BOSTON$|HOME$/.test(long.title), `a long title is cut on a word (${long.title})`);

  const b = T.bulletsPhoto.createDefaultData();
  eq(b.bullets.length, 3, 'bullets default: 3');
  let four = T.bulletsPhoto.addBullet(T.bulletsPhoto.addBullet(b));
  eq(four.bullets.length, 4, 'bullets: at most 4');
  let one = T.bulletsPhoto.removeBullet(T.bulletsPhoto.removeBullet(T.bulletsPhoto.removeBullet(b, 0), 0), 0);
  eq(one.bullets.length, 1, 'bullets: at least 1');
  eq(T.stripEmphasis(T.bulletsPhoto.updateBullet(b, 0, `*${'word '.repeat(50)}*`).bullets[0]).length <= 170, true, 'a bullet is at most 170 chars (asterisks not counted)');

  const p = T.threeUp.createDefaultData();
  eq([p.title, p.panels.length, p.panels[1].caption], ['THE INJURY REPORT', 3, 'LOW BACK AND SCIATICA'], 'three-up defaults');
  eq(T.threeUp.addPanel(T.threeUp.addPanel(p)).panels.length, 4, 'panels: at most 4');
  eq(T.threeUp.removePanel(T.threeUp.removePanel(p, 0), 0).panels.length, 2, 'panels: at least 2');
  eq(T.threeUp.updatePanel(p, 0, { caption: 'y'.repeat(80) }).panels[0].caption.length, 48, 'a caption is at most 48 chars');

  const r = T.powerRankings.createDefaultData();
  eq([r.league, r.rows.length, r.rows[0].team, r.rows[1].change], ['nfl', 32, 'nfl-buf', '+2'], 'power rankings default: the NFL, 32 teams');
  ok(new Set(r.rows.map(x => x.team)).size === 32, 'every NFL team once');
}

// ─── 2. Emphasis, crop, ranking, grid, layouts, chevrons ───────────────────
{
  eq(T.parseEmphasis('He waited *three long years* for it').filter(w => w.em).map(w => w.text), ['three', 'long', 'years'], 'emphasis words');
  eq(T.parseEmphasis('in the *second round*, he').find(w => w.text === ','), { text: ',', em: false, tight: true }, 'punctuation sticks to the word before');
  eq(T.parseEmphasis('an *unclosed star').filter(w => w.em).length, 0, 'an unclosed * highlights nothing');
  eq(T.addEmphasis('He waited three long years', 10, 26), 'He waited *three long years*', 'Highlight wraps the selection');
  eq(T.stripEmphasis('a *b* c'), 'a b c');

  // The crop always covers its box (never a gap), whatever focus / zoom / pan.
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 400; i += 1) {
    const iw = 200 + rnd() * 3000, ih = 200 + rnd() * 3000, bw = 50 + rnd() * 600, bh = 50 + rnd() * 1000;
    const photo = T.normalizePhoto({ src: 'assets/x.webp', focus: rnd() > 0.3 ? { x: rnd() * 0.8, y: rnd() * 0.8, w: 0.05 + rnd() * 0.2, h: 0.05 + rnd() * 0.2 } : null, zoom: 1 + rnd() * 2, dx: rnd() * 2 - 1, dy: rnd() * 2 - 1 });
    const c = T.cropRect(iw, ih, bw, bh, photo, { share: rnd() > 0.5 ? 0.5 : 0, anchorY: 0.4 });
    ok(c.x <= 1e-6 && c.y <= 1e-6 && c.x + c.w >= bw - 1e-6 && c.y + c.h >= bh - 1e-6, `crop ${i} covers its box`);
  }
  passed -= 399; // count the sweep once
  const face = { x: 0.45, y: 0.1, w: 0.1, h: 0.2 };
  const c = T.cropRect(1000, 1000, 200, 200, T.normalizePhoto({ src: 'assets/x.webp', focus: face }), { share: 0.5, anchorY: 0.4 });
  const k = c.w / 1000;
  ok(Math.abs(c.x + 500 * k - 100) < 1 && Math.abs(c.y + 200 * k - 80) < 1 && Math.abs(200 * k - 100) < 1, `a headshot centres the face and sizes it to half the box (${JSON.stringify(c)})`);
  eq(T.normalizePhoto({ src: 'javascript:alert(1)' }).src, '', 'unsafe photo sources are dropped');
  const cut = T.normalizePhoto({ src: '/api/headshots?img=1', cutout: true, auto: 'Joel Embiid', colors: ['#006bb6', 'x'] });
  eq([cut.cutout, cut.auto, cut.colors], [true, 'Joel Embiid', ['#006BB6']], 'a headshot cut-out keeps its flag, the name it was found for and its team colours');
  const cr = T.cropRect(1040, 760, 200, 170, cut);
  ok(Math.abs(cr.y + cr.h - 170) < 1e-6 && cr.x <= 0 && cr.x + cr.w >= 200 - 1e-6, `a cut-out stands on the box's foot, full width (${JSON.stringify(cr)})`);
  ok(T.isPhotoSource('blob:http://x/1') && T.isPhotoSource('/api/es-image-search?image=a') && T.isPhotoSource('https://image-cdn.essentiallysports.com/a.jpg'), 'uploads, pool and CDN photos are allowed');

  const R = T.powerRankings;
  eq(['+2', '2', '↑2', '▲ 2', 'up 2', '-1', '↓1', 'down 1', '-', '—', '=', 'same', '', '0'].map(R.normalizeChange), ['+2', '+2', '+2', '+2', '+2', '-1', '-1', '-1', '', '', '', '', '', ''], 'moves');
  eq(R.changeOf('-3'), { dir: 'down', n: 3 });
  const parsed = R.parseRanking('1 Bills -, 2 Bears +2, 3 Lions -1, 4 Eagles (↑3), 5 Chiefs down 2, 6 Hogwarts +1', 'nfl');
  eq(parsed.rows.map(x => `${x.rank}:${x.team}:${x.change}`), ['1:nfl-buf:', '2:nfl-chi:+2', '3:nfl-det:-1', '4:nfl-phi:+3', '5:nfl-kc:-2'], 'a pasted ranking (one line)');
  eq(parsed.unknown, ['Hogwarts'], 'names that are not teams are reported');
  eq(R.parseRanking('1. Detroit Lions\n2. Kansas City Chiefs ▲2\n3 Niners -\n4 Packers (6-2) +1', 'nfl').rows.map(x => x.team), ['nfl-det', 'nfl-kc', 'nfl-sf', 'nfl-gb'], 'one team a line, records and nicknames');
  eq(R.parseRanking('1 Celtics\n2 Thunder +1', 'nba').rows.map(x => x.team), ['nba-bos', 'nba-okc'], 'the NBA');

  const g32 = R.gridFor(32, 980, 938, 10);
  const g30 = R.gridFor(30, 980, 938, 10);
  eq([g32.cols, g32.rows, g30.cols, g30.rows], [4, 8, 5, 6], 'NFL / NHL 4x8, NBA / MLB 5x6: no empty cell');
  ok(R.gridFor(10, 980, 938, 10).cellH <= R.gridFor(10, 980, 938, 10).cellW, 'a short list keeps card proportions');
  for (const swipe of [false, true]) {
    const bottom = swipe ? 1220 : 1300;
    const inFrame = b => b.x >= 50 - 1e-6 && b.x + b.w <= 1030 + 1e-6 && b.y >= 200 && b.y + b.h <= bottom + 1e-6;
    ok(R.layout(32, swipe).cells.every(inFrame) && R.layout(30, swipe).cells.every(inFrame), `grid cells inside the safe area (swipe ${swipe})`);
    ok(T.threeUp.layout(4, swipe).panels.every(inFrame) && T.threeUp.layout(2, swipe).panels.every(inFrame), `panels inside the safe area (swipe ${swipe})`);
    const bl = T.bulletsPhoto.layout(swipe);
    ok(inFrame(bl.photo) && bl.text.x + bl.text.w <= bl.photo.x - 30, `bullets photo in the frame, text left of it (swipe ${swipe})`);
    for (const cols of [1, 2, 3, 4]) {
      const L = T.statTable.layout(5, cols, swipe);
      ok(L.stats.colX[cols - 1] + L.stats.boxW <= 1030 + 1e-6 && L.name.x + L.name.w <= L.stats.x - 20 && L.rows[4].ruleY <= bottom + 1e-6, `stat table ${cols} col(s): boxes right-aligned, name clear of them (swipe ${swipe})`);
    }
  }
  eq(T.frameFor(196), { ruleY: 230, top: 260 }, 'rule 34px under a 2-line headline');
  eq(T.frameFor(110), { ruleY: 188, top: 218 }, 'a 1-line headline: under the ES mark');
  const polys = T.chevronPolys(0.34);
  ok(polys.length === 2 && polys.flat().every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1), 'the ES chevron: two arms in a unit box');
  eq(T.nameLines('Kelly Oubre Jr.'), ['Kelly', 'Oubre Jr.'], 'names over two lines');
  eq(T.nameLines('Shai Gilgeous-Alexander', true), ['Shai', 'Gilgeous-', 'Alexander'], 'a long hyphenated surname may break after the hyphen');
  eq(T.textLines('three-up', T.threeUp.createDefaultData()).slice(0, 3), ['THE INJURY REPORT', 'JOEL EMBIID', 'LEFT KNEE SORENESS'], 'text lines for the learning loop');
}

// ─── 3. Wiring ─────────────────────────────────────────────────────────────
{
  const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const editor = fs.readFileSync(path.join(ROOT, 'social-templates-4-editor.js'), 'utf8');
  const rows = [['stat-table', 'Stat Table', 'drawStatTablePost', 'statTableData', 'statTable'], ['bullets-photo', 'Bullets + Photo', 'drawBulletsPhotoPost', 'bulletsPhotoData', 'bulletsPhoto'], ['three-up', 'Three-Up Panels', 'drawThreeUpPost', 'threeUpData', 'threeUp'], ['power-rankings', 'Power Rankings Grid', 'drawPowerRankingsPost', 'powerRankingsData', 'powerRankings']];
  for (const [value, label, draw, key, api] of rows) {
    ok(index.includes(`<option value="${value}">${label}</option>`), `${value} in the Post Type dropdown`);
    ok(index.includes(`'${value}': {\n    label: '${label}',`) && index.includes(`render: ${draw},`), `${value} in INSTAGRAM_POST_TYPES`);
    ok(index.includes(`supportsSwipe: true,\n    maxLines: 0,\n    render: ${draw}`), `${value} supports the swipe button`);
    ok(editor.includes(`window.${draw} = ${draw};`) && editor.includes(`function ${draw}(ctx, W, H, s)`), `${draw} exists`);
    ok(index.includes(`id="${value}-fields"`), `${value} fields`);
    ok(index.includes(`${key}: ESSocialTemplates4.${api}.createDefaultData()`), `${value} default state`);
    eq(T.STATE_KEYS[value], key);
    const thumb = path.join(ROOT, `assets/template-thumbs/instagram-${value}.webp`);
    ok(fs.existsSync(thumb) && fs.statSync(thumb).size > 4000, `${value} thumbnail`);
    const head = fs.readFileSync(thumb).subarray(0, 30);
    ok(head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP', `${value} thumbnail is a webp`);
  }
  ok(/<script src="social-templates-4\.js\?v=[^"]+"><\/script>\n<script src="social-templates-4-editor\.js\?v=[^"]+"><\/script>/.test(index), 'both scripts load before the editor');
  ok(index.indexOf('social-templates-4-editor.js') < index.indexOf('const INSTAGRAM_POST_TYPES'), 'the draw functions exist before INSTAGRAM_POST_TYPES');
  ok(/window\.ESSocialTpl4\?\.syncAll\(isInstagram, activeType\)/.test(index) && /window\.ESSocialTpl4\?\.init\(\)/.test(index), 'panel sync and init hooks');
  ok(/ESSocialTpl4\?\.takePoolImage\(result\)/.test(index), 'the ES Image Pool picker fills slots');
  ok(/ESSocialTpl4\?\.isLoading\(\)/.test(index), 'export waits for slot photos');
  const picker = fs.readFileSync(path.join(ROOT, 'frameup-templates.js'), 'utf8');
  ok(/'stat-table'\]\]/.test(picker) && /'power-rankings', 'asap-template-1', 'bullets-photo', 'three-up'\]\]/.test(picker), 'picker groups (Browse)');
  const steps = fs.readFileSync(path.join(ROOT, 'frameup-panel-ux.js'), 'utf8');
  ok(/'team-record', 'stat-table'\]/.test(steps) && /'bullets-photo', 'three-up'\]/.test(steps), 'Steps picker groups');
  const notes = JSON.parse(fs.readFileSync(path.join(ROOT, 'tours/updates.json'), 'utf8'));
  const tagged = notes.entries.flatMap(entry => entry.templates || []).map(pair => pair.join(':'));
  ok(rows.every(([value]) => tagged.includes(`instagram:${value}`)), 'What\'s new tags all four New');
  ok(fs.existsSync(path.join(ROOT, 'project-docs/templates-social-4.md')), 'fields documented');
}

// ─── 4. The AI catalogue ───────────────────────────────────────────────────
{
  for (const id of T.TYPES) {
    const t = Core.TEMPLATES.instagram[id];
    ok(t && t.label === T.LABELS[id] && t.use && t.shape && !t.generate, `${id} in the brief catalogue with its purpose and fields`);
  }
  eq(Core.TEMPLATES.instagram['bullets-photo'].photo, true, 'bullets-photo takes the main photo');
  ok(['stat-table', 'three-up', 'power-rankings'].every(id => Core.TEMPLATES.instagram[id].photo === false), 'slot templates find their own photos');
  const fnDir = path.join(ROOT, 'netlify/functions');
  process.env.AI_GATEWAY_API_KEY = '';
  const quietWarn = console.warn; console.warn = () => {};
  const Ctx = require(path.join(fnDir, '_frameup-context.js'));
  console.warn = quietWarn;
  const pack = Ctx.fullContext().text;
  for (const id of T.TYPES) ok(Ctx.GUIDE[`instagram/${id}`]?.when && pack.includes(`- ${id}: ${T.LABELS[id]}`), `${id} in the context pack with when-to-use`);
  ok(/Stat Table/.test(pack) && /Power Rankings Grid/.test(pack) && /Three-Up Panels/.test(pack), 'the choosing rules name them');
  const prompt = Core.promptTemplates('instagram', T.TYPES);
  ok(T.TYPES.every(id => prompt.includes(`"${id}"`)) && /"columns"/.test(prompt) && /"panels"/.test(prompt) && /"change"/.test(prompt), 'the prompt lists their field shapes');
  const plan = fs.readFileSync(path.join(fnDir, '_brief-plan.js'), 'utf8');
  ok(/'stat-table': \{ title:/.test(plan) && /'bullets-photo': \{ title:/.test(plan), 'the plan knows their slot roles');
  ok(/stat-table/.test(fs.readFileSync(path.join(fnDir, 'brief-design.js'), 'utf8')), 'the design prompt says when to pick them');

  // Checkers.
  const good = Core.checkFields('instagram', 'stat-table', { title: 'Sixers stat leaders tonight', league: 'nba', columns: ['pts', 'reb', 'ast'], rows: [{ name: 'Jaylen Brown', stats: ['25', '11', '5'] }, { name: 'VJ Edgecombe', stats: ['21', '3', '5'] }] });
  ok(good.fields && good.fields.columns.join() === 'PTS,REB,AST' && good.lines.includes('25 PTS'), 'stat table: checked, numbers kept with their labels');
  ok(Core.checkFields('instagram', 'stat-table', { title: 'x', columns: ['PTS'], rows: [] }).error, 'stat table: a title and 2-5 rows');
  ok(Core.checkFields('instagram', 'stat-table', { title: 'Title here', columns: ['PTS', 'REB'], rows: [{ name: 'A B', stats: ['1'] }, { name: 'C D', stats: ['2', '3'] }] }).error, 'stat table: one value per column');
  ok(Core.checkFields('instagram', 'bullets-photo', { title: 'He waited', bullets: ['He waited *three years* for this'] }).fields, 'bullets: checked');
  ok(Core.checkFields('instagram', 'bullets-photo', { title: 'He waited', bullets: [] }).error, 'bullets: 1-4');
  ok(Core.checkFields('instagram', 'three-up', { title: 'The injury report', panels: [{ name: 'Joel Embiid', caption: 'Knee' }, { name: 'Paul George', caption: 'Back' }] }).fields, 'three-up: checked');
  ok(Core.checkFields('instagram', 'three-up', { title: 'The injury report', panels: [{ name: 'Joel Embiid', caption: 'Knee' }] }).error, 'three-up: 2-4 panels');
  const teams = ['Bills', 'Bears', 'Lions', 'Eagles', 'Chiefs', 'Rams', 'Ravens', 'Seahawks', 'Packers', 'Broncos'];
  const pr = Core.checkFields('instagram', 'power-rankings', { title: 'NFL week 9 power rankings', league: 'nfl', rows: teams.map((team, i) => ({ rank: i + 1, team, change: i % 3 ? '+1' : '-' })) });
  ok(pr.fields && pr.fields.rows.length === 10 && pr.fields.rows[0].team === 'nfl-buf', 'power rankings: team names resolved to logos');
  ok(/at least 8/.test(Core.checkFields('instagram', 'power-rankings', { title: 'NFL week 9 power rankings', league: 'nfl', rows: [{ team: 'Bills' }, { team: 'Hogwarts' }] }).error), 'power rankings: real teams, 8+');
  ok(/league/.test(Core.checkFields('instagram', 'power-rankings', { title: 'NFL week 9', league: 'xfl', rows: [] }).error), 'power rankings: a known league');

  // Mocked eval cases: the rules shortlist (no AI) leads with the right template.
  const CASES = [
    ['Sixers stat leaders tonight: Brown 25/11/5, Edgecombe 21/3/5, Maxey 18/4/9', 'stat-table'],
    ['Lakers top performers: LeBron James 28/9/11, Austin Reaves 22/4/6, Luka Doncic 31/8/9 (PTS/REB/AST)', 'stat-table'],
    ['Tyrese Maxey: 31 PTS, 5 REB, 8 AST\nJoel Embiid: 27 PTS, 11 REB, 6 AST', 'stat-table'],
    ['NFL week 9 power rankings', 'power-rankings'],
    ['nba power rankings, week 5', 'power-rankings'],
    ['The injury report: Embiid - left knee soreness, George - low back and sciatica, McCain - right thumb', 'three-up'],
    ['Sixers injury report before tonight', 'three-up'],
    // Unchanged: short lists, single stat lines, scores.
    ['week 12 nfl power rankings top 10', 'listicle-type-2'],
    ['Power rankings, week 12:\n1. Lions\n2. Chiefs\n3. Bills\n4. Eagles\n5. Ravens', 'listicle-type-2'],
    ['LeBron James drops 41 points, 12 assists and 9 rebounds as the Lakers beat the Suns', 'player-stat-line'],
    ['Chiefs beat the Bills 31-28', 'team-record'],
  ];
  for (const [brief, want] of CASES) {
    const list = Core.shortlist(brief, 'instagram');
    eq(list[0]?.value, want, `eval: "${brief.slice(0, 50)}" -> ${want} (${list.map(x => x.value).join(', ')})`);
  }
  eq(Core.readAsk('Sixers stat leaders tonight: Brown 25/11/5, Edgecombe 21/3/5').statRows.rows.map(r => r.name), ['Brown', 'Edgecombe'], 'stat rows read from the brief');
  eq(Core.readAsk('NFL week 9 power rankings').grid, { league: 'nfl' }, 'the grid ask and its league');
  ok(Core.readAsk('NFL week 9 power rankings').needsResearch, 'a ranking the brief does not give is researched');
  ok(Core.shortlist('Make a headline with bullets\nHEADLINE: He had to wait his turn\n- Drafted in the second round\n- Two years as a backup\n- Now the starter', 'instagram').some(x => x.value === 'bullets-photo'), 'a headline with bullets offers Bullets + Photo too');
  // Rules fills (free mode): only the brief's own words and numbers.
  eq(Core.rulesFill('instagram', 'stat-table', 'Sixers stat leaders tonight: Brown 25/11/5, Edgecombe 21/3/5'), { title: 'Sixers stat leaders tonight', league: 'nba', columns: ['PTS', 'REB', 'AST'], rows: [{ name: 'Brown', stats: ['25', '11', '5'] }, { name: 'Edgecombe', stats: ['21', '3', '5'] }] }, 'free mode: stat table from the brief');
  const filled = Core.rulesFill('instagram', 'power-rankings', 'NFL week 9 power rankings\n' + teams.map((t, i) => `${i + 1}. ${t}${i === 1 ? ' +2' : ''}`).join('\n'));
  ok(filled && filled.league === 'nfl' && filled.rows.length === 10 && filled.rows[1].change === '+2', 'free mode: a pasted ranking fills the grid');
  eq(Core.rulesFill('instagram', 'power-rankings', 'NFL week 9 power rankings'), null, 'free mode: no ranking, no grid');
  eq(Core.rulesFill('instagram', 'three-up', 'The injury report\nJoel Embiid - left knee soreness\nPaul George - low back and sciatica'), { title: 'The injury report', panels: [{ name: 'Joel Embiid', caption: 'left knee soreness' }, { name: 'Paul George', caption: 'low back and sciatica' }] }, 'free mode: panels from the brief');
}

// ─── 5. Design from a brief, end to end (model mocked) ─────────────────────
{
  for (const name of ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'AI_FAIL_CLOSED', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'ES_MCP_ACCESS_TOKEN', 'ES_MCP_REFRESH_TOKEN', 'ES_MCP_CLIENT_ID', 'SLACK_AI_ALERTS_WEBHOOK_URL']) delete process.env[name];
  process.env.AI_GATEWAY_API_KEY = 'gw-test';
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async url => {
    const href = String(url);
    if (href.endsWith('/rpc/frameup_my_ai_spend')) return reply(200, [{ total_usd: 0, by_feature: {}, calls: 1 }]);
    if (href.endsWith('/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: 0 }]);
    if (href.endsWith('/rpc/frameup_my_ai_calls_last_hour')) return reply(200, 0);
    if (href.includes('/rest/v1/')) return reply(200, null);
    if (href.includes('/wp-json/wp/v2/')) return reply(200, []);
    if (href.startsWith('https://ai-gateway.vercel.sh/')) throw new Error('stop: a real AI call was attempted');
    throw new Error(`offline in tests: ${href}`);
  };
  const authPath = path.join(ROOT, 'netlify/functions/_supabase-auth.js');
  const realAuth = require(authPath);
  require.cache[authPath].exports = { ...realAuth, authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }), verifyEsUser: async () => ({ ok: true, user: { id: 'u1', email: 'designer@essentiallysports.com' } }) };
  const quiet = { error: console.error, warn: console.warn, log: console.log };
  console.error = () => {}; console.warn = () => {};
  const Brief = require('../netlify/functions/brief-design.js');
  const D = Brief._test;
  let queue = [];
  const prompts = [];
  D.deps.aiText = async args => { prompts.push(args); const next = queue.shift(); if (!next) throw new Error('no mock reply left'); return { text: JSON.stringify(next), cost: 0.001, model: 'mock' }; };
  D.deps.findPhotos = async () => ({ ok: true, cost: 0, photos: [] });
  D.deps.esCoverage = async () => ({ articles: [] });
  const call = async body => { const res = await Brief.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) }); return { status: res.statusCode, body: JSON.parse(res.body) }; };

  const STAT = { template: 'stat-table', why: 'Three players, the same three numbers', fields: { title: 'Sixers stat leaders tonight', league: 'nba', team: 'Philadelphia 76ers', columns: ['PTS', 'REB', 'AST'], rows: [{ name: 'Brown', stats: ['25', '11', '5'] }, { name: 'Edgecombe', stats: ['21', '3', '5'] }, { name: 'Maxey', stats: ['18', '4', '9'] }] } };
  const TABLE = { template: 'listicle-type-1', why: 'A table', fields: { title: 'Sixers leaders', entityHeader: 'PLAYER', metric1Header: 'PTS', metric2Header: 'REB', rows: [{ rank: '1', entity: 'Brown', metric1: '25', metric2: '11' }, { rank: '2', entity: 'Edgecombe', metric1: '21', metric2: '3' }, { rank: '3', entity: 'Maxey', metric1: '18', metric2: '4' }] } };
  queue.push({ subject: '', sport: 'NBA', team: 'Philadelphia 76ers', options: [STAT, TABLE] });
  let res = await call({ mode: 'design', workspace: 'instagram', brief: 'Sixers stat leaders tonight: Brown 25/11/5, Edgecombe 21/3/5, Maxey 18/4/9' });
  ok(res.status === 200 && res.body.options?.[0]?.template === 'stat-table', `brief design: the stat line brief leads with the Stat Table (${JSON.stringify(res.body.options?.map(o => o.template) || res.body)})`);
  ok(/stat-table/.test(prompts[0]?.system || '') && /"columns"/.test(prompts[0]?.system || ''), 'brief design: the model sees the Stat Table and its fields');
  ok(/Shortlist[^\n]*stat-table/.test(prompts[0]?.messages?.[0]?.content || ''), 'brief design: the rules shortlist leads with it');

  // An invented number is never kept.
  queue = [{ subject: '', sport: 'NBA', team: '', options: [{ ...STAT, fields: { ...STAT.fields, rows: STAT.fields.rows.map((r, i) => (i ? r : { ...r, stats: ['52', '11', '5'] })) } }] }, { subject: '', sport: 'NBA', team: '', options: [STAT] }];
  prompts.length = 0;
  res = await call({ mode: 'design', workspace: 'instagram', brief: 'Sixers stat leaders tonight: Brown 25/11/5, Edgecombe 21/3/5, Maxey 18/4/9' });
  ok(res.status === 200 && !JSON.stringify(res.body.options || []).includes('"52"'), 'brief design: an invented stat is dropped or repaired');

  // Power rankings: the grid leads.
  const PR = { template: 'power-rankings', why: 'The whole league', fields: { title: 'NFL week 9 power rankings', league: 'nfl', rows: ['Bills', 'Bears', 'Lions', 'Eagles', 'Chiefs', 'Rams', 'Ravens', 'Seahawks', 'Packers', 'Broncos'].map((team, i) => ({ rank: i + 1, team, change: '-' })) } };
  queue = [{ subject: '', sport: 'NFL', team: '', options: [PR] }];
  prompts.length = 0;
  res = await call({ mode: 'design', workspace: 'instagram', brief: 'NFL week 9 power rankings:\n1 Bills\n2 Bears\n3 Lions\n4 Eagles\n5 Chiefs\n6 Rams\n7 Ravens\n8 Seahawks\n9 Packers\n10 Broncos' });
  const lead = res.body.options?.[0];
  ok(res.status === 200 && lead?.template === 'power-rankings' && lead.fields.rows[0].team === 'nfl-buf', `brief design: the power rankings brief opens the grid (${JSON.stringify(res.body.options?.map(o => o.template) || res.body).slice(0, 200)})`);
  Object.assign(console, quiet);
}

console.log(`social templates 4: ${passed} checks passed`);
