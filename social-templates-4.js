/*
 * Data models for four Social Media templates (4:5, 1080 x 1350), all on the
 * ES light-grey "list" look (paper texture, black condensed headline top-left,
 * ES mark, a dark rule under the headline, the swipe button bottom-right):
 *
 *   stat-table      "Stat Table"         2-5 player rows: headshot box (team
 *                                        colour + faint logo), name, 1-4 stat
 *                                        columns (blue label over a dark box).
 *   bullets-photo   "Bullets + Photo"    1-4 square-bulleted paragraphs with
 *                                        *emphasis* words, a tall photo right.
 *   three-up        "Three-Up Panels"    2-4 tall photo panels, each with a
 *                                        blue ES name pill and a caption.
 *   power-rankings  "Power Rankings Grid" every team of a league (NFL 32, NBA
 *                                        30, MLB 30, NHL 32): rank tab, logo,
 *                                        movement with ES chevrons.
 *
 * Pure (no DOM): normalise / update helpers, the *emphasis* parser, the
 * ranking paste parser, the photo crop (focus box), the grid maths and the
 * row / panel layouts the editor draws (social-templates-4-editor.js).
 * Field reference: project-docs/templates-social-4.md.
 * UMD: window.ESSocialTemplates4 in the browser, module.exports under Node.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ESSocialTemplates4 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  // The four list-look templates (TYPES), then the four brief templates the
  // same editor draws (MORE_TYPES): Quote Card, Multi-Panel, Bracket, Question.
  const TYPES = Object.freeze(['stat-table', 'bullets-photo', 'three-up', 'power-rankings']);
  const MORE_TYPES = Object.freeze(['quote-card', 'multi-panel', 'bracket', 'question']);
  const ALL_TYPES = Object.freeze([...TYPES, ...MORE_TYPES]);
  const LABELS = Object.freeze({
    'stat-table': 'Stat Table',
    'bullets-photo': 'Bullets + Photo',
    'three-up': 'Three-Up Panels',
    'power-rankings': 'Power Rankings Grid',
    'quote-card': 'Quote Card',
    'multi-panel': 'Multi-Panel',
    bracket: 'Bracket',
    question: 'Question',
  });
  // The editor's state key for each template's data.
  const STATE_KEYS = Object.freeze({
    'stat-table': 'statTableData',
    'bullets-photo': 'bulletsPhotoData',
    'three-up': 'threeUpData',
    'power-rankings': 'powerRankingsData',
    'quote-card': 'quoteCardData',
    'multi-panel': 'multiPanelData',
    bracket: 'bracketData',
    question: 'questionData',
  });

  // ES colours (es-guidelines.js COLORS; BL-02). Movement colours are the
  // owner's reference colours, tuned for contrast on the white strip.
  const COLORS = Object.freeze({
    esBlue: '#0A7DFA',
    ink: '#08090A',
    rule: '#111111',
    statBox: '#26282C',
    up: '#13A538',
    down: '#E0262F',
    same: '#6B6F76',
  });

  // ─── Text helpers ─────────────────────────────────────────────────────────
  function cleanText(value, maxLength, fallback) {
    if (value == null) return String(fallback == null ? '' : fallback).slice(0, maxLength);
    return String(value)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/ {2,}/g, ' ')
      .trim()
      .slice(0, maxLength);
  }
  // A headline keeps one optional line break (a person's own 2-line split).
  function cleanTitle(value, maxLength, fallback) {
    if (value == null) return String(fallback || '').slice(0, maxLength);
    const lines = String(value).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').split('\n')
      .map(line => line.replace(/ {2,}/g, ' ').trim()).filter(Boolean);
    const text = lines.length > 1 ? `${lines[0]}\n${lines.slice(1).join(' ')}` : (lines[0] || '');
    if (text.length <= maxLength) return text.toUpperCase();
    // Never cut a word in half: back to the last whole word.
    const cut = text.slice(0, maxLength + 1);
    const at = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
    return (at > maxLength * 0.6 ? cut.slice(0, at) : text.slice(0, maxLength)).trim().toUpperCase();
  }
  const upper = (value, max, fallback) => cleanText(value, max, fallback).toUpperCase();
  function cleanColor(value) {
    const candidate = String(value || '').trim();
    return /^#[0-9a-f]{6}$/i.test(candidate) ? candidate.toUpperCase() : '';
  }
  const clamp = (value, min, max, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  // A logo-library team id ('nfl-buf', 'nba-phi'); '' = no team.
  const cleanTeamId = value => (/^[a-z0-9]{2,12}-[a-z0-9-]{1,24}$/.test(String(value || '')) ? String(value) : '');

  // ─── *Emphasis* ───────────────────────────────────────────────────────────
  // ES marks emphasis with asterisks (as Reels captions do): "HE WAITED
  // *THREE YEARS* FOR THIS". -> [{ text, em }] words, in order.
  function parseEmphasis(text) {
    const source = String(text == null ? '' : text);
    const out = [];
    let em = false;
    let spaceBefore = true;
    source.split(/(\*)/).forEach(part => {
      if (part === '*') { em = !em; return; }
      const startsWithSpace = /^\s/.test(part);
      part.split(/\s+/).filter(Boolean).forEach((word, i) => {
        // "*second round*," : the comma sticks to "round" (no space between).
        const tight = i === 0 && !startsWithSpace && !spaceBefore && out.length > 0;
        out.push(tight ? { text: word, em, tight: true } : { text: word, em });
      });
      if (part) spaceBefore = /\s$/.test(part);
    });
    // An unclosed * marks nothing (never a half-highlighted paragraph).
    if (em) {
      const lastStar = source.lastIndexOf('*');
      return parseEmphasis(source.slice(0, lastStar) + source.slice(lastStar + 1));
    }
    return out;
  }
  const stripEmphasis = text => String(text == null ? '' : text).replace(/\*/g, '').replace(/ {2,}/g, ' ').trim();
  // Wraps the words of `phrase` inside `text` in *…* (the panel's Highlight button).
  function addEmphasis(text, start, end) {
    const value = String(text || '');
    const a = Math.max(0, Math.min(start, end));
    const b = Math.min(value.length, Math.max(start, end));
    const picked = value.slice(a, b).replace(/\*/g, '').trim();
    if (!picked) return value;
    const lead = value.slice(a, b).match(/^\s*/)[0];
    const trail = value.slice(a, b).match(/\s*$/)[0];
    return `${value.slice(0, a)}${lead}*${picked}*${trail}${value.slice(b)}`.replace(/\*\*/g, '');
  }

  // ─── Photos (one per slot) ────────────────────────────────────────────────
  // { src, name, focus: {x,y,w,h} 0-1 of the image (the subject, e.g. the
  //   face; from the ES photo check or a click on the thumbnail) | null,
  //   zoom 1-3, dx / dy -1..1 (pan inside the box) }.
  // src: an upload (blob: / data:image), an ES Image Pool link
  // (/api/es-image-search?…, https://…) or a bundled sample (assets/…).
  const PHOTO_SRC = /^(?:blob:|data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,|https:\/\/|\/api\/es-image-search\?|\/api\/headshots\?|assets\/[a-z0-9/_.-]+\.(?:webp|png|jpe?g|svg)$)/i;
  function normalizeFocus(value) {
    if (!value || typeof value !== 'object') return null;
    const x = clamp(value.x, 0, 1, NaN);
    const y = clamp(value.y, 0, 1, NaN);
    const w = clamp(value.w, 0.02, 1, NaN);
    const h = clamp(value.h, 0.02, 1, NaN);
    if (![x, y, w, h].every(Number.isFinite)) return null;
    const round = n => Math.round(n * 1000) / 1000;
    return { x: round(Math.min(x, 1 - w)), y: round(Math.min(y, 1 - h)), w: round(w), h: round(h) };
  }
  function normalizePhoto(value) {
    const source = value && typeof value === 'object' ? value : {};
    const src = typeof source.src === 'string' && PHOTO_SRC.test(source.src.trim()) ? source.src.trim() : '';
    return {
      src,
      name: src ? cleanText(source.name, 120, '') : '',
      focus: src ? normalizeFocus(source.focus) : null,
      zoom: src ? Math.round(clamp(source.zoom, 1, 3, 1) * 100) / 100 : 1,
      dx: src ? Math.round(clamp(source.dx, -1, 1, 0) * 100) / 100 : 0,
      dy: src ? Math.round(clamp(source.dy, -1, 1, 0) * 100) / 100 : 0,
      // A transparent player cut-out (FrameUpHeadshots): drawn bottom-anchored
      // on the team-colour box. auto = the name it was looked up for (a new
      // name looks up a new one; a photo the person chose is never replaced).
      cutout: Boolean(src && source.cutout),
      auto: src ? cleanText(source.auto, 40, '') : '',
      colors: src && Array.isArray(source.colors) ? source.colors.map(cleanColor).filter(Boolean).slice(0, 2) : [],
    };
  }
  const isPhotoSource = src => PHOTO_SRC.test(String(src || ''));

  // Where an image of iw x ih draws so it COVERS a box of bw x bh (never a
  // gap, so the photo always fills its box and the box clips it):
  //   - with a focus box, the subject is scaled to `share` of the box height
  //     (headshots: the face reads at the same size in every row) and its
  //     centre lands at (0.5, anchorY) of the box;
  //   - without one, the image's upper middle (0.5, 0.3) is the subject.
  // Then zoom, then the pan (dx, dy: -1..1 of the spare image). -> { x, y, w, h }
  // relative to the box's top-left.
  function cropRect(iw, ih, bw, bh, photo, opts) {
    const o = Object.assign({ anchorY: 0.4, share: 0, maxZoom: 3.2 }, opts || {});
    const p = photo || {};
    if (!(iw > 0 && ih > 0 && bw > 0 && bh > 0)) return { x: 0, y: 0, w: bw, h: bh };
    const cover = Math.max(bw / iw, bh / ih);
    // A cut-out: the whole head and shoulders, standing on the box's foot.
    if (p.cutout) {
      const kc = Math.max(cover, (bh * 0.96) / ih) * Math.max(1, Number(p.zoom) || 1);
      const cw = iw * kc;
      const ch = ih * kc;
      const cx = Math.min(0, Math.max(bw - cw, (bw - cw) / 2 + (Number(p.dx) || 0) * (cw - bw) / 2));
      return { x: cx, y: bh - ch, w: cw, h: ch };
    }
    let k = cover;
    const focus = p.focus && p.focus.h > 0 ? p.focus : null;
    if (focus && o.share > 0) k = Math.max(cover, Math.min(cover * o.maxZoom, (o.share * bh) / (focus.h * ih)));
    k *= Math.max(1, Number(p.zoom) || 1);
    const w = iw * k;
    const h = ih * k;
    const fx = focus ? (focus.x + focus.w / 2) * iw : iw * 0.5;
    const fy = focus ? (focus.y + focus.h / 2) * ih : ih * 0.3;
    let x = bw / 2 - fx * k;
    let y = bh * o.anchorY - fy * k;
    const minX = bw - w;
    const minY = bh - h;
    x += (Number(p.dx) || 0) * (w - bw) / 2;
    y += (Number(p.dy) || 0) * (h - bh) / 2;
    x = Math.min(0, Math.max(minX, x));
    y = Math.min(0, Math.max(minY, y));
    return { x, y, w, h };
  }

  // ─── Stat Table ───────────────────────────────────────────────────────────
  const STAT_LIMITS = Object.freeze({ title: 80, name: 28, label: 5, value: 6, minRows: 2, maxRows: 5, minCols: 1, maxCols: 4 });
  const STAT_SAMPLE = Object.freeze({
    title: 'UNSTOPPABLE ACROSS THE BOARD',
    league: 'nba',
    columns: ['PTS', 'REB', 'AST'],
    rows: [
      { name: 'Tyrese Maxey', team: 'nba-phi', stats: ['31', '5', '8'] },
      { name: 'Joel Embiid', team: 'nba-phi', stats: ['27', '11', '6'] },
      { name: 'Paul George', team: 'nba-phi', stats: ['19', '6', '4'] },
      { name: 'Kelly Oubre Jr.', team: 'nba-phi', stats: ['15', '7', '2'] },
    ],
  });
  const LEAGUE_IDS = ['nfl', 'nba', 'mlb', 'nhl', 'wnba'];
  const cleanLeague = (value, fallback) => (LEAGUE_IDS.includes(String(value || '').toLowerCase()) ? String(value).toLowerCase() : fallback);

  function normalizeStatTable(value) {
    const source = value && typeof value === 'object' ? value : {};
    let columns = Array.isArray(source.columns) ? source.columns.map(label => upper(label, STAT_LIMITS.label, '')).slice(0, STAT_LIMITS.maxCols) : [];
    if (!columns.length) columns = STAT_SAMPLE.columns.slice();
    const rawRows = Array.isArray(source.rows) ? source.rows.slice(0, STAT_LIMITS.maxRows) : [];
    const rows = rawRows.map((row, index) => {
      const r = row && typeof row === 'object' ? row : {};
      const stats = Array.isArray(r.stats) ? r.stats : [];
      return {
        id: `stat-row-${index + 1}`,
        name: upper(r.name, STAT_LIMITS.name, ''),
        team: cleanTeamId(r.team),
        stats: columns.map((_, i) => upper(stats[i], STAT_LIMITS.value, '')),
        photo: normalizePhoto(r.photo),
      };
    });
    while (rows.length < STAT_LIMITS.minRows) rows.push({ id: `stat-row-${rows.length + 1}`, name: '', team: '', stats: columns.map(() => ''), photo: normalizePhoto(null) });
    return {
      schemaVersion: SCHEMA_VERSION,
      title: cleanTitle(source.title, STAT_LIMITS.title, STAT_SAMPLE.title),
      league: cleanLeague(source.league, 'nba'),
      columns,
      rows,
      // One row the person asked to stand out ("highlight X in green").
      highlight: normalizeHighlight(source.highlight),
    };
  }
  const createStatTable = () => normalizeStatTable(JSON.parse(JSON.stringify(STAT_SAMPLE)));
  function updateStatTable(data, field, value) {
    const current = normalizeStatTable(data);
    if (!['title', 'league'].includes(field)) return current;
    return normalizeStatTable(Object.assign({}, current, { [field]: value }));
  }
  function updateStatRow(data, index, patch) {
    const current = normalizeStatTable(data);
    const at = Number(index);
    if (!Number.isInteger(at) || at < 0 || at >= current.rows.length) return current;
    const rows = current.rows.map((row, i) => (i === at ? Object.assign({}, row, patch || {}) : row));
    return normalizeStatTable(Object.assign({}, current, { rows }));
  }
  function updateStatValue(data, rowIndex, colIndex, value) {
    const current = normalizeStatTable(data);
    const row = current.rows[Number(rowIndex)];
    if (!row || !(colIndex >= 0 && colIndex < current.columns.length)) return current;
    const stats = row.stats.slice();
    stats[colIndex] = value;
    return updateStatRow(current, rowIndex, { stats });
  }
  // Column labels: 1-4. Adding a column adds an empty value to every row.
  function setStatColumns(data, labels) {
    const current = normalizeStatTable(data);
    const list = (Array.isArray(labels) ? labels : []).slice(0, STAT_LIMITS.maxCols);
    if (!list.length) return current;
    return normalizeStatTable(Object.assign({}, current, { columns: list.map(label => upper(label, STAT_LIMITS.label, '') || '—') }));
  }
  function addStatRow(data) {
    const current = normalizeStatTable(data);
    if (current.rows.length >= STAT_LIMITS.maxRows) return current;
    const last = current.rows[current.rows.length - 1];
    return normalizeStatTable(Object.assign({}, current, { rows: current.rows.concat([{ name: '', team: last ? last.team : '', stats: [] }]) }));
  }
  function removeStatRow(data, index) {
    const current = normalizeStatTable(data);
    if (current.rows.length <= STAT_LIMITS.minRows) return current;
    return normalizeStatTable(Object.assign({}, current, { rows: current.rows.filter((_, i) => i !== Number(index)) }));
  }

  // The content frame every template shares: below the headline rule, inside
  // the 50px safe area, above the swipe button (its 200x56 box, 50px in, plus
  // a 24px gap) when it is on. Design pixels.
  const FRAME = Object.freeze({ left: 50, right: 1030, top: 262, bottomOn: 1220, bottomOff: 1300, ruleY: 232, ruleW: 4 });
  const frameBottom = swipeOn => (swipeOn ? FRAME.bottomOn : FRAME.bottomOff);
  // The rule sits a fixed 34px under the headline (or the ES mark, 50 + 104,
  // when the headline is one line), and the content 30px under the rule: the
  // same rhythm whether the headline takes one line or two.
  function frameFor(titleBottom) {
    const ruleY = Math.round(Math.max(Number(titleBottom) || 0, 154) + 34);
    return { ruleY, top: ruleY + 30 };
  }

  // Row layout (design px). Stat boxes sit on one grid right-aligned to the
  // safe edge, the same column x on every row; the name takes what is left.
  function statTableLayout(rowCount, colCount, swipeOn, contentTop) {
    const n = Math.max(1, rowCount);
    const cols = Math.max(1, Math.min(4, colCount));
    const top = contentTop || FRAME.top;
    const bottom = frameBottom(swipeOn);
    const pitch = (bottom - top) / n;
    const pad = Math.round(Math.min(22, pitch * 0.1));
    const boxH = Math.round(Math.min(98, pitch * 0.46));
    const labelH = Math.round(Math.min(34, pitch * 0.17));
    // Wider boxes when there are fewer columns (long values like 3,412 stay big).
    const boxW = [170, 170, 140, 120, 100][cols];
    const gap = 14;
    const statsW = cols * boxW + (cols - 1) * gap;
    const statsX = FRAME.right - statsW;
    const shotH = Math.round(pitch - pad * 2);
    const shotW = Math.round(Math.min(220, shotH * 1.12));
    const nameX = FRAME.left + shotW + 30;
    return {
      top, bottom, pitch, pad,
      shot: { x: FRAME.left, w: shotW, h: shotH },
      name: { x: nameX, w: Math.max(120, statsX - 28 - nameX) },
      stats: { x: statsX, w: statsW, boxW, boxH, labelH, gap, cols, colX: Array.from({ length: cols }, (_, i) => statsX + i * (boxW + gap)) },
      rows: Array.from({ length: n }, (_, i) => ({ y: top + i * pitch, h: pitch, ruleY: top + (i + 1) * pitch })),
    };
  }

  // A name over two lines: first name / the rest (or one line when short).
  // split: a hyphenated line breaks after its hyphen too ("GILGEOUS-" /
  // "ALEXANDER"), for narrow boxes; at most 3 lines.
  function nameLines(name, split) {
    const words = String(name || '').trim().split(/\s+/).filter(Boolean);
    let lines = words.length <= 1 ? words : [words[0], words.slice(1).join(' ')];
    if (split) {
      lines = lines.flatMap(line => {
        const at = line.indexOf('-');
        return at > 1 && at < line.length - 2 ? [line.slice(0, at + 1), line.slice(at + 1)] : [line];
      }).slice(0, 3);
    }
    // Suffixes stay with the surname ("KELLY / OUBRE JR.").
    return lines;
  }

  // ─── Bullets + Photo ──────────────────────────────────────────────────────
  const BULLET_LIMITS = Object.freeze({ title: 80, bullet: 170, min: 1, max: 4 });
  const BULLET_SAMPLE = Object.freeze({
    title: 'HE HAD TO WAIT HIS TURN',
    bullets: [
      'Drafted in the *second round*, he spent his first two seasons behind a veteran starter',
      'He started just *three games* before this year and never once asked for a trade',
      'Now he leads the league in *passing touchdowns* and the job is finally his',
    ],
  });
  function normalizeBullets(value) {
    const source = value && typeof value === 'object' ? value : {};
    let bullets = (Array.isArray(source.bullets) ? source.bullets : []).map(text => cleanText(text, BULLET_LIMITS.bullet + 12, '')).slice(0, BULLET_LIMITS.max);
    // The limit counts the words, not the asterisks.
    bullets = bullets.map(text => (stripEmphasis(text).length > BULLET_LIMITS.bullet ? stripEmphasis(text).slice(0, BULLET_LIMITS.bullet) : text));
    if (!bullets.length) bullets = [''];
    return {
      schemaVersion: SCHEMA_VERSION,
      title: cleanTitle(source.title, BULLET_LIMITS.title, BULLET_SAMPLE.title),
      bullets,
    };
  }
  const createBullets = () => normalizeBullets(JSON.parse(JSON.stringify(BULLET_SAMPLE)));
  function updateBullets(data, field, value) {
    const current = normalizeBullets(data);
    if (field === 'title') return normalizeBullets(Object.assign({}, current, { title: value }));
    return current;
  }
  function updateBullet(data, index, text) {
    const current = normalizeBullets(data);
    const at = Number(index);
    if (!Number.isInteger(at) || at < 0 || at >= BULLET_LIMITS.max) return current;
    const bullets = current.bullets.slice();
    bullets[at] = text;
    return normalizeBullets(Object.assign({}, current, { bullets }));
  }
  function addBullet(data) {
    const current = normalizeBullets(data);
    return current.bullets.length >= BULLET_LIMITS.max ? current : normalizeBullets(Object.assign({}, current, { bullets: current.bullets.concat(['']) }));
  }
  function removeBullet(data, index) {
    const current = normalizeBullets(data);
    return current.bullets.length <= BULLET_LIMITS.min ? current : normalizeBullets(Object.assign({}, current, { bullets: current.bullets.filter((_, i) => i !== Number(index)) }));
  }
  function bulletsLayout(swipeOn, contentTop) {
    const top = contentTop || FRAME.top;
    const bottom = frameBottom(swipeOn);
    const photo = { x: 590, y: top, w: FRAME.right - 590, h: bottom - top };
    return { top, bottom, text: { x: FRAME.left + 34, w: photo.x - 40 - (FRAME.left + 34) }, bulletX: FRAME.left, photo };
  }

  // ─── Three-Up Panels ──────────────────────────────────────────────────────
  const PANEL_LIMITS = Object.freeze({ title: 80, name: 28, caption: 48, min: 2, max: 4 });
  const PANEL_SAMPLE = Object.freeze({
    title: 'THE INJURY REPORT',
    panels: [
      { name: 'Joel Embiid', caption: 'Left knee soreness' },
      { name: 'Paul George', caption: 'Low back and sciatica' },
      { name: 'Jared McCain', caption: 'Right thumb surgery' },
    ],
  });
  function normalizeThreeUp(value) {
    const source = value && typeof value === 'object' ? value : {};
    const panels = (Array.isArray(source.panels) ? source.panels : []).slice(0, PANEL_LIMITS.max).map((panel, index) => {
      const p = panel && typeof panel === 'object' ? panel : {};
      return { id: `panel-${index + 1}`, name: upper(p.name, PANEL_LIMITS.name, ''), caption: upper(p.caption, PANEL_LIMITS.caption, ''), photo: normalizePhoto(p.photo) };
    });
    while (panels.length < PANEL_LIMITS.min) panels.push({ id: `panel-${panels.length + 1}`, name: '', caption: '', photo: normalizePhoto(null) });
    return { schemaVersion: SCHEMA_VERSION, title: cleanTitle(source.title, PANEL_LIMITS.title, PANEL_SAMPLE.title), panels };
  }
  const createThreeUp = () => normalizeThreeUp(JSON.parse(JSON.stringify(PANEL_SAMPLE)));
  function updateThreeUp(data, field, value) {
    const current = normalizeThreeUp(data);
    return field === 'title' ? normalizeThreeUp(Object.assign({}, current, { title: value })) : current;
  }
  function updatePanel(data, index, patch) {
    const current = normalizeThreeUp(data);
    const at = Number(index);
    if (!Number.isInteger(at) || at < 0 || at >= current.panels.length) return current;
    return normalizeThreeUp(Object.assign({}, current, { panels: current.panels.map((p, i) => (i === at ? Object.assign({}, p, patch || {}) : p)) }));
  }
  function addPanel(data) {
    const current = normalizeThreeUp(data);
    return current.panels.length >= PANEL_LIMITS.max ? current : normalizeThreeUp(Object.assign({}, current, { panels: current.panels.concat([{}]) }));
  }
  function removePanel(data, index) {
    const current = normalizeThreeUp(data);
    return current.panels.length <= PANEL_LIMITS.min ? current : normalizeThreeUp(Object.assign({}, current, { panels: current.panels.filter((_, i) => i !== Number(index)) }));
  }
  function threeUpLayout(count, swipeOn, contentTop) {
    const n = Math.max(1, Math.min(4, count));
    const gap = 16;
    const top = contentTop || FRAME.top;
    const bottom = frameBottom(swipeOn);
    const w = (FRAME.right - FRAME.left - gap * (n - 1)) / n;
    return { top, bottom, gap, panels: Array.from({ length: n }, (_, i) => ({ x: FRAME.left + i * (w + gap), y: top, w, h: bottom - top })) };
  }

  // ─── Power Rankings Grid ──────────────────────────────────────────────────
  // League sizes; the team list itself comes from the logo library
  // (logo-library.js, generated from ESPN's team API) at run time.
  const LEAGUES = Object.freeze({
    nfl: { label: 'NFL', teams: 32 },
    nba: { label: 'NBA', teams: 30 },
    mlb: { label: 'MLB', teams: 30 },
    nhl: { label: 'NHL', teams: 32 },
  });
  const RANK_LIMITS = Object.freeze({ title: 80, change: 4, minRows: 4, maxRows: 32 });
  // Sample (placeholder order, people paste their own): NFL by logo id.
  const RANK_SAMPLE = Object.freeze({
    title: 'NFL WEEK 9 POWER RANKINGS',
    league: 'nfl',
    rows: ['buf', 'chi', 'det', 'phi', 'kc', 'lar', 'bal', 'sea', 'gb', 'den', 'sf', 'tb', 'pit', 'lac', 'wsh', 'hou', 'ind', 'min', 'atl', 'jax', 'ari', 'cin', 'dal', 'mia', 'no', 'car', 'nyj', 'ne', 'lv', 'cle', 'nyg', 'ten']
      .map((abbr, i) => ({ rank: String(i + 1), team: `nfl-${abbr}`, change: ['', '+2', '-1', '+1', '-2', '', '+3', '-1', '', '+4', '-3', '', '+1', '-2', '+2', '', '-1', '+5', '', '-4', '+1', '', '-2', '+3', '', '-1', '+2', '', '-3', '+1', '', '-1'][i] })),
  });

  // '+2', '2', '↑2', '▲ 2', 'up 2' -> '+2'; '-1', '↓1', 'down 1' -> '-1';
  // '-', '—', '=', 'same', 'nc', '' -> '' (no change).
  function normalizeChange(value) {
    const text = String(value == null ? '' : value).trim().toLowerCase().replace(/[()]/g, '').replace(/[−–—]/g, '-');
    if (!text || /^(?:-|=|same|nc|even|steady|none|0|\+0|-0)$/.test(text)) return '';
    let m = text.match(/^(?:\+|↑|▲|up)\s*(\d{1,2})$/);
    if (m) return Number(m[1]) ? `+${Number(m[1])}` : '';
    m = text.match(/^(?:-|↓|▼|down)\s*(\d{1,2})$/);
    if (m) return Number(m[1]) ? `-${Number(m[1])}` : '';
    m = text.match(/^(\d{1,2})$/);
    if (m) return Number(m[1]) ? `+${Number(m[1])}` : '';
    return '';
  }
  // -> { dir: 'up' | 'down' | 'same', n }
  function changeOf(value) {
    const c = normalizeChange(value);
    if (!c) return { dir: 'same', n: 0 };
    return { dir: c[0] === '+' ? 'up' : 'down', n: Number(c.slice(1)) };
  }

  function normalizeRankings(value) {
    const source = value && typeof value === 'object' ? value : {};
    const league = LEAGUES[String(source.league || '').toLowerCase()] ? String(source.league).toLowerCase() : 'nfl';
    const rows = (Array.isArray(source.rows) ? source.rows : []).slice(0, RANK_LIMITS.maxRows).map((row, index) => {
      const r = row && typeof row === 'object' ? row : {};
      const rank = cleanText(r.rank, 3, String(index + 1)).replace(/[^0-9]/g, '') || String(index + 1);
      return { rank, team: cleanTeamId(r.team), name: cleanText(r.name, 40, ''), change: normalizeChange(r.change) };
    });
    return { schemaVersion: SCHEMA_VERSION, title: cleanTitle(source.title, RANK_LIMITS.title, RANK_SAMPLE.title), league, rows };
  }
  const createRankings = () => normalizeRankings(JSON.parse(JSON.stringify(RANK_SAMPLE)));
  function updateRankings(data, field, value) {
    const current = normalizeRankings(data);
    if (field === 'title') return normalizeRankings(Object.assign({}, current, { title: value }));
    return current;
  }
  function updateRankRow(data, index, patch) {
    const current = normalizeRankings(data);
    const at = Number(index);
    if (!Number.isInteger(at) || at < 0 || at >= current.rows.length) return current;
    return normalizeRankings(Object.assign({}, current, { rows: current.rows.map((r, i) => (i === at ? Object.assign({}, r, patch || {}) : r)) }));
  }
  // A league switch: every team of that league, in the order given (the
  // library's list), no movement. teams: [{ id, short }].
  function rankingsForLeague(data, league, teams) {
    const current = normalizeRankings(data);
    const list = Array.isArray(teams) ? teams : [];
    const id = LEAGUES[league] ? league : current.league;
    return normalizeRankings(Object.assign({}, current, {
      league: id,
      title: current.title.replace(/\b(?:NFL|NBA|MLB|NHL)\b/, LEAGUES[id].label),
      rows: list.slice(0, RANK_LIMITS.maxRows).map((team, i) => ({ rank: String(i + 1), team: team.id, change: '' })),
    }));
  }

  // The resolver for team names: (name, league) -> { id, short } | null.
  // Browser: FrameUpLogos.findTeam; Node: logo-library.js.
  function defaultResolver() {
    let logos = root && root.FrameUpLogos;
    if (!logos) { try { logos = typeof require === 'function' ? require('./logo-library.js') : null; } catch (error) { logos = null; } }
    if (!logos || typeof logos.findTeam !== 'function') return () => null;
    return (name, league) => {
      const entry = logos.findTeam(name, league);
      return entry && entry.kind === 'team' && (!league || entry.league === league) ? { id: entry.id, short: entry.short || entry.name } : null;
    };
  }
  const MOVE_TAIL = /\s*\(?\s*((?:\+|↑|▲|up\s*)\d{1,2}|(?:[-−–—]|↓|▼|down\s*)\s*\d{1,2}|[-−–—=]|same|nc|even|new)\s*\)?\s*$/i;
  // "1 Bills -, 2 Bears +2, 3 Lions -1" or one team a line ("1. Bills (↑2)",
  // "#3 Detroit Lions down 1", "Chiefs" in order). -> { rows, unknown: [names] }
  function parseRanking(text, league, resolve) {
    const resolver = typeof resolve === 'function' ? resolve : defaultResolver();
    const raw = String(text || '').replace(/\r/g, '');
    let entries = raw.split('\n').map(s => s.trim()).filter(Boolean);
    if (entries.length <= 2) entries = entries.flatMap(line => line.split(/[,;]\s*(?=#?\d{1,2}\b)|\s*\|\s*/)).map(s => s.trim()).filter(Boolean);
    const rows = [];
    const unknown = [];
    const used = new Set();
    entries.forEach((entry, index) => {
      let rest = entry.replace(/^[•*\-–]\s+/, '');
      let rank = '';
      const lead = rest.match(/^#?(\d{1,2})\s*[.):\-–]?\s+/);
      if (lead) { rank = lead[1]; rest = rest.slice(lead[0].length); }
      let change = '';
      const tail = rest.match(MOVE_TAIL);
      if (tail && rest.slice(0, tail.index).trim()) { change = /new/i.test(tail[1]) ? '' : normalizeChange(tail[1].replace(/\s+/g, '')); rest = rest.slice(0, tail.index); }
      const name = rest.replace(/[,;:.\s]+$/, '').replace(/\s*\(\s*\d+\s*-\s*\d+(?:\s*-\s*\d+)?\s*\)\s*$/, '').trim();
      if (!name) return;
      const team = resolver(name, league);
      if (!team || used.has(team.id)) { unknown.push(name); return; }
      used.add(team.id);
      rows.push({ rank: rank || String(index + 1), team: team.id, change });
    });
    rows.sort((a, b) => Number(a.rank) - Number(b.rank));
    return { rows, unknown };
  }

  // The grid for n cells in w x h (design px): every cell the same size, as
  // few empty cells as possible, 4 columns first (the reference), cells wide
  // enough for a logo above the movement strip.
  function gridFor(n, w, h, gap) {
    const count = Math.max(1, Math.min(RANK_LIMITS.maxRows, n));
    const g = gap == null ? 10 : gap;
    let best = null;
    // Two columns only for a short list (a top 10 as two tidy columns).
    for (let cols = count <= 12 ? 2 : 3; cols <= 6; cols += 1) {
      const rows = Math.ceil(count / cols);
      const cellW = (w - g * (cols - 1)) / cols;
      const cellH = (h - g * (rows - 1)) / rows;
      const empty = rows * cols - count;
      const aspect = cellW / cellH;
      // A short list's cells are capped at card proportions (below), so a
      // layout that leaves the frame half empty costs too (a top 10 in two
      // short rows of 5 with the bottom half blank).
      const fill = Math.min(1, (rows * Math.min(cellH, cellW * 0.9) + g * (rows - 1)) / h);
      // Empty cells cost most; then how far the cell is from a 1.6-2.2 card.
      const score = empty * 3 + (aspect < 1.2 ? (1.2 - aspect) * 4 : aspect > 2.4 ? (aspect - 2.4) * 2 : 0) + (cols === 4 ? 0 : 0.2) + (1 - fill) * 6;
      if (!best || score < best.score) best = { cols, rows, cellW, cellH, gap: g, score };
    }
    delete best.score;
    // A short list (a top 10) keeps card proportions instead of tall towers.
    best.cellH = Math.min(best.cellH, best.cellW * 0.9);
    return best;
  }
  function rankingsLayout(n, swipeOn, contentTop) {
    const top = contentTop || FRAME.top;
    const bottom = frameBottom(swipeOn);
    const grid = gridFor(n, FRAME.right - FRAME.left, bottom - top, 10);
    const cells = Array.from({ length: Math.max(1, n) }, (_, i) => {
      const col = i % grid.cols;
      const row = Math.floor(i / grid.cols);
      return { x: FRAME.left + col * (grid.cellW + grid.gap), y: top + row * (grid.cellH + grid.gap), w: grid.cellW, h: grid.cellH };
    });
    return Object.assign({ top, bottom, cells }, grid);
  }

  // ES chevron (the "SWIPE >>" mark turned up or down): two solid chevrons,
  // as polygons in a unit box (0..1), pointing up. The editor rotates them.
  function chevronPolys(stroke) {
    const t = stroke == null ? 0.3 : stroke; // arm thickness, as a share of the height
    const one = y => [[0, y + 0.5], [0.5, y], [1, y + 0.5], [1, y + 0.5 + t], [0.5, y + t], [0, y + 0.5 + t]];
    return [one(0), one(0.42)].map(poly => poly.map(([x, y]) => [x, y / (0.92 + t)]));
  }

  // ─── Colours the person names ("Highlight X in Green") ───────────────────
  // A named colour -> an ES-tuned hex that reads on the light paper; a hex
  // stays. '' when it is not a colour (a team name is resolved by the caller
  // through the logo library).
  const COLOR_NAMES = Object.freeze({
    green: '#13A538', 'light green': '#4CC26A', 'dark green': '#0B6B2B', lime: '#7AC943',
    red: '#E0262F', 'dark red': '#9C1C22', crimson: '#B3122E', maroon: '#7A1B2A',
    blue: '#0A7DFA', 'es blue': '#0A7DFA', 'light blue': '#4FA6FF', 'sky blue': '#4FA6FF', navy: '#033162', 'es navy': '#033162', 'dark blue': '#033162',
    yellow: '#F5C400', gold: '#D4A017', orange: '#F26B1D', purple: '#6A2BD9', violet: '#6A2BD9',
    pink: '#E83E8C', magenta: '#C2187A', teal: '#0FA3A3', turquoise: '#13B5B1', cyan: '#12A9D6',
    black: '#08090A', grey: '#6B6F76', gray: '#6B6F76', silver: '#9AA0A6', brown: '#7B4A26', white: '#FFFFFF',
  });
  function colorFor(value) {
    const text = String(value == null ? '' : value).trim().toLowerCase().replace(/\s+/g, ' ').replace(/^the\s+/, '');
    if (!text) return '';
    if (/^#[0-9a-f]{6}$/.test(text)) return text.toUpperCase();
    if (/^#[0-9a-f]{3}$/.test(text)) return `#${text.slice(1).split('').map(c => c + c).join('')}`.toUpperCase();
    return COLOR_NAMES[text] || COLOR_NAMES[text.replace(/^(?:bright|light|dark|deep)\s+/, '')] || '';
  }

  // ─── One row named by the person ("Highlight Mathew Stafford") ───────────
  // The person's spelling may differ from the table's ("Mathew" / "Matthew"),
  // so a row matches on the whole name, the surname with the same first
  // letter, or a near spelling (2 letters off). -> the row index or -1.
  const squashName = value => String(value == null ? '' : value).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  function editDistance(a, b) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > 3) return 9;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i += 1) {
      const cur = [i];
      for (let j = 1; j <= b.length; j += 1) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  function matchRow(names, wanted) {
    const want = squashName(wanted);
    if (!want) return -1;
    const list = (Array.isArray(names) ? names : []).map(squashName);
    let at = list.indexOf(want);
    if (at >= 0) return at;
    at = list.findIndex(n => n && (n.includes(want) || want.includes(n)) && Math.min(n.length, want.length) >= 4);
    if (at >= 0) return at;
    const wParts = want.split(' ');
    const wLast = wParts[wParts.length - 1];
    const hits = list.map((n, i) => {
      const parts = n.split(' ');
      const last = parts[parts.length - 1];
      if (last && last === wLast && parts[0][0] === wParts[0][0]) return { i, d: 0 };
      const d = editDistance(n, want);
      return d <= Math.max(1, Math.min(2, Math.floor(want.length / 6))) ? { i, d } : null;
    }).filter(Boolean).sort((x, y) => x.d - y.d);
    return hits.length && (hits.length === 1 || hits[0].d < hits[1].d) ? hits[0].i : -1;
  }
  // { row: name, color } -> { name, color } (color a hex) or null.
  function normalizeHighlight(value) {
    if (!value || typeof value !== 'object') return null;
    const name = cleanText(value.row ?? value.name ?? value.text, 60, '');
    const color = cleanColor(value.color) || colorFor(value.color);
    return name && color ? { name, color } : null;
  }

  // Body text that keeps the person's line breaks (quotes, paragraphs).
  function cleanBody(value, maxLength) {
    const text = String(value == null ? '' : value).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .split('\n').map(line => line.replace(/[ \t]{2,}/g, ' ').trim()).filter(Boolean).join('\n');
    if (text.length <= maxLength) return text;
    const cut = text.slice(0, maxLength + 1);
    const at = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
    return (at > maxLength * 0.7 ? cut.slice(0, at) : text.slice(0, maxLength)).trim();
  }
  // The quote without its own outer quote marks (the template draws the ES
  // quote mark): only a matched pair at both ends is taken off.
  function unquote(text) {
    const value = String(text || '').trim();
    const m = value.match(/^(["“”„«'‘])([\s\S]+)(["”“»'’])$/);
    if (!m) return value;
    const pairs = { '"': '"', '“': '”', '”': '”', '„': '“', '«': '»', "'": "'", '‘': '’' };
    return pairs[m[1]] === m[3] || (m[1] === '“' && m[3] === '“') || (m[1] === '"' && /["”]/.test(m[3])) ? m[2].trim() : value;
  }

  // ─── Quote Card ───────────────────────────────────────────────────────────
  // A quote with who said it, 1-2 photos above it (the speaker, or the people
  // the brief asks to see), an optional headline. Every word is the person's.
  const QUOTE_LIMITS = Object.freeze({ title: 80, quote: 360, speaker: 40, context: 60, maxPhotos: 2 });
  const QUOTE_SAMPLE = Object.freeze({
    title: '',
    quote: 'We knew what it would take. Nobody in this room ever stopped believing.',
    speaker: 'Head coach',
    context: '',
    people: [],
    photoCount: 1,
  });
  function normalizeQuoteCard(value) {
    const source = value && typeof value === 'object' ? value : {};
    const people = (Array.isArray(source.people) ? source.people : []).map(name => cleanText(name, 40, '')).filter(Boolean).slice(0, QUOTE_LIMITS.maxPhotos);
    const photos = (Array.isArray(source.photos) ? source.photos : []).slice(0, QUOTE_LIMITS.maxPhotos).map(normalizePhoto);
    const count = Math.max(1, Math.min(QUOTE_LIMITS.maxPhotos, Number(source.photoCount) || people.length || photos.filter(p => p.src).length || 1));
    while (photos.length < count) photos.push(normalizePhoto(null));
    return {
      schemaVersion: SCHEMA_VERSION,
      title: source.title == null ? '' : cleanTitle(source.title, QUOTE_LIMITS.title, ''),
      quote: unquote(cleanBody(source.quote == null ? QUOTE_SAMPLE.quote : source.quote, QUOTE_LIMITS.quote + 2)).slice(0, QUOTE_LIMITS.quote),
      speaker: cleanText(source.speaker == null ? QUOTE_SAMPLE.speaker : source.speaker, QUOTE_LIMITS.speaker, '').replace(/^[-–—~]+\s*/, ''),
      context: cleanText(source.context, QUOTE_LIMITS.context, ''),
      people,
      photoCount: count,
      photos: photos.slice(0, count),
    };
  }
  const createQuoteCard = () => normalizeQuoteCard(JSON.parse(JSON.stringify(QUOTE_SAMPLE)));
  function updateQuoteCard(data, field, value) {
    const current = normalizeQuoteCard(data);
    if (!['title', 'quote', 'speaker', 'context', 'photoCount'].includes(field)) return current;
    return normalizeQuoteCard(Object.assign({}, current, { [field]: value }));
  }
  function updateQuotePhoto(data, index, photo) {
    const current = normalizeQuoteCard(data);
    const at = Number(index);
    if (!Number.isInteger(at) || at < 0 || at >= current.photoCount) return current;
    const photos = current.photos.slice();
    photos[at] = photo;
    return normalizeQuoteCard(Object.assign({}, current, { photos }));
  }
  // Photo band on top, the quote under it (design px).
  // bandK: the photo band's share of the content height (0.4-0.64; the
  // editor sizes it to what the quote leaves, so the text never floats).
  function quoteCardLayout(photoCount, swipeOn, contentTop, bandK) {
    const top = contentTop || FRAME.top;
    const bottom = frameBottom(swipeOn);
    const n = Math.max(1, Math.min(2, photoCount));
    const k = Number.isFinite(Number(bandK)) && Number(bandK) > 0 ? Math.max(0.4, Math.min(0.7, Number(bandK))) : 0.46;
    const bandH = Math.round((bottom - top) * k);
    const gap = 16;
    const w = (FRAME.right - FRAME.left - gap * (n - 1)) / n;
    return {
      top, bottom,
      photos: Array.from({ length: n }, (_, i) => ({ x: FRAME.left + i * (w + gap), y: top, w, h: bandH })),
      mark: { x: FRAME.left, y: top + bandH + 34, size: 150 },
      text: { x: FRAME.left + 118, y: top + bandH + 44, w: FRAME.right - FRAME.left - 118, bottom: bottom - 10 },
    };
  }

  // ─── Multi-Panel ──────────────────────────────────────────────────────────
  // 2-4 sections side by side (or 2 x 2), each a title bar (a team gets its
  // colour and logo), an optional sub-label and 1-6 lines: trade packages,
  // landing spots, grouped lists.
  const MULTI_LIMITS = Object.freeze({ title: 80, head: 40, sub: 40, line: 70, minSections: 2, maxSections: 4, minLines: 1, maxLines: 6 });
  const MULTI_SAMPLE = Object.freeze({
    title: 'THREE TRADE PACKAGES',
    sections: [
      { head: 'Team One', sub: 'They receive:', lines: ['Starting guard', 'Bench forward', '2028 First-Round Pick'] },
      { head: 'Team Two', sub: 'They receive:', lines: ['Veteran center', 'Two second-round picks'] },
      { head: 'Team Three', sub: 'They receive:', lines: ['Young wing', 'Protected first-round pick'] },
    ],
  });
  function normalizeMultiPanel(value) {
    const source = value && typeof value === 'object' ? value : {};
    const sections = (Array.isArray(source.sections) ? source.sections : []).slice(0, MULTI_LIMITS.maxSections).map((section, index) => {
      const s = section && typeof section === 'object' ? section : {};
      const lines = (Array.isArray(s.lines) ? s.lines : []).map(line => cleanText(line, MULTI_LIMITS.line, '')).filter(Boolean).slice(0, MULTI_LIMITS.maxLines);
      return { id: `section-${index + 1}`, head: cleanText(s.head ?? s.title, MULTI_LIMITS.head, ''), sub: cleanText(s.sub, MULTI_LIMITS.sub, ''), lines: lines.length ? lines : [''], team: cleanTeamId(s.team) };
    });
    while (sections.length < MULTI_LIMITS.minSections) sections.push({ id: `section-${sections.length + 1}`, head: '', sub: '', lines: [''], team: '' });
    return { schemaVersion: SCHEMA_VERSION, title: cleanTitle(source.title, MULTI_LIMITS.title, MULTI_SAMPLE.title), sections };
  }
  const createMultiPanel = () => normalizeMultiPanel(JSON.parse(JSON.stringify(MULTI_SAMPLE)));
  function updateMultiPanel(data, field, value) {
    const current = normalizeMultiPanel(data);
    return field === 'title' ? normalizeMultiPanel(Object.assign({}, current, { title: value })) : current;
  }
  function updateSection(data, index, patch) {
    const current = normalizeMultiPanel(data);
    const at = Number(index);
    if (!Number.isInteger(at) || at < 0 || at >= current.sections.length) return current;
    return normalizeMultiPanel(Object.assign({}, current, { sections: current.sections.map((s, i) => (i === at ? Object.assign({}, s, patch || {}) : s)) }));
  }
  function addSection(data) {
    const current = normalizeMultiPanel(data);
    return current.sections.length >= MULTI_LIMITS.maxSections ? current : normalizeMultiPanel(Object.assign({}, current, { sections: current.sections.concat([{ head: '', lines: [''] }]) }));
  }
  function removeSection(data, index) {
    const current = normalizeMultiPanel(data);
    return current.sections.length <= MULTI_LIMITS.minSections ? current : normalizeMultiPanel(Object.assign({}, current, { sections: current.sections.filter((_, i) => i !== Number(index)) }));
  }
  // 2 or 3 sections: columns; 4: a 2 x 2 grid.
  function multiPanelLayout(count, swipeOn, contentTop) {
    const n = Math.max(1, Math.min(4, count));
    const top = contentTop || FRAME.top;
    const bottom = frameBottom(swipeOn);
    const gap = 20;
    const cols = n === 4 ? 2 : n;
    const rows = n === 4 ? 2 : 1;
    const w = (FRAME.right - FRAME.left - gap * (cols - 1)) / cols;
    const h = (bottom - top - gap * (rows - 1)) / rows;
    return { top, bottom, gap, cols, rows, cards: Array.from({ length: n }, (_, i) => ({ x: FRAME.left + (i % cols) * (w + gap), y: top + Math.floor(i / cols) * (h + gap), w, h })) };
  }

  // ─── Bracket ──────────────────────────────────────────────────────────────
  // A playoff bracket: up to two sides (conferences) of rounds that meet in a
  // final, each game two seeded teams, the pick and the score. A bracket with
  // more than 4 columns spans 2 continuous slides (part 0 = the left side,
  // part 1 = the final and the right side), drawn as one 2160px-wide picture.
  const BRACKET_LIMITS = Object.freeze({ title: 80, side: 24, round: 34, team: 26, seed: 3, score: 12, label: 40, champion: 40, maxSides: 2, maxRounds: 5, maxGames: 8 });
  const BRACKET_SAMPLE = Object.freeze({
    title: 'PLAYOFF PREDICTIONS',
    sides: [
      { name: 'East', rounds: [
        { name: 'Semifinals', games: [{ a: { seed: '1', name: 'Team A' }, b: { seed: '4', name: 'Team D' }, winner: 'a', score: '3-1' }, { a: { seed: '2', name: 'Team B' }, b: { seed: '3', name: 'Team C' }, winner: 'b', score: '3-2' }] },
        { name: 'East Final', games: [{ a: { seed: '1', name: 'Team A' }, b: { seed: '3', name: 'Team C' }, winner: 'a', score: '4-2' }] },
      ] },
      { name: 'West', rounds: [
        { name: 'Semifinals', games: [{ a: { seed: '1', name: 'Team E' }, b: { seed: '4', name: 'Team H' }, winner: 'a', score: '3-0' }, { a: { seed: '2', name: 'Team F' }, b: { seed: '3', name: 'Team G' }, winner: 'a', score: '3-2' }] },
        { name: 'West Final', games: [{ a: { seed: '1', name: 'Team E' }, b: { seed: '2', name: 'Team F' }, winner: 'b', score: '4-3' }] },
      ] },
    ],
    final: { name: 'Final', label: '', champion: '', games: [{ a: { seed: '1', name: 'Team A' }, b: { seed: '2', name: 'Team F' }, winner: 'a', score: '4-1' }] },
    part: 0,
  });
  function normalizeTeamCell(value) {
    const t = value && typeof value === 'object' ? value : { name: value };
    return { seed: cleanText(t.seed, BRACKET_LIMITS.seed, '').replace(/[^0-9a-z]/gi, ''), name: cleanText(t.name, BRACKET_LIMITS.team, '') };
  }
  function normalizeGame(value) {
    const g = value && typeof value === 'object' ? value : {};
    return { a: normalizeTeamCell(g.a), b: normalizeTeamCell(g.b), winner: g.winner === 'a' || g.winner === 'b' ? g.winner : '', score: cleanText(g.score, BRACKET_LIMITS.score, '') };
  }
  function normalizeRound(value) {
    const r = value && typeof value === 'object' ? value : {};
    return { name: cleanText(r.name, BRACKET_LIMITS.round, ''), games: (Array.isArray(r.games) ? r.games : []).slice(0, BRACKET_LIMITS.maxGames).map(normalizeGame).filter(g => g.a.name || g.b.name) };
  }
  function normalizeBracket(value) {
    const source = value && typeof value === 'object' ? value : JSON.parse(JSON.stringify(BRACKET_SAMPLE));
    const sides = (Array.isArray(source.sides) ? source.sides : []).slice(0, BRACKET_LIMITS.maxSides).map(side => {
      const s = side && typeof side === 'object' ? side : {};
      return { name: cleanText(s.name, BRACKET_LIMITS.side, ''), rounds: (Array.isArray(s.rounds) ? s.rounds : []).slice(0, BRACKET_LIMITS.maxRounds).map(normalizeRound).filter(r => r.games.length) };
    }).filter(s => s.rounds.length);
    const f = source.final && typeof source.final === 'object' ? source.final : null;
    const final = f ? { name: cleanText(f.name, BRACKET_LIMITS.round, ''), label: cleanText(f.label, BRACKET_LIMITS.label, ''), champion: cleanText(f.champion, BRACKET_LIMITS.champion, ''), games: (Array.isArray(f.games) ? f.games : []).slice(0, 1).map(normalizeGame).filter(g => g.a.name || g.b.name) } : null;
    const out = {
      schemaVersion: SCHEMA_VERSION,
      title: cleanTitle(source.title, BRACKET_LIMITS.title, BRACKET_SAMPLE.title),
      sides,
      final: final && final.games.length ? final : null,
      part: Number(source.part) === 1 ? 1 : 0,
      ...(Number(source.slides) === 2 ? { slides: 2 } : {}),
    };
    out.span = bracketSpan(out);
    if (out.span === 1) out.part = 0;
    return out;
  }
  const createBracket = () => normalizeBracket(JSON.parse(JSON.stringify(BRACKET_SAMPLE)));
  function updateBracket(data, field, value) {
    const current = normalizeBracket(data);
    if (field === 'title' || field === 'part') return normalizeBracket(Object.assign({}, current, { [field]: value }));
    return current;
  }
  function updateGame(data, path, patch) {
    const current = JSON.parse(JSON.stringify(normalizeBracket(data)));
    const [where, s, r, g] = String(path || '').split(':');
    const game = where === 'final' ? current.final?.games[0] : current.sides[Number(s)]?.rounds[Number(r)]?.games[Number(g)];
    if (!game) return normalizeBracket(current);
    Object.assign(game, patch || {});
    return normalizeBracket(current);
  }
  // Columns, left to right: the left side's rounds, the final, the right
  // side's rounds from the last round out (a mirror).
  function bracketColumns(data) {
    const d = data || {};
    const cols = [];
    const [left, right] = d.sides || [];
    (left?.rounds || []).forEach((round, r) => cols.push({ kind: 'round', side: 0, r, round, dir: 1 }));
    if (d.final) cols.push({ kind: 'final', round: d.final, dir: 0 });
    if (right) right.rounds.slice().reverse().forEach((round, k) => cols.push({ kind: 'round', side: 1, r: right.rounds.length - 1 - k, round, dir: -1 }));
    return cols;
  }
  // (A brief that asks for the bracket over two slides gets two: slides: 2.)
  const bracketSpan = data => { const n = bracketColumns(data).length; return n > 4 || (Number(data?.slides) === 2 && n >= 2) ? 2 : 1; };
  // Column boxes on the full picture (W = 1080 x span). On two slides each
  // slide holds whole columns (never a card cut by the seam): the left side
  // on slide 1, the final and the right side on slide 2 (or the final on
  // slide 1 when that side is shorter).
  function bracketLayout(data, swipeOn, contentTop) {
    const cols = bracketColumns(data);
    const span = bracketSpan(data);
    const top = (contentTop || FRAME.top) + 96; // side pills + round labels above the cards
    const bottom = frameBottom(swipeOn);
    const leftCount = cols.filter(c => c.side === 0).length;
    const rightCount = cols.filter(c => c.side === 1).length;
    const finalSlide = span === 1 ? 0 : (leftCount < rightCount ? 0 : 1);
    const slideOf = c => (span === 1 ? 0 : c.kind === 'final' ? finalSlide : c.side === 0 ? 0 : 1);
    const gap = 26;
    const placed = [];
    for (let slide = 0; slide < span; slide += 1) {
      const mine = cols.filter(c => slideOf(c) === slide);
      // The final column is a little wider (its card carries the champion).
      const weights = mine.map(c => (c.kind === 'final' ? 1.18 : 1));
      const sum = weights.reduce((a, b) => a + b, 0) || 1;
      const inner = FRAME.right - FRAME.left - gap * Math.max(0, mine.length - 1);
      let x = slide * 1080 + FRAME.left;
      mine.forEach((c, i) => {
        const w = inner * (weights[i] / sum);
        placed.push(Object.assign({}, c, { x, w, slide }));
        x += w + gap;
      });
    }
    // Back in picture order (left to right).
    placed.sort((a, b) => a.x - b.x);
    const cards = placed.map(col => {
      const n = Math.max(1, col.round.games.length);
      const room = bottom - top;
      const cardH = Math.round(Math.min(col.kind === 'final' ? 230 : 196, (room - 18 * (n - 1)) / n * (col.kind === 'final' ? 0.6 : 0.92)));
      return col.round.games.map((game, i) => {
        const cy = col.kind === 'final' ? top + room * 0.42 : top + room * ((i + 0.5) / n);
        return { x: col.x, y: Math.round(cy - cardH / 2), w: col.w, h: cardH, cy, game };
      });
    });
    return { span, top, bottom, gap, cols: placed, cards, width: span * 1080 };
  }
  // A bracket pasted as text (the way people write predictions):
  //   "Wild Card Round" / "AFC Matchup" / "(2) Jaguars vs (7) Texans" /
  //   "Jaguars" / "27-24" ... "Super Bowl" / "Predicted Super Bowl Champion".
  // Round lines start rounds, a short label before a game ("AFC", "East
  // Matchup") names its side, table headers ("Matchup", "Predicted Winner",
  // "Score") are skipped. -> { sides, final } or null (fewer than 2 games).
  const ROUND_WORDS = /\b(?:round|wild[\s-]?card|divisional|quarter-?finals?|semi-?finals?|finals?|championships?|bowl|series|playoffs?|cup|title game|first four|sweet (?:16|sixteen)|elite (?:8|eight)|final four|play-?in|conference finals?)\b/i;
  const HEADER_WORDS = new Set(['matchup', 'matchups', 'match', 'predicted', 'prediction', 'predictions', 'winner', 'winners', 'score', 'scores', 'result', 'results', 'pick', 'picks', 'game', 'games', 'conference', 'seed', 'seeds', 'team', 'teams', 'vs', 'final', 'projected', 'our', 'the', 'and', 'loser', 'series', 'odds', 'spread']);
  const SEED = String.raw`(?:\(?#?(\d{1,2})\)?[.)]?\s+)?`;
  // "(1) Hawks vs (8) Owls"; "@" / "at" only between two seeded teams (else
  // "Murray 31 points at Portland" would be a game).
  const GAME_RE = new RegExp(String.raw`^\s*${SEED}(.+?)\s+(vs\.?|v\.?|versus|@|at)\s+${SEED}(.+?)\s*$`, 'i');
  // "#1 Hawks over #8 Owls, 102-95", "Maple U def. Cedar State 3-1", "A beats B".
  const WIN_RE = new RegExp(String.raw`^\s*${SEED}(.+?)\s+(?:over|def\.?|defeats?|beats?|beat|tops?|edges?|downs?|outlasts?)\s+${SEED}(.+?)(?:\s*[,:(]?\s*(\d{1,3}\s*[-–—]\s*\d{1,3}(?:\s*\(?(?:\d?OT|SO|ET|pens?|aet)\)?)?|in\s+\d)\)?)?\s*$`, 'i');
  const SCORE_RE = /^\s*(\d{1,3}\s*[-–—:]\s*\d{1,3}(?:\s*\(?(?:\d?OT|SO|ET|pens?|aet)\)?)?)\s*$/i;
  // The final round (never a side's own round): "Final", "Championship",
  // "Super Bowl", "Title game" (not "Semifinals", "Conference Finals").
  const FINAL_ROUND_RE = /\b(?:finals?|championship|title game|bowl|cup final)\b/i;
  const NOT_FINAL_RE = /semi|quarter|conference|division|regional|\bround\b|wild[\s-]?card/i;
  function parseBracket(text) {
    // A sheet paste: "Round 1<TAB>Pick" is the round with a column header
    // after it; "(1) A vs (8) B<TAB>A in 5" is the game with its pick.
    const headerCell = cell => { const w = squashName(cell).split(' ').filter(Boolean); return w.length > 0 && w.every(x => HEADER_WORDS.has(x)); };
    const untab = line => {
      if (!/\t/.test(line)) return line;
      const cells = line.split(/\t+/).map(c => c.trim()).filter(Boolean);
      while (cells.length > 1 && headerCell(cells[cells.length - 1])) cells.pop();
      return cells.join('\t');
    };
    const lines = String(text || '').replace(/\r/g, '').split('\n').map(line => untab(line.replace(/https?:\/\/\S+/g, '').trim())).filter(Boolean);
    const rounds = []; // { name, label, side, games }
    let round = null;
    let side = '';
    const sidesSeen = [];
    let last = null;
    const games = [];
    let roundHeads = 0;
    let titleSide = '';
    const sameTeam = (typed, name) => {
      const a = squashName(typed);
      const b = squashName(name);
      return Boolean(a && b && (a === b || (a.length >= 3 && (a.endsWith(` ${b}`) || b.endsWith(` ${a}`) || a.includes(b) || b.includes(a)))));
    };
    const roundFor = () => {
      const name = round ? round.name : '';
      let hit = rounds.find(r => r.name === name && r.side === side);
      if (!hit) { hit = { name, label: round ? round.label : '', side, games: [] }; rounds.push(hit); }
      return hit;
    };
    const teamOk = name => name.length <= 40 && name.split(/\s+/).length <= 5 && !SCORE_RE.test(name);
    // "Owls - Hawks in 5", "Owls, 102-95", "Owls: Hawks 4-2": the pick and the
    // score typed after the second team. Kept in the name when it is neither.
    const splitTail = (game) => {
      const m = game.b.name.match(/^(.+?)(?:\t+|\s+[-–—]\s+|\s*[,:;]\s+|\s+\()(.+?)\)?$/);
      if (!m) return;
      const tail = m[2];
      const score = (tail.match(/\d{1,3}\s*[-–—]\s*\d{1,3}(?:\s*\(?(?:\d?OT|SO|ET)\)?)?/i) || tail.match(/\bin\s+\d\b/i) || [''])[0];
      const who = tail.replace(score, '').replace(/[,;:()]+/g, ' ').replace(/\s+/g, ' ').trim();
      const pickA = who && sameTeam(who, game.a.name);
      const pickB = who && sameTeam(who, m[1]);
      if (!score && !pickA && !pickB) return;
      if (who && !pickA && !pickB) return;
      game.b.name = m[1].trim();
      if (pickA || pickB) { game.winner = pickA && !pickB ? 'a' : 'b'; game.winnerText = who; }
      if (score) game.score = score.replace(/\s*[-–—]\s*/, '-').replace(/\s+/g, ' ');
    };
    lines.forEach(line => {
      const won = !/[.!?]$/.test(line) ? line.match(WIN_RE) : null;
      if (won && teamOk(won[2]) && teamOk(won[4])) {
        last = { a: { seed: won[1] || '', name: won[2].replace(/[,:;]+$/, '') }, b: { seed: won[3] || '', name: won[4].replace(/[,:;]+$/, '') }, winner: 'a', score: won[5] ? won[5].replace(/\s*[-–—]\s*/, '-') : '', winnerText: won[2].replace(/[,:;]+$/, '') };
        roundFor().games.push(last);
        games.push(last);
        return;
      }
      const game = line.match(GAME_RE);
      const seededAt = game && /^(?:@|at)$/i.test(game[3]) ? Boolean(game[1] && game[4]) : true;
      if (game && seededAt && !/[.!?]$/.test(line) && game[2].length <= 40 && game[5].length <= 60 && !SCORE_RE.test(game[2])) {
        last = { a: { seed: game[1] || '', name: game[2].replace(/[,:;]+$/, '') }, b: { seed: game[4] || '', name: game[5].replace(/[,:;]+$/, '') }, winner: '', score: '', winnerText: '' };
        splitTail(last);
        if (!teamOk(last.b.name)) { last = null; return; }
        roundFor().games.push(last);
        games.push(last);
        return;
      }
      const score = line.match(SCORE_RE);
      if (score && last && !last.score) { last.score = score[1].replace(/\s+/g, ''); return; }
      if (last && !last.winner && (sameTeam(line, last.a.name) || sameTeam(line, last.b.name)) && line.split(/\s+/).length <= 4) {
        last.winner = sameTeam(line, last.a.name) && !(sameTeam(line, last.b.name) && squashName(line) === squashName(last.b.name)) ? 'a' : 'b';
        last.winnerText = line;
        return;
      }
      const words = squashName(line).split(' ').filter(Boolean);
      const rest = words.filter(w => !HEADER_WORDS.has(w));
      if (ROUND_WORDS.test(line) && words.length <= 7) {
        const name = line.replace(/\s*[:\-–—]+\s*$/, '');
        // "Predicted Super Bowl Champion" right under its round: the round's label.
        if (round && /\bchampions?\b|\bwinners?\b/i.test(line) && !rounds.some(r => r.name === round.name && r.games.length)) { round.label = name; return; }
        round = { name, label: '' };
        roundHeads += 1;
        // A side heading above its rounds ("West" / "Quarterfinals" / ...)
        // stays; the final round, or a round naming another side, ends it.
        const named = sidesSeen.find(sd => new RegExp(`\\b${sd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(name));
        if (named) side = named;
        else if (FINAL_ROUND_RE.test(name) && !NOT_FINAL_RE.test(name)) side = '';
        last = null;
        return;
      }
      if (!rest.length) return; // a table header row
      // "Predicted Champion" under a round with no game yet: that round's label.
      if (round && !round.label && /\bchampions?\b|\bwinners?\b/i.test(line) && !rounds.some(r => r.name === round.name && r.games.length)) { round.label = line; return; }
      if (rest.length <= 3 && line.length <= 28 && !/[.!?]$/.test(line)) {
        // (A side keeps its own name as typed: "Eastern Conference", not "Eastern".)
        side = line.replace(new RegExp(`\\s*\\b(?:${[...HEADER_WORDS].filter(w => w !== 'conference').join('|')})\\b\\s*`, 'gi'), ' ').replace(/[:\-–—]+$/, '').replace(/\s+/g, ' ').trim();
        if (side && !sidesSeen.includes(side)) sidesSeen.push(side);
        if (line === lines[0]) titleSide = side;
        last = null;
      }
    });
    if (games.length < 2) return null;
    // Real bracket structure, not a schedule or a list of results: a round
    // heading, seeds on both teams, or picks / scores on two games or more.
    const seeded = games.some(g => g.a.seed && g.b.seed);
    const decided = games.filter(g => g.winner || g.winnerText || g.score).length;
    if (!roundHeads && !seeded && decided < 2) return null;
    games.forEach(g => { if (!g.winner && g.winnerText) g.winner = 'a'; });
    // Sides in the order they first appear; games with no side are the final
    // (when there are sides) or a one-sided bracket.
    // The brief's first line is its title, not a side, when it is the only one.
    const named = [...new Set(rounds.filter(r => r.side && r.games.length).map(r => r.side))];
    if (named.length === 1 && named[0] === titleSide) rounds.forEach(r => { if (r.side === titleSide) r.side = ''; });
    const sideNames = [...new Set(rounds.filter(r => r.side && r.games.length).map(r => r.side))].slice(0, 2);
    const strip = r => ({ name: r.name, games: r.games.map(g => ({ a: g.a, b: g.b, winner: g.winner, score: g.score })) });
    if (sideNames.length) {
      const sides = sideNames.map(name => ({ name, rounds: rounds.filter(r => r.side === name && r.games.length).map(strip) }));
      const loose = rounds.filter(r => !r.side && r.games.length);
      const fin = loose[loose.length - 1];
      const final = fin ? { name: fin.name, label: fin.label, champion: (fin.games[0].winnerText || ''), games: [strip(fin).games[0]] } : null;
      return { sides, final };
    }
    const all = rounds.filter(r => r.games.length);
    // One side: the last round is the final only when it says so.
    const end = all[all.length - 1];
    const fin = all.length > 1 && end.games.length === 1 && FINAL_ROUND_RE.test(end.name) && !NOT_FINAL_RE.test(end.name) ? end : null;
    return {
      sides: [{ name: '', rounds: (fin ? all.slice(0, -1) : all).map(strip) }],
      final: fin ? { name: fin.name, label: fin.label, champion: fin.games[0].winnerText || '', games: [strip(fin).games[0]] } : null,
    };
  }

  // ─── Question ─────────────────────────────────────────────────────────────
  // A closing question or call to comment, in the person's words: an optional
  // headline and lead-in line, the question big in an ES blue block.
  const QUESTION_LIMITS = Object.freeze({ title: 80, body: 260, question: 200 });
  const QUESTION_SAMPLE = Object.freeze({ title: '', body: '', question: 'Which team will make the biggest jump this season?' });
  function normalizeQuestion(value) {
    const source = value && typeof value === 'object' ? value : {};
    return {
      schemaVersion: SCHEMA_VERSION,
      title: source.title == null ? '' : cleanTitle(source.title, QUESTION_LIMITS.title, ''),
      body: cleanBody(source.body, QUESTION_LIMITS.body),
      question: cleanBody(source.question == null ? QUESTION_SAMPLE.question : source.question, QUESTION_LIMITS.question),
    };
  }
  const createQuestion = () => normalizeQuestion(JSON.parse(JSON.stringify(QUESTION_SAMPLE)));
  function updateQuestion(data, field, value) {
    const current = normalizeQuestion(data);
    return ['title', 'body', 'question'].includes(field) ? normalizeQuestion(Object.assign({}, current, { [field]: value })) : current;
  }
  function questionLayout(swipeOn, contentTop, hasBody) {
    const top = contentTop || FRAME.top;
    const bottom = frameBottom(swipeOn);
    return { top, bottom, body: hasBody ? { x: FRAME.left, y: top, w: FRAME.right - FRAME.left } : null, block: { x: FRAME.left, w: FRAME.right - FRAME.left, pad: 48 } };
  }

  // Text on the design for each template (the brand checker, the learning
  // loop's kept / changed compare, Edit with AI).
  function textLines(type, data) {
    switch (type) {
      case 'stat-table': { const d = normalizeStatTable(data); return [d.title, ...d.columns, ...d.rows.flatMap(r => [r.name, ...r.stats])].filter(Boolean); }
      case 'bullets-photo': { const d = normalizeBullets(data); return [d.title, ...d.bullets.map(stripEmphasis)].filter(Boolean); }
      case 'three-up': { const d = normalizeThreeUp(data); return [d.title, ...d.panels.flatMap(p => [p.name, p.caption])].filter(Boolean); }
      case 'power-rankings': { const d = normalizeRankings(data); return [d.title]; }
      case 'quote-card': { const d = normalizeQuoteCard(data); return [d.title, d.quote, d.speaker, d.context].filter(Boolean); }
      case 'multi-panel': { const d = normalizeMultiPanel(data); return [d.title, ...d.sections.flatMap(s => [s.head, s.sub, ...s.lines])].filter(Boolean); }
      case 'bracket': {
        const d = normalizeBracket(data);
        const game = g => [g.a.name, g.b.name, g.score];
        return [d.title, ...d.sides.flatMap(s => [s.name, ...s.rounds.flatMap(r => [r.name, ...r.games.flatMap(game)])]), ...(d.final ? [d.final.name, d.final.label, d.final.champion, ...d.final.games.flatMap(game)] : [])].filter(Boolean);
      }
      case 'question': { const d = normalizeQuestion(data); return [d.title, d.body, d.question].filter(Boolean); }
      default: return [];
    }
  }

  return Object.freeze({
    SCHEMA_VERSION, TYPES, MORE_TYPES, ALL_TYPES, LABELS, STATE_KEYS, COLORS, COLOR_NAMES, FRAME, LEAGUES, frameFor,
    cleanText, cleanTitle, cleanBody, unquote, parseEmphasis, stripEmphasis, addEmphasis, colorFor, matchRow, normalizeHighlight,
    normalizePhoto, isPhotoSource, normalizeFocus, cropRect, nameLines, textLines, chevronPolys,
    statTable: Object.freeze({
      TYPE: 'stat-table', LIMITS: STAT_LIMITS, SAMPLE: STAT_SAMPLE,
      createDefaultData: createStatTable, normalizeData: normalizeStatTable, updateField: updateStatTable,
      updateRow: updateStatRow, updateValue: updateStatValue, setColumns: setStatColumns, addRow: addStatRow, removeRow: removeStatRow,
      layout: statTableLayout,
    }),
    bulletsPhoto: Object.freeze({
      TYPE: 'bullets-photo', LIMITS: BULLET_LIMITS, SAMPLE: BULLET_SAMPLE,
      createDefaultData: createBullets, normalizeData: normalizeBullets, updateField: updateBullets,
      updateBullet, addBullet, removeBullet, layout: bulletsLayout,
    }),
    threeUp: Object.freeze({
      TYPE: 'three-up', LIMITS: PANEL_LIMITS, SAMPLE: PANEL_SAMPLE,
      createDefaultData: createThreeUp, normalizeData: normalizeThreeUp, updateField: updateThreeUp,
      updatePanel, addPanel, removePanel, layout: threeUpLayout,
    }),
    powerRankings: Object.freeze({
      TYPE: 'power-rankings', LIMITS: RANK_LIMITS, SAMPLE: RANK_SAMPLE,
      createDefaultData: createRankings, normalizeData: normalizeRankings, updateField: updateRankings,
      updateRow: updateRankRow, forLeague: rankingsForLeague, parseRanking, normalizeChange, changeOf, gridFor, layout: rankingsLayout,
    }),
    quoteCard: Object.freeze({
      TYPE: 'quote-card', LIMITS: QUOTE_LIMITS, SAMPLE: QUOTE_SAMPLE,
      createDefaultData: createQuoteCard, normalizeData: normalizeQuoteCard, updateField: updateQuoteCard, updatePhoto: updateQuotePhoto, layout: quoteCardLayout,
    }),
    multiPanel: Object.freeze({
      TYPE: 'multi-panel', LIMITS: MULTI_LIMITS, SAMPLE: MULTI_SAMPLE,
      createDefaultData: createMultiPanel, normalizeData: normalizeMultiPanel, updateField: updateMultiPanel,
      updateSection, addSection, removeSection, layout: multiPanelLayout,
    }),
    bracket: Object.freeze({
      TYPE: 'bracket', LIMITS: BRACKET_LIMITS, SAMPLE: BRACKET_SAMPLE,
      createDefaultData: createBracket, normalizeData: normalizeBracket, updateField: updateBracket, updateGame,
      columns: bracketColumns, span: bracketSpan, layout: bracketLayout, parse: parseBracket,
    }),
    question: Object.freeze({
      TYPE: 'question', LIMITS: QUESTION_LIMITS, SAMPLE: QUESTION_SAMPLE,
      createDefaultData: createQuestion, normalizeData: normalizeQuestion, updateField: updateQuestion, layout: questionLayout,
    }),
  });
});
