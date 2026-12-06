// Newsroom -> Social Media editor (index.html?nr=<storyId>#instagram).
// Newsroom's "Design this post" stores frameup.newsroomDesign.v1 in this tab
// and opens the editor with ?nr=. This script does nothing without ?nr. It
// reads the entry once and removes it, keeps it only when the id matches and
// it is under 30 minutes old, cleans ?nr from the address, then runs Design
// from a brief (FrameUpBrief.start) with the brief, the verified ES photo
// (cropped around its face box) and the fan page's accent colour. A toast
// offers the caption only when a design was made. No AI is called here
// beyond the brief design the click asked for.
(() => {
  'use strict';
  const KEY = 'frameup.newsroomDesign.v1';
  const MAX_AGE_MS = 30 * 60 * 1000;
  let params;
  try { params = new URLSearchParams(window.location.search); } catch (error) { return; }
  const id = params.get('nr');
  if (!id) return;

  let entry = null;
  try {
    entry = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    sessionStorage.removeItem(KEY);
  } catch (error) { entry = null; }
  params.delete('nr');
  const rest = params.toString();
  try { history.replaceState(history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`); } catch (error) { /* the address stays */ }

  const fresh = entry && entry.v === 1 && entry.from === 'newsroom' && entry.id === id && Number.isFinite(Number(entry.at)) && Date.now() - Number(entry.at) >= 0 && Date.now() - Number(entry.at) < MAX_AGE_MS;
  if (!fresh || typeof entry.brief !== 'string' || entry.brief.trim().length < 3) return;
  const hex = value => (/^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value).toUpperCase() : '');
  // The face box (0..1 x, y, w, h) rides along so the editor crops around the face.
  const box = Array.isArray(entry.photo?.face?.box) && entry.photo.face.box.length === 4 && entry.photo.face.box.every(n => Number.isFinite(Number(n)))
    ? entry.photo.face.box.map(n => Math.min(1, Math.max(0, Number(n)))) : null;
  const photo = entry.photo && typeof entry.photo.url === 'string' && /^\/api\/es-image-search\?image=https%3A%2F%2F/.test(entry.photo.url)
    ? { url: entry.photo.url, title: String(entry.photo.title || ''), sourceUrl: String(entry.photo.sourceUrl || ''), ...(box ? { face: { box } } : {}) } : null;
  // The page accent becomes the pill colour of the first design (base is not applied to the card).
  const palette = entry.palette && hex(entry.palette.accent) ? { accent: hex(entry.palette.accent) } : null;
  const caption = typeof entry.caption === 'string' ? entry.caption.slice(0, 2200) : '';
  window.FrameUpNewsroomHandoff = Object.freeze({ id, page: entry.page && typeof entry.page === 'object' ? { id: String(entry.page.id || ''), name: String(entry.page.name || '') } : null });

  function toast(text, action) {
    let region = document.querySelector('.es-toast-region');
    if (!region) { region = document.createElement('div'); region.className = 'es-toast-region'; region.setAttribute('aria-live', 'polite'); document.body.append(region); }
    const el = document.createElement('div');
    el.className = `es-toast${action ? ' es-toast--action' : ''}`;
    const span = document.createElement('span');
    span.textContent = text;
    el.append(span);
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'es-toast-action';
      button.textContent = action.label;
      button.addEventListener('click', () => { action.run(); el.remove(); });
      el.append(button);
    }
    region.append(el);
    setTimeout(() => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 260); }, action ? 9000 : 3200);
  }
  async function copyCaption() {
    try {
      await navigator.clipboard.writeText(caption);
      window.FrameUpTrack?.track?.('copy', { tool: 'newsroom', action: 'caption', label: caption.slice(0, 120) });
      toast('Caption copied. Post the story link as the first comment.');
    } catch (error) {
      toast('Couldn’t copy the caption. Copy it from Newsroom instead.');
    }
  }

  const deadline = Date.now() + 30000;
  (async function begin() {
    while (!window.FrameUpBrief?.start && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 150));
    if (!window.FrameUpBrief?.start) return;
    const started = await window.FrameUpBrief.start({ brief: entry.brief, photo, palette }).catch(() => false);
    if (started && caption) toast('Designed from the Newsroom story. Check it, then Export.', { label: 'Copy caption', run: copyCaption });
  })();
})();
