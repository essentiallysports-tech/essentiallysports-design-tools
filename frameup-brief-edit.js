// FrameUp "Edit with AI": the edit box in the Design from a brief panel.
//
//   Box      under the ready design: one line that grows, suggestion chips for
//            the template on screen, then the edits applied so far (newest
//            first), each with Undo.
//   Run      simple asks are done here at once, no AI ($0): bigger headline,
//            darker, team colours, text to the top, another photo, another of
//            this brief's options (frameup-brief-edit-core.js localPatch).
//            The rest go to /api/brief-design mode 'edit' (Sonnet for small
//            edits, Opus for structural ones), which returns a checked patch.
//   Apply    the patched design goes through the brief's own open path
//            (FrameUpBrief.edit.applyEdit: apply, checks, one repair, the
//            thumbnail), as ONE undo step. Copy rule: the person's words stay
//            word for word unless they asked to change them (checked again
//            here before anything applies).
//   Undo     per edit: the newest goes back with the editor's own Undo when
//            nothing changed since; an older one is taken out and the later
//            edits re-applied (or, when a later edit builds on it, the design
//            returns to just before it). The editor's Undo / Redo keep the
//            list in step.
//   Canvas   FrameUpBriefEdit.readCanvas() reads the design on screen into a
//            brief option, so the same box works on a design not made from a
//            brief (the strip's "Edit with AI").
// Loaded by frameup-brief.js (same ?v= key) after frameup-brief-edit-core.js.
(() => {
  'use strict';

  const Brief = () => window.FrameUpBrief?.edit;
  const Core = () => window.FrameUpBriefEditCore;
  const BCore = () => window.FrameUpBriefCore;
  const Apply = () => window.FrameUpBriefApply;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = value => (value == null ? value : JSON.parse(JSON.stringify(value)));
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const MAX = 300;
  const TIMEOUT_MS = 30000;
  const ICON = {
    arrow: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    undo: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/></svg>',
  };

  // ─── Reading the design on the canvas ────────────────────────────────────
  const statOf = text => {
    const raw = clean(text);
    const piped = raw.split(/\s*\|\s*/);
    if (piped.length === 2) return { value: piped[0], label: piped[1] };
    const m = raw.match(/^(\S+)\s+(.+)$/);
    return m ? { value: m[1], label: m[2] } : { value: raw, label: '' };
  };
  const editorState = () => { try { return state; } catch (error) { return null; } };
  const workspaceNow = () => { try { return activeWorkspace; } catch (error) { return document.body?.dataset.currentPage || ''; } };
  function fieldsFromCanvas() {
    const s = editorState();
    const ws = workspaceNow();
    if (!s) return null;
    const lines = (s.lines || []).map(clean).filter(Boolean);
    if (ws === 'instagram') {
      const t = s.postType || 'cover';
      switch (t) {
        case 'cover': return lines.length ? { template: t, fields: { pills: lines } } : null;
        case 'quote': return lines.length ? { template: t, fields: { lines } } : null;
        case 'long-quote': return lines.length ? { template: t, fields: { text: lines.join(' ') } } : null;
        case 'stats-single-ent': return lines.length >= 4 ? { template: t, fields: { headline: lines[0], stats: lines.slice(1, 4).map(statOf) } } : null;
        case 'stats-double-ent': return lines.length >= 11 ? { template: t, fields: { headline: lines[0], a: { name: lines[1], stats: lines.slice(2, 6).map(statOf) }, b: { name: lines[6], stats: lines.slice(7, 11).map(statOf) } } } : null;
        case 'double-entity-quote': {
          const v = (s.lines || []).map(clean);
          return v[0] && v[3] ? { template: t, fields: { a: { quote: v[0], name: v[1], context: v[2] || '' }, b: { quote: v[3], name: v[4], context: v[5] || '' } } } : null;
        }
        case 'listicle-type-1':
        case 'listicle-type-2': {
          const d = t === 'listicle-type-1' ? s.listicleData : s.listicleType2Data;
          if (!d?.rows?.length) return null;
          const rows = d.rows.filter(r => !r.hidden).map((r, i) => (t === 'listicle-type-1'
            ? { rank: String(r.rank || i + 1), entity: clean(r.entity), metric1: clean(r.metric1), metric2: clean(r.metric2), team: clean(r.team) }
            : { rank: String(r.rank || i + 1), entity: clean(r.entity), subtitle: clean(r.subtitle), team: clean(r.team) }));
          const fields = { title: String(d.title || ''), rows, ...(t === 'listicle-type-1' ? { entityHeader: clean(d.entityHeader), metric1Header: clean(d.metric1Header), metric2Header: clean(d.metric2Header) } : {}) };
          return { template: t, fields, listicle: fields };
        }
        case 'player-stat-line': {
          const d = s.playerStatLineData || {};
          const stats = (d.stats || []).slice(0, d.statCount || 7).map(x => ({ value: clean(x.value), label: clean(x.label) }));
          return d.lastName ? { template: t, fields: { firstName: clean(d.firstName), lastName: clean(d.lastName), opponent: clean(d.opponent), stats } } : null;
        }
        case 'team-record': return s.teamRecordData?.record ? { template: t, fields: { record: clean(s.teamRecordData.record), subline: clean(s.teamRecordData.subline) } } : null;
        case 'asap-template-1': {
          const d = s.asapTemplate1Data || {};
          return d.title ? { template: t, fields: { title: clean(d.title), rows: (d.rows || []).map(r => clean(r.text)).filter(Boolean) } } : null;
        }
        case 'twitter-quote': return { template: t, fields: { headline: clean(s.tweetQuote?.headline) }, tweets: s.tweetQuote?.url ? [s.tweetQuote] : [] };
        case 'twitter-multi': return { template: t, fields: { headline: clean(s.multiTweetHeadline) }, tweets: (s.multiTweets || []).filter(Boolean) };
        default: {
          // Stat Table, Bullets + Photo, Three-Up Panels, Power Rankings Grid.
          const own = window.ESSocialTpl4;
          if (!own?.isOwn(t)) return null;
          return { template: t, fields: own.fieldsOf(t) };
        }
      }
    }
    if (ws === 'youtube') {
      let variation = 'variation-1';
      try { variation = activeYoutubeVariation; } catch (error) { /* default */ }
      if (s.youtubeQuote) return lines.length ? { template: 'quote', fields: { lines } } : null;
      return lines.length ? { template: variation, fields: { pills: lines } } : null;
    }
    if (ws === 'newsletter') {
      let asset = '';
      try { asset = activeNewsletterAsset; } catch (error) { asset = ''; }
      if (['tag-fi', 'archive-page-fi'].includes(asset)) return lines[0] ? { template: asset, fields: { tag: lines[0] } } : null;
      if (['section-header', 'section-header-2'].includes(asset)) return lines[0] ? { template: asset, fields: { title: lines[0] } } : null;
      if (asset === 'youtube-fi') return { template: asset, fields: {} };
      if (/^ig-/.test(asset)) {
        try {
          const values = getInfographicValues(getInfographicTemplate(asset)) || {};
          // Quote of the Day keeps a header, the quote and who said it.
          if (asset === 'ig-quote-of-the-day') {
            return clean(values.quote) ? { template: asset, fields: { header: clean(values.header), quote: String(values.quote).trim(), attribution: String(values.attribution || '').trim() } } : null;
          }
          return values.line1 ? { template: asset, fields: { line1: clean(values.line1), line2: clean(values.line2) } } : null;
        } catch (error) { return null; }
      }
    }
    return null;
  }
  const NAMEISH = /^[A-Z][a-zA-Z.'-]+(?: [A-Z][a-zA-Z.'-]+){1,2}$/;
  function readCanvas() {
    const read = fieldsFromCanvas();
    const ws = workspaceNow();
    const core = BCore();
    if (!read || !core?.templateOf(ws, read.template)) return null;
    const s = editorState() || {};
    const photo = s.photo?.src ? { url: s.photo.src, title: s.photoName || 'Photo', sourceUrl: /^https:\/\//.test(s.photo.src) ? s.photo.src : '' } : null;
    const f = read.fields || {};
    const subject = read.template === 'player-stat-line' ? `${f.firstName} ${f.lastName}`.trim()
      : NAMEISH.test(clean(f.headline)) ? clean(f.headline)
        : NAMEISH.test(clean(s.photoName)) ? clean(s.photoName) : '';
    const lines = Array.isArray(f.pills) ? f.pills : Array.isArray(f.lines) ? f.lines : [];
    return {
      option: {
        template: read.template, label: core.labelOf(ws, read.template), why: 'The design on your canvas', layout: core.pickLayout(ws, read.template, '', 0),
        fields: f, lines, listicle: read.listicle || null, sport: s.sport || '', team: s.team || '', warnings: [], source: 'canvas',
        palette: Number.isInteger(s.pillPaletteIdx) ? s.pillPaletteIdx : null,
      },
      photos: photo ? [photo] : [], tweets: read.tweets || [], subject,
    };
  }
  function canEditCanvas() {
    const read = fieldsFromCanvas();
    return Boolean(read && BCore()?.templateOf(workspaceNow(), read.template));
  }

  // Does every pill line print at the full ES size? (The editor shrinks the
  // whole headline when one line is too wide.) null: can't tell here.
  function pillFits(lines) {
    try {
      const W = getWorkspace().width;
      const avail = W - POST_SAFE_AREA * 2 - PILL_PAD_LEFT - PILL_PAD_RIGHT;
      const ctx = (pillFits.ctx ||= document.createElement('canvas').getContext('2d'));
      ctx.font = `900 ${PILL_FONT_SIZE}px "${POST_FONT_FAMILY}", "Roboto Condensed", sans-serif`;
      return lines.every(line => ctx.measureText(String(line).toUpperCase()).width <= avail);
    } catch (error) { return null; }
  }

  // The teams the editor can draw, for "switch to the Chiefs colours".
  let teamsCache = null;
  function editorTeams() {
    if (teamsCache) return teamsCache;
    try { teamsCache = getSports().filter(sport => !/^(?:neutral|tennis|golf)$/i.test(sport)).flatMap(sport => getTeams(sport).map(team => ({ sport, team }))); } catch (error) { teamsCache = []; }
    return teamsCache;
  }

  // ─── State ───────────────────────────────────────────────────────────────
  // One history per brief session (a new brief starts a new list).
  const HISTORIES = new WeakMap();
  const historyOf = session => {
    if (!session) return [];
    if (!HISTORIES.has(session)) HISTORIES.set(session, []);
    return HISTORIES.get(session);
  };
  let els = null;
  let busy = false;
  let controller = null;
  let status = { tone: '', text: '' };
  let offer = null;
  let paintedFor = null;
  let seq = 0;

  const session = () => window.FrameUpBrief?.session?.() || null;
  const optionNow = () => { const s = session(); return s ? s.options[s.current >= 0 ? s.current : 0] : null; };
  const signature = () => { try { recordDesignHistoryNow(); return getDesignHistory()?.current?.signature || ''; } catch (error) { return ''; } };

  // The design an edit starts from: the option on screen, with the canvas's
  // text when the person changed it by hand since (then every word is theirs).
  function designNow() {
    const s = session();
    const option = optionNow();
    if (!s || !option) return null;
    // Another slide of the carousel is open: the edit is about that slide,
    // read from the canvas (slide 1's option is never touched).
    const scope = Brief()?.slideScope?.() || null;
    if (scope) {
      const read = readCanvas();
      if (!read?.option) return null;
      const photo = read.photos?.[0] || null;
      return { design: { ...clone(read.option), workspace: s.ws, subject: read.subject || s.subject || '', tweets: (read.tweets || []).map(t => ({ text: t.text })), photo }, fromCanvas: true, slot: scope.slot, number: scope.number };
    }
    const design = { ...clone(option), workspace: s.ws, subject: s.subject || '', tweets: (s.tweets || []).map(t => ({ text: t.text })) };
    const photo = s.photos[s.photoIndex];
    design.photo = photo ? { url: photo.url, title: photo.title || '', sourceUrl: photo.sourceUrl || '' } : null;
    let fromCanvas = Boolean(s.fromCanvas);
    const read = !Apply()?.isHtml?.(s.ws, option.template) ? readCanvas() : null;
    if (read?.option && read.option.template !== option.template) {
      // The template was changed by hand: the canvas is the design now.
      return { design: { ...design, ...clone(read.option), workspace: s.ws, photo: design.photo, subject: read.subject || design.subject }, fromCanvas: true };
    }
    if (read?.option && read.option.template === option.template) {
      const key = d => Core()._test.squash(Core().textUnits(d).map(u => String(u).replace(/\s*\|\s*/g, ' ')).join(' '));
      if (key(read.option) !== key(option)) {
        design.fields = read.option.fields;
        design.lines = read.option.lines;
        design.listicle = read.option.listicle;
        fromCanvas = true;
      }
    }
    return { design, fromCanvas };
  }
  // A long list from a brief is spread over the carousel (5 entries a slide,
  // frameup-rules.js LIST; frameup-brief.js listCarouselFor). A split or a
  // "top 5" ask is about the WHOLE list: this slide's rows plus the rows the
  // option put on the next slides. -> that design (listSlides: how many
  // slides it spans now) or null.
  function wholeList(design) {
    const s = session();
    const option = optionNow();
    const B = window.FrameUpBriefCore;
    if (!s || s.ws !== 'instagram' || !B?.listRowsOf || !Number.isInteger(s.listCarousel) || !Array.isArray(option?.carousel) || !option.carousel.length) return null;
    const rows = B.listRowsOf(design);
    if (!rows || design.template !== option.template) return null;
    const later = option.carousel.flatMap(c => B.listRowsOf(c.option) || []);
    return { ...B.withRows(design, [...rows, ...later]), listSlides: 1 + option.carousel.length };
  }
  // What the server sees (no photo data, no page-only keys).
  const forServer = design => ({ ...design, photo: design.photo ? { title: design.photo.title, sourceUrl: design.photo.sourceUrl } : null });

  // ─── Box ─────────────────────────────────────────────────────────────────
  function build(box) {
    box.innerHTML = `
      <div class="fu-brief__edit-head">
        <h3 class="fu-brief__eyebrow" id="fu-brief-edit-label">Edit with AI</h3>
        <span class="fu-brief__edit-tip">Your words stay as written</span>
      </div>
      <form class="fu-brief__edit-form" novalidate>
        <div class="fu-brief__edit-field">
          <label class="fu-brief__sr" for="fu-brief-edit-input">What should change?</label>
          <textarea id="fu-brief-edit-input" class="fu-brief__edit-input" rows="1" maxlength="${MAX}" placeholder="e.g. Make the headline bigger" aria-describedby="fu-brief-edit-help" autocomplete="off" spellcheck="true"></textarea>
          <button type="submit" class="fu-brief__edit-go" aria-label="Apply the change" title="Apply (Enter)">${ICON.arrow}</button>
        </div>
        <p class="fu-brief__sr" id="fu-brief-edit-help">Enter applies the change. Text is only reworded when you ask for it.</p>
      </form>
      <div class="fu-brief__chips" role="group" aria-label="Suggested changes"></div>
      <p class="fu-brief__edit-status" role="status" aria-live="polite" hidden></p>
      <button type="button" class="fu-brief__btn is-quiet fu-brief__edit-retry" data-edit="retry" hidden>Try again</button>
      <div class="fu-brief__edit-offer" hidden>
        <p class="fu-brief__edit-offer-text"></p>
        <button type="button" class="fu-brief__btn" data-edit="offer"></button>
      </div>
      <div class="fu-brief__edit-log" hidden>
        <h4 class="fu-brief__eyebrow" id="fu-brief-edit-log-label">Edits</h4>
        <ol class="fu-brief__edit-history" aria-labelledby="fu-brief-edit-log-label"></ol>
      </div>
      <button type="button" class="fu-brief__link fu-brief__edit-new" data-edit="new-brief" hidden>Design from a brief instead</button>`;
    els = {
      box, form: box.querySelector('form'), input: box.querySelector('textarea'), go: box.querySelector('.fu-brief__edit-go'),
      chips: box.querySelector('.fu-brief__chips'), status: box.querySelector('.fu-brief__edit-status'), retry: box.querySelector('[data-edit="retry"]'),
      offer: box.querySelector('.fu-brief__edit-offer'), offerText: box.querySelector('.fu-brief__edit-offer-text'), offerBtn: box.querySelector('[data-edit="offer"]'),
      tip: box.querySelector('.fu-brief__edit-tip'),
      log: box.querySelector('.fu-brief__edit-log'), history: box.querySelector('.fu-brief__edit-history'), newBrief: box.querySelector('[data-edit="new-brief"]'),
    };
    els.form.addEventListener('submit', event => { event.preventDefault(); run(els.input.value); });
    els.input.addEventListener('input', grow);
    els.input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); run(els.input.value); }
      else if (event.key === 'Escape' && busy) { event.preventDefault(); event.stopPropagation(); controller?.abort(); }
    });
    box.addEventListener('click', event => {
      const chip = event.target.closest('[data-chip]');
      if (chip) { run(chip.dataset.chip); return; }
      const undo = event.target.closest('[data-undo]');
      if (undo) { undoEntry(undo.dataset.undo); return; }
      const action = event.target.closest('[data-edit]')?.dataset.edit;
      if (action === 'offer') takeOffer();
      if (action === 'retry' && status.retry) run(status.retry);
      if (action === 'new-brief') Brief()?.newBrief?.();
    });
  }
  function grow() {
    const input = els?.input;
    if (!input || !input.offsetParent) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight + 2, 132)}px`;
  }

  function paint() {
    const box = Brief()?.box?.();
    const s = session();
    if (!box) return;
    const option = optionNow();
    const html = s && option && Apply()?.isHtml?.(s.ws, option.template);
    box.hidden = !s || !option || html;
    if (box.hidden) return;
    if (!els || els.box !== box) build(box);
    // A new design (a new brief, or the canvas): no status or offer left over from the last one.
    syncSession(s);
    const list = historyOf(s).filter(entry => !entry.undone);
    const { design } = designNow() || {};
    // Another slide is open: the edit changes that slide only, and says so.
    const number = Brief()?.slideScope?.()?.number || 0;
    els.tip.textContent = number ? `Changes slide ${number} only` : 'Your words stay as written';
    // Slides already in the carousel: no "Make it a carousel" offer under one.
    // Counted only when that chip could show (suggestions calls it), never
    // on a grid or list, whose own chips split and merge slides.
    const slides = () => { try { return typeof getFilledSlideIndexes === 'function' ? getFilledSlideIndexes().length : 0; } catch (error) { return 0; } };
    const chips = Core().suggestions(design, { photos: s.photos.length, options: s.fromCanvas || number ? 1 : s.options.length, hasBrief: Boolean(s.brief && s.brief.length >= 3), slides });
    els.chips.innerHTML = chips.map(text => `<button type="button" class="fu-brief__chip-btn" data-chip="${esc(text)}">${esc(text)}</button>`).join('');
    // Said once: a done edit's reply is in the list already, so the status line steps aside.
    const newest = list[list.length - 1];
    els.status.hidden = !status.text || (status.tone !== 'busy' && status.tone !== 'warn' && Boolean(newest) && [newest.reply, Core().summary(newest.ops, newest.instruction)].includes(status.text));
    els.status.dataset.tone = status.tone || 'info';
    els.status.innerHTML = status.tone === 'busy' ? `<span class="fu-brief__spinner" aria-hidden="true"></span><span>${esc(status.text)}</span>` : esc(status.text);
    els.retry.hidden = els.status.hidden || status.tone !== 'warn' || !status.retry;
    els.offer.hidden = !offer;
    if (offer) { els.offerText.textContent = offer.why || ''; els.offerBtn.textContent = offer.label; }
    els.log.hidden = !list.length;
    els.history.innerHTML = list.slice().reverse().map(entry => `
      <li class="fu-brief__edit-item" data-id="${entry.id}">
        <span class="fu-brief__edit-item-text">
          <span class="fu-brief__edit-said">${entry.slot != null ? `Slide ${entry.slot + 1}: ` : ''}${esc(Core().summary(entry.ops, entry.instruction))}</span>
          ${entry.reply ? `<span class="fu-brief__edit-reply">${esc(entry.reply)}</span>` : ''}
        </span>
        <button type="button" class="fu-brief__btn is-quiet fu-brief__edit-undo" data-undo="${entry.id}" aria-label="Undo: ${esc(entry.instruction)}">${ICON.undo}<span>Undo</span></button>
      </li>`).join('');
    els.newBrief.hidden = !s.fromCanvas;
    [els.input, els.go, ...els.box.querySelectorAll('button')].forEach(node => { node.disabled = busy || Boolean(Brief()?.busy?.() && !busy); });
    els.input.setAttribute('aria-busy', String(busy));
  }
  // retry: the instruction Try again runs again (an AI timeout or failure).
  const setStatus = (tone, text, retry = '') => { status = { tone, text, retry }; paint(); };
  // A new design (a new brief, or the canvas): no status or offer left over from the last one.
  function syncSession(s) {
    if (s === paintedFor) return;
    paintedFor = s;
    if (!busy) { status = { tone: '', text: '' }; offer = null; }
  }

  // ─── Run one edit ────────────────────────────────────────────────────────
  async function run(raw) {
    const instruction = clean(raw).slice(0, MAX);
    const s = session();
    if (!instruction || !s || busy || Brief()?.busy?.()) return;
    syncSession(s);
    const now = designNow();
    if (!now) {
      if (Brief()?.slideScope?.()) setStatus('info', 'Edit with AI can’t read this slide’s design. Change it with the editor’s own fields.');
      return;
    }
    const { design, fromCanvas, slot = null } = now;
    offer = null;
    els.input.value = instruction;
    // LAYOUT-AI lane: an AI layout edits its own scene (frameup-layout-ai.js editPatchFor).
    if (design.template === 'ai-layout' && slot == null) { await runLayout(instruction, design, fromCanvas); return; }
    // 1. Local: no AI. A list spread over the carousel: a split or "top 5"
    // works on every row of it, not just this slide's.
    const whole = slot == null ? wholeList(design) : null;
    const listed = whole && Core().listEdit ? Core().listEdit(instruction, whole) : null;
    if (listed) {
      if (!listed.ops.length) { setStatus('info', listed.reply); return; }
      await applyPatch({ instruction, design, fromCanvas, patch: { ops: listed.ops, reply: listed.reply, engine: 'rules', ...(listed.trim ? { trim: true } : {}) }, whole, slot });
      return;
    }
    // On another slide the alternatives are not this slide's: none are offered.
    const alts = s.fromCanvas || slot != null ? [] : s.options.map(o => ({ template: o.template, label: o.label }));
    const local = Core().localPatch(instruction, design, { teams: editorTeams(), pillFits, options: alts, current: s.current });
    // A Stat Table / Three-Up has a photo per row / panel: a photo ask opens
    // the slot picker of the template on screen (which may not be the brief's
    // option when it was changed by hand), no search.
    if (local?.ops.some(op => op.op === 'photo') && window.FrameUpBriefCore?.photoKind?.(s.ws, design.template) === 'slots') {
      const opened = Boolean(Brief()?.openSlots?.(design.template));
      if (opened) { els.input.value = ''; grow(); }
      setStatus('info', opened ? 'Each photo here has its own picker in the template fields; the first empty one is open.' : `Each ${design.template === 'stat-table' ? 'row' : 'panel'} has its own photo: pick them in the template fields.`);
      return;
    }
    const needsServer = local?.ops.some(op => op.op === 'photo' && !(op.next && s.photos.length > 1));
    if (local && !needsServer) {
      if (!local.ops.length) { setStatus('info', local.reply); return; }
      await applyPatch({ instruction, design, fromCanvas, patch: { ops: local.ops, reply: local.reply, engine: 'rules', ...(local.trim ? { trim: true } : {}) }, slot });
      return;
    }
    // 2. The server.
    busy = true;
    controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    setStatus('busy', Core().classify(instruction) === 'reason' ? 'Working on it… a bigger change takes a few seconds' : 'Working on it…');
    Brief()?.announce?.('Working on your edit.');
    let data;
    const started = performance.now();
    try {
      data = await Brief().post({
        mode: 'edit', workspace: s.ws, brief: s.brief || '', instruction, fromCanvas,
        design: forServer(design), options: alts, current: slot == null ? s.current : -1,
        history: historyOf(s).filter(e => !e.undone).slice(-4).map(e => ({ instruction: e.instruction, reply: e.reply })),
      }, controller.signal);
    } catch (error) {
      clearTimeout(timer);
      busy = false;
      controller = null;
      // The AI timed out or failed upstream (or no answer came): the same ask
      // can simply run again, so the message comes with Try again.
      const again = error.name === 'AbortError' || error.retryable === true || error.status === 0;
      setStatus('warn', error.name === 'AbortError' ? 'That took too long, so nothing changed. Try again.' : (error.message || 'The AI edit failed. Try again.'), again ? instruction : '');
      return;
    }
    clearTimeout(timer);
    busy = false;
    controller = null;
    if (session() !== s) return;
    const ms = Math.round(performance.now() - started);
    if (data.offer) offer = { ...data.offer, instruction, slot };
    if (!data.ops?.length) {
      setStatus(data.offer ? 'info' : 'warn', [data.reply, ...(data.notes || [])].filter(Boolean).join(' ') || 'Nothing changed.');
      return;
    }
    await applyPatch({ instruction, design, fromCanvas, patch: data, ms, slot });
  }

  // LAYOUT-AI lane: Edit with AI on an AI layout. Simple asks are done in the
  // page, the rest by /api/brief-design mode 'layout-edit'; the result is one
  // 'scene' op applied through applyPatch (one undo step, in the edit list).
  async function runLayout(instruction, design, fromCanvas) {
    const L = window.FrameUpLayoutAI;
    const s = session();
    if (!L?.editPatchFor) { setStatus('warn', 'The layout editor is still loading. Try again in a moment.'); return; }
    busy = true;
    controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS + 10000);
    setStatus('busy', 'Working on it…');
    Brief()?.announce?.('Working on your edit.');
    let res;
    const started = performance.now();
    try {
      res = await L.editPatchFor(instruction, design, { post: body => Brief().post(body, controller.signal), brief: s?.brief || '', photos: s?.photos || [] });
    } catch (error) {
      res = { ops: [], reply: error.name === 'AbortError' ? 'That took too long, so nothing changed. Try again.' : (error.message || 'The AI edit failed. Try again.'), tone: 'warn' };
    } finally {
      clearTimeout(timer);
      busy = false;
      controller = null;
    }
    if (session() !== s) return;
    if (!res?.ops?.length) { setStatus(res?.tone || 'info', res?.reply || 'Nothing changed.'); return; }
    const photo = res.ops.find(op => op.photo)?.photo;
    if (photo?.url && s && !s.photos.some(p => p.url === photo.url)) s.photos.push(photo);
    await applyPatch({ instruction, design, fromCanvas, patch: res, ms: Math.round(performance.now() - started) });
  }

  // Applies one checked patch as one undo step and records it.
  async function applyPatch({ instruction, design, fromCanvas, patch, ms = 0, whole = null, slot = null }) {
    const s = session();
    const E = Core();
    const ops = patch.ops || [];
    if (ops.some(op => op.op === 'undo')) {
      // "Merge the slides": the last split, wherever it sits in the list.
      const wantsSplit = ops.some(op => op.op === 'undo' && op.what === 'slides');
      const live = historyOf(s).filter(e => !e.undone && e.slot == null);
      const last = wantsSplit ? live.filter(e => e.slidesBefore).pop() : live.pop();
      if (!last) { setStatus('info', wantsSplit ? 'There is no split to undo here. To change slides yourself, use the slide picker under the canvas.' : 'There is no AI edit to undo yet.'); return; }
      await undoEntry(last.id);
      return;
    }
    // "Top 5 only" on a list (frameup-brief-edit-core.js listPatch, rules
    // only): the rows asked for are dropped, nothing is reworded.
    const mode = patch.trim && patch.engine === 'rules' ? 'edit' : E.copyMode(instruction);
    if (slot != null) { await applySlidePatch({ instruction, design, fromCanvas, patch, ms, slot, mode }); return; }
    const index = s.current >= 0 ? s.current : 0;
    const before = { option: clone(s.options[index]), photoIndex: s.photoIndex, current: index };
    const entry = { id: `e${++seq}`, instruction, reply: patch.reply || '', ops: [], engine: patch.engine || 'ai', before, ms };
    const missed = [];
    busy = true;
    setStatus('busy', 'Applying…');
    try {
      entry.sigBefore = signature();
      const pick = ops.find(op => op.op === 'option');
      const slides = ops.find(op => op.op === 'slides');
      if (pick) {
        await Brief().pick(pick.index);
        entry.ops = [pick];
      } else if (slides) {
        // A whole list spread over the carousel (wholeList): its slides are kept for Undo too.
        entry.slidesBefore = snapshotSlides(Math.max(slides.slides.length, (whole?.listSlides || 1) - 1));
        // A list split: this slide takes the first part first.
        const own = ops.find(op => op.op === 'template');
        if (own) {
          const first = { ...E.applyEditPatch(design.template, whole || design, [own]) };
          delete first.workspace; delete first.subject; delete first.tweets; delete first.photo; delete first.carousel; delete first.listSlides;
          await Brief().applyEdit(first, { reason: 'ai-edit-slides', ops: [own] });
          entry.firstBefore = clone(design);
        }
        const ctxFor = i => ({ ...Brief().ctxFor(index), palette: 0 });
        const filled = await Apply().applySlides(slides.slides.map(sl => ({ ...sl, option: sl.option })), ctxFor, Brief().asOneStep);
        if (!filled) throw new Error('The carousel slides could not be filled.');
        // Fewer slides than the list had: the ones after it are emptied.
        if (whole && whole.listSlides - 1 > filled) await Apply().clearSlidesAfter(filled, Brief().asOneStep);
        if (whole) s.listCarousel = null;
        entry.ops = own ? [own, slides] : [slides];
        entry.reply = patch.reply || `Made it a carousel of ${filled + 1}: slides 2-${filled + 1} are filled. Use the slide picker to see them.`;
      } else {
        // Photos: the next checked one, or the one the server found.
        let photoIndex = null;
        const photos = [];
        ops.filter(op => op.op === 'photo').forEach(op => {
          if (op.next) photoIndex = (s.photoIndex + 1) % Math.max(1, s.photos.length);
          if (op.photo) { photos.push(op.photo, ...(op.more || [])); }
        });
        // A whole list spread over the carousel, now on one slide: the later slides are kept for Undo.
        if (whole) { entry.slidesBefore = snapshotSlides(whole.listSlides - 1); entry.firstBefore = clone(design); }
        // A post type with its own applier (LAYOUT-AI 'ai-layout') applies its own ops.
        const after = E.applyEditPatch(design.template, whole || design, ops.filter(op => op.op !== 'photo'));
        // The copy rule, again here: nothing applies that changes the person's words.
        const kept = E.copyCheck({ before: design, after, mode, fromCanvas, own: [s.intent?.headline].filter(Boolean), sameTemplate: design.template === after.template });
        if (!kept.ok) throw Object.assign(new Error(`That would change your words ("${kept.missing[0]}"), so nothing changed. Ask to change the text if you want it reworded.`), { copy: true });
        const next = { ...after };
        delete next.workspace; delete next.subject; delete next.tweets; delete next.photo; delete next.listSlides;
        if (whole) delete next.carousel;
        if (photos.length) {
          const known = s.photos.findIndex(p => p.url === photos[0].url);
          photoIndex = known >= 0 ? known : s.photos.length;
        }
        await Brief().applyEdit(next, { photos, photoIndex, reason: `ai-edit-${E.kindOf(ops)}`, ops, missed });
        if (whole) { await Apply().clearSlidesAfter(0, Brief().asOneStep); s.listCarousel = null; }
        // Recorded with what the page resolved (a colour pick becomes its index).
        const opened = session()?.options[index] || next;
        entry.ops = ops.map(op => (op.op === 'palette' && op.pick && Number.isInteger(opened.palette) ? { op: 'palette', index: opened.palette } : op));
        entry.after = { option: clone(opened), photoIndex: session()?.photoIndex ?? s.photoIndex };
      }
      entry.sigAfter = signature();
      historyOf(s).push(entry);
      busy = false;
      els.input.value = '';
      grow();
      // A photo that did not go on while the other changes did: said, as a warning.
      const extra = [...(patch.notes || []), ...missed].filter(Boolean).join(' ');
      setStatus(missed.length ? 'warn' : 'good', `${entry.reply || 'Done.'}${extra ? ` ${extra}` : ''}`);
      Brief()?.announce?.(`${entry.reply || 'Done.'} Undo is in the edit list.`);
      track(entry, patch);
    } catch (error) {
      busy = false;
      setStatus('warn', error.message || 'That edit could not be applied.');
    }
  }

  // Edit with AI on another slide of the carousel: that slide alone, one
  // undo step, in the same edit list (marked with its slide).
  async function applySlidePatch({ instruction, design, fromCanvas, patch, ms, slot, mode }) {
    const s = session();
    const E = Core();
    const ops = patch.ops || [];
    if (ops.some(op => op.op === 'undo')) {
      const last = historyOf(s).filter(e => !e.undone && e.slot === slot).pop();
      if (!last) { setStatus('info', 'There is no AI edit on this slide to undo yet.'); return; }
      await undoEntry(last.id);
      return;
    }
    if (ops.some(op => op.op === 'option' || op.op === 'slides')) {
      setStatus('info', 'Alternatives and splitting into slides work from slide 1. Open slide 1 and ask again.');
      return;
    }
    const entry = { id: `e${++seq}`, instruction, reply: patch.reply || '', ops: [], engine: patch.engine || 'ai', before: { option: clone(design), slot }, slot, ms };
    const missed = [];
    busy = true;
    setStatus('busy', 'Applying…');
    try {
      entry.sigBefore = signature();
      // A photo op: the next checked photo after the one on this slide, or the one the server found.
      let photo = design.photo || null;
      ops.filter(op => op.op === 'photo').forEach(op => {
        if (op.next && s.photos.length > 1) {
          const at = s.photos.findIndex(p => p.url === photo?.url);
          photo = s.photos[(at + 1) % s.photos.length];
        }
        if (op.photo?.url) {
          photo = op.photo;
          if (!s.photos.some(p => p.url === op.photo.url)) s.photos.push(op.photo);
        }
      });
      const after = E.applyEditPatch(design.template, design, ops.filter(op => op.op !== 'photo'));
      const kept = E.copyCheck({ before: design, after, mode, fromCanvas, own: [], sameTemplate: design.template === after.template });
      if (!kept.ok) throw Object.assign(new Error(`That would change your words ("${kept.missing[0]}"), so nothing changed. Ask to change the text if you want it reworded.`), { copy: true });
      const next = { ...after };
      delete next.workspace; delete next.subject; delete next.tweets; delete next.photo; delete next.listSlides; delete next.carousel;
      await Brief().applySlideEdit(next, { slot, ops, photo, missed });
      entry.ops = ops;
      entry.after = { option: { ...clone(next), photo }, slot };
      entry.before.option.photo = design.photo || null;
      entry.sigAfter = signature();
      historyOf(s).push(entry);
      busy = false;
      els.input.value = '';
      grow();
      // A photo that did not go on while the other changes did: said, as a warning.
      const extra = [...(patch.notes || []), ...missed].filter(Boolean).join(' ');
      setStatus(missed.length ? 'warn' : 'good', `${entry.reply || 'Done.'}${extra ? ` ${extra}` : ''}`);
      Brief()?.announce?.(`${entry.reply || 'Done.'} Undo is in the edit list.`);
      track(entry, patch);
    } catch (error) {
      busy = false;
      setStatus('warn', error.message || 'That edit could not be applied.');
    }
  }

  function track(entry, patch) {
    try {
      const s = session();
      window.FrameUpTrack?.track?.('generate', { tool: { instagram: 'social', youtube: 'youtube', newsletter: 'newsletter' }[s?.ws] || 'other', action: 'brief-edit', label: optionNow()?.label || '', meta: { from: s?.fromCanvas ? 'canvas' : 'brief', ws: s?.ws, kind: Core().kindOf(entry.ops), engine: patch.engine || 'ai', tier: patch.tier || 'free', ms: patch.ms || entry.ms || 0, costUsd: patch.costUsd || 0 } });
    } catch (error) { /* tracking never blocks */ }
  }

  function takeOffer() {
    if (!offer || busy) return;
    const now = designNow();
    if (!now) return;
    const chosen = offer;
    offer = null;
    // An offer made for another slide is not applied to this one.
    if ((now.slot ?? null) !== (chosen.slot ?? null)) { setStatus('info', 'That suggestion was for another slide. Ask again here.'); return; }
    applyPatch({ instruction: chosen.label, design: now.design, fromCanvas: now.fromCanvas, patch: { ops: chosen.ops, reply: `${chosen.label.replace(/^Switch to /, 'Switched to ')}.`, engine: 'ai' }, slot: now.slot ?? null });
  }

  // ─── Carousel slides: kept so Undo can put them back ─────────────────────
  function snapshotSlides(count) {
    try {
      const slides = window.FrameUpEditorBridge?.instagramSlideStates || [];
      return slides.slice(1, 1 + count).map((slide, i) => ({ index: i + 1, state: cloneDesignValue(slide) }));
    } catch (error) { return []; }
  }
  function restoreSlides(saved) {
    try {
      const slides = window.FrameUpEditorBridge?.instagramSlideStates || [];
      saved.forEach(({ index, state: snap }) => {
        const target = slides[index];
        if (!target) return;
        Object.keys(target).forEach(key => { if (!(key in snap)) delete target[key]; });
        Object.assign(target, cloneDesignValue(snap));
      });
      if (typeof updateInstagramSlideNavigation === 'function') updateInstagramSlideNavigation();
      return true;
    } catch (error) { return false; }
  }

  // ─── Undo one edit ───────────────────────────────────────────────────────
  // The newest: the editor's own Undo when nothing changed since (Redo then
  // works too), else the design before it as a new step. An older one: the
  // later edits re-applied without it, unless a later edit builds on it
  // (another template or option, a carousel): then back to just before it.
  async function undoEntry(id) {
    const s = session();
    const list = historyOf(s);
    const k = list.findIndex(entry => entry.id === id && !entry.undone);
    if (k < 0 || busy) return;
    const entry = list[k];
    if (entry.slot != null) { await undoSlideEntry(entry, list); return; }
    // Slide 1's edits (another slide's edits have their own undo).
    const live = list.filter(e => !e.undone && e.slot == null);
    const newest = live[live.length - 1] === entry;
    busy = true;
    setStatus('busy', 'Undoing…');
    try {
      if (entry.slidesBefore) {
        restoreSlides(entry.slidesBefore);
        if (entry.firstBefore) {
          const back = { ...clone(entry.firstBefore) };
          delete back.workspace; delete back.subject; delete back.tweets; delete back.photo;
          await Brief().applyEdit(back, { reason: 'ai-edit-undo' });
        }
        entry.undone = true;
      } else if (newest && entry.sigAfter && signature() === entry.sigAfter && typeof undoDesign === 'function') {
        undoDesign();
        entry.undone = true;
        restoreSession(entry.before);
      } else {
        const later = live.slice(live.indexOf(entry) + 1);
        const structural = op => ['template', 'option', 'slides', 'scene'].includes(op.op);
        const replay = !later.length || (!entry.ops.some(structural) && !later.some(e => e.ops.some(structural) || e.slidesBefore));
        let design = clone(entry.before.option);
        let photoIndex = entry.before.photoIndex;
        if (replay) {
          later.forEach(e => {
            design = Core().applyEditPatch(design.template, design, e.ops.filter(op => op.op !== 'photo'));
            if (e.after && e.ops.some(op => op.op === 'photo')) photoIndex = e.after.photoIndex;
          });
        } else {
          later.forEach(e => { e.undone = true; });
        }
        if (s.current !== entry.before.current && s.options[entry.before.current]) await Brief().pick(entry.before.current);
        await Brief().applyEdit(design, { photoIndex, reason: 'ai-edit-undo' });
        entry.undone = true;
        later.forEach(e => { if (!e.undone) e.sigAfter = ''; });
      }
      busy = false;
      setStatus('good', `Undid "${Core().summary(entry.ops, entry.instruction)}".`);
      Brief()?.announce?.('Undone.');
    } catch (error) {
      busy = false;
      setStatus('warn', error.message || 'That edit could not be undone.');
    }
  }
  // An edit made on another slide: the editor's own Undo when it is the
  // newest there and nothing changed since, else that slide goes back to
  // just before it (that slide's later edits go with it).
  async function undoSlideEntry(entry, list) {
    const same = list.filter(e => !e.undone && e.slot === entry.slot);
    const newest = same[same.length - 1] === entry;
    busy = true;
    setStatus('busy', 'Undoing…');
    try {
      if (newest && entry.sigAfter && Brief()?.slideScope?.()?.slot === entry.slot && signature() === entry.sigAfter && typeof undoDesign === 'function') {
        undoDesign();
        Brief()?.paint?.();
      } else {
        same.slice(same.indexOf(entry) + 1).forEach(e => { e.undone = true; });
        const back = clone(entry.before.option);
        const photo = back.photo || null;
        delete back.photo;
        await Brief().applySlideEdit(back, { slot: entry.slot, photo });
      }
      entry.undone = true;
      busy = false;
      setStatus('good', `Undid "${Core().summary(entry.ops, entry.instruction)}".`);
      Brief()?.announce?.('Undone.');
    } catch (error) {
      busy = false;
      setStatus('warn', error.message || 'That edit could not be undone.');
    }
  }
  function restoreSession(snapshot) {
    const s = session();
    if (!s || !snapshot || snapshot.slot != null) return;
    s.options[snapshot.current] = clone(snapshot.option);
    if (Number.isInteger(snapshot.photoIndex)) s.photoIndex = snapshot.photoIndex;
    delete s.thumbs[snapshot.current];
  }

  // The editor's own Undo / Redo: keep the list in step with the canvas.
  function followEditorHistory() {
    setTimeout(() => {
      const s = session();
      if (!s) return;
      const sig = signature();
      const list = historyOf(s);
      const live = list.filter(e => !e.undone);
      const last = live[live.length - 1];
      if (last && last.sigBefore && sig === last.sigBefore && sig !== last.sigAfter) { last.undone = true; restoreSession(last.before); paint(); return; }
      const redone = list.find(e => e.undone && e.sigAfter && e.sigAfter === sig);
      if (redone && redone.after) { redone.undone = false; restoreSession({ ...redone.after, current: redone.before.current }); paint(); }
    }, 700);
  }
  document.addEventListener('click', event => { if (event.target.closest?.('[data-history]')) followEditorHistory(); });
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && /^[zy]$/i.test(event.key || '') && !event.target.closest?.('input, textarea, select, [contenteditable="true"]')) followEditorHistory();
  });

  function focus() {
    paint();
    requestAnimationFrame(() => { els?.input?.focus({ preventScroll: false }); els?.box?.scrollIntoView?.({ block: 'nearest' }); });
  }

  window.FrameUpBriefEdit = Object.freeze({
    paint, focus, run, readCanvas, canEditCanvas, designNow, busy: () => busy,
    history: () => historyOf(session()).map(e => ({ id: e.id, instruction: e.instruction, reply: e.reply, ops: e.ops, undone: Boolean(e.undone), engine: e.engine })),
    undo: id => undoEntry(id),
    status: () => ({ ...status }),
    offer: () => (offer ? { ...offer } : null),
  });
  // The strip's "Edit with AI" can show now.
  try { Brief()?.refresh?.(); } catch (error) { /* the brief box mounts it later */ }
})();
