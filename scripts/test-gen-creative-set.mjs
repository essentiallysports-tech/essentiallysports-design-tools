// Generate "Creative" set rules (gen-set lane, 2026-11-30). The owner's live
// Steph Curry run: 2 near-identical typographic posters + 2 Swiss grids, all
// text-only, judge 2.5-3.4 badged "On-brand". The coordinator's live baseline
// added the headline cases ("Thunder" x3, "Giannis puts up", "Bron" x4, the
// brief pasted whole). Every AI call is mocked; no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const COMPOSE = require(path.resolve('frameup-compose.js'));
const C = require(path.resolve('netlify/functions/_composer.js'));
const GATE = require(path.resolve('generate-gate.js'));
const gw = require(path.resolve('netlify/functions/_ai-gateway.js'));
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed += 1; };

const CURRY = "Warriors' Steph Curry provides rehab update, return timetable for oblique injury\nSport: NBA";
const SGA = 'SGA scores 45 to lead the Thunder past the Nuggets\nSport: NBA';
const GIANNIS = "Giannis puts up 35 and 15 in the Bucks' win over the Celtics\nSport: NBA";
const CLARK = 'Caitlin Clark passes 2,000 career points\nSport: WNBA';
const BRON = 'Bron drops 40 as the Lakers beat the Suns\nSport: NBA';
const NAMES = { 'Steph Curry': /Steph Curry/, SGA: /\bSGA\b/, Giannis: /Giannis/, Bron: /\bBron\b/ };
const nameCandidates = text => Object.entries(NAMES).filter(([, re]) => re.test(text)).map(([n]) => n);

const photosOf = person => [1, 2, 3, 4].map(i => ({ url: `https://img/${encodeURIComponent(person)}-${i}.jpg`, kind: i === 1 ? 'action' : 'portrait', person, score: 1 }));
const assetsWith = on => C.setAssetService({ findPhotos: async a => (on && a.person ? { ok: true, photos: photosOf(a.person), cutouts: [] } : { ok: true, photos: [] }) });

// The mocked Gateway: the director's reply per brief, the requests it got.
const keep = { aiText: gw.aiText, gatewayConfigured: gw.gatewayConfigured };
let directorReply = () => ({ directions: [], headlines: [] });
const sent = [];
gw.gatewayConfigured = () => true;
gw.aiText = async req => {
  sent.push(req);
  const brief = String(req.messages?.[0]?.content || '').match(/Brief: ([^\n]*)/)?.[1] || '';
  return { text: JSON.stringify(directorReply(brief)), cost: 0.05, model: 'anthropic/claude-opus-test' };
};
const plan = (brief, { photos = true, want = 4 } = {}) => {
  assetsWith(photos);
  return C.plan({ brief, found: { articles: [] }, want, lessons: [], fresh: true, nameCandidates });
};
const typeOnlyCount = v => v.directions.filter(d => !C.usesPhoto(d.candidates[0])).length;
const read = brief => C.readCreative(brief, {}, { nameCandidates });

try {
  // ── 1. Photos exist: at most ONE type-only design, photo-led first ───────
  {
    // The director picks the owner's live set: two type posters and two photo looks.
    directorReply = () => ({
      directions: [
        { story: 's1', archetype: 'typographic', headline: 'Curry eyes his return', tone: 'dark', photo: '' },
        { story: 's1', archetype: 'swiss-grid', headline: 'Rehab timetable for Steph', tone: 'light', photo: '' },
        { story: 's1', archetype: 'team-post', headline: 'Steph is coming back', tone: 'vivid', photo: 'p1a' },
        { story: 's1', archetype: 'film-strip', headline: 'Inside Curry rehab', tone: 'dark', photo: 'p1b' },
      ],
      headlines: [{ story: 's1', text: 'The Warriors wait on Curry' }, { story: 's1', text: 'Oblique injury, return in sight' }, { story: 's1', text: 'Curry rehab: what we know' }],
    });
    const v = await plan(CURRY);
    ok(v.directions.length >= 3, `photos exist: a full set (${v.directions.map(d => d.archetype)})`);
    ok(typeOnlyCount(v) <= 1, `at most 1 type-only design: ${v.directions.map(d => `${d.archetype}:${C.usesPhoto(d.candidates[0])}`)}`);
    const firstBare = v.directions.findIndex(d => !C.usesPhoto(d.candidates[0]));
    ok(firstBare < 0 || firstBare === v.directions.length - 1, 'photo-led designs come first, the type-only one last');
    ok(v.review.checks.imageLed.ok && v.review.checks.esLook.ok, 'set checks: image-led and the ES look pass');
  }

  // ── 2. topUp never clones (same layout + same / near-same headline) ──────
  {
    // No photos and only the two type posters fit: the live run's clones.
    directorReply = () => ({
      directions: [
        { story: 's1', archetype: 'typographic', headline: 'Curry eyes his return', tone: 'dark' },
        { story: 's1', archetype: 'swiss-grid', headline: 'Rehab timetable for Steph', tone: 'light' },
      ],
      headlines: [],
    });
    const v = await plan(CURRY, { photos: false });
    const pairs = v.directions.flatMap((a, i) => v.directions.slice(i + 1).map(b => [a, b]));
    ok(pairs.every(([a, b]) => !(a.archetype === b.archetype && C.nearSame(a.headline, b.headline))), `no clone: ${v.directions.map(d => `${d.archetype}/${d.headline}`)}`);
    ok(new Set(v.directions.map(d => C.nearSame ? d.headline.toLowerCase() : d.headline)).size === v.directions.length, 'every headline is its own');
    ok(v.directions.length < 4 && /strong designs?; a \d(?:st|nd|rd|th) would repeat one\./.test(v.note), `a short set says why: "${v.note}"`);
    ok(v.review.checks.clones.ok, 'set check: clones');
    // With director spare lines, the same look may come back with a genuinely new headline.
    directorReply = () => ({
      directions: [
        { story: 's1', archetype: 'typographic', headline: 'Curry eyes his return', tone: 'dark' },
        { story: 's1', archetype: 'swiss-grid', headline: 'Rehab timetable for Steph', tone: 'light' },
      ],
      headlines: [{ story: 's1', text: 'The Warriors wait on Curry' }, { story: 's1', text: 'Oblique injury, return in sight' }, { story: 's1', text: 'Curry eyes his return' }],
    });
    const w = await plan(CURRY, { photos: false });
    const heads = w.directions.map(d => d.headline);
    ok(heads.every((h, i) => heads.slice(0, i).every(o => !C.nearSame(o, h))), `second takes carry new headlines: ${heads}`);
    ok(!heads.some(h => /Warriors' Steph Curry provides rehab update/i.test(h)), 'no brief cut used as a headline when the director wrote lines');
  }

  // ── 3. Headlines: never a bare name, a cut brief or the brief pasted whole ──
  {
    const sga = read(SGA);
    ok(C.weakHeadline('Thunder', sga, sga.stories[0]) === 'a bare name', '"Thunder" is a bare name');
    ok(C.weakHeadline('THE THUNDER', sga, sga.stories[0]) === 'a bare name', '"The Thunder" is a bare name');
    ok(C.weakHeadline('SGA', sga, sga.stories[0]) === 'a bare name', '"SGA" is a bare name');
    const gi = read(GIANNIS);
    ok(C.weakHeadline('Giannis puts up', gi, gi.stories[0]) === 'the brief cut off mid-clause', '"Giannis puts up" is cut off');
    ok(C.weakHeadline('Giannis', gi, gi.stories[0]) === 'a bare name', '"Giannis" is a bare name');
    const bron = read(BRON);
    ok(C.weakHeadline('Bron', bron, bron.stories[0]), '"Bron" is a bare name');
    ok(C.weakHeadline('Bron drops', bron, bron.stories[0]), '"Bron drops" (before the 40) is cut off');
    // Eval cases (gen-creative briefs.json): a verb cut before its number, the long brief pasted, and two that are fine.
    const wemby = read("Wemby swats 8 shots in the Spurs' 112-98 win over the Jazz\nSport: NBA");
    ok(C.weakHeadline('Wemby swats', wemby, wemby.stories[0]) === 'the brief cut off mid-clause', '"Wemby swats" is cut off');
    const kd = read("KD passes Hakeem Olajuwon for 10th on the NBA's all-time scoring list\nSport: NBA");
    ok(C.weakHeadline("KD passes Hakeem Olajuwon for 10th on the NBA's all-time scoring list", kd, kd.stories[0]) === 'the brief pasted whole', 'a 9+ word brief pasted whole is not a headline');
    const jokic = read('Nikola Jokic: 31 points, 14 rebounds, 11 assists as the Nuggets beat the Heat 121-110\nSport: NBA');
    ok(!C.weakHeadline('Nikola Jokic: 31 points, 14 rebounds', jokic, jokic.stories[0]), 'a stat list cut between numbers reads');
    const lakers = read('Lakers start the season 12-2 behind Luka Doncic.\nSport: NBA');
    ok(!C.weakHeadline('Lakers start the season', lakers, lakers.stories[0]), '"the season | 12-2" is a noun before the number, not a cut');
    const clark = read(CLARK);
    ok(C.echoesBrief('Caitlin Clark passes 2,000 career points', clark), 'the brief pasted whole is an echo');
    ok(!C.weakHeadline('Clark joins the 2,000 club', clark, clark.stories[0]), 'a real headline reads');
    // An explicit "Headline:" line is the person's words: kept verbatim.
    const own = read('Headline: Thunder\nSGA scores 45 to lead the Thunder past the Nuggets\nSport: NBA');
    ok(C.weakHeadline('Thunder', own, own.stories[0]) === '' || own.headline === '', 'the person\'s own headline is never "weak"');
    // Spare lines are checked like the director's own.
    const spares = C.spareHeadlines({ headlines: ['Thunder', 'SGA scores 45 to lead the Thunder past the Nuggets', 'Shai takes over Denver', 'Thunder roll past the Nuggets', { story: 's1', text: 'Thunder roll past Nuggets' }] }, sga);
    ok(spares.map(s => s.text).join('|') === 'Shai takes over Denver|Thunder roll past the Nuggets', `spares: no bare name, no pasted brief, no near-repeat (${spares.map(s => s.text)})`);
  }
  {
    // The live baseline, replayed: the director writes 1 design + spare lines;
    // the code-filled designs take the spares, never "Thunder" x3.
    const cases = [
      [SGA, 'Thunder roll past the Nuggets', ['SGA drops 45 on Denver', 'Shai takes over in Denver', 'OKC keeps rolling', 'Denver had no answer', 'Shai owns the night']],
      [GIANNIS, 'Giannis runs over Boston', ['The Greek Freak bullies Boston', 'Bucks bounce the Celtics', 'Giannis owns the paint', 'Milwaukee rides the Freak']],
      [CLARK, 'Clark joins the 2,000 club', ['Caitlin Clark keeps climbing', 'Another Clark milestone', 'Clark hits a new mark', 'Nobody scores like Clark']],
      [BRON, 'Bron still runs LA', ['Lakers handle the Suns', 'King James turns back time', 'Forty for the King', 'Vintage Bron in Phoenix']],
    ];
    for (const [brief, lead, extra] of cases) {
      directorReply = () => ({ directions: [{ story: 's1', archetype: 'typographic', headline: lead, tone: 'dark', factIds: ['f1'] }], headlines: extra.map(text => ({ story: 's1', text })) });
      for (const photos of [true, false]) {
        const v = await plan(brief, { photos });
        const r = read(brief);
        const heads = v.directions.map(d => d.headline);
        // A person's name alone only as the name tag of a stats / quote look (never a team, never a cover).
        ok(v.directions.every(d => !C.weakHeadline(d.headline, r, r.stories[0]) || C.nameTagOk(d, r)), `${brief.split('\n')[0]} (${photos ? 'photos' : 'no photos'}): no bare name or cut brief: ${v.directions.map(d => `${d.archetype}:${d.headline}`)}`);
        ok(!heads.some(h => /^(?:the )?(?:thunder|nuggets|bucks|celtics|lakers|suns)$/i.test(h)), `never a team name alone: ${heads}`);
        ok(heads.every((h, i) => heads.slice(0, i).every(o => !C.nearSame(o, h))), `distinct headlines: ${heads}`);
        ok(heads.filter(h => C.echoesBrief(h, r)).length <= (photos ? 0 : 1), `the brief pasted at most once, never while director lines are left: ${heads}`);
        ok(v.review.checks.headlines.ok, `set check: headlines (${v.review.checks.headlines.bad})`);
        // Photos and enough director lines: the count asked for, never short (one photo may serve several looks).
        if (photos) ok(v.directions.length === 4 && !v.note, `photos + director lines: 4 of 4 (${v.directions.length}, "${v.note}")`);
        // No photos: the same look at most twice (each with its own headline), never 4x swiss-grid.
        if (!photos) ok(Math.max(...Object.values(v.directions.reduce((m, d) => ({ ...m, [d.archetype]: (m[d.archetype] || 0) + 1 }), {}))) <= 2, `never one look 3-4 times: ${v.directions.map(d => d.archetype)}`);
        if (photos) ok(v.directions.filter(d => !C.usesPhoto(d.candidates[0])).length <= 1, `photos: at most 1 type-only (${v.directions.map(d => d.archetype)})`);
      }
    }
  }

  // ── 4. The director sees the ES look ──────────────────────────────────────
  {
    sent.length = 0;
    directorReply = () => ({ directions: [], headlines: [] });
    await plan(CURRY);
    const director = sent.find(r => /Brief: /.test(String(r.messages?.[0]?.content || '')));
    ok(director, 'the director was called');
    const blocks = director.messages.flatMap(m => (Array.isArray(m.content) ? m.content : []));
    const images = blocks.filter(b => b.type === 'image');
    ok(images.length >= 3 && images.length <= 4, `3-4 reference images (${images.length})`);
    ok(images.every(b => b.source?.media_type === 'image/jpeg' && b.source.data.length < 60000), 'small JPEGs only');
    ok(blocks.some(b => b.type === 'text' && /Match this visual language/.test(b.text)), '"match this visual language"');
    ok(typeof director.messages[0].content === 'string' && director.messages[director.messages.length - 1].role === 'user', 'request first, references last (a user turn)');
    ok(/spare headlines/.test(String(director.messages[0].content)) && /"headlines"/.test(C.DIRECTOR_SYSTEM()), 'the director is asked for spare headlines');
    // Off switch for the images.
    process.env.GENERATE_DIRECTOR_REFS = '0';
    ok(C.directorRefContent(read(CURRY)).length === 0, 'GENERATE_DIRECTOR_REFS=0 sends none');
    delete process.env.GENERATE_DIRECTOR_REFS;
  }

  // ── 5. The esLook check flags a text-only design when photos exist ───────
  {
    const r = read(CURRY);
    const photos = { 'Steph Curry': [{ src: 'https://img/curry-1.jpg', person: 'Steph Curry', id: 'p1a' }] };
    const dir = { archetype: 'typographic', story: 's1', headline: 'Curry eyes his return', person: 'Steph Curry', factIds: [] };
    const scene = COMPOSE.build('typographic', C.inputsFor(dir, r, { photos: {}, cutouts: {}, art: {} }), 0);
    const flagged = C.esLookCheck(scene, dir, r, { photos, cutouts: {} });
    ok(flagged.some(x => x.rule === 'es-photo' && x.level === 'error'), `type-only with photos is flagged: ${JSON.stringify(flagged)}`);
    ok(!C.esLookCheck(scene, dir, r, { photos: {}, cutouts: {} }).length, 'no photos at all: nothing to flag');
    ok(C.codeCritique(scene, dir, r, { photos, cutouts: {} }).improvements.some(i => /photo/i.test(i.text)), 'codeCritique carries it');
    const checks = C.setChecks([{ id: 'd1', ...dir, tone: 'dark', candidates: [scene] }, { id: 'd2', ...dir, archetype: 'swiss-grid', headline: 'Rehab timetable', tone: 'light', candidates: [scene] }], r, { photos, cutouts: {} });
    ok(!checks.esLook.ok && !checks.imageLed.ok, 'setChecks: two type-only designs with photos fail esLook and imageLed');
  }

  // ── 6. The judge gate: under 3.5 -> one more pass -> still weak -> dropped ─
  {
    const low = { hierarchy: 3, focal: 3, readability: 4, brand: 3, originality: 2, image: 2, labels: 4, stats: 4, board: 2 };
    const high = { hierarchy: 4, focal: 4, readability: 5, brand: 4, originality: 4, image: 4, labels: 5, stats: 5, board: 4 };
    const img = `data:image/jpeg;base64,${Buffer.alloc(3000, 7).toString('base64')}`;
    C.JUDGE_CACHE.clear();
    gw.aiText = async () => ({ text: JSON.stringify({ directions: [{ id: 'd1', best: 'd1c1', scores: { d1c1: high }, repairs: [] }, { id: 'd2', best: 'd2c1', scores: { d2c1: low }, repairs: [] }] }), cost: 0.03, model: 'm' });
    const judged = await C.judge({ brief: CURRY, sets: [{ direction: 'd1', archetype: 'team-post', items: [{ id: 'd1c1', image: img }] }, { direction: 'd2', archetype: 'typographic', items: [{ id: 'd2c1', image: `${img}A` }] }] });
    const [d1, d2] = judged.directions;
    ok(d1.quality.label === 'Strong' && !d1.quality.weak, `4+ is "Strong" (${d1.quality.total})`);
    ok(d2.quality.weak && d2.quality.label === 'Below the bar', `under 3.5 / board 2 is weak (${d2.quality.total})`);
    // The page's flow: the weak pick gets the one extra pass even with no repair...
    const picks = [{ id: 'd1', applied: [], quality: d1.quality }, { id: 'd2', applied: [], quality: d2.quality }];
    ok(GATE.secondLookIds(picks).join() === 'd2', 'the weak design gets the second look (repair / re-score)');
    // ...the second look still scores it low: it is held back.
    C.JUDGE_CACHE.clear();
    gw.aiText = async () => ({ text: JSON.stringify({ directions: [{ id: 'd2', best: 'd2c1', scores: { d2c1: { ...low, board: 3 } }, repairs: [] }] }), cost: 0.01, model: 'm' });
    const second = await C.judge({ brief: CURRY, recheck: true, sets: [{ direction: 'd2', archetype: 'typographic', items: [{ id: 'd2c1', image: `${img}B` }] }] });
    const after = picks.map(p => (p.id === 'd2' ? GATE.afterSecondLook(p, second.directions[0]) : p));
    const gated = GATE.gate(after);
    ok(gated.shown.map(p => p.id).join() === 'd1' && gated.below.map(p => p.id).join() === 'd2', 'still under 3.5 after the pass: dropped from the shown set');
    // A whole weak set shows its best few, labelled honestly.
    const allWeak = GATE.gate([{ id: 'a', quality: GATE.qualityOf({ total: 3.4 }) }, { id: 'b', quality: GATE.qualityOf({ total: 2.5 }) }, { id: 'c', quality: GATE.qualityOf({ total: 3.1 }) }]);
    ok(allWeak.allWeak && allWeak.shown.map(p => p.id).join() === 'a,c' && /bar/.test(allWeak.note), `all weak: the best 2, honest note ("${allWeak.note}")`);
    // A repaired design that is good now is shown.
    const fixed = GATE.afterSecondLook({ id: 'x', quality: GATE.qualityOf({ total: 3.2 }) }, { quality: GATE.qualityOf({ total: 3.8, board: 3 }) });
    ok(!fixed.quality.weak && fixed.quality.label === 'Good', 'a repaired design at 3.8 is "Good" and shown');
  }

  // ── 7. The label comes from the score (no fixed "On-brand") ───────────────
  {
    ok(GATE.qualityOf({ total: 4.3, board: 4 }).label === 'Strong', '4.3 -> Strong');
    ok(GATE.qualityOf({ total: 3.6, board: 3 }).label === 'Good', '3.6 -> Good');
    ok(GATE.qualityOf({ total: 3.9, board: 2 }).label === 'Below the bar', 'board 2 -> Below the bar');
    ok(GATE.qualityOf({ total: 3.2 }).weak, '3.2 is weak');
    ok(GATE.qualityOf({ total: 3 }, 'heuristic').label === '', 'the free quick check is never graded');
    const js = fs.readFileSync('generate-creative.js', 'utf8');
    ok(!/<span>On-brand<\/span>/.test(js), 'no hard-coded "On-brand" badge');
    ok(/quality\?\.label/.test(js) && /Q\(\)\.gate\(/.test(js) && /secondLookIds/.test(js), 'the page grades, gates and re-checks with generate-gate.js');
    ok(/below the bar/.test(js), 'weak designs collapse under "below the bar"');
    const html = fs.readFileSync('generate.html', 'utf8');
    ok(html.indexOf('generate-gate.js?v=') > 0 && html.indexOf('generate-gate.js?v=') < html.indexOf('generate-creative.js?v='), 'generate.html loads the gate before generate-creative.js');
  }
} finally {
  gw.aiText = keep.aiText;
  gw.gatewayConfigured = keep.gatewayConfigured;
}
console.log(`test-gen-creative-set: ${passed} checks passed`);
