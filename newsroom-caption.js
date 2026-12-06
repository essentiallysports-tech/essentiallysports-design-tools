// Newsroom caption kit: one caption builder for the server (netlify/functions/newsroom.js)
// and the page (newsroom-view.js calls window.NewsroomCaption).
//
// The caption only prints the story's own words, so it carries no invented fact:
//   1. the headline line: opts.lead when given (grounded card copy the page
//      checked), else the story title for an ES story, else (another outlet's
//      story) the first checked fact, never that outlet's headline;
//   2. the fact line, ONLY when the story's facts were checked (ed.checked):
//      the first ed.facts entry that doesn't just repeat the title, else the
//      quote, else the summary's first sentence when it is a real sentence
//      (not a teaser such as a question, "Here are..." or a "might" line);
//   3. "Full story in the first comment." only when there is an ES link to put
//      there (the story's own, or an ES article in its coverage);
//   4. the page's hashtags (page.tags, "#" added, at most 8).
// Blocks are separated by a blank line. Nothing AI-written (pick angle, why,
// hook) is ever used here. An empty string means "no caption we can stand
// behind": the page asks the editor to write it. Pure: no DOM, no network.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NewsroomCaption = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FIRST_COMMENT = 'Full story in the first comment.';
  const LINK_REMINDER = 'Post the story link as the first comment.';
  const MAX_CAPTION = 2000;
  const MAX_TAGS = 8;
  const MIN_LEAD = 25;

  const clean = value => String(value == null ? '' : value)
    .replace(/<[^>]*>/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Words a full stop doesn't end a sentence after ("The No. 3 Texas
  // Longhorns", "Dr. J", "St. Louis", "U.S. Open", "vs. Georgia", "A. Smith").
  const ABBREV = new Set(['no', 'nos', 'st', 'jr', 'sr', 'dr', 'mr', 'mrs', 'ms', 'vs', 'v', 'gen', 'col', 'lt', 'sgt', 'capt', 'gov', 'sen', 'rep', 'pres', 'prof', 'rev', 'ft', 'mt', 'ave', 'blvd', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'inc', 'co', 'corp', 'ltd', 'est', 'approx', 'etc', 'al', 'fig', 'u.s', 'u.k', 'u.n', 'd.c', 'a.m', 'p.m', 'e.g', 'i.e']);
  // The word just before index i (lower case, inner dots kept: "u.s").
  function wordBefore(text, i) {
    const m = text.slice(0, i).match(/([A-Za-z][A-Za-z.]*)$/);
    return m ? m[1].toLowerCase() : '';
  }
  const abbrevWord = w => ABBREV.has(w) || /^[a-z]$/.test(w) || /^(?:[a-z]\.)+[a-z]$/.test(w);
  const endsInAbbrev = sentence => {
    const s = clean(sentence);
    return /\.$/.test(s) && abbrevWord(wordBefore(s, s.length - 1));
  };

  // The first sentence of a text: a ".", "!" or "?" followed by a space and a
  // capital, digit or quote ends it, unless the "." closes an abbreviation or a
  // single initial. When no sentence end is found the whole text comes back.
  function firstSentence(text) {
    const value = clean(text);
    if (!value) return '';
    const re = /[.!?]["”’)]?(?=\s+["“‘(A-Z0-9])/g;
    let m;
    while ((m = re.exec(value))) {
      if (value[m.index] === '.' && abbrevWord(wordBefore(value, m.index))) continue;
      return value.slice(0, m.index + m[0].length).trim();
    }
    return value;
  }

  // A line that teases rather than states: a question, "Here are...", a
  // "might" / "may" line, or one that talks to the reader.
  const isTeaser = line => {
    const s = clean(line);
    return !s || /\?["”’]?$/.test(s) || /^(?:here(?:'s|’s| is| are)|this is|these are|find out|see why|check out)\b/i.test(s)
      || /\b(?:might|may)\b/i.test(s) || /\byou(?:r)?\b/i.test(s);
  };
  // A usable lead sentence: long enough, a real sentence, not cut at an abbreviation.
  const goodSentence = line => {
    const s = clean(line);
    return s.length >= MIN_LEAD && !endsInAbbrev(s) && !isTeaser(s);
  };

  // Word overlap of a line with the title, 0..1 (share of the line's words).
  // Words are cut to 4 letters ("scores" ~ "scored"); small words are left out.
  const SMALL = new Set('the and for with was were has had his her its are but from that this into after over than then they them who what when will also just'.split(' '));
  const wordsOf = value => clean(value).toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ')
    .filter(w => w.length >= 2 && !SMALL.has(w) && !/^(?:a|an|as|at|by|in|is|it|of|on|or|to)$/.test(w)).map(w => (w.length > 4 ? w.slice(0, 4) : w));
  function overlap(line, title) {
    const a = wordsOf(line);
    const b = new Set(wordsOf(title));
    if (!a.length || !b.size) return 0;
    return a.filter(w => b.has(w)).length / a.length;
  }
  const repeatsTitle = (line, title) => clean(line).toLowerCase() === clean(title).toLowerCase() || overlap(line, title) >= 0.6;

  // Page hashtags: "#NFL #NFLNews" (string) or ["NFL", "NFLNews"] (array).
  function hashtags(page) {
    const raw = Array.isArray(page && page.tags) ? page.tags : String((page && (page.tags || page.tag)) || '').split(/[\s,]+/);
    const out = [];
    raw.forEach(tag => {
      const word = String(tag || '').replace(/^#+/, '').trim();
      if (/^[A-Za-z0-9_]{1,40}$/.test(word) && !out.includes(`#${word}`)) out.push(`#${word}`);
    });
    return out.slice(0, MAX_TAGS);
  }

  const isChecked = story => Boolean(story && story.ed && story.ed.checked === true);
  const factsOf = story => (story && story.ed && Array.isArray(story.ed.facts) ? story.ed.facts.map(clean).filter(Boolean) : []);
  const quoteLine = story => {
    const q = story && story.ed && story.ed.quote;
    const t = q && clean(q.text);
    return t ? `“${t.replace(/^["“”]+|["“”]+$/g, '')}”${clean(q.speaker) ? ` – ${clean(q.speaker)}` : ''}` : '';
  };
  const isEsStory = story => !(story && story.isEs === false);

  // The fact lines of a CHECKED story, in order of preference (never the title
  // again, never a teaser). [] when the story's facts weren't checked.
  function factLines(story) {
    if (!isChecked(story)) return [];
    const title = clean(story && story.title);
    const out = [];
    factsOf(story).forEach(f => { if (!repeatsTitle(f, title) && !out.includes(f)) out.push(f); });
    const quote = quoteLine(story);
    if (quote) out.push(quote);
    const sentence = firstSentence(story && story.summary);
    if (goodSentence(sentence) && !repeatsTitle(sentence, title) && !out.includes(sentence)) out.push(sentence);
    return out;
  }
  // The fact line: the first of factLines(), or ''.
  const factLine = story => factLines(story)[0] || '';

  // The headline line: opts.lead, else the ES title, else (another outlet)
  // the first checked fact. '' when there is none we can stand behind.
  function headlineLine(story, opts = {}) {
    const lead = clean(opts && opts.lead);
    if (lead) return lead;
    if (isEsStory(story)) return clean(story && story.title);
    return factLines(story)[0] || '';
  }

  const httpsOnly = value => (/^https:\/\/[^\s/@]+\.[^\s/@]+/i.test(clean(value)) ? clean(value) : '');
  const isEsLink = value => /^https:\/\/(?:[a-z0-9-]+\.)*essentiallysports\.com(?:[/?#]|$)/i.test(clean(value));
  // The link an ES page may post as the first comment: the server's esLink,
  // else an ES story's own ES link. '' for another outlet's story with no ES article.
  function linkFor(story) {
    const es = httpsOnly(story && story.esLink);
    if (es && isEsLink(es)) return es;
    const own = httpsOnly(story && story.link);
    return isEsStory(story) && own && isEsLink(own) ? own : '';
  }

  function captionFor(story, page, opts = {}) {
    const head = headlineLine(story, opts);
    if (!head) return '';
    const facts = factLines(story).filter(f => f !== head && !repeatsTitle(f, head));
    const blocks = [head, facts[0] || '', linkFor(story) ? FIRST_COMMENT : '', hashtags(page).join(' ')].filter(Boolean);
    return blocks.join('\n\n').slice(0, MAX_CAPTION);
  }

  return Object.freeze({
    captionFor, firstSentence, hashtags, factLine, factLines, headlineLine, linkFor, isTeaser, endsInAbbrev, goodSentence, overlap,
    FIRST_COMMENT, LINK_REMINDER, MAX_TAGS,
  });
}));
