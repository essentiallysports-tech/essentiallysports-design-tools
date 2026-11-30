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

  return { MIN_TOTAL, MIN_BOARD, STRONG, KEEP_WHEN_ALL_WEAK, qualityOf, gate, secondLookIds, afterSecondLook };
}));
