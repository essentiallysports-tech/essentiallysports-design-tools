// FrameUp Generate: turns a brief into on-brand Social Media design specs.
//
//   1. Research  ES coverage (ES MCP tools when configured, else the public
//                essentiallysports.com WordPress API).
//   2. Think     ES MCP reasoning tool if it has one, else OpenAI, else a
//                rule-based draft planner (clearly labelled "draft").
//   3. Check     every spec against the template's limits; invalid ones drop.
//   4. Photo     one ES image per spec that takes a photo.
//
// The AI never draws: it only fills fields our templates already understand.
// The browser renders each spec with the real editor (frameup-spec.js).
const { verifyEsUser } = require('./_supabase-auth.js');
const { selectExamples, formatExamples, loadCorpus, normalizeCorpus, pickPastPosts, formatPastPosts, houseStyle, LABELS: POST_LABELS } = require('./_generate-examples.js');
const director = require('./_creative-director.js');
const composer = require('./_composer.js');
const directionMemory = require('./_direction-memory.js');
const creativeMemory = require('./_creative-memory.js');
const designAssistant = require('./_design-assistant.js');
const onBrandKit = require('./_onbrand.js');
const GUIDE = require('../../es-guidelines.js');
const BRAND_KIT = require('../../brand-kit.js');
const { isMcpConfigured, createSession } = require('./_es-mcp.js');
const { aiCall } = require('./_ai-call.js');
const { gatewayConfigured, aiText, aiWebResearch, isBudgetError, logBackupCall, userOverHourlyLimit, aiSpendGate, freeModeGate, inFreeMode, withAiMode, MODELS: AI_MODELS } = require('./_ai-gateway.js');
const RULES = require('../../frameup-rules.js');
const { lintSpec, applyPatch, findTeam } = require('./_lint-spec.js');
const TREND = require('./_trend-context.js');
const INTENT = require('./_brief-intent.js');
// AI-first understanding shared with Design from a brief (QA-EDITOR lane): the
// plan reads copy vs instructions; the code validates against it, never overrides.
const PLAN = require('./_brief-plan.js');
const BRIEF_CORE = require('../../frameup-brief-core.js');
// The understand step's time (Opus, then Sonnet after planHedgeMs); Generate's function has 180 s.
const PLAN_LIMITS = { planMs: 34000, planFastMs: 20000, planHedgeMs: 20000, doneBy: 150000 };

// Marks where buildPrompt's unchanging part (rules, templates, model answers) ends and the
// per-request part begins. The Gateway call caches everything before it; Groq just drops it.
const PROMPT_CACHE_BREAK = '\n<<<REQUEST>>>\n';
function splitPrompt(messages) {
  const first = messages.length === 1 ? String(messages[0]?.content || '') : '';
  const at = first.indexOf(PROMPT_CACHE_BREAK);
  if (at < 0) return { system: undefined, messages };
  return { system: first.slice(0, at), messages: [{ role: 'user', content: first.slice(at + PROMPT_CACHE_BREAK.length) }] };
}

const ES_WP_API = 'https://www.essentiallysports.com/wp-json/wp/v2';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
// OpenAI is opt-in (it is billed separately): set GENERATE_USE_OPENAI=true.
const USE_OPENAI = process.env.GENERATE_USE_OPENAI === 'true' && Boolean(OPENAI_API_KEY);
const OPENAI_GENERATE_MODEL = process.env.OPENAI_GENERATE_MODEL || 'gpt-4.1-mini';
// Groq (free tier) is the default brain whenever GROQ_API_KEY is set.
// GENERATE_AI=rules turns AI off; GENERATE_AI=openai prefers OpenAI.
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_GENERATE_MODEL = process.env.GROQ_GENERATE_MODEL || 'openai/gpt-oss-120b';
// Tried in order when the main model is rate limited (each has its own free allowance).
const GROQ_FALLBACK_MODELS = String(process.env.GROQ_FALLBACK_MODELS ?? 'openai/gpt-oss-20b,qwen/qwen3.8-27b').split(',').map(s => s.trim()).filter(Boolean);
const GENERATE_AI = String(process.env.GENERATE_AI || '').toLowerCase();
const AI_PROVIDERS = {
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', key: GROQ_API_KEY, model: GROQ_GENERATE_MODEL, fallbacks: GROQ_FALLBACK_MODELS },
  openai: { url: 'https://api.openai.com/v1/chat/completions', key: OPENAI_API_KEY, model: OPENAI_GENERATE_MODEL },
};
function pickProvider() {
  // ai-free-mode: over this week's AI budget -> the rules path (ES template designs), no Groq either.
  if (GENERATE_AI === 'rules' || inFreeMode()) return null;
  if (GENERATE_AI === 'openai' && USE_OPENAI) return { name: 'openai', ...AI_PROVIDERS.openai };
  // Vercel AI Gateway (main tier: Claude Haiku) is preferred when its key is set; Groq stays as the backup.
  // The backup is Groq (free) when GROQ_API_KEY is set, else a different model
  // on the same Gateway key (AI_BACKUP_MODEL, gpt-oss-120b by default).
  if (GENERATE_AI !== 'groq' && gatewayConfigured()) {
    return { name: 'gateway', model: AI_MODELS.main, backup: GROQ_API_KEY ? { name: 'groq', ...AI_PROVIDERS.groq } : { name: 'gateway-backup', model: AI_MODELS.backup } };
  }
  if (GROQ_API_KEY) return { name: 'groq', ...AI_PROVIDERS.groq };
  if (USE_OPENAI) return { name: 'openai', ...AI_PROVIDERS.openai };
  return null;
}
const ES_IMAGE_BUCKET = process.env.ES_IMAGE_BUCKET || 'essentiallysports-images-v2prod';
const TOOL_OVERRIDES = {
  think: process.env.ES_MCP_THINK_TOOL || '',
  articles: process.env.ES_MCP_ARTICLES_TOOL || '',
  stats: process.env.ES_MCP_STATS_TOOL || '',
  trending: process.env.ES_MCP_TRENDING_TOOL || '',
  images: process.env.ES_MCP_SEARCH_TOOL || '',
};
const MAX_DESIGNS = 4;
// Time guards (ms since the run started). vercel.json gives this function 180s
// (raised from 60s in 3d4d45a; these were still tuned for 60s until then).
// Latest finish: escalation starts by 125s and its call is capped at 25s, so a
// run ends by ~150s, leaving headroom for the photo await and the response.
// The director only starts while research was quick enough; slow optional
// steps are skipped late in a run.
const DIRECTOR_START_BY_MS = 25000;
const DIRECTOR_RETRY_BY_MS = 30000;
const DIRECTOR_TIMEOUT_MS = 20000;
// The directions step (mode 'direct') writes no designs, so an auto-mode
// Sonnet escalation may still start up to 60s in.
const DIRECT_RETRY_BY_MS = 60000;
const REPAIR_START_BY_MS = 90000;
const REVIEW_START_BY_MS = 110000;
// Escalation runs after the review (call capped at 20s), so it needs a later
// cut-off than the review; it used to be earlier (20s vs 38s) and so only
// ran on unusually fast runs.
const ESCALATE_START_BY_MS = 125000;
const clock = { now: () => Date.now() };
// Hosts the /api/es-image-search proxy will fetch (same list as es-image-search.js);
// a photo on any other host would fail to load in the editor.
const PROXY_IMAGE_HOSTS = new Set(['image-cdn.essentiallysports.com', 'www.essentiallysports.com', 'www.staging.essentiallysports.com']);
const canProxy = url => {
  try {
    return PROXY_IMAGE_HOSTS.has(new URL(url).hostname);
  } catch (error) {
    return false;
  }
};

// ─── Templates and their limits ────────────────────────────────────────────
// Limits keep every generated line inside what the template lays out well.
const TEMPLATES = {
  cover: {
    label: 'Cover Image',
    use: 'Headline post: 1-4 short pill lines over a photo. Best for news, milestones, announcements.',
    photo: true,
    shape: '{"pills": ["2-20 chars", "... 1 to 4 lines"]}',
  },
  quote: {
    label: 'Quote',
    use: 'A short, punchy quote split over 1-3 lines of 1-3 words each.',
    photo: true,
    shape: '{"lines": ["max 18 chars", "... 1 to 3 lines"]}',
  },
  'long-quote': {
    label: 'Long Quote',
    use: 'A full quote of one or two sentences.',
    photo: true,
    shape: '{"text": "20-220 chars, the quote only, no quotation marks"}',
    // Generate's writer also names the speaker (the name tag). Design from a
    // brief reads the speaker from the brief itself (frameup-brief-apply.js),
    // so `shape` (its prompt and the context pack) stays as it was.
    writerShape: '{"text": "20-220 chars, the quote only, no quotation marks", "speaker": "who said it, their name exactly as the brief or the research writes it (full name when given); empty if neither names them"}',
  },
  'double-entity-quote': {
    label: 'Two-Person Quote',
    use: 'Two people quoted against each other (rivalry, debate, reaction).',
    photo: false,
    shape: '{"a": {"quote": "4-48 chars", "name": "2-26 chars", "context": "0-60 chars"}, "b": {same as a}}',
  },
  'stats-single-ent': {
    label: 'Player Stats',
    use: 'One player or team: a headline plus exactly 3 big numbers.',
    photo: true,
    shape: '{"headline": "2-22 chars", "stats": [{"value": "1-7 chars", "label": "1-8 chars"}, exactly 3]}',
  },
  'listicle-type-1': {
    label: 'Rankings Table',
    use: 'A ranked TABLE: a title plus 3-10 rows, each a name and two short values (e.g. QB | Coach | Seasons, Team | Record | Win %). Use for any top-N, record or ranking with columns.',
    photo: false,
    shape: '{"title": "max 60 chars; use one \\n to split into two lines of max 30", "entityHeader": "max 14", "metric1Header": "max 14", "metric2Header": "max 14", "rows": [{"rank": "1", "entity": "max 26 chars", "metric1": "max 14", "metric2": "max 14", "team": "the team that row achieved it with, full name (e.g. New England Patriots); empty only if truly unknown"}] (3-10 rows, in rank order), "highlight": {"row": "only when the brief asks to highlight one row: its entity", "color": "the colour the brief names"} (leave out otherwise)}',
  },
  'listicle-type-2': {
    label: 'Ranked List',
    use: 'A ranked LIST of people or teams: a title plus 3-10 rows, each a name and one subtitle (their team or one fact). Use for top-N lists without number columns.',
    photo: false,
    shape: '{"title": "max 60 chars; use one \\n to split into two lines of max 30", "rows": [{"rank": "1", "entity": "max 26 chars", "subtitle": "max 28 chars", "team": "the team that row achieved it with, full name (e.g. New England Patriots); empty only if truly unknown"}] (3-10 rows, in rank order), "highlight": {"row": "only when the brief asks to highlight one row: its entity", "color": "the colour the brief names"} (leave out otherwise)}',
  },
  'stats-double-ent': {
    label: 'Head-to-Head Stats',
    use: 'Two players compared: a headline plus exactly 4 stats each, same labels in the same order.',
    photo: false,
    shape: '{"headline": "2-30 chars", "a": {"name": "2-24 chars", "stats": [4 x {"value","label"}]}, "b": {same as a}}',
  },
  // Added 2026-11-19 (project-docs/templates-player-stat-line.md): one
  // player's full game line, and a team's record or final score.
  'player-stat-line': {
    label: 'Player Stat Line',
    use: 'One player\'s full game line: first and last name, the opponent, and 3-7 real numbers with labels (the box score). Best when the brief gives 4 or more stats from one game.',
    photo: true,
    shape: '{"firstName": "1-18 chars", "lastName": "1-24 chars", "opponent": "0-32 chars, e.g. V/S THE SUNS (empty if unknown)", "stats": [{"value": "1-7 chars", "label": "1-18 chars, a stat label (PTS, REB) or its full word (POINTS, REBOUNDS)"}, 3 to 7]}',
  },
  'team-record': {
    label: 'Team Record / Score',
    use: 'A team\'s record (10-0) or a final score (31-28) as one huge number under the team badge, with an optional short subline. Only when the brief states that record or score.',
    photo: true,
    shape: '{"record": "3-12 chars, e.g. 10-0 or 31-28, exactly as in the brief", "subline": "0-40 chars, e.g. UNDEFEATED SEASON (no new numbers)"}',
  },
};

// The fields Generate's own prompts ask for (writer, repair, second look, rewrite).
const writerShape = type => TEMPLATES[type].writerShape || TEMPLATES[type].shape;

// (Real HTML tags only: "3 < 5", "<3" and "<20" are the person's copy.)
const clean = value => BRIEF_CORE.stripTags(String(value ?? ''))
  .replace(/&#8217;|&rsquo;/g, "'")
  .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|&quot;/g, '"')
  .replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, '-')
  // Unicode hyphens/dashes (e.g. the non-breaking hyphen AI models emit) may be
  // missing from the post fonts: use a plain hyphen.
  .replace(/[‐-―−]/g, '-')
  .replace(/[  ]/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&#\d+;/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const within = (value, min, max) => {
  const text = clean(value);
  return text.length >= min && text.length <= max ? text : null;
};
// A Rankings Table value keeps its em dash: "— 1" is a level move in a
// pasted ranking (live 2026-12-04 it printed "- 1"). The post fonts (Acumin
// Post, Acumin Pro Condensed) have U+2014; other dashes still become "-".
const withinDash = (value, min, max) => {
  const text = within(String(value ?? '').replace(/\u2014/g, '\uE000'), min, max);
  return text === null ? null : text.replace(/\uE000/g, '\u2014');
};

function readStats(list, count) {
  if (!Array.isArray(list) || list.length !== count) return null;
  const stats = list.map(stat => ({ value: within(stat?.value, 1, 7), label: within(stat?.label, 1, 8) }));
  return stats.every(stat => stat.value && stat.label) ? stats : null;
}

const statLine = stat => `${stat.value} | ${stat.label}`;

// Quote templates show no speaker, so the words must be the subject's own.
// "He done stacked his team" (he/his, no I/we) is someone talking ABOUT them.
const readsAsAbout = text => /\b(?:he|she|him|his|her|hers)\b/i.test(text) && !/\b(?:i|i'm|i've|i'll|me|my|we|we're|our|us)\b/i.test(text);
const QUOTE_ABOUT_ERROR = 'quote reads as words about the person (he/his), not by them; quote templates show no speaker, so use the Two-Person Quote or drop it';

// Returns { lines, fields } for a valid spec, or { error } explaining why not.
function checkFields(postType, fields = {}) {
  switch (postType) {
    case 'cover': {
      const pills = Array.isArray(fields.pills) ? fields.pills.map(p => within(p, 2, 20)) : [];
      if (!pills.length || pills.length > 4 || pills.some(p => !p)) return { error: 'cover needs 1-4 pills of 2-20 chars' };
      return { lines: pills, fields: { pills } };
    }
    case 'quote': {
      const lines = Array.isArray(fields.lines) ? fields.lines.map(l => within(l, 1, 18)) : [];
      if (!lines.length || lines.length > 3 || lines.some(l => !l)) return { error: 'quote needs 1-3 lines of max 18 chars' };
      if (readsAsAbout(lines.join(' '))) return { error: QUOTE_ABOUT_ERROR };
      return { lines, fields: { lines } };
    }
    case 'long-quote': {
      const text = within(String(fields.text || '').replace(/^["“]|["”]$/g, ''), 20, 220);
      if (!text) return { error: 'long quote needs 20-220 chars' };
      if (readsAsAbout(text)) return { error: QUOTE_ABOUT_ERROR };
      // The writer's speaker, shape only here; quoteSpeaker checks it against the brief and research.
      const speaker = speakerName(fields.speaker);
      return { lines: [text], fields: { text, ...(speaker ? { speaker } : {}) } };
    }
    case 'double-entity-quote': {
      const side = s => ({ quote: within(s?.quote, 4, 48), name: within(s?.name, 2, 26), context: within(s?.context ?? '', 0, 60) ?? null });
      const a = side(fields.a);
      const b = side(fields.b);
      if (![a, b].every(s => s.quote && s.name && s.context !== null)) return { error: 'two-person quote needs a quote and name for each side' };
      return { lines: [a.quote, a.name, a.context, b.quote, b.name, b.context], fields: { a, b } };
    }
    case 'stats-single-ent': {
      const headline = within(fields.headline, 2, 22);
      const stats = readStats(fields.stats, 3);
      if (!headline || !stats) return { error: 'player stats needs a headline and exactly 3 stats' };
      return { lines: [headline, ...stats.map(statLine)], fields: { headline, stats } };
    }
    case 'stats-double-ent': {
      const headline = within(fields.headline, 2, 30);
      const side = s => ({ name: within(s?.name, 2, 24), stats: readStats(s?.stats, 4) });
      const a = side(fields.a);
      const b = side(fields.b);
      if (!headline || ![a, b].every(s => s.name && s.stats)) return { error: 'head-to-head needs a headline and 2 players with 4 stats each' };
      return {
        lines: [headline, a.name, ...a.stats.map(statLine), b.name, ...b.stats.map(statLine)],
        fields: { headline, a, b },
      };
    }
    case 'player-stat-line': {
      const firstName = within(fields.firstName, 1, 18);
      const lastName = within(fields.lastName, 1, 24);
      const opponent = within(fields.opponent ?? '', 0, 32);
      const list = Array.isArray(fields.stats) ? fields.stats : [];
      if (list.length < 3 || list.length > 7) return { error: 'player stat line needs 3-7 stats' };
      const stats = list.map(stat => ({ value: within(stat?.value, 1, 7), label: within(stat?.label, 1, 18) }));
      if (!firstName || !lastName || opponent === null || stats.some(stat => !stat.value || !stat.label)) {
        return { error: 'player stat line needs a first name (max 18), last name (max 24), and stats with a value (max 7) and label (max 18)' };
      }
      const upper = stats.map(stat => ({ value: stat.value, label: stat.label.toUpperCase() }));
      return {
        lines: [`${firstName} ${lastName}`, ...(opponent ? [opponent] : []), ...upper.map(statLine)],
        fields: { firstName, lastName, opponent, stats: upper },
      };
    }
    case 'team-record': {
      const record = within(fields.record, 3, 12);
      const subline = within(fields.subline ?? '', 0, 40);
      if (!record || !/^\d{1,3}\s?[-–]\s?\d{1,3}(?:\s?[-–]\s?\d{1,2})?$/.test(record) || subline === null) {
        return { error: 'team record needs a record or score like 10-0 or 31-28 (max 12 chars) and an optional subline (max 40)' };
      }
      const tidy = record.replace(/\s+/g, '').replace(/–/g, '-');
      return { lines: [tidy, ...(subline ? [subline] : [])], fields: { record: tidy, subline } };
    }
    case 'listicle-type-1':
    case 'listicle-type-2': {
      const table = postType === 'listicle-type-1';
      // A one-line title that is too long is split at a word break (same words).
      const rawTitle = String(fields.title || '').split(/\n|\\n/).map(line => clean(line)).filter(Boolean);
      // Two lines are balanced: never a one-word last line ("…Most Career / Losses")
      // when the same words fit as two even lines.
      const oneWordTail = rawTitle.length === 2 && !/\s/.test(rawTitle[1]) && rawTitle[0].split(' ').length >= 2;
      const titleSource = (rawTitle.length === 1 && rawTitle[0].length > 30) || oneWordTail ? (balancedTwo(rawTitle.join(' '), 30) || (rawTitle.length === 1 ? chunkWords(rawTitle[0], 30, 2) : rawTitle)) : rawTitle;
      const titleLines = (titleSource.length ? titleSource : ['']).map(line => within(line, 1, 30)).slice(0, 3);
      if (!titleLines.length || titleLines.length > 2 || titleLines.some(line => !line)) return { error: `${postType} title needs 1-2 lines of max 30 chars` };
      const rows = Array.isArray(fields.rows) ? fields.rows.map((row, index) => ({
        rank: within(row?.rank ?? index + 1, 1, 3),
        entity: within(row?.entity, 1, 26),
        ...(table
          ? { metric1: withinDash(row?.metric1, 1, 18), metric2: withinDash(row?.metric2, 1, 14) }
          : { subtitle: within(row?.subtitle ?? '', 0, 28) }),
        team: within(row?.team ?? '', 0, 40) || '',
      })) : [];
      if (rows.length < 3 || rows.length > 10) return { error: `${postType} needs 3-10 rows` };
      const badRow = rows.findIndex(row => !row.rank || !row.entity || (table ? !row.metric1 || !row.metric2 : row.subtitle === null));
      if (badRow >= 0) return { error: `${postType} row ${badRow + 1} needs rank, entity (max 26 chars) and ${table ? 'two values (max 14 chars)' : 'a subtitle (max 28 chars)'}` };
      const headers = table ? {
        entityHeader: within(fields.entityHeader, 1, 14),
        metric1Header: within(fields.metric1Header, 1, 14),
        metric2Header: within(fields.metric2Header, 1, 14),
      } : {};
      if (table && Object.values(headers).some(value => !value)) return { error: 'listicle-type-1 needs three headers of max 14 chars' };
      const listicle = { title: titleLines.join('\n'), ...headers, rows };
      // "Highlight X in green": the row the brief names, matched to a row.
      const highlight = fields.highlight && BRIEF_CORE?.checkHighlight ? BRIEF_CORE.checkHighlight(fields.highlight, rows.map(row => row.entity)) : null;
      if (highlight) listicle.highlight = highlight;
      return { lines: [], fields: listicle, listicle };
    }
    default:
      return { error: `unsupported post type "${postType}"` };
  }
}

function isEsUrl(value) {
  try {
    const host = new URL(value).hostname;
    return host === 'essentiallysports.com' || host.endsWith('.essentiallysports.com');
  } catch (error) {
    return false;
  }
}

// A background scene for the optional AI image ("Scene image" button): places
// and objects only. Every word with a capital letter (names, teams, leagues,
// brands) is dropped, so an image is never asked for a real person or a logo.
function sceneText(value) {
  const text = clean(value).replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase());
  const words = text.split(' ').filter(word => word && !/[A-Z]/.test(word) && !/\d{2,}/.test(word));
  const scene = words.join(' ').replace(/[^a-z0-9 ,'-]/g, '').replace(/\s+/g, ' ').trim();
  return scene.length >= 8 ? scene.slice(0, 140) : '';
}

// researchUrls (optional Set): only articles research actually returned may be
// cited as a design's source.
function checkSpec(raw, index, allowedTypes, researchUrls = null) {
  const postType = String(raw?.postType || '').trim();
  if (!TEMPLATES[postType]) return { error: `design ${index + 1}: unsupported post type "${postType}"` };
  if (allowedTypes.length && !allowedTypes.includes(postType)) return { error: `design ${index + 1}: format not requested` };
  const checked = checkFields(postType, raw.fields || raw);
  // Alternatives the writer offered (same template, same facts): kept only
  // when they pass the template's limits; the brand checker sees them later.
  const alts = (Array.isArray(raw.alts) ? raw.alts : []).slice(0, 3)
    .map(alt => checkFields(postType, alt?.fields || alt))
    .filter(alt => !alt.error)
    .map(alt => ({ fields: alt.fields, lines: alt.lines, listicle: alt.listicle || null }));
  if (checked.error) {
    // The main version broke a limit but an alternative did not: use that.
    if (!alts.length) return { error: `design ${index + 1}: ${checked.error}` };
    Object.assign(checked, alts.shift());
  }
  // Which creative-director concept this design answers (c1-c4), if any.
  const conceptId = /^c[1-4]$/.test(String(raw.conceptId || '')) ? String(raw.conceptId) : '';
  return {
    spec: {
      id: `gen-${Date.now().toString(36)}-${index}`,
      ...(conceptId ? { conceptId } : {}),
      postType,
      label: TEMPLATES[postType].label,
      title: within(raw.title, 1, 80) || (checked.lines[0] || checked.listicle?.title.replace(/\n/g, ' ') || '').slice(0, 80),
      sport: within(raw.sport, 2, 20) || '',
      team: within(raw.team, 2, 40) || '',
      fields: checked.fields,
      lines: checked.lines,
      listicle: checked.listicle || null,
      alts: alts.filter(alt => alt.lines.join('|') !== checked.lines.join('|')),
      photoQuery: TEMPLATES[postType].photo ? (within(raw.photoQuery, 2, 80) || '') : '',
      scene: TEMPLATES[postType].photo ? sceneText(raw.scene) : '',
      photo: null,
      why: within(raw.why, 1, 220) || '',
      sources: (Array.isArray(raw.sources) ? raw.sources : [])
        .map(source => (typeof source === 'string' ? { url: source, title: '' } : source))
        .filter(source => isEsUrl(source?.url) && (!researchUrls || researchUrls.has(source.url)))
        .slice(0, 3)
        .map(source => ({ url: source.url, title: clean(source.title).slice(0, 120) })),
    },
  };
}

// ─── ES MCP tool discovery ─────────────────────────────────────────────────
const ROLE_PATTERNS = {
  images: /search[\w-]*images?|images?[\w-]*search/i,
  trending: /trend|popular|top[\s_-]?stor|hot[\s_-]?topic/i,
  stats: /stats?(?:$|_)|score|standing|player[\s_-]?(?:data|info)/i,
  articles: /article|stor(?:y|ies)|news|post|content/i,
  think: /generat|write|compose|draft|summari[sz]|intelligen|ask|answer|chat|complet|reason|copy/i,
};

// The real ES MCP tools we know how to call well come first.
const PREFERRED_TOOLS = { images: 'search_images', articles: 'query_articles' };

// Roles come from tool NAMES only: descriptions are too broad (e.g. an
// analytics tool that "answers questions" is not a writer).
function classifyTools(tools) {
  const named = tools.map(tool => ({ name: String(tool?.name || ''), schema: tool?.inputSchema || {} })).filter(t => t.name);
  const pick = role => {
    const override = TOOL_OVERRIDES[role];
    if (override) return named.find(t => t.name === override) || null;
    const preferred = named.find(t => t.name === PREFERRED_TOOLS[role]);
    if (preferred) return preferred;
    return named.find(t => ROLE_PATTERNS[role].test(t.name) && (role === 'images' || !ROLE_PATTERNS.images.test(t.name))) || null;
  };
  return { images: pick('images'), articles: pick('articles'), stats: pick('stats'), trending: pick('trending'), think: pick('think') };
}

const TEXT_KEYS = ['query', 'q', 'prompt', 'question', 'brief', 'input', 'text', 'message', 'topic', 'keyword', 'keywords', 'search'];

// Fill a tool's main text argument (from its JSON schema) plus a small limit.
function buildArgs(tool, text, extra = {}) {
  const props = tool.schema?.properties || {};
  const keys = Object.keys(props);
  const textKey = TEXT_KEYS.find(key => keys.includes(key) && (props[key]?.type || 'string') === 'string')
    || keys.find(key => props[key]?.type === 'string');
  const args = { ...extra };
  if (textKey) args[textKey] = text;
  ['per_page', 'limit', 'count', 'max_results', 'top_k', 'size'].forEach(key => {
    if (keys.includes(key) && args[key] == null) args[key] = 5;
  });
  const required = Array.isArray(tool.schema?.required) ? tool.schema.required : [];
  return required.every(key => args[key] != null) ? args : null;
}

function resultText(result) {
  if (!result) return '';
  const parts = [];
  (Array.isArray(result.content) ? result.content : []).forEach(item => {
    if (item?.type === 'text' && item.text) parts.push(item.text);
  });
  if (result.structuredContent) parts.push(JSON.stringify(result.structuredContent));
  if (!parts.length) parts.push(typeof result === 'string' ? result : JSON.stringify(result));
  return parts.join('\n').slice(0, 7000);
}

function urlsIn(text) {
  return [...new Set(String(text).match(/https?:\/\/[^\s"'<>)\]]+/g) || [])].filter(isEsUrl).slice(0, 8);
}

// ─── Research ──────────────────────────────────────────────────────────────
// Also drops instruction words ("make a post", "happy birthday") so searches use the name.
const STOP_WORDS = new Set(('a an and are as at be but by for from has have he her his in is it its make me of on or our post she so that the their them they this to us was we were what when who will with after before about says said just '
  + 'create design graphic cover quote stats stat posts happy birthday congrats congratulations need want please do some random player team').split(' '));

// WordPress search matches every word, so a whole sentence finds nothing.
// Search with the names (capitalised runs) or the first few key words.
function keyTerms(text) {
  const plain = clean(text).replace(/["“”][^"“”]*["“”]/g, ' ').replace(/\d[\d,.]*\+?%?(?:\s+[A-Za-z]{1,8}\b)?/g, ' ');
  const names = plain.match(/(?:[A-Z][a-zA-Z'.-]+\s+){1,3}[A-Z][a-zA-Z'.-]+/g);
  if (names) return names[0].trim();
  return plain.toLowerCase().split(/[^a-z0-9'-]+/).filter(word => word.length > 2 && !STOP_WORDS.has(word)).slice(0, 3).join(' ');
}

// The word that identifies who a text is about: a name's surname ("Patrick
// Mahomes Chiefs" -> "mahomes"), else the first key word ("lakers losing streak").
function mainWord(terms) {
  const words = String(terms || '').split(' ').filter(word => word.length > 2);
  const isName = words.length > 1 && /^[A-Z]/.test(words[0]) && /^[A-Z]/.test(words[1]);
  return (isName ? words[1] : words[0] || '').toLowerCase();
}

// ES search is slow when uncached (~15s), so: one search, and a shorter retry
// only when the first one came back empty quickly.
async function searchEsArticles(query) {
  const started = Date.now();
  const found = await searchEsArticlesOnce(query).catch(() => []);
  const shorter = String(query || '').split(' ').slice(0, 2).join(' ');
  if (found.length || shorter === query || Date.now() - started > 8000) return found;
  return searchEsArticlesOnce(shorter).catch(() => []);
}

async function searchEsArticlesOnce(query, timeoutMs = 20000) {
  if (!query) return [];
  const url = new URL(`${ES_WP_API}/posts`);
  url.searchParams.set('search', query);
  url.searchParams.set('per_page', '5');
  url.searchParams.set('_fields', 'id,date,link,title,excerpt,yoast_head_json.og_image');
  const response = await fetch(url, {
    headers: { 'User-Agent': 'ES-Designer/1.0 (+https://www.essentiallysports.com/)', Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data)) return [];
  return data.map(post => ({
    title: clean(post?.title?.rendered),
    url: post?.link || '',
    date: String(post?.date || '').slice(0, 10),
    excerpt: clean(post?.excerpt?.rendered).slice(0, 400),
    image: String(post?.yoast_head_json?.og_image?.[0]?.url || ''),
  })).filter(article => article.title && isEsUrl(article.url));
}

// ─── Fast research: ES tags ────────────────────────────────────────────────
// Every ES story is tagged with the people and teams in it. A tag lookup plus
// "posts with that tag" takes ~3s, against ~15s for a full-text search, and
// finds stories actually about the person (newest first).
const NAME_STOP = new Set(('a an the and or but of in on at to for with from by as is are was were be been can could will would should does do did has have had not no yes why how what when where who which this that these those it its his her their our my your '
  + 'after before just new big top best worst make create post headline story context sport breaking report reports says said fans season game games week today tonight again still now here there anyone everyone nobody '
  + 'stop stops win wins won lose loses lost beat beats over vs versus against i we he she they you if all every more most first last next one two three back off out up down into than then').split(' '));

// Likely names in a brief, most specific first: runs of capitalised words
// ("Caitlin Clark", "Indiana Fever"), then single names ("Lakers"). Labels
// from Trend Design ("Headline:", "Story:", "Sport: NBA") are skipped.
function nameCandidates(brief) {
  const multi = [];
  const single = [];
  // A Title Case headline makes every word look like a name: its words come
  // last, one by one ("Are The Lakers Already Cooked?" -> "Lakers").
  const late = [];
  String(brief || '').split('\n').forEach(rawLine => {
    if (/^\s*sport\s*:/i.test(rawLine)) return;
    const headline = /^\s*headline\s*:/i.test(rawLine);
    const line = rawLine.replace(/^\s*(?:headline|story|context)\s*:\s*/i, '').replace(/["“”][^"“”]*["“”]/g, ' , ');
    let run = [];
    const flush = () => {
      if (headline) late.push(...run.filter(word => word.length >= 4));
      else if (run.length >= 2) multi.push(run.slice(0, 3).join(' '));
      else if (run.length === 1 && run[0].length >= 4) single.push(run[0]);
      run = [];
    };
    line.split(/\s+/).forEach(token => {
      const word = token.replace(/(?:['’]s|['’])$/i, '').replace(/^[^A-Za-z]+|[^A-Za-z.'’-]+$/g, '');
      // A possessive ends the name run ("Warriors' Steph Curry" -> "Warriors", "Steph Curry").
      const breaks = (/[,.;:!?()]$/.test(token) && !/^[A-Z]\.$/.test(token)) || /[a-z]['’]s?$/i.test(token);
      const isName = /^[A-Z][a-zA-Z.'’-]*$/.test(word) && !NAME_STOP.has(word.toLowerCase()) && !/^[A-Z]{2,4}$/.test(word);
      if (isName) run.push(word); else flush();
      if (breaks) flush();
    });
    flush();
  });
  if (!multi.length && !single.length && !late.length) {
    const words = keyTerms(brief).split(' ').filter(word => word.length > 2);
    if (words.length >= 2) multi.push(words.slice(0, 2).join(' '));
    single.push(...words.slice(0, 2));
  }
  return [...new Set([...multi, ...single, ...late])].slice(0, 4);
}

const normName = text => clean(text).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const WP_HEADERS = { 'User-Agent': 'ES-Designer/1.0 (+https://www.essentiallysports.com/)', Accept: 'application/json' };

// The best ES tag for one candidate name: an exact name, or a team whose
// full name ends with it ("Lakers" -> "Los Angeles Lakers"); most used wins.
async function esTagFor(candidate) {
  const url = new URL(`${ES_WP_API}/tags`);
  url.searchParams.set('search', candidate);
  url.searchParams.set('orderby', 'count');
  url.searchParams.set('order', 'desc');
  url.searchParams.set('per_page', '6');
  url.searchParams.set('_fields', 'id,name,count');
  const response = await fetch(url, { headers: WP_HEADERS, signal: AbortSignal.timeout(6000) });
  const tags = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(tags)) return null;
  const want = normName(candidate);
  const match = tags.filter(tag => Number(tag?.count) >= 3).find(tag => {
    const name = normName(tag.name);
    return name === want || name.endsWith(` ${want}`) || (want.endsWith(` ${name}`) && name.includes(' '));
  });
  return match ? { id: match.id, name: clean(match.name), count: Number(match.count) } : null;
}

const toArticle = post => ({
  title: clean(post?.title?.rendered),
  url: post?.link || '',
  date: String(post?.date || '').slice(0, 10),
  excerpt: clean(post?.excerpt?.rendered).slice(0, 400),
  // The article body backs the fact check (numbers and quotes deep in a story).
  body: clean(post?.content?.rendered).slice(0, 9000),
  image: String(post?.yoast_head_json?.og_image?.[0]?.url || ''),
});

async function esPostsByTags(ids) {
  if (!ids.length) return [];
  const url = new URL(`${ES_WP_API}/posts`);
  url.searchParams.set('tags', ids.join(','));
  url.searchParams.set('per_page', '6');
  url.searchParams.set('_fields', 'id,date,link,title,excerpt,content,yoast_head_json.og_image');
  const response = await fetch(url, { headers: WP_HEADERS, signal: AbortSignal.timeout(8000) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data)) return [];
  return data.map(toArticle).filter(article => article.title && isEsUrl(article.url));
}

// Research results are reused for 10 minutes (Retry, the same brief again).
const COVERAGE_CACHE = new Map();
const COVERAGE_TTL_MS = 10 * 60 * 1000;

// ES coverage for a brief: tagged stories (fast) about up to two people or
// teams, else the slow full-text search. Returns { articles, tags }.
// query (optional): the topic words to search when no tag matches ("nfl
// players", "f1 race"); keyTerms(brief) dropped short words like "f1".
async function esCoverage(brief, query = '') {
  const candidates = nameCandidates(brief);
  const key = `${candidates.join('|') || keyTerms(brief)}|${query}`;
  const hit = COVERAGE_CACHE.get(key);
  if (hit && Date.now() - hit.at < COVERAGE_TTL_MS) return hit.value;
  const found = await Promise.all(candidates.map(name => esTagFor(name).catch(() => null)));
  const tags = [];
  found.forEach(tag => {
    if (tag && !tags.some(t => t.id === tag.id) && tags.length < 2) tags.push(tag);
  });
  let articles = await esPostsByTags(tags.map(tag => tag.id)).catch(() => []);
  if (!articles.length && query) articles = await searchEsArticles(query).catch(() => []);
  if (!articles.length) articles = await searchEsArticles(keyTerms(brief)).catch(() => []);
  const value = { articles, tags };
  if (articles.length) {
    if (COVERAGE_CACHE.size > 100) COVERAGE_CACHE.delete(COVERAGE_CACHE.keys().next().value);
    COVERAGE_CACHE.set(key, { at: Date.now(), value });
  }
  return value;
}

function imageUrlsFromMcp(text) {
  const urls = String(text).match(/https?:\/\/[^\s"'<>)\]]+/g) || [];
  const s3 = [...String(text).matchAll(/s3:\/\/([^/\s"']+)\/([^\s"'<>)]+)/g)]
    .filter(match => match[1] === ES_IMAGE_BUCKET)
    .map(match => `https://${match[1]}.s3.amazonaws.com/${match[2]}`);
  return [...urls, ...s3].filter(url => {
    try {
      const host = new URL(url).hostname;
      return /\.(jpe?g|png|webp)(\?|$)/i.test(url) && (PROXY_IMAGE_HOSTS.has(host) || (host.endsWith('.amazonaws.com') && url.includes(ES_IMAGE_BUCKET)));
    } catch (error) {
      return false;
    }
  });
}

const proxied = url => `/api/es-image-search?image=${encodeURIComponent(url)}`;

// ES agency images via MCP first, else the lead image of the newest ES story
// about the same person (from research when possible, saving a slow search).
async function findPhoto(query, mcp, tools, articles = []) {
  if (!query) return null;
  try {
    if (mcp && tools.images) {
      const url = (await mcpImages(query, mcp, tools))[0];
      if (url) return { title: query, sourceUrl: url, url: proxied(url) };
    }
    const terms = keyTerms(query) || query;
    const surname = mainWord(terms);
    const known = articles.find(a => canProxy(a.image) && surname && `${a.title} ${a.excerpt}`.toLowerCase().includes(surname));
    const article = known || (await esCoverage(query).catch(() => ({ articles: [] }))).articles.find(a => canProxy(a.image));
    return article ? { title: article.title, sourceUrl: article.image, url: proxied(article.image) } : null;
  } catch (error) {
    return null;
  }
}

// ES MCP query_articles returns markdown records like:
//   **[Title](https://www.essentiallysports.com/...)**
//   Sport: NBA | Writer: ... | Published: 17:30 | Entity: Lebron James,76Ers | Type: ...
function parseEsArticles(text) {
  const records = [];
  const re = /\*\*\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)\*\*\s*\n([^\n]*)/g;
  let match;
  while ((match = re.exec(String(text)))) {
    const meta = match[3];
    const field = name => (meta.match(new RegExp(`${name}:\\s*([^|]+)`)) || [])[1]?.trim() || '';
    const sport = field('Sport').split('/')[0].trim();
    const entities = field('Entity');
    records.push({
      title: clean(match[1]),
      url: match[2],
      date: '',
      sport,
      excerpt: [sport && `Sport: ${sport}.`, entities && `Tagged: ${entities}.`].filter(Boolean).join(' '),
      image: '',
    });
  }
  return records.filter(article => isEsUrl(article.url));
}

// Recent ES coverage about the person, ranked by readership (keyword = title search).
async function queryEsArticles(mcp, tool, name) {
  if (!name) return [];
  const since = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const ask = args => mcp.callTool(tool.name, { keyword: name, limit: 8, order_by: 'total_pageviews', order_dir: 'desc', ...args }, { timeoutMs: 12000 })
    .then(result => parseEsArticles(resultText(result)));
  const recent = await ask({ publish_date_start: since });
  return recent.length ? recent : ask({});
}

// trend (optional, _trend-context.js normalizeTrend): the Trends story this
// brief came from. Its real headlines lead the digest and join the corpus and
// sources; its AI angle ideas stay apart (out.trendIdeas, prompts only, never
// the corpus). No extra network calls.
async function research(brief, mcp, tools, notes, trend = null, query = '') {
  const out = { articles: [], tags: [], digest: '', corpus: '', sources: [] };
  const fromTrend = trend ? TREND.trendResearch(trend) : null;
  const sections = [];
  // What ES search looks for: the brief's subject (or "NFL quarterbacks"),
  // never the instruction words ("listicle top" found nothing useful).
  const name = clean(query) || keyTerms(brief).split(' ').slice(0, 2).join(' ');
  const tryTool = async (role, label) => {
    if (!mcp || !tools[role]) return;
    if (role === 'articles' && tools.articles.name === 'query_articles') {
      try {
        const articles = await queryEsArticles(mcp, tools.articles, name);
        if (articles.length) {
          out.mcpArticles = articles;
          sections.push(`## Recent ES articles about ${name} (ES MCP, most read first)\n${articles.map(a => `- ${a.title} ${a.url}\n  ${a.excerpt}`).join('\n')}`);
          out.sources.push(...articles.map(a => a.url));
        }
      } catch (error) {
        notes.push(`ES articles lookup failed: ${String(error.message || error).slice(0, 120)}`);
      }
      return;
    }
    const args = buildArgs(tools[role], brief);
    if (!args) return;
    try {
      const text = resultText(await mcp.callTool(tools[role].name, args, { timeoutMs: 9000 }));
      if (text) {
        sections.push(`## ${label} (ES MCP: ${tools[role].name})\n${text.slice(0, 3500)}`);
        out.sources.push(...urlsIn(text));
      }
    } catch (error) {
      notes.push(`${label} lookup failed: ${String(error.message || error).slice(0, 120)}`);
    }
  };
  await Promise.all([
    tryTool('articles', 'ES articles'),
    tryTool('stats', 'Stats'),
    // ES stories tagged with the people in the brief (fast). Skipped when
    // ES MCP's query_articles supplies tagged articles instead.
    (mcp && tools.articles?.name === 'query_articles' ? Promise.resolve({ articles: [], tags: [] }) : esCoverage(brief, clean(query)))
      .then(coverage => { out.articles = coverage.articles; out.tags = coverage.tags; }).catch(() => {}),
  ]);
  if (!out.mcpArticles?.length && !out.articles.length && mcp && tools.articles?.name === 'query_articles') {
    const coverage = await esCoverage(brief, clean(query)).catch(() => ({ articles: [], tags: [] }));
    out.articles = coverage.articles;
    out.tags = coverage.tags;
  }
  if (out.articles.length) {
    if (out.tags.length) sections.push(`ES tags (who the stories are about): ${out.tags.map(tag => tag.name).join(', ')}`);
    sections.push(`## Latest ES coverage\n${out.articles.map(a => `- ${a.title} (${a.date}) ${a.url}\n  ${a.excerpt}`).join('\n')}`);
    out.sources.push(...out.articles.map(a => a.url));
  }
  // ES MCP records (tagged with sport and teams) lead; site search adds images.
  if (out.mcpArticles?.length) {
    const seen = new Set(out.mcpArticles.map(a => a.url));
    out.articles = [...out.mcpArticles, ...out.articles.filter(a => !seen.has(a.url))];
  }
  if (fromTrend) {
    out.sources.push(...fromTrend.sources);
    out.trend = { id: trend.id, title: trend.title, team: fromTrend.teamName, photo: fromTrend.photo, whyNow: fromTrend.whyNow, related: trend.related.length, ideas: Boolean(fromTrend.ideas) };
    out.trendIdeas = fromTrend.ideas;
    out.trendLines = [trend.title, ...trend.related.map(r => r.title)];
  }
  out.sources = [...new Set(out.sources)];
  // The prompt gets a digest plus the opening of the top stories (facts the
  // model can use); kept to ~7k chars so the backup models' limits hold.
  const leads = out.articles.filter(a => a.body).slice(0, 3)
    .map(a => `## From "${a.title}" (${a.url})\n${a.body.slice(0, 900)}`);
  // A trend's own headlines go first: they are short, and they are the story.
  out.digest = [fromTrend?.section || '', sections.join('\n\n').slice(0, 5000), ...leads].filter(Boolean).join('\n\n').slice(0, 7500);
  // The fact check uses everything research saw, not the shortened digest, so
  // a real quote or number deep in an article is not mistaken for invented.
  out.corpus = [fromTrend?.corpus || '', ...sections, ...out.articles.map(a => `${a.title}. ${a.excerpt} ${a.body || ''}`)].filter(Boolean).join('\n').slice(0, 80000);
  return out;
}

// ─── Think ─────────────────────────────────────────────────────────────────
// Hand-written model answers: the format, template choice and ES voice to copy.
// They demonstrate structure only; their facts are illustrative.
const GOLD_EXAMPLES = [
  {
    brief: 'Mahomes after the Chiefs win: "We are not done yet." 320 YDS, 3 TD, 1 INT',
    designs: [
      { postType: 'stats-single-ent', sport: 'NFL', team: 'Kansas City Chiefs', fields: { headline: 'Mahomes Delivers', stats: [{ value: '320', label: 'YDS' }, { value: '3', label: 'TD' }, { value: '1', label: 'INT' }] }, photoQuery: 'Patrick Mahomes Chiefs' },
      { postType: 'quote', sport: 'NFL', team: 'Kansas City Chiefs', fields: { lines: ['We Are Not', 'Done Yet'] }, photoQuery: 'Patrick Mahomes Chiefs' },
      { postType: 'cover', sport: 'NFL', team: 'Kansas City Chiefs', fields: { pills: ['Can Anyone', 'Stop Mahomes?'] }, photoQuery: 'Patrick Mahomes Chiefs' },
    ],
  },
  {
    brief: 'TOP 3 RUSHING YARDS THIS SEASON\nRank\nPlayer\nTeam\nYards\n1\nDerrick Henry\nRavens\n1,120\n2\nSaquon Barkley\nEagles\n1,050\n3\nJosh Jacobs\nPackers\n980',
    designs: [
      { postType: 'listicle-type-1', sport: 'NFL', team: '', fields: { title: 'Top 3 Rushing Yards\nThis Season', entityHeader: 'Player', metric1Header: 'Team', metric2Header: 'Yards', rows: [{ rank: '1', entity: 'Derrick Henry', metric1: 'Ravens', metric2: '1,120', team: 'Baltimore Ravens' }, { rank: '2', entity: 'Saquon Barkley', metric1: 'Eagles', metric2: '1,050', team: 'Philadelphia Eagles' }, { rank: '3', entity: 'Josh Jacobs', metric1: 'Packers', metric2: '980', team: 'Green Bay Packers' }] } },
    ],
  },
  {
    brief: 'Luka Doncic drops 43 PTS 11 REB 9 AST 4 STL in 36 MIN against the Suns',
    designs: [
      { postType: 'player-stat-line', sport: 'NBA', team: 'Los Angeles Lakers', fields: { firstName: 'Luka', lastName: 'Doncic', opponent: 'V/S The Suns', stats: [{ value: '36', label: 'MIN' }, { value: '43', label: 'PTS' }, { value: '11', label: 'REB' }, { value: '9', label: 'AST' }, { value: '4', label: 'STL' }] }, photoQuery: 'Luka Doncic Lakers' },
      { postType: 'cover', sport: 'NBA', team: 'Los Angeles Lakers', fields: { pills: ['Luka Was', 'Everywhere'] }, photoQuery: 'Luka Doncic Lakers' },
    ],
  },
  {
    brief: 'make a post about the Warriors trade rumours',
    designs: [
      { postType: 'cover', sport: 'NBA', team: 'Golden State Warriors', fields: { pills: ['Are The Warriors', 'About To Blink?'] }, photoQuery: 'Stephen Curry Warriors' },
    ],
  },
];

// Lower-case letters and digits only, for comparing words regardless of
// punctuation, curly quotes or line splits.
const squash = text => ` ${String(text || '').toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9]+/g, ' ').trim()} `;

// A quote design whose words are not in the brief or the research was made up.
function fakeQuote(spec, source) {
  const quotes = spec.postType === 'quote' ? [spec.lines.join(' ')]
    : spec.postType === 'long-quote' ? [spec.lines[0]]
      : spec.postType === 'double-entity-quote' ? [spec.fields.a.quote, spec.fields.b.quote]
        : [];
  const made = quotes.find(quote => squash(quote).trim().length >= 4 && !source.includes(squash(quote)));
  return made ? `quote "${made}" is not in the brief or the ES research; quotes must be real words someone said` : '';
}

// ─── Long Quote speaker (name tag) ─────────────────────────────────────────
// Long Quote prints a name tag; with no speaker it reads the template's
// "BY ES STAFF", which put a player's words under ES's name (audit
// 2026-12-04). The speaker is only ever a name the brief or the research
// holds, never invented:
//   1. the brief's own attribution of these words ("Mahomes on the loss:
//      "..."", frameup-brief-core readQuotes, the rule of
//      frameup-brief-apply.js speakerOf). The writer's name replaces it only
//      when it is MORE of the same name: every word of the brief's name plus
//      more ("Mahomes" -> "Patrick Mahomes"), or the brief's own words at that
//      spot (readQuotes reads "Chiefs QB Patrick Mahomes said:" as Patrick
//      Mahomes since 2026-12-10; a shorter cut it may still make is overlapped
//      by the name written there). A name that only shares a word
//      never wins: "Jason Kelce on the loss" stays Jason, never "Travis Kelce";
//      never fewer words than the brief's ("Patrick Surtain" never "Patrick"),
//      and a bare surname of the run's person goes to the person;
//   2. no attribution in the brief: the writer's "speaker" only when it is
//      the run's own person (same surname, one name inside the other) and
//      the brief or the research has that name. The prompt allows Long Quote
//      only for the main person's words; a name merely mentioned in the
//      research ("Andy Reid praised Patrick Mahomes") is not who said them;
//      when the brief quotes these words, the writer's name must also be the
//      last name written before the quote ("Travis Kelce and Jason Kelce
//      said:" names nobody, never the main person);
//   3. a research quote with these words (the web research's speaker).
// Then the full name when the run's person has the same surname (the brief
// rule). '' = nobody named: generate() drops that Long Quote (no AI call).
// A wrong name on a quote is worse than none, so every doubt names nobody.
// A name: capitalised words (name particles aside), never ES itself or an
// instruction ("Make a long quote post: "..."" names nobody).
const NAME_PARTICLE = /^(?:de|da|di|del|della|der|den|van|von|la|le|du|st\.?|jr\.?|sr\.?|ii|iii|iv)$/i;
function speakerName(value) {
  const name = clean(value).replace(/^by\s+/i, '').replace(/[.,;:]+$/, '');
  if (!/^\p{L}[\p{L}\p{M} .'’-]{1,39}$/u.test(name)) return '';
  if (/\b(?:es|staff|essentiallysports)\b/i.test(name) || /^(?:make|create|do|design|give|need|want|please|post|use|turn|write|build)\b/i.test(name)) return '';
  return name.split(' ').every(word => /^\p{Lu}/u.test(word) || NAME_PARTICLE.test(word)) ? name : '';
}
// Capitalised words that are not a name (a sentence start, a label, an ask).
const NOT_SPEAKER_WORD = /^(?:the|an|he|she|his|her|they|their|we|it|its|this|that|these|those|here|there|what|who|why|how|when|where|after|before|in|on|at|for|and|but|so|then|now|today|tonight|watch|listen|read|make|create|design|use|write|please|post|long|quote|quotes|slide|cover|headline|title|text|caption|image|photo|full|said|says|es|essentiallysports|nfl|nba|wnba|mlb|nhl|cfb|cbb)$/;
const lastWord = value => squash(value).trim().split(' ').pop() || '';
function quoteSpeaker(text, given, { brief = '', corpus = '', person = '', quotes = [] } = {}) {
  const source = squash(`${brief}\n${corpus}`);
  const said = squash(text).trim();
  // A named quote whose words are these (or hold them: the writer may trim).
  const attributed = list => {
    const named = (Array.isArray(list) ? list : [])
      .map(q => ({ name: speakerName(q?.name), text: squash(q?.text).trim() }))
      .filter(q => q.name && q.text.length >= 4);
    return (said && named.find(q => q.text.includes(said) || said.includes(q.text))) || null;
  };
  const briefQuote = attributed(BRIEF_CORE.readQuotes(String(brief || '')));
  const fromBrief = briefQuote?.name || '';
  const writer = speakerName(given);
  const writerKnown = writer && source.includes(squash(writer));
  const words = name => squash(name).trim().split(' ').filter(word => word.length > 1);
  const inside = (part, whole) => words(part).length > 0 && words(part).every(word => words(whole).includes(word));
  // The run's own person: same surname, one name inside the other.
  const isPerson = name => Boolean(person) && lastWord(name) === lastWord(person) && (inside(name, person) || inside(person, name));
  // The writer's name is the brief's attribution with more of the name.
  const moreOfBrief = () => {
    // A bare surname that is the run's person's goes to the person (below),
    // never to another, longer writer name ("Mahomes" stays Patrick, not "Pat Mahomes").
    if (words(fromBrief).length === 1 && person && lastWord(person) === lastWord(fromBrief) && !isPerson(writer)) return false;
    if (inside(fromBrief, writer) && words(writer).length > words(fromBrief).length) return true;
    // Never fewer words than the brief wrote ("Patrick Surtain" never becomes "Patrick").
    if (words(writer).length < words(fromBrief).length) return false;
    // The brief's words at the attribution spot: the writer's name overlaps them.
    const text = squash(brief);
    const quoteAt = text.indexOf(` ${briefQuote.text} `);
    const short = ` ${squash(fromBrief).trim()} `;
    const nameAt = text.lastIndexOf(short, quoteAt < 0 ? text.length : quoteAt);
    if (nameAt < 0) return false;
    const full = ` ${squash(writer).trim()} `;
    for (let at = text.indexOf(full); at >= 0; at = text.indexOf(full, at + 1)) {
      if (at < nameAt + short.length - 1 && at + full.length - 1 > nameAt) return true;
    }
    return false;
  };
  // The brief has these words in a quote but its attribution did not read
  // cleanly: the writer's name counts only when it is the last name written
  // before the quote ("Chiefs QB Patrick Mahomes said:"). Another name closer
  // to the quote ("Travis Kelce's brother Jason Kelce said:") names nobody,
  // never the run's main person.
  const nearestNameFits = () => {
    const raw = String(brief || '');
    let from = 0;
    for (const match of raw.matchAll(/["“]([^"”]{2,400})["”]/g)) {
      const quoted = squash(match[1]).trim();
      if (quoted.length >= 4 && said && (quoted.includes(said) || said.includes(quoted))) {
        const names = (raw.slice(from, match.index).match(/\p{Lu}[\p{L}\p{M}'’.-]*(?:[ \t]+(?:\p{Lu}[\p{L}\p{M}'’.-]*|de|da|di|del|van|von|la|le))*/gu) || [])
          .map(run => run.replace(/['’]s\b/g, '').replace(/[.]+$/, ''))
          .filter(run => words(run).length && !words(run).every(word => NOT_SPEAKER_WORD.test(word)));
        if (!names.length) return true; // no name before it at all: the person rule below
        const nearest = names[names.length - 1];
        return lastWord(nearest) === lastWord(writer) && (inside(writer, nearest) || inside(nearest, writer));
      }
      from = match.index + match[0].length;
    }
    return true; // the words are not quoted in the brief (research words)
  };
  let name = fromBrief ? (writerKnown && moreOfBrief() ? writer : fromBrief)
    : writerKnown && isPerson(writer) && nearestNameFits() ? writer
      : attributed(quotes.filter(q => source.includes(squash(q?.name))))?.name || '';
  // A surname alone becomes the person's full name ("Travis Kelce" never becomes "Jason Kelce").
  const full = clean(person);
  if (name && full && !name.includes(' ') && lastWord(full) === lastWord(name)) name = full;
  return name.slice(0, 40);
}
// Puts the speaker on a Long Quote spec and its alternatives (an alternative
// that names nobody keeps the design's speaker: same template, same facts;
// one attributed to someone else gets that name). fallback: the speaker this
// design already had (a rewrite or a second look keeps the person's words).
// -> the speaker ('' = nobody named).
function nameSpeaker(spec, ctx, fallback = '') {
  if (spec?.postType !== 'long-quote') return '';
  const speaker = quoteSpeaker(spec.fields?.text, spec.fields?.speaker, ctx) || speakerName(fallback);
  if (speaker) spec.fields = { ...spec.fields, speaker };
  else if (spec.fields) delete spec.fields.speaker;
  if (Array.isArray(spec.alts)) {
    spec.alts = spec.alts.filter(alt => {
      const own = quoteSpeaker(alt.fields?.text, alt.fields?.speaker, ctx) || speaker;
      if (own) alt.fields = { ...alt.fields, speaker: own };
      return Boolean(own);
    });
  }
  return speaker;
}
const NO_SPEAKER = 'long quote names no speaker from the brief or the research (its name tag would read BY ES STAFF under their words)';

// The short follow-up for rejected designs: errors, the designs, the shapes.
// concepts (optional): the director's concepts, so a fix keeps each design's angle.
function repairPrompt(brief, broken, found = null, concepts = []) {
  const shapes = [...new Set(broken.map(p => p.raw?.postType).filter(type => TEMPLATES[type]))]
    .map(type => `- ${type}: ${writerShape(type)}`).join('\n');
  // Number or quote problems need the facts to fix them with.
  const needsFacts = broken.some(p => (p.lint || []).some(issue => /unsourced/.test(issue.code)));
  return [
    'Our brand checker rejected these EssentiallySports Instagram designs. Fix each so it passes, or leave it out.',
    'Keep the person\'s exact words and numbers. Quotes must be words that appear in the brief or the facts. Respect every character limit; shorter lines look bigger on the design.',
    ...RULES.VOICE.map(line => `- ${line}`),
    `Brief: ${brief.slice(0, 600)}`,
    `Errors (each says how to fix it):\n- ${broken.map(p => p.error).join('\n- ')}`,
    `Rejected designs:\n${JSON.stringify(broken.map(p => p.raw)).slice(0, 2500)}`,
    ...broken.map((p, i) => {
      const concept = concepts.find(c => c.id === p.raw?.conceptId);
      return concept ? `Angle to keep for rejected design ${i + 1}: ${JSON.stringify(concept.angle)} (keep "conceptId": "${concept.id}")` : '';
    }),
    shapes ? `Template fields:\n${shapes}` : '',
    needsFacts && found?.digest ? `Facts you may use (ES research):\n${found.digest.slice(0, 2500)}` : '',
    'Reply with JSON only: {"designs": [...]}',
  ].filter(Boolean).join('\n');
}

function goldExamplesText() {
  return GOLD_EXAMPLES.map(example => `Brief: ${example.brief.replace(/\n/g, ' / ')}\nAnswer: ${JSON.stringify({ designs: example.designs })}`).join('\n\n');
}

// direction (optional): { concepts, houseStyle, perConcept, steer } from the
// creative director (or the directions the editor picked). With no concepts,
// an editor steer (tone, audience) still reaches the writer.
// The part before PROMPT_CACHE_BREAK never changes with it (the cache holds).
function buildPrompt(brief, found, allowedTypes, count, pastExamples = '', avoid = [], direction = null, ask = '') {
  const block = direction?.concepts?.length
    ? director.conceptsBlock(direction.concepts, count, direction.houseStyle || [], { perConcept: direction.perConcept || 1, steer: direction.steer || null })
    : director.steerLines(director.normalizeSteer(direction?.steer || {})).join('\n');
  // The catalog lists every template, whatever the editor picked, so the
  // cached prefix is the same for every format choice (one cache entry, not
  // one per choice). The picked formats go after the break; checkSpec still
  // rejects any other template.
  const catalog = Object.entries(TEMPLATES)
    .map(([type, t]) => `- ${type} (${t.label}): ${t.use}\n  fields: ${writerShape(type)}`)
    .join('\n');
  const picked = allowedTypes.filter(type => TEMPLATES[type]);
  return [
    'You are the senior social designer at EssentiallySports (ES), a US sports media brand.',
    'Plan distinct Instagram post designs for the brief below, each using one of our templates.',
    'First understand the brief: who or what it is about, and what the person wants.',
    '- If the brief already contains the post text (words in quotation marks, a headline, numbers), use those exact words and numbers. You may only split them into lines and fix capitalisation.',
    '- If the brief is an instruction (e.g. "stats post on Mahomes\' last game"), write the copy yourself using ONLY facts from the ES research below.',
    'Rules:',
    '- Never invent numbers, quotes or results. If a fact is missing, choose a template that does not need it, or return fewer designs.',
    '- Quotes must be real (from the brief or the research). Quote shows no name and Long Quote names only its "speaker", so use them ONLY for words said BY the post\'s main person (a Long Quote\'s speaker is whoever the brief or the research says said those exact words, named as written there; leave it empty when neither says who; never a name only mentioned nearby). Words said about them by someone else need the Two-Person Quote (which names both speakers) or no quote at all.',
    '- Player Stats and Head-to-Head are ONLY for real game or season performance numbers with standard labels (PTS, REB, AST, YDS, TD, INT, HR, RBI, AVG, G, GOALS...). Never use ages, years, dates, contract money, deficits or rankings as stats. No such numbers: skip the stats templates.',
    '- Player Stat Line is ONE player\'s line from ONE game: 3-7 stats from the brief or research, each value kept with its own label exactly as written there (never move a number to another label; 30 PTS stays 30 | PTS). opponent is "V/S THE <TEAM NICKNAME>" only when the opponent is stated, else empty. Prefer it over Player Stats when there are 4 or more stats.',
    '- Team Record / Score only when the brief or research states the record or final score (10-0, 31-28): copy it exactly, set team to that team. The subline is a short label (UNDEFEATED SEASON, FINAL), never a new number.',
    ...RULES.VOICE.map(line => `- ${line}`),
    '- Title Case for pills and headlines.',
    '- ES Covers are HOOKS, not summaries: a bold claim or a curious question in 2-8 words, e.g. "Does Patrick Mahomes Really Deserve This?", "Warriors\' $40M Gamble Just Got Worse", "Are Steelers Doomed at QB?". Never just list the facts on a Cover.',
    '- Player Stats headlines are a short reaction, not a label: e.g. "Statement Made", "No One Can Stop Her", "Mahomes Delivers".',
    '- Respect every character limit exactly; anything longer is rejected. Shorter is better.',
    '- Vary the templates when the story allows it.',
    '- Give the editor choices: whenever the brief has a real story, return at least 2 designs. When only Covers fit (no quote, no game numbers), return 3 Covers with clearly different hooks built on the brief\'s facts (a headline from the brief comes first, word for word). A different hook is an opinion or question, not a new fact.',
    '- Every design is about the brief\'s own story or moment. The ES research is for facts, the current team and context; never switch to a different story from the research (a book, an injury, a trade) unless the brief is only a name or a topic.',
    '- If the brief is a ranking, table or top-N list (even pasted with one value per line), make ONE listicle-type-1 (Rankings Table, when rows have number columns) or listicle-type-2 (Ranked List) design with all rows in order, using the exact names and values. Never split a list into one post per row. You may add one Cover with the headline as a second option. Fill every row\'s "team" with the team that person or pair did it with (e.g. Tom Brady & Bill Belichick: New England Patriots); each row is coloured in its team\'s brand colours.',
    '- Work out the person\'s CURRENT team and league from the ES research (newest coverage wins; players change teams). sport is the league: NFL, NBA, WNBA, MLB, CFB (college football), CBB Men, CBB Women, Tennis. team is that person\'s own team, full name, e.g. "Kansas City Chiefs" (never the opponent). Our templates use the team\'s brand colours, so get the team right.',
    '- A team named in the brief (e.g. "Dream duo", "after the Chiefs win") is the team; it beats anything you remember, since players move.',
    '- Every design about the same person uses the same CURRENT team; a duo or list from one team uses that team on every design. If unsure of a team, leave it empty rather than guess an old team.',
    '- What the brief states counts as true: "a post about the Lakers losing streak" lets you write Cover hooks about that streak (no invented numbers). Only if the brief gives you nothing true to say (no story, no facts, no quote, nothing in the ES research, e.g. "a stats post on a random player"), return {"designs": []}.',
    '- photoQuery is 2-5 words: the person plus their current team, e.g. "Patrick Mahomes Chiefs".',
    '- scene (photo templates only) is 5-14 lowercase words for an optional AI background image: a place or objects that fit the story, with NO people, faces, names, teams, logos, jerseys or text, e.g. "empty football stadium at night under bright floodlights".',
    '- A brief from Trend Design has labelled lines. "Headline:" is the headline the editor picked: put it word for word on a Cover (split into pills of max 20 chars; fix capitalisation only). "Story:" and "Context:" are the news to work from. "Sport:" is the league.',
    ...GUIDE.directorLines(),
    '',
    `Templates:\n${catalog}`,
    '',
    `Model answers (copy the format, template choice and voice; not the facts):\n${goldExamplesText()}`,
    '',
    PROMPT_CACHE_BREAK,
    ...(pastExamples ? [`Real ES posts on similar topics (style and template choice only; never reuse their facts, names or numbers):\n${pastExamples}`, ''] : []),
    ...(block ? [block, ''] : []),
    ...(picked.length ? [`The editor picked these formats. Use ONLY these templates (any other template is rejected): ${picked.map(type => `${type} (${TEMPLATES[type].label})`).join(', ')}.`, ''] : []),
    ...(ask ? [ask, ''] : []),
    `Brief: ${brief}`,
    `Return up to ${count} designs.`,
    ...(avoid.length ? ['', `The editor asked for a fresh take: do not reuse these lines: ${avoid.map(line => JSON.stringify(line)).join(', ')}`] : []),
    '',
    `ES research:\n${found.digest || '(no ES coverage found)'}`,
    '',
    ...(found.trendIdeas ? [found.trendIdeas, ''] : []),
    'For every design except listicles, add "alts": up to 2 alternative versions of the same template built on the same facts, each a clearly different hook or wording (fields objects only). The editor can switch between them with one click.',
    '',
    'Reply with JSON only, no prose:',
    direction?.concepts?.length
      ? '{"designs": [{"conceptId": "c1", "postType": "...", "title": "short name", "sport": "...", "team": "...", "fields": {...}, "alts": [{...fields}, {...fields}], "photoQuery": "...", "scene": "...", "why": "the concept\'s angle", "sources": ["ES article URLs you used"]}]}'
      : '{"designs": [{"postType": "...", "title": "short name", "sport": "...", "team": "...", "fields": {...}, "alts": [{...fields}, {...fields}], "photoQuery": "...", "scene": "...", "why": "one short sentence on why this template fits", "sources": ["ES article URLs you used"]}]}',
  ].join('\n');
}

function extractJson(text) {
  const raw = String(text || '');
  const start = raw.search(/[{[]/);
  if (start < 0) return null;
  for (let end = raw.length; end > start; end -= 1) {
    const ch = raw[end - 1];
    if (ch !== '}' && ch !== ']') continue;
    try {
      return JSON.parse(raw.slice(start, end));
    } catch (error) {
      // keep shrinking
    }
  }
  return null;
}

const designsFrom = parsed => (Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.designs) ? parsed.designs : []));

async function thinkWithMcp(prompt, mcp, tool) {
  const args = buildArgs(tool, prompt);
  if (!args) throw new Error(`ES MCP tool ${tool.name} has no text input`);
  return designsFrom(extractJson(resultText(await mcp.callTool(tool.name, args, { timeoutMs: 25000 }))));
}

// OpenAI-compatible chat (Groq and OpenAI). Returns the raw reply text. When a
// model hits its rate limit, the provider's backup models are tried in order
// (each Groq model has its own free allowance); provider.used records which ran.
async function chat(provider, messages) {
  const plain = list => list.map(m => ({ ...m, content: String(m.content).split(PROMPT_CACHE_BREAK).join('\n') }));
  // A Gateway backup can't help when the Gateway budget itself is used up.
  const noBackup = () => !provider.backup || (provider.backup.name === 'gateway-backup' && provider.fallback === 'budget');
  if (provider.name === 'gateway' && provider.fallback) {
    if (noBackup()) throw new Error('The AI is unavailable.');
    const text = await chat(provider.backup, messages);
    provider.usedProvider = provider.backup.name;
    provider.used = provider.backup.used;
    return text;
  }
  if (provider.name === 'gateway' && !provider.fallback) {
    try {
      const split = splitPrompt(messages);
      // AI-CORE: the writer's route (generate: reason = Opus 5.5, 75 s; then
      // Sonnet; Haiku last) with the FrameUp context pack ahead of the prompt.
      const { text, model, cost } = await aiCall({ feature: provider.track?.feature || 'generate', system: split.system, messages: split.messages, maxTokens: 6000, track: provider.track || {}, workspace: 'instagram', fallbackTier: 'main', deps: { aiText } });
      provider.used = model;
      provider.cost = (provider.cost || 0) + cost;
      return text;
    } catch (error) {
      // Claude failed (e.g. the weekly AI budget ran out): this and any later
      // call in the request run on Groq, reported as the brain.
      provider.fallback = isBudgetError(error) ? 'budget' : 'error';
      if (noBackup()) throw error;
      const text = await chat(provider.backup, messages);
      provider.usedProvider = provider.backup.name;
      provider.used = provider.backup.used;
      return text;
    }
  }
  // Backup on the Gateway key (no Groq): one call to the backup tier, logged
  // with its real cost as "<feature>-backup".
  if (provider.name === 'gateway-backup') {
    const { text, model } = await aiText({ tier: 'backup', messages: plain(messages), json: true, effort: 'low', maxTokens: 6000, timeoutMs: 25000, track: { ...provider.track, feature: `${provider.track?.feature || 'generate'}-backup` } });
    provider.used = model;
    return text;
  }
  // Each model is tried in strict JSON mode, then (if the provider rejects its
  // JSON) in plain mode, which extractJson can still read.
  let lastError = null;
  for (const model of [provider.model, ...(provider.fallbacks || [])]) {
    for (const json of [true, false]) {
      const started = Date.now();
      const response = await fetch(provider.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${provider.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0.4,
          // Same ceiling as the main model, so a backup reply can't run away.
          max_tokens: 6000,
          ...(json ? { response_format: { type: 'json_object' } } : {}),
          messages: plain(messages),
        }),
        signal: AbortSignal.timeout(25000),
      });
      const data = await response.json().catch(() => null);
      if (response.ok) {
        provider.used = model;
        await logBackupCall(provider.track, { provider: provider.name, model, ok: true, usage: data?.usage, started });
        return String(data?.choices?.[0]?.message?.content || '');
      }
      lastError = new Error(data?.error?.message || `${provider.name} request failed: ${response.status}`);
      await logBackupCall(provider.track, { provider: provider.name, model, ok: false, started, error: lastError.message });
      const badJson = response.status === 400 && /json/i.test(lastError.message);
      if (badJson && json) continue; // same model, plain mode
      if (response.status === 429 || badJson) break; // next model
      throw lastError; // anything else: stop
    }
  }
  throw lastError;
}

// Rule-based fallback so the flow works with no AI connected. Only uses text
// from the brief and ES articles; it never makes up numbers or quotes.
// A line cut into two lines of at most max characters, as even as they can
// be (same words, same order). -> [a, b] or null when no cut fits.
function balancedTwo(text, max) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  let best = null;
  for (let i = 1; i < words.length; i += 1) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    if (a.length > max || b.length > max) continue;
    const score = Math.abs(a.length - b.length) + (i === words.length - 1 ? 100 : 0);
    if (!best || score < best.score) best = { score, lines: [a, b] };
  }
  return best ? best.lines : null;
}
function chunkWords(text, maxChars, maxLines) {
  const lines = [];
  let line = '';
  for (const word of clean(text).split(' ')) {
    if (!word) continue;
    if (word.length > maxChars) return [];
    const next = line ? `${line} ${word}` : word;
    if (next.length <= maxChars) {
      line = next;
    } else {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) return [];
    }
  }
  if (line) lines.push(line);
  return lines.length <= maxLines ? lines : [];
}

const titleCase = text => clean(text).replace(/\w\S*/g, word => (word.length <= 3 && /^(of|to|in|on|at|by|and|the|for|vs)$/i.test(word) ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1)))
  .replace(/^./, c => c.toUpperCase());

function guessEntity(text) {
  const match = clean(text).match(/(?:[A-Z][a-zA-Z'.-]+(?:\s+|$)){2,3}/);
  return match ? match[0].trim() : clean(text).split(' ').slice(0, 3).join(' ');
}

// ─── Tables in the brief ───────────────────────────────────────────────────
// Reads a ranking pasted from a web page (one cell per line: title, "Rank",
// headers, then rank/value/value... rows) or from a sheet (tab or | separated).
function parseTableBrief(brief) {
  const lines = String(brief || '').split('\n').map(line => line.trim()).filter(Boolean);
  const isRank = value => /^#?\d{1,2}\.?$/.test(value);
  // Sheet style: each row on one line with tabs or pipes.
  const split = lines.map(line => line.split(/\t|\s*\|\s*/).map(cell => cell.trim()).filter(Boolean));
  const rowStart = split.findIndex(cells => cells.length >= 2 && isRank(cells[0]));
  if (rowStart >= 0 && split.slice(rowStart).filter(cells => isRank(cells[0])).length >= 3) {
    const rows = split.slice(rowStart).filter(cells => isRank(cells[0]) && cells.length >= 2);
    const headerCells = rowStart > 0 && split[rowStart - 1].length >= 2 ? split[rowStart - 1] : [];
    const headers = headerCells.length === rows[0].length ? headerCells.slice(1) : headerCells.slice(-(rows[0].length - 1));
    const title = lines.slice(0, Math.max(0, rowStart - (headerCells.length ? 1 : 0))).join(' ');
    return { title, headers, rows: rows.map(cells => ({ rank: cells[0].replace(/\D/g, ''), cells: cells.slice(1) })) };
  }
  // Web-table style: one cell per line. Columns = lines from "Rank" up to the first "1".
  const rankAt = lines.findIndex(line => /^(rank|rk|#|no\.?|pos(ition)?)$/i.test(line));
  const firstRow = lines.findIndex((line, index) => index > rankAt && line === '1');
  if (rankAt < 0 || firstRow < 0) return null;
  const width = firstRow - rankAt;
  if (width < 2 || width > 4) return null;
  const headers = lines.slice(rankAt + 1, firstRow);
  const rows = [];
  for (let at = firstRow; at + width <= lines.length; at += width) {
    const cells = lines.slice(at, at + width);
    if (!isRank(cells[0])) break;
    rows.push({ rank: cells[0].replace(/\D/g, ''), cells: cells.slice(1) });
  }
  return rows.length >= 3 ? { title: lines.slice(0, rankAt).join(' '), headers, rows } : null;
}

// Shorten a header to the template's 14 characters, keeping whole words
// ("Seasons Starting 5-0 Together" -> "Seasons").
function shortHeader(text, fallback) {
  let out = '';
  for (const word of clean(text).split(' ')) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > 14) break;
    out = next;
  }
  return out || clean(text).slice(0, 14) || fallback;
}

// Keep an all-caps title as written; otherwise Title Case it.
const tableTitle = text => (text && text === text.toUpperCase() ? clean(text) : titleCase(text || 'The Rankings'));

// The ranking as a design, using the person's exact names and values.
function tableDesign(table) {
  if (!table) return null;
  const columns = table.rows[0].cells.length;
  const titleText = tableTitle(table.title);
  const rows = table.rows.slice(0, 10);
  if (columns >= 3 || columns === 2 && rows.every(row => row.cells[1].length <= 14)) {
    const [a, b, c] = table.headers;
    return {
      postType: 'listicle-type-1',
      title: titleText,
      fields: {
        title: titleText,
        entityHeader: shortHeader(a, 'Name'),
        metric1Header: shortHeader(columns >= 3 ? b : '', columns >= 3 ? 'Value' : ' '),
        metric2Header: shortHeader(columns >= 3 ? c : b, 'Value'),
        rows: rows.map(row => ({
          rank: row.rank,
          entity: row.cells[0],
          metric1: columns >= 3 ? row.cells[1] : '-',
          metric2: columns >= 3 ? row.cells[2] : row.cells[1],
        })),
      },
      why: 'Your table, in rank order, as a Rankings Table.',
    };
  }
  return {
    postType: 'listicle-type-2',
    title: titleText,
    fields: { title: titleText, rows: rows.map(row => ({ rank: row.rank, entity: row.cells[0], subtitle: row.cells[1] || '' })) },
    why: 'Your list, in rank order, as a Ranked List.',
  };
}

// opts.verbatim (Design from a brief): the person's words keep their own case.
function draftPlan(brief, found, allowedTypes, { verbatim = false } = {}) {
  const allow = type => !allowedTypes.length || allowedTypes.includes(type);
  const asTyped = verbatim ? clean : titleCase;
  // The person comes from the brief; an ES story is used only if it is about them.
  // A lower-case brief has no capitalised name to find: use its first two key words.
  const terms = keyTerms(brief);
  const photoQuery = (/[A-Z]/.test(terms) ? terms : terms.split(' ').slice(0, 2).join(' ')) || guessEntity(brief);
  const surname = mainWord(photoQuery);
  const lead = found.articles.find(a => surname && a.title.toLowerCase().includes(surname));
  const sources = lead ? [{ url: lead.url, title: lead.title }] : [];
  const designs = [];

  if (allow('cover')) {
    // Wording comes from the brief (ES stories may cover a different moment):
    // its first clause if that fits, else just the name.
    const instruction = /^(?:make|create|do|design|give|need|want|can you|please|post)\b/i.test(brief.trim());
    // Labels ("BREAKING:", "Headline:") and emoji are not post copy; a comma
    // inside a number ("50,000") is not a clause break.
    const words = brief.replace(/^\s*(?:breaking|headline|report|news|update|official)\s*:\s*/i, '')
      .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, ' ').replace(/\s+/g, ' ').trim();
    const clause = words.split(/(?<!\d),|,(?!\d)|[.;:!?"“—\n]/)[0];
    const options = [instruction ? '' : clause, photoQuery]
      .map((text, i) => chunkWords(i === 0 ? asTyped(text) : titleCase(text), 20, 3))
      .filter(lines => lines.length);
    const pills = options[0] || [];
    // The name alone is the alternative, should the clause break a style rule.
    if (pills.length) designs.push({ postType: 'cover', title: pills.join(' '), fields: { pills }, alts: options.slice(1).map(lines => ({ pills: lines })), photoQuery, why: 'Your text as headline pills.', sources });
  }

  // The person writes the post: quotes come only from their text.
  const quoteSource = brief;
  const quote = (quoteSource.match(/[“"]([^”"]{8,200})[”"]/) || [])[1];
  if (quote) {
    const short = chunkWords(asTyped(quote.replace(/[.,;:]+$/, '')), 16, 3);
    if (short.length && allow('quote')) {
      designs.push({ postType: 'quote', title: quote, fields: { lines: short }, photoQuery, why: 'Your quote, split into short lines.', sources });
    } else if (allow('long-quote') && quote.length >= 20) {
      designs.push({ postType: 'long-quote', title: quote, fields: { text: quote.slice(0, 220) }, photoQuery, why: 'Your full quote.', sources });
    }
  }

  // Only real stat labels count ("1 Luka" in a ranking is not a stat).
  const STAT_LABELS = /^(PTS|REB|REBS|AST|ASTS|STL|BLK|TOV|FG|3PM|YDS|YARDS|TD|TDS|INT|INTS|REC|CAR|RUSH|SACK|SACKS|TKL|HR|RBI|AVG|ERA|SO|K|HITS|SB|GOALS|G|A|SOG|SV|SAVES|PPG|RPG|APG|MIN|MINS)$/;
  const stats = [...clean(brief).matchAll(/(\d[\d,.]*\+?%?)\s+([A-Za-z0-9]{1,8})\b/g)]
    .map(match => ({ value: match[1].slice(0, 7), label: match[2].toUpperCase().slice(0, 8) }))
    .filter(stat => STAT_LABELS.test(stat.label));
  if (allow('stats-single-ent') && stats.length >= 3) {
    designs.push({ postType: 'stats-single-ent', title: `${photoQuery} stats`, fields: { headline: chunkWords(titleCase(photoQuery), 22, 1)[0] || 'Record Alert!', stats: stats.slice(0, 3) }, photoQuery, why: 'The three numbers from your text.', sources });
  }
  return designs;
}

// ─── Handler ───────────────────────────────────────────────────────────────
function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  };
}

async function discover(notes) {
  if (!isMcpConfigured()) return { mcp: null, tools: {}, toolNames: [], error: '' };
  try {
    const mcp = createSession();
    const list = await mcp.listTools();
    return { mcp, tools: classifyTools(list), toolNames: list.map(tool => tool?.name).filter(Boolean), error: '' };
  } catch (error) {
    const message = String(error.message || error).slice(0, 160);
    notes.push(`ES MCP unavailable: ${message}`);
    return { mcp: null, tools: {}, toolNames: [], error: message };
  }
}

// What is connected, so the page can explain draft mode precisely.
const connectionInfo = (tools, toolNames, error) => ({
  mcpConfigured: isMcpConfigured(),
  mcpError: error || '',
  tools: toolNames,
  roles: Object.fromEntries(['think', 'articles', 'stats', 'trending', 'images'].map(role => [role, tools[role]?.name || null])),
  openai: USE_OPENAI,
  ai: pickProvider()?.name || null,
});

// ES story URLs start with the league, e.g. /nfl-active-news-..., /nba-news-...
const URL_SPORTS = [
  [/^\/wnba-/, 'WNBA'], [/^\/nba-/, 'NBA'], [/^\/nfl-/, 'NFL'], [/^\/mlb-/, 'MLB'],
  [/^\/(?:college-football|ncaaf|cfb)-/, 'CFB'], [/^\/(?:college-basketball|ncaab|cbb)-/, 'CBB Men'],
  [/^\/tennis-/, 'Tennis'],
];
function sportFromUrl(url) {
  try {
    const pathName = new URL(url).pathname;
    return (URL_SPORTS.find(([pattern]) => pattern.test(pathName)) || [])[1] || '';
  } catch (error) {
    return '';
  }
}

// Text about the design's person, for matching the team (and its colours) in the editor.
function brandHints(spec, brief, articles) {
  const terms = keyTerms(spec.photoQuery || brief) || '';
  const surname = mainWord(terms);
  const about = surname ? articles.filter(a => `${a.title} ${a.excerpt}`.toLowerCase().includes(surname)) : [];
  const sports = about.map(a => a.sport || sportFromUrl(a.url)).filter(Boolean);
  const sport = sports.sort((a, b) => sports.filter(s => s === b).length - sports.filter(s => s === a).length)[0] || '';
  return {
    sport,
    person: surname,
    text: [brief, ...about.map(a => `${a.title}. ${a.excerpt}`)].join(' ').slice(0, 2500),
  };
}

// ─── Photos of real people ─────────────────────────────────────────────────
// Candidates come only from ES (agency images via ES MCP, and the lead images
// of ES stories tagged with the person). AI never draws a real person.
// ES agency images for a query (ES MCP), cached for 15 minutes per warm
// instance: "Try again", "More like this" and a new template on the same
// story ask for the same person again within seconds.
const IMAGE_SEARCH_CACHE = new Map();
const IMAGE_SEARCH_TTL_MS = 15 * 60 * 1000;
// The trend's picture as a photo candidate: only on an ES photo host (rights),
// never a logo, and only when its headline names the person (same rule as an
// ES story image in findPhoto). A Wikipedia / outlet picture is a hint at most.
function trendPhotoFor(found, person) {
  const photo = found?.trend?.photo;
  const surname = String(person || '').trim().split(/\s+/).pop()?.toLowerCase() || '';
  if (!photo || !canProxy(photo.image) || !surname || surname.length < 3) return [];
  return String(photo.title || '').toLowerCase().includes(surname) ? [{ image: photo.image, title: photo.title, url: photo.url }] : [];
}

// What the response says about the trend behind the run (for the page and logs).
const trendOut = found => (found?.trend ? { trend: { id: found.trend.id, title: found.trend.title, team: found.trend.team || '', related: found.trend.related, ideas: found.trend.ideas, whyNow: found.trend.whyNow || '', photo: Boolean(found.trend.photo) } } : {});

async function mcpImages(query, mcp, tools) {
  if (!query || !mcp || !tools?.images) return [];
  const key = squash(query).trim();
  const hit = IMAGE_SEARCH_CACHE.get(key);
  if (hit && clock.now() - hit.at < IMAGE_SEARCH_TTL_MS) return hit.urls;
  const args = buildArgs(tools.images, query, { type: 'agency' }) || buildArgs(tools.images, query);
  if (!args) return [];
  const urls = imageUrlsFromMcp(resultText(await mcp.callTool(tools.images.name, args, { timeoutMs: 8000 })));
  if (IMAGE_SEARCH_CACHE.size > 200) IMAGE_SEARCH_CACHE.clear();
  IMAGE_SEARCH_CACHE.set(key, { at: clock.now(), urls });
  return urls;
}

// extra: more ES-hosted candidates (the trend's own picture), after the MCP
// agency images and before the ES story images; the photo pick still decides.
async function photoCandidates(person, mcp, tools, articles, { extra = [] } = {}) {
  const out = [];
  const add = (sourceUrl, title) => {
    if (sourceUrl && !out.some(c => c.sourceUrl === sourceUrl) && out.length < 6) out.push({ title: clean(title || person).slice(0, 120), sourceUrl, url: proxied(sourceUrl) });
  };
  if (person && mcp && tools.images) {
    try {
      (await mcpImages(person, mcp, tools)).slice(0, 3).forEach(url => add(url, person));
    } catch (error) { /* ES story images below */ }
  }
  extra.filter(a => canProxy(a.image)).forEach(a => add(a.image, a.title));
  articles.filter(a => canProxy(a.image)).forEach(a => add(a.image, a.title));
  return out;
}

// ─── The template look's photo: the same right-person check as Creative ───
// The template look used to guess: with one candidate, or when the Haiku pick
// failed, it used the first candidate unchecked (often an ES story's lead image
// of someone else), and Haiku was asked to recognise a face. It now asks the
// asset service (findPhotos: caption evidence, then one Sonnet vision check of
// uniform, number, team and setting, never a face) and keeps only verified
// photos. -> [{ title, sourceUrl, url }] (verified, best first), [] when the
// service looked and nothing verified, or null when it is unavailable / over
// budget (the caller falls back to the old candidates, without guessing).
const CLASSIC_PHOTO_BUDGET_MS = Math.max(4000, Number(process.env.GENERATE_PHOTO_BUDGET_MS) || 25000);
async function verifiedPhotosFor(subject, read = {}, track = null, budgetMs = CLASSIC_PHOTO_BUDGET_MS) {
  const service = composer.assetService?.();
  if (!subject || !service?.findPhotos) return null;
  const isTeam = Boolean(read.team) && squash(subject) === squash(read.team);
  const others = (read.subjects || []).filter(name => name && squash(name) !== squash(subject)).slice(0, 6);
  const args = isTeam
    ? { team: subject, query: subject, sport: read.sport || '', others, count: 6, track }
    : { person: subject, sport: read.sport || '', teams: read.team ? [read.team] : [], others, count: 6, track };
  let timer;
  const res = await Promise.race([
    // ctx (not args) carries who is spending: the spend gate and the usage rows read it.
    Promise.resolve(service.findPhotos(args, track ? { token: track.token, email: track.email, runId: track.runId } : {})).catch(() => null).finally(() => clearTimeout(timer)),
    new Promise(resolve => { timer = setTimeout(() => resolve(null), budgetMs); }),
  ]);
  // subject null: the service could not tell who or what this is (not a known
  // ES person or team), which is not a failed check: the caller falls back.
  if (!res || res.ok === false || res.subject === null) return null;
  const raw = (res.photos || []).filter(p => p && (p.url || p.src) && p.sourceUrl);
  const checked = raw.some(p => p.verified != null);
  return raw.filter(p => !checked || p.verified)
    .map(p => ({ title: clean(p.title || subject).slice(0, 120), sourceUrl: p.sourceUrl, url: p.url || p.src, verified: true }));
}

// The main subject's photo for the template look. pick: { index, picked,
// rejected, verified }; rejected = no photo goes on the card, the candidates
// go to the photo picker instead (never someone else on the post).
async function classicPhotos({ person, read, found, mcp, tools, track, extra = [] }) {
  const subject = person || read?.team || '';
  const verified = subject ? await verifiedPhotosFor(subject, read, track).catch(() => null) : null;
  if (verified?.length) return { candidates: verified, pick: { index: 0, cost: 0, picked: true, rejected: false, verified: true } };
  const candidates = await photoCandidates(person, mcp, tools, found.articles || [], { extra }).catch(() => []);
  // The check ran and nothing showed them: offer what was found, use none.
  if (verified) return { candidates, pick: { index: 0, cost: 0, picked: false, rejected: candidates.length > 0, verified: true } };
  // No asset service (or over budget): the old pick, but no unchecked first photo.
  const pick = await pickPhoto(person, candidates, track);
  return { candidates, pick: pick.picked ? pick : { ...pick, rejected: candidates.length > 0 } };
}

// Claude (main tier, it can see images) picks the photo that shows the person
// best. Runs alongside the design call, so it adds no waiting. Returns the
// index of the best candidate (0 when the pick could not run). rejected: the
// model looked and none shows the person, so no photo is used (the card offers
// the photo picker instead of putting someone else on the post).
const PHOTO_PICK_MAX = 5;
// The same person and the same photos get the same answer: a pick is reused
// for 30 minutes (one vision call per story, not one per "Try again").
const PHOTO_PICK_CACHE = new Map();
const PHOTO_PICK_TTL_MS = 30 * 60 * 1000;
// Across instances (_ai-shared-cache.js): the same person and photo URLs get
// the same pick for 30 days. Key: routed model, prompt version, person, URLs.
const SHARED_CACHE = require('./_ai-shared-cache.js');
const PHOTO_PICK_SHARED = 'photo-pick';
const photoPickPrompt = person => `Which photo best shows ${person} for a sports Instagram post? Prefer ${person} clearly visible and recognisable (ideally alone, face visible, sharp). Avoid graphics, collages, text-heavy images and photos of other people. Reply with JSON only: {"best": <photo number, or 0 if none shows ${person}>}`;
const photoPickParts = (person, shown) => [SHARED_CACHE.routedModel({ feature: 'generate-photo-pick', tier: 'main' }), SHARED_CACHE.promptVersion('v1', photoPickPrompt('{person}')), squash(person).trim(), ...shown.map(candidate => String(candidate.sourceUrl || ''))];
async function pickPhoto(person, candidates, track) {
  if (!person || candidates.length < 2 || !gatewayConfigured()) return { index: 0, cost: 0, picked: false, rejected: false };
  const shown = candidates.slice(0, PHOTO_PICK_MAX);
  const key = `${squash(person).trim()}|${shown.map(candidate => candidate.sourceUrl).join('|')}`;
  const hit = PHOTO_PICK_CACHE.get(key);
  if (hit && clock.now() - hit.at < PHOTO_PICK_TTL_MS) return { ...hit.result, cost: 0, cached: true };
  const shared = await SHARED_CACHE.get(PHOTO_PICK_SHARED, photoPickParts(person, shown));
  if (shared && (shared.picked || shared.rejected) && Number(shared.index) >= 0 && Number(shared.index) < shown.length) {
    const result = { index: Number(shared.index), cost: 0, picked: shared.picked === true, rejected: shared.rejected === true };
    PHOTO_PICK_CACHE.set(key, { at: clock.now(), result });
    return { ...result, cached: true };
  }
  const result = await pickPhotoNow(person, shown, track);
  // Only real answers are kept (a timeout or a failed call is tried again next time).
  if (result.picked || result.rejected) {
    if (PHOTO_PICK_CACHE.size > 200) PHOTO_PICK_CACHE.clear();
    PHOTO_PICK_CACHE.set(key, { at: clock.now(), result });
    await SHARED_CACHE.set(PHOTO_PICK_SHARED, photoPickParts(person, shown), { index: result.index, picked: result.picked, rejected: result.rejected }, SHARED_CACHE.TTL_DAYS.vision);
  }
  return result;
}
async function pickPhotoNow(person, shown, track) {
  const content = [{ type: 'text', text: photoPickPrompt(person) }];
  shown.forEach((candidate, index) => content.push({ type: 'text', text: `Photo ${index + 1}:` }, { type: 'image', source: { type: 'url', url: candidate.sourceUrl } }));
  try {
    // AI-CORE: the photo pick's route (vision = Opus 5.5, 30 s), Haiku last.
    const { text, cost } = await aiCall({ feature: 'generate-photo-pick', messages: [{ role: 'user', content }], maxTokens: 2000, track: { ...track, feature: 'generate-photo-pick' }, fallbackTier: 'main', deps: { aiText } });
    const parsed = extractJson(text);
    const best = Number(parsed?.best);
    const picked = best >= 1 && best <= shown.length;
    return { index: picked ? best - 1 : 0, cost, picked, rejected: Boolean(!picked && parsed && Number(parsed.best) === 0) };
  } catch (error) {
    return { index: 0, cost: 0, picked: false, rejected: false };
  }
}

// ─── Art-director review and escalation ────────────────────────────────────
// What a design says, as one line of text (for the reviewer and rewrites).
function designText(postType, option) {
  const f = option.fields || {};
  switch (postType) {
    case 'double-entity-quote': return `${f.a?.name}: "${f.a?.quote}" vs ${f.b?.name}: "${f.b?.quote}"`;
    case 'stats-single-ent': return `${f.headline} — ${(f.stats || []).map(s => `${s.value} ${s.label}`).join(', ')}`;
    case 'stats-double-ent': return `${f.headline} — ${f.a?.name} vs ${f.b?.name}`;
    case 'player-stat-line': return `${f.firstName} ${f.lastName}${f.opponent ? ` ${f.opponent}` : ''} — ${(f.stats || []).map(s => `${s.value} ${s.label}`).join(', ')}`;
    case 'team-record': return `${f.record}${f.subline ? ` — ${f.subline}` : ''}`;
    case 'listicle-type-1':
    case 'listicle-type-2': return `${String(f.title || '').replace(/\n/g, ' ')} — ${(f.rows || []).slice(0, 3).map(r => r.entity).join(', ')}…`;
    default: return (option.lines || []).join(' / ');
  }
}

const REVIEW_PASS = 3.5;
const ESCALATE_MAX = 2;

// One cheap call scores every card and picks its best option (main or an
// alternative). A model from a different family than the writer, so it judges
// the copy rather than recognising its own style.
async function reviewDesigns(brief, designs, track) {
  if (!designs.length || !gatewayConfigured()) return { cost: 0, reviewed: false };
  // Cards from the creative director carry their intended angle, and the
  // review then also scores whether each card lands it (5 criteria, not 4).
  const directed = designs.some(spec => spec.direction?.angle);
  const cards = designs.map((spec, index) => {
    const options = [spec, ...(spec.alts || [])].map((option, n) => `  option ${n}: ${designText(spec.postType, option)}`).join('\n');
    const angle = spec.direction?.angle ? `\n  intended angle: ${JSON.stringify(spec.direction.angle)} (${spec.direction.hook})` : '';
    return `card ${index + 1} (${spec.label}):\n${options}${angle}`;
  }).join('\n');
  const prompt = [
    'You are the art director of EssentiallySports (ES), a US sports media brand, reviewing Instagram designs before they are posted.',
    directed
      ? 'For each card, pick the best option and score it 1-5 on: hook (a bold claim or a curious question, not a summary), specific (concrete to this story), voice (punchy, confident, plain American sports English), glance (understood in one second on a phone), angle (does it land the intended angle, distinct from the other cards).'
      : 'For each card, pick the best option and score it 1-5 on: hook (a bold claim or a curious question, not a summary), specific (concrete to this story), voice (punchy, confident, plain American sports English), glance (understood in one second on a phone).',
    `score is the average of the ${directed ? 'five' : 'four'}. strong is what works best in the chosen option, in at most 10 words. note is ONE concrete fix that would make it stronger, in at most 16 words (empty if it is already great).`,
    `Brief: ${brief.slice(0, 600)}`,
    cards,
    'Reply with JSON only: {"cards": [{"card": 1, "best": 0, "score": 4.2, "strong": "...", "note": "..."}]}',
  ].join('\n');
  try {
    // 20s: live reviews of 3 cards took 7-9s, and a 12s cap silently dropped
    // the review on slower replies (reviewed: false, no scores).
    const { text, cost, model } = await aiText({ tier: 'review', messages: [{ role: 'user', content: prompt }], json: true, maxTokens: 1200, timeoutMs: 20000, track: { ...track, feature: 'generate-review' } });
    const verdicts = Array.isArray(extractJson(text)?.cards) ? extractJson(text).cards : [];
    verdicts.forEach(verdict => {
      const spec = designs[Number(verdict?.card) - 1];
      if (!spec) return;
      const best = Number(verdict.best);
      if (best >= 1 && spec.alts?.[best - 1]) {
        // The reviewer preferred an alternative: it becomes the main version.
        const chosen = spec.alts[best - 1];
        const previous = { fields: spec.fields, lines: spec.lines, listicle: spec.listicle };
        spec.alts = [previous, ...spec.alts.filter((_, i) => i !== best - 1)];
        Object.assign(spec, chosen);
      }
      const score = Math.max(1, Math.min(5, Number(verdict.score) || 0));
      spec.review = { score: Number(score.toFixed(1)), note: clean(verdict.note).slice(0, 200), strong: clean(verdict.strong).slice(0, 100), model };
    });
    return { cost, reviewed: true };
  } catch (error) {
    return { cost: 0, reviewed: false };
  }
}

// Cards the reviewer scored low get one rewrite from the best model (Sonnet),
// with the reviewer's note and the facts. Kept only if it passes every check.
async function escalateDesigns({ brief, designs, found, check, track }) {
  const low = designs.filter(spec => spec.review && spec.review.score < REVIEW_PASS)
    .sort((a, b) => a.review.score - b.review.score).slice(0, ESCALATE_MAX);
  if (!low.length || !gatewayConfigured()) return { cost: 0, improved: 0 };
  const prompt = [
    'You are the best social editor at EssentiallySports (ES). Rewrite each Instagram design below so it is clearly stronger, keeping the same template.',
    ...RULES.VOICE.map(line => `- ${line}`),
    '- Covers are hooks: a bold claim or a curious question in 2-8 words. Never invent numbers, quotes or results.',
    `Brief: ${brief.slice(0, 600)}`,
    ...low.map((spec, i) => {
      const angle = spec.direction?.angle ? `\n  Intended angle: ${JSON.stringify(spec.direction.angle)}` : '';
      const close = spec.tooCloseTo ? `\n  Too close to card ${spec.tooCloseTo}; take a different angle.` : '';
      return `Design ${i + 1} (${spec.postType}): ${JSON.stringify(spec.fields)}\n  Art director: ${spec.review.note || 'not strong enough'}${angle}${close}\n  Fields: ${writerShape(spec.postType)}`;
    }),
    `Facts you may use (ES research):\n${String(found.digest || '').slice(0, 3000)}`,
    'Reply with JSON only: {"designs": [{"postType": "...", "fields": {...}}]} in the same order.',
  ].join('\n');
  try {
    const { text, cost } = await aiText({ tier: 'best', messages: [{ role: 'user', content: prompt }], effort: 'medium', maxTokens: 3000, timeoutMs: 25000, track: { ...track, feature: 'generate-escalate' } });
    let improved = 0;
    designsFrom(extractJson(text)).forEach((raw, i) => {
      const spec = low[i];
      if (!spec || raw?.postType !== spec.postType) return;
      const better = check({ ...raw, title: spec.title, sport: spec.sport, team: spec.team, photoQuery: spec.photoQuery, why: spec.why }, spec);
      if (!better) return;
      spec.alts = [{ fields: spec.fields, lines: spec.lines, listicle: spec.listicle }, ...(spec.alts || [])].slice(0, 2);
      Object.assign(spec, { fields: better.fields, lines: better.lines, listicle: better.listicle });
      spec.review = { ...spec.review, escalated: true };
      improved += 1;
    });
    return { cost, improved };
  } catch (error) {
    return { cost: 0, improved: 0 };
  }
}

// ─── The director's note on each design (critique + one-click fix) ─────────
// Built from signals Generate already has: the art director's review (strong /
// note / score), the brand checks' warnings and the diversity guard. No extra
// AI call. fix.how is what "Apply fix" runs: a rewrite instruction (fix,
// shorter, punchier, angle) or 'photo' (open the photo picker).
const STRONG_BY_TYPE = {
  'stats-single-ent': 'Three real numbers carry it.',
  'stats-double-ent': 'A clean head-to-head on real numbers.',
  'player-stat-line': 'The full box-score line, straight from the game.',
  'team-record': 'One huge number under the team badge.',
  quote: 'Their own words carry it.',
  'long-quote': 'Their own words, in full.',
  'double-entity-quote': 'Two voices, one debate.',
  'listicle-type-1': 'Every row in order, in team colours.',
  'listicle-type-2': 'Every row in order, in team colours.',
};
const STRONG_BY_HOOK = {
  question: 'A question fans will want to answer.',
  claim: 'A bold claim that stops the scroll.',
  reaction: 'A reaction that matches the moment.',
  numbers: 'Numbers first, no fluff.',
  quote: 'Their own words carry it.',
  ranking: 'A ranking fans will argue about.',
};
function directorNote(spec) {
  const warnings = spec.lint?.warnings || [];
  const has = code => warnings.some(warning => warning.code === code);
  const review = spec.review || null;
  const strong = review?.strong
    || (review?.escalated ? 'Rewritten by the director to land harder.' : '')
    || STRONG_BY_TYPE[spec.postType]
    || STRONG_BY_HOOK[spec.direction?.hook]
    || 'A clear hook on a real story.';
  let fix = null;
  if (has('same-angle')) fix = { text: 'Too close to another card: take a different angle.', how: 'angle' };
  else if (review?.note && review.score < 4.6) fix = { text: review.note, how: 'fix' };
  else if (has('pick-photo')) fix = { text: 'No ES photo clearly shows them: pick one.', how: 'photo' };
  else if (has('auto-split') || has('too-long')) fix = { text: 'Shorter lines will sit bigger on the design.', how: 'shorter' };
  else if (review && review.score < REVIEW_PASS) fix = { text: 'Sharpen the hook: fewer words, a stronger verb.', how: 'punchier' };
  return {
    strong: strong.slice(0, 100),
    fix,
    ...(review ? { score: review.score } : {}),
    source: review ? 'review' : 'checks',
  };
}

const brainName = tools => {
  if (tools.think) return `es-mcp:${tools.think.name}`;
  const provider = pickProvider();
  return provider ? `${provider.name}:${provider.model}` : 'draft';
};

// The brief read with es-generate's own helpers (names, tables, ES URLs).
// The director's read, held to the ask (_brief-intent.js / the core's
// readAsk): a ranking without "top N", a head-to-head with two stat lines, a
// slang stat line, two quotes, and no "score" read from "4-6 weeks".
const KIND_OF = { listicle: 'ranking', 'two-quote': 'quote', quote: 'quote', comparison: 'stats', stats: 'stats', result: 'result' };
function readBriefFor(brief, found, allowedTypes) {
  const read = director.readBrief(brief, found, allowedTypes, { nameCandidates, parseTableBrief, sportFromUrl });
  let intent = null;
  try { intent = INTENT.readIntent(brief, { now: new Date(clock.now()) }); } catch (error) { return read; }
  const ask = intent.ask;
  const allow = type => !allowedTypes.length || allowedTypes.includes(type);
  const fits = { ...(read.fits || {}) };
  fits['team-record'] = Boolean(ask.record) && allow('team-record');
  if (KIND_OF[intent.format]) read.kind = KIND_OF[intent.format];
  if (intent.format === 'listicle') { fits['listicle-type-1'] = allow('listicle-type-1'); fits['listicle-type-2'] = allow('listicle-type-2'); read.table = Boolean(ask.table && ask.table.rows[0]?.cells.length >= 2); }
  if (ask.quotes.length) { fits.quote = allow('quote'); fits['long-quote'] = allow('long-quote'); read.quote = ask.quotes[0].text; }
  if (ask.quotes.length >= 2) fits['double-entity-quote'] = allow('double-entity-quote');
  if (intent.format === 'quote' && !ask.quotes.length) { fits.quote = allow('quote'); fits['long-quote'] = allow('long-quote'); }
  if (intent.format === 'two-quote') fits['double-entity-quote'] = allow('double-entity-quote');
  if (ask.h2h || intent.format === 'comparison') fits['stats-double-ent'] = allow('stats-double-ent');
  else fits['stats-double-ent'] = false;
  if (ask.stats.length >= 3 || intent.format === 'stats') { fits['stats-single-ent'] = allow('stats-single-ent'); fits['player-stat-line'] = allow('player-stat-line'); }
  read.fits = fits;
  read.ask = { format: intent.format, n: intent.n };
  if (!read.subjects?.length && intent.subjects.length) read.subjects = intent.subjects.slice(0, 3);
  return read;
}
// The eval hook (scripts/eval-generate.mjs): what the code reads the brief as.
// -> { template, templates, count, needsResearch, subject }
function briefIntent(brief, found = {}) {
  const intent = generateIntent(INTENT.readIntent(brief, { now: new Date(clock.now()) }));
  const fam = INTENT.family(intent);
  // Generate has no Timeline or X post template: those briefs are a Cover here.
  const templates = (fam.primary || []).filter(type => TEMPLATES[type]);
  return {
    template: templates[0] || 'cover',
    templates: templates.length ? templates : ['cover'],
    count: intent.format === 'listicle' && intent.nAsked !== false ? intent.n : null,
    needsResearch: Boolean(intent.needsResearch),
    subject: intent.subject || intent.subjects[0] || '',
    format: intent.format,
  };
}

// D3 "when it runs": Claude on the Gateway (not a backup), more than one
// design, not turned off, and research was quick enough to leave time.
function directorAllowed({ provider, want, directions, pinned, researchMs, think }) {
  return Boolean(provider?.name === 'gateway' && !provider.fallback && !think && want >= 2
    && directions !== false && !pinned && researchMs < DIRECTOR_START_BY_MS);
}

const newRunId = () => `run-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`;

// A past ES post as the page shows it under "Inspired by" (no facts reused,
// no ids beyond the export's own; the photo only through the ES image proxy).
function pastPostCard(post) {
  if (!post) return null;
  return {
    postType: post.postType,
    label: POST_LABELS[post.postType] || TEMPLATES[post.postType]?.label || '',
    text: String(post.topicOnly ? post.text : post.text).slice(0, 110),
    sport: post.sport || '',
    stars: post.stars || null,
    at: String(post.at || '').slice(0, 10),
    photo: post.photoUrl && canProxy(post.photoUrl) ? proxied(post.photoUrl) : '',
  };
}

// The direction as the page gets it (a concept plus its label and cards).
const directionOut = (concept, picked = []) => ({
  id: concept.id,
  ...(concept.ref ? { ref: concept.ref } : {}),
  name: concept.name,
  postType: concept.postType,
  label: TEMPLATES[concept.postType]?.label || '',
  angle: concept.angle,
  hook: concept.hook,
  emotion: concept.emotion,
  headlineIdea: concept.headlineIdea,
  why: concept.rationale,
  confidence: concept.confidence,
  factsUsed: concept.factsUsed,
  photo: concept.photo,
  team: concept.team,
  palette: concept.palette,
  inspiredBy: (concept.inspiredBy || []).map(ref => (typeof ref === 'string' ? pastPostCard(picked[Number(ref.slice(1)) - 1]) : ref)).filter(Boolean),
  ...(concept.edited ? { edited: true } : {}),
});

// Research, the team's past posts and the director's memory, in parallel.
// Shared by the directions step (mode 'direct') and the designs step.
// Brief intelligence (_brief-intent.js): read the ask first, lock the
// template family an explicit ask names, and fill what ES coverage can't give
// (a current top-N, this season's numbers, an exact quote) with one cached web
// check through the Gateway. A failed check never stops the run.
const WEB_RESEARCH_MS = 30000; // the research tier is Sonnet with web search (slower than Haiku)
const intentDeps = {
  aiText: (...args) => aiText(...args),
  // The web check: Sonnet 5.5 + web search through aiCall (Opus + search is too slow).
  aiWebResearch: args => aiCall({ feature: args.track?.feature || 'design-research', research: true, tier: 'fast', system: args.system, prompt: args.prompt, maxUses: args.maxUses, maxTokens: args.maxTokens, timeoutMs: args.timeoutMs, maxCostUsd: args.maxCostUsd, track: args.track || {}, fallbackTier: 'best', context: false, deps: { aiWebResearch } }),
  // ES tags for a first name or nickname ("Azzi" -> "Azzi Fudd").
  esTags: name => require('./_imagery.js').esTagFetch(name),
  // The understand step (generate-plan: reason = Opus 5.5 with the context pack; -fast = Sonnet 5.5).
  aiPlan: args => aiCall({ feature: args.track?.feature || 'generate-plan', ...(args.tier ? { tier: args.tier } : {}), system: args.system, messages: args.messages, json: true, maxTokens: args.maxTokens, timeoutMs: args.timeoutMs, track: args.track || {}, workspace: 'instagram', fallbackTier: 'best' }),
};
// Generate builds only its own TEMPLATES. A brief read as a shape only the
// brief box draws (groups, a bracket, a closing question: Multi-Panel,
// Bracket, Question) is not locked here, so Generate answers it as before
// instead of keeping only Covers.
const BRIEF_ONLY_FORMATS = new Set(['groups', 'bracket', 'question']);
function generateIntent(intent) {
  if (!intent || !BRIEF_ONLY_FORMATS.has(intent.format)) return intent;
  const fam = INTENT.family(intent);
  const keep = list => (list || []).filter(type => TEMPLATES[type]);
  if (keep(fam.primary).some(type => type !== 'cover')) return { ...intent, family: { primary: keep(fam.primary), strict: keep(fam.strict), allowed: keep(fam.allowed) } };
  return { ...intent, format: 'open', locked: false, family: { primary: [], strict: [], allowed: [] }, why: (intent.why || []).filter(line => !/^asks for a (?:groups|bracket|question)$/.test(line)) };
}
async function understandBrief({ brief, formats, token, email }) {
  const canAi = gatewayConfigured() && !inFreeMode();
  const track = { feature: 'design-research', task: 'design-research-intent', email, token };
  const { intent: read, cost: readCost } = await INTENT.understand(brief, { aiText: canAi ? intentDeps.aiText : null, track, now: new Date(clock.now()) });
  const intent = generateIntent(read);
  let cost = readCost;
  // Who it is about: a first name or nickname gets its full name.
  if (intent.subject && intent.format !== 'listicle') {
    const who = await INTENT.resolveSubject(intent, { tags: intentDeps.esTags, aiText: canAi ? intentDeps.aiText : null, brief, track: { ...track, task: 'design-research-subject' } });
    cost += who.cost;
    if (who.name && who.name !== intent.subject) {
      intent.subjects = [who.name, ...intent.subjects.filter(n => n !== intent.subject && n !== who.name)];
      intent.subject = who.name;
      intent.esQuery = who.name;
    }
  }
  const picked = (Array.isArray(formats) ? formats : []).filter(type => TEMPLATES[type]);
  const allowedTypes = INTENT.lockTypes(intent, picked, Object.keys(TEMPLATES));
  const webWork = canAi && intent.needs.length
    ? INTENT.researchGaps(intent, { aiWebResearch: intentDeps.aiWebResearch, track: { feature: 'design-research', email, token }, timeoutMs: WEB_RESEARCH_MS, now: new Date(clock.now()) })
    : Promise.resolve(null);
  return { intent, allowedTypes, webWork, intentCost: cost };
}
function mergeWebResearch(found, web, intent) {
  const text = INTENT.researchText(web, intent);
  if (!text.digest) return;
  // The web facts lead the digest (they are what the ask needs) and join the
  // fact-check corpus, so the brand checker passes their numbers and names.
  found.digest = `${text.digest}\n\n${found.digest || ''}`.slice(0, 9500);
  found.corpus = `${text.corpus}\n${found.corpus || ''}`.slice(0, 90000);
}

async function prepare({ brief, formats, token, email = '', trend = null }) {
  const notes = [];
  const { intent, allowedTypes, webWork, intentCost } = await understandBrief({ brief, formats, token, email });
  const discovered = await discover(notes);
  const { mcp, tools } = discovered;
  // shown: this person's own last directions (template + hook), so the
  // director varies them (variety; empty without the table or a token).
  const [found, corpus, signals, shown, web] = await Promise.all([
    research(brief, mcp, tools, notes, trend, intent.esQuery),
    loadCorpus(token).catch(() => ({ rows: [], source: 'none', designs: [] })),
    directionMemory.signalsFor({ token }).catch(() => directionMemory.EMPTY),
    directionMemory.recentFor({ token, email }).catch(() => directionMemory.EMPTY_RECENT),
    webWork.catch(() => null),
  ]);
  mergeWebResearch(found, web, intent);
  const read = readBriefFor(brief, found, allowedTypes);
  // The ask's own subjects and sport when the brief names them (lower case
  // names, positions: "top 5 QBs" is NFL).
  if (!read.sport && intent.sport) read.sport = intent.sport;
  // The trend's team (the feed matched it to the story) when the brief and the
  // ES research name none: the brand-kit team only, never a guess.
  if (!read.team && found.trend?.team) {
    const hit = director.teamInText(found.trend.team, read.sport);
    if (hit?.team) {
      read.team = hit.team;
      read.teamHint = { team: hit.team, from: 'trend' };
      if (!read.sport && hit.sport) read.sport = hit.sport;
    }
  }
  const pastPosts = normalizeCorpus(corpus.rows);
  const picked = pickPastPosts(pastPosts, { ...read, brief }, { allowedTypes, signals });
  return { ...discovered, notes, allowedTypes, found, corpus, signals, read, pastPosts, picked, recent: shown?.classic || [], intent, web, intentCost };
}

// Step 1 of the director-first flow: the director's 2-4 named directions for
// the page to show, pick, edit and steer. No designs are written here.
// Falls back (directions: []) when the director cannot run; the page then
// generates the old way.
async function directions({ brief, formats, count, token, email, steer, trend = null }) {
  const started = clock.now();
  const elapsed = () => clock.now() - started;
  const runId = newRunId();
  const want = Math.min(Math.max(parseInt(count, 10) || MAX_DESIGNS, 2), MAX_DESIGNS);
  const prep = await prepare({ brief, formats, token, email, trend });
  const { tools, notes, allowedTypes, found, corpus, signals, read, pastPosts, picked, recent } = prep;
  const researchMs = elapsed();
  const provider = tools.think ? null : pickProvider();
  const base = {
    runId,
    mode: 'direct',
    steer,
    research: { articles: found.articles.map(({ title, url, date }) => ({ title, url, date })), ...trendOut(found) },
    learning: { corpus: corpus.source, pastPosts: picked.length, memory: signals.rows || 0 },
    notes,
  };
  if (provider?.name !== 'gateway' || provider.fallback) {
    return { ...base, source: 'off', model: '', directions: [], meta: { ms: { research: researchMs, direction: 0, total: elapsed() }, costUsd: 0 } };
  }
  const styleLines = corpus.source === 'rich' ? houseStyle(pastPosts, read) : [];
  const directionStarted = clock.now();
  const result = await director.runDirector({
    brief,
    read,
    allowedTypes,
    steer,
    pastPosts: formatPastPosts(picked, { ids: true }),
    pastIds: picked.map((_, index) => `P${index + 1}`),
    houseStyle: styleLines,
    memory: signals.lines || [],
    recent,
    digest: found.digest,
    corpus: found.corpus || found.digest,
    ideas: found.trendIdeas || '',
    want,
    templates: TEMPLATES,
    track: { email, token },
    // Nothing else waits on this step, so the director gets a little longer
    // and an auto-mode Sonnet escalation still fits in the function's limit.
    timeoutMs: DIRECTOR_TIMEOUT_MS + 3000,
    startedAt: started,
    retryByMs: DIRECT_RETRY_BY_MS,
    now: clock.now,
  });
  const out = result.concepts.map(concept => directionOut(concept, picked));
  return {
    ...base,
    source: result.source,
    model: result.model || '',
    escalated: Boolean(result.escalated),
    ...(result.read ? { read: result.read } : {}),
    directions: out,
    meta: { ms: { research: researchMs, direction: clock.now() - directionStarted, total: elapsed() }, costUsd: Number((result.cost || 0).toFixed(5)) },
  };
}

// "Bring it on-brand": read a design made elsewhere (one image or a carousel),
// critique it against the ES guidelines, then remake the same story as ES
// designs: one direction per slide that maps to an ES template, facts only
// from the image and the editor's note. Never throws past the handler.
async function onBrand({ images, note = '', token, email, steer }) {
  const started = clock.now();
  const read = onBrandKit.readImages(images);
  if (read.error) return { status: 400, body: { error: read.error } };
  if (!gatewayConfigured()) return { status: 503, body: { error: 'Bring it on-brand needs the AI, which is off right now.', reason: 'off' } };
  const result = await onBrandKit.critique({ images: read.images, note, track: { email, token } });
  if (result.error === 'budget') return { status: 503, body: { error: "This week's AI budget is used up, so on-brand checks are paused until it resets.", reason: 'budget' } };
  const critique = result.critique;
  if (!critique) return { status: 422, body: { error: 'The director could not read that design. Try a sharper screenshot, or add the story in the note.' } };
  const mapping = GUIDE.mapSlides(critique.slides);
  const directions = onBrandKit.conceptsFrom(critique, mapping);
  const brief = onBrandKit.briefFrom(critique, note);
  const visionMs = clock.now() - started;
  const made = await generate({
    brief, formats: [], count: Math.min(MAX_DESIGNS, Math.max(2, directions.length)), token, email, steer,
    directions: directions.length ? directions : true, offsetMs: visionMs, quietRefit: true,
    // The brief here is written by the code from the screenshots, not typed by
    // the person: no word-for-word rule on it.
    userText: false,
  });
  return {
    status: 200,
    body: {
      ...made,
      mode: 'onbrand',
      brief,
      critique,
      carousel: mapping,
      meta: { ...made.meta, ms: { ...made.meta.ms, vision: visionMs }, costUsd: Number(((made.meta.costUsd || 0) + result.cost).toFixed(5)) },
      vision: { model: result.model, cost: Number(result.cost.toFixed(5)) },
    },
  };
}

// How many designs each chosen direction gets: one direction makes 2 takes,
// two make 2 each, three or four make one each (never more than 4 in all).
function designsPerDirection(n, want) {
  if (n <= 0) return 1;
  if (n === 1) return Math.max(1, Math.min(want, 2));
  if (n === 2 && want >= 4) return 2;
  return 1;
}

// offsetMs: time already spent before this call (the on-brand vision read),
// so the late-run guards still keep the whole request inside the limit.
async function generate({ brief, formats, count, avoid, token, email, steer = '', directions: chosenDirections = true, offsetMs = 0, quietRefit = false, trend = null, userText = true }) {
  const started = clock.now() - Math.max(0, Number(offsetMs) || 0);
  const elapsed = () => clock.now() - started;
  const runId = newRunId();
  let want = Math.min(Math.max(parseInt(count, 10) || MAX_DESIGNS, 1), MAX_DESIGNS);
  // The understand step (shared with Design from a brief) runs beside the
  // research: copy vs instructions, the shape, who the photos show. Not for a
  // brief the code wrote (Bring it on-brand).
  let planCost = 0;
  // GENERATE_PLAN=off switches it off (an ops kill switch; the writer-count tests use it).
  const planWork = userText && intentDeps.aiPlan && process.env.GENERATE_PLAN !== 'off' && gatewayConfigured() && !inFreeMode()
    ? PLAN.runPlan({ workspace: 'instagram', brief, elapsed, onCost: c => { planCost += c; }, limits: PLAN_LIMITS, now: clock.now, templates: TEMPLATES, aiPlan: intentDeps.aiPlan, isBudgetError, feature: 'generate-plan', track: { email, token, runId }, log: (tier, error) => console.error(`generate plan (${tier}) failed:`, String(error?.message || error).slice(0, 200)) }).catch(() => null)
    : Promise.resolve(null);
  // Past team posts (the brain's memory) and the director's memory load alongside the research.
  const { mcp, tools, toolNames, error: mcpError, notes, allowedTypes, found, corpus, signals, read, pastPosts, picked, recent, intent, web, intentCost } = await prepare({ brief, formats, token, email, trend });
  const planned = await planWork;
  const plan = planned?.plan || null;
  // The plan's copy is the person's words: the code checks designs against it
  // (no regex restorer rewrites them).
  const planCopy = Boolean(plan && plan.copy.length);
  const researchMs = elapsed();
  const steerIn = director.normalizeSteer(steer);
  // Before the corpus migration is applied (legacy source) the writer sees the
  // same examples as before; with it, the scored, digit-masked past posts.
  const pastDesigns = corpus.source === 'legacy' ? corpus.designs : pastPosts;
  const pastExamples = corpus.source === 'legacy'
    ? formatExamples(selectExamples(brief, corpus.designs, allowedTypes))
    : formatPastPosts(picked);
  // The main person (or team): the top ES tag, else the names in the brief.
  // A list or a league-wide ask has no single person on it.
  // A nickname or no name ("wemby", "golf post this weekend"): the person the
  // research is about (the ES articles' own names).
  let person = intent.format === 'listicle' ? '' : (INTENT.subjectFrom(intent, found) || found.tags?.[0]?.name || nameCandidates(brief)[0] || '');
  // The plan's photo note wins ("(pic left: X)"), one person ("X and Y" is two).
  const planLead = plan?.photos.find(p => p.slide === 1 && p.slot !== 'right') || plan?.photos[0];
  if (planLead && intent.format !== 'listicle') person = BRIEF_CORE.peopleIn(planLead.who)[0] || person;
  const wantsPhoto = !allowedTypes.length || allowedTypes.some(type => TEMPLATES[type].photo);
  // The verified photo (classicPhotos) runs while the designs are written.
  const photoTrack = { email, token, runId };
  const photoWork = wantsPhoto
    ? classicPhotos({ person, read, found, mcp, tools, track: photoTrack, extra: trendPhotoFor(found, person) })
      .catch(() => ({ candidates: [], pick: { index: 0, cost: 0, picked: false } }))
    : Promise.resolve({ candidates: [], pick: { index: 0, cost: 0, picked: false } });

  let brain = brainName(tools);
  const provider = tools.think ? null : pickProvider();
  if (provider) {
    provider.track = { feature: 'generate', task: 'generate-writer', runId, email, token };
    if (provider.backup) provider.backup.track = provider.track;
  }
  let aiFailed = false;
  const avoidLines = (Array.isArray(avoid) ? avoid : []).map(line => clean(line).slice(0, 120)).filter(Boolean).slice(0, 12);
  // ─── Creative direction (one Sonnet call; any failure = the old path) ───
  // The editor's picked (maybe edited) directions skip the director call: they
  // are re-checked in code (template fit, real facts) and written as given.
  const direction = { source: 'none', model: '', read: null, concepts: [], cost: 0, ms: 0, perConcept: 1, escalated: false };
  const styleLines = corpus.source === 'rich' ? houseStyle(pastPosts, read) : [];
  const chosenList = Array.isArray(chosenDirections) ? chosenDirections.slice(0, MAX_DESIGNS) : null;
  if (chosenList?.length) {
    const chosen = director.validateConcepts({ concepts: chosenList }, {
      read, allowedTypes, want: MAX_DESIGNS, brief, corpus: found.corpus || found.digest, templates: TEMPLATES, chosen: true,
    });
    if (chosen.length) {
      direction.perConcept = designsPerDirection(chosen.length, want);
      want = Math.min(MAX_DESIGNS, chosen.length * direction.perConcept);
      Object.assign(direction, { source: 'chosen', concepts: chosen });
    } else if (!quietRefit) {
      notes.push('Those directions no longer fit this brief, so the director chose again.');
    }
  }
  if (!direction.concepts.length && directorAllowed({ provider, want, directions: chosenDirections, pinned: false, researchMs, think: Boolean(tools.think) })) {
    const directionStarted = clock.now();
    const result = await director.runDirector({
      brief,
      read,
      allowedTypes,
      steer: steerIn,
      pastPosts: formatPastPosts(picked),
      houseStyle: styleLines,
      memory: signals.lines || [],
      recent,
      digest: found.digest,
      corpus: found.corpus || found.digest,
      ideas: found.trendIdeas || '',
      want,
      templates: TEMPLATES,
      track: { email, token, runId },
      timeoutMs: DIRECTOR_TIMEOUT_MS,
      startedAt: started,
      retryByMs: DIRECTOR_RETRY_BY_MS,
      now: clock.now,
    });
    direction.ms = clock.now() - directionStarted;
    direction.cost = result.cost || 0;
    direction.model = result.model || '';
    direction.escalated = Boolean(result.escalated);
    // Budget gone: the writer goes straight to the backup (no second Gateway try).
    if (result.source === 'budget') provider.fallback = 'budget';
    if (result.concepts.length) Object.assign(direction, { source: result.source, read: result.read, concepts: result.concepts });
  }
  const concepts = direction.concepts;
  const prompt = buildPrompt(brief, found, allowedTypes, want, pastExamples, avoidLines,
    concepts.length ? { concepts, houseStyle: styleLines, perConcept: direction.perConcept, steer: steerIn }
      : (director.steerIsEmpty(steerIn) ? null : { concepts: [], steer: steerIn }), [INTENT.promptBlock(intent, web), PLAN.writerBlock(plan)].filter(Boolean).join('\n'));
  const designs = [];
  const seen = new Set();
  const leads = new Set();
  // The brand checker sees everything research found (numbers and quotes must
  // be real), and only research URLs count as sources.
  const researchUrls = new Set([...found.sources, ...found.articles.map(a => a.url)]);
  const lintCtx = () => ({ brief, corpus: found.corpus || found.digest, leads });
  // Long Quote's speaker (name tag): only names the brief or the research hold.
  const speakerCtx = () => ({ brief, corpus: found.corpus || found.digest, person, quotes: web?.quote ? [{ name: web.quote.speaker, text: web.quote.text }] : [] });
  const lintStats = { checked: 0, passedFirst: 0, autoSplit: 0, repaired: 0, dropped: 0 };
  // A Cover/Quote that only fails on length is re-split into more, shorter
  // lines (same words) before spending an AI call on it.
  const resplit = spec => {
    if (spec.postType !== 'cover' && spec.postType !== 'quote') return null;
    const words = spec.lines.join(' ');
    const lines = chunkWords(words, spec.postType === 'cover' ? 16 : 14, spec.postType === 'cover' ? 4 : 3);
    if (!lines.length || lines.join(' ') !== words.replace(/\s+/g, ' ').trim()) return null;
    const checked = checkFields(spec.postType, spec.postType === 'cover' ? { pills: lines } : { lines });
    return checked.error ? null : { ...spec, lines: checked.lines, fields: checked.fields };
  };
  let headlineUsed = false;
  let noSpeaker = 0;
  const keepValid = (list, offset = 0, { repairRound = false } = {}) => {
    const problems = [];
    list.forEach((raw, index) => {
      // The brief's own headline stays word for word (fit and casing only).
      // The person's words as written (headline, quotes); a design that can't
      // hold them whole is skipped quietly (no repair round, no shortening).
      // The headline (a carousel's: slide 1's title) goes on the first Cover
      // only: two Covers with the same words would fail the repeat check and
      // cost a repair round. Not for a brief the code wrote (Bring it on-brand).
      if (userText && planCopy && raw && raw.fields && typeof raw.fields === 'object') {
        // The plan read the brief: a design that prints an instruction, puts a
        // fact in a quote slot or rewords the brief's headline / bullets goes
        // to the repair round with the exact problem (never rebuilt from lines).
        const headlineHere = (raw.postType === 'cover' || raw.postType === 'asap-template-1') && !headlineUsed;
        const planProblems = PLAN.generateProblems(raw.postType, raw.fields, plan, { headlineHere });
        if (planProblems.length) return problems.push({ error: `design ${index + offset + 1} (${raw.postType}): ${planProblems.map(p => p.msg).join(' | ')}`, raw });
        if (headlineHere) headlineUsed = true;
      } else if (userText && raw && raw.fields && typeof raw.fields === 'object' && intent) {
        const headlineHere = raw.postType === 'cover' && !headlineUsed;
        if (headlineHere && intent.headline) headlineUsed = true;
        const fits = headlineHere ? INTENT.keepUserText(raw.postType, raw.fields, intent) : INTENT.keepQuotes(raw.postType, raw.fields, intent) !== 'unfit';
        if (!fits) return;
        // A vague ask's words are not copy: the latest ES headline on the subject, else left out.
        if (!INTENT.deEcho(raw.postType, raw.fields, intent, found?.articles || [])) return;
      }
      const checked = checkSpec(raw, index + offset, allowedTypes, researchUrls);
      if (checked.error) return problems.push({ error: checked.error, raw });
      let spec = checked.spec;
      // A Long Quote that names nobody is skipped (not repaired or re-planned:
      // no extra AI call; the same words would come back).
      if (spec.postType === 'long-quote' && !nameSpeaker(spec, speakerCtx())) {
        noSpeaker += 1;
        return problems.push({ error: `design ${index + offset + 1} (long-quote): ${NO_SPEAKER}`, raw });
      }
      let lint = lintSpec(spec, lintCtx());
      lintStats.checked += 1;
      if (!lint.ok && lint.errors.every(issue => issue.code === 'too-long')) {
        const split = resplit(spec);
        const splitLint = split && lintSpec(split, lintCtx());
        if (splitLint?.ok) {
          spec = split;
          lint = { ...splitLint, warnings: [...splitLint.warnings, { field: 'lines', code: 'auto-split', msg: 'long lines were split so the text stays big' }] };
          lintStats.autoSplit += 1;
        }
      }
      // Alternatives pass the same checks (fit, facts, style) or are dropped.
      const altCtx = { brief, corpus: found.corpus || found.digest, leads: new Set() };
      let goodAlts = (spec.alts || []).filter(alt => lintSpec({ ...spec, ...alt }, altCtx).ok);
      if (!lint.ok && goodAlts.length) {
        // The main version failed but an alternative passed: use it (no AI call).
        const promoted = { ...spec, ...goodAlts[0] };
        const promotedLint = lintSpec(promoted, lintCtx());
        if (promotedLint.ok) {
          spec = promoted;
          lint = promotedLint;
          goodAlts = goodAlts.slice(1);
          lintStats.altPromoted = (lintStats.altPromoted || 0) + 1;
        }
      }
      spec.alts = goodAlts.slice(0, 2).map(({ fields, lines, listicle }) => ({ fields, lines, listicle }));
      if (!lint.ok) {
        const label = `design ${index + offset + 1} (${spec.postType})`;
        return problems.push({
          error: `${label}: ${lint.errors.map(issue => `${issue.msg}; fix: ${issue.fix}`).join(' | ')}`,
          raw,
          lint: lint.errors,
        });
      }
      const teamBefore = spec.team;
      applyPatch(spec, lint.patch);
      // Guideline check (es-guidelines.js): the hard gate on top of the brand
      // checker. Off-template designs never pass; style overrides are
      // stripped; off-kit teams/palettes fall back to the ES look (listed).
      const guide = GUIDE.checkDesign(spec, { lint: { ...lint, patch: null }, brandKit: BRAND_KIT, templates: TEMPLATES, resolveTeam: findTeam });
      // The templates never read style keys, but say so when the AI tried one.
      let styled = [];
      try { styled = GUIDE.stripStyleKeys(JSON.parse(JSON.stringify(raw?.fields || {}))); } catch (error) { styled = []; }
      if (styled.length) guide.fixes.unshift({ rule: 'font-family', what: `ignored off-guide style (${styled.slice(0, 3).join(', ')}); the ES template sets type and colour` });
      if (lint.patch && 'team' in lint.patch && !lint.patch.team && teamBefore) guide.fixes.push({ rule: 'team-palette', what: `"${teamBefore}" is not in the ES brand kit; the neutral ES look is used` });
      if (!guide.ok) {
        return problems.push({ error: `design ${index + offset + 1} (${spec.postType}): ${guide.errors.map(issue => issue.msg).join(' | ')}`, raw, lint: [] });
      }
      spec.guideline = { ok: true, fixes: guide.fixes.map(({ rule, what }) => ({ rule, what })), checks: guide.passed.length, version: GUIDE.VERSION };
      if (repairRound) lintStats.repaired += 1;
      else if (!lint.warnings.some(w => w.code === 'auto-split')) lintStats.passedFirst += 1;
      spec.lint = { warnings: lint.warnings.map(({ field, code, msg }) => ({ field, code, msg })), rules: RULES.VERSION };
      const key = `${spec.postType}|${spec.lines.join('|')}`;
      if (!seen.has(key) && designs.length < want) {
        seen.add(key);
        if (lint.lead) leads.add(lint.lead);
        Object.defineProperty(spec, '_lead', { value: lint.lead || '', enumerable: false });
        designs.push(spec);
      }
    });
    return problems;
  };
  const fixable = problem => !/format not requested|unsupported post type|names no speaker/.test(problem.error);
  const skipped = problems => problems.map(p => `Skipped ${p.error}`);
  try {
    if (tools.think) {
      notes.push(...skipped(keepValid(await thinkWithMcp(prompt, mcp, tools.think))));
    } else if (provider) {
      const reply = await chat(provider, [{ role: 'user', content: prompt }]);
      const problems = keepValid(designsFrom(extractJson(reply)));
      notes.push(...skipped(problems.filter(p => !fixable(p))));
      const broken = problems.filter(fixable);
      // One targeted repair round: only the designs that failed the template or
      // brand checks, with each problem and how to fix it (not the whole
      // research again). Whatever still fails is dropped, never shown.
      // Skipped late in a run so the whole request stays inside the time limit.
      if (broken.length && designs.length < want && elapsed() < REPAIR_START_BY_MS) {
        const fixed = keepValid(designsFrom(extractJson(await chat(provider, [{ role: 'user', content: repairPrompt(brief, broken, found, concepts) }]))), 10, { repairRound: true });
        lintStats.dropped += fixed.length;
        notes.push(...skipped(fixed));
      }
    }
  } catch (error) {
    aiFailed = true;
    notes.push(`AI step failed, using your text with simple rules: ${String(error.message || error).slice(0, 160)}`);
  }
  // Each design carries its concept's direction (matched by conceptId, else by
  // position when the template matches), in the director's order.
  if (concepts.length) {
    // Each concept answers up to perConcept designs (2 when the editor picked one or two).
    const used = new Map();
    const free = concept => concept && (used.get(concept.id) || 0) < direction.perConcept;
    designs.forEach((spec, index) => {
      let concept = concepts.find(c => c.id === spec.conceptId && free(c));
      const byPosition = concepts[Math.floor(index / direction.perConcept)];
      if (!concept && !spec.conceptId && byPosition?.postType === spec.postType && free(byPosition)) concept = byPosition;
      delete spec.conceptId;
      if (!concept) return;
      used.set(concept.id, (used.get(concept.id) || 0) + 1);
      spec.direction = {
        conceptId: concept.id, ...(concept.ref ? { ref: concept.ref } : {}), name: concept.name, angle: concept.angle, hook: concept.hook,
        emotion: concept.emotion, shot: concept.photo?.shot || 'any', palette: concept.palette, confidence: concept.confidence,
      };
      if (!spec.team && concept.team) spec.team = concept.team;
    });
    const rank = spec => (spec.direction ? concepts.findIndex(c => c.id === spec.direction.conceptId) : concepts.length);
    designs.sort((a, b) => rank(a) - rank(b));
  } else {
    designs.forEach(spec => { delete spec.conceptId; });
  }
  // A table in the brief always becomes a ranking design, first, even if the
  // AI missed it (free models are not consistent about this).
  const table = tableDesign(parseTableBrief(brief));
  const isRanking = spec => spec.postType === 'listicle-type-1' || spec.postType === 'listicle-type-2';
  if (table && (!allowedTypes.length || allowedTypes.includes(table.postType)) && !designs.some(isRanking)) {
    const before = designs.length;
    const problems = keepValid([table], 20);
    if (designs.length > before) designs.unshift(designs.pop());
    else if (designs.length >= want && !problems.length) {
      designs.pop();
      keepValid([table], 21);
      designs.unshift(designs.pop());
    }
    notes.push(...skipped(problems));
  } else if (designs.some(isRanking)) {
    designs.unshift(...designs.splice(designs.findIndex(isRanking), 1));
  }
  // ─── Self-check (brief intelligence) ───────────────────────────────────
  // Before anything is returned: the template answers the ask, a list has the
  // N rows asked for, no placeholder or "swap in" text, and the ask's own
  // family leads. What fails is dropped; when nothing answers the ask, the
  // design is built straight from the research (one re-plan, no AI call).
  const iq = { checked: 0, dropped: [], rebuilt: false, critic: null, cost: Number(intentCost) || 0 };
  const built = INTENT.buildBest(intent, web);
  const dropAt = index => {
    const [gone] = designs.splice(index, 1);
    if (gone) { seen.delete(`${gone.postType}|${gone.lines.join('|')}`); if (gone._lead) leads.delete(gone._lead); }
    return gone;
  };
  const addBuilt = offset => {
    if (!built) return false;
    if (designs.length >= want) dropAt(designs.length - 1);
    const before = designs.length;
    const problems = keepValid([built], offset);
    if (designs.length > before) {
      designs.unshift(designs.pop());
      iq.rebuilt = true;
      return true;
    }
    notes.push(...skipped(problems));
    return false;
  };
  {
    const first = INTENT.checkDesigns(designs, intent);
    iq.checked = designs.length;
    const fatal = new Set(first.problems.filter(p => p.index >= 0 && (p.code === 'placeholder' || p.code === 'family' || (p.code === 'count' && built))).map(p => p.index));
    [...fatal].sort((a, b) => b - a).forEach(index => { const gone = dropAt(index); if (gone) iq.dropped.push(gone.postType); });
    // (The final order, the ask's own family first, is set after the review.)
    if (intent.locked) designs.splice(0, designs.length, ...designs.filter(d => INTENT.family(intent).strict.includes(d.postType)));
    const fam = INTENT.family(intent);
    const answers = spec => !fam.primary.length || fam.primary.includes(spec.postType);
    // Off-ask designs step aside while the ask's own design is made (their
    // lead lines must not block it), then follow it as extra options.
    const held = [];
    // A direction the editor picked (e.g. a Cover take on a stats brief) is
    // their call: it is written as chosen, not rebuilt.
    const editorChose = direction.source === 'chosen';
    if (intent.locked && !editorChose && !designs.some(answers)) {
      for (let i = designs.length - 1; i >= 0; i -= 1) if (!answers(designs[i])) held.unshift(dropAt(i));
      addBuilt(30);
    }
    // Still nothing that answers the ask: one re-plan call that names it.
    // A Long Quote set aside for naming nobody is left out of it (the same
    // words would come back nameless); with nothing else to ask for (Long
    // Quote picked alone), no call. A Quote card shows no name, so an
    // unattributed quote can still come back as one.
    const replanTypes = INTENT.family(intent).strict.filter(type => TEMPLATES[type]
      && (!allowedTypes.length || allowedTypes.includes(type)) && !(noSpeaker && type === 'long-quote'));
    if (intent.locked && !editorChose && !designs.some(answers) && replanTypes.length && provider && !aiFailed && brain !== 'draft' && elapsed() < REPAIR_START_BY_MS) {
      try {
        const replan = `${prompt}\n\nYour last reply did not answer this brief. It asks for: ${intent.format}${intent.n ? ` of exactly ${intent.n} rows` : ''}. Reply again using ONLY these templates: ${replanTypes.join(', ')}. Finished copy only, facts only from the brief and the research.`;
        const problems = keepValid(designsFrom(extractJson(await chat(provider, [{ role: 'user', content: replan }]))), 40, { repairRound: true });
        notes.push(...skipped(problems.filter(p => !fixable(p))));
        iq.replanned = true;
      } catch (error) { /* the check below drops what still misses */ }
    }
    held.forEach(spec => { if (designs.length < want && !designs.some(d => d.postType === spec.postType && d.lines.join('|') === spec.lines.join('|'))) designs.push(spec); });
    // A locked ask never leads with an off-family design.
    if (intent.locked) for (let i = designs.length - 1; i >= 0; i -= 1) if (!INTENT.family(intent).strict.includes(designs[i].postType)) iq.dropped.push(dropAt(i).postType);
    // Rules fallback (the person's own words only) when no AI could run, or the
    // AI returned nothing for a brief that has real content. An instruction with
    // nothing true to say ("make a stats post on a random player") gets nothing.
    const isInstruction = /^(?:make|create|do|design|give|need|want|can you|please|post)\b/i.test(brief.trim());
    if (!designs.length && (brain === 'draft' || aiFailed || !isInstruction)) {
      if (brain !== 'draft') notes.push('The AI was unavailable; built them from your text instead.');
      brain = 'draft';
      notes.push(...skipped(keepValid(draftPlan(brief, found, allowedTypes))));
    }
    // The rules' designs are held to a locked ask too.
    if (intent.locked) for (let i = designs.length - 1; i >= 0; i -= 1) if (!INTENT.family(intent).strict.includes(designs[i].postType)) iq.dropped.push(dropAt(i).postType);
    // A list, quote or stats ask that needed facts and got none: no half
    // answer (a lone Cover beside a missing list), an honest note instead.
    if (intent.locked && intent.needs.length && !designs.some(spec => spec.postType !== 'cover' && INTENT.family(intent).strict.includes(spec.postType))) {
      for (let i = designs.length - 1; i >= 0; i -= 1) iq.dropped.push(dropAt(i).postType);
    }
    if (intent.locked && !designs.length) notes.push(intent.needs.length ? `This brief needs facts that could not be found right now (${intent.format}); add them to the brief, or try again in a moment.` : 'Nothing could be built for this brief.');
    // The cheap critic's second look at the design that leads (light tier),
    // for explicit asks (the art-director review below still scores every card).
    if (designs[0] && intent.locked && intent.needs.length && provider?.name === 'gateway' && !provider.fallback && brain !== 'draft') {
      const verdict = await INTENT.critic(brief, designs[0], intent, { aiText: intentDeps.aiText, track: { feature: 'design-research', task: 'design-research-critic', email, token, runId } });
      iq.critic = { ok: verdict.ok, ran: verdict.ran, ...(verdict.problem ? { problem: verdict.problem } : {}) };
      iq.cost += verdict.cost;
      if (!verdict.ok && built && designs[0].postType && !iq.rebuilt) addBuilt(31);
    }
  }
  // Art-director pass (cheap, different model family) and, for cards that still
  // score low, one rewrite from the best model. Skipped on backup models, in
  // draft mode, and when the weekly budget has run out.
  const quality = { reviewed: false, improved: 0, cost: 0 };
  if (provider?.name === 'gateway' && !provider.fallback && brain !== 'draft' && designs.length && elapsed() < REVIEW_START_BY_MS) {
    const track = { email, token, runId };
    const review = await reviewDesigns(brief, designs, track);
    quality.reviewed = review.reviewed;
    quality.cost += review.cost;
    // Diversity guard: two cards with the same template and the same hook type
    // are flagged; a low-scoring one is told to take a different angle.
    designs.forEach((spec, index) => {
      // Two takes on the same chosen direction are meant to share it.
      const twin = designs.findIndex((other, j) => j !== index && other.postType === spec.postType && spec.direction?.hook && other.direction?.hook === spec.direction.hook
        && other.direction?.conceptId !== spec.direction.conceptId);
      if (twin < 0) return;
      spec.lint = spec.lint || { warnings: [] };
      spec.lint.warnings.push({ field: 'angle', code: 'same-angle', msg: `same template and hook as card ${twin + 1}` });
      if (spec.review && spec.review.score < REVIEW_PASS) spec.tooCloseTo = twin + 1;
    });
    if (review.reviewed && elapsed() < ESCALATE_START_BY_MS) {
      const check = (raw, current) => {
        const checked = checkSpec(raw, 0, [], researchUrls);
        if (checked.error) return null;
        if (checked.spec.postType === 'long-quote' && !nameSpeaker(checked.spec, speakerCtx(), current?.fields?.speaker)) return null;
        const others = new Set(designs.filter(other => other !== current).map(other => squash(other.lines?.[0] || other.listicle?.title || '').trim()).filter(Boolean));
        return lintSpec(checked.spec, { brief, corpus: found.corpus || found.digest, leads: others }).ok ? checked.spec : null;
      };
      const escalation = await escalateDesigns({ brief, designs, found, check, track });
      quality.improved = escalation.improved;
      quality.cost += escalation.cost;
    }
    designs.forEach(spec => { delete spec.tooCloseTo; });
  }
  // The ask's own family leads (a list, the quote, the stat card, the score),
  // unless the editor picked the direction.
  if (direction.source !== 'chosen') designs.splice(0, designs.length, ...INTENT.orderByIntent(designs, intent));
  const aiMs = Date.now() - started - researchMs;
  const { candidates, pick } = await photoWork;
  // Someone else on a card (the other side of a rivalry): the same check, one
  // lookup per name; the old first-result search only when the service cannot.
  // This runs after the designs, so it gets 15s and is skipped late in a run
  // (that card then offers the photo picker): the run must end by ~150s.
  const OTHER_PHOTO_MS = 15000;
  const OTHER_PHOTO_START_BY_MS = 130000;
  // The query is the writer's free text ("Bills celebrate Chiefs win"): the
  // subject is the person or team from the brief it names, never the whole
  // phrase (sent as a "person", it once matched a Chiefs ticketing story on a
  // Bills card). Names nobody from the brief: the main subject's checked photo.
  const named = (q, name) => {
    const word = mainWord(keyTerms(name) || name);
    return Boolean(word) && squash(q).includes(` ${word} `);
  };
  const otherSubject = query => (read.subjects || []).find(name => named(query, name))
    || (read.team && named(query, read.team) ? read.team : '');
  const otherLookups = new Map();
  const otherPhoto = query => {
    const subject = otherSubject(query);
    if (!subject) return Promise.resolve(pick.rejected || !ordered[0] ? null : { ...ordered[0] });
    const key = squash(subject).trim();
    if (!otherLookups.has(key)) {
      otherLookups.set(key, elapsed() > OTHER_PHOTO_START_BY_MS ? Promise.resolve(null)
        : verifiedPhotosFor(subject, read, photoTrack, OTHER_PHOTO_MS).catch(() => null)
          .then(async list => (list === null ? findPhoto(subject, mcp, tools, found.articles) : (list[0] ? { ...list[0] } : null))));
    }
    return otherLookups.get(key);
  };
  const ordered = candidates.length ? [candidates[pick.index], ...candidates.filter((_, i) => i !== pick.index)] : [];
  const personWord = mainWord(keyTerms(person) || person);
  await Promise.all(designs.map(async spec => {
    // Designs about the main person use the picked ES photo; anyone else
    // (e.g. the other side of a rivalry) gets their own ES photo. When the
    // photo check saw none that shows the person, the card gets no photo and
    // the candidates go to the photo picker.
    // A rules design names whatever the brief's words held ("golf weekend"):
    // it shows the run's subject instead.
    if (brain === 'draft' && person && personWord && !squash(spec.photoQuery || '').includes(` ${personWord} `) && !(spec.photoQuery && INTENT.subjectsIn(spec.photoQuery).length && /[A-Z]/.test(spec.photoQuery))) spec.photoQuery = person;
    const aboutPerson = !spec.photoQuery || (personWord && squash(spec.photoQuery).includes(` ${personWord} `));
    spec.photo = !TEMPLATES[spec.postType].photo ? null
      : aboutPerson ? (pick.rejected ? null : (ordered[0] ? { ...ordered[0] } : null))
        : await otherPhoto(spec.photoQuery);
    if (TEMPLATES[spec.postType].photo && !spec.photo) {
      spec.lint = spec.lint || { warnings: [] };
      spec.lint.warnings.push({ field: 'photo', code: 'pick-photo', msg: pick.rejected ? `no ES photo clearly shows ${person}; pick one` : 'no ES photo found; pick one' });
    }
    spec.photos = TEMPLATES[spec.postType].photo ? (aboutPerson ? ordered : [spec.photo, ...ordered].filter(Boolean)).slice(0, 6) : [];
    spec.hints = brandHints(spec, brief, found.articles);
    spec.brief = brief.slice(0, 600);
    spec.runId = runId;
    spec.critique = directorNote(spec);
    if (!spec.sport) spec.sport = spec.hints.sport;
    if (!spec.sources.length && found.sources[0]) spec.sources = [{ url: found.sources[0], title: found.articles.find(a => a.url === found.sources[0])?.title || '' }];
    // The web pages the facts came from (cited beside the ES sources).
    if (web?.useful && web.sources?.length) spec.webSources = web.sources.slice(0, 3);
  }));
  // Ranked List rows: a verified photo (or stored cut-out) per person, $0.
  // An empty photo slot is never shipped: a photo template with no photo gets
  // a team or league photo; with none, it gives way to a design without a slot.
  const service = composer.assetService?.();
  const findPhotosFn = service?.findPhotos ? (args, ctx) => service.findPhotos(args, ctx) : null;
  await Promise.all(designs.map(async spec => {
    if (spec.postType === 'listicle-type-2' && spec.listicle?.rows?.length && elapsed() < OTHER_PHOTO_START_BY_MS) {
      const res = await INTENT.rowPhotos(spec.listicle.rows, { findPhotos: findPhotosFn, sport: spec.sport || intent.sport, budgetMs: 9000, track: photoTrack });
      spec.listicle = { ...spec.listicle, rows: res.rows };
      spec.fields = spec.listicle;
      spec.rowPhotos = { rows: res.rows.length, found: res.found };
      return;
    }
    if (!TEMPLATES[spec.postType].photo || spec.photo || !findPhotosFn || elapsed() > OTHER_PHOTO_START_BY_MS) return;
    const team = spec.team || read.team || intent.team || '';
    const args = team ? { team, query: team, sport: spec.sport || read.sport || '', count: 3, track: photoTrack }
      : { query: intent.esQuery || read.sport || intent.sport || '', sport: spec.sport || read.sport || intent.sport || '', count: 3, track: photoTrack };
    if (!args.query) return;
    const res = await Promise.race([Promise.resolve(findPhotosFn(args)).catch(() => null), new Promise(resolve => setTimeout(() => resolve(null), 8000))]);
    const photo = (res?.photos || []).find(p => p && (p.url || p.src) && p.sourceUrl && p.graphic !== true && !['object', 'text'].includes(String(p.kind || '')));
    if (photo) {
      spec.photo = { title: clean(photo.title || team || args.query).slice(0, 120), sourceUrl: photo.sourceUrl, url: photo.url || photo.src, topic: true };
      spec.photos = [spec.photo, ...spec.photos.filter(p => p.url !== spec.photo.url)].slice(0, 6);
      if (spec.lint?.warnings) spec.lint.warnings = spec.lint.warnings.filter(w => w.code !== 'pick-photo');
    }
  }));
  // Still empty (no team graphic either): the slot would print black.
  const emptySlot = spec => TEMPLATES[spec.postType].photo && !spec.photo && !(spec.team && findTeam(spec.sport || '', spec.team));
  if (designs.some(spec => !emptySlot(spec))) {
    for (let i = designs.length - 1; i >= 0; i -= 1) if (emptySlot(designs[i])) iq.dropped.push(dropAt(i).postType);
  }
  const finalCheck = INTENT.checkDesigns(designs, intent, { photoOf: spec => Boolean(spec.photo) || !emptySlot(spec), notes });
  const researchNote = INTENT.researchNote(intent, web);
  if (researchNote) notes.push(researchNote);
  if (noSpeaker && !designs.some(spec => spec.postType === 'long-quote')) notes.push('No Long Quote: it shows who said the words, and neither the brief nor the research names them. Name the speaker in the brief (for example: Mahomes: "...").');
  // No note or why ever hands the finishing back to the editors.
  for (let i = notes.length - 1; i >= 0; i -= 1) if (INTENT.isPunt(notes[i])) notes.splice(i, 1);
  designs.forEach(spec => { spec.why = INTENT.cleanWhy(spec.why, spec.postType); });
  if (!finalCheck.ok) iq.problems = finalCheck.problems.slice(0, 4).map(p => p.code);

  return {
    brain: brain !== 'draft' && provider?.used ? `${provider.usedProvider || provider.name}:${provider.used}` : brain,
    runId,
    direction: {
      source: direction.source,
      model: direction.model,
      ...(direction.escalated ? { escalated: true } : {}),
      ...(direction.read ? { read: direction.read } : {}),
      perConcept: direction.perConcept,
      concepts: concepts.map(concept => directionOut(concept, picked)),
    },
    ...(director.steerIsEmpty(steerIn) ? {} : { steer: steerIn }),
    designs,
    research: { articles: found.articles.map(({ title, url, date }) => ({ title, url, date })), ...trendOut(found) },
    connection: connectionInfo(tools, toolNames, mcpError),
    ai: { fallback: provider?.fallback || '', failed: aiFailed },
    photo: { person, candidates: candidates.length, picked: pick.picked, rejected: pick.rejected },
    checks: { ...lintStats, rules: RULES.VERSION },
    intent: { ...intentOut(intent, web, iq), ...(planned ? { plan: { used: planCopy, structure: plan?.structure || '', copy: plan?.copy || [], instructions: plan?.instructions || [], photos: plan?.photos || [], attempts: planned.attempts || [], tier: planned.tier || '' } } : {}) },
    quality: { reviewed: quality.reviewed, improved: quality.improved },
    meta: { ms: { research: researchMs, direction: direction.ms, ai: aiMs, total: Date.now() - started }, costUsd: Number(((provider?.cost || 0) + (pick.cost || 0) + quality.cost + direction.cost + iq.cost + (web?.cost || 0) + planCost).toFixed(5)) },
    learning: { pastDesigns: pastDesigns.length, examplesUsed: pastExamples ? pastExamples.split('\n').length : 0, corpus: corpus.source },
    notes,
  };
}

// What the response says about the ask and the research (page, logs, evals).
function intentOut(intent, web, iq = {}) {
  return {
    format: intent.format, locked: intent.locked, n: intent.n, sport: intent.sport, timeframe: intent.timeframe, season: intent.season,
    subjects: intent.subjects, source: intent.source, confidence: intent.confidence,
    web: web ? { ran: !web.cached, cached: Boolean(web.cached), failed: Boolean(web.failed), useful: Boolean(web.useful), confidence: web.confidence || 'low', asOf: web.asOf || '', items: (web.items || []).length, sources: (web.sources || []).slice(0, 3), costUsd: Number((web.cost || 0).toFixed(5)) } : null,
    rebuilt: Boolean(iq.rebuilt), dropped: iq.dropped || [], critic: iq.critic || null, ...(iq.problems ? { problems: iq.problems } : {}),
  };
}

// ─── Creative (composed designs) ───────────────────────────────────────────
// mode 'creative': ES research, then the composer (_composer.js): stories,
// facts, photos (a different one per design), cut-outs and concept art when the
// asset service is there, the art director's directions and 2-3 candidate
// scenes each. The page renders the candidates and calls mode 'creative-judge'.
// Variety (owner: "rotate the strong looks"): fresh (Generate / Try again)
// skips the plan cache; nonce seeds the shuffle; recent is the page's own
// history ([{ archetype, tone }], localStorage), merged with this person's
// logged runs (directions_shown rows); avoid: lines the editor already has.
const recentFromBody = list => (Array.isArray(list) ? list.slice(0, 24) : [])
  .map(item => (typeof item === 'string' ? { archetype: item } : item && typeof item === 'object' ? { archetype: item.archetype, tone: item.tone } : null))
  .filter(item => item && /^[a-z0-9-]{2,40}$/.test(String(item.archetype || '')))
  .map(item => ({ archetype: String(item.archetype), tone: /^[a-z]{2,12}$/.test(String(item.tone || '')) ? String(item.tone) : '' }));
function mergeRecent(client = [], logged = []) {
  const seen = new Set();
  return [...client, ...logged].filter(l => {
    const key = `${l.archetype}|${l.tone}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);
}

async function creative({ brief, steer = {}, token, email, count = 4, trend = null, fresh = false, nonce = '', recent = [], avoid = [], copy = null }) {
  const started = clock.now();
  const runId = newRunId();
  const notes = [];
  const { mcp, tools } = await discover(notes);
  // ES search looks for the subject (a vague ask "something on the Aaron
  // Rodgers situation" -> "Aaron Rodgers"), never the instruction words.
  let esQuery = '';
  try { esQuery = INTENT.readIntent(brief, { now: new Date(clock.now()) }).esQuery || ''; } catch (error) { esQuery = ''; }
  // gen-variety (2026-12-01): history per person AND story (layout, photo,
  // crop / variant, palette, headline box): the events table, the shared AI
  // cache and this instance's memory (_direction-memory.js historyFor); the
  // page's own list is the browser fallback.
  let storyKey = '';
  try { storyKey = composer.storyKeyOf(composer.readCreative(brief, {})); } catch (error) { storyKey = ''; }
  const [found, hist] = await Promise.all([
    research(brief, mcp, tools, notes, trend, esQuery),
    directionMemory.historyFor({ token, email, story: storyKey }).catch(() => ({ runs: [], story: [], sources: [] })),
  ]);
  const history = mergeRecent(recentFromBody(recent), (hist.runs || []).flat());
  // ES photos of one person: MCP image search, then ES story images that name them.
  const localFind = async person => {
    const surname = squash(String(person).split(' ').pop());
    const articles = (found.articles || []).filter(a => squash(a.title).includes(surname));
    return (await photoCandidates(person, mcp, tools, articles, { extra: trendPhotoFor(found, person) })).map(c => ({ url: c.url, title: c.title, sourceUrl: c.sourceUrl }));
  };
  // 1-8 designs (default 4); the composer scales candidates and caps the judge.
  const want = Math.min(Math.max(parseInt(count, 10) || 4, 1), 8);
  // The learning model: the team's lessons for this sport go into the director's prompt.
  // gen4-learning: every archetype's lessons (the director has not picked yet),
  // what people change before export, and the ranking line (7 + 1 <= the composer's 8).
  const lessons = ({ sport, recent: shown = [] }) => creativeMemory.lessonsFor({ token, sport, archetypes: '*', limit: 7, rank: true, recent: shown });
  // A trend run plans from more context than the same brief alone: its own cache entry.
  // gen-edit: locked copy is part of the plan (its own cache entry; plan() adds it to its default key).
  const cacheKey = found.trend ? `${brief}|${JSON.stringify(steer)}|${want}|trend:${found.trend.id || found.trend.title}${copy ? `|copy:${JSON.stringify(copy)}` : ''}` : '';
  const avoidLines = (Array.isArray(avoid) ? avoid : []).map(line => clean(line).slice(0, 120)).filter(Boolean).slice(0, 12);
  const seed = /^[\w-]{1,64}$/.test(String(nonce || '')) ? String(nonce) : runId;
  const result = await composer.plan({ brief, found, steer, want, track: { email, token, runId }, localFind, pickPhoto, nameCandidates, lessons, cacheKey, fresh: fresh === true, seed, recent: history, avoid: avoidLines, history: { runs: hist.runs || [], story: hist.story || [] }, copy });
  // This person's history for the next run (their own row; RLS checks it), and
  // the shared cache / memory copy per person and story.
  if (!result.cached && result.looks?.length) {
    await Promise.all([
      directionMemory.recordEvent({ token, email, event: { type: 'directions_shown', runId, sport: result.read?.sport || '', payload: { look: 'creative', story: storyKey, looks: result.looks.slice(0, 8) } } }).catch(() => false),
      directionMemory.rememberRun({ email, story: storyKey, looks: result.looks, prior: hist }).catch(() => false),
    ]);
  }
  return {
    ...result,
    ...(result.variety ? { variety: { ...result.variety, history: hist.sources || [] } } : {}),
    runId,
    research: { articles: (found.articles || []).map(({ title, url, date }) => ({ title, url, date })), ...trendOut(found) },
    notes,
    meta: { ms: { total: clock.now() - started, plan: result.ms }, costUsd: result.cost.total },
  };
}

async function trending() {
  const notes = [];
  const { mcp, tools } = await discover(notes);
  if (!mcp || !tools.trending) return { topics: [], notes: [...notes, 'No ES MCP trending tool is available.'] };
  const args = buildArgs(tools.trending, 'sports') || {};
  const text = resultText(await mcp.callTool(tools.trending.name, args, { timeoutMs: 9000 }));
  const topics = text.split(/\n+/).map(line => clean(line.replace(/^[-*\d.)\s]+/, ''))).filter(line => line.length > 8 && line.length < 140).slice(0, 8);
  return { topics, notes };
}

// ─── Photo search (the card's photo panel) ─────────────────────────────────
// ES photos for a query the editor typed (or the card's own photo query): ES
// agency images and the lead images of ES stories, through the ES image proxy.
// No AI call, so no spend gate.
async function searchPhotos(query) {
  const q = clean(query).replace(/[^\w\s.'’&-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (q.length < 2) return { status: 400, body: { error: 'Type a name to search ES photos.' } };
  const notes = [];
  const { mcp, tools } = await discover(notes);
  const coverage = await esCoverage(q).catch(() => ({ articles: [] }));
  const found = await photoCandidates(q, mcp, tools, coverage.articles || []);
  return { status: 200, body: { query: q, photos: found.map(({ title, url }) => ({ title, url })) } };
}

// ─── One-card rewrite (Generate's quick fixes) ─────────────────────────────
const REWRITES = {
  punchier: { tier: 'main', ask: 'Make it punchier and bolder: a stronger hook in fewer words.' },
  shorter: { tier: 'main', ask: 'Make every line shorter so the text sits bigger on the design; keep the meaning.' },
  angle: { tier: 'main', ask: 'Take a clearly different angle on the same story: a new hook or question, same facts.' },
  best: { tier: 'best', ask: 'Write the strongest version an expert ES social editor would post.' },
  // The creative director's one-click fix (the note on each design card).
  fix: { tier: 'main', ask: 'Apply the ES creative director\'s fix below, and change nothing else.' },
};

// The director's fix as one plain sentence (no prompt games: 6-180 chars, one line).
const fixText = value => clean(value).replace(/[{}<>`]/g, '').slice(0, 180);

async function rewriteDesign({ brief, spec, instruction, fix = '', token, email }) {
  const how = REWRITES[instruction];
  if (!how) return { status: 400, body: { error: 'Unknown rewrite.' } };
  const fixLine = instruction === 'fix' ? fixText(fix) : '';
  if (instruction === 'fix' && fixLine.length < 6) return { status: 400, body: { error: 'Missing fix.' } };
  if (!spec || !TEMPLATES[spec.postType] || !spec.fields || typeof spec.fields !== 'object') return { status: 400, body: { error: 'Missing design.' } };
  // A Long Quote that names nobody (an older design) and a brief that names no
  // speaker: no rewrite could keep a name, so say so before paying for the call.
  // (A cost guard: the web research quote, step 3 of quoteSpeaker, is not looked
  // up for a rewrite, so a design only that research could name is refused too.)
  if (spec.postType === 'long-quote' && !speakerName(spec.fields.speaker) && !BRIEF_CORE.readQuotes(String(brief || '')).some(q => speakerName(q?.name))) {
    return { status: 422, body: { error: 'This Long Quote does not say who said it. Add the speaker to the brief (for example: Mahomes: "...") and make it again.' } };
  }
  if (!gatewayConfigured()) return { status: 503, body: { error: 'AI rewrites are not available right now.', reason: 'off' } };
  // Facts for the checker: ES coverage of the brief (cached for 10 minutes).
  const found = await research(brief, null, {}, []).catch(() => ({ digest: '', corpus: '', sources: [], articles: [] }));
  const prompt = [
    'You are the senior social editor at EssentiallySports (ES). Rewrite this Instagram design.',
    how.ask,
    ...(fixLine ? [`Director's fix: ${JSON.stringify(fixLine)}`] : []),
    ...(typeof spec.direction?.angle === 'string' && spec.direction.angle.trim() && instruction !== 'angle'
      ? [`Keep the creative direction's angle: ${JSON.stringify(clean(spec.direction.angle).slice(0, 140))}`] : []),
    ...RULES.VOICE.map(line => `- ${line}`),
    '- Keep the same template. Never invent numbers, quotes or results; quotes must stay the person\'s exact words.',
    `Brief: ${brief.slice(0, 600)}`,
    `Current design (${spec.postType}): ${JSON.stringify(spec.fields).slice(0, 1500)}`,
    `Fields: ${writerShape(spec.postType)}`,
    `Facts you may use (ES research):\n${String(found.digest || '').slice(0, 3000)}`,
    'Reply with JSON only: {"fields": {...}}',
  ].join('\n');
  try {
    const { text, cost, model } = await aiText({ tier: how.tier, messages: [{ role: 'user', content: prompt }], effort: how.tier === 'best' ? 'medium' : 'low', maxTokens: 2500, timeoutMs: 25000, track: { feature: `generate-rewrite-${instruction}`, email, token } });
    const parsed = extractJson(text);
    const checked = checkSpec({ postType: spec.postType, fields: parsed?.fields || parsed, title: spec.title, sport: spec.sport, team: spec.team, photoQuery: spec.photoQuery, why: spec.why }, 0, []);
    if (checked.error) return { status: 422, body: { error: 'That rewrite did not fit the template. Try again.' } };
    // A Long Quote keeps a named speaker (the design's own when the rewrite names none).
    if (spec.postType === 'long-quote' && !nameSpeaker(checked.spec, { brief, corpus: found.corpus || found.digest, person: speakerName(spec.fields?.speaker) }, spec.fields?.speaker)) {
      return { status: 422, body: { error: 'That rewrite lost who said the quote, so it was not used. Try again.' } };
    }
    const lint = lintSpec(checked.spec, { brief, corpus: found.corpus || found.digest, leads: new Set() });
    if (!lint.ok) return { status: 422, body: { error: 'That rewrite broke an ES rule, so it was not used. Try again.', issues: lint.errors.map(issue => issue.msg).slice(0, 3) } };
    const same = checked.spec.lines.join('|') === (Array.isArray(spec.lines) ? spec.lines : []).join('|')
      && JSON.stringify(checked.spec.listicle) === JSON.stringify(spec.listicle || null);
    if (same) return { status: 422, body: { error: 'No better version this time. Try a different fix.' } };
    return {
      status: 200,
      body: {
        design: { fields: checked.spec.fields, lines: checked.spec.lines, listicle: checked.spec.listicle, lint: { warnings: lint.warnings.map(({ field, code, msg }) => ({ field, code, msg })) } },
        model,
        costUsd: Number(cost.toFixed(5)),
      },
    };
  } catch (error) {
    if (isBudgetError(error)) return { status: 503, body: { error: "This week's AI budget is used up, so rewrites are paused until it resets.", reason: 'budget' } };
    console.error('es-generate rewrite failed:', error);
    return { status: 502, body: { error: 'The rewrite failed. Try again in a moment.' } };
  }
}

// withAiMode (ai-free-mode): one free-mode store per request; replies carry mode: 'free'.
exports.handler = withAiMode(async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' }, body: '' };

  const auth = await verifyEsUser(event);
  if (!auth.ok) return json(auth.statusCode, { error: auth.error });

  try {
    if (event.httpMethod === 'GET') {
      const notes = [];
      const { tools, toolNames, error } = await discover(notes);
      const connection = connectionInfo(tools, toolNames, error);
      return json(200, {
        ...connection,
        brain: brainName(tools),
        templates: Object.fromEntries(Object.entries(TEMPLATES).map(([type, t]) => [type, t.label])),
        notes,
      });
    }
    if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });

    const body = JSON.parse(event.body || '{}');
    if (body.mode === 'trending') return json(200, await trending());
    if (body.mode === 'photos') {
      const result = await searchPhotos(String(body.query || ''));
      return json(result.status, result.body);
    }
    if (body.mode === 'rewrite') {
      const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      const instruction = String(body.instruction || '');
      const [gate, overHour] = await Promise.all([aiSpendGate(token, { feature: `generate-rewrite-${REWRITES[instruction] ? instruction : 'other'}` }), userOverHourlyLimit(token)]);
      freeModeGate(gate); // ai-free-mode: AI-only, so the reply becomes { mode: 'free', skipped: true }
      if (gate) return json(gate.status, { error: gate.error, reason: gate.reason });
      if (overHour) return json(429, { error: "You've made a lot of designs this hour. Take a short break and try again soon.", reason: 'limit' });
      const rewriteBrief = String(body.brief || '').replace(/<[^>]*>/g, ' ').trim().slice(0, 1500);
      const result = await rewriteDesign({ brief: rewriteBrief, spec: body.spec, instruction, fix: body.fix, token, email: auth.user.email });
      return json(result.status, result.body);
    }
    // Bring it on-brand: images (data URLs) of a design made elsewhere. Same
    // spend gate (weekly, team, switches) and hourly cap as Generate.
    // Creative step 2: the art director's vision pass over the page's renders.
    if (body.mode === 'creative-judge') {
      const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      const gate = await aiSpendGate(token, { feature: 'generate-creative' });
      // ai-free-mode: the judge is skipped; picks and critique come from the page's rule checks.
      if (gate && !freeModeGate(gate)) return json(gate.status, { error: gate.error, reason: gate.reason });
      const sets = Array.isArray(body.sets) ? body.sets : [];
      const sport = String(body.sport || '').slice(0, 20);
      const lessons = await creativeMemory.lessonsFor({ token, sport, archetypes: sets.map(set => String(set?.archetype || '')) });
      const result = await composer.judge({
        brief: String(body.brief || '').slice(0, 1500), sets,
        heuristics: body.heuristics && typeof body.heuristics === 'object' ? body.heuristics : {},
        lessons,
        // gen4: the page's second look after it applied the repairs (once per run).
        recheck: body.recheck === true,
        // gen5: what the run already spent (the director), so the judge keeps the run under its cap.
        spent: Math.max(0, Math.min(1, Number(body.spent) || 0)),
        // gen-final: the brief's people (subject-match check) and the page's one refill round (shorter timeout).
        people: (Array.isArray(body.people) ? body.people : []).slice(0, 8).map(p => String(p || '').slice(0, 60)),
        refill: body.refill === true,
        // gen-angles: the set's other headlines (a judge headline repair never repeats their angle).
        others: (Array.isArray(body.setHeadlines) ? body.setHeadlines : []).slice(0, 12).map(h => String(h || '').slice(0, 120)),
        timeoutMs: body.recheck === true || body.refill === true ? 15000 : 20000,
        track: { email: auth.user.email, token, runId: String(body.runId || '').slice(0, 40) },
      });
      // Learn: the judge's improvements become (or reinforce) lessons, and the
      // lessons that were in the prompt score a hit or a recurrence.
      if (result.source === 'vision') {
        const archetypeOf = Object.fromEntries(sets.map(set => [String(set?.direction || ''), String(set?.archetype || '')]));
        // The judge's repairs are what it would have improved: the learning model reads them as before.
        const forMemory = result.directions.map(d => ({ ...d, critique: { ...d.critique, improvements: [...(d.issues || (d.repairs || []).map(r => r.issue)).map(text => ({ text })), ...(d.critique?.improvements || [])] } }));
        await creativeMemory.learn({ token, signals: creativeMemory.judgeSignals(forMemory, { sport, archetypeOf }), injected: lessons.map(l => l.key) });
      }
      return json(200, { ...result, lessons: lessons.map(({ id, text, kind }) => ({ id, text, kind })) });
    }
    // Creative: the design assistant (one instruction on one design -> a scene patch).
    if (body.mode === 'creative-assist') {
      const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      const [gate, overHour] = await Promise.all([aiSpendGate(token, { feature: 'generate-assistant' }), userOverHourlyLimit(token)]);
      // ai-free-mode: only the free local edits run.
      const free = freeModeGate(gate);
      if (gate && !free) return json(gate.status, { error: gate.error, reason: gate.reason });
      if (overHour && !free) return json(429, { error: "You've made a lot of changes this hour. Take a short break and try again soon.", reason: 'limit' });
      const result = await designAssistant.assist({
        instruction: body.instruction, scene: body.scene, history: body.history, context: body.context && typeof body.context === 'object' ? body.context : {},
        track: { email: auth.user.email, token, runId: String(body.runId || '').slice(0, 40) },
      });
      if (result.status === 200 && result.body.ok) {
        await creativeMemory.learn({ token, signals: [{ type: 'assistant', text: String(body.instruction || ''), archetype: String(body.scene?.archetype || ''), sport: String(body.context?.sport || '') }] });
      }
      return json(result.status, result.body);
    }
    // Creative: learning signals from the page (picks, exports, thumbs, edits, ...). No AI.
    if (body.mode === 'creative-signal') {
      const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      const checked = creativeMemory.normalizeSignal(body.signal);
      if (checked.error) return json(400, { ok: false, error: checked.error });
      // gen4-learning: learn first, so an export's row carries its summary
      // (unchanged / changes / repeats) for the repeat-change trend.
      const learned = await creativeMemory.learn({ token, signals: [checked.signal] });
      const logged = creativeMemory.eventFor(checked.signal, learned.summary);
      if (logged) await directionMemory.recordEvent({ token, email: auth.user.email, event: logged });
      return json(200, { ok: true, observed: learned.observed, ...(learned.summary ? { summary: learned.summary } : {}) });
    }
    // Creative: what the learning model knows (admin view data). gen4-learning:
    // plus the repeat-change trend (admins only: it reads the team's exports).
    if (body.mode === 'creative-lessons') {
      const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      const [lessons, admin] = await Promise.all([creativeMemory.loadLessons({ token }), creativeMemory.isAdmin(token)]);
      return json(200, { ...creativeMemory.adminView(lessons), admin, trend: admin ? await creativeMemory.loadTrend({ token }) : null });
    }
    if (body.mode === 'onbrand') {
      const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      const [gate, overHour] = await Promise.all([aiSpendGate(token, { feature: 'generate-onbrand' }), userOverHourlyLimit(token)]);
      freeModeGate(gate); // ai-free-mode: AI-only (vision), so { mode: 'free', skipped: true }
      if (gate) return json(gate.status, { error: gate.error, reason: gate.reason });
      if (overHour) return json(429, { error: "You've made a lot of designs this hour. Take a short break and try again soon.", reason: 'limit' });
      const result = await onBrand({ images: body.images, note: String(body.note || '').slice(0, 600), token, email: auth.user.email, steer: director.normalizeSteer(body.steer) });
      return json(result.status, result.body);
    }
    // Keep line breaks: a pasted table is only readable row by row.
    const brief = String(body.brief || '').replace(/<[^>]*>/g, ' ').replace(/[^\S\n\t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500);
    if (brief.length < 3) return json(400, { error: 'Write a brief of at least a few words.' });
    const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
    const [gate, overHour] = await Promise.all([aiSpendGate(token, { feature: body.mode === 'creative' ? 'generate-creative' : 'generate' }), userOverHourlyLimit(token)]);
    // ai-free-mode: over a weekly budget the same request runs without AI
    // (rules -> ES template designs; Creative -> the code plan, no director).
    const free = freeModeGate(gate);
    if (gate && !free) return json(gate.status, { error: gate.error, reason: gate.reason });
    if (overHour && !free) {
      return json(429, { error: "You've made a lot of designs this hour. Take a short break and try again soon.", reason: 'limit' });
    }
    // Optional (all backward compatible): an editor steer (the old hook string,
    // or { hook, tone, audience, more, less }).
    const steer = director.normalizeSteer(body.steer);
    // Optional: the Trends story the brief came from (validated and capped;
    // dropped when the brief no longer tells that story).
    const trend = TREND.normalizeTrend(body.trend, brief);
    // A trend knows its league: a brief without a "Sport:" line gets one.
    const runBrief = trend ? TREND.withTrendSport(brief, trend) : brief;
    // Creative: composed designs (the page renders and judges the candidates).
    if (body.mode === 'creative') {
      // gen-edit: "Your copy (used word for word)": { headline, subhead, body }, locked.
      const copyProblem = composer.copyError(body.copy);
      if (copyProblem) return json(400, { error: copyProblem, reason: 'copy-too-long' });
      return json(200, await creative({ brief: runBrief, steer, token, email: auth.user.email, count: body.count, trend, fresh: body.fresh === true, nonce: String(body.nonce || '').slice(0, 64), recent: body.recent, avoid: body.avoid, copy: composer.lockedCopy(body.copy) }));
    }
    // Director-first step 1: the named directions only (no designs yet).
    if (body.mode === 'direct') {
      return json(200, await directions({ brief: runBrief, formats: body.formats, count: body.count, token, email: auth.user.email, steer, trend }));
    }
    return json(200, await generate({
      brief: runBrief, formats: body.formats, count: body.count, avoid: body.avoid, token, email: auth.user.email,
      steer, trend,
      // directions: false = the old single-call path; an array = the editor's
      // picked (maybe edited) directions; anything else = the director decides.
      directions: Array.isArray(body.directions) ? body.directions : body.directions !== false,
    }));
  } catch (error) {
    // Details stay in the server log; the browser gets a plain message.
    console.error('es-generate failed:', error);
    return json(500, { error: 'Generate failed. Try again in a moment.' });
  }
});

// Pure helpers, exported for scripts/test-es-generate.mjs.
exports._test = { intentDeps, briefIntent, generateIntent, creative, onBrand, searchPhotos, classicPhotos, verifiedPhotosFor, IMAGE_SEARCH_CACHE, PHOTO_PICK_CACHE, readBrief: readBriefFor, directorAllowed, directorNote, designsPerDirection, pastPostCard, REWRITES, clock, DIRECTOR_START_BY_MS, TEMPLATES, checkFields, checkSpec, classifyTools, buildArgs, extractJson, draftPlan, chunkWords, keyTerms, mainWord, sportFromUrl, brandHints, parseEsArticles, buildPrompt, parseTableBrief, tableDesign, fakeQuote, squash, repairPrompt, nameCandidates, esCoverage, sceneText, pickPhoto, photoPickParts, photoCandidates, COVERAGE_CACHE, pickProvider, chat, quoteSpeaker, nameSpeaker, speakerName, writerShape };

// ── Reels 2.0: lane B ── ES data for the Reels ideas room and news reels
// (netlify/functions/_reel-ideas.js). Additive: the same functions Generate
// uses, exported as they are; nothing above changes.
exports.esData = { esCoverage, queryEsArticles, research, discover, keyTerms, nameCandidates, isEsUrl };

// ── Design from a brief (brief-design.js) ── Generate's template limits and
// checks, ES coverage and the photo check, for the editor's brief box.
// Additive: the same functions as above, exported as they are.
exports.briefKit = { TEMPLATES, checkFields, extractJson, draftPlan, chunkWords, nameCandidates, keyTerms, esCoverage, sportFromUrl, isEsUrl, clean, proxied, canProxy };
