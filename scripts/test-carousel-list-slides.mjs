// List slides count as filled (index.html slideHasContent): a brief's 10-row
// Rankings Table carousel (live 2026-12-04) had no swipe button on slide 1,
// because slides that keep their words in rows read as empty. Runs the page's
// own functions (slideHasContent, slideRowData, carouselSwipeDefault) on the
// real data modules; no browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const grab = name => {
  const at = html.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `index.html has ${name}`);
  let depth = 0;
  for (let i = html.indexOf('{', at); i < html.length; i += 1) {
    if (html[i] === '{') depth += 1;
    else if (html[i] === '}' && (depth -= 1) === 0) return html.slice(at, i + 1);
  }
  throw new Error(`unclosed ${name}`);
};

const ESListicle = require('../listicle-data.js');
const ESListicleType2 = require('../listicle-type2-data.js');
const ESAsapTemplate1 = require('../asap-template-data.js');
const ESStatTemplates = require('../social-stat-templates.js');
const ctx = { ESListicle, ESListicleType2, ESAsapTemplate1, ESStatTemplates, window: {}, instagramSlideStates: [] };
vm.createContext(ctx);
vm.runInContext(['slideHasContent', 'slideRowData', 'getFilledSlideIndexes', 'carouselSwipeDefault'].map(grab).join('\n'), ctx);

const blank = postType => ({ postType, lines: [], photo: null, listicleData: ESListicle.createDefaultListicleData(), listicleType2Data: ESListicleType2.createDefaultListicleData(), asapTemplate1Data: ESAsapTemplate1.createDefaultData(), playerStatLineData: ESStatTemplates.playerStatLine.createDefaultData(), teamRecordData: ESStatTemplates.teamRecord.createDefaultData() });
const rows = from => Array.from({ length: 5 }, (_, i) => ({ rank: String(from + i), entity: `Team ${from + i}`, metric1: `Player ${from + i}`, metric2: `▲ ${i + 2}` }));
const table = from => ({ ...blank('listicle-type-1'), listicleData: ESListicle.normalizeListicleData({ ...ESListicle.createDefaultListicleData(), title: 'NFL WEEK 13 QB RANKINGS', rows: rows(from) }) });

// Untouched templates stay empty; filled rows count.
for (const type of ['listicle-type-1', 'listicle-type-2', 'asap-template-1', 'player-stat-line', 'team-record', 'cover']) {
  assert.equal(ctx.slideHasContent(blank(type)), false, `${type}: the sample is not content`);
}
assert.equal(ctx.slideHasContent(table(1)), true, 'a filled Rankings Table is content');
const ranked = { ...blank('listicle-type-2'), listicleType2Data: ESListicleType2.updateListicleRow(ESListicleType2.createDefaultListicleData(), 0, { entity: 'Joe Burrow' }) };
assert.equal(ctx.slideHasContent(ranked), true, 'an edited Ranked List is content');
const bullets = { ...blank('asap-template-1'), asapTemplate1Data: ESAsapTemplate1.normalizeData({ ...ESAsapTemplate1.createDefaultData(), title: 'Aaron Donald is back' }) };
assert.equal(ctx.slideHasContent(bullets), true, 'an edited bullet card is content');
// Lines / photos still count as before.
assert.equal(ctx.slideHasContent({ ...blank('cover'), lines: ['HELLO'] }), true);
assert.equal(ctx.slideHasContent({ ...blank('cover'), photo: { src: 'x' } }), true);

// The carousel: ranks 1-5 and 6-10 -> the swipe button on slide 1 only.
ctx.instagramSlideStates = [table(1), table(6), blank('cover'), blank('cover'), blank('cover')];
vm.runInContext('var instagramSlideStates = this.instagramSlideStates;', ctx);
assert.deepEqual(vm.runInContext('getFilledSlideIndexes()', ctx), [0, 1]);
assert.equal(vm.runInContext('carouselSwipeDefault(0)', ctx), 'dark', 'slide 1 shows the swipe button');
assert.equal(vm.runInContext('carouselSwipeDefault(1)', ctx), 'none', 'the last slide does not');
// A single list post shows none.
vm.runInContext('instagramSlideStates = [this.one, this.e, this.e, this.e, this.e];', Object.assign(ctx, { one: table(1), e: blank('cover') }));
assert.equal(vm.runInContext('carouselSwipeDefault(0)', ctx), 'none', 'a single post has no swipe button');

console.log('carousel list slides ok');
