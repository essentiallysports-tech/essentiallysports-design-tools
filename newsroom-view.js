// AI Studio · Newsroom (newsroom.html): the ES newspaper feed, ranked for each
// ES fan page, with a one-click hand-off to the Social Media editor.
//   - Feed: GET /api/newsroom (admins only; the server checks). The server
//     fetches, cleans and ranks; this page only shows the order it sends and
//     re-sorts for Newest / Most pages. First paint comes from this tab's last
//     copy (sessionStorage), then fresh; it polls every 5 min while visible.
//   - AI: never on load, hover, filter or opening Details. Only the toolbar's
//     "AI editor" button (one POST per page per edition; the server caches it).
//   - "Design this post": stores frameup.newsroomDesign.v1 and opens
//     index.html?nr=<id>#instagram (newsroom-handoff.js runs Design from a
//     brief there with the brief, the verified ES photo and the page colours).
//     "Make options in Generate" reuses the Trends route (frameup.generateTrend.v1).
//   - Caption: newsroom-caption.js (shared with the server).
//   - Facts: the brief and caption print only the story's own words (title,
//     ed.facts, summary, ed.quote) or pick card copy the server marked grounded
//     AND whose numbers all appear in the story. AI angles are labelled ideas
//     and never go into the brief.
//   - Feed text is untrusted: every string goes through esc() in templates,
//     links must be https, colours must be #RRGGBB, photos must come from the
//     ES image hosts.
//   - Publishing is not built: window.NewsroomPublish is a closed seam.
// Pure builders are on window.NewsroomKit (tests: scripts/check-newsroom-ui.mjs).
(() => {
  'use strict';

  const KEYS = Object.freeze({
    data: 'frameup.newsroom.v1', // sessionStorage: the last reply (first paint)
    prefs: 'frameup.newsroomPrefs.v1', // localStorage: page, sort
    design: 'frameup.newsroomDesign.v1', // sessionStorage: the hand-off to the editor
    generate: 'frameup.generateTrend.v1', // sessionStorage: the Trends -> Generate hand-off (TrendsLogic.KEYS.design)
  });
  const POLL_MS = 5 * 60 * 1000;
  const STALE_AFTER_MS = 20 * 60 * 1000;
  const STORED_MAX_MS = 6 * 60 * 60 * 1000;
  const MAX_BRIEF = 1500;
  const DEFAULT_COLOURS = Object.freeze({ accent: '#0A7DFA', base: '#0B1F3A' });
  const PHOTO_HOSTS = new Set(['image-cdn.essentiallysports.com', 'www.essentiallysports.com', 'www.staging.essentiallysports.com']);

  // ── Pure helpers ─────────────────────────────────────────────────────────
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const str = v => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const squash = v => str(v).replace(/\s+/g, ' ').trim();
  const clip = (v, n) => { const s = squash(v); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
  // Only https links are ever made clickable.
  function safeHref(u) {
    try { const url = new URL(str(u)); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; } catch (error) { return ''; }
  }
  const hexOr = (c, fallback) => (/^#[0-9a-f]{6}$/i.test(str(c)) ? str(c).toUpperCase() : fallback);
  const coloursOf = page => ({ accent: hexOr(page?.accent, DEFAULT_COLOURS.accent), base: hexOr(page?.base, DEFAULT_COLOURS.base) });
  // The shared caption kit (newsroom-caption.js, loaded first): one sentence
  // splitter, one fact rule and one caption for the page and the server.
  const Cap = () => window.NewsroomCaption || null;
  const MAX_TAGS = 8;
  const tagsOf = page => (Array.isArray(page?.tags) ? page.tags : []).map(t => str(t).replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}_]/gu, '')).filter(Boolean).slice(0, MAX_TAGS);
  const facts = story => (Array.isArray(story?.ed?.facts) ? story.ed.facts.map(squash).filter(Boolean) : []);
  const quoteOf = story => (story?.ed?.quote && squash(story.ed.quote.text) ? { text: squash(story.ed.quote.text), speaker: squash(story.ed.quote.speaker) } : null);
  const statsOf = story => (Array.isArray(story?.ed?.data?.stats) ? story.ed.data.stats.filter(s => s && squash(s.value)).map(s => ({ value: squash(s.value), label: squash(s.label) })) : []);
  // The fact line: only from a CHECKED story (Cap().factLine: never a teaser,
  // never a sentence cut at "No." or "St."). '' when there is none.
  const leadLine = story => (Cap()?.factLine ? Cap().factLine(story) : '');
  const isWire = story => story?.isEs === false;
  // The link an ES page may share (the ES story's own, or an ES article in its coverage).
  const linkFor = story => safeHref(Cap()?.linkFor ? Cap().linkFor(story) : '');
  const isChecked = story => story?.ed?.checked === true;
  const checkNotes = story => (Array.isArray(story?.ed?.issues) ? story.ed.issues.map(squash).filter(Boolean).slice(0, 4) : []);
  const sensitiveOf = story => { const v = squash(story?.sensitive || story?.ed?.sensitive); return v && v !== 'none' ? v : ''; };

  // An ES photo: its host must be one of the ES image hosts. thumb / design are
  // rebuilt from src (the reply's own copies are not trusted).
  function photoOf(image) {
    if (!image) return null;
    let url;
    try { url = new URL(str(image.src)); } catch (error) { return null; }
    if (url.protocol !== 'https:' || url.username || !PHOTO_HOSTS.has(url.hostname)) return null;
    const src = `${url.origin}${url.pathname}`;
    return {
      src, thumb: `${src}?width=480`,
      design: `/api/es-image-search?image=${encodeURIComponent(`${src}?width=1080`)}`,
      alt: clip(image.alt, 120), credit: clip(image.credit, 80),
      verified: image.verified === true, licensed: image.licensed === true,
      face: image.face && typeof image.face === 'object' ? { ok: image.face.ok === true, faces: Number(image.face.faces) || 0, box: Array.isArray(image.face.box) ? image.face.box.slice(0, 4).map(v => Math.min(1, Math.max(0, Number(v) || 0))) : null } : null,
    };
  }
  const photosOf = story => (Array.isArray(story?.images) ? story.images.map(photoOf).filter(Boolean) : []);
  const verifiedPhotos = story => photosOf(story).filter(p => p.verified);
  // The design photo: verified, one face found.
  const bestPhoto = story => verifiedPhotos(story).find(p => p.face?.ok && p.face.faces === 1) || null;
  const rowPhoto = story => bestPhoto(story) || verifiedPhotos(story)[0] || photosOf(story)[0] || null;

  // The story's own words: the only place card copy may take numbers from.
  function corpusOf(story) {
    const d = story?.ed?.data || {};
    return [
      story?.title, story?.summary, ...facts(story), quoteOf(story)?.text,
      ...statsOf(story).flatMap(s => [s.value, s.label]),
      ...(Array.isArray(d.timeline) ? d.timeline.flatMap(t => [t?.when, t?.what]) : []),
      ...(Array.isArray(d.roles) ? d.roles.flatMap(r => [r?.name, r?.line]) : []),
      ...(Array.isArray(story?.coverage) ? story.coverage.map(c => c?.title) : []),
    ].map(squash).filter(Boolean).join('\n');
  }
  const numbersIn = text => (str(text).match(/\d+(?:[.,:/-]\d+)*%?/g) || []).map(n => n.replace(/[.,]$/, ''));
  // Pick card copy is used only when the server says it is grounded AND every
  // number in it is in the story (a second check here, never trusted blindly).
  function cardCheck(story, pick) {
    const card = pick?.card || {};
    const parts = [card.kicker, card.headline, card.highlight, card.dek].map(squash);
    if (!pick || !parts[1]) return { usable: false, issues: [], empty: true };
    const issues = Array.isArray(pick.issues) ? pick.issues.map(squash).filter(Boolean).slice(0, 4) : [];
    const corpus = corpusOf(story);
    numbersIn(parts.join(' ')).forEach(n => { if (!corpus.includes(n) && !issues.some(i => i.includes(n))) issues.push(`${n} isn’t in the story`); });
    if (parts[2] && !parts[1].toLowerCase().includes(parts[2].toLowerCase())) issues.push('The highlight isn’t in the headline');
    return { usable: pick.grounded === true && !issues.length, issues, empty: false };
  }
  const usableCard = (story, pick) => (cardCheck(story, pick).usable ? pick.card : null);

  const BUCKETS = { STATS: 'Stats', QUOTE: 'Quote', REPORT: 'Report', FEATURE: 'Feature', THROWBACK: 'Throwback', COMPARISON: 'Comparison', UPDATE: 'Update' };
  function bucketOf(story, pick) {
    const b = str(pick?.bucket || story?.bucket).toUpperCase();
    if (BUCKETS[b]) return b;
    if (quoteOf(story)) return 'QUOTE';
    return statsOf(story).length >= 2 ? 'STATS' : 'REPORT';
  }
  const bucketLabel = b => BUCKETS[b] || 'Report';

  const REASONS = {
    page: () => 'Made for this page', tag: () => 'Matches the page tags', sport: () => 'Same sport as the page',
    fresh: () => 'Fresh', outlets: s => (Number(s?.outlets) > 1 ? `${Number(s.outlets)} outlets` : 'Covered by other outlets'),
    heat: () => 'Busy on social', photo: () => 'Verified photo', es: () => 'ES story',
    'dna-hit': () => 'Fits the page’s topic rule',
  };
  // Warnings sit in their own pill, never mixed into the "why it fits" line.
  const WARNINGS = {
    sensitive: () => 'Sensitive: post with care', unchecked: () => 'Facts not checked yet',
    wire: () => 'Not an ES story', 'dna-miss': () => 'Outside the topic rule',
  };
  const reasonText = (codes, story) => [...new Set(Array.isArray(codes) ? codes : [])].filter(c => REASONS[c]).map(c => REASONS[c](story)).join(' · ');
  const warningsOf = (codes, story) => {
    const set = new Set(Array.isArray(codes) ? codes : []);
    if (sensitiveOf(story)) set.add('sensitive');
    if (!isChecked(story)) set.add('unchecked');
    if (isWire(story) && !linkFor(story)) set.add('wire');
    return Object.keys(WARNINGS).filter(c => set.has(c)).map(c => WARNINGS[c](story));
  };

  const compact = n => { const v = Number(n) || 0; if (v >= 1e9) return `${+(v / 1e9).toFixed(1)}B`; if (v >= 1e6) return `${+(v / 1e6).toFixed(1)}M`; if (v >= 1e3) return `${+(v / 1e3).toFixed(1)}K`; return String(Math.round(v)); };
  function ageText(iso, now = Date.now()) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    const m = Math.max(0, Math.round((now - t) / 60000));
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
  }

  // The brief for Design from a brief. Printed lines are verbatim story data
  // or grounded card copy; "(Highlight … in #hex)" and "Photo: …" are
  // directions the brief reader never prints; the ES link carries the facts.
  //   - grounded card copy (server-grounded AND re-checked here) when usable;
  //   - else an ES story: its title, then the checked fact line (if any);
  //   - else another outlet's story: its checked facts (never its headline).
  // Unchecked stories print the title only. Another outlet's link is never
  // put in the brief: only an ES link (the story's own or an ES article in
  // its coverage).
  function briefLines(story, pick) {
    const card = usableCard(story, pick);
    if (card) return { card, lines: [card.kicker, card.headline, card.dek].map(squash).filter(Boolean) };
    if (isWire(story)) return { card: null, lines: (Cap()?.factLines ? Cap().factLines(story) : []).slice(0, 2) };
    return { card: null, lines: [squash(story?.title), leadLine(story)].filter(Boolean) };
  }
  // A story the page can design: grounded card copy, an ES story, or another
  // outlet's story with checked facts. Otherwise the editor writes it.
  const designable = (story, pick) => briefLines(story, pick).lines.length > 0;
  function briefFor(story, pick, page) {
    const { card, lines } = briefLines(story, pick);
    if (!lines.length) return '';
    const quote = quoteOf(story);
    if (quote && isChecked(story) && bucketOf(story, pick) === 'QUOTE' && !lines.some(l => l.includes(quote.text))) lines.push(`"${quote.text}"${quote.speaker ? ` – ${quote.speaker}` : ''}`);
    if (card && squash(card.highlight)) lines.push(`(Highlight ${squash(card.highlight)} in ${coloursOf(page).accent})`);
    if (squash(story?.hero?.name)) lines.push(`Photo: ${squash(story.hero.name)}`);
    const link = linkFor(story);
    if (link) lines.push(link);
    const unique = lines.filter((line, i) => lines.indexOf(line) === i);
    let out = unique.join('\n');
    while (out.length > MAX_BRIEF && unique.length > 1) { unique.splice(1, 1); out = unique.join('\n'); }
    return out.slice(0, MAX_BRIEF);
  }

  // One caption builder for the server and this page: newsroom-caption.js
  // (window.NewsroomCaption), with the page's tags as they came (8 at most
  // there too). opts.lead: a grounded card line to use instead of the title.
  function captionFor(story, page, opts = {}) {
    const shared = Cap()?.captionFor;
    return typeof shared === 'function' ? shared(story, page, opts) : '';
  }
  // The grounded card's headline + dek as an alternative first line, when the
  // card is usable (every number in the story). '' otherwise.
  const cardLead = (story, pick) => { const card = usableCard(story, pick); return card ? [squash(card.headline), squash(card.dek)].filter(Boolean).join(': ') : ''; };

  const sportSlug = story => { const s = squash(story?.sport); return (window.LeagueLogos?.idFor?.(s) || s.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 30); };

  // TrendsLogic.trendContext-compatible: AI fields only in the idea slots
  // (why / hook / titles) that Generate already labels "NOT facts".
  function trendFor(story, pick) {
    const photo = bestPhoto(story);
    const card = usableCard(story, pick);
    const related = (Array.isArray(story?.coverage) ? story.coverage : [])
      .map(c => ({ title: clip(c?.title, 300), url: safeHref(c?.link), source: clip(c?.source, 80) }))
      .filter(c => c.title && c.url).slice(0, 6);
    const out = {
      id: `nr-${str(story?.id)}`, title: clip(story?.title, 300), type: 'news', category: sportSlug(story),
      url: linkFor(story) || safeHref(story?.link), source: clip(story?.source, 80), publishedAt: str(story?.date), coverage: Number(story?.outlets) || 0,
      related,
    };
    if (photo) Object.assign(out, { image: photo.src, imageKind: 'photo', imageCredit: photo.credit });
    if (pick && squash(pick.why)) out.why = clip(pick.why, 400);
    if (pick && squash(pick.angle)) out.hook = clip(pick.angle, 200);
    if (card) out.titles = [clip(card.headline, 140)];
    return out;
  }

  function payloadFor(story, pick, page, now = Date.now()) {
    const photo = bestPhoto(story);
    const colours = coloursOf(page);
    return {
      v: 1, from: 'newsroom', at: now, id: str(story?.id),
      page: { id: str(page?.id), name: clip(page?.name, 120), accent: colours.accent, base: colours.base, tags: tagsOf(page) },
      // The editor uses the accent (pill colour) on the first design only;
      // base rides along for the page swatch but isn't applied to the card.
      brief: briefFor(story, pick, page),
      trend: trendFor(story, pick),
      photo: photo ? { url: photo.design, sourceUrl: photo.src, title: photo.alt, credit: photo.credit, face: { box: photo.face?.box || null }, verified: true } : null,
      palette: colours,
      caption: captionFor(story, page),
    };
  }
  const designUrl = story => `index.html?nr=${encodeURIComponent(str(story?.id))}#instagram`;
  function generateFor(story, pick, page, now = Date.now()) {
    const trend = trendFor(story, pick);
    const brief = briefFor(story, pick, page);
    return { key: KEYS.generate, payload: { trend, brief, from: 'newsroom', at: now }, url: `generate.html?brief=${encodeURIComponent(brief)}&trend=${encodeURIComponent(trend.id)}` };
  }

  // The rows for one page, in the server's order (or Newest / Most pages).
  function entriesFor(data, pageId, sort = 'picks') {
    const byId = new Map((data?.stories || []).map(s => [s.id, s]));
    const picks = new Map(((data?.picks || {})[pageId] || []).map(p => [p.id, p]));
    const list = ((data?.ranked || {})[pageId] || []).filter(r => byId.has(r.id)).map((rank, i) => ({ story: byId.get(rank.id), rank, pick: picks.get(rank.id) || null, i }));
    if (sort === 'new') list.sort((a, b) => (Date.parse(b.story.date) || 0) - (Date.parse(a.story.date) || 0) || a.i - b.i);
    if (sort === 'pages') list.sort((a, b) => (b.story.pages?.length || 0) - (a.story.pages?.length || 0) || a.i - b.i);
    return list;
  }

  // A new reply of the SAME edition keeps the AI picks this tab already has
  // (another server instance may answer without them). Returns the reply.
  function keepAiPicks(reply, previous) {
    if (!reply || !previous || reply.edition !== previous.edition) return reply;
    Object.keys(previous.picks || {}).forEach(pageId => {
      const ai = (previous.picks[pageId] || []).filter(p => p && p.from === 'ai');
      const have = ((reply.picks || {})[pageId] || []).some(p => p && p.from === 'ai');
      if (ai.length && !have) mergeAiPicks(reply, pageId, ai);
    });
    return reply;
  }

  // AI editor picks join the order after the selected API picks.
  function mergeAiPicks(data, pageId, aiPicks) {
    const got = (Array.isArray(aiPicks) ? aiPicks : []).filter(p => p && p.id).map(p => ({ ...p, from: 'ai' }));
    if (!got.length) return data;
    const api = ((data.picks || {})[pageId] || []).filter(p => p.from !== 'ai' && !got.some(g => g.id === p.id));
    data.picks = { ...(data.picks || {}), [pageId]: [...api, ...got] };
    const ranked = (data.ranked || {})[pageId] || [];
    const ids = new Set(got.map(p => p.id));
    const head = ranked.filter(r => r.from === 'pick' && r.selected !== false && !ids.has(r.id));
    const ai = got.map(p => ({ ...(ranked.find(r => r.id === p.id) || { id: p.id, score: Number(p.score) || 0, reasons: [] }), from: 'ai', offRule: false }));
    const rest = ranked.filter(r => !(r.from === 'pick' && r.selected !== false) && !ids.has(r.id));
    data.ranked = { ...(data.ranked || {}), [pageId]: [...head, ...ai, ...rest] };
    return data;
  }

  window.NewsroomKit = Object.freeze({
    KEYS, esc, safeHref, hexOr, coloursOf, tagsOf, photoOf, bestPhoto, corpusOf, numbersIn, cardCheck,
    bucketOf, reasonText, warningsOf, briefFor, designable, captionFor, cardLead, linkFor, trendFor, payloadFor, designUrl, generateFor, entriesFor, mergeAiPicks, keepAiPicks, ageText,
  });

  // Scheduling to ES Social Post is not built (phase 1). The seam is closed.
  window.NewsroomPublish = Object.freeze({ connected: false, schedule() { return Promise.reject(new Error('not-connected')); } });

  // ── The page ─────────────────────────────────────────────────────────────
  const root = document.getElementById('nr-view');
  if (!root) return;
  const svg = paths => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  // Lucide icons (ISC licence).
  const ICON = {
    wand: svg('<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>'),
    external: svg('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
    details: svg('<path d="m6 9 6 6 6-6"/>'),
    copy: svg('<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'),
    link: svg('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
    news: svg('<path d="M15 18h-5"/><path d="M18 14h-8"/><path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2"/><rect width="8" height="4" x="10" y="6" rx="1"/>'),
    sparkles: svg('<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/>'),
    image: svg('<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>'),
    caption: svg('<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/><path d="M7 11h10"/><path d="M7 15h6"/><path d="M7 7h8"/>'),
    layers: svg('<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>'),
    check: svg('<path d="M20 6 9 17l-5-5"/>'),
    shield: svg('<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>'),
    alert: svg('<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>'),
    lock: svg('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    plug: svg('<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>'),
    clock: svg('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
    flame: svg('<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>'),
    trending: svg('<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>'),
    calendar: svg('<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>'),
  };
  const $ = id => document.getElementById(id);
  const els = {
    live: $('nr-live'), updated: $('nr-updated'), stats: $('nr-stats'), pick: $('nr-pick'), page: $('nr-page'), swatch: $('nr-swatch'),
    ai: $('nr-ai'), aiLabel: $('nr-ai-label'), refresh: $('nr-refresh'), filters: $('nr-filters'), search: $('nr-search'),
    chips: $('nr-chips'), source: $('nr-source'), sort: $('nr-sort'), notice: $('nr-notice'), body: $('nr-body'), empty: $('nr-empty'), note: $('nr-note'), announce: $('nr-announce'),
  };
  els.refresh.dataset.tip = 'Refresh the newsroom';
  els.ai.dataset.tip = 'Card ideas for this page’s top stories (one AI call per page)';
  const store = {
    get(key, fallback, area = 'localStorage') { try { const raw = window[area].getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (error) { return fallback; } },
    set(key, value, area = 'localStorage') { try { window[area].setItem(key, JSON.stringify(value)); } catch (error) { /* private mode or full */ } },
  };
  const prefs = Object.assign({ page: '', sort: 'picks' }, store.get(KEYS.prefs, {}));
  if (!['picks', 'new', 'pages'].includes(prefs.sort)) prefs.sort = 'picks';
  const savePrefs = () => store.set(KEYS.prefs, { page: prefs.page, sort: prefs.sort });

  let data = null;
  let state = 'loading'; // loading | ready | not-configured | admin | off | error
  let errorText = '';
  let loading = false;
  let loadedAt = 0;
  let query = '';
  let sport = 'all';
  let photoOnly = false;
  let source = 'all';
  let uid = ''; // the signed-in user this tab's stored copy belongs to
  let entered = false;
  let aiBusy = false;
  const aiLimited = new Map(); // `${page}|${edition}` -> message
  const openKits = new Set();
  let offOpen = false;

  const announce = text => { els.announce.textContent = ''; setTimeout(() => { els.announce.textContent = text; }, 30); };
  let toastRegion = null;
  function toast(text, action) {
    if (!toastRegion) {
      toastRegion = document.querySelector('.es-toast-region') || Object.assign(document.createElement('div'), { className: 'es-toast-region' });
      if (!toastRegion.isConnected) { toastRegion.setAttribute('aria-live', 'polite'); document.body.append(toastRegion); }
    }
    const el = document.createElement('div');
    el.className = `es-toast${action ? ' es-toast--action' : ''}`;
    el.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="es-toast-action" type="button">${esc(action.label)}</button>` : ''}`;
    if (action) el.querySelector('button').addEventListener('click', () => { action.run(); el.remove(); });
    toastRegion.append(el);
    setTimeout(() => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 260); }, action ? 5000 : 3200);
  }
  async function copyText(text, what) {
    try {
      await navigator.clipboard.writeText(text);
      window.FrameUpTrack?.track?.('copy', { tool: 'newsroom', action: what, label: clip(text, 120) });
      return true;
    } catch (error) {
      toast('Couldn’t copy. Select the text and copy it yourself.');
      return false;
    }
  }

  const pages = () => (Array.isArray(data?.pages) ? data.pages : []);
  const pageById = id => pages().find(p => p.id === id) || null;
  const currentPage = () => pageById(prefs.page);
  const storyById = id => (data?.stories || []).find(s => s.id === id) || null;
  const pickFor = (pageId, id) => ((data?.picks || {})[pageId] || []).find(p => p.id === id) || null;
  const countFor = id => ((data?.ranked || {})[id] || []).filter(r => storyById(r.id)).length;
  const editionKey = () => `${prefs.page}|${data?.edition || ''}`;
  const aiDone = () => ((data?.picks || {})[prefs.page] || []).some(p => p.from === 'ai');

  // League tile (league-logos.js); no logo -> the neutral sports tile.
  const league = s => window.LeagueLogos?.logoFor(s) || { id: 'sports', label: s || 'Sports', src: 'assets/league-logos/sports.svg', bg: '#F2F4F7' };
  const leagueTile = (s, cls) => `<span class="td-league ${cls}" style="--league-bg:${esc(hexOr(league(s).bg, '#FFFFFF'))}" aria-hidden="true"><img src="${esc(league(s).src)}" alt="" decoding="async"></span>`;
  const leagueVisual = s => `<div class="trend-visual is-league" role="img" aria-label="${esc(squash(s) || 'Sports')}" style="--league-bg:${esc(hexOr(league(s).bg, '#FFFFFF'))}" data-sport="${esc(squash(s))}"><span class="td-fallback"><img src="${esc(league(s).src)}" alt="" decoding="async"></span></div>`;
  // A photo that fails to load falls back to the league tile (no inline handlers).
  document.addEventListener('error', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !root.contains(img)) return;
    if (img.classList.contains('td-photo')) { const visual = img.closest('.trend-visual'); if (visual) visual.outerHTML = leagueVisual(visual.dataset.sport || ''); }
    else if (img.closest('.nr-photo')) img.closest('.nr-photo').classList.add('is-missing');
  }, true);

  // ── Toolbar ──────────────────────────────────────────────────────────────
  function paintSwatch() {
    const { accent, base } = coloursOf(currentPage());
    els.swatch.style.setProperty('--nr-accent', accent);
    els.swatch.style.setProperty('--nr-base', base);
  }
  function renderPicker() {
    const list = pages().map(p => ({ p, n: countFor(p.id) }));
    const byName = (a, b) => squash(a.p.name).localeCompare(squash(b.p.name));
    const withStories = list.filter(x => x.n).sort((a, b) => b.n - a.n || byName(a, b));
    const none = list.filter(x => !x.n).sort(byName);
    if (!pageById(prefs.page)) prefs.page = (withStories[0] || none[0])?.p.id || '';
    const option = ({ p, n }) => `<option value="${esc(p.id)}"${p.id === prefs.page ? ' selected' : ''}>${esc(clip(p.name, 60))} (${n})</option>`;
    els.page.innerHTML = (withStories.length ? `<optgroup label="With stories">${withStories.map(option).join('')}</optgroup>` : '')
      + (none.length ? `<optgroup label="No stories right now">${none.map(option).join('')}</optgroup>` : '');
    els.page.title = 'The fan page to rank stories for';
    paintSwatch();
  }
  function renderStatus() {
    const edition = Date.parse(data?.edition || data?.fetchedAt || '');
    const age = Number.isFinite(edition) ? Date.now() - edition : 0;
    els.updated.textContent = state === 'ready' ? `Updated ${ageText(data.edition || data.fetchedAt)}` : state === 'loading' ? 'Loading the newsroom…' : 'Newsroom';
    els.live.classList.toggle('is-stale', state === 'ready' && (age > STALE_AFTER_MS || Boolean(data?.stale)));
    if (state !== 'ready') { els.stats.innerHTML = ''; return; }
    const c = data.counts || {};
    const stories = Number(c.stories) || (data.stories || []).length;
    const sources = Number(c.sources) || (data.sources || []).length;
    els.stats.innerHTML = `<span><b>${stories}</b> ${stories === 1 ? 'story' : 'stories'}</span><span><b>${sources}</b> ${sources === 1 ? 'source' : 'sources'}</span>`;
  }
  function renderAiButton() {
    const show = state === 'ready' && countFor(prefs.page) > 0;
    els.ai.hidden = !show;
    if (!show) return;
    const done = aiDone();
    const limited = aiLimited.get(editionKey());
    els.ai.setAttribute('aria-disabled', String(done || aiBusy || Boolean(limited)));
    els.ai.classList.toggle('is-busy', aiBusy);
    els.ai.setAttribute('aria-busy', String(aiBusy));
    els.aiLabel.textContent = aiBusy ? 'Writing…' : done ? 'Done for this edition' : 'AI editor';
    els.ai.dataset.tip = done ? 'The AI editor already wrote card ideas for this page' : limited || 'Card ideas for this page’s top stories (one AI call per page)';
  }

  // ── Filters ──────────────────────────────────────────────────────────────
  const allEntries = () => entriesFor(data, prefs.page, prefs.sort);
  function matches(entry) {
    const s = entry.story;
    if (sport !== 'all' && squash(s.sport) !== sport) return false;
    if (source !== 'all' && squash(s.source) !== source) return false;
    if (photoOnly && !verifiedPhotos(s).length) return false;
    if (!query) return true;
    const hay = [s.title, s.summary, s.source, s.hero?.name, ...(s.cast || []).map(c => c?.name)].map(squash).join(' ').toLowerCase();
    return query.toLowerCase().split(/\s+/).filter(Boolean).every(word => hay.includes(word));
  }
  function renderChips() {
    const list = allEntries();
    const sports = [...new Set(list.map(e => squash(e.story.sport)).filter(Boolean))];
    if (sport !== 'all' && !sports.includes(sport)) sport = 'all';
    const count = n => `<span class="es-chip__count"><span class="es-sr-only">, </span>${n}</span>`;
    const photoCount = list.filter(e => verifiedPhotos(e.story).length).length;
    els.chips.innerHTML = `<button type="button" class="es-chip td-chip" data-sport="all" aria-pressed="${sport === 'all'}"><span>All</span>${count(list.length)}</button>`
      + sports.map(s => `<button type="button" class="es-chip td-chip" data-sport="${esc(s)}" aria-pressed="${sport === s}">${leagueTile(s, 'td-league--chip')}<span>${esc(s)}</span>${count(list.filter(e => squash(e.story.sport) === s).length)}</button>`).join('')
      + `<button type="button" class="es-chip td-chip nr-chip-photo" data-photo aria-pressed="${photoOnly}">${ICON.shield}<span>Verified photo</span>${count(photoCount)}</button>`;
    if (els.source) {
      const sources = [...new Set(list.map(e => squash(e.story.source)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      if (source !== 'all' && !sources.includes(source)) source = 'all';
      els.source.innerHTML = `<option value="all">All sources (${list.length})</option>${sources.map(x => `<option value="${esc(x)}"${x === source ? ' selected' : ''}>${esc(clip(x, 40))} (${list.filter(e => squash(e.story.source) === x).length})</option>`).join('')}`;
      els.source.value = source;
      els.source.hidden = sources.length < 2;
    }
    els.sort.querySelectorAll('[data-sort]').forEach(b => { const on = b.dataset.sort === prefs.sort; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
  }

  // ── Rows ─────────────────────────────────────────────────────────────────
  function visualHtml(story) {
    const photo = rowPhoto(story);
    if (!photo) return leagueVisual(story.sport);
    return `<div class="trend-visual" data-sport="${esc(squash(story.sport))}"><img class="td-photo" src="${esc(photo.thumb)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"${photo.credit ? ` title="${esc(photo.credit)}"` : ''}>${photo.verified ? `<span class="nr-verified-dot" title="Verified photo">${ICON.check}<span class="es-sr-only">Verified photo</span></span>` : ''}</div>`;
  }
  function signalHtml(story) {
    const sig = story.sig;
    if (!sig) return '';
    const heat = Number(sig.heat) || 0;
    const parts = [];
    if (heat >= 80) parts.push(`<span class="td-signal is-hot" title="Heat ${heat} out of 100">${ICON.flame}Hot</span>`);
    else if (sig.trend === 'up' && heat >= 50) parts.push(`<span class="td-signal is-rising" title="Heat ${heat} out of 100, going up">${ICON.trending}Rising</span>`);
    return parts.join('');
  }
  const sep = '<span class="trend-meta__sep" aria-hidden="true">·</span>';
  function metaHtml(story, rank, pick) {
    const bucket = bucketOf(story, pick);
    const age = ageText(story.date);
    const outlets = Number(story.outlets) || 0;
    const reach = Number(story.sig?.i24) || 0;
    const arrow = story.sig?.trend === 'up' ? '▲ ' : story.sig?.trend === 'down' ? '▼ ' : '';
    const selected = rank.from === 'pick' && rank.selected !== false && pick?.selected !== false;
    const from = rank.from === 'ai' ? '<span class="trend-tag nr-tag-ai" title="Picked by the AI editor">AI pick</span>' : selected ? '<span class="trend-tag nr-tag-pick" title="Picked by the ES newspaper editor">Editor’s pick</span>' : rank.from === 'pick' ? '<span class="trend-tag" title="A card idea from the ES newspaper editor, not one of its picks">Desk idea</span>' : '';
    const scoreLabel = rank.from === 'pick' ? ['Pick score', 'The ES newspaper editor’s score for this story on this page, out of 100'] : ['Fit score', 'How well this story fits this page now (fit, freshness, reach, photo), out of 100'];
    return `<div class="trend-meta">${from}<span class="trend-tag" title="Suggested card type">${esc(bucketLabel(bucket))}</span>${signalHtml(story)}<span class="td-source"><span class="td-source__name">${esc(clip(story.source, 60))}</span></span>`
      + (age ? `<span class="td-m">${sep}<time class="td-age" datetime="${esc(story.date)}">${esc(age)}</time></span>` : '')
      + (outlets > 1 ? `<span class="td-m td-sources">${sep}<span title="Covered by ${outlets} outlets">${outlets} outlets</span></span>` : '')
      + (reach ? `<span class="td-m">${sep}<span title="${esc(compact(reach))} social interactions in 24 hours">${arrow}${esc(compact(reach))}</span></span>` : '')
      + `<span class="td-m">${sep}<span class="nr-score" title="${esc(scoreLabel[1])}">${esc(scoreLabel[0])} ${Math.max(0, Math.min(100, Math.round(Number(rank.score) || 0)))}</span></span></div>`;
  }
  function row(entry, index) {
    const { story, rank, pick } = entry;
    const id = story.id;
    const open = openKits.has(id);
    const link = safeHref(story.link);
    const why = reasonText(rank.reasons, story);
    const warnings = warningsOf(rank.reasons, story);
    const angle = squash(pick?.angle);
    const canDesign = designable(story, pick);
    return `<article class="trend-row nr-row${open ? ' has-kit' : ''}" style="--i:${index}" data-id="${esc(id)}" aria-labelledby="nt-${esc(id)}">
      ${visualHtml(story)}
      <div class="trend-body">
        <h3 class="trend-title" id="nt-${esc(id)}">${esc(story.title)}</h3>
        ${metaHtml(story, rank, pick)}
        ${why ? `<p class="td-why-now"><span class="es-sr-only">Why it fits: </span>${esc(why)}</p>` : ''}
        ${warnings.length ? `<p class="nr-warns"><span class="es-sr-only">Check first: </span>${warnings.map(w => `<span class="nr-warn-pill">${ICON.alert}${esc(w)}</span>`).join('')}</p>` : ''}
        ${angle ? `<p class="nr-angle"><span class="nr-angle__label">Angle (AI idea)</span><span class="nr-angle__text">${esc(clip(angle, 240))}</span></p>` : ''}
      </div>
      <div class="trend-actions">
        ${canDesign ? `<button class="es-btn es-btn--sm td-design nr-design" type="button" data-design>${ICON.wand}<span>Design this post</span></button>`
    : `<button class="es-btn es-btn--sm td-design nr-design" type="button" aria-disabled="true" data-tip="Another outlet’s story with no checked facts. Run the AI editor for card copy, or write it yourself." aria-describedby="nw-${esc(id)}">${ICON.wand}<span>Design this post</span></button><span class="es-sr-only" id="nw-${esc(id)}">Not available: another outlet’s story with no checked facts.</span>`}
        <div class="td-acts" role="group" aria-label="More for this story">
          <button class="td-act td-kit-btn" type="button" data-kit aria-expanded="${open}" aria-controls="nk-${esc(id)}">${ICON.details}<span class="td-act__label">Details</span></button>
          ${link ? `<a class="td-act" href="${esc(link)}" target="_blank" rel="noopener noreferrer" data-open>${ICON.external}<span class="td-act__label">Open story</span><span class="es-sr-only"> (opens in a new tab)</span></a>`
    : '<button class="td-act" type="button" aria-disabled="true" data-tip="No safe link for this story">' + ICON.external + '<span class="td-act__label">Open story</span><span class="es-sr-only">: no safe link for this story</span></button>'}
        </div>
      </div>
      <div class="td-kit nr-kit" id="nk-${esc(id)}" role="region" aria-label="Details: ${esc(clip(story.title, 80))}"${open ? '' : ' hidden'}>${open ? kitHtml(entry) : ''}</div>
    </article>`;
  }

  // ── Details ──────────────────────────────────────────────────────────────
  const label = (icon, text, id) => `<h4 class="td-kit__label" id="${esc(id)}">${icon}${esc(text)}</h4>`;
  function storySection(story) {
    const id = `ks-${story.id}`;
    const list = facts(story);
    const quote = quoteOf(story);
    const stats = statsOf(story).slice(0, 4);
    const unchecked = !isChecked(story);
    const sensitive = sensitiveOf(story);
    const notes = checkNotes(story);
    const badge = unchecked ? '<span class="td-kit__state">Facts not checked yet</span>'
      : notes.length ? `<span class="td-kit__state nr-note">Checked, ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}</span>` : '<span class="td-kit__state nr-ok">Facts checked</span>';
    return `<section class="td-kit__sec nr-sec" aria-labelledby="${esc(id)}">
      <div class="td-kit__head">${label(ICON.news, 'The story', id)}${badge}</div>
      ${notes.length ? `<ul class="nr-notes" aria-label="Fact-check notes">${notes.map(n => `<li>${ICON.alert}<span>${esc(clip(n, 200))}</span></li>`).join('')}</ul>` : ''}
      ${isWire(story) ? `<p class="td-kit__meta nr-warn">From ${esc(clip(story.source, 60) || 'another outlet')}, not ES.${linkFor(story) ? ' The ES article in its coverage is the link to share.' : ' There’s no ES link to share, and its headline isn’t used on the card.'}</p>` : ''}
      ${squash(story.summary) ? `<p class="td-kit__why">${esc(clip(story.summary, 600))}</p>` : ''}
      ${list.length ? `<ul class="nr-facts">${list.slice(0, 5).map(f => `<li>${esc(clip(f, 300))}</li>`).join('')}</ul>` : ''}
      ${quote ? `<blockquote class="nr-quote"><p>“${esc(clip(quote.text, 300))}”</p>${quote.speaker ? `<footer>${esc(clip(quote.speaker, 80))}</footer>` : ''}</blockquote>` : ''}
      ${stats.length ? `<dl class="nr-stats">${stats.map(s => `<div><dt>${esc(clip(s.label, 40))}</dt><dd>${esc(clip(s.value, 16))}</dd></div>`).join('')}</dl>` : ''}
      ${sensitive ? `<p class="td-kit__meta nr-warn">${sensitive === 'possible' ? 'This may be a sensitive story (injury, legal or loss).' : 'Sensitive story.'} Keep the copy factual and respectful.</p>` : ''}
    </section>`;
  }
  function coverageSection(story) {
    const id = `kc-${story.id}`;
    const list = (Array.isArray(story.coverage) ? story.coverage : []).filter(c => c && squash(c.title)).slice(0, 8);
    const item = c => {
      const href = safeHref(c.link);
      const social = c.social && Number(c.social.upvotes) ? `<span class="nr-cov__meta">${esc(compact(c.social.upvotes))} upvotes · ${esc(compact(c.social.comments))} comments</span>` : '';
      const body = `<span class="nr-cov__title">${esc(clip(c.title, 200))}</span><span class="nr-cov__meta">${esc(clip(c.source, 60))}${c.date ? ` · ${esc(ageText(c.date))}` : ''}</span>${social}`;
      return `<li>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${body}<span class="es-sr-only"> (opens in a new tab)</span></a>` : `<span class="nr-cov__plain">${body}</span>`}</li>`;
    };
    return `<section class="td-kit__sec nr-sec" aria-labelledby="${esc(id)}">
      <div class="td-kit__head">${label(ICON.layers, 'Coverage', id)}<span class="td-kit__state">${list.length ? `${list.length} ${list.length === 1 ? 'link' : 'links'}` : ''}</span></div>
      ${list.length ? `<ul class="nr-cov">${list.map(item).join('')}</ul>` : '<p class="td-kit__empty">No other outlets yet.</p>'}
    </section>`;
  }
  function cardSection(story, pick) {
    const id = `kd-${story.id}`;
    const check = cardCheck(story, pick);
    const card = pick?.card || {};
    const bucket = bucketLabel(bucketOf(story, pick));
    const hook = squash(pick?.hook).replace(/_/g, ' ').toLowerCase();
    const head = `<div class="td-kit__head">${label(ICON.sparkles, 'Card idea', id)}${pick && !check.empty ? '<span class="ais-badge" title="Written by AI">AI</span>' : ''}</div>`;
    const kind = `<p class="td-kit__row nr-kind"><span class="trend-tag">${esc(bucket)}</span>${hook ? `<span class="td-kit__meta">Hook: ${esc(hook)}</span>` : ''}</p>`;
    let copy;
    if (check.empty) {
      const uses = isWire(story) ? (designable(story, pick) ? 'The design uses the story’s checked facts, not the other outlet’s headline.' : 'There’s nothing checked to design from yet.') : 'The design uses the story’s own headline and first checked fact.';
      copy = `<p class="td-kit__empty">${pick ? 'No card copy for this one.' : 'No card idea yet.'} ${uses}${!pick && !aiDone() ? ' The AI editor can write ideas for this page.' : ''}</p>`;
    } else {
      const state = check.usable
        ? '<p class="nr-ground is-ok">' + ICON.check + '<span>Every number is in the story. Used in the design.</span></p>'
        : `<p class="nr-ground is-off">${ICON.alert}<span>Not used: ${esc(check.issues[0] || 'not checked against the story')}. ${isWire(story) ? 'The design uses the story’s checked facts.' : 'The design uses the story’s own words.'}</span></p>`;
      copy = `<div class="nr-card${check.usable ? '' : ' is-off'}">${squash(card.kicker) ? `<p class="nr-card__kicker">${esc(clip(card.kicker, 40))}</p>` : ''}<p class="nr-card__headline">${esc(clip(card.headline, 80))}</p>${squash(card.dek) ? `<p class="nr-card__dek">${esc(clip(card.dek, 200))}</p>` : ''}</div>${state}`;
    }
    const idea = pick && (squash(pick.angle) || squash(pick.why))
      ? `<dl class="nr-ideas">${squash(pick.angle) ? `<div><dt>Angle (AI idea)</dt><dd>${esc(clip(pick.angle, 300))}</dd></div>` : ''}${squash(pick.why) ? `<div><dt>Why (AI idea)</dt><dd>${esc(clip(pick.why, 300))}</dd></div>` : ''}</dl>` : '';
    return `<section class="td-kit__sec nr-sec" aria-labelledby="${esc(id)}">${head}${kind}${copy}${idea}</section>`;
  }
  function photoSection(story) {
    const id = `kp-${story.id}`;
    const list = verifiedPhotos(story).slice(0, 4);
    const best = bestPhoto(story);
    return `<section class="td-kit__sec nr-sec" aria-labelledby="${esc(id)}">
      <div class="td-kit__head">${label(ICON.image, 'Verified photos', id)}</div>
      ${list.length ? `<ul class="nr-photos">${list.map(p => `<li class="nr-photo${p === best ? ' is-best' : ''}"><img src="${esc(p.thumb)}" alt="${esc(p.alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer"><span class="nr-photo__badge">${ICON.check}Verified</span>${p.credit ? `<span class="nr-photo__credit">${esc(p.credit)}</span>` : ''}</li>`).join('')}</ul>
        <p class="td-kit__meta">${best ? 'The first one goes into the design.' : 'None shows exactly one face, so the editor picks a photo.'}</p>`
    : '<p class="td-kit__empty">No verified photo. The editor picks one from the ES photo library.</p>'}
    </section>`;
  }
  function captionSection(story, page, pick) {
    const id = `kt-${story.id}`;
    const caption = captionFor(story, page);
    const lead = cardLead(story, pick);
    const alt = lead ? captionFor(story, page, { lead }) : '';
    const link = linkFor(story);
    const copyLink = link
      ? `<button class="es-btn es-btn--sm es-btn--tertiary" type="button" data-copy-link>${ICON.link}Copy story link</button>`
      : `<button class="es-btn es-btn--sm es-btn--tertiary" type="button" disabled>${ICON.link}${isWire(story) ? 'Not an ES story: no ES link to share' : 'No ES link to share'}</button>`;
    return `<section class="td-kit__sec nr-sec nr-sec--caption" aria-labelledby="${esc(id)}">
      <div class="td-kit__head">${label(ICON.caption, 'Caption', id)}</div>
      ${caption ? `<p class="nr-caption">${esc(caption)}</p>` : `<p class="td-kit__empty">No caption from this story: it’s another outlet’s story and its facts aren’t checked. Write the caption yourself.</p>`}
      ${alt && alt !== caption ? `<p class="td-kit__meta">Or lead with the card line:</p><p class="nr-caption nr-caption--alt">${esc(alt)}</p>` : ''}
      <div class="nr-caption__acts">
        ${caption ? `<button class="es-btn es-btn--sm" type="button" data-copy-caption>${ICON.copy}Copy caption</button>` : ''}
        ${alt && alt !== caption ? `<button class="es-btn es-btn--sm es-btn--secondary" type="button" data-copy-caption-alt>${ICON.copy}Copy with card line</button>` : ''}
        ${copyLink}
      </div>
      <p class="td-kit__meta">${link ? 'Post the story link as the first comment. ' : ''}Download the card from the editor’s Export once you design it.</p>
    </section>`;
  }
  function kitHtml(entry) {
    const { story, pick } = entry;
    const page = currentPage();
    return `<div class="nr-kit__grid">
        <div class="nr-kit__col">${storySection(story)}${coverageSection(story)}</div>
        <div class="nr-kit__col">${cardSection(story, pick)}${photoSection(story)}${captionSection(story, page, pick)}</div>
      </div>
      <div class="td-kit__foot nr-kit__foot">
        <div class="nr-schedule"><button class="es-btn es-btn--sm" type="button" disabled aria-describedby="ns-${esc(story.id)}">${ICON.calendar}Schedule post</button><p class="td-kit__meta" id="ns-${esc(story.id)}">The owner must connect ES Social Post first.</p></div>
        ${designable(story, pick) ? `<button class="es-btn es-btn--sm es-btn--tertiary" type="button" data-generate>${ICON.sparkles}Make options in Generate</button>` : ''}
      </div>`;
  }

  function toggleKit(id, open = !openKits.has(id), { focus = false } = {}) {
    const entry = allEntries().find(e => e.story.id === id);
    if (!entry) return;
    if (open) openKits.add(id); else openKits.delete(id);
    const rowEl = els.body.querySelector(`.trend-row[data-id="${CSS.escape(id)}"]`);
    if (!rowEl) return;
    const box = rowEl.querySelector('.td-kit');
    rowEl.classList.toggle('has-kit', open);
    rowEl.querySelector('[data-kit]')?.setAttribute('aria-expanded', String(open));
    box.hidden = !open;
    box.innerHTML = open ? kitHtml(entry) : '';
    if (open && focus) box.querySelector('a, button:not([disabled])')?.focus();
  }

  // ── States ───────────────────────────────────────────────────────────────
  function skeleton(n) {
    const sk = (style, cls = '') => `<span class="td-sk es-skeleton${cls}" style="${style}"></span>`;
    return `<div class="trends-list" aria-hidden="true">${Array.from({ length: n }, () => `<div class="trend-row is-skeleton">${sk('', ' trend-visual')}<div class="trend-body">${sk('width:min(520px,100%);height:20px')}${sk('width:min(280px,70%);height:16px')}</div></div>`).join('')}</div><p class="es-sr-only" role="status">Loading the newsroom</p>`;
  }
  function stateHtml(kind) {
    const copy = {
      'not-configured': [ICON.plug, 'Newsroom isn’t connected yet', 'The ES newspaper feed isn’t set up for FrameUp. Once it is, the stories show here for every fan page.', '<p class="td-kit__meta nr-diag-hint">Admins: <button class="es-btn es-btn--sm es-btn--tertiary" type="button" data-diag>Check the setup</button> shows which settings it looked for (names only, never values).</p><pre class="nr-diag" id="nr-diag" hidden></pre>'],
      admin: [ICON.lock, 'Newsroom is for admins for now.', 'Ask a FrameUp admin if you need it.', '<a class="es-btn es-btn--sm" href="generate.html?view=trends">Open Trends</a>'],
      off: [ICON.clock, 'Newsroom is switched off for now', 'Try again later.', ''],
    }[kind];
    if (!copy) return '';
    // copy[3] is static markup written here (no feed text).
    return `<div class="es-empty nr-state" data-nr-state="${esc(kind)}"><span class="nr-state__icon">${copy[0]}</span><p class="es-empty__title">${esc(copy[1])}</p><p class="es-empty__copy">${esc(copy[2])}</p>${copy[3] ? `<div class="trends-empty__actions">${copy[3]}</div>` : ''}</div>`;
  }
  function setEmpty(kind) {
    if (!kind) { els.empty.hidden = true; els.empty.innerHTML = ''; return; }
    const page = currentPage();
    const copy = kind === 'filtered'
      ? ['No stories match', 'Try another word, or clear the filters.', '<button class="es-btn es-btn--sm" type="button" data-clear>Clear filters</button>']
      : [`No stories for ${esc(clip(page?.name || 'this page', 60))} in the last ${Number(data?.windowHours) || 36} hours`, 'New stories land through the day. Pick another page, or refresh in a few minutes.', '<button class="es-btn es-btn--sm" type="button" data-refresh>Refresh</button>'];
    els.empty.innerHTML = `<p class="es-empty__title">${copy[0]}</p><p class="es-empty__copy">${copy[1]}</p><div class="trends-empty__actions">${copy[2]}</div>`;
    els.empty.hidden = false;
  }
  function setNotice(text) {
    els.notice.hidden = !text;
    els.notice.innerHTML = text ? `<span>${esc(text)}</span>` : '';
  }

  function render() {
    root.dataset.state = state;
    renderStatus();
    const ready = state === 'ready';
    els.pick.hidden = !ready;
    els.filters.hidden = !ready;
    els.live.hidden = !ready && state !== 'loading';
    els.refresh.hidden = state === 'admin' || state === 'off' || state === 'error' || state === 'not-configured';
    els.note.hidden = !ready;
    renderAiButton();
    if (state === 'loading') { els.body.innerHTML = skeleton(4); setEmpty(null); return; }
    if (state === 'error') {
      setEmpty(null);
      els.body.innerHTML = `<div class="es-error-state" role="alert"><span class="es-error-state__icon">${ICON.alert}</span><p class="es-error-state__title">The newsroom couldn’t load</p><p class="es-error-state__copy">${esc(errorText || 'The ES newspaper feed didn’t answer. Try again in a minute.')}</p><button class="es-btn es-btn--sm" type="button" data-refresh>Try again</button></div>`;
      return;
    }
    if (!ready) { setEmpty(null); els.body.innerHTML = stateHtml(state); return; }
    renderPicker();
    renderChips();
    renderAiButton();
    const page = currentPage();
    const every = allEntries();
    const all = every.filter(e => !e.rank.offRule);
    const off = every.filter(e => e.rank.offRule);
    const shown = all.filter(matches);
    const offShown = off.filter(matches);
    const tags = tagsOf(page).map(t => `#${t}`).join(' ');
    const dna = squash(page?.dna);
    const head = page ? `<div class="trends-group__head nr-head">
        <h2 id="nr-group"><span class="nr-swatch nr-swatch--head" style="--nr-accent:${esc(coloursOf(page).accent)};--nr-base:${esc(coloursOf(page).base)}" aria-hidden="true"><span class="nr-swatch__base"></span></span><span class="nr-head__name">${esc(clip(page.name, 80))}</span> <span class="td-count">${all.length}</span></h2>
        <p class="trends-group__sub">${prefs.sort === 'new' ? 'Newest first' : prefs.sort === 'pages' ? 'Stories that suit the most pages first' : 'Ranked for this page by fit, freshness, reach and photos'}${tags ? ` · ${esc(tags)}` : ''}</p>
        ${dna ? `<p class="trends-group__sub nr-dna"><span class="nr-dna__label">Topic rule</span> ${esc(clip(dna, 200))}</p>` : ''}
      </div>` : '';
    // Stories the API put on this page that miss its topic rule: a collapsed
    // group under the ranking, never mixed into it.
    const offHtml = offShown.length ? `<details class="nr-off"${offOpen ? ' open' : ''}><summary class="nr-off__sum">${ICON.details}<span>Doesn’t fit the topic rule</span><span class="td-count">${offShown.length}</span></summary><p class="trends-group__sub">The feed put these on this page, but they miss its topic rule.</p><div class="trends-list">${offShown.map((e, i) => row(e, shown.length + i)).join('')}</div></details>` : '';
    els.body.innerHTML = every.length ? `<section class="trends-group nr-group" aria-labelledby="nr-group">${head}<div class="trends-list${entered ? '' : ' is-entering'}">${shown.map(row).join('')}</div>${offHtml}</section>` : (page ? `<section class="trends-group nr-group" aria-labelledby="nr-group">${head}</section>` : '');
    els.body.querySelector('.nr-off')?.addEventListener('toggle', event => { offOpen = event.currentTarget.open; });
    els.filters.hidden = !every.length;
    setEmpty(!every.length ? 'page' : !shown.length && !offShown.length ? 'filtered' : null);
    entered = true;
  }

  // ── Data ─────────────────────────────────────────────────────────────────
  function revealAdmin() {
    // The server checked is_es_designer_admin (the dashboard's own check), so
    // the admin-only links can show on this page too.
    document.querySelectorAll('.navbar [data-admin-only]').forEach(el => { el.hidden = false; el.setAttribute('aria-hidden', 'false'); });
    document.querySelectorAll('[data-shell-admin]').forEach(el => { el.hidden = false; });
  }
  // This tab's stored copy is the admin feed: it is kept per user and dropped
  // on any 401 / 403 / switched-off / not-connected reply.
  const forgetStored = () => { try { sessionStorage.removeItem(KEYS.data); sessionStorage.removeItem(KEYS.design); } catch (error) { /* storage blocked */ } };
  // The signed-in user's id: ESAuth's session (at most 1.5 s), else the saved
  // Supabase session in this browser. '' when nobody is signed in.
  function savedUserId() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!/^sb-[\w-]+-auth-token$/.test(key || '')) continue;
        const id = str(JSON.parse(localStorage.getItem(key) || 'null')?.user?.id);
        if (id) return id;
      }
    } catch (error) { /* storage blocked */ }
    return '';
  }
  async function whoAmI() {
    try {
      const session = await Promise.race([window.ESAuth?.getSession?.() ?? null, new Promise(resolve => setTimeout(() => resolve(null), 1500))]);
      return str(session?.user?.id) || savedUserId();
    } catch (error) { return savedUserId(); }
  }
  function accept(reply, { fromStore = false } = {}) {
    // Same edition: keep the AI picks this tab already has (another server
    // instance may answer without them).
    data = keepAiPicks(reply, data);
    state = 'ready';
    if (!fromStore) { loadedAt = Date.now(); if (uid) store.set(KEYS.data, { at: loadedAt, uid, reply: data }, 'sessionStorage'); revealAdmin(); }
    setNotice(data.stale ? 'The feed didn’t answer, so this is the last copy. It refreshes by itself.' : '');
    render();
  }
  function closed(next) { data = null; state = next; forgetStored(); setNotice(''); render(); }
  async function load({ fresh = false } = {}) {
    if (loading) return;
    loading = true;
    els.refresh.classList.add('is-spinning');
    els.refresh.setAttribute('aria-busy', 'true');
    try {
      uid = await whoAmI();
      const doFetch = window.ESAuth?.fetchWithAuth || fetch;
      // no-store: a reload or a 409 retry never gets a browser-cached older edition.
      const response = await doFetch(`/api/newsroom${fresh ? '?fresh=1' : ''}`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
      const reply = await response.json().catch(() => ({}));
      if (response.ok && reply.ok && reply.configured === false) { if (reply.admin === true) revealAdmin(); closed('not-configured'); return; }
      if (response.ok && reply.ok && Array.isArray(reply.stories)) { accept(reply); return; }
      if (response.status === 403 && reply.reason === 'admin-only') { closed('admin'); return; }
      if (response.status === 404 && reply.reason === 'off') { closed('off'); return; }
      if (response.status === 401) forgetStored();
      throw Object.assign(new Error(squash(reply.error) || 'The ES newspaper feed didn’t answer. Try again in a minute.'), { status: response.status });
    } catch (error) {
      if (data && state === 'ready' && error.status !== 401) { setNotice('Couldn’t refresh just now. Showing the last copy.'); render(); }
      else { data = null; state = 'error'; errorText = error.status === 401 ? 'Your sign-in ended. Sign in again, then reload.' : clip(error.message, 200); render(); }
    } finally {
      loading = false;
      els.refresh.classList.remove('is-spinning');
      els.refresh.removeAttribute('aria-busy');
    }
  }

  // Admins, not connected: GET /api/newsroom?diag=1 (env var NAMES, the
  // form, the feed host and the last fetch's status; never a value).
  async function showDiag() {
    const box = document.getElementById('nr-diag');
    if (!box) return;
    box.hidden = false;
    box.textContent = 'Checking…';
    try {
      const doFetch = window.ESAuth?.fetchWithAuth || fetch;
      const response = await doFetch('/api/newsroom?diag=1', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      const reply = await response.json().catch(() => ({}));
      box.textContent = reply?.diag ? JSON.stringify(reply.diag, null, 2) : (squash(reply?.error) || 'The check didn’t answer.');
    } catch (error) {
      box.textContent = 'The check didn’t answer. Try again.';
    }
  }

  // ── AI editor (explicit click only) ──────────────────────────────────────
  async function runAiEditor() {
    if (aiBusy || aiDone() || aiLimited.get(editionKey()) || !data) return;
    const page = prefs.page;
    const edition = data.edition;
    aiBusy = true;
    renderAiButton();
    announce('The AI editor is writing card ideas for this page.');
    try {
      const doFetch = window.ESAuth?.fetchWithAuth || fetch;
      const response = await doFetch('/api/newsroom', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ mode: 'editor', page, edition }) });
      const reply = await response.json().catch(() => ({}));
      if (response.status === 409) { toast('The feed has a new edition. Loading it now.'); aiBusy = false; await load({ fresh: true }); return; }
      if (response.ok && reply.ok && reply.ai === true && Array.isArray(reply.picks)) {
        if (data.edition === edition) {
          mergeAiPicks(data, page, reply.picks);
          if (uid) store.set(KEYS.data, { at: loadedAt || Date.now(), uid, reply: data }, 'sessionStorage');
        }
        const n = reply.picks.length;
        toast(n ? `The AI editor wrote card ideas for ${n} ${n === 1 ? 'story' : 'stories'}.` : 'The AI editor had nothing to add for this page.');
        return;
      }
      if (response.ok && reply.ok && reply.ai === false) {
        const message = squash(reply.message) || 'The AI editor isn’t available right now.';
        aiLimited.set(`${page}|${edition}`, message);
        toast(message);
        return;
      }
      toast(squash(reply.error) || 'The AI editor couldn’t answer. Try again.');
    } catch (error) {
      toast('The AI editor couldn’t answer. Try again.');
    } finally {
      aiBusy = false;
      if (state === 'ready') render();
    }
  }

  // ── Hand-offs ────────────────────────────────────────────────────────────
  function entryOf(el) {
    const id = el.closest('.trend-row')?.dataset.id;
    return id ? allEntries().find(e => e.story.id === id) || null : null;
  }
  function designPost(entry) {
    const page = currentPage();
    const payload = payloadFor(entry.story, entry.pick, page);
    store.set(KEYS.design, payload, 'sessionStorage');
    window.FrameUpTrack?.track?.('open', { tool: 'newsroom', action: 'design-post', label: clip(entry.story.title, 120), meta: { page: str(page?.id), bucket: bucketOf(entry.story, entry.pick), photo: Boolean(payload.photo) } });
    window.location.assign(designUrl(entry.story));
  }
  function openGenerate(entry) {
    const h = generateFor(entry.story, entry.pick, currentPage());
    store.set(h.key, h.payload, 'sessionStorage');
    window.FrameUpTrack?.track?.('open', { tool: 'newsroom', action: 'generate', label: clip(entry.story.title, 120) });
    window.location.assign(h.url);
  }

  // ── Events ───────────────────────────────────────────────────────────────
  root.addEventListener('click', async event => {
    const t = event.target;
    if (!(t instanceof Element)) return;
    const disabled = t.closest('[aria-disabled="true"]');
    if (disabled && root.contains(disabled)) { event.preventDefault(); return; }
    if (t.closest('[data-refresh]') || t.closest('#nr-refresh')) { load({ fresh: true }); return; }
    if (t.closest('#nr-ai')) { runAiEditor(); return; }
    if (t.closest('[data-diag]')) { showDiag(); return; }
    const chip = t.closest('[data-sport]');
    if (chip && els.chips.contains(chip)) { sport = chip.dataset.sport; render(); els.chips.querySelector(`[data-sport="${CSS.escape(sport)}"]`)?.focus(); return; }
    if (t.closest('[data-photo]')) { photoOnly = !photoOnly; render(); els.chips.querySelector('[data-photo]')?.focus(); return; }
    const sortBtn = t.closest('[data-sort]');
    if (sortBtn) { prefs.sort = sortBtn.dataset.sort; savePrefs(); render(); els.sort.querySelector(`[data-sort="${CSS.escape(prefs.sort)}"]`)?.focus(); return; }
    if (t.closest('[data-clear]')) { query = ''; els.search.value = ''; sport = 'all'; source = 'all'; photoOnly = false; render(); return; }
    const entry = entryOf(t);
    if (!entry) return;
    if (t.closest('[data-kit]')) { toggleKit(entry.story.id, undefined, { focus: false }); return; }
    if (t.closest('[data-design]')) { if (designable(entry.story, entry.pick)) designPost(entry); return; }
    if (t.closest('[data-generate]')) { if (designable(entry.story, entry.pick)) openGenerate(entry); return; }
    const btn = t.closest('[data-copy-caption], [data-copy-caption-alt], [data-copy-link]');
    if (btn) {
      const isCaption = !btn.matches('[data-copy-link]');
      const lead = btn.matches('[data-copy-caption-alt]') ? cardLead(entry.story, entry.pick) : '';
      const text = isCaption ? captionFor(entry.story, currentPage(), lead ? { lead } : {}) : linkFor(entry.story);
      if (text && await copyText(text, isCaption ? 'caption' : 'story-link')) toast(isCaption ? 'Caption copied' : 'Story link copied. Post it as the first comment.');
    }
  });
  els.source?.addEventListener('change', () => { source = els.source.value || 'all'; render(); els.source.focus(); });
  els.page.addEventListener('change', () => { prefs.page = els.page.value; savePrefs(); sport = 'all'; source = 'all'; openKits.clear(); entered = false; render(); announce(`Showing stories for ${squash(currentPage()?.name)}`); });
  let searchTimer = 0;
  els.search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { query = squash(els.search.value); render(); }, 120); });
  els.sort.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const list = [...els.sort.querySelectorAll('[data-sort]')];
    const i = list.findIndex(b => b.dataset.sort === prefs.sort);
    const next = list[(i + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1) + list.length) % list.length];
    event.preventDefault();
    next.click();
  });

  // Poll while the tab is visible; catch up when it comes back.
  setInterval(() => { if (document.visibilityState === 'visible' && state !== 'admin' && state !== 'not-configured') load(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && loadedAt && Date.now() - loadedAt > POLL_MS) load(); });
  // Keep "Updated 3m ago" honest between polls.
  setInterval(() => { if (state === 'ready') renderStatus(); }, 60 * 1000);

  // First paint: this tab's last copy, only after sign-in is confirmed and
  // only when it was saved for the same user; then fresh from the server
  // (which re-checks admin).
  async function paintStored() {
    const stored = store.get(KEYS.data, null, 'sessionStorage');
    if (!stored?.reply || !Array.isArray(stored.reply.stories)) return;
    const me = await whoAmI();
    if (!me || stored.uid !== me || Date.now() - (Number(stored.at) || 0) >= STORED_MAX_MS) { forgetStored(); return; }
    uid = me;
    if (state === 'loading' && !data) accept(stored.reply, { fromStore: true });
  }
  render();
  const start = async () => { await paintStored(); load(); };
  if (document.documentElement.style.visibility === 'hidden') window.addEventListener('es:auth-ready', start, { once: true });
  else start();
})();
