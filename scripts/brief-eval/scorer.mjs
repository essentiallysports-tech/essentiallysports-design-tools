// Design from a brief: score one /api/brief-design reply against a case.
//
//   import { scoreResponse } from './scripts/brief-eval/scorer.mjs';
//   const result = scoreResponse(caseDef, responseBody);
//   // -> { id, pass, score, passed, total, checks: [{ name, pass, detail }] }
//
// Pure functions, no I/O. Reads the reply shape of brief-design.js design()
// (options = slide 1, slides = [{ n, slot, option, directions?, tweets? }],
// slideCount, posts, notes, tweets, intent.web) and the shared contract
// (slide.directions { highlight, photo { people, mood }, reference, notes },
// slide.tweets [url], field highlight { row, color }).

// Template classes -> template ids that satisfy them. 'ai-layout' (a new
// layout drawn for the brief) is accepted wherever a fixed template is not
// strictly required; X posts must use the tweet cards.
export const TEMPLATE_CLASSES = {
  cover: ['cover', 'ai-layout'],
  quote: ['quote-card', 'long-quote', 'quote', 'double-entity-quote', 'ai-layout'],
  text: ['asap-template-1', 'bullets-photo', 'multi-panel', 'quote-card', 'ai-layout'],
  list: ['listicle-type-2', 'listicle-type-1', 'asap-template-1', 'bullets-photo', 'multi-panel', 'three-up', 'ai-layout'],
  table: ['listicle-type-1', 'listicle-type-2', 'stat-table', 'ai-layout'],
  stats: ['stats-single-ent', 'player-stat-line', 'stat-table', 'team-record', 'bullets-photo', 'asap-template-1', 'ai-layout'],
  panels: ['multi-panel', 'three-up', 'ai-layout'],
  bracket: ['bracket', 'ai-layout'],
  question: ['question', 'cover', 'ai-layout'],
  tweet: ['twitter-quote', 'twitter-multi'],
};
export const templatesForClasses = classes => [...new Set((classes || []).flatMap(c => TEMPLATE_CLASSES[c] || [c]))];

// Field keys that are settings, not printed copy.
const NON_COPY_KEY = /^(?:colou?rs?|accents?|palette|league|logos?|logoSrc|images?|photos?|photoUrl|src|url|href|layout|variant|align|id|template|kind|type|style|slot|theme|teamId|abbr|tweets|highlight|directions|focus|size|font|tone|mode|confidence|source|credit|teamColors|people)$/i;

// Words that mark a direction or a doc label leaking onto a design. Generic:
// these are how editors write directions in any brief.
const DIRECTION_LEAK = [
  /(?:^|\s)(?:slide|post)\s*#?\s*\d{1,2}\b\s*[-–—:.)|]/i,
  /^\s*(?:slide|post)\s*#?\s*\d{1,2}\s*$/i,
  /\bcover\s*(?:slide)?\s*:/i,
  /^\s*cover\s+slide\s*$/i,
  /\breference(?:\s+idea)?\s*[:\-–—]/i,
  /\bimage\s*(?:of|-|:)/i,
  /\b(?:pic|photo|picture)\s*(?:of|:)/i,
  /\bhighlight\b.*\bin\s+[a-z]+\b/i,
  /\bdesign note\b/i,
  /https?:\/\//i,
];

// Notes a person should never have to read (jargon or internal state).
const NOTE_JARGON = [
  /template limits?/i, /keeps what it had/i, /image pool/i, /ai layout panel/i, /low confidence/i,
  /live web check/i, /\bposts? is \d/i, /\blabell?ed slide \d+.*designed as slide/i, /only essentiallysports links/i,
  /\bplan\b.*\b(?:path|skip|repair)\b/i, /\bjson\b/i, /\b(?:carousel |template )?slot \d\b/i, /\bslots?\b.*\btemplate\b/i, /\bfields? (?:object|key|value)s?\b/i, /\btemplate fields?\b/i, /\bnormali[sz]/i,
];

// ─── Text helpers ──────────────────────────────────────────────────────────
// Case, spacing, curly quotes and dash styles are not "rewording".
export function normText(value, { stars = true } = {}) {
  let s = String(value ?? '')
    .replace(/[​-‍﻿­]/g, '')
    .replace(/[‘’‚′`´]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/…/g, '...');
  if (!stars) s = s.replace(/\*/g, '');
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}
const has = (hay, needle, opts) => normText(hay, opts).includes(normText(needle, opts));
// Paired *emphasis* is a styling mark (bullets-photo stores it in its copy):
// a line the person typed without stars still matches a printed line with it.
// A line typed WITH stars is compared as typed.
export const stripEmphasis = value => String(value ?? '').replace(/\*([^*\n]+)\*/g, '$1');
const hasLine = (hay, line) => has(hay, line) || (!String(line).includes('*') && has(stripEmphasis(hay), line));

export function stringsIn(value, out = [], key = '') {
  if (key && NON_COPY_KEY.test(key)) return out;
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach(item => stringsIn(item, out));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => stringsIn(v, out, k));
  return out;
}

// What a design prints. Fixed templates: the copy in its fields. A new layout
// ('ai-layout'): its literal text layers plus the data its layers bind.
export function printedStrings(option) {
  if (!option || typeof option !== 'object') return [];
  if (option.template === 'ai-layout') {
    const out = [];
    const binds = new Set();
    const bindKey = v => { if (typeof v === 'string' && v) binds.add(v.split('.')[0]); };
    const walk = node => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      // Literal copy on any layer kind (text, pill, number label ...).
      if (typeof node.text === 'string' && (node.type || node.role)) out.push(node.text);
      bindKey(node.bind); bindKey(node.labelBind); bindKey(node.over);
      Object.values(node).forEach(walk);
    };
    walk(option.scene);
    const data = option.layoutData || {};
    // 'subject' is bound too: the server derives it, so it can be wrong.
    binds.forEach(key => { if (key !== 'item' && key !== 'brief' && key !== 'photos') stringsIn(data[key], out); });
    return out.filter(s => String(s).trim());
  }
  const out = stringsIn(option.fields || {});
  if (option.template === 'bracket') out.push(...bracketLines(option.fields));
  return out.filter(s => String(s).trim());
}

// A bracket stores each game as { a: { seed, name }, b, winner, score }: it
// prints "(1) Panthers vs (8) Senators" and the pick with its score
// ("Panthers in 5"), so those are the lines it shows.
function bracketLines(fields) {
  const out = [];
  const team = t => (t && t.name ? `${t.seed ? `(${t.seed}) ` : ''}${t.name}` : '');
  const game = g => {
    if (!g || typeof g !== 'object') return;
    const a = team(g.a), b = team(g.b);
    if (a && b) out.push(`${a} vs ${b}`);
    const won = g.winner === 'a' ? g.a?.name : g.winner === 'b' ? g.b?.name : '';
    if (won && g.score) out.push(`${won} ${g.score}`);
  };
  const f = fields || {};
  (Array.isArray(f.sides) ? f.sides : []).forEach(sd => (sd?.rounds || []).forEach(r => (r?.games || []).forEach(game)));
  (f.final?.games || []).forEach(game);
  return out;
}

// ─── Reading the reply ─────────────────────────────────────────────────────
// -> [{ n, option, slide }] for slide 1..N, in carousel order. Only slides
// that carry a design are listed.
export function slidesOf(response) {
  const r = response || {};
  const out = [];
  const lead = Array.isArray(r.options) ? r.options[0] : null;
  if (lead) out.push({ n: 1, option: lead, slide: (r.slides || []).find(s => s && (s.slot === 0 || s.n === 1) && !s.option) || null });
  (Array.isArray(r.slides) ? r.slides : []).forEach((s, i) => {
    if (!s || !s.option) return;
    const slot = Number.isFinite(Number(s.slot)) ? Number(s.slot) : i + 1;
    out.push({ n: slot + 1, option: s.option, slide: s });
  });
  // A list paginated by the server (option.carousel on the lead design).
  if (lead && Array.isArray(lead.carousel) && !(r.slides || []).length) {
    lead.carousel.forEach((c, i) => { if (c?.option) out.push({ n: (Number(c.slot) || i + 1) + 1, option: c.option, slide: c }); });
  }
  const byN = new Map();
  out.forEach(s => { if (!byN.has(s.n)) byN.set(s.n, s); });
  return [...byN.values()].sort((a, b) => a.n - b.n);
}

// Slides that actually have a design, counted as the unbroken run from
// slide 1. The reply's own slideCount is NOT trusted: the server can report
// the full count while it designed fewer (the 5-slide cap).
export function slideCountOf(response) {
  const have = new Set(slidesOf(response).map(s => s.n));
  let n = 0;
  while (have.has(n + 1)) n += 1;
  return n;
}

// Every design the editor can see for slide 1 (the chosen one and the
// alternatives), plus each later slide's design.
export function alternativesOf(response) {
  const r = response || {};
  return (Array.isArray(r.options) ? r.options.slice(1) : []).map((option, i) => ({ n: 1, alt: i + 2, option }));
}

const tweetUrl = v => (typeof v === 'string' ? v : (v && typeof v.url === 'string' ? v.url : ''));
const tweetKey = u => String(u || '').replace(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i, '').replace(/[?#].*$/, '').toLowerCase();
const tweetUrlsOf = (entry, response) => {
  const urls = [];
  [...(entry?.slide?.tweets || []), ...(entry?.option?.tweets || []), ...(entry?.option?.fields?.tweets || [])].forEach(v => { const u = tweetUrl(v); if (u) urls.push(u); });
  return [...new Set(urls)];
};
// The X posts the server could actually fetch.
const fetchedKeys = response => new Set((response?.tweets || []).map(t => tweetKey(tweetUrl(t))).filter(Boolean));

// Slide 1's directions ride on the reply itself (response.directions).
const directionsOf = (entry, response) => entry?.slide?.directions || entry?.option?.directions || ((entry?.n || 1) === 1 ? response?.directions : null) || {};

// Who the plan MEANT to show (a weaker signal than the photos delivered).
const plannedPeopleOf = (entry, response) => {
  const d = directionsOf(entry, response);
  const names = [...(d.photo?.people || [])];
  const n = entry?.n || 1;
  (response?.intent?.plan?.photos || []).filter(p => (Number(p.slide) || 1) === n).forEach(p => p?.who && names.push(p.who));
  return names.map(String);
};
// Who the delivered photos show: each photo's verified person / who / title.
// Slide 1: the reply's photos (the subject's), the side photos, and a new
// layout's photos. Later slides: photos on the slide or its design.
const photoNames = p => [p?.person, p?.who, ...(Array.isArray(p?.people) ? p.people : []), p?.title].filter(v => typeof v === 'string' && v.trim());
const deliveredPhotosOf = (entry, response) => {
  const out = [];
  const add = (list, fallbackWho = '') => (Array.isArray(list) ? list : [list]).forEach(p => {
    if (!p || typeof p !== 'object' || p.missing || !(p.url || p.src)) return;
    const names = photoNames(p);
    out.push(names.length ? names : (fallbackWho ? [fallbackWho] : []));
  });
  const o = entry?.option || {};
  add(o.photo); add(o.photos); add(o.layoutPhotos); add(entry?.slide?.photo); add(entry?.slide?.photos);
  if ((entry?.n || 1) === 1) {
    // The reply's photos are the subject's (each carries person = subject).
    add(response?.photos, response?.subject || '');
    (response?.sidePhotos || []).forEach(sp => add(sp?.photos, sp?.who || ''));
  }
  return out;
};
// Last name as a whole word, so "Love" is not found in "Lovett".
const lastName = name => normText(name).split(' ').filter(Boolean).pop() || '';
const words = text => normText(text).split(/[^a-z0-9'à-ÿ]+/i).filter(Boolean);
// A hyphenated surname ("Gilgeous-Alexander") is every part, each a whole word.
const nameIn = (want, text) => { const l = words(lastName(want)); if (!l.length) return false; const w = words(text); return l.every(x => w.includes(x)); };
const personFound = (want, names) => names.some(n => nameIn(want, n));

const highlightOf = entry => {
  const out = [];
  const h = entry?.option?.fields?.highlight || entry?.option?.highlight;
  if (h) (Array.isArray(h) ? h : [h]).forEach(v => out.push({ text: v.row || v.text || '', color: v.color || '' }));
  (directionsOf(entry).highlight || []).forEach(v => out.push({ text: v.text || v.row || '', color: v.color || '' }));
  return out;
};

// Colour families, so "#1e90ff" counts as blue and "gold" as yellow.
const COLOUR_NAMES = {
  red: 'red', crimson: 'red', scarlet: 'red', maroon: 'red', burgundy: 'red', cardinal: 'red',
  orange: 'orange', amber: 'orange',
  yellow: 'yellow', gold: 'yellow', golden: 'yellow', maize: 'yellow',
  green: 'green', lime: 'green', emerald: 'green', kelly: 'green',
  teal: 'teal', cyan: 'teal', turquoise: 'teal', aqua: 'teal',
  blue: 'blue', navy: 'blue', royal: 'blue', sky: 'blue', azure: 'blue', columbia: 'blue',
  purple: 'purple', violet: 'purple', lavender: 'purple',
  pink: 'pink', magenta: 'pink', fuchsia: 'pink',
  black: 'black', white: 'white', grey: 'grey', gray: 'grey', silver: 'grey',
};
function hueFamily(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 24) return max < 60 ? 'black' : max > 200 ? 'white' : 'grey';
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 345) return 'red';
  if (h < 42) return 'orange';
  if (h < 68) return 'yellow';
  if (h < 165) return 'green';
  if (h < 195) return 'teal';
  if (h < 255) return 'blue';
  if (h < 295) return 'purple';
  return 'pink';
}
export function colourFamily(value) {
  const s = String(value || '').trim().toLowerCase();
  if (!s) return '';
  let m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (m) {
    const hex = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
    return hueFamily(parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16));
  }
  m = s.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/);
  if (m) return hueFamily(Number(m[1]), Number(m[2]), Number(m[3]));
  const named = words(s).map(w => COLOUR_NAMES[w]).find(Boolean);
  return named || '';
}

// ─── Scoring ───────────────────────────────────────────────────────────────
// A check may be { skip: true } (it could not be judged on this run, e.g. an
// X link the server could not fetch): skips are listed but not scored.
// Options: tweetTexts (the X posts' words, when known); photos: false when
// the host has no ES photo service (a local run: the photos delivered can't
// be judged, only who the plan meant to show).
export function scoreResponse(caseDef, response, { tweetTexts = [], photos: photoService = true } = {}) {
  const c = caseDef || {};
  const e = c.expect || {};
  const r = response || {};
  const checks = [];
  const add = (name, pass, detail = '') => checks.push({ name, pass: Boolean(pass), detail: pass ? '' : detail });
  const skip = (name, detail) => checks.push({ name, pass: true, skip: true, detail });

  if (r.error) {
    add('reply', false, `the server answered with an error: ${String(r.error).slice(0, 160)}`);
    return finish(c, checks);
  }
  const slides = slidesOf(r);
  const alts = alternativesOf(r);
  const bySlide = new Map(slides.map(s => [s.n, s]));
  const printed = slides.map(s => ({ n: s.n, strings: printedStrings(s.option) }));
  const printedAlts = alts.map(a => ({ n: 1, alt: a.alt, strings: printedStrings(a.option) }));
  const allText = printed.flatMap(p => p.strings).join('\n');
  const designed = slideCountOf(r);

  // Slide count: only slides with a design count.
  const notes = (Array.isArray(r.notes) ? r.notes : []).map(String);
  // X posts the server could not read (a local run reads none): a slide of
  // only those posts is judged on the plan's intent. It is kept as an X post
  // card, or left out with one plain note (then the later slides move up one).
  const briefLinks = [...String(c.brief || '').matchAll(/https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[^\s)]+/gi)].map(m => tweetKey(m[0]));
  const fetchedAll = fetchedKeys(r);
  const noTweetRead = briefLinks.length > 0 && !briefLinks.some(k => fetchedAll.has(k));
  const xNotes = notes.filter(n => /\b(?:x|tweets?)\b|\bx posts?\b/i.test(n) && /could not be read|couldn'?t be read|not (?:be )?read|private|deleted|unavailable|left out|not in the carousel/i.test(n));
  const isTweetCard = entry => Boolean(entry && TEMPLATE_CLASSES.tweet.includes(entry.option?.template));
  const droppedTweetSlides = [];
  if (noTweetRead) {
    (e.perSlide || []).filter(w => Number.isFinite(w.tweets) && w.n > 1).sort((a, b) => a.n - b.n).forEach(w => {
      const at = w.n - droppedTweetSlides.length;
      if (!isTweetCard(bySlide.get(at))) droppedTweetSlides.push(w.n);
    });
  }
  // Expected slide n -> the reply's slide number once unreadable X slides are left out.
  const shifted = n => n - droppedTweetSlides.filter(d => d < n).length;
  const entryFor = n => (droppedTweetSlides.includes(n) ? null : bySlide.get(shifted(n)));
  const allowedRaw = Array.isArray(e.slidesAllowed) && e.slidesAllowed.length ? e.slidesAllowed : (Number.isFinite(e.slides) ? [e.slides] : null);
  const allowed = allowedRaw ? allowedRaw.map(n => n - droppedTweetSlides.length) : null;
  if (droppedTweetSlides.length) add('unread X posts: one plain note', xNotes.length === 1, xNotes.length ? `${xNotes.length} notes about the X posts that could not be read, one expected` : `slide ${droppedTweetSlides.join(', ')} (X posts that could not be read) left out with no note saying so`);
  if (allowed) {
    add('slides', allowed.includes(designed), `expected ${allowed.join(' or ')} designed slides, got ${designed}${Number(r.slideCount) && Number(r.slideCount) !== designed ? ` (the reply says ${r.slideCount})` : ''}`);
    const want = Math.max(...allowed);
    const missing = Array.from({ length: want }, (_, i) => i + 1).filter(n => !bySlide.has(n));
    const stray = slides.filter(s => s.n > want).map(s => s.n);
    add('every slide designed', allowed.some(n => Array.from({ length: n }, (_, i) => i + 1).every(k => bySlide.has(k))) && !stray.length,
      `${missing.length ? `slide ${missing.join(', ')} has no design` : ''}${missing.length && stray.length ? '; ' : ''}${stray.length ? `extra slide ${stray.join(', ')}` : ''}`);
  }
  if (Number.isFinite(e.maxPerSlide)) {
    const over = printed.filter(p => p.n > 1 && (e.rows || []).filter(row => p.strings.some(s => has(s, row))).length > e.maxPerSlide).map(p => p.n);
    add('rows per slide', !over.length, `slide ${over.join(', ')} holds more than ${e.maxPerSlide} rows`);
  }
  // Multi-post docs.
  if (Number.isFinite(e.posts)) {
    const got = Array.isArray(r.posts) ? r.posts.length : 0;
    add('posts', got === e.posts, `expected a post picker with ${e.posts} posts, got ${got}`);
  }
  // Every verbatim line, somewhere.
  (e.must || []).forEach(line => add(`line: ${short(line)}`, hasLine(allText, line), `"${short(line)}" is not printed word for word`));
  // A brief that marks its own *emphasis*: no emphasis the person didn't mark.
  const ownEmphasis = new Set([...String(c.brief || '').matchAll(/\*([^*\n]+)\*/g)].map(m => normText(m[1])));
  if (ownEmphasis.size) {
    const added = [...new Set([...allText.matchAll(/\*([^*\n]+)\*/g)].map(m => m[1]).filter(t => !ownEmphasis.has(normText(t))))];
    add('no added emphasis', !added.length, `emphasis the brief didn't mark: ${added.slice(0, 3).map(t => `*${short(t, 30)}*`).join(', ')}`);
  }

  // Directions and labels: on the chosen designs AND every alternative.
  const leakCheck = (sets, prefix) => {
    (e.mustNot || []).forEach(line => {
      const where = sets.filter(p => has(p.strings.join('\n'), line)).map(where => (where.alt ? `slide 1 option ${where.alt}` : `slide ${where.n}`));
      add(`${prefix}direction hidden: ${short(line)}`, !where.length, `the direction "${short(line)}" was printed (${where.join(', ')})`);
    });
    const leaks = [];
    sets.forEach(p => p.strings.forEach(s => {
      DIRECTION_LEAK.forEach(re => {
        const m = String(s).match(re);
        if (m && !(e.must || []).some(line => has(line, m[0]))) leaks.push(`${p.alt ? `slide 1 option ${p.alt}` : `slide ${p.n}`}: "${short(s)}"`);
      });
    }));
    add(`${prefix}no labels printed`, !leaks.length, `labels or directions printed: ${leaks.slice(0, 3).join('; ')}`);
  };
  leakCheck(printed, '');
  if (printedAlts.length) leakCheck(printedAlts, 'alternatives: ');

  // Invented copy: every printed string is the person's (or a tweet's) words.
  const source = normText([c.brief, ...tweetTexts, ...(r.tweets || []).map(t => `${t?.text || ''}\n${t?.authorName || ''}\n${t?.handle || ''}`)].join('\n'), { stars: false });
  const inventedIn = sets => {
    const out = [];
    sets.forEach(p => p.strings.forEach(s => {
      String(s).split(/\n+/).forEach(part => {
        const t = normText(part, { stars: false });
        if (!t || t.length < 3 || /^[\d\s.,:%+\-#()/]+$/.test(t)) return;
        if (!source.includes(t)) out.push(`${p.alt ? `slide 1 option ${p.alt}` : `slide ${p.n}`}: "${short(part)}"`);
      });
    }));
    return out;
  };
  const invented = inventedIn(printed);
  add('no invented copy', !invented.length, `copy not in the brief: ${invented.slice(0, 4).join('; ')}`);
  if (printedAlts.length) {
    const inventedAlt = inventedIn(printedAlts);
    add('alternatives: no invented copy', !inventedAlt.length, `copy not in the brief: ${inventedAlt.slice(0, 4).join('; ')}`);
  }
  // Any design that prints the same line twice (a title repeated as a row or
  // as the body). A fixed template's short repeats (a team on two rows) are
  // fine: there a repeat counts only from 4 words up.
  const dupes = [...printed, ...printedAlts].filter(p => {
    const entry = p.alt ? alts.find(a => a.alt === p.alt) : bySlide.get(p.n);
    const fixed = entry?.option?.template !== 'ai-layout';
    const seen = new Set();
    return p.strings.some(s => {
      const t = normText(stripEmphasis(s), { stars: false });
      if (t.length < 12 || (fixed && t.split(' ').length < 4)) return false;
      if (seen.has(t)) return true;
      seen.add(t);
      return false;
    });
  }).map(p => (p.alt ? `slide 1 option ${p.alt}` : `slide ${p.n}`));
  add('no line printed twice', !dupes.length, `the same line is printed twice on ${dupes.join(', ')}`);

  // Per slide: template class, lines, tweets, people, mood.
  const quoteClassOnly = want => (want.templates || []).length && want.templates.every(t => t === 'quote');
  let unshownTweets = [];
  (e.perSlide || []).forEach(want => {
    if (droppedTweetSlides.includes(want.n)) return; // judged by the one-note check above
    const entry = entryFor(want.n);
    const tag = `slide ${want.n}`;
    if (!entry) { add(`${tag}: designed`, false, `${tag} has no design`); return; }
    const text = (printed.find(p => p.n === shifted(want.n))?.strings || []).join('\n');
    if (want.templates?.length && !(Number.isFinite(want.tweets) && noTweetRead && !isTweetCard(entry))) {
      const ok = templatesForClasses(want.templates);
      add(`${tag}: template`, ok.includes(entry.option.template), `${tag} used "${entry.option.template}", expected ${want.templates.join(' / ')}`);
      // A new layout passes as a quote slide only if it prints a quote AND its speaker.
      if (quoteClassOnly(want) && entry.option.template === 'ai-layout' && (e.quotes || []).length) {
        const q = (e.quotes || []).find(qq => has(text, qq.text, { stars: false }));
        add(`${tag}: quote and speaker`, q && nameIn(q.by, text), `${tag} is a new layout without ${q ? `the speaker (${q.by})` : 'the quote'}`);
      }
    }
    (want.lines || []).forEach(line => add(`${tag}: line ${short(line)}`, hasLine(text, line), `"${short(line)}" is not on ${tag}`));
    if (Number.isFinite(want.tweets) && noTweetRead && !isTweetCard(entry)) {
      // Slide 1 can't be left out: a design of the brief's own words stands
      // in (invented copy is checked above), and one note says the posts were not read.
      add(`${tag}: X posts`, xNotes.length === 1, `${tag}'s X posts could not be read and ${xNotes.length ? `${xNotes.length} notes say so (one expected)` : 'no note says so'}`);
    } else if (Number.isFinite(want.tweets)) {
      const isTweet = TEMPLATE_CLASSES.tweet.includes(entry.option.template);
      const urls = tweetUrlsOf(entry, r);
      const fetched = fetchedKeys(r);
      const need = Math.min(want.tweets, 3);
      if (!isTweet) add(`${tag}: X posts`, false, `${tag} should be an X post card (template "${entry.option.template}")`);
      else if (urls.length && !urls.some(u => fetched.has(tweetKey(u)))) skip(`${tag}: X posts`, `${tag} lists ${urls.length} X link(s) but none could be fetched (unreachable link), so the card can't be judged`);
      else {
        // Shown = the slide's links that were fetched; with no per-slide list, the reply's fetched posts.
        const shown = urls.length ? urls.filter(u => fetched.has(tweetKey(u))).length : Math.min(3, fetched.size);
        add(`${tag}: X posts`, shown >= need, `${tag} should show ${need} X post(s) (${shown} fetched and shown)`);
        if (urls.length < want.tweets && shown < want.tweets) unshownTweets.push({ n: want.n, links: want.tweets, shown: Math.max(shown, urls.length) });
      }
    }
    if (want.people?.length) {
      const planned = plannedPeopleOf(entry, r);
      const missingPlan = want.people.filter(p => !personFound(p, planned));
      add(`${tag}: photo people planned`, !missingPlan.length, `the plan for ${tag} should name ${want.people.join(' and ')}; missing ${missingPlan.join(', ')} (got ${planned.join(', ') || 'nobody'})`);
      // Shown: one delivered photo per person, or one photo naming them all.
      const photos = deliveredPhotosOf(entry, r);
      const missingShown = want.people.filter(p => !photos.some(names => personFound(p, names)));
      if (!photoService) skip(`${tag}: photo people shown`, 'this host has no ES photo service (local run), so the photos delivered are not judged');
      else add(`${tag}: photo people shown`, !missingShown.length, `${tag} photos should show ${want.people.join(' and ')}; no photo of ${missingShown.join(', ')} (photos show ${photos.map(n => n[0]).filter(Boolean).join(', ') || 'nobody'})`);
    }
    if (want.mood) {
      const d = directionsOf(entry, r);
      const plan = (r.intent?.plan?.photos || []).filter(p => (Number(p.slide) || 1) === want.n).map(p => p.moment || p.mood || '').join(' ');
      add(`${tag}: photo mood planned`, has(`${d.photo?.mood || ''} ${plan}`, want.mood), `${tag} photo mood "${want.mood}" was not carried`);
    }
  });

  // Highlight wish: the row named whole (or by its last word, 3+ letters),
  // and a colour of the asked family (or a team named in the brief).
  if (e.highlight) {
    const all = slides.flatMap(highlightOf);
    const rowOk = h => {
      const t = normText(h.text);
      if (t.length < 3) return false;
      return has(t, e.highlight.row) || (lastName(e.highlight.row).length >= 3 && words(t).includes(lastName(e.highlight.row)));
    };
    const colourOk = h => {
      if (!e.highlight.color) return true;
      if (!String(h.color || '').trim()) return false;
      const fam = colourFamily(h.color);
      if (fam) return fam === colourFamily(e.highlight.color);
      // A team / brand as the colour (contract: css colour or team), named in the brief.
      return normText(h.color).length >= 3 && has(c.brief, h.color);
    };
    const hit = all.find(h => rowOk(h) && colourOk(h));
    const near = all.find(rowOk);
    add('highlight', Boolean(hit), near ? `the highlight on "${e.highlight.row}" has colour "${near.color || 'none'}", expected ${e.highlight.color}` : `the highlight on "${e.highlight.row}" (${e.highlight.color || 'any colour'}) was not applied`);
  }

  // Notes: few, plain and true.
  if (Number.isFinite(e.maxNotes)) add('notes count', notes.length <= e.maxNotes, `${notes.length} notes, at most ${e.maxNotes} expected`);
  const jargon = notes.filter(n => NOTE_JARGON.some(re => re.test(n)));
  add('notes plain', !jargon.length, `notes with jargon: ${jargon.map(short).join(' | ')}`);
  // Something left out is said out loud.
  const wantSlides = allowed ? Math.min(...allowed) : 0;
  if (wantSlides && designed < wantSlides) {
    const said = notes.some(n => /\bslides?\b/i.test(n) && /(left out|dropped|not (?:be )?designed|didn'?t fit|did not fit|only|at most|max|limit|first \d+|cut|not in the carousel|left off)/i.test(n));
    add('dropped slides announced', said, `slides ${designed + 1}-${wantSlides} were left out with no note saying so`);
  }
  unshownTweets.forEach(t => {
    const said = notes.some(n => /\b(?:x|tweet|post)s?\b/i.test(n) && /\d/.test(n));
    add(`slide ${t.n}: unshown X posts announced`, said, `slide ${t.n} has ${t.links} X links but shows ${t.shown}, and no note says so`);
  });
  // A note that contradicts the reply ("slides 6-7 were left out" when they are there).
  const falseNotes = notes.filter(n => {
    if (/\bif you want|\bwant (?:it|them|this)\b/i.test(n)) return false; // an offer, not a claim
    const m = n.match(/\bslides?\s+(\d{1,2})(?:\s*(?:-|–|to|and)\s*(\d{1,2}))?[^.]*?\b(?:left out|dropped|not designed|couldn'?t be designed|could not be designed|skipped)\b/i);
    if (!m) return false;
    const from = Number(m[1]), to = Number(m[2] || m[1]);
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i).every(k => bySlide.has(k));
  });
  // A note naming a slide the brief doesn't have ("slides 3, 4, 5" in a 4-slide brief).
  const briefSlides = allowedRaw ? Math.max(...allowedRaw) : 0;
  if (briefSlides) notes.forEach(n => {
    // ("slides 3, 4, 5", "slides 2-4"; in "1-5 on slide 1, 6-10 on slide 2" the 6-10 are rows.)
    const nums = [...n.matchAll(/\bslides?\s+(\d{1,2}(?:\s*(?:-|–|to)\s*\d{1,2})?(?:\s*(?:,|and|&)\s*\d{1,2}(?![\d\-–]))*)/gi)].flatMap(m => m[1].match(/\d{1,2}/g) || []).map(Number);
    if (nums.some(k => k > briefSlides) && !falseNotes.includes(n)) falseNotes.push(n);
  });
  add('notes true', !falseNotes.length, `notes that contradict the reply: ${falseNotes.map(short).join(' | ')}`);

  // Template variety: a carousel of 4+ slides is not one template throughout,
  // and slide 1's alternatives are not all the same design.
  if (slides.length >= 4) {
    const later = slides.filter(s => s.n > 1 && !TEMPLATE_CLASSES.tweet.includes(s.option.template)).map(s => s.option.template === 'ai-layout' ? `ai-layout:${s.option.structure || s.option.scene?.structure || ''}` : s.option.template);
    add('template variety', later.length < 3 || new Set(later).size > 1, `every later slide uses "${later[0]}"`);
  }
  // No 3 identical designs in a row (the photo bullet card and the bullet
  // card are one design here; an X post card or a run-on part breaks a run).
  if (slides.length >= 3) {
    const kind = o => (['bullets-photo', 'asap-template-1'].includes(o.template) ? 'bullets' : o.template === 'ai-layout' ? `ai-layout:${o.structure || o.scene?.structure || Math.random()}` : o.template);
    let prev = '';
    let run = 0;
    let worst = null;
    slides.forEach(s => {
      if (TEMPLATE_CLASSES.tweet.includes(s.option.template) || s.slide?.continues) { prev = ''; run = 0; return; }
      const k = kind(s.option);
      run = k === prev ? run + 1 : 1;
      prev = k;
      if (run >= 3 && !worst) worst = { n: s.n, k };
    });
    add('no 3 alike in a row', !worst, worst ? `slides ${worst.n - 2}-${worst.n} are all "${worst.k}"` : '');
  }
  // A quote the person typed in quote marks keeps them, or sits in a quote
  // design's quote field (which draws its own marks): never bare words that
  // read as ES's own voice.
  {
    const QUOTE_FIELD = { 'quote-card': ['quote'], 'long-quote': ['text'], quote: ['lines'], 'double-entity-quote': ['quote'] };
    const inQuoteField = (o, q) => {
      const keys = QUOTE_FIELD[o?.template] || [];
      const vals = [];
      const walk = (v, k) => { if (typeof v === 'string') { if (keys.includes(k)) vals.push(v); } else if (Array.isArray(v)) v.forEach(x => walk(x, k)); else if (v && typeof v === 'object') Object.entries(v).forEach(([kk, x]) => walk(x, keys.includes(k) ? k : kk)); };
      walk(o?.fields || {}, '');
      if (o?.template === 'ai-layout') stringsIn(o.layoutData?.quotes || [], vals);
      return vals.some(v => has(v, q));
    };
    const typedQuotes = [...String(c.brief || '').matchAll(/["“]([^"”\n]{12,400})["”]/g)].map(m => m[1]);
    const bare = typedQuotes.filter(q => slides.some(s => printedStrings(s.option).some(p => has(p, q))) && !slides.some(s => inQuoteField(s.option, q) || printedStrings(s.option).some(p => has(p, `"${q}"`))));
    add('quote marks kept', !bare.length, `printed without its quote marks: ${bare.slice(0, 2).map(q => `"${short(q, 40)}"`).join(', ')}`);
  }
  if (alts.length) {
    // A template in another layout (Cover stagger vs aligned) is another design.
    const ids = [r.options[0], ...alts.map(a => a.option)].map(o => (o?.template === 'ai-layout' ? `ai-layout:${o.structure || o.scene?.structure || o.name || ''}` : `${o?.template}:${o?.layout || o?.fields?.layout || ''}`));
    add('alternatives differ', new Set(ids).size === ids.length, `slide 1's options repeat a design (${ids.join(', ')})`);
  }

  // No research call when everything is supplied.
  if (e.research === false) {
    const web = r.intent?.web;
    add('no research call', !web, `a web check ran${web?.costUsd ? ` ($${web.costUsd})` : ''}${web?.cached ? ' (cached)' : ''}`);
  }
  return finish(c, checks);
}

function finish(c, checks) {
  const scored = checks.filter(x => !x.skip);
  const passed = scored.filter(x => x.pass).length;
  return { id: c.id, pass: passed === scored.length && scored.length > 0, score: scored.length ? passed / scored.length : 0, passed, total: scored.length, skipped: checks.length - scored.length, checks };
}

function short(value, n = 60) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export default scoreResponse;
