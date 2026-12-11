// FrameUp Assistant: the editor chat that replaces the brief box's composer.
//
//   Where    inside the Design from a brief dock (frameup-brief.js): the chat
//            thread at the top, the design's alternatives / slides under it,
//            the message box pinned at the bottom. The strip over the canvas
//            says "Ask FrameUp…" and opens it.
//   Talks    POST /api/assistant (netlify/functions/assistant.js): Claude
//            through the Vercel AI Gateway, FrameUp context always on.
//   Tools    run here, on the existing pipelines, so their checks, $0 local
//            edits, free mode and Undo all still apply:
//              design_from_brief   FrameUpBrief.start (the brief's own design)
//              edit_design         FrameUpBriefEdit.run (Edit with AI)
//              try_another_option  FrameUpBrief.edit.pick
//              undo_last_change    FrameUpBriefEdit.undo
//              set_post_type       the Post type / Newsletter asset select
//              read_canvas, check_design
//   Free     AI paused or off: the message goes straight to the brief (no
//            design yet) or to Edit with AI's rules, and the chat says so.
//   History  per editor in sessionStorage (this tab only), cleared by New chat.
//   Off      ?assistant=off (kept in localStorage; ?assistant=on undoes it):
//            today's brief box, untouched.
(() => {
  'use strict';

  const VERSION = '2026-12-11';
  const API = '/api/assistant';
  const STORE = 'frameup.assistant.v1';
  const MODEL_KEY = 'frameup.assistant.model';
  const FLAG_KEY = 'frameup.assistant';
  const MAX_TURNS = 8;          // model calls per message (the server stops tools after 6 rounds)
  const MAX_INPUT = 4000;
  const TIMEOUT_MS = 60000;
  const EDITORS = new Set(['instagram', 'youtube', 'newsletter']);
  const EDITOR_NAMES = { instagram: 'Social Media', youtube: 'YouTube', newsletter: 'Newsletter' };
  const TYPE_SELECT = { instagram: 'instagram-post-type-select', newsletter: 'newsletter-asset-select', youtube: 'youtube-variation-select' };

  // ─── On / off ────────────────────────────────────────────────────────────
  function enabled() {
    try {
      const q = new URLSearchParams(location.search).get('assistant');
      if (q === 'off' || q === 'on') localStorage.setItem(FLAG_KEY, q);
      return localStorage.getItem(FLAG_KEY) !== 'off';
    } catch (error) { return true; }
  }
  if (!enabled()) { delete document.documentElement.dataset.assistant; return; }
  document.documentElement.dataset.assistant = 'on';

  const Brief = () => window.FrameUpBrief;
  const Edit = () => window.FrameUpBriefEdit;
  const page = () => document.body?.dataset.currentPage || '';
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const ICON = {
    send: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    stop: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>',
    undo: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>',
    alert: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 8v5M12 16.5v.5"/><circle cx="12" cy="12" r="9"/></svg>',
  };

  // ─── State: one conversation per editor ──────────────────────────────────
  // messages: the API conversation (assistant turns kept exactly as returned).
  // log: what the chat shows ({ kind: 'user' | 'reply' | 'action' | 'note', text, ok, undo }).
  let chats = {};
  try { chats = JSON.parse(sessionStorage.getItem(STORE) || '{}') || {}; } catch (error) { chats = {}; }
  const chat = (ws = page()) => (chats[ws] ||= { messages: [], log: [] });
  const save = () => { try { sessionStorage.setItem(STORE, JSON.stringify(chats)); } catch (error) { /* full: the chat stays in memory */ } };
  let model = 'sonnet';
  try { model = localStorage.getItem(MODEL_KEY) === 'opus' ? 'opus' : 'sonnet'; } catch (error) { /* storage off */ }
  let busy = false;
  let controller = null;
  let stopped = false;
  let els = null;

  // ─── Markdown (a small, safe subset: bold, line breaks, bullets) ─────────
  function md(text) {
    const lines = esc(text).split('\n');
    const out = [];
    let list = null;
    for (const line of lines) {
      const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
      const inline = s => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      if (bullet) { (list ||= []).push(`<li>${inline(bullet[1])}</li>`); continue; }
      if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
      if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push(`<ul>${list.join('')}</ul>`);
    return out.join('');
  }

  // ─── The page ────────────────────────────────────────────────────────────
  function starters(ws) {
    const has = Boolean(Brief()?.session?.()) || Boolean(Edit()?.canEditCanvas?.());
    const make = ws === 'youtube' ? 'Make a thumbnail: ' : ws === 'newsletter' ? 'Make a feature image: ' : 'Make a post: ';
    return has
      ? [['Make the headline shorter', true], ['Use the team’s colours', true], ['Check it against the ES rules', true], [make, false]]
      : [[make, false], ['What can you make here?', true], ['Make a carousel from this list: ', false]];
  }
  function build(dock) {
    const head = dock.querySelector('.fu-brief-dock__head');
    const title = dock.querySelector('#fu-brief-title');
    const body = dock.querySelector('.fu-brief-dock__body');
    if (!head || !title || !body) return null;
    title.textContent = 'FrameUp Assistant';
    // Title with "Powered by Claude" under it, in the title's place.
    const titles = document.createElement('div');
    titles.className = 'fua__titles';
    title.before(titles);
    titles.appendChild(title);
    const by = document.createElement('span');
    by.className = 'fua__by';
    by.textContent = 'Powered by Claude';
    titles.appendChild(by);
    const fresh = document.createElement('button');
    fresh.type = 'button';
    fresh.className = 'fu-brief__x fua__new';
    fresh.setAttribute('aria-label', 'New chat');
    fresh.title = 'New chat';
    fresh.innerHTML = ICON.plus;
    head.querySelector('[data-brief="close"]')?.before(fresh);

    const thread = document.createElement('section');
    thread.className = 'fua';
    thread.setAttribute('aria-label', 'Chat with FrameUp Assistant');
    thread.innerHTML = `
      <div class="fua__intro">
        <p class="fua__hello">Tell me what to make or change.</p>
        <p class="fua__sub">I design with the ES templates and rules, and every change can be undone.</p>
        <div class="fua__starters" role="group" aria-label="Ideas"></div>
      </div>
      <ol class="fua__log" aria-live="polite" aria-relevant="additions"></ol>
      <p class="fua__working" hidden><span class="fu-brief__spinner" aria-hidden="true"></span><span class="fua__working-text">Thinking…</span></p>`;
    body.prepend(thread);

    const form = document.createElement('form');
    form.className = 'fua__composer';
    form.noValidate = true;
    form.innerHTML = `
      <label class="fu-brief__sr" for="fua-input">Message FrameUp Assistant</label>
      <div class="fua__field">
        <textarea id="fua-input" class="fua__input" rows="1" maxlength="${MAX_INPUT}" placeholder="Ask FrameUp to design or change this post…" autocomplete="off" spellcheck="true"></textarea>
        <div class="fua__foot">
          <label class="fu-brief__sr" for="fua-model">Model</label>
          <span class="fua__model-wrap">
            <select id="fua-model" class="fua__model" title="Sonnet is quick for most things; Opus is best for big redesigns">
              <option value="sonnet">Claude Sonnet 5.5</option>
              <option value="opus">Claude Opus 5.5</option>
            </select>
          </span>
          <span class="fua__hint">Enter to send · Shift + Enter for a new line</span>
          <button type="button" class="fua__stop" hidden aria-label="Stop">${ICON.stop}</button>
          <button type="submit" class="fua__send" aria-label="Send" title="Send (Enter)">${ICON.send}</button>
        </div>
      </div>`;
    dock.appendChild(form);

    const q = sel => dock.querySelector(sel);
    const e = {
      dock, thread, form, intro: q('.fua__intro'), starters: q('.fua__starters'), log: q('.fua__log'),
      working: q('.fua__working'), workingText: q('.fua__working-text'),
      input: q('.fua__input'), send: q('.fua__send'), stop: q('.fua__stop'), model: q('.fua__model'), fresh,
    };
    e.model.value = model;
    e.model.addEventListener('change', () => { model = e.model.value === 'opus' ? 'opus' : 'sonnet'; try { localStorage.setItem(MODEL_KEY, model); } catch (error) { /* storage off */ } });
    form.addEventListener('submit', event => { event.preventDefault(); submit(); });
    e.input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); Brief()?.close?.(); }
    });
    e.input.addEventListener('input', grow);
    e.stop.addEventListener('click', stop);
    fresh.addEventListener('click', () => { if (busy) return; chats[page()] = { messages: [], log: [] }; save(); paint(); focus(); });
    e.starters.addEventListener('click', event => {
      const chip = event.target.closest('[data-start]');
      if (!chip) return;
      const text = chip.dataset.start;
      if (chip.dataset.send === '1') { submit(text); return; }
      e.input.value = text;
      grow();
      e.input.focus();
      e.input.setSelectionRange(text.length, text.length);
    });
    e.log.addEventListener('click', event => {
      const btn = event.target.closest('[data-undo]');
      if (btn) undoTurn(btn.dataset.undo, btn);
    });
    return e;
  }
  function grow() {
    if (!els) return;
    els.input.style.height = 'auto';
    els.input.style.height = `${Math.min(els.input.scrollHeight, 160)}px`;
  }
  function paint() {
    if (!els) return;
    const c = chat();
    els.intro.hidden = c.log.length > 0;
    els.starters.innerHTML = starters(page()).map(([text, send]) => `<button type="button" class="fu-brief__chip-btn" data-start="${esc(text)}" data-send="${send ? 1 : 0}">${esc(text.replace(/:\s*$/, '…'))}</button>`).join('');
    els.log.innerHTML = c.log.map((item, i) => {
      if (item.kind === 'user') return `<li class="fua__msg fua__msg--user"><div class="fua__bubble">${esc(item.text).replace(/\n/g, '<br>')}</div></li>`;
      if (item.kind === 'reply') return `<li class="fua__msg fua__msg--reply">${md(item.text)}</li>`;
      if (item.kind === 'action') {
        const undo = item.undo?.length && !item.undone ? `<button type="button" class="fu-brief__btn is-quiet fua__undo" data-undo="${i}" aria-label="Undo: ${esc(item.text)}">${ICON.undo}<span>Undo</span></button>` : '';
        return `<li class="fua__action" data-ok="${item.ok ? 1 : 0}"><span class="fua__action-icon">${item.ok ? ICON.check : ICON.alert}</span><span class="fua__action-text">${esc(item.text)}${item.undone ? ' <em>(undone)</em>' : ''}</span>${undo}</li>`;
      }
      return `<li class="fua__note">${esc(item.text)}</li>`;
    }).join('');
    els.working.hidden = !busy;
    els.send.hidden = busy;
    els.stop.hidden = !busy;
    els.input.disabled = false;
    els.send.disabled = busy;
    els.fresh.disabled = busy || !c.log.length;
    requestAnimationFrame(() => { const body = els.dock.querySelector('.fu-brief-dock__body'); if (body && busy) body.scrollTop = els.thread.offsetTop + els.thread.offsetHeight - body.clientHeight + 24; });
  }
  const working = text => { if (els) { els.workingText.textContent = text; els.working.hidden = false; } };
  function focus() {
    if (!els) mountUi();
    if (!els) return;
    els.input.focus({ preventScroll: true });
  }

  // ─── Canvas helpers ──────────────────────────────────────────────────────
  function postType(ws = page()) {
    const select = document.getElementById(TYPE_SELECT[ws] || '');
    return select ? clean(select.options[select.selectedIndex]?.textContent) : '';
  }
  function canvasLine() {
    const ws = page();
    const s = Brief()?.session?.();
    const editable = Boolean(s && s.ws === ws) || Boolean(Edit()?.canEditCanvas?.());
    return `[Open now: ${EDITOR_NAMES[ws] || ws} editor · ${postType(ws) || 'template'}${editable ? '' : ' · not editable with edit_design'}]`;
  }
  async function idle(ms = 90000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (!Brief()?.running?.() && !Brief()?.edit?.busy?.() && !Edit()?.busy?.()) return true;
      await sleep(150);
    }
    return false;
  }
  function fieldsOf(option) {
    const out = {};
    Object.entries(option?.fields || {}).forEach(([key, value]) => {
      if (typeof value === 'string' && value.trim()) out[key] = value.slice(0, 300);
      else if (Array.isArray(value)) out[key] = value.map(v => (typeof v === 'string' ? v : clean(JSON.stringify(v)))).join(' | ').slice(0, 400);
    });
    return out;
  }
  // A design session for Edit with AI on the open design (made here, or opened from the canvas).
  async function ensureSession() {
    const ws = page();
    const s = Brief()?.session?.();
    if (s && s.ws === ws && s.options?.length) return { ok: true };
    if (!Edit()?.canEditCanvas?.()) return { ok: false, error: `The ${postType(ws) || 'template'} on the canvas can't be changed here. Change it in the right panel, or make a new design.` };
    await Brief().edit.editCanvas();
    await Brief().edit.ready?.().catch?.(() => {});
    return Brief()?.session?.() ? { ok: true } : { ok: false, error: 'The design on the canvas could not be read.' };
  }

  // ─── Tools ───────────────────────────────────────────────────────────────
  const TOOLS = {
    async read_canvas() {
      const ws = page();
      const s = Brief()?.session?.();
      const read = Edit()?.readCanvas?.();
      const option = s && s.ws === ws ? s.options[s.current >= 0 ? s.current : 0] : read?.option;
      return {
        ok: true, editor: EDITOR_NAMES[ws] || ws, template: postType(ws) || option?.label || '',
        editable: Boolean(s && s.ws === ws) || Boolean(Edit()?.canEditCanvas?.()),
        text: fieldsOf(option),
        alternatives: s && s.ws === ws && !s.fromCanvas ? s.options.map(o => o.label) : [],
        photo: Boolean(s?.photos?.length || read?.photos?.length),
      };
    },
    async design_from_brief({ brief }) {
      const text = String(brief || '').trim();
      if (text.length < 3) return { ok: false, error: 'The brief is too short.' };
      if (!EDITORS.has(page())) return { ok: false, error: 'Open the Social Media, YouTube or Newsletter editor first.' };
      working('Designing… this takes 10 to 30 seconds');
      const made = await Brief().start({ brief: text.slice(0, MAX_INPUT) });
      await idle();
      const s = Brief()?.session?.();
      if (!made || !s) return { ok: false, error: 'No design was made. The brief panel says why.' };
      const option = s.options[s.current] || s.options[0];
      return { ok: true, made: option?.label || 'a design', alternatives: s.options.map(o => o.label), notes: (s.notes || []).map(n => (typeof n === 'string' ? n : n?.text || '')).filter(Boolean).slice(0, 4), text: fieldsOf(option), summary: `Made a ${option?.label || 'design'}` };
    },
    async edit_design({ instruction }) {
      const text = clean(instruction).slice(0, 400);
      if (!text) return { ok: false, error: 'No instruction.' };
      const ready = await ensureSession();
      if (!ready.ok) return ready;
      await idle();
      const E = Edit();
      const before = new Set(E.history().map(entry => entry.id));
      E.paint?.();
      working(`Working on it: ${text.slice(0, 60)}`);
      await E.run(text);
      await idle();
      const added = E.history().filter(entry => !before.has(entry.id) && !entry.undone);
      const status = E.status?.() || {};
      const offer = E.offer?.();
      if (added.length) return { ok: true, done: added.map(entry => entry.reply || entry.instruction).join(' '), undo: added.map(entry => entry.id), summary: text };
      return { ok: false, error: status.text || 'Nothing changed.', ...(offer ? { offer: offer.label } : {}) };
    },
    async try_another_option() {
      const s = Brief()?.session?.();
      if (!s || s.fromCanvas || s.options.length < 2) return { ok: false, error: 'There are no alternatives for this design.' };
      await idle();
      const next = (s.current + 1) % s.options.length;
      await Brief().edit.pick(next);
      await idle();
      return { ok: true, opened: s.options[next].label, summary: `Opened ${s.options[next].label}` };
    },
    async undo_last_change() {
      const list = (Edit()?.history?.() || []).filter(entry => !entry.undone);
      const last = list[list.length - 1];
      if (!last) return { ok: false, error: 'There is no change to undo. The Undo button at the top undoes anything else.' };
      await Edit().undo(last.id);
      await idle();
      return { ok: true, undone: last.instruction, summary: `Undid: ${last.instruction}` };
    },
    async set_post_type({ name }) {
      const ws = page();
      const select = document.getElementById(TYPE_SELECT[ws] || '');
      if (!select) return { ok: false, error: 'This editor has no template list.' };
      const want = clean(name).toLowerCase();
      const options = [...select.options].filter(o => !o.disabled && o.value);
      const match = options.find(o => clean(o.textContent).toLowerCase() === want) || options.find(o => clean(o.textContent).toLowerCase().includes(want));
      if (!want || !match) return { ok: false, error: 'No template by that name.', available: options.map(o => clean(o.textContent)).slice(0, 60) };
      select.value = match.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      try { window.syncAllCustomSelects?.(); } catch (error) { /* the styled menu follows on its next paint */ }
      await sleep(300);
      return { ok: true, template: clean(match.textContent), summary: `Switched to ${clean(match.textContent)}` };
    },
    async check_design() {
      const ws = page();
      const s = Brief()?.session?.();
      const option = s && s.ws === ws ? s.options[s.current >= 0 ? s.current : 0] : Edit()?.readCanvas?.()?.option;
      const A = window.FrameUpBriefApply;
      if (!option || !A?.checks) return { ok: false, error: 'This design can\'t be checked automatically. Look over it in Safe zones view.' };
      const problems = (A.checks(ws, option) || []).map(p => (typeof p === 'string' ? p : p?.message || p?.text || clean(JSON.stringify(p)))).slice(0, 10);
      return { ok: true, problems, summary: problems.length ? `${problems.length} thing${problems.length > 1 ? 's' : ''} to fix` : 'Passes the ES checks' };
    },
  };
  const ACTION_LABEL = {
    read_canvas: () => '', check_design: out => out.summary || 'Checked the design',
    design_from_brief: out => out.summary || 'Made a design', edit_design: out => out.done || out.summary || 'Changed the design',
    try_another_option: out => out.summary, undo_last_change: out => out.summary, set_post_type: out => out.summary,
  };
  async function runTool(block) {
    const fn = TOOLS[block.name];
    if (!fn) return { ok: false, error: 'Unknown tool.' };
    try { return await fn(block.input && typeof block.input === 'object' ? block.input : {}); } catch (error) {
      return { ok: false, error: String(error?.message || 'That did not work.').slice(0, 200) };
    }
  }

  // ─── The conversation ────────────────────────────────────────────────────
  // transport: tests (scripts/check-assistant.mjs) put a fake /api/assistant here.
  let transport = null;
  async function ask(messages, signal) {
    const doFetch = transport || window.ESAuth?.fetchWithAuth || fetch;
    const release = window.FrameUpUpdate?.markBusy?.('assistant');
    try {
      const response = await doFetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ messages, model, workspace: page() }), signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error || 'The assistant had a problem. Try again in a moment.'), { status: response.status, retryable: data.retryable === true });
      return data;
    } finally { release?.(); }
  }
  function note(text) { chat().log.push({ kind: 'note', text }); save(); paint(); }

  // AI paused / off: the words go to the brief (no design yet) or to Edit with
  // AI's own rules, which work without AI.
  async function freeRun(text, why) {
    const s = Brief()?.session?.();
    const ws = page();
    note(why);
    const hasDesign = (s && s.ws === ws) || Edit()?.canEditCanvas?.();
    const out = hasDesign && text.length <= 400 ? await TOOLS.edit_design({ instruction: text }) : await TOOLS.design_from_brief({ brief: text });
    chat().log.push({ kind: 'action', ok: out.ok, text: out.ok ? (ACTION_LABEL[hasDesign && text.length <= 400 ? 'edit_design' : 'design_from_brief'](out)) : out.error, undo: out.undo || null });
    save();
  }

  async function submit(raw) {
    if (!els) return;
    const text = String(raw ?? els.input.value).trim().slice(0, MAX_INPUT);
    if (!text || busy) return;
    if (!EDITORS.has(page())) { note('Open the Social Media, YouTube or Newsletter editor to design.'); return; }
    els.input.value = '';
    grow();
    const c = chat();
    const ws = page();
    c.log.push({ kind: 'user', text });
    c.messages.push({ role: 'user', content: [{ type: 'text', text: `${text}\n\n${canvasLine()}` }] });
    busy = true;
    stopped = false;
    save();
    paint();
    working('Thinking…');
    try {
      for (let turn = 0; turn < MAX_TURNS && !stopped; turn++) {
        controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        let data;
        try { data = await ask(c.messages, controller.signal); } finally { clearTimeout(timer); }
        if (stopped || page() !== ws) break;
        if (data.mode === 'free' || data.mode === 'off') {
          c.messages.pop();
          await freeRun(text, data.reply || 'AI is paused, so I used the design rules instead.');
          break;
        }
        const content = Array.isArray(data.content) ? data.content : [];
        c.messages.push({ role: 'assistant', content });
        const words = content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
        if (words) c.log.push({ kind: 'reply', text: words });
        save();
        paint();
        const calls = content.filter(b => b.type === 'tool_use');
        if (!calls.length) break;
        const results = [];
        for (const block of calls) {
          if (stopped) { results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify({ ok: false, error: 'Stopped by the person.' }), is_error: true }); continue; }
          working(block.name === 'design_from_brief' ? 'Designing…' : block.name === 'read_canvas' || block.name === 'check_design' ? 'Looking at the design…' : 'Working on the canvas…');
          const out = await runTool(block);
          const label = out.ok ? ACTION_LABEL[block.name]?.(out) : out.error;
          if (label) c.log.push({ kind: 'action', ok: Boolean(out.ok), text: label, undo: out.undo || null });
          const { summary: _s, undo: _u, ...forModel } = out;
          results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(forModel).slice(0, 6000), ...(out.ok ? {} : { is_error: true }) });
          save();
          paint();
          working('Thinking…');
        }
        c.messages.push({ role: 'user', content: results });
        save();
      }
    } catch (error) {
      if (error?.name === 'AbortError') note(stopped ? 'Stopped.' : 'That took too long. Try again.');
      else note(error?.message || 'The assistant had a problem. Try again in a moment.');
      // The person's turn stays; a failed turn leaves no half reply behind.
      const last = c.messages[c.messages.length - 1];
      if (last?.role === 'assistant') c.messages.pop();
    } finally {
      busy = false;
      controller = null;
      save();
      paint();
      if (els && Brief()?.isOpen?.()) els.input.focus({ preventScroll: true });
    }
  }
  function stop() {
    stopped = true;
    controller?.abort();
  }
  // One action's Undo: its edits, newest first (Edit with AI's own per-edit undo).
  async function undoTurn(index, btn) {
    const item = chat().log[Number(index)];
    if (!item?.undo?.length || busy) return;
    btn.disabled = true;
    try {
      for (const id of [...item.undo].reverse()) await Edit()?.undo?.(id);
      await idle();
      item.undone = true;
      chat().messages.push({ role: 'user', content: [{ type: 'text', text: `[The person undid: ${item.text}]` }] });
      chat().messages.push({ role: 'assistant', content: [{ type: 'text', text: 'Undone.' }] });
    } catch (error) {
      note('That change could not be undone. Use Undo at the top.');
    }
    save();
    paint();
  }

  // ─── Mount into the brief dock ───────────────────────────────────────────
  function mountUi() {
    const dock = Brief()?.dock?.();
    if (!dock) return false;
    if (!els || els.dock !== dock) els = build(dock);
    if (!els) return false;
    paint();
    return true;
  }
  let lastWs = '';
  function watch() {
    const ws = page();
    if (ws !== lastWs) { lastWs = ws; if (els) paint(); }
  }
  (async () => {
    for (let i = 0; i < 600 && !mountUi(); i++) await sleep(100);
    try { Brief()?.edit?.refresh?.(); } catch (error) { /* repaints on the next change */ }
    new MutationObserver(watch).observe(document.body, { attributes: true, attributeFilter: ['data-current-page'] });
  })();

  window.FrameUpAssistant = Object.freeze({
    VERSION, enabled: () => true, focus, send: text => submit(text), stop,
    chat: () => JSON.parse(JSON.stringify(chat())), reset: () => { chats[page()] = { messages: [], log: [] }; save(); paint(); },
    busy: () => busy, _tools: TOOLS, _setTransport: fn => { transport = typeof fn === 'function' ? fn : null; },
  });
})();
