// NL Ad Mockups, step 4: the mockup inside a real, recent issue of the
// newsletter from beehiiv (/api/nl-ad-newsletter, read only). The issue's ad
// section is swapped for the mockup and the "In partnership with" logo for
// the partner's logo. Shown in a sandboxed frame (no scripts); saved as an
// image in the browser. No AI, no cost.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const AD = () => window.FrameUpNLAd;
  const EXPORT_WIDTH = 680; // the width beehiiv emails are read at on desktop
  const MAX_CANVAS = 16000;
  const AD_WORDS = /pairing|partner|half ?time|sponsor|presented/i;
  const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  const view = {
    edition: 'lite',
    publication: '',
    issues: null, // for view.publication
    issueId: '',
    slot: '', // 'r:<i>' replace section i, 'b:<i>' add before section i
    logo: '', // data URL
    logoName: '',
    sections: [],
    ready: false,
    started: false,
  };
  const listCache = new Map();
  const htmlCache = new Map();
  const els = {};
  let loadToken = 0;

  // ── Pure helpers (also used by the tests through window.FrameUpNLAdEmail) ──
  function sectionName(img, i) {
    const alt = String(img.getAttribute('alt') || '').trim();
    if (alt) return alt;
    let file = '';
    try { file = decodeURIComponent(new URL(img.getAttribute('src') || '', location.href).pathname.split('/').pop() || ''); } catch { file = ''; }
    const name = file
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/^es-newsletter-/i, '')
      .replace(/-header-option-\d+.*$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+\d+\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    return name ? name.replace(/\b\w/g, c => c.toUpperCase()).replace(/\bOf\b/g, 'of') : `Section ${i + 1}`;
  }
  const dayLabel = iso => {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  };
  const editionLabel = e => (e === 'destination' ? 'Destination' : 'Lite');

  async function token() {
    const auth = window.ESAuth;
    try {
      const client = (await auth?.ensureSupabaseReady?.()) ? auth.getSupabaseClient() : null;
      const session = client ? (await client.auth.getSession()).data?.session : null;
      return session?.access_token || '';
    } catch { return ''; }
  }
  async function api(params) {
    const t = await token();
    const response = await fetch(`/api/nl-ad-newsletter?${new URLSearchParams(params)}`, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.ok) {
      const error = new Error(body.error || 'failed');
      error.status = response.status;
      throw error;
    }
    return body;
  }
  function problem(error) {
    if (error.status === 401 || error.status === 403) return 'Sign in again to load the newsletter.';
    if (error.status === 503) return "Beehiiv isn't connected yet. Ask an admin to add the beehiiv key.";
    if (error.status === 404) return error.message && !/^failed$/.test(error.message) ? error.message : "This newsletter isn't on beehiiv.";
    return "The newsletter didn't load. Try again in a minute.";
  }
  function status(text, tone = '') {
    els.status.textContent = text || '';
    if (tone) els.status.dataset.tone = tone; else delete els.status.dataset.tone;
  }

  // ── Loading ──
  async function loadIssues() {
    const publication = AD().state.publication;
    const mine = ++loadToken;
    view.publication = publication;
    view.issues = null;
    view.ready = false;
    setDownloads();
    els.issue.disabled = true;
    els.slot.disabled = true;
    els.issue.replaceChildren(new Option('Loading…', ''));
    els.slot.replaceChildren();
    status('Loading recent issues from beehiiv…');
    try {
      if (!listCache.has(publication)) listCache.set(publication, api({ publication }).then(b => b.issues || []));
      const issues = await listCache.get(publication).catch(error => { listCache.delete(publication); throw error; });
      if (mine !== loadToken) return;
      view.issues = issues;
      fillIssues();
    } catch (error) {
      if (mine !== loadToken) return;
      els.issue.replaceChildren(new Option('No issues', ''));
      showFrame(false);
      status(problem(error), 'bad');
    }
  }
  function fillIssues() {
    const issues = view.issues || [];
    els.issue.replaceChildren(...issues.map(i => new Option(`${dayLabel(i.date)} · ${editionLabel(i.edition)} · ${i.title}`, i.id)));
    els.issue.disabled = !issues.length;
    els.editionBtns.forEach(b => { const n = issues.filter(i => i.edition === b.dataset.edition).length; b.title = n ? '' : `No ${editionLabel(b.dataset.edition)} issue in the last ${issues.length} issues`; });
    const pick = issues.find(i => i.edition === view.edition);
    if (!issues.length) { status('No recent issues of this newsletter on beehiiv.', 'bad'); showFrame(false); return; }
    if (!pick) status(`No ${editionLabel(view.edition)} issue in the last ${issues.length} issues. Showing the latest issue instead.`, 'warn');
    loadIssue((pick || issues[0]).id);
  }
  async function loadIssue(id) {
    view.issueId = id;
    els.issue.value = id;
    view.ready = false;
    setDownloads();
    const publication = view.publication;
    const mine = ++loadToken;
    const issue = (view.issues || []).find(i => i.id === id);
    if (issue && issue.edition === view.edition) status(`Loading ${issue.title}…`);
    try {
      const key = `${publication}|${id}`;
      if (!htmlCache.has(key)) htmlCache.set(key, api({ publication, issue: id }).then(b => b.html || ''));
      const html = await htmlCache.get(key).catch(error => { htmlCache.delete(key); throw error; });
      if (mine !== loadToken) return;
      view.slot = '';
      await render(html);
    } catch (error) {
      if (mine !== loadToken) return;
      showFrame(false);
      status(problem(error), 'bad');
    }
  }

  // ── The email in the frame ──
  let currentHtml = '';
  function showFrame(on) { els.stage.hidden = !on; }
  function frameDoc() { return els.frame.contentDocument; }
  function writeFrame(html) {
    return new Promise(resolve => {
      const done = () => { els.frame.removeEventListener('load', done); resolve(); };
      els.frame.addEventListener('load', done);
      els.frame.srcdoc = html;
      setTimeout(done, 8000);
    });
  }
  function imagesLoaded(doc, ms = 8000) {
    const imgs = [...doc.images].filter(img => !img.complete);
    return Promise.race([
      Promise.all(imgs.map(img => new Promise(r => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); }))),
      new Promise(r => setTimeout(r, ms)),
    ]);
  }
  function partnerLogo(doc) {
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (/in partnership with/i.test(node.nodeValue || '')) {
        return [...doc.images].find(img => node.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING) || null;
      }
    }
    return null;
  }
  // Section headers: wide, short banner images (beehiiv sections start with one).
  function findSections(doc, logo) {
    return [...doc.images].filter(img => {
      if (img === logo || !img.naturalWidth || !img.naturalHeight) return false;
      return img.naturalWidth / img.naturalHeight >= 4 && img.naturalWidth >= 300 && img.getBoundingClientRect().width >= 100;
    });
  }
  function ancestors(node) { const out = []; for (let n = node; n; n = n.parentNode) out.push(n); return out; }
  // The block that holds header a, as a sibling of the block that holds b.
  function blocks(a, b) {
    const up = ancestors(a);
    let child = b;
    let parent = b.parentNode;
    while (parent && !up.includes(parent)) { child = parent; parent = parent.parentNode; }
    if (!parent) return null;
    const aChild = up[up.indexOf(parent) - 1];
    return { parent, a: aChild, b: child };
  }
  function adBox(doc, likeTag) {
    const img = doc.createElement('img');
    img.className = 'na-email-ad';
    img.alt = 'Partner ad mockup';
    img.style.cssText = 'display:block;width:100%;max-width:640px;height:auto;margin:12px auto;border:0;';
    img.src = AD().canvas().toDataURL('image/png');
    if (likeTag === 'TR') {
      const tr = doc.createElement('tr');
      const td = doc.createElement('td');
      td.setAttribute('colspan', '9');
      td.style.cssText = 'padding:0;';
      td.append(img);
      tr.append(td);
      tr.dataset.naAd = '1';
      return { box: tr, img };
    }
    const div = doc.createElement('div');
    div.dataset.naAd = '1';
    div.append(img);
    return { box: div, img };
  }
  function placeAd(doc) {
    const s = view.sections;
    const m = /^(r|b):(\d+)$/.exec(view.slot);
    if (!m || !s.length) return null;
    const i = Math.min(Number(m[2]), s.length - 1);
    const mode = m[1];
    const header = s[i];
    // A neighbour header gives the level at which sections are siblings.
    const next = s[i + 1];
    const prev = s[i - 1];
    let range = null;
    if (mode === 'r' && next) range = blocks(header, next);
    if (range && range.a !== range.b) {
      const hide = [];
      for (let n = range.a; n && n !== range.b; n = n.nextSibling) hide.push(n);
      const { box, img } = adBox(doc, range.a.tagName);
      range.parent.insertBefore(box, range.a);
      hide.forEach(n => { if (n.nodeType === 1) n.style.setProperty('display', 'none', 'important'); else n.remove?.(); });
      return img;
    }
    const level = prev ? blocks(header, prev) : null;
    const at = level ? level.a : header.closest('tr') || header;
    const { box, img } = adBox(doc, at.tagName);
    at.parentNode.insertBefore(box, at);
    return img;
  }
  function applyLogo(doc) {
    const img = view.logoImg;
    if (!img) return;
    if (!img.dataset.naHeight) img.dataset.naHeight = String(Math.round(img.getBoundingClientRect().height) || 48);
    if (view.logo) {
      img.src = view.logo;
      img.removeAttribute('srcset');
      img.style.setProperty('width', 'auto', 'important');
      img.style.setProperty('max-width', '100%', 'important');
      img.style.setProperty('height', `${img.dataset.naHeight}px`, 'important');
      img.style.setProperty('object-fit', 'contain');
    } else if (img.dataset.naSrc) {
      img.src = img.dataset.naSrc;
      img.style.removeProperty('width'); img.style.removeProperty('height'); img.style.removeProperty('max-width');
    }
    if (!img.dataset.naSrc) img.dataset.naSrc = img.getAttribute('src') || '';
  }
  function fillSlots() {
    const s = view.sections;
    const opts = s.map((img, i) => new Option(`Replace “${sectionName(img, i)}”`, `r:${i}`)).filter((_, i) => i < s.length - 1);
    const before = s.map((img, i) => new Option(`Add before “${sectionName(img, i)}”`, `b:${i}`)).filter((_, i) => i > 0);
    const g1 = document.createElement('optgroup'); g1.label = 'Replace a section'; g1.append(...opts);
    const g2 = document.createElement('optgroup'); g2.label = 'Add between sections'; g2.append(...before);
    els.slot.replaceChildren(g1, g2);
    els.slot.disabled = !s.length;
  }
  function guessSlot() {
    const s = view.sections;
    const hit = s.findIndex((img, i) => i < s.length - 1 && AD_WORDS.test(sectionName(img, i)));
    if (hit >= 0) return { slot: `r:${hit}`, found: true };
    return { slot: s.length > 2 ? 'b:2' : s.length > 1 ? 'b:1' : '', found: false };
  }
  async function render(html, keepSlot = false) {
    currentHtml = html;
    view.ready = false;
    view.adImg = null;
    setDownloads();
    showFrame(true);
    els.frame.style.height = '900px';
    await writeFrame(html);
    const doc = frameDoc();
    if (!doc?.body) { status("The newsletter didn't load. Try again in a minute.", 'bad'); return; }
    const base = doc.createElement('style');
    base.textContent = 'html,body{margin:0!important}a{cursor:default!important}';
    doc.head?.append(base);
    await imagesLoaded(doc);
    view.logoImg = partnerLogo(doc);
    view.sections = findSections(doc, view.logoImg);
    fillSlots();
    let found = true;
    if (!keepSlot || !view.slot) { const g = guessSlot(); view.slot = g.slot; found = g.found; }
    els.slot.value = view.slot;
    view.adImg = placeAd(doc);
    applyLogo(doc);
    await imagesLoaded(doc, 3000);
    fit();
    view.ready = Boolean(view.adImg);
    setDownloads();
    const issue = (view.issues || []).find(i => i.id === view.issueId);
    const bits = [];
    if (!view.adImg) bits.push('No spot for the ad was found in this issue. Try another issue.');
    else if (!found) bits.push('No ad section was found in this issue, so the ad sits between sections. Pick another place below if needed.');
    if (view.logo && !view.logoImg) bits.push('This issue has no "In partnership with" logo.');
    const wrongEdition = issue && issue.edition !== view.edition;
    status(bits.join(' ') || (wrongEdition ? els.status.textContent : `Showing ${editionLabel(issue?.edition)} · ${dayLabel(issue?.date)} · ${issue?.title || ''}`), bits.length ? 'warn' : (wrongEdition ? 'warn' : ''));
    scrollToAd();
  }
  function fit() {
    const doc = frameDoc();
    if (!doc?.documentElement) return;
    els.frame.style.height = `${Math.ceil(doc.documentElement.scrollHeight)}px`;
  }
  function scrollToAd() {
    const img = view.adImg;
    if (!img) return;
    const top = img.getBoundingClientRect().top;
    els.stage.scrollTop = Math.max(0, top - 140);
  }
  let adTimer = 0;
  function refreshAd() {
    if (!view.adImg) return;
    clearTimeout(adTimer);
    adTimer = setTimeout(() => {
      if (!view.adImg) return;
      view.adImg.src = AD().canvas().toDataURL('image/png');
      view.adImg.addEventListener('load', fit, { once: true });
      setDownloads();
    }, 250);
  }
  function setDownloads() {
    const missing = AD()?.missingFields?.() || [];
    const off = !view.ready || missing.length > 0;
    els.downloads.forEach(b => { b.disabled = off; });
    els.dlHint.textContent = view.ready && missing.length ? 'Fill in the ad above to download.' : '';
  }

  // ── Saving the email as an image (HTML -> SVG foreignObject -> canvas) ──
  const dataUrlCache = new Map();
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
  }
  // Where to read an image from so the browser lets us use it, best first.
  // The preview loads beehiiv images without CORS, and beehiiv's CDN then keeps
  // a copy without the CORS header under that URL, which can't be read. So the
  // export asks for its own URL (fu=…), which is only ever asked for with CORS.
  // anim=false: the first frame of a GIF, not the whole (up to 10 MB) file.
  function exportUrls(src) {
    let u;
    try { u = new URL(src, location.href); } catch { return [src]; }
    const own = (url, mark) => { const x = new URL(url); x.searchParams.set('fu', mark); return x.href; };
    const retry = Date.now().toString(36);
    if (u.hostname === 'media.beehiiv.com') {
      const still = u.href.replace('/cdn-cgi/image/', '/cdn-cgi/image/anim=false,');
      return [own(still, 'export'), own(still, retry), own(u.href, retry)];
    }
    if (u.hostname === 'beehiiv-images-production.s3.amazonaws.com') {
      const cdn = own(`https://media.beehiiv.com/cdn-cgi/image/anim=false,quality=90${u.pathname}`, 'export');
      return /\.gif$/i.test(u.pathname) ? [cdn, u.href] : [u.href, cdn];
    }
    // The ES image CDN sends no CORS header: read it through FrameUp.
    if (/(^|\.)essentiallysports\.com$/.test(u.hostname)) return [`/api/es-image-search?image=${encodeURIComponent(u.href)}`, u.href];
    return [u.href];
  }
  function toDataUrl(src) {
    if (!src || src.startsWith('data:')) return Promise.resolve(src || BLANK);
    if (!dataUrlCache.has(src)) {
      dataUrlCache.set(src, (async () => {
        for (const url of exportUrls(src)) {
          try {
            const r = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20000) });
            const blob = r.ok ? await r.blob() : null;
            if (blob?.size && !/json|html/.test(blob.type)) return await blobToDataUrl(blob);
          } catch { /* next */ }
        }
        dataUrlCache.delete(src); // try again on the next download
        return BLANK;
      })());
    }
    return dataUrlCache.get(src);
  }
  async function snapshot() {
    const frame = els.frame;
    const oldWidth = frame.style.width;
    frame.style.width = `${EXPORT_WIDTH}px`;
    try {
      const doc = frameDoc();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const height = Math.ceil(doc.documentElement.scrollHeight);
      const adRect = view.adImg?.getBoundingClientRect();
      const ad = adRect ? { top: adRect.top + doc.defaultView.scrollY, bottom: adRect.bottom + doc.defaultView.scrollY } : null;
      const clone = doc.documentElement.cloneNode(true);
      clone.querySelectorAll('script, link, iframe').forEach(n => n.remove());
      const used = new Map(); // this download's images -> what they became
      const read = async src => { const data = await toDataUrl(src); if (src && !src.startsWith('data:')) used.set(src, data); return data; };
      const imgs = [...clone.querySelectorAll('img')];
      await Promise.all(imgs.map(async img => {
        img.removeAttribute('srcset');
        img.removeAttribute('loading');
        img.setAttribute('src', await read(img.getAttribute('src') || ''));
      }));
      // CSS url()s (backgrounds, and the email's web fonts in <style>): inline them,
      // or the image falls back to other fonts and the layout shifts.
      const inlineCss = async css => {
        const urls = [...new Set([...css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)].map(m => m[2]).filter(u => !u.startsWith('data:')))];
        let out = css;
        for (const u of urls) { let abs = u; try { abs = new URL(u, location.href).href; } catch { /* keep */ } out = out.split(u).join(await read(abs)); }
        return out;
      };
      await Promise.all([...clone.querySelectorAll('[style*="url("]')].map(async node => node.setAttribute('style', await inlineCss(node.getAttribute('style')))));
      await Promise.all([...clone.querySelectorAll('style')].map(async node => { if (/url\(/.test(node.textContent)) node.textContent = await inlineCss(node.textContent); }));
      view.lastSnapshot = { assets: used.size, blank: [...used.keys()].filter(src => used.get(src) === BLANK) };
      const body = clone.querySelector('body');
      if (body) body.style.cssText += ';margin:0;width:' + EXPORT_WIDTH + 'px;';
      const xml = new XMLSerializer().serializeToString(clone);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${EXPORT_WIDTH}" height="${height}"><foreignObject x="0" y="0" width="100%" height="100%">${xml}</foreignObject></svg>`;
      const image = new Image();
      image.decoding = 'sync';
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('snapshot failed')); image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
      try { await image.decode(); } catch { /* drawn below anyway */ }
      const scale = Math.min(2, MAX_CANVAS / height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(EXPORT_WIDTH * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(image, 0, 0, EXPORT_WIDTH, height);
      return { canvas, scale, ad, height };
    } finally {
      frame.style.width = oldWidth;
      requestAnimationFrame(fit);
    }
  }
  function slug(text) { return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); }
  async function download(btn, kind, format) {
    if (btn.disabled) return;
    const label = btn.textContent;
    els.downloads.forEach(b => { b.disabled = true; });
    btn.textContent = 'Saving…';
    try {
      const shot = await snapshot();
      let out = shot.canvas;
      if (kind === 'ad' && shot.ad) {
        const top = Math.max(0, shot.ad.top - 160);
        const bottom = Math.min(shot.height, shot.ad.bottom + 160);
        out = document.createElement('canvas');
        out.width = shot.canvas.width;
        out.height = Math.round((bottom - top) * shot.scale);
        out.getContext('2d').drawImage(shot.canvas, 0, Math.round(top * shot.scale), out.width, out.height, 0, 0, out.width, out.height);
      }
      const R = window.NLAdRender;
      const state = AD().state;
      let blob = null;
      try {
        blob = format === 'pdf'
          ? await window.NLAdPdf.fromCanvas(out, { cssWidth: EXPORT_WIDTH, title: state.title.trim() })
          : await new Promise(resolve => out.toBlob(resolve, format === 'png' ? 'image/png' : 'image/jpeg', 0.9));
      } catch { blob = null; }
      if (!blob) { status('The newsletter could not be saved. Try again.', 'bad'); return; }
      const issue = (view.issues || []).find(i => i.id === view.issueId);
      const name = `${R.fileName(state.title, state.publication)}-in-${issue?.edition || view.edition}-${slug(issue?.title)}-${kind === 'ad' ? 'ad-area' : 'email'}.${format}`.replace(/-+/g, '-');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      AD().announce?.(`Downloaded ${name}.`);
      const lost = view.lastSnapshot.blank.length;
      if (lost) { view.lostImages = true; status(`Downloaded, but ${lost === 1 ? 'one image' : `${lost} images`} in the newsletter didn't load and ${lost === 1 ? 'is' : 'are'} blank. Download again to retry.`, 'warn'); }
      else if (view.lostImages) { view.lostImages = false; status('Downloaded with every image.'); }
      try {
        const thumb = document.createElement('canvas');
        thumb.width = 160; thumb.height = Math.max(1, Math.round(160 * out.height / out.width));
        thumb.getContext('2d').drawImage(out, 0, 0, thumb.width, thumb.height);
        window.FrameUpTrack?.exported?.({ tool: 'nl-ad', format, label: name, dest: 'download', width: out.width, height: out.height, bytes: blob.size, count: 1, meta: { publication: state.publication, view: kind === 'ad' ? 'newsletter-ad-area' : 'newsletter-email', edition: issue?.edition || view.edition, partnerLogo: Boolean(view.logo) }, thumb: thumb.toDataURL('image/jpeg', 0.7) });
      } catch { /* tracking is optional */ }
    } catch (error) {
      status('The newsletter could not be saved. Try again.', 'bad');
    } finally {
      btn.textContent = label;
      setDownloads();
    }
  }

  // ── Partner logo ──
  async function useLogo(file) {
    if (!file || !/^image\//.test(file.type)) { status('Use a PNG, JPG, WebP or SVG logo.', 'warn'); return; }
    try {
      view.logo = await blobToDataUrl(file);
      view.logoName = file.name;
      els.logoHint.textContent = file.name;
      els.logoClear.hidden = false;
      const doc = frameDoc();
      if (view.ready && doc) { applyLogo(doc); if (!view.logoImg) status('This issue has no "In partnership with" logo.', 'warn'); }
      AD().announce?.('Partner logo added.');
    } catch { status('That logo could not be opened. Try another file.', 'warn'); }
  }
  function clearLogo() {
    view.logo = '';
    view.logoName = '';
    els.logoHint.textContent = 'Shown under “In partnership with” at the top of the email.';
    els.logoClear.hidden = true;
    const doc = frameDoc();
    if (view.ready && doc) applyLogo(doc);
  }

  function setEdition(edition) {
    view.edition = edition;
    els.editionBtns.forEach(b => b.setAttribute('aria-checked', String(b.dataset.edition === edition)));
    if (!view.issues) return;
    const pick = view.issues.find(i => i.edition === edition);
    if (pick) loadIssue(pick.id);
    else status(`No ${editionLabel(edition)} issue in the last ${view.issues.length} issues. Pick one from the list.`, 'warn');
  }
  function start() {
    if (view.started) return;
    view.started = true;
    loadIssues();
  }

  function boot() {
    if (!AD() || !$('na-email-section')) return;
    Object.assign(els, {
      section: $('na-email-section'), status: $('na-email-status'), stage: $('na-email-stage'), frame: $('na-email'),
      issue: $('na-issue'), slot: $('na-slot'), editionBtns: [...document.querySelectorAll('[data-edition]')],
      logoFile: $('na-logo-file'), logoDrop: $('na-logo-drop'), logoHint: $('na-logo-hint'), logoClear: $('na-logo-clear'),
      dlHint: $('na-email-dl-hint'),
    });
    els.downloads = [['na-email-dl-ad', 'ad', 'png'], ['na-email-dl-ad-pdf', 'ad', 'pdf'], ['na-email-dl-full', 'full', 'jpg'], ['na-email-dl-full-pdf', 'full', 'pdf']].map(([id, kind, format]) => {
      const btn = $(id);
      btn.addEventListener('click', () => download(btn, kind, format));
      return btn;
    });
    els.editionBtns.forEach(b => b.addEventListener('click', () => setEdition(b.dataset.edition)));
    els.section.querySelector('[role="radiogroup"]').addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const i = els.editionBtns.findIndex(b => b.dataset.edition === view.edition);
      const next = els.editionBtns[(i + (/Right|Down/.test(event.key) ? 1 : els.editionBtns.length - 1)) % els.editionBtns.length];
      next.focus();
      setEdition(next.dataset.edition);
    });
    els.issue.addEventListener('change', () => loadIssue(els.issue.value));
    els.slot.addEventListener('change', () => { view.slot = els.slot.value; render(currentHtml, true); });
    els.logoFile.addEventListener('change', () => { useLogo(els.logoFile.files?.[0]); els.logoFile.value = ''; });
    ['dragenter', 'dragover'].forEach(type => els.logoDrop.addEventListener(type, event => { event.preventDefault(); els.logoDrop.dataset.over = 'true'; }));
    ['dragleave', 'drop'].forEach(type => els.logoDrop.addEventListener(type, () => { delete els.logoDrop.dataset.over; }));
    els.logoDrop.addEventListener('drop', event => { event.preventDefault(); event.stopPropagation(); useLogo(event.dataTransfer?.files?.[0]); });
    els.logoClear.addEventListener('click', clearLogo);
    document.getElementById('na-publication')?.addEventListener('change', () => { if (view.started) loadIssues(); });
    AD().onDraw(() => { refreshAd(); });
    setDownloads();
    // Load only when the step comes into view (each load reads beehiiv).
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: '200px' });
      io.observe(els.section);
    } else start();
  }

  window.FrameUpNLAdEmail = { view, sectionName, start, setEdition, loadIssue, snapshot, exportUrls };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
