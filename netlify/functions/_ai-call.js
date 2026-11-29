'use strict';
// aiCall: one call that wires model routing and the FrameUp context pack
// together, so a feature switches to the best model with a small diff.
//
//   const { aiCall } = require('./_ai-call.js');
//   const { text, model, cost } = await aiCall({
//     feature: 'brief-design',            // decides the tier (FEATURE_ROUTES), the
//                                         // context slices and the usage row
//     system: BRIEF_SYSTEM,               // the feature's own prompt (string or blocks)
//     messages: [{ role: 'user', content: ask }],
//     json: true,
//     track: { email, token, runId },     // feature is filled in
//   });
//
// What it does, in order:
//   1. tier: `tier` if given ('reason' | 'fast' | 'vision' | 'critic' | 'search'),
//      else the feature's route in _ai-gateway.js FEATURE_ROUTES. An env pin
//      (AI_ROUTE_<FEATURE>) or AI_ROUTING=off still wins.
//   2. time: `timeoutMs` if given, else the route's timeoutMs (the time its best
//      model needs), else 30 s. Check the function's maxDuration (vercel.json)
//      and your own time guards before relying on the default.
//   3. context: the FrameUp context pack for the feature (_frameup-context.js
//      contextFor), as the first system block with cache_control, then `system`.
//      `contextSections` / `workspace` pick the slices; `context: false` leaves it out.
//   4. effort: `effort` if given, else 'medium' on reason / vision / critic /
//      search and 'low' on fast.
//   5. the call: _ai-gateway.js aiText (or aiWebResearch with `research: true`),
//      so budgets, free mode, kill switches, usage rows and the fallback chain
//      (routed tier -> fallback tier -> `fallbackTier`) all apply unchanged.
//
// Set maxTokens to what the reply really needs: the router estimates each
// model's time from it, so a generous maxTokens can keep the best model out.
//
// Cost of the pack: a slice is 1.5k-8k tokens. On Opus a slice of 4,096+
// tokens is cached: the first call in 5 minutes writes it (~$0.02-0.04), later
// calls read it at 5% (~$0.001-0.002). Smaller slices are not cached and cost
// their tokens each call (~$0.006 on Opus for the smallest).
//
// Options: feature (required), tier, system, messages, prompt (research), json,
// effort, maxTokens (default 4000), timeoutMs, track, contextSections, workspace,
// context (default true), fullContext, allowCutoff, fallbackTier (the last model,
// default 'main' = Haiku; 'light' for tiny jobs), research, maxUses, maxCostUsd,
// allowedDomains, deps ({ aiText, aiWebResearch } for tests).
// Returns aiText's result ({ text, model, cost, usage, truncated, tier,
// fallbacks, skipped }) plus { context: { version, sections, chars } }.
// Throws like aiText (free-mode, feature-off, or the last model's error).

const gateway = require('./_ai-gateway.js');
const Context = require('./_frameup-context.js');

const DEEP_TIERS = new Set(['reason', 'vision', 'critic', 'search']);

function planCall({ feature, tier, timeoutMs, effort } = {}) {
  const table = gateway.routeFor({ feature });
  const routeTier = tier && gateway.TEXT_TIERS.includes(tier) ? tier : (gateway.TEXT_TIERS.includes(table.tier) ? table.tier : null);
  const route = routeTier ? { tier: routeTier, ...(table.route?.latencyMs ? { latencyMs: table.route.latencyMs } : {}) } : null;
  return {
    route,
    tier: routeTier,
    timeoutMs: Number(timeoutMs) > 0 ? Number(timeoutMs) : (table.route?.timeoutMs || 30000),
    effort: effort || (DEEP_TIERS.has(routeTier) ? 'medium' : 'low'),
  };
}

function systemFor({ feature, system, context = true, fullContext = false, contextSections, workspace }) {
  if (!context) return { system, info: null };
  const { blocks, context: ctx } = Context.systemBlocks(feature, system, { full: fullContext, sections: contextSections, workspace });
  return { system: blocks, info: { version: ctx.version, sections: ctx.sections, chars: ctx.chars, workspace: ctx.workspace } };
}

async function aiCall(options = {}) {
  const {
    feature, tier, system, messages, prompt, json = false, effort, maxTokens = 4000, timeoutMs, track = {},
    contextSections, workspace, context = true, fullContext = false, allowCutoff = false, fallbackTier = 'main',
    research = false, maxUses, maxCostUsd, allowedDomains, deps = {},
  } = options;
  if (!feature) throw new Error('aiCall needs a feature name (it decides the model, the context and the usage row).');
  const plan = planCall({ feature, tier, timeoutMs, effort });
  const sys = systemFor({ feature, system, context, fullContext, contextSections, workspace });
  const fullTrack = { ...track, feature };
  if (research) {
    const run = deps.aiWebResearch || gateway.aiWebResearch;
    const out = await run({
      tier: fallbackTier === 'light' ? 'main' : fallbackTier, system: sys.system, prompt: prompt ?? (messages && messages[0] && messages[0].content),
      maxUses, maxTokens, timeoutMs: plan.timeoutMs, track: fullTrack, maxCostUsd, allowedDomains, route: plan.route,
    });
    return { ...out, context: sys.info };
  }
  const run = deps.aiText || gateway.aiText;
  const out = await run({
    tier: fallbackTier, system: sys.system, messages, json, effort: plan.effort, maxTokens, timeoutMs: plan.timeoutMs,
    track: fullTrack, allowCutoff, route: plan.route,
  });
  return { ...out, context: sys.info };
}

module.exports = { aiCall, planCall, systemFor, DEEP_TIERS };
