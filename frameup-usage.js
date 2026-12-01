// Dashboard → Usage: the maths (no DOM, no network; tested by
// scripts/test-usage-tracking.mjs). frameup-usage-view.js loads the rows and
// draws them.
//
// Sources, newest first:
//   frameup_usage_events  everything taken (frameup-track.js), once the
//                         20261125120000 migration has run.
//   es_designer_tasks     editor exports (task_type 'exported_design').
//   frameup_events        export_done from Generate / Video Ads / Reels.
//   frameup_usage_daily   daily counts of usage events older than the 8-day
//                         keep window (20261201100000_frameup_usage_retention).
//                         One rollup row stands for n raw rows (weight n), so
//                         every count, chart and total is the same after the
//                         purge. They carry no label / thumb / size, so lists
//                         of items stay raw-only.
// The two older sources only count exports. They are used for the time before
// the first usage event, so nothing is counted twice.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.FrameUpUsage = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  const DAY = 86400000;
  // Usage events older than this many full UTC days go to frameup_usage_daily
  // (public.frameup_usage_retention_cutoff: UTC midnight today - 8 days).
  const KEEP_DAYS = 8;

  const CATEGORY_LABELS = {
    export: 'Exports',
    download: 'Downloads',
    copy: 'Copies',
    share: 'Links shared',
    open: 'Opened in a tool',
    generate: 'Generated',
  };
  const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS);

  const TOOL_LABELS = {
    social: 'Social Media',
    youtube: 'YouTube',
    newsletter: 'Newsletter',
    generate: 'Generate',
    'video-ads': 'Video Ads',
    reels: 'Reel Captions',
    'reels-studio': 'Reels Studio',
    'image-pool': 'ES Image Pool',
    gallery: 'Gallery',
    trends: 'Trends',
    requests: 'Design Requests',
    home: 'Home',
    'design-system': 'UI Library',
    merch: 'Merch Designs',
    other: 'Other',
  };

  // Where an export went (frameup-track.js exported()).
  const DEST_LABELS = { download: 'Downloaded', clipboard: 'Copied', link: 'Link shared', publish: 'Published' };

  const ACTION_LABELS = {
    png: 'PNG', jpg: 'JPG', image: 'Image', zip: 'ZIP', mp4: 'MP4', webm: 'WebM', srt: 'Captions file',
    'image-link': 'Image link', 'photo-link': 'Photo link', photo: 'Photo', 'widget-html': 'Widget HTML',
    headline: 'Headline', text: 'Text', shortlist: 'Shortlist', token: 'Token',
    'open-in-editor': 'Open in editor', 'open-carousel': 'Open as carousel', 'make-another': 'Make another',
    'design-post': 'Design post', 'trend-post': 'Trend → post', 'trend-video': 'Trend → video ad', 'trend-reel': 'Trend → reel',
    'download-again': 'Download again', creative: 'Creative run', onbrand: 'Templates run', run: 'Run',
    html: 'HTML', vtt: 'Captions file', transcript: 'Transcript', ad: 'Ad PNG', product: 'Fourthwall product',
    'fourthwall-create': 'Fourthwall product', description: 'Description', link: 'Link',
  };

  const WORKSPACE_TOOLS = {
    'social media': 'social', instagram: 'social', social: 'social',
    youtube: 'youtube', newsletter: 'newsletter', 'reel captions': 'reels', reels: 'reels',
  };
  const SOURCE_TOOLS = { generate: 'generate', 'video-ads': 'video-ads', reels: 'reels' };

  const lower = value => String(value == null ? '' : value).trim().toLowerCase();
  const toolLabel = key => TOOL_LABELS[key] || (key ? key.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase()) : 'Other');
  const categoryLabel = key => CATEGORY_LABELS[key] || key || 'Other';
  const actionLabel = key => ACTION_LABELS[key] || (key ? key.replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase()) : '');
  const nameFromEmail = email => {
    const local = lower(email).split('@')[0] || '';
    return local ? local.split(/[._-]+/).filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join(' ') : 'Someone';
  };

  // ── Rollup days ───────────────────────────────────────────────────────────
  // The first UTC day the raw table still holds in full ('YYYY-MM-DD'). Rollup
  // rows are read only for days strictly before it, so the boundary day is
  // never taken from both tables.
  function rollupCutoffDay(now = Date.now()) {
    const d = new Date(now);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - KEEP_DAYS * DAY).toISOString().slice(0, 10);
  }
  const utcDay = ms => new Date(ms).toISOString().slice(0, 10);
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  // A rollup day at noon local time on that calendar date: only for showing
  // the date ("counted from"), never for range or chart maths.
  function dayNoon(day) {
    const [y, m, d] = String(day).split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
  }
  // A rollup day's time: noon UTC, inside its own UTC day in every time zone,
  // so a range that starts at a UTC midnight (rangeFor) counts it exactly when
  // it would have counted that day's raw rows.
  const utcNoon = day => Date.parse(`${day}T12:00:00Z`);
  // The day a row counts on in charts. Days before the cutoff are UTC days
  // (all a rollup row knows), for raw rows too, so a chart is the same before
  // and after the purge; days from the cutoff on are local days, as before.
  function chartDay(row, cutoffDay) {
    if (row.rollup && row.day) return row.day;
    const day = utcDay(row.at);
    return day < cutoffDay ? day : dayKey(row.at);
  }
  // The local calendar days a range covers, oldest first. A range start at a
  // UTC midnight (rangeFor over rollup days) begins on that UTC date.
  function rangeDays(from, to) {
    const first = from % DAY === 0 ? utcDay(from) : dayKey(from);
    const [y, m, d] = first.split('-').map(Number);
    const cursor = new Date(y, m - 1, d, 0, 0, 0, 0);
    const out = [];
    for (let guard = 0; cursor.getTime() <= to && guard < 400; guard += 1) {
      out.push({ key: dayKey(cursor.getTime()), at: cursor.getTime() });
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  }
  // How many raw rows a row stands for (1 for a raw row) and its files.
  const weightOf = row => (row && row.rollup && row.n > 0 ? row.n : 1);
  const filesOf = (row = {}) => (row.rollup ? row.files : Math.max(1, Math.round(Number(row.meta?.count) || 1)));

  // A frameup_usage_daily row in the same shape as fromEvent, weighted by n.
  // Same keys as the raw classification: category / tool / action lowercased
  // (fromEvent does the same), meta.out from exported, meta.dest / format as
  // stored (the SQL lowercases them), files = sum of meta.count (min 1 a row).
  function fromDaily(row = {}, { cutoffDay = '' } = {}) {
    const day = String(row.day || '').slice(0, 10);
    if (!DAY_RE.test(day)) return null;
    if (cutoffDay && day >= cutoffDay) return null;
    const n = Math.round(Number(row.n));
    if (!(n > 0)) return null;
    const category = lower(row.category);
    if (!CATEGORY_LABELS[category]) return null;
    const files = Math.round(Number(row.files));
    const tool = lower(row.tool) || 'other';
    const action = lower(row.action);
    const email = lower(row.user_email);
    const meta = { out: row.exported === true || row.exported === 'true' };
    ['dest', 'format', 'template', 'asset', 'brand', 'ws'].forEach(key => { if (row[key]) meta[key] = String(row[key]); });
    return {
      id: `day-${day}-${tool}-${category}-${action}-${email}-${meta.out ? 1 : 0}-${meta.dest || ''}-${meta.format || ''}-${meta.template || ''}-${meta.asset || ''}-${meta.brand || ''}-${meta.ws || ''}`,
      at: utcNoon(day),
      day,
      email,
      name: '',
      category,
      tool,
      action,
      label: '',
      meta,
      n,
      files: files >= n ? files : n,
      kept: Math.max(0, Math.round(Number(row.kept)) || 0),
      legacy: false,
      rollup: true,
    };
  }

  // ── Rows in one shape ─────────────────────────────────────────────────────
  function fromEvent(row = {}) {
    const at = Date.parse(row.created_at);
    if (!Number.isFinite(at)) return null;
    const category = lower(row.category);
    if (!CATEGORY_LABELS[category]) return null;
    return {
      id: String(row.id || ''),
      at,
      email: lower(row.user_email),
      name: '',
      category,
      tool: lower(row.tool) || 'other',
      action: lower(row.action),
      label: String(row.label || ''),
      meta: row.meta && typeof row.meta === 'object' ? row.meta : {},
      legacy: false,
    };
  }

  function fromTask(task = {}) {
    const at = Date.parse(task.meta_exported_at || task.created_at);
    if (!Number.isFinite(at)) return null;
    return {
      id: `task-${task.id}`,
      at,
      email: lower(task.creator_email),
      name: String(task.creator_name || ''),
      category: 'export',
      tool: WORKSPACE_TOOLS[lower(task.workspace)] || 'other',
      action: 'image',
      label: String(task.title || task.workspace_variant || ''),
      meta: { template: task.workspace_variant || '', from: task.meta_gen ? 'generate' : '', task: String(task.id || ''), dest: 'download', out: true },
      legacy: true,
    };
  }

  function fromImpactEvent(event = {}) {
    if (event.event !== 'export_done' || !SOURCE_TOOLS[event.source]) return null;
    const at = Date.parse(event.created_at);
    if (!Number.isFinite(at)) return null;
    return {
      id: `evt-${event.id || `${event.source}-${at}`}`,
      at,
      email: lower(event.user_email),
      name: '',
      category: 'export',
      tool: SOURCE_TOOLS[event.source],
      action: event.source === 'generate' ? 'image' : 'mp4',
      label: String(event.meta?.template || ''),
      meta: { template: event.meta?.template || '', dest: 'download', out: true },
      legacy: true,
    };
  }

  // Usage events (raw rows, plus rollup days before the cutoff day), plus
  // older export rows from before the first usage event.
  // firstEventAt: the oldest raw usage event ever (the loaded range may start
  // later). firstDailyDay: the oldest rollup day ever ('YYYY-MM-DD'). Tracking
  // started at the older of the two (a rollup day counts from its UTC midnight,
  // so a pre-tracking export is never counted on top of a tracked one).
  // daily: frameup_usage_daily rows; [] (or a missing table) = raw-only.
  // A raw row is never also in the rollup (the purge moves rows in one
  // statement), so raw rows of any day are kept; rollup rows on or after the
  // cutoff day are dropped.
  function combine({ events = [], daily = [], tasks = [], impactEvents = [], firstEventAt = null, firstDailyDay = null, cutoffDay = '', now = Date.now() } = {}) {
    const fresh = events.map(fromEvent).filter(Boolean);
    const cut = DAY_RE.test(String(cutoffDay || '')) ? cutoffDay : rollupCutoffDay(now);
    const rolled = (Array.isArray(daily) ? daily : []).map(row => fromDaily(row, { cutoffDay: cut })).filter(Boolean);
    const starts = [];
    const first = Date.parse(firstEventAt);
    if (Number.isFinite(first)) starts.push(first);
    else if (fresh.length) starts.push(Math.min(...fresh.map(row => row.at)));
    const oldestDay = [String(firstDailyDay || '').slice(0, 10), ...rolled.map(row => row.day)].filter(day => DAY_RE.test(day) && day < cut).sort()[0];
    if (oldestDay) starts.push(Date.parse(`${oldestDay}T00:00:00Z`));
    const cutoff = starts.length ? Math.min(...starts) : Infinity;
    const legacy = [...tasks.map(fromTask), ...impactEvents.map(fromImpactEvent)]
      .filter(row => row && row.at < cutoff);
    const rows = [...fresh, ...rolled, ...legacy].sort((a, b) => b.at - a.at);
    // The date shown in "counted from": the rollup day's own calendar date.
    const fromDailyStart = Boolean(oldestDay) && cutoff === Date.parse(`${oldestDay}T00:00:00Z`);
    return {
      rows,
      trackingSince: Number.isFinite(cutoff) ? cutoff : null,
      trackingLabelAt: Number.isFinite(cutoff) ? (fromDailyStart ? dayNoon(oldestDay) : cutoff) : null,
      legacyCount: legacy.length,
      rolledCount: rolled.reduce((n, row) => n + row.n, 0),
      cutoffDay: cut,
    };
  }

  // ── Exports: everything that left FrameUp ────────────────────────────────
  // A row is an export when a tool made a file (category export), a file was
  // downloaded (category download), or exported() logged it (meta.out: a
  // finished asset copied, a link handed out, a product published).
  function isExport(row = {}) {
    return row.category === 'export' || row.category === 'download' || row.meta?.out === true;
  }

  function destOf(row = {}) {
    const dest = lower(row.meta?.dest);
    if (DEST_LABELS[dest]) return dest;
    if (row.category === 'copy') return 'clipboard';
    if (row.category === 'share') return 'link';
    return 'download';
  }
  const destLabel = key => DEST_LABELS[key] || 'Downloaded';

  // What the file was: action, or a format hint in meta.
  function formatOf(row = {}) {
    const action = lower(row.action);
    const fmtMeta = lower(row.meta?.format);
    if (['png', 'jpg', 'jpeg', 'webp', 'mp4', 'webm', 'zip', 'srt', 'vtt', 'html', 'transcript'].includes(action)) return action === 'jpeg' ? 'jpg' : action;
    if (/^(png|jpe?g|webp|mp4|webm|zip|srt|vtt|html)$/.test(fmtMeta)) return fmtMeta.replace('jpeg', 'jpg');
    if (action === 'image') return 'image';
    return action || 'file';
  }
  const formatLabel = key => ({ png: 'PNG', jpg: 'JPG', webp: 'WebP', mp4: 'MP4', webm: 'WebM', zip: 'ZIP', srt: 'SRT', vtt: 'VTT', html: 'HTML', image: 'Image', file: 'File' }[key] || actionLabel(key));

  // Exports view: per tool (with formats and destinations), per person, per
  // day, and the newest rows with what the list needs to draw them.
  function exportSummary(rows = [], { from, to, names = {}, recent = 60, cutoffDay = '', now = Date.now() } = {}) {
    const list = rows.filter(isExport);
    const base = summarize(list, { from, to, names, recent: 0, cutoffDay, now });
    const tools = new Map();
    list.forEach(row => {
      const entry = tools.get(row.tool) || { key: row.tool, label: toolLabel(row.tool), count: 0, files: 0, formats: {}, dests: {}, people: new Set(), lastAt: 0 };
      const w = weightOf(row);
      entry.count += w;
      entry.files += filesOf(row);
      const f = formatOf(row);
      entry.formats[f] = (entry.formats[f] || 0) + w;
      const d = destOf(row);
      entry.dests[d] = (entry.dests[d] || 0) + w;
      if (row.email) entry.people.add(row.email);
      entry.lastAt = Math.max(entry.lastAt, row.at);
      tools.set(row.tool, entry);
    });
    const byTool = [...tools.values()]
      .map(entry => ({ ...entry, people: entry.people.size, formatList: Object.entries(entry.formats).sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, label: formatLabel(key), count })) }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    const dests = {};
    list.forEach(row => { const d = destOf(row); dests[d] = (dests[d] || 0) + weightOf(row); });
    const files = list.reduce((n, row) => n + filesOf(row), 0);
    // Items to list: raw rows only (rollup days have no label, size or thumb).
    const items = list.filter(row => !row.rollup);
    const feed = items.slice().sort((a, b) => b.at - a.at).slice(0, recent).map(row => ({
      ...row,
      name: names[row.email] || row.name || nameFromEmail(row.email),
      toolLabel: toolLabel(row.tool),
      format: formatOf(row),
      formatLabel: formatLabel(formatOf(row)),
      dest: destOf(row),
      destLabel: destLabel(destOf(row)),
      size: String(row.meta?.size || ''),
      template: String(row.meta?.template || ''),
      taskId: String(row.meta?.task || ''),
    }));
    return { total: base.total, files, people: base.people, byTool, topPeople: base.topPeople, series: base.series, dests, recent: feed, listable: items.length, rolled: base.rolled };
  }

  // ── Filters ───────────────────────────────────────────────────────────────
  // Rolling days including today, local time. A range that reaches back to
  // the rollup (its first day on or before the cutoff day) starts at UTC
  // midnight of its first date instead of local midnight: a rollup row only
  // knows its UTC day, so this is the one start that counts the same rows
  // before and after the purge (off by the viewer's UTC offset, e.g. 5 h 30 m
  // in IST, against a local-midnight start, on the first day only).
  function rangeFor(days, now = Date.now()) {
    const n = Math.max(1, Number(days) || 30);
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    const start = new Date(end.getTime() - n * DAY + 1);
    start.setHours(0, 0, 0, 0);
    const first = dayKey(start.getTime());
    const from = first <= rollupCutoffDay(now) ? Date.parse(`${first}T00:00:00Z`) : start.getTime();
    return { from, to: end.getTime(), days: n };
  }

  function applyFilters(rows = [], { tool = '', category = '', person = '', from = -Infinity, to = Infinity } = {}) {
    const who = lower(person);
    return rows.filter(row => row.at >= from && row.at <= to
      && (!tool || row.tool === tool)
      && (!category || row.category === category)
      && (!who || row.email === who));
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  const dayKey = ms => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  function countBy(rows, key) {
    const map = new Map();
    rows.forEach(row => map.set(row[key], (map.get(row[key]) || 0) + weightOf(row)));
    return map;
  }

  // cutoffDay: the rollup cutoff ('YYYY-MM-DD'; combine() returns it), for
  // which chart days are UTC days.
  function summarize(rows = [], { from, to, names = {}, recent = 40, cutoffDay = '', now = Date.now() } = {}) {
    const cut = DAY_RE.test(String(cutoffDay || '')) ? cutoffDay : rollupCutoffDay(now);
    const total = rows.reduce((n, row) => n + weightOf(row), 0);
    const rolled = rows.reduce((n, row) => n + (row.rollup ? weightOf(row) : 0), 0);
    const people = new Set(rows.map(row => row.email).filter(Boolean));

    const catCounts = countBy(rows, 'category');
    const byCategory = CATEGORY_ORDER.map(key => ({ key, label: categoryLabel(key), count: catCounts.get(key) || 0 }));

    const toolMap = new Map();
    rows.forEach(row => {
      const entry = toolMap.get(row.tool) || { key: row.tool, label: toolLabel(row.tool), count: 0, categories: {}, actions: {} };
      const w = weightOf(row);
      entry.count += w;
      entry.categories[row.category] = (entry.categories[row.category] || 0) + w;
      if (row.action) entry.actions[row.action] = (entry.actions[row.action] || 0) + w;
      toolMap.set(row.tool, entry);
    });
    const byTool = [...toolMap.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    const personMap = new Map();
    rows.forEach(row => {
      if (!row.email) return;
      const entry = personMap.get(row.email) || { email: row.email, name: '', count: 0, tools: {}, categories: {}, lastAt: 0 };
      const w = weightOf(row);
      entry.count += w;
      entry.tools[row.tool] = (entry.tools[row.tool] || 0) + w;
      entry.categories[row.category] = (entry.categories[row.category] || 0) + w;
      entry.lastAt = Math.max(entry.lastAt, row.at);
      if (!entry.name && row.name) entry.name = row.name;
      personMap.set(row.email, entry);
    });
    const topPeople = [...personMap.values()]
      .map(entry => {
        const topTool = Object.entries(entry.tools).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
        return { ...entry, name: names[entry.email] || entry.name || nameFromEmail(entry.email), topTool, topToolLabel: toolLabel(topTool) };
      })
      .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);

    // Every day in the range, oldest first, split by category.
    const series = [];
    if (Number.isFinite(from) && Number.isFinite(to) && to >= from) {
      const index = new Map();
      rangeDays(from, to).forEach(({ key, at }) => {
        const bucket = { day: key, at, total: 0, categories: {} };
        index.set(key, bucket);
        series.push(bucket);
      });
      rows.forEach(row => {
        const bucket = index.get(chartDay(row, cut));
        if (!bucket) return;
        const w = weightOf(row);
        bucket.total += w;
        bucket.categories[row.category] = (bucket.categories[row.category] || 0) + w;
      });
    }

    // The feed lists raw rows only (a rollup day is a count, not an item).
    const items = rows.filter(row => !row.rollup);
    const feed = items.slice().sort((a, b) => b.at - a.at).slice(0, Math.max(0, recent)).map(row => ({
      ...row,
      name: names[row.email] || row.name || nameFromEmail(row.email),
      toolLabel: toolLabel(row.tool),
      categoryLabel: categoryLabel(row.category),
      actionLabel: actionLabel(row.action),
    }));

    return { total, people: people.size, byCategory, byTool, topPeople, series, recent: feed, listable: items.length, rolled };
  }

  // Options for the filter menus, from what is in the data plus the known lists.
  function filterOptions(rows = [], names = {}) {
    const tools = new Set(rows.map(row => row.tool));
    const people = new Map();
    rows.forEach(row => { if (row.email && !people.has(row.email)) people.set(row.email, names[row.email] || row.name || nameFromEmail(row.email)); });
    return {
      tools: Object.keys(TOOL_LABELS).filter(key => tools.has(key) || key !== 'other').map(key => ({ key, label: toolLabel(key) })),
      categories: CATEGORY_ORDER.map(key => ({ key, label: categoryLabel(key) })),
      people: [...people.entries()].map(([email, name]) => ({ key: email, label: name })).sort((a, b) => a.label.localeCompare(b.label)),
    };
  }

  // Short note for a list cut by the keep window (lists hold raw rows only).
  const WINDOW_NOTE = `Items from the last ${KEEP_DAYS} days. Older days show as daily totals.`;

  return {
    CATEGORY_LABELS, CATEGORY_ORDER, TOOL_LABELS, ACTION_LABELS, DEST_LABELS, KEEP_DAYS, WINDOW_NOTE,
    toolLabel, categoryLabel, actionLabel, nameFromEmail,
    isExport, destOf, destLabel, formatOf, formatLabel, exportSummary,
    fromEvent, fromDaily, fromTask, fromImpactEvent, combine, rangeFor, applyFilters, summarize, filterOptions, dayKey,
    rollupCutoffDay, utcDay, dayNoon, utcNoon, chartDay, rangeDays, weightOf, filesOf,
  };
}));
