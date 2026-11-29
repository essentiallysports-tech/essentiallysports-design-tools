# FrameUp AI models: tiers, routing and every call site

Owner, 2026-11-29: "wherever we are using AI for intelligence, let's use the best models. If they are
costly, not a problem, but our things should actually work. AI inside our tools should work with
intelligence from OpenAI or Claude."

This file is the inventory behind the routing table in `netlify/functions/_ai-gateway.js`
("Model routing"). Update it when a feature or a tier changes. `scripts/test-ai-routing.mjs` fails when a
feature in code has no route, so the table can't silently fall behind.

## Tiers

Model ids checked against the Gateway's public model list (`https://ai-gateway.vercel.sh/v1/models`,
2026-11-29). Prices are the Gateway's list prices per 1M tokens.

| Tier | Model | In / out | Cache read / write | Used for |
|---|---|---|---|---|
| `reason` | `anthropic/claude-opus-5.5` | $4 / $20 | $0.20 / $5 | planning, choosing, critiquing, writing |
| `fast` | `anthropic/claude-sonnet-5.5` | $2 / $10 | $0.10 / $2.50 | interactive paths with tight latency; fallback for every tier |
| `vision` | `anthropic/claude-opus-5.5` | $4 / $20 | $0.20 / $5 | photo checks, design and frame judging |
| `critic` | `openai/gpt-6.2-astra` | $8 / $40 | $0.40 / $10 | a second opinion from another model family (Generate review) |
| `search` | `anthropic/claude-opus-5.5` + Anthropic web search | as reason, + $0.01 a search | | web-grounded research |
| `transcribe` | `elevenlabs/scribe-v2` (Groq Whisper first, free) | $0.0037 a minute | | unchanged: word timings for captions |
| `image` | `bfl/flux-3-image-klein` (`MODELS.image`) | $0.011 an image | | unchanged |

Notes on the choices:
- **Opus 5.5 is the best Claude the coordinator named** (`claude-opus-5-5`; Gateway id `anthropic/claude-opus-5.5`).
  Claude Fable 5.2 (`anthropic/claude-fable-5.2`, $8 / $40) is Anthropic's most capable model and is on the
  Gateway; it is one env var away (`AI_TIER_REASON_MODEL=anthropic/claude-fable-5.2`) if Opus is not enough.
- **Vision on Opus 5.5, not tested against OpenAI.** There is no Gateway key in this environment, so no live
  A/B of Opus 5.5 vs `openai/gpt-6.2-astra` on photo checks was possible. Opus is the default because every
  vision caller already sends Anthropic-shaped image blocks and Claude JSON habits; OpenAI works too
  (`toOpenAiContent` converts the blocks): `AI_TIER_VISION_MODEL=openai/gpt-6.2-astra`. Run the photo-check
  eval on both before the call is final.
- **Critic on the best OpenAI model** (`gpt-6.2-astra`) keeps the reviewer in a different family from the
  Claude writer, as `generate-review` did with `gpt-6-luna`.
- **Transcription unchanged**: Scribe v2 is the only Gateway model that returns word timings by default.
- **Web search tool**: still `web_search_20250305` (known to work through the Gateway). The newer
  `web_search_20260209` (dynamic filtering) is supported by Opus 5.5 on Anthropic's API but untested through
  the Gateway.

## How routing works

- `FEATURE_ROUTES` maps every feature (longest prefix of the call's `track.task`, then `track.feature`) to a
  tier. `TIER_DEFAULTS` maps every tier to a model.
- A call tries: the routed tier's model, its fallback tier (reason -> fast, vision -> fast, critic -> reason,
  search -> fast), then **the caller's own model** (the tier it asked for, as before routing). Errors,
  timeouts, refusals, cut-offs and empty replies move on; a Gateway budget reply (free mode) or a
  switched-off feature stops at once.
- **The caller's `timeoutMs` is the hard limit.** A model is tried only when its expected time fits in its
  slice, and a reserve (the caller's model's expected time, at least a quarter of the call) is kept for the
  caller's model. Expected time = first-token delay + (maxTokens x 0.4) at the model's speed
  (`MODEL_SPEED`, estimates). So a call whose timeout was tuned for Haiku keeps running on Haiku until its
  feature lane gives it the time its route asks for (`FEATURE_ROUTES[].timeoutMs`); `aiCall()` (slice 3)
  does that by default.
- `latencyMs` on interactive routes caps the first model's slice; over it, the call falls back to fast.
- Backup calls (`*-backup`) keep their model (a different family on purpose).
- Each attempt writes its own usage row with the model that ran (failed attempts at cost 0, as before).
- Under a per-call `$` cap (`aiWebResearch` `maxCostUsd`), a routed model is tried only if `maxUses`
  searches on it are expected to stay under the cap (about 8k input tokens a search). The video clip search
  ($0.03), design research ($0.05) and reels fact check ($0.03) caps keep those on Haiku until their lanes
  raise the caps.

### Env (all optional, read on every call)

| Variable | Effect |
|---|---|
| `AI_TIER_<TIER>_MODEL` | Replace one tier's model, e.g. `AI_TIER_VISION_MODEL=openai/gpt-6.2-astra` |
| `AI_ROUTE_<FEATURE>` | Pin one feature or task: a tier (`fast`), a model (`openai/gpt-6.2-sol`) or `legacy` (caller's tier only). FEATURE in UPPER_SNAKE: `AI_ROUTE_BRIEF_DESIGN=fast` |
| `AI_ROUTING=off` | Every call runs on its caller's tier, exactly as before routing |
| `AI_ECONOMY=1` | Same as `AI_ROUTING=off`, plus best/top -> main (unchanged) |
| `AI_ROUTE_OUTPUT_SHARE` | Share of maxTokens a reply is expected to use (default 0.4) |

`/api/ai-status` shows `routing: { on, tiers, pinned }` (names only, no values beyond model ids).

## Every AI call through `aiText` / `aiWebResearch`

"Runs first today" = with the caller's current `timeoutMs` and `maxTokens`, before any feature lane changes.
"At route timeout" = once the caller uses the route's `timeoutMs` (what `aiCall` gives by default).
Costs are estimates per call from typical token counts (in / out as noted in the A2 table of
`ai-strategy-and-costs.md`), list prices, no cache; search rows include $0.01 a search. Rows marked (cap)
stay on Haiku today because of their per-call $ cap.

| Feature | Code | Caller tier -> model | Route | max tok | Caller timeout | Runs first today | Route timeout | Runs first at route timeout | Est. $/call before | Est. $/call at route |
|---|---|---|---|---|---|---|---|---|---|---|
| generate (writer) | es-generate.js:941 | main -> haiku-5.5 | reason | 6000 | 25s | haiku-5.5 | 75s | opus-5.5 | $0.0011 | $0.0460 |
| generate-director | _creative-director.js:501 | best -> sonnet-5.5 | reason | 2600 | 23s | sonnet-5.5 | 45s | opus-5.5 | $0.0140 | $0.0280 |
| generate-creative-director | _composer.js:1713 | best -> sonnet-5.5 | reason | 3000 | 20s | sonnet-5.5 | 45s | opus-5.5 | $0.0200 | $0.0400 |
| generate-creative-judge | _composer.js:2642 | main -> haiku-5.5 | vision | 2700 | 25s | sonnet-5.5 | 45s | opus-5.5 | $0.0016 | $0.0640 |
| generate-photo-pick | es-generate.js:1347 | main -> haiku-5.5 | vision | 2000 | 15s | haiku-5.5 | 30s | opus-5.5 | $0.0007 | $0.0260 |
| generate-photo-pick (verify) | _photo-verify.js:547 | best -> sonnet-5.5 | vision | 1600 | 15s | sonnet-5.5 | 30s | opus-5.5 | $0.0140 | $0.0280 |
| generate-photo-pick (imagery rank) | _imagery.js:552 | main -> haiku-5.5 | vision | 1400 | 18s | opus-5.5 | 30s | opus-5.5 | $0.0007 | $0.0270 |
| generate-photo-pick (assets rank) | _asset-service.js:861 | main -> haiku-5.5 | vision | 1200 | 15s | sonnet-5.5 | 30s | opus-5.5 | $0.0007 | $0.0270 |
| generate-asset-guard | _asset-service.js:508 | main -> haiku-5.5 | vision | 300 | 15s | opus-5.5 | 20s | opus-5.5 | $0.0002 | $0.0092 |
| generate-review | es-generate.js:1402 | review -> gpt-6-luna | critic | 1200 | 20s | gpt-6.2-astra | 30s | gpt-6.2-astra | $0.0002 | $0.0124 |
| generate-escalate | es-generate.js:1444 | best -> sonnet-5.5 | reason | 3000 | 25s | sonnet-5.5 | 45s | opus-5.5 | $0.0086 | $0.0172 |
| generate-rewrite-* | es-generate.js:2387 | main -> haiku-5.5 | reason | 2500 | 25s | sonnet-5.5 | 30s | opus-5.5 | $0.0003 | $0.0128 |
| generate-onbrand | _onbrand.js:191 | main -> haiku-5.5 | reason | 2600 | 25s | sonnet-5.5 | 40s | opus-5.5 | $0.0005 | $0.0220 |
| generate-assistant | _design-assistant.js:189 | main -> haiku-5.5 | fast | 900 | 22s | sonnet-5.5 | 25s | sonnet-5.5 | $0.0004 | $0.0080 |
| brief-design (writer, BRIEF_WRITER_TIER since 7587c66) | brief-design.js:453 | best -> sonnet-5.5 | reason | 1800 | 16s | sonnet-5.5 | 25s | opus-5.5 | $0.0170 | $0.0340 |
| brief-design-repair | brief-design.js:477 | best -> sonnet-5.5 | reason | 1400 | 7s | sonnet-5.5 | 15s | sonnet-5.5 | $0.0110 | $0.0110 |
| brief-design-rewrite-* | brief-design.js:749 | best -> sonnet-5.5 | reason | 1200 | 15s | sonnet-5.5 | 20s | opus-5.5 | $0.0060 | $0.0120 |
| design-research (cap $0.05) | _brief-intent.js:390 | search -> haiku-5.5 | search | 1800 | 12s | haiku-5.5 | 40s | haiku-5.5 until the cap rises (opus-5.5 by time) | $0.0323 | $0.1220 |
| design-research-intent | _brief-intent.js:278 | light -> gpt-oss-20b | fast | 200 | 2.5s | gpt-oss-20b | 8s | sonnet-5.5 | $0.0000 | $0.0016 |
| design-research-critic | _brief-intent.js:691 | light -> gpt-oss-20b | reason | 120 | 2.5s | gpt-oss-20b | 15s | opus-5.5 | $0.0000 | $0.0044 |
| trend-headlines / trend-enrich | trend-design.js:396 | light -> gpt-oss-20b | fast | 4000 | 15s | gpt-oss-20b | 35s | sonnet-5.5 | $0.0001 | $0.0037 |
| video-ads-find-clips (cap $0.03) | video-ads.js:688 | search -> haiku-5.5 | search | 900 | 45s | haiku-5.5 (cap) | 45s | haiku-5.5 until the cap rises | $0.0220 | $0.0980 |
| video-ads-moments-with-clips-titles | video-ads.js:1368 | light -> gpt-oss-20b | fast | 800 | 12s | sonnet-5.5 | 12s | sonnet-5.5 | $0.0000 | $0.0032 |
| video-ads-copy | video-ads.js:2017 | main -> haiku-5.5 | reason | 3200 | 30s | sonnet-5.5 | 40s | opus-5.5 | $0.0004 | $0.0180 |
| video-ads-chat | video-ads.js:2161 | main -> haiku-5.5 | fast | 1800 | 25s | sonnet-5.5 | 25s | sonnet-5.5 | $0.0004 | $0.0080 |
| video-ads-grammar | video-ads.js:2277 | main -> haiku-5.5 | fast | 1500 | 20s | sonnet-5.5 | 20s | sonnet-5.5 | $0.0002 | $0.0038 |
| video-ads-rating | _ad-rating.js:509 | main -> haiku-5.5 | vision | 2400 | 25s | sonnet-5.5 | 40s | opus-5.5 | $0.0011 | $0.0440 |
| meta-ads-analyze | meta-ads.js:668 | main -> haiku-5.5 | reason | 3000 | 45s | opus-5.5 | 60s | opus-5.5 | $0.0014 | $0.0540 |
| merch-concepts (basic) | merch.js:644 | main -> haiku-5.5 | reason | 7000 | 60s | sonnet-5.5 | 200s | opus-5.5 | $0.0024 | $0.0960 |
| merch-concepts (pro) | merch.js:644 | best -> sonnet-5.5 | reason | 12000 | 120s | sonnet-5.5 | 200s | opus-5.5 | $0.0800 | $0.1600 |
| merch-refine | merch.js:769 | main -> haiku-5.5 | reason | 3000 | 45s | opus-5.5 | 90s | opus-5.5 | $0.0011 | $0.0420 |
| merch-moments | merch.js:935 | main -> haiku-5.5 | reason | 5000 | 40s | haiku-5.5 | 90s | opus-5.5 | $0.0016 | $0.0620 |
| merch-copy | merch.js:1051 | main -> haiku-5.5 | reason | 1600 | 35s | opus-5.5 | 60s | opus-5.5 | $0.0005 | $0.0220 |
| merch-brainstorm | _merch-brainstorm.js:400 | main -> haiku-5.5 | reason | 3000 | 45s | opus-5.5 | 90s | opus-5.5 | $0.0011 | $0.0460 |
| merch-brainstorm-context | _merch-brainstorm.js:82 | main -> haiku-5.5 | search | 3000 | 45s | haiku-5.5 | 45s | haiku-5.5 | $0.0419 | $0.0419 |
| reels-ideas | _reel-ideas.js:594 | main -> haiku-5.5 | reason | 4600 | 22s | haiku-5.5 | 40s | sonnet-5.5 | $0.0016 | $0.0320 |
| reels-radar-analyze | reel-radar.js:305 | main -> haiku-5.5 | reason | 1600 | 40s | opus-5.5 | 45s | opus-5.5 | $0.0009 | $0.0360 |
| reels-review | _reel-sourcing.js:663 | main -> haiku-5.5 | reason | 700 | 15s | opus-5.5 | 20s | opus-5.5 | $0.0004 | $0.0180 |
| reels-director (v4) | _reel-director4.js:1054 | main -> haiku-5.5 | reason | 4200 | 22s | haiku-5.5 | 90s | opus-5.5 | $0.0019 | $0.0740 |
| reels-critique | _reel-director4.js:1206 | main -> haiku-5.5 | reason | 1200 | 18s | opus-5.5 | 40s | opus-5.5 | $0.0007 | $0.0280 |
| reels-script-draft | _reel-director4.js:1249 | main -> haiku-5.5 | reason | 900 | 20s | opus-5.5 | 40s | opus-5.5 | $0.0004 | $0.0180 |
| reels-revise | _reel-director.js:622 | main -> haiku-5.5 | reason | 2600 | 20s | haiku-5.5 | 60s | opus-5.5 | $0.0011 | $0.0460 |
| reels-director (data) | _reel-director.js:816 | main -> haiku-5.5 | reason | 1400 | 18s | opus-5.5 | 90s | opus-5.5 | $0.0007 | $0.0280 |
| reels-factcheck (cap $0.03) | _reel-director.js:643 | main -> haiku-5.5 | search | 900 | 30s | haiku-5.5 (cap) | 40s | haiku-5.5 until the cap rises | $0.0215 | $0.0780 |
| reels-lessons (daily cron) | _reel-lessons.js:189 | main -> haiku-5.5 | reason | 1200 | 25s | opus-5.5 | 60s | opus-5.5 | $0.0008 | $0.0320 |
| clips-classify (daily cron) | _clip-classify.js:164 | main -> haiku-5.5 | vision | 900 | 20s | opus-5.5 | 40s | opus-5.5 | $0.0009 | $0.0360 |

Flagged cost changes (owner asked for best models, cost secondary, but these are the big ones):
- **Per call, 10x to 40x** where Haiku becomes Opus (e.g. a Generate writer call ~$0.001 -> ~$0.046).
- **Automatic, frequent paths**: trend headlines (one call per trend card as it scrolls in) go from ~$0.0001 to
  ~$0.004 a card once their lane gives them 35 s; clips-classify (daily cron, several batches) from ~$0.001
  to ~$0.036 a batch, still under its own per-run $ cap (`classifyPass({ capUsd })`), which now stops it sooner.
- **Search** rises most in absolute terms (~$0.02-0.04 -> ~$0.08-0.12 a call) once caps are raised.
- A rough Generate run (writer + director + review + photo pick + some escalation) goes from ~$0.02-0.05 to
  ~$0.15-0.30 at route timeouts. At $50 a person a week that is still 150+ Generate runs a person.
- Failed or timed-out attempts are logged at $0. A provider may still bill tokens generated before a
  timeout; the next model's row is the one that counts in the Dashboard.

## Calls that don't go through `aiText` (routed later by their lanes)

These call a provider themselves. Their tier is set in `FEATURE_ROUTES` (`direct: true`); the feature lane
wires them to the tier (the helper in slice 3 makes that a small diff).

| Feature | Code | Model today | Tier | Note |
|---|---|---|---|---|
| reels-frame-pick | _reel-frame-pick.js | google/gemini-3.5-flash-lite (fallback Haiku) | vision | Reels AI lane |
| reels-clip-judge | _reel-clip-judge.js | google/gemini-3.8-flash (reel-clips.js `JUDGE.model`) | vision | Reels AI lane |
| video-ads-find-clips-grok | _clip-source-grok.js | spacexai/grok-4.20 (fallback perplexity/sonar) | search | Grok is there for X search access; keep |
| reels-voice-* / reels-music | _reel-voice.js | ElevenLabs v4 TTS, Scribe v2 alignment, Groq Whisper | speech / transcribe | unchanged |
| reels-transcription | es-video-intelligence.js, _ai-gateway.js aiTranscribe | Groq Whisper (free), Scribe v2, gpt-4o-transcribe | transcribe | unchanged |
| reels-scene / reels-ai-clip | _reel-media.js | flux-3-image-klein / veo-3.1-lite | image / video | unchanged |
| gen-assets | _asset-service.js | flux-3-image, recraft-v4.1, gemini-nano-banana-2.1 | image | unchanged |
| remove-bg | remove-bg.js | gpt-image-1-mini (OpenAI direct / Gateway), Bria | image | unchanged |
| generate (Groq / OpenAI backups) | es-generate.js | Groq gpt-oss-120b, OpenAI direct (opt-in) | legacy | backups by design |

Client pages make no direct AI calls: everything goes through `/api/*`.

## Function time limits (vercel.json `maxDuration`)

Raised so the routed models fit once the lanes give their calls the route timeouts (Vercel Enterprise allows
up to 900 s with fluid compute):

| Function | Before | After | Why |
|---|---|---|---|
| api/es-generate.js | 180 s | 300 s | writer 75 s + director 45 s + review / escalate on Opus |
| api/brief-design.js | 30 s | 60 s | same as main (GENERATE-IQ-2 raised it); the fill on Opus needs ~25 s (the 16 s fill runs Sonnet) |
| api/trend-design.js | 30 s | 60 s | headline ideas on Sonnet need ~25 s at maxTokens 4000 |
| api/video-ads.js | 60 s | 180 s | copy 40 s, clip search 45 s (matches the Tools lane) |
| api/ad-rating.js | 60 s | 120 s | rating on Opus vision, route 40 s (matches the Tools lane) |
| api/reel-maker.js | 60 s | 300 s | the Reels director on Opus (route 90 s) |

Unchanged: merch 300 s, meta-ads 120 s, reel-radar 60 s (analyze route 45 s fits), clips-prefetch
60 s (its classify pass has its own budget; a test pins 60), gen-assets 120 s.

## The FrameUp context pack (`netlify/functions/_frameup-context.js`)

A structured description of FrameUp for the models, generated from the code: what FrameUp is and who uses it,
every tool (checked against `app-shell.js`), every template per workspace with its label, when to use it,
what it is, its field limits (Generate's own `es-generate.js` shapes, `frameup-brief-core.js` for the rest),
photo needs, layouts and an example brief, the template-choice rules (a list is never a Cover), the ES brand
rules (`es-guidelines.js`, `frameup-rules.js`), voice and banned words, every team with a palette
(`brand-kit.js`), photo sources and rules, Reels Studio styles and modules (`_reel-director4.js`,
`reel-es4.js`), Video Ads and Merch rules.

- `contextFor(feature, { workspace, sections })` returns the slices a feature needs (`FEATURE_SECTIONS`);
  `fullContext()` returns all of it (about 30k characters, ~8k tokens).
- `systemBlocks(feature, system)` puts the pack first with `cache_control` and the feature prompt after it.
  The text is deterministic, so the same slice is byte-identical on every call and caches across people.
- `scripts/test-frameup-context.mjs` fails when a template exists in code (brief-core, es-generate,
  frameup-spec `SUPPORTED`, es-guidelines, the index.html editor dropdowns) but not in the pack, when the pack
  lists one the code doesn't, or when a template has no "when to use" guidance.

Slice sizes (characters): generate 19k (Social templates only), brief-design 26k (all editors; 17k for one
workspace), reels 12k, trend 12k, clips 7k, video ads 6k, merch 5.5k, default 4k.

## `aiCall` (`netlify/functions/_ai-call.js`): how a feature switches over

```js
const { aiCall } = require('./_ai-call.js');
const { text, model, cost } = await aiCall({
  feature: 'brief-design',          // tier, context slices and the usage row
  system: BRIEF_SYSTEM,             // the feature's own prompt
  messages: [{ role: 'user', content: ask }],
  json: true, maxTokens: 1800,      // maxTokens drives the router's time estimate
  track: { email, token, runId },
});
```

It picks the route's tier and timeout (override with `tier` / `timeoutMs`), adds the context pack as the
cached first system block (`context: false`, `contextSections`, `workspace`), sets effort (medium on
reason / vision / critic / search, low on fast) and calls `aiText` (or `aiWebResearch` with
`research: true`), so budgets, free mode, kill switches, usage rows and the fallback chain apply unchanged.
`fallbackTier` (default `main`) is the last model in the chain.

Pack cost: a slice of 4,096+ tokens caches on Opus (first call in 5 minutes ~$0.02-0.04 to write, then
~$0.001-0.002 a call); smaller slices cost their tokens on each call (~$0.006 on Opus).
