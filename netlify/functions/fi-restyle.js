// FrameUp Hero FI (fi-studio.html): the ES homepage "black and white" feature
// image. The page builds the final image itself (cut-out, grey paper grain,
// layout, black fade, exact sizes) on a canvas. This endpoint does the two
// AI steps it can't:
//
//   POST { op: 'restyle', imageUrl }                       one licensed ES photo
//   POST { op: 'restyle', imageDataUrl, credit, rightsConfirmed: true }  an upload
//        -> one image EDIT of that photo (Gemini via the Vercel AI Gateway):
//           skin, face and hair to B&W, team colours kept, background plain
//           grey. The page uses it as a colour guide on the ORIGINAL photo by
//           default ("Original face"); "AI retouch" (opt-in, disclosed) shows
//           the AI pixels. Never a person drawn from text.
//   POST { op: 'subjects', text }  the people named in a headline (or an ES
//        article link: its og:title is read, never rewritten). Cheapest model.
//   POST { op: 'cutout', imageUrl | imageDataUrl + credit + rightsConfirmed, aspect }
//        -> Newsletter (NFL Scorecard photo slot): one GPT image edit of that
//           photo with a see-through background (players cut out, skin and
//           helmets B&W, kit colours kept). Open to every ES person. The page
//           uses it the same way: a guide for the cut-out and kept colours on
//           the ORIGINAL photo (fi-render.js), never the AI's faces.
//   GET  -> { configured, access, model, perSubjectUsd, promptVersion }
//
// Gates, in order: OPTIONS / method, verifyEsUser (@essentiallysports.com),
// FI_ACCESS ('admins' = is_es_designer_admin only), Gateway configured,
// aiSpendGate (free mode -> { ok, mode: 'free', skipped }), the per-server
// and per-person hourly limits, input checks. Every call is logged to
// frameup_ai_usage (feature fi-restyle / fi-subjects) with its real cost.
// Never logs request bodies or keys.
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { verifyEsUser, authConfig } = require('./_supabase-auth.js');
const {
  gatewayConfigured, aiImageEdit, aiText, isBudgetError, userOverHourlyLimit,
  aiSpendGate, freeModeGate, withAiMode, IMAGE_PRICES,
} = require('./_ai-gateway.js');
const { _internals: { isAllowedImageUrl } } = require('./es-image-search.js');

// Feature switch (code, not env): 'admins' = admins only, true = every ES
// person, false = off. Keep in step with FEATURES.webFi in app-shell.js.
const FI_ACCESS = 'admins';

// ─── AI-TOOLS: the image-edit models (one marked table) ─────────────────
// Gemini Nano Banana 2.1 kept the pose, patches and framing best in the
// 2026-12-08 probe ($0.042 measured, 18 s). Gemini 3.1 Flash Image is the
// fallback (same reply shape). gpt-image-2 is NOT a fallback: it reframes.
const FI_MODELS = Object.freeze({
  primary: process.env.AI_FI_RESTYLE_MODEL || 'google/gemini-nano-banana-2.1',
  fallback: process.env.AI_FI_RESTYLE_FALLBACK_MODEL || 'google/gemini-3.1-flash-image',
});
const PROMPT_VERSION = 'fi-bw-2';

// ─── AI-TOOLS: the newsletter cut-out (op 'cutout') ─────────────────────
// GPT Image 2.6 Sunburst ("precise editing") with background 'transparent'
// and input_fidelity 'high': in the 2026-12-24 probe (3 ES NFL photos, group,
// pair, single) it kept the framing pixel-exact (line-up s = 1, no shift,
// score 0.94-0.96), cost $0.0434-0.0435 and took 23-29 s. gpt-image-2
// refuses background 'transparent' (400). No fallback model: a Gemini guide
// has a grey background, and the page keeps the plain photo on failure.
const CUTOUT = Object.freeze({
  model: process.env.AI_NL_CUTOUT_MODEL || 'openai/gpt-image-2.6-sunburst',
  // nl-cutout-2: also leaves out blurred people and small edge-cut parts.
  // (output_format 'webp' was tried on 2026-12-24: the Gateway still sends
  // PNG, so big replies are shrunk here instead, see shrinkPng.)
  promptVersion: 'nl-cutout-2',
  // true = every ES person (Newsletter is open to all); false = off.
  access: true,
  timeoutMs: 50000,
});
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const MAX_FETCH_BYTES = 8 * 1024 * 1024;
// Vercel caps a function response at about 4.5 MB.
const MAX_RESULT_BASE64 = 4.2 * 1024 * 1024;
const HOURLY_LIMIT = Number(process.env.FI_RESTYLE_HOURLY_LIMIT || 40);
// One time budget for the whole request (vercel.json maxDuration is 60 s):
// the primary edit gets at most primaryMs of what is left, and the fallback
// only starts when at least fallbackMinMs remain, so the function is never
// killed mid-call (a killed call can still be billed but is never logged).
const TIMING = { budgetMs: 55000, primaryMs: 40000, fallbackMinMs: 25000, minStartMs: 5000, marginMs: 2000 };
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DISCLOSURE = 'AI-restyled from a licensed ES photo. The AI may alter details.';
const CUTOUT_DISCLOSURE = 'Cut out with AI from a licensed photo; every pixel shown is from the photo.';
const recent = new Map();

function json(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}

function access(env = process.env) {
  if (String(env.FRAMEUP_FI || '').toLowerCase() === 'off') return false;
  return FI_ACCESS;
}

// The edit the model sees. Framing must not move (the page lines the result
// up with the original photo), and the background must be plain so the page
// can cut it out.
function restylePrompt(team = '') {
  const lines = [
    'Edit this exact photo. Keep the same person, pose, framing, crop, camera angle and image proportions exactly; do not move, zoom, reframe or redraw the composition, and keep the face, hair and features unchanged.',
    'Restyle it as an editorial sports feature image: convert the main person\'s skin, face, hair, headwear and any white, black or grey clothing to high-contrast black-and-white (deep blacks, bright highlights, crisp clarity).',
    'Keep the team colours on the jersey, numbers, trim, logos and patches in their original full saturated colour.',
    'Replace the entire background, including crowds, other people, signs and the field, with a flat plain light grey (#ECECEC).',
    'No gradients, no vignette, no texture, no text, no added logos, no borders, no outline or glow.',
  ];
  const hint = cleanName(team);
  if (hint) lines.push(`Team colours to keep: ${hint}.`);
  return lines.join(' ');
}

// The cut-out edit: same framing rule as the restyle, but the background
// goes see-through (GPT image), helmets go B&W and their decals keep colour.
function cutoutPrompt() {
  return [
    'Edit this exact photo. Keep the same people, poses, framing, crop, camera angle and image proportions exactly; do not move, zoom, reframe, extend or redraw the composition, and keep every face, hair and feature unchanged.',
    'Cut out the main players in the foreground and make everything else fully transparent: the crowd, stadium, field, signs and any blurred people in the background.',
    'Leave out anyone who is blurred or out of focus, even close to the camera, and any small part of a person cut off by the photo\'s edge; keep the sharp, in-focus players whole.',
    'Restyle the players as an editorial sports feature image: convert skin, faces, hair, helmet shells and any white, black or grey clothing to high-contrast black-and-white.',
    'Keep the team colours on the jerseys, numbers, trim, logos, helmet decals and patches in their original full saturated colour.',
    'No shadow, no outline, no glow, no text, no added logos.',
  ].join(' ');
}

// GPT image size for the cut-out: the photo's own shape. A GPT image edit
// draws the photo into the size it is asked for; when that shape differs from
// the photo, it crops, zooms or redraws the scene (2026-12-24: a 2.4:1 photo
// asked at 1536x1024 came back recomposed, players moved and helmets added,
// line-up 0.45; the same photo at 1920x800 kept the framing, s = 1, 0.92).
// So: the standard size when the photo is that shape (within 1%), else the
// size of the photo's shape (sides in steps of 16, about 1536 x 1024 pixels,
// shape kept within 3:1, sides at most 3840; the Gateway takes any such size,
// and the price stays about the same).
const CUTOUT_AREA = 1536 * 1024;
const CUTOUT_STANDARD = [[1536, 1024], [1024, 1024], [1024, 1536]];
function cutoutSize(aspect) {
  let a = Number(aspect);
  if (!Number.isFinite(a) || a <= 0) return '1536x1024';
  for (const [w, h] of CUTOUT_STANDARD) if (Math.abs(Math.log(a * h / w)) < 0.01) return `${w}x${h}`;
  a = Math.min(3, Math.max(1 / 3, a));
  let best = null;
  for (let h = 256; h <= 3840; h += 16) {
    const w = Math.round((h * a) / 16) * 16;
    if (w < 256 || w > 3840) continue;
    const area = w * h;
    if (area < 0.85 * CUTOUT_AREA || area > 1.05 * CUTOUT_AREA) continue;
    const miss = Math.abs(Math.log(w / h / a)) + 0.02 * Math.abs(Math.log(area / CUTOUT_AREA));
    if (!best || miss < best.miss) best = { w, h, miss };
  }
  return best ? `${best.w}x${best.h}` : '1536x1024';
}

function cutoutAccess(env = process.env) {
  if (String(env.FRAMEUP_NL_CUTOUT || '').toLowerCase() === 'off') return false;
  return CUTOUT.access;
}

function cleanName(value) {
  return String(value || '').replace(/[^\p{L}\p{N} .,'&-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

// Best effort, per server instance only (a Map in memory: each Vercel
// instance has its own and loses it on a cold start). Counted only for paid
// calls (after input checks and the cache). The shared limit across
// instances is userOverHourlyLimit (frameup_ai_usage).
function underLimit(email, limit = HOURLY_LIMIT, now = Date.now()) {
  const times = (recent.get(email) || []).filter(at => now - at < 3600e3);
  if (times.length >= limit) { recent.set(email, times); return false; }
  times.push(now);
  recent.set(email, times);
  return true;
}

// Image type from the bytes, not the label.
function sniff(bytes) {
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
  if (bytes.slice(0, 4).toString('latin1') === 'RIFF' && bytes.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return '';
}

function parseUpload(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!match) return { status: 400, error: 'Send a JPG, PNG or WebP photo.' };
  if (Math.floor(match[2].length * 3 / 4) > MAX_UPLOAD_BYTES + 3) return { status: 413, error: 'That photo is over 3 MB. FrameUp shrinks photos before sending; try again or use a smaller one.' };
  const bytes = Buffer.from(match[2], 'base64');
  const mime = sniff(bytes);
  if (!bytes.length || !mime) return { status: 400, error: 'That file is not a JPG, PNG or WebP photo.' };
  return { bytes, mime };
}

// Licensed ES photos only: the server fetches the bytes itself from an
// approved ES host (never trusts bytes the browser says came from ES).
async function fetchEsPhoto(imageUrl) {
  let parsed;
  try { parsed = new URL(String(imageUrl || '')); } catch { return { status: 400, error: 'That is not an ES photo link.' }; }
  if (!isAllowedImageUrl(parsed)) return { status: 400, error: 'Only ES Image Pool photos can be used here.' };
  let response;
  try {
    response = await fetch(parsed.toString(), {
      redirect: 'error',
      headers: { 'User-Agent': 'ES-Designer/1.0 (+https://www.essentiallysports.com/)', Accept: 'image/webp,image/png,image/jpeg;q=0.9' },
      signal: AbortSignal.timeout(15000),
    });
  } catch { return { status: 502, error: 'The photo could not be fetched. Try another one.' }; }
  if (!response.ok) return { status: 502, error: 'The photo could not be fetched. Try another one.' };
  const length = Number(response.headers.get('content-length') || 0);
  if (length > MAX_FETCH_BYTES) return { status: 413, error: 'That photo is too large. Pick another one.' };
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_FETCH_BYTES) return { status: 413, error: 'That photo is too large. Pick another one.' };
  const mime = sniff(bytes);
  if (!IMAGE_TYPES.has(mime)) return { status: 400, error: 'That photo is not a JPG, PNG or WebP.' };
  return { bytes, mime };
}

// A short memory on this server: the same photo with the same prompt and
// model is never paid for twice within 30 minutes (the page also keeps its
// own copy in the browser). Nothing is written to Supabase: no egress.
const CACHE_MS = 30 * 60 * 1000;
const CACHE_MAX = 6;
const cache = new Map();
function cacheKey(bytes, team, kind = 'restyle', extra = '') {
  const tag = kind === 'cutout' ? `cutout|${CUTOUT.promptVersion}|${CUTOUT.model}|${extra}` : `${PROMPT_VERSION}|${FI_MODELS.primary}|${cleanName(team).toLowerCase()}`;
  return crypto.createHash('sha256').update(bytes).update(`|${tag}`).digest('hex');
}
function cacheGet(key, now = Date.now()) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (now - hit.at > CACHE_MS) { cache.delete(key); return null; }
  return hit;
}
function cachePut(key, value, now = Date.now()) {
  cache.set(key, { ...value, at: now });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

async function isAdmin(token) {
  if (!token) return false;
  try {
    const config = authConfig();
    const response = await fetch(`${config.url}/rest/v1/rpc/is_es_designer_admin`, {
      method: 'POST',
      headers: { apikey: config.publishableKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return false;
    return (await response.json()) === true;
  } catch {
    return false;
  }
}

// ─── Subjects: who is in the headline ────────────────────────────────────
// The mood only picks the ES photo (the page's search); it is never sent to
// the image model. smirking / laughing: the Figma frames' mood names.
const EXPRESSIONS = ['smiling', 'laughing', 'smirking', 'serious', 'angry', 'celebrating', 'focused', 'sad', 'neutral'];
const EXPRESSION_WORDS = [
  [/\b(celebrat\w*|wins?|won|champion\w*|clinch\w*|triumph\w*)\b/i, 'celebrating'],
  [/\b(angry|fumes?|fuming|furious|rage|blasts?|slams?|loses it|snaps?)\b/i, 'angry'],
  [/\b(laugh\w*|jok\w*)\b/i, 'laughing'],
  [/\b(smirk\w*)\b/i, 'smirking'],
  [/\b(smil\w*|happy|delight\w*)\b/i, 'smiling'],
  [/\b(sad|heartbreak\w*|tears?|emotional|devastat\w*|mourn\w*)\b/i, 'sad'],
];

function guessExpression(text) {
  const found = EXPRESSION_WORDS.find(([pattern]) => pattern.test(text));
  return found ? found[1] : 'serious';
}

// Free fallback: runs of two or three capitalised words ("Caitlin Clark").
const NOT_NAMES = new Set(['The', 'A', 'An', 'NFL', 'NBA', 'WNBA', 'MLB', 'NHL', 'UFC', 'Week', 'Sunday', 'Monday', 'Draft', 'College', 'Football', 'Basketball']);
function guessSubjects(text) {
  const out = [];
  const pattern = /\b([A-Z][a-z'’.-]+(?:\s+[A-Z][a-zA-Z'’.-]+){1,2})\b/g;
  let match;
  while ((match = pattern.exec(text)) && out.length < 4) {
    const words = match[1].split(/\s+/).filter(word => !NOT_NAMES.has(word));
    if (words.length < 2) continue;
    const name = words.join(' ');
    if (!out.some(item => item.name === name)) out.push({ name, expression: guessExpression(text), team: '' });
  }
  return out;
}

// Keeps only names that are really in the text (the model may not invent people).
function cleanSubjects(list, text) {
  const haystack = String(text || '').toLowerCase();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const name = cleanName(item?.name);
    if (!name || !haystack.includes(name.toLowerCase())) continue;
    if (out.some(other => other.name.toLowerCase() === name.toLowerCase())) continue;
    const expression = EXPRESSIONS.includes(String(item?.expression || '').toLowerCase()) ? String(item.expression).toLowerCase() : 'serious';
    out.push({ name, expression, team: cleanName(item?.team) });
    if (out.length >= 4) break;
  }
  return out;
}

function parseJsonList(text) {
  const raw = String(text || '');
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start < 0 || end <= start) {
    try { const obj = JSON.parse(raw); return Array.isArray(obj?.people) ? obj.people : Array.isArray(obj?.subjects) ? obj.subjects : []; } catch { return []; }
  }
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { return []; }
}

// An ES article link: read its og:title (the headline as published).
function esArticleUrl(text) {
  const value = String(text || '').trim();
  if (!/^https:\/\//i.test(value) || /\s/.test(value)) return null;
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password || parsed.port) return null;
    if (!['www.essentiallysports.com', 'essentiallysports.com'].includes(parsed.hostname.toLowerCase())) return null;
    return parsed;
  } catch { return null; }
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#039;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

// Follows up to 2 redirects, each re-checked against the ES hosts
// (essentiallysports.com -> www, trailing slash, canonical).
async function articleHeadline(parsed) {
  try {
    let url = parsed;
    let response;
    for (let hop = 0; hop < 3; hop++) {
      response = await fetch(url.toString(), {
        redirect: 'manual',
        headers: { 'User-Agent': 'ES-Designer/1.0 (+https://www.essentiallysports.com/)', Accept: 'text/html' },
        signal: AbortSignal.timeout(8000),
      });
      if (response.status < 300 || response.status >= 400) break;
      const next = esArticleUrl(new URL(response.headers.get('location') || '', url).toString());
      if (!next || hop === 2) return '';
      url = next;
    }
    if (!response.ok) return '';
    const html = (await response.text()).slice(0, 600000);
    return headlineFromHtml(html);
  } catch { return ''; }
}

// og:title (either attribute order), else <title>. The closing quote must
// match the opening one, so "Mahomes' wife ..." keeps its apostrophe.
function headlineFromHtml(html) {
  const og = /<meta[^>]+property=["']og:title["'][^>]+content=(["'])([\s\S]*?)\1/i.exec(html) || /<meta[^>]+content=(["'])([\s\S]*?)\1[^>]+property=["']og:title["']/i.exec(html);
  const title = og ? og[2] : (/<title[^>]*>([^<]+)<\/title>/i.exec(html) || [])[1] || '';
  return decodeEntities(title).replace(/\s+[-|–]\s+EssentiallySports.*$/i, '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

const SUBJECTS_SYSTEM = 'You read sports headlines. Reply with JSON only.';
function subjectsPrompt(text) {
  return `From this sports headline, list the 1-4 real people pictured, in order of importance, as JSON [{"name": "...", "expression": one of "smiling"|"laughing"|"smirking"|"serious"|"angry"|"celebrating"|"focused"|"sad"|"neutral", "team": "team or country, or empty"}]. Use only names present in the text, spelled exactly as in the text. Do not invent people.\n\nHeadline: ${text}`;
}

async function handleSubjects(body, track) {
  const input = String(body.text || '').trim().slice(0, 600);
  if (!input) return json(400, { error: 'Paste a headline or an ES article link first.' });
  let headline = input;
  const link = esArticleUrl(input);
  if (/^https?:\/\//i.test(input) && !link) return json(400, { error: 'Only essentiallysports.com article links can be read. Or paste the headline.' });
  if (link) {
    headline = await articleHeadline(link);
    if (!headline) return json(502, { error: 'That article could not be read. Paste the headline instead.' });
  }
  let subjects = [];
  let source = 'ai';
  try {
    const reply = await aiText({ tier: 'light', system: SUBJECTS_SYSTEM, messages: [{ role: 'user', content: subjectsPrompt(headline) }], json: true, maxTokens: 400, timeoutMs: 15000, track });
    subjects = cleanSubjects(parseJsonList(reply.text), headline);
  } catch (error) {
    if (isBudgetError(error) || error?.code === 'free-mode') throw error;
    source = 'rules';
  }
  if (!subjects.length) { subjects = guessSubjects(headline); source = 'rules'; }
  // headline: the published words, verbatim (only used for the preview overlay).
  return json(200, { ok: true, headline, subjects, source });
}

// ─── Restyle ─────────────────────────────────────────────────────────────
function skipFallback(error) {
  // Budget / off / free mode stop everything. A Gateway rate limit (429) is
  // not helped by a twice-as-dear backup model, and a timeout means the
  // primary may still be generating (and billing).
  return isBudgetError(error) || error?.code === 'feature-off' || error?.code === 'free-mode'
    || error?.status === 429 || error?.name === 'TimeoutError' || error?.name === 'AbortError'
    || FI_MODELS.fallback === FI_MODELS.primary;
}

// The photo for an edit: a licensed ES photo (fetched by the server) or an
// upload with its credit and a rights confirmation. { bytes, mime } or a
// ready error reply.
async function readPhoto(body) {
  let photo;
  if (body.imageUrl) {
    photo = await fetchEsPhoto(body.imageUrl);
  } else if (body.imageDataUrl) {
    if (body.rightsConfirmed !== true) return { reply: json(400, { error: 'Confirm that ES holds the rights to this photo.' }) };
    const credit = String(body.credit || '').trim();
    if (!credit || credit.length > 160) return { reply: json(400, { error: 'Add the photo credit (agency or photographer).' }) };
    photo = parseUpload(body.imageDataUrl);
  } else {
    return { reply: json(400, { error: 'Pick an ES photo first.' }) };
  }
  if (photo.error) return { reply: json(photo.status, { error: photo.error }) };
  return { photo };
}

// ─── Big cut-outs: a smaller PNG ────────────────────────────────────────
// A see-through GPT PNG of a big group can pass the reply limit (a 1536 x
// 1024 group came back at 2.9 MB = 3.9 MB as base64). The page only reads
// the guide's alpha, its colour (kit or not) and its brightness (line-up),
// so over SHRINK_FROM_BASE64 the server re-encodes it: clear pixels get a
// zero colour and colour keeps 6 bits per channel (invisible to the line-up
// and the kit mask), which deflates far better. RGBA 8-bit, non-interlaced
// only (what GPT image sends); anything else is left as it is (null).
const SHRINK_FROM_BASE64 = 3 * 1024 * 1024;
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}
const paeth = (a, b, c) => {
  const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};
function shrinkPng(buf) {
  try {
    if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504E47) return null;
    let at = 8; let ihdr = null; const idat = [];
    while (at + 8 <= buf.length) {
      const len = buf.readUInt32BE(at); const type = buf.toString('latin1', at + 4, at + 8);
      const data = buf.subarray(at + 8, at + 8 + len);
      if (type === 'IHDR') ihdr = data;
      else if (type === 'IDAT') idat.push(data);
      else if (type === 'IEND') break;
      at += 12 + len;
    }
    if (!ihdr || ihdr[8] !== 8 || ihdr[9] !== 6 || ihdr[12] !== 0) return null;
    const w = ihdr.readUInt32BE(0); const h = ihdr.readUInt32BE(4);
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = w * 4;
    if (raw.length !== h * (stride + 1)) return null;
    const px = Buffer.alloc(h * stride);
    for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)]; const row = y * stride; const from = y * (stride + 1) + 1;
      for (let i = 0; i < stride; i++) {
        const a = i >= 4 ? px[row + i - 4] : 0; const b = y ? px[row - stride + i] : 0; const c = y && i >= 4 ? px[row - stride + i - 4] : 0;
        const v = raw[from + i];
        px[row + i] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : f === 4 ? v + paeth(a, b, c) : NaN) & 0xFF;
        if (f > 4) return null;
      }
    }
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] === 0) { px[i] = 0; px[i + 1] = 0; px[i + 2] = 0; } else { px[i] &= 0xFC; px[i + 1] &= 0xFC; px[i + 2] &= 0xFC; }
    }
    // Each row with the filter of the smallest sum (the usual heuristic).
    const out = Buffer.alloc(h * (stride + 1));
    const trial = Buffer.alloc(stride);
    for (let y = 0; y < h; y++) {
      const row = y * stride; let best = Infinity;
      for (let f = 0; f <= 4; f++) {
        let sum = 0;
        for (let i = 0; i < stride; i++) {
          const a = i >= 4 ? px[row + i - 4] : 0; const b = y ? px[row - stride + i] : 0; const c = y && i >= 4 ? px[row - stride + i - 4] : 0;
          const v = (px[row + i] - (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c))) & 0xFF;
          trial[i] = v; sum += v < 128 ? v : 256 - v;
        }
        if (sum < best) { best = sum; out[y * (stride + 1)] = f; trial.copy(out, y * (stride + 1) + 1); }
      }
    }
    const png = Buffer.concat([buf.subarray(0, 8), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(out, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
    return png.length < buf.length ? png : null;
  } catch {
    return null;
  }
}

function tooLarge() {
  return json(502, { error: 'This photo\'s cut-out came back too large to send, so the plain photo is kept. A smaller or tighter photo works.', reason: 'too-large' });
}

async function handleCutout(body, track, { deadline = Date.now() + TIMING.budgetMs, email = 'unknown' } = {}) {
  const read = await readPhoto(body);
  if (read.reply) return read.reply;
  const { photo } = read;
  const size = cutoutSize(body.aspect);
  const key = cacheKey(photo.bytes, '', 'cutout', size);
  const hit = cacheGet(key);
  if (hit) {
    if (hit.image.length > MAX_RESULT_BASE64) return tooLarge();
    return json(200, { ok: true, image: hit.image, model: hit.model, costUsd: 0, cached: true, size, promptVersion: CUTOUT.promptVersion, disclosure: CUTOUT_DISCLOSURE });
  }
  if (!underLimit(email)) return json(429, { error: 'That is a lot of photo cut-outs this hour. Try again later.', reason: 'limit' });
  const left = deadline - Date.now() - TIMING.marginMs;
  if (left < TIMING.minStartMs) throw new Error('No time left for the cut-out.');
  const result = await aiImageEdit({
    prompt: cutoutPrompt(),
    images: [`data:${photo.mime};base64,${photo.bytes.toString('base64')}`],
    model: CUTOUT.model, size, quality: 'medium', background: 'transparent', outputFormat: 'png', inputFidelity: 'high',
    timeoutMs: Math.min(CUTOUT.timeoutMs, left), track,
  });
  // Paid for: cached before any size check, and a result too big to send
  // back is a final answer (reason 'too-large'), so Try again never pays
  // for the same photo again.
  let image = result.dataUrl;
  if (image.length > SHRINK_FROM_BASE64) {
    const small = shrinkPng(Buffer.from(image.slice(image.indexOf(',') + 1), 'base64'));
    if (small) image = `data:image/png;base64,${small.toString('base64')}`;
  }
  cachePut(key, { image, model: result.model });
  if (image.length > MAX_RESULT_BASE64) return tooLarge();
  return json(200, { ok: true, image, model: result.model, costUsd: result.cost, ms: result.ms, cached: false, size, promptVersion: CUTOUT.promptVersion, disclosure: CUTOUT_DISCLOSURE });
}

async function handleRestyle(body, track, { deadline = Date.now() + TIMING.budgetMs, email = 'unknown' } = {}) {
  const read = await readPhoto(body);
  if (read.reply) return read.reply;
  const { photo } = read;

  const key = cacheKey(photo.bytes, body.team);
  const hit = cacheGet(key);
  if (hit) return json(200, { ok: true, image: hit.image, model: hit.model, costUsd: 0, cached: true, promptVersion: PROMPT_VERSION, disclosure: DISCLOSURE });

  // Only paid calls count against the per-person limit.
  if (!underLimit(email)) return json(429, { error: 'That is a lot of Hero FI photos this hour. Try again later.', reason: 'limit' });
  const prompt = restylePrompt(body.team);
  const images = [`data:${photo.mime};base64,${photo.bytes.toString('base64')}`];
  const left = () => deadline - Date.now() - TIMING.marginMs;
  if (left() < TIMING.minStartMs) throw new Error('No time left for the restyle.');
  let result;
  try {
    result = await aiImageEdit({ prompt, images, model: FI_MODELS.primary, timeoutMs: Math.min(TIMING.primaryMs, left()), track });
  } catch (error) {
    if (skipFallback(error) || left() < TIMING.fallbackMinMs) throw error;
    console.warn(`fi-restyle: ${FI_MODELS.primary} failed (${String(error?.message || error).slice(0, 80)}); using ${FI_MODELS.fallback}`);
    result = await aiImageEdit({ prompt, images, model: FI_MODELS.fallback, timeoutMs: left(), track });
  }
  if (result.dataUrl.length > MAX_RESULT_BASE64) throw new Error('The restyled photo came back too large.');
  cachePut(key, { image: result.dataUrl, model: result.model });
  return json(200, { ok: true, image: result.dataUrl, model: result.model, costUsd: result.cost, ms: result.ms, cached: false, promptVersion: PROMPT_VERSION, disclosure: DISCLOSURE });
}

// withAiMode (ai-free-mode): over a weekly budget the reply is { ok: true, mode: 'free', skipped: true }.
exports.handler = withAiMode(async function handler(event) {
  const deadline = Date.now() + TIMING.budgetMs;
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' }, body: '' };
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });
  const auth = await verifyEsUser(event);
  if (!auth.ok) return json(auth.statusCode, { error: auth.error });
  const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
  let body = {};
  if (event.httpMethod === 'POST') {
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'Bad request.' }); }
  }
  // The newsletter cut-out has its own switch and is open to every ES person;
  // Hero FI (restyle, subjects, GET) keeps FI_ACCESS.
  const mode = access();
  if (event.httpMethod === 'POST' && body?.op === 'cutout') {
    if (!cutoutAccess()) return json(404, { error: 'Photo cut-outs are switched off.', reason: 'off' });
  } else {
    if (!mode) return json(404, { error: 'Hero FI is switched off.', reason: 'off' });
    if (mode === 'admins' && !await isAdmin(token)) return json(403, { error: 'Hero FI is open to admins only for now.', reason: 'admins' });
  }

  if (event.httpMethod === 'GET') {
    return json(200, {
      configured: gatewayConfigured(), access: mode, model: FI_MODELS.primary, promptVersion: PROMPT_VERSION,
      // The restyle's list price; the measured Gateway cost is about $0.042.
      perSubjectUsd: IMAGE_PRICES[FI_MODELS.primary] ?? 0.07,
      // The backup model's list price (used only when the primary fails fast).
      fallbackUsd: IMAGE_PRICES[FI_MODELS.fallback] ?? 0.07,
    });
  }
  if (!gatewayConfigured()) return json(503, { error: 'AI is not set up on this server.', reason: 'off' });

  const op = ['subjects', 'restyle', 'cutout'].includes(body?.op) ? body.op : '';
  if (!op) return json(400, { error: 'Bad request.' });
  const feature = op === 'subjects' ? 'fi-subjects' : op === 'cutout' ? 'fi-cutout' : 'fi-restyle';
  const email = auth.user?.email || 'unknown';

  const gate = await aiSpendGate(token, { feature });
  // Over a budget, subjects still come from the free rule (no AI call).
  if (gate && op === 'subjects' && gate.free) {
    const text = String(body.text || '').trim().slice(0, 600);
    if (text && !/^https?:\/\//i.test(text)) return json(200, { ok: true, headline: text, subjects: guessSubjects(text), source: 'rules' });
  }
  freeModeGate(gate);
  if (gate) return json(gate.status, { error: gate.error, reason: gate.reason });
  if (await userOverHourlyLimit(token)) return json(429, { error: 'That is a lot of AI calls this hour. Try again later.', reason: 'limit' });

  const track = { feature, email, token };
  try {
    if (op === 'subjects') return await handleSubjects(body, track);
    if (op === 'cutout') return await handleCutout(body, track, { deadline, email });
    return await handleRestyle(body, track, { deadline, email });
  } catch (error) {
    if (op === 'cutout') {
      if (isBudgetError(error)) return json(503, { error: "This week's AI budget is used up, so cut-outs are paused until it resets. The plain photo is kept.", reason: 'budget' });
      if (error?.code === 'feature-off') return json(503, { error: 'Photo cut-outs are switched off for now. The plain photo is kept.', reason: 'off' });
      if (error?.code === 'free-mode') throw error;
      const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      console.error('fi-restyle cutout failed:', String(error?.message || error).slice(0, 160));
      return json(timeout ? 504 : 502, { error: timeout ? 'The cut-out took too long. The plain photo is kept; try again in a moment.' : 'The photo could not be cut out. The plain photo is kept; try again in a moment.', reason: timeout ? 'timeout' : 'failed' });
    }
    if (isBudgetError(error)) return json(503, { error: "This week's AI budget is used up, so Hero FI is paused until it resets (the cut-out needs the AI restyle).", reason: 'budget' });
    if (error?.code === 'feature-off') return json(503, { error: 'Hero FI restyles are switched off for now.', reason: 'off' });
    if (error?.code === 'free-mode') throw error;
    console.error('fi-restyle failed:', String(error?.message || error).slice(0, 160));
    return json(502, { error: 'The photo could not be restyled. Try again in a moment.' });
  }
});

exports._test = {
  FI_ACCESS, FI_MODELS, PROMPT_VERSION, CUTOUT, CUTOUT_DISCLOSURE, cutoutPrompt, cutoutSize, CUTOUT_AREA, cutoutAccess, readPhoto, handleCutout, shrinkPng, MAX_RESULT_BASE64, SHRINK_FROM_BASE64, TIMING, headlineFromHtml, skipFallback, MAX_UPLOAD_BYTES, DISCLOSURE, access, restylePrompt, underLimit, recent, parseUpload, sniff,
  fetchEsPhoto, cacheKey, cacheGet, cachePut, cache, isAdmin, guessSubjects, cleanSubjects, parseJsonList, esArticleUrl, articleHeadline, subjectsPrompt,
};
