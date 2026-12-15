'use strict';
// FrameUp context pack: everything a model needs to know about FrameUp to
// suggest and do the right thing (owner, 2026-11-29: "give the model full
// context of FrameUp, what it does and how it does it").
//
// Generated from the code wherever the code holds the facts, so it never drifts:
//   templates   frameup-brief-core.js TEMPLATES (every workspace) + es-generate.js
//               TEMPLATES (use + field limits for Generate's Social templates)
//   brand       es-guidelines.js (rules, fonts, colours, logo, safe area, mist) and
//               frameup-rules.js (canvas, pill system)
//   voice       frameup-rules.js VOICE + BANNED
//   sports      brand-kit.js (every team with a palette), video-ads-teams.js, trends-logic.js
//   reels       _reel-director4.js V4_STYLES, reel-es4.js (modules, media, closes, tones),
//               reel-es-themes.js (v3 styles), reel-formats.js (formats)
//   merch       merch-guidelines.js (summary, collections)
// Hand-written (and test-checked against the code, scripts/test-frameup-context.mjs):
//   TOOLS       the sidebar tools (app-shell.js NAV is a browser file)
//   GUIDE       when to use each template + an example brief (a template in
//               code with no GUIDE entry, or a GUIDE entry with no template,
//               fails the test)
//   EDITOR_ONLY editor templates the AI can't fill (index.html dropdowns)
//
// API
//   contextFor(feature, { workspace, sections }) -> { text, sections, workspace, version, chars }
//       the slices that feature needs (FEATURE_SECTIONS), or the listed
//       `sections`; `workspace` ('instagram' | 'newsletter' | 'youtube' | 'reels')
//       narrows the templates section to that editor.
//   fullContext() -> the same shape with every section and every workspace.
//   systemBlocks(feature, system, opts) -> Anthropic system blocks: the pack first
//       with cache_control (a stable prefix, cached across calls and people for
//       5 minutes; cached reads cost 5% of input), then the feature's own prompt.
//   templateCatalog({ workspace }) -> [{ workspace, id, label, ai, photo, needs, layouts, use, when, fields, example }]
//   SECTION_IDS, FEATURE_SECTIONS, GUIDE, TOOLS, EDITOR_ONLY
//
// The pack text is deterministic (fixed order, no dates or ids), so the same
// slice is byte-identical on every call: that is what makes it cacheable.

const crypto = require('node:crypto');

const SECTION_IDS = Object.freeze(['product', 'tools', 'templates', 'brand', 'voice', 'sports', 'photos', 'reels', 'videoAds', 'merch', 'ai']);
const SECTION_TITLES = Object.freeze({
  product: 'What FrameUp is',
  tools: 'Tools and workspaces',
  templates: 'Templates (pick the one the ask needs)',
  brand: 'ES brand rules (fixed by the templates)',
  voice: 'ES voice',
  sports: 'Sports, leagues and teams',
  photos: 'Photos',
  reels: 'Reels Studio',
  videoAds: 'Video Ads',
  merch: 'Merch Designs',
  ai: 'How AI behaves in FrameUp',
});
const WORKSPACE_LABELS = Object.freeze({ instagram: 'Social Media', newsletter: 'Newsletter', youtube: 'YouTube', reels: 'Reel Captions' });

// Which slices each feature gets (longest prefix wins, like the model routes).
const FEATURE_SECTIONS = Object.freeze({
  generate: ['product', 'tools', 'templates', 'brand', 'voice', 'sports', 'photos', 'ai'],
  'brief-design': ['product', 'tools', 'templates', 'brand', 'voice', 'sports', 'photos', 'ai'],
  'frameup-assistant': ['product', 'tools', 'templates', 'brand', 'voice', 'sports', 'photos', 'ai'],
  'design-research': ['product', 'templates', 'voice', 'sports', 'ai'],
  trend: ['product', 'templates', 'voice', 'sports', 'ai'],
  'video-ads': ['product', 'videoAds', 'voice', 'sports', 'photos', 'ai'],
  'meta-ads': ['product', 'videoAds', 'voice', 'sports', 'ai'],
  merch: ['product', 'merch', 'voice', 'sports', 'ai'],
  reels: ['product', 'reels', 'brand', 'voice', 'sports', 'photos', 'ai'],
  clips: ['product', 'reels', 'sports', 'photos'],
});
const DEFAULT_SECTIONS = ['product', 'tools', 'voice', 'ai'];
// Generate only writes Social Media; the brief box writes all three editors.
const FEATURE_WORKSPACE = Object.freeze({ generate: 'instagram', trend: 'instagram', 'design-research': null, 'brief-design': null, 'frameup-assistant': null });

// ─── Hand-written: the sidebar tools (checked against app-shell.js NAV) ─────
const TOOLS = Object.freeze([
  { id: 'generate', label: 'Generate', group: 'AI Studio', what: 'Turn a brief into on-brand, editable Social Media posts: reads the ask, researches ES coverage and the web for missing facts, picks templates, writes the copy, finds verified ES photos, checks itself.' },
  { id: 'trends', label: 'Trends', group: 'AI Studio', what: 'What US sports fans are searching and reading now, by sport, with headline ideas; any trend becomes a design, a reel or a video ad.' },
  { id: 'video-ads', label: 'Video Ads', group: 'AI Studio', what: 'Newsletter sign-up video ads (The Huddle, Essentially CFB, ES Dugout): a trending clip, ES copy styles and a CTA, exported as MP4.' },
  { id: 'reel-maker', label: 'Reels Studio', group: 'AI Studio', what: 'Turn a script, trend or brief into a 9:16 ES "breakdown" reel: chapters, data modules, verified clips and photos, voiceover and captions.' },
  { id: 'newsroom', label: 'Newsroom', group: 'AI Studio', what: 'Admins: the ES newspaper feed ranked for each ES fan page, with facts, coverage, verified photos and a caption kit; Design this post opens the Social Media editor. Nothing posts from here.' },
  { id: 'hero-fi', label: 'Hero FI', group: 'AI Studio', what: 'Admins: the ES homepage black and white feature image. Pick 1-4 people with ES Image Pool photos; one AI restyle each picks the kept team colours and the cut-out; faces stay the original photo. Four free layouts, desktop and mobile JPGs.' },
  { id: 'instagram', label: 'Social Media', group: 'Create', what: 'The Social Media editor: 1080x1350 ES post templates (Cover, Quote, Stats, Rankings ...). FrameUp Assistant, the chat over the canvas (Ask FrameUp), designs and changes them from a brief.' },
  { id: 'youtube', label: 'YouTube', group: 'Create', what: 'The YouTube thumbnail editor (1280x720): photo or cut-out players with headline pills.' },
  { id: 'newsletter', label: 'Newsletter', group: 'Create', what: 'The Newsletter editor: feature images, section headers, headline lists, ticker, trivia for the ES newsletters.' },
  { id: 'nl-puzzle', label: 'NL Puzzle', group: 'Create', what: 'The newsletter guess-who puzzle (1344x704 JPG/PNG): a photo cut into 9 shuffled tiles with one hidden behind a green question mark, plus the question and 3 or 4 answers. Made in the browser, no AI.' },
  { id: 'nl-ad', label: 'NL Ad Mockups', group: 'Create', what: "A partner ad mockup in an ES newsletter's Ad Section (640 px, PNG/JPG/PDF at 2x): section label in the newsletter colour, ad title, the partner's image, the ad copy with chosen words in bold, and the CTA link. “See it in the newsletter” puts it into a recent Lite or Destination issue from beehiiv (read only), in place of that issue's ad, with the partner's logo under “In partnership with”; saves the ad area (PNG or PDF) or the full email (JPG or PDF). Made in the browser, no AI." },
  { id: 'reels', label: 'Reel Captions', group: 'Create', what: 'Captions and cover frames on an uploaded reel (automatic transcription, ES caption styles).' },
  { id: 'merch', label: 'Merch Designs', group: 'Merch Designs', what: 'Turn a line, quote or story into ES fan merch designs and put them on the Fourthwall shop, hidden until someone publishes.' },
  { id: 'request', label: 'Design Request', group: 'Work', what: 'Send the design team one clear brief with context, copy, deadline and references (paused: Design Requests are being sunset).' },
  { id: 'my-requests', label: 'My requests', group: 'Work', what: 'Track design requests.' },
  { id: 'gallery', label: 'Gallery', group: 'Work', what: 'Every Social Media post the team has exported.' },
  { id: 'image-pool', label: 'ES Image Pool', group: 'Work', what: 'Search the ES licensed photo library; copy a link or download.' },
  { id: 'dashboard', label: 'Dashboard', group: 'Work', what: 'Admins: usage, exports, AI spend.' },
  { id: 'guidelines', label: 'Guidelines', group: 'Help', what: 'The ES logo, social and video brand guidelines, and the FAQ.' },
  { id: 'whats-new', label: "What's new", group: 'Help', what: 'Release notes.' },
  { id: 'feedback', label: 'Tool Feedback', group: 'Help', what: 'Tell the FrameUp team what works and what does not.' },
]);

// ─── Hand-written: editor templates the AI does not fill ───────────────────
const EDITOR_ONLY = Object.freeze({
  newsletter: {
    'feature-image': { label: 'Feature Image', note: 'Container in the editor for the feature-image infographics (Headline Photo FI, Player Quote FI); locked.' },
    widgets: { label: 'Desktop News Layout', note: 'Locked desktop layout; not filled by AI.' },
  },
  reels: {
    'cover-frame': { label: 'Cover Frame', note: 'Reel Captions: a cover frame for an uploaded reel.' },
    'quote-reel': { label: 'Quote Reel', note: 'Reel Captions: quote caption style.' },
    'stats-reel': { label: 'Stats Reel', note: 'Reel Captions: stats caption style.' },
    'breaking-news': { label: 'Breaking News', note: 'Reel Captions: news caption style.' },
  },
});

// ─── Hand-written: when to use each template, with an example brief ────────
// Keyed "workspace/id". The test fails when a template in code has no entry.
const GUIDE = Object.freeze({
  'instagram/cover': { when: 'A headline story: news, a milestone, a signing, an announcement, a hot take. Never for a list, a quote, a stat line or a score when those templates fit.', example: 'Caitlin Clark signs a record shoe deal with Nike' },
  'instagram/quote': { when: 'A short punchy quote (up to about 9 words) that someone actually said.', example: 'Travis Kelce on retirement: "I\'m not done yet."' },
  'instagram/long-quote': { when: 'A full quote of one or two sentences that someone actually said.', example: 'Mahomes after the loss: "We have to be better in the fourth quarter, and that starts with me."' },
  'instagram/double-entity-quote': { when: 'Two people\'s quotes against each other: a rivalry, a debate, a reaction.', example: 'Kelce says the Chiefs are the team to beat; Allen fires back that Buffalo is ready.' },
  'instagram/stats-single-ent': { when: 'One player or team with exactly three big numbers (a season, a career, a game).', example: 'Saquon Barkley this season: 1,210 yards, 9 TDs, 5.8 yards a carry' },
  'instagram/stats-double-ent': { when: 'Two players or teams compared on the same four stats.', example: 'Mahomes vs Allen this season: yards, TDs, INTs, passer rating' },
  'instagram/player-stat-line': { when: 'One player\'s full line from one game: four or more stats, with the opponent.', example: 'LeBron drops 41 points, 12 assists and 9 rebounds against the Suns' },
  'instagram/team-record': { when: 'A team\'s record (10-0) or a final score (31-28) the brief states.', example: 'Chiefs beat the Bills 31-28' },
  'instagram/listicle-type-1': { when: 'A ranked table: a top-N with two number columns per row (team + record + win %, QB + yards + TDs).', example: 'Top 5 QBs by passing yards this season, with yards and TDs' },
  'instagram/listicle-type-2': { when: 'A ranked list of people or teams with one subtitle each (team or one fact). The answer to "top N", "best", "rank the", "a listicle of".', example: 'Make a listicle of the top 7 NFL players right now' },
  'instagram/stat-table': { when: 'Two to five players with the same stats (stat leaders from one game, top performers): a headshot, the name and 1-4 stat columns per row.', example: 'Sixers stat leaders tonight: Brown 25/11/5, Edgecombe 21/3/5, Maxey 18/4/9' },
  'instagram/bullets-photo': { when: 'A headline and 1-4 short points about one person, with a tall photo of them; key words highlighted in grey.', example: 'He had to wait his turn: second-round pick, two years as a backup, now the starter' },
  'instagram/three-up': { when: 'Two to four players side by side, a photo each with a name pill and one line (an injury report, who is out, players to watch).', example: 'The injury report: Embiid left knee soreness, George low back and sciatica, McCain right thumb' },
  'instagram/power-rankings': { when: 'A whole league\'s power rankings as a logo grid (NFL / NHL 32, NBA / MLB 30) with each team\'s move since last week. A short top-N is a Ranked List.', example: 'NFL week 9 power rankings' },
  'instagram/asap-template-1': { when: 'A headline with 2-6 bullet facts about one story (a Google Doc slide, a list of facts), or dated moments in time order.', example: 'Aaron Donald has already completed 2 workouts with the Rams: bullets with what he did' },
  'instagram/twitter-quote': { when: 'One X post shown as a card (the brief links the post).', example: 'https://x.com/espn/status/... with a short hook' },
  'instagram/twitter-multi': { when: 'Two to four X posts stacked (the brief links them).', example: 'Two tweets reacting to the trade, links pasted' },
  'instagram/quote-card': { when: 'A quote with who said it, printed whole: 1-2 photos on top, the quote, the speaker in a name pill. Every word as the brief types it.', example: '"We are not done yet." - Dana Reyes, head coach' },
  'instagram/multi-panel': { when: 'Two to four headed groups side by side, each with its own lines (trade packages, landing spots, options), every line word for word.', example: '1. Portland / They receive: / two players and a pick; 2. Austin / They receive: / ...' },
  'instagram/bracket': { when: 'Matchups laid out round by round with the pick and the score; wider brackets span 2 joined slides.', example: 'Quarterfinals: (1) Hawks vs (8) Owls, Hawks 3-1 ... Final: Hawks vs Wolves' },
  'instagram/question': { when: 'A closing question to the audience in the person\'s own words, big in an ES blue block.', example: 'Which rookie impressed you most? Tell us below!' },
  'newsletter/tag-fi': { when: 'A newsletter feature image with a short corner label (sport, league or topic).', example: 'Feature image for the tennis story, label TENNIS' },
  'newsletter/ig-headline-photo': { when: 'A newsletter feature image with a two-line boxed headline.', example: 'Feature image: "Chiefs clinch / the AFC West"' },
  'newsletter/ig-player-quote': { when: 'A newsletter feature image with the player\'s own words.', example: 'Feature image with Kelce\'s "I\'m not done yet"' },
  'newsletter/ig-quote-of-the-day': { when: 'A text block (no photo) with a QUOTE OF THE DAY header pill, the quote and who said it, every word as the brief types it.', example: 'Quote of the day: "Rest at the end, not in the middle." – Kobe Bryant' },
  'newsletter/archive-page-fi': { when: 'The archive page feature image with the Quick Read tag.', example: 'Archive image for today\'s quick read' },
  'newsletter/youtube-fi': { when: 'A photo with a play button linking to a video; only when the story is a video.', example: 'Link our new YouTube breakdown of the Rams defense' },
  'newsletter/section-header': { when: 'A left-aligned section title strip.', example: 'Section header: TRADE TALK' },
  'newsletter/section-header-2': { when: 'A centred section title between two lines.', example: 'Section header: WEEKLY RECAP' },
  'newsletter/list': { when: 'Five linked ES headlines with big numbers; only ES articles from the facts.', example: 'Top 5 ES NFL stories this week' },
  'newsletter/list2': { when: 'Five linked ES headlines, numbered 1. to 5.; only ES articles from the facts.', example: 'Five must-read ES stories, simple list' },
  'newsletter/ticker': { when: 'A business-of-sports card: money, valuations, deals, with up or down.', example: 'The Cowboys are now worth $11 billion' },
  'newsletter/trivia': { when: 'A quiz question with four answers; only when the brief asks for trivia and the facts give the answer.', example: 'Trivia: who holds the record for most passing TDs in a season?' },
  'newsletter/feature-image': { when: 'Editor container for feature images; the AI uses Headline Photo FI or Player Quote FI instead.', example: '' },
  'newsletter/widgets': { when: 'Locked desktop layout; the AI does not fill it.', example: '' },
  'youtube/variation-1': { when: 'The default thumbnail: one big photo with one or two headline pills.', example: 'Thumbnail for "Why the Lions are the scariest team in football"' },
  'youtube/variation-2': { when: 'One player cut out over a background photo; the story is about one player.', example: 'Thumbnail for "Is Josh Allen the MVP?"' },
  'youtube/variation-3': { when: 'Two players cut out over a background; a rivalry or matchup.', example: 'Thumbnail for "Mahomes vs Allen: who wins the AFC?"' },
  'youtube/quote': { when: 'A thumbnail built around a quote someone said.', example: 'Thumbnail for Belichick\'s "We\'re on to Cincinnati" anniversary' },
  'reels/cover-frame': { when: 'Reel Captions editor (no AI fill): cover frame.', example: '' },
  'reels/quote-reel': { when: 'Reel Captions editor (no AI fill): quote captions.', example: '' },
  'reels/stats-reel': { when: 'Reel Captions editor (no AI fill): stats captions.', example: '' },
  'reels/breaking-news': { when: 'Reel Captions editor (no AI fill): news captions.', example: '' },
});

// Deciding rules that keep the template on the ask (the 2026-11-28 incident:
// a "top 7" listicle got a Cover with an empty photo).
const CHOOSING = [
  'Read the ask first: what the editor asked for decides the template family; the facts only fill it.',
  'A list, ranking, "top N", "best", "rank", "listicle": Ranked List (one subtitle a row) or Rankings Table (two number columns). Never a Cover. Use exactly N rows.',
  'Words someone said: Quote (short) or Long Quote (one or two sentences); two people: Two-Person Quote. Only real, exact words.',
  'One player, three numbers: Player Stats. Four or more numbers from one game: Player Stat Line. Two players compared: Head-to-Head Stats.',
  'A record (10-0) or a final score (31-28) stated in the brief: Team Record / Score.',
  'Several players with the same stat line ("Brown 25/11/5, Edgecombe 21/3/5"): Stat Table. A whole league\'s power rankings: Power Rankings Grid (a short top-N stays a Ranked List). An injury report or two to four players with one line each: Three-Up Panels. A few points about one person with their photo: Bullets + Photo.',
  'A headline with bullet facts, or dated moments: the bullet / timeline card (asap-template-1). An X post link: Tweet / X Post (two or three links: Multiple Tweets).',
  'A headline, news or announcement with no list, quote or stats: Cover.',
  'If a fact the template needs is missing, research it (ES coverage, then the web); if it still can\'t be found, say so plainly instead of switching to a template that hides the gap. Never hand work back with "swap in later" notes or empty photo slots.',
];

// ─── Builders (lazy; each module is required only when its section is built) ─
const safe = fn => { try { return fn(); } catch { return null; } };
const line = (...parts) => parts.filter(Boolean).join(' ');

function templateCatalog({ workspace = null } = {}) {
  const core = require('../../frameup-brief-core.js');
  const socialFields = workspace && workspace !== 'instagram' ? {} : (safe(() => require('./es-generate.js').briefKit.TEMPLATES) || {});
  const out = [];
  const workspaces = workspace ? [workspace] : Object.keys(WORKSPACE_LABELS);
  for (const ws of workspaces) {
    const fromCore = core.TEMPLATES[ws] || {};
    for (const [id, t] of Object.entries(fromCore)) {
      const gen = socialFields[id] && ws === 'instagram' ? socialFields[id] : null;
      const guide = GUIDE[`${ws}/${id}`] || {};
      out.push({
        workspace: ws, id, label: t.label, ai: true, photo: Boolean(t.photo), needs: t.needs || '', layouts: t.layouts || [],
        use: (gen && gen.use) || t.use || '', when: guide.when || '', fields: (gen && gen.shape) || t.shape || '', example: guide.example || '',
      });
    }
    for (const [id, t] of Object.entries(EDITOR_ONLY[ws] || {})) {
      const guide = GUIDE[`${ws}/${id}`] || {};
      out.push({ workspace: ws, id, label: t.label, ai: false, photo: false, needs: '', layouts: [], use: t.note, when: guide.when || '', fields: '', example: guide.example || '' });
    }
  }
  return out;
}

function productText() {
  return [
    'FrameUp (frameup.essentiallysports.com) is EssentiallySports\' internal design tool. ES is a US sports publisher (NFL, NBA, WNBA, MLB, college football and basketball, NASCAR, F1, golf, tennis and more).',
    'Users: ES social media, newsletter, YouTube and video staff, and the ES design team. They are editors, not designers: they need on-brand, ready-to-post work fast, and they edit what the AI gives them before exporting.',
    'What it makes: Social Media posts (1080x1350), YouTube thumbnails (1280x720), newsletter assets, 9:16 reels (1080x1920), reel captions, newsletter sign-up video ads and fan merch.',
    'How: fixed ES templates rendered in the browser; the AI reads the brief, picks templates and writes the words, while the templates fix fonts, colours, logo and layout. Photos come from the ES licensed library, checked to show the right person.',
    'Principles: never invent a number, score, quote or fact (only the brief, ES coverage or cited web research); plain American sports English; every AI result stays editable; when AI is off or over budget (free mode) every tool still works on its no-AI path.',
  ].join('\n');
}
function toolsText() {
  const g = safe(() => require('../../es-guidelines.js'));
  const canvas = g ? `Canvases: Social ${g.CANVAS.social.width}x${g.CANVAS.social.height}, short-form video ${g.CANVAS.shortForm.width}x${g.CANVAS.shortForm.height}, YouTube ${g.CANVAS.youtube.width}x${g.CANVAS.youtube.height}.` : '';
  return [...TOOLS.map(t => `- ${t.label} (${t.group}): ${t.what}`), canvas].filter(Boolean).join('\n');
}
function templatesText(workspace) {
  const list = templateCatalog({ workspace });
  const parts = ['How to choose:', ...CHOOSING.map(rule => `- ${rule}`)];
  for (const ws of workspace ? [workspace] : Object.keys(WORKSPACE_LABELS)) {
    parts.push('', `${WORKSPACE_LABELS[ws]} templates (id: label):`);
    for (const t of list.filter(item => item.workspace === ws)) {
      parts.push(`- ${t.id}: ${t.label}${t.ai ? '' : ' (editor only, not filled by AI)'}${t.photo ? ' [photo]' : ''}${t.needs ? ` [needs ${t.needs}]` : ''}${t.layouts.length > 1 ? ` [layouts ${t.layouts.join(', ')}]` : ''}`);
      if (t.when) parts.push(`  When: ${t.when}`);
      if (t.use && t.use !== t.when) parts.push(`  What it is: ${t.use}`);
      if (t.fields) parts.push(`  Fields: ${t.fields}`);
      if (t.example) parts.push(`  Example brief: ${t.example}`);
    }
  }
  return parts.join('\n');
}
function brandText() {
  const g = safe(() => require('../../es-guidelines.js'));
  const r = safe(() => require('../../frameup-rules.js'));
  if (!g) return '';
  const parts = [String(g.directorLines()).split(',- ').join('\n- '), '(Every template in the Templates section is an ES template, including Timeline / bullets and the X post cards; the list above names the Social stats and quote set.)'];
  parts.push('', 'Rules (must = always; should = by default):');
  for (const rule of g.RULES) parts.push(`- [${rule.level}] ${rule.rule}`);
  parts.push('', `Colours: ES blue ${g.COLORS.esBlue.hex}, black ${g.COLORS.black.hex}, white ${g.COLORS.white.hex}; team posts use the team's official brand-kit palette. No purple in FrameUp's own UI.`);
  parts.push(`Fonts: ${g.FONTS.headline.family} ${g.FONTS.headline.weight} for headlines; inside pills only ${g.FONTS.pillsAllowed.families.join(' or ')}.`);
  parts.push(`Safe area: ${g.SAFE_AREA.rule}. Mist: ${g.MIST.rule}. Swipe button: ${g.SWIPE.size}, ${g.SWIPE.position}.`);
  if (r) parts.push(`Text fit: lines are set uppercase in heavy condensed type; a Cover pill reads best at 10-16 characters (font ${r.PILL.family}, ${r.PILL.size}px, shrinks to ${r.PILL.minSize}px at most).`);
  return parts.join('\n');
}
function voiceText() {
  const r = safe(() => require('../../frameup-rules.js'));
  if (!r) return '';
  return [...r.VOICE.map(v => `- ${v}`), 'Never on a design:', ...r.BANNED.map(b => `- ${b.why}`)].join('\n');
}
function sportsText() {
  const kit = safe(() => require('../../brand-kit.js')) || [];
  const bySport = {};
  for (const team of kit) (bySport[team.sport] = bySport[team.sport] || []).push(team.team);
  const brands = safe(() => require('../../trends-logic.js').BRANDS) || [];
  const parts = ['Sports and teams FrameUp has official palettes for (team colours drive pills, mist and highlights):'];
  for (const sport of Object.keys(bySport).sort()) parts.push(`- ${sport}: ${bySport[sport].sort().join(', ')}`);
  if (brands.length) parts.push(`ES newsletters with video ads: ${brands.map(b => `${b.label} (${b.sport.toUpperCase()})`).join(', ')}.`);
  parts.push('Use full official team names (New England Patriots, not Pats) in fields that name a team.');
  return parts.join('\n');
}
function photosText() {
  return [
    '- Photos come from the ES licensed library (the ES Image Pool: ES MCP search_images, with ES WordPress media as fallback), served through /api/es-image-search from image-cdn.essentiallysports.com.',
    '- The subject must be the named person or team: candidates are checked by vision (face/name/caption) before use; ES stat-card graphics are not photos.',
    '- Stored cut-outs (transparent PNGs) exist for many players; YouTube Player + background templates need one.',
    '- No generated or halftone athletes. AI images are only for scenes with no real people, logos or text (empty stadiums, textures), labelled as AI-made.',
    '- If no verified photo is found, use a template that does not need one, or a team graphic; never leave an empty photo slot.',
  ].join('\n');
}
function reelsText() {
  const d4 = safe(() => require('./_reel-director4.js'));
  const es4 = safe(() => require('../../reel-es4.js'));
  const themes = safe(() => require('../../reel-es-themes.js'));
  const formats = safe(() => require('../../reel-formats.js'));
  const parts = ['Reels Studio makes 9:16 ES "breakdown" reels: the editor\'s voiceover script is read word for word; the director splits it into chapters and beats, and each beat gets media (a verified clip, a presser, a photo, cards or a cut-out) and a data module.'];
  if (d4) {
    parts.push('Styles (v4):');
    for (const [id, s] of Object.entries(d4.V4_STYLES)) parts.push(`- ${id} (${s.label}): ${s.brief} Prefers: ${s.prefer.join(', ')}.`);
  }
  if (es4) {
    parts.push(`Data modules: ${es4.MODULE_TYPES.join(', ')}.`);
    parts.push(`Media kinds: ${es4.MEDIA_KINDS.join(', ')}. Closes: ${es4.CLOSE_KINDS.join(', ')}.`);
    parts.push(`Colours: ES blue ${es4.TONE.blue}, red ${es4.TONE.red} (stamps, losses), ink ${es4.TONE.ink}, paper ${es4.TONE.paper}.`);
    parts.push('Every breakdown needs at least one confirmed clip; numbers on screen come from the script or the sources.');
  }
  if (themes && themes.V3_STYLES) parts.push(`Earlier styles (v3, still selectable): ${Object.values(themes.V3_STYLES).map(s => `${s.label}: ${s.blurb}`).join(' ')}`);
  if (formats) parts.push(`Reel formats: ${formats.FORMAT_IDS.join(', ')}; data formats: ${formats.DATA_FORMAT_IDS.join(', ')}.`);
  return parts.join('\n');
}
function videoAdsText() {
  const styles = safe(() => require('../../video-ads-styles.js'));
  const parts = [
    'Video Ads make newsletter sign-up ads: a trending sports clip, short ES copy in one of the house copy styles, the newsletter brand and a sign-up CTA, rendered to MP4 in safe zones for Reels / Stories / feed.',
    'Copy is grounded in the clip and the brief: no invented claims, no hype words, names only when the clip shows them.',
  ];
  if (styles) parts.push(`Copy limits (words): ${Object.entries(styles.LIMITS).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  return parts.join('\n');
}
function merchText() {
  const m = safe(() => require('../../merch-guidelines.js'));
  if (!m) return '';
  return [...[].concat(m.SUMMARY).map(s => `- ${s}`), `Collections: ${[].concat(m.COLLECTIONS).map(c => (typeof c === 'string' ? c : c.label || c.id)).join(', ')}.`].join('\n');
}
function aiText() {
  return [
    '- Reply in the exact format the task asks for (usually JSON only, no prose, no code fences).',
    '- Stay inside each field\'s limits; shorter lines look bigger on a design.',
    '- Facts only from the brief, the ES research or cited web research given in the task; say when something could not be confirmed.',
    '- Explain choices briefly in plain English for an editor ("why"), never hand work back ("swap in later").',
  ].join('\n');
}
const BUILDERS = { product: productText, tools: toolsText, templates: templatesText, brand: brandText, voice: voiceText, sports: sportsText, photos: photosText, reels: reelsText, videoAds: videoAdsText, merch: merchText, ai: aiText };

const CACHE = new Map();
function sectionText(id, workspace) {
  const key = `${id}|${id === 'templates' ? workspace || '*' : ''}`;
  if (!CACHE.has(key)) {
    const body = safe(() => BUILDERS[id](workspace)) || '';
    CACHE.set(key, body ? `## ${SECTION_TITLES[id]}\n${body}` : '');
  }
  return CACHE.get(key);
}
function matchFeature(table, feature) {
  const name = String(feature || '').toLowerCase();
  let best = null;
  for (const key of Object.keys(table)) if ((name === key || name.startsWith(`${key}-`)) && (!best || key.length > best.length)) best = key;
  return best;
}
function pack(ids, workspace) {
  const ordered = SECTION_IDS.filter(id => ids.includes(id));
  const text = ['# FrameUp context (EssentiallySports)', ...ordered.map(id => sectionText(id, workspace)).filter(Boolean)].join('\n\n');
  return { text, sections: ordered, workspace: workspace || null, version: crypto.createHash('sha1').update(text).digest('hex').slice(0, 10), chars: text.length };
}
function contextFor(feature, { workspace, sections } = {}) {
  const key = matchFeature(FEATURE_SECTIONS, feature);
  const ids = Array.isArray(sections) && sections.length ? sections.filter(id => SECTION_IDS.includes(id)) : (key ? FEATURE_SECTIONS[key] : DEFAULT_SECTIONS);
  const wsKey = matchFeature(FEATURE_WORKSPACE, feature);
  const ws = WORKSPACE_LABELS[workspace] ? workspace : (wsKey ? FEATURE_WORKSPACE[wsKey] : null);
  return pack(ids, ws);
}
function fullContext() { return pack(SECTION_IDS, null); }
// System blocks for an Anthropic call: the pack (cached prefix) then the
// feature's own system prompt. A string `system` stays a separate block so the
// pack's bytes never change with the prompt.
function systemBlocks(feature, system, opts = {}) {
  const ctx = opts.full ? fullContext() : contextFor(feature, opts);
  const blocks = [{ type: 'text', text: ctx.text, cache_control: { type: 'ephemeral' } }];
  if (Array.isArray(system)) blocks.push(...system.filter(b => b && b.text));
  else if (system) blocks.push({ type: 'text', text: String(system) });
  return { blocks, context: ctx };
}

module.exports = {
  contextFor, fullContext, systemBlocks, templateCatalog,
  SECTION_IDS, SECTION_TITLES, FEATURE_SECTIONS, FEATURE_WORKSPACE, WORKSPACE_LABELS, GUIDE, TOOLS, EDITOR_ONLY, CHOOSING,
  _resetCache() { CACHE.clear(); },
};
