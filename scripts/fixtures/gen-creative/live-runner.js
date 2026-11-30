/* Creative eval metrics + live runner (GATE lane, 2026-11-30).
 *
 * One file, two uses:
 *  1. Node: scripts/check-generate-creative-eval.mjs requires it for measure() / checks(),
 *     so the mocked CI eval and the live run grade a reply the same way.
 *  2. Browser (live, costs AI money: ~$0.10-0.20 a brief for the director and photo
 *     checks; never run in CI): open FrameUp Generate signed in, paste this whole file
 *     into the DevTools console, then
 *        const briefs = (await (await fetch('<briefs.json contents or URL>')).json()).briefs;
 *        // or paste the "briefs" array from scripts/fixtures/gen-creative/briefs.json
 *        const out = await genCreativeLive(briefs, { count: 4 });
 *        copy(JSON.stringify(out, null, 2));   // to save it as a baseline
 *     Each brief is one POST /api/es-generate { mode: 'creative', brief, count: 4, fresh: true }
 *     through window.ESAuth.fetchWithAuth (the page session). The judge is not run live
 *     (it needs the page's renders); judgeMin is reported "pending" in the live table.
 *
 * Reply fields read: assets.photos, read.people, read.teams, directions[].archetype /
 * headline / tone / photo / cutout / candidates[0].layers, and (when the SET lane adds
 * them) directions[].shown / dropped or reply.dropped / reply.gate.
 */
(function (root) {
  'use strict';
  const TIER12 = new Set(['stat-stack', 'record-alert', 'stat-column', 'cover-boxes', 'frame-break', 'name-stack', 'team-post', 'quote-boxes', 'quote-card', 'quote-duo', 'bar-race', 'ranked-table', 'headshot-grid',
    'scoreboard', 'split-panel', 'light-stat', 'editorial-feature', 'hero-number', 'magazine-cover', 'stat-sheet', 'pill-stack', 'lower-third', 'duotone-hero', 'versus-split', 'split-versus', 'stat-bars', 'post-card']);
  const STOP = new Set('a an the and or of in on at to for with from by as up his her their its is are was were be after over into past than that this'.split(' '));
  const DIVISION = /^(?:(?:afc|nfc|al|nl)\s+)?(?:north|south|east|west|central)$|^(?:atlantic|pacific|central|southeast|southwest|northwest|metropolitan|big ten|big 12|sec|acc|pac-12|afc|nfc|american league|national league)$/i;

  const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const norm = s => fold(s).toLowerCase().replace(/['’]s\b/g, '').replace(/[^a-z0-9\s-]/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  const words = s => norm(s).split(' ').filter(Boolean);
  const namesOf = subject => [subject.name, ...(subject.aliases || [])].filter(Boolean);

  // A person string ("Steph Curry", "Stephen Curry", "LeBron James") is one of the subject's names.
  function isSubject(person, subjects) {
    const p = norm(person);
    if (!p) return false;
    return subjects.some(s => namesOf(s).some(n => {
      const a = norm(n);
      if (a === p) return true;
      const pw = p.split(' ');
      const aw = a.split(' ');
      // Same surname and a first name that is one of the aliases' first words.
      return pw.length >= 2 && aw.length >= 2 && pw[pw.length - 1] === aw[aw.length - 1]
        && namesOf(s).some(m => norm(m).split(' ')[0] === pw[0]);
    }));
  }

  const layersOf = d => (d && d.candidates && d.candidates[0] && d.candidates[0].layers) || null;
  // What the design draws: a real photo (not vector art, not faded), a cut-out or a knockout.
  function drawsImage(d) {
    const layers = layersOf(d);
    if (!layers) return Boolean(d.photo || d.cutout);
    return layers.some(l => (l.type === 'photo' && l.role !== 'art' && !String(l.src || '').startsWith('proc:') && ((l.fx && l.fx.opacity != null) ? l.fx.opacity : 1) >= 0.45)
      || (l.type === 'cutout' && l.src) || Boolean(l.knockout && l.knockout.src));
  }
  function showsSubject(d, kase) {
    if (!drawsImage(d)) return false;
    if (kase.kind === 'team') return true;
    const who = (d.photo && d.photo.person) || (d.cutout && d.cutout.person) || '';
    return isSubject(who, kase.subjects) || (!d.photo && Boolean(d.cutout));
  }
  function nearSame(a, b) {
    const x = norm(a); const y = norm(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const A = new Set(x.split(' ')); const B = new Set(y.split(' '));
    const inter = [...A].filter(w => B.has(w)).length;
    return inter / new Set([...A, ...B]).size >= 0.8;
  }
  const briefLines = brief => String(brief || '').split(/\n+/).map(l => l.replace(/^\s*(?:headline|story|context)\s*:\s*/i, '').trim()).filter(Boolean)
    .flatMap(l => [l, ...l.split(/(?<=[.!?])\s+/)]).map(norm).filter(Boolean);

  // Per-design headline problems (coordinator 2026-11-30, from the live baseline).
  function headlineProblems(d, i, list, kase, reply) {
    const out = [];
    const h = norm(d.headline);
    if (!h) return ['empty'];
    const hw = h.split(' ');
    const entities = new Set([
      ...kase.subjects.flatMap(namesOf), ...(kase.teams || []),
      ...((reply.read && reply.read.people) || []), ...(((reply.read && reply.read.teams) || []).map(t => t.name || t)),
    ].flatMap(words));
    if (hw.length <= 3 && hw.every(w => entities.has(w))) out.push('bare-entity');
    const lines = briefLines(kase.brief);
    const explicit = kase.explicitHeadline && norm(kase.explicitHeadline) === h;
    if (!explicit && hw.length >= 4 && lines.some(l => l === h)) out.push('raw-brief');
    else if (!explicit && hw.length >= 2 && lines.some(l => l !== h && l.startsWith(`${h} `)) && (hw.length <= 3 || STOP.has(hw[hw.length - 1]) || /^(?:puts|drops|scores|hits|passes|gives|provides|details)$/.test(hw[hw.length - 1]))) out.push('truncated-brief');
    if (list.slice(0, i).some(o => norm(o.headline) === h)) out.push('repeated');
    return out;
  }
  function peopleProblems(kase, reply) {
    const people = (reply.read && reply.read.people) || [];
    const out = [];
    const teamWords = new Set((kase.teams || []).flatMap(words));
    people.forEach(p => {
      const w = words(p);
      if (DIVISION.test(norm(p)) || DIVISION.test(w.slice(-2).join(' ')) && w.length <= 2) out.push(`division as a person: ${p}`);
      else if (w.length && w.every(x => teamWords.has(x))) out.push(`team as a person: ${p}`);
      else if (w.length >= 2 && teamWords.has(w[0])) out.push(`team-prefixed name: ${p}`);
      else if (w.length === 1) out.push(`unresolved one-word name: ${p}`);
    });
    if (kase.kind !== 'team') kase.subjects.forEach(s => { if (!people.some(p => isSubject(p, [s]))) out.push(`subject not read: ${s.name}`); });
    return out;
  }
  // The judge's best-candidate total per design (the composer's weighted 1-5).
  function judgeTotals(judge) {
    const out = {};
    ((judge && judge.directions) || []).forEach(v => {
      const totals = Object.values(v.scores || {}).map(s => Number(s.total) || 0);
      const best = v.best && v.scores && v.scores[v.best] ? Number(v.scores[v.best].total) || 0 : Math.max(0, ...totals);
      out[v.id] = best;
    });
    return out;
  }
  // Which designs the person sees: the SET lane's gate state when the reply has one.
  function shownState(reply, judge) {
    const dirs = reply.directions || [];
    const dropped = new Set([...(reply.dropped || []).map(x => x && (x.id || x.direction)).filter(Boolean)]);
    const flagged = dirs.some(d => 'shown' in d || 'gate' in d || d.dropped != null) || ((judge && judge.directions) || []).some(v => 'shown' in v || 'dropped' in v) || Boolean(reply.gate || (judge && judge.gate));
    const hidden = id => dropped.has(id) || dirs.some(d => d.id === id && (d.shown === false || d.dropped === true))
      || ((judge && judge.directions) || []).some(v => v.id === id && (v.shown === false || v.dropped === true));
    return { gated: flagged, shownIds: dirs.map(d => d.id).filter(id => !hidden(id)) };
  }

  function measure(kase, reply, judge) {
    const dirs = reply.directions || [];
    const state = shownState(reply, judge);
    const shown = dirs.filter(d => state.shownIds.includes(d.id));
    const withSubject = shown.filter(d => showsSubject(d, kase)).length;
    const typeOnly = shown.filter(d => !drawsImage(d)).length;
    const duplicates = [];
    shown.forEach((d, i) => shown.slice(0, i).forEach(o => { if (o.archetype === d.archetype && nearSame(o.headline, d.headline)) duplicates.push(`${o.id}=${d.id} ${d.archetype} "${d.headline}"`); }));
    const headlines = shown.map((d, i, list) => ({ id: d.id, headline: d.headline, problems: headlineProblems(d, i, list, kase, reply) })).filter(x => x.problems.length);
    const totals = judgeTotals(judge);
    const scored = shown.map(d => totals[d.id]).filter(v => Number.isFinite(v) && v > 0);
    const looks = shown.map(d => d.archetype);
    const esFlags = [];
    if (looks.filter(a => !TIER12.has(a)).length >= 2) esFlags.push(`${looks.filter(a => !TIER12.has(a)).length} tier-3 looks`);
    if (new Set(looks).size < looks.length) esFlags.push('a look repeats');
    const tones = shown.map(d => d.tone).filter(Boolean);
    if (tones.length >= 3 && new Set(tones).size === 1) esFlags.push(`one tone (${tones[0]})`);
    if (kase.kind !== 'team' && kase.subjects.some(s => s.inPool) && typeOnly) esFlags.push(`${typeOnly} type-only with a named star`);
    return {
      id: kase.id, count: dirs.length, asked: Number(reply.budget && reply.budget.count) || Number(kase.count) || 4, note: reply.note || '', directed: !reply.director || ['director', 'sonnet-escalated'].includes(reply.director.source), shown: shown.length,
      poolPhotos: (reply.assets && reply.assets.photos) || 0,
      people: (reply.read && reply.read.people) || [],
      looks, headlines: shown.map(d => d.headline),
      withSubject, photoShare: shown.length ? Number((withSubject / shown.length).toFixed(2)) : 0,
      typeOnly, duplicates, headlineProblems: headlines, peopleProblems: peopleProblems(kase, reply),
      judgeMin: scored.length ? Math.min(...scored) : null, judgeGated: state.gated, judged: Boolean(judge), esFlags,
    };
  }

  // The targets. ok:false + pending:true = reported, not blocking (needs another lane first).
  function checks(kase, m) {
    const inPool = kase.subjects.some(s => s.inPool);
    const min = kase.photoShareMin != null ? kase.photoShareMin : 0.75;
    const out = [];
    const add = (check, ok, detail, pending = false) => out.push({ check, ok: Boolean(ok), pending, detail });
    if (inPool) {
      add('photoShare', m.photoShare >= min, `${m.withSubject}/${m.shown} show ${kase.subjects.map(s => s.name).join(' / ')} (need >= ${min})`);
      add('typeOnly', m.typeOnly <= 1, `${m.typeOnly} type-only (max 1 when photos exist)`);
    }
    // The count the person picked, whenever the pool has the person or the team (a short set only with nothing usable).
    // With the director down (code plan only) a set may be one short, with a note.
    const need = m.directed ? m.asked : Math.max(1, m.asked - 1);
    if (inPool || m.poolPhotos > 0) add('count', m.count >= need && (m.count >= m.asked || Boolean(m.note)), `${m.count} of ${m.asked} designs (need ${need}${m.directed ? '' : ', director down'})${m.note ? ` ("${m.note}")` : ''}`);
    add('duplicates', m.duplicates.length === 0, m.duplicates.length ? m.duplicates.join('; ') : 'none');
    add('headlines', m.headlineProblems.length === 0, m.headlineProblems.length ? m.headlineProblems.map(h => `${h.id} "${h.headline}": ${h.problems.join('+')}`).join('; ') : 'ok');
    add('people', m.peopleProblems.length === 0, m.peopleProblems.length ? m.peopleProblems.join('; ') : 'ok');
    if (!m.judged) add('judgeMin', false, 'not judged (live: needs the page renders)', true);
    else add('judgeMin', m.judgeMin == null || m.judgeMin >= 3.5, `min ${m.judgeMin} among shown${m.judgeGated ? '' : ' (no shown/dropped state in the reply yet: pending the SET lane gate)'}`, !m.judgeGated);
    return out;
  }

  // ─── Live (browser) ──────────────────────────────────────────────────────
  function requestFor(kase, count) { return { mode: 'creative', brief: kase.brief, count, fresh: true, nonce: `gate-${kase.id}-${Date.now()}` }; }
  async function genCreativeLive(list, { count = 4, only = null } = {}) {
    const briefs = (Array.isArray(list) ? list : (list && list.briefs) || []).filter(b => !only || only.includes(b.id));
    if (!root.ESAuth || !root.ESAuth.fetchWithAuth) throw new Error('Sign in to FrameUp first (window.ESAuth.fetchWithAuth is missing).');
    const rows = [];
    for (const kase of briefs) {
      const started = Date.now();
      let reply = null; let error = '';
      try {
        const res = await root.ESAuth.fetchWithAuth('/api/es-generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestFor(kase, count)) });
        reply = await res.json().catch(() => null);
        if (!res.ok) error = `${res.status} ${(reply && reply.error) || ''}`;
      } catch (e) { error = String(e && e.message || e); }
      if (!reply || error) { rows.push({ id: kase.id, error }); console.warn('[gen-creative-live]', kase.id, error); continue; }
      const m = measure(kase, reply, null);
      const c = checks(kase, m);
      rows.push({ ...m, ms: Date.now() - started, costUsd: (reply.meta && reply.meta.costUsd) || (reply.cost && reply.cost.total) || 0, failed: c.filter(x => !x.ok && !x.pending).map(x => x.check), checks: c });
      console.log('[gen-creative-live]', kase.id, rows[rows.length - 1].failed.join(', ') || 'pass');
    }
    console.table(rows.map(r => ({ id: r.id, photos: r.poolPhotos, share: r.photoShare, typeOnly: r.typeOnly, dups: r.duplicates ? r.duplicates.length : '', headlines: r.headlineProblems ? r.headlineProblems.length : '', people: (r.people || []).join(' | '), looks: (r.looks || []).join(','), failed: (r.failed || [r.error]).join(',') })));
    return { at: new Date().toISOString(), count, rows };
  }

  const api = { measure, checks, isSubject, drawsImage, showsSubject, nearSame, headlineProblems, peopleProblems, requestFor, genCreativeLive };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.genCreativeLive = genCreativeLive; root.GenCreativeMetrics = api; }
})(typeof window !== 'undefined' ? window : globalThis);
