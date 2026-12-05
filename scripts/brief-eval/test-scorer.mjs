#!/usr/bin/env node
// Self-test for the brief-eval scorer: a reply that meets the contract scores
// 100%, and each kind of failure is caught by the check meant to catch it.
// Synthetic replies only; no network.
import assert from 'node:assert/strict';
import { scoreResponse, slidesOf, slideCountOf, printedStrings, normText } from './scorer.mjs';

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
  sidePhotos: [{ slot: 'right', who: 'Philipp Grubauer' }],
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
bad(r => { r.intent.plan.photos[0].moment = ''; }, 'slide 1: photo mood', 'the photo mood dropped');
bad(r => { delete r.slides[0].option.fields.highlight; }, 'highlight', 'the highlight ignored');
bad(r => { r.notes = ['One.', 'Two.']; }, 'notes count', 'too many notes');
bad(r => { r.notes = ["Slide 4 couldn't be designed within the template limits, so it keeps what it had."]; }, 'notes plain', 'a jargon note');
bad(r => { r.intent.web = { useful: true, costUsd: 0.31 }; }, 'no research call', 'a web check on a supplied brief');
const err = scoreResponse(CASE, { error: 'Nothing in that brief could fill a template.' });
ok(!err.pass && err.checks[0].name === 'reply', 'an error reply fails');

// Directions found on the contract fields are read.
const viaDirections = structuredClone(GOOD);
viaDirections.sidePhotos = [];
viaDirections.subject = '';
viaDirections.intent.plan.photos = [];
viaDirections.slides.unshift({ n: 1, slot: 0, directions: { photo: { people: ['Joey Daccord', 'Philipp Grubauer'], mood: 'relieved' } } });
ok(scoreResponse(CASE, viaDirections).pass, 'slide.directions photo people and mood are read');

console.log(`brief-eval scorer: ${passed} checks passed`);
