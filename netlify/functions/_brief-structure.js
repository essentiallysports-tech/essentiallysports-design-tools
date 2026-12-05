'use strict';
// The structure of an editorial brief, read by code before the AI plan
// (owner 2026-12-05: "make sure our model … understands each and every brief,
// takes decision correctly … dont hard code them, those are just examples").
//
// This is a READ, not a rewrite: every line keeps the person's own words.
// It finds, for ANY brief:
//   posts     a doc of several posts ("POST 2", or a second cover after slides)
//   slides    the sections in order: "COVER:", "Cover Slide", "Title slide",
//             "SLIDE 3", "Slide 3:", "slide three -", "Page 2", any casing,
//             with or without a colon. Slide numbers are the ORDER they come in
//             (a lone pasted "Slide 3" is one post, slide 1).
//   copy      the lines meant to be printed (bullets markers off, words as written)
//   directions  never printed, honoured where possible:
//             photo   "Image- X", "IMAGE OF BOTH (NOT HAPPY)", "(image of A and B)",
//                     "photo: X celebrating"  -> { people, mood, both }
//             highlight "(Highlight X in Green)" -> [{ text, color }]
//             reference "Reference Idea: <url>", "Reference" (no url: the lines
//                     after it are still copy)
//             notes   design notes ("The design should be a continuous one…")
//   tweets    the X post links on each slide (a slide of only links is a tweet
//             slide; 4+ links are spread over several slides of at most 3)
//   shapes    a pasted table (tabs, pipes, or one cell per line with ranks like
//             "T-1"), grouped sections (a short header + its lines, 2+ times),
//             a quote with its speaker, a seeded bracket, a closing question.
// Pure and synchronous: no AI, no network. Used by the plan prompt (as a hint
// the model must respect), the plan validator and the "never drop a slide" fill.
const CORE = require('../../frameup-brief-core.js');

const MAX_SLIDES = 10;
const MAX_BRIEF = 12000;
const MAX_TWEETS_PER_SLIDE = 3;
const MAX_TWEETS = 12;

const clean = value => CORE.clean(value);
const WORD_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15 };
const NUM = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)';
const URL_RE = /https?:\/\/[^\s"'<>)\]]+/g;
const isTweet = url => /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^/\s]+\/status(?:es)?\/\d+/i.test(url);
const tidyUrl = url => String(url).replace(/[.,;:!?]+$/, '');

// The text the server works on: tags out, runs of spaces squeezed, but TABS
// KEPT (a sheet paste is tab-separated: its columns must survive) and line
// breaks kept. Capped at MAX_BRIEF characters.
function cleanBrief(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n\t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_BRIEF);
}

// Every X post link, in order, once each (status links only).
function tweetUrls(text) {
  const out = [];
  (String(text || '').match(URL_RE) || []).map(tidyUrl).forEach(url => {
    if (!isTweet(url)) return;
    const key = url.replace(/\?.*$/, '').toLowerCase();
    if (!out.some(u => u.replace(/\?.*$/, '').toLowerCase() === key)) out.push(url);
  });
  return out.slice(0, MAX_TWEETS);
}

// ─── Headers ───────────────────────────────────────────────────────────────
// -> { kind: 'cover'|'slide'|'post', num, rest, numbered } or null.
// (Strict separators: "Cover 2 defense" or "Post 3 points" is copy, not a header.)
const COVER_RE = /^\s*(?:the\s+)?(?:cover(?:\s+(?:slide|page|image|card))?|title\s+(?:slide|page|card))\s*(?:[-–—:.|]+\s*(.*)|\s*$)/i;
const SLIDE_NUM_RE = new RegExp(`^\\s*slide\\s*#?\\s*${NUM}\\b\\s*(?:[-–—:.)|]+\\s*|\\s+|$)(.*)$`, 'i');
const SLIDE_BARE_RE = /^\s*slide\s*(?:[-–—:|]+\s*|\s+)(\S.*)$/i;
const POST_RE = new RegExp(`^\\s*post\\s*#?\\s*${NUM}\\s*(?:[-–—:|]+\\s*(.*)|\\s*$)`, 'i');
// A header's rest that only names the slide's role is a label, not copy.
const ROLE_ONLY_RE = /^(?:title|cover|headline|intro(?:duction)?|outro|cta|closing|close|end|ending|final|conclusion|hook|opener|question)\s*[:.\-–—]?$/i;

function readHeader(line, { bare = false } = {}) {
  const text = String(line || '');
  if (text.length > 220) return null;
  let m = text.match(POST_RE);
  if (m) return { kind: 'post', num: toNum(m[1]), rest: clean(m[2] || ''), numbered: true };
  m = text.match(COVER_RE);
  if (m) return { kind: 'cover', num: 1, rest: clean(m[1] || ''), numbered: true };
  m = text.match(SLIDE_NUM_RE);
  if (m) return { kind: 'slide', num: toNum(m[1]), rest: clean(m[2]), numbered: true };
  if (bare) {
    m = text.match(SLIDE_BARE_RE);
    // "Slide Anthony Davis' Best Landing Spots": a slide with no number, only
    // in a doc that numbers its other slides (never a sentence: "Slide into…").
    if (m && /^[A-Z0-9"“'‘]/.test(m[1])) return { kind: 'slide', num: null, rest: clean(m[1]), numbered: false };
  }
  return null;
}
const toNum = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : (WORD_NUM[String(value || '').toLowerCase()] || null);
};

// ─── Directions (never printed) ────────────────────────────────────────────
const PHOTO_WORD = '(?:images?|img|photos?|pics?|pictures?|visuals?|graphics?|headshots?)';
const PHOTO_LABEL_RE = new RegExp(`^\\s*[([]?\\s*${PHOTO_WORD}\\s*(?:[:\\-–—]+)\\s*(.*?)\\s*[)\\]]?\\s*$`, 'i');
const PHOTO_OF_RE = new RegExp(`^\\s*[([]?\\s*(?:use\\s+(?:an?\\s+)?|add\\s+(?:an?\\s+)?)?${PHOTO_WORD}\\s+(?:of|showing|with)\\s+(.*?)\\s*[)\\]]?\\s*$`, 'i');
const PHOTO_BRACKET_RE = new RegExp(`[([]\\s*((?:use\\s+(?:an?\\s+)?)?${PHOTO_WORD}\\b[^)\\]]*)[)\\]]`, 'gi');
const COLOUR = '(?:#[0-9a-f]{3,8}|[a-z]+(?:[\\s-][a-z]+)?)';
const HIGHLIGHT_RE = new RegExp(`^\\s*[([]?\\s*(?:please\\s+)?(?:highlight(?:ed)?|colou?r|mark)\\s+(.+?)(?:\\s+(?:in|with|as|using)\\s+(?:the\\s+)?(?:colou?r\\s+)?(${COLOUR}))?\\s*[)\\]]?\\s*$`, 'i');
const HIGHLIGHT_BRACKET_RE = /[([]\s*((?:please\s+)?(?:highlight(?:ed)?|colou?r|mark)\s+[^)\]]+)[)\]]/gi;
const REFERENCE_RE = /^\s*[([]?\s*(?:design\s+)?(?:reference|ref|inspiration|inspo)(?:\s+(?:idea|image|post|link|design|pic|photo|example|layout))?s?\s*(?:[:\-–—]+\s*(.*?))?\s*[)\]]?\s*$/i;
// A design note: what the designer should do. Generic shapes only.
const DESIGN_NOTE_RE = /^\s*[([]?\s*(?:(?:design|layout|designer|art|creative|editor'?s?)\s*(?:note|direction|instruction)s?\b|notes?\s+(?:to|for)\s+(?:the\s+)?(?:design|designer|editor)|the\s+(?:design|layout|graphic|carousel|post)\s+(?:should|must|needs?\s+to|will|can)\b|(?:please\s+)?(?:make|keep|design)\s+(?:it|this|the\s+(?:design|slide|slides|layout|graphic|post|carousel))\b|(?:this|it)\s+should\s+(?:be|look|feel)\b|like\s+how\s+you\s+see\b|(?:two|2|both)\s+slides?\s+make|(?:use|add)\s+(?:a|an|the)\s+(?:photo|image|picture|template|layout|colou?r|background|logo|font)\b|(?:no|don'?t\s+use\s+(?:a|the))\s+(?:photo|image|background|logo)\b)/i;
const NOTE_LABEL_RE = /^\s*[([]?\s*(?:note|notes|nb|n\.b\.|fyi|design|layout|colou?r|font|background|bg|caption idea|idea)\s*:\s*/i;

const COLOR_WORDS = new Set(['green', 'red', 'blue', 'yellow', 'orange', 'purple', 'pink', 'gold', 'golden', 'silver', 'black', 'white', 'grey', 'gray', 'teal', 'navy', 'lime', 'cyan', 'magenta', 'maroon', 'brown', 'team', 'brand', 'accent', 'light', 'dark', 'bright', 'neon']);
const isColour = text => {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return false;
  if (/^#[0-9a-f]{3,8}$/.test(t)) return true;
  // "green", "dodger blue", "kelly green", "team colours": the last word names a colour.
  const words = t.split(/[\s-]+/);
  const last = words[words.length - 1];
  return words.length <= 3 && (COLOR_WORDS.has(last) || /colou?rs?$/.test(last));
};
const titleCaseAllCaps = text => (/[a-z]/.test(text) ? text : String(text).toLowerCase().replace(/(^|[\s'’\-.(])([a-z])/g, (m, a, b) => a + b.toUpperCase()));
const GROUP_WORDS = /^(?:both|them|the\s+two|the\s+pair|all|all\s+of\s+them|everyone|each|the\s+duo|the\s+players|him|her|them\s+both|both\s+of\s+them)$/i;
const MOOD_WORDS = /\b(?:not\s+happy|unhappy|happy|sad|upset|angry|mad|smiling|smile|laughing|celebrat\w*|frustrated|dejected|emotional|crying|serious|intense|hug\w*|together|on\s+court|on\s+the\s+field|action|portrait|close[- ]up|draft\s+night|press\s+conference|presser|walking|shaking\s+hands)\b/i;

// "BOTH (NOT HAPPY)", "Anthony Edwards and Rudy Gobert", "X celebrating" ->
// { people: [names], mood, both }
function readPhoto(rest) {
  let text = clean(rest);
  // A bracket cut off by the line's own reader: "BOTH (NOT HAPPY" -> "BOTH (NOT HAPPY)".
  if ((text.match(/[([]/g) || []).length > (text.match(/[)\]]/g) || []).length) text += ')';
  let mood = '';
  const brackets = [...text.matchAll(/[([]([^)\]]+)[)\]]/g)].map(m => clean(m[1]));
  text = clean(text.replace(/[([][^)\]]*[)\]]/g, ' '));
  if (brackets.length) mood = brackets.join(', ');
  // A trailing mood after the names: "Jokic celebrating", "both on draft night".
  const split = text.match(/^(.*?)(?:\s*[,;–—-]\s*|\s+)((?:looking|who\s+(?:is|are)|while|on|at|during|after|before|in|celebrat|smil|laugh|not\s|hug|walk|shak|crying|upset|angry|happy|sad|dejected|frustrated)\b.*)$/i);
  if (split && split[1] && !/^(?:on|at|in)$/i.test(split[1])) {
    text = clean(split[1]);
    mood = clean([split[2], mood].filter(Boolean).join(', '));
  } else if (!split && MOOD_WORDS.test(text) && !/[A-Z]/.test(text.replace(/^\w/, ''))) {
    mood = clean([text, mood].filter(Boolean).join(', '));
    text = '';
  }
  const both = GROUP_WORDS.test(text);
  const people = both ? [] : text.split(/\s*(?:,|&|\+|\/|\band\b|\bwith\b|\bvs\.?\b)\s*/i)
    .map(name => clean(name.replace(/^(?:the\s+|a\s+|an\s+)/i, '')))
    .filter(name => name && name.length > 1 && !GROUP_WORDS.test(name) && /[A-Za-z]/.test(name) && name.split(' ').length <= 5)
    .map(titleCaseAllCaps);
  return { people: people.slice(0, 4), mood: mood.slice(0, 80), both: both || (!people.length && /\bboth\b/i.test(rest)) };
}

const emptyDirections = () => ({ highlight: [], photo: null, reference: '', notes: [] });
function addPhoto(dir, photo) {
  if (!photo) return;
  if (!dir.photo) { dir.photo = { people: [], mood: '', both: false }; }
  photo.people.forEach(p => { if (!dir.photo.people.some(q => q.toLowerCase() === p.toLowerCase())) dir.photo.people.push(p); });
  if (photo.mood && !dir.photo.mood) dir.photo.mood = photo.mood;
  dir.photo.both = dir.photo.both || photo.both;
}
function readHighlight(text) {
  const m = String(text || '').match(HIGHLIGHT_RE);
  if (!m) return null;
  let target = clean(m[1]).replace(/^(?:the\s+(?:row|line|name)\s+(?:for|of)\s+)/i, '');
  let color = clean(m[2] || '');
  // "colour X green" (no "in"): the last word is the colour.
  if (!color) {
    const tail = target.match(/^(.*\S)\s+(\S+)$/);
    if (tail && isColour(tail[2])) { target = clean(tail[1]); color = tail[2]; }
  }
  if (color && !isColour(color)) return null;
  if (!target || target.split(' ').length > 8) return null;
  // "Highlight" as an ordinary word in copy ("Highlights from the win"): needs a colour or brackets.
  if (!color && !/^\s*[([]/.test(text)) return null;
  return { text: target, color: color.toLowerCase() };
}

// One line -> { text (copy left, '' when the line was only directions), dir }
function readLine(line) {
  const dir = emptyDirections();
  let text = String(line || '');
  // Links: X posts are kept apart (tweets); any other link is a reference.
  const tweets = [];
  const others = [];
  text = text.replace(URL_RE, url => { const u = tidyUrl(url); (isTweet(u) ? tweets : others).push(u); return ' '; });
  // Bracketed directions anywhere in the line.
  text = text.replace(PHOTO_BRACKET_RE, (all, inner) => {
    // "(pic left: X)": the slot word is where the photo goes, not who.
    const body = inner.replace(new RegExp(`^\\s*(?:use\\s+(?:an?\\s+)?)?${PHOTO_WORD}\\s*(?:(?:left|right|main|top|bottom|cent(?:er|re)|background|bg|\\d)\\s*)?(?:[:\\-–—]+|\\s*of\\b|\\s*showing\\b|\\s*with\\b)?\\s*`, 'i'), '');
    addPhoto(dir, readPhoto(body));
    return ' ';
  });
  text = text.replace(HIGHLIGHT_BRACKET_RE, (all) => {
    const h = readHighlight(all);
    if (!h) return all;
    dir.highlight.push(h);
    return ' ';
  });
  const rest = clean(text);
  const bare = rest.replace(/^[\s•●▪◦‣∙·*\-–—]+/, '');
  if (!bare) return { text: '', dir, tweets, others };
  // Whole-line directions.
  const ref = bare.match(REFERENCE_RE);
  if (ref && (others.length || tweets.length || !ref[1] || ref[1].split(' ').length <= 6)) {
    dir.reference = others[0] || (ref[1] ? clean(ref[1]) : '') || 'yes';
    return { text: '', dir, tweets, others: [] };
  }
  let m = bare.match(PHOTO_LABEL_RE);
  if (m) { addPhoto(dir, readPhoto(m[1])); return { text: '', dir, tweets, others }; }
  m = bare.match(PHOTO_OF_RE);
  if (m && looksLikeWho(m[1])) { addPhoto(dir, readPhoto(m[1])); return { text: '', dir, tweets, others }; }
  const h = readHighlight(bare);
  if (h) { dir.highlight.push(h); return { text: '', dir, tweets, others }; }
  if (DESIGN_NOTE_RE.test(bare) || NOTE_LABEL_RE.test(bare)) { dir.notes.push(bare.slice(0, 240)); return { text: '', dir, tweets, others }; }
  if (others.length) dir.reference = dir.reference || others[0];
  return { text: rest, dir, tweets, others };
}
// "BOTH (NOT HAPPY)", "Anthony Edwards", "the two of them": who a photo shows
// (never a sentence of copy: "Images of the fans went viral").
function looksLikeWho(rest) {
  const text = clean(String(rest || '').replace(/[([][^)\]]*[)\]]/g, ' '));
  if (!text) return /[([]/.test(rest);
  if (text.length > 70 || /[.!?]$/.test(text)) return false;
  if (GROUP_WORDS.test(text)) return true;
  const words = text.split(' ');
  return words.every(w => /^[A-Z0-9"'’(]/.test(w) || /^(?:and|&|with|of|the|on|at|in|vs\.?|both|after|before|during|not|his|her|their)$/i.test(w) || MOOD_WORDS.test(w));
}
function mergeDir(into, dir) {
  dir.highlight.forEach(h => { if (!into.highlight.some(x => x.text.toLowerCase() === h.text.toLowerCase())) into.highlight.push(h); });
  if (dir.photo) addPhoto(into, dir.photo);
  if (dir.reference && !into.reference) into.reference = dir.reference;
  dir.notes.forEach(n => { if (!into.notes.includes(n)) into.notes.push(n); });
  return into;
}
const hasDirections = dir => Boolean(dir && (dir.highlight.length || dir.photo || dir.reference || dir.notes.length));
// The contract shape (no internal flags): { highlight, photo: { people, mood }, reference, notes }.
function publicDirections(dir) {
  if (!hasDirections(dir)) return null;
  return {
    highlight: dir.highlight.map(h => ({ text: h.text, color: h.color })),
    ...(dir.photo ? { photo: { people: dir.photo.people.slice(), mood: dir.photo.mood || '', ...(dir.photo.both ? { both: true } : {}) } } : {}),
    ...(dir.reference && dir.reference !== 'yes' ? { reference: dir.reference } : (dir.reference ? { reference: '' } : {})),
    notes: dir.notes.slice(0, 4),
  };
}

// ─── Shapes inside a slide ─────────────────────────────────────────────────
const BULLET_LEAD = /^[\s\t]*(?:[•●▪◦‣∙·]|[-–—*](?=\s))\s*/;
const stripBullet = line => clean(String(line).replace(BULLET_LEAD, ''));
const RANK_CELL = /^(?:T-?|=)?\d{1,3}[.)]?$/i;

// A pasted table. Tabs or pipes (a row per line), or one cell per line under
// a header run whose rows start with a rank ("1", "T-1", "=4").
// -> { headers: [..], rows: [{ rank, cells }], rankHeader } or null
function readTable(lines) {
  const list = lines.map(l => String(l).trim()).filter(Boolean);
  // Tabs / pipes.
  // (A bullet glyph set off by tabs, "\t•\tText", is a bullet, not a column.)
  const split = list.map(l => (/\t|\s\|\s|^\||\|$/.test(l) ? l.replace(/^\||\|$/g, '').split(/\t+|\s*\|\s*/).map(c => clean(c)).filter(c => c && !/^[•●▪◦‣∙·*\-–—]+$/.test(c)) : null));
  const wide = split.filter(c => c && c.length >= 2);
  if (wide.length >= 3) {
    const width = Math.max(...wide.map(c => c.length));
    const at = split.findIndex(c => c && c.length >= 2);
    const head = split[at];
    const headIsHeader = head && !head.some(c => /\d/.test(c)) && split.slice(at + 1).some(c => c && c.some(x => /\d/.test(x)));
    const body = (headIsHeader ? split.slice(at + 1) : split.slice(at)).filter(c => c && c.length >= 2);
    if (body.length >= 2) {
      const ranked = body.every(c => RANK_CELL.test(c[0]));
      return {
        headers: headIsHeader ? head.slice(ranked && head.length === width ? 1 : 0) : [],
        rankHeader: headIsHeader && ranked && head.length === width ? head[0] : '',
        rows: body.map(c => (ranked ? { rank: c[0].replace(/[.)]$/, ''), cells: c.slice(1) } : { rank: '', cells: c })),
      };
    }
  }
  // One cell per line: a run of 2-6 header lines (no digits), then rows of the
  // same width each starting with a rank cell.
  for (let start = 0; start < list.length; start += 1) {
    if (!/^(?:rank|rk|#|no\.?|pos(?:ition)?|place|seed)$/i.test(list[start])) continue;
    let width = 0;
    for (let w = 2; w <= 7 && start + w < list.length; w += 1) {
      if (RANK_CELL.test(list[start + w])) { width = w; break; }
      if (/\d/.test(list[start + w])) break;
    }
    if (!width) continue;
    const headers = list.slice(start + 1, start + width);
    const rows = [];
    let at = start + width;
    while (at + width <= list.length && RANK_CELL.test(list[at])) {
      rows.push({ rank: list[at].replace(/[.)]$/, ''), cells: list.slice(at + 1, at + width) });
      at += width;
    }
    if (rows.length >= 3) return { headers, rankHeader: list[start], rows, start, end: at };
  }
  return null;
}

// Grouped sections: a short header line followed by its own lines, 2+ times
// (a team and its assets, a city and its facts). Headers are a numbered line
// ("1. Golden State Warriors") or a short line with no end punctuation
// ("NEW YORK LIBERTY") followed by bullets or shorter lines.
function readGroups(raw) {
  const lines = raw.filter(l => clean(l));
  const isBullet = l => BULLET_LEAD.test(l) && /^[\s\t]*(?:[•●▪◦‣∙·]|[-–—*]\s)/.test(l);
  const numbered = l => /^\s*\d{1,2}[.)]\s+\S/.test(l);
  const shortHead = l => { const t = stripBullet(l); return !isBullet(l) && t.length <= 48 && !/[.!?,;]$/.test(t) && !/^["“]/.test(t) && t.split(' ').length <= 7; };
  const groups = [];
  let cur = null;
  const numberedMode = lines.filter(numbered).length >= 2 && lines.some(l => !numbered(l));
  lines.forEach((line, i) => {
    const next = lines[i + 1] || '';
    const head = numberedMode ? numbered(line) : (shortHead(line) && isBullet(next));
    if (head) { cur = { title: stripBullet(line), lines: [] }; groups.push(cur); return; }
    if (cur) cur.lines.push(stripBullet(line));
  });
  const real = groups.filter(g => g.lines.length >= 1);
  return real.length >= 2 && real.length === groups.length ? real : null;
}

// A quote: words in quote marks (may run over lines) and the speaker on an
// "— Name" line, or before the quote ("Gobert:", "He said:").
function readQuote(raw) {
  const text = raw.join('\n');
  const m = text.match(/["“]([^"”]{12,600})["”]/);
  if (!m) return null;
  const after = text.slice(m.index + m[0].length);
  const by = (after.match(/^\s*\n?\s*[—–-]{1,2}\s*([A-Z][^\n]{1,60})/) || [])[1] || '';
  return { text: clean(m[1]), speaker: clean(by), raw: m[0] };
}

// Seeded matchups ("(2) Jaguars vs (7) Texans", "1 Bills v 4 Chiefs").
const MATCHUP_RE = /^\s*\(?#?\d{1,2}\)?\s*[A-Za-z].{0,40}?\s+(?:vs\.?|v\.?|versus|@)\s+\(?#?\d{1,2}\)?\s*[A-Za-z]/i;
const isQuestion = line => /\?\s*$/.test(clean(line));

// ─── The skeleton ──────────────────────────────────────────────────────────
// Slide sections of one post's text. -> { slides: [...], over, total, supplied, docTitle }
function readSkeleton(text, { max = MAX_SLIDES } = {}) {
  const lines = String(text || '').split('\n');
  const numberedSlides = lines.filter(l => { const h = readHeader(l); return h && h.kind === 'slide' && h.numbered; }).length;
  const sections = [];
  const pre = { header: null, raw: [] };
  let cur = pre;
  lines.forEach(line => {
    const h = readHeader(line, { bare: numberedSlides >= 1 });
    if (h && h.kind !== 'post') { cur = { header: h, raw: [] }; sections.push(cur); return; }
    if (h && h.kind === 'post') return; // a post marker inside one post's text
    cur.raw.push(line);
  });
  const preHasCopy = pre.raw.some(l => readLine(l).text);
  const hasCover = sections.some(s => s.header.kind === 'cover');
  let docTitle = '';
  const all = [];
  if (!sections.length) all.push({ header: null, raw: pre.raw });
  else if (preHasCopy && !hasCover) all.push({ header: { kind: 'cover', num: 1, rest: '', numbered: false, implied: true }, raw: pre.raw });
  else if (preHasCopy) docTitle = clean(pre.raw.map(l => readLine(l).text).filter(Boolean).join(' ')).slice(0, 160);
  // Directions written before the first header (a highlight wish, a photo note) belong to slide 1.
  const preDir = emptyDirections();
  if (sections.length && !(preHasCopy && !hasCover)) pre.raw.forEach(l => mergeDir(preDir, readLine(l).dir));
  all.push(...sections);
  const built = [];
  all.forEach((sec, at) => {
    const dir = emptyDirections();
    if (at === 0) mergeDir(dir, preDir);
    let title = '';
    const tweets = [];
    if (sec.header?.rest) {
      const head = readLine(sec.header.rest);
      mergeDir(dir, head.dir);
      tweets.push(...head.tweets);
      title = ROLE_ONLY_RE.test(head.text) ? '' : head.text;
    }
    const kept = [];
    sec.raw.forEach(line => {
      const read = readLine(line);
      mergeDir(dir, read.dir);
      read.tweets.forEach(u => { if (!tweets.includes(u)) tweets.push(u); });
      if (read.text) kept.push(line.replace(URL_RE, ' ').replace(PHOTO_BRACKET_RE, ' ').replace(HIGHLIGHT_BRACKET_RE, m => (readHighlight(m) ? ' ' : m)).replace(/[^\S\t\n]+$/g, ''));
    });
    // No title on the header line: a heading-like first line is the title
    // (ALL CAPS, or short with no end stop), never a sentence of body copy,
    // a bullet or a numbered list line.
    const firstOk = kept.length && !BULLET_LEAD.test(kept[0]) && !/^\s*\d{1,2}[.)]\s/.test(kept[0]) && isHeading(kept[0]);
    if (!title && firstOk && (kept.length >= 2 || !tweets.length)) title = stripBullet(kept.shift());
    const items = kept.map(stripBullet).filter(Boolean);
    const table = readTable(kept);
    const quote = readQuote(kept);
    const groups = table ? null : readGroups(kept);
    const bracket = kept.filter(l => MATCHUP_RE.test(stripBullet(l))).length >= 4;
    built.push({
      label: sec.header ? (sec.header.implied ? '' : `${sec.header.kind}${sec.header.num ? ` ${sec.header.num}` : ''}`) : '',
      kind: sec.header?.kind || 'single',
      title, items, tweets, dir,
      table, quote, groups, bracket,
      question: Boolean((items.length <= 1 && (isQuestion(title) || (items[0] && isQuestion(items[0])))) && !table),
      raw: kept,
    });
  });
  // Empty sections (a header with nothing under it and no tweets) are not slides.
  const real = built.filter(s => s.title || s.items.length || s.tweets.length);
  // A slide of only X links: at most 3 a slide, spread evenly (4 -> 2 + 2, 5 -> 3 + 2).
  const slides = [];
  real.forEach(s => {
    if (s.tweets.length > MAX_TWEETS_PER_SLIDE && !s.items.length) {
      const parts = Math.ceil(s.tweets.length / MAX_TWEETS_PER_SLIDE);
      const base = Math.floor(s.tweets.length / parts);
      let extra = s.tweets.length % parts;
      let at = 0;
      for (let p = 0; p < parts; p += 1) {
        const size = base + (extra > 0 ? 1 : 0);
        extra -= 1;
        slides.push({ ...s, title: p === 0 ? s.title : '', tweets: s.tweets.slice(at, at + size), dir: p === 0 ? s.dir : emptyDirections(), part: p + 1, parts });
        at += size;
      }
    } else slides.push(s);
  });
  slides.forEach((s, i) => {
    s.n = i + 1;
    s.tweetsOnly = Boolean(s.tweets.length && !s.items.length);
    s.text = [s.title, ...s.items].filter(Boolean).join('\n');
  });
  const total = slides.length;
  return {
    slides: slides.slice(0, max),
    // The words of the sections past the carousel (left out, never merged).
    extra: slides.slice(max).map(sl => sl.text),
    total,
    over: Math.max(0, total - max),
    docTitle,
    supplied: suppliesData(slides),
  };
}
function isHeading(line) {
  const t = clean(line);
  if (!t || t.length > 120) return false;
  if (/^["“]/.test(t)) return false;
  const letters = t.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 4 && letters === letters.toUpperCase()) return true;
  return t.length <= 70 && !/[.,;:]$/.test(t) && t.split(' ').length >= 2 && /^[A-Z0-9"'‘“$]/.test(t) && t.split(' ').filter(w => /^[A-Z0-9]/.test(w)).length >= Math.ceil(t.split(' ').length * 0.6);
}
// The brief already gives the data (a table or a list of 3+ rows, or several
// written slides): nothing to research.
function suppliesData(slides) {
  if (!slides.length) return false;
  if (slides.some(s => s.table && s.table.rows.length >= 3)) return true;
  if (slides.some(s => s.groups && s.groups.length >= 2)) return true;
  if (slides.some(s => s.items.length >= 3)) return true;
  if (slides.filter(s => s.items.length || s.tweets.length).length >= 2) return true;
  return false;
}

// ─── Posts ─────────────────────────────────────────────────────────────────
// A doc of several posts: split at "POST N" lines, and at a cover that comes
// after slides (a new post starts). -> [{ index, title, text }] (index from 1).
function splitPosts(text) {
  const lines = String(text || '').split('\n');
  const posts = [];
  let cur = { marker: '', lines: [], sawSlide: false, sawCover: false };
  const push = () => { if (cur.lines.some(l => clean(l))) posts.push(cur); };
  lines.forEach(line => {
    const h = readHeader(line);
    if (h && h.kind === 'post') { push(); cur = { marker: line.trim(), lines: [], sawSlide: false, sawCover: false }; if (h.rest) cur.lines.push(h.rest); return; }
    if (h && h.kind === 'cover' && (cur.sawSlide || cur.sawCover)) { push(); cur = { marker: '', lines: [], sawSlide: false, sawCover: false }; }
    if (h && h.kind === 'cover') cur.sawCover = true;
    if (h && h.kind === 'slide') cur.sawSlide = true;
    cur.lines.push(line);
  });
  push();
  return posts.map((p, i) => {
    const body = p.lines.join('\n').trim();
    const sk = readSkeleton(body);
    const first = sk.slides[0];
    return { index: i + 1, title: clean(first?.title || first?.items?.[0] || p.marker || `Post ${i + 1}`).slice(0, 120), text: body, slides: Math.min(sk.total, MAX_SLIDES) };
  });
}
// The post to design: the one asked for (1-based), else the first.
function pickPost(posts, want) {
  if (!posts.length) return null;
  const n = Number(want);
  return posts.find(p => p.index === n) || posts[0];
}

// ─── For the plan prompt ───────────────────────────────────────────────────
// The code's read of the structure, slide by slide (the model must keep it).
function promptBlock(skeleton, tweetsByUrl = new Map()) {
  if (!skeleton?.slides?.length) return '';
  const lines = [`FrameUp read the brief's structure (keep it): ${skeleton.slides.length} slide${skeleton.slides.length > 1 ? 's' : ''}${skeleton.over ? ` (the brief has ${skeleton.total}; only the first ${skeleton.slides.length} fit a carousel)` : ''}. Copy for slide N comes only from slide N's text. Never merge, drop or reorder slides.`];
  skeleton.slides.forEach(s => {
    const bits = [];
    if (s.title) bits.push(`title "${s.title.slice(0, 140)}"`);
    if (s.items.length) bits.push(`${s.items.length} line${s.items.length > 1 ? 's' : ''}`);
    if (s.table) bits.push(`a table of ${s.table.rows.length} rows (${[s.table.rankHeader, ...s.table.headers].filter(Boolean).join(' | ') || 'no headers'}): keep every row and every column, invent none`);
    if (s.groups) bits.push(`${s.groups.length} grouped sections (${s.groups.map(g => `"${g.title.slice(0, 40)}": ${g.lines.length} lines`).join('; ')}): keep each section's title and every line`);
    if (s.quote) bits.push(`a quote${s.quote.speaker ? ` by ${s.quote.speaker}` : ''}`);
    if (s.bracket) bits.push('a seeded playoff bracket (every matchup, winner and score kept)');
    if (s.question) bits.push('a closing question');
    if (s.tweets.length) {
      const shown = s.tweets.map((u, i) => { const t = tweetsByUrl.get(u); return t ? `${i + 1}) ${t.authorName} (@${t.handle}): "${String(t.text || '').slice(0, 200)}"` : `${i + 1}) (could not be read)`; });
      bits.push(`${s.tweets.length} X post${s.tweets.length > 1 ? 's' : ''}${s.tweetsOnly ? ` and nothing else: design it as ${s.tweets.length > 1 ? 'twitter-multi' : 'twitter-quote'}` : ''}: ${shown.join(' ')}`);
    }
    const d = publicDirections(s.dir);
    if (d) {
      const ds = [];
      if (d.photo) ds.push(`photo: ${d.photo.people.length ? d.photo.people.join(' and ') : (d.photo.both ? 'both people the slide is about' : 'the subject')}${d.photo.mood ? ` (${d.photo.mood})` : ''}`);
      d.highlight.forEach(h => ds.push(`highlight "${h.text}"${h.color ? ` in ${h.color}` : ''}`));
      if (d.reference !== undefined) ds.push('a reference link (not printed)');
      d.notes.forEach(n => ds.push(`design note "${n.slice(0, 120)}"`));
      bits.push(`DIRECTIONS (never printed, honour them): ${ds.join('; ')}`);
    }
    lines.push(`- Slide ${s.n}${s.label ? ` (the brief's "${s.label.toUpperCase()}")` : ''}: ${bits.join('; ') || 'empty'}`);
  });
  return lines.join('\n');
}

module.exports = {
  MAX_SLIDES, MAX_BRIEF, MAX_TWEETS_PER_SLIDE,
  cleanBrief, tweetUrls, readHeader, readLine, readPhoto, readHighlight, readTable, readGroups, readQuote,
  readSkeleton, splitPosts, pickPost, promptBlock, publicDirections, hasDirections, suppliesData, isTweet, isColour,
};
