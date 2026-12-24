// FrameUp Newsletter: "Cut out + ES black & white" for a photo slot (NFL
// Scorecard). One AI call per photo (/api/fi-restyle op 'cutout', a GPT image
// edit with a see-through background, logged and capped like every AI call),
// then the Hero FI pipeline in fi-render.js on the ORIGINAL photo: the AI
// image is only a guide for the cut-out and for which colours stay (kit),
// every pixel shown comes from the licensed photo (faces are never redrawn).
// The result is a see-through PNG of the slot's size; the template's
// fit: 'auto' draws it 1:1.
//
//   FrameUpNlCutout.make({ img, slot: { width, height, cover }, upload, onStatus })
//     img     the photo in the slot (an <img>, ES Image Pool or an upload)
//     cover   the card over the slot ({ x, y, w, h }, slot px), optional: the
//             people are centred on it, and a second person mostly behind it
//             is dropped
//     upload  null for ES Image Pool photos, else { credit, rightsConfirmed }
//   -> { img, url, costUsd, cached, model, notes }   throws Error (.reason)
//
// Results are kept per photo in this browser (memory + IndexedDB, shared with
// Hero FI's store), so the same photo is never paid for twice.
(function () {
  'use strict';
  const PROMPT_VERSION = 'nl-cutout-2';
  const MAX_SIDE = 1600;
  const FI_RENDER_SRC = 'fi-render.js?v=20261224-nlcut4';
  const REPLY_TIMEOUT_MS = 70000;
  // Uploads with a long side under SEND_MIN_SIDE go to the AI at SEND_SIDE.
  const SEND_MIN_SIDE = 1200;
  const SEND_SIDE = 1600;
  // Line-up score the cut-out trusts (fi-render.js prepareSubject minScore).
  const MIN_SCORE = 0.75;

  let fiReady = null;
  function loadFiRender() {
    if (window.FrameUpFI) return Promise.resolve(window.FrameUpFI);
    if (!fiReady) {
      fiReady = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = FI_RENDER_SRC;
        script.onload = () => (window.FrameUpFI ? resolve(window.FrameUpFI) : reject(new Error('The cut-out tools did not load.')));
        script.onerror = () => { fiReady = null; reject(new Error('The cut-out tools did not load. Check your connection.')); };
        document.head.appendChild(script);
      });
    }
    return fiReady;
  }

  // The licensed ES photo behind an ES Image Pool pick: the proxy link
  // (/api/es-image-search?image=<url>) or the ES link itself. '' for uploads.
  const ES_HOSTS = /^(image-cdn|www|www\.staging)\.essentiallysports\.com$/i;
  function esSourceUrl(src) {
    let url;
    try { url = new URL(String(src || ''), location.href); } catch { return ''; }
    if (url.origin === location.origin && url.pathname === '/api/es-image-search') {
      const inner = url.searchParams.get('image') || '';
      try { url = new URL(inner); } catch { return ''; }
    }
    if (url.protocol !== 'https:') return '';
    if (ES_HOSTS.test(url.hostname) || /\.amazonaws\.com$/i.test(url.hostname)) return url.toString();
    return '';
  }

  function pixels(img, maxSide = MAX_SIDE) {
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    const scale = Math.min(1, maxSide / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    return { canvas, image: { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data } };
  }

  function enlarge(canvas, side) {
    const scale = side / Math.max(canvas.width, canvas.height);
    const out = document.createElement('canvas');
    out.width = Math.round(canvas.width * scale);
    out.height = Math.round(canvas.height * scale);
    const ctx = out.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    return out;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('The cut-out could not be opened.'));
      img.src = src;
    });
  }

  // ─── Browser copy of AI guides (memory + IndexedDB "frameup-fi") ────────
  const memory = new Map();
  function idb(mode, fn) {
    return new Promise(resolve => {
      try {
        const open = indexedDB.open('frameup-fi', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('restyles');
        open.onerror = () => resolve(null);
        open.onsuccess = () => {
          try {
            const tx = open.result.transaction('restyles', mode);
            const req = fn(tx.objectStore('restyles'));
            tx.oncomplete = () => resolve(req?.result ?? null);
            tx.onerror = () => resolve(null);
          } catch { resolve(null); }
        };
      } catch { resolve(null); }
    });
  }
  async function cacheGet(key) {
    if (memory.has(key)) return memory.get(key);
    const hit = await idb('readonly', store => store.get(key));
    const url = typeof hit === 'string' ? hit : hit?.url || null;
    if (url) memory.set(key, url);
    return url;
  }
  function cachePut(key, url) {
    memory.set(key, url);
    idb('readwrite', store => store.put({ url, at: Date.now() }, key));
  }
  async function sha256(text) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    } catch { return `${text.length}:${text.slice(-64)}`; }
  }

  function fail(message, reason = 'failed') {
    const error = new Error(message);
    error.reason = reason;
    return error;
  }

  async function askServer(body) {
    const auth = window.ESAuth;
    const send = auth?.fetchWithAuth ? auth.fetchWithAuth.bind(auth) : window.fetch.bind(window);
    let response;
    try {
      response = await send('/api/fi-restyle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw fail('The cut-out took too long. The plain photo is kept; try again in a moment.', 'timeout');
      throw fail(error?.message || 'Could not reach FrameUp. The plain photo is kept.', 'network');
    }
    const data = await response.json().catch(() => ({}));
    if (data?.skipped || (data?.mode === 'free' && !data?.image)) {
      throw fail("AI is paused for now (this week's AI budget), so the cut-out is off. The plain photo is kept.", 'free');
    }
    if (!response.ok || !data?.image) {
      throw fail(data?.error || 'The photo could not be cut out. The plain photo is kept.', data?.reason || (response.status === 401 ? 'auth' : 'failed'));
    }
    return data;
  }

  async function make({ img, slot, upload = null, onStatus = () => {} } = {}) {
    if (!img || !(img.naturalWidth || img.width)) throw fail('Pick a photo first.', 'input');
    const esUrl = esSourceUrl(img.currentSrc || img.src);
    if (!esUrl && !(upload && upload.rightsConfirmed === true && String(upload.credit || '').trim())) {
      throw fail('Add the photo credit and confirm ES holds the rights, then cut it out.', 'rights');
    }
    const [F, photo] = await Promise.all([loadFiRender(), Promise.resolve(pixels(img))]);
    const src = photo.image;
    const aspect = Math.round((src.width / src.height) * 1000) / 1000;
    let dataUrl = '';
    let sendUrl = '';
    if (!esUrl) {
      dataUrl = photo.canvas.toDataURL('image/jpeg', 0.9);
      // A small upload is sent enlarged (long side 1600): asked to draw it
      // much bigger than it is, the model redrew the pose (2026-12-24: a
      // 529 x 854 photo lined up at 0.72 with an arm cut; the same photo
      // sent at 991 x 1600 lined up at 0.89). The saved guide stays keyed by
      // the photo itself.
      sendUrl = Math.max(src.width, src.height) < SEND_MIN_SIDE ? enlarge(photo.canvas, SEND_SIDE).toDataURL('image/jpeg', 0.9) : dataUrl;
    }
    // The server asks the model for a size of the photo's own shape, so the
    // saved guide is per photo and shape. Guides saved before that (key by
    // landscape / portrait / square) are tried first: they cost nothing and
    // are used when they line up.
    const id = esUrl || await sha256(dataUrl);
    const key = `${PROMPT_VERSION}|${id}|a${aspect.toFixed(3)}`;
    const oldKey = `${PROMPT_VERSION}|${id}|${aspect >= 1.2 ? 'l' : aspect <= 0.833 ? 'p' : 's'}`;
    const lineUp = async url => {
      const ai = pixels(await loadImage(url), MAX_SIDE).image;
      await new Promise(resolve => setTimeout(resolve, 0));
      // thin: facemask bars stay whole; wide: a guide the model zoomed or
      // shifted is still found (a guide saved before sizes followed the
      // photo's shape).
      // minScore / mono: see prepareSubject in fi-render.js.
      return { ai, prep: F.prepareSubject({ src, ai, thin: true, wide: true, minScore: MIN_SCORE, mono: true }) };
    };
    let meta = { cached: true, costUsd: 0, model: '' };
    let aiUrl = await cacheGet(key);
    let lined = null;
    if (!aiUrl) {
      const old = await cacheGet(oldKey);
      if (old) {
        onStatus('lining-up');
        const tried = await lineUp(old).catch(() => null);
        if (tried?.prep.alpha) { aiUrl = old; lined = tried; }
      }
    }
    if (!aiUrl) {
      onStatus('running');
      const body = esUrl
        ? { op: 'cutout', imageUrl: esUrl, aspect }
        : { op: 'cutout', imageDataUrl: sendUrl, credit: String(upload.credit).trim().slice(0, 160), rightsConfirmed: true, aspect };
      const reply = await askServer(body);
      aiUrl = reply.image;
      cachePut(key, aiUrl);
      meta = { cached: Boolean(reply.cached), costUsd: Number(reply.costUsd) || 0, model: reply.model || '' };
    }
    onStatus('lining-up');
    if (!lined) lined = await lineUp(aiUrl);
    const { ai, prep } = lined;
    if (!prep.alpha) {
      // Genuine failure: the model redrew the scene (players moved or added),
      // so its outline does not fit any part of the photo. Using it would show
      // background or cut players in half. Try again would get the same saved
      // guide, so the page does not offer it.
      throw fail('The AI could not trace the players in this photo cleanly, so the plain photo is kept. Another photo, ideally a larger one, usually works.', 'align');
    }
    if (prep.keep) F.firmKeep(src, prep.keep, prep.alpha);
    const rendered = F.renderSubject({ src, ai, prepared: prep, mode: 'original', preset: 'es' });
    // Blurred foreground bodies at the photo's edge, specks and small holes.
    const tidy = F.tidyCutout(rendered.img, { src });
    const placed = F.placeCutout(tidy.img, { width: slot.width, height: slot.height, cover: slot.cover || null });
    if (!placed) throw fail('No players were found in this photo, so the plain photo is kept.', 'empty');
    const canvas = document.createElement('canvas');
    canvas.width = slot.width; canvas.height = slot.height;
    canvas.getContext('2d').putImageData(new ImageData(placed.image.data, slot.width, slot.height), 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw fail('The cut-out could not be saved. The plain photo is kept.');
    const url = URL.createObjectURL(blob);
    const out = await loadImage(url);
    const notes = rendered.notes.slice();
    if (prep.mono) notes.push('This photo is black and white, so the players stay black and white (no team colour).');
    if (tidy.soft > 0) notes.push('A blurred player at the edge of the photo was left out.');
    if (placed.dropped) notes.push('A player mostly hidden behind the score card was left out.');
    if (placed.upscale) notes.push('This photo is small for the slot, so the players may look soft. A larger photo looks sharper.');
    if (placed.wide) notes.push('The players fill almost the whole width; this works better with a tighter photo of one to three players.');
    return { img: out, url, ...meta, notes, placed: { box: placed.box, cut: placed.cut, extended: placed.extended, fade: placed.fade, wide: placed.wide, dropped: placed.dropped } };
  }

  window.FrameUpNlCutout = Object.freeze({ PROMPT_VERSION, MIN_SCORE, make, esSourceUrl, loadFiRender });
})();
