// FrameUp "Edit with AI": the shared, pure part (browser + server).
//
// After Design from a brief has made a design (or on any supported design in
// the editor), the person types what to change ("make the headline bigger",
// "use a celebration photo", "switch to the Chiefs colours", "add the 4th
// stat", "use the table version instead"). One edit = one PATCH: a list of
// ops on the design. The patch never carries pixels and never touches text it
// was not asked to touch.
//
//   design   { workspace, template, label, fields, lines, listicle, layout,
//              sport, team, teamLocked, palette, style: { position }, subject,
//              photo: { url, title, sourceUrl } }  (the brief option shape,
//              plus what an edit can set)
//   patch    { reply, ops: [op, ...], offer? }
//   ops      text      { op: 'text', fields }              copy change (checked fields)
//            reflow    { op: 'reflow', lines }             same words, new line breaks
//            template  { op: 'template', template, fields, lines, listicle, layout }
//            option    { op: 'option', index }            another option of this brief
//            layout    { op: 'layout', layout }
//            palette   { op: 'palette', pick } | { op: 'palette', index }
//                      pick: darker | lighter | next | contrast (the page resolves it)
//            team      { op: 'team', sport, team }        team colours (locked)
//            position  { op: 'position', at }             top | middle | bottom
//            photo     { op: 'photo', next } | { op: 'photo', query } | { op: 'photo', photo }
//            slides    { op: 'slides', count, slides: [{ n, option }] }
//            undo      { op: 'undo' }                     the last AI edit
//
// Copy rule (owner, 2026-11-30): the person's own words stay word for word.
// copyMode(instruction) says what the instruction allows:
//   'edit'  the person asked to change the text ("shorten the headline", "fix the typo")
//   'add'   the person asked to add something ("add the 4th stat"): existing text stays
//   'none'  everything else (style, layout, photo, colours): no text op at all,
//           and a template switch must carry the person's words over whole.
// copyCheck() enforces it on the server AND in the page before anything applies.
// The server also puts the brief's own headline, bullets and quotes back on
// any new template (_brief-intent.js keepUserText) or refuses the template.
//
// Other post types plug in with registerApplier(template, fn): the LAYOUT-AI
// lane's 'ai-layout' scenes can apply their own ops through applyEditPatch()
// without this file knowing their shape.
//
// No AI, no network, no DOM: tested in Node (scripts/test-brief-edit.mjs).
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.document) root.FrameUpBriefEditCore = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, root => {
  'use strict';

  const VERSION = '2026-11-30';
  const core = () => {
    if (root && root.FrameUpBriefCore) return root.FrameUpBriefCore;
    try { return typeof require === 'function' ? require('./frameup-brief-core.js') : null; } catch (error) { return null; }
  };

  const OPS = Object.freeze(['text', 'reflow', 'template', 'option', 'layout', 'palette', 'team', 'position', 'photo', 'slides', 'undo']);
  const PICKS = Object.freeze(['darker', 'lighter', 'next', 'contrast']);
  const POSITIONS = Object.freeze(['top', 'middle', 'bottom']);
  // Templates whose text block can be moved (the Cover pills, YouTube pills).
  const MOVABLE = new Set(['instagram:cover', 'youtube:variation-1', 'youtube:variation-2', 'youtube:variation-3']);
  // Templates whose pills can be re-split into shorter (bigger) or longer lines.
  const PILLS = new Set(['instagram:cover', 'youtube:variation-1', 'youtube:variation-2', 'youtube:variation-3']);
  // Templates drawn with a team palette (Newsletter uses its newsletter brand).
  const PALETTED = new Set(['instagram', 'youtube']);
  const MAX_INSTRUCTION = 300;

  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const squash = value => ` ${String(value ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const cloneJson = value => (value == null ? value : JSON.parse(JSON.stringify(value)));
  const keyOf = design => `${design?.workspace || 'instagram'}:${design?.template || ''}`;

  // ─── What the instruction allows ─────────────────────────────────────────
  // A clear ask to change the words.
  const COPY_STRONG = /\b(?:shorten|shorter|lengthen|longer text|rewrite|re-?word|rephrase|punchier|tighten|typos?|misspel\w*|spelling|spelt|grammar|rename|replace|should (?:say|read)|make it (?:say|read)|(?:change|edit|update|fix) (?:the |his |her |their |that )?(?:headline|title|text|copy|wording|words?|quote|subline|name|label|opponent|row|bullet|caption)s? (?:to|so it (?:says|reads))|(?:change|edit|update|fix|correct) (?:the |his |her |their |that )?(?:typo|spelling|name|wording|copy|text|headline|title)\b(?! colou?r| size| position)|capitali[sz]e|upper ?case|lower ?case|title case|(?:remove|delete|drop|cut|hide) (?:the |a |that )?(?:word|line|stat|row|bullet|subline|opponent|label|headline)s?)\b/i;
  // A clear ask to add text (new stats, rows, a subline): what is there stays.
  const COPY_ADD = /\b(?:add|include|insert|put in|show)\b[^.]{0,40}\b(?:stats?|rows?|numbers?|lines?|bullets?|players?|names?|subline|opponent|labels?|figures?|points|rebounds|assists|steals|blocks|yards|touchdowns|tds|goals|saves|hits|runs|homers|strikeouts|sacks|interceptions|catches|receptions|minutes|wins|losses|score|record|quote|date|year)\b|\b(?:\d+(?:st|nd|rd|th)|third|fourth|fifth|sixth|seventh|another|one more|a new) (?:stat|row|bullet|player|line|number)\b/i;
  function copyMode(instruction) {
    const text = clean(instruction);
    if (COPY_STRONG.test(text)) return 'edit';
    if (COPY_ADD.test(text)) return 'add';
    return 'none';
  }

  // How big the change is: 'reason' (a structural change: another template,
  // a carousel, new content) or 'fast' (a small change). Local intents are
  // tried before either (localPatch), so this only picks the model.
  const STRUCTURAL = /\b(?:template|table|ranked list|list version|carousel|slides?|version|instead|switch (?:it )?to (?!the \w+ colou?rs?)|turn (?:it )?into|make it an? |convert|redesign|re-?do|layout|stat line|player stats|head[- ]to[- ]head|timeline|bullets?|quote (?:card|version|template)|add (?:the |a |another )?\w* ?(?:stat|row|player|slide|bullet))\b/i;
  function classify(instruction) {
    return STRUCTURAL.test(clean(instruction)) || copyMode(instruction) === 'add' ? 'reason' : 'fast';
  }

  // ─── Text on a design (for the copy rule) ────────────────────────────────
  // Every text unit a design shows: its lines, else its fields' strings.
  function textUnits(design) {
    if (!design) return [];
    const out = [];
    const push = value => { const text = clean(value); if (text) out.push(text); };
    const list = design.listicle || (design.fields && Array.isArray(design.fields.rows) && design.fields.rows.some(r => r && typeof r === 'object') ? design.fields : null);
    if (list) {
      String(list.title || '').split(/\n|\\n/).forEach(push);
      ['entityHeader', 'metric1Header', 'metric2Header'].forEach(k => push(list[k]));
      (list.rows || []).forEach(row => ['entity', 'metric1', 'metric2', 'subtitle'].forEach(k => push(row?.[k])));
      return out;
    }
    if (Array.isArray(design.lines) && design.lines.length) { design.lines.forEach(push); return out; }
    const walk = value => {
      if (typeof value === 'string') push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') Object.keys(value).filter(k => !/^(?:url|link|rank|team|direction|answer)$/i.test(k)).forEach(k => walk(value[k]));
    };
    walk(design.fields || {});
    return out;
  }
  // Text units with stat lines split ("41 | PTS" -> "41 PTS"), squashed.
  const unitKey = unit => squash(String(unit).replace(/\s*\|\s*/g, ' '));

  // The person's own words on a design. A design from the canvas (or one whose
  // text they changed by hand): every unit. A brief design: their explicit
  // headline, bullets and quotes (`own`, read from the brief on the server by
  // _brief-intent.js), where they are on the design now. Words the AI wrote
  // are not theirs, but style edits never touch those either (see copyCheck).
  function personWords(design, { fromCanvas = false, own = [] } = {}) {
    const units = textUnits(design);
    if (fromCanvas) return units;
    const now = squash(units.map(unit => String(unit).replace(/\s*\|\s*/g, ' ')).join(' '));
    return (Array.isArray(own) ? own : []).map(clean).filter(text => text && unitKey(text).trim().length >= 2 && now.includes(unitKey(text)));
  }

  // Did the copy survive? -> { ok, missing: [unit] }
  //   mode 'edit': the person asked for a copy change: the checks decide.
  //   same template (style, line breaks, an addition): every word on the
  //     design is still there, word for word (casing and line breaks may change).
  //   another template: the person's own words (personWords) are carried over.
  function copyCheck({ before, after, mode = 'none', fromCanvas = false, own = [], sameTemplate = null } = {}) {
    if (mode === 'edit') return { ok: true, missing: [] };
    const same = sameTemplate ?? (before?.template === after?.template);
    const protectedUnits = same ? textUnits(before) : personWords(before, { fromCanvas, own });
    const now = squash(textUnits(after).map(unit => String(unit).replace(/\s*\|\s*/g, ' ')).join(' '));
    const missing = protectedUnits.filter(unit => !now.includes(unitKey(unit)));
    return { ok: missing.length === 0, missing };
  }

  // ─── Local intents (no AI, $0, instant) ──────────────────────────────────
  // Words for the pills, re-split at most `max` characters a line (same words).
  function resplit(lines, max, maxLines = 4) {
    const words = (lines || []).join(' ').split(/\s+/).filter(Boolean);
    const out = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (next.length <= max || !line) line = next;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
    return out.length && out.length <= maxLines ? out : null;
  }
  const label = design => core()?.labelOf?.(design?.workspace || 'instagram', design?.template) || design?.label || 'This template';

  // The team named in the instruction, from env.teams [{ sport, team }].
  function findTeam(text, teams = [], sportHint = '') {
    const words = squash(text);
    let best = null;
    (teams || []).forEach(entry => {
      const name = clean(entry?.team);
      if (!name) return;
      const full = squash(name);
      const nick = squash(name.split(/\s+/).pop());
      const hit = words.includes(full) ? 3 : (nick.trim().length >= 3 && words.includes(nick) ? 2 : 0);
      if (!hit) return;
      const score = hit + (sportHint && String(entry.sport).toLowerCase() === String(sportHint).toLowerCase() ? 0.5 : 0);
      if (!best || score > best.score) best = { sport: entry.sport, team: entry.team, score };
    });
    return best ? { sport: best.sport, team: best.team } : null;
  }

  // ─── Power Rankings Grid: top N and carousel splits ──────────────────────
  const NUM_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, sixteen: 16, twenty: 20 };
  const RANK_MIN = 4;
  const numOf = value => (value == null ? NaN : /^\d+$/.test(value) ? Number(value) : NUM_WORDS[value] || NaN);
  const N = '(\\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|sixteen|twenty)';
  const UNIT = '(?:boxes|box|teams?|cells?|tiles?|spots?|logos?|rows?|squares?|entries)';
  function rankingsPatch(text, design, ws) {
    const fields = design.fields || {};
    const rows = Array.isArray(fields.rows) ? fields.rows : [];
    if (rows.length < RANK_MIN) return null;
    const done = (ops, reply, kind) => ({ ops, reply, kind, engine: 'rules' });
    const no = reply => ({ ops: [], reply, kind: 'none', engine: 'rules' });
    const optionOf = list => ({ template: 'power-rankings', label: 'Power Rankings Grid', fields: { ...cloneJson(fields), rows: cloneJson(list) }, lines: [clean(fields.title)].filter(Boolean) });
    // A carousel: the ranking in order across N slides, each its own grid.
    if (/\b(?:carousel|slides?|split|spread|break (?:it )?up|across)\b/.test(text)) {
      if (ws !== 'instagram') return no('Only Social Media posts can be carousels.');
      const m = text.match(new RegExp(`\\b(?:of|into|in|across|over)\\s+${N}\\b`)) || text.match(new RegExp(`\\b${N}\\s+(?:slides?|posts?|parts?|pages?)\\b`));
      const want = m ? numOf(m[1]) : 3;
      const count = Math.max(2, Math.min(5, Number.isFinite(want) ? want : 3, Math.floor(rows.length / RANK_MIN)));
      if (count < 2) return no(`${rows.length} teams are too few to split: each slide needs at least ${RANK_MIN}.`);
      const size = Math.ceil(rows.length / count);
      const parts = [];
      for (let i = 0; i < rows.length; i += size) parts.push(rows.slice(i, i + size));
      const first = parts[0];
      const last = parts[parts.length - 1];
      const rankOf = (row, i) => Number(row?.rank) || i + 1;
      return done([
        { op: 'template', ...optionOf(first) },
        { op: 'slides', count: parts.length, slides: parts.slice(1).map((list, i) => ({ n: i + 2, option: optionOf(list) })) },
      ], `Split the ranking over a carousel of ${parts.length}: ranks ${rankOf(first[0], 0)}-${rankOf(first[first.length - 1], first.length - 1)} on this slide, through ${rankOf(last[last.length - 1], rows.length - 1)} on slide ${parts.length}. Same title on each.`, 'slides');
    }
    // Fewer teams: "keep 10 boxes only", "top 10", "only the first 12 teams", "bottom 5".
    const pats = [
      new RegExp(`\\b(top|first|bottom|last)\\s+${N}\\b`),
      new RegExp(`\\b(?:keep|show|only|just|cut(?: it)?(?: down)? to|trim(?: it)? to|reduce(?: it)? to|limit(?: it)? to|make it)\\s+(?:only\\s+|just\\s+|the\\s+)?(?:(top|first|bottom|last)\\s+)?${N}\\b`),
      new RegExp(`\\b${N}\\s+${UNIT}(?:\\s+only)?\\b`),
    ];
    let hit = null;
    for (const re of pats) {
      const m = text.match(re);
      if (!m) continue;
      const groups = m.slice(1).filter(g => g !== undefined);
      const end = groups.find(g => /^(?:top|first|bottom|last)$/.test(g)) || 'top';
      const n = numOf(groups.find(g => !/^(?:top|first|bottom|last)$/.test(g)));
      if (Number.isFinite(n)) { hit = { n, end }; break; }
    }
    if (!hit) return null;
    if (hit.n >= rows.length) return no(`The grid already shows ${rows.length} teams.`);
    if (hit.n < RANK_MIN) return no(`The grid needs at least ${RANK_MIN} teams. A shorter list reads better as a Ranked List: try "use the ranked list".`);
    const bottom = /^(?:bottom|last)$/.test(hit.end);
    const list = bottom ? rows.slice(-hit.n) : rows.slice(0, hit.n);
    return done([{ op: 'template', ...optionOf(list) }], `Kept the ${bottom ? 'bottom' : 'top'} ${hit.n} teams; the grid resized to fit. The title is unchanged.`, 'style');
  }

  // -> { ops, reply, kind } | null (null: ask the AI).
  // env: { teams: [{ sport, team }], options: [{ template, label }], current, photos }
  function localPatch(instruction, design, env = {}) {
    const text = clean(instruction).toLowerCase();
    if (!text || !design) return null;
    const ws = design.workspace || 'instagram';
    const key = keyOf(design);
    const name = label(design);
    const done = (ops, reply, kind) => ({ ops, reply, kind, engine: 'rules' });
    const no = reply => ({ ops: [], reply, kind: 'none', engine: 'rules' });
    // Power Rankings Grid: fewer teams, or the grid split over a carousel.
    // Pure row maths, so no AI (a 32-row rewrite timed out the AI edit).
    if (design.template === 'power-rankings') {
      const ranked = rankingsPatch(text, design, ws);
      if (ranked) return ranked;
    }
    // Anything that also asks to change the words, or new content, goes to the AI.
    if (copyMode(text) !== 'none') return null;

    if (/^(?:undo|undo (?:that|it|the last (?:one|edit|change))|go back|revert(?: that| it)?|put it back)$/.test(text)) return done([{ op: 'undo' }], 'Undid the last AI edit.', 'undo');

    // Bigger / smaller headline (same words, new line breaks).
    const bigger = /\b(?:bigger|larger|huge|enlarge|increase|blow up|more prominent)\b[^.]{0,24}\b(?:headline|text|title|pills?|words?|type|font)\b|\b(?:headline|text|title|pills?|type|font)\b[^.]{0,16}\b(?:bigger|larger)\b/.test(text);
    const smaller = /\b(?:smaller|less big|reduce|tone down|shrink)\b[^.]{0,24}\b(?:headline|text|title|pills?|words?|type|font)\b|\b(?:headline|text|title|pills?|type|font)\b[^.]{0,16}\bsmaller\b/.test(text);
    if (bigger || smaller) {
      if (!PILLS.has(key)) return no(`${name} sets its own text size, so it can't be made ${bigger ? 'bigger' : 'smaller'} here. Fewer words sit bigger: try "shorten the headline".`);
      const lines = (Array.isArray(design.fields?.pills) ? design.fields.pills : (design.lines || [])).map(clean).filter(Boolean);
      const maxLines = ws === 'youtube' ? 2 : 4;
      const longestOf = list => Math.max(0, ...list.map(l => l.length));
      // A pill line prints at the full ES size unless it is too wide for the
      // canvas (then the whole headline shrinks). The page measures it
      // (env.pillFits); without it, 14 characters is a safe full-size line.
      const fits = list => {
        const measured = typeof env.pillFits === 'function' ? env.pillFits(list) : null;
        return typeof measured === 'boolean' ? measured : list.every(l => l.length <= 14);
      };
      if (bigger) {
        if (fits(lines)) return no('The headline is already at the biggest ES pill size: every line prints full size.');
        let next = null;
        for (let max = longestOf(lines) - 1; max >= 6 && !next; max -= 1) {
          const tried = resplit(lines, max, maxLines);
          if (tried && fits(tried)) next = tried;
        }
        if (!next) return no(`The headline is too long to print bigger on ${maxLines} lines. Fewer words sit bigger: try "shorten the headline".`);
        return done([{ op: 'reflow', lines: next }], 'Split the headline into shorter lines, so it prints at the full ES size. Same words.', 'style');
      }
      const next = resplit(lines, 20, maxLines);
      if (!next || next.length >= lines.length || !fits(next)) return no('The headline is already on its fewest lines at this size.');
      return done([{ op: 'reflow', lines: next }], 'Put the headline on fewer, longer lines. Same words.', 'style');
    }

    // Text position.
    const at = /\b(?:to|at|on|towards?) the top\b|\bmove (?:it |the text |the headline )?up\b|\btop of the (?:post|design|image)\b/.test(text) ? 'top'
      : /\b(?:to|at|on|towards?) the bottom\b|\bmove (?:it |the text |the headline )?down\b|\bbottom of the (?:post|design|image)\b/.test(text) ? 'bottom'
        : /\b(?:to|in) the (?:middle|centre|center)\b|\bcent(?:er|re) (?:the|it)\b/.test(text) ? 'middle' : '';
    if (at && /\b(?:text|headline|title|pills?|words|it|move)\b/.test(text)) {
      if (!MOVABLE.has(key)) {
        if (ws === 'instagram' && design.template === 'quote' && at !== 'middle') return done([{ op: 'layout', layout: at === 'top' ? 'logo-top' : 'logo-bottom' }], `The quote stays in place; the ES logo moved to the ${at}.`, 'style');
        return no(`${name} keeps its text where the template puts it, so it can't move to the ${at}. The Cover can: try "use the cover version".`);
      }
      return done([{ op: 'position', at }], `Moved the text to the ${at}.`, 'style');
    }

    // Colours: a named team, the team, darker / lighter, another pair.
    const colourWord = /\b(?:colou?rs?|palette|kit|scheme)\b/.test(text);
    if (colourWord || /\b(?:darker|lighter|brighter)\b[^.]{0,20}\b(?:background|bg|mist|design|post|version|look)\b|\b(?:background|bg|mist)\b[^.]{0,12}\b(?:darker|lighter|brighter|dark|light)\b|^(?:darker|lighter|go darker|go lighter|make it darker|make it lighter)$/.test(text)) {
      if (!PALETTED.has(ws)) return no('Newsletter designs use the newsletter\'s own colours, so they don\'t change here.');
      const team = colourWord ? findTeam(text, env.teams, design.sport) : null;
      if (team) return done([{ op: 'team', sport: team.sport, team: team.team }], `Switched to the ${team.team.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase())} colours.`, 'style');
      if (/\b(?:darker|dark)\b/.test(text)) return done([{ op: 'palette', pick: 'darker' }], 'Picked the darkest of the team\'s colour pairs.', 'style');
      if (/\b(?:lighter|brighter|light)\b/.test(text)) return done([{ op: 'palette', pick: 'lighter' }], 'Picked the lightest of the team\'s colour pairs.', 'style');
      if (/\b(?:team|their|his|her)\b/.test(text) && design.team) return done([{ op: 'team', sport: design.sport || '', team: design.team }], 'Back on the team\'s own colours.', 'style');
      if (/\b(?:other|another|different|new|swap|change|next|try)\b/.test(text)) return done([{ op: 'palette', pick: 'next' }], 'Switched to the next colour pair.', 'style');
      if (/\breadable|contrast\b/.test(text)) return done([{ op: 'palette', pick: 'contrast' }], 'Picked the colour pair that reads best.', 'style');
      return null; // a team the brand kit doesn't know, or a colour by name: the AI says what it can do
    }

    // Layout words the template has.
    const layouts = core()?.layoutsFor?.(ws, design.template) || [];
    if (layouts.includes('aligned') && /\b(?:align(?:ed)?|line (?:them|the text|it) up|straight(?:en)?|no stagger)\b/.test(text)) return done([{ op: 'layout', layout: 'aligned' }], 'Lined the text up.', 'style');
    if (layouts.includes('stagger') && /\bstagger(?:ed)?\b/.test(text)) return done([{ op: 'layout', layout: 'stagger' }], 'Staggered the text.', 'style');
    if (layouts.includes('logo-top') && /\blogo\b[^.]{0,12}\btop\b/.test(text)) return done([{ op: 'layout', layout: 'logo-top' }], 'Moved the ES logo to the top.', 'style');
    if (layouts.includes('logo-bottom') && /\blogo\b[^.]{0,12}\bbottom\b/.test(text)) return done([{ op: 'layout', layout: 'logo-bottom' }], 'Moved the ES logo to the bottom.', 'style');

    // Another of this brief's own options ("use the table version instead").
    const options = Array.isArray(env.options) ? env.options : [];
    if (options.length > 1 && /\b(?:version|instead|option|switch|use the|go with|try the)\b/.test(text)) {
      const want = [
        [/\bstat table\b|\bstats? rows\b/, 'stat-table'], [/\b(?:logo )?grid\b/, 'power-rankings'], [/\bthree[- ]up\b|\bpanels?\b/, 'three-up'], [/\bbullets? (?:and|with|\+) (?:a |the )?photo\b/, 'bullets-photo'],
        [/\btable\b/, 'listicle-type-1'], [/\branked list\b|\blist version\b|\bthe list\b/, 'listicle-type-2'], [/\bcover\b|\bheadline (?:version|post)\b/, 'cover'],
        [/\bstat line\b/, 'player-stat-line'], [/\bplayer stats\b|\bstats card\b/, 'stats-single-ent'], [/\bhead[- ]to[- ]head\b/, 'stats-double-ent'],
        [/\btimeline\b|\bbullets?\b/, 'asap-template-1'], [/\blong quote\b/, 'long-quote'], [/\bquote\b/, 'quote'], [/\bscore\b|\brecord\b/, 'team-record'],
      ].find(([re]) => re.test(text))?.[1];
      const index = want ? options.findIndex((o, i) => o?.template === want && i !== env.current) : -1;
      if (index >= 0) return done([{ op: 'option', index }], `Opened the ${options[index].label || want} option from your brief.`, 'template');
    }

    // Another photo (no description: the next checked one; a description goes to the server).
    if (/\b(?:photo|picture|pic|image|shot)\b/.test(text) && !/\b(?:brighter|darker|zoom|crop|move|bigger|smaller|left|right|blur)\b/.test(text)) {
      const described = text.replace(/\b(?:use|try|give me|get|find|pick|show|put|a|an|the|different|another|other|new|next|change|swap|replace|photo|picture|pic|image|shot|please|of|him|her|them|his|their|with|one|instead|it|to|for|me|i|want|need|can|you|could|make|this|that|in|on|from|es|pool|better)\b/g, ' ').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!described && /\b(?:different|another|other|new|next|change|swap|replace)\b/.test(text)) return done([{ op: 'photo', next: true }], 'Swapped in the next checked photo.', 'photo');
      // "a celebration photo", "photo of him dunking": one ES Image Pool search (no AI).
      if (described && described.split(' ').length <= 4) return done([{ op: 'photo', query: described }], `Looking for a ${described} photo.`, 'photo');
    }
    return null;
  }

  // ─── Validating a patch's shape (server and page) ────────────────────────
  // Unknown ops and fields are dropped; text ops are dropped when the
  // instruction does not allow a copy change. -> { ops, dropped: [why] }
  function normalizeOps(raw, design, { mode = 'none', templates = null } = {}) {
    const ws = design?.workspace || 'instagram';
    const known = templates || core()?.templatesFor?.(ws) || {};
    const out = [];
    const dropped = [];
    (Array.isArray(raw) ? raw : []).slice(0, 6).forEach(op => {
      if (!op || typeof op !== 'object' || !OPS.includes(op.op)) { dropped.push(`unknown op ${JSON.stringify(op?.op ?? op).slice(0, 30)}`); return; }
      switch (op.op) {
        case 'text':
          if (mode === 'none') { dropped.push('text: the person did not ask to change the words'); return; }
          if (!op.fields || typeof op.fields !== 'object' || Array.isArray(op.fields)) { dropped.push('text: needs fields'); return; }
          out.push({ op: 'text', fields: cloneJson(op.fields) });
          return;
        case 'reflow': {
          const lines = (Array.isArray(op.lines) ? op.lines : []).map(clean).filter(Boolean);
          if (!PILLS.has(keyOf(design)) || !lines.length) { dropped.push('reflow: only pill headlines'); return; }
          // Same words, new line breaks.
          if (squash(lines.join(' ')) !== squash((design.fields?.pills || design.lines || []).join(' '))) { dropped.push('reflow: the words changed'); return; }
          out.push({ op: 'reflow', lines });
          return;
        }
        case 'template': {
          const template = clean(op.template);
          if (!known[template]) { dropped.push(`template: unknown "${template}"`); return; }
          out.push({ op: 'template', template, fields: cloneJson(op.fields || {}), ...(op.layout ? { layout: clean(op.layout) } : {}), ...(op.lines ? { lines: cloneJson(op.lines) } : {}), ...(op.listicle ? { listicle: cloneJson(op.listicle) } : {}), ...(op.label ? { label: clean(op.label) } : {}) });
          return;
        }
        case 'option':
          if (!Number.isInteger(op.index) || op.index < 0) { dropped.push('option: needs an index'); return; }
          out.push({ op: 'option', index: op.index });
          return;
        case 'layout': {
          const layouts = core()?.layoutsFor?.(ws, design?.template) || [];
          if (!layouts.includes(op.layout)) { dropped.push(`layout: ${design?.template} has no "${op.layout}"`); return; }
          out.push({ op: 'layout', layout: op.layout });
          return;
        }
        case 'palette':
          if (!PALETTED.has(ws)) { dropped.push('palette: newsletter colours are fixed'); return; }
          if (PICKS.includes(op.pick)) out.push({ op: 'palette', pick: op.pick });
          else if (Number.isInteger(op.index) && op.index >= 0 && op.index < 8) out.push({ op: 'palette', index: op.index });
          else dropped.push('palette: pick darker, lighter, next or contrast');
          return;
        case 'team':
          if (!PALETTED.has(ws) || !clean(op.team)) { dropped.push('team: needs a team'); return; }
          out.push({ op: 'team', sport: clean(op.sport).slice(0, 24), team: clean(op.team).slice(0, 48) });
          return;
        case 'position':
          if (!MOVABLE.has(keyOf(design)) || !POSITIONS.includes(op.at)) { dropped.push(`position: ${design?.template} text can't move`); return; }
          out.push({ op: 'position', at: op.at });
          return;
        case 'photo':
          if (op.photo && /^(?:https:\/\/|\/|data:image\/)/.test(String(op.photo.url || ''))) out.push({ op: 'photo', photo: { url: String(op.photo.url), title: clean(op.photo.title).slice(0, 120), sourceUrl: String(op.photo.sourceUrl || '') } });
          else if (op.next) out.push({ op: 'photo', next: true });
          else if (clean(op.query)) out.push({ op: 'photo', query: clean(op.query).replace(/[^\w\s'-]/g, ' ').slice(0, 60).trim() });
          else dropped.push('photo: needs a query');
          return;
        case 'slides': {
          if (ws !== 'instagram') { dropped.push('slides: only Social Media has carousels'); return; }
          const count = Math.max(2, Math.min(5, Number(op.count) || 0));
          // A slide is { n, option } (checked) or { n, template, fields } (the model's).
          const slides = (Array.isArray(op.slides) ? op.slides : []).map(s => (s && s.option ? s : s && { n: s.n, option: { template: s.template, fields: s.fields, layout: s.layout, why: s.why } })).filter(s => s && s.option && s.option.template).slice(0, 4).map(s => ({ n: Number(s.n) || 0, option: cloneJson(s.option) }));
          if (!slides.length) { dropped.push('slides: needs the later slides'); return; }
          out.push({ op: 'slides', count, slides });
          return;
        }
        case 'undo':
          out.push({ op: 'undo' });
          return;
        default:
      }
    });
    return { ops: out, dropped };
  }

  // ─── Applying a patch to a design (pure) ─────────────────────────────────
  // Server-validated values (text / template ops) are assigned as they are;
  // style ops set the design's own keys. The page then renders the design
  // through frameup-brief-apply.js. resolve: { palette(pick, design) -> index,
  // option(index) -> design } for what only the page knows.
  const APPLIERS = new Map();
  function registerApplier(template, fn) {
    if (typeof template === 'string' && typeof fn === 'function') APPLIERS.set(template, fn);
  }
  function applyOps(design, ops, resolve = {}) {
    let next = cloneJson(design);
    next.style = { ...(next.style || {}) };
    for (const op of ops || []) {
      switch (op.op) {
        case 'text':
          next.fields = { ...(next.fields || {}), ...cloneJson(op.fields) };
          if (op.lines) next.lines = cloneJson(op.lines);
          if (op.listicle !== undefined) next.listicle = cloneJson(op.listicle);
          break;
        case 'reflow':
          next.fields = { ...(next.fields || {}), pills: [...op.lines] };
          next.lines = [...op.lines];
          break;
        case 'template':
          next = { ...next, template: op.template, label: op.label || core()?.labelOf?.(next.workspace || 'instagram', op.template) || op.template, fields: cloneJson(op.fields), lines: cloneJson(op.lines || []), listicle: cloneJson(op.listicle || null), layout: op.layout || core()?.pickLayout?.(next.workspace || 'instagram', op.template, '', 0) || 'default' };
          // A position belongs to the template it was set on.
          if (!MOVABLE.has(keyOf(next))) delete next.style.position;
          break;
        case 'option': {
          const picked = resolve.option ? resolve.option(op.index) : null;
          if (picked) next = { ...cloneJson(picked), style: {}, photo: next.photo, palette: null };
          break;
        }
        case 'layout': next.layout = op.layout; break;
        case 'palette': {
          // A pick (darker, lighter...) is resolved where the palette is known:
          // the page, after the team's colours are on (frameup-brief-apply.js).
          const index = Number.isInteger(op.index) ? op.index : (resolve.palette ? resolve.palette(op.pick, next) : null);
          if (Number.isInteger(index)) { next.palette = index; delete next.palettePick; } else if (op.pick) { next.palettePick = op.pick; }
          break;
        }
        case 'team':
          next.sport = op.sport || next.sport;
          next.team = op.team;
          next.teamLocked = true;
          next.palette = 0;
          delete next.palettePick;
          break;
        case 'position': next.style.position = op.at; break;
        case 'photo': if (op.photo) next.photo = { ...op.photo }; break;
        default: break;
      }
    }
    return next;
  }
  // The hook other post types use: their own applier first, else applyOps.
  function applyEditPatch(template, design, patch, resolve = {}) {
    const fn = APPLIERS.get(template);
    const ops = Array.isArray(patch) ? patch : (patch?.ops || []);
    return fn ? fn(cloneJson(design), ops, resolve) : applyOps(design, ops, resolve);
  }

  // ─── What one edit did, in a few words (the history list) ────────────────
  function summary(ops, instruction = '') {
    const kinds = (ops || []).map(op => ({
      text: 'Text', reflow: 'Line breaks', template: 'Template', option: 'Option', layout: 'Layout', palette: 'Colours', team: 'Team colours',
      position: 'Text position', photo: 'Photo', slides: 'Carousel', undo: 'Undo',
    })[op.op]).filter(Boolean);
    const said = clean(instruction);
    return said ? (said.length > 48 ? `${said.slice(0, 47)}…` : said) : ([...new Set(kinds)].join(', ') || 'No change');
  }
  // The patch's main kind (the eval's expected type).
  function kindOf(ops) {
    const list = (ops || []).map(op => op.op);
    if (!list.length) return 'none';
    if (list.includes('slides')) return 'slides';
    if (list.includes('template') || list.includes('option')) return 'template';
    if (list.includes('text')) return 'copy';
    if (list.includes('photo')) return 'photo';
    if (list.includes('undo')) return 'undo';
    return 'style';
  }

  // ─── Suggestion chips for the design on screen ───────────────────────────
  // hasBrief: a carousel needs content for slides 2..N (a canvas design with
  // no brief has none, so the AI could only refuse it).
  function suggestions(design, { photos = 0, options = 0, hasBrief = true } = {}) {
    if (!design) return [];
    const ws = design.workspace || 'instagram';
    const key = keyOf(design);
    const out = [];
    // LAYOUT-AI lane: an AI layout (frameup-layout-ai.js editPatchFor).
    if (design.template === 'ai-layout') {
      const photo = (design.scene?.layers || []).some(l => l.type === 'photo');
      return ['Darker', 'Team colours', ...(photo ? ['Different photo'] : []), 'Bigger headline', 'A different arrangement'].slice(0, 5);
    }
    if (PILLS.has(key)) out.push('Bigger headline');
    if (core()?.templateOf?.(ws, design.template)?.photo) out.push(photos > 1 ? 'Different photo' : 'Celebration photo');
    if (PALETTED.has(ws) && design.team) out.push('Team colours');
    if (PALETTED.has(ws)) out.push('Darker');
    if (MOVABLE.has(key)) out.push('Text to the top');
    if (design.template === 'quote') out.push('Logo on top');
    if (design.template === 'stats-single-ent') out.push('Use the stat line');
    if (design.template === 'listicle-type-2') out.push('Use the table version');
    if (design.template === 'listicle-type-1') out.push('Use the ranked list');
    if (design.template === 'power-rankings') {
      const n = Array.isArray(design.fields?.rows) ? design.fields.rows.length : 0;
      if (n > 10) out.push('Keep the top 10');
      if (n >= 12) out.push('Split into a carousel of 3');
    } else if (ws === 'instagram' && options < 2 && hasBrief && !['listicle-type-1', 'listicle-type-2'].includes(design.template)) out.push('Make it a carousel of 3');
    out.push('Shorten the headline');
    return [...new Set(out)].slice(0, 5);
  }

  return {
    VERSION, OPS, PICKS, POSITIONS, MOVABLE, PILLS, PALETTED, MAX_INSTRUCTION,
    copyMode, classify, textUnits, personWords, copyCheck, resplit, findTeam, localPatch,
    normalizeOps, applyOps, applyEditPatch, registerApplier, summary, kindOf, suggestions,
    _test: { squash, unitKey, COPY_STRONG, COPY_ADD, STRUCTURAL },
  };
}));
