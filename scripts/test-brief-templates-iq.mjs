#!/usr/bin/env node
// Brief templates IQ (2026-12-05): the brief reader understands each slide
// and picks the right template, prints the person's words verbatim, and
// honours (never prints) the directions in a brief.
//   - Quote Card, Multi-Panel, Bracket (1 or 2 joined slides), Question;
//   - directions: "(Highlight X in Colour)", "IMAGE OF ...", "Image- X",
//     "Reference ...", design notes;
//   - slide headers: COVER, Cover Slide, number-less "Slide <title>", POST N;
//   - tables keep every row (ties "T-3", more than 10 rows);
//   - Layout AI: no repeated title / quote, row highlight, body slot listed.
// Every brief here is synthetic (made-up players, teams and wording) so the
// reader is tested on the shape of a brief, never on one example's words.
// No AI, no network. Run: node scripts/test-brief-templates-iq.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const Core = require(path.join(ROOT, 'frameup-brief-core.js'));
const T4 = require(path.join(ROOT, 'social-templates-4.js'));
const Layout = require(path.join(ROOT, 'frameup-layout-ai-core.js'));
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed += 1; };
const eq = (a, b, what) => { assert.deepEqual(a, b, what); passed += 1; };
const lead = brief => Core.askTemplates(Core.readAsk(brief))[0];
const fill = (template, brief) => Core.rulesFill('instagram', template, brief);
const check = (template, fields, brief) => Core.checkFields('instagram', template, fields, { brief });

// ─── Directions: honoured, never printed ──────────────────────────────────
{
  const brief = [
    'Slide 1: The Comets top the table',
    'slide 2 - who led the scoring',
    '1. Ines Moreau - 14',
    '2. Tobi Adeyemi - 12',
    '3. Kasia Wren - 9',
    '(highlight tobi adeyemi in Orange)',
    'reference idea: the cup poster from last spring',
    'The design should feel calm and clean',
    'SLIDE 3',
    'image of both, celebrating',
    'Moreau and Adeyemi share the golden boot race',
  ].join('\n');
  const secs = Core.readSections(brief);
  eq(secs.map(s => s.n), [1, 2, 3], 'three slides, in order');
  const two = secs[1];
  eq(two.directions.highlight, [{ text: 'tobi adeyemi', color: 'Orange', hex: '#F26B1D' }], 'highlight read with its colour');
  eq(two.directions.reference, 'the cup poster from last spring', 'the reference is kept as a direction');
  ok(two.directions.notes.some(n => /calm and clean/.test(n)), 'a design note is kept as a direction');
  ok(!two.bullets.some(b => /highlight|reference|design should/i.test(b)), 'no direction is a bullet (never printed)');
  eq(two.bullets, ['1. Ines Moreau - 14', '2. Tobi Adeyemi - 12', '3. Kasia Wren - 9'], 'the rows stay, word for word');
  const three = secs[2];
  eq(three.directions.photo.both, true, '"image of both" is a photo direction');
  eq(three.directions.photo.mood, 'celebrating', 'its mood is read');
  eq(three.title, 'Moreau and Adeyemi share the golden boot race', 'the direction line is not the title');
  eq(three.directions.photo.people.sort(), ['Ines Moreau', 'Tobi Adeyemi'].sort(), '"both" means the two people the title names');
  // Inline image note on the slide header.
  const inline = Core.readSections('SLIDE 1 - Opening night\nA new era begins\nSLIDE 2 Image- Petra Lindqvist\nShe scored twice in her debut');
  eq(inline[1].title, 'She scored twice in her debut', 'an inline "Image- X" never becomes the title');
  eq(inline[1].directions.photo.people, ['Petra Lindqvist'], 'it becomes the photo direction');
  // stripInstructions drops every direction line, keeps the copy.
  const stripped = Core.stripInstructions('Big night for Rhodes\nIMAGE OF RHODES (NOT SMILING)\nReference\nHe went 4 for 4 (Highlight Rhodes in Gold)');
  eq(stripped.split('\n').filter(Boolean), ['Big night for Rhodes', 'He went 4 for 4'], 'directions out, copy in');
  const dir = Core.readDirections('IMAGE OF RHODES (NOT SMILING)');
  eq(dir.photo.mood, 'not smiling', 'mood in brackets');
  ok(dir.photo.people.length <= 1, 'one person at most from one name');
}

// ─── Slide headers: COVER, Cover Slide, number-less "Slide ...", POST N ───
{
  const brief = 'COVER: Five storylines for opening weekend\nSlide 2 - The rookie\nHe starts on Sunday\nSlide The Veteran\nHe wants one more ring';
  const secs = Core.readSections(brief);
  eq(secs.map(s => [s.n, s.title]), [[1, 'Five storylines for opening weekend'], [2, 'The rookie'], [3, 'The Veteran']], 'COVER is slide 1, "Slide The Veteran" is the next slide');
  const label = Core.readSections('SLIDE 1 – HEADLINE\nThe Pilots are for real\nSLIDE 2 - CTA\nWho stops them?');
  eq(label.map(s => s.title), ['The Pilots are for real', 'Who stops them?'], 'a label word ("HEADLINE", "CTA") is not the title');
  const doc = 'POST 1\nSLIDE 1 - Harbor City wins again\nA fourth straight title\nPOST 2\nSLIDE 1 - Trade winds\nThree teams want Vos\nSLIDE 2 - Who blinks first?';
  const posts = Core.readPosts(doc);
  eq(posts.map(p => [p.index, p.title]), [[0, 'Harbor City wins again'], [1, 'Trade winds']], 'two posts, each with its title');
  eq(Core.readSections(doc, { post: 1 }).map(s => s.title), ['Trade winds', 'Who blinks first?'], 'readSections reads the post asked for');
  eq(Core.readAsk(doc, { post: 1 }).headline, 'Trade winds', 'readAsk reads the post asked for');
  eq(Core.readAsk(doc).posts.length, 2, 'the ask lists the posts');
  // Tweets on a slide are its tweets, not bullets.
  const tw = Core.readSections('SLIDE 1 - Reactions\nhttps://x.com/someone/status/1234567890\nhttps://twitter.com/other/status/987654321');
  eq(tw[0].tweets.length, 2, 'two tweet links on the slide');
  eq(tw[0].bullets, [], 'links are not bullets');
}

// ─── Tables keep every row ────────────────────────────────────────────────
{
  const tied = 'Golf leaderboard\nPos\tPlayer\tScore\n1\tAnnika Vale\t-12\nT-2\tRo Kim\t-10\nT-2\tSione Tu\t-10\n4\tLeif Aron\t-8';
  const t = Core.readTable(tied);
  eq(t.rows.length, 4, 'tied ranks ("T-2") are rows');
  const many = ['Season assists'].concat(Array.from({ length: 14 }, (_, i) => `${i + 1}. Player ${String.fromCharCode(65 + i)} - ${40 - i}`)).join('\n');
  eq(Core.readTable(many).rows.length, 14, 'more than 10 rows are all kept');
}

// ─── Quotes: the speaker after a dash ─────────────────────────────────────
{
  eq(Core.readQuotes('"Nobody gave us a chance this year."\n— Marisol Ortega, captain')[0].name, 'Marisol Ortega', 'a dash line under the quote names the speaker');
  eq(Core.readQuotes('SLIDE 4 - Quiet confidence\n"We just keep stacking days." - Bram Holt')[0].name, 'Bram Holt', 'the slide title above is not the speaker');
}

// ─── Quote Card ───────────────────────────────────────────────────────────
{
  const brief = 'SLIDE 2 - In his words\n"Every rep, every film session, it was all for this moment."\n— Dario Kwan, linebacker\nImage of Dario Kwan and Lu Pereira';
  eq(lead(brief), 'quote-card', 'a quote with its speaker on a slide: Quote Card leads');
  const f = fill('quote-card', brief);
  eq(f.quote, 'Every rep, every film session, it was all for this moment.', 'the quote, character for character');
  eq(f.speaker, 'Dario Kwan', 'the speaker as typed');
  eq(f.context, 'linebacker', 'the role the brief gives');
  eq(f.title, 'In his words', 'the slide heading');
  eq(f.people, ['Dario Kwan', 'Lu Pereira'], 'the photos show the people the image note names');
  ok(check('quote-card', { quote: 'Every single rep and film session was for this moment.', speaker: 'Dario Kwan' }, brief).error, 'a reworded quote is refused');
  eq(check('quote-card', { quote: 'EVERY REP, EVERY FILM SESSION, IT WAS ALL FOR THIS MOMENT.', speaker: 'dario kwan', title: 'A heading the brief never had' }, brief).fields,
    { title: '', quote: 'Every rep, every film session, it was all for this moment.', speaker: 'Dario Kwan', context: '', people: ['Dario Kwan'] }, 'casing comes back as the brief typed it; an invented heading is dropped');
  // A short punchy quote with no carousel still leads with the big-word Quote; the card is offered.
  const short = 'Kwan after the win: "We earned it"';
  ok(Core.askTemplates(Core.readAsk(short)).includes('quote-card'), 'a short quote: Quote Card is offered');
}

// ─── Multi-Panel ──────────────────────────────────────────────────────────
{
  const trade = 'Three landing spots for Yusuf Bram\n1. Lakeshore Gulls\nThey get:\n- Yusuf Bram\n- 2031 second-round pick\n2. Mesa Ravens\nThey get:\n- Yusuf Bram\n- Cash considerations\n3. Ironport Mill\nThey get:\n- Yusuf Bram';
  eq(Core.readAsk(trade).format, 'groups', 'numbered heads with their own lines: groups');
  eq(lead(trade), 'multi-panel', 'Multi-Panel leads');
  const f = fill('multi-panel', trade);
  eq(f.title, 'Three landing spots for Yusuf Bram', 'the heading');
  eq(f.sections.map(s => [s.head, s.sub, s.lines]), [
    ['1. Lakeshore Gulls', 'They get:', ['Yusuf Bram', '2031 second-round pick']],
    ['2. Mesa Ravens', 'They get:', ['Yusuf Bram', 'Cash considerations']],
    ['3. Ironport Mill', 'They get:', ['Yusuf Bram']],
  ], 'every section, label line and line, word for word, in order');
  const caps = 'SLIDE 3 - Keys to the game\nATTACK\n• Press high early\n• Switch play quickly\nDEFENCE\n• Stay compact';
  eq(lead(caps), 'multi-panel', 'ALL-CAPS heads with bullets: Multi-Panel');
  ok(check('multi-panel', { title: '', sections: [{ head: 'ATTACK', lines: ['Press very high early'] }, { head: 'DEFENCE', lines: ['Stay compact'] }] }, caps).error, 'a line not in the brief is refused');
  // A plain ranking is still a list, not groups.
  eq(Core.readAsk('Top 5 closers\n1. Ana Ruiz\n2. Bo Chen\n3. Cal Eze\n4. Dov Ilan\n5. Eli Opa').format, 'listicle', 'a numbered list without sub-lines stays a ranked list');
}

// A slide that is only groups (no title), long enough to pass 20 lines.
{
  const teams = ['Harbor Kings', 'Delta Owls', 'Summit Elk', 'Bay Herons'];
  const slide2 = teams.map((t, i) => [`${i + 1}. ${t}`, 'Rockets receive:', ...['Ari Lund', 'Ben Osei', 'Cy Park', 'Dag Ruiz', `20${30 + i} First-Round Pick`].map(x => `${x}`)].join('\n')).join('\n\n');
  const brief = `SLIDE 1 - Where could Vance go?\nFour fits\nSLIDE 2\nReference\n\n${slide2}`;
  const sec = Core.readSections(brief)[1];
  eq(sec.title, '', 'a groups-only slide keeps no title (its first head is not a headline)');
  eq(sec.bullets.length, 28, 'every line of the slide is kept (more than 20)');
  const f = fill('multi-panel', `SLIDE 1\n${sec.bullets.join('\n')}`);
  eq(f.sections.map(x => x.lines.length), [5, 5, 5, 5], 'four sections, five lines each');
  eq(f.sections[3].lines[4], '2033 First-Round Pick', 'the last line of the last group is there');
}

// ─── Bracket ──────────────────────────────────────────────────────────────
{
  const small = 'Spring Cup picks\nQuarterfinal Round\n(1) Pumas vs (8) Lynx\nPumas\n2-1\n(4) Rooks vs (5) Herons\nHerons\n3-0\nSemifinal\n(1) Pumas vs (5) Herons\nPumas\n1-0';
  eq(Core.readAsk(small).format, 'bracket', 'matchups round by round: a bracket');
  eq(lead(small), 'bracket', 'Bracket leads');
  const f = fill('bracket', small);
  eq(f.sides[0].rounds[0].games[1], { a: { seed: '4', name: 'Rooks' }, b: { seed: '5', name: 'Herons' }, winner: 'b', score: '3-0' }, 'a game: seeds, names, the pick, the score as written');
  eq(f.final.champion, 'Pumas', 'the final\'s winner line');
  eq(f.span, 1, 'three columns fit one slide');
  const option = { template: 'bracket', id: 'b1', fields: f };
  ok(!Core.paginate(option).carousel, 'one slide: no carousel');
  const wide = [
    'Winter Playoff Predictions',
    'Opening Round',
    'North',
    '(1) Foxes vs (4) Stags', 'Foxes', '24-17',
    '(2) Owls vs (3) Bison', 'Bison', '20-13',
    'South',
    '(1) Cranes vs (4) Moles', 'Cranes', '31-10',
    '(2) Wasps vs (3) Eels', 'Wasps', '17-16',
    'Conference Final',
    'North',
    '(1) Foxes vs (3) Bison', 'Foxes', '27-20',
    'South',
    '(1) Cranes vs (2) Wasps', 'Wasps', '23-21',
    'Championship Game',
    'Predicted Champion',
    'Foxes vs Wasps', 'Foxes', '30-27',
  ].join('\n');
  const w = fill('bracket', wide);
  eq(w.sides.map(s => s.name), ['North', 'South'], 'two sides, as written');
  eq(w.final.label, 'Predicted Champion', 'the final\'s heading line');
  eq(w.span, 2, 'five columns: two joined slides');
  const pages = Core.paginate({ template: 'bracket', id: 'b2', fields: w });
  eq([pages.fields.part, pages.carousel.length, pages.carousel[0].option.fields.part], [0, 1, 1], 'slide 1 is part 0, slide 2 is part 1 of the same picture');
  ok(check('bracket', { title: 'Winter Playoff Predictions', sides: [] }, wide).fields.sides.length === 2, 'the checker reads the games from the brief itself');
}

// ─── Question ─────────────────────────────────────────────────────────────
{
  const q = 'SLIDE 7\nWhich debut surprised you most? Let us know in the comments!';
  eq(lead(q), 'question', 'a closing question: Question leads');
  eq(fill('question', q).question, 'Which debut surprised you most? Let us know in the comments!', 'the question as written');
  const titled = 'SLIDE 6 - Your call\nCan anyone catch the Hornets?';
  eq(fill('question', titled), { title: 'Your call', body: '', question: 'Can anyone catch the Hornets?' }, 'heading and question, word for word');
  ok(check('question', { question: 'Can anybody catch the Hornets?' }, titled).error, 'a reworded question is refused');
  eq(Core.readAsk('Why the Hornets are rolling\n- Best defence in the league\n- Healthy roster\n- Easy schedule').format, 'bullets', 'a headline with facts is not a question');
}

// ─── Highlight checker ────────────────────────────────────────────────────
{
  const names = ['Matthias Okoro', 'Dee Brand', 'Juno Saito'];
  eq(Core.checkHighlight({ row: 'Mathias Okoro', color: 'green' }, names), { row: 'Matthias Okoro', color: '#13A538' }, 'a near spelling matches its row');
  eq(Core.checkHighlight([{ text: 'saito', color: '#abc' }], names), { row: 'Juno Saito', color: '#ABC' }, 'surname only, a hex colour');
  eq(Core.checkHighlight({ row: 'Dee Brand', color: 'Celtics' }, names), { row: 'Dee Brand', color: 'Celtics' }, 'a team colour stays a name (the editor resolves it)');
  eq(Core.checkHighlight({ row: 'Nobody', color: 'red' }, names), null, 'no row: no highlight');
}

// ─── Templates are wired ──────────────────────────────────────────────────
{
  for (const id of ['quote-card', 'multi-panel', 'bracket', 'question']) {
    ok(Core.TEMPLATES.instagram[id]?.verbatim === true, `${id}: in TEMPLATES, verbatim`);
    ok(T4.ALL_TYPES.includes(id), `${id}: a list-look template`);
  }
  eq(Core.shortlist('SLIDE 5 - Over to you\nWhich rookie impressed you most?', 'instagram')[0].value, 'question', 'the shortlist leads with Question');
  eq(Core.shortlist('SLIDE 5 - Over to you\nWhich rookie impressed you most?', 'instagram')[0].why, 'It asks the audience a question', 'its reason is plain English');
  ok(!Core.shortlist('Ravens win the North after a 9-3 run', 'instagram').some(i => i.value === 'quote-card'), 'no quote: no Quote Card');
}

// ─── Layout AI: once each, highlight, body ────────────────────────────────
{
  const brief = 'SLIDE 1 - A night to remember\n"I have dreamed about this since I was six years old."\n— Noor Haddad\nImage of Noor Haddad';
  const ask = Core.readAsk(brief);
  const data = Layout.dataFrom({ brief, ask });
  ok(!data.body || !/dreamed about this/.test(data.body), 'the body never repeats the quote');
  ok(!data.body || !/A night to remember/.test(data.body), 'the body never repeats the headline');
  ok(!data.body || !/Image of/i.test(data.body), 'the body never prints a direction');
  const story = 'Headline: Hale signs on\nThe Comets brought back their captain on a three-year deal after a long summer of talks.\n(Image of Theo Hale, smiling)';
  const d2 = Layout.dataFrom({ brief: story, ask: Core.readAsk(story) });
  eq(d2.body, 'The Comets brought back their captain on a three-year deal after a long summer of talks.', 'the body is the story\'s own sentence only');
  // A ranking with a highlight: the row is marked and gets a band.
  const list = 'Top scorers\n1. Ines Moreau - 14\n2. Tobi Adeyemi - 12\n3. Kasia Wren - 9\n(highlight Tobi Adeyemi in orange)';
  const d3 = Layout.dataFrom({ brief: list, ask: Core.readAsk(list) });
  eq(d3.highlight, { index: 1, color: '#F26B1D' }, 'the highlighted row and its colour');
  const spec = { structure: 'ranked-list', name: 'Ranked', tone: 'dark', layers: [
    { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
    { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 300, w: 980, h: 160, font: 'display', size: 90, color: '$ink' },
    { type: 'repeat', over: 'rows', x: 50, y: 520, dy: 200, layers: [{ type: 'text', role: 'label', bind: 'item.name', x: 0, y: 0, w: 900, h: 150, font: 'display', size: 70, color: '$ink', highlightRow: true }] },
  ] };
  const { scene } = Layout.compile(spec, { ...d3, headline: d3.headline || 'Top scorers' });
  const band = scene.layers.find(l => l.rowHighlight);
  ok(band && band.color === '#F26B1D', 'a $highlight band sits behind the row');
  const name = scene.layers.filter(l => l.slot === 'rows.1.name' || l.slot === 'rows.1');
  ok(name.some(l => l.color === '#F26B1D'), 'the row\'s name takes the highlight colour');
  ok(scene.palette.allowed.includes('#F26B1D'), 'the highlight colour is an allowed palette colour');
  // The same headline twice is an error now, not a warning.
  const twice = { ...spec, layers: [...spec.layers, { type: 'text', role: 'headline', bind: 'headline', x: 50, y: 1100, w: 980, h: 100, font: 'display', size: 60, color: '$ink' }] };
  const v = Layout.validate(Layout.compile(twice, { ...d3, headline: 'Top scorers' }).scene, { ...d3, headline: 'Top scorers' }, { gate: false });
  ok(v.errors.some(e => /headline appears 2 times/.test(e.msg)), 'a repeated headline fails validation');
}

// ─── _layout-ai prompt: body and highlight are listed ─────────────────────
{
  const src = require('node:fs').readFileSync(path.join(ROOT, 'netlify/functions/_layout-ai.js'), 'utf8');
  ok(/lines\.push\(`body: "/.test(src), 'dataBlock lists the body slot');
  ok(/highlight: the brief asks to highlight/.test(src), 'dataBlock explains the row highlight');
  ok(/Never show the same words twice/.test(src), 'the prompt forbids repeating text');
}

console.log(`test-brief-templates-iq: ${passed} checks passed`);
