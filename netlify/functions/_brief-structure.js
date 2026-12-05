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
//             photo   "Image- X", "PHOTO OF THE TWO OF THEM (CELEBRATING)", "(image of A and B)",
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
    // Invisible characters a doc pastes (zero-width space / joiners, BOM,
    // soft hyphen): "\u200bCOVER:" is still a label, never printed.
    .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '')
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
const COVER_RE = /^\s*(?:the\s+)?(?:cover(?:\s+(?:slide|page|card))?|title\s+(?:slide|page|card))\s*(?:[-–—:.|]+\s*(.*)|\s*$)/i;
// "Cover image: X", "cover photo - X": a photo note for slide 1, never a header.
const COVER_PHOTO_RE = /^\s*[([]?\s*(?:the\s+)?(?:cover|title)\s+(?:images?|photos?|pics?|pictures?|visuals?|graphics?|art)\s*(?:[:\-–—]+\s*(.*?)|\s+of\s+(.*?))?\s*[)\]]?\s*$/i;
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
    // "Slide Mia Rossi's Best Fits": a slide with no number, only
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
// ("pic idea: the two of them", "photo note - Rodgers": a qualifier word may sit before the colon.)
const PHOTO_LABEL_RE = new RegExp(`^\\s*[([]?\\s*${PHOTO_WORD}\\s*(?:(?:idea|ideas|note|notes|direction|suggestion|vibe|wanted|needed)\\s*)?(?:[:\\-–—]+)\\s*(.*?)\\s*[)\\]]?\\s*$`, 'i');
const PHOTO_OF_RE = new RegExp(`^\\s*[([]?\\s*(?:use\\s+(?:an?\\s+)?|add\\s+(?:an?\\s+)?)?${PHOTO_WORD}\\s+(?:of|showing|with)\\s+(.*?)\\s*[)\\]]?\\s*$`, 'i');
const PHOTO_BRACKET_RE = new RegExp(`[([]\\s*((?:use\\s+(?:an?\\s+)?)?${PHOTO_WORD}\\b[^)\\]]*)[)\\]]`, 'gi');
const COLOUR = '(?:#[0-9a-f]{3,8}|[a-z]+(?:[\\s-][a-z]+)?)';
const HIGHLIGHT_RE = new RegExp(`^\\s*[([]?\\s*(?:please\\s+)?(highlight(?:ed)?|colou?r|mark)\\s+(.+?)(?:\\s+(?:in|with|as|using)\\s+(?:the\\s+)?(?:colou?r\\s+)?(${COLOUR}))?\\s*[)\\]]?\\s*$`, 'i');
const HIGHLIGHT_BRACKET_RE = /[([]\s*((?:please\s+)?(?:highlight(?:ed)?|colou?r|mark)\s+[^)\]]+)[)\]]/gi;
const REFERENCE_RE = /^\s*[([]?\s*(?:design\s+)?(?:reference|ref|inspiration|inspo)(?:\s+(?:idea|image|post|link|design|pic|photo|example|layout))?s?\s*(?:[:\-–—]+\s*(.*?))?\s*[)\]]?\s*$/i;
// A design note: what the designer should do. Generic shapes only.
// A design note: what the designer should do. It needs a designer-facing
// subject or word (design, layout, slide, photo, colour, font, template,
// background…), never a bare "make it" / "it should be" (that is copy:
// "Make it make sense", "It should be unanimous.").
const DESIGN_WORD = '(?:design|layout|slides?|carousel|graphics?|photos?|images?|pictures?|pics?|colou?rs?|fonts?|typefaces?|typography|templates?|backgrounds?|logos?|visuals?|text\\s+size|headline\\s+size|spacing|grid|frame|panels?)';
const DESIGN_NOTE_RE = new RegExp([
  `^\\s*[([]?\\s*(?:(?:design|layout|designer|art|creative|editor'?s?)\\s*(?:note|direction|instruction)s?\\b`,
  `notes?\\s+(?:to|for)\\s+(?:the\\s+)?(?:design|designer|editor)`,
  `the\\s+(?:design|layout|graphic|carousel|slides?|visuals?|background|template)\\s+(?:should|must|needs?\\s+to|will|can|has\\s+to)\\b`,
  `(?:please\\s+)?(?:make|keep|design|style|set)\\s+(?:it|this|them|the\\s+\\w+)\\b.*\\b${DESIGN_WORD}\\b`,
  `(?:please\\s+)?(?:make|keep|design|style)\\s+the\\s+${DESIGN_WORD}\\b`,
  `(?:this|it|they)\\s+should\\s+(?:be|look|feel|span|use|have)\\b.*\\b${DESIGN_WORD}\\b`,
  `(?:use|add|put)\\s+(?:a|an|the|some)\\s+(?:\\w+\\s+)?(?:photo|image|picture|template|layout|colou?r|background|logo|font|graphic)\\b`,
  `(?:no|don'?t\\s+use\\s+(?:a|the|any))\\s+(?:photo|image|background|logo)s?\\b`,
  // A design reference spoken of ("as in the reference", "like the inspo").
  `.*\\b(?:in|from|like|as\\s+in|per|follow|see)\\s+the\\s+(?:reference|ref|inspo|inspiration|example\\s+(?:post|design|image))\\b`,
  // How the slides go together ("these slides should read as one", "both slides form one picture").
  `.*\\bslides?\\b.*\\b(?:make|makes|form|forms|span|spans|together|continuous|connected|flow|one\\s+(?:picture|image|piece))\\b)`,
].join('|'), 'i');
const NOTE_LABEL_RE = /^\s*[([]?\s*(?:note|notes|nb|n\.b\.|fyi|design|layout|colou?r|font|bg|caption idea|design idea)\s*:\s*/i;
// "Design: <words>" / "On the graphic: <words>": the words on the design.
// ("Graphic: X" stays a photo note.)
const DESIGN_COPY_LABEL_RE = /^\s*(?:design|on\s+the\s+(?:design|graphic)|text\s+on\s+(?:the\s+)?(?:design|graphic))\s*[:\-–]\s*(\S.*)$/i;
// What a designer instruction starts with ("use…", "make…", "dark…", "no…").
const INSTRUCTION_START_RE = /^\s*(?:please\s+)?(?:make|use|keep|add|put|show|place|try|go|center|centre|align|stack|split|match|follow|avoid|no|don'?t|do\s+not|dark|light|bold|bright|clean|minimal|simple|big|bigger|small|smaller|same|similar|like|as|with|in)\b/i;
// A request for something the brief does not give ("pull their latest numbers",
// "find a quote from him", "latest numbers please", "headshots for each"):
// a direction (research or photos), never printed, and a gap to fill.
const ASK_NOUN = '(?:stats?|statistics|numbers?|figures?|quotes?|headshots?|photos?|pictures?|images?|logos?|data|rankings?|records?|totals?|averages?|goals|points|teams?|names?|sources?|links?|clips?|videos?|info|information|details|years?|dates?|scores?|results?|odds|salar(?:y|ies)|contracts?|ages?|heights?)';
const ASK_RE = new RegExp([
  `^\\s*[([]?\\s*(?:please\\s+|pls\\s+|can\\s+you\\s+|could\\s+you\\s+|we\\s+need\\s+to\\s+|need\\s+to\\s+)?(?:pull|find|add|look\\s+up|get|grab|include|research|check|confirm|fetch|insert|source|dig\\s+up)\\b(?:\\s+\\S+){0,5}?\\s+${ASK_NOUN}\\b`,
  `^\\s*[([]?\\s*(?:headshots?|photos?|pictures?|images?|logos?)\\s+(?:for|of)\\s+(?:each|every|all|them|the\\s+(?:players?|teams?|top))\\b`,
  `^(?!.*\\d)(?=(?:\\S+\\s+){0,9}\\S+\\s*[)\\]]?\\s*$).*\\b(?:please|pls)\\b`,
].join('|'), 'i');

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
const GROUP_WORDS = /^(?:both|them|the\s+two|(?:the\s+)?two\s+of\s+them|the\s+two\s+(?:men|women|players|coaches|stars)|the\s+pair|all|all\s+of\s+them|everyone|each|the\s+duo|the\s+players|him|her|them\s+both|both\s+of\s+them)$/i;
const MOOD_WORDS = /\b(?:not\s+happy|unhappy|happy|sad|upset|angry|mad|smiling|smile|laughing|celebrat\w*|frustrated|dejected|emotional|crying|serious|intense|hug\w*|together|on\s+court|on\s+the\s+field|action|portrait|close[- ]up|draft\s+night|press\s+conference|presser|walking|shaking\s+hands)\b/i;

// "BOTH (CELEBRATING)", "Ray Okafor and Tom Diaz", "X celebrating" ->
// { people: [names], mood, both }
function readPhoto(rest) {
  let text = clean(rest);
  // A bracket cut off by the line's own reader: "BOTH (SMILING" -> "BOTH (SMILING)".
  if ((text.match(/[([]/g) || []).length > (text.match(/[)\]]/g) || []).length) text += ')';
  let mood = '';
  const brackets = [...text.matchAll(/[([]([^)\]]+)[)\]]/g)].map(m => clean(m[1]));
  text = clean(text.replace(/[([][^)\]]*[)\]]/g, ' '));
  if (brackets.length) mood = brackets.join(', ');
  // "the two of them arguing", "both, fuming": the group, then its mood.
  const group = text.match(/^((?:the\s+)?two\s+of\s+them|both(?:\s+of\s+them)?|them\s+both|the\s+(?:two|pair|duo))\b[\s,;–—-]*(.+)$/i);
  if (group && group[2]) { mood = clean([group[2], mood].filter(Boolean).join(', ')); text = clean(group[1]); }
  // A trailing mood after the names: "Jokic celebrating", "both on draft night".
  const split = text.match(/^(.*?)(?:\s*[,;–—-]\s*|\s+)((?:looking|who\s+(?:is|are)|while|on|at|during|after|before|in|celebrat\w*|smil\w*|laugh\w*|not\s|hug\w*|walk\w*|shak\w*|crying|upset|angry|happy|sad|dejected|frustrated)\b.*)$/i);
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

const emptyDirections = () => ({ highlight: [], photo: null, reference: '', notes: [], asks: [] });
function addPhoto(dir, photo) {
  if (!photo) return;
  if (!dir.photo) { dir.photo = { people: [], mood: '', both: false }; }
  photo.people.forEach(p => { if (!dir.photo.people.some(q => q.toLowerCase() === p.toLowerCase())) dir.photo.people.push(p); });
  if (photo.mood && !dir.photo.mood) dir.photo.mood = photo.mood;
  dir.photo.both = dir.photo.both || photo.both;
}
function readHighlight(text) {
  // ("colour Aberg's row blue pls": a trailing please / thanks is not the colour.)
  const asked = String(text || '').replace(/[\s,]+(?:pls|plz|please|thanks|thx|ty|if possible)[.!]*\s*$/i, '');
  // "make Ferrari's row red": a row named with its colour.
  const made = asked.match(new RegExp(`^\\s*[([]?\\s*(?:please\\s+)?(?:make|turn|paint|shade)\\s+(?:the\\s+)?(.+?)(?:['’]s)?\\s+(?:row|line|entry)\\s+(?:in\\s+)?(${COLOUR})\\s*[)\\]]?\\s*$`, 'i'));
  if (made && isColour(made[2])) return { text: clean(made[1]), color: made[2].toLowerCase() };
  const m = asked.match(HIGHLIGHT_RE);
  if (!m) return null;
  const verb = m[1].toLowerCase();
  let target = clean(m[2]).replace(/^(?:the\s+(?:row|line|name)\s+(?:for|of)\s+)/i, '');
  let color = clean(m[3] || '');
  const bracketed = /^\s*[([]/.test(text);
  // "highlight X green" (no "in"): the last word is the colour, never across
  // a list ("X and Y black" names no single target).
  if (!color && !/(?:\s|^)(?:and|or|&|,)(?:\s|$)|,/.test(target)) {
    const tail = target.match(/^(.*\S)\s+(\S+)$/);
    if (tail && isColour(tail[2])) { target = clean(tail[1]); color = tail[2]; }
  }
  // "Aberg's row" / "the Ferrari line": the row it names.
  target = target.replace(/(?:['’]s)?\s+(?:row|line|entry|name)$/i, '').replace(/^the\s+/i, '') || target;
  // "colour X" / "mark X" is a wish only with the colour asked for ("mark X
  // in gold"): "Mark Andrews in purple and black" is copy about a player.
  if (!/^highlight/.test(verb) && !color) return null;
  if (color && !isColour(color)) return null;
  if (!target || target.split(' ').length > 8) return null;
  // "Highlight" as an ordinary word in copy ("Highlights from the win"): needs a colour or brackets.
  if (!color && !bracketed) return null;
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
  if (ref) {
    const after = ref[1] ? clean(ref[1]) : '';
    // "Reference: <link>", a bare "Reference", or "Reference: the Owls post
    // from May" (it names a design or post): a direction. "Reference: Trade
    // packages for the Owls" is a label on copy: the words after it are copy.
    if (others.length || tweets.length || !after || REF_NAMES_DESIGN.test(after)) {
      dir.reference = others[0] || after || 'yes';
      return { text: '', dir, tweets, others: [] };
    }
    dir.reference = 'yes';
    return { text: after, dir, tweets, others, cut: true };
  }
  let m = bare.match(COVER_PHOTO_RE);
  if (m) {
    const who = clean(m[1] || m[2] || '');
    if (who) addPhoto(dir, readPhoto(who));
    else dir.notes.push(bare.slice(0, 240));
    return { text: '', dir, tweets, others };
  }
  m = bare.match(PHOTO_LABEL_RE);
  if (m) { addPhoto(dir, readPhoto(m[1])); return { text: '', dir, tweets, others }; }
  m = bare.match(PHOTO_OF_RE);
  if (m && looksLikeWho(m[1])) { addPhoto(dir, readPhoto(m[1])); return { text: '', dir, tweets, others }; }
  const h = readHighlight(bare);
  if (h) { dir.highlight.push(h); return { text: '', dir, tweets, others }; }
  // "Note: Stats as of Dec. 4" (a footnote with a date or number, often the
  // line that explains a "*") is printed; other notes are for the designer.
  const footnote = /^\s*(?:note|nb|n\.b\.)\s*:/i.test(bare) && /\d/.test(bare);
  // "Design: Chiefs are 9-0" (a Design: / Caption: brief) labels the words
  // ON the design: the words are printed, the label is not. It is a note only
  // when what follows reads as an instruction (a designer word or an
  // imperative: "Design: dark background", "Layout: use two columns").
  const onDesign = bare.match(DESIGN_COPY_LABEL_RE);
  if (!footnote && onDesign && onDesign[1] && !DESIGN_NOTE_RE.test(onDesign[1]) && !new RegExp(`\\b${DESIGN_WORD}\\b`, 'i').test(onDesign[1]) && !INSTRUCTION_START_RE.test(onDesign[1])) return { text: onDesign[1], cut: true, dir, tweets, others };
  if (!footnote && (DESIGN_NOTE_RE.test(bare) || NOTE_LABEL_RE.test(bare))) { dir.notes.push(bare.slice(0, 240)); return { text: '', dir, tweets, others }; }
  if (ASK_RE.test(bare)) { dir.asks.push(bare.slice(0, 240)); return { text: '', dir, tweets, others }; }
  if (others.length) dir.reference = dir.reference || others[0];
  // A link with a few words that only point at it ("look we want → <link>",
  // "mood board: <link>", "this one = <link>"): the words label the link, a
  // reference, never copy.
  if (others.length && bare.split(' ').length <= 6 && (/[→⟶➜➡=:>»|\-–—]\s*$/.test(bare) || REF_NAMES_DESIGN.test(bare))) return { text: '', dir, tweets, others };
  return { text: rest, dir, tweets, others };
}
// What a "Reference:" line names when it points at a design, not copy.
const REF_NAMES_DESIGN = /\b(?:design|post|layout|template|style|image|photo|pic|picture|carousel|graphic|slide|look|example|like|same\s+as|attached|above|below|earlier|last\s+(?:week|year|time))\b/i;
// "BOTH (SMILING)", "Ray Okafor", "the two of them": who a photo shows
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
  (dir.asks || []).forEach(n => { if (!into.asks.includes(n)) into.asks.push(n); });
  return into;
}
const hasDirections = dir => Boolean(dir && (dir.highlight.length || dir.photo || dir.reference || dir.notes.length || dir.asks?.length));
// The contract shape (no internal flags): { highlight, photo: { people, mood }, reference, notes }.
function publicDirections(dir) {
  if (!hasDirections(dir)) return null;
  return {
    highlight: dir.highlight.map(h => ({ text: h.text, color: h.color })),
    ...(dir.photo ? { photo: { people: dir.photo.people.slice(), mood: dir.photo.mood || '', ...(dir.photo.both ? { both: true } : {}) } } : {}),
    ...(dir.reference && dir.reference !== 'yes' ? { reference: dir.reference } : (dir.reference ? { reference: '' } : {})),
    notes: dir.notes.slice(0, 4),
    // Requests for facts the brief does not give (research fills them; never printed).
    ...(dir.asks?.length ? { asks: dir.asks.slice(0, 4) } : {}),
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
    // A header row holds no value: a header may carry a digit ("3P%", "Top-10s")
    // but is never a number or a rank itself.
    const isValue = c => RANK_CELL.test(c) || /^[#$]?[-+]?[\d.,:/]+[%*]?$/.test(c);
    const headIsHeader = head && !head.some(isValue) && split.slice(at + 1).some(c => c && c.some(x => /\d/.test(x)));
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
      // (A header may carry a digit, "Top-10s" / "3P%"; a value ends the header run.)
      if (/^[#$]?[-+]?[\d.,:/]+[%*]?$/.test(list[start + w])) break;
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
// A short list of bare names, one a line (teams or people: "Warriors" /
// "Hawks" / "Raptors", "NEW YORK LIBERTY"): 3-10 lines, each a name of at
// most 4 words and 26 characters, every word capitalised, no end stop, no
// bare number and no sentence. -> the names, or null. A ranked list with a
// logo or headshot a row shows them better than a bullet card.
const NAME_WORD = /^(?:[A-Z0-9][\w'’.&-]*|of|the|de|la|le|da|van|von|y)$/u;
function readNames(raw) {
  const lines = raw.map(stripBullet).filter(Boolean);
  if (lines.length < 3 || lines.length > 10) return null;
  const isName = t => {
    if (t.length < 2 || t.length > 26 || /[.!?:;,]$/.test(t) || /^["“‘']/.test(t)) return false;
    const words = t.split(' ');
    if (words.length > 4 || !/^[A-Z0-9]/.test(words[0])) return false;
    if (words.some(w => /^[$£€]?[\d.,%]+$/.test(w))) return false;
    return words.every(w => NAME_WORD.test(w)) && /[A-Za-z]{3}/.test(t);
  };
  return lines.every(isName) && new Set(lines.map(l => l.toLowerCase())).size === lines.length ? lines : null;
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
  let slideSinceCover = true;
  lines.forEach(line => {
    const h = readHeader(line, { bare: numberedSlides >= 1 });
    // A second cover header right under a cover ("COVER: X" then "Cover page:
    // Y") is part of that cover: its words are the cover's lines.
    if (h && h.kind === 'cover' && !slideSinceCover && cur.header?.kind === 'cover') { if (h.rest) cur.raw.push(h.rest); return; }
    if (h && h.kind === 'cover') slideSinceCover = false;
    if (h && h.kind === 'slide') slideSinceCover = true;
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
      if (read.text && read.cut) kept.push(read.text);
      else if (read.text) kept.push(line.replace(URL_RE, ' ').replace(PHOTO_BRACKET_RE, ' ').replace(HIGHLIGHT_BRACKET_RE, m => (readHighlight(m) ? ' ' : m)).replace(/[^\S\t\n]+$/g, ''));
    });
    // No title on the header line: a heading-like first line is the title
    // (ALL CAPS, or short with no end stop), never a sentence of body copy,
    // a bullet or a numbered list line.
    const firstOk = kept.length && !BULLET_LEAD.test(kept[0]) && !/^\s*\d{1,2}[.)]\s/.test(kept[0]) && isHeading(kept[0]);
    if (!title && firstOk) title = stripBullet(kept.shift());
    // A slide of X posts with one line of its own ("He was not happy about
    // it." + a link): that line leads the slide (its title), the posts follow.
    if (!title && tweets.length && kept.length === 1 && stripBullet(kept[0]).length <= 160) title = stripBullet(kept.shift());
    const items = kept.map(stripBullet).filter(Boolean);
    const table = readTable(kept);
    const quote = readQuote(kept);
    const groups = table ? null : readGroups(kept);
    const bracket = kept.filter(l => MATCHUP_RE.test(stripBullet(l))).length >= 4;
    const names = !table && !groups && !quote && !bracket && title ? readNames(kept) : null;
    built.push({
      label: sec.header ? (sec.header.implied ? '' : `${sec.header.kind}${sec.header.num ? ` ${sec.header.num}` : ''}`) : '',
      kind: sec.header?.kind || 'single',
      title, items, tweets, dir,
      table, quote, groups, bracket, names,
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
    // A bracket, or a section whose design note asks for two slides, may run
    // over 2 continuous carousel slides.
    s.twoSlides = Boolean(s.bracket || s.dir.notes.some(n => /\b(?:two|2)\s+(?:continuous\s+|connected\s+)?slides\b|\bspan\b|\bacross\s+(?:both|the\s+two|2)\b/i.test(n)));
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
// The brief already gives the data: nothing to research. Real data only: a
// table of 3+ rows, grouped sections, or written slides whose lines carry
// numbers, names or full sentences. Never when the brief asks for something
// it does not give ("pull their latest numbers", "find a quote"), or a "top N"
// lists fewer than N rows.
const TOP_N = new RegExp(`\\btop\\s+${NUM}\\b`, 'i');
const dataLine = line => {
  const t = clean(line);
  if (!t) return false;
  if (/\d/.test(t)) return true;
  if (t.length >= 40) return true;
  return t.split(' ').slice(1).filter(w => /^[A-Z][a-z'’.-]+/.test(w)).length >= 1 && /^[A-Z"“'‘]/.test(t);
};
function suppliesData(slides) {
  if (!slides.length) return false;
  if (slides.some(s => s.dir?.asks?.length)) return false;
  const gap = slides.some(s => {
    const m = `${s.title || ''} ${s.items[0] || ''}`.match(TOP_N);
    if (!m || s.table) return false;
    const want = toNum(m[1]) || 0;
    const rows = s.title && TOP_N.test(s.title) ? s.items.length : s.items.length - 1;
    return want > 1 && rows < want;
  });
  if (gap) return false;
  if (slides.some(s => s.table && s.table.rows.length >= 3)) return true;
  if (slides.some(s => s.groups && s.groups.length >= 2)) return true;
  const data = s => s.items.filter(dataLine).length;
  if (slides.some(s => data(s) >= 3)) return true;
  if (slides.filter(s => data(s) >= 1 || (s.tweetsOnly && s.tweets.length)).length >= 2) return true;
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
    if (h && h.kind === 'post') {
      // A doc's own heading above its first "POST 1" (one or two short lines,
      // no slide, no cover) names the whole doc, not a post of its own: it is
      // left out, so "post 2" is the brief's own Post 2.
      const filled = cur.lines.map(clean).filter(Boolean);
      const heading = !posts.length && !cur.marker && !cur.sawSlide && !cur.sawCover && filled.length <= 2 && filled.every(l => l.length <= 90 && !/https?:\/\//.test(l));
      if (!heading) push();
      cur = { marker: line.trim(), lines: [], sawSlide: false, sawCover: false }; if (h.rest) cur.lines.push(h.rest); return;
    }
    if (h && h.kind === 'cover' && cur.sawSlide) { push(); cur = { marker: '', lines: [], sawSlide: false, sawCover: false }; }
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
    if (s.names) bits.push(`a list of ${s.names.length} names, one a line: show it as a Ranked List (listicle-type-2: the slide title, one row a name, a logo or headshot a row, subtitle empty), never the bullet card`);
    if (s.quote) bits.push(`a quote${s.quote.speaker ? ` by ${s.quote.speaker}` : ''}`);
    if (s.bracket) bits.push('a seeded playoff bracket (every matchup, winner and score kept)');
    if (s.twoSlides) bits.push('this section may fill 2 carousel slides (give the second half under the same "n" with "part": 2)');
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
      (d.asks || []).forEach(n => ds.push(`request "${n.slice(0, 120)}" (a gap: fill it from research or the facts given, never print the request)`));
      bits.push(`DIRECTIONS (never printed, honour them): ${ds.join('; ')}`);
    }
    lines.push(`- Slide ${s.n}${s.label ? ` (the brief's "${s.label.toUpperCase()}")` : ''}: ${bits.join('; ') || 'empty'}`);
  });
  return lines.join('\n');
}

module.exports = {
  MAX_SLIDES, MAX_BRIEF, MAX_TWEETS_PER_SLIDE,
  cleanBrief, tweetUrls, readHeader, readLine, readPhoto, readHighlight, readTable, readGroups, readNames, readQuote,
  readSkeleton, splitPosts, pickPost, promptBlock, publicDirections, hasDirections, suppliesData, isTweet, isColour,
};
