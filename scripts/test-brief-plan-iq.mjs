#!/usr/bin/env node
// Planner intelligence (netlify/functions/_brief-structure.js, the plan reader
// and validator in _brief-plan.js, the plan path in brief-design.js).
// Owner, 2026-12-05: "make sure our model is trained well and understands each
// and every brief, takes decision correctly and is very smart … dont hard code
// them, those are just examples".
// Every brief here is SYNTHETIC (other sports, other people, other wording,
// casing and punctuation than the owner's examples): the class of each live
// failure is tested, never one brief.
//   1. structure: section headers in any casing, posts, a lone "Slide N"
//   2. directions: photo people + mood, highlight, reference, design notes;
//      never confused with copy
//   3. X links per slide; 4+ spread over slides of 3
//   4. tables (tabs survive; one cell per line with "T-2" ranks), groups,
//      a bracket, a closing question; supplied data skips research
//   5. the plan reader: numbering follows the sections, nothing merged past
//      10, directions are not copy, tweet slides, highlight on the right row,
//      notes few and plain
//   6. the validator: invented columns / names / lines refused, rows kept,
//      "*" marks kept, tweet-only slides
//   7. FrameUp's own fill: never drop a slide, split, never cut
//   8. prompt content (no AI is called anywhere)
//   9. end to end (mocked): every slide kept, tweet card per slide, no
//      research for a supplied brief, at most 2 notes, the post picker data
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fnDir = path.join(root, 'netlify/functions');
let passed = 0;
const ok = (value, message) => { assert.ok(value, message); passed += 1; };
const eq = (a, b, message) => { assert.deepEqual(a, b, message); passed += 1; };
const authPath = path.join(fnDir, '_supabase-auth.js');
const realAuth = require(authPath);
require.cache[authPath].exports = {
  ...realAuth,
  authConfig: () => ({ url: 'https://db.example.supabase.co', publishableKey: 'pk' }),
  verifyEsUser: async () => ({ ok: true, user: { id: 'u1', email: 'designer@essentiallysports.com' } }),
};
const S = require(path.join(fnDir, '_brief-structure.js'));
const PLAN = require(path.join(fnDir, '_brief-plan.js'));
const GEN = require(path.join(fnDir, 'es-generate.js')).briefKit;
const Brief0 = require(path.join(fnDir, 'brief-design.js'));
const T0 = Brief0._test;

// ─── 1. Structure ───────────────────────────────────────────────────────────
{
  const doc = [
    'title slide - THE NIGHT THE OILERS FLIPPED THE SERIES',
    'slide two: Three goals in four minutes',
    'Leon Draisaitl scored twice in the second period.',
    'Evan Bouchard added a power-play goal.',
    'SLIDE 3 — "WE NEVER STOPPED BELIEVING"',
    '"We never stopped believing in each other, even down three games."',
    '— Connor McDavid',
    'sLiDe 4',
    'WHAT COMES NEXT FOR EDMONTON?',
  ].join('\n');
  const sk = S.readSkeleton(doc);
  eq(sk.slides.map(s => s.n), [1, 2, 3, 4], 'structure: four sections in order, whatever their labels');
  eq(sk.slides.map(s => s.kind), ['cover', 'slide', 'slide', 'slide'], 'structure: "title slide -" is the cover; "slide two:", "SLIDE 3 —", "sLiDe 4" are slides');
  eq(sk.slides[1].title, 'Three goals in four minutes', 'structure: the header line\'s own words are the title');
  eq(sk.slides[1].items.length, 2, 'structure: the lines under a header are its copy');
  eq(sk.slides[3].title, 'WHAT COMES NEXT FOR EDMONTON?', 'structure: a header with no title takes its heading line as the title');
  ok(sk.slides[3].question, 'structure: a closing question is read as one');
  eq(sk.slides[2].quote?.speaker, 'Connor McDavid', 'structure: a quote and its "— Name" speaker');

  // A lone pasted slide is one post: slide 1, whatever number it carries.
  const lone = S.readSkeleton('Slide 7: BUT THE INJURY CHANGED EVERYTHING\nShe tore her ACL in the final minute.\nShe is expected to miss the season.');
  eq([lone.slides.length, lone.slides[0].n, lone.slides[0].title], [1, 1, 'BUT THE INJURY CHANGED EVERYTHING'], 'structure: a lone "Slide 7" is slide 1 of a one-slide post');

  // Copy that starts with a header word is not a header.
  const words = S.readSkeleton('Cover 2 defense is back in style\nPost 3 points in a quarter and you are a star\nTeams ran it on 40% of snaps.');
  eq(words.slides.length, 1, 'structure: "Cover 2 defense…" and "Post 3 points…" are copy, not headers');
  eq(words.slides[0].items.length + (words.slides[0].title ? 1 : 0), 3, 'structure: every line kept as copy');

  // A doc title before the cover is not a slide; text before the first slide with no cover is slide 1.
  const titled = S.readSkeleton('Weekly tennis carousel – draft 3\nCOVER: SINNER ENDS THE SEASON AT NO. 1\nSLIDE 2 – THE NUMBERS\n• 73 wins\n• 9 titles');
  eq([titled.slides.length, titled.slides[0].title, titled.docTitle], [2, 'SINNER ENDS THE SEASON AT NO. 1', 'Weekly tennis carousel - draft 3'], 'structure: a doc title before COVER is not a slide');
  const leading = S.readSkeleton('THE BEST ROOKIE CLASS IN YEARS\nslide 2 - three of them made the All-Star team\nslide 3 - two more are top-10 in scoring');
  eq([leading.slides.length, leading.slides[0].title], [3, 'THE BEST ROOKIE CLASS IN YEARS'], 'structure: the lines before the first slide (no cover) are slide 1');

  // An unnumbered "Slide <title>" in a doc that numbers its other slides.
  const bare = S.readSkeleton('Slide Where Could Garrett Crochet Land?\nYankees\nDodgers\nCubs\n\nSlide 2\n1. New York Yankees\nRed Sox receive:\nSpencer Jones\nTwo prospects\n2. Los Angeles Dodgers\nRed Sox receive:\nDalton Rushing\nA first-round pick');
  eq(bare.slides.length, 2, 'structure: "Slide <title>" with no number is a section when the doc numbers its slides');
  eq(bare.slides[0].title, 'Where Could Garrett Crochet Land?', 'structure: its title is the header\'s words');
  eq(bare.slides[1].groups?.map(g => [g.title, g.lines.length]), [['1. New York Yankees', 3], ['2. Los Angeles Dodgers', 3]], 'structure: numbered groups with their own lines');
  eq(bare.slides[1].title, '', 'structure: a numbered list line is never taken as a slide title');
}

// ─── 2. Directions ──────────────────────────────────────────────────────────
{
  const photo = S.readLine('Photo - Sabrina Ionescu');
  eq([photo.text, photo.dir.photo.people], ['', ['Sabrina Ionescu']], 'directions: "Photo - X" is a photo note, not copy');
  const both = S.readLine('PICTURE OF BOTH (SMILING)');
  eq([both.text, both.dir.photo.both, both.dir.photo.mood], ['', true, 'SMILING'], 'directions: "PICTURE OF BOTH (SMILING)": both people, the mood kept');
  const inline = S.readLine('KYRIE ON LUKA\'S GROWTH (photo of Luka Doncic and Kyrie Irving)');
  eq([inline.text, inline.dir.photo.people], ['KYRIE ON LUKA\'S GROWTH', ['Luka Doncic', 'Kyrie Irving']], 'directions: an inline "(photo of A and B)" names both people and is cut from the copy');
  const left = S.readLine('(pic left: Cooper Flagg on draft night)');
  eq([left.dir.photo.people, left.dir.photo.mood], [['Cooper Flagg'], 'on draft night'], 'directions: "(pic left: X on draft night)": who and the moment');
  eq(S.readLine('Images of fans flooding the streets went viral.').text, 'Images of fans flooding the streets went viral.', 'directions: a sentence that starts with "Images of" stays copy');
  const hl = S.readLine('(Highlight Aaron Judge in red)');
  eq([hl.text, hl.dir.highlight], ['', [{ text: 'Aaron Judge', color: 'red' }]], 'directions: "(Highlight X in red)"');
  eq(S.readLine('highlight shohei ohtani in dodger blue').dir.highlight, [{ text: 'shohei ohtani', color: 'dodger blue' }], 'directions: a lowercase highlight wish with a two-word colour');
  eq(S.readLine('Highlights from the win over Boston').text, 'Highlights from the win over Boston', 'directions: "Highlights from…" stays copy');
  const ref = S.readLine('reference idea - https://example.com/post/123');
  eq([ref.text, ref.dir.reference], ['', 'https://example.com/post/123'], 'directions: a reference line with a link');
  const note = S.readLine('The layout should feel like a magazine spread across both slides');
  eq([note.text, note.dir.notes.length], ['', 1], 'directions: a design note is never copy');
  // A bare "Reference" line: the lines after it are still copy.
  const sk = S.readSkeleton('SLIDE 1\nREFERENCE\n\nVinicius Junior\nKylian Mbappe\nJude Bellingham');
  eq(sk.slides[0].items, ['Kylian Mbappe', 'Jude Bellingham'], 'directions: after a bare "Reference", the lines are copy (the first is the title)');
  eq(sk.slides[0].title, 'Vinicius Junior', 'directions: …and the first heading-like line titles the slide');
  eq(S.publicDirections(sk.slides[0].dir).reference, '', 'directions: a bare reference is recorded with no link');
  // Header-line directions: "SLIDE 3 Photo- X" has no title of its own.
  const head = S.readSkeleton('SLIDE 1 - COVER\nWHY THE CHIEFS KEEP WINNING CLOSE GAMES\nSLIDE 2 Photo- Patrick Mahomes\nHE IS 9-1 IN ONE-SCORE GAMES\nThe league average is 5-5.');
  eq([head.slides[0].title, head.slides[1].title, head.slides[1].dir.photo.people], ['WHY THE CHIEFS KEEP WINNING CLOSE GAMES', 'HE IS 9-1 IN ONE-SCORE GAMES', ['Patrick Mahomes']], 'directions: "SLIDE 1 - COVER" is a label; "SLIDE 2 Photo- X" is a photo note, not a title');
  // A highlight written before the first header belongs to slide 1.
  const pre = S.readSkeleton('(highlight Cale Makar in gold)\nCOVER: THE NORRIS RACE\nslide 2: the top three');
  eq(pre.slides[0].dir.highlight, [{ text: 'Cale Makar', color: 'gold' }], 'directions: a wish before the first header goes with slide 1');
}

// ─── 3. X links ─────────────────────────────────────────────────────────────
{
  const tw = n => `https://x.com/user${n}/status/18${n}0000000000000${n}?s=20`;
  const doc = ['COVER: THE TRADE NOBODY SAW COMING', 'SLIDE 2 - THE REACTION', tw(1), 'Slide 3', tw(2), tw(3), tw(4), tw(5), tw(6), 'SLIDE 4: WHAT IT MEANS', 'They clear $40 million in cap space.'].join('\n');
  const sk = S.readSkeleton(doc);
  eq(sk.slides.map(s => [s.n, s.tweets.length, s.tweetsOnly]), [[1, 0, false], [2, 1, true], [3, 3, true], [4, 2, true], [5, 0, false]], 'x: a titled slide with one link is a tweet slide; 5 links are spread 3 + 2');
  eq(sk.slides[1].title, 'THE REACTION', 'x: the tweet slide keeps its own title');
  eq(S.tweetUrls(`${tw(1)} ${tw(1).replace('?s=20', '')} https://x.com/someone`).length, 1, 'x: one post linked twice counts once; a profile link is not a post');
  eq(S.tweetUrls(Array.from({ length: 15 }, (_, i) => tw(i + 1)).join('\n')).length, 12, 'x: up to 12 links are read');
}

// ─── 4. Tables, groups, brackets, posts, cleanBrief ────────────────────────
{
  const tabbed = S.cleanBrief('MOST STRIKEOUTS IN A SEASON\nRank\tPitcher\tTeam\tK\n1\tTarik Skubal\tTigers\t241\n2\tGarrett Crochet\tRed Sox\t255\n3\tLogan Webb\tGiants\t224');
  ok(/\t/.test(tabbed), 'tables: cleanBrief keeps tabs');
  const t = S.readSkeleton(tabbed).slides[0].table;
  eq([t.headers, t.rows.length, t.rows[1].cells], [['Pitcher', 'Team', 'K'], 3, ['Garrett Crochet', 'Red Sox', '255']], 'tables: a tab-separated table keeps every column');
  const cells = ['MOST GRAND SLAMS, ACTIVE PLAYERS', '(Highlight Freddie Freeman in Blue)', 'Rank', 'Player', 'Team', 'Slams', 'T-1', 'Freddie Freeman', 'Dodgers', '11', 'T-1', 'Giancarlo Stanton', 'Yankees', '11', '3', 'Paul Goldschmidt', 'Yankees', '9', '4', 'Manny Machado', 'Padres', '8'].join('\n');
  const sk = S.readSkeleton(cells);
  eq([sk.slides[0].table.rows.length, sk.slides[0].table.rows[0].rank, sk.slides[0].table.headers], [4, 'T-1', ['Player', 'Team', 'Slams']], 'tables: one cell per line, "T-1" ranks, every column');
  ok(sk.supplied, 'tables: a pasted table is supplied data (no research)');
  eq(S.readSkeleton('\t•\tFirst point here.\n\t•\tSecond point here.\n\t•\tThird point here.').slides[0].table, null, 'tables: tab-set bullets are bullets, not a table');
  const groups = S.readSkeleton('SLIDE 4 - THREE TEAMS ARE BUILDING\nSEATTLE STORM\n\t•\t$64 million training center.\nPHOENIX MERCURY\n\t•\tNew practice courts.\n\t•\tA recovery wing.').slides[0].groups;
  eq(groups?.map(g => [g.title, g.lines.length]), [['SEATTLE STORM', 1], ['PHOENIX MERCURY', 2]], 'groups: ALL CAPS headers with their own bullets');
  const bracket = S.readSkeleton('College Football Playoff picks\nFirst Round\n(5) Oregon vs (12) Boise State\nOregon\n(6) Penn State vs (11) SMU\nPenn State\n(7) Notre Dame vs (10) Indiana\nNotre Dame\n(8) Ohio State vs (9) Tennessee\nOhio State');
  ok(bracket.slides[0].bracket, 'brackets: seeded matchups read as a bracket');
  ok(!S.readSkeleton('Mahomes vs Allen: who wins?\nMahomes has 3 rings.').slides[0].bracket, 'brackets: one "vs" line is not a bracket');

  // Posts: "POST N" lines, and a second cover after slides.
  const posts = S.splitPosts(['COVER: FIRST STORY', 'SLIDE 2: first point', 'POST 2', 'COVER: SECOND STORY', 'SLIDE 2: second point', 'COVER: THIRD STORY', 'slide 2 - third point'].join('\n'));
  eq(posts.map(p => [p.index, p.title, p.slides]), [[1, 'FIRST STORY', 2], [2, 'SECOND STORY', 2], [3, 'THIRD STORY', 2]], 'posts: split at "POST 2" and at a cover after slides');
  eq(S.pickPost(posts, 3).title, 'THIRD STORY', 'posts: the post asked for');
  eq(S.pickPost(posts, 9).index, 1, 'posts: an unknown index designs the first');
  eq(S.splitPosts('Post 4\nCover: ONE STORY\nSLIDE 1 - a\nSLIDE 2 - b').length, 1, 'posts: one "Post 4" marker is one post');
  {
    // "Design: <words>" labels the words on the design (printed, label dropped); an instruction after it is a note.
    const a = S.readSkeleton('design - Rockets Win 7 Straight\nCaption: Can anyone stop them?');
    eq(a.slides[0].title, 'Rockets Win 7 Straight', 'design label: the words on the design are printed without the label');
    eq(a.slides[0].dir.notes, [], 'design label: plain words are not a note');
    const b = S.readSkeleton('SLIDE 1 - THE STREAK\nDesign: use a dark background\nSLIDE 2 - WHY');
    ok(b.slides[0].dir.notes.length === 1 && !b.slides[0].items.length, 'design label: an instruction after "Design:" is a note, never printed');
    const c = S.readSkeleton('On the design: Knights Clinch The Division\nLayout: two columns');
    ok(c.slides[0].title === 'Knights Clinch The Division' && c.slides[0].dir.notes.length === 1, 'design label: "On the design:" words printed, "Layout:" note kept as a note');
  }
  {
    // A doc heading above "Post 1" is the doc's name, not a post: post 2 is the brief's own Post 2.
    const doc = ['Rugby Roundup: Round 9', '', 'post 1', 'Cover - THE PACK IS ROLLING', 'Slide 2 - the set piece', 'They won 14 of 15 lineouts.', 'POST 2.', 'cover: A FLY-HALF IN FORM', 'slide 2 - the kicking', 'He landed 9 from 10 at goal.'].join('\n');
    const got = S.splitPosts(doc);
    eq(got.map(p => p.title), ['THE PACK IS ROLLING', 'A FLY-HALF IN FORM'], 'posts: the doc heading above post 1 is not a post of its own');
    eq(S.pickPost(got, 2).title, 'A FLY-HALF IN FORM', 'posts: post 2 is the brief\'s own Post 2');
    ok(!/Rugby Roundup/.test(got[0].text), 'posts: the doc heading is not printed on post 1');
    // A real first section before the marker (a cover and a slide) stays a post.
    eq(S.splitPosts(['COVER: A STORY WITH NO MARKER', 'SLIDE 2 - a point', 'POST 2', 'COVER: ANOTHER', 'SLIDE 2 - b'].join('\n')).length, 2, 'posts: an unmarked first post with slides is kept');
  }
  eq(S.cleanBrief('x'.repeat(13000)).length, 12000, 'cleanBrief: 12000 characters');
  eq(S.readSkeleton(Array.from({ length: 12 }, (_, i) => `SLIDE ${i + 1} - point number ${i + 1}`).join('\n')).over, 2, 'structure: 12 slides -> 2 over the carousel\'s 10');
}

// ─── 5. The plan reader ─────────────────────────────────────────────────────
const F1 = [
  'Cover Slide',
  'Why Ferrari Bet Everything on Lewis Hamilton',
  'SLIDE 2 Picture- Lewis Hamilton',
  'THE SALARY',
  'He signed for a reported $60 million a year.',
  'SLIDE 3',
  '(Highlight Charles Leclerc in yellow)',
  'Rank',
  'Driver',
  'Podiums',
  '1',
  'Charlles Leclerc',
  '42',
  '2',
  'Lewis Hamilton',
  '39',
  '3',
  'Carlos Sainz',
  '25*',
].join('\n');
{
  const sk = S.readSkeleton(F1);
  eq(sk.slides.length, 3, 'reader: the F1 doc has 3 sections');
  // The model numbered the cover "0"-less: slide 2 / 3 / 4 (off by one), and
  // put the photo note in the copy.
  const raw = {
    structure: 'carousel', copy: [
      { id: 'c1', slide: 2, role: 'headline', text: 'Why Ferrari Bet Everything on Lewis Hamilton' },
      { id: 'c2', slide: 3, role: 'headline', text: 'THE SALARY' },
      { id: 'c3', slide: 3, role: 'text', text: 'He signed for a reported $60 million a year.' },
      { id: 'c4', slide: 3, role: 'text', text: 'Picture- Lewis Hamilton' },
      { id: 'c5', slide: 4, role: 'text', text: 'Charlles Leclerc' },
    ],
    instructions: [], photos: [], research: [],
    slides: [
      { n: 2, designs: [{ template: 'cover', uses: ['c1'], fields: { pills: ['Why Ferrari Bet', 'Everything on', 'Lewis Hamilton'] } }] },
      { n: 4, designs: [{ template: 'listicle-type-2', uses: ['c5'], fields: { title: 'Podiums', rows: [{ rank: '1', entity: 'Charlles Leclerc', subtitle: '42' }, { rank: '2', entity: 'Lewis Hamilton', subtitle: '39' }, { rank: '3', entity: 'Carlos Sainz', subtitle: '25*' }] } }] },
    ],
    notes: ['The brief has one slide labeled Slide 3, designed as slide 1 here.', 'Only EssentiallySports links are read.', 'Podium totals are as written.', 'A third note.', 'A fourth note.'],
  };
  const plan = PLAN.normalisePlan(raw, F1, { skeleton: sk });
  eq(plan.copy.map(c => [c.id, c.slide]), [['c1', 1], ['c2', 2], ['c3', 2], ['c5', 3]], 'reader: the plan\'s off-by-one numbering is moved onto the brief\'s sections');
  ok(plan.instructions.some(i => /Picture- Lewis Hamilton/.test(i.text)) && !plan.copy.some(c => /Picture-/.test(c.text)), 'reader: a photo note given as copy is a direction, never copy');
  eq(plan.slides.map(sl => sl.n), [1, 2, 3], 'reader: every section has a slide (slide 2 had none)');
  eq(plan.slides.find(sl => sl.n === 3).designs[0].fields.highlight, { row: 'Charlles Leclerc', color: 'yellow' }, 'reader: the highlight wish lands on the row it names (spelling as printed)');
  eq(plan.slides.find(sl => sl.n === 2).directions.photo.people, ['Lewis Hamilton'], 'reader: slide 2 carries its photo direction');
  ok(plan.photos.some(p => p.slide === 2 && p.who === 'Lewis Hamilton'), 'reader: a photo note becomes a photo for its slide');
  eq(plan.notes, ['A third note.', 'A fourth note.'], 'reader: notes about labels / links (and filler like "as written") are dropped; at most 2');

  // More than 10 sections: slide 11+ copy is left out, never merged into slide 10.
  const long = Array.from({ length: 12 }, (_, i) => `SLIDE ${i + 1} - Point number ${i + 1} about the Celtics`).join('\n');
  const many = PLAN.normalisePlan({ copy: Array.from({ length: 12 }, (_, i) => ({ id: `c${i + 1}`, slide: i + 1, role: 'headline', text: `Point number ${i + 1} about the Celtics` })), slides: [] }, long);
  eq([many.copy.length, many.overflow.length, Math.max(...many.copy.map(c => c.slide)), many.slides.length], [10, 2, 10, 10], 'reader: 12 sections -> 10 slides, 2 left out, none merged');

  // A lone "Slide 6" the model numbered 6: it is slide 1.
  const lone = 'Slide 6 – THE COMEBACK\nThey trailed by 24 at halftime.\nThey won by 3.';
  const p6 = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 6, role: 'headline', text: 'THE COMEBACK' }, { id: 'c2', slide: 6, role: 'bullet', text: 'They trailed by 24 at halftime.' }], slides: [{ n: 6, designs: [{ template: 'asap-template-1', uses: ['c1', 'c2'], fields: { title: 'THE COMEBACK', rows: ['They trailed by 24 at halftime.', 'They won by 3.'] } }] }] }, lone);
  // (The line the model left out of its copy comes back as slide 1's copy too.)
  eq([p6.copy.map(c => c.slide), p6.slides.map(sl => sl.n)], [[1, 1, 1], [1]], 'reader: a lone "Slide 6" is planned as slide 1');
  eq(p6.copy.filter(c => c.restored).map(c => [c.role, c.text]), [['bullet', 'They won by 3.']], 'reader: a slide line missing from the plan\'s copy is restored, in its place');

  // A slide of only X posts gets its tweet card, whatever the model gave.
  const tweetDoc = 'COVER: THE FANS REACT\nSLIDE 2 – REACTIONS\nhttps://x.com/a/status/111\nhttps://twitter.com/b/status/222';
  const tsk = S.readSkeleton(tweetDoc);
  const tweets = [{ link: 'https://x.com/a/status/111', url: 'https://x.com/a/status/111', authorName: 'A', handle: 'a', text: 'What a night' }, { link: 'https://twitter.com/b/status/222', url: 'https://x.com/b/status/222', authorName: 'B', handle: 'b', text: 'Unreal finish' }];
  const tp = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'THE FANS REACT' }], slides: [{ n: 1, designs: [] }, { n: 2, designs: [{ template: 'cover', uses: [], fields: { pills: ['REACTIONS'] } }] }] }, tweetDoc.replace(/https?:\/\/\S+/g, ' '), { skeleton: tsk, tweets });
  const s2 = tp.slides.find(sl => sl.n === 2);
  eq([s2.designs[0].template, s2.designs[0].fields.headline, s2.tweets.length], ['twitter-multi', 'REACTIONS', 2], 'reader: a slide of 2 X posts is a twitter-multi card with its own title');
}

{
  // A section header given as copy keeps only its words; a section the model
  // planned nothing for is marked for FrameUp's own fill (no extra AI call).
  const doc = 'COVER: THE DRAFT CLASS\nSlide 2: The top pick\nHe averaged 24 points.\nSLIDE 3 - The sleeper\nHe went 31st.';
  const p = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 2, role: 'headline', text: 'Slide 2: The top pick' }], slides: [{ n: 1, designs: [] }] }, doc);
  // (Slide 2's line the model left out comes back as its copy; the sections it planned nothing for stay FrameUp's own fill.)
  eq(p.copy.map(c => [c.slide, c.text]), [[2, 'The top pick'], [2, 'He averaged 24 points.']], 'reader: "Slide 2: The top pick" given as copy is "The top pick"');
  eq(p.slides.map(sl => [sl.n, Boolean(sl.added)]), [[1, false], [2, true], [3, true]], 'reader: sections with no plan are added and marked');
  // A slide's X posts: its own only (none readable: none, never another slide's).
  const plan = { slides: [{ n: 2, tweets: ['https://x.com/a/status/1'] }, { n: 3 }] };
  eq(Brief0._test.slideTweetsOf(plan, 2, [{ link: 'https://x.com/b/status/2' }]), [], 'x: a slide whose post could not be read gets no other slide\'s post');
  eq(Brief0._test.slideTweetsOf(plan, 3, []), null, 'x: a slide with no links may use the brief\'s posts');
}

// ─── 6. The validator ───────────────────────────────────────────────────────
{
  const brief = 'SLIDE 1 - MOST CAREER SACKS, ACTIVE\nRank\nPlayer\nSacks\n1\nVon Miller\n129.5\n2\nCameron Jordan\n121\n3\nT.J. Watt\n108*\nSLIDE 2 - WHY IT MATTERS\nMiller is chasing a top-five spot.\nWatt is the youngest of the three.';
  const sk = S.readSkeleton(brief);
  const plan = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'title', text: 'MOST CAREER SACKS, ACTIVE' }, { id: 'c2', slide: 1, role: 'stat', text: '108*' }, { id: 'c3', slide: 2, role: 'headline', text: 'WHY IT MATTERS' }], slides: [] }, brief, { skeleton: sk });
  const invented = { template: 'listicle-type-1', uses: ['c1'], fields: { title: 'MOST CAREER SACKS, ACTIVE', entityHeader: 'Player', metric1Header: 'TEAM', metric2Header: 'Sacks', rows: [{ rank: '1', entity: 'Von Miller', metric1: 'Bills', metric2: '129.5' }, { rank: '2', entity: 'Cameron Jordan', metric1: 'Saints', metric2: '121' }, { rank: '3', entity: 'T.J. Watt', metric1: 'Steelers', metric2: '108*' }] } };
  const probs = PLAN.designProblems(invented, plan, 1);
  ok(probs.some(p => p.code === 'invented' && /TEAM/.test(p.msg)), 'validator: an invented TEAM column is refused');
  ok(probs.some(p => p.code === 'invented' && /Steelers/.test(p.msg)), 'validator: invented team names are refused');
  const short = { template: 'listicle-type-2', uses: ['c1'], fields: { title: 'MOST CAREER SACKS, ACTIVE', rows: [{ rank: '1', entity: 'Von Miller', subtitle: '129.5' }, { rank: '2', entity: 'Cameron Jordan', subtitle: '121' }] } };
  ok(PLAN.designProblems(short, plan, 1).some(p => p.code === 'dropped' && /2 of the table's 3 rows/.test(p.msg)), 'validator: a table design that drops a row is refused');
  const unmarked = { template: 'listicle-type-2', uses: ['c1', 'c2'], fields: { title: 'MOST CAREER SACKS, ACTIVE', rows: [{ rank: '1', entity: 'Von Miller', subtitle: '129.5' }, { rank: '2', entity: 'Cameron Jordan', subtitle: '121' }, { rank: '3', entity: 'T.J. Watt', subtitle: '108' }] } };
  ok(PLAN.designProblems(unmarked, plan, 1).some(p => p.code === 'copy' && /\*/.test(p.msg)), 'validator: a "108*" printed as "108" loses the person\'s mark');
  const good = { template: 'listicle-type-2', uses: ['c1', 'c2'], fields: { title: 'Most Career Sacks, Active', rows: [{ rank: '1', entity: 'Von Miller', subtitle: '129.5' }, { rank: '2', entity: 'Cameron Jordan', subtitle: '121' }, { rank: '3', entity: 'T.J. Watt', subtitle: '108*' }] } };
  eq(PLAN.designProblems(good, plan, 1), [], 'validator: the table as written (casing may change) passes');
  const crossed = { template: 'asap-template-1', uses: ['c3'], fields: { title: 'WHY IT MATTERS', rows: ['Miller is chasing a top-five spot.', 'Von Miller'] } };
  ok(PLAN.designProblems(crossed, plan, 2).some(p => p.code === 'invented' && /Von Miller/.test(p.msg)), 'validator: copy from another slide is refused (slide 2 prints only slide 2\'s words)');
  ok(PLAN.designProblems(crossed, plan, 2).some(p => p.code === 'dropped' && /youngest/.test(p.msg)), 'validator: a written slide\'s dropped line is refused even when the model never listed it as copy');
  const split = { template: 'stats-single-ent', uses: [], fields: { headline: 'T.J. Watt', stats: [{ value: '108*', label: 'SACKS' }] } };
  ok(!PLAN.designProblems(split, plan, 1).some(p => p.code === 'invented'), 'validator: a value split from a line ("108*" | SACKS) is not invented');
  ok(PLAN.inventedStrings({ title: 'Anthony Edwards / Minnesota Timberwolves' }, 'Anthony Edwards scored 40').length === 1, 'validator: an added team in a title is invented');
  eq(PLAN.inventedStrings({ rank: '7', team: 'Some Team', league: 'nfl', title: 'Anthony Edwards' }, 'Anthony Edwards scored 40'), [], 'validator: logo keys, ranks and the league are not printed copy');
  // A tweet-only slide must be shown as a tweet card.
  const tdoc = 'COVER: THE VERDICT\nSLIDE 2\nhttps://x.com/c/status/333';
  const tp = PLAN.normalisePlan({ copy: [], slides: [] }, tdoc.replace(/https?:\/\/\S+/g, ' '), { skeleton: S.readSkeleton(tdoc) });
  ok(PLAN.designProblems({ template: 'cover', uses: [], fields: { pills: ['THE VERDICT'] } }, tp, 2).some(p => /only X posts/.test(p.msg)), 'validator: a tweet-only slide shown as a Cover is refused');
}

// ─── 7. FrameUp's own fill ──────────────────────────────────────────────────
{
  const eight = S.readSkeleton(['SLIDE 2 - WHAT THE NEW STADIUM HAS', ...Array.from({ length: 8 }, (_, i) => `• Feature number ${i + 1} of the new building.`)].join('\n')).slides[0];
  const ways = PLAN.fallbackDesigns(eight);
  const card = ways.find(w => w[0].template === 'asap-template-1');
  eq(card.map(part => part.fields.rows.length), [4, 4], 'fill: 8 lines are two bullet cards of 4, never cut to 6');
  ok(card.every(part => part.fields.title === 'WHAT THE NEW STADIUM HAS'), 'fill: each part keeps the slide\'s own title');
  const one = S.readSkeleton('SLIDE 5 – HE RESPONDS\nhttps://x.com/d/status/444').slides[0];
  eq(PLAN.fallbackDesigns(one)[0][0], { template: 'twitter-quote', layout: 'default', why: 'The X post from the brief', uses: [], fields: { headline: 'HE RESPONDS' }, tweetUrls: ['https://x.com/d/status/444'], built: 'structure' }, 'fill: one X post -> twitter-quote with the slide title');
  const tbl = S.readSkeleton('MOST WINS BY A GOALIE\n(highlight Marc-Andre Fleury in green)\nRank\nGoalie\nWins\n1\nMartin Brodeur\n691\n2\nMarc-Andre Fleury\n575\n3\nRoberto Luongo\n489').slides[0];
  const list = PLAN.fallbackDesigns(tbl)[0][0];
  eq([list.template, list.fields.rows.length, list.fields.highlight], ['listicle-type-2', 3, { row: 'Marc-Andre Fleury', color: 'green' }], 'fill: a 2-column table is a Ranked List with every row and the highlight');
  const q = S.readSkeleton('SLIDE 6 - WHO WINS THE CUP THIS YEAR?').slides[0];
  ok(PLAN.fallbackDesigns(q).some(w => w[0].template === 'cover' && w[0].fields.pills.join(' ') === 'WHO WINS THE CUP THIS YEAR?'), 'fill: a closing question can sit on a Cover word for word');
  eq(PLAN.splitEven([1, 2, 3, 4, 5, 6, 7], 3).map(p => p.length), [3, 2, 2], 'fill: an even split');
}

// ─── 8. Prompt content ──────────────────────────────────────────────────────
{
  const sys = PLAN.systemPrompt('instagram', GEN.TEMPLATES);
  ok(/never merged, never dropped, never reordered, at most 10/.test(sys), 'prompt: one slide per section, at most 10, never merged or dropped');
  ok(!/at most 5 slides/.test(sys), 'prompt: no 5-slide cap left');
  ok(/twitter-quote \(1 post\) or twitter-multi \(2-3 posts\)/.test(sys), 'prompt: X-post slides become tweet cards');
  ok(/PHOTO OF THE TWO OF THEM \(CELEBRATING\)/.test(sys) && /HONOUR the directions/.test(sys), 'prompt: directions are named (made-up examples) and must be honoured');
  ok(!/NOT HAPPY|IMAGE OF BOTH|Two slides make/i.test(sys), 'prompt: no phrase lifted from the example briefs');
  ok(/fields\.highlight/.test(sys), 'prompt: a highlight wish lands in fields.highlight');
  ok(/never add a column, a row, a team/.test(sys), 'prompt: no invented columns, rows or teams');
  ok(/notes: at most 2/.test(sys) && /Never about slide numbers/.test(sys), 'prompt: notes are few and never about numbering');
  ok(/research is \[\]/.test(sys), 'prompt: no research when the brief gives the data');
  ok(/vary them across a carousel/.test(sys), 'prompt: varied templates');
  const sk = S.readSkeleton('COVER: THE FANS REACT\nSLIDE 2 – REACTIONS\nhttps://x.com/a/status/111\nSLIDE 3 Image- Jayson Tatum\n(Highlight Jaylen Brown in green)\nHE WAS THE BEST PLAYER ON THE FLOOR');
  const user = PLAN.userPrompt({ brief: 'brief', skeleton: sk, tweets: [{ link: 'https://x.com/a/status/111', authorName: 'A Fan', handle: 'afan', text: 'Best game I have seen' }] });
  ok(/FrameUp read the brief's structure \(keep it\): 3 slides/.test(user), 'prompt: the structure read goes with the brief');
  ok(/"Best game I have seen"/.test(user) && /design it as twitter-quote/.test(user), 'prompt: each slide\'s X posts and their words');
  ok(/DIRECTIONS \(never printed, honour them\): photo: Jayson Tatum; highlight "Jaylen Brown" in green/.test(user), 'prompt: each slide\'s directions');
  ok(/Slide 1 \(the brief's "COVER 1"\)/.test(user), 'prompt: the brief\'s own label next to the slide number');
  const noise = PLAN.cleanNotes(['Slide 3 was treated as slide 1.', 'Posts is 1.', 'The table has 12 rows; rows 11-12 are on the next slide.']);
  eq(noise, ['The table has 12 rows; rows 11-12 are on the next slide.'], 'notes: reading notes are dropped');
}

// ─── 8b. Review fixes (synthetic briefs) ────────────────────────────────────
{
  // Research asks are directions and a gap: never "supplied".
  const ask = S.readSkeleton('Top 5 goalies in the NHL this season by save percentage\n- latest numbers please\n- include their team\n- headshots for each');
  eq([ask.supplied, ask.slides[0].items, ask.slides[0].dir.asks.length], [false, ['Top 5 goalies in the NHL this season by save percentage'], 3], 'supplied: an ask written as 3 instruction bullets still needs research (the bullets are requests, not copy)');
  const gap = S.readSkeleton('Slide 2: Top 5 overtime scorers this season\nPull the top 5 with their OT goals\nSlide 3: Who leads the league\nFind a quote from him about it');
  ok(!gap.supplied, 'supplied: "pull …", "find a quote …" are gaps to research');
  ok(!S.readSkeleton('SLIDE 1 - TOP 5 SHOOTING GUARDS RIGHT NOW\nDevin Booker\nAnthony Edwards').supplied, 'supplied: a "top 5" with 2 rows is a gap');
  ok(S.readSkeleton('COVER: THE STREAK\nSLIDE 2 - HOW IT STARTED\nThey won 8 straight in March.\nSLIDE 3 - WHO CARRIED THEM\nMia Rossi averaged 24 points.').supplied, 'supplied: written slides with their facts are supplied');
  ok(S.readSkeleton('Rank\tSkater\tGoals\n1\tA One\t50\n2\tB Two\t45\n3\tC Three\t40').supplied, 'supplied: a pasted table is supplied');

  // "Cover image: X" is a photo note for slide 1, never a header or a new post.
  const cov = 'COVER: THE RAVENS ARE BACK\nCover image: Lamar Jackson celebrating\nSLIDE 2 - THE STREAK\nSix straight wins.\nSLIDE 3\nhttps://x.com/a/status/1234567';
  eq(S.splitPosts(cov).length, 1, 'cover photo: "Cover image: X" does not start a second post');
  const covSk = S.readSkeleton(cov);
  eq([covSk.slides.length, covSk.slides[0].items, covSk.slides[0].dir.photo.people, covSk.slides[0].dir.photo.mood], [3, [], ['Lamar Jackson'], 'celebrating'], 'cover photo: who and the mood, on slide 1');
  eq(S.splitPosts('COVER: FIRST\nCover page: SECOND LINE OF THE COVER\nSLIDE 2 - a point').length, 1, 'posts: a second cover header right under a cover is not a new post');
  eq(S.readSkeleton('COVER: FIRST HALF OF THE TITLE\nCover page: SECOND HALF\nSLIDE 2 - a point').slides.length, 2, 'structure: …and not a new slide');

  // Everyday copy is never swallowed as a direction.
  ['It should be unanimous.', 'Make it make sense', 'Keep it in the family', 'Mark Andrews in purple and black', 'Make it count: the Jets need a win.', 'Keep it rolling, says coach Diaz', 'Note: Stats as of Dec. 4', 'Background: Okafor was cut by three teams before he signed.', 'Idea: run the ball more', 'Get ready for the season'].forEach(line => {
    eq(S.readLine(line).text, line, `copy: "${line}" stays copy`);
  });
  ok(/Mark Andrews/.test(S.readLine('Big night (Mark Andrews, 12 catches)').text), 'copy: a bracket that starts with the name "Mark" is not a highlight wish');
  const refLabel = S.readLine('Reference: Trade packages for the Owls');
  eq([refLabel.text, refLabel.dir.reference], ['Trade packages for the Owls', 'yes'], 'reference: "Reference: <copy>" keeps the copy (the label is the direction)');
  eq(S.readLine('Reference: the Owls post from last week').text, '', 'reference: a reference that names a post is a direction');
  const refSk = S.readSkeleton('SLIDE 1\nReference: Trade packages for the Owls\nPick 12 and a future first');
  ok(!refSk.slides[0].raw.some(l => /Reference/i.test(l)) && refSk.slides[0].text.includes('Trade packages for the Owls'), 'reference: the "Reference:" label never reaches the copy');
  ['Make the background darker', 'Keep the layout clean', 'This should look like one long slide', 'Use a dark background', 'Design note: big numbers', 'these slides should read as one piece', 'As in the reference, keep the header small'].forEach(line => {
    eq([S.readLine(line).text, S.readLine(line).dir.notes.length], ['', 1], `design note: "${line}" is a direction`);
  });
  eq(S.readLine('mark Cale Makar in gold').dir.highlight, [{ text: 'Cale Makar', color: 'gold' }], 'highlight: "mark X in gold"');
  eq(S.readLine('(highlight Juan Soto green)').dir.highlight, [{ text: 'Juan Soto', color: 'green' }], 'highlight: "highlight X green"');

  // Photo moods with suffixes are split from the names.
  eq([S.readPhoto('Ray Okafor celebrating').people, S.readPhoto('Ray Okafor celebrating').mood], [['Ray Okafor'], 'celebrating'], 'photo: "<Name> celebrating"');
  eq(S.readPhoto('Okafor and Diaz hugging').people, ['Okafor', 'Diaz'], 'photo: "<A> and <B> hugging"');
  eq(S.readLine('Visual: Okafor and Diaz hugging').dir.photo.people, ['Okafor', 'Diaz'], 'photo: a "Visual:" note with a mood');

  // A tweet slide whose title sits on its own line.
  const own = S.readSkeleton('SLIDE 2\nOKAFOR RESPONDS\nhttps://x.com/someone/status/1234567890').slides[0];
  eq([own.title, own.items, own.tweetsOnly], ['OKAFOR RESPONDS', [], true], 'x: a title on its own line under "SLIDE 2" + a link is a tweet slide');
  eq(PLAN.fallbackDesigns(own)[0].map(d => [d.template, d.fields.headline]), [['twitter-quote', 'OKAFOR RESPONDS']], 'x: …designed as a tweet card with that title');
  const sentence = S.readSkeleton('SLIDE 2\nHe was not happy about the call.\nhttps://x.com/someone/status/1234567890').slides[0];
  ok(sentence.tweetsOnly, 'x: one line of copy + a link is a tweet slide led by that line');
  const longT = S.readSkeleton('SLIDE 3 - THE COACH WEIGHS IN ON THE WHOLE THING\nhttps://x.com/c/status/999').slides[0];
  const way = PLAN.fallbackDesigns(longT)[0];
  eq(way.map(d => d.template), ['cover', 'twitter-quote'], 'x: a title longer than the card holds gets its own card first, then the post');
  eq(way[0].fields.pills.join(' '), 'THE COACH WEIGHS IN ON THE WHOLE THING', 'x: …word for word');
  ok(PLAN.tweetDesign(longT, 1).titleCard, 'x: the plan path\'s tweet card carries the title card too');
  const mixed = S.readSkeleton('SLIDE 4 - THE FALLOUT\nHe was benched for the second half.\nThe team lost by 12.\nhttps://x.com/d/status/4444').slides[0];
  ok(PLAN.fallbackDesigns(mixed).every(w => w[w.length - 1].template === 'twitter-quote'), 'x: a slide with lines and a link keeps the link as a tweet card after the lines');

  // Grouped sections: each group keeps its own header.
  const grouped = S.readSkeleton('SLIDE 4\n1. Portland Pines\n- Pick 12\n- Jo Hart\n2. Austin Owls\n- Pick 30\n3. Reno Hawks\n- Two seconds').slides[0];
  ok(grouped.groups, 'groups: numbered groups read');
  const gw = PLAN.fallbackDesigns(grouped)[0];
  eq(gw.map(d => [d.fields.title, d.fields.rows]), [['Portland Pines', ['Pick 12', 'Jo Hart']], ['Austin Owls', ['Pick 30']], ['Reno Hawks', ['Two seconds']]].map(([t, r], i) => [`${i + 1}. ${t}`, r]), 'groups: one card per group, each with its own header and lines');
  const titled = S.readSkeleton('SLIDE 4 - WHERE HE COULD LAND\nSEATTLE STORM\n• Cap room for a max deal.\n• A young core.\nPHOENIX MERCURY\n• A title window now.\nATLANTA DREAM\n• Two firsts to trade.\n• A new arena.\n• A coach he likes.').slides[0];
  const tw2 = PLAN.fallbackDesigns(titled)[0];
  ok(tw2.every(d => d.fields.title === 'WHERE HE COULD LAND'), 'groups: with a slide title, every card keeps it');
  ok(tw2.every(d => ['SEATTLE STORM', 'PHOENIX MERCURY', 'ATLANTA DREAM'].includes(d.fields.rows[0])), 'groups: cards are cut only between groups (each starts with a group header)');
  eq(tw2.flatMap(d => d.fields.rows).length, 9, 'groups: every header and line kept');

  // A bracket may fill 2 slides.
  const bdoc = ['COVER: OUR PLAYOFF PICKS', 'SLIDE 2 - THE BRACKET', '(1) Lions vs (8) Rams', 'Lions 31-20', '(4) Eagles vs (5) Bucs', 'Eagles 27-24', '(2) Bills vs (7) Colts', 'Bills 30-17', '(3) Chiefs vs (6) Texans', 'Chiefs 23-20'].join('\n');
  const bsk = S.readSkeleton(bdoc);
  ok(bsk.slides[1].bracket && bsk.slides[1].twoSlides && !bsk.slides[0].twoSlides, 'bracket: the bracket section may fill 2 slides');
  ok(/may fill 2 carousel slides/.test(S.promptBlock(bsk)), 'bracket: the prompt says so');
  const half = rows => ({ template: 'asap-template-1', uses: [], why: 'Half', fields: { title: 'THE BRACKET', rows } });
  const bplan = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 2, role: 'title', text: 'THE BRACKET' }], slides: [
    { n: 1, designs: [{ template: 'cover', uses: [], why: 'x', fields: { pills: ['OUR PLAYOFF PICKS'] } }] }, { n: 1, part: 2, designs: [] },
    { n: 2, designs: [half(['(1) Lions vs (8) Rams', 'Lions 31-20', '(4) Eagles vs (5) Bucs', 'Eagles 27-24'])] },
    { n: 2, part: 2, designs: [half(['(2) Bills vs (7) Colts', 'Bills 30-17', '(3) Chiefs vs (6) Texans', 'Chiefs 23-20'])] },
  ] }, bdoc, { skeleton: bsk });
  eq(bplan.slides.map(sl => [sl.n, sl.part || 1]), [[1, 1], [2, 1], [2, 2]], 'bracket: the second half is kept for the bracket section only');
  const v = PLAN.validate(bplan, item => ({ option: { ...item } }));
  eq([v.failed.length, v.kept.filter(k => k.n === 2).map(k => k.part || 1)], [0, [1, 2]], 'bracket: the two halves pass together (every matchup across both)');
  ok(PLAN.designProblems(bplan.slides[1].designs[0], bplan, 2).some(p => p.code === 'dropped'), 'bracket: one half alone still leaves lines out');

  // A pasted table: rows matched one to one, values from their own row.
  const tdoc = 'TOP SCORERS IN THE LEAGUE\nRank\tPlayer\tClub\tGoals\n1\tLuka Romero\tLeeds\t21\n2\tOmar Diallo\tFulham\t19\n3\tIvan Petrov\tBurnley\t17\n4\tMarco Silva\tWatford\t15';
  const tsk = S.readSkeleton(tdoc);
  const tplan = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'title', text: 'TOP SCORERS IN THE LEAGUE' }], slides: [] }, tdoc, { skeleton: tsk });
  const row = (rank, entity, m1, m2) => ({ rank, entity, metric1: m1, metric2: m2, team: '' });
  const L1 = rows => ({ template: 'listicle-type-1', uses: ['c1'], fields: { title: 'TOP SCORERS IN THE LEAGUE', entityHeader: 'Player', metric1Header: 'Club', metric2Header: 'Goals', rows } });
  const goodRows = [row('1', 'Luka Romero', 'Leeds', '21'), row('2', 'Omar Diallo', 'Fulham', '19'), row('3', 'Ivan Petrov', 'Burnley', '17'), row('4', 'Marco Silva', 'Watford', '15')];
  eq(PLAN.designProblems(L1(goodRows), tplan, 1), [], 'table: the table as written passes');
  ok(PLAN.designProblems(L1([...goodRows.slice(0, 3), row('4', 'Ivan Petrov', 'Burnley', '17')]), tplan, 1).some(p => p.code === 'dropped'), 'table: a row replaced by a copy of another is refused');
  ok(PLAN.designProblems(L1([...goodRows, row('5', 'Marco Romero', 'Leeds', '21')]), tplan, 1).some(p => p.code === 'invented' && /Marco Romero/.test(p.msg)), 'table: an extra row built from the table\'s words is refused');
  ok(PLAN.designProblems(L1([row('1', 'Luka Romero', 'Leeds', '19'), row('2', 'Omar Diallo', 'Fulham', '21'), ...goodRows.slice(2)]), tplan, 1).some(p => /not in Luka Romero's row/.test(p.msg)), 'table: swapped goal values are refused');
  ok(PLAN.designProblems(L1([row('1', 'Luka Romero', 'Fulham', '21'), row('2', 'Omar Diallo', 'Leeds', '19'), ...goodRows.slice(2)]), tplan, 1).some(p => p.code === 'invented'), 'table: swapped clubs are refused');
  const teamed = { template: 'listicle-type-2', uses: ['c1'], fields: { title: 'TOP SCORERS IN THE LEAGUE', rows: goodRows.map(r => ({ rank: r.rank, entity: r.entity, subtitle: r.metric2, team: 'Rovers' })) } };
  ok(PLAN.designProblems(teamed, tplan, 1).some(p => /team "Rovers"/.test(p.msg)), 'table: a team the brief never names is refused (it would draw a logo)');
  const realTeam = { ...teamed, fields: { ...teamed.fields, rows: goodRows.map(r => ({ rank: r.rank, entity: r.entity, subtitle: r.metric2, team: r.metric1 })) } };
  ok(!PLAN.designProblems(realTeam, tplan, 1).some(p => /team "/.test(p.msg)), 'table: a team from the table is fine');

  // Highlights: exact beats near, ambiguity picks none.
  eq(PLAN.matchRow(['Luka Romero', 'Luca Romano'], 'Luca Romano'), 1, 'highlight: the exact name wins over a near one');
  eq(PLAN.matchRow(['Luca Romano', 'Luka Romero'], 'Luka Romero'), 1, 'highlight: …in either order');
  eq(PLAN.matchRow(['Jalen Brunson', 'Jalen Green'], 'Jalen'), -1, 'highlight: one first name shared by two rows: no guess');
  eq(PLAN.matchRow(['Matthew Tkachuk', 'Ryan Hart'], 'Mathew Tkachuk'), 0, 'highlight: a spelling slip still finds the row');

  // The words above the cover belong to slide 1.
  const ddoc = 'Trade deadline winners\nCOVER: Three teams won big\nSLIDE 2 - THE BIGGEST WIN\nThe Owls got two firsts.';
  const dplan = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Trade deadline winners' }], slides: [] }, ddoc, { skeleton: S.readSkeleton(ddoc) });
  ok(!PLAN.designProblems({ template: 'cover', uses: ['c1'], fields: { pills: ['Trade deadline', 'winners'] } }, dplan, 1).some(p => p.code === 'invented'), 'slide 1: the doc title above the cover is slide 1\'s own words');

  // The carousel: the brief's sections first; run-on parts only use spare room.
  const opt = id => ({ id, template: 'asap-template-1', fields: { title: 't', rows: ['a'] }, lines: ['t'] });
  const entries = Array.from({ length: 9 }, (_, i) => ({ n: i + 2, title: `Section ${i + 2}`, option: opt(`s${i + 2}`), ...(i === 1 ? { more: [opt('s3b')] } : {}) }));
  const c = T0.numberSlides(entries, { workspace: 'instagram' });
  eq([c.slides.length, c.slides.map(x => x.title).filter((t, i, a) => a.indexOf(t) === i).length, c.cut, c.short.map(x => x.n)], [9, 9, [], [3]], 'carousel: 10 sections all kept; the run-on part that does not fit is the one left out');
  const c2 = T0.numberSlides(entries.slice(0, 5), { workspace: 'instagram' });
  eq([c2.slides.length, c2.slides[2].continues, c2.short], [6, true, []], 'carousel: with room, the run-on part follows its slide');
}

// ─── 9. End to end (mocked) ─────────────────────────────────────────────────
for (const name of ['AI_USER_WEEKLY_LIMIT_USD', 'AI_TEAM_WEEKLY_LIMIT_USD', 'AI_DISABLE', 'AI_DISABLE_FEATURES', 'AI_ECONOMY', 'AI_FAIL_CLOSED', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'ES_MCP_ACCESS_TOKEN', 'ES_MCP_REFRESH_TOKEN', 'ES_MCP_CLIENT_ID', 'SLACK_AI_ALERTS_WEBHOOK_URL', 'GENERATE_AI']) delete process.env[name];
process.env.AI_GATEWAY_API_KEY = 'gw-test';
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async url => {
  const href = String(url);
  if (href.endsWith('/rpc/frameup_my_ai_spend')) return reply(200, [{ total_usd: 0, by_feature: {}, calls: 1 }]);
  if (href.endsWith('/rpc/frameup_team_ai_spend')) return reply(200, [{ total_usd: 0 }]);
  if (href.endsWith('/rpc/frameup_my_ai_calls_last_hour')) return reply(200, 0);
  if (href.includes('/rest/v1/') || href.includes('/wp-json/wp/v2/')) return reply(200, []);
  throw new Error(`offline in tests: ${href}`);
};
console.error = () => {};
console.warn = () => {};
const Brief = require(path.join(fnDir, 'brief-design.js'));
const T = Brief._test;
const call = async body => {
  const res = await Brief.handler({ httpMethod: 'POST', headers: { authorization: 'Bearer tok' }, body: JSON.stringify(body) });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};
let planQueue = [];
let planCalls = [];
let webCalls = 0;
T.deps.aiPlan = async args => {
  planCalls.push(args);
  const next = planQueue.shift();
  if (!next) throw new Error('no plan reply left');
  return { text: JSON.stringify(next), cost: 0.03, model: 'anthropic/claude-opus-5.5' };
};
T.deps.aiText = async () => { throw new Error('no writer in these tests'); };
T.deps.aiLight = async () => ({ text: '{"ok": true, "problem": "", "name": ""}', cost: 0.00003 });
T.deps.aiWebResearch = async () => { webCalls += 1; throw new Error('no web in tests'); };
T.deps.aiLayout = async () => { throw new Error('designer down'); };
T.deps.esCoverage = async () => ({ articles: [] });
T.deps.esTags = async () => [];
T.deps.findHeadshot = async () => ({ ok: false, reason: 'not-found' });
T.deps.findPhotos = async args => {
  const who = args.person || '';
  return { ok: true, cost: 0, photos: [{ url: `/api/es-image-search?image=${encodeURIComponent(who)}`, sourceUrl: `https://image-cdn.essentiallysports.com/${encodeURIComponent(who)}.jpg`, title: who, verified: true, kind: 'portrait', source: 'es-agency' }], cutouts: [] };
};
T.deps.fetchTweet = async url => ({ url: url.replace(/\?.*$/, ''), authorName: `Fan ${url.match(/status\/(\d+)/)[1].slice(-2)}`, handle: 'fan', text: `Take number ${url.match(/status\/(\d+)/)[1].slice(-2)}`, dateLabel: '', metrics: '', avatarDataUrl: '', avatarUrl: '', verified: false, truncated: false });
const reset = () => { planQueue = []; planCalls = []; webCalls = 0; T.STATS.at = 0; T.STATS.ttl = 0; };

{
  // A cover and six slides: two of only X posts (2 and 4 links), one with 8
  // lines. The plan designs slide 1 and 2 only, numbered the brief's way.
  reset();
  const tw = n => `https://x.com/fan${n}/status/19${n}000000000000${n}${n}?s=20`;
  const BULLETS = Array.from({ length: 8 }, (_, i) => `The new arena adds feature ${i + 1} for players.`);
  const doc = [
    'COVER: THE KINGS ARE BUILDING A FORTRESS',
    'SLIDE 2 – THE PRICE TAG',
    'The project costs $1.2 billion.',
    'It opens in 2028.',
    'SLIDE 3 – FANS REACT',
    tw(1), tw(2),
    'SLIDE 4 – WHAT IS INSIDE',
    ...BULLETS.map(b => `• ${b}`),
    'SLIDE 5',
    tw(3), tw(4), tw(5), tw(6),
    'SLIDE 6 - WILL IT BRING A TITLE?',
  ].join('\n');
  planQueue.push({
    structure: 'carousel', subject: 'Sacramento Kings', sport: 'NBA',
    copy: [
      { id: 'c1', slide: 1, role: 'headline', text: 'THE KINGS ARE BUILDING A FORTRESS' },
      { id: 'c2', slide: 2, role: 'headline', text: 'THE PRICE TAG' },
      { id: 'c3', slide: 2, role: 'bullet', text: 'The project costs $1.2 billion.' },
      { id: 'c4', slide: 2, role: 'bullet', text: 'It opens in 2028.' },
    ],
    instructions: [], photos: [], research: ['the arena\'s seat count'],
    slides: [
      { n: 1, fit: 'good', designs: [{ template: 'cover', uses: ['c1'], why: 'The headline over a photo', fields: { pills: ['THE KINGS ARE', 'BUILDING A', 'FORTRESS'] } }] },
      { n: 2, fit: 'good', designs: [{ template: 'bullets-photo', uses: ['c2', 'c3', 'c4'], why: 'The price and the date', fields: { title: 'THE PRICE TAG', bullets: ['The project costs *$1.2 billion*.', 'It opens in *2028*.'] } }] },
    ],
    notes: ['Slide 5 was labeled without a title.', 'The arena opens in 2028.'],
  });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'e2e: 200');
  eq(webCalls, 0, 'e2e: a written brief runs no live research (the plan\'s research wish is not a need)');
  ok(/FrameUp read the brief's structure/.test(planCalls[0].messages[0].content) && /Take number 11/.test(planCalls[0].messages[0].content), 'e2e: the planner sees the structure and the X posts\' words');
  eq(body.options[0].template, 'cover', 'e2e: slide 1 as planned');
  const shape = body.slides.map(sl => [sl.n, sl.slot, sl.option.template]);
  eq(shape, [[2, 1, 'bullets-photo'], [3, 2, 'twitter-multi'], [4, 3, 'asap-template-1'], [5, 4, 'asap-template-1'], [6, 5, 'twitter-multi'], [7, 6, 'twitter-multi'], [8, 7, 'question']], 'e2e: every section kept in order; 8 lines on two cards; 4 X posts on two cards');
  eq(body.slideCount, 8, 'e2e: 8 slides (more than the old 5)');
  eq(body.slides[1].option.tweets.map(t => t.text), ['Take number 11', 'Take number 22'], 'e2e: each tweet card carries its own slide\'s posts');
  eq(body.slides[1].tweets.length, 2, 'e2e: the slide lists its X links');
  eq(body.slides[1].option.fields.headline, 'FANS REACT', 'e2e: the tweet card\'s headline is the slide\'s own title');
  eq([...body.slides[2].option.fields.rows, ...body.slides[3].option.fields.rows], BULLETS, 'e2e: all 8 lines, word for word, none cut');
  // (With the Question template in the catalogue, a closing question gets it, not a Cover.)
  eq(body.slides[6].option.fields.question, 'WILL IT BRING A TITLE?', 'e2e: the closing question word for word, on the Question template');
  ok(body.notes.length <= 2 && !body.notes.some(n => /labeled/.test(n)), `e2e: at most 2 plain notes (${body.notes.join(' / ')})`);
  ok(JSON.stringify(body.slides.map(sl => sl.option.fields)).indexOf('http') < 0, 'e2e: no link is printed');
}

{
  // A multi-post doc: post 2 is designed when asked for; the reply lists every post.
  reset();
  const doc = ['COVER: THE FIRST STORY ABOUT THE JETS', 'SLIDE 2 - first story point here', 'POST 2', 'COVER: THE SECOND STORY ABOUT THE NETS', 'SLIDE 2 - second story point here'].join('\n');
  planQueue.push({
    structure: 'carousel', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'THE SECOND STORY ABOUT THE NETS' }, { id: 'c2', slide: 2, role: 'headline', text: 'second story point here' }],
    instructions: [], photos: [], research: [],
    slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['THE SECOND STORY', 'ABOUT THE NETS'] } }] }, { n: 2, designs: [{ template: 'cover', uses: ['c2'], why: 'Headline', fields: { pills: ['second story', 'point here'] } }] }],
    notes: [],
  });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, post: 2, layouts: false });
  eq(status, 200, 'posts e2e: 200');
  eq([body.post, body.posts.map(p => p.title)], [2, ['THE FIRST STORY ABOUT THE JETS', 'THE SECOND STORY ABOUT THE NETS']], 'posts e2e: the reply lists every post and the one designed');
  ok(!/FIRST STORY/.test(planCalls[0].messages[0].content) && /SECOND STORY/.test(planCalls[0].messages[0].content), 'posts e2e: only post 2 goes to the planner');
}

{
  // A pasted table with "T-2" ranks and a highlight wish: no research, the
  // highlight on the right row, nothing invented.
  reset();
  const doc = ['MOST HAT TRICKS SINCE 2015', '(Highlight Auston Mathews in blue)', 'Rank', 'Player', 'Hat tricks', '1', 'Alex Ovechkin', '12', 'T-2', 'Austin Matthews', '11', 'T-2', 'Leon Draisaitl', '11', '4', 'David Pastrnak', '10'].join('\n');
  planQueue.push({
    structure: 'list', copy: [{ id: 'c1', slide: 1, role: 'title', text: 'MOST HAT TRICKS SINCE 2015' }], instructions: [{ text: '(Highlight Auston Mathews in blue)', kind: 'colour' }], photos: [], research: [],
    slides: [{ n: 1, designs: [
      { template: 'listicle-type-2', uses: ['c1'], why: 'Your table', fields: { title: 'MOST HAT TRICKS SINCE 2015', rows: [{ rank: '1', entity: 'Alex Ovechkin', subtitle: '12' }, { rank: 'T-2', entity: 'Austin Matthews', subtitle: '11' }, { rank: 'T-2', entity: 'Leon Draisaitl', subtitle: '11' }, { rank: '4', entity: 'David Pastrnak', subtitle: '10' }] } },
      { template: 'listicle-type-1', uses: ['c1'], why: 'With teams', fields: { title: 'MOST HAT TRICKS SINCE 2015', entityHeader: 'Player', metric1Header: 'TEAM', metric2Header: 'Hat tricks', rows: [{ rank: '1', entity: 'Alex Ovechkin', metric1: 'Capitals', metric2: '12' }, { rank: '2', entity: 'Austin Matthews', metric1: 'Leafs', metric2: '11' }, { rank: '3', entity: 'Leon Draisaitl', metric1: 'Oilers', metric2: '11' }, { rank: '4', entity: 'David Pastrnak', metric1: 'Bruins', metric2: '10' }] } },
    ] }], notes: [],
  });
  planQueue.push({ slides: [{ n: 1, designs: [] }] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'table e2e: 200');
  eq(webCalls, 0, 'table e2e: a pasted table runs no live research');
  ok(!body.options.some(o => o.template === 'listicle-type-1' && /TEAM/i.test(o.fields.metric1Header || '')), 'table e2e: the design with an invented TEAM column is not shown');
  const list = body.options.find(o => o.template === 'listicle-type-2');
  eq(list?.fields.highlight, { row: 'Austin Matthews', color: 'blue' }, 'table e2e: the highlight lands on the row as printed');
  eq(body.directions?.highlight, [{ text: 'Auston Mathews', color: 'blue' }], 'table e2e: slide 1\'s directions go to the page');
}

{
  // A photo note naming two people on slide 1: both are searched.
  reset();
  const doc = 'Cover Slide\nWhy Jokic Trusts Murray Most (image of Nikola Jokic and Jamal Murray)\nslide 2 - THE NUMBERS\nThey have 40 playoff wins together.';
  planQueue.push({
    structure: 'carousel', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Why Jokic Trusts Murray Most' }, { id: 'c2', slide: 2, role: 'headline', text: 'THE NUMBERS' }, { id: 'c3', slide: 2, role: 'bullet', text: 'They have 40 playoff wins together.' }],
    instructions: [], photos: [{ slide: 1, slot: 'main', who: 'Jamal Murray' }], research: [],
    slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['Why Jokic Trusts', 'Murray Most'] } }] }, { n: 2, designs: [{ template: 'asap-template-1', uses: ['c2', 'c3'], why: 'Facts', fields: { title: 'THE NUMBERS', rows: ['They have 40 playoff wins together.'] } }] }],
    notes: [],
  });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'photos e2e: 200');
  eq(body.subject, 'Nikola Jokic', 'photos e2e: the first person the photo note names leads');
  eq(body.sidePhotos?.[0]?.who, 'Jamal Murray', 'photos e2e: the second person gets their own photo');
  eq(body.directions?.photo?.people, ['Nikola Jokic', 'Jamal Murray'], 'photos e2e: both people go to the page');
  ok(!JSON.stringify(body.options.map(o => o.fields)).includes('image of'), 'photos e2e: the photo note is never printed');
}

{
  // The plan fails (no reply): tweet-only slides still become tweet cards on
  // the old path, never a headline-only Cover.
  reset();
  const tw = n => `https://x.com/fan${n}/status/17${n}00000000000${n}`;
  const doc = ['COVER: THE DERBY ENDS IN CHAOS', 'SLIDE 2: Supporters react', tw(1), tw(2), 'SLIDE 3: Players react', tw(3), 'SLIDE 4 - WHAT IT MEANS', 'They drop to fourth with 12 games left.'].join('\n');
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'old path e2e: 200');
  const byN = n => body.slides.find(x => x.n === n);
  eq([byN(2)?.option.template, byN(3)?.option.template], ['twitter-multi', 'twitter-quote'], 'old path e2e: the X-post slides are tweet cards, not Covers');
  eq(byN(2)?.option.tweets?.length, 2, 'old path e2e: each tweet card shows its own slide\'s posts');
}

{
  // A research ask written with instruction bullets still researches when the plan fails.
  reset();
  const doc = 'Top 5 rookies in the WNBA this season by points per game\n- latest numbers please\n- include their team\n- headshots for each';
  await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  ok(webCalls >= 1, 'research e2e: "latest numbers please" bullets do not switch the live check off');
}

{
  // 11 sections: one plain note naming the slide that did not fit.
  reset();
  const doc = Array.from({ length: 11 }, (_, i) => `SLIDE ${i + 1} - POINT ${i + 1} OF THE STORY\nThe club won game ${i + 1} by ${i + 2} goals.`).join('\n');
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  ok(body.notes.some(n => /A carousel holds 10 slides, so slide 11 \("POINT 11 OF THE STORY"\) was left out\./.test(n)), 'over e2e: the note names the brief\'s own slide 11');
  ok(!body.notes.some(n => /11-11/.test(n)), 'over e2e: no broken range');
  ok(body.notes.length <= 2, 'over e2e: at most 2 notes');
}

{
  // Plan path: a tweet slide with a long title keeps it on its own card; a
  // "Cover image:" note is slide 1's photo, not a second post.
  reset();
  const doc = ['COVER: THE RAVENS ARE ROLLING AGAIN', 'Cover image: Lamar Jackson celebrating', 'SLIDE 2 - THE COACH WEIGHS IN ON THE WHOLE THING', 'https://x.com/coach/status/1666666666666666'].join('\n');
  planQueue.push({
    structure: 'carousel', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'THE RAVENS ARE ROLLING AGAIN' }], instructions: [], photos: [], research: [],
    slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['THE RAVENS ARE', 'ROLLING AGAIN'] } }] }], notes: [],
  });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'long title e2e: 200');
  ok(!body.posts, 'long title e2e: one post (the cover photo note is not a post)');
  eq(body.slides.map(x => x.option.template), ['cover', 'twitter-quote'], 'long title e2e: the title card, then the X post');
  eq(body.slides[0].option.fields.pills.join(' '), 'THE COACH WEIGHS IN ON THE WHOLE THING', 'long title e2e: the title word for word');
  eq(body.directions?.photo?.people, ['Lamar Jackson'], 'long title e2e: the cover photo note goes to the page');
  eq(body.subject, 'Lamar Jackson', 'long title e2e: and leads the photo search');
}

// ─── 10. Live round-1 classes (synthetic briefs; never the owner's examples) ─
const CORE10 = require(path.join(root, 'frameup-brief-core.js'));
{
  // A. A table column header the model filed as a "label" is still the
  // person's copy: a list titled with those words is not refused for it.
  const doc = ['WNBA Guards With the Most Career Fouls', 'Rank', 'Guard', 'Career Fouls', '1', 'Diana Taurasi', '1,912*', '2', 'Sue Bird', '1,450', '3', 'Cappie Pondexter', '1,300'].join('\n');
  const plan = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'title', text: 'WNBA Guards With the Most Career Fouls' }], instructions: [{ text: 'Career Fouls', kind: 'label' }, { text: 'Guard', kind: 'label' }], slides: [] }, doc, { skeleton: S.readSkeleton(doc) });
  eq(PLAN.blockingInstructions(plan).map(i => i.text), [], 'A: a column header is copy, never a blocking instruction');
  const list = { template: 'listicle-type-2', uses: ['c1'], fields: { title: 'WNBA Guards With the Most Career Fouls', rows: [{ rank: '1', entity: 'Diana Taurasi', subtitle: '1,912*' }, { rank: '2', entity: 'Sue Bird', subtitle: '1,450' }, { rank: '3', entity: 'Cappie Pondexter', subtitle: '1,300' }] } };
  ok(!PLAN.designProblems(list, plan, 1).some(p => p.code === 'instruction'), 'A: a list whose title holds a header\'s words is not "printing an instruction"');
  const plan2 = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'title', text: 'WNBA Guards With the Most Career Fouls' }], instructions: [{ text: 'make it pop in purple', kind: 'colour' }], slides: [] }, `${doc}\nmake it pop in purple`, { skeleton: S.readSkeleton(`${doc}\nmake it pop in purple`) });
  ok(PLAN.designProblems({ ...list, fields: { ...list.fields, title: 'make it pop in purple' } }, plan2, 1).some(p => p.code === 'instruction'), 'A: a real direction is still never printed');
  // One value column: a Rankings Table becomes a Ranked List (no blank or "-" column invented).
  const one = PLAN.oneValueList({ template: 'listicle-type-1', fields: { title: 'T', entityHeader: 'Guard', metric1Header: 'Career Fouls', metric2Header: '', rows: [{ rank: 'T-1', entity: 'A B', metric1: '9*', metric2: '' }, { rank: 'T-1', entity: 'C D', metric1: '9', metric2: '-' }] } });
  eq([one.template, one.fields.rows.map(r => [r.rank, r.subtitle]), 'entityHeader' in one.fields], ['listicle-type-2', [['T-1', '9*'], ['T-1', '9']], false], 'A: one value a row -> Ranked List, the value as written ("*" and tie ranks kept)');
  eq(PLAN.oneValueList({ template: 'listicle-type-1', fields: { rows: [{ rank: '1', entity: 'A', metric1: '1', metric2: '2' }] } }).template, 'listicle-type-1', 'A: two values a row stay a Rankings Table');
  // FrameUp's own list rides along on a pasted table, whatever the model planned.
  const p3 = PLAN.normalisePlan({ copy: [], slides: [{ n: 1, fit: 'none', designs: [] }] }, doc, { skeleton: S.readSkeleton(doc) });
  const s1 = p3.slides.find(sl => sl.n === 1);
  ok(s1.fit === 'good' && s1.designs.some(d => d.template === 'listicle-type-2' && d.built && d.fields.rows.length === 3 && d.fields.rows[0].subtitle === '1,912*'), 'A: a table slide always gets FrameUp\'s own list design');
}
{
  // A end to end: a one-cell-per-line ranked table, tie ranks, a "*" mark, a
  // highlight wish with a typo; the model files the headers as labels, plans
  // a Rankings Table with one value column and writes a "one slide" note.
  reset();
  const rows = [['T-1', 'Gregg Popovich', '114*'], ['T-1', 'Pat Riley', '114'], ['3', 'Phil Jackson', '99'], ['4', 'Doc Rivers', '97'], ['5', 'Jerry Sloan', '96'], ['T-6', 'George Karl', '94'], ['T-6', 'Rick Carlisle', '94'], ['8', 'Don Nelson', '91'], ['9', 'Red Holzman', '88'], ['10', 'Larry Brown', '86']];
  const doc = ['NBA Coaches With the Most Playoff Losses', '(Highlight Greg Popovich in Gold)', 'Rank', 'Coach', 'Playoff Losses', ...rows.flat()].join('\n');
  planQueue.push({
    structure: 'list', copy: [{ id: 'c1', slide: 1, role: 'title', text: 'NBA Coaches With the Most Playoff Losses' }],
    instructions: [{ text: 'Rank', kind: 'label' }, { text: 'Coach', kind: 'label' }, { text: 'Playoff Losses', kind: 'label' }, { text: '(Highlight Greg Popovich in Gold)', kind: 'colour' }], photos: [], research: [],
    slides: [{ n: 1, fit: 'good', designs: [{ template: 'listicle-type-1', uses: ['c1'], why: 'The table', fields: { title: 'NBA Coaches With the Most Playoff Losses', entityHeader: 'Coach', metric1Header: 'Playoff Losses', metric2Header: '', rows: rows.map(([rank, entity, v]) => ({ rank, entity, metric1: v, metric2: '', team: '' })) } }] }],
    notes: ['All 10 rows sit on one slide as the brief is one section; if it feels crowded, split it 5 + 5.'],
  });
  planQueue.push({ slides: [] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'A e2e: 200');
  const lead = body.options[0];
  eq(lead.template, 'listicle-type-2', 'A e2e: the pasted table leads as a Ranked List (no AI layout, no invented column)');
  const all = [lead, ...(lead.carousel || []).map(c => c.option)].flatMap(o => o.fields.rows);
  eq(all.map(r => [r.rank, r.entity, r.subtitle]), rows, 'A e2e: all 10 rows, in order, ranks and "114*" as written');
  eq([lead.fields.rows.length, lead.carousel?.length], [5, 1], 'A e2e: 5 + 5 over two slides');
  eq(lead.fields.highlight?.row, 'Gregg Popovich', 'A e2e: the highlight lands on the row as printed');
  ok(!body.notes.some(n => /one slide|5 \+ 5/.test(n)), `A e2e: no note contradicting the split (${body.notes.join(' / ')})`);
  ok(body.notes.some(n => /T-1 to 5 on slide 1, T-6 to 10 on slide 2/.test(n)), `A e2e: the split note reads plainly (${body.notes.join(' / ')})`);
}
{
  // A end to end: the model gives up on the table (fit none, no design):
  // FrameUp's own Ranked List holds it.
  reset();
  const doc = ['Most Sacks Allowed Since 2020', 'Rank', 'Quarterback', 'Sacks', '1', 'Daniel Jones', '170', '2', 'Russell Wilson', '168', 'T-3', 'Justin Fields', '150', 'T-3', 'Joe Burrow', '150'].join('\n');
  planQueue.push({ structure: 'list', copy: [{ id: 'c1', slide: 1, role: 'title', text: 'Most Sacks Allowed Since 2020' }], instructions: [], photos: [], research: [], slides: [{ n: 1, fit: 'none', designs: [] }], notes: [] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq([status, body.options[0]?.template, body.options[0]?.fields.rows.map(r => r.subtitle)], [200, 'listicle-type-2', ['170', '168', '150', '150']], 'A e2e: no model design -> FrameUp\'s own Ranked List, every value as written');
}
{
  // B. A bracket's two slides are not a list split: no "entries" note.
  const bracket = { template: 'bracket', fields: { title: 'X', sides: [], part: 0 }, carousel: [{ option: { template: 'bracket' } }] };
  eq(CORE10.listRowsOf(bracket), null, 'B: a bracket has no list rows (the list-split note never runs for it)');
  eq(CORE10.rankSpan([{ rank: 'T-1' }, { rank: '5' }]), 'T-1 to 5', 'B: a tie rank span reads "T-1 to 5"');
  eq(CORE10.rankSpan([{ rank: '6' }, { rank: '10' }]), '6-10', 'B: a plain span stays "6-10"');
  eq(PLAN.inventedStrings({ games: [{ winner: 'a', a: { name: 'Owls' } }] }, 'Owls'), [], 'B: a bracket game\'s winner side ("a" / "b") is never "invented copy"');
}
{
  // C. Unreadable X posts: one plain note, never a second from the model.
  eq(PLAN.cleanNotes(['The X posts on slides 4 and 5 could not be read, so check their links are pasted.', 'The tweet could not be loaded.', 'Slide 3 has no photo of the coach.']), ['Slide 3 has no photo of the coach.'], 'C: the model\'s X-post and link notes are dropped (FrameUp says it once)');
  reset();
  const doc = ['SLIDE 1 – TITLE', 'The Falcons Bench Their Starting Quarterback', 'SLIDE 2 – WHAT HAPPENED', 'Raheem Morris made the change after a third straight loss.', 'SLIDE 3 – FANS REACT', 'https://x.com/birdfan/status/1900000000000000071'].join('\n');
  const realTweet = T.deps.fetchTweet;
  T.deps.fetchTweet = async () => null;
  planQueue.push({ structure: 'carousel', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'The Falcons Bench Their Starting Quarterback' }, { id: 'c2', slide: 2, role: 'headline', text: 'WHAT HAPPENED' }, { id: 'c3', slide: 2, role: 'bullet', text: 'Raheem Morris made the change after a third straight loss.' }], instructions: [], photos: [], research: [],
    slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['The Falcons Bench', 'Their Starting', 'Quarterback'] } }] }, { n: 2, designs: [{ template: 'asap-template-1', uses: ['c2', 'c3'], why: 'Facts', fields: { title: 'WHAT HAPPENED', rows: ['Raheem Morris made the change after a third straight loss.'] } }] }],
    notes: ['The X post on slide 3 could not be read from its link.'] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  T.deps.fetchTweet = realTweet;
  eq(body.notes.filter(n => /X post|tweet/i.test(n)).length, 1, `C e2e: one note about the unreadable X post (${body.notes.join(' / ')})`);
}
{
  // D. A short list of bare names is a Ranked List with a logo / headshot a row.
  const sk = S.readSkeleton('Slide 1: Where Could Kirk Cousins Land?\nFalcons\nJets\nBroncos\nBrowns');
  eq(sk.slides[0].names, ['Falcons', 'Jets', 'Broncos', 'Browns'], 'D: four team names, one a line, are read as a names list');
  eq(S.readNames(['Two regulation courts.', 'A new practice gym', 'Opens in 2027']), null, 'D: sentences are not names');
  eq(S.readNames(['Kansas City Royals - MLB', 'Sporting Kansas City - MLS', 'Kansas City Current - NWSL']), null, 'D: "name - league" lines are not bare names');
  eq(S.readNames(['26.4 PPG', '12.4 RPG', '9.0 APG']), null, 'D: stat lines are not names');
  ok(/a list of 4 names/.test(S.promptBlock(sk)), 'D: the planner is told the slide is a names list');
  reset();
  const doc = 'Slide 1: Where Could Kirk Cousins Land?\nFalcons\nJets\nBroncos\nBrowns';
  planQueue.push({ structure: 'list', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Where Could Kirk Cousins Land?' }, ...['Falcons', 'Jets', 'Broncos', 'Browns'].map((t, i) => ({ id: `n${i}`, slide: 1, role: 'bullet', text: t }))], instructions: [], photos: [], research: [],
    slides: [{ n: 1, fit: 'good', designs: [{ template: 'asap-template-1', uses: ['c1', 'n0', 'n1', 'n2', 'n3'], why: 'Rows', fields: { title: 'Where Could Kirk Cousins Land?', rows: ['Falcons', 'Jets', 'Broncos', 'Browns'] } }] }], notes: [] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(status, 200, 'D e2e: 200');
  eq([body.options[0].template, body.options[0].fields.rows.map(r => r.entity), body.options[0].fields.rows.map(r => r.subtitle)], ['listicle-type-2', ['Falcons', 'Jets', 'Broncos', 'Browns'], ['', '', '', '']], 'D e2e: the names lead as a Ranked List, word for word, nothing added');
  ok(body.options.some(o => o.template === 'asap-template-1'), 'D e2e: the model\'s bullet card stays as an alternative');
  eq(CORE10.checkFields('instagram', 'multi-panel', { title: 'Where Could Kirk Cousins Land?', sections: ['Falcons', 'Jets'].map(t => ({ head: t, lines: [t] })) }).error ? 'refused' : 'kept', 'refused', 'D: a Multi-Panel whose sections only repeat their titles is refused');
}
{
  // E. Copy casing is stored as typed (display casing is the template's job):
  // mixed case stays mixed, ALL CAPS stays caps, on the model's design and on
  // FrameUp's own fill of a slide the model did not plan.
  reset();
  const doc = ['SLIDE 1 – COVER', 'Paige Bueckers Signs Her Rookie Extension', 'SLIDE 2 – What Happens Next?', 'Bueckers is eligible for a supermax after the 2028 season.', 'SLIDE 3 – WHAT THE GM SAID', 'The general manager called her the face of the franchise.'].join('\n');
  planQueue.push({ structure: 'carousel', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Paige Bueckers Signs Her Rookie Extension' }, { id: 'c2', slide: 2, role: 'headline', text: 'What Happens Next?' }, { id: 'c3', slide: 2, role: 'bullet', text: 'Bueckers is eligible for a supermax after the 2028 season.' }], instructions: [], photos: [], research: [],
    slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['Paige Bueckers', 'Signs Her Rookie', 'Extension'] } }] }, { n: 2, designs: [{ template: 'asap-template-1', uses: ['c2', 'c3'], why: 'Facts', fields: { title: 'What Happens Next?', rows: ['Bueckers is eligible for a supermax after the 2028 season.'] } }] }], notes: [] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq(body.slides.find(x => x.n === 2)?.option.fields.title, 'What Happens Next?', 'E e2e: a mixed-case title is stored as typed (never uppercased)');
  const s3 = body.slides.find(x => x.n === 3)?.option;
  ok(s3 && JSON.stringify(s3.fields).includes('WHAT THE GM SAID'), `E e2e: an ALL CAPS title is stored as typed (${JSON.stringify(s3?.fields)})`);
}
{
  // F. Grouped sections: a new layout gets every section title right before
  // its own lines, and one that leaves a line out is not used.
  const doc = ['COVER: THE NHL ARENA RACE', 'SLIDE 2 – MORE TEAMS ARE BUILDING', 'UTAH MAMMOTH', '• A new arena is planned downtown for 2030.', '• The team owns the land already.', 'SEATTLE KRAKEN', '• Adding a second practice rink next year.', 'OTTAWA SENATORS', '• Moving to LeBreton Flats by 2031.'].join('\n');
  const skel = S.readSkeleton(doc);
  const plan = PLAN.normalisePlan({ structure: 'carousel', copy: [{ id: 'h', slide: 2, role: 'headline', text: 'MORE TEAMS ARE BUILDING' }, { id: 'b1', slide: 2, role: 'bullet', text: 'A new arena is planned downtown for 2030.' }, { id: 'n1', slide: 2, role: 'name', text: 'UTAH MAMMOTH' }], slides: [] }, doc, { skeleton: skel });
  eq(PLAN.layoutInput(plan, 2).ask.bullets, ['UTAH MAMMOTH', 'A new arena is planned downtown for 2030.', 'The team owns the land already.', 'SEATTLE KRAKEN', 'Adding a second practice rink next year.', 'OTTAWA SENATORS', 'Moving to LeBreton Flats by 2031.'], 'F: the layout gets each group title before its own lines, in order');
  const scene = lines => ({ layers: lines.map(text => ({ type: 'text', text })) });
  eq(PLAN.layoutMisses(plan, 2, scene(['MORE TEAMS ARE BUILDING', 'A new arena is planned downtown for 2030.', 'The team owns the land already.', 'Adding a second practice rink next year.', 'Moving to LeBreton Flats by 2031.'])), ['UTAH MAMMOTH', 'SEATTLE KRAKEN', 'OTTAWA SENATORS'], 'F: a layout that drops the group titles is caught');
  eq(PLAN.layoutMisses(plan, 2, scene(['MORE TEAMS ARE BUILDING', 'UTAH MAMMOTH', 'A new arena is planned downtown for 2030.', 'The team owns the land already.', 'SEATTLE KRAKEN', 'Adding a second practice rink next year.', 'OTTAWA SENATORS', 'Moving to LeBreton Flats by 2031.'])), [], 'F: a layout with every line passes');
  // End to end: the model finds no template (fit none) and the designer is down.
  reset();
  planQueue.push({ structure: 'carousel', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'THE NHL ARENA RACE' }, { id: 'h', slide: 2, role: 'headline', text: 'MORE TEAMS ARE BUILDING' }], instructions: [], photos: [], research: [],
    slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['THE NHL', 'ARENA RACE'] } }] }, { n: 2, fit: 'none', designs: [] }], notes: [] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc });
  eq(status, 200, 'F e2e: 200');
  const parts = body.slides.filter(x => Math.floor(x.n) === 2 || x.continues);
  const shown = JSON.stringify(parts.map(x => x.option.scene?.layers?.map(l => l.text) || x.option.fields)).toLowerCase();
  ok(skel.slides[1].groups.flatMap(g => [g.title, ...g.lines]).every(line => shown.includes(line.toLowerCase())), `F e2e: every group title and line is on slide 2 (${shown.slice(0, 300)})`);
}

{
  // F. A Multi-Panel keeps each brief line whole (never one line cut in two to
  // fit 70 characters), and a plan that holds every line gets no "card holds
  // 6" note.
  const brief = 'SLIDE 1 - DEADLINE WINNERS\nRavens\n- Added a starting cornerback from the Jaguars for a fifth-round pick in 2027.\n- Kept their whole defensive line.\nBills\n- Re-signed their left tackle.';
  const mp = lines => ({ title: 'DEADLINE WINNERS', sections: [{ head: 'Ravens', lines }, { head: 'Bills', lines: ['Re-signed their left tackle.'] }] });
  ok(/part of a longer line/.test(CORE10.checkFields('instagram', 'multi-panel', mp(['Added a starting cornerback from the Jaguars', 'for a fifth-round pick in 2027.', 'Kept their whole defensive line.']), { brief }).error || ''), 'F: a brief line cut in two on a Multi-Panel is refused');
  const b2 = 'SLIDE 1 - X\nLiberty: $80 million facility\nSky: $38 million center';
  ok(!CORE10.checkFields('instagram', 'multi-panel', { title: 'X', sections: [{ head: 'Liberty', lines: ['$80 million facility'] }, { head: 'Sky', lines: ['$38 million center'] }] }, { brief: b2 }).error, 'F: a "Team: line" split into the title and its line is fine');
  reset();
  const doc = ['SLIDE 1 – WHERE THE TOP FREE AGENTS STAND', 'JUAN SOTO', '• Turned down a 12-year offer from his old team.', '• Has met with three clubs this week.', 'PETE ALONSO', '• Wants a five-year deal at minimum.', '• The Mets have not made a new offer.', 'CORBIN BURNES', '• Expected to sign before the winter meetings.'].join('\n');
  const groups = [['JUAN SOTO', ['Turned down a 12-year offer from his old team.', 'Has met with three clubs this week.']], ['PETE ALONSO', ['Wants a five-year deal at minimum.', 'The Mets have not made a new offer.']], ['CORBIN BURNES', ['Expected to sign before the winter meetings.']]];
  planQueue.push({ structure: 'single', copy: [{ id: 'h', slide: 1, role: 'headline', text: 'WHERE THE TOP FREE AGENTS STAND' }], instructions: [], photos: [], research: [],
    slides: [{ n: 1, fit: 'good', designs: [{ template: 'multi-panel', uses: ['h'], why: 'Each player with his lines', fields: { title: 'WHERE THE TOP FREE AGENTS STAND', sections: groups.map(([head, lines]) => ({ head, sub: '', lines })) } }] }], notes: [] });
  const { status, body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  eq([status, body.options[0]?.template], [200, 'multi-panel'], 'F e2e: grouped sections on a Multi-Panel');
  ok(!body.notes.some(n => /card holds 6/.test(n)), `F e2e: no false "card holds 6" note when every line is shown (${body.notes.join(' / ')})`);
}

{
  // C. Slides of only X posts that cannot be read: never a stand-in layout of
  // the title alone; they are left out with ONE note naming them.
  reset();
  const doc = ['SLIDE 1 – TITLE', 'The Rangers Fire Their Manager', 'SLIDE 2 – WHY IT HAPPENED', 'The team lost 12 of its last 15 games.', 'SLIDE 3 – HOW FANS REACTED', 'https://x.com/rfan1/status/1900000000000000081', 'https://x.com/rfan2/status/1900000000000000082', 'SLIDE 4', 'https://x.com/rfan3/status/1900000000000000083'].join('\n');
  const realTweet = T.deps.fetchTweet;
  T.deps.fetchTweet = async () => null;
  planQueue.push({ structure: 'carousel', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'The Rangers Fire Their Manager' }, { id: 'c2', slide: 2, role: 'headline', text: 'WHY IT HAPPENED' }, { id: 'c3', slide: 2, role: 'bullet', text: 'The team lost 12 of its last 15 games.' }, { id: 'c4', slide: 3, role: 'headline', text: 'HOW FANS REACTED' }], instructions: [], photos: [], research: [],
    slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['The Rangers Fire', 'Their Manager'] } }] }, { n: 2, designs: [{ template: 'asap-template-1', uses: ['c2', 'c3'], why: 'Facts', fields: { title: 'WHY IT HAPPENED', rows: ['The team lost 12 of its last 15 games.'] } }] }, { n: 3, fit: 'good', designs: [{ template: 'twitter-multi', uses: ['c4'], why: 'Posts', fields: { headline: 'HOW FANS REACTED' } }] }],
    notes: [] });
  planQueue.push({ slides: [] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: doc });
  T.deps.fetchTweet = realTweet;
  eq(body.slides.map(x => [x.n, x.option.template]), [[2, 'asap-template-1']], 'C e2e: the unreadable X-post slides are left out, never a title-only layout');
  eq(body.notes.filter(n => /X post/.test(n)), ['The X posts on slides 3, 4 could not be read (private or deleted), so those slides are not in the carousel.'], `C e2e: one note names both slides (${body.notes.join(' / ')})`);
}

{
  // A text card prints each line once; a fact is never set inside a quote card's quote.
  const doc = 'Slide 1: Scottie Scheffler Wins the Open\nSlide 2: What he said\nScheffler spoke to reporters after the round.\n"I just tried to stay patient all week."';
  const plan = PLAN.normalisePlan({ copy: [{ id: 'h', slide: 1, role: 'headline', text: 'Scottie Scheffler Wins the Open' }, { id: 't', slide: 2, role: 'text', text: 'Scheffler spoke to reporters after the round.' }, { id: 'q', slide: 2, role: 'quote', text: '"I just tried to stay patient all week."' }], slides: [] }, doc, { skeleton: S.readSkeleton(doc) });
  ok(PLAN.designProblems({ template: 'asap-template-1', uses: ['h'], fields: { title: 'Scottie Scheffler Wins the Open', rows: ['Scottie Scheffler Wins the Open', 'Scottie Scheffler Wins the Open'] } }, plan, 1).some(p => p.code === 'duplicate'), 'a bullet card that repeats its title as rows is refused');
  ok(PLAN.designProblems({ template: 'quote-card', uses: ['t', 'q'], fields: { title: 'What he said', quote: 'Scheffler spoke to reporters after the round.\n"I just tried to stay patient all week."', speaker: 'Scheffler' } }, plan, 2).some(p => p.code === 'role'), 'a reported-speech line inside a quote card\'s quote is refused');
}

{
  // A later slide's new layout reads only that slide's words: never another
  // slide's copy or a "SLIDE 2 -" label; a table slide's layout gets its rows.
  reset();
  const doc = ['SLIDE 1 – COVER', "A'ja Wilson Signs a Record Extension", 'SLIDE 2 – THE NUMBERS', 'The deal is worth a reported $1.4 million a year.', 'SLIDE 3 – "WE ARE NOT DONE"', 'Wilson spoke after signing at the team facility.', '"We are not done. This city deserves another title."'].join('\n');
  planQueue.push({ structure: 'carousel', copy: [{ id: 'c1', slide: 1, role: 'headline', text: "A'ja Wilson Signs a Record Extension" }, { id: 'c2', slide: 2, role: 'headline', text: 'THE NUMBERS' }, { id: 'c3', slide: 2, role: 'bullet', text: 'The deal is worth a reported $1.4 million a year.' }, { id: 'c4', slide: 3, role: 'headline', text: '"WE ARE NOT DONE"' }, { id: 'c5', slide: 3, role: 'quote', text: '"We are not done. This city deserves another title."' }, { id: 'c6', slide: 3, role: 'speaker', text: 'Wilson' }], instructions: [], photos: [], research: [],
    slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ["A'ja Wilson Signs", 'a Record', 'Extension'] } }] }, { n: 2, designs: [{ template: 'asap-template-1', uses: ['c2', 'c3'], why: 'Facts', fields: { title: 'THE NUMBERS', rows: ['The deal is worth a reported $1.4 million a year.'] } }] }, { n: 3, fit: 'none', designs: [] }], notes: [] });
  const seen = [];
  const realLayout = T.deps.aiLayout;
  T.deps.aiLayout = async args => { seen.push(JSON.stringify(args.messages || '')); throw new Error('designer down'); };
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: doc });
  T.deps.aiLayout = realLayout;
  ok(seen.length && seen.every(m => !/SLIDE 2|1\.4 million|Record Extension/i.test(m)), `layout: the designer is given only slide 3's words (${seen.length} call(s))`);
  const s3 = body.slides.find(x => x.n === 3)?.option;
  const printed = JSON.stringify((s3?.scene?.layers || []).map(l => l.text || '')) + JSON.stringify(s3?.scene ? '' : s3?.fields || '');
  ok(s3 && !/SLIDE 2|1\.4 million|Record Extension/i.test(printed), `layout: slide 3 prints none of slide 1-2's words or labels (${printed.slice(0, 300)})`);
  const tdoc = ['Most Sacks Allowed Since 2020', 'Rank', 'Quarterback', 'Sacks', '1', 'Daniel Jones', '170', '2', 'Russell Wilson', '168', 'T-3', 'Justin Fields', '150'].join('\n');
  const tplan = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'title', text: 'Most Sacks Allowed Since 2020' }], slides: [] }, tdoc, { skeleton: S.readSkeleton(tdoc) });
  const tin = PLAN.layoutInput(tplan, 1);
  eq([tin.ask.bullets, tin.ask.table.rows.map(r => [r.rank, ...r.cells])], [[], [['1', 'Daniel Jones', '170'], ['2', 'Russell Wilson', '168'], ['T-3', 'Justin Fields', '150']]], 'layout: a table slide goes to the layout as its rows, tie ranks as typed');
  eq(PLAN.slideText(tplan, 1).split('\n')[0], 'Most Sacks Allowed Since 2020', 'layout: the slide text starts with its own title');
}

{
  // A table slide's new layout must show every row's name AND value.
  const tdoc = ['Most Sacks Allowed Since 2020', 'Rank', 'Quarterback', 'Sacks', '1', 'Daniel Jones', '170', '2', 'Russell Wilson', '168', 'T-3', 'Justin Fields', '150'].join('\n');
  const tplan = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'title', text: 'Most Sacks Allowed Since 2020' }], slides: [] }, tdoc, { skeleton: S.readSkeleton(tdoc) });
  const scene = lines => ({ layers: lines.map(text => ({ type: 'text', text })) });
  eq(PLAN.layoutMisses(tplan, 1, scene(['MOST SACKS ALLOWED SINCE 2020', 'DANIEL JONES', 'RUSSELL WILSON', 'JUSTIN FIELDS'])), ['170', '168', '150'], 'layout: a table layout without the values is caught');
  // A model note about a template nobody is shown is not passed on.
  reset();
  const doc = 'SLIDE 1 – COVER\nThe Thunder Lock Up Their Core\nSLIDE 2 – WHAT HE SAID\nThe GM spoke after the signing.\n"This group is just getting started."';
  planQueue.push({ structure: 'carousel', copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'The Thunder Lock Up Their Core' }, { id: 'c2', slide: 2, role: 'headline', text: 'WHAT HE SAID' }, { id: 'c3', slide: 2, role: 'text', text: 'The GM spoke after the signing.' }, { id: 'c4', slide: 2, role: 'quote', text: '"This group is just getting started."' }], instructions: [], photos: [], research: [],
    slides: [{ n: 1, designs: [{ template: 'cover', uses: ['c1'], why: 'Headline', fields: { pills: ['The Thunder Lock', 'Up Their Core'] } }] }, { n: 2, designs: [{ template: 'asap-template-1', uses: ['c2', 'c3', 'c4'], why: 'Facts', fields: { title: 'WHAT HE SAID', rows: ['The GM spoke after the signing.', '"This group is just getting started."'] } }] }],
    notes: ['On slide 2 the first line is not printed on the Quote Card; it is context.'] });
  const { body } = await call({ mode: 'design', workspace: 'instagram', brief: doc, layouts: false });
  ok(!body.notes.some(n => /Quote Card/.test(n)), `notes: none about a Quote Card nobody is shown (${body.notes.join(' / ')})`);
}

// ─── 11. Live eval classes (synthetic briefs; never the eval cases) ────────
{
  // Copy as typed: the model's re-cased / re-punctuated run of the person's
  // words is put back exactly as typed.
  eq(PLAN.restoreTyped({ pills: ['The Bullpen Was', 'Perfect Again'] }, ['The bullpen was perfect again.']).pills, ['The bullpen was', 'perfect again.'], 'typed: pills keep the brief\'s case and full stop');
  eq(PLAN.restoreTyped({ pills: ['The Trade Deadline', 'Team By Team'] }, ['THE TRADE DEADLINE, TEAM BY TEAM']).pills, ['THE TRADE DEADLINE,', 'TEAM BY TEAM'], 'typed: a comma inside a headline cut into pills stays');
  eq(PLAN.restoreTyped({ a: { name: 'Jalen Hurts' }, rows: [{ entity: 'Saquon Barkley' }] }, ['Jalen Hurts: 280 YDS', '1. Saquon Barkley, Eagles']), { a: { name: 'Jalen Hurts' }, rows: [{ entity: 'Saquon Barkley' }] }, 'typed: a label colon or a row separator is never added to a name');
  eq(PLAN.restoreTyped({ bullets: ['He has *two* sacks.', 'Denver is *7-2* at home.'] }, ['- He has *two* sacks.', '- Denver is 7-2 at home.']).bullets, ['He has *two* sacks.', 'Denver is 7-2 at home.'], 'typed: a brief that marks its own emphasis loses the model\'s added emphasis');
  eq(PLAN.restoreTyped({ bullets: ['Denver is *7-2* at home'] }, ['- Denver is 7-2 at home.']).bullets, ['Denver is *7-2* at home.'], 'typed: with no emphasis in the brief the template\'s emphasis stays');
  eq(PLAN.restoreTyped({ bullets: ['He has three games with *8 or more blocks*.'] }, ['He has three games with 8 or more blocks.']).bullets, ['He has three games with *8 or more blocks*.'], 'typed: emphasis closing before the full stop keeps its closing star');
  eq(PLAN.restoreTyped({ pills: ['Title Race', 'Two Players', 'One Year-End', 'No. 1'] }, ['Title Race: Two Players, One Year-End No. 1']).pills.join(' '), 'Title Race: Two Players, One Year-End No. 1', 'typed: a colon inside a headline cut into pills stays');
  {
    const plan = { slides: [{ n: 7 }], copy: [{ slide: 7, role: 'line', text: 'The defensive coordinator has turned down two head-coaching interviews.' }], photos: [] };
    const scene = { layers: [{ type: 'text', role: 'headline', text: 'THE DEFENSIVE COORDINATOR HAS TURNED DOWN TWO HEAD-COACHING INTERVIEWS.' }, { type: 'text', role: 'body', text: 'The defensive coordinator has turned down two head-coaching interviews.' }] };
    eq(PLAN.dropInventedLayers(plan, 7, scene).scene.layers.map(l => l.role), ['headline'], 'layout: a line printed twice (caps, then as body) is shown once');
  }
  eq(PLAN.restoreTyped({ pills: ['A Long Season Finally', 'Ends Tonight For', 'The Whole Franchise'] }, ['A long season finally ends tonight for the whole franchise, again.']).pills.join(' '), 'A long season finally ends tonight for the whole franchise,', 'typed: a pill run inside a longer line takes only its own words');
}
{
  // A new layout's own words are taken off; the person's words stay.
  const doc = 'SLIDE 1\nTHE RAPTORS ARE SURGING\nSLIDE 2\nToronto has won nine of its last ten.';
  const plan = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'THE RAPTORS ARE SURGING' }, { id: 'c2', slide: 2, role: 'headline', text: 'Toronto has won nine of its last ten.' }], slides: [] }, doc, { skeleton: S.readSkeleton(doc) });
  const res = PLAN.dropInventedLayers(plan, 2, { layers: [{ type: 'pill', role: 'kicker', text: 'RAPTORS OFFENSE' }, { type: 'text', role: 'headline', text: 'TORONTO HAS WON NINE OF ITS LAST TEN.' }, { type: 'text', bind: 'subject' }, { type: 'text', text: '2' }] }, { subject: 'Toronto Raptors Basketball' });
  eq(res.dropped, ['RAPTORS OFFENSE', 'subject'], 'layout: an invented kicker and a guessed subject are taken off');
  eq(res.scene.layers.map(l => l.text || l.bind), ['TORONTO HAS WON NINE OF ITS LAST TEN.', '2'], 'layout: the slide\'s own line and a short index stay');
}
{
  // A one-line section under a bare label is a slide of its own (never lost).
  const sk = S.readSkeleton('SLIDE 1\nTHE JETS ARE BACK\nSLIDE 2\nNew York has won four straight road games.').slides[1];
  const ways = PLAN.fallbackDesigns(sk);
  ok(ways.some(w => w[0].template === 'cover' && w[0].fields.pills.join(' ') === 'New York has won four straight road games.'), `fill: an untitled one-line slide gets a Cover of its words (${JSON.stringify(ways)})`);
  // A table header may carry a digit; it is still the header.
  const tab = S.readSkeleton('Best Free-Throw Shooters\nRank\tPlayer\tFT%\n1\tAlex Cole\t94.1\n2\tBen Ito\t92.0\n3\tCal Diaz\t91.5').slides[0].table;
  eq([tab.rankHeader, tab.headers, tab.rows[0]], ['Rank', ['Player', 'FT%'], { rank: '1', cells: ['Alex Cole', '94.1'] }], 'table: "FT%" is a header, not a row');
  const one = S.readSkeleton(['Most Top-5 Finishes', 'Rank', 'Driver', 'Top-5s', '1', 'Ana Ruiz', '14', '2', 'Bo Lin', '12', '3', 'Cy Moss', '9'].join('\n')).slides[0].table;
  eq(one && [one.headers, one.rows.length], [['Driver', 'Top-5s'], 3], 'table: one cell a line with a "Top-5s" header is read');
}
{
  // Highlight wishes in everyday words.
  const hl = t => S.readSkeleton(`${t}\nx\ny`).slides[0].dir.highlight;
  eq(hl("colour Ruiz's row green pls"), [{ text: 'Ruiz', color: 'green' }], 'highlight: "colour X\'s row green pls"');
  eq(hl("make Haas's row purple"), [{ text: 'Haas', color: 'purple' }], 'highlight: "make X\'s row purple"');
  eq(hl('make it pop'), [], 'highlight: "make it pop" is no highlight');
  // A wish naming the row by another cell ("the Suns guard").
  const d = PLAN.applyHighlight({ template: 'listicle-type-1', fields: { rows: [{ entity: 'Ann Lee', metric1: 'Lakers', metric2: '1' }, { entity: 'Bo Kim', metric1: 'Suns', metric2: '2' }] } }, [{ text: 'the Suns guard', color: 'orange' }]);
  eq(d.fields.highlight, { row: 'Bo Kim', color: 'orange' }, 'highlight: the one row whose team cell the wish names');
  // A link labelled with a few pointing words is a reference, not copy.
  const ref = S.readSkeleton('SLIDE 1 - WHO GETS THE LAST SPOT?\nthis vibe → https://example.com/look/123\nSLIDE 2 - THE CASE\nA line.').slides[0];
  eq([ref.items, Boolean(ref.dir.reference)], [[], true], 'reference: "this vibe → <link>" is never printed');
  // "pic idea: the two of them": both people the slide names.
  eq(S.readSkeleton('Kerr and Curry Disagree\npic idea: the two of them arguing').slides[0].dir.photo.both, true, 'photo: "the two of them" means both');
  // Invisible characters a doc pastes.
  eq(S.cleanBrief('\u200bCOVER: A\ufeff B\u00ad'), 'COVER: A B', 'clean: zero-width space, BOM and soft hyphen are dropped');
}
{
  // A short heading line the model filed as a label is the person's copy.
  const doc = 'Grand Slam picks\nQuarterfinal A\nAna Ruiz vs Bo Lin\nQuarterfinal B\nCy Moss vs Di Park';
  const plan = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Grand Slam picks' }], instructions: [{ text: 'Quarterfinal A', kind: 'label' }, { text: 'pic idea: both', kind: 'photo' }], slides: [] }, doc, { skeleton: S.readSkeleton(doc) });
  eq(PLAN.blockingInstructions(plan).map(i => i.text), ['pic idea: both'], 'labels: a section heading is copy; a photo note still blocks');
  // A bracket pasted from a sheet: tab columns, the side's own name, two slides when asked.
  const brief = 'Cup Predictions\nNorth Division\nRound 1\tPick\n(1) Hawks vs (4) Owls\tHawks in 5\n(2) Bears vs (3) Wolves\tWolves in 7\nSouth Division\nRound 1\tPick\n(1) Lions vs (4) Foxes\tLions in 4\n(2) Rams vs (3) Elk\tRams in 6\nCup Final\nHawks vs Lions\tHawks in 6';
  const r = CORE10.checkFields('instagram', 'bracket', { title: 'Cup Predictions', slides: 2 }, { brief });
  ok(!r.error, `bracket: read (${r.error || ''})`);
  eq([r.fields.sides.map(x => x.name), r.fields.sides[0].rounds[0].name, r.fields.sides[0].rounds[0].games[0]], [['North Division', 'South Division'], 'Round 1', { a: { seed: '1', name: 'Hawks' }, b: { seed: '4', name: 'Owls' }, winner: 'a', score: 'in 5' }], 'bracket: tab picks split off, header cells dropped, side names as typed');
  eq([r.fields.span, CORE10.paginate({ template: 'bracket', fields: r.fields }).carousel?.length], [2, 1], 'bracket: asked for two slides, one picture over two');
  eq(CORE10.checkFields('instagram', 'bracket', { title: 'Cup Predictions' }, { brief }).fields.span, 1, 'bracket: not asked, three columns stay on one slide');
}
{
  // A design that prints the same sentence twice (title and row) is refused.
  const res = T.checkOption('instagram', { template: 'asap-template-1', fields: { title: 'Denver has won six straight games.', rows: ['Denver has won six straight games.'] } }, { brief: 'Denver has won six straight games.', corpus: '', leads: new Map(), tweets: [], urls: new Set() }, 0);
  ok(!res.option && /printed twice/.test(res.errors.join(' ')), `check: a line printed twice is refused (${JSON.stringify(res.errors)})`);
}

// ─── 11. Round 3: any brief's shape, not only the examples' (synthetic) ────
{
  // Headers in every common form: markdown, Card / Frame / Page / Panel /
  // Graphic, word numbers, a spoken lead-in. Each brief reads as its slides.
  const four = word => [`${word} 1`, 'Why The Owls Trust Their Kicker', `${word} 2`, 'He is 31 of 32 this year.', `${word} 3`, 'Two of them came from 55+ yards.', `${word} 4`, 'Is he the best in the league?'].join('\n');
  ['Card', 'FRAME', 'Page', 'panel', 'Graphic', 'Part', 'Slide'].forEach(word => eq(S.readSkeleton(S.cleanBrief(four(word))).slides.length, 4, `headers: "${word} N" starts a slide`));
  eq(S.readSkeleton(S.cleanBrief('## Card 1\n**Why The Owls Trust Their Kicker**\n\n## Card 2\nHe is 31 of 32 this year.')).slides.map(x => x.title || x.items[0]), ['Why The Owls Trust Their Kicker', 'He is 31 of 32 this year.'], 'headers: markdown "## Card N" and a **bold** title line (marks off, words kept)');
  eq(S.readSkeleton('ok so slide one: the owls did it again\nslide two: they won 9 straight\nslide three - who stops them?').slides.map(x => x.title), ['the owls did it again', 'they won 9 straight', 'who stops them?'], 'headers: a spoken lead-in and word numbers');
  eq(S.readSkeleton('Frame 1 — Most Saves in a Season\nAna Ruiz, Owls, 31\nBo Lin, Hawks, 29\nCy Moss, Elk, 27').slides[0].title, 'Most Saves in a Season', 'headers: a lone "Frame 1 —" opening the brief is a label');
  const photoNote = S.readSkeleton('SLIDE 1\nThe Owls Win It All\nImage 1: Ana Ruiz celebrating\nSLIDE 2\nShe made 31 saves.');
  eq([photoNote.slides.length, photoNote.slides[0].dir.photo?.people], [2, ['Ana Ruiz']], 'headers: "Image 1: X" under a slide stays a photo note (one "Image" line is not a section)');
  eq(S.readSkeleton('Part 2 of the story is the defense.\nIt allowed 9 points.').slides.length, 1, 'headers: "Part 2 of the story…" is copy');
  // Not sure of the breaks: the plan is not held to one slide.
  const loose = S.readSkeleton('Section 1: draft well\nThey took a QB.\nSection 2: trade smart\nThey added a WR.');
  ok(loose.unsure && /could not tell where this brief's slides start/.test(S.promptBlock(loose)) && !/Never merge, drop or reorder/.test(S.promptBlock(loose)), 'headers: unknown numbered sections -> no "1 slide, never merge" instruction');
  const lp = PLAN.normalisePlan({ copy: [{ id: 'c1', slide: 1, role: 'headline', text: 'Section 1: draft well' }, { id: 'c2', slide: 2, role: 'text', text: 'They added a WR.' }], slides: [] }, 'Section 1: draft well\nThey took a QB.\nSection 2: trade smart\nThey added a WR.', { skeleton: loose });
  eq(lp.copy.map(c => c.slide), [1, 2], 'headers: unsure breaks keep the plan\'s own slide numbers');
  eq(S.readSkeleton('Round 1: Owls 3, Hawks 1\nRound 2: Owls 2, Elk 0').unsure, false, 'headers: rounds inside one slide are not slide breaks');
  eq(S.readSkeleton('ATP picks\nSemifinal 1\nA vs B\nSemifinal 2\nC vs D').unsure, false, 'headers: "Semifinal 1 / 2" inside one slide are not slide breaks');
}
{
  // Tables in any row format.
  const csv = S.readTable(['Player, Club, Goals', 'Ana Ruiz, Owls FC, 14†', 'Bo Lin, Hawks, 12', 'Cy Moss, Elk SC, 11', '† two in qualifying']);
  eq([csv.headers, csv.rows.length, csv.rows[0].cells], [['Player', 'Club', 'Goals'], 3, ['Ana Ruiz', 'Owls FC', '14†']], 'tables: comma rows with a header row and a footnote mark');
  const num = S.readTable(['1. Ana Ruiz — 9.71', '2. Bo Lin — 9.74', '3) Cy Moss: 9.76']);
  eq(num && num.rows.map(r => [r.rank, ...r.cells]), [['1', 'Ana Ruiz', '9.71'], ['2', 'Bo Lin', '9.74'], ['3', 'Cy Moss', '9.76']], 'tables: numbered "N. name — value" / "N) name: value" rows');
  eq(S.readTable(['He went 3-for-4, with two doubles, and a homer.', 'Then, in the ninth, he walked.', 'It was, by far, his best game.']), null, 'tables: sentences with commas are not a table');
  const sk = S.readSkeleton('SLIDE 1\nThe Fastest Times of 2026\nSLIDE 2\n1. Ana Ruiz — 9.71\n2. Bo Lin — 9.74\n3. Cy Moss — 9.76\nmake Bo Lin stand out in gold');
  const s2 = sk.slides[1];
  eq([Boolean(s2.table), s2.dir.highlight, s2.items.length, s2.carouselTitle], [true, [{ text: 'Bo Lin', color: 'gold' }], 3, 'The Fastest Times of 2026'], 'tables: a numbered list is a table, the wish is a direction, the slide takes the carousel title');
  const own = PLAN.fallbackDesigns(s2).find(w => w[0].template === 'listicle-type-2')[0];
  eq([own.fields.title, own.fields.highlight], ['The Fastest Times of 2026', { row: 'Bo Lin', color: 'gold' }], 'tables: an untitled list takes the carousel headline, never a row');
  const plan = PLAN.normalisePlan({ copy: [], slides: [] }, 'SLIDE 1\nThe Fastest Times of 2026\nSLIDE 2\n1. Ana Ruiz — 9.71\n2. Bo Lin — 9.74\n3. Cy Moss — 9.76', { skeleton: S.readSkeleton('SLIDE 1\nThe Fastest Times of 2026\nSLIDE 2\n1. Ana Ruiz — 9.71\n2. Bo Lin — 9.74\n3. Cy Moss — 9.76') });
  const rowTitle = { template: 'listicle-type-2', uses: [], fields: { title: '1. Ana Ruiz - 9.71\n2. Bo Lin - 9.74', rows: [{ rank: '1', entity: 'Ana Ruiz', subtitle: '9.71' }, { rank: '2', entity: 'Bo Lin', subtitle: '9.74' }, { rank: '3', entity: 'Cy Moss', subtitle: '9.76' }] } };
  ok(PLAN.designProblems(rowTitle, plan, 2).some(p => p.code === 'duplicate'), 'tables: a list title made of its rows is refused (each line of the title checked)');
}
{
  // Highlight wishes in any phrasing, on a row that exists.
  const rows = 'Rank\tDriver\tWins\n1\tAna Ruiz\t9\n2\tBo Lin\t7\n3\tCy Moss\t5';
  [['bold Bo Lin\'s row in yellow', 'yellow'], ['make Bo Lin stand out in gold', 'gold'], ['Bo Lin in gold please', 'gold'], ['highlight Bo Lin green', 'green']].forEach(([wish, color]) => {
    const s1 = S.readSkeleton(`Most Wins\n${rows}\n${wish}`).slides[0];
    eq([s1.dir.highlight, s1.items.some(i => /stand out|please|bold|highlight/.test(i))], [[{ text: 'Bo Lin', color }], false], `highlight: "${wish}"`);
  });
  eq(S.readSkeleton('Most Wins\nRank\nDriver\nWins\n1\nAna Ruiz\n9\n2\nRed Holzman\n7\n3\nLarry Brown\n5').slides[0].dir.highlight, [], 'highlight: a row named like a colour ("Larry Brown") is a row, not a wish');
  eq(S.readSkeleton(`Most Wins\n${rows}\nBo Lin wore green all season long and loved it`).slides[0].dir.highlight, [], 'highlight: a sentence about a row is copy');
}
{
  // Bare names need evidence before a Ranked List is forced.
  eq(S.readSkeleton('SLIDE 1\nWhat Makes Him Different\nElite Arm Talent\nQuick Release\nPocket Presence\nSLIDE 2\nMore.').slides[0].names, null, 'names: Title Case traits are not names (no team, no entity title)');
  ok(S.readSkeleton('SLIDE 1\nBest Landing Spots\nWarriors\nHawks\nSuns\nSLIDE 2\nMore.').slides[0].names, 'names: teams FrameUp knows are names');
  ok(S.readSkeleton('SLIDE 1\nPlayers To Watch\nAna Ruiz\nBo Lin\nCy Moss\nSLIDE 2\nMore.').slides[0].names, 'names: a title that asks for entities');
  // Mood lines, bracketed shot notes, a quote's speaker in brackets, "Note:" over a sentence.
  const sk = S.readSkeleton('SLIDE 1\nCoach Ruiz Owns It\n(moody stadium shot at night)\nSLIDE 2\n"We got outworked on every snap, and that is on me."\n(Ana Ruiz, after the 31-10 loss)\nMood: frustrated\nSLIDE 3\nNote: She has never lost three straight games as a head coach.');
  eq([sk.slides[0].items, sk.slides[0].dir.photo?.mood], [[], 'moody stadium shot at night'], 'directions: a bracketed shot note is a photo direction');
  eq([sk.slides[1].quote.speaker, sk.slides[1].quote.context, sk.slides[1].items.length, sk.slides[1].dir.notes], ['Ana Ruiz', 'after the 31-10 loss', 2, ['Mood: frustrated']], 'directions: a speaker in brackets under the quote; "Mood:" is a direction');
  eq(sk.slides[2].items, ['Note: She has never lost three straight games as a head coach.'], 'copy: "Note:" over a full sentence is printed');
  // A quote and its speaker: a quote design leads.
  const qp = PLAN.normalisePlan({ copy: [], slides: [{ n: 2, designs: [{ template: 'asap-template-1', uses: [], fields: { title: 'x', rows: ['y'] } }] }] }, 'x', { skeleton: sk });
  eq(qp.slides.find(x => x.n === 2).designs.map(d => d.template), ['quote-card', 'asap-template-1'], 'quotes: a quote with its speaker leads with a quote design; the bullet card stays the alternative');
}
{
  // Quote marks the person typed stay outside a quote field; a quote field gets none (the design draws them).
  const src = ['He fired back:', '"I can deal with that, and I will."'];
  eq(PLAN.restoreTyped({ rows: ['He fired back:', 'I can deal with that, and I will.'] }, src).rows[1], '"I can deal with that, and I will."', 'quotes: a bullet row keeps the typed quote marks');
  eq(PLAN.restoreTyped({ quote: 'I can deal with that, and I will.' }, src, { template: 'quote-card' }).quote, 'I can deal with that, and I will.', 'quotes: a Quote Card\'s quote field takes no extra marks');
  // A label line is never the slide title.
  const doc = 'SLIDE 1\nThe Best Trade Fits\nSLIDE 2\n1. Owls\nThey receive:\nAna Ruiz\n2. Hawks\nThey receive:\nBo Lin';
  const tp = PLAN.normalisePlan({ copy: [], slides: [{ n: 2, designs: [{ template: 'multi-panel', uses: [], fields: { title: 'They receive:', sections: [{ head: '1. Owls', sub: 'They receive:', lines: ['Ana Ruiz'] }, { head: '2. Hawks', sub: 'They receive:', lines: ['Bo Lin'] }] } }] }] }, doc, { skeleton: S.readSkeleton(doc) });
  const v = PLAN.validate(tp, () => ({ option: { template: 'multi-panel' } }));
  eq(tp.slides.find(x => x.n === 2).designs[0].fields.title, 'The Best Trade Fits', 'titles: a "They receive:" label title gives way to the carousel headline');
  ok(v.kept.some(k => k.n === 2), 'titles: and the design then passes');
}
{
  // Notes: dropped for what they are, true ones kept.
  eq(PLAN.cleanNotes(["Slide 4's 240-character quote runs over two slides.", 'Two of the options use the same photo of her.']), ["Slide 4's 240-character quote runs over two slides.", 'Two of the options use the same photo of her.'], 'notes: true notes with common words survive');
  eq(PLAN.cleanNotes(['The listicle-type-2 fields hold every row.', 'Slide 3 was read as slide 1.', 'The tweet on slide 2 could not be read.', 'Your attached photo fills the main slot.']), [], 'notes: internals, reading notes, what FrameUp says itself and filler are dropped');
  // A list's row images: one kind, or none.
  const even = T.evenRowImages([{ entity: 'Warriors', team: 'Warriors' }, { entity: 'Hawks', team: 'Hawks' }, { entity: 'Raptors', team: 'Raptors', photo: { url: 'u', title: 'Lakers Vs. Raptors' } }, { entity: 'Suns', team: 'Suns', photo: { url: 'Untitled-Design-50-13.jpg', title: 'Untitled-Design-50-13' } }]);
  eq(even.map(r => [Boolean(r.photo), r.team]), [[false, 'Warriors'], [false, 'Hawks'], [false, 'Raptors'], [false, 'Suns']], 'rows: mixed logos and photos -> logos for all, no ES graphic');
  const heads = T.evenRowImages([{ entity: 'Ana Ruiz', team: '', headshot: { url: 'h' } }, { entity: 'Bo Lin', team: '' }, { entity: 'Cy Moss', team: '' }]);
  ok(heads.every(r => !r.headshot), 'rows: one headshot among the rows -> none');
  const all = T.evenRowImages([{ entity: 'Ana Ruiz', headshot: { url: 'a' } }, { entity: 'Bo Lin', headshot: { url: 'b' } }]);
  ok(all.every(r => r.headshot), 'rows: every row with a headshot keeps them');
}

{
  // A title that names its own role: the role is a direction, never printed.
  eq(S.readSkeleton('HEADLINE: "Owls Fly Again"\n"We never stopped believing in this group."\n- Ana Ruiz').slides[0].title, '"Owls Fly Again"', 'titles: "HEADLINE:" in front of a title is dropped, its own quote marks kept');
  eq(S.readSkeleton('Who Signs Bo Lin? (cover)\nOwls, Hawks, Elk').slides[0].title, 'Who Signs Bo Lin?', 'titles: a trailing "(cover)" is a direction');
  eq(S.readSkeleton('SLIDE 1 – Title: The Owls Are Back\nSLIDE 2\nThey won 9 straight.').slides[0].title, 'The Owls Are Back', 'titles: "Title:" after a slide header is dropped');
  eq(S.readSkeleton('Title Town Is Back\nThe Owls won it all.').slides[0].title, 'Title Town Is Back', 'titles: a title that starts with a role word keeps it');
}

{
  // An untitled later line too long for a Cover's pills still has a design.
  const sk = S.readSkeleton('SLIDE 1\nTHE OWLS ARE ROLLING\nSLIDE 2\nThe head coach has quietly turned down three straight contract extension offers.');
  const ways = PLAN.fallbackDesigns(sk.slides[1]);
  ok(ways.some(w => w[0].template === 'bullets-photo' && w[0].fields.title === 'THE OWLS ARE ROLLING' && w[0].fields.bullets[0] === 'The head coach has quietly turned down three straight contract extension offers.'), 'statement: a long untitled line sits under the carousel headline, word for word');
  eq(PLAN.fallbackDesigns(S.readSkeleton('THE OWLS ARE ROLLING\nThey won.').slides[0]).some(w => w[0].fields?.title === 'THE OWLS ARE ROLLING' && w[0].template === 'bullets-photo' && w[0].fields.bullets.length === 1 && w[0].fields.bullets[0] === 'THE OWLS ARE ROLLING'), false, 'statement: never the headline under itself');
}

console.log(`brief plan iq tests: ${passed} passed`);
