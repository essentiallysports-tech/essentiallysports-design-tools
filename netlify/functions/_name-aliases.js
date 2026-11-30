'use strict';
// Names people are known by (gen-photo lane). The ES tag lookup
// (_imagery.resolveName) is the main path to a full name; this is the small,
// data-driven backstop for the nicknames a tag search cannot find ("Bron",
// "SGA", "Wemby", "KD") and the first-name forms agency captions spell out
// ("Steph" in a brief, "Stephen" in the caption).
//
//   canonical(name)        "Steph Curry" | "Bron" | "SGA" -> the full name, else ''
//   variants(name)         [name, full name, other written forms] (2+ words)
//   sameFirst(a, b)        "steph" ~ "stephen", "pat" ~ "patrick", "chris" ~ "christian"
//   aliasesIn(text)        nicknames written in a text: [{ alias, name }]
//   isPlainPhrase(name)    "Encouraging Rehab", "Return Timetable": common words, not a person
//   isDivision(name)       "AFC West", "NFC North", "West": a division, not a person

// [full name, ...other names]. A one-word alias of 2-4 capitals (SGA, KD) only
// counts written in capitals; other aliases match case-insensitively.
const PEOPLE = [
  ['Stephen Curry', 'Steph Curry', 'Steph', 'Chef Curry'],
  ['LeBron James', 'Bron', 'King James', 'LBJ'],
  ['Giannis Antetokounmpo', 'Giannis', 'Greek Freak'],
  ['Shai Gilgeous-Alexander', 'SGA', 'Shai', 'Shai Gilgeous Alexander'],
  ['Victor Wembanyama', 'Wemby', 'Wembanyama'],
  ['Kevin Durant', 'KD'],
  ['Anthony Davis', 'AD'],
  ['Christian McCaffrey', 'CMC'],
  ['Patrick Mahomes', 'Pat Mahomes', 'Mahomes'],
  ['Nikola Jokic', 'Jokic', 'Joker', 'Nikola Jokić'],
  ['Luka Doncic', 'Luka', 'Luka Dončić'],
  ['Joel Embiid', 'Embiid'],
  ['Kawhi Leonard', 'Kawhi'],
  ['Russell Westbrook', 'Russ Westbrook'],
  ['Chris Paul', 'CP3'],
  ['Michael Jordan', 'MJ'],
  ['Tiger Woods', 'Tiger'],
  ['Cristiano Ronaldo', 'CR7'],
  ['Lionel Messi', 'Leo Messi'],
  ['Tom Brady', 'TB12'],
  ['Odell Beckham Jr.', 'OBJ', 'Odell Beckham'],
  ['Caitlin Clark', 'CC'],
  ['Shohei Ohtani', 'Ohtani'],
  ['Travis Kelce', 'Trav Kelce'],
];
// First-name forms that are not a plain prefix of each other.
const FIRST = [
  ['patrick', 'pat'], ['thomas', 'tom', 'tommy'], ['robert', 'rob', 'bob', 'bobby'], ['william', 'will', 'bill', 'billy'],
  ['james', 'jim', 'jimmy', 'jamie'], ['michael', 'mike'], ['anthony', 'tony'], ['joseph', 'joe', 'joey'],
  ['benjamin', 'ben'], ['samuel', 'sam'], ['jonathan', 'jon'], ['richard', 'rick', 'dick'], ['edward', 'ed', 'eddie'],
  ['daniel', 'dan', 'danny'], ['andrew', 'andy', 'drew'], ['david', 'dave'], ['nicholas', 'nick'], ['jacob', 'jake'],
  ['timothy', 'tim'], ['russell', 'russ'], ['stephen', 'steph', 'steve'], ['steven', 'steve'], ['kenneth', 'ken', 'kenny'],
  ['gregory', 'greg'], ['alexander', 'alex'], ['zachary', 'zach', 'zack'], ['matthew', 'matt'], ['christopher', 'chris'],
  ['joshua', 'josh'], ['nathaniel', 'nate'], ['nathan', 'nate'], ['lionel', 'leo'], ['charles', 'charlie', 'chuck'],
];

const clean = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
const norm = value => clean(value).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const CAPS = /^[A-Z0-9]{2,4}$/;

const BY_ALIAS = new Map();
PEOPLE.forEach(([full, ...others]) => {
  [full, ...others].forEach(a => { if (!BY_ALIAS.has(norm(a))) BY_ALIAS.set(norm(a), { full, caps: CAPS.test(a) }); });
});
const FIRST_GROUP = new Map();
FIRST.forEach((group, i) => group.forEach(n => { FIRST_GROUP.set(n, [...(FIRST_GROUP.get(n) || []), i]); }));

// The full name for a written name, or ''. A capitals alias must be written in capitals.
function canonical(name) {
  const raw = clean(name).replace(/'s?$/i, '');
  const hit = BY_ALIAS.get(norm(raw));
  if (!hit) return '';
  if (hit.caps && raw !== raw.toUpperCase()) return '';
  return hit.full;
}
// Two first names that are the same person's: equal, a nickname pair, or one a
// 4+ letter prefix of the other ("steph" / "stephen", "chris" / "christian").
function sameFirst(a, b) {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const gx = FIRST_GROUP.get(x) || [];
  if (gx.some(g => (FIRST_GROUP.get(y) || []).includes(g))) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.startsWith(short);
}
// Every 2+ word form of a person's name: as written, the full name, its aliases.
function variants(name) {
  const full = canonical(name);
  const out = [clean(name).replace(/'s?$/i, '')];
  if (full) {
    out.push(full);
    PEOPLE.find(p => p[0] === full).slice(1).forEach(a => out.push(a));
  }
  return [...new Set(out.filter(n => n && norm(n).split(' ').length >= 2))];
}
// One-word aliases of this person (for a headline that opens "Wemby ..." / "SGA ...").
function shortAliases(name) {
  const full = canonical(name) || (PEOPLE.some(p => p[0] === clean(name)) ? clean(name) : '');
  if (!full) return [];
  return PEOPLE.find(p => p[0] === full).slice(1).filter(a => !a.includes(' '));
}
// Nicknames written in a text, in order: [{ alias, name }].
function aliasesIn(text) {
  const t = clean(text);
  const out = [];
  PEOPLE.forEach(([full, ...others]) => others.forEach(a => {
    // As written (case-sensitive): "Bron", "SGA"; never "joker" or "tiger" in a sentence.
    const re = new RegExp(`(?:^|[^A-Za-z0-9])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:'s?)?(?![A-Za-z0-9])`);
    const m = re.exec(t);
    // A two-letter title before a name ("Alabama AD Greg Byrne") is a role, not a nickname.
    if (m && a.length === 2 && CAPS.test(a) && /^\s+[A-Z][a-z]/.test(t.slice(m.index + m[0].length))) return;
    if (m && !out.some(o => o.name === full)) out.push({ alias: a, name: full, at: m.index });
  }));
  return out.sort((a, b) => a.at - b.at).map(({ alias, name }) => ({ alias, name }));
}

// Common headline words that are never a first or last name, so a Title Case
// phrase made of them ("Encouraging Rehab", "Return Timetable") is not a
// person. Kept to words no athlete is called (no Will, Mark, Love, Young...).
const PLAIN = new Set(('update updates rehab injury injuries return returns timetable timeline status recovery surgery setback progress encouraging positive negative '
  + 'minor huge massive big bigger biggest small latest new old first last next final early late surprising surprise shocking shock emotional honest bold brutal '
  + 'blunt candid cryptic clear weak top worst real true official unofficial possible likely unlikely expected unexpected future past recent current '
  + 'big-time crucial critical serious scary worrying concerning promising optimistic pessimistic massive stunning historic legendary viral heated fiery '
  + 'message statement response reaction verdict warning plea demand request comment comments remarks take hot rant praise criticism blast dig jab shot '
  + 'trade trades deal deals contract extension offer rumor rumors report reports news stories details plan plans move moves decision choice '
  + 'game games match season playoff playoffs series finals win loss defeat victory streak record records milestone performance outing night week weekend '
  + 'oblique hamstring ankle knee shoulder groin calf foot back elbow wrist hip concussion strain sprain tear fracture illness '
  + 'fans fan team teams league coach coaches front office owner squad roster lineup rotation minutes '
  + 'provides gives offers shares reveals drops sends makes takes breaks sets hits gets puts issues delivers posts opens closes faces '
  + 'rehabbing returning training practicing playing sitting missing nearing approaching').split(' '));
const PLAIN_END = /(?:ing|tion|sion|ment|ness|ity|ous|ful|less|able|ible)$/;
// Real first names that end like a plain word.
const NAME_END_OK = new Set('sterling darling channing manning ewing harding fielding stirling king ming irving trinity'.split(' '));
function isPlainPhrase(name) {
  const ws = norm(name).split(' ').filter(Boolean);
  if (!ws.length || canonical(name)) return false;
  if (ws.some(w => PLAIN.has(w))) return true;
  return PLAIN_END.test(ws[0]) && !NAME_END_OK.has(ws[0]) && ws[0].length > 4;
}
// Divisions and conferences ("AFC West", "NFC North", "American League East",
// a bare "West"): never people.
const COMPASS = /^(?:north|south|east|west|central|northeast|northwest|southeast|southwest|atlantic|pacific|metropolitan|metro)$/i;
function isDivision(name) {
  const ws = clean(name).split(/\s+/).filter(Boolean);
  if (!ws.length) return false;
  if (ws.length === 1) return COMPASS.test(ws[0]);
  return COMPASS.test(ws[ws.length - 1]) && ws.slice(0, -1).every(w => /^(?:AFC|NFC|AL|NL|American|National|League|Conference|Eastern|Western|Big|Pac|Mountain|Sun|Belt|ACC|SEC|the)$/i.test(w));
}

module.exports = { canonical, variants, shortAliases, sameFirst, aliasesIn, isPlainPhrase, isDivision, PEOPLE, FIRST, _test: { norm, PLAIN } };
