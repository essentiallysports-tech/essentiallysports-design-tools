// Edit with AI eval bank (scripts/test-brief-edit.mjs runs it, mocked, $0).
// Each case: an instruction on a design -> the patch type a good edit returns.
//   route   'local' (done in the page, no AI), 'fast' (Sonnet) or 'reason' (Opus)
//   copy    what the copy rule allows: 'none' | 'add' | 'edit'
//   kind    the patch's main kind (frameup-brief-edit-core.js kindOf):
//           style | copy | template | photo | slides | none
//   model   for AI routes: a well-behaved model reply (the server must turn it
//           into a patch of that kind); 'bad' replies check what is refused.
// Facts here are test inputs, not claims.
export const BRIEF = 'LeBron James drops 41 points, 12 assists and 9 rebounds as the Lakers beat the Suns 120-112';
export const DESIGNS = {
  cover: { template: 'cover', fields: { pills: ['LeBron James', 'Drops 41', 'On The Suns'] }, lines: ['LeBron James', 'Drops 41', 'On The Suns'], layout: 'stagger', sport: 'NBA', team: 'LAKERS', subject: 'LeBron James' },
  stats: { template: 'stats-single-ent', fields: { headline: 'LeBron James', stats: [{ value: '41', label: 'PTS' }, { value: '12', label: 'AST' }, { value: '9', label: 'REB' }] }, lines: ['LeBron James', '41 | PTS', '12 | AST', '9 | REB'], layout: 'default', sport: 'NBA', team: 'LAKERS', subject: 'LeBron James' },
  ranked: { template: 'listicle-type-2', fields: { title: 'Top 3 Lakers Scorers', rows: [{ rank: '1', entity: 'LeBron James', subtitle: '41 points', team: '' }, { rank: '2', entity: 'Anthony Davis', subtitle: '28 points', team: '' }, { rank: '3', entity: 'Austin Reaves', subtitle: '19 points', team: '' }] }, listicle: { title: 'Top 3 Lakers Scorers', rows: [{ rank: '1', entity: 'LeBron James', subtitle: '41 points', team: '' }, { rank: '2', entity: 'Anthony Davis', subtitle: '28 points', team: '' }, { rank: '3', entity: 'Austin Reaves', subtitle: '19 points', team: '' }] }, lines: [], layout: 'default', sport: 'NBA', team: '' },
};
export const RANKED_BRIEF = 'Top 3 Lakers scorers last night: LeBron James 41 points 16-25 FG, Anthony Davis 28 points 11-19 FG, Austin Reaves 19 points 7-12 FG';

export const CASES = [
  { id: 'bigger-headline', instruction: 'make the headline bigger', design: 'longCover', expect: { route: 'local', copy: 'none', kind: 'style' } },
  { id: 'celebration-photo', instruction: 'use a celebration photo', design: 'cover', expect: { route: 'local', copy: 'none', kind: 'photo' } },
  { id: 'team-colours', instruction: 'switch to the Chiefs colours', design: 'cover', expect: { route: 'local', copy: 'none', kind: 'style' } },
  { id: 'text-top', instruction: 'move the text to the top', design: 'cover', expect: { route: 'local', copy: 'none', kind: 'style' } },
  { id: 'darker', instruction: 'try a darker background', design: 'cover', expect: { route: 'local', copy: 'none', kind: 'style' } },
  {
    id: 'fourth-stat', instruction: 'add the 4th stat', design: 'stats', expect: { route: 'reason', copy: 'add', kind: 'none', offer: 'player-stat-line' },
    brief: 'LeBron James 41 PTS 12 AST 9 REB 3 STL as the Lakers beat the Suns',
    model: { reply: 'Added steals.', ops: [{ op: 'text', fields: { stats: [{ value: '41', label: 'PTS' }, { value: '12', label: 'AST' }, { value: '9', label: 'REB' }, { value: '3', label: 'STL' }] } }] },
  },
  {
    id: 'carousel-3', instruction: 'make it a carousel of 3', design: 'cover', expect: { route: 'reason', copy: 'none', kind: 'slides' },
    model: { reply: 'Made it a carousel of 3.', ops: [{ op: 'slides', count: 3, slides: [
      { n: 2, template: 'player-stat-line', fields: { firstName: 'LeBron', lastName: 'James', opponent: 'V/S THE SUNS', stats: [{ value: '41', label: 'PTS' }, { value: '12', label: 'AST' }, { value: '9', label: 'REB' }] } },
      { n: 3, template: 'team-record', fields: { record: '120-112', subline: 'LAKERS BEAT THE SUNS' } },
    ] }] },
  },
  {
    id: 'table-version', instruction: 'use the table version instead', design: 'ranked', brief: RANKED_BRIEF, expect: { route: 'reason', copy: 'none', kind: 'template' },
    model: { reply: 'Switched to the Rankings Table.', ops: [{ op: 'template', template: 'listicle-type-1', fields: { title: 'Top 3 Lakers Scorers', entityHeader: 'PLAYER', metric1Header: 'PTS', metric2Header: 'FG', rows: [{ rank: '1', entity: 'LeBron James', metric1: '41', metric2: '16-25', team: 'Los Angeles Lakers' }, { rank: '2', entity: 'Anthony Davis', metric1: '28', metric2: '11-19', team: 'Los Angeles Lakers' }, { rank: '3', entity: 'Austin Reaves', metric1: '19', metric2: '7-12', team: 'Los Angeles Lakers' }] } }] },
  },
  {
    id: 'shorten-headline', instruction: 'shorten the headline', design: 'cover', expect: { route: 'fast', copy: 'edit', kind: 'copy' },
    model: { reply: 'Shorter headline.', ops: [{ op: 'text', fields: { pills: ['LeBron Drops 41'] } }] },
  },
  {
    id: 'invented-stat', instruction: 'add his rebounds and blocks', design: 'stats', expect: { route: 'reason', copy: 'add', kind: 'none' },
    model: 'bad', reply: { reply: 'Added blocks.', ops: [{ op: 'text', fields: { stats: [{ value: '41', label: 'PTS' }, { value: '9', label: 'REB' }, { value: '4', label: 'BLK' }] } }] },
  },
  {
    id: 'style-rewords', instruction: 'make it feel more dramatic', design: 'cover', expect: { route: 'fast', copy: 'none', kind: 'none' },
    model: 'bad', reply: { reply: 'More drama.', ops: [{ op: 'text', fields: { pills: ['King James', 'Torches Phoenix'] } }] },
  },
  {
    id: 'quote-logo-top', instruction: 'move the text to the top', design: 'quote', expect: { route: 'local', copy: 'none', kind: 'style' },
  },
];
DESIGNS.longCover = { template: 'cover', fields: { pills: ['LeBron James Drops 41', 'On The Suns Tonight'] }, lines: ['LeBron James Drops 41', 'On The Suns Tonight'], layout: 'stagger', sport: 'NBA', team: 'LAKERS', subject: 'LeBron James' };
DESIGNS.quote = { template: 'quote', fields: { lines: ['We Got It', 'Done Tonight'] }, lines: ['We Got It', 'Done Tonight'], layout: 'logo-bottom', sport: 'NBA', team: 'LAKERS', subject: 'LeBron James' };
