'use strict';
// Generate imagery (v3): every design gets relevant, varied, sharp ES photos,
// cut-outs of the hero subject, headshots for grids and team / league logos.
//
//   subjectsFor(read, deps)        who the photos are of: people (cleaned, short
//                                  and ALL-CAPS names resolved through ES tags),
//                                  teams, leagues / events. Places, tours and
//                                  verbs are never searched as people.
//   gatherPhotos(subject, deps)    ES agency pool + ES article lead images + ES
//                                  media library, ES hosts only, de-duplicated
//                                  (sizes, crops, agency ids, bursts).
//   probeSizes(photos, deps)       real pixel size from the first bytes of the
//                                  file (no decoder), and the full-size original
//                                  when a WordPress size suffix was picked.
//   heuristics(photo, subject)     free signals: subject named in the caption /
//                                  title / file name, other people, graphics,
//                                  kind (action, portrait...), recency.
//   visionVerdicts(...)            one cheap vision call (Haiku) per person, only
//                                  for photos not seen before (cached 24 h per
//                                  person + photo): is it them, alone, face
//                                  visible, sharp and well lit, cut-out-able,
//                                  where the subject is (focal point).
//   scorePhoto(...)                0-1 quality score from all of the above.
//   prepareImagery(read, ctx)      the composer's input.photos / cutouts /
//                                  headshots / logos (contract shape), plus the
//                                  per-subject lists the art director picks from
//                                  and the cut-out plan the browser fulfils.
//
// Cut-outs: the server has no image decoder, and a generative model's redraw of
// a real athlete must never be shown, so the pixel work happens in the browser
// (frameup-assets.js prepareCutouts). The finished PNG is stored once under a
// deterministic name (cutoutPath(sourceUrl)); every later run, on any server,
// finds it with a HEAD request and gets the cut-out at $0.
const crypto = require('crypto');
const VERIFY = require('./_photo-verify.js');
const ALIAS = require('./_name-aliases.js');

const clock = { now: () => Date.now() };
const ES_WP_API = 'https://www.essentiallysports.com/wp-json/wp/v2';
const WP_HEADERS = { 'User-Agent': 'ES-Designer/1.0 (+https://www.essentiallysports.com/)', Accept: 'application/json' };
const proxied = url => `/api/es-image-search?image=${encodeURIComponent(url)}`;

const PHOTO_RIGHTS = {
  'es-agency': { source: 'ES image pool (agency, via ES MCP)', licence: 'ES agency licence (editorial use on ES channels)', aiGenerated: false },
  'es-article': { source: 'ES article lead image', licence: 'As used on essentiallysports.com (editorial)', aiGenerated: false },
  'es-media': { source: 'ES WordPress media library', licence: 'As used on essentiallysports.com (editorial)', aiGenerated: false },
};

const LIMITS = {
  heroes: 4, // subjects searched in full (3 sources, vision ranking)
  extras: 9, // extra people searched lightly for headshot grids
  perSubject: 8, // ranked photos kept per subject
  pool: 32, // candidates checked per subject (text checks are free; vision sees the best 12)
  visionPerRun: 4, // vision calls per run at most
  // 12 (was 8, owner-approved spend): more of the kept photos carry the
  // subject's box and head, so the designs frame the person right.
  visionPhotos: 12, // photos per vision call (a person)
  visionPhotosTeam: 4, // photos per vision call (a team / league: the caption already ties them)
  cutoutsPerRun: 3, // cut-outs the browser makes per run at most
};

// ─── Small helpers ─────────────────────────────────────────────────────────
const clean = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/&#8217;|&#8216;|’|‘/g, "'").replace(/&#8211;|&#8212;/g, '-').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const norm = value => ` ${clean(value).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const escapeRe = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const titleCase = text => String(text).toLowerCase().replace(/(^|[\s'-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

function fileName(url) {
  try { return decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch { return String(url || '').split('/').pop() || ''; }
}
// Words in a file name ("Bryson-DeChambeau-LIV-Golf-1536x1024.jpg" -> "bryson dechambeau liv golf").
function fileWords(url) {
  return fileName(url).replace(/\.(?:jpe?g|png|webp|avif|gif)$/i, '').replace(/-\d{2,4}x\d{2,4}$/, '').replace(/-(?:scaled|rotated|e\d{6,})/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
}
// One key per real image: the same file at another size / crop, and the same
// agency frame on another host (USATSI_123, imago123...).
function photoStem(url) {
  const file = fileName(url).toLowerCase();
  const agency = file.match(/(usatsi|imago|imagn|reuters|getty|afp|ap)[_-]?(\d{6,})/);
  if (agency) return `${agency[1] === 'imagn' ? 'usatsi' : agency[1]}-${agency[2]}`;
  return file.replace(/\.(?:jpe?g|png|webp|avif|gif)(?:\.(?:jpe?g|png|webp))?$/, '').replace(/-(\d{2,4})x(\d{2,4})$/, '').replace(/-(scaled|rotated|e\d{6,})/g, '').replace(/-\d+$/, '');
}
const captionKey = photo => `${String(photo.caption || '').toLowerCase().replace(/[^a-z ]/g, '').trim().slice(0, 80)}|${String(photo.credit || '').toLowerCase().trim()}`;

// Size from a WordPress size suffix (-1079x720).
function sizeFromUrl(url) {
  const m = fileName(url).match(/-(\d{3,4})x(\d{3,4})\.(?:jpe?g|png|webp)$/i);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}
// The original upload behind a WordPress size (drop -1079x720).
function originalOf(url) {
  const [path, query] = String(url).split('?');
  if (!/-\d{3,4}x\d{3,4}\.(?:jpe?g|png|webp)$/i.test(path)) return '';
  return path.replace(/-\d{3,4}x\d{3,4}(\.(?:jpe?g|png|webp))$/i, '$1') + (query ? `?${query}` : '');
}

// ─── 1. Subjects ───────────────────────────────────────────────────────────
// Never a person: places, competitions, generic words. Tours / leagues /
// events become event subjects (venue and crowd imagery, never cut out).
const PLACES = new Set(('europe asia africa america americas australia oceania antarctica usa us uk england scotland wales ireland france spain italy germany portugal netherlands belgium '
  + 'japan china india korea mexico canada brazil argentina saudi arabia qatar dubai abu dhabi texas florida california ohio michigan georgia carolina new york boston chicago miami '
  + 'los angeles las vegas london paris madrid rome tokyo melbourne sydney augusta pebble beach st andrews wimbledon monaco silverstone').split(' '));
const PLACE_PHRASES = ['new york', 'los angeles', 'las vegas', 'saudi arabia', 'abu dhabi', 'north carolina', 'south carolina', 'st andrews', 'pebble beach', 'new jersey', 'new orleans', 'san francisco', 'kansas city', 'tampa bay', 'green bay', 'great britain', 'united states'];
const EVENT_WORD = /\b(?:tour|league|cup|open|championship|championships|series|grand prix|gp|masters|classic|invitational|bowl|playoffs?|draft|combine|olympics?|games|slam|conference|division|week|season|final|finals|derby|showdown|madness|all-star|award|awards|trophy|association|federation|club|fc|cf|sc|afc|ac|united|city|inter|real|atletico|athletic|sporting|rovers|wanderers|hotspur|galaxy|garros)\b/i;
// Venues: imagery of the place (crowd, aerial, field), never a cut-out.
const VENUE_WORD = /\b(?:stadium|arena|field|park|ballpark|center|centre|coliseum|colosseum|dome|garden|gardens|speedway|raceway|circuit|course|links|club ?house|court|bowl)\b/i;
const NOT_NAME = new Set(('breaking report reports exclusive update news sources source fans fan season week game games night day today tonight why how what who when where this that these those '
  + 'after before latest big huge major record history historic official rumor rumors trade free agent agency deal contract injury injured mvp goat coach head general manager owner commissioner '
  + 'joins join joined takes take took signs sign signed leaves leave left wins win won beats beat loses lose lost returns return named says said makes make made heads head moves move set sets '
  + 'is are was were will can could would should has have had and or the a an of in on at to for with from by vs versus against new era start starts started '
  + 'breaks break broke sets set ties tie hits hit drops drop scores score reaches reach becomes become first last north south east west afc nfc rookie assists points yards record records '
  + 'throws throw threw runs run ran catches catch caught leads lead led stuns stun shocks shock fires fire fired trades trade traded slams slam rips rip blasts blast').split(' '));

// gen-photo: a possessive ends a name ("Steph Curry's", "Warriors'"), and a
// team before it is the team, not part of the name ("Warriors' Steph Curry"
// -> { name: 'Steph Curry', team: 'Warriors' }; "Golden State Warriors' ...").
function splitPossessive(raw) {
  const toks = clean(raw).split(/\s+/).filter(Boolean);
  let team = '';
  let start = 0;
  for (let i = 0; i < toks.length; i += 1) {
    if (!/[A-Za-z]'s?$/i.test(toks[i]) || /^[A-Z]'$/.test(toks[i])) continue;
    const unit = toks.slice(start, i + 1).join(' ').replace(/'s?$/i, '').replace(/^(?:the)\s+/i, '');
    if (libraryTeam(unit)) { team = unit; start = i + 1; continue; }
    return { name: unit, team };
  }
  return { name: toks.slice(start).join(' '), team };
}
function cleanName(raw) {
  let name = clean(splitPossessive(raw).name).replace(/['’]s$/i, '').replace(/[.,;:!?]+$/g, '').replace(/^(?:the|a|an)\s+/i, '').trim();
  if (!name) return '';
  // An ALL-CAPS run ("BRYSON DECHAMBEAU JOINS") keeps the leading name words only.
  if (name === name.toUpperCase() && /[A-Z]{3}/.test(name)) {
    const words = name.split(/\s+/);
    const kept = [];
    for (const w of words) { if (NOT_NAME.has(w.toLowerCase()) || /\d/.test(w)) break; kept.push(w); }
    name = titleCase(kept.slice(0, 3).join(' '));
  }
  // Drop trailing generic words ("Bryson DeChambeau Joins").
  const words = name.split(/\s+/);
  while (words.length && NOT_NAME.has(words[words.length - 1].toLowerCase())) words.pop();
  while (words.length && NOT_NAME.has(words[0].toLowerCase())) words.shift();
  return words.join(' ');
}

// A team or league the logo library knows by this exact name ("Lakers",
// "Los Angeles Lakers", "Inter Miami CF").
let LOGO_LIB;
function libraryTeam(name) {
  if (LOGO_LIB === undefined) { try { LOGO_LIB = require('../../logo-library.js'); } catch { LOGO_LIB = null; } }
  const n = norm(name).trim();
  const exact = entry => entry && [entry.name, entry.short, entry.nickname, ...(entry.aliases || [])].filter(Boolean).some(x => norm(x).trim() === n);
  const found = LOGO_LIB?.findTeam?.(clean(name));
  if (exact(found)) return found;
  return (LOGO_LIB?.search?.(clean(name), { limit: 5 }) || []).find(exact) || null;
}
function classifyName(name, { teams = [] } = {}) {
  const n = norm(name).trim();
  if (!n) return '';
  const team = teams.find(t => [t.name, t.full, t.short].filter(Boolean).some(x => norm(x).trim() === n));
  if (team) return team.kind === 'league' ? 'league' : 'team';
  if (PLACE_PHRASES.includes(n) || n.split(' ').every(w => PLACES.has(w))) return 'place';
  // gen-photo: a division ("AFC West", "NFC North") is not a person; a nickname is ("Bron", "SGA").
  if (ALIAS.isDivision(name)) return /\s/.test(clean(name)) ? 'event' : '';
  if (ALIAS.canonical(name)) return /\s/.test(clean(name)) ? 'person' : 'short';
  if (libraryTeam(name)) return 'team';
  if (VENUE_WORD.test(name)) return 'venue';
  if (EVENT_WORD.test(name)) return 'event';
  // Count words as written: "Warriors-Lakers" is one hyphenated word, not a first and last name.
  const raw = clean(name).split(/\s+/);
  const words = n.split(' ');
  if (words.some(w => NOT_NAME.has(w)) && raw.length <= 2) return '';
  // "Encouraging Rehab", "Return Timetable": Title Case common words, not a person.
  if (ALIAS.isPlainPhrase(name)) return '';
  if (raw.length >= 2 && raw.length <= 3) return 'person';
  if (raw.length === 1 && !raw[0].includes('-') && words[0].length >= 3) return 'short'; // "Bryson", "LeBron", "Ohtani": resolve through ES tags
  return '';
}

// The ES tag for a short or shouted name: "Bryson" -> "Bryson DeChambeau",
// "Ohtani" -> "Shohei Ohtani". The most used tag whose words contain the name.
const TAG_CACHE = new Map();
const TAG_TTL_MS = 24 * 3600e3;
async function esTagFetch(query) {
  const url = new URL(`${ES_WP_API}/tags`);
  url.searchParams.set('search', query);
  url.searchParams.set('orderby', 'count');
  url.searchParams.set('order', 'desc');
  url.searchParams.set('per_page', '8');
  url.searchParams.set('_fields', 'id,name,count');
  const response = await fetch(url, { headers: WP_HEADERS, signal: AbortSignal.timeout(5000) });
  const tags = await response.json().catch(() => null);
  return response.ok && Array.isArray(tags) ? tags.map(t => ({ name: clean(t.name), count: Number(t.count) || 0 })) : [];
}
// gen-photo: any length. A nickname the alias table knows ("Bron", "SGA",
// "Steph Curry") is answered at once; a two / three word name is matched to the
// most used tag with the same surname and the same first name or its nickname /
// longer form ("Steph Curry" -> "Stephen Curry"), searched as written, then by
// the surname. '' = no better name (the caller keeps its own), null = offline.
async function resolveName(name, deps) {
  const alias = ALIAS.canonical(name);
  if (alias) return alias;
  const key = name.toLowerCase();
  const hit = TAG_CACHE.get(key);
  if (hit && clock.now() - hit.at < TAG_TTL_MS) return hit.value;
  let value = '';
  try {
    const want = norm(name);
    const wantParts = want.trim().split(' ');
    const multi = wantParts.length >= 2;
    const parts = t => norm(t.name).trim().split(' ');
    const whole = t => {
      if (!multi) return [parts(t)[0], parts(t)[parts(t).length - 1]].includes(want.trim());
      if (norm(t.name) === want || norm(t.name).startsWith(want)) return true;
      const p = parts(t);
      return p[p.length - 1] === wantParts[wantParts.length - 1] && ALIAS.sameFirst(p[0], wantParts[0]);
    };
    const pick = tags => tags.filter(t => t.count >= 5 && whole(t) && /^\S+(?:\s+\S+){1,2}$/.test(t.name) && classifyName(t.name) === 'person')
      .sort((a, b) => (norm(b.name) === want) - (norm(a.name) === want) || b.count - a.count)[0];
    const fetchTags = deps.tags || esTagFetch;
    let match = pick(await fetchTags(name));
    if (!match && multi) match = pick(await fetchTags(clean(name).split(/\s+/).pop()));
    value = match ? match.name : '';
  } catch {
    return null; // ES tags unreachable: not cached, and the caller keeps its best guess
  }
  if (TAG_CACHE.size > 500) TAG_CACHE.clear();
  TAG_CACHE.set(key, { at: clock.now(), value });
  return value;
}

// ALL CAPS ("BRYSON TAKES ON EUROPE", "CAITLIN CLARK BREAKS"): the leading
// name words (up to the first verb / stop word / number), resolved through ES
// tags, longest first. -> { name } | { offline: true, guess } | {}.
async function resolveShouted(raw, deps, teams = []) {
  const words = [];
  for (const w of clean(raw).split(/\s+/)) { if (/\d/.test(w) || NOT_NAME.has(w.toLowerCase().replace(/[^a-z']/g, ''))) break; words.push(w); }
  let offline = false;
  for (let k = Math.min(3, words.length); k >= 1; k -= 1) {
    const t = titleCase(words.slice(0, k).join(' ').replace(/[.,;:!?]+$/, ''));
    const kind = classifyName(t, { teams });
    if (kind !== 'person' && kind !== 'short') continue;
    const r = await resolveName(t, deps);
    if (r) return { name: r };
    if (r === null) offline = true;
  }
  const guess = titleCase(words.slice(0, 3).join(' '));
  return offline && classifyName(guess, { teams }) === 'person' ? { offline: true, guess } : {};
}

// read: { brief, sport, people: [names], teams: [{ name, full, kind, logo, id }], stories: [{ text, people, teams }] }
// -> { heroes: [{ name, kind: person|team|league|event, team? }], extras: [{ name, kind: 'person', team? }], dropped: [{ name, why }] }
async function subjectsFor(read = {}, deps = {}) {
  const teams = read.teams || [];
  const dropped = [];
  const people = [];
  const addPerson = (name, why) => {
    if (!name) return;
    if (people.some(p => norm(p).includes(norm(name)) || norm(name).includes(norm(p)))) {
      // Keep the longer, more specific form.
      const i = people.findIndex(p => norm(name).includes(norm(p)) && name.length > p.length);
      if (i >= 0) people[i] = name;
      return;
    }
    people.push(name);
  };
  const raw = [...new Set((read.people || []).map(String))];
  // Names hidden in an ALL-CAPS brief: two or three capitalised words in a row.
  if (!raw.length || raw.every(n => n === n.toUpperCase())) {
    const shouted = String(read.brief || '').match(/\b[A-Z][A-Z'.-]+(?:\s+[A-Z][A-Z'.-]+){1,2}\b/g) || [];
    shouted.forEach(s => raw.push(s));
  }
  const pending = [];
  const venues = [];
  for (const original of raw) {
    const shoutedName = original === original.toUpperCase() && /[A-Z]{3}/.test(original);
    if (shoutedName) {
      // ALL CAPS: the real spelling from ES tags ("CAITLIN CLARK BREAKS" -> "Caitlin Clark").
      pending.push((async () => {
        const r = await resolveShouted(original, deps, teams);
        if (r.name) return addPerson(r.name, 'tag');
        if (r.guess) return addPerson(r.guess, 'name');
        dropped.push({ name: original, why: 'shouted words that are not a known ES name' });
      })());
      continue;
    }
    const name = cleanName(original);
    const kind = classifyName(name, { teams });
    if (kind === 'person') addPerson(ALIAS.canonical(name) || name, 'name');
    else if (kind === 'short') {
      pending.push((async () => {
        const resolved = await resolveName(name, deps);
        if (resolved && !teams.some(t => norm(t.name) === norm(resolved))) addPerson(resolved, 'tag');
        else dropped.push({ name: original, why: 'single word that is not a known ES name' });
      })());
    } else if (kind === 'venue') {
      if (!venues.some(v => norm(v) === norm(name))) venues.push(name);
    } else {
      dropped.push({ name: original, why: kind ? `a ${kind}, not a person` : 'not a name' });
    }
  }
  await Promise.all(pending);
  // Order: the brief's order of first mention.
  const brief = norm(read.brief || '');
  const at = name => { const i = brief.indexOf(` ${norm(name).trim().split(' ').pop()} `); return i < 0 ? 1e9 : i; };
  people.sort((a, b) => at(a) - at(b));
  const teamOf = name => {
    const story = (read.stories || []).find(s => norm(s.text).includes(` ${norm(name).trim().split(' ').pop()} `));
    const t = story && teams.find(x => x.kind === 'team' && (story.teams || []).includes(x.id));
    return t ? t.name : '';
  };
  const heroes = people.slice(0, LIMITS.heroes).map(name => ({ name, kind: 'person', team: teamOf(name) }));
  // Stories with no person: their team / league is the subject (event imagery).
  (read.stories || []).forEach(story => {
    const named = people.some(p => norm(story.text).includes(` ${norm(p).trim().split(' ').pop()} `));
    if (named) return;
    teams.filter(t => (story.teams || []).includes(t.id)).forEach(t => {
      if (heroes.length < LIMITS.heroes + 2 && !heroes.some(h => h.name === t.name)) heroes.push({ name: t.name, kind: t.kind === 'league' ? 'league' : 'team', full: t.full || '' });
    });
  });
  // A named venue is a subject of its own (stadium / course imagery).
  venues.slice(0, 1).forEach(v => { if (heroes.length < LIMITS.heroes + 2) heroes.push({ name: v, kind: 'venue' }); });
  if (!heroes.length) teams.slice(0, 2).forEach(t => heroes.push({ name: t.name, kind: t.kind === 'league' ? 'league' : 'team', full: t.full || '' }));
  const extras = people.slice(LIMITS.heroes, LIMITS.heroes + LIMITS.extras).map(name => ({ name, kind: 'person', team: teamOf(name) }));
  return { heroes, extras, dropped };
}

// ─── 2. Gather ─────────────────────────────────────────────────────────────
// The ES image CDN (Bunny) serves every file at most 1280 px wide unless a
// width is asked for, so a "1536" photo arrives as 1280 x 853: soft on a
// 1080 x 1350 canvas. Ask for up to 2048 px (it never upscales past the file).
const FULL_WIDTH = 2048;
function fullRes(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'image-cdn.essentiallysports.com') return url;
    parsed.searchParams.set('width', String(FULL_WIDTH));
    return parsed.toString();
  } catch { return url; }
}
function photoRecord(raw, source, matched) {
  raw = { ...raw, sourceUrl: fullRes(raw.sourceUrl) };
  const fromUrl = sizeFromUrl(raw.sourceUrl);
  return {
    id: String(raw.id || raw.sourceUrl).slice(0, 200),
    url: proxied(raw.sourceUrl),
    sourceUrl: raw.sourceUrl,
    title: clean(raw.title).slice(0, 160),
    caption: clean(raw.caption).slice(0, 300),
    credit: clean(raw.credit).slice(0, 120),
    articleUrl: raw.articleUrl || '',
    date: raw.date || '',
    // WordPress media reports the ORIGINAL size even when a smaller size was picked.
    width: fromUrl?.width || Number(raw.width) || null,
    height: fromUrl?.height || Number(raw.height) || null,
    sized: Boolean(fromUrl),
    source,
    matched,
    rights: PHOTO_RIGHTS[source],
  };
}

function dedupe(list, exclude = []) {
  const seenStem = new Set((exclude || []).map(photoStem));
  const seenCaption = new Set();
  const out = [];
  list.forEach(photo => {
    if (!photo?.sourceUrl) return;
    const stem = photoStem(photo.sourceUrl);
    if (!stem || seenStem.has(stem)) return;
    const caption = captionKey(photo);
    if (caption.length > 12 && seenCaption.has(caption)) return; // one frame of a burst
    seenStem.add(stem);
    if (caption.length > 12) seenCaption.add(caption);
    out.push(photo);
  });
  return out;
}

// A name as captions also spell it: accents off ("Nikola Jokić" -> "Nikola
// Jokic"), curly apostrophes straight; searched too when it differs.
const plainName = name => clean(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘`]/g, "'");
const queryFor = subject => {
  if (subject.kind === 'person') {
    const plain = plainName(subject.name);
    // The canonical name can drop the brief's accents ("Nikola Jokić" ->
    // alias "Nikola Jokic"): the written spelling is searched first then.
    const written = subject.written && subject.written !== subject.name && plainName(subject.written).toLowerCase() === plain.toLowerCase() ? subject.written : '';
    return [written && ['person', written], ['person', subject.name], subject.team && ['person', `${subject.name} ${subject.team}`], plain !== subject.name && ['person', plain]].filter(Boolean);
  }
  return [['team', subject.full && subject.full !== subject.name ? subject.full : subject.name], subject.full && subject.full !== subject.name && ['team', subject.name]].filter(Boolean);
};

async function gatherPhotos(subject, deps, { light = false } = {}) {
  const gathered = [];
  await Promise.all(queryFor(subject).map(async ([matched, q], order) => {
    const [agency, articles, media] = await Promise.all([
      // A person's own captioned photo can sit below generic event shots
      // (live: "Azzi Fudd" -> red carpet and Wings games first), so a person
      // search reads the pool's whole first page; captions are free to check.
      deps.agency(q, light ? 6 : subject.kind === 'person' ? 30 : 12).catch(() => []),
      !light && order === 0 ? deps.articles(q).catch(() => []) : Promise.resolve([]),
      deps.media(q, light ? 6 : 16).catch(() => []),
    ]);
    (agency || []).forEach(item => gathered.push({ order, weight: 3, photo: photoRecord(item, 'es-agency', matched) }));
    (articles || []).filter(a => a.image).forEach(a => gathered.push({ order, weight: 2, photo: photoRecord({ id: a.url, sourceUrl: a.image, title: a.title, articleUrl: a.url, date: a.date }, 'es-article', matched) }));
    (media || []).forEach(item => gathered.push({ order, weight: 1, photo: photoRecord(item, 'es-media', matched) }));
  }));
  gathered.sort((a, b) => a.order - b.order || b.weight - a.weight);
  return gathered.map(g => g.photo).filter(p => deps.allowed(p.sourceUrl));
}

// ─── 3. Real sizes (no decoder: the first bytes carry the size) ─────────────
const SIZE_CACHE = new Map();
const SIZE_TTL_MS = 24 * 3600e3;
function headerSize(bytes) {
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    if (bytes[0] === 0xFF && bytes[1] === 0xD8) {
      let i = 2;
      while (i < bytes.length - 9) {
        if (bytes[i] !== 0xFF) { i++; continue; }
        const marker = bytes[i + 1];
        if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) return { width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
        i += 2 + bytes.readUInt16BE(i + 2);
      }
    }
    if (bytes.slice(0, 4).toString('latin1') === 'RIFF' && bytes.slice(8, 12).toString('latin1') === 'WEBP') {
      const chunk = bytes.slice(12, 16).toString('latin1');
      if (chunk === 'VP8X') return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
      if (chunk === 'VP8L') { const b = bytes.readUInt32LE(21); return { width: (b & 0x3FFF) + 1, height: ((b >> 14) & 0x3FFF) + 1 }; }
      if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3FFF, height: bytes.readUInt16LE(28) & 0x3FFF };
    }
  } catch { /* truncated header */ }
  return null;
}
async function fetchSize(url) {
  for (const bytes of [65535, 262143]) {
    const response = await fetch(url, { headers: { ...WP_HEADERS, Accept: 'image/*', Range: `bytes=0-${bytes}` }, signal: AbortSignal.timeout(4500) });
    if (!response.ok && response.status !== 206) return null;
    const buf = Buffer.from(await response.arrayBuffer());
    const size = headerSize(buf);
    if (size && size.width > 0) return size;
    if (response.status === 200 || buf.length < bytes) return null; // the whole file and still no size
  }
  return null;
}
async function probeSize(url, deps) {
  const hit = SIZE_CACHE.get(url);
  if (hit && clock.now() - hit.at < SIZE_TTL_MS) return hit.value;
  let value = null;
  try { value = await (deps.probe || fetchSize)(url); } catch { value = null; }
  if (SIZE_CACHE.size > 2000) SIZE_CACHE.clear();
  SIZE_CACHE.set(url, { at: clock.now(), value });
  return value;
}
// Fill unknown sizes, and swap a small WordPress size for its original upload.
// The ES CDN can be slow on a cold file, so all probes share one deadline
// (default 5 s); a size not known by then stays unknown (scored neutral).
const PROBE_DEADLINE_MS = 5000;
async function probeSizes(photos, deps) {
  const deadline = Number.isFinite(deps.probeDeadlineMs) ? deps.probeDeadlineMs : PROBE_DEADLINE_MS;
  let timer;
  const stop = new Promise(resolve => { timer = setTimeout(resolve, deadline); });
  await Promise.race([stop, probeAll(photos, deps)]);
  clearTimeout(timer);
  return photos;
}
async function probeAll(photos, deps) {
  await Promise.all(photos.map(async photo => {
    const original = originalOf(photo.sourceUrl);
    const short = Math.min(photo.width || 0, photo.height || 0);
    if (original && short && short < 1080 && deps.allowed(original)) {
      const big = await probeSize(original, deps);
      if (big && Math.min(big.width, big.height) > short) {
        photo.sourceUrl = original;
        photo.url = proxied(original);
        photo.width = big.width;
        photo.height = big.height;
        photo.upgraded = true;
        return;
      }
    }
    if (!photo.width || !photo.height || !photo.sized) {
      const size = await probeSize(photo.sourceUrl, deps);
      if (size) { photo.width = size.width; photo.height = size.height; photo.sized = true; }
    }
  }));
}

// ─── 4. Free signals ───────────────────────────────────────────────────────
const GRAPHIC = /\b(?:logo|logos|graphic|graphics|collage|silhouette|screenshot|screengrab|screen grab|tweet|twitter|instagram|x post|thumbnail|illustration|poster|infographic|banner|meme|composite|split|edit|edited|vector|icon|wallpaper|cartoon|mockup|template|ai generated|photoshop)\b/i;
const KIND_WORDS = [
  ['celebration', /\b(?:celebrat\w*|fist pump\w*|lifts? the|raises? the|hoists?|kiss\w* the|wins? the|champagne|trophy celebration|jubilant)\b/i],
  ['action', /\b(?:action during|in action|drives?|swing\w*|tees? off|putts?|chips?|shoots?|dunks?|lay ?up|rebounds?|throws?|passes|rush\w*|runs? with|tackl\w*|catch\w*|serves?|returns? a shot|forehand|backhand|pitch\w*|bats?|swings? at|hits?|scores?|kicks?|dribbl\w*|sprints?|in action|races?|laps?|during (?:the )?(?:first|second|third|fourth|final)|during (?:round|the game|the match|the race|a game|a match)|drives to the basket|runs the ball|scrambles?)\b/i],
  ['reaction', /\b(?:reacts?|reaction|frustrat\w*|dejected|shouts?|yells?|screams?|smiles?|smiling|laughs?)\b/i],
  ['portrait', /\b(?:portrait|headshot|head shot|poses?|posing|looks? on|media day|press conference|presser|interview|speaks? (?:to|with)|listens?|walks? (?:on|off|to)|warms? up|warm-?ups?)\b/i],
  ['crowd', /\b(?:fans|crowd|supporters|spectators|gallery)\b/i],
  ['venue', /\b(?:stadium|arena|ballpark|course|clubhouse|general view|aerial|venue|field view|the green at|grandstand|circuit|track view)\b/i],
  ['object', /\b(?:trophy on|the trophy sits|ball on|jersey|shoes?|sneakers?|helmet on|car on|close-?up of (?:the )?(?:ball|trophy|shoe))\b/i],
];
function kindHint(text) {
  for (const [kind, re] of KIND_WORDS) if (re.test(text)) return kind;
  return '';
}
const surnameOf = name => norm(name).trim().split(' ').pop();
function nameTokens(subject) {
  const names = [subject.name, subject.full, subject.short].filter(Boolean);
  return names.map(n => norm(n).trim()).filter(Boolean);
}
function mentions(text, subject) {
  const t = norm(text);
  if (nameTokens(subject).some(n => t.includes(` ${n} `))) return 2; // full name
  if (subject.kind === 'person') {
    const s = surnameOf(subject.name);
    if (s.length >= 4 && t.includes(` ${s} `)) return 1; // surname
  }
  return 0;
}
// Two or more people in one photo ("Rory McIlroy and Bryson DeChambeau",
// "Bryson-and-Rahm"), or another named person in the title / file name.
function groupHint(photo, subject) {
  const words = fileWords(photo.sourceUrl);
  const head = `${photo.title} ${words}`;
  if (/\b(?:and|vs|v|versus|with|&)\b/i.test(words) && words.split(' ').length >= 3) return true;
  if (/\b(?:teammates?|team photo|group|huddle|celebrate with|embrace|hug\w*|and his|and her)\b/i.test(`${head} ${photo.caption}`)) return true;
  return subject.kind === 'person' && /\b\w+ \w+ (?:and|&) \w+ \w+\b/.test(photo.title) && mentions(photo.title, subject) > 0;
}
function yearsIn(text) {
  return (String(text).match(/\b20[0-3]\d\b/g) || []).map(Number);
}
function ageDays(photo) {
  const date = Date.parse(photo.date || '');
  if (Number.isFinite(date)) return (clock.now() - date) / 864e5;
  const path = String(photo.sourceUrl).match(/\/(20\d\d)\/(\d\d)\//);
  if (path) return (clock.now() - Date.UTC(Number(path[1]), Number(path[2]) - 1, 15)) / 864e5;
  const years = yearsIn(`${photo.caption} ${photo.title} ${fileWords(photo.sourceUrl)}`);
  if (years.length) return (clock.now() - Date.UTC(Math.max(...years), 6, 1)) / 864e5;
  return null;
}
// gen4 free signals (no vision key, or before it): an article lead image whose
// headline opens with ANOTHER person's name is that person's photo ("Stephen A.
// Smith refuses to budge..." on a LeBron James search); off-field and family
// shots (wife, red carpet, premiere) are wrong for a sports design; an agency
// game caption ("Josh Allen 17 of the Buffalo Bills") is an in-game photo.
const OFF_FIELD = /\b(?:wife|husband|girlfriend|boyfriend|fianc[eé]e?|wedding|engaged|engagement|red carpet|gala|premiere|hollywood|met gala|fashion|vacation|baby|daughter|son|family|kids|mom|mother|dad|father|house|mansion|home amenity|podcast|commercial|empire state|actress|actor|singer|rapper|celebrity)\b/i;
const LEAD_STOP = /^(?:the|a|an|my|our|his|her|their|we|i|it|this|that|why|how|what|who|when|where|after|before|breaking|report|watch|nfl|nba|mlb|nhl|wnba|espn|fans|new|top|best|first|last)$/i;
function leadName(title) {
  // A quoted line opens many ES headlines ("“We're Not Playing...”: Josh Allen"): never a name.
  if (/^[“"'‘]/.test(String(title || '').trim())) return '';
  const m = String(title || '').match(/^([A-Z][a-z'.-]+(?:\s+[A-Z]\.)?(?:\s+[A-Z][a-z'.-]+){1,2})\b/);
  if (!m || LEAD_STOP.test(m[1].split(' ')[0])) return '';
  return m[1];
}
function otherLead(photo, subject) {
  if (subject.kind !== 'person' || photo.caption) return false;
  const lead = leadName(photo.title);
  if (!lead || lead.split(' ').length < 2) return false;
  const l = norm(lead);
  if (nameTokens(subject).some(n => l.includes(n) || n.includes(l.trim()))) return false;
  if (l.includes(` ${surnameOf(subject.name)} `)) return false;
  // A team or event opener ("Lakers Vs. Bulls", "NBA Play-In") is not a person.
  return !EVENT_WORD.test(lead) && !/\b(?:vs|v)\b/i.test(lead) && !libraryTeam(lead);
}
function heuristics(photo, subject) {
  const text = `${photo.title} ${photo.caption} ${fileWords(photo.sourceUrl)}`;
  const nameHit = mentions(text, subject);
  const gameCaption = subject.kind === 'person' && new RegExp(`\\b${surnameOf(subject.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+(?:\\(?\\d{1,2}\\)?)\\s+(?:of|for)\\s+the\\b`, 'i').test(norm(photo.caption || '').replace(/\s+/g, ' '));
  // The story's team in the caption ("Messi ... Inter Miami") beats another team's shirt.
  const teamHit = subject.kind === 'person' && subject.team ? norm(text).includes(` ${norm(subject.team).trim()} `) : false;
  return {
    nameHit,
    teamHit,
    graphic: GRAPHIC.test(`${photo.title} ${fileWords(photo.sourceUrl)}`) || /\bgraphic\b|\billustration\b|\bsilhou?ette\b|\bcollage\b/i.test(photo.caption),
    group: groupHint(photo, subject),
    kind: gameCaption ? 'action' : OFF_FIELD.test(`${photo.title} ${photo.caption}`) && subject.kind === 'person' ? 'offfield' : kindHint(`${photo.caption} ${photo.title} ${fileWords(photo.sourceUrl)}`),
    other: otherLead(photo, subject),
    age: ageDays(photo),
  };
}

// ─── 5. Vision (only where it pays: people, unseen photos) ─────────────────
const VISION_CACHE = new Map();
const VISION_TTL_MS = 24 * 3600e3;
const visionKey = (subject, url) => `${norm(subject.name).trim()}|${photoStem(url)}`;
function visionPrompt(subject) {
  const who = subject.kind === 'person' ? subject.name : `${subject.name} (a ${subject.kind}; any of its players, venue or fans count)`;
  return [
    `You pick photos for bold ES sports Instagram designs about ${who}. For EACH photo reply with:`,
    'subject (true if it clearly shows that person / team), alone (true if one person dominates the frame), face (true if their face is visible and in focus),',
    'quality 1-5 (5 = sharp, well lit, vivid; 1 = blurry, dark, murky, tiny subject), kind (action | portrait | celebration | reaction | crowd | venue | object | group),',
    'graphic (true for logos, collages, edited graphics, screenshots, text-heavy images), cutout (true if the person is alone with head and upper body fully in frame, so a clean cut-out is possible),',
    'fx, fy (the subject\'s face or centre, 0-1 from the top-left).',
    'Reply with JSON only: {"photos":[{"n":1,"subject":true,"alone":true,"face":true,"quality":4,"kind":"action","graphic":false,"cutout":true,"fx":0.5,"fy":0.3}]}',
  ].join(' ');
}
async function defaultVision({ subject, photos, track, gateway }) {
  const content = [{ type: 'text', text: visionPrompt(subject) }];
  photos.forEach((photo, i) => content.push({ type: 'text', text: `Photo ${i + 1}:` }, { type: 'image', source: { type: 'url', url: photo.sourceUrl } }));
  const { text, cost } = await gateway.aiText({ tier: 'main', messages: [{ role: 'user', content }], effort: 'low', maxTokens: 1400, timeoutMs: 18000, track: { ...track, feature: 'generate-photo-pick', task: 'gen-imagery-rank' } });
  const match = String(text).match(/\{[\s\S]*\}/);
  const rows = match ? JSON.parse(match[0])?.photos : null;
  return { rows: Array.isArray(rows) ? rows : [], cost: Number(cost) || 0 };
}
const unit = value => (Number.isFinite(Number(value)) ? Math.max(0, Math.min(1, Number(value))) : null);
async function visionVerdicts(subject, photos, deps, ctx) {
  const out = new Map();
  const unseen = [];
  photos.forEach(photo => {
    const hit = VISION_CACHE.get(visionKey(subject, photo.sourceUrl));
    if (hit && clock.now() - hit.at < VISION_TTL_MS) out.set(photo.sourceUrl, hit.value);
    else unseen.push(photo);
  });
  if (!unseen.length || !deps.vision) return { verdicts: out, cost: 0, called: false };
  const shown = unseen.slice(0, LIMITS.visionPhotos);
  try {
    const { rows, cost } = await deps.vision({ subject, photos: shown, track: { email: ctx.email, token: ctx.token, runId: ctx.runId } });
    rows.forEach(row => {
      const photo = shown[Number(row.n) - 1];
      if (!photo) return;
      const value = {
        subject: row.subject !== false, alone: row.alone !== false, face: row.face === true,
        quality: Math.max(1, Math.min(5, Number(row.quality ?? row.score) || 3)),
        kind: String(row.kind || '').toLowerCase().slice(0, 20), graphic: row.graphic === true, cutout: row.cutout === true,
        focal: unit(row.fx) != null && unit(row.fy) != null ? { x: unit(row.fx), y: unit(row.fy) } : null,
      };
      out.set(photo.sourceUrl, value);
      if (VISION_CACHE.size > 3000) VISION_CACHE.clear();
      VISION_CACHE.set(visionKey(subject, photo.sourceUrl), { at: clock.now(), value });
    });
    return { verdicts: out, cost, called: true };
  } catch {
    return { verdicts: out, cost: 0, called: false };
  }
}

// ─── 6. Score ──────────────────────────────────────────────────────────────
// 0-1. Weights: subject 0.35, resolution 0.2, visibility 0.15, quality 0.1,
// kind 0.1, recency 0.1. Hard drops: graphics, the wrong person, tiny files.
const KIND_VALUE = {
  person: { action: 1, celebration: 1, portrait: 0.85, reaction: 0.85, group: 0.45, crowd: 0.35, venue: 0.3, object: 0.3, offfield: 0.1, '': 0.6 },
  team: { action: 1, celebration: 1, crowd: 0.85, venue: 0.85, group: 0.8, reaction: 0.75, portrait: 0.6, object: 0.5, offfield: 0.3, '': 0.6 },
};
function scorePhoto(photo, subject, h, v) {
  const isPerson = subject.kind === 'person';
  const short = Math.min(photo.width || 0, photo.height || 0);
  const why = [];
  let drop = '';
  if (v?.graphic || (!v && h.graphic)) drop = 'graphic';
  else if (v && isPerson && v.subject === false) drop = 'not the person';
  else if (!v && isPerson && h.nameHit === 0 && photo.matched !== 'person') drop = 'not about the person';
  else if (!v && isPerson && h.other) drop = 'another person leads the story';
  else if (!v && isPerson && h.kind === 'offfield') drop = 'off-field (family, red carpet)';
  else if (short && short < 400) drop = 'too small';
  else if (v && v.quality <= 1) drop = 'blurry or murky';
  const subjectScore = v ? (v.subject ? 1 : 0) : h.nameHit === 2 ? 0.8 : h.nameHit === 1 ? 0.65 : isPerson ? 0.25 : 0.5;
  const resolution = !short ? 0.45 : short >= 1080 ? 1 : short >= 1000 ? 0.95 : short >= 900 ? 0.85 : short >= 720 ? 0.65 : short >= 540 ? 0.4 : 0.15;
  const visibility = v ? (isPerson ? (v.alone ? 0.5 : 0.1) + (v.face ? 0.5 : 0.15) : 0.8) : h.group ? (isPerson ? 0.3 : 0.7) : 0.6;
  const quality = v ? (v.quality - 1) / 4 : 0.55;
  const kind = (isPerson ? KIND_VALUE.person : KIND_VALUE.team)[v?.kind || h.kind || ''] ?? 0.6;
  const age = h.age;
  const recency = age == null ? 0.55 : age <= 120 ? 1 : age <= 365 ? 0.75 : age <= 730 ? 0.5 : 0.3;
  const score = Math.min(1, 0.35 * subjectScore + 0.2 * resolution + 0.15 * visibility + 0.1 * quality + 0.1 * kind + 0.1 * recency + (h.teamHit ? 0.04 : 0));
  if (short >= 1080) why.push('sharp at 1080');
  if (v?.face) why.push('face visible');
  if (h.group && !v?.alone) why.push('group');
  return {
    score: Number(score.toFixed(3)), drop,
    parts: { subject: subjectScore, resolution, visibility, quality: Number(quality.toFixed(2)), kind, recency },
    why,
  };
}

// Greedy pick for variety: the best photo first; each next one loses points
// for repeating a kind or an article already picked.
function diversify(photos, count) {
  const left = [...photos];
  const out = [];
  while (out.length < count && left.length) {
    let bestIndex = 0;
    let best = -Infinity;
    left.forEach((photo, index) => {
      const sameKind = out.filter(p => p.kind && p.kind === photo.kind).length;
      const sameArticle = out.filter(p => p.articleUrl && p.articleUrl === photo.articleUrl).length;
      const value = photo.score - 0.12 * sameKind - 0.06 * sameArticle;
      if (value > best) { best = value; bestIndex = index; }
    });
    out.push(left.splice(bestIndex, 1)[0]);
  }
  return out;
}

// Rank one subject's pool: probe sizes, free signals, the right-person check
// (_photo-verify.js: caption / headline / file evidence, then one vision call),
// and score. gen5: a person's photo is kept only when something says it is
// them and nothing says it is someone else (an opponent, a reporter, a
// namesake on another team); a team's or league's only when the caption ties
// the person in it to that team / league.
async function rankFor(subject, pool, deps, ctx, { allowVision = true } = {}) {
  const isPerson = subject.kind === 'person';
  const hs = new Map(pool.map(p => [p, heuristics(p, subject)]));
  const evs = new Map(pool.map(p => [p, isPerson ? VERIFY.evidence(p, subject) : VERIFY.teamEvidence(p, subject)]));
  // The person's team: the brief's team the captions agree on (else the captions' own vote).
  let facts = { team: subject.team || '', briefTeams: subject.teams || [], opponents: subject.opponents || [] };
  if (isPerson) {
    pool.forEach(p => { p._ev = evs.get(p); });
    const cons = VERIFY.consensusTeam(pool, subject);
    pool.forEach(p => { delete p._ev; });
    const team = cons.team || subject.team || '';
    const briefTeams = (subject.teams || []).filter(Boolean);
    const opponents = [...new Set([...(subject.opponents || []), ...(cons.fromBrief ? briefTeams.filter(t => !VERIFY.sameTeam(t, team)) : [])])];
    facts = { team, briefTeams, opponents };
  }
  const subjectFacts = { ...subject, team: facts.team || subject.team || '', opponents: facts.opponents, teamColors: subject.teamColors || teamColorsOf(facts.team || subject.team || subject.full || subject.name) };
  const free = new Map(pool.map(p => [p, VERIFY.decide(p, subject, evs.get(p), null, facts)]));
  const textOk = p => !free.get(p).drop;
  // Sizes for the most promising photos only (the CDN is slow on cold files).
  const freeScore = p => scorePhoto(p, subject, hs.get(p), null);
  const order = pool.filter(textOk).map(p => ({ p, s: freeScore(p), v: free.get(p).verified }))
    .sort((a, b) => (a.s.drop ? 1 : 0) - (b.s.drop ? 1 : 0) || (b.v - a.v) || b.s.score - a.s.score).map(x => x.p);
  const probing = probeSizes(order.slice(0, 12), deps);
  let verdicts = new Map();
  let cost = 0;
  let called = false;
  if (allowVision && order.length && (deps.verify || deps.vision)) {
    const shown = order.filter(p => !hs.get(p).graphic);
    if (deps.verify) {
      const res = await deps.verify(subjectFacts, shown, { track: { email: ctx.email, token: ctx.token, runId: ctx.runId }, stemOf: p => photoStem(p.sourceUrl), max: isPerson ? LIMITS.visionPhotos : LIMITS.visionPhotosTeam });
      verdicts = new Map([...res.verdicts.entries()]);
      cost = res.cost || 0;
      called = Boolean(res.called);
    } else {
      // Older callers inject vision({ subject, photos }) rows (subject / alone / face / kind / fx, fy).
      const res = await visionVerdicts(subject, shown, deps, ctx);
      res.verdicts.forEach((v, url) => verdicts.set(photoStem(url), { match: v.subject === false ? 'no' : 'unsure', evidence: 'older check', people: v.alone ? 1 : 3, main: v.alone, role: '', kind: v.kind, focus: v.focal ? { x: Math.max(0, v.focal.x - 0.2), y: Math.max(0, v.focal.y - 0.2), w: 0.4, h: 0.6, fx: v.focal.x, fy: v.focal.y } : null, cutout: v.cutout, quality: v.quality, graphic: v.graphic, face: v.face, legacy: true }));
      cost = res.cost;
      called = res.called;
    }
  }
  await probing;
  const ranked = [];
  const dropped = [];
  pool.forEach(photo => {
    const h = hs.get(photo);
    const ev = evs.get(photo);
    const v = verdicts.get(photoStem(photo.sourceUrl)) || null;
    const d = v ? VERIFY.decide(photo, subject, ev, v, facts) : free.get(photo);
    // The legacy rows say nothing about who it is: text evidence still decides.
    if (v?.legacy && v.match !== 'no' && !d.drop) { d.verified = free.get(photo).verified; d.verifiedBy = free.get(photo).verifiedBy; }
    const legacyV = v ? { subject: v.match !== 'no', alone: v.legacy ? v.main : v.main, face: v.legacy ? v.face : v.main, quality: v.quality, kind: v.kind, graphic: v.graphic, cutout: v.cutout } : null;
    const s = scorePhoto(photo, subject, h, legacyV);
    let drop = d.drop || s.drop;
    // gen5: never a guess. A person's (or team's) photo needs positive evidence.
    if (!drop && !d.verified) drop = d.why || 'not verified';
    if (drop) { dropped.push({ sourceUrl: photo.sourceUrl, why: drop }); return; }
    // A team photo with a player the caption names is a player photo, not a venue.
    const kind = d.kind || (v?.kind) || h.kind || (isPerson ? 'portrait' : ev.leadName ? 'action' : 'venue');
    const main = isPerson ? d.main : true;
    const focus = d.focus || null;
    // focal = the head: the vision check's head point when it gave one (cached
    // verdicts from before it did have none), else the face box's centre, else
    // estimated from the box top. gen-photo: never from the box top of an
    // arms-up photo (overhead: the top is the trophy, not the head).
    const faceBox = d.faceBox || v?.faceBox || null;
    const overhead = Boolean(d.overhead || v?.overhead);
    const head = d.head || v?.head || (faceBox ? { x: Number((faceBox.x + faceBox.w / 2).toFixed(4)), y: Number((faceBox.y + faceBox.h / 2).toFixed(4)) } : null);
    const record = {
      ...photo,
      kind,
      focal: head ? { x: head.x, y: head.y } : focus && !overhead ? { x: focus.fx ?? Number((focus.x + focus.w / 2).toFixed(3)), y: focus.fy ?? Number((focus.y + Math.min(focus.h, 0.5) / 3).toFixed(3)) } : null,
      focus: focus ? { x: focus.x, y: focus.y, w: focus.w, h: focus.h } : null,
      ...(faceBox ? { faceBox } : {}),
      ...(overhead ? { overhead: true } : {}),
      face: v ? Boolean(v.legacy ? v.face : v.main) : null,
      alone: main,
      main,
      verified: true,
      verifiedBy: d.verifiedBy,
      // gen-photo: the text that names them (caption / title / file), '' when only vision did.
      namedBy: ev.lead === 'subject' ? ev.named || '' : '',
      otherTeam: d.otherTeam || '',
      checked: Boolean(v),
      nameHit: h.nameHit,
      cutoutOk: isPerson && main && (v ? (v.legacy ? v.cutout && v.main : d.cutoutOk) : ['action', 'portrait', 'celebration', 'reaction', ''].includes(h.kind) && !h.group)
        && !['crowd', 'venue', 'object', 'group', 'offfield'].includes(kind) && (Math.min(photo.width || 0, photo.height || 0) >= 600 || !photo.width),
      // Main subject, on-field, the brief's team first: then the usual score.
      score: Number((s.score + (main ? 0.08 : -0.12) + (kind === 'offfield' ? -0.15 : 0) + (d.otherTeam ? -0.1 : 0) + (d.verifiedBy === 'vision' || d.verifiedBy === 'caption' ? 0.04 : 0)).toFixed(3)),
      quality: s.parts,
      why: [...s.why, `verified by ${d.verifiedBy}`],
    };
    ranked.push(record);
  });
  ranked.sort((a, b) => b.score - a.score);
  // A group shot (someone else in the frame) only when the person has fewer than 2 photos of their own.
  if (isPerson && ranked.filter(p => p.main).length >= 2) {
    for (let i = ranked.length - 1; i >= 0; i -= 1) if (!ranked[i].main) dropped.push({ sourceUrl: ranked.splice(i, 1)[0].sourceUrl, why: 'someone else shares the frame' });
  }
  return { ranked, dropped, cost, vision: called, team: facts.team, opponents: facts.opponents };
}
function teamColorsOf(name) {
  const entry = name ? libraryTeam(name) : null;
  return entry?.colors || [];
}

// ─── 7. Logos ──────────────────────────────────────────────────────────────
function logosFor(read = {}) {
  let LOGOS = null;
  try { LOGOS = require('../../logo-library.js'); } catch { LOGOS = null; }
  const out = [];
  const add = (url, team, league) => { if (url && !out.some(l => l.url === url)) out.push({ url, team: team || '', league: league || '' }); };
  (read.teams || []).forEach(t => {
    if (!t.logo) return;
    const entry = LOGOS?.get?.(t.id);
    add(t.logo, t.kind === 'league' ? '' : (t.full || t.name), t.kind === 'league' ? t.name : String(entry?.league || '').toUpperCase());
  });
  if (LOGOS && read.sport) {
    // The sport's league mark (NFL, NBA, MLB, NCAA...); never a generic sport icon.
    const leagueId = LOGOS.leagueForSport?.(read.sport);
    const mark = leagueId && (LOGOS.get(`league-${leagueId}`) || LOGOS.search(read.sport, { limit: 3 }).find(e => e.kind === 'league'));
    if (mark) add(mark.file || mark.url, '', String(read.sport).toUpperCase());
  }
  return out;
}

// ─── 8. Cut-out store (deterministic, shared by every server) ──────────────
function cutoutPath(sourceUrl) {
  return `gen-assets/cutouts/${crypto.createHash('sha256').update(`v1|${photoStem(sourceUrl)}|${String(sourceUrl)}`).digest('hex').slice(0, 40)}.png`;
}

// ─── 9. Everything for one run ─────────────────────────────────────────────
// read: the composer's readCreative output (people, teams, sport, stories, brief).
// ctx: { email, token, runId, gated, deps: { agency, media, articles, tags, probe, vision, allowed, storageHas, publicUrl, gate } }
// Returns {
//   photos:    [contract photo]  every kept photo, best first per subject, no repeats
//   bySubject: { name: [photo] }  for the art director (same records, plus src)
//   cutouts:   [contract cut-out] already made (storage), keyed by fromPhoto
//   cutoutPlan:[{ fromPhoto, sourceUrl, person, path }] the browser makes these (cap 3)
//   headshots: [{ url, person, team, focal }]
//   logos:     [{ url, team, league }]
//   subjects, dropped, cost, stats }
async function prepareImagery(read = {}, ctx = {}, deps = {}) {
  const started = clock.now();
  const { heroes, extras, dropped: droppedNames } = await subjectsFor(read, deps);
  // gen5: the brief's teams and other people, for the right-person check.
  const briefTeams = (read.teams || []).filter(t => t.kind === 'team').map(t => t.full || t.name).slice(0, 4);
  [...heroes, ...extras].forEach(s => { if (s.kind === 'person') { s.teams = briefTeams; s.others = [...heroes, ...extras].filter(o => o.kind === 'person' && o.name !== s.name).map(o => o.name).slice(0, 6); } });
  let cost = 0;
  const gateOpen = await (async () => {
    if (!deps.verify && !deps.vision) return false;
    if (ctx.gated || !deps.gate) return true;
    try { return !(await deps.gate(ctx, 'generate-photo-pick')); } catch { return false; }
  })();

  // Gather in parallel; assign each photo to the first subject that finds it.
  const pools = await Promise.all(heroes.map(s => gatherPhotos(s, deps).catch(() => [])));
  const extraPools = await Promise.all(extras.map(s => gatherPhotos(s, deps, { light: true }).catch(() => [])));
  const seen = new Set();
  const take = list => dedupe(list).filter(p => { const k = photoStem(p.sourceUrl); if (seen.has(k)) return false; seen.add(k); return true; });
  // People first (their photos are the most specific), then teams / events.
  const order = heroes.map((s, i) => i).sort((a, b) => (heroes[a].kind === 'person' ? 0 : 1) - (heroes[b].kind === 'person' ? 0 : 1) || a - b);
  const owned = new Array(heroes.length);
  order.forEach(i => { owned[i] = take(pools[i]).slice(0, LIMITS.pool); });
  const extraOwned = extraPools.map(list => take(list).slice(0, 6));

  const bySubject = {};
  const report = [];
  const visionOrder = heroes.map((h, i) => i).sort((x, y) => (heroes[x].kind === 'person' ? 0 : 1) - (heroes[y].kind === 'person' ? 0 : 1) || x - y);
  const rankedLists = await Promise.all(heroes.map(async (subject, i) => {
    // People first (wrong-person risk), then teams / venues, within the per-run cap.
    const allowVision = gateOpen && visionOrder.indexOf(i) < LIMITS.visionPerRun;
    const res = await rankFor(subject, owned[i], deps, ctx, { allowVision });
    cost += res.cost;
    return res;
  }));
  heroes.forEach((subject, i) => {
    const res = rankedLists[i];
    const picked = diversify(res.ranked, LIMITS.perSubject).map(p => ({ ...p, src: p.url, person: subject.kind === 'person' ? subject.name : undefined, team: subject.kind === 'person' ? (subject.team || undefined) : subject.name, subjectKind: subject.kind }));
    bySubject[subject.name] = picked;
    report.push({ subject: subject.name, kind: subject.kind, found: owned[i].length, kept: picked.length, dropped: res.dropped, vision: res.vision });
  });
  const extraRanked = await Promise.all(extras.map((subject, i) => rankFor(subject, extraOwned[i], deps, ctx, { allowVision: false })));

  // Contract photo list: subjects in order, best first.
  const photos = heroes.flatMap(s => bySubject[s.name]).map(p => contractPhoto(p));

  // Headshots: per person, the photo that shows the face best (vision face,
  // else a portrait / reaction / action with the name in the caption).
  const headshots = [];
  const faceScore = p => (p.face ? 1 : 0) + (p.alone ? 0.4 : 0) + (p.kind === 'portrait' ? 0.3 : p.kind === 'reaction' || p.kind === 'celebration' ? 0.2 : 0) + p.score;
  heroes.filter(s => s.kind === 'person').forEach(s => {
    const best = [...bySubject[s.name]].sort((a, b) => faceScore(b) - faceScore(a))[0];
    if (best) headshots.push({ url: best.url, person: s.name, team: s.team || undefined, focal: best.focal || undefined, fromPhoto: best.url });
  });
  extras.forEach((s, i) => {
    const best = extraRanked[i].ranked.sort((a, b) => faceScore(b) - faceScore(a))[0];
    if (best) headshots.push({ url: best.url, person: s.name, team: s.team || undefined, focal: best.focal || undefined, fromPhoto: best.url });
  });

  // Cut-outs: hero people's best cut-out-able photos (at most 2 each, 3 in all).
  const cutoutPlan = [];
  heroes.filter(s => s.kind === 'person').forEach((s, rank) => {
    const each = rank === 0 ? 2 : 1;
    bySubject[s.name].filter(p => p.cutoutOk).slice(0, each).forEach(p => {
      if (cutoutPlan.length < LIMITS.cutoutsPerRun) cutoutPlan.push({ fromPhoto: p.url, sourceUrl: p.sourceUrl, person: s.name, path: cutoutPath(p.sourceUrl), width: p.width, height: p.height });
    });
  });
  // Already made by anyone: $0.
  const cutouts = [];
  if (deps.storageHas) {
    await Promise.all(cutoutPlan.map(async item => {
      try {
        const url = await deps.storageHas(item.path);
        if (url) { item.done = true; cutouts.push({ url, width: item.width || null, height: item.height || null, person: item.person, fromPhoto: item.fromPhoto }); }
      } catch { /* make it in the browser */ }
    }));
  }
  const stats = {
    subjects: heroes.length, extras: extras.length, photos: photos.length,
    sharp: photos.filter(p => Math.min(p.width || 0, p.height || 0) >= 1080).length,
    checked: heroes.reduce((n, s) => n + bySubject[s.name].filter(p => p.checked).length, 0),
    cutoutsReady: cutouts.length, cutoutsPending: cutoutPlan.filter(c => !c.done).length,
    visionCalls: rankedLists.filter(r => r.vision).length, ms: clock.now() - started,
  };
  return {
    ok: true, photos, bySubject, cutouts, cutoutPlan: cutoutPlan.filter(c => !c.done), headshots, logos: logosFor(read),
    subjects: heroes, extras: extras.map(e => e.name), dropped: droppedNames, report, cost: Number(cost.toFixed(5)), stats,
  };
}

// ─── 10. One subject (the asset service's findPhotos) ──────────────────────
// What the composer calls per person / team. args: { person, team, sport,
// query, count, exclude }. The subject is cleaned first: a place or a stray
// word ("Europe", "Sunday", "North.") returns no photos; a first name or an
// ALL-CAPS name is resolved through ES tags ("Bryson" -> "Bryson DeChambeau").
// Returns { ok, photos, cutouts, headshots, logos, cutoutPlan, subject, ranked, cost }.
async function findSubjectPhotos(args = {}, ctx = {}, deps = {}) {
  const count = Math.max(1, Math.min(12, Number(args.count) || 6));
  const exclude = (Array.isArray(args.exclude) ? args.exclude : []).map(String).slice(0, 50);
  const teamName = clean(args.team).slice(0, 80);
  // gen5 facts from the brief: its teams, the opponents, the other people named.
  const list = value => (Array.isArray(value) ? value : []).map(v => clean(v).slice(0, 80)).filter(Boolean).slice(0, 6);
  const facts = { teams: list(args.teams), opponents: list(args.opponents), others: list(args.others) };
  let subject = null;
  let why = '';
  if (clean(args.person)) {
    const raw = clean(args.person).slice(0, 80);
    // "Warriors' Steph Curry": the team before the possessive is the team.
    const poss = splitPossessive(raw);
    if (poss.team && !facts.teams.length) facts.teams = [poss.team];
    const shouted = raw === raw.toUpperCase() && /[A-Z]{3}/.test(raw) && !ALIAS.canonical(raw);
    let name = shouted ? '' : (ALIAS.canonical(poss.name) || cleanName(raw));
    let kind = shouted ? 'person' : classifyName(name);
    if (kind === 'person') {
      // gen-photo: every person by their canonical full name (alias table, else the ES tag).
      const r = await resolveName(name, deps);
      if (r) name = r;
    }
    if (shouted) {
      const r = await resolveShouted(raw, deps);
      if (r.name || r.guess) { name = r.name || r.guess; kind = 'person'; } else { kind = ''; why = 'shouted words that are not a known ES name'; }
    } else if (kind === 'short') {
      const r = await resolveName(name, deps);
      if (r) { name = r; kind = 'person'; } else { kind = ''; why = 'single word that is not a known ES name'; }
    }
    if (kind === 'person') subject = { name, kind: 'person', team: teamName || poss.team, written: raw !== name ? raw : '', ...facts, others: facts.others.filter(o => o.toLowerCase() !== name.toLowerCase()) };
    else if (kind === 'team' || kind === 'league' || kind === 'venue') subject = { name, kind };
    else why = why || (kind ? `a ${kind}, not a person` : 'not a name');
  } else if (teamName) {
    const entry = libraryTeam(teamName);
    const kind = classifyName(teamName);
    subject = { name: teamName, kind: kind === 'league' || entry?.kind === 'league' || /\b(?:tour|league|golf)\b/i.test(teamName) ? 'league' : kind === 'venue' ? 'venue' : 'team', full: entry?.name && entry.name !== teamName ? entry.name : '', short: entry?.short && entry.short !== teamName ? entry.short : '', ...facts };
  } else if (clean(args.query)) {
    subject = { name: clean(args.query).slice(0, 80), kind: 'event' };
  }
  const logos = logosFor({ sport: args.sport, teams: teamName ? [teamEntryFor(teamName)].filter(Boolean) : [] });
  if (!subject) return { ok: true, photos: [], cutouts: [], headshots: [], logos, cutoutPlan: [], subject: null, dropped: why, ranked: false, cost: 0 };

  let gateOpen = Boolean(deps.verify || deps.vision);
  if (gateOpen && !ctx.gated && deps.gate) {
    try { gateOpen = !(await deps.gate(ctx, 'generate-photo-pick')); } catch { gateOpen = false; }
  }
  const gathered = dedupe(await gatherPhotos(subject, deps).catch(() => []), exclude).slice(0, LIMITS.pool);
  const res = await rankFor(subject, gathered, deps, ctx, { allowVision: gateOpen });
  const picked = diversify(res.ranked, count);
  const isPerson = subject.kind === 'person';
  const photos = picked.map(p => ({
    id: p.id, url: p.url, src: p.url, sourceUrl: p.sourceUrl, title: p.title, caption: p.caption, credit: p.credit, articleUrl: p.articleUrl, date: p.date,
    width: p.width || null, height: p.height || null,
    ...(isPerson ? { person: subject.name } : { team: subject.name }),
    kind: contractKind(p.kind), detail: p.kind, shot: p.kind, ...(p.focal ? { focal: p.focal } : {}), ...(p.focus ? { focus: p.focus } : {}),
    ...(p.faceBox ? { faceBox: p.faceBox } : {}), ...(p.overhead ? { overhead: true } : {}),
    score: p.score, source: p.source, matched: p.matched, rights: p.rights,
    face: p.face, alone: p.alone, main: Boolean(p.main), checked: p.checked, cutoutOk: Boolean(p.cutoutOk), quality: p.quality,
    verified: Boolean(p.verified), verifiedBy: p.verifiedBy || '', namedBy: p.namedBy || '', ...(p.otherTeam ? { otherTeam: p.otherTeam } : {}),
  }));
  // Cut-outs: this subject's best solo photos; already stored ones come back now ($0).
  const plan = isPerson ? picked.filter(p => p.cutoutOk).slice(0, 2).map(p => ({ fromPhoto: p.url, sourceUrl: p.sourceUrl, person: subject.name, path: cutoutPath(p.sourceUrl), width: p.width, height: p.height })) : [];
  const cutouts = [];
  if (deps.storageHas) {
    await Promise.all(plan.map(async item => {
      try {
        const url = await deps.storageHas(item.path);
        if (url) { item.done = true; cutouts.push({ url, width: item.width || null, height: item.height || null, person: item.person, fromPhoto: item.fromPhoto }); }
      } catch { /* the browser makes it */ }
    }));
  }
  const faceScore = p => (p.face ? 1 : 0) + (p.alone ? 0.4 : 0) + (p.kind === 'portrait' ? 0.3 : p.kind === 'reaction' || p.kind === 'celebration' ? 0.2 : 0) + p.score;
  const best = isPerson ? [...picked].sort((a, b) => faceScore(b) - faceScore(a))[0] : null;
  const headshots = best ? [{ url: best.url, person: subject.name, ...(teamName ? { team: teamName } : {}), ...(best.focal ? { focal: best.focal } : {}), fromPhoto: best.url }] : [];
  return {
    ok: true, photos, cutouts, headshots, logos, cutoutPlan: plan.filter(c => !c.done).map(({ done, ...c }) => c),
    subject: { name: subject.name, kind: subject.kind, ...(res.team ? { team: res.team } : {}), ...(res.opponents?.length ? { opponents: res.opponents } : {}) }, dropped: res.dropped, ranked: res.vision, cost: Number((res.cost || 0).toFixed(5)),
  };
}
const contractKind = kind => (['action', 'portrait', 'crowd', 'venue', 'object'].includes(kind) ? kind : kind === 'celebration' || kind === 'reaction' ? 'action' : kind === 'group' ? 'crowd' : 'portrait');
// A read.teams-like entry for a team name (logo, league) from the logo library.
function teamEntryFor(name) {
  const entry = libraryTeam(name);
  if (!entry) return null;
  return { name: entry.short || name, full: entry.name, kind: entry.kind === 'league' ? 'league' : 'team', logo: entry.file || entry.url || '', id: entry.id };
}

function contractPhoto(p) {
  return {
    url: p.url, width: p.width || null, height: p.height || null,
    ...(p.person ? { person: p.person } : {}), ...(p.team ? { team: p.team } : {}),
    kind: contractKind(p.kind),
    ...(p.focal ? { focal: p.focal } : {}),
    score: p.score, source: p.source, rights: p.rights,
    sourceUrl: p.sourceUrl, title: p.title, caption: p.caption, credit: p.credit, date: p.date, cutoutOk: Boolean(p.cutoutOk), face: p.face, checked: p.checked,
    verified: Boolean(p.verified), verifiedBy: p.verifiedBy || '', main: Boolean(p.main), shot: p.kind || '', ...(p.focus ? { focus: p.focus } : {}),
    ...(p.faceBox ? { faceBox: p.faceBox } : {}), ...(p.overhead ? { overhead: true } : {}),
  };
}

// The contract fields for one design: its subject's photos first (the chosen
// one leading), then the rest of the set's subjects; its cut-outs; headshots;
// logos. Never a photo another design in the set already uses (exclude).
function inputImagery(imagery, { person = '', team = '', main = '', exclude = [] } = {}) {
  if (!imagery?.ok) return {};
  const used = new Set((exclude || []).map(photoStem));
  const mainStem = main ? photoStem(decodeProxy(main)) : '';
  const own = (imagery.bySubject?.[person] || imagery.bySubject?.[team] || []);
  const rest = Object.entries(imagery.bySubject || {}).filter(([name]) => name !== person && name !== team).flatMap(([, list]) => list);
  const list = [...own, ...rest].filter(p => photoStem(p.sourceUrl) === mainStem || !used.has(photoStem(p.sourceUrl)));
  list.sort((a, b) => (photoStem(b.sourceUrl) === mainStem) - (photoStem(a.sourceUrl) === mainStem));
  const photos = list.slice(0, 8).map(p => ({ ...contractPhoto(p), src: p.url }));
  const cutouts = (imagery.cutouts || []).filter(c => !person || c.person === person).map(c => ({ ...c, src: c.url }));
  return { photos, cutouts, headshots: imagery.headshots || [], logos: (imagery.logos || []).map(l => ({ ...l, src: l.url, name: l.team || l.league })) };
}
function decodeProxy(url) {
  const m = String(url || '').match(/[?&]image=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : String(url || '');
}

module.exports = {
  prepareImagery, findSubjectPhotos, inputImagery, resolveName, esTagFetch, subjectsFor, gatherPhotos, probeSizes, rankFor, scorePhoto, heuristics, logosFor, cutoutPath, contractPhoto, diversify,
  LIMITS, PHOTO_RIGHTS,
  _test: { fullRes, cleanName, splitPossessive, classifyName, resolveName, photoStem, fileWords, sizeFromUrl, originalOf, headerSize, kindHint, groupHint, mentions, dedupe, decodeProxy, visionPrompt, defaultVision, TAG_CACHE, SIZE_CACHE, VISION_CACHE, clock },
};
