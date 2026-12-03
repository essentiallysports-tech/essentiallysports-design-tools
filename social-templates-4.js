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
  const TYPES = Object.freeze(['stat-table', 'bullets-photo', 'three-up', 'power-rankings']);
  const LABELS = Object.freeze({
    'stat-table': 'Stat Table',
    'bullets-photo': 'Bullets + Photo',
    'three-up': 'Three-Up Panels',
    'power-rankings': 'Power Rankings Grid',
  });
  // The editor's state key for each template's data.
  const STATE_KEYS = Object.freeze({
    'stat-table': 'statTableData',
    'bullets-photo': 'bulletsPhotoData',
    'three-up': 'threeUpData',
    'power-rankings': 'powerRankingsData',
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

  // Text on the design for each template (the brand checker, the learning
  // loop's kept / changed compare, Edit with AI).
  function textLines(type, data) {
    switch (type) {
      case 'stat-table': { const d = normalizeStatTable(data); return [d.title, ...d.columns, ...d.rows.flatMap(r => [r.name, ...r.stats])].filter(Boolean); }
      case 'bullets-photo': { const d = normalizeBullets(data); return [d.title, ...d.bullets.map(stripEmphasis)].filter(Boolean); }
      case 'three-up': { const d = normalizeThreeUp(data); return [d.title, ...d.panels.flatMap(p => [p.name, p.caption])].filter(Boolean); }
      case 'power-rankings': { const d = normalizeRankings(data); return [d.title]; }
      default: return [];
    }
  }

  return Object.freeze({
    SCHEMA_VERSION, TYPES, LABELS, STATE_KEYS, COLORS, FRAME, LEAGUES, frameFor,
    cleanText, cleanTitle, parseEmphasis, stripEmphasis, addEmphasis,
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
  });
});
