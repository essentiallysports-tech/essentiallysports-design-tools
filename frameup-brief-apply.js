// Design from a brief: put an option into the editor (frameup-brief.js loads
// this file into the editor page and into its hidden renderer frame).
//
// An option is { template, fields, lines, listicle, layout, sport, team }
// from /api/brief-design. Generate's ten Social templates go through the
// spec bridge (frameup-spec.js FrameUpSpec.apply: post type -> brand -> text
// -> photo -> render), so they open exactly as Generate's designs do. The
// Timeline and the two X post templates are filled here with the editor's own
// data models and sync functions. Newsletter and YouTube register appliers in
// APPLIERS. Every apply ends with the layout and colour option, then one render.
//
// It reads and writes the editor's globals (state, activeWorkspace, render…)
// the same way frameup-spec.js does; nothing here changes template code.
(() => {
  'use strict';

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const nextFrame = () => new Promise(resolve => {
    const timer = setTimeout(resolve, 60);
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
  });
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  // Editor helpers are top-level function declarations, so they live on window.
  const has = name => typeof window[name] === 'function';
  const call = (name, ...args) => { try { if (has(name)) return window[name](...args); } catch (error) { /* optional editor helper */ } return undefined; };

  // ─── Photos ───────────────────────────────────────────────────────────────
  async function setPhoto(photo) {
    let img = null;
    if (photo?.url) {
      try { img = await loadImageFromUrl(photo.url); } catch (error) { img = null; }
    }
    state.photo = img;
    state.photoName = img ? (photo.title || 'Photo') : '';
    // A face box (Newsroom's verified ES photo) moves the crop toward the face;
    // every other photo stays centred as before.
    const focus = img ? focusOffsets(img, photo?.focus) : null;
    state.photoOffsetX = focus ? focus.x : 0;
    state.photoOffsetY = focus ? focus.y : 0;
    state.photoScale = 1;
    call('saveMediaContext');
    call('syncPhotoControls');
    return img ? 'photo' : 'none';
  }

  // Offsets (-100..100, the editor's photo controls) that put a face box near
  // the middle of a 4:5 post (a little above centre for head room). A
  // positive offset moves the photo right / down, showing more of its left /
  // top. null without a usable box.
  function focusOffsets(img, box) {
    if (!Array.isArray(box) || box.length !== 4 || !img?.width || !img?.height) return null;
    const [bx, by, bw, bh] = box.map(n => Math.min(1, Math.max(0, Number(n) || 0)));
    if (!bw || !bh) return null;
    const frame = 1080 / 1350;
    const aspect = img.width / img.height;
    const axis = (centre, want, overflowShare) => (overflowShare > 0.001 ? Math.round(Math.max(-100, Math.min(100, ((want - centre) * 200) / overflowShare))) : 0);
    // Share of the drawn photo that falls outside the frame on each axis.
    const overX = aspect > frame ? 1 - frame / aspect : 0;
    const overY = aspect < frame ? 1 - aspect / frame : 0;
    return { x: axis(bx + bw / 2, 0.5, overX), y: axis(by + bh / 2, 0.4, overY) };
  }

  // After a template placed ctx.photo itself: crop it around its face box
  // (only when the placed photo IS that photo; nothing else changes).
  function focusPlacedPhoto(ctx) {
    const url = ctx?.photo?.url;
    if (!Array.isArray(ctx?.photo?.focus) || !url || !state.photo) return;
    let placed = '';
    try { placed = new URL(state.photo.src || '', window.location.href).href; } catch (error) { return; }
    let want = '';
    try { want = new URL(url, window.location.href).href; } catch (error) { return; }
    if (placed !== want) return;
    const focus = focusOffsets(state.photo, ctx.photo.focus);
    if (!focus) return;
    state.photoOffsetX = focus.x;
    state.photoOffsetY = focus.y;
    call('saveMediaContext');
    call('syncPhotoControls');
  }

  // ─── Social ───────────────────────────────────────────────────────────────
  const tweetCard = tweet => ({
    url: tweet.url || '',
    authorName: tweet.authorName || 'X User',
    handle: String(tweet.handle || '').replace(/^@/, ''),
    text: tweet.text || '',
    dateLabel: tweet.dateLabel || '',
    // Never the template's sample numbers on a real post.
    metrics: tweet.metrics || '',
    avatarDataUrl: tweet.avatarDataUrl || '',
    avatarUrl: tweet.avatarUrl || '',
    verified: Boolean(tweet.verified),
  });

  // A slide's own X posts: the server puts them on the option (a tweet card
  // on slide 4 shows slide 4's links); else the slide's links pick from the
  // fetched posts; else every fetched post (a one-slide brief).
  function slideTweets(option, ctx) {
    if (Array.isArray(option.tweets) && option.tweets.some(t => t && (t.text || t.url))) return option.tweets.filter(Boolean);
    const all = Array.isArray(ctx.tweets) ? ctx.tweets.filter(Boolean) : [];
    const links = Array.isArray(ctx.slideTweets) ? ctx.slideTweets : null;
    if (!links || !links.length) return all;
    const id = url => (String(url || '').match(/status(?:es)?\/(\d+)/) || [])[1] || String(url || '');
    const want = new Set(links.map(id));
    const mine = all.filter(t => want.has(id(t.url)));
    return mine.length ? mine : all;
  }

  function fillOwnSocial(option, ctx) {
    const f = option.fields || {};
    switch (option.template) {
      case 'asap-template-1':
        state.asapTemplate1Data = ESAsapTemplate1.normalizeData({ title: f.title, rows: (f.rows || []).map(text => ({ text })) });
        call('syncAsapTemplate1Controls');
        break;
      case 'twitter-quote': {
        const tweet = slideTweets(option, ctx)[0] || {};
        state.tweetQuote = { ...createTweetQuoteDefaults(), ...tweetCard(tweet), headline: f.headline || '' };
        call('syncTweetQuoteFields');
        break;
      }
      case 'twitter-multi': {
        const list = slideTweets(option, ctx).slice(0, 4).map(tweetCard);
        state.multiTweets = [0, 1, 2, 3].map(i => list[i] || null);
        state.multiTweetHeadline = f.headline || '';
        call('syncMultiTweetFields');
        break;
      }
      // Stat Table, Bullets + Photo, Three-Up Panels, Power Rankings Grid
      // (social-templates-4-editor.js): the data, then a photo per empty slot.
      // Quote Card: the people the slide's image note names (never printed).
      default: {
        // The note is the person's own ask, so it wins over the plan's people.
        const photo = option.directions?.photo || ctx.directions?.photo || null;
        const people = photo?.people || [];
        let f2 = option;
        if (option.template === 'quote-card') f2 = { ...option, fields: { ...f, people: (people.length ? people : (f.people || []).length ? f.people : [f.speaker]).filter(Boolean).slice(0, 2) } };
        // Stat Table: "(Highlight X in green)" on the slide, when the plan left it out.
        if (option.template === 'stat-table' && !f.highlight) {
          const want = highlightWanted(option, ctx);
          if (want) f2 = { ...option, fields: { ...f, highlight: { row: want.row || want.name || want.text, color: want.hex || want.color } } };
        }
        window.ESSocialTpl4?.applyBrief(f2, photo?.mood ? { ...ctx, photoMood: photo.mood } : ctx);
        break;
      }
    }
  }

  // "Highlight X in green" on a ranked list: that row gets a colour band.
  // From the plan's fields, the slide's directions, or the brief itself.
  function highlightWanted(option, ctx) {
    const pick = value => (Array.isArray(value) ? value.find(Boolean) : value) || null;
    const own = pick(option.listicle?.highlight) || pick(option.fields?.highlight) || pick(option.directions?.highlight) || pick(ctx.directions?.highlight);
    if (own) return own;
    // The whole brief only when it is one slide (a note on slide 4 never
    // colours a row on slide 2).
    const core = window.FrameUpBriefCore;
    const brief = String(ctx.brief || '');
    if (!core?.readDirections || (core.readSections && core.readSections(brief).length > 1)) return null;
    return pick(core.readDirections(brief).highlight);
  }
  function applyRowHighlight(option, ctx) {
    const T4 = window.ESSocialTemplates4;
    const want = highlightWanted(option, ctx);
    if (!T4 || !want) return;
    const key = option.template === 'listicle-type-1' ? 'listicleData' : 'listicleType2Data';
    const data = state[key];
    if (!data || !Array.isArray(data.rows)) return;
    const visible = data.rows.map(row => (row.hidden ? '' : row.entity));
    const at = T4.matchRow(visible, want.row || want.name || want.text);
    if (at < 0) return;
    const resolved = window.ESSocialTpl4?.highlightFrom?.({ row: visible[at], color: want.color || want.hex }, String(option.sport || '').toLowerCase());
    const color = want.hex || resolved?.color || T4.colorFor(want.color) || '';
    if (!color) return;
    state[key] = { ...data, rows: data.rows.map((row, i) => ({ ...row, highlight: i === at ? color : '' })) };
    call(option.template === 'listicle-type-1' ? 'syncListicleControls' : 'syncListicleType2Controls');
  }

  const PHOTO_OWN = new Set(['asap-template-1', 'twitter-quote', 'bullets-photo']);
  // Head-to-Head / Two-Person Quote draw a photo per person: side a in the
  // top slot (state.photo), side b in the bottom one (state.entityPhoto2).
  // Each verified photo goes to the side that names its person; a side with
  // no photo gets the template's stand-in (index.html drawDoubleEntityStandIn:
  // the side's team or an initials card), never someone else's photo.
  const TWO_PHOTO = new Set(['stats-double-ent', 'double-entity-quote']);
  // A name's words: accents off, lower case, a trailing suffix (Jr., Sr.,
  // II-V) dropped, so "Marvin Harrison Jr." is a Harrison.
  const NAME_SUFFIX = /^(jr|sr|ii|iii|iv|v)$/;
  const nameWords = name => {
    const words = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    while (words.length > 1 && NAME_SUFFIX.test(words[words.length - 1])) words.pop();
    return words;
  };
  const last = name => nameWords(name).pop() || '';
  const fullName = name => nameWords(name).join(' ');
  const sameSrc = (img, url) => {
    if (!img?.src || !url) return false;
    try { return img.src === new URL(url, typeof location !== 'undefined' ? location.href : 'http://localhost/').href; } catch (error) { return img.src === url; }
  };
  // The side (0 = a, 1 = b) whose name is this person's, else -1, by the
  // same rule as setTwoPhotos: a full name first, then the surname (accents
  // folded, a suffix left off: "Ronald Acuna" is "Ronald Acuña Jr."). A full
  // name sharing both sides' surname but naming neither is someone else.
  const sideIndex = (option, who) => {
    const names = [option?.fields?.a?.name, option?.fields?.b?.name];
    const sidesBy = key => names.map((n, i) => (n && key(n) && key(n) === key(who) ? i : -1)).filter(i => i >= 0);
    const full = sidesBy(fullName);
    if (full.length) return full[0];
    const sur = sidesBy(last);
    if (sur.length > 1 && nameWords(who).length > 1) return -1;
    return sur.length ? sur[0] : -1;
  };
  async function setTwoPhotos(option, ctx) {
    const f = option.fields || {};
    // A stand-in (a team or topic photo, not the person) never goes on a side.
    const people = [ctx.photo && !ctx.photoTopic ? { who: ctx.photoWho || ctx.subject || '', photo: ctx.photo } : null, ctx.sidePhoto ? { who: ctx.sidePhoto.who || '', photo: ctx.sidePhoto } : null].filter(Boolean);
    const names = [f.a?.name, f.b?.name];
    // Two passes (Jason vs Travis Kelce: each on his own side). First, a
    // person whose full name is a side's takes that side, and only that one.
    // Then the rest go by surname to a free side. A full name that shares the
    // surname of both sides but names neither ("Donna Kelce") is someone
    // else and goes nowhere; a bare surname ("Kelce") takes a free side.
    const sidesBy = (key, who) => names.map((n, i) => (n && key(n) && key(n) === key(who) ? i : -1)).filter(i => i >= 0);
    const slots = [null, null];
    const rest = people.filter(p => {
      const sides = sidesBy(fullName, p.who);
      if (!sides.length) return true;
      const at = sides.find(i => !slots[i]);
      if (at !== undefined) slots[at] = p.photo;
      return false;
    });
    rest.forEach(p => {
      const sides = sidesBy(last, p.who);
      if (sides.length > 1 && nameWords(p.who).length > 1) return;
      const at = sides.find(i => !slots[i]);
      if (at !== undefined) slots[at] = p.photo;
    });
    // A photo whose person is on neither side (a team, a nickname, someone
    // else) stays off the design, and a photo of this brief that an earlier
    // design left on a side it does not match comes off (audit 2026-12-04).
    const own = [ctx.photo, ctx.sidePhoto].filter(photo => photo?.url);
    const stale = img => own.some(photo => sameSrc(img, photo.url));
    let cleared = false;
    if (!slots[0] && stale(state.photo)) { state.photo = null; state.photoName = null; cleared = true; }
    if (!slots[1] && stale(state.entityPhoto2)) { state.entityPhoto2 = null; state.entityPhotoName2 = null; cleared = true; }
    const load = async photo => { if (!photo?.url) return null; try { return await loadImageFromUrl(photo.url); } catch (error) { return null; } };
    const [top, bottom] = await Promise.all(slots.map(load));
    if (top) { state.photo = top; state.photoName = slots[0].title || 'Photo'; state.photoOffsetX = 0; state.photoOffsetY = 0; state.photoScale = 1; }
    if (bottom) { state.entityPhoto2 = bottom; state.entityPhotoName2 = slots[1].title || 'Photo'; state.entityOffsetX2 = 0; state.entityOffsetY2 = 0; state.entityScale2 = 1; }
    if (!top && !bottom && !cleared) return;
    call('saveMediaContext');
    call('syncPhotoControls');
    call('syncEntityPhotoControls2');
  }

  // Two-photo Cover: a photo note naming two people ("IMAGE OF BOTH", "photo
  // of A and B"). The main photo (state.photo) is one person, ctx.sidePhoto
  // the other, both verified ES photos the server found for those names. The
  // canvas (index.html drawCoverTwoPhotos) draws them side by side or on a
  // diagonal while state.photo is still this photo; a swapped or removed main
  // photo is the single-photo Cover again. Anything missing or not matching
  // its person: nothing is set, the Cover keeps its one photo.
  async function setCoverTwo(option, ctx) {
    const plan = option.twoPhoto || {};
    const side = ctx.sidePhoto;
    if (!ctx.photo?.url || ctx.photoTopic || !side?.url || side.verified === false || !state.photo) return false;
    const names = [plan.left, plan.right];
    const at = who => names.findIndex(n => last(n) && last(n) === last(who));
    const mainAt = at(ctx.photoWho || ctx.subject);
    const sideAt = at(side.who);
    if (mainAt < 0 || sideAt < 0 || mainAt === sideAt) return false;
    let img = null;
    try { img = await loadImageFromUrl(side.url); } catch (error) { img = null; }
    if (!img) return false;
    const face = f => (f && Number.isFinite(f.x) && Number.isFinite(f.y) ? { x: f.x, y: f.y, h: Number(f.h) || 0 } : null);
    state.coverTwo = {
      photo: img,
      name: side.title || side.who || 'Photo',
      who: side.who || '',
      face: face(side.face),
      mainFace: face(ctx.photoFace),
      split: plan.split === 'diagonal' ? 'diagonal' : 'side',
      mainSide: mainAt === 0 ? 'left' : 'right',
      baseSrc: String(state.photo.src || ''),
    };
    return true;
  }

  // Long Quote: its name tag is the speaker (the template's default reads
  // "BY ES STAFF", which put a player's words under ES's name). The speaker
  // comes from the brief ("Mahomes on the locker room: "...""), the full name
  // when the design's subject shares the surname (audit 2026-12-04). It goes
  // to the spec bridge as fields.speaker (frameup-spec.js applyNameTag, the
  // same path as Generate's speaker). No speaker in the brief: a new design
  // gets the default tag back (a name typed for the last quote never stays);
  // an edit of a Long Quote (ctx.edit) keeps the name it has.
  function speakerOf(option, ctx) {
    const core = window.FrameUpBriefCore;
    if (!core?.readQuotes || !ctx.brief) return '';
    const quotes = core.readQuotes(String(ctx.brief)).filter(q => q.name && /^[A-Z]/.test(q.name));
    const text = squashText(option.fields?.text || (option.lines || []).join(' '));
    const own = quotes.find(q => text && (squashText(q.text).includes(text) || text.includes(squashText(q.text)))) || (quotes.length === 1 ? quotes[0] : null);
    if (!own) return '';
    const subject = clean(ctx.subject);
    // A surname alone becomes the subject's full name; a full name stays ("Travis Kelce" never "Jason Kelce").
    return subject && !clean(own.name).includes(' ') && last(subject) === last(own.name) ? subject : clean(own.name);
  }
  const squashText = value => String(value || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Only the brief's own speaker goes on the tag (never a name from elsewhere).
  function longQuoteFields(option, ctx) {
    const fields = { ...(option.fields || {}) };
    delete fields.speaker;
    const name = speakerOf(option, ctx).slice(0, 40);
    return name ? { ...fields, speaker: name } : fields;
  }

  async function applySocial(option, ctx) {
    const api = window.FrameUpSpec;
    if (!api) throw new Error('The editor is still loading. Try again in a moment.');
    const longQuote = option.template === 'long-quote';
    const spec = {
      postType: option.template,
      lines: Array.isArray(option.lines) ? option.lines : [],
      fields: longQuote ? longQuoteFields(option, ctx) : (option.fields || {}),
      // An edit of the Long Quote on the canvas keeps its name tag when the brief names nobody.
      keepName: longQuote && Boolean(ctx.edit) && activeWorkspace === 'instagram' && state.postType === 'long-quote',
      listicle: option.listicle || null,
      sport: option.sport || '',
      team: option.team || '',
      // A team chosen in Edit with AI ("switch to the Chiefs colours") wins over the brief.
      teamLocked: Boolean(ctx.teamLocked || option.teamLocked),
      brief: String(ctx.brief || '').slice(0, 600),
      hints: { person: ctx.subject || '', sport: option.sport || '', text: ctx.factsText || '' },
      photo: ctx.photo || null,
      photoFallback: ctx.photoFallback !== false,
    };
    // A design starts without the two-photo Cover; only a Cover option that
    // asks for it (option.twoPhoto, from the server) sets it again.
    state.coverTwo = null;
    if (api.SUPPORTED.includes(option.template)) {
      await api.apply(spec);
      focusPlacedPhoto(ctx);
      if (option.template === 'cover' && option.twoPhoto) await setCoverTwo(option, ctx);
      // The Head-to-Head's Team selects are not set from a brief. A team
      // picked there belongs to the player it was picked for (index.html
      // getDoubleEntityStandInTeam): new players get the initials card, and
      // an Edit with AI that keeps the players keeps their team.
      if (TWO_PHOTO.has(option.template)) await setTwoPhotos(option, ctx);
      if (option.template === 'listicle-type-1' || option.template === 'listicle-type-2') applyRowHighlight(option, ctx);
      return;
    }
    await api.ready();
    if (activeWorkspace !== 'instagram') activateWorkspace('instagram');
    const select = document.getElementById('instagram-post-type-select');
    if (select) select.value = option.template;
    switchInstagramPostType(option.template);
    api.brand?.(spec);
    fillOwnSocial(option, ctx);
    if (PHOTO_OWN.has(option.template)) await setPhoto(ctx.photo);
    call('saveTextContext');
  }

  // ─── Layout and colour options ───────────────────────────────────────────
  const LAYOUTS = {
    instagram: {
      cover: {
        stagger: () => { state.randomOffsets = (state.lines || []).map((_, i) => (i % 2 ? 32 : -32)); state.textBlockX = null; },
        aligned: () => { state.randomOffsets = (state.lines || []).map(() => 0); state.textBlockX = null; },
      },
      quote: {
        'logo-bottom': () => { state.quoteLogoPlacement = 'bottom'; },
        'logo-top': () => { state.quoteLogoPlacement = 'top-right'; },
      },
    },
  };

  function brandPalette() {
    const entry = typeof getBrandEntry === 'function' ? getBrandEntry(state.sport, state.team) : null;
    const palette = entry && typeof getPaletteForWorkspace === 'function' ? getPaletteForWorkspace(entry) : [];
    return { entry, palette };
  }

  function setPalette(index) {
    const { entry, palette } = brandPalette();
    if (!entry || !palette.length) return false;
    const i = Math.max(0, Math.min(palette.length - 1, Number(index) || 0));
    state.pillPaletteIdx = i;
    state.pillPalette = palette[i];
    call('renderPaletteRow', entry);
    return true;
  }

  function applyVariant(workspace, option, ctx) {
    const fx = LAYOUTS[workspace]?.[option.template]?.[option.layout];
    if (fx) fx();
    if ((workspace === 'instagram' && option.template === 'cover') || (workspace === 'youtube' && /^variation-/.test(option.template))) call('renderPillPositionControls');
    if (workspace === 'instagram' && option.template === 'quote') {
      const select = document.getElementById('quote-logo-placement');
      if (select) select.value = state.quoteLogoPlacement || 'bottom';
    }
    // Edit with AI: "darker" / "lighter" / "next" is picked from the team's
    // colours now on the design, then kept on the option as an index.
    const userPicked = Boolean(option.palettePick);
    if (option.palettePick) {
      const picked = pickPalette(option.palettePick);
      delete option.palettePick;
      if (Number.isInteger(picked)) { option.palette = picked; ctx = { ...ctx, palette: picked }; }
    }
    if (Number.isInteger(ctx.palette)) setPalette(ctx.palette);
    // Newsroom: the fan page's accent as the pill colour (only when ctx.colors
    // is set, so every other design and export is unchanged). ctx.colors is
    // only set for the hand-off's first design (frameup-brief.js clears it),
    // and a colour the editor or Edit with AI picks always wins.
    if (ctx.colors && !userPicked) applyPageColors(ctx.colors);
    call('syncAllCustomSelects');
  }

  function applyPageColors(colors) {
    const accent = /^#[0-9a-f]{6}$/i.test(String(colors?.accent || '')) ? String(colors.accent).toUpperCase() : '';
    if (!accent) return false;
    const l = luminance(accent);
    const ink = 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#FFFFFF' : '#000000';
    state.pillPalette = { background: accent, foreground: ink, mist: ink };
    return true;
  }

  // ─── Edit with AI: colour picks and the text position ────────────────────
  const luminance = hex => {
    const m = String(hex || '').replace('#', '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    if (!m) return 0.5;
    const f = v => { const c = parseInt(v, 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(m[1]) + 0.7152 * f(m[2]) + 0.0722 * f(m[3]);
  };
  // -> a palette index for darker | lighter | next | contrast (null: no team colours).
  function pickPalette(pick) {
    const { entry, palette } = brandPalette();
    if (!entry || !palette.length) return null;
    const now = Math.max(0, state.pillPaletteIdx || 0);
    const tint = pair => luminance(typeof getMistColorForPair === 'function' ? getMistColorForPair(pair, entry) : pair.mist) * 2 + luminance(pair.background);
    const score = {
      darker: pair => -tint(pair),
      lighter: pair => tint(pair),
      contrast: pair => (typeof contrastRatio === 'function' && typeof getTextColorForPair === 'function' ? contrastRatio(pair.background, getTextColorForPair(pair, entry)) : 0),
    }[pick];
    if (!score) return palette.length > 1 ? (now + 1) % palette.length : now;
    let best = now;
    palette.forEach((pair, i) => { if (score(pair) > score(palette[best]) + 1e-6) best = i; });
    return best;
  }
  const MOVABLE = template => template === 'cover' || /^variation-[123]$/.test(template);
  // top: under the ES logo; middle: centred; bottom: the template's default.
  function applyPosition(workspace, option) {
    const at = option.style?.position;
    if (!at || !MOVABLE(option.template) || !['instagram', 'youtube'].includes(workspace)) return false;
    const H = typeof getWorkspace === 'function' ? getWorkspace().height : 1350;
    const bounds = state.lastTextBounds;
    if (at === 'bottom') { state.textBlockY = null; state.textBlockUserMoved = false; return true; }
    if (at === 'top') state.textBlockY = workspace === 'instagram' ? 180 : 40;
    else if (bounds && bounds.h > 0) state.textBlockY = Math.round((H - bounds.h) / 2);
    else return false;
    state.textBlockUserMoved = true;
    return true;
  }

  // ─── Edit with AI: style edits in place ──────────────────────────────────
  // Line breaks, the text position, colours, the team, a layout or a photo
  // change only what they name on the design on screen (photo offsets, the
  // swipe button and other hand-made settings stay). Text and template edits
  // go through apply() like an option.
  const IN_PLACE = new Set(['reflow', 'position', 'palette', 'team', 'layout', 'photo']);
  const canApplyInPlace = ops => Array.isArray(ops) && ops.length > 0 && ops.every(op => IN_PLACE.has(op.op));
  async function applyInPlace(workspace, option, ops, ctx = {}) {
    if (!canApplyInPlace(ops)) return false;
    let problem = null;
    for (const op of ops) {
      if (op.op === 'reflow') {
        setLines(op.lines);
        const fx = LAYOUTS[workspace]?.[option.template]?.[option.layout || 'stagger'];
        if (fx) fx();
        call('renderPillPositionControls');
      } else if (op.op === 'team') {
        window.FrameUpSpec?.brand?.({ sport: op.sport || option.sport || '', team: op.team, teamLocked: true });
        setPalette(0);
      } else if (op.op === 'palette') {
        const index = Number.isInteger(op.index) ? op.index : pickPalette(op.pick);
        if (Number.isInteger(index)) { setPalette(index); option.palette = index; delete option.palettePick; }
      } else if (op.op === 'layout') {
        const fx = LAYOUTS[workspace]?.[option.template]?.[op.layout];
        if (fx) fx();
        if (workspace === 'instagram' && option.template === 'quote') {
          const select = document.getElementById('quote-logo-placement');
          if (select) select.value = state.quoteLogoPlacement || 'bottom';
        }
        call('renderPillPositionControls');
      } else if (op.op === 'photo' && ctx.photo?.url) {
        try {
          const placed = await swapPhoto(workspace, option, ctx.photo, { who: ctx.photoWho, topic: ctx.photoTopic });
          // Two-Person Quote / Head-to-Head: a photo of someone on neither
          // side changes nothing; say so rather than "swapped".
          if (!placed && workspace === 'instagram' && TWO_PHOTO.has(option.template)) {
            problem = new Error(ctx.photoWho && !ctx.photoTopic ? `Neither side here is ${ctx.photoWho}, so the photos stay. Use Swap photo to pick a side's photo.` : 'That photo is not of either person, so the photos stay. Use Swap photo to pick a side\'s photo.');
          }
        } catch (error) { problem = error; }
      }
    }
    call('syncAllCustomSelects');
    call('saveTextContext');
    render();
    call('flushPendingRender');
    if (ops.some(op => op.op === 'position') && applyPosition(workspace, option)) { call('saveTextContext'); render(); call('flushPendingRender'); }
    await nextFrame();
    // Only a photo was asked for and it did not change: the edit says why.
    if (problem && ops.every(op => op.op === 'photo')) throw problem;
    // Mixed with other changes (they stay): the caller hears why the photo did not.
    if (problem && Array.isArray(ctx.missed)) ctx.missed.push(problem.message);
    return true;
  }

  // ─── Apply ────────────────────────────────────────────────────────────────
  // Newsletter / YouTube add theirs: APPLIERS[workspace] = async (option, ctx) => {}.
  const APPLIERS = { instagram: applySocial };
  let queue = Promise.resolve();
  const serial = task => { const run = queue.then(task, task); queue = run.catch(() => {}); return run; };

  async function applyNow(option, ctx = {}) {
    const workspace = ctx.workspace || 'instagram';
    const applier = APPLIERS[workspace];
    if (!applier) throw new Error('Design from a brief is not available in this editor yet.');
    await applier(option, ctx);
    applyVariant(workspace, option, ctx);
    call('saveTextContext');
    render();
    call('flushPendingRender');
    // The text position needs the drawn block (its height): a second render.
    if (applyPosition(workspace, option)) { call('saveTextContext'); render(); call('flushPendingRender'); }
    await nextFrame();
  }
  const apply = (option, ctx) => serial(() => applyNow(option, ctx));

  // How many slides the carousel holds: the editor's own array, else the
  // shared rule (frameup-rules.js LIST.maxSlides), else 10.
  const carouselSize = () => {
    const states = window.FrameUpEditorBridge?.instagramSlideStates;
    if (Array.isArray(states) && states.length) return states.length;
    const n = Number(window.FrameUpRules?.LIST?.maxSlides);
    return Number.isInteger(n) && n >= 1 ? n : 10;
  };

  // A carousel brief ("SLIDE 1 …", "SLIDE 2 …"): slides 2..N go to the next
  // carousel slides in order (up to carouselSize()), then the editor
  // returns to the first one. ctxFor(i) -> the apply ctx for slide i (0-based
  // in the list); step(task) wraps each slide's apply in its own undo step.
  // -> how many slides were filled.
  // out (optional): out.slots = the slots designed, out.missed = the slots a
  // slide was meant for but could not be designed (they keep what they had).
  async function applySlides(slides, ctxFor, step = task => task(), out = null) {
    if (out) { out.slots = []; out.missed = []; }
    if (activeWorkspace !== 'instagram' || !has('switchInstagramSlide') || !Array.isArray(slides)) return 0;
    const room = Math.max(0, carouselSize() - 1);
    let filled = 0;
    for (const [i, slide] of slides.slice(0, room).entries()) {
      if (!slide?.option?.template) continue;
      // The server says which carousel slot each slide fills (1 = the second
      // slide); older replies fill them in order.
      const slot = Number.isInteger(slide.slot) && slide.slot >= 1 && slide.slot <= room ? slide.slot : i + 1;
      call('switchInstagramSlide', slot);
      try {
        // The slide's own directions (photo people and mood, highlight) and
        // X links from the server plan (shared contract): never printed, honoured.
        const base = ctxFor(i) || {};
        const ctx = { ...base, ...(slide.directions ? { directions: slide.directions } : {}), ...(Array.isArray(slide.tweets) && slide.tweets.length ? { slideTweets: slide.tweets } : {}) };
        await step(() => serial(() => applyNow(slide.option, ctx)));
        filled += 1;
        out?.slots.push(slot);
      } catch (error) { out?.missed.push(slot); /* that slide keeps what it had */ }
    }
    call('switchInstagramSlide', 0);
    return filled;
  }

  // A carousel brief that fills slides 1..N: the slides after it that still
  // hold an earlier design are emptied, each as its own undo step, and their
  // snapshots come back for "Put them back". -> [{ slot, snapshot }]
  async function clearSlidesAfter(lastSlot, step = task => task()) {
    const total = carouselSize();
    const slots = [];
    for (let slot = Math.max(1, lastSlot + 1); slot < total; slot += 1) slots.push(slot);
    return clearSlides(slots, step);
  }
  // The same for any slots (a gap the brief meant to fill but could not).
  async function clearSlides(slots, step = task => task()) {
    if (activeWorkspace !== 'instagram' || !has('switchInstagramSlide') || !has('resetInstagramSlide')) return [];
    const total = carouselSize();
    const cleared = [];
    for (const slot of [...new Set(slots || [])].filter(n => Number.isInteger(n) && n >= 1 && n < total).sort((a, b) => a - b)) {
      if (has('instagramSlideIsBlank') && call('instagramSlideIsBlank', window.FrameUpEditorBridge?.instagramSlideStates?.[slot])) continue;
      call('switchInstagramSlide', slot);
      let snapshot = null;
      try { await step(() => serial(async () => { snapshot = call('resetInstagramSlide'); })); } catch (error) { snapshot = null; }
      if (snapshot) cleared.push({ slot, snapshot });
    }
    call('switchInstagramSlide', 0);
    return cleared;
  }
  // Puts cleared slides back (each its own undo step), then returns to slide 1.
  async function putBackSlides(cleared, step = task => task()) {
    let back = 0;
    for (const { slot, snapshot } of cleared || []) {
      call('switchInstagramSlide', slot);
      try { await step(() => serial(async () => { if (call('restoreInstagramSlide', snapshot)) back += 1; })); } catch (error) { /* that slide stays empty */ }
    }
    call('switchInstagramSlide', 0);
    return back;
  }

  // A small picture of an option (the renderer frame calls this).
  const thumb = (option, ctx = {}, width = 360) => serial(async () => {
    await applyNow(option, ctx);
    // HTML widgets have no canvas picture.
    if (isHtml(ctx.workspace, option.template)) return null;
    // Logos and photos can land a moment later: give them a beat.
    await wait(60);
    render();
    call('flushPendingRender');
    const canvas = document.getElementById('preview');
    const out = document.createElement('canvas');
    out.width = width;
    out.height = Math.round(width * canvas.height / canvas.width);
    out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
    return { dataUrl: out.toDataURL('image/jpeg', 0.82), width: out.width, height: out.height };
  });

  // ─── What the design says now (kept or changed at export) ────────────────
  function currentText() {
    const out = [];
    const push = value => { const text = clean(value); if (text) out.push(text); };
    if (activeWorkspace === 'instagram') {
      switch (state.postType) {
        case 'player-stat-line': {
          const d = state.playerStatLineData || {};
          [d.firstName, d.lastName, d.opponent].forEach(push);
          (d.stats || []).slice(0, d.statCount || 7).forEach(stat => push(`${stat.value} ${stat.label}`));
          return out;
        }
        case 'team-record': push(state.teamRecordData?.record); push(state.teamRecordData?.subline); return out;
        case 'listicle-type-1':
        case 'listicle-type-2': {
          const d = state.postType === 'listicle-type-1' ? state.listicleData : state.listicleType2Data;
          push(d?.title);
          (d?.rows || []).filter(row => !row.hidden).forEach(row => [row.entity, row.metric1, row.metric2, row.subtitle].forEach(push));
          return out;
        }
        case 'asap-template-1': push(state.asapTemplate1Data?.title); (state.asapTemplate1Data?.rows || []).forEach(row => push(row.text)); return out;
        case 'twitter-quote': push(state.tweetQuote?.headline); push(state.tweetQuote?.url); return out;
        case 'twitter-multi': push(state.multiTweetHeadline); (state.multiTweets || []).forEach(t => push(t?.url)); return out;
        default:
          if (window.ESSocialTpl4?.isOwn(state.postType)) { window.ESSocialTpl4.textLines(state.postType).forEach(push); return out; }
          (state.lines || []).forEach(push); return out;
      }
    }
    if (typeof currentText.more?.[activeWorkspace] === 'function') return currentText.more[activeWorkspace]();
    (state.lines || []).forEach(push);
    return out;
  }
  currentText.more = {};

  // Where the design sits (a Social slide, a YouTube variation, a Newsletter asset).
  function placeKey() {
    if (activeWorkspace === 'instagram') return `instagram:${activeInstagramSlide}`;
    if (activeWorkspace === 'youtube') return `youtube:${activeYoutubeVariation}`;
    if (activeWorkspace === 'newsletter') return `newsletter:${activeNewsletterAsset}`;
    return activeWorkspace;
  }
  function currentTemplate() {
    if (activeWorkspace === 'instagram') return state.postType || 'cover';
    if (activeWorkspace === 'newsletter') return activeNewsletterAsset;
    if (activeWorkspace === 'youtube') return state.youtubeQuote ? 'quote' : activeYoutubeVariation;
    return '';
  }

  // ─── Checks after apply ───────────────────────────────────────────────────
  // ES brand nudges (font, banned copy, Cover text fit: frameup-editor-assist),
  // pill contrast (the brand pair's text on its pill, 3:1 for large type) and
  // the text block inside the safe area. -> [{ rule, text, fix? }]
  const PILL_TEMPLATES = new Set(['cover', 'stats-single-ent']);
  function pillContrast() {
    const pair = state.pillPalette;
    const { entry } = brandPalette();
    if (!pair?.background || typeof getTextColorForPair !== 'function' || typeof contrastRatio !== 'function') return null;
    return contrastRatio(pair.background, getTextColorForPair(pair, entry));
  }
  function checks(workspace, option) {
    const issues = [];
    if (workspace === 'instagram') {
      const brand = window.FrameUpEditorAssist?.exportIssues?.({ workspace: activeWorkspace, state }) || [];
      brand.filter(issue => issue.rule === 'text-fit' || issue.rule === 'banned-words')
        .forEach(issue => issues.push({ rule: issue.rule, text: issue.text.replace(/^Brand check:\s*/, ''), fix: issue.rule === 'text-fit' && option.template === 'cover' ? 'rechunk' : '' }));
      if (PILL_TEMPLATES.has(option.template)) {
        const ratio = pillContrast();
        if (ratio != null && ratio < 3) issues.push({ rule: 'contrast', text: `The pill text is hard to read on this colour (${ratio.toFixed(1)}:1).`, fix: 'palette' });
      }
      const box = state.lastTextBounds;
      const W = typeof getWorkspace === 'function' ? getWorkspace().width : 1080;
      const H = typeof getWorkspace === 'function' ? getWorkspace().height : 1350;
      const safe = typeof POST_SAFE_AREA === 'number' ? POST_SAFE_AREA : 50;
      if (option.template === 'cover' && box && box.w > 0 && box.w <= W * 1.2) {
        if (box.x < safe - 2 || box.x + box.w > W - safe + 2 || box.y < 0 || box.y + box.h > H) {
          issues.push({ rule: 'safe-zone', text: 'The text runs into the edge of the post.', fix: 'aligned' });
        }
      }
    }
    if (typeof checks.more?.[workspace] === 'function') issues.push(...checks.more[workspace](option));
    return issues;
  }
  checks.more = {};

  // One automatic repair, then the leftovers become notes.
  //   rechunk: Cover pills re-split into shorter lines (same words, up to 4).
  //   palette: the brand pair whose text reads best on its pill.
  //   aligned: the pills lined up (no stagger), so none runs off the edge.
  function rechunk(lines, max = 14) {
    const words = lines.join(' ').split(/\s+/).filter(Boolean);
    const out = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (next.length <= max || !line) line = next;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
    return out.length <= 4 ? out : null;
  }
  async function repair(workspace, option, issues, ctx) {
    const fixed = [];
    let next = option;
    for (const issue of issues) {
      if (issue.fix === 'rechunk') {
        const lines = rechunk(option.lines || []);
        if (lines && lines.join('|') !== (option.lines || []).join('|')) {
          next = { ...next, lines, fields: { ...next.fields, pills: lines } };
          fixed.push(issue.rule);
        }
      } else if (issue.fix === 'palette') {
        const { palette, entry } = brandPalette();
        if (palette.length > 1 && typeof contrastRatio === 'function') {
          let best = state.pillPaletteIdx || 0;
          let bestRatio = pillContrast() || 0;
          palette.forEach((pair, i) => {
            const ratio = contrastRatio(pair.background, getTextColorForPair(pair, entry));
            if (ratio > bestRatio + 0.2) { best = i; bestRatio = ratio; }
          });
          // The repaired palette replaces the page accent too (ctx.colors off).
          if (best !== state.pillPaletteIdx) { ctx = { ...ctx, palette: best, colors: null }; fixed.push(issue.rule); }
        }
      } else if (issue.fix === 'aligned' && next.layout !== 'aligned') {
        next = { ...next, layout: 'aligned' };
        fixed.push(issue.rule);
      }
    }
    if (!fixed.length) return { option, ctx, fixed, left: issues };
    await applyNow(next, ctx);
    const left = checks(workspace, next);
    return { option: next, ctx, fixed, left };
  }

  // ─── Newsletter ───────────────────────────────────────────────────────────
  // Canvas assets (feature images, section headers) take their text through
  // the same path as typing in the editor; infographic FIs fill their own
  // layer fields and main photo; HTML widgets fill their builder and form.
  const INFOGRAPHIC_PREFIX = 'ig-';
  const TEXT_ASSETS = { 'tag-fi': 'tag', 'archive-page-fi': 'tag', 'section-header': 'title', 'section-header-2': 'title' };
  const PHOTO_ASSETS = new Set(['tag-fi', 'archive-page-fi', 'youtube-fi']);
  const HTML_ASSETS = new Set(['list', 'list2', 'ticker', 'trivia']);
  // The editor's own layer ids for each infographic field.
  const INFOGRAPHIC_FIELDS = { 'ig-headline-photo': ['line1', 'line2'], 'ig-player-quote': ['line1', 'line2'], 'ig-quote-of-the-day': ['header', 'quote', 'attribution'] };
  // Quote of the Day: an empty header is the template's own; the header
  // colour is the option's when it is a brand swatch name, else a brand
  // colour the brief names (outside the quote), else the template default.
  const QOTD = 'ig-quote-of-the-day';
  const QOTD_HEADER = 'QUOTE OF THE DAY';
  function qotdHeaderColor(template, f, ctx) {
    const layer = template.layers.find(item => item.type === 'swatches' && item.id === 'headerColor');
    if (!layer) return null;
    const names = (has('getInfographicSwatchOptions') ? window.getInfographicSwatchOptions(layer) : []).map(option => option.key).filter(Boolean);
    const asked = String(f.headerColor || '').trim().toLowerCase();
    const named = asked && names.find(name => name.toLowerCase() === asked);
    if (named) return named;
    const Core = window.FrameUpBriefCore;
    const fromBrief = Core?.quoteOfTheDayColour ? Core.quoteOfTheDayColour(ctx.brief || '', names, [f.quote, f.attribution]) : '';
    return fromBrief || layer.default;
  }

  // Waits for the editor without switching editors (FrameUpSpec.ready opens Social).
  async function editorReady() {
    if (document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
    try { await document.fonts.ready; } catch (error) { /* fonts optional */ }
    // postFontLoaded is the editor's own (script-scope) flag.
    const fontReady = () => { try { return Boolean(postFontLoaded); } catch (error) { return true; } };
    for (let i = 0; i < 200 && !(fontReady() && document.getElementById('preview')); i += 1) await wait(50);
  }

  function setLines(lines) {
    const box = document.getElementById('pill-text');
    if (box) box.value = lines.join('\n');
    call('onTextChange');
    call('flushPendingTextChange');
  }

  function syncBuilderFields(prefix, getValue) {
    document.querySelectorAll(`[data-${prefix}-field]`).forEach(field => {
      const value = getValue(field.dataset[`${prefix.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())}Field`]);
      if (value != null && field.type !== 'file') field.value = value;
    });
  }

  function fillWidget(option, ctx) {
    const f = option.fields || {};
    switch (option.template) {
      case 'list':
      case 'list2': {
        const builder = option.template === 'list' ? listBuilderState : list2BuilderState;
        if (!builder) return;
        builder.items.forEach((item, i) => { item.text = f.items?.[i]?.text || ''; item.link = f.items?.[i]?.url || ''; });
        const prefix = option.template === 'list' ? 'list' : 'list2';
        document.querySelectorAll(`[data-${prefix}-field]`).forEach(field => {
          const [, index, key] = field.dataset[`${prefix}Field`].split('.');
          field.value = builder.items[Number(index)]?.[key] ?? '';
        });
        break;
      }
      case 'ticker': {
        if (!tickerBuilderState) return;
        Object.assign(tickerBuilderState, { label: f.label, category: f.category, headline: f.headline, summary: f.summary, link: f.url || tickerBuilderState.link });
        if (ctx.photo?.sourceUrl) tickerBuilderState.imageUrl = ctx.photo.sourceUrl;
        document.querySelectorAll('[data-ticker-field]').forEach(field => { if (field.type !== 'file') field.value = tickerBuilderState[field.dataset.tickerField] ?? ''; });
        const direction = document.querySelector(`[data-ticker-direction="${f.direction === 'down' ? 'down' : 'up'}"]`);
        if (direction && !direction.classList.contains('is-active')) direction.click();
        tickerBuilderState.direction = f.direction === 'down' ? 'down' : 'up';
        call('updateTickerThumb');
        break;
      }
      case 'trivia': {
        if (!triviaBuilderState) return;
        triviaBuilderState.question = f.question;
        triviaBuilderState.options = [...f.options];
        if (ctx.photo?.sourceUrl) triviaBuilderState.imageUrl = ctx.photo.sourceUrl;
        try { triviaContentEdited = true; } catch (error) { /* older editor */ }
        document.querySelectorAll('[data-trivia-field]').forEach(field => { if (field.dataset.triviaField !== 'headerImage' && has('getTriviaFieldValue')) field.value = window.getTriviaFieldValue(field.dataset.triviaField) ?? ''; });
        call('updateTriviaThumb');
        break;
      }
      default: break;
    }
    call('renderWidgetPreview');
  }

  async function applyNewsletter(option, ctx) {
    await editorReady();
    if (activeWorkspace !== 'newsletter') activateWorkspace('newsletter');
    const asset = option.template;
    const select = document.getElementById('newsletter-asset-select');
    if (!select || ![...select.options].some(o => o.value === asset)) throw new Error('That newsletter template is not in this editor.');
    select.value = asset;
    switchNewsletterAsset(asset);
    const f = option.fields || {};
    if (TEXT_ASSETS[asset]) setLines([f[TEXT_ASSETS[asset]] || '']);
    if (PHOTO_ASSETS.has(asset)) await setPhoto(ctx.photo);
    if (asset.startsWith(INFOGRAPHIC_PREFIX)) {
      const template = typeof getInfographicTemplate === 'function' ? getInfographicTemplate(asset) : null;
      if (!template) throw new Error('That feature image is not in this editor.');
      (INFOGRAPHIC_FIELDS[asset] || []).forEach(id => setInfographicText(template, id, f[id] || (asset === QOTD && id === 'header' ? QOTD_HEADER : '')));
      if (asset === QOTD) { const color = qotdHeaderColor(template, f, ctx); if (color) setInfographicText(template, 'headerColor', color); }
      const slot = (typeof getInfographicMainPhotoLayer === 'function' ? getInfographicMainPhotoLayer(template) : null) || template.layers.find(layer => layer.type === 'photo');
      if (slot) {
        let img = null;
        if (ctx.photo?.url) { try { img = await loadImageFromUrl(ctx.photo.url); } catch (error) { img = null; } }
        const store = getInfographicStore(template);
        if (img) store.photos[slot.id] = { img, url: ctx.photo.url };
        else delete store.photos[slot.id];
        store.adjust[slot.id] = { zoom: 1, dx: 0, dy: 0 };
      }
      call('syncInfographicAfterHistory');
    }
    if (HTML_ASSETS.has(asset)) fillWidget(option, ctx);
    call('syncWorkspaceControls');
    call('syncAllCustomSelects');
  }
  APPLIERS.newsletter = applyNewsletter;

  currentText.more.newsletter = () => {
    const out = [];
    const push = value => { const text = clean(value); if (text) out.push(text); };
    const asset = activeNewsletterAsset;
    if (asset === 'list' || asset === 'list2') (asset === 'list' ? listBuilderState : list2BuilderState)?.items?.forEach(item => { push(item.text); push(item.link); });
    else if (asset === 'ticker') ['label', 'category', 'headline', 'summary', 'link'].forEach(key => push(tickerBuilderState?.[key]));
    else if (asset === 'trivia') { push(triviaBuilderState?.question); (triviaBuilderState?.options || []).forEach(push); }
    else if (asset.startsWith(INFOGRAPHIC_PREFIX)) {
      const template = getInfographicTemplate(asset);
      (INFOGRAPHIC_FIELDS[asset] || []).forEach(id => push(getInfographicValues(template)?.[id]));
    } else (state.lines || []).forEach(push);
    return out;
  };

  // The previous widget content, for "Restore" (Undo covers canvas designs,
  // not the HTML widget forms).
  function widgetSnapshot(template) {
    const source = { list: () => listBuilderState, list2: () => list2BuilderState, ticker: () => tickerBuilderState, trivia: () => triviaBuilderState }[template];
    const value = source?.();
    return value ? JSON.parse(JSON.stringify(value)) : null;
  }

  // ─── YouTube ──────────────────────────────────────────────────────────────
  // The three layouts are variations of one thumbnail: photo + up to two pills;
  // 2 and 3 add the player cut-outs (from the ES cut-out store) in front.
  // Quote thumbnails switch the variation into Quote Mode.
  async function loadOrNull(url) {
    if (!url) return null;
    try { return await loadImageFromUrl(url); } catch (error) { return null; }
  }
  async function applyYoutube(option, ctx) {
    await editorReady();
    if (activeWorkspace !== 'youtube') activateWorkspace('youtube');
    const variation = option.template === 'quote' ? (activeYoutubeVariation || 'variation-1') : option.template;
    const select = document.getElementById('youtube-variation-select');
    if (select) select.value = variation;
    switchYoutubeVariation(variation);
    const wantQuote = option.template === 'quote';
    if (Boolean(state.youtubeQuote) !== wantQuote) call('toggleYoutubeQuoteMode');
    window.FrameUpSpec?.brand?.({ sport: option.sport || '', team: option.team || '', teamLocked: Boolean(ctx.teamLocked || option.teamLocked), brief: String(ctx.brief || '').slice(0, 600), hints: { person: ctx.subject || '', sport: option.sport || '' } });
    const f = option.fields || {};
    setLines(wantQuote ? (f.lines || []) : (f.pills || []));
    await setPhoto(ctx.photo);
    if (variation === 'variation-2' || variation === 'variation-3') {
      const cutouts = Array.isArray(ctx.cutouts) ? ctx.cutouts : [];
      const [one, two] = await Promise.all([loadOrNull(cutouts[0]?.url), variation === 'variation-3' ? loadOrNull(cutouts[1]?.url) : null]);
      state.entityPhoto = one;
      state.entityPhotoName = one ? (cutouts[0].person || 'Player') : '';
      state.entityOffsetX = 0; state.entityOffsetY = 0; state.entityScale = 1;
      if (variation === 'variation-3') {
        state.entityPhoto2 = two;
        state.entityPhotoName2 = two ? (cutouts[1].person || 'Player') : null;
        state.entityOffsetX2 = 0; state.entityOffsetY2 = 0; state.entityScale2 = 1;
      }
      call('saveMediaContext');
      call('syncEntityPhotoControls');
      call('syncEntityPhotoControls2');
    }
    call('syncWorkspaceControls');
    call('syncAllCustomSelects');
  }
  APPLIERS.youtube = applyYoutube;
  LAYOUTS.youtube = {
    'variation-1': LAYOUTS.instagram.cover,
    'variation-2': LAYOUTS.instagram.cover,
    'variation-3': LAYOUTS.instagram.cover,
  };

  // Two-Person Quote / Head-to-Head: the photo on side 'a' (top) or 'b' (bottom).
  const sidePhotoSrc = side => (side === 'b' ? state.entityPhoto2 : state.photo)?.src || '';
  // Swap the photo on the design on screen, wherever its template keeps it.
  // Two-Person Quote / Head-to-Head: on the side asked for, else the side
  // naming `who`; a photo whose person is on neither side, and a stand-in
  // (`topic`), go on no side. Stat Table / Three-Up keep a photo per slot
  // (their own picker, frameup-brief.js): nothing changes here.
  // -> true when a photo was placed, false when nothing changed. A photo for
  // a side or the Multiple Tweets backdrop that fails to load throws, and the
  // photo already there stays (the page shows "could not be loaded").
  const loadOrThrow = async photo => {
    let img = null;
    if (photo?.url) { try { img = await loadImageFromUrl(photo.url); } catch (error) { img = null; } }
    if (!img) throw Object.assign(new Error('That photo could not be loaded.'), { photoUrl: photo?.url || '' });
    return img;
  };
  async function swapPhoto(workspace, option, photo, { side = '', who = '', topic = false } = {}) {
    if (workspace === 'instagram' && TWO_PHOTO.has(option.template)) {
      const at = side === 'a' ? 0 : side === 'b' ? 1 : topic ? -1 : sideIndex(option, who);
      if (at < 0) return false;
      const img = await loadOrThrow(photo);
      if (at === 1) {
        state.entityPhoto2 = img;
        state.entityPhotoName2 = photo.title || 'Photo';
        state.entityOffsetX2 = 0; state.entityOffsetY2 = 0; state.entityScale2 = 1;
        call('saveMediaContext');
        call('syncEntityPhotoControls2');
        return true;
      }
      state.photo = img;
      state.photoName = photo.title || 'Photo';
      state.photoOffsetX = 0; state.photoOffsetY = 0; state.photoScale = 1;
      call('saveMediaContext');
      call('syncPhotoControls');
      return true;
    }
    if (workspace === 'instagram' && ['stat-table', 'three-up'].includes(option.template)) return false;
    if (workspace === 'instagram' && option.template === 'twitter-multi' && photo) {
      const img = await loadOrThrow(photo);
      state.photo = img;
      state.photoName = photo.title || 'Photo';
      state.photoOffsetX = 0; state.photoOffsetY = 0; state.photoScale = 1;
      call('saveMediaContext');
      call('syncPhotoControls');
      return true;
    }
    if (workspace === 'newsletter' && String(option.template).startsWith(INFOGRAPHIC_PREFIX)) {
      const template = getInfographicTemplate(option.template);
      const slot = (typeof getInfographicMainPhotoLayer === 'function' ? getInfographicMainPhotoLayer(template) : null) || template?.layers.find(layer => layer.type === 'photo');
      if (!template || !slot) return false;
      let img = null;
      try { img = await loadImageFromUrl(photo.url); } catch (error) { img = null; }
      if (img) getInfographicStore(template).photos[slot.id] = { img, url: photo.url };
      return Boolean(img);
    }
    if (workspace === 'newsletter' && HTML_ASSETS.has(option.template)) {
      fillWidget(option, { photo });
      return true;
    }
    return (await setPhoto(photo)) === 'photo';
  }
  const isHtml = (workspace, template) => workspace === 'newsletter' && HTML_ASSETS.has(template);

  window.FrameUpBriefApply = Object.freeze({
    APPLIERS, LAYOUTS, apply, applyNow, applySlides, carouselSize, clearSlides, clearSlidesAfter, putBackSlides, thumb, serial, setPhoto, setPalette, brandPalette, pickPalette, applyPosition, canApplyInPlace, applyInPlace, swapPhoto, sideIndex, sidePhotoSrc, isHtml, widgetSnapshot, editorReady,
    currentText, placeKey, currentTemplate, checks, repair, rechunk, has, call, wait, nextFrame,
  });
})();
