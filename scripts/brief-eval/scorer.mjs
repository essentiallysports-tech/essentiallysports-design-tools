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
const NON_COPY_KEY = /^(?:colou?rs?|accents?|palette|league|logos?|logoSrc|images?|photos?|photoUrl|src|url|href|layout|variant|align|id|template|kind|type|style|slot|theme|teamId|abbr|tweets|highlight|directions|focus|size|font|tone|mode|confidence|source)$/i;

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
  /\bplan\b.*\b(?:path|skip|repair)\b/i, /\bjson\b/i, /\bslot\b/i, /\bfields?\b/i, /\bnormali[sz]/i,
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
    const walk = node => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      if (node.type === 'text' && typeof node.text === 'string') out.push(node.text);
      if (typeof node.bind === 'string') binds.add(node.bind.split('.')[0]);
      if (typeof node.over === 'string') binds.add(node.over.split('.')[0]);
      Object.values(node).forEach(walk);
    };
    walk(option.scene);
    const data = option.layoutData || {};
    binds.forEach(key => { if (key !== 'item' && key !== 'brief' && key !== 'photos' && key !== 'subject') stringsIn(data[key], out); });
    return out.filter(s => String(s).trim());
  }
  return stringsIn(option.fields || {}).filter(s => String(s).trim());
}

// ─── Reading the reply ─────────────────────────────────────────────────────
// -> [{ n, option, slide }] for slide 1..N, in carousel order.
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

export function slideCountOf(response) {
  const r = response || {};
  const slides = slidesOf(r);
  const listed = slides.length ? Math.max(...slides.map(s => s.n)) : 0;
  return Math.max(Number(r.slideCount) || 0, listed);
}

const tweetUrlsOf = (entry, response) => {
  const urls = [];
  const push = v => { if (typeof v === 'string') urls.push(v); else if (v && typeof v.url === 'string') urls.push(v.url); };
  (entry?.slide?.tweets || []).forEach(push);
  (entry?.option?.tweets || []).forEach(push);
  (entry?.option?.fields?.tweets || []).forEach(push);
  if (!urls.length && entry?.option) {
    const t = entry.option.template;
    const all = (response?.tweets || []).length;
    if (t === 'twitter-quote' && all) return [null];
    if (t === 'twitter-multi' && all) return Array(Math.min(3, all)).fill(null);
  }
  return urls;
};

const directionsOf = entry => entry?.slide?.directions || entry?.option?.directions || {};

const peopleOf = (entry, response) => {
  const d = directionsOf(entry);
  const names = [...(d.photo?.people || [])];
  const o = entry?.option || {};
  [o.photo?.who, ...(o.photo?.people || []), ...(o.people || [])].forEach(v => v && names.push(v));
  if (entry?.n === 1) {
    if (response?.subject) names.push(response.subject);
    (response?.sidePhotos || []).forEach(p => p?.who && names.push(p.who));
    (response?.intent?.plan?.photos || []).filter(p => (Number(p.slide) || 1) === 1).forEach(p => p?.who && names.push(p.who));
  } else {
    (response?.intent?.plan?.photos || []).filter(p => Number(p.slide) === entry?.n).forEach(p => p?.who && names.push(p.who));
  }
  return names.map(String);
};
// "Shai Gilgeous-Alexander" is found when any reply name holds his last name.
const lastName = name => normText(name).split(' ').filter(Boolean).pop() || '';
const personFound = (want, names) => names.some(n => normText(n).split(/\s+and\s+|\s*&\s*|,\s*/).some(part => part.includes(lastName(want))));

const highlightOf = entry => {
  const out = [];
  const h = entry?.option?.fields?.highlight || entry?.option?.highlight;
  if (h) (Array.isArray(h) ? h : [h]).forEach(v => out.push({ text: v.row || v.text || '', color: v.color || '' }));
  (directionsOf(entry).highlight || []).forEach(v => out.push({ text: v.text || v.row || '', color: v.color || '' }));
  return out;
};

// ─── Scoring ───────────────────────────────────────────────────────────────
export function scoreResponse(caseDef, response, { tweetTexts = [] } = {}) {
  const c = caseDef || {};
  const e = c.expect || {};
  const r = response || {};
  const checks = [];
  const add = (name, pass, detail = '') => checks.push({ name, pass: Boolean(pass), detail: pass ? '' : detail });

  if (r.error) {
    add('reply', false, `the server answered with an error: ${String(r.error).slice(0, 160)}`);
    return finish(c, checks);
  }
  const slides = slidesOf(r);
  const bySlide = new Map(slides.map(s => [s.n, s]));
  const printed = slides.map(s => ({ n: s.n, strings: printedStrings(s.option) }));
  const allText = printed.flatMap(p => p.strings).join('\n');

  // Slide count.
  if (Number.isFinite(e.slides)) {
    const got = slideCountOf(r);
    add('slides', got === e.slides, `expected ${e.slides} slides, got ${got}`);
  }
  // Multi-post docs.
  if (Number.isFinite(e.posts)) {
    const got = Array.isArray(r.posts) ? r.posts.length : 0;
    add('posts', got === e.posts, `expected a post picker with ${e.posts} posts, got ${got}`);
  }
  // Every verbatim line, somewhere.
  (e.must || []).forEach(line => add(`line: ${short(line)}`, has(allText, line), `"${short(line)}" is not printed word for word`));
  // Directions are never printed.
  (e.mustNot || []).forEach(line => add(`direction hidden: ${short(line)}`, !has(allText, line), `the direction "${short(line)}" was printed`));
  // Generic label / direction leaks (unless the leak text is the person's copy).
  const leaks = [];
  printed.forEach(p => p.strings.forEach(s => {
    DIRECTION_LEAK.forEach(re => {
      const m = String(s).match(re);
      if (m && !(e.must || []).some(line => has(line, m[0]))) leaks.push(`slide ${p.n}: "${short(s)}"`);
    });
  }));
  add('no labels printed', !leaks.length, `labels or directions printed: ${leaks.slice(0, 3).join('; ')}`);

  // Invented copy: every printed string is the person's (or a tweet's) words.
  const source = normText([c.brief, ...tweetTexts, ...(r.tweets || []).map(t => `${t?.text || ''}\n${t?.authorName || ''}\n${t?.handle || ''}`)].join('\n'), { stars: false });
  const invented = [];
  printed.forEach(p => p.strings.forEach(s => {
    String(s).split(/\n+/).forEach(part => {
      const t = normText(part, { stars: false });
      if (!t || t.length < 3 || /^[\d\s.,:%+\-#()/]+$/.test(t)) return;
      if (!source.includes(t)) invented.push(`slide ${p.n}: "${short(part)}"`);
    });
  }));
  add('no invented copy', !invented.length, `copy not in the brief: ${invented.slice(0, 4).join('; ')}`);

  // Per slide: template class, lines, tweets, people, mood.
  (e.perSlide || []).forEach(want => {
    const entry = bySlide.get(want.n);
    const tag = `slide ${want.n}`;
    if (!entry) { add(`${tag}: designed`, false, `${tag} has no design`); return; }
    if (want.templates?.length) {
      const ok = templatesForClasses(want.templates);
      add(`${tag}: template`, ok.includes(entry.option.template), `${tag} used "${entry.option.template}", expected ${want.templates.join(' / ')}`);
    }
    const text = (printed.find(p => p.n === want.n)?.strings || []).join('\n');
    (want.lines || []).forEach(line => add(`${tag}: line ${short(line)}`, has(text, line), `"${short(line)}" is not on ${tag}`));
    if (Number.isFinite(want.tweets)) {
      const isTweet = TEMPLATE_CLASSES.tweet.includes(entry.option.template);
      const shown = tweetUrlsOf(entry, r).length;
      const need = Math.min(want.tweets, 3);
      add(`${tag}: X posts`, isTweet && shown >= need, `${tag} should show ${need} X post(s) (template "${entry.option.template}", ${shown} shown)`);
    }
    if (want.people?.length) {
      const names = peopleOf(entry, r);
      const missing = want.people.filter(p => !personFound(p, names));
      add(`${tag}: photo people`, !missing.length, `${tag} photo should show ${want.people.join(' and ')}; missing ${missing.join(', ')} (got ${names.join(', ') || 'nobody'})`);
    }
    if (want.mood) {
      const d = directionsOf(entry);
      const plan = (r.intent?.plan?.photos || []).filter(p => (Number(p.slide) || 1) === want.n).map(p => p.moment || '').join(' ');
      add(`${tag}: photo mood`, has(`${d.photo?.mood || ''} ${plan}`, want.mood), `${tag} photo mood "${want.mood}" was not carried`);
    }
  });

  // Highlight wish.
  if (e.highlight) {
    const all = slides.flatMap(highlightOf);
    const hit = all.find(h => has(h.text, e.highlight.row) || has(e.highlight.row, h.text || '\u0000'));
    add('highlight', Boolean(hit) && (!e.highlight.color || !hit.color || has(hit.color, e.highlight.color) || !/^[a-z]+$/i.test(hit.color)),
      `the highlight on "${e.highlight.row}" (${e.highlight.color || 'any colour'}) was not applied`);
  }

  // Notes: few and plain.
  const notes = Array.isArray(r.notes) ? r.notes : [];
  if (Number.isFinite(e.maxNotes)) add('notes count', notes.length <= e.maxNotes, `${notes.length} notes, at most ${e.maxNotes} expected`);
  const jargon = notes.filter(n => NOTE_JARGON.some(re => re.test(n)));
  add('notes plain', !jargon.length, `notes with jargon: ${jargon.map(short).join(' | ')}`);

  // No research call when everything is supplied.
  if (e.research === false) {
    const web = r.intent?.web;
    add('no research call', !web, `a web check ran${web?.costUsd ? ` ($${web.costUsd})` : ''}${web?.cached ? ' (cached)' : ''}`);
  }
  return finish(c, checks);
}

function finish(c, checks) {
  const passed = checks.filter(x => x.pass).length;
  return { id: c.id, pass: passed === checks.length && checks.length > 0, score: checks.length ? passed / checks.length : 0, passed, total: checks.length, checks };
}

function short(value, n = 60) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export default scoreResponse;
