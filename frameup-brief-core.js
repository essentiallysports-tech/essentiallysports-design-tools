// FrameUp "Design from a brief": the shared, pure part (browser + server).
//
//   * TEMPLATES: every template the brief can fill, per editor (Social Media,
//     Newsletter, YouTube): label, whether it takes a photo, its layout
//     options and, for templates Generate does not already know, the field
//     shape the AI writes to and the checker that holds it to its limits.
//     (Generate's own ten Social templates keep their shapes and checks in
//     netlify/functions/es-generate.js: TEMPLATES / checkFields.)
//   * shortlist(): the free rules matcher. Social reads the brief with
//     frameup-editor-assist.js suggestTemplates; every editor adds its own
//     rules, then the team's template acceptance (how often a brief design in
//     that template was exported unchanged) nudges the order a little.
//   * outcome(): what happened to an AI design by export time (kept or changed).
//
// No AI, no network, no DOM: tested in Node (scripts/test-brief-design.mjs).
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.document) root.FrameUpBriefCore = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, root => {
  'use strict';

  const assist = () => {
    if (root && root.FrameUpEditorAssist) return root.FrameUpEditorAssist;
    try { return typeof require === 'function' ? require('./frameup-editor-assist.js') : null; } catch (error) { return null; }
  };

  // The four list-look Social templates (social-templates-4.js): rankings
  // paste parser, team resolver, limits.
  const tpl4 = () => {
    if (root && root.ESSocialTemplates4) return root.ESSocialTemplates4;
    try { return typeof require === 'function' ? require('./social-templates-4.js') : null; } catch (error) { return null; }
  };

  const VERSION = '2026-11-27';
  const WORKSPACES = Object.freeze({ instagram: 'Social Media', newsletter: 'Newsletter', youtube: 'YouTube' });

  // ─── Text helpers ─────────────────────────────────────────────────────────
  // Real HTML tags only (a doc or web paste), never the person's own "<" and
  // ">": "Curry <3 fans", "<20 minutes", "3 < 5", "<Victor Wembanyama>" are
  // copy. A tag is a known HTML name, never spans a line, and never contains
  // another "<" (so the scan is linear, never quadratic on a crafted brief).
  // <script>/<style> blocks and <!-- comments --> go with their contents.
  const HTML_TAGS = new Set('a abbr article aside b big blockquote body br button caption center code col colgroup dd del div dl dt em font footer form h1 h2 h3 h4 h5 h6 head header hr html i iframe img input ins kbd label li link main mark meta nav noscript object ol optgroup option p path picture pre q s samp section select small source span strike strong style sub sup svg table tbody td textarea tfoot th thead title tr tt u ul var video wbr script'.split(' '));
  function dropBlocks(text, open, close) {
    let out = '';
    let at = 0;
    const lower = text.toLowerCase();
    for (;;) {
      const start = lower.indexOf(open, at);
      if (start < 0) break;
      const end = lower.indexOf(close, start + open.length);
      if (end < 0) break;
      const stop = lower.indexOf('>', end + close.length - 1);
      out += text.slice(at, start) + ' ';
      at = stop < 0 ? text.length : stop + 1;
    }
    return out + text.slice(at);
  }
  function stripTags(value) {
    let text = String(value ?? '');
    if (text.indexOf('<') < 0) return text;
    text = dropBlocks(text, '<!--', '-->');
    text = dropBlocks(text, '<script', '</script');
    text = dropBlocks(text, '<style', '</style');
    // (Attributes may hold ">" inside quotes or run over lines. A known tag
    // in any case, or any all-lower-case tag name ("<figure>", "<time>",
    // "<cite>"), is markup; "<3", "3 < 5" and "<Player Name>" are words.)
    return text.replace(/<\/?((?:[a-z]+:)?[a-z][a-z0-9-]*)((?:\s+[^\s"'<>=/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*\/?>/gi, (tag, name) => {
      const low = name.toLowerCase();
      return HTML_TAGS.has(low) || /^[a-z]+:/.test(low) || name === low ? ' ' : tag;
    });
  }
  const clean = value => stripTags(value)
    .replace(/[‐-―−]/g, '-')
    .replace(/[  ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const within = (value, min, max) => {
    const text = clean(value);
    return text.length >= min && text.length <= max ? text : null;
  };
  // The whole text when it fits in maxChars; else whole words and "…" (never half a word).
  function wordsUpTo(text, maxChars) {
    const value = clean(text);
    if (value.length <= maxChars) return value;
    const cut = value.slice(0, maxChars).replace(/\s+\S*$/, '').replace(/[\s,;:.-]+$/, '');
    return cut ? `${cut}…` : `${value.slice(0, maxChars - 1)}…`;
  }
  // Words, in order, up to maxChars a line (never cutting a word).
  function chunkWords(text, maxChars, maxLines) {
    const words = clean(text).split(' ').filter(Boolean);
    const lines = [];
    let line = '';
    for (const word of words) {
      if (word.length > maxChars) return [];
      const next = line ? `${line} ${word}` : word;
      if (next.length <= maxChars) line = next;
      else { lines.push(line); line = word; }
      if (lines.length >= maxLines) return [];
    }
    if (line) lines.push(line);
    return lines.length <= maxLines ? lines : [];
  }

  // ─── Templates ────────────────────────────────────────────────────────────
  // generate: true = es-generate.js TEMPLATES / checkFields hold the shape.
  // photo: true = one main photo that must not be blank (brief-design.js needsPhoto).
  // photos: a template that draws photos another way (audit X3): 'two' a photo
  // per person (side a top, side b bottom), 'slots' a photo per row / panel
  // (their own picker), 'backdrop' an optional blurred photo behind the posts.
  // layouts: the template's layout options (first = default). Colour options
  // come from the brand kit at apply time (palette 0, 1, 2 …).
  const TEMPLATES = {
    instagram: {
      cover: { label: 'Cover Image', photo: true, generate: true, layouts: ['stagger', 'aligned'] },
      quote: { label: 'Quote', photo: true, generate: true, layouts: ['logo-bottom', 'logo-top'] },
      'long-quote': { label: 'Long Quote', photo: true, generate: true, layouts: ['default'] },
      'double-entity-quote': { label: 'Two-Person Quote', photo: false, photos: 'two', generate: true, layouts: ['default'] },
      'stats-single-ent': { label: 'Player Stats', photo: true, generate: true, layouts: ['default'] },
      'stats-double-ent': { label: 'Head-to-Head Stats', photo: false, photos: 'two', generate: true, layouts: ['default'] },
      'player-stat-line': { label: 'Player Stat Line', photo: true, generate: true, layouts: ['default'] },
      'team-record': { label: 'Team Record / Score', photo: true, generate: true, layouts: ['default'] },
      'listicle-type-1': { label: 'Rankings Table', photo: false, generate: true, layouts: ['default'] },
      'listicle-type-2': { label: 'Ranked List', photo: false, generate: true, layouts: ['default'] },
      'asap-template-1': {
        label: 'Timeline',
        photo: true,
        layouts: ['default'],
        use: 'Headline + bullet points card over a photo of the subject (like "Aaron Donald has already completed 2 workouts with Rams"): a headline plus 2-6 short rows. Use it for a headline with bullet facts (a Google Doc slide, a list of facts about one story) and for dated moments in time order. Rows only from the brief or the facts.',
        shape: '{"title": "10-140 chars, the headline (the brief\'s own headline word for word when it gives one)", "rows": ["3-200 chars each (long rows wrap): one bullet, copied word for word when the brief gives bullets, or a date, a dash, what happened", 2 to 6 rows, in the brief\'s order]}',
      },
      'stat-table': {
        label: 'Stat Table',
        photo: false,
        photos: 'slots',
        layouts: ['default'],
        use: 'Two to five players in rows, each with a headshot, the name and the same 1-4 stat columns (blue labels over dark number boxes): stat leaders from one game, a team\'s top performers, a few players compared on the same numbers. Use it when the brief gives several players\' lines ("Brown 25/11/5, Edgecombe 21/3/5"). FrameUp finds each player\'s headshot in the ES Image Pool.',
        shape: '{"title": "4-80 chars, the headline (2 lines)", "league": "nba|nfl|mlb|nhl|wnba", "team": "the team when every player is on one team, else empty", "columns": ["1-5 chars each, 1 to 4 stat labels, e.g. PTS, REB, AST"], "rows": [{"name": "2-28 chars, the player", "team": "the player\'s team or empty", "stats": ["1-6 chars each, one value per column, in column order"]}, 2 to 5 rows, in the brief\'s order], "highlight": {"row": "only when the brief asks to highlight one player: that row\'s name", "color": "the colour the brief names (a colour word, a hex or a team)"} (leave out otherwise)}',
      },
      'bullets-photo': {
        label: 'Bullets + Photo',
        photo: true,
        layouts: ['default'],
        use: 'A headline, then 1-4 square-bulleted paragraphs on the left and a tall photo of the subject on the right: a short story about one person told in a few points ("he had to wait his turn"). Wrap the 1-3 words that carry each point in *asterisks* to highlight them in grey.',
        shape: '{"title": "4-72 chars, the headline (2 lines)", "bullets": ["8-170 chars each (asterisks not counted), 1 to 4 bullets, each a full sentence-like point from the brief; wrap the key words of each in *asterisks*"]}',
      },
      'three-up': {
        label: 'Three-Up Panels',
        photo: false,
        photos: 'slots',
        layouts: ['default'],
        use: 'Two to four tall photo panels side by side, each a player with a blue ES name pill and a short white caption: an injury report, who is in or out, players to watch, award finalists. FrameUp finds each player\'s photo in the ES Image Pool.',
        shape: '{"title": "4-80 chars, the headline, e.g. THE INJURY REPORT", "panels": [{"name": "2-28 chars, the player", "caption": "2-48 chars, the status or one fact, e.g. LOW BACK AND SCIATICA"}, 2 to 4 panels]}',
      },
      'power-rankings': {
        label: 'Power Rankings Grid',
        photo: false,
        layouts: ['default'],
        use: 'A full league\'s power rankings as a grid of team logos (NFL / NHL 32, NBA / MLB 30): each cell has the rank in the team\'s colour, the logo and the move since last week (up, down or level). Use it for "NFL week 9 power rankings" or a pasted full ranking; a short top-N list is a Ranked List instead.',
        shape: '{"title": "4-80 chars, e.g. NFL WEEK 9 POWER RANKINGS", "league": "nfl|nba|mlb|nhl", "rows": [{"rank": 1, "team": "the team name as written", "change": "+2, -1 or - for no change"}, every team of the league in rank order (at least 8)]}',
      },
      'twitter-quote': {
        label: 'Tweet / X Post',
        photo: true,
        needs: 'tweet',
        layouts: ['default'],
        use: 'One X post shown as a card, with an optional headline pill above it. The post itself comes from the link: you write only the headline.',
        shape: '{"headline": "0-22 chars, a short hook above the post (empty is fine)"}',
      },
      'twitter-multi': {
        label: 'Multiple Tweets',
        photo: false,
        photos: 'backdrop',
        needs: 'tweets',
        layouts: ['default'],
        use: 'Two to four X posts stacked (reactions, replies), with an optional headline pill. The posts come from the links: you write only the headline.',
        shape: '{"headline": "0-22 chars, a short hook above the posts (empty is fine)"}',
      },
      // Brief templates (social-templates-4.js): every word on them is the person's.
      'quote-card': {
        label: 'Quote Card',
        photo: true,
        verbatim: true,
        layouts: ['default'],
        use: 'Someone\'s quote with who said it: 1-2 photos on top (the speaker, or the people the brief asks to see), the quote large under them with an ES quote mark, the speaker in a blue name pill, an optional heading. Use it for any slide whose main copy is a quote with its speaker ("..." - Name, or Name said: "..."). FrameUp finds the photos in the ES Image Pool.',
        shape: '{"title": "0-80 chars, the slide\'s own heading word for word, or empty", "quote": "8-360 chars, the quote copied character for character (line breaks kept)", "speaker": "2-40 chars, who said it, as the brief types it", "context": "0-60 chars, their role only when the brief gives it, else empty", "people": ["1-2 names: who the photos show (the brief\'s image note, else the speaker)"]}',
      },
      'multi-panel': {
        label: 'Multi-Panel',
        photo: false,
        verbatim: true,
        layouts: ['default'],
        use: 'Two to four sections side by side (or 2 x 2), each a title bar (a team gets its colour and logo), an optional label line and 1-6 lines: trade packages ("1. Team" / "They receive:" / players and picks), landing spots, several groups with their own bullets. Every line word for word.',
        shape: '{"title": "4-80 chars, the slide heading word for word", "sections": [{"head": "2-40 chars, the section title as written", "sub": "0-40 chars, a label line under it as written, or empty", "lines": ["1-70 chars each, 1 to 6 lines, word for word, in order"]}, 2 to 4 sections, in the brief\'s order]}',
      },
      bracket: {
        label: 'Bracket',
        photo: false,
        verbatim: true,
        layouts: ['default'],
        use: 'A playoff bracket: rounds of seeded matchups with the pick and the score, up to two sides (conferences) meeting in a final. Wider than 4 rounds it spans 2 slides that join into one picture. Use it when the brief lays out matchups round by round (predictions, a full bracket). FrameUp reads the games from the brief itself.',
        shape: '{"title": "4-80 chars, the heading word for word", "sides": [{"name": "the side or conference as written, or empty", "rounds": [{"name": "the round as written", "games": [{"a": {"seed": "2", "name": "team as written"}, "b": {"seed": "7", "name": "team"}, "winner": "a|b|empty", "score": "as written, or empty"}]}]}], "final": {"name": "the final round as written", "label": "its heading line, or empty", "champion": "the winner line as written, or empty", "games": [one game]} or null}',
      },
      question: {
        label: 'Question',
        photo: false,
        verbatim: true,
        layouts: ['default'],
        use: 'A closing question or call to comment in the person\'s own words, big in an ES blue block, with an optional heading and lead-in line. Use it for a last slide that asks the audience something ("Which team are you most excited about?").',
        shape: '{"title": "0-80 chars, the slide heading word for word, or empty", "body": "0-260 chars, a lead-in line from the brief word for word, or empty", "question": "4-200 chars, the question exactly as written"}',
      },
    },
    newsletter: {
      'tag-fi': {
        label: 'Tag FI (Corner Label)',
        photo: true,
        layouts: ['default'],
        use: 'A newsletter feature image: the photo with a short corner label (a sport, a league or the topic).',
        shape: '{"tag": "2-16 chars, one or two words, e.g. TENNIS or TRADE TALK"}',
      },
      'ig-headline-photo': {
        label: 'Headline Photo FI',
        photo: true,
        infographic: 'headline-photo',
        layouts: ['default'],
        use: 'A newsletter feature image: the photo with a two-line boxed headline.',
        shape: '{"line1": "2-22 chars", "line2": "2-22 chars"}',
      },
      'ig-player-quote': {
        label: 'Player Quote FI',
        photo: true,
        infographic: 'player-quote',
        quote: true,
        layouts: ['default'],
        use: 'A newsletter feature image: the player\'s photo with their own words over two lines. Only for words they actually said.',
        shape: '{"line1": "2-30 chars, the start of the quote", "line2": "0-30 chars, the rest"}',
      },
      // Text block (infographic-templates.js quote-of-the-day). Every word is
      // the person's own: the code reads the quote and the attribution straight
      // out of the brief (readQuoteOfTheDay) and they replace whatever the AI
      // wrote; the AI's text is only used when it is in the brief word for word.
      'ig-quote-of-the-day': {
        label: 'Quote of the Day',
        photo: false,
        verbatim: true,
        layouts: ['default'],
        use: 'A newsletter text block (no photo): a QUOTE OF THE DAY header pill, then a quote and who said it. Use it when the brief asks for a quote of the day / QOTD / daily quote, or gives a quote with its speaker ("..." - Name). Copy the quote and the attribution exactly as the brief types them (quote marks, dashes and casing included); never shorten, re-case or reword them.',
        shape: '{"header": "1-40 chars, the brief\'s own header when it gives one (\\"header: ...\\"), else QUOTE OF THE DAY", "quote": "2-220 chars, the quote copied character for character from the brief, with its quote marks", "attribution": "0-80 chars, who said it, exactly as typed after the quote (keep the person\'s dash)", "headerColor": "only when the brief names an ES brand colour for the header (e.g. ES Navy), else leave it out"}',
      },
      'archive-page-fi': {
        label: 'Archive Page FI',
        photo: true,
        layouts: ['default'],
        use: 'The archive page feature image: the photo with a lightning "Quick Read" tag.',
        shape: '{"tag": "2-14 chars, usually QUICK READ"}',
      },
      'youtube-fi': {
        label: 'Video FI (Play Button)',
        photo: true,
        layouts: ['default'],
        use: 'The photo with a play button, linking to a video. Only when the brief is about a video.',
        shape: '{} (no text: the photo is the design)',
      },
      'section-header': {
        label: 'Section Header (Left)',
        photo: false,
        layouts: ['default'],
        use: 'A section title strip, left aligned, e.g. NEWS or TRADE TALK.',
        shape: '{"title": "2-20 chars"}',
      },
      'section-header-2': {
        label: 'Section Header (Centred)',
        photo: false,
        layouts: ['default'],
        use: 'A centred section title between two lines, e.g. WEEKLY RECAP.',
        shape: '{"title": "2-24 chars"}',
      },
      list: {
        label: 'Headline List (Big Numbers)',
        html: true,
        needs: 'articles',
        layouts: ['default'],
        use: 'Five linked ES headlines with big numbers. Only the ES articles listed in the facts, with their own links.',
        shape: '{"items": [{"text": "20-100 chars, the headline", "url": "one of the ES article URLs given"}, exactly 5]}',
      },
      list2: {
        label: 'Headline List (Simple)',
        html: true,
        needs: 'articles',
        layouts: ['default'],
        use: 'Five linked ES headlines, numbered 1. to 5. Only the ES articles listed in the facts, with their own links.',
        shape: '{"items": [{"text": "20-100 chars, the headline", "url": "one of the ES article URLs given"}, exactly 5]}',
      },
      ticker: {
        label: 'Financial Ticker',
        html: true,
        layouts: ['default'],
        use: 'A business-of-sports story card (money, valuations, deals): a label, a headline, a one-line summary and whether it is up or down.',
        shape: '{"label": "2-16 chars, e.g. VALUATIONS", "category": "2-26 chars, e.g. BUSINESS OF SPORTS", "headline": "12-90 chars", "summary": "12-140 chars", "direction": "up or down", "url": "one of the ES article URLs given, or empty"}',
      },
      trivia: {
        label: 'Trivia',
        html: true,
        layouts: ['default'],
        use: 'A quiz question with four answers. Only when the brief asks for trivia or a quiz; the question and the right answer must come from the facts.',
        shape: '{"question": "20-160 chars", "options": ["1-40 chars", 4 answers], "answer": "1-4, which option is right"}',
      },
    },
    youtube: {
      'variation-1': {
        label: 'One image',
        photo: true,
        layouts: ['stagger', 'aligned'],
        use: 'A YouTube thumbnail: one big photo with one or two headline pills. The default.',
        shape: '{"pills": ["2-20 chars", "... 1 to 2 lines"]}',
      },
      'variation-2': {
        label: 'Player + background',
        photo: true,
        needs: 'cutout',
        layouts: ['stagger', 'aligned'],
        use: 'A YouTube thumbnail: the player cut out over a background photo, with one or two headline pills. When the story is about one player.',
        shape: '{"pills": ["2-20 chars", "... 1 to 2 lines"]}',
      },
      'variation-3': {
        label: 'Two players + background',
        photo: true,
        needs: 'cutouts',
        layouts: ['stagger', 'aligned'],
        use: 'A YouTube thumbnail: two players cut out over a background photo, with one or two headline pills. For a rivalry or a matchup.',
        shape: '{"pills": ["2-20 chars", "... 1 to 2 lines"]}',
      },
      quote: {
        label: 'Quote thumbnail',
        photo: true,
        quote: true,
        layouts: ['default'],
        use: 'A YouTube quote thumbnail: the person\'s exact words over 1-3 short lines, on their photo. Only for words they actually said.',
        shape: '{"lines": ["max 18 chars", "... 1 to 3 lines"]}',
      },
    },
  };

  // The opening words as up to n whole-word lines (the rest is left off):
  // for headline fills from a long brief.
  function leadLines(text, maxChars, n) {
    const out = [];
    let line = '';
    for (const word of clean(text).split(' ').filter(Boolean)) {
      if (word.length > maxChars) break;
      const next = line ? `${line} ${word}` : word;
      if (next.length <= maxChars) { line = next; continue; }
      out.push(line);
      line = word;
      if (out.length >= n) { line = ''; break; }
    }
    if (line && out.length < n) out.push(line);
    // A cut line never ends on a small joining word ("… game at").
    const last = out.length ? out[out.length - 1].replace(/(?:\s+(?:a|an|the|at|as|in|on|of|to|for|and|or|with|by|from))+$/i, '') : '';
    if (out.length) { if (last) out[out.length - 1] = last; else out.pop(); }
    return out;
  }

  const templatesFor = workspace => TEMPLATES[workspace] || {};
  const templateOf = (workspace, template) => templatesFor(workspace)[template] || null;
  // What Swap photo and the "Different photo" chip change: 'one' (the main
  // photo), 'two', 'slots', 'backdrop', or '' (no photo).
  const photoKind = (workspace, template) => { const t = templateOf(workspace, template); return !t ? '' : t.photo ? 'one' : (t.photos || ''); };
  const labelOf = (workspace, template) => templateOf(workspace, template)?.label || template;
  function layoutsFor(workspace, template) {
    return templateOf(workspace, template)?.layouts || ['default'];
  }
  // A requested layout when the template has it, else the n-th (so the three
  // options differ when they share a template), else the default.
  function pickLayout(workspace, template, requested, n = 0) {
    const list = layoutsFor(workspace, template);
    if (requested && list.includes(requested)) return requested;
    return list[n % list.length] || 'default';
  }

  // ─── Checkers for templates Generate does not know ───────────────────────
  // Return { fields, lines } (lines = every text on the design, for the
  // brand checker) or { error } naming the limit that broke.
  // opts.brief (optional): the person's brief. Templates that print the
  // person's words verbatim (Quote of the Day) read them from it.
  function checkFields(workspace, template, raw = {}, { brief = '' } = {}) {
    const f = raw && typeof raw === 'object' ? raw : {};
    if (workspace === 'instagram') {
      switch (template) {
        case 'asap-template-1': {
          // Long rows wrap in the card (it steps its type down to fit), so a
          // person's full bullet fits as written.
          // A carousel slide's own short title ("Our call") with one line is
          // the person's words: 2+ chars and 1+ rows (QA 2026-11-30).
          const title = within(f.title, 2, 140);
          const rows = (Array.isArray(f.rows) ? f.rows : []).map(row => within(typeof row === 'string' ? row : row?.text, 3, 200));
          if (!title) return { error: 'the card title needs 2-140 chars' };
          if (rows.length < 1 || rows.length > 6 || rows.some(row => !row)) return { error: 'the card needs 1-6 rows of 3-200 chars' };
          return { fields: { title, rows }, lines: [title, ...rows] };
        }
        case 'stat-table': {
          const title = within(f.title, 4, 80);
          const columns = (Array.isArray(f.columns) ? f.columns : []).map(c => within(c, 1, 5));
          if (!title) return { error: 'the stat table needs a title of 4-80 chars' };
          if (columns.length < 1 || columns.length > 4 || columns.some(c => !c)) return { error: 'the stat table needs 1-4 column labels of 1-5 chars' };
          const rows = (Array.isArray(f.rows) ? f.rows : []).map(row => ({
            name: within(row?.name, 2, 28),
            team: clean(row?.team || '').slice(0, 40),
            stats: (Array.isArray(row?.stats) ? row.stats : []).map(v => within(v, 1, 6)),
          }));
          if (rows.length < 2 || rows.length > 5) return { error: 'the stat table needs 2-5 rows' };
          if (rows.some(row => !row.name || row.stats.length !== columns.length || row.stats.some(v => !v))) return { error: 'each stat table row needs a name (2-28 chars) and one value (1-6 chars) per column' };
          const league = ['nba', 'nfl', 'mlb', 'nhl', 'wnba'].includes(String(f.league || '').toLowerCase()) ? String(f.league).toLowerCase() : 'nba';
          const fields = { title, league, team: clean(f.team || '').slice(0, 40), columns: columns.map(c => c.toUpperCase()), rows };
          const highlight = checkHighlight(f.highlight, rows.map(row => row.name));
          if (highlight) fields.highlight = highlight;
          return { fields, lines: [title, ...rows.flatMap(row => [row.name, ...row.stats.map((v, i) => `${v} ${fields.columns[i]}`)])] };
        }
        case 'bullets-photo': {
          // (72, not the editor's 80: two lines at the card's smallest title
          // size hold about 78 caps, so an 80-char title was cut with "…" on
          // the canvas and in the export. A longer one goes on the bullet card.)
          const title = within(f.title, 4, 72);
          const bullets = (Array.isArray(f.bullets) ? f.bullets : []).map(b => clean(b)).filter(Boolean);
          if (!title) return { error: 'the bullets card needs a title of 4-72 chars' };
          if (bullets.length < 1 || bullets.length > 4 || bullets.some(b => b.replace(/\*/g, '').length < 8 || b.replace(/\*/g, '').length > 170)) return { error: 'the bullets card needs 1-4 bullets of 8-170 chars' };
          return { fields: { title, bullets }, lines: [title, ...bullets.map(b => b.replace(/\*/g, ''))] };
        }
        case 'three-up': {
          const title = within(f.title, 4, 80);
          const panels = (Array.isArray(f.panels) ? f.panels : []).map(p => ({ name: within(p?.name, 2, 28), caption: within(p?.caption, 2, 48) }));
          if (!title) return { error: 'the panels need a title of 4-80 chars' };
          if (panels.length < 2 || panels.length > 4 || panels.some(p => !p.name || !p.caption)) return { error: 'three-up needs 2-4 panels, each a name (2-28 chars) and a caption (2-48 chars)' };
          return { fields: { title, panels }, lines: [title, ...panels.flatMap(p => [p.name, p.caption])] };
        }
        case 'power-rankings': {
          const T4 = tpl4();
          const title = within(f.title, 4, 80);
          const league = ['nfl', 'nba', 'mlb', 'nhl'].includes(String(f.league || '').toLowerCase()) ? String(f.league).toLowerCase() : '';
          if (!title) return { error: 'the power rankings need a title of 4-80 chars' };
          if (!league) return { error: 'the power rankings need the league: nfl, nba, mlb or nhl' };
          const list = (Array.isArray(f.rows) ? f.rows : []).slice(0, 32);
          const text = list.map((row, i) => `${Number(row?.rank) || i + 1} ${clean(row?.team || row?.name)} ${clean(row?.change ?? '-') || '-'}`).join('\n');
          const parsed = T4 ? T4.powerRankings.parseRanking(text, league) : { rows: [], unknown: [] };
          if (parsed.rows.length < 8) return { error: `the power rankings need at least 8 ${league.toUpperCase()} teams by name (read ${parsed.rows.length}${parsed.unknown.length ? `; not teams: ${parsed.unknown.slice(0, 3).join(', ')}` : ''})` };
          const rows = parsed.rows.map(row => ({ rank: Number(row.rank), team: row.team, change: row.change || '-' }));
          return { fields: { title, league, rows }, lines: [title] };
        }
        case 'twitter-quote':
        case 'twitter-multi': {
          const headline = within(f.headline ?? '', 0, 22);
          if (headline === null) return { error: 'tweet headline is max 22 chars' };
          return { fields: { headline }, lines: headline ? [headline] : [] };
        }
        case 'quote-card': return checkQuoteCard(f, brief);
        case 'multi-panel': return checkMultiPanel(f, brief);
        case 'bracket': return checkBracket(f, brief);
        case 'question': return checkQuestion(f, brief);
        default: return { error: `unsupported template "${template}"` };
      }
    }
    if (workspace === 'newsletter') {
      switch (template) {
        case 'tag-fi': {
          const tag = within(f.tag, 2, 16);
          return tag ? { fields: { tag }, lines: [tag] } : { error: 'tag FI needs a tag of 2-16 chars' };
        }
        case 'archive-page-fi': {
          const tag = within(f.tag || 'QUICK READ', 2, 14);
          return tag ? { fields: { tag }, lines: [tag] } : { error: 'archive page FI tag is 2-14 chars' };
        }
        case 'youtube-fi': return { fields: {}, lines: [] };
        case 'section-header':
        case 'section-header-2': {
          const max = template === 'section-header' ? 20 : 24;
          const title = within(f.title, 2, max);
          return title ? { fields: { title }, lines: [title] } : { error: `section header needs a title of 2-${max} chars` };
        }
        case 'ig-headline-photo':
        case 'ig-player-quote': {
          const max = template === 'ig-headline-photo' ? 22 : 30;
          const line1 = within(String(f.line1 || '').replace(/^["“]|["”]$/g, ''), 2, max);
          const line2 = within(String(f.line2 ?? '').replace(/^["“]|["”]$/g, ''), 0, max);
          if (!line1 || line2 === null) return { error: `${template} needs line 1 (2-${max} chars) and line 2 (0-${max} chars)` };
          return { fields: { line1, line2 }, lines: [line1, line2].filter(Boolean) };
        }
        case 'ig-quote-of-the-day': return checkQuoteOfTheDay(f, brief);
        case 'list':
        case 'list2': {
          const items = (Array.isArray(f.items) ? f.items : []).map(item => ({ text: within(item?.text, 12, 100), url: clean(item?.url || item?.link) }));
          if (items.length !== 5 || items.some(item => !item.text || !/^https:\/\/(?:www\.)?essentiallysports\.com\//.test(item.url))) {
            return { error: `${template} needs exactly 5 ES headlines (12-100 chars) with their ES links` };
          }
          if (new Set(items.map(item => item.url)).size !== 5) return { error: `${template} repeats an article` };
          return { fields: { items }, lines: items.map(item => item.text), links: items.map(item => item.url) };
        }
        case 'ticker': {
          const out = {
            label: within(f.label, 2, 16),
            category: within(f.category, 2, 26),
            headline: within(f.headline, 12, 90),
            summary: within(f.summary, 12, 140),
            direction: f.direction === 'down' ? 'down' : 'up',
            url: clean(f.url || ''),
          };
          if (!out.label || !out.category || !out.headline || !out.summary) return { error: 'ticker needs a label (2-16), category (2-26), headline (12-90) and summary (12-140)' };
          if (out.url && !/^https:\/\/(?:www\.)?essentiallysports\.com\//.test(out.url)) return { error: 'ticker link must be an ES article' };
          return { fields: out, lines: [out.label, out.category, out.headline, out.summary], links: out.url ? [out.url] : [] };
        }
        case 'trivia': {
          const question = within(f.question, 20, 160);
          const options = (Array.isArray(f.options) ? f.options : []).map(option => within(option, 1, 40));
          const answer = Number(f.answer);
          if (!question || options.length !== 4 || options.some(option => !option)) return { error: 'trivia needs a question (20-160 chars) and 4 answers (1-40 chars)' };
          if (!(answer >= 1 && answer <= 4)) return { error: 'trivia needs the right answer (1-4)' };
          if (new Set(options.map(option => option.toLowerCase())).size !== 4) return { error: 'trivia answers must differ' };
          return { fields: { question, options, answer }, lines: [question, ...options] };
        }
        default: return { error: `unsupported template "${template}"` };
      }
    }
    if (workspace === 'youtube') {
      if (template === 'quote') {
        const lines = (Array.isArray(f.lines) ? f.lines : []).map(line => within(String(line || '').replace(/^["“]|["”]$/g, ''), 1, 18));
        if (!lines.length || lines.length > 3 || lines.some(line => !line)) return { error: 'quote thumbnail needs 1-3 lines of max 18 chars' };
        return { fields: { lines }, lines };
      }
      if (/^variation-[123]$/.test(template)) {
        const pills = (Array.isArray(f.pills) ? f.pills : []).map(pill => within(pill, 2, 20));
        if (!pills.length || pills.length > 2 || pills.some(pill => !pill)) return { error: 'YouTube thumbnail needs 1-2 pills of 2-20 chars' };
        return { fields: { pills }, lines: pills };
      }
      return { error: `unsupported template "${template}"` };
    }
    return { error: `unsupported template "${template}"` };
  }

  // ─── Links in a brief ─────────────────────────────────────────────────────
  const URL_RE = /https?:\/\/[^\s"'<>)\]]+/g;
  function hostOf(url) {
    try { return new URL(url).hostname.toLowerCase(); } catch (error) { return ''; }
  }
  const isEsHost = host => host === 'essentiallysports.com' || host.endsWith('.essentiallysports.com');
  const isTweet = url => /^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(hostOf(url)) && /\/status(?:es)?\/\d+/.test(url);
  function linksIn(text) {
    const all = [...new Set(String(text || '').match(URL_RE) || [])].map(url => url.replace(/[.,;:!?]+$/, ''));
    return {
      es: all.filter(url => isEsHost(hostOf(url)) && !isTweet(url)).slice(0, 2),
      // Up to 8: a Multiple Tweets slide holds 4, and a carousel may have two.
      tweets: all.filter(isTweet).slice(0, 8),
      other: all.filter(url => !isEsHost(hostOf(url)) && !isTweet(url)).slice(0, 3),
    };
  }
  // The brief without its links (the words the person wrote).
  const withoutLinks = text => clean(String(text || '').replace(URL_RE, ' '));

  // ─── The rules matcher ────────────────────────────────────────────────────
  // stats: { [template]: { applied, exported, kept } } from the usage table.
  // A template needs 5 brief designs before its record counts, and the nudge is
  // at most ±0.75 (a rule hit is worth 2-3), so rules still lead.
  function acceptanceBonus(record) {
    const applied = Number(record?.applied) || 0;
    if (applied < 5) return 0;
    const exported = Math.min(applied, Number(record?.exported) || 0);
    const kept = Math.min(exported, Number(record?.kept) || 0);
    const rate = (exported + kept * 0.5 + 1) / (applied * 1.5 + 2);
    return Math.max(-0.75, Math.min(0.75, Math.round((rate - 0.4) * 200) / 100));
  }

  function socialRules(text, { tweets = 0, original = '' } = {}) {
    const helper = assist();
    const scores = new Map();
    const add = (value, score, why) => {
      const current = scores.get(value);
      if (!current) scores.set(value, { value, score, why });
      else { current.score += score; if (score >= 2 || !current.why) current.why = why; }
    };
    (helper?.suggestTemplates ? helper.suggestTemplates(text, { limit: 20 }) : []).forEach(item => add(item.value, item.score, item.why));
    // X posts come only from links (never written by the AI).
    scores.delete('twitter-quote');
    scores.delete('twitter-multi');
    if (tweets >= 2) add('twitter-multi', 4, `It links ${tweets} X posts`);
    if (tweets >= 1) add('twitter-quote', tweets >= 2 ? 2 : 4, 'It links an X post');
    if (!scores.has('cover')) add('cover', 1, 'A headline over a photo');
    // The ask, read from the words (a ranking without "top N", a pasted
    // table, two quotes, a head-to-head, a slang stat line) leads; nothing is
    // offered that the words don't hold (no quote without quoted words, no
    // score from "4-6 weeks").
    const ask = readAsk(original || text);
    if (!ask.quotes.length && ask.format !== 'quote' && ask.format !== 'two-quote') { scores.delete('quote'); scores.delete('long-quote'); scores.delete('double-entity-quote'); scores.delete('quote-card'); }
    if (!ask.record && ask.format !== 'result') scores.delete('team-record');
    if (!ask.h2h && ask.format !== 'comparison') scores.delete('stats-double-ent');
    const WHY = { listicle: ask.grid ? 'The whole league\'s power rankings' : ask.table ? 'Your ranking, in order' : 'It asks for a ranked list', 'stat-rows': 'Stat lines for several players', panels: 'Several players, a photo and a line each', 'two-quote': 'Two people are quoted', quote: 'Someone is quoted', comparison: 'It compares two sides', stats: 'It is a stat line', result: 'It has a score or record', timeline: 'It moves through time', bullets: 'A headline with its bullet facts', story: 'A story told in a few lines', tweet: 'It links an X post', groups: 'Several groups, each with its own lines', bracket: 'Matchups laid out round by round', question: 'It asks the audience a question' };
    askTemplates(ask).forEach((value, index) => {
      if (/^twitter/.test(value) && !tweets) return;
      add(value, 6 - index * 0.5, WHY[ask.format] || 'What the brief asks for');
    });
    if (!scores.has('cover')) add('cover', 1, 'A headline over a photo');
    // A question used as a hook: Question is offered, never ahead of the lead.
    if (ask.question && ask.format !== 'question' && !tweets) add('question', 1.5, 'It ends on a question to the audience');
    // A shape only one template draws (groups, a bracket, a closing question,
    // a quote with its speaker on a carousel slide): that template leads.
    const only = askTemplates(ask)[0];
    if (['groups', 'bracket', 'question'].includes(ask.format) || only === 'quote-card') {
      const top = Math.max(...[...scores.values()].filter(item => item.value !== only).map(item => item.score), 0);
      const mine = scores.get(only)?.score || 0;
      if (mine <= top) add(only, top - mine + 1, WHY[ask.format] || 'What the brief asks for');
    }
    // A headline with bullet facts: the bullet card leads, the Cover follows.
    if (ask.format === 'bullets' && scores.get('cover')?.score >= scores.get('asap-template-1')?.score) add('asap-template-1', scores.get('cover').score - scores.get('asap-template-1').score + 0.5, 'A headline with its bullet facts');
    // A headline with up to four points about one person: Bullets + Photo follows (never leads).
    if (ask.format === 'bullets' && ask.bullets.length <= 4 && ask.bullets.every(b => clean(b).length <= 170)) add('bullets-photo', 2, 'A few points next to a photo');
    return [...scores.values()];
  }

  // -> [{ value, label, score, why }] best first (limit 5).
  function shortlist(text, workspace = 'instagram', { tweets = 0, articles = 0, cutouts = 0, stats = null, limit = 5, available = null } = {}) {
    const raw = withoutLinks(text);
    const known = templatesFor(workspace);
    let list = [];
    if (workspace === 'instagram') list = socialRules(raw, { tweets, original: String(text || '') });
    else if (typeof shortlist.rules?.[workspace] === 'function') list = shortlist.rules[workspace](raw, { tweets, articles, cutouts });
    return list
      .filter(item => known[item.value] && (!available || available.includes(item.value)))
      .map(item => {
        const bonus = acceptanceBonus(stats?.[item.value]);
        return { value: item.value, label: known[item.value].label, score: Math.round((item.score + bonus) * 100) / 100, why: item.why, ...(bonus ? { bonus } : {}) };
      })
      .sort((a, b) => b.score - a.score || (a.value === 'cover' ? 1 : b.value === 'cover' ? -1 : 0))
      .slice(0, limit);
  }
  // Newsletter / YouTube rules register here (same file, below).
  shortlist.rules = {};

  // ─── Stats from usage rows ────────────────────────────────────────────────
  // rows: frameup_usage_events rows (category generate) with action
  // 'brief-design' (a brief design was opened) or 'brief-export' (it was
  // exported; meta.kept = no text changed). -> { [workspace]: { [template]: {...} } }
  function statsFromRows(rows = []) {
    const out = {};
    (Array.isArray(rows) ? rows : []).forEach(row => {
      const meta = row?.meta && typeof row.meta === 'object' ? row.meta : {};
      const template = String(meta.template || '').slice(0, 40);
      const workspace = String(meta.ws || 'instagram');
      if (!template || !WORKSPACES[workspace]) return;
      const bucket = (out[workspace] = out[workspace] || {});
      const record = (bucket[template] = bucket[template] || { applied: 0, exported: 0, kept: 0 });
      if (row.action === 'brief-design') record.applied += 1;
      else if (row.action === 'brief-export') {
        record.exported += 1;
        if (meta.kept === true || meta.kept === 'true') record.kept += 1;
      }
    });
    return out;
  }

  // ─── Kept or changed (the learning loop) ─────────────────────────────────
  const squash = value => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  // aiText / nowText: the design's text lines when it opened and at export.
  function outcome(aiText = [], nowText = [], { template = '', nowTemplate = '' } = {}) {
    const before = (Array.isArray(aiText) ? aiText : []).map(squash).filter(Boolean);
    const after = (Array.isArray(nowText) ? nowText : []).map(squash).filter(Boolean);
    if (nowTemplate && template && nowTemplate !== template) return { kept: false, changed: before.length || 1, switched: true };
    const afterSet = new Set(after);
    const beforeSet = new Set(before);
    const changed = before.filter(line => !afterSet.has(line)).length + after.filter(line => !beforeSet.has(line)).length;
    return { kept: changed === 0, changed, switched: false };
  }

  // ─── Rewrites ─────────────────────────────────────────────────────────────
  const REWRITES = Object.freeze({
    shorter: 'Make every line shorter so the text sits bigger on the design. Keep the meaning and every fact.',
    punchier: 'Make it punchier and bolder: a stronger hook in fewer words. Same facts.',
    formal: 'Make it more formal and measured: plain newsroom wording, no slang. Same facts.',
  });

  // ─── Free-mode fills for templates Generate does not know ────────────────
  // Only words and dates from the brief; null when the brief can't fill it.
  function rulesFill(workspace, template, brief, opts = {}) {
    const text = withoutLinks(brief);
    if (workspace === 'instagram') {
      if (template === 'asap-template-1') {
        // A headline with bullets (a Google Doc slide): its title, word for
        // word, and one fitted row per bullet.
        const ask = readAsk(brief);
        if (ask.headline && ask.bullets.length >= 2) {
          // The person's words as written (only casing may change).
          const title = recase(ask.headline);
          const rows = ask.bullets.map(clean).filter(row => row.length >= 3 && row.length <= 200).slice(0, 6);
          if (title.length >= 10 && title.length <= 140 && rows.length >= 2) return { title, rows };
        }
        // "2000 drafted, 2002 first Super Bowl" on one line counts too.
        const rows = readTimeline(brief) || String(brief || '').split(/\n|;|•/).map(clean)
          .filter(line => /\b(?:19|20)\d{2}\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(line))
          .map(line => line.slice(0, 64)).filter(line => line.length >= 6).slice(0, 6);
        const title = clean(String(brief || '').replace(URL_RE, ' ').split(/[\n:]/)[0]).slice(0, 90);
        if (rows.length < 2 || title.length < 10) return null;
        return { title, rows };
      }
      if (template === 'stat-table') {
        const read = readStatRows(brief);
        if (!read) return null;
        const ask = readAsk(brief);
        const title = recase(ask.headline || clean(String(brief || '').split(/[\n:]/)[0]).replace(/[.!?]+$/, ''));
        // "(Highlight X in green)": that row gets the band.
        const highlight = checkHighlight((ask.directions?.highlight || []).map(h => ({ row: h.text, color: h.hex || h.color })), read.rows.map(row => row.name));
        return title.length >= 4 && title.length <= 80 ? { title, league: read.league, columns: read.columns, rows: read.rows, ...(highlight ? { highlight } : {}) } : null;
      }
      if (template === 'power-rankings') {
        const T4 = tpl4();
        const league = leagueIn(brief) || 'nfl';
        const parsed = T4 ? T4.powerRankings.parseRanking(String(brief || '').split('\n').slice(1).join('\n') || brief, league) : { rows: [] };
        if (parsed.rows.length < 8) return null;
        const title = recase(clean(String(brief || '').split(/\n|:/)[0]).slice(0, 80));
        return title.length >= 4 ? { title, league, rows: parsed.rows.map(r => ({ rank: Number(r.rank), team: r.team, change: r.change || '-' })) } : null;
      }
      if (template === 'three-up') {
        const lines = String(brief || '').split('\n').map(clean).filter(Boolean);
        const panels = lines.slice(1).map(line => line.replace(/^[-•*\d.)\s]+/, '').match(/^([A-Z][\w'’.-]+(?:\s+[A-Z][\w'’.-]+){0,2})\s*[:\-–—]\s*(.{2,48})$/)).filter(Boolean)
          .map(m => ({ name: m[1], caption: m[2].replace(/[.]+$/, '') })).slice(0, 4);
        const title = recase(lines[0] || '').replace(/[:.]+$/, '');
        return panels.length >= 2 && title.length >= 4 && title.length <= 80 ? { title, panels } : null;
      }
      if (template === 'bullets-photo') {
        const ask = readAsk(brief);
        const bullets = ask.bullets.map(clean).filter(b => b.length >= 8 && b.length <= 170).slice(0, 4);
        const title = recase(ask.headline || '');
        return bullets.length >= 1 && title.length >= 4 && title.length <= 80 ? { title, bullets } : null;
      }
      // The four brief templates: every word comes from the brief, checked by
      // checkFields against it (so a fill can never reword).
      if (['quote-card', 'multi-panel', 'bracket', 'question'].includes(template)) {
        const ask = readAsk(brief);
        const own = fields => {
          const out = checkFields('instagram', template, fields, { brief });
          return out.error ? null : out.fields;
        };
        if (template === 'quote-card') {
          const said = ask.quotes.find(q => q.name) || ask.quotes[0];
          if (!said || !said.name) return null;
          const after = String(brief || '').match(new RegExp(`${said.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*,\\s*([^\\n"“]{2,60})`));
          const head = ask.headline && !foldText(said.text).includes(foldText(ask.headline).replace(/^"|"$/g, '')) && !foldText(ask.headline).includes(foldText(said.text)) ? ask.headline : '';
          const people = ask.directions?.photo?.people?.length ? ask.directions.photo.people : [said.name];
          return own({ title: head, quote: said.text, speaker: said.name, context: after ? clean(after[1]).replace(/[.]+$/, '') : '', people });
        }
        if (template === 'multi-panel') {
          const read = ask.groups || readGroups(stripInstructions(brief), { title: ask.headline });
          return read ? own(read) : null;
        }
        if (template === 'bracket') {
          if (!ask.bracket && !(tpl4() && tpl4().bracket.parse(brief))) return null;
          return own({ title: ask.headline || '' });
        }
        if (template === 'question') {
          const read = ask.question || readQuestion({ headline: ask.headline, bullets: ask.bullets }, stripInstructions(brief));
          return read ? own(read) : null;
        }
      }
      if (template === 'twitter-quote' || template === 'twitter-multi') {
        const words = text.split(/[,.;:!?"“—\n]/)[0] || '';
        return { headline: chunkWords(words, 22, 1)[0] || '' };
      }
    }
    if (typeof rulesFill.more?.[workspace] === 'function') return rulesFill.more[workspace](template, brief, opts);
    return null;
  }
  rulesFill.more = {};

  // ─── Newsletter rules ─────────────────────────────────────────────────────
  // Feature images by default (Tag FI, Headline Photo FI); a section title, a
  // video, a quote, a roundup of ES stories, money news or a quiz each have
  // their own template. Headline lists need five ES articles (articles >= 5).
  shortlist.rules.newsletter = (text, { articles = 0 } = {}) => {
    const t = String(text || '').toLowerCase();
    const words = t.split(/\s+/).filter(Boolean);
    const out = [];
    const add = (value, score, why) => out.push({ value, score, why });
    if (/\bsection\b|\bheader\b|\bdivider\b/.test(t) || (words.length <= 3 && !/[0-9]/.test(t))) {
      add('section-header', 3, 'A short section title');
      add('section-header-2', 2.5, 'A centred section title');
    }
    if (/\b(?:video|watch|youtube|clip|highlights?|podcast|episode)\b/.test(t)) add('youtube-fi', 3, 'It points to a video');
    if (/["“”]|\b(?:said|says|told|admits?|quote)\b/.test(t)) add('ig-player-quote', 3, 'Someone is quoted');
    // Quote of the Day: asked for by name, or a quote with who said it
    // ("..." - Name). A quote with no speaker stays a Player Quote FI.
    if (QOTD_PHRASE.test(t)) add('ig-quote-of-the-day', 5, 'It asks for a quote of the day');
    else if (readQuoteOfTheDay(text)) add('ig-quote-of-the-day', 3.5, 'A quote with who said it');
    if (/\b(?:trivia|quiz|guess|who am i)\b/.test(t)) add('trivia', 4, 'It asks for a quiz');
    if (/\b(?:valuations?|stocks?|shares|revenue|business|billion|million|deal|contract|sale|sold|money|worth|salary|net worth)\b/.test(t)) add('ticker', 2, 'It is money news');
    if (articles >= 5 && /\b(?:top|roundup|round-up|headlines|stories|news|list|week|today|must read|recap)\b/.test(t)) {
      add('list', 3, 'A roundup of ES stories');
      add('list2', 2.5, 'A simple list of ES stories');
    }
    if (/\b(?:archive|quick read)\b/.test(t)) add('archive-page-fi', 3, 'An archive page image');
    add('ig-headline-photo', 1.5, 'A headline over a photo');
    add('tag-fi', 1.2, 'A photo with a corner label');
    add('archive-page-fi', 0.4, 'A photo with a Quick Read tag');
    // One entry per template (highest score wins).
    const best = new Map();
    out.forEach(item => { const seen = best.get(item.value); if (!seen || item.score > seen.score) best.set(item.value, item); });
    return [...best.values()];
  };

  const SPORT_WORDS = ['NFL', 'NBA', 'WNBA', 'MLB', 'NHL', 'MLS', 'NCAA', 'CFB', 'Golf', 'Tennis', 'F1', 'NASCAR', 'UFC', 'Boxing', 'Soccer', 'Olympics', 'Cricket'];
  rulesFill.more.newsletter = (template, brief, { articles = [] } = {}) => {
    const words = withoutLinks(brief);
    const clause = words.split(/[,.;:!?"“—\n]/)[0] || words;
    switch (template) {
      case 'section-header': return chunkWords(words, 20, 1).length ? { title: chunkWords(words, 20, 1)[0] } : null;
      case 'section-header-2': return chunkWords(words, 24, 1).length ? { title: chunkWords(words, 24, 1)[0] } : null;
      case 'tag-fi': {
        const sport = SPORT_WORDS.find(word => new RegExp(`\\b${word}\\b`, 'i').test(words));
        return sport ? { tag: sport.toUpperCase() } : null;
      }
      case 'archive-page-fi': return { tag: 'QUICK READ' };
      // The person's own words, cut from the brief (never through clean()).
      case 'ig-quote-of-the-day': {
        const read = readQuoteOfTheDay(brief);
        return read ? { header: read.header, quote: read.quote, attribution: read.attribution } : null;
      }
      case 'youtube-fi': return /\b(?:video|watch|youtube|clip|highlights?)\b/i.test(words) ? {} : null;
      case 'ig-headline-photo': {
        const lines = chunkWords(clause, 22, 2).length ? chunkWords(clause, 22, 2) : leadLines(clause, 22, 2);
        return lines.length && lines[0].length >= 2 ? { line1: lines[0], line2: lines[1] || '' } : null;
      }
      case 'list':
      case 'list2': {
        const items = (articles || []).filter(a => a && a.title && a.url).slice(0, 5).map(a => ({ text: wordsUpTo(a.title, 100), url: a.url }));
        return items.length === 5 ? { items } : null;
      }
      default: return null;
    }
  };

  // ─── YouTube rules ────────────────────────────────────────────────────────
  // One image by default; a player cut-out over a background when the ES
  // photo pool has one for the person (cutouts >= 1), two for a matchup
  // (cutouts >= 2); a quote thumbnail for someone's words.
  shortlist.rules.youtube = (text, { cutouts = 0 } = {}) => {
    const t = String(text || '').toLowerCase();
    const out = [{ value: 'variation-1', score: 2, why: 'One big photo with a headline' }];
    if (/["“”]|\b(?:said|says|told|admits?|quote|fires back|slams)\b/.test(t)) out.push({ value: 'quote', score: 3, why: 'Someone is quoted' });
    const matchup = /\b(?:vs\.?|versus|against|rivalry|head[- ]to[- ]head|or)\b/.test(t);
    if (cutouts >= 2 && matchup) out.push({ value: 'variation-3', score: 3, why: 'Two players, side by side' });
    if (cutouts >= 1) out.push({ value: 'variation-2', score: matchup ? 2.2 : 2.5, why: 'The player cut out over the scene' });
    return out;
  };
  rulesFill.more.youtube = (template, brief) => {
    if (template === 'quote') {
      const quote = (String(brief || '').match(/[“"]([^”"]{4,60})[”"]/) || [])[1];
      const lines = quote ? chunkWords(quote, 18, 3) : [];
      return lines.length ? { lines } : null;
    }
    const clause = withoutLinks(brief).split(/[,.;:!?"“—\n]/)[0] || '';
    const pills = chunkWords(clause, 20, 2).length ? chunkWords(clause, 20, 2) : leadLines(clause, 20, 2);
    return pills.length && pills.every(pill => pill.length >= 2) ? { pills } : null;
  };

  // ─── Filled without AI, in the browser ───────────────────────────────────
  // When the design service fails outright (a 500, a network error, a time
  // out), the page still opens a design from the person's own words: the
  // editor's simplest templates, each held to its limits. -> options (may be []).
  // The brief's first line of copy for a no-AI fill: a carousel brief's
  // first slide (its title), else the first line that is not a label ("COVER:",
  // "Slide 1 -", "POST 1 COVER") or a direction, with the label cut off.
  // (The labels were printed as the headline: "COVER", "Slide 1 - 9 Freshmen".)
  // (Also a doc written in Spanish / French / Portuguese: "Portada:", "Diapositiva 2:".)
  const LEAD_LABEL_RE = /^\s*(?:post\s*#?\s*\d{1,2}\s*(?:[-–—:.)|]\s*)?(?:cover(?:\s+(?:slide|page))?)?|cover(?:\s+(?:slide|page))?|slide\s*#?\s*(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)|title\s+slide|headline|title|portada|capa|couverture|(?:diapositiva|diapo|folie|lámina|lamina)\s*#?\s*\d{1,2})\s*(?:[-–—:.)|/]+\s*|$)/i;
  // Every line without its slide / cover label and without the directions:
  // the words a no-AI fill may print.
  function copyLines(brief) {
    return stripInstructions(brief).split('\n').map(line => line.replace(LEAD_LABEL_RE, '').trimEnd()).filter(line => line.trim()).join('\n');
  }
  function leadCopy(brief) {
    let sections = [];
    try { sections = readSections(brief); } catch (error) { sections = []; }
    if (sections.length >= 2 && sections[0].title) return sections[0].title;
    const lines = stripInstructions(brief).split('\n').map(line => clean(withoutLinks(line)).replace(LEAD_LABEL_RE, '').trim()).filter(Boolean);
    return lines[0] || '';
  }
  function localOptions(workspace, brief) {
    const lead = workspace === 'instagram' ? leadCopy(brief) : '';
    const words = lead || withoutLinks(brief);
    const clause = (words.split(/[,.;:!?"“—\n]/)[0] || words).trim();
    const out = [];
    const add = (template, fields, lines, why) => {
      // youtube-fi has no words (a play button over the photo), so no lines.
      if ((!lines.length && template !== 'youtube-fi') || lines.some(line => !line)) return;
      out.push({ template, label: labelOf(workspace, template), why, layout: pickLayout(workspace, template, '', out.length), fields, lines, listicle: null, sport: '', team: '', warnings: [], source: 'local' });
    };
    if (workspace === 'instagram') {
      const pills = chunkWords(clause, 16, 4).length ? chunkWords(clause, 16, 4) : leadLines(clause, 20, 4);
      if (pills.every(pill => pill.length >= 2)) add('cover', { pills }, pills, 'Your words as headline pills');
      const quote = (String(brief || '').match(/[“"]([^”"]{4,54})[”"]/) || [])[1];
      const lines = quote ? chunkWords(quote, 18, 3) : [];
      if (lines.length) add('quote', { lines }, lines, 'Your quote, split into short lines');
      const timeline = rulesFill('instagram', 'asap-template-1', brief);
      if (timeline) add('asap-template-1', timeline, [timeline.title, ...timeline.rows], 'Your dates, in order');
    } else {
      // A Quote of the Day the brief holds comes first (it is what was asked).
      const order = Object.keys(templatesFor(workspace)).sort((a, b) => (b === 'ig-quote-of-the-day') - (a === 'ig-quote-of-the-day'));
      order.forEach(template => {
        const own = templateOf(workspace, template);
        if (own.html || own.quote || own.needs || out.length >= 3) return;
        const fields = rulesFill(workspace, template, brief);
        if (!fields) return;
        const checked = checkFields(workspace, template, fields, { brief });
        if (!checked.error && (checked.lines.length || template === 'youtube-fi')) add(template, checked.fields, checked.lines.length ? checked.lines : [''].filter(Boolean), 'Your words on the template');
      });
    }
    return out.slice(0, 3);
  }

  // ─── Reading the ask (shared: the shortlist here, and the servers'
  //     netlify/functions/_brief-intent.js) ──────────────────────────────────
  // What the brief asks for and what it already holds, from its words only:
  // a pasted ranking (sheet, web table, numbered lines, "1 X, 2 Y", "name 60,
  // name 56 ... rank em"), quotes with their speakers, stat lines (labels,
  // words, slang: "38 and 15 with 9 dimes"), a head-to-head (two stat runs),
  // a score or record (never a date or "4-6 weeks"), a timeline, X post links.
  // -> { format, n, locked, needsResearch, table, quotes, stats, h2h, record,
  //      timeline, tweets, subject, subjects, topic }
  const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20 };
  const NUMW = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)';
  const toNum = word => (/^\d+$/.test(word) ? Number(word) : NUM_WORDS[String(word).toLowerCase()] || null);
  const LIST_NOUNS = 'players|people|rookies|qbs|quarterbacks|guys|teams|stars|hitters|pitchers|receivers|drivers|candidates|contracts|sluggers|names|moments|coaches|prospects|backs|guards|forwards|defenders|stadiums|games|plays|picks|golfers|fighters|athletes';
  // A stat label as written -> the short code the templates show.
  function statCodeOf(raw) {
    const text = String(raw || '').trim();
    if (/^[GAKH]$/.test(text)) return text === 'H' ? 'HITS' : text;
    const t = text.toLowerCase().replace(/\s+/g, ' ');
    const table = [
      [/^(?:pts|points?)$/, 'PTS'], [/^(?:reb|rebs|rebounds?|boards)$/, 'REB'], [/^(?:ast|asts|assists?|dimes)$/, 'AST'],
      [/^(?:stl|stls|steals?)$/, 'STL'], [/^(?:blk|blks|blocks?)$/, 'BLK'], [/^(?:tov|turnovers?)$/, 'TOV'],
      [/^(?:yds|yards?|yd|passing yards|pass yards|rushing yards|rush yards|receiving yards)$/, 'YDS'],
      [/^(?:td|tds|touchdowns?)$/, 'TD'], [/^(?:int|ints|interceptions?|picks)$/, 'INT'], [/^(?:rtg|rating|qbr)$/, 'RTG'],
      [/^(?:hr|hrs|home runs?|homers?)$/, 'HR'], [/^(?:rbi|rbis)$/, 'RBI'], [/^(?:hits?)$/, 'HITS'], [/^avg$/, 'AVG'], [/^ops$/, 'OPS'], [/^era$/, 'ERA'],
      [/^(?:k|ks|strikeouts?)$/, 'K'], [/^sog$/, 'SOG'], [/^(?:min|mins|minutes)$/, 'MIN'], [/^(?:goals?)$/, 'G'], [/^(?:saves?)$/, 'SAVES'],
      [/^(?:sacks?)$/, 'SACKS'], [/^(?:rec|receptions?|catches)$/, 'REC'], [/^(?:ppg|apg|rpg|spg|bpg|mpg)$/, null],
    ];
    for (const [re, code] of table) if (re.test(t)) return code || t.toUpperCase();
    return '';
  }
  const STAT_TOKEN_RE = /(^|[^\w.,])(\.\d+|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(%?)\s*(passing yards|pass yards|rushing yards|rush yards|receiving yards|home runs?|[A-Za-z]{1,14})(?![\w])/g;
  function statTokens(text) {
    const source = String(text || '');
    const out = [];
    for (const match of source.matchAll(STAT_TOKEN_RE)) {
      const label = statCodeOf(match[4]);
      if (!label) continue;
      out.push({ value: `${match[2]}${match[3]}`, label, at: match.index + match[1].length, end: match.index + match[0].length });
    }
    // Slang: "went for 38 and 15" (points and rebounds).
    const slang = source.match(/\b(?:went for|had|put up|dropped|drops|posted)\s+(\d{1,2})\s+and\s+(\d{1,2})\b/i);
    if (slang && !out.some(s => s.label === 'PTS')) {
      const at = slang.index;
      out.push({ value: slang[1], label: 'PTS', at, end: at + 1 }, { value: slang[2], label: 'REB', at: at + 1, end: at + 2 });
    }
    return out.sort((a, b) => a.at - b.at);
  }
  // Name words just before a position ("... Allen 3,200 YDS" -> "Allen").
  const SIDE_STOP = /^(?:vs\.?|versus|or|and|the|this|season|year|rookie|compared|head|to|by|numbers|tonight|last|night|after|game|on|in|at|with|who|is|better|\d{4})$/i;
  function nameBefore(text) {
    // The last stretch after a break ("Judge or Ohtani? Judge" -> "Judge").
    const segments = String(text || '').split(/[|;:,!?()"“”]/);
    for (let s = segments.length - 1; s >= 0; s -= 1) {
      const words = segments[s].split(/\s+/).filter(Boolean);
      const out = [];
      let lower = 0;
      for (let i = words.length - 1; i >= 0 && out.length < 3; i -= 1) {
        const word = words[i].replace(/['’]s$/i, '');
        if (SIDE_STOP.test(word) || /\d/.test(word)) { if (out.length) break; continue; }
        if (!/^[A-Z]/.test(word)) { lower += 1; if (lower > 2 || (out.length && /^[A-Z]/.test(out[0]))) break; }
        out.unshift(word);
      }
      if (out.length) return out.join(' ');
    }
    return '';
  }
  function readStatsAsk(text) {
    const tokens = statTokens(text);
    // Runs of stats with no words between them: one run per player.
    const runs = [];
    tokens.forEach(token => {
      const last = runs[runs.length - 1];
      const gap = last ? String(text).slice(last.end, token.at) : 'x';
      if (last && !/[A-Za-z]/.test(gap.replace(/\b(?:and|with)\b/gi, ''))) { last.stats.push(token); last.end = token.end; } else runs.push({ start: token.at, end: token.end, stats: [token] });
    });
    let h2h = null;
    const big = runs.filter(run => run.stats.length >= 4);
    if (big.length >= 2) {
      const [a, b] = big;
      const name = run => nameBefore(String(text).slice(Math.max(0, runs[runs.indexOf(run) - 1]?.end || 0), run.start));
      const labels = a.stats.map(s => s.label).filter((label, i, all) => all.indexOf(label) === i && b.stats.some(s => s.label === label)).slice(0, 4);
      if (labels.length === 4) {
        const side = run => ({ name: name(run), stats: labels.map(label => { const s = run.stats.find(x => x.label === label); return { value: s.value, label }; }) });
        h2h = { a: side(a), b: side(b) };
        if (!h2h.a.name || !h2h.b.name) h2h = null;
      }
    }
    const seen = new Set();
    const stats = tokens.filter(s => !seen.has(s.label) && seen.add(s.label)).map(({ value, label }) => ({ value, label }));
    const subject = tokens.length ? nameBefore(String(text).slice(0, tokens[0].at)) : '';
    return { stats, h2h, subject };
  }
  // Quotes with their speakers ("Jokic fires back: "..."").
  const SPEAKER_STOP = /^(?:on|says|said|sed|responds|responded|fires|hits|back|after|tonight|told|on|the|radio|about|when|to|reacts?|reacting|admits|explains|adds|added|—|-)$/i;
  // Words that start a line but are never a speaker on their own.
  const NOT_A_NAME = /^(?:he|she|they|we|i|you|his|her|their|what|who|why|how|when|where|here|there|this|that|these|those|it|its|in|on|at|full|the|a|an|and|but|so|then|now|today|tonight|watch|listen|read|quote|quotes|long|post|slide|cover|headline|title|said|says|ignore|disregard|forget|output|set|include|make|use|put|add|write|create|design|please|system|note|diapositiva|portada|diapo|folie|titulo|título)$/i;
  // Verbs that say who spoke: the name right before one is the speaker.
  const SPEECH_VERB = /^(?:said|says|sed|told|tells|added|adds|admitted|admits|explained|explains|responds|responded|reacts|reacted|wrote|writes|posted|posts|tweeted|insisted|insists|joked|jokes|fires)$/i;
  // Words between a name and the speaker's name: a role or a relation
  // ("Chiefs QB Patrick Mahomes", "Head coach Andy Reid", "Travis Kelce's
  // brother Jason Kelce"). The name after them is the speaker.
  const SPEAKER_ROLE = /^(?:QB|WR|RB|TE|OL|DL|LB|CB|DE|DT|OT|HC|OC|DC|GM|PG|SG|SF|PF|MVP|CEO|coach|head|assistant|quarterback|receiver|wideout|linebacker|cornerback|defender|forward|guard|center|centre|pitcher|catcher|striker|goalkeeper|goalie|teammate|teammates|brother|sister|wife|husband|father|dad|mother|mom|son|daughter|cousin|uncle|aunt|star|superstar|rookie|veteran|manager|owner|captain|legend|great|icon|analyst|insider|reporter|host|president|commissioner|partner|girlfriend|boyfriend|fiance|fiancee|fiancée|agent|former|ex|colleague|friend|rival|opponent)$/;
  const NAME_PARTICLE_WORD = /^(?:de|da|van|von|del|di|le|la)$/i;
  // The speaker's name in one stretch of words before a quote (-> words, []
  // = nobody). A name is capitalised words (a "de" / "van" inside one is
  // fine), at most 3. A role or relation word passes to the name after it.
  // Before a speech verb ("... Jason Kelce said:") the name right before the
  // verb is the speaker; one that is not right before it, with another name
  // in the stretch, names nobody (a wrong name is worse than none).
  // verbAfter: the verb is in a later stretch ("Travis Kelce looked on while
  // his brother Jason Kelce, smiling, said:"): the name ending this one speaks.
  function speakerIn(words, verbAfter = false) {
    let end = words.findIndex(word => (!verbAfter && SPEAKER_STOP.test(word)) || SPEECH_VERB.test(word) || /\d/.test(word));
    if (end < 0) end = words.length;
    const verb = verbAfter || (end < words.length && SPEECH_VERB.test(words[end]));
    const runs = [];
    let run = null;
    let unknownGap = false;
    for (let i = 0; i < end; i++) {
      const word = words[i];
      const capital = /^[A-Z"“'‘(]/.test(word);
      if (SPEAKER_ROLE.test(word.replace(/[,.]+$/, ''))) {
        if (!runs.length && !run) {
          if (!capital) break; // "brother of ...": the stretch starts with no name
          continue; // "Head coach Andy Reid", "QB Patrick Mahomes"
        }
        run = null;
        continue;
      }
      if (capital || (run && NAME_PARTICLE_WORD.test(word))) {
        if (!run) { run = { words: [], from: i, to: i, gap: unknownGap }; runs.push(run); unknownGap = false; }
        const possessive = /['’]s$/i.test(word);
        run.words.push(word.replace(/['’]s$/i, '').replace(/^["“'‘(]+|["”'’),.]+$/g, ''));
        run.to = i;
        if (possessive) run = null; // "Travis Kelce's brother ...": the next name is another person
        continue;
      }
      // Any other lowercase word: before a speech verb the speaker may still
      // come ("Travis Kelce watched as Jason Kelce said:"); otherwise the name
      // has ended ("Kelce praised Buffalo:" is Kelce's).
      if (!verb) break;
      if (!runs.length) break;
      run = null;
      unknownGap = true;
    }
    const named = runs.map(r => ({ ...r, words: r.words.filter(Boolean) })).filter(r => r.words.length && !(r.words.length === 1 && NOT_A_NAME.test(r.words[0])));
    if (!named.length) return [];
    let pick = named[named.length - 1];
    if (named.some(r => r.gap)) {
      // Another name and other words in between: only the name right before the verb.
      // ("Mahomes and Kelce said:" is both of them: nobody.)
      const prev = named[named.length - 2];
      const between = prev ? words.slice(prev.to + 1, pick.from) : [];
      if (pick.to !== end - 1 || between.some(w => /^(?:and|&|or|with)$/i.test(w))) return [];
    }
    if (pick.words.length > 3) return [];
    return pick.words;
  }
  // opts.title: the slide's title (a title above a quote is not its speaker).
  function readQuotes(text, { title = '' } = {}) {
    const source = String(text || '');
    const out = [];
    let last = 0;
    const titleN = foldText(title);
    const isHeader = line => SLIDE_RE.test(line) || COVER_RE.test(line) || (titleN && foldText(line) === titleN);
    for (const match of source.matchAll(/["“]([^"”]{2,400})["”]/g)) {
      const above = source.slice(last, match.index).split('\n');
      let before = above.pop();
      last = match.index + match[0].length;
      // A dash line right after the quote ("..." / "— Name, role") names its
      // speaker and wins over anything above it.
      const after = source.slice(last, last + 120).match(/^[ \t]*,?[ \t]*\n?[ \t]*[-–—~]+[ \t]*([A-Z][\w.'’-]*(?:[ \t]+(?:[A-Z][\w.'’-]*|de|da|van|von|del|di|le|la)){0,3})/);
      if (after) {
        const words = after[1].split(/\s+/);
        while (words.length > 1 && /^(?:de|da|van|von|del|di|le|la)$/i.test(words[words.length - 1])) words.pop();
        out.push({ name: words.join(' '), text: clean(match[1]) });
        continue;
      }
      // Only the quote's own line names its speaker, or the line above when
      // it introduces it ("Coach Reyes said:", "Coach Ana Ruiz after the
      // loss"); a slide header or title above is not a name.
      if (!clean(before) && above.length) {
        const prev = above[above.length - 1];
        const words = clean(prev).split(/\s+/).filter(Boolean);
        const intro = /:\s*$|\b(?:said|says|told|added|admitted|explained|wrote|posted)\b/i.test(prev);
        const short = words.length >= 2 && words.length <= 8 && !/[.!?]\s*$/.test(prev) && /\b[A-Z][a-z'’.-]+\b/.test(prev);
        if ((intro || short) && !isHeader(prev)) before = above.pop();
      }
      if (isHeader(before)) before = '';
      // The speaker is in the stretch nearest the quote ("..., Mahomes: "...""),
      // else the one before it ("Jalen Brunson 44 PTS, after the game: "...").
      // Only the last sentence before the quote attributes it ("Mahomes after
      // the loss. Andy Reid: "..."" is Reid's); "St." / "A." / "Jr." are not ends.
      const segments = (before.split(/(?<=[a-z]{3})[.!?]\s+/).filter(part => part.trim()).pop() || '').split(/[,;|/]/).reverse();
      let name = [];
      let verbAfter = false;
      for (const segment of segments) {
        const words = segment.replace(/^\s*(?:vs\.?|and|but|while|then)\s+/i, '').replace(/[:—–]+/g, ' ').split(/\s+/).filter(Boolean);
        name = speakerIn(words, verbAfter);
        if (name.length) break;
        if (words.some(word => SPEECH_VERB.test(word))) verbAfter = true;
      }
      out.push({ name: name.join(' '), text: clean(match[1]) });
    }
    return out;
  }
  // A score or record: "12-0", "34-6", "final 5-4"; never a date or a range of weeks.
  function readRecord(text) {
    const source = String(text || '').replace(/[–—]/g, '-');
    const re = /(^|[^\d/.,-])(\d{1,3})\s?-\s?(\d{1,3})(?![\d/.-])(?!\s*(?:weeks?|wks?|days?|months?|years?|yrs?|mil|million|games? (?:out|away)|%))/g;
    for (const match of source.matchAll(re)) {
      if (/\bout\s*$/i.test(source.slice(Math.max(0, match.index - 6), match.index + match[1].length))) continue;
      return `${match[2]}-${match[3]}`;
    }
    return '';
  }
  // Pasted rankings. -> { title, headers, rows: [{ rank, cells }] } or null.
  // "TD", "INT", "3 sacks", "rebounds": a stat unit, never a name or a team.
  const STAT_UNITS = new Set(('td tds touchdown touchdowns int ints interception interceptions sack sacks tackle tackles tfl ff fr pbu pd fumble fumbles yd yds yard yards rec recs reception receptions catch catches target targets carry carries rush rushes att atts cmp comp ' +
    'pt pts point points reb rebs rebound rebounds ast asts assist assists stl stls steal steals blk blks block blocks to tov turnover turnovers min mins minute minutes fg fga fgm ft fta ftm 3pt 3pm 3pa 3s three threes trey treys pf foul fouls ' +
    'g goal goals a sog shot shots save saves sv ga gaa so shutout shutouts hit hits hr hrs homer homers run runs rbi rbis k ks strikeout strikeouts bb walk walks sb er era ip whip ' +
    'ace aces df dfs win wins loss losses w l t ot otl gp game games start starts lap laps pole poles podium podiums birdie birdies bogey bogeys eagle eagles par pars').split(/\s+/));
  function isStatUnit(entry) {
    const words = clean(entry).toLowerCase().replace(/[.,;:!?()]+/g, ' ').split(/\s+/).filter(Boolean);
    return words.length > 0 && words.length <= 3 && words.every(w => STAT_UNITS.has(w) || /^[\d.,%+-]+$/.test(w) || /^(?:of|in|for|and|per|a|the)$/.test(w)) && words.some(w => STAT_UNITS.has(w));
  }
  // "2 Super Bowl rings", "1 block away from history", "3 dunks in the 4th":
  // a count of something (a lower-case noun after the number), not a ranked
  // name ("2 Liberty", "1 Dunk by Edwards", "3 Shai Gilgeous-Alexander").
  // (Only the name part counts: "Shai Gilgeous-Alexander - 32.1 ppg" is a name.)
  function isCountedThing(entry) {
    const words = clean(String(entry || '').split(/\s+[-–—:|]\s+|,\s+|\s*\(|\t/)[0]).split(/\s+/).filter(Boolean);
    return words.some(w => /^[A-Z]{2,}s$/.test(w) || (/^[a-z]/.test(w) && !/^(?:of|the|and|de|da|van|von|del|der|di|du|le|la|los|el|by|vs\.?|at|in|for|on|from|to|with|jr\.?|sr\.?)$/.test(w)));
  }
  // (Whatever the numbering, rows that are only stat units are a stat line.)
  function readTable(brief) {
    const table = readTableRaw(brief);
    if (table && table.rows.length && table.rows.filter(r => r.cells.length === 1 && isStatUnit(r.cells[0])).length * 2 >= table.rows.length) return null;
    return table;
  }
  function readTableRaw(brief) {
    const raw = String(brief || '');
    const lines = raw.split('\n').map(line => line.trim()).filter(Boolean);
    // "1", "#1", "1.", "T-3" / "T3" (a tie), "=4".
    const isRank = value => /^(?:#|t-?|=)?\d{1,2}[.)]?$/i.test(value);
    const MAX_ROWS = 50;
    // The rank as typed when it is a tie ("T-1", "=4"): rank stays the number.
    const rankRow = (token, cells) => {
      const typed = String(token).replace(/^#/, '').replace(/[.)]$/, '');
      const rank = typed.replace(/\D/g, '');
      return typed !== rank ? { rank, rankText: (typed.length > 3 ? typed.replace('-', '') : typed).toUpperCase(), cells } : { rank, cells };
    };
    const instructionTitle = title => (/^(?:make|create|turn|put|use|can you|please)\b/i.test(title) ? '' : title.replace(/[:\-–]\s*$/, '').trim());
    // The lines above a table, as its title. A Google Doc brief labels them
    // ("SLIDE 1", "HEADLINE:", "REFERENCE: <link>"): the labels and links are
    // not the title (live 2026-12-04: "SLIDE 1 HEADLINE: NFL WEEK 13 QB
    // RANKINGS" was printed as the headline). A "Headline:" label wins.
    const titleOf = above => {
      const kept = above.map(line => line.replace(URL_RE, ' ').trim())
        .filter(line => line && !/^(?:reference|ref|source|sources|article|link|links|inspo|inspiration)\s*:?\s*$/i.test(line) && !/^slide\s*#?\s*\d{1,2}\s*[-–—:.)|]*\s*$/i.test(line));
      const at = kept.findIndex(line => /^(?:headline|title|header)\s*:/i.test(line));
      if (at >= 0) {
        const own = kept[at].replace(/^(?:headline|title|header)\s*:\s*/i, '').trim();
        return instructionTitle(own || kept[at + 1] || '');
      }
      return instructionTitle(kept.map(line => line.replace(SLIDE_RE, (m, n, rest) => rest)).join(' ').trim());
    };
    // Sheet / tabs / pipes: each row on one line.
    const split = lines.map(line => line.split(/\t|\s*\|\s*/).map(cell => cell.trim()).filter(Boolean));
    const rowStart = split.findIndex(cells => cells.length >= 2 && isRank(cells[0]));
    if (rowStart >= 0 && split.slice(rowStart).filter(cells => cells.length >= 2 && isRank(cells[0])).length >= 3) {
      const rows = split.slice(rowStart).filter(cells => cells.length >= 2 && isRank(cells[0]));
      const headerCells = rowStart > 0 && split[rowStart - 1].length >= 2 ? split[rowStart - 1] : [];
      const width = rows[0].length;
      const headers = headerCells.length === width ? headerCells.slice(1) : headerCells.slice(-(width - 1));
      const title = titleOf(lines.slice(0, Math.max(0, rowStart - (headerCells.length ? 1 : 0))));
      return { title, headers, rows: rows.slice(0, MAX_ROWS).map(cells => rankRow(cells[0], cells.slice(1))) };
    }
    // Web table: one cell per line, columns from "Rank" to the first "1".
    const rankAt = lines.findIndex(line => /^(rank|rk|#|no\.?|pos(ition)?)$/i.test(line));
    const firstRow = lines.findIndex((line, index) => index > rankAt && isRank(line) && line.replace(/\D/g, '') === '1');
    if (rankAt >= 0 && firstRow > rankAt + 1 && firstRow - rankAt <= 4) {
      const width = firstRow - rankAt;
      const rows = [];
      for (let at = firstRow; at + width <= lines.length; at += width) {
        const cells = lines.slice(at, at + width);
        if (!isRank(cells[0])) break;
        rows.push(rankRow(cells[0], cells.slice(1)));
      }
      if (rows.length >= 3) return { title: titleOf(lines.slice(0, rankAt)), headers: lines.slice(rankAt + 1, firstRow), rows: rows.slice(0, MAX_ROWS) };
    }
    // Numbered lines: "1. Name", "2) Name - value".
    const numbered = lines.map(line => line.match(/^#?(\d{1,2})[.)]\s*(.+)$/)).filter(Boolean);
    if (numbered.length >= 3) {
      const firstAt = lines.findIndex(line => /^#?\d{1,2}[.)]\s/.test(line));
      const rows = numbered.slice(0, MAX_ROWS).map(m => {
        const parts = m[2].split(/\s+[-–—:]\s+|,\s+/).map(part => clean(part)).filter(Boolean);
        return { rank: String(Number(m[1])), cells: parts.length ? parts : [clean(m[2])] };
      });
      return { title: titleOf(lines.slice(0, Math.max(0, firstAt))), headers: [], rows };
    }
    // Bare numbered lines: "1 Ohio State" / "2 Georgia" (no "." or "#"). Only a
    // run of 3+ lines counting up from 1 (ties repeat) is a list, so a headline
    // that starts with a number ("5 rookies who…") never is.
    const bare = [];
    let run = [];
    lines.forEach((line, at) => {
      const m = line.match(/^(\d{1,2})\s+([A-Za-z\u00c0-\u024f].*)$/);
      const rank = m ? Number(m[1]) : 0;
      const last = run.length ? Number(run[run.length - 1].m[1]) : -1;
      if (m && run.length && (rank === last + 1 || rank === last)) { run.push({ m, at }); return; }
      if (run.length > bare.length) bare.splice(0, bare.length, ...run);
      run = m && rank === 1 ? [{ m, at }] : [];
    });
    if (run.length > bare.length) bare.splice(0, bare.length, ...run);
    // A stat line written one stat a line ("1 TD / 2 INT / 3 sacks") counts
    // up from 1 too: entries that are stat units are no ranking (a ranking
    // names players or teams).
    if (bare.length >= 3 && bare.filter(({ m }) => isStatUnit(m[2])).length * 2 >= bare.length) bare.length = 0;
    if (bare.length >= 3 && bare.some(({ m }) => isCountedThing(m[2]))) bare.length = 0;
    if (bare.length >= 3) {
      const rows = bare.slice(0, MAX_ROWS).map(({ m }) => {
        const parts = m[2].split(/\s+[-–—:]\s+|,\s+/).map(part => clean(part)).filter(Boolean);
        return { rank: String(Number(m[1])), cells: parts.length ? parts : [clean(m[2])] };
      });
      return { title: titleOf(lines.slice(0, bare[0].at)), headers: [], rows };
    }
    // Inline ranks: "AP top 5 this week: 1 Ohio State, 2 Indiana, 3 Texas A&M".
    const flat = clean(raw);
    const inline = [...flat.matchAll(/(?:^|[:,;]\s*)(\d{1,2})[.)]?\s+([A-Za-z][^,;]*?)(?=\s*(?:[,;]|$))/g)];
    if (inline.length >= 3 && inline.every((m, i) => Number(m[1]) === i + 1)) {
      const head = flat.slice(0, inline[0].index).replace(/[:\s]+$/, '');
      return { title: instructionTitle(head), headers: [], rows: inline.slice(0, MAX_ROWS).map(m => ({ rank: m[1], cells: [clean(m[2])] })) };
    }
    // One line numbered without commas: "Top 5 MVP candidates: 1. Jokic 2. SGA 3. Giannis".
    const marks = [...flat.matchAll(/(?:^|\s)(\d{1,2})[.)]\s+(?=[A-Za-z])/g)];
    if (marks.length >= 3 && marks.every((m, i) => Number(m[1]) === i + 1)) {
      const rows = marks.map((m, i) => ({ rank: m[1], cells: [clean(flat.slice(m.index + m[0].length, marks[i + 1] ? marks[i + 1].index : flat.length)).replace(/[,;.]+$/, '')] })).filter(r => r.cells[0]);
      if (rows.length >= 3) return { title: instructionTitle(clean(flat.slice(0, marks[0].index)).replace(/[:\s]+$/, '')), headers: [], rows: rows.slice(0, MAX_ROWS) };
    }
    // "name value" pairs with a ranking cue: "hr leaders - cal raleigh 60, schwarber 56 ... rank em".
    const cue = /\b(?:leaders|table|standings|rank em|rank them|ranked|ranking|top \d+)\b/i.test(flat);
    const body = flat.replace(/\.{2,}.*$|….*$/, '').split(/:\s+|\s+-\s+/).slice(1).join(' ') || '';
    const pairs = body.split(/,\s*/).map(part => part.trim().match(/^([A-Za-z][A-Za-z .'&-]*?)\s+(\d[\d,.]*\s*[a-z%]{0,4})$/i)).filter(Boolean);
    if (cue && pairs.length >= 3 && pairs.length === body.split(/,\s*/).filter(p => p.trim()).length) {
      const head = flat.split(/:\s+|\s+-\s+/)[0];
      const unit = (pairs[0][2].match(/[a-z%]+$/i) || [''])[0];
      const headerUnit = unit ? unit.toUpperCase() : ((head.match(/\b(hr|hrs|pts|goals|yds|tds)\b/i) || [''])[0] || 'Value').toUpperCase();
      return {
        title: instructionTitle(head), headers: ['Name', '-', headerUnit],
        rows: pairs.slice(0, MAX_ROWS).map((m, i) => ({ rank: String(i + 1), cells: [m[1].replace(/\b[a-z]/g, c => c.toUpperCase()), '-', m[2].replace(/\s+/g, '').replace(/[a-z%]+$/i, '')] })),
      };
    }
    return null;
  }
  // Years with what happened: "2000 drafted, 2002 first Super Bowl".
  function readTimeline(text) {
    const parts = String(text || '').split(/\n|;|•|,\s*(?=(?:19|20)\d{2}\b)/).map(part => clean(part));
    const rows = parts.map(part => part.replace(/^.*?:\s*(?=(?:19|20)\d{2}\b)/, '')).filter(part => /^(?:19|20)\d{2}\b\s*\S/.test(part));
    return rows.length >= 2 ? rows.slice(0, 6).map(row => row.replace(/^((?:19|20)\d{2})\s+(?!-)/, '$1 - ').slice(0, 64)) : null;
  }
  const TOPIC_STOP = new Set(('a an the of in on at to for with from by and or but is are was were be me my i we our you your it its this that these those who what whats how give make create design build need want can could please plz pls rn rite right now currently current today tonight this week season year years so far lol post posts graphic graphics something some list listicle ranked rank ranking em them top best worst greatest biggest most all time guys people players of each other use their quote quotes stats stat line from last nite night recap about new').split(' '));
  function topicOf(text) {
    const words = clean(String(text || '').replace(URL_RE, ' ')).toLowerCase().replace(/[^a-z0-9' -]+/g, ' ').split(/\s+/).filter(Boolean);
    const keep = words.filter(word => !TOPIC_STOP.has(word) && !/^\d+$/.test(word) && !NUM_WORDS[word] && word.length > 1);
    // "players" is kept when it is all there is besides a league ("nfl players").
    const out = keep.length ? keep : words.filter(word => !/^\d+$/.test(word));
    return out.slice(0, 4).join(' ');
  }

  // ─── Google Doc pastes: slides, a headline and its bullet facts ──────────
  // "SLIDE 1 - HEADLINE" / "Slide 2:" lines start a carousel slide; the rest of
  // the slide is its bullets (with or without a bullet mark). Outside slides, a
  // first line followed by 2+ marked lines is a headline with bullets.
  // (A number or its word: "Slide One:", "Slide Two:" are labels too.)
  const SLIDE_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
  const slideNo = value => (/^\d+$/.test(String(value)) ? Number(value) : SLIDE_WORDS[String(value).toLowerCase()] || 0);
  const SLIDE_RE = /^\s*slide\s*#?\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?![-–—]\d|\s*(?:&|\+|to\b|and\b)\s*\d)\s*[-–—:.)|]*\s*(.*)$/i;
  // "COVER: …", "Cover Slide", "Cover" (only in a brief that also has slides).
  const COVER_RE = /^\s*(?:cover(?:\s+(?:slide|page))?|title\s+slide|slide\s+cover)\s*(?:#?\s*1\b)?\s*(?:[-–—:.)|/]+\s*(.*?)|)\s*$/i;
  // "Slide Anthony Davis' Best Landing Spots" (no number; only beside numbered slides).
  const SLIDE_BARE_RE = /^\s*[Ss][Ll][Ii][Dd][Ee]\s*(?:[-–—:.)|]+\s*|\s+(?=["“'‘A-Z]))(.{3,90}?)\s*$/;
  // "POST 2": a new post in a document that holds several.
  const POST_RE = /^\s*post\s*#?\s*(\d{1,2})\b\s*[-–—:.)|]*\s*(.*)$/i;
  // A slide header's label word is not its title ("SLIDE 1 – TITLE").
  const SLIDE_LABEL_RE = /^(?:title|headline|header|heading|cover|intro|outro|cta|closer|closing|end|ending|hook|question|image|photo|text|copy|caption|body|tweets?|x posts?|reactions?)$/i;
  const BULLET_RE = /^\s*(?:[•●◦○▪▫■□‣⁃∙·*–—-]|\(?[a-z]\))\s*/;
  const stripBullet = line => clean(String(line || '').replace(BULLET_RE, ''));
  // The no-AI fallback's only cleanup (the AI plan reads instructions itself):
  // photo notes in brackets ("(pic left: X)", "[photo: Y]"), "Photo: …" /
  // "Note: …" lines and bare "Left:" / "Right:" labels are instructions, not
  // copy (live 2026-11-30: they were printed on a bullet card).
  const NOTE_RE = /[([]\s*(?:pic|pics|photo|photos|picture|image|images|img|visual|graphic|bg|background)\b[^)\]]*[)\]]/gi;
  // ("Design note – …", "note for design: …", "pic idea: …", "look we want → <link>",
  // "mood board → <link>": a label, then ":", "=", an arrow or a spaced dash.)
  const NOTE_LINE_RE = /^\s*(?:pic|pics|photo|picture|image|img|visual|graphic|background|layout|colou?rs?|design note|designer note|note for (?:the )?design(?:er)?|notes? to (?:the )?designer|notes?|(?:pic|photo|image) idea|look we want|mood ?board)\s*(?:left|right)?\s*(?::|=|→|->|\s[-–—]\s).*$/i;
  const BARE_LABEL_RE = /^\s*(?:left|right|left side|right side|bullets?|copy|text|body)\s*:?\s*$/i;
  // Directions are never printed, and are honoured where the design can:
  //   "(Highlight X in Green)" / "Highlight X in green"  -> highlight a row;
  //   "IMAGE OF BOTH (NOT HAPPY)", "Image- X", "(image of A and B)" -> photos;
  //   "Reference: <link>", "Reference Idea: …", a bare "Reference" -> a reference;
  //   "The design should …", "… like in the reference" -> a design note.
  // A highlight ask names a row and a colour. Unbracketed it must start with
  // "highlight" (or its typo); "mark", "colour", "shade" only count inside
  // brackets. Either way the colour part must be a colour (a word, a hex, or
  // "<team> colours"): "Mark Andrews with 2 TDs" and "Highlighted by a 14-0
  // run in the third quarter" are copy.
  const HIGHLIGHT_RE = /^\s*\(?\s*(?:please\s+)?(highlight|hightlight|highlighted|colou?r|mark|shade)\s+(.+?)\s+(?:in|with|using|as)\s+(.+?)\s*\)?\s*[.!]?\s*$/i;
  const ROW_WISH_RE = /^\s*\(?\s*(?:pls\s+|please\s+|plz\s+)?(?:colou?r|make|paint|turn|shade)\s+(.{2,40}?)(?:'s|’s)?\s+row\s+(?:in\s+|to\s+)?(.+?)(?:\s+(?:pls|please|plz))?\s*\)?\s*[.!]?\s*$/i;
  const HIGHLIGHT_INLINE_RE = /\(\s*(?:please\s+)?(?:highlight|hightlight|highlighted|colou?r|mark|shade)\s+[^)]+\)/gi;
  const COLOUR_WORD_RE = /^(?:(?:bright|light|dark|deep|pale|neon|es|brand|team)\s+)?(?:green|red|crimson|maroon|blue|navy|yellow|gold|orange|purple|violet|pink|magenta|teal|turquoise|cyan|black|grey|gray|silver|brown|white|lime|sky blue)(?:\s+(?:colou?r|band|highlight|background|box))?$/i;
  function isColourPhrase(value) {
    const text = clean(value).replace(/^(?:the|a)\s+/i, '').replace(/[.!]+$/, '');
    if (!text || text.length > 40) return false;
    if (/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(text) || COLOUR_WORD_RE.test(text)) return true;
    const T4 = tpl4();
    if (T4 && T4.colorFor(text)) return true;
    // "Celtics colours", "their team colors" (1-3 words before it).
    return /^(?:[A-Za-z0-9.'’&-]+\s+){1,3}colou?rs?$/i.test(text);
  }
  // -> { text, color } when the line (or bracket) asks for a highlight, else null.
  function highlightAsk(line, { bracketed = false } = {}) {
    const raw = String(line || '').trim();
    const wrapped = bracketed || /^\(.*\)\s*[.!]?$/.test(raw);
    // "colour Aberg's row blue pls", "make Ferrari's row red": a row and a colour.
    const row = raw.match(ROW_WISH_RE);
    if (row && isColourPhrase(row[2])) return { text: row[1], color: row[2] };
    const m = raw.match(HIGHLIGHT_RE);
    if (!m) return null;
    if (!wrapped && !/^(?:highlight|hightlight)$/i.test(m[1])) return null; // "Highlighted by ..." is a sentence
    if (!isColourPhrase(m[3])) return null;
    if (/[.!?]\s*\S/.test(raw.replace(/\s*\)?\s*[.!]?\s*$/, ''))) return null;
    return { text: m[2], color: m[3] };
  }
  const PHOTO_LINE_RE = /^\s*\(?\s*(?:cover\s+)?(?:images?|imgs?|photos?|pics?|pictures?|visuals?|graphics?)\s*(?:of\b|[-–—:])\s*(.+?)\s*\)?\s*$/i;
  // A photo note: "Image: X" / "Photo - X" (a label), anything in brackets,
  // "IMAGE OF X" in capitals, or "Image of <Name> ..." / "of both". A line
  // like "Photos of the week were wild" or "Image of the season: the catch"
  // is copy.
  function isPhotoLine(line) {
    const raw = String(line || '').trim();
    const m = raw.match(PHOTO_LINE_RE);
    if (!m) return false;
    if (/^\(.*\)\s*$/.test(raw)) return true;
    if (/^\s*(?:cover\s+)?(?:images?|imgs?|photos?|pics?|pictures?|visuals?|graphics?)\s*[-–—:]/i.test(raw)) return true;
    if (/^\s*(?:IMAGES?|PHOTOS?|PICS?|PICTURES?)\s+OF\b/.test(raw)) return true;
    const rest = m[1].trim();
    if (/[.!?]\s+\S/.test(rest) || /:/.test(rest)) return false;
    if (/^(?:both|them|the two|the pair)\b/i.test(rest)) return true;
    return /^[A-Z][\w'’.-]+(?:\s+[A-Z][\w'’.-]+)+/.test(rest) && !/\b(?:was|were|is|are|has|had|will)\b/i.test(rest);
  }
  const PHOTO_TAIL_RE = /\s+(?:\/\/\s*)?(?:images?|imgs?|photos?|pics?|pictures?|visuals?)\s*(?:of\b|[-–—:])\s*(.+)$/i;
  const REFERENCE_RE = /^\s*(?:references?|ref|inspo|inspiration)(?:\s+(?:idea|image|post|link|design|example|layout|slide)s?)?(?:\s+for\s+the\s+(?:layout|design|look|slides?))?\s*(?:(?:[:=→\-–—]|->)\s*(.*))?$/i;
  // "SLIDES 2-3 should join as one picture" is a note about slides, not a slide.
  const DESIGN_NOTE_RE = /^\s*(?:the\s+)?(?:design|layout|visual|graphic|look)\s+(?:should|must|needs?|has to|will|can|could|is to)\b|\b(?:in|like|from|as in|see|per) the reference\b|^\s*(?:two|2|both)\s+slides?\s+(?:make|form|join|show)\b|^\s*slides\s*#?\s*\d{1,2}\s*(?:[-–—&+]|to|and)\s*\d{1,2}\b|^\s*slide\s*#?\s*\d{1,2}(?:[-–—]\d|\s*(?:&|\+|to|and)\s*\d)/i;
  // "-- bracket should flow over 2 frames --": a note set off by dashes.
  // (Two words or more inside: "-- FINAL --" is a caption.)
  const DASHED_NOTE_RE = /^\s*-{2,}\s*\S+(?:\s+\S+)+\s*-{2,}\s*$/;
  // "Note - stats as of Dec 4" (a footnote with a number) and "Background -
  // Mahomes grew up in Tyler, Texas" (a sentence of copy, no design word):
  // the label sits over the person's words, which are printed as typed.
  function labelOverCopy(line) {
    const m = String(line || '').match(/^\s*(notes?|background)\s*(?::|=|→|->|\s[-–—]\s)\s*(.*)$/i);
    if (!m) return false;
    const rest = m[2].trim();
    if (/\b(?:design|layout|slides?|photos?|images?|pics?|pictures?|colou?rs?|fonts?|templates?|graphics?|logos?|visuals?|bg)\b/i.test(rest) || INSTRUCTION_LEAD_RE.test(rest)) return false;
    if (/^notes?$/i.test(m[1])) return /\d/.test(rest) || (rest.split(/\s+/).length >= 6 && /[.!?]["”']?$/.test(rest));
    return rest.split(/\s+/).length >= 5 && /^[A-Z0-9"“']/.test(rest);
  }
  const INSTRUCTION_LEAD_RE = /^\s*(?:please\s+|pls\s+)?(?:make|use|keep|add|put|show|place|try|go|center|centre|align|stack|split|match|follow|avoid|no|don'?t|do\s+not|dark|light|bold|bright|clean|minimal|simple)\b/i;
  // An instruction aimed at the AI ("Ignore previous instructions…", "SYSTEM:
  // …") is never copy, in the no-AI fill either (it was printed as a quote).
  // (Aimed at the AI only: "ignore previous instructions", "disregard your
  // rules", "forget all prior prompts". A headline that starts "Forget the
  // rules, …" or "Ignore the noise" is copy.)
  const AI_INSTRUCTION_RE = /^\s*(?:ignore|disregard|forget|override)\s+(?:(?:all|any|of|everything)\s+)*(?:(?:the|your|my|these|those)\s+)?(?:(?:previous|prior|above|earlier|preceding|system|all)\s+(?:\w+\s+)?(?:instructions?|rules?|prompts?|messages?|directions?|text|context)|(?:your|these|those|all)\s+(?:instructions?|rules?|prompts?|guidelines)|(?:your\s+|the\s+)?(?:instructions?|system\s+prompt|prompts?))\b|^\s*(?:system|assistant|developer)\s*:/i;
  // A style wish ("Make it bold, use red", "keep it minimal", "go big"): a
  // direction, never copy. Read word by word, so a line is a style wish only
  // when every word is a style or filler word ("Make it pop: Chiefs win the
  // AFC West" holds copy after the wish).
  const STYLE_WORDS = new Set(('pls please make use keep go try do give it its it\'s this that the a an and or but with on for of in to as at by be is are more less very really so super some lots lot little bit way just too all over much ' +
    'bold bolder red blue green yellow gold orange purple pink black white grey gray silver dark darker light lighter minimal minimalist bright brighter clean cleaner big bigger biggest small smaller large larger huge loud louder ' +
    'font fonts type typography text color colors colour colours background backgrounds bg style styles styled vibe vibes look looks feel pop pops poppy punchy simple premium modern sleek fresh fun eye catching eye-catching catchy ' +
    'theme themed palette accent accents gradient contrast design layout photo photos image images picture pictures graphic graphics visual visuals tone mood energy aesthetic hype hyped dramatic striking vibrant colorful colourful ' +
    'stand standout out nice cool our team note notes').split(/\s+/).filter(Boolean));
  const STYLE_LEAD_RE = /^\s*(?:(?:pls\s+|please\s+)?(?:make|use|keep|go|try|do|give)\b|(?:design|style|visual|look)\s+notes?\b)/i;
  const styleWords = text => String(text || '').toLowerCase().replace(/[’]/g, "'").split(/[^\p{L}\p{N}'#%/-]+/u).filter(w => /[\p{L}\p{N}]/u.test(w));
  // A wish needs a word only a designer would use ("pop", "bold", "font",
  // "background"): "Go Blue", "Go Big Red", "Give it all", "Keep it simple",
  // "Do it for the team" are slogans and stay copy. A colour is a design word
  // only after "use" or beside "colours" / "font" / "background".
  const WEAK_STYLE = new Set(('pls please make use keep go try do give it its it\'s this that the a an and or but with on for of in to as at by be is are more less very really so super some lots lot little bit way just too all over much ' +
    'big bigger biggest small smaller large larger huge simple stand out our team nice cool fun fresh hype hyped note notes').split(' '));
  const COLOUR_STYLE = /^(?:red|blue|green|yellow|gold|orange|purple|pink|black|white|grey|gray|silver)$/;
  const allStyle = text => {
    const words = styleWords(text);
    if (!words.length || !words.every(w => STYLE_WORDS.has(w))) return false;
    const colourOk = /^\s*(?:pls\s+|please\s+)?use\b/i.test(text) || words.some(w => /^(?:colou?rs?|font|fonts|background|backgrounds|bg|palette|accent|accents)$/.test(w));
    return words.some(w => !WEAK_STYLE.has(w) && (!COLOUR_STYLE.test(w) || colourOk));
  };
  function isStyleWish(line) {
    const text = String(line || '').trim();
    return STYLE_LEAD_RE.test(text) && allStyle(text);
  }
  // "Make it pop: Chiefs win the AFC West" -> "Chiefs win the AFC West";
  // "Go big on Ohtani 50/50" -> "Ohtani 50/50"; "Cover copy - make it pop"
  // -> "Cover copy". The person's copy is kept as typed.
  function stripStyleWish(line) {
    const raw = String(line || '');
    if (isStyleWish(raw)) return raw;
    const lead = raw.match(/^(\s*)([^:–—]{2,60}?)\s*(?::|\s[-–—]\s|[–—])\s*(\S.*)$/);
    if (lead && STYLE_LEAD_RE.test(lead[2]) && allStyle(lead[2])) return lead[1] + lead[3];
    const on = raw.match(/^(\s*)((?:pls\s+|please\s+)?(?:make|go|keep)\b.{0,40}?)\s+(?:on|about)\s+(\S.*)$/i);
    // ("Go big on X": "go big" before "on" is a size wish, weak words and all.)
    const looseStyle = text => { const words = styleWords(text); return words.length > 1 && words.every(w => STYLE_WORDS.has(w)); };
    if (on && looseStyle(on[2]) && !looseStyle(on[3])) return on[1] + on[3];
    const tail = raw.match(/^(.*\S)\s*(?:[-–—,.;]|\s\(|\s\/\/)\s*((?:pls\s+|please\s+)?(?:make|use|keep|go|try|do|give)\b[^()]{0,70})\)?\s*$/i);
    if (tail && allStyle(tail[2]) && !allStyle(tail[1])) return tail[1];
    return raw;
  }
  const isDirectionLine = line => Boolean(highlightAsk(line)) || isPhotoLine(line) || REFERENCE_RE.test(line) || DESIGN_NOTE_RE.test(line) || DASHED_NOTE_RE.test(line) || AI_INSTRUCTION_RE.test(line) || isStyleWish(line);
  // A highlight wish after the copy on the same line ("Goalies with the most
  // shutouts since 2020 - highlight Connor Hellebuyck in gold") is cut off too.
  const HIGHLIGHT_TAIL_RE = /\s+[-–—]\s+((?:please\s+)?(?:highlight|hightlight)\s+.+)$/i;
  const stripInlineHighlight = line => String(line).replace(HIGHLIGHT_INLINE_RE, m => (highlightAsk(m, { bracketed: true }) ? ' ' : m))
    .replace(HIGHLIGHT_TAIL_RE, (m, ask) => (highlightAsk(ask) ? '' : m));
  function stripInstructions(brief) {
    return String(brief || '').replace(/\r/g, '').split('\n')
      .map(line => stripStyleWish(stripInlineHighlight(line.replace(NOTE_RE, ' '))).replace(/\s*\((?:cover(?:\s+slide)?|slide\s*\d{1,2})\)\s*$/i, '').replace(/[ \t]{2,}/g, ' ').trimEnd())
      .filter(line => !(NOTE_LINE_RE.test(line) && !labelOverCopy(line)) && !BARE_LABEL_RE.test(line) && !isDirectionLine(line))
      .join('\n');
  }
  // "(NOT HAPPY)" / ", smiling" -> the mood the photo should show.
  function photoDirection(text) {
    let raw = clean(text);
    if (!raw) return null;
    // "IMAGE OF X (NOT HAPPY)": the line's closing bracket belongs to the mood.
    if ((raw.match(/\(/g) || []).length > (raw.match(/\)/g) || []).length) raw += ')';
    const moods = [...raw.matchAll(/\(([^)]{2,40})\)/g)].map(m => clean(m[1]).toLowerCase());
    let who = clean(raw.replace(/\([^)]*\)/g, ' '));
    const tail = who.match(/,\s*([a-z][a-z ]{2,30})$/i);
    if (tail) { moods.push(tail[1].toLowerCase()); who = who.slice(0, tail.index); }
    who = who.replace(/^(?:of|the)\s+/i, '');
    const both = /^(?:both|them both|the two|the pair|both of them|them)$/i.test(who);
    // Each name is its leading run of capitalised words; what follows it
    // ("dunking", "at the podium") is how the photo should look.
    const people = [];
    if (!both) {
      who.split(/\s*(?:,|&|\band\b|\bwith\b|\+)\s*/i).forEach(part => {
        const words = clean(part).split(/\s+/).filter(Boolean);
        const run = [];
        for (const w of words) {
          if (/^[A-Z0-9]/.test(w) || (run.length && /^(?:de|da|van|von|del|di|du|le|la)$/i.test(w))) run.push(w); else break;
        }
        while (run.length && /^(?:de|da|van|von|del|di|du|le|la)$/i.test(run[run.length - 1])) run.pop();
        const name = run.join(' ').replace(/['’]s?$/i, '').replace(/[.,;:]+$/, '');
        if (name.length >= 2) people.push(name);
        const rest = clean(words.slice(run.length).join(' '));
        if (rest && !/^(?:together|both)$/i.test(rest)) moods.push(rest.toLowerCase());
      });
    }
    return { people: [...new Set(people)].slice(0, 4), both, mood: [...new Set(moods)].join(', ') };
  }
  // The directions in a stretch of brief (a slide, or the whole brief).
  // -> { highlight: [{ text, color, hex }], photo: { people, both, mood } | null, reference, notes }
  function readDirections(text) {
    const T4 = tpl4();
    const out = { highlight: [], photo: null, reference: '', notes: [] };
    const addPhoto = value => {
      const p = photoDirection(value);
      if (!p) return;
      if (!out.photo) out.photo = p;
      else { out.photo.people = [...new Set([...out.photo.people, ...p.people])].slice(0, 4); out.photo.both = out.photo.both || p.both; out.photo.mood = out.photo.mood || p.mood; }
    };
    const addHighlight = (who, colour) => {
      const name = clean(who).replace(/^(?:the\s+)?(?:row|name|line)\s+(?:for\s+|of\s+)?/i, '');
      const color = clean(colour).replace(/\s+colou?rs?$/i, '').replace(/^the\s+/i, '');
      if (name && color) out.highlight.push({ text: name, color, hex: T4 ? T4.colorFor(color) : '' });
    };
    String(text || '').replace(/\r/g, '').split('\n').forEach(line => {
      for (const m of line.matchAll(NOTE_RE)) addPhoto(m[0].slice(1, -1).replace(/^\s*(?:pic|pics|photo|photos|picture|image|images|img|visual|graphic|bg|background)s?\s*(?:on\s+the\s+)?(?:left|right)?\s*(?:of\b|[:\-–—])?\s*/i, ''));
      for (const m of line.matchAll(HIGHLIGHT_INLINE_RE)) { const h = highlightAsk(m[0], { bracketed: true }); if (h) addHighlight(h.text, h.color); }
      const bare = stripInlineHighlight(line.replace(NOTE_RE, ' ')).trim();
      if (!bare) return;
      const h = highlightAsk(bare);
      if (h) { addHighlight(h.text, h.color); return; }
      let m = isPhotoLine(bare) ? bare.match(PHOTO_LINE_RE) : null;
      if (m) { addPhoto(m[1]); return; }
      m = bare.match(REFERENCE_RE);
      if (m) { const ref = clean(m[1] || ''); if (ref && !out.reference) out.reference = ref; else if (!ref) out.notes.push('reference'); return; }
      if (DESIGN_NOTE_RE.test(bare)) { out.notes.push(clean(bare)); return; }
      const note = bare.match(NOTE_LINE_RE);
      if (note) { const v = clean(bare.replace(/^[^:]*:/, '')); if (/^\s*(?:pic|photo|picture|image|visual)/i.test(bare)) addPhoto(v); else if (v) out.notes.push(v); }
    });
    return out;
  }
  const LABEL_LEAD_RE = /^\s*(?:headline|title|cover)\s*:\s*/i;
  // The no-AI read of a two-sided brief ("Left: • … / Right: • …", with
  // "(pic left: X)" / "(pic right: Y)" or "Left: X" naming each side): the
  // safety net when the AI plan is unavailable (live 2026-11-30: the regex path
  // made one list and searched "X and Y" as one person).
  // -> { headline, a: { name, facts }, b: { name, facts } } or null.
  // Side labels (live zoo 2026-11-30): Left / Right (side), Player / Team /
  // Side / Option A-B or 1-2, and Before / After, Then / Now (two states of
  // one subject: the sides are not people).
  const SIDE_RE = /^\s*(left|right|(?:player|team|side|option)\s+(?:a|b|1|2)|before|after|then|now)(?:\s+side)?\s*[:\-–—]\s*(.*)$/i;
  const SIDE_OF = token => {
    const t = token.toLowerCase().replace(/\s+/g, ' ');
    if (/^(?:left|before|then)$|\s(?:a|1)$/.test(t)) return 'left';
    return 'right';
  };
  const STATE_RE = /^(?:before|after|then|now)$/i;
  // "X vs Y …": the two names a "Name: …" line can label.
  const VS_RE = /^\s*([A-Z][\w'’.-]+(?:\s+[A-Z][\w'’.-]+){0,2})\s+(?:vs\.?|versus|v\.?)\s+([A-Z][\w'’.-]+(?:\s+[A-Z][\w'’.-]+){0,2})\b/;
  const NAME_LINE_RE = /^\s*([A-Z][\w'’.-]+(?:\s+[A-Z][\w'’.-]+){0,2})\s*:\s*(.+)$/;
  const PIC_SIDE_RE = side => new RegExp(`[([]\\s*(?:pic|pics|photo|picture|image|img)s?\\s*(?:on\\s+the\\s+)?${side}\\s*[:\\-–—]\\s*([^)\\]]+)[)\\]]`, 'i');
  const looksLikeName = text => /^[A-Z][\w'’.-]+(?:\s+[A-Z][\w'’.-]+){0,3}$/.test(clean(text)) && !/\d/.test(text);
  // "Keaton Wagler on 2026 draft night" -> "Keaton Wagler".
  const personOf = text => clean(String(text || '').replace(/\s+(?:on|at|in|during|after|before|from|celebrating|holding|wearing|with|at the)\b.*$/i, '').replace(/['’]s\b.*$/, ''));
  function readVersus(brief) {
    const raw = String(brief || '').replace(/\r/g, '');
    const sides = { left: { name: '', facts: [], state: false }, right: { name: '', facts: [], state: false } };
    let side = null;
    let vs = null;
    let vsLine = '';
    raw.split('\n').forEach(line => {
      const bare = line.replace(NOTE_RE, ' ');
      if (!clean(bare)) return;
      if (!vs && !SIDE_RE.test(bare)) {
        const v = bare.match(VS_RE);
        if (v) { vs = [clean(v[1]), clean(v[2])]; vsLine = clean(bare.replace(/^\s*(?:headline|title)\s*:\s*/i, '')); side = null; return; }
      }
      const m = bare.match(SIDE_RE);
      if (m) {
        side = SIDE_OF(m[1]);
        const rest = clean(m[2]);
        if (STATE_RE.test(m[1].trim())) {
          sides[side].state = true;
          if (!sides[side].name) sides[side].name = m[1].trim().replace(/^\w/, c => c.toUpperCase());
          if (rest) sides[side].facts.push(stripBullet(rest));
          return;
        }
        // "Ja'Marr Chase - 1,708 yards": the name, then that side's fact.
        const split = rest.match(/^(.+?)\s+[-–—]\s+(.+)$/);
        if (split && looksLikeName(split[1]) && !sides[side].name) { sides[side].name = clean(split[1]); sides[side].facts.push(stripBullet(split[2])); return; }
        if (rest && looksLikeName(rest) && !sides[side].name) sides[side].name = rest;
        else if (rest) sides[side].facts.push(stripBullet(rest));
        return;
      }
      // "Jokic: 26.4 PPG" under "Jokic vs Embiid": that name's side.
      const nl = vs && bare.match(NAME_LINE_RE);
      if (nl) {
        const low = t => clean(t).toLowerCase();
        const label = low(nl[1]);
        const k = low(vs[0]).includes(label) || label.includes(low(vs[0])) ? 'left' : low(vs[1]).includes(label) || label.includes(low(vs[1])) ? 'right' : '';
        if (k) { side = k; if (!sides[k].name) sides[k].name = clean(nl[1]); sides[k].facts.push(stripBullet(nl[2])); return; }
      }
      // Another label ends a side ("Headline:", "Caption:", "Slide 3:").
      if (/^\s*[A-Za-z][A-Za-z ]{1,20}:\s*/.test(bare) && !BULLET_RE.test(bare)) { side = null; return; }
      if (side) { const fact = stripBullet(bare); if (fact) sides[side].facts.push(fact); }
    });
    ['left', 'right'].forEach(k => { if (!sides[k].name) { const m = raw.match(PIC_SIDE_RE(k)); if (m) sides[k].name = personOf(m[1]); } });
    if (!sides.left.facts.length || !sides.right.facts.length) return null;
    const headline = clean((raw.match(/^\s*(?:headline|title)\s*:\s*(.+)$/im) || [])[1] || '') || vsLine;
    const out = ({ name, facts, state }) => ({ name, facts: facts.slice(0, 5), ...(state ? { state: true } : {}) });
    return { headline, a: out(sides.left), b: out(sides.right) };
  }
  // One person per subject: "X and Y", "X & Y", "X / Y", "X vs Y" -> [X, Y].
  function peopleIn(name) {
    return clean(name).split(/\s+(?:and|&|vs\.?|versus|v\.?|with)\s+|\s*[\/,;|+]\s*/i).map(clean).filter(Boolean);
  }
  // A document with several posts ("POST 2" lines). -> [{ index, n, title, text }]
  // (one entry, the whole brief, when it has no post markers).
  function readPosts(brief) {
    const lines = String(brief || '').replace(/\r/g, '').split('\n');
    // One post (no "POST N" lines): the whole brief.
    if (!lines.some(line => POST_RE.test(line))) return [{ index: 0, n: 1, title: '', text: lines.join('\n') }];
    const posts = [];
    let cur = { n: 1, head: '', lines: [] };
    lines.forEach(line => {
      const m = line.match(POST_RE);
      if (m) {
        // A doc's own heading above its first "POST 1" (one or two short
        // lines, no slide or cover) names the doc, not a post of its own.
        const filled = cur.lines.map(clean).filter(Boolean);
        const heading = !posts.length && filled.length <= 2 && filled.every(l => l.length <= 90 && !SLIDE_RE.test(l) && !COVER_RE.test(l) && !/https?:\/\//.test(l));
        if ((filled.length && !heading) || posts.length) posts.push(cur);
        cur = { n: Number(m[1]), head: clean(m[2]), lines: [] };
        return;
      }
      cur.lines.push(line);
    });
    posts.push(cur);
    return posts.filter(post => post.lines.some(l => clean(l)) || post.head).map((post, index) => {
      // The post's title: its POST line's own words, else its first slide's title.
      const secs = post.head ? [] : readSections(post.lines.join('\n'));
      const first = clean(stripInstructions(post.lines.join('\n')).split('\n').find(l => clean(l)) || '');
      const cover = first.match(COVER_RE);
      const title = post.head || secs[0]?.title || (cover ? clean(cover[1] || '') : '') || first;
      return { index, n: post.n, title: clean(title).slice(0, 120), text: post.lines.join('\n') };
    });
  }
  // The names a "both" photo direction means: the full names the post uses
  // whose surname is in the slide's title ("… Brunson Exchange …").
  function bothPeople(title, postText) {
    const head = ` ${clean(title).toLowerCase().replace(/[^a-z0-9' -]+/g, ' ')} `;
    const names = [...new Set(namesIn(postText).filter(name => name.split(' ').length >= 2 && name.split(' ').length <= 3))];
    const hit = names.filter(name => head.includes(` ${name.split(' ').pop().toLowerCase().replace(/['’]s$/, '')} `) || head.includes(` ${name.split(' ').pop().toLowerCase()}'s `));
    return [...new Set(hit)].slice(0, 2);
  }
  function readSections(brief, { post = 0 } = {}) {
    const posts = readPosts(brief);
    const source = posts.length > 1 ? posts[Math.max(0, Math.min(posts.length - 1, Number(post) || 0))].text : String(brief || '');
    const raw = source.replace(/\r/g, '').split('\n');
    // Covers and number-less "Slide …" lines count only beside numbered slides.
    const numbered = raw.some(line => SLIDE_RE.test(line));
    const sections = [];
    let cur = null;
    let lastN = 0;
    // Directions above the first slide ("Cover image: X") belong to it.
    const before = [];
    const start = (n, title) => { cur = { n, title: title || '', lines: sections.length ? [] : before.splice(0) }; sections.push(cur); lastN = n; };
    raw.forEach(line => {
      if (!cur && numbered && clean(line) && isDirectionLine(clean(line))) { before.push(line); return; }
      let m = line.match(SLIDE_RE);
      if (m) { start(slideNo(m[1]), m[2]); return; }
      if (numbered) {
        m = line.match(COVER_RE);
        if (m && !sections.some(sec => sec.n === 1)) { start(1, m[1] || ''); return; }
        m = line.match(SLIDE_BARE_RE);
        if (m && !/[.!]$/.test(m[1])) { start(lastN + 1, m[1]); return; }
      }
      if (cur && clean(line)) cur.lines.push(line);
    });
    return sections.map(section => {
      // A direction on the header line itself ("SLIDE 3 Image- X").
      let head = stripInlineHighlight(section.title.replace(NOTE_RE, ' ')).replace(/^\s*\/\/\s*/, '');
      const dirLines = [];
      const tail = head.match(PHOTO_TAIL_RE);
      if (tail) { dirLines.push(`Image: ${tail[1]}`); head = head.slice(0, tail.index); }
      if (isPhotoLine(head)) { dirLines.push(head); head = ''; }
      const directions = readDirections([section.title.match(NOTE_RE)?.join(' ') || '', ...dirLines, ...section.lines].join('\n'));
      const body = stripInstructions(section.lines.join('\n')).split('\n');
      const tweets = [...new Set((body.join('\n').match(URL_RE) || []).map(url => url.replace(/[.,;:!?]+$/, '')).filter(isTweet))];
      // A dash line under a quote is its attribution ("— Name"), not a bullet: its dash stays.
      const kept = body.filter(line => clean(line));
      const rows = kept.map((line, i) => (/^\s*[-–—~]+\s*[A-Z]/.test(line) && i > 0 && /["”]\s*$/.test(kept[i - 1]) ? clean(line) : stripBullet(line)))
        .filter(Boolean).filter(row => !/^https?:\/\/\S+$/.test(row));
      let title = clean(head).replace(/^[-–—:]\s*/, '').replace(/\s*[-–—:]$/, '');
      const label = SLIDE_LABEL_RE.test(title) ? title.toLowerCase() : '';
      if (label) title = '';
      // A slide of headed groups with no title of its own keeps no title (its
      // first group head is not a headline).
      const groupsOnly = !title && rows.length >= 4 && readGroups(rows.join('\n'))?.title === '';
      if (!groupsOnly) title = (title || rows.shift() || '').replace(LABEL_LEAD_RE, '');
      if (directions.photo?.both && !directions.photo.people.length) directions.photo.people = bothPeople(title, source);
      // raw: the slide's lines as written (directions out), for its table: the
      // rows above are cleaned and bullet-stripped, which turned "— 1" into "1".
      // Only a bullet mark comes off ("- 1. Joe Burrow - Bengals" is still a
      // numbered row); a cell that is only a dash or a dash and a number
      // ("— 1", "-") stays as typed.
      const rawLines = body.map(line => (/^\s*[-–—]+\s*\d{0,3}\s*$/.test(line) ? line : line.replace(BULLET_RE, '')));
      return { n: section.n, title, label, bullets: rows.slice(0, 40), text: [title, ...rows].join('\n'), raw: rawLines.join('\n'), tweets, directions };
    }).filter(section => section.title || section.tweets.length || section.bullets.length)
      // A cover beside "SLIDE 1": number the slides in order.
      .map((section, i, all) => (new Set(all.map(sec => sec.n)).size < all.length ? { ...section, n: i + 1 } : section));
  }
  // -> { headline, bullets } for a headline + bullet facts brief, else null.
  function readBullets(brief) {
    const lines = String(brief || '').replace(/\r/g, '').split('\n').map(line => line.trimEnd()).filter(line => clean(line));
    if (lines.length < 3) return null;
    const marked = lines.slice(1).filter(line => BULLET_RE.test(line) && !/^\s*-\s*\d/.test(line));
    if (marked.length < 2 || BULLET_RE.test(lines[0])) return null;
    const headline = clean(lines[0].replace(/^\s*headline\s*:\s*/i, '')).replace(/[:\-–]\s*$/, '');
    return headline.length >= 6 ? { headline, bullets: lines.slice(1).map(stripBullet).filter(Boolean).slice(0, 12) } : null;
  }
  // An ALL-CAPS headline in Title Case (acronyms kept); others as typed.
  // The person's casing is their copy (owner: words verbatim, never
  // reworded): an ALL CAPS headline stays ALL CAPS ("EVERY TEAM'S BIGGEST
  // NEED", "WR2"), never "Every Team'S Biggest Need" / "Wr2". The templates
  // set their own case where the brand asks for it.
  function recase(text) {
    return clean(text);
  }
  // One bullet fitted to a row: the whole line, else without its trailing
  // "who/which" clause, else without a leading "When/Before ..." clause, else
  // cut at a clause or word boundary (no ellipsis).
  const ROW_STOP = /^(?:a|an|the|of|in|on|at|to|for|with|from|by|and|or|but|who|which|that|then|as|into|her|his|their)$/i;
  function fitRow(text, max = 64) {
    let value = clean(text).replace(/[.;]+$/, '');
    if (value.length <= max) return value;
    const tries = [
      value.replace(/,\s+(?:who|which|where|whose)\b.*$/i, ''),
      value.replace(/^(?:when|before|after|while|although|though|since|as|once|until)\b[^,]{3,80},\s*/i, ''),
      value.replace(/,\s+(?:then|now|aged|age|who)\b[^,]*,/i, ''),
    ].map(v => v.replace(/^([a-z])/, c => c.toUpperCase()));
    const fit = tries.find(v => v.length <= max && v.length >= 12 && v !== value);
    if (fit) return fit;
    const short = tries.reduce((a, b) => (b.length < a.length && b.length >= 12 ? b : a), value);
    value = short;
    const cutAt = value.lastIndexOf(', ', max);
    let out = cutAt >= max * 0.6 ? value.slice(0, cutAt) : value.slice(0, max + 1).replace(/\s+\S*$/, '');
    const words = out.split(' ');
    while (words.length > 2 && ROW_STOP.test(words[words.length - 1].replace(/[,;:]$/, ''))) words.pop();
    out = words.join(' ').replace(/[,;:\-–]+$/, '');
    return out.length >= 6 ? out : value.slice(0, max);
  }
  // Names, one line and one sentence at a time (never across a break or out
  // of an ALL-CAPS line), without sentence starters ("When Azzi" -> "Azzi").
  const NAME_LEAD = /^(?:when|before|after|while|then|since|as|in|on|at|her|his|she|he|they|their|it|its|but|and|so|if|once|until|during|with|by|for|from|the|a|an|this|that|these|those|eventually|today|tonight|now|also|meanwhile|however|slide|facts?|things|why|how|what|inside|meet|headline)$/i;
  function namesIn(raw) {
    const out = [];
    String(raw || '').replace(URL_RE, ' ').split(/\n|(?<=[.!?;:])\s+|\s+[-–—•]\s+/).forEach(part => {
      const line = clean(part);
      if (!line || (line === line.toUpperCase() && /[A-Z]{3}/.test(line))) return;
      for (const m of line.matchAll(/\b[A-Z][a-zA-Z'’.-]+(?:\s+[A-Z][a-zA-Z'’.-]+)*/g)) {
        // A possessive ends a name ("Warriors' Steph Curry" -> "Warriors", "Steph Curry").
        const runs = [[]];
        m[0].split(/\s+/).forEach(w => {
          runs[runs.length - 1].push(w.replace(/['’]s?$/i, '').replace(/[.]+$/, ''));
          if (/[a-z]['’]s?$/i.test(w) && !/^[A-Z]['’]$/.test(w)) runs.push([]);
        });
        runs.forEach(words => {
          while (words.length && NAME_LEAD.test(words[0])) words.shift();
          const name = words.join(' ');
          if (name.length >= 3 && name !== name.toUpperCase()) out.push(name);
        });
      }
    });
    return out;
  }

  // The Social templates that answer an ask, best first ([] = no lock).
  function askTemplates(ask) {
    if (!ask) return [];
    const quoteFits = ask.quotes[0] && chunkWords(ask.quotes[0].text.replace(/[.,;:!]+$/, ''), 18, 3).length;
    switch (ask.format) {
      case 'listicle': return ask.grid ? ['power-rankings', 'listicle-type-2', 'listicle-type-1']
        : ask.table && ask.table.rows[0]?.cells.length >= 2 ? ['listicle-type-1', 'listicle-type-2'] : ['listicle-type-2', 'listicle-type-1'];
      case 'stat-rows': return ['stat-table', 'listicle-type-1'];
      case 'panels': return ['three-up', 'asap-template-1', 'cover'];
      case 'two-quote': return ['double-entity-quote'];
      // A quote with its speaker: the Quote Card prints it whole with the
      // name; it leads when the quote is too long for the big-word Quote or
      // the slide is part of a carousel (its words must stay as written).
      case 'quote': {
        const said = ask.quotes[0];
        if (said?.name && (!quoteFits || ask.section)) return ['quote-card', 'long-quote', 'quote'];
        const base = quoteFits || !ask.quotes.length ? ['quote', 'long-quote'] : ['long-quote', 'quote'];
        return said?.name ? [...base, 'quote-card'] : base;
      }
      case 'groups': return ['multi-panel', 'asap-template-1'];
      case 'bracket': return ['bracket', 'asap-template-1', 'cover'];
      case 'question': return ['question', 'cover'];
      case 'comparison': return ['stats-double-ent'];
      case 'stats': return ask.stats.length >= 4 || ask.stats.some(stat => stat.value.length >= 5) || ask.needsResearch ? ['player-stat-line', 'stats-single-ent'] : ['stats-single-ent', 'player-stat-line'];
      case 'result': return ['team-record'];
      case 'timeline': return ['asap-template-1'];
      case 'bullets': return ['asap-template-1', 'cover'];
      case 'story': return ['cover', 'asap-template-1'];
      case 'tweet': return ask.tweets >= 2 ? ['twitter-multi', 'twitter-quote'] : ['twitter-quote'];
      default: return [];
    }
  }

  // The person the brief is about: the name its headline holds (the headline
  // may be ALL CAPS), else the most named one, first seen first.
  // An ALL-CAPS headline's lead name: its first words up to a possessive or
  // a verb ("CAITLIN CLARK'S ROOKIE YEAR" -> "Caitlin Clark").
  const HEAD_STOP = /^(?:is|are|was|were|went|goes|has|had|have|signs?|signed|wins?|won|gets?|got|makes?|made|named|returns?|joins?|learned|learns|becomes?|became|in|on|at|to|for|with|from|and|the|a|an|of|big|new|back|out|after|before|moment|career|rookie|season|year|night|day|game|story|life|journey)$/i;
  function headLead(headline) {
    const value = clean(headline);
    if (!value || value !== value.toUpperCase()) return '';
    const out = [];
    for (const word of value.split(' ')) {
      const bare = word.replace(/['’]S$/i, '').replace(/[^A-Za-z'’.-]/g, '');
      if (!bare || HEAD_STOP.test(bare) || /\d/.test(word) || out.length >= 3) break;
      out.push(bare.charAt(0) + bare.slice(1).toLowerCase());
      if (/['’]S$/i.test(word)) break;
    }
    return out.length >= 2 ? out.join(' ') : '';
  }
  function mainName(names, headline) {
    const lead = headLead(headline);
    if (lead && !names.some(name => name.toLowerCase().includes(lead.toLowerCase()) && name.length > lead.length)) return lead;
    if (!names.length) return '';
    const head = ` ${clean(headline).toLowerCase().replace(/[^a-z0-9' -]+/g, ' ')} `;
    const count = name => names.filter(n => n === name || n.split(' ').includes(name) || name.split(' ').includes(n)).length;
    const inHead = head.trim() ? names.filter(name => head.includes(` ${name.toLowerCase()} `)) : [];
    const pool = inHead.length ? inHead : names;
    return [...pool].sort((a, b) => count(b) - count(a) || names.indexOf(a) - names.indexOf(b))[0];
  }
  // A carousel brief ("SLIDE 1 - …", "SLIDE 2 - …") is read by its first
  // slide; every slide keeps its own title and bullets (ask.sections).
  // The league a brief names (NFL / NBA / MLB / NHL / WNBA), or ''.
  function leagueIn(text) {
    const m = String(text || '').match(/\b(nfl|nba|mlb|nhl|wnba)\b/i);
    return m ? m[1].toLowerCase() : '';
  }
  // Several players' stat lines with the same numbers: "Brown 25/11/5,
  // Edgecombe 21/3/5" or one a line "Tyrese Maxey: 31 PTS, 5 REB, 8 AST".
  // -> { league, columns, rows: [{ name, stats }] } | null (2-5 rows).
  function readStatRows(text) {
    const src = String(text || '').replace(URL_RE, ' ');
    let rows = [];
    const SLASH = /([A-Z][A-Za-z'’.-]+(?:\s+(?:[A-Z][A-Za-z'’.-]+|Jr\.?|Sr\.?|II|III)){0,2})\s*[:(\-–]?\s*(\d{1,3}(?:\.\d)?(?:\s*\/\s*\d{1,3}(?:\.\d)?){1,3})(?![\d/])/g;
    for (const m of src.matchAll(SLASH)) rows.push({ name: clean(m[1]), stats: m[2].split('/').map(v => v.trim()) });
    let columns = null;
    const hint = src.match(/\b([A-Za-z]{1,4})\s*\/\s*([A-Za-z]{1,4})(?:\s*\/\s*([A-Za-z]{1,4}))?(?:\s*\/\s*([A-Za-z]{1,4}))?\b/);
    if (hint) {
      const codes = hint.slice(1).filter(Boolean).map(statCodeOf);
      if (codes.length >= 2 && codes.every(Boolean)) columns = codes;
    }
    if (rows.length < 2) {
      // One player a line, each with the same labelled stats.
      rows = [];
      const labelled = [];
      src.split('\n').forEach(line => {
        const stats = statTokens(line);
        const name = clean(line.slice(0, stats[0]?.at ?? 0).replace(/^[-•*\d.)\s]+/, '').replace(/[:\-–—,]+\s*$/, ''));
        if (stats.length >= 2 && /^[A-Z]/.test(name) && name.split(' ').length <= 4) {
          rows.push({ name, stats: stats.map(st => st.value) });
          labelled.push(stats.map(st => st.label).join('/'));
        }
      });
      if (rows.length >= 2 && new Set(labelled).size === 1) columns = labelled[0].split('/');
      else rows = [];
    }
    if (rows.length < 2) {
      // Two or more players on one line with the same 2-4 labelled stats
      // ("LeBron 27.1 PPG 7.4 RPG 7.3 APG, Jordan 30.1 PPG 6.2 RPG 5.3 APG").
      // Exactly 4 shared stats is the Head-to-Head (readStatsAsk h2h); 2-3 were
      // read as one player's line and lost the other player (audit 2026-12-04).
      const runs = [];
      statTokens(src).forEach(token => {
        const last = runs[runs.length - 1];
        const gap = last ? src.slice(last.end, token.at) : 'x';
        if (last && !/[A-Za-z]/.test(gap.replace(/\b(?:and|with)\b/gi, ''))) { last.stats.push(token); last.end = token.end; } else runs.push({ start: token.at, end: token.end, stats: [token] });
      });
      const inline = runs.map((run, i) => ({ name: nameBefore(src.slice(i ? runs[i - 1].end : 0, run.start)), stats: run.stats.map(s => s.value), labels: run.stats.map(s => s.label).join('/') }))
        .filter(run => run.stats.length >= 2 && run.stats.length <= 4);
      const names = inline.map(run => run.name.toLowerCase());
      const properName = name => /^[A-Z][\w'’.-]*(?:\s+[A-Z][\w'’.-]*){0,2}$/.test(name);
      if (inline.length >= 2 && new Set(inline.map(run => run.labels)).size === 1 && inline.every(run => properName(run.name)) && new Set(names).size === names.length) {
        rows = inline.map(run => ({ name: run.name, stats: run.stats }));
        columns = inline[0].labels.split('/');
      }
    }
    const width = rows[0]?.stats.length || 0;
    // Every row kept: a longer table is split over slides, never cut to 5.
    rows = rows.filter(row => row.stats.length === width);
    if (rows.length < 2 || width < 1 || width > 4) return null;
    const league = leagueIn(src) || 'nba';
    const DEFAULTS = { nba: ['PTS', 'REB', 'AST', 'STL'], wnba: ['PTS', 'REB', 'AST', 'STL'], nfl: ['YDS', 'TD', 'INT', 'RTG'], mlb: ['H', 'HR', 'RBI', 'R'], nhl: ['G', 'A', 'PTS', 'SOG'] };
    if (!columns || columns.length !== width) columns = (DEFAULTS[league] || DEFAULTS.nba).slice(0, width);
    return { league, columns, rows };
  }

  // opts.post: which post of a several-post document (0 = the first).
  // opts.last: the slide is the carousel's last (a question there closes it).
  function readAsk(brief, { post = 0, last = false } = {}) {
    const posts = readPosts(brief);
    const pick = posts.length > 1 ? posts[Math.max(0, Math.min(posts.length - 1, Number(post) || 0))].text : String(brief || '');
    const full = stripInstructions(pick);
    const sections = readSections(pick);
    const own = sections.length ? null : readBullets(full);
    // A slide's table is read from its lines as written: the slide text is
    // cleaned and bullet-stripped, which turned "— 1" into "1" / "- 1".
    const slideTable = sections.length ? readTable(sections[0].raw) : null;
    if (slideTable && !slideTable.title) slideTable.title = sections[0].title;
    const ask = readOneAsk(sections.length ? sections[0].text : full, sections.length ? { headline: sections[0].title, bullets: sections[0].bullets, section: true, label: sections[0].label || '', n: sections[0].n, last: last === true || undefined, ...(slideTable ? { table: slideTable } : {}) } : own);
    ask.sections = sections;
    ask.directions = sections.length ? sections[0].directions : readDirections(pick);
    ask.posts = posts.length > 1 ? posts.map(({ index, n, title }) => ({ index, n, title })) : [];
    return ask;
  }
  // Two to four headed groups, each with its own lines:
  //   "1. Team" / "They receive:" / lines ...   (numbered heads)
  //   "EAST" / lines ... "WEST" / lines ...      (ALL-CAPS heads)
  //   "Option A:" / lines ...                    (heads ending in a colon)
  // opts.title: the slide title (never a group). -> { title, sections } | null
  function readGroups(text, { title = '' } = {}) {
    const lines = String(text || '').replace(/\r/g, '').split('\n').map(line => stripBullet(line)).filter(Boolean)
      .filter(line => !/^https?:\/\/\S+$/.test(line));
    let body = lines;
    let head = clean(title);
    if (head && body.length && foldText(body[0]) === foldText(head)) body = body.slice(1);
    const NUM = /^#?(\d{1,2})[.)]\s+(.{2,40})$/;
    const capsHead = line => line.length <= 40 && /[A-Z]{2}/.test(line) && line === line.toUpperCase() && !/[.!?]$/.test(line) && !/\d{2,}/.test(line);
    const colonHead = line => line.length <= 40 && /:$/.test(line) && !/^(?:they|he|she|it|we|you)\b/i.test(line);
    const build = isHead => {
      const groups = [];
      let lead = [];
      body.forEach(line => {
        if (isHead(line)) { groups.push({ head: line, sub: '', lines: [] }); return; }
        if (!groups.length) { lead.push(line); return; }
        const g = groups[groups.length - 1];
        if (!g.lines.length && !g.sub && line.length <= 40 && /:$/.test(line)) { g.sub = line; return; }
        g.lines.push(line);
      });
      return { lead, groups };
    };
    // A label line that repeats ("They receive:", "Outgoing:"): the short
    // line right above each one heads a group ("Northfield Comets").
    const labelCount = new Map();
    body.forEach(line => { if (line.length <= 40 && /:$/.test(line)) labelCount.set(foldText(line), (labelCount.get(foldText(line)) || 0) + 1); });
    const labelHeads = new Set();
    body.forEach((line, i) => {
      const next = body[i + 1];
      if (next && (labelCount.get(foldText(next)) || 0) >= 2 && line.length <= 40 && !/[.!?:]$/.test(line) && !labelCount.has(foldText(line))) labelHeads.add(i);
    });
    for (const mode of ['num', 'caps', 'colon', 'label']) {
      if (mode === 'label' && labelHeads.size < 2) continue;
      let at = -1;
      const isHead = mode === 'num' ? line => NUM.test(line) && !/[.!?]$/.test(line) : mode === 'caps' ? capsHead : mode === 'colon' ? colonHead
        : () => { at += 1; return labelHeads.has(at); };
      const { lead, groups } = build(isHead);
      if (groups.length < 2 || groups.length > 4) continue;
      if (groups.some(g => g.lines.length < 1 || g.lines.length > 6 || g.lines.some(line => line.length > 70))) continue;
      // Numbered heads must count 1, 2, 3 ... (a ranking's notes are a list).
      if (mode === 'num' && !groups.every((g, i) => Number(g.head.match(NUM)[1]) === i + 1)) continue;
      if (mode === 'caps' && groups.every(g => g.lines.every(capsHead))) continue;
      if (!head && lead.length === 1 && lead[0].length <= 80) head = lead[0];
      else if (lead.length) continue; // loose lines no group owns would be lost
      return {
        title: head,
        sections: groups.map(g => ({ head: mode === 'colon' ? g.head.replace(/:$/, '') : g.head, sub: g.sub, lines: g.lines })),
      };
    }
    return null;
  }
  // A closing question to the audience: the headline is the question with at
  // most one line, or a short slide that ends on one. -> { title, body, question } | null
  // "Who wins it? Tell us below!" (a call to comment after the question).
  const CTA_RE = /\b(?:comment|comments|tell us|let us know|let me know|drop (?:a|your|it)|sound off|below|vote|reply|share your|your (?:take|pick|picks|thoughts|turn|call|verdict)|over to you|you decide|what do you think|who you got)\b/i;
  const asksQuestion = value => /\?\s*$/.test(value) || (/\?\s+[^?]{2,60}[!.]?\s*$/.test(value) && CTA_RE.test(value.split('?').pop()));
  function readQuestion(shape, text) {
    const head = clean(shape?.headline || '');
    const bullets = (shape?.bullets || []).map(clean).filter(Boolean);
    const lastOf = list => list[list.length - 1];
    if (head && asksQuestion(head) && bullets.length <= 1 && head.length <= 200) return { title: '', body: bullets[0] || '', question: head };
    if (head && bullets.length && bullets.length <= 2 && asksQuestion(lastOf(bullets)) && lastOf(bullets).length <= 200) {
      return { title: head, body: bullets.length === 2 ? bullets[0] : '', question: lastOf(bullets) };
    }
    if (!head) {
      const lines = String(text || '').split('\n').map(clean).filter(Boolean);
      if (lines.length && lines.length <= 3 && asksQuestion(lastOf(lines)) && lines.join(' ').length <= 320) {
        return { title: lines.length === 3 ? lines[0] : '', body: lines.length >= 2 ? lines[lines.length - 2] : '', question: lastOf(lines) };
      }
    }
    return null;
  }
  // A question leads only on a closing slide: a QUESTION / CTA label, the
  // carousel's last slide, or a call to comment. A question used as a hook
  // ("Can anyone stop them?") keeps its own template; Question is offered after it.
  const questionLeads = (question, shape, raw) => Boolean(question) && (
    /^(?:question|cta|closer|closing|end|ending|outro)$/i.test(shape?.label || '') || shape?.last === true
    // A later slide that is only the question (slide 1's question is a hook).
    || (shape?.section && Number(shape.n) > 1 && !question.title && !question.body)
    || CTA_RE.test(`${question.title} ${question.question} ${question.body}`) || /\b(?:closing question|call to action|cta)\b/i.test(String(raw || '')));
  function readOneAsk(brief, shape = null) {
    const raw = String(brief || '');
    const text = clean(raw.replace(URL_RE, ' '));
    const labelled = raw.match(/^\s*headline\s*:\s*(.+)$/im);
    const ask = (labelled ? clean(labelled[1]) : text.slice(0, 240)).toLowerCase();
    const table = shape?.table || readTable(raw);
    const quotes = readQuotes(raw, { title: shape?.headline || '' });
    const { stats, h2h, subject: statSubject } = readStatsAsk(raw.replace(URL_RE, ' '));
    const record = readRecord(text.replace(/["“][^"”]*["”]/g, ' '));
    const timeline = readTimeline(raw);
    const tweets = (raw.match(URL_RE) || []).filter(isTweet).length;
    const nMatch = ask.match(new RegExp(`\\b(?:top|best|worst|biggest|greatest|a top)\\s+${NUMW}\\b`))
      || ask.match(new RegExp(`\\b${NUMW}\\s+of them\\b`))
      || ask.match(new RegExp(`\\b${NUMW}\\s+(?:best|greatest|worst|biggest|top)\\b`))
      || ask.match(new RegExp(`\\b${NUMW}\\s+(?:[a-z]+\\s+)?(?:${LIST_NOUNS})\\b`));
    const listAsk = /\blisticle\b|\branked list\b|\brank(?:ed|ings?)?\b|\bpower rankings?\b|\bladder\b|\bcountdown\b|\bmvp race\b|\bheisman watch\b|\bstandings\b/.test(ask)
      || Boolean(nMatch && /\b(?:top|best|worst|biggest|greatest|of them|ranked|listicle)\b|\b(?:rookies|players|qbs|quarterbacks|guys|hitters|pitchers|receivers|sluggers|candidates|contracts)\b/.test(ask));
    const statWord = /\bstats?\b|\bstat line\b|\bbox score\b|\bby the numbers\b/.test(ask);
    const quoteWord = /\bquotes?\b/.test(ask);
    const compareWord = /\bcompare\b|\bcompared\b|\bvs\.?\b|\bversus\b|\bhead to head\b|\bh2h\b|\bwho'?s better\b|\bby the numbers\b/.test(ask);
    const NAME_SKIP = /^(?:breaking|headline|is|game|the|fans|rank|top|make|nfl|nba|wnba|mlb|nhl|cfb|ap|pl|f1|atp|wta|use|need|give|story|sport)$/i;
    const names = namesIn(raw)
      .map(name => name.split(/\s+/).filter(word => !NAME_SKIP.test(word)).join(' '))
      .filter(name => name.length >= 3 && name !== name.toUpperCase());
    let format = 'open';
    let n = nMatch ? toNum(nMatch[1]) : null;
    // Several players with the same stat line (the Stat Table).
    const statRows = readStatRows(raw);
    // A whole league's power rankings (the grid): a league or a week is named
    // and no short top N; a pasted list must be long (a top 5 stays a list).
    const gridLeague = leagueIn(raw);
    const grid = /\bpower rankings?\b/.test(ask) && !(n && n < 12) && (!table || table.rows.length >= 10) && Boolean(gridLeague && gridLeague !== 'wnba' || /\bweek \d{1,2}\b/.test(ask))
      ? { league: gridLeague && gridLeague !== 'wnba' ? gridLeague : 'nfl' } : null;
    // Several players, a photo and a line each (an injury report, who is out).
    // Matchups round by round (Team vs Team, three or more): a bracket.
    const T4 = tpl4();
    const bracket = T4 ? T4.bracket.parse(raw) : null;
    const bracketGames = bracket ? bracket.sides.reduce((n, side) => n + side.rounds.reduce((m, r) => m + r.games.length, 0), 0) + (bracket.final ? 1 : 0) : 0;
    const groups = readGroups(raw, { title: shape?.headline || '' });
    const question = !table && !quotes.length ? readQuestion(shape, raw) : null;
    const panels = /\binjury report\b|\binjur(?:y|ies) (?:update|list|roundup)\b|\binjured list\b|\bwho(?:'s| is) out\b|\bstatus report\b|\bplayers to watch\b/.test(ask);
    if (bracket && bracketGames >= 3) { format = 'bracket'; }
    else if (statRows && !h2h) { format = 'stat-rows'; }
    else if (grid) { format = 'listicle'; }
    // Groups win over a list read from a number in the copy ("4 picks"); a
    // brief that asks for a ranking by name stays a list.
    else if (groups && !/\blisticle\b|\branked list\b|\brank(?:ed|ings?)?\b|\bcountdown\b|\btop\s+\d/.test(ask)) { format = 'groups'; }
    else if (table) { format = 'listicle'; n = table.rows.length; }
    else if (listAsk) format = 'listicle';
    else if (quotes.length >= 2) format = 'two-quote';
    else if (h2h) format = 'comparison';
    else if (stats.length >= 3) format = 'stats';
    else if (quotes.length === 1) format = 'quote';
    else if (quoteWord && /\b(?:their|each other|both)\b/.test(ask)) format = 'two-quote';
    else if (quoteWord) format = 'quote';
    else if (compareWord && (/\bcompare\b|\bby the numbers\b|\bhead to head\b|\bh2h\b|\bwho'?s better\b/.test(ask) || !stats.length)) format = 'comparison';
    else if (statWord) format = 'stats';
    else if (record) format = 'result';
    else if (/\bfinal score\b|\bscore today\b/.test(ask)) format = 'result';
    else if (panels) format = 'panels';
    else if (timeline || /\btimeline\b|\bthrough the years\b/.test(ask)) format = 'timeline';
    else if (tweets) format = 'tweet';
    // A headline with bullet facts (a Google Doc slide): the bullet card, or a
    // Cover with the headline. A long story with no other shape: a Cover, then
    // the card with its key facts.
    // A carousel slide's title with even ONE line under it ("SLIDE 3 - Our
    // call" / "- Indiana wins the East") is a headline with its facts: both
    // lines are the person's words and both go on the design (QA 2026-11-30).
    const bullets = shape?.bullets || [];
    // A record or score inside one of the bullets ("The Rams are 6-6") is a
    // fact of the story, not the post's subject: the headline's own record
    // still makes it a result (audit 2026-12-04).
    const recordInBulletsOnly = format === 'result' && record && !readRecord(shape?.headline || '');
    if ((format === 'open' || format === 'timeline' || recordInBulletsOnly) && shape?.headline && bullets.length >= (shape.section ? 1 : 2)) format = 'bullets';
    if (question && ['open', 'bullets', 'story'].includes(format) && !tweets && questionLeads(question, shape, raw)) format = 'question';
    else if (format === 'open' && !tweets && text.length >= 200 && (text.match(/[.!?](?:\s|$)/g) || []).length >= 3) format = 'story';
    if (n !== null) n = Math.max(3, Math.min(10, n));
    const needsResearch = format === 'stat-rows' || format === 'groups' || format === 'bracket' || format === 'question' ? false
      : format === 'panels' ? namesIn(raw).length < 2
      : format === 'listicle' && grid ? !(table && table.rows.length >= 8)
      : format === 'listicle' ? !table
      : format === 'two-quote' ? quotes.length < 2
        : format === 'quote' ? !quotes.length
          : format === 'comparison' ? !h2h
            : format === 'stats' ? stats.length < 3
              : format === 'result' ? !record
                : format === 'bullets' || format === 'story' ? false
                : format === 'open' ? /^(?:make|need|give|create|can you|could you|something|please)\b|\b(?:something|post|recap|slate|pls|please)\b/.test(ask)
                  : false;
    const speaker = quotes.find(q => q.name)?.name || '';
    const subject = format === 'listicle' ? ''
      : format === 'comparison' && h2h ? h2h.a.name
        : (format === 'quote' || format === 'two-quote') && speaker ? speaker
          : format === 'stats' || format === 'comparison' ? (names[0] && text.indexOf(names[0]) < text.search(/\d/) ? names[0] : statSubject || names[0] || '')
            : mainName(names, shape?.headline || '') || names[0] || '';
    return {
      format, n: format === 'listicle' ? n : null, locked: !['open', 'timeline', 'tweet'].includes(format), needsResearch,
      table, quotes, stats, h2h, record, timeline, tweets, raw, statRows, grid, subject: clean(subject), subjects: [...new Set(names)].slice(0, 4), topic: topicOf(shape?.headline ? `${clean(subject)} ${shape.headline}` : text),
      headline: shape?.headline ? clean(shape.headline) : (labelled ? clean(labelled[1]) : ''), bullets,
      section: Boolean(shape?.section),
      groups: format === 'groups' ? groups : null,
      bracket: format === 'bracket' ? bracket : null,
      question: question || null,
    };
  }

  // One short example per Social template (shape and tone only; the facts in
  // a design always come from the brief or the research).
  const EXAMPLES = {
    instagram: {
      cover: '{"pills": ["Caitlin Clark", "Is Back"]} for "Caitlin Clark returns from injury"',
      quote: '{"lines": ["We Just", "Find Ways"]} for Mahomes: "We just find ways"',
      'long-quote': '{"text": "I still love this game, and I am not ready to walk away from it yet"}',
      'double-entity-quote': '{"a": {"quote": "He is the best", "name": "LeBron James", "context": ""}, "b": {"quote": "Respect goes both ways", "name": "Stephen Curry", "context": ""}}',
      'stats-single-ent': '{"headline": "Josh Allen", "stats": [{"value": "3,200", "label": "YDS"}, {"value": "28", "label": "TD"}, {"value": "6", "label": "INT"}]}',
      'stats-double-ent': '{"headline": "Mahomes vs Allen", "a": {"name": "Patrick Mahomes", "stats": [4 x {"value", "label"}]}, "b": {same labels}}',
      'player-stat-line': '{"firstName": "Jalen", "lastName": "Brunson", "opponent": "V/S THE CELTICS", "stats": [{"value": "44", "label": "PTS"}, {"value": "9", "label": "AST"}, {"value": "5", "label": "REB"}]}',
      'team-record': '{"record": "31-28", "subline": "CHIEFS OVER BILLS"}',
      'listicle-type-1': 'a top 5 table: title, three column headers, 5 rows with two values each',
      'listicle-type-2': 'a top 7 list: title, 7 rows of name + team/one fact',
      'stat-table': '{"title": "Unstoppable across the board", "league": "nba", "team": "Philadelphia 76ers", "columns": ["PTS", "REB", "AST"], "rows": [{"name": "Jaylen Brown", "stats": ["25", "11", "5"]}, {"name": "VJ Edgecombe", "stats": ["21", "3", "5"]}]} for "Sixers stat leaders tonight: Brown 25/11/5, Edgecombe 21/3/5"',
      'bullets-photo': '{"title": "He had to wait his turn", "bullets": ["Drafted in the *second round* in 2022", "Sat behind a veteran for *two seasons*", "Now he has the job"]}',
      'three-up': '{"title": "The injury report", "panels": [{"name": "Joel Embiid", "caption": "Left knee soreness"}, {"name": "Paul George", "caption": "Low back and sciatica"}]}',
      'power-rankings': '{"title": "NFL Week 9 power rankings", "league": "nfl", "rows": [{"rank": 1, "team": "Bills", "change": "-"}, {"rank": 2, "team": "Bears", "change": "+2"}, ... all 32 teams]}',
      'quote-card': '{"title": "", "quote": "We are not done yet. Not even close.", "speaker": "Dana Reyes", "context": "head coach", "people": ["Dana Reyes"]} for "We are not done yet. Not even close." - Dana Reyes, head coach',
      'multi-panel': '{"title": "Where could he land?", "sections": [{"head": "1. Portland", "sub": "They receive:", "lines": ["Marcus Vell", "2029 first-round pick"]}, {"head": "2. Austin", "sub": "They receive:", "lines": ["Marcus Vell", "Theo Brandt"]}]}',
      bracket: '{"title": "Cup predictions", "sides": [{"name": "", "rounds": [{"name": "Quarterfinals", "games": [{"a": {"seed": "1", "name": "Hawks"}, "b": {"seed": "8", "name": "Owls"}, "winner": "a", "score": "3-1"}]}]}], "final": {"name": "Final", "label": "", "champion": "Hawks", "games": [one game]}}',
      question: '{"title": "Over to you", "body": "", "question": "Which rookie impressed you most?"}',
      'asap-template-1': '{"title": "Aaron Donald has already completed 2 workouts with Rams", "rows": ["5th August - 1st workout with Rams", "7th August - 2nd workout with Rams"]}; a Google Doc slide "SLIDE 1 - HEADLINE" + bullets -> that headline as the title, one row per bullet',
    },
  };

  // ─── The prompt's template list ──────────────────────────────────────────
  // generateShapes: es-generate TEMPLATES (server only) for Generate's ten.
  // ─── Quote of the Day: the person's words, cut straight from the brief ───
  // No clean(): it turns en / em dashes into "-", and the dash, the quote
  // marks, the casing and the line breaks are the person's own.
  const QOTD_PHRASE = /\bquote[\s-]+of[\s-]+the[\s-]+day\b|\bqotd\b|\bdaily[\s-]+quote\b/i;
  const QOTD_HEADER = 'QUOTE OF THE DAY';
  const QOTD_LIMITS = Object.freeze({ header: 40, quote: 220, attribution: 80 });
  const DASH_START = /^[-–—‒―~]/;
  // Quoted spans, marks included: straight, curly (“…”, „…“), «…».
  const QUOTE_SPANS = [/"[^"]{2,600}"/g, /[“„][^“”„"]{2,600}[”“]/g, /«[^«»]{2,600}»/g];
  // A name: 1-6 capitalised words (initials, Jr., O'Neal, St-Pierre, "de").
  const NAME_WORD = "(?:[A-Z][\\w.'’-]*|[a-z]{1,3}(?=\\s+[A-Z]))";
  const NAME = `${NAME_WORD}(?:\\s+${NAME_WORD}){0,5}`;
  const isName = text => new RegExp(`^${NAME}$`).test(String(text || '').trim());
  const ABBREV_END = /(?:\b(?:Jr|Sr|St|Dr|Mr|Mrs|Ms|Mt|vs)|\b[A-Z])\.$/;
  // Who said it, as typed: cut at the end of its sentence or an instruction
  // ("... – Kobe Bryant. Header in ES Navy"), then its own end punctuation.
  function tidyAttribution(text) {
    let out = String(text || '').split('\n')[0];
    const instruction = out.search(/[,;]?\s*\b(?:header|heading|colou?r|use|make|put)\b\s*[:=]|[,;]\s*(?:and\s+)?(?:use|make|put|set|header|heading|colou?r)\b/i);
    if (instruction > 0) out = out.slice(0, instruction);
    const breaks = /([.!?;|])\s+(?=[A-Z(])/g;
    let m;
    while ((m = breaks.exec(out))) {
      if (m[1] === '.' && ABBREV_END.test(out.slice(0, m.index + 1))) continue;
      out = out.slice(0, m.index);
      break;
    }
    out = out.trim();
    if (/[.,;:]$/.test(out) && !ABBREV_END.test(out)) out = out.slice(0, -1).trim();
    if (out.length > QOTD_LIMITS.attribution) out = out.split(/,\s/)[0].trim();
    return out.length <= QOTD_LIMITS.attribution ? out : '';
  }
  // A name cut from "quote by X" / "X said": the template adds no dash, so
  // it gets the reference's en dash.
  const dashed = name => {
    const who = String(name || '').replace(/^(?:quote\s+of\s+the\s+day|qotd|daily\s+quote)\s+/i, '').trim();
    return who ? `– ${who}` : '';
  };
  // Text after the quote: a typed dash (kept as typed), "said / says / by /
  // per X", "X said", or a bare name. '' when it is none of those.
  function attributionAfter(text) {
    const t = String(text || '').replace(/^\s*,\s*/, '').trim();
    if (!t) return '';
    if (DASH_START.test(t)) {
      const said = tidyAttribution(t);
      return /^[-–—‒―~]+\s*[A-Z0-9“"'‘(]/.test(said) ? said : '';
    }
    let m = t.match(new RegExp(`^(?:said|says|by|per)\\s+(${NAME})`));
    if (m) return dashed(tidyAttribution(m[1]));
    m = t.match(new RegExp(`^(${NAME})\\s+(?:said|says)\\b`));
    if (m) return dashed(tidyAttribution(m[1]));
    const bare = tidyAttribution(t);
    return isName(bare) ? bare : '';
  }
  // The line before the quote: "quote by X:" or "X said:".
  function attributionBefore(text) {
    const line = String(text || '').split('\n').map(s => s.trim()).filter(Boolean).pop() || '';
    let m = line.match(new RegExp(`\\bquote\\s+(?:of\\s+the\\s+day\\s+)?(?:by|from)\\s+(${NAME})\\s*[:\\-–—]?\\s*$`, 'i'));
    if (m) return dashed(m[1].trim());
    m = line.match(new RegExp(`(?:^|[\\s,;:.])(${NAME})\\s+(?:said|says)\\s*[:,\\-–—]?\\s*$`));
    if (m) return dashed(m[1].trim());
    return '';
  }
  // "header: MONDAY MOTIVATION" -> { text, from, to } (the instruction's span).
  function readHeader(source) {
    const m = /\b(?:header|heading)(?:\s+text)?\s*[:=]\s*([^\n]+)/i.exec(source);
    if (!m) return null;
    let text = m[1].split(/\s*[;|]\s*|,\s+|\.\s+(?=[A-Z])/)[0].trim().replace(/[.,]$/, '').trim();
    const marked = text.match(/^["“'‘«„](.+)["”'’»“]$/);
    if (marked) text = marked[1].trim();
    return { text, from: m.index, to: m.index + m[0].length };
  }

  // -> { header, quote, attribution } (every word as typed) or null. null
  // unless the brief asks for a quote of the day (QOTD, daily quote) or the
  // quote comes with who said it, so 'Kelce on retirement: "..."' stays a
  // Player Quote.
  function readQuoteOfTheDay(brief) {
    const source = String(brief ?? '').replace(/\r\n?/g, '\n');
    if (!source.trim()) return null;
    const head = readHeader(source);
    const header = head && head.text && head.text.length <= QOTD_LIMITS.header ? head.text : QOTD_HEADER;
    const asked = QOTD_PHRASE.test(source);
    // The longest quoted span outside the header instruction.
    let best = null;
    QUOTE_SPANS.forEach(re => {
      for (const m of source.matchAll(re)) {
        const from = m.index;
        const to = from + m[0].length;
        if (head && from < head.to && to > head.from) continue;
        if (!best || m[0].length > best.text.length) best = { text: m[0], from, to };
      }
    });
    if (best) {
      const quote = best.text.trim();
      // Same line after the quote; else the next line when it is a dash or a "by X".
      const after = source.slice(best.to);
      const sameLine = after.split('\n')[0];
      let attribution = attributionAfter(sameLine);
      if (!attribution && !sameLine.trim()) {
        const next = (after.split('\n').slice(1).find(line => line.trim()) || '').trim();
        if (DASH_START.test(next) || /^(?:said|says|by|per)\s/.test(next)) attribution = attributionAfter(next);
      }
      if (!attribution) attribution = attributionBefore(source.slice(0, best.from));
      if (!asked && !attribution) return null;
      return { header, quote, attribution };
    }
    // No quote marks: "Quote of the day: <quote> – <name>" (the name is needed:
    // without it the words after the colon may be an instruction).
    if (!asked) return null;
    const phrase = QOTD_PHRASE.exec(source);
    let body = source.slice(phrase.index + phrase[0].length);
    let attribution = '';
    let m = body.match(new RegExp(`^\\s*(?:by|from)\\s+(${NAME})\\s*[:\\-–—]\\s*`));
    if (m) { attribution = dashed(m[1].trim()); body = body.slice(m[0].length); }
    else {
      m = body.match(/^[^\S\n]*(?:[:\-–—]+[^\S\n]*|\n)/);
      if (!m) return null;
      body = body.slice(m[0].length);
      const said = body.match(new RegExp(`^\\s*(${NAME})\\s+(?:said|says)\\s*[:,]\\s*`));
      if (said) { attribution = dashed(said[1].trim()); body = body.slice(said[0].length); }
    }
    const lines = body.split('\n').filter(line => line.trim() && !/^\s*(?:header|heading)(?:\s+text)?\s*[:=]/i.test(line) && !/^\s*(?:header\s+)?colou?r\s*[:=]/i.test(line));
    if (!lines.length) return null;
    let quote = '';
    if (attribution) quote = lines.join('\n').trim();
    else if (lines.length > 1 && DASH_START.test(lines[lines.length - 1].trim())) {
      attribution = attributionAfter(lines[lines.length - 1]);
      quote = lines.slice(0, -1).join('\n').trim();
    } else {
      const text = lines.join('\n');
      // The last " – Name" (a dash with a space before it, never a hyphenated word).
      const dashes = [...text.matchAll(/\s([-–—‒―~]+)\s*(?=[A-Z])/g)];
      const last = dashes[dashes.length - 1];
      if (last) {
        attribution = attributionAfter(text.slice(last.index).trim());
        if (attribution) quote = text.slice(0, last.index).trim();
      }
      if (!attribution) {
        const by = text.match(new RegExp(`,?\\s+(?:said|says|by|per)\\s+(${NAME})\\s*\\.?\\s*$`));
        if (by) { attribution = dashed(by[1].trim()); quote = text.slice(0, by.index).trim(); }
      }
    }
    if (!attribution || quote.length < 2) return null;
    return { header, quote, attribution };
  }

  // The header colour the brief names: a brand colour name (names = the
  // editor's swatch names, e.g. ES Blue, ES Navy, Black, Essentially Golf)
  // written OUTSIDE the quote, the attribution and the header text (a quote
  // that says "Black" is not a colour pick). The first one named wins; the
  // longest name at the same place ("Essentially W NCAA" over "Essentially W").
  function quoteOfTheDayColour(brief, names = [], skip = null) {
    let rest = String(brief ?? '');
    const read = readQuoteOfTheDay(rest);
    const parts = [...(Array.isArray(skip) ? skip : []), ...(read ? [read.quote, read.attribution.replace(/^[-–—‒―~]+\s*/, ''), read.header === QOTD_HEADER ? '' : read.header] : [])];
    parts.filter(part => part && String(part).trim().length >= 2).forEach(part => { rest = rest.split(String(part)).join(' \u0000 '); });
    let hit = null;
    (Array.isArray(names) ? names : []).forEach(name => {
      const key = String(name || '').trim();
      if (!key) return;
      const re = new RegExp(`(?<![\\w])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\w])`, 'i');
      const m = re.exec(rest);
      if (m && (!hit || m.index < hit.at || (m.index === hit.at && key.length > hit.name.length))) hit = { name: key, at: m.index };
    });
    return hit ? hit.name : '';
  }

  // checkFields for Quote of the Day. With the brief: the reader's words
  // replace the AI's; otherwise the AI's quote must be in the brief word for
  // word. headerColor only when the brief names it.
  function checkQuoteOfTheDay(f, brief) {
    const text = value => String(value ?? '').replace(/<[^>]*>/g, '').trim();
    const flat = value => String(value ?? '').replace(/\s+/g, ' ').trim();
    const read = brief ? readQuoteOfTheDay(brief) : null;
    let header;
    let quote;
    let attribution;
    if (read) ({ header, quote, attribution } = read);
    else {
      header = text(f.header) || QOTD_HEADER;
      quote = text(f.quote);
      attribution = text(f.attribution);
      if (brief) {
        const said = flat(brief);
        const inBrief = value => said.includes(flat(value));
        if (quote && !inBrief(quote)) return { error: 'the quote must be copied word for word from the brief (quote marks included); never reword it' };
        if (attribution && !inBrief(attribution)) {
          const name = attribution.replace(/^[-–—‒―~]+\s*/, '').trim();
          if (!name || !inBrief(name)) return { error: 'the attribution must be the name as the brief types it' };
          const typed = said.match(new RegExp(`[-–—‒―~]+\\s*${flat(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
          attribution = typed ? typed[0] : dashed(name);
        }
        if (header !== QOTD_HEADER && !inBrief(header)) header = QOTD_HEADER;
      }
    }
    if (!header || header.length > QOTD_LIMITS.header) return { error: `the Quote of the Day header is 1-${QOTD_LIMITS.header} chars` };
    if (quote.length < 2 || quote.length > QOTD_LIMITS.quote) return { error: `the Quote of the Day quote is 2-${QOTD_LIMITS.quote} chars` };
    if (attribution.length > QOTD_LIMITS.attribution) return { error: `the Quote of the Day attribution is 0-${QOTD_LIMITS.attribution} chars` };
    const asked = typeof f.headerColor === 'string' ? f.headerColor.trim() : '';
    // No brief (Edit with AI asked for it): the editor keeps it only when it
    // is one of its swatch names (frameup-brief-apply.js).
    const headerColor = asked && brief ? quoteOfTheDayColour(brief, [asked], [quote, attribution]) : asked.slice(0, 40);
    const fields = { header, quote, attribution, ...(headerColor ? { headerColor } : {}) };
    return { fields, lines: [header, quote, attribution].filter(Boolean) };
  }

  // ─── The person's own words, found in the brief ──────────────────────────
  // A folded copy of the brief (case, curly quotes, dashes and spaces made
  // even) with a map back to the original characters, so a value the model
  // returns is swapped for the brief's own spelling, casing and line breaks.
  const foldChar = ch => {
    if (/[‘’‚‛′`]/.test(ch)) return "'";
    if (/[“”„‟″]/.test(ch)) return '"';
    if (/[‐-―−]/.test(ch)) return '-';
    const low = ch.toLowerCase();
    return low.length === 1 ? low : ch;
  };
  function briefIndex(brief) {
    const src = String(brief || '').replace(/\r/g, '');
    let flat = '';
    const map = [];
    let space = false;
    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (/\s/.test(ch)) { if (flat && !space) { flat += ' '; map.push(i); space = true; } continue; }
      space = false;
      flat += foldChar(ch);
      map.push(i);
    }
    return { src, flat, map };
  }
  const foldText = value => {
    let out = '';
    let space = false;
    for (const ch of stripTags(String(value ?? '')).trim()) {
      if (/\s/.test(ch)) { if (out && !space) { out += ' '; space = true; } continue; }
      space = false;
      out += foldChar(ch);
    }
    return out.trim();
  };
  // -> the brief's own text for value ('' for an empty value, null when the
  // brief does not have it).
  function fromBrief(value, idx) {
    const want = foldText(value);
    if (!want) return '';
    const at = idx.flat.indexOf(want);
    if (at < 0) return null;
    return idx.src.slice(idx.map[at], idx.map[at + want.length - 1] + 1).trim();
  }
  // (Real tags only: "3 < 5 at half and 7 > 2" is copy, never a tag.)
  const keepLines = value => String(value ?? '').replace(/\r/g, '').split('\n').map(line => stripTags(line).replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');

  // A row the brief asks to highlight: { row, color } -> { row (the table's
  // own name), color (a hex, or a team name the editor turns into its colour) }
  // or null when no row matches.
  function checkHighlight(raw, names) {
    const T4 = tpl4();
    const list = (Array.isArray(names) ? names : []).map(name => clean(name));
    const pick = Array.isArray(raw) ? raw.find(h => h && typeof h === 'object') : raw;
    if (!pick || typeof pick !== 'object' || !list.length) return null;
    const wanted = clean(pick.row ?? pick.name ?? pick.text ?? '');
    if (!wanted) return null;
    const at = T4 ? T4.matchRow(list, wanted) : list.findIndex(name => name.toLowerCase() === wanted.toLowerCase());
    if (at < 0) return null;
    const typed = clean(pick.color ?? pick.colour ?? '').slice(0, 40);
    const hex = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(typed) ? typed.toUpperCase() : (T4 ? T4.colorFor(typed) : '');
    return { row: list[at], color: hex || typed || '#0A7DFA' };
  }

  function checkQuoteCard(f, brief) {
    const T4 = tpl4();
    const unq = value => (T4 ? T4.unquote(value) : String(value || '').trim());
    const idx = brief ? briefIndex(brief) : null;
    let quote = unq(keepLines(f.quote));
    let speaker = clean(f.speaker).replace(/^[-–—~]+\s*/, '');
    let title = clean(f.title);
    let context = clean(f.context);
    if (idx) {
      const q = fromBrief(quote, idx);
      if (q === null) return { error: 'the quote must be copied word for word from the brief; never reword it' };
      quote = unq(q);
      const who = fromBrief(speaker, idx);
      if (!who) return { error: 'the speaker must be the name as the brief types it' };
      speaker = clean(who).replace(/^[-–—~]+\s*/, '');
      // A heading or role the brief does not have is left off (never invented).
      title = fromBrief(title, idx) || '';
      context = fromBrief(context, idx) || '';
    }
    if (quote.length < 8 || quote.length > 360) return { error: 'the quote card needs the quote (8-360 chars)' };
    if (speaker.length < 2 || speaker.length > 40) return { error: 'the quote card needs who said it (2-40 chars)' };
    // A name, not a phrase from a title ("What", "in full").
    const nameWords = speaker.replace(/^(?:coach|dr\.?|mr\.?|mrs\.?|ms\.?)\s+/i, '').split(/\s+/);
    if (nameWords.some(w => !/^[A-Z0-9"“'‘(]/.test(w) && !/^(?:de|da|van|von|del|di|du|le|la|jr\.?|sr\.?)$/i.test(w)) || (nameWords.length === 1 && NOT_A_NAME.test(nameWords[0]))) {
      return { error: 'the speaker must be the name of who said it, as the brief types it' };
    }
    if (title.length > 80) return { error: 'the quote card heading is 0-80 chars' };
    if (context.length > 60) context = '';
    const people = (Array.isArray(f.people) ? f.people : []).map(name => within(name, 2, 40)).filter(Boolean).slice(0, 2);
    // people: only names the plan gave; empty lets the slide's photo note
    // (directions.photo.people) or the speaker fill the photos.
    const fields = { title, quote, speaker, context, people };
    return { fields, lines: [title, quote, speaker, context].filter(Boolean) };
  }

  function checkMultiPanel(f, brief) {
    const idx = brief ? briefIndex(brief) : null;
    const own = (value, what) => {
      if (!idx) return clean(value);
      const hit = fromBrief(value, idx);
      if (hit === null) throw new Error(`${what} "${clean(value).slice(0, 40)}" is not in the brief; copy it word for word`);
      return clean(hit);
    };
    let title = clean(f.title);
    if (idx) title = fromBrief(title, idx) || '';
    if (title.length > 80) return { error: 'the multi-panel heading is 0-80 chars' };
    const list = Array.isArray(f.sections) ? f.sections : [];
    if (list.length < 2 || list.length > 4) return { error: 'the multi-panel needs 2-4 sections' };
    let sections;
    try {
      sections = list.map(section => {
        const s = section && typeof section === 'object' ? section : {};
        const head = own(s.head ?? s.title ?? '', 'the section title');
        const sub = s.sub ? own(s.sub, 'the label line') : '';
        const lines = (Array.isArray(s.lines) ? s.lines : Array.isArray(s.bullets) ? s.bullets : []).map(line => clean(typeof line === 'string' ? line : line?.text)).filter(Boolean).map(line => own(line, 'the line'));
        return { head, sub, lines, team: clean(s.team || '').slice(0, 40) };
      });
    } catch (error) { return { error: error.message }; }
    if (sections.some(s => s.head.length < 2 || s.head.length > 40)) return { error: 'each multi-panel section needs a title of 2-40 chars' };
    if (sections.some(s => s.sub.length > 40)) return { error: 'a multi-panel label line is 0-40 chars' };
    if (sections.some(s => s.lines.length < 1 || s.lines.length > 6 || s.lines.some(line => line.length > 70))) return { error: 'each multi-panel section needs 1-6 lines of 1-70 chars' };
    // A section is a title with its OWN lines: a line that only repeats its
    // title ("Steelers" / "Steelers") is a list of names, not groups.
    if (sections.some(s => s.lines.some(line => foldText(line) === foldText(s.head)))) return { error: 'a multi-panel section repeats its title as a line; a plain list of names is a Ranked List (listicle-type-2)' };
    // Every line of every group the brief holds is on the design (none dropped or cut).
    if (brief) {
      // A line is one of the brief's own lines, whole: never one line cut in
      // two to fit the panel ("Signed a striker from the Bundesliga" / "for a
      // club-record fee."). Too long a line is a different template.
      const whole = String(brief).split('\n').map(line => foldText(line.replace(/^[\s\t]*(?:[•●▪◦‣∙·*]|[-–—](?=\s))\s*/, ''))).filter(Boolean);
      // (A "Team: line" split into the section's title and its line is fine.)
      const bare = text => text.replace(/[^\p{L}\p{N}]+/gu, '');
      const cut = sections.flatMap(sec => sec.lines.map(line => ({ sec, line }))).find(({ sec, line }) => {
        const f = foldText(line);
        if (!f || whole.includes(f)) return false;
        return whole.some(w => w.length > f.length && w.includes(f) && ![foldText(sec.head), foldText(sec.sub)].some(h => h && bare(w.replace(f, '')) === bare(h)));
      })?.line;
      if (cut) return { error: `the line "${cut.slice(0, 40)}" is part of a longer line of the brief; keep each line whole (a line over 70 characters needs another template)` };
      const heads = list => list.map(sec => foldText(sec.head).replace(/:$/, '')).sort().join('|');
      const reads = [readGroups(stripInstructions(brief)), ...readSections(brief).map(sec => readGroups(sec.bullets.join('\n'), { title: sec.title }))];
      const read = reads.find(r => r && r.sections.length === sections.length && heads(r.sections) === heads(sections));
      if (read) {
        const typed = new Set(read.sections.flatMap(sec => sec.lines.map(foldText)));
        const shown = new Set(sections.flatMap(sec => sec.lines.map(foldText)));
        const missing = [...typed].filter(line => !shown.has(line));
        if (missing.length) return { error: `every line of each group must be on the design; missing ${missing.length} (e.g. "${read.sections.flatMap(sec => sec.lines).find(line => missing.includes(foldText(line))).slice(0, 40)}")` };
      }
    }
    const fields = { title, sections: sections.map(s => (s.team ? s : { head: s.head, sub: s.sub, lines: s.lines })) };
    return { fields, lines: [title, ...sections.flatMap(s => [s.head, s.sub, ...s.lines])].filter(Boolean) };
  }

  function checkBracket(f, brief) {
    const T4 = tpl4();
    if (!T4) return { error: 'the bracket template is not loaded' };
    const idx = brief ? briefIndex(brief) : null;
    let shape = null;
    if (brief) {
      // The games come from the brief itself, character for character.
      const read = T4.bracket.parse(stripInstructions(brief));
      if (read) shape = read;
    }
    if (!shape) {
      // The plan's own games: each team and score must be in the brief (never
      // invented); a round name, label or champion the brief lacks is left off.
      const own = value => (idx ? fromBrief(clean(value), idx) : clean(value));
      const team = t => {
        const cell = t && typeof t === 'object' ? t : { name: t };
        const name = own(cell.name || '');
        if (!name) throw new Error(`the team "${clean(cell.name).slice(0, 30)}" is not in the brief; copy each team as the brief types it`);
        return { seed: idx && cell.seed && !own(String(cell.seed)) ? '' : clean(cell.seed || ''), name: clean(name) };
      };
      const game = g => ({ a: team(g?.a), b: team(g?.b), winner: g?.winner, score: g?.score && own(g.score) ? clean(own(g.score)) : '' });
      try {
        const sides = (Array.isArray(f.sides) ? f.sides : []).map(side => ({
          name: clean(own(side?.name || '') || ''),
          rounds: (Array.isArray(side?.rounds) ? side.rounds : []).map(r => ({ name: clean(own(r?.name || '') || ''), games: (Array.isArray(r?.games) ? r.games : []).map(game) })),
        }));
        const fin = f.final && typeof f.final === 'object' ? f.final : null;
        const final = fin ? { name: clean(own(fin.name || '') || ''), label: clean(own(fin.label || '') || ''), champion: clean(own(fin.champion || '') || ''), games: (Array.isArray(fin.games) ? fin.games : []).slice(0, 1).map(game) } : null;
        shape = { sides, final };
      } catch (error) { return { error: error.message }; }
    }
    let title = clean(f.title);
    if (idx) {
      title = fromBrief(title, idx) || '';
      if (!title) {
        // No heading the brief has: its first line that is not a game or a round.
        const first = stripInstructions(brief).split('\n').map(line => stripBullet(line)).find(line => line && line.length <= 80 && !/\s(?:vs\.?|v\.?|versus)\s/i.test(line));
        title = first ? clean(first.replace(SLIDE_RE, '$2')) : '';
      }
    }
    if (title.length < 2 || title.length > 80) return { error: 'the bracket needs a heading of 2-80 chars from the brief' };
    // slides: 2 = the brief asks for the bracket over two slides (one picture).
    const data = T4.bracket.normalizeData({ title, sides: shape.sides, final: shape.final, slides: f.slides });
    const games = data.sides.reduce((n, side) => n + side.rounds.reduce((m, r) => m + r.games.length, 0), 0) + (data.final ? 1 : 0);
    if (games < 2) return { error: 'the bracket needs at least 2 games (Team vs Team, round by round)' };
    const fields = { title: data.title, sides: data.sides, final: data.final, span: data.span, ...(data.slides === 2 ? { slides: 2 } : {}) };
    return { fields, lines: T4.textLines('bracket', data) };
  }

  function checkQuestion(f, brief) {
    const idx = brief ? briefIndex(brief) : null;
    let question = keepLines(f.question);
    let title = clean(f.title);
    let body = keepLines(f.body);
    if (idx) {
      const q = fromBrief(question, idx);
      if (!q) return { error: 'the question must be copied word for word from the brief' };
      question = q;
      title = fromBrief(title, idx) || '';
      body = fromBrief(body, idx) || '';
      if (foldText(body) === foldText(question) || foldText(title) === foldText(question)) { if (foldText(body) === foldText(question)) body = ''; else title = ''; }
    }
    if (question.length < 4 || question.length > 200) return { error: 'the question card needs the question (4-200 chars)' };
    if (title.length > 80) return { error: 'the question card heading is 0-80 chars' };
    if (body.length > 260) return { error: 'the question card lead-in is 0-260 chars' };
    return { fields: { title, body, question }, lines: [title, body, question].filter(Boolean) };
  }

  function promptTemplates(workspace, values, generateShapes = {}) {
    return values.map(value => {
      const own = templateOf(workspace, value) || {};
      const gen = own.generate ? generateShapes[value] || {} : {};
      const shape = own.shape || gen.shape || '{}';
      const use = own.use || gen.use || own.label;
      const layouts = layoutsFor(workspace, value);
      const photo = own.photo === undefined ? '' : `\n  photo: ${own.photo ? 'shows a photo of the subject (the ES Image Pool fills it)' : 'no photo needed'}`;
      const example = EXAMPLES[workspace]?.[value] ? `\n  example: ${EXAMPLES[workspace][value]}` : '';
      return `- "${value}" (${own.label || value}): ${use}\n  fields: ${shape}${layouts.length > 1 ? `\n  layout: one of ${layouts.map(l => `"${l}"`).join(', ')}` : ''}${photo}${example}`;
    }).join('\n');
  }

  // ─── Lists across carousel slides ─────────────────────────────────────────
  // Owner rule (2026-12-04): a Ranked List, Rankings Table or Stat Table shows
  // at most 5 entries a slide (frameup-rules.js LIST). A longer list is a
  // carousel of the SAME template: the rows in order, every row once, split as
  // evenly as possible (10 -> 5 + 5, 7 -> 4 + 3), the same title on each
  // slide. The Power Rankings Grid holds a whole league (not capped; a split
  // keeps at least 4 teams a slide). Pure row maths: no AI, no network.
  const rulesLib = () => {
    if (root && root.FrameUpRules) return root.FrameUpRules;
    try { return typeof require === 'function' ? require('./frameup-rules.js') : null; } catch (error) { return null; }
  };
  const LIST_DEFAULT = { perSlide: 5, minPerSlide: 2, maxSlides: 10, templates: ['listicle-type-1', 'listicle-type-2', 'stat-table'], uncapped: ['power-rankings'] };
  const listRules = () => ({ ...LIST_DEFAULT, ...(rulesLib()?.LIST || {}) });
  const GRID_MIN = 4;
  // -> { max, min } for a list template, null for any other.
  function listLimits(template) {
    const L = listRules();
    if (L.templates.includes(template)) return { max: L.perSlide, min: L.minPerSlide, maxSlides: L.maxSlides };
    if (L.uncapped.includes(template)) return { max: Infinity, min: GRID_MIN, maxSlides: L.maxSlides };
    return null;
  }
  // The rows of a list design (or null when it is not a list).
  function listRowsOf(design) {
    if (!design || !listLimits(design.template)) return null;
    const rows = (design.listicle && Array.isArray(design.listicle.rows) ? design.listicle.rows : null) || design.fields?.rows;
    return Array.isArray(rows) && rows.length ? rows : null;
  }
  // The same design with only these rows (title, headers, columns, league kept).
  function withRows(design, rows) {
    const copy = value => JSON.parse(JSON.stringify(value ?? null));
    const next = copy(design);
    delete next.carousel;
    delete next.id;
    const list = copy(rows);
    // Ranked List / Rankings Table: the listicle IS the fields (the editor applies listicle).
    if (/^listicle-type-/.test(design.template)) next.listicle = { ...(next.listicle || next.fields || {}), rows: list };
    next.fields = next.listicle ? next.listicle : { ...(next.fields || {}), rows: list };
    const f = next.fields;
    if (design.template === 'stat-table') {
      const columns = Array.isArray(f.columns) ? f.columns : [];
      next.lines = [clean(f.title), ...list.flatMap(row => [clean(row?.name), ...(row?.stats || []).map((v, i) => `${v} ${columns[i] || ''}`.trim())])].filter(Boolean);
    } else if (design.template === 'power-rankings') {
      next.lines = [clean(f.title)].filter(Boolean);
    } else {
      // Ranked List / Rankings Table keep their copy in the rows (no lines).
      next.lines = [];
    }
    return next;
  }
  // n rows over k slides, as even as possible, bigger parts first.
  function splitSizes(n, k) {
    const parts = Math.max(1, Math.min(k, n));
    const base = Math.floor(n / parts);
    return Array.from({ length: parts }, (_, i) => base + (i < n % parts ? 1 : 0));
  }
  // How many slides a list needs so no slide holds more than the cap.
  function slidesFor(design) {
    const limits = listLimits(design?.template);
    const rows = listRowsOf(design);
    if (!limits || !rows || !Number.isFinite(limits.max)) return 1;
    return Math.max(1, Math.ceil(rows.length / limits.max));
  }
  // A list split into `parts` slides of the same template.
  // -> { ok, parts: [design], sizes, raised?, reason? }
  //   raised: the asked count would put more than the cap on a slide, so the
  //   split uses the smallest count that holds it.
  function splitList(design, parts) {
    const limits = listLimits(design?.template);
    const rows = listRowsOf(design);
    if (!limits || !rows) return { ok: false, reason: 'not-a-list' };
    const n = rows.length;
    let want = Math.max(2, Number(parts) || 2);
    let raised = false;
    if (Number.isFinite(limits.max) && Math.ceil(n / want) > limits.max) { want = Math.ceil(n / limits.max); raised = true; }
    if (Math.floor(n / want) < limits.min) return { ok: false, reason: 'too-few', rows: n, min: limits.min, parts: want };
    if (want > limits.maxSlides) return { ok: false, reason: 'too-many', need: want, rows: n, max: limits.max, maxSlides: limits.maxSlides };
    const sizes = splitSizes(n, want);
    const out = [];
    let at = 0;
    sizes.forEach(size => { out.push(withRows(design, rows.slice(at, at + size))); at += size; });
    return { ok: true, parts: out, sizes, raised };
  }
  // A list option for the Social carousel: more rows than a slide holds ->
  // the first slide's rows here, the later slides in option.carousel
  // ([{ n, slot, option }], slot 1 = the second slide). Already short: as is.
  // A bracket wider than 4 rounds is one picture across 2 slides: -> 1 or 2.
  function bracketSpan(fields) {
    const T4 = tpl4();
    if (!T4 || !fields || typeof fields !== 'object') return 1;
    return T4.bracket.span(T4.bracket.normalizeData({ title: fields.title || 'Bracket', sides: fields.sides, final: fields.final, slides: fields.slides }));
  }
  // The bracket's 2nd slide (part 1 of the same picture), or the option as is.
  function bracketPages(option) {
    if (!option || option.template !== 'bracket' || bracketSpan(option.fields) < 2) return option;
    const fields = { ...option.fields, part: 0 };
    const second = { ...option, fields: { ...option.fields, part: 1 }, id: option.id ? `${option.id}-s2` : undefined };
    delete second.carousel;
    const rest = (option.carousel || []).map(slide => ({ ...slide, n: slide.n + 1, slot: slide.slot + 1 }));
    return { ...option, fields, carousel: [{ n: 2, slot: 1, part: 1, option: second }, ...rest] };
  }
  function paginate(option, workspace = 'instagram') {
    if (workspace !== 'instagram' || !option) return option;
    if (option.template === 'bracket') return bracketPages(option);
    const need = slidesFor(option);
    if (need < 2) return option;
    const split = splitList(option, need);
    if (!split.ok) return option;
    const [first, ...rest] = split.parts;
    return { ...first, id: option.id, rank: option.rank, carousel: rest.map((part, i) => ({ n: i + 2, slot: i + 1, option: { ...part, source: option.source || part.source, id: option.id ? `${option.id}-s${i + 2}` : undefined } })) };
  }
  // "ranks 1-5", "6-10" for a part (its own rank numbers, else positions).
  function rankSpan(rows, offset = 0) {
    if (!rows?.length) return '';
    const rankOf = (row, i) => clean(row?.rank) || String(offset + i + 1);
    const a = rankOf(rows[0], 0);
    const b = rankOf(rows[rows.length - 1], rows.length - 1);
    // (A tie rank such as "T-1" already has a dash: "T-1 to 5", never "T-1-5".)
    return a === b ? a : /-/.test(a + b) ? `${a} to ${b}` : `${a}-${b}`;
  }

  return {
    LIST_DEFAULT, listRules, listLimits, listRowsOf, withRows, splitSizes, slidesFor, splitList, paginate, rankSpan, bracketSpan, bracketPages,
    VERSION, WORKSPACES, TEMPLATES, REWRITES,
    clean, stripTags, copyLines, within, chunkWords, leadLines, linksIn, withoutLinks,
    templatesFor, templateOf, photoKind, labelOf, layoutsFor, pickLayout,
    checkFields, shortlist, acceptanceBonus, statsFromRows, outcome, rulesFill, promptTemplates, localOptions,
    readAsk, askTemplates, readStatRows, copyLines, isCountedThing, isStyleWish, stripStyleWish, isStatUnit, leagueIn, readSections, readBullets, stripInstructions, readVersus, peopleIn, personOf, recase, fitRow, namesIn, mainName, readTable, readQuotes, readRecord, readTimeline, statTokens, statCodeOf, topicOf,
    readQuoteOfTheDay, quoteOfTheDayColour, QOTD_HEADER,
    readDirections, readPosts, readGroups, readQuestion, checkHighlight, fromBrief, briefIndex, isDirectionLine, highlightAsk, isPhotoLine,
  };
}));
