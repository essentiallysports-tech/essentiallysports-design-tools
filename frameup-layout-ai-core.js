/*
 * FrameUp Layout AI, the shared core (browser + server).
 *
 * A NEW Social layout, designed for the brief's own data (a 3-stat
 * comparison, a 6-step timeline, a quote plus a stat, a ranked list with
 * values and photos, a schedule, a before/after...), drawn by frameup-compose.js
 * and held to the ES rules. This file owns everything both halves need:
 *
 *   dataFrom({ brief, ask, research, photos })  the brief's data, with slots
 *   shapeOf(data) / structuresFor(data)         the data shape -> 2 different structures
 *   STRUCTURES                                  the modern layout library (what each one is)
 *   compile(spec, data, opts)                   the designer's spec -> a compose scene
 *                                               (slots filled word for word, colour tokens,
 *                                               repeat / bars macros, photo slots)
 *   validate(scene, data, opts)                 schema, bounds, ES fonts and colours, the logo
 *                                               and swipe zones, safe area, overlaps, user text
 *                                               word for word, numbers from the sources, no
 *                                               empty slots or placeholders, then checkScene
 *   fallbackSpec(structure, data)               a code-built spec per structure (free mode, tests)
 *   applyOps(scene, ops, ctx)                   the critic's improvement round (whitelisted)
 *   applyEditPatch(scene, patch, ctx)           edits from the panel or the "Edit with AI" box
 *   slotify(scene) / fillTemplate(tpl, data)    "Save as template" and reuse
 *   rankOptions(layouts, options, data)         where a new layout goes among the template matches
 *
 * The designer (netlify/functions/_layout-ai.js) writes specs in compose's own
 * format (canvas + ordered layers) with three additions: `bind` (a data slot,
 * filled here word for word), `photo` (a photo slot, filled from the ES Image
 * Pool) and colour tokens ("$accent"). User text is never typed by the model:
 * it is bound, so it reaches the design exactly as written (only casing and
 * line breaks change). UMD: window.FrameUpLayoutCore / module.exports.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FrameUpLayoutCore = api;
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const VERSION = '2026-11-30-layout1';
  const COMPOSE = (() => {
    try { if (typeof module === 'object' && module.exports && typeof require === 'function') return require('./frameup-compose.js'); } catch (error) { /* browser */ }
    return root && root.FrameUpCompose ? root.FrameUpCompose : null;
  })();
  const compose = () => COMPOSE || (root && root.FrameUpCompose) || null;
  // The list-look templates' row matcher and colour names (social-templates-4.js).
  const tpl4 = () => {
    if (root && root.ESSocialTemplates4) return root.ESSocialTemplates4;
    try { return typeof require === 'function' ? require('./social-templates-4.js') : null; } catch (error) { return null; }
  };

  // The brief reader's direction test (frameup-brief-core.js), shared so the
  // layout never prints a line the brief reader treats as a direction.
  const briefCore = () => {
    if (root && root.FrameUpBriefCore) return root.FrameUpBriefCore;
    try { return typeof require === 'function' ? require('./frameup-brief-core.js') : null; } catch (error) { return null; }
  };

  // ─── Canvas and zones ────────────────────────────────────────────────────
  const W = 1080;
  const H = 1350;
  const SAFE = 50;
  const LOGO = { w: 122, h: 104 };
  // Both top corners stay clear of words: the ES mark sits top-right, and
  // top-left when the swipe button is on (a carousel turns it on by itself).
  const ZONES = Object.freeze({
    logoRight: { x: W - SAFE - LOGO.w - SAFE, y: 0, w: SAFE + LOGO.w + SAFE, h: SAFE + LOGO.h + SAFE },
    logoLeft: { x: 0, y: 0, w: SAFE + LOGO.w + SAFE, h: SAFE + LOGO.h + SAFE },
    // The editor's swipe button: 200x56, 50px in, bottom-right (+16px air).
    swipe: { x: W - SAFE - 200 - 16, y: H - SAFE - 56 - 16, w: 200 + 16 + SAFE, h: 56 + 16 + SAFE },
  });
  const CONTENT_TOP = ZONES.logoRight.h + 10; // 214: where full-width words may start
  const FONTS = ['display', 'condensed', 'body', 'pill'];
  const TYPES = ['background', 'shape', 'photo', 'text', 'number', 'pill', 'chart'];
  const MACROS = ['repeat', 'bars'];
  const SHAPES = ['rect', 'circle', 'ring', 'gradient', 'frame', 'vignette', 'grain', 'texture'];
  const ROLES = ['kicker', 'headline', 'highlight', 'body', 'number', 'label', 'quote', 'name'];
  const TONES = ['dark', 'light', 'paper', 'vivid', 'esblue', 'editorial'];
  const TOKENS = ['bg', 'bg2', 'ink', 'inkSmall', 'inkSoft', 'accent', 'accent2', 'paper', 'paperInk', 'box', 'boxInk', 'boxHi', 'tag', 'tagInk', 'rule', 'deep', 'onAccent', 'mist', 'white', 'black', 'es-blue', 'es-navy'];
  const COLOR_KEYS = ['color', 'bg', 'unitColor', 'labelColor', 'track', 'textureColor'];
  // Lists need more layers than compose's own archetypes (34): 7 rows x 5 + chrome.
  const MAX_LAYERS = 48;
  const MIN_TYPE = 22;
  // Readable on a 390px-wide phone: sentences >= 34px (12px on the phone), never fitted below 28px.
  const MIN_BODY = 34;
  const MIN_BODY_FIT = 28;
  // Balance: the lower third of the canvas must carry content (ink, panels or a photo).
  const MIN_LOWER_FILL = 0.14;

  // ─── Text helpers ────────────────────────────────────────────────────────
  const clean = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim();
  // Word-for-word comparison: casing, line breaks, curly quotes and dashes never count.
  const norm = value => clean(value).toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/^["'\s]+|["'\s]+$/g, '').replace(/\s*([,.;:!?])\s*$/g, '').trim();
  // (A grouped number is one word: "2,005" never reads as "2" and "005".)
  const words = value => norm(value).replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/[^a-z0-9' ]+/g, ' ').split(' ').filter(Boolean);
  const digitsIn = text => (String(text || '').replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?/g) || []);
  const PLACEHOLDER_RE = /\b(?:lorem|ipsum|tbd|tba|placeholder|your (?:headline|text|name)|name here|insert|xx+|\?\?+|swap in|coming soon|n\/a)\b|\[[^\]]*\]|\{\{|\}\}/i;
  const STOP = new Set('a an the and or but of in on at to for with from by as is are was were be been it its his her their this that into over after before about than then them they he she we you our your up out off all just so very also had has have who when'.split(' '));
  const keyWords = text => words(text).filter(w => w.length > 2 && !STOP.has(w));
  // Caps as typed: a name particle the person typed ("McDavid") and an
  // acronym's plural ("MVPs") keep their small letters.
  const upper = value => {
    const t = clean(value);
    let u = t.toUpperCase();
    for (const m of t.matchAll(/\bMc(?=[A-Z])|\b[A-Z]{2,}(s)\b/g)) u = `${u.slice(0, m.index)}${m[0]}${u.slice(m.index + m[0].length)}`;
    return u;
  };
  const titleCase = value => clean(value).toLowerCase().replace(/(^|[\s(-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  const num = value => {
    const m = String(value ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : NaN;
  };

  // ─── 1. The brief's data, with slots ─────────────────────────────────────
  // Collections and their item fields (the designer binds "rows.2.name",
  // "item.text" inside a repeat, ...):
  //   bullets  { text }                    the brief's bullet lines, as written
  //   timeline { date, text }              dated steps ("2002 - first Super Bowl")
  //   rows     { rank, name, team, value, note, photo }   a ranking (pasted or researched)
  //   stats    { value, label, who }       numbers from the brief (or the research)
  //   quotes   { text, by }                exact quotes
  //   compare  { a: { name }, b: { name }, metrics: [{ label, a, b }] }
  //   schedule { when, what, where }
  //   sides    { label, text }             a before / after ("from X to Y")
  // Scalars: headline, subject, record, kicker (never invented: empty when the brief has none).
  const SPLIT_DATE = /^\s*((?:19|20)\d\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,\s*\d{4})?|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(?:\s+\d{4})?|week\s+\d{1,2}|game\s+\d{1,2})\s*[-–—:|]\s*(.+)$/i;
  function readTimelineItems(list) {
    return (list || []).map(line => {
      const m = String(line || '').match(SPLIT_DATE);
      return m ? { date: clean(m[1]), text: clean(m[2]) } : null;
    }).filter(Boolean);
  }
  // "A vs B: A 3,928 yards, 26 TD; B 3,731 yards, 28 TD" -> two names, shared metrics.
  function readCompare(brief, ask = {}) {
    if (ask.h2h?.a?.name && ask.h2h?.b?.name) {
      const a = ask.h2h.a; const b = ask.h2h.b;
      const metrics = (a.stats || []).map((s, i) => ({ label: clean(s.label), a: clean(s.value), b: clean(b.stats?.[i]?.value || '') })).filter(m => m.label && m.a && m.b);
      if (metrics.length >= 2) return { a: { name: clean(a.name) }, b: { name: clean(b.name) }, metrics };
    }
    const text = String(brief || '');
    const columns = readColumns(text);
    if (columns) return columns;
    const vs = text.match(/\b([A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+)?)\s+(?:vs\.?|v\.?|versus)\s+([A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+)?)/);
    if (!vs) return null;
    const names = [clean(vs[1]), clean(vs[2])];
    const statRe = /(\d[\d,]*(?:\.\d+)?%?)\s+([A-Za-z][A-Za-z.]*(?:\s+[A-Za-z][A-Za-z.]*)?)/g;
    const runFor = name => {
      const last = name.split(' ').pop();
      const at = text.search(new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[^;\\n]*?\\d`, 'g'));
      const idx = text.indexOf(last, (vs.index || 0) + vs[0].length);
      const from = idx >= 0 ? idx : at;
      if (from < 0) return [];
      const seg = text.slice(from).split(/[;\n]|\.\s/)[0];
      return [...seg.matchAll(statRe)].map(m => ({ value: clean(m[1]), label: clean(m[2]).split(' ')[0].toUpperCase() }));
    };
    const ra = runFor(names[0]);
    const rb = runFor(names[1]);
    const metrics = ra.map(s => ({ label: s.label, a: s.value, b: (rb.find(x => x.label === s.label) || {}).value || '' })).filter(m => m.a && m.b);
    return metrics.length >= 2 ? { a: { name: names[0] }, b: { name: names[1] }, metrics } : null;
  }
  // A two-column table under the two names ("Sinner Alcaraz" then "Titles 6 8",
  // "Win % 89% 87%"): each row's first value is the left name's, the second the
  // right name's. -> { a: { name }, b: { name }, metrics: [{ label, a, b }] } | null.
  const COL_VALUE = '(\\d[\\d,]*(?:\\.\\d+)?%?|-)';
  const COL_ROW = new RegExp(`^([A-Za-z][A-Za-z0-9 %.'#&/+-]*?)\\s+${COL_VALUE}\\s+${COL_VALUE}$`);
  function readColumns(brief, names = null) {
    const lines = String(brief || '').split('\n').map(l => clean(l.replace(/\t/g, ' '))).filter(Boolean);
    let pair = Array.isArray(names) && names.length === 2 && names.every(Boolean) ? names.map(clean) : null;
    if (!pair) {
      const vs = String(brief || '').match(/\b([A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+)?)\s+(?:vs\.?|v\.?|versus)\s+([A-Z][\w'.-]+(?:\s+[A-Z][\w'.-]+)?)/);
      if (!vs) return null;
      pair = [clean(vs[1]), clean(vs[2])];
    }
    const lastOf = n => norm(n).split(' ').pop();
    const head = lines.findIndex(line => {
      const w = norm(line).split(' ');
      return w.length >= 2 && w.length <= 6 && w.includes(lastOf(pair[0])) && w.includes(lastOf(pair[1])) && w.indexOf(lastOf(pair[0])) < w.indexOf(lastOf(pair[1])) && !/\b(?:vs|v|versus)\b/i.test(line);
    });
    if (head < 0) return null;
    const metrics = [];
    for (let i = head + 1; i < lines.length; i++) {
      const m = lines[i].match(COL_ROW);
      if (!m) break;
      metrics.push({ label: clean(m[1]), a: m[2], b: m[3] });
    }
    return metrics.length >= 2 ? { a: { name: pair[0] }, b: { name: pair[1] }, metrics } : null;
  }
  function readVersus(v) {
    if (!v || typeof v !== 'object') return null;
    const side = x => ({ name: clean(x?.name || ''), facts: (Array.isArray(x?.facts) ? x.facts : []).map(f => ({ text: clean(typeof f === 'string' ? f : f?.text) })).filter(f => f.text).slice(0, 5) });
    const out = { a: side(v.a), b: side(v.b) };
    return out.a.facts.length && out.b.facts.length ? out : null;
  }
  // Schedule lines: "Sat 7:30 PM - Chiefs at Bills (Highmark Stadium)".
  const WHEN_RE = /^\s*((?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?(?:,?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2})?(?:,?\s+\d{1,2}(?::\d\d)?\s*(?:am|pm|a\.m\.|p\.m\.)?(?:\s*(?:et|pt|ct|mt))?)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{1,2}(?::\d\d)?\s*(?:am|pm)?(?:\s*(?:et|pt|ct|mt))?)?)\s*[-–—:|]\s*(.+)$/i;
  function readSchedule(brief) {
    const lines = String(brief || '').split(/\n+/).map(l => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '')).filter(Boolean);
    const items = lines.map(line => {
      const m = line.match(WHEN_RE);
      // A schedule line names a weekday or a kick-off time ("May 14 - debut" is a dated step).
      if (!m || !/\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|\d(?::\d\d)?\s*(?:am|pm|a\.m\.|p\.m\.)|\d:\d\d/i.test(m[1])) return null;
      const rest = clean(m[2]);
      const where = (rest.match(/\(([^)]+)\)\s*$/) || [])[1] || '';
      return { when: clean(m[1]), what: clean(where ? rest.replace(/\([^)]+\)\s*$/, '') : rest), where: clean(where) };
    }).filter(Boolean);
    return items.length >= 2 ? items : [];
  }
  // "went from being an only child to having two brothers" -> before / after (the brief's own words).
  function readSides(text) {
    const m = String(text || '').match(/\bfrom\s+(?:being\s+)?(.{3,60}?)\s+to\s+(?:having\s+|being\s+)?(.{3,60}?)(?:[.!?\n]|$)/i);
    if (!m) return [];
    const a = clean(m[1]);
    const b = clean(m[2]);
    if (!a || !b || digitsIn(a).length > 2) return [];
    return [{ label: 'Before', text: a }, { label: 'After', text: b }];
  }
  // A pasted table row "Josh Allen 41 TD" -> name + value.
  function splitRow(cell) {
    const m = clean(cell).match(/^(.+?)\s+(\d[\d,.]*%?(?:\s+[A-Za-z]{1,6})?)$/);
    return m ? { name: clean(m[1]), value: clean(m[2]) } : { name: clean(cell), value: '' };
  }

  // A quote on a slide that also has lines (bullets) is read in its place:
  // "But Hart had a different take:" then the quote. It joins the bullets at
  // its position in the brief (marked quote: true, styled as the quote),
  // never a separate block that may print first, last or not at all, and
  // never twice (a read that put it in both lists). Mutates data.
  function foldQuotes(data, text) {
    if (!data.bullets.length || !data.quotes.length) return;
    const src = norm(text);
    const at = t => { const i = src.indexOf(norm(t)); return i < 0 ? -1 : i; };
    data.quotes.forEach(q => {
      const qn = norm(q.text);
      const hit = data.bullets.find(b => { const bn = norm(b.text); return bn === qn || (qn.length >= 12 && bn.includes(qn)); });
      if (hit) { hit.quote = true; if (q.by && !hit.by) hit.by = q.by; return; }
      const item = { text: q.text, quote: true, ...(q.by ? { by: q.by } : {}) };
      const qAt = at(q.text);
      let pos = -1;
      if (qAt >= 0) pos = data.bullets.findIndex(b => at(b.text) > qAt);
      if (qAt < 0) { const lead = data.bullets.map(b => /:\s*$/.test(b.text)).lastIndexOf(true); pos = lead >= 0 ? lead + 1 : -1; }
      if (pos < 0 || pos >= data.bullets.length) data.bullets.push(item); else data.bullets.splice(pos, 0, item);
    });
    // A lead-in that already names the speaker ("Fury told reporters:") is the
    // attribution: no second "Fury" tag under the quote.
    data.bullets.forEach((b, i) => {
      const lead = data.bullets[i - 1];
      if (b.quote && b.by && lead && /:\s*$/.test(lead.text) && words(b.by).some(w => words(lead.text).includes(w))) delete b.by;
    });
    data.quotes = [];
  }

  // versus (from the brief's AI plan, QA-EDITOR lane): two sides, each a name
  // and its own facts as the person wrote them ("Left: • Pick No. 5, Clippers
  // • Age 19 / Right: …"): { a: { name, facts: [text] }, b: { … } }.
  // lines: the slide's own copy lines as the person wrote them (the brief
  // server's read). Every one must print (validate: user-text), whatever
  // slot the read filed it in, so a line an upstream read lost is caught.
  function dataFrom({ brief = '', ask = null, research = null, photos = [], rows = null, subject = '', team = '', versus = null, lines = null } = {}) {
    const a = ask || {};
    const text = String(brief || '');
    // A name prints only when the person typed it (a speaker, the subject):
    // never a name the server resolved ("Josh Hart" for a brief that says "Hart").
    const briefWords = new Set(words(text));
    const typed = value => { const w = words(value); return w.length > 0 && w.every(x => briefWords.has(x)); };
    const data = {
      brief: text,
      headline: clean(a.headline || ''),
      subject: clean(subject || a.subject || ''),
      team: clean(team || ''),
      record: clean(a.record || ''),
      body: '',
      bullets: (a.bullets || []).map(t => ({ text: clean(t) })).filter(b => b.text),
      timeline: [],
      rows: [],
      stats: (a.stats || []).map(s => ({ value: clean(s.value), label: clean(s.label), who: clean(s.who || '') })).filter(s => s.value),
      quotes: (a.quotes || []).map(q => ({ text: clean(q.text), by: typed(q.name || q.by || '') ? clean(q.name || q.by || '') : '' })).filter(q => q.text),
      compare: null,
      schedule: readSchedule(text),
      sides: [],
      // A side with no checked photo keeps its slot ({ missing: true }: the
      // left side's hole when only the right side has one), never shifted.
      photos: (photos || []).filter(p => p && (p.url || p.src || p.missing)).map(p => (!(p.url || p.src) ? { url: '', missing: true, title: '', focus: null, verified: true, person: clean(p.person || '') } : { url: String(p.url || p.src), title: clean(p.title || ''), focus: p.focus || null, verified: p.verified !== false, person: clean(p.person || ''), ...(Number(p.width) > 0 && Number(p.height) > 0 ? { width: Number(p.width), height: Number(p.height) } : {}) })),
      facts: [],
      sources: [],
      lines: (Array.isArray(lines) ? lines : []).map(clean).filter(Boolean).slice(0, 24),
    };
    // A quote on a slide of lines is one of its lines, in reading order (after its lead-in).
    foldQuotes(data, text);
    // Stat pairs the brief reader doesn't know ("20 SB, 146 R"): number + a short caps label.
    if (!data.bullets.length && !data.quotes.length && !(a.table?.rows?.length) && !(rows && rows.length) && !(research?.items?.length)) {
      const seen = new Set(data.stats.map(st => `${st.value}|${st.label}`));
      // (Never from the headline: "SCHEFFLER'S 2024 IN NUMBERS" is not a stat "2024 IN".)
      const headN = norm(data.headline);
      const scan = text.split('\n').filter(line => !headN || norm(line) !== headN).join('\n');
      [...scan.matchAll(/(?:^|[\s,:;(])(\d[\d,]*(?:\.\d+)?%?)\s+([A-Z]{1,4})\b(?![a-z])/g)].forEach(m => {
        if (/^(?:AM|PM|ET|PT|CT|MT|OT|VS|NFL|NBA|MLB|NHL|WNBA|MLS|UFC|PGA|NCAA)$/.test(m[2]) || STOP.has(m[2].toLowerCase())) return;
        const key = `${m[1]}|${m[2]}`;
        if (seen.has(key)) return;
        seen.add(key);
        data.stats.push({ value: m[1], label: m[2], who: '' });
      });
      data.stats = data.stats.slice(0, 6);
    }
    // Dated steps: the brief's timeline, or bullets that each start with a date.
    data.timeline = readTimelineItems(a.timeline || []);
    // (A folded quote is undated: it stays a step, in its place, with no date pill.)
    const plain = data.bullets.filter(b => !b.quote);
    if (!data.timeline.length && plain.length >= 3) {
      const dated = readTimelineItems(plain.map(b => b.text));
      if (dated.length === plain.length) {
        let k = 0;
        data.timeline = data.bullets.map(b => (b.quote ? { date: '', text: b.text, quote: true, ...(b.by ? { by: b.by } : {}) } : dated[k++]));
      }
    }
    // Rankings: rows handed in (the brief server's researched list), a pasted table, else the research.
    if (Array.isArray(rows) && rows.length) {
      data.rows = rows.map((r, i) => ({ rank: String(r.rank || i + 1), name: clean(r.name || r.entity), team: clean(r.team || r.subtitle || ''), value: clean(r.value || r.stat || ''), note: clean(r.note || ''), photo: String(r.photo || '') })).filter(r => r.name);
    } else if (a.table?.rows?.length) {
      data.rows = a.table.rows.map((r, i) => {
        const cells = (r.cells || []).map(clean).filter(Boolean);
        const first = cells.length === 1 ? splitRow(cells[0]) : { name: cells[0] || '', value: cells[1] || '' };
        return { rank: String(r.rank || i + 1), name: first.name, team: cells.length > 2 ? cells[2] : '', value: first.value, note: '', photo: '' };
      }).filter(r => r.name);
    } else if (research?.items?.length) {
      data.rows = research.items.map((it, i) => ({ rank: String(it.rank || i + 1), name: clean(it.name), team: clean(it.team || ''), value: clean(it.value || it.metric1 || ''), note: clean(it.metric2 || ''), photo: String(it.photo || '') })).filter(r => r.name);
    }
    data.rows = data.rows.slice(0, 10);
    // "Highlight X in green" (the slide's directions): that row stands out.
    const wantHi = (Array.isArray(a.directions?.highlight) ? a.directions.highlight : []).find(h => h && (h.text || h.row || h.name)) || (a.highlight && typeof a.highlight === 'object' ? a.highlight : null);
    if (wantHi && data.rows.length) {
      const T4 = tpl4();
      const at = T4 ? T4.matchRow(data.rows.map(r => r.name), wantHi.text || wantHi.row || wantHi.name) : -1;
      const color = normHex(wantHi.hex) || normHex(wantHi.color) || (T4 ? normHex(T4.colorFor(wantHi.color)) : '');
      if (at >= 0 && color) { data.highlight = { index: at, color }; data.rows[at].hi = true; }
    }
    // Schedule lines handed in as bullets too (the brief's AI plan): one list, the schedule.
    if (data.schedule.length && data.bullets.length) data.bullets = data.bullets.filter(b => !data.schedule.some(s => norm(s.what) === norm(b.text) || norm(`${s.when} - ${s.what}`) === norm(b.text)));
    data.versus = readVersus(versus);
    // A two-column table splits by column, never by the AI's read: one side
    // holding every row and the other a single fact lost the right column
    // (live 2026-12-08, Sinner 5 facts / Alcaraz 1).
    const cols = readColumns(text, versus && versus.a && versus.b ? [versus.a.name, versus.b.name] : null);
    if (cols && versus && typeof versus === 'object') {
      const keyed = v => new Set(((v && v.facts) || []).map(f => norm(f.text)));
      const ka = keyed(data.versus && data.versus.a);
      const kb = keyed(data.versus && data.versus.b);
      const want = side => cols.metrics.map(m => `${m.label} ${m[side]}`);
      const whole = want('a').every(t => ka.has(norm(t))) && want('b').every(t => kb.has(norm(t)));
      if (!whole) {
        data.versus = {
          a: { name: clean(versus.a.name || cols.a.name), facts: want('a').slice(0, 5).map(t => ({ text: t })) },
          b: { name: clean(versus.b.name || cols.b.name), facts: want('b').slice(0, 5).map(t => ({ text: t })) },
        };
      }
    }
    if (data.versus) data.bullets = [];
    // A slot hole only means something between two sides; trailing / lone holes go.
    if (!data.versus || !data.photos.some(p => p.url)) data.photos = data.photos.filter(p => p.url);
    while (data.photos.length && !data.photos[data.photos.length - 1].url) data.photos.pop();
    data.compare = data.versus ? null : readCompare(text, a);
    // Two states the brief's AI plan read (Before / After, Then / Now), else "from X to Y".
    const givenSides = (a.sides || []).map(sd => ({ label: clean(sd.label), text: clean(sd.text) })).filter(sd => sd.label && sd.text);
    if (givenSides.length === 2 && !data.versus) { data.sides = givenSides; data.sidesGiven = true; }
    else if (!data.timeline.length && !data.rows.length) data.sides = readSides(data.headline || text.split('\n')[0]);
    if (research?.quote?.text && !data.quotes.length && !data.bullets.length) data.quotes = [{ text: clean(research.quote.text), by: typed(research.quote.by || research.quote.speaker || '') ? clean(research.quote.by || research.quote.speaker) : '' }];
    // A one-line brief that is a statement (not an instruction) is its own headline, word for word.
    const oneLine = clean(text.replace(/https?:\/\/\S+/g, ' '));
    // (One sentence only: prose of several sentences is a story, not a headline.)
    if (!data.headline && !/\n/.test(text.trim()) && oneLine.length >= 12 && oneLine.length <= 140 && (oneLine.match(/[.!?](?:\s|$)/g) || []).length <= 1
      && !/^(?:make|create|design|do|give|build|need|want|show|rank|list|top\s+\d|can you|could you|please|i need|i want)\b/i.test(oneLine)
      && data.stats.length < 2 && !data.quotes.length && !data.rows.length && !data.compare && !data.schedule.length && !data.timeline.length) data.headline = oneLine;
    // A story's own sentences (after a labelled headline), kept word for word.
    // Never the headline, a quote, a bullet or a direction a second time:
    // each already has its own slot (owner: "it repeats the title and the quote").
    if (data.headline && !data.bullets.length && !data.timeline.length && !data.rows.length && !data.versus && !givenSides.length) {
      const headN = norm(data.headline);
      const quoteNs = data.quotes.map(q => norm(q.text));
      const bulletNs = data.bullets.map(b => norm(b.text));
      let rest = text.replace(/^\s*headline\s*:.*$/im, '').replace(/^\s*slide\s*\d+\b.*$/im, '').replace(/https?:\/\/\S+/g, ' ');
      // Quoted spans and the dash attribution right after them.
      rest = rest.replace(/["“][^"”]{2,400}["”](?:[ \t]*,?[ \t]*\n?[ \t]*[-–—~]+[ \t]*[^\n]{1,60})?/g, ' ');
      rest = rest.split('\n').filter(line => {
        const n = norm(line);
        if (!n) return false;
        if (n === headN || quoteNs.includes(n) || bulletNs.includes(n)) return false;
        // A line that is one of the stats prints as that stat, never again as body.
        if (data.stats.some(st => n === norm(`${st.value} ${st.label}`) || n === norm(`${st.label} ${st.value}`) || (st.label && n.includes(norm(st.value)) && n.includes(norm(st.label)) && words(line).length <= words(`${st.value} ${st.label}`).length + 2))) return false;
        // Directions (never printed): image notes, highlight asks, references, design notes.
        const core = briefCore();
        if (core && core.isDirectionLine) return !core.isDirectionLine(line.trim());
        return !/^\(\s*(?:images?|photos?|pics?|pictures?|visuals?|highlight|hightlight|colou?r|mark)\b.*\)\s*$|^\s*(?:images?|photos?|pics?|pictures?|visuals?)\s*[-–—:]|^\s*(?:highlight|hightlight)\s+.+\s+in\s+\S+(?:\s+\S+)?\s*$|^\s*(?:references?|inspo)\b|^\s*(?:the\s+)?(?:design|layout)\s+(?:should|must|needs?)\b|\bthe reference\b/i.test(line);
      }).join(' ');
      rest = clean(rest);
      if (rest && norm(rest) !== headN && !quoteNs.includes(norm(rest)) && rest.length >= 30 && rest.length <= 400) data.body = rest;
    }
    // Where the numbers may come from: the brief, the research, the researched rows.
    data.facts = [
      { id: 'brief', text, source: 'brief' },
      ...(research?.items || []).map((it, i) => ({ id: `r${i}`, text: `${it.name} ${it.team || ''} ${it.value || ''} ${it.metric1 || ''} ${it.metric2 || ''}`, source: 'research' })),
      ...(research?.facts || []).map((f, i) => ({ id: `rf${i}`, text: clean(typeof f === 'string' ? f : f?.text), source: 'research' })),
      ...data.rows.map((r, i) => ({ id: `row${i}`, text: `${r.name} ${r.team} ${r.value} ${r.note}`, source: rows ? 'research' : 'brief' })),
    ].filter(f => f.text);
    data.sources = (research?.sources || []).slice(0, 3);
    return data;
  }

  // ─── 2. Data shape -> structures ─────────────────────────────────────────
  function shapeOf(data = {}) {
    if (data.versus) return 'versus';
    if (data.rows?.length >= 3) return 'ranked';
    if (data.compare?.metrics?.length >= 2) return 'comparison';
    if (data.schedule?.length >= 2) return 'schedule';
    if (data.timeline?.length >= 3) return 'timeline';
    if (data.quotes?.length) return data.stats?.length ? 'quote-stat' : 'quote';
    if (data.stats?.length >= 3) return 'stats';
    if (data.record) return 'result';
    if (data.bullets?.length >= 2) return 'bullets';
    if (data.stats?.length === 1 && data.bullets?.length === 1) return 'hero-stat';
    if (data.stats?.length) return 'hero-stat';
    if (data.sides?.length === 2) return 'before-after';
    return 'story';
  }

  // A list that is a sequence (a dotted rule tells the reader "chronology"):
  // most of its lines open on a date, a step or a time marker ("2019 -",
  // "First,", "In the second round", "Then", "After the game"). Facts,
  // reasons, win conditions and quote stories are not (review, 2026-12-05).
  const SEQ_LEAD = /^\s*(?:(?:19|20)\d\d\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d|(?:step|week|game|day|round|stage|part|phase|leg|match)\s+\d|(?:when|as\s+an?\s+(?:child|kid|toddler|teen(?:ager)?|rookie|freshman)|at\s+(?:age\s+)?\d{1,2}\b|first(?:ly)?|second(?:ly)?|third(?:ly)?|then|next|later|finally|eventually|afterwards?|after(?:\s+that)?|before|during|meanwhile|by\s+(?:halftime|the\s+end)|at\s+halftime|on\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day|in\s+(?:the\s+)?(?:(?:first|second|third|fourth|final|last|opening|closing|\d+(?:st|nd|rd|th))\s+(?:round|quarter|half|period|set|inning|minute|game|week|lap)|(?:19|20)\d\d)|(?:the\s+)?(?:next|following)\s+(?:day|week|month|year|season|game|morning))\b)/i;
  function isSequence(items) {
    const list = (items || []).filter(b => b && !b.quote).map(b => clean(b.text || b));
    if (list.length < 2) return false;
    const hits = list.filter(t => SEQ_LEAD.test(t)).length;
    return hits >= 2 && hits * 2 >= list.length;
  }

  // Stats that a bar chart can compare: 3+ numbers of one kind (one unit,
  // one measure: the same label for different people, or one per person).
  // "7 PGA Tour wins / $29.2M in earnings / 1 Olympic gold" are not: bars
  // on one scale would mean nothing (review, 2026-12-05).
  function comparableStats(stats) {
    const list = (stats || []).filter(st => !Number.isNaN(num(st.value)));
    if (list.length < 3) return false;
    const unit = v => { const t = clean(v); return `${(t.match(/^[#$£€]/) || [''])[0]}|${(t.match(/(%|[kmb]\b|[a-z]+)$/i) || [''])[0].toLowerCase()}`; };
    if (new Set(list.map(st => unit(st.value))).size !== 1) return false;
    const label = st => keyWords(st.label).join(' ');
    const whos = list.map(st => norm(st.who)).filter(Boolean);
    // (A player's stat line in short caps labels, "55 HR, 130 RBI", reads as one chart.)
    const statLine = list.every(st => /^[A-Z+/%]{1,4}$/.test(clean(st.label)));
    return statLine || new Set(list.map(label)).size === 1 || (whos.length === list.length && new Set(whos).size === list.length);
  }

  // The modern layout library. `guide` is what the designer is told; `fits`
  // says when a structure can hold the data; `build` (fallbackSpec) is the
  // code's own version of it (free mode, tests, the stubbed contact sheet).
  const STRUCTURES = [
    { id: 'vertical-timeline', name: 'Vertical timeline', shapes: ['timeline', 'bullets'], about: 'Steps down a vertical rule: a dot and (when dated) a date pill per step, the text beside it. Headline on top.', guide: 'Headline block from y=214. A 6px rule at x~120 from under the headline to ~y=1180; one node per item, evenly spaced; item text starts at x~170, full remaining width. Give every step the same rhythm; the first or last node may be the accent.', fits: d => (d.timeline?.length || 0) >= 2 || ((d.bullets?.length || 0) >= 2 && isSequence(d.bullets)) },
    { id: 'bullet-list', name: 'Bullet list', shapes: ['bullets', 'story'], about: 'The headline on top, then the lines as a clean list: an accent square per line (a quote line gets its quotation mark), the words in typed case. For facts, reasons and stories that are not a sequence.', guide: 'Headline block from y=214 (pill boxes or display type). The list under it to ~y=1190: one accent square (18-24px) at x=50 on each line\'s first line, the text at x~90, full remaining width, equal gaps. A quote line: a large accent quotation mark instead of the square. No vertical rule, no numbers.', fits: d => (d.bullets?.length || 0) >= 2 },
    { id: 'numbered-cards', name: 'Numbered cards', shapes: ['bullets', 'timeline', 'stats', 'schedule', 'story'], about: 'A grid of 2-6 cards, each with a big ordinal (1, 2, 3...) and its line.', guide: '2 columns (or 1 column for long lines), 24px gutters, cards with a subtle panel colour, the ordinal large in the accent, text body/condensed. Headline above the grid.', fits: d => (d.bullets?.length || d.timeline?.length || d.schedule?.length || 0) >= 2 || (!d.bullets?.length && !d.quotes?.length && (d.stats?.length || 0) >= 2) },
    { id: 'photo-split', name: 'Photo split', shapes: ['bullets', 'story', 'quote', 'timeline'], about: 'The subject photo fills one side (or the top half); the headline and the bullets sit on a clean colour panel on the other.', guide: 'Photo 0..540 wide full height (or full width, top 0..600). Panel colour on the other side; headline in pill boxes or display type; bullets as a list with accent markers. Never place words on the busy photo without a mist.', fits: d => Boolean(d.photos?.[0]?.url) && ((d.bullets?.length || 0) >= 1 || d.headline || d.quotes?.length) },
    { id: 'ranked-photo-list', name: 'Ranked list with photos', shapes: ['ranked'], about: 'Numbered rows: rank square, round photo, name, team, value right-aligned.', guide: 'Headline from y=214. Rows share the space down to ~y=1210 (min 100px each); rank square in a team/accent colour, photo circle, name in display caps, team in condensed, value right-aligned in the accent. Hairline between rows.', fits: d => d.rows?.length >= 3 },
    { id: 'podium', name: 'Top 3 podium + list', shapes: ['ranked'], about: 'The top three as big photo cards in a row, the rest as a compact numbered list below.', guide: 'Three cards (photo, rank, name) side by side, the #1 card taller or highlighted. The remaining rows as a 1-2 column list under them.', fits: d => d.rows?.length >= 4 },
    { id: 'hero-stat', name: 'Hero stat + supporting stats', shapes: ['stats', 'hero-stat', 'result', 'quote-stat'], about: 'One giant number as the focal point with its label, two or three supporting stats in a row beneath.', guide: 'The hero number 300-420px tall in the accent, its label under it; supporting stats in equal cells with dividers. One focal point: everything else smaller.', fits: d => ((d.stats?.length || 0) >= 1 || Boolean(d.record)) && !d.quotes?.length && (d.bullets?.length || 0) <= ((d.stats?.length || 0) === 1 ? 1 : 0) },
    { id: 'stat-bars', name: 'Mini bar chart', shapes: ['stats', 'ranked', 'comparison'], about: 'Horizontal bars sized from the real numbers (the bars macro computes the lengths).', guide: 'Use the "bars" macro over stats or rows. Labels left, bars in the accent, values at the bar end. Headline above.', fits: d => comparableStats(d.stats) || (d.rows || []).filter(r => !Number.isNaN(num(r.value))).length >= 3 },
    { id: 'comparison-grid', name: 'Comparison grid', shapes: ['comparison', 'before-after'], about: 'Two named columns, a row per metric, values side by side, the better value highlighted.', guide: 'Names as headers (pill or display), metric labels in a centre column, values large; alternate row panels; the winner of each row in the accent.', fits: d => (d.compare?.metrics?.length || 0) >= 2 },
    { id: 'split-facts', name: 'Side by side', shapes: ['versus'], about: 'Two people (or teams) side by side: a photo of each on top, the name under it, then that side\'s own facts stacked; the headline across the top.', guide: 'Headline (bind "headline") across the top from y=214. Two equal columns (x 50..520 and 560..1030, 40px gutter, or a colour field per side). Each column: photo "subject" (left) / "subject.1" (right) in a rounded rect ~470x420, the name (bind "versus.a.name" / "versus.b.name") in display caps under it, then a repeat over "factsA" / "factsB" binding item.text in body/condensed type, 28-40px, one fact per row with an accent marker. Keep the right column\'s last fact above y=1190 (swipe zone).', fits: d => Boolean(d.versus?.a?.facts?.length && d.versus?.b?.facts?.length) },
    { id: 'versus-cards', name: 'Versus cards', shapes: ['versus'], about: 'Two stacked cards, one per side: a photo at the card\'s edge, the name large, its facts beside it; a VS mark between the cards.', guide: 'Headline on top from y=214. Card A from y~420, card B from y~820 (each ~360 tall, x 50..1030): photo "subject" / "subject.1" in the left 300px of its card (round or rect), name (bind "versus.a.name" / "versus.b.name") in display caps, the facts as a repeat over "factsA" / "factsB" (item.text) in body type. A small "VS" pill between the cards.', fits: d => Boolean(d.versus?.a?.facts?.length && d.versus?.b?.facts?.length) },
    { id: 'split-versus', name: 'Split versus', shapes: ['comparison'], about: 'The canvas split in two colour fields, one side per subject, metrics stacked on each side.', guide: 'Left field one colour, right field another (team colours), a centre divider with a "VS" mark. Each side: name, then its values stacked.', fits: d => (d.compare?.metrics?.length || 0) >= 2 },
    { id: 'quote-stat', name: 'Quote + stat', shapes: ['quote-stat', 'quote'], about: 'The exact quote large with oversized quote marks, the speaker, and a stat box that backs it up.', guide: 'Quote in display type (or pill boxes), oversized quote marks in the accent; speaker name pill; a stat box at the foot with the number and its label.', fits: d => (d.quotes?.length || 0) >= 1 },
    { id: 'quote-card', name: 'Quote card', shapes: ['quote-stat', 'quote'], about: 'The quote centred on a clean card with an accent edge; the stat as a ribbon under it.', guide: 'One large card, the quote centred in display type, the speaker in condensed caps under it, a coloured ribbon with the stat number at the foot.', fits: d => (d.quotes?.length || 0) >= 1 },
    { id: 'schedule-list', name: 'Schedule', shapes: ['schedule'], about: 'One row per game or event: a when-pill, the matchup, the venue.', guide: 'Rows of equal height; the date/time in a pill or a tinted column on the left; the matchup in display caps; the venue in condensed.', fits: d => (d.schedule?.length || 0) >= 2 },
    { id: 'before-after', name: 'Before / after', shapes: ['before-after', 'bullets'], about: 'The photo with a mist; BEFORE and AFTER tag pills, each with the brief\'s own words big under it.', guide: 'Photo full-bleed with a mist from y~360; headline pill at the top; a BEFORE tag pill and the first phrase in display caps; an AFTER tag pill (team colour) and the second phrase in the accent.', fits: d => d.sides?.length === 2 && !d.bullets?.length },
    { id: 'score-hero', name: 'Score hero', shapes: ['result'], about: 'The score as the hero, the teams as labels, the headline under it.', guide: 'Score digits huge across the middle, team names above, headline below.', fits: d => Boolean(d.record) },
    { id: 'editorial-cover', name: 'Editorial cover', shapes: ['story', 'bullets', 'quote'], about: 'Full-bleed photo with a 90% mist and the headline in ES pill boxes, one supporting line.', guide: 'Photo full canvas, team-colour mist rising from the bottom (90%), headline in pill boxes low, inside the safe area.', fits: d => Boolean(d.photos?.[0]?.url) && Boolean(d.headline || d.quotes?.length) && !(d.bullets?.length || d.timeline?.length || d.rows?.length) },
  ];
  const STRUCTURE_BY_ID = Object.fromEntries(STRUCTURES.map(s => [s.id, s]));
  const PREFERRED = {
    versus: ['split-facts', 'versus-cards'],
    ranked: ['ranked-photo-list', 'podium', 'stat-bars'],
    comparison: ['comparison-grid', 'split-versus', 'stat-bars'],
    schedule: ['schedule-list', 'numbered-cards'],
    timeline: ['vertical-timeline', 'numbered-cards', 'photo-split'],
    'quote-stat': ['quote-stat', 'photo-split', 'quote-card'],
    quote: ['quote-stat', 'photo-split', 'quote-card', 'editorial-cover'],
    stats: ['hero-stat', 'stat-bars', 'numbered-cards'],
    result: ['score-hero', 'hero-stat'],
    bullets: ['vertical-timeline', 'photo-split', 'bullet-list', 'numbered-cards', 'before-after'],
    'hero-stat': ['hero-stat', 'photo-split'],
    'before-after': ['before-after', 'photo-split', 'editorial-cover'],
    story: ['photo-split', 'editorial-cover', 'numbered-cards'],
  };
  function structuresFor(data, count = 2) {
    const shape = shapeOf(data);
    const list = (PREFERRED[shape] || PREFERRED.story).filter(id => STRUCTURE_BY_ID[id].fits(data));
    const extra = STRUCTURES.filter(s => !list.includes(s.id) && s.shapes.includes(shape) && s.fits(data)).map(s => s.id);
    return [...new Set([...list, ...extra])].slice(0, count);
  }

  // ─── 3. Palette and colour tokens ────────────────────────────────────────
  function paletteFor({ colors = [], pair = null, pairs = [], name = '' } = {}, tone = 'dark') {
    const C = compose();
    const t = TONES.includes(tone) ? tone : 'dark';
    if (!C) return { toneName: t, bg: '#033162', ink: '#FFFFFF', accent: '#0A7DFA', allowed: ['#033162', '#FFFFFF', '#0A7DFA', '#000000'] };
    const base = C.makePalette(colors, { name, pair, pairs });
    return C.tonePalette(base, t);
  }
  function tokenMap(p = {}) {
    return {
      bg: p.bg, bg2: p.bg2, ink: p.ink, inkSmall: p.inkSmall || p.ink, inkSoft: p.inkSoft || p.ink, accent: p.accent, accent2: p.accent2 || p.accent,
      highlight: p.highlight || p.accent,
      paper: p.paper, paperInk: p.paperInk, box: p.box || p.accent, boxInk: p.boxInk || p.onAccent || '#FFFFFF', boxHi: p.boxHi || p.boxInk,
      tag: p.tag || p.accent, tagInk: p.tagInk || p.onAccent, rule: p.rule || p.inkSoft, deep: p.deep, onAccent: p.onAccent, mist: p.mist || p.bg,
      white: '#FFFFFF', black: '#000000', 'es-blue': '#0A7DFA', 'es-navy': '#033162',
    };
  }
  const normHex = value => {
    const text = String(value || '').trim();
    if (/^#[0-9a-f]{3}$/i.test(text)) return `#${text.slice(1).split('').map(c => c + c).join('')}`.toUpperCase();
    return /^#[0-9a-f]{6}$/i.test(text) ? text.toUpperCase() : '';
  };
  // "$accent" -> hex; a hex stays (checked against the palette later); anything else -> ''.
  function resolveColor(value, map) {
    if (typeof value !== 'string') return value;
    const m = value.match(/^\$([a-zA-Z0-9-]+)$/);
    if (m) return normHex(map[m[1]]) || '';
    return normHex(value) || (/^rgba?\(/i.test(value) ? value : '');
  }

  // ─── 4. Compile: spec -> compose scene ───────────────────────────────────
  // Paths: "headline", "bullets.2" (= bullets.2.text), "rows.0.name",
  // "compare.metrics.1.a", "item.text" / "item.n" inside a repeat.
  const ITEM_DEFAULT = { bullets: 'text', timeline: 'text', rows: 'name', stats: 'value', quotes: 'text', schedule: 'what', sides: 'text', metrics: 'label', facts: 'text', factsA: 'text', factsB: 'text' };
  function lookup(data, path, item = null, index = 0) {
    let parts = String(path || '').split('.').filter(Boolean);
    // "factsA.0" is versus.a.facts.0 (a repeat's slot name).
    if (parts[0] === 'factsA' || parts[0] === 'factsB') parts = ['versus', parts[0] === 'factsA' ? 'a' : 'b', 'facts', ...parts.slice(1)];
    if (!parts.length) return { ok: false, value: '' };
    if (parts[0] === 'item') {
      if (!item) return { ok: false, value: '' };
      const key = parts[1] || ITEM_DEFAULT[item.__of] || 'text';
      if (key === 'n') return { ok: true, value: String(index + 1), ordinal: true };
      if (key === 'rank') return { ok: Boolean(item.rank), value: String(item.rank || index + 1), ordinal: true };
      const v = item[key];
      return { ok: v != null && clean(v) !== '', value: clean(v), user: isUserField(item.__of, key) };
    }
    let cur = data;
    let coll = '';
    for (let i = 0; i < parts.length; i += 1) {
      const p = parts[i];
      if (cur == null) return { ok: false, value: '' };
      if (Array.isArray(cur)) {
        const at = Number(p);
        if (!Number.isInteger(at)) return { ok: false, value: '' };
        cur = cur[at];
        if (cur && typeof cur === 'object' && i === parts.length - 1) {
          const field = ITEM_DEFAULT[coll] || 'text';
          return { ok: clean(cur[field]) !== '', value: clean(cur[field]), user: isUserField(coll, field) };
        }
        continue;
      }
      if (p === 'rank' && coll === 'rows') return { ok: true, value: clean(cur.rank), ordinal: true };
      coll = Array.isArray(cur[p]) ? p : coll;
      cur = cur[p];
    }
    if (cur == null || typeof cur === 'object') return { ok: false, value: '' };
    const field = parts[parts.length - 1];
    return { ok: clean(cur) !== '', value: clean(cur), user: ['headline', 'body'].includes(parts[0]) || isUserField(coll, field) };
  }
  // Text the person wrote (kept word for word): headline, bullets, quotes, steps.
  function isUserField(coll, field) {
    return (['facts', 'factsA', 'factsB'].includes(coll) && field === 'text') || (coll === 'bullets' && field === 'text') || (coll === 'quotes' && field === 'text') || (coll === 'timeline' && field === 'text') || (coll === 'sides' && field === 'text') || (coll === 'schedule' && field === 'what');
  }
  const typedIn = (data, value) => { const b = new Set(words(data.brief || '')); const w = words(value); return w.length > 0 && w.every(x => b.has(x)); };
  const caseFor = layer => layer.case || (layer.font === 'display' || layer.font === 'pill' || layer.box || layer.type === 'pill' ? 'upper' : 'as-is');
  const applyCase = (text, how) => (how === 'upper' ? upper(text) : how === 'title' ? titleCase(text) : clean(text));

  // Expand the two macros (repeat, bars) into plain layers.
  function expand(layers, data, issues) {
    const out = [];
    (Array.isArray(layers) ? layers : []).forEach((layer, li) => {
      if (!layer || typeof layer !== 'object') return;
      if (layer.type === 'repeat') {
        const over = String(layer.over || '');
        const list = over === 'metrics' ? (data.compare?.metrics || [])
          : over === 'factsA' || over === 'factsB' ? (data.versus?.[over === 'factsA' ? 'a' : 'b']?.facts || null)
            : (Array.isArray(data[over]) ? data[over] : null);
        if (!list) { issues.push({ rule: 'schema', msg: `repeat #${li + 1}: unknown collection "${over}"` }); return; }
        const from = Math.max(0, Number(layer.from) || 0);
        const count = Math.min(list.length - from, Math.max(0, Number(layer.count) || list.length));
        const cols = Math.max(1, Math.min(4, Number(layer.cols) || 1));
        const dx = Number(layer.dx) || 0;
        const dy = Number(layer.dy) || 0;
        const ox = Number(layer.x) || 0;
        const oy = Number(layer.y) || 0;
        for (let k = 0; k < count; k += 1) {
          const index = from + k;
          const item = { ...list[index], __of: over };
          const col = k % cols;
          const row = Math.floor(k / cols);
          // One column: each item steps by (dx, dy). Grid: col * dx across, row * dy down.
          const shiftX = cols > 1 ? ox + col * dx : ox + k * dx;
          const sy = cols > 1 ? oy + row * dy : oy + k * dy;
          const hi = over === 'rows' && data.highlight && data.highlight.index === index;
          // The highlighted row: a band behind the whole item, in $highlight.
          if (hi) {
            const boxes = (layer.layers || []).filter(ch => ch && typeof ch === 'object' && Number(ch.w) > 0 && Number(ch.h) > 0);
            if (boxes.length) {
              const x0 = Math.min(...boxes.map(ch => Number(ch.x) || 0)) + shiftX;
              const y0 = Math.min(...boxes.map(ch => Number(ch.y) || 0)) + sy;
              const x1 = Math.max(...boxes.map(ch => (Number(ch.x) || 0) + Number(ch.w))) + shiftX;
              const y1 = Math.max(...boxes.map(ch => (Number(ch.y) || 0) + Number(ch.h))) + sy;
              out.push({ type: 'shape', shape: 'rect', x: x0 - 12, y: y0 - 8, w: x1 - x0 + 24, h: y1 - y0 + 16, color: '$highlight', opacity: 0.24, group: `${over}-${index}`, rowHighlight: true });
            }
          }
          (layer.layers || []).forEach(child => {
            if (!child || typeof child !== 'object') return;
            // Per-item variants: a quote line ("onlyQuote": its quote mark) and the rest ("notQuote": a plain marker).
            if ((child.onlyQuote && !item.quote) || (child.notQuote && item.quote)) return;
            // An undated quote step has no date pill.
            if (item.quote && /^item\.date$/.test(String(child.bind || '')) && !clean(item.date)) return;
            const c = JSON.parse(JSON.stringify(child));
            delete c.onlyQuote; delete c.notQuote;
            // A quote line is set as the quote: role quote, the words as typed (never forced caps).
            if (item.quote && (c.type === 'text') && /^item(?:\.text)?$/.test(String(c.bind || ''))) { c.role = 'quote'; if (!c.box) c.case = 'as-is'; if (c.quoteStyle && typeof c.quoteStyle === 'object') Object.assign(c, c.quoteStyle); }
            delete c.quoteStyle;
            c.x = (Number(c.x) || 0) + shiftX;
            c.y = (Number(c.y) || 0) + sy;
            c.group = `${over}-${index}`;
            c.__item = item;
            c.__index = index;
            if (c.highlightFirst && k === 0 && c.highlightColor && !data.highlight) c.color = c.highlightColor;
            if (c.highlightRow && hi) c.color = '$highlight';
            delete c.highlightFirst; delete c.highlightColor; delete c.highlightRow;
            out.push(c);
          });
        }
        return;
      }
      if (layer.type === 'bars') {
        const over = layer.over === 'rows' ? 'rows' : 'stats';
        const list = (data[over] || []).filter(it => !Number.isNaN(num(it.value)));
        if (list.length < 2) { issues.push({ rule: 'empty-slot', msg: `bars #${li + 1}: needs 2+ numbers in ${over}` }); return; }
        if (over === 'stats' && list.length >= 3 && !comparableStats(list)) { issues.push({ rule: 'schema', msg: `bars #${li + 1}: these stats measure different things (${list.map(it => it.label).join(', ').slice(0, 80)}); one scale would mislead. Use separate stat cells instead` }); return; }
        const max = Math.max(...list.map(it => num(it.value))) || 1;
        const x = Number(layer.x) || SAFE; const y = Number(layer.y) || 400; const w = Number(layer.w) || W - SAFE * 2; const h = Number(layer.h) || 700;
        const gap = Number(layer.gap ?? 20);
        const rowH = Math.min(200, (h - gap * (list.length - 1)) / list.length);
        const labelW = Math.round(w * 0.34);
        const valueW = Math.round(w * 0.18);
        const barX = x + labelW + 16;
        const barW = w - labelW - valueW - 32;
        list.forEach((it, k) => {
          const index = (data[over] || []).indexOf(it);
          const item = { ...it, __of: over };
          const ry = Math.round(y + k * (rowH + gap));
          const len = Math.max(12, Math.round(barW * (num(it.value) / max)));
          const group = `${over}-${index}`;
          out.push({ type: 'text', role: 'label', bind: over === 'rows' ? 'item.name' : 'item.label', x, y: ry, w: labelW, h: rowH, font: 'display', size: Math.round(rowH * 0.42), minSize: 24, maxLines: 2, color: layer.labelColor || '$ink', align: 'left', valign: 'middle', group, __item: item, __index: index });
          out.push({ type: 'shape', shape: 'rect', x: barX, y: ry + rowH * 0.22, w: barW, h: rowH * 0.56, color: layer.track || '$bg2', group, track: true });
          out.push({ type: 'shape', shape: 'rect', x: barX, y: ry + rowH * 0.22, w: len, h: rowH * 0.56, color: k === 0 && layer.leadColor ? layer.leadColor : (layer.color || '$accent'), group, bar: { of: over, index, value: num(it.value), max } });
          out.push({ type: 'text', role: 'number', bind: 'item.value', x: x + w - valueW, y: ry, w: valueW, h: rowH, font: 'display', size: Math.round(rowH * 0.5), minSize: 24, maxLines: 1, color: layer.valueColor || '$accent', align: 'right', valign: 'middle', group, __item: item, __index: index });
        });
        return;
      }
      out.push(JSON.parse(JSON.stringify(layer)));
    });
    return out;
  }

  // spec: { structure, name, why, tone, layers }. opts: { palette (base colours: { colors, pair }), swipe }.
  // -> { scene, issues } (issues: what could not be filled; validate() adds the rest).
  function compile(spec, data, opts = {}) {
    const issues = [];
    const s = spec && typeof spec === 'object' ? spec : {};
    const tone = TONES.includes(s.tone) ? s.tone : 'dark';
    const palette = { ...paletteFor(opts.palette || {}, tone), ...(data.highlight?.color ? { highlight: data.highlight.color } : {}) };
    const map = tokenMap(palette);
    const expanded = expand(s.layers, data, issues);
    const photos = data.photos || [];
    const layers = [];
    let idn = 0;
    expanded.forEach((raw, i) => {
      const layer = { ...raw };
      const item = layer.__item || null;
      const index = layer.__index || 0;
      delete layer.__item; delete layer.__index;
      if (layer.type === 'logo' || layer.type === 'cutout') { issues.push({ rule: 'logo-placement', msg: `layer ${i + 1}: ${layer.type} layers are not allowed (the ES mark is placed by the editor)` }); return; }
      // Colours: tokens -> the tone's palette.
      COLOR_KEYS.forEach(key => { if (key in layer) { const c = resolveColor(layer[key], map); if (!c) issues.push({ rule: 'es-colours', msg: `layer ${i + 1}: colour "${String(layer[key]).slice(0, 20)}" is not a palette token` }); layer[key] = c || map.ink; } });
      if (layer.box && typeof layer.box === 'object') layer.box = { ...layer.box, color: resolveColor(layer.box.color || '$box', map) || map.box };
      if (layer.highlight && typeof layer.highlight === 'object') layer.highlight = { ...layer.highlight, color: resolveColor(layer.highlight.color || '$accent', map) || map.accent, words: (layer.highlight.words || []).map(upper) };
      if (layer.fill && Array.isArray(layer.fill.colors)) layer.fill = { ...layer.fill, colors: layer.fill.colors.map(c => resolveColor(c, map) || map.bg) };
      if (layer.border && typeof layer.border === 'object') layer.border = { ...layer.border, color: resolveColor(layer.border.color, map) || map.ink };
      // Text slots: filled from the data, word for word.
      if (layer.bind && (layer.type === 'text' || layer.type === 'pill')) {
        // The subject / team the server resolved prints only when the person typed that name.
        if (/^(?:subject|team)$/.test(String(layer.bind)) && !typedIn(data, lookup(data, layer.bind).value)) return;
        const hit = lookup(data, layer.bind, item, index);
        if (!hit.ok) { issues.push({ rule: 'empty-slot', msg: `layer ${i + 1}: "${layer.bind}" has no data` }); return; }
        layer.slot = item ? String(layer.bind).replace(/^item/, `${item.__of}.${index}`) : String(layer.bind);
        layer.text = applyCase(hit.value, caseFor(layer));
        if (hit.ordinal) layer.ordinal = true;
        if (hit.user) layer.user = true;
      } else if (layer.type === 'text' || layer.type === 'pill') {
        layer.text = applyCase(layer.text, caseFor(layer));
        layer.free = true;
      }
      if (layer.type === 'number') {
        const hit = layer.bind ? lookup(data, layer.bind, item, index) : { ok: Boolean(clean(layer.value)), value: clean(layer.value) };
        if (!hit.ok) { issues.push({ rule: 'empty-slot', msg: `layer ${i + 1}: number "${layer.bind || ''}" has no data` }); return; }
        const m = hit.value.match(/^([$£€#]?)\s*([\d.,]+)\s*(%|\+|[kKmMbB]\b)?\s*(.*)$/);
        layer.prefix = m ? m[1] : (layer.prefix || '');
        layer.value = m ? m[2] : hit.value;
        layer.suffix = m ? (m[3] || '') : (layer.suffix || '');
        if (layer.bind) layer.slot = item ? String(layer.bind).replace(/^item/, `${item.__of}.${index}`) : String(layer.bind);
        if (hit.ordinal) layer.ordinal = true;
        const lb = layer.labelBind ? lookup(data, layer.labelBind, item, index) : null;
        if (lb && lb.ok) { layer.label = upper(lb.value); layer.labelSlot = item ? String(layer.labelBind).replace(/^item/, `${item.__of}.${index}`) : layer.labelBind; } else if (layer.labelBind) layer.label = '';
        else layer.label = upper(layer.label || (m && m[4]) || '');
        delete layer.labelBind;
      }
      // Photo slots: the ES Image Pool's checked photos (never AI people).
      if (layer.type === 'photo') {
        const slot = String(layer.photo || '');
        let photo = null;
        if (slot === 'item' && item) photo = item.photo ? { url: item.photo } : null;
        else if (/^rows\.\d+$/.test(slot)) photo = data.rows?.[Number(slot.split('.')[1])]?.photo ? { url: data.rows[Number(slot.split('.')[1])].photo } : null;
        else if (/^subject(?:\.\d+)?$/.test(slot) || !slot) photo = photos[Number(slot.split('.')[1] || 0)] || null;
        if (!photo?.url) { issues.push({ rule: 'empty-slot', msg: `layer ${i + 1}: photo slot "${slot || 'subject'}" has no checked ES photo` }); return; }
        layer.photoSlot = slot === 'item' && item ? `${item.__of}.${index}` : (slot || 'subject');
        layer.src = photo.url;
        // A checked photo's own subject box (the vision check) beats a guessed point.
        if (photo.focus && (!layer.focus || isBox(photo.focus))) layer.focus = photo.focus;
        delete layer.photo;
      }
      delete layer.bind;
      delete layer.case;
      layer.id = `L${idn += 1}`;
      layers.push(layer);
    });
    const allowed = new Set([...(palette.allowed || []).map(normHex), ...Object.values(map).map(normHex)].filter(Boolean));
    const scene = {
      v: 1, kind: 'composed', archetype: 'ai-layout', archetypeName: clean(s.name) || (STRUCTURE_BY_ID[s.structure]?.name || 'New layout'),
      family: 'ai-layout', focal: clean(s.focal || ''), tone,
      layout: { structure: STRUCTURE_BY_ID[s.structure] ? s.structure : 'custom', name: clean(s.name).slice(0, 40) || STRUCTURE_BY_ID[s.structure]?.name || 'New layout', why: clean(s.why).slice(0, 160), base: opts.palette ? { colors: (opts.palette.colors || []).slice(0, 4), name: opts.palette.name || '', pair: opts.palette.pair || null } : null },
      size: { w: W, h: H },
      palette: { ...palette, allowed: [...allowed] },
      facts: (data.facts || []).map(f => ({ id: f.id, text: f.text, source: f.source })),
      swipe: Boolean(opts.swipe),
      layers,
    };
    return { scene, issues };
  }

  // ─── 5. Validate ─────────────────────────────────────────────────────────
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const isWordy = l => l.type === 'text' || l.type === 'number' || l.type === 'pill' || l.type === 'chart';
  function boxOf(l) {
    if (l.type === 'pill') {
      const est = Math.min(l.maxW || 700, (clean(l.text).length * (l.h || 52) * 0.5) + (l.h || 52) * 0.3);
      const x = l.align === 'right' ? (l.x || 0) + (l.maxW || est) - est : l.align === 'center' ? (l.x || 0) + ((l.maxW || est) - est) / 2 : (l.x || 0);
      return { x, y: l.y || 0, w: est, h: l.h || 52 };
    }
    return { x: l.x || 0, y: l.y || 0, w: l.w || l.maxW || 0, h: l.h || 0 };
  }
  // Where the words really sit (a text box is often taller than its lines).
  function inkBox(l) {
    const b = boxOf(l);
    if (l.type !== 'text') return b;
    const size = Number(l.size) || 60;
    const font = l.box ? 'pill' : l.font || 'display';
    const charW = size * (font === 'body' ? 0.5 : font === 'condensed' ? 0.46 : 0.42);
    const text = clean(l.text);
    let lines = 1;
    let fit = size;
    for (let k = 0; k < 40; k += 1) {
      const per = Math.max(1, Math.floor(b.w / (charW * fit / size)));
      lines = Math.ceil(text.length / per) || 1;
      const lh = (l.lineHeight || (font === 'body' ? 1.18 : 0.95)) * fit;
      if ((lines <= (l.maxLines || 3) && lines * lh <= b.h) || fit <= (l.minSize || 24)) break;
      fit *= 0.94;
    }
    const h = Math.min(b.h, lines * fit * (l.lineHeight || (font === 'body' ? 1.18 : 0.95)));
    const y = l.valign === 'bottom' ? b.y + b.h - h : l.valign === 'middle' ? b.y + (b.h - h) / 2 : b.y;
    return { x: b.x, y, w: b.w, h };
  }
  // Share of a horizontal band covered by content (12 x 8 samples).
  function fillOf(layers, y0, y1) {
    const boxes = layers.filter(l => l.type !== 'background' && !(l.type === 'shape' && ['vignette', 'grain', 'texture'].includes(l.shape)) && !(l.type === 'shape' && l.shape === 'gradient') && (l.opacity ?? l.fx?.opacity ?? 1) >= 0.3)
      .filter(l => !((l.w || 0) >= W * 0.95 && (l.h || 0) >= H * 0.95 && l.type === 'shape'))
      .map(l => (isWordy(l) ? inkBox(l) : boxOf(l)));
    let hit = 0; let total = 0;
    for (let i = 0; i < 12; i += 1) for (let j = 0; j < 8; j += 1) {
      const x = (i + 0.5) * W / 12; const y = y0 + (j + 0.5) * (y1 - y0) / 8;
      total += 1;
      if (boxes.some(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) hit += 1;
    }
    return hit / total;
  }
  // ─── The ES visual language (from our 14 Social templates and the ES board) ──
  //   photo-led: when checked photos exist they are placed (one per person, on
  //     that person's side) and cover >= 40% of the canvas, one layer per image
  //     (no ghost copies), faded only by a mist / gradient, never by opacity;
  //   headlines are ES pills (Acumin Black on solid boxes); name tags are pills;
  //   a headline gets a column wide enough for 2-4 pill lines;
  //   no dashboard look (floating tiles, thin vertical accent bars);
  //   big fields only in ES or team colours.
  const MIN_PHOTO_SHARE = 0.4;
  const NAME_SLOTS = /^(?:versus\.[ab]\.name|compare\.[ab]\.name|quotes\.\d+\.by)$/;
  function gradientAlpha(l, px, py) {
    const dir = l.dir || 'down';
    const t = dir === 'down' ? (py - l.y) / (l.h || 1) : dir === 'up' ? 1 - (py - l.y) / (l.h || 1) : dir === 'right' ? (px - l.x) / (l.w || 1) : 1 - (px - l.x) / (l.w || 1);
    const stops = (l.stops || [[0, 0], [1, 0.9]]).slice().sort((a, b) => a[0] - b[0]);
    if (t <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i += 1) {
      if (t <= stops[i][0]) { const [a0, v0] = stops[i - 1]; const [a1, v1] = stops[i]; return v0 + (v1 - v0) * ((t - a0) / ((a1 - a0) || 1)); }
    }
    return stops[stops.length - 1][1];
  }
  // How much of the canvas shows a photo (not covered by an opaque shape or a >= 75% mist).
  function photoShare(layers) {
    let shown = 0; let total = 0;
    const inside = (l, x, y) => x >= (l.x || 0) && x <= (l.x || 0) + (l.w || 0) && y >= (l.y || 0) && y <= (l.y || 0) + (l.h || 0);
    for (let i = 0; i < 24; i += 1) for (let j = 0; j < 30; j += 1) {
      const x = (i + 0.5) * W / 24; const y = (j + 0.5) * H / 30;
      total += 1;
      let photo = false;
      layers.forEach(l => {
        if (l.type === 'photo' && inside(l, x, y)) photo = (l.fx?.opacity ?? 1) >= 0.5;
        else if (l.type === 'shape' && inside(l, x, y)) {
          if (l.shape === 'gradient') { if (gradientAlpha(l, x, y) >= 0.75) photo = false; } else if (['rect', 'circle'].includes(l.shape) && (l.opacity ?? l.fx?.opacity ?? 1) >= 0.8) photo = false;
        } else if (l.type === 'text' && l.box && inside(l, x, y)) { /* pill rows are narrow: ignored */ }
      });
      if (photo) shown += 1;
    }
    return shown / total;
  }
  // ─── Faces and overlays (owner, 2026-11-30, the Wagler side-by-side) ─────
  //   FACE_RULE: no words over a person's face. The face zone of a subject photo
  //     is its checked subject box (the head: the top of the box), else the
  //     upper-middle third of the photo layer. In a two-photo split a headline
  //     pill goes in a band above or below the faces, or on the seam only where
  //     both faces are clear.
  //   OVERLAY_RULE: photos stay visible. Over a face the overlays (mists,
  //     gradients, see-through rects, a faded photo) average at most
  //     MAX_FACE_OVERLAY; at least MIN_CLEAR_PHOTO of each photo shows at
  //     <= MAX_FACE_OVERLAY (the 90% mist belongs on the text side only).
  const MAX_FACE_OVERLAY = 0.55;
  const MIN_CLEAR_PHOTO = 0.35;
  const isBox = f => Boolean(f && Number(f.w) > 0 && Number(f.h) > 0);
  const isSubjectPhoto = l => l.type === 'photo' && /^subject/.test(l.photoSlot || 'subject') && (l.w || 0) * (l.h || 0) >= W * H * 0.06;
  // Where a subject's face lands inside its photo layer (canvas coordinates).
  function faceZone(l, data = {}) {
    const x = l.x || 0; const y = l.y || 0; const w = l.w || 0; const h = l.h || 0;
    const photo = (data.photos || []).find(p => p && p.url === l.src) || {};
    const box = isBox(l.focus) ? l.focus : isBox(photo.focus) ? photo.focus : null;
    const clip = z => {
      const x0 = Math.max(x, z.x); const y0 = Math.max(y, z.y);
      const x1 = Math.min(x + w, z.x + z.w); const y1 = Math.min(y + h, z.y + z.h);
      return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0, from: z.from } : null;
    };
    if (box) {
      // The head: the top 45% of the subject box (at least 15% of the layer tall).
      const iw = Number(photo.width) || 0; const ih = Number(photo.height) || 0;
      const bh = Math.max(Number(box.h) * 0.45, 0.15);
      if (iw && ih) {
        // Mirrors the composer's cover crop (frameup-compose.js coverRect, box case).
        const scale = Math.max(w / iw, h / ih);
        const sw = w / scale; const sh = h / scale;
        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const bx = box.x * iw; const bw = box.w * iw; const by = box.y * ih; const bH = box.h * ih;
        const hx = (Number.isFinite(box.fx) ? box.fx : box.x + box.w / 2) * iw;
        const hy = (Number.isFinite(box.fy) ? box.fy : box.y + box.h * 0.18) * ih;
        let sx = hx - sw / 2; if (bw <= sw) sx = clamp(sx, bx + bw - sw, bx);
        let sy = hy - sh * 0.36; if (bH <= sh) sy = clamp(sy, by + bH - sh, by); else sy = clamp(by - sh * 0.04, hy - sh * 0.45, hy - sh * 0.12);
        sx = clamp(sx, 0, Math.max(0, iw - sw)); sy = clamp(sy, 0, Math.max(0, ih - sh));
        return clip({ x: x + (bx - sx) * scale, y: y + (by - sy) * scale, w: bw * scale, h: Math.max(bH * 0.45, sh * 0.15) * scale, from: 'box' });
      }
      return clip({ x: x + box.x * w, y: y + box.y * h, w: box.w * w, h: bh * h, from: 'box' });
    }
    return clip({ x: x + w / 3, y, w: w / 3, h: h / 3, from: 'third' });
  }
  // The words' real extent: a centred or right-aligned headline is narrower than its box.
  function wordsBox(l) {
    const b = isWordy(l) ? inkBox(l) : boxOf(l);
    if (l.type !== 'text' || !l.align || l.align === 'left') return b;
    const size = Number(l.size) || 60;
    const font = l.box ? 'pill' : l.font || 'display';
    const charW = size * (font === 'body' ? 0.5 : font === 'condensed' ? 0.46 : 0.42);
    const text = clean(l.text);
    const lineH = size * (l.lineHeight || 0.95);
    const lines = Math.max(1, Math.min(l.maxLines || 4, Math.round(b.h / lineH) || 1));
    const wide = Math.min(b.w, Math.ceil(text.length / lines) * charW + (l.box ? size * 0.5 : 0));
    const x = l.align === 'center' ? b.x + (b.w - wide) / 2 : b.x + b.w - wide;
    return { x, y: b.y, w: wide, h: b.h };
  }
  // How dark the overlays above a photo layer are at a point (0 = clear, 1 = hidden).
  function overlayAt(L, at, px, py) {
    const p = L[at];
    const inside = (l, x, y) => x >= (l.x || 0) && x <= (l.x || 0) + (l.w || 0) && y >= (l.y || 0) && y <= (l.y || 0) + (l.h || 0);
    let d = 1 - Math.max(0, Math.min(1, p.fx?.opacity ?? 1));
    for (let k = at + 1; k < L.length; k += 1) {
      const l = L[k];
      if (l.type !== 'shape') continue;
      const op = Math.max(0, Math.min(1, l.opacity ?? l.fx?.opacity ?? 1));
      let a = 0;
      if (l.shape === 'vignette') a = op * 0.5;
      else if (!inside(l, px, py)) continue;
      else if (l.shape === 'gradient') a = gradientAlpha(l, px, py) * op;
      else if (['rect', 'circle'].includes(l.shape)) {
        if (op >= 0.95) return null; // a solid band: no photo shows here (photoShare counts it)
        a = op;
      }
      d = 1 - (1 - d) * (1 - a);
    }
    return d;
  }
  function facesAndOverlays(scene, data, errors, warnings) {
    const L = scene.layers || [];
    const subjects = L.map((l, i) => ({ l, i })).filter(x => isSubjectPhoto(x.l));
    if (!subjects.length) return;
    const split = subjects.length >= 2;
    const who = l => {
      const ph = (data.photos || []).find(p => p && p.url === l.src);
      if (ph?.person) return ph.person;
      if (l.photoSlot === 'subject.1') return versusName(data, 'b');
      return data.versus ? versusName(data, 'a') : (data.subject || 'the subject');
    };
    subjects.forEach(({ l: p, i }) => {
      const zone = faceZone(p, data);
      // FACE_RULE: words never cover a face.
      if (zone) {
        L.forEach((t, k) => {
          if (k <= i || !isWordy(t)) return;
          const b = wordsBox(t);
          const ov = overlap(b, zone);
          if (ov <= 0 || ov / (Math.min(b.w * b.h, zone.w * zone.h) || 1) < 0.04) return;
          // The head itself (the top of a checked subject box) is the hard line.
          const head = zone.from === 'box' ? { ...zone, h: zone.h * 0.55 } : null;
          const onHead = head && overlap(b, head) / (Math.min(b.w * b.h, head.w * head.h) || 1) >= 0.04;
          const msg = `${t.id || `#${k + 1}`} ${t.role || t.type} covers ${who(p)}'s face (${zone.from === 'box' ? 'the photo\'s subject box' : 'the upper-middle third of the photo'}, y ${Math.round(zone.y)}-${Math.round(zone.y + zone.h)}, x ${Math.round(zone.x)}-${Math.round(zone.x + zone.w)}): ${split ? 'in a two-photo split put the headline in a band above or below the faces, or on the seam only where both faces are clear' : 'move the words below the face or onto a solid band'}`;
          // A covered face is an error on every layout whose photo has a checked
          // subject box (owner, 2026-12-05: headline pills over a chin shipped as
          // warnings); a guessed face zone (no box) stays a warning.
          if (split || onHead) errors.push({ rule: 'es-face', msg }); else warnings.push({ rule: 'es-face', msg });
        });
      }
      // OVERLAY_RULE: the photo stays visible; the dark mist belongs on the text side.
      const x0 = Math.max(0, p.x || 0); const y0 = Math.max(0, p.y || 0);
      const x1 = Math.min(W, (p.x || 0) + (p.w || 0)); const y1 = Math.min(H, (p.y || 0) + (p.h || 0));
      if (x1 <= x0 || y1 <= y0) return;
      let shown = 0; let clear = 0; let faceSum = 0; let faceN = 0;
      for (let a = 0; a < 12; a += 1) for (let c = 0; c < 16; c += 1) {
        const px = x0 + (a + 0.5) * (x1 - x0) / 12; const py = y0 + (c + 0.5) * (y1 - y0) / 16;
        const dk = overlayAt(L, i, px, py);
        if (dk == null) continue;
        shown += 1;
        if (dk <= MAX_FACE_OVERLAY) clear += 1;
      }
      if (zone) for (let a = 0; a < 6; a += 1) for (let c = 0; c < 6; c += 1) {
        const dk = overlayAt(L, i, zone.x + (a + 0.5) * zone.w / 6, zone.y + (c + 0.5) * zone.h / 6);
        faceSum += dk == null ? 1 : dk; faceN += 1;
      }
      const face = faceN ? faceSum / faceN : 0;
      if (faceN && face > MAX_FACE_OVERLAY + 0.01) errors.push({ rule: 'es-overlay', msg: `${p.id}: the overlay over ${who(p)}'s face is ${Math.round(face * 100)}% dark (max ${Math.round(MAX_FACE_OVERLAY * 100)}%): keep mists and gradients on the text side, start them below the face, no see-through dark rects or faded photos over people` });
      const share = shown ? clear / shown : 0;
      if (shown && share < MIN_CLEAR_PHOTO) errors.push({ rule: 'es-overlay', msg: `${p.id}: only ${Math.round(share * 100)}% of ${who(p)}'s photo shows clearly (overlay <= ${Math.round(MAX_FACE_OVERLAY * 100)}%; need ${Math.round(MIN_CLEAR_PHOTO * 100)}%): too dark, lighten or shorten the mist and keep it on the text side` });
    });
  }
  function fieldColours(scene) {
    const p = scene.palette || {};
    const map = tokenMap(p);
    return new Set([...['bg', 'bg2', 'deep', 'mist', 'paper', 'accent', 'accent2', 'box', 'tag', 'black', 'white', 'es-blue', 'es-navy', 'paperInk', 'ink'].map(k => normHex(map[k])), ...(p.base || []).map(normHex), ...(scene.layout?.base?.colors || []).map(normHex), '#EBEAE6', '#F4F2EE', '#E8E8E8', '#111111', '#0A0807'].filter(Boolean));
  }
  function esLook(scene, data, errors) {
    const L = scene.layers || [];
    const add = (rule, msg) => errors.push({ rule, msg });
    const photos = (data.photos || []).filter(p => p && p.url && p.verified !== false);
    const photoLayers = L.filter(l => l.type === 'photo');
    const ranked = (data.rows || []).length >= 3 || /^(?:ranked-photo-list|podium)$/.test(scene.layout?.structure || '');
    // Photos: placed when they exist.
    if (photos.length && !ranked) {
      const subjectLayers = photoLayers.filter(l => /^subject/.test(l.photoSlot || 'subject'));
      const rightOnly = Boolean(data.versus && data.photos?.[0]?.missing);
      if (!subjectLayers.length) add('es-photo', `checked photos of ${photos.map(p => p.person || p.title).filter(Boolean).slice(0, 2).join(' and ') || 'the subject'} are available: place them (photo ${rightOnly ? '"subject.1" on versus.b\'s side' : `"subject"${photos.length > 1 && data.versus ? ' and "subject.1"' : ''}`}), photo-led like our templates`);
      if (data.versus && photos.length >= 2) {
        const pa = photoLayers.find(l => l.photoSlot === 'subject');
        const pb = photoLayers.find(l => l.photoSlot === 'subject.1');
        if (!pa || !pb) add('es-photo', 'two people, two checked photos: place one per person (photo "subject" on versus.a\'s side, "subject.1" on versus.b\'s side)');
        else if (pa.src === pb.src) add('es-photo', 'both sides show the same photo: each side shows its own person');
        else {
          const ca = { x: pa.x + pa.w / 2, y: pa.y + pa.h / 2 };
          const cb = { x: pb.x + pb.w / 2, y: pb.y + pb.h / 2 };
          const horizontal = Math.abs(ca.x - cb.x) >= Math.abs(ca.y - cb.y);
          const side = (pt) => (horizontal ? (pt.x < (ca.x + cb.x) / 2 ? 'a' : 'b') : (pt.y < (ca.y + cb.y) / 2 ? 'a' : 'b'));
          const flip = horizontal ? ca.x > cb.x : ca.y > cb.y;
          ['a', 'b'].forEach(k => {
            const name = L.find(l => l.slot === `versus.${k}.name`);
            if (!name) return;
            const b = boxOf(name);
            let got = side({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
            if (flip) got = got === 'a' ? 'b' : 'a';
            if (got !== k) add('es-photo', `${versusName(data, k)}'s name is on the other person's photo side: each name sits on its own photo's side`);
          });
        }
      }
      const share = photoShare(L);
      // Two people with one checked photo: that one fills its own side (half the bar).
      const need = data.versus && photos.length < 2 ? MIN_PHOTO_SHARE / 2 : MIN_PHOTO_SHARE;
      if (subjectLayers.length && share < need) add('es-photo', `photos cover ${Math.round(share * 100)}% of the canvas (ES posts are photo-led: at least ${Math.round(need * 100)}%; a mist that hides the photo doesn't count)`);
    }
    // One layer per image (no ghost copies), no half-faded photo boxes.
    const seen = new Map();
    photoLayers.forEach(l => {
      if (!l.src) return;
      // Ghost copies: the same subject photo twice (row photos are one person each).
      if (/^(?:rows|item)/.test(l.photoSlot || '')) return;
      const other = seen.get(l.src);
      if (other && !((other.blur || 0) >= 8 || (l.blur || 0) >= 8)) add('es-photo', `${l.id}: the same photo is drawn twice (${other.id} and ${l.id}); use one photo layer with a mist or gradient`);
      seen.set(l.src, l);
      const full = (l.w || 0) >= W * 0.95 && (l.h || 0) >= H * 0.6;
      if ((l.fx?.opacity ?? 1) < 0.85 && !full && !(l.blur >= 8)) add('es-photo', `${l.id}: a half-faded photo box; show the photo fully and fade it with a mist`);
    });
    // Headlines and name tags are ES pills; a headline gets room for 2-4 lines.
    L.filter(l => l.role === 'headline' && l.type === 'text').forEach(l => {
      if (!l.box) add('es-pill', `${l.id}: headlines are ES pills (Acumin Black on solid boxes: "font":"pill","box":{"color":"$box"}), not plain text`);
      const chars = clean(l.text).length;
      const perLine = Math.max(1, Math.floor((l.w || 0) / (84 * 0.5)));
      const lines = Math.ceil(chars / perLine);
      // A narrow column only: a full-width headline is the person's words, set as large as it fits.
      if (lines > 4 && (l.w || 0) < 900) add('es-headline', `${l.id}: the headline needs ${lines} pill lines in a ${Math.round(l.w || 0)}px column; give it a column of at least ${Math.ceil(chars / 4) * 42}px (2-4 lines)`);
    });
    L.filter(l => NAME_SLOTS.test(l.slot || '') && !(l.type === 'pill' || l.box)).forEach(l => add('es-pill', `${l.id}: name tags are ES pills ("type":"pill")`));
    // No dashboard look.
    const shapes = L.filter(l => l.type === 'shape' && l.shape === 'rect' && !l.bar && !l.track);
    const bars = shapes.filter(l => (l.w || 0) <= 16 && (l.h || 0) >= 30 && (l.h || 0) <= 400);
    const tiles = shapes.filter(l => {
      const area = (l.w || 0) * (l.h || 0);
      const edges = [(l.x || 0) <= 1, (l.y || 0) <= 1, (l.x || 0) + (l.w || 0) >= W - 1, (l.y || 0) + (l.h || 0) >= H - 1].filter(Boolean).length;
      return area >= W * H * 0.02 && area <= W * H * 0.35 && edges < 2 && (l.h || 0) >= 60;
    });
    if (bars.length >= 2) add('es-look', `thin accent bars (${bars.map(l => l.id).slice(0, 4).join(', ')}) read as a dashboard, not an ES post: use pills, dots or numerals`);
    if (tiles.length >= 3) add('es-look', `${tiles.length} floating tiles (${tiles.map(l => l.id).slice(0, 4).join(', ')}) read as a dashboard card: build on full-bleed photos, mists and solid bands`);
    // Big fields: ES or team colours only.
    const fields = fieldColours(scene);
    const big = [...L.filter(l => l.type === 'background').flatMap(l => (l.fill?.colors || []).map(c => ({ l, c }))), ...shapes.filter(l => (l.w || 0) * (l.h || 0) >= W * H * 0.2).map(l => ({ l, c: l.color }))];
    big.forEach(({ l, c }) => { const h = normHex(c); if (h && fields.size && !fields.has(h)) add('es-colours', `${l.id || l.type}: a big field in ${h}; fields are ES colours or the team's own ($bg, $bg2, $deep, $mist, $paper, $box, $accent)`); });
  }
  const versusName = (data, k) => data.versus?.[k]?.name || (k === 'a' ? 'the left player' : 'the right player');
  const tag = (l, i) => `${l.id || `#${i + 1}`} ${l.type}${l.role ? `:${l.role}` : ''}${l.slot ? ` [${l.slot}]` : ''}`;
  // The text the person wrote that must reach the design, each piece exactly once.
  function requiredSlots(data = {}) {
    const need = [];
    if (data.headline) need.push({ slot: 'headline', text: data.headline });
    if (data.body) need.push({ slot: 'body', text: data.body });
    if (data.timeline?.length >= 2) data.timeline.slice(0, 8).forEach((t, i) => need.push({ slot: `timeline.${i}`, text: t.text, alt: data.bullets?.[i] ? `bullets.${i}` : '' }));
    else (data.bullets || []).slice(0, 8).forEach((b, i) => need.push({ slot: `bullets.${i}`, text: b.text }));
    (data.quotes || []).slice(0, 2).forEach((q, i) => need.push({ slot: `quotes.${i}`, text: q.text }));
    (data.rows || []).forEach((r, i) => need.push({ slot: `rows.${i}`, text: r.name, field: 'name' }));
    // A ranking's values are its point: when every row has one, every value shows.
    if ((data.rows || []).length && data.rows.every(r => r.value)) data.rows.forEach((r, i) => need.push({ slot: `rows.${i}.value`, text: r.value, value: true }));
    if (data.compare) {
      need.push({ slot: 'compare.a', text: data.compare.a.name, field: 'name' }, { slot: 'compare.b', text: data.compare.b.name, field: 'name' });
      data.compare.metrics.forEach((m, i) => need.push({ slot: `compare.metrics.${i}`, text: m.label, field: 'label', soft: true }));
    }
    (data.schedule || []).forEach((s, i) => need.push({ slot: `schedule.${i}`, text: s.what, field: 'what' }));
    if (data.sidesGiven) data.sides.forEach((sd, i) => need.push({ slot: `sides.${i}`, text: sd.text }));
    if (data.versus) {
      ['a', 'b'].forEach(k => {
        const v = data.versus[k];
        if (v.name) need.push({ slot: `versus.${k}`, text: v.name, field: 'name' });
        v.facts.forEach((f, i) => need.push({ slot: `facts${k.toUpperCase()}.${i}`, text: f.text, alt: `versus.${k}.facts.${i}` }));
      });
    }
    return need;
  }
  // A list reads in the brief's order: item k+1 sits below item k (or at the
  // top of the next column). A lead-in ending in ":" is followed by its line
  // (the quote), never set after it or apart from it.
  const ORDERED = ['bullets', 'timeline', 'factsA', 'factsB', 'schedule', 'sides'];
  function readingOrder(L) {
    const out = [];
    ORDERED.forEach(coll => {
      const at = new Map();
      L.forEach(l => {
        const m = String(l.slot || '').match(new RegExp(`^${coll}\\.(\\d+)(?:\\.(?:text|what))?$`));
        if (!m || !(l.type === 'text' || l.type === 'pill')) return;
        const b = boxOf(l);
        const i = Number(m[1]);
        if (!at.has(i) || b.y < at.get(i).y) at.set(i, b);
      });
      const idx = [...at.keys()].sort((x, y) => x - y);
      for (let k = 1; k < idx.length; k += 1) {
        const a = at.get(idx[k - 1]); const b = at.get(idx[k]);
        const below = b.y >= a.y + 4;
        const sameRow = Math.abs(b.y - a.y) < 40 && b.x > a.x;
        const nextCol = b.x >= a.x + Math.min(a.w, 300) * 0.8;
        if (!below && !sameRow && !nextCol) out.push({ rule: 'reading-order', msg: `${coll}.${idx[k]} is placed before ${coll}.${idx[k - 1]}: lines read in the brief's order, top to bottom (a line ending in ":" is followed by the next line)` });
      }
    });
    return out;
  }
  const slotBase = slot => String(slot || '').replace(/\.(?:text|name|what|label)$/, '');

  function validate(scene, data = {}, opts = {}) {
    const errors = [];
    const warnings = [];
    if (!scene || !Array.isArray(scene.layers)) return { ok: false, errors: [{ rule: 'schema', msg: 'not a scene' }], warnings, scene };
    const L = scene.layers;
    if (!L.length) errors.push({ rule: 'schema', msg: 'no layers' });
    if (L.length > MAX_LAYERS) errors.push({ rule: 'schema', msg: `${L.length} layers (at most ${MAX_LAYERS}: use fewer decorative shapes)` });
    if (scene.size?.w !== W || scene.size?.h !== H) errors.push({ rule: 'canvas-size', msg: `canvas must be ${W}x${H}` });
    if (!L.some(l => l.type === 'background')) errors.push({ rule: 'schema', msg: 'the first layer must be a background' });
    const allowed = new Set((scene.palette?.allowed || []).map(normHex));
    L.forEach((l, i) => {
      const t = tag(l, i);
      if (!TYPES.includes(l.type)) { errors.push({ rule: 'schema', msg: `${t}: unknown type` }); return; }
      if (l.type !== 'background') {
        ['x', 'y', 'w', 'h'].forEach(k => { if (l.type !== 'pill' || k !== 'w') if (l[k] != null && !Number.isFinite(Number(l[k]))) errors.push({ rule: 'schema', msg: `${t}: ${k} is not a number` }); });
        const b = boxOf(l);
        if (!(l.type === 'shape' && ['vignette', 'grain', 'texture'].includes(l.shape)) && (b.w <= 0 || b.h <= 0)) errors.push({ rule: 'schema', msg: `${t}: needs a width and height` });
        if (b.x < -W * 0.25 || b.y < -H * 0.25 || b.x + b.w > W * 1.25 || b.y + b.h > H * 1.25) errors.push({ rule: 'bounds', msg: `${t}: far outside the canvas` });
      }
      if (l.type === 'shape' && l.shape && !SHAPES.includes(l.shape)) errors.push({ rule: 'schema', msg: `${t}: shape "${l.shape}" is not one of ${SHAPES.join(', ')}` });
      if (l.font && !FONTS.includes(l.font)) errors.push({ rule: 'es-fonts', msg: `${t}: font "${l.font}" is not an ES font (display, condensed, body or pill)` });
      ['fontFamily', 'stroke', 'outline', 'textStroke'].forEach(k => { if (k in l) errors.push({ rule: 'es-fonts', msg: `${t}: "${k}" is not allowed` }); });
      if ((l.type === 'text') && Number(l.size) && Number(l.size) < MIN_TYPE) errors.push({ rule: 'legibility', msg: `${t}: ${l.size}px is too small (min ${MIN_TYPE}px)` });
      if (l.type === 'text' && Number(l.minSize) && Number(l.minSize) < MIN_TYPE) l.minSize = MIN_TYPE;
      // Colours: from the palette only.
      const cols = [...COLOR_KEYS.map(k => l[k]), l.box?.color, l.highlight?.color, l.border?.color, ...(l.fill?.colors || [])].filter(c => typeof c === 'string' && c && !/^rgba?\(/i.test(c));
      cols.forEach(c => { if (allowed.size && !allowed.has(normHex(c))) errors.push({ rule: 'es-colours', msg: `${t}: ${c} is not an ES / team palette colour` }); });
      if (isWordy(l)) {
        const b = boxOf(l);
        if (b.x < SAFE - 1 || b.y < SAFE - 1 || b.x + b.w > W - SAFE + 1 || b.y + b.h > H - SAFE + 1) errors.push({ rule: 'safe-area', msg: `${t}: outside the 50px safe area (box ${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)})` });
        if (overlap(b, ZONES.logoRight) > 0 || overlap(b, ZONES.logoLeft) > 0) errors.push({ rule: 'logo-zone', msg: `${t}: words in a logo corner (keep x 222-858 or start at y >= ${CONTENT_TOP})` });
        if (overlap(b, ZONES.swipe) > 0) errors.push({ rule: 'swipe-zone', msg: `${t}: words over the swipe button zone (bottom-right ${ZONES.swipe.x},${ZONES.swipe.y})` });
        const words2 = clean(l.text || l.value || '');
        if (l.type !== 'number' && !words2) errors.push({ rule: 'empty-slot', msg: `${t}: no text` });
        if (PLACEHOLDER_RE.test(words2)) errors.push({ rule: 'placeholder', msg: `${t}: placeholder text "${words2.slice(0, 40)}"` });
      }
    });
    // Words never sit on other words.
    const wordy = L.map((l, i) => ({ l, i, b: boxOf(l) })).filter(x => isWordy(x.l) && x.b.w > 0 && x.b.h > 0);
    for (let a = 0; a < wordy.length; a += 1) {
      for (let c = a + 1; c < wordy.length; c += 1) {
        const A = wordy[a]; const B = wordy[c];
        const ov = overlap(A.b, B.b);
        const small = Math.min(A.b.w * A.b.h, B.b.w * B.b.h) || 1;
        if (ov / small > 0.12) errors.push({ rule: 'overlap', msg: `${tag(A.l, A.i)} and ${tag(B.l, B.i)} overlap` });
      }
    }
    // Legibility: sentences readable on a phone.
    L.forEach((l, i) => {
      if (l.type !== 'text' || !['body', 'quote'].includes(l.role)) return;
      if (Number(l.size) && Number(l.size) < MIN_BODY) errors.push({ rule: 'legibility', msg: `${tag(l, i)}: ${l.size}px sentences are too small on a phone (min ${MIN_BODY}px; give the text more room)` });
      if (Number(l.minSize) && Number(l.minSize) < MIN_BODY_FIT) l.minSize = MIN_BODY_FIT;
    });
    L.forEach((l, i) => { if (l.type === 'number' && l.label && Number(l.labelSize) && Number(l.labelSize) < 24) errors.push({ rule: 'legibility', msg: `${tag(l, i)}: label ${l.labelSize}px (min 24px)` }); });
    // Balance: the whole 1080x1350 is used; no empty lower third.
    const lower = fillOf(L, 0.62 * H, H - SAFE - 30);
    if (lower < MIN_LOWER_FILL) errors.push({ rule: 'balance', msg: `the lower third is ${Math.round(lower * 100)}% filled (min ${Math.round(MIN_LOWER_FILL * 100)}%): scale type and blocks to fill the canvas, spread rows down to y~1200, or add a photo band` });
    // The ES look (owner, 2026-11-30: "it still didn't come in ES style").
    esLook(scene, data, errors);
    facesAndOverlays(scene, data, errors, warnings);
    // The person's words: every piece there, exactly as written, once.
    const userText = requiredSlots(data);
    const bound = L.filter(l => l.slot);
    userText.forEach(need => {
      const uses = bound.filter(l => slotBase(l.slot) === need.slot || (need.alt && slotBase(l.slot) === need.alt) || (need.field && l.slot === `${need.slot}.${need.field}`));
      const free = L.filter(l => l.free && norm(l.text) === norm(need.text));
      const count = uses.length + free.length;
      if (!count && !need.soft) errors.push({ rule: 'user-text', msg: `missing ${need.slot}: "${need.text.slice(0, 60)}" must appear word for word` });
      // Each piece of the person's copy once (a repeated title or quote reads
      // as a mistake): the same slot field bound twice, or bound and also
      // written as free text. (A side's label and its text are two fields.)
      const perSlot = new Map();
      uses.forEach(l => perSlot.set(l.slot, (perSlot.get(l.slot) || 0) + 1));
      const repeats = Math.max(0, ...perSlot.values()) + (uses.length ? free.length : Math.max(0, free.length - 1) + (free.length ? 1 : 0));
      if (repeats > 1 && !need.soft) errors.push({ rule: 'user-text', msg: `${need.slot} appears ${repeats} times ("${need.text.slice(0, 40)}"); show it once` });
    });
    // Every line of the brief prints (data.lines, the slide's own copy as the
    // person wrote it), whatever slot it went to: a line an upstream read lost
    // is caught here, on every lane (owner, 2026-12-05: the quote went missing).
    if (data.lines?.length) {
      const printed = new Set(words(L.filter(isWordy).map(l => (l.type === 'number' ? `${l.prefix || ''}${l.value || ''}${l.suffix || ''} ${l.label || ''}` : String(l.text || ''))).join(' ')));
      data.lines.forEach(line => {
        const want = words(line).filter(w => w.length > 1);
        const miss = want.filter(w => !printed.has(w));
        if (want.length && miss.length > (want.length > 10 ? 1 : 0)) errors.push({ rule: 'user-text', msg: `the brief's line "${clean(line).slice(0, 70)}" is missing: every line of the brief prints, in order` });
      });
    }
    // No words printed twice: a layer whose text holds another layer's whole
    // line (a body that joins the stats printed beside it) repeats the copy.
    {
      const said = L.map((l, i) => ({ l, i, n: words(l.type === 'number' ? `${l.prefix || ''}${l.value || ''}${l.suffix || ''} ${l.label || ''}` : String(l.text || '')).join(' ') })).filter(o => isWordy(o.l) && !o.l.marker && o.n.length >= 12);
      said.forEach(a => said.forEach(b => {
        if (a.i >= b.i || a.n === b.n) return;
        const [long, short] = a.n.length >= b.n.length ? [a, b] : [b, a];
        // (Before / after phrases read out of the headline itself are its parts by design.)
        if (long.l.role === 'headline' && /^sides\./.test(short.l.slot || '') && !data.sidesGiven) return;
        if (` ${long.n} `.includes(` ${short.n} `) && !errors.some(e => e.rule === 'repeat' && e.msg.includes(tag(long.l, long.i)))) errors.push({ rule: 'repeat', msg: `${tag(long.l, long.i)} repeats "${clean(short.l.text || short.l.label || '').slice(0, 40)}", already printed by ${tag(short.l, short.i)}; print each line once` });
      }));
    }
    readingOrder(L).forEach(e => errors.push(e));
    bound.filter(l => l.user && (l.type === 'text' || l.type === 'pill')).forEach((l, i) => {
      const hit = lookup(data, slotForLookup(l.slot));
      if (hit.ok && norm(l.text) !== norm(hit.value)) errors.push({ rule: 'user-text', msg: `${tag(l, i)}: the person's words were changed` });
    });
    // Free text: the brief's own words (exact), or short design copy that never rewords them.
    const briefN = norm(data.brief || '');
    const sentences = [data.headline, ...(data.bullets || []).map(b => b.text), ...(data.quotes || []).map(q => q.text), ...(data.timeline || []).map(t => t.text)].filter(Boolean);
    L.filter(l => l.free && (l.type === 'text' || l.type === 'pill')).forEach((l, i) => {
      const n = norm(l.text);
      if (!n) return;
      if (briefN.includes(n)) return;
      if (l.role === 'headline' && data.headline) errors.push({ rule: 'user-text', msg: `${tag(l, i)}: the brief has its own headline; bind "headline" instead of writing one` });
      const kw = new Set(keyWords(l.text));
      const reworded = sentences.find(sn => {
        const sk = keyWords(sn);
        if (!sk.length || kw.size < 3) return false;
        const shared = sk.filter(w => kw.has(w)).length;
        return shared / Math.min(kw.size, sk.length) >= 0.6;
      });
      if (reworded) errors.push({ rule: 'user-text', msg: `${tag(l, i)}: rewords the person's text ("${reworded.slice(0, 40)}"); bind its slot instead` });
      if (words(l.text).length > 9) errors.push({ rule: 'copy', msg: `${tag(l, i)}: design copy is ${words(l.text).length} words (max 9); use the brief's own text through a slot` });
    });
    // Numbers: only from the brief or the cited research.
    const factDigits = new Set((data.facts || []).flatMap(f => digitsIn(f.text)));
    L.filter(isWordy).forEach((l, i) => {
      if (l.ordinal) return;
      const text = l.type === 'number' ? `${l.prefix || ''}${l.value || ''}${l.suffix || ''} ${l.label || ''}` : String(l.text || '');
      const stray = digitsIn(text).filter(d => !factDigits.has(d));
      if (stray.length) errors.push({ rule: 'numbers', msg: `${tag(l, i)}: "${stray.join(', ')}" is not a number from the brief or the research` });
    });
    // Run the composer's own ES gate too (it applies its small fixes in place).
    const C = compose();
    let fixes = [];
    if (C && opts.gate !== false) {
      const gate = C.checkScene(scene, { facts: scene.facts || data.facts || [] });
      fixes = gate.fixes || [];
      (gate.errors || []).forEach(e => { if (e.rule === 'composition' && /too many layers/.test(e.msg)) return; if (!errors.some(x => x.msg === e.msg)) errors.push({ rule: e.rule, msg: e.msg }); });
    }
    return { ok: !errors.length, errors, warnings, fixes, scene };
  }
  const slotForLookup = slot => String(slot || '');

  // ─── 5b. Post-layout QA and auto-repair (owner, 2026-12-05) ──────────────
  // The senior designer's last pass, deterministic, on every layout before it
  // is shown: the server runs it with estimated text metrics (estimateFit),
  // the page again with the renderer's own (frameup-compose fitText). It
  //   - keeps sentences in their typed case (caps only for headlines, labels,
  //     names and short lines) and at a readable size;
  //   - lays every single-column list (bullets, steps, a side's facts) out from
  //     its measured heights: type scaled within limits to fill the room, equal
  //     gaps, the block anchored low when it floats over a photo (with its
  //     headline), centred in its panel otherwise;
  //   - binds markers to their item: one marker system per item (a dot OR a
  //     number), each on its item's first line, the rule from the first marker
  //     to the last;
  //   - matches a mist to the panel it fades into (no hard seam);
  //   - reports what it cannot fix (an empty lower band, text that is cut off)
  //     as problems: the layout is then dropped for the next one.
  // -> { scene, fixes: [names], problems: [{ rule, msg }] }
  const STACK_COLLS = ['bullets', 'timeline', 'factsA', 'factsB', 'schedule'];
  const STACK_END = 1212;               // a list over the swipe zone's column ends here
  const STACK_END_CLEAR = 1290;         // ...one that stays left of it may run lower
  const MAX_GROW = 1.6;
  // How big list type may grow: sentences less than short lines, fewer items more.
  const capFor = (n, sentence, font) => (font === 'body' ? (n <= 3 ? 58 : 50) : sentence ? (n <= 3 ? 80 : n <= 5 ? 66 : 56) : (n <= 3 ? 104 : n <= 5 ? 88 : 72));
  const DEAD_BAND = 190;                // an empty lower band taller than this (14%) is a fault
  const isSentence = t => { const c = clean(t); return words(c).length >= 7 || c.length > 44; };
  // Average glyph widths (em) of the ES faces, caps and mixed case, calibrated
  // against the renderer (frameup-compose fitText, Acumin / Roboto).
  const CHAR_W = { display: { caps: 0.42, mixed: 0.41 }, condensed: { caps: 0.52, mixed: 0.48 }, body: { caps: 0.62, mixed: 0.5 }, pill: { caps: 0.45, mixed: 0.45 } };
  function estimateFit(layer) {
    const font = layer.box ? 'pill' : (layer.font || 'display');
    const raw = clean(layer.text);
    const text = font === 'pill' ? raw.toUpperCase() : raw;
    const caps = text === text.toUpperCase();
    const ratio = (CHAR_W[font] || CHAR_W.display)[caps ? 'caps' : 'mixed'];
    const lh = layer.lineHeight || (font === 'body' || font === 'condensed' ? 1.18 : 0.9);
    const maxLines = layer.maxLines || 3;
    const tokens = text.split(' ').filter(Boolean);
    const box = Boolean(layer.box);
    const lay = size => {
      const cw = size * ratio;
      const avail = (Number(layer.w) || Number(layer.maxW) || 0) - (box ? size * 0.55 : 0);
      let n = 1; let line = 0;
      for (const t of tokens) {
        const tw = t.length * cw;
        if (tw > avail) return null;
        if (line && line + cw * 0.55 + tw > avail) { n += 1; line = tw; } else line += (line ? cw * 0.55 : 0) + tw;
      }
      const cap = 0.72 * size;
      const step = box ? size * 0.82 : Math.max(size * lh, caps ? cap * 1.12 : size);
      const first = box ? size * 0.94 : caps ? cap : size * 0.78;
      const tail = box || caps ? 0 : size * 0.22;
      return { n, height: first + (n - 1) * step + tail, firstMid: box ? first / 2 : first - cap / 2 };
    };
    const start = Number(layer.size) || 60;
    const min = Math.min(start, Number(layer.minSize) || 24);
    for (let size = start; size >= min; size -= Math.max(1, Math.round(size * 0.04))) {
      const r = lay(size);
      if (r && r.n <= maxLines && r.height <= (Number(layer.h) || 0) + 1) return { size, lines: r.n, height: r.height, firstMid: r.firstMid, overflow: false };
    }
    const r = lay(min);
    const ok = Boolean(r && r.n <= maxLines + 2 && r.height <= (Number(layer.h) || 0) + 1);
    return { size: min, lines: r ? r.n : maxLines, height: r ? Math.min(r.height, Math.max(Number(layer.h) || 0, r.height)) : Number(layer.h) || 0, firstMid: r ? r.firstMid : min * 0.36, overflow: !ok, estimated: true };
  }
  const isMarkerShape = l => l.type === 'shape' && ['circle', 'ring', 'rect'].includes(l.shape) && (l.w || 0) <= 64 && (l.h || 0) <= 64 && !l.rowHighlight;
  const isOrdinal = l => Boolean(l.ordinal || l.marker) && (l.type === 'text' || l.type === 'pill' || l.type === 'number');
  const isSeparator = l => l.type === 'shape' && l.shape === 'rect' && (l.h || 0) <= 6 && (l.w || 0) >= 160;
  const isVRule = l => l.type === 'shape' && l.shape === 'rect' && (l.w || 0) <= 14 && (l.h || 0) >= 60;
  const hOverlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  function itemKey(l) {
    const g = String(l.group || '').match(/^([A-Za-z]+)-(\d+)$/);
    if (g) return { coll: g[1], idx: Number(g[2]) };
    const m = String(l.slot || '').match(/^([A-Za-z]+)\.(\d+)/);
    return m ? { coll: m[1], idx: Number(m[2]) } : null;
  }
  // Relative luminance contrast of two hex colours (WCAG ratio).
  const lumOf = hex => { const h = normHex(hex) || '#000000'; const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrastOf = (a, b) => { const x = lumOf(a); const y = lumOf(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // The colour under a layer's middle: the top-most solid panel or the
  // background below it (a photo with a mist reads as dark).
  function colourUnder(L, index, l) {
    const px = (l.x || 0) + (l.w || l.maxW || 0) / 2; const py = (l.y || 0) + (l.h || 0) / 2;
    for (let k = index - 1; k >= 0; k -= 1) {
      const u = L[k];
      if (u.type === 'background') return normHex(u.fill?.colors?.[u.fill.colors.length - 1]) || '#000000';
      const inside = px >= (u.x || 0) && px <= (u.x || 0) + (u.w || 0) && py >= (u.y || 0) && py <= (u.y || 0) + (u.h || 0);
      if (!inside) continue;
      if (u.type === 'photo') return '#111111';
      if (u.type === 'shape' && u.shape === 'gradient') return normHex(u.color) || '#111111';
      if (u.type === 'shape' && u.shape === 'rect' && (u.opacity ?? 1) >= 0.85 && normHex(u.color)) return normHex(u.color);
    }
    return '#000000';
  }
  function polish(scene, data = {}, opts = {}) {
    const out = JSON.parse(JSON.stringify(scene || {}));
    const L = Array.isArray(out.layers) ? out.layers : [];
    const fixes = [];
    const problems = [];
    if (!L.length) return { scene: out, fixes, problems };
    const real = typeof opts.measure === 'function';
    const measure = l => (real ? (opts.measure(l) || estimateFit(l)) : estimateFit(l));
    const fix = what => { if (!fixes.includes(what)) fixes.push(what); };
    const inkOf = l => {
      if (l.type !== 'text') return { x: l.x || 0, y: l.y || 0, w: l.w || l.maxW || 0, h: l.h || 0, m: null };
      const m = measure(l);
      const h = Math.min(Math.max(m.height, 1), Math.max(l.h || 0, m.height));
      const y = l.valign === 'bottom' ? (l.y || 0) + (l.h || 0) - h : l.valign === 'middle' ? (l.y || 0) + ((l.h || 0) - h) / 2 : (l.y || 0);
      return { x: l.x || 0, y, w: l.w || 0, h, m };
    };
    const edit = !opts.checkOnly;
    // 1. Readable type: sentences as typed (and every item of a list that
    // holds one, so a list never mixes caps and typed lines), never below the
    // body minimum.
    const itemField = slot => { const m = String(slot || '').match(/^(\w+)\.\d+\.(\w+)$/); return m ? `${m[1]}.${m[2]}` : ''; };
    const sentenceLists = new Set(L.filter(l => l.type === 'text' && itemField(l.slot)).filter(l => { const hit = lookup(data, l.slot); return hit.ok && hit.user && isSentence(hit.value); }).map(l => itemField(l.slot)));
    // 1a. Quotes and sentences read as typed on every structure (a quote set
    // as a caps pill, or a sentence in a caps box, is hard to read): the box
    // comes off (the words take the colour that reads on what is under them),
    // the typed case comes back, and a quote keeps visible quotation marks
    // (typed, or added when the layout shows none). Pills stay for short
    // headlines and labels only.
    const quoteItem = l => { const m = String(l.slot || '').match(/^(bullets|timeline)\.(\d+)(?:\.text)?$/); return Boolean(m && data[m[1]]?.[Number(m[2])]?.quote); };
    const isQuote = l => l.type === 'text' && (l.role === 'quote' || /^quotes\.\d+(?:\.text)?$/.test(l.slot || '') || quoteItem(l));
    const glyph = l => l.type === 'text' && /^\s*["“”❝❞]+\s*$/.test(String(l.text || ''));
    if (edit) L.forEach((l, li) => {
      if (l.type !== 'text' || !l.slot || ['headline', 'label', 'name', 'number', 'kicker'].includes(l.role) && !isQuote(l)) return;
      const hit = lookup(data, l.slot);
      if (!hit.ok || !hit.user) return;
      const q = isQuote(l);
      if (!q && !isSentence(hit.value)) return;
      if (l.box && (q || isSentence(hit.value))) {
        const under = colourUnder(L, li, l);
        const options = [normHex(l.color), normHex(l.box.color)].filter(Boolean);
        if (options.length) l.color = options.sort((a, b) => contrastOf(b, under) - contrastOf(a, under))[0];
        delete l.box;
        if (l.font === 'pill') l.font = 'display';
        fix('typed-case');
      }
      if (l.box) return;
      if (l.font === 'pill') l.font = 'display';
      const typed = clean(hit.value);
      if (isAllCaps(l.text) && !isAllCaps(typed)) { l.text = typed; fix('typed-case'); }
      l.case = 'as-is';
      if (q && !/^["“'‘]/.test(clean(l.text))) {
        const near = L.some(g => g !== l && glyph(g) && Math.abs((g.y || 0) - (l.y || 0)) <= 320 && (g.x || 0) <= (l.x || 0) + 120);
        if (!near) { l.text = `“${clean(l.text).replace(/["”]+$/, '')}”`; fix('quote-marks'); }
      }
    });
    // 1b. A kicker or name tag that only repeats the headline's own words
    // ("AARON JUDGE" over "AARON JUDGE JUST HIT HIS 300TH...") goes.
    if (edit && !data.versus) {
      const headWords = new Set(L.filter(l => l.role === 'headline' && isWordy(l)).flatMap(l => words(l.text)));
      L.forEach(l => {
        if (!headWords.size || !isWordy(l) || l.role === 'headline' || !['kicker', 'label', 'name'].includes(l.role) || l.marker || l.ordinal) return;
        if (l.slot && !['subject', 'team', 'kicker'].includes(slotBase(l.slot))) return;
        const w = words(l.text);
        if (w.length && w.every(x => headWords.has(x))) { l.__drop = true; fix('kicker-repeat'); }
      });
    }
    if (edit) L.forEach(l => {
      if (l.type !== 'text') return;
      if (l.slot && !l.box && !['headline', 'label', 'name', 'number', 'kicker'].includes(l.role)) {
        const hit = lookup(data, l.slot);
        if (hit.ok && hit.user && (isSentence(hit.value) || sentenceLists.has(itemField(l.slot))) && isAllCaps(l.text) && !isAllCaps(hit.value)) { l.text = clean(hit.value); fix('typed-case'); }
      }
      if ((['body', 'quote'].includes(l.role) || (l.user && l.role !== 'headline')) && !l.ordinal) {
        if (Number(l.size) && l.size < MIN_BODY) { l.size = MIN_BODY; fix('min-size'); }
        if (!Number(l.minSize) || l.minSize < MIN_BODY_FIT) l.minSize = MIN_BODY_FIT;
      }
    });
    // 2. Lists: measured heights, equal gaps, markers on their items.
    const owner = new Map();
    const stacked = new Set();
    if (edit) STACK_COLLS.forEach(coll => {
      const items = new Map();
      L.forEach(l => { const k = itemKey(l); if (k && k.coll === coll) { if (!items.has(k.idx)) items.set(k.idx, []); items.get(k.idx).push(l); } });
      if (items.size < 2) return;
      const list = [...items.entries()].sort((a, b) => a[0] - b[0]).map(([idx, layers]) => {
        const main = layers.filter(l => l.type === 'text' && new RegExp(`^${coll}\\.${idx}(?:\\.(?:text|what))?$`).test(l.slot || '') && !l.ordinal).sort((a, b) => (b.w * b.h) - (a.w * a.h))[0] || null;
        return { idx, layers, main };
      });
      if (list.some(it => !it.main)) return;
      // One column, in order (a grid or a two-column list keeps its own rhythm).
      if (list.some(it => Math.abs((it.main.x || 0) - (list[0].main.x || 0)) > 40)) return;
      if (list.some((it, i) => i && (it.main.y || 0) <= (list[i - 1].main.y || 0))) return;
      // Items with a card or photo behind them keep their boxes.
      if (list.some(it => it.layers.some(l => (l.type === 'photo' || (l.type === 'shape' && !isMarkerShape(l) && !isSeparator(l) && !isVRule(l)))))) return;
      // Markers placed on their own (outside the repeat) join the item beside them.
      L.forEach(l => {
        if (itemKey(l) || !(isMarkerShape(l) || isOrdinal(l) || glyph(l)) || owner.has(l)) return;
        const cy = (l.y || 0) + (l.h || 0) / 2;
        // A quotation-mark glyph belongs to the quote line (never the lead-in above it).
        const quoteIts = glyph(l) ? list.filter(x => isQuote(x.main)) : [];
        const it = quoteIts.length ? quoteIts.slice().sort((a, b) => Math.abs((a.main.y || 0) - cy) - Math.abs((b.main.y || 0) - cy))[0]
          : list.find(x => (l.x || 0) < (x.main.x || 0) && (x.main.x || 0) - (l.x || 0) <= 220 && cy >= (x.main.y || 0) - 40 && cy <= (x.main.y || 0) + Math.max(60, inkOf(x.main).h));
        if (it) { it.layers.push(l); owner.set(l, it); }
      });
      list.forEach(it => {
        it.markers = it.layers.filter(l => isMarkerShape(l) || isOrdinal(l) || glyph(l));
        it.seps = it.layers.filter(isSeparator);
        it.content = it.layers.filter(l => !it.markers.includes(l) && !it.seps.includes(l) && isWordy(l));
      });
      const rules = L.filter(l => isVRule(l) && !itemKey(l));
      // One marker system per item: a dot on a rule, else the number.
      list.forEach(it => {
        const dots = it.markers.filter(isMarkerShape);
        const nums = it.markers.filter(isOrdinal).filter(l => !l.marker);
        if (!dots.length || !nums.length) return;
        const dotX = dots[0].x + (dots[0].w || 0) / 2;
        const onRule = rules.some(r => Math.abs(r.x + r.w / 2 - dotX) <= 40) || dots.some(d => d.shape === 'circle');
        (onRule ? nums : dots).forEach(l => { l.__drop = true; });
        it.markers = it.markers.filter(l => !l.__drop);
        fix('one-marker');
      });
      // Measure.
      list.forEach(it => {
        it.parts = it.content.map(l => ({ l, ink: inkOf(l) }));
        it.top = Math.min(...it.parts.map(p => p.ink.y));
        it.parts.forEach(p => { p.rel = p.ink.y - it.top; });
      });
      const first = list[0]; const last = list[list.length - 1];
      let top0 = first.top;
      const span = { x: Math.min(...list.flatMap(it => it.parts.map(p => p.ink.x))), w: 0 };
      span.w = Math.max(...list.flatMap(it => it.parts.map(p => p.ink.x + p.ink.w))) - span.x;
      const mine = new Set(list.flatMap(it => it.layers));
      const n = list.length;
      let limit = span.x + span.w > ZONES.swipe.x - 4 ? STACK_END : STACK_END_CLEAR;
      // Whatever sits under the list (a stat, a photo, the next panel) stays clear.
      L.forEach(l => {
        if (mine.has(l) || l.__drop || l.type === 'background' || isVRule(l)) return;
        if (l.type === 'shape' && (l.shape === 'gradient' || ['vignette', 'grain', 'texture'].includes(l.shape) || (l.opacity ?? 1) < 0.9 || (l.h || 0) < 40)) return;
        if (!isWordy(l) && l.type !== 'photo' && l.type !== 'shape') return;
        const b = isWordy(l) ? inkOf(l) : boxOf(l);
        if (b.y < last.top + 10 || hOverlap(b, span) <= 0) return;
        limit = Math.min(limit, b.y - 32);
      });
      const lastBottom = Math.max(...last.parts.map(p => p.ink.y + p.ink.h));
      limit = Math.max(limit, lastBottom);
      let avail = limit - top0;
      const texts = list.flatMap(it => it.parts.filter(p => p.l.type === 'text'));
      // One size for every item's line (the smallest fit), then scaled together.
      const mains = new Set(list.map(it => it.main));
      const fitted = new Map(texts.map(p => [p.l, Math.max(['body', 'quote'].includes(p.l.role) ? MIN_BODY : 0, p.ink.m ? p.ink.m.size : (p.l.size || 40))]));
      const mainBase = Math.min(...[...mains].map(l => fitted.get(l)));
      const anySentence = [...mains].some(l => isSentence(l.text));
      const base = new Map(texts.map(p => [p.l, mains.has(p.l) ? mainBase : fitted.get(p.l)]));
      const capOf = l => (mains.has(l) ? capFor(n, anySentence, l.font) : Math.max(base.get(l), Math.min(capFor(n, isSentence(l.text), l.font), base.get(l) * 1.25)));
      const floor = l => Math.max(['body', 'quote'].includes(l.role) ? MIN_BODY : MIN_BODY_FIT, Math.min(Number(l.minSize) || MIN_BODY_FIT, base.get(l)));
      const sizeAt = (l, f) => Math.round(f >= 1 ? Math.max(base.get(l), Math.min(capOf(l), base.get(l) * f)) : Math.max(floor(l), base.get(l) * f));
      const layoutAt = f => list.map(it => {
        const parts = it.parts.map(p => {
          if (p.l.type !== 'text') return { p, rel: p.rel, h: p.ink.h };
          const size = sizeAt(p.l, f);
          const m = measure({ ...p.l, size, minSize: Math.min(size, Number(p.l.minSize) || size), h: 4000, maxLines: Math.max(p.l.maxLines || 3, (p.ink.m?.lines || 1)) + 2 });
          return { p, rel: p.rel, h: m.height, size: m.size, lines: m.lines, firstMid: m.firstMid };
        });
        // Parts stacked inside the item (a date pill over its line) keep their order, re-flowed.
        parts.sort((a, b) => a.rel - b.rel);
        let bottom = 0;
        parts.forEach((q, j) => {
          const prev = parts.slice(0, j).filter(o => hOverlap(o.p.ink, q.p.ink) > 0);
          if (prev.length) { const gap = Math.max(6, q.p.rel - Math.max(...prev.map(o => o.p.rel + o.p.ink.h))); q.rel = Math.max(...prev.map(o => o.rel + o.h)) + gap; }
          bottom = Math.max(bottom, q.rel + q.h);
        });
        return { it, parts, h: bottom };
      });
      const totalOf = lay => lay.reduce((a, x) => a + x.h, 0);
      const avgSize = f => (texts.length ? texts.reduce((a, p) => a + sizeAt(p.l, f), 0) / texts.length : 40);
      const idealGap = f => Math.max(28, Math.min(72, Math.round(avgSize(f) * 0.9)));
      const minGap = 20;
      let f = 1;
      let lay = layoutAt(1);
      const need = t => totalOf(t) + minGap * (n - 1);
      if (need(lay) > avail) {
        // Too tight: the list may start higher, up to the words above it.
        const above = L.filter(l => !mine.has(l) && !l.__drop && isWordy(l)).map(inkOf).filter(b => b.y + b.h <= top0 + 4 && hOverlap(b, span) > 0);
        const ceiling = Math.max(CONTENT_TOP, ...above.map(b => b.y + b.h + 36));
        top0 = Math.max(ceiling, Math.min(top0, limit - need(lay)));
        avail = limit - top0;
      }
      if (need(lay) > avail) {
        for (let g = 0.96; g >= 0.6; g -= 0.04) { const t = layoutAt(g); lay = t; f = g; if (need(t) <= avail) break; }
        // No room even at the smallest readable size: the list keeps its own layout.
        if (need(lay) > avail + 1) return;
      } else {
        for (let g = 1.04; g <= MAX_GROW + 0.001; g += 0.04) {
          const t = layoutAt(g);
          if (totalOf(t) + idealGap(g) * (n - 1) > avail) break;
          lay = t; f = g;
        }
      }
      const total = totalOf(lay);
      const maxGap = Math.max(64, Math.round(idealGap(f) * 1.6));
      let gap = n > 1 ? (avail - total) / (n - 1) : 0;
      gap = Math.max(minGap, Math.min(maxGap, gap));
      const leftover = Math.max(0, avail - total - gap * (n - 1));
      // The headline right above the list: it moves with a list that floats over a photo.
      const head = L.find(l => !mine.has(l) && l.role === 'headline' && isWordy(l) && (() => { const b = inkOf(l); return b.y + b.h <= top0 + 4 && top0 - (b.y + b.h) <= 260 && hOverlap(b, span) > 0; })());
      let free = false;
      if (head) {
        const hb = inkOf(head);
        const seam = L.some(l => (l.type === 'photo' && (l.y || 0) + (l.h || 0) < H - 20 && (l.y || 0) + (l.h || 0) >= hb.y - 60 && (l.y || 0) + (l.h || 0) <= top0 + 60)
          || (l.type === 'shape' && l.shape === 'rect' && (l.w || 0) >= W * 0.6 && (l.opacity ?? 1) >= 0.9 && (l.y || 0) >= hb.y - 60 && (l.y || 0) <= top0 + 60));
        const overPhoto = L.some(l => l.type === 'photo' && (l.y || 0) <= hb.y && (l.y || 0) + (l.h || 0) >= limit - 20);
        free = !seam && overPhoto;
      }
      // Over a photo the list and its headline sit low together; under a fixed
      // headline (a panel, a plain page) the list still ends near the foot.
      const shift = Math.round(free ? leftover : leftover - Math.min(leftover / 2, 80));
      // Apply.
      let cursor = top0 + shift;
      lay.forEach((x, i) => {
        const newTop = Math.round(cursor);
        x.parts.forEach(q => {
          const l = q.p.l;
          if (l.type === 'text') {
            l.size = q.size; l.minSize = Math.min(Number(l.minSize) || q.size, q.size);
            l.h = Math.ceil(q.h) + 6; l.valign = 'top';
            l.maxLines = Math.max(l.maxLines || 1, q.lines);
          }
          l.y = newTop + Math.round(q.rel);
          q.top = l.y;
        });
        // Markers on the item's first line (its top-most part).
        const anchor = x.parts.slice().sort((a, b) => a.top - b.top)[0];
        const anchorMid = anchor.p.l.type === 'text' ? anchor.top + (anchor.firstMid || measure(anchor.p.l).firstMid) : anchor.top + (anchor.p.l.h || 0) / 2;
        const firstH = anchor.p.l.type === 'text' ? 2 * (anchor.firstMid || 20) : (anchor.p.l.h || 40);
        x.it.markers.forEach(mk => {
          if (mk.type === 'text') {
            const mm = measure({ ...mk, valign: 'top' });
            mk.size = mm.size; mk.valign = 'top'; mk.h = Math.ceil(mm.height) + 4;
            mk.y = Math.round(mm.height > firstH * 1.5 ? anchor.top : anchorMid - mm.firstMid);
          } else mk.y = Math.round(anchorMid - (mk.h || 0) / 2);
        });
        x.it.markMid = anchorMid;
        const bottom = newTop + x.h;
        x.it.seps.forEach(sp => { if (i < lay.length - 1) sp.y = Math.round(bottom + gap / 2 - (sp.h || 2) / 2); else sp.__drop = true; });
        cursor = bottom + gap;
      });
      if (head && shift > 0 && free) {
        head.y = Math.round((head.y || 0) + shift);
        // A kicker pill stacked right on the headline moves with it.
        L.forEach(l => { if (l !== head && !mine.has(l) && isWordy(l) && (l.role === 'kicker' || l.role === 'label') && (l.y || 0) + (l.h || 0) <= (head.y - shift) + 4 && (head.y - shift) - ((l.y || 0) + (l.h || 0)) <= 140 && hOverlap(boxOf(l), boxOf(head)) > 0) l.y = Math.round((l.y || 0) + shift); });
        fix('anchored-low');
      }
      // The rule runs from the first marker to the last.
      const dotXs = list.flatMap(it => it.markers.filter(isMarkerShape).map(m => m.x + (m.w || 0) / 2));
      rules.forEach(r => {
        const rx = r.x + r.w / 2;
        const near = dotXs.length ? dotXs.some(dx => Math.abs(dx - rx) <= 40) : (rx < (first.main.x || 0) && (first.main.x || 0) - rx <= 160);
        if (!near || !(r.y + r.h >= top0 - 120 && r.y <= limit + 40)) return;
        const y0 = Math.round(first.markMid); const y1 = Math.round(last.markMid);
        if (y1 - y0 < 20) { r.__drop = true; return; }
        r.y = y0; r.h = y1 - y0;
        fix('rule-to-items');
      });
      mine.forEach(l => stacked.add(l));
      fix('list-rhythm');
    });
    // 3. A mist fades into the colour of the panel under it (no hard seam).
    if (edit) L.forEach((m, mi) => {
      if (!(m.type === 'shape' && m.shape === 'gradient' && (m.dir || 'down') === 'down')) return;
      const end = (m.y || 0) + (m.h || 0);
      if (end >= H - 4) return;
      const photo = L.slice(0, mi).find(p => p.type === 'photo' && Math.abs((p.y || 0) + (p.h || 0) - end) <= 40 && hOverlap(boxOf(p), boxOf(m)) > W * 0.5);
      if (!photo) return;
      const px = W / 2; const py = Math.min(H - 1, end + 20);
      const panel = L.slice(0, L.length).filter((l, k) => k !== mi && l.type === 'shape' && ['rect'].includes(l.shape) && (l.opacity ?? 1) >= 0.9 && px >= (l.x || 0) && px <= (l.x || 0) + (l.w || 0) && py >= (l.y || 0) && py <= (l.y || 0) + (l.h || 0)).pop();
      const bg = L.find(l => l.type === 'background');
      const under = normHex(panel ? panel.color : (bg?.fill?.colors || [])[bg?.fill?.colors?.length > 1 && bg.fill.kind === 'linear' ? bg.fill.colors.length - 1 : 0]);
      if (under && normHex(m.color) !== under) { m.color = under; fix('seamless-mist'); }
    });
    // 3b. The last block ends high in a box that runs on down: its type grows
    // to fill the box (within limits), then the words sit at the box's foot.
    if (edit) {
      const live = L.filter(l => !l.__drop && isWordy(l));
      const bottomOf = l => { const b = inkOf(l); return b.y + b.h; };
      const low = live.slice().sort((a, b) => bottomOf(b) - bottomOf(a))[0];
      if (low && low.type === 'text' && !stacked.has(low) && (H - SAFE) - bottomOf(low) > DEAD_BAND) {
        const now = measure(low);
        const cap = low.role === 'headline' || low.box ? Math.min(150, now.size * 1.35) : low.role === 'number' ? now.size : Math.max(now.size, Math.min(isSentence(low.text) ? (low.font === 'body' ? 58 : 96) : 120, now.size * 1.35));
        let best = now.size;
        for (let sz = Math.round(now.size * 1.04); sz <= cap; sz = Math.round(sz * 1.04) + 1) { const m = measure({ ...low, size: sz, minSize: sz }); if (m.overflow || m.size < sz) break; best = sz; }
        if (best > now.size) { low.size = best; low.minSize = Math.min(Number(low.minSize) || best, best); fix('fill-type'); }
        if ((H - SAFE) - bottomOf(low) > DEAD_BAND && low.valign !== 'bottom' && (low.y || 0) + (low.h || 0) - bottomOf(low) > 40) { low.valign = 'bottom'; fix('anchored-low'); }
      }
    }
    // 4. Grid: words that almost sit on the 50px margin sit on it; whole pixels.
    if (edit) L.forEach(l => {
      if (isWordy(l) && Number.isFinite(l.x) && l.x > SAFE && l.x - SAFE <= 12) { if (Number.isFinite(l.w)) l.w += l.x - SAFE; l.x = SAFE; fix('grid'); }
      ['x', 'y', 'w', 'h'].forEach(k => { if (Number.isFinite(l[k])) l[k] = Math.round(l[k]); });
    });
    out.layers = L.filter(l => !l.__drop);
    out.layers.forEach(l => { delete l.__drop; });
    // 5. What is left: problems (the layout is dropped for the next one).
    const wordy = out.layers.filter(isWordy);
    if (real) wordy.forEach(l => { if (l.type === 'text' && measure(l).overflow) problems.push({ rule: 'clipped', msg: `${l.id || l.role} text does not fit its box at its smallest size` }); });
    const inkBottom = Math.max(0, ...wordy.map(l => { const b = inkOf(l); return b.y + b.h; }));
    const dead = (H - SAFE) - inkBottom;
    if (wordy.length && dead > DEAD_BAND) {
      // A band the photo fills is not dead space.
      let shown = 0; let total = 0;
      for (let i = 0; i < 12; i += 1) for (let j = 0; j < 6; j += 1) {
        const x = (i + 0.5) * W / 12; const y = inkBottom + 10 + (j + 0.5) * (dead - 10) / 6;
        total += 1;
        const at = out.layers.map((l, k) => ({ l, k })).filter(o => o.l.type === 'photo' && x >= (o.l.x || 0) && x <= (o.l.x || 0) + (o.l.w || 0) && y >= (o.l.y || 0) && y <= (o.l.y || 0) + (o.l.h || 0)).pop();
        if (at) { const d = overlayAt(out.layers, at.k, x, y); if (d != null && d <= 0.6) shown += 1; }
      }
      if (shown / total < 0.5) problems.push({ rule: 'balance', msg: `the lower ${Math.round(dead)}px of the canvas is empty (the words end at y ${Math.round(inkBottom)}): fill the canvas down to y~1200 (bigger type, spread rows, or the photo there)` });
    }
    return { scene: out, fixes, problems };
  }

  // ─── 6. Code-built specs (free mode, tests, stubs) ───────────────────────
  // Same format the designer writes, so they also serve as examples.
  const head = (data, y = CONTENT_TOP, h = 230, opts = {}) => (data.headline
    ? { type: 'text', role: 'headline', bind: 'headline', x: SAFE, y, w: W - SAFE * 2, h, font: opts.font || 'display', size: opts.size || 104, minSize: 48, maxLines: opts.maxLines || 3, lineHeight: 0.92, color: opts.color || '$ink', align: opts.align || 'left', valign: opts.valign || 'top', ...(opts.box ? { box: { color: opts.box } } : {}) }
    : opts.title ? { type: 'text', role: 'headline', text: opts.title, x: SAFE, y, w: W - SAFE * 2, h, font: 'display', size: opts.size || 104, minSize: 48, maxLines: 2, lineHeight: 0.92, color: opts.color || '$ink', align: 'left', valign: 'top' } : null);
  function titleFor(data) {
    if (data.headline) return '';
    if (data.rows?.length) return `Top ${data.rows.length}${/\bnfl\b/i.test(data.brief) ? ' NFL' : ''} ${/\bplayers?\b/i.test(data.brief) ? 'players' : ''}`.replace(/\s+/g, ' ').trim();
    if (data.compare) return `${data.compare.a.name} vs ${data.compare.b.name}`;
    if (data.subject) return data.subject;
    return '';
  }
  // ─── The ES kit (code-built layouts and the designer's examples) ─────────
  // Photo-led like our templates: full-bleed photos (one per person, a half
  // each for two), a team-colour mist rising into the words (peak 90%), the
  // headline in ES pills, name tags as pills, facts in Acumin caps.
  const MIST_STOPS = [[0, 0], [0.35, 0.72], [0.6, 0.9], [1, 0.9]];
  const esMist = (y, h, o = {}) => ({ type: 'shape', shape: 'gradient', mist: true, x: o.x ?? 0, y, w: o.w ?? W, h, color: o.color || '$mist', dir: o.dir || 'down', stops: MIST_STOPS });
  const band = (y, h, color = '$mist', o = {}) => ({ type: 'shape', shape: 'rect', x: o.x ?? 0, y, w: o.w ?? W, h, color });
  const esPhoto = (slot, x, y, w, h, o = {}) => ({ type: 'photo', photo: slot, x, y, w, h, mask: 'rect', focus: o.focus || { x: 0.5, y: 0.28 }, ...(o.grayscale ? { grayscale: true, levels: true } : {}) });
  function pillHead(d, box, o = {}) {
    const base = { type: 'text', role: 'headline', ...box, font: 'pill', size: o.size || 116, minSize: o.minSize || 60, maxLines: o.maxLines || 4, lineHeight: 0.9, color: o.ink || '$boxInk', align: o.align || 'left', valign: o.valign || 'bottom', phrase: true, box: { color: o.bg || '$box', ...(o.cascade ? { cascade: o.cascade } : {}) } };
    if (d.headline) return { ...base, bind: 'headline' };
    const t = o.title !== undefined ? o.title : titleFor(d);
    return t ? { ...base, text: t } : null;
  }
  const namePill = (bind, x, y, o = {}) => ({ type: 'pill', role: 'name', bind, x, y, h: o.h || 66, maxW: o.maxW || 460, color: o.ink || '$black', bg: o.bg || '$white', align: o.align || 'left' });
  const tagPill = (what, x, y, o = {}) => ({ type: 'pill', role: 'label', ...(o.text ? { text: what } : { bind: what }), x, y, h: o.h || 50, maxW: o.maxW || 420, color: o.ink || '$tagInk', bg: o.bg || '$tag', align: o.align || 'left' });
  const isLong = list => list.some(it => clean(it.text || it.what || '').length > 60);
  // A list's type size: as big as its rows allow (Acumin caps for short lines, Roboto for sentences).
  const listType = (list, rowH, maxShort = 60, maxLong = 44) => {
    const long = isLong(list);
    // Caps only for short lines: a sentence keeps the case it was typed in.
    const caps = !list.some(it => isSentence(it.text || it.what || ''));
    return { font: long ? 'body' : 'display', size: Math.round(Math.max(MIN_BODY, Math.min(long ? maxLong : maxShort, rowH / (long ? 2.6 : 1.5)))), long, case: caps ? 'upper' : 'as-is' };
  };
  const hasPhoto = d => (d.photos || []).some(p => p && p.url);
  const photoAt = (d, i) => ((d.photos || [])[i]?.url ? d.photos[i] : null);
  // A photo-led top: the subject full-bleed from the top, a mist from `mistY` into
  // the team colour, solid under the words.
  const photoTop = (d, mistY, o = {}) => (hasPhoto(d) ? [esPhoto('subject', 0, 0, W, o.photoH || H, o), esMist(mistY, (o.photoH || H) - mistY)] : []);

  const BUILD = {
    'vertical-timeline'(d) {
      const items = d.timeline?.length >= 2 ? 'timeline' : 'bullets';
      const list = d[items].slice(0, 7);
      const dated = items === 'timeline';
      const photo = hasPhoto(d);
      const many = list.length > 5;
      const headTop = photo && !many ? 300 : CONTENT_TOP;
      const headH = photo && !many ? 330 : (d.headline && d.headline.length > 40 ? 260 : 190);
      const startY = headTop + headH + 30;
      const step = Math.floor((1206 - startY) / list.length);
      const textH = step - (dated ? 66 : 20);
      const t = listType(list, textH, 64, 44);
      return {
        structure: 'vertical-timeline', name: 'Story timeline', tone: 'dark', why: 'The photo leads; each line becomes a step, in order.',
        layers: [
          { type: 'background', fill: { kind: 'linear', colors: ['$bg2', '$bg'], angle: 90 } },
          ...(photo ? photoTop(d, many ? 200 : 260, { photoH: H }) : []),
          pillHead(d, { x: SAFE, y: headTop, w: W - SAFE * 2, h: headH }, { size: photo && !many ? 104 : 96, valign: photo && !many ? 'bottom' : 'top' }),
          { type: 'shape', shape: 'rect', x: 103, y: startY + 22, w: 6, h: step * (list.length - 1), color: '$accent' },
          { type: 'repeat', over: items, x: 0, y: startY, dy: step, layers: [
            { type: 'shape', shape: 'circle', x: 84, y: 4, w: 44, h: 44, color: '$accent' },
            ...(dated ? [tagPill('item.date', 160, 0, { h: 50, maxW: 460, bg: '$box', ink: '$boxInk' })] : []),
            { type: 'text', role: 'body', bind: 'item.text', x: 160, y: dated ? 62 : 0, w: W - SAFE - 160, h: textH, font: t.font, size: t.size, minSize: 28, maxLines: t.long ? 4 : 2, lineHeight: t.long ? 1.16 : 1, color: '$ink', align: 'left', valign: 'top', case: t.case },
          ] },
        ],
      };
    },
    // A plain list: accent squares (a quotation mark on a quote line), no rule, no numbers.
    'bullet-list'(d) {
      const list = d.bullets.slice(0, 7);
      const photo = hasPhoto(d);
      const many = list.length > 4;
      const headTop = photo && !many ? 300 : CONTENT_TOP;
      const headH = photo && !many ? 330 : (d.headline && d.headline.length > 40 ? 260 : 190);
      const startY = headTop + headH + 30;
      const step = Math.floor((1206 - startY) / list.length);
      // (Few lines: big type that fills the page, never a short list up top.)
      const t = listType(list, step - 20, list.length <= 3 ? 104 : 72, list.length <= 3 ? 56 : 46);
      return {
        structure: 'bullet-list', name: 'Bullet list', tone: 'dark', why: 'The headline, then each line of the story as a clean list.',
        layers: [
          { type: 'background', fill: { kind: 'linear', colors: ['$bg2', '$bg'], angle: 90 } },
          ...(photo ? photoTop(d, many ? 200 : 260, { photoH: H }) : []),
          pillHead(d, { x: SAFE, y: headTop, w: W - SAFE * 2, h: headH }, { size: photo && !many ? 104 : 96, valign: photo && !many ? 'bottom' : 'top' }),
          { type: 'repeat', over: 'bullets', x: SAFE, y: startY, dy: step, layers: [
            { type: 'shape', shape: 'rect', x: 0, y: 14, w: 22, h: 22, color: '$accent', notQuote: true },
            { type: 'text', role: 'label', text: '“', marker: true, onlyQuote: true, x: 0, y: 0, w: 44, h: 70, font: 'display', size: 88, minSize: 60, maxLines: 1, color: '$accent', align: 'left', valign: 'top', guard: false },
            { type: 'text', role: 'body', bind: 'item.text', x: 48, y: 0, w: W - SAFE * 2 - 48, h: step - 16, font: t.font, size: t.size, minSize: 28, maxLines: t.long ? 4 : 2, lineHeight: t.long ? 1.16 : 1, color: '$ink', align: 'left', valign: 'top', case: t.case },
          ] },
        ],
      };
    },
    // A numbered list (no cards): big numerals in the accent, hairlines between rows.
    'numbered-cards'(d) {
      const items = d.schedule?.length >= 2 ? 'schedule' : d.timeline?.length >= 2 ? 'timeline' : d.bullets?.length ? 'bullets' : 'stats';
      // (Every item the brief has, up to 8: the repeat is capped to the same count.)
      const list = d[items].slice(0, 8);
      if (items === 'stats') {
        // A stat list: each number big in the accent, its label beside it.
        const photo = hasPhoto(d);
        const headTop = photo ? 330 : CONTENT_TOP;
        const headH = photo ? 300 : 210;
        const top = headTop + headH + 30;
        const rowH = Math.floor((1206 - top) / list.length);
        const valW = Math.min(440, Math.max(...list.map(st => clean(st.value).length)) * Math.round(rowH * 0.42) + 40);
        return {
          structure: 'numbered-cards', name: 'Stat list', tone: photo ? 'dark' : 'paper', why: 'Each number big, its label beside it, one per row.',
          layers: [
            { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
            ...(photo ? photoTop(d, 300, { photoH: H }) : []),
            pillHead(d, { x: SAFE, y: headTop, w: W - SAFE * 2, h: headH }, { size: 100, valign: photo ? 'bottom' : 'top', title: titleFor(d), ...(photo ? {} : { bg: '$black', ink: '$white' }) }),
            { type: 'repeat', over: 'stats', count: list.length, x: SAFE, y: top, dy: rowH, layers: [
              { type: 'text', role: 'number', bind: 'item.value', x: 0, y: 4, w: valW, h: rowH - 12, font: 'display', size: Math.round(Math.min(170, rowH * 0.78)), minSize: 48, maxLines: 1, color: '$accent', align: 'left', valign: 'middle' },
              { type: 'text', role: 'label', bind: 'item.label', x: valW + 24, y: 8, w: W - SAFE * 2 - valW - 24, h: rowH - 18, font: 'display', size: Math.round(Math.min(72, rowH * 0.36)), minSize: 30, maxLines: 2, color: '$ink', align: 'left', valign: 'middle' },
              { type: 'shape', shape: 'rect', x: 0, y: rowH - 2, w: W - SAFE * 2, h: 2, color: '$rule' },
            ] },
          ],
        };
      }
      const photo = hasPhoto(d);
      const headTop = photo ? 330 : CONTENT_TOP;
      const headH = photo ? 300 : 210;
      const top = headTop + headH + 30;
      const rowH = Math.floor((1206 - top) / list.length);
      const t = listType(list, rowH - 20, 84, 44);
      // Dated steps lead with their date, never an added 1, 2, 3 beside it.
      const dated = items === 'timeline';
      const ordSize = Math.round(Math.min(dated ? 96 : 170, rowH * (dated ? 0.5 : 0.8)));
      const ord = dated ? Math.min(330, Math.max(...list.map(x => clean(x.date).length)) * Math.round(ordSize * 0.5) + 16) : ordSize;
      return {
        structure: 'numbered-cards', name: 'Numbered list', tone: photo ? 'dark' : 'paper', why: 'One numbered line per fact, big and clear.',
        layers: [
          { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
          ...(photo ? photoTop(d, 300, { photoH: H }) : []),
          pillHead(d, { x: SAFE, y: headTop, w: W - SAFE * 2, h: headH }, { size: 100, valign: photo ? 'bottom' : 'top', ...(photo ? {} : { bg: '$black', ink: '$white' }) }),
          { type: 'repeat', over: items, count: list.length, x: SAFE, y: top, dy: rowH, layers: [
            { type: 'text', role: 'number', bind: dated ? 'item.date' : 'item.n', x: 0, y: 6, w: ord, h: rowH - 12, font: 'display', size: ordSize, minSize: 40, maxLines: 1, color: '$accent', align: 'left', valign: 'middle' },
            { type: 'text', role: 'body', bind: items === 'schedule' ? 'item.what' : 'item.text', x: ord + 30, y: 8, w: W - SAFE * 2 - ord - 30, h: rowH - 18, font: t.font, size: t.size, minSize: 28, maxLines: t.long ? 4 : 2, lineHeight: t.long ? 1.16 : 1, color: '$ink', align: 'left', valign: 'middle', case: t.case },
            { type: 'shape', shape: 'rect', x: 0, y: rowH - 2, w: W - SAFE * 2, h: 2, color: '$rule' },
          ] },
        ],
      };
    },
    // Photo on top, a paper panel with the story under it, the headline pill on the seam.
    'photo-split'(d) {
      const items = d.bullets?.length ? 'bullets' : d.timeline?.length ? 'timeline' : '';
      const list = items ? d[items].slice(0, 6) : [];
      const below = list.length || d.body || d.quotes?.length;
      // Few lines: more photo, the words in the band they need (never an empty paper third).
      const seam = list.length > 4 ? 640 : list.length > 2 ? 700 : list.length === 2 ? 820 : list.length === 1 ? 900 : below ? 860 : H;
      const headH = d.headline && d.headline.length > 40 ? 250 : 180;
      const startY = seam + 60;
      const step = list.length ? Math.floor((1206 - startY) / list.length) : 0;
      const t = list.length ? listType(list, step - 16, 52, 38) : null;
      return {
        structure: 'photo-split', name: 'Photo and story', tone: 'paper', why: 'The photo on top, the story on a clean panel under it.',
        layers: [
          { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
          esPhoto('subject', 0, 0, W, seam),
          esMist(seam - (below ? 160 : 520), below ? 160 : 520, { color: '$deep' }),
          pillHead(d, below ? { x: SAFE, y: seam - headH + 24, w: W - SAFE * 2, h: headH } : { x: SAFE, y: 760, w: W - SAFE * 2, h: 440 }, { size: below ? 100 : 124, valign: 'bottom' }),
          ...(d.body && !list.length ? [{ type: 'text', role: 'body', bind: 'body', x: SAFE, y: startY, w: W - SAFE * 2, h: 1206 - startY, font: 'body', size: 46, minSize: 30, maxLines: 10, lineHeight: 1.2, color: '$ink', align: 'left', valign: 'top' }] : []),
          ...(d.quotes?.length && !list.length && !d.body ? [{ type: 'text', role: 'quote', bind: 'quotes.0.text', x: SAFE, y: startY, w: W - SAFE * 2, h: 1206 - startY, font: 'display', size: 84, minSize: 34, maxLines: 8, color: '$ink', align: 'left', valign: 'top' }] : []),
          ...(list.length ? [{ type: 'repeat', over: items, x: SAFE, y: startY, dy: step, layers: [
            { type: 'shape', shape: 'rect', x: 0, y: 12, w: 18, h: 18, color: '$accent', notQuote: true },
            { type: 'text', role: 'label', text: '“', marker: true, onlyQuote: true, x: 0, y: 0, w: 38, h: 60, font: 'display', size: 76, minSize: 60, maxLines: 1, color: '$accent', align: 'left', valign: 'top', guard: false },
            { type: 'text', role: 'body', bind: 'item.text', x: 40, y: 0, w: W - SAFE * 2 - 40, h: step - 14, font: t.font, size: t.size, minSize: 28, maxLines: t.long ? 4 : 2, lineHeight: t.long ? 1.16 : 1, color: '$ink', align: 'left', valign: 'top', case: t.case },
          ] }] : []),
        ],
      };
    },
    'ranked-photo-list'(d) {
      const n = Math.min(d.rows.length, 8);
      const title = titleFor(d);
      const top = CONTENT_TOP + 170;
      const rowH = Math.floor((1210 - top) / n);
      const sq = Math.min(84, rowH - 24);
      const hasRowPhoto = d.rows.slice(0, n).every(r => r.photo);
      const hasTeam = d.rows.slice(0, n).every(r => r.team);
      const nameX = sq + 24;
      const photoW = hasRowPhoto ? Math.round(rowH * 1.05) : 0;
      return {
        structure: 'ranked-photo-list', name: 'Ranked list', tone: 'paper', why: 'Our listicle: the ranking in order, a photo and the number on every row.',
        layers: [
          { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
          pillHead(d, { x: SAFE, y: CONTENT_TOP, w: W - SAFE * 2, h: 150 }, { size: 84, maxLines: 2, valign: 'top', title }),
          { type: 'repeat', over: 'rows', count: n, x: SAFE, y: top, dy: rowH, layers: [
            { type: 'pill', role: 'label', bind: 'item.rank', x: 0, y: (rowH - sq * 0.8) / 2, h: Math.round(sq * 0.8), maxW: sq, color: '$boxInk', bg: '$box', align: 'left' },
            { type: 'text', role: 'name', bind: 'item.name', x: nameX, y: hasTeam ? 8 : 12, w: 480 - (hasRowPhoto ? 60 : 0), h: hasTeam ? rowH * 0.55 : rowH - 24, font: 'display', size: Math.round(rowH * (hasTeam ? 0.36 : 0.42)), minSize: 24, maxLines: 1, color: '$ink', align: 'left', valign: hasTeam ? 'bottom' : 'middle' },
            ...(hasTeam ? [{ type: 'text', role: 'label', bind: 'item.team', x: nameX, y: rowH * 0.55 + 6, w: 520, h: rowH * 0.4 - 10, font: 'condensed', size: Math.round(rowH * 0.22), minSize: 22, maxLines: 1, color: '$inkSoft', align: 'left', valign: 'top', case: 'upper' }] : []),
            ...(hasRowPhoto ? [{ type: 'photo', photo: 'item', x: W - SAFE * 2 - photoW, y: 4, w: photoW, h: rowH - 8, mask: 'rect', focus: { x: 0.5, y: 0.25 } }] : []),
            { type: 'shape', shape: 'rect', x: 0, y: rowH - 2, w: W - SAFE * 2, h: 2, color: '$rule' },
          ] },
          ...(d.rows.slice(0, n).every(r => r.value) ? [{ type: 'repeat', over: 'rows', count: n, x: SAFE, y: top, dy: rowH, layers: [
            { type: 'text', role: 'number', bind: 'item.value', x: W - SAFE * 2 - photoW - 250, y: 10, w: 230, h: rowH - 20, font: 'display', size: Math.round(rowH * 0.38), minSize: 24, maxLines: 1, color: '$accent', align: 'right', valign: 'middle' },
          ] }] : []),
        ].filter(Boolean),
      };
    },
    // The top three as full-bleed photo columns (No. 1 in the middle, widest), the rest listed under them.
    podium(d) {
      const title = titleFor(d);
      const rest = d.rows.slice(3, 9);
      const photos = d.rows.slice(0, 3).every(r => r.photo);
      const values = d.rows.every(r => r.value);
      const stripH = !rest.length ? 1350 : rest.length <= 2 ? 1000 : 760;
      const w1 = 440;
      const w2 = (W - w1) / 2;
      const cols = [{ k: 1, x: 0, w: w2 }, { k: 0, x: w2, w: w1 }, { k: 2, x: w2 + w1, w: w2 }];
      const listY = stripH + 30;
      const listCols = rest.length >= 3 ? 2 : 1;
      const listRows = Math.ceil(rest.length / listCols);
      const rowH = rest.length ? Math.floor((1206 - listY) / listRows) : 0;
      const colW = listCols > 1 ? (W - SAFE * 2 - 30) / 2 : W - SAFE * 2 - 240;
      const layers = [
        { type: 'background', fill: { kind: 'solid', colors: ['$mist'] } },
        ...cols.map(c => (photos ? esPhoto(`rows.${c.k}`, c.x, 0, c.w, stripH, { focus: { x: 0.5, y: 0.22 } }) : band(0, stripH, c.k === 0 ? '$box' : '$bg2', { x: c.x, w: c.w }))),
        esMist(stripH - 330, 330),
        { type: 'shape', shape: 'rect', x: w2 - 3, y: 0, w: 6, h: stripH, color: '$white' },
        { type: 'shape', shape: 'rect', x: w2 + w1 - 3, y: 0, w: 6, h: stripH, color: '$white' },
        pillHead(d, { x: 230, y: CONTENT_TOP - 4, w: 620, h: 140 }, { size: 80, maxLines: 2, valign: 'top', align: 'center', title }),
        ...cols.flatMap(c => {
          const x = Math.max(c.x + 24, SAFE);
          const w = Math.min(c.x + c.w - 24, W - SAFE) - x;
          return [
            ...(photos ? [] : [{ type: 'text', role: 'number', bind: `rows.${c.k}.rank`, x, y: 380, w, h: 220, font: 'display', size: c.k === 0 ? 240 : 180, minSize: 60, maxLines: 1, color: c.k === 0 ? '$boxInk' : '$accent', align: 'left', valign: 'top' }]),
            ...(photos ? [{ type: 'pill', role: 'label', bind: `rows.${c.k}.rank`, x, y: stripH - (values ? 300 : 250), h: c.k === 0 ? 96 : 72, maxW: 120, color: c.k === 0 ? '$boxInk' : '$tagInk', bg: c.k === 0 ? '$box' : '$tag' }] : []),
            { type: 'text', role: 'name', bind: `rows.${c.k}.name`, x, y: stripH - (values ? 190 : 150), w, h: 120, font: 'display', size: c.k === 0 ? 64 : 48, minSize: 26, maxLines: 2, lineHeight: 0.95, color: '$white', align: 'left', valign: 'bottom' },
            ...(values ? [{ type: 'text', role: 'number', bind: `rows.${c.k}.value`, x, y: stripH - 62, w, h: 50, font: 'display', size: c.k === 0 ? 48 : 40, minSize: 24, maxLines: 1, color: '$accent', align: 'left', valign: 'top' }] : []),
          ];
        }),
      ];
      if (rest.length) layers.push({ type: 'repeat', over: 'rows', from: 3, count: rest.length, x: SAFE, y: listY, cols: listCols, dx: listCols > 1 ? colW + 30 : 0, dy: rowH, layers: [
        { type: 'text', role: 'label', bind: 'item.rank', x: 0, y: 6, w: 80, h: rowH - 12, font: 'display', size: Math.min(80, Math.round(rowH * 0.55)), minSize: 24, maxLines: 1, color: '$accent', align: 'left', valign: 'middle' },
        { type: 'text', role: 'name', bind: 'item.name', x: 96, y: 6, w: colW - 110 - (values ? 170 : 0), h: rowH - 12, font: 'display', size: Math.min(58, Math.round(rowH * 0.4)), minSize: 24, maxLines: 2, color: '$ink', align: 'left', valign: 'middle' },
        ...(values ? [{ type: 'text', role: 'number', bind: 'item.value', x: colW - 170, y: 6, w: 160, h: rowH - 12, font: 'display', size: Math.min(52, Math.round(rowH * 0.38)), minSize: 24, maxLines: 1, color: '$accent', align: 'right', valign: 'middle' }] : []),
        { type: 'shape', shape: 'rect', x: 0, y: rowH - 2, w: colW, h: 2, color: '$rule' },
      ] });
      return { structure: 'podium', name: 'Top 3 podium', tone: 'dark', why: 'The top three as big photos, No. 1 the biggest; the rest follow in order.', layers };
    },
    'hero-stat'(d) {
      const stats = d.stats.length ? d.stats : [];
      const rest = stats.slice(1, 4);
      const title = titleFor(d);
      const photo = hasPhoto(d);
      const cellW = rest.length ? (W - SAFE * 2 - 24 * (rest.length - 1)) / rest.length : 0;
      const bg = { type: 'background', fill: { kind: 'linear', colors: ['$bg', '$bg2'], angle: 90 } };
      if (!stats.length && d.record) {
        return {
          structure: 'hero-stat', name: 'Score card', tone: photo ? 'dark' : 'vivid', why: 'The score fills the canvas; the story reads under it.',
          layers: [
            bg, ...photoTop(d, 420, { photoH: H }),
            { type: 'text', role: 'number', bind: 'record', x: SAFE, y: 560, w: W - SAFE * 2, h: 380, font: 'display', size: 400, minSize: 140, maxLines: 1, color: '$white', align: 'left', valign: 'bottom' },
            ...(d.headline ? [pillHead(d, { x: SAFE, y: 960, w: W - SAFE * 2, h: 250 }, { size: 96, maxLines: 2, valign: 'top' })] : []),
          ],
        };
      }
      return {
        structure: 'hero-stat', name: 'Hero stat', tone: photo ? 'dark' : 'vivid', why: 'One big number over the photo; the others back it up.',
        layers: [
          bg, ...photoTop(d, 470, { photoH: H }),
          pillHead(d, { x: SAFE, y: CONTENT_TOP, w: W - SAFE * 2, h: 200 }, { size: 90, maxLines: 2, valign: 'top', bg: '$white', ink: '$black', title }),
          ...(stats[0] ? [{ type: 'number', bind: 'stats.0.value', labelBind: 'stats.0.label', x: SAFE, y: 560, w: W - SAFE * 2, h: 440, size: 420, labelSize: 56, color: '$white', labelColor: '$white', align: 'left' }] : []),
          // One stat and one line of the brief: the line reads under the number.
          ...(!rest.length && d.bullets?.length === 1 ? [{ type: 'text', role: 'body', bind: 'bullets.0.text', x: SAFE, y: 1030, w: W - SAFE * 2 - 200, h: 170, font: 'display', size: 56, minSize: 34, maxLines: 3, lineHeight: 1.05, color: '$white', align: 'left', valign: 'top', case: 'as-is' }] : []),
          ...(rest.length ? [{ type: 'shape', shape: 'rect', x: SAFE, y: 1010, w: W - SAFE * 2, h: 4, color: '$accent' }] : []),
          ...rest.map((s, k) => ({ type: 'number', bind: `stats.${k + 1}.value`, labelBind: `stats.${k + 1}.label`, x: SAFE + k * (cellW + 24), y: 1030, w: cellW - (k === rest.length - 1 && cellW > 300 ? 230 : 0), h: 180, size: 170, labelSize: 34, color: '$white', labelColor: '$white', align: 'left' })),
        ],
      };
    },
    // Our bar graph: paper, a black title pill, bars in the team colour, the photo in black and white at the foot.
    'stat-bars'(d) {
      const over = (d.rows || []).filter(r => !Number.isNaN(num(r.value))).length >= 3 ? 'rows' : 'stats';
      const title = titleFor(d);
      const photo = hasPhoto(d);
      const barsH = photo ? 400 : 760;
      return {
        structure: 'stat-bars', name: 'Bar graph', tone: 'paper', why: 'Bars sized from the real numbers make the gap obvious.',
        layers: [
          { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
          ...(photo ? [esPhoto('subject', 0, 790, W, H - 790, { grayscale: true, focus: { x: 0.5, y: 0.2 } })] : []),
          pillHead(d, { x: SAFE, y: CONTENT_TOP, w: W - SAFE * 2, h: 130 }, { size: 84, maxLines: 2, valign: 'top', bg: '$black', ink: '$white', title }),
          { type: 'bars', over, x: SAFE, y: 370, w: W - SAFE * 2, h: barsH, color: '$box', track: '$white', labelColor: '$ink', valueColor: '$ink' },
        ],
      };
    },
    // Two names and their numbers on a team-colour field under their photos.
    'comparison-grid'(d) {
      const m = d.compare.metrics.slice(0, 6);
      const two = Boolean(photoAt(d, 0) && photoAt(d, 1));
      const one = !two && Boolean(photoAt(d, 0));
      const bandH = two || one ? 700 : 0;
      const top = (bandH || 480) + 40;
      const rowH = Math.min(bandH ? 160 : 240, Math.floor((1206 - top) / m.length));
      const colW = 300;
      return {
        structure: 'comparison-grid', name: 'Head-to-head', tone: 'dark', why: 'Both players up top, the numbers side by side under them.',
        layers: [
          { type: 'background', fill: { kind: 'solid', colors: ['$mist'] } },
          ...(two ? [esPhoto('subject', 0, 0, W / 2, bandH), esPhoto('subject.1', W / 2, 0, W / 2, bandH), { type: 'shape', shape: 'rect', x: W / 2 - 3, y: 0, w: 6, h: bandH, color: '$white' }] : one ? [esPhoto('subject', 0, 0, W, bandH)] : []),
          ...(bandH ? [esMist(bandH - 300, 300)] : []),
          pillHead(d, { x: 230, y: CONTENT_TOP - 4, w: 620, h: 140 }, { size: 84, maxLines: 2, valign: 'top', align: 'center' }),
          namePill('compare.a.name', SAFE, (bandH || 500) - 110, { maxW: 440, bg: '$box', ink: '$boxInk' }),
          namePill('compare.b.name', W - SAFE - 440, (bandH || 500) - 110, { maxW: 440, align: 'right' }),
          { type: 'repeat', over: 'metrics', x: SAFE, y: top, dy: rowH, layers: [
            { type: 'text', role: 'number', bind: 'item.a', x: 0, y: 8, w: colW, h: rowH - 24, font: 'display', size: Math.round(rowH * 0.66), minSize: 30, maxLines: 1, color: '$white', align: 'left', valign: 'middle' },
            tagPill('item.label', (W - SAFE * 2) / 2 - 130, (rowH - 50) / 2, { maxW: 260, align: 'center' }),
            { type: 'text', role: 'number', bind: 'item.b', x: W - SAFE * 2 - colW, y: 8, w: colW, h: rowH - 24, font: 'display', size: Math.round(rowH * 0.66), minSize: 30, maxLines: 1, color: '$accent', align: 'right', valign: 'middle' },
            { type: 'shape', shape: 'rect', x: 0, y: rowH - 2, w: W - SAFE * 2, h: 2, color: '$rule' },
          ] },
        ],
      };
    },
    // Two people side by side: a full-height photo each, a mist, the name pill and that side's facts.
    'split-facts'(d) {
      const v = d.versus;
      const n = Math.max(v.a.facts.length, v.b.facts.length);
      const colW = 440;
      const xs = [SAFE, W / 2 + SAFE - 10];
      const pa = photoAt(d, 0);
      const pb = photoAt(d, 1);
      // The faces keep the top third clear (FACE_RULE): the headline pill sits
      // on the seam in the band under them, the mist starts below the faces.
      const headY = Math.round(H / 3) + 20;
      const nameY = headY + 280;
      const top = nameY + 96;
      const rowH = Math.floor((1206 - top) / n);
      const t = listType([...v.a.facts, ...v.b.facts], rowH - 10, 50, 36);
      const layers = [
        { type: 'background', fill: { kind: 'solid', colors: ['$mist'] } },
        ...(pa ? [esPhoto('subject', 0, 0, W / 2, H)] : [band(0, H, '$bg2', { w: W / 2 })]),
        ...(pb ? [esPhoto('subject.1', W / 2, 0, W / 2, H)] : [band(0, H, '$deep', { x: W / 2, w: W / 2 })]),
        esMist(headY - 70, H - headY + 70),
        { type: 'shape', shape: 'rect', x: W / 2 - 3, y: 0, w: 6, h: H, color: '$white' },
        pillHead(d, { x: SAFE, y: headY, w: W - SAFE * 2, h: 250 }, { size: 100, maxLines: 3, valign: 'middle', align: 'center', bg: '$white', ink: '$black' }),
      ];
      ['a', 'b'].forEach((k, i) => {
        if (v[k].name) layers.push(namePill(`versus.${k}.name`, xs[i], nameY, { maxW: colW, bg: '$box', ink: '$boxInk' }));
        layers.push({ type: 'repeat', over: `facts${k.toUpperCase()}`, x: xs[i], y: top, dy: rowH, layers: [
          { type: 'text', role: 'body', bind: 'item.text', x: 0, y: 0, w: colW, h: rowH - 12, font: t.font, size: t.size, minSize: 30, maxLines: t.long ? 4 : 3, lineHeight: t.long ? 1.14 : 0.98, color: '$white', align: 'left', valign: 'top', case: t.case },
        ] });
      });
      return { structure: 'split-facts', name: 'Side by side', tone: 'dark', why: 'Each player on their own half: photo, name and facts.', layers };
    },
    // Our two-person grid: photo | panel on top, panel | photo below, the headline pill on the seam.
    'versus-cards'(d) {
      const v = d.versus;
      const pa = photoAt(d, 0);
      const pb = photoAt(d, 1);
      const seam = 675;
      const headH = d.headline ? (d.headline.length > 22 ? 230 : 130) : 0;
      // The headline pill straddles the seam only in a band clear of faces
      // (FACE_RULE): photo A runs under it (its lower half, not the face), photo B
      // starts below it so its face (the top third) stays uncovered.
      const aEnd = seam + Math.round(headH / 2);
      const bTop = seam + Math.round(headH / 2) + (headH ? 10 : 0);
      const layers = [
        { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
        ...(pa ? [esPhoto('subject', 0, 0, W / 2, aEnd)] : [band(0, aEnd, '$box', { w: W / 2 })]),
        ...(pb ? [esPhoto('subject.1', W / 2, bTop, W / 2, H - bTop)] : [band(bTop, H - bTop, '$box', { x: W / 2, w: W / 2 })]),
      ];
      const panel = (k, x, y0, y1) => {
        const facts = v[k].facts;
        const nameY = y0;
        const top = nameY + (v[k].name ? 96 : 0);
        const rowH = Math.floor((y1 - top) / facts.length);
        const t = listType(facts, rowH - 10, 52, 34);
        if (v[k].name) layers.push(namePill(`versus.${k}.name`, x, nameY, { maxW: 440, bg: '$box', ink: '$boxInk' }));
        layers.push({ type: 'repeat', over: `facts${k.toUpperCase()}`, x, y: top, dy: rowH, layers: [
          { type: 'text', role: 'body', bind: 'item.text', x: 0, y: 0, w: 440, h: rowH - 10, font: t.font, size: t.size, minSize: 30, maxLines: t.long ? 4 : 3, lineHeight: t.long ? 1.14 : 0.98, color: '$ink', align: 'left', valign: 'top', case: t.case },
        ] });
      };
      panel('a', W / 2 + SAFE - 10, CONTENT_TOP + 20, seam - headH / 2 - 30);
      panel('b', SAFE, seam + headH / 2 + 30, 1206);
      if (d.headline) layers.push(pillHead(d, { x: SAFE, y: seam - headH / 2, w: W - SAFE * 2, h: headH }, { size: 100, maxLines: 2, valign: 'middle', align: 'center', bg: '$black', ink: '$white' }));
      return { structure: 'versus-cards', name: 'Two-up grid', tone: 'paper', why: 'Our two-person grid: each player\'s photo beside their own facts.', layers };
    },
    // Two halves: each player's photo up top, then that side's numbers stacked.
    'split-versus'(d) {
      const m = d.compare.metrics.slice(0, 4);
      const two = Boolean(photoAt(d, 0) && photoAt(d, 1));
      const bandH = two ? 620 : 0;
      const top = (two ? bandH : 330) + 30;
      const cell = Math.floor((1206 - top) / m.length);
      return {
        structure: 'split-versus', name: 'Split versus', tone: 'vivid', why: 'Two halves, one per player, the numbers stacked under each.',
        layers: [
          { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
          { type: 'shape', shape: 'rect', x: W / 2, y: 0, w: W / 2, h: H, color: '$deep' },
          ...(two ? [esPhoto('subject', 0, 0, W / 2, bandH), esPhoto('subject.1', W / 2, 0, W / 2, bandH), esMist(bandH - 260, 260, { color: '$deep' })] : []),
          { type: 'shape', shape: 'rect', x: W / 2 - 3, y: 0, w: 6, h: H, color: '$white' },
          namePill('compare.a.name', SAFE, (two ? bandH : 330) - 100, { maxW: 440 }),
          namePill('compare.b.name', W / 2 + SAFE - 10, (two ? bandH : 330) - 100, { maxW: 440 }),
          { type: 'repeat', over: 'metrics', count: m.length, x: 0, y: top, dy: cell, layers: [
            { type: 'number', bind: 'item.a', labelBind: 'item.label', x: SAFE, y: 0, w: 440, h: cell - 24, size: 160, labelSize: 32, color: '$white', labelColor: '$white', align: 'left' },
            { type: 'number', bind: 'item.b', labelBind: 'item.label', x: W / 2 + SAFE - 10, y: 0, w: 380, h: cell - 24, size: 160, labelSize: 32, color: '$white', labelColor: '$white', align: 'left' },
          ] },
        ],
      };
    },
    // Our quote post: the photo, a dark mist, the exact words in white pill boxes, the speaker's tag.
    'quote-stat'(d) {
      const hasStat = d.stats?.length;
      const photo = hasPhoto(d);
      return {
        structure: 'quote-stat', name: 'Quote and stat', tone: 'dark', why: 'The exact words in ES boxes over the photo, with the number that backs them.',
        layers: [
          { type: 'background', fill: { kind: 'linear', colors: ['$bg2', '$bg'], angle: 90 } },
          ...(photo ? photoTop(d, 380, { photoH: H }) : []),
          { type: 'text', role: 'quote', bind: 'quotes.0.text', x: SAFE, y: photo ? 520 : CONTENT_TOP + 40, w: W - SAFE * 2, h: hasStat ? 470 : 580, font: 'pill', size: 92, minSize: 44, maxLines: 6, color: '$black', align: 'left', valign: 'bottom', box: { color: '$white' }, quoteMarks: true },
          ...(d.quotes[0].by ? [namePill('quotes.0.by', SAFE + 6, photo ? (hasStat ? 1010 : 1120) : (hasStat ? 830 : 940), { h: 56, maxW: 600, bg: '$box', ink: '$boxInk' })] : []),
          ...(hasStat ? [{ type: 'number', bind: 'stats.0.value', labelBind: 'stats.0.label', x: SAFE, y: photo ? 1080 : 930, w: 700, h: photo ? 130 : 270, size: photo ? 110 : 240, labelSize: 32, color: '$accent', labelColor: '$white', align: 'left' }] : []),
        ],
      };
    },
    // Photo on top, the words on a paper panel under it, the speaker in caps, the stat in the team colour.
    'quote-card'(d) {
      const hasStat = d.stats?.length;
      const seam = 640;
      return {
        structure: 'quote-card', name: 'Quote panel', tone: 'paper', why: 'The photo up top, the exact words big on a clean panel under it.',
        layers: [
          { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
          esPhoto('subject', 0, 0, W, seam),
          { type: 'text', role: 'label', text: '“', x: SAFE, y: seam + 10, w: 200, h: 170, font: 'display', size: 260, minSize: 120, maxLines: 1, color: '$box', align: 'left', valign: 'top', guard: false },
          { type: 'text', role: 'quote', bind: 'quotes.0.text', x: SAFE, y: seam + 150, w: W - SAFE * 2, h: hasStat ? 270 : 340, font: 'display', size: 84, minSize: 36, maxLines: 5, lineHeight: 0.96, color: '$ink', align: 'left', valign: 'top' },
          ...(d.quotes[0].by ? [namePill('quotes.0.by', SAFE, hasStat ? seam + 440 : seam + 510, { h: 56, maxW: 600, bg: '$black', ink: '$white' })] : []),
          ...(hasStat ? [{ type: 'number', bind: 'stats.0.value', labelBind: 'stats.0.label', x: SAFE, y: seam + 510, w: 700, h: 1206 - seam - 510, size: 120, labelSize: 30, color: '$box', labelColor: '$ink', align: 'left' }] : []),
        ],
      };
    },
    'schedule-list'(d) {
      const list = d.schedule.slice(0, 7);
      const photo = hasPhoto(d);
      const headTop = photo ? 360 : CONTENT_TOP;
      const headH = photo ? 250 : 180;
      const top = headTop + headH + 30;
      const rowH = Math.floor((1206 - top) / list.length);
      return {
        structure: 'schedule-list', name: 'Schedule', tone: photo ? 'dark' : 'vivid', why: 'One row per game: when, who, where.',
        layers: [
          { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
          ...(photo ? photoTop(d, 330, { photoH: H }) : []),
          pillHead(d, { x: SAFE, y: headTop, w: W - SAFE * 2, h: headH }, { size: 96, maxLines: 2, valign: photo ? 'bottom' : 'top', bg: '$white', ink: '$black', title: titleFor(d) || '' }),
          { type: 'repeat', over: 'schedule', x: SAFE, y: top, dy: rowH, layers: [
            tagPill('item.when', 0, Math.max(6, (rowH - 54) / 2 - 24), { h: 54, maxW: 330, bg: '$box', ink: '$boxInk' }),
            { type: 'text', role: 'name', bind: 'item.what', x: 350, y: 6, w: W - SAFE * 2 - 350, h: (rowH - 14) * 0.6, font: 'display', size: Math.min(80, Math.round(rowH * 0.42)), minSize: 26, maxLines: 1, color: '$white', align: 'left', valign: 'bottom' },
            ...(list.every(it => it.where) ? [{ type: 'text', role: 'label', bind: 'item.where', x: 350, y: (rowH - 14) * 0.6 + 8, w: W - SAFE * 2 - 350, h: (rowH - 14) * 0.4 - 8, font: 'condensed', size: 34, minSize: 22, maxLines: 1, color: '$white', align: 'left', valign: 'top', case: 'upper' }] : []),
            { type: 'shape', shape: 'rect', x: 0, y: rowH - 2, w: W - SAFE * 2, h: 2, color: '$rule' },
          ] },
        ],
      };
    },
    'before-after'(d) {
      const photo = hasPhoto(d);
      return {
        structure: 'before-after', name: 'Before and after', tone: 'dark', why: 'The change in the headline, said big over the photo.',
        layers: [
          { type: 'background', fill: { kind: 'linear', colors: ['$bg2', '$bg'], angle: 90 } },
          ...(photo ? photoTop(d, 360, { photoH: H }) : []),
          pillHead(d, { x: SAFE, y: CONTENT_TOP, w: W - SAFE * 2, h: 250 }, { size: 80, maxLines: 3, valign: 'top', bg: '$white', ink: '$black' }),
          tagPill('sides.0.label', SAFE, 650, { h: 54, maxW: 300, bg: '$white', ink: '$black' }),
          { type: 'text', role: 'highlight', bind: 'sides.0.text', x: SAFE, y: 720, w: W - SAFE * 2, h: 190, font: 'display', size: 130, minSize: 50, maxLines: 2, color: '$white', align: 'left', valign: 'top' },
          tagPill('sides.1.label', SAFE, 930, { h: 54, maxW: 300, bg: '$box', ink: '$boxInk' }),
          { type: 'text', role: 'highlight', bind: 'sides.1.text', x: SAFE, y: 1000, w: W - SAFE * 2 - 240, h: 206, font: 'display', size: 130, minSize: 50, maxLines: 2, color: '$accent', align: 'left', valign: 'top' },
        ],
      };
    },
    'score-hero'(d) {
      const photo = hasPhoto(d);
      return {
        structure: 'score-hero', name: 'Score hero', tone: photo ? 'dark' : 'vivid', why: 'The score is the story.',
        layers: [
          { type: 'background', fill: { kind: 'radial', colors: ['$bg2', '$bg'], at: { x: 0.5, y: 0.45 } } },
          ...(photo ? photoTop(d, 380, { photoH: H }) : []),
          { type: 'text', role: 'number', bind: 'record', x: SAFE, y: photo ? 560 : 400, w: W - SAFE * 2, h: 420, font: 'display', size: 420, minSize: 120, maxLines: 1, color: '$white', align: 'center', valign: 'middle' },
          pillHead(d, { x: SAFE, y: photo ? 990 : 860, w: W - SAFE * 2, h: photo ? 216 : 330 }, { size: 96, align: 'center', maxLines: 3, valign: 'top', title: d.subject || '' }),
        ],
      };
    },
    'editorial-cover'(d) {
      return {
        structure: 'editorial-cover', name: 'Cover', tone: 'dark', why: 'Our cover: the photo with the headline in ES boxes over a team-colour mist.',
        layers: [
          { type: 'background', fill: { kind: 'solid', colors: ['$bg'] } },
          esPhoto('subject', 0, 0, W, H),
          esMist(560, 790),
          ...(d.body ? [{ type: 'text', role: 'body', bind: 'body', x: SAFE, y: 980, w: W - SAFE * 2 - 230, h: 226, font: 'body', size: 36, minSize: 28, maxLines: 5, lineHeight: 1.2, color: '$white', align: 'left', valign: 'top' }] : []),
          ...(d.headline ? [pillHead(d, { x: SAFE, y: d.body ? 560 : 760, w: W - SAFE * 2, h: d.body ? 400 : 440 }, { size: 130, maxLines: 4, valign: 'bottom', cascade: [0, 0, 0.9, 1.25] })]
            : d.quotes?.length ? [{ type: 'text', role: 'quote', bind: 'quotes.0.text', x: SAFE, y: 760, w: W - SAFE * 2, h: 440, font: 'pill', size: 96, minSize: 44, maxLines: 6, color: '$black', align: 'left', valign: 'bottom', box: { color: '$white' }, quoteMarks: true }] : []),
        ],
      };
    },
  };
  function fallbackSpec(structure, data) {
    const fn = BUILD[structure];
    if (!fn) return null;
    try {
      const spec = fn(data);
      spec.layers = spec.layers.filter(Boolean);
      return spec;
    } catch (error) { return null; }
  }

  // ─── 7. The critic's improvement round ───────────────────────────────────
  // ops: [{ op: 'move'|'resize', id, x?, y?, w?, h? }, { op: 'size', id, size?, minSize?, maxLines? },
  //       { op: 'color', id, color: '$token' }, { op: 'align', id, align }, { op: 'remove', id } (decorative only),
  //       { op: 'tone', tone }, { op: 'fix', name } (a frameup-compose FIXES name)]
  const OPS = ['move', 'resize', 'size', 'color', 'align', 'remove', 'tone', 'fix', 'valign', 'lineHeight'];
  function applyOps(scene, ops = [], ctx = {}) {
    let current = JSON.parse(JSON.stringify(scene));
    const applied = [];
    const skipped = [];
    const data = ctx.data || {};
    for (const raw of (Array.isArray(ops) ? ops : []).slice(0, 12)) {
      const op = raw && typeof raw === 'object' ? raw : {};
      if (!OPS.includes(op.op)) { skipped.push({ op, why: 'unknown op' }); continue; }
      let next = JSON.parse(JSON.stringify(current));
      const layer = op.id ? next.layers.find(l => l.id === op.id) : null;
      if (['move', 'resize', 'size', 'color', 'align', 'remove', 'valign', 'lineHeight'].includes(op.op) && !layer) { skipped.push({ op, why: 'no such layer' }); continue; }
      if (op.op === 'move' || op.op === 'resize') ['x', 'y', 'w', 'h'].forEach(k => { if (Number.isFinite(Number(op[k]))) layer[k] = Math.round(Number(op[k])); });
      else if (op.op === 'size') {
        if (Number(op.size) >= MIN_TYPE && Number(op.size) <= 460) layer.size = Math.round(Number(op.size));
        if (Number(op.minSize) >= MIN_TYPE) layer.minSize = Math.round(Number(op.minSize));
        if (Number(op.maxLines) >= 1 && Number(op.maxLines) <= 10) layer.maxLines = Math.round(Number(op.maxLines));
      } else if (op.op === 'color') {
        const map = tokenMap(next.palette || {});
        const c = resolveColor(String(op.color || ''), map);
        if (!c) { skipped.push({ op, why: 'not a palette colour' }); continue; }
        if (layer.type === 'pill' && op.key === 'bg') layer.bg = c; else layer.color = c;
      } else if (op.op === 'align') { if (['left', 'center', 'right'].includes(op.align)) layer.align = op.align; }
      else if (op.op === 'valign') { if (['top', 'middle', 'bottom'].includes(op.valign)) layer.valign = op.valign; }
      else if (op.op === 'lineHeight') { if (Number(op.lineHeight) >= 0.8 && Number(op.lineHeight) <= 1.5) layer.lineHeight = Number(op.lineHeight); }
      else if (op.op === 'remove') {
        if (layer.slot || layer.photoSlot || layer.type === 'background') { skipped.push({ op, why: 'only decorative layers can be removed' }); continue; }
        next.layers = next.layers.filter(l => l !== layer);
      } else if (op.op === 'tone') {
        if (!TONES.includes(op.tone)) { skipped.push({ op, why: 'unknown tone' }); continue; }
        next = retone(next, op.tone);
      } else if (op.op === 'fix') {
        const C = compose();
        if (!C || !C.FIXES.includes(op.name)) { skipped.push({ op, why: 'unknown fix' }); continue; }
        next = C.applyFix(next, op.name);
      }
      const check = validate(JSON.parse(JSON.stringify(next)), data, { gate: ctx.gate });
      const before = ctx.baseErrors ?? validate(JSON.parse(JSON.stringify(current)), data, { gate: ctx.gate }).errors.length;
      if (check.errors.length > before) { skipped.push({ op, why: `breaks a rule: ${check.errors[0]?.msg || ''}`.slice(0, 160) }); continue; }
      current = next;
      applied.push(op);
    }
    return { scene: current, applied, skipped };
  }
  // A new tone: every colour that was a token of the old palette becomes the same token of the new one.
  function retone(scene, tone) {
    const next = JSON.parse(JSON.stringify(scene));
    const base = next.layout?.base || {};
    const oldMap = tokenMap(next.palette || {});
    const pal = paletteFor(base, tone);
    const newMap = tokenMap(pal);
    const reverse = new Map();
    Object.entries(oldMap).forEach(([k, v]) => { const h = normHex(v); if (h && !reverse.has(h)) reverse.set(h, k); });
    const swap = c => { const h = normHex(c); const k = h && reverse.get(h); return k ? normHex(newMap[k]) || c : c; };
    next.layers.forEach(l => {
      COLOR_KEYS.forEach(k => { if (typeof l[k] === 'string') l[k] = swap(l[k]); });
      if (l.box?.color) l.box.color = swap(l.box.color);
      if (l.highlight?.color) l.highlight.color = swap(l.highlight.color);
      if (l.fill?.colors) l.fill.colors = l.fill.colors.map(swap);
    });
    next.tone = tone;
    next.palette = { ...pal, allowed: [...new Set([...(pal.allowed || []), ...Object.values(newMap).map(normHex)].filter(Boolean))] };
    return next;
  }

  // ─── 8. Edits (panel and the "Edit with AI" box) ─────────────────────────
  // patch: { op: 'text', id | slot, text }      the person's own edit (kept as typed, layer casing)
  //        { op: 'tone', tone }                 palette / mood
  //        { op: 'photo', id | slot, url, focus? } swap a photo
  //        { op: 'remove', id | group }         drop a block (its whole group)
  //        { op: 'add', layer, after? }         add a block (checked)
  //        { op: 'move' | 'resize' | 'size' | 'color' | 'align', ... }  as applyOps
  //        or { ops: [...] } for several at once.
  function applyEditPatch(scene, patch, ctx = {}) {
    const list = Array.isArray(patch?.ops) ? patch.ops : [patch];
    let current = JSON.parse(JSON.stringify(scene));
    const applied = [];
    const skipped = [];
    for (const p of list) {
      if (!p || typeof p !== 'object') continue;
      const find = () => current.layers.find(l => (p.id && l.id === p.id) || (p.slot && l.slot === p.slot) || (p.slot && l.photoSlot === p.slot));
      if (p.op === 'text') {
        const layer = find();
        if (!layer || !(layer.type === 'text' || layer.type === 'pill' || layer.type === 'number')) { skipped.push({ patch: p, why: 'no text layer' }); continue; }
        const value = String(p.text ?? '').replace(/\r/g, '').slice(0, 400);
        if (layer.type === 'number') {
          const m = clean(value).match(/^([$£€#]?)\s*([\d.,]+)\s*(%|\+|[kKmMbB]\b)?$/);
          if (!m) { skipped.push({ patch: p, why: 'not a number' }); continue; }
          layer.prefix = m[1]; layer.value = m[2]; layer.suffix = m[3] || '';
        } else layer.text = applyCase(value, layer.font === 'display' || layer.font === 'pill' || layer.box || layer.type === 'pill' ? (isAllCaps(layer.text) ? 'upper' : 'as-is') : 'as-is');
        layer.edited = true;
        applied.push(p);
      } else if (p.op === 'photo') {
        const layer = find() || current.layers.find(l => l.type === 'photo');
        if (!layer || layer.type !== 'photo' || !/^(?:https?:|data:image\/|\/)/.test(String(p.url || ''))) { skipped.push({ patch: p, why: 'no photo layer or bad url' }); continue; }
        layer.src = String(p.url);
        if (p.focus) layer.focus = p.focus; else delete layer.focus;
        applied.push(p);
      } else if (p.op === 'remove') {
        const target = find();
        const group = p.group || target?.group;
        const before = current.layers.length;
        current.layers = current.layers.filter(l => (group ? l.group !== group : l !== target) || l.type === 'background');
        if (current.layers.length === before) skipped.push({ patch: p, why: 'nothing to remove' }); else applied.push(p);
      } else if (p.op === 'add') {
        const layer = p.layer && typeof p.layer === 'object' ? JSON.parse(JSON.stringify(p.layer)) : null;
        if (!layer || !TYPES.includes(layer.type) || layer.type === 'background') { skipped.push({ patch: p, why: 'bad layer' }); continue; }
        const map = tokenMap(current.palette || {});
        COLOR_KEYS.forEach(k => { if (k in layer) layer[k] = resolveColor(layer[k], map) || map.ink; });
        if (layer.box) layer.box.color = resolveColor(layer.box.color || '$box', map) || map.box;
        layer.id = `L${Math.max(0, ...current.layers.map(l => Number(String(l.id || '').slice(1)) || 0)) + 1}`;
        if (layer.type === 'text' || layer.type === 'pill') { layer.text = clean(layer.text); layer.free = true; }
        const at = p.after ? current.layers.findIndex(l => l.id === p.after) + 1 : current.layers.length;
        current.layers.splice(at > 0 ? at : current.layers.length, 0, layer);
        const check = validate(JSON.parse(JSON.stringify(current)), ctx.data || {}, { gate: false });
        if (check.errors.some(e => String(e.msg).startsWith(layer.id))) { current.layers = current.layers.filter(l => l !== layer); skipped.push({ patch: p, why: check.errors.find(e => String(e.msg).startsWith(layer.id)).msg }); continue; }
        applied.push(p);
      } else if (p.op === 'tone') {
        if (!TONES.includes(p.tone)) { skipped.push({ patch: p, why: 'unknown tone' }); continue; }
        current = retone(current, p.tone);
        applied.push(p);
      } else if (OPS.includes(p.op)) {
        const r = applyOps(current, [p], { data: ctx.data || {}, gate: false });
        current = r.scene;
        applied.push(...r.applied);
        skipped.push(...r.skipped.map(s => ({ patch: s.op, why: s.why })));
      } else skipped.push({ patch: p, why: 'unknown op' });
    }
    return { scene: current, applied, skipped };
  }
  const isAllCaps = text => { const t = clean(text); return Boolean(t) && t === t.toUpperCase() && /[A-Z]/.test(t); };
  // The editable pieces of a scene, in reading order (panel list).
  function editable(scene) {
    return (scene?.layers || []).map(l => {
      if (l.type === 'text' || l.type === 'pill') return l.ordinal || (l.role === 'label' && l.text === '“') ? null : { id: l.id, kind: 'text', role: l.role || 'body', slot: l.slot || '', text: l.text, multiline: l.type === 'text' && (l.maxLines || 1) > 1, y: l.y || 0, x: l.x || 0 };
      if (l.type === 'number') return { id: l.id, kind: 'number', role: 'number', slot: l.slot || '', text: `${l.prefix || ''}${l.value || ''}${l.suffix || ''}`, label: l.label || '', y: l.y || 0, x: l.x || 0 };
      if (l.type === 'photo') return { id: l.id, kind: 'photo', slot: l.photoSlot || '', src: l.src, y: l.y || 0, x: l.x || 0 };
      return null;
    }).filter(Boolean).sort((a, b) => (Math.round(a.y / 40) - Math.round(b.y / 40)) || (a.x - b.x));
  }
  const ROLE_LABEL = { headline: 'Headline', kicker: 'Kicker', body: 'Text', label: 'Label', quote: 'Quote', name: 'Name', number: 'Number', highlight: 'Highlight' };
  function labelFor(item) {
    const m = String(item.slot || '').match(/^(bullets|timeline|rows|stats|quotes|schedule|sides|compare\.metrics)\.(\d+)(?:\.(\w+))?/);
    if (m) {
      const n = Number(m[2]) + 1;
      const names = { bullets: 'Bullet', timeline: 'Step', rows: 'Row', stats: 'Stat', quotes: 'Quote', schedule: 'Game', sides: 'Side', 'compare.metrics': 'Metric' };
      return `${names[m[1]]} ${n}${m[3] && !['text'].includes(m[3]) ? ` · ${m[3]}` : ''}`;
    }
    if (item.kind === 'photo') return 'Photo';
    return ROLE_LABEL[item.role] || 'Text';
  }

  // Writes a slot's text into the data (an asked-for copy edit keeps the data
  // and the design in step, so the word-for-word check follows the new words).
  function setSlot(data, slot, text) {
    let parts = String(slot || '').split('.').filter(Boolean);
    if (parts[0] === 'factsA' || parts[0] === 'factsB') parts = ['versus', parts[0] === 'factsA' ? 'a' : 'b', 'facts', ...parts.slice(1)];
    if (!parts.length || !data) return false;
    let cur = data;
    let coll = '';
    for (let i = 0; i < parts.length - 1; i += 1) {
      const p = parts[i];
      if (cur == null) return false;
      if (Array.isArray(cur)) { cur = cur[Number(p)]; continue; }
      coll = Array.isArray(cur[p]) ? p : coll;
      cur = cur[p];
    }
    const last = parts[parts.length - 1];
    if (cur == null) return false;
    // The brief's lines (data.lines, checked by validate) follow an asked-for
    // copy edit: the line that held the old words now holds the new ones.
    const follow = old => {
      const was = clean(old); const now = clean(text);
      if (!Array.isArray(data.lines) || !was || norm(was) === norm(now)) return;
      data.lines = data.lines.map(line => {
        if (norm(line) === norm(was)) return now;
        if (was.length < 4) return line;
        const i = line.toLowerCase().indexOf(was.toLowerCase());
        return i >= 0 ? `${line.slice(0, i)}${now}${line.slice(i + was.length)}` : line;
      });
    };
    if (Array.isArray(cur)) {
      const item = cur[Number(last)];
      if (!item || typeof item !== 'object') return false;
      const field = ITEM_DEFAULT[coll] || 'text';
      follow(item[field]);
      item[field] = clean(text);
      return true;
    }
    if (typeof cur !== 'object') return false;
    follow(cur[last]);
    cur[last] = clean(text);
    return true;
  }

  // ─── 9. Team templates: save and reuse ───────────────────────────────────
  // slotify: the structure with every word replaced by its slot (text the
  // person wrote never stays in a template) and every photo by its slot.
  function slotify(scene, { name = '', by = '' } = {}) {
    const layers = (scene.layers || []).map(l => {
      const c = JSON.parse(JSON.stringify(l));
      delete c.edited;
      if (c.type === 'text' || c.type === 'pill') {
        if (c.slot) { c.bind = c.group ? c.slot.replace(/^([a-z.]+?)\.(\d+)/, (m0, coll) => `item`) : c.slot; delete c.text; }
        else if (c.free) c.sample = c.text;
      }
      if (c.type === 'number' && c.slot) { c.bind = c.group ? 'item.value' : c.slot; delete c.value; delete c.prefix; delete c.suffix; if (c.labelSlot) { c.labelBind = c.group ? 'item.label' : c.labelSlot; delete c.label; } }
      if (c.type === 'photo') { c.photo = c.group && /^\w+\.\d+$/.test(c.photoSlot || '') ? 'item' : (c.photoSlot || 'subject'); delete c.src; }
      delete c.slot; delete c.photoSlot; delete c.labelSlot; delete c.user;
      return c;
    });
    // Repeated groups keep one prototype per collection (re-expanded on reuse).
    const groups = {};
    const out = [];
    layers.forEach(l => {
      const m = String(l.group || '').match(/^([a-z]+)-(\d+)$/);
      if (!m) { out.push(l); return; }
      const [, coll, idx] = m;
      const key = coll;
      if (!groups[key]) { groups[key] = { first: Number(idx), firstY: null, firstX: null, proto: [], byIdx: {}, items: new Set(), ys: {}, xs: {} }; out.push({ type: 'repeat', over: coll, __key: key }); }
      const g = groups[key];
      g.items.add(Number(idx));
      g.ys[idx] = Math.min(g.ys[idx] ?? Infinity, l.y || 0);
      g.xs[idx] = Math.min(g.xs[idx] ?? Infinity, l.x || 0);
      (g.byIdx[idx] = g.byIdx[idx] || []).push(l);
    });
    // The prototype is a plain item: a quote line's styling (role quote, its
    // quotation mark) would put a quote mark on every item of the refilled template.
    const quoteish = list => list.some(l => l.role === 'quote' || (l.marker && /^\s*["“”❝]+\s*$/.test(String(l.text || l.sample || ''))));
    Object.values(groups).forEach(g => {
      const idxs = [...g.items].sort((a, b) => a - b);
      const pick = idxs.find(i => !quoteish(g.byIdx[i])) ?? idxs[0];
      g.proto = g.byIdx[pick].map(l => ({ ...l, x: (l.x || 0) - (g.xs[pick] - g.xs[idxs[0]]), y: (l.y || 0) - (g.ys[pick] - g.ys[idxs[0]]) }));
    });
    out.forEach(l => {
      if (l.type !== 'repeat' || !l.__key) return;
      const g = groups[l.__key];
      const idxs = [...g.items].sort((a, b) => a - b);
      const y0 = g.ys[idxs[0]]; const x0 = g.xs[idxs[0]];
      const y1 = idxs[1] != null ? g.ys[idxs[1]] : y0; const x1 = idxs[1] != null ? g.xs[idxs[1]] : x0;
      const dx = x1 - x0; const dy = y1 - y0;
      const cols = dx > 0 && Math.abs(dy) < 4 ? idxs.filter(i => Math.abs(g.ys[i] - y0) < 4).length : 1;
      const rowDy = cols > 1 ? (idxs[cols] != null ? g.ys[idxs[cols]] - y0 : 0) : dy;
      l.x = x0; l.y = y0; l.from = 0; l.count = idxs.length; l.cols = cols; l.dx = dx; l.dy = rowDy;
      l.layers = g.proto.map(p => { const c = { ...p, x: (p.x || 0) - x0, y: (p.y || 0) - y0 }; delete c.group; delete c.id; return c; });
      delete l.__key;
    });
    out.forEach(l => { delete l.id; delete l.group; });
    const needs = {};
    Object.entries(groups).forEach(([k, g]) => { needs[k] = g.items.size; });
    const usesHeadline = layers.some(l => l.bind === 'headline');
    return {
      v: 1, kind: 'layout-template', name: clean(name).slice(0, 60) || scene.layout?.name || 'Team layout', by: clean(by).slice(0, 80),
      structure: scene.layout?.structure || 'custom', tone: scene.tone || 'dark', base: scene.layout?.base || null,
      needs: { ...needs, headline: usesHeadline, photos: layers.filter(l => l.type === 'photo' && !/^item$|^rows\./.test(l.photo || '')).length },
      spec: { structure: scene.layout?.structure || 'custom', name: clean(name) || scene.layout?.name || 'Team layout', tone: scene.tone || 'dark', why: 'A saved team layout.', layers: out },
      savedAt: new Date().toISOString(),
    };
  }
  // A template filled with new data: repeats re-expand to the new counts (up to the space the
  // template had), missing photos drop with their group. Placeholder slot names fill empty slots
  // only when `samples` is on (opening a blank team layout in the editor).
  function fillTemplate(template, data, opts = {}) {
    const spec = JSON.parse(JSON.stringify(template?.spec || {}));
    const d = opts.samples ? withSamples(template, data) : data;
    spec.layers = (spec.layers || []).map(l => {
      if (l.type === 'repeat') {
        const list = l.over === 'metrics' ? (d.compare?.metrics || []) : l.over === 'factsA' || l.over === 'factsB' ? (d.versus?.[l.over === 'factsA' ? 'a' : 'b']?.facts || []) : (d[l.over] || []);
        const room = Math.max(1, Number(l.count) || list.length);
        return { ...l, count: Math.min(list.length, room + (opts.grow ? 2 : 0)) };
      }
      if ((l.type === 'text' || l.type === 'pill') && !l.bind && l.sample) return { ...l, text: l.sample };
      return l;
    });
    const { scene, issues } = compile(spec, d, { palette: opts.palette || template.base || {}, swipe: opts.swipe });
    scene.layout.template = { name: template.name, savedAt: template.savedAt };
    return { scene, issues };
  }
  // Sample photos for a blank team template (the editor's own template-preview
  // photos; the person swaps them in the Photo step).
  const SAMPLE_PHOTOS = [
    { url: 'assets/infographics/sample-golf.webp', title: 'Sample photo', focus: { x: 0.42, y: 0.3 }, verified: true },
    { url: 'assets/infographics/sample-tennis.webp', title: 'Sample photo', focus: { x: 0.52, y: 0.3 }, verified: true },
  ];
  function withSamples(template, data = {}) {
    const d = JSON.parse(JSON.stringify(data || {}));
    const n = k => Math.max(1, template.needs?.[k] || 0);
    if (!d.headline && template.needs?.headline) d.headline = 'Your headline here';
    if (!d.photos?.length && (template.needs?.photos || 0) > 0) d.photos = SAMPLE_PHOTOS.slice(0, Math.max(1, template.needs.photos)).map(p => ({ ...p }));
    if (!d.versus && (template.needs?.factsA || template.needs?.factsB)) {
      d.versus = {
        a: { name: 'Player one', facts: Array.from({ length: n('factsA') }, (_, i) => ({ text: `Fact ${i + 1}` })) },
        b: { name: 'Player two', facts: Array.from({ length: n('factsB') }, (_, i) => ({ text: `Fact ${i + 1}` })) },
      };
    }
    if (!d.bullets?.length && template.needs?.bullets) d.bullets = Array.from({ length: n('bullets') }, (_, i) => ({ text: `Bullet ${i + 1}` }));
    if (!d.timeline?.length && template.needs?.timeline) d.timeline = Array.from({ length: n('timeline') }, (_, i) => ({ date: `Date ${i + 1}`, text: `Step ${i + 1}` }));
    if (!d.rows?.length && template.needs?.rows) d.rows = Array.from({ length: n('rows') }, (_, i) => ({ rank: String(i + 1), name: `Name ${i + 1}`, team: 'Team', value: '', note: '', photo: '' }));
    if (!d.schedule?.length && template.needs?.schedule) d.schedule = Array.from({ length: n('schedule') }, (_, i) => ({ when: `Day ${i + 1}`, what: `Game ${i + 1}`, where: 'Venue' }));
    if (!d.stats?.length && template.needs?.stats) d.stats = Array.from({ length: n('stats') }, () => ({ value: '0', label: 'Stat' }));
    d.facts = [...(d.facts || []), { id: 'samples', text: '0 1 2 3 4 5 6 7 8 9 10', source: 'sample' }];
    return d;
  }

  // ─── 10. Where new layouts go among the template matches ─────────────────
  // layouts: [{ score (0-10, the critic), structure }], options: the brief's
  // template options ({ confidence }). A new layout leads when the critic rates
  // it 8+ and the data is a shape the fixed templates hold poorly (a timeline,
  // a comparison grid, a schedule, a before/after, a chart, or more rows than
  // a template has), or when the best template match is low-confidence.
  const WEAK_FOR_TEMPLATES = new Set(['timeline', 'comparison', 'schedule', 'before-after', 'quote-stat', 'stats']);
  function rankOptions(layouts = [], options = [], data = {}) {
    const shape = shapeOf(data);
    const topConf = options[0]?.confidence || 'medium';
    const many = (data.bullets?.length || 0) > 6 || (data.rows?.length || 0) > 7;
    const scored = layouts.map(l => ({ ...l, lead: (Number(l.score) || 0) >= 8 && (WEAK_FOR_TEMPLATES.has(shape) || many || topConf === 'low') }));
    const leaders = scored.filter(l => l.lead).sort((a, b) => b.score - a.score);
    const rest = scored.filter(l => !l.lead).sort((a, b) => b.score - a.score);
    // Order: a leading new layout, the template matches, then the other new layouts
    // (a great layout leads; a good one sits right after the best template).
    const out = [];
    if (leaders.length) out.push(...leaders.slice(0, 1).map(l => ({ kind: 'layout', item: l })));
    if (options.length) out.push({ kind: 'option', item: options[0] });
    [...leaders.slice(1), ...rest].forEach(l => out.push({ kind: 'layout', item: l }));
    options.slice(1).forEach(o => out.push({ kind: 'option', item: o }));
    return out;
  }

  return {
    VERSION, W, H, SAFE, ZONES, CONTENT_TOP, MIN_BODY, MIN_LOWER_FILL, MIN_PHOTO_SHARE, MAX_FACE_OVERLAY, MIN_CLEAR_PHOTO, fillOf, inkBox, photoShare, esLook, faceZone, overlayAt, facesAndOverlays, FONTS, TYPES, MACROS, SHAPES, ROLES, TONES, TOKENS, MAX_LAYERS, MIN_TYPE, STRUCTURES, STRUCTURE_BY_ID, PREFERRED, OPS, PLACEHOLDER_RE,
    clean, norm, digitsIn, num,
    dataFrom, shapeOf, structuresFor, readCompare, readColumns, readSchedule, readSides, readTimelineItems,
    paletteFor, tokenMap, resolveColor, lookup, compile, validate, requiredSlots,
    polish, estimateFit, readingOrder,
    fallbackSpec, applyOps, retone, applyEditPatch, editable, labelFor, slotify, fillTemplate, rankOptions, setSlot, withSamples, SAMPLE_PHOTOS,
  };
}));
