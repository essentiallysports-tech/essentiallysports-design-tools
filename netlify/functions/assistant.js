// FrameUp Assistant (POST /api/assistant): one turn of the editor chat.
//
// UNUSED since 2026-12-24: the page side (frameup-assistant.js, the "Ask FrameUp"
// bar) was removed at the owner's ask; nothing in FrameUp calls this any more.
// Kept (with scripts/test-assistant.mjs) so the chat can be restored from git.
// The page (frameup-assistant.js) keeps the conversation and sends it whole
// each turn: { messages, model, workspace }. This function asks Claude (through
// the Vercel AI Gateway, aiToolTurn) for the next reply and returns its
// content blocks as they came: text, tool_use, thinking. The tools run in the
// page, on the existing Design from a brief and Edit with AI pipelines, and
// their results come back as the next user message. So one person message can
// take a few turns; after MAX_ROUNDS tool rounds the model must answer in words.
//
// Gates, as brief-design.js: signed-in ES user, the feature kill switch and
// weekly caps (aiSpendGate), the hourly call limit. In free mode, or with no
// Gateway, it answers { mode: 'free' | 'off' } and the page runs the person's
// words through the brief / Edit with AI rules instead ($0).
// Models: Claude Sonnet 5.5 by default, Claude Opus 5.5 when the person picks
// it; if one fails (not a budget stop), the other runs once.

const { verifyEsUser } = require('./_supabase-auth.js');
const GW = require('./_ai-gateway.js');
const Context = require('./_frameup-context.js');
const PROMPT = require('./_assistant-prompt.js');

const FEATURE = 'frameup-assistant';
const MODELS = Object.freeze({
  sonnet: process.env.AI_ASSISTANT_MODEL || 'anthropic/claude-sonnet-5.5',
  opus: process.env.AI_ASSISTANT_BIG_MODEL || 'anthropic/claude-opus-5.5',
});
const EFFORT = Object.freeze({ sonnet: 'low', opus: 'medium' });
const WORKSPACES = new Set(['instagram', 'youtube', 'newsletter']);
const MAX_ROUNDS = 6;
const MAX_MESSAGES = 80;
const MAX_BODY_CHARS = 400000;
const MAX_TEXT = 12000;
const USER_BLOCKS = new Set(['text', 'tool_result']);
const ASSISTANT_BLOCKS = new Set(['text', 'tool_use', 'thinking', 'redacted_thinking']);

const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
const tokenOf = event => String(event.headers?.authorization || event.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
const cut = (value, n) => String(value ?? '').slice(0, n);

// The conversation as the API takes it, or a reason it can't be used.
// User turns: text and tool results only. Assistant turns: what this
// function returned before (passed back unchanged, thinking included).
function cleanMessages(raw) {
  if (!Array.isArray(raw) || !raw.length) return { error: 'Say what you need first.' };
  if (raw.length > MAX_MESSAGES) return { error: 'This chat is long. Start a new chat to keep going.' };
  const out = [];
  for (const message of raw) {
    const role = message?.role;
    if (role !== 'user' && role !== 'assistant') return { error: 'That message could not be read.' };
    let content = message.content;
    if (typeof content === 'string') {
      if (!content.trim()) return { error: 'That message is empty.' };
      content = [{ type: 'text', text: cut(content, MAX_TEXT) }];
    }
    if (!Array.isArray(content) || !content.length) return { error: 'That message could not be read.' };
    const allowed = role === 'user' ? USER_BLOCKS : ASSISTANT_BLOCKS;
    const blocks = [];
    for (const block of content) {
      if (!block || !allowed.has(block.type)) return { error: 'That message could not be read.' };
      if (block.type === 'text') blocks.push({ type: 'text', text: cut(block.text, MAX_TEXT) });
      else if (block.type === 'tool_result') {
        if (typeof block.tool_use_id !== 'string' || !block.tool_use_id) return { error: 'That message could not be read.' };
        blocks.push({ type: 'tool_result', tool_use_id: block.tool_use_id, content: cut(typeof block.content === 'string' ? block.content : JSON.stringify(block.content ?? ''), MAX_TEXT), ...(block.is_error === true ? { is_error: true } : {}) });
      } else if (block.type === 'tool_use') {
        if (!PROMPT.TOOL_NAMES.has(block.name) || typeof block.id !== 'string') return { error: 'That message could not be read.' };
        blocks.push(block);
      } else blocks.push(block); // thinking / redacted_thinking: exactly as the API sent them
    }
    out.push({ role, content: blocks });
  }
  if (out[0].role !== 'user' || out[out.length - 1].role !== 'user') return { error: 'That message could not be read.' };
  return { messages: out };
}

// Tool rounds since the person last wrote something (a user turn with text).
function roundsSincePerson(messages) {
  let rounds = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'user' && m.content.some(b => b.type === 'text')) break;
    if (m.role === 'assistant' && m.content.some(b => b.type === 'tool_use')) rounds++;
  }
  return rounds;
}

const deps = { aiToolTurn: (...args) => GW.aiToolTurn(...args), verifyEsUser: (...args) => verifyEsUser(...args) };

exports.handler = GW.withAiMode(async function handler(event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: { 'Access-Control-Allow-Methods': 'POST, OPTIONS' }, body: '' };
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });
  const auth = await deps.verifyEsUser(event);
  if (!auth.ok) return json(auth.statusCode, { error: auth.error });
  if (String(event.body || '').length > MAX_BODY_CHARS) return json(413, { error: 'This chat is long. Start a new chat to keep going.' });
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch (error) { return json(400, { error: 'That message could not be read.' }); }
  const clean = cleanMessages(body.messages);
  if (clean.error) return json(400, { error: clean.error });
  const pick = body.model === 'opus' ? 'opus' : 'sonnet';
  const workspace = WORKSPACES.has(body.workspace) ? body.workspace : null;
  const token = tokenOf(event);

  const [gate, overHour] = await Promise.all([GW.aiSpendGate(token, { feature: FEATURE }), GW.userOverHourlyLimit(token)]);
  const free = GW.freeModeGate(gate);
  if (gate && !free) return json(gate.status, { error: gate.error, reason: gate.reason });
  if (free || GW.inFreeMode()) return json(200, { mode: 'free', reply: 'AI is paused for now, so I used your words with the design rules instead.' });
  if (!GW.gatewayConfigured()) return json(200, { mode: 'off', reply: 'The AI isn\'t set up here, so I used your words with the design rules instead.' });
  if (overHour) return json(429, { error: "You've sent a lot this hour. Take a short break and try again soon.", reason: 'limit' });

  const rounds = roundsSincePerson(clean.messages);
  const { blocks: system } = Context.systemBlocks(FEATURE, PROMPT.RULES, { workspace });
  const track = { feature: FEATURE, task: `${FEATURE}-${pick}`, email: auth.user.email, token };
  const turn = model => deps.aiToolTurn({
    model: MODELS[model], system, messages: clean.messages, tools: PROMPT.TOOLS,
    // Past the round cap: words only (the tools stay listed, the history uses them).
    toolChoice: rounds >= MAX_ROUNDS ? { type: 'none' } : { type: 'auto' },
    effort: EFFORT[model], maxTokens: 4000, timeoutMs: 45000, track: { ...track, task: `${FEATURE}-${model}` },
  });
  let out;
  let used = pick;
  try {
    out = await turn(pick);
  } catch (error) {
    if (error?.code === 'free-mode' || GW.isBudgetError(error) || error?.reason === 'feature-off') throw error;
    used = pick === 'opus' ? 'sonnet' : 'opus';
    try { out = await turn(used); } catch (second) {
      console.error('assistant failed:', String(second?.message || second).slice(0, 200));
      return json(502, { error: 'The assistant had a problem. Try again in a moment.', retryable: true });
    }
  }
  if (out.stopReason === 'refusal') {
    return json(200, { mode: 'ai', model: used, stopReason: 'refusal', content: [{ type: 'text', text: 'I can\'t help with that one. Try asking another way, or change the design by hand.' }], costUsd: Number(out.cost.toFixed(4)) });
  }
  // Cut off mid tool call: the half call is dropped, the words stay.
  const content = out.stopReason === 'max_tokens' ? out.content.filter(b => b.type !== 'tool_use') : out.content;
  if (!content.some(b => b.type === 'text' || b.type === 'tool_use')) content.push({ type: 'text', text: 'Done.' });
  return json(200, { mode: 'ai', model: used, stopReason: out.stopReason, content, rounds: rounds + (content.some(b => b.type === 'tool_use') ? 1 : 0), maxRounds: MAX_ROUNDS, costUsd: Number(out.cost.toFixed(4)) });
});

exports._test = { cleanMessages, roundsSincePerson, deps, MODELS, MAX_ROUNDS, FEATURE };
