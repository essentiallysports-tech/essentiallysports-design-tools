'use strict';
// Generate "Creative": the composer's server half (frameup-compose.js is the
// composition library, the guideline gate and the renderer).
//
//   readCreative(brief, found)   code: the brief's stories (LPGA vs PGA), the
//                                facts in each (money, counts, scores, records,
//                                compares, quotes), people and teams.
//   planDeterministic(read, ...) code: 2-4 varied directions with no AI (the
//                                fallback, and the floor every run starts from).
//   runArtDirector(...)          one AI call (Sonnet): per direction the story,
//                                the composition archetype, copy, the number,
//                                the photo, the concept art and a specific note.
//   validateDirections(...)      never trusts the model: archetype must fit,
//                                numbers only from facts, headline grounded in
//                                its story (or a cited ES story), variety.
//   resolveAssets / inputsFor    photos (different per design), cut-outs, concept
//                                art, logos, palette -> composer inputs.
//   plan(...)                    the whole server step -> directions with 2-3
//                                candidate scenes each (checked by the ES gate).
//   judge(...)                   the art director's vision pass over small JPEGs
//                                the page rendered: rubric scores, the pick, one
//                                whitelisted fix and a specific note.
//
// Asset service (feature/gen-assets) is optional: required defensively; without
// it photos come from ES search (es-generate.js) and concept art is ES vector
// art (no AI, no cost).
const COMPOSE = require('../../frameup-compose.js');
const RULES = require('../../frameup-rules.js');
const BRAND_KIT = require('../../brand-kit.js');
const LOGOS = require('../../logo-library.js');
const GUIDE = require('../../es-guidelines.js');
const { findTeam, findSport } = require('./_lint-spec.js');
const MEMORY = require('./_creative-memory.js');

let ASSETS = null;
try { ASSETS = require('./_asset-service.js'); } catch (error) { ASSETS = null; }
const gateway = () => require('./_ai-gateway.js');
const BOARD_REFS = require('./_board-refs.js');
// gen-set: the quality gate (shared with the page) and our template previews.
const GATE = require('../../generate-gate.js');
let LAYOUT_REFS = null;
try { LAYOUT_REFS = require('./_layout-refs.js'); } catch (error) { LAYOUT_REFS = null; }
let LAI = null;
try { LAI = require('../../frameup-layout-ai-core.js'); } catch (error) { LAI = null; }
const assetService = () => ASSETS;
function setAssetService(service) { ASSETS = service; }

// ─── Text helpers ─────────────────────────────────────────────────────────
const clean = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/[‐-―−]/g, '-').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
const cut = (value, max) => clean(value).slice(0, max).trim();
// gen-type: a cut at the last whole word within max characters.
const cutWords = (value, max) => { const text = clean(value); if (text.length <= max) return text; const head = text.slice(0, max + 1); const at = head.lastIndexOf(' '); return (at > 0 ? head.slice(0, at) : text.slice(0, max)).replace(/[,;:\s]+$/, '').trim(); };
const squash = text => ` ${String(text || '').toLowerCase().replace(/[^a-z0-9$%]+/g, ' ').trim()} `;
const STOP = new Set('a an the and or but of in on at to for with from by as is are was were be been it its his her their this that these those into over after before about than then them they he she we you our your up out off all just so very also'.split(' '));
const keyTerms = text => [...new Set(String(text || '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(' ').filter(w => w.length > 2 && !STOP.has(w)))];
const digitsIn = text => (String(text || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []);

function extractJson(text) {
  const raw = String(text || '');
  const start = raw.search(/[{[]/);
  if (start < 0) return null;
  for (let end = raw.length; end > start; end -= 1) {
    const ch = raw[end - 1];
    if (ch !== '}' && ch !== ']') continue;
    try { return JSON.parse(raw.slice(start, end)); } catch (error) { /* shrink */ }
  }
  return null;
}

// ─── 1. Stories and facts (code only) ─────────────────────────────────────
const MONEY = /\$\s?(\d[\d,]*(?:\.\d+)?)\s*(million|billion|thousand|mil|bn|m|b|k)?\b/gi;
const PAIR = /(?:^|[^\d/.$-])(\d{1,3}(?:,\d{3})?)\s?[-–]\s?(\d{1,3}(?:,\d{3})?)(?![\d/.%-])/g;
const COUNT = /(?:^|[^\d$.,/-])(\d[\d,]*(?:\.\d+)?)(%|\+)?\s+([A-Za-z][A-Za-z'-]*(?:\s+[A-Za-z][A-Za-z'-]*){0,3})/g;
const NOUN_STOP = /^(?:and|or|but|on|in|at|to|for|with|the|a|an|as|of|from|by|after|before|since|while|when|this|that|his|her|their|its)$/i;
const SUFFIX = { million: 'M', mil: 'M', m: 'M', billion: 'B', bn: 'B', b: 'B', thousand: 'K', k: 'K' };
const RECORD_CUE = /\b(?:start|starts|started|record|at|to|improve|improves|improved|fall|falls|fell|move|moves|moved|sit|sits|season|now)\s*(?:the\s+season\s+)?(?:at\s+|to\s+)?$/i;
const HYPHEN_SPAN = /(?:^|[^\d$.,/-])(\d{1,3})-(year|game|match|week|day|month|time|point|run|yard|hole|man|team|win|loss|stroke|shot)s?\b/gi;
const RATIO = /(?:^|[^\d$.,/-])(\d{1,3})\s+of\s+(?:(?:his|her|their|its|the)\s+)?(?:(last|first|past)\s+)?(\d{1,3})\s*([A-Za-z][A-Za-z'-]*(?:\s+[A-Za-z][A-Za-z'-]*){0,2})?/g;
const ORDINAL = /(?:^|[^\d$.,/-])(\d{1,3})(st|nd|rd|th)\b\s*([A-Za-z][A-Za-z'-]*(?:\s+[A-Za-z][A-Za-z'-]*){0,2})?/gi;
const RANK = /\b(?:No\.|#)\s?(\d{1,3})\b/g;
const IDENT_BEFORE = /\b(?:Game|Week|Round|Race|Stage|Hole|Day|Match|Episode|Chapter|Leg|Set|Heat|Matchday|Gameweek|Lap)\s*$/i;
const COMPARE_CUE = /\b(?:outgain(?:ed|s)?|outscor(?:ed|es)|out-?rebound(?:ed|s)?|outshot|yards?|edge|advantage)\b/i;

// A short label from the words after a number ("100 players earning cards" -> "PLAYERS EARNING CARDS").
function labelAfter(rest) {
  const list = clean(rest).split(' ');
  const out = [];
  for (const word of list) {
    if (NOUN_STOP.test(word) && out.length) break;
    if (/[.,;:!?]$/.test(word)) { out.push(word.replace(/[.,;:!?]+$/, '')); break; }
    out.push(word);
    if (out.length >= 3) break;
  }
  return out.filter(w => !NOUN_STOP.test(w)).join(' ');
}

// ─── 1a. Content sense (code): what a number means, whether a label reads ──
// gen-director (2026-11-20). A senior designer never ships our own coverage
// counts ("4 STORIES · 6 OUTLETS") as stats, a year as the hero number, a label
// that runs into the next sentence ("2027 SEASON WHY FANS"), or the number
// repeated in the headline. These rules hold for every brief and sport.
//
// Coverage words: how much WE (or the web) wrote about a story, never a fact
// about the story itself.
const COVERAGE_WORDS = 'stories|story|outlets?|articles?|sources?|reports?|publications?|searches|mentions|posts|links|headlines|tweets|clicks|shares';
const COVERAGE_LABEL = new RegExp(`^(?:${COVERAGE_WORDS})\\b`, 'i');
// "4 stories on this · 6 outlets · fits The Spun", "50K+ searches", "Hot".
const COVERAGE_PHRASE = new RegExp(`\\b\\d[\\d,.]*\\s*[KkMm]?\\+?\\s+(?:${COVERAGE_WORDS})(?:\\s+(?:on|about)\\s+(?:this|it|the story))?(?:\\s+(?:across|from|in|on|at|and)\\s+\\d[\\d,.]*\\s*[KkMm]?\\+?\\s+(?:${COVERAGE_WORDS}))?\\b`, 'gi');
// Sentences about the coverage, not the story ("Everyone is covering X's move").
const META_SENTENCE = /\b(?:everyone|everybody|the internet|social media|the media|fans|outlets|reporters)\s+(?:is|are|keeps?|has been|have been)\s+(?:covering|talking about|buzzing about|reacting to|writing about|discussing)\b|\b(?:is|are)\s+(?:trending|going viral)\b|\bstories on this\b/i;
const MONTHS = /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?$/i;
const DURATION = /^(?:seconds?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|yrs?|decades?|nights?)$/i;
const AGE_CUE = /^(?:years?\s+old|year-old|-year-old)/i;
// Words that never belong in a stat label: questions, verbs-to-be, pronouns.
const LABEL_BREAK = new Set('why how what who whom whose when where which whether will would could should can cannot might must may is are was were be been being am has have had do does did he she they it we you i me him them us his her their its our your my this that these those there here if because so yet but or nor and then than against versus vs v'.split(' '));
const LABEL_TAIL = /^(?:a|an|the|of|to|for|with|from|by|in|on|at|as|after|before|since|while|during|into|over|under|about|more|less|most|very|just|only|also|all|some|any)$/i;
// Labels that make a count a real sports stat (score 4-5).
const STRONG_LABEL = /\b(?:yards?|yds|points?|pts|ppg|rpg|apg|touchdowns?|tds?|goals?|assists?|ast|rebounds?|reb|wins?|losses|titles?|majors?|championships?|rings?|home\s+runs?|hrs?|rbis?|strikeouts?|ks|saves?|sacks?|interceptions?|ints?|birdies|eagles|bogeys|under\s+par|over\s+par|shots?|strokes?|aces?|grand\s+slams?|slams?|laps?|podiums?|poles?|caps?|games?|starts?|appearances?|seasons?|picks?|catches|receptions?|carries|hits|runs|steals?|blocks?|threes|3-pointers|three-pointers|triple-doubles?|double-doubles?|mph|tournaments?|events?|records?|all-stars?|mvps?|seeds?|rank(?:ing)?|place|finishes|top-\d+|cuts?|victories|trophies|medals?|golds?|caps|clean\s+sheets|innings|era|batting|hitters?|no-hitters?|shutouts?|fumbles?|completions?|passes|passing|rushing|receiving|players|teams|contracts?|years\s+deal|consecutive|straight|in\s+a\s+row|career|all-time|franchise|nfl|nba|mlb|pga|lpga|atp|wta|tour)\b/i;

// A stat label that reads: a short noun phrase from the facts. Cuts the label
// where the sentence moves on ("season Why fans" -> "season"): at a question
// word, a pronoun, a verb-to-be, or a capitalised word after a lower-case one.
function senseLabel(raw) {
  const list = clean(raw).replace(/[·|•]+/g, ' ').split(' ').filter(Boolean);
  const out = [];
  for (let i = 0; i < list.length && out.length < 4; i += 1) {
    const word = list[i].replace(/[.,;:!?)"”]+$/, '');
    if (!word || LABEL_BREAK.has(word.toLowerCase())) break;
    if (out.length && /^[A-Z]/.test(word) && /^[a-z]/.test(out[out.length - 1])) break;
    out.push(word);
    if (/[.,;:!?]$/.test(list[i])) break;
  }
  while (out.length && LABEL_TAIL.test(out[out.length - 1])) out.pop();
  return out.join(' ');
}
const labelReads = label => {
  const value = clean(label);
  if (!value) return true;
  return senseLabel(value).toLowerCase() === value.toLowerCase() && value.split(' ').length <= 4 && !/\d{4}/.test(value);
};
const isYear = value => /^(?:19|20)\d{2}$/.test(String(value || '').replace(/,/g, ''));

// How meaningful a fact is as a stat on a design (0-5). 0: never shown as a
// number (coverage counts, years, dates, ages). The hero number needs 3+.
function statWeight(fact = {}) {
  const label = clean(fact.label);
  if (fact.kind === 'meta' || fact.kind === 'date') return 0;
  if (fact.kind === 'money') return 5;
  if (fact.kind === 'score' || fact.kind === 'record') return 5;
  if (fact.kind === 'compare') return 4;
  if (fact.kind === 'ratio') return 4;
  if (fact.kind === 'rank') return 3;
  if (fact.kind === 'ordinal') return STRONG_LABEL.test(label) || /\b(?:mvp|title|major|trophy|win|career|straight|ring|cup|slam|pole|gold)\b/i.test(label) ? 4 : 1;
  if (COVERAGE_LABEL.test(label)) return 0;
  if (isYear(fact.value) && !fact.prefix && !fact.suffix) return 0;
  if (MONTHS.test(label.split(' ')[0] || '') || AGE_CUE.test(label)) return 0;
  if (fact.kind === 'pct') return label ? 4 : 2;
  if (!label) return 1;
  if (DURATION.test(label.split(' ')[0]) && !STRONG_LABEL.test(label)) return 1;
  if (STRONG_LABEL.test(label)) return /^(?:players|teams|tour|nfl|nba|mlb|pga|lpga|atp|wta)$/i.test(label) ? 3 : 5;
  return 2;
}
// Marks a fact list in place: kind 'meta' / 'date' where the number is not a
// stat, a label that reads, and its weight.
function senseFacts(facts = []) {
  facts.forEach(f => {
    if (f.kind === 'count' || f.kind === 'pct') {
      const label = senseLabel(f.label);
      if (label !== f.label) { f.rawLabel = f.label; f.label = label; f.text = clean(`${f.value}${f.suffix || ''} ${label}`); }
      if (COVERAGE_LABEL.test(f.label)) f.kind = 'meta';
      else if (!f.suffix && isYear(f.value)) f.kind = 'date';
      else if (MONTHS.test(f.label.split(' ')[0] || '') || AGE_CUE.test(f.label)) f.kind = 'date';
    }
    if (f.kind === 'money' && f.label) f.label = senseLabel(f.label);
    f.weight = statWeight(f);
  });
  return facts;
}
const isStat = (fact, min = 2) => Boolean(fact) && (fact.weight ?? statWeight(fact)) >= min;
// The brief minus our own coverage meta: "4 stories on this · 6 outlets".
function stripCoverage(text) {
  return String(text || '')
    .split('\n')
    .map(line => line
      .replace(COVERAGE_PHRASE, ' ')
      .replace(/\bfits\s+[A-Z][\w'&. ]{1,40}?(?=\s*(?:[·|•]|$))/g, ' ')
      .replace(/(?:\s*[·|•]\s*)+/g, ' · ')
      .replace(/^\s*[·|•]\s*|\s*[·|•]\s*$/g, '')
      .replace(/\s+/g, ' ')
      .trim())
    .filter(line => !/^\s*(?:why fans care|why now)\s*:\s*$/i.test(line))
    .join('\n');
}

function factsIn(text, storyId, start = 1) {
  const facts = [];
  const taken = [];
  const add = (fact, at, len) => {
    if (taken.some(([a, b]) => at < b && at + len > a)) return;
    taken.push([at, at + len]);
    facts.push({ id: `f${start + facts.length}`, story: storyId, ...fact });
  };
  for (const m of String(text).matchAll(MONEY)) {
    const unit = (m[2] || '').toLowerCase();
    const label = labelAfter(text.slice(m.index + m[0].length));
    add({ kind: 'money', text: clean(m[0]), prefix: '$', value: m[1], suffix: SUFFIX[unit] || '', label, display: `$${m[1]}${SUFFIX[unit] || ''}` }, m.index, m[0].length);
  }
  for (const m of String(text).matchAll(PAIR)) {
    const at = m.index + m[0].indexOf(m[1]);
    const before = text.slice(Math.max(0, at - 40), at);
    const after = text.slice(at + m[0].length - (m[0].length - m[0].indexOf(m[1])), at + 60);
    const a = Number(m[1].replace(/,/g, ''));
    const b = Number(m[2].replace(/,/g, ''));
    let kind = 'score';
    if (a >= 100 && b >= 100) kind = 'compare';
    else if (COMPARE_CUE.test(before.slice(-24))) kind = 'compare';
    else if (RECORD_CUE.test(before) || /^\s*(?:record|start|season|\))/i.test(after.replace(/^[\d,]+\s?[-–]\s?[\d,]+/, ''))) kind = 'record';
    else if (/\(\s*$/.test(before)) kind = 'record';
    add({ kind, text: `${m[1]}-${m[2]}`, a: m[1], b: m[2], value: `${m[1]}-${m[2]}`, display: `${m[1]}-${m[2]}`, label: '' }, at, `${m[1]}-${m[2]}`.length + 2);
  }
  // "10-year", "15-game": a span, kept so the words around it stay grounded.
  for (const m of String(text).matchAll(HYPHEN_SPAN)) {
    const at = m.index + m[0].indexOf(m[1]);
    add({ kind: 'count', text: `${m[1]}-${m[2]}`, prefix: '', value: m[1], suffix: '', label: m[2].toLowerCase(), display: m[1], span: true }, at, m[1].length + 1 + m[2].length);
  }
  // "14 of her last 15 matches": a run, one fact (never "15 MATCHES" alone).
  for (const m of String(text).matchAll(RATIO)) {
    const at = m.index + m[0].indexOf(m[1]);
    const noun = labelAfter(m[4] || '');
    add({ kind: 'ratio', text: clean(m[0].slice(m[0].indexOf(m[1]))), prefix: '', value: m[1], suffix: '', label: clean(`of ${m[2] ? `${m[2].toLowerCase()} ` : ''}${m[3]} ${noun}`), display: `${m[1]}/${m[3]}` }, at, m[0].length - m[0].indexOf(m[1]));
  }
  // "4th MVP", "70th career win", "3rd major title": an ordinal milestone.
  for (const m of String(text).matchAll(ORDINAL)) {
    const at = m.index + m[0].indexOf(m[1]);
    const label = senseLabel(labelAfter(m[3] || ''));
    add({ kind: 'ordinal', text: clean(`${m[1]}${m[2]} ${label}`), prefix: '', value: m[1], suffix: m[2].toUpperCase(), label, display: `${m[1]}${m[2].toUpperCase()}` }, at, m[0].length - m[0].indexOf(m[1]));
  }
  // "No. 1", "#3": a ranking.
  for (const m of String(text).matchAll(RANK)) {
    add({ kind: 'rank', text: clean(m[0]), prefix: '#', value: m[1], suffix: '', label: '', display: `#${m[1]}` }, m.index, m[0].length);
  }
  for (const m of String(text).matchAll(COUNT)) {
    const at = m.index + m[0].indexOf(m[1]);
    const num = m[1].replace(/[.,]$/, '');
    // "Game 5", "Week 12", "Round 3": an identifier, not a count.
    const ident = IDENT_BEFORE.test(text.slice(Math.max(0, at - 12), at));
    // A label starts with a noun ("5 to win" has none).
    const label = NOUN_STOP.test(clean(m[3]).split(' ')[0] || '') || /^(?:to|is|was|are|were|will|has|had)$/i.test(clean(m[3]).split(' ')[0] || '') ? '' : labelAfter(m[3]);
    if (ident) { add({ kind: 'date', text: clean(text.slice(Math.max(0, at - 12), at).match(/[A-Za-z.#]+\s*$/)?.[0] + num), prefix: '', value: num, suffix: '', label: '', display: num }, at, num.length); continue; }
    // gen5: "shoots 72% from the field": a percentage is a fact even when no noun follows it.
    if (!label && m[2] === '%') {
      const field = /^\s*from the field/i.test(text.slice(at + num.length + 1, at + num.length + 24));
      add({ kind: 'pct', text: `${num}%${field ? ' from the field' : ''}`, prefix: '', value: num, suffix: '%', label: field ? 'from the field' : '', display: `${num}%` }, at, num.length + 1);
      continue;
    }
    if (!label || /^(?:am|pm|th|st|nd|rd)$/i.test(label)) continue;
    // "1000+ rushing yards": the plus stays with the number (a count, not a %).
    const unit = m[2] || '';
    add({ kind: unit === '%' ? 'pct' : 'count', text: clean(`${num}${unit} ${label}`), prefix: '', value: num, suffix: unit, label, display: `${num}${unit}` }, at, num.length + unit.length + 1 + label.length);
  }
  return facts;
}

const quotesIn = text => [...String(text || '').matchAll(/[“"]([^”"]{8,300})[”"]/g)].map(m => clean(m[1]));

// Capitalised names in a text ("LPGA Tour", "Joe Burrow", "Ja'Marr Chase").
function properNames(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/\b([A-Z][A-Za-z'.&-]*[A-Za-z](?:\s+(?:[A-Z][A-Za-z'.&-]*[A-Za-z]|of|the))*)/g)) {
    let name = m[1].replace(/\s+(?:of|the)$/i, '').replace(/^(?:The|A|An)\s+(?=[A-Z])/, '').replace(/['’]s$/, '');
    // "ESPN's Ramona Shelburne" -> "Ramona Shelburne" (the owner is a separate name).
    if (/['’]s\s+[A-Z]/.test(name)) {
      const [owner, rest] = name.split(/['’]s\s+/);
      if (owner && !STOP.has(owner.toLowerCase())) out.push(owner);
      name = rest;
    }
    if (name.length < 2 || STOP.has(name.toLowerCase())) continue;
    out.push(name);
  }
  return out;
}
const SENTENCE_START = new Set(['The', 'A', 'An', 'He', 'She', 'They', 'It', 'His', 'Her', 'Their', 'After', 'Before', 'Next', 'Sport', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'ESPN', 'Story', 'Summary', 'Angle', 'Context', 'Trend']);

// The stories in a brief: sentences, and "X ... and Y ..." halves when each
// half has its own subject and its own fact. Sentences about the same subject merge.
// Labels a trend brief carries in front of its text ("Story: Story: Bryson…",
// "Summary: …"): never part of the story, never a subject.
const BRIEF_LABEL = /(^|[.;|]\s*)(?:story|summary|angle|context|trend|why fans care|why now|why it matters|notes?)\s*:\s*/gi;
const stripLabels = text => {
  let out = String(text || '');
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(BRIEF_LABEL, '$1');
    if (next === out) break;
    out = next;
  }
  return out;
};
// Names that carry a digit are names, not numbers ("Formula 1" is not "1 win").
const NAMED_NUMBERS = [[/\bFormula\s*1\b/g, 'Formula One'], [/\bF1\b(?=\s+(?:win|race|title|championship|season|driver|grand))/g, 'Formula One']];
function splitStories(brief) {
  NAMED_NUMBERS.forEach(([re, to]) => { brief = String(brief || '').replace(re, to); });
  // Each line ends its sentence (a trend brief's lines have no full stops), so a
  // number on one line never takes its label from the next ("2027 season" + "Why fans care").
  const body = stripCoverage(brief).split('\n').filter(line => !/^\s*(?:sport|headline|team)\s*:/i.test(line)).map(stripLabels)
    .map(line => line.trim()).filter(Boolean).map(line => (/[.!?;:"”]$/.test(line) ? line : `${line}.`)).join(' ');
  // A quote is one piece: its own sentences never split it (live: a two-
  // sentence quote was cut to its first sentence).
  const held = [];
  // (\u0003 closes a quote that ends its sentence: the next sentence starts after it.)
  const guarded = clean(body).replace(/[“"][^”"]{2,400}[”"]/g, m => { held.push(m); return `\u0001${held.length - 1}${/[.!?][”"]$/.test(m) ? '\u0003' : '\u0002'}`; });
  let sentences = guarded.split(/(?<=[.!?]["”]?|\u0003)\s+(?=[A-Z“"\u0001])/).map(s => s.trim()).filter(Boolean)
    .map(s => s.replace(/\u0001(\d+)[\u0002\u0003]/g, (m, i) => held[Number(i)]));
  // Talk about the coverage is not a story (kept only when it is all there is).
  const onStory = sentences.filter(sentence => !META_SENTENCE.test(sentence));
  if (onStory.length) sentences = onStory;
  const parts = [];
  sentences.forEach(sentence => {
    const halves = sentence.split(/\s+(?:and|while|as|;)\s+(?=(?:the\s+)?[A-Z])/);
    const good = halves.length > 1 && halves.every(half => /\d/.test(half) && properNames(half).length);
    (good ? halves : [sentence]).forEach(part => parts.push(part.replace(/[.\s]+$/, '')));
  });
  const stories = [];
  parts.forEach(text => {
    const names = properNames(text).filter(n => !SENTENCE_START.has(n));
    const subject = names[0] || '';
    const prev = stories[stories.length - 1];
    if (prev && subject && prev.subject && (prev.subject === subject || prev.names.includes(subject)) && !/\d/.test(text)) {
      prev.text += `. ${text}`;
      prev.names = [...new Set([...prev.names, ...names])];
      return;
    }
    stories.push({ id: `s${stories.length + 1}`, text, subject, names });
  });
  return stories.slice(0, 6);
}

// readCreative: everything the composer may say, with ids the director cites.
// tools: { nameCandidates } from es-generate.js (optional).
// A vague instruction ("something on the Aaron Rodgers situation", "make a
// post about the chiefs game") is not copy: its story is the ES research.
const INSTRUCTION_RE = /^\s*(?:something|anything|make|create|do|design|give|need|want|write|post|can you|could you|please|i need|i want|got anything|what about)\b/i;
const INSTRUCTION_WORDS = /\b(?:something|anything|make|create|design|give|need|want|write|post|pls|please|situation|stuff|thing)\b/gi;
function isInstruction(brief) {
  const text = clean(String(brief || '').replace(/^\s*(?:sport|team)\s*:.*$/gim, ''));
  if (!text || /["“]/.test(text) || /\d/.test(text)) return false;
  return INSTRUCTION_RE.test(text) && text.split(' ').length <= 16;
}
// A headline that only repeats the request ("SOMETHING ON THE AARON RODGERS SITUATION").
function echoesInstruction(headline, read) {
  if (!read?.instruction || !headline) return false;
  const h = squashText(headline);
  const b = squashText(read.brief);
  if (!h.trim()) return false;
  if (INSTRUCTION_RE.test(headline) || /\b(?:something|anything)\b/i.test(headline)) return true;
  const words = h.trim().split(' ').filter(w => w.length > 2);
  return words.length >= 3 && words.filter(w => b.includes(` ${w} `)).length / words.length >= 0.85;
}
const squashText = text => ` ${String(text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
// A pasted ranking ("Top 5 NBA MVP candidates: 1. Jokic 2. ..."): its rows.
function rankingIn(brief) {
  let table = null;
  try { table = require('../../frameup-brief-core.js').readTable(brief); } catch (error) { table = null; }
  // One line, numbered without commas: "Top 5 MVP candidates: 1. Jokic 2. SGA 3. ...".
  if (!table) {
    const flat = clean(brief);
    const marks = [...flat.matchAll(/(?:^|\s)(\d{1,2})[.)]\s+/g)];
    if (marks.length >= 3 && marks.every((m, i) => Number(m[1]) === i + 1)) {
      const rows = marks.map((m, i) => ({ rank: m[1], cells: [clean(flat.slice(m.index + m[0].length, marks[i + 1] ? marks[i + 1].index : flat.length)).replace(/[,;.]+$/, '')] }));
      table = { title: clean(flat.slice(0, marks[0].index)).replace(/[:\-–\s]+$/, ''), rows };
    }
  }
  if (!table?.rows?.length || table.rows.length < 3) return null;
  return {
    title: clean(table.title || ''),
    rows: table.rows.slice(0, 8).map((row, i) => ({ rank: String(row.rank || i + 1), name: clean(row.cells[0] || ''), value: clean(row.cells.slice(1).filter(c => c && c !== '-').join(' · ')).slice(0, 28) })).filter(r => r.name),
  };
}

// gen-photo: names people are known by (_name-aliases.js), and a pro team by
// its nickname alone ("Lakers" -> Los Angeles Lakers; never a college namesake).
const ALIAS_NAMES = require('./_name-aliases.js');
const PRO_LEAGUES = new Set(['nba', 'nfl', 'mlb', 'nhl', 'wnba', 'mls']);
function proTeam(name) {
  const n = clean(name).toLowerCase();
  if (!n || n.split(' ').length > 4) return null;
  return (LOGOS.search(clean(name), { limit: 6 }) || []).find(e => e.kind === 'team' && PRO_LEAGUES.has(String(e.league || '').toLowerCase())
    && [e.name, e.short, e.nickname, ...(e.aliases || [])].filter(Boolean).some(x => String(x).toLowerCase() === n)) || null;
}
// A name names a team when it is one of the team's own names (or whole words
// of one, "New York" for the New York Knicks), never a prefix of one.
function namesTeam(name, entry) {
  const n = clean(name).toLowerCase();
  if (!n || !entry) return false;
  const esc = v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [entry.name, entry.short, entry.nickname, entry.abbr, ...(entry.aliases || []), ...(entry._keys || [])].filter(Boolean).map(x => String(x).toLowerCase())
    .some(k => k === n || new RegExp(`(?:^|\\s)${esc(n)}(?:\\s|$)`).test(k) || new RegExp(`(?:^|\\s)${esc(k)}(?:\\s|$)`).test(n));
}
function readCreative(brief, found = {}, tools = {}) {
  let text = String(brief || '');
  // A vague ask: the story comes from the latest ES research on its topic.
  const instruction = isInstruction(text);
  const topArticle = instruction ? (found.articles || []).find(a => a && a.title) : null;
  if (topArticle) text = `${text.split('\n').filter(line => /^\s*(?:sport|team)\s*:/i.test(line)).join('\n')}\n${clean(topArticle.title)}. ${clean(topArticle.excerpt || '')}`.trim();
  const sportLine = text.split('\n').find(line => /^\s*sport\s*:/i.test(line));
  let sport = sportLine ? findSport(sportLine.replace(/^\s*sport\s*:\s*/i, '')) : '';
  // A pasted ranking is one story (the list); its rank numbers are not stats.
  const ranking = rankingIn(String(brief || ''));
  const stories = ranking
    ? [{ id: 's1', text: `${ranking.title || 'The ranking'}: ${ranking.rows.map(r => r.name).join(', ')}`, subject: '', names: ranking.rows.map(r => r.name) }]
    : splitStories(text);
  const facts = [];
  stories.forEach(story => {
    const list = ranking ? [] : senseFacts(factsIn(story.text, story.id, facts.length + 1));
    story.facts = list.map(f => f.id);
    facts.push(...list);
  });
  const quotes = [];
  stories.forEach(story => quotesIn(story.text).forEach(q => {
    // The speaker: a name before the quote in the same story ("ESPN's Ramona Shelburne: ...").
    const before = story.text.slice(0, story.text.indexOf(q));
    const by = properNames(before).filter(n => !SENTENCE_START.has(n)).pop() || '';
    quotes.push({ id: `q${quotes.length + 1}`, story: story.id, text: q, by });
  }));
  // Teams (brand kit / logo library) and people (two capitalised words, not a team).
  const teams = [];
  const people = [];
  const allNames = [...new Set(stories.flatMap(s => s.names))];
  allNames.forEach(name => {
    const leagueMark = [name, name.replace(/\s+Tour$/i, '')].map(n => LOGOS.search(n, { limit: 3 }).find(e => e.kind === 'league' && e._name === n.toLowerCase())).find(Boolean);
    if (leagueMark) {
      if (!teams.some(t => t.id === leagueMark.id)) teams.push({ name, kind: 'league', logo: leagueMark.file || leagueMark.url || '', colors: leagueMark.colors || [], id: leagueMark.id });
      return;
    }
    // gen-photo: a nickname is a person ("Bron" is not the Rider Broncs), a
    // division is nobody ("AFC West"), and a pro team's nickname is that team
    // even with no sport yet ("Lakers", "Warriors": a college shares the name).
    if (ALIAS_NAMES.canonical(name)) { if (!people.includes(name)) people.push(name); return; }
    if (ALIAS_NAMES.isDivision(name) || ALIAS_NAMES.isPlainPhrase(name)) return;
    const kit = sport ? findTeam(sport, name) : '';
    // The library's fuzzy match must really be named by these words ("Black" in
    // "a Black wife" is not the Blackhawks: live, a Knicks story went Chicago red).
    const found = LOGOS.findTeam(name, sport || undefined);
    const entry = (found && namesTeam(name, found) ? found : null) || proTeam(name);
    // gen5: a team from another sport is not this story's team ("UK suppliers"
    // in a golf story is not Kentucky); abbreviations need the sport's own match.
    const otherSport = entry && sport && entry.league && findSport(entry.league) && findSport(entry.league) !== sport && !kit;
    if (entry && !otherSport && (kit || (name.split(' ').length <= 3 && (!/^[A-Z]{2,4}$/.test(name) || (sport && findSport(entry.league) === sport))))) {
      if (!sport) sport = findSport(entry.league) || sport;
      if (!teams.some(t => t.id === entry.id)) teams.push({ name: entry.short || name, full: entry.name, kind: 'team', logo: entry.file || entry.url || '', colors: entry.colors || [], id: entry.id, kit: kit || '' });
      return;
    }
    if (/^[A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,2}$/.test(name) && !/^[A-Z]{2,}\b/.test(name) && !/\b(?:Tour|League|Night|Football|Conference|North|South|East|West|Thanksgiving|Championships?|School|Academy|Arena|Stadium|Park|Center|Centre|Cup|Open|Series|Prix|Bowl|Classic|Masters|Games|Finals?|Playoffs?|Institute|University|College|Club|Award|Trophy|Week|Day)\b/.test(name)
      // gen5: "the Connecticut Sun" is a team the logo library does not know, never a person.
      && !new RegExp(`\\bthe ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)) people.push(name);
  });
  (typeof tools.nameCandidates === 'function' ? tools.nameCandidates(text) : []).forEach(n => { if (!people.includes(n) && !teams.some(t => t.name === n || t.full === n)) people.push(n); });
  // gen-photo: nicknames written in capitals or as a single word ("SGA", "Bron")
  // are people; a candidate that is a team, a division or common words is not;
  // a candidate holding a known person ("Warriors Steph Curry") is that person.
  ALIAS_NAMES.aliasesIn(text).forEach(({ alias }) => { if (!people.some(p => p === alias || ALIAS_NAMES.canonical(p) === ALIAS_NAMES.canonical(alias))) people.push(alias); });
  for (let i = people.length - 1; i >= 0; i -= 1) {
    const p = people[i];
    const team = proTeam(p) || (LOGOS.findTeam(p, sport || undefined) && !ALIAS_NAMES.canonical(p) ? LOGOS.findTeam(p, sport || undefined) : null);
    const inside = people.some(q => q !== p && q.length < p.length && new RegExp(`(?:^|\\s)${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).test(p));
    if ((team && !ALIAS_NAMES.canonical(p)) || ALIAS_NAMES.isDivision(p) || (ALIAS_NAMES.isPlainPhrase(p) && !ALIAS_NAMES.canonical(p)) || inside) {
      people.splice(i, 1);
      if (team && !teams.some(t => t.id === team.id) && !(sport && team.league && findSport(team.league) && findSport(team.league) !== sport)) {
        if (!sport) sport = findSport(team.league) || sport;
        teams.push({ name: team.short || p, full: team.name, kind: 'team', logo: team.file || team.url || '', colors: team.colors || [], id: team.id, kit: sport ? findTeam(sport, p) || '' : '' });
      }
    }
  }
  // Every person's canonical full name (alias table now; the asset service
  // confirms through ES tags when it searches): "Bron" -> "LeBron James".
  const fullNames = Object.fromEntries(people.map(p => [p, ALIAS_NAMES.canonical(p) || p]));
  const mentions = (text, name) => Boolean(name) && new RegExp(`(?:^|[^A-Za-z])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`).test(text);
  // gen5: the speaker is a person the brief names ("Steve Kerr on the
  // Warriors' slow start: ..." is Kerr's quote, not the Warriors').
  quotes.forEach(q => {
    if (!q.by || people.includes(q.by)) return;
    const story = stories.find(st => st.id === q.story);
    const before = story ? story.text.slice(0, story.text.indexOf(q.text)) : '';
    const person = people.filter(n => before.includes(n)).sort((a, b) => before.lastIndexOf(b) - before.lastIndexOf(a))[0];
    if (person) q.by = person;
  });
  stories.forEach(story => {
    story.people = people.filter(p => mentions(story.text, p) || mentions(story.text, p.split(' ').pop()));
    story.teams = teams.filter(t => mentions(story.text, t.name) || mentions(story.text, t.full)).map(t => t.id);
    const lead = teams.find(t => story.teams.includes(t.id) && mentions(story.text.slice(0, 40), t.name));
    if (lead) story.subject = lead.name;
  });
  // An editor's (or Trends') "Headline:" line: the first cover-family design may use it.
  const headLine = text.split('\n').find(line => /^\s*headline\s*:/i.test(line));
  const headline = headLine ? clean(stripCoverage(headLine.replace(/^\s*headline\s*:\s*/i, ''))).replace(/[“”"]/g, '') : '';
  // gen-edit: the person's own copy ("Your copy", tools.copy) is locked: word
  // for word, no word cap, on every design (lockCopy below).
  const locked = lockedCopy(tools.copy);
  return { brief: String(brief || ''), instruction, ranking, sport, headline: locked ? locked.headline : headline.split(' ').length <= 9 ? headline : '', locked, stories, facts, quotes, teams, people, fullNames, research: (found.articles || []).slice(0, 8).map((a, i) => ({ id: `A${i + 1}`, title: clean(a.title), url: a.url, excerpt: cut(a.excerpt, 260), image: a.image || '' })) };
}

// The Trends feed's team for the story ("Los Angeles Rams") when the brief
// reading found no team: the logo library's entry (same shape as readCreative),
// linked to the stories that name it. A "person" that is really the team plus
// a word ("Rams All-Pro") is dropped. Never a team from another sport.
function addTrendTeam(read, teamName) {
  if (!teamName || read.teams.some(t => t.kind === 'team')) return;
  const entry = LOGOS.findTeam(teamName, read.sport || undefined);
  if (!entry || (read.sport && entry.league && findSport(entry.league) && findSport(entry.league) !== read.sport)) return;
  const team = { name: entry.short || teamName, full: entry.name, kind: 'team', logo: entry.file || entry.url || '', colors: entry.colors || [], id: entry.id, kit: read.sport ? findTeam(read.sport, teamName) || '' : '', from: 'trend' };
  if (!read.sport && entry.league) read.sport = findSport(entry.league) || read.sport;
  read.teams.push(team);
  const named = name => new RegExp(`(?:^|[^A-Za-z])${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`);
  read.people = read.people.filter(p => !new RegExp(`^${team.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(p) && p !== team.full);
  read.stories.forEach(story => {
    story.people = (story.people || []).filter(p => read.people.includes(p));
    if ((named(team.name).test(story.text) || named(team.full).test(story.text)) && !story.teams.includes(team.id)) story.teams.push(team.id);
  });
}

// ─── 2. Palette ───────────────────────────────────────────────────────────
const GOLF_KIT = BRAND_KIT.filter(e => e.sport === 'Golf');
// The brand-kit pair as named roles (the editor's pill: background = pill,
// text = mist when it reads, else white / black) plus the entry's other pairs.
// colors stays the flat list everything else reads.
const kitPair = kit => (kit?.primary?.background ? {
  pair: { background: kit.primary.background, foreground: kit.primary.foreground || '', mist: kit.primary.mist || '' },
  pairs: (kit.palette || []).map(p => ({ background: p.background, foreground: p.foreground || '', mist: p.mist || '' })),
} : {});
// A composer palette (paletteFor / paletteByKey) as a Compose palette, pair included.
const composePalette = (pal, mode) => COMPOSE.makePalette(pal.colors, { name: pal.name, ...(mode ? { mode } : {}), ...(pal.pair ? { pair: pal.pair, pairs: pal.pairs || [] } : {}) });
function paletteFor(read, story, { team = null } = {}) {
  const t = team || read.teams.find(x => story?.teams?.includes(x.id) && x.kind === 'team') || read.teams.find(x => x.kind === 'team');
  if (t) {
    const kit = BRAND_KIT.find(e => (e.variation || e.team) === t.kit);
    const colors = [...new Set([...(kit ? [kit.primary.background, kit.primary.foreground] : []), ...(t.colors || [])])];
    return { key: `team:${t.name}`, colors, name: t.name, ...kitPair(kit) };
  }
  if (read.sport === 'Golf') {
    const gg = GOLF_KIT.find(e => e.variation === 'Green & Gold') || GOLF_KIT[0];
    return { key: 'golf:Green & Gold', colors: [gg.primary.background, gg.primary.foreground, gg.primary.mist], name: 'Golf · Green & Gold', ...kitPair(gg) };
  }
  return { key: 'es', colors: ['#033162', '#0A7DFA', '#FFFFFF'], name: 'ES' };
}
const paletteChoices = read => {
  const list = read.teams.filter(t => t.kind === 'team').map(t => `team:${t.name}`);
  if (read.sport === 'Golf') GOLF_KIT.forEach(e => list.push(`golf:${e.variation}`));
  list.push('es');
  return list;
};
function paletteByKey(read, key, story) {
  if (key && key.startsWith('team:')) {
    const team = read.teams.find(t => `team:${t.name}` === key);
    if (team) return paletteFor(read, story, { team });
  }
  if (key && key.startsWith('golf:')) {
    const kit = GOLF_KIT.find(e => `golf:${e.variation}` === key);
    if (kit) return { key, colors: [kit.primary.background, kit.primary.foreground, kit.primary.mist, ...kit.palette.map(p => p.background)].slice(0, 4), name: `Golf · ${kit.variation}`, ...kitPair(kit) };
  }
  if (key === 'es') return { key: 'es', colors: ['#033162', '#0A7DFA', '#FFFFFF'], name: 'ES' };
  return paletteFor(read, story);
}

// ─── 3. Assets ────────────────────────────────────────────────────────────
// Concept art: what the asset service may generate, never people / logos / text.
const ART_FOR = [
  [/\b(?:prize|purse|trophy|title|champion|championship|cup|win|winner)\b/i, 'trophy'],
  [/\$|\b(?:money|contract|deal|salary|million|billion)\b/i, 'money'],
  [/\b(?:cards?|membership|status)\b/i, 'cards'],
];
const SPORT_ART = { Golf: 'golf-ball', NFL: 'football', CFB: 'football', NBA: 'basketball', WNBA: 'basketball', 'CBB Men': 'basketball', 'CBB Women': 'basketball' };
function procArtFor(text, sport) {
  const hit = ART_FOR.find(([re]) => re.test(text));
  return hit ? hit[1] : SPORT_ART[sport] || 'lights';
}
// One URL per real image (drops size / crop suffixes: -1200x768, -scaled, -e1794...).
// gen4 (live bug): the asset service hands out same-origin proxy URLs
// (/api/es-image-search?image=<ES CDN url>); the key is the proxied image's,
// never "es-image-search" (every ES photo collapsed into one, so a run had
// one usable photo and fell back to type-only designs or fewer designs).
// gen5: the same agency frame under another file name (imago1083443391h.jpg,
// imago1083443391-1536x1024.jpg, USATSI_27252598_168414837_lowres.jpg) is one photo.
function photoKey(url) {
  let raw = String(url || '');
  const proxied = raw.match(/[?&]image=([^&]+)/);
  if (proxied) { try { raw = decodeURIComponent(proxied[1]); } catch (error) { raw = proxied[1]; } }
  const file = raw.toLowerCase().split('?')[0].replace(/^.*\//, '');
  const agency = file.match(/(usatsi|imago|imagn|reuters|getty(?:images)?|afp)[_-]?(\d{6,})/);
  if (agency) return `${agency[1] === 'imagn' ? 'usatsi' : agency[1].replace(/images$/, '')}-${agency[2]}`;
  return file
    .replace(/-e\d{6,}/g, '').replace(/-\d{2,4}x\d{2,4}/g, '').replace(/-scaled/g, '').replace(/\.(?:jpe?g|png|webp)(?:\.(?:jpe?g|png|webp))?$/, '');
}
function dedupePhotos(list = []) {
  const seen = new Set();
  return list.filter(photo => {
    const key = photoKey(photo?.src || photo?.url);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Time budget for one subject's imagery (ms). Override: GENERATE_PHOTO_BUDGET_MS.
const PHOTO_BUDGET_MS = Math.max(4000, Number(process.env.GENERATE_PHOTO_BUDGET_MS) || 26000);
const BUDGET_HIT = Symbol('budget');
function withBudget(promise, ms) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise(resolve => { timer = setTimeout(() => resolve(BUDGET_HIT), ms); }),
  ]);
}

// Photos per person (asset service findPhotos, else the local ES search).
// localFind(person) -> [{ url, sourceUrl, title }] (es-generate.js photoCandidates).
// Stories with no named person get photos of their team / league (event
// imagery for backgrounds and split screens; never cut out as a person).
// extras (optional, filled in place): cut-outs, headshots and logos the asset
// service (gen-imagery) returned with the photos, in the shared input shape.
// gen5: what the right-person check needs to know from the brief: its teams
// (the person's team is the one the photo captions agree on; the others are
// opponents) and the other people it names (never labelled as this person).
function photoFactsFor(read, name) {
  const isTeam = read.teams.some(t => t.name === name);
  if (isTeam) return { teams: [], others: read.people.slice(0, 6) };
  return {
    teams: read.teams.filter(t => t.kind === 'team').map(t => t.full || t.name).slice(0, 4),
    others: read.people.filter(p => p !== name).slice(0, 6),
  };
}
const VERIFY = require('./_photo-verify.js');
// The quick local ES search (no captions): only a headline that leads with the person counts.
function verifiedLocal(list, person, isTeam) {
  return (list || []).filter(Boolean).map(p => {
    const photo = { src: p.url || p.src, title: p.title || '', person, source: 'es' };
    // A team: a headline that opens with the team ("Eagles host Cowboys...", "Eagles' Jalen Hurts...").
    if (isTeam) return new RegExp(`^\\W*${person.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(photo.title) ? { ...photo, verified: true, verifiedBy: 'title', main: true, kind: '' } : null;
    const ev = VERIFY.evidence({ title: photo.title, caption: '', sourceUrl: p.sourceUrl || photo.src, source: 'es-article' }, { name: person, kind: 'person' });
    return ev.named && ev.lead === 'subject' && !ev.others.length ? { ...photo, verified: true, verifiedBy: 'title', main: true, kind: VERIFY.OFF_FIELD.test(photo.title) ? 'offfield' : '' } : null;
  }).filter(Boolean);
}

// gen-photo: the photo ladder. A person's photos come from the first rung
// that finds any, and extras.photoPath[subject] says which:
//   'caption'  the service kept photos whose caption / headline / file names them;
//   'vision'   none named them, the pool's top candidates passed the vision check
//              (both inside findPhotos: _imagery.rankFor, verifyWithVision);
//   'pick'     the templates path's candidates (es-generate photoCandidates via
//              localFind) and its vision pick (pickPhoto), else a headline that
//              leads with them;
//   'team'     nothing of the person: their team's photos, under the team's name
//              (never labelled as the person);
//   'none'.
// A vision "no" or a caption about someone else still drops a photo (the
// service's checks are unchanged). ctx { token, email, runId } goes to the
// service as ctx, so photo spend is the signed-in person's; the cost is summed
// in extras.cost. extras.cutoutPlan: cut-outs the browser makes (the server
// has no image decoder), from the service's plan.
const photoRung = list => (!list.length ? 'none' : list.some(p => p.namedBy || ['caption', 'title', 'file'].includes(p.verifiedBy)) ? 'caption' : list.some(p => p.verifiedBy === 'vision') ? 'vision' : 'caption');
async function resolvePhotos(read, { localFind = null, track = null, extras = null, pickPhoto = null } = {}) {
  const out = {};
  const service = assetService();
  const ctx = track ? { token: track.token, email: track.email, runId: track.runId } : {};
  const ex = extras || {};
  ex.cost = ex.cost || 0;
  ex.photoPath = ex.photoPath || {};
  ex.cutoutPlan = ex.cutoutPlan || [];
  ex.fullNames = ex.fullNames || {};
  const subjects = [...read.people.slice(0, 4)];
  read.stories.forEach(story => {
    if (story.people?.length) return;
    read.teams.filter(t => story.teams?.includes(t.id)).forEach(t => { if (!subjects.includes(t.name) && subjects.length < 6) subjects.push(t.name); });
  });
  const teamFor = person => {
    // The person's team: their story's team, else the brief's only team.
    const story = read.stories.find(st => (st.people || []).includes(person));
    const own = story && read.teams.find(t => t.kind === 'team' && story.teams?.includes(t.id));
    const teams = read.teams.filter(t => t.kind === 'team');
    return own || (teams.length === 1 ? teams[0] : null);
  };
  const toList = (res, person, isTeam) => {
    const raw = (res?.photos || res?.candidates || (Array.isArray(res) ? res : [])).filter(p => p && (p.url || p.src));
    raw.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
    // gen5: only photos the service verified (an older service without the check: its list as is).
    const checked = raw.some(p => p.verified != null);
    const list = raw.filter(p => !checked || p.verified).map(p => ({ src: p.url || p.src, ...(p.sourceUrl ? { sourceUrl: p.sourceUrl } : {}), ...(p.namedBy ? { namedBy: p.namedBy } : {}), title: p.title || '', person, source: p.source || 'es', ...photoMeta({ ...p, person, kind: p.shot || p.detail || p.kind }), ...(p.cutout || p.cutoutUrl ? { cutoutSrc: p.cutout?.url || p.cutout || p.cutoutUrl } : {}) }));
    if (!Array.isArray(res)) {
      ex.cost += Number(res?.cost) || 0;
      (res?.cutouts || []).forEach(c => { if (c?.url && c.fromPhoto && ex.cutouts) ex.cutouts[c.fromPhoto] = c.url; });
      (res?.headshots || []).forEach(h => { if (h?.url && ex.headshots && !ex.headshots.some(x => x.url === h.url)) ex.headshots.push({ url: h.url, person: h.person || person, ...(h.team ? { team: h.team } : {}), ...(isPoint(h.focal) ? { focal: h.focal } : {}) }); });
      (res?.logos || []).forEach(l => { if (l?.url && ex.logos && !ex.logos.some(x => x.url === l.url)) ex.logos.push({ url: l.url, team: l.team || '', league: l.league || '' }); });
      if (!isTeam) (res?.cutoutPlan || []).forEach(c => { if (c?.sourceUrl && !ex.cutoutPlan.some(x => x.sourceUrl === c.sourceUrl)) ex.cutoutPlan.push({ ...c, person }); });
    }
    list.forEach(p => { if (ex.cutouts && p.cutoutSrc) ex.cutouts[p.src] = p.cutoutSrc; });
    return list;
  };
  const find = async args => {
    // Each subject's imagery has a hard time budget: a slow ES image server or
    // vision call must never push the whole Creative run past the function
    // limit (live: es-generate 504s after imagery v3).
    const res = await withBudget(service.findPhotos(args, ctx), PHOTO_BUDGET_MS);
    if (res === BUDGET_HIT) throw Object.assign(new Error('imagery over budget'), { budget: true });
    return res;
  };
  // Rung 3: the templates path's candidates and its vision pick.
  const pickRung = async (person, full) => {
    if (!localFind) return [];
    let found = [];
    try { found = await withBudget(localFind(full), 8000); } catch (e) { found = []; }
    found = Array.isArray(found) ? found.filter(c => c && (c.url || c.src)) : [];
    if (!found.length) return [];
    if (typeof pickPhoto === 'function' && found.length >= 2) {
      try {
        const cands = found.map(c => ({ ...c, url: c.url || c.src, sourceUrl: c.sourceUrl || decodeProxied(c.url || c.src) }));
        const pick = await pickPhoto(full, cands, track);
        ex.cost += Number(pick?.cost) || 0;
        const chosen = pick?.picked && !pick.rejected ? cands[pick.index] : null;
        if (chosen) return [{ src: chosen.url, sourceUrl: chosen.sourceUrl, title: chosen.title || '', person, source: 'es', verified: true, verifiedBy: 'pick', main: true, kind: '' }];
        if (pick?.rejected) return [];
      } catch (e) { /* the headline check below */ }
    }
    return verifiedLocal(found, full, false).map(p => ({ ...p, person }));
  };
  const lists = await Promise.all(subjects.map(async person => {
    let list = [];
    const isTeam = read.teams.some(t => t.name === person);
    const full = isTeam ? (read.teams.find(t => t.name === person)?.full || person) : (read.fullNames?.[person] || person);
    let path = 'none';
    try {
      if (service?.findPhotos) {
        // A team by its full name ("Inter Miami CF", not "Miami": that is also a college).
        const res = await find({ ...(isTeam ? { team: full, query: full } : { person: full }), ...photoFactsFor(read, person), sport: read.sport, count: 6 });
        if (!isTeam && res?.subject?.name) ex.fullNames[person] = res.subject.name;
        list = toList(res, person, isTeam);
        path = isTeam ? (list.length ? 'team' : 'none') : photoRung(list);
      } else if (localFind) {
        list = verifiedLocal(await localFind(full), full, isTeam).map(p => ({ ...p, person }));
        if (list.length) path = isTeam ? 'team' : 'pick';
      }
    } catch (error) {
      list = [];
      if (isTeam && error?.budget && localFind) {
        try { const found = await withBudget(localFind(full), 8000); list = Array.isArray(found) ? verifiedLocal(found, person, true) : []; } catch (e) { list = []; }
        if (list.length) path = 'team';
      }
    }
    if (!list.length && !isTeam) {
      list = await pickRung(person, ex.fullNames[person] || full);
      if (list.length) path = 'pick';
    }
    ex.photoPath[person] = path;
    return dedupePhotos(list.filter(p => p.src)).slice(0, 5).map(p => ({ ...p, team: isTeam }));
  }));
  subjects.forEach((person, i) => { out[person] = lists[i]; });
  // Rung 4: a person with no photo of their own gets their team's photos (under the team).
  const teamless = subjects.filter(person => !read.teams.some(t => t.name === person) && !out[person].length);
  await Promise.all(teamless.map(async person => {
    const team = teamFor(person);
    if (!team || !service?.findPhotos) return;
    if (!out[team.name]?.length) {
      try {
        const full = team.full || team.name;
        out[team.name] = dedupePhotos(toList(await find({ team: full, query: full, ...photoFactsFor(read, team.name), sport: read.sport, count: 6 }), team.name, true).filter(p => p.src)).slice(0, 5).map(p => ({ ...p, team: true }));
        if (!ex.photoPath[team.name]) ex.photoPath[team.name] = out[team.name].length ? 'team' : 'none';
      } catch (error) { out[team.name] = out[team.name] || []; }
    }
    if (out[team.name]?.length) ex.photoPath[person] = 'team';
  }));
  // The same image never serves two subjects.
  const seen = new Set();
  Object.keys(out).forEach(key => { out[key] = out[key].filter(p => { const k = photoKey(p.src); if (seen.has(k)) return false; seen.add(k); return true; }); });
  ex.cost = Number(ex.cost.toFixed(5));
  return out;
}
function decodeProxied(url) {
  const m = String(url || '').match(/[?&]image=([^&]+)/);
  if (!m) return String(url || '');
  try { return decodeURIComponent(m[1]); } catch (error) { return m[1]; }
}

// A side of a split screen: its story's number, logo and (unused) team photo.
function sideFor(read, story, assets, used) {
  const f = read.facts.find(x => x.story === story.id && ['money', 'count', 'pct'].includes(x.kind) && isStat(x, 3));
  const team = read.teams.find(t => story.teams?.includes(t.id));
  const pool = assets.photos?.[team?.name] || assets.photos?.[story.people?.[0]] || [];
  const photo = pool.find(p => !used.has(photoKey(p.src))) || null;
  if (photo) used.add(photoKey(photo.src));
  return { title: team?.name || story.subject, number: { prefix: f.prefix, value: f.value, suffix: f.suffix, label: f.label, factId: f.id }, logo: team?.logo ? { src: team.logo } : null, photo: photo ? { src: photo.src, ...framing(photo) } : null };
}

// ─── 4. Directions ────────────────────────────────────────────────────────
// What an archetype needs from the brief (shown to the director).
const NEEDS = {
  'hero-number': 'a person with an ES photo (cut out) + one number',
  'prize-poster': 'a money / prize number (+ concept art)',
  'big-number': 'one number',
  'split-versus': 'two stories, teams or players, each with a number',
  'magazine-cover': 'an ES photo of the subject',
  scoreboard: 'a final score between two teams',
  'by-the-numbers': '3+ numbers from the brief',
  'stat-bars': 'two comparable numbers (e.g. 484-222 yards)',
  'quote-portrait': 'a quote (+ the speaker\'s photo)',
  typographic: 'a strong headline',
  'collage-strip': 'a person with 2+ different ES photos',
  'duotone-hero': 'an ES photo',
  'record-badge': 'a team record (12-2) + the team',
  'unit-grid': 'a count of 8-200 things (100 players, 40 wins)',
};

// The headline when a number is the hero: the words before the number
// ("LPGA Tour season ends with $2 million prize" -> "LPGA Tour season ends").
const stripNumber = (text, fact) => {
  if (!fact) return text;
  const at = text.indexOf(fact.text);
  if (at < 0) return text;
  const before = clean(text.slice(0, at)).replace(/(?:\s+(?:with|of|for|to|and|by|at|in|the|a|an|on))+$/i, '');
  return before.split(' ').length >= 2 ? before : clean(`${text.slice(0, at)} ${text.slice(at + fact.text.length)}`);
};
// gen-type (2026-12-01): question / relative words and "compared (to)" leave a
// clause open ("... IS 'NOTHING' COMPARED TO WHAT"), so a headline never ends on them.
const WEAK_TAIL = /^(?:with|of|for|to|and|or|but|by|at|in|on|from|as|after|before|into|than|the|a|an|his|her|their|its|starting|including|while|who|which|that|is|are|was|were|be|been|will|would|can|could|should|says|said|do|does|did|my|your|our|this|these|what|how|why|when|where|whom|whose|compared)$/i;
// ── gen-type (LANE 1): headlines end at a sentence or clause break ─────────
// The words that may open the text after a cut (a new clause or an adjunct):
// "... OUTBURST | at US Open" is a whole thought; "... COMPARED TO WHAT | Aryna
// Sabalenka" (a name), "... IS | 'nothing'" (a quote) or "... SWATS | 8 shots"
// are not. Punctuation (. ! ? ; : , dash) after the cut is always a break.
const CLAUSE_OPENERS = /^(?:and|or|but|yet|so|with|as|after|before|behind|from|by|for|while|who|which|following|despite|since|during|than|on|in|at|into|over|against|vs\.?|says|said|amid|when|where|because|although|though|until|ahead|under|via|without|thanks|between|across|through|throughout|inside|outside|near)$/i;
// '' when the text after a cut starts a new clause; else what carried on.
function cutCarriesOn(after) {
  const rest = String(after || '');
  if (!rest.trim()) return '';
  if (/^\s*(?:[.!?;:,)\]—–]|-\s|\.\.\.|…)/.test(rest)) return '';
  const first = rest.trim().split(/\s+/)[0] || '';
  const next = first.toLowerCase().replace(/[^a-z.]/g, '').replace(/\.$/, '');
  return next && CLAUSE_OPENERS.test(next) ? '' : first;
}
// The raw text after a headline that was read from src (case, quotes and
// punctuation as written), or null when the headline is not a slice of src.
function restAfter(src, h) {
  const words = clean(h).match(/[A-Za-z0-9$%]+/g) || [];
  if (!words.length) return null;
  const esc = w => w.replace(/[$]/g, '\\$&');
  const re = new RegExp(`(?:^|[^A-Za-z0-9$%])${words.map(esc).join('[^A-Za-z0-9$%]+')}(?![A-Za-z0-9$%])`, 'i');
  const text = clean(src).replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  const m = re.exec(text);
  return m ? text.slice(m.index + m[0].length).replace(/^['"]+/, '') : null;
}
// A short headline with no fixed word slice: whole when it is 8 words or
// fewer, else the clause before its colon, else '' (the caller picks another).
const shortHeadline = text => {
  const flat = clean(text).replace(/[“”"]/g, '').replace(/[.;:,]+$/, '');
  for (const option of [flat, flat.split(/:\s+/)[0]]) {
    const list = option.split(' ').filter(Boolean);
    while (list.length > 2 && WEAK_TAIL.test(list[list.length - 1].replace(/[.,;:]+$/, ''))) list.pop();
    if (list.length && list.length <= 8) return list.join(' ').replace(/[,;:]+$/, '');
  }
  return '';
};
// ── end gen-type block ─────────────────────────────────────────────────────
// A story's words before its first number ("Burrow threw for 409 yards and 4
// touchdowns" -> "Burrow threw"): the headline beside a grid of those numbers.
function beforeNumbers(text, facts = []) {
  const value = String(text || '');
  const at = Math.min(value.length, ...facts.map(f => (f?.text ? value.indexOf(f.text) : -1)).filter(i => i >= 0));
  return clean(value.slice(0, at));
}

// Photo metadata from the asset service (gen-imagery), when it gave any.
// Framing: focus = the subject's box { x, y, w, h } (or a point when that is all
// there is), focal = the head point, box = the box again (explicit), so the
// renderer has both the head and the subject's extent.
// gen-photo (2026-12-01): faceBox = the vision check's face box and overhead =
// arms or a trophy raised above the head, so the renderer never crops through
// or covers the face (frameup-compose coverRect / planFaces). A photo with no
// framing at all (the pick and title-verified rungs, a closed spend gate, a
// vision timeout) only goes into full-bleed portrait slots there.
const isPoint = f => Boolean(f) && Number.isFinite(Number(f.x)) && Number.isFinite(Number(f.y));
const isBox = f => isPoint(f) && Number(f.w) > 0 && Number(f.h) > 0;
const framing = p => ({
  ...(isPoint(p?.focus) ? { focus: p.focus } : isPoint(p?.focal) ? { focus: p.focal } : {}),
  ...(isPoint(p?.focal) ? { focal: p.focal } : {}),
  ...(isBox(p?.box) ? { box: p.box } : isBox(p?.focus) ? { box: p.focus } : {}),
  ...(isBox(p?.faceBox) ? { faceBox: p.faceBox } : {}),
  ...(p?.overhead === true ? { overhead: true } : {}),
});
const photoMeta = p => ({ ...Object.fromEntries(['width', 'height', 'person', 'kind', 'score', 'source', 'rights', 'verified', 'verifiedBy', 'main', 'cutoutOk'].filter(k => p?.[k] != null && p[k] !== '').map(k => [k, k === 'person' && typeof p[k] !== 'string' ? '' : p[k]])), ...framing(p) });
// input.cutouts: the hero cut-out first, then this design's other people (named in the brief).
function cutoutsFor(direction, assets = {}) {
  const list = [];
  const add = (src, person, from) => { if (src && !list.some(c => c.url === src)) list.push({ url: src, src, person: person || '', fromPhoto: from || '' }); };
  if (direction.cutout?.src) add(direction.cutout.src, direction.photo?.person || direction.person, direction.photo?.src);
  (direction.photos || []).forEach(p => add(assets.cutouts?.[p.src], p.person, p.src));
  return list.slice(0, 4);
}

// Composer input for one direction (the archetype's parameters).
function inputsFor(direction, read, assets = {}) {
  const story = read.stories.find(s => s.id === direction.story) || read.stories[0] || { id: 's1', text: read.brief, facts: [], people: [], teams: [] };
  const factById = id => read.facts.find(f => f.id === id);
  const num = factById(direction.numberFact);
  const pal = paletteByKey(read, direction.palette, story);
  const tone = TONES.includes(direction.tone) ? direction.tone : '';
  const photo = direction.photo || null;
  // gen-angles (owner, 2026-12-02): a name label / pill names the PICTURED
  // person, never someone else (live: "SERENA WILLIAMS" over a Sabalenka-led
  // design). With no person photo, the headline's lead person.
  const shown = photo && !photo.team && photo.verified !== false && typeof photo.person === 'string' ? photo.person : '';
  const person = shown || (!photo ? headlineLead(direction.headline, read.people || []).lead : '') || direction.person || story.people?.[0] || '';
  const cutout = direction.cutout || null;
  const storyTeams = read.teams.filter(t => story.teams?.includes(t.id));
  // Numbers from several people's stories carry the person ("BURROW", "CHASE").
  // Grids and stacks show real stats only (weight 2+): never coverage counts, years or dates.
  const numberFacts = (direction.factIds || story.facts || []).map(factById).filter(Boolean)
    .filter(f => f.kind !== 'score' && f.kind !== 'record' && f.kind !== 'compare' && isStat(f, 2));
  const owners = new Set(numberFacts.map(f => read.stories.find(st => st.id === f.story)?.people?.[0] || ''));
  const numbers = numberFacts.map(f => {
    const owner = read.stories.find(st => st.id === f.story)?.people?.[0] || '';
    const who = owner && (owners.size > 1 || f.story !== story.id) ? owner.split(' ').pop() : '';
    const label = direction.labels?.[f.id] || f.label;
    return { prefix: f.prefix, value: f.value, suffix: f.suffix, display: f.display, label, who: direction.labels?.[f.id] ? '' : who, factId: f.id };
  });
  const scoreFact = (direction.factIds || []).map(factById).find(f => f?.kind === 'score') || read.facts.find(f => f.story === story.id && f.kind === 'score');
  const recordFact = (direction.factIds || []).map(factById).find(f => f?.kind === 'record') || read.facts.find(f => f.story === story.id && f.kind === 'record');
  const compareFact = (direction.factIds || []).map(factById).find(f => f?.kind === 'compare') || read.facts.find(f => f.story === story.id && f.kind === 'compare');
  const quote = read.quotes.find(q => q.id === direction.quote) || read.quotes.find(q => q.story === story.id) || null;
  const input = {
    size: direction.size || 'portrait',
    sport: read.sport,
    palette: tone ? paletteForTone(pal, tone) : composePalette(pal),
    ...(tone ? { tone } : {}),
    kicker: direction.kicker,
    headline: direction.headline,
    highlight: direction.highlight || [],
    body: direction.body || '',
    // gen5: the name strip is a real person the brief names, never the card
    // title or a sport ("GOLF" on a trading card).
    name: person,
    teamColors: pal.colors || [],
    number: num && num.kind !== 'score' && num.kind !== 'compare' && isStat(num, 3) ? { prefix: num.prefix, value: num.kind === 'record' ? num.value : num.value, suffix: num.suffix, label: direction.label || num.label, factId: num.id } : null,
    numbers,
    // gen5: agent A's verdicts ride along (photo.verified / kind / focus) for the looks.
    photo: photo ? { src: photo.src, focus: photo.focus, ...framing(photo), ...(photo.width ? { width: photo.width, height: photo.height } : {}), ...(photo.kind ? { kind: photo.kind } : {}), ...(photo.verified != null ? { verified: photo.verified } : {}) } : null,
    // Shared input shape (gen-v3 contract): every item carries src and url;
    // photos are the extra moments (the main photo is input.photo).
    photos: (direction.photos || []).map(p => ({ src: p.src, url: p.src, label: p.label || '', ...photoMeta(p), ...(p.verified != null ? { verified: p.verified } : {}) })),
    cutout: cutout ? { src: cutout.src } : null,
    cutouts: cutoutsFor(direction, assets),
    headshots: (assets.headshots || []).filter(h => h?.url).slice(0, 9).map(h => ({ url: h.url, src: h.url, person: h.person || '', ...(h.team ? { team: h.team } : {}), ...(isPoint(h.focal) ? { focal: h.focal } : {}) })),
    art: direction.art ? { src: direction.art.src } : null,
    logos: storyTeams.filter(t => t.logo).map(t => ({ src: t.logo, url: t.logo, name: t.name, team: t.name, league: t.kind === 'league' ? t.name : read.sport || '' })),
    quote: quote ? { text: quote.text, by: quote.by } : null,
    unit: /card/i.test(num?.label || '') ? 'card' : 'dot',
    facts: read.facts.filter(f => f.id === direction.numberFact || (direction.factIds || []).includes(f.id) || f.story === story.id)
      .concat(read.quotes.filter(q => q.story === story.id).map(q => ({ id: q.id, text: q.text })))
      .concat((direction.cited || []).map(c => ({ id: c.id, text: c.text, source: c.url })))
      .concat(read.headline ? [{ id: 'headline', text: read.headline }] : [])
      .concat([read.locked?.subhead, read.locked?.body].filter(Boolean).map((text, k) => ({ id: `copy${k + 1}`, text }))),
  };
  if (scoreFact && storyTeams.length >= 2) {
    const [ta, tb] = storyTeams;
    // The winner is named first in "Bengals beat Steelers 38-18" / "Steelers lost 38-18 to the Bengals".
    const aFirst = story.text.indexOf(ta.name) < story.text.indexOf(tb.name);
    const loserFirst = /\b(?:lost|lose|loses|fell|falls)\b/i.test(story.text.slice(0, story.text.indexOf(scoreFact.a)));
    const hi = Math.max(Number(scoreFact.a), Number(scoreFact.b));
    const lo = Math.min(Number(scoreFact.a), Number(scoreFact.b));
    const winner = (aFirst !== loserFirst) ? ta : tb;
    const loser = winner === ta ? tb : ta;
    input.score = { a: { name: winner.name, value: String(hi), logo: winner.logo }, b: { name: loser.name, value: String(lo), logo: loser.logo }, tag: direction.kicker || 'FINAL', factId: scoreFact.id };
    const winTeam = winner;
    if (!direction.palette) input.palette = tone ? paletteForTone(paletteFor(read, story, { team: winTeam }), tone) : composePalette({ ...paletteFor(read, story, { team: winTeam }), name: winTeam.name });
  }
  if (recordFact) {
    const t = storyTeams.find(x => x.kind === 'team') || read.teams.find(x => x.kind === 'team');
    input.record = { value: recordFact.value, label: direction.label || 'RECORD', logo: t?.logo || '', factId: recordFact.id };
  }
  if (compareFact) {
    const at = story.text.indexOf(compareFact.a);
    const words = story.text.slice(Math.max(0, at - 80), at).match(/([A-Z][A-Za-z]+)\s+(?:outgain|outscor|out-?rebound)\w*\s+([A-Z][A-Za-z]+)/);
    const [left, right] = words ? [words[1], words[2]] : storyTeams.map(t => t.name);
    const unit = /yard|outgain/i.test(story.text) ? 'YARDS' : /outscor/i.test(story.text) ? 'POINTS' : '';
    input.compare = { title: direction.compareTitle || direction.headline, a: { label: `${left || 'A'} ${unit}`.trim(), value: compareFact.a, display: compareFact.a, factId: compareFact.id }, b: { label: `${right || 'B'} ${unit}`.trim(), value: compareFact.b, display: compareFact.b, factId: compareFact.id }, factId: compareFact.id };
  }
  if (direction.sides) input.sides = direction.sides;
  if (direction.reaction) input.reaction = direction.reaction;
  // The pasted ranking's rows, as written (names and values), for the list looks.
  if (read.ranking?.rows?.length >= 3) {
    input.rows = read.ranking.rows.map(r => ({ rank: r.rank, name: r.name, value: r.value }));
    if (read.ranking.title && ['ranked-table', 'headshot-grid'].includes(direction.archetype)) input.headline = read.ranking.title;
  }
  return input;
}

// Deterministic plan (no AI): per story, the archetypes that fit, then a set
// with different archetypes, focal elements and photos, covering every story.
// gen5: the ES board's own sections lead (stats post, cover image, quote,
// bar graph / listicle); older posters follow only when nothing better fits.
const PRIORITY = {
  multi: ['stat-column', 'stat-stack'],
  money: ['stat-stack', 'record-alert', 'cover-boxes', 'prize-poster', 'big-number'],
  count: ['stat-stack', 'stat-column', 'bar-race', 'cover-boxes', 'unit-grid', 'big-number'],
  pct: ['stat-stack', 'bar-race', 'cover-boxes', 'big-number'],
  score: ['cover-boxes', 'stat-stack', 'scoreboard', 'frame-break'],
  record: ['record-alert', 'stat-stack', 'cover-boxes', 'record-badge'],
  compare: ['bar-race', 'stat-column', 'stat-bars', 'by-the-numbers'],
  quote: ['quote-boxes', 'quote-card', 'quote-duo', 'quote-portrait'],
  person: ['cover-boxes', 'name-stack', 'frame-break', 'stat-stack', 'split-panel', 'editorial-feature'],
  ratio: ['stat-stack', 'cover-boxes', 'big-number'],
  ordinal: ['stat-stack', 'cover-boxes', 'big-number'],
  rank: ['stat-stack', 'cover-boxes', 'big-number'],
  none: ['cover-boxes', 'team-post', 'frame-break', 'split-panel', 'editorial-feature', 'typographic'],
  list: ['ranked-table', 'headshot-grid'],
  // gen-variety: two named people compared ("X vs Y", "compared to", "than").
  versus: ['versus-duo', 'photo-diptych', 'reaction-card', 'magazine-split'],
};
// gen-styles: every archetype lists the story kinds it serves; append the new
// ones so code plans vary too (the hand-picked order above stays first).
Object.keys(PRIORITY).forEach(kind => (COMPOSE.ARCHETYPES || []).forEach(a => {
  if ((a.kinds || []).includes(kind) && !PRIORITY[kind].includes(a.id)) PRIORITY[kind].push(a.id);
}));

// A headline the code can stand behind (the no-AI plan): the story's own
// words, cut at a clause break, every digit a fact, never chopped before its
// object ("Joe Burrow threw" when "for 409 yards" was cut); else the subject.
const NUM_VERBS = /^(?:stays|stay|remains|remain|becomes|become|holds|hold|climbs|rises|falls|drops|jumps|threw|throws|throw|scored|scores|score|had|has|have|caught|catches|drove|drives|hit|hits|ran|runs|rushed|rushes|posted|posts|recorded|records|signs|signed|sign|agrees|agreed|earned|earns|won|wins|made|makes|shot|shoots|averaged|averages|totaled|totals|added|adds|grabbed|grabs|dished|collected|finished|finishes|improve|improves|improved|sits|sit|stands|moves|move|is|are|was|were|leads|led|reach|reaches|reached|hits|tallied|logged|notched|racked)$/i;
// Words that carry a story's turn: a headline cut never drops them.
const TURN = /\b(?:best|record|history|historic|first|unpaid|not|never|no|without|despite|but|while|whereas|bankrupt\w*|fail\w*|loss|lost|loses|lose|fired|banned|suspended|fined|injur\w*|out for|denied|refused|rejected|cut|released|unsigned|snubbed|quit|retire\w*)\b/i;
const turnWords = h => (String(h || '').match(new RegExp(TURN.source, 'gi')) || []).map(w => w.toLowerCase());
// The story's last turn word (its point) survives in a replacement headline.
const keepsTurnOf = (was, h) => { const t = turnWords(was); return !t.length || turnWords(h).includes(t[t.length - 1]); };
const CLAUSE_BREAK = /\s*[,;:]\s+|\s+(?=(?:and|with|as|after|behind|from|by|for|while|who|which|following|despite|before|since|during|than|on|in|at)\s)/i;
// Quoted speech is the quote's, never a headline fragment ("CLARK I JUST LOVE
// PLAYING"): "Name: \"...\"" and "\"...\"" are cut from the text a headline is
// read from (the quote looks set the quote itself).
function unquote(text) {
  const out = clean(String(text || '')
    .replace(/(?:[A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+){0,2})?\s*:\s*["“][^"”]*["”]?/g, ' ')
    .replace(/["“][^"”]*["”]/g, ' ')).replace(/\s+([.,;:])/g, '$1').replace(/^[.,;:\s]+|[,;:\s]+$/g, '');
  // A story that is only a quote reads no headline from it (the name stands in).
  return out.split(' ').length >= 3 || /["“]/.test(String(text || '')) ? out : clean(text);
}
function codeHeadline(text, story, read, { fallback = '', all = false, long = false, turnMax = 0 } = {}) {
  const maxWords = long ? 14 : 10;
  text = unquote(text);
  // gen5: an introductory phrase is not the headline ("In a wild double-overtime thriller that
  // nobody ... will forget, the Indiana Fever edge the Sun" -> "The Indiana Fever edge the Sun").
  const intro = String(text || '').match(/^(?:In|After|With|Despite|Behind|On|At|During|Following|Before|Amid|For)\b[^,]{5,110},\s+(.+)$/);
  if (intro && intro[1].split(' ').length >= 4) text = intro[1].charAt(0).toUpperCase() + intro[1].slice(1);
  if (!text) return all ? [...new Set([fallback, story?.people?.[0], story?.subject].filter(Boolean))] : (fallback || story?.people?.[0] || story?.subject || '');
  const source = clean(story?.text || read.brief);
  const grounded = new Set(read.facts.flatMap(f => digitsIn(f.text)).concat(digitsIn(read.headline)));
  const chopped = h => {
    // gen-type: the text after the cut, read from the story as written (the
    // headline's own words; the unquoted reading first, then the source).
    // Both: the story as written and the reading it was cut from (a number may
    // have been taken out of the reading: "goes over | 1000+ yards").
    const rests = [restAfter(source, h), restAfter(clean(text), h)].filter(r => r != null);
    // gen-type: a cut must end at a sentence or clause break. A capitalised
    // name, a quote or a word that carries on the clause is a cut mid-sentence.
    // A number after the cut is judged by the number rules below ("the Bills beat
    // the Chiefs | 30-21" is whole; "threw | for 409" is not).
    if (rests.some(r => !/^\s*[$#]?\d/.test(r) && cutCarriesOn(r))) return true;
    const after = (rests[0] || '').slice(0, 16);
    // Chopped: the number was the object ("threw | for 409", "agrees | to a 15-year",
    // "signs | a $450M"), not an adjunct ("the DP World Tour | in the 2027 season").
    const last = (h.split(' ').pop() || '').toLowerCase();
    const num = '(?:\\$|No\\.\\s?\\d|#\\d|\\d[\\d,.]*(?![\\d,.]|st\\b|nd\\b|rd\\b|th\\b))';
    // Cut mid-phrase: the next word carries on the clause ("1,500 | students").
    const carriesOn = /^\s+[a-z]/.test(after) && !/^\s+(?:and|or|but|with|as|after|before|behind|from|by|for|while|who|which|following|despite|since|during|than|on|in|at|to|into|over|against|vs\.?|says|said)\b/.test(after);
    return carriesOn || /^\d+-[a-z]+,?$/i.test(h.split(' ').pop() || '')
      || new RegExp(`^[,;]?\\s*(?:(?:for|of|to)\\s+(?:(?:a|an|the|his|her|their)\\s+)?|in\\s+)${num}`, 'i').test(after)
      || ((NUM_VERBS.test(last) || /^[a-z]+(?:ing|ed)$/.test(h.split(' ').pop() || '')) && new RegExp(`^\\s*(?:(?:a|an|the|his|her|their)\\s+)?${num}`, 'i').test(after))
      || WEAK_TAIL.test(last) || /^(?:most|least|more|less|fewer|best|worst)$/.test(last)
      // "... host No. 1 | Georgia": a number that leads into a name was cut from it.
      || (/^#?\d/.test(last) && /^\s+[A-Z]/.test(after))
      // "Josh Allen goes over | 1000+ yards": the number was what the last word pointed at.
      || (/^(?:over|past|beyond|under|nearly|almost|about|around|top|tops|hit|hits|reach|reaches|passes|surpasses|eclipses)$/.test(last) && new RegExp(`^\\s*${num}`, 'i').test(after));
  };
  // gen-type: no fixed word-count slice. A reading longer than its cap is not
  // an option ('' is dropped); a cut before a stray number stays only when
  // chopped() finds it ends at a clause break.
  const tidy = (h, cap = maxWords) => {
    let words = clean(h).replace(/[“”"]/g, '').replace(/[.;:,]+$/, '').split(' ').filter(Boolean);
    // Cut before a number that is not a fact (the ES gate would drop the design).
    const stray = words.findIndex(w => digitsIn(w).some(d => !grounded.has(d)));
    if (stray >= 0) words = words.slice(0, stray);
    while (words.length > 1 && WEAK_TAIL.test(words[words.length - 1].replace(/[.,;:]+$/, ''))) words.pop();
    if (words.length > cap) return '';
    return words.join(' ').replace(/[,;:]+$/, '');
  };
  const options = [];
  const whole = tidy(text);
  const flat = clean(text);
  if (flat.split(' ').length <= maxWords) options.push(whole);
  // Clauses accumulate with their own punctuation: "Rob Manfred: MLB owners
  // won't compromise" keeps its colon (gen4: it used to read as one run-on).
  // gen5 (owner: "LIV GOLF PAID PLAYERS MILLIONS" dropped the suppliers): a
  // cut never drops the point of the story; while the rest still carries a
  // turn (unpaid, not, despite, bankrupt, fired...), the next clause stays.
  const accs = [];
  const breaks = new RegExp(CLAUSE_BREAK.source, 'gi');
  let m;
  while ((m = breaks.exec(flat))) {
    if (!m[0].length) { breaks.lastIndex += 1; continue; }
    const acc = flat.slice(0, m.index);
    if (acc.split(' ').length >= 3) accs.push({ text: acc });
  }
  // The clause right after each cut (the next cut, or the end).
  accs.forEach((a, i) => { a.next = (accs[i + 1] ? accs[i + 1].text : flat).slice(a.text.length); });
  // A cover cut says a whole thing: 5+ words ("The Lakers trade" is not a headline).
  const minCut = long ? 5 : 4;
  const fitsCut = a => a.text.split(' ').length <= maxWords && a.text.split(' ').length >= minCut;
  const firstPoint = accs.find(a => fitsCut(a) && !TURN.test(a.next));
  const turnLost = !firstPoint && accs.some(a => TURN.test(a.next));
  const nWords = flat.split(' ').length;
  // The whole story first when every cut would lose its turn (up to 14 words).
  // Older looks set 1-3 short lines: they keep their 10-word limit (turnMax).
  const turnCap = turnMax || (long ? 16 : 14);
  if (turnLost && nWords <= turnCap && !options.includes(whole)) options.unshift(tidy(flat, turnCap));
  const lead = firstPoint || (nWords <= maxWords ? null : accs.filter(fitsCut).pop());
  // A long story reads better cut at its first complete point (board covers run 4-9 words).
  if (firstPoint && nWords > 9 && !turnLost) options.unshift(tidy(firstPoint.text));
  else if (lead) options.push(tidy(lead.text));
  if (all) accs.filter(fitsCut).forEach(a => options.push(tidy(a.text)));
  // gen5: "LIV Golf: UK suppliers went unpaid" (the subject + the turn clause),
  // a second reading that keeps the point when the whole story is used once.
  if (all && accs.length) {
    const last = accs[accs.length - 1];
    const tail = clean(flat.slice(last.text.length)).replace(/^[,;:]\s*/, '').replace(/^(?:as|while|but|yet|whereas|and|after|before)\s+/i, '');
    const subject = (story?.people?.[0] || story?.subject || properNames(flat)[0] || '').trim();
    // gen-type: never a tail that starts on a pronoun ("SERENA WILLIAMS: HER SEMIFINAL LOSS" was Sabalenka's loss).
    if (subject && TURN.test(tail) && tail.split(' ').length >= 3 && !/^(?:in|on|at|for|to|with|by|of|from|over|into|after|before|her|his|their|its|she|he|they|it|him|them)\b/i.test(tail) && !squash(tail).includes(squash(subject).trim())) options.push(tidy(`${subject}: ${tail}`, 12));
    // The second clause as its own headline when it has its own subject ("No. 3 Texas host No. 1 Georgia on Saturday").
    accs.forEach(a => {
      const rest = clean(flat.slice(a.text.length)).replace(/^[,;:]\s*/, '');
      if (!/^(?:as|while|but|whereas|and)\s+/i.test(rest)) return;
      const own = rest.replace(/^(?:as|while|but|whereas|and)\s+/i, '');
      // Only a clause that names someone the story is about ("UK suppliers went unpaid" alone loses LIV Golf).
      const named = [...(read.people || []), ...(read.teams || []).flatMap(t => [t.name, t.full])].filter(Boolean).some(n => own.includes(n));
      if (named && /^(?:[A-Z]|No\.|#?\d)/.test(own) && own.split(' ').length >= 4 && own.split(' ').length <= maxWords) options.push(tidy(own));
    });
  }
  if (!options.length || options[options.length - 1] === whole) {
    if (nWords >= 3) options.push(tidy(flat));
  }
  options.push(whole);
  const good = options.filter(h => h && h.split(' ').length >= 2 && !chopped(h));
  if (all) return [...new Set([...good, fallback, story?.people?.[0], story?.subject].filter(Boolean))];
  if (good.length) return good[0];
  // gen-type: nothing reads whole: the subject (the director / AI rewrite
  // replaces it later), never a truncated sentence.
  return fallback || story?.people?.[0] || story?.subject || '';
}

// The kicker: team (or subject) and sport, never the headline again (a
// headline that fell back to the name gets the team or sport alone).
// gen4 (owner: "no sport tag on designs"): code plans carry no kicker at all.
// The ES board has no "MLB" / "CHIEFS · NFL" tags; its boxes say something
// ("RECORD ALERT!", "MVP CALLING?"). Kept as a function for callers.
// The one label a code plan may set: the person's name when the headline does
// not say who it is about (a name tag, as on the board; never a sport or team).
function kickerFor(read, story, team, headline = '') {
  const person = story?.people?.[0] || '';
  if (!person) return '';
  const surname = person.split(' ').pop();
  return squash(headline).includes(` ${squash(surname).trim()} `) ? '' : person.toUpperCase();
}
// A director's kicker survives only when it says something: sport, league,
// team and person names (alone or joined with " · ") are tags, not kickers.
function editorialKicker(raw, read) {
  const names = new Set([read.sport, ...read.teams.flatMap(t => [t.name, t.full]), ...read.people, ...read.people.map(p => p.split(' ').pop())].filter(Boolean).map(n => squash(n)));
  const parts = clean(raw).split(/\s*[·|•\/]\s*/).map(clean).filter(Boolean);
  const kept = parts.filter(part => !names.has(squash(part)) && !/^(?:nfl|nba|mlb|nhl|wnba|mls|pga|lpga|liv|liv golf|atp|wta|f1|formula 1|nascar|ufc|ncaa|cfb|cbb|golf|tennis|soccer|football|basketball|baseball|hockey)(?:\s+tour)?$/i.test(part));
  const text = kept.join(' · ');
  return text.split(' ').length >= 2 || /[!?]$/.test(text) ? cut(text, 40) : '';
}

function directionSkeleton(read, story, archetype, assets, used) {
  const facts = read.facts.filter(f => f.story === story.id);
  const hero = heroFact(facts, archetype);
  const team = read.teams.find(t => story.teams?.includes(t.id));
  const person = story.people?.[0] || '';
  // gen5: an unused photo first; the relaxed pass may repeat one only when the person has no other.
  // gen-set: a person with no ES photo (a newcomer) gets the team's photos rather than a type-only poster.
  const pool = (assets.photos?.[person]?.length ? assets.photos[person] : null) || (team ? assets.photos?.[team.name] : null) || [];
  const fresh = pool.filter(p => !used.photos.has(photoKey(p.src)));
  const photos = fresh.length || !used.repeatOk ? fresh : pool;
  const art = assets.art?.[story.id] || null;
  const scoreFact = facts.find(f => f.kind === 'score');
  let text = archetype === 'scoreboard' && scoreFact ? clean(story.text.replace(scoreFact.text, '').replace(/\s+(?:at|to)\s+\d{1,2}-\d{1,2}$/, ''))
    : stripNumber(story.text, ['prize-poster', 'big-number', 'unit-grid', 'hero-number', 'record-badge'].includes(archetype) ? hero : null);
  // The brief's own headline, once per set, on a cover-family design about its first story.
  // gen-edit: locked copy (read.locked) is put on every design at the end of the plan (lockCopy).
  const useHeadline = Boolean(read.headline && !used.headline && story.id === (read.stories[0]?.id || 's1') && ['cover', 'lifestyle'].includes(familyOf(archetype)));
  if (useHeadline) text = read.headline;
  const long = ['cover', 'extra', 'lifestyle'].includes(familyOf(archetype)) && !['stat-sheet', 'scoreboard', 'split-versus', 'versus-split'].includes(archetype);
  let headline = useHeadline ? text : codeHeadline(text, story, read, { fallback: story.people?.[0] || team?.name || '', long, turnMax: tierOf(archetype) === 1 ? 0 : 10 });
  // A vague ask with no research behind it: the subject's name, never the request.
  if (echoesInstruction(headline, read)) headline = story.people?.[0] || team?.name || read.people?.[0] || '';
  return lookExtras({
    usedHeadline: useHeadline,
    story: story.id,
    archetype,
    name: '',
    kicker: kickerFor(read, story, team, headline),
    headline,
    highlight: [],
    numberFact: hero?.id || '',
    label: hero?.label || '',
    factIds: facts.map(f => f.id),
    person,
    photo: photos[0] || null,
    // Supporting images (strips, collages): fresh ones first; the relaxed pass may fill with used ones.
    photos: [...photos.slice(1), ...(used.repeatOk ? pool.filter(p => !photos.includes(p)) : [])].slice(0, 3),
    cutout: person && assets.cutouts?.[photos[0]?.src] && !['crowd', 'venue', 'object'].includes(String(photos[0]?.kind || '')) ? { src: assets.cutouts[photos[0].src] } : null,
    art,
    palette: '',
    note: '',
  }, read, assets, used);
}

// gen-variety: what the new looks need beyond the skeleton. versus-duo: the
// other named person's photo as the second side (photos[0], labelled with
// their name); reaction-card: a short quoted word or phrase from the story
// ("'nothing'"), as written. Never invents either: no second person with an
// ES photo, or no quoted words, and the look does not fit.
const QUOTED_WORDS = /(?:^|[\s(:])['"“‘]([^'"”’]{2,28})['"”’](?=[\s.,!?:;)]|$)/;
function lookExtras(dir, read, assets = {}, used = {}) {
  if (!dir) return dir;
  const story = read.stories.find(s => s.id === dir.story) || read.stories[0] || {};
  if (dir.archetype === 'versus-duo') {
    const me = dir.photo?.person || dir.person || '';
    const taken = used?.photos instanceof Set ? used.photos : new Set();
    const other = [...(story.people || []), ...(read.people || [])].find(p => p && p !== me && (assets.photos?.[p] || []).length);
    const list = other ? assets.photos[other] : [];
    const pick = list.find(p => !taken.has(photoKey(p.src))) || list[0];
    dir.photos = pick ? [{ ...pick, person: other, label: other }] : [];
  }
  if (dir.archetype === 'reaction-card') {
    const m = clean(story.text || '').match(QUOTED_WORDS);
    if (m && m[1].split(' ').length <= 4 && /[a-z]/i.test(m[1])) dir.reaction = clean(m[1]);
  }
  return dir;
}

// The hero number: the most meaningful stat of a story (weight 3+), never a
// year, a date or a coverage count. Unit grids want a countable 8-200.
function heroFact(facts = [], archetype = '') {
  const order = { money: 0, record: 1, ratio: 2, ordinal: 3, count: 4, pct: 5, rank: 6 };
  const list = facts.filter(f => isStat(f, 3) && f.kind in order)
    .sort((a, b) => (b.weight - a.weight) || (order[a.kind] - order[b.kind]));
  if (archetype === 'unit-grid') {
    const unit = list.find(f => f.kind === 'count' && Number(f.value.replace(/,/g, '')) >= 8 && Number(f.value.replace(/,/g, '')) <= 200);
    if (unit) return unit;
  }
  return list[0] || null;
}

const VERSUS_CUE = /\b(?:vs\.?|versus|compared (?:to|with)|than|against|rivalry|beef|feud|clash(?:es|ed)?|outdid|outplayed|head[- ]to[- ]head)\b/i;
function storyKinds(read, story) {
  const kinds = read.facts.filter(f => f.story === story.id && isStat(f, 2)).map(f => f.kind);
  // A pasted ranking: the ES listicle (ranked table) leads.
  if (read.ranking && story.id === (read.stories[0]?.id || 's1')) kinds.unshift('list');
  // gen5: three or more real stats: the board's stat column (13 / 9 / 4) leads.
  if (read.facts.filter(f => f.story === story.id && isStat(f, 2) && ['count', 'pct', 'ratio'].includes(f.kind)).length >= 3) kinds.unshift('multi');
  if (read.quotes.some(q => q.story === story.id)) kinds.push('quote');
  if (story.people?.length) kinds.push('person');
  // gen-variety: two named people set against each other open the versus looks.
  if ((story.people || []).length >= 2 && VERSUS_CUE.test(story.text || '')) kinds.unshift('versus');
  if (!kinds.length) kinds.push('none');
  return [...new Set(kinds)];
}

// gen4: what a senior ES designer reaches for first. Tier 1 are the ES-board
// looks (cut-out stat posts, covers with highlight boxes, quotes on portraits,
// light data cards); tier 3 are type-only or art-led posters that read as
// templates next to the board. From the real-photo audit of every archetype
// (scratchpad gen-v4-out/quality/catalog-*).
// gen5 (owner: "if these designs are what we are making then I am unsure what
// we are doing"): tier 1 are the looks rebuilt from the board's measurements
// (stats post, cover image, quote, bar graph, listicle, team post); tier 2 are
// older looks that hold up; everything else (trading card, collage strip,
// film strip, posters) is tier 3 and only fills a set nothing else can.
const TIER = {
  'stat-stack': 1, 'record-alert': 1, 'stat-column': 1, 'cover-boxes': 1, 'frame-break': 1, 'name-stack': 1, 'team-post': 1,
  'quote-boxes': 1, 'quote-card': 1, 'quote-duo': 1, 'bar-race': 1, 'ranked-table': 1, 'headshot-grid': 1,
  scoreboard: 2, 'split-panel': 2, 'light-stat': 2, 'editorial-feature': 2, 'hero-number': 2, 'magazine-cover': 2, 'stat-sheet': 2,
  'pill-stack': 2, 'lower-third': 2, 'duotone-hero': 2, 'versus-split': 2, 'split-versus': 2, 'stat-bars': 2, 'post-card': 2,
  // gen-variety (2026-12-01): ES-board looks for stories with no stat or quote, and a two-person versus.
  'magazine-split': 2, 'photo-collage': 2, 'photo-diptych': 2, 'reaction-card': 2, 'versus-duo': 2,
};
const tierOf = id => TIER[id] || 3;

// ─── Variety (owner: "rotate the strong looks") ───────────────────────────
// A run carries read.variety = { seed, recent: Set of archetypes, tones: [] }:
// what this person was just shown (last ~3 runs / 12 looks) and a seed (the
// run id / the page's nonce). With a seed, ties between strong looks resolve
// in a seeded order and a recently shown look ranks after every other strong
// look (never after a tier-3 one). No seed: the old fixed order (QA fixtures,
// internal re-calls).
const seedHash = value => {
  let h = 2166136261;
  for (const ch of String(value || '')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
// A stable number in [0, 1) per (seed, key): the same seed gives the same order.
const seededRank = (seed, key) => {
  let t = (seedHash(`${seed}|${key}`) + 0x6D2B79F5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const STRONG_LOOKS = () => Object.keys(TIER).filter(id => COMPOSE.BY_ID?.[id]);
// Validates the history sent by the page / read from the events table:
// [{ archetype, tone }] or ['archetype'], known ids only, at most 12 looks.
function normalizeRecent(list) {
  const out = [];
  (Array.isArray(list) ? list : []).slice(0, 24).forEach(item => {
    const archetype = String(typeof item === 'string' ? item : item?.archetype || '').trim().toLowerCase();
    const tone = String(typeof item === 'string' ? '' : item?.tone || '').trim().toLowerCase();
    if (!COMPOSE.BY_ID?.[archetype] || out.length >= 12) return;
    out.push({ archetype, tone: TONES.includes(tone) ? tone : '' });
  });
  return out;
}
// gen-variety (2026-12-01): runs = the person's last runs, newest first, each
// [{ archetype, tone, photo, variant, palette, box }] (server history per
// person and story, _direction-memory.js historyFor; else the page's own list
// cut into runs). story = the same story's runs (photo / crop / palette / box
// memory). exclude = the looks of the last run(s) that this run must not show
// again; set by plan() once it knows how many looks fit (setExclusion).
const normalizeRun = run => (Array.isArray(run) ? run : []).slice(0, 8).map(l => {
  const [look] = normalizeRecent([l]);
  if (!look) return null;
  const str = (v, n) => String(v ?? '').slice(0, n);
  return { ...look, photo: str(l?.photo, 200), variant: Number.isInteger(l?.variant) ? l.variant : -1, palette: str(l?.palette, 40), box: str(l?.box, 40) };
}).filter(Boolean);
function varietyFor({ seed = '', recent = [], runs = [], story = [] } = {}) {
  const cleanRuns = (Array.isArray(runs) ? runs : []).slice(0, 3).map(normalizeRun).filter(r => r.length);
  // No run boundaries (the page's flat list): its first look group of 4 is the last run.
  const flat = normalizeRecent(recent);
  const lastRuns = cleanRuns.length ? cleanRuns : flat.length ? [flat.slice(0, 4), flat.slice(4, 8), flat.slice(8, 12)].filter(r => r.length) : [];
  const looks = cleanRuns.length ? normalizeRecent([...cleanRuns.flat(), ...flat]) : flat;
  const storyRuns = (Array.isArray(story) ? story : []).slice(0, 3).map(normalizeRun).filter(r => r.length);
  // Newest first: the first 4 looks are (about) the last run.
  return {
    seed: String(seed || '').slice(0, 80), recent: new Set(looks.map(l => l.archetype)), lastTones: (lastRuns[0] || looks.slice(0, 4)).map(l => l.tone).filter(Boolean), looks,
    runs: lastRuns, story: storyRuns, exclude: new Set(),
    // The same story's last photos / variants / palettes (vary inside a look).
    usedPhotos: new Set((storyRuns[0] || []).map(l => l.photo).filter(Boolean)),
    olderPhotos: new Set(storyRuns.slice(1).flat().map(l => l.photo).filter(Boolean)),
  };
}
const varietyOf = read => (read && read.variety && read.variety.seed ? read.variety : null);
const excluded = (read, id) => Boolean(varietyOf(read)?.exclude?.has(id));
// A list of archetype ids in variety order: strong (tier 1-2) before tier 3,
// not shown last run (gen-variety: a hard exclusion; the passes that use this
// order skip them first, so they only come back when nothing else fits), not-just-shown
// before just-shown, then the seed's shuffle. Unchanged without a seed.
function lookOrder(read, ids = []) {
  const v = varietyOf(read);
  if (!v) return ids;
  return ids.map((id, i) => ({ id, i, key: [tierOf(id) <= 2 ? 0 : 1, v.exclude.has(id) ? 1 : 0, v.recent.has(id) ? 1 : 0, seededRank(v.seed, id)] }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2] || a.key[3] - b.key[3] || a.i - b.i)
    .map(x => x.id);
}

// gen-variety: variety by LAYOUT STRUCTURE, not the strict ES family (owner:
// "same 4 templates every time"). A look's structure is where its photo sits
// (full bleed, a half, a band, several, a cut-out, none) and where its
// headline sits (top / middle / bottom), measured once from a sample build.
// Two covers with different structures (cover-boxes against split-panel) are
// a varied set; two photo-top / headline-bottom looks are not.
let STRUCT_CACHE = null;
function structureOf(id) {
  if (!STRUCT_CACHE) STRUCT_CACHE = new Map();
  if (STRUCT_CACHE.has(id)) return STRUCT_CACHE.get(id);
  const sample = {
    headline: "Sample player makes 'history' in a night to remember", name: 'Sample Player', kicker: '', body: '',
    number: { value: '30', label: 'POINTS', factId: 'f1' }, numbers: [{ value: '30', display: '30', label: 'POINTS', factId: 'f1' }, { value: '9', display: '9', label: 'ASSISTS', factId: 'f2' }, { value: '12', display: '12', label: 'REBOUNDS', factId: 'f3' }],
    photo: { src: 'p.jpg' }, photos: [{ src: 'p2.jpg', person: 'Other Player', label: 'Other Player' }, { src: 'p3.jpg' }], cutout: { src: 'c.png', fromPhoto: 'p.jpg' }, cutouts: [{ src: 'c.png', fromPhoto: 'p.jpg' }],
    quote: { text: 'We have to be better.', by: 'Sample Player' }, record: { value: '12-2', label: 'RECORD' }, score: { a: { name: 'A', value: '30' }, b: { name: 'B', value: '21' } },
    rows: [{ rank: 1, name: 'A', value: '30' }, { rank: 2, name: 'B', value: '20' }, { rank: 3, name: 'C', value: '10' }], facts: [],
  };
  let key = 'other';
  try {
    const sc = COMPOSE.build(id, sample, 0);
    const W = sc.size.w; const H = sc.size.h;
    // A blurred own-photo field behind a cut-out is a backdrop, not the photo.
    const imgs = (sc.layers || []).filter(l => (l.type === 'photo' && l.role !== 'art' && !String(l.src || '').startsWith('proc:') && (l.fx?.opacity ?? 1) >= 0.45 && !((l.blur || 0) >= 8)) || l.type === 'cutout')
      .map(l => ({ cut: l.type === 'cutout', x: l.breakout?.frame?.x ?? l.x ?? 0, y: l.breakout?.frame?.y ?? l.y ?? 0, w: l.breakout?.frame?.w ?? l.w ?? 0, h: l.breakout?.frame?.h ?? l.h ?? 0 }))
      .map(b => ({ ...b, a: (b.w * b.h) / (W * H) }));
    const big = imgs.filter(b => b.a >= 0.1);
    const main = [...imgs].sort((a, b) => b.a - a.a)[0];
    let photo = 'none';
    if (big.filter(b => !b.cut).length >= 2) photo = `multi${Math.min(3, big.filter(b => !b.cut).length)}`;
    else if (main && main.a >= 0.8) photo = main.cut ? 'cut' : 'full';
    else if (main) {
      const cx = (main.x + main.w / 2) / W; const cy = (main.y + main.h / 2) / H;
      photo = main.w >= W * 0.75 ? (cy < 0.5 ? 'top' : 'bottom') : main.h >= H * 0.75 ? (cx < 0.5 ? 'left' : 'right') : main.cut ? 'cut' : 'inset';
    }
    const head = (sc.layers || []).find(l => ['headline', 'quote'].includes(l.role) && (l.type === 'text' || l.type === 'pill'))
      || (sc.layers || []).find(l => l.type === 'number');
    const hy = head ? ((head.y || 0) + (head.h || 0) / 2) / H : 0.5;
    // The focal extras: a cut-out over the field, a big number (stat posts).
    const cut = (sc.layers || []).some(l => l.type === 'cutout') && photo !== 'cut' ? '+cut' : '';
    const num = (sc.layers || []).some(l => l.type === 'number' && (l.h || 0) >= H * 0.12) ? '+num' : '';
    key = `${photo}${cut}${num}/${hy < 0.4 ? 'top' : hy > 0.6 ? 'bottom' : 'mid'}`;
  } catch (error) { key = `own:${id}`; }
  STRUCT_CACHE.set(id, key);
  return key;
}

// gen-variety: which looks this run may not show again. The last run's looks
// are excluded whenever at least `want` other strong looks fit this brief;
// the run before it too while that still leaves `want` (so three runs in a row
// share at most one look when the catalogue allows). Fewer fit: the soft
// recency order only.
// fittingLooks: every strong look that fits the brief; .typeOnly = the ones
// that show no photo while the named person has ES photos (a set takes one).
// gen-final: { all: true } counts every look in the catalogue, not only the strong ones.
function fittingLooks(read, assets = {}, { all = false } = {}) {
  const ids = new Set();
  const typeOnlyIds = new Set();
  const stories = read.stories.length ? read.stories : [{ id: 's1', text: read.brief, facts: [], people: [], teams: [] }];
  const named = namedPhotos(read, assets);
  const catalogue = all ? (COMPOSE.ARCHETYPES || []).map(a => a.id) : STRONG_LOOKS();
  stories.forEach(story => catalogue.forEach(id => {
    if (ids.has(id)) return;
    try {
      const dir = directionSkeleton(read, story, id, assets, { archetypes: new Set(), focal: new Map(), photos: new Set(), families: new Map(), headline: false, repeatOk: true });
      const input = inputsFor(dir, read, assets);
      if (!COMPOSE.fits(id, input)) return;
      if (named && !usesPhoto(sceneOf(dir, read, assets))) typeOnlyIds.add(id);
      ids.add(id);
    } catch (error) { /* not this brief */ }
  }));
  ids.typeOnly = typeOnlyIds;
  return ids;
}
// gen-variety: the story a run is about (its people, then its key words), so
// history is kept per person AND story: the same brief run again shows other
// photos, crops and palettes even when a look has to repeat.
function storyKeyOf(read = {}) {
  const people = [...new Set(read.people || [])].map(p => squash(p).trim()).sort();
  const first = read.stories?.[0]?.text || read.brief || '';
  const names = new Set(people.flatMap(p => p.split(' ')));
  const terms = keyTerms(first).filter(t => !names.has(t)).slice(0, 6).sort();
  return `s${seedHash([...people, '|', ...terms].join(' ')).toString(36)}`;
}
// gen-variety: each person's photos with the ones this story just showed last,
// the ones from older runs next (the asset service's quality order inside each
// band), so a repeat run opens on another photo.
function varyPhotos(read, assets = {}) {
  const v = varietyOf(read);
  if (!v || (!v.usedPhotos.size && !v.olderPhotos.size)) return;
  Object.keys(assets.photos || {}).forEach(person => {
    const list = assets.photos[person];
    if (!Array.isArray(list) || list.length < 2) return;
    // Uses in the last run (the lead design's photo counts double), then older runs, then the seed.
    const lead = (v.story[0] || [])[0]?.photo || '';
    const uses = p => (v.story[0] || []).filter(l => l.photo === photoKey(p.src)).length + (lead === photoKey(p.src) ? 1 : 0);
    const older = p => v.story.slice(1).flat().filter(l => l.photo === photoKey(p.src)).length;
    assets.photos[person] = list.map((p, i) => ({ p, i, key: [uses(p), older(p), seededRank(v.seed, `photo|${photoKey(p.src)}`)] }))
      .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2] || a.i - b.i).map(x => x.p);
  });
}
// The lead variant this story last showed for a look (-1 when none).
function lastVariant(read, archetype) {
  const v = varietyOf(read);
  for (const run of v?.story || []) {
    const hit = run.find(l => l.archetype === archetype && l.variant >= 0);
    if (hit) return hit.variant;
  }
  return -1;
}
// What a design showed, for the next run's history: the look, its tone, the
// photo, the lead variant (crop / box cascade / inset side), the palette and
// the headline box layout.
function shownLook(d) {
  const sc = d.candidates?.[0] || {};
  const head = (sc.layers || []).find(l => l.role === 'headline' && (l.type === 'text' || l.type === 'pill'));
  const box = head ? [head.align || '', head.valign || '', head.box ? (head.box.cascade ? 'cascade' : head.box.stagger ? 'stagger' : 'flush') : 'type'].join('/') : '';
  return { archetype: d.archetype, tone: d.tone || '', photo: d.photo?.src ? photoKey(d.photo.src).slice(0, 200) : '', variant: Number.isInteger(sc.variant) ? sc.variant : -1, palette: `${sc.tone || d.tone || ''}:${String(sc.palette?.name || d.palette || '').slice(0, 24)}`, box };
}
function setExclusion(read, assets = {}, want = 4) {
  const v = varietyOf(read);
  if (!v || !v.runs.length) return v ? v.exclude : new Set();
  const fit = fittingLooks(read, assets);
  const out = new Set();
  // Looks left after an exclusion: photo-led ones, plus at most one type-only (the set rule).
  const left = next => [...fit].filter(id => !next.has(id) && !fit.typeOnly.has(id)).length + Math.min(1, [...fit.typeOnly].filter(id => !next.has(id)).length);
  for (const run of v.runs.slice(0, 2)) {
    const next = new Set([...out, ...run.map(l => l.archetype)]);
    if (left(next) < want) break;
    next.forEach(id => out.add(id));
  }
  v.exclude = out;
  v.fitting = fit.size;
  return out;
}
// The learning hook's options for a variety run: the recency penalty beats a
// prefer lesson (_creative-memory.js caps it), and tier 3 stays last.
const varietyRank = read => {
  const v = varietyOf(read);
  return v ? { recent: v.recent, groupOf: d => (tierOf(d?.archetype) <= 2 ? 0 : 1) } : {};
};
// Archetypes that show the person when the input has their photo / cut-out
// (built once from a full sample input; no AI, no network).
let SHOWS_CACHE = null;
const showsPerson = () => SHOWS_CACHE || (SHOWS_CACHE = (() => {
  const sample = {
    headline: 'Sample player makes history tonight', name: 'Sample Player', kicker: '', body: '',
    number: { value: '30', label: 'POINTS', factId: 'f1' }, numbers: [{ value: '30', display: '30', label: 'POINTS', factId: 'f1' }, { value: '9', display: '9', label: 'ASSISTS', factId: 'f2' }, { value: '12', display: '12', label: 'REBOUNDS', factId: 'f3' }],
    photo: { src: 'p.jpg' }, photos: [{ src: 'p2.jpg', person: 'Other Player', label: 'Other Player' }, { src: 'p3.jpg' }], cutout: { src: 'c.png', fromPhoto: 'p.jpg' }, cutouts: [{ src: 'c.png', fromPhoto: 'p.jpg' }],
    quote: { text: 'We have to be better.', by: 'Sample Player' }, record: { value: '12-2', label: 'RECORD' }, score: { a: { name: 'A', value: '30' }, b: { name: 'B', value: '21' } },
    reaction: 'Nothing', facts: [],
  };
  const out = new Set();
  (COMPOSE.ARCHETYPES || []).forEach(a => {
    try { if (usesPhoto(COMPOSE.build(a.id, sample, 0))) out.add(a.id); } catch (error) { /* needs inputs the sample lacks */ }
  });
  return out;
})());
// A story's queue, best first: designs that show the named person (when ES
// has their photos) before type-only ones, then by tier, then the story kind's
// own priority order. Every fitting archetype is in the queue, so the count
// can always be filled.
function rankArchetypes(read, story, assets, preferred = []) {
  const person = story.people?.[0] || '';
  const hasPhotos = Boolean(person && (assets.photos?.[person] || []).length);
  const pool = [...new Set([...preferred, ...(COMPOSE.ARCHETYPES || []).map(a => a.id)])];
  const at = id => { const i = preferred.indexOf(id); return i < 0 ? 99 : i; };
  const v = varietyOf(read);
  // Variety: strong looks first, then the ones this person was NOT just shown,
  // then the story kind's own picks, then tier, then the seed's shuffle (the
  // kind's fixed order no longer decides which strong look leads).
  if (v) {
    return pool.map((id, i) => ({ id, i, key: [v.exclude.has(id) ? 1 : 0, hasPhotos && !showsPerson().has(id) ? 1 : 0, tierOf(id) <= 2 ? 0 : 1, v.recent.has(id) ? 1 : 0, at(id) < 99 ? 0 : 1, tierOf(id), seededRank(v.seed, id), i] }))
      .sort((a, b) => a.key.reduce((d, k, j) => d || k - b.key[j], 0))
      .map(x => x.id);
  }
  // The story kind's own picks lead when they are good (tier 1-2): a quote
  // story gets a quote look before a generic cover.
  return pool.map((id, i) => ({ id, i, key: [hasPhotos && !showsPerson().has(id) ? 1 : 0, at(id) < 99 && tierOf(id) <= 2 ? 0 : 1, tierOf(id), at(id), i] }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2] || a.key[3] - b.key[3] || a.key[4] - b.key[4])
    .map(x => x.id);
}

function planDeterministic(read, assets = {}, { want = 4 } = {}) {
  const stories = read.stories.length ? read.stories : [{ id: 's1', text: read.brief, facts: [], people: [], teams: [] }];
  // Two stories with numbers: one split screen that holds both.
  const withNumbers = stories.filter(s => read.facts.some(f => f.story === s.id && ['money', 'count', 'pct'].includes(f.kind) && isStat(f, 3)));
  let used;
  let out;
  // gen4-learning: looks the team keeps shipping for this sport pass the tier filter.
  let liked = new Set();
  try { liked = MEMORY.preferredArchetypes?.(read.sport) || liked; } catch (error) { liked = new Set(); }
  // Variety runs: tier 3 only in the relaxed passes, liked or not (owner:
  // weaker looks only when nothing stronger fits).
  if (varietyOf(read)) liked = new Set();
  // Pass 1: one design per ES family (stats, cover, quote, grid...); pass 2
  // allows a second of a family only when the brief cannot fill the set otherwise.
  const run = (cap, keep = [], relax = false, anyLook = false) => {
    used = { archetypes: new Set(keep.map(d => d.archetype)), focal: new Map(), photos: new Set(keep.filter(d => d.photo).map(d => photoKey(d.photo.src))), families: new Map(), structures: new Set(keep.map(d => structureOf(d.archetype))), headline: keep.some(d => d.usedHeadline) };
    keep.forEach(d => {
      const focal = COMPOSE.BY_ID[d.archetype]?.focal;
      used.focal.set(focal, (used.focal.get(focal) || 0) + 1);
      used.families.set(familyOf(d.archetype), (used.families.get(familyOf(d.archetype)) || 0) + 1);
    });
    out = [...keep];
    const tryAdd = (story, archetype, extra = {}) => {
      if (out.length >= want || used.archetypes.has(archetype) || !COMPOSE.BY_ID[archetype]) return false;
      const family = familyOf(archetype);
      if ((used.families.get(family) || 0) >= cap) return false;
      // gen4: the strict passes use the board-grade looks only (tier 1-2);
      // template-like posters (tier 3) only fill a set that cannot be filled.
      if (!relax && tierOf(archetype) > 2 && !liked.has(archetype)) return false;
      // gen-variety: last run's looks only in the last-resort pass; strict
      // passes never repeat a layout structure (photo + headline placement).
      if (!anyLook && excluded(read, archetype)) return false;
      if (!relax && used.structures.has(structureOf(archetype))) return false;
      // gen4: a named person with ES photos is shown on every design the strict
      // passes make (the board: a photo on almost every post); type-only and
      // art-led posters wait for the relaxed pass.
      // Relaxed pass (gen4: the count asked for is always honoured): photos may
      // repeat across designs and the focal cap is lifted.
      const dir = { ...directionSkeleton(read, story, archetype, assets, relax ? { ...used, repeatOk: true } : used), ...extra };
      const input = inputsFor(dir, read, assets);
      if (!COMPOSE.fits(archetype, input)) return false;
      const lead = story.people?.[0];
      if (!anyLook && lead && (assets.photos?.[lead] || []).length && !usesPhoto(sceneOf(dir, read, assets))) return false;
      if (repeatsNumber(dir, read, input)) {
        // Say it once: the numbers carry the stats, the headline the story.
        const story2 = read.stories.find(st => st.id === dir.story) || story;
        const words = codeHeadline(beforeNumbers(story2.text, read.facts.filter(f => f.story === story2.id)), story2, read, { fallback: story2.people?.[0] || story2.subject || '' });
        if (words.split(' ').length < 2) return false;
        dir.headline = words;
        if (repeatsNumber(dir, read, input) || !COMPOSE.fits(archetype, inputsFor(dir, read, assets))) return false;
      }
      const focal = COMPOSE.BY_ID[archetype].focal;
      if (!relax && (used.focal.get(focal) || 0) >= 2) return false;
      used.archetypes.add(archetype);
      used.focal.set(focal, (used.focal.get(focal) || 0) + 1);
      used.families.set(family, (used.families.get(family) || 0) + 1);
      used.structures.add(structureOf(archetype));
      if (dir.photo) used.photos.add(photoKey(dir.photo.src));
      if (dir.usedHeadline) used.headline = true;
      out.push(dir);
      return true;
    };
    // Round-robin over stories so every story gets a design.
    const queues = stories.map(story => rankArchetypes(read, story, assets, storyKinds(read, story).flatMap(kind => PRIORITY[kind] || []).concat(['typographic', 'duotone-hero', 'big-number'])));
    for (let round = 0; round < want + 2 && out.length < want; round += 1) {
      stories.forEach((story, i) => {
        if (out.length >= want) return;
        const queue = queues[i];
        while (queue.length) {
          if (tryAdd(story, queue.shift())) break;
        }
      });
      if (round === 0 && withNumbers.length >= 2 && out.length < want) {
        const sides = withNumbers.slice(0, 2).map(s => sideFor(read, s, assets, used.photos));
        // Words both stories share ("season ends") join the two names.
        const shared = keyTerms(withNumbers[0].text).filter(t => keyTerms(withNumbers[1].text).includes(t) && !sides.some(sd => squash(sd.title).includes(` ${t} `)));
        const tail = withNumbers[0].text.split(' ').filter(w => shared.includes(w.toLowerCase())).join(' ');
        tryAdd(stories[0], 'split-versus', { sides, kicker: '', headline: shortHeadline(`${sides[0].title} and ${sides[1].title}${tail ? `: ${tail}` : ''}`), factIds: read.facts.map(f => f.id) });
      }
    }
  };
  run(1);
  if (out.length < want) run(2, out);
  // Relaxed: photos may repeat, but ES families still vary first.
  [1, 2, 99].forEach(cap => { if (out.length < want) run(cap, out, true); });
  // Last resort: any composition that fits (type-only or data-only included).
  if (out.length < want) run(99, out, true, true);
  return out.map((d, i) => ({ ...d, id: `d${i + 1}`, source: 'code' }));
}

// ─── 4b. Set design: families, tones, cut-outs, fill (gen-director) ───────
// The ES Figma board's categories (file ZtArAy8Oa52pOF92FPl7Zo, node 2335:229):
//   stats     STATS POST: cut-out on team colour, a big stat stack ("25-2", "13/9/4")
//   cover     COVER IMAGE: full-bleed action photo or cut-out, giant headline + highlight box
//   quote     QUOTES: portrait + big quote, dual portrait, white quote card
//   grid      GRID: headshot grids, photo mosaics, strips
//   listicle  LISTICLE: ranked rows on a light paper table, logos
//   bar-graph BAR GRAPH: bars beside player cut-outs
//   lifestyle LIFESTYLE: editorial portrait, magazine feel
//   extra     EXTRA POSTS: tweet cards, carousel data slides, versus, scoreboards
// An archetype's own `family` (or `category`) and `tones` (gen-looks) win;
// these maps cover today's archetypes so this branch works alone.
const FAMILIES = ['stats', 'cover', 'quote', 'grid', 'listicle', 'bar-graph', 'lifestyle', 'extra'];
const FAMILY_OF = {
  'hero-number': 'stats', 'big-number': 'stats', 'prize-poster': 'stats', 'record-badge': 'stats', 'stat-tower': 'stats', 'trading-card': 'stats', 'sticker-collage': 'stats', 'swiss-grid': 'stats',
  'magazine-cover': 'cover', 'duotone-hero': 'cover', 'pill-stack': 'cover', 'lower-third': 'cover', 'type-knockout': 'cover', 'neon-night': 'cover', typographic: 'cover', 'front-page': 'lifestyle',
  'quote-portrait': 'quote', 'quote-marks': 'quote',
  'collage-strip': 'grid', 'photo-mosaic': 'grid', 'film-strip': 'grid',
  'by-the-numbers': 'listicle',
  'stat-bars': 'bar-graph', 'record-gauge': 'bar-graph', 'unit-grid': 'bar-graph',
  scoreboard: 'extra', 'versus-split': 'extra', 'split-versus': 'extra', 'ticket-stub': 'extra',
};
const familyOf = id => {
  const a = COMPOSE.BY_ID?.[id];
  const own = String(a?.family || a?.category || '').toLowerCase();
  return FAMILIES.includes(own) ? own : FAMILY_OF[id] || 'extra';
};
// Tones (shared with gen-looks: input.tone). light / paper / editorial are the
// light family; the rest are dark fields.
const TONES = ['light', 'paper', 'vivid', 'dark', 'duotone', 'editorial', 'esblue'];
const LIGHT_TONES = new Set(['light', 'paper', 'editorial']);
const isLightTone = tone => LIGHT_TONES.has(tone);
// Without gen-looks' per-archetype `tones`, light fields only go on data and
// type-led archetypes (they draw every colour from the palette's roles).
const LIGHT_OK = new Set(['by-the-numbers', 'typographic', 'big-number', 'swiss-grid', 'front-page', 'quote-marks', 'quote-portrait', 'stat-tower', 'stat-bars', 'unit-grid', 'record-gauge', 'scoreboard', 'record-badge', 'prize-poster']);
const PHOTO_FIELD = new Set(['magazine-cover', 'duotone-hero', 'lower-third', 'type-knockout', 'neon-night', 'film-strip', 'photo-mosaic', 'pill-stack']);
function tonesOf(id) {
  const own = COMPOSE.BY_ID?.[id]?.tones;
  if (Array.isArray(own) && own.length) return own.filter(t => TONES.includes(t));
  if (id === 'front-page') return ['paper', 'editorial', 'light'];
  if (PHOTO_FIELD.has(id)) return ['dark', 'duotone', 'vivid'];
  if (LIGHT_OK.has(id)) return ['light', 'paper', 'editorial', 'vivid', 'dark', 'esblue'];
  return ['dark', 'vivid', 'esblue', 'duotone'];
}
// What each ES category reaches for first (the board: stat posts vivid team
// colour, data and lists on light paper, quotes dark or white card).
const TONE_PREF = {
  stats: ['vivid', 'dark', 'esblue', 'duotone'],
  cover: ['dark', 'duotone', 'vivid'],
  quote: ['dark', 'editorial', 'light', 'esblue'],
  grid: ['light', 'paper', 'dark'],
  listicle: ['paper', 'light', 'editorial', 'esblue'],
  'bar-graph': ['light', 'paper', 'esblue', 'dark'],
  lifestyle: ['editorial', 'paper', 'light'],
  extra: ['esblue', 'light', 'dark', 'vivid'],
};
// Tones for a set: each design a tone its archetype supports, different from
// the others where it can be, and light and dark mixed (2+ designs).
// variety ({ seed, lastTones }): each family's tone order is rotated by the
// seed, and the tones the person's last run used go to the back.
function assignTones(directions = [], variety = null) {
  const used = new Map();
  const rotate = (list, key) => {
    if (!variety?.seed || list.length < 2) return list;
    const k = Math.floor(seededRank(variety.seed, `tone|${key}`) * list.length);
    return [...list.slice(k), ...list.slice(0, k)];
  };
  const last = new Set(variety?.lastTones || []);
  const freshFirst = list => (last.size ? [...list.filter(t => !last.has(t)), ...list.filter(t => last.has(t))] : list);
  directions.forEach(d => {
    const support = tonesOf(d.archetype);
    const family = familyOf(d.archetype);
    const pref = freshFirst([...(TONES.includes(d.tone) ? [d.tone] : []), ...rotate(TONE_PREF[family] || [], family), ...rotate(support, d.archetype)]).filter(t => support.includes(t));
    d.tone = pref.find(t => !used.has(t)) || pref[0] || support[0] || 'dark';
    used.set(d.tone, (used.get(d.tone) || 0) + 1);
  });
  if (directions.length < 2) return directions;
  const flipOne = wantLight => {
    // The design that wants the other side most (its family's preference), last first.
    const options = directions.map((d, i) => {
      const support = tonesOf(d.archetype).filter(t => isLightTone(t) === wantLight);
      const pref = (TONE_PREF[familyOf(d.archetype)] || []).filter(t => support.includes(t));
      const pick = pref[0] || support[0];
      const rank = pref.length ? (TONE_PREF[familyOf(d.archetype)] || []).indexOf(pick) : 9;
      return pick ? { d, pick, rank, i } : null;
    }).filter(Boolean).sort((a, b) => a.rank - b.rank || b.i - a.i);
    // Keep the cut-out-led design dark when another can flip.
    const choice = options.find(o => !o.d.cutoutLed) || options[0];
    if (choice) choice.d.tone = choice.pick;
  };
  if (!directions.some(d => isLightTone(d.tone))) flipOne(true);
  if (directions.every(d => isLightTone(d.tone))) flipOne(false);
  return directions;
}
// The palette for a tone: team colours (or ES navy / blue for esblue), on a
// light or dark field. gen-looks renders the finer tone (vivid, duotone...)
// from input.tone.
function paletteForTone(pal, tone) {
  const colors = tone === 'esblue' ? ['#033162', '#0A7DFA', '#FFFFFF'] : pal.colors;
  const name = tone === 'esblue' ? 'ES' : pal.name;
  // ES blue draws ES colours, so no team pair; every other tone keeps the brand-kit pair.
  return composePalette(tone === 'esblue' ? { colors, name } : { ...pal, colors, name }, isLightTone(tone) ? 'light' : 'dark');
}

// A scene's image use: a cut-out layer (the board's stat posts and covers), a photo.
const usesCutout = scene => (scene?.layers || []).some(l => l.type === 'cutout' && l.src);
const usesPhoto = scene => (scene?.layers || []).some(l => (l.type === 'photo' && l.role !== 'art' && !String(l.src || '').startsWith('proc:') && (l.fx?.opacity ?? 1) >= 0.45) || l.type === 'cutout' || Boolean(l.knockout?.src));

// Empty areas: the share of each canvas quadrant that carries a non-background
// layer. A quadrant under 6% reads as a hole (a 3-tile grid in a 2x2, a
// headline that stops halfway). Background, texture and grain do not count.
function emptyQuadrants(scene) {
  const W = scene?.size?.w || 1080;
  const H = scene?.size?.h || 1350;
  const boxes = (scene?.layers || []).filter(l => l.type !== 'background' && !(l.type === 'shape' && ['grain', 'texture'].includes(l.shape)) && (l.fx?.opacity ?? 1) >= 0.3 && (l.w || 0) > 0 && (l.h || 0) > 0)
    .filter(l => !((l.w >= W * 0.95) && (l.h >= H * 0.95) && l.type === 'shape'))
    .map(l => ({ x: l.x || 0, y: l.y || 0, w: l.w, h: l.h }));
  const out = [];
  const N = 3;
  const names = [['top-left', 'top', 'top-right'], ['left', 'centre', 'right'], ['bottom-left', 'bottom', 'bottom-right']];
  for (let qy = 0; qy < N; qy += 1) {
    for (let qx = 0; qx < N; qx += 1) {
      let hit = 0;
      let total = 0;
      for (let i = 0; i < 10; i += 1) {
        for (let j = 0; j < 10; j += 1) {
          const x = (qx + (i + 0.5) / 10) * W / N;
          const y = (qy + (j + 0.5) / 10) * H / N;
          total += 1;
          if (boxes.some(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) hit += 1;
        }
      }
      // The top-right cell holds the ES mark: never a hole.
      if (hit / total < 0.06 && !(qy === 0 && qx === N - 1)) out.push(names[qy][qx]);
    }
  }
  return out;
}

// Duplication: the hero number restated in the headline ("2027" over "THE
// 2027 SEASON..."), the number's label spelled out again, or the kicker
// repeating the headline.
function repeatsNumber(dir, read, input = null) {
  const inp = input || inputsFor(dir, read, {});
  const head = squash(dir.headline).replace(/[$%]/g, ' ');
  let scene = null;
  try { scene = COMPOSE.BY_ID[dir.archetype] ? COMPOSE.build(dir.archetype, inp, 0) : null; } catch (error) { scene = null; }
  // What the design actually shows as numbers: number layers and number labels.
  const shown = (scene?.layers || []).filter(l => l.type === 'number' && l.value).map(l => ({ value: l.value, text: `${l.prefix || ''}${l.value}${l.suffix || ''}`, label: l.label || '' }))
    .concat((scene?.layers || []).filter(l => l.role === 'label' && l.factId).map(l => ({ value: digitsIn(l.text)[0] || '', text: l.text, label: '' })));
  for (const n of shown) {
    const digits = digitsIn(`${n.value}`);
    if (digits.some(d => (d.length >= 2 || shown.length === 1) && head.includes(` ${d} `))) return `the headline repeats ${n.text}`;
  }
  // gen5: only a number the design shows can be repeated (a cover shows none).
  const hero = shown.find(n => n.label) || (shown.length && inp.number?.label ? { label: inp.number.label } : null);
  if (hero?.label) {
    const words = keyTerms(hero.label).filter(w => w.length > 3);
    if (words.length && words.every(w => head.includes(` ${w} `)) && digitsIn(dir.headline).length) return 'the headline repeats the number\'s label';
  }
  if (dir.kicker && squash(dir.kicker) === head) return 'the kicker repeats the headline';
  return '';
}

// ─── Critique: what works, what could be better, the lesson ───────────────
// design.critique = { strengths:[], improvements:[{ id, text, fix:{ op... } }], nextTime }
// fix: a scene-patch op the page applies in one click (generate-assistant.js):
// { op:'fix', name } for the composer's fixes and macros (free, in code), or
// { op:'assist', instruction } for the AI assistant.
const FIX_TEXT = {
  'bigger-number': 'The number could be bigger: make it the loudest thing on the canvas.',
  'bigger-headline': 'The headline reads small at phone size.',
  'shorter-headline': 'The headline is long for the space; fewer words would set bigger.',
  'darker-mist': 'The type sits on a busy part of the photo; a deeper mist would help.',
  'more-contrast': 'Text contrast is low in places.',
  'less-clutter': 'Too many small elements compete with the focal point.',
  'swap-palette': 'The palette could hit harder flipped.',
  'move-headline-up': 'The headline sits low; moving it up tightens the reading order.',
};
const FIX_NAMES = () => [...COMPOSE.FIXES, 'brighten-photo', 'darken-photo', 'more-drama', 'add-logo', 'bigger-logo'];
// A fix for an improvement's text: the model's named fix, else the topic's.
function fixFor(text, named = '') {
  if (named && DIRECTOR_FIXES[named]) return { ...DIRECTOR_FIXES[named] };
  if (named && FIX_NAMES().includes(named) && named !== 'add-logo') return { op: 'fix', name: named };
  const topic = MEMORY.topicOf(text);
  const byTopic = { 'stat-meaning': 'drop-stat', 'label-sense': 'fix-label', duplicate: 'dedupe-headline', 'no-cutout': 'use-cutout', 'tone-monotone': 'flip-tone' }[topic?.id];
  if (byTopic) return { ...DIRECTOR_FIXES[byTopic] };
  if (topic?.fix && topic.fix !== 'add-logo' && FIX_NAMES().includes(topic.fix)) return { op: 'fix', name: topic.fix };
  return { op: 'assist', instruction: cut(text, 160) };
}
function critiqueFromModel(raw = {}, { source = 'director' } = {}) {
  const strengths = (Array.isArray(raw.strengths) ? raw.strengths : []).map(t => cut(t, 120)).filter(t => t.length > 3).slice(0, 3);
  const improvements = (Array.isArray(raw.improvements) ? raw.improvements : []).slice(0, 3).map((item, i) => {
    const text = cut(typeof item === 'string' ? item : item?.text, 160);
    if (text.length < 6) return null;
    return { id: `${source[0]}${i + 1}`, text, fix: fixFor(text, typeof item === 'object' ? String(item?.fix || '') : ''), source };
  }).filter(Boolean);
  return { strengths, improvements, nextTime: cut(raw.nextTime, 160), source };
}
// Free checks on a scene (no AI): what a designer would flag at a glance.
function codeCritique(scene, dir = {}, read = {}, assets = {}) {
  const strengths = [];
  const improvements = [];
  const layers = scene?.layers || [];
  const add = (text, fix) => improvements.push({ id: `c${improvements.length + 1}`, text, fix, source: 'check' });
  const numbers = layers.filter(l => l.type === 'number' && l.value);
  const num = numbers.length === 1 && numbers[0].factId && !['scoreboard', 'record-badge', 'split-versus', 'stat-bars'].includes(scene?.archetype) ? numbers[0] : null;
  if (num && !clean(num.label) && !clean(num.suffix) && !/^\$/.test(num.prefix || '') && !layers.some(l => l.role === 'label' && l.type === 'text')) {
    add('The number has no unit or label; say what it counts.', { op: 'assist', instruction: 'Add a short label under the number, using the brief\'s own words for what it counts.' });
  }
  // gen-director: stat meaningfulness, label sense, duplication, image use.
  // Content problems first: they are the ones a reader notices.
  numbers.forEach((l, k) => {
    const fact = (read.facts || []).find(f => f.id === l.factId);
    if (fact && !isStat(fact, 2)) {
      add(`"${clean(`${l.prefix || ''}${l.value}${l.suffix || ''} ${l.label || ''}`)}" is not a stat about the story (${fact.kind === 'meta' ? 'a coverage count' : fact.kind === 'date' ? 'a year or date' : 'no real label'}).`, { op: 'remove', target: { type: 'number', nth: k } });
    } else if (l.label && !labelReads(l.label)) {
      const better = senseLabel(l.label) || clean(fact?.label);
      add(`The label "${clean(l.label)}" does not read as a stat label.`, better && labelReads(better) ? { op: 'text', target: { type: 'number', nth: k }, text: better } : { op: 'assist', instruction: 'Rewrite the stat label as a short noun phrase from the facts.' });
    }
  });
  if (dir.archetype && read.stories) {
    const repeated = repeatsNumber({ ...dir, archetype: scene?.archetype || dir.archetype }, read, dir.input || null);
    if (repeated) add(`Duplicate: ${repeated}.`, { op: 'assist', instruction: 'Rewrite the headline so it does not repeat the number or its label; keep it about the story.' });
  }
  const person = dir.person || (read.stories || []).find(s => s.id === dir.story)?.people?.[0] || '';
  const hasPhotos = person && (assets.photos?.[person] || []).length;
  const look = esLookCheck(scene, dir, read, assets);
  if (hasPhotos && !usesPhoto(scene)) {
    add(`${person} is named but this design shows no photo of them.`, { op: 'assist', instruction: `Rebuild this design around ${person}'s photo or cut-out (a cover or stats-post composition).` });
  } else if (look.some(x => x.rule === 'es-photo')) {
    add(look.find(x => x.rule === 'es-photo').msg, { op: 'assist', instruction: 'Rebuild this design around a photo or cut-out of the named person (a cover or stats-post composition).' });
  } else if (person) {
    const W = scene?.size?.w || 1080;
    const H = scene?.size?.h || 1350;
    const photo = layers.find(l => l.type === 'photo' && l.role !== 'art' && !String(l.src || '').startsWith('proc:'));
    if (photo && !layers.some(l => l.type === 'cutout') && ((photo.w * photo.h) / (W * H) < 0.15 || (photo.fx?.opacity ?? 1) < 0.45)) {
      add('The photo is small or faded; it adds nothing at phone size.', { op: 'fix', name: 'brighten-photo' });
    }
  }
  const headline = layers.find(l => l.role === 'headline');
  const words = clean(headline?.text).split(' ').filter(Boolean).length;
  if (words > 7) add(`The headline runs ${words > 9 ? 'long' : `${words} words`}; 2-6 words set bigger.`, { op: 'assist', instruction: 'Make the headline shorter and punchier (2-6 words), same facts.' });
  const storyTeams = (read.teams || []).filter(t => t.logo && (read.stories || []).find(s => s.id === dir.story)?.teams?.includes(t.id));
  // gen4: no "logo is not on the design" note (the story's first team is often
  // the opponent; a wrong logo is worse than none).
  void storyTeams;
  const wantsPhoto = ['magazine-cover', 'duotone-hero', 'hero-number', 'collage-strip'].includes(scene?.archetype);
  void wantsPhoto;
  if (layers.some(l => l.type === 'cutout')) strengths.push(`Cut-out of ${dir.person || 'the player'} gives the design depth.`);
  const lead = num || numbers.find(l => l.factId);
  if (lead) strengths.push(`The ${num ? 'hero number' : 'numbers'} (${lead.prefix || ''}${lead.value}${lead.suffix || ''}${num ? '' : ' and more'}) ${num ? 'is a fact' : 'are facts'} from the brief.`);
  if (dir.cited?.length) strengths.push('The angle is backed by a cited ES story.');
  return { strengths: strengths.slice(0, 2), improvements: improvements.slice(0, 3), nextTime: '', source: 'check' };
}
// Director + code critique, deduped (the page merges the judge's in too).
function mergeCritiques(...parts) {
  const list = parts.filter(Boolean);
  const strengths = [...new Set(list.flatMap(p => p.strengths || []))].slice(0, 3);
  const seen = new Set();
  const improvements = [];
  list.flatMap(p => p.improvements || []).forEach(item => {
    const topic = MEMORY.topicOf(item.text)?.id || squash(item.text).trim().split(' ').slice(0, 4).join(' ');
    if (seen.has(topic)) return;
    seen.add(topic);
    improvements.push({ ...item, id: `i${improvements.length + 1}` });
  });
  return { strengths, improvements: improvements.slice(0, 4), nextTime: list.map(p => p.nextTime).find(Boolean) || '' };
}

// How many candidates per design, and the vision-judge budget, by count.
function budgetFor(count) {
  const want = Math.min(Math.max(parseInt(count, 10) || 4, 1), 8);
  const perDesign = want > 4 ? 2 : 3;
  return { want, perDesign, judgeImages: want * perDesign };
}

// ─── 5. The art director (one AI call) ────────────────────────────────────
function DIRECTOR_SYSTEM() {
  const catalog = COMPOSE.ARCHETYPES.map(a => `- ${a.id} (${a.name}, ES ${familyOf(a.id)}, layout ${structureOf(a.id)}, focal: ${a.focal}, tones: ${tonesOf(a.id).join('/')}): ${a.about} Needs: ${a.needs || COMPOSE.NEEDS?.[a.id] || NEEDS[a.id]}.`).join('\n');
  return [
    'You are the senior art director of EssentiallySports (ES), a US sports media brand with a bold, editorial Instagram look.',
    'You plan COMPOSED designs (not template fills): each design is a composition archetype the ES composer draws, filled with your copy and the brief\'s real numbers.',
    '',
    'Composition archetypes:',
    catalog,
    '',
    ...GUIDE.composedLines(),
    '',
    'ES families (the ES Figma board): stats (cut-out on vivid team colour with a big stat stack), cover (full-bleed action photo or cut-out, giant headline with a highlight box), quote (portrait + big quote, or a white quote card), grid (headshots, photo mosaics), listicle (ranked rows on light paper), bar-graph (bars, unit charts), lifestyle (editorial, magazine), extra (scoreboards, versus, data slides).',
    `Tones: ${TONES.join(', ')} (light, paper and editorial are light fields; esblue is ES navy and blue).`,
    '',
    'Rules:',
    '- Each design is about ONE story from the brief (story id). When the brief has several stories, spread the designs across them; a split-versus may hold two.',
    '- A set is a senior designer\'s set: every design from a different ES family where the brief allows, and tones mixed (at least one light design and one dark or vivid one; never the same tone twice when another fits).',
    '- When a person is named and a photo of them has a cut-out (cutout: true), at least one design leads with that cut-out (stats or cover family). When photos of the named person exist, EVERY design shows them (photo or cut-out); at most one type- or data-only design in a set of 4 or more. The ES board has a real photo on almost every post.',
    '- Never use concept art (trophies, gavels, balls) when the story names a person with photos; art is only for stories with no person.',
    '- typographic only for a 3+ word headline that is the story; never a name alone.',
    '- Numbers are real story stats only: facts marked stat:false (our coverage counts like "4 stories" or "6 outlets", years, dates, game numbers) are NEVER a numberFact, never in factIds for a number, never in a label. Prefer scores, records, money, rankings and game or season stats (weight 4-5).',
    '- Say each thing once: the headline never contains the hero number or repeats its label, and the kicker never repeats the headline.',
    '- label: a short noun phrase from the fact ("PASSING YARDS", "CAREER WINS"), never words from the next sentence; "" when the fact\'s own label is right.',
    '- tone: one of the tones the archetype lists.',
    '- Use a different archetype for every design, and a different focal element (athlete / number / data / type / art / logo / contrast) where you can.',
    '- Numbers: only by fact id (numberFact, factIds). Never type a number into the headline unless it is that exact fact. Never invent results, records or prizes.',
    '- Headlines come from the brief\'s story. An angle from ES research must name the research id in "sources"; otherwise stay on the brief.',
    '- headline: 2-8 words, a hook (claim or question), uppercase is applied for you. Headlines are set as stacked ES pills (Acumin Black): write them to break into lines of about 10-16 characters ("LEBRON TO BREAK / ANOTHER RECORD"). Keep the punctuation that carries meaning ("MANFRED: OWNERS WON\'T BUDGE"); never a chopped quote. kicker: "" by default; only an editorial hook of 2-4 words ("RECORD ALERT!", "MVP CALLING?"), never a sport, league, team or person name (no "MLB", "NFL", "GOLF" tags). highlight: 1-2 words of the headline to set in the accent colour. label: 1-4 words under the number.',
    '- photo: a photo id from the list (each design a different photo) or "" (art-led designs need none). Never ask for a photo of a person the brief does not name.',
    '- art: a short concept for an AI background or object (trophy, ball, stadium light, money, cards, weather, motion). Never people, faces, jerseys, logos or text.',
    '- note: the director\'s note, SPECIFIC to this design (what the eye sees first, what is cut out, what colour does what), max 22 words. No generic praise.',
    '- Plan designs that need no fixing. strengths (1-2, what works, max 12 words each); improvements: [] unless you have ONE genuinely different creative idea starting with "Try" ("Try a versus layout with both quarterbacks"); never list repairs. nextTime (one lesson for future designs, max 16 words).',
    '- name: 2-4 plain words that describe the design ("Record night stat post", "Kerr quote"). Never a team nickname or a word that reads as one (Bills, Heat, Jets, Kings, Thunder, Giants), never a sport or league tag.',
    '- The ES board (the bar): stats posts set ONE number huge under the ES mark with the player cut out over its foot, a white label box with a short hook ("RECORD ALERT!", "MVP CALLING?", "ON PACE FOR HISTORY") or the headline; covers stack the headline in team-colour boxes, one idea per box line ("PERFECT / TIMING / TO SACK / SANDERS!"); quotes set 3-8 words of the speaker in white boxes over a dark portrait.',
    `- Strong looks (rotate through ALL of them; there is no fixed first pick): ${STRONG_LOOKS().join(', ')}. Every other archetype (trading cards, collage strips, posters) only when no strong look fits the facts.`,
    '- If the request says what this person was just shown, choose different looks and different tones this time; reuse one only if nothing else fits the facts.',
    '- A set of 4 is varied by LAYOUT STRUCTURE (where the photo sits: full bleed, one half, a band, a grid, a cut-out; where the headline sits: top, middle, foot): never the same structure twice, never three photo-top / headline-bottom covers. Two looks of one ES family are fine when their structures differ; use at least 3 families when the brief allows.',
    '- headline cuts keep the point of the story: "LIV GOLF PAID PLAYERS MILLIONS AS UK SUPPLIERS WENT UNPAID", never "LIV GOLF PAID PLAYERS MILLIONS".',
    '- If team lessons are listed, follow them: they are mistakes editors already fixed.',
    ...RULES.VOICE.map(line => `- ${line}`),
    '',
    '- headlines (gen-set): also write spare headlines, two more than the designs asked for, every one a real ES headline for this brief and different from each other and from your directions (a new angle or hook, not a reworded copy). Code uses them for any design it has to fill. Never a bare name ("THUNDER", "BRON"), never the brief copied or cut off mid-clause ("GIANNIS PUTS UP"), 2-8 words, the same number and name rules as headlines.',
    // gen-angles (2026-12-02, owner): live, 3 of 4 headlines were "...RANT MAKES SERENA('S) LOOK TAME / MILD".
    '- angles (plan these FIRST): list one distinct story angle per design plus one per spare headline (designs + spares, all different), each a 2-5 word label. Angles are different things to say about the story, not rewordings: the event itself, the person\'s own words (a quote), the history or benchmark it is measured against, the comparison, the other people involved (an official, a rival, a coach), the reaction or fallout, what it means next. Example for "X\'s outburst is nothing compared to what Y said": "Y\'s rant itself", "X\'s outburst as the benchmark", "the \'nothing\' quote", "the comparison", "the umpire angle", "the fallout". Then write ONE headline per angle: every design and every spare headline names its "angle" (exactly one of your labels, each used once). Two headlines on one angle, or one headline with a single word swapped ("...LOOK TAME" / "...LOOK MILD"), is a repeat. Every angle stays factual: only what the brief and the cited ES research say.',
    '- The design\'s photo shows the person its headline names FIRST (or the owner of a possessive that leads it: "SABALENKA\'S RANT ..." needs a Sabalenka photo). A headline led by the other person needs that person\'s photo, or a two-person look (versus, diptych) showing both.',
    '- The reference images after the request are real ES posts and our own templates: match that visual language (photo-led, full-bleed photos or cut-outs, team-colour fields, headlines in ES pill boxes, Acumin caps). Type-only posters are the exception, not the set.',
    'Reply with JSON only:',
    '{"angles":["2-5 word angle"],"directions":[{"story":"s1","angle":"one of your angles","archetype":"","name":"2-4 word name","headline":"","kicker":"","highlight":[""],"numberFact":"f1","factIds":["f1"],"label":"","tone":"","photo":"p1","art":"","palette":"","note":"","sources":[],"strengths":[""],"improvements":[""],"nextTime":""}],"headlines":[{"story":"s1","angle":"another of your angles","text":""}]}',
  ].join('\n');
}

// The editor's steer beyond tone / audience (hook, more / less like) and the
// lines to avoid ("Try another"): Creative used to drop them.
const STEER_HOOK = { claim: 'bold-claim hooks', question: 'question hooks', stats: 'numbers-first designs', emotion: 'emotion-led designs', debate: 'debate hooks (a take fans will argue about)' };
const quoteList = list => (Array.isArray(list) ? list : []).map(x => String(x || '').replace(/\s+/g, ' ').trim().slice(0, 120)).filter(Boolean).slice(0, 6).map(x => JSON.stringify(x)).join('; ');
function steerLines(steer = {}, avoid = []) {
  const lines = [];
  if (STEER_HOOK[steer.hook]) lines.push(`Steer from the editor: at least 2 designs use ${STEER_HOOK[steer.hook]} when the facts allow.`);
  if (quoteList(steer.more)) lines.push(`The editor wants more like: ${quoteList(steer.more)}. Keep that spirit with fresh looks and words.`);
  if (quoteList(steer.less)) lines.push(`The editor wants less like (avoid these angles, looks and hooks): ${quoteList(steer.less)}.`);
  if (quoteList(avoid)) lines.push(`Already used (never repeat these headlines or lines): ${quoteList(avoid)}.`);
  return lines;
}
// What this person was just shown (variety): newest first.
function recentLine(read) {
  const looks = read?.variety?.looks || [];
  if (!looks.length) return '';
  const ex = [...(read?.variety?.exclude || [])];
  // gen-variety: last run's looks are off the menu when enough others fit (the code drops them).
  const hard = ex.length ? ` Do NOT use these looks this run (shown last run; the code drops them): ${ex.join(', ')}.` : '';
  return `This person was just shown (newest first): ${looks.map(l => (l.tone ? `${l.archetype} (${l.tone})` : l.archetype)).join(', ')}. Choose different looks and tones this time; reuse one only if nothing else fits the facts.${hard}`;
}

function directorRequest(read, assets, { steer = {}, want = 4, lessons = [], avoid = [] } = {}) {
  const photoList = Object.entries(assets.photos || {}).flatMap(([person, list]) => list.map((p, i) => ({ id: p.id || `${person}#${i + 1}`, person, cutout: Boolean(assets.cutouts?.[p.src]), ...(p.kind ? { kind: p.kind } : {}), ...(p.team ? { team: true } : {}) })));
  return [
    `Brief: ${read.brief.slice(0, 1200)}`,
    read.instruction ? 'The brief is an instruction, not copy: never use its words ("something on", "make a post") as a headline. Write a real headline from the stories and the ES research below.' : '',
    read.ranking ? `The brief pastes a ranking (${read.ranking.rows.length} rows): one design is the ranked-table look with exactly these rows, as written: ${JSON.stringify(read.ranking.rows)}` : '',
    `Sport: ${read.sport || 'unknown'}`,
    `Stories: ${JSON.stringify(read.stories.map(s => ({ id: s.id, text: s.text, people: s.people, facts: s.facts })))}`,
    `Facts: ${JSON.stringify(read.facts.map(f => ({ id: f.id, story: f.story, kind: f.kind, text: f.text, label: f.label, stat: isStat(f, 2), weight: f.weight ?? statWeight(f) })))}`,
    read.quotes.length ? `Quotes: ${JSON.stringify(read.quotes)}` : '',
    `Photos: ${JSON.stringify(photoList)}`,
    `Logos: ${JSON.stringify(read.teams.map(t => ({ name: t.name, kind: t.kind })))}`,
    `Palettes: ${JSON.stringify(paletteChoices(read))}`,
    steer.tone ? `Tone: ${steer.tone}.` : '',
    steer.audience ? `Audience: ${steer.audience === 'diehard' ? 'die-hard fans (insider detail)' : 'casual fans (big picture)'}.` : '',
    ...steerLines(steer, avoid),
    recentLine(read),
    read.research.length ? `ES research (cite by id only if you use it):\n${read.research.map(a => `${a.id}: ${a.title} — ${a.excerpt}`).join('\n')}` : '',
    // The Trends story behind the brief: real headlines (context for the
    // angle, not new facts) and its AI angle ideas, labelled as ideas.
    read.trend?.lines?.length ? `The trend this brief came from (headlines from ES and other outlets; context for the angle, not facts to add):\n${read.trend.lines.map(line => `- ${line}`).join('\n')}${read.trend.team ? `\nTeam the feed tied it to: ${read.trend.team}` : ''}${read.trend.whyNow ? `\n${read.trend.whyNow}` : ''}` : '',
    read.trend?.ideas || '',
    MEMORY.promptLines(MEMORY.withSeeds ? MEMORY.withSeeds(lessons, { limit: 4 }) : lessons, { who: 'director' }).join('\n'),
    `Plan ${want * 2 + 2} distinct story angles first, then return ${want} directions (each on its own angle) and ${want + 2} spare headlines (each on one of the other angles).`,
  ].filter(Boolean).join('\n\n');
}

// Names a headline uses that the brief never mentions: names from the ES
// research ("LIV Golf") and team names from the logo library ("Chiefs").
function offBriefNames(headline, read) {
  const briefText = squash(read.brief);
  const head = squash(headline);
  // Capitalised words inside research sentences (not the first word; titles
  // are title case, so only their ALL-CAPS words count), absent from the brief.
  const research = new Set();
  const addWord = word => {
    const t = word.replace(/['’]s$/i, '').replace(/[^A-Za-z']/g, '');
    if (t.length > 2 && !STOP.has(t.toLowerCase()) && !briefText.includes(` ${t.toLowerCase()} `)) research.add(t.toLowerCase());
  };
  read.research.forEach(a => {
    String(a.title || '').split(/\s+/).filter(w => /^[A-Z]{2,}/.test(w.replace(/[^A-Za-z]/g, '')) && w.replace(/[^A-Za-z]/g, '') === w.replace(/[^A-Za-z]/g, '').toUpperCase()).forEach(addWord);
    String(a.excerpt || '').split(/(?<=[.!?:])\s+/).forEach(sentence => sentence.split(/\s+/).slice(1).filter(w => /^[A-Z]/.test(w)).forEach(addWord));
  });
  const out = [...research].filter(n => head.includes(` ${n} `));
  keyTerms(headline).forEach(term => {
    if (term.length < 4 || briefText.includes(` ${term} `)) return;
    const team = LOGOS.findTeam(term, read.sport || undefined);
    if (team && (team.nickname || '').toLowerCase() === term.replace(/'s$/, '')) out.push(term);
  });
  return [...new Set(out)];
}

// Never trusts the model. Returns { directions, dropped: [{ why }] }.
// gen5 card titles (owner: "Unpaid Bills Cover" reads like the NFL Bills):
// plain words only. A title holding a team nickname the brief does not name,
// or a sport / league tag, falls back to the look's own name.
let NICKNAMES = null;
const nicknames = () => NICKNAMES || (NICKNAMES = new Set((LOGOS.all?.() || []).filter(e => e.kind === 'team').flatMap(e => [e.short, e.nickname]).filter(Boolean).map(n => n.toLowerCase())));
function cardTitle(raw, read, archetype) {
  const fallback = COMPOSE.BY_ID?.[archetype]?.name || '';
  const title = cut(clean(raw), 40);
  if (!title) return fallback;
  const own = new Set(read.teams.flatMap(t => [t.name, t.full]).filter(Boolean).flatMap(n => [n.toLowerCase(), ...n.toLowerCase().split(' ')]));
  const tokens = title.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter(Boolean);
  const clash = tokens.some((t, i) => !own.has(t) && (nicknames().has(t) || nicknames().has(`${t} ${tokens[i + 1] || ''}`.trim())));
  const tag = tokens.some(t => /^(?:nfl|nba|mlb|nhl|wnba|mls|pga|lpga|liv|atp|wta|f1|ncaa|golf|tennis|soccer)$/.test(t));
  return clash || tag ? fallback : title;
}

function validateDirections(parsed, read, assets = {}, { want = 4 } = {}) {
  const list = Array.isArray(parsed?.directions) ? parsed.directions.slice(0, 10) : [];
  const dropped = [];
  const kept = [];
  const used = { archetypes: new Set(), photos: new Set(), focal: new Map(), families: new Map(), structures: new Map() };
  // gen-variety: variety is judged by layout structure (where the photo and the
  // headline sit), not the strict ES family: two looks of a family are fine in
  // a set of 4 when their structures differ (three in larger sets); the same
  // structure twice is not (twice in sets of 5+).
  const familyCap = want <= 4 ? 2 : 3;
  const structureCap = want <= 4 ? 1 : 2;
  const photoById = new Map();
  Object.entries(assets.photos || {}).forEach(([person, photos]) => photos.forEach((p, i) => photoById.set(p.id || `${person}#${i + 1}`, { ...p, person })));
  const factDigits = id => digitsIn(read.facts.find(f => f.id === id)?.text);
  // Split screens go last: their sides take whatever photos are left.
  const order = [...list.filter(r => r?.archetype !== 'split-versus'), ...list.filter(r => r?.archetype === 'split-versus')];
  for (const raw of order) {
    if (kept.length >= want) break;
    const story = read.stories.find(s => s.id === raw?.story) || null;
    const archetype = String(raw?.archetype || '').trim();
    // gen-type: cut at a word boundary (never mid-word); a headline that had to
    // be cut is dropped below (a cut line ends mid-clause).
    const fullHeadline = clean(raw?.headline);
    const headline = cutWords(fullHeadline, 80).replace(/[“”"]/g, '');
    const why = text => dropped.push({ archetype, headline, why: text, story: String(raw?.story || ''), angle: angleLabel(raw?.angle) });
    if (!story) { why('no story from the brief'); continue; }
    if (fullHeadline.length > 80) { why('headline longer than 80 characters'); continue; }
    if (!COMPOSE.BY_ID[archetype]) { why(`"${archetype}" is not a composition archetype`); continue; }
    if (used.archetypes.has(archetype)) { why('same archetype as another design'); continue; }
    const family = familyOf(archetype);
    if ((used.families.get(family) || 0) >= familyCap) { why(`a ${ordinalOf(familyCap + 1)} ${family} design (the set needs different ES families)`); continue; }
    const structure = structureOf(archetype);
    if ((used.structures.get(structure) || 0) >= structureCap) { why(`a second ${family} design with the same layout structure (${structure}) as another design`); continue; }
    if (excluded(read, archetype)) { why(`${archetype} was shown last run (fresh looks this run)`); continue; }
    // The hero number is a real stat: never a year, a date or our coverage counts.
    const wantedNumber = read.facts.find(f => f.id === String(raw.numberFact || ''));
    if (wantedNumber && !isStat(wantedNumber, 3) && (COMPOSE.BY_ID[archetype].focal === 'number' || ['hero-number', 'prize-poster', 'big-number', 'unit-grid', 'record-badge'].includes(archetype))) {
      why(`"${wantedNumber.text}" is not a stat (${wantedNumber.kind === 'meta' ? 'a coverage count' : wantedNumber.kind === 'date' ? 'a year or date' : 'no meaningful label'})`);
      continue;
    }
    if (!headline || headline.split(' ').length > 9) { why('headline missing or longer than 9 words'); continue; }
    if (RULES.BANNED.some(rule => rule.re.test(headline))) { why('headline breaks the ES voice rules'); continue; }
    if (echoesInstruction(headline, read)) { why('headline repeats the request, not the story'); continue; }
    const factIds = [...new Set([raw.numberFact, ...(Array.isArray(raw.factIds) ? raw.factIds : [])].map(id => String(id || '')).filter(id => read.facts.some(f => f.id === id)))];
    // Digits in the headline must be one of this design's facts.
    const allowedDigits = new Set(factIds.flatMap(factDigits));
    const strayDigit = digitsIn(headline).find(d => !allowedDigits.has(d));
    if (strayDigit) { why(`headline number "${strayDigit}" is not a fact from the brief`); continue; }
    // Grounding: names in the headline that the brief never mentions need a cited ES story.
    const cited = (Array.isArray(raw.sources) ? raw.sources : []).map(id => read.research.find(a => a.id === String(id).toUpperCase())).filter(Boolean);
    const offBrief = offBriefNames(raw?.headline || '', read);
    const unsupported = offBrief.filter(n => !cited.some(a => `${a.title} ${a.excerpt}`.toLowerCase().includes(n.toLowerCase())));
    if (unsupported.length) { why(`"${unsupported.join(', ')}" is not in the brief and no ES story was cited for it`); continue; }
    const onStory = keyTerms(headline).some(term => squash(story.text).includes(` ${term} `)) || factIds.some(id => read.facts.find(f => f.id === id)?.story === story.id) || cited.length;
    if (!onStory) { why('headline is not about its story'); continue; }
    const photo = photoById.get(String(raw.photo || '')) || null;
    if (photo && used.photos.has(photoKey(photo.src))) { why('same photo as another design'); continue; }
    if (photo && !story.people?.includes(photo.person) && !read.people.includes(photo.person) && !read.teams.some(t => t.name === photo.person)) { why('photo of someone the brief does not name'); continue; }
    // Team / league photos are event imagery: never cut out as a person.
    if (photo?.team && ['hero-number', 'collage-strip', 'quote-portrait', 'trading-card', 'sticker-collage', 'stat-tower'].includes(archetype)) { why('a team photo cannot be a player cut-out'); continue; }
    const conceptArt = cut(raw.art, 120);
    const dir = {
      id: `d${kept.length + 1}`,
      source: 'director',
      story: story.id,
      archetype,
      name: cardTitle(raw.name, read, archetype),
      headline,
      // gen-angles: the director's story angle for this design (its label).
      angle: angleLabel(raw.angle),
      kicker: editorialKicker(raw.kicker, read),
      highlight: (Array.isArray(raw.highlight) ? raw.highlight : []).map(w => cut(w, 24)).filter(w => w && squash(headline).includes(squash(w))).slice(0, 2),
      numberFact: wantedNumber && isStat(wantedNumber, 3) ? wantedNumber.id : '',
      // A label that reads as a noun phrase, else the fact's own.
      label: labelReads(raw.label) ? cut(raw.label, 30) : '',
      tone: TONES.includes(raw.tone) ? raw.tone : '',
      factIds,
      person: photo?.person || story.people?.[0] || '',
      photo,
      photos: [],
      cutout: photo && !photo.team && assets.cutouts?.[photo.src] ? { src: assets.cutouts[photo.src] } : null,
      art: assets.art?.[story.id] || null,
      artConcept: conceptArt,
      palette: paletteChoices(read).includes(raw.palette) ? raw.palette : '',
      note: cut(raw.note, 180),
      noteFor: archetype,
      critique: critiqueFromModel(raw, { source: 'director' }),
      // Per-fact labels ("f5": "Chase catches"): short words, never numbers.
      labels: Object.fromEntries(Object.entries(raw.labels && typeof raw.labels === 'object' ? raw.labels : {})
        .filter(([id, label]) => factIds.includes(id) && typeof label === 'string' && !/\d/.test(label) && label.split(' ').length <= 4 && labelReads(label))
        .map(([id, label]) => [id, cut(label, 28)])),
      cited: cited.map(a => ({ id: a.id, url: a.url, title: a.title, text: `${a.title} ${a.excerpt}` })),
    };
    if (archetype === 'split-versus') {
      const others = read.stories.filter(s => read.facts.some(f => f.story === s.id && ['money', 'count', 'pct'].includes(f.kind) && isStat(f, 3))).slice(0, 2);
      dir.sides = others.map(s => sideFor(read, s, assets, used.photos));
      dir.factIds = [...new Set([...dir.factIds, ...dir.sides.map(s => s.number.factId)])];
    }
    // gen-variety: the grid looks (collage, diptych) take the person's other photos too.
    if ((['collage-strip', 'film-strip', 'photo-mosaic'].includes(archetype) && photo) || (['photo-collage', 'photo-diptych'].includes(archetype) && photo)) {
      dir.photos = (assets.photos?.[photo.person] || []).filter(p => photoKey(p.src) !== photoKey(photo.src) && !used.photos.has(photoKey(p.src))).slice(0, 3);
    }
    lookExtras(dir, read, assets, used);
    const input = inputsFor(dir, read, assets);
    if (!COMPOSE.fits(archetype, input)) { why(`${archetype} does not fit (needs ${COMPOSE.NEEDS?.[archetype] || NEEDS[archetype]})`); continue; }
    const repeated = repeatsNumber(dir, read, input);
    if (repeated) { why(repeated); continue; }
    used.archetypes.add(archetype);
    used.families.set(family, (used.families.get(family) || 0) + 1);
    used.structures.set(structure, (used.structures.get(structure) || 0) + 1);
    if (photo) used.photos.add(photoKey(photo.src));
    dir.photos.forEach(p => used.photos.add(photoKey(p.src)));
    dir.at = list.indexOf(raw);
    kept.push(dir);
  }
  kept.sort((a, b) => a.at - b.at).forEach((dir, i) => { dir.id = `d${i + 1}`; delete dir.at; });
  return { directions: kept, dropped };
}

// Which model art-directs. GENERATE_ART_DIRECTOR_MODEL:
//   unset / auto   Haiku first; Sonnet once when Haiku's plan falls short after
//                  validation (fewer than min(want, 2) directions survive). The
//                  code rules (stat sense, labels, families, tones, cut-outs) do
//                  the heavy lifting, so Haiku is enough most runs.
//   best / sonnet  Sonnet always (quality-first override).
//   main / haiku   Haiku only (economy).
// gen4 (owner: "if needed we can spend more in Generate"): Sonnet by default;
// GENERATE_ART_DIRECTOR_MODEL=auto brings back Haiku-first.
// gen5 (owner: "use a good model if it's needed to create good designs"):
// Opus directs by default (it picks the look, the words in the boxes, the crop
// and the palette); Sonnet, then Haiku, if it fails. ~$0.05-0.08 a run.
//   unset / top / opus   Opus (quality-first)
//   best / sonnet        Sonnet
//   auto                 Haiku first, Sonnet once when the plan is thin
//   main / haiku         Haiku only (economy)
function artDirectorTier(value = process.env.GENERATE_ART_DIRECTOR_MODEL || '') {
  const wanted = String(value).trim().toLowerCase();
  if (!wanted || /^(?:top|opus)/.test(wanted)) return 'top';
  if (wanted === 'auto') return 'auto';
  if (/haiku|^main$/.test(wanted)) return 'main';
  return 'best';
}
// The most a 4-design run may spend on AI (director + judge + second look).
const RUN_CAP_USD = Number(process.env.GENERATE_RUN_CAP_USD) > 0 ? Math.min(0.5, Number(process.env.GENERATE_RUN_CAP_USD)) : 0.25;
// Variety (owner: "rotate the strong looks"; spend is not a blocker): the
// director thinks a little harder about a fresh set ('low' before).
// GENERATE_ART_DIRECTOR_EFFORT=low brings the old setting back.
const directorEffort = (value = process.env.GENERATE_ART_DIRECTOR_EFFORT || '') => (['low', 'medium', 'high'].includes(String(value).trim().toLowerCase()) ? String(value).trim().toLowerCase() : 'medium');

// ─── gen-set: the ES look for the director, headlines that say something ──
// The director sees 3 real ES board posts (families picked by the brief) and
// our Cover template, as Layout AI's designer does. GENERATE_DIRECTOR_REFS=0
// switches the images off. ~175 input tokens an image (324x405 JPEGs).
const directorRefsOn = () => String(process.env.GENERATE_DIRECTOR_REFS || '') !== '0';
function directorRefs(read = {}) {
  let fams = read.quotes?.length ? ['cover', 'quote', 'stats'] : (read.facts || []).some(f => isStat(f, 3)) ? ['stats', 'cover', 'extra'] : ['cover', 'extra', 'stats'];
  let tplId = 'tpl-cover';
  // gen-variety: a variety run picks its references with the run's seed, the
  // families this person was not just shown first (among the ones this brief
  // can use), and one of our templates that suits the brief. The image count
  // stays the same (3 board posts + 1 template), so no extra tokens.
  const v = varietyOf(read);
  if (v) {
    const stats = (read.facts || []).some(f => isStat(f, 3));
    const usable = ['cover', 'extra', ...(stats ? ['stats', 'data'] : []), ...(read.quotes?.length ? ['quote'] : [])];
    const lastFams = new Set((v.runs[0] || []).map(l => REF_FAMILY[familyOf(l.archetype)] || familyOf(l.archetype)));
    fams = usable.map(f => ({ f, key: [lastFams.has(f) ? 1 : 0, seededRank(v.seed, `ref|${f}`)] }))
      .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1]).map(x => x.f);
    const tpls = ['tpl-cover', ...(read.quotes?.length ? ['tpl-quote'] : []), ...(stats ? ['tpl-stat-line'] : []), ...((read.people || []).length >= 2 && stats ? ['tpl-head-to-head'] : [])]
      .filter(id => LAYOUT_REFS?.TEMPLATES?.[id]?.data);
    if (tpls.length) tplId = tpls[Math.floor(seededRank(v.seed, 'tpl') * tpls.length)];
  }
  const board = BOARD_REFS.refsFor(fams, 3, { seed: v?.seed || '' }).map(r => ({ id: r.id, about: `a real ES post (${r.about})`, data: r.data }));
  const tpl = LAYOUT_REFS?.TEMPLATES?.[tplId];
  return [...board, ...(tpl?.data ? [{ id: tpl.id, about: tpl.about, data: tpl.data }] : [])].filter(r => r.data);
}
function directorRefContent(read) {
  if (!directorRefsOn()) return [];
  const refs = directorRefs(read);
  if (!refs.length) return [];
  return [
    { type: 'text', text: 'Reference ES posts. Match this visual language: photo-led (full-bleed photos or cut-outs), team-colour fields and mists, headlines in ES pill boxes, Acumin caps. Do not copy their words or numbers.' },
    ...refs.flatMap((r, i) => [{ type: 'text', text: `Reference ${i + 1}: ${r.about}` }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: r.data } }]),
    { type: 'text', text: 'Now reply with the JSON for the brief above.' },
  ];
}
// Two headlines that say the same thing: one holds the other, or they share
// most of their words.
function nearSame(a, b) {
  const x = squash(a).trim();
  const y = squash(b).trim();
  if (!x || !y) return false;
  if (x === y) return true;
  // One holding the other counts only for a real line (3+ words): "Bron" is not
  // a near-repeat of "Forty and counting for Bron".
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.split(' ').length >= 3 && ` ${long} `.includes(` ${short} `)) return true;
  const A = new Set(x.split(' ').filter(w => !STOP.has(w)));
  const B = new Set(y.split(' ').filter(w => !STOP.has(w)));
  const both = [...A].filter(w => B.has(w)).length;
  return both / Math.max(1, new Set([...A, ...B]).size) >= 0.7;
}
// A headline that is not a headline (live, 2026-11-30: "Thunder" x3, "Giannis
// puts up", the brief pasted whole). '' when it reads; the reason when not.
// The person's own "Headline:" line is always kept verbatim.
const PARTICLE = /^(?:up|down|out|off|over|past|through|in|on|by|into)$/i;
function weakHeadline(h, read = {}, story = null) {
  const text = clean(h).replace(/[“”"]/g, '');
  if (!text) return 'no headline';
  if (read.headline && squash(text) === squash(read.headline)) return '';
  const words = text.split(' ').filter(Boolean);
  const names = [read.sport, ...(read.people || []), ...(read.teams || []).flatMap(t => [t.name, t.full]), ...(read.stories || []).flatMap(st => [st.subject, ...(st.names || [])])].filter(Boolean);
  const nameWords = new Set(names.flatMap(n => squash(n).trim().split(' ')).concat(['the', 's']));
  if (words.length < 2 || squash(text).trim().split(' ').every(w => nameWords.has(w))) return 'a bare name';
  const sources = [...new Set([story?.text, ...(read.stories || []).map(st => st.text), String(read.brief || '').split('\n')[0]].map(clean).filter(Boolean))];
  const H = squash(text).trim();
  for (const src of sources) {
    const S = squash(src).trim();
    // The brief pasted whole reads (it is the story): a soft echo (echoesBrief),
    // replaced by a director line when there is one, never on two designs.
    // Longer than a headline (9+ words) it is the brief pasted, not a headline.
    if (S === H) {
      if (words.length < 3) return 'a bare name';
      if (words.length > 8 && H === squash(clean(String(read.brief || '').split('\n')[0])).trim()) return 'the brief pasted whole';
      continue;
    }
    const at = S.indexOf(H);
    if (at < 0) continue;
    const rest = S.slice(at + H.length).trim();
    const last = (words[words.length - 1] || '').replace(/[^A-Za-z']/g, '').toLowerCase();
    // Cut mid-clause: it ends on a joining word, a particle ("puts up") or a
    // verb whose object was cut ("Bron drops"). A clause that ends before a
    // score ("the Bills beat the Chiefs | 30-21") is a whole thought.
    // A lowercase last word right before the first number is a verb cut from its object ("Wemby swats | 8 shots";
    // "Jokic: 31 points, 14 rebounds | 11 assists" is a list, "the season | 12-2" a noun: not cuts).
    const lastRaw = (words[words.length - 1] || '').replace(/[^A-Za-z']/g, '');
    if (rest && (WEAK_TAIL.test(last) || PARTICLE.test(last) || ((NUM_VERBS.test(last) || (/^[a-z]/.test(lastRaw) && !/\d/.test(text) && !/^(?:the|a|an|his|her|their|its|this|that|of|per)$/i.test(words[words.length - 2] || ''))) && /^\d/.test(rest)))) return 'the brief cut off mid-clause';
    // gen-type: the cut must land on a sentence or clause break. A name ("...
    // COMPARED TO WHAT | Aryna Sabalenka"), a quote or a word that carries the
    // clause on is mid-sentence. A number after it is judged above (a score
    // after "the Bills beat the Chiefs" is a whole thought).
    const raw = restAfter(src, text);
    if (raw && !/^\s*[$#]?\d/.test(raw) && cutCarriesOn(raw)) return 'the brief cut off mid-clause';
  }
  return '';
}
// Stats, data and quote looks set the player's name as a name tag over the
// numbers or the quote (the board's stats posts): a person's name alone is
// fine there. Never a team, league or sport name alone, never on a cover.
function nameTagOk(d, read = {}) {
  // Only when the director wrote no lines (code-only runs); with a director the name makes way.
  if (read.directed) return false;
  const a = COMPOSE.BY_ID[d?.archetype];
  if (!a || !(['number', 'data'].includes(a.focal) || ['stats', 'quote', 'bar-graph', 'listicle'].includes(familyOf(d.archetype)))) return false;
  const h = squash(d.headline).trim();
  return (read.people || []).some(p => squash(p).trim() === h || squash(p.split(' ').pop()).trim() === h) && !(read.teams || []).some(t => squash(t.name).trim() === h || squash(t.full).trim() === h);
}
// A verbatim slice of the brief (3+ words): readable, but a director's line beats it.
function echoesBrief(h, read = {}) {
  const H = squash(h).trim();
  if (!H || H.split(' ').length < 3) return false;
  return [...(read.stories || []).map(st => st.text), read.brief].some(src => squash(clean(src)).includes(` ${H} `));
}
// The director's spare headlines, checked like its own: grounded numbers, no
// names from outside the brief, no weak lines, no two alike.
function spareHeadlines(parsed, read) {
  const list = Array.isArray(parsed?.headlines) ? parsed.headlines.slice(0, 12) : [];
  // Only numbers that are facts: the ES gate drops a design whose headline holds any other.
  const grounded = new Set(read.facts.flatMap(f => digitsIn(f.text)));
  const out = [];
  list.forEach(item => {
    // gen-type: a spare line over 80 characters is not cut (it would end mid-word or mid-clause).
    const rawText = clean(typeof item === 'string' ? item : item?.text);
    const text = rawText.length > 80 ? '' : rawText.replace(/[“”"]/g, '');
    const story = read.stories.find(st => st.id === String(item?.story || '')) || read.stories[0] || null;
    if (!text || text.split(' ').length > 9) return;
    if (weakHeadline(text, read, story) || echoesBrief(text, read) || echoesInstruction(text, read)) return;
    if (RULES.BANNED.some(rule => rule.re.test(text))) return;
    if (digitsIn(text).some(d => !grounded.has(d))) return;
    if (offBriefNames(text, read).length) return;
    // gen-angles: one spare per angle; a reworded line ("...TAME" / "...MILD") is a repeat.
    const angle = angleLabel(item?.angle);
    if (out.some(o => sameAngle(o, { text, angle }))) return;
    out.push({ story: story?.id || 's1', text, ...(angle ? { angle } : {}) });
  });
  return out;
}
// Every design says its own real headline. A weak one (bare name, brief cut
// off, brief pasted whole) or a repeat takes the director's next spare line
// for its story, else another code reading that reads; a code line that only
// copies the brief takes a spare when there is one. Returns the spares left.
// A design that still has a weak headline is marked d.weakHeadline.
function fixHeadlines(directions, read, assets, spares = [], review = { fixed: [] }) {
  let pool = [...(spares || [])];
  directions.forEach((d, i) => {
    if (d.usedHeadline || (read.headline && squash(d.headline) === squash(read.headline))) { delete d.weakHeadline; return; }
    const story = read.stories.find(st => st.id === d.story) || read.stories[0];
    const tag = nameTagOk(d, read);
    const hard = tag ? '' : weakHeadline(d.headline, read, story);
    // gen-angles: a repeat is the same story angle (the director's label) or a
    // reworded line ("...LOOK TAME" / "...LOOK MILD"), not only near-identical words.
    const dup = directions.slice(0, i).some(o => sameAngle(o, d));
    // Soft: a slice of the brief, or a name tag; a director line replaces it when one is left.
    const soft = !hard && !dup && ((d.source !== 'director' && echoesBrief(d.headline, read)) || (tag && Boolean(weakHeadline(d.headline, read, story))));
    if (!hard && !dup && !soft) { delete d.weakHeadline; return; }
    const ok = (h, angle = '') => !directions.some(o => o !== d && sameAngle(o, { headline: h, angle })) && !repeatsNumber({ ...d, headline: h }, read, inputsFor({ ...d, headline: h }, read, assets)) && COMPOSE.fits(d.archetype, inputsFor({ ...d, headline: h }, read, assets));
    const why = hard || (dup ? 'repeats another design\'s angle' : 'copies the brief');
    const spare = pool.find(sp => sp.story === (story?.id || d.story) && ok(sp.text, sp.angle));
    const team = read.teams.find(t => story?.teams?.includes(t.id));
    const take = (text, from, angle = '') => {
      review.fixed.push({ check: dup ? 'angle' : 'headline', what: `${d.id}: "${d.headline}" -> "${text}" (${why}; ${from})` });
      d.headline = text;
      d.headlineFrom = from;
      d.angle = angle;
      d.highlight = [];
      if (d.source !== 'director') d.kicker = kickerFor(read, story, team, text);
      delete d.weakHeadline;
    };
    if (spare) { pool = pool.filter(sp => sp !== spare); take(spare.text, 'director', spare.angle || ''); return; }
    if (soft && !tag) return;
    if (story) {
      const long = ['cover', 'extra', 'lifestyle'].includes(familyOf(d.archetype));
      const readings = [
        ...codeHeadline(story.text, story, read, { all: true, long }),
        ...codeHeadline(beforeNumbers(story.text, read.facts.filter(f => f.story === story.id)), story, read, { all: true, long }),
        ...clauseReadings(story.text, read),
        // A quote story: the speaker's own words (2-9 words) are an ES headline.
        ...(read.quotes || []).filter(q => q.story === story.id).map(q => clean(q.text).replace(/[“”"]/g, '').replace(/[.]+$/, '')).filter(q => q.split(' ').length >= 2 && q.split(' ').length <= 9),
      ];
      // A reading no other design uses; else (code-only runs) one that only
      // overlaps another look's line, never the same words twice.
      const exact = h => !directions.some(o => o !== d && squash(o.headline) === squash(h)) && !repeatsNumber({ ...d, headline: h }, read, inputsFor({ ...d, headline: h }, read, assets)) && COMPOSE.fits(d.archetype, inputsFor({ ...d, headline: h }, read, assets));
      const alt = readings.find(h => !weakHeadline(h, read, story) && ok(h)) || (hard ? readings.find(h => !weakHeadline(h, read, story) && exact(h)) : '');
      if (alt) { take(alt, 'code'); return; }
      // The set's only cut-out-led design is never lost to its headline: a
      // reading another look also uses is better than no cut-out design.
      if (hard && d.cutoutLed && !directions.some(o => o !== d && o.cutoutLed)) {
        const fits = h => COMPOSE.fits(d.archetype, inputsFor({ ...d, headline: h }, read, assets)) && !repeatsNumber({ ...d, headline: h }, read, inputsFor({ ...d, headline: h }, read, assets));
        const any = [read.headline, ...readings].filter(Boolean).find(h => !weakHeadline(h, read, story) && fits(h));
        if (any) { take(any, 'code'); return; }
      }
    }
    // A near-repeat on another look with nothing better stays (code-only runs:
    // no director lines); a bare name or a cut-off brief never does.
    if (hard) d.weakHeadline = why;
  });
  return pool;
}
// The story's whole clauses (4-10 words), cut at a clause break or before a
// number that is not a fact ("Eagles host Cowboys on Thanksgiving | in 2026").
function clauseReadings(text, read = {}) {
  const flat = clean(unquote(text)).replace(/[“”"]/g, '');
  const grounded = new Set((read.facts || []).flatMap(f => digitsIn(f.text)));
  const cuts = [];
  const re = new RegExp(CLAUSE_BREAK.source, 'gi');
  let m;
  while ((m = re.exec(flat))) { if (!m[0].length) { re.lastIndex += 1; continue; } cuts.push(m.index); }
  flat.replace(/\s(?=[$#]?\d)/g, (x, i) => { cuts.push(i); return x; });
  const out = [];
  [...new Set(cuts)].sort((a, b) => a - b).forEach(i => {
    const words = flat.slice(0, i).replace(/[,;:]+$/, '').split(' ').filter(Boolean);
    while (words.length > 1 && WEAK_TAIL.test(words[words.length - 1].replace(/[^A-Za-z']/g, ''))) words.pop();
    const h = words.join(' ');
    if (words.length >= 4 && words.length <= 10 && digitsIn(h).every(d => grounded.has(d))) out.push(h);
  });
  return [...new Set(out)];
}
// gen-set: type-only designs. When a named person has ES photos, a design
// with no photo or cut-out is type-only (at most one a set). With no photos
// at all, the plain type posters (focal "type") are the ones to keep few.
const namedPhotos = (read, assets) => (read.people || []).some(person => (assets.photos?.[person] || []).length);
function typeOnly(d, read, assets) {
  const scene = d.candidates?.[0] || sceneOf(d, read, assets);
  if (usesPhoto(scene)) return false;
  return namedPhotos(read, assets) || COMPOSE.BY_ID[d.archetype]?.focal === 'type';
}
// The ES look, checked in code (the rules Layout AI's validator holds,
// frameup-layout-ai-core.js esLook): photo-led when photos exist, the photo
// covering 40%+ of the canvas (a cut-out counts as the photo).
function esLookCheck(scene, dir = {}, read = {}, assets = {}) {
  const out = [];
  if (!scene) return out;
  const person = dir.person || (read.stories || []).find(st => st.id === dir.story)?.people?.[0] || '';
  const layers = scene.layers || [];
  if (namedPhotos(read, assets) && !usesPhoto(scene)) {
    const who = person && (assets.photos?.[person] || []).length ? person : (read.people || []).find(p => (assets.photos?.[p] || []).length);
    out.push({ rule: 'es-photo', level: 'error', msg: `${who} has ES photos but this design is type-only; ES posts are photo-led.` });
  } else if (usesPhoto(scene) && !layers.some(l => l.type === 'cutout') && LAI?.photoShare && (scene.size?.w || 1080) === 1080 && (scene.size?.h || 1350) === 1350) {
    const share = LAI.photoShare(layers.filter(l => l.role !== 'art' && !String(l.src || '').startsWith('proc:')));
    if (share < LAI.MIN_PHOTO_SHARE) out.push({ rule: 'es-photo-share', level: 'warn', msg: `The photo shows on ${Math.round(share * 100)}% of the canvas; ES posts give it at least ${Math.round(LAI.MIN_PHOTO_SHARE * 100)}%.` });
  }
  return out;
}

async function runArtDirector({ read, assets, steer = {}, want = 4, lessons = [], avoid = [], track = null, timeoutMs = 20000, tier = artDirectorTier() } = {}) {
  const result = { directions: [], dropped: [], headlines: [], cost: 0, model: '', source: 'none', calls: 0, escalated: false, refs: 0 };
  try {
    const { aiText, isBudgetError } = gateway();
    const effort = directorEffort();
    const ask = async (askTier, ms = timeoutMs) => {
      result.calls += 1;
      const request = directorRequest(read, assets, { steer, want, lessons, avoid });
      // gen-set: the director sees real ES posts (the request first, then the
      // references, closest to the answer). Small JPEGs, 4 images.
      const refs = directorRefContent(read);
      result.refs = refs.filter(b => b.type === 'image').length;
      const reply = await aiText({
        tier: askTier,
        system: DIRECTOR_SYSTEM(),
        cacheSystem: true,
        messages: refs.length
          ? [{ role: 'user', content: request }, { role: 'assistant', content: 'Understood. Show me the ES references first.' }, { role: 'user', content: refs }]
          : [{ role: 'user', content: request }],
        effort,
        // Room for a fuller answer at medium effort (a cut-off reply falls back a tier).
        // gen-angles: +150 for the angle list and each line's angle label (~100 tokens used).
        maxTokens: (effort === 'low' ? 1950 : 2550) + 400 * Math.max(0, want - 4),
        timeoutMs: ms,
        track: track ? { ...track, feature: 'generate-creative-director' } : undefined,
      });
      result.cost += Number(reply.cost) || 0;
      result.model = reply.model || '';
      const parsed = extractJson(reply.text);
      return { ...validateDirections(parsed, read, assets, { want }), headlines: spareHeadlines(parsed, read) };
    };
    let judged = { directions: [], dropped: [] };
    try {
      judged = await ask(tier === 'auto' ? 'main' : tier, tier === 'best' || tier === 'top' ? Math.max(timeoutMs, 40000) : timeoutMs);
      result.source = 'director';
    } catch (error) {
      if (isBudgetError?.(error)) return { ...result, source: 'budget' };
      // gen4: Sonnet slow or down: Haiku once (inside the per-step budget).
      // gen5: Opus slow or down: Sonnet, then Haiku.
      for (const next of tier === 'top' ? ['best', 'main'] : tier === 'best' ? ['main'] : []) {
        try { judged = await ask(next, timeoutMs); result.source = 'director'; result.fellBack = next; break; } catch (e) { if (isBudgetError?.(e)) return { ...result, source: 'budget' }; }
      }
    }
    // Auto: escalate once when the cheap plan is thin after the code checks.
    if (tier === 'auto' && judged.directions.length < Math.min(want, 2)) {
      try {
        const better = await ask('best');
        if (better.directions.length >= judged.directions.length) {
          judged = { directions: better.directions, dropped: [...judged.dropped, ...better.dropped], headlines: better.headlines?.length ? better.headlines : judged.headlines };
          result.escalated = true;
          result.source = 'director';
        }
      } catch (error) {
        if (isBudgetError?.(error) && !judged.directions.length) return { ...result, source: 'budget' };
      }
    }
    Object.assign(result, judged, { source: judged.directions.length ? (result.escalated ? 'sonnet-escalated' : 'director') : 'none' });
  } catch (error) {
    result.source = 'none';
  }
  return result;
}

// ─── gen-variety: one cheap director repair turn ──────────────────────────
// Owner (2026-12-01): fresh sets every run. When the director's set fails a
// set check (too few designs survived validation, a repeated layout
// structure, no cut-out lead for a named star with a cut-out, nothing that
// can be light), the director gets ONE short repair turn on the cheap tier
// (Haiku, ~$0.003-0.006) with the exact failures, the looks still open (fit
// the brief, not shown last run, structure not in the set) and asks for the
// missing designs only. Validated like every director reply; the code's swaps
// stay as the fallback. GENERATE_DIRECTOR_REPAIR=0 switches it off.
const directorRepairOn = () => String(process.env.GENERATE_DIRECTOR_REPAIR || '') !== '0';
// gen-angles: designs that repeat an earlier design's story angle.
const angleRepeats = directions => directions.filter((d, i) => directions.slice(0, i).some(o => sameAngle(o, d)));
function setProblems(directions, read, assets, want, spares = []) {
  const problems = [];
  if (directions.length < want) problems.push(`only ${directions.length} of ${want} designs passed the checks`);
  const structs = directions.map(d => structureOf(d.archetype));
  if (new Set(structs).size < structs.length) problems.push('two designs share a layout structure');
  const withCut = (read.people || []).find(p => (assets.photos?.[p] || []).some(ph => assets.cutouts?.[ph.src] && cutoutable(ph)));
  if (withCut && directions.length && !directions.some(d => d.cutout && usesCutout(sceneOf(d, read, assets)))) problems.push(`no design leads with ${withCut}'s cut-out (a stats or cover look that draws it)`);
  if (directions.length >= 2 && !directions.some(d => tonesOf(d.archetype).some(isLightTone))) problems.push('no design can take a light tone (light, paper or editorial)');
  // gen-angles: a repeated angle the director's spare lines cannot replace
  // (spares on fresh angles are free; the repair turn only when they run out).
  const repeats = angleRepeats(directions);
  const fresh = (spares || []).filter(sp => !directions.some(d => sameAngle(d, sp)));
  if (repeats.length > fresh.length) problems.push(`two designs tell the same story angle ("${repeats[0].headline}")`);
  return problems;
}
// The looks the repair may use: strong, fit the brief, not last run's, not in the set.
function openLooks(read, assets, directions) {
  const fit = fittingLooks(read, assets);
  const usedArch = new Set(directions.map(d => d.archetype));
  // One type-only look a set when photos exist.
  if (directions.some(d => fit.typeOnly.has(d.archetype))) fit.typeOnly.forEach(id => fit.delete(id));
  const usedStruct = new Set(directions.map(d => structureOf(d.archetype)));
  return lookOrder(read, [...fit]).filter(id => !usedArch.has(id) && !excluded(read, id)).map(id => ({ id, layout: structureOf(id), family: familyOf(id), tones: tonesOf(id), fresh: !usedStruct.has(structureOf(id)) }))
    .sort((a, b) => Number(b.fresh) - Number(a.fresh)).slice(0, 12);
}
async function directorRepair({ read, assets, directions = [], want = 4, track = null, timeoutMs = 15000, spares = [] } = {}) {
  const out = { ran: false, added: 0, replaced: 0, cost: 0, problems: [], model: '', error: '' };
  if (!directorRepairOn()) return out;
  out.problems = setProblems(directions, read, assets, want, spares);
  if (!out.problems.length) return out;
  const open = openLooks(read, assets, directions);
  if (!open.length) return out;
  // Missing designs are added; a set at full count replaces its last design.
  const slots = Math.max(1, want - directions.length);
  // gen-angles: a repeated angle replaces the design that repeats it.
  const replace = directions.length >= want ? (angleRepeats(directions).find(() => out.problems.some(p => /same story angle/.test(p))) || directions[directions.length - 1]) : null;
  const keep = replace ? directions.filter(d => d !== replace) : directions;
  const photoList = Object.entries(assets.photos || {}).flatMap(([person, list]) => list.map((p, i) => ({ id: p.id || `${person}#${i + 1}`, person, cutout: Boolean(assets.cutouts?.[p.src]) })));
  const usedPhotos = new Set(keep.filter(d => d.photo).map(d => d.photo.id).filter(Boolean));
  const system = [
    'You repair one EssentiallySports (ES) Instagram design set. Reply with JSON only.',
    'Each direction: {"story":"s1","angle":"2-5 word story angle","archetype":"<one of the open looks>","name":"2-4 words","headline":"2-8 words from the story","kicker":"","highlight":[""],"numberFact":"","factIds":[],"label":"","tone":"<one of the look\'s tones>","photo":"<photo id>","note":""}',
    'Rules: only the open looks listed; a layout structure the set does not have yet; a photo no other design uses; a story angle the set does not tell yet (not a reworded headline of the set); the photo shows the person the headline names first; numbers only by fact id; never invent facts; no emojis or hashtags; headline never the brief cut off mid-clause.',
  ].join('\n');
  const request = [
    `Brief: ${read.brief.slice(0, 600)}`,
    `Stories: ${JSON.stringify(read.stories.map(s => ({ id: s.id, text: s.text.slice(0, 300), people: s.people })))}`,
    read.facts.length ? `Facts: ${JSON.stringify(read.facts.filter(f => isStat(f, 2)).slice(0, 12).map(f => ({ id: f.id, story: f.story, kind: f.kind, text: f.text, label: f.label })))}` : '',
    `Photos: ${JSON.stringify(photoList.filter(p => !usedPhotos.has(p.id)).slice(0, 10))}`,
    `The set keeps: ${JSON.stringify(keep.map(d => ({ archetype: d.archetype, layout: structureOf(d.archetype), angle: d.angle || '', headline: d.headline, tone: d.tone || '' })))}`,
    `What failed: ${out.problems.join('; ')}.`,
    `Open looks: ${JSON.stringify(open)}`,
    `Return {"directions":[...]} with exactly ${replace ? 1 : slots} new direction${(replace ? 1 : slots) === 1 ? '' : 's'} that fix what failed.`,
  ].filter(Boolean).join('\n');
  out.ran = true;
  try {
    const { aiText } = gateway();
    const reply = await aiText({ tier: 'main', system, messages: [{ role: 'user', content: request }], maxTokens: 700, timeoutMs, track: track ? { ...track, feature: 'generate-creative-director-repair' } : undefined });
    out.cost = Number(reply.cost) || 0;
    out.model = reply.model || '';
    const parsed = extractJson(reply.text);
    const raw = (Array.isArray(parsed?.directions) ? parsed.directions : []).filter(r => !keep.some(d => d.archetype === r?.archetype) && !excluded(read, String(r?.archetype || '')));
    // Validated with the kept set's looks, structures and photos already taken.
    const { directions: fresh } = validateDirections({ directions: [...keep.map(d => ({ ...d, photo: d.photo?.id || '' })), ...raw] }, read, assets, { want: keep.length + (replace ? 1 : slots) });
    const keepStructs = new Set(keep.map(d => structureOf(d.archetype)));
    const novel = fresh.filter(d => !keep.some(k => k.archetype === d.archetype));
    const freshAngle = novel.filter(d => !keep.some(k => sameAngle(k, d)));
    // A repair for a repeated angle that repeats one again changes nothing.
    const pool = freshAngle.length ? freshAngle : out.problems.some(p => /same story angle/.test(p)) && replace && angleRepeats(directions).includes(replace) ? [] : novel;
    const added = (pool.some(d => !keepStructs.has(structureOf(d.archetype))) ? pool.filter(d => !keepStructs.has(structureOf(d.archetype))) : pool).map(d => ({ ...d, source: 'director', repaired: true }));
    if (!added.length) return out;
    if (replace) {
      directions[directions.indexOf(replace)] = { ...added[0], id: replace.id };
      out.replaced = 1;
    } else {
      added.slice(0, slots).forEach(d => directions.push({ ...d, id: `d${directions.length + 1}` }));
      out.added = Math.min(slots, added.length);
    }
  } catch (error) {
    out.error = String(error?.code || error?.message || error).slice(0, 80);
  }
  return out;
}

// ─── gen-variety: the Layout AI wildcard slot (GENERATE_WILDCARD) ────────
// Off by default (minimal-cost rule). On: when the brief's open catalogue is
// nearly used up (fewer than 2 strong looks left after the set and the
// exclusion), or always with GENERATE_WILDCARD=always, Layout AI
// (_layout-ai.js design, Opus) authors ONE new layout for this brief. It ships
// only if it passes Layout AI's own validate / esLook (photo share, faces
// clear, overlays, logo and swipe zones), the composer's checkScene, and the
// Acumin-Black-only rule after every text layer is set in the pill face (then
// validated again). It replaces the last code-planned design. Cost: one
// design call ~$0.065 (Opus, ~5k in / 2.2k out), plus a repair ~$0.06 when the
// first spec fails; $0 when off.
const wildcardOn = (value = process.env.GENERATE_WILDCARD) => /^(1|on|true|yes|always)$/i.test(String(value || '').trim());
async function layoutWildcard({ read, assets, directions = [], want = 4, track = null, deps = {} } = {}) {
  const out = { ran: false, used: false, cost: 0, why: '' };
  if (!wildcardOn()) return out;
  const always = /^always$/i.test(String(process.env.GENERATE_WILDCARD || '').trim());
  const left = openLooks(read, assets, directions).filter(l => l.fresh).length;
  if (!always && left >= 2) { out.why = 'catalogue still open'; return out; }
  let LAYOUT_AI = deps.layoutAi || null;
  try { LAYOUT_AI = LAYOUT_AI || require('./_layout-ai.js'); } catch (error) { out.why = 'no layout ai'; return out; }
  const aiCall = deps.aiCall || (args => require('./_ai-call.js').aiCall({ ...args, fallbackTier: 'best' }));
  const person = (read.people || []).find(p => (assets.photos?.[p] || []).length) || read.people?.[0] || '';
  const usedPhotos = new Set(directions.filter(d => d.photo).map(d => photoKey(d.photo.src)));
  const photos = (assets.photos?.[person] || []).filter(p => !usedPhotos.has(photoKey(p.src))).concat(assets.photos?.[person] || []).slice(0, 4)
    .map(p => ({ url: p.src, src: p.src, person, verified: p.verified !== false, ...framing(p), ...(p.width ? { width: p.width, height: p.height } : {}) }));
  out.ran = true;
  try {
    const res = await LAYOUT_AI.design({ brief: read.brief, photos, subject: person, count: 1, track: { ...(track || {}), feature: LAYOUT_AI.FEATURE }, deps: { aiCall }, timeoutMs: 40000 });
    out.cost = Number(res?.costUsd) || 0;
    const layout = (res?.layouts || [])[0];
    if (!layout?.scene) { out.why = 'no layout'; return out; }
    const scene = JSON.parse(JSON.stringify(layout.scene));
    // Acumin Black only: every text layer in the pill face, then Layout AI's checks again.
    (scene.layers || []).forEach(l => { if (l.font) l.font = 'pill'; });
    const LAYOUT = LAI || require('../../frameup-layout-ai-core.js');
    const again = res.dataModel ? LAYOUT.validate(scene, res.dataModel) : { errors: [] };
    if (again.errors?.length) { out.why = `layout check: ${again.errors[0]?.msg || again.errors[0]?.rule || 'failed'}`.slice(0, 120); return out; }
    const checked = COMPOSE.checkScene(again.scene || scene, { facts: read.facts.map(f => ({ id: f.id, text: f.text })).concat([{ id: 'brief', text: read.brief }]) });
    if (!checked.ok) { out.why = `checkScene: ${checked.errors[0]?.msg || 'failed'}`.slice(0, 120); return out; }
    const target = [...directions].reverse().find(d => d.source === 'code' && !d.cutoutLed && !(isLightTone(d.tone) && directions.filter(x => isLightTone(x.tone)).length < 2));
    if (!target) { out.why = 'no code design to replace'; return out; }
    const id = target.id;
    const sc = { ...checked.scene, id: `${id}c1`, archetype: 'layout-ai', archetypeName: `Layout AI: ${layout.name || layout.structure}` };
    directions[directions.indexOf(target)] = {
      ...target, archetype: 'layout-ai', archetypeName: sc.archetypeName, source: 'wildcard', structure: layout.structure, headline: res.data?.headline || target.headline,
      candidates: [sc], input: null, note: layout.why || 'A layout FrameUp designed for this brief.', critique: { strengths: [], improvements: [], nextTime: '' },
    };
    out.used = true;
    out.structure = layout.structure;
  } catch (error) {
    out.why = String(error?.message || error).slice(0, 120);
  }
  return out;
}

// ─── 5b. The set review (code, free) ──────────────────────────────────────
// A person cut-out comes from an action or portrait shot (the asset service's
// kind), never a crowd, venue or object photo.
const cutoutable = p => !['crowd', 'venue', 'object'].includes(String(p?.kind || ''));
const sceneOf = (d, read, assets) => {
  try { return COMPOSE.build(d.archetype, inputsFor(d, read, assets), 0); } catch (error) { return null; }
};
// A named person with a cut-out: at least one design leads with it (the ES
// board's stat posts and covers). Upgrades a design about them in place, else
// swaps the weakest design for a cut-out archetype from another ES family.
function ensureCutoutLed(directions, read, assets) {
  const named = read.people.filter(person => (assets.photos?.[person] || []).some(p => assets.cutouts?.[p.src] && cutoutable(p)));
  directions.forEach(d => { d.cutoutLed = usesCutout(sceneOf(d, read, assets)); });
  if (!named.length) return named.length ? 'kept' : 'no-cutout';
  if (directions.some(d => d.cutoutLed)) return 'kept';
  const usedPhotos = new Set(directions.filter(d => d.photo && usesPhoto(sceneOf(d, read, assets))).map(d => photoKey(d.photo.src)));
  for (const person of named) {
    // The best cut-out first (the asset service's rank); crowd / venue / object shots never.
    const pool = (assets.photos[person] || []).filter(p => assets.cutouts[p.src] && cutoutable(p))
      .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
    if (!pool.length) continue;
    const photo = pool.find(p => !usedPhotos.has(photoKey(p.src))) || pool[0];
    const withCut = (d, pick = photo) => ({ ...d, person, photo: { ...pick, person }, cutout: { src: assets.cutouts[pick.src] } });
    // 1. In place: a design about this person whose archetype draws a cut-out
    // when it has one; a design already holding the best photo goes first.
    for (const pick of pool) {
      const holders = directions.filter(d => d.photo && photoKey(d.photo.src) === photoKey(pick.src));
      if (usedPhotos.has(photoKey(pick.src)) && !holders.length) continue;
      const order = [...holders, ...(usedPhotos.has(photoKey(pick.src)) ? [] : directions.filter(d => !holders.includes(d)))];
      for (const d of order) {
        const story = read.stories.find(s => s.id === d.story);
        if (!(story?.people || []).includes(person) && d.person !== person) continue;
        const next = withCut(d, pick);
        const input = inputsFor(next, read, assets);
        if (COMPOSE.fits(d.archetype, input) && usesCutout(sceneOf(next, read, assets))) {
          Object.assign(d, { person, photo: next.photo, cutout: next.cutout, cutoutLed: true });
          return `upgraded ${d.id} (${d.archetype}) to lead with ${person}'s cut-out`;
        }
      }
    }
    // 2. Swap: a cut-out archetype from a family the set lacks, replacing the
    // design whose family repeats, else the last code-planned design, else the last.
    const story = read.stories.find(s => (s.people || []).includes(person)) || read.stories[0];
    if (!story) continue;
    const families = directions.map(d => familyOf(d.archetype));
    const target = directions.length < 1 ? null
      : [...directions].reverse().find(d => families.filter(f => f === familyOf(d.archetype)).length > 1)
        || [...directions].reverse().find(d => d.source === 'code' && !(d.photo && !d.cutout))
        || directions[directions.length - 1];
    const order = lookOrder(read, [...new Set([...PRIORITY.person, ...COMPOSE.ARCHETYPES.map(a => a.id)])]);
    const usedArch = new Set(directions.filter(d => d !== target).map(d => d.archetype));
    const otherFamilies = new Set(directions.filter(d => d !== target).map(d => familyOf(d.archetype)));
    // gen-variety: last run's looks only when no other cut-out look fits.
    const tryArch = (strict, fresh = false) => order.find(id => {
      if (usedArch.has(id) || (strict && otherFamilies.has(familyOf(id))) || (fresh && (excluded(read, id) || tierOf(id) > 2))) return false;
      const skel = withCut({ ...directionSkeleton(read, story, id, assets, { photos: new Set(), headline: true }), id: target?.id || 'd1', source: 'code' });
      const input = inputsFor(skel, read, assets);
      return COMPOSE.fits(id, input) && !repeatsNumber(skel, read, input) && usesCutout(sceneOf(skel, read, assets));
    });
    const arch = tryArch(true, true) || tryArch(false, true) || tryArch(true) || tryArch(false);
    if (!arch) continue;
    const fresh = withCut({ ...directionSkeleton(read, story, arch, assets, { photos: new Set(), headline: true }), source: 'code', note: '' });
    fresh.cutoutLed = true;
    if (target) {
      const at = directions.indexOf(target);
      directions[at] = { ...fresh, id: target.id };
      return `swapped ${target.id} (${target.archetype}) for ${arch} with ${person}'s cut-out`;
    }
    directions.push({ ...fresh, id: 'd1' });
    return `added ${arch} with ${person}'s cut-out`;
  }
  return 'no-fit';
}

// Image-led when a person is named and ES has photos of them: at least half
// the set shows real photography (the board: photos on almost every post).
function ensureImageLed(directions, read, assets) {
  const named = read.people.filter(person => (assets.photos?.[person] || []).length);
  if (!named.length || directions.length < 2) return [];
  const done = [];
  const shows = d => usesPhoto(sceneOf(d, read, assets));
  // gen-set: at least half show photography, and at most ONE design is type-only.
  const need = () => Math.max(Math.ceil(directions.length / 2) - directions.filter(shows).length, directions.filter(d => !shows(d)).length - 1);
  let guard = directions.length;
  while (need() > 0 && guard > 0) {
    guard -= 1;
    // Photos only count as used where a design actually shows them.
    const usedPhotos = new Set(directions.filter(d => d.photo && shows(d)).map(d => photoKey(d.photo.src)));
    const families = directions.map(d => familyOf(d.archetype));
    // Replace a design with no photo: a repeated family first, then type-only covers, then the last.
    const bare = directions.filter(d => !shows(d));
    const target = [...bare].reverse().find(d => families.filter(f => f === familyOf(d.archetype)).length > 1)
      || [...bare].reverse().find(d => COMPOSE.BY_ID[d.archetype]?.focal === 'type')
      || bare[bare.length - 1];
    if (!target) break;
    const others = directions.filter(d => d !== target);
    const usedArch = new Set(others.map(d => d.archetype));
    const otherFamilies = new Set(others.map(d => familyOf(d.archetype)));
    let swapped = null;
    for (const person of named) {
      const photo = (assets.photos[person] || []).find(p => !usedPhotos.has(photoKey(p.src)));
      if (!photo) continue;
      const story = read.stories.find(st => (st.people || []).includes(person)) || read.stories[0];
      const order = lookOrder(read, [...new Set([...PRIORITY.person, ...COMPOSE.ARCHETYPES.map(a => a.id)])]);
      const build = id => {
        const skel = { ...directionSkeleton(read, story, id, assets, { photos: new Set(), headline: true }), person, photo: { ...photo, person }, cutout: assets.cutouts?.[photo.src] ? { src: assets.cutouts[photo.src] } : null, source: 'code', note: '' };
        // gen-set: the replaced design's own director headline carries over when it fits the new look.
        if (target.source === 'director' && target.story === skel.story && target.headline) {
          const mine = { ...skel, headline: target.headline, factIds: [...new Set([...(skel.factIds || []), ...(target.factIds || [])])] };
          const inMine = inputsFor(mine, read, assets);
          if (COMPOSE.fits(id, inMine) && !repeatsNumber(mine, read, inMine)) Object.assign(skel, { headline: target.headline, headlineFrom: 'director', kicker: '' });
        }
        const input = inputsFor(skel, read, assets);
        return COMPOSE.fits(id, input) && !repeatsNumber(skel, read, input) && usesPhoto(sceneOf(skel, read, assets)) ? skel : null;
      };
      // gen-variety: last run's looks only when nothing else shows the photo.
      for (const [strict, fresh] of [[true, true], [false, true], [true, false], [false, false]]) {
        const id = order.find(a => !usedArch.has(a) && (!strict || !otherFamilies.has(familyOf(a))) && (!fresh || (!excluded(read, a) && tierOf(a) <= 2)) && build(a));
        if (id) { swapped = build(id); break; }
      }
      if (swapped) break;
    }
    if (!swapped) break;
    const at = directions.indexOf(target);
    directions[at] = { ...swapped, id: target.id, cutoutLed: usesCutout(sceneOf(swapped, read, assets)) };
    done.push(`swapped ${target.id} (${target.archetype}) for ${swapped.archetype} with ${swapped.person}'s photo`);
  }
  return done;
}

function dedupeHeadlines(directions, read, assets, review) {
  // Each design says something of its own: a code headline used twice takes
  // the next reading of its story (a shorter clause, the words before the
  // numbers, the name). The director's own headlines are left as written.
  const seen = new Set();
  directions.forEach(d => {
    const key = squash(d.headline);
    if (!seen.has(key) || d.source === 'director') { seen.add(key); return; }
    const story = read.stories.find(st => st.id === d.story) || read.stories[0];
    if (!story) return;
    // Story readings first, then the brief's own headline, then the name.
    const names = [story.people?.[0], story.subject].filter(Boolean);
    const long = ['cover', 'extra', 'lifestyle'].includes(familyOf(d.archetype));
    const options = [
      ...codeHeadline(story.text, story, read, { all: true, long, turnMax: tierOf(d.archetype) === 1 ? 0 : 10 }),
      ...codeHeadline(beforeNumbers(story.text, read.facts.filter(f => f.story === story.id)), story, read, { all: true, long, turnMax: tierOf(d.archetype) === 1 ? 0 : 10 }),
    ].filter(h => !names.includes(h)).concat(read.headline && story.id === read.stories[0]?.id ? [read.headline] : [], long ? [] : names)
      // gen4: a league or sport alone ("MLB") is a tag, never a headline.
      .filter(h => !(read.teams.some(t => squash(t.name) === squash(h) || squash(t.full || '') === squash(h)) || squash(h) === squash(read.sport)));
    const keepsTurn = h => keepsTurnOf(d.headline, h);
    const fitsLook = h => tierOf(d.archetype) === 1 || h.split(' ').length <= 10;
    const next = options.find(h => !seen.has(squash(h)) && keepsTurn(h) && fitsLook(h) && !repeatsNumber({ ...d, headline: h }, read, inputsFor(d, read, assets)) && COMPOSE.fits(d.archetype, inputsFor({ ...d, headline: h }, read, assets)));
    if (next) {
      review.fixed.push({ check: 'headline-variety', what: `${d.id}: "${d.headline}" -> "${next}"` });
      d.headline = next;
      d.kicker = kickerFor(read, story, read.teams.find(t => story.teams?.includes(t.id)), next);
    }
    seen.add(squash(d.headline));
  });
}

function designSet(directions, read, assets) {
  const review = { fixed: [], dropped: [] };
  const cut = ensureCutoutLed(directions, read, assets);
  if (/^(?:upgraded|swapped|added)/.test(cut)) review.fixed.push({ check: 'cutout-led', what: cut });
  ensureImageLed(directions, read, assets).forEach(what => review.fixed.push({ check: 'image-led', what }));
  directions.forEach(d => { d.cutoutLed = usesCutout(sceneOf(d, read, assets)); });
  dedupeHeadlines(directions, read, assets, review);
  const before = directions.map(d => d.tone || '');
  assignTones(directions, varietyOf(read));
  directions.forEach((d, i) => { if (before[i] && before[i] !== d.tone) review.fixed.push({ check: 'tone-variety', what: `${d.id} ${before[i]} -> ${d.tone}` }); });
  return review;
}

// Holes: candidates with an empty quadrant drop when a full one exists; when
// none is full, the composer's fixes (bigger number / headline) get one try.
function fillCheck(d, review) {
  if (!d.candidates?.length) return;
  const holes = d.candidates.map(sc => emptyQuadrants(sc));
  if (holes.some(h => !h.length)) {
    const before = d.candidates.length;
    d.candidates = d.candidates.filter((sc, i) => !holes[i].length);
    if (d.candidates.length < before) review.fixed.push({ check: 'empty-areas', what: `${d.id}: dropped ${before - d.candidates.length} candidate(s) with an empty area` });
    return;
  }
  const fixed = d.candidates.map(sc => {
    for (const name of ['bigger-number', 'bigger-headline']) {
      try {
        const next = COMPOSE.applyFix(JSON.parse(JSON.stringify(sc)), name);
        if (next && !emptyQuadrants(next).length && COMPOSE.checkScene(next, { facts: sc.facts }).ok) return { ...next, fixApplied: name };
      } catch (error) { /* keep */ }
    }
    return null;
  });
  if (fixed.some(Boolean)) {
    d.candidates = fixed.filter(Boolean);
    review.fixed.push({ check: 'empty-areas', what: `${d.id}: ${d.candidates[0].fixApplied} filled an empty area` });
  } else {
    d.holes = holes[0];
  }
}

// Code critique the set needs (no AI): tone monotony, a named star with no
// cut-out-led design, holes. Each improvement carries a one-click fix op the
// design assistant already applies (palette flip, archetype swap, photo swap).
function setCritique(directions, read, assets, review) {
  // gen4: these are set problems, not suggestions for the person. They are
  // logged on the design (review.open) for the learning model, never shown
  // as "Apply: ..." chips (tones and cut-outs are fixed by designSet).
  const add = (d, text, fix) => {
    d.review = d.review || { autoFixed: [], suggestions: [] };
    d.review.open = [...(d.review.open || []), { text, fix }].slice(0, 4);
  };
  const tones = directions.map(d => d.tone);
  directions.forEach((d, i) => {
    if (tones.indexOf(d.tone) !== i && directions.length > 2) add(d, `Same ${d.tone} tone as another design in the set; flip it for variety.`, { op: 'palette', flip: true });
    if (d.holes?.length) add(d, `The ${d.holes.join(' and ')} area is empty; scale the focal element up.`, { op: 'fix', name: 'bigger-number' });
  });
  const named = read.people.filter(person => (assets.photos?.[person] || []).length);
  if (named.length && directions.length && !directions.some(d => d.cutoutLed)) {
    const d = directions.find(x => !usesPhoto(x.candidates?.[0])) || directions[0];
    const swap = (assets.photos[named[0]] || [])[0];
    add(d, `${named[0]} is named but no design leads with their photo or cut-out.`, swap ? { op: 'photo', src: swap.src } : { op: 'assist', instruction: `Lead with a photo of ${named[0]}.` });
  }
  return review;
}

// gen4 design-time fixes (owner: "those fixes must be applied WHILE designing").
// Every candidate's free-check issues that code can repair are repaired here
// (a coverage count as a stat, a garbled label, a faded photo, a long code
// headline), then the critique keeps only creative ideas for the person.
// Each design carries review = { autoFixed: [text], suggestions: [text] }.
const REPAIR_WORDS = /\b(?:photo|image|picture|murky|washed|faded|dark|blurry|label|colon|tag|kicker|logo|number|stat|unit|headline|contrast|readab|small|tiny|cut[- ]?out|crop|empty|space|gap|repeat|duplicate|typo|spelling|garbled|missing|clutter|tone|align|overlap|cover(?:s|ing)?)\b/i;
const CREATIVE = /^(?:try|what if|consider|a\s+\w+\s+version|make (?:it )?a carousel|swap to (?:a|the) [a-z -]*(?:layout|look|composition)|go (?:bolder|light|dark))/i;
function isCreativeIdea(text) {
  const t = clean(text);
  return t.length > 8 && CREATIVE.test(t) && !/\b(?:fix|missing|murky|washed|garbled|dropped|wrong|broken|cut off)\b/i.test(t);
}
function repairFor(item) {
  const fix = item?.fix || {};
  if (fix.op === 'remove' && fix.target?.type === 'number') return { op: 'drop-stat', nth: fix.target.nth || 0, issue: item.text };
  if (fix.op === 'text' && fix.target?.type === 'number') return { op: 'label', nth: fix.target.nth || 0, text: fix.text, issue: item.text };
  if (fix.op === 'fix' && COMPOSE.REPAIR_OPS.includes(fix.name)) return { op: fix.name, issue: item.text };
  if (fix.op === 'palette') return { op: 'flip-tone', issue: item.text };
  return null;
}
// What the person reads in "Fixed while designing: ..." (short, plain).
function fixedText(issue) {
  const t = clean(issue).replace(/\.$/, '');
  if (/not a stat about the story/i.test(t)) return 'removed a number that was not a real stat';
  if (/does not read as a stat label/i.test(t)) return 'rewrote a stat label';
  if (/small or faded/i.test(t)) return 'brightened a faded photo';
  if (/headline runs/i.test(t)) return 'shortened the headline';
  return t.charAt(0).toLowerCase() + t.slice(1);
}
function designTimeFixes(directions, read, assets, review) {
  directions.forEach(d => {
    const autoFixed = [];
    const story = read.stories.find(st => st.id === d.story) || read.stories[0];
    // A code headline over 7 words: the shorter reading of the same story.
    // gen5: boxed cover headlines hold up to 12 words, and a shorter reading
    // never drops the story's turn ("... AS UK SUPPLIERS WENT UNPAID").
    const longFamily = ['cover', 'extra', 'lifestyle'].includes(familyOf(d.archetype));
    const limit = longFamily ? 12 : 7;
    if (d.source !== 'director' && !d.usedHeadline && !d.locked && story && clean(d.headline).split(' ').length > limit) {
      // Board looks keep the turn; older looks keep their short lines (they cannot hold more).
      const keepsTurn = h => tierOf(d.archetype) > 1 || keepsTurnOf(d.headline, h);
      const shorter = codeHeadline(story.text, story, read, { all: true, long: longFamily }).find(h => h.split(' ').length >= 3 && h.split(' ').length <= limit && keepsTurn(h) && !weakHeadline(h, read, story) && !directions.some(o => o !== d && squash(o.headline) === squash(h)) && !repeatsNumber({ ...d, headline: h }, read, inputsFor({ ...d, headline: h }, read, assets)));
      if (shorter) {
        const was = d.headline;
        d.headline = shorter;
        const rebuilt = scenesFor(d, read, assets, Math.max(1, d.candidates.length));
        if (rebuilt.length) {
          d.candidates = rebuilt;
          d.input = inputsFor(d, read, assets);
          autoFixed.push('shortened the headline');
          review.fixed.push({ check: 'design-time', what: `${d.id}: headline "${was}" -> "${shorter}"` });
        } else d.headline = was;
      }
    }
    d.candidates = d.candidates.map(sc => {
      const crit = codeCritique(sc, d, read, assets);
      const repairs = crit.improvements.map(repairFor).filter(Boolean);
      if (!repairs.length) return sc;
      const res = COMPOSE.repair(sc, repairs, { input: d.input, photos: d.swaps || [], facts: sc.facts });
      res.applied.forEach(a => { const text = fixedText(a.issue); if (!autoFixed.includes(text)) autoFixed.push(text); });
      return res.scene;
    });
    if (d.candidates.some(sc => sc.repaired?.length)) review.fixed.push({ check: 'design-time', what: `${d.id}: ${autoFixed.join('; ')}` });
    // What is left for the person: creative ideas only (rare). Repairs that
    // code could not make are kept in review.open for the log, never as chips.
    const all = (d.critique?.improvements || []);
    const ideas = all.filter(i => isCreativeIdea(i.text)).slice(0, 1);
    const open = all.filter(i => !ideas.includes(i) && !(REPAIR_WORDS.test(i.text) && d.candidates.some(sc => (sc.repaired || []).includes(i.text))));
    d.critique = { strengths: d.critique?.strengths || [], improvements: ideas.map((i, k) => ({ ...i, id: `i${k + 1}`, fix: { op: 'assist', instruction: i.text } })), nextTime: d.critique?.nextTime || '' };
    d.review = { autoFixed, suggestions: ideas.map(i => i.text), open: [...(d.review?.open || []), ...open.map(i => ({ text: i.text, fix: i.fix }))].slice(0, 4) };
  });
}

// Light and dark mixed (the board is not all dark navy): when every design is
// dark, one swaps for a light board look that fits (light stat card, lifestyle
// editorial, listicle, bars), keeping its story, photo and cut-out.
const LIGHT_LOOKS = ['light-stat', 'editorial-feature', 'ranked-table', 'stat-bars', 'scoreboard', 'quote-card', 'bar-race'];
// gen-variety (live: the fixed list chose editorial-feature every time): a
// variety run orders its light candidates with the run's seed and recency
// (lookOrder: last run's looks last), keeps the set's layout structures
// different and picks the light tone with the seed. No seed: the old order.
function ensureLight(directions, { read, assets, review, finish }) {
  if (directions.length < 2 || directions.some(d => isLightTone(d.tone))) return;
  const v = varietyOf(read);
  const lightTone = id => {
    const list = tonesOf(id).filter(isLightTone);
    if (!v || list.length < 2) return list[0];
    return list[Math.floor(seededRank(v.seed, `light|${id}`) * list.length)];
  };
  // A design that can simply take a light tone first.
  const flippable = directions.filter(d => !d.cutoutLed && tonesOf(d.archetype).some(isLightTone));
  const flips = v ? [...flippable].sort((a, b) => seededRank(v.seed, `flip|${a.archetype}`) - seededRank(v.seed, `flip|${b.archetype}`)) : [...flippable].reverse().slice(0, 1);
  for (const flip of flips) {
    const was = flip.tone;
    flip.tone = lightTone(flip.archetype);
    finish(flip);
    if (flip.candidates.length) { review.fixed.push({ check: 'tone-variety', what: `${flip.id} ${was} -> ${flip.tone}` }); return; }
    flip.tone = was; finish(flip);
  }
  const used = new Set(directions.map(d => d.archetype));
  const pool = v ? lookOrder(read, STRONG_LOOKS().filter(id => tonesOf(id).some(isLightTone))) : LIGHT_LOOKS;
  for (const strict of v ? [true, false] : [false]) for (const d of [...directions].reverse()) {
    if (d.cutoutLed && directions.filter(x => x.cutoutLed).length < 2) continue;
    const others = directions.filter(x => x !== d);
    for (const id of pool.filter(a => !used.has(a))) {
      // Strict: a look this set does not already have the structure of, never last run's.
      if (strict && (excluded(read, id) || others.some(o => structureOf(o.archetype) === structureOf(id)))) continue;
      const tone = lightTone(id);
      if (!tone) continue;
      const next = lookExtras({ ...d, archetype: id, tone, note: '', critique: null }, read, assets);
      delete next.candidates;
      if (!COMPOSE.fits(id, inputsFor(next, read, assets)) || repeatsNumber(next, read, inputsFor(next, read, assets))) continue;
      finish(next);
      if (!next.candidates.length || next.holes?.length) continue;
      directions[directions.indexOf(d)] = next;
      review.fixed.push({ check: 'tone-variety', what: `${d.id}: ${d.archetype} -> ${id} (${tone}) so the set mixes light and dark` });
      return;
    }
  }
}

// gen-set (owner: "2 near-identical typographic posters"): topUp never clones.
// Missing designs come from other looks in the code plan, each with its own
// real headline; a second take of a look only with a genuinely different
// headline (a director spare, or another code reading) in another tone. When
// nothing new is left the set stays short, with a plain note.
const ordinalOf = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`;
function shortNote(made, want) {
  if (made >= want) return '';
  return `${made} strong design${made === 1 ? '' : 's'}; a ${ordinalOf(made + 1)} would repeat one.`;
}
function topUp(directions, { want, read, assets, review, finish, spares = [], repeat = true }) {
  const out = { spares: [...(spares || [])] };
  if (directions.length < want) {
    const base = planDeterministic(read, assets, { want: want + 12 });
    MEMORY.rankDirections?.(base, { sport: read.sport, ...varietyRank(read) }); // gen4-learning hook
    const usedArch = new Set(directions.map(d => d.archetype));
    const tones = new Set(directions.map(d => d.tone));
    const typeCap = namedPhotos(read, assets) ? 1 : Infinity;
    const typeCount = () => directions.filter(d => typeOnly(d, read, assets)).length;
    // Photo-led looks first, then the rest (graphic looks before plain type posters).
    const order = [...base].sort((a, b) => (typeOnly(a, read, assets) ? 1 : 0) - (typeOnly(b, read, assets) ? 1 : 0));
    for (const d of order) {
      if (directions.length >= want) break;
      if (usedArch.has(d.archetype)) continue;
      const support = tonesOf(d.archetype);
      const next = { ...d, id: `d${directions.length + 1}`, tone: support.find(t => !tones.has(t)) || support[0] };
      finish(next);
      if (!next.candidates.length) continue;
      if (typeOnly(next, read, assets) && typeCount() >= typeCap) continue;
      const was = next.headline;
      out.spares = fixHeadlines([...directions, next], read, assets, out.spares, review);
      // A weak line (a bare name, a cut brief) only to reach the floor (the count
      // minus one), when nothing better is left; never the same words twice.
      // gen-angles: never a line another design already says in other words (live: "...LOOK TAME" / "...LOOK MILD").
      if ((next.weakHeadline && directions.length >= Math.max(1, want - 1)) || directions.some(o => squash(o.headline) === squash(next.headline)) || (read.directed && directions.some(o => sameAngle(o, next)))) continue;
      if (next.headline !== was) { finish(next); if (!next.candidates.length) continue; }
      usedArch.add(next.archetype);
      tones.add(next.tone);
      directions.push(next);
      review.fixed.push({ check: 'count', what: `added ${next.archetype} to make ${want}` });
    }
    // Every other look is used: the same look again only with a different headline.
    // gen-final (2026-12-02): only when the catalogue that fits really has
    // fewer looks than the count (live: cover-boxes twice in a set of 4 while
    // other looks fit). The page's refill round fills the gap with new looks.
    const tried = new Set();
    const mayRepeat = repeat && directions.length < want && distinctFitCount(read, assets) < want;
    for (let k = 0; mayRepeat && directions.length < want && k < directions.length * 2; k += 1) {
      const src = directions[k % directions.length];
      if (!src || tried.has(src) || directions.filter(d => d.archetype === src.archetype).length >= 2) continue;
      tried.add(src);
      if (typeOnly(src, read, assets) && typeCount() >= typeCap) continue;
      const support = tonesOf(src.archetype);
      const tone = support.find(t => t !== src.tone && isLightTone(t) !== isLightTone(src.tone)) || support.find(t => t !== src.tone);
      if (!tone) continue;
      const story = read.stories.find(st => st.id === src.story) || read.stories[0];
      const long = ['cover', 'extra', 'lifestyle'].includes(familyOf(src.archetype));
      const options = [
        ...out.spares.filter(sp => sp.story === src.story).map(sp => ({ text: sp.text, spare: sp, angle: sp.angle || '' })),
        ...(story ? codeHeadline(story.text, story, read, { all: true, long }).map(text => ({ text })) : []),
      ];
      const probe = h => ({ ...src, headline: h });
      const pick = options.find(o => !weakHeadline(o.text, read, story) && (o.spare || !echoesBrief(o.text, read) || !directions.some(d => echoesBrief(d.headline, read)))
        && !directions.some(d => sameAngle(d, o)) && !repeatsNumber(probe(o.text), read, inputsFor(probe(o.text), read, assets)) && COMPOSE.fits(src.archetype, inputsFor(probe(o.text), read, assets)));
      if (!pick) continue;
      const next = { ...src, id: `d${directions.length + 1}`, tone, headline: pick.text, angle: pick.angle || '', headlineFrom: pick.spare ? 'director' : 'code', highlight: [], note: '', critique: null, source: 'code' };
      delete next.candidates;
      finish(next);
      if (!next.candidates.length) continue;
      if (pick.spare) out.spares = out.spares.filter(sp => sp !== pick.spare);
      directions.push(next);
      review.fixed.push({ check: 'count', what: `${src.archetype} again in ${tone} with its own headline ("${pick.text}") to make ${want}` });
    }
  }
  directions.forEach((d, i) => {
    const id = `d${i + 1}`;
    if (d.id !== id) { d.id = id; d.candidates = (d.candidates || []).map((sc, k) => ({ ...sc, id: `${id}c${k + 1}` })); }
  });
  return out;
}
function dropWeakHeadlines(directions, review, ctx = null) {
  // Dropping is the last resort: never below the count asked for minus one.
  const floor = Math.max(1, (ctx?.want || 1) - 1);
  [...directions].forEach(d => {
    if (!d.weakHeadline || directions.length <= floor) return;
    // A photo-led design with no headline of its own takes a type-only
    // design's line, and the type-only design goes (photos before posters).
    if (ctx && usesPhoto(d.candidates?.[0])) {
      const { read, assets, finish } = ctx;
      const bare = directions.find(o => o !== d && !o.weakHeadline && !usesPhoto(o.candidates?.[0]) && o.story === d.story);
      const probe = bare && { ...d, headline: bare.headline };
      if (bare && COMPOSE.fits(d.archetype, inputsFor(probe, read, assets)) && !repeatsNumber(probe, read, inputsFor(probe, read, assets))) {
        review.dropped.push({ check: 'headline', what: `${bare.id} (${bare.archetype}, type-only) made way: ${d.id} (${d.archetype}) takes "${bare.headline}" instead of "${d.headline}" (${d.weakHeadline})` });
        d.headline = bare.headline;
        d.highlight = [];
        delete d.weakHeadline;
        finish(d);
        directions.splice(directions.indexOf(bare), 1);
        return;
      }
    }
    directions.splice(directions.indexOf(d), 1);
    review.dropped.push({ check: 'headline', what: `${d.id} (${d.archetype}): "${d.headline}" is ${d.weakHeadline}` });
  });
}
// gen-set: at most one type-only design when photos exist (swap for a
// photo-led look, else drop), no design without a real headline (dropped
// while another design stands), photo- and cut-out-led designs first.
function finalSet(directions, { read, assets, review, finish, spares = [], want = directions.length }) {
  if (namedPhotos(read, assets) && directions.filter(d => typeOnly(d, read, assets)).length > 1) {
    ensureImageLed(directions, read, assets).forEach(what => {
      review.fixed.push({ check: 'image-led', what });
    });
    directions.forEach(d => { if (!d.candidates) finish(d); });
    const bare = directions.filter(d => typeOnly(d, read, assets));
    bare.slice(1).forEach(d => {
      directions.splice(directions.indexOf(d), 1);
      review.dropped.push({ check: 'type-only', what: `${d.id} (${d.archetype}): a second type-only design while photos exist` });
    });
  }
  // Swaps above (and ensureLight / distinctPhotos before) may bring a code
  // headline back: one more headline pass on the final set.
  const heads = directions.map(d => d.headline);
  fixHeadlines(directions, read, assets, spares, review);
  directions.forEach((d, i) => { if (d.headline !== heads[i]) finish(d); });
  dropWeakHeadlines(directions, review, { read, assets, finish, want });
  const rank = d => (typeOnly(d, read, assets) ? 2 : usesPhoto(d.candidates?.[0]) ? 0 : 1);
  const sorted = directions.map((d, i) => ({ d, i })).sort((a, b) => rank(a.d) - rank(b.d) || a.i - b.i).map(x => x.d);
  directions.splice(0, directions.length, ...sorted);
  directions.forEach((d, i) => {
    const id = `d${i + 1}`;
    if (d.id !== id) { d.id = id; d.candidates = (d.candidates || []).map((sc, k) => ({ ...sc, id: `${id}c${k + 1}` })); }
  });
}

// The set's scorecard (code): what the judge and the tests read.
function setChecks(directions, read, assets) {
  const scenes = directions.map(d => d.candidates?.[0]).filter(Boolean);
  const numberLayers = scenes.flatMap(sc => (sc.layers || []).filter(l => l.type === 'number' && l.value));
  const factOf = id => read.facts.find(f => f.id === id);
  const badStats = numberLayers.filter(l => l.factId && factOf(l.factId) && !isStat(factOf(l.factId), 2)).map(l => `${l.value} ${l.label || ''}`.trim());
  const badLabels = scenes.flatMap(sc => (sc.layers || []).filter(l => l.type === 'number' && l.label).map(l => l.label).filter(label => !labelReads(label)));
  const dupes = directions.map(d => repeatsNumber(d, read, d.input || inputsFor(d, read, assets))).filter(Boolean);
  const tones = directions.map(d => d.tone).filter(Boolean);
  const families = directions.map(d => familyOf(d.archetype));
  const named = read.people.some(person => (assets.photos?.[person] || []).some(p => assets.cutouts?.[p.src]));
  return {
    meaningfulStats: { ok: !badStats.length, bad: badStats },
    labels: { ok: !badLabels.length, bad: badLabels },
    duplicates: { ok: !dupes.length, bad: dupes },
    tones: { ok: tones.length < 2 || (new Set(tones).size >= Math.min(tones.length, 2) && tones.some(isLightTone) && tones.some(t => !isLightTone(t))), list: tones },
    // gen-variety: variety by layout structure; families only need to be 2+ (two covers with different structures are a varied set).
    families: { ok: new Set(families).size >= Math.min(directions.length, 2), list: families },
    // Layout structures: 4 designs show 3+ different ones, 3 designs 2+ (one pair may share).
    structures: (() => { const list = directions.map(d => structureOf(d.archetype)); return { ok: new Set(list).size >= Math.min(Math.max(1, list.length - 1), 3), list }; })(),
    cutoutLed: { ok: !named || directions.some(d => d.cutoutLed), needed: named },
    imageLed: { ok: !namedPhotos(read, assets) || (scenes.filter(usesPhoto).length >= Math.ceil(scenes.length / 2) && scenes.filter(sc => !usesPhoto(sc)).length <= 1), count: scenes.filter(usesPhoto).length, typeOnly: scenes.filter(sc => !usesPhoto(sc)).length },
    // One type-only design is allowed in a set with photos (the set rule); two fail.
    esLook: (() => { const bad = directions.flatMap(d => esLookCheck(d.candidates?.[0], d, read, assets).filter(x => x.level === 'error').map(x => `${d.id}: ${x.msg}`)); return { ok: bad.length <= 1, bad }; })(),
    headlines: (() => { const bad = directions.filter(d => !d.usedHeadline && !nameTagOk(d, read) && weakHeadline(d.headline, read, read.stories.find(st => st.id === d.story))).map(d => `${d.id}: ${d.headline}`); return { ok: !bad.length, bad }; })(),
    clones: (() => { const bad = directions.filter((d, i) => directions.slice(0, i).some(o => o.archetype === d.archetype && nearSame(o.headline, d.headline))).map(d => `${d.id}: ${d.archetype}`); return { ok: !bad.length, bad }; })(),
    emptyAreas: { ok: !directions.some(d => d.holes?.length), bad: directions.filter(d => d.holes?.length).map(d => `${d.id}:${d.holes.join('+')}`) },
    // gen-final: every headline led by a person sits on that person's photo; no look twice.
    photoMatch: (() => { const bad = directions.map(d => ({ d, m: photoMatchesHeadline(d, read, assets) })).filter(x => !x.m.ok).map(x => `${x.d.id}: ${x.m.why}`); return { ok: !bad.length, bad }; })(),
    distinctLooks: { ok: !repeatedLooks(directions).length, bad: repeatedLooks(directions) },
  };
}

// ─── 6. The whole plan ────────────────────────────────────────────────────
const PLAN_CACHE = new Map();
const PLAN_TTL_MS = 10 * 60 * 1000;
const now = () => Date.now();

// Concept art per story: asset service (AI, cached by it) or ES vector art.
async function resolveArt(read, directions, { track = null, palette = [] } = {}) {
  const service = assetService();
  const out = {};
  let cost = 0;
  // gen4: concept art only where a design draws it (the prize poster) and only
  // for stories with no ES photo of a named person (the "irrelevant trophy
  // and gavel" class). The typographic poster draws no art any more.
  const personPhotos = story => Boolean((story?.people || []).length && directions.some(d => d.story === story?.id && d.photo));
  await Promise.all(directions.filter(d => d.archetype === 'prize-poster').map(async dir => {
    const story = read.stories.find(s => s.id === dir.story);
    if (personPhotos(story)) return;
    const proc = procArtFor(`${story?.text || ''} ${dir.artConcept || ''}`, read.sport);
    let art = { src: `proc:${proc}`, ai: false, rights: { source: 'ES vector art', licence: 'internal', aiGenerated: false } };
    if (service?.generateConceptArt) {
      try {
        const res = await service.generateConceptArt({ concept: dir.artConcept || proc.replace('-', ' '), sport: read.sport, palette, avoid: ['people', 'faces', 'logos', 'jerseys', 'text'], track });
        if (res?.ok && (res.url || res.dataUrl)) {
          art = { src: res.url || res.dataUrl, ai: true, rights: res.rights || { aiGenerated: true } };
          cost += Number(res.cost) || 0;
        }
      } catch (error) { /* keep vector art */ }
    }
    out[dir.id] = art;
  }));
  return { art: out, cost };
}

// gen-photo: the asset service's cutout() takes the real ES source URL (never
// the /api/es-image-search proxy link, which it always refused). The server
// has no image decoder, so today it answers reason 'client' and the photo goes
// on the plan's cutoutPlan instead: the browser makes it (FrameUpAssets.
// prepareCutouts, original pixels) and stores it once (storeCutout), so every
// later run gets it at $0. No remove-bg key, the gate or an error: no cut-out,
// the run goes on (fail soft).
async function resolveCutouts(photos, { track = null, limit = 4, have = {}, plan = [] } = {}) {
  const service = assetService();
  const out = { ...have };
  const cutoutPlan = [...plan];
  let cost = 0;
  const ctx = track ? { token: track.token, email: track.email, runId: track.runId } : {};
  // Cut-outs the asset service already made (cached) are not made again.
  const firsts = Object.values(photos).flatMap(list => list.filter(p => !p.team && !['crowd', 'venue', 'object'].includes(String(p.kind || ''))).slice(0, 2)).filter(p => !out[p.src]).slice(0, limit);
  const toPlan = photo => {
    const sourceUrl = photo.sourceUrl || decodeProxied(photo.src);
    if (!/^https:\/\//.test(sourceUrl) || cutoutPlan.some(c => c.sourceUrl === sourceUrl) || cutoutPlan.length >= 3) return;
    const IMG = service?.IMAGERY;
    cutoutPlan.push({ fromPhoto: photo.src, sourceUrl, person: typeof photo.person === 'string' ? photo.person : '', ...(IMG?.cutoutPath ? { path: IMG.cutoutPath(sourceUrl) } : {}), ...(photo.width ? { width: photo.width, height: photo.height } : {}) });
  };
  if (!service?.cutout) { firsts.forEach(toPlan); return { cutouts: out, cost, cutoutPlan }; }
  await Promise.all(firsts.map(async photo => {
    const sourceUrl = photo.sourceUrl || decodeProxied(photo.src);
    try {
      const res = await service.cutout({ imageUrl: sourceUrl, sourceUrl, track }, ctx);
      if (res?.ok && (res.url || res.dataUrl) && !res.maskOnly) {
        out[photo.src] = res.url || res.dataUrl;
        cost += Number(res.cost) || 0;
      } else if (!res?.ok && res?.reason === 'client') toPlan(photo);
    } catch (error) { /* no cut-out: archetypes that need one do not fit */ }
  }));
  return { cutouts: out, cost, cutoutPlan: cutoutPlan.filter(c => !Object.prototype.hasOwnProperty.call(out, c.fromPhoto)) };
}

// The scenes for one direction: 2-3 candidates, each through the ES gate.
function scenesFor(direction, read, assets, perDesign = 3) {
  const input = inputsFor(direction, read, assets);
  const facts = input.facts;
  const out = [];
  // Variety: which variants (and which leads) come from the run's seed.
  const v = varietyOf(read);
  let offset = v ? Math.floor(seededRank(v.seed, `variant|${direction.archetype}`) * 3) : 0;
  // gen-variety: a look this story showed last time leads with another variant
  // (another crop, box cascade, inset side), and that variant is not rebuilt.
  const last = v ? lastVariant(read, direction.archetype) : -1;
  let count = perDesign;
  if (last >= 0) { offset = (last + 1) % 3; count = Math.min(perDesign, 2); }
  COMPOSE.candidates(direction.archetype, input, count, offset).forEach((scene, i) => {
    const checked = COMPOSE.checkScene(scene, { facts });
    if (!checked.ok) return;
    scene.id = `${direction.id}c${i + 1}`;
    if (input.tone) scene.tone = input.tone;
    // What a rebuild needs that the layers do not say (the assistant's
    // "swap layout" / size change): scores, records, compares, split sides.
    const extra = Object.fromEntries(['score', 'record', 'compare', 'sides', 'quote'].filter(k => input[k]).map(k => [k, input[k]]));
    if (Object.keys(extra).length) scene.extra = extra;
    scene.guideline = { ok: true, fixes: checked.fixes.map(({ rule, what }) => ({ rule, what })), version: GUIDE.VERSION };
    out.push(scene);
  });
  return out;
}

// plan: the server step of a Creative run. Returns directions with candidates.
// opts: { brief, found, steer, want (1-8), track, localFind, nameCandidates, director: true,
//         lessons: [] or async ({ sport }) => [] (the learning model, _creative-memory.js) }
// Variety: fresh (Generate / Try again) skips the plan cache; seed (the page's
// nonce or the run id) shuffles ties between strong looks; recent ([{ archetype,
// tone }], newest first) is what this person was just shown; avoid: lines the
// editor already has. Research, photo and judge caches are unaffected.
async function plan({ brief, found = {}, steer = {}, want: wantRaw = 4, track = null, localFind = null, pickPhoto = null, nameCandidates = null, director = true, cacheKey = '', lessons: lessonSource = null, fresh = false, seed = '', recent = [], avoid = [], copy = null, history = null } = {}) {
  const { want, perDesign } = budgetFor(wantRaw);
  const key = cacheKey || `${brief}|${JSON.stringify(steer)}|${want}${lockedCopy(copy) ? `|copy:${JSON.stringify(lockedCopy(copy))}` : ''}`;
  const hit = fresh ? null : PLAN_CACHE.get(key);
  if (hit && now() - hit.at < PLAN_TTL_MS) return { ...hit.value, cached: true, cost: { ...hit.value.cost, total: 0, cachedFrom: hit.value.cost.total } };
  const started = now();
  const read = readCreative(brief, found, { nameCandidates, copy });
  const runSeed = String(seed || '') || (fresh ? `fresh-${started}` : '');
  // gen-variety: history = { runs, story } from the server (per person, per story).
  if (runSeed) read.variety = varietyFor({ seed: runSeed, recent, runs: history?.runs || [], story: history?.story || [] });
  read.storyKey = storyKeyOf(read);
  // es-generate research: the Trends story the brief came from (optional).
  if (found.trend) {
    read.trend = { lines: (found.trendLines || []).slice(0, 7), ideas: found.trendIdeas || '', whyNow: found.trend.whyNow || '', team: found.trend.team || '' };
    addTrendTeam(read, found.trend.team);
  }
  const extras = { cutouts: {}, headshots: [], logos: [], cutoutPlan: [], photoPath: {}, cost: 0 };
  const photos = await resolvePhotos(read, { localFind, track, extras, pickPhoto });
  Object.entries(photos).forEach(([person, list]) => list.forEach((p, i) => { p.id = `p${Object.keys(photos).indexOf(person) + 1}${String.fromCharCode(97 + i)}`; }));
  const { cutouts, cost: cutCost, cutoutPlan } = await resolveCutouts(photos, { track, have: extras.cutouts, plan: extras.cutoutPlan });
  const assets = { photos, cutouts, art: {}, headshots: extras.headshots, logos: extras.logos };
  // Vector art first so the director sees what fits; AI art only for the chosen directions.
  read.stories.forEach(story => { assets.art[story.id] = { src: `proc:${procArtFor(story.text, read.sport)}`, ai: false }; });
  // gen-variety: photos this story just showed go last; last run's looks are
  // excluded when enough other looks fit (both before the director plans).
  if (read.variety) { varyPhotos(read, assets); setExclusion(read, assets, want); }
  // Team lessons for this sport (never blocks the run).
  let lessons = [];
  try {
    lessons = typeof lessonSource === 'function' ? await lessonSource({ sport: read.sport, recent: [...(read.variety?.recent || [])] }) : Array.isArray(lessonSource) ? lessonSource : [];
  } catch (error) { lessons = []; }
  lessons = (lessons || []).slice(0, 8);
  let ai = { directions: [], dropped: [], cost: 0, model: '', source: 'none' };
  if (director) ai = await runArtDirector({ read, assets, steer, want, lessons, avoid, track });
  let directions = ai.directions;
  // Variety runs (owner: weaker looks only when nothing stronger fits): a
  // tier-3 pick by the director makes way; the code plan below fills the gap
  // with a strong look, and only falls back to tier 3 when none fits (then
  // the director's own tier-3 picks come back before the code's).
  let weakPicks = [];
  if (varietyOf(read) && directions.some(d => tierOf(d.archetype) > 2)) {
    weakPicks = directions.filter(d => tierOf(d.archetype) > 2);
    directions = directions.filter(d => tierOf(d.archetype) <= 2).map((d, i) => ({ ...d, id: `d${i + 1}` }));
  }
  // gen-variety: a set check fails after the director: ONE cheap repair turn
  // to the director first (Haiku), the code fill / swaps below only after it.
  // Variety runs only (Generate / Try again send a seed); internal re-calls keep the old path.
  if (varietyOf(read) && ['director', 'sonnet-escalated'].includes(ai.source)) {
    ai.repair = await directorRepair({ read, assets, directions, want, track, spares: ai.headlines || [] });
    if (ai.repair.ran) { ai.cost = Number((ai.cost + ai.repair.cost).toFixed(5)); ai.calls = (ai.calls || 0) + 1; }
  }
  // Fill any gap with the code plan (different archetypes and photos).
  if (directions.length < want) {
    const base = planDeterministic(read, assets, { want: want + 4 });
    MEMORY.rankDirections?.(base, { sport: read.sport, ...varietyRank(read) }); // gen4-learning hook: learned archetype / tone ranking (_creative-memory.js)
    const usedArch = new Set(directions.map(d => d.archetype));
    const usedPhotos = new Set(directions.filter(d => d.photo).map(d => photoKey(d.photo.src)));
    const families = new Map();
    directions.forEach(d => families.set(familyOf(d.archetype), (families.get(familyOf(d.archetype)) || 0) + 1));
    // Different ES families first; a repeat family only when nothing else fits.
    // Variety runs: strong looks in every pass before any tier 3, and within a
    // family cap the looks this person was not just shown first.
    const v = varietyOf(read);
    const structures = new Map();
    directions.forEach(d => structures.set(structureOf(d.archetype), (structures.get(structureOf(d.archetype)) || 0) + 1));
    const caps = [want <= 4 ? 1 : 2, 2, 9];
    const band = d => (tierOf(d.archetype) <= 2 ? 0 : 1) * 2 + (v?.recent.has(d.archetype) ? 1 : 0);
    const passes = v ? [...caps.flatMap(cap => [0, 1].map(b => ({ cap, b }))), ...caps.map(cap => ({ cap, b: 3 }))] : caps.map(cap => ({ cap, b: -1 }));
    passes.forEach(({ cap, b }) => (b === 3 ? [...weakPicks, ...base] : base).forEach(d => {
      if (b >= 0 && band(d) > b) return;
      // The last pass may reuse a photo (gen4: the count is always honoured).
      if (directions.length >= want || usedArch.has(d.archetype) || (cap < 9 && d.photo && usedPhotos.has(photoKey(d.photo.src)))) return;
      if ((families.get(familyOf(d.archetype)) || 0) >= cap) return;
      // gen-variety: last run's looks and a repeated layout structure only in the last pass.
      if (cap < 9 && (excluded(read, d.archetype) || structures.get(structureOf(d.archetype)))) return;
      usedArch.add(d.archetype);
      structures.set(structureOf(d.archetype), (structures.get(structureOf(d.archetype)) || 0) + 1);
      families.set(familyOf(d.archetype), (families.get(familyOf(d.archetype)) || 0) + 1);
      if (d.photo) usedPhotos.add(photoKey(d.photo.src));
      directions.push({ ...d, id: `d${directions.length + 1}` });
    }));
  }
  weakPicks.filter(w => !directions.some(d => d.archetype === w.archetype)).forEach(d => ai.dropped.push({ archetype: d.archetype, headline: d.headline, why: 'a weaker look while strong looks fit' }));
  // The set as a whole: a cut-out-led design for a named star, tones mixed
  // light and dark, then (below) candidates without holes.
  const review = designSet(directions, read, assets);
  const artRes = await resolveArt(read, directions, { track });
  directions.forEach(d => { if (artRes.art[d.id]) d.art = artRes.art[d.id]; });
  const finish = d => {
    // The pasted ranking's own title, as written, on the list looks.
    if (read.ranking?.title && ['ranked-table', 'headshot-grid'].includes(d.archetype)) d.headline = read.ranking.title;
    if (!d.note) d.note = defaultNote(d, read);
    d.archetypeName = COMPOSE.BY_ID[d.archetype]?.name || d.archetype;
    d.storyText = read.stories.find(s => s.id === d.story)?.text || '';
    d.candidates = scenesFor(d, read, assets, perDesign);
    fillCheck(d, review);
    // The composer input, so the page can rebuild this design at another size.
    d.input = inputsFor(d, read, assets);
    d.critique = mergeCritiques(d.critique, d.candidates[0] ? codeCritique(d.candidates[0], d, read, assets) : null);
    // Swap photo: every ES photo of this design's person (or team), with its cut-out when one was made.
    const owner = d.photo?.person || d.person || read.teams.find(t => read.stories.find(s => s.id === d.story)?.teams?.includes(t.id))?.name || '';
    d.swaps = dedupePhotos([d.photo, ...(d.photos || []), ...(photos[owner] || [])].filter(Boolean)).map(p => ({ src: p.src, person: p.person || owner, cutout: cutouts[p.src] || '', ...framing(p), ...(p.width ? { width: p.width, height: p.height } : {}) }));
    return d;
  };
  directions.forEach(finish);
  // A design that still has a hole (a 3-number grid in a 2x2) is swapped for
  // the next composition that fits the brief without one.
  directions.forEach((d, i) => {
    if (!d.holes?.length) return;
    const others = directions.filter(x => x !== d);
    const families = new Set(others.map(x => familyOf(x.archetype)));
    // Every composition not in the set, for this design's story first, then the others.
    const storyOrder = [read.stories.find(st => st.id === d.story), ...read.stories.filter(st => st.id !== d.story)].filter(Boolean);
    const pool = storyOrder.flatMap(st => COMPOSE.ARCHETYPES.map(a => a.id)
      .filter(id => id !== d.archetype && id !== 'split-versus' && !others.some(x => x.archetype === id))
      .map(id => ({ ...directionSkeleton(read, st, id, assets, { photos: new Set(), headline: true }), source: 'code' })));
    // The replaced design's photo carries over (same story); photo-led options
    // first when the set still needs photography.
    // gen-variety: a look that needs its own supporting photos (a grid, the versus partner) keeps them.
    const carry = b => (b.story === d.story && d.photo ? lookExtras({ ...b, person: d.person, photo: d.photo, photos: d.photos?.length ? d.photos : b.photos, cutout: d.cutout }, read, assets) : b);
    const showsPhoto = b => usesPhoto(sceneOf(carry(b), read, assets));
    const needPhoto = read.people.some(p => (assets.photos?.[p] || []).length) && usesPhoto(d.candidates?.[0]);
    const ranked = needPhoto ? [...pool.filter(showsPhoto), ...pool.filter(b => !showsPhoto(b))] : pool;
    // gen4: photo-led first (when the person has photos), board-grade (tier) next, then family variety.
    const byFamily = list => [...list.filter(b => b.story === d.story && !families.has(familyOf(b.archetype))), ...list.filter(b => !families.has(familyOf(b.archetype))), ...list];
    // gen-variety: last run's looks after every other one.
    const tiered = list => { const at = lookOrder(read, list.map(b => b.archetype)); const strong = id => (tierOf(id) <= 2 ? 0 : 1); return [...list].sort((a, b) => strong(a.archetype) - strong(b.archetype) || Number(excluded(read, a.archetype)) - Number(excluded(read, b.archetype)) || tierOf(a.archetype) - tierOf(b.archetype) || at.indexOf(a.archetype) - at.indexOf(b.archetype)); };
    const photoFirst = needPhoto ? [...byFamily(tiered(pool.filter(showsPhoto))), ...byFamily(tiered(pool.filter(b => !showsPhoto(b))))] : byFamily(tiered(ranked));
    let ordered = [...new Set(photoFirst)].map(carry);
    // gen-variety: strong looks before tier 3 whatever their family (a repeated
    // strong look beats a trading card), photo-led first when photos are needed.
    if (varietyOf(read)) {
      const band = b => (needPhoto && !showsPhoto(b) ? 2 : 0) + (tierOf(b.archetype) <= 2 ? 0 : 1);
      ordered = ordered.map((b, k) => ({ b, k })).sort((x, y) => band(x.b) - band(y.b) || x.k - y.k).map(x => x.b);
    }
    // The set's only cut-out-led design is replaced by another cut-out-led one when one fits.
    const needCut = d.cutoutLed && !others.some(x => x.cutoutLed);
    const tries = needCut ? [...ordered.map(b => ({ b, cut: true })), ...ordered.map(b => ({ b, cut: false }))] : ordered.map(b => ({ b, cut: false }));
    for (const { b: base, cut: wantCut } of tries) {
      const b = wantCut && d.photo && d.cutout ? { ...base, person: d.person, photo: d.photo, cutout: d.cutout } : base;
      const support = tonesOf(b.archetype);
      const alt = { ...b, id: d.id, tone: support.find(t => isLightTone(t) === isLightTone(d.tone) && !others.some(x => x.tone === t)) || support.find(t => isLightTone(t) === isLightTone(d.tone)) || support[0], note: '' };
      alt.cutoutLed = usesCutout(sceneOf(alt, read, assets));
      if (wantCut && !alt.cutoutLed) continue;
      if (!COMPOSE.fits(alt.archetype, inputsFor(alt, read, assets))) continue;
      if (repeatsNumber(alt, read, inputsFor(alt, read, assets))) {
        // Say it once (as the planner does): the words before the numbers.
        const st = read.stories.find(x => x.id === alt.story);
        const words = st ? codeHeadline(beforeNumbers(st.text, read.facts.filter(f => f.story === st.id)), st, read, { fallback: st.people?.[0] || st.subject || '' }) : '';
        if (!words) continue;
        alt.headline = words;
        if (repeatsNumber(alt, read, inputsFor(alt, read, assets)) || !COMPOSE.fits(alt.archetype, inputsFor(alt, read, assets))) continue;
      }
      const probe = { fixed: [] };
      alt.candidates = scenesFor(alt, read, assets, perDesign);
      fillCheck(alt, probe);
      if (!alt.candidates.length || alt.holes?.length) continue;
      review.fixed.push({ check: 'empty-areas', what: `${d.id}: swapped ${d.archetype} (${d.holes.join('+')} empty) for ${alt.archetype}` });
      directions[i] = finish(alt);
      return;
    }
  });
  // Replacements say something of their own too; gen-set: every design a
  // real headline (the director's spare lines before code cuts of the brief).
  const heads = directions.map(d => d.headline);
  dedupeHeadlines(directions, read, assets, review);
  read.directed = ['director', 'sonnet-escalated'].includes(ai.source);
  // The director's own headlines on looks the code set aside are spare lines too.
  // So are the headlines of directions the checks dropped for their LOOK (a
  // repeated family, a look that does not fit), checked like spare lines.
  const lookOnly = /same archetype|second .* design|does not fit|not a composition archetype|same photo|team photo|photo of someone/;
  const dropLines = (ai.dropped || []).filter(x => x.headline && lookOnly.test(x.why || '')).map(x => ({ story: x.story || 's1', text: x.headline, angle: x.angle || '' }));
  const setAside = [...weakPicks.filter(w => !directions.some(d => d.archetype === w.archetype)).map(w => ({ story: w.story, text: w.headline, angle: w.angle || '' })), ...spareHeadlines({ headlines: dropLines }, read)]
    .filter((w, k, all) => w.text && !directions.some(d => sameAngle(d, w)) && all.findIndex(o => sameAngle(o, w)) === k);
  let spares = fixHeadlines(directions, read, assets, [...setAside, ...(ai.headlines || [])], review);
  directions.forEach((d, i) => { if (d.headline !== heads[i]) Object.assign(d, finish(d)); });
  directions = directions.filter(d => d.candidates.length);
  // A design left with a bare name or a cut-off brief makes way (topUp may fill its place).
  dropWeakHeadlines(directions, review, { read, assets, finish, want });
  // gen4: the count the person picked is honoured (1-8) when the brief allows.
  // gen-set: never by cloning a design; a short set says why.
  ({ spares } = topUp(directions, { want, read, assets, review, finish, spares }));
  ensureLight(directions, { read, assets, review, finish });
  distinctPhotos(directions, read, assets, { finish, review });
  finalSet(directions, { read, assets, review, finish, spares, want });
  // A design the final checks dropped: refill once (another look, a director
  // line; the same photo may come back in another look), then re-check.
  if (directions.length < want) {
    ({ spares } = topUp(directions, { want, read, assets, review, finish, spares }));
    finalSet(directions, { read, assets, review, finish, spares, want });
  }
  // gen-final (2026-12-02): no look twice in a set, and every headline led by
  // a person sits on a photo of that person (swap the photo, else the photo
  // person's angle, else the design goes); one more fill when that left a gap.
  ({ spares } = finalChecks(directions, { read, assets, review, finish, spares }));
  if (directions.length < want) {
    ({ spares } = topUp(directions, { want, read, assets, review, finish, spares }));
    finalSet(directions, { read, assets, review, finish, spares, want });
    ({ spares } = finalChecks(directions, { read, assets, review, finish, spares }));
  }
  review.short = directions.length < want ? { asked: want, made: directions.length, note: shortNote(directions.length, want) } : null;
  // gen-edit: the person's own copy on every design, in looks that hold it;
  // design-time repairs never undo it.
  const lockedBefore = lockCopy(directions, read, assets, review, finish);
  designTimeFixes(directions, read, assets, review);
  // gen-variety: the Layout AI wildcard slot (GENERATE_WILDCARD, off by default).
  const wildcard = director ? await layoutWildcard({ read, assets, directions, want, track }) : null;
  if (wildcard?.used) review.fixed.push({ check: 'wildcard', what: `Layout AI designed ${wildcard.structure} for this brief` });
  keepLockedCopy(directions, read, lockedBefore);
  // gen-final: locked copy is the person's headline on every design: a photo
  // that does not show its lead person is swapped (the words never change).
  const finishLocked = d => {
    const done = finish(d);
    if (read.locked) done.candidates = (done.candidates || []).filter(sc => COMPOSE.edit.copyHeld(sc, read.locked).ok && copyRoom(sc));
    return done;
  };
  if (read.locked) { finalChecks(directions, { read, assets, review, finish: finishLocked, spares }); review.short = directions.length < want ? { asked: want, made: directions.length, note: shortNote(directions.length, want) } : null; }
  setCritique(directions, read, assets, review);
  review.checks = setChecks(directions, read, assets);
  // gen-final: the page's refill round: new looks, photo matching headline,
  // composed now (no AI), judged only when fewer than `want` pass the bar.
  let reserve = [];
  // finish() logs to this run's review: the reserve's own notes are not the set's.
  const reviewMark = { fixed: review.fixed.length, dropped: (review.dropped || []).length };
  try {
    reserve = reserveFor(directions, { read, assets, finish, spares, want });
    if (read.locked && reserve.length) {
      lockCopy(reserve, read, assets, { fixed: [], dropped: [] }, finish);
      reserve = reserve.filter(d => d.copyFit?.ok && !repeatedLooks([...directions, d]).length);
      finalChecks(reserve, { read, assets, review: { fixed: [], dropped: [] }, finish: finishLocked, spares, context: directions, ids: 'r' });
    }
    designTimeFixes(reserve, read, assets, { fixed: [], dropped: [] });
  } catch (error) { reserve = []; }
  review.fixed.length = reviewMark.fixed;
  if (review.dropped) review.dropped.length = reviewMark.dropped;
  // Near-repeat headlines on different looks (code-only runs, no director lines left): logged, not a failed check.
  review.headlineRepeats = directions.filter((d, i) => directions.slice(0, i).some(o => sameAngle(o, d))).map(d => `${d.id}: ${d.headline}`);
  const cost = { director: ai.cost, assets: Number((cutCost + artRes.cost + (extras.cost || 0)).toFixed(5)), photos: extras.cost || 0, judge: 0, wildcard: Number(wildcard?.cost || 0) };
  cost.total = Number((cost.director + cost.assets + cost.wildcard).toFixed(5));
  const value = {
    kind: 'creative',
    read: { sport: read.sport, stories: read.stories.map(({ id, text, subject }) => ({ id, text, subject })), facts: read.facts.map(({ id, story, kind, text, display, label }) => ({ id, story, kind, text, display, label })), quotes: read.quotes, people: read.people, teams: read.teams.map(({ name, kind, logo }) => ({ name, kind, logo })) },
    directions: directions.map(d => publicDirection(honestNote(d, read))),
    // gen-final: spare designs for the page's one refill round (new looks only).
    reserve: reserve.map(d => publicDirection(honestNote(d, read))),
    dropped: ai.dropped,
    // gen-set: why the set is shorter than asked ("3 strong designs; a 4th would repeat one").
    note: review.short?.note || '',
    // gen-edit: the person's own copy (locked) and, per design, whether a look holds it.
    copy: read.locked ? { ...read.locked, locked: true } : null,
    director: { source: ai.source, model: ai.model, calls: ai.calls || 0, escalated: Boolean(ai.escalated), refs: ai.refs || 0, spareHeadlines: (ai.headlines || []).length },
    review,
    lessons: lessons.map(({ id, key: lessonKey, text, kind, scope, scopeValue }) => ({ id, key: lessonKey, text, kind, scope, scopeValue })),
    budget: { count: want, candidatesPerDesign: perDesign },
    assets: { service: Boolean(assetService()), cutouts: Object.keys(cutouts).length, photos: Object.values(photos).reduce((n, l) => n + l.length, 0), photoPath: extras.photoPath, fullNames: { ...(read.fullNames || {}), ...extras.fullNames } },
    // Cut-outs the browser makes (generate-creative.js addCutouts -> FrameUpAssets.prepareCutouts).
    imagery: { cutoutPlan },
    cost,
    // What this run showed (the next run's history) and what it avoided.
    looks: directions.map(shownLook),
    story: read.storyKey,
    variety: { fresh: Boolean(fresh), seeded: Boolean(runSeed), avoided: read.variety ? read.variety.looks.length : 0, excluded: read.variety ? [...read.variety.exclude] : [], fitting: read.variety?.fitting || 0, storyRuns: read.variety?.story?.length || 0, repair: ai.repair || null, wildcard: wildcard || null },
    ms: now() - started,
  };
  if (PLAN_CACHE.size > 60) PLAN_CACHE.delete(PLAN_CACHE.keys().next().value);
  PLAN_CACHE.set(key, { at: now(), value });
  return value;
}

// gen5 (live: designs 1 and 3 of a run used the same golfer close-up): every
// design in a run gets its own photo whenever its person (or team) has another
// verified one. A cut-out-led design moves to another photo that has a cut-out;
// a swap that no longer fits the composition is not made.
function distinctPhotos(directions, read, assets, { finish, review } = {}) {
  const keyOf = d => (d.photo ? photoKey(d.photo.src) : '');
  const seen = new Set();
  directions.forEach((d, i) => {
    const key = keyOf(d);
    if (!key) return;
    if (!seen.has(key)) { seen.add(key); return; }
    const owner = (typeof d.photo.person === 'string' && d.photo.person) || d.person || '';
    const taken = new Set(directions.map(keyOf).filter(Boolean));
    const pool = (assets.photos?.[owner] || []).filter(p => !taken.has(photoKey(p.src)));
    const wantCut = Boolean(d.cutout);
    const ordered = wantCut ? pool.filter(p => assets.cutouts?.[p.src]) : pool.filter(p => !['crowd', 'venue', 'object'].includes(String(p.kind || '')) || ['crowd', 'venue', 'object'].includes(String(d.photo.kind || '')));
    for (const alt of ordered) {
      const trial = { ...d, photo: alt, photos: (d.photos || []).filter(p => photoKey(p.src) !== photoKey(alt.src)), cutout: wantCut ? { src: assets.cutouts[alt.src] } : null, candidates: [], holes: [] };
      if (!COMPOSE.fits(trial.archetype, inputsFor(trial, read, assets))) continue;
      const done = finish ? finish(trial) : trial;
      if (!done.candidates?.length || done.holes?.length) continue;
      directions[i] = done;
      seen.add(photoKey(alt.src));
      review?.fixed?.push({ check: 'same-photo', what: `${d.id}: another photo of ${owner || 'the subject'} (the same one was on another design)` });
      return;
    }
    seen.add(key);
  });
  return directions;
}

// The director's note says what it planned; when the design was rebuilt as
// another look, or the note names parts this design doesn't have (headshots,
// an inset or second photo, a cut-out, bars), the note describes what is there.
const NOTE_NEEDS = [
  [/\bheadshots?\b|\bfour (?:equal )?(?:faces|portraits)\b/i, (d, i) => (i.headshots || []).length >= 2 || ['headshot-grid', 'ranked-table'].includes(d.archetype)],
  [/\binset\b|\bsecond photo\b|\btwo photos\b|\bstrip of\b|\bmosaic\b|\bfilm strip\b/i, (d, i) => (i.photos || []).length >= 1],
  [/\bcut[- ]?out\b/i, (d, i) => Boolean(i.cutout || (i.cutouts || []).length)],
  [/\bbars?\b/i, d => /bar|gauge/.test(d.archetype)],
  [/\bscoreboard\b|\bticker\b/i, d => /score|ticket|versus/.test(d.archetype)],
  [/\bquote marks?\b|\bthe quote\b/i, (d, i) => Boolean(i.quote)],
];
function honestNote(d, read) {
  const input = d.input || {};
  const stale = (d.noteFor && d.noteFor !== d.archetype) || NOTE_NEEDS.some(([re, has]) => re.test(d.note || '') && !has(d, input));
  if (stale) d.note = defaultNote(d, read);
  return d;
}

function publicDirection(d) {
  return {
    id: d.id, source: d.source, story: d.story, storyText: d.storyText, archetype: d.archetype, archetypeName: d.archetypeName,
    family: familyOf(d.archetype), tone: d.tone || '', cutoutLed: Boolean(d.cutoutLed),
    name: d.name || d.archetypeName, headline: d.headline, angle: d.angle || '', kicker: d.kicker, note: d.note,
    facts: (d.factIds || []).slice(0, 8), cited: (d.cited || []).map(({ id, url, title }) => ({ id, url, title })),
    // gen5 contract for the renderer: verified (the right person, checked), kind
    // (action | portrait | celebration | reaction | offfield | group | crowd | venue | object),
    // focus ({ x, y, w, h } 0-1, the subject's box, when the check saw it), main (the person dominates the frame).
    photo: d.photo ? { src: d.photo.src, person: d.photo.person || d.person, verified: d.photo.verified ?? null, verifiedBy: d.photo.verifiedBy || '', kind: d.photo.kind || '', focus: d.photo.focus || null, main: d.photo.main ?? null, cutoutOk: Boolean(d.photo.cutoutOk) } : null,
    photos: d.swaps || [],
    cutout: d.cutout || null,
    art: d.art ? { src: d.art.src, ai: Boolean(d.art.ai) } : null,
    candidates: d.candidates,
    input: d.input || null,
    critique: d.critique || { strengths: [], improvements: [], nextTime: '' },
    // gen4 contract: design.review = { autoFixed, suggestions } (suggestions creative only).
    review: { autoFixed: d.review?.autoFixed || [], suggestions: d.review?.suggestions || [] },
    // gen-edit: locked copy: does this look hold the person's words? ({ ok, note })
    ...(d.copyFit ? { copyFit: d.copyFit } : {}),
  };
}

// A specific note when the director gave none (code plan): what the eye sees first.
function defaultNote(d, read) {
  const fact = read.facts.find(f => f.id === d.numberFact);
  const n = fact ? fact.display : '';
  const who = d.photo?.person || d.person || '';
  switch (d.archetype) {
    case 'prize-poster': return `${n} sits over the ${d.art?.ai ? 'AI' : 'vector'} ${procArtFor(d.storyText || '', read.sport).replace('-', ' ')}; gold glow pulls the eye from art to number.`;
    case 'unit-grid': return `${n} drawn as ${n} ${fact?.label?.split(' ').pop()?.toLowerCase() || 'units'}: the count is felt before it is read.`;
    case 'split-versus': return 'One canvas, two stories: a diagonal split gives each its own number and colour.';
    case 'hero-number': return `${who} cut out in front of a giant ${n}; the number frames the player.`;
    case 'scoreboard': return 'Built like a broadcast scoreboard: the winner\'s row in the team colour, key stats as a ticker.';
    case 'stat-bars': return 'Photo up top, then two bars so the gap reads at a glance.';
    case 'record-badge': return `${fact?.display || 'The record'} set huge over a watermark badge${who ? `, ${who} cut out beside it` : ''}.`;
    case 'quote-portrait': return 'The quote is the image: giant marks, the line set big, the speaker named underneath.';
    case 'magazine-cover': return `${who || 'The photo'} full bleed with a masthead kicker; the headline stacks low like a cover.`;
    case 'by-the-numbers': return 'Every number from the brief in one grid; the first tile in the accent colour leads.';
    case 'duotone-hero': return `${who || 'The photo'} in two team colours, with the headline knocked out low.`;
    case 'collage-strip': return `${who}'s name huge behind the cut-out, a strip of moments, the headline in a colour band.`;
    case 'typographic': return 'No photo needed: the headline is the image, one word in the accent colour.';
    default: return COMPOSE.BY_ID?.[d.archetype]?.about || 'Composed from the brief\'s facts.';
  }
}

// ─── 7. The art director's vision pass ────────────────────────────────────
// candidates: [{ direction, archetype, items: [{ id, image (data URL, JPEG) }] }]
// Rubric (1-5): hierarchy, focal, readability (phone), brand, originality.
// Number accuracy is checked in code (checkScene) and given to the judge.
const JUDGE_CACHE = new Map();
const JUDGE_TTL_MS = 30 * 60 * 1000;
// gen-director adds: image (photo / cut-out quality and use), labels (every
// stat label reads), stats (every number is a real stat about the story).
// Set level: toneVariety (light and dark mixed, not one tone three times).
const RUBRIC = ['hierarchy', 'focal', 'readability', 'brand', 'originality', 'image', 'labels', 'stats', 'board'];
// gen5: "board" (next to the ES board references) weighs the most.
const WEIGHTS = { hierarchy: 1.2, focal: 1.1, readability: 1.3, brand: 1, originality: 1, image: 1.2, labels: 1.1, stats: 1.2, board: 1.6 };
// Director fixes the judge may name, as one-click ops the design assistant
// (generate-assistant.js) already applies.
const DIRECTOR_FIXES = {
  'flip-tone': { op: 'palette', flip: true },
  'use-cutout': { op: 'assist', instruction: 'Rebuild this design around the named player\'s cut-out, big and in front (a stats-post or cover composition).' },
  'drop-stat': { op: 'assist', instruction: 'Remove every number that is not a real stat about the story (coverage counts, years, dates).' },
  'fix-label': { op: 'assist', instruction: 'Rewrite each stat label as a short noun phrase from the facts (e.g. PASSING YARDS).' },
  'dedupe-headline': { op: 'assist', instruction: 'Rewrite the headline so it does not repeat the number or its label.' },
};
// Judge model: Sonnet vision by default (it buys the most quality per cent);
// GENERATE_JUDGE_MODEL=haiku for economy.
const judgeTier = (value = process.env.GENERATE_JUDGE_MODEL || '') => (/haiku|^main$/i.test(String(value).trim()) ? 'main' : /opus|^top$/i.test(String(value).trim()) ? 'top' : 'best');
// gen5: the judge's estimated cost for a set (images ~450 tokens, board refs
// ~200, prompt ~2.5k, reply ~350 a design), and the tier that keeps the whole
// run under RUN_CAP_USD given what it already spent (the director).
const TIER_PRICE = { top: { input: 4, output: 20 }, best: { input: 2, output: 10 }, main: { input: 0.1, output: 0.5 } };
function judgeEstimate(tier, images = 12, refs = 3, designs = 4) {
  const p = TIER_PRICE[tier] || TIER_PRICE.best;
  return ((2500 + images * 450 + refs * 200) * p.input + (600 + designs * 350) * p.output) / 1e6;
}
function judgeTierFor(spent = 0, images = 12, refs = 3, designs = 4, wanted = judgeTier()) {
  const order = wanted === 'top' ? ['top', 'best', 'main'] : wanted === 'best' ? ['best', 'main'] : ['main'];
  // The second look (~40% of a judge call) is budgeted in.
  return order.find(t => spent + judgeEstimate(t, images, refs, designs) * 1.4 <= RUN_CAP_USD) || 'main';
}
// The board's families as the judge's references group them.
const REF_FAMILY = { stats: 'stats', cover: 'cover', lifestyle: 'cover', quote: 'quote', 'bar-graph': 'data', listicle: 'data', grid: 'data', extra: 'extra' };

const REPAIR_OPS_TEXT = () => COMPOSE.REPAIR_OPS.join(', ');
function judgePrompt(sets, brief, lessons = [], { recheck = false } = {}) {
  return [
    ...(recheck ? ['SECOND LOOK: these designs were already repaired once. Score each, and list only the repairs that are STILL needed (usually none).'] : []),
    'You are the senior art director at EssentiallySports (ES), judging Instagram designs before they post.',
    'The first images (ref-...) are REAL ES posts from the team\'s Figma board: the bar. Do not score them. Judge every design against the references of its kind: big team-colour photos or cut-outs that overlap the type, condensed headlines in tight highlight boxes with one idea per box line, a huge number under the ES mark on stats posts, a label box ("RECORD ALERT!"), texture and depth. Turn every visible gap from the references into a repair.',
    'For each direction, score every candidate 1-5 on: hierarchy (one clear reading order), focal (one strong focal point), readability (every word readable on a phone, good contrast), brand (feels like ES: bold condensed type, team colours, clean, the ES logo top-right untouched), originality (looks new, not a template),',
    'image (photo and cut-out quality and use: a named star shown big and bright, a clean cut-out in front; a tiny, murky or irrelevant photo scores 1-2; no photo when a star is named scores 2; a face cut by the frame edge, or covered by an inset photo, text, a pill, the logo or a dark fade, scores 1 and needs the repair swap-photo), labels (every stat label is a short noun phrase that reads, e.g. PASSING YARDS; words cut from another sentence like "SEASON WHY FANS" score 1), stats (every number is a real stat about the story: score, record, money, ranking; our own coverage counts like "4 STORIES", or a year shown as a stat, score 1).',
    'Also score the SET once: toneVariety 1-5 (5 = light and dark designs mixed, each its own tone; 1 = every design the same dark tone), and name the design to change if it is under 4.',
    `Then pick the best candidate and write a director's note of max 22 words that is SPECIFIC to what is on that design (what the eye hits first, what is cut out, what the colour does).`,
    'The person never sees a design that needs a small fix: every visible problem on the picked design is a REPAIR we apply before they see it. List them all:',
    `- repairs: 0-4 items {"issue": what is wrong (max 14 words), "op": one of ${REPAIR_OPS_TEXT()}, "text": the replacement when op is headline or label}.`,
    '  Use drop-image for a murky, washed-out, faded, tiny or irrelevant photo or art (e.g. a trophy or gavel that is not the story); swap-photo when another photo of the right person would work, and always when a face is cut or covered; use-cutout / use-photo when a named person is missing from the design; remove-tag for any sport or league tag (MLB, NFL, GOLF); headline with the corrected text for a dropped colon, a garbled or chopped headline, a repeated number or a typo (2-8 words, only numbers that are already on the design); label with a short noun phrase for a garbled stat label; drop-stat (with "nth", 0-based) for a number that is not a real stat; bigger-headline / bigger-number / more-contrast / darker-mist / brighten-photo / darken-photo / move-headline-up / less-clutter for layout and reading problems, including an empty half of the canvas.',
    '- idea: "" almost always. Only when a genuinely different creative direction would be stronger, ONE short idea starting with "Try" (e.g. "Try a versus layout with both quarterbacks"). Never a repair.',
    '- strengths: 1-2 things that work (max 12 words each, specific).',
    '- nextTime: ONE lesson for future designs (max 16 words), e.g. "Pick photos with clear sky above the subject for top headlines."',
    ...MEMORY.promptLines(MEMORY.withSeeds ? MEMORY.withSeeds(lessons, { limit: 4 }) : lessons, { who: 'judge' }),
    `Brief: ${String(brief || '').slice(0, 500)}`,
    'Reply with JSON only: {"set":{"toneVariety":4,"change":"","why":""},"directions":[{"id":"d1","best":"d1c2","scores":{"d1c1":{"hierarchy":4,"focal":4,"readability":5,"brand":4,"originality":3,"image":4,"labels":5,"stats":5,"board":4}},"note":"","repairs":[{"issue":"","op":"","text":""}],"idea":"","strengths":[""],"nextTime":""}]}',
    'Also give each candidate "board" 1-5: 5 = an ES designer would post it next to the references unchanged; 3 = needs a designer; 1 = a template, nothing like the board.',
    // gen-final (2026-12-02): the headline's person must be the photo's person.
    'SUBJECT MATCH: when a headline is led by a person ("SABALENKA\'S RANT ...", "SABALENKA SAID WHAT?"), the main photo must show THAT person (the first person named). A photo of someone else (e.g. Serena under a Sabalenka headline) scores image 1 and board 1, whatever else is good. A two-person design (versus, diptych) that pictures both people is fine.',
    'A headline repair fixes THIS design\'s words only (typo, chopped or garbled line): keep its person and its angle; never move it onto another design\'s line or reword another design\'s headline.',
    `Directions: ${sets.map(s => `${s.direction} (${s.archetype}${s.tone ? `, ${s.tone} tone` : ''}${s.headline ? `, headline "${s.headline}"` : ''}${(s.pictured || []).length ? `, photo shows ${s.pictured.join(' and ')}` : ''}): ${s.items.map(i => i.id).join(', ')}`).join('; ')}`,
  ].join('\n');
}
// The set's tone variety: the judge's score when it gave one, else code from
// the tones the page sent (2+ tones, light and dark mixed). Under 4 names the
// design to flip (the judge's pick, else the last design repeating a tone).
function setVerdict(raw, sets = [], directions = []) {
  const tones = sets.map(s => s.tone).filter(Boolean);
  let code = null;
  let change = '';
  if (tones.length >= 2) {
    const mixed = tones.some(isLightTone) && tones.some(t => !isLightTone(t));
    const distinct = new Set(tones).size;
    code = Math.max(1, Math.min(5, (mixed ? 3 : 1) + Math.min(2, distinct - 1)));
    const dupe = [...sets].reverse().find((s, i, list) => s.tone && list.some(o => o !== s && o.tone === s.tone));
    change = dupe?.direction || '';
  }
  const model = Number(raw?.toneVariety);
  const toneVariety = Number.isFinite(model) && model >= 1 ? Math.max(1, Math.min(5, Math.round(model))) : code;
  if (toneVariety == null) return null;
  const pick = sets.some(s => s.direction === String(raw?.change || '')) ? String(raw.change) : change;
  return { toneVariety, ...(code != null ? { codeToneVariety: code } : {}), change: toneVariety < 4 ? pick : '', why: cut(raw?.why, 140) };
}
// The tone fix as an improvement on the design to change (one click: palette flip).
function addSetFix(directions = [], set = null) {
  if (!set || set.toneVariety >= 4 || !set.change) return directions;
  const d = directions.find(x => x.id === set.change);
  if (!d) return directions;
  // gen4: a repair applied while designing, not a chip.
  d.repairs = d.repairs || [];
  if (!d.repairs.some(r => r.op === 'flip-tone')) d.repairs.push({ op: 'flip-tone', issue: 'Same tone as another design in the set.' });
  return directions;
}

const weighted = scores => {
  let total = 0; let w = 0;
  RUBRIC.forEach(k => { const v = Number(scores?.[k]); if (Number.isFinite(v)) { total += Math.max(1, Math.min(5, v)) * WEIGHTS[k]; w += WEIGHTS[k]; } });
  return w ? Number((total / w).toFixed(2)) : 0;
};
const hashOf = text => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 97) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${text.length}:${(h >>> 0).toString(16)}`;
};

// heuristics: { [candidateId]: { score, fix } } from the page's free check.
// lessons: the team lessons for this run (the learning model); the judge is
// told to call out a repeated mistake.
// Each verdict carries critique { strengths, improvements:[{ id, text, fix }], nextTime }.
// gen4: the judge's repairs, normalised to ops the page applies in code
// (COMPOSE.repair). Old-style replies (fix / improvements) are mapped too.
function repairsFrom(verdict = {}) {
  const out = [];
  const add = r => {
    const op = String(r?.op || '').trim();
    if (!COMPOSE.REPAIR_OPS.includes(op) || out.some(x => x.op === op && (x.nth ?? 0) === (Number(r.nth) || 0))) return;
    out.push({ op, issue: cut(r.issue || r.text || op, 140), ...(r.text && ['headline', 'label'].includes(op) && clean(r.text).length <= 80 ? { text: clean(r.text) } : {}), ...(Number.isFinite(Number(r.nth)) ? { nth: Number(r.nth) } : {}) });
  };
  (Array.isArray(verdict.repairs) ? verdict.repairs : []).slice(0, 5).forEach(add);
  if (COMPOSE.FIXES.includes(verdict.fix)) add({ op: verdict.fix, issue: FIX_TEXT[verdict.fix] || verdict.fix });
  (Array.isArray(verdict.improvements) ? verdict.improvements : []).forEach(item => {
    const named = String(item?.fix || '');
    const map = { 'flip-tone': 'flip-tone', 'use-cutout': 'use-cutout', 'drop-stat': 'drop-stat' };
    if (COMPOSE.REPAIR_OPS.includes(named) || map[named]) { add({ op: map[named] || named, issue: item.text }); return; }
    // No op named: the topic's repair when code can make it (a weak photo goes).
    const topic = MEMORY.topicOf(item?.text || '')?.id;
    const byTopic = { 'image-weak': 'drop-image', 'photo-dark': 'brighten-photo', 'no-cutout': 'use-cutout', 'tone-monotone': 'flip-tone', 'stat-meaning': 'drop-stat' }[topic];
    if (byTopic) add({ op: byTopic, issue: item.text });
  });
  return out.slice(0, 5);
}

// A headline that only repeats the request ("SOMETHING ON THE AARON RODGERS
// SITUATION") is not a design: its score is capped at 2 whatever the look.
function capEchoes(out, sets, brief) {
  const asked = { instruction: isInstruction(brief), brief: String(brief || '') };
  (out.directions || []).forEach(d => {
    const set = sets.find(s => s.direction === d.id);
    if (!set || !echoesInstruction(set.headline, asked)) return;
    Object.values(d.scores || {}).forEach(score => { score.total = Math.min(Number(score.total) || 0, 2); score.readability = 1; score.board = 1; });
    d.issues = [...new Set(['The headline repeats the request, not the story', ...(d.issues || [])])].slice(0, 6);
    d.echo = true;
    if (d.quality && d.best && d.scores?.[d.best]) d.quality = GATE.qualityOf(d.scores[d.best], 'vision');
  });
  return out;
}
// gen-final (2026-12-02): the judge's subject-match check in code. A headline
// led by a person over a photo of someone else is held below the bar (total
// 2.5 at most, image 1, board 1), whatever the model scored; versus looks that
// picture both people pass. people: the brief's named people.
function capMismatches(out, sets = [], people = []) {
  const names = (Array.isArray(people) ? people : []).map(p => clean(p)).filter(Boolean).slice(0, 8);
  if (!names.length) return out;
  (out.directions || []).forEach(d => {
    const set = sets.find(s => s.direction === d.id);
    if (!set || !(set.pictured || []).length) return;
    const m = photoMatchesHeadline({ archetype: set.archetype, headline: set.headline, photo: { person: set.pictured[0] }, photos: set.pictured.slice(1).map(person => ({ person })) }, { people: names }, {});
    if (m.ok) return;
    Object.values(d.scores || {}).forEach(score => { score.image = 1; score.board = 1; score.total = Math.min(Number(score.total) || 0, 2.5); });
    d.issues = [...new Set([`Headline is about ${m.lead}, photo shows ${m.pictured.join(' and ')}`, ...(d.issues || [])])].slice(0, 6);
    d.mismatch = { lead: m.lead, pictured: m.pictured };
    if (d.best && d.scores?.[d.best] && out.source === 'vision') d.quality = GATE.qualityOf(d.scores[d.best], 'vision');
  });
  return out;
}
async function judge({ brief, sets = [], heuristics = {}, lessons = [], track = null, timeoutMs = 20000, recheck = false, spent = 0, people = [], refill = false, others = [] } = {}) {
  // Up to 8 designs; the image budget stays at 16 (3 candidates up to 4 designs, then 2).
  const perSet = sets.length > 4 ? 2 : 3;
  const clean = sets.slice(0, 8).map(s => ({
    direction: String(s.direction || '').slice(0, 8), archetype: String(s.archetype || '').slice(0, 30), tone: TONES.includes(s.tone) ? s.tone : '', headline: String(s.headline || '').slice(0, 120),
    // gen-final: who the main photo shows (the page sends the verified person), for the subject-match check.
    pictured: (Array.isArray(s.pictured) ? s.pictured : []).map(p => String(p || '').replace(/[^\p{L}\p{N} .'-]/gu, '').slice(0, 60).trim()).filter(Boolean).slice(0, 2),
    items: (s.items || []).slice(0, perSet).filter(i => /^data:image\/(?:jpeg|png|webp);base64,/.test(String(i.image || '')) && String(i.image).length < 400000).map(i => ({ id: String(i.id).slice(0, 12), image: i.image })),
  })).filter(s => s.items.length);
  const out = { directions: [], cost: 0, model: '', source: 'heuristic' };
  const fallback = () => clean.map(s => {
    const ranked = [...s.items].sort((a, b) => (heuristics[b.id]?.score || 0) - (heuristics[a.id]?.score || 0));
    const best = ranked[0];
    // gen-photo: the page's free check flags a cut or covered face as swap-photo.
    const fix = COMPOSE.FIXES.includes(heuristics[best?.id]?.fix) || heuristics[best?.id]?.fix === 'swap-photo' ? heuristics[best.id].fix : '';
    const critique = { strengths: [], improvements: fix && FIX_TEXT[fix] ? [{ id: 'h1', text: FIX_TEXT[fix], fix: { op: 'fix', name: fix }, source: 'check' }] : [], nextTime: '', source: 'check' };
    // Free mode: the quick check's fix is a repair the page applies, not a chip.
    return { id: s.direction, best: best?.id || '', scores: Object.fromEntries(s.items.map(i => [i.id, { total: heuristics[i.id]?.score || 0 }])), note: '', fix, repairs: fix ? [{ op: fix, issue: FIX_TEXT[fix] || fix }] : [], critique: { ...critique, improvements: [] }, review: { autoFixed: [], suggestions: [] } };
  });
  if (!clean.length) return out;
  out.set = setVerdict(null, clean, []);
  const key = hashOf(clean.map(s => s.items.map(i => i.image).join('|')).join('||'));
  const hit = JUDGE_CACHE.get(key);
  if (hit && now() - hit.at < JUDGE_TTL_MS) return { ...hit.value, cost: 0, cached: true };
  const { aiText, gatewayConfigured } = gateway();
  if (gatewayConfigured && !gatewayConfigured()) return capEchoes({ ...out, directions: addSetFix(fallback(), out.set) }, clean, brief);
  const content = [{ type: 'text', text: judgePrompt(clean, brief, lessons, { recheck }) }];
  // gen5: 1-3 real ES posts of the set's kinds (the second look needs fewer).
  const refs = BOARD_REFS.refsFor(clean.map(s => REF_FAMILY[familyOf(s.archetype)] || 'extra'), recheck ? 2 : 3);
  refs.forEach(r => content.push({ type: 'text', text: `ref-${r.family} (ES board ${r.node}, not scored):` }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: r.data } }));
  const images = clean.reduce((n, s) => n + s.items.length, 0);
  const tier = judgeTierFor(Math.max(0, Number(spent) || 0), images, refs.length, clean.length);
  out.refs = refs.map(r => r.id);
  out.tier = tier;
  clean.forEach(s => s.items.forEach(item => {
    const [, mediaType, data] = item.image.match(/^data:(image\/[a-z]+);base64,(.*)$/) || [];
    content.push({ type: 'text', text: `${item.id}:` }, { type: 'image', source: { type: 'base64', media_type: mediaType, data } });
  }));
  try {
    const reply = await aiText({ tier, messages: [{ role: 'user', content }], effort: 'low', maxTokens: 1500 + 300 * clean.length, timeoutMs, track: track ? { ...track, feature: recheck ? 'generate-creative-recheck' : refill ? 'generate-creative-refill' : 'generate-creative-judge' } : undefined });
    out.cost = Number(reply.cost) || 0;
    out.model = reply.model || '';
    const parsed = extractJson(reply.text);
    out.directions = clean.map(s => {
      const verdict = (parsed?.directions || []).find(d => String(d?.id) === s.direction) || {};
      const scores = {};
      // gen-photo: the page measured a cut or covered face (its free check's
      // fix is swap-photo): image 1, whatever the model saw.
      const faceBad = id => heuristics[id]?.fix === 'swap-photo';
      s.items.forEach(item => {
        const raw = { ...(verdict.scores?.[item.id] || {}), ...(faceBad(item.id) ? { image: 1 } : {}) };
        scores[item.id] = { ...Object.fromEntries(RUBRIC.map(k => [k, Math.max(1, Math.min(5, Number(raw[k]) || 3))])), total: weighted(raw) || heuristics[item.id]?.score || 3 };
      });
      const best = s.items.some(i => i.id === verdict.best) ? verdict.best : Object.entries(scores).sort((a, b) => b[1].total - a[1].total)[0][0];
      const critique = critiqueFromModel({ strengths: verdict.strengths, nextTime: verdict.nextTime }, { source: 'judge' });
      // Suggestions are creative only (rare): the idea, never a repair.
      const idea = isCreativeIdea(verdict.idea) ? cut(verdict.idea, 140) : '';
      critique.improvements = idea ? [{ id: 'j1', text: idea, fix: { op: 'assist', instruction: idea }, source: 'judge' }] : [];
      const repairs = repairsFrom(verdict);
      if (faceBad(best) && !repairs.some(r => r.op === 'swap-photo')) repairs.unshift({ op: 'swap-photo', issue: 'the face is cut or covered' });
      // Every problem the judge named (repairs and old-style notes), for the learning model.
      const issues = [...new Set([...repairs.map(r => r.issue), ...(Array.isArray(verdict.improvements) ? verdict.improvements : []).map(i => cut(typeof i === 'string' ? i : i?.text, 160))].filter(t => t && t.length > 5))].slice(0, 6);
      // gen-set: the quality gate's verdict on the pick (the card's label; weak = one more pass, then held back).
      const quality = GATE.qualityOf(scores[best], 'vision');
      return { id: s.direction, best, scores, quality, note: cut(verdict.note, 180), fix: COMPOSE.FIXES.includes(verdict.fix) ? verdict.fix : '', repairs, issues, critique, review: { autoFixed: [], suggestions: idea ? [idea] : [] } };
    });
    out.set = setVerdict(parsed?.set, clean, out.directions);
    addSetFix(out.directions, out.set);
    out.source = 'vision';
  } catch (error) {
    out.directions = addSetFix(fallback(), out.set);
    out.error = String(error.message || error).slice(0, 120);
  }
  capEchoes(out, clean, brief);
  capMismatches(out, clean, people);
  // gen-angles: a headline repair never puts someone else's line on the photo, nor another design's angle.
  guardRepairs(out, clean, people, others);
  if (out.source === 'vision') {
    if (JUDGE_CACHE.size > 100) JUDGE_CACHE.clear();
    JUDGE_CACHE.set(key, { at: now(), value: out });
  }
  return out;
}

// ─── LANE 3 · gen-edit (2026-12-01): the person's own copy, locked ─────────
// "Your copy (used word for word)" on the Generate page: { headline, subhead,
// body }. Locked copy is never cut, shortened or rewritten (no 9-word cap, no
// code headline, no fixer), goes on EVERY design, and only looks that hold it
// are used: subhead sits in the kicker, body in the body text. A look that
// cannot hold it is swapped for one that can (same photo); when none can, the
// design says so (copyFit.ok false) instead of cutting the words. The page
// measures the real render too (generate-creative.js lockedFit).
const COPY_LIMITS = { headline: 200, subhead: 120, body: 220 }; // the editor's setText keeps 220
function lockedCopy(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const one = v => String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const copy = { headline: one(raw.headline), subhead: one(raw.subhead), body: one(raw.body) };
  if (!copy.headline && !copy.subhead && !copy.body) return null;
  // Too long is refused by the API (copyError), never cut here.
  if (Object.entries(COPY_LIMITS).some(([k, max]) => copy[k].length > max)) return null;
  return copy;
}
function copyError(raw) {
  if (!raw || typeof raw !== 'object') return '';
  const one = v => String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const over = Object.entries(COPY_LIMITS).find(([k, max]) => one(raw[k]).length > max);
  return over ? `Your ${over[0]} is over ${over[1]} characters. Shorten it; your copy is never cut.` : '';
}
// A rough room check from the layer boxes (the page measures the real fit):
// characters a line at the smallest size, times the lines allowed.
function copyRoom(scene) {
  return (scene.layers || []).every(l => {
    if (l.type !== 'text' || !['headline', 'kicker', 'body'].includes(l.role)) return true;
    const min = l.box && l.role === 'headline' ? Math.max(l.minSize || 52, COMPOSE.PILL?.minSize || 84) : (l.minSize || 24);
    const em = l.font === 'body' ? 0.5 : 0.43;
    const perLine = Math.max(1, (l.w || l.maxW || 0) / (min * em));
    return clean(l.text).length <= perLine * (l.maxLines || 3) * 1.15;
  });
}
const NO_FIT_NOTE = 'Your copy does not fit any layout for this design at the smallest ES type size. Shorten it to use this design; your words are never cut.';
function lockCopy(directions, read, assets, review, finish) {
  const copy = read.locked;
  const before = new Map();
  if (!copy) return before;
  const headWords = new Set(clean(copy.headline).toUpperCase().split(' ').map(w => w.replace(/[^\w$%'-]/g, '')));
  const apply = d => ({
    ...d,
    headline: copy.headline || d.headline,
    kicker: copy.subhead || (copy.headline ? '' : d.kicker),
    body: copy.body || '',
    // The director's highlight words stay only when they are the person's words.
    highlight: copy.headline ? (d.highlight || []).filter(w => headWords.has(clean(w).toUpperCase().replace(/[^\w$%'-]/g, ''))) : (d.highlight || []),
    usedHeadline: Boolean(copy.headline) || d.usedHeadline,
    locked: true,
  });
  const holds = sc => COMPOSE.edit.copyHeld(sc, copy).ok && copyRoom(sc);
  const make = base => {
    const t = apply(base);
    if (!COMPOSE.fits(t.archetype, inputsFor(t, read, assets))) return null;
    const done = finish({ ...t, candidates: [], holes: [] });
    const good = (done.candidates || []).filter(holds);
    if (!good.length) return null;
    done.candidates = good;
    return done;
  };
  directions.forEach((d, i) => {
    let done = make(d);
    if (!done) {
      const taken = new Set(directions.filter(o => o !== d).map(o => o.archetype));
      const pool = COMPOSE.ARCHETYPES.map(a => a.id).filter(id => id !== d.archetype && !taken.has(id) && id !== 'split-versus');
      const at = lookOrder(read, pool);
      const fam = familyOf(d.archetype);
      const ordered = [...pool].sort((a, b) => (familyOf(a) === fam ? 0 : 1) - (familyOf(b) === fam ? 0 : 1) || tierOf(a) - tierOf(b) || at.indexOf(a) - at.indexOf(b));
      for (const id of ordered) {
        const tones = tonesOf(id);
        done = make({ ...d, archetype: id, tone: tones.includes(d.tone) ? d.tone : tones[0], note: '', critique: null });
        if (done) { review.fixed.push({ check: 'locked-copy', what: `${d.id}: ${d.archetype} could not hold your copy; ${id} can` }); break; }
      }
    }
    if (done) {
      done.copyFit = { ok: true };
      directions[i] = done;
    } else {
      // No look holds it: the copy still goes on (never cut in code) and the card says so.
      const t = finish({ ...apply(d), candidates: [], holes: [] });
      t.copyFit = { ok: false, note: NO_FIT_NOTE };
      directions[i] = t;
      review.fixed.push({ check: 'locked-copy', what: `${d.id}: no layout holds your copy` });
    }
    before.set(directions[i].id, JSON.parse(JSON.stringify(directions[i].candidates || [])));
  });
  return before;
}
// After design-time repairs: a candidate that lost the person's words (a
// repair dropped the body or rewrote the headline) goes back to its version
// from lockCopy.
function keepLockedCopy(directions, read, before) {
  if (!read.locked || !before?.size) return;
  directions.forEach(d => {
    const was = before.get(d.id) || [];
    d.candidates = (d.candidates || []).map(sc => (COMPOSE.edit.copyHeld(sc, read.locked).ok ? sc : was.find(o => o.id === sc.id) || sc));
  });
}
// ─── end LANE 3 · gen-edit ────────────────────────────────────────────────

// ─── gen-final (2026-12-02): the photo matches the headline, no repeated look,
// a reserve for the page's refill round ─────────────────────────────────────
// Live (Serena / Sabalenka brief, 4 designs): "SABALENKA SAID WHAT?" and
// "SABALENKA'S SEMIFINAL RANT SHOCKS TENNIS" ran on SERENA photos (the
// skeleton's photo is the story's first person; a spare or code headline led
// by the other person landed on it), and cover-boxes appeared twice (topUp's
// "same look again" pass). Pure code, no AI.
const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Two-person looks: both sides are pictured, so either person may lead.
const VERSUS_LOOKS = new Set(['versus-duo', 'split-versus', 'versus-split']);
// The named people in a headline, in reading order: [{ person, at, possessive }].
// A person matches by full name, surname or first name (a first name two
// people share is skipped); "SABALENKA'S" / "WILLIAMS'" are possessive.
function namesInHeadline(text, people = []) {
  const t = String(text || '');
  const out = [];
  (people || []).filter(Boolean).forEach(person => {
    const parts = clean(person).split(' ').filter(Boolean);
    const first = parts.length > 1 ? parts[0] : '';
    const shared = first && people.some(o => o !== person && clean(o).split(' ')[0].toLowerCase() === first.toLowerCase());
    // The whole name may be short ("KD"); a lone surname or first name needs 3+ letters.
    const forms = [clean(person), parts.length > 1 ? parts[parts.length - 1] : '', shared ? '' : first].filter((f, i) => f && f.length >= (i === 0 ? 2 : 3));
    let best = null;
    forms.forEach(form => {
      const m = new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRe(form)})(['’]s?)?(?=$|[^\\p{L}\\p{N}])`, 'iu').exec(t);
      if (!m) return;
      const at = m.index + m[1].length;
      if (!best || at < best.at) best = { person, at, possessive: Boolean(m[3]) };
    });
    if (best) out.push(best);
  });
  return out.sort((a, b) => a.at - b.at);
}
// The person a headline is about: its lead (first named) person and the
// possessive owner ("SERENA'S OUTBURST ..."). gen-angles (owner, 2026-12-02):
// only the LEAD may be the photo (a possessive that leads the headline is the
// lead); "SABALENKA'S RANT MAKES SERENA'S LOOK TAME" needs Sabalenka.
function headlineLead(headline, people = []) {
  const named = namesInHeadline(headline, people);
  return { lead: named[0]?.person || '', owner: named.find(n => n.possessive)?.person || '', named: named.map(n => n.person) };
}
// gen-angles: two-person looks where both people are visibly pictured: the
// versus looks, and a diptych / collage whose photos are verified photos of both.
const TWO_PERSON_LOOKS = new Set([...VERSUS_LOOKS, 'photo-diptych', 'photo-collage', 'collage-strip']);
// Who a design pictures: the main photo's verified person (a cut-out is made
// from it); a versus look also pictures its second side, a diptych / collage
// its other verified photos. A person photo with no person tag is the
// design's own person (as the page reads it), never "nobody".
function picturedIn(d = {}) {
  const who = p => (p && p.verified !== false && !p.team && typeof p.person === 'string' ? p.person : '');
  const main = d.photo && !d.photo.team && d.photo.verified !== false ? (who(d.photo) || (typeof d.photo.person !== 'string' && typeof d.person === 'string' ? d.person : '')) : '';
  const out = [main];
  if (VERSUS_LOOKS.has(d.archetype)) {
    (d.photos || []).forEach(p => out.push(who(p) || (typeof p?.label === 'string' ? p.label : '')));
    (d.sides || []).forEach(s => out.push(who(s?.photo) || s?.person || ''));
  } else if (TWO_PERSON_LOOKS.has(d.archetype)) (d.photos || []).forEach(p => out.push(who(p)));
  return [...new Set(out.filter(Boolean))];
}
// photoMatchesHeadline: { ok, lead, owner, pictured, why }. A headline that
// names nobody, or a design with no person photo, has nothing to match. A team
// photo stands in only for a person with no ES photo of their own (the photo
// ladder's team rung). gen-angles (owner, 2026-12-02): strict: the main photo
// shows the headline's FIRST-named person; the only exception is a two-person
// look (versus, diptych, collage) that visibly pictures both, the lead among them.
function photoMatchesHeadline(d = {}, read = {}, assets = {}) {
  const { lead, owner, named } = headlineLead(d.headline, read.people || []);
  const pictured = picturedIn(d);
  const base = { lead, owner, pictured, named };
  if (!lead || !d.photo) return { ok: true, ...base };
  if (d.photo.team || !pictured.length) {
    const ownPhotos = (assets.photos?.[lead] || []).filter(p => !p.team);
    return ownPhotos.length && d.photo.team ? { ok: false, ...base, why: `the headline is about ${lead} but the photo is a team photo` } : { ok: true, ...base };
  }
  if (TWO_PERSON_LOOKS.has(d.archetype) && pictured.length >= 2 && pictured.includes(lead)) return { ok: true, ...base };
  if (pictured[0] === lead) return { ok: true, ...base };
  return { ok: false, ...base, why: `the headline is about ${lead} but the photo shows ${pictured[0] || pictured.join(' and ')}` };
}
// Grid looks take the person's other photos as their supporting images.
const GRID_LOOKS = new Set(['collage-strip', 'film-strip', 'photo-mosaic', 'photo-collage', 'photo-diptych']);
// Every design whose headline and photo disagree is fixed, in this order:
//   1. a verified photo of the headline's person not used elsewhere;
//   2. a headline led by the PHOTO's person (the director's spare lines,
//      then code readings of the story); locked copy is never rewritten;
//   3. a photo of the headline's person another design uses;
//   4. the design is dropped (never a mismatch).
// context: other designs (their photos and headlines count as taken).
// Returns { spares, dropped }.
function matchPhotos(list, { read, assets, finish, review = { fixed: [], dropped: [] }, spares = [], context = [] } = {}) {
  let pool = [...(spares || [])];
  const dropped = [];
  [...list].forEach(d => {
    const check = photoMatchesHeadline(d, read, assets);
    if (check.ok) return;
    const at = list.indexOf(d);
    const all = () => [...context, ...list];
    const taken = () => new Set(all().filter(o => o !== d && o.photo).map(o => photoKey(o.photo.src)));
    const want = check.lead;
    const tryPhoto = alt => {
      const others = (assets.photos?.[want] || []).filter(p => photoKey(p.src) !== photoKey(alt.src) && !p.team && !taken().has(photoKey(p.src)));
      const trial = { ...d, person: want, photo: alt, photos: GRID_LOOKS.has(d.archetype) ? others.slice(0, Math.max(1, (d.photos || []).length || 3)) : VERSUS_LOOKS.has(d.archetype) ? [] : (d.photos || []), cutout: d.cutout && assets.cutouts?.[alt.src] ? { src: assets.cutouts[alt.src] } : null, candidates: [], holes: [] };
      lookExtras(trial, read, assets, { photos: taken() });
      if (!COMPOSE.fits(trial.archetype, inputsFor(trial, read, assets))) return null;
      const done = finish ? finish(trial) : trial;
      if (finish && (!done.candidates?.length || done.holes?.length)) return null;
      return photoMatchesHeadline(done, read, assets).ok ? done : null;
    };
    const photosOf = fresh => (assets.photos?.[want] || []).filter(p => !p.team && p.verified !== false && (fresh ? !taken().has(photoKey(p.src)) : taken().has(photoKey(p.src))))
      // A cut-out-led design keeps a cut-out when it can.
      .sort((a, b) => (d.cutout ? Number(!assets.cutouts?.[a.src]) - Number(!assets.cutouts?.[b.src]) : 0));
    for (const alt of photosOf(true)) {
      const done = tryPhoto(alt);
      if (done) { list[at] = done; review.fixed?.push({ check: 'photo-match', what: `${d.id}: ${check.why}; now a photo of ${want}` }); return; }
    }
    // 2. The photo's person's own angle (never over the person's locked copy).
    const photoPerson = check.pictured[0] || '';
    if (!read.locked && photoPerson) {
      const story = read.stories.find(st => st.id === d.story) || read.stories[0];
      const long = ['cover', 'extra', 'lifestyle'].includes(familyOf(d.archetype));
      const ledBy = h => headlineLead(h, read.people).lead === photoPerson;
      // gen-angles: never another design's angle in other words.
      const fresh = (h, angle = '') => !all().some(o => o !== d && sameAngle(o, { headline: h, angle }));
      const holds = h => { const t = { ...d, headline: h }; const input = inputsFor(t, read, assets); return COMPOSE.fits(d.archetype, input) && !repeatsNumber(t, read, input); };
      const spare = pool.find(sp => ledBy(sp.text) && fresh(sp.text, sp.angle) && holds(sp.text));
      const code = spare ? null : (story ? [...codeHeadline(story.text, story, read, { all: true, long }), ...clauseReadings(story.text, read)] : [])
        .find(h => ledBy(h) && !weakHeadline(h, read, story) && fresh(h) && holds(h));
      const text = spare?.text || code || '';
      if (text) {
        if (spare) pool = pool.filter(sp => sp !== spare);
        const next = { ...d, headline: text, angle: spare?.angle || '', headlineFrom: spare ? 'director' : 'code', highlight: [], candidates: [], holes: [] };
        const done = finish ? finish(next) : next;
        if (!finish || (done.candidates?.length && !done.holes?.length)) {
          list[at] = done;
          review.fixed?.push({ check: 'photo-match', what: `${d.id}: ${check.why}; headline now "${text}" (${photoPerson}'s angle)` });
          return;
        }
      }
    }
    for (const alt of photosOf(false)) {
      const done = tryPhoto(alt);
      if (done) { list[at] = done; review.fixed?.push({ check: 'photo-match', what: `${d.id}: ${check.why}; now a photo of ${want} (also on another design)` }); return; }
    }
    list.splice(list.indexOf(d), 1);
    dropped.push(d);
    review.dropped?.push({ check: 'photo-match', what: `${d.id} (${d.archetype}): ${check.why}, and no photo or headline fixes it` });
  });
  return { spares: pool, dropped };
}
// The look ids a set repeats (each id after its first use).
const repeatedLooks = list => list.filter((d, i) => list.slice(0, i).some(o => o.archetype === d.archetype)).map(d => d.archetype);
// How many distinct looks fit this brief (photo-led ones, plus one type-only
// when the person has photos: the set rule). A set repeats a look only when
// this is fewer than the count asked for.
const FIT_COUNT = new WeakMap();
function distinctFitCount(read, assets = {}) {
  const hit = FIT_COUNT.get(assets);
  if (hit && hit.read === read) return hit.n;
  const fit = fittingLooks(read, assets, { all: true });
  const n = [...fit].filter(id => !fit.typeOnly.has(id)).length + Math.min(1, fit.typeOnly.size);
  FIT_COUNT.set(assets, { read, n });
  return n;
}
// A repeated look leaves the set (the later copy) unless the catalogue that
// fits really has fewer looks than the set.
function dropRepeatedLooks(directions, read, assets, review = { dropped: [] }) {
  if (!repeatedLooks(directions).length || distinctFitCount(read, assets) < directions.length) return [];
  const out = [];
  [...directions].forEach(d => {
    const first = directions.find(o => o.archetype === d.archetype);
    if (first === d) return;
    directions.splice(directions.indexOf(d), 1);
    out.push(d);
    review.dropped?.push({ check: 'distinct-looks', what: `${d.id} (${d.archetype}): the same look as another design in the set` });
  });
  return out;
}
// gen-angles: a kicker / label pill never names someone the design does not
// picture (the name label is the pictured person: inputsFor). It is cleared.
function fixNameLabels(list, { read, finish, review = { fixed: [] } } = {}) {
  list.forEach((d, at) => {
    if (!d.kicker || !d.photo || TWO_PERSON_LOOKS.has(d.archetype)) return;
    const pictured = picturedIn(d);
    if (!pictured.length) return;
    const other = namesInHeadline(d.kicker, read.people || []).map(n => n.person).find(p => !pictured.includes(p));
    if (!other) return;
    const was = d.kicker;
    const next = { ...d, kicker: '' };
    const done = finish ? finish(next) : next;
    if (finish && (!done.candidates?.length || done.holes?.length)) return;
    list[at] = done;
    review.fixed?.push({ check: 'name-label', what: `${d.id}: kicker "${was}" named ${other}, the photo shows ${pictured[0]}; cleared` });
  });
}
// The set's last checks: a repeated look goes, then every headline / photo
// pair is matched; ids are renumbered (d1.. or r1..).
function finalChecks(list, { read, assets, review, finish, spares = [], context = [], ids = 'd' } = {}) {
  dropRepeatedLooks(list, read, assets, review);
  const out = matchPhotos(list, { read, assets, finish, review, spares, context });
  fixNameLabels(list, { read, finish, review });
  list.forEach((d, i) => {
    const id = `${ids}${i + 1}`;
    if (d.id !== id) { d.id = id; d.candidates = (d.candidates || []).map((sc, k) => ({ ...sc, id: `${id}c${k + 1}` })); }
  });
  return out;
}
// The page's refill round (generate-creative.js): designs in looks the set
// does not use, each with its photo matching its headline, composed now (no
// extra AI call) and judged only when fewer than `want` designs pass the bar.
// Up to `want` of them (8 at most), ids r1.., candidates r1c1...
function reserveFor(directions, { read, assets, finish, spares = [], want = 4 } = {}) {
  const k = Math.min(8, Math.max(1, want));
  const temp = directions.map(d => ({ ...d }));
  const probe = { fixed: [], dropped: [] };
  topUp(temp, { want: temp.length + k, read, assets, review: probe, finish, spares, repeat: false });
  let extra = temp.slice(directions.length).filter(d => !directions.some(o => o.archetype === d.archetype));
  // No new headline left (code-only runs reuse the story's one reading): a
  // new look may carry a set design's headline, since it stands in for a
  // design that failed the bar (the page never shows it beside a passing
  // design with the same words). Never a weak line, never two type-only.
  if (extra.length < k) {
    const used = new Set([...directions, ...extra].map(d => d.archetype));
    const typeCap = namedPhotos(read, assets) ? 1 : Infinity;
    const typeCount = () => [...directions, ...extra].filter(d => typeOnly(d, read, assets)).length;
    const base = planDeterministic(read, assets, { want: want + 12 });
    for (const b of base) {
      if (extra.length >= k) break;
      if (used.has(b.archetype)) continue;
      const story = read.stories.find(st => st.id === b.story) || read.stories[0];
      if (!b.usedHeadline && weakHeadline(b.headline, read, story)) continue;
      if (extra.some(o => sameAngle(o, b))) continue;
      const next = finish({ ...b, id: `x${extra.length + 1}`, tone: tonesOf(b.archetype)[0] });
      if (!next.candidates?.length || next.holes?.length) continue;
      if (typeOnly(next, read, assets) && typeCount() >= typeCap) continue;
      used.add(next.archetype);
      extra.push(next);
    }
  }
  matchPhotos(extra, { read, assets, finish, review: probe, spares, context: directions });
  extra = extra.filter(d => d.candidates?.length && !d.holes?.length && photoMatchesHeadline(d, read, assets).ok)
    .filter((d, i, all) => all.findIndex(o => o.archetype === d.archetype) === i && !directions.some(o => o.archetype === d.archetype));
  return extra.slice(0, k).map((d, i) => {
    const id = `r${i + 1}`;
    return { ...d, id, candidates: (d.candidates || []).map((sc, j) => ({ ...sc, id: `${id}c${j + 1}` })) };
  });
}
// ─── end gen-final ───────────────────────────────────────────────────────

// ─── gen-angles (2026-12-02): distinct story angles per set ───────────────
// Live (same brief, 4 designs, all passed the bar): three headlines were the
// same line reworded ("SABALENKA'S RANT MAKES SERENA('S) LOOK TAME / MILD"),
// two of them on Serena photos. The director now plans N distinct angles
// first (a label per design and per spare line); code treats two headlines
// as one angle when the labels match, the words nearly match (nearSame), or
// the content words mostly match (3+ shared and all but one of the shorter
// line's, or 4+ shared and 60% of it): the "...LOOK TAME" / "...LOOK MILD"
// pair, "...LEAVES SERENA LOOKING TAME". Pure code, no AI.
const angleLabel = raw => cut(clean(typeof raw === 'string' ? raw : ''), 40);
const angleKey = x => (x && typeof x === 'object' ? squash(x.angle || '').trim() : '');
const lineOf = x => (x && typeof x === 'object' ? String(x.headline ?? x.text ?? '') : String(x || ''));
const lineTokens = h => [...new Set(squash(h).trim().split(' ').filter(w => w.length > 1 && !STOP.has(w)))];
function samePredicate(a, b) {
  const A = lineTokens(a);
  const B = new Set(lineTokens(b));
  if (A.length < 3 || B.size < 3) return false;
  const both = A.filter(w => B.has(w)).length;
  const min = Math.min(A.length, B.size);
  return both >= 3 && (both >= min - 1 || (both >= 4 && both / min >= 0.6));
}
// a, b: headline strings, or { headline | text, angle } (a design or a spare).
function sameAngle(a, b) {
  const ka = angleKey(a);
  const kb = angleKey(b);
  if (ka && kb && ka === kb) return true;
  const x = lineOf(a);
  const y = lineOf(b);
  return nearSame(x, y) || samePredicate(x, y);
}
// The judge's repairs, checked in code (live: its "headline" repair is the
// likeliest way "SABALENKA'S RANT MAKES SERENA'S LOOK TAME" reached a Serena
// photo after the plan's photo check, and how three designs ended up on one
// line). A headline repair is kept only when its lead person is pictured
// (or, with no person photo, the same lead as before) and it does not repeat
// another design's angle (`others`: the set's other headlines).
function guardRepairs(out, sets = [], people = [], others = []) {
  const names = (Array.isArray(people) ? people : []).map(p => clean(p)).filter(Boolean).slice(0, 8);
  const extra = (Array.isArray(others) ? others : []).map(h => clean(h)).filter(Boolean).slice(0, 12);
  (out.directions || []).forEach(d => {
    const set = sets.find(s => s.direction === d.id);
    if (!set || !Array.isArray(d.repairs)) return;
    const theirs = [...sets.filter(s => s !== set).map(s => s.headline), ...extra.filter(h => squash(h) !== squash(set.headline))].filter(Boolean);
    d.repairs = d.repairs.filter(r => {
      if (r.op !== 'headline' || !r.text) return true;
      let why = '';
      if (names.length) {
        const pictured = set.pictured || [];
        const lead = headlineLead(r.text, names).lead;
        if (pictured.length) {
          const m = photoMatchesHeadline({ archetype: set.archetype, headline: r.text, photo: { person: pictured[0] }, photos: pictured.slice(1).map(person => ({ person })) }, { people: names }, {});
          if (!m.ok) why = m.why;
        } else if (lead && lead !== headlineLead(set.headline, names).lead) why = `it would lead with ${lead}`;
      }
      // Only a repair that BRINGS another design's angle (a typo fix on a line that already overlaps is the design's own words).
      if (!why && theirs.some(h => sameAngle(h, r.text) && !sameAngle(h, set.headline))) why = 'it repeats another design\'s angle';
      if (why) (d.skippedRepairs = d.skippedRepairs || []).push({ op: 'headline', text: r.text, why });
      return !why;
    });
  });
  return out;
}
// ─── end gen-angles ─────────────────────────────────────────────────────

module.exports = {
  isInstruction, echoesInstruction, rankingIn, honestNote, capEchoes,
  repairsFrom,
  // gen-set: real headlines, no clones, type-only cap, the ES look, the quality gate.
  weakHeadline, echoesBrief, nearSame, nameTagOk, spareHeadlines, fixHeadlines, typeOnly, esLookCheck, finalSet, shortNote, directorRefs, directorRefContent, GATE,
  designTimeFixes, isCreativeIdea, repairFor, topUp,
  TIER, tierOf, showsPerson, rankArchetypes,
  // Variety (rotate the strong looks).
  normalizeRecent, varietyFor, lookOrder, seededRank, STRONG_LOOKS,
  // gen-variety: structure, exclusion, per-story history, the repair turn, the wildcard.
  structureOf, fittingLooks, setExclusion, storyKeyOf, varyPhotos, shownLook, lookExtras, directorRepair, layoutWildcard, wildcardOn, ensureLight, directorEffort, cardTitle, judgeTierFor, judgeEstimate, RUN_CAP_USD, artDirectorTier,
  unquote,
  editorialKicker,
  // gen-edit: locked copy.
  lockedCopy, copyError, copyRoom, lockCopy, keepLockedCopy, NO_FIT_NOTE, COPY_LIMITS,
  // gen-final: photo matches headline, distinct looks, the refill reserve.
  namesInHeadline, headlineLead, picturedIn, capMismatches, photoMatchesHeadline, matchPhotos, repeatedLooks, distinctFitCount, dropRepeatedLooks, finalChecks, reserveFor, VERSUS_LOOKS,
  // gen-angles: distinct story angles, strict photo / name-label match, judge repair guard.
  sameAngle, samePredicate, angleRepeats, setProblems, guardRepairs, fixNameLabels, TWO_PERSON_LOOKS,
  readCreative, addTrendTeam, splitStories, factsIn, properNames, planDeterministic, validateDirections, runArtDirector, DIRECTOR_SYSTEM, directorRequest,
  inputsFor, scenesFor, plan, judge, judgePrompt, dedupePhotos, photoKey, photoFactsFor, distinctPhotos, resolvePhotos, procArtFor, paletteFor, paletteByKey, defaultNote,
  assetService, setAssetService, PLAN_CACHE, JUDGE_CACHE, NEEDS, RUBRIC,
  critiqueFromModel, codeCritique, mergeCritiques, fixFor, budgetFor, FIX_TEXT,
  // gen-director: content sense and set design.
  TONES, LIGHT_TONES, FAMILIES, familyOf, tonesOf, assignTones, statWeight, labelReads, senseLabel, stripCoverage,
  heroFact, codeHeadline, repeatsNumber, emptyQuadrants, usesCutout, usesPhoto, setChecks, designSet, ensureCutoutLed, ensureImageLed, directorTier: artDirectorTier,
};
