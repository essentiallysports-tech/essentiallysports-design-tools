// FrameUp player headshots, browser side (editor photo picker, templates).
//
//   FrameUpHeadshots.search(name, { team, league })  -> { ok, results: [{ name, team, url, thumbUrl, credit, teamColors, ... }] }
//   FrameUpHeadshots.backdrop(teamColors)            -> { inner, outer } the team-colour gradient stops
//   FrameUpHeadshots.composite(img, teamColors, { width, height })  -> canvas: the cut-out on its team colour
//   FrameUpHeadshots.toPhoto(result, { width, height }) -> Promise<HTMLImageElement> ready for a photo slot
//   FrameUpHeadshots.creditLine(result)              -> 'Headshot: ESPN'
//
// Headshots come from /api/headshots (ESPN's public CDN first; NHL / MLB alternates). ESPN's PNGs
// are transparent cut-outs, so they are never dropped straight into a slot: they are placed on a
// team-colour gradient first (the team's primary colour, a darker edge; a near-white primary uses
// the secondary). The ESPN / MLB CDNs send CORS *, so the canvas stays exportable.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FrameUpHeadshots = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const ENDPOINT = '/api/headshots';
  const FALLBACK = '#1A1A2E'; // no team colour known: a neutral ES navy
  const cache = new Map();

  function hex(value) {
    const v = String(value || '').trim().replace(/^#/, '');
    return /^[0-9a-f]{6}$/i.test(v) ? `#${v.toUpperCase()}` : '';
  }
  function rgb(h) {
    const v = hex(h).slice(1);
    return [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16));
  }
  function lum(h) {
    const [r, g, b] = rgb(h).map(c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function mix(a, b, t) {
    const x = rgb(a);
    const y = rgb(b);
    return `#${x.map((c, i) => Math.round(c + (y[i] - c) * t).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  }

  // The tile colour: the team's primary, unless it is near white / near black (then the secondary).
  function backdrop(teamColors) {
    const list = (Array.isArray(teamColors) ? teamColors : []).map(hex).filter(Boolean);
    let base = list.find(c => lum(c) < 0.75 && lum(c) > 0.008) || list.find(c => lum(c) < 0.75) || FALLBACK;
    if (lum(base) < 0.008) base = mix(base, '#FFFFFF', 0.12);
    return { base, inner: mix(base, '#FFFFFF', 0.18), outer: mix(base, '#000000', 0.45) };
  }

  function creditLine(result) {
    return String(result?.credit || (result?.source ? `Headshot: ${String(result.source).toUpperCase()}` : '')).slice(0, 60);
  }

  async function authFetch(url) {
    const auth = root && root.ESAuth;
    if (auth && typeof auth.fetchWithAuth === 'function') return auth.fetchWithAuth(url);
    return fetch(url, { credentials: 'same-origin' });
  }

  async function search(name, { team = '', league = '' } = {}) {
    const q = String(name || '').trim().slice(0, 120);
    if (!q) return { ok: false, reason: 'bad-query', error: 'Type a player name.', results: [] };
    const params = new URLSearchParams({ name: q });
    if (team) params.set('team', String(team).slice(0, 80));
    if (league) params.set('league', String(league).slice(0, 40));
    const key = params.toString();
    if (cache.has(key)) return cache.get(key);
    let data = {};
    try {
      const response = await authFetch(`${ENDPOINT}?${key}`);
      data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        return { ok: false, reason: data.reason || 'error', error: data.error || 'No headshot found.', results: [] };
      }
    } catch (error) {
      return { ok: false, reason: 'network', error: 'Headshots could not be reached.', results: [] };
    }
    const results = [data.best, ...(data.alternates || [])].filter(r => r && r.url);
    const out = { ok: true, source: data.source, results };
    cache.set(key, out);
    if (cache.size > 80) cache.delete(cache.keys().next().value);
    return out;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      if (/^https?:\/\//i.test(src)) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('The headshot could not be loaded.'));
      img.src = src;
    });
  }

  // The cut-out bottom-anchored on a team-colour radial gradient, with head room.
  function composite(img, teamColors, { width = 1080, height = 1080, doc = root && root.document } = {}) {
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const { inner, outer } = backdrop(teamColors);
    const g = ctx.createRadialGradient(width / 2, height * 0.42, 0, width / 2, height * 0.42, Math.max(width, height) * 0.75);
    g.addColorStop(0, inner);
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (iw && ih) {
      // Fit the width, but in tall frames fill ~70% of the height (shoulders may crop at the sides).
      const fit = Math.min((width * 0.96) / iw, (height * 0.9) / ih);
      const scale = Math.min(Math.max(fit, (height * 0.7) / ih), (width * 1.4) / iw);
      const w = iw * scale;
      const h = ih * scale;
      ctx.drawImage(img, (width - w) / 2, height - h, w, h);
    }
    return canvas;
  }

  async function toPhoto(result, size = {}) {
    const img = await loadImage(result.url);
    const canvas = composite(img, result.teamColors, size);
    const photo = await loadImage(canvas.toDataURL('image/jpeg', 0.92));
    photo.dataset.headshotCredit = creditLine(result);
    return photo;
  }

  return { search, backdrop, composite, toPhoto, creditLine, loadImage, _test: { lum, mix, hex, cache } };
});
