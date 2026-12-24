// Newsletter infographic templates. Each entry becomes its own option in
// Newsletter → Newsletter Asset, with an editable panel built from its layers.
// How to add one: project-docs/infographics.md
//
// Coordinates are in design pixels. Every newsletter FI exports at 960 × 640:
// the older slant/split/sequence/headline designs are 640 × 426.67 at
// exportScale 1.5; the newer golf designs are drawn at 960 × 640 directly.
// Layers draw in order, first = bottom. Layer types:
//   image  static artwork          { src, x, y, w, h, opacity }    (default: full canvas)
//   rect   shape                   { x, y, w, h | points, fill | gradient, radius, stroke, strokeWidth,
//                                    opacity, shadow: { blur, x, y, color }, shape: 'circle' }
//   path   line / outline          { points, stroke, strokeWidth, closed, outside }
//                                  outside: true = only the stroke half outside the shape
//   photo  swappable photo         { id, label, group, x, y, w, h | points, radius | shape: 'circle',
//                                    fill, fit: 'contain', fitPadding, placeholder: { src, x, y, w, h, rotate, anchor } }
//                                  anchor: 'fill' stretches to the box like the design does
//                                  placeholder = the design's photo and its crop box (cover fit)
//                                  main: true = the Upload photo button fills this slot
//   swatches colour choice (panel only) { id, label, group, options: '<Social sport>', default: '<variation>' };
//                                  pills with swatch: '<id>' take that variation's pill + text colour
//   text   text                    { id, label, group, default, x, y, w, h, font: { family, weight, size, minSize, scaleX },
//                                    color, align, valign | baseline, maxLines, lineHeight, letterSpacing,
//                                    uppercase, maxLength, box: { fill, padL, padR, height, baselineFromBottom } }
//                                  no id = fixed text; layers sharing an id share one field
//                                  labelFrom: id of another text layer whose value labels this field
//                                  (e.g. each stat is labelled with its column name)
// Flow: any layer with flowAfter: '<id>' (and flowGap) starts right after that
// layer's drawn width, so pills of different widths sit side by side.
// groups: order of the panel's sections. Two or more named groups become collapsible
// cards; short fields of one kind (maxLength ≤ 24, e.g. "Stat 1/2/3") sit side by side.
// draft: true = localhost only.
// Scorecards: menu: 'scorecards' lists the template under "Scorecards".
// Text blocks (not FIs, own size): menu: 'blocks' lists the template under
// "Text blocks" instead of "Infographic FIs"; brandPicker: false hides the
// Newsletter Brand picker (the template picks its own colours).
//   swatches options: 'es-brand' = every ES brand colour (ES core colours from
//                                  es-guidelines.js + every Newsletter brand colour),
//                                  text white or black by contrast
//   text panelOnly: true           a field only: drawn by the template's custom layer
//   team   team choice (panel only) { id, label, league: 'nfl', default: 'nfl-jax' }: a grid of
//                                  every team logo in that league (logo-library.js); one click
//                                  sets the logo, city, name and colours
//   custom                         { draw(ctx, api), fonts }: the template lays itself out;
//                                  api = { scale, text(id), swatch(id), team(id), image(src),
//                                  trim(img), font(spec, size), color(token) }
//                                  fonts: [{ family, weight }] it draws with, loaded first
//   photo  takesUpload: true       Upload Image / ES Image Pool under the canvas fill this slot
//   photo  fit: 'auto'             see-through cut-outs stand whole on the bottom edge; other photos cover
//   photo  aiCutout: true          "Cut out + ES black & white" (on by default): a new photo is cut
//                                  out with AI and given the Hero FI grade (nl-cutout.js, fi-render.js)
//   photo  cutoutCover: {x,y,w,h}  the card drawn over the slot: the cut-out is centred on it, and
//                                  a second person mostly behind it is left out
(function defineInfographicTemplates() {
  const DIR = 'assets/infographics/';
  // Collage lines and logo rings: white, 6 px in the exported image.
  const LINE_PX = 6;
  // Slanted edges draw only the half outside the shape, at 1.5× export: 6 px = 8 units.
  const WHITE_EDGE = { type: 'path', stroke: '#FFFFFF', strokeWidth: (LINE_PX * 2) / 1.5, outside: true };

  // ── Older designs: one frame of 640 × 426.67, exported at 1.5× = 960 × 640.
  const W = 640;
  const H = 640 / 1.5;
  const EXPORT_SCALE = 1.5;
  // The designs were drawn 340 tall; this is the extra height they now fill.
  const EXTRA = H - 340;

  // Slanted panels keep the design's angle and run past the new bottom edge.
  const SLANT_LEFT = [[0, 0], [230.5, 0], [148.7, 435], [0, 435]];
  const SLANT_RIGHT = [[409.5, -3], [640, -3], [640, 435], [491.8, 435]];
  // Two Player Slant was drawn 608 × 323; scaled to 640 wide, then extended down.
  const DUO_RIGHT = [[277.98, -45.89], [667.8, -25.6], [640.03, 450], [389.5, 440]];

  // ── Sample people photos: the same two across every FI. Each is placed so
  // the face lands at the same spot in its slot, so heads line up when photos
  // sit side by side. face = [x, y] of the face centre in the image.
  const PEOPLE = {
    a: { src: DIR + 'sample-tennis.webp', w: 1200, h: 675, face: [645, 165] },
    b: { src: DIR + 'sample-golf.webp', w: 1280, h: 720, face: [589, 150] },
  };
  const slotBounds = slot => {
    if (!slot.points) return slot;
    const xs = slot.points.map(p => p[0]);
    const ys = slot.points.map(p => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };
  // Cover-fits the photo into the slot (zoom ≥ 1 crops tighter) with the face
  // at (fx, fy) of the slot, without ever uncovering the slot.
  const person = (p, slot, fx = 0.5, fy = 0.27, zoom = 1.15) => {
    const b = slotBounds(slot);
    const k = Math.max(b.w / p.w, b.h / p.h) * zoom;
    const w = p.w * k;
    const h = p.h * k;
    const x = Math.min(b.x, Math.max(b.x + b.w - w, b.x + fx * b.w - p.face[0] * k));
    const y = Math.min(b.y, Math.max(b.y + b.h - h, b.y + fy * b.h - p.face[1] * k));
    return { src: p.src, x, y, w, h, anchor: 'fill' };
  };

  // ── Golf card designs (Figma section 2188:941): drawn at 960 × 640, 1×.
  const GW = 960;
  const GH = 640;
  // Colours come from the chosen Newsletter Brand (see "INFOGRAPHIC BRAND
  // THEME" in index.html): primary = pills/accents, onPrimary = pill text,
  // ink = deep brand shade for headings and numbers, strong = brand colour that
  // reads on white. Every FI shares one light-grey background (theme.bg).
  const CARD_SHADOW = { blur: 18, y: 6, color: 'theme.shadow' };
  const GREEN = 'theme.primary';
  const INK = '#111418';
  const DEEP = 'theme.ink';
  const MUTED = 'theme.muted';
  const RULE = 'theme.rule';
  const STRONG = 'theme.strong';
  const PHOTO_BG = 'theme.photoBg';
  const RC = 'Roboto Condensed';
  const rc = (weight, size, minSize) => ({ family: RC, weight, size, minSize });
  // Roboto Condensed with line-height 1: the baseline sits 0.8418 em below the line top.
  const bl = (top, size) => top + 0.8418 * size;
  // A pill: solid box hugging one line of white uppercase text.
  const pill = (fill, size, padX, padY) => ({
    uppercase: true,
    color: 'theme.onPrimary',
    font: rc(900, size, Math.max(12, Math.round(size * 0.55))),
    box: { fill, padL: padX, padR: padX, height: size + padY * 2, baselineFromBottom: size + padY * 2 - padY - 0.8418 * size },
  });

  // FrameUp's post pill at any bar height h: same font (Acumin Post black),
  // padding and proportions as the Social cover pills (122 px tall), with the
  // capitals centred in the bar. swatch: id of a colour-choice field to take
  // the pill and text colours from.
  const framePill = (h, fill, swatch) => ({
    uppercase: true,
    color: 'theme.onPrimary',
    font: { size: h * (130 / 122) * 0.955, minSize: Math.round(h * 0.55), scaleX: 1 },
    box: { fill, padL: h * (18.4 / 122), padR: h * (21.88 / 122), height: h, baselineFromBottom: h * (5.15 / 34) },
    ...(swatch ? { swatch } : {}),
  });
  // Stacked pills follow the Social cover rule (drawPills): the next pill starts
  // just under the previous line's letters, covering its bottom padding:
  // step = bar height − top padding + edge gap + row gap (1 px each at 122 px).
  const pillStep = h => h - h * (5.15 / 34) + 2 * (h / 122);
  const FRAMEUP_PILL = framePill(34, GREEN);
  const FRAMEUP_PILL_STEP = pillStep(34);

  // ── Scorecard (owner reference 2026-12-24, 1425 x 663) ─────────────────
  // Everything but the two teams, the scores and the photo is automatic: the
  // higher score is the winner, and the winner's colour tints the backdrop and
  // underlines its score, with its logo faint behind the photo.
  const SCORE = {
    W: 1425, H: 663,
    card: { x: 152, y: 435, w: 1121, h: 177, r: 28 },
    circleY: 521, circleR: 61, leftX: 258, rightX: 1161, logo: 88,
    nameLeftX: 433, nameRightX: 981, nameGap: 16, scoreGap: 22,
    cityBase: 507, nameBase: 556, scoreBase: 561.5, barY: 579.5, barH: 4.5,
    ghost: { cx: 578, cy: 274, w: 622, h: 474, alpha: 0.2 },
    fadeTop: 440, fadeAlpha: 0.53,
    ink: '#11141E', city: '#565C67',
  };
  const SCORE_FONT = {
    city: { family: 'Roboto', weight: 400 },
    name: { family: RC, weight: 700 },
    score: { family: RC, weight: 700 },
  };
  // The ES brand kit's Jaguars teal, as in the reference.
  const SCORE_COLORS = { 'nfl-jax': '#006778' };
  const SCORE_CARDS = { 'nfl-jax': '#EEF9FF' };
  const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  // A pale tint of the team colour. The colour is brightened first, so dark
  // teams tint the paper clean (teal -> light blue in the reference), not grey.
  // Never past full brightness, which would shift the hue (gold -> lemon).
  const tint = (hex, lift, amount) => {
    const c = rgbOf(hex);
    const k = Math.min(lift, 255 / Math.max(...c, 1));
    return `rgb(${c.map(v => Math.round(255 + (v * k - 255) * amount)).join(',')})`;
  };
  // A team's most colourful brand colour: black or silver first colours
  // (Steelers, Texans) give way to the second one (gold, red).
  const scoreAccent = team => {
    if (!team) return '#0A7DFA';
    if (SCORE_COLORS[team.id]) return SCORE_COLORS[team.id];
    const vivid = hex => { const c = rgbOf(hex); return Math.max(...c) - Math.min(...c) >= 30; };
    return team.colors.find(vivid) || team.colors[0];
  };
  // -1 = left team wins, 1 = right team wins, 0 = level or not two numbers.
  const scoreWinner = (a, b) => {
    const [x, y] = [a, b].map(v => (/^\d+$/.test(String(v).trim()) ? Number(v) : NaN));
    return x > y ? -1 : y > x ? 1 : 0;
  };
  const scoreState = api => {
    const scores = [api.text('score1').trim(), api.text('score2').trim()];
    const teams = [api.team('team1'), api.team('team2')];
    const winner = scoreWinner(...scores);
    const lead = winner > 0 ? teams[1] : teams[0];
    return { scores, teams, winner, lead, accent: scoreAccent(lead) };
  };
  const drawTrimmed = (ctx, api, img, cx, cy, w, h) => {
    const b = api.trim(img);
    const k = Math.min(w / b.w, h / b.h);
    ctx.drawImage(img, b.x, b.y, b.w, b.h, cx - b.w * k / 2, cy - b.h * k / 2, b.w * k, b.h * k);
  };
  const drawScoreBackdrop = (ctx, api) => {
    const { lead, accent } = scoreState(api);
    ctx.save();
    ctx.scale(api.scale, api.scale);
    const sky = ctx.createLinearGradient(0, 100, 0, SCORE.fadeTop);
    sky.addColorStop(0, '#F4F4F4');
    sky.addColorStop(1, tint(accent, 1.4, 0.13));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, SCORE.W, SCORE.H);
    const logo = lead && api.image(lead.src);
    if (logo) {
      ctx.globalAlpha = SCORE.ghost.alpha;
      drawTrimmed(ctx, api, logo, SCORE.ghost.cx, SCORE.ghost.cy, SCORE.ghost.w, SCORE.ghost.h);
    }
    ctx.restore();
  };
  const drawScoreCard = (ctx, api) => {
    const { scores, teams, winner, lead, accent } = scoreState(api);
    const S = SCORE;
    ctx.save();
    ctx.scale(api.scale, api.scale);
    const fade = ctx.createLinearGradient(0, S.fadeTop, 0, S.H);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, `rgba(0,0,0,${S.fadeAlpha})`);
    ctx.fillStyle = fade;
    ctx.fillRect(0, S.fadeTop, S.W, S.H - S.fadeTop);

    const { x, y, w, h, r } = S.card;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fillStyle = SCORE_CARDS[lead?.id] || tint(accent, 1.9, 0.067);
    ctx.fill();

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    // Tracking as in the reference (em); older browsers draw it untracked.
    const setFont = (spec, px, tracking) => {
      ctx.font = api.font(spec, px);
      if ('letterSpacing' in ctx) ctx.letterSpacing = `${tracking * px}px`;
    };
    ctx.fillStyle = S.ink;
    // Score, centred as one line; it only shrinks for three-digit scores.
    let size = 122;
    const parts = [scores[0], '-', scores[1]];
    const measure = () => { setFont(SCORE_FONT.score, size, -0.04); return parts.map(p => ctx.measureText(p).width); };
    let widths = measure();
    const dashPad = 6;
    const total = () => widths[0] + widths[1] + widths[2] + dashPad * 2;
    while (total() > 330 && size > 70) { size -= 2; widths = measure(); }
    const scoreLeft = S.W / 2 - total() / 2;
    const xs = [scoreLeft, scoreLeft + widths[0] + dashPad, scoreLeft + widths[0] + widths[1] + dashPad * 2];
    const scoreRight = scoreLeft + total();
    parts.forEach((part, i) => ctx.fillText(part, xs[i], S.scoreBase));
    if (winner) {
      const i = winner < 0 ? 0 : 2;
      ctx.fillStyle = accent;
      ctx.fillRect(xs[i], S.barY, widths[i], S.barH);
    }

    // Names share one size, so a long name never looks smaller than its rival.
    const areas = [
      [S.leftX + S.circleR + S.nameGap, scoreLeft - S.scoreGap],
      [scoreRight + S.scoreGap, S.rightX - S.circleR - S.nameGap],
    ];
    const names = teams.map(team => (team ? team.name.toUpperCase() : ''));
    let nameSize = 52;
    const nameWidths = () => { setFont(SCORE_FONT.name, nameSize, -0.02); return names.map(n => ctx.measureText(n).width); };
    let nw = nameWidths();
    while (nameSize > 28 && nw.some((v, i) => v > areas[i][1] - areas[i][0])) { nameSize -= 0.5; nw = nameWidths(); }
    const layout = { size, nameSize, names, winner, accent, score: [scoreLeft, scoreRight], blocks: [] };
    teams.forEach((team, i) => {
      if (!team) return;
      const circleX = i ? S.rightX : S.leftX;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(circleX, S.circleY, S.circleR, 0, Math.PI * 2);
      ctx.fill();
      const logo = api.image(team.src);
      if (logo) drawTrimmed(ctx, api, logo, circleX, S.circleY, S.logo, S.logo);
      const [from, to] = areas[i];
      let citySize = 24;
      setFont(SCORE_FONT.city, citySize, -0.01);
      while (citySize > 16 && ctx.measureText(team.city).width > to - from) { citySize -= 0.5; setFont(SCORE_FONT.city, citySize, -0.01); }
      const cw = ctx.measureText(team.city).width;
      const half = Math.max(nw[i], cw) / 2;
      const cx = Math.min(to - half, Math.max(from + half, i ? S.nameRightX : S.nameLeftX));
      ctx.fillStyle = S.city;
      ctx.fillText(team.city, cx - cw / 2, S.cityBase);
      setFont(SCORE_FONT.name, nameSize, -0.02);
      ctx.fillStyle = S.ink;
      ctx.fillText(names[i], cx - nw[i] / 2, S.nameBase);
      layout.blocks.push({ left: cx - half, right: cx + half, from, to });
    });
    ctx.restore();
    api.lastLayout = layout;
  };

  // Player Season Stats: three photo cards with a FrameUp name pill and three stats.
  const seasonCard = (n, x, photo, name, stats) => {
    const group = `Player ${n}`;
    const top = 44;
    const columns = [0, 83, 166].map(offset => x + 16 + offset);
    return [
      { type: 'rect', x, y: top, w: 280, h: 528, radius: 12, fill: '#FFFFFF', shadow: CARD_SHADOW },
      { type: 'photo', id: `p${n}Photo`, label: 'Photo', group, x, y: top, w: 280, h: 380, radius: [12, 12, 0, 0], fill: PHOTO_BG, placeholder: photo },
      { type: 'text', id: `p${n}Name`, label: 'Name', group, default: name, x: x + 16, y: 440, w: 248, h: 38, maxLength: 40, ...framePill(38, GREEN) },
      { type: 'rect', x: x + 16 + 82, y: 495, w: 1, h: 56, fill: RULE },
      { type: 'rect', x: x + 16 + 165, y: 495, w: 1, h: 56, fill: RULE },
      ...columns.map((cx, i) => ({ type: 'text', id: `label${i + 1}`, label: `Column ${i + 1} label`, group: 'Column labels', default: ['2026 Events', 'Top 10s', 'Wins'][i], x: cx, y: 492, w: 82, h: 16, align: 'center', baseline: bl(492, 16), color: MUTED, font: rc(500, 16, 11), maxLength: 24 })),
      ...columns.map((cx, i) => ({ type: 'text', id: `p${n}Stat${i + 1}`, label: `Stat ${i + 1}`, labelFrom: `label${i + 1}`, group, default: stats[i], x: cx, y: 510, w: 82, h: 44, align: 'center', baseline: bl(510, 44), color: DEEP, font: rc(700, 44, 24), maxLength: 8 })),
    ];
  };

  // Weekend Winners: three photo cards with a two-pill name, event and tour logo.
  const winnerCard = (n, x, photo, first, last, event, logo) => {
    const group = `Winner ${n}`;
    return [
      { type: 'rect', x, y: 40, w: 280, h: 539, radius: 12, fill: '#FFFFFF', shadow: CARD_SHADOW },
      { type: 'photo', id: `w${n}Photo`, label: 'Photo', group, x, y: 40, w: 280, h: 400, radius: [12, 12, 0, 0], fill: PHOTO_BG, placeholder: photo },
      // FrameUp's own pill: Acumin Post black, post-pill padding, stacked flush.
      { type: 'text', id: `w${n}First`, label: 'First name', group, default: first, x: x + 14, y: 452, w: 150, h: 34, maxLength: 20, ...FRAMEUP_PILL },
      { type: 'text', id: `w${n}Last`, label: 'Last name', group, default: last, x: x + 14, y: 452 + FRAMEUP_PILL_STEP, w: 150, h: 34, maxLength: 20, ...FRAMEUP_PILL },
      { type: 'text', id: `w${n}Event`, label: 'Tournament', group, default: event, x: x + 14, y: 452 + FRAMEUP_PILL_STEP + 34 + 11, w: 150, h: 34, maxLines: 2, lineHeight: 1.15, color: INK, font: rc(500, 15, 11), maxLength: 60 },
      { type: 'rect', x: x + 175, y: 468.5, w: 1, h: 80, fill: RULE },
      { type: 'photo', id: `w${n}Logo`, label: 'Tour logo', group, x: x + 188, y: 468.5, w: 78, h: 80, fit: 'contain', fitPadding: 4, placeholder: logo },
    ];
  };

  // Defending Champion course stats: [x, width, label, value] per column.
  const COURSE_STATS = [[460, 50, 'Par', '70'], [530, 100, 'Yards', '7,289'], [650, 114, 'Scoring Average', '70.26'], [784, 160, 'Hardest Hole', 'Par-4 5th']];

  // Tournament Fields: a column per event, title pills then three player cards
  // with name and three result pills.
  // Pills use FrameUp's own pill; each column's colour is picked from the
  // Social Media Tennis palettes (new tennis palettes appear automatically).
  const fieldColumn = (k, x, palette, side, titles, players) => {
    const colorId = `c${k}Color`;
    const layers = [
      { type: 'swatches', id: colorId, label: 'Pill colour', group: `${side} tournament`, options: 'Tennis', brandOption: true, default: palette },
      { type: 'text', id: `c${k}Title1`, label: 'Title line 1', group: `${side} tournament`, default: titles[0], x, y: 40, w: 420, h: 48, maxLength: 30, ...framePill(48, GREEN, colorId) },
      { type: 'text', id: `c${k}Title2`, label: 'Title line 2', group: `${side} tournament`, default: titles[1], x, y: 40 + pillStep(48), w: 420, h: 48, maxLength: 30, ...framePill(48, GREEN, colorId) },
    ];
    players.forEach((player, j) => {
      const y = 156 + 140 * j;
      const group = `${side} player ${j + 1}`;
      const idBase = `c${k}p${j + 1}`;
      layers.push(
        { type: 'rect', x, y, w: 420, h: 124, radius: 12, fill: '#FFFFFF', shadow: CARD_SHADOW },
        { type: 'photo', id: `${idBase}Photo`, label: 'Photo', group, x, y, w: 128, h: 124, radius: [12, 0, 0, 12], fill: PHOTO_BG, placeholder: person(player.person, { x, y, w: 128, h: 124 }, 0.5, 0.45, 2.4) },
        { type: 'text', id: `${idBase}Name`, label: 'Name', group, default: player.name, x: x + 144, y: y + 20.5, w: 260, h: 28, baseline: bl(y + 20.5, 28), uppercase: true, color: INK, font: rc(900, 28, 16), maxLength: 30 },
        { type: 'text', text: 'Last 3 Finishes', x: x + 144, y: y + 54.5, w: 200, h: 15, baseline: bl(y + 54.5, 15), color: MUTED, font: rc(600, 15, 15) },
        ...player.results.map((result, r) => ({
          type: 'text', id: `${idBase}R${r + 1}`, label: `Result ${r + 1}`, group, default: result,
          x: x + 144, y: y + 75.5, w: 120, h: 28, maxLength: 6, ...framePill(28, GREEN, colorId),
          ...(r ? { flowAfter: `${idBase}R${r}`, flowGap: 6 } : {}),
        })),
      );
    });
    return layers;
  };

  // ── Quote of the Day (owner reference project-docs/refs/quote-of-the-day-ref.png),
  // a 960 × 350 newsletter text block: a header pill in any ES brand colour, a
  // 2px rule, the quote centred and an attribution under it. Every word is the
  // person's own (never re-cased, never re-quoted); the quote's size fits the
  // text (1-3 lines, 52 → 32 px) and nothing is ever cut: past 3 lines at the
  // smallest size it keeps shrinking (to 16 px) rather than clip.
  // Spacing on the 8 px grid: 32 px safe margin on every side, 64 px pill,
  // 24 px pill → rule, 24 px rule (top edge) → text area.
  // Colours: ES tokens (design-tokens.css) --es-ink #0E1014 quote,
  // --es-ink-2 #3A3F48 rule, --es-ink-3 #565C67 attribution; the panel is
  // white with the reference's thin warm border.
  const QOTD = Object.freeze({
    W: 960,
    H: 350,
    margin: 32,
    border: 2,
    pillTop: 32,
    pillH: 64,
    pillPadX: 12,
    // Capitals fill 60% of the pill height, as in the reference (38 of 61 px).
    pillCapShare: 0.6,
    ruleY: 120,
    ruleH: 2,
    textTop: 144,
    textBottom: 318,
    // The quote sets on a 736 px column (the reference breaks after "train");
    // it may use the full 896 px only when that keeps it larger.
    quoteMeasure: 736,
    quoteMax: 52,
    quoteMin: 32,
    floor: 16,
    lineHeight: 1.15,
    attrMax: 32,
    attrMin: 20,
    colors: { panel: '#FFFFFF', border: '#D4D9C2', rule: '#3A3F48', quote: '#0E1014', attribution: '#565C67' },
    fonts: {
      pill: { family: 'Acumin Post', weight: 700 },
      quote: { family: 'Acumin Pro Condensed Local', weight: 700 },
      attribution: { family: 'Acumin Pro Condensed Local', weight: 700 },
    },
  });

  // Greedy wrap that keeps the person's own line breaks. Returns null when a
  // single word is wider than the line (the caller then goes smaller).
  const wrapWords = (text, maxWidth, width) => {
    const lines = [];
    for (const paragraph of String(text).split('\n')) {
      const words = paragraph.split(/[ \t]+/).filter(Boolean);
      if (!words.length) { if (lines.length) lines.push(''); continue; }
      let line = '';
      for (const word of words) {
        if (width(word) > maxWidth) return null;
        const next = line ? `${line} ${word}` : word;
        if (!line || width(next) <= maxWidth) line = next;
        else { lines.push(line); line = word; }
      }
      lines.push(line);
    }
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines;
  };

  // m = { width(fontSpec, size, text), ascent(fontSpec, size, text), descent(fontSpec, size, text) }
  // (design px). Returns every box in design px; nothing here touches a canvas.
  const layoutQuoteOfTheDay = (values, m) => {
    const L = QOTD;
    const F = L.fonts;
    const inner = L.W - L.margin * 2;
    const out = { pill: null, rule: { x: L.margin, y: L.ruleY, w: inner, h: L.ruleH }, quote: null, attribution: null };

    const header = String(values.header ?? '').trim();
    if (header) {
      const capRatio = m.ascent(F.pill, 100, 'H') / 100 || 0.7;
      let size = (L.pillH * L.pillCapShare) / capRatio;
      const maxText = inner - L.pillPadX * 2;
      while (size > L.floor && m.width(F.pill, size, header) > maxText) size = Math.max(L.floor, size - 0.5);
      const textW = m.width(F.pill, size, header);
      const w = textW + L.pillPadX * 2;
      const cap = m.ascent(F.pill, size, 'H');
      out.pill = { text: header, size, x: (L.W - w) / 2, y: L.pillTop, w, h: L.pillH, textX: (L.W - textW) / 2, textW, baseline: L.pillTop + (L.pillH + cap) / 2 };
    }

    const attrText = String(values.attribution ?? '').trim();
    let attr = null;
    if (attrText) {
      let size = L.attrMax;
      while (size > L.floor && m.width(F.attribution, size, attrText) > inner) size = Math.max(L.floor, size - 0.5);
      attr = { text: attrText, size, cap: m.ascent(F.attribution, size, 'H'), desc: m.descent(F.attribution, size, attrText) };
    }

    const quoteText = String(values.quote ?? '').trim();
    const avail = L.textBottom - L.textTop;
    let quote = null;
    if (quoteText) {
      const fits = (size, maxLines, measure = L.quoteMeasure) => {
        const lines = wrapWords(quoteText, measure, text => m.width(F.quote, size, text));
        if (!lines || lines.length > maxLines) return null;
        const cap = m.ascent(F.quote, size, 'H');
        const step = size * L.lineHeight;
        const lastDesc = Math.max(0, ...lines.map(line => m.descent(F.quote, size, line)));
        const gap = Math.round(size * 0.64);
        const span = cap + (lines.length - 1) * step + (attr ? gap + attr.cap : 0);
        const below = attr ? attr.desc : lastDesc;
        return span + below <= avail ? { size, lines, cap, step, gap, span, below, measure } : null;
      };
      for (let size = L.quoteMax; size >= L.quoteMin && !quote; size -= 1) quote = fits(size, 3) || fits(size, 3, inner);
      // Never clip: past 3 lines at the smallest size, keep going smaller.
      for (let size = L.quoteMin - 0.5; size >= L.floor && !quote; size -= 0.5) quote = fits(size, Infinity, inner);
      if (!quote) quote = fits(L.floor, Infinity, inner) || { size: L.floor, lines: [quoteText], cap: m.ascent(F.quote, L.floor, 'H'), step: L.floor * L.lineHeight, gap: 10, span: m.ascent(F.quote, L.floor, 'H'), below: 0, overflow: true };
      quote.belowMin = quote.size < L.quoteMin;
    }

    // Centre the block (first line's capitals → attribution baseline) in the text area.
    const span = quote ? quote.span : attr ? attr.cap : 0;
    const below = quote ? quote.below : attr ? attr.desc : 0;
    let top = L.textTop + (avail - span) / 2;
    top = Math.min(top, L.textBottom - below - span);
    top = Math.max(top, L.textTop);
    if (quote) {
      const first = top + quote.cap;
      out.quote = {
        size: quote.size,
        belowMin: quote.belowMin,
        overflow: Boolean(quote.overflow),
        lines: quote.lines.map((text, index) => {
          const w = m.width(F.quote, quote.size, text);
          const baseline = first + index * quote.step;
          return { text, x: L.W / 2, baseline, left: (L.W - w) / 2, right: (L.W + w) / 2, top: baseline - m.ascent(F.quote, quote.size, text), bottom: baseline + m.descent(F.quote, quote.size, text) };
        }),
      };
    }
    if (attr) {
      const baseline = quote ? top + quote.span : top + attr.cap;
      const w = m.width(F.attribution, attr.size, attr.text);
      out.attribution = { text: attr.text, size: attr.size, x: L.W / 2, baseline, left: (L.W - w) / 2, right: (L.W + w) / 2, top: baseline - m.ascent(F.attribution, attr.size, attr.text), bottom: baseline + attr.desc };
    }
    return out;
  };

  const drawQuoteOfTheDay = (ctx, api) => {
    const s = api.scale;
    const metrics = (spec, size, text) => {
      ctx.font = api.font(spec, size);
      return ctx.measureText(text);
    };
    const m = {
      width: (spec, size, text) => metrics(spec, size, text).width,
      ascent: (spec, size, text) => metrics(spec, size, text).actualBoundingBoxAscent || size * 0.7,
      descent: (spec, size, text) => metrics(spec, size, text).actualBoundingBoxDescent || 0,
    };
    const layout = layoutQuoteOfTheDay({ header: api.text('header'), quote: api.text('quote'), attribution: api.text('attribution') }, m);
    api.lastLayout = layout;
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    if (layout.pill) {
      const p = layout.pill;
      const swatch = api.swatch('headerColor') || { fill: '#0A7DFA', text: '#FFFFFF' };
      ctx.fillStyle = swatch.fill;
      ctx.fillRect(p.x * s, p.y * s, p.w * s, p.h * s);
      // A near-white brand colour still shows its edge on the white panel.
      if (swatch.outline) {
        ctx.strokeStyle = QOTD.colors.border;
        ctx.lineWidth = 2 * s;
        ctx.strokeRect((p.x + 1) * s, (p.y + 1) * s, (p.w - 2) * s, (p.h - 2) * s);
      }
      ctx.fillStyle = swatch.text;
      ctx.textAlign = 'left';
      ctx.font = api.font(QOTD.fonts.pill, p.size * s);
      ctx.fillText(p.text, p.textX * s, p.baseline * s);
    }
    ctx.textAlign = 'center';
    if (layout.quote) {
      ctx.fillStyle = QOTD.colors.quote;
      ctx.font = api.font(QOTD.fonts.quote, layout.quote.size * s);
      layout.quote.lines.forEach(line => ctx.fillText(line.text, line.x * s, line.baseline * s));
    }
    if (layout.attribution) {
      const a = layout.attribution;
      ctx.fillStyle = QOTD.colors.attribution;
      ctx.font = api.font(QOTD.fonts.attribution, a.size * s);
      ctx.fillText(a.text, a.x * s, a.baseline * s);
    }
    ctx.restore();
  };

  // ── Photo Collage (Figma ES Design Team Files, node 3298:6959): a 600-wide
  // email strip of photos on the brand's dark colour. Each photo is blended
  // with "lighten", so its dark areas take the brand tint. The boxes follow
  // the number of photos added: 1-4 sit in one row, 5-10 in two rows (the top
  // row takes the odd one), every box filling its share of the strip. With
  // no photos added, all 10 slots show the sample photos (the Figma layout).
  const COLLAGE = { W: 600, H: 186, gap: 5.172, max: 10, tint: 0.5 };
  const layoutPhotoCollage = (count, spec = COLLAGE) => {
    const n = Math.max(0, Math.min(spec.max, Math.floor(count) || 0));
    if (!n) return [];
    const rows = n <= 4 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)];
    const rowH = (spec.H - spec.gap * (rows.length - 1)) / rows.length;
    const boxes = [];
    rows.forEach((cols, r) => {
      const cellW = (spec.W - spec.gap * (cols - 1)) / cols;
      for (let c = 0; c < cols; c++) {
        boxes.push({ x: c * (cellW + spec.gap), y: r * (rowH + spec.gap), w: cellW, h: rowH });
      }
    });
    return boxes;
  };
  const collageSlots = Array.from({ length: COLLAGE.max }, (_, i) => ({
    type: 'photo', id: `photo${i + 1}`, label: `Photo ${i + 1}`, blend: 'lighten', blendStrength: COLLAGE.tint, x: 0, y: 0, w: 1, h: 1,
  }));
  const collageSample = (box, i) => person(i % 2 ? PEOPLE.b : PEOPLE.a, box, 0.5, 0.3, 1.1);
  // Called by the editor before every draw: places the slots that have a photo
  // (in slot order) and hides the rest.
  function relayoutPhotoCollage(api) {
    const filled = collageSlots.filter(slot => api.hasPhoto(slot));
    const shown = filled.length ? filled : collageSlots;
    const boxes = layoutPhotoCollage(shown.length);
    collageSlots.forEach(slot => { slot.hidden = !shown.includes(slot); });
    shown.forEach((slot, i) => {
      Object.assign(slot, boxes[i]);
      slot.placeholder = collageSample(boxes[i], i);
    });
  }
  collageSlots.forEach((slot, i) => { slot.placeholder = collageSample(layoutPhotoCollage(COLLAGE.max)[i], i); });
  relayoutPhotoCollage({ hasPhoto: () => false });

  window.ES_INFOGRAPHIC_LAYOUTS = Object.freeze({ quoteOfTheDay: layoutQuoteOfTheDay, quoteOfTheDaySpec: QOTD, photoCollage: layoutPhotoCollage, photoCollageSpec: COLLAGE });

  window.ES_INFOGRAPHIC_TEMPLATES = [
    {
      id: 'quote-of-the-day',
      label: 'Quote of the Day',
      menu: 'blocks',
      brandPicker: false,
      width: QOTD.W,
      height: QOTD.H,
      background: QOTD.colors.panel,
      layers: [
        // Thin border inside the edge (the stroke is centred on the path).
        { type: 'rect', x: QOTD.border / 2, y: QOTD.border / 2, w: QOTD.W - QOTD.border, h: QOTD.H - QOTD.border, stroke: QOTD.colors.border, strokeWidth: QOTD.border },
        { type: 'rect', x: QOTD.margin, y: QOTD.ruleY, w: QOTD.W - QOTD.margin * 2, h: QOTD.ruleH, fill: QOTD.colors.rule },
        { type: 'text', id: 'header', label: 'Header', panelOnly: true, default: 'QUOTE OF THE DAY', maxLength: 40, font: QOTD.fonts.pill },
        { type: 'swatches', id: 'headerColor', label: 'Header colour', options: 'es-brand', default: 'ES Blue' },
        { type: 'text', id: 'quote', label: 'Quote', panelOnly: true, default: '"To be number one, you have to train like you\'re number two."', maxLines: 3, maxLength: 220, font: QOTD.fonts.quote },
        { type: 'text', id: 'attribution', label: 'Attribution', panelOnly: true, default: '– Maurice Greene', maxLength: 80, font: QOTD.fonts.attribution },
        { type: 'custom', draw: drawQuoteOfTheDay },
      ],
    },
    {
      id: 'three-player-slant',
      label: 'Three Player Slant FI',
      width: W,
      height: H,
      exportScale: EXPORT_SCALE,
      background: '#AAAAAA',
      layers: [
        { type: 'photo', id: 'middle', label: 'Middle player', x: 0, y: 0, w: W, h: H, placeholder: person(PEOPLE.b, { x: 0, y: 0, w: W, h: H }, 0.5, 0.27, 1.15) },
        { type: 'photo', id: 'left', label: 'Left player', points: SLANT_LEFT, placeholder: person(PEOPLE.a, { points: SLANT_LEFT }, 0.42, 0.27, 1.15) },
        { type: 'photo', id: 'right', label: 'Right player', points: SLANT_RIGHT, placeholder: person(PEOPLE.a, { points: SLANT_RIGHT }, 0.58, 0.27, 1.15) },
        { ...WHITE_EDGE, points: SLANT_LEFT },
        { ...WHITE_EDGE, points: SLANT_RIGHT },
      ],
    },
    {
      id: 'two-player-slant',
      label: 'Two Player Slant FI',
      width: W,
      height: H,
      exportScale: EXPORT_SCALE,
      background: '#AAAAAA',
      layers: [
        { type: 'photo', id: 'left', label: 'Left player', x: 0, y: 0, w: W, h: H, placeholder: person(PEOPLE.a, { x: 0, y: 0, w: W, h: H }, 0.25, 0.27, 1.15) },
        { type: 'photo', id: 'right', label: 'Right player', points: DUO_RIGHT, placeholder: person(PEOPLE.b, { points: DUO_RIGHT }, 0.5, 0.27, 1.15) },
        { ...WHITE_EDGE, points: DUO_RIGHT },
      ],
    },
    {
      id: 'two-photo-split',
      label: 'Two Photo Split FI',
      width: W,
      height: H,
      exportScale: EXPORT_SCALE,
      background: '#FFFFFF',
      layers: [
        { type: 'photo', id: 'left', label: 'Left photo', x: 0, y: 0, w: 318, h: H, fill: '#FFFFFF', placeholder: person(PEOPLE.a, { x: 0, y: 0, w: 318, h: H }) },
        { type: 'photo', id: 'right', label: 'Right photo', x: 322, y: 0, w: 318, h: H, fill: '#FFFFFF', placeholder: person(PEOPLE.b, { x: 322, y: 0, w: 318, h: H }) },
        { type: 'rect', x: 320 - LINE_PX / 1.5 / 2, y: 0, w: LINE_PX / 1.5, h: H, fill: '#FFFFFF' },
      ],
    },
    {
      id: 'four-photo-sequence',
      label: 'Four Photo Sequence FI',
      width: W,
      height: H,
      exportScale: EXPORT_SCALE,
      background: '#FFFFFF',
      layers: [
        ...[PEOPLE.a, PEOPLE.b, PEOPLE.a, PEOPLE.b].map((p, i) => ({ type: 'photo', id: `photo${i + 1}`, label: `Photo ${i + 1}`, x: 160 * i, y: 0, w: 160, h: H, placeholder: person(p, { x: 160 * i, y: 0, w: 160, h: H }) })),
        ...[160, 320, 480].map(x => ({ type: 'rect', x: x - LINE_PX / 1.5 / 2, y: 0, w: LINE_PX / 1.5, h: H, fill: '#FFFFFF' })),
      ],
    },
    {
      id: 'headline-photo',
      label: 'Headline Photo FI',
      width: W,
      height: H,
      exportScale: EXPORT_SCALE,
      background: '#FFFFFF',
      layers: [
        { type: 'photo', id: 'photo', label: 'Photo', x: 0, y: 0, w: W, h: H, placeholder: person(PEOPLE.b, { x: 0, y: 0, w: W, h: H }, 0.5, 0.3, 1) },
        { type: 'rect', x: 0, y: 0, w: W, h: H, gradient: { from: [0, 213.7 + EXTRA], to: [0, 338.2 + EXTRA], stops: [[0, 'theme.ink@0'], [1, DEEP]] } },
        { type: 'text', id: 'line1', label: 'Headline line 1', default: 'How to Play', x: 106, y: 207 + EXTRA, w: 518, h: 50.63, uppercase: true, color: DEEP, letterSpacing: -0.739, font: { size: 60, minSize: 30, scaleX: 0.955 }, box: { fill: '#FFFFFF', padL: 6.167, padR: 5.482, height: 50.63, baselineFromBottom: 5.3 }, maxLength: 40 },
        { type: 'text', id: 'line2', label: 'Headline line 2', default: 'the Island Green', x: 139, y: 257 + EXTRA, w: 485, h: 50.63, uppercase: true, color: DEEP, letterSpacing: -0.739, font: { size: 60, minSize: 30, scaleX: 0.955 }, box: { fill: '#FFFFFF', padL: 6.167, padR: 5.482, height: 50.63, baselineFromBottom: 5.3 }, maxLength: 40 },
      ],
    },

    // ── Golf card designs (960 × 640).
    {
      id: 'player-season-stats',
      label: 'Player Season Stats FI',
      width: GW,
      height: GH,
      background: 'theme.bg',
      groups: ['Player 1', 'Player 2', 'Player 3', 'Column labels', ''],
      layers: [
        ...seasonCard(1, 40, person(PEOPLE.a, { x: 40, y: 44, w: 280, h: 380 }), 'J.T. Poston', ['16', '02', '01']),
        ...seasonCard(2, 340, person(PEOPLE.b, { x: 340, y: 44, w: 280, h: 380 }), 'Eric Cole', ['17', '04', '0']),
        ...seasonCard(3, 640, person(PEOPLE.a, { x: 640, y: 44, w: 280, h: 380 }), 'Zach Johnson', ['03', '0', '0']),
        { type: 'text', id: 'footnote', label: 'Footnote', default: '* On the PGA Tour', x: 40, y: 608, w: 600, h: 16, baseline: bl(608, 16), color: MUTED, font: { family: 'Roboto', weight: 500, size: 16, minSize: 11 }, maxLength: 80 },
      ],
    },
    {
      id: 'weekend-winners',
      label: 'Weekend Winners FI',
      width: GW,
      height: GH,
      background: 'theme.bg',
      groups: ['Winner 1', 'Winner 2', 'Winner 3'],
      layers: [
        ...winnerCard(1, 40, person(PEOPLE.a, { x: 40, y: 40, w: 280, h: 400 }), 'Grant', 'Forrest', 'Open de France', { src: DIR + 'logo-dp-world-tour.webp', x: 40 + 188, y: 469.5, w: 78, h: 78, anchor: 'fill' }),
        ...winnerCard(2, 340, person(PEOPLE.b, { x: 340, y: 40, w: 280, h: 400 }), 'Miyu', 'Yamashita', 'Aramco Korea Championship', { src: DIR + 'logo-let.webp', x: 340 + 213.89, y: 476.5, w: 52.11, h: 64, anchor: 'fill' }),
        ...winnerCard(3, 640, person(PEOPLE.a, { x: 640, y: 40, w: 280, h: 400 }), 'Vaughn', 'Taylor', 'Constellation Furyk & Friends', { src: DIR + 'logo-pga-tour-champions.webp', x: 640 + 195.31, y: 487.66, w: 70.87, h: 41.67, anchor: 'fill' }),
      ],
    },
    {
      id: 'tournament-fields',
      label: 'Tournament Fields FI',
      width: GW,
      height: GH,
      background: 'theme.bg',
      groups: ['Left tournament', 'Left player 1', 'Left player 2', 'Left player 3', 'Right tournament', 'Right player 1', 'Right player 2', 'Right player 3'],
      layers: [
        ...fieldColumn(1, 40, 'Brand colour', 'Left', ['Amundi Evian', 'Championship'], [
          { person: PEOPLE.a, name: 'Nelly Korda', results: ['T43', 'T26', 'T9'] },
          { person: PEOPLE.b, name: 'Jeeno Thitikul', results: ['02', 'MC', 'T9'] },
          { person: PEOPLE.a, name: 'Haeran Ryu', results: ['MC', '05', 'T42'] },
        ]),
        ...fieldColumn(2, 500, 'Brand second', 'Right', ['Genesis', 'Scottish Open'], [
          { person: PEOPLE.b, name: 'Chris Gotterup', results: ['Win', 'MC', 'DNP'] },
          { person: PEOPLE.a, name: 'Ludvig Aberg', results: ['T8', 'T4', 'MC'] },
          { person: PEOPLE.b, name: 'Rory McIlroy', results: ['T2', 'T4', 'Win'] },
        ]),
      ],
    },
    {
      id: 'defending-champion',
      label: 'Defending Champion FI',
      width: GW,
      height: GH,
      background: 'theme.bg',
      groups: ['Champion', 'Course stats', 'Weather'],
      layers: [
        { type: 'rect', x: 40, y: 40, w: 380, h: 340, radius: 12, fill: PHOTO_BG, shadow: CARD_SHADOW },
        { type: 'photo', id: 'photo', label: 'Photo', group: 'Champion', main: true, x: 40, y: 40, w: 380, h: 340, radius: 12, placeholder: person(PEOPLE.b, { x: 40, y: 40, w: 380, h: 340 }, 0.5, 0.3, 1.1) },
        { type: 'text', id: 'name', label: 'Champion', group: 'Champion', default: 'Ben Griffin', x: 460, y: 40, w: 460, h: 80, maxLength: 30, ...pill(GREEN, 64, 18, 8) },
        { type: 'text', id: 'subtitle', label: 'Subtitle', group: 'Champion', default: 'Defending Champion', x: 460, y: 134, w: 460, h: 26, baseline: bl(134, 26), color: INK, font: rc(600, 26, 16), maxLength: 40 },
        { type: 'rect', x: 460, y: 174, w: 460, h: 1, fill: 'theme.ink@0.25' },
        // Labels first, then values, so each set sits side by side in the panel.
        ...COURSE_STATS.map(([x, w, label], i) => ({ type: 'text', id: `stat${i + 1}Label`, label: `Stat ${i + 1} label`, group: 'Course stats', default: label, x, y: 237, w, h: 16, baseline: bl(237, 16), color: MUTED, font: rc(600, 16, 10), maxLength: 18 })),
        ...COURSE_STATS.map(([x, w, label, value], i) => ({ type: 'text', id: `stat${i + 1}`, label: `Stat ${i + 1}`, labelFrom: `stat${i + 1}Label`, group: 'Course stats', default: value, x, y: 195, w, h: 40, baseline: bl(195, 40), color: DEEP, font: rc(700, 40, 20), maxLength: 12 })),
        { type: 'rect', x: 515, y: 195, w: 1, h: 64, fill: RULE },
        { type: 'rect', x: 635, y: 195, w: 1, h: 64, fill: RULE },
        { type: 'rect', x: 769, y: 195, w: 1, h: 64, fill: RULE },
        { type: 'rect', x: 40, y: 420, w: 880, h: 180, radius: 12, fill: 'theme.card' },
        { type: 'photo', id: 'weatherIcon', label: 'Weather icon', group: 'Weather', x: 68, y: 469.6, w: 84.31, h: 81.43, fit: 'contain', placeholder: { src: DIR + 'weather-sunny.svg', x: 68.16, y: 469.77, w: 84, h: 81.1, anchor: 'fill', recolor: { '#003008': DEEP } } },
        { type: 'text', id: 'condition', label: 'Conditions', group: 'Weather', default: 'Mostly Sunny', x: 176.31, y: 468, w: 321.69, h: 30, baseline: bl(468, 30), uppercase: true, color: STRONG, font: rc(900, 30, 18), maxLength: 30 },
        { type: 'text', id: 'detail', label: 'Details', group: 'Weather', default: 'With an average 30% chance of rain, and winds averaging 6.8 to 11.3 MPH', x: 176.31, y: 508.6, w: 321.69, h: 48, maxLines: 2, lineHeight: 1.2, color: INK, font: rc(500, 20, 14), maxLength: 120 },
        { type: 'rect', x: 522, y: 455, w: 1, h: 110, fill: RULE },
        { type: 'image', src: DIR + 'weather-thermo.svg', x: 565.86, y: 483.77, w: 27.25, h: 54.77, recolor: { '#003008': DEEP, '#008F00': STRONG } },
        { type: 'text', id: 'temp', label: 'Temperature', group: 'Weather', default: '70.8° – 88.3°', x: 635, y: 488, w: 260, h: 44, baseline: bl(488, 44), color: DEEP, font: rc(700, 44, 24), maxLength: 20 },
        { type: 'text', id: 'unit', label: 'Unit', group: 'Weather', default: 'F', x: 879, y: 503, w: 40, h: 26, baseline: bl(488, 44), color: DEEP, font: rc(600, 26, 14), maxLength: 3, flowAfter: 'temp', flowGap: 6 },
      ],
    },
    {
      id: 'player-quote',
      label: 'Player Quote FI',
      width: GW,
      height: GH,
      background: '#FFFFFF',
      layers: [
        { type: 'photo', id: 'photo', label: 'Photo', main: true, x: 0, y: 0, w: GW, h: GH, placeholder: person(PEOPLE.a, { x: 0, y: 0, w: GW, h: GH }, 0.27, 0.33, 1.3) },
        { type: 'rect', x: 397, y: 300, w: 84.45, h: 84.45, fill: 'rgba(0,0,0,0.65)' },
        { type: 'image', src: DIR + 'quote-open.svg', x: 413.77, y: 326.07, w: 51.22, h: 32.79 },
        { type: 'text', id: 'line1', label: 'Quote line 1', default: 'Pootycuts', x: 481.45, y: 300, w: 460, h: 84.79, uppercase: true, color: DEEP, font: { size: 92.6, minSize: 40, scaleX: 0.955 }, box: { fill: '#FFFFFF', padL: 21.79, padR: 21.79, height: 84.79, baselineFromBottom: 10.6 }, maxLength: 30 },
        { type: 'text', id: 'line2', label: 'Quote line 2', default: 'Block', x: 514.14, y: 376.28, w: 360, h: 84.79, uppercase: true, color: DEEP, font: { size: 92.6, minSize: 40, scaleX: 0.955 }, box: { fill: '#FFFFFF', padL: 21.79, padR: 21.79, height: 84.79, baselineFromBottom: 10.6 }, maxLength: 30 },
        { type: 'rect', x: 783.85, y: 384.45, w: 76.28, h: 76.28, fill: 'rgba(0,0,0,0.65)', flowAfter: 'line2', flowGap: 0 },
        { type: 'image', src: DIR + 'quote-close.svg', x: 798.99, y: 408, w: 46.27, h: 29.62, flowAfter: 'line2', flowGap: 15.14 },
      ],
    },
    {
      id: 'three-panel-collage',
      label: 'Three Panel Collage FI',
      width: GW,
      height: GH,
      background: '#FFFFFF',
      groups: ['Left player', 'Middle player', 'Right player'],
      layers: [
        ...[
          [0, 'Left player', PEOPLE.a, 'collage-badge-1.webp'],
          [322, 'Middle player', PEOPLE.b, 'collage-badge-2.webp'],
          [644, 'Right player', PEOPLE.a, 'collage-badge-3.webp'],
        ].flatMap(([x, group, p, badge], i) => {
          // Badge centred in its panel.
          const bx = x + (316 - 168.66) / 2;
          return [
            { type: 'photo', id: `p${i + 1}Photo`, label: 'Photo', group, x, y: 0, w: 316, h: GH, fill: '#111418', placeholder: person(p, { x, y: 0, w: 316, h: GH }, 0.5, 0.25, 1.15) },
            { type: 'rect', x, y: 0, w: 316, h: GH, gradient: { from: [0, 402.9], to: [0, 637.1], stops: [[0, 'rgba(0,0,0,0)'], [1, '#000000']] } },
            { type: 'photo', id: `p${i + 1}Logo`, label: 'Logo', group, x: bx, y: 448.85, w: 168.66, h: 167.15, shape: 'circle', fill: '#FFFFFF', fit: 'contain', fitPadding: 18, placeholder: { src: DIR + badge, x: bx, y: 448.85, w: 168.66, h: 167.15, anchor: 'fill' } },
            { type: 'rect', x: bx + LINE_PX / 2, y: 448.85 + LINE_PX / 2, w: 168.66 - LINE_PX, h: 167.15 - LINE_PX, shape: 'circle', stroke: '#FFFFFF', strokeWidth: LINE_PX },
          ];
        }),
      ],
    },
    {
      id: 'two-up-collage',
      label: 'Two Up Collage FI',
      width: GW,
      height: GH,
      background: '#FFFFFF',
      layers: [
        { type: 'photo', id: 'left', label: 'Left photo', x: 0, y: 0, w: 478.12, h: GH, fill: '#FFFFFF', placeholder: person(PEOPLE.a, { x: 0, y: 0, w: 478.12, h: GH }, 0.45, 0.27, 1.15) },
        { type: 'photo', id: 'right', label: 'Right photo', x: 481.88, y: 0, w: 478.12, h: GH, fill: '#FFFFFF', placeholder: person(PEOPLE.b, { x: 481.88, y: 0, w: 478.12, h: GH }, 0.55, 0.27, 1.15) },
        { type: 'rect', x: 480 - LINE_PX / 2, y: 0, w: LINE_PX, h: GH, fill: '#FFFFFF' },
        { type: 'photo', id: 'logo1', label: 'Top logo', x: 353.88, y: 52.71, w: 248.77, h: 248.77, shape: 'circle', fill: '#FFFFFF', fit: 'contain', fitPadding: 40, placeholder: { src: DIR + 'logo-pga-tour.webp', x: 416.4, y: 93.99, w: 130.04, h: 166.34, anchor: 'fill' } },
        { type: 'rect', x: 353.88 + LINE_PX / 2, y: 52.71 + LINE_PX / 2, w: 248.77 - LINE_PX, h: 248.77 - LINE_PX, shape: 'circle', stroke: '#FFFFFF', strokeWidth: LINE_PX },
        { type: 'photo', id: 'logo2', label: 'Bottom logo', x: 355.76, y: 336.94, w: 248.77, h: 248.77, shape: 'circle', fill: '#FFFFFF', fit: 'contain', fitPadding: 40, placeholder: { src: DIR + 'logo-let.webp', x: 384.72, y: 347.46, w: 188.39, h: 231.35, anchor: 'fill' } },
        { type: 'rect', x: 355.76 + LINE_PX / 2, y: 336.94 + LINE_PX / 2, w: 248.77 - LINE_PX, h: 248.77 - LINE_PX, shape: 'circle', stroke: '#FFFFFF', strokeWidth: LINE_PX },
      ],
    },
    {
      id: 'photo-collage',
      label: 'Photo Collage',
      menu: 'images',
      width: COLLAGE.W,
      height: COLLAGE.H,
      exportScale: 2,
      background: 'theme.collage',
      layers: collageSlots,
      relayout: relayoutPhotoCollage,
      // Panel: "Add photos" picks several at once and fills the empty boxes.
      multiPhoto: true,
    },
    {
      id: 'nfl-scorecard',
      label: 'NFL Scorecard',
      menu: 'scorecards',
      width: SCORE.W,
      height: SCORE.H,
      exportScale: 1,
      brandPicker: false,
      background: '#F4F4F4',
      layers: [
        { type: 'team', id: 'team1', label: 'Left team', league: 'nfl', default: 'nfl-jax' },
        { type: 'team', id: 'team2', label: 'Right team', league: 'nfl', default: 'nfl-pit' },
        { type: 'text', id: 'score1', label: 'Score 1', labelFrom: 'team1', panelOnly: true, default: '27', maxLength: 3, inputMode: 'numeric', font: { ...SCORE_FONT.score, size: 122 } },
        { type: 'text', id: 'score2', label: 'Score 2', labelFrom: 'team2', panelOnly: true, default: '9', maxLength: 3, inputMode: 'numeric', font: { ...SCORE_FONT.score, size: 122 } },
        { type: 'custom', draw: drawScoreBackdrop, fonts: [SCORE_FONT.city, SCORE_FONT.name] },
        { type: 'photo', id: 'photo', label: 'Photo', takesUpload: true, aiCutout: true, cutoutCover: SCORE.card, x: 0, y: 0, w: SCORE.W, h: SCORE.H, fit: 'auto', placeholder: { src: DIR + 'sample-nfl-scorecard.webp', x: 0, y: 0, w: SCORE.W, h: SCORE.H, anchor: 'fill' } },
        { type: 'custom', draw: drawScoreCard },
      ],
    },
  ];
})();
