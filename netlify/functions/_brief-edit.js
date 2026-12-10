'use strict';
// Edit with AI: the server half (brief-design.js mode 'edit').
//
// POST { mode: 'edit', workspace, brief, design, instruction, history, fromCanvas }
//   design       the design on screen (frameup-brief-edit-core.js shape)
//   instruction  what to change, in plain words
//   history      the edits before this one ([{ instruction, reply }], last 4)
//   fromCanvas   true when the design was not made from a brief here (or the
//                person changed its text since): every word on it is theirs
//
// 1. Local intents first (frameup-brief-edit-core.js localPatch): bigger
//    headline, darker, team colours, text to the top, another photo... no AI, $0.
// 2. Otherwise ONE aiCall (feature 'brief-design-edit', the FrameUp context
//    pack + the workspace's template shapes and limits): the fast tier
//    (Sonnet 5.5) for small edits, the reason tier (Opus 5.5) for structural
//    ones (another template, a carousel, new content). It returns a patch.
// 3. Never trusts the model: unknown ops are dropped; text ops only when the
//    person asked to change or add words (copyMode); every text / template /
//    slide op goes through brief-design.js checkOption (the template's limits,
//    ES links, quotes, the brand checker: no invented numbers) and the copy
//    rule (copyCheck: the person's words word for word); photo queries go to
//    the ES Image Pool (findPhotos, right-person check). What fails gets ONE
//    repair turn with the exact reasons; what still fails is dropped and the
//    reply says so plainly. A count the template can't hold ("add the 4th
//    stat" on Player Stats) is offered on the template that can (offer).
//
// Cost: local edits $0; fast ~ $0.004-0.008; reason ~ $0.015-0.03 (+ a
// repair when one is needed). Logged as feature "brief-design-edit".
const EDIT = require('../../frameup-brief-edit-core.js');
const CORE = require('../../frameup-brief-core.js');
const RULES = require('../../frameup-rules.js');
const GEN = require('./es-generate.js').briefKit;
const INTENT = require('./_brief-intent.js');

let KIT = [];
try { KIT = require('../../brand-kit.js'); } catch (error) { KIT = []; }
const TEAMS = (Array.isArray(KIT) ? KIT : []).filter(e => e && e.team && e.sport && !/^(?:neutral|tennis|golf)$/i.test(e.sport)).map(e => ({ sport: e.sport, team: e.team }));

// Inside brief-design's 60 s function (vercel.json maxDuration 60).
const EDIT_LIMITS = { fastMs: 9000, reasonMs: 18000, slidesMs: 24000, repairMs: 8000, factsMs: 2500, photoMs: 7000, photoFastMs: 4500, doneBy: 40000 };
const EDIT_TOKENS = { fast: 700, reason: 1400, slides: 2400, big: 3200 };
const clock = { now: () => Date.now() };
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const cut = (value, max) => clean(value).slice(0, max);
const timebox = (promise, ms, fallback) => {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback).finally(() => clearTimeout(timer)),
    new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]);
};

// A count the template can't hold, offered on one that can.
const FALLBACKS = Object.freeze({
  'stats-single-ent': { to: 'player-stat-line', convert: f => {
    const name = clean(f.headline).split(' ');
    return { firstName: name[0] || '', lastName: name.slice(1).join(' ') || name[0] || '', opponent: '', stats: (f.stats || []).map(s => ({ value: clean(s?.value), label: clean(s?.label) })) };
  } },
  quote: { to: 'long-quote', convert: f => ({ text: (f.lines || []).map(clean).join(' ') }) },
  'player-stat-line': { to: 'stats-single-ent', convert: f => ({ headline: [f.firstName, f.lastName].map(clean).filter(Boolean).join(' '), stats: (f.stats || []).slice(0, 3).map(s => ({ value: clean(s?.value), label: clean(s?.label).slice(0, 8) })) }) },
});

// ─── The design the page sent ──────────────────────────────────────────────
function cleanDesign(workspace, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const template = cut(raw.template, 40);
  const own = CORE.templateOf(workspace, template);
  if (!own) return null;
  const json = value => { try { return JSON.parse(JSON.stringify(value ?? null)); } catch (error) { return null; } };
  const fields = raw.fields && typeof raw.fields === 'object' && !Array.isArray(raw.fields) ? json(raw.fields) : {};
  if (JSON.stringify(fields).length > 12000) return null;
  return {
    workspace, template, label: own.label,
    fields,
    lines: (Array.isArray(raw.lines) ? raw.lines : []).slice(0, 40).map(line => cut(line, 240)),
    listicle: raw.listicle && typeof raw.listicle === 'object' ? json(raw.listicle) : null,
    layout: CORE.pickLayout(workspace, template, raw.layout, 0),
    sport: cut(raw.sport, 24), team: cut(raw.team, 48),
    subject: cut(raw.subject, 60),
    palette: Number.isInteger(raw.palette) ? raw.palette : null,
    style: raw.style && typeof raw.style === 'object' ? { position: EDIT.POSITIONS.includes(raw.style.position) ? raw.style.position : undefined } : {},
    photo: raw.photo && typeof raw.photo === 'object' ? { title: cut(raw.photo.title, 120), sourceUrl: /^https:\/\//.test(String(raw.photo.sourceUrl || '')) ? String(raw.photo.sourceUrl).slice(0, 500) : '' } : null,
    tweets: Array.isArray(raw.tweets) ? raw.tweets.slice(0, 3).map(t => ({ text: cut(t?.text, 600) })) : [],
    slide: Number.isInteger(raw.slide) ? raw.slide : 0,
  };
}

// ─── The prompt ────────────────────────────────────────────────────────────
function systemPrompt(workspace) {
  const values = Object.keys(CORE.templatesFor(workspace));
  return [
    `You are the senior designer at EssentiallySports (ES), editing ONE finished design in the FrameUp ${CORE.WORKSPACES[workspace]} editor. A teammate typed what to change. You never draw pixels: you reply with a patch, a list of JSON ops the editor applies to the design.`,
    '',
    'Ops:',
    '- {"op":"text","fields":{...}}  change ONLY the named fields of the CURRENT template, in its shape (limits are hard limits). Only when the teammate asked to change or add words.',
    '- {"op":"template","template":"<id>","fields":{...every field of that template},"layout":"<layout id>"}  the same story on another template. Its text comes from the design, the brief and the facts; the teammate\'s own words are carried over word for word.',
    '- {"op":"layout","layout":"<id>"}  one of the current template\'s layouts.',
    '- {"op":"palette","pick":"darker|lighter|next|contrast"}  another colour pair of the team\'s brand kit (darker = the darkest background).',
    '- {"op":"team","sport":"NFL","team":"<team>"}  that team\'s colours.',
    '- {"op":"position","at":"top|middle|bottom"}  move the text block (Cover and YouTube pills only).',
    '- {"op":"photo","query":"1-4 words for the ES Image Pool, e.g. celebration, dunk, sideline, press conference"}  a new verified ES photo of the same subject.',
    `- {"op":"slides","count":N,"slides":[{"n":2,"template":"<id>","fields":{...}}, ...]}  make it a carousel of N (2-${CORE.listRules().maxSlides}, Social Media only). On a design WITH ROWS (Ranked List, Rankings Table, Stat Table, Power Rankings Grid) a split divides THOSE rows: a "template" op of the SAME template with the first part for this slide, plus "slides" with the rest, in order, every row once, the same title. On any other design: slide 1 stays this design; write slides 2..N, each its own template picked by its content, from the brief and the facts only.`,
    '',
    'Rules:',
    `- Lists: a Ranked List, Rankings Table or Stat Table slide shows at most ${CORE.listRules().perSlide} entries; more rows go on more slides of the same template. "Split it into 2 slides" / "make it a carousel" / "break it up" on a list never keeps slide 1 full and never adds a slide of another template. A cover or intro slide only when the teammate asks for one by name.`,
    '- Copy: the teammate\'s own words stay word for word. Style, layout, colour, photo and position edits never touch the text: no "text" op for them.',
    '- Facts, names, numbers, scores and quotes come ONLY from the design, the brief or the facts given. Never invent or round a number. If they ask for a stat or fact that is not there, change nothing and say which one is missing.',
    '- When the change is not possible on this template, say so plainly in "reply" and return no ops for it. When another template can do it, add "offer": {"template":"<id>","fields":{...},"why":"max 80 chars"}.',
    '- Smallest patch that does it: 1-3 ops. Keep everything else as it is.',
    ...RULES.VOICE.map(line => `- ${line}`),
    '',
    'Templates (ids, field shapes, limits):',
    CORE.promptTemplates(workspace, values, GEN.TEMPLATES),
    '',
    'Examples:',
    '- "make the subline say UNDEFEATED" on team-record -> {"reply":"The subline now says UNDEFEATED.","ops":[{"op":"text","fields":{"subline":"UNDEFEATED"}}]}',
    '- "add the 4th stat" on stats-single-ent (it holds exactly 3) when the brief has a 4th -> {"reply":"Player Stats holds 3 stats, so the 4th can\'t go on it. Player Stat Line holds up to 7.","ops":[],"offer":{"template":"player-stat-line","fields":{...all four stats...},"why":"Holds all four stats"}}',
    '- "add his rebounds" when no rebounds are in the brief or facts -> {"reply":"I can\'t add rebounds: no rebound number is in your brief.","ops":[]}',
    '- "use a celebration photo" -> {"reply":"Looking for a celebration photo of him.","ops":[{"op":"photo","query":"celebration"}]}',
    '- "split it into 2 slides" on listicle-type-2 with ranks 1-10 -> {"reply":"Split it into 2 slides: ranks 1-5 here, 6-10 on slide 2.","ops":[{"op":"template","template":"listicle-type-2","fields":{"title":"<same title>","rows":[ranks 1-5 as they are]}},{"op":"slides","count":2,"slides":[{"n":2,"template":"listicle-type-2","fields":{"title":"<same title>","rows":[ranks 6-10 as they are]}}]}]}',
    '- "break it up into two posts" on stat-table with 5 players -> {"reply":"Split it into 2 slides: players 1-3 here, 4-5 on slide 2.","ops":[{"op":"template","template":"stat-table","fields":{...players 1-3}},{"op":"slides","count":2,"slides":[{"n":2,"template":"stat-table","fields":{...players 4-5}}]}]}',
    '- WRONG for "split it into 2 slides" on a 10-row list: keeping all 10 rows on slide 1 and adding a Cover about one row as slide 2. That is a new slide nobody asked for.',
    '- "add a cover slide on Klay" on a ranked list -> the list stays as it is; one Cover slide from the brief\'s own words about Klay: {"op":"slides","count":2,"slides":[{"n":2,"template":"cover","fields":{...}}]}',
    'Reply with JSON only: {"reply":"one short sentence: what you changed, or plainly why not","ops":[...],"offer":null}',
  ].join('\n');
}

function copyLine(mode) {
  if (mode === 'edit') return 'The teammate asked to change the words: change only the text they named; keep every other field exactly as it is.';
  if (mode === 'add') return 'The teammate asked to ADD something: every word already on the design stays exactly as it is; add only what they asked for, from the brief or the facts.';
  return 'The teammate did NOT ask to change the words: return no "text" op. A template switch carries every word of the design over as written.';
}

function userPrompt({ design, brief, instruction, mode, facts, history, problems = '' }) {
  return [
    `Design on screen: ${design.label} ("${design.template}"), layout "${design.layout}"${design.team ? `, team ${design.team}` : ''}${design.sport ? ` (${design.sport})` : ''}${design.subject ? `, about ${design.subject}` : ''}${design.photo?.title ? `, photo: ${design.photo.title}` : ''}.`,
    `Current fields: ${JSON.stringify(design.listicle || design.fields).slice(0, 2400)}`,
    brief ? `The brief it was made from: ${brief.slice(0, 1500)}` : 'It was not made from a brief: every word on it is the teammate\'s own.',
    facts?.digest ? `ES facts you may use:\n${facts.digest.slice(0, 3000)}` : '',
    history?.length ? `Edits so far:\n${history.map(h => `- "${cut(h.instruction, 120)}" -> ${cut(h.reply, 160)}`).join('\n')}` : '',
    copyLine(mode),
    problems,
    `Teammate: ${instruction}`,
  ].filter(Boolean).join('\n\n');
}

// ─── Checking ops ──────────────────────────────────────────────────────────
// checkOption is brief-design.js's (limits, links, quotes, brand checker).
function checkCtx(design, brief, facts) {
  const own = CORE.templateOf(design.workspace, design.template) || {};
  // The numbers the design already shows count as facts (a design opened from
  // the canvas has no brief); new numbers must be in the brief or ES facts.
  const already = EDIT.textUnits(design).join('\n');
  return {
    brief: brief || already,
    corpus: [facts?.corpus || '', already, ...(design.tweets || []).map(t => t.text)].join('\n'),
    leads: new Map(), tweets: own.needs || design.tweets?.length ? [{}, {}, {}] : [],
    urls: new Set([...(facts?.urls || []), ...((design.fields?.items || []).map(item => item?.url)), design.fields?.url].filter(Boolean)),
    sport: design.sport, team: design.team, listed: facts?.listed || [],
    // checkOption: the change was asked for, so a verbatim template (Quote of
    // the Day) is not put back to the words read from the brief.
    edit: true,
  };
}

// The brief's own words: its headline, bullets and quotes.
function ownWords(intent) {
  if (!intent) return [];
  return [intent.headline, ...(intent.bullets || []), ...((intent.ask?.quotes || []).map(q => q?.text))].map(clean).filter(Boolean);
}

function intentOf(brief) {
  try { return brief ? INTENT.readIntent(brief, { now: new Date(clock.now()) }) : null; } catch (error) { return null; }
}

// One op -> { op } (checked, with its lines / listicle) or { error }.
function checkOp(op, { design, brief, mode, fromCanvas, ctx, intent, checkOption }) {
  const ws = design.workspace;
  if (op.op === 'text' || op.op === 'template') {
    const template = op.op === 'text' ? design.template : op.template;
    const base = op.op === 'text' ? (design.listicle || design.fields || {}) : {};
    const fields = JSON.parse(JSON.stringify({ ...base, ...(op.fields || {}) }));
    // The person's headline, bullets and quotes from the brief, as written.
    if (ws === 'instagram' && intent && mode !== 'edit' && !INTENT.keepUserText(template, fields, intent)) {
      return { error: `${CORE.labelOf(ws, template)} can't hold the teammate's words as written`, code: 'unfit' };
    }
    const result = checkOption(ws, { template, why: '', layout: op.layout || design.layout, fields }, { ...ctx, leads: new Map() }, 0);
    if (!result.option) return { error: result.errors.join(' | '), code: /exactly|\d+-\d+ (?:stats|rows|pills|lines)|needs \d/.test(result.errors.join(' ')) ? 'count' : 'check', template, fields };
    const after = { ...design, template, fields: result.option.fields, lines: result.option.lines, listicle: result.option.listicle };
    const copy = EDIT.copyCheck({ before: design, after, mode, fromCanvas, own: ownWords(intent), sameTemplate: op.op === 'text' });
    if (!copy.ok) return { error: `the teammate's words must stay word for word; missing: ${copy.missing.slice(0, 3).map(m => `"${m}"`).join(', ')}`, code: 'copy' };
    return {
      op: op.op === 'text'
        ? { op: 'text', fields: result.option.fields, lines: result.option.lines, listicle: result.option.listicle || null }
        : { op: 'template', template, label: result.option.label, fields: result.option.fields, lines: result.option.lines, listicle: result.option.listicle || null, layout: result.option.layout },
      warnings: result.option.warnings || [],
    };
  }
  if (op.op === 'team') {
    const team = EDIT.findTeam(`${op.team}`, TEAMS, op.sport || design.sport) || EDIT.findTeam(`${op.sport} ${op.team}`, TEAMS);
    if (!team) return { error: `"${op.team}" is not a team in the ES brand kit`, code: 'team' };
    return { op: { op: 'team', sport: team.sport, team: team.team } };
  }
  return { op };
}

// A carousel: each later slide checked like a design option.
function checkSlides(op, { design, brief, ctx, intent, checkOption }) {
  const slides = [];
  const errors = [];
  (op.slides || []).forEach((slide, i) => {
    const raw = slide.option || slide;
    const template = cut(raw.template, 40);
    if (!CORE.templateOf(design.workspace, template)) { errors.push(`slide ${i + 2}: unknown template "${template}"`); return; }
    const fields = JSON.parse(JSON.stringify(raw.fields || {}));
    if (intent && !INTENT.keepUserText(template, fields, intent)) { errors.push(`slide ${i + 2}: can't hold the teammate's words`); return; }
    const result = checkOption(design.workspace, { template, why: cut(raw.why, 120), layout: raw.layout, fields }, { ...ctx, leads: new Map() }, i + 1);
    if (!result.option) { errors.push(`slide ${i + 2} (${template}): ${result.errors.join(' | ')}`); return; }
    slides.push({ n: Number(slide.n) || i + 2, option: { ...result.option, source: 'ai', id: `edit-${clock.now().toString(36)}-s${i + 2}`, rank: 0 } });
  });
  return { slides: slides.slice(0, Math.max(1, Math.min(CORE.listRules().maxSlides - 1, (op.count || slides.length + 1) - 1))), errors };
}

// ─── Photos ────────────────────────────────────────────────────────────────
// A photo search fits the main photo, a two-person design's subject side and
// the Multiple Tweets backdrop. A Stat Table / Three-Up has a photo per row /
// panel (picked in the page) -> the reason no search runs, or ''.
// Two-Person Quote / Head-to-Head: the search is for the subject's side only
// (the page puts it on the side naming the subject). An ask for the other
// person's photo, the top / bottom photo, or a design whose subject is on
// neither side is pointed at Swap photo, with no paid search.
const SUFFIX = /^(?:jr|sr|ii|iii|iv|v)$/;
// Accents folded first (frameup-brief-apply.js surname the same): "Ronald Acuña Jr."
// is acuna and "Luka Dončić" doncic, never the fragments "a" / "i".
const foldName = name => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim();
const nameWords = name => foldName(name).split(/\s+/).filter(w => w && !SUFFIX.test(w));
const surnameOf = name => nameWords(name).pop() || '';
function twoSideReply(design, query) {
  const names = [design.fields?.a?.name, design.fields?.b?.name].map(n => String(n || '').trim());
  const where = ['Top', 'Bottom'];
  const menu = k => `Swap photo → ${where[k]}${names[k] ? `: ${names[k]}` : ''}`;
  const end = text => (/[.!?]$/.test(text) ? text : `${text}.`);
  const sideOf = who => names.findIndex(n => n && surnameOf(n) && surnameOf(n) === surnameOf(who));
  const words = nameWords(query);
  const asked = words.includes('top') || words.includes('upper') ? 0 : words.includes('bottom') || words.includes('lower') ? 1 : -1;
  if (asked >= 0) return end(`To change the ${where[asked].toLowerCase()} photo${names[asked] ? ` (${names[asked]})` : ''}, use ${menu(asked)}`);
  const own = design.subject ? sideOf(design.subject) : -1;
  // A surname of 3 letters or more counts as named (a 1-2 letter one would match ordinary words).
  const named = names.findIndex((n, k) => k !== own && n && surnameOf(n).length >= 3 && words.includes(surnameOf(n)));
  if (named >= 0) return end(`To change ${names[named]}'s photo, use ${menu(named)}`);
  if (own < 0) return `${design.label} has a photo per person: use Swap photo → Top or Bottom to change one.`;
  return '';
}
// Two people: the subject's own name is the search's person, not its words
// ("a photo of Allen" on Allen's side searches Josh Allen, no "allen" query).
function subjectlessQuery(workspace, design, query) {
  const text = String(query || '');
  if (CORE.photoKind(workspace, design.template) !== 'two' || !design.subject) return text;
  const own = new Set(nameWords(design.subject));
  return text.split(/\s+/).filter(w => w && !own.has(foldName(w).replace(/\s+/g, ''))).join(' ');
}
function noPhotoReply(workspace, design, query = '') {
  const kind = CORE.photoKind(workspace, design.template);
  if (kind === 'slots') return `${design.label} has a photo per ${design.template === 'stat-table' ? 'row' : 'panel'}: use Swap photo to pick them.`;
  if (kind === 'two') return twoSideReply(design, query);
  return kind ? '' : `${design.label} has no photo.`;
}
async function photoFor(op, design, { findPhotos, track, ms }) {
  const subject = design.subject;
  const exclude = [design.photo?.sourceUrl].filter(Boolean);
  const query = clean(op.query);
  if (!subject && !query && !design.team && !design.sport) return { photos: [], cost: 0 };
  const args = subject ? { person: subject, query, sport: design.sport, team: design.team, teams: design.team ? [design.team] : [], exclude, count: 4, track } : { query: `${query} ${design.team || design.sport || ''}`.trim(), sport: design.sport, exclude, count: 4, track };
  // The caption-only search answers in a few seconds; the vision check may not fit.
  const [checked, captioned] = await Promise.all([
    timebox(findPhotos(args), ms, null),
    timebox(findPhotos(args, { deps: { verify: null, vision: null } }), Math.min(EDIT_LIMITS.photoFastMs, ms), null),
  ]);
  const usable = list => (list?.photos || []).filter(p => p && (p.url || p.src) && p.sourceUrl && p.graphic !== true && !['object', 'graphic', 'text'].includes(String(p.kind || '')) && !exclude.includes(String(p.sourceUrl)));
  const fromChecked = usable(checked).filter(p => p.verified !== false);
  const fromCaption = usable(captioned).filter(p => !subject || p.verified);
  const pool = [...fromChecked, ...fromCaption];
  const cost = (Number(checked?.cost) || 0) + (Number(captioned?.cost) || 0);
  if (!pool.length) return { photos: [], cost };
  const seen = new Set();
  const photos = pool.filter(p => !seen.has(p.sourceUrl) && seen.add(p.sourceUrl)).slice(0, 4)
    .map(p => ({ url: String(p.url || p.src), sourceUrl: String(p.sourceUrl), title: cut(subject ? [subject, query].filter(Boolean).join(', ') : (p.title || query), 120), verified: p.verified === true, ...(subject ? {} : { topic: true }) }));
  return { photos, cost };
}

// Why an AI call failed (not a budget reply or a switched-off feature), for
// the page's plain message: 'ai-timeout' when the model ran out of time
// (AbortSignal.timeout, the gateway's "ran out of time"), else 'ai-upstream'
// (the AI service answered with an error, or nothing usable).
const TIMEOUT_WORDS = /\b(?:TimeoutError|AbortError|timeout|timed?\s*out|ran out of time|aborted)\b/i;
function aiFailure(error) {
  if (error?.code === 'timeout' || TIMEOUT_WORDS.test(`${error?.name || ''} ${error?.message || ''}`)) return 'ai-timeout';
  const attempts = Array.isArray(error?.attempts) ? error.attempts : [];
  return attempts.length && attempts.every(a => TIMEOUT_WORDS.test(String(a?.error || ''))) ? 'ai-timeout' : 'ai-upstream';
}

// ─── Edit ──────────────────────────────────────────────────────────────────
// kit: { aiText, checkOption, findPhotos, gatherFacts, canAi, isBudgetError }
async function edit({ workspace, brief = '', design: rawDesign, instruction, history = [], fromCanvas = false, options = [], current = 0, kit, track = {} }) {
  const started = clock.now();
  const elapsed = () => clock.now() - started;
  const said = cut(instruction, EDIT.MAX_INSTRUCTION);
  if (said.length < 2) return { status: 400, body: { error: 'Type what to change.' } };
  const design = cleanDesign(workspace, rawDesign);
  if (!design) return { status: 400, body: { error: 'Edit with AI works on Design from a brief templates. Pick one of those templates first.' } };
  const mode = EDIT.copyMode(said);
  const turns = (Array.isArray(history) ? history : []).slice(-4).map(h => ({ instruction: cut(h?.instruction, 160), reply: cut(h?.reply, 200) })).filter(h => h.instruction);

  // 1. Local intent: no AI.
  const local = EDIT.localPatch(said, design, { teams: TEAMS, options: (Array.isArray(options) ? options : []).map(o => ({ template: cut(o?.template, 40), label: cut(o?.label, 60) })), current });
  // A photo ask ("a celebration photo", or "another photo" when the page has
  // no other checked one): one ES Image Pool search for the subject, no AI call.
  const photoAsk = local?.ops.find(op => op.op === 'photo' && (op.next || op.query));
  if (photoAsk) {
    const noPhoto = noPhotoReply(workspace, design, photoAsk.query);
    if (noPhoto) return { status: 200, body: { ok: false, reply: noPhoto, ops: [], kind: 'none', engine: 'rules', tier: 'free', costUsd: 0, ms: elapsed() } };
    const query = subjectlessQuery(workspace, design, photoAsk.query);
    const found = await photoFor({ query }, design, { findPhotos: kit.findPhotos, track: { ...track, feature: 'brief-design-photo' }, ms: EDIT_LIMITS.photoMs }).catch(() => ({ photos: [], cost: 0 }));
    const ops = found.photos.length ? [{ op: 'photo', photo: found.photos[0], more: found.photos.slice(1) }] : [];
    const who = design.subject ? ` of ${design.subject}` : '';
    const reply = ops.length ? (query ? `Swapped in a ${query} photo${who} from the ES Image Pool.` : 'Swapped in another checked ES photo.') : `No ES photo${who}${query ? ` matched "${query}"` : ' passed the check'}, so the photo stays as it is.`;
    return { status: 200, body: { ok: ops.length > 0, reply, ops, kind: EDIT.kindOf(ops), engine: 'rules', tier: 'free', costUsd: Number((found.cost || 0).toFixed(5)), ms: elapsed() } };
  }
  if (local) {
    return { status: 200, body: { ok: local.ops.length > 0, reply: local.reply, ops: local.ops, kind: EDIT.kindOf(local.ops), engine: 'rules', ...(local.trim ? { trim: true } : {}), tier: 'free', costUsd: 0, ms: elapsed() } };
  }
  if (!kit.canAi) return { status: 503, body: { error: 'AI edits are paused right now (free mode). Simple ones still work: bigger headline, darker, team colours, text to the top, another photo.', reason: 'free' } };

  // 2. One AI call, the tier by the size of the change.
  // A big design (a 32-team grid, a long table) is a long patch to write:
  // the bigger tier and token budget, or the fast call times out (502).
  const big = JSON.stringify(design?.fields || {}).length > 1500;
  const tier = big ? 'reason' : EDIT.classify(said);
  const facts = tier === 'reason' && brief ? await timebox(kit.gatherFacts(brief), EDIT_LIMITS.factsMs, null) : null;
  const ctx = checkCtx(design, brief, facts);
  const intent = workspace === 'instagram' ? intentOf(brief) : null;
  const wantsSlides = /\bcarousel|slides?\b/i.test(said);
  const maxTokens = Math.max(wantsSlides ? EDIT_TOKENS.slides : EDIT_TOKENS[tier], big ? EDIT_TOKENS.big : 0);
  let cost = 0;
  let model = '';
  const ask = async problems => {
    const reply = await kit.aiText({
      tier, workspace, system: systemPrompt(workspace), json: true,
      messages: [{ role: 'user', content: userPrompt({ design, brief, instruction: said, mode, facts, history: turns, problems }) }],
      effort: tier === 'reason' ? 'medium' : 'low', maxTokens,
      timeoutMs: problems ? Math.min(EDIT_LIMITS.repairMs, EDIT_LIMITS.doneBy - elapsed() - 1500) : (wantsSlides || big ? EDIT_LIMITS.slidesMs : tier === 'reason' ? EDIT_LIMITS.reasonMs : EDIT_LIMITS.fastMs),
      track: { ...track, feature: 'brief-design-edit' },
    });
    cost += Number(reply.cost) || 0;
    model = reply.model || model;
    return GEN.extractJson(reply.text) || {};
  };

  // Checks one reply -> { ops, offer, errors, notes, warnings }.
  const review = async parsed => {
    const { ops: shaped, dropped } = EDIT.normalizeOps(parsed.ops, design, { mode });
    const ops = [];
    const errors = [];
    const notes = [];
    const warnings = [];
    let offer = null;
    for (const op of shaped) {
      if (op.op === 'slides') {
        const res = checkSlides(op, { design, brief, ctx, intent, checkOption: kit.checkOption });
        if (res.slides.length) ops.push({ op: 'slides', count: res.slides.length + 1, slides: res.slides });
        errors.push(...res.errors);
        continue;
      }
      if (op.op === 'photo' && op.query) {
        const noPhoto = noPhotoReply(workspace, design, op.query);
        if (noPhoto) { notes.push(noPhoto); continue; }
        const found = await photoFor({ ...op, query: subjectlessQuery(workspace, design, op.query) }, design, { findPhotos: kit.findPhotos, track: { ...track, feature: 'brief-design-photo' }, ms: Math.max(2500, Math.min(EDIT_LIMITS.photoMs, EDIT_LIMITS.doneBy - elapsed() - 1500)) }).catch(() => ({ photos: [], cost: 0 }));
        cost += found.cost;
        if (found.photos.length) ops.push({ op: 'photo', photo: found.photos[0], more: found.photos.slice(1) });
        else notes.push(`No ES photo${design.subject ? ` of ${design.subject}` : ''} matched "${op.query}", so the photo stays as it is.`);
        continue;
      }
      const res = checkOp(op, { design, brief, mode, fromCanvas, ctx, intent, checkOption: kit.checkOption });
      if (res.op) { ops.push(res.op); warnings.push(...(res.warnings || [])); continue; }
      errors.push(`${op.op}: ${res.error}`);
      // A count this template can't hold: the template that can.
      if (res.code === 'count' && op.op === 'text' && FALLBACKS[design.template] && !offer) {
        const fb = FALLBACKS[design.template];
        const conv = checkOp({ op: 'template', template: fb.to, fields: fb.convert(res.fields || {}) }, { design, brief, mode, fromCanvas, ctx, intent, checkOption: kit.checkOption });
        if (conv.op) offer = { ops: [conv.op], label: `Switch to ${conv.op.label}`, why: `${design.label} can't hold that. ${conv.op.label} can: switch?` };
      }
    }
    if (parsed.offer && typeof parsed.offer === 'object' && !offer) {
      const conv = checkOp({ op: 'template', template: cut(parsed.offer.template, 40), fields: parsed.offer.fields || {} }, { design, brief, mode, fromCanvas, ctx, intent, checkOption: kit.checkOption });
      if (conv.op && conv.op.template !== design.template) offer = { ops: [conv.op], label: `Switch to ${conv.op.label}`, why: cut(parsed.offer.why, 100) || `${conv.op.label} can do it.` };
    }
    // Lists: a split divides the rows (same template, in order, every row
    // once) and no list slide holds more than 5. A patch that breaks it is
    // not applied (the repair turn gets the reason).
    const listProblem = EDIT.splitCheck(said, design, ops);
    if (listProblem) { errors.push(`slides: ${listProblem}`); ops.length = 0; }
    // An op dropped for its shape is only an error when nothing else applied.
    if (!ops.length && dropped.length) errors.push(...dropped.filter(d => !/did not ask/.test(d)));
    if (dropped.some(d => /did not ask/.test(d))) notes.push('Your words stay as they are: ask to change the text if you want it reworded.');
    return { ops, offer, errors, notes, warnings };
  };

  let parsed;
  let result;
  let repaired = false;
  try {
    parsed = await ask('');
    result = await review(parsed);
    // 3. One repair turn for what broke, while there is time.
    if (result.errors.length && !result.offer && elapsed() < EDIT_LIMITS.doneBy - EDIT_LIMITS.repairMs) {
      const again = await ask(`Your last patch broke a rule, so it was not applied:\n${result.errors.slice(0, 4).map(e => `- ${e}`).join('\n')}\nFix the patch (or, if it can't be done, return no ops and say why plainly).`).catch(error => { if (kit.isBudgetError?.(error)) throw error; return null; });
      if (again) {
        const second = await review(again);
        if (second.ops.length || second.offer || !result.ops.length) { parsed = again; result = second; repaired = true; }
      }
    }
  } catch (error) {
    if (kit.isBudgetError?.(error)) return { status: 503, body: { error: "This week's AI budget is used up, so AI edits are paused until it resets. Simple ones still work: bigger headline, darker, team colours, text to the top.", reason: 'budget' } };
    if (error?.code === 'feature-off') return { status: 503, body: { error: error.message, reason: 'feature-off' } };
    console.error('brief-design edit failed:', String(error?.message || error).slice(0, 200));
    const reason = aiFailure(error);
    return { status: 502, body: { error: reason === 'ai-timeout' ? 'The AI took too long on this change, so nothing changed. Try again, or ask for a smaller change.' : 'The AI service didn’t answer, so nothing changed. Try again in a moment.', reason, retryable: true } };
  }
  const applied = result.ops;
  let reply = cut(parsed.reply, 220);
  // A reply about a change that was refused is never shown (the model meant
  // to change something; it did not happen). A reply with no ops is the
  // model saying why not: shown as it is.
  const intended = Array.isArray(parsed.ops) && parsed.ops.length > 0;
  if (!applied.length && result.offer) reply = intended || !reply ? result.offer.why : reply;
  else if (!applied.length && (intended || !reply)) reply = result.errors.length ? 'That change broke a template limit or an ES rule, so nothing changed. Try it another way.' : 'Nothing changed.';
  return {
    status: 200,
    body: {
      ok: applied.length > 0,
      reply,
      ops: applied,
      kind: EDIT.kindOf(applied),
      ...(result.offer ? { offer: result.offer } : {}),
      notes: [...new Set(result.notes)].slice(0, 2),
      warnings: [...new Set(result.warnings)].slice(0, 2),
      engine: 'ai', tier, model, copy: mode,
      ...(repaired ? { repaired: true } : {}),
      ms: elapsed(),
      costUsd: Number(cost.toFixed(5)),
    },
  };
}

module.exports = { edit, aiFailure, ownWords, cleanDesign, systemPrompt, userPrompt, checkOp, checkSlides, photoFor, FALLBACKS, TEAMS, EDIT_LIMITS, EDIT_TOKENS, clock };
