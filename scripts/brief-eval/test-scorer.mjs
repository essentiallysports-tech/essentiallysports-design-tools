#!/usr/bin/env node
// Self-test for the brief-eval scorer: a reply that meets the contract scores
// 100%, and each kind of failure is caught by the check meant to catch it.
// Synthetic replies only; no network.
import assert from 'node:assert/strict';
import { scoreResponse, slidesOf, slideCountOf, printedStrings, normText, colourFamily } from './scorer.mjs';

let passed = 0;
const ok = (v, m) => { assert.ok(v, m); passed += 1; };
const failing = result => result.checks.filter(c => !c.pass).map(c => c.name);

const CASE = {
  id: 'synthetic-hockey',
  brief: `Cover: The Kraken Found a Goalie\nIMAGE OF BOTH GOALIES (RELIEVED)\nSlide 2 - The run\n“I just stopped overthinking it.”\n— Joey Daccord\n(Highlight Joey Daccord in teal)\nSlide 3\nhttps://x.com/krakenbeat_test/status/1960000000000000001\nSlide 4\nWho starts in the playoffs?`,
  expect: {
    slides: 4,
    must: ['The Kraken Found a Goalie', 'I just stopped overthinking it.', 'Who starts in the playoffs?'],
    mustNot: ['IMAGE OF BOTH GOALIES', 'RELIEVED', 'Highlight Joey Daccord in teal'],
    perSlide: [
      { n: 1, templates: ['cover'], people: ['Joey Daccord', 'Philipp Grubauer'], mood: 'relieved' },
      { n: 2, templates: ['quote'], lines: ['Joey Daccord'] },
      { n: 3, templates: ['tweet'], tweets: 1 },
      { n: 4, templates: ['question'] },
    ],
    highlight: { row: 'Joey Daccord', color: 'teal' },
    quotes: [{ text: 'I just stopped overthinking it.', by: 'Joey Daccord' }],
    maxNotes: 1, research: false,
  },
};
const GOOD = {
  options: [{ template: 'cover', fields: { pills: ['The Kraken', 'Found a Goalie'] } }],
  slides: [
    { n: 2, slot: 1, option: { template: 'quote-card', fields: { quote: 'I just stopped overthinking it.', speaker: 'Joey Daccord', highlight: { row: 'Joey Daccord', color: 'teal' } } } },
    { n: 3, slot: 2, tweets: ['https://x.com/krakenbeat_test/status/1960000000000000001'], option: { template: 'twitter-quote', fields: { headline: '' } } },
    { n: 4, slot: 3, option: { template: 'question', fields: { question: 'Who starts in the playoffs?' } } },
  ],
  slideCount: 4,
  subject: 'Joey Daccord',
  photos: [{ url: 'https://img.example/d1.jpg', person: 'Joey Daccord', title: 'Joey Daccord makes a save', verified: true }],
  sidePhotos: [{ slot: 'right', who: 'Philipp Grubauer', photos: [{ url: 'https://img.example/g1.jpg', title: 'Philipp Grubauer', verified: true }] }],
  intent: { plan: { photos: [{ slide: 1, who: 'Joey Daccord and Philipp Grubauer', moment: 'relieved' }] } },
  tweets: [{ url: 'https://x.com/krakenbeat_test/status/1960000000000000001', text: 'Daccord again.', authorName: 'Beat' }],
  notes: [],
};

// Readers.
ok(slidesOf(GOOD).map(s => s.n).join() === '1,2,3,4', 'slides in carousel order');
ok(slideCountOf(GOOD) === 4, 'slide count');
ok(!printedStrings(GOOD.slides[0].option).includes('teal'), 'a highlight setting is not printed copy');
ok(normText('“Don’t” — fine') === '"don\'t" - fine', 'curly quotes and dashes normalise');
ok(printedStrings({ template: 'ai-layout', scene: { layers: [{ type: 'text', text: 'BIG NIGHT' }, { type: 'text', bind: 'headline' }] }, layoutData: { headline: 'The Kraken Found a Goalie', bullets: [{ text: 'not bound' }] } }).join('|') === 'BIG NIGHT|The Kraken Found a Goalie', 'a new layout prints its text layers and the data it binds');

// A reply that meets the contract.
const good = scoreResponse(CASE, GOOD);
ok(good.pass, `a good reply passes every check (failing: ${failing(good).join(', ')})`);

// Each failure is caught.
const bad = (patch, name, msg) => {
  const reply = structuredClone(GOOD);
  patch(reply);
  const r = scoreResponse(CASE, reply);
  ok(!r.pass && failing(r).some(n => n.startsWith(name)), `${msg} (failing: ${failing(r).join(', ')})`);
};
bad(r => { r.slides.pop(); r.slideCount = 3; }, 'slides', 'a dropped slide');
bad(r => { r.slides[0].option.fields.quote = 'I just stopped thinking.'; }, 'line: I just stopped', 'a reworded line');
bad(r => { r.options[0].fields.pills.push('Ownership stakes across hockey'); }, 'no invented copy', 'an invented line');
bad(r => { r.options[0].fields.pills.push('IMAGE OF BOTH GOALIES'); }, 'direction hidden', 'a printed image direction');
bad(r => { r.options[0].fields.pills.push('SLIDE 2 - The run'); }, 'no labels printed', 'a printed slide label');
bad(r => { r.slides[1].option.template = 'cover'; delete r.slides[1].tweets; }, 'slide 3: X posts', 'an X-link slide made into a cover');
bad(r => { r.slides[0].option.template = 'asap-template-1'; }, 'slide 2: template', 'a quote on the Timeline');
bad(r => { r.sidePhotos = []; r.intent.plan.photos[0].who = 'Joey Daccord'; }, 'slide 1: photo people', 'a two-person photo with one person');
bad(r => { r.sidePhotos = []; }, 'slide 1: photo people shown', 'the plan names both people but only one photo is delivered');
bad(r => { r.intent.plan.photos[0].moment = ''; }, 'slide 1: photo mood', 'the photo mood dropped');
bad(r => { delete r.slides[0].option.fields.highlight; }, 'highlight', 'the highlight ignored');
bad(r => { r.notes = ['One.', 'Two.']; }, 'notes count', 'too many notes');
bad(r => { r.notes = ["Slide 4 couldn't be designed within the template limits, so it keeps what it had."]; }, 'notes plain', 'a jargon note');
bad(r => { r.intent.web = { useful: true, costUsd: 0.31 }; }, 'no research call', 'a web check on a supplied brief');
// Review fixes.
bad(r => { r.slides.pop(); }, 'slides', 'a dropped slide while slideCount still says 4');
bad(r => { r.slides.splice(1, 1); }, 'every slide designed', 'a hole in the middle of the carousel');
bad(r => { r.options.push({ template: 'cover', fields: { pills: ['Ownership stakes across hockey'] } }); }, 'alternatives: no invented copy', 'an invented line in an alternative');
bad(r => { r.options.push({ template: 'cover', fields: { pills: ['IMAGE OF BOTH GOALIES'] } }); }, 'alternatives: direction hidden', 'a direction printed in an alternative');
bad(r => { r.options[0] = { template: 'ai-layout', structure: 'hero', scene: { layers: [{ type: 'pill', text: 'BREAKING: TRADE DEADLINE BUZZ' }, { type: 'text', bind: 'headline' }] }, layoutData: { headline: 'The Kraken Found a Goalie' } }; }, 'no invented copy', 'an invented pill on a new layout');
bad(r => { r.options[0] = { template: 'ai-layout', structure: 'hero', scene: { layers: [{ type: 'text', bind: 'subject' }, { type: 'text', bind: 'headline' }] }, layoutData: { headline: 'The Kraken Found a Goalie', subject: 'Seattle Kraken Hockey Club' } }; }, 'no invented copy', 'a wrong server subject printed on a new layout');
bad(r => { r.options[0] = { template: 'ai-layout', structure: 'hero', scene: { layers: [{ type: 'text', bind: 'headline' }, { type: 'text', text: 'The Kraken Found a Goalie' }] }, layoutData: { headline: 'The Kraken Found a Goalie' } }; }, 'no line printed twice', 'a new layout printing the title twice');
bad(r => { r.slides[0].option.fields.highlight = { row: 'a', color: '#008080' }; }, 'highlight', 'a one-letter highlight row');
bad(r => { r.slides[0].option.fields.highlight = { row: 'Joey Daccord', color: '#ff0000' }; }, 'highlight', 'a red hex for a teal wish');
bad(r => { r.slides[0].option.fields.highlight = { row: 'Joey Daccord', color: '' }; }, 'highlight', 'no colour when one was asked for');
bad(r => { r.notes = ['Slide 3 was left out.']; }, 'notes true', 'a note saying a present slide was left out');
bad(r => { r.slides.pop(); r.slides.pop(); r.slideCount = 4; }, 'dropped slides announced', 'slides dropped with no note');
bad(r => { r.slides[0].option = { template: 'ai-layout', structure: 'quote', scene: { layers: [{ type: 'text', text: 'I just stopped overthinking it.' }] }, layoutData: {} }; }, 'slide 2: quote and speaker', 'a new layout quote with no speaker');
const goodHex = structuredClone(GOOD); goodHex.slides[0].option.fields.highlight = { row: 'Daccord', color: '#008080' };
ok(scoreResponse(CASE, goodHex).pass, 'a hex teal on the last name passes');
const goodTeam = structuredClone(GOOD); goodTeam.slides[0].option.fields.highlight = { row: 'Joey Daccord', color: 'Kraken' };
ok(scoreResponse(CASE, goodTeam).pass, 'a team named in the brief is a valid highlight colour');
ok(colourFamily('#FFD700') === 'yellow' && colourFamily('gold') === 'yellow' && colourFamily('navy') === 'blue' && colourFamily('rgb(0,128,0)') === 'green', 'colour families');
const love = structuredClone(CASE); love.expect = { slides: 4, perSlide: [{ n: 1, people: ['Kevin Love'] }] };
const lovett = structuredClone(GOOD); lovett.subject = 'Jordan Lovett'; lovett.photos = [{ url: 'u', person: 'Jordan Lovett' }]; lovett.sidePhotos = []; lovett.intent.plan.photos = [{ slide: 1, who: 'Jordan Lovett' }];
ok(failing(scoreResponse(love, lovett)).includes('slide 1: photo people shown'), 'Love is not found in Lovett');
const plainNote = structuredClone(GOOD); plainNote.notes = ['He was hurt on the field in the first period.'];
ok(scoreResponse(CASE, plainNote).pass, 'a plain note using the word "field" is not jargon');
const unfetched = structuredClone(GOOD); unfetched.tweets = [];
const uf = scoreResponse(CASE, unfetched);
ok(uf.pass && uf.skipped === 1, `an unfetchable X link is skipped, not passed (skipped ${uf.skipped})`);
const sameAll = { id: 'v', brief: 'A\nB\nC\nD\nE', expect: {} };
const mono = { options: [{ template: 'cover', fields: {} }], slides: [2, 3, 4, 5].map(n => ({ n, slot: n - 1, option: { template: 'asap-template-1', fields: {} } })) };
ok(failing(scoreResponse(sameAll, mono)).includes('template variety'), 'an all-Timeline carousel fails variety');
const sameAlt = structuredClone(GOOD); sameAlt.options.push({ template: 'cover', fields: { pills: ['The Kraken'] } });
ok(failing(scoreResponse(CASE, sameAlt)).includes('alternatives differ'), 'two identical slide-1 designs fail');

const err = scoreResponse(CASE, { error: 'Nothing in that brief could fill a template.' });
ok(!err.pass && err.checks[0].name === 'reply', 'an error reply fails');

// Directions found on the contract fields are read.
const viaDirections = structuredClone(GOOD);
viaDirections.sidePhotos = [];
viaDirections.subject = '';
viaDirections.photos = [];
viaDirections.options[0].photos = [{ url: 'https://img.example/a.jpg', person: 'Joey Daccord' }, { url: 'https://img.example/b.jpg', who: 'Philipp Grubauer' }];
viaDirections.intent.plan.photos = [];
viaDirections.slides.unshift({ n: 1, slot: 0, directions: { photo: { people: ['Joey Daccord', 'Philipp Grubauer'], mood: 'relieved' } } });
ok(scoreResponse(CASE, viaDirections).pass, 'slide.directions people and mood (planned) and the design\'s own photos (shown) are read');

// Live-run scorer fixes (2026-12-05).
{
  // Paired *emphasis* is styling: a line typed without stars still matches.
  const em = { id: 'em', brief: 'Slide 1 - Big night\n- He has three goals in two games.', expect: { must: ['He has three goals in two games.'] } };
  ok(scoreResponse(em, { options: [{ template: 'bullets-photo', fields: { title: 'Big night', bullets: ['He has *three goals* in two games.'] } }] }).pass, 'emphasis stars do not break a verbatim line');
  // ... but a brief that marks its own emphasis gets no added emphasis.
  const own = { id: 'own', brief: 'Slide 1 - Big night\n- He has *three* goals.\n- Buffalo is 9-1 at home.', expect: { must: ['Buffalo is 9-1 at home.'] } };
  ok(failing(scoreResponse(own, { options: [{ template: 'bullets-photo', fields: { title: 'Big night', bullets: ['He has *three* goals.', 'Buffalo is *9-1* at home.'] } }] })).includes('no added emphasis'), 'emphasis the person did not mark is caught');
  // A hyphenated surname is every part.
  const hy = { id: 'hy', brief: 'x', expect: { quotes: [{ text: 'Q', by: 'Shai Gilgeous-Alexander' }], perSlide: [{ n: 1, templates: ['quote'] }] } };
  ok(scoreResponse(hy, { options: [{ template: 'ai-layout', scene: { layers: [{ type: 'text', text: 'Q' }, { type: 'text', text: 'Shai Gilgeous-Alexander' }] } }] }).checks.find(c => c.name === 'slide 1: quote and speaker')?.pass, 'a hyphenated surname is found');
  // A bracket prints its games as "(1) A vs (8) B" and the pick with its score.
  const br = printedStrings({ template: 'bracket', fields: { title: 'T', sides: [{ name: 'East', rounds: [{ name: 'Round 1', games: [{ a: { seed: '1', name: 'Panthers' }, b: { seed: '8', name: 'Senators' }, winner: 'a', score: 'in 5' }] }] }] } });
  ok(br.includes('(1) Panthers vs (8) Senators') && br.includes('Panthers in 5'), 'bracket games are read as printed lines');
  // No photo service (a local run): the photos delivered are skipped, the plan still judged.
  const noPhotos = structuredClone(GOOD); noPhotos.sidePhotos = []; noPhotos.photos = [];
  const np = scoreResponse(CASE, noPhotos, { photos: false });
  ok(np.pass && np.checks.some(c => c.skip && /photo people shown/.test(c.name)), 'photos shown are skipped with no photo service');
  // An unreadable X slide left out with one note: the later slides move up.
  const unread = structuredClone(GOOD); unread.tweets = [];
  unread.slides = [unread.slides[0], { ...unread.slides[2], n: 3, slot: 2 }];
  unread.notes = ["Slide 3's X post could not be read (private or deleted), so it is not in the carousel."];
  ok(scoreResponse(CASE, unread).pass, `an unreadable X slide left out with one note passes (failing: ${failing(scoreResponse(CASE, unread)).join(', ')})`);
  const unreadTwo = structuredClone(unread); unreadTwo.notes.push('The X post could not be read.');
  ok(failing(scoreResponse(CASE, unreadTwo)).includes('unread X posts: one plain note'), 'two notes about the same unread X post fail');
  const unreadSilent = structuredClone(unread); unreadSilent.notes = [];
  ok(failing(scoreResponse(CASE, unreadSilent)).includes('unread X posts: one plain note'), 'an unreadable X slide left out without a note fails');
  // A note naming a slide the brief doesn't have is not true.
  const beyond = structuredClone(GOOD); beyond.notes = ['The X posts on slides 3, 5 could not be read.'];
  ok(failing(scoreResponse(CASE, beyond)).includes('notes true'), 'a note about slide 5 of a 4-slide brief is false');
  const rows = structuredClone(GOOD); rows.notes = ['A slide shows at most 5 entries: 1-5 on slide 1, 6-10 on slide 2.'];
  ok(!failing(scoreResponse(CASE, rows)).includes('notes true'), 'row ranges in a split note are not slide numbers');
  // A fixed template printing a sentence twice (title and row).
  const twice = structuredClone(GOOD); twice.slides[2].option = { template: 'asap-template-1', fields: { title: 'Who starts in the playoffs?', rows: ['Who starts in the playoffs?'] } };
  ok(failing(scoreResponse(CASE, twice)).includes('no line printed twice'), 'a card repeating its title as a row fails');
  // Slide 1's directions on the reply itself count as the plan.
  const top = structuredClone(GOOD); top.intent.plan.photos = []; top.directions = { photo: { people: ['Joey Daccord', 'Philipp Grubauer'], mood: 'relieved' } };
  ok(!failing(scoreResponse(CASE, top)).some(n => /planned/.test(n)), 'reply.directions name slide 1\'s planned people');
  // A Cover in another layout is another design.
  const layouts = structuredClone(GOOD); layouts.options = [{ template: 'cover', layout: 'stagger', fields: { pills: ['The Kraken', 'Found a Goalie'] } }, { template: 'cover', layout: 'aligned', fields: { pills: ['The Kraken', 'Found a Goalie'] } }];
  ok(!failing(scoreResponse(CASE, layouts)).includes('alternatives differ'), 'Cover stagger and aligned are two designs');
}

console.log(`brief-eval scorer: ${passed} checks passed`);
