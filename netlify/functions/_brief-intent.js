'use strict';
// Brief intelligence, shared by Generate (es-generate.js) and Design from a
// brief (brief-design.js). Before 2026-11-28 both pipelines went straight from
// the brief to a template: a list brief with no facts in ES coverage ("make a
// listicle of 7 people top 7 nfl players currently") came back as a Cover
// with no photo and a note asking the editor to "swap in the list". This
// module makes each run do what a designer would:
//
//   1. understand()   read the ask first: format (listicle / comparison /
//                     stats / quote / result / timeline / announcement...),
//                     the number of items N, sport, position, subjects and
//                     timeframe ("currently" = this season). Code heuristics
//                     first; a cheap model read only when the code is unsure.
//                     Explicit asks ("listicle", "top 7", "vs", "quote") lock
//                     the template family; Cover only for real headline or
//                     announcement briefs, never as a fallback for a list.
//   2. researchGaps() fill the facts the ask needs and ES coverage can't give
//                     (a current top-N, this season's numbers, an exact quote)
//                     with ONE web-grounded call through the Vercel AI Gateway
//                     (feature "design-research", cheapest Claude tier with
//                     web search, capped per call, cached 6 h per brief).
//   3. build*()       a complete design straight from the research, used when
//                     the writer misses the ask (never a placeholder).
//   4. checkDesigns() the self-check before anything is returned: template
//                     matches the ask, N rows, no placeholder or "swap in"
//                     text, no empty photo slot. critic() is the cheap model
//                     second look (light tier), once per run.
//   5. rowPhotos()    a verified photo per list row (ES photo pool through
//                     the asset service, caption-evidence check of
//                     _photo-verify.js; the paid vision check is skipped for
//                     row thumbnails, so rows cost $0).
//
// Pure code + injected deps: no network of its own (tests mock every call).

const director = require('./_creative-director.js');
const { findSport } = require('./_lint-spec.js');
const CORE = require('../../frameup-brief-core.js');
const ALIAS = require('./_name-aliases.js');

const VERSION = '2026-11-28-iq1';
// (Real HTML tags only: "3 < 5", "<3" and "<20" are the person's copy.)
const clean = value => CORE.stripTags(String(value ?? ''))
  .replace(/[‐-―−]/g, '-')
  .replace(/[’‘]/g, "'")
  .replace(/[“”]/g, '"')
  .replace(/\s+/g, ' ')
  .trim();
const squash = text => ` ${String(text || '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9]+/g, ' ').trim()} `;
const within = (value, max) => {
  const text = clean(value);
  return text && text.length <= max ? text : '';
};

// ─── Templates by family ───────────────────────────────────────────────────
// primary: the templates that answer the ask (best first). allowed: what may
// also appear when the family is locked (a second option). Social Media
// template ids (Generate's ten + the brief's Timeline).
const FAMILIES = {
  listicle: { primary: ['listicle-type-2', 'listicle-type-1'], allowed: ['listicle-type-2', 'listicle-type-1'] },
  comparison: { primary: ['stats-double-ent', 'double-entity-quote'], allowed: ['stats-double-ent', 'double-entity-quote', 'cover'] },
  stats: { primary: ['player-stat-line', 'stats-single-ent'], allowed: ['player-stat-line', 'stats-single-ent', 'cover'] },
  quote: { primary: ['quote', 'long-quote', 'double-entity-quote'], allowed: ['quote', 'long-quote', 'double-entity-quote'] },
  result: { primary: ['team-record'], allowed: ['team-record', 'cover', 'player-stat-line'] },
  timeline: { primary: ['asap-template-1'], allowed: ['asap-template-1', 'cover'] },
  announcement: { primary: ['cover'], allowed: ['cover', 'quote', 'long-quote'] },
};
const PHOTO_TEMPLATES = new Set(['cover', 'quote', 'long-quote', 'stats-single-ent', 'player-stat-line', 'team-record', 'asap-template-1', 'bullets-photo']);
const LIST_TEMPLATES = new Set(['listicle-type-1', 'listicle-type-2']);

// ─── Reading the ask (code) ────────────────────────────────────────────────
const NUMBER_WORDS = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const NUM = '(\\d{1,2}|three|four|five|six|seven|eight|nine|ten)';
const toNumber = word => (/^\d+$/.test(word) ? Number(word) : NUMBER_WORDS[String(word).toLowerCase()] || null);

// Positions say the sport even when the brief doesn't ("top 5 QBs").
const POSITIONS = [
  { re: /\b(?:qbs?|quarterbacks?)\b/i, label: 'QBs', single: 'QB', full: 'quarterbacks', sport: 'NFL' },
  { re: /\b(?:wrs?|wide receivers?|receivers?)\b/i, label: 'WRs', single: 'WR', full: 'wide receivers', sport: 'NFL' },
  { re: /\b(?:rbs?|running backs?|rushers?)\b/i, label: 'RBs', single: 'RB', full: 'running backs', sport: 'NFL' },
  { re: /\b(?:tes?|tight ends?)\b/i, label: 'TEs', single: 'TE', full: 'tight ends', sport: 'NFL' },
  { re: /\b(?:edge rushers?|pass rushers?|defensive ends?)\b/i, label: 'Edge Rushers', single: 'EDGE', full: 'edge rushers', sport: 'NFL' },
  { re: /\b(?:cbs?|cornerbacks?)\b/i, label: 'CBs', single: 'CB', full: 'cornerbacks', sport: 'NFL' },
  { re: /\b(?:point guards?)\b/i, label: 'Point Guards', single: 'PG', full: 'point guards', sport: 'NBA' },
  { re: /\b(?:centers?|centres?)\b/i, label: 'Centers', single: 'C', full: 'centers', sport: '' },
  { re: /\b(?:pitchers?|aces)\b/i, label: 'Pitchers', single: 'P', full: 'pitchers', sport: 'MLB' },
  { re: /\b(?:goalies?|goaltenders?)\b/i, label: 'Goalies', single: 'G', full: 'goalies', sport: 'NHL' },
  { re: /\b(?:coaches?|head coaches?)\b/i, label: 'Coaches', single: 'HC', full: 'head coaches', sport: '' },
  { re: /\b(?:teams?)\b/i, label: 'Teams', single: 'Team', full: 'teams', sport: '', teams: true },
];
const LEAGUES = [
  { re: /\bnfl\b|\bfootball\b(?!\s+club)/i, sport: 'NFL' },
  { re: /\bwnba\b/i, sport: 'WNBA' },
  { re: /\bnba\b|\bbasketball\b/i, sport: 'NBA' },
  { re: /\bmlb\b|\bbaseball\b/i, sport: 'MLB' },
  { re: /\bnhl\b|\bhockey\b/i, sport: 'NHL' },
  { re: /\bcollege football\b|\bcfb\b|\bncaaf\b/i, sport: 'CFB' },
  { re: /\bf1\b|\bformula (?:1|one)\b/i, sport: 'F1' },
  { re: /\bnascar\b/i, sport: 'NASCAR' },
  { re: /\bgolf\b|\bpga\b|\bliv\b|\bthe open\b|\bopen championship\b|\bryder cup\b|\bthe masters\b/i, sport: 'Golf' },
  { re: /\btennis\b|\batp\b|\bwta\b|\bgrand slams?\b|\bwimbledon\b|\broland garros\b|\baustralian open\b|\bus open\b/i, sport: 'Tennis' },
  { re: /\bufc\b|\bmma\b/i, sport: 'UFC' },
];

// Lists pasted into the brief: "1. Name - Team" / "#1 Name (Team) 1,200 YDS".
function parseListBrief(brief) {
  const lines = String(brief || '').split('\n').map(line => line.trim()).filter(Boolean);
  const rows = [];
  let title = '';
  lines.forEach(line => {
    const match = line.match(/^(?:#\s?)?(\d{1,2})\s*[.):-]\s*(.+)$/) || line.match(/^#(\d{1,2})\s+(.+)$/);
    if (!match) { if (!rows.length && !title) title = clean(line); return; }
    const rest = clean(match[2]);
    // Name first, then the value after a dash, comma, colon or bracket.
    const split = rest.match(/^(.+?)\s*(?:\s[-–—:|]\s|,\s|\(|\t)\s*(.+?)\)?$/);
    const entity = clean(split ? split[1] : rest);
    const value = clean(split ? split[2] : '');
    if (entity) rows.push({ rank: String(Number(match[1])), entity, value });
  });
  if (rows.length >= 3 && rows.filter(r => CORE.isStatUnit(r.entity)).length * 2 < rows.length) return { title, rows: rows.slice(0, 10) };
  return bareListBrief(lines);
}

// A pasted ranking written "1 Ohio State" (no "." or "#"): only a run of 3+
// lines whose numbers count up 1, 2, 3 (ties repeat) is a list, so one
// headline that starts with a number ("5 rookies who…") never is.
function bareListBrief(lines) {
  let best = null;
  let run = [];
  let title = '';
  let lastText = '';
  const close = () => {
    // (Stat units one a line, "1 TD / 2 INT / 3 sacks", are a stat line, not a ranking.)
    // (Nor counts of things, "2 Super Bowl rings": a ranking names players or teams.)
    if (run.length >= 3 && run.filter(r => CORE.isStatUnit(r.entity)).length * 2 >= run.length) run = [];
    if (run.length >= 3 && run.some(r => CORE.isCountedThing(r.entity))) run = [];
    if (run.length >= 3 && (!best || run.length > best.rows.length)) best = { title, rows: run };
    run = [];
  };
  lines.forEach(line => {
    const match = line.match(/^(\d{1,2})\s+([A-Za-z\u00c0-\u024f].*)$/);
    if (!match) { close(); lastText = clean(line); return; }
    const rank = Number(match[1]);
    const last = run.length ? Number(run[run.length - 1].rank) : -1;
    if (!(run.length && (rank === last + 1 || rank === last))) {
      close();
      // (A run starts at 1, as the core reader's does.)
      if (rank > 1) return;
      title = lastText;
    }
    const rest = clean(match[2]);
    const split = rest.match(/^(.+?)\s*(?:\s[-–—:|]\s|,\s|\(|\t)\s*(.+?)\)?$/);
    const entity = clean(split ? split[1] : rest);
    const value = clean(split ? split[2] : '');
    if (entity) run.push({ rank: String(rank), entity, value });
  });
  close();
  return best ? { title: best.title, rows: best.rows.slice(0, 10) } : null;
}

// Capitalised names (people or teams), plus known single surnames the brief
// types in lower case ("mahomes vs allen"). Leagues, months and filler are out.
const NAME_STOP = new Set(('a an the and or but of in on at to for with from by as is are was were be top best make create design give post listicle list ranking rankings rank ranked quote quotes stats stat vs versus win wins loss beat beats '
  + 'nfl nba wnba mlb nhl ncaa cfb ufc pga f1 nascar qb qbs wr wrs rb rbs te tes cb cbs season week today currently right now this year his her their new '
  + 'january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday i me my we our').split(' '));
function subjectsIn(text) {
  const out = [];
  const source = String(text || '').replace(/[“”"]([^“”"]*)[“”"]/g, ' ');
  for (const match of source.matchAll(/\b[A-Z][a-zA-Z'.-]+(?:\s+[A-Z][a-zA-Z'.-]+){0,2}/g)) {
    const words = match[0].split(/\s+/).filter(word => !NAME_STOP.has(word.toLowerCase().replace(/'s$/, '')));
    const name = words.filter(word => !/^[A-Z]{2,4}$/.test(word)).join(' ').replace(/'s$/, '');
    if (name.length >= 3 && !out.some(n => squash(n) === squash(name))) out.push(name);
  }
  return out.slice(0, 4);
}

const TOPIC_FILLER = new Set('being having going doing still never always after before while their there where which about would could should first years months weeks child years eventually regularly through slide'.split(' '));
// The main person's full name when the brief gives only the first name and a
// relative's full name in the same sentence ("When Azzi was a toddler, she was
// adopted by Tim Fudd" -> "Azzi Fudd"). A plain second name ("LeBron passes
// Kareem Abdul-Jabbar") is never borrowed: only a family cue links them.
const FAMILY_CUE = /\b(?:adopt\w*|married|wife|husband|mother|father|mom|dad|son|daughter|brothers?|sisters?|siblings?|parents?|family|uncle|aunt|cousin|grand\w*|born to|foster\w*|step\w+)\b/i;
function fullSubject(ask) {
  const main = clean(ask?.subject);
  if (!main || /\s/.test(main) || !/^[A-Z]/.test(main)) return '';
  const raw = String(ask.raw || '');
  const sentences = raw.split(/\n|(?<=[.!?])\s+/);
  for (const sentence of sentences) {
    // The sentence names them, or (in a brief about them) says "her" / "his".
    const names = new RegExp(`\\b${main.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(sentence) || /^\W*(?:her|his)\b/i.test(sentence.replace(/^\s*[•●◦*–—-]\s*/, ''));
    if (!names || !FAMILY_CUE.test(sentence)) continue;
    const full = CORE.namesIn(sentence).find(name => /^[A-Z][a-zA-Z'’.-]+\s+[A-Z][a-zA-Z'’.-]+$/.test(name) && !name.split(' ').includes(main));
    if (full) return `${main} ${full.split(' ').pop()}`;
  }
  return '';
}

// A first name or nickname the brief never completes ("Azzi", "Wemby"): an
// ES tag (the most used one holding that name), else the light model's read.
// tags(name) -> full name | '' | null (unreachable); aiText: the light tier.
// -> { name, source: 'brief'|'es-tag'|'model'|'', cost }
// tags(query) -> [{ name, count }] (ES tags, most used first) | null.
// A tag answers when it is a person's 2-3 word name that is the query, holds
// it as a word, or (a nickname of 4+ letters) starts a word with its first
// three letters ("Wemby" -> "Victor Wembanyama"); the most used wins.
const TAG_PICKS = new Map();
function pickTag(query, list) {
  const want = squash(query).trim();
  if (!want || !Array.isArray(list)) return '';
  const score = tag => {
    const name = clean(tag?.name);
    if (!/^[A-Z][a-zA-Z'’.-]+(?:\s+[A-Z][a-zA-Z'’.-]+){1,2}$/.test(name) || (Number(tag.count) || 0) < 5) return 0;
    const words = squash(name).trim().split(' ');
    if (want.includes(' ')) {
      if (squash(name).trim() === want || squash(name).trim().startsWith(want)) return 3;
      // gen-photo: same surname, first name a nickname / longer form ("Steph Curry" -> "Stephen Curry").
      const w = want.split(' ');
      return words[words.length - 1] === w[w.length - 1] && ALIAS.sameFirst(words[0], w[0]) ? 2 : 0;
    }
    if (words.includes(want)) return 2;
    return want.length >= 4 && words.some(w => w.startsWith(want.slice(0, 3))) ? 1 : 0;
  };
  const best = list.map(tag => ({ tag, s: score(tag) })).filter(x => x.s).sort((a, b) => b.s - a.s || (b.tag.count || 0) - (a.tag.count || 0))[0];
  return best ? clean(best.tag.name) : '';
}
async function resolveSubject(intent, { tags = null, aiText = null, brief = '', track = null, timeoutMs = 2500 } = {}) {
  const name = clean(intent?.subject);
  if (!name || intent?.format === 'listicle') return { name, source: '', cost: 0 };
  const single = !/\s/.test(name);
  // gen-photo: a nickname the alias table knows ("Bron", "SGA", "Steph Curry").
  const alias = ALIAS.canonical(name);
  if (alias) return { name: alias, source: 'alias', cost: 0 };
  if (!single && !intent.subjectGuessed && typeof tags !== 'function') return { name, source: 'brief', cost: 0 };
  if (typeof tags === 'function') {
    const lookup = async q => {
      const key = squash(q).trim();
      const hit = TAG_PICKS.get(key);
      if (hit && clock.now() - hit.at < 24 * 3600e3) return hit.value;
      const list = await Promise.race([Promise.resolve(tags(q)).catch(() => null), new Promise(r => setTimeout(() => r(null), timeoutMs))]);
      if (!Array.isArray(list)) return '';
      const value = pickTag(q, list);
      if (TAG_PICKS.size > 500) TAG_PICKS.clear();
      TAG_PICKS.set(key, { at: clock.now(), value });
      return value;
    };
    const confirmed = intent.subjectGuessed ? await lookup(name) : '';
    if (confirmed) return { name: confirmed, source: 'es-tag', cost: 0 };
    if (!single && !intent.subjectGuessed) {
      // A two / three word name: its canonical ES tag ("Steph Curry" -> "Stephen Curry"), else as written.
      const full = await lookup(name) || await lookup(name.split(/\s+/).pop());
      const sameSurname = full && squash(full).trim().split(' ').pop() === squash(name).trim().split(' ').pop();
      return sameSurname && pickTag(name, [{ name: full, count: 99 }]) ? { name: full, source: 'es-tag', cost: 0 } : { name, source: 'brief', cost: 0 };
    }
    if (single) {
      const found = await lookup(name);
      if (found) return { name: found, source: 'es-tag', cost: 0 };
    }
  }
  if (!single) return { name, source: 'brief', cost: 0 };
  if (aiText) {
    try {
      const reply = await aiText({
        tier: 'light',
        system: 'You name the main athlete or sports person a brief is about. Reply with JSON only.',
        messages: [{ role: 'user', content: `Brief: ${clean(brief).slice(0, 700)}\nThe brief calls them "${name}". Their full name as fans know it, only if you are sure: {"name": "First Last" or ""}` }],
        json: true, maxTokens: 40, timeoutMs, track,
      });
      const parsed = extractJson(reply.text) || {};
      const full = clean(parsed.name);
      if (/^[A-Z][a-zA-Z'’.-]+(?:\s+[A-Z][a-zA-Z'’.-]+){1,2}$/.test(full) && squash(full).includes(` ${squash(name).trim()} `)) return { name: full, source: 'model', cost: Number(reply.cost) || 0 };
      return { name, source: '', cost: Number(reply.cost) || 0 };
    } catch (error) { /* keep the brief's name */ }
  }
  return { name, source: '', cost: 0 };
}

// The season a "currently" means on a date (US leagues).
function seasonFor(sport, now = new Date()) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  if (['NBA', 'NHL', 'CBB Men', 'CBB Women'].includes(sport)) {
    const start = month >= 10 ? year : year - 1;
    return `${start}-${String(start + 1).slice(2)}`;
  }
  if (['MLB', 'WNBA', 'NASCAR', 'F1', 'Golf', 'Tennis'].includes(sport)) return String(month >= 3 ? year : year - 1);
  // NFL / CFB: the season starts in September and ends in February.
  return String(month >= 8 ? year : year - 1);
}

const ANNOUNCE_RE = /\b(?:announc\w*|official(?:ly)?|breaking|signs?|signed|signing|traded?|trades|re-?signs?|extension|hired|fired|named|retir(?:es|ed|ing|ement)|returns?|joins?|welcome|confirmed|launch\w*|cover image|cover post|headline post|headline)\b/i;
const SCORE_RE = /(?:^|[^\d/.-])(\d{1,3})\s?[-–]\s?(\d{1,3})(?![\d/.-])/;

// -> the ask. Pure, synchronous. The words-only read (format, N, pasted
// table, quotes, stats, head-to-head, score, timeline) is the shared core's
// readAsk (frameup-brief-core.js, also behind the brief box's shortlist);
// this adds the sport, team, position, season and the template families.
function readIntent(brief, { now = new Date() } = {}) {
  const text = clean(brief);
  const ask = CORE.readAsk(brief);
  const t = text.toLowerCase();
  const why = [];
  let format = ask.format;
  if (format === 'open' && (ANNOUNCE_RE.test(t.slice(0, 240)) || /\bcover\b/.test(t))) format = 'announcement';
  const instruction = /^(?:make|create|do|design|give|build|need|want|can you|could you|please|i need|i want|show)\b/i.test(t) || /\b(?:make|create|design)\s+(?:a|an|me)\b/i.test(t);
  const position = POSITIONS.find(p => p.re.test(t)) || null;
  let sport = (LEAGUES.find(l => l.re.test(t)) || {}).sport || '';
  // A team named in the brief, but never a word of a person's full name
  // ("Angel Reese" is not the Angels).
  const people = (text.match(/\b[A-Z][a-z'.-]+\s+[A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+)?/g) || []).filter(name => !director.teamInText(name, sport) || name.split(' ').length > 1 && !/\b(?:city|bay|new|los|san|st\.?|green|kansas|tampa|las)\b/i.test(name));
  const teamText = people.reduce((acc, name) => acc.replace(name, ' '), text);
  const teamHit = director.teamInText(teamText, sport);
  if (!sport && teamHit?.sport) sport = teamHit.sport;
  if (!sport && position?.sport) sport = position.sport;
  sport = findSport(sport) || sport;
  // A first name or nickname with the surname elsewhere in the brief
  // ("Azzi" ... "adopted by Tim Fudd" -> "Azzi Fudd").
  const fullName = fullSubject(ask);
  if (fullName) ask.subject = fullName;
  const subjects = [...new Set([ask.subject, ...ask.subjects, ...(ask.sections?.length || ask.headline ? [] : subjectsIn(text))].filter(Boolean))]
    .filter(name => !teamHit || !squash(name).includes(squash(teamHit.team))).slice(0, 4);
  const current = /\b(?:currently|current|right now|rn|rite now|now|this season|this year|this week|today|tonight|so far|at the moment|in (?:20\d\d))\b/.test(t);
  // Families: the ask's own (primary first), plus what else the brief holds
  // (a quote beside a stat line, a score beside a quote: "multi" briefs).
  const PRIMARY = { [ask.format]: CORE.askTemplates(ask), announcement: ['cover'] };
  if (ask.format === 'tweet') PRIMARY.tweet = [];
  const EXTRA = { 'two-quote': ['quote', 'long-quote'], quote: ['double-entity-quote'], comparison: ['double-entity-quote'], result: ['player-stat-line'] };
  const signals = [];
  const lower = t.slice(0, 240);
  if (ask.quotes.length || /\bquotes?\b/.test(lower)) signals.push('quote', 'long-quote');
  if (ask.quotes.length >= 2) signals.push('double-entity-quote');
  if (ask.record) signals.push('team-record');
  if (ask.stats.length >= 3 || /\bstats?\b/.test(lower)) signals.push('player-stat-line', 'stats-single-ent');
  if (ask.h2h || /\bvs\.?\b|\bversus\b|\bcompare\b/.test(lower) && ask.subjects.length + subjectsIn(text).length >= 2) signals.push('stats-double-ent');
  if (ask.table || (format !== 'listicle' && /\btop \d+\b|\brank\b/.test(lower))) signals.push('listicle-type-2', 'listicle-type-1');
  if (/\bcover\b/.test(lower)) signals.push('cover');
  const primary = PRIMARY[format] || [];
  // A Cover may follow as a second option, never lead (the self-check orders
  // the ask's own family first); a list brief gets no Cover unless it asks.
  const coverOk = format !== 'listicle' || /\bcover\b/.test(lower);
  const strict = primary.length ? [...new Set([...primary, ...(EXTRA[format] || []), ...signals, ...(coverOk ? ['cover'] : [])])] : [];
  const allowed = strict;
  const fam = { primary, strict, allowed };
  const locked = ask.locked && primary.length > 0 && format !== 'timeline';
  if (format !== 'open') why.push(format === 'listicle' ? (ask.table ? 'pastes a ranking' : ask.n ? `asks for a top ${ask.n}` : 'asks for a ranking')
    : format === 'two-quote' ? 'quotes two people' : format === 'comparison' ? 'compares two sides' : format === 'result' ? `gives a result${ask.record ? ` (${ask.record})` : ''}`
      : format === 'announcement' ? 'is a headline or announcement' : `asks for a ${format}`);

  const what = position ? position.label : /\bteams?\b/.test(t) ? 'Teams' : 'Players';
  const season = seasonFor(sport || position?.sport || 'NFL', now);
  const needs = [];
  if (format === 'listicle' && !ask.table) needs.push('items');
  if (format === 'comparison' && !ask.h2h) needs.push('h2h-stats');
  if (format === 'stats' && ask.stats.length < 3) needs.push('stats');
  if (format === 'quote' && !ask.quotes.length) needs.push('quote');
  if (format === 'two-quote' && ask.quotes.length < 2) needs.push('quote');
  if (format === 'result' && !ask.record) needs.push('score');
  const n = format === 'listicle' ? (ask.n || (ask.table ? ask.table.rows.length : 5)) : null;
  const topic = format === 'listicle'
    ? `top ${n} ${sport ? `${sport} ` : ''}${position ? position.full : ask.topic || what.toLowerCase()} ${current ? `(${season} season, right now)` : ''}`.replace(/\s+/g, ' ').trim()
    : ask.headline ? `${ask.subject || ''} ${squash(`${ask.headline} ${(ask.bullets || []).join(' ')}`).trim().split(' ').filter(w => w.length >= 5 && !TOPIC_FILLER.has(w) && !squash(`${ask.subject} ${ask.subjects.join(' ')}`).includes(` ${w} `)).filter((w, i, all) => all.indexOf(w) === i).slice(0, 3).join(' ')}`.trim()
      : text.slice(0, 160);
  // What ES search looks for: the subject, else the brief's topic words
  // ("nfl players", "f1 race"), never the instruction words.
  const esQuery = (format === 'listicle' ? ask.topic : (ask.subject || subjects[0] || teamHit?.team || ask.topic)) || text.split(' ').slice(0, 4).join(' ');
  return {
    version: VERSION,
    format,
    locked,
    family: fam,
    n,
    nAsked: ask.n !== null && ask.n !== undefined,
    sport,
    position: position ? position.single : '',
    positionLabel: position ? position.label : '',
    what,
    team: teamHit?.team || '',
    subject: ask.subject || '',
    subjects,
    timeframe: current ? 'current' : '',
    season,
    quoted: ask.quotes[0]?.text || '',
    headline: ask.headline || '',
    bullets: ask.bullets || [],
    sections: ask.sections || [],
    subjectGuessed: Boolean(fullName),
    pasted: ask.table,
    ask,
    instruction,
    needs,
    needsResearch: ask.needsResearch,
    topic,
    esQuery: clean(esQuery).slice(0, 80),
    confidence: format === 'open' ? 'low' : 'high',
    why,
    source: 'rules',
  };
}

// The template family for an ask: { primary, allowed (brief box), strict (Generate) }.
function family(intent) {
  if (intent?.family) return intent.family;
  const fam = FAMILIES[intent?.format];
  return fam ? { ...fam, strict: fam.strict || fam.allowed } : { primary: [], allowed: [], strict: [] };
}

// Which templates a run may use. Locked asks keep their family (Generate:
// the strict list, no Cover for a list, quote, stats or score brief); the
// editor's own picks win when they overlap, otherwise the picks stand.
function lockTypes(intent, picked = [], known = null, { strict = true } = {}) {
  const fam = family(intent);
  const list = strict ? fam.strict : fam.allowed;
  const ok = type => !known || known.includes(type);
  if (!intent?.locked || !list?.length) return picked;
  const allowed = list.filter(ok);
  if (!picked.length) return allowed;
  const both = picked.filter(type => allowed.includes(type));
  return both.length ? both : picked;
}

// ─── Reading the ask (model, only when the code is unsure) ────────────────
const MODEL_FORMATS = ['listicle', 'comparison', 'stats', 'quote', 'result', 'timeline', 'announcement', 'open'];
async function understand(brief, { aiText = null, track = null, now = new Date(), timeoutMs = 3500 } = {}) {
  const intent = readIntent(brief, { now });
  // A link or a named subject already says what the post is about.
  if (intent.confidence === 'high' || !aiText || !intent.instruction || /https?:\/\//.test(String(brief)) || intent.subjects.length) return { intent, cost: 0 };
  try {
    const reply = await aiText({
      tier: 'light',
      system: 'You read a design brief for a sports social post and say what it asks for. Reply with JSON only.',
      messages: [{ role: 'user', content: `Brief: ${clean(brief).slice(0, 600)}\nToday: ${now.toISOString().slice(0, 10)}\nReply: {"format": one of ${MODEL_FORMATS.join('|')}, "n": number of list items or null, "sport": "NFL|NBA|WNBA|MLB|NHL|CFB|..." or "", "subjects": ["people or teams named"], "current": true if it means this season}` }],
      json: true, maxTokens: 200, timeoutMs, track,
    });
    const parsed = extractJson(reply.text) || {};
    const format = MODEL_FORMATS.includes(parsed.format) ? parsed.format : 'open';
    const next = { ...intent, source: 'model', confidence: format === 'open' ? 'low' : 'medium' };
    if (format !== 'open') {
      next.format = format;
      next.why = [...intent.why, `read as ${format} by the model`];
      if (format === 'listicle') {
        const n = Number(parsed.n);
        next.n = Number.isFinite(n) && n >= 3 ? Math.min(10, Math.round(n)) : 5;
        next.needs = ['items'];
        next.topic = `top ${next.n} ${parsed.sport || intent.sport || ''} ${intent.what.toLowerCase()}`.replace(/\s+/g, ' ').trim();
      }
      if (format === 'comparison' && !next.needs.includes('h2h-stats')) next.needs.push('h2h-stats');
      if (format === 'quote' && !intent.quoted && !next.needs.includes('quote')) next.needs.push('quote');
    }
    const sport = findSport(parsed.sport);
    if (sport && !next.sport) { next.sport = sport; next.season = seasonFor(sport, now); }
    const subjects = (Array.isArray(parsed.subjects) ? parsed.subjects : []).map(s => within(s, 60)).filter(Boolean);
    if (!next.subjects.length && subjects.length) next.subjects = subjects.slice(0, 4);
    if (parsed.current === true) next.timeframe = 'current';
    return { intent: next, cost: Number(reply.cost) || 0 };
  } catch (error) {
    return { intent, cost: 0 };
  }
}

// The JSON object in a model reply. Web-search replies come as many cited
// text blocks joined with line breaks (a break can land inside a string:
// "Brock\nPurdy"), with prose and citation marks around the JSON, and can be
// cut off at the token limit. Tried in order: as is; line breaks as spaces;
// each balanced {...} from the first one that has the keys we want.
function extractJson(text) {
  const source = String(text || '').replace(/```(?:json)?/gi, '');
  const tryParse = value => { try { const out = JSON.parse(value); return out && typeof out === 'object' ? out : null; } catch (error) { return null; } };
  const whole = (value) => {
    const start = value.indexOf('{');
    const end = value.lastIndexOf('}');
    return start >= 0 && end > start ? tryParse(value.slice(start, end + 1)) : null;
  };
  const flat = source.replace(/\r?\n/g, ' ');
  const direct = whole(source) || whole(flat);
  if (direct) return direct;
  // Balanced objects (strings respected), largest first.
  const found = [];
  for (let i = flat.indexOf('{'); i >= 0 && found.length < 40; i = flat.indexOf('{', i + 1)) {
    let depth = 0; let inStr = false; let esc = false;
    for (let j = i; j < flat.length; j += 1) {
      const c = flat[j];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth += 1;
      else if (c === '}') { depth -= 1; if (depth === 0) { const obj = tryParse(flat.slice(i, j + 1)); if (obj) found.push(obj); break; } }
    }
  }
  return found.sort((a, b) => Object.keys(b).length - Object.keys(a).length)[0] || null;
}
// A reply cut off mid-JSON: the list rows that did arrive whole.
function salvageItems(text) {
  const flat = String(text || '').replace(/\r?\n/g, ' ');
  const out = [];
  for (const m of flat.matchAll(/\{\s*"rank"\s*:\s*"?(\d{1,2})"?\s*,\s*"name"\s*:\s*"([^"]{2,60})"([^{}]*)\}/g)) {
    const field = key => ((m[3].match(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`)) || [])[1] || '');
    out.push({ rank: Number(m[1]), name: m[2], team: field('team'), value: field('value'), metric1: field('metric1'), metric2: field('metric2') });
  }
  return out;
}

// ─── Research to fill the gaps (web, through the Gateway) ─────────────────
const RESEARCH_CACHE = new Map();
const RESEARCH_TTL_MS = 6 * 60 * 60 * 1000;
// The web fact check: the caller routes it (brief-design / es-generate:
// aiCall feature design-research, pinned to Sonnet 5.5 + web search);
// RESEARCH_TIER is only the caller's own model at the end of that chain.
// Search results are long inputs: about $0.08-0.15 a call (3 searches at
// $0.01 + Sonnet tokens); the per-call cap allows that.
const RESEARCH_TIER = 'best';
const RESEARCH_MAX_USD = 0.25;
const clock = { now: () => Date.now() };

function researchKey(intent, day) {
  return JSON.stringify([VERSION, intent.format, intent.n, intent.sport, intent.position, intent.team, intent.subjects.map(s => s.toLowerCase()), intent.timeframe, intent.season, intent.needs, intent.format === 'quote' || intent.format === 'open' ? squash(intent.topic).trim() : '', day]);
}

function researchPrompt(intent, now) {
  const date = now.toISOString().slice(0, 10);
  const when = intent.timeframe === 'current' || intent.format === 'listicle' ? `right now (the ${intent.season} season, as of ${date})` : `(as of ${date})`;
  const [a = '', b = ''] = intent.subjects;
  const lines = [`Today is ${date}. Use web search to find REAL, CURRENT facts for a sports social post. Prefer sources from the last few weeks (ESPN, NFL.com, NBA.com, The Athletic, PFF, CBS Sports, Yahoo Sports, team sites, EssentiallySports).`];
  if (intent.needs.includes('items')) {
    lines.push(`Find the top ${intent.n} ${intent.sport ? `${intent.sport} ` : ''}${intent.position ? POSITIONS.find(p => p.single === intent.position)?.full || intent.positionLabel : intent.what.toLowerCase()} ${when}, as ranked by one recent, reputable ranking (a current power ranking, MVP ladder or top-players list). Keep that source's order.`);
    lines.push('For each: rank, full name, current team (full name, e.g. "Kansas City Chiefs"), and one short real current-season stat or fact (max 26 chars, e.g. "3,412 YDS, 28 TD").');
  }
  if (intent.needs.includes('h2h-stats')) lines.push(`Compare ${a || 'the two players'} and ${b || 'their rival'} ${when}: the SAME 4 standard stat labels for both (e.g. YDS, TD, INT, RTG for quarterbacks), values exactly as published, plus each one's current team.`);
  if (intent.needs.includes('stats')) lines.push(`${a || intent.team || 'The subject'}'s stats ${when}: 3 to 6 standard stat labels with values exactly as published (latest game if the brief is about a game, else season totals), plus the current team.`);
  if (intent.needs.includes('quote')) lines.push(`An exact, verbatim quote said BY ${a || 'the person in the brief'} about ${clean(intent.topic).slice(0, 120)}, with the date and the article URL. Only words they actually said; if you cannot find one, return "quote": null.`);
  lines.push('Reply with JSON only (no prose), leaving out anything you could not confirm:');
  lines.push('{"confidence": "high|medium|low", "asOf": "YYYY-MM-DD", "title": "max 30 chars headline for the list, or empty",'
    + ' "items": [{"rank": 1, "name": "", "team": "", "value": "", "metric1": "", "metric2": ""}], "metricHeaders": ["", ""],'
    + ' "players": [{"name": "", "team": "", "stats": [{"value": "", "label": ""}]}],'
    + ' "quote": {"text": "", "speaker": "", "date": "", "url": ""} or null,'
    + ' "facts": ["short facts with numbers, each from a source"], "sources": [{"url": "", "title": ""}]}');
  return lines.join('\n');
}

const cutText = (value, max) => clean(value).slice(0, max);
function normaliseResearch(parsed, urls = []) {
  const sources = [...(Array.isArray(parsed?.sources) ? parsed.sources : []), ...urls]
    .map(s => (typeof s === 'string' ? { url: s, title: '' } : s))
    .filter(s => /^https:\/\/[^\s]+$/.test(String(s?.url || '')))
    .map(s => ({ url: String(s.url).slice(0, 400), title: cutText(s.title, 140) }));
  const seen = new Set();
  const items = (Array.isArray(parsed?.items) ? parsed.items : [])
    .map((item, index) => ({ rank: String(Number(item?.rank) || index + 1), name: cutText(item?.name, 40), team: cutText(item?.team, 40), value: cutText(item?.value, 40), metric1: cutText(item?.metric1, 20), metric2: cutText(item?.metric2, 20) }))
    .filter(item => item.name && !seen.has(squash(item.name)) && seen.add(squash(item.name)))
    .slice(0, 10)
    .map((item, index) => ({ ...item, rank: String(index + 1) }));
  const players = (Array.isArray(parsed?.players) ? parsed.players : []).slice(0, 2)
    .map(p => ({ name: cutText(p?.name, 40), team: cutText(p?.team, 40), stats: (Array.isArray(p?.stats) ? p.stats : []).map(s => ({ value: cutText(s?.value, 12), label: cutText(s?.label, 12).toUpperCase() })).filter(s => s.value && s.label).slice(0, 7) }))
    .filter(p => p.name && p.stats.length);
  const q = parsed?.quote && typeof parsed.quote === 'object' ? parsed.quote : null;
  const quote = q && cutText(q.text, 400).length >= 8 ? { text: cutText(q.text, 400).replace(/^["']|["']$/g, ''), speaker: cutText(q.speaker, 60), date: cutText(q.date, 20), url: /^https:\/\//.test(String(q.url || '')) ? String(q.url).slice(0, 400) : '' } : null;
  const confidence = ['high', 'medium', 'low'].includes(parsed?.confidence) ? parsed.confidence : 'low';
  const dedupe = new Map(sources.map(s => [s.url, s]));
  return {
    confidence: sources.length ? confidence : 'low',
    asOf: cutText(parsed?.asOf, 10),
    title: cutText(parsed?.title, 60),
    items,
    metricHeaders: (Array.isArray(parsed?.metricHeaders) ? parsed.metricHeaders : []).map(h => cutText(h, 14)).slice(0, 2),
    players,
    quote,
    facts: (Array.isArray(parsed?.facts) ? parsed.facts : []).map(f => cutText(f, 200)).filter(Boolean).slice(0, 10),
    sources: [...dedupe.values()].slice(0, 6),
  };
}

// deps: { aiWebResearch, track, timeoutMs, now }. -> research or null.
// Never throws: a failed or skipped lookup is null (the design still ships,
// built from what ES research has, with a note).
const RESEARCH_MISS_TTL_MS = 30 * 60 * 1000;
async function researchGaps(intent, { aiWebResearch = null, track = null, timeoutMs = 25000, now = new Date(), maxCostUsd = RESEARCH_MAX_USD } = {}) {
  if (!intent?.needs?.length || typeof aiWebResearch !== 'function') return null;
  const key = researchKey(intent, now.toISOString().slice(0, 10));
  const hit = RESEARCH_CACHE.get(key);
  // (A check that found nothing is remembered for a shorter while: the same
  // brief re-designed never pays for the same empty search again at once.)
  if (hit && clock.now() - hit.at < (hit.value.useful ? RESEARCH_TTL_MS : RESEARCH_MISS_TTL_MS)) return { ...hit.value, cached: true, cost: 0 };
  try {
    const res = await aiWebResearch({
      tier: RESEARCH_TIER,
      system: 'You are the research desk for EssentiallySports, a US sports media brand. You only report facts you found in sources today. Reply with JSON only.',
      prompt: researchPrompt(intent, now),
      maxUses: 3,
      // The JSON for 10 rows is ~900 tokens; less to write is a faster reply.
      maxTokens: 2000,
      timeoutMs,
      maxCostUsd,
      track,
    });
    const parsed = extractJson(res.text) || {};
    if (!(Array.isArray(parsed.items) && parsed.items.length) && intent.needs.includes('items')) {
      const rows = salvageItems(res.text);
      if (rows.length >= 3) parsed.items = rows;
    }
    const value = { ...normaliseResearch(parsed, res.urls || []), model: res.model || '', searches: res.searches || 0, ...(res.capped ? { capped: true } : {}) };
    const useful = value.items.length >= 3 || value.players.length || value.quote || value.facts.length;
    const out = { ...value, cost: Number(res.cost) || 0, cached: false, useful: Boolean(useful) };
    if (RESEARCH_CACHE.size > 200) RESEARCH_CACHE.delete(RESEARCH_CACHE.keys().next().value);
    RESEARCH_CACHE.set(key, { at: clock.now(), value: { ...value, useful: Boolean(useful) } });
    return out;
  } catch (error) {
    return { failed: true, error: String(error?.message || error).slice(0, 160), cost: 0, items: [], players: [], quote: null, facts: [], sources: [], confidence: 'low' };
  }
}

// The research as prompt facts (digest) and as fact-check text (corpus): the
// brand checker only passes numbers and quotes that appear in research.
function researchText(web, intent) {
  if (!web || web.failed) return { digest: '', corpus: '' };
  const lines = [];
  if (web.items.length) {
    lines.push(`Ranking (${web.items.length}, in order${web.asOf ? `, as of ${web.asOf}` : ''}):`);
    web.items.forEach(item => lines.push(`${item.rank}. ${item.name}${item.team ? ` (${item.team})` : ''}${item.value ? ` - ${item.value}` : ''}${item.metric1 ? ` | ${item.metric1}` : ''}${item.metric2 ? ` | ${item.metric2}` : ''}`));
    if (web.metricHeaders.filter(Boolean).length === 2) lines.push(`Columns: ${web.metricHeaders.join(' | ')}`);
  }
  web.players.forEach(p => lines.push(`${p.name}${p.team ? ` (${p.team})` : ''}: ${p.stats.map(s => `${s.value} ${s.label}`).join(', ')}`));
  if (web.quote) lines.push(`Quote by ${web.quote.speaker || 'the subject'}${web.quote.date ? ` (${web.quote.date})` : ''}: "${web.quote.text}"${web.quote.url ? ` ${web.quote.url}` : ''}`);
  web.facts.forEach(fact => lines.push(`- ${fact}`));
  if (!lines.length) return { digest: '', corpus: '' };
  const season = intent?.season ? `Season: ${intent.season}.` : '';
  const sources = web.sources.length ? `Sources: ${web.sources.map(s => s.url).join(' ')}` : '';
  const body = [season, ...lines, sources].filter(Boolean).join('\n');
  return {
    digest: `## Web research (current, confidence ${web.confidence})\n${body}`.slice(0, 3000),
    corpus: body,
  };
}

// ─── Designs straight from the research (never a placeholder) ─────────────
const titleCase = text => clean(text).replace(/\b([a-z])([a-z']*)/g, (m, a, b) => (/^(?:of|the|and|vs|in|on|at|to|a|an|for)$/.test(m) ? m : a.toUpperCase() + b));
function fitName(name, max) {
  const text = clean(name);
  if (text.length <= max) return text;
  const parts = text.split(' ');
  const short = `${parts[0][0]}. ${parts.slice(1).join(' ')}`;
  return short.length <= max ? short : parts[parts.length - 1].slice(0, max);
}
const nickname = team => clean(team).split(' ').slice(-1)[0] || '';

// "Top 7 NFL Players\nRight Now" (two lines of max 30).
function listTitle(intent, web = null) {
  const n = intent.n || web?.items?.length || 5;
  const whatLabel = intent.positionLabel || intent.what || 'Players';
  const first = [`Top ${n}`, intent.sport && !/^(?:NFL|NBA|WNBA|MLB|NHL)\b/.test(whatLabel) ? intent.sport : '', whatLabel].filter(Boolean).join(' ');
  const line1 = first.length <= 30 ? first : `Top ${n} ${whatLabel}`.slice(0, 30);
  // A second line only for "right now" (a season number would be unsourced).
  return intent.timeframe === 'current' ? `${line1}\nRight Now` : line1;
}

function buildListicle(intent, web) {
  const items = (web?.items || []).slice(0, intent.n || 10);
  if (items.length < 3) return null;
  const headers = (web.metricHeaders || []).filter(Boolean);
  const table = headers.length === 2 && items.every(item => within(item.metric1, 14) && within(item.metric2, 14));
  const rows = items.map((item, index) => ({
    rank: String(index + 1),
    entity: fitName(item.name, 26),
    ...(table
      ? { metric1: within(item.metric1, 14), metric2: within(item.metric2, 14) }
      : { subtitle: within(item.value, 28) || within(item.team, 28) || nickname(item.team) }),
    team: item.team || '',
  }));
  const fields = { title: listTitle(intent, web), rows };
  if (table) Object.assign(fields, { entityHeader: intent.position || 'Player', metric1Header: headers[0], metric2Header: headers[1] });
  return {
    postType: table ? 'listicle-type-1' : 'listicle-type-2',
    title: fields.title.replace('\n', ' '),
    sport: intent.sport || '',
    team: '',
    fields,
    why: `The ${rows.length} the brief asked for, from current research${web.asOf ? ` (as of ${web.asOf})` : ''}.`,
    sources: (web.sources || []).slice(0, 3),
    built: 'research',
  };
}

// A pasted ranking, the person's exact names and values: a Rankings Table
// when it has value columns that fit, else a Ranked List.
// Long headers the Rankings Table column cannot hold, as people write them.
const HEADER_SHORT = [
  [/^(?:last|prev(?:ious)?)\.?\s+week'?s?\b.*$/i, 'Last Week'],
  [/^prev(?:ious)?\.?(?:\s+rank(?:ing)?)?$/i, 'Prev'],
  [/^(?:change|movement|move|trend)\b.*$/i, 'Change'],
];
function shortHeader(text, fallback) {
  const plain = clean(text).replace(/[’‘]/g, "'");
  const short = plain.length > 14 && HEADER_SHORT.find(([re]) => re.test(plain));
  if (short) return short[1];
  let out = '';
  for (const word of clean(text).split(' ')) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > 14) break;
    out = next;
  }
  return out || clean(text).slice(0, 14) || fallback;
}
function buildPastedList(intent) {
  const table = intent?.pasted;
  if (!table?.rows?.length) return null;
  const rows = table.rows.slice(0, 10);
  const width = Math.max(...rows.map(row => row.cells.length));
  // An em dash is a level move ("— 1"): kept, not turned into a hyphen.
  const pick = (row, i) => clean(String(row.cells[i] ?? '').replace(/\u2014/g, '\uE000')).replace(/\uE000/g, '\u2014');
  const titleSource = clean(table.title);
  const title = titleSource && titleSource.length <= 60 && !/^(?:make|create|turn|use)\b/i.test(titleSource)
    ? titleSource
    : listTitle({ ...intent, n: rows.length });
  const fitTitle = title.length > 30 && !title.includes('\n') ? title : title;
  const values = i => rows.every(row => within(pick(row, i), 14) || pick(row, i) === '');
  if (width >= 2 && values(width - 1) && rows.every(row => pick(row, width - 1))) {
    const headers = table.headers || [];
    const last = width - 1;
    const mid = width >= 3 ? 1 : -1;
    // The team (its logo) is the column headed Team / Club / School, else the
    // middle column (live 2026-12-04: Team | Player | Move looked up the
    // player's name as the team, so every logo was initials).
    const teamHeader = headers.slice(0, last).findIndex(h => /^(?:team|club|school|college|franchise|side)s?$/i.test(clean(h)));
    const teamAt = teamHeader >= 0 ? teamHeader : mid;
    return {
      postType: 'listicle-type-1', title: fitTitle.replace('\n', ' '), sport: intent.sport || '', team: '',
      fields: {
        title: fitTitle,
        entityHeader: shortHeader(headers[0] || '', intent.position || 'Name'),
        metric1Header: shortHeader(mid >= 0 ? headers[mid] || '' : '', mid >= 0 ? 'Team' : '-'),
        metric2Header: shortHeader(headers[last] || '', 'Value'),
        rows: rows.map((row, i) => ({ rank: String(i + 1), entity: fitName(pick(row, 0), 26), metric1: mid >= 0 ? (within(pick(row, mid), 18) || '-') : '-', metric2: pick(row, last).length <= 14 ? pick(row, last) : '', team: teamAt >= 0 && pick(row, teamAt) !== '-' ? pick(row, teamAt) : '' })),
      },
      why: 'Your table, in your order.', sources: [], built: 'pasted',
    };
  }
  return {
    postType: 'listicle-type-2', title: fitTitle.replace('\n', ' '), sport: intent.sport || '', team: '',
    fields: { title: fitTitle, rows: rows.map((row, i) => ({ rank: String(i + 1), entity: fitName(pick(row, 0), 26), subtitle: within(row.cells.slice(1).filter(c => c && c !== '-').join(', '), 28), team: '' })) },
    why: 'Your list, in your order.', sources: [], built: 'pasted',
  };
}

// Designs straight from what the brief itself holds (the AI is down, in free
// mode, or wrote something off the ask): quotes, stat lines, a head-to-head,
// a score, a pasted table. Only the brief's own words and numbers.
function splitName(name) {
  const parts = clean(name).split(' ').filter(Boolean).map(word => (/^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word));
  return { first: parts.length > 1 ? parts[0] : '', last: parts.length > 1 ? parts.slice(1).join(' ') : (parts[0] || ''), full: parts.join(' ') };
}
// The headline and its bullet lines as Cover pills, each line starting a new
// pill (4 pills of 20 characters at most), else [].
function allLinePills(title, bullets = []) {
  if (!bullets.length || bullets.length > 3) return [];
  const out = [];
  for (const line of [title, ...bullets.map(clean)]) {
    const chunk = CORE.chunkWords(line, 20, 4);
    if (!chunk.length) return [];
    out.push(...chunk);
  }
  return out.length <= 4 ? out : [];
}

function buildFromBrief(intent) {
  const ask = intent?.ask;
  if (!ask) return [];
  const out = [];
  const base = { sport: intent.sport || '', team: intent.team || '', sources: [], built: 'brief' };
  const add = spec => { if (spec) out.push(spec); };
  if (ask.table) add(buildPastedList(intent));
  if (ask.quotes.length >= 2) {
    const [a, b] = ask.quotes;
    const side = q => ({ quote: within(q.text.replace(/[.,]+$/, ''), 48), name: within(splitName(q.name).full, 26), context: '' });
    const sa = side(a);
    const sb = side(b);
    if (sa.quote && sa.name && sb.quote && sb.name) add({ ...base, postType: 'double-entity-quote', title: `${sa.name} vs ${sb.name}`, fields: { a: sa, b: sb }, why: 'Both quotes, word for word.', photoQuery: sa.name });
  }
  if (ask.quotes.length) {
    const q = ask.quotes[0];
    const words = q.text.replace(/[.,;:!]+$/, '');
    // (Their words as said, in their own case: never "I'Ve Got".)
    const lines = CORE.chunkWords(clean(words), 18, 3);
    const speaker = splitName(q.name).full;
    if (lines.length && lines.join(' ').toLowerCase() === clean(words).toLowerCase()) add({ ...base, postType: 'quote', title: words.slice(0, 80), fields: { lines }, why: 'Their words, as said.', photoQuery: speaker });
    else if (q.text.length >= 20 && q.text.length <= 220) add({ ...base, postType: 'long-quote', title: q.text.slice(0, 80), fields: { text: q.text }, why: 'Their full quote.', photoQuery: speaker });
  }
  if (ask.h2h) {
    const name = n => fitName(splitName(n).full, 24);
    const side = s => ({ name: name(s.name), stats: s.stats.map(x => ({ value: within(x.value, 7), label: x.label })) });
    const a = side(ask.h2h.a);
    const b = side(ask.h2h.b);
    const headline = within(`${a.name} vs ${b.name}`, 30) || 'Head to Head';
    if ([a, b].every(s => s.name && s.stats.every(x => x.value && x.label.length <= 8))) add({ ...base, postType: 'stats-double-ent', title: headline, fields: { headline, a, b }, why: 'Both sides, the same four numbers.' });
  }
  if (ask.stats.length >= 3 && !ask.h2h) {
    const who = splitName(ask.subject || intent.subjects[0] || '');
    const stats = ask.stats.slice(0, 7);
    if (who.last) {
      // "vs Nuggets" in the brief is the opponent line.
      const versus = (String(intent.ask.raw || '').match(/\b(?:vs\.?|against|over)\s+(?:the\s+)?([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/) || [])[1] || '';
      const opponent = versus && !squash(who.full).includes(squash(versus)) ? `V/S THE ${versus.toUpperCase()}`.slice(0, 32) : '';
      add({ ...base, postType: 'player-stat-line', title: `${who.full} stats`, fields: { firstName: (who.first || who.last).slice(0, 18), lastName: who.first ? who.last.slice(0, 24) : who.last.slice(0, 24), opponent, stats: stats.map(s => ({ value: within(s.value, 7), label: s.label })) }, why: 'The line, as given.', photoQuery: who.full });
      if (stats.slice(0, 3).every(s => within(s.value, 7) && s.label.length <= 8)) add({ ...base, postType: 'stats-single-ent', title: `${who.full} stats`, fields: { headline: within(who.full, 22) || within(who.last, 22), stats: stats.slice(0, 3).map(s => ({ value: s.value, label: s.label })) }, why: 'Three big numbers.', photoQuery: who.full });
    }
  }
  // A headline with bullets (or a story): the bullet card and a Cover with the
  // brief's own headline, word for word (only the casing and line breaks change).
  if (intent.format === 'bullets' || intent.format === 'story') {
    const sentences = intent.format === 'story' ? clean(ask.raw).split(/(?<=[.!?])\s+/).filter(Boolean) : [];
    const head = ask.headline || (sentences[0] || '').replace(/[.!?]+$/, '');
    const title = CORE.recase(head);
    // The person's own words, as written: the card wraps long rows.
    const rows = (ask.bullets.length ? ask.bullets : sentences.slice(1)).map(clean).filter(row => row.length >= 3 && row.length <= 200).slice(0, 6);
    // A bullets headline is the person's own (a short slide title like "Our
    // call" is fine); a story's first sentence must read as a headline.
    const minTitle = intent.format === 'bullets' ? 2 : 10;
    if (title.length >= minTitle && title.length <= 140 && rows.length >= (intent.format === 'bullets' ? 1 : 2)) add({ ...base, postType: 'asap-template-1', title, fields: { title, rows }, why: 'The headline with its facts, as bullets.', photoQuery: intent.subject || '', briefOnly: true });
    // A short slide (a title and one or two lines) fits whole on a Cover:
    // every line, word for word, each starting its own pill.
    const all = allLinePills(title, intent.format === 'bullets' ? ask.bullets : []);
    if (all.length && ask.bullets.length) add({ ...base, postType: 'cover', title, fields: { pills: all }, why: 'Your headline and its line over a photo.', photoQuery: intent.subject || '', allLines: true });
    const pills = CORE.chunkWords(title, 20, 4);
    if (pills.length) add({ ...base, postType: 'cover', title, fields: { pills }, why: 'Your headline over a photo.', photoQuery: intent.subject || '' });
  }
  if (ask.record) add({ ...base, postType: 'team-record', title: ask.record, team: intent.team || '', fields: { record: ask.record, subline: '' }, why: 'The score, as given.', photoQuery: intent.team || intent.subjects[0] || '' });
  // The ask's own family first.
  const fam = family(intent);
  const rank = spec => { const at = fam.primary.indexOf(spec.postType); return at >= 0 ? at : 10; };
  return out.map((spec, i) => ({ spec, i })).sort((x, y) => rank(x.spec) - rank(y.spec) || x.i - y.i).map(x => x.spec);
}

const STAT_LABEL_RE = /^(?:PTS|REB|AST|STL|BLK|YDS|TD|TDS|INT|INTS|RTG|QBR|CMP%|COMP%|REC|CAR|SACKS?|TKL|HR|RBI|AVG|ERA|OPS|SO|K|G|A|GOALS|SV%|SAVES|PPG|RPG|APG|FG%|3PM|WINS|W|L)$/;
function buildComparison(intent, web) {
  const [a, b] = web?.players || [];
  if (!a || !b) return null;
  const labels = a.stats.map(s => s.label).filter(label => b.stats.some(s => s.label === label) && STAT_LABEL_RE.test(label)).slice(0, 4);
  if (labels.length < 4) return null;
  const side = p => ({ name: fitName(p.name, 24), stats: labels.map(label => ({ value: within(p.stats.find(s => s.label === label).value, 7), label })) });
  const sa = side(a);
  const sb = side(b);
  if ([sa, sb].some(s => s.stats.some(x => !x.value))) return null;
  const last = name => clean(name).split(' ').slice(-1)[0];
  const headline = within(`${last(a.name)} vs ${last(b.name)}`, 30) || 'Head to Head';
  return { postType: 'stats-double-ent', title: headline, sport: intent.sport || '', team: a.team || '', fields: { headline, a: sa, b: sb }, why: 'Both players, the same four stats, from current research.', sources: (web.sources || []).slice(0, 3), built: 'research' };
}

function buildQuote(intent, web) {
  const quote = web?.quote;
  if (!quote?.text) return null;
  const text = clean(quote.text).replace(/^["']|["']$/g, '');
  if (text.length < 20 || text.length > 220) return null;
  return { postType: 'long-quote', title: text.slice(0, 80), sport: intent.sport || '', team: intent.team || '', fields: { text }, why: `${quote.speaker || 'Their'} own words${quote.date ? ` (${quote.date})` : ''}.`, photoQuery: quote.speaker || intent.subjects[0] || '', sources: quote.url ? [{ url: quote.url, title: '' }] : [], built: 'research' };
}

function buildFromResearch(intent, web) {
  if (intent?.format === 'listicle') return intent.pasted ? buildPastedList(intent) : buildListicle(intent, web);
  if (intent?.format === 'comparison') return buildComparison(intent, web);
  if (intent?.format === 'quote') return buildQuote(intent, web);
  return null;
}
// The best complete design for the ask: from the brief's own facts first,
// else from the research.
function buildBest(intent, web) {
  return buildFromBrief(intent).find(spec => !spec.briefOnly) || buildFromResearch(intent, web) || null;
}

// The brief's own headline, kept word for word on a Cover or the bullet card
// (only casing and line breaks change). fields: the option's fields (changed
// in place). -> true when the headline was put back.
// The bullet card carries every bullet (up to its 6 rows): when the writer
// left any out, the rows are the brief's own bullets, fitted. -> true if changed.
// (Owner, 2026-11-29: "it is changing the copy, it shouldn't do that".) The
// person's bullets go on the card word for word, in order: any row the writer
// reworded, shortened or dropped is put back as written. -> true if changed.
function keepBullets(template, fields, intent) {
  const bullets = intent?.format === 'bullets' ? (intent.bullets || intent.ask?.bullets || []) : [];
  if (template !== 'asap-template-1' || !fields || !bullets.length) return false;
  const want = bullets.slice(0, 6).map(clean);
  const rows = Array.isArray(fields.rows) ? fields.rows.map(row => clean(typeof row === 'string' ? row : row?.text)) : [];
  if (rows.length === want.length && rows.every((row, i) => squash(row) === squash(want[i]))) return false;
  fields.rows = want;
  return true;
}

// Quotes are the speaker's words as given: a quote template carries one of
// the brief's quotes in full. -> 'ok' | 'fixed' | 'unfit' (no layout of this
// template holds the whole quote: the option is left out).
function keepQuotes(template, fields, intent) {
  const quotes = (intent?.ask?.quotes || []).map(q => ({ ...q, text: clean(q.text).replace(/^["“]|["”]$/g, '') })).filter(q => q.text.length >= 2);
  if (!quotes.length || !fields) return 'ok';
  const isQuote = text => quotes.some(q => squash(q.text) === squash(text));
  // The brief quote this text was cut from (a trimmed quote). Text that is
  // in no quote is left to the quote check (it is invented: repaired or dropped).
  const best = text => (squash(text).trim() ? quotes.find(q => squash(q.text).includes(squash(text))) : null);
  if (template === 'quote') {
    const said = (fields.lines || []).join(' ');
    if (isQuote(said)) return 'ok';
    const q = best(said);
    if (!q) return 'ok';
    const lines = CORE.chunkWords(q.text.replace(/[.,;:!]+$/, ''), 18, 3);
    if (!lines.length || squash(lines.join(' ')) !== squash(q.text)) return 'unfit';
    fields.lines = lines;
    return 'fixed';
  }
  if (template === 'long-quote') {
    if (isQuote(fields.text)) return 'ok';
    const q = best(fields.text);
    if (!q) return 'ok';
    if (q.text.length < 20 || q.text.length > 220) return 'unfit';
    fields.text = q.text;
    return 'fixed';
  }
  if (template === 'double-entity-quote') {
    let state = 'ok';
    for (const side of ['a', 'b']) {
      const s = fields[side];
      if (!s || isQuote(s.quote)) continue;
      const q = best(s.quote);
      if (!q) continue;
      if (q.text.length > 48) return 'unfit';
      s.quote = q.text;
      state = 'fixed';
    }
    return state;
  }
  return 'ok';
}

// A vague ask ("something on the Aaron Rodgers situation") is an instruction,
// not copy (live QA 2026-11-30: its words came back as the headline). A design
// whose words only repeat it takes the latest ES headline on the subject (or
// the subject's name); with neither it is left out. -> false to leave it out.
const ASK_RE = /^\s*(?:something|anything|make|create|do|design|give|need|want|write|post|can you|could you|please|i need|i want)\b/i;
function isVagueAsk(intent) {
  const raw = clean(intent?.ask?.raw || '');
  return Boolean(raw) && ASK_RE.test(raw) && !/["“\d]/.test(raw) && raw.split(' ').length <= 16 && ['open', 'announcement'].includes(intent.format);
}
function echoesAsk(text, intent) {
  if (!isVagueAsk(intent)) return false;
  const t = squash(text);
  if (/ (?:something|anything) /.test(t)) return true;
  const ask = squash(intent.ask.raw);
  const words = t.trim().split(' ').filter(w => w.length > 2);
  return words.length >= 3 && words.filter(w => ask.includes(` ${w} `)).length / words.length >= 0.85;
}
function deEcho(template, fields, intent, articles = []) {
  if (!fields || !isVagueAsk(intent)) return true;
  if (!echoesAsk(stringsIn(fields).join(' '), intent)) return true;
  if (template !== 'cover') return false;
  const who = squash(intent.subject || '').trim().split(' ').pop();
  const title = (articles || []).map(a => clean(a?.title)).find(t => t && (!who || squash(t).includes(` ${who} `)));
  const pills = (title && CORE.chunkWords(title, 20, 4)) || [];
  if (pills.length) { fields.pills = pills; return true; }
  if (intent.subject && CORE.chunkWords(intent.subject, 20, 2).length) { fields.pills = CORE.chunkWords(intent.subject, 20, 2); return true; }
  return false;
}

// Everything the person wrote, kept as written on one design (headline,
// bullets, quotes). -> false when the design can't hold their words (leave it out).
function keepUserText(template, fields, intent) {
  if (!fields) return true;
  if (keepHeadline(template, fields, intent) === 'unfit') return false;
  return keepQuotes(template, fields, intent) !== 'unfit';
}
// A headline-with-bullets slide shows every line the person wrote (QA
// 2026-11-30: "SLIDE 3 - Our call / - Indiana wins the East" came back as
// "OUR CALL" alone). -> the lines (headline, then up to 6 bullets) the design
// does not show word for word; [] when it holds them all or is not that shape.
function missingLines(fields, intent) {
  if (!fields || intent?.format !== 'bullets') return [];
  const head = clean(intent.headline || intent.ask?.headline || '');
  const bullets = (intent.bullets || intent.ask?.bullets || []).slice(0, 6).map(clean);
  const shown = squash(stringsIn(fields).join(' '));
  return [head, ...bullets].filter(line => squash(line).trim() && !shown.includes(squash(line)));
}

// -> true (put back) | false (already right / no headline) | 'unfit' (this
// template can't hold the headline whole: never a shortened version).
function keepHeadline(template, fields, intent) {
  keepBullets(template, fields, intent);
  const head = CORE.recase(intent?.headline || intent?.ask?.headline || '');
  if (!head || !fields) return false;
  const same = text => squash(text) === squash(head);
  if (template === 'cover') {
    const pills = Array.isArray(fields.pills) ? fields.pills : [];
    if (same(pills.join(' '))) return false;
    // The headline followed by its own bullet lines (a short carousel slide).
    const bullets = intent?.format === 'bullets' ? (intent.bullets || intent.ask?.bullets || []) : [];
    if (bullets.length && squash(pills.join(' ')) === squash([head, ...bullets].join(' '))) return false;
    const fit = CORE.chunkWords(head, 20, 4);
    if (!fit.length) return 'unfit';
    fields.pills = fit;
    return true;
  }
  if (template === 'asap-template-1') {
    if (same(fields.title)) return false;
    if (head.length < 2 || head.length > 140) return 'unfit';
    fields.title = head;
    return true;
  }
  return false;
}

// ─── The self-check ────────────────────────────────────────────────────────
// Text that hands the work back to the editor, or a template's sample copy.
const PLACEHOLDER_RE = /\b(?:swap(?:ped)? (?:in|out)|placeholders?|tbd|tba|lorem|ipsum|insert (?:the|a|your|name)|add (?:the|your) (?:list|names?|players?|photo)|replace (?:this|with|the)|fill (?:in|this)|to be (?:added|confirmed|announced)|name here|your (?:text|headline|name) here|player [1-9]\b|team [1-9]\b|xx+|once (?:the|you|it'?s|we|they) (?:list|names?|data|research|stats?)|update (?:the|this) (?:list|names?)|when (?:the|you have the) (?:list|data))\b|\[[^\]\n]{1,30}\]|\{\{/im;
// Text that hands the finishing back to the editors ("swap in the list once
// the editors confirm the final order", "pending", "until the names are in").
const PUNT_RE = /\b(?:once|until|when|after) (?:the )?(?:editors?|you|we|team|list|order|names?|data|stats?|research|numbers?|lineup)\b[^.]{0,60}\b(?:confirm\w*|final\w*|ready|available|in|known|out|set)\b|\b(?:pending|to be confirmed|tbc|confirm the (?:final )?(?:order|list|names))\b/i;
const isPunt = text => PLACEHOLDER_RE.test(String(text || '')) || PUNT_RE.test(String(text || ''));
// A why that punts is replaced, never shown: what the design does instead.
const WHY_FOR = { 'asap-template-1': 'The headline with its facts, as bullets', 'listicle-type-1': 'The ranking, with its numbers', 'listicle-type-2': 'The ranking, in order', 'double-entity-quote': 'Both sides, in their own words', quote: 'Their words, as said', 'long-quote': 'Their full quote', 'stats-double-ent': 'Both sides, the same numbers', 'stats-single-ent': 'The big numbers', 'player-stat-line': 'The stat line', 'team-record': 'The score', cover: 'A headline over a photo' };
function cleanWhy(why, type) {
  return isPunt(why) || !String(why || '').trim() ? (WHY_FOR[type] || 'Fits the brief') : String(why);
}
const SAMPLE_ENTITIES = new Set([' player ', ' team ', ' name ', ' athlete ']);

// Every string the design shows or says (field values, why, title), one per line.
function stringsIn(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach(item => stringsIn(item, out));
  else if (value && typeof value === 'object') Object.values(value).forEach(item => stringsIn(item, out));
  return out;
}
// The design's own text (the why is checked apart: it is fixed, not fatal).
const textOf = design => [...stringsIn(design?.fields || {}), design?.title || ''].join('\n');
const typeOf = design => String(design?.postType || design?.template || '');

// designs: Generate specs ({ postType, fields, listicle, photo }) or brief
// options ({ template, fields, listicle }). opts.photoOf(design) -> bool (the
// photo slot is filled), or null to skip the photo check.
// -> { ok, problems: [{ index, code, msg }] }
function checkDesigns(designs, intent, { photoOf = null, notes = [] } = {}) {
  const problems = [];
  const fam = family(intent);
  (Array.isArray(designs) ? designs : []).forEach((design, index) => {
    const type = typeOf(design);
    if (intent?.locked && fam.allowed.length && !fam.allowed.includes(type)) problems.push({ index, code: 'family', msg: `${type} does not answer a ${intent.format} brief` });
    if (PLACEHOLDER_RE.test(textOf(design))) problems.push({ index, code: 'placeholder', msg: 'placeholder or "fill it in later" text' });
    if (LIST_TEMPLATES.has(type)) {
      const rows = design.listicle?.rows || design.fields?.rows || [];
      if (intent?.format === 'listicle' && intent.nAsked && rows.length !== intent.n) problems.push({ index, code: 'count', msg: `${rows.length} rows; the brief asked for ${intent.n}` });
      if (rows.some(row => SAMPLE_ENTITIES.has(squash(row.entity)))) problems.push({ index, code: 'placeholder', msg: 'a row still has sample text' });
    }
    if (photoOf && PHOTO_TEMPLATES.has(type) && !photoOf(design)) problems.push({ index, code: 'empty-photo', msg: `${type} would show an empty photo slot` });
  });
  if (designs?.length && fam.primary.length && intent?.locked && !fam.primary.includes(typeOf(designs[0]))) {
    problems.push({ index: 0, code: 'first', msg: `the first design is ${typeOf(designs[0])}, not a ${intent.format}` });
  }
  const badNotes = (notes || []).filter(isPunt);
  if (badNotes.length) problems.push({ index: -1, code: 'note', msg: 'a note asks the editor to finish the design' });
  return { ok: !problems.length, problems };
}

// Order designs so the ask's own family leads; drop off-family ones when locked.
function orderByIntent(designs, intent) {
  const fam = family(intent);
  // Unlocked reads only inform the prompt; the writer's own order stands.
  if (!fam.primary.length || !intent?.locked) return designs;
  const rank = design => {
    const at = fam.primary.indexOf(typeOf(design));
    if (at >= 0) return at;
    return fam.allowed.includes(typeOf(design)) ? 10 : 20;
  };
  const kept = intent.locked ? designs.filter(d => rank(d) < 20) : designs;
  return kept.map((d, i) => ({ d, i })).sort((x, y) => rank(x.d) - rank(y.d) || x.i - y.i).map(x => x.d);
}

// The cheap second look: does the top design answer the brief? Light tier.
// -> { ok, problem, cost } (ok when the critic can't run: code checks stand).
async function critic(brief, design, intent, { aiText = null, track = null, timeoutMs = 4000 } = {}) {
  if (!aiText || !design) return { ok: true, problem: '', cost: 0, ran: false };
  const summary = JSON.stringify({ template: typeOf(design), fields: design.fields, why: design.why || '' }).slice(0, 1600);
  try {
    const reply = await aiText({
      tier: 'light',
      system: 'You check one planned sports social post against its brief. Reply with JSON only.',
      messages: [{ role: 'user', content: `Brief: ${clean(brief).slice(0, 500)}\nWhat it asks for: ${intent.format}${intent.n ? `, ${intent.n} items` : ''}${intent.timeframe ? `, ${intent.timeframe} (${intent.season})` : ''}\nDesign: ${summary}\nIs this a complete answer to the brief (right format, right count, real names, no placeholders or instructions to the editor)? Reply {"ok": true|false, "problem": "max 80 chars, empty if ok"}` }],
      json: true, maxTokens: 120, timeoutMs, track,
    });
    const parsed = extractJson(reply.text) || {};
    return { ok: parsed.ok !== false, problem: cutText(parsed.problem, 100), cost: Number(reply.cost) || 0, ran: true };
  } catch (error) {
    return { ok: true, problem: '', cost: 0, ran: false };
  }
}

// ─── A photo per list row ─────────────────────────────────────────────────
// findPhotos(args, ctx): the asset service. ctx.deps.verify = null skips the
// paid vision check; rows keep only photos the caption evidence verifies.
// A stored cut-out of the person is preferred (no background on the row).
// -> rows with photo: { url, cutout, sourceUrl, title } where one was found.
async function rowPhotos(rows, { findPhotos = null, sport = '', budgetMs = 6000, track = null } = {}) {
  if (typeof findPhotos !== 'function' || !Array.isArray(rows) || !rows.length) return { rows, found: 0, cost: 0 };
  let timer;
  const deadline = new Promise(resolve => { timer = setTimeout(() => resolve('late'), budgetMs); });
  let cost = 0;
  const work = rows.map(async row => {
    if (!row?.entity || row.photo) return row;
    try {
      const res = await findPhotos({ person: row.entity, sport, teams: row.team ? [row.team] : [], count: 3, track }, { deps: { verify: null, vision: null } });
      cost += Number(res?.cost) || 0;
      if (!res || res.ok === false) return row;
      const cut = (res.cutouts || []).find(c => /^https:\/\//.test(String(c?.url || '')));
      const photo = (res.photos || []).find(p => p && p.verified === true && (p.url || p.src) && p.graphic !== true && !['object', 'graphic', 'text', 'crowd', 'venue'].includes(String(p.kind || '')));
      if (cut) return { ...row, photo: { url: String(cut.url), cutout: true, title: row.entity } };
      if (photo) return { ...row, photo: { url: String(photo.url || photo.src), cutout: false, sourceUrl: String(photo.sourceUrl || ''), title: cutText(photo.title || row.entity, 120), ...(photo.focus ? { focus: photo.focus } : {}) } };
    } catch (error) { /* this row stays photo-less (the slot draws nothing) */ }
    return row;
  });
  const settled = await Promise.race([Promise.all(work), deadline.then(() => null)]);
  clearTimeout(timer);
  const out = settled || rows;
  return { rows: out, found: out.filter(row => row.photo).length, cost: Number(cost.toFixed(5)), late: !settled };
}

// ─── Ranked List rows: the player's headshot ──────────────────────────────
// A person row gets the player's headshot from FrameUp's headshot library
// (_headshots.js findHeadshot: the frameup_headshots index, else ESPN's
// public player search 'espn-live'; MLB / NHL only when HEADSHOT_SOURCES
// turns them on). No new source, no AI, $0. Strict: the same league as the
// list (when it names one) and the same surname, scored 75+ (a full-name
// match; "Ray Allen III", a college player, never stands in for Ray Allen).
// A team row ("Golden State Warriors"), a pair ("Brady & Belichick") or a
// "Retired" / "Free agent" team hint is skipped or not sent. The page draws
// it: the player slot first, the logo slot when the row has no team logo
// (frameup-spec.js applyListicle), else initials as before.
// -> { rows, found }
const NOT_A_TEAM = /^(?:retired|free agent|fa|unsigned|n\/?a|none|-+|—)$/i;
const LEAGUE_KEYS = new Set(['nba', 'wnba', 'nfl', 'mlb', 'nhl', 'atp', 'wta', 'pga', 'cfb', 'mcbb', 'wcbb']);
function headshotLeague(value) {
  const key = String(value || '').toLowerCase().trim();
  return LEAGUE_KEYS.has(key) ? key : '';
}
function personRow(row, isTeam = () => false) {
  const name = clean(row?.entity || row?.name);
  if (!name || /&|\band\b|\//i.test(name)) return '';
  const words = name.split(' ');
  if (words.length < 2 || words.length > 4 || !/^[A-Za-zÀ-ÿ'.\- ]+$/.test(name)) return '';
  // A name: every word capitalised (or a particle / suffix): "Ray Allen",
  // "Shai Gilgeous-Alexander", "Kevin De Bruyne", not "Defense is elite".
  if (!words.every(w => /^[A-ZÀ-Þ]/.test(w) || /^(?:de|da|del|della|van|von|der|la|le|di|du|st\.?|jr\.?|sr\.?)$/i.test(w))) return '';
  return isTeam(name) ? '' : name;
}
async function rowHeadshots(rows, { findHeadshot = null, league = '', token = '', budgetMs = 4000, isTeam = () => false } = {}) {
  if (typeof findHeadshot !== 'function' || !Array.isArray(rows) || !rows.length) return { rows, found: 0 };
  const lg = headshotLeague(league);
  const surname = text => squash(text).trim().split(' ').filter(w => !/^(?:jr|sr|ii|iii|iv)$/.test(w)).pop() || '';
  let timer;
  const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(null), budgetMs); });
  const work = rows.map(async row => {
    if (!row || row.headshot) return row;
    const name = personRow(row, isTeam);
    if (!name) return row;
    const team = clean(row.team);
    try {
      const hit = await findHeadshot(name, { team: team && !NOT_A_TEAM.test(team) ? team : '', league: lg, token });
      const best = hit?.ok ? hit.best : null;
      if (!best || !/^(?:https:\/\/|\/api\/headshots\?img=)/.test(String(best.url || ''))) return row;
      if (lg && best.league && best.league !== lg) return row;
      if ((Number(best.score) || 0) < 75 || surname(best.name) !== surname(name)) return row;
      return { ...row, headshot: { url: String(best.url), name: cutText(best.name, 80), source: String(best.source || ''), credit: cutText(best.credit || '', 60), teamColors: (best.teamColors || []).slice(0, 2) } };
    } catch (error) { return row; }
  });
  const settled = await Promise.race([Promise.all(work), deadline]);
  clearTimeout(timer);
  const out = settled || rows;
  return { rows: out, found: out.filter(row => row?.headshot).length, late: !settled };
}

// ─── Who the photo shows ──────────────────────────────────────────────────
// The brief's full name when it gives one; else the person the research is
// about (an ES tag, else the full names in the ES headlines, preferring one
// that contains the brief's word: "giannis" -> "Giannis Antetokounmpo"; a
// nickname like "wemby" takes the headlines' lead name).
function subjectFrom(intent, found = {}) {
  const given = clean(intent?.subject || intent?.subjects?.[0] || '');
  if (/^[A-Z][a-zA-Z'.-]+(?:\s+[A-Z][a-zA-Z'.-]+)+$/.test(given)) return given;
  const tag = found?.tags?.[0]?.name;
  if (tag) return tag;
  const names = [];
  (found?.articles || []).slice(0, 6).forEach(article => {
    for (const match of String(article?.title || '').matchAll(/\b[A-Z][a-zA-Z'.-]+(?:\s+[A-Z][a-zA-Z'.-]+){1,2}/g)) {
      const words = match[0].split(/\s+/).filter(word => !NAME_STOP.has(word.toLowerCase()));
      if (words.length >= 2) names.push(words.join(' '));
    }
  });
  const word = squash(given).trim().split(' ')[0];
  const hit = word ? names.find(name => squash(name).includes(` ${word} `)) : '';
  return hit || names[0] || given;
}

// ─── Prompt lines ──────────────────────────────────────────────────────────
// What the writer is told about the ask (after the cached prompt prefix).
function promptBlock(intent, web = null) {
  if (!intent || intent.format === 'open') return '';
  const fam = family(intent);
  const lines = [`What the brief asks for (read first, this decides the template): ${intent.format}${intent.n ? ` of exactly ${intent.n} items` : ''}${intent.sport ? `, ${intent.sport}` : ''}${intent.timeframe === 'current' ? `, current (${intent.season} season)` : ''}.`];
  if (intent.locked && fam.primary.length) lines.push(`- Use ${fam.primary.join(' or ')} for the first design${fam.allowed.length > fam.primary.length ? `; a second option may use ${fam.allowed.filter(t => !fam.primary.includes(t)).join(' or ')}` : ''}. Never answer this brief with a Cover alone.`);
  if (intent.format === 'listicle' && intent.pasted) lines.push(`- The brief pastes the list: all ${intent.n} rows, in its order, with its exact names and values.`);
  else if (intent.format === 'listicle') lines.push(`- Exactly ${intent.n} rows, in rank order, real names with their current team (full name) in "team". ${web?.items?.length ? 'Use the ranking in the web research, in that order.' : `No ranking came back from research: use your best knowledge of the ${intent.season} season, real names and current teams only, and no numbers you cannot source (the note tells the editor to check it).`}`);
  if (intent.format === 'comparison' && web?.players?.length === 2) lines.push('- Head-to-Head: the same 4 stat labels for both players, values exactly as the web research gives them.');
  if (intent.format === 'quote') lines.push('- Only words the person actually said (in the brief or the research), copied exactly.');
  if (intent.headline) lines.push(`- The brief gives its own headline: "${intent.headline}". Use it word for word as the headline (Cover pills split over lines, the asap-template-1 title); change only casing and line breaks, never the words.`);
  if (intent.format === 'bullets') lines.push(`- asap-template-1 is the headline + bullet points card: exactly ${Math.min(6, (intent.bullets || []).length)} rows, one per bullet, in the brief's order, each copied WORD FOR WORD (the card wraps long rows). Never reword, shorten or drop a bullet.`);
  if (intent.ask?.quotes?.length) lines.push('- Quotes are copied word for word and in full; never trim or paraphrase what someone said.');
  if (fam.primary.length > 1) lines.push(`- Options use different templates (${fam.primary.join(', ')}), not three wordings of one template.`);
  lines.push('- Every field is finished copy: never a placeholder, "TBD", sample name or an instruction to the editor (no "swap in", "add the list", "once you have").');
  return lines.join('\n');
}

// One plain-English note for the page about what was researched.
function researchNote(intent, web) {
  if (!web) return '';
  if (web.failed) return intent.needs.includes('items') ? 'The live web check did not answer in time, so the list uses ES coverage only. Check the names before posting.' : '';
  if (!web.useful) return 'The live web check found nothing it could confirm, so this uses ES coverage only.';
  const when = web.asOf ? ` (as of ${web.asOf})` : '';
  if (web.confidence === 'low') return `Facts come from a live web check${when} with low confidence: check the names and numbers before posting.`;
  return `Facts checked on the web today${when}${web.sources[0] ? `: ${hostOf(web.sources[0].url)}${web.sources[1] ? ` and ${web.sources.length - 1} more` : ''}` : ''}.`;
}
function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (error) { return 'the web'; }
}

module.exports = {
  VERSION, FAMILIES, PHOTO_TEMPLATES, LIST_TEMPLATES, PLACEHOLDER_RE, PUNT_RE, isPunt, cleanWhy,
  readIntent, understand, family, fullSubject, resolveSubject, keepHeadline, keepBullets, keepQuotes, keepUserText, missingLines, allLinePills, isVagueAsk, echoesAsk, deEcho, RESEARCH_TIER, lockTypes, seasonFor, parseListBrief, subjectsIn,
  researchGaps, researchText, researchPrompt, normaliseResearch, researchNote,
  buildFromResearch, buildFromBrief, buildBest, buildListicle, buildPastedList, buildComparison, buildQuote, listTitle,
  checkDesigns, orderByIntent, critic, rowPhotos, rowHeadshots, personRow, headshotLeague, promptBlock, subjectFrom,
  _test: { RESEARCH_CACHE, TAG_PICKS, pickTag, salvageItems, clock, extractJson, fitName, researchKey, titleCase },
};
