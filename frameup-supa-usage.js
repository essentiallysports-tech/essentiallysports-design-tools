/*
 * FrameUp: Supabase usage watch (USAGE-WATCH lane, 2026-11-30).
 *
 * "Never down, never over": the dashboard card "Supabase usage this cycle"
 * shows each Pro quota, where it will land by the end of the billing cycle
 * and what going over would cost. One file for the page, the server
 * (netlify/functions/_supabase-usage.js requires it) and the tests.
 *
 *   METRICS                 the Pro plan quotas and overage prices
 *                           (https://supabase.com/pricing, 2026-11-30)
 *   cycleFor(now)           the billing cycle (3rd -> 3rd, UTC)
 *   project(metric, points, cycle)
 *                           linear end-of-cycle value from the days so far:
 *                           cumulative metrics (egress, MAU, messages, calls)
 *                           value x cycle days / days so far; level metrics
 *                           (storage, disk, peak connections) the growth
 *                           since the cycle's first snapshot, carried on
 *                           (edge-log estimates carry covered_days: the
 *                           daily rate over the days read x cycle days)
 *   toneFor(share)          'good' | 'warn' (70% projected) | 'bad' (90%)
 *   spikes(rows, cycle)     metrics whose last day grew 3x their usual day
 *                           (egress: only when it matters for the quota, so
 *                           a newsletter send day stays "On track"; a day at
 *                           a pace past 70% of the quota warns every day)
 *   spikeText(spike)        one spike in words (banner and Slack alert)
 *   overageUsd(metric, v)   (v - quota) x the overage price, 0 under quota
 *   summarize(rows, opts)   rows from frameup_supabase_usage -> the card
 *   mount(el)               the dashboard card; auto-mounts into #dov-supa
 *                           after 'es:auth-ready'. Reads /api/supabase-usage
 *                           (admins only, cached on the server).
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FrameUpSupaUsage = api;
}(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const DAY = 24 * 3600 * 1000;
  const GB = 1e9; // decimal GB: reads a little higher than GiB, so warnings come early
  const AMBER = 0.7;
  const RED = 0.9;
  const CYCLE_ANCHOR_DAY = 3;

  // unit: 'bytes' | 'count'. price: USD per `per` base units over quota.
  // kind: 'cumulative' grows from 0 each cycle; 'level' is a current size.
  const METRICS = Object.freeze([
    { key: 'cached_egress', label: 'Cached egress', unit: 'bytes', quota: 250 * GB, price: 0.03, per: GB, kind: 'cumulative' },
    { key: 'egress', label: 'Egress', unit: 'bytes', quota: 250 * GB, price: 0.09, per: GB, kind: 'cumulative' },
    { key: 'storage', label: 'Storage', unit: 'bytes', quota: 100 * GB, price: 0.0213, per: GB, kind: 'level' },
    { key: 'db_disk', label: 'Database disk', unit: 'bytes', quota: 8 * GB, price: 0.125, per: GB, kind: 'level' },
    { key: 'mau', label: 'Monthly active users', unit: 'count', quota: 100000, price: 0.00325, per: 1, kind: 'cumulative' },
    { key: 'realtime_peak', label: 'Realtime peak connections', unit: 'count', quota: 500, price: 10, per: 1000, kind: 'level' },
    { key: 'realtime_messages', label: 'Realtime messages', unit: 'count', quota: 5e6, price: 2.5, per: 1e6, kind: 'cumulative' },
    { key: 'edge_invocations', label: 'Edge Function calls', unit: 'count', quota: 2e6, price: 2, per: 1e6, kind: 'cumulative' },
  ]);
  const BY_KEY = Object.freeze(Object.fromEntries(METRICS.map(m => [m.key, m])));
  const SOURCE_LABEL = { api: 'Management API', db: 'Postgres', logs: 'Estimated from edge logs', manual: 'Entered from Supabase' };
  const SPIKE_FACTOR = 3;
  const SPIKE_MIN_DAYS = 3;

  // ── Maths ────────────────────────────────────────────────────────────────
  function daysInMonth(year, month) { return new Date(Date.UTC(year, month + 1, 0)).getUTCDate(); }
  function anchorAt(year, month, day) {
    const y = year + Math.floor(month / 12);
    const m = ((month % 12) + 12) % 12;
    return Date.UTC(y, m, Math.min(day, daysInMonth(y, m)));
  }

  // The billing cycle containing `now` (ms). Cycles run from the anchor day
  // 00:00 UTC to the same day next month.
  function cycleFor(now = Date.now(), anchorDay = CYCLE_ANCHOR_DAY) {
    const d = new Date(now);
    let y = d.getUTCFullYear();
    let m = d.getUTCMonth();
    if (now < anchorAt(y, m, anchorDay)) m -= 1;
    const start = anchorAt(y, m, anchorDay);
    const end = anchorAt(y, m + 1, anchorDay);
    const days = Math.round((end - start) / DAY);
    const elapsedDays = Math.min(days, Math.max(0, (now - start) / DAY));
    return { start, end, days, elapsedDays, dayNumber: Math.min(days, Math.floor(elapsedDays) + 1), startIso: new Date(start).toISOString(), endIso: new Date(end).toISOString() };
  }

  // points: [{ at (ms), value }] inside the cycle, any order.
  function project(metric, points, cycle) {
    const list = (points || []).filter(p => Number.isFinite(p.at) && Number.isFinite(p.value)).sort((a, b) => a.at - b.at);
    if (!list.length) return null;
    const latest = list[list.length - 1];
    if (metric.kind === 'cumulative' && latest.coveredDays >= 1) {
      // Edge-log estimate: covers only the days that were read.
      return latest.coveredDays >= cycle.days ? latest.value : (latest.value / latest.coveredDays) * cycle.days;
    }
    if (metric.kind === 'cumulative') {
      // At least one day, so a reading in the first hours doesn't explode.
      const elapsed = Math.max(1, (latest.at - cycle.start) / DAY);
      return elapsed >= cycle.days ? latest.value : latest.value * (cycle.days / elapsed);
    }
    const first = list[0];
    const span = (latest.at - first.at) / DAY;
    const slope = span >= 1 ? Math.max(0, (latest.value - first.value) / span) : 0;
    const remaining = Math.max(0, (cycle.end - latest.at) / DAY);
    return latest.value + slope * remaining;
  }

  function toneFor(share) {
    if (!Number.isFinite(share)) return 'neutral';
    if (share >= RED) return 'bad';
    if (share >= AMBER) return 'warn';
    return 'good';
  }

  function overageUsd(metric, value) {
    const over = (Number(value) || 0) - metric.quota;
    return over > 0 ? Math.round((over / metric.per) * metric.price * 100) / 100 : 0;
  }

  // rows: [{ metric, value, taken_at, source }]; returns the card's data.
  // top: the files behind the newest day of edge logs, when this read just
  // collected them ({ cached_egress: [...], egress: [...] }); see spikes().
  function summarize(rows, { now = Date.now(), cycle = cycleFor(now), top = null } = {}) {
    const byMetric = new Map();
    (rows || []).forEach(row => {
      const metric = BY_KEY[row?.metric];
      const at = Date.parse(row?.taken_at || '');
      const value = Number(row?.value);
      if (!metric || !Number.isFinite(at) || !Number.isFinite(value) || value < 0) return;
      if (at < cycle.start || at >= cycle.end) return;
      if (!byMetric.has(metric.key)) byMetric.set(metric.key, []);
      const coveredDays = Number(row.covered_days);
      byMetric.get(metric.key).push({ at, value, source: String(row.source || ''), coveredDays: Number.isFinite(coveredDays) && coveredDays > 0 ? coveredDays : null });
    });
    const metrics = METRICS.map(metric => {
      const points = (byMetric.get(metric.key) || []).sort((a, b) => a.at - b.at || (a.source === 'manual') - (b.source === 'manual'));
      if (!points.length) return { key: metric.key, label: metric.label, unit: metric.unit, quota: metric.quota, hasData: false, tone: 'neutral' };
      const latest = points[points.length - 1];
      const projected = project(metric, points, cycle);
      const share = latest.value / metric.quota;
      const projectedShare = projected / metric.quota;
      return {
        key: metric.key, label: metric.label, unit: metric.unit, quota: metric.quota, hasData: true,
        value: latest.value, asOf: new Date(latest.at).toISOString(), source: latest.source,
        estimate: (metric.key === 'mau' && latest.source === 'db') || latest.source === 'logs',
        coveredDays: latest.coveredDays || null,
        projected, share, projectedShare, tone: toneFor(projectedShare), overageUsd: overageUsd(metric, projected),
      };
    });
    const tracked = metrics.filter(m => m.hasData);
    const spikeList = spikes(rows, cycle, { top });
    const alerts = tracked.filter(m => m.tone === 'bad').map(m => ({ key: m.key, label: m.label, projectedShare: m.projectedShare, overageUsd: m.overageUsd }));
    const worst = tracked.some(m => m.tone === 'bad') ? 'bad' : tracked.some(m => m.tone === 'warn') ? 'warn' : tracked.length ? 'good' : 'neutral';
    return {
      cycle: { startIso: cycle.startIso, endIso: cycle.endIso, days: cycle.days, dayNumber: cycle.dayNumber, elapsedDays: Math.round(cycle.elapsedDays * 100) / 100, early: cycle.elapsedDays < 3 },
      metrics, alerts, worst, spikes: spikeList,
      overageUsd: Math.round(tracked.reduce((sum, m) => sum + m.overageUsd, 0) * 100) / 100,
      trackedCount: tracked.length,
    };
  }

  // Egress (cached or not) grows in bursts: every newsletter send is a day
  // of mail clients fetching the issue's link images (1-2 GB, 3x a quiet
  // day) while the cycle stays far under quota. Such a day is no alarm.
  const isEgress = metric => metric.kind === 'cumulative' && metric.unit === 'bytes';
  const EGRESS_SPIKE_SHARE = 0.5;
  // A day whose pace, kept up for the whole cycle, would pass the card's 70%
  // "Watch" line (~5.6 GB a day for 250 GB over 31 days).
  const EGRESS_PACE_SHARE = AMBER;

  // Day-over-day growth. One value per UTC day (the newest that day); the
  // growth of a day is the change from the day before, per day between them.
  // Edge-log rows carry covered_days (a snapshot taken on day D covers logs
  // up to D - 1), so their growth is the change per day of logs read, not
  // per day between snapshots; other cumulative metrics reset at the cycle
  // start, so their first day counts from 0.
  // A spike: the last day grew at least SPIKE_FACTOR x the median of the days
  // before (needs SPIKE_MIN_DAYS of them) and by more than a floor (1 GB, or
  // 2% of the quota for counts), so noise doesn't alert. Egress must matter
  // for the quota instead: such a jump counts only when the cycle is projected
  // at EGRESS_SPIKE_SHARE of it or more; and any day at a pace that, kept up
  // for the cycle, would use EGRESS_PACE_SHARE of the quota (70%: ~5.6 GB a
  // day for 250 GB) counts, jump or not, every day it lasts (marked
  // `pace: true` when it is no 3x jump).
  // options.top: { [metric key]: [{ object, hits, bytes }], days } for the
  // days the newest read covered, when known; a spike on that metric carries
  // the list as `top` (and `topDays` when it covers more than one day).
  function spikes(rows, cycle = cycleFor(), options = {}) {
    const out = [];
    METRICS.forEach(metric => {
      // One source per series (a manual total next to a log estimate isn't a jump).
      const own = (rows || []).filter(row => row?.metric === metric.key && Number.isFinite(Date.parse(row.taken_at || '')));
      const newest = own.reduce((best, row) => (!best || Date.parse(row.taken_at) > Date.parse(best.taken_at) ? row : best), null);
      const days = new Map();
      own.forEach(row => {
        if (row.source !== newest.source) return;
        const at = Date.parse(row.taken_at || '');
        const value = Number(row.value);
        if (!Number.isFinite(at) || !Number.isFinite(value) || at < cycle.start || at >= cycle.end) return;
        const day = Math.floor(at / DAY);
        const covered = Number(row.covered_days);
        const prev = days.get(day);
        if (!prev || at >= prev.at) days.set(day, { at, value, day, covered: Number.isFinite(covered) && covered > 0 ? covered : null });
      });
      const list = [...days.values()].sort((a, b) => a.day - b.day);
      const deltas = [];
      let before = metric.kind === 'cumulative' ? { day: Math.floor(cycle.start / DAY) - 1, value: 0, covered: 0 } : null;
      list.forEach(point => {
        if (before) {
          const span = point.covered != null && before.covered != null ? point.covered - before.covered : Math.max(1, point.day - before.day);
          if (span <= 0) return; // no new days of logs: not a day of growth
          deltas.push(Math.max(0, (point.value - before.value) / span));
        }
        before = point;
      });
      if (deltas.length < SPIKE_MIN_DAYS + 1) return;
      const last = deltas[deltas.length - 1];
      const prior = deltas.slice(0, -1).sort((a, b) => a - b);
      const median = prior[Math.floor(prior.length / 2)];
      const floor = metric.unit === 'bytes' ? GB : metric.quota * 0.02;
      if (!(last >= floor)) return;
      const jump = last >= SPIKE_FACTOR * Math.max(median, floor / SPIKE_FACTOR);
      let pace = false;
      if (isEgress(metric)) {
        // A day at quota pace warns every day the pace lasts, also once such
        // days are the usual ones: the projection averages the whole cycle,
        // so it lags days behind a real rise.
        pace = last * cycle.days >= EGRESS_PACE_SHARE * metric.quota;
        const projected = project(metric, list.map(p => ({ at: p.at, value: p.value, coveredDays: p.covered })), cycle);
        const nearQuota = projected / metric.quota >= EGRESS_SPIKE_SHARE;
        if (!pace && !(jump && nearQuota)) return;
      } else if (!jump) return;
      const top = topFiles(options.top?.[metric.key]);
      const topDays = Math.max(1, Math.round(Number(options.top?.days) || 1));
      out.push({
        key: metric.key, label: metric.label, unit: metric.unit, lastDay: last, typicalDay: median,
        ...(jump ? {} : { pace: true, cycleDays: cycle.days }),
        ...(top.length ? { top, ...(topDays > 1 ? { topDays } : {}) } : {}),
      });
    });
    return out;
  }

  // The files behind a day of egress: [{ object: 'bucket/name', hits, bytes }],
  // biggest first, at most TOP_FILES; anything malformed is dropped.
  const TOP_FILES = 5;
  function topFiles(list) {
    return (Array.isArray(list) ? list : [])
      .map(f => ({ object: String(f?.object || '').slice(0, 200), hits: Math.max(0, Math.round(Number(f?.hits) || 0)), bytes: Math.max(0, Number(f?.bytes) || 0) }))
      .filter(f => f.object && f.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, TOP_FILES);
  }
  // "frameup-links/2026/12/a.jpeg (24,180 downloads, 1.2 GB), ..."
  function topFilesText(list, count = 3) {
    return topFiles(list).slice(0, count).map(f => `${f.object} (${f.hits.toLocaleString('en-US')} ${f.hits === 1 ? 'download' : 'downloads'}, ${fmtValue('bytes', f.bytes)})`).join(', ');
  }
  // One spike in words, for the banner and the Slack alert. When the files
  // behind it are known, say so: a send explains itself. Files read over
  // several days say so, as their bytes cover all of those days.
  function spikeText(sp, count = 3) {
    const grew = `${sp.label} grew ${fmtValue(sp.unit, sp.lastDay)} in a day (usually ${fmtValue(sp.unit, sp.typicalDay)})`;
    const quota = BY_KEY[sp.key]?.quota;
    const days = Number(sp.cycleDays) || 0;
    const pace = sp.pace && quota && days ? `, a pace of ${fmtValue(sp.unit, sp.lastDay * days)} this cycle (quota ${fmtValue(sp.unit, quota)})` : '';
    const files = topFilesText(sp.top, count);
    const over = sp.topDays > 1 ? `; over the ${sp.topDays} days of logs read, mostly ` : ', mostly ';
    return `${grew}${pace}${files ? over + files : ''}`;
  }

  // ── Formatting ───────────────────────────────────────────────────────────
  function fmtValue(unit, value) {
    const n = Number(value) || 0;
    if (unit === 'bytes') {
      const gb = n / GB;
      if (gb >= 100) return `${Math.round(gb)} GB`;
      if (gb >= 1) return `${gb.toFixed(1)} GB`;
      return `${Math.round(n / 1e6)} MB`;
    }
    if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
    if (n >= 10000) return `${Math.round(n / 1000)}k`;
    return Math.round(n).toLocaleString('en-US');
  }
  const pct = share => `${Math.round((Number(share) || 0) * 100)}%`;
  const usd = n => `$${(Number(n) || 0).toFixed(2)}`;
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const dateText = iso => {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
  };
  const TONE_WORD = { good: 'On track', warn: 'Watch', bad: 'Act now', neutral: 'No data' };

  // ── Card markup ──────────────────────────────────────────────────────────
  function bannerMarkup(summary) {
    if (!summary) return '<p class="supa-banner is-neutral"><span class="es-skeleton supa-skel-line"></span></p>';
    if (summary.alerts.length) {
      const names = summary.alerts.map(a => `${a.label} (${pct(a.projectedShare)})`).join(', ');
      const cost = summary.overageUsd > 0 ? ` Estimated overage: ${usd(summary.overageUsd)}.` : '';
      return `<p class="supa-banner is-bad" role="alert"><strong>Projected over 90% of quota:</strong> ${esc(names)}.${esc(cost)}</p>`;
    }
    if (summary.spikes?.length) {
      const names = summary.spikes.map(sp => spikeText(sp)).join('; ');
      const title = summary.spikes.every(sp => sp.pace) ? 'At quota pace' : 'Sudden jump';
      return `<p class="supa-banner is-warn" role="status"><strong>${title}:</strong> ${esc(names)}.</p>`;
    }
    if (summary.worst === 'warn') return '<p class="supa-banner is-warn" role="status"><strong>Watch:</strong> at least one metric is projected past 70% of its quota.</p>';
    if (summary.worst === 'good') return '<p class="supa-banner is-good" role="status"><strong>On track:</strong> every tracked metric is projected under 70% of its quota.</p>';
    return '<p class="supa-banner is-neutral" role="status">No figures for this cycle yet.</p>';
  }

  const NEEDS_TOKEN = ['egress', 'cached_egress'];
  function rowMarkup(m, { configured = true } = {}) {
    if (!m.hasData) {
      const needsToken = !configured && NEEDS_TOKEN.includes(m.key);
      return `<li class="supa-row is-empty">
        <span class="supa-label"><span class="supa-name">${esc(m.label)}</span><span class="supa-meta">Quota ${esc(fmtValue(m.unit, m.quota))}</span></span>
        <span class="supa-track" aria-hidden="true"></span>
        <span class="supa-figures"><span class="supa-value">${needsToken ? 'Not configured' : 'Not tracked yet'}</span><span class="supa-meta">${needsToken ? 'Add SUPABASE_MGMT_TOKEN in Vercel, steps below' : 'Add it from Supabase usage'}</span></span>
      </li>`;
    }
    const now = Math.min(100, m.share * 100);
    const proj = Math.min(100, m.projectedShare * 100);
    const meta = [`${SOURCE_LABEL[m.source] || 'Snapshot'}, ${dateText(m.asOf)}`, m.coveredDays ? `${Math.round(m.coveredDays)} ${Math.round(m.coveredDays) === 1 ? 'day' : 'days'} of logs` : '', m.estimate && m.source !== 'logs' ? 'estimate' : ''].filter(Boolean).join(' · ');
    return `<li class="supa-row is-${m.tone}">
      <span class="supa-label"><span class="supa-name">${esc(m.label)}</span><span class="supa-meta" title="${esc(meta)}">${esc(meta)}</span></span>
      <span class="supa-track" role="meter" aria-label="${esc(m.label)}: ${esc(pct(m.share))} of quota used, ${esc(pct(m.projectedShare))} projected" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(now)}">
        <span class="supa-fill-proj" style="width:${proj.toFixed(1)}%"></span><span class="supa-fill" style="width:${now.toFixed(1)}%"></span>
        <span class="supa-tick is-amber" style="left:${AMBER * 100}%"></span><span class="supa-tick is-red" style="left:${RED * 100}%"></span>
      </span>
      <span class="supa-figures">
        <span class="supa-value">${esc(fmtValue(m.unit, m.value))} <span class="supa-of">of ${esc(fmtValue(m.unit, m.quota))}</span></span>
        <span class="supa-meta"><span class="dov-pill is-${m.tone}">${esc(TONE_WORD[m.tone])}</span> Projected ${esc(fmtValue(m.unit, m.projected))} (${esc(pct(m.projectedShare))})${m.overageUsd > 0 ? ` · about ${esc(usd(m.overageUsd))} over` : ''}</span>
      </span>
    </li>`;
  }

  function setupMarkup(data) {
    if (!data) return '<details class="supa-setup"><summary>How these figures are collected</summary><p class="supa-meta">Loading…</p></details>';
    const s = data.setup || {};
    const notes = [];
    if (!data.configured) {
      notes.push(`<li><strong>Not configured: egress estimate and disk use.</strong> Add <code>SUPABASE_MGMT_TOKEN</code> in Vercel (the frameup project, Production): a scoped personal access token for this project only, with <em>Logs</em> and <em>Disk config</em> set to Read only. Then egress is estimated each day from the edge logs (Storage downloads × file size) and disk use comes from the Management API. Until then the database size comes from Postgres.</li>`);
    } else {
      notes.push('<li><strong>Egress</strong> is estimated each day from the edge logs: Storage downloads × file size, split by CDN cache hits (cached egress). Partial downloads and resized images count at the full file size, so it can read a little high. It leaves out database, Auth and Realtime traffic, so check Supabase usage now and then and add the real totals below.</li>');
    }
    if (Number(s.logsTruncated) > 0) { const n = Math.round(Number(s.logsTruncated)); notes.push(`<li><strong>Egress may read low:</strong> on ${n} ${n === 1 ? 'day' : 'days'} of the last read the edge logs held more files than one read returns (5,000), so the least downloaded were left out.</li>`); }
    if (s.serviceKey === false) notes.push('<li><strong>Storage, database size and sign-ins:</strong> <code>SUPABASE_SERVICE_ROLE_KEY</code> isn’t set on the server, so these can’t be read.</li>');
    if (s.table === false) notes.push('<li><strong>Daily snapshots:</strong> they start once the migration <code>20261130190000_frameup_supabase_usage.sql</code> runs. Until then figures are read live, at most every 15 minutes.</li>');
    if (s.stats === false && s.serviceKey !== false) notes.push('<li><strong>Postgres figures:</strong> the same migration adds the function that reads them.</li>');
    notes.push('<li><strong>Billing totals</strong> (egress, Realtime, Edge Functions) aren’t in Supabase’s public API, and Supabase sends no early-warning emails. Copy them from Supabase → Organization → Usage with “Add figures” below; the newest figure for each metric is used.</li>');
    return `<details class="supa-setup"><summary>How these figures are collected</summary><ul>${notes.join('')}</ul></details>`;
  }

  const MANUAL_FIELDS = ['egress', 'cached_egress', 'realtime_peak', 'realtime_messages', 'edge_invocations', 'mau', 'storage'];
  function formMarkup(data) {
    const summary = '<summary>Add figures from Supabase usage</summary>';
    if (!data) return `<details class="supa-manual">${summary}<p class="supa-meta">Loading…</p></details>`;
    if (data.setup?.table === false) return `<details class="supa-manual">${summary}<p class="supa-meta">Figures can be saved once the Supabase usage migration runs.</p></details>`;
    const fields = MANUAL_FIELDS.map(key => {
      const m = BY_KEY[key];
      const unit = m.unit === 'bytes' ? 'GB' : 'count';
      return `<label class="supa-field"><span>${esc(m.label)} <span class="supa-meta">(${unit})</span></span><input class="es-input" type="number" min="0" step="any" inputmode="decimal" name="${key}" autocomplete="off"></label>`;
    }).join('');
    return `<details class="supa-manual">${summary}
      <form class="supa-form" data-supa-form novalidate>
        <p class="supa-meta">Open Supabase → Organization → Usage, this billing cycle, and type the totals so far. Leave a box empty to skip it.</p>
        <div class="supa-fields">${fields}</div>
        <div class="supa-form-actions"><button class="es-btn es-btn--secondary es-btn--sm" type="submit">Save figures</button><span class="supa-meta" data-supa-form-status role="status" aria-live="polite"></span></div>
      </form></details>`;
  }

  function cardMarkup(data) {
    if (!data) {
      // The same frame as the loaded card (labels, quotas, cycle line,
      // legend, actions), figures held by invisible text: no jump on load.
      const rows = METRICS.map(m => `<li class="supa-row is-skel">
        <span class="supa-label"><span class="supa-name">${esc(m.label)}</span><span class="supa-meta">Quota ${esc(fmtValue(m.unit, m.quota))}</span></span>
        <span class="supa-track" aria-hidden="true"></span>
        <span class="supa-figures supa-ghost" aria-hidden="true"><span class="supa-value">000 GB of 000 GB</span><span class="supa-meta"><span class="dov-pill is-neutral">On track</span> Projected 000 GB (000%)</span></span>
      </li>`).join('');
      return `<div class="supa-card" aria-busy="true">${bannerMarkup(null)}${cycleLine(cycleFor())}<ul class="supa-rows">${rows}</ul>${legend('00 Nov', true)}${actions(true)}${formMarkup(null)}${setupMarkup(null)}</div>`;
    }
    if (data.error) {
      return `<div class="supa-card"><div class="dov-error" role="alert"><p>${esc(data.error)}</p><button class="es-btn es-btn--sm" type="button" data-supa-retry>Try again</button></div></div>`;
    }
    const summary = data.summary;
    return `<div class="supa-card" aria-busy="false">
      ${bannerMarkup(summary)}
      ${cycleLine(summary.cycle)}
      <ul class="supa-rows">${summary.metrics.map(m => rowMarkup(m, { configured: data.configured !== false })).join('')}</ul>
      ${legend(data.checkedAt ? dateText(data.checkedAt) : '')}
      ${actions(false)}
      ${formMarkup(data)}
      ${setupMarkup(data)}
    </div>`;
  }

  function cycleLine(c) {
    return `<p class="supa-cycle supa-meta">Day ${c.dayNumber} of ${c.days} · cycle ${esc(dateText(c.startIso))} to ${esc(dateText(c.endIso))}${c.early || c.elapsedDays < 3 ? ' · early in the cycle, so projections are rough' : ''}</p>`;
  }
  function legend(checked, ghost = false) {
    const last = checked ? ` Last read ${esc(checked)}.` : '';
    return `<p class="supa-meta supa-legend">Solid bar: used so far. Light bar: projected by the cycle end, in a straight line from the days so far. Marks at 70% (amber) and 90% (red). Prices from supabase.com/pricing.${ghost ? `<span class="supa-ghost">${last}</span>` : last}</p>`;
  }
  function actions(disabled) {
    return `<div class="supa-actions"><button class="es-btn es-btn--tertiary es-btn--sm" type="button" data-supa-refresh${disabled ? ' disabled' : ''}>Read again now</button></div>`;
  }

  // ── Page ─────────────────────────────────────────────────────────────────
  let state = null;
  let mountedEl = null;
  let busy = false;

  function emit() {
    try { root.dispatchEvent?.(new root.CustomEvent('frameup:supa-usage', { detail: state })); } catch (error) { /* optional */ }
  }

  function paint() {
    if (!mountedEl) return;
    const openManual = mountedEl.querySelector('.supa-manual')?.open;
    const openSetup = mountedEl.querySelector('.supa-setup')?.open;
    mountedEl.innerHTML = cardMarkup(state);
    if (openManual) { const d = mountedEl.querySelector('.supa-manual'); if (d) d.open = true; }
    if (openSetup) { const d = mountedEl.querySelector('.supa-setup'); if (d) d.open = true; }
  }

  async function call(method, body) {
    const fetcher = root.ESAuth?.fetchWithAuth;
    if (!fetcher) throw new Error('Sign-in isn’t ready.');
    const response = await fetcher('/api/supabase-usage', method === 'GET' ? {} : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok || !data.summary?.cycle || !Array.isArray(data.summary.metrics)) throw Object.assign(new Error(data?.error || 'Supabase usage couldn’t load right now.'), { status: response.status });
    return data;
  }

  async function load(method = 'GET', body) {
    if (busy) return;
    busy = true;
    try {
      state = await call(method, body);
    } catch (error) {
      if (method === 'GET' || !state || state.error) state = { error: error.message || 'Supabase usage couldn’t load right now.' };
      else throw error;
    } finally {
      busy = false;
    }
    paint();
    emit();
  }

  function parseManual(form) {
    const values = {};
    MANUAL_FIELDS.forEach(key => {
      const raw = String(form.elements[key]?.value || '').trim();
      if (!raw) return;
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0) values[key] = BY_KEY[key].unit === 'bytes' ? n * GB : n;
    });
    return values;
  }

  function mount(el) {
    if (!el || el.dataset.supaMounted) return;
    el.dataset.supaMounted = '1';
    mountedEl = el;
    paint();
    el.addEventListener('click', event => {
      if (event.target.closest('[data-supa-retry]')) load('GET');
      if (event.target.closest('[data-supa-refresh]')) load('POST', { action: 'refresh' }).catch(() => {});
    });
    el.addEventListener('submit', async event => {
      const form = event.target.closest('[data-supa-form]');
      if (!form) return;
      event.preventDefault();
      const status = form.querySelector('[data-supa-form-status]');
      const values = parseManual(form);
      if (!Object.keys(values).length) { if (status) status.textContent = 'Type at least one figure.'; return; }
      if (status) status.textContent = 'Saving…';
      try {
        await load('POST', { action: 'record', values });
      } catch (error) {
        const again = mountedEl.querySelector('[data-supa-form-status]');
        if (again) again.textContent = error.message || 'Couldn’t save the figures.';
      }
    });
    load('GET');
  }

  if (root.document && root.addEventListener) {
    root.addEventListener('es:auth-ready', () => {
      const el = root.document.getElementById('dov-supa');
      if (el) mount(el);
    });
  }

  return Object.freeze({
    METRICS, BY_KEY, AMBER, RED, GB, CYCLE_ANCHOR_DAY,
    SPIKE_FACTOR, SPIKE_MIN_DAYS, EGRESS_SPIKE_SHARE, EGRESS_PACE_SHARE, TOP_FILES,
    cycleFor, project, toneFor, overageUsd, summarize, spikes, topFiles, topFilesText, spikeText,
    fmtValue, cardMarkup, bannerMarkup, parseManual, mount,
    state: () => state,
  });
}));
