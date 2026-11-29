// FrameUp Generate: "Scene image" button. Makes ONE background image for a
// design (a place or objects: stadiums, crowds, courts, kitchens), only when a
// person clicks for it. Never real people, players, team logos or trademarks:
// those come from the ES Image Pool. Every image is logged to
// frameup_ai_usage (images: 1, cost) through _ai-gateway.js.
const { verifyEsUser } = require('./_supabase-auth.js');
const { gatewayConfigured, aiImage, isBudgetError, userOverHourlyLimit, aiSpendGate, freeModeGate, withAiMode, MODELS } = require('./_ai-gateway.js');
const { _test: { sceneText } } = require('./es-generate.js');

// ─── AI-TOOLS: the image models for scene images (one marked table) ─────────
// Owner directive 2026-11-29: the best models; it must work. Gemini 3.1 Flash
// Image (the strongest image model priced in _ai-gateway.js IMAGE_PRICES,
// $0.067 an image) follows composition instructions (empty headline area,
// lower third, logo corner) far better than the cheapest model. On a failure
// that is not the budget, the Gateway's default image model (FLUX Klein,
// $0.011) makes it instead. GENERATE_SCENE_IMAGE_MODEL overrides the primary.
// Map onto AI-CORE's routing table when it lands.
const SCENE_IMAGE_MODELS = Object.freeze({
  primary: process.env.GENERATE_SCENE_IMAGE_MODEL || 'google/gemini-3.1-flash-image',
  fallback: MODELS.image,
});

// A soft per-user cap on each warm server (the weekly Gateway cap is the hard one).
const HOURLY_LIMIT = Number(process.env.GENERATE_IMAGE_HOURLY_LIMIT || 12);
const recent = new Map();

function json(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}

// The words the image model sees. The scene is already stripped of names.
// AI-TOOLS: the FrameUp context, in the words an image model uses: what the
// background is for and where the ES template draws on top of it.
function scenePrompt(scene) {
  return [
    `Editorial sports photograph used as the background of an EssentiallySports Instagram post (portrait, 4:5): ${scene}.`,
    'Realistic, high-end sports editorial look: natural or stadium light, real textures, shallow depth of field, rich but true colour.',
    'Composition for the ES template: the lower third stays simple and fairly dark (headline pills and a colour mist sit there), the top-right corner stays plain (the ES logo sits there), and the main object or place sits in the upper middle.',
    'Strictly no people in focus, no faces, no players or athletes, no crowd close-ups,',
    'no logos, no brand marks, no team names, no jersey numbers, no text, no letters, no watermark.',
  ].join(' ');
}

function underLimit(email) {
  const now = Date.now();
  const times = (recent.get(email) || []).filter(at => now - at < 3600e3);
  if (times.length >= HOURLY_LIMIT) return false;
  times.push(now);
  recent.set(email, times);
  return true;
}

// withAiMode (ai-free-mode): over a weekly budget the reply is { ok: true, mode: 'free', skipped: true }.
exports.handler = withAiMode(async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: { 'Access-Control-Allow-Methods': 'POST, OPTIONS' }, body: '' };
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });
  const auth = await verifyEsUser(event);
  if (!auth.ok) return json(auth.statusCode, { error: auth.error });
  if (!gatewayConfigured() || String(process.env.GENERATE_IMAGES || '').toLowerCase() === 'off') {
    return json(503, { error: 'Scene images are not available right now.', reason: 'off' });
  }
  let body = {};
  try {
    body = JSON.parse(event.body || '{}');
  } catch (error) {
    return json(400, { error: 'Bad request.' });
  }
  const scene = sceneText(body.scene) || sceneText(`empty ${String(body.sport || 'sports').toLowerCase().replace(/[^a-z ]/g, '')} stadium at night under bright floodlights`);
  if (!scene) return json(400, { error: 'Describe a scene first.' });
  const email = auth.user?.email || 'unknown';
  const token = String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
  // The per-server counter is a quick first check; the database-backed
  // per-person limit holds across servers and restarts.
  const gate = await aiSpendGate(token, { feature: 'generate-scene-image' });
  freeModeGate(gate);
  if (gate) return json(gate.status, { error: gate.error, reason: gate.reason });
  if (!underLimit(email) || await userOverHourlyLimit(token)) {
    return json(429, { error: 'That is a lot of scene images this hour. Try again later.', reason: 'limit' });
  }
  try {
    const track = { feature: 'generate-scene-image', email, token };
    let image;
    try {
      image = await aiImage({ prompt: scenePrompt(scene), model: SCENE_IMAGE_MODELS.primary, track });
    } catch (error) {
      if (isBudgetError(error) || error?.code === 'feature-off' || SCENE_IMAGE_MODELS.fallback === SCENE_IMAGE_MODELS.primary) throw error;
      console.warn(`es-generate-image: ${SCENE_IMAGE_MODELS.primary} failed (${String(error?.message || error).slice(0, 80)}); using ${SCENE_IMAGE_MODELS.fallback}`);
      image = await aiImage({ prompt: scenePrompt(scene), model: SCENE_IMAGE_MODELS.fallback, track });
    }
    return json(200, { ok: true, scene, dataUrl: image.dataUrl, model: image.model, cost: image.cost });
  } catch (error) {
    if (isBudgetError(error)) return json(503, { error: "This week's AI budget is used up, so scene images are paused until it resets. ES photos still work.", reason: 'budget' });
    console.error('es-generate-image failed:', error);
    return json(502, { error: 'The scene image could not be made. Try again in a moment.' });
  }
});

exports._test = { scenePrompt, underLimit, SCENE_IMAGE_MODELS };
