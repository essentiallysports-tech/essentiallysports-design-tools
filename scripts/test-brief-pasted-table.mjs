// A Google Doc brief with a ranking table (live 2026-12-04, NFL Week 13 QB
// rankings): the doc's labels are not the headline, every player name is kept,
// the logo is looked up from the Team column, "— 1" keeps its em dash and a
// long column header is shortened to words that still mean something.
// No network, no AI: readIntent / buildPastedList / Generate's field check.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CORE = require('../frameup-brief-core.js');
const I = require('../netlify/functions/_brief-intent.js');
const GEN = require('../netlify/functions/es-generate.js').briefKit;
const L = require('../logo-library.js');

const ROWS = [
  ['1', 'Bengals', 'Joe Burrow', '— 1'], ['2', 'Cowboys', 'Dak Prescott', '▲ 5'], ['3', 'Chiefs', 'Patrick Mahomes', '▲ 4'],
  ['4', 'Texans', 'C.J. Stroud', '▲ 7'], ['5', 'Bears', 'Caleb Williams', '▲ 12'], ['6', 'Lions', 'Jared Goff', '▲ 8'],
  ['7', 'Jaguars', 'Trevor Lawrence', '▲ 9'], ['8', 'Packers', 'Jordan Love', '▼ 3'], ['9', 'Vikings', 'Kirk Cousins', '▲ 10'],
  ['10', 'Panthers', 'Bryce Young', '▲ 11'],
];
const HEAD = ['Rank', 'Team', 'Player', 'Last Week’s Rank'];
const DOC = 'SLIDE 1\nHEADLINE:\nNFL WEEK 13 QB RANKINGS\n';
const LINKS = 'https://www.essentiallysports.com/nfl-week-thirteen-qb-rankings-dak-prescott-climbs/\nREFERENCE: https://www.instagram.com/p/DgIAyvTDq91/?img_index=3\n';
const BRIEFS = {
  'one cell a line (Google Doc table)': DOC + [HEAD, ...ROWS].flat().join('\n'),
  'tab rows (sheet)': DOC + [HEAD, ...ROWS].map(row => row.join('\t')).join('\n'),
  'with the article and reference links': LINKS + DOC + [HEAD, ...ROWS].flat().join('\n'),
  'pipes, "Headline: ..." on one line': 'Slide 1 - \nHeadline: NFL WEEK 13 QB RANKINGS\n' + [HEAD, ...ROWS].map(row => row.join(' | ')).join('\n'),
};

let checks = 0;
for (const [name, brief] of Object.entries(BRIEFS)) {
  const ask = CORE.readAsk(brief);
  assert.equal(ask.format, 'listicle', `${name}: a ranking`);
  assert.equal(ask.table?.title, 'NFL WEEK 13 QB RANKINGS', `${name}: the doc labels and links are not the title`);
  const intent = I.readIntent(brief);
  const design = I.buildPastedList(intent);
  assert.equal(design.postType, 'listicle-type-1', `${name}: Rankings Table`);
  assert.equal(design.fields.title, 'NFL WEEK 13 QB RANKINGS', `${name}: headline`);
  assert.deepEqual([design.fields.entityHeader, design.fields.metric1Header, design.fields.metric2Header], ['Team', 'Player', 'Last Week'], `${name}: headers`);
  design.fields.rows.forEach((row, i) => {
    assert.equal(row.entity, ROWS[i][1], `${name}: row ${i + 1} team`);
    assert.equal(row.metric1, ROWS[i][2], `${name}: row ${i + 1} keeps the player's whole name`);
    assert.equal(row.metric2, ROWS[i][3], `${name}: row ${i + 1} keeps the move as written`);
    assert.equal(row.team, ROWS[i][1], `${name}: row ${i + 1} logo from the Team column`);
    assert.ok(L.findTeam(row.team, intent.sport || 'NFL'), `${name}: ${row.team} has an NFL logo`);
    checks += 5;
  });
  // The design passes the same field check the server runs on it.
  const checked = GEN.checkFields('listicle-type-1', design.fields);
  assert.ok(!checked.error, `${name}: ${checked.error}`);
  assert.equal(checked.fields.rows[0].metric2, '— 1', `${name}: the em dash survives the field check`);
  assert.equal(checked.fields.rows[2].metric1, 'Patrick Mahomes', `${name}: 15-letter names survive the field check`);
  checks += 8;
}

// Without a Team header the middle column is still the team (older behaviour).
const plain = I.buildPastedList(I.readIntent('NBA 3PT leaders\n' + [['Rank', 'Player', 'Team', '3PM'], ['1', 'Stephen Curry', 'Warriors', '402'], ['2', 'Klay Thompson', 'Warriors', '301'], ['3', 'Damian Lillard', 'Trail Blazers', '270']].map(r => r.join('\t')).join('\n')));
assert.deepEqual(plain.fields.rows.map(row => row.team), ['Warriors', 'Warriors', 'Trail Blazers']);
assert.equal(plain.fields.metric2Header, '3PM');
// Other dashes still become hyphens (fonts / AI hyphens), only the em dash is kept.
assert.equal(GEN.checkFields('listicle-type-1', { title: 'T', entityHeader: 'A', metric1Header: 'B', metric2Header: 'C', rows: [1, 2, 3].map(n => ({ rank: String(n), entity: `E${n}`, metric1: '‑5', metric2: '– 2' })) }).fields.rows[0].metric2, '- 2');
// Header shortening.
for (const [raw, want] of [["Last Week's Rank", 'Last Week'], ['Previous Week Ranking', 'Last Week'], ['Previous Ranking', 'Prev'], ['Change since last week', 'Change']]) {
  const d = I.buildPastedList(I.readIntent('Top QBs\n' + [['Rank', 'Player', raw], ['1', 'A B', '2'], ['2', 'C D', '1'], ['3', 'E F', '3']].map(r => r.join('\t')).join('\n')));
  assert.equal(d.fields.metric2Header, want, raw);
}
checks += 7;
console.log(`brief pasted table ok (${checks} checks)`);
