/*
 * Generate (Creative look): the quality gate, shared by the vision judge
 * (netlify/functions/_composer.js) and the page (generate-creative.js).
 *
 *   qualityOf(score)  the judge's scores for one design -> { total, board,
 *                     label, tier, weak }. The badge on the card comes from
 *                     here (no more "On-brand" on every design).
 *   secondLookIds     which picks get the one repair / re-score pass.
 *   gate(picks)       which designs are shown: weak designs (weighted under
 *                     3.5, or board 2 or lower) are held back after their one
 *                     repair pass; when every design is weak, the best few are
 *                     shown, labelled as below the bar.
 *
 * No AI, no network. Browser: window.FrameUpGenerateGate. Node: require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FrameUpGenerateGate = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MIN_TOTAL = 3.5;
  const MIN_BOARD = 2; // board <= 2 is weak
  const STRONG = 4;
  // When the whole set is weak, how many of the best are still shown.
  const KEEP_WHEN_ALL_WEAK = 2;
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : null);

  // score: { total, board, ... } (the judge's weighted total and its parts).
  // source: 'vision' (the AI judge) or anything else (the free quick check,
  // whose 0-5 number is not a design-quality score: never gated).
  function qualityOf(score, source = 'vision') {
    const total = num(score?.total);
    const board = num(score?.board);
    if (source !== 'vision' || total == null || total <= 0) return { total, board, label: '', tier: 'unscored', weak: false };
    const weak = total < MIN_TOTAL || (board != null && board <= MIN_BOARD);
    const tier = weak ? 'below' : total >= STRONG ? 'strong' : 'good';
    return { total, board, label: weak ? 'Below the bar' : tier === 'strong' ? 'Strong' : 'Good', tier, weak };
  }

  // picks: [{ id, quality }] in set order. Returns { shown, below, note }.
  function gate(picks = [], { keep = KEEP_WHEN_ALL_WEAK } = {}) {
    const list = Array.isArray(picks) ? picks : [];
    const good = list.filter(p => !p?.quality?.weak);
    const weak = list.filter(p => p?.quality?.weak);
    if (!weak.length) return { shown: list, below: [], note: '' };
    if (good.length) {
      return { shown: good, below: weak, note: `${good.length} design${good.length === 1 ? '' : 's'} passed the art director's bar; ${weak.length} below it ${weak.length === 1 ? 'is' : 'are'} tucked away.` };
    }
    const best = [...weak].sort((a, b) => (num(b.quality?.total) || 0) - (num(a.quality?.total) || 0)).slice(0, Math.max(1, keep));
    return { shown: list.filter(p => best.includes(p)), below: weak.filter(p => !best.includes(p)), note: `None of these reached the art director's bar (3.5 of 5). The best ${best.length === 1 ? 'one is' : `${best.length} are`} shown so you can start from ${best.length === 1 ? 'it' : 'them'}.`, allWeak: true };
  }

  // The one extra pass (the judge's second look): every pick a repair changed,
  // and every weak pick (repaired or not), so a weak design is re-scored once
  // before it is held back. picks: [{ id, applied: [], quality }].
  function secondLookIds(picks = []) {
    return (Array.isArray(picks) ? picks : []).filter(p => (p?.applied || []).length || p?.quality?.weak).map(p => p.id);
  }
  // The second look's verdict replaces the first for that design (its scores
  // are of the repaired design). verdict: { quality, scores, best }.
  function afterSecondLook(pick, verdict) {
    if (!verdict?.quality || verdict.quality.tier === 'unscored') return pick;
    return { ...pick, quality: verdict.quality, rechecked: true };
  }

  // gen-final (2026-12-02): the refill round. Live: 4 asked, 2 passed, 2 were
  // tucked away. When fewer than `want` pass the bar the page judges the
  // plan's reserve (new looks, photo matching headline) ONCE, then:
  //   refillNeed(picks, want)  how many more passing designs are needed;
  //   withRefill(picks, extra, { want, ran, reason })  the final set:
  //     enough pass  -> the passing designs only (first round first), no
  //                     below-the-bar designs shown at all;
  //     still short  -> every passing design, the weak ones tucked away with
  //                     an honest note (what the refill did, or why it did not run);
  //     none pass    -> the best few, labelled (as gate()).
  const passing = list => list.filter(p => !p?.quality?.weak);
  function refillNeed(picks = [], want = 0) {
    return Math.max(0, (Number(want) || 0) - passing(Array.isArray(picks) ? picks : []).length);
  }
  function withRefill(picks = [], extra = [], { want = 0, ran = false, reason = '', keep = KEEP_WHEN_ALL_WEAK } = {}) {
    const first = Array.isArray(picks) ? picks : [];
    const more = Array.isArray(extra) ? extra : [];
    const all = [...first, ...more];
    const good = passing(all);
    const weak = all.filter(p => p?.quality?.weak);
    const n = Number(want) || all.length;
    const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const usedNew = passing(more).length;
    if (good.length >= n) {
      const shown = good.slice(0, n);
      const replaced = shown.filter(p => more.includes(p)).length;
      return { shown, below: [], note: replaced ? `${plural(replaced, 'design', 'designs')} below the art director's bar ${replaced === 1 ? 'was' : 'were'} replaced by ${replaced === 1 ? 'a new look' : 'new looks'}.` : '', refilled: replaced };
    }
    const why = ran ? (usedNew ? ` after one refill round with new looks (${usedNew} added)` : ' after one refill round with new looks') : reason ? ` (no refill: ${reason})` : '';
    if (good.length) {
      if (!weak.length) return { shown: good, below: [], note: ran ? `${plural(good.length, 'design', 'designs')} of ${n} passed the art director's bar${why}.` : '', refilled: usedNew, short: true };
      return { shown: good, below: weak, note: `${good.length} of ${n} passed the art director's bar${why}; ${weak.length} below it ${weak.length === 1 ? 'is' : 'are'} tucked away.`, refilled: usedNew, short: true };
    }
    const base = gate(all, { keep });
    return { ...base, note: `None of these reached the art director's bar (3.5 of 5)${why}. The best ${base.shown.length === 1 ? 'one is' : `${base.shown.length} are`} shown so you can start from ${base.shown.length === 1 ? 'it' : 'them'}.`, refilled: 0, short: true };
  }

  // gen-angles (2026-12-02): two headlines that tell the same angle in other
  // words (live: "...RANT MAKES SERENA LOOK TAME" / "...SERENA'S LOOK MILD").
  // Mirrors _composer.js sameAngle on the words (the page has no angle labels
  // for passing designs): one holds the other, 70% of the words shared, or the
  // content words mostly shared (3+ and all but one, or 4+ and 60% of the shorter line).
  const STOP = new Set('a an the and or but of in on at to for with from by as is are was were be been it its his her their this that these those into over after before about than then them they he she we you our your up out off all just so very also'.split(' '));
  const squash = t => String(t || '').toLowerCase().replace(/[^a-z0-9$%]+/g, ' ').trim();
  const tokens = t => [...new Set(squash(t).split(' ').filter(w => w.length > 1 && !STOP.has(w)))];
  function sameLine(a, b) {
    const x = squash(a);
    const y = squash(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const [short, long] = x.length <= y.length ? [x, y] : [y, x];
    if (short.split(' ').length >= 3 && ` ${long} `.includes(` ${short} `)) return true;
    const A = tokens(a);
    const B = new Set(tokens(b));
    const both = A.filter(w => B.has(w)).length;
    if (both / Math.max(1, new Set([...A, ...B]).size) >= 0.7) return true;
    const min = Math.min(A.length, B.size);
    return A.length >= 3 && B.size >= 3 && both >= 3 && (both >= min - 1 || (both >= 4 && both / min >= 0.6));
  }

  return { MIN_TOTAL, MIN_BOARD, STRONG, KEEP_WHEN_ALL_WEAK, qualityOf, gate, secondLookIds, afterSecondLook, refillNeed, withRefill, sameLine };
}));
