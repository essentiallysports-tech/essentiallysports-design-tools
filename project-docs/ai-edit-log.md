# AI Edit Log

Running handoff log for edits made to this site by any AI assistant (Claude or otherwise).
**Read this file first** before making changes, so you know what's in progress, what's finished,
and what's still uncommitted.

## 2026-11-30 — Suhail (Claude, QA-EDITOR lane, slice 2): a NEW layout when no template fits; slot roles; AI layouts on for everyone; team layouts in Supabase (branch fix/qa-editor)
- Status: committed on fix/qa-editor, not pushed. No migration (frameup_team_layouts was run and verified by the coordinator, owner approved), no env vars, AI caps unchanged. Cache keys (index.html): frameup-brief.js and frameup-layout-ai.js -> 20261130-plan2 (each loads its libraries with its own key: brief core / apply, layout core / compose). Release note 2026-11-30-ai-layouts (published, no draft flag).
- Live re-test of slice 1 (Wagler / Lendeborg, main 9ac8cc8): read right (plan used, repaired, comparison, "June 2026", no labels, $0.10, 29.5 s) but the options were a bullet card that lost whose facts are whose and a Two-Person Quote printing "Pick No. 5, Clippers" as a quote; Lendeborg's photo was not found.
- A new layout leads when no fixed template holds the plan's structure (owner: "create a new template based on the data"):
  - The plan now says per slide `fit` (good / partial / none) and each photo's `team`. `_brief-plan.js` `needsLayout`: fit is not good, nothing passed the checks, or a Left / Right slide has no two-sided design (Head-to-Head / Two-Person Quote). `layoutInput` turns the plan into the layout data: the headline, bullets, quotes and, for Left / Right, `versus` = { a: { name (its photo note's person, else a name in the copy), facts }, b: … } word for word.
  - brief-design.js `planLayouts`: waits briefly for each side's verified photo (left = the subject search, right = `sidePhotos`), then runs the LAYOUT-AI designer (`_layout-ai.js design`, new params ask / versus / timeoutMs = the time the brief has left; its code-built version of the structure stands in when the designer can't finish or breaks a rule). The layouts lead as `ai-layout` options (`serverLayout: true`, with `layoutData` / `layoutPhotos` so the AI Layout panel can edit them); fixed options stay after them only if they keep a two-sided slide two-sided (`keepsStructure`). Photo slots are positional: subject = left, subject.1 = right; a side with no verified photo gets none (never someone else's) and a note says so. Skipped when the page sends `layouts: false` (the off switch).
  - frameup-layout-ai-core.js: new data shape `versus` (dataFrom `versus` param, shapeOf -> 'versus'), repeat collections `factsA` / `factsB`, required slots for both names and every fact (a dropped fact is an error), and two structures with code-built specs: `split-facts` (Side by side: a column per player, photo, name, his facts) and `versus-cards` (one card per player). `_layout-ai.js` tells the designer the two sides and which photo is whose.
  - `sidePhotos`: the right-hand person by name, then with the team / school the plan gives for that photo (caption evidence), for college players the pool only knows with their school.
- Slot roles (validation, `_brief-plan.js` SLOT_ROLES / roleProblems): a quote slot takes only quote copy, stat slots only stats (or a side's items), the card's title only a headline / title, Two-Person Quote names only names / speakers. A fact in a quote slot is a problem sent to the one repair turn, then left out.
- AI layouts ON for everyone (owner): frameup-layout-ai.js `enabled()` defaults to true; `?layouts=off` / `?layouts=on` are remembered in localStorage `frameup.layouts.v1`. The page's own layout run now waits for the brief reply: when the server already designed layouts it adds none (no double cost); otherwise it sends the reply's plan (copy, photos) so its layouts use the AI read, not the regex read (they arrive after the reply instead of beside it). frameup-brief.js sends `layouts` with the design request and draws `ai-layout` thumbnails from their scene.
- Team layouts in Supabase (owner approved, migration run): CLOUD_TEAM_LAYOUTS = true. Read / insert / delete through the person's own session client (RLS decides; the owner columns come from the table defaults); the browser's copy is the fallback when the table call fails (with a note); layouts saved in this browser before are offered ONCE for upload ("Share your saved layouts with the team?"); a fixed bug: a failed refresh returned nothing instead of the browser's list.
- Cost / time, flagged: a brief that needs a new layout adds the layout designer (two structures in parallel on the reason tier, ~$0.10-0.13; the code version when the time left is under 12 s) to the plan call. With AI layouts on for everyone, every Social brief also gets the page's own two layouts + critic (~$0.16-0.22, the LAYOUT-AI lane's estimate) unless the server already made them. Expected wait for the Wagler brief: plan ~20 s + photos (short wait) + designer -> ~40-50 s; the code version keeps it inside the minute when time is short.
- Tests: test-brief-plan 77 (+26: role check, layout input, needsLayout, Wagler with layouts on: the new layout leads with both names and each side's facts word for word on his side, two photos in order, no one-list card or fake quote beside it; the designer's own spec used; Lendeborg not found -> one photo + note; found with his school), test-team-layouts-cloud 16 (new, vm-loaded frameup-layout-ai.js with a fake Supabase client: on by default, read / save / delete with the session, table down -> browser list + note + save fallback, one-time upload yes / no / signed out), test-layout-ai 25 (+1 versus), test-gen-iq 240, test-brief-design 176, test-brief-edit 205, check-generate-eval blocking ok, test-tour 19, check-layout-ai-editor 39/39, check-brief-design 0 failures, design / copy lint ok, inline-syntax ok.
- A plan that says slide 1 has no fitting template (fit partial / none) and gives NO designs still takes the plan path (the new layout), not the writer.
- Visual QA (headless Chrome, the real server with the AI mocked and the designer down, the editor with no flag): the Wagler brief opens as "New layout · Side by side" (Wagler left with his photo, name and 3 facts; Lendeborg right; "JUNE 2026" on top), "Versus cards" as option 2; 1440 light / dark and 375 checked, no page errors (.claude/shots/wagler-*.png).
- Cache key after merging origin/main a5d93a9 (the composer change): frameup-brief.js -> 20261130-plan3 (frameup-brief.css stays composer2).
- Still to do (in order): wire sidePhotos into the fixed two-photo templates (Head-to-Head / Two-Person Quote entity photos); the stale carousel slides; the Content panel sync after a restore (syncAsapTemplate1Controls / listicle rows); the Punchier panel message; then the brief zoo + AI judge and Generate on the plan.

## 2026-11-30 — Suhail (Claude, REELS-UI lane): Reels Studio revamp: Write · Make · Review · Export, no styles (the AI decides) (branch feat/reels-ui2)
- Status: committed on feat/reels-ui2 (off origin/main f293324, feat/reels-auto merged in), not pushed. $0: no new AI call, no env vars, no migration, AI caps unchanged. Page only (reel-maker.html/.css/.js, tours/tours.js, tours/updates.json, tests); no director / engine / sourcing file edited (REELS-AUTO owns them).
- Owner: "the Reels Studio UI needs a full revamp with better flow and design" and "let's not have styles; instead the AI decides". The four style cards and the Full / Short toggle are gone (markup, code, CSS: ~90 rules removed, design-lint counts went down).
- Write: one calm 760 px column. The script composer (word for word) with a live word count and length (2.6 words a second; a note only under 30 s or over 100 s), grows with the words up to ~62% of the window; sources and fact links (optional); voice (AI voice / Record your own, which opens the recorder; the second "Record your voiceover" button is gone); one primary Make my reel. "Need an idea?" (in the composer bar) opens a side drawer (#rm-ideas; a bottom sheet under 560 px): Stories (add as a source; league filter), Doing well (radar), Angles (ideas room), and Draft a script (the draft lands in the composer and the drawer closes).
- Make: the composer is replaced by honest progress in the order the steps really run: Reading your script (on the page: words, length, sources) → Planning the scenes → Recording the voice → Finding clips → Checking every scene (the AI review + critic; the instant timeline build is folded in). Voice runs before clips because clip segments use the voice timing. The step bar is Write · Make · Review · Export; Make is a marker (current while building). Live-QA fix: a new build (Make, Rebuild with AI, Try a different treatment) first saves the last reel under Continue a reel, then clears its plan, chapters, scene strip, plan card and frame (clearReelUi), so the last reel's chapters never show; if the build throws, the last reel is restored.
- Plan request: no esStyle / length / look. `variant: n` and `avoid: <the treatment on screen>` for Try a different treatment (REELS-AUTO contract). The page never overwrites plan.skin / plan.esStyle when plan.treatment exists (applyStyle and adoptLook return early); a reply's top-level `treatment` fills a plan without one. Old reels saved in Breakdown / Case File / The Outlier / Hot Seat or a v3 style still open in that style (the engine's styleOf maps them).
- Review: the player beside the plan panel (a little wider on wide screens). The panel: title and meta (sport · length · scenes); one status (the existing ReelStoryboardCore.readiness, unchanged) with its one-click fixes (Find clips, Rebuild with AI, Check again with AI, Retry the voice, Swap media, AI b-roll) shown under it, not inside the expander; "What the AI planned" (#rm-treatment: plan.treatment.summary, tags from modules / elements / pace / skin, "Why" from treatment.why; "Laid out by code" for a code treatment or a code layout; without a treatment it lists what the plan holds, from its chapters and modules, never an invented reason) with Try a different treatment (Undo on the toast restores the previous reel); the scene editor (picking a scene in the strip scrolls its editor into view), Ask AI, Voice and music, Captions, Details. The build-done toast is gone (the status says it).
- Export: as before, but the gate reads the same verdict as Review: a reel that is not ready to post says "Not ready to post: <what is missing>" with Fix in Review (export still allowed as a draft), never "Ready to export".
- Cache keys: reel-maker.js / reel-maker.css -> 20261130-reelsui2; reel-es4.js -> 20261130-reelsauto (REELS-AUTO's engine change); tours/tours.js -> 20261130-reelsui2 on all 17 pages. Release note: tours/updates.json "Reels Studio: write it, the AI makes it" (2026-11-30, no draft flag). Tour: Write, Make, Review, Export.
- Tests: run-suite.sh reel lint ux: 47 files, only the accepted test-reels-transcription-framework fails (test-reel-director-eval / -v4 from REELS-AUTO green after the merge). check-reels-ui 0 problems / 0 behaviour failures at 1440 / 1024 / 768 / 375, light and dark (216 states; new steps: Write, the drawer + Draft a script, the honest Make steps with no old chapters, the treatment card from plan.treatment, Try a different treatment sends variant 1 + avoid and keeps the new skin / esStyle, Undo, a plan with no treatment, an old Hot Seat reel reopens in Hot Seat; the style-card and length steps were replaced). test-reels-story-ui 20/20 (rewritten for the new markup), check-reels-inputs-ui 29/29 (record via the voice choice), check-reels-panels-ui 84 clean states (the drawer), check-reels-config-guard ok (Make my reel does not move while config / stories load, 1440-390), test-reels-live-qa 15/15, check-reels-script-safe ok, test-tour 19/19, check-design-lint and check-copy-lint ok, inline-syntax ok. Visual QA: screenshots of every step at 1440 / 1024 / 768 / 390 in both themes (before and after), no horizontal scroll, the sweep's layout audit (overflow, clipping, overlap, contrast, targets) clean.
- A new Make from Write starts a new reel (new project id; the last one stays under Continue a reel); a new treatment is the same reel.
- Screenshots (before / after, 1440 / 1024 / 768 / 390, light and dark): session scratchpad reels-ui2/before, after1, after2, real (the real server's code treatment).
- Unverified: a live Opus treatment on the deployed site (the stubs use the contract shape and the real server's code path); the "Doing well" / "Angles" tabs with live data (sample data only).

## 2026-11-30 — Suhail (Claude, REELS-AUTO lane): no styles, no Full / Short: the AI decides each reel's treatment from the script (branch feat/reels-auto)
- Status: committed on feat/reels-auto (off origin/main f293324), not pushed. No env vars, no migration, AI caps unchanged, no new AI call (the director's one Opus call now also returns the treatment; ~150 more output tokens). Server + engine only; the page (reel-maker.html/.css/.js, reel-storyboard.js, reels.html, reel-flow.js) is the REELS-UI lane's.
- Owner: "Let's not have styles. Instead let's have intelligence." The director (`netlify/functions/_reel-director4.js`) no longer receives a style. It reads the script + sources and returns `plan.treatment` = { summary (one plain sentence), why (1-2 reasons), skin clean|scrapbook, modules (types used), elements (clip, pressWindow, nameCards, stamp, countdown, yourCall...), pace fast|steady|calm, lengthSec (the script's own), recipe (closest old style), marker numbered|countdown|progress, variant, source director|code }. The four old styles are internal recipes it blends. validateV4 stays strict (verbatim vo, sourced numbers, motion) and adds signal checks in the repair turn (a quote with no press window, seasons with no timeline, "only one" with no dot grid/scatter, a missing treatment, a variant too close to the last one); code fills what is still missing.
- Code path ($0, free mode / AI off / fallback): `treatmentSignals` + `pickTreatment` (numbers/comparisons -> data modules, years -> timeline, quotes/pressure -> press windows, a lone outlier -> dot grid / scatter, ranks -> reveal / countdown, a final score -> scoreboard, month + year -> calendar, a question -> the fan vote) and `autoShape`, which mixes modules from any recipe in one reel. Same treatment shape.
- Length follows the word count (`autoLength`: <=30 s 1-2 chapters, <=55 s 2-3, else 3-4); plan.length 'auto'. Old clients' esStyle is a hint (tie-breaker); their length is ignored. `variant: n` asks for a genuinely different treatment (next-best recipe, other skin on odd variants; the director is told the one to avoid: body.avoid, else the last one this script got). Saved reels without a treatment open and revise in their old style; a treated reel revises keeping its treatment.
- Live-QA fix (Outlier scatter): the subject sat on a positive trend. Now the subject IS the outlier: `outlierSpot` puts it in a corner off the trend (model choices on the line are moved); the engine (`reel-es4.js` MOD.scatter) draws an illustrative field as a low band with a clear gap round the subject, labels it ILLUSTRATIVE, and shows the subject's real figures from the script on its pill (e.g. OHTANI · 54 · 59 with HOME RUNS / BASES axes). check-reels4-brand allows the engine word ILLUSTRATIVE.
- Contract for the UI lane: top of `_reel-director4.js`. Response `treatment` (= plan.treatment), `esStyle` (= recipe, back-compat), `length: 'auto'`, `variant`. Client hook needed: do not overwrite plan.skin / plan.esStyle from a style picker when plan.treatment exists.
- Tests: scripts/test-reel-director-eval.mjs +28 checks (15 scripts, code + mocked director: treatment fits signals, mixing, verbatim, no static beats, scatter corner, engine builds every mix in both skins, old styles/saved reels, variant, revise). Kept green: test-reel-*, test-reels5-clips, test-reels-live-qa, check-reels4-brand/motion, inline-syntax, check-design-lint, check-copy-lint.
- Slice 2: the fans' closing question ("Heisman fans, your call: Jeanty, or Hunter?") is never turned into a checklist; the critic judges a treated reel against its treatment. Browser render check (local static server, frames drawn with ReelRender.drawFrame): Ohtani scatter shows the subject alone top-right, the field a low band, ILLUSTRATIVE under it; McCarthy (presser + timeline + quote) and Heisman (scrapbook, countdown chips) draw with no errors in both skins.
- Merge note: reel-es4.js changed, so its ?v= cache key needs a bump on reel-maker.html (and any page loading it) at release; that page is the REELS-UI lane's, so it is not bumped here.
- Unverified: a live Opus run (EVAL_LIVE=1 needs the Gateway key in the environment; not read here); the page until the REELS-UI lane wires the treatment panel.
## 2026-11-30 — Steps: Text placement in the Text step; cleaner brief composer (owner)

- frameup-panel-ux.js: `section:layout` (Text placement) now belongs to step 2 Text, Style keeps logo + colours (owner asked). test-panel-ux updated. Key steps4.
- frameup-brief.js/.css: composer cleaned up — visible label dropped (kept for screen readers), shorter placeholder and hint, Photo is an icon button, Design sits inside the field's footer (wraps on narrow docks), one focus ring (the textarea no longer draws its own square outline). check-brief-design placeholder expectation updated. Key composer.

## 2026-11-30 — Suhail (Claude, QA-EDITOR lane): Design from a brief is AI-first (understand step + validation, never override); a slide's one dash line is never dropped (branch fix/qa-editor)
- Status: slices 0-1 committed on fix/qa-editor (off origin/main f293324), not pushed. No migration, no env vars, AI caps unchanged. New FEATURE_ROUTES rows `brief-design-plan` (reason, 26 s, latency 24 s) and `brief-design-plan-repair` (reason, 12 s). Cache key: index.html frameup-brief.js -> 20261130-plan1 (it loads frameup-brief-core.js and frameup-brief-apply.js with its own key).
- Owner, on live: the Wagler / Lendeborg Left/Right brief ("Slide 2: (pic left: …) (pic right: …) / Headline: June 2026 / Left: • … / Right: • …") came back as ONE bullet card titled "(PIC LEFT: KEATON WAGLER …)" with rows "HEADLINE: JUNE 2026", "LEFT:", … overflowing: "this looks so foolish". The AI had read it right ("Photo notes kept off the copy"); the code's verbatim restorers (keepBullets / keepHeadline, fed by the regex readSections) put the raw lines back. Owner: "Every brief will be different; we need to adapt it through AI."
- Slice 1 (AI-first): netlify/functions/_brief-plan.js (new) + the plan path in brief-design.js design():
  - ONE "understand the brief" call (deps.aiPlan -> aiCall feature `brief-design-plan`, reason = Opus 5.5 with the brief-design context pack; falls back down the chain when Opus can't fit the time) starts right after the code's quick read and runs beside the ES facts / X posts / photo search. Its prompt: copy vs instructions (labels, photo directives, layout / colour notes are never printed; "Headline: June 2026" -> "June 2026"), structure (multi-post docs: the first post, said in a note; carousels: "Cover:" is slide 1, then "SLIDE 1 -" is slide 2 …; Left/Right = a two-sided template, never one list printing LEFT/RIGHT), designs per slide (2-3 different templates for slide 1 that hold ALL its copy within the hard limits, the best one for each later slide), research, photos (who per slot). The full template catalogue with field limits is in the prompt; the regex read is only a one-line hint.
  - Code validates hard constraints only, against the AI's own plan (`validate` / `designProblems`): every copy item must be an exact substring of the brief (else it is not copy); every copy item a design holds is on it word for word (casing / line breaks may change; a stat / side slot may split a line, "Age 19" -> 19 | AGE); no copy line of the slide dropped (captions / speakers excepted); no instruction text and no "Label:" printed; the bullet card's fit estimate (620 chars); then checkOption (template limits, brand lint, sourced numbers). Failures go back to the model ONCE with the exact problems (`brief-design-plan-repair`); what still fails is left out. Nothing is rebuilt from the raw lines: on the plan path keepUserText / keepBullets / keepHeadline, deEcho, buildFromBrief, the rules top-up, the code self-check and the "needs research -> no half answer" wipe do not run.
  - Routing: plan with designs and research [] -> plan path (no writer call). Plan says research, or a ranking nobody pasted (names must be checked live), or no plan (AI failed / timed out / free mode) -> the old path (research + writer + rules) unchanged. Photos follow the plan: the subject = slide 1's main / left photo directive, else the plan's subject (a new pool search when the code guessed someone else); the right-hand person of a comparison is searched too and returned as `sidePhotos` (client use comes in a later slice). The reply's intent carries `plan` (used, structure, posts, copy, instructions, photos, research, repaired) and `intent.headline` = the plan's slide-1 headline (Edit with AI keeps it). Later slides carry `slot` (carousel position - 1); frameup-brief-apply.js applySlides uses it.
  - No-AI fallback (regex readers, demoted): frameup-brief-core.js `stripInstructions` drops bracketed photo notes, "Photo: / Note: …" lines and bare "Left:" / "Right:" labels before readAsk / readSections, and a "Headline: / Title: / Cover:" label is not part of a slide title. So even with the AI down the Wagler brief gives a card titled "June 2026" with its six lines, no labels.
  - Cost / latency: a copy brief = one Opus plan call (replaces the writer call; ~$0.02-0.05 like before) + at most one repair. A research brief = plan + writer (the plan runs beside the web check, so no added wait; +1 Opus call, ~$0.02-0.05: flagged). Expected wait for a normal brief: plan ~12-22 s, photos in parallel, ~20-30 s total.
- Slice 0 (the dropped slide line, live QA): a slide with a title and ONE dash line ("SLIDE 3 - Our call" / "- Indiana wins the East") is a headline with its facts (readOneAsk `shape.section`); later slides must hold every line (missingLines); a short slide fits a Cover with each line its own pill (allLinePills) or the bullet card (title 2-140 chars, 1-6 rows now); a slide is never skipped silently.
- Tests: scripts/test-brief-plan.mjs (new, 51: plan reader, validator, Wagler e2e with a failed first plan + ONE repair + photos per directives, no override after a failed repair, the Azzi doc "Post 2 / Cover / SLIDE 1 / SLIDE 2" -> cover on slide 1 then slides 2-3 word for word, research -> writer path, no plan -> old path, Wagler with AI down prints no labels, free mode no plan call); test-gen-iq 240 (+16 one-line slide cases); test-brief-design 176; test-brief-edit 205; test-layout-ai 24; check-generate-eval blocking, no regressions (the original cases run the old path: eval-generate stubs aiPlan as unavailable); check-brief-design 0 failures; design / copy lint ok; inline-syntax ok; test-ai-routing / test-ai-call / test-frameup-context ok.
- Next slices (not done): the brief zoo (~40 messy briefs, code checks + an Opus vision judge, stubbed in mocked mode), Generate on the same plan, the client side of `sidePhotos` (two-entity photos for Head-to-Head / Two-Person Quote), progress step labels for the plan; and the QA items: stale slides 4-5 after a 3-slide carousel, the Content panel's bullet-card rows not syncing after "Open the newer one" (index.html syncAsapTemplate1Controls never updates row inputs), Rewrite -> Punchier's silent 422 (server now says "No punchier version this time. Try another rewrite." with reason 'same'; the panel message is still to do).
## 2026-11-30 — Suhail (Claude, QA-TOOLS lane): Merch / Video Ads fixes from the live QA pass (branch fix/qa-tools)
- Status: committed on fix/qa-tools (off origin/main f293324: ccf872a Merch, 5fc8c14 Video Ads, then this log + release note), not pushed. No env vars, no migration, AI caps untouched, no Fourthwall write path touched. Cache keys: merch.js and video-ads.js -> 20261130-qatools. Release note 2026-11-30-qa-tools-fixes.
- Scope change from the coordinator: Reels items (#6 stale chapters, #7 Outlier scatter) dropped; REELS-AUTO / REELS-UI own them. No reel* / _reel* file was edited.
- Merch, "Knicks in 6" said "Free mode": the server refused any brief under 20 characters (400 "Paste the story... a sentence or more"), and the page treated every non-Fourthwall error as free mode. Now (netlify/functions/merch.js) only a brief with no letter or digit is refused ("Type a line, quote or stat first."); a short line with no sentence around it (<= 8 words, <= 60 chars) gets one extra line in the concepts ask: it IS the slogan, put those exact words on every concept, add no facts (system prompt unchanged, so its cache holds; a story gets no extra line). Page (merch.js createDesigns): a 400 goes back to the brief with the server's words; any other failure (502, 429 hourly limit, dropped connection, every AI design failing the print checks) still shows ready-made designs but the banner says what went wrong + "These designs were made without AI."; "Free mode" only for free / capped / AI off. The studio subtitle says "Made without AI this time" for a failure (state.conceptsFailed, saved with the draft).
- Merch copy: the static mode hint and the Pro "Extras" note said 4 / 6 designs; now 6 AI designs (Basic) and 10 (Pro), matching AI_MODES / LIMITS. No dollar estimates exist on the Merch page.
- Video Ads "Get an AI score" said "about $0.001" (Haiku era); ad rating runs on the vision tier (Opus 5.5), live run $0.07. The hint is now RATING_EST = "$0.07" (one constant, comment points at _ad-rating.js, whose cost note is updated too). The only other cost estimate on the page (competitor checks) comes from the server's estimateUsd (Apify per result, no LLM) and is right.
- Video Ads "Write 3 options" with nothing picked was a 400 although the page always has copy. The page now sends the ad's current copy (`current: { headline, body }`) when no moment, team, colour or note is picked; the server (copyContext) uses it only when there is no other brief, as a context line ("write fresh options on the same idea; keep no number, count or claim from it unless approved"), never as a fact source, so a count in it is still dropped as an invented number. copyKey includes it.
- Video Ads copy edits were lost on reload. The copy (headline, highlight, body, offer, list title, items, them; `us` only for the same newsletter) is saved to localStorage `frameup.videoAds.copy.v1` on the same debounced save as the per-brand defaults (changed() -> saveDefaults), and restored on load before syncFields. One draft per browser, not per newsletter (switching newsletter already kept the copy).
- Default ad copy: "Free. Join 100,000+ fans today." -> "Free to sign up." (no invented subscriber count).
- Blank first paint (#8), investigated, not changed: probe in headless Chrome (local server, fake session) shows the main area of Video Ads, Merch and Trends painting in 70-400 ms. With CSS animations frozen (CDP Animation.setPlaybackRate 0, what a hidden browser pane does) the same pages stay blank: their entrance animations (.va-pane vaRise backwards, .mx-view mxIn / .mx-hero aisArrive both, [data-ais-panel] aisFadeIn both) start at opacity 0 and never advance. The cold sign-in wait in production is already covered by frameup-shell-first.js (skeleton) on all three. So it was the hidden pane, not a render-blocking delay.
- Tests: test-merch-ai (new: short line is a slogan, Pro and Basic, slogan line only for short lines), test-merch (empty / symbol-only brief still 400), test-video-ads (current copy writes, its count is dropped, a real brief wins, default copy has no subscriber count), check-video-ads-ui (mock enforces the server's brief rule so Write 3 options with nothing picked must send `current`; new copy/persisted step), check-merch-ui (an AI error banner is not "Free mode"). Green: test-merch-ai 26, test-merch 44, every other test-merch-*, test-video-ads + every test-video-ads-* (test-video-ads-clip-sources failed once, then passed 4 runs in a row on this branch and on the base: flaky), test-ai-tools, every test-reel-* + test-reels-live-qa, test-tour, check-video-ads-ui (568 states, 0 issues), check-merch-ui (705 checks), check-ux-audit 20/20, check-design-lint (all counts at or under baseline), check-copy-lint, inline-syntax. check-reels-ui / check-reels-inputs-ui not run: no file the Reels pages load changed. Commits are authored as Suhail Quraishi <suhail.quraishi@essentiallysports.com> via `git -c` (this worktree has no user.name; config unchanged).

## 2026-11-30 — Suhail (Claude, PANEL-UX lane): guided Steps panel is the desktop default; canvas bar v2 (branch explore/panel-ux)
- Status: committed on explore/panel-ux (origin/main 69da86f merged in), not pushed. $0, no AI, no env vars, no migration. Cache keys: frameup-panel-ux.js/.css -> 20261130-steps2, frameup-editor-ui.js/.css -> 20261130-bar2, tours/tours.js -> 20261130-steps2 (all 17 pages, ai-page/ included).
- Owner picked option C (Steps): "need to make UI more better and beautiful". Steps is now the desktop / narrow-laptop default (>= 901px) in Social Media, YouTube and Newsletter. `?panel=classic` brings back the long panel and is remembered (localStorage `frameup.panel`); `?panel=steps` returns. Resolved by an inline script in <head> (html[data-panel-ux="steps"]) with the CSS in <head>, so no flash. Phones / tablets keep the bottom-nav sheets (unchanged). The tabs / focus prototypes are retired (their flags are ignored).
- Steps v2 (frameup-panel-ux.js / .css, adapter over the existing blocks as before): stepper with numbered badges and connectors, states done (tick) / current / skipped (dashed) / upcoming / error (aria-invalid in the step), a short summary per step (template name, "2 lines" / "3 of 5 filled", "Photo added" / "No photo yet", team or "Optional"); step eyebrow + title + one-line instruction; Step 1 adds picture quick picks from the current template's group (assets/template-thumbs, Browse all) and a "What you'll make" card (size + the steps ahead); the last step adds a recap (Go / Fix links to unfinished steps) and the footer button becomes Export (Copy HTML for widgets); sticky footer with a quiet Back and a strong ink Next (the blue CTA stays the top Export: one primary per view, check-editor-ui); 220ms rise-and-fade between steps (none with reduced motion); light and dark. A step with one section hides that section's header (the step title replaces it). Picking a layer still jumps to its step. "Use the classic panel" link in the recap switches live.
- Canvas bar v2 (frameup-editor-ui.css "Canvas bar v2" layer + frameup-editor-ui.js ensureSlideMenu): one row at 1440 — slide pager first (page tiles: dashed empty, solid with content, blue frame current), quiet Duplicate (new, `.fu-slide-dup`, also still in ⋯) / Clear slide (icon, tooltip + aria label, red only on hover; toast now has an Undo button that presses the top bar's Undo) / ⋯; Upload | ES Image Pool as one joined control (icon-only next to a pager and below 1280px; names stay in aria-labels); zoom borderless and smallest. Wraps to two centred rows only on narrow columns (1024). Phone bar: pager + Clear + ⋯ in one row (Clear slide was cut off by the 54px bar at 390 before; Duplicate is in ⋯ there). Data hooks unchanged.
- Design lint (POLISH guard, after the merge of 6f302cb): the bar now lives in editor-polish.css in place of the 2026-11-16 dock block (not a second layer in frameup-editor-ui.css), on ES tokens only (--es-radius-*, --es-slate-*, --es-blue-*, --es-warn*, color-mix for tints; no hex fallbacks). Upload / ES Image Pool keep the button system's look (its layered !important owns colour, border and padding; only --es-btn-h / --es-btn-icon and the width are set). Counts vs baseline: editor-polish 56/6/335 -> lower or equal, frameup-editor-ui colour 97 -> lower, radius 2, important 21 -> lower; frameup-panel-ux radius 3 -> 0 off-scale. check-copy-lint ok. Cache keys: editor-polish.css -> 20261130-bar3, frameup-editor-ui.css -> 20261130-bar3, frameup-panel-ux.css -> 20261130-steps3.
- Tour: Welcome and Editor "Inspector" steps are now "Steps" (target .pux-stepper, falling back to the panel). Release note 2026-11-30-editor-steps.
- Guards: check-panel-spacing audits every step (default) and `PANEL_UX=classic`; new canvas-bar checks (every bar button whole inside the bar; one row at 1440+; fails on the old CSS at 390). test-panel-ux rewritten (mode, steps, summaries, states, quick picks, head loader, scoping).
- Pre-existing, not from this lane: scripts/test-canvas-action-dock.mjs fails on origin/main too (its `max-width: 1023px` regex predates the 901px panel change).
## 2026-11-30 — Suhail (Claude, POLISH-2 lane): tool pages follow the design system, AI-slop copy removed (branch feat/site-polish-2)
- Status: slices A (Reels), B (Video Ads + Merch) and C (Trends, Gallery, Image Pool) committed on feat/site-polish-2, origin/main (POLISH slices 2-3, AI-EDIT, cap change) merged in (only cache-key lines and the log conflicted; both sides kept), not pushed.
- Scope: page HTML/CSS/UI strings of reels.html, reel-maker.html, video-ads.html, merch.html, trend-design.html, gallery.html, image-pool.html. Shared tokens/components, the editor, brief/compose/layout files, the Reels engine (reel-es*.js, reel-render.js) and AI functions untouched.
- Token pass (identity, no visual change): `var(--es-x, <literal>)` fallbacks dropped where the token is defined globally in design-tokens.css / es-ui.css (checked per token), and exact ES palette hex literals replaced by the palette token of the same value (--es-black, --es-slate-*, --es-blue-*, --es-white).
- Slice A, Reel Captions (reels.html / reels.css / reels.js): first-run line "Upload a clip to add captions." (was "...export unlock once it loads"); the Style panel's "Style Inspector" helper card that repeated the line above it is gone (one line now); sentence case on buttons and headings (Add caption, Upload clip, Change clip, Caption style, Caption timeline, Lower thirds, Brand & colours, Sport); transcription status lines in plain words (no "Whisper chunk" / "Cloud speech" jargon); export button returns to "Export" (was "Export Captioned Reel"); timeline ruler numbers no longer italic (they sat in <i>); UI chrome no longer uses Acumin (--reels-font-display -> Roboto Condensed; the caption canvas keeps Acumin); white panel fills use --es-surface so dark mode has no white islands; one-off hex colours -> tokens.
- Slice A, Reels Studio (reel-maker.*, reel-inputs.css, reel-b-panels.css, reel-radar.js, reel-ideas.js): shorter lede; the line under STYLE that repeated the selected card's blurb is removed; the make hint is "<Style> · your words as written" (+ "AI is off, visuals by code"); the stage meta drops the stale "Explained in 30s" label for v4 reels ("timing estimated" for "times estimated"); "No fresh stories here" spans the row (it was a 248px card) and says "Try another league."; "Need an idea?" dialog no longer repeats the tab name as an eyebrow + title; radar / ideas / music / licence / captions helper lines shortened. The user writes the script: no copy says the AI writes it ("draft a script" link kept as it was; flagged to the owner).
- Tests (one browser sweep at a time): check-reels-ui 114 states 0 problems (1440/375), check-reels-inputs-ui 29/29, check-reels-panels-ui 84 states clean, check-reels-config-guard, check-reels-script-safe, ux-audit reels-ruler-and-rail + polish-p2 (expects "Change clip" now), test-reels-story-ui 19/19, test-reels-gallery-ui 22/22, test-design-tokens, test-editor-quick-wins, test-reel-ideas, test-reel-radar, inline-syntax, check-design-lint (counts down, baseline not rewritten). Cache keys -> 20261130-polish2a.
- Slice B, Video Ads (video-ads.html, video-ads*.css, video-ads-competitors.js): shorter Find a clip / library / preflight / "Export 3 styles" lines; competitor quick picks "Best-in-class newsletters" -> "Newsletters". Token pass on all four Video Ads stylesheets. design-system.html also loads video-ads.css (POLISH's file, key not bumped there).
- Slice B, Merch (merch.html / merch.css / merch.js): sport chips and card meta say "Soccer", not "SOCCER" (league abbreviations stay capitals; filter keys unchanged); interactive chips (Brainstorm, moment chip, colour / collection chips, brainstorm chips, star / pick, mix bar, strip filter) use --es-radius-chip instead of 999px pills (badges keep the pill); shorter publish / collections / Pro extras / Make an ad lines. Rights and likeness notes unchanged.
- Slice B tests: check-video-ads-ui 562 states, 0 layout / 0 behaviour issues; check-merch-ui 703 checks passed; check-merch-canvas (skips without its harness photo); ux-audit video-ads-daily-set-trends-down, merch-no-kbd-on-phone, merch-draft-restore ok; every test-video-ads-*, test-merch-*, test-meta-ads passes. Cache keys -> 20261130-polish2b.
- Slice C, Trends (trends.css, trends-view.js, trend-design.html): shorter shortlist-empty, no-trends ("No new US sports trends from Google…") and partial-sources lines; token pass on trends.css; the redirect fallback text uses ES Ink 2. generate.html (POLISH's file) touched only for the two cache keys trends.css / trends-view.js -> 20261130-polish2c.
- Slice C, Gallery / ES Image Pool (inline styles): dark viewers, counts and kickers on ES slate / blue tokens instead of off-palette greys (#151515, #1f1f1f, #2e2e2e, #3a3a3a, #262626, #f3f5f7, #c9d0dc, #7cb8fc); the gallery viewer letterbox is Slate 700 in dark (was the light sunk grey); shorter Image Pool intro / empty hint and Gallery "Make another like this" note (HTML and JS).
- Slice C tests: check-pages-ui (gallery, trends, trends-error, trends-empty) 100 states clean; ux-audit gallery-viewer-no-preview + tour-toast-under-modal ok; test-trend-design, test-trends-hero, test-usage-tracking, test-tour, test-reliability-wiring, test-design-tokens, inline-syntax, design lint pass. Image Pool viewer checked by screenshot with a stubbed search (no sweep exists for it).
- Found and reported to POLISH: theme.css's dark field rule wiped the .es-select chevron in dark; fixed on main in 0eee4d0 (merged here).
- Not done: no release note added (coordinator adds it on push); design-lint baseline not lowered (run `node scripts/check-design-lint.mjs --update` after the lanes merge).
## 2026-11-30 — Suhail (Claude, GENERATE lane): Generate live-QA fixes: vague asks, inline rankings, whole quotes, honest director notes, learning events (branch fix/gen-live)
- Status: committed on fix/gen-live (off origin/main b2db5db), not pushed. No migration, no env vars, AI caps unchanged. Cache keys: generate.html frameup-assets.js / generate-creative.js -> 20261130-genlive; index.html frameup-brief.js -> 20261130-genlive (frameup-brief-core.js changed).
- Live QA (AI Studio, generate.html): end to end ~52-58 s, ~$0.06-0.10 for 2 designs, with five quality failures. Root causes and fixes:
  1. "something on the Aaron Rodgers situation" -> the headline "SOMETHING ON THE AARON RODGERS SITUATION", scored 4.4/5. The composer read the instruction as the story, Generate's ES search used the brief's own words, and nothing told an ask from a headline. _composer.js: `isInstruction` (a short ask starting "something / make / need / post / can you…", no quote, no number); its story becomes the latest ES article on the subject; `echoesInstruction` drops a director headline that repeats the request (validateDirections) and a code headline falls back to the subject's name; the director prompt says the brief is an instruction; `capEchoes` caps the art director's score at 2 (readability and board 1, issue "The headline repeats the request, not the story") on both the vision and the no-AI path (the page now sends each set's headline to creative-judge). es-generate.js creative(): ES research searches the subject (INTENT.readIntent esQuery: "Aaron Rodgers"). Template paths: _brief-intent.js `isVagueAsk` / `echoesAsk` / `deEcho` (a Cover that only repeats the ask takes the latest ES headline on the subject, else the subject's name, else it is left out) in brief-design (AI and rules fills) and es-generate keepValid.
  2. "Top 5 NBA MVP candidates: 1. … 5." rendered no list: a one-line numbered list without commas matched no table reader, so it was split into fragments ("TOP", "LUKA DONCIC 5"). frameup-brief-core.js readTable reads it (templates: a Ranked List of 5); _composer.js `rankingIn` makes it one story, no rank-number facts, a "list" story kind led by ranked-table / headshot-grid, `input.rows` = the rows as written and the title as written on the list looks.
  3. A quote brief cut the quote to "We play for each other.": the composer's sentence splitter split inside quotes. Quoted spans are now held whole (a quote that ends its sentence still ends the story there); the stats stay facts.
  4. Director notes described another layout ("four equal headshots", "second photo inset"): the note was written for the director's planned look, then the design was rebuilt as another look or without those parts. `honestNote`: a note written for another archetype, or naming parts the built input lacks (headshots, an inset / second photo, a cut-out, bars, a scoreboard, the quote), is replaced with the built look's own description.
  5. /api/generate-direction-events 400 "Unknown event type" every run: generate-creative.js sent `generate_run` (each run), `direction_more` and postType `creative:<look>`, which the events table's fixed type check refuses. The page now sends directions_shown (payload.event generate_run), more_like_this, and the look in payload.archetype; _direction-memory.js also files the old names under those types (cached pages).
  - /api/gen-assets 503 "Remove background is not set up yet" (needs OPENAI_API_KEY, owner's config): the page already fell back to the free plain-backdrop cut-out without a message; frameup-assets.js now stops calling the AI mask for the session after the first "off" (no repeated 503s).
- Eval: 3 new cases (live-vague-rodgers-situation, live-ranking-inline-mvp, live-quote-two-sentences-stats) and checks iq2.instruction (a vague ask's words never a design's copy in Generate, its fallback and both brief runs) and iq2.keep (the full quote and a stats design kept); 126/126, no regressions; check-generate-eval blocking gate passed. test-gen-iq 224 (16 new: composer vague / ranking / quote / notes, the judge cap, the template de-echo, the events aliases).
- Tests: test-brief-design 174, check-generate-ui (120 sweeps, 0 problems; off-grid notes pre-existing), test-generate-creative, test-gen-quality, test-gen-director, test-gen5-board, test-gen-v2-integration, test-compose-looks / -styles, test-gen-learning, test-generate-director-mode, es-generate flow / fast / direction, test-es-guidelines, test-gen-assets, test-gen-v4-ui pass; inline-syntax ok. test-creative-director fails on origin/main too ('stats' !== 'quote' at line 19), not touched here.
- Cost: unchanged (no new AI calls; the judge cap and the de-echo are code).
## 2026-11-30 — Suhail (Claude, AI-REELS lane): Reels Studio live-QA trust fixes: Find clips never hangs, one Ready verdict, free mode never Ready, honest clip labels, the Hot Seat look (branch fix/reels-live)
- Status: committed on fix/reels-live (off origin/main b2db5db), not pushed. No env vars, no migration, AI caps unchanged.
- 1. Find clips hung ("Finding clips…" 5+ min, no error). Causes: the header button (#rm-findclips) was disabled + relabelled by findClips() and never reset; no deadline on the poster seek ('seeked' may never fire), the direct clip download, proxy chunks, video load, frame sampling or any server call. Now: every /api/reel-maker call has a per-mode deadline (AbortController); reel-sourcing.js `within()` on download (45 s), proxy chunk (30 s), load (30 s), sample (20 s), scene-media (160 s), clip-judge (100 s), review (120 s); the page wraps logos (20 s), mediaFor (200 s), each pick (90 s), the whole Find clips run (4 min). One state (state.clipsRun: running / done / failed) that every [data-find-clips] button reflects (paintFindClips, also after every renderLint), Retry on failure (button + toast), and a run token (state.srcRun) so a stopped run never lands late.
- 2. "Ready · 90 s" beside "4 to fix". One verdict: ReelStoryboardCore.readiness feeds the badge, the checklist and the header line (FLOW.statusLine takes its label; never "Ready"/"all checks pass" when not ready). Open AI review findings block Ready. A clip the review flags as the wrong subject (open media issue) is flagged on its asset (markReviewFlags), shown in the scene editor, and never counted. Find clips sends new clips through the AI review before the badge updates.
- 3. Free mode said Ready. Ready now also needs: an AI-planned reel when AI is available (source not code/script/draft: "Built without AI · rebuild with AI" + Rebuild with AI), a recorded voice when voice is on ("Voice failed · captions only" + Retry the voice), and an AI critic that actually ran and passed (a code-only critic, aiChecked false, is "Not checked by the AI critic" + Check again with AI). Critic scores read /5 (they are 1-5; the badge said "/10").
- 4. Labels lied. Root cause: a confirmed-library row kept under the TEAM key (or a game key) was accepted as confirming a PERSON's scene (gate 'library'), labelled with the person and "Checked". Now (reel-clips.js gatedPicks, server scene-media too) such a row is team footage (gate 'team'), the server judges the person instead of skipping it, picks carry aiChecked / confirmed / label / team, and only judge/library checks of the scene's own subject count as confirmed (isConfirmedPick). The page labels team footage with the team, never the person; the scene editor says exactly what was checked (clipStatus: "Checked by AI: shows X" / "Team clip, not X (Team) · not checked by AI" / "Not checked by AI: its post names X" / the review's flag); no check mark on unconfirmed or flagged clips. Server review: library/team picks are no longer auto-flagged "not confirmed", and the model is told when a clip is team footage or unjudged.
- 5. Hot Seat look missing (code path). scriptToV4 styleShape: the person under pressure opens in a presser window; a beat that quotes someone is a presser with the quote on screen (verbatim); 2+ named years -> a timeline that fills in across the chapter; every style's vote uses the script's closing question ("FIRE MCCARTHY NOW / LET HIM FINISH") instead of AGREE / DISAGREE. AI path: missing presser / timeline are repair problems, and code fills in only what is still missing (the AI's own choices kept).
- Files: reel-maker.js, reel-sourcing.js, reel-clips.js, reel-storyboard.js, reel-flow.js, netlify/functions/_reel-sourcing.js, netlify/functions/_reel-director4.js, reel-maker.html (cache keys -> 20261130-liveqa for reel-clips / reel-sourcing / reel-flow / reel-storyboard / reel-maker), scripts/check-reels-ui.mjs (the critic-down step now expects "Not checked" then Check again -> Ready; new free-mode step), new scripts/test-reels-live-qa.mjs (15).
- Tests: test-reels-live-qa 15/15; every scripts/test-reel-*.mjs, test-reels5-clips, test-reels-story-ui pass; check-reels-ui 0 behaviour failures (114 states, 1440/1024 light+dark, 0 layout problems); check-reels-inputs-ui 29/29; check-reels4-brand / -motion 0 failures; check-reels-script-safe ok; inline-syntax ok. Visual QA: the automated sweeps above (no manual screenshot pass; the new controls use existing es-btn styles).
- Needs a live check: Find clips on the Ohtani / Outlier / Short / MLB case (expect done or failed + Retry within 4 min); the Rodgers case (flagged clips not counted, badge = header); the McCarthy free-mode case (Built without AI, Rebuild with AI; team clips labelled PITTSBURGH STEELERS, "Team clip, not Mike McCarthy").

## 2026-11-30 — Suhail (Claude, LAYOUT-AI lane): FrameUp designs NEW layouts for a brief's data, behind ?layouts=on (branch feat/layout-ai)
- Status: committed on feat/layout-ai (off origin/main 69da86f), not pushed. Flag OFF by default (`?layouts=on|off`, localStorage `frameup.layouts.v1`). Migration written, NOT run (owner approval): `supabase/migrations/20261130150000_frameup_team_layouts.sql`. No env vars, no AI cap change, vercel.json untouched (runs inside brief-design's 60 s).
- Owner ask: from a design brief, create a NEW template based on the data, our templates and the Social guidelines, in modern layouts; editable, saveable as a team template.
- `frameup-layout-ai-core.js` (new, shared browser/server): the brief's data with slots (headline, bullets, timeline, rows, stats, quotes, compare, schedule, sides, body; facts for the number check); data shape -> two different structures from 15 (vertical timeline, numbered cards, photo split, ranked list with photos, podium, hero stat, mini bar chart, comparison grid, split versus, quote + stat, quote card, schedule, before/after, score hero, editorial cover); `compile` (the designer's spec in frameup-compose's own scene format plus `bind` slots, so user text reaches the design word for word, colour tokens, repeat / bars macros, ES Image Pool photo slots); `validate` (schema, bounds, ES fonts and palette colours, both logo corners, the swipe zone, safe area, overlaps, every headline/bullet/step/quote/row/metric present verbatim and never reworded, numbers only from brief/research, no empty slots or placeholders, sentences >= 34 px, lower third >= 14 % filled, then compose `checkScene`); code-built specs per structure (free mode, fallback, tests); `applyOps` (the critic's whitelisted improvement round), `applyEditPatch`, `slotify` / `fillTemplate` (team templates), `rankOptions`.
- `netlify/functions/_layout-ai.js` (new): two parallel reason-tier calls (Opus 5.5 via aiCall with the FrameUp context pack; cached system prompt with our template style references, the ES guideline rules, modern layout principles, zones, the layer schema and one example), ONE repair turn with the exact errors (Sonnet when time is short), else FrameUp's own version of that structure; the vision critic (Opus 5.5, a 5-part rubric incl. balance and phone type size, one ES board reference image, whitelisted ops).
- `brief-design.js` (marked LAYOUT-AI blocks): modes `layout` / `layout-critic` (auth, spend gate, hourly limit, free mode -> code layouts, critic skipped); the reply's `intent.web` also carries the researched rows / facts / quote. `_ai-gateway.js`: routes `brief-design-layout` (reason, 38 s) and `brief-design-layout-critic` (vision, 28 s). `frameup-compose.js`: `render(..., { logo: false })` for hosts that draw their own mark (default unchanged; Generate unaffected).
- Editor: `frameup-layout-ai.js` / `.css` (new) register the `ai-layout` Instagram post type ("AI Layout"), drawn from a cached 2x compose render (frameup-compose + core lazy-loaded), with the editor's own ES mark (brand logo picker) and swipe button, so swipe / carousel / Export all / PNG-JPG work; one plain panel section `#ai-layout-fields` (every word editable, edits re-render; photo: next ES photo / upload, and the dock's Upload / ES Image Pool replace it; colours; Save as template) that any panel layout can host (no PANEL-lane files touched). Team layouts: listed under "Team layouts" in the post-type picker; localStorage until the migration runs (then flip `CLOUD_TEAM_LAYOUTS`). `window.FrameUpLayoutAI.applyEditPatch(patch)` / `.current()` for the AI-EDIT lane. index.html: script tags, an AI-layout slide counts as filled, a one-line panel hook in syncPostTypeControls. frameup-brief.js (marked): start / reply / attach hooks, the "New layout" badge, rewrite guard.
- Design from a brief (Social, flag on): non-research briefs start the layout request with the main one; research briefs (top-N) wait for the main reply and reuse its checked rows, photos and subject (no second web check). The page renders both layouts, sends them to the critic, applies one improvement round (measured cut-offs + the critic's ops, each re-validated), then adds them as options ranked by score: a 8+ layout leads for shapes the templates hold poorly (timeline, comparison, schedule, before/after, quote + stat, stats, > 7 rows) or when the best template match is low-confidence; otherwise it sits right after the best template. Saved team layouts that hold the data are offered too ("Team layout").
- Owner quality notes (coordinator review of contact sheet 1), all applied: no empty lower halves (cards / rows fill to y~1206, hero stat re-spaced, validator fill check), photo-split headline in 2-4 lines (narrower photo, smaller pill for long headlines), timeline and card text scaled to the room with a 34 px floor, a stronger podium No. 1; the same rules are in the designer prompt and the critic rubric.
- Cost per run (estimates; Opus $4 / $20 per M, pack cached): design 2 x (~5k in, ~2.2k out) ~$0.13; repair ~$0.06 (Sonnet ~$0.03) only when a spec fails; critic ~$0.03 (2 images + one reference). Typical ~$0.16-0.22 per brief with the flag on; $0 in free mode. Flagged: this is on top of the brief's own ~$0.02-0.03 (+ research) and only runs with the flag.
- Latency (estimates from MODEL_SPEED, not measured live): design ~25-32 s (parallel; +up to 6 s photo search when no photos are known), critic ~8-12 s, page renders < 1 s -> new layouts ~35-45 s after the brief is sent for non-research briefs; research briefs add the main reply's time first (~30-40 s). Progress line in the brief panel: designing / drawing and checking / art-director pass / improvement round.
- Tests: new `scripts/test-layout-ai.mjs` (24: data model, compile, every validator rule, designer with stubbed replies incl. the repair turn / code fallback / free mode / photo search, critic, ops, edit patches, team template save/load round trip, ranking, routes); new `scripts/check-layout-eval.mjs` + `scripts/fixtures/layout-eval/cases.json` (14 varied briefs incl. the owner's Azzi brief and "top 7 NFL players currently" with researched rows: shape 14/14, structure 14/14, valid 28/28, verbatim 28/28, numbers 28/28, lazy-model guard 14/14, free 14/14); new `scripts/check-layout-ai-editor.mjs` (39 in the real editor: post type, panel, edit + Undo, export with swipe on/off, Save as template / Team layouts / reopen, applyEditPatch, Export all, brief flow with badges and ranking, flag off = no request); new `scripts/qa-layout-contact-sheet.mjs`. Existing: check-generate-eval (blocking) passed, test-gen-iq 208, test-brief-design 174, test-ai-routing / -call / -guardrails / -free-mode / -weekly-limit / -tools / -image-query, test-frameup-context, test-pill-rules, test-compose-styles / -looks, test-generate-creative, test-vercel-api-adapters, check-swipe-all-ig 330 (now 14 templates), check-brief-design 0 failures, check-editor-ui 664 states 0 problems, check-ux-audit 20/20, inline-syntax ok. Generate's Creative flow is not wired to new layouts in this lane (not a small change: its cards and judge are separate); left for a follow-up.
- Cache keys: frameup-brief.js -> 20261130-layout1 (index.html), frameup-compose.js -> 20261130-layout1 (generate.html), new files at 20261130-layout1. No release note yet (flag off; add one the day it goes live).
- Unverified: no Gateway key here, so no live Opus layout or critic call was made; the contact sheet uses STUBBED replies (the code-built spec for each structure through the real pipeline; critic stub = compose heuristic score x2). Real Opus specs will differ and are held by the same validator / repair / fallback. Photos in QA are SVG stand-ins.
## 2026-11-30 — Suhail (Claude, AI-EDIT lane): Edit with AI on brief designs (branch feat/ai-edit)
- Status: committed on feat/ai-edit (base origin/main 69da86f), not pushed. No migration, no env vars needed, no change to AI caps. One new route row in `_ai-gateway.js` FEATURE_ROUTES (`brief-design-edit`: reason, timeout 18 s, latency 14 s) and a FEATURE_NAMES label ("Edit with AI").
- What: after Design from a brief makes a design, the person types what to change ("make the headline bigger", "use a celebration photo", "switch to the Chiefs colours", "move the text to the top", "add the 4th stat", "try a darker background", "make it a carousel of 3", "use the table version instead") and the change is applied on the canvas. Each edit is one undo step. Each edit is listed with Undo in the panel. The editor's own Undo and Redo keep that list in step.
- Box: `frameup-brief-edit.js` (loaded by frameup-brief.js with the same ?v= key) sits in the panel's ready state, under the template line. It has a one-line composer that grows, chips for the template on screen (frameup-brief-edit-core.js `suggestions`), the reply or the refusal, and an offer button when the template can't do it but another can.
- Canvas entry: the strip's "Edit with AI" button (beside the launch row, icon only at narrow widths) reads the design on screen into a one-option session (`readCanvas`). It covers every Social template, the YouTube variations and quote, and the Newsletter canvas assets (not the HTML widgets). The panel then shows no options, no composer and no Rewrite. "Design from a brief instead" opens the composer again.
- Patch format (`frameup-brief-edit-core.js`, shared by page and server): `{ reply, ops: [...], offer? }`. The ops are text, reflow (same words, new line breaks), template, option, layout, palette (darker | lighter | next | contrast, picked in the page from the team's kit), team (locked, so the brief's team guess never wins), position (Cover and YouTube pills), photo (next | query → a verified ES photo), slides and undo. `registerApplier(template, fn)` + `applyEditPatch(template, design, patch)` is the hook for the LAYOUT-AI lane's `ai-layout` scenes (nothing of theirs is touched).
- Server: `brief-design.js` mode 'edit' → `_brief-edit.js`. Local intents come first, with no AI and $0: bigger or smaller headline (re-split only when a line is too wide to print at full ES pill size; otherwise it says it's already at the biggest size), darker, lighter, team colours, text position, layout words, another of the brief's options, and photo asks (one ES Image Pool search, `findPhotos` with the right-person check, caption search and vision side by side, never the current photo). Everything else is ONE `aiCall` (feature `brief-design-edit`, the FrameUp context pack, the workspace's template shapes and limits): fast = Sonnet 5.5 for small edits and reason = Opus 5.5 for structural ones (another template, a carousel, new content). Facts (ES article and coverage) are fetched only on reason. Every op goes through `checkOption` (limits, links, quotes, the brand checker, so no invented numbers) and the copy rule. A failed patch gets one repair turn; what still fails is dropped and said plainly. A count the template can't hold ("add the 4th stat" on Player Stats) comes back as an offer of a template that can hold it (Player Stat Line, built and checked). Free mode: local edits still work; AI edits get the standard free-mode reply.
- Copy rule (owner): `copyMode(instruction)` returns 'edit' (an explicit text ask: shorten, rewrite, typo, "change the headline to…"), 'add' ("add the 4th stat") or 'none' (everything else). On 'none' no text op survives. Same-template edits must keep every word. A template switch must carry over the person's own words: the brief's headline, bullets and quotes (also restored by `keepUserText`), or every word when the design came from the canvas or was edited by hand. Enforced on the server and checked again in the page before anything applies.
- Apply: style ops (reflow, position, palette, team, layout, photo) are applied in place (`frameup-brief-apply.js applyInPlace`), so hand-made settings stay. Text and template ops go through the brief's open path (apply, checks, one repair, thumbnail). Canvas designs never get a team graphic added to an empty photo slot (`photoFallback`).
- Latency and cost per edit: local ~0.1-0.3 s, $0. A photo ask takes up to ~7 s (the image search) and only costs the vision check if it runs. Fast (Sonnet) is estimated at 4-6 s and ~$0.004-0.008. Reason (Opus) is estimated at 9-13 s and ~$0.015-0.03; a repair adds about the same again. A carousel (2,400-token reply) gets 24 s; the router will usually run it on Sonnet because of the route's 14 s latency cap. These are estimates from MODEL_SPEED and the price table, not measured live yet.
- Files: new frameup-brief-edit-core.js, frameup-brief-edit.js, netlify/functions/_brief-edit.js, scripts/test-brief-edit.mjs, scripts/brief-edit-eval-cases.mjs. Changed frameup-brief.js (the edit container, the strip button, ctxFor honours option palette/team/photoFallback, applyEdit/editCanvas bridge, captureThumb), frameup-brief-apply.js, frameup-brief.css, brief-design.js, _ai-gateway.js, scripts/check-brief-design.mjs, index.html (cache key 20261130-aiedit1 for frameup-brief.js/.css; the edit files load with that key).
- Tests: test-brief-edit passes 205 checks (copy modes, routing, local intents, validation, the copy rule, applyOps, the ai-layout hook, server tiers, invented numbers refused after one repair, the offer fallback, photo requests, carousels, canvas, free mode, plus 12 eval cases of instruction → patch type). check-brief-design has a new flow: the canvas entry, a local edit with no server call, an AI edit, a reworded patch refused in the page, an offer applied in one click, and Undo per edit. These stay green: test-brief-design, test-gen-iq, test-ai-* , test-frameup-context, check-generate-eval (blocking), inline-syntax.
- Needs a live check: real model replies on the 8 owner examples (tier, latency, wording); the photo search with a real subject ("celebration"); team colours and darker on a live team kit; a carousel of 3 from a Google Doc brief; Undo with the editor's Undo/Redo across a YouTube variation switch. No release note yet (add one in tours/updates.json on the day it ships).
## 2026-11-30 — Hourly AI call cap 120 → 400 per person (owner decision)

- `_ai-gateway.js` USER_HOURLY_CALL_LIMIT default 400 (env AI_USER_HOURLY_LIMIT still overrides). Live QA hit the 120 cap after ~3 best-model reels in an hour; the owner chose 400. Weekly caps unchanged ($50 person / $300 team).

## 2026-11-30 — Suhail (Claude, POLISH lane): one design system and plain copy across FrameUp (branch feat/site-polish)
- Status: in progress. Slice 1 committed (0c9648c), slices 2 and 3 committed, not pushed. No AI, no env vars, no migration; exports untouched (artwork, stages, pills skipped; index.html export templates not edited).
- Slice 1 (shared tokens + auth):
  - Radius scale is square-ish (owner): `--es-radius-chip` 6, `--es-radius-control` 8, `--es-radius-container` 12, pill 999 unchanged. Buttons use the control token. Page-local radius aliases point at the ES tokens; 469 literal UI radii mapped onto the scale across shared and page CSS.
  - Auth pages: "Log in" (verb) on the tab and button, no redundant helper under the Log in form, shorter confirmation / reset / callback / 404 copy, "Forgot password?" is a brand-blue link in light too.
  - UI Library radius tiles and project-docs/frameup-design-system.md updated.
  - New `scripts/check-design-lint.mjs` + `scripts/design-lint-baseline.json` (in the suite): fails when off-token colours, non-ES fonts, off-scale radii or `!important` go up in any page CSS / inline style. Lower the baseline with `--update` after a cleanup.
- Slice 2 (home, AI Studio, guides, shared AI surfaces):
  - `--ais-glow` / `--ais-glow-strong` are a neutral lift (light and dark), so AI prompt boxes and AI card hovers no longer throw a blue/cyan halo anywhere (Merch prompt, Generate cards, Video Ads trend/variant hovers, Brainstorm). The moving rim still marks AI; the primary button rim is unchanged.
  - Exact ES palette hex literals (blue 100-700, black, slate 100-800) in shared/owned CSS replaced by their `--es-*` tokens (same values): es-ui.css, dashboard-ui-system.css, ai-studio.css, generate.html, account pages and more (colour drift 3860 -> 3612).
  - No monospace in the UI: dashboard error detail and the Posted card id use Roboto with tabular figures.
  - Copy: workspace card lines on Home and ES AI (were "Create Eye-catching posts that stop the scroll." etc.), the Home FAQ banner and "Questions?" block, How FrameUp works lead / brand-rules lines, ES AI greeting (no "!", sentence case), Tool Feedback success ("Thanks, got it").
- Slice 3 (editor shell copy + copy guard):
  - Home "How FrameUp works" lead and step 1 shortened (index.html, outside the panel and bottom bar).
  - New `scripts/check-copy-lint.mjs` (in the suite): fails on marketing filler (seamless, unlock, elevate, supercharge, powerful, magic, world-class…), "Let's…" / "Ready to…?" openers, oops/yay, emoji and "!" in user-facing strings (page text + placeholder/title/aria-label/alt, and prose string literals in client JS; comments, AI rulebooks, data tables and artwork sample copy are skipped). Two POLISH-2 strings (reels.html "unlock", video-ads-competitors.js "Best-in-class") are listed as pending and only warn: delete those PENDING entries once POLISH-2 lands.
- Owner split (2026-11-30): POLISH-2 owns the page-specific CSS/HTML/copy of reels, reel-maker, video-ads, merch, trend-design, gallery and image-pool; this lane owns the shared files, auth, dashboard, how-frameup-works, generate, ai-page, tool-feedback, requests and the editor shell outside the panel and bottom bar.

## 2026-11-30 — Reels clip judge on Claude Opus 5.5 (owner approved in chat)

- `reel-clips.js` JUDGE: model `anthropic/claude-opus-5.5`, fallback `google/gemini-3.8-flash`, `maxUsdPerReel` 0.03 → **0.40** (owner: "approve clip judge", 2026-11-30). Opus price row added; Claude calls count ~1,000 thinking tokens as output in `judgeCost`.
- `_reel-clip-judge.js` follows `JUDGE.model` (comment updated). `REELS_CLIP_JUDGE_MODEL` still overrides.
- Estimate: ~$0.047 per 4-clip call, ~$0.18–0.30 to judge 24 clips; inside the cap so the judge still sees all 24.
- Tests: test-reel-sourcing and test-reel-quality updated for the new model and cap; reels tests and check-reels-ui green. Cache key reel-clips.js → 20261130-judge.

## 2026-11-29 — Suhail (Claude, AI-TOOLS lane): every non-Generate AI feature on Opus / Sonnet with full FrameUp context and one repair pass (branch feat/ai-tools)
- Status: committed on feat/ai-tools (base origin/main f616c20; origin/main 99f1e6d with AI-CORE merged in), not pushed. No migration, no env vars required, no cap change from this lane (AI-CORE's $50 per person / $300 team are on main), _ai-gateway.js untouched, every vercel.json maxDuration as on main.
- AI-CORE wiring (after 99f1e6d): every feature calls AI-CORE's `aiCall` through `AIX.toolCall` (`_ai-tools-context.js`). The marked tier constants are now AI-CORE route tiers (reason = Opus 5.5, fast = Sonnet 5.5, vision = Opus 5.5), the shared `_frameup-context.js` pack is the cached first system block, and the model chain (routed tier, its fallback tier, then Haiku or light) runs inside each call's timeout. `frameupContext()` is now a short tool brief (what the tool is for, facts and rights, how the answer is used) because the pack carries product, brand, voice and templates. Validators and the one repair turn are unchanged. maxTokens and timeouts are set so the routed model fits the router's time estimate (Merch Pro 12k / 170 s, Basic 7k / 90 s, Video Ads copy 3.2k / 75 s, ad rating 2.5k / 50 s, competitor read 4k / 50 s, on-brand 3k / 60 s, Trends 30 s). With AI_ROUTING=off (or AI_ECONOMY=1), calls run on the caller model, Haiku (light for Trends and the moment titles), as AI-CORE intends; the existing feature tests run that way.
- Tiers after the wiring: Merch Basic and Pro concepts, moments, copy and Pro Brainstorm on reason; refine and Brainstorm turns on fast (interactive); the web check stays on Haiku + search. Video Ads copy on reason; chat, grammar and titles on fast. Ad rating and on-brand on vision. Competitor read on reason. Design assistant and Trends on fast. These match AI-CORE's FEATURE_ROUTES except the two Merch chats. Cost changes from the wiring: Merch Basic concepts, moments and copy now run on Opus (Basic about $0.10-0.15 a run, moments about $0.05 a batch, copy about $0.03). The pack adds about $0.02-0.04 per 5-minute cache write on Opus, then about $0.001-0.002 a call. Tests: scripts/test-ai-tools.mjs (22, with routing on) checks the routed models, the pack, the tool brief and the repair turns. The feature tests (routing off) check the caller model. The bullets below describe the pre-wiring state (Gateway MODELS keys top / best).
- Owner directive: best models (Claude or OpenAI), cost is not a problem, it must work, and every model gets the full FrameUp context.
- New `netlify/functions/_ai-tools-context.js`: `frameupContext(tool)` builds a static, cacheable block (what FrameUp is, what this tool is for, the ES brand, voice and facts rules from frameup-rules.js, and optionally the ES templates). `jsonCall` runs a strict JSON check plus the caller's validator, then ONE repair turn that names the exact failures, and keeps the better partial result. When AI-CORE's `aiCall` / `_frameup-context.js` land, both delegate to them. Each feature keeps its tier in one marked constant.
- Tiers (Gateway MODELS keys: top = Opus 5.5, best = Sonnet 5.5; AI_ECONOMY=1 still routes both to Haiku):
  - Merch (MERCH_TIERS): Pro concepts and Pro Brainstorm on Opus. Basic concepts, refine, moments, shop copy and Brainstorm turns on Sonnet. The Brainstorm web check stays Haiku + search because of its per-call $ cap.
  - Video Ads (VIDEO_ADS_TIERS): copy on Opus. Chat, grammar and moment titles on Sonnet (titles were gpt-oss-20b). find-clips is unchanged: the model only lists URLs, code verifies every clip, the $ caps assume Haiku, and Reels sourcing shares it.
  - Ad rating (AD_RATING_TIER): Opus vision.
  - Competitor ads analyze (ANALYZE_TIER): Opus, medium effort.
  - Bring it on-brand (ONBRAND_TIERS, prompt only, not the Generate pipeline): Opus vision, with Sonnet as the fallback.
  - Design assistant (ASSIST_TIERS): Sonnet; low effort for copy, medium for layout.
  - Trends (TRENDS_TIERS): Sonnet first, then the old light / backup / Groq chain.
  - Scene images (SCENE_IMAGE_MODELS): google/gemini-3.1-flash-image, with FLUX Klein as the fallback. ai-status reports it.
- Prompts: every one gets the FrameUp context, a worked example made from an invented story (so no real facts can leak), rejected examples where useful, a quality bar and a self-check. Existing rulebooks (merch-guidelines.js, the ad-rating rubric, ES guideline ids) are unchanged; the client merch-guidelines.js is untouched, so no cache-key bump is needed.
- Repair turns: merch concepts (when none are valid, and only if the deadline allows), refine, copy, moments, Brainstorm (fewer than 3 lines pass), Video Ads chat (non-JSON reply or a rejected patch), grammar, competitor read (fewer than 3 ideas or no trends), on-brand read, design assistant (all ops rejected), Trends enrich (under half the stories) and titles. Video Ads copy and ad rating already had their own repair attempt.
- Timeouts:
  - Merch: Pro 170 s, Basic 90 s, refine 60 s, moments 60 s, copy 45 s, with deadline-aware repair under the 300 s function.
  - Video Ads: copy 75 s per attempt, chat 40 s, grammar 35 s, titles 20 s.
  - Ad rating 50 s. Competitor read 50 s. On-brand 45 s, plus 25 s for the fallback. Design assistant 35 s. Trends 25 s.
  - vercel.json: api/video-ads.js 60 -> 180 s, api/ad-rating.js 60 -> 120 s, api/trend-design.js 30 -> 60 s.
- Estimated cost per run, before -> after:
  - Merch: Basic concepts ~$0.004 -> ~$0.08; Pro ~$0.13 -> ~$0.26; refine, moments batch, copy, Brainstorm turn under $0.002 -> ~$0.01-0.03 each.
  - Video Ads: copy ~$0.002 -> ~$0.07; chat / grammar under $0.001 -> ~$0.01; titles batch ~$0.0005 -> ~$0.01.
  - Ad rating $0.001 -> ~$0.036. Competitor read ~$0.001 -> ~$0.05-0.11.
  - On-brand read ~$0.001 -> ~$0.03-0.05. Design assistant ~$0.001-0.01 -> ~$0.01-0.02. Trends batch ~$0.0003 -> ~$0.01. Scene image $0.011 -> $0.067.
  - Each repair turn roughly doubles that run's cost.
  - FLAGGED: with the caps unchanged, heavy use reaches free mode much sooner.
- Tests:
  - New scripts/test-ai-tools.mjs: 22 mocked prompt-contract checks covering the helper, tiers, context and examples in prompts, schema validation, and the one repair turn plus what comes back when the repair also fails.
  - Updated for the new models, costs and repair turn: test-merch(-ai, -brainstorm), test-video-ads(-moments, -hero), test-ad-rating, test-meta-ads, test-es-guidelines, test-gen-brain, test-trend-design, test-es-generate-fast, test-ai-guardrails.
  - inline-syntax ok.
- Unverified: no live model calls were made (they need the Gateway key in .env, which this lane may not read). Before merging, check live: one Merch Pro run (Opus latency under 170 s), one Video Ads copy, one on-brand carousel, one Trends batch, and one Gemini scene image (aiImage's google/ path through /chat/completions).
## 2026-11-29 — Suhail (Claude, PANEL-UX lane): three right-panel layout prototypes behind ?panel= flags (branch explore/panel-ux)
- Status: committed on explore/panel-ux (off origin/main f616c20), not pushed. $0, no AI, no env vars, no migration. With no flag the editor is unchanged: index.html gains one inline loader line that returns before touching the page; nothing else loads.
- Owner: "right now everything is below each other, which sometimes confuses people." Research (NN/g progressive disclosure / accordions / tabs / wizards / contextual menus / bottom sheets; Figma, Webflow, Framer, Canva, Adobe Express, Kittl, VS Code, Linear, CapCut) and the comparison live in the lane report (scratchpad panel-ux/, handed to the coordinator).
- New `frameup-panel-ux.js` + `frameup-panel-ux.css` (loaded only with `?panel=tabs|focus|steps`, desktop and narrow laptops >= 901px; phones / tablets keep the bottom-nav sheets):
  - `tabs`: template picker on top, sticky underlined Content · Photo(s) · Style tabs; every section of the tab open; empty tabs hide; one tab = no bar.
  - `focus`: template + Content first, then a "More settings" list (Photo, Photo layers, Text placement, Brand & colors, ES Image Pool); a row opens that group full-height with "All settings" back.
  - `steps`: 1 Template -> 2 Text -> 3 Photo -> 4 Style with a one-line instruction, sticky Back / "Next: X" footer; last step presses the real Export (Copy HTML for widgets); steps stay clickable.
  - All: picking a layer goes to the view holding its settings (reads frameup-inspector.js `[data-fi-active]`); adapters only (blocks outside the view get `[data-pux-off]`, sections opened with their own buttons, `frameup.studioSections.v2` restored so the default panel's memory is untouched); `body[data-studio-inspector]` stays `all` (canvas photo / text drag modes unchanged); "Collapse all" hidden in the prototypes.
- scripts/check-panel-spacing.mjs: `PANEL_UX=<option>` opens `?panel=<option>` and audits every view on desktop (no change without it). New scripts/test-panel-ux.mjs (helpers, nothing lost per option, flag-only loading, CSS scoped to html[data-panel-ux], adapter never touches canvas / export / brief / generate code).
- Not touched: frameup-brief*.js / generate code, frameup-editor-ui.js/.css, editor-polish.css, studio-inspector.css, frameup-inspector.js.
## 2026-11-29 — Suhail (Claude, AI-REELS lane): Reels Studio AI on the best models, with full Reels Studio context, strict validation and one repair turn (branch feat/ai-reels)
- Status: committed on feat/ai-reels (off origin/main f616c20), not pushed. No env vars, no migration, AI budget caps unchanged (the per-reel clip-judge cap too: see below). vercel.json: api/reel-maker.js maxDuration 60 -> 300 s.
- Audit (before): every Reels AI call ran on Haiku 5.5 ('main'): director (Sonnet only when weak), critic, revise (economy: never escalated), script draft, review, lessons; maxTokens 700-4200 although Haiku 5.5 thinks (adaptive) inside that cap (likely "reply was cut off" -> code fallback); the director prompt had module shapes but no frame/zone model, no "when to use which module", no sourcing ladder, no motion/brand detail, sources cut at 6,000 chars; the critic saw modules cut at 220 chars and sources at 4,000 and could not fix a module; revise sent only module TYPES as the current plan and re-planned the whole reel for a one-scene note (scope 'beat' ignored); a failed revise replaced the editor's reel with the code layout; the v3 review (run on every v4 reel after build) could rewrite a beat's vo and the page merged it in (script rule broken); the clip judge sent temperature 0.1 to its Claude fallback (Claude 5.5 rejects non-default sampling) and would have priced unknown models at Gemini rates.
- New `netlify/functions/_reel-ai-context.js`: one Reels Studio knowledge base for every Reels call (product + flow, the script rule, frame model: chapters / beats / zones / morphs / wipes / close, the 4 styles and when each fits, every module and when it fits, motion rule, brand + ES voice + facts, sourcing ladder and what each media kind drives, the 6 reference reels by structure), `lessonsBlock`, `frameupContext()` (picks up AI-CORE's `_frameup-context.js` when it lands), and `askJson` (ask, validate strictly with the caller's check, one repair turn with the findings, keep the better answer).
- `_reel-director4.js`: models in one marked block (`REEL_MODEL_TIER = 'top'` = Opus 5.5; director effort medium, 16k tokens, 120 s; critic 10k, 75 s; draft 8k, 60 s; plan budget 250 s). Director: new system prompt (full context + job + compact schema + self-check), request with per-segment word counts, sport / clip-search note, styleFit, full current plan, sources up to 12,000 chars. `validateV4` now also returns model-facing `problems` (beats off the script, modules without data / unsourced / fake quotes, wrong names, chapter count, hook > 1 beat, no module, no clip, Outlier without dot grid / scatter); one repair turn (same model) replaces the Sonnet escalation (source 'director-repaired'); the code still repairs whatever is left; vo is rebuilt from the script as before. Revise: full current plan, Opus, repair allowed; scope 'beat' changes that scene only (`mergeBeatScope`, other beats byte-identical); an AI failure keeps the editor's reel (422). Critic: Opus with the same context, full plan + script + 12k sources + the code checks, strict JSON check + repair, new `module` fix (number-checked, quotes verbatim), `verdict`. Script draft: ES voice-for-the-ear prompt, length + sourced-number check + repair, suggests a style.
- `_reel-lessons.js`: `LESSONS_TIER = 'top'`, prompt knows the real modules / media kinds so lessons are actionable; strict check + repair.
- `_reel-sourcing.js`: Reels photo verification on Opus 5.5 vision (`REEL_PHOTO_VERIFY_TIER`, 6k tokens, 35 s; Generate's own tier untouched), scene-media budget 44 -> 80 s, photo search 25 -> 40 s; review on Opus 5.5 with context; a locked script (every v4 reel / keepVo) never gets a vo rewrite.
- `_reel-clip-judge.js`: sports-specific evidence prompt; no temperature for Claude; Claude priced from the Gateway table; 40 s timeout. Model NOT switched: the per-reel judge cap ($0.03, reel-clips.js) covers one Opus call (4 clips), so Opus by default would judge 4 of 24 clips and confirm fewer clips. `REEL_JUDGE_BEST` (Opus 5.5) is one line away once the owner approves raising JUDGE.maxUsdPerReel to ~$0.40.
- `reel-maker.js`: passes scope/beatId to revise, startedAt to the director, returns repaired / styleFit; header comments.
- Cost per reel (estimates, not measured live): before ~$0.07-0.10 (Haiku director/critic/review ~$0.005, photo checks <= $0.03, judge <= $0.03). After ~$0.30-0.50 typical (director $0.12-0.20, +$0.12-0.20 when a repair runs; critic $0.07-0.14; review $0.03-0.05; photo checks ~$0.06; judge <= $0.03). With the caps unchanged that is ~40-65 reels per person per week and ~100-150 reels per week for the whole team before free mode (the $0 code layout). Script draft ~$0.05-0.10 a click; lessons ~$0.05 a day.
- Tests: new scripts/test-reel-director-eval.mjs (10 scripts: NFL, MLB, NBA, CFB, golf, soccer, tennis, F1, NHL, WNBA x all 4 styles x full/short, one fault each; structure, verbatim, motion, no static beats, module fit; repair note names each fault; code layout holds the same invariants; optional live mode EVAL_LIVE=1). test-reel-director-v4 36 (5 new: scoped revise, revise failure keeps the reel, critic module fix + repair, clip judge temperature/pricing, shared context), test-reel-sourcing 20 (2 new: vo lock, photo verify tier). test-reel-v4, test-reels5-clips, test-reel-sourcing-v4, check-reels4-brand, check-reels4-motion, inline-syntax pass.
- Slice 2 (latency, same branch): the page runs the review and the critic side by side (they were sequential; each now applies only the fields it changed against the copy it was sent, so neither undoes the other; the critic's close fix now lands too); the clip judge runs up to 3 batches at a time, each wave sized and budgeted so the per-reel cap and the clips judged match one-by-one (new test). Review stays at effort low. Expected wall time for a full reel, estimates: director 40-100 s (+40-100 s when a repair runs), visuals ~30-80 s (judge ~10 s instead of ~25 s), review + critic ~30-60 s together instead of 45-90 s in a row: about 2-4 min end to end (Haiku before: ~1 min). NOT done: cache keys for reel-maker.js / reel-sourcing.js in reel-maker.html (outside this lane; bump at release: reel-maker.js and reel-sourcing.js changed). NOT done: the clip judge on Opus + JUDGE.maxUsdPerReel $0.03 -> $0.40 (an AI-cap change; needs Suhail's own approval in his session, not relayed).
- Needs a live check (no env here; .env not read): real Opus latency for the director (est. 40-100 s, + a repair) and the critic; that the Gateway accepts Opus 5.5 on /messages with these maxTokens and on /chat/completions with images; real cost per reel in frameup_ai_usage (features reels-director, task repair, reels-critique, reels-review, reels-photo-verify); repair rate in the `source` field ('director-repaired').
## 2026-11-29 — Suhail (Claude, AI-CORE lane): best models through one routing table; AI caps $50 a person / $300 the team (branch feat/ai-core)
- Status: slices 1-3 committed on feat/ai-core (base origin/main f616c20, origin/main 1860de6 merged in), not pushed. Cache keys app-shell.js / frameup-ai-mode.js / tours.js -> 20261129-aicore1. No migration. No Vercel or Supabase change from code; **the owner must raise the Gateway account budget on Vercel** (it was $50/week), otherwise the Gateway's hard stop still comes first (it shows as the calm free-mode note, not an error).
- Owner decisions (2026-11-29): "use the best models ... costly is not a problem, but our things should actually work" (OpenAI or Claude); AI caps raised to **$50 a week per person and $300 a week for the team** (were $20 / $45). Free mode above a cap unchanged.
- **Caps** (`_ai-gateway.js` POLICY 50 / 300; env can still only lower): sidebar card fallback (`app-shell.js` 50), Settings fallback (`ai-page/settings.html`), tour text (`tours/tours.js` "out of $50"), UI Library examples (`design-system.html`), `frameup-ai-mode.js` comment. Old release notes left as history; a release note for the new limits should be added the day this goes live (`node scripts/add-release-note.mjs`).
- **Gateway budget errors are always calm**: `withAiMode` now also turns a handler reply that passes on a Gateway budget reply (HTTP 402, or the Gateway's own words: spend limit, insufficient credit, quota exceeded, payment required) and a thrown budget error into `{ ok: true, mode: 'free', reason: 'gateway-budget' }`. Covers tools that call the Gateway themselves (frame pick, clip judge, Grok clips, voice, remove-bg). Other errors are unchanged.
- **Model routing** (`_ai-gateway.js` "Model routing"): tiers reason = `anthropic/claude-opus-5.5`, fast = `anthropic/claude-sonnet-5.5`, vision = Opus 5.5, critic = `openai/gpt-6.2-astra`, search = Opus 5.5 + web search, transcribe = Scribe v2 (unchanged), image unchanged. Ids checked against the Gateway's public model list. `FEATURE_ROUTES` maps every feature/task in code to a tier (test-enforced). A call tries the routed model, its fallback tier, then the caller's own model; errors / timeouts / refusals / cut-offs fall through, budget replies stop. The caller's `timeoutMs` stays the hard limit: a model runs only if its expected time fits its slice, with a reserve kept for the caller's model, so nothing that worked before can now time out. Per-call $ caps (clip search, design research, reels fact check) keep Haiku until raised. Env: `AI_TIER_<TIER>_MODEL`, `AI_ROUTE_<FEATURE>` (tier / model / legacy), `AI_ROUTING=off` (old behaviour), `AI_ECONOMY=1` also turns upgrades off. `/api/ai-status` shows `routing`. Unpriced models now count at Opus rates (was Haiku) so caps hold; PRICES adds gpt-6.2-astra / gpt-6.2-sol and gpt-6-luna cache rates.
- What runs on the best model **today**, with callers' current timeouts: meta-ads analyze, merch copy / refine / brainstorm, reels radar / review / critique / script helper / data director / lessons, clips classify, photo ranking, the art guard (Opus); Generate review (gpt-6.2-astra); design assistant, video-ads chat / grammar / copy, rewrites, on-brand, creative judge, merch concepts (Sonnet). Still on the caller's model until their lanes give the route's timeout: Generate writer (Haiku, 25 s -> 75 s), Design from a brief fill (Sonnet since GENERATE-IQ-2's 7587c66, 16 s -> 25 s for Opus), reels director v4 (22 s), reels ideas, merch moments, photo pick in Generate. Full table with per-call cost before / after: `project-docs/ai-models.md`.
- Function limits raised (`vercel.json`): es-generate 180 -> 300 s, brief-design 30 -> 60, trend-design 30 -> 60, video-ads 60 -> 180, ad-rating 60 -> 120, reel-maker 60 -> 300 (same values as main / the Reels and Tools lanes, so merges agree).
- Cost: per call 10x-40x where Haiku becomes Opus (Generate writer ~$0.001 -> ~$0.046 at its route timeout; a Generate run ~$0.02-0.05 -> ~$0.15-0.30). Flagged: trend headlines are automatic (one call per card) once given 35 s; clips classify is a daily cron (its per-run cap now stops it sooner).
- Tests: new scripts/test-ai-routing.mjs (tiers priced, every feature in code routed and every route used, routeFor / env pins / off / economy / backups, chain fallback, budget stop, skip-when-it-can't-fit, latency cap, timeout inside the caller's limit, web-research cap gate, OpenAI content conversion, calm Gateway budget replies). Updated to the new caps: test-ai-free-mode, test-ai-guardrails (also unknown models at Opus rates, routing in ai-status), test-ai-weekly-limit.
- **Slice 2, FrameUp context pack** (`netlify/functions/_frameup-context.js`, new): what FrameUp is and who uses it, every tool, every template per workspace (label, when to use, what it is, field limits, photo needs, layouts, an example brief; 34 templates across Social Media, Newsletter, YouTube, Reel Captions), the template-choice rules (a list is never a Cover; never hand work back), brand rules, voice, every team with a palette, photo rules, Reels Studio styles and modules, Video Ads and Merch rules. Generated from the code (brief-core, es-generate, es-guidelines, frameup-rules, brand-kit, reel-es4, _reel-director4, merch-guidelines); the hand-written parts (TOOLS, GUIDE, EDITOR_ONLY) are test-checked against app-shell.js NAV and the index.html dropdowns. `contextFor(feature, { workspace, sections })`, `fullContext()`, `systemBlocks()` (pack first with cache_control). Deterministic text, so it caches across calls and people.
- **Slice 3, `aiCall`** (`netlify/functions/_ai-call.js`, new): `aiCall({ feature, system, messages, ... })` picks the route's tier, timeout and effort, adds the context pack as the cached first system block and calls aiText / aiWebResearch, so feature lanes switch with a small diff. `_ai-gateway.js`: aiText / aiWebResearch take `route` and a system given as blocks (cache hints dropped on the one retry if the Gateway rejects them; OpenAI models get the joined text).
- Slice 2/3 tests: new scripts/test-frameup-context.mjs (code <-> pack templates both ways, Generate's field limits are the code's, tools vs the sidebar, slices, byte-identical text, cache_control placement, every section builds) and scripts/test-ai-call.mjs (plan, end-to-end through aiText with mocked fetch, context off / workspace / sections, env pin wins, feature-off, rejected cache hint retry, OpenAI system text, research). No feature prompt was changed: the lanes wire their features to aiCall.
- Unverified: model speeds in `MODEL_SPEED` are estimates (calibrate from usage `duration_ms`); no live Gateway call was made (no key here); Opus 5.5 vs gpt-6.2-astra on photo checks not A/B tested; JSON habits of Opus / Sonnet on prompts written for Haiku (callers' JSON extractors should cope, watch failed rows).

## 2026-11-29 — Suhail (Claude, GENERATE-IQ-2 lane): Google Doc briefs: bullet card, the brief's own headline, first-name subjects, carousel slides, no black photo slot (branch fix/gen-iq2)
- Status: slices 1-7 pushed (7587c66, ceb3a38, 1860de6, 60e3068, ba4e0d1); slice 8 committed on fix/gen-iq2, not pushed (off origin/main e3ba495, origin/main f616c20 merged in), not pushed. No migration, no env vars, AI caps unchanged. Cache key frameup-brief.js (loads frameup-brief-core.js and frameup-brief-apply.js) -> 20261129-geniq6 (index.html).
- Also on main with no entry of its own: Clear slide moved from the ⋯ menu to a visible bar button, f616c20.
- Owner's report: the Azzi Fudd brief pasted from a Google Doc ("SLIDE 1 - AZZI WENT FROM BEING AN ONLY CHILD TO HAVING TWO BROTHERS" + four bullets) gave three Covers, an empty black photo and a rewritten headline ("FROM ONLY CHILD TO TWO BROTHERS"). Live re-run by the coordinator: still three Covers; a Dallas Wings topic photo now filled the slot (not verified as her).
- Root causes: (1) readAsk read the brief as "open" (no lock, askTemplates []): nothing knew the headline + bullets shape, so the AI's Cover default stood. (2) Names were read from the brief with its line breaks collapsed: the subject became "AZZI WENT FROM … When Azzi" (an ALL-CAPS line merged into the next) / "When Azzi", and a name ran across a sentence ("Katie Smrcka-Duffy. Tim's"). The photo search ran on that subject (not the AI's "Azzi Fudd"), found nothing verified, then the topic fallback searched the same words. (3) The empty-slot gate only dropped photo options when some option had no photo slot: three Covers were all kept. It also trusted any team the AI named as a "team graphic", though the editor draws one only for a brand-kit + logo-library team (UConn has none) -> black. (4) Nothing kept the brief's own headline, and nothing made the three options differ.
- frameup-brief-core.js: `readSections` ("SLIDE N -/:/–" lines start carousel slides; the rest of each slide is its bullets, marked or not), `readBullets` (a first line + 2 marked lines), new formats `bullets` (asap-template-1, then cover; locked) and `story` (200+ chars, 3+ sentences: cover, then the card); a carousel brief is read by slide 1 (later slides' quotes/stats are theirs); `ask.headline` / `ask.bullets` / `ask.sections`; names read one line and one sentence at a time, never from an ALL-CAPS line, without sentence starters ("When Azzi" -> "Azzi"); the main name is the one the headline holds (an ALL-CAPS headline's lead name, "CAITLIN CLARK'S ROOKIE YEAR" -> Caitlin Clark), else the most named; `recase` (ALL-CAPS -> Title Case, acronyms kept), `fitRow` (a bullet to a 64-char row: drop a trailing who-clause, a leading When/Before clause or an aside, else cut at a clause/word, never an ellipsis); the shortlist leads with the bullet card; the rules fill of asap-template-1 handles bullets. asap-template-1 `use`/`shape` now describe the headline + bullet points card (the "Aaron Donald" card) as well as dated rows.
- _brief-intent.js: `fullSubject` (a first name + a relative's full name in the same sentence, or a "her/his" bullet, with a family cue: "Azzi" + "adopted by Tim Fudd" -> Azzi Fudd; a plain second person's surname is never borrowed); `resolveSubject` (ES tags first: whole name, a word of it, or a 4+ letter nickname matching a word's first 3 letters, cached 24 h; else one light-tier read, ~$0.00002, only for a first name the brief and ES can't complete); topic from the resolved name ("Azzi Fudd brothers toddler adopted"); `buildFromBrief` builds the bullet card and a Cover with the headline word for word (`briefOnly` keeps the card out of Generate's buildBest); `keepHeadline` (Cover pills / card title back to the brief's headline, only casing and line breaks change); prompt lines: keep the headline word for word, one row per bullet, options on different templates. _imagery.js exports `resolveName` and `esTagFetch` (no behaviour change).
- brief-design.js: subject resolved before the facts and the photo search (the ES Image Pool via findPhotos: agency/MCP search_images first, the same source as the editor's ES Image Pool button, then ES article images and WP media); the AI's options, repairs and rules fills keep the headline; the ask's family is ordered first after the fill; a repeat template gives way to a brief-built design in another template; photos carry `source`, `verified`, `person`. Gate: with no photo and no drawable team graphic (brand kit AND logo library), photo options are dropped; if every option needs a photo, only the bullet card stays (its card holds the story) with a note "No ES photo of X was found"; Covers only -> 422 reason no-photo asking for a photo. Carousel: slide 1 gets the three options, slides 2-5 one design each in the same AI call ("slides"), checked, headline kept, else built from that slide's own shape (bullets -> card, quote -> quote, stat line -> its card, else its title on a Cover); more than 5 sections -> a note. Reply adds `slides`, `slideCount`, `intent.subject/subjectSource/headline`.
- es-generate.js: the same subject resolution (ES tags, light model) before research and photos; the brief's headline kept on Covers (keepValid).
- Eval: 16 new cases in prompts.json (family `bullets`: this exact Azzi brief, Google Doc pastes with SLIDE headers and bullets in several marks and casings, first-name / nickname subjects, a fact list, a story, mixed slides with a quote or a stat line, 6 slides over the limit). New mocked checks: iq2.subject (full name resolved and the pool searched for it, brief + Generate), iq2.photo (photo designs carry a pool photo of the subject: the mock pool has photos for facts.pool only, by full name), iq2.headline, iq2.diverse, iq2.slides, iq2.lazy (the live reply: three rewritten Covers -> card leads, headline restored, diverse). Before (main + new cases): 107/123 cases pass (the 16 new fail); after 123/123, no regressions; baseline refreshed.
- Tests: test-gen-iq 167 (39 new: the Azzi read, subject, LeBron guard, tags, keepHeadline, e2e with the live three-Cover reply, no-photo gate, Covers-only 422, carousel 3 slides, 6 slides over the limit), test-brief-design 174, test-es-generate-flow / -fast / -direction / es-generate, test-generate-director-mode, test-lint-spec, check-brief-design, check-generate-eval pass; inline-syntax ok.
- Slice 2 (client, minimal): frameup-brief-apply.js `applySlides(slides, ctxFor, step)` puts slides 2..N on carousel slides 2..5 in order (each its own undo step, the next ES photo for variety), then returns to slide 1; frameup-brief.js switches to slide 1 before a carousel brief opens and adds a note "Slides 2-N of the carousel were filled from your brief (Undo works on each slide)"; the server's note covers sections beyond 5. Cache key frameup-brief.js -> 20261129-geniq5. check-brief-design gains a carousel run (slide 1 bullet card, slide 2 its card with its own title, slide 3 the quote, the note): 0 failures. No editor bottom-bar files touched. Release note not added yet (add it the day this ships).
- Slice 3 (owner directive via coordinator: best models, full template context): brief-design.js `BRIEF_WRITER_TIER = 'best'` (one marked constant; Claude Sonnet 5.5 via _ai-gateway.js MODELS.best) for the template pick, the design, the repair and rewrites; the light reads (ask, subject, critic) stay light. Opus ('top') does not fit the 30 s function with a repair; vercel.json maxDuration (30) and _ai-gateway.js untouched (AI-CORE lane owns the tier table: swap the constant for its aiCall when it lands). Writer budget 7 s -> 16 s, capped by what the 26.5 s run budget leaves after a web check; repair 3.2 s -> 7 s; rewrite 8 s -> 15 s. Prompt: the template catalogue now gives each Social template's purpose, fields and limits, whether it shows a photo (the ES Image Pool fills it), and a one-line example (frameup-brief-core.js EXAMPLES, used by promptTemplates; the system prompt is cached); a "pick by the shape of the brief" rule (bullets -> the bullet card then a Cover; ranking -> list; exact words -> quote; one game's numbers -> stat line; score -> team-record; news -> cover), the headline word-for-word rule, and options on different templates. Generate's writer (Groq / Gateway main) is not changed here: wait for the AI-CORE tier table. Cache key frameup-brief.js -> 20261129-geniq6 (core changed). test-brief-design's tier assertion updated (intended).
- Slice 4 (live re-check after push 7587c66: the bullet card was right but photos [] and "No ES photo of Azzi Fudd was found", so the Cover was dropped; the live pool has her: "Azzi Fudd UConn" #2 "UConn Huskies guard Azzi Fudd (35) in action", while "Azzi Fudd" puts generic shots first). Causes: the photo step was timeboxed at 4.5 s while the right-person check runs a Sonnet vision call over up to 12 photos (a timeout = no photos at all), a person search read only the pool's top 12, and no team variant was searched. Fixes: _imagery.js a person search reads the pool's first 30 results (captions are free to check; vision still sees at most 12); brief-design.js the vision-checked search and a caption-only one (the full name in a pool caption counts, _photo-verify decide with no vision) run side by side beside the writer (photoMs 14 s, capped by the run budget; photoFastMs 7 s), checked photos first then caption matches; findPhotos gets the team when known; with nothing found and the writer naming the team ("UConn Huskies"), one more caption-only search "Azzi Fudd UConn Huskies"; the team/topic fallback is caption-only and labelled ("UConn Huskies photo, not Azzi Fudd" + a note), so the Cover comes back with it. Tests: test-gen-iq 175 (8 new on the live captions through the real findPhotos: her photo 14th under "Azzi Fudd" with vision too slow, found only via the team variant, and the labelled team fallback); test-brief-design 174, eval 123/123, test-gen-imagery, -photo-verify, -assets, -v2-integration, test-generate-classic-photos, test-gen5-board, es-generate flow/fast pass. Cost: no new AI calls (caption checks are free); the vision check runs as before.
- Slice 5 (live after ceb3a38: Azzi works with 6 vision-verified photos; two issues). (a) The bullet card showed 3 of 4 bullets (the writer dropped one): `keepBullets` (run with keepHeadline) puts the brief's own fitted bullets back whenever the card has fewer rows than bullets (max 6); the prompt says "exactly N rows, never drop a bullet". (b) "top 7 nfl players currently": intent.web.sources had real current sources (nfl.com Week 12 MVP tracker, Yahoo MVP ladder) but the notes said the check "found nothing" and the rows came from memory. Cause: aiWebResearch joins the cited text blocks of a web-search reply with line breaks, so a break can land inside a JSON string ("Brock\nPurdy"), and prose with braces sits around the JSON; extractJson's single first-{-to-last-} parse failed, items were empty, sources came only from the citations. Fix (_brief-intent.js): extractJson tries as is, then with line breaks as spaces, then every balanced {...} (strings respected); `salvageItems` keeps the whole rows of a reply cut off at the token limit; research maxTokens 1800 -> 3000. Research tier: `RESEARCH_TIER = 'best'` (Sonnet 5.5 + web search; marked constant for the AI-CORE table), per-call cap $0.05 -> $0.25. brief-design.js: when the web check answered a ranking, a writer list with more than one name outside the researched ranking is dropped (intent.dropped "listicle-type-2:not-researched") and the researched list is built (its own lead check, so the dropped list's title is not a "repeat"); the note cites the source. Time: Sonnet research is slower, so webMs 12 s -> 24 s, rowPhotoMs 4.5 s -> 9 s (row photos were likely cut off), doneBy 26.5 s -> 54 s, vercel.json api/brief-design.js maxDuration 30 -> 60, the client's abort 30 s -> 60 s (frameup-brief.js); es-generate WEB_RESEARCH_MS 20 s -> 30 s (its function allows 180 s). Cache key frameup-brief.js -> 20261129-geniq7. Fixture: scripts/fixtures/gen-iq/web-research-top7-reply.json (a realistic reply: prose, JSON in cited blocks, a break inside a name; stand-in data). Tests: test-gen-iq 187 (12 new: the fixture parses to 7 rows with Purdy first, a cut-off reply salvages 5 rows, research tier/cap, the brief drops the memory list for the researched one and cites nfl.com, every row gets a photo, the card keeps 4 of 4 bullets); test-brief-design 174, eval 123/123, check-brief-design 0 failures, es-generate flow/fast/direction, director-mode, vercel adapters pass. Flagged: a research brief can now take up to ~55 s and its web check costs ~$0.08-0.15 (was ~$0.02-0.03); briefs that need no research are unchanged. Row photos: the response's top-level `photos` stays [] for a list (no single subject); each row's photo is on options[].listicle.rows[].photo.
- Slice 6 (live after 1860de6: top 7 is researched, a photo on every row, $0.21, 39 s). (1) Options 1 and 2 were the same Ranked List: list options with the same template and the same names in the same order are kept once. (2) The Rankings Table's second column was bare numbers under an unclear header: `clearTableHeaders` (writer tables only; pasted and rules-built tables keep the person's columns) gives a bare-number column with a vague or missing header ("Value", "Stat", "#", "") the stat label the research prints with those numbers ("27 TD" -> TD), and drops a writer table whose column nobody can name; the prompt says every table header names its stat. (3) Speed: for a ranking that needs the live check, the web research and the writer now run side by side (the writer no longer waits ~20 s for the research; its reply is checked after the research joins, so its numbers are fact-checked and a list from memory still gives way), and the researched rows' photos start the moment the research lands (reused by name when the list is built). Expected: about the research time plus the photo step (roughly 25-30 s instead of 39 s). Progress steps (frameup-brief.js): a brief that needs research (readAsk needsResearch) shows "Reading your brief / Checking the web for current facts / Writing it and finding photos / Checking the design" (at 0, 1.5, 16 s) and announces that it can take up to a minute; other briefs keep the usual steps. Cache key frameup-brief.js -> 20261129-geniq8. Tests: test-gen-iq 191 (4 new: one Ranked List not two, TD header from the research, an unnamed bare column dropped, clear headers kept; the "researched list in the writer prompt" assertion now checks the writer runs beside the research, intended), test-brief-design 174, eval 123/123, check-brief-design 0 failures (new: research steps shown, the usual steps come back), inline-syntax ok. Cost: unchanged (same calls, now in parallel).
- Slice 7 (AI-CORE on main 99f1e6d merged in; coordinator's live smoke: Azzi OK, Kelce quote OK, top 7 REGRESSED: "The live web check did not answer in time", rows from memory, $0.011). Cause: AI-CORE routing sends design-research to the search tier (Opus 5.5 + web search); inside the 24 s check Opus is skipped by the time-fit rule and Sonnet runs as the last model, close to its limit (live Sonnet research took ~20 s), so it timed out. Fixes: brief-design.js every model call goes through _ai-call.js aiCall (deps.aiText -> callAi: the feature's route + the FrameUp context pack + workspace, BRIEF_WRITER_TIER only the caller's model at the end of the chain; deps.aiLight -> aiCall with the read's own route, no pack); the web check -> callResearch: aiCall research pinned to the fast tier (Sonnet 5.5 + web search, RESEARCH_ROUTE_TIER), no context pack; a ranking's check (side by side with the writer) gets 40 s (webSideMs), others 24 s; research maxTokens 3000 -> 2000 (10 rows of JSON ~900 tokens). Writer budget 16 s -> 30 s so Opus fits its slice with Sonnet kept behind it (runChain); repair 10 s. es-generate.js: the writer (Gateway path) -> aiCall feature generate (reason = Opus 5.5, the route's 75 s, context pack, Haiku last); the photo pick -> aiCall generate-photo-pick (vision = Opus 5.5, 30 s; was Haiku 15 s); the web check -> aiCall research pinned to Sonnet + web search. _brief-intent.js RESEARCH_TIER is only the caller's model now. Latency model (in test-gen-iq, from _ai-gateway.js expectedMs): Sonnet + 3 searches ~21 s fits the ranking's 40 s with 10 s to spare; read + research + row photos fit the 54 s run; the brief writer's 30 s fits Opus (~16 s) with Sonnet (~11 s) behind it. Tests: test-gen-iq 200 (9 new, through the real aiCall and a mocked Gateway: research runs on Sonnet only with web search and returns the researched rows; the writer runs on Opus with the context pack first; the latency fits), test-brief-design 174, eval 123/123, es-generate flow/fast/direction/quality/real-quote, director-mode, classic-photos, creative, gen5-board, test-ai-call, test-frameup-context, test-ai-routing, vercel adapters, free-mode, guardrails, usage tracking, photo-verify, imagery pass; inline-syntax ok. Two cost assertions raised on purpose (test-es-generate-direction: a directed run < $0.15, was < $0.03; test-gen-iq Generate run < $0.15). Cost per run (flagged, per the owner's directive): brief writer Opus ~$0.03-0.05 a design (Sonnet was ~$0.02-0.03; the context pack is cached after the first call in 5 min); Generate writer Opus ~$0.05-0.10 a run (Haiku was ~$0.005); Generate photo pick Opus vision ~$0.03-0.05 (Haiku ~$0.003); research unchanged on Sonnet (~$0.08-0.15 when a brief needs it).
- Slice 8 (owner, live Azzi screenshot: "it is changing the copy, it shouldn't do that"; and test-es-guidelines red on main). New rule everywhere in Design from a brief and Generate: text the person wrote (headline, slide titles, bullets, quotes) is used word for word; only casing and line breaks change; the AI writes copy only where the brief gives none; fitting is the layout's job.
  - _brief-intent.js: `keepBullets` now puts the brief's bullets back as written whenever the card's rows differ in any way (reworded, shortened, dropped); `keepQuotes` (a trimmed quote is restored in full; a quote card that can't hold the whole quote is 'unfit' and left out); `keepHeadline` returns 'unfit' when a Cover can't hold the headline whole (4 pills of 20) or the card title passes 140 (never a shortened version); `keepUserText` runs all three. The bullet card and its rules fill use the bullets verbatim (fitRow is no longer used on user text). Prompt: rows and quotes copied word for word.
  - brief-design.js: keepUserText after every AI reply, repair, rules fill and carousel slide; a design that can't hold the words is left out with a note ("Your words are used exactly as written, so Cover Image was left out: it can't hold the full text"); more than 6 bullets -> a note. A second Cover/card carrying the same headline is skipped (not sent to a repair round).
  - es-generate.js: keepUserText in keepValid, headline on the first Cover only, quotes on every quote design; not for Bring it on-brand (its brief is written by the code from screenshots: `generate({ userText: false })`).
  - Bullet card renderer (index.html drawAsapTemplate1Post, intended export change for long rows only): a row that doesn't fit one line at the smallest size now wraps onto more lines (was cut with "…"); when the card would pass its room, the title and rows step down together (to 60%) so every word stays inside; rows that fit one line draw exactly as before (check-swipe-all-ig 306 checks pass). asap-template-data.js row limit 90 -> 200 (the 111-char bullet was being cut at 90); core limits title 10-140, rows 3-200. Cache keys: frameup-brief.js -> 20261129-geniq9; asap-template-data.js gets ?v=20261129-geniq9 (it had none). FrameUpEditorBridge exposes asapTemplate1LastFit for QA. Screenshot (.claude/shots/bullet-card-azzi.png): the owner's four bullets, word for word, wrapped onto two lines each, all inside the card.
  - test-es-guidelines (writer ran twice): real, caused by this lane, not a test artifact. Generate forced the brief's headline onto every Cover; the on-brand flow's code-written brief ("Slide 1: CAITLIN CLARK / …") parses as a carousel, so both Covers got slide 1's text, the second failed the repeat check, and a repair round re-ran the writer (double cost and latency in production for any headline brief with two Covers). Fixed by the first-Cover-only rule and userText: false for on-brand; the file passes.
  - Eval: new checks iq2.verbatim (every bullet card row is the brief's bullet, max 6, each within 200 chars: no overflow) 15/15 and iq2.quotes (quote cards carry a full brief quote, AI and rules runs) 17/17; 123/123 cases, no regressions. check-brief-design: the four full bullets are stored whole and the card reports no overflow with long rows wrapped. test-gen-iq 208 (8 new: the live reworded rows restored, a trimmed quote restored, a too-long quote / headline leaves its template out, e2e card + Cover verbatim), test-brief-design 174, test-es-guidelines, es-generate flow/fast/direction/quality/real-quote, director-mode, creative, gen5-board, test-ai-tools, test-ai-call, test-editor-assist, check-swipe-all-ig pass; inline-syntax ok. Cost: lower where a duplicate Cover used to trigger a repair round; otherwise unchanged.
- Cost per run (Design from a brief): the writer moves from Haiku 5.5 ($0.10/$0.50 per M) to Sonnet 5.5 ($2/$10 per M): about $0.001-0.003 -> about $0.02-0.03 per design (~2.5k input, ~1.5k output, cached system), a carousel brief about +$0.008, a repair or rewrite about $0.015 each. Flagged: roughly 10-20x the writer cost, per the owner's directive.
- Cost per run (other): unchanged for most briefs. A first name the brief and ES tags can't complete adds one light call (~$0.00002); ES tags are free. A carousel brief asks the same single AI call for the later slides (up to ~800 more output tokens on Haiku, ~+$0.004).

## 2026-11-28 — Suhail (Claude, GENERATE-IQ lane): Generate and Design from a brief read the ask, research the gaps, and check themselves (branch fix/gen-iq)
- Status: committed on fix/gen-iq (base origin/main 02bab76), not pushed. No migration, no env vars, AI caps unchanged. Cache key frameup-spec.js -> 20261129-geniq2 (index.html; after the swipe change 500caed, merged in). Status: slice 2 committed on fix/gen-iq, not pushed.
- Owner's report: "make a listicle of 7 people top 7 nfl players currently" in Design from a brief gave a Cover with an empty black photo, pills "NFL'S BEST / 7 RIGHT NOW" and a note "swap in the list once…".
- Root causes: (1) neither pipeline read the ask before picking a template; the rules shortlist did rank Ranked List first, but nothing held the AI to it. (2) Research searched the instruction words (ES query "listicle top"), found nothing, and the prompt rule "never invent; if a fact is missing pick a template that doesn't need it" made a Cover the safe answer, with the work pushed into the note. Nothing could look up a current top-N, this season's numbers or an exact quote. (3) No check before returning: wrong template, wrong row count, "swap in" text and an empty photo slot all shipped. (4) The photo subject came from the brief's capitalised words ("NFL"), so no verified photo, and with no team there was no team-graphic fallback either.
- New shared module `netlify/functions/_brief-intent.js` (used by es-generate.js and brief-design.js, `_test` exports): `readIntent` (code: format listicle / comparison / stats / quote / result / timeline / announcement, N, sport, position, subjects, team, timeframe and season, pasted lists) + `understand` (one light-tier model read only for unclear instructions); `lockTypes` (explicit asks lock the template family; Cover only for headline/announcement briefs); `researchGaps` (one web-grounded call, `aiWebResearch` tier search = Haiku 5.5 + web search, max 3 searches, $0.05 cap, cached 6 h per ask); `researchText` (facts into the prompt and the fact-check corpus, so the brand checker passes real numbers); `buildFromResearch` (Ranked List / Rankings Table, Head-to-Head, exact quote, pasted list); `checkDesigns` + `orderByIntent` (family, first design, N rows, placeholder / "swap in" text, empty photo slot, notes); `critic` (light tier, locked asks only); `rowPhotos` (a photo per list row from the ES pool, caption-evidence check only, stored cut-outs first).
- es-generate.js: prepare() reads the ask, locks the family, searches ES for the topic instead of the instruction words, runs the web check beside ES research and merges it; the writer prompt gets the ask block; after writing, the self-check drops off-family / placeholder / wrong-count designs and builds the design from research when nothing answers the ask; the critic gets one look (locked asks); Ranked List rows get photos; a photo template with no photo gets a team or topic photo, else gives way to a design without a slot. Reply adds `intent` (format, N, web research, rebuilt, dropped, critic) and designs carry `webSources`; meta.costUsd includes the web check.
- brief-design.js: same flow inside the 30 s limit (web check 12 s beside ES facts, fill 7 s, repair only with time left, critic + row photos in parallel, done by ~26.5 s); shortlist locked to the family; system rules: a Cover never answers a list, no placeholder or editor instructions; rules fill stays inside the family; free mode designs a pasted list as is and says plainly when a list needs the paused AI; notes never carry placeholder text. Reply adds `intent`.
- frameup-spec.js: Ranked List rows with `row.photo` (proxy URL or stored cut-out) are drawn into a square PNG data URL for the row's player slot (cut-outs keep transparency, photos crop to the face focus), waited for before the render.
- _asset-service.js findPhotos: a no-vision call gets its own cache entry, so caption-only row verdicts never stand in for vision-checked ones. _ai-gateway.js FEATURE_NAMES: `design-research` ("Web research for designs").
- Cost per run: before, a brief design ≈ $0.001 (one Haiku call) and Generate ≈ $0.01-0.05, both with no facts for a list brief. After, only briefs whose ask needs outside facts (a top-N, a comparison or stats without numbers, a quote not in the brief) add the web check: ≈ $0.02-0.03 (2-3 searches at $0.01 + ~10-20k Haiku tokens), capped at $0.05, $0 on a repeat within 6 h. Critic ≈ $0.00003 (gpt-oss-20b), intent read ≈ $0.00002 and only for unclear instructions; row photos $0 (no vision). Flagged: a topic/team photo fallback can run the shared vision check once per team (~$0.02, cached 7 days).
- Tests: new scripts/test-gen-iq.mjs (121 checks, all mocked): the owner's exact prompt (listicle of 7, real names in order, teams, 7 row photos asked without vision, no Cover, no placeholder, rebuilt when the writer repeats the old Cover + "swap in" note, kept when the writer gets it right, complete with a low-confidence note when the web check fails), top 5 QBs this season, Mahomes vs Allen (Head-to-Head built from this season's numbers), a quote from Kelce on retirement (exact words only), Chiefs 31-28 win (score card, no web call), an announcement (Cover leads), a pasted ranking (free mode, exact rows), an empty photo slot giving way, and Generate end to end for the owner's prompt. test-brief-design, test-es-generate-direction / -fast, test-generate-director-mode unchanged and passing.
- Round 2 (EVAL lane scoreboard, scripts/eval-generate.mjs mocked, 107 briefs): baseline on main 0/107 -> 107/107 cases pass every check; baseline.json refreshed. Per check, before -> after: gen.route 84 -> 107, gen.intent (new hook) -> 107/107, gen.research 32/40 -> 40/40, gen.deliver 99 -> 107, gen.placeholder 0 -> 107, gen.numbers 107 -> 107, gen.lazy 2/76 -> 76/76, gen.fallback 25 -> 107, brief.route 77 -> 107, brief.rules 38 -> 107, brief.deliver 73 -> 107, brief.placeholder 0 -> 107, brief.numbers 107 -> 107.
  - frameup-brief-core.js `readAsk` / `askTemplates` (shared by the brief box shortlist and both servers): rankings without "top N" ("seven rookies", "five best point guards", "rank the best stadiums", "5 of them", ladders, MVP race), pasted tables in every shape (pipes, tabs, web table, numbered lines, "1 X, 2 Y", "name 60, name 56 ... rank em", "Arsenal 30pts, ..."), quotes with speakers (two quotes -> Two-Person Quote; reported speech is not a quote), stat lines from labels, words and slang ("312 passing yards, 3 touchdowns", "38 and 15 with 9 dimes", ".331 AVG"), head-to-head from two stat runs, a score or record never from a date or "4-6 weeks", comma timelines; the topic words for research ("nfl players", "f1 race"). The shortlist leads with the ask's family and drops what the words don't hold. Cache key frameup-brief.js (loads the core) -> 20261129-geniq2 (index.html token only; frameup-brief.js itself untouched).
  - _brief-intent.js: readIntent built on readAsk; template families with a strict Generate list (no Cover for a list / quote / stats / score brief) and a lenient brief-box list; `buildFromBrief` (pasted table, both quotes, the quote, head-to-head, stat line, score) for the rules fallback and the rebuild; `subjectFrom` (the photo subject from research for nicknames and vague briefs).
  - es-generate.js: `_test.briefIntent(brief)` hook; the director's read held to the ask (kind / fits); ES search uses the topic words; a wrong-template reply gets ONE re-plan call naming the ask (the incident's "lazy Cover"); the rules fallback runs after it and is held to the ask; research-needed asks with no on-ask design return an honest note instead of a half answer; draft Covers drop "BREAKING:" labels, emoji and number-comma splits, with the name as an alt; a rules design's photo shows the run's subject.
  - _lint-spec.js: ".331 AVG" is one number (leading-dot decimals in the stat-pair check). brief-design.js: brief-built options first in rules mode, research/X-handle photo subject, honest 422 for research asks with nothing on-ask.
  - scripts/eval-generate.mjs (EVAL lane's file, 4 lines): mocked mode also stubs the brief server's new deps (`aiWebResearch` throws, `aiLight` says ok), so the mocked run never reaches the Gateway.
- Round 3 (BRIEF-UI + coordinator asks, merged origin/main 4ec5814): briefs kept to 2,000 characters (cleanBrief; the box allows 2,000); every brief option carries `confidence` (high: the brief's own facts / pasted list / confident web check; medium: ES coverage; low: a list nobody could check) and a longer `why` (prompt max 140, kept to 160). Punt gate on notes and whys: `PUNT_RE` / `isPunt` catches hand-backs like "swap in the list once the editors confirm the final order", "pending", "until the names are in"; a punting why is replaced with what the design does ("The ranking, in order"), punting notes are dropped (Generate and the brief box). A Cover may follow a quote / stats / score brief as a second option but never leads it (list briefs: no Cover unless asked); a direction the editor picked is written as chosen. The ask's own family is ordered first after the review pass. Critic only for asks that needed research. Cache key frameup-brief.js -> 20261129-geniq3 (after BRIEF-UI's briefui1; frameup-brief.css key kept at theirs).
  - Tests: eval 107/107 (no regressions; baseline refreshed); test-gen-iq 128, test-brief-design 174, test-es-generate-flow / -quality (assertions now find designs by template: a stats or quote brief leads with its own card, intended), test-es-generate, -fast, -direction, test-generate-director-mode, -run, -hero, -qa, -creative, -corpus, -examples, -trend-context, -variety, -classic-photos, test-gen-*, test-lint-spec, test-ai-free-mode, test-ai-guardrails, test-vercel-api-adapters, test-editor-assist, test-usage-tracking all pass; inline-syntax ok. Full run-suite and UI sweeps not re-run for this slice (coordinator: ship in slices).
- Unverified (needs a live check): real web research replies (JSON shape, sources, latency inside 12 s on the brief path), real row photos in the ES pool and how a non-cut-out photo looks in the Ranked List player slot, Generate's director/writer with the locked family on live models.

## 2026-11-29 — Suhail (Claude, PANEL lane): editor layout at 901–1023px, white swatch ring (branch fix/editor-panel-spacing, after 16c83f6)
- Status: committed on fix/editor-panel-spacing (on main 16c83f6; origin/main 5b299ec brief UI v2 merged in), not pushed. $0, no AI. Cache keys editor-polish.css / frameup-editor-ui.css -> 20261129-panel4 (index.html).
- 901–1023px was a dead zone: the desktop editor layout lived under `@media (min-width: 1024px)` and the sheet layout under 900px, while the app shell (sidebar) is desktop from 901. In between the page fell back to the old flow (page 1179px wide at 960, panel stacked under the canvas header). index.html: the editor's desktop block and its two nested dock blocks now start at 901px, the 1024-1199 dock tweaks at 901-1199, and the `max-width: 1023px` block (layers hidden, sheet dock) is now <= 900 (phones unchanged: they were inside both). editor-polish.css: the dock margin reset 1024 -> 901. Result at 920-1000: sidebar + 48px Layers rail + canvas column + 320px panel, brief strip above the canvas, brief panel over the settings column.
- Top bar at 901-1023 (frameup-editor-ui.css): 32px buttons 4px apart so the template chip keeps its name ("Cover Image" was cut to "Cov" at 920); long names end in an ellipsis (full name in the tooltip).
- White "Pill & text" swatch: the fill (.swatch-inner) painted over the button's hairline, so white vanished on the white panel (and navy / black on the dark one). Ring overlay (::after above the fill): light panel #8A919E on light swatches (3.3:1 on white), faint line on others; dark panel 45% white on every swatch (3.4:1 around black).
- Guard (check-panel-spacing): widths 1440 / 1280 / 1024 / 1000 / 960 / 920 / 768 / 390; new checks: editor top bar (no button outside it or under the panel, template name never a bare cut or a stub), swatch ring (a swatch within 1.5:1 of the panel must have a 3:1 ring; fails on 16c83f6 for the white swatch, 1.29:1), and the brief panel open on the first template of each editor at every width (inside the viewport, off the canvas column on desktop, nothing cut sideways, no sideways scroll).
- Seen, not fixed (BRIEF-UI lane): none at these widths after the merge.

## 2026-11-28 — Suhail (Claude, BRIEF-UI lane): Design from a brief, UI v2: docked panel, no canvas cover, long briefs (branch fix/brief-ui)
- Status: committed on fix/brief-ui (off origin/main 02bab76; origin/main 16c83f6 merged in: swipe 500caed + panel spacing + gen eval), not pushed. Cache keys frameup-brief.js / .css -> 20261128-briefui1 (index.html only). No server, core or apply changes; no AI cost change.
- Owner: "if someone puts a very long brief this will break … think modern." Fixed: the brief collapsed to one truncated line, the template note was clamped, 32 px thumbnails, four unlabelled icon buttons, and the card floated over the canvas column (the canvas dropped ~200 px and shrank when results showed).
- New layout (frameup-brief.js UI layer + frameup-brief.css rewritten; run / openOption / learning / undo logic unchanged):
  - **Strip**: one 48 px row at the top of the canvas column, the same height in every state (idle "Describe what you need…" + blue Design; Designing… spinner; Ready: template + "Option 1 of 3"; error). It opens / hides the panel (aria-expanded, aria-controls). Measured: canvas top/height identical across idle / panel open / working / ready / error at 1440 and 1024.
  - **Panel** (`.fu-brief-dock`, appended to body): desktop sits over the editor's right settings column under its Export row (never over the canvas; close it to fine-tune); <= 900 px (the editor's sheet breakpoint) it is a bottom sheet above the tab bar, content max 672 px wide, and the strip + canvas are moved/scaled to fit above it (same method as the editor's own sheets; reset on close).
  - **Composer**: labelled textarea, grows from 3 lines to min(320px, 36vh) (24vh in the sheet) then scrolls; 2,000-char limit with a live counter (warns near the end); Photo button, paste / drop; Enter designs, Shift+Enter new line; sticky Design button in the sheet.
  - **Your brief** after submit: full text (pre-wrap), 4-line preview (2 in the sheet) with Show all / Show less, character count, Edit brief -> composer refilled and focused, "Design again" + Cancel.
  - **States**: designing = 4-step checklist (aria-current step) + Cancel + skeleton option tiles of the final size; error = callout (role=alert) with Try again + Edit brief; ready = "Ready" badge, template name and its note in full, notes list.
  - **Options**: large previews (3 across, ~100-140 px wide, canvas aspect; one per row with 160 px thumbs for wide canvases like YouTube); previews drawn at 360 px; radio group with arrow keys.
  - **Actions**: always text-labelled 2-column buttons (Try another, Rewrite menu, Swap photo, Export / Copy HTML, Restore) with tooltips.
  - Keyboard: Escape closes the panel (or cancels an edit) and returns focus to the strip; visible 2 px ES-blue focus rings; 44 px targets on touch. ES style: 8 px control radius, 12 px sheet, ES blue fill, no glows; light + dark tokens.
- Flag unchanged: ?brief=off / localStorage frameup.brief.v1=off adds nothing. window.FrameUpBrief gains open() / close().
- For GENERATE-IQ (not changed here): netlify/functions/brief-design.js `cleanBrief` still cuts the brief at 1,500 chars; the UI now accepts 2,000, so raise it to 2,000 for long briefs to reach the AI in full. Nice-to-have fields: an optional `confidence` per option and a longer `why` (the panel now shows it in full).
- Tests: scripts/check-brief-design.mjs updated for the new structure (scan covers strip + panel, accepts <label>) and extended: strip 48 px in every state, panel never overlaps the canvas, canvas does not move (panel open / working / ready / 2,000-char brief), steps + sent brief while working, labelled actions, strip reopen + Escape focus return, composer grows then scrolls, counter, whole brief sent, Show all, Edit brief / Cancel / Design again. 0 failures, 0 UI issues, 0 off-grid.
- run-suite (before the merge, 3 suites sharing the machine): 169 files; failures = the 3 accepted + test-video-ads-clip-sources (passes alone) + check-brief-design (hung 16 min under load, killed; passes alone in 73-104 s). After merging origin/main: check-brief-design 0/0/0/0, test-brief-design 174 passed, inline-syntax ok.
- Screenshots (before / after, 1440 / 1024 / 768 / 390, light + dark: idle, panel open, short + 2,000-char typing, generating, result, expanded, panel closed, error): scratchpad brief-ui/before and brief-ui/after.
- Needs at release: a tours/updates.json note on the day it goes live.


## 2026-11-29 — Suhail (Claude, PANEL lane): editor right panel, one spacing system + a geometry guard (branch fix/editor-panel-spacing)
- Status: committed on fix/editor-panel-spacing (off origin/main 02bab76; origin/main 500caed swipe change merged in, both log entries kept), not pushed. $0, no AI, no env vars. Canvas, renderers and exports untouched (panel / dock / toast CSS only). Cache key editor-polish.css -> 20261128-panel3 (index.html).
- Owner report: the open "Content" header was a grey rounded block while the "Text placement" content under it was flush; insets did not match; slider readouts looked cut; open / closed headers differed. Root cause: an old studio-inspector.css rule gave every section header `margin: 0 -8px; padding: 0 8px` and a grey hover fill, so the header sat 8px left of the content, its fill was cut 2px by the section's clip, and its chevron ended 16px short of the content's right edge (seen on every section, every width; the grey block is the hover state right after a click).
- Fix (editor-polish.css, one "Panel sections v3" block, tokens on the panel): --panel-gutter 16, --panel-head-h 48, --panel-head-gap 12, --panel-body-top 4, --panel-body-bottom 24, --panel-field-gap 16, --panel-label-gap 8, --panel-sheet-max 640. Headers flush with the content on both sides, one style open / closed / hovered (hover darkens ink, no fill), focus ring outside. Label-to-control gaps were 4 / 6 / 8 / 10 / 12 / 16 / 24px across templates: now 8px everywhere (wrapping labels via their own grid gap; stand-alone labels via margin; desktop grid-item labels pull up against the 16px row gap). Field groups 16px apart (Sport / Team were 12). Slider rows: label shrinks and wraps, the readout never wraps or gets pushed (tabular numbers).
- Leftovers fixed: YouTube Layout "Two players + background" took 3 lines at 1024 (2 at 1440): segmented options wrap to at most two balanced lines, 12px on 901-1279. Tablet sheets (601-900): fields in a centred 640px column, sheet head aligned to it. Slide pager at 768 started at the canvas' left edge and ran 137px off screen: centred, max min(480px, 100vw - 32px) on <=900. Toasts ("Restored your work") sat bottom right over the panel: desktop moves them left of the inspector (--fu-inspector-w), an open sheet moves them under the top bar.
- Guard: new scripts/check-panel-spacing.mjs (in the release suite via run-suite.sh). Every Social / YouTube / Newsletter template, light and dark, 1440 / 1280 / 1024 / 768 / 390; fills sample text (so Text placement exists) and drives every slider to its minimum (widest readout); desktop opens every accordion, tablet / phone opens every sheet (and the canvas with no sheet). Fails on: clipped controls / text (by a clipping or scrolling ancestor, a hidden-overflow ancestor, or the viewport; text cut inside its box), sideways overflow (page, panel, any panel scroller, the canvas dock), header vs content inset or right edge mismatch and sections on different grids, more than one header style (closed / open / real mouse hover), label-to-control gap != --panel-label-gap, segmented option on 3+ lines, a toast covering the panel / sheet. Narrow with PANEL_ONLY=1024:dark:youtube[:template], screenshots with PANEL_SHOTS=/dir. Headless Chrome stalled tabs under heavy load during this session; the guard times out each CDP call (30s), accepts stray dialogs, and retries a stuck state once in a fresh tab.
- Before (origin/main, earlier guard version): 1226 problems across 1014 states (-8px header bleed / chevron 16px short on every section, header cut 2px by its section). The final guard on main also adds the hover fill, the dock off-screen at 768, label gaps 4-24px, the 3-line YouTube option and the toast over the panel. After: 1170 states, 0 problems.
- Tests: check-panel-spacing 1170 states / 0 problems (378s); check-editor-ui 664 states / 0 problems, off-grid 59 -> 58; check-panel-hygiene 78 states clean. run-suite (before the merge): 170 files, only the 3 accepted failures plus check-ux-audit editor-load-shift under load average ~27 (20/20 alone). After the merge: check-panel-spacing 1170 / 0, check-editor-ui 664 / 0, check-ux-audit 20/20, check-swipe-all-ig 306 passed, inline-syntax ok. Screenshots (before / after, 1440-390, light + dark; Social cover, YouTube Two players, Newsletter widgets + Weekend Winners; per section, page and hover): scratchpad panel-fix/before and /after.
- Seen, not fixed (outside the brief widths / other lanes): at 960px (901-1000) the editor layout itself breaks (page 1179px wide, panel under the canvas header, Social/YouTube/Newsletter); the white swatch in "Pill & text" has no visible ring on a white panel.

## 2026-11-29 — Suhail (Claude, SWIPE lane): swipe button on every Instagram template, carousel defaults (branch fix/swipe-all-ig)
- Status: committed on fix/swipe-all-ig (off origin/main 02bab76), not pushed. $0, no AI, no env vars, no migration.
- Before: only Cover, Quote, Long Quote, Rankings Table, Tweet and Multiple Tweets offered the swipe button; Two-Person Quote, Player Stats, Head-to-Head Stats, Player Stat Line, Team Record / Score, Ranked List and Timeline had `supportsSwipe: false` (the control was hidden). Of those that had it, Rankings Table and both Tweet templates kept the ES mark top-right with the button on (against SM-02).
- Now every Instagram template draws the shared button (200x56, 50px in, bottom-right) and moves its ES mark top-left. Layout changes only while the button is on: Player Stats panel drops 24px below the mark, its headline lifts clear; Head-to-Head top name + stats move right of the mark; Ranked List rows end above the button; Timeline card ends above it; Two-Person Quote closing mark steps left of it; Rankings Table / Ranked List titles move right of the mark; Cover pills and Quote strips that reach the button's column stay above it (also a dragged block). Templates with no ES mark (Two-Person Quote, Team Record wordmark) keep none. YouTube / Newsletter / Reels never draw it.
- Logic: `state.swipeMode` 'auto' | 'manual' per slide. Auto = carousel default (on for every filled slide but the last, off on a single post; "filled" = the slides Export all downloads). The toggle sets manual, or back to auto when it matches the default. Template switches keep the slide's swipe (no longer per template context). Rankings Table no longer forces it on (single posts default off now: intended). Work saved before this opens as saved (no swipeMode in the save -> manual). Size pack: story / X / YouTube drawn without the button (fitted/cropped templates too). AI: FrameUpSpec.apply leaves designs on auto (follows the carousel); exportSet marks every design but the last; `spec.swipe` true/false is honoured.
- Files: index.html (helpers by drawSwipeButton, renderers, toggle, CSS hides removed), frameup-spec.js, frameup-size-pack.js, frameup-autosave.js + frameup-designs.js (one restore line each). No edits to frameup-editor-ui.js/.css, editor-polish.css, brief or generate files.
- Tests: new scripts/check-swipe-all-ig.mjs (13 templates x plain / photo + long copy x off/on: button position, ES mark corner, bounding-box overlap of every drawn text/image/box against the button, mark and wordmark, export pixels; carousel defaults, manual override, toggle back to auto, template switch, Export all per slide, legacy restore, size pack, YouTube/Newsletter, Generate apply + set). test-listicle-type2-ui / test-listicle-rank-pill updated (Type 2 now draws the button; logo call takes an align arg).
- Exports with the button off: compared origin/main vs branch (same harness, fixed pill layout, 13 templates x 2 contents): 25/26 identical; Player Stats plain differs in 1 pixel by 1 level, while origin/main differs from itself by 13-60 pixels between runs on that template (rasteriser noise). Exports with the button on change by design.
- Not done / flagged: Generate's composed ("creative") designs have their own swipe input (frameup-compose.js) and never open in the editor, so they are unchanged. Payload-only templates count as "filled" only with text lines or a photo (same rule as Export all). No release note added (date it when it ships).

## 2026-11-28 — Suhail (Claude, Generate EVAL lane): Generate / Design-from-a-brief eval suite, mocked grader, baseline (branch fix/gen-eval)
- Status: committed on fix/gen-eval (off origin/main 02bab76), not pushed. $0: no pipeline file changed, no AI, no env vars.
- Why: owner typed "make a listicle of 7 people top 7 nfl players currently" and got a Cover with an empty black background (wrong template, no research, no photo). This lane is the safety net; the GENERATE-IQ lane fixes the pipeline.
- **Suite** `scripts/fixtures/generate-eval/prompts.json`: 107 briefs (32 ranking, 17 cover, 11 quote, 6 two-person quote, 12 player stats, 7 head-to-head, 7 team record, 2 timeline, 2 X posts, 5 multi-intent, 6 vague; NFL/NBA/WNBA/CFB/MLB/golf/tennis/soccer/F1), typos, lower case, slang, pasted tables, number traps (4-6 weeks, dates). Each: allowed templates (best first), row count, research needed, must-nots (placeholder, empty image, unsourced number), facts (research stand-ins, not claims).
- **Grader** `scripts/eval-generate.mjs` (replaces the old live-only runner; `npm run eval:generate` is now mocked). Mocked (default, ~1 s, deterministic, all network blocked): real es-generate handler + brief-design `design()` with the writer, ES WP research, asset photos and auth stubbed. Checks per case: gen.route (readBrief kind/fits), gen.research (query names the topic, facts reach the writer prompt), gen.deliver (a correct reply survives: template first, rows, photo), gen.placeholder, gen.numbers, gen.lazy (a Cover reply to a non-Cover brief is caught), gen.fallback (AI down), brief.route (shortlist), brief.rules (free mode), brief.deliver / .placeholder / .numbers. Optional gen.intent runs once es-generate exports `_test.briefIntent(brief, found) -> { template, templates?, count, needsResearch, subject? }`. Live (`--live`): local dev server only, prints the estimate (~$0.08/Generate, $0.02/brief), sends nothing without `--yes`, `--max` default 10, hard cap 40; `--legacy` runs the old 12-brief bank.
- **Baseline (current main)**: 0/107 cases pass every check; 19/107 ignoring the missing placeholder gate. By check: route 84/107, research 32/40, deliver 99/107, placeholder 0/107, numbers 107/107, lazy 2/76, fallback 25/107; brief route 77/107, rules 38/107, deliver 73/107, placeholder 0/107, numbers 107/107. Saved in `scripts/fixtures/generate-eval/baseline.json`.
- Top causes: no placeholder gate anywhere ("Swap In Player" / "TBD" ship); nothing checks the reply against the brief's intent (a Cover reply to a ranking brief ships, 74/76); rules fallback (AI down / free mode) leads with a photo-less Cover for rankings, quotes, stats, records (the incident reproduces in brief free mode); research query drops the topic for lower-case briefs ("listicle top", "best players", "give five"); readBrief/shortlist miss rankings without "top N" ("seven rookies", "five best point guards", "best 5 … listicle"), pasted tables (shortlist), quote/stats asks needing research, slang stat lines; head-to-head never fits (readStatsFrom dedupes labels so stats >= 8 is impossible); lint stat-mismatch drops ".331 AVG"; subject not taken from research (vague briefs, nicknames) -> empty photo.
- **Wiring**: `scripts/check-generate-eval.mjs` runs in run-suite (non-blocking: exits 1 only if the suite is malformed, the grader crashes or the mocked run touched the network). Blocking: `EVAL_GENERATE_BLOCKING=1` (no regressions vs baseline.json) and/or `EVAL_GENERATE_MIN_PASS=0.8`. After a fix: `node scripts/eval-generate.mjs --write-baseline`.
- Tests: check-generate-eval passes (and fails on a simulated regression in blocking mode); live mode exercised against a fake local server; run-suite and inline-syntax: see the commit.
## 2026-11-28 — Suhail (Claude, Reels v5 CLIPS lane): why live reels had no clips, and the fix (branch fix/reels5-clips)
- Status: committed on fix/reels5-clips (off origin/main 228fecb), not pushed. No env vars, no migration, AI caps unchanged.
- Owner report (live): "I don't see any clip, all are static." Root causes, end to end:
  1. **No sport, no search.** scene-media only searches clips for NFL / CFB / MLB, and the plan's sport came from the brief reader, which finds a sport only through a full team or city name. A script about "George Kittle ... the 49ers" (or "touchdowns", "tight end") came back sport '' -> every clip scene failed with `no-sport` -> photos only. New `netlify/functions/_reel-sport.js` (code, $0): full team names first, then nicknames ("49ers", "Red Sox"; shared ones like Giants only with sport words), then sport words. Used by `readV4` (director, both AI and code plans) and by scene-media when a plan has no sport (page-built / older plans). A plan that names a non-clip sport (golf) stays no-sport.
  2. **Bad subjects.** The code plan took "Then Dak Prescott" as the player (sentence-start words were kept) and typed team names as players; the search and the caption gate never matched. `properName` skips lead words; a team name is a team subject; the team comes from a nickname when the brief reader found none.
  3. **Team clips always refused.** The ladder's last rung (team) finds team game clips, but the judge rated them only against the player (5-6/10) and the gate (7) refused every one. scene-media now adds each person's team as its own judge subject; `gatedPicks` lets a person's scene take a clip that passes the gate for the team (gate `team`, ranked under any clip of the person, labelled with the team name, not the player). Confirmed team clips go into the confirmed library under the team key (free next time).
  4. **"Find clips" did nothing new.** `mediaFor` dropped `opts.broaden`, and the server ignored `broaden` anyway. Now forwarded; scene-media with broaden runs every rung (no early stop), looks back 21 days, and allows one more live search (3 instead of 2, only on that click).
  5. **No proxy on the page.** The page's own clip loader (`loadClip`, used for judging and playing) fetched directly only; a CDN without CORS meant load-failed. It now goes through `ReelSourcing.fetchClip` (direct, then the same-origin clip-proxy). video.twimg.com itself answers CORS (checked read-only).
  6. **Stills barely moved.** The v4 engine pushed a photo 6% over the whole time it was on screen (a chapter), so a held photo looked static. It now pushes per beat (8%, the VISUALS lane's scale), in then out (continuous at each beat edge, inOut).
  7. **Empty lower frame under a clip (VISUALS lane report).** The code plan left most clip beats with no module (131 of 174 beats over the 11 fixture scripts). Now each such beat gets a module from its own words when they hold one (`extraModuleFor`: "21-point lead" / "59-yard field goal" -> a stat tile, "went 15 and 1" -> a record tile, "the play call or the players?" -> a two-row checklist, a 3-5 item comma list -> a checklist; never a figure its chapter headline already shows, numbers only from the script); otherwise the beat is marked `captionLed` and the engine's new `caption` layout keeps the same window and centres the caption in the lower frame (reel-es4.js: LAYOUTS.caption, chooseLayout, normalize passes captionLed). Also fixed: checklist rows got a rank of 1 when none was given.
- Leftovers done: `mediaFor` forwards `opts.broaden`; `gatedPicks` treats wants `cutout` like photo. scene-media returns `sport` and `broad`; its log line has `sport`, `planSport`, `broad`. A reel with no clip sport gets a plain note ("names no NFL, college football or MLB team or player…") beside Needs clips / Find clips.
- Files: netlify/functions/_reel-sport.js (new), _reel-director4.js, _reel-sourcing.js, reel-clips.js, reel-sourcing.js; small fixes in other lanes' files: reel-maker.js (loadClip via ReelSourcing.fetchClip; a team clip sets the window label to the team), reel-es4.js (photo push per beat, in/out alternating, on the VISUALS lane's ambient clock and its AMBIENT.photo 1.08 after merging d331bf0), reel-maker.html (cache keys -> 20261128-rv5clips for reel-clips / reel-sourcing; reel-maker.js -> 20261128-rv5clips2 after merging bae8083; reel-es4.js -> 20261128-rv5clips3 after merging d331bf0).
- Cost per reel: caps unchanged (live clip search <= 2 x $0.06, judge <= $0.03, photo vision <= $0.03; max ~$0.18). Reels whose sport was missed spent ~$0-0.03 on media before (photos only) and now use the same caps as any NFL reel. Judging the team as a subject adds a few tokens (< $0.001). "Find clips" (person's click) can add one $0.06 live search. No model change: the judge stays Gemini 3.8 Flash (Haiku fallback) on the Gateway.
- Tests: new scripts/test-reels5-clips.mjs (9, incl. no empty lower frame + caption layout; sport/team inference, subjects, Dallas + Kittle briefs -> >=1 clip request, team-gated clips, every beat moves, server and browser mocked; broaden forwarded and honoured; NBA -> needs clips with the reason, beats still move; proxy loader). Fails on 228fecb (7 of 8). test-reel-sourcing / -v4 / director-v4 / v4 pass.
- Needs a live check: real clip rates on live (the X API / web search results, the judge's team scores). Vercel logs: `reels-sourcing {...}` per reel shows sport, rungs, failures.
## 2026-11-28 — Suhail (Claude, Reels v5 VISUALS lane): much better reel visuals inside ES rules (branch fix/reels5-visuals)
- Status: committed on fix/reels5-visuals (off origin/main 228fecb), not pushed. $0 per reel (no AI: every texture is procedural).
- Files: `reel-es4.js` (engine), `scripts/test-reel-v4.mjs` (+2 tests), `reel-maker.html` (reel-es4.js cache key only). Merged origin/main (UI polish bae8083) into the branch, both sides kept.
- Matched transitions: an ambient clock (real time minus the wipes) drives the camera drift, Ken Burns, clip playback and idle module motion, so everything holds under the slab: the wipe's first half shows the outgoing frame as it was, the second half reveals exactly the next chapter's first frame (revealed-vs-end pixel diff 0.04-0.53 -> 0.04 on every wipe).
- Never frozen: zones drift at different depths (media 1.5x, data 1x), Ken Burns 8% on photos / 4% on clips, a blue run bar on playing clips, filled dot-grid dots breathe in a wave, a light sweep crosses bars / stat-card tone bars / close buttons, the caption line lifts slowly while it holds. Barely-moving frames on 4 brief reels: 4.5-8.5% -> 0-1.1%.
- Look: paper with a soft light falloff and a printed dot grid (Clean) / graph paper (Scrapbook); cards with two shadows (ambient + contact) and a hairline, square corners; stat / reveal / compare cards get a tone bar, the leading scoreboard row a blue stripe; bars sit on a track; the number line gets minor ticks and a run that draws to the mark; the line chart gets guides and a tinted area; a timeline rail; slimmer clip frame with an inner shade; cut-outs on a halftone ES-blue slab (Scrapbook: a clean 12-way white sticker edge); stamps slam in (1.5x -> 1, spring) with worn rubber-stamp ink; two-tone slab (lit leading edge, shaded trailing edge, both ES-blue tints); poll close with hard-shadow buttons, an OR chip and a bigger comment bubble.
- Scrapbook skin: each headline line on its own torn paper strip, torn module panels, ruled quote card with a margin, translucent torn-end tape, paper clip on clip windows, lifted hard shadows, chalkboard ledge.
- Long headlines: a third line at h2 (was dropping to 64 px in two lines); the zones below make room (16:9 window shrinks in the 'both' layout, the data zone keeps its place). A module alone sits under the headline with the caption under it.
- Export: MP4 still encodes (Mediabunny, 4 s across a Dallas wipe: 1.19 MB -> 1.69 MB, +42%, from the extra real motion; grain and a drifting ground were tried and dropped: +18% / +9% more bytes for little visible gain).
- Tests: test-reel-v4 21/21 (new: ambient clock holds under every wipe incl. clips; three-line headline + zones), check-reels4-brand 0 failures, check-reels4-motion 0 failures; run-suite: only the 3 accepted failures plus test-cloud-drafts (flaky under load, passes alone); inline-syntax ok.
- Not verified: real footage (all sheets use the SVG stand-ins); the live preview in reel-maker.html in a browser (engine-only change, same draw API).

## 2026-11-28 — Suhail (Claude, UI lane): Reels Studio UI polish pass, Create / Review / Export at 1440-390, light and dark (branch fix/reels5-ui)
- Status: committed on fix/reels5-ui (off origin/main 228fecb), not pushed. Cache keys reel-maker.css / reel-maker.js / reel-storyboard.js -> 20261128-rv5ui.
- Swept every check-reels-ui state (210: Create, trends states, need an idea, making, Review incl. swap / edit / folds / critic fail / needs clips / static, Export incl. paid / needs clips / done) at 1440 / 1024 / 768 / 390 in light and dark, full-page, before and after.
- Fixed: toasts were fixed to where the transport was when they fired, so after the making -> Review hand-off or a scroll they sat over the middle of the frame or the timeline; they now sit over the frame's empty top band (ES safe band), anchored to the page, placed again after layout and on resize (phones unchanged: under the top bar). The hook chapter in the timeline read "1" beside "1 · THE RUN"; it now reads "Hook" (unmarked chapters after it count from 1). "10 scenes" vs "Scene 1 / 9": the count now comes from the plan's scenes. Timeline's left fade clipped the first card's selection ring and label: right-side fade only. Inspector: a module's own fields sit under "Module · <name>" (the second "Tag" no longer reads as a duplicate of the scene tag; "Rows" is a small group heading). Two "Ask AI" sections on Review: the reel-wide one is now "Ask AI about the whole reel". Create: the script card's blue haze at rest is a hairline + soft shadow (house AI rim on focus kept); style card blurbs were cut with an ellipsis at every width: shown in full with a fixed line count per width, four columns down to 601 px (768 had two giant cards), reserved grid height re-derived and exact at 1440/1180/1024/900/768/600/560/480/390/360; story row fades at the right edge; "Continue a reel" titles wrap to two lines instead of an ellipsis; per-scene Ask placeholder shortened (it was cut at 390).
- Files: reel-maker.css (one appended "Reels v5 UI polish" block), reel-maker.js (placeToasts, scene count), reel-maker.html (whole-reel Ask AI heading, keys), reel-storyboard.js (Review UI: hook marker, module heading, placeholder). No engine (reel-es*/render/lint) or sourcing/server files touched; no DOM ids or data hooks renamed.
- Not changed (house style, flagged): the primary button renders white with the animated rim (es-ui), not a filled blue.
- Tests: check-reels-ui 210 states, 0 problems, 0 behaviour failures (off-grid notes 1672 -> 1641); check-reels-config-guard style reserve exact; test-reels-story-ui 19/19, test-reel-storyboard 12/12, check-reels-script-safe pass; run-suite 168 files, only the 3 accepted failures; inline-syntax ok.

## 2026-11-28 — Suhail (Claude, Agent UI): Reels flaky re-take check: the recorder meter, not a lost voiceover (branch fix/reels-retake)
- Status: committed on fix/reels-retake (off origin/main 5d14560), not pushed.
- Finding: not a page race. With traps on state.plan / state.voiceOwn, every failing run had NO voiceover before the re-take step began, and nothing changed either during it. The step above ("record: … meter") had failed first: Chrome's fake microphone beeps once a second, and the meter's value was the instantaneous peak sampled every 400 ms, so it sometimes read 0 in a gap, the step stopped before "Use the take", and the re-take step inherited no voiceover. Cancel never touches the voiceover (it only stops the stream and returns to idle).
- Page (reel-voice-input.js): the level meter holds its peak (the bar falls back slowly) and its value (aria-valuenow) is the loudest moment of the last 1.5 s, so a pause between words no longer reads as "no input". Cache key 20261128-retake.
- Test (scripts/check-reels-inputs-ui.mjs): the re-take step puts a voiceover on first when there is none (waits on active(), not on the order of the steps).
- Tests: check-reels-inputs-ui 5/5 runs, 29/29 each; check-reels-ui 114 states, 0 problems, 0 behaviour failures.
## 2026-11-28 — Suhail (Claude, brief lane): Design from a brief, UX P1 fixes (branch feature/brief-to-design)
- Status: committed on feature/brief-to-design (origin/main 5d14560 merged), not pushed. Cache keys frameup-brief.js / .css -> 20261128-brief4.
- P1 #1 (raw 500 text, no fallback): the page never shows server error text; it maps every failure to a plain message (limits, switched off and "nothing to design" keep their own words). On a 5xx, a network failure or a time out the page designs from the brief's own words (core `localOptions`: Cover / Quote / Timeline; Headline Photo FI / Tag FI / Archive FI / section header; YouTube One image) with one "Filled without AI" note; only when nothing can be filled does a single friendly error show (no duplicate live-region copy). The server also turns any unexpected failure in a design request into a rules design (200, engine rules, same note) instead of a 500. `leadLines` keeps whole words and never ends a cut line on a joining word.
- P1 #2 (canvas pushed down ~60px on load): the box now mounts synchronously when frameup-brief.js runs (after the editor markup and its router), before the core loads, so it is in the first layout.
- Regression checks: check-brief-design (raw 500 -> design + one note + no raw text anywhere; nothing to fill -> one friendly message; blocked network -> filled without AI; switched off -> its own message; 429; canvas layout shift with the box = 0 px, same as flag off; mutation-checked: the old deferred mount gives 60 px and fails); test-brief-design (localOptions, leadLines, server crash -> rules design with no internal text).
## 2026-11-29 — Suhail (Claude, UX audit lane): UX audit slice 3 (branch qa/ux-audit-2)
- Status: committed on qa/ux-audit-2 (base origin/main 5d14560 = live), not pushed. $0, no AI, no env vars, no migration, no Fourthwall writes.
- Merch (merch.js / merch.html only): a draft of the line, link, step, designs, picked design, plan and trend lives in this tab's sessionStorage per signed-in user id (`frameup.merch.draft.v1:<id>`, capped ~1.5 MB, a day max), restored after a reload / Back (a fresh visit starts clean) with a "Restored your line and designs" note + Start over; cleared on product create and Start over; beforeunload asks while designs exist and are not in the shop (only after a real gesture; quiet in sample-data mode unless html[data-mx-leave-warn]). "Tick the rights box" shows only after a Create attempt (the button stays pressable for that case, focuses the box, sends nothing).
- Reel Captions (reels.js / reels.css): ruler ticks counted (float sums made "0:01 0:01"), sub-second labels keep their digits, no label under the end label, first label clear of the playhead; after an upload with no captions the rail says what to do next and the button reads Change Clip.
- Settings: AI usage uses the sidebar's fallback to /api/ai-status userSpentUsd when the DB has no row (was $0.00 beside $3.42; a real mismatch, not only the stub); Merch Designs listed. ai-page tours.js key aligned (20261127-rv4ui).
- Tests: check-ux-audit +3 (merch-draft-restore, reels-ruler-and-rail, settings-usage-and-keys; each fails on 5d14560); check-merch-ui rights step updated (intended). run-suite: 168 files; failures beyond the 3 accepted: check-reels-inputs-ui (Reels Studio, passes alone: load flake) and check-custom-logos "focus back on Rename" (flaky on e3d939b and 5d14560 too: pre-existing, not this branch).
- Cache keys: merch.js, reels.js, reels.css -> 20261129-ux3.
- Left (owner call): Settings delete-account.

## 2026-11-28 — Suhail (Claude, UX audit lane): UX debug sweep, slice 2 (branch qa/ux-audit-2)
- Status: committed on qa/ux-audit-2 (base origin/main e3d939b; merged fa7271a and c7b6a70: brief R2/R3 + Reels v4), not pushed. run-suite after the c7b6a70 merge: 168 files, only the 3 accepted failures; check-editor-ui 0 problems, off-grid 59 (baseline 103); check-ux-audit 17/17. $0, no AI, no env vars, no migration, no Fourthwall writes (Merch walked in its local demo mode).
- Owner decisions done: R4 (dashboard hides Design Requests while FEATURES.requests is false: Open requests KPI, Board / Requests tabs, request queue rows, request insights and request activity; #board falls back to Overview; all back when requests are on) and R5 (Generate live-trend cards fill the brief and ask "Generate designs for this trend? Uses AI budget"; nothing is sent until confirm; Cancel / Esc return focus to the card).
- Coordinator P1: Undo / Redo across a Newsletter asset switch now syncs activeNewsletterAsset, canvas size, brand list and asset picker (index.html syncNewsletterAssetAfterHistory; no history step; frameup-brief.js untouched).
- Fixed: R3b Newsletter "Exp…" at 1024; R3 editor load shift ~0.25-0.4 -> ~0.01-0.09 median (no canvas size animation until first input, fit in rAF, Layers column + rail default at activation, inspector installs at DOM ready, es-editor before paint); R6 Generate friendlyError; R7 Home one "nothing trending" card; Home How-it-works copy while requests paused; editor top bar (template chip refits on resize, Help 36px, save dot under 1280); guidelines kicker dark contrast; Home hero on phones (dots under the slide, dark plate in the gutter); login "session expired" neutral notice; Generate empty live-trend line; dashboard "0 online" without the green dot; tour card hidden while a modal is open; Video Ads (Frame before a clip, rail headings, Mute 44px, Move text on phones); Reel Captions (one Upload Clip on desktop, labelled swatches, badge contrast).
- Tests: scripts/check-ux-audit.mjs +10 flows (each fails on e3d939b); check-generate-ui hand-off and check-auth-errors-ui #board/#list updated for R5 / R4 (intended).
- Cache keys -> 20261128-ux2 on every page incl. ai-page/*.html, EXCEPT reel-maker.html (Reels v4 lane: bump app-shell.js, es-ui.css, frameup-tour.css, tours/tour-launcher.js there at integration).
- Reported, not fixed: brief box shows raw server errors and gives no rules fallback on a 500, and mounting it shifts the Social canvas ~60px (brief lane); Merch loses the line and designs on reload mid-flow (no draft, no leave warning); Settings has no delete-account section (ESAuth.deleteAccount has no caller); Reel Captions ruler labels repeat / clip ("0:01 0:01", ":00"); ai-page pages load tours.js 20261125-reels2 vs 20261128-reels3 elsewhere.
## 2026-11-27 — Suhail (Claude, Reels v4 QA lane): reference reels as fixtures, v4 brand + motion checks, v4 UI tests (branch feature/reels4-qa)
- **Fixtures:** `scripts/fixtures/reels4/reference-plans.json` (the 6 reference reels as plan v4: script, chapters, markers, beats, VO, media kinds/subjects, modules, stamps, tags, close; layout stand-in numbers flagged in `about`) and `briefs.json` (golf, F1, tennis quote, transfer rumour, press conference, NBA, WNBA; briefs and scripts with expected style/modules/media).
- **New checks:** `scripts/check-reels4-brand.mjs` (draw-call brand rules + zones, headline held, mark always, stamp rotation, 1–3 word captions, STYLES/legacy map/toV4) and `scripts/check-reels4-motion.mjs` (curves + scale exposed, no cuts at beat boundaries, teleports/speed kinks, curve x duration fit for every move, wipe 640 ms inOut with frozen/revealed halves, every beat moves). Shared in-page lab: `scripts/lib/reels4-frame-lab.js`. `REELS4_SHEETS=<dir>` writes frame sheets.
- **UI tests rewritten for v4:** `check-reels-ui.mjs` (4 styles, Full/Short, script-first Create, chapter strip, Swap/Edit/Module/Ask AI, Ready gate: Needs clips + Find clips, static beat, critic flagged, critic down does not block; feedback events checked as sent), `test-reels-story-ui.mjs` (static contract incl. reel-feedback.js loaded and its EVENTS/id keys matching the page), `check-reels-panels-ui.mjs` and `check-reels-inputs-ui.mjs` read v4 chapter plans.
- Not added to `npm run test:reels` (package.json is not this lane's file): release should add `check-reels4-brand` and `check-reels4-motion` (Chrome checks, skip without Chrome).
- Uncommitted: none. Not pushed.
## 2026-11-27 — Suhail (Claude, Agent ENGINE v4): QA round 1 fixes in the Breakdown engine (branch feature/reels4-engine)
- Status: committed on feature/reels4-engine (on release/reels4 b6d9f6f), not pushed. $0.
- Every beat moves: camera drift on the media + data zones (two slow sines, 5 / 7 px, ambient), highlight pulses (scatter, number line, line chart end; inOut 640), checklist rows tick as the VO reaches them; beats carry idleMs (keyframes + moving pictures only), camera, moves. Lint: static-beat only when nothing on screen can move; idle-beat warning when only the camera moves > 1.2 s.
- No cuts in a chapter: name cards keep their picture per person; a tag on a moving window flips after the move; the old picture stays under the new until the window has moved; text flips are scaleX (type stays on the scale), colours swap while shut; the white card <-> chalkboard morphs.
- rankList / checklist / bars keyed by index; tally up to 60; labels never cut mid-word (soft limits at a word boundary, pills and texts step down the scale to fit); stamps sized to their zone, astride a module's top edge (clear of data); 3·2·1 / 1-N markers are ES pills; flow / tally cards sized to content; no default "PRESS CONFERENCE" tag, a beat tag repeating the media tag or a framing phrase ("CHAPTER ONE") is not drawn.
- Lint: axis ticks, scale marks, timeline years and team-name numbers (49ERS) are structural; spoken "hundred" / "half" back 100 / 50. CLOSE_KINDS = yourCall, endcard, checklist.
- QA: check-reels4-motion 0 failures (was 31); check-reels4-brand 3 (was 56) - see the report for why the 3 are QA-rule / fixture issues.

## 2026-11-27 — Suhail (Claude, Agent ENGINE v4): Reels Studio v4 Breakdown engine (branch feature/reels4-engine)
- Status: committed on feature/reels4-engine (base origin/main 07f7350), not pushed. $0 (code only, no AI, no env vars).
- New `reel-es4.js` (window.ReelES4; also adds ReelES.toV4 etc.): plan v4 (chapters -> beats -> zones), `normalize` / `toV4` (a v3 plan: one chapter per 2-3 beats, the end card as the close), 18 contract modules with validated data shapes, the persistent 3-zone canvas (marker + headline held per chapter with one *word*, media window / name cards / cut-out with ink label tag, data module, 1-3 word captions), Clean and Scrapbook skins, stamps, tags, chapter markers (label, 3·2·1, 1-5), yourCall / checklist / endcard closes.
- One motion system: every element is an id with keyframes; a beat change diffs scenes (same id morphs inOut 400, text flips in 160 / out 160, new ids enter out 400 staggered 48 ms, gone ids exit in 240); curves out / inOut / in + spring (k 300, d 26); durations 160/240/400/640 only; the blue slab wipe (inOut 640) covers the frame at its midpoint where the next chapter is set, settled, so its second half reveals that exact frame; modules enter and build after the reveal. Ken Burns / quote read bar are ambient (inOut over the shot / beat).
- reel-es-themes.js: STYLES are now breakdown / casefile / outlier / hotseat (with media, pacing, blocks, previewPlan v4); the v3 four kept as V3_STYLES; legacyStyle / styleOf map old reels (receipts/statcard -> outlier with dots or scatter, else breakdown; gametape/hypecut -> breakdown). reel-styles.js / reel-formats.js know the v4 ids. reel-recipes applyStyle keeps v3 ids on v3 data.
- reel-render.js: buildTimeline / frameAt / clipTimes / drawFrame dispatch to ReelES4 for a plan v4 or a v4 style (opts.engine 'v3' keeps the old path); v4 timelines keep tracks.video / graphics / captions / audio so preview and MP4 export work unchanged.
- reel-lint.js: lintV4 (length, VO start, banned words, numbers vs sources, rights, captions) + ReelES4.checks: off-scale duration, linear / unnamed easing, on-screen jumps, static beat, empty media slot, clipCount 0 -> needsClips with a "Find clips" action, module data shapes, palette, type scale, safe frame, mark clear space, one coloured word, 1-3 word captions, emoji.
- Tests: new scripts/test-reel-v4.mjs (17, incl. the motion test: t-16 / t / t+16 at every beat and chapter boundary, the wipe end = next chapter's settled first frame); test-reel-styles / -recipes / -briefs moved to the v3 data + v4 checks. Golden sheets: scripts/lib/reel-v4-sheets.mjs + reel-v4-samples.mjs (6 reference reels, SVG stand-ins).
- Verified: reel suite subset (reel / clip / video-ads, 47 files) green except the accepted transcription-framework; check-reels3-brand now reads ReelES.V3_STYLES (0 failures alone). A real Mediabunny/WebCodecs MP4 encode of 4 s across a Dallas wipe in headless Chrome: 590 KB (not probed: no ffprobe). Wipe pixel check: revealed area vs end frame mean diff 0.04/255.
- Integration needs: reel-maker.html (UI lane) must load `reel-es4.js` after reel-es.js and before reel-render.js; bump cache keys.
## 2026-11-27 — Suhail (Claude, Agent UI): Reels v4 Review editor, script-first Create, v4 styles, chapters, honest Ready to post (branch feature/reels4-ui)
- Status: committed on feature/reels4-ui (base origin/main 07f7350), not pushed. The Review redesign commit (ff914fa) was cherry-picked to main by the integrator (b43cde3). SOURCING (feature/reels4-sourcing) is merged into this branch locally.
- Review (editor): true 9:16 frame (8px radius, 1px line, height-driven), one transport bar (play, time, scrubber with scene/chapter ticks, mute, 9:16/4:5), a flat timeline under the preview (chapters as groups, 9:16 thumbnails, one-line labels, ES-blue selection ring, playhead synced to playback), a compact inspector that scrolls inside itself (sticky scene header, sticky Next: Export, 40px controls, one-row pills with a light dot colour control). Toasts sit over the frame top.
- Honest badge: Draft / Draft · needs clips / Needs clips / N static scenes / critic flagged / Ready to post. Ready only with ≥1 confirmed clip, every scene moving (clip, Ken Burns photo or an animating module; ReelSourcing motionOk / motionCheck when present) and no critic fail. Find clips (ES blue when no clip) re-runs sourcing on the broader ladder; the checklist lists the sourcing's actions (Find clips, Swap media, AI b-roll with its price, never automatic).
- Create (owner decision): the person's script is the reel. Large script editor with word count and length at 2.6 words/s against Full 80–100 s / Short 30–45 s; optional sources field (topic, trend, links); voice choice (AI voice / record my own). The AI plans around the script (mode plan, scriptLocked, v 4); a plan whose words differ is not used and the scenes come from the script by code. "Need a script?" opens the ideas room. Four v4 style cards (Breakdown, Case File, The Outlier, Hot Seat) with engine previewPlan when ReelES.STYLES has them, stand-ins until then.
- Plan v4: ReelStoryboardCore.linkV4 gives plan.chapters a flat plan.beats accessor (assigning puts scenes back into chapters); legacy plans go through ReelES.toV4 when the engine has it. Legacy style map per the contract.
- Review per scene (v4): media kind and label, module select (18 modules), stamp, tag, chapter headline, module fields; the script read-only with Edit script; Ask AI per scene keeps the voiceover; whole-reel Ask AI keeps every word or is not used. The critic (mode critique) runs after the review and feeds the badge; safe fixes apply only when the words are unchanged.
- Learning loop: window.ReelFeedback?.log on swap_media, edit_text, change_module, regenerate, delete_beat, export, find_clips. Exported clips rank +1 (ReelSourcing.rank). nextCandidate replaces the straight-to-paper path when a clip fails to load or clips are off. Photo labels follow checkedBy (vision vs agency caption).
- Tests: test:reels unit tests all pass (incl. test-reel-sourcing-v4 25/25, test-tour 19/19). UI sweeps: check-reels-ui / check-reels-panels-ui / test-reels-story-ui fail on v3 expectations (old style ids, "Make my reel", "Start from a trend", Ready to post on drafts) for QA to update; inputs / gallery / reels3-brand pass.
- QA pass (on release/reels4 e39115d): feedback ids in camelCase; Draft a script (mode script-draft) beside Need a script?; the Ready gate no longer counts a module as moving (engine `moves`, else the v4 lint's static-beat, else the sourcing's per-beat motionOk incl. the server's); lint needs-clips / static-beat are the badge's own states, not "to fix"; beat cards show type + words (ellipsis); whole-card selection (data-beat-select) so Delete hits the picked scene; module change keeps the sourced figures; module field labels, Find clips / live number contrast, empty prompt tools hidden; toasts under the transport.
- Release fix (on fcf5462): a static scene is never Ready (any of engine `moves:false`, lint static-beat, browser or server sourcing motionOk:false without the page's own clip/photo); Find clips sends broaden / findClips on scene-media (ReelSourcing.mediaFor does not forward opts.broaden); a server code plan (AI off) gives way to the page's one-scene-per-line code plan, which fixed the 5 check-reels-inputs-ui regressions (29/29).
- Round on bd87549: cut-out / photo scenes whose pick came back empty take the first verified photo the sourcing found (state.photos + assets), and a cut-out gets state.cutouts (plain-backdrop cut, else the whole photo); the page uses the server's AI-off code plan again (page plan only when the server fails); P0 a config reply without `voice` no longer crashes the page (captions-only default, guarded reads; regression scripts/check-reels-config-guard.mjs); P1 the four style cards' height is reserved on Create (no layout shift; reserved vs drawn within 3 px at 1440 / 1024 / 768). check-reels-ui 0 failures, inputs 29/29, story 19/19, panels clean.
- Script safety (on c4252b0): when the AI plan's words differ, the page asks the server again with forceCode (the $0 code plan) and uses it; the page builds the scenes itself only when the server fails. keepsScript ignores unspoken credits (Source:, Via:, URLs), as the server does. The page's own builder never leaves a scene with neither a module nor media (figures -> stat tiles / reveal, else a one-row checklist), takes the hook headline from the first line, and does not speak credits. Media labels say what is on screen (no "Infographic" on empty paper). New scripts/check-reels-script-safe.mjs. check-reels-ui 0 failures, inputs 29/29, story 19/19, config guard pass.
- Not verified: the real v4 engine drawing (v4 scenes render blank on the v3 renderer), the real director/critic responses, real clips (the stub's clips do not load in headless Chrome), Safari, screen readers.

## 2026-11-27 — Suhail (Claude, Agent SOURCING): Reels v4 clip sourcing — media kinds, retry ladder, pressers, confirmed-clip library, motion rule (branch feature/reels4-sourcing)
- Status: committed on feature/reels4-sourcing (base origin/main 07f7350), not pushed. Migration written, NOT run. No env vars. Cost caps unchanged (judge <= $0.03, photo vision <= $0.03, live clip search <= 2 x $0.06 a reel).
- API: scratchpad reels4-sourcing-api.md. `reel-clips.js`: v4 style ids (breakdown / casefile / outlier / hotseat; v3 ids map per the contract), `beatsOf` (chapters), media kinds clip / presser / photo / cutout / cards / none, `ladderFor` (player+moment -> player+game -> team+game -> team; presser ladder; `olderWindowHours` widens to a named older date, max 365 d), `kenBurnsFor` (focus-box push), `judgeSegment` / `segmentOut` ({start,end} + short flag when the clip is shorter than the beat), `motionFor` / `motionSummary` (motionOk per beat, clipCount, needsClips, actions) / `sourcingStats`; `gatedPicks` adds presser / cards / cutout / team-photo fallback, the confirmed library (gate 'library') and `judgeFailed` (unjudged clips may pass the strict text gate after a judge error / 429 / cap); presser gate (press-conference footage only) and game gate (presser footage refused). sampleClip: a failed frame keeps its time slot.
- `_reel-sourcing.js` sceneMedia: v4 plans, per subject confirmed library then the ladder (stops when 2 clips name the person / 4 team clips), 44 s deadline passed to find-clips, photos for photo / cards / static beats / clip fallback / team; stats logged one line per reel (`reels-sourcing {...}`). Strict photo rule (`reelPhotoOk`): no graphics (vision flag, PNG/GIF/SVG/WebP files, graphic or stat words like "45 PTS"), and vision-confirmed or a real agency caption (title / file name alone never) — fixes the Rodgers stat-card graphic shown as his photo. `photoOut.checkedBy` ('vision' | 'caption') for an honest UI label. Vision 3 subjects x 4 photos (was 2 x 6, same ~$0.03). `confirmJudged`, `clipProxy` (allow-listed hosts, redirects re-checked, <= 3 MB chunks).
- `_reel-clip-confirmed.js` (new) + migration `supabase/migrations/20261130090000_frameup_reel_clip_confirmed.sql` (key+url, segment, rank, kept/swapped; ES users read; memory fallback until run).
- `_reel-clip-judge.js`: every judgement has `segment` (model's, else around the top-action frame). `reel-maker.js` (sourcing-only functions): clip-judge confirms into the library; new modes `clip-rank`, `clip-proxy` (binary 206).
- `video-ads.js` find-clips: subject requests skip the colour / other-team widening (Reels dropped those clips: up to $0.03 + ~20 s wasted), query rungs win over the subject's team, `kind: 'presser'` (trusted press conferences / interviews, own search wording, library filter), `windowHours` for older moments (no throwback filter then), caller deadline. `_clip-trust.js`: presser-only trusted show accounts (PRESSER_HANDLES; owner to confirm), only with `purpose: 'presser'`.
- `reel-sourcing.js` (browser): v4 slim plan, per-clip meta + wantMs + sport to the judge, judging continues after one error, load failures excluded with reasons, proxy fallback download, `nextCandidate`, `rank`, `motionCheck`, `keysFor`; AI b-roll offered as a priced action, never run.
- Tests: new scripts/test-reel-sourcing-v4.mjs (25, in test:reels), test-reel-sourcing.mjs updated for v4 ids / ladder / vision counts (18). All test:reels + test:clips pass.
- For UI lane: use `ReelSourcing.nextCandidate(beatId)` when a clip fails to load (reel-maker.js applyPick ~1508); label photos by `photo.checkedBy`; call `ReelSourcing.rank(url, +1)` on export / keep; remove the useClips=false paper path or route it through motionCheck; show `actions`. Cache key for reel-clips.js / reel-sourcing.js.
## 2026-11-28 — Suhail (Claude, brief lane): Design from a brief, R3 YouTube + learning loop (branch feature/brief-to-design)
- Status: committed on feature/brief-to-design after R2, not pushed. No migration, no env vars, caps unchanged.
- YouTube brief templates: One image (variation-1), Player + background (variation-2), Two players + background (variation-3), Quote thumbnail (Quote Mode; exact words only). Pills 1-2 x 2-20 chars, layouts stagger / aligned, brand colours from the team. Player layouts use the person's STORED cut-out from the ES cut-out store (findPhotos `cutouts`; none are made here, so no remove-bg cost); a second named person in a matchup brief gets a second lookup. No cut-out -> the option becomes One image (same words), duplicates dropped.
- Undo: each YouTube layout keeps its own design and history, so the layout a brief design opens in is given a starting point (Undo is available) and that Undo also moves you back to the layout you were on; Redo stays on the current layout (re-pick from the thumbnails).
- Cache keys: frameup-brief.js / .css -> 20261128-brief3 (after the R2 release's brief2); frameup-spec.js unchanged.
- Phones: while a bottom sheet is open the editor lifts the canvas over where the box sits, so the box is hidden until the sheet closes (found by check-editor-ui at 375 on YouTube).
- Applier: switches the variation, Quote Mode on/off, brand, pills, background photo, cut-outs as the entity photos; all one undo step. Swap photo changes the background.
- Learning loop (shipped with R1, now covering all three editors): `brief-design` rows on open and `brief-export` rows on export / Copy HTML (template, rank, engine, kept / changed / switched); the server's 90-day team acceptance per editor + template nudges the matcher (±0.75 max, 5+ designs, service role, cached 6 h). No new table, no migration.
- The brief box now shows in all three editors (Social, Newsletter, YouTube).
- Tests: test-brief-design (YouTube matcher, checks, fills, cut-out fallback, quote refusal); check-brief-design YouTube flow (variation-2 with cut-out, undo, quote mode on/off, learning rows) plus every earlier state.

## 2026-11-27 — Suhail (Claude, brief lane): Design from a brief, R2 Newsletter (branch feature/brief-to-design)
- Status: committed on feature/brief-to-design after R1 (origin/main panel v2 merged in), not pushed. No migration, no env vars.
- Newsletter brief templates (core TEMPLATES.newsletter, checks, rules, free fills): Tag FI, Headline Photo FI (ig-headline-photo), Player Quote FI (ig-player-quote, exact words only), Archive Page FI, Video FI, Section Header (Left / Centred), and the HTML widgets Headline List (Big Numbers / Simple: five ES headlines with their own links, only articles research returned), Financial Ticker and Trivia (only when asked). Locked templates (Feature Image, Desktop News Layout) are never offered.
- Server: facts list each ES article with its URL; links must be ones research returned (else repair / drop); quote FIs checked against the brief + research; headline lists keep only the format rules (ES's own headlines).
- Appliers (frameup-brief-apply.js): canvas assets through the text box path; infographic FIs fill their layer fields + photo slot; HTML widgets fill their builder + form (Restore button: Undo doesn't cover widget forms). Editor readiness no longer goes through FrameUpSpec.ready (that opened Social). Over an HTML widget the box sits above the email preview.
- Undo note for index.html owners: applyDesignHistoryEntry restores newsletterState.newsletterAsset but not activeNewsletterAsset, so undoing across an asset switch shows the wrong asset. frameup-brief.js works round it after Undo/Redo of a Newsletter brief design only; the general fix belongs in index.html.
- Brief UI matched to panel v2: 40px controls (44 touch, --fi-ctl-h), 8px control radius, 16px gaps.
- Tests: test-brief-design (newsletter matcher, checks, fills, server links/quotes); check-brief-design newsletter flow (tag FI, undo, infographic fields + photo swap, HTML list, Copy HTML learning row, Restore) at 1440/1024/375 light + dark.

## 2026-11-27 — Suhail (Claude, UX audit lane): whole-app UX debug sweep, slice 1 (branch qa/ux-audit)
- Status: committed on qa/ux-audit (base origin/main b43cde3), not pushed. $0, no AI, no env vars, no migration. Not touched: reel-*, index.html, editor right panel (other lanes; report only).
- Sweep: 25 pages x 1440/1280/1024/768/375 x light/dark in headless Chrome (fake session, every /api/* and Supabase stubbed), plus hand-run flows (API 500/502/504, offline, deep links, signed-out, Esc / focus return, first Tab stop, double clicks, paused request links, admin dashboard).
- Fixed: Trends sideways scroll at 1024 (sr-only chip counts escaped the scroller; trends.css position:relative) + check-pages-ui "trends sport-others" fixture (NBA is its own sport since e472b86; NHL story added). Gallery viewer: "No preview" instead of a blank pane, no empty Posted pill (frameup-posted.css .fp-platform[hidden]), no dead arrows on one post. Old Design Request links: a "requests are paused" toast (app-shell.js reads ?paused=requests). fetchWithAuth (es-auth.js): plain offline / can't-reach text instead of "Failed to fetch" (still a TypeError; aborts untouched). Video Ads daily set: a failed trends check no longer says "No trending moment". Skip to main content link on every app page (app-shell.js; editor routes focus .app). How FrameUp works: no "brief the design team" copy / dead-end block while requests are paused. Merch: no ⌘ ↵ hint on phones.
- Tests: new scripts/check-ux-audit.mjs (7 flows, each mutation-checked against the old code); check-pages-ui trends/home/gallery/how clean; auth tests, account menu, site chrome, tours pass.
- Cache keys -> 20261127-ux1: trends.css, frameup-posted.css, app-shell.js, es-auth.js, video-ads.js, how-frameup-works.css, merch.css, on every page EXCEPT index.html and reel-maker.html (other lanes: bump at integration).
- Merged origin/main 5842073 (editor panel v2); editor re-checked on the new panel: run-suite OK before the merge (only the 3 accepted failures); after it check-ux-audit 7/7, test-inspector, panel hygiene and check-editor-ui re-run. New on panel v2: Newsletter Export label cut to "Exp…" at 1024 (report). Editor load CLS still ~0.26 (inspector moves 52 px).
- Reported, not fixed (other lanes / owner calls): reel-maker.js:905/4558 crash when config has no voice; Reels Create CLS 0.49 at 768; editor CLS 0.28; Dashboard still shows paused Requests; Generate live-trend one-click spend; raw server error text in Generate; Home double "nothing trending" cards; merch pill contrast (brand blue).
## 2026-11-27 — Suhail (Claude, editor-panel lane): Editor right panel v2 — one control system across Social Media, YouTube and Newsletter (branch feature/editor-panel-revamp)
- Status: committed on feature/editor-panel-revamp (base origin/main b43cde3), not pushed. $0, no env vars, no AI. Canvas, renderers and exports untouched (panel chrome + label text only).
- Asked (owner): revamp the right panel of the three editors at every breakpoint to the level of the AI products (Reels Review inspector, Merch rail).
- studio-inspector.css: new "Panel v2" block at the end. Every text field / textarea / custom select is one control (40px, 44 on touch and phones, 8px radius, 14px text, 16px on phones, one hover and focus ring) — the audit found 36/40/43/46px heights, 0/10/12/14px radii and 6–40px insets. One label style (12/16 500), help text 12/16 with no grey boxes, section titles 13px/600 sentence case (were 11px tracked caps), 16px between fields, 24px under an open section. One segmented control (Layout, Logo position, stat count, ticker direction, Background / Entity tabs), one switch (36x20, incl. the newsletter Top Pick "Show"), swatches 32px with an offset ring (Head-to-Head colours too), logo tiles 40px. Cards only for repeated items (listicle blocks, infographic items, 12px), Top Picks flat with hairlines, logo slots one flat row (no truncated "Team log…"), dashed drop zones for foreground images. Head-to-Head no longer overflows the 320px panel (1024/1280). Export header: hairline, Copy link takes its natural width (no "Copy li…" at 1024). Phones / tablets (≤900): one 16px gutter in every sheet (were 14–40px), no card inside the sheet, one scroll per sheet with a sticky head (fixes the Media sheet on YouTube Player + background / Head-to-Head, where Background / Entity tabs overlapped the foreground drop zone), the empty image-tool box under Upload / ES Image Pool gone (photo tools inline), media buttons secondary (one primary per view), More actions on the same card style, grip focus ring only on the bar.
- index.html: panel labels and section names sentence case ("Text on design", "Brand & colors", "Header image link", "Top pick 1"…); foreground image drop zones are keyboard buttons (role, tabindex, Enter / Space). Cache keys studio-inspector.css / frameup-inspector.js -> 20261127-panel2.
- frameup-inspector.js: "Brand & colors" in the selection strip; scripts/test-inspector.mjs updated for that text (intended).
- Kept: Export stays pinned at the top (owner's Merch decision 2026-11-26, key action on top), not moved to a footer. Buttons keep the global button system (10px radius, layered) rather than the 8px of fields.
- Tests: check-editor-ui 0 problems (664 states; 375 re-run after the last phone change: 0), off-grid spacing values 102 -> 59 (baseline 103 left as is; can be lowered); test-inspector, test-editor-ui, test-custom-logos, check-custom-logos, test-stat-templates, test-usage-tracking, inline-syntax pass; run-suite: 158 files, only the accepted failures (test-color-swatch-states, test-newsletter-header-options, test-reels-transcription-framework, check-pages-ui trends sport-others); test-newsletter-header-options and test-color-swatch-states fail exactly as on origin/main (accepted). Screenshots: scratchpad editor-panel/before and /after (1440, 1280, 1024, 768, 375; light and dark; every template; phone sheets).
## 2026-11-27 — Suhail (Claude, brief lane): Design from a brief, R1 Social Media (branch feature/brief-to-design)
- Status: committed on feature/brief-to-design (base origin/main b43cde3), not pushed. No migration, no env vars, caps unchanged. R2 Newsletter and R3 YouTube + learning loop follow on this branch.
- Owner-approved flow: a brief box above the canvas ("Describe what you need…": words, an ES article link, X post links, or your own photo: attach / drop / paste) and ⌘K "Design from brief". Rules shortlist (frameup-editor-assist suggestTemplates + new rules) -> ONE Haiku call picks the template, says why in one line and fills three options (best first) -> Generate's limits (es-generate checkFields) + brand checker (_lint-spec) hold each option; one repair call for what broke, else dropped; rules fill the rest (free mode / AI failure) -> the best option opens in the editor as ONE undo step, the three show as live thumbnails (hidden renderer frame, like Generate), and a small bar offers Try another / Rewrite (shorter, punchier, formal) / Swap photo / Export. In-editor checks after apply: ES brand nudges (text fit, banned copy), pill contrast, Cover safe zone; one automatic repair (re-split pills, best-contrast brand pair, aligned pills), leftovers are small notes.
- New files: `frameup-brief.js` (UI + flow + learning, loads the two below with its own ?v=), `frameup-brief-core.js` (shared, Node-tested: templates + layouts, checks for Timeline / Tweet / Multiple Tweets, rules matcher with acceptance nudge, links, kept/changed, stats from usage rows, rules fills), `frameup-brief-apply.js` (appliers: Generate's ten via FrameUpSpec.apply; Timeline and the two X post templates via the editor's own data models; layout + colour options), `frameup-brief.css`, `netlify/functions/brief-design.js` + `api/brief-design.js` (modes design / rewrite), tests `scripts/test-brief-design.mjs` and `scripts/check-brief-design.mjs` (Chrome).
- Shared files (small, additive): `index.html` ONE script tag + ONE CSS link at the end (nothing else; the box mounts by JS as the first child of `.canvas-stack`, so the canvas fit counts it); `frameup-spec.js` `setOrigin(provider)` (generatedFor asks it first) + `brand(spec)`; `es-generate.js` `exports.briefKit` (same functions, exported); `_ai-gateway.js` FEATURE_NAMES `brief-design`; `vercel.json` route (30 s).
- Photos: own photo first; else ES Image Pool through `_asset-service.js findPhotos` (caption evidence + the shared, cached vision check), only `verified`, never `graphic` / object / text kinds. X posts: the tweet card's own lookup (`tweet-oembed.js` handler); X post templates only with a readable link; the card never keeps the template's sample metrics.
- Learning: usage rows (category generate) `brief-design` on open (template, rank, engine, fixes) and `brief-export` on export (kept / changed / switched, via FrameUpSpec.setOrigin, logged once per export); the export record's `metadata.generated` = { source: 'brief', brief, postType, aiText, kept… } (Generate's corpus reads brief/postType/aiText, so brief exports teach it too). Server reads 90 days of those rows with the service role, cached 6 h, and nudges the matcher ±0.75 at most (5+ designs per template). No new table.
- Feature flag: on by default; `?brief=off` or localStorage `frameup.brief.v1=off` turns it off per browser (nothing loads). Shows only on editors that have brief templates (Social for now).
- Cost: one Haiku call ≈ 3k in / ~0.9k out ≈ $0.0008 per design (a repair or a rewrite ≈ the same again). The photo check is the shared vision check logged as `generate-photo-pick`, cached per photo for 7 days; a person never checked before can cost ~$0.02-0.04 once (Sonnet vision over up to 12 photos) — flagged.
- Tests: test-brief-design pass; check-brief-design 0 failures (1440/1024/375, light + dark: idle, working, result, rewrite menu, own photo, free, error); check-editor-ui, test-usage-tracking, test-editor-assist, test-ai-free-mode, test-ai-guardrails, test-es-generate, test-lint-spec, test-vercel-api-adapters pass; inline-syntax ok.
- Needs at integration: bump frameup-spec.js's ?v= on index.html and generate.html (bump.py) — the brief box works without it (guards), but the export origin hook and Timeline/X post brand step need the new file. Release note in tours/updates.json on the day it goes live.
- Unverified: real Haiku replies (mocked in tests), the real ES photo pool and tweet lookups, Safari.

## 2026-11-27 — Suhail (Claude, Agent ENGINE): Reels v3 works for any brief or script (branch release/reels3)
- Status: committed on release/reels3, not pushed. $0 (code only).
- `reel-es.js`: on-screen words from a script are always a contiguous excerpt and a complete phrase: `phraseFor` (the whole sentence up to 12 words / 60 chars, else its strongest clause: a figure, then a name; a cut never ends on a lead-in word, `DANGLE`), `phraseLines` (balanced lines, 20 chars x 3, a 4th at H2 for a whole sentence; Hype Cut 14 x 4). One emphasis per scene by code (`emphasisIn`: a figure, else a name, else the payoff word). Spelled numbers (`spelledNumber`, `figuresIn`: "four shots clear" -> 4 / SHOTS CLEAR, "twenty-fourth Grand Slam" -> 24TH, "started seventeenth" -> 17TH / STARTED) become statTiles (`statTilesFor`) in Receipts, Stat Card, Hype Cut (1 tile) and Game Tape (max 1). `blockForStyle(line, style)`; `subjectOf(script)` = Stat Card's kicker; statement blocks take a kicker. Hook pills with a marked word stay ink and split at it.
- `reel-recipes.js applyStyle`: a script plan (plan.source 'script' or `{ reshape: true }`) is rebuilt scene by scene from its own voiceover in the style; voiceover unchanged.
- `reel-lint.js`: spelled numbers in the script back the digits on tiles. Statement lines warn above 20 chars or 4 lines (was 14 / 3).
- Tests: new `scripts/test-reel-briefs.mjs` (22: 5 briefs x 4 styles + figures + style differences; in `npm run test:reels`), test-reel-es updated. All reel tests pass except the accepted transcription-framework; `check-reels3-brand` 0 failures.
## 2026-11-29 — Suhail (Claude, exports lane): Every export from every tool tracked and shown under Dashboard -> Exports (branch feature/exports-tracking)
- Status: committed on feature/exports-tracking (base origin/main ea7d12c), not pushed. Migration written, NOT run. $0, no env vars, no AI. Reels Studio files (reel-maker.html/.js/.css, reel-captions-export.js) NOT touched (release/reels3 rewrites them).
- Asked (owner): see every export / anything that goes out from FrameUp on the dashboard like Social Media, tracked under Exports.
- Before: only editor exports (Social / YouTube / Newsletter via recordDesignExport) showed with previews under Exports. Other tools logged to Usage with thin rows: Merch (ad PNG/ZIP, Fourthwall create) stored as tool "other" (merch missing from TOOLS) and merch-ads passed format/kind outside meta (dropped), no label; Video Ads logged one row per batch, no size/bytes; Generate PNG / set ZIP and Creative, Reel Captions MP4/SRT, size pack ZIP, image links, newsletter widget HTML, ES photo downloads / links had no size, bytes, destination or thumbnail; none appeared under Exports.
- frameup-track.js: TOOLS + merch; new FrameUpTrack.exported({ tool, format, label, dest download|clipboard|link|publish, width, height, bytes, count, seconds, template, meta, thumb }) -> one row, meta.out + meta.dest first (survive the 12-key cap), category from dest; thumb = a canvas / img / video / image Blob / data URL / https URL, turned into a <= 160 px JPEG (<= 20,000 chars) in a setTimeout after the export and attached to the still-queued row (never on the click; failures swallowed). New `thumb` column on the row; when the column is missing (PGRST204 / 42703) the tracker strips thumbs and resends at once (no lost rows); device queue keeps thumbs only on the newest 10 rows.
- Call sites moved to exported(): dashboard-data.js trackDesignExport (meta.task = task-design-<id> so the dashboard reuses the stored preview), generate.html PNG + set ZIP (card image thumb), generate-creative.js, frameup-size-pack.js, video-ads.js (one row per MP4 with size / bytes / seconds, canvas thumb; the per-batch row removed), reels.js MP4 (video frame) + SRT, merch-ads.js (label = design, size, file count, PNG blob thumb), merch.js Fourthwall create (dest publish, product photo URL thumb), index.html image link (dest link) + widget HTML (dest clipboard), image-pool.html download + link (thumbUrl). Cache keys -> 20261129-exports (not reel-maker.html).
- Dashboard: new frameup-exports-view.js + frameup-exports.css, section#exports-view at the top of the Exports tab (editor review list stays below, renamed "Editor exports for review"): range 7/30/90d, Tool / Person / Where-it-went filters, KPIs (exports + files + people, downloaded, copied and links, published), per-tool table (formats, exports, files, people, last export), recent list with thumbnails (editor -> stored preview via FrameUpDashboardPreviews, others -> thumb column loaded only for rows on screen, else a format icon), Show more. frameup-usage.js: isExport / destOf / formatOf / exportSummary, merch label, legacy task rows carry their preview id. Overview order unchanged (Needs attention last; tested).
- Migration supabase/migrations/20261129120000_frameup_usage_thumbs.sql: thumb text (nullable on purpose: mixed batches send null), bounded check (data:image jpeg/webp/png <= 20,000 or https <= 600), partial index for exports, RLS re-stated (users insert own, admins read, no update/delete). Idempotent.
- Tests: test-usage-tracking 25 (was 16): exported(), thumbs (clean, attach, missing column -> resent without, after migration sent), device queue thumb cap, install() makes the thumb off the click, exportSummary, thumbs migration shape, Needs attention last, and a per-file EXPORT_POINTS inventory of every a.download / clipboard / save / share site (a new untracked download or a new file with one fails, mutation-checked) + no tool logs a finished file with plain track() (Reels files exempt). Screenshots: scratchpad exports/exports-{light,dark}-1440.png, exports-light-390.png (harness with the real dashboard CSS, mocked rows).
- Reels (apply during integration): reel-maker.js MP4 (track export, line ~2921), all-in-one ZIP (~2982), carousel ZIP (~4429) and reel-captions-export.js caption files (~115) should call FrameUpTrack.exported(...) with dest 'download', size, bytes, seconds and a thumb (canvas / first slide blob); reel-maker.html frameup-track.js cache key -> 20261129-exports. Until then they still show under Exports (category export/download), without size/thumb.
- Not done / notes: merch.js logs its UI telemetry as track('merch', ...) — not a valid category, so those rows are dropped with a console warning (pre-existing, not exports). Merch description copy and Trends / UI Library copies stay "copy" (text, not finished assets). Real Supabase untested (thumb column, RLS); Safari not checked.

## 2026-11-28 — Suhail (Claude, sleeve-logo lane): ES sleeve logo on the merch photo mockups, wrapped round the sleeve (branch feature/sleeve-logo)
- Status: committed on feature/sleeve-logo (base origin/main e4a04a0), not pushed. Files: merch-print.js, scripts/test-merch-v3.mjs, merch.html (only the merch-print.js cache key -> 20261128-sleeve1) (+ this entry). $0, no env vars, no AI. render() / renderLogo() byte-identical (Chrome guard, now also the 600x525 and 450x1800 sleeve files on white / black / navy).
- Owner: the sleeve logo on our photo mockup looked very wrong (Fourthwall's own mockup is right). Before: a flat, straight, camera-facing wordmark strip (rot ~13 deg, ~1.6 in wide) near the sleeve's outer edge, unrelated to the print file.
- Fourthwall facts (public template GETs 2026-11-28): sleeve_left is 600x525 @150 (4 x 3.5 in) on the tee, but 450x1800 @150 (3 x 12 in) on the hoodie, long sleeve and crewneck; renderLogo fits the wordmark centred (3.00 x 0.36 in on the tee, 2.64 x 0.32 in on the 3 x 12 sleeves). The template data has no orientation; a 3 x 12 in area only fits a sleeve with its 12 in running down the arm, so the area's width runs ROUND the arm, top toward the shoulder: the wordmark reads front to back round the sleeve, centred on the shoulder line (outer face), and a front photo shows its start ("ESSENT..."), foreshortened toward the outer edge.
- New model: PHOTO_PX[tid][i].sleeve = { a, b (cylinder axis: shoulder point -> hem centre / elbow), r [at a, at b] px, at (in from a to the area centre), yaw (deg of the outer centre line from the camera, + = viewer's right), tilt (ring ellipse: camera slightly above) } replacing logo.sleeve {x,y,w,rot}; cal.logo.sleeve = cal.sleeve (spot existence unchanged); sleeveLeft outlines re-measured to the real silhouettes. MerchPrint.sleeveLogo(templateId, photoIndex, W, H) (pure) -> the print file's layout, the wordmark's u/v inches on the cylinder, visible share, seen outline, arcPx (true-scale width = in x ppi), widthPx (foreshortened), frame.point(u, v). SLEEVE_AREA exported. photoMock rasters renderLogo's layout at 3x the photo ppi and draws it in ~200 affine column strips onto the cylinder, skipping columns facing away, clipped to sleeveLeft, into the same ink layer (blur + inkIntoFabric shading as the chest). Under 40% of the wordmark turned >= ~15 deg from edge-on (cos >= 0.25): not drawn, logoNote 'left sleeve' (merch.js caption: "ES logo on the left sleeve, shown in Fourthwall's mockups"). photoMock also returns sleeve { drawn, visible, widthPx, arcPx }.
- Calibration (by eye on gridded crops + debug overlays of axis / rings / outline, colour photos): tee 0 (yaw 70, logo mid-sleeve, ~56% readable), tee 1 three-quarter (yaw 50, 86%), hoodie 0 and 2, long sleeve 0 (upper arm, ~7 in below the shoulder), crewneck 0 (yaw 70, 56-59%). The cylinder silhouette matches the measured sleeve edge within ~1 px at the logo height on every photo.
- Tests: test-merch-v3 node: every calibrated front photo's sleeve cylinder; every seen wordmark point inside sleeveLeft at 720 and 1600 px; wordmark between shoulder and hem; true scale (3.00 / 2.64 in from renderLogo's layout, arcPx = in x ppi within 1%, seen width = projected arc, foreshortened < 80%); 3/4 shows more than front; edge-on (yaw 89) not drawn; none on back / sleeveless. Chrome: blue wordmark ink of photoMock inside the outline and near the projected wordmark on all 6 photos (mutation: no clip + no back-face cull fails), edge-on -> logoNote 'left sleeve', sleeve print files byte-identical. test-merch-print 29 ok; run-suite merch: 12 ok.
- Images: scratchpad sleeve/compare (before | after per photo: tee White / Black / Red front + 3/4, hoodie 0 / 2, long sleeve, crewneck), sleeve/dbg/ovc and ovr (calibration overlays).
- Unverified: no Fourthwall-generated sleeve mockup was available to compare against; the yaw (how far the outer face is turned from the camera) and where the 3 x 12 in area starts below the shoulder seam (assumed ~1 in, logo ~7 in down) are physical estimates. If the owner's Fourthwall screenshot shows the logo elsewhere, adjust `yaw` / `at` per photo in PHOTO_PX (tests re-check the outline). Safari not checked.
## 2026-11-27 — Suhail (Claude, Agent ENGINE): Reels Studio v3 engine: four styles, one type scale, one pill, one grid, new blocks (branch feature/reels3-engine)
- Status: committed on feature/reels3-engine (base origin/main 44adb3c), not pushed. $0 AI; no env vars. Plan: ~/.claude/plans/can-we-plan-on-witty-spark.md.
- Styles (`reel-es-themes.js` STYLES / STYLE_IDS / styleOf / legacyStyle / hasClips, re-exported on `window.ReelES`): `gametape` Game Tape, `statcard` Stat Card, `receipts` Receipts (default), `hypecut` Hype Cut; each { blocks, order, max, media {clips, photos, clipsMin}, pacing, motion, kinetic, voice, music, look, previewPlan }. `styleOf(plan)` reads `plan.esStyle` first (SOURCING stores it there; `plan.style` stays 'es'), then `plan.reelStyle`, a v3 id in `plan.style`, else legacyStyle(look, recipe, plan). Internal looks `tape` (Game Tape) and `hype` (Hype Cut) are not in LOOK_IDS. `reel-styles.js get()` maps the 4 ids to the ES engine; its second GRID is removed.
- Type scale (`reel-es.js` TYPE_SCALE statXL 300 / stat 220 / display 168 / h1 128 / h2 96 / caption 64 / label 44 / body 34, x0.82 at 4:5): every text op snaps; `pickStep` steps down, then cuts at a word (op.shortened, lint warning). fitSize / boxedText (free shrink) removed. Captions 64 → 44. Layout presets name steps (pillStep / statementStep / numberStep), no pixel sizes.
- One box language: every boxed word is the FrameUp ES pill (`frameup-rules.js` pillMetrics; op.box), sizes L h1 / M caption / S label; plates are pills and step down instead of shrinking. Tiles are one component (flat, radius 0, one value step per row; a single tile hugs its words).
- One grid: `ReelES.GRID` (column 60 / 960, words 300–1640, captions 1172) and geometry slots kicker 330 (level with the mark), head 480, lower 1288, card bottom 1240 / 1400; SPACE 8-pt. `reel-render.js` retired-style layouts read it; legacy SAFE sides widened to the ES frame (x 40–1040).
- New blocks: photoCard (focus-framed photo, label + tag pills on the card, blue viewfinder that closes on the face, ping-pong scan line, ≤3 tiles in the lower slot; no photo → no empty card), statTiles, dotGrid (blue / ink / grey groups, legend pills), streak (W green / L ink / T grey), rankTile (+ grade chip, ≤2), tagPill (over media: full-frame + lower-third tag), clipLabel (full-frame clip + lower-third label / sub). Emphasis by *word* (blue), not forced onto the last line (hooks keep ink-then-blue). The ES mark shows on the hook, the end card and whatever scene opens the reel.
- Framing: `buildTimeline` frames shots on the asset's verified head / focus box (`focusPoint`), cards crop with `focusCrop` (face ~46% of the card; full-frame ~16%). Timeline carries `reelStyle` + `esStyle`; a v3 style sets its look and pacing (hookMs / beatMinMs / tailMs).
- Lint (`ReelES.checks` → `v3Checks`; checklist +6 rows): scale (off-step critical, shortened warning), boxes (stray box critical), slots, elements (headline + 1 picture + 1 data + 2 pills; extra pill not drawn), pills (M 24 / S 28 chars), style (block not in the style; Game Tape clip share info). `reel-lint.js`: numbers in v3 block fields need sources; "#1" is not a hashtag. A year on screen is not an as-spoken mismatch.
- `reel-recipes.js`: recipes retired (RECIPES[id].style, styleFor, applyStyle(plan, style) — code only, words unchanged, sets plan.esStyle). `reel-formats.js`: STYLE_CLIP_SHARE / visualMixFor, planVisualMix({ style }).
- Tests: test-reel-es (+8 v3), test-reel-styles (+2), test-reel-recipes (+1), test-reel-lint (+1, safe-zone sides), test-reel-looks (Paper golden regenerated on purpose, Bold = Display step). All reel node tests pass except the accepted test-reels-transcription-framework.
- Golden frame sheets: `node scripts/lib/reel-v3-sheets.mjs <dir>` (samples in `scripts/lib/reel-v3-samples.mjs`, stand-in SVG figures): 4 styles x 9:16 / 4:5 + one sheet per new block; 0 lint issues.
- Cost: none at runtime. ES_SPEC (director prompt) gains the two internal layout lines (~60 input tokens, ≈ $0.00006 a plan on Haiku) because it is built from LAYOUTS.
- Polish round (integration review): scenes with no picture are one group centred on y 880 (8-pt moves, never above 480, 64 px clear of the caption bar; contentBottom 1072); ES captions sit on the column (x 60) and are carded by phrase (`captionCards({ phrases: true })`, no card ends on a lead-in word, abbreviations kept whole); dot-grid legend in one row (M, else S) or stacked 8 px apart; a tag with no picture grows (Display headline, up to 3 lines, centred); streak gaps 16. Test edits outside my files, for these intended changes only: test-reel-quality (ES caption left edge), test-reel-captions-export (phrase cards). Paper golden regenerated again.
- QA brand round (scripts/check-reels3-brand.mjs from feature/reels3-qa, run locally, not committed here): 0 rule failures. Fixed: rankTile puts the rank as the value and the position on its own label line (pos up to 20 chars, never cut); hook pills and full-frame statement lines move off the face (below it, else above, else the lower slot) using the head / focus box; *word* splits a pill row into touching pills so only the marked word is blue; the photo card ends 64 px above the caption bar; the dot-grid legend sits right under the grid (part of the data block); one inner inset (32) for tiles and the photo card; caption emphasis is ES blue on reels made in a v3 style (timeline.esStyle; older reels keep the kit's yellow); a tag alone stacks its parts as H1 pills. The 13 QA notes left are the fixed 32 px inset (x 92) and the legend counted as the data block, both as agreed.
- For integration: cache keys for reel-es.js, reel-es-themes.js, reel-styles.js, reel-render.js, reel-lint.js, reel-recipes.js, reel-formats.js; reel-maker.html already loads frameup-rules.js first (required now). Data-format layouts unchanged except the grid sides.
## 2026-11-28 — Suhail (Claude, Reels v3 UI lane): Create → Review → Export, four style cards, scene strip with Swap, Ready to post (branch feature/reels3-ui)
- Status: committed on feature/reels3-ui (base 44adb3c, feature/reels3-sourcing merged in locally), not pushed. No env vars, no migration, $0 AI added by the UI itself.
- reel-maker.html: three steps Create / Review / Export. Create = one prompt card (#rm-prompt, "Use my exact words" switch #rm-script-mode makes it a script), four style cards (#rm-styles4: Game Tape, Stat Card, Receipts, Hype Cut) with looping previews drawn by the real renderer, Make my reel (#rm-make, data-alias rm-write) + expectation hint, "Start from a trend" row (#rm-trends, horizontal cards), "Need an idea?" link (#rm-inspire-link → #rm-ideas dialog with lane B's radar / ideas room), Continue a reel. Removed: six Start tiles (incl. the 3 "Soon"), 8 recipes, 8 looks, the settings rail, Versions, Export all zip, the script source line / voiceover-seconds fields.
- Making: the step checklist card (#rm-makingcard) like Merch; stages script → voice → clips and photos → build → "Checking every scene" (the AI review, news reels only).
- Review: phone + scene strip under it (#rm-scenes/#rm-beats: frame thumb, media badge Clip ✓ / Photo ✓ / Infographic, block, words, Swap); one panel: Ready to post badge (#rm-ready → #rm-lint checklist: ES checks + AI review + issues with Scene N), the picked scene (#rm-scene-edit: block (style's list when ReelES.STYLES gives one), words, media with Swap from ReelSourcing.candidates + choose, Search ES photos, Upload, Use an infographic; generic editor for the engine's new blocks), Ask AI, folds Voice & music / Captions / Details (size, sources; admin-only Cost, script model, sport, fact check, clip switches; calm / safe-zone toggles admin only).
- Export: one Export MP4 (size on screen) + Also export (other size MP4, Captions → reel-captions-export files, Carousel for data formats), Organic / Paid, Rights fold.
- reel-maker.js: style on plan.esStyle (ReelES.styleOf first, legacy look/recipe map otherwise; local stand-in STYLES until the engine lane lands, borrowing the closest Reels 2.0 look); plan request sends esStyle; fillVisuals → ReelSourcing.mediaFor (clip → useXClip with segment, photo → usePhoto id img:<sourceUrl> with focus/head, none → beat.block = fallback); review → ReelSourcing.review (fixed plan merged by beat id, repicks applied, Ready from r.ready); nextClip removed; pickClips / stillChain only in legacyFill (data formats, or no ReelSourcing). ctx.modules.looks → ctx.modules.styles. setEsField accepts list.N.prop / obj.prop for v3 blocks.
- reel-storyboard.js: rewritten page part (strip + editor), pure helpers unchanged.
- Cache keys: reel-maker.css/js, reel-storyboard.js, reel-gallery.js, reel-sourcing.js → 20261128-reels3 (integration: engine files still on 20261125-reels2).
- Tests: not edited (QA lane). See the lane report for what check-reels-ui expects that is gone.
## 2026-11-28 — Suhail (Claude, Reels v3 QA/BRAND lane): v3 UI tests, sample reels, brand check (branch feature/reels3-qa)
- Status: committed on feature/reels3-qa (base origin/main 44adb3c; engine, sourcing and UI merged in locally to run the checks), not pushed. Tests only: no product file touched.
- New `scripts/check-reels3-brand.mjs`: draws the sample reels in all 4 styles with the real engine (the reel-maker.html script stack) in headless Chrome, records every canvas call of one settled frame per scene and asserts: sizes on ReelES.TYPE_SCALE (font px x transform), one-line boxes are FrameUp pills (pillMetrics height + left pad), <= 2 label pills / 1 media / 2 signal colours, words in the ES frame, no unknown boxes, mark only hook/end card (logotype end card only), nothing cut (clip, maxWidth, words not in the scene's copy), faces in frame and not covered (photo-verify focus box), the caption bar not on block words; cross-checks ReelLint (lint gaps). REELS3_SHEETS=<dir> writes a frame sheet + JSON per reel; REELS3_REELSTYLE=1 also sets plan.reelStyle.
- New `scripts/fixtures/reels3/sample-plans.json`: Rodgers 2011 stat twin, 67 Achilles tears, Kittle #1 TE, Green Bay 2011 streak; one beat list per style in the v3 block JSON, facts + SVG media stand-ins (no photo rights).
- Rewritten `scripts/check-reels-ui.mjs` (v3 journey on contract ids, 1440/1024 light+dark; scene-media/review/revise mocked per scratchpad reels3-sourcing-api.md) and `scripts/test-reels-story-ui.mjs` (static v3 page contract). Updated `test-reels-gallery-ui`, `check-reels-inputs-ui` (prompt + "Use my exact words"), `check-reels-panels-ui` (inspiration behind "Need an idea?"). The data-format sweep (Game Swing / Replay / Archive) is no longer in check-reels-ui.
- Open for integration: engine reads plan.reelStyle / plan.style, director + UI + sourcing write plan.esStyle (every reel draws as Receipts until one side maps it).

## 2026-11-28 — Suhail (Claude, Reels v3 SOURCING lane): relevant clips, verified photos, the review pass (branch feature/reels3-sourcing)
- Status: committed on feature/reels3-sourcing (base origin/main 44adb3c), not pushed. No migration, no env vars, no new keys. Contract: scratchpad reels3-contract.md; API for UI/integration: scratchpad reels3-sourcing-api.md.
- reel-clips.js: GATE (judge relevance >= 7, moment >= 5 when named, no graphic/studio clips); JUDGE 24 candidates, 4 a call, $0.03 a reel; STYLE_IDS / STYLE_MEDIA / styleOf (ReelES.styleOf first, then plan.esStyle, then the legacy look/recipe map); subjectOfBeat, wantsFor, passesGate, textGate (only when no judge can run: full name in an official/league/media post, or the team's own tagged post), judgeQueue, gatedPicks (clip -> verified photo -> infographic fallbackBlock), assign() now gated (no "best of the rest"). validateJudgement keeps `moment`.
- _reel-clip-judge.js: rates the moment per subject; cache needs the moment; 4 clips a call.
- New netlify/functions/_reel-sourcing.js: sceneMedia (per-scene subject, one find-clips search per team/query, live search for 2 subjects max, the rest library/free; photos via _asset-service findPhotos with photo-verify vision for 2 subjects x 6 photos max, logged as reels-photo-verify through a wrapped Gateway; only verified photos, focus + head passed) and review (code checks: media relevance, sourced numbers incl. v3 block fields, 14-char lines/pills, tile count, yellow/signal colours, hook first / end card last, unknown blocks; one Haiku call `reels-review`, maxTokens 700, safe rewrites only).
- reel-maker.js (server): modes scene-media and review (always answer; over a cap / free mode -> no vision, no queue, aiPaused); clip-judge body up to 320 KB; config reports judge gate + sourcing; plan/revise/data plans carry plan.esStyle (director.v3StyleOf); new event types style, scene_media, media_swap, review, ready.
- _reel-director.js: V3_STYLES (Game Tape, Stat Card, Receipts, Hype Cut; ReelES.STYLES wins when present), V3_SPEC (photoCard, statTiles, dotGrid, streak, rankTile, tagPill, clipLabel + per-beat subject), cleanV3Block, number/dots upgraded to statTiles/dotGrid, block not allowed in the style -> statement, subject validated against the sources, data first (Receipts >= 2 data blocks, Stat Card photo card + tiles, else weak -> Sonnet).
- video-ads.js: find-clips accepts `subject` (team from the subject, else the moment as query; full-name subjectHit ranks first); `exports.findClipsFor`. Requests without a subject unchanged.
- New reel-sourcing.js (window.ReelSourcing: mediaFor, candidates, choose, review, picksFor). Not wired into reel-maker.html/js (UI lane).
- Tests: new scripts/test-reel-sourcing.mjs (18); test-reel-quality assign test updated for the gate. test-reel-director, -maker-api, -media, -quality, video-ads/clip tests pass.
- Cost per reel: judge <= $0.03 (was <= $0.10 cap, ~$0.01 typical), photo vision <= ~$0.03 (cached 7 days), review ~$0.001, clip search unchanged per team (<= 2 live searches a reel, was 1) -> flag: a reel with two teams can now cost one extra capped search ($0.06 cap, cached 30 min).
- For integration: add scripts/test-reel-sourcing.mjs to npm test:reels; FEATURE_NAMES / dashboard labels for reels-photo-verify and reels-review; load reel-sourcing.js after reel-clips.js in reel-maker.html (cache key).
## 2026-11-28 — Suhail (Claude, custom-logos lane): Custom logo uploads + personal "My logos" library in Social Media / Newsletter (branch feature/custom-logos)
- Status: committed on feature/custom-logos (base origin/main e4a04a0), not pushed. Migration written, NOT run. $0 AI, no env vars.
- Asked (owner): wherever brand/team logos are used in Social Media or Newsletter, an option to add custom 1:1 logos; uploads saved in the db as a personal library.
- Places covered: the shared logo picker (logo-picker.js) is used by every logo slot, so all got "My logos" + Upload: Player Stat Line and Team Record logo slots, Rankings Table and Ranked List row logos (Social), newsletter infographic logo layers (tour logos, badges, top/bottom logos). Plus a 4th "Custom" option next to ES / Golf / W in Brand & Colors (Social Media and YouTube; it replaces the corner mark and the Quote bottom wordmark with the square logo). Not logo slots: the Newsletter Brand select (colours only), design-request.html (no logo picker).
- New frameup-custom-logos.js (UMD, window.FrameUpCustomLogos): helpers (validation PNG/JPG/WebP/SVG <= 5 MB, names <= 80 + unique, crop math, sort/search, missing-table detection), store (Supabase table + private bucket via the page's own session; storage download -> blob -> object URL thumbs / PNG data URL for the canvas, never public URLs; in-memory fallback with a note when signed out, offline or before the migration), crop dialog (.fcl: square stage on a checkerboard, drag / pinch / wheel / arrow keys, zoom slider, Fit whole logo / Fill square, light + dark previews, name, 1024 PNG + 256 thumb; SVG drawn through <img> from a blob URL, markup never read or inserted). Esc closes only the crop dialog.
- logo-picker.js: chip "My uploads" -> "My logos" (id unchanged): grid by last used, search by name, rename inline (Enter / Esc / blur), delete with an inline confirm (focus on Keep), skeleton, error state + Try again, empty state with Upload, session note; picks return { source: 'custom', customId, src: data URL }; opens on My logos when the current logo is custom or the last pick was; option only: 'custom'. Older IndexedDB uploads still listed ("This browser"). index.html: template logo mode = library ? library : upload; Custom brand option (id + name in localStorage frameup.brandLogo.custom.v1, image re-fetched on load, export waits while it loads, falls back to ES if gone).
- Migration supabase/migrations/20261128120000_frameup_custom_logos.sql: table public.frameup_custom_logos (+ index, unique path, own-folder check, size checks), RLS 4 owner policies + is_es_designer_domain_user(), grants (update only name, last_used_at), triggers frameup_custom_logos_touch (updated_at on rename) and frameup_custom_logos_limit (500 per person), private bucket custom-logos (5 MB, image/png) with 4 per-user folder policies. Safe to re-run; undo notes in the header.
- Tracking: FrameUpTrack category 'open' (the DB check allows no 'upload' category), actions custom-logo-upload / custom-logo-use, label = logo name, meta asset custom-logo. Exports themselves go through the existing recordDesignExport path.
- Tests: new scripts/test-custom-logos.mjs (10), new scripts/check-custom-logos.mjs (49 checks, real index.html, Supabase REST + Storage mocked by CDP interception: upload -> crop -> 2 objects in the uid folder + row -> placed (1024 px) -> export pixels + untainted; My logos thumb, selected tile, rename PATCH, delete confirm + DELETE + storage remove; SVG Custom brand logo (script never runs, external image never fetched) in the export; reload restores it via authenticated download; missing table -> note, this-tab upload placed; bad type / > 5 MB; dark; 375). test-logo-library, test-usage-tracking, test-tour, inline-syntax ok. Cache keys logo-picker.js / logo-picker.css / frameup-custom-logos.js -> 20261128-logos1. Release note 2026-11-28-custom-logos.
- Unverified: the real Supabase table/bucket (migration not run; RLS and storage policies untested live), Safari/Firefox (SVG without width/height uses a 1024 square working size), touch pinch on a real phone, screen readers.

## 2026-11-28 — Suhail (Claude, tote-drag lane): Move / resize the design on the tote photo (branch feature/tote-drag)
- Status: committed on feature/tote-drag (base origin/main 14737cc), not pushed. Files: merch-canvas.js, merch-print.js, merch.js, merch.html (cache keys merch-print.js / merch-canvas.js / merch.js -> 20261128-totedrag1), netlify/functions/merch.js, scripts/test-merch-canvas.mjs, scripts/test-merch-v3.mjs, scripts/check-merch-ui.mjs (+ this entry). $0, no env vars, no AI.
- merch-canvas.js: new map kind 'proj' when MerchPrint.photoGeometry(...).projective (the tote): every canvas <-> inches step uses its toCanvas / toInches; the overlay is the design box's 4 projected corners, drawn as an SVG polygon (the box element is only the bounding frame, pointer-events off; the polygon is hit-tested as the quad, so a press in the frame outside the quad falls through to the stage / zoom), a handle on each corner, resize worked out in inches from toInches(pointer) and projected back (opposite corner held), centre snap to the projected (slanted) centre line with the guide rotated to it, focus ring = the quad's stroke (the site's rectangular focus outline is suppressed on the quad only). Exposed quadToCanvas, pointInQuad; ctl.quad() / ctl.state() for checks; MerchUI.canvas getter in merch.js for the UI check.
- Hard goods: the engine only shrinks them, so the canvas caps their scale at 100% (applies to the close-up of posters / stickers / mugs too; before, dragging past 100% did nothing). They move only on a projective photo (the tote); close-up of hard goods stays size-only and now keeps a saved xIn / yIn instead of zeroing xIn.
- Vertical moves: NEW fit.yIn (hard goods only, not mug, not apparel): the design's shift down from where layout() centres it, clamped inside SAFE_IN (tote: the whole 10 x 10 in area; poster trim / sticker cut kept). Chose a new field over honouring fit.topIn on hard goods so a topIn saved on a tee (or set by AI) never moves the design on the tote. render() / renderLogo() byte-identical without yIn (test-merch-v3 Chrome guard passes); fitOf returns { scale, topIn, xIn, yIn }. Server shapeFit / bigger-smaller keep yIn like xIn.
- merch.js getView: dropped `&& BLANK_INFO[kind()]?.apparel` from calibrated (uncalibrated and back photos still give no overlay: mapFor's calibration + side checks).
- Tests: test-merch-canvas 15 (was 10): projective round-trips at 3 sizes = photoGeometry, quad vs box, pointInQuad (inside / outside / either winding / frame corners outside), corner resize in inches keeps the opposite corner (pure and through the engine, 0.02 in), clampFit with baseX/baseY/safeIn keeps the tote design inside 10 x 10 and the print checks pass. test-merch-v3 +1 (yIn: 1 in = 150 px, inline ES mark moves with it, clamps to the area, checks pass, topIn ignored on tote, poster trim, apparel and mug ignore yIn). check-merch-ui (real merch.html, tote via Publish then back to Design): projective overlay, SVG quad on the projected corners (<= 1 px), perspective shape, overlay corners vs photoMock's ink (ink mapped back to inches, extremes projected) <= 3 px (0.87 / 0.68 / 0.68 px at start / after move / after resize), drag moves right+down (xIn 1.01, yIn 2.8), stays inside, checks pass, se-handle resize 1 -> 0.84 with the nw corner held 0.10 px, outside-quad press ignored, ArrowUp 0.1 in, 0 resets, + stops at 100%. Mutation: the old linear mapping fails the ink check (46 px). run-suite merch: 12 ok (check-merch-canvas still skips without its scratch harness). inline-syntax ok.
- Looked at: headless Chrome on the real Oyster tote photo (imgproxy), light + dark, hover / mid-drag / mid-resize (size tag) / Shift snap guide.
- Unverified / notes: touch pinch on the tote (same code path as apparel, not driven here); Safari; the stage photo draws the tote design without the inline ES wordmark (thumbSpec has no logo; pre-existing), so the overlay matches the stage, while the print (logo inside) centres design + wordmark and then applies the same yIn shift; the netlify server lane's AI may still emit topIn for totes (ignored there, as before).
## 2026-11-26 — Suhail (Claude, tote-cal lane): Merch tote mockup on Fourthwall's real tote photo (branch feature/merch-tote-cal)
- Status: committed on feature/merch-tote-cal (base origin/main 9f73935), not pushed. Files: merch-print.js, scripts/test-merch-v3.mjs (+ this entry). render() / renderLogo() byte-identical (Chrome guard).
- The tote (pro_367) has one photo per colour (Oyster, Black; same shot, angled ~30 deg, front strap hanging over the panel). Calibrated it as a flat panel in perspective: new MerchPrint.PHOTO_QUADS[templateId][photoIndex] (kept apart from PHOTO_AREAS, whose entries all carry the body cylinder) with face { in [15,16] inches (panel taken as 15 x 16 in, not measured), 4 photo corners }, centre [7.5, 8] (10 x 10 in area centred), torso (bag outline) and cover (the strap, cut out with an evenodd clip so it hangs over the ink). A homography (Heckbert square-to-quad + inverse) maps the area; photoMock warps the flat print per pixel (inverse map, premultiplied bilinear) and the realism pass (lighting, texture, absorption) runs unchanged (flat panel: no cylinder-side displacement boost). photoCal / photosFor / photoGeometry read both tables; photoGeometry on a quad returns projective: true, quad (4 canvas corners), area = their box, exact toCanvas / toInches. photoRect on a quad = the box. TEMPLATE_KIND.tote, PHOTO_HERO.pro_367 = 0, MAIN_INCHES.pro_367 10 x 10 added.
- preview() (flat drawn mockup) threw for kind 'tote' and the merch7 tops (MOCK had no shape): added a tote shape; tops borrow the tee's. So the flat fallback no longer leaves the stage empty.
- NOT done (other lanes): merch.js only offers photos for apparel (photosOf and paint gate on BLANK_INFO[k].apparel, tote apparel:false), so the page still won't open the tote photo until that gate allows calibrated non-apparel templates (e.g. MP().photoCal(templateId) truthy). merch-canvas.js maps quad cals through photoGeometry's area with one k (no body), so a move/resize overlay on the tote would be ~15% short; it should use photoGeometry toCanvas/toInches when projective. Non-apparel layout ignores the bag colour, so a Black tote shows the design as printed for white (honest, but dark ink can vanish).
- Tests: test-merch-v3 +7 node checks (quad convex/clockwise, near edge taller, every sampled area point inside the bag outline, strap covers < 30%, area centre = measured corners' diagonal crossing, photoGeometry round-trip at 720/1600/2000 and straight lines stay straight, photosFor both colours + back not drawn, photoMock refuses back / unmeasured) + Chrome: tote ink inside the projected design box, none on the strap (mutation-checked), realism at 1600, preview() for tote / longsleeve / tank. run-suite.sh merch: 12 files ok.
- Unverified: the panel size (15 x 16 in assumed) and the area's vertical position vs Fourthwall's own tote mockups; strap outline measured by eye (edges within a few px).
## 2026-11-28 — Suhail (Claude, Agent TRENDS): NBA, WNBA and NASCAR as first-class Trends sports (branch feature/trends-nba-wnba-nascar)
- Status: committed on feature/trends-nba-wnba-nascar (base origin/main 9f73935), not pushed. No AI added ($0), no env vars, no migration.
- Feed (netlify/functions/trend-design.js): new categories `nba` / `wnba` / `nascar` (labels NBA, WNBA, NASCAR; Others stays last), all three in CORE_SPORTS (rank and esFit like golf/tennis; no newsletter brand). Own Google News searches, 1 day (SOURCES) and 2 days (SOURCES_2D), fetched in parallel with the existing 6 s timeout and caches: NBA `NBA OR "NBA Cup" OR Lakers OR Celtics OR Knicks OR Warriors OR Thunder`, WNBA `WNBA OR "Caitlin Clark" OR "A'ja Wilson" OR Unrivaled`, NASCAR `NASCAR OR "Cup Series" OR "Xfinity Series" OR "O'Reilly Auto Parts Series" OR "Truck Series" OR "Daytona 500"`. 1d board: 10 sources (was 7); 2d: 7 (was 4).
- Classifier: RULES.nba / wnba / nascar (league words 6, unambiguous team names 4-5, everyday nicknames Heat/Magic/Jazz/Kings/Rockets/Spurs 2, stars 5; NASCAR series, races, tracks, teams and drivers); NBA/WNBA/NASCAR words removed from `others` (Tottenham added there so "Spurs" soccer stays Others). Context words per sport.
- Team detection: NBA (30) and WNBA (14) from logo-library-data.js (logo = assets/logos/<league>/<abbr>.webp, the editor's library files); WNBA nicknames that are everyday words (Sky, Storm, Fever, Liberty, Aces ...) match only by full name, NBA "Magic" only as "Orlando Magic". teamFor now picks the team named FIRST in the headline (was: longest name), for every sport. NASCAR: keywords only (no driver/team list in the repo).
- Consistency: trends-logic.js SHORT, league-logos.js (nba/wnba reuse assets/logos/leagues/*.webp, nascar = neutral tile labelled NASCAR; `src` override), merch.js SPORT_LABEL (moments chips, sport filter, Brainstorm room; exported in _test), _trend-context.js SPORT_OF (Generate's "Sport:" line), reel-maker.js comment (its OTHER_LEAGUES fallback kept). Video Ads unchanged: it still filters to NFL/CFB/MLB (AD_SPORTS). Cache keys: league-logos.js -> 20261128-nba1 (generate, design-system, reel-maker, video-ads), trends-logic.js -> 20261128-nba1 (generate, index, merch).
- Tests: test-trend-design (30 classifier cases + section 7: categories/labels/core, 1d+2d sources, fixtures for the three searches, NBA from the general Sports feed is NBA, team + logo for NBA/WNBA, none left in Others, chips counts, topPicks maxPerSport 2, 2d fetch count); test-merch-ai (+1: SPORT_LABEL, moments labels/chips, nascar/wnba sport filter). Release note 2026-11-28-trends-nba-wnba-nascar.
- Live check 2026-11-26 (curl, no keys): each new 1d search returned 100 items (Google's cap); NASCAR 2d also 100. Late November is NASCAR's off-season: the stories are season reviews and 2027 news. Live build of this branch (no AI): 1d board 16 stories in every category incl. nba/wnba/nascar, cold build ~7.6 s vs ~6.6 s on main; 2d board 16 each for nfl/cfb/mlb/nba/wnba/nascar. One 2d run right after several back-to-back builds came back nearly empty with no source marked failed (looks like Google throttling with an empty 200): watch for it, more sources means more requests per rebuild (still once per 10 min per instance).
- Unverified: the board in a browser (layout of 9 chips at phone width); the NBA/WNBA league mark tiles on the white tile background.

## 2026-11-28 — Suhail (Claude, Agent REALISM): Merch photo mockups: printed-ink realism, zoom width, mid-chest default, fit.xIn (branch feature/merch-realism)
- Status: committed on feature/merch-realism (base origin/main ef23bf2), not pushed. Files: merch-print.js, scripts/test-merch-v3.mjs (+ this entry).
- High-res: photoMock option `width` (default the canvas width, capped at 2000; the canvas is resized). Fourthwall's imgproxy photo URLs are signed over their options: swapping `w:720` for `w:1600` / `w:1440`, dropping it or adding `dpr:2` all answer 400 (checked 2026-11-28 on the tee template), so big renders upscale the 720 px photo with imageSmoothingQuality 'high'; calibrations are fractions and scale. Photo cache still keyed by URL.
- Realism (photoMock only; render / renderLogo untouched): the ink is drawn sharp and softened as one layer (fixes hairline seams between the 48 wrap strips that showed at 1600 px; blur 0.3/0.4 px + 0.3 px per extra upscale), then shaded per pixel: knit texture = photo minus blur (stronger for light ink on dark / heather), lighting = smoothed luminance vs the fabric's lit level (multiply on light shirts, damped + screen crests on dark), absorption (7% desaturation, every ink leans 4.5% toward the measured fabric colour, black on light shirts lifted), premultiplied bilinear displacement along the fold gradient (stronger toward the torso sides, radii scale with the upscale), faint fixed grain overlay when upscaled > 1.2x. Headless Chrome: 720 px ~5-19 ms, 1600 px ~26-56 ms per photoMock.
- Placement (owner: designs sat too high): default apparel top (fit.topIn null) now puts the design's centre ~37% down the print area, top clamped 2.5 in (14% on small areas) .. 3.25 in (MerchPrint.MID_CHEST); was min(1.75 in, 12% H). The 'From the top' slider (fit.topIn) still overrides; Reset returns to it; scene.designIn.top gives the slider its start (merch.js DEFAULT_TOP_IN 1.75 is only a fallback). Print PNGs of designs with no saved topIn therefore move down; with an explicit topIn they are byte-identical.
- New for the drag/resize lane: concept.fit.xIn (design centre's offset from the print area centre, inches, + = viewer's right; fitOf -> { scale, topIn, xIn }, clamped to +-10 then to the print area / safe edge / mug face in layout()); scene.designIn adds left and x. MerchPrint.designBox(concept, spec) -> { x, y, w, h } inches from the print area's top-left. MerchPrint.photoGeometry(templateId, photoIndex, canvasW, canvasH?, { inW, inH }?) -> { calibrated, side, inW, inH, ppi, area {x,y,w,h} canvas px, toCanvas(xIn, yIn), toInches(px, py) } using photoMock's wrap math. Note: netlify/functions/merch.js normalises fit to { scale, topIn } and drops xIn on AI refine (server lane).
- Tests: test-merch-v3 adds placement / xIn / designBox / photoGeometry checks and a Chrome block (skipped without Chrome): photoMock({ width: 1600 }) -> 1600 x 2133 with realism, width capped at 2000, the ink lands where photoGeometry(designBox) says (+-3 px), render() and renderLogo() PNGs byte-identical to origin/main's merch-print.js for a fixed concept with explicit fit (MERCH_PRINT_BASE=<ref> to compare elsewhere, MERCH_PRINT_CHANGED=1 to skip). All merch test files + check-merch-ui pass.
- Unverified: Safari (canvas filter blur skipped there, so no softening); real-device timing; whether 3.25 in reads as mid-chest on the hoodie / long sleeve photos (checked on the tee front only).
## 2026-11-27 — Suhail (Claude, merch polish lane): Design rail polish, zoom viewer, making state, filmstrip, angle strip (branch feature/merch-rail-polish)
- Status: committed on feature/merch-rail-polish (base origin/main ef23bf2), not pushed. Files: merch.css, merch.html, merch.js (markup/rendering; zoom viewer is new UI), scripts/check-merch-ui.mjs. Cache keys merch.css / merch.js -> 20261127-polish1. No server, engine (merch-print.js) or API changes; $0 cost.
- Rail: Continue to Publish now reads as a filled brand primary (page-scoped `--es-btn-primary-bg/-ink` on .mx-page; the shared button system still owns rim, shape, motion, disabled). TRADE-OFF: every es-btn--primary on merch.html (Create designs, Create on Fourthwall, Quick "Create hidden", ad download) is brand-filled, unlike the white-fill primary on other FrameUp pages. Quick publish stays secondary; the "Your words · …" line is quiet meta under both. Action card 16px padding, flush sticky top (no content peeking above).
- Text & pills: colour dot 24px round with ring; Big/Mid/Small aligned with the input; ↑ ↓ × are 28px SVG icon buttons, hover/focus-visible only, disabled faded. Colours: "Tee colour" + chosen name on one row, Fourthwall note as a hint; tee and pill swatches share one 32px round language (pill swatches keep "Aa"); Team / ES / Custom rows share a 64px label column; colour well and hex field 36px. Layout: 2-col grid, labels on one baseline, 36px controls; Reset layout is a matching secondary button (undo icon). Extras: count only in the summary; each extra is a card (type + ×, selects in a 2-col grid, es-select); disabled add chips dashed + title + sr-only reason ("needs a number in your story"). Focus-visible rings on every rail control; Publish section labels no longer all-caps.
- Making (owner glitch report): angle strip and old caption hidden while making / empty; rail aria-busy, dimmed, folds inert (action card stays live, Continue keeps its label disabled, one status line); New set disabled; skeletons 112px, never under New set.
- Filmstrip: one scrolling row (.mx-filmrow) with New set as the last tile, snap, edge fade while it scrolls, selected tile scrolled into view on ←/→; labels up to 2 lines + full name tooltip; Variation / Extras badges moved under the art; thumbnails pad 0.12 -> 0.10 (closeup already fits the design box; a wide banner is still short in a portrait tile — engine framing, not changed).
- Idea box: THE IDEA label, idea in ink clamped to 2 lines, angle in ink-2 on its own line, More/Less toggle when long.
- Angle strip: equal 56px tiles, picked = inset 2px brand ring + bold label (no size change), unique labels (side photos use the template's view: "3/4 front" / "3/4 back"; repeats get " 2"), blue dot removed in favour of tooltips ("design shown on this photo" / "photo only"), calibrated thumbnails show the design (photoMock at 144px, cached by design key), strip centred, 12px gaps.
- Zoom viewer (owner request): zoom button in the stage bar + click on the stage image opens a modal dialog (#mx-zoom): 1x-4x via +/− buttons, wheel and ctrl+wheel pinch, double-click, drag / arrow-key pan, 0 resets, Esc / × / backdrop closes, focus returns to the zoom button; angle strip works inside; renders at width 1600 via paint(..., { width }) and passes `width` to photoMock (engines without it just draw at the larger canvas, softer); spinner while the larger render draws; reduced motion respected.
- Tests: node scripts/check-merch-ui.mjs 673 checks pass (was 561): primary filled, round dots ≤ 28px, icon sizes, Layout baseline, Reset matches, Extras count once, swatch sizes, label column, rail overflow at 1024 / 1440, extra card, disabled chip reasons, making-over-a-set (strip/caption hidden, skeletons vs New set, rail busy, Continue label), filmstrip overlap / badges / labels, angle tile sizes / unique labels / centred / design thumbnails, zoom open / hi-res / +/− / keys / drag / reset / pinch / angle / Esc / focus / stage click. inline-syntax ok.
## 2026-11-28 — Suhail (Claude, Agent STYLES): Merch Designs: 20+ styles a brief (branch feature/merch-styles)
- Status: committed on feature/merch-styles (base origin/main ef23bf2), not pushed. Owner: "I need minimum 20 different styles here, add more, let's spend more creds if needed."
- New `merch-styles.js` (UMD, window.MerchStyles; needs MerchPrint): 33 named ES layouts (25 pills-only + 8 Pro with elements): stacked words, centre stagger, big + mid, wide banner, team knockout, compact chest, bold & big, lead-in, team tee, pyramid, funnel, three-tone, team mono, mono ink, dark tee (white tee when yours is dark), hero word, signed quote, name first, tower, word pairs, two-line banner, colour pop, pocket print, back print, big / mid; Pro: number behind, rule frame, icon on top, patch, ticket, number on top, icon badge, crowned. `expand(concepts, { mode, min: 20, max: 28, garment, sport, source })` keeps the AI concepts first (source 'ai'), then styles round-robin over the first 3 non-core concepts with at least 2 words (source 'style', label, why, variantOf), deduped by a print signature (resolved colours on the tee, align, fit, garment, elements), every design through MerchPrint.checks on its own tee (errors dropped), Basic never gets elements, number styles only when the design has a 1-2 digit number, words never change ("— Name" inside a big row becomes its own small row). No AI, ~2 ms.
- Server (netlify/functions/merch.js conceptsMode): Pro 10 concepts (Sonnet, maxTokens 12000, 120 s), Basic 6 (Haiku, 7000, 60 s), each told to use a DIFFERENT style from `MerchGuidelines.STYLE_NAMES` (name in "label"); allowCutoff + `partialItems(text, 'concepts')` + `partialPlan` keep the complete concepts of a cut-off reply. LIMITS concepts 10 / basicConcepts 6 / proConcepts 10. Guidelines VERSION 2026-11-28-styles1 (AI cache keys roll over).
- Cost: Pro ~$0.03-0.04 a run (was ~$0.02 for 6; cap $0.13 at 12000 tokens), Basic ~$0.001 (cap ~$0.004). Styles are free.
- NOT in this branch (page lanes): script tag, the expand() call after concepts arrive, filmstrip chips All / AI picks / Styles, AI_MODES hints — snippet in scratchpad styles-integration.md. vercel.json api/merch.js maxDuration is 120: raise to 200-300, or a Pro run that times out leaves no time for the Basic fallback.
- Tests: new test-merch-styles (22: >= 22 styles, UMD, 4 briefs x Basic/Pro x white/black tee >= 20 unique print-valid, number rule, signatures, shapes); test-merch-ai 24 (6/10 counts, maxTokens, named styles, cut-off salvage). `run-suite.sh merch` + ai-guardrails/free/weekly all OK. Contact sheets (headless Chrome, MerchPrint.closeup): scratchpad styles/sheet_pro.png, sheet_basic.png.

## 2026-11-27 — Suhail (Claude): Merch copy call gets room (main)
- Live usage log: 5 of 17 merch-copy calls on 2026-11-26 failed (ok=false, 0 tokens) — the same cut-off as moments (the gateway throws at max_tokens; the page fell back to code titles/descriptions). maxTokens 700 → 1600, timeout 25 → 35 s (title + description + adLine). Cost unchanged per call (output tokens only as used).

## 2026-11-28 — Suhail (Claude, Agent PROD): Merch7 products, multi-colour, photo angles (branch feature/merch7-products)
- Status: committed on feature/merch7-products (base origin/main 33d8ac6), not pushed. Pairs with feature/merch7-ui-ads (page) and feature/merch7-mockups (engine); integration on release/merch7. Contract: merch7-contract.md (scratchpad).
- New blanks (verified 2026-11-26 with public, no-key GET /product-templates/search/{q} + /product-templates/{id}; DTG, supportsBackendRendering, min order 0): longsleeve pro_6ae602fcb22447bfbc (Gildan Ultra Cotton LS, $14.79, front_large 2250x2700, sleeves for the logo), crewneck pro_14kNy0EJQkqopY-Z9Pm41A (Gildan Classic Crewneck, $18.79, front_large 2250x2700, sleeves), tank pro_xPL7YjOBRQWVL50Im8eKAA (Bella+Canvas Jersey Tank, $14.20, front 1800x2400, logo inside), youth pro_ODh_gv0ESl6jIcRfvSww0w (Gildan Youth Classic Tee, $9.69, front 1500x1800, logo inside), tote pro_367 (Econscious Eco-Friendly Tote, $15.56, front 1500x1500 FULL_REGION, logo inside). Each has one checked alternate id, a snapshot (10 colours max) and `methods: ['DTG']` so the search fallback skips DTFX / embroidery twins. Suggested prices (merch-rules.js BLANKS): 34.99 / 44.99 / 27.99 / 22.99 / 24.99 (owner to confirm).
- Photos: templates reply colours are now { name, hex, base, photos: [{ url, angle, index, view?, sampleArt? }] } with every photo (up to 8) in Fourthwall's order. Fourthwall gives no angle label (photos[] = { url, designOverlay: null }, encrypted imgproxy URLs), so angles come from _merch-templates.js PHOTO_ANGLES: the order per template id, checked by eye on two colours of every curated template (same order in every colour). Unlisted templates: photo 0 = front, the rest 'unknown'. Sticker photos carry Fourthwall's sample art (sampleArt: true). Snapshot photos (every photo per snapshot colour) in netlify/functions/_merch-template-photos.js (generated from the public reads). BREAKING for the page/engine: photos were url strings; UI/MOCK own the string-or-object handling.
- Multi-colour: create / preview take `colors: [name…]` (1-12, exact template names any case, deduped; a wrong name is a 400 'colors', never a silent swap); ONE Fourthwall product with all of them; optional `sizes` checked against the template (omitted = Fourthwall default). Price base = the dearest chosen colour's base (each colour's cheapest available size); profitMargin = retail - base. Reply adds `colors`; history `color` = "White, Black, Red" (no new column); copy accepts `colors` for its suggestion. Legacy `color` bodies unchanged. Templates reply adds `multiColor`. MerchRules adds MAX_COLORS, baseForColors, priceForColors.
- Migration (NOT run): supabase/migrations/20261128090000_frameup_merch_blanks.sql widens the `blank` checks to the ten kinds. Until it runs, history for a new blank falls back to memory (the product is still created).
- Tests: new scripts/test-merch-products.mjs (11: new blanks, snapshots vs fixtures, angles, fallback labels, multi-colour create/preview/copy, colour/size validation, DTG-only search fallback, rules helpers, template reads carry no auth). test-merch (all ten blanks), test-merch-ai (photos up to 8, objects) updated. Fixture fourthwall-blank-templates.json: five new templates + photos. run-suite merch ai- usage reliab: 15 files ok.
- Unverified: a real create with several colours (shape is Fourthwall's documented `colors: string[]`, same field as the one-colour create proven on the shop); PLACEMENT_ID largeCenter on the new blanks (proven on the tee only); Fourthwall's default sizes when `sizes` is omitted with several colours. Cost: $0 AI; 5 more public template GETs per 24 h.

## 2026-11-28 — Suhail (Claude, Agent MOCK): Merch7 mockups: every model photo, fabric realism (branch feature/merch7-mockups)
- Status: committed on feature/merch7-mockups (base origin/main 33d8ac6), not pushed. Files: merch-print.js, scripts/test-merch-v3.mjs. render() / renderLogo() (the print PNGs) unchanged.
- PHOTO_AREAS is now keyed by template id -> photo index (Fourthwall's order; every colour is the same shoot re-coloured, checked on all colours). Calibrated (by eye on the 720x960 photos, real print size from px-per-inch, body-cylinder wrap, torso clip): tee pro_Vv1XdaPMSdm6jZ5pj24NCQ 0 front, 1 three-quarter (chest visible), 3 back; hoodie pro_380 0 close front (her arm covers the left of a wide print: clipped, never the default), 1 back, 2 full-body front (default); long sleeve pro_6ae602fcb22447bfbc 0, 3 back; crewneck pro_14kNy0EJQkqopY-Z9Pm41A 0, 1 back; tank pro_xPL7YjOBRQWVL50Im8eKAA 0, 1 back; youth pro_ODh_gv0ESl6jIcRfvSww0w 0, 1 back (flat lays). Not calibrated: back three-quarters with an arm across, detail close-ups, the tote (angled product shot) -> no design drawn. Sleeve logo spots (wearer's left sleeve, rotated along the arm) on every front model photo with sleeves; none on back photos.
- New: MerchPrint.photosFor(colors, garment, templateId, { region }) -> [{ url, angle, index, calibrated, side, primary, color, sampleArt? }] (accepts string or { url, angle, index, view, sampleArt } photos; calibrated only for the print side; sampleArt never); photoMock options photoIndex / angle / sampleArt / realism / plain (plain: uncalibrated photo drawn as is, { drawn:false, caption }); otherwise null on an uncalibrated photo or the wrong side. photoFor also returns index. photoRect, photoCal, logoCorners, PHOTO_HERO, PHOTO_ANGLES (same order as PROD's), TEMPLATE_KIND exported.
- Realism: the design + logo go on a layer (0.3-0.4 px soak blur), then shaded with the photo's luminance under the ink (multiply-style on light shirts, softer + screen highlights on dark, 1-1.5 px displacement along the smoothed fold gradient, 7% fabric show-through). 10-28 ms shading, 11-24 ms per photoMock at 720 px (Chrome). Needs CORS (Fourthwall imgproxy sends Access-Control-Allow-Origin: *); without it the plain composite (multiply only on near-white shirts, so white ink no longer vanishes on red/grey).
- Tests: test-merch-v3 22 (guards for every calibrated photo: logo corners inside its sleeve outline, print on the torso, real-size height, photosFor/photoCal, photoMock never draws on uncalibrated photos); run-suite.sh merch: 8 files ok.
- Unverified: placement against Fourthwall's own live mockups (no ground truth in the API; measured from body proportions); Safari canvas filter (blur is skipped where unsupported); calibrations assume Fourthwall keeps the photo order.
## 2026-11-27 — Suhail (Claude, Agent UI): Merch7 page: Make an ad, cleaner flow, model / angle switcher, multi-colour publish, new blanks (branch feature/merch7-ui-ads)
- Status: committed on feature/merch7-ui-ads (base origin/main 33d8ac6), not pushed. Pairs with feature/merch7-products (PROD) and feature/merch7-mockups (MOCK); integration on release/merch7. Contract: merch7-contract.md (scratchpad). Files: merch.html, merch.css, merch.js, merch-demo.js, scripts/check-merch-ui.mjs, NEW merch-ads.js.
- Make an ad (merch-ads.js, window.MerchAds): dialog #mx-ad from Publish ("Make an ad" card under the mockups), the live panel and Your merch rows ("Ad"). Feed 1080×1350, story 1080×1920 (story safe zones), carousel 3–5 slides (hero + swipe, design close-up, other colours / calibrated angles, Shop now slide). Drawn by FrameUpCompose.render (Generate's Creative renderer, lazy-loaded: ES pills, ES fonts, team mist at 90%, ES mark top-right); palette = the design's team colours. Options: lead image, ad line (≤ 48, checked: no official / licensed, banned words, numbers only from the design / story), price, Shop now, product link, QR (own QR encoder, byte mode ECC M v1–10; the check reads it back with Chrome's BarcodeDetector). Downloads: PNG, carousel .zip, all sizes .zip (frameup-zip.js). Images: Fourthwall live mockups (one per colour) + FrameUp photo mockups per colour + calibrated angles + close-up; images that fail CORS are dropped, never drawn tainted.
- Ad line cost: no new AI call. Order: copy.adLine (if the server adds it) → first sentence of the AI copy description already loaded in Publish (cached) → code line per collection. Server addition proposed to PROD: add "adLine" (≤ 48 chars, same rules) to the copy JSON in the same Haiku call.
- Flow clean-up: Publish lead text says what's pre-picked; Description, Print area, ES logo and Shop collections moved into a closed "More options" with a one-line summary; blank grid auto-fills (10 blanks, short names); live panel says the next step; "Quick publish" (admins: status.canPush) under Continue to Publish: dialog with product / colour / suggested price / sizes / logo, rights list + tick → Publish's normal create path (no preview round trip), created hidden; "Change details" opens the full form.
- Multi-colour: colour chips in Publish when template.multiColor (design colour fixed first, up to 12); preview / create / copy send colors:[…] (color kept); a FrameUp preview per colour under the stage (pick one to see it big); mockups grouped by colour (Publish + live); base = highest base of the chosen colours; reply colors read back.
- Model / angle switcher (#mx-angles under the Design stage): MerchPrint.photosFor(colors, garment, templateId, { region }) when present (opens on primary; sampleArt photos hidden), else PHOTO_AREAS by template id / index, else photo 0 of the merch6 calibration. Design drawn only on calibrated photos (photoMock gets photo, photoIndex, angle, templateId, realism); others show the plain photo + "The design is shown in Fourthwall’s mockups." Photos as strings or { url, angle, index }.
- New blanks: longsleeve, crewneck, tank, youth, tote (labels, icons); logo inside the print when template.logo === 'inside' (tank, youth, tote) or not apparel.
- merch-demo.js: tee / long sleeve / crewneck / tank / youth / tote from PROD's real snapshot (real Fourthwall photo URLs with angles; tee White keeps string photos), multiColor, colors validation (400 'colors'), per-colour mockups, copy description with an AI-style first sentence.
- Tests: check-merch-ui 561 checks (was 405): merch7 flow at 1440 light + dark and 1024 (angles, Quick publish, ads from live / Publish / list, line checks, story 9:16, carousel 3–5, QR read-back, PNG + zip bytes, colours, per-colour previews, grouped mockups, new blanks, logo inside); AUDIT audits an open dialog on its own. Also passes with MOCK's merch-print.js + PROD's merch-rules.js dropped in (not committed). run-suite merch OK.
- Cache keys: merch.css / merch.js / merch-demo.js / merch-ads.js → 20261127-m7.
- Unverified: real Fourthwall CORS on imgproxy / mockup images for the ad canvas (failing images are skipped); real multi-colour create on Fourthwall; real AI copy first sentences as ad lines.

## 2026-11-27 — Suhail (Claude, Agent SERVER): Merch Brainstorm room, server (branch feature/brainstorm-server)
- Status: committed on feature/brainstorm-server (base release/merch6 b7214ad), not pushed. Pairs with feature/brainstorm-ui (page); integration on release/brainstorm. Contract: brainstorm-contract.md; exact reply shapes: brainstorm-server-api.md (scratchpad).
- New modes on POST /api/merch: brainstorm-open { trend?, content?, designMode } -> { session, context, created, cost }; brainstorm-get { sessionId, withContext? } ($0 polling, extra to the contract); brainstorm-turn { sessionId, prompt? | action?, designMode } -> { lines, note, session, designMode, fellBack?, dropped, truncated?, cost }; brainstorm-line { op: star|unstar|edit|remove }; brainstorm-add { text }; brainstorm-list (newest 20).
- New files: netlify/functions/_merch-brainstorm.js (modes, context, validation; takes merch.js's rule helpers), netlify/functions/_merch-brainstorm-store.js (Supabase table with an updated_at-guarded read-modify-write, one retry, then 409 busy; in-memory fallback when there is no service key or the table is missing, retried after 10 min; session.storage says which), supabase/migrations/20261127090000_frameup_merch_brainstorm.sql (NOT run: table frameup_merch_brainstorm, key unique (trend id or 'line:' + hash), size checks, RLS select for ES users, no browser writes), scripts/test-merch-brainstorm.mjs (17 tests).
- Context per board, kept 6 h: trend title + related headlines, ES articles (esData.esCoverage, 6 s, soft-fail), live web fact check (aiWebResearch, 1 search, ~$0.011, 12 s, soft-fail, feature merch-brainstorm-context, skipped in free mode / over the cap / switched off). Their text is the corpus for the number and quote checks; corpus stays on the server.
- Turns: Basic = Haiku, Pro = Sonnet (Pro error -> one Basic run, fellBack 'ai'); aiText allowCutoff + partialItems (note read from the cut-off JSON too). Lines: <= 32 chars, <= 6 words, numbers only from the corpus, quote marks only around exact source words, no league marks / official / banned words, deduped against the board (again at write time), rights flags (AI's + quotes, context nicknames, team). Free mode / weekly cap / feature off: no AI, up to 4 code lines from the headlines (source 'code') + a note. Hourly limit -> 429.
- Permissions: anyone stars and adds; edit / remove only the line's author or an admin (is_es_designer_admin). Edits re-checked (AI rules for AI/code lines, person rules for person lines).
- merch-guidelines.js: BRAINSTORM_SYSTEM + BRAINSTORM_ANGLES (VERSION unchanged, so existing AI caches stay). _ai-gateway.js FEATURE_NAMES: merch-brainstorm-context, merch-brainstorm. merch.js: FEATURES.brainstorm / brainstormContext, handler route, header doc.
- Tests: test-merch-brainstorm 17; run-suite.sh merch ai- usage inline reliab trend: 17 files ok (test-merch 44, test-merch-ai 23, v3, sales 18, rules 14, print 29, ai-guardrails, ai-free-mode, ai-weekly-limit, usage-tracking 18, reliability-wiring, check-merch-ui).
- Cost: Basic turn ~$0.001 (worst ~$0.002 at the 1500-token cap); Pro turn ~$0.015 (worst ~$0.03 at 2000 tokens); web check ~$0.011 once per board per 6 h. A 10-turn session: ~$0.02 Basic, ~$0.17 Pro.
- Unverified: real Gateway/web-search replies and timing; real esCoverage results for trend titles; the migration on a real database (run it before sharing boards; until then boards are per-instance memory).
## 2026-11-27 — Suhail (Claude, Agent UI): Merch Brainstorm room page (branch feature/brainstorm-ui)
- Status: committed on feature/brainstorm-ui (base release/merch6 b7214ad), not pushed. Pairs with feature/brainstorm-server (API: scratchpad brainstorm-server-api.md). Files: merch.html, merch.css, merch.js, merch-demo.js, scripts/check-merch-ui.mjs.
- Entry: every moment card has "Brainstorm" ([data-moment-brainstorm], next to What to print); Create shows "Brainstorm from my line" under the prompt card when the brief has 3+ characters (a line board; a moment chip goes along as content.trend context only).
- View #mx-view-brainstorm (state.step 'brainstorm', not numbered; step nav keeps Create current + a "Brainstorm" crumb; Back to moments returns focus to the card's Brainstorm button). Wide: the room fills the window under its title (--bs-h), left 400px = What the AI reads (team colour dots, Trend/ES articles/Web check chips on/off, Headlines/ES articles/Fact check/Nicknames folds, context notes) + Creative partner chat (Basic|Pro mirror of the page switch, turns with ask bubble, AI note, "N new lines" jump, mode badge Basic/Pro/No AI incl. fall-back reason; opening checklist while the first open gathers context; thinking row with step labels + timer; inline error + Try again; 13 angle/tone chips; Enter to send). Right = Line board (filter All/Starred/Mine, sort Newest/Most starred, add your own line ≤ 60, Design all starred (N) as the one primary); cards: live MerchPrint.closeup preview of yourWords(line) in context.palette, Mix pick, star toggle + count (names in the tooltip), text, angle chip (Quick pick for code lines, Own line for person lines), who + AI/No AI + time, why, rights flags, More like this, Design this, edit/remove (own lines; remove also for admins). Mix bar (sticky) appears with picks, Mix 2 with two. Skeleton cards while thinking, New marks on fresh lines. Narrow: one column.
- Shared: polls brainstorm-get every 20 s while open + on focus/visibility ($0); new teammate lines are marked New; edits in progress are never clobbered. 409 busy: retry once, then "Someone else just changed this board — refreshed". session.storage 'memory' → note for admins only.
- Design this: the line + 3 layout variations (MerchPrint.variations), no AI. Design all starred: one Your-words design per starred line (max 12), trend palette, line rights carried into concept.rights, "From the brainstorm" badge + idea line; the brief is set to the first line and the trend chip to the board's trend so New set works.
- merch-demo.js: Packers–Rams snow game board (moment m3 is now the Packers moment, trend t2), seeded with two teammates' lines/stars/turns; every brainstorm mode answered in the server's shapes (open/get/turn/line/add/list, free → code lines, pro-cap fallback, forbidden remove/edit), teammateAdds() for the refresh test.
- check-merch-ui: brainstorm flow at 1440 light + dark (Pro) and 1024 light (Basic), free + open-error states; 405 checks pass. run-suite merch OK; inline-syntax ok.
- Cache keys: merch.css / merch.js / merch-demo.js → 20261127-bs1.
- Unverified: the real server (only its documented shapes via the demo), real first-open timing with the web check, two people on one board live.

## 2026-11-26 — Suhail (Claude): Social editor: cover text drag restored + "Hide reply @mentions" for Multiple Tweets (branch feature/editor-drag-replies)
- Status: committed on feature/editor-drag-replies (base origin/main 1f220c9), not pushed. Reported by the ES social team.
- Lost drag, root cause: 40a8c37 (2026-11-13, "one long right-hand menu on desktop") sets body[data-studio-inspector] to 'all' on desktop, and isCanvasImageEditAvailable() accepts 'all', so photo crop mode is on whenever a background photo is loaded. Its capture-phase pointerdown calls stopImmediatePropagation on every press, and setupCanvasDrag also bailed when crop mode was on, so the pills could never be dragged (still worked with no photo). Fix: canStartTextDragAt(point) (the old template / lock / hit-area guards) + textDragTakesPriority(point): a press on the text drags the text everywhere except the phone Photos tab ('image'); presses off the text still move the photo. Grab cursor on hover (.canvas-wrap.is-text-hover). Position, safe-area clamp and export (textBlockX/Y in drawCanvas) were already intact; default layout untouched, so unmoved exports are identical. No keyboard nudge / Reset position added: there was no focusable text handle or reset control before (Shuffle layout still resets the position).
- Multiple Tweets: "Hide reply @mentions" switch (default on, under Tweet 3) strips the leading run of @handles + the space after them in getMultiTweets(), so preview, export and the payload all use it; middle @mentions stay; a tweet that is only handles keeps its text; stored tweet text is untouched. Remembered per browser: localStorage frameup.multiTweet.hideReplyMentions ('0' off), try/catch. Multi-tweet only has the URL fetch path (no manual text field), so stripping at render covers it.
- Tests: new scripts/check-editor-text-drag.mjs (headless Chrome: drag over a photo moves the text not the photo, export pixel matches the dropped spot, safe-area clamp, off-text press still moves the photo, hover cursor, mention switch on/off/reload; fails 6 checks on the old code) and scripts/test-editor-reply-mentions.mjs (strip helper + wiring). inline-syntax ok; run-suite editor/tweet/compose/canvas group all ok; check-editor-ui 664 states, 0 problems, off-grid 103 (= baseline; the new switch uses 16px padding so it adds no offender).
- Unverified: real touch drag on a phone/tablet (pointer events + touch-action: none, same path as mouse); a real X reply fetched through /api/tweet-oembed (checked with injected tweet text).

## 2026-11-26 — Suhail (Claude): Merch AI replies were being cut off (moments + AI designs), card UI, no hero (main)
- Cause (usage log): merch-moments and merch-concepts calls failed with ok=false, 0 tokens, 8–12 s since ~05:58, while merch-copy (500 tokens, no cache) worked. The gateway throws "The AI reply was cut off" at max_tokens, so long JSON replies were discarded and the page fell back to the heuristic.
- _ai-gateway.js: aiText/anthropicCall take allowCutoff (default false) and return truncated: true instead of throwing.
- merch.js: moments batches of 6, maxTokens 5000, 40 s, allowCutoff + partialItems() keeps every complete item; unusable items are cached as quick picks (no repeat spend). Concepts maxTokens 5000 (Basic) / 8000 (Pro), refine 3000. Heuristic lines never use league marks (no more "NFL" as a line); no line → card says so.
- Page: card shows What to print first (compact rows: pill + angle chip + Design this), then Why it works / Who buys it (AI cards only); quick-pick cards say "Press Refresh for AI shirt ideas". Create screen: hero and the two hint lines removed (owner: no need); sr-only heading kept.
- Tests: test-merch-ai 23, check-merch-ui 282, ai-guardrails/free/weekly, reliability, video-ads/trend/gen tests touching cut-off.

## 2026-11-26 — Suhail (Claude): Merch moments v2 + bigger default designs (branch release/merch6)
- Moments: the live AI scores were being discarded (trend ids didn't round-trip; 24 headlines in one reply), so every card showed the heuristic. Now: short keys (m1…) per batch of 9, two batches in parallel, 2600 output tokens each, unusable answers logged. Each moment returns 3 shirt lines {text, angle} (fan wording allowed; numbers only from the headline; no league marks/"official"/banned words; deduped), why (≤220), audience, timing (now|week|season|evergreen) and collection. Cache keys 'v2:'. Guidelines MOMENTS_SYSTEM rewritten. Haiku, about $0.001–0.002 per refresh, 30-min cache.
- Page: moment cards 2 per row: Why it works (+ timing chip, who buys it), What to print (3 lines as ES pills, each with Design this, which puts that line in the brief and sets the collection), "Quick pick, made without AI" note for heuristic cards.
- Engine: default design width ~0.68 of the print area (~10 in on the tee; was ~0.5); box height 0.7·H; placement warning at 12.5 in. Your words uses one word per pill (two when > 6, long lines when > 8). Owner feedback: type read too small.
- Tests: test-merch-ai moments test rewritten (long ids, keys, lines rules), test-merch-print size test, check-merch-ui 282/282. Cache keys merch.js/css/demo/guidelines → 20261126-merch6.

## 2026-11-26 — Suhail (Claude): Merch studio (merch5) pushed (release/merch5 → main 2efe632)
- Status: pushed and live (merch.js?v=20261126-merch5, merch-print VERSION 2026-11-26-merch5). The ENGINE, UI-STRUCTURE and UI-LOGIC merch5 entries below are in this release; their "not pushed" lines are superseded.
- Integration fix: Design shortcuts listen on window in the capture phase so "/" focuses Ask AI instead of app-shell's search.
- check-merch-ui 276/276; full suite 146 files, only the 3 accepted failures. Live: merch assets 200 (incl. new merch-palette.js), api/merch 401 unsigned.
- Unverified live: real Fourthwall photos at the new stage size, custom-colour pills through a real create, 1024 with a collapsed sidebar.

## 2026-11-26 — Suhail (Claude, Agent ENGINE): Merch5 engine: ES pill spacing, black + hex pill colours (branch feature/merch5-engine)
- Status: committed on feature/merch5-engine (base origin/main 2e0ccf4), not pushed. Pairs with feature/merch5-ui-structure and feature/merch5-ui-logic; integration on release/merch5. Contract: merch5-contract.md (scratchpad), plan can-we-plan-on-witty-spark.md.
- ES pill spacing (`merch-print.js` stackRows): a row with the same box colour and knockout as the row above advances by that row's `FrameUpRules.pillMetrics().step` (overlap = h − step, whole pixels; ~39 px for a big pill on a 150 DPI tee); a different colour advances by h (touching, 0 gap). The fit searches the biggest size whose real stack height fits (step's 1px gaps scale with the canvas, not the type). Rows draw in order. A Pro "between" rule now moves a same-colour second row down by the overlap too. Saved fits get slightly shorter stacks (expected).
- Pill colours: `resolve()` takes `black` and `#RRGGBB` (any case, stored uppercase). An explicit hex fill is never auto-swapped (keys keep the swap); a missing ink on a hex fill uses `pillTextColor`; the `garment` check names the pill and hex ("The custom colour #0C2340 on the "NAVY" pill is too close to the black tee…"). Pills carry `custom: true`.
- New exports: `kitSports`, `kitTeams` (A–Z; Tennis/Golf/Neutral variations keep order), `kitSwatches` (unique backgrounds, ink via pillTextColor with the entry's other pairs, label "Gold pill, purple text", index), `paletteFromKit(entry, index)`, `pillInk(hex, others)`, `ES_SWATCHES` (ES Blue/Navy/White/Black), `boxContrast`, `resolve`; `MIN_CONTRAST` as before. VERSION `2026-11-26-merch5`.
- Server / rules / guidelines: `COLOR_KEYS` / `ROW_COLORS` add `black`; rows accept hex everywhere (concepts, refine, copy, create; bad hex like `#12345` or names like `red` reject the row); fill vs ink compared after resolving when a hex is involved; `concept.paletteFrom {kind: team|es|custom, sport?, team?, index?}` kept (clipped) or dropped. `repairContrast` only changes keys, never a person's hex (refine / code intents). Refine prompt: keep hex rows exactly unless asked. Rule text: "Same-colour rows overlap slightly like the ES editor; different colours touch." `MerchRules.isRowColor` / `rowColor`. Guidelines VERSION `2026-11-26-merch5` (AI cache keys roll over).
- `merch-demo.js`: "We center fans" has a custom red (#E4002B) pill; demo refine keeps hex rows.
- Tests: test-merch-print 29 (spacing exact h − step / 0 gap, knockout, between rule, hex not swapped, low-contrast hex error, kit helpers, demo), test-merch-rules 14, test-merch 44, test-merch-ai 23, test-merch-v3 14, test-pill-rules (merch uses pillMetrics().step), `run-suite.sh merch` all OK on this branch (check-merch-ui on the current page).
- No new AI cost.
- Unverified: visual review of overlapping stacks in a browser at print size; the new page's use of the helpers (UI lanes).
## 2026-11-26 — Suhail (Claude, Agent UI-LOGIC): Merch5 page logic + pill colour picker (branch feature/merch5-ui-logic)
- Status: committed on feature/merch5-ui-logic (base 2e0ccf4), not pushed. Owns merch.js and new merch-palette.js only; pairs with feature/merch5-ui-structure (merch.html/css to the contract ids, adds the merch-palette.js script tag after brand-kit.js + merch-print.js) and feature/merch5-engine (kitSwatches etc., hex/black rows).
- Flow: steps content → designs → publish (+ list); 'setup'/'live' map to 'publish'; back to any done step, forward only when ready; `[data-go]` links anywhere; "Your merch" button with a count badge (#mx-list-count, one light `list` call on load, no sales call). `window.MerchUI` = { state, go, demo, refine, undo, redo, stop, openPop, closePop }.
- Create: prompt card (#mx-text, moment chip with ×, "+ ES story link" toggle via aria-controls, Style select #mx-collection, Basic | Pro #mx-mode `[data-mode]` + #mx-mode-hint, ⌘/Ctrl+Enter); moments grid "Use this" ([data-moment-use]) fills the brief only when empty, sets the chip and sends the trend.
- Design: Create moves to Design at once with the making checklist (#mx-making, Pro-only "Planning the idea", timer #mx-making-time, real completion + check mark) and skeleton filmstrip; Stop aborts the call (AbortController, demo too) and returns to Create with the brief. Stage view toggle (label follows the product), undo + redo (state.history + state.future), print badge → opens #mx-fold-checks and focuses the first error, caption "{title} · Rights: …". Filmstrip `[data-pick]`, #mx-strip-new re-runs the brief (kept as last tile). Rail: Ask AI, folds with live meta, open state in localStorage `mx.folds` (try/catch), Checks fold opens itself on a new error. Extras: Basic locked + #mx-go-pro. Sticky bar blocker "Fix N print checks first". Shortcuts ⌘Z/⇧⌘Z, /, ←/→, T/C, ⌘Enter (never while typing).
- Pill colours (merch-palette.js, `window.MerchPalette`): Sport → Team selects (default from the design's team by ES_BRAND_KIT name), team swatches radiogroup ("Aa", is-light, arrow keys), ES colours, custom colour + #RRGGBB, contrast warning "Low contrast on a Black tee. The pill may not stand out." Design pick: team → `paletteFromKit` + `paletteFrom {kind:'team',sport,team,index}` (+ a Team colours rights item, ack resets); ES/custom → palette.a = hex, b kept if it reads, ink auto. Per-pill popover #mx-pill-pop: row.fill = hex, row.ink = swatch ink / `pillInk`; "Use design colours" resets; Esc / outside click close, focus returns to the dot. Engine helpers feature-detected; fallbacks use ES_BRAND_KIT + FrameUpRules.pillTextColor / contrastRatio.
- Publish: one preview (auto live mockups for admins, "Live mockups out of date." + Update, photoMock fallback, product images after create), tee colour read-only #mx-pub-color + #mx-pub-color-change (→ Design, Colours fold), product switch maps to the nearest template colour with a note, one blocker line #mx-pub-blocker, labelled progress steps + inline Try again, live panel replaces the form (#mx-pub-form) with Publish to shop / Hide, View on Fourthwall, links back.
- Analytics: existing events kept; new `merch` actions step, stop, palette (scope design|pill), undo, redo, go-pro.
- Tests: node --check both files; scratch harness with the contract markup driven in headless Chrome (71/71, no console errors); current merch.html still loads and creates designs. `run-suite.sh merch`: all node tests pass; check-merch-ui fails (old UI check waits for the removed collection chips; UI-STRUCTURE rewrites it).
- Needs the new markup to verify: real layout/styling of the making list, popover placement, fold metas, sticky bar, the Publish form hide, dark mode.
## 2026-11-26 — Suhail (Claude, Agent UI-STRUCTURE): Merch5 page markup + visual design (branch feature/merch5-ui-structure)
- Status: committed on feature/merch5-ui-structure (base 2e0ccf4), not pushed. Files: merch.html, merch.css, scripts/check-merch-ui.mjs. Pairs with feature/merch5-ui-logic (merch.js, merch-palette.js) and feature/merch5-engine.
- One bar: title + #mx-conn | nav#mx-steps (Create / Design / Publish, check mark on done steps) | "Your merch" button + #mx-list-count. No tabs, Basic/Pro moved into the prompt card.
- Create (.ais-page, 800px column inside .ais-wrap): hero "Make fan merch with AI" (gradient word), #mx-prompt.ais-surface (borderless textarea, moment chip, + ES story link, Style select #mx-collection, Basic|Pro #mx-mode + hint, Create designs with AI mark and ⌘↵), notes, "How the AI designs", 3-column moment tiles with skeletons.
- Design: grid stage | 380px rail (340 mid, one column narrow; container queries on the view, since the app sidebar takes a share of the window). Stage with view toggle, undo/redo, print badge, making checklist card (aurora overlay, Stop, timer), empty stage; idea line + filmstrip (112px thumbs, skeletons, dashed New set tile, Edit brief). Rail: Ask AI (ais-surface), 5 folds with meta (Text & pills, Colours with tee swatches + pill palette: Sport/Team selects, "Aa" team swatches, ES row, custom colour + hex + contrast warning; Layout & size; Extras (Pro badge, locked card in Basic); Print checks), per-pill popover #mx-pill-pop (es-menu card, data-pal hooks), and the sticky primary bar at the foot of the rail (so it never covers the filmstrip).
- Publish: preview | 440px form. One preview (#mx-pstage holds the canvas / live image), mockup status + Update, thumbnails; form card (#mx-pub-form): product tiles, read-only colour line + Change + #mx-pub-color-note, print area / logo, listing, collections, rights with required tick, progress (data-prog-steps, retry), sticky action bar (Back to Design, Create on Fourthwall, "Created hidden…", one blocker line). #mx-live replaces the form.
- Light and dark: --mx-* roles flip, stage mid-neutral (#2B2E35), swatch rings keep white and black visible, overrides for theme.css's muted bare p/label/li and dark select/textarea fills. Reduced motion stops everything. Inline SVG sprite (#mx-i-*).
- Cache keys → 20261126-merch5 (merch.css, merch-rules, merch-guidelines, merch-print, merch-palette (new tag), merch.js).
- check-merch-ui.mjs rewritten for the new flow (276 checks). With feature/merch5-ui-logic's merch.js dropped in locally: 273 pass; the 3 failures are a real logic bug: "/" in Design opens FrameUp's search palette (app-shell.js handles "/" first and preventDefaults) instead of focusing Ask AI.
- Unverified: real Fourthwall photo mockups in the new stage sizes; 1024 with a collapsed sidebar.

## 2026-11-26 — Suhail (Claude): Merch MVP pushed (release/merch4 → main 555daf5)
- Status: pushed and live (merch.js?v=20261126-merch4, merch-print VERSION 2026-11-26b). The engine, server (feature/merch4-server) and page (feature/merch4-ui) entries below are all in this release; their "not pushed" lines are superseded.
- Engine: rows touch without overlap (even padding), cap height measured from the font, box-vs-shirt contrast 1.7 with white/black + team-colour text for a lost second colour, outlined numbers pick a readable team colour, Pro elements (number, rule, block, icons), photoMock on Fourthwall's real blank photos (tee calibrated; others fall back to the flat preview).
- Full suite twice (before and after merging Reels 2.0 from main): only the 3 accepted failures. Live: merch files 200, api/merch and webhook 401 unsigned.
- Unverified live: real Pro/Basic AI output and cost, refine via the gateway, the live moments feed contents, auto Fourthwall mockup timing, sleeve-logo spot on the photo mockup (near the chest edge).

## 2026-11-26 — Suhail (Claude, Agent UI): Merch v4 page: Basic / Pro, moments, design studio, live mockups (branch feature/merch4-ui)
- Status: committed on feature/merch4-ui (base release/merch4 3a2d751), not pushed. Pairs with feature/merch4-server (API doc: `designMode` for Basic / Pro).
- Header: Basic / Pro switch (radiogroup, remembered in localStorage `frameup.merch.aiMode`, try/catch); Pro note "Smarter AI (more usage), richer designs with extra elements, chat edits". Studio shows the mode actually used ("Made with Pro / Basic / without AI") and a note when the server fell back (`fellBack` cap / free / ai). Requests send `designMode`; replies read `designMode` (free mode rewrites `mode`).
- Content: brief (line / quote / stat + optional ES story link), collection chips, "Create with AI"; "Merch-worthy moments" feed from `moments` (kind tag, score bar, title, why, suggested line, sport · team, sport filter, skeletons / empty / error-with-retry). "Design this" fills the brief, picks the matching collection and sends the moment's `trend` with `concepts`. "The AI follows ES merch rules" disclosure from `MerchGuidelines.SUMMARY` (hidden when merch-guidelines.js is missing; script tag after frameup-rules.js).
- Design studio (replaces the card grid): big stage "On a tee" (`MerchPrint.photoMock` on Fourthwall's real blank photo for the colour via `photoFor`, flat `preview` fallback) / "Close-up"; the AI plan ("The idea" + angle); filmstrip radiogroup of close-up thumbnails (arrow / Home / End keys, Variation / Extras tags); editor: pill rows (text 60, Big / Mid / Small, colour a / b / white / black, up / down / remove, add up to 10), words per pill, alignment, size and from-the-top sliders (moved here from Setup), tee colour swatches from the real template colours (templates load on entering the studio; White / Black / team colours fallback), Variations, Pro extras (number / rule / block / icon from `MerchPrint.ICONS`, position / colour / style selects, max 3; Number only when the brief has a 1-2 digit number), AI chat "Tell the AI what to change" + chips (Shorter, Use team colours, Add the nickname, Bolder, Centre it, Dark tee) calling `refine` with the last 4 instructions, the note of what changed, Undo (per-design snapshot stack, typing / sliding bursts = one step). Inline print checks; errors block "Use this design".
- Product step: tidy sections (Product, Listing, Print check, Shop collections, Rights). Admins get Fourthwall live mockups automatically on entering (ensureImages → preview, once per version), shown as the main stage + gallery; "Update mockups" with an "Out of date" badge when design / colour / area / logo changed; others (and while loading) see FrameUp's preview on Fourthwall's blank photo. Colour picked here flows back to the design. "Back to the studio".
- Live panel / Your merch unchanged in behaviour; spacing polish. Light + dark checked.
- `merch-demo.js`: concepts with plan / designMode (Pro: 6, two with extras), `pro-cap` scenario (free:true + fellBack cap), refine intents in code (free scenario only does simple ones), moments (server shape), tee colours with real Fourthwall photo URLs (template pro_Vv1XdaPMSdm6jZ5pj24NCQ).
- Cache keys → `20261126-merch4` (merch.css, merch-print.js, merch.js, merch-demo.js, merch-stub.js, merch-guidelines.js).
- Tests: `scripts/check-merch-ui.mjs` rewritten (256 checks: 1440 light + dark Pro, 1024 light Basic, states incl. free, Pro capped, no moments, errors), `run-suite.sh merch`, test-usage-tracking, test-tour, inline-syntax.
- New cost: moments load once per page view (server cache 30 min, ≤ $0.003 per uncached refresh); Product step auto-requests Fourthwall mockups for admins (Fourthwall rate limit 5/min, no AI cost).
- Unverified live: real AI concepts / refine quality, photoMock on live template photos without CORS (falls back to a plain image, canvas only displayed), the server lane's exact moment `team` / `sport` values.
## 2026-11-26 — Suhail (Claude, Agent SERVER): Merch merch4 server: AI art director, refine, moments, blank photos (branch feature/merch4-server)
- Status: committed, not pushed. Base fd84c3a. Pairs with release/merch4 (engine) and feature/merch4-ui. API shapes for the UI: concepts / refine / moments / templates photos (see the header of `netlify/functions/merch.js`).
- New shared `merch-guidelines.js` (UMD, `window.MerchGuidelines`; needs frameup-rules.js first): the ES merch design rules in plain words (pill spec, collections, layouts, colour + contrast 2.0 / 2.4, rights, facts, Basic = pills only, Pro elements), `BASIC_SYSTEM`, `PRO_SYSTEM`, `refineSystem(mode)`, `MOMENTS_SYSTEM`, `SUMMARY` (8 bullets for the page), `ICONS`, `ELEMENT_TYPES`, `ELEMENT_COLORS`, `ELEMENT_RULES`, `LIMITS`, `contrastIssues` / `repairContrast`.
- `concepts`: the Basic/Pro choice is `designMode: 'basic'|'pro'` (`mode` is the endpoint selector). Basic = main tier, 4, elements always stripped. Pro = best tier (Sonnet), 6, plan `{ idea, angle }`, trend context via `_trend-context` (the chip's `{ id, title, sport }` is looked up in the Trends feed for related headlines, 3 s cap). Pro falls back: cap (person over $20/wk) / free / switched off → `{ free, concepts: null, designMode: 'basic', fellBack: 'cap'|'free', note }`; AI error or nothing valid → one Basic run (`fellBack: 'ai'`). Replies carry `designMode` (free mode rewrites `mode` to 'free', see annotateFree).
- Bug fixed: v3 pages send `content` as `{ text, url, trend }`; the server read it as "[object Object]", so live AI concepts always answered 400 (page fell back to code designs) and copy / create checked numbers against an empty source. `contentOf()` reads `.text`; the source corpus is the text + the trend's real headlines.
- `shapeConcept`: `mid` size, `label`, `fit` (scale 0.6–1.6, topIn 0.5–10 | null, clamped), `mode`, `elements` (Pro only, max 3, one per type, strict types / positions / colours / icons; an element number not in the source drops the design); pill colours that melt into the garment are repaired in code (concepts / refine only; copy / create keep colours as drawn).
- `refine` (new, feature `merch-refine`): concept + instruction (≤300) + history (≤4). Code intents at $0 even with AI on (swap colours, centre, left, shorter, bigger, smaller, white / black tee); else AI (Basic main, Pro best; Pro AI error → Basic). Concept id kept. Invalid AI change → 422 `reason: 'invalid'`; free mode non-intent → 200 `{ free, concept: null, error }`. Cached 30 min.
- `moments` (new, feature `merch-moments`): the Trends page feed (`trend-design.js getTrends`, same cache), storyline leads only, top 24 by rank, one main-tier call scores unseen ids (kind, score, why, line from the headline's own words only), per-trend scores cached 30 min and shared; free mode / hourly limit / AI error → heuristic scorer; feed down → empty list with a message. Up to 12 back, each with the normalized `trend` to pass to concepts.
- `templates`: `colors[].photos` (up to 4 https Fourthwall blank photos per colour); the snapshot carries one real photo per colour (public template GETs on 2026-11-26, in `_merch-templates.js` PHOTOS).
- `_ai-gateway.js` FEATURE_NAMES: `merch-refine` ("The merch design chat"), `merch-moments` ("Merch moments"). Gate / free mode / hourly limit / AI_DISABLE apply to all new features via `aiGate`.
- Cost (flagged): Pro concepts ~$0.02–0.03 a run on Sonnet (output-heavy; system prompt cached), Basic concepts ~$0.001, Basic refine ~$0.0005, Pro refine ~$0.006, moments ~$0.001 per refresh with new headlines (cached otherwise).
- Tests: new `scripts/test-merch-ai.mjs` (21, mocked AI + feed), `run-suite.sh merch ai-guard ai-free ai-weekly usage` (11 files OK incl. check-merch-ui), reliability / auth / trend tests.
- Unverified live: real Sonnet output quality and size for Pro (cost per run), Gateway JSON for refine, the Trends feed's real headlines through the scorer, imgproxy photo URLs staying valid over time (snapshot only; live replies are fresh).
## 2026-11-26 — Suhail (Claude): Reels Studio 2.0 (branch release/reels2)
- Status: pushed to main 2026-11-26 as merge commit 852590d (owner approved). Merged origin/main (Merch v1–v3) first: vercel.json keeps reel-radar + merch timeouts (still 2 crons); release note re-dated `2026-11-26-reels-studio-2`, top of updates.json; merch.html tours.js key → 20261125-reels2. Full suite: 145 files, only the 3 accepted failures. Live: reel-maker.html serves the 20261125-reels2 keys, all 55 assets 200, api/reel-maker and api/reel-radar answer 401 to unauthenticated POST.
- Built in four lanes on top of a page context (`window.ReelMakerCtx`), merged here:
  - A, looks: `reel-es-themes.js`, 8 looks on the ES engine (Paper default, byte-identical to before), `validateLook`, look lint; old styles retired and converted on open; data formats on ES.
  - B, data: ideas room (`_reel-ideas.js`, mode `ideas`: ES most-read + coverage + trend + ESPN, grounded angles, free drafts), ES coverage in `plan()`, trend radar (`reel-radar.js` function, official X clips by views/hour, Haiku read), trends with an ES angle and NBA/WNBA/tennis/NASCAR labels.
  - C, inputs: caption files, own voiceover (upload/record, `voice-align`: free transcription first, then alignScript), media tray with IndexedDB v2 persistence, new event types.
  - D, interface: Start screen with six tiles and recipes (`reel-recipes.js`), storyboard (`reel-storyboard.js`) with colour chips and reorder, one settings rail, 3 versions, Export all zip, accessibility (`reel-a11y.js`).
- Integration: the look reaches the director; retired styles are written as ES; FEATURE_NAMES labels; tour copy; guidelines; `npm test` runs the reel suite; cache key 20261125-reels2.
- Cost: ideas ~$0.002 (Sonnet ~$0.04 on request, fact check up to $0.03); radar read ~$0.001; voice sync $0 (Groq) or ~$0.004/min; versions $0-0.0015.
- Needs a live check: ES MCP / ESPN / X sources, real voice sync, Opus-free director prompt sizes. Thin: NBA/WNBA/NASCAR trend feeds, radar clips only NFL/CFB/MLB.
- For Vinay: the 7 new looks, green-on-paper contrast in the kit, Fan pulse end-card CTA "YOUR CALL. / TELL US BELOW."

## 2026-11-26 — Suhail (Claude): Merch v3: full line, variations, sizing, every mockup (branch feature/merch3)
- Status: pushed to main after the full suite.
- Full sentences: pill text 40 → 60 chars (page input + server `LIMITS.rowText`), rows 6 → 10. `MerchPrint.yourWords()` makes a "Your words" concept from the first sentence (whole, never cut); the page adds it in front when no AI concept carries the line (`hasLine`). Fallback concepts lead with it. AI prompt: first concept must use the person's line in full; vary layouts.
- Variations: `MerchPrint.variations(concept)` ($0, no AI): stack, stagger, headline (big + mid), banner, inverse (team-colour tee), compact (fit 0.7), bold (fit 1.35). "Variations" button on cards inserts them after the design (`variantOf`, `label`).
- New pill size `mid` (0.62 of big); server accepts big|mid|small. "Pill sizes" button cycles all big → big + mid → big + small.
- Fit: `concept.fit = { scale 0.6–1.6, topIn }` honoured by `layout()`; Setup "Size and layout" panel (size, from the top, words per pill via `splitWords`, alignment, reset, print-size readout). Checks unchanged (placement warn text now says "Make it smaller").
- Cards: close-up view by default (`MerchPrint.closeup`), toggle to the tee mockup.
- Mockups: `_fourthwall.normalizeProduct` returns product + every variant's images (deduped, labelled by colour, up to 40); variants carry color/size. Live panel fetches all mockups after create; Your merch rows have "Mockups" (expandable gallery); `#mx-gallery` dialog viewer. Store keeps up to 30 image urls.
- Tests: new `scripts/test-merch-v3.mjs` (10), `check-merch-ui.mjs` (220), merch tests, test-tour. Release note `2026-11-26-merch-v3`. Cache keys → `20261126-merch3`.
- Unverified live: AI concept quality with the new prompt; real variant image arrays from Fourthwall.

## 2026-11-26 — Suhail (Claude, Agent SERVER2): Merch v2 server: all blanks, history, archive, list, collections, sales (branch feature/merch2-server)
- Status: committed, not pushed. Base release/merch (b9477db). Pairs with feature/merch2-ui.
- Blanks: tee `pro_Vv1XdaPMSdm6jZ5pj24NCQ` (Stanley/Stella, $15.85, now first), hoodie `pro_380`, poster `pro_15bc29bc8a324d449d`, sticker `pro_358`, mug `pro_4v5OfYhyRx62KW5b7Oj6Uw`, all re-checked with public GETs on 2026-11-25 (fixtures in `scripts/fixtures/fourthwall-blank-templates.json`). `templates` returns every blank with `kind`, `minDpi`, `wrap`, `logo` ('area' for apparel, 'inside' for one-area hard goods) and `pricing`. `merch-rules.js`: per-blank suggested retail (tee 29.99, hoodie 49.99, poster 17.99, sticker 5.99+, mug 17.99).
- New modes in `merch.js`: archive (admins only, confirm + typed name, only FrameUp products, permanent), list (db, Fourthwall fallback), collections / collection-create / collection-set (read-modify-write), sales (7 / 30 / all time), upload-relay (merch-art bucket → signed Google Storage URL; SSRF guard), product refresh. History via new `_merch-store.js` (service role; soft-fails to memory). Daily caps now read the table.
- New `fourthwall-webhook.js` (+ api adapter, raw body): HMAC-SHA256 base64 in `X-Fourthwall-Hmac-SHA256`, de-dup by event id, orders kept without buyer data and only for our products. New `merch-sync.js` (+ api): CRON_SECRET daily reconciliation. `vercel.json`: both functions + cron `30 9 * * *` (third cron: `scripts/test-clip-library.mjs` asserts at most 2; revert commit "daily merch-sync cron" if the Hobby project still deploys this file).
- Migration (NOT run): `supabase/migrations/20261126120000_frameup_merch.sql` (designs, products, orders, events + RLS, merch-art bucket).
- New env: `FOURTHWALL_WEBHOOK_SECRET`; uses existing `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`.
- Tests: `scripts/test-merch.mjs` (40), new `scripts/test-merch-sales.mjs` (18), `run-suite.sh merch`, reliability / guardrails / auth-security / usage, inline-syntax.
- Unverified (live): hoodie/poster/sticker/mug creates and mockups (sticker PLACEMENT_ID fullSize, mug FULL_REGION wrap, poster sizes from a 5 x 7 in file), collections endpoints, real webhook payload shape and signature, `GET /order?updatedAt[gt]`, Vercel raw-body delivery to the webhook.
## 2026-11-25 — Suhail (Claude, Agent UI2): Merch v2 page (branch feature/merch2-ui)
- Status: committed, not pushed. Codes against the SERVER2 API in the merch v2 contract (feature/merch2-server); sample data covers every new mode until that lands.
- `merch.html` / `merch.js` / `merch.css`: "Create merch" / "Your merch" tabs. Setup has a blank picker (tee, hoodie, poster, sticker, mug from `templates` with no `blank`), per-blank print area (with DPI), ES logo spot (apparel: its own small area; poster / sticker / mug: "Under the design" in the same print, or none), colour picker only when the blank has more than one colour, suggested price and copy per blank, and a print check (problems shown in full, passing checks folded). Errors block Continue.
- Shop collections (Fourthwall `collections`, `collection-create`, `collection-set`): tick any in Setup (applied right after create) and on the live panel (Save collections), "New collection" inline in both.
- Archive: live panel and list rows; a dialog that needs the product name typed (case and spaces ignored) and sends `archive {productId, confirm:true}`. Admins only (same gate as push).
- Your merch: `list` + `sales` (soft-fail) → totals (products, live, units and revenue for 30 days), table with mockup thumbnail, title, blank · colour · date · maker, status, link, units / revenue (30 days), per-row Refresh (`product {refresh:true}`) and Archive; Refresh button; loading skeleton, empty, error-with-retry states; note when `source` is `fourthwall` (history table missing).
- Upload relay: when the direct PUT fails on CORS / network, the PNG goes to Supabase Storage `merch-art/<user id>/<time>-<what>.png` with the page's own Supabase client, then `upload-relay {path, bucket:'merch-art', uploadUrl, size}`, then `register` as before.
- `merch-print.js` (per-kind only): mug designs sit on the face (middle half of the wrap) clear of the handle seam; checks `wrap` (mug), `cut` (sticker, 0.125 in), `trim` (poster, 0.25 in); 300 DPI for hard goods (already in BLANKS); `spec.logo = 'inline'` draws the ES wordmark under the design for hard goods; `preview` fits hard goods inside the blank and shows the mug face. Tee and hoodie output unchanged.
- `merch-demo.js`: one sample template per blank; replies for archive, list (scenarios `no-db`, `empty-list`), collections, collection-create, collection-set, sales, upload-relay, product refresh; `storageUpload` stand-in.
- Release note `2026-11-25-merch-v2`. Cache keys: merch.css / merch-print.js / merch.js / merch-demo.js → `20261125-merch2` (only merch.html loads them).
- Tests: `scripts/check-merch-ui.mjs` (208 checks: full flow at 1440 light + dark and 1024 light, blank picker, collections, archive, list, relay at 1440 dark, states at 1440 light + dark, list at 375), `scripts/test-merch-print.mjs` (22, +6 per-kind), `run-suite.sh merch`, test-tour, inline-syntax.
- Matched to SERVER2 (feature/merch2-server): print sizes always come from the template's `printSpec` (live: tee 2250×2700 @150, hoodie 1650×1650 @150, poster 1500×2100 @300, sticker 900×900 @300, mug wrap 2700×1050 @300; merch-print.js defaults now match); templates' `kind` / `apparel` / `logo:'area'|'inside'` / `pricing.suggested`; hard goods offer "Inside the design (small ES pill at the bottom)" or "No logo" (`spec.logo:'inside'`, same file); list states in lowercase; `archive` sends `confirmName` and Archive needs `status.canArchive`; 409 `not-ours` shows the server's message; `collection-create` `existed:true` ticks the existing one; `collection-set` counts update; `sales.source:'none'` is ignored. Relay path is `<auth user id>/<file>.png` inside `merch-art` (matches the server's RELAY_PATH).
- Unverified (needs the live shop): the `merch-art` bucket policy letting a signed-in user write under their own id, a real CORS-blocked PUT going through the relay, mockups for hard goods, Fourthwall collection counts after a change.

## 2026-11-25 — Suhail (Claude): Merch Designs server, tee core path (branch feature/merch-server)
- Status: committed, not pushed (4a2a022 + this log).
- Files: `netlify/functions/_fourthwall.js` (Fourthwall Beta adapter: Basic auth from env never logged, timeouts, 429 jittered retries, 5/min queue for creates + customizations, plain-English errors), `netlify/functions/_merch-templates.js` (curated tee: Gildan Heavyweight DTG `pro_e4677535402b4eeb81`, alternate AS Colour `pro_EJBSRKhJSd2unv4ZnGKwdQ`, search + snapshot fallback), `netlify/functions/merch.js` + `api/merch.js` (modes status, templates, concepts, copy, upload-url, register, preview, create (always hidden), publish, hide, product; archive / list / upload-relay answer 501 for now), `vercel.json` (maxDuration 120), `_ai-gateway.js` FEATURE_NAMES (`merch-concepts`, `merch-copy`).
- Push modes need an admin or an email in `MERCH_PUSHERS`; create needs the rights acknowledgement (policy `MERCH_RIGHTS_POLICY`, default acknowledge). Daily caps 10/person, 30/team are kept in server memory until the history table lands (per instance: not a hard team cap yet).
- The ES logo goes in its own print area (templates return every non-embroidery area; `suitsLogo` marks the sleeves). preview / create take `region` + optional `logo: { region, imageId }`.
- Tests: `scripts/test-merch.mjs` (fully mocked; passes with the inline rights fallback and with the DESIGN branch's merch-rules.js), `run-suite.sh merch ai-free ai-guard ai-weekly`, inline-syntax.
- Unverified (needs the live shop): a real create, the description showing on the product, CORS on the signed upload URL (browser PUT), mockup rendering of the sleeve logo, the 5/min limit across instances.
## 2026-11-25 — Suhail (Claude, Agent UI): Merch Designs page (branch feature/merch-ui)
- Status: committed, not pushed. Merges with feature/merch-designs (MerchPrint / MerchRules) and feature/merch-server (/api/merch).
- New page `merch.html` / `merch.js` / `merch.css`: Content (words, story link or trend; collection picker) → Designs (concept cards with tee preview, collection tag, team, rights chips, tee colour, quick edits: edit pill text / order / add / remove, big-small, swap pill colours, align) → Setup (tee, one colour, print area, ES logo area from the template's `suitsLogo && renderable` areas or "No logo", title / description / price from `copy`, "you earn about $X", rights tick with the likeness / trademark note and "Legal should review the first collection", Preview mockups) → Push & live (render print + logo PNGs at the area size, upload-url → PUT with progress → register, upload-relay only as a fallback, create hidden, Publish / Hide, mockups, Copy description backup, edit-in-Fourthwall note). States: not set up, can't push (admins only), free mode, daily cap, rate limit, errors with retry, phone needs a desktop.
- `app-shell.js`: new "Merch Designs" nav group (item `merch`, shirt icon, added 2026-11-25), PAGE_IDS, usage label. Cache key `20261125-merch` bumped on every page that loads app-shell.js.
- `merch-stub.js`: stand-in renderer loaded only when MerchPrint is missing a function. `merch-demo.js`: sample replies (localhost or ?demo=merch off production; ?demo=off uses the API) in the server's real shapes.
- Archive and Past merch list are hidden: the server answers 501 for archive / list / upload-relay for now.
- Release note `2026-11-25-merch-designs`. `scripts/test-usage-tracking.mjs`: TAKES entry for the merch copy-description. No tour step (owner: skip for now).
- Tests: new `scripts/check-merch-ui.mjs` (90 checks: full flow at 1440 light + dark and 1024 light, plus not set up / free / can't push / daily cap / error states; also passed with the DESIGN branch's real merch-print.js / merch-rules.js copied in). test-tour, test-usage-tracking, test-reliability-wiring, inline-syntax, run-suite merch site-chrome pages OK.
- Unverified: live Fourthwall (direct PUT to Google Cloud Storage from the browser: CORS), real mockup image shapes.

## 2026-11-21 — Suhail (Claude): Dashboard Newsletter tab; Newsletter exports record asset and newsletter (branch feature/dashboard-newsletter-exports)
- Status: committed, not pushed (d2f1442 + cache keys / notes commit).
- Why (owner): "make me see in dashboard what all newsletter exports people are doing."
- **What was recorded before:** each Newsletter image export is an `es_designer_tasks` row (workspace `Newsletter`, `task_type exported_design`): who (creator email + name), when (`metadata.exportedAt`), title (canvas name / headline), file name, `workspace_variant` = the asset *label*, size (`metadata.outputSize`), `metadata.mimeType`, preview in Storage (`previews/<id>`). The newsletter brand only reached `team_or_league` as `state.team || state.newsletterBrand`, so it was usually a team name. The usage log (`frameup_usage_events`) got the same export (tool `newsletter`, `template`, `size`), copied widget HTML (label = asset id, `brand` = the editor brand, wrong for Trivia / Ticker / Desktop News Layout, which keep their own) and image links (size only).
- **Added (index.html, tracking only):** `newsletterExportInfo()` / `newsletterTrackMeta()`. Newsletter exports add `metadata.newsletterAsset`, `newsletterAssetLabel`, `newsletterBrand`, `newsletterBrandLabel`, `format` (PNG/JPEG); widget HTML copies and image links add `asset`, `template`, `brand`, `brandLabel` (and `format: HTML`). The builders' own brand is used for Trivia / Ticker / widgets. No personal data added. Export drawing, file names, the UTM context and copied HTML are unchanged (diff is only these calls), so exported images are byte-identical.
- **dashboard-data.js:** the task list reads the new fields as light JSON aliases (`meta_nl_asset`, `meta_nl_brand`, …; null on older rows); `trackDesignExport` passes asset / brand to the usage log; new read-only `fetchUsageEvents({ sinceIso, tool, categories })` (admins-read RLS, same table as Usage). No migration needed.
- **Dashboard → Newsletter tab** (after Exports; `frameup-newsletter-stats.js` maths, `frameup-newsletter-view.js`, `frameup-newsletter-view.css`): summary strip (this week, 7 / 30 / 90 days, most exported asset, most active person), exports over time in the Overview chart style (weekly above 30 days), by asset type / person / newsletter (click to filter), recent exports table (thumbnail via the existing preview loader + preview modal and task drawer, asset, newsletter, size · file, person, time) with range, person, asset, newsletter filters, search and Show more; loading / empty / error / stale states; notice that older rows have no brand. Image exports from the task list; copied HTML and image links from the usage log (usage `export` rows skipped: same as task rows). Admins only (page gate + RLS).
- Cache key `20261121-nl`. Release note `2026-11-21-dashboard-newsletter`.
- Tests: new `scripts/test-dashboard-newsletter.mjs` (22: rows from new and old metadata, aggregation, series, filters, search, empty data, asset / brand lists in step with index.html, `newsletterExportInfo` run on stubbed editor state, only tracking calls use it, wiring); `check-dashboard-ui` extended (tab, section, states, labels, tokens only, phone layout). Suites below.
- Visual QA (local mock server, sample data, no Supabase): 1440 / 1024 / 768 / 375, light + dark, empty / error / loading / usage-log-missing; no horizontal scroll. Shots `.claude/shots/dashboard-newsletter-*.png`.
- Unverified: real data with a signed-in admin (the new metadata starts with the next export after deploy).
## 2026-11-21 — Suhail (Claude): ES Reels design system in Reels Studio (branch feature/reels-es-system)
- Status: committed, not pushed.
- Why: the ES video team's reels brand kit (from Vinay, `es-reels-design-system.md`) becomes Reels Studio's house style: every reel should look like the video team's system. Only the markdown was available (not the kit's HTML template or logotype file), so the written rules are implemented exactly and the template's unwritten choices are inferred and marked `INFERRED` in `reel-es.js`.
- **New `reel-es.js`** (UMD, `window.ReelES`): tokens (blue #0A7DFA, ink #121212, paper #F1EFEA, green/red/yellow signals), type (Acumin Pro Condensed Black → Roboto Condensed 800, 0.84 / -0.01em, boxed words 0.16em cap-height-to-baseline), motion constants, the seven blocks with exactly their fields (`blockOf` maps every beat kind; `cleanBlock`, `legacyFields`), `*word*` caption emphasis, `scriptToPlan` (the person's script word for word, blocks picked by code, $0), layout ops with boxes (9:16 and a scaled 4:5), drawing (paper + grain, slab wipe, square ES mark from the official letters, logotype, stamp slam + shake, dot grid, bars, count-up), the checklist as `checks()` / `checklist()`, and the plain-English `GUIDELINES`.
- **Styles (`reel-styles.js`):** new `es` style first in `STYLE_IDS`, `DEFAULT_STYLE = 'es'`, `suggestStyle` returns `es` for news reels (data formats keep the owner's defaults; old heuristics kept as `legacySuggestStyle`). Every palette now uses the ES brand layer (countdown's navy/gold → ink/yellow; classic → ink).
- **Renderer (`reel-render.js`):** ES timelines (v1) draw through reel-es: blocks, one shot per scene drifting 1 → 1.1, the end card last for exactly 3 s with no VO (added when missing), stamp lands on its spoken word, `timing.estimate`, `sourceLine` (from the plan or the reel's sites), `aspect: '4:5'`. Shared brand layer for every style: the ES mark is an 80 px blue square (official letters), right 60 / top 330, clear 40, on the hook and the end card only (was 122×104 on every frame); logotype 96 px tall (was 417 px wide); no text-shadow blur (glow) and no light leak (lens flare). Slides keep their mark top-right at y 60, now the 80 px square.
- **Lint (`reel-lint.js`):** ES checks (safe frame, ≤2 signals, pill/line/quote lengths, numbers as spoken, end card + 3 s + source, frame one, emoji / left-edge stripes / glow); the ES safe frame for words in every style; the logo rule follows the new mark. Number provenance walks block fields (`reel-formats.js`).
- **Director (`_reel-director.js`):** in the ES style the prompt lists the seven blocks and their fields; `validatePlan` keeps a valid block, holds its numbers/quotes to the same source rules. Cost: about +600 input tokens a script in the ES style (≈ +$0.0006 on Haiku, flagged).
- **Page (`reel-maker.html/js/css`):** Story gets a **Script** source (your script, source line, optional VO length; never rewritten, Revise with AI hidden). Review edits each beat as its block (block picker + exactly its fields; end card edits the CTA and source line). ES blocks without media sit on paper (no designed background / team tile filled in). Quality checks show the 8-row ES checklist and the status line says "Safe frame ✓". Safe zones overlay shows the ES frame, caption line and mark spot. "ES video guidelines" dialog. Export: Size 9:16 / 4:5 (ES), MP4 export unchanged.
- Tests: new `scripts/test-reel-es.mjs` (21); updated for the intended changes: test-reel-styles, test-reel-quality, test-reel-render, test-reel-lint, test-reels-formats-core, test-reel-maker-api, check-reels-ui (+ Script/ES states; the audit lets a modal dialog cover the page). `run-suite.sh reel` OK (only test-reels-transcription-framework fails, accepted). Sample reels rendered and reviewed (stat, quote, compare, scale, 4:5, plus classic/explainer).
- Exports: `index.html` untouched (editor exports byte-identical). Reels output changes on purpose (new default style, mark rules, no glow/leak in every style).
- Needs the kit's files to be exact: the HTML template (block sizes, positions, stamp/kicker styling, end-card composition, quote layout, count-up timing) and the ES logotype / mark files (the mark is the official 122×104 artwork scaled to 80 px wide inside an 80 px blue square).
## 2026-11-21 — Suhail (Claude): Video Ads "Competitor ads" (branch feature/va-competitor-ads)
- **Owner action needed:** add `APIFY_TOKEN` (an Apify API token) in the Vercel **Enterprise project (frameup)**. Until then the panel says "Ask an admin to add APIFY_TOKEN in Vercel to turn this on" and the API answers `reason: 'not-set-up'`; nothing else changes. Optional: `APIFY_WEEKLY_LIMIT_USD` can only lower the $4 weekly cap.
- **Meta terms caveat:** this collects ads from Meta's public Ad Library automatically, through a third-party scraper (Apify actor `igolaizola~facebook-ad-library-scraper`). Whether that is acceptable under Meta's terms is the owner's business decision. Nothing is stored.
- What (owner: "which ads are running good or bad, what's the current trend", "ideate better than our competitors"): a **Competitor ads** button beside the Video Ads steps opens a full-width view (the work area hides; any step, "Back to your ad" or Esc returns; `#competitors` deep link). Quick picks (sports publishers + best-in-class newsletters, `QUICK_PICKS` in `video-ads-competitors.js`; the person's extra picks in localStorage only), a box for a brand / Facebook Page link / keyword, country, "Include stopped ads", **Check** (cost shown before: about $0.015 for 50 ads; real cost after). Results: summary strip (ads, video / image / carousel, median days running, 30+ days, new this week), tabs Working / Testing / Trends / Not working / Ideas / All ads, ad cards (creative, text, CTA, days running, platforms, View in Ad Library; broken images fall back to a neutral tile), 5 ideas for Essentially CFB / ES Dugout / The Huddle with **Use this idea** (switches the newsletter, fills headline / highlight / body / CTA through `applyCopy`, Undo toast; the newsletter switch itself is not undone). Loading with ETA, idle, empty, error, not set up, over-cap and AI-error states; keyboard (tabs with arrows, Esc), phone layout, focus rings.
- Server: new `netlify/functions/meta-ads.js` + `api/meta-ads.js` (vercel.json maxDuration 120). POST modes `status`, `advertisers`, `ads`, `analyze`; `verifyEsUser`, hourly limit, `aiSpendGate`, capped inputs, plain-English errors (401 / 402 / 403 plan / 408 / 429 / timeout). Actor input and field mapping re-implemented from fb-ad-library-mcp (MIT, credited in the file); no new dependencies. Token sent as an `Authorization: Bearer` header, never in the URL. In-memory 30-minute cache per query (no storage). Each run logged as `meta-ads-fetch` (results x $0.30 / 1000) so it shows in AI spend; code-side weekly cap $4 team-wide (reads the week's `meta-ads-fetch` rows with the service role when set, else this server's own count). Analysis: Haiku (main tier), `meta-ads-analyze`, about $0.002; Working / Testing buckets are decided in code (30+ days / last 7 days) and the AI only explains them; any number not in the ads' own text is dropped, ideas carry no numbers; free mode returns the counted facts without AI. `_ai-gateway.js`: one line, the label "Competitor ads" for AI_DISABLE messages. CSP: report-only `img-src` already allows `https:`, so Facebook CDN images need no change; videos are linked, not played, so `media-src` is unchanged.
- Sample data: on localhost (or `?demo=ads` off production) the panel uses `video-ads-competitors-demo.js` (made-up "Sample ..." brands, labelled "Sample data", a picker for every state); it never calls Apify or AI. `?demo=off` uses the real API locally.
- Cache key `20261121-compads` (new files on video-ads.html). Release note `2026-11-21-video-ads-competitor-ads`.
- Tests: new `scripts/test-meta-ads.mjs` (23 groups, all pass); `check-video-ads-ui.mjs` gains 20 Competitor ads states (sample data + live API stubs), 562 states, 0 issues; `run-suite.sh video` OK; full `run-suite.sh` (127 files): only the 3 allowed failures; inline-syntax OK.
- Unverified until the token exists: the actor's real output field names (handled: Meta snake_case passthrough, camelCase, flat), whether `fetchDetails: true` slows runs, any per-run start fee on top of $0.30 / 1000, and how well a brand name finds its Page from a keyword run.

## 2026-11-21 — Suhail (Claude): What's new dates fixed (branch suhail/release-note-dates)
- Status: pushed.
- Six release notes were dated ahead of their release (2026-11-23 / 2026-11-25), so they sat above newer notes and Manish's Archive Page FI note was buried. They are now dated 2026-11-21 (today) with matching ids, and the 2026-11-21 block is ordered by when each note really landed (newest first).
- `tours/updates.js`: `RENAMED` maps the old ids to the new ones, so anyone who already saw a note isn't shown it again; newer notes still show. The profile menu's What's new dot may light up once.
- Rule for everyone: date a release note with the day it goes live, never ahead (`add-release-note.mjs` already does).
- Tests: test-tour (new rename cases), test-newsletter-archive-page-fi.

## 2026-11-21 — Suhail: full check of main; tests no longer touch production; Video Ads toolbar fix (branch suhail/reels-sweep-no-prod-writes)
- Status: pushed in 1437087.
- Why: a full suite run on main (clean LF copy) found: the Reels sweep sent requests to production Supabase with its fake QA session (usage tracker rows and the AI spend meter; all refused with 401, nothing written); the "Move text" label overflowed the Video Ads toolbar around 1024; two tests still expected old behaviour.
- Changed: `check-reels-ui` blocks `*.supabase.co/rest/v1/*`; `check-editor-ui` and `check-panel-hygiene` block the usage-events endpoint (both fake a session); `check-pages-ui`, `check-video-ads-ui`, `check-generate-ui` already mock or block Supabase. `video-ads.css`: "Move text" collapses to its icon when the toolbar is under 900px, like Meta preview and Safe zone (cache key `20261125-movelbl` on video-ads.html, design-system.html). `test-video-ads-render` expects the 30 s custom length (2db0038); `test-ai-guardrails` expects Sonnet as default director (f7e049e) and still checks the auto mode (Haiku first, Sonnet on escalation).
- Tests: full suite on a clean LF copy of main: everything passes except the 3 allowed failures; reels, video-ads and panel-hygiene sweeps now pass; editor sweep passes alone (accordion timing flakes under load). Video Ads toolbar checked at 1024 and 1440.

## 2026-11-20 — Suhail: Dashboard "Exports over time" chart fix (branch suhail/dashboard-chart-fix)
- Status: pushed in d7f241f.
- Why: at 90 days the chart drew ~90 jagged daily points, and the SVG stretches to its box (preserveAspectRatio none), so the end dot was squashed into an oval at the right edge.
- Changed (`dashboard.html`, `dashboard-ui-system.css`): ranges over 30 days plot weekly totals (weeks end today; tooltip "Week of …", meta "weekly · peak N in the week of …"); dots are HTML marks over the SVG so they stay round; right padding 8 → 14. 24h / 7d / 30d unchanged. Cache key `dashboard-ui-system.css?v=20261125-chart`. Release note `2026-11-25-dashboard-trend-chart`.
- Tests: inline-syntax, check-dashboard-ui, check-dashboard-supabase, test-usage-tracking, test-impact, test-home-today pass. Local QA with 700 mock exports: dot 10×10 px at 24h/7d/30d/90d, inside the card; 375 px dark, no horizontal scroll; hover tooltip "58 exports · Week of Oct 3".

## 2026-11-20 — Suhail: Track everything taken from FrameUp + dashboard cleanup (branch suhail/dashboard-tracking)
- Status: pushed in a744d0d. Live check 2026-11-20: a Gallery "Make another" row reached the table and shows in Dashboard > Usage. Migration `supabase/migrations/20261125120000_frameup_usage_events.sql` run 2026-11-20 in the Supabase SQL editor (table created, RLS on, insert-own + admins-read policies checked, 0 rows).
- Why: owner asked to see everything taken from FrameUp, not only editor exports, and a tidier, categorised dashboard.
- **Tracker `frameup-track.js` (new):** `FrameUpTrack.track(category, { tool, action, label, meta })`. Categories: export, download, copy, share, open, generate. Tools: social, youtube, newsletter, generate, video-ads, reels, reels-studio, image-pool, gallery, trends, requests, home, design-system, other. Fire-and-forget, never throws, batches (1.5 s debounce, 20 per insert), client uuid + `ignoreDuplicates` so retries never double count, missing table / signed out / offline -> kept locally and sent on a later page, rejected rows dropped. Labels and meta scrubbed of emails and data/blob URLs, meta ≤ 12 keys / 2 KB. Off inside iframes (Generate's hidden editor), so nothing is counted twice.
- **Wired:** editor exports via `recordDesignExport` (all workspaces + design-request page), size-pack ZIP, image link, newsletter widget HTML; Generate PNG / set ZIP / open in editor / open as carousel / runs; Creative PNG/JPEG + open in editor; Video Ads MP4s (incl. daily sets) + download again; Reel Captions MP4 + SRT; Reels Studio / explainer MP4, carousel ZIP, download again; ES Image Pool copy link + download (grid and viewer); Gallery open in editor + make another; Trends copy (headline / kit text / shortlist) + design post; Home trend hand-offs; UI Library token copy. `frameup-track.js` added to index, generate, video-ads, reels, reel-maker, image-pool, gallery, design-request, design-system, dashboard.
- **Table `frameup_usage_events` (migration):** insert own rows (ES domain + own email), admins read; no update/delete; checks on category, tool/action slugs, sizes, created_at not in the future. Existing `frameup_events` / `es_designer_activity` untouched.
- **Dashboard:** new Usage tab (`frameup-usage.js` maths, `frameup-usage-view.js`, `frameup-usage.css`): range 7/30/90 d, filters tool / type / person, totals, stacked daily chart by type with tooltip + legend, by-type bars, tool x type table (click a tool to filter), top people, recent feed, loading / empty / "migration not run" states. Older export rows (es_designer_tasks, frameup_events export_done) fill the time before the first usage event. Tabs grouped with dividers and shortened (Overview, Usage, Impact | Board, Requests | Exports, Feedback, Activity | People, Access); the Activity log is now a tab; Overview sections renamed ("Exports and activity", "Workspaces and templates" with an "Everything taken" link); panel copy shortened. Type colours: validated categorical order (dataviz validator, light + dark).
- Cache key `20261125-tracking` on every page loading a changed file. Release note `2026-11-25-usage-tracking`. Editor drawing / export code untouched (only tracking calls after a successful export).
- Tests: new `scripts/test-usage-tracking.mjs` (18: taxonomy, scrubbing, batching, failure tolerance, missing table, queue cap/age, iframe off, migration vs taxonomy, combine / filters / summary, grep that every take calls track, every clipboard/download site is inventoried). `inline-syntax` ok, `test-tour` ok, full `run-suite.sh`: see the report.
- Visual QA (local, `local-serve.js ... noauth` with a local-only admin pass + mocked reads): Usage at 1440 / 1024 / 768 / 375, light + dark, populated / empty / migration-missing; Overview at 1440. Shots `.claude/shots/dashboard-*`. At 1024 and below the tab strip scrolls sideways inside itself (as before).
- Unverified: real inserts against Supabase (RLS + `upsert ... ignoreDuplicates` on an insert-only table: same pattern as `es_designer_activity`), live volume.

## 2026-11-20 — Suhail: Generate Creative quality: faces framed, ES pills, different every time (branch suhail/generate-creative-quality)
- Status: pushed in c5b23bb (merges 830280e, e042e83, 3f0b16c).
- Why (owner): photos cut faces / sat at the edge; pills didn't follow the ES rules; every Generate gave the same templates. Plan: `C:\Users\Suhail\.claude\plans\encapsulated-fluttering-snowglobe.md`.
- **Faces framed (40252ae):** `photoMeta` sent the vision box as `focus` and `coverRect` centred on it, i.e. on the box's top-left corner. `coverRect` now frames a box (head a third down, whole subject in when it fits). The vision check also returns a head point (same call, position only, face rule kept), and box/head are validated (corner form converted). Framing reaches photos, swaps, split sides and headshots; `swapPhoto` takes the new photo's framing; no box → upper-third aim. Cut-outs: head fully on canvas, ≥85% of the figure in. `visionPhotos` 8 → 12 (approved spend). New FATAL "subject outside the frame" in `check-generate-designs`; QA fixtures carry vision boxes. Across 3,371 photo layers, head-out / subject-cut 124 / 229 → 0 / 0. Live: 12-photo vision call 9 s (16 s limit), head on 20/20 verdicts, ~$0.038 per person.
- **Pills (9bb1a28):** `frameup-rules.js` `PILL` mirrors the editor's Cover pill (Acumin Post 900, 130:122, 18.4 / 21.88, touching rows, min 84, upper, no tracking), plus the editor's pair text-colour rule. Every Creative pill (headline boxes, kickers, labels, name tags, swipe) uses it, in the brand-kit pair. Removed tilted/shadowed sticker pills, highlight words inside pills, alternating pill colours, neon kicker glow. Headline lines aim at 10-16 characters. `es-guidelines` composed-fonts updated. New `test-pill-rules` checks against `index.html` and all 1078 brand-kit pairs. `index.html` only gets `?v=` bumps for frameup-rules.js / es-guidelines.js (no drawing code; exports unchanged).
- **Different every time (af97bd9):** each Creative run logs its looks + tones as a `directions_shown` row (existing table, no migration); `_direction-memory.recentFor` reads the person's own last 3 runs. The page also keeps them in localStorage and sends `recent`. Director: full tier 1+2 menu (27 looks) instead of fixed first picks, "choose different looks and tones than just shown", steer more/less/hook + avoid now passed; effort low → medium (`GENERATE_ART_DIRECTOR_EFFORT=low` restores it). Seeded shuffle + recency penalty in the code plan, tone rotation, seeded variants; Generate / Try again skip the 10-minute plan cache (`fresh` + nonce). Prefer lessons capped below the recency penalty. Classic director hears the last templates + hooks. **Cost: director ~$0.035 → ~$0.048 a run.** Live, same brief ×3: every set different, 9 distinct looks in 12 slots, 21-32 s.
- Release note `2026-11-25-generate-creative-quality`. Cache keys: frameup-compose.js / generate-creative.js `20261125-genq`, generate-assistant.js `20261125-framing`, frameup-rules.js / es-guidelines.js `20261125-pills` (generate.html, index.html, reel-maker.html).
- Unverified: the Supabase history read/write with a real login (mocked in tests); combined live run noted below.

## 2026-11-20 — Generate templates look: the same right-person photo check as Creative (Claude)
- Status: pushed in 597e93d.
- Why: owner reported photos that "don't match the person we are talking about". The templates look (es-generate.js) had its own weak photo step: up to 3 agency images by name + the lead image of any ES story in the research; with one candidate, or when the Haiku pick failed / timed out, it used the first candidate unchecked; the Haiku prompt asked it to recognise a face. Rivals on other cards (`findPhoto`) took the first search result unchecked.
- Now `classicPhotos` asks the asset service (`findPhotos`, the gen5 pipeline: caption evidence + one Sonnet vision check of uniform / number / team / setting, never a face) for the main person (or the brief's team when no person) and keeps only verified photos. Checked and nothing verified: no photo on the card, what was found goes to the photo picker (`pick-photo` warning). No asset service / over budget (`GENERATE_PHOTO_BUDGET_MS`, 25 s): the old candidates and Haiku pick, but an unchecked first photo is never placed.
- Other people on a card: the subject is the person or team from the brief that the writer's `photoQuery` names (not the whole phrase: "Bills celebrate Chiefs win" sent as a person matched a Chiefs ticketing story on a Bills card); names nobody: the main subject's checked photo. 15 s budget, skipped after 130 s.
- Evidence first: on the labelled set (`scripts/fixtures/gen5-photo-labels.json`) tightening the text rules (unsure -> caption only; text fallback caption only) would have dropped 26 right photos and caught 0 wrong ones, so `_photo-verify.js` is unchanged. With real Sonnet vision the remaining kept "wrong" photos were weak, not wrong-person (Verstappen's car, an injury cart).
- Live runs (real Gateway, WP media locally): Clark 27 s, verified photo; Allen vs Mahomes 33 s, Allen + a verified Bills photo on the team card; Scheffler vs McIlroy 29 s, each card its own verified golfer.
- Tests: new `scripts/test-generate-classic-photos.mjs` (7); flow / fast / direction tests now pin the fallback (asset service off) and "offered, not placed" for unchecked photos; 24 Generate / Trends suites pass. `_composer.js` exports `assetService`.

## 2026-11-20 — Trends -> Generate carries the whole trend; the server uses it (Claude)
- Status: pushed in 9cafe08.
- **Client:** `trends-logic.js` new `trendContext(item, ai, { more })` (compact trend: id, title, type, category, url, source, publishedAt, traffic, coverage, signal, team {name, short}, image/imageKind/imageCredit, up to 6 related incl. storyline siblings, storyline size, AI why/hook/titles), `designHandoff` (sessionStorage key `frameup.generateTrend.v1`), `trendStillFits` (60%+ of the original brief's story words still present). `trends-view.js` `designHere` (Design post, keyboard D, Design as <Template>, headline ideas, "Design this one") puts `trend` and the league (`sport`) in the `ais:design` detail. Home Post links (`frameup-home-today.js`) add `&trend=<id>` + store the trend on click. `generate.html`: `trendRun` set by the event / the `?trend=` link; `callApi` adds `trend` to `/api/es-generate` bodies (modes default / direct / creative) only while the brief still fits, else drops it. Text brief unchanged. Cache keys `20261124-trendctx` (trends-logic, trends-view, frameup-home-today).
- **Server:** new `netlify/functions/_trend-context.js`: `normalizeTrend` (known fields only, string/array caps, https only, URL <= 600 chars, null when the brief no longer tells the trend's story), `trendResearch`, `withTrendSport`. `es-generate.js`: `research(..., trend)` puts the trend's real headlines + outlets + team + one "Why now" line (hot/rising, searches, outlets, storyline size, age) first in the digest; the headlines join the corpus; ES URLs join the citable sources. AI why/hook/titles go to `found.trendIdeas`, labelled "AI-written suggestions, NOT facts", into the writer prompt, the director (`runDirector`/`directorRequest` new `ideas` arg) and the composer prompt, never the digest or corpus (so fakeQuote / lint still reject a number or quote taken from an idea). Brief without a `Sport:` line gets the trend's league. Trend team fills an empty `read.team` (brand-kit match only); composer `addTrendTeam` adds the logo-library team when readCreative found none (same sport only). Creative plan cache key includes the trend id. Response `research.trend` says what was used.
- **Photo:** the trend's `image` is offered as a candidate (`photoCandidates` `extra`) only on an ES photo host, not a logo, and only when its headline names the person; it then goes through the existing pick (templates) / `verifiedLocal` (Creative local search). Wikipedia/other pictures: never a photo; a Wikipedia credit is a "hint only" line. `_photo-verify.js` / `_imagery.js` / asset service untouched (so with the asset service on, the trend photo is not offered there).
- **Live (local, real Gateway):** Rams/Nacua trend, Creative, same brief: without trend `sport ''`, "Rams" read as a person, no Rams team; with trend `sport NFL`, team Rams, director note "Rams blue rising from the foot", headline "LEAGUE SUSPENDS RAMS STAR NACUA". Shelton trend (storyline of 6): with trend the cover used "Ben Shelton" (full name from a related headline). Request bodies checked for the in-page button, keyboard D, Design as Cover and Home "Make a post"; a rewritten brief sent no trend. No extra network calls; run time unchanged (~21 s both).
- Seen, not fixed (pre-existing): templates path made a long-quote from a headline sentence that is in the brief itself; the brief -> league local map keeps 40 briefs so a long Trends board loses the league for early cards (now also carried in the event and by the server); `POST /api/trend-design` AI angles 500 locally in the browser.
- Tests: new `scripts/test-generate-trend-context.mjs`; `run-suite.sh es-generate generate gen trend home-today hero creative compose tour`: 36 files pass; inline-syntax ok. UI: no visual change (data attributes only); checked Trends 1440 light and Generate 375 dark, no overflow.

## 2026-11-20 — Generate: AI steps get the 180 s budget; Sonnet directs again (Claude)
- Status: pushed in f7e049e.
- `es-generate.js` time guards were still tuned for the old 60 s function limit (their comment said so) after `3d4d45a` raised `maxDuration` to 180 s. Retuned: director start-by 9 s → 25 s, director call 12 s → 20 s, director retry-by 12 s → 30 s, `direct` retry-by 30 s → 60 s, repair start-by 25 s → 90 s, review start-by 38 s → 110 s, escalate start-by 20 s → 125 s (it was earlier than the review it follows, so it only ran on unusually fast runs). Latest finish ~150 s.
- Review call cap 12 s → 20 s: live reviews of 3 cards took 7-9 s; one run came back `quality.reviewed: false` (the review silently dropped).
- Director default `auto` (Haiku first) → `best` (Sonnet). In live runs Haiku's reply was cut off at `maxTokens` 1400 on every brief, so every run paid for a wasted Haiku call plus Sonnet and lost ~7 s. Director `maxTokens` 1400 → 2600. `GENERATE_DIRECTOR_MODEL=auto` still brings back Haiku-first. If that env var is set on Vercel, this default change has no effect there.
- Measured locally (same Caitlin Clark brief, real Gateway calls): before 29-31 s, 2 of 3 designs, Haiku cut-off + Sonnet; after 24 s, 3 of 3 designs, Sonnet first try, review ran.
- Tests updated where they pinned old values (`test-es-generate-direction` research-slow guard now uses `DIRECTOR_START_BY_MS`; director default/max_tokens in `test-creative-director`, `test-generate-director-mode`). 15 Generate suites pass. Plan: `project-docs/generate-next-research-plan.md` item 1.

## 2026-11-19 — Manish Kalsi (Claude): Newsletter "Archive Page FI" asset, 834 x 555 (branch manish/archive-page-fi)
- Status: `pushed in 49af2b4`, live on frameup.essentiallysports.com.
- New Newsletter asset in Feature images, built from Figma ES Design Team Files node 2365-65: its own 834 x 555 size (`NEWSLETTER_ASSET_TYPES["archive-page-fi"].workspace`), photo (sample golf photo until one is uploaded), a bottom overlay over the last 165px (clear -> 12% -> 45% -> 75% black) and a white-outlined "⚡ QUICK READ" tag 30px from the left and bottom, 57px tall. Tag text is editable (Text On Design, one line, upper-cased; empty = QUICK READ). New `drawNewsletterArchivePageFI` in `index.html`; no shared draw code changed, so other exports are untouched (not re-hashed).
- Measurements were taken from the rendered Figma frame (view-only, not Dev Mode), so gradient stops, font size and bolt colour (#FFC629) are close, not exact.
- Also: dropdown option, CSS hiding colour / pill / swipe cards, colour card list, editor-assist entry, release note `2026-11-19-archive-page-fi` (tags the template New). Cache key `20261119-archivefi` (frameup-editor-assist.js in index.html). No thumbnail yet (the picker shows the label).
- Tests: new `scripts/test-newsletter-archive-page-fi.mjs`; `inline-syntax` ok; `check-editor-ui` probe at 375 / 768 / 1024 / 1440, light + dark: no issues (screenshots `.claude/shots/archive-fi-*.png`). Related suites pass (editor-assist, tour, stat-templates, panel-hygiene, site-chrome, gen-ui, reels-gallery-ui). Full `check-editor-ui` sweep fails on this Windows machine on other Newsletter templates (widgets / ticker / list2 / tag-fi empty bands), the same as on untouched origin/main (31 problems there); none on archive-page-fi. Full run-suite not run.
## 2026-11-19 — Suhail (Claude): Video Ads music library, 7 licensed tracks (branch feature/va-music)
- Status: pushed in fe375a7 (migration run, 7 files uploaded to the private bucket `frameup-audio`).
- Owner confirmed the tracks are licensed for organic + paid. The repo is public, so the audio lives in a PRIVATE bucket: `audio-library.json` entries use `file: storage:frameup-audio/<id>.m4a`; `video-ads-audio.js` parses them (`track.storage`), `video-ads.js` `fetchStoredTrack` gets a 10-minute signed URL for the signed-in user.
- Files (AAC 192k m4a, 0.9-2.7 MB): calm-deeper, calm-lofi, calm-lofi-short, chill-beat, chill-beat-no-intro, chill-beat-short, summer-hip-hop. Local copies outside the repo: ~/Downloads/frameup-audio-upload/.
- Tests: test-video-ads-audio (shipped library, storage path rules), all Video Ads tests. Cache key 20261119-music. Release note 2026-11-19-music-for-video-ads.
## 2026-11-23 — Suhail (Claude, agent B): Generate gen5, designs built like the ES board (branch feature/gen5-board)
- Status: `committed on feature/gen5-board, not pushed`. Parallel with agent A (gen5-photos: photo identity). Contract `scratchpad/gen5-contract.md`.
- **Board study:** 22 frames downloaded and measured with the Figma MCP (file ZtArAy8Oa52pOF92FPl7Zo, section 2335:229): cover 2335:1869/740/1710, stats 2335:230/798/1725, quote 2335:1418/1395/1844, bar 2335:1297, listicle 2335:2341/1088, extra 2335:2645/2864. Measurements in the scratchpad (`gen5-out/board/measurements.md`).
- **Renderer (`frameup-compose.js`):** phrase-aware box line breaks (never after TO / THE / A, never inside a name or "UK SUPPLIERS", no stray short word lines); board box metrics (touching boxes, 0.17/0.15 cap pads) and deliberate cascades in cap heights; `boardColors` (team field, darker team colour boxes the brighter one at 4.5:1, white label boxes in the team colour); board fade (404px team colour); print `grit` texture (cap 22%); cut-out `bleed` (full-length figures run off the foot, busts sit on it) and number `overlap` (the head may cover the number's foot, as on the board; headroom and the designs check honour it); full-size "+" on board numbers; quote squares. Rebuilt: stat-stack, record-alert, stat-column, cover-boxes, quote-boxes, bar-race (now also two-sided comparisons), light-stat (board light page). New: name-stack (surname behind the player), team-post (team-colour extra post). `dropOrphanRules` removes accent rules with no words; `pickPhoto` reads agent A's `photo.kind` / `verified`.
- **Composer (`_composer.js`):** TIER and PRIORITY put the board looks first (trading card, collage strip, film strip are tier 3); 3+ stats lead with the stat column; ranks are never stats posts. Headline cuts keep the story's turn (unpaid, loss, record, history...), cover cuts need 5+ words, readings "Subject: turn clause" and own-subject clauses for variety; `cardTitle` drops titles that read as a team or sport; `input.name` is the named person only (no "GOLF" name strip); cross-sport team matches dropped ("UK" is not Kentucky); the quote speaker is the person; "72% from the field" is a fact.
- **AI:** art director Opus by default (`GENERATE_ART_DIRECTOR_MODEL`, Sonnet then Haiku fallback; new Gateway tier `top`, economy routes it to Haiku); the judge gets 1-3 ES board references (`_board-refs.js`, 324x405 JPEGs) and scores `board` (weight 1.6); `judgeTierFor` keeps a run under `RUN_CAP_USD` $0.25 given what the director spent (the page sends `spent`). Estimated AI per 4-design run: before ~$0.06-0.09, after ~$0.12-0.17 (+ cut-outs as before); estimate in `generate-assistant.js` updated. Not measured live (no key locally).
- **Rules:** `es-guidelines.js` COMPOSED_RULES `composed-board`, `composed-headline-point`; grit limit in `composed-effects`.
- **Tests:** new `scripts/test-gen5-board.mjs`; updated test-compose-looks (cascade), test-gen-director (Opus default), test-gen-ui (estimate range); `check-generate-designs.mjs` head check honours a declared overlap, ceilings 75/55/452 -> 68/55/422. Headline cuts skip an introductory phrase ("In a wild double-overtime thriller..., the Fever edge the Sun"); older (tier 2-3) looks keep 10-word headlines.
- **Sheets:** `scratchpad/gen5-out/` (`board/`, `before/`, `after/`, `sheets/brief-*.jpg` before/after/board rows, `sheets/family-*.jpg`, `progress/`).
- Cache key `20261123-gen5` (frameup-compose.js, generate-creative.js, generate-assistant.js in generate.html; es-guidelines.js key only in index.html, no render-path change). Release note `2026-11-23-gen5-board`. Generate composed designs change on purpose; editor exports untouched.
- Unverified: live Opus / judge cost and time, wrong-person photos (agent A).
## 2026-11-19 — Suhail (Claude, agent A): Generate v5 photos, the right person every time (branch feature/gen5-photos)
- Status: `committed on feature/gen5-photos, not pushed`. Contract `gen5-contract.md` section A; agent B (gen5-board) rebuilds the looks in parallel.
- **Live failure, as a class:** on "Josh Allen goes over 1000+ rushing yards as the Bills beat the Chiefs" the Allen cover used Patrick Mahomes, a design used a TV reporter, the cut-out showed Allen beside a woman; on "LIV Golf paid players millions before bankruptcy" designs 1 and 3 used the same golfer close-up and design 2 a golfer with no LIV tie. Causes: a person's photo with no evidence it was them was kept (fewer than 3 named photos), article lead images were trusted for any headline that mentioned the name, captions were matched on the surname (Josh Hines-Allen), group shots were cut out, team / league photos needed no tie at all, and the relaxed planner pass re-used the top photo.
- **New `netlify/functions/_photo-verify.js`:** (1) free text evidence on every photo: who the agency caption names first (datelines, photographer credits and venues ignored; "Kansas City Chiefs quarterback Patrick Mahomes 15 pats ... Josh Allen" is Mahomes), the ES headline's lead person (quotes, "ESPN's", "NFL Week 11 MVP Ladder:" handled; "Josh Allen's Wife ..." is a relation story; a second person the headline is about drops the image), short media titles / file names with two people, namesakes and surname-first agency style, the team each caption ties the person to ("Josh Allen 17 of the Buffalo Bills", "Terrion Arnold, a Detroit Lions cornerback"); (2) the person's team by vote over the captions among the brief's teams (the rest are opponents); (3) a vision check through the Gateway (`verifyWithVision`, tier `best` = Claude Sonnet, `GENERATE_PHOTO_VERIFY_TIER` can lower it): one call per subject, up to 8 photos (4 for a team), 1024 px images with their captions, the team / colours / number / opponents / other people in the prompt, never face recognition; returns match, people count, main subject, role (reporter, fan, family...), kind, focus box, cut-out, quality; verdicts cached 7 days per photo in memory (no table: the storage bucket takes images only, so no migration); (4) `decide()`: verified only with positive evidence and nothing against it.
- **`_imagery.js`:** `rankFor` uses the check: a person's photo is kept only when verified (caption / headline / file / vision), never when another person leads, never in an opponent's uniform, a namesake on another team is not verified, a group shot only when the person has fewer than 2 solo photos, cut-outs only from main-subject frames; team / league photos only when the caption ties the person to that team or names the league (LIV); article images are not used for teams. Candidates per subject 16 -> 32, media search 10 -> 16 (both free). Photo fields `verified`, `verifiedBy`, `main`, `shot`, `focus` on findPhotos / prepareImagery.
- **`_asset-service.js`:** findPhotos takes `teams / opponents / others`, wires `verify` (replaces the Haiku `generate-photo-pick` ranking; same feature name and spend gate), cache key v5.
- **`_composer.js` (photo parts only):** `photoFactsFor`, `resolvePhotos` passes the brief facts, keeps verified photos only, searches teams by full name ("Inter Miami CF", not the college "Miami"), the quick local fallback keeps headline-led photos only; `photoKey` treats one agency frame under several file names as one photo; the relaxed pass and a new `distinctPhotos` step give every design its own photo whenever its person / team has another one; `readCreative` no longer reads "the Connecticut Sun" as a person. **Contract for agent B:** `direction.photo = { src, person, verified, verifiedBy, kind (action | portrait | celebration | reaction | offfield | group | crowd | venue | object), focus ({ x, y, w, h } 0-1 or null), main, cutoutOk }`; the same fields on `input.photos`. When nothing verifies, the person has no photos and the planner goes type-led / logo-led.
- **Labelled set:** `scripts/fixtures/gen5-photo-labels.json`, 22 subjects (18 named players and coaches, the LIV league story, the Detroit Lions team), 513 real ES photos labelled by eye (main / present / absent, off-field, other team, graphic), with opponent and namesake traps. Text layer: wrong-person photos kept anywhere 63 -> 3 (14.6% -> 1.7%; a car shot, a tiny far-away figure, an injured Lions player on a cart), in the top 5 the composer keeps 14 -> 2 (other people 10 -> 0), not-the-main-subject 33 -> 11, main-subject photos kept 137 of 206. With a simulated model answering from the labels: 0 wrong, 150 kept; with a model that can never tell (all unsure): 2 wrong.
- **Real-photo lab (the 29 briefs + the LIV brief, code plan, no AI key, judged by eye):** designs showing someone other than the named person / team 16 -> 0 (before: Mahomes rookie, Aaron Glenn, Ben Shelton x2, Flavio Cobolli, Curry and LeBron on Jokic, Shedeur Sanders on Parsons, the Texas coach as Arch Manning x2, a Duke QB for Inter Miami, Sun opponents for a Fever story...); objects shown as the person (shoe cut-outs, cars) 4 -> 2 (Verstappen's own car); photos repeated inside a run 27 -> 8 (only subjects with fewer verified photos than designs). The Fever story is now type-led (no verified Aliyah Boston photo). Sheets: scratchpad `gen5a/compare/*.jpg`.
- **Cost and time (estimates, need a live check):** per subject call ~8.6k input + ~0.6k output tokens on Sonnet ~ $0.023 (team ~ $0.012); a typical run (1 person + 1-2 teams) ~ $0.035-0.05, before ~ $0.005 with Haiku: about +$0.04 per run, logged under `generate-photo-pick`, spend-gated, $0 on a repeat within 7 days. Time: the check runs beside the size probe; ~+3-6 s per subject in parallel; per-subject budget 20 s -> 26 s (`GENERATE_PHOTO_BUDGET_MS`), call timeout 16 s.
- Tests: new `scripts/test-gen-photo-verify.mjs` (text classes, decide, teams / leagues, the labelled-set ratchet, mocked vision call / cache / tier, findSubjectPhotos contract, asset-service wiring, composer contract, distinct photos, the LIV plan). `run-suite.sh gen tour`: all pass; full suite: only the 3 accepted failures (test-gen-imagery and test-tour failed on the first full run and were fixed: a fans photo for a team, the release-note date order). `check-generate-designs` stays at 452 / 75 / 55.
- Release note `2026-11-21-gen5-photos`. No client files changed (no cache-key bump); editor exports untouched.
- Unverified until deployed: the Sonnet verdicts on real photos (accuracy, latency, cost per run), the ES agency pool (needs the MCP token; the lab uses WP media + articles only).
## 2026-11-19 — Suhail (Claude): video explainers, better editing, Trends, a more natural voice (branch feature/explainers)
- Status: `[committed on feature/explainers — not pushed]`. Scripts only (`scripts/explainers/`): no page, API or export changes, no cache keys.
- **Edit** (`lib/edit.mjs`, new): dead time trimmed (no voice / cursor / click / visible change past 1.2 s -> 0.5 s; spinner-only waits sped up to 1.2 s), chapter holds with a title card, a camera path (zoom 1.3-1.8x on what is clicked or typed into, pans within a step, eases back out between steps; two critically damped springs = S-curve moves), short lower-third caption chunks (top only when the zoomed target is low), voice spans for ducking.
- **Encoder** (`compose.html`): camera applied to app, cursor and ripples; animated title / chapter / end cards in ES style (Acumin Pro Condensed Bold from `fonts/`, ES blue highlight boxes, no purple); music bed under the voice (voice normalised to -18 dBFS, bed -26 dBFS, ducked 12 dB under each line, 1.6 s fade in, 2.8 s fade out); `analyze` (frame diffs), `loudness` (RMS of the finished MP4). Capture at 1.5x pixel density so zooms stay sharp.
- **Voice** (`lib/capture.mjs`): `--voice` / `EXPLAINER_VOICE`, else the best installed English voice: any "(Premium)" (Ava, Zoe, Evan, Nathan first), then "(Enhanced)", then Samantha; logged per run. Installing a Premium voice later needs no code change. Scripts rewritten: contractions, shorter sentences, friendlier, same facts.
- **Music**: `--music <file>|none` / `EXPLAINER_MUSIC`, default `~/Downloads/frameup-audio-upload/calm-lofi.m4a` when it exists; read at encode time, never copied into the repo.
- **Trends** (`flows/trends.mjs`, new; server stub builds the feed with the real `trend-design.js` from synthetic RSS, AI angles answered locally): board + signals, AI angles (why fans care, headline ideas), sport and newsletter filters, post kit, Design post -> Generate with a ready brief.
- Recorded: Video Ads only (owner's call; scratchpad `explainers/`). Trends, Reels Studio and Generate flows are ready to record with the new editing but were not recorded (Generate's designs are being rebuilt).
- Tests: `scripts/test-explainers.mjs` (four flows, Trends stub, voice pick order, edit trims / holds / camera smoothness / caption chunks).
- Encoder fixes found in review: frames are prefetched by output time (every frame the next 2 s of the edit shows; the old look-ahead skipped most frames and froze the picture for up to 9 s), a frame on screen is never closed (drawing a closed bitmap killed the render loop and hung the encode), a fresh encoder page per encode, and a Node-side timeout so a dead renderer fails instead of hanging. The log now reports stale draws (0 in the final Video Ads cut).

## 2026-11-19 — Suhail (Claude): team rule A, direct pushes to main, no PRs (branch chore/team-setup)
- Status: `[pushed]`. Owner chose direct pushes over pull requests.
- `CLAUDE.md` / `ONBOARDING.md`: everyone pushes to `main` after "push": fetch, rebase, keep both sides on conflicts, run checks, `git push origin HEAD:main`; never force-push. PR template removed. GitHub admin asked to block force pushes and deletion on `main` only.

## 2026-11-19 — Suhail (Claude): team setup for more than one person (branch chore/team-setup)
- Status: `[committed on chore/team-setup — not pushed]`.
- `CLAUDE.md`: team rules first (session start, own branch `<name>/<topic>`, never push to main, ask before push, stay in your area, conflicts, edit-log format with names, security, design / cost / cache-key rules, checks, releases); the existing UI QA section kept as is.
- `scripts/release/`: the release kit moved into the repo (merge.sh, union.py, jsonmerge.py, bump.py, inline-syntax.mjs) plus `run-suite.sh` (whole suite or a subset; fails only on new failures).
- `ONBOARDING.md`: setup for a new teammate's Claude Code (access, clone, git identity, tools, account, no keys) and how a change flows to a PR.
- `.github/pull_request_template.md`: checklist (rebased, suite, viewports, cache keys, edit log, release note, cost).
- From now on every entry starts with the person's name.

## 2026-11-21 — Generate v4 UI: ideas, ETA, sources, AI usage, briefs (gen4-ui, branch feature/gen4-ui)

- Status: `[committed on feature/gen4-ui — not pushed]`. Base fix/generate-timeout. Agent B of 3 (owner points 1, 6, 7, 8, 10).
- **Focus view (#1):** suggestion chips show the whole text (the old `clean(text, 60)` cut "…irrelevant, an"); no "Apply:" prefix. New engine helpers in `generate-assistant.js`: `reviewCritique` (uses the server's `design.review = { autoFixed, suggestions }` from verdict / direction / scene), `normalizeReview`, `isRepair` (repairs are never offered as ideas, also for an older server and the quick check), `fixedLine`. "Fixed while designing: …" (autoFixed + the judge's in-code fix) is one quiet line in the assistant, the card's director note and the Director tab; "What could be better" became "Ideas to try". Shorter placeholder (it was cut), taller input, cost badge only once the chat costs something, starters are creative asks.
- **ETA (#6):** `generate-focus.js` util `etaModel / etaEstimate / etaRecord / etaProgress / etaLabel` (creative: 22 s + 5 s a design + 14 s with a named person (photos + cut-outs), 4 s without; templates 12 s + 3 s a design), corrected by this browser's last 12 runs (`frameup.generate.durations.v1`). Shown next to the cost before a run ("~55 s") and as a bar + "About 25 s left" + clock while running; past the estimate it says "Taking longer than usual", near 180 s that a notice will show if it stops.
- **Sources (#7):** "Based on these ES stories" is now a collapsed Sources card: what it is (the ES articles the facts came from, to check them), count, newest first, dated rows, external-link icon.
- **AI usage (#8):** card always opens a details popover (320 px beside the sidebar): spend + left + calls, per-tool rows with bars, the team line (shown to everyone: /api/ai-status already sends the aggregate to all signed-in users) and what happens at the team cap, what counts, reset in local time + UTC, free mode explained. CSS in `es-ui.css` (es-usage block).
- **Briefs (#10):** `TrendsLogic.briefFor` writes a real brief from the trend's own words (who: headline, related headlines as Context, Why fans care), no Team / Sport lines, no outlet names. The league is kept beside the brief (`rememberSport` / `sportForBrief`, localStorage, keyed by the first line; Home passes `&league=`) and `withSport` adds it as a last "Sport:" line only in what Generate sends (the server reads it). `tidyBrief` converts old labelled briefs (Recent, old links, ES MCP topics). Live trend tiles, trending chips, Trends and Home all use the same builder. Try examples rewritten as full briefs (same facts).
- Tests: new `scripts/test-gen-v4-ui.mjs`; updated test-gen-brain (chip label), test-trends-hero (brief shape), test-home-today (league param). `check-generate-ui.mjs`: 20 states (new: sources-open, progress-long, usage-open), review fixture on the plan, behaviour checks for the hand-off brief, ETA before / during / long, full-text creative-only chips, fixed line, sources. 0 problems.
- Cache key `20261121-gen4ui`: generate-assistant.js, generate-focus.js, generate-creative.js/.css, app-shell.js, es-ui.css, trends-logic.js, frameup-home-today.js (every page that loads them; index.html only the key strings, no render-path change). Release note `2026-11-21-gen4-ui`.
- Merge notes: agent C adds one marked line in `generate-creative.js` exportCard and a script tag in generate.html: no overlap with these hunks. Agent A's `design.review` is read from `verdict.review`, `dir.review` or `scene.review`, items as strings or `{ text | what | note }`.
## 2026-11-21 — Generate v4 (A, gen4-quality): the count honoured, fixes while designing, board-grade designs, no sport tags
- Status: `[branch feature/gen4-quality, not pushed]`. Owner points 2, 3, 5, 9 (contract `scratchpad/gen-v4-contract.md`). Parallel with gen4-ui (B) and gen4-learning (C).
- **Root causes found (all briefs, not one example):**
  - `_composer.js` `photoKey` keyed every proxied ES photo (`/api/es-image-search?image=...`) as "es-image-search": a run kept ONE photo, so designs fell back to type-only posters and sets came up short ("asked for 4, got 2"). Now keyed by the proxied image.
  - The code plan's focal / family / photo caps had no relaxed pass, so a story with no stats stopped at 2-3 designs. Now strict passes, then relaxed passes (photos may repeat, families still vary), then a top-up (`topUp`) and a last-resort second take: 1-8 always delivered.
  - Weak archetypes were picked first (typographic, big-number, unit-grid, prize-poster). New `TIER` from a real-photo audit of every archetype (sheets `gen-v4-out/quality/catalog-before/`); strict passes use tier 1-2 looks only and must show the named person when ES has photos; type-only posters only fill what nothing else can. `ensureLight` keeps light and dark mixed.
- **Renderer (`frameup-compose.js`):** sport / league kickers stripped (`cleanKicker`, no `input.sport` fallbacks; composer kickers are '' or a name tag); empty tag boxes and faded boxed images never drawn (`fadedImage`); typographic poster rebuilt (3+ word headline, no art box, cut-out or photo anchors the foot, else the words fill the poster with a deck line); big-number drops its 38% washed photo and stands the player cut-out beside the number on 4:5; light-stat and split-panel fill their space without a tag; type-knockout starts at the top. New `repair(scene, repairs, ctx)` (`REPAIR_OPS`: the FIXES plus flip-tone, headline, label, drop-stat, remove-tag, drop-image, swap-photo, use-cutout, use-photo), every step re-checked by `checkScene`. `scoreReport` flags an empty half.
- **Design-time fixes:** server `designTimeFixes` repairs each candidate's free-check issues; the judge now returns `repairs` (ops + replacement text) and at most one creative `idea`; the page (`generate-creative.js` `repairPicks`) applies the repairs, re-renders and asks the judge ONE second look (`recheck: true`, feature `generate-creative-recheck`, 15 s, only while the run is under 110 s), then applies what is left. Contract: `design.review = { autoFixed, suggestions }` on `card._review`, `card._dir.review`, `FrameUpCreative.review(id)` and the plan's public directions; suggestions creative only ("Try ..."). Repairs and old-style notes still reach the learning model (`issues`).
- **Copy:** code headlines keep their colon ("Rob Manfred: MLB owners won't compromise"), never chop a quote, never a sport / team alone; "Formula 1" is a name, not a number; labels stop at "against / vs".
- **Imagery (`_imagery.js`, no vision key):** an ES story image led by another person's name drops; off-field shots (wife, red carpet, premiere) drop; agency game captions count as action.
- **Spend:** art director Sonnet by default (`GENERATE_ART_DIRECTOR_MODEL=auto` brings back Haiku-first; Haiku fallback if Sonnet fails), 40 s step budget; concept art only for prize posters on stories with no person photo. Est. per 4-design run: before ~$0.03-0.06, after ~$0.06-0.09 (Sonnet director ~$0.025, judge ~$0.025, recheck ~$0.01). Logged per feature, shown in the run summary.
- Tests: new `scripts/test-gen-quality.mjs`; `test-generate-run.mjs` (repair loop case); `test-gen-director.mjs`, `test-gen-brain.mjs` updated for the repairs contract; `check-generate-designs.mjs` ceilings 86/59/490 -> 75/55/452.
- Sheets: `scratchpad/gen-v4-out/quality/` (before, after, compare, count-8, catalog-before). Lab: `scratchpad/qlab/lab.mjs` (real ES photos + macOS Vision cut-outs, real page run()).
- Cache key `20261121-gen4q` (frameup-compose.js, generate-creative.js in generate.html). Release note `2026-11-21-gen4-quality`. Generate composed designs change on purpose; editor exports untouched.

## 2026-11-21 — Generate: no more 504 timeouts (Claude, integrator)

- Live error log: `/api/es-generate` returned 504 five times on Creative runs after imagery v3 (60 s function limit). A pre-render timeout made the page fall back to the ES template flow.
- `vercel.json`: `api/es-generate.js` maxDuration 60 → 180, `api/gen-assets.js` 60 → 120 (Enterprise plan).
- `_composer.js` `resolvePhotos`: each subject's `findPhotos` has a hard budget (`GENERATE_PHOTO_BUDGET_MS`, default 20 s); on timeout the quick local ES search serves that subject.
- `generate-creative.js`: a 504 / timeout before any design shows "That took too long" with Try again, instead of silently switching to templates. Test added to `test-generate-run.mjs`.

## Standing rules
- Repo: `essentiallysports-tech/essentiallysports-design-tools`, origin = org repo directly (not a fork).
- Always give a local preview link before pushing.
- "push" = commit + push straight to `main` (deploys live via Netlify).
- "roll back" = revert to the commit before the last push.
- No unrequested extra work — ask before doing anything beyond what was asked.
- Local preview: `python3 -m http.server 8935` via `.claude/launch.json` (config name `design-tools` lives
  in the sibling session-root repo's launch.json, since preview tooling reads from there).

---

## Entries

### 2026-11-21 — Generate v4 point 4: learn from what goes final (branch feature/gen4-learning)
- Status: `[committed on feature/gen4-learning — not pushed]`. Agent C of the gen-v4 set; based on fix/generate-timeout.
- **Capture** (`frameup-learning.js`, new, `window.FrameUpLearning`): on every Generate download it diffs the design as delivered (history entry 0) against the downloaded version: headline / kicker / body words, photo swapped (no-person scene shot, player photo or cut-out), size, palette flip, shuffle, fixes, assistant asks. Shuffles send a `reject` from the `frameup:design-changed` event (no hook). Hooks: one line in `generate-creative.js` (`exportCard`), one script tag in `generate.html`; `generate-focus.js` needed none (its export goes through `exportCard`).
- **Learning** (`_creative-memory.js`): `chg-*` change lessons per archetype / sport / global ("On Stat Stack, people shorten the headline (9 to 3 words)"), stored as kind `avoid` rows (no migration). Unchanged exports = strong taste for the archetype and tone; shuffles = rejects. Same 21-day decay. Change lessons score hits / recurrences only on exports (the outcome), never on the judge pass.
- **Injection**: director gets every archetype's change lessons plus a ranking line (`lessonsFor({ archetypes: '*', limit: 7, rank: true })` in `es-generate.js creative()`); judge gets "not finished: fix it now" for its archetypes. Size lessons are admin-only. One marked hook line in `_composer.js` (`MEMORY.rankDirections?.(base, ...)`) orders the code-plan fill by the learned bias.
- **Admin trend**: every export's summary (unchanged / changes / repeats) rides in the `design_exported` row's `payload.learn`; `creative-lessons` returns `trend` (admins, `is_es_designer_admin`). Dashboard: new "Generate learning" card (`#gen-learning`) with weekly repeat-change rate, ship-as-is rate, top changes, active lessons, compositions.
- Tests: `scripts/test-gen-learning.mjs` (added to `test:generate`).

### 2026-11-19 — Video Ads: CFB / MLB clip sourcing + trusted sources only (branch feature/va-clip-sources)
- Status: `[committed on feature/va-clip-sources — not pushed]`. From origin/main 3d4d45a.
- Owner asks: (1) "NFL a lot of clips, CFB and MLB very few"; (2) "all videos should be from trusted sites: team websites, X, Google Videos, team accounts, league websites".
- **Root causes (CFB / MLB few clips):**
  - The daily library prefetch never runs on live (`/api/clips-prefetch` 503: no `CRON_SECRET` in the Enterprise project), so every list is a live per-request search, and every live source was X-only (Haiku x.com web search, Grok x_search / Sonar fallback, X links found on Reddit / Bluesky). Web indexes barely cover fresh college-program and MLB posts; NFL accounts post and get indexed far more.
  - By moment "All sports" counted all sports' moments together (`enough` = 12): a full NFL pool skipped the top-up for CFB and MLB entirely (regression test in `test-video-ads-clip-sources.mjs` §6).
  - One 5-day window: CFB plays weekly, so last Saturday's games fell out by Thursday; MLB is in its offseason (World Series ended Oct 28-29), so 5 days = nothing.
  - Coverage: 23 CFB programs missing (9 ACC, 7 Big 12, Northwestern, Rutgers, 5 top G5); CFB team searches asked `@CFBPlayoff` first instead of the team's conference; team tagging read "Kansas State" as Kansas too.
  - Rules classifier missed long MLB.com / ESPN play titles ("tosses 5 2/3 scoreless innings").
- **Fixes:**
  - New free source `netlify/functions/_clip-source-sites.js` (id `sites`, no keys, no AI): CFB = ESPN site API (this + last week's FBS scoreboard -> finished games -> each game's play clips, MP4 on espnmedia-cdn, 1080p measured from the file header); MLB = statsapi.mlb.com (schedule -> finished games -> MLB.com highlights, 1280x720 MP4s on mlb-cuts-diamond). NFL untouched. `CLIPS_SITES=off` switches it off. In-memory cache (lists 15 min, finished games 6 h; MLB's occasional empty-highlights answer is not cached).
  - Windows per sport (`windowFor` in video-ads.js): NFL 120 h (unchanged), CFB 168 h, MLB 720 h in the offseason (Nov 5 - Feb 19), labelled "Recent highlights (last 30 days)"; no MLB game in the window -> MLB.com's last games of the season, `via: 'lastgames'`, note "No MLB games in the last 30 days — showing highlights from the last games of the season (Oct 28)".
  - Moments: each sport needs its own share (enough / sports, >= 3); free top-up and the one paid round only for thin sports. Reply has `windows` per sport.
  - Handles: CFB 50 -> 73 teams (every Power Four program + ND + Boise State, Memphis, Tulane, UNLV, JMU; names / colours / logo ids from ESPN's team API, handles checked live on fxtwitter); conference accounts per team (`conferenceFor`), CFB league list reordered (SECNetwork, BigTenNetwork, accnetwork, Big12Conference first) + NCAAFootball; MLB league + Cut4, media + CBSSportsMLB. Prefetch batches 10 -> 12 (<= 12 teams each).
  - Trusted only: new `netlify/functions/_clip-trust.js` is the one allowlist (X accounts in video-ads-sources.js; league / network / team / athletics sites + their video CDNs; Google redirect links judged by their target). Used by assessClip (reason `untrusted`), runSources (untrusted candidates dropped before any fetch), searchRound, libraryClips (old fan rows hidden), checkMedia hosts (Reddit / Bluesky / Streamable files no longer search results), and the `clip` mode (pasted links still work, reply `trust: { trusted, kind, label }`, page shows "Unverified source"). Every clip carries `trust.label` ("@Yankees · team account", "MLB.com · league site", "ESPN · network"), shown on clip and moment cards. Web-search prompt now asks for official accounts only.
- **What the cron adds if `CRON_SECRET` is ever set** (no Vercel change made): every team refreshed daily into the library (instant, free lists), AI game-action verdicts (`clips-classify`, $0.30/day cap), engagement re-reads for trending order, dead-link checks. Sourcing above works without it.
- Cost: no increase. The new source is free (public JSON + a 64 KB header read per ESPN clip); paid caps unchanged ($0.06 search, $0.03 widen, $0.03 moments, Grok $0.03); free mode now returns CFB / MLB clips with no AI at all.
- Live checks (no keys, 2026-11-19): CFB Alabama 8 ESPN clips (1080p), CFB red teams 25, MLB Brewers 21 (World Series, last 30 days), Yankees 24 (labelled last games, Oct 8), moments All sports in free mode CFB 23 / MLB 16. NFL free mode unchanged.
- Tests: new `scripts/test-video-ads-clip-sources.mjs`; updated test-video-ads-clips (fan posts -> untrusted), test-clip-library (ESPN-style trusted source instead of Bluesky uploads, 12 batches). Cache key `20261119-clipsrc`: video-ads.js, video-ads-findclip.css (video-ads.html), video-ads-teams.js (video-ads, design-system, generate, reel-maker). Release note `2026-11-19-video-ads-clip-sources`.
- Not done: no Google Videos search path (needs a paid key / scraping); Google result links are accepted when they resolve to a trusted site. NFL gets no site source (owner: NFL is fine). X-handle trust is account-based; a trusted account reposting someone else's video still counts as that account.

### 2026-11-21 — Final QA: Generate (branch qa/final-generate)
- Status: `[committed on qa/final-generate — not pushed]`. From origin/main 6769e54. Final-QA agent 1 of 6 (area: generate).
- **New checks** (real headless Chrome over CDP, no deps, skip when Chrome is missing; shared harness `scripts/_qa-chrome.mjs`, fixtures `scripts/_qa-generate-fixtures.mjs`):
  - `scripts/check-generate-ui.mjs`: 17 Generate states (idle, trends offline, typed brief + ES templates, on-brand open, loading, Creative results, Creative results from the live plan shape, card panels, director note open, focus view x 4 tabs, limit error, templates "no designs", free mode, one design) x 1440/1024/375 x light/dark = 102 sweeps. Fails on doubled borders, empty bands, clipped / overflowing text, choice rows that hide options, horizontal scroll, misaligned cards / action rows / buttons, non-ES fonts, purple, unlabelled controls, >1 primary button, console errors, broken images, contrast; plus 16 behaviour checks (clicks do what they say). Off-grid spacing is reported. `QA_UI_SHOTS=<dir>` saves screenshots.
  - `scripts/check-generate-designs.mjs`: 24 briefs through the real composer (fake asset service, SVG figures, no AI/network) -> every fitting composition x 3 variants at 4:5 + 9:16 + 1:1 = 3,142 renders. Fails on a number under a cut-out's head (the check finds the head from the cut-out's own pixels), text over a face, missing images; text collisions / cut-off text / empty thirds are ratcheted at today's counts (86 / 59 / 490, mostly 1:1 and 9:16 resizes) so they can only go down.
- **Live bug (owner): Creative showed its designs, then Generate switched to the template flow.** Root cause: `addCutouts()` in `generate-creative.js` set `plan.imagery.cutoutCost`, but the server never sends `plan.imagery` (the composer's plan has no `imagery` key). Whenever the page made cut-outs (every brief naming a person with an ES photo), it threw `TypeError: Cannot set properties of undefined (setting 'cutoutCost')`; `run()`'s catch cleared the grid and returned 'fallback', so `generate()` ran "Directions first" / v1 templates. Reproduced in check-generate-ui (state results-live, the live plan shape) and test-generate-run. Fix = the integrator's fix/generate-flow hotfix, merged in compatibly: guard `plan.imagery`; designs on screen never fall back (each later step guarded, a calm notice instead); caught errors go to `FrameUpErrors.report` (limit / budget replies are not logged as errors). New `scripts/test-generate-run.mjs` (real run() in Chrome with a fake page API: plan with / without imagery, failing preview / summary / research / tracking, failure before render, limit).
- **Fixes:**
  - Renderer (`frameup-compose.js`): heads and faces stay clear. `headZone` finds the head from the cut-out's alpha (a raised arm / club / bat is too thin to count); after a first pass `planHeadroom` moves the figure (down / sideways, head on the design, >=70% of it in frame) so no number drawn behind it touches the head and no text drawn over it covers the face; when no move clears a number, the number is set smaller above the head. One extra pass only when needed. Number under head 130 -> 0 designs; text over face -> 0. Generate composed exports change on purpose (only designs that had a clash). Editor exports cannot change (index.html does not load frameup-compose.js).
  - Composer (`_composer.js`): "1000+ rushing yards" is now a fact (count, suffix +), so the design can use it; a headline never ends on a word that pointed at a number ("JOSH ALLEN GOES OVER").
  - Cards (`generate-creative.css/.js`): the badge row never wraps (long layout names shorten with an ellipsis + title), card names one line, the story always 2 lines high: cards in a row match and their toolbars line up (was 696 vs 728 px).
  - Phones: Tone / Audience segmented controls wrap into rows instead of a hidden sideways scroll that cut "Emotional" in half; the Format picker wraps into rows at <=930 px container width (was a carousel cutting the last card).
  - 4px grid: generate-owned paddings / gaps of 3 and 6 px moved to tokens (gen-kbd, gen-look__new, gen-tchip__logo, gen-fcard__art auto, gen-cc__who, gfx-btn, gfx-tab, gfx-src).
- Tests: new `scripts/test-generate-qa.mjs`, `scripts/test-generate-run.mjs`. Full suite = the 6 allowed failures only. Cache key `20261121-qa-generate`: generate-creative.css, frameup-compose.js, generate-creative.js (generate.html).
- Not done (reported): layout debts in a few compositions at 1:1 / 9:16 (trading-card, prize-poster, photo-mosaic, sticker-collage, empty lower thirds when the no-AI plan has no body copy); shared es-ui spacing (es-segmented__item 14px, es-chip, es-kbd, es-input) left to the pages owner; the "New: tours" corner card covers the composer on phones (tours owner). No release note added (tours/updates.json is shared; add one combined note at merge).
### 2026-11-21 — Final QA: Video Ads (branch qa/final-video-ads)
- Status: `[committed on qa/final-video-ads — not pushed]`. Final QA agent 2 of 6, from origin/main 6769e54.
- **New check** `scripts/check-video-ads-ui.mjs`: real headless Chrome over CDP, local static server, every `/api/*` stubbed per scenario (ok / empty / error / free mode), external thumbnails, clips and logos served from local fixtures (`design-request-banner.webm` is the clip). Sweeps 75 states (Copy: 5 styles, 3 brands, zones, lint, Ask AI open / context / options / grammar / chat / error, daily set loading / done / error; Clip: by team incl. multi-pick, loading, results, angles, empty, error; by colour multi / results / empty / error; by moment loading / done / empty / error; library done / empty / error; link empty / YouTube / error / ok; stage with a clip: play, pause, 3 sizes, Meta preview at 3 sizes, safe zone, Frame and Tint rail, zoom; Export: sizes, 4 sound modes, 3-style grid, preflight, a real MP4 recording (1440), set mode; fresh page no-clip and animated; free mode) at 1440 / 1024 / 375 in light and dark (442 audits, ~190 s). Fails on doubled borders, empty bands and extra flex gaps, clipped text, text over text, horizontal scroll, misaligned cards / buttons / action rows, non-ES fonts, purple, unnamed controls, more than one primary button, console errors, broken images, contrast; checks behaviour (each main button does what it says); off-grid spacing is reported (`VA_WARN=1`). A canary plants one of each defect first so a check that stops working fails. `VA_ONLY=375`, `VA_SHOTS=dir`, `VA_ALLSHOTS=1`.
- **Fixed**: "No sound" and the source tag collided on clip thumbnails (now an icon with screen-reader text); "Use clip" / "Use this" / "Animated background" were repeated primaries and Next was primary beside the step's own key action (Next is now primary only when the step has no primary of its own); the 4 sound sliders had no accessible name (a label wrapping an `<output>` labels the output; `for=` added); the user's Ask AI bubble text was 2.9:1 in dark (theme.css paragraph rule; bubble text now has a class); dark `--va-ink-3` lifted to #8A96AC (clip captions and "no clip" card text were 4.3:1); dark toast action 4.4:1; empty Ask AI output added a 12 px band; "Also: Condensed , Us vs Them" spacing; free mode no longer offers a pointless "Try again", and the Ask AI quick actions are marked `data-ai-only`; phones fold the Frame / Tint rail on a step change (it left ~70 px for the new step); "Using your The Huddle settings" toast reworded; obvious off-grid spacing (toolbar, team pill, swatch rail, tag gap).
- Cache key `20261121-qa-video-ads`: video-ads.js, video-ads.css, video-ads-findclip.css (video-ads.html, and design-system.html for video-ads.css). No server or render-path change; editor exports untouched.
### 2026-11-21 — Final QA 3/6: Reels Studio sweep + fixes (branch qa/final-reels)
- Status: `[committed on qa/final-reels — not pushed]`. Based on live origin/main 6769e54.
- **New check** `scripts/check-reels-ui.mjs` (+ in-page audit `scripts/lib/reels-ui-audit.js`): headless Chrome over CDP, no deps, static server with `/api/*` stubbed (fixtures in `scripts/fixtures/reels`; the script is the server's own code plan, AI off, no network, no keys). Walks reel-maker.html at 1440 / 1024 / 375, light + dark: Story (trends loading / loaded / empty / error, trend picked, "Start from data" collapsed + expanded, Brief + empty-brief error, All settings), Make → Review (every fold, quality checks, all 4 styles), Export (organic, paid, one real MP4 export at 1440), Game Swing (recent / live-empty / search / error + retry, story with key plays, review, sources, export), Replay (X link + bad link, library + error + empty, upload, clip card with trim, story, review with frame scrubbers, carousel view, export, paid footage warning), Archive (search, no results + ESPN-id fold, own angle, story, review, carousel, export, carousel zip export), free mode and server-offline drafts. About 330 states, ~3 min. Fails on doubled borders, empty bands (incl. zero-size items that still take a flex gap), clipped / cut text, boxes sticking out of their parent, horizontal scroll, uneven cards / buttons in a row, non-ES fonts, purple, unlabelled controls, >1 primary, console errors, broken images, contrast, a toast over Back / Next / Export, and the step bar wrapping. Off-grid spacing is reported only (`REELS_WARN=1`).
- **Fixed** (reel-maker.css block "final QA" at the end, reel-maker.js, reel-lint.js): empty meta / voice / clip-pick slots no longer add a 12–16px gap; trend skeleton rows 8px wider than the list; Export's "Where it will run" control 8px past its column (scoped `box-sizing`; root cause is `.es-segmented--full` in es-ui.css, left for the pages owner); Revise / X link / ESPN-id / photo search buttons 40px beside 44px fields; "Pick another" 32px beside "Use this clip" 40px; Voice fold said "Voice is not set up here." twice under a redundant VOICE heading; long X source URLs ran out of the rights card; 5-step bar on a 375 phone wrapped the tour help onto its own row; toasts covered Back / Next / Export (now centred under the preview on wide screens, above the bar on phones); paid-ads gate message ended ".)."; obvious off-grid spacing (strip, status line, ratio, gate, rights rows, beat fields).
- Cache key `20261121-qa-reels`: reel-maker.css, reel-maker.js, reel-lint.js (reel-maker.html only). Reels exports unchanged (no render file touched; the lint message text changed only).

### 2026-11-21 — Final QA 4/6: editor (Social, YouTube, Newsletter) (branch qa/final-editor)
- Status: `[committed on qa/final-editor — not pushed]`. Based on origin/main 6769e54.
- **New check `scripts/check-editor-ui.mjs`** (extends check-panel-hygiene's harness: headless Chrome over CDP, static server, `/api/*` stubbed, fake session, settle-and-retry once). Sweeps every template of all three workspaces at 1440 / 1024 / 375, light + dark, six tabs in parallel (~4 min, 648 states): every inspector section opened, a layer selected (1440), export menu, zoom, dock ES Image Pool search and Layers toggled (first template per combo), every phone bottom-nav sheet per template. Fails on doubled borders, empty bands (sections, gaps between dividers, empty phone sheets), clipped text, clipped focus / selection rings, controls spilling out of their bordered box, controls overlapping controls, page / inspector horizontal scroll, mismatched button / card heights in a row, non-ES fonts, purple, unlabelled controls, more than one primary in view, console errors, broken images, contrast (text over the artwork is sampled from the canvas), and the dock fitting its column and centred under the canvas; plus behaviour (template sticks, export menu opens, zoom changes, layer selection updates the header, sheets open and close). Off-grid spacing is listed with EDUI_VERBOSE=1 and fails only past a baseline (103 distinct selectors). Shadow DOM is walked. Debug one state with `EDUI_PROBE='{"width":375,"theme":"dark","ws":"newsletter","value":"widgets","sheet":"content","shot":"/tmp/x.png"}'`; `EDUI_ROOT` points it at another checkout (used for the before count).
- **Before / after** (same final check): see the QA report; after = 0 problems.
- **Fixes**: canvas dock capped by the real column (Layers rail / open column + inspector, editor-polish.css; the design-tokens.css cap assumed an open 240px Layers column → 166px dock at 1024) and its image buttons wrap; dock no longer pushed 51–72px off-centre by margin-inline:auto; dock search stacks under 1280. Below 1280 an open Layers list floats over the canvas as a drawer starting under the canvas bar (studio-inspector.css) instead of squeezing the canvas to 176px (empty-canvas buttons spilled, the canvas bar slid under Export). Layer "Aa" swatch uses the editor's own text colour (white on white before). Dark empty-canvas hint text readable on the white canvas. Listicle Remove 32px like Change. Selected-colour / focus rings no longer clipped by open sections (overflow: clip + 6px margin). Dock search submit is a quiet button (was a second primary). Phone: empty sheets say "No … settings for this template"; trailing dividers dropped; Media sheet Upload image secondary (one primary); dark sheets no longer paint white cards under light labels or #2A2D34 square-cornered bands; paste-link fields 44px so the input stays inside; image tool tabs use Roboto and a 5:1 active colour. Canvas bar chips on the 8px grid.
- `test-canvas-action-dock` passes: its Content-panel regex now allows the infographic-fields entry between `.text-card` and `swipe-button-card` (still asserts Swipe Button is in Content), plus new static asserts for the dock cap / wrap / centring; the live overflow check is check-editor-ui.
- Exports: render path untouched; 9 canvas renders (3 per workspace) byte-identical base vs HEAD.
- Cache key `20261121-qa-editor`: studio-inspector.css, editor-polish.css, frameup-editor-ui.css, frameup-editor-ui.js (index.html). Release note `2026-11-21-qa-editor`.
### 2026-11-21 — Final QA: pages (branch qa/final-pages)
- Status: `[committed on qa/final-pages — not pushed]`. QA agent 5 of 6 (Home, Trends, Gallery, account menu, Profile, Settings, Tours, What's new, search, phone menu, UI Library, How FrameUp works, 404).
- **New check `scripts/check-pages-ui.mjs`** (+ in-page scanner `scripts/lib/ui-scan.js`): headless Chrome over CDP, no npm deps, local static server, `/api/*` stubbed, every Supabase call answered through CDP Fetch (nothing leaves the machine except Google Fonts), fake session. The Trends feed is built by the real `trend-design.js` from synthetic RSS. 13 page loads x 3 widths (1440 / 1024 / 375) x light + dark, 182 states: Home (account menu, What's new, Tours picker, welcome offer, tour step, search, AI usage card, phone menu, trends-down + free mode), Trends (cards, list, 3 sports, post kit, shortcuts, newsletter filter, error, empty), Gallery (workspace, type, no results, viewer, empty, error), Profile, Settings, UI Library, How, 404. Checks: doubled borders, empty bands, clipped / overflowing text, short labels cut by an ellipsis, cut placeholders, page scroll, card heights / action rows / button heights, inconsistent type for the same element, non-ES fonts, purple, unlabelled controls, >1 primary button per layer, console errors, broken images, contrast; off-grid spacing as warnings (`PAGES_WARN=1`). Behaviour assertions per state (menus open, filters filter, viewer opens, Settings shows the live limit). Opt out per element with `data-qa-allow="<kind>"`. ~3–4 min.
- **Fixed:** Home phone hero empty band (index.html @680px: slide = banner + buttons, no fixed height); Home phone tool tiles cut to one line; Home and Gallery post titles cut to one line (now 2); Profile at 375 scrolled sideways (hidden avatar file input widened by a shared phone rule); Settings "of $20" next to the sidebar's "$50" (now reads /api/ai-status); Settings row titles drawn in two styles (design-tokens.css label rule now skips `.acc-row__title`); selected chip count 3.1:1 (es-ui.css, no opacity); How FrameUp works title squeezed to one word a line at 1024; stale "Collapse the sidebar" tips (the sidebar no longer collapses); search placeholder cut on phones ("Search FrameUp…"); UI Library find placeholder; Gallery "posted link" placeholder ("Paste the post link"); sidebar logo / search / nav icons on one 8px inset.
- **Left:** Video Ads components in the UI Library have 3.7–4.0:1 text (`.va-gram__*`, `.va-meta-who small`, video-ads.css): listed by the check as known, owned by the Video Ads area. 219 off-grid spacing warnings remain (mostly 6px badge/kbd padding, 14px field padding, 10px gaps in shared chrome) — reported, not failed.
- Cache key `20261121-qa-pages`: frameup-home-today.css, app-shell.js, account-pages.css, how-frameup-works.css, design-tokens.css, es-ui.css, frameup-posted.js (every page that loads them). Release note `2026-11-21-pages-polish`. Editor template exports: no render-path file touched (index.html change is the home hero's phone CSS only).
### 2026-11-21 — Final QA 6/6: auth + Dashboard + live error log (branch qa/final-auth-errors)
- Status: `[committed on qa/final-auth-errors — not pushed]`. Base: live origin/main 6769e54.
- **Live error log ("19 errors in 24 h, 3 people hit one"): root causes found from the code paths and reproduced locally.**
  - `es-auth.js`: every trip back to login (even a plain signed-out visit, or a session that ran out) was kept and sent as an "error" after the next sign-in, one row per trip (empty fingerprint). Now only notable trips are sent: not routine, or within 10 min of a login, or a loop (another trip in 2 min). They carry a stable fingerprint per reason + page, with the diagnostics in `stack`. The login page's loop breaker still sees every trip. Dashboard → Errors labels them "Sign-in".
  - `frameup-errors.js`: these no longer count as API failures:
    - an endpoint's own JSON answer: a JSON 404 ("no video in that link"), or a 5xx with `configured:false` or reason off / feature-off / budget / not-configured / limits;
    - requests cancelled by leaving the page;
    - anything while offline;
    - Chrome's "ResizeObserver loop …" notice.
    New export: `isDeliberateAnswer`.
  - `dashboard.html` boot: the admin, profile and role checks timed out at 5 s on slow first loads. Reproduced under load: "Dashboard admin check timed out" for an admin. The checks not yet awaited then became uncaught "role permission check timed out" rejections. Now they get 9 s, like the session check, and each is marked handled. The boot-error state hides the header primary.
  - `app-shell.js` (minimal edit, marked `qa-auth-errors`; the pages agent's file): on design-request.html and requests.html (paused), the redirect stops the parser. DOMContentLoaded then fires with no `<body>`, and buildSidebar crashed ("reading 'prepend'"), reported from every old Design Request link. The shell no longer boots on a page being left.
  - `frameup-impact-view.js`: an /api/impact-stats answer without `sources` no longer throws.
- **UI fixes:**
  - People:
    - rows share column positions (a fixed actions column; at 1024–1279 the actions sit under status);
    - the list sits on the panel's 24px inset.
  - Dashboard search no longer cuts its placeholder at 1024.
  - Impact KPI cards drop the empty delta line.
  - Empty status lines collapse on auth-callback, reset-password and login.
  - reset-password drops the line that contradicted its own new-link form.
  - Email fields on auth pages no longer reserve room for the password toggle (the placeholder was cut on phones).
  - No doubled "Email me a sign-in link" after a wrong password.
  - Diagnose panel: the main action is the primary, and its note matches the width of the details box.
  - The in-page "couldn't confirm your login" panel: Retry is the primary.
  - `design-tokens.css` (minimal edit, marked): panels focused by script (`tabindex="-1"`) no longer get a focus ring around the whole panel.
- **Stale guards, fixed honestly:**
  - `check-dashboard-ui` checked one old cache key. Now it checks that every stylesheet has a key, and that the order is kept.
  - `check-site-chrome` was written for things that no longer exist: the retired how-it-works.html (d01fc8e), a pinned old chrome key, and the old login footer (e7def29). It now checks:
    - the same chrome key on every page;
    - no links to the retired page;
    - admin-only Dashboard links;
    - the six-icon set, where present;
    - the auth guard and profile mount on how-frameup-works.html.
  - `test-auth-security`: the reset page's copy check now tests the in-page new-link form instead.
- **New check:** `scripts/check-auth-errors-ui.mjs`, with the in-page checks shared in `scripts/lib/ui-sweep-checks.js`.
  - Setup:
    - headless Chrome over CDP, 4 parallel windows on *.localhost origins;
    - Supabase stubbed inside Chrome (CDP Fetch);
    - /api/* stubbed, and /api/client-errors recorded.
  - Sweep: 35 states x 1440/1024/375 x light/dark, plus 15 main pages crawled for error reports = 225 runs, about 2.5–4 min.
    - Login: default, create, 5 reasons, wrong password, magic link, forgot, diagnose, loop breaker.
    - Reset, callback (x2), logout, and the auth-problem panel.
    - Dashboard: 9 views, the Errors card, the People role menu, 5 empty views and 2 failed loads.
  - Fails on:
    - doubled borders;
    - empty bands and empty message slots;
    - clipped text, including cut placeholders;
    - horizontal page scroll;
    - misaligned cards, buttons and list columns;
    - non-ES fonts and purple;
    - unlabelled controls, and more than one primary per layer;
    - a focus ring around a whole panel;
    - console errors and broken images;
    - contrast;
    - would-be /api/client-errors reports;
    - broken flows.
    Off-grid spacing is reported only.
  - Before (6769e54): 69 of 225 runs failing. After: 0.
- Tests:
  - `test-auth-login-loop`: a new notable-trips test.
  - `test-client-errors`: deliberate answers, offline, pagehide and ResizeObserver cases.
  - `test-auth-security`: the boot checks are handled and get 9 s.
  - Full suite: only the 4 allowed failures (canvas-action-dock, color-swatch-states, newsletter-header-options, reels-transcription-framework). check-dashboard-ui and check-site-chrome now pass.
- Cache key `20261121-qa-auth-errors`, on every page that loads one of: es-auth.js, frameup-errors.js, app-shell.js, design-tokens.css, auth-state.css, dashboard-people.css, dashboard-ui-system.css, frameup-impact-view.js.
- Release note `2026-11-21-qa-auth-errors`. No editor render file touched, so exports are unchanged.
- Left for others:
  - ai-page/settings.html: `#settings-status` keeps an empty 24px line at 375 (pages).
  - reel-maker.html doesn't load frameup-errors.js (reels).
### 2026-11-20 — Video Ads: multi-select teams and colours (branch feature/va-multiselect)
- Status: `[committed on feature/va-multiselect — not pushed]`. Based on fix/ai-cap-parse (live main 0328b3b + 2). Owner: "we should also allow to select multiple teams or colors".
- **By team**: the team chips are toggle buttons (`.es-chip` `aria-pressed`, one tab stop, arrows move, Space/Enter toggle, Enter in the search adds the first match). Up to 6 (`PICK_MAX`); a 7th is refused with a note. A compact summary row above the list: "N teams of 6", removable chips, Clear; "All teams — pick up to 6" when none. Button: "Find Alabama clips" / "Find clips for 3 teams". Results = clips of ANY picked team, one card per play (unchanged clustering), current sort; each card marks the picked team(s) it matched (`.va-mo__team.is-match`, from the server's `matched` tags).
- **By colour**: swatches are `role="checkbox"` (several on), team-colour dots kept, the same summary row; union of the colours' teams.
- **By moment / Library / result filters**: the Team and Colour `<select>`s are now chip menus (es-chip + checkbox popover, Clear, "Up to 6", Esc closes, flips right at the viewport edge). Library reloads when its menu closes ("Done"). `VideoAdsMoments.filterMoments` takes `teams: []` / `colors: []` (ANY within, AND between; single `team` / `color` still work).
- **Server** (`netlify/functions/video-ads.js`): find-clips and library accept `teams: []` / `colors: []` (single fields still merged in). Known teams in the sport / known colour ids only, max 6 (400 otherwise; library drops unknown names). One team / colour = the exact old path and cache key. Several = ONE library read with the overlap filter (`teams=ov.{…}`, `_clip-library.read` already did this), clips tagged `matched`; a thin selection runs at most ONE capped search (same `FIND_CLIPS` caps, no per-team multiplication, no colour widening), aimed at the thinnest team first; extra sources once. Cache keys by the sorted selection (`teams:a,b` / `colors:red,teal`).
- **Remembered**: last picks per sport in `localStorage['frameup.videoAdPicks.v1']` (try/catch, junk dropped). The Trends hand-off still opens By team / By moment with its one team and does not overwrite the saved picks.
- Tests: new `scripts/test-video-ads-multiselect.mjs` (helpers, validation + back compat, one overlap query, union / dedupe / matched, cost caps, colour union, library teams, persistence, page wiring). Full suite = the 7 baseline failures only. Browser: headless Chrome on :8996, fake session + stubbed `/api/*`, 64 shots in scratchpad `hero/va-multiselect/` (1440/1280/1024/375, light + dark), no console errors, no horizontal scroll.
- Cache key `20261120-multi`: video-ads.js, video-ads-moments.js, video-ads.css, video-ads-findclip.css. CSS in one block at the end of video-ads-findclip.css.
### 2026-11-20 — Generate v3 looks: 17 ES-board archetypes, 7 tone families, cut-out craft (branch feature/gen-looks)
- Status: `[committed on feature/gen-looks — not pushed]`. Agent A of Generate v3 (B gen-imagery, C gen-director in parallel). Research: `project-docs/gen-v3-style-research.md` (ES Figma board 2335:229 row by row + external sources).
- **17 looks** in `frameup-compose.js` (`LOOKS`, each `looks: true`, `family`, `tones`): stats (stat-stack, stat-column, record-alert, light-stat), cover (cover-boxes, frame-break, split-panel), quote (quote-boxes, quote-card, quote-duo), grid (headshot-grid), listicle (ranked-table), bar-graph (bar-race), extra (post-card, stat-sheet, print-collage), lifestyle (editorial-feature). 46 archetypes total; the 29 v1/v2 build exactly as before when no `input.tone` is given.
- **Tones** (`TONES`, `tonePalette`, `toneFor`): light, paper, vivid (the team colour itself), dark, duotone (3-stop team ramp on photos), editorial (B&W photos, white boxes), esblue. Roles box / boxInk / boxHi / tag / tagInk / inkSmall, all contrast-checked (test over 16 team palettes x 7 tones). Looks always draw a tone (`input.tone` if supported, else their first; variant 2 crosses light/dark); v1/v2 archetypes take `input.tone` only when it is in their `tones` (same maps as gen-director's fallback). `palette.base` keeps the team colours.
- **Shared input shape**: `normalizeInput` reads `{url}` or `{src}` for photos / cutouts / headshots / logos, sets `input.photo` (top-ranked) and `input.cutout` (the one made from the hero photo) when missing; looks' `fits` normalise, so direct `a.fits()` works.
- **Renderer**: staggered highlight boxes (`box.stagger`); cut-out `maxW` (wide swings grow past their box); `breakout` frame-break (the cut-out drawn in register on its own photo so the head rises out of the frame; not-registered cut-outs fall back to a blurred field, never a double); `trim` keeps the subject bounds. Gate: rank squares flagged `ordinal` (1-30) pass the fact check. `swapPhoto` keeps a frame photo with its cut-out.
- **Honesty rules in fits**: record alert only for record stories (a W-L record is not a broken record); bars only for one measure (seasons or players); ranked tables need rows or 3+ people; stat sheets never repeat a value; post cards need `input.post`; two voices need two speakers with their own photos; split panel never prints the name twice; athletes are never mirrored.
- `es-guidelines.js` COMPOSED_RULES: v3 archetype list + composed-tones, composed-cutout-craft, composed-honest-looks (text only; read server-side, not by the editor, so index.html's es-guidelines cache key was left alone: editor files untouched).
- Tests: new `scripts/test-compose-looks.mjs`; `test-generate-creative` / `test-gen-v2-integration` now scope their v1/v2 checks with `!a.looks`. Full suite = baseline failures only (+ check-dashboard-supabase: live network timeout). Editor exports cannot change (no editor file touched; export-hashes script not available).
- Lab: scratchpad `gen-v3-lab/` (render.html, run.mjs = static server + headless Chrome over CDP, 24 briefs across golf / NFL / CFB / NBA / WNBA / MLB / tennis / soccer / F1 with real ES photos + macOS Vision cut-outs). Sheets: scratchpad `gen-v3-out/looks/final/`.
- Cache key `20261120-looks` (frameup-compose.js in generate.html). Release note `2026-11-20-gen-looks`. Generate composed exports change on purpose.
### 2026-11-20 — Generate imagery v3: ranked ES photos, cut-outs, headshots, logos (branch feature/gen-imagery)
- Status: `[committed on feature/gen-imagery — not pushed]`. Agent B of Generate v3; contract in scratchpad `gen-v3-contract.md`.
- **Root causes, every brief:**
  - Cut-outs never ran in Generate. The server refuses them (no decoder), and `generate.html` didn't load `frameup-assets.js` / `frameup-cutout.js`.
  - Places, tours, weekdays and ALL-CAPS fragments were searched as people, and first names searched badly.
  - With no vision key, photos stayed in source order (logos, silhouettes and other people first).
  - Real sizes were unknown.
- **New:** `netlify/functions/_imagery.js`:
  - subject cleaning, plus ES tag resolution;
  - gather and de-duplication (agency ids across hosts);
  - header size probe and larger WordPress originals;
  - free signals, Haiku vision only for people (gated, cached 24 h);
  - a 0–1 score and a variety pick;
  - cut-out plan, headshots, logos.

  `findPhotos` now goes through it, returning contract-shaped `photos` / `cutouts` / `headshots` / `logos`.
  `prepareImagery` is the whole-brief variant.
- **Cut-outs:** `generate-creative.js` makes up to 3 per run in the browser ($0.05 cap, 25 s), rebuilds that
  person's designs through `checkScene`, and stores the PNG (`op: 'cutout-store'`, `gen-assets/cutouts/<sha>.png`,
  first write wins). Later runs get it from `findPhotos` at $0.
- `_composer.js` is not touched (gen-director owns it). Cache key `20261120-img1`: `generate-creative.js`, plus
  the new `frameup-cutout.js` / `frameup-assets.js` tags in `generate.html`.
- **Tests:** new `scripts/test-gen-imagery.mjs`; `test-gen-assets` updated (contract kinds, cache). Full suite = the 7 baseline failures only.

### 2026-11-20 — AI budget policy in code + free mode in every AI tool (branch feature/ai-free-mode)
- Status: `[committed on feature/ai-free-mode — not pushed]`. From origin/main 663c020. No migration, no new env var, no Vercel change. Screens: scratchpad `hero/ai-free-mode/`.
- **Policy in code** (`_ai-gateway.js` `POLICY`): $20/person, $45 team (Gateway hard stop is $50). `AI_USER_WEEKLY_LIMIT_USD` / `AI_TEAM_WEEKLY_LIMIT_USD` can only LOWER a limit (`$50`, `50 USD` parse); above the policy, 0 or garbage → ignored, logged (`limit-env-ignored`) and listed in `/api/ai-status` `envIgnored`. **Note:** a `$50` person value set in Vercel is now ignored (policy $20). To raise: edit `POLICY`.
- **Team spend** uses the existing `frameup_team_ai_spend` RPC (migration `20261118120000_ai_guardrails.sql`); before it runs the team cap fails open with a warning, as before. Crons read `frameup_ai_budget_summary` with the service role (`cronSpendGate`).
- **Free mode**: `withAiMode(handler)` gives each request a store (AsyncLocalStorage); `aiSpendGate` returns `{ free: 'user-limit'|'team-limit' }`, `freeModeGate(gate)` switches the request; then `gatewayConfigured()` is false and `aiText/aiWebResearch/aiImage/aiTranscribe` throw `code:'free-mode'` before any fetch, so existing no-AI paths run. A Gateway 402 (or 429/403 with budget/quota/credit words) → `gateway-budget` free mode for the rest of that request (next request re-probes; status shows it for 10 min). Replies: `{ ok:true, mode:'free', reason, notice, resetsAt }`; AI-only ops → `skipped:true` (200). Old `weekly-limit`/`team-limit`/budget replies are converted centrally (`annotateFree`).
- **Per feature**: Generate → rules/ES templates, no director (direct = []), judge = rule-check picks + critique, assistant = local edits only, rewrite/on-brand/scene image skipped. Video Ads → copy from rule-based templates (`freeCopy`, same ES checks, cost 0), clip search = library + free sources, grammar/chat/rating skipped, moment titles = cleaned captions. Reels → code plan, voice/music/scene/AI clips/clip judge/frame pick skipped, captions (transcription) off. Trends → rule ideas, AI angles hidden. Gen assets → cached/stored assets still served, no new AI images/cutouts. remove-bg now checks the team cap too. Cron: clips-prefetch skips paid sources + classify over the team cap and still succeeds.
- **Client**: new `frameup-ai-mode.js` (`window.FrameUpAI`): `/api/ai-status` once a minute (memory + sessionStorage), `<html data-ai-mode>`, one dismissible note (role=status), `[data-ai-only]` styling, and a fetch watcher (a `skipped` free reply reaches old code as a 503 whose error is the note). Sidebar card: "$x of $20", "Free mode · AI back …", team line for admins. Trends hides AI angles; Generate/Video Ads map the new reasons.
- `/api/ai-status` adds `mode, reason, notice, userLimitUsd, userSpentUsd, teamLimitUsd, teamSpentUsd, gatewayBudgetUsd, resetsAt, admin, policy, envIgnored`.
- Tests: new `scripts/test-ai-free-mode.mjs` (budget math, Gateway budget → free, 20 features × user/team table, annotateFree, ai-status shape, cron, client caching); updated guardrail/weekly-limit/feature tests for the new 200-free replies. Full suite = the 6 allowed failures only.
- Cache key `20261120-free`: frameup-ai-mode.js + app-shell.js (every app-shell page), video-ads.js, trends-view.js.
- Merge notes: marked `ai-free-mode` one-line gates in `_asset-service.js` (gate()), `video-ads.js` handler (+ `freeCopy` block before `AI_MODES`), `es-generate.js` (pickProvider + gate lines), `_clip-source-grok.js`; `_composer.js` / `_creative-director.js` / `frameup-compose.js` untouched.
### 2026-11-20 — Polish: MLB clock tab, CFB play text, Big-number poster at 9:16 / 1:1 (branch feature/polish-1120)
- Status: `[committed on feature/polish-1120 — not pushed]`. From origin/main 852a1d6. Before/after frames: scratchpad `hero/polish-1120/`.
- **Reels Game Swing, MLB**: baseball has no game clock, so the clock tab under the scorebug only repeated the bug's inning ("TOP 2"). `reel-render.js` `clockTab(state)`: the tab shows only with a clock, or a period the bug is not already showing (football with down & distance keeps "Q4  0:03"). The digest has no outs / bases, so nothing replaces it; the clip moves up into the space. Football unchanged.
- **Reels Game Swing, CFB play card**: the small second line was ESPN's raw play text ("Shotgun #16 A.Manning pass incomplete deep left to #3…"). New `ReelTimeline.cleanPlayText` (removes only: formation lead-in, jersey numbers, parentheticals incl. a cut-off "(Two-Point Run…", bracketed notes, Center/Holder credits, ball spot before "for N yards", "ran ob at X N", "reported in as eligible" notes, cut-off tail, dangling words; spaces initials; yards -> yds, TOUCHDOWN -> TD). Every number left is in the source (tested). `_reel-games.js` digest now applies `ReelTimeline.stripPlayNoise` (formation + jersey before a name) before its 60/80/100-char cut, so more of a college play fits; NFL golden digest byte-identical. `playHeadline` (reel-data.js) unchanged.
- **Generate, Big-number poster** (`frameup-compose.js`, `big-number`): 9:16 grows number / headline / body into the height (the 4:5 positions left the lower ~600 px empty); 1:1 tightens the stack (before, headline overflowed into the body and over the number label). 4:5 values unchanged: all 29 archetypes x 3 briefs x 3 variants (183 renders) have identical scene JSON; PNGs pixel-identical for 156, the other 27 differ by <= 2/255 on a few pixels, the same noise as before-vs-before re-renders of main.
- Gates: news-reel hash gate origin/main = HEAD (`1b18adf9…`); full suite = the 7 baseline failures only. Tests: `test-reel-render` (real MLB/CFB digests, new fixtures `scripts/fixtures/reels/{mlb-401908046,cfb-401856885}.digest.json`), `test-reel-games` (cleaner on real strings, digest pre-clean), `test-compose-styles` (big-number sizes through checkScene).
- Cache key `20261120-polish`: reel-timeline.js, reel-render.js (reel-maker.html), frameup-compose.js (generate.html).
### 2026-11-20 — Reels Studio: "Start from data" expands in place; explaining format thumbnails (branch feature/reels-gallery-expand)
- Status: `[committed on feature/reels-gallery-expand — not pushed]`. Owner: "when clicked on all formats, expand this panel from down, no need to change page, also better explaining thumbnail for each of them".
- **Expand in place**: "All formats" on the Story step's "Start from data" panel now grows the same panel downward (CSS `grid-template-rows: 0fr → 1fr`, 300 ms, off under reduced motion) and adds "From the news" (the 4 news formats) under the data row; no step change. The link becomes "Show less" (`aria-expanded`, `aria-controls="rm-fe-more"`, the hidden region is `inert`); the title reads "From live data and the archive" while open. Esc inside the panel collapses and returns focus to the toggle. Open/closed is remembered per browser (`frameup.reels.allFormats.v1`, try/catch). Picking a tile runs the same `pickFormat` as the gallery (data → its source step; news → stays on Story, format set, focus back on the tile).
- **One renderer**: `ReelGallery.tileHtml` draws both the Format-step gallery and the panel (`compact` + `prefix` options so ids stay unique). Each tile: 4:5 thumbnail, name, one-line summary (`ReelGallery.SUMMARY`, shortened from reel-formats.js blurbs; the registry is untouched), output chip, sports (or "Trend or brief"). The Format step (steps nav, data flow) still opens the full gallery.
- **Thumbnails** (`assets/reels/formats/*.svg`, all 7, 2–3.4 KB each): 4:5 mini reels in the ES broadcast palette with the real ES mark top-right — Game Swing scorebug "SF 46 · DAL 40 FINAL" + win-probability line with the swing marked; Replay SETUP / PLAY / REACTION frames + carousel stack; Archive big year, source chip, 2017→2023 rail; Explainer tag + headline + beat label; Stat alert big number; Top 5 ranked rows with #1 saved for last; Quote quote marks + kinetic type. Text in Roboto Condensed / Acumin with condensed fallbacks; numbers are illustrative only. Generator: scratchpad `hero/reels-gallery-expand/gen-thumbs.mjs`.
- **Responsive**: 3 columns in the panel at 1024–1440; at ≤ 480 px the collapsed row scrolls sideways with snap and the open panel is 2 columns. No page horizontal scroll at 1440/1280/1024/375. One focus ring per card (inset in the panel).
- CSS lives in one block at the end of `reel-maker.css` ("feature/reels-gallery-expand"); the old `.rm-fmt-mini` / `.rm-fmt-entry__row` rules are now unused (left in place to avoid merge churn). Cache key `20261120-gallery` (reel-gallery.js, reel-maker.js, reel-maker.css).
- Tests: `scripts/test-reels-gallery-ui.mjs` (art test now checks 4:5, size, fonts, ES mark, content; new entry-panel and expand/collapse wiring tests). Browser: headless Chrome, fake session + stubbed `/api/*`, shots in scratchpad `hero/reels-gallery-expand/shots/`.
### 2026-11-20 — One segmented control, one chip, one section heading (branch feature/ui-unify)
- Status: `[committed on feature/ui-unify — not pushed]`. From origin/main 852a1d6. Owner-approved follow-up to the 2026-11-19 QA (three segmented heights: 32 Generate, 36 UI Library, 40 Video Ads; Video Ads' own pill `.va-chip`; two trend-heading styles on Generate).
- **Segmented → `.es-segmented`** (36px segments in a 4px track = 44px) everywhere: Generate Look / Tone / Audience (were `.gen-chips`), Designs (`gen-count`), focus-view canvas size (`gfx-seg`); Trends layout (local 32px override removed, now `es-segmented__item--icon`); Video Ads newsletter, size, safe zone, clip fit (rail), sport ×3, what-to-export, sound (all `.va-seg` / `.va-rail__fit`). JS behaviour, role=radio/aria-checked, roving tabindex and arrow keys unchanged; ids kept.
- **Library (es-ui.css)**: `.es-segmented__item` now styles `aria-checked` / `aria-pressed` as selected (light + dark) and disabled segments; new `.es-segmented__item--icon`; documented `.es-segmented--sm` (32px in a 3px track) for the dense editor inspector only (its Layout / stat count / ticker direction already render that spec; markup left alone to keep the editor cascade and exports untouched). `.es-chip` adds `aria-checked`, `aria-disabled`, `.es-chip__count`, `.es-chip__dot`, and 44px on touch (`pointer: coarse`) for every page.
- **Chips → `.es-chip`**: Video Ads By moment sports, sort, quality, claims, style set, still length, and the By team picker (`.va-teamchip`, logo kept); Generate Trending now (`gen-tchip` is now layout only); Home's undefined `es-chip--sm` dropped; Trends counts use `.es-chip__count`. Removed the duplicate local CSS (va-seg/va-chip blocks and stage overrides, gen-chip/gen-count/gfx-seg, td-density sizes, Reels' global aria-checked overrides, logo-picker 32px segments, ai-studio va-chip motion). Video Ads keeps one local rule: a 1px line around the track on the grey stage; at about 1024 the stage toolbar uses 13px labels to stay one row (height unchanged).
- **Generate headings**: Trending now, Recent, Try a format and Start from a live trend share one style, the panel-title role (18 / 800 Roboto Condensed UPPERCASE, ink), like Reels Studio and Video Ads.
- Docs: `project-docs/frameup-design-system.md` (segmented, chips, section headings, radius line); UI Library `design-system.html` (segmented rule + icon / disabled / `--sm` specimens, new Chips block, Video Ads brand specimen on `.es-segmented`).
- Checks: new `scripts/test-ui-unify.mjs`; suite at the 7 baseline failures. Headless sweep 1440/1280/1024/375 light + dark (Home, Generate, focus view, Trends, Video Ads, By moment, Reels, UI Library): every segmented control 44px, every chip 32px (44 touch) / 10px radius, no horizontal scroll, no console errors. Editor exports byte-identical vs origin/main. Screenshots: scratchpad `hero/ui-unify/`.
- Cache key `20261120-unify` for every changed CSS/JS on every page that loads it.
### 2026-11-20 — Video Ads: Find a clip spacing pass + "Video link" takes any video link (branch feature/va-findclip)
- Status: `[committed on feature/va-findclip — not pushed]`. Based on origin/main 852a1d6.
- **Any video link** (server `clip` mode -> new `netlify/functions/_clip-link.js`; shared detector `video-ads-links.js`, UMD, also loaded by the page): X (unchanged clipFromPost), Bluesky (handle -> DID, getPosts, PDS getBlob), Reddit (post JSON / v.redd.it redirect -> CMAF MP4s, video only, said plainly; 403 -> honest fallback), Streamable (public API), Vimeo (player config progressive files; stream-only = fallback), Google Drive / Dropbox share links -> direct downloads (HEAD-probed), direct .mp4/.mov/.m4v/.webm, any page's og:video MP4. YouTube / Instagram / Threads / Facebook / TikTok are never downloaded (message + "save it and drop it here"); .m3u8/.mpd explained, not faked. The server never reads video bytes (HEAD or a 1-byte range GET only).
- **SSRF guard**: https only, no credentials, port 443, no private / loopback / link-local / CGNAT / metadata / mapped-IPv6 addresses after DNS, `.internal`/`.local`/single-label hosts refused, redirects followed by hand and re-checked (max 4), 6 s timeouts, HTML read capped at 600 KB, files over 500 MB refused. Known API hosts are fixed in code.
- **Page**: field renamed "Video link" + helper line of sources; result card (platform, handle, quality badge, duration, size, "No sound", quality chips, below-720p note); fallback card for YouTube / blocked / private file / stream / CORS-blocked downloads with "Open the file / Open on …" + "Choose file" (+ "Try again" / "Try anyway"). A browser download the host refuses (CORS) now lands on that card instead of a dead-end toast. Export records gain `clipPlatform` next to `clipSource` / `clipUrl`; the rights tick stays an optional, non-blocking reminder.
- **Find a clip spacing** (new `video-ads-findclip.css`, loaded after video-ads(-moments).css; no change to `.va-seg` / `.va-chip` / `.es-*` component styles): panel gutters 20 -> 24 (16 on phones), footer 20 -> 16/24; pane gaps 20/16 -> 16; status line dot 0 -> 8 px gap, centred; filters -> grid 12 -> 16; card padding 6/6/8 -> 8, inner gap 6 -> 8; action row pinned to the card floor (Use clip aligned across a row: was up to 26 px off); "+N angles" moved above the actions and shortened; title clamp 3 -> 2 lines with a fixed 2-line height; badges 6 -> 8 px from the thumb edge; stray "·" before views removed.
- CSP (report-only) connect-src += v.redd.it, *.streamable.com, *.host.bsky.network, (*.)dl.dropboxusercontent.com, drive.usercontent.google.com, *.vimeocdn.com, vod-progressive.akamaized.net. Other direct-file hosts still work (report-only) but will show in CSP reports.
- Tests: new `scripts/test-video-ads-links.mjs` (22 cases, mocked fetch + DNS; in `test:clips`); `test-video-ads.mjs` YouTube now 422 `reason: youtube`. Cache key `20261120-findclip` (video-ads.js, new video-ads-links.js, new video-ads-findclip.css). Release note `2026-11-20-findclip`.
### 2026-11-20 — Account menu, Edit profile, Settings, Tours panel, signed-out screen (branch feature/account-polish)
- Status: `[committed on feature/account-polish — not pushed]`. Based on origin/main 852a1d6.
- **Account menu** (`site-chrome.js` + a v3 block at the end of `site-chrome.css`): WAI-ARIA menu button (`aria-haspopup="menu"`, `role="menu"`, `menuitem` / `menuitemradio`, groups, separators). Header: avatar, name, email (truncated, full in a tooltip), role · team. Groups: Edit profile, Settings | Tours (done count, e.g. 2/6), What's new (unread dot), UI Library | Appearance Light / Dark / System | Log out. 40px rows (44 on touch), Lucide icons. Keys: Enter/Space/↓ open on the first item, ↑ on the last; ↑↓←→ move (wrap), Home/End, type-ahead, Esc closes and returns focus, Tab closes. Tours / What's new rows only show when those features loaded. Works in the sidebar, the phone menu and the old navbar. `FrameUpProfileMenu.registerUnsaved(fn)` + `unsavedWorkMessage()`.
- **Log out**: asks first only when there is unsaved work (`FrameUpAutosave.status()` dirty/failed after one `saveNow()`, or a page check such as Edit profile's form); otherwise straight to `ai-page/logout.html?from=menu`.
- **System theme** (`theme.js`): `FrameUpTheme.apply('system')` stores `system` and follows `prefers-color-scheme` live; `FrameUpTheme.preference()`; other tabs follow via `storage`. 404 / reset-password / auth-callback inline scripts still read only `dark` (show light for System).
- **Edit profile** (`ai-page/profile.html`, new `ai-page/account-pages.css`): page head, Profile card (avatar with initials fallback, upload cropped to 256px square + Remove, name / read-only sign-in email / role / team / note with count), validation with field errors, Save changes enabled only when dirty, Discard, Unsaved/Saved status, Ctrl/Cmd+S, leave-page warning; Account card (signed in as, Log out, Delete account: unchanged flow).
- **Bug fixed**: es-auth `syncProfile()` rewrites `es.ai.profile` with only `{name, email}` on every session read, so role / team / note / photo were wiped on the next page load. Edits are now also kept in `es.ai.profile.edits.v1` (tied to the signed-in email) and merged back by `account.js` and `site-chrome.js`; logout clears it. Root fix (merge in `syncProfile`) is in es-auth.js, not touched: owner call.
- **Settings** (`ai-page/settings.html`): Appearance (three preview cards incl. System), Start page (switch + select, the real `es.ai.settings` keys index.html reads; default now off, matching what index.html does), AI usage (this week from `frameup_my_ai_spend`, by feature, loading / empty / error + Try again), Tours and updates. Everything saves on change with a "Saved" tick; Restore defaults.
- **Tours panel** (`tours/tour-launcher.js`, `frameup-tour.css`): progress per person (`state.tours[id] = {startedAt, doneAt}` from `frameup:tour-start` / completed `frameup:tour-end`), "N of M done" bar, per-tour Done / Started / steps, This page tag, Latest update row, Reset progress, ↑↓ keys. `FrameUpTours.progressSummary()`. Body `data-tours="off"` opts a page out of offers/help buttons.
- **Signed out** (`ai-page/logout.html`): standalone ES-branded card (no sidebar/footer). from=menu signs out at once; direct visit asks; already signed out; error + Try again. Same `ESAuth.logout()` call.
- **UI Library** (`design-system.html`, separate `<style>`/`<script>` blocks + the toc bar only): search (`/` to focus, Esc clears, Enter jumps) filters subsections, match count, empty state; hairline under the sticky bar. Component sections untouched.
- Tests: new `scripts/test-account-menu.mjs`; `test-profile-layout.mjs` moved to the new layout. Cache key `20261120-account` (site-chrome.js/.css, theme.js, tour-launcher.js, frameup-tour.css, account.js, account-pages.css) on every page except login.html (not edited per branch rules).
### 2026-11-20 — Sign-in hiccups, login loop fix, People & roles view (branch feature/auth-roles)
- Status: `[committed on feature/auth-roles — not pushed]`. Based on origin/main 852a1d6. Migration NOT run: `supabase/migrations/20261120120000_people_roles_admin.sql` (owner runs it; the page works before it).
- **Login loop (live bug)**: most likely cause is a full localStorage. supabase-js tests storage once; when that write fails it silently keeps the session in page memory, so sign-in "works" and every next page finds no session. Fix in `es-auth.js`: resilient storage adapter (localStorage, else sessionStorage for the tab), post-login check that the STORED token and user are the new ones, stale sb-* / pre-v2 keys cleared before sign-in, clock skew over 50 min named. `requireAuth` retries after 1.5 s, uses the stored session when the check keeps failing, and within 60 s of a login shows an in-page Retry panel instead of bouncing. Bounces are recorded (no tokens or addresses) and sent to `/api/auth-bounce` (new, anonymous, logs; stores to frameup_client_errors only with `SUPABASE_SERVICE_ROLE_KEY`) and to `/api/client-errors` once signed in. `login.html` loop breaker: more than 2 bounces in 2 min (or `?diagnose=1`) shows a diagnostic panel with copyable details and "Clear sign-in data" (sb-* and es.auth* keys only).
- **supabase-js self-hosted** at `vendor/supabase-js-2.118.0.min.js` (byte-identical, same SRI), CDN as fallback; preload links updated (not on profile/settings/logout/design-system: account-polish owns those).
- **Auth flows**: repeated sign-up detected (identities: []) → "You already have an account"; per-address email cooldowns with a visible countdown (honours Supabase's "after N seconds"); honest limit text plus spam/quarantine help naming the Supabase sender; magic link for existing accounts only (no enumeration); unconfirmed login → Resend; expired links → send a new link in place (auth-callback, reset-password); invite/recovery links → set a password; session-expired reason; redirect back to the current page; password rules (8–72 bytes, no edge spaces), show/hide, keyboard tabs; error codes for every Supabase auth error. New `auth-flow.js` (pure helpers). Google sign-in NOT added: the provider is off (checked the public settings endpoint, read-only).
- **syncProfile** now merges into `es.ai.profile` (keeps role/team/note/photo; fresh for another account); dashboard presence reads `es.ai.profile` + `es.ai.profile.edits.v1` (same email only).
- **Dashboard → People** (`dashboard-people.js/.css`): search, status filters (active / pending confirmation / invited / access request), role menu with guards and a confirm dialog on the admin boundary, optimistic with rollback, approve/deny requests, admin "Confirm email", recent-changes audit. The migration adds role-based admins (with insert/update role protection), `admin_set_es_designer_role` (self / fixed / owner-only / last-admin guards, audited), `admin_list_es_designer_people`, `admin_confirm_es_designer_email`, `es_designer_role_audit`.
- `test-auth-security` fixed (stale assertions: sessionStatus guard, designteam@ admin). New tests: `test-auth-flows.mjs` (29), `test-auth-login-loop.mjs` (14). Docs: `project-docs/auth-recommendations.md`. Cache key `20261120-auth`. Screenshots: scratchpad `hero/auth-roles/`.

### 2026-11-19 — Release QA pass: spacing, UI Library, rules (branch release/2026-11-19)
- Status: `[committed on release/2026-11-19 — not pushed]`. Static audit of `origin/main..HEAD` + headless sweep (index home + Social/YouTube/Newsletter, generate + focus + Trends, video-ads, reel-maker; 1440/1280/1024/375, light + dark; computed fonts, purple, `[hidden]`, overflow, clipped text, labels, primaries). Screenshots + reports: scratchpad `hero/qa-1119/`.
- **Generate focus view + cards**: a Director fix that was applied now shows a green "Applied" (not a second Apply) while its version is current or behind it; Undo brings Apply back. The Director tab count and the card's "N to improve" leave out applied fixes. Focus stays in the list after Apply. API: `FrameUpCreative.design(id).isApplied(improvementId)`.
- **Generate 375**: the brief card no longer scrolls sideways (help + Bring it on-brand on one row, Generate full width; `.gen-brief` column `minmax(0,1fr)`). Focus view phone tabs: the Director count sits on the icon so labels line up.
- **Generate Trending now chips**: picked with `TrendsLogic.topPicks` (one per storyline, max 2 per sport) instead of the next 6 in feed order (was 5 near-identical golf stories).
- **Trends**: Post-now rows no longer repeat "2000+ searches · 2 outlets" under a meta line that already says it (`whyNow(item, { reach: false })`); the meta says "outlets" (was "sources"), the same word as Home.
- **Home Today dark**: the spotlight headline was muted to Slate 100 by theme.css's dark `<p>` rule; now full white.
- **Reels 375**: help button back on the steps row.
- **Tokens**: 60 hard-coded dark-mode hexes on lines this release added (generate-creative.css, trends.css, reel-maker.css, frameup-home-today.css) now use the palette tokens (`--es-slate-*`, `--es-blue-300/400`, `--es-white`); same values, no visual change.
- Cache key `20261119-rel2` for the changed files. Tests: `test-gen-ui`, `test-trends-hero` extended.

### 2026-11-18 — Video Ads: clip sound muted by default, Sound control, shared audio library; toolbar back to one row (branch feature/va-audio)
- Status: `[committed on feature/va-audio — not pushed]`. Based on feature/va-library-icon.
- **Muted by default**: the clip's own audio is off in the preview and in every export (single, Export 3 styles, Today's set). A muted export has NO audio track. New `video-ads-audio.js` (UMD, `window.VideoAdsAudio`): library parsing, upload validation (mp3/m4a/wav, 15 MB), levels (music -6 dB, clip ducked to -12 dB under music), fade / loop / trim-start maths, rights record, and `createMixer(ac)` (one Web Audio bus feeds the preview speaker and the recorder, so the preview hears the export mix).
- **Sound control** in Export (under Sizes / Export 3 styles): Muted | Original | Music | Upload; music volume, clip volume, fade in/out (0.5 s), start-the-track-at, loop to length, "Keep the clip's sound underneath". Remembered per newsletter in the brand defaults (`sound`); uploads stay in this tab only (like uploaded clips). Upload has an optional "I have the rights to use this audio" tick. Library tracks not cleared for paid ads show a warning (non-blocking).
- **Shared library** `audio-library.json` (EMPTY; "about" says how to add tracks) + `assets/audio/`. Empty state: "No tracks yet. Upload your own, or ask an admin to add library tracks." Reels Studio can point at the same file later (reel-* files untouched).
- Learning event `export` gets `sound` (mode, audible, clip source, track id + licence, or upload name + rights tick, levels).
- **Toolbar** (owner: "no need of Feed/Story/Reels"): Meta preview and Safe zone back in the top row with newsletter + size; the Feed / Story / Reels switch, its state, persistence and the Stories mock are removed. Meta preview follows the size: 9:16 → Reels, 4:5 / 1:1 → Feed. Narrow stages (1024–1199) use text-only segments; labels show when the toolbar has room. Phones keep their two-row grid.
- Tests: new `scripts/test-video-ads-audio.mjs`; `test-video-ads-hero.mjs` updated (no #va-placement). Cache key `20261118-va-audio`.
### 2026-11-18 — Video Ads clips: By moment = trending plays of the last 5 days; 720p and game action everywhere (branch feature/va-moments)
- Status: `[committed on feature/va-moments — not pushed]`. Based on `feature/va-library-icon`. Docs: `project-docs/clips-library.md` (new last section).
- **By moment** is no longer news headlines: the most popular clips of the last 5 days, one card per play (near-duplicates clustered: media key, soft key, shared player name + team / words + time), best version first, "+N angles" opens the others. Sport chips + **Team** and **Colour** filters + **Trending / Newest / Most viewed**. Trends hand-off (`frameup.videoAdMoment.v1`) pre-filters to the story's team.
- New shared UMD `video-ads-moments.js` (cluster, velocity, trend score, title cleaning, grounded AI-title check, filters, facets, hand-off) + `video-ads-moments.css` (moment cards, kept apart from video-ads.css for merging).
- Server `moments-with-clips` reworked (name kept): library first, free top-up, one capped paid round; optional light-tier titles (≤ $0.005/refresh, cached 6 h, gated). Library mode defaults to Trending.
- **720p floor** everywhere (`CLIP_MIN_SHORT_SIDE`); **game action only** (`_clip-classify.js`: Haiku 5.5 vision in the daily prefetch, ≤ $0.30/day, `ai` column via migration `20261118121800_frameup_clip_library_ai.sql`, rules fallback). Prefetch also refreshes likes / views (free). Page picks the 1080p variant when there is one.
- By team / By colour / Library cards are moment cards too (clustered, Trending default).
- Tests: new `scripts/test-video-ads-moments.mjs` (in `test:clips`); moments sections of `test-video-ads.mjs` and `test-clip-library.mjs` rewritten for the new contract; fixtures given game wording / 720p.
- Cache key `20261118-va-moments` (video-ads.js, video-ads.css, new moments js/css).
### 2026-11-19 — Reels Studio data formats: integration (branch feature/reels-formats)
- Status: `[committed on feature/reels-formats — not pushed]`. Integrates A/B/C (merged at 53d1e89). Contract §9 lists the agreed deviations.
- Game Swing `plan` honours `playIds` (server keeps ids in the digest, strongest 5 when more, 422 `no-plays` when none); the page's keepPickedPlays workaround is gone; the picker caps ticks at 5.
- Clips: the page asks `game-data` with `clips:true`; `clipMatches` carry text/variants; `planFromGame` matches each clip across all plays; play beats show only their sure-matched clip, else a photo/tile of the team that made the play. Fixed: `readDataInput` stripped clip URLs (clean() removes URLs), so matched clips never reached a beat.
- Live data fixes (real ESPN GETs 2026-11-18): `shortenText` no longer cuts at "Sr."/initials; play headlines drop ESPN college formation/jersey noise and dangling last words.
- Live check: NFL SF–DAL 401873063 (7,994 B digest), LAC–BAL 401873065 (8,073 B), CFB TEX–LSU 401856885 (8,076 B), MLB MIL–TB 401908046 (6,339 B): digests valid ≤ 8 KB, plans/timelines valid, no lint blockers; one frame sheet + MP4 per sport rendered through reel-maker.html in headless Chrome. Archive tested with a mocked ES MCP only.
- Hash gate: news reels byte-identical to origin/main a2b9762 (275,630 draw calls, 1b18adf9…). Cache keys `reel-data.js`, `reel-maker.js` → `20261119-reels-fmt`. Suite at the 7 baseline failures.
### 2026-11-18 — Reels Studio data formats, Phase 1 Agent A: game data, archive, frame pick, director (branch feature/reels-fmt-data)
- Status: `[committed on feature/reels-fmt-data — not pushed]`. Server + pure modules only; no UI, no migration. Contract §2/§3 shapes kept (additive fields only).
- New `netlify/functions/_reel-games.js` (ESPN public site API, no key, UA `FrameUp-Reels/1.0`; a UA with a URL in it gets 403 from ESPN's edge): `games` (live / recent 48 h / date; drama-sorted, null last; warms ≤ 6 digests per list in a 4.5 s budget), `game-data` (GameDigest per §3.2; golden fixture byte-identical; schema-checked, soft fail `data-unavailable`), `athlete` (search with a retired-player top-up, career stats). Caches: list 15 s live / 60 s, digest 20 s live / 2 min fresh final / 7 d final, athlete 24 h; one fetch in flight per URL; 30/min per-user limiter. MLB StatsAPI fallback behind `REELS_DATA_MLB_STATSAPI=fallback` (needs `gamePk`), CFBD stubbed off. Optional `clips:true` on game-data returns clip-library matches.
- New `netlify/functions/_reel-archive.js`: ES MCP `query_articles`, one call per career year in the ES era (≤ 8, newest first, pageview-ranked), ES-pool photos (image-cdn only), code-built moments that cite `src:`/`stat:`; `verifyCandidates` drops uncited moments and any number or year not in the cited source. $0 AI.
- New `netlify/functions/_reel-frame-pick.js`: one vision call (Gemini 3.5 Flash-Lite, `REELS_FRAME_PICK_MODEL`, Haiku 5.5 fallback), ~$0.0016/run, $0.02 cap, 7-day hash cache, logged `reels-frame-pick`, code pick when AI is off / capped / invalid.
- New `reel-data.js` (UMD, pure): `dramaScore`, `wpSpark`, `keyPlays`, `scorebugAt`, `matchClipToPlay` (1–15 min + team handle or player name; unsure → photo), `planFromGame` / `planFromArchive` / `planFromReplay` (beats with refs, slides), `archiveFacts`. Not loaded by any page yet (Agent C adds the script tag).
- `_reel-director.js`: `runDataDirector` (code plan + one optional Haiku copy pass that may only change words; numbers checked against the facts), `readDataInput` (re-validates digests, re-verifies archive moments). `reel-maker.js`: `FORMAT_MODES[*].run` set; `plan` with a data format + its data hands off to `dataPlan`.
- Digest size: a full NFL game does not fit 30 plays + 120 WP points in 8 KB; `fitDigest` keeps ≥ 60 WP points and drops period-end-only / swing-only plays first (flagged for the contract owner).
- Tests: new `test-reel-games.mjs` (15), `test-reel-data.mjs` (16), `test-reel-archive.mjs` (11); real trimmed fixtures added (full NFL summary 401873063, MLB summary 401908046, NFL scoreboard, Mahomes athlete). The frozen `test-reels-formats-core.mjs` still asserts the 501 stubs, so it fails until the integrator applies the prepared patch; otherwise the 7 baseline failures.
### 2026-11-18 — Reels Studio data formats, Phase 1 (B): render, styles, export, lint (branch feature/reels-fmt-render)
- Status: `[committed on feature/reels-fmt-render — not pushed]`. Owner files only (contract §6 B). No env var, no migration, no AI call. News reels render byte-identically (contract §8 hash check, HEAD vs branch: 275,630 draw calls, same sha256).
- `reel-render.js`: data formats build a v2 timeline (canvas, outputs, data, replay, slides, beat `refs`; A's `holdMs` is the beat's hold, panel captions from `frames[].caption`); a data kind whose data does not resolve degrades to `point`. Draws in all four styles: scorebug (team colours contrast-checked and never purple, scores count up on a scoring play and pulse, possession bar, down & distance or FINAL), game-clock tab (static: never invents seconds), WP band (play beats) and full WP chart (team-coloured areas, line draws on, swing highlighted with a marker and "SF 63%" callout), attribution line whenever WP shows (no attribution, no chart), play card, archive year rail + stat rows (ESPN display strings) + source chip, the 3-panel replay strip (staggered rise, Ken Burns, Classic comic borders and tilt, empty state). 1080x1350 slides via `drawFrame` (ES mark top-right inside 60 px). `provenanceNumbers` / `unbackedNumbers` / `wpOnScreen` for the lint.
- `reel-replay.js` (new): `candidateFrames` (9 = 3 per third from motion, scene change, sharpness), `applyPick` (frame-pick indices; bad answers fall back to the code pick), `pickRequest`, scrubber model (`scrubberModel`/`scrub`/`framesOf`), `panelLayout`, `buildSlides`, browser `sampleSegment` / `grabFrames`.
- `reel-styles.js`: `DATA_LAYOUTS`, element boxes re-stacked (clock tab under the bug's right end, WP band y 472, strip from y 456 clear of the mark), WP line in ink.
- `reel-export.js`: `renderStills` / `exportStills` (PNG slides zipped with `frameup-zip.js`). Reel export unchanged.
- `reel-lint.js`: v2-only rules `data-numbers`, `data-attribution`, `archive-cite`, `archive-date`, `asset-host`, `replay-real-frames`, `scorebug-clear`, `paid-league-footage` (warning); `lintSlides`. A v2 beat's own refs back its numbers.
- Tests: new `scripts/test-reel-replay.mjs` (8); render +9, lint +10, styles +1. Full suite: only the 7 baseline failures.
- For C: load `reel-timeline.js` and `reel-replay.js` before `reel-render.js`; put the full-size frames in `env.images['frame:<role>']` (`ReelReplay.grabFrames`) and archive photos as assets `photo:<id>`.
### 2026-11-18 — Reels Studio data formats, Phase 1 (C): gallery, source step, data review, carousel export (branch feature/reels-fmt-ui)
- Status: `[committed on feature/reels-fmt-ui — not pushed]`. Contract: `project-docs/reels-formats-contract.md` §5/§6 C. No new env var, no migration, no server change.
- New `reel-gallery.js` (UMD, pure): gallery model (news row + data row; "Coming soon" from `config.formatModes`: Game Swing needs games + game-data, Archive needs athlete + archive-research, Replay always ready with the free code pick), tile/entry HTML, game rows (sort live → drama desc → unknown last, swing badge, WP sparkline, logos from the FrameUp logo library), player rows, ESPN id/link parser, clip link parser, code frame pick, frame-pick index check, briefs built only from the data.
- `reel-maker.html/js/css`: "Start from data" strip on the Story step + full-width format gallery (beside the trend path; a news tile returns to the old Story state). Source step per kind: game picker (NFL/CFB/MLB, Live now with 30 s refresh, Last 48 h, Search by team or date), player search + ESPN player link/id fallback + angle chips, clip from X link (Video Ads `clip` mode), clip library (Video Ads `library` mode) or ES upload with a rights tick and an in/out trimmer. Story card with key-play ticks / coverage meter / clip summary. Make runs the format's stages (data, frames, script, voice, visuals, build) with per-stage cost notes; a failed data stage offers "Use a brief instead". `plan` gets `digest` / `archive`+`athlete` / `replay`+`captions` (A's hand-off); unticked key plays are dropped from the returned plan. Review: Game Swing linescore + swap-a-play (refs), Replay frame scrubbers + re-pick with AI, Archive moments with cite chips + swap + Sources panel. Preview Reel | Carousel (uses `R.buildSlides` when B lands; explains otherwise). Export: carousel PNG zip via `X.exportStills` (feature-detected), paid-ad league-footage warning, WP attribution line, data cost rows. Projects: `normalizeTimeline` on load; data reels save v2 fields. Script tags: `reel-timeline.js`, `reel-data.js` (A's file, lands on merge), `reel-gallery.js`.
- `assets/reels/formats/*.svg`: 7 preview tiles. `tours/updates.json`: `2026-11-19-reels-fmt-ui`. Test: `scripts/test-reels-gallery-ui.mjs` (20, fixtures + mocked fetch).
- News flow: unchanged code paths (Make, lint input, cost, timeline build all branch only for data formats).
- Wired to A (43f8028) and B (1031f4d) per the integrator: script order `reel-timeline.js`, `reel-replay.js`, `reel-data.js` before `reel-render.js`, `frameup-zip.js` before `reel-export.js`; Replay uses `ReelReplay.sampleSegment/candidateFrames/pickRequest/applyPick/scrubberModel/scrub/grabFrames` (full frames into `env.images['frame:<role>']`), falls back to the built-in code pick when B's file is absent; archive photos are `photo:<id>` assets with rights; carousel = `R.buildSlides(timeline)` + `X.exportStills(slides, { env, R })`. Checked in headless Chrome against a merged copy (C + A's reel-data.js + B's render files) in the scratchpad: all three timelines validate.
### 2026-11-18 — Reels Studio data formats, Phase 0: the shared contract (branch feature/reels-formats)
- Status: `[committed on feature/reels-formats — not pushed]`. Contract: `project-docs/reels-formats-contract.md` (read it before touching any reel-* file on this branch). No UI change, no AI call, no env var, no migration.
- `reel-formats.js`: `gameswing` (Game Swing, ES Analytics Series, game source, reel), `replay` (Moment Replay, ES Classic, clip source, reel + carousel), `archive` (Hall-of-Fame Archive, ES Countdown, player source, reel + carousel) in `FORMATS` (so the four clamp-to-explainer places accept them) but NOT in `FORMAT_IDS` (the picker is unchanged); `DATA_KINDS` play/wpline/moment/panel3 (kept out of `KINDS`), `SLIDE_KINDS`, `suggestDataFormat`, cost lines data / archive / framepick (only when asked), `formatCostOptions`. WP attribution "Win probability: ESPN Analytics". No NBA.
- `reel-styles.js`: `ELEMENTS` registry (scorebug, wpline, clock, playcard, panel3, timeline-node, source-chip, attribution) with reel and 4:5 boxes, per-style token overrides, `elementTokens`, `elementBox`, `drawPlaceholder` stub; `validateStyle` checks element tokens; `suggestStyle` honours a format's default style.
- `reel-flow.js`: unified data flow format → source → story → make (data / frames stages) → review → export; `pick-format`, `set-source` events; news flow untouched.
- New `reel-timeline.js` (UMD): timeline schema v2 (canvas 1080x1920 / 1080x1350, `data.game` GameDigest <= 8 KB, `data.athlete`, `data.archive` with citations, `replay`, `slides`, per-beat `refs`), `normalizeTimeline` (v1-compatible), `validateTimeline`, `validateDigest`, `digestFacts`, `resolveRef`. Not loaded by any page yet.
- `netlify/functions/reel-maker.js`: one `FORMAT_MODES` dispatch table (games, game-data, athlete, archive-research, frame-pick) answering 501 coming-soon until handlers land; gates data / mcp / ai; config gains `dataFormats`, `formatModes`; events `data`, `frames`, `carousel_export`.
- Fixtures `scripts/fixtures/reels/` (trimmed ESPN / MLB samples, a reshaped ESPN NFL summary, a golden digest, response and v2 timeline fixtures). Test `scripts/test-reels-formats-core.mjs` (16). Existing reel tests pass; render output hash-identical to HEAD; full suite at the 7 baseline failures. `reel-maker.html` cache keys for reel-formats / styles / flow → `20261118-reels-formats`.
### 2026-11-19 — Reels Studio: Story step UI, no page header, disclosure headers (branch feature/reels-ui)
- Status: `[committed on feature/reels-ui — not pushed]`. Files: `reel-maker.html/css/js` only (UI), `tours/updates.json` (release note), new `scripts/test-reels-story-ui.mjs`. No render/export/server/flow-logic changes; `reel-flow.js` untouched.
- Page header ("AI Studio" + "Reels Studio") removed; the h1 stays as `.es-sr-only`. `.rm-head` keeps the steps + tour "?" (tour target `#rm-steps` unchanged). Page top padding 32→24, stage height +50px.
- Story step: trend list now lives in `#rm-trendbox` (one bordered scroller) with the league filter as a sticky header (hairline + soft shadow once scrolled; single scrolling row on phones). Compact rows: 40px logo tile, 2-line title, meta + `.es-badge--brand` format tag, quiet 1px blue ring when picked; roving tabindex, arrows/Home/End, focus kept after a pick.
- "Reel about" is a summary card (eyebrow, title, meta, Change / Clear). The chip row became a Settings summary: four tiles Style · Voice · Clips · Format (consistent case), each opens All settings at that section and focuses its control. The fold is now "All settings" (meta: script quality + fact check).
- Make my reel: stays a filled primary while busy (`aria-disabled` + `aria-busy`, not `disabled`, so no outline fallback), spinner + "Making your reel · 2 of 4". Progress is a stepper (done / in progress / to do / skipped / needs a look, joined by a rail, `aria-current="step"`, polite live region); while it runs it replaces the trend list, settings and fold, so it never clips.
- Bugs fixed: the empty sticky footer (`.rm-pane-nav`) covered the panel bottom (its `:has()` matched hidden buttons' children); the picked card stayed visible after switching to Brief; the label reset to "Make my reel" even when AI was off.
- Every `.rm-fold` header (Settings, Revise, Voice, Style, Music, Sources) and the cost fold: inset rounded row (4px from the card edge, radius-chip), subtle tint on hover, chevron rotates when open, ES focus ring. Previously the hover filled edge to edge and hid the card outline.
- Spacing on the 8px grid (pane padding 24, gaps 16/8). Tests: `scripts/test-reels-story-ui.mjs` (10 checks); suite at baseline; tour tests pass.
### 2026-11-19 — Reels Studio output: the real ES logo, best-clip picker with a vision judge, pro motion, muted clip audio (branch feature/reels-quality)
- Status: `[committed on feature/reels-quality, not pushed]`. Audit: `project-docs/hero-audit-reels-quality.md`.
- **Logo** (`reel-render.js`): the ES mark is drawn from the official vector paths (`BRAND`, copied from `assets/brand-logos/essentiallysports-mark.svg`, `brand-logo-blue.svg`, `essentially-golf-wordmark.svg`) at 122x104, top-right of the platform safe zone (x 870, y 288), on every frame, last, never faded; black colourway when what is under it is ES blue (`markVariant`; Classic reads the pixels once per shot). Replaced: Classic's 76x65 top-left bug, the typeset "ES" badge, the scaled 168x143 end-card mark, the typeset "ESSENTIALLYSPORTS". End cards use the official wordmark (417 px; Essentially Golf on golf reels). Headlines wrap short beside the mark (50 px clear space). `logoPlacements(timeline)` + lint rule `logo` (critical: missing, scaled, moved, clear space, non-official file).
- **Styles**: masked word-by-word headline entrances (out-expo), highlight sweep after the word lands, tighter leading, tracked labels/chips, eyebrow tick; beat transitions push (Explainer, 420 ms), wipe with an ink bar (Series, 380 ms), lift + flip (Countdown, 380 ms) with the outgoing beat drawn whole (`frameAt().transition`); Classic headline words rise out of a mask. Count-ups on bar and versus values; dot ring sweeps round with a leader line to its callout; reel team colour on bars / versus chips that name it; ink on light team tiles; soft shade under pictures; cut-out breathes. Finish pass (`drawFinish`): vignette, grain (the page's noise tile), light leaks on dark looks at beat changes only. Captions: 820 px measure (clear of the like/share rail), karaoke pop. The hook headline is composed on frame 0 (the cover). Fake two-colour team "logo" disc removed.
- **Clips** (new `reel-clips.js`, UMD): per-beat ranking (subject from the beat's player/team, recency, resolution/length, source official > league > media), browser sampling (8 seeks: grey 48x27 frames for motion energy, 3 JPEGs at 320 px for the judge), best segment of the beat's length (`clipIn`/`clipOut`, new in `buildTimeline`), no reuse while a fitting clip is free (a reused clip plays another part), 7-day judgement cache per clip URL. Server: new `netlify/functions/_reel-clip-judge.js` + `POST /api/reel-maker {mode:'clip-judge'}` (aiSpendGate + hourly limit, <= 3 clips per call, data-URL images only). Model `google/gemini-3.8-flash` (newest Gateway Flash, $0.75/$3.75 per 1M, ~$0.004 per 3 clips), fallback `anthropic/claude-haiku-5.5`, `REELS_CLIP_JUDGE_MODEL` overrides; cap $0.10 per reel; logged as `reels-clip-judge`; cost line in the estimate. AI off: heuristic only.
- **Clip audio (owner request)**: muted by default in preview and export; "Original clip audio" (Music fold, off) adds each clip's own sound from its trim point at -12 dB, ducked to -26 dB under the voice (`opts.clipAudio`, audio kind `clip`, rights copied from the clip). Music reads `audio-library.json` (va-audio branch, licence `{organic, paid}`) first, then `reels-music.json` (`F.musicTracks`, `F.MUSIC_FILES`); same-origin files with a licence only; upload unchanged.
- Page wiring (`reel-maker.js`, owned by feature/reels-ui): `loadClip` split from `useXClip` (segment assets `clip:x@<in>`), `pickClips` in `fillVisuals`, swap-clip ranked, `clipJudge` cost line + `state.spent.clipJudge`, clip-audio checkbox/decoding/mix offsets, music library loader. `reel-maker.html`: the `rm-clip-audio` checkbox, a `reel-clips.js` script tag, `?v=20261118-reels-quality` on reel-formats/styles/render/lint/clips/maker.
- Env (optional): `REELS_CLIP_JUDGE_MODEL`. No migration. Release note `2026-11-19-reels-quality`.
- Tests: new `scripts/test-reel-quality.mjs` (17); the full suite shows only the 7 baseline failures; `test-tour.mjs` passes.

### 2026-11-19 — Generate v2 integrated: brain + styles + UI on one branch (branch feature/gen-v2)
- Status: `[committed on feature/gen-v2 — not pushed]`. Merges `feature/gen-brain` (a74b96e), `feature/gen-styles` (5968e26), `feature/gen-ui` (3e226e8) with `--no-ff`, then integration fixes.
- **One history**: gen-ui's `History` (`FrameUpCreative.design(id).history`) owns versions. `generate-assistant.js` keeps no private stack when the page hosts the design: every assistant change and `applyImprovement` goes through the host's `setScene(scene, { label })` (one version per change), its undo / redo call the host, its `commit()` is a no-op there, `history(id)` reads the host's. The chat's own Undo / Redo buttons and Cmd-Z handler hide/skip when hosted (the focus view's are the controls). New `FrameUpAssistant.unmount(slot)`; the chat repaints on `frameup:design-changed`.
- **Apply ids**: cards, focus view and assistant read one critique (`card._critique` = `FrameUpAssistant.designCritique(dir.critique, verdict.critique, scene)`, ids `i1..`); quick-check items (`{op:'<fix>'}`) also apply through the assistant (normalised to `{op:'fix',name}`); a failed assistant apply falls back to the free local fix.
- **Server**: `_composer.js` gets gen-styles' integration (Needs from `COMPOSE.NEEDS`, photos for film-strip / photo-mosaic, cut-out guard for trading-card / sticker-collage / stat-tower, PRIORITY derived from archetype `kinds`, `defaultNote` falls back to the archetype's `about`); brief labels ("Story: Story: Bryson…", "Summary:") are stripped before stories are split, so headlines no longer read "STORY: BRYSON…"; `plan.directions[].input` (composer input) so the size switch rebuilds instead of reframing (edits to copy / photo / palette are carried over).
- **Count / cost**: server caps 1-8 (`budgetFor`); the count control shows the assistant engine's `costEstimate(n)` range, and `FrameUpFocus.util.estimateCost` returns its `high` (one source of truth).
- Cache keys `20261119-gen-v2` on generate.html (compose, focus, assistant, creative, creative.css), the focus view's lazy loader, and `es-guidelines.js` in index.html. `package.json`: one `test:generate` key running every generate test.
- Tests: new `scripts/test-gen-v2-integration.mjs`. Full suite: baseline 7 failures only.
### 2026-11-19 — Generate v2 brain: director critique, learning model, AI design assistant (branch feature/gen-brain)
- Status: `[UNCOMMITTED in ds-branches/gen-brain: the commit was blocked by the permission classifier; browser QA not run]`. Contract: scratchpad `gen-v2-contract.md` (agent B).
- **Critique** (`_composer.js`): director JSON and vision judge return `strengths`, `improvements` (each with `fix`: `{op:'fix',name}` free in code, or `{op:'assist',instruction}`) and `nextTime`; free code checks (number without a unit, long headline, missing team logo, photo layouts with no photo). `publicDirection.critique`, judge `verdict.critique`; page merges with `FrameUpAssistant.designCritique(dir.critique, verdict.critique, scene)`.
- **Count 1-8** (default 4): `budgetFor` → 3 candidates up to 4 designs, 2 above; judge takes up to 8 sets (max 16 images); director/judge max tokens scale. `plan.budget`. `FrameUpAssistant.costEstimate(n)` for the UI.
- **Learning model** `netlify/functions/_creative-memory.js`: signals → topic observations (17 topics) per scope (global / archetype / sport / brand) → lessons (deduped by key, evidence decays with a 21-day half-life, active at 1.75), top 6 injected into director and judge prompts; hits / recurrences / hit rate; `adminView`. Storage: new table via migration `20261118130000_frameup_creative_lessons.sql` (team read, writes only via security-definer RPC with capped deltas; Undo note); instance memory before the migration. Exports / picks / thumbs / edits / fixes also go to `frameup_generate_direction_events` (types that fit).
- **Assistant** `netlify/functions/_design-assistant.js` + `generate-assistant.js` (UMD: patch engine + `window.FrameUpAssistant`): local intents free; Haiku (main) first, Sonnet (best) for layout changes; feature `generate-assistant` (aiSpendGate + hourly cap + logUsage; label added in `_ai-gateway.js`). Every op re-checked by `checkScene` + fact check (invented numbers skipped). Undo/redo per design, `frameup:design-changed` events, chat UI mounts into `#gen-assistant-slot`.
- **es-generate.js** modes: `creative-assist`, `creative-signal`, `creative-lessons`; `creative` passes lessons and count ≤ 8; `creative-judge` takes `sport`, injects lessons, learns from the critique.
- **generate-creative.js** (small, grouped): `data-design-id`, `card._critique`, `FrameUpAssistant.register`, export / edit signals, history commits for another / swap / text, `sport` on the judge call. `generate.html`: includes `generate-assistant.js`; cache key `20261118-gen-brain`.
- Tests: `scripts/test-gen-brain.mjs` (in `test:generate`). Full suite: baseline failures only.
### 2026-11-19 — Generate v2 styles: 15 new composition archetypes + pro-level renderer craft (branch feature/gen-styles)
- Status: `[committed on feature/gen-styles — not pushed]`. Contract: scratchpad `gen-v2-contract.md` section A. Samples: scratchpad `gen-v2-out/styles/`.
- **15 new archetypes** in `frameup-compose.js` (29 total, 3 variants each): ES pill headline (the SM-06/07 pill stack over 90% team mist), split-tone versus, trading card (foil sheen, 3D tilt, rim-lit cut-out), broadcast lower-third, newspaper front page (halftone photo), film-strip timeline, neon night game, minimal Swiss grid, oversized quote marks, record-breaker gauge, photo mosaic, sticker collage (die-cut edge), photo in type (knockout), stacked stat tower, game ticket. Every archetype now carries `needs` + `kinds`; `COMPOSE.NEEDS` exported.
- **Renderer craft**: cap-height text boxes (baseline on the box bottom), size-aware tracking, balanced lines, no widows, cap-padded ES highlight pills with equal gaps; gradient maps (duotone / tritone) with levels + S-curve, auto levels, depth blur (Safari-safe fallback, no ctx.filter needed), halftone, fade masks, shape masks, vignette, light leaks, inner shadow, neon glow, rim light, sticker edge, photo-in-type, 3D tilt for any layer; seeded grain (exports are deterministic); treated-photo buffer cache.
- **Contrast**: palette roles (`onAccent`, `inkSoft`, `deep`, `rim`, `tone`) all contrast-checked; render guard measures every text layer (3x3 samples) and recolours on a flat field or lays a feathered scrim over a busy photo below 3:1 (4.5:1 small); pill text that would not read becomes black/white. Fixed a wrap bug where a long non-first word overflowed its box.
- **Gate** (`checkScene`): FX_LIMITS (no blurred subject or type, rim/sticker only on cut-outs, glow/grain/texture/leak/tilt caps, smallest type 22px), mist normalised to exactly 90% (`mist-opacity`), text over an unprotected busy photo gets a shadow (`composed-contrast`). `es-guidelines.js` COMPOSED_RULES: archetype list + `composed-effects`, `composed-contrast`, `composed-mist`.
- **New fixes**: `brighten-photo`, `darken-photo`, `more-depth`, `add-scrim` (judge prompt picks them up via `COMPOSE.FIXES`).
- **Intentional export change** for all 14 existing archetypes: type metrics/tracking/line breaks, mist 90% (was up to 96%), tone curves, kicker pill 58px with team-colour text, contrast guard. Before/after crops in the samples folder.
- `_composer.js` NOT changed (gen-brain owns it): integration notes in scratchpad `gen-v2-out/styles/composer-integration.md` (needs text, photos for film-strip/mosaic, PRIORITY from `kinds`).
- Tests: new `scripts/test-compose-styles.mjs`; `test-generate-creative.mjs` archetype bound 12-20 → 24-40. Cache key `frameup-compose.js?v=20261118-gen-styles` (generate.html).
### 2026-11-19 — Generate v2 UI: one environment (focus view, assistant slot, count, distinct quick rows) (branch feature/gen-ui)
- Status: `[committed on feature/gen-ui — not pushed]`. Contract: scratchpad `gen-v2-contract.md` (agent C, gen-ui). Screenshots: scratchpad `gen-v2-out/gen-ui/`.
- **Design focus view** (new `generate-focus.js`, `<dialog class="gfx">`): click any Creative design. Top bar: back to results, design n of N, prev / next, size switch 4:5 · 9:16 · 1:1, undo / redo, shortcuts, JPG / PNG, Open in editor (only if `FrameUpCompose.openInEditor` exists). Left rail of the run's designs; dotted stage with Fit / 100 % and a layer outline on hover; right panel tabs: **Assistant** (`<section id="gen-assistant-slot" data-design-id>`, `FrameUpAssistant.mount(slot, { getScene, setScene, designId, runId })`, script loaded lazily as `generate-assistant.js`; polite offline state until it exists), **Director** (score + rubric bars, what works, what could be better with Apply, next time), **Layers** (text edits with the digits-are-facts rule, swap photo), **History** (every version, restore adds a version). Keys: ← →, ⌘/Ctrl Z, ⇧⌘Z, 1 2 3, F, E, /, ?, Esc.
- **Every change goes through `commit()`** in `generate-creative.js`: a version in the design's History, card + focus repaint, `frameup:design-changed` (detail `{ designId, scene, label, source, origin:'generate' }`). `setScene` runs `checkScene` first (a patch can't break the ES gate). External `frameup:design-changed` events with a `scene` are recorded too. `window.FrameUpCreative.design(id)` / `.designs()` expose a design to the assistant.
- **Sizes**: rebuilt from `scene.input || dir.input` when the server sends inputs; otherwise `reframe()` (taller: anchored; shorter: scaled inside the safe area). 66/66 test scenes pass `checkScene` at 9:16 and 1:1. Card media follows the design's aspect.
- **Cards**: "Story: Story:" fixed (`cleanStory`); one badge row (layout · On-brand · ★ score); title + story; the director note is a one-line `<details>` that opens to what works / what could be better (Apply → `FrameUpAssistant.applyImprovement(designId, id)`, else the composer's built-in fix, else Ask AI) / next time; one labelled toolbar (Open, Shuffle, Photo, Text, PNG, JPG) with tooltips. Critique read from `verdict.critique || dir.critique || scene.critique`; until B ships it, the free quick check's issues show as improvements.
- **Number of designs**: 1 / 2 / 4 / 6 / 8 control in the action bar with the estimated cost per choice (hover previews); `count` sent on Creative and ES templates runs (templates capped at 4). Remembered per browser.
- **Trending / Recent / Try** (generate.html): Trending = outlined live chips with league logo, a rising dot (search trend / traffic) and freshness; Recent = compact list with age and Run again (+ Clear; storage `frameup.generate.recent.v2`, v1 migrated); Try = format cards with the template art (ES templates look also selects that format). Each row is a `<details>`; on phones Recent and Try start closed. Fixes the clipped TRENDING label (no fixed 72px label column).
- **Spacing**: 8px grid pass (steer chips 2+32+2, grid gap 24, found chips, note text 13px).
- Tests: new `scripts/test-gen-ui.mjs` (in `test:generate`). Release note `2026-11-19-gen-ui`. Cache key `20261118-gen-ui` (generate-focus.js, generate-creative.js/.css).
### 2026-11-19 — Trends board UI pass: compact rows, fixed action slots, tidy toolbar (branch feature/trends-ui)
- Status: `[committed on feature/trends-ui — not pushed]`. Asked by Suhail ("please fix this UI", list and cards screenshots). Audit: `project-docs/hero-audit-trends-ui.md`.
- **Rows (cards + list, one markup):** title first (2-line clamp), one meta line (Hot/Rising, Google volume, source, age, sources), storyline as an inline "N more" toggle (list opens below), why-now stats in secondary ink. Card media 96px (was 112), list tile 40px; crests/wordmarks shown whole (`TrendsLogic.isLogoImage`, Wikipedia SVG/"logo" files) on a padded white tile. No always-on gradient rim (`ais-card` dropped): quiet border, hover lift, blue ring only for the open kit, focus ring for keyboard focus.
- **Actions:** Design post + five icon buttons in fixed slots, same order everywhere (`TrendsLogic.rowActions`): Post kit, Reel, Video ad, Shortlist, Read. Video ad stays in its slot, disabled with the reason, for non-NFL/CFB/MLB; tooltips (`data-tip`) with the shortcut. Labels show on wide cards and fold into tooltips when narrow; "⋯" menu (role=menu, arrows/Home/End/Esc) holds Reel/Video/Read (and Shortlist on phones). Container queries on `.trends-list`, so it follows the column, not the window.
- **Headline ideas:** hidden until they exist; a ghost "Headline ideas" button asks (same `[data-ai]` path, no new AI call site); then 3 compact rows with copy. Quick (rule) ideas only after AI says limited/off/error. Post kit unchanged.
- **Toolbar:** status + counts left; newsletter, layout toggle + shortcuts (now one group), AI angles and Refresh (both secondary) at 40px; labels fold to icon+tooltip below 860px of toolbar width. Phone: status + AI/Refresh/help, then newsletter + layout, then counts.
- **Chips:** light 12px counts, no separator; Shortlist is a normal filter chip with a bookmark (count only when > 0); right-edge fade where they scroll. **Headings:** ES section-title scale (15/700, sentence case), "See all" never clipped.
- `generate.html`: only the three `?v=` cache keys (trends.css, trends-logic.js, trends-view.js → `20261118-trends-ui`). Toolbar class tweaks are done from trends-view.js so the shared markup stays with gen-ui.
- Tests: `scripts/test-trends-hero.mjs` +3 checks (row actions, logo detection, UI wiring). Suite at baseline. Release note `2026-11-19-trends-ui`.
### 2026-11-19 — Home "Today" becomes mission control (branch feature/home-today)
- Status: `[committed on feature/home-today — not pushed]`. Audit: `project-docs/hero-audit-home-today.md`.
- `frameup-home-today.js` rewritten (same UMD shape, same sessionStorage caching, cache prefix now `frameup.home.v2.`): **Start here** (top story by `TrendsLogic.topPicks`, why-now line, suggested template, Make a post / Make a reel / Video ad using Trends' own hand-offs `briefFor` / `reelHandoff` / `videoHandoff`, Generate always `autorun=0`); **Create** launchers (Generate, Reels Studio, Video Ads, Editor) with continue hints read from this browser (`frameup.generate.recent.v1`, `frameup.reels.projects.v1`, `frameup.videoAds.brandDefaults.v1`, latest editor draft); **Trending now** (sport chips, sport label, Hot/Rising, age, outlets, 2-line titles linking to the story, Post / Reel / Ad per row); **Continue where you left off** (designs exported on this browser with thumbnails via `FrameUpDesigns.listLocal` + open in place via `openDesign`, `frameup_drafts` rows, Reels Studio projects; replaces the separate "Jump back in" section, removed from index.html); **Team exports** (10 Gallery posts with title / who / when, variant on hover); **Team this week** (posts per day for 7 days, top formats, most active, your count + streak; counted from the same single Gallery read, now `limit: 48`, shown as "48+" when the page is cut inside the week).
- Requests: card kept but `hidden`, only shown when `FrameUpFeatures.requests === true`; no Request-a-design launcher.
- No new endpoints, no AI calls, no new paid services, no migrations, no env vars. Requests on Home: trend-design (cached), one Gallery RPC + signed thumbs (as before, larger page), frameup_drafts (as before).
- `frameup-home-today.css` rewritten: local `--ht-*` tokens with dark overrides, container queries (`today` and `card`), skeleton / empty / error per card, reduced-motion.
- index.html: home section markup only; loads `trends-logic.js` (unchanged file) before the home script; cache keys `frameup-home-today.{js,css}?v=20261119-home`, `tours/tours.js?v=20261119-home` (index.html only).
- Server: `netlify/functions/trend-design.js` `classify()` — a college name with another sport word (basketball, hockey, …) and no football word goes to Others with score ≥ 6 ("Notre Dame Basketball" was College Football). Cases added to `scripts/test-trend-design.mjs`.
- Tests: new `scripts/test-home-today.mjs`; `scripts/test-hero-workflow.mjs` card ids updated. Release note `2026-11-19-home-today`; tour "Today" step text updated.
### 2026-11-20 — Editor inspector: selection-first right panel, one control style (branch `feature/inspector`)
- Status: `[committed on feature/inspector — not pushed]`. Research: `project-docs/inspector-research.md` (Figma, Canva, Adobe Express, Framer, Webflow, Kittl, Photoshop, Sketch, Linear / Notion, Material 3, Apple HIG; cited). Audit: `project-docs/hero-audit-inspector.md`.
- **Files:** new section at the end of `studio-inspector.css` ("Inspector redesign"; already render-blocking in the head, so no new request before first paint; rules win on specificity `html…:root body .app[data-workspace] > .panel`) + new `frameup-inspector.js` (deferred, after `frameup-editor-ui.js`; first pass after `load`). Cache key `20261118-inspector` on both.
- **Selection first:** strip under Export: "Whole design · <template>" or the selected layer (multi: "N layers selected"). Picking a layer (Layers panel or canvas) opens its section via `ESOpenStudioSection`, scrolls to it, marks it "Selected" (`data-fi-active`) and flashes it (no flash with reduced motion). Reads `FrameUpEditorUI.selectedLayers()` through a MutationObserver on `#layers-panel`; editor-ui unchanged.
- **One look:** every block starts with a 16px Lucide icon + 11px caps title (Template, Content, Text placement, Brand & colours, Photo layers, Photo, ES Image Pool, widget sections); 12px/500 labels, 36px controls with a 10px radius, 12px help text; toggles are label-left/switch-right with no box; YouTube Layout chips and the stat count are one grey-track segmented control (white pill selected); 40px swatches and logo tiles with a quiet blue ring; dashed empty photo drop area; collapse all / expand all.
- **Width:** 370px at 1280+, 320px below (was 370 everywhere); drag the left edge or ←/→ on it (300–440, `frameup.inspector.width`, double-click resets). Grid overrides use `var(--fi-w-user, var(--fi-w))`; editor-ui's canvas bar re-measures on the resize event.
- **Keyboard:** ↑/↓/Home/End between section titles; the resize edge is a focusable separator with aria-valuenow. **Scrub:** drag the X / Y / Zoom labels (Shift ×10); dispatches the same `input` events typing does.
- **Phone:** the existing bottom sheet stays; fields grow to 44px with 16px text; the strip and Photo title hide.
- index.html: only the two include lines. Tour: Inspector step text; `tours/tours.js` key bumped on 11 pages (not reel-maker.html). Release note `2026-11-20-inspector`.
- Not touched: Listicle Type 2 (`#listicle-type2-fields`) and infographic (`#infographic-fields`) are excluded in the CSS; no JS reference to them.
- **Exports byte-identical:** 20 cases (8 Social incl. a selected-layer + resized-panel case, 5 YouTube, 7 Newsletter incl. 2 widget HTMLs), seeded `Math.random`, before = `1503d36`. Note: `instagram/stats-single-ent` is not deterministic on the base commit itself (three different hashes across base-only runs, async logo load); in paired reruns base and branch give the same hash.
- **Speed** (4× CPU, 7-run medians, both served the same way): FCP Social 456 → 456 ms, Newsletter 432 → 432 / 408 → 416, YouTube 480 → 480 / 460 → 472 (run-to-run noise ±12 ms); longest task and TBT unchanged or lower.
- Tests: `scripts/test-inspector.mjs`. No AI, no migration, no env vars.
### 2026-11-19 — Generate asset service: AI backgrounds and concept art, cut-outs, varied ES photos (branch feature/gen-assets)
- Status: `[committed on feature/gen-assets — not pushed]`. Spec: `scratchpad/gen-creative-contract.md` (agent gen-assets). Docs: `project-docs/gen-assets.md`.
- New `netlify/functions/_asset-service.js` (`generateBackground`, `generateConceptArt`, `cutout`, `findPhotos`, `status`), `netlify/functions/gen-assets.js` + `api/gen-assets.js` (`GET/POST /api/gen-assets`, vercel.json maxDuration 60), browser client `frameup-assets.js` (`window.FrameUpAssets`, not loaded by any page yet: the gen-creative composer loads it).
- Models from the live Gateway list: photo `bfl/flux-3-image` ($0.048), illustration `recraft/recraft-v4.1` ($0.035), texture `bfl/flux-3-image-klein` ($0.009), abstract `recraft/recraft-v4.1-flash` ($0.007), concept `google/gemini-nano-banana-2.1` ($0.0336); economy/fallback klein.
- Never people: prompt sanitiser (names, brands, numbers, person words, action verbs) + no-people/no-marks clauses + a Haiku vision check on every image (one retry, then refused). Image-to-image only from our own backgrounds.
- Cut-outs keep the original pixels (mask alpha only, frameup-cutout.js checks); masks never stored. Small export added to `remove-bg.js` (`removeBackgroundMask`) and `es-image-search.js` (`_internals`).
- findPhotos: ES agency + article + media, de-duplicated (sizes, crops, bursts, already used), vision-ranked, varied by kind.
- Storage: existing public bucket `frameup-links`, prefix `gen-assets/<input hash>`, immutable cache; HEAD before generating. No migration.
- Tests: `scripts/test-gen-assets.mjs` (added to `test:generate`).
### 2026-11-19 — Generate: the Creative look (composed, art-directed designs) (branch feature/gen-creative)
- Status: `[committed on feature/gen-creative — not pushed]`. Contract: scratchpad `gen-creative-contract.md`. Audit: `project-docs/hero-audit-gen-creative.md`.
- **Composer** `frameup-compose.js` (UMD, new): 14 composition archetypes (hero cut-out + giant number, prize focus, big number, split screen, magazine cover, scoreboard, by the numbers, compare bars, quote + portrait, typographic, name + collage strip, duotone hero, record badge, unit chart), each with 3 variants; scene spec (background / photo / cutout / text / number / shape / logo / chart / pill, fx shadow / glow / opacity / blend / rotate); palettes from team / league / ES golf kit colours; canvas renderer (preview and 1080 export, crisp at any scale); ES vector art (trophy, golf ball, football, basketball, lights, cards, money) as the free stand-in for AI concept art.
- **ES gate for composed designs** `checkScene`: ES fonts only, no stroke / outline, palette colours only (snaps), no free ES logo layer (the renderer draws the mark top-right 122x104, 50px in, black over ES blue), safe area + logo clear space, every number a fact, unit charts backed by a fact. Rules listed as `COMPOSED_RULES` in `es-guidelines.js` (template rules untouched).
- **Server** `netlify/functions/_composer.js` (new): stories + facts from the brief (money, counts, scores, records, compares, quotes, speakers, leagues vs teams), photos per person / team (asset service `findPhotos`, else ES search), cut-outs and concept art via `_asset-service.js` when present (required defensively; none = ES photos + vector art), one Sonnet art-director call (feature `generate-creative-director`), `validateDirections` (story, archetype fit, digits from facts, off-brief names need a cited ES story, unique archetype / photo, team photos never cut out, per-fact labels), code plan fills gaps (and is the no-AI floor), 2-3 candidate scenes per direction, plan cache 10 min. `judge`: one Sonnet vision call over the page's small JPEGs (feature `generate-creative-judge`), rubric hierarchy / focal / readability / brand / originality, pick + one whitelisted fix + specific note, cache 30 min, heuristic fallback with no key.
- **es-generate.js**: `mode:'creative'` (spend gate feature `generate-creative`, hourly cap) and `mode:'creative-judge'` (spend gate). `_ai-gateway.js`: feature name "Creative designs" (AI_DISABLE=generate-creative switches it off).
- **Page**: `generate-creative.js` + `generate-creative.css` (new). "Look: Creative | ES templates" in the steer row (remembered per browser; Creative hides formats and Directions first). Cards: big preview, archetype, name, story, director note, score, On-brand, cited source, Try another composition, Swap photo, Edit text (digits must be facts), PNG / JPEG 1080 download recorded via `recordDesignExport` + Posted-it card + events. Summary shows compositions judged and the run cost. "Ideas left out by the fact check" lists dropped ideas (e.g. the LIV angle). `generate.html`: includes, a 6-line hand-off in `generate()`, `window.FrameUpGenerate` bridge.
- **Not built (next phase)**: layer editor (move / resize) and Open in editor for composed designs; exports are PNG / JPEG only.
- Cost per Creative run (est.): director ~$0.008, vision judge ~$0.011 (12 renders at 360px), assets with gen-assets $0.05-0.20 (cut-outs + 1-2 concept images) → ~$0.07-0.23.
- Tests: `scripts/test-generate-creative.mjs` (in `test:generate`). Release note `2026-11-19-gen-creative`. Cache key `20261118-gen-creative`.

### 2026-11-19 — Generate hero round: stat lines, records, carousels, no blank photos (branch feature/hero-generate)
- Status: `[committed on feature/hero-generate — not pushed; browser QA NOT run (preview server limit)]`
- Audit: `project-docs/hero-audit-hero-generate.md`.
- **New formats:** Player Stat Line and Team Record / Score in Generate (steps in `templates-player-stat-line.md`):
  `es-generate.js` TEMPLATES/checkFields/prompt rules/gold example, `_creative-director.js` POST_TYPES, STATS_TYPES,
  fits (3+ stats; a stated record + team), `_lint-spec.js` fields, `_generate-examples.js`, `_onbrand.js`,
  `_direction-memory.js`, `es-guidelines.js` (TEMPLATES, mapSlides: score → Team Record, 4+ stats → Player Stat Line),
  `frameup-spec.js` (SUPPORTED, applyStatTemplate, waits for the team logo), two format cards on `generate.html`.
- **Number accuracy:** `_lint-spec.js` stat-pair check (`stat-mismatch`): a value must keep the label the brief gives it;
  spelled-out labels accepted for Player Stat Line; a Team Record must be stated in the brief/research.
- **Never a blank photo:** `frameup-spec.js` draws a team graphic (team colour + library logo) when there is no ES photo;
  `renderWithInfo` tells the page; with no team, the photo panel opens and runs an ES photo search.
  New `mode: 'photos'` on `/api/es-generate` (no AI, no spend gate).
- **Same idea, new template:** Refine lists the other formats the brief fits; one click makes that design on the card's direction.
- **Carousel set bar:** Open as carousel (fills empty editor carousel slides, never overwrites) and Download all (.zip,
  numbered, same export path and quality as single downloads) via `FrameUpSpec.exportSet` + `frameup-zip.js`.
- **Keyboard:** `/` brief, `1`–`4` pick directions, Ctrl/⌘ + Enter make. Live trends make posts in one click; more trends become quick chips.
- **Cost:** photo-pick vision result cached 30 min, ES MCP image search 15 min (per warm instance).
- Intentional export change: a design with no ES photo now exports with the team graphic instead of the empty dark background.
- Cache key: `frameup-spec.js?v=20261118-hero-generate` (index.html). Release note `2026-11-19-hero-generate`.
- Tests: new `scripts/test-generate-hero.mjs` (in `test:generate`); photo caches are cleared per request in two existing tests.

### 2026-11-18 — Trends becomes the morning board: Post now, storylines, post kit (branch `feature/hero-trends`)
- Status: `[committed on feature/hero-trends, not pushed]`
- Audit: `project-docs/hero-audit-trends.md` (one real feed walked as a social editor).
- **Server** (`netlify/functions/trend-design.js`, all additive to the feed):
  - **Storylines**: stories in one sport sharing a person, team or running story ("Bryson DeChambeau", "Power rankings") get `storyline {id,label,size,lead}`; leads rank up to 1.6× by size; `storylines[]` in the reply.
  - **Signals**: `signal: 'hot' | 'rising'` (50K+ searches / 6+ outlets in 12 h; more outlets than the last build, or 2+ outlets within 3 h). Leads only. Rules, no AI.
  - **ES fit**: `fit {score 0-100, brand}` (The Huddle / Essentially CFB / ES Dugout from `video-ads-brands.js`); `brands[]` in the reply.
  - **Post kit, free half**: `template {id,label,why}` (Generate format ids: cover / quote / long-quote / stats-single-ent / listicle-type-2) and `photo {query,kind}` (Wikipedia-confirmed subject, star list, two-word name, team, storyline).
  - **AI** (`mode:'enrich'`, light tier, batched, unchanged contract + `hook`): ES-voice prompt, adds a reel hook; every number in AI copy must be in the story and clickbait words are dropped (`grounded`); cache 45 min → 6 h (ids are content hashes).
  - Quality: quick ideas reject source names, bare names and dependent fragments; noise filter drops TV listings, photo galleries, video games, expert picks; classifier knows QB and more coaches/players; Wikipedia images must match the asked name (no more "Saved game" for "Chad Ramey Saves").
- **Page**: the Trends script and CSS moved out of `generate.html` into `trends-view.js`, `trends-logic.js` (UMD, pure) and `trends.css` (the Generate view is untouched; the toolbar markup changed).
  - **Post now** (top 5 across sports, one per storyline, max 2 per sport, "why now" line), then each sport with storylines folded under their lead.
  - **Post kit** per card (button or P): 3 headlines (AI or quick ideas; copy / use), template with its thumbnail and "Design as …" (selects Generate's format card), photo query + team logo, reel hook + **Make a reel** (`frameup.reelMoment.v1` + `?moment=&sport=&team=&trend=`), video ad moment + brand, **Copy kit**.
  - Newsletter filter, Cards / compact list toggle (remembered), Hot / Rising badges, age colours, keyboard (J/K, P, D, R, V, S, C, O, ?), "Saved" → **Shortlist** (same storage key) with Copy list / Clear + Undo.
  - **AI cost**: no AI on load (unchanged) and **no AI on hover/focus any more**; only an opened kit (1 story), a card's AI angles, or the toolbar (≤6 stories, picks first). Browser cache sessionStorage → localStorage 6 h.
- Tours: Trends tour steps updated (Post now, Post kit); `tours/tours.js` key bumped to `20261118-hero-trends` on 11 pages (not `reel-maker.html`, owned by the Reels branch). Release note `2026-11-19-hero-trends`.
- Tests: `scripts/test-trends-hero.mjs` (18 checks, chained into `npm run test:trend-design`). No migration, no new env vars.
### 2026-11-19 — Editor UI: Layers panel rebuilt, canvas bar, safe zones, slide tools (branch `feature/editor-ui`)
- Status: `[committed on feature/editor-ui, not pushed]` (built on `feature/hero-editor`)
- Audit: `project-docs/hero-audit-editor-ui.md`.
- **New** `frameup-editor-ui.js` + `.css` (loaded last in index.html; the CSS sits at the end of the body so it never
  blocks first paint; the script waits for `load` and runs its first pass in idle steps).
- **Layers panel** (Cover and now standard YouTube thumbnails): type icon / photo thumbnail / "Aa" in the pill colours,
  a content line, double-click / Enter / F2 rename (stored in the existing `label`), click / Shift / ⌘ selection with a
  DOM outline on the canvas and canvas-click selects the layer, drag with a drop line, ⌘[ ⌘] and ⌘⇧[ ⌘⇧], Alt+↑/↓,
  H / L, filter from 7 rows, background row expands (team fade, YouTube player cut-outs), resizable 200–360 px
  (`frameup.layers.width`), collapsed per workspace (`frameup.layers.collapsed.<ws>`; rail by default below 1280 px,
  and on YouTube below 1440 px). Phones: layers in the More sheet. Reorders go through `applyOrder` on the same
  `state.coverLayers` array, so undo, autosave and saved drafts are unchanged.
- **index.html (surgical):** `isCoverLayersPanelActive` includes YouTube (not Quote Mode); `renderLayersPanelRows`
  delegates once `FrameUpEditorUI.ready`; inline list handlers yield to it; `_render` fires `frameup:rendered`;
  `getExportIssues` appends `FrameUpEditorUI.exportIssues()` (headline under the YouTube timestamp);
  `moveInstagramSlide` / `duplicateInstagramSlide` / `clearInstagramSlide` (swap / clone with `cloneDesignValue` /
  reset keeping the template); `window.FrameUpEditorBridge` (read-only getters for let/const state).
- **Canvas bar** next to Undo / save chip on all three workspaces: template · size chip (opens the picker; YouTube
  jumps to Layout), Safe zones (YouTube timestamp corner, Instagram 3:4 grid crop, ES 50 px margin; red dot when the
  headline hits the timestamp), Small size on YouTube (246 / 168 px previews). Phone header kicker says the template
  and size; the phone Export says Copy HTML on widgets.
- **Newsletter:** "Copy image link", a hint under the buttons (what you get, where to paste), labels on widget fields.
- **Carousel:** ⋯ menu next to the slide numbers: Duplicate to next empty slide, Move left / right, Clear (undoable).
- Shortcuts sheet (`frameup-extras.js`): Shift+1 fit, layer keys, rename. Editor tour: Layers text, new Format and
  safe zones step. Release note `2026-11-19-editor-ui`. `tours/tours.js` cache key bumped on every page that loads
  it (not reel-maker.html: Reels Studio belongs to another branch).
- **Exports byte-identical:** 15 cases across the three workspaces (incl. a reordered / hidden-layer Cover and two
  widget HTMLs), seeded `Math.random`, hashes equal before and after.
- **Speed** (4× CPU, warm, 7-run median, both sides served the same way): FCP 432 → 432 ms (Instagram, YouTube),
  DCL and longest task unchanged, TBT +8 ms. Newsletter FCP 396 → 400 ms.
- No Listicle Type 2 / infographic code touched. No AI, no migration, no env vars.
- Tests: `scripts/test-editor-ui.mjs`.
### 2026-11-18 — Editor hero: save chip, Best for this story, Brand check, pills stay on canvas (branch `feature/hero-editor`)
- Status: `[committed on feature/hero-editor, not pushed]`
- Audit: `project-docs/hero-audit-editor.md`.
- **Save chip** (`frameup-editor-assist.js` + `.css`, new): next to Undo / Redo: Saving…, Saved, Syncing…, Synced,
  Offline, Saved here, Couldn't save (with a toast). Click = Recent designs / drafts. Ctrl/⌘+S saves now (autosave
  `saveNow` + cloud `flush`). `frameup-autosave.js` now fires `frameup:autosave-state` and exposes `status()`;
  `frameup-cloud-drafts.js` fires `frameup:cloud-status` and exposes `statusText()`. A failed local save used to be
  silent.
- **Brand check**: `getExportIssues()` in index.html appends `FrameUpEditorAssist.exportIssues({workspace, state})`:
  the ES headline font failed or is loading (fix: Load the font), banned copy from `frameup-rules.js` BANNED (quotes:
  format rules only; tweets: none), Cover lines below FIT.cover minSize (84px). Sources from `es-guidelines.js`.
  Never blocks; the dialog intro reads "doesn't quite match the ES guidelines" / "Check these first".
  index.html now loads `frameup-rules.js` and `es-guidelines.js`.
- **Template picker** (`frameup-templates.js`): "best for" line per template, keyword search with word-prefix
  matching, **Best for this story** (reads the Cover headline or a 3+ word search; `suggestTemplates`, pure
  regex, no AI), **Recent** (per workspace, localStorage `frameup.templates.recent.<ws>`), arrow-key grid
  navigation, T opens it. Shortcut sheet and ⌘K list Save now and Browse templates (`frameup-extras.js`).
- **Pill fix (deliberate export change)**: `drawPills` used to pin an over-wide staggered group to the left, so the
  last pill ran off the right edge. Now each pill is clamped inside the safe area, only in that case. All other
  exports are byte-identical.
- No Listicle Type 2 code touched. No AI, no migration, no env vars.
- Tests: `scripts/test-editor-assist.mjs`. Release note `2026-11-19-hero-editor`.
### 2026-11-19 — Team workflow heroes: Today on Home, Gallery filters, request next steps, Needs attention (branch feature/hero-workflow)
- Status: `[committed on feature/hero-workflow - not pushed]`
- Audit: `project-docs/hero-audit-hero-workflow.md`.
- **Home → Today** (`frameup-home-today.js` + `.css`, one section added inside the Home `<main>` of index.html; editor untouched). It has quick actions (Generate, Video Ads, Reels Studio, Request a design) and four cards:
  - Trending now: free `GET /api/trend-design`, sport chips remembered per browser, and "Design this" opens Generate with `autorun=0`.
  - My requests: open requests I filed or am assigned, overdue first.
  - Team exports: Gallery RPC, 6 thumbnails.
  - My drafts: `frameup_drafts`; the button opens the existing drafts dialog.
  It loads after first paint, only on Home, with session caches of 2–10 min.
- **Gallery** (`frameup-gallery-query.js`):
  - every-word search, a Created-by select, and Posted / Not posted yet chips;
  - filters in the URL (`?q=&ws=&type=&by=&posted=`), Clear filters, `/` to search;
  - "Make another like this" in the viewer: Generate with a brief from the post's own fields, `autorun=0`.
- **Requests:** `request-lifecycle.js` `nextStep()` drives a "Next step" bar (claim / assign / start / attach / send for review / mark done / ask for a change) and a "Your move" badge in the list. Also added: Due soon, Up/Down keys, and a refresh when you return to the tab after 60 s or more. "Save changes" is now secondary.
- **Dashboard → Overview → Needs attention** (`dashboard-insights.js` + `.css`): overdue, unassigned, due in 24 h, stuck in review, pending access, bug reports, error spikes, export swings (only with enough volume) and quiet regulars. All counts come from data already loaded.
- **Sidebar:** NEW tags come from each item's `added` date (14 days). Generate and Gallery lost theirs; My requests gained one.
- **Performance:** the presence heartbeat is throttled (8 → 2 writes in the first 6 s of a page view). Dashboard live sync no longer repeats the presence upsert, and has a 10 s minimum gap.
- **Tours:** the welcome tour mentions Today, reels, My requests and Needs attention. Release note `2026-11-19-hero-workflow` added.
- Cache keys `20261118-hero-workflow`: app-shell, dashboard-data, request-lifecycle, requests.js/css and tours.js on every page **except reel-maker.html** (owned by the Reels branch; bump it at release).
- Tests: `scripts/test-hero-workflow.mjs` (22).
### 2026-11-18 — Video Ads hero pass: today's ad set, check before export, Meta placements (branch `feature/hero-video-ads`)
- Status: `[committed on feature/hero-video-ads — not pushed; migration NOT applied]`
- Audit: `project-docs/hero-audit-video-ads.md`.
- **Owner decisions (Suhail, 2026-11-18):** Stat Card and Quote Card removed everywhere (picker, suggestion, Ask AI
  fields, renderer, server checks, rating prompt v1.2.0, learning ranking skips their old exports, tests, CSS);
  unknown/removed styles fall back to Highlight (`VideoAdsBrands.styleOr`). Copyrighted clips may run in Meta paid
  ads: the rights tick is now an optional reminder ("I have the rights to use this footage") and never blocks;
  the source URL and the tick are logged with each export. The empty preview is plain #000 until a clip, photo
  or the animated background is chosen.
- **Make my daily set** (Copy step): one Haiku call (`mode:'copy', set:true`) writes 3 angles in mixed styles;
  `planDailySet` keeps each in a style it can fill. Review grid: live 9:16 / 4:5 / 1:1 thumbnails per angle, the
  free rubric checks, a style picker, Include, Edit (edits save back into the angle). No brief yet: uses today's top
  trend for the brand's sport. AI down: "Use my copy in 3 styles instead". Export: "Today's set / This ad only";
  every angle × size records in **one** real-time pass, named `{brand}_{style}_a{n}_{WxH}_{date}`.
- **Check before you export** (on demand): `preflight()` — background, readiness, fit, small text (55+), safe zone,
  unsubscribe, plus `copyChecks()` (clear free offer, readability, trust, sign-up button) — each with a one-click fix
  (or "Shorten / Calm it with AI"). Optional "Get an AI score" uses the existing `/api/ad-rating` (Haiku vision,
  cached system prompt) with 3 frames; same ad again in the session is free. Fixes go to Ask AI.
- **Meta preview**: Feed / Story / Reels for any size; 9:16 in the feed shows the 4:5 crop, 4:5 / 1:1 in Stories or
  Reels sit on a blurred fill; a note says what to export instead.
- **Per-brand defaults** (localStorage `frameup.videoAds.brandDefaults.v1`): last newsletter, style, sizes, safe zone,
  tint, button, unsubscribe, placement; "Reset" in the toast.
- **AI quality/cost**: `COPY_SYSTEM` rewritten around the rating rubric and marked cacheable (≥1,024 chars); chat uses
  the same static cached system prompt with the ad's context in the first turn; copy responses cached 10 min (skips
  gates); variants ranked by `copyChecks`; grammar moved from gpt-oss (light) to Haiku (main) — "Haiku only".
  Unapproved Us vs Them claims are never suggested first.
- **Claims admin**: `claims` / `save-claims` modes + "Edit claims (admin)" under Us vs Them. Migration (owner runs):
  `supabase/migrations/20261118124800_frameup_video_ad_claims.sql` (read: signed in; write: `is_es_designer_admin()`).
  Before it runs, the file's placeholder claims and the warning stay.
- Tests: new `scripts/test-video-ads-hero.mjs`; updated `test-video-ads.mjs`, `test-video-ads-styles.mjs`,
  `test-ad-learning.mjs`, `test-ad-rating.mjs`. No new env vars. Clip search code untouched (owned by the clips branches).
### 2026-11-18 — Clips: free public clip sources, Reddit and Bluesky (branch feature/clips-public)
- Status: `[committed on feature/clips-public - not pushed]`
- New `netlify/functions/_clip-source-public.js`, which follows the shared clip-source contract. It exports a combined `public`
  source, `sources: [reddit, bluesky]` and `MEDIA_HOSTS`. Its results:
  - X links found in posts come back as `platform: 'x'` candidates for `clipFromPost`.
  - Timestamps are verified, then the throwback, quality and sport-relevance filters run.
  - Duplicates are removed, results are cached for 12 minutes, and requests to each host are spaced out.
  - After a 403 or 429 the host is skipped for a while. Each call costs $0.
- **Measured over 48 h:**
  - Bluesky: NFL 67 MP4s plus 42 X links (20 from @NFL, 4 from team accounts), CFB 8, MLB 2, golf 0.
  - Reddit: unauthenticated `.json` returns 403, so its yield could not be measured.
  - All media hosts send CORS `*`, so clips-library does not need a server stream.
  - Details: `project-docs/clips-public.md`.
- Env vars (all optional):
  - Turn sources off: `CLIPS_PUBLIC`, `CLIPS_REDDIT`, `CLIPS_BLUESKY` and `CLIPS_BLUESKY_SEARCH` (`=off`).
  - Credentials: `REDDIT_CLIENT_ID` and `REDDIT_CLIENT_SECRET`; `BLUESKY_HANDLE` and `BLUESKY_APP_PASSWORD`.
- Tests: `scripts/test-clip-source-public.mjs`. All network calls are mocked.
- Not wired into `video-ads.js`; clips-library owns that integration.
### 2026-11-18 — Video Ads clips: Grok X-search source (branch feature/clips-grok)
- Status: `[committed on feature/clips-grok - not pushed]`
- New `netlify/functions/_clip-source-grok.js` (source interface from the clips contract: `id`, `configured(env)`, `search()` -> `{candidates, cost, diag}`).
  It calls xAI's `x_search` tool (Responses API) on the official team, league and network handles from `video-ads-sources.js`.
  Handles go in batches of 20, `from_date` is set to the last 120 h, and `max_turns: 1`.
- Routes: `XAI_API_KEY` sends it direct to api.x.ai. Otherwise it goes through the Gateway `/v1/responses` with `spacexai/grok-4.20-non-reasoning`.
  The Gateway does not document x_search, and it could not be tested without a key. If the Gateway rejects or ignores the tool, the module falls back to `perplexity/sonar` (x.com, last week).
- Only cited URLs become candidates. Model-written URLs without a citation are dropped (`diag.invented`). `postedAt` is decoded from the status-id snowflake, and the throwback rule is copied from `video-ads.js`.
  Candidates are `platform:'x'` with `mediaUrl:null`, so `clipFromPost` verifies them downstream.
- Cost: every call is logged with `logUsage` under feature `video-ads-find-clips-grok`. `aiSpendGate` runs first, and the per-search budget is `CLIPS_GROK_MAX_USD` (default 0.03).
  x_search bills $0.005 per post fetched, so a call costs about $0.03-0.11. Details are in `project-docs/clips-grok.md`.
- New env: `CLIPS_GROK` (off), `CLIPS_GROK_MODEL`, `CLIPS_GROK_DIRECT_MODEL`, `CLIPS_GROK_MAX_USD`, `CLIPS_GROK_MAX_TURNS`, `CLIPS_GROK_FALLBACK`, `CLIPS_GROK_FALLBACK_MODEL`, and optional `XAI_API_KEY`.
- Tests: `scripts/test-clip-source-grok.mjs` (all mocked). `video-ads.js` and `video-ads-sources.js` are untouched.
### 2026-11-18 — Video Ads: shared clip library, daily prefetch, library-first clip search (branch feature/clips-library)
- Status: `[committed on feature/clips-library - not pushed]`
- **Library**: new `netlify/functions/_clip-library.js` and migration
  `supabase/migrations/20261118121700_frameup_clip_library.sql`.
  - One row per verified clip (X, Bluesky, Reddit, Streamable…).
  - ES users read; the server writes with `SUPABASE_SERVICE_ROLE_KEY`.
  - Before the migration it runs in memory.
- **Daily prefetch**: `/api/clips-prefetch` (`netlify/functions/clips-prefetch.js`, `api/clips-prefetch.js`).
  - Ten daily Vercel crons, `?batch=1..10`, from 10:00 UTC; every team once a day, trending teams first.
  - Free sources first, then AI within `CLIPS_PREFETCH_MAX_USD` (default $0.75 per day).
  - Re-checks links (marking dead ones) and purges posts older than 7 days.
  - `CRON_SECRET` is required. `?diag=1` is for admins only.
- **find-clips / moments-with-clips** (`netlify/functions/video-ads.js`):
  - read the library first, so 9 or more clips means instant and free;
  - otherwise top up from the web search or X API plus `_clip-source-grok.js` / `_clip-source-public.js`
    (loaded defensively);
  - dedupe across platforms, write back, and add labelled never-empty fallbacks;
  - when AI is gated, still answer from the library and the free sources;
  - new free `library` mode.
- **Page** (`video-ads.js` clip panel, `video-ads.html`, `video-ads.css`; cache keys `20261118-clips-library`):
  - 3-column results, 9 at a time with Load more;
  - team filter; Best / Newest / Most popular;
  - platform and source badges, freshness, "No sound";
  - new **Library** tab;
  - library fallbacks instead of "No fresh clips".
- Docs: `project-docs/clips-library.md`. Tests: `scripts/test-clip-library.mjs` (`npm run test:clips`).
- Owner to do:
  - run the migration;
  - make sure `CRON_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` are set in the Enterprise project;
  - optionally set `CLIPS_PREFETCH_MAX_USD`;
  - after the first morning, check `?diag=1`.
### 2026-11-18 — Reels Studio: voice bug fix, four ES styles, human voices, clips first, one-click flow (branch feature/reels-styles)
- Status: `[committed on feature/reels-styles, not pushed]`
- **Voice bug ("no voiceover audio")**: `frameup_ai_usage` had `reels-director` rows and no `reels-voice` rows: the
  voice was only made when someone found "Make the voiceover" in Edit. Now it is made automatically after every
  script (Make my reel, revise, reopen), per-line cached, re-made for edited lines (1.8 s after typing, and always
  before Preview and Export). Failure shows "The voiceover didn't record" + Retry; captions-only export still works.
  The same Web Audio mix feeds preview, WebCodecs/Mediabunny (now `reel-export.js`) and the MediaRecorder fallback.
- **Speech hardening** (`_reel-voice.js`): audio read from `audio` / `audio.base64` / `audio.data` / `data`; mp3 or wav
  sniffed; reply keys logged on failure (never audio or keys). `GET /api/reel-maker?diag=voice` (admins via
  `is_es_designer_admin()`, fails closed) runs one "Test." synthesis and returns ok/model/format/bytes or the error.
- **Voice (Suhail: "much more human, 4 options")**: default model `elevenlabs/eleven-v4` (falls back to Multilingual
  v2, then Flash v2.5, unless `REELS_TTS_MODEL` pins one). Four premade library voices, ids checked on
  api.elevenlabs.io/v1/voices: Brian `nPczCjzI2devNBz1zQrb`, Liam `TX3LPaxmHKxFdv7VOQHJ`, Sarah
  `EXAVITQu4vr4xnSDxMaL`, Bella `hpp4J3VqNfWAUOO0d1Us`. Samples (`mode: voice-sample`, cached both sides). Money and
  multipliers are read naturally ("$32 million", "2 times"); `[excited]` only on Liam's hook line on v4/v3.
- **Styles** (`reel-styles.js`, data): ES Classic, ES Data Explainer, ES Analytics Series, ES Countdown; picker with
  live renderer thumbnails and a code suggestion. The renderer's styled engine draws every beat kind in every style:
  stat hero, bars, versus cards (incl. "?"), dot rank, chips, step tracker, team tiles, role cards, mystery, plus
  eyebrow, ES badge, series tag, a persistent data strip, block captions, cut-out player over the frame. Director
  writes the components (fields validated, numbers sourced); explainer/series run 90–120 s (24 beats).
- **Visuals**: clip-first (planner targets 80% of the time: `F.planVisualMix`), official X clips via Video Ads
  `find-clips`, downloaded by the browser (`no-referrer`); then ES photos (query → team → league), team graphic,
  AI scene still (`mode: scene`, name-free prompts), AI b-roll (`_reel-media.js`, Veo 3.1 Lite async job, off unless
  `REELS_AI_CLIPS=gateway`, max 2), then the designed background. Empty = plain black (owner call). X clips are
  cleared for Meta paid ads (owner call): no paid block, source links kept in the rights table.
- **Flow**: Story → Review → Export, "Make my reel" (script → voice → clips → build, with progress), beat strip under the
  preview, one beat at a time with Swap clip / Use photo / Team graphic / AI / Upload, settings in folds, status line.
- New files: `reel-styles.js`, `reel-export.js`, `reel-flow.js`, `netlify/functions/_reel-media.js`; tests
  `test-reel-styles`, `test-reel-media`, `test-reel-export-flow` (+ updates to the five existing reel tests).
- Env (optional): `REELS_AI_CLIPS`, `REELS_AI_CLIPS_MAX`, `REELS_AI_CLIP_MODEL`. No migration.
- Owner to do after deploy: open `/api/reel-maker?diag=voice` signed in as an admin.
### 2026-11-18 — Generate: the creative director first, ES guidelines, Bring it on-brand (branch feature/generate-director)
- Status: `[committed on feature/generate-director - not pushed]`
- **Director first.** Generate now asks the director for 2-4 named directions (`POST /api/es-generate {mode:'direct'}`):
  name, angle, hook, template, why it works, past ES posts that inspired it (corpus ids P1..Pn, validated) and a
  confidence score (model's, tempered by verified facts). The page lets editors pick one or several, edit an
  angle/hook/headline inline, More / Less like this, Make selected / all, or Skip · Auto (the old one-step path,
  also used whenever the director fails). Picked directions go back as `directions: [...]`, are re-checked in
  code (template fit, real facts) and written without a second director call (one direction = 2 takes).
  Results are grouped by direction; each card shows its direction name and angle.
- **Steering:** tone (Hype / Analytical / Emotional / Witty) and audience (Casual fan / Die-hard) chips, saved
  per browser; `steer` now also accepts `{hook, tone, audience, more, less}` (the old string still works).
- **Director's note per design:** what works + one fix (from the art-director review, now also returning
  `strong`, the brand checks and the diversity guard). "Apply fix" calls `mode:'rewrite', instruction:'fix'`
  (or opens the photo picker). Rewrites keep the direction's angle.
- **Memory:** new migration `supabase/migrations/20261118121500_frameup_generate_direction_events.sql` (RLS: own
  insert/read, admins read all; `frameup_generate_direction_signals()` security definer, no user ids) and
  `/api/generate-direction-events`. The page logs directions shown/chosen/edited/skipped, more/less, fix
  applied, opened, exported. Signals feed the director and the past-posts ranking (rated and exported posts,
  and posts from runs the team exported, rank higher). Exports now carry runId/angle/hook/aiText
  (`frameup-spec.js`, `index.html` cache key bumped).
- **Model:** Sonnet stays the default. `GENERATE_DIRECTOR_MODEL=auto` = Haiku first, one Sonnet call when Haiku
  fails or fewer than 2 concepts validate (source `sonnet-escalated`). Costs log under `generate-director`.
- **ES guidelines (Suhail's follow-up):** `es-guidelines.js` (UMD) is a machine-readable spec extracted from
  `social-media-guide-01..11`, `brand-logo-guide-01..11`, `video-brand-guide-01..05`, the guideline pages and
  `frameup-rules.js`; every rule cites its image; `UNCLEAR` lists what needs Suhail. The director and writer
  plan inside it; every design passes a Guideline check (hard gate after `_lint-spec.js`) and shows
  "On-brand" or the fixes it made.
- **Bring it on-brand:** composer button + panel: drop / paste / choose up to 6 slides (downscaled in the
  browser), optional note. `mode:'onbrand'`: one vision read (main tier, feature `generate-onbrand`) critiques
  against the rule ids (validated), maps each slide to an ES template (`mapSlides`: viewership numbers become
  a Cover hook, real stat labels become Player Stats, lists become rankings, quotes become Quote), and remakes
  them from the image's own words and numbers. Carousel export as one multi-slide file is not built (each
  slide is its own ES design).
- Tests: `scripts/test-generate-director-mode.mjs`, `scripts/test-es-guidelines.mjs` (added to `test:generate`).
- Owner to do: run the migration; optionally set `GENERATE_DIRECTOR_MODEL=auto` (vercel.json already has
  `api/generate-direction-events.js`). Confirm the UNCLEAR guideline items in `es-guidelines.js`.
### 2026-11-18 — Impact loop: "Posted it? Paste the link", UTM tags, results import, admin Impact view
- Status: `[committed on feature/impact-posted-links, not pushed]`
- Brief: items 2 and 10 plus quick wins 3 and 5 of `project-docs/frameup-opportunities-research.md`.
- **Posted links** (`frameup-posted.js` + `.css`): after every export (editor, Generate download, Video Ads,
  Reels) a quiet floating card asks "Posted it? Paste the link". The platform is detected from the URL
  (Instagram, X, Facebook, Threads, YouTube, Beehiiv issue, Meta ad id or Ads Library / Ads Manager link).
  The same form sits in the Gallery viewer and the Dashboard export drawer; Gallery cards show
  "Posted · Instagram". Video Ads also shows the Meta ad name per size
  (`{brand}_{style}_{angle}_{WxH}_{yyyymmdd}`) with Copy buttons. Tools without a task row give the
  export a reference id (`gen-…`, `vad-…`, `reel-…`) so links, events and results all join on `task_id`.
- **UTM**: "Copy link" in the editor and newsletter widget "Copy HTML" add utm_source/medium/campaign
  (campaign = brand + design id) when a toggle is on (off by default, remembered per browser; the toggle
  appears in the card after a copy and re-copies). The hosted image path is never changed; in widget HTML
  only `<a href>` links are tagged, never `img src`.
- **Events**: `design_started` (first real interaction after open / after the last export),
  `export_done` (with `elapsed_ms`), `generate_run`, `posted_link_added` go to a new `frameup_events`
  table, not `es_designer_activity`, so the dashboard feed stays readable.
- **Dashboard → Impact** (`frameup-impact-view.js` + `frameup-impact.css`, new sidebar tab): exports this
  week (north-star proxy), active users, median time to export, posted rate, Generate run → export,
  AI cost per export (and per AI-made export), requests on time, imported results; exports per week
  (12-week bar chart), exports per creator, template leaderboard (exports, creators, posted %, clicks,
  impressions/opens), CSV import (Meta Ads / Beehiiv: auto-detect, column mapping, match preview,
  upsert), recently posted links.
- **Stats API groundwork**: `/api/impact-stats` (admin only) reports whether `BEEHIIV_API_KEY` /
  `META_ACCESS_TOKEN` are set; the pull itself returns 501 until built. Documented in `.env.example`.
- **Migration (owner runs it)**: `supabase/migrations/20261118124600_frameup_post_links.sql` —
  `frameup_post_links` (own insert/read/delete, admin read all), `list_frameup_post_status(ids)` for the
  Gallery, `frameup_post_results` (admin only, unique per source/row/period), `frameup_events` (own
  insert, admin read). Before it is applied: links are kept on the device and saved later, events are
  skipped, the Impact view shows a note and uses tasks, requests and AI usage.
- Logic is pure and tested: `frameup-impact.js`, `scripts/test-impact.mjs` (`npm run test:impact`).
- Verified locally with a stubbed sign-in and Supabase client (light/dark, 1280 and 375).
### 2026-11-18 — Design Requests become a tracked workflow, with Slack threads (branch `feature/requests-slack`)
- Status: `[committed on feature/requests-slack, not pushed; migration NOT applied]`
- Brief: item 7 of `project-docs/frameup-opportunities-research.md`.
- **Lifecycle** (`request-lifecycle.js`, shared by browser, functions and tests): New → (Assigned) → In progress → In review → Done, plus **Declined**. Designers claim unassigned work, hand back their own, and move their own one step at a time; admins do anything; requesters comment and can withdraw before work starts.
- **Migration** `supabase/migrations/20261118120000_request_workflow.sql` (idempotent, Undo in header): `Declined` status + `status_changed_at`; `frameup_request_designers` (admin-managed); designers read all design requests (one SELECT policy, extended); `frameup_request_events` (history + comments, written by a trigger on every status/assignee/due/priority change); `frameup_request_deliveries`; RPCs `frameup_request_update / _comment / _attach / _detach / _set_slack_thread / _claim_notifications`, `frameup_my_open_request_count`. Everything degrades before it runs (read-only list + notice).
- **My requests** page (`requests.html/.css/.js`, data in `design-requests.js`): Mine / My queue / All / Designers views, Open/Overdue/Done/Declined filters, search, progress steps, facts, manage panel, brief, delivered designs (attach a FrameUp export or link; In progress auto-moves to In review), activity + comments. NAV "My requests" under Work with an open-count badge (`app-shell.js`).
- **Slack** (`netlify/functions/_slack.js`): bot mode (`SLACK_BOT_TOKEN` + `SLACK_DESIGN_REQUEST_CHANNEL`) posts with chat.postMessage and stores the ts in task metadata, so updates/comments reply in-thread; webhook mode (existing `SLACK_DESIGN_REQUEST_WEBHOOK_URL`) posts standalone updates. `/api/design-request-update` runs changes as the user and posts DB-claimed events. `/api/slack-command` (`/frameup request|status|help`) verifies `SLACK_SIGNING_SECRET`, refuses without it; filing directly needs bot + `SUPABASE_SERVICE_ROLE_KEY`, otherwise replies with a pre-filled form link. Owner steps: `project-docs/slack-app-setup.md`.
- **Request form**: clearer labels/help, email locked to the sign-in, collision-safe IDs (`DR-YYYYMMDD-XXXX`; the old per-browser counter could collide across people), success screen with "Track this request", Slack-link prefill (`?brief=&priority=&due=`). No file upload exists, so references stay links.
- **Dashboard**: status filter (incl. Open/Declined), Declined column only when needed, "History and comments" link in the task drawer, Declined no longer counted as open, edits ask the server to post to the Slack thread.
- Tests: `scripts/test-request-workflow.mjs` (33 checks, fetch mocked; no real Slack).

### 2026-11-18 — Reliability: cloud drafts, error reports, /api/health, shell-first loading (branch `feature/reliability-drafts`)
- Status: `[committed on feature/reliability-drafts — not pushed, not merged]`
- Brief: research "Trust and truth" item 1 (§4.1) + launch-readiness P1 #1 (blank main area for 1–4 s).
- **Cloud drafts** (`frameup-cloud-drafts.js`, new; hooks in `frameup-autosave.js` / `frameup-designs.js`; one script line in `index.html`):
  - each confirmed local autosave fires `frameup:autosaved`;
  - the web-photo-only snapshot is upserted to `frameup_drafts` (key `editor`) about 20 s later, and on tab hide, close or reconnect;
  - exports sync too (`design:<id>`);
  - **conflicts:** last write wins, but a newer save from another device asks first ("A newer version is on another device": Keep this one / Open the newer one); an empty editor just opens the newer draft;
  - **safety:** local stays the source of truth; offline and signed-out saves wait; >400 KB is skipped; a missing table switches the feature off for the page load;
  - "Your drafts" section added to the Recent designs dialog.
- **Error reports** (`frameup-errors.js`, new, first script on every signed-in page):
  - catches `window.onerror`, `unhandledrejection`, script/CSS load failures, and `/api/*` fetches that return 5xx/404 or get no response;
  - scrubbed (emails, tokens, keys, passwords, query strings), deduped, max 5/min and 20/page, batched;
  - goes to `POST /api/client-errors` (new; auth required, 401/413, per-user backstop, writes `frameup_client_errors` with the user's token, optional Sentry forward when `SENTRY_DSN` is set, hashed user id);
  - Dashboard → Overview → **Errors** panel: last 7 days, grouped, stack on click.
- **Uptime:** `GET /api/health` (new; no auth, no secrets) checks Supabase `/auth/v1/health` plus the AI gateway configured flag. Optional Slack alert on state change, only for callers with `CRON_SECRET`, when `SLACK_OPS_WEBHOOK_URL` is set. Setup steps are in `project-docs/uptime-and-errors.md`.
- **Blank-page delay:**
  - **Cause:** `ESAuth.requireAuth` hides the whole `<html>` until the Supabase SDK downloads and the session check finishes.
  - **Fix on Generate, Video Ads and Gallery:** new `frameup-shell-first.js` shows the shell and a skeleton at once and keeps `#main`, the account name and AI usage hidden (and unclickable) until `es:auth-ready`. Auth itself is unchanged; the auth script isn't edited.
  - **Fix on Dashboard:** skeletons and "—" KPIs paint before the auth/admin checks; it used to show "0"s and empty cards.
  - **Measured** (local, SDK held back 1.5 s): shell visible at 1.5–3.0 s before, 26–46 ms after; content appears at auth-ready (~1.5 s), as before.
- Also: P1 #3, the Reels phone Export now mirrors the desktop button's disabled state.
- Migrations (owner runs): `20261118120000_frameup_drafts.sql`, `20261118120100_frameup_client_errors.sql`.
- New env vars (all optional): `SENTRY_DSN`, `CRON_SECRET`, `SLACK_OPS_WEBHOOK_URL`.
- Tests: `scripts/test-cloud-drafts.mjs`, `test-client-errors.mjs`, `test-health.mjs`, `test-reliability-wiring.mjs`.
### 2026-11-17 — Video Ads: four no-footage styles, motion, safe zones, test sets (branch `feature/video-ad-styles`)
- Status: `[committed on feature/video-ad-styles — not pushed; coordinator merges after Suhail approves]`
- Brief: Phase 1 of `project-docs/video-ad-styles-research.md`.
- **Motion base** (`video-ads-render.js`): ops may carry `anim` (fade / rise / scale / pop / wipe, with optional exit);
  `drawOps` / `drawFrame` take the ad clock `{ t, duration }`. Times scale so every entrance ends by 40% of the ad;
  the CTA then holds to the last frame. No clock (or no `anim`) draws exactly as before. The preview honours
  reduced motion and shows the finished frame while you edit; play / scrub shows the timeline. Exports always run it.
- **Four styles**, each with a spec per size, always inside Meta's Reels safe zone (9:16 copy band y 270–1250, CTA
  clear of the action rail): Stat Card, Today's 3, Us vs Them, Quote Card. They work on the animated background,
  a photo or a clip. Shared rules live in the new `video-ads-styles.js` (browser + server).
- **Facts**: stats must be a number from the brief (or typed by the editor); quotes verbatim with a named speaker;
  Today's 3 headlines must restate real stories; Us vs Them "us" lines only from `verifiedClaims` per brand.
  **The claims in `video-ads-brands.js` are placeholders (`claimsApproved: false`, TODO) — Suhail must approve them.**
- **Copy server** (`netlify/functions/video-ads.js`): per-style fields, checks and code repairs; a style asked for
  without its facts skips before any AI call; every reply carries a `suggestion`; new `suggest-style` mode (no model).
- **Suggestion**: "Suggested: Stat Card — your brief has a number (412)". Rules first; the brand's export ranking
  (`_ad-learning.js` `styleRankingFor`: export share × edit distance) and the AI's pick only break near-ties (≤ 0.09).
- **Export 3 styles**: the chosen copy in 2–3 styles × sizes, one pass; files named
  `{brand}_{style}_{angle}_{WxH}_{yyyymmdd}.mp4` (all exports use this now). One `export` event per style with
  `style`, `angle`, `gridId`, file names.
- **Safe zones**: "Safe zone" toolbar overlay; classic styles get `safeZone: 'meta' | 'classic'` (default meta);
  "Unsubscribe anytime" ≥ 32px (34px in the new styles).
- **Rating** (`_ad-rating.js`): PROMPT_VERSION v1.1.0 — knows the styles, backgrounds and timed reveals; never
  penalises a missing clip. Rubric, weights and RUBRIC_VERSION unchanged.
- Tests: new `scripts/test-video-ads-styles.mjs`; additions to `test-video-ads.mjs`, `test-video-ads-render.mjs`,
  `test-ad-learning.mjs`, `test-ad-rating.mjs`. No migration, no new env vars.
- Not done: `style_selected` / `grid_created` events (the events table's type check would reject them; needs a
  migration), What's new / tour copy (shared files across pages).
### 2026-11-18 — AI guardrails: team cap, alerts, kill switches, measurable usage (branch `feature/ai-guardrails`)
- Status: `[committed on feature/ai-guardrails, not pushed; the coordinator merges]`
- **Full write-up:** `project-docs/ai-strategy-and-costs.md` → "What shipped", including a table of every AI env var.
- **Limits:** none lowered. The per-person cap stays $20/week (a testing value; `AI_USER_WEEKLY_LIMIT_USD` raises it).
- **Server:**
  - `_ai-gateway.js`:
    - `aiSpendGate()` checks the kill switch, then the person's weekly cap, then the team cap (`AI_TEAM_WEEKLY_LIMIT_USD`, off when unset).
    - It fails open with a JSON warning event, or fails closed with `AI_FAIL_CLOSED=1`.
    - `AI_DISABLE` kill switches and `AI_ECONOMY=1` (Sonnet tier → Haiku).
    - `logUsage` now writes cache tokens, task and run id (and retries without them before the migration).
    - `PRICES` fixed: Sonnet 5.5 cache read $0.10; Haiku's long-context rate is now priced.
    - The cache hint is skipped for tiny prompts, and a rejected hint logs a warning.
  - **Handlers:** `es-generate.js`, `es-generate-image.js`, `trend-design.js`, `video-ads.js`, `ad-rating.js` and `es-video-intelligence.js` all use the gate.
  - **Generate writer:** one cached prefix for every format choice, with the picked formats after the break. Run `npm run eval:generate` with picked formats before relying on it.
  - **Video Ads copy:** no longer marked cacheable (under 512 tokens).
  - **Reels:** OpenAI transcription logs usage.
  - **New files:**
    - `_ai-alerts.js`: Slack alerts at 50/80/100% of the team cap and 80% of a person's cap, once per week each;
    - `ai-budget-watch.js`: the daily cron, protected by `CRON_SECRET`;
    - `ai-status.js`: caps and switches for the UI;
    - `api/` adapters for both functions;
    - `vercel.json`: two `functions` entries and one daily `crons` entry, `0 13 * * *`.
- **UI:**
  - **Dashboard:** the AI panel is now "AI spend · this week": team vs cap, cost per export, cache hit rate, Sonnet share, top features and top people (`ai-usage-summary.js`, `dashboard-data.js`, `dashboard-ui-system.css`).
  - **Polite "switched off" and limit states** in Generate, Trends, Video Ads and Reels.
  - **Cache keys** bumped to `20261118-ai-guardrails`.
- **Migration (owner runs it):** `supabase/migrations/20261118120000_ai_guardrails.sql` adds:
  - the nullable usage columns;
  - `frameup_team_ai_spend` (aggregate only);
  - `frameup_ai_budget_summary` and `frameup_ai_alert_claim` (service_role only);
  - the `frameup_ai_alerts` table.
  It ends with an "Undo:" block.
- **New env vars:** `AI_TEAM_WEEKLY_LIMIT_USD`, `AI_FAIL_CLOSED`, `AI_DISABLE`, `AI_ECONOMY`, `SLACK_AI_ALERTS_WEBHOOK_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET`. Set them in the Enterprise Vercel project.
- **Tests:** new `scripts/test-ai-guardrails.mjs` (all network mocked; no Slack message sent). The full suite shows only the 7 known baseline failures.
- **Follow-up (same branch): every AI call on the Gateway key.**
  - **Reels captions:** they can transcribe through the Gateway: `POST /v4/ai/transcription-model`, default `elevenlabs/scribe-v2` at $0.0037/min, with word timings.
    - The order is Groq → Gateway → OpenAI, and `REELS_TRANSCRIBE` moves one provider first.
    - The billed steps are gated and logged.
  - **Backup without Groq:** the Generate writer and Trends fall back to `AI_BACKUP_MODEL` (`openai/gpt-oss-120b`) on the Gateway.
  - **Admin diagnostics:** `GET /api/ai-status?diag=1` lists each job's provider, model and whether its key is present (booleans only).
  - **New env vars:** `AI_BACKUP_MODEL`, `AI_TRANSCRIPTION_MODEL`, `REELS_TRANSCRIBE`.
  - **Docs:** `.env.example` and the strategy doc are updated.
- **Browser:** the Dashboard AI panel was checked through a temporary local harness (stubbed `ESAuth` / `ESDashboardData`, since deleted) at 1280 and 375, light and dark. It covered no-cap, economy, empty and no-settings states, with no horizontal scroll and no console errors.
### 2026-11-18 — Editor quick wins: smaller link images, Remove background, size packs, P1 fixes, faster editor links
- Status: `[committed on feature/editor-quick-wins - not pushed, not merged]`
- Branch/worktree: `feature/editor-quick-wins` in `ds-branches/editor-quick-wins` (from origin/main 150ab31).
- **Smaller newsletter link images (egress).** `copyImageLink()` now encodes JPEG link uploads at 0.85
  (downloads stay 0.94) and caps newsletter link images at 1200 px wide (2x a 600 px email column; only
  the 2x export option is affected). Measured on the newsletter templates in the browser: Feature Image
  146→98 KB (−33%), Video FI 111→73 KB (−35%), Tag FI 106→68 KB (−36%). Side-by-side checks showed no
  visible difference at 100%. Helpers: `linkImagePlan()`, `resizeCanvasForLink()` (index.html).
- **Remove background** (`frameup-cutout.js`, `netlify/functions/remove-bg.js`, `api/remove-bg.js`): a
  "Remove background" action on each photo in the Photos panel. **Changed per Suhail ("use a chatgpt cheap
  model"):** default provider is OpenAI `gpt-image-1-mini` (cheapest GPT Image model; `REMOVE_BG_MODEL`
  overrides) via `/v1/images/edits` with `background: transparent`, `quality: low`, WebP output (keeps
  alpha, stays under Vercel's 4.5 MB response cap), called **directly with the existing `OPENAI_API_KEY`**
  (same key as Reels transcription), so no new key. `REMOVE_BG_PROVIDER=gateway` (opt-in: the Gateway's
  OpenAI image-edit route isn't documented for transparency) and `=bria` (`BRIA_API_KEY`) remain options.
  **Likeness rule:** the model's picture is never shown. The editor pads the photo to the model's size
  (1024², 1024×1536 or 1536×1024), takes only the returned alpha, maps it back to the photo, softens the
  edge and applies it to the ORIGINAL pixels at up to 2048 px. A mask is rejected (falls back to the free
  plain-backdrop tool, or "Couldn't cut this one out cleanly") when it is near-empty/near-full, spills into
  the padding (moved/rescaled), or the model's pixels under it disagree with the photo (mean diff > 48 or
  > 20% of pixels clearly different = redrawn/shifted). Cost is computed from the response's token usage
  ($2 text / $2.5 image in / $8 out per 1M for gpt-image-1-mini; about $0.005 per image at low) and logged
  via `logUsage` as `remove-bg` with model `openai/gpt-image-1-mini`. Signed-in only, 6 MB cap, per-person
  hourly cap + shared hourly/weekly AI caps. Not set up → dialog naming the env var. Free in-browser
  plain-backdrop flood fill kept. Per-photo session cache and Undo kept. **Not tried against the real
  OpenAI API** (no real calls from this session); the mask pipeline was checked in the browser with a
  stand-in model response.
  **Gateway follow-up:** `REMOVE_BG_PROVIDER=gateway` now uses the Gateway's documented JSON form of
  `POST https://ai-gateway.vercel.sh/v1/images/edits` (`model: openai/gpt-image-1-mini`, `images:
  [{ image_url: <data URL> }]`, plus `background/output_format/quality/size` top-level and in
  `providerOptions.openai`). Default stays `openai` (direct) because the Gateway docs show edits only with
  `openai/gpt-image-2` and never mention transparent output passthrough; switch with one env var after a
  real call on a preview. New admin check: `GET /api/remove-bg?diag=1` (dashboard admins via
  `is_es_designer_admin()`, or `REMOVE_BG_DIAG_EMAILS`) returns provider, model, endpoint and key presence
  as booleans.
- **Size packs** (`frameup-size-pack.js`, `frameup-zip.js`, `frameup-quick-wins.css`): Export settings →
  "Size pack" (and ⌘K "Export size pack") in the Social Media workspace: feed 1080×1350, square 1080×1080,
  story 1080×1920, X 1600×900, YouTube 1280×720, preview grid, tick sizes, one ZIP (tiny stored-ZIP writer,
  no CDN). Cover Image is re-laid out at every size (story/YouTube use the Reels/YouTube workspaces' own
  fade and text anchor). Every other template was checked at each size and does NOT re-lay out cleanly
  (fixed-coordinate cards overlap the wordmark), so they are shown whole on a blurred backdrop ("Fitted"),
  with a centred crop only when ≤6% would be lost. Each preview is labelled Original / Re-laid out /
  Cropped / Fitted.
- **Launch-readiness P1s:** the ES Image Pool inputs already had `aria-label` (no change); added a visually
  hidden `h1#studio-route-heading` kept in sync with the workspace name; Reels phone Export now mirrors the
  desktop button's `disabled` (MutationObserver) and starts disabled.
- **Performance:** tour scripts (4 files, ~78 KB) are `defer`; Home's second banner and four workspace
  cards are `loading="lazy"`, and opening an editor link (`#instagram|#youtube|#newsletter`) keeps Home out
  of the first layout until the router runs, so those images are never fetched there: same-origin images
  on an editor deep link went 588 KB → 106 KB. Local (cached, localhost) parse/DCL timings were within
  noise before and after (~60–80 ms).
- Tests: `scripts/test-remove-bg.mjs`, `test-size-pack.mjs` (ZIP bytes + `unzip -t`), `test-cutout.mjs`,
  `test-editor-quick-wins.mjs`. Full suite: only the 7 known baseline failures.
- Env: reuses `OPENAI_API_KEY`. New optional: `REMOVE_BG_PROVIDER`, `REMOVE_BG_MODEL`, `REMOVE_BG_QUALITY`,
  `REMOVE_BG_HOURLY_LIMIT`, and for Bria only `BRIA_API_KEY`, `BRIA_REMOVE_BG_URL`, `REMOVE_BG_COST_USD`. No migrations.
### 2026-11-18 — Reels Studio MVP (reel-maker.html), branch feature/reels-studio
- Status: `[on branch feature/reels-studio, NOT committed (git commit blocked by the permission system twice); not pushed]`
- Built from `project-docs/ai-reels-research.md` (MVP, §1.3 craft norms, §3 legal path, §5 lint, §6 architecture).
- New page `reel-maker.html` / `reel-maker.js` / `reel-maker.css`: Topic (trend from the last 48 h or a brief; format cards with a router "fits" dot; sport; Standard/Economy script tier; capped fact check; cost estimate) → Edit (beats: on-screen text, voiceover, stat / rank / quote fields, highlight word, ES-pool photo per beat, reorder/delete/add; Revise chips; voice and caption style; music upload or library + licence; sources; quality checks) → Export (organic/paid target, rights table, lint gate, real cost, MP4). Live 9:16 preview with transport, mute, safe-zone overlay, Space to play.
- Shared pure modules (UMD, Node-tested): `reel-formats.js` (formats, router, number provenance, pacing, cost estimate, grounded no-AI draft), `reel-render.js` (timeline/EDL builder, frame timing, layout, drawing; reuses `video-ads-render.js` videoRect / tintLayers / drawGenerated), `reel-lint.js` (rules; `netlify/functions/_reel-lint.js` wraps it for the server).
- Server: `netlify/functions/reel-maker.js` + `api/reel-maker.js` (modes config, trends, plan, revise, voice, projects, project-save, project-load, event), `_reel-director.js` (Haiku, Sonnet only when weak; validates every beat; drafts when AI is off or over a cap), `_reel-voice.js` (ElevenLabs or Gateway TTS, env-gated, never-clone check, one beat per response). `vercel.json`: `api/reel-maker.js` at 60 s.
- Export: WebCodecs + Mediabunny 1.62.1 (jsDelivr; frame-exact, about 5 s for a 28 s reel in Chrome), else the Video Ads MediaRecorder path in real time.
- Migration (owner runs it): `supabase/migrations/20261118120000_frameup_reel_projects.sql` (projects + events, RLS own rows, admins read all). Until then projects autosave in the browser only.
- Voice (follow-up, same day): ALL voice goes through the Vercel AI Gateway by default, so no ElevenLabs account is needed.
  - Speech: `POST https://ai-gateway.vercel.sh/v4/ai/speech-model` (headers `ai-gateway-protocol-version: 0.0.1`, `ai-speech-model-specification-version: 4`, `ai-model-id`; body `{ text, voice, outputFormat, providerOptions }` → `{ audio: base64 }`), docs https://vercel.com/docs/ai-gateway/modalities/text-to-speech. Default model `elevenlabs/eleven-flash-v2.5`, default voice ElevenLabs "Roger" (`CwhRBWXzGAHq8TQ4Fs17`, public library voice).
  - Caption timing: the speech reply has no word timings, so each clip is transcribed once with `elevenlabs/scribe-v2` via `POST /v4/ai/transcription-model` (body `{ audio, mediaType }`, words in `providerMetadata.elevenlabs.words`), docs https://vercel.com/docs/ai-gateway/modalities/speech-to-text. The script's words keep their spelling and take Scribe's times. Cached by text hash.
  - Cost for a 30 s reel (about 450 characters): voice $0.018 + alignment $0.0018 ≈ $0.02 (Gateway list prices from /v1/models, 2026-11-17). Logged as `reels-voice` and `reels-voice-align`.
  - Music bed (optional, `REELS_MUSIC=gateway`): `elevenlabs/music-v2.5`, $0.0025/s, logged as `reels-music`. ElevenLabs Music Terms (updated 2026-10-09) allow online commercial use on paid plans (not film/TV/radio) but don't name paid ads, and the plan behind Vercel's keys is unconfirmed → recorded as organic only, so paid exports with it are blocked by the lint.
  - Direct ElevenLabs only behind `REELS_TTS=elevenlabs`.
- Env (all optional): `REELS_TTS` (unset = Gateway | off | elevenlabs), `REELS_TTS_MODEL`, `REELS_TTS_VOICE`, `REELS_ALIGN_MODEL`, `REELS_MUSIC`, and for the fallback `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID`. All listed in `.env.example`.
- `reels-music.json` is empty on purpose (TODO for the owner: licensed tracks only).
- Shared files touched: `app-shell.js` (NAV item + usage label), `tours/tours.js`, `tours/tour-launcher.js`, `tours/updates.json`, `vercel.json`, and the `?v=` keys of app-shell / tours on every app-shell page (13 pages incl. `index.html`, a three-line change each).
- Tests: `scripts/test-reel-render.mjs`, `test-reel-lint.mjs`, `test-reel-director.mjs`, `test-reel-voice.mjs`, `test-reel-maker-api.mjs`; the full suite shows only the 7 baseline failures.
### 2026-11-18 — Two stat templates (Player Stat Line, Team Record / Score) and the FrameUp logo library
- Status: `[local, uncommitted - branch feature/social-templates-logos]`
- **Social templates** (index.html Social Media): `player-stat-line` and `team-record` (4:5), built from
  Suhail's reference designs. Data models in `social-stat-templates.js` (UMD); draw functions
  `drawPlayerStatLinePost` / `drawTeamRecordPost`; fields `#player-stat-line-fields` / `#team-record-fields`;
  thumbnails in `assets/template-thumbs/`; picker group "Stats" (frameup-templates.js); tagged New in
  `tours/updates.json`. State fields documented for the sports-calendar branch in
  `project-docs/templates-player-stat-line.md`. Not added to Generate (steps documented there).
- **Logo library**: `logo-library-data.js` (generated by `scripts/build-logo-library.py` from ESPN's public
  team API) + `logo-library.js` (`window.FrameUpLogos`: search, aliases, league chips, team colours) +
  `logo-picker.js/.css` (`window.FrameUpLogoPicker`: modal dialog, recents, favourites, light/dark preview,
  per-user uploads in IndexedDB). 803 entries; 477 logos vendored as 256px WebP in `assets/logos/` (5.4 MB);
  college basketball outside FBS uses ESPN CDN URLs (they send `Access-Control-Allow-Origin: *`, loaded with
  crossOrigin so exports stay untainted). F1 constructors, ATP and WTA are drawn name badges
  (`scripts/build-logo-marks.py`), labelled as such.
- **Wired into**: Player Stat Line, Team Record, Rankings Table and Ranked List row logos ("Choose/Change"
  opens the library; upload lives in the same dialog), Newsletter infographic logo layers (tour logos,
  badges), and Generate's Rankings/Ranked List rows (a row's `team` gets its library logo in frameup-spec.js).
  Listicle data validators accept library sources.
- Tests: `scripts/test-logo-library.mjs`, `scripts/test-stat-templates.mjs` (new);
  `test-listicle-type2-ui.mjs` regex now allows a `?v=` cache key.

### 2026-09-10 — Fix a regression from this same day's earlier fixes: concurrent profile upsert race
- Status: `[pushed - see rollback point below]`
- Files touched: `dashboard-data.js`. No database changes this time.
- Context: right after confirming the "30MB embedded images" fix (previous entry) deployed, Suhail reported
  the dashboard's People panel now showing **"Profile sync timed out. People sync timed out. Task sync
  timed out. Activity sync timed out."** — all four, worse than the single "Task sync timed out" before.
  Went back into Supabase rather than assuming: the project's own health page showed 99.8% success / 4,276
  requests over the last hour (healthy, not overloaded), but `Logs → Postgres Logs` showed a *new* error
  type that didn't exist before today's earlier RLS fix: repeated
  `ERROR: new row violates row-level security policy for table "es_designer_profiles"`, four of them
  within about one second (16:27:28–29), with the exact failing statement captured — an
  `INSERT ... ON CONFLICT ("email") DO UPDATE` against `es_designer_profiles`, i.e.
  `upsertSupabaseProfileAndPresence()`.
- **Root cause — a bug introduced by this same day's own earlier changes, not the RLS/database fix**:
  `upsertSupabaseProfileAndPresence()` and `flushPendingCloudWrites()` are each called from *two* separate
  places: the presence-heartbeat path (`recordPresenceHeartbeat()`, which fires immediately on
  `es:auth-ready`) and inside `refreshCloudDashboardData()`. Both of those fire at boot. Two changes made
  earlier today made this collide in practice for the first time:
  1. The "part 1" load-time fix removed the artificial 500ms `setTimeout` in `boot()` before the first
     `refreshCloudDashboardData()` call, which had been (accidentally) giving the heartbeat's upsert just
     enough of a head start to usually finish first.
  2. That same fix made `refreshCloudDashboardData()`'s internal operations run concurrently
     (`Promise.allSettled`) instead of sequentially.
  Combined, at every dashboard boot two concurrent `INSERT ... ON CONFLICT DO UPDATE` statements now hit
  the *exact same row* within milliseconds of each other. One of the two loses the race and Postgres
  reports it as an RLS violation rather than a lock wait — a real, reproducible client-side concurrency bug,
  not a flaw in the RLS policies themselves (the policies were not touched this entry).
- **Fix**: added the same in-flight de-duplication pattern the file already uses for
  `refreshCloudDashboardData()` itself (`cloudRefreshInFlight`) to these two functions specifically:
  - `upsertSupabaseProfileAndPresence()`: renamed the real implementation to
    `runUpsertSupabaseProfileAndPresence()`; the public-facing function now checks a new
    `presenceUpsertInFlight` promise and returns/awaits the existing in-flight call instead of starting a
    second one, only clearing the flag in a `finally`.
  - `flushPendingCloudWrites()`: identical treatment with `runFlushPendingCloudWrites()` /
    `pendingFlushInFlight`, since it has the exact same dual-call-site shape and could race the same way
    on task/activity upserts.
  - Neither function's actual logic changed — this is purely "don't run two of these at once from the
    same tab," which cannot make anything slower for the normal (non-overlapping) case and only skips
    genuinely redundant concurrent work.
- Verification note: reviewed both wrapped functions line-by-line (brace balance, that the original
  function bodies are unchanged apart from the rename), zero console errors on local preview reload. Have
  **not** watched this specific race stop occurring live — that requires reloading the real dashboard
  again and checking Postgres logs afterward for a recurrence, same limitation as every entry today.
- **Rollback point: `a1638cd`** — HEAD before this commit.

### 2026-09-10 — Fix dashboard load time, part 2 (real root cause): 30MB of embedded base64 images
- Status: `[pushed - see rollback point below]`
- Files touched: `dashboard-data.js`, `dashboard.html`.
- Context: the RLS fix immediately above this entry (same day) was real and Performance-Advisor-verified,
  but Suhail reported the *exact same* "Task sync timed out" error minutes later, understandably
  frustrated ("i dont understand what is so difficult here"). Went back into Supabase to find the actual
  live, current-moment cause rather than assuming the previous fix was sufficient.
- **What was actually happening, checked live**: the project's own overview page showed **91.1% success
  rate** (not slowness — real failures) over the last 60 minutes. `Logs → Postgres Logs` showed repeated,
  ongoing `ERROR: canceling statement due to statement timeout` entries, with the *exact* failing query
  captured in full: a plain PostgREST-generated `SELECT * FROM es_designer_tasks ORDER BY updated_at DESC
  LIMIT/OFFSET` — i.e. exactly `fetchSupabaseTasks()`. `Database → Tables` showed why:
  **`es_designer_tasks` has 58 rows but is 30 MB** (compare `es_designer_profiles`: 31 rows, 80 KB). ~500KB
  average per row. Traced it to `metadata.previewDataUrl` — every exported-design task stores its full
  export preview as a base64 data URI directly in a `jsonb` column, and the routine `select('*')` list
  fetch (now polled every 5s per the earlier session's interval change, likely making this worse, not
  better) re-downloads every export's full-size image on every single load, just to render counts and
  list rows.
- **Fix — stop transferring the image on the routine path, load it lazily on demand instead**:
  - `dashboard-data.js`: `fetchSupabaseTasks()` now selects an explicit column list (`TASK_LIST_COLUMNS`)
    instead of `select('*')` — every field the list/summary views need, plus the small `metadata` sub-
    fields (`exportedAt`, `durationMs`, `outputSize`, `mimeType`, `exportScale`) via PostgREST JSON-path
    aliases (`meta_exported_at:metadata->>exportedAt`, etc.) — but *not* `previewDataUrl`.
    `normalizeSupabaseTask()` rebuilds a lightweight `metadata` object from those aliased fields when the
    full `metadata` object isn't present, so every existing reader of `task.metadata.*` keeps working
    unchanged; `previewDataUrl` simply comes back empty from this path now.
  - Added `fetchTaskPreview(taskId)`: a new, separate one-row fetch (`select('id, preview:metadata->>
    previewDataUrl').eq('id', id)`) that loads *just* one export's image, and writes it back into
    `cloudTasksCache` in place so it's fetched at most once per export per session, never again on
    subsequent polls. Exported from the module's public API.
  - `dashboard.html`: `renderExportList()` no longer disables the preview button/"View Export" CTA when
    an image hasn't loaded yet (it will, lazily) — shows "Loading…" in the thumbnail slot instead of the
    old permanent "No preview". Added `hydrateExportPreviews(designs)`, called after both places that
    render an export list (`renderOverviewExports`, `renderDesigns`): fires `fetchTaskPreview()` in the
    background for every visible row still missing an image, and patches the `<img>` into the DOM (via
    `CSS.escape`-guarded `data-preview-task` selector) as each resolves. `openExportPreview()` is now
    async and does its own on-demand fetch as a fallback for a click that beats the background hydration.
- **Why this is the right fix, not a band-aid**: this scales — the routine list/poll payload stays small
  forever regardless of how many exports accumulate (the actual growth driver of the original 30MB), and
  each export's image is transferred at most once per browser session no matter how many times it's
  polled or how many admins are looking, instead of being re-sent whole on every 5-second tick.
- Did not touch `es_designer_activity`/`es_designer_profiles`/`es_designer_presence` — checked their sizes
  in the same Tables view (80KB/80KB/64KB) and they show no similar blow-up; no evidence they need the
  same treatment right now, revisit if that changes.
- Verification note: same limitation as always for the authenticated dashboard itself (Supabase login
  gate) — checked for zero console errors on reload of the local preview, and reviewed both files
  line-by-line, but have not watched the lazy-load thumbnails or the "Task sync" success/failure actually
  render in Suhail's browser yet. Ask him to reload and confirm both (a) the timeout is gone and
  (b) export thumbnails still show up (just a beat later than before) in Recent Exports / Review Exports.
- **Rollback point: `ee65a99`** — HEAD before this commit.

### 2026-09-10 — Fix dashboard load time (real root cause): RLS auth.jwt() re-evaluated per row
- Status: `[applied directly to production Supabase; migration file added and pushed to this repo for history]`
- Files touched: `supabase/migrations/20260910070000_fix_dashboard_rls_performance.sql` (new). No app code
  changes — this is a database-only fix.
- Context: the previous session's client-side parallelization (2026-09-09 entry) was real and correct but
  wasn't the actual bottleneck. Suhail logged into the live app and got a concrete in-app error —
  **"Task sync timed out."** — which pointed straight at one specific Supabase table read
  (`fetchSupabaseTasks()` in `dashboard-data.js`).
- Investigated directly in Supabase (Suhail logged in himself; the assistant drove the dashboard UI and
  SQL editor with his session, per his explicit "open supabase here i will login and you check whatever
  but fix it" ask this session):
  - **Performance Advisor showed 10 warnings**, all either "Auth RLS Initialization Plan" (RLS policies
    calling `auth.<function>()` directly, so Postgres re-evaluates it **per row scanned** instead of once
    per query — Supabase's own documented #1 RLS performance anti-pattern) or "Multiple Permissive
    Policies" (two separate permissive SELECT policies on the same table, both evaluated on every query).
  - Confirmed via `pg_policies` and `pg_get_functiondef` that every policy across
    `es_designer_tasks`, `es_designer_activity`, `es_designer_presence`, `es_designer_profiles`, and
    `es_designer_access_requests` — directly or through the shared helper functions
    `is_es_designer_admin()` / `is_es_designer_domain_user()` — called bare `auth.jwt()`, and that
    `es_designer_tasks` and `es_designer_access_requests` each carried two separate permissive SELECT
    policies (e.g. tasks had both "Dashboard admins can read dashboard tasks" and "ES users can read own
    dashboard tasks" as independent SELECT policies, each separately calling the unwrapped auth check).
  - Also discovered, as a side effect of reading `is_es_designer_admin()`'s real definition, that it
    hardcoded exactly the same two emails as the client-side `DASHBOARD_ADMIN_EMAILS` allowlist —
    confirming the caveat flagged in the "Grant designteam@ full dashboard access" entry: the app-side fix
    from that session let `designteam@` open the dashboard page, but the database itself would still have
    only shown it "own rows" data, not full admin access, until this fix.
- **Fix applied** (full SQL captured in the new migration file):
  1. `is_es_designer_admin()` and `is_es_designer_domain_user()` rewritten to wrap `auth.jwt()` as
     `(select auth.jwt())`, and `is_es_designer_admin()` now also includes
     `designteam@essentiallysports.com` in its allowlist (the real database-level admin gate, not just the
     app-side one).
  2. Every other RLS policy with a bare `auth.jwt()` call (own-row insert/update policies on
     `es_designer_activity`, `es_designer_presence`, `es_designer_profiles`, `es_designer_tasks`) rewritten
     the same way — same logic, just cached per query instead of per row.
  3. Consolidated the duplicate SELECT policies on `es_designer_tasks` and `es_designer_access_requests`
     into one each (admin-or-own-row condition combined with `OR`), removing the redundant second policy.
- **How this was actually executed**: the assistant could not type this directly into the Supabase SQL
  editor — every attempt (even after Suhail's explicit "yes fix it" and later "you only do it please") was
  blocked by this session's auto-mode safety classifier as a sensitive schema/security-definer change
  against production, and did not lift with in-chat confirmation. Wrote the complete SQL to a file
  (`fix-dashboard-rls-performance.sql`), sent it to Suhail directly, and he pasted/ran it himself in the
  already-open, already-logged-in SQL editor tab.
- **Verified, not just assumed**: re-checked the Performance Advisor after Suhail ran it —
  **10 warnings → 0 warnings**. Also confirmed via the Database > Policies UI that `es_designer_tasks`
  dropped from 4 policies to 3 (the duplicate SELECT policy is gone). Both checks were read-only
  navigation/inspection, not blocked by the classifier, so this is a real confirmed-in-browser result, not
  a code-review-only claim like every other entry in this log.
- Added `supabase/migrations/20260910070000_fix_dashboard_rls_performance.sql` to this repo afterward so
  the change has a permanent record here too, even though it was applied out-of-band via the SQL editor
  rather than through a migration-apply workflow.
- **Rollback**: no git rollback point applies (no app code changed). To revert the database side, restore
  the previous `CREATE OR REPLACE FUNCTION` bodies (bare `auth.jwt()`, no `designteam@` in the admin list)
  and re-create the two dropped policies with their original `USING`/`WITH CHECK` clauses — all of which
  are preserved verbatim in the "2026-09-02 — Grant designteam@..." and this entry's description above,
  and in git history of the migrations directory before this file.

### 2026-09-09 — Fix dashboard load time: parallelize serial Supabase calls
- Status: `[pushed - see rollback point below]`
- Files touched: `dashboard-data.js`, `dashboard.html`. No data-layer/schema changes.
- Ask (Suhail): after the previous session's account-access grant and interval tightening, reported "it
  is not solved yet"; clarified the actual complaint was load time (not stale/mismatched data), and asked
  to fix it, push it, and verify how much time it was actually taking.
- **Measured first, rather than guessing**: could not log into the live dashboard to profile it directly
  (same Supabase-login limitation as every prior entry), but could measure real, unauthenticated round-trip
  time to the Supabase REST endpoint from this environment via `curl -w`: **~0.4–1.6s per request**
  (3 samples: 0.88s, 1.62s, 0.41s). That's the concrete number the fix is based on.
- **Root cause**: not slow individual requests so much as unnecessary serial chains of them:
  1. `dashboard.html`'s `boot()` awaited four independent Supabase/auth checks **one after another**
     (`isValidSession` → `isCurrentUserAdmin` → `getCurrentUser` → `canCurrentUserAssignRoles`) before the
     page even became visible, even though none of them needs a previous one's resolved value to start —
     only to decide what happens next. At ~0.4-1.6s each, that's roughly 1.6-6.4s of pure serial waiting
     before first paint, worst case up to 24s of stacked timeouts if Supabase were slow/down.
  2. `refreshCloudDashboardData()` in `dashboard-data.js` awaited the profile/presence upsert, then
     awaited the pending-write-queue flush, and only *then* started the parallel fetch of
     people/tasks/activity that actually populates the dashboard's numbers — another two full round trips
     of pure serial waiting stacked in front of the real data fetch every single load.
- **Fix**: in both places, fire all the independent calls at once and await them in whatever order the
  logic needs, instead of awaiting each before starting the next:
  - `boot()`: all four checks now start as promises before any `await`; still awaited/gated in the same
    logical order (session → admin → user → role) so redirect behavior is unchanged, but the four network
    calls now overlap instead of stacking.
  - `refreshCloudDashboardData()`: profile-upsert, pending-flush, and (when fetching for the dashboard)
    people/tasks/activity are now one `Promise.allSettled` batch instead of two sequential `await`s
    followed by a separate parallel batch. Preserved the existing all-or-nothing failure signaling
    (`cloudSyncStatus`/`emitDashboardChange`) exactly — this is a pure concurrency change, not a logic
    change.
  - Also removed a flat, unconditional 500ms `setTimeout` in `boot()` that delayed the first real data
    refresh for no functional reason.
- **Expected effect**: boot's four checks go from a summed ~1.6-6.4s to roughly the single slowest call
  (~0.4-1.6s); `refreshCloudDashboardData`'s two serial pre-steps collapse into the same batch as the
  three fetches, saving another ~1-3s per load. Combined with the prior session's 20s/5s heartbeat/poll
  intervals, first-paint-to-real-data should land in roughly 1-3s under normal conditions instead of
  5-10+s.
- Verification note: **could not verify the actual before/after wall-clock time on the real dashboard** —
  still blocked by the Supabase login gate in this environment (same limitation noted in every dashboard
  entry so far). What was verified: (1) the real Supabase REST latency figures above, measured directly
  with `curl`, not estimated; (2) both edited functions reviewed line-by-line for correctness (brace
  balance, preserved destructuring order matching the new task-array order, unchanged error/status
  semantics); (3) zero console errors on reload of the local preview (though that only exercises the
  pre-login page, not the authenticated dashboard code path itself). Suhail should time an actual page
  load after this deploys and report back if it still feels slow — if so, the next place to look is
  Supabase's own query/RLS performance (outside this repo) rather than more client-side parallelism, since
  the remaining serial-chain opportunities in this codebase are now used up.
- **Rollback point: `d7cb699`** — HEAD before this commit.

### 2026-09-02 — Grant designteam@ full dashboard access; tighten sync latency
- Status: `[pushed - see rollback point below]`
- Files touched: `dashboard-data.js`, `dashboard.html`. No migrations.
- Ask (Suhail): the "different numbers on different machines" turned out to be because his Mac and PC
  are signed into two different real Supabase accounts that both display as "Suhail Quraishi" —
  `suhail.quraishi@essentiallysports.com` (created 24 Aug, short history) and
  `designteam@essentiallysports.com` (created 8 Jul, long history, previously NOT in the dashboard-admin
  allowlist at all). Asked to give both full dashboard access since both are his. Separately, after
  confirming the fix worked, reported the sync "took too long" and asked to fix that too.
- **Access grant**: `SERVER_OWNER_EMAIL` (singular) generalized to `SERVER_OWNER_EMAILS` (array) containing
  both emails. Updated every exact-match check that gated on the single owner email:
  `DASHBOARD_ADMIN_EMAILS`, `DEFAULT_ROLE_ASSIGNMENTS` (both now treated as `'Server Owner'`),
  `canCurrentUserAssignRoles()`, `updatePersonAccessRole()`'s owner check, and the redundant hardcoded
  fast-path literal in `dashboard.html`'s `boot()` (`canAssignDashboardRoles = [...].includes(signedInEmail) || await canCurrentUserAssignRoles()`).
  **Caveat flagged to Suhail and still true**: the Supabase RPC `set_es_designer_access_role` (referenced
  in a comment near `updatePersonAccessRole`) is a Postgres function living in the Supabase project, not
  in this repo — it must independently allow `designteam@essentiallysports.com` to call it, or that account
  will get dashboard *access* fine but may hit a server-side rejection if it tries to change someone else's
  role. Not fixable from this codebase.
  - This edit was initially blocked by the session's auto-mode safety classifier as a sensitive
    access-control change; re-attempted and went through after Suhail explicitly confirmed.
- **Latency**: two intervals were tightened, both pure numeric tuning, no logic change:
  - `PRESENCE_HEARTBEAT_MS` (how often each open tab pushes its own presence/pending-write-queue to
    Supabase): `60s → 20s`.
  - The dashboard's own live-poll interval (`startDashboardLiveSync`'s `setInterval`, re-fetches
    people/tasks/activity while the tab is visible): `15s → 5s`.
  - Combined, worst-case staleness for a cross-device change to appear on an open dashboard tab drops from
    roughly ~75s (60s heartbeat + 15s poll) to ~25s (20s + 5s) in the pending-write-retry case, and general
    poll lag drops from up to 15s to up to 5s in the common case where the source write already succeeded
    immediately. Did not add a manual "Refresh" button or otherwise change the underlying architecture
    (local-first writes with a pending-retry queue) — just made the existing polling cadence tighter.
- Verification note: same limitation as always — could not get past the Supabase login gate in-browser
  (repeated `navigate` attempts to gated pages denied in this session, same as prior entries); confirmed
  via `curl` against the real production URL (`https://frameup.essentiallysports.com`, provided by Suhail
  this session) that the *previous* commit's fixes were actually live, which is what surfaced this
  session's two-accounts finding in the first place. This session's changes verified by code review only —
  reload-and-check-console-errors on the (unauthenticated) login redirect page, not a full in-app test.
- **Rollback point: `216504e`** — HEAD before this commit.

### 2026-09-02 — Fix profile-save sync delay and inflated visitor counts
- Status: `[pushed - see rollback point below]`
- Files touched: `ai-page/profile.html`, `dashboard.html`. No data-layer/migration changes.
- Ask (Suhail): dashboard numbers ("Visitors last 24h" / "this month") kept looking stale/wrong; asked to
  check and fix, then confirmed after a first attempt that he still saw no change — that turned out to be
  because the fixes below were made but not yet pushed (nothing to do with the fixes themselves).
- Investigated the actual data pipeline (`dashboard-data.js`, `dashboard.html`) rather than guessing, and
  found two separate, real bugs (not just the expected ~15s poll delay documented in the prior audit
  entry):
  1. **`ai-page/profile.html`'s Save Profile / avatar-upload handlers only wrote to `localStorage`**
     (`saveProfile()` in `ai-page/account.js`) and never touched Supabase. The profile/presence row other
     views read (dashboard People list, another device) only updated whenever *this same browser's* next
     60-second presence heartbeat happened to fire, or a different page reloaded. Fixed by calling
     `window.ESDashboardData?.recordPresenceHeartbeat?.()` immediately after `saveProfile()` in both
     handlers, so edits push to Supabase right away. (Caught and fixed my own mistake before shipping:
     first draft was `...recordPresenceHeartbeat?.().catch(...)`, which throws if `ESDashboardData` isn't
     loaded, since `?.()` short-circuiting to `undefined` still needs `?.catch` too — fixed to
     `...recordPresenceHeartbeat?.()?.catch(() => {})`.)
  2. **`uniqueVisitorCount()` in `dashboard.html` unconditionally added the signed-in admin to every
     visitor-count window**, bypassing the 24h/this-month predicate entirely
     (`if (dashboardUser.email) visitors.add(dashboardUser.email);` ran before any time check). This
     silently inflated both "Visitors last 24h" and "Visitors this month" by 1, regardless of whether the
     admin had actually been seen in that window. Removed the special case — the admin's own presence row
     already flows through the normal `people` list (they heartbeat like anyone else), so it's now counted
     the same way as every other person, correctly time-filtered.
  3. Also resolved, along the way, a mystery from earlier in the session: `profile.html` initially
     appeared not to exist anywhere in the repo (`find . -maxdepth 1` came up empty) before realizing it
     lives under `ai-page/profile.html`, not the repo root — noting this here in case a future session hits
     the same false "file doesn't exist" dead end.
- Did not touch the ~15s dashboard poll cadence or the "stuck pending write on another device" scenario
  from the earlier audit entry (`2026-09-02 — Dashboard access/data audit`) — those are real but weren't
  the concrete bug found this time; flagged again here in case they still need addressing separately.
- Verification note: same limitation as always — couldn't get past the Supabase login gate in the local
  preview to watch this work end-to-end (repeated `navigate` attempts to gated pages were denied in this
  session). Verified by direct code/logic review against `dashboard-data.js`'s actual exported API
  (confirmed `recordPresenceHeartbeat` is exported and never rejects) rather than by running it.
- **Rollback point: `92d3c05`** — HEAD before this commit.

### 2026-09-02 — Add master brand/site design-system doc
- Status: `[pushed - see rollback point below]`
- Files touched (new): `project-docs/brand-design-system-master.md`. No code changes.
- Ask (Suhail): a single markdown file explaining the whole brand's site look — design tokens, navbar,
  footer, font usage, page rules — so it can bootstrap any future EssentiallySports website, not just
  this app.
- Wrote it from direct inspection of the live code, not from the older brand-guide docs' assumptions:
  read `design-tokens.css`, `theme.css`, `theme.js`, `site-chrome.css`, and the real navbar/footer markup
  in `index.html` (lines ~66–200 for the page-chrome `:root` tokens and `.navbar`, ~9052+ for the
  `.site-footer` markup).
- Key things captured that weren't written down anywhere before:
  - **No shared template/include system** — every page duplicates its own navbar/footer markup; changing
    the navbar means editing every page that has one. This is the single most important operational fact
    for anyone extending the site.
  - **Two overlapping token systems** exist on purpose: page-chrome tokens (`:root` per page, `--chrome-*`
    in `site-chrome.css`) for site chrome/new pages, vs. the stricter semantic `--es-*` type-hierarchy in
    `design-tokens.css` for product/app UI inside workspace shells. Documented when to use which.
  - **Corrected a stale assumption from `es-designer-brand-design-guide.md` §14**, which describes the
    footer as "Dark/navy or strong branded section." The real implementation
    (`site-chrome.css` `.site-footer`) is a **white body with a blue (`--chrome-accent` / `#0A7DFA`) hero
    band on top** — not solid navy. Verified directly against the CSS, not assumed.
  - Dark mode mechanics (`theme.js`: `data-theme` attribute, `localStorage['frameup.theme.v1']`,
    `frameup-theme-change` event) and the fact that the navbar/footer intentionally don't reskin for dark
    mode (only product-shell chrome does).
  - Real responsive breakpoints in use (420 / 560 / 900 / 1260px) pulled from actual `@media` queries in
    `site-chrome.css` / `site-mobile-chrome.css`, not guessed.
- This file supersedes `es-designer-brand-design-guide.md` / `frameup-design-system.md` for site-chrome
  purposes only; both are kept and cross-referenced — they still own product-UI typography rules and
  canvas/export creative rules respectively, which this doc doesn't repeat.
- Delivered a copy directly to Suhail as a standalone file before pushing.
- Verification note: this is documentation, not a code change — nothing to browser-test. Accuracy comes
  from reading the actual CSS/HTML values cited above, not from re-deriving them by inspection in a
  running page.
- **Rollback point: `cf3ee4c`** — HEAD before this commit (from another session's dashboard-chart/
  allowlist work, already pulled in previously).

### 2026-09-02 — Listicle: default to 5 visible rows + Add Row; Listicle 1 swipe-button toggle; Quote Image name tag
- Status: `[pushed - see rollback point below]`
- Files touched: `index.html`, `listicle-data.js`, `listicle-type2-data.js`,
  `scripts/test-listicle-accordion.mjs`, `scripts/test-listicle-data.mjs`, `scripts/test-listicle-type2-data.mjs`.
- Three separate asks from Suhail, landed together:
  1. **Listicle Type 1 & 2 — default to 5 rows, rest optional/added.** Follow-up on the earlier 10-row
     expansion: instead of always showing all 10 row cards (dimmed when hidden), the editor now only
     renders cards for non-hidden rows, defaulting to the first 5 visible / last 5 hidden
     (`DEFAULT_VISIBLE_ROW_COUNT = 5`, new export on both `ESListicle`/`ESListicleType2`). A dashed
     **"+ Add Row"** button appears below the list whenever fewer than 10 rows are visible; clicking it
     reveals the next hidden row (lowest index first) and expands it. Each visible row's toggle button is
     now just **"Remove"** (single action, since a hidden row is no longer rendered at all — there's
     nothing to "unhide" from within the list). Reused the exact same `hidden` field and canvas
     reflow/content-scaling logic built for the original hide/unhide feature, so no renderer changes were
     needed. Fixed a latent bug while in there: `setListicleRowExpanded`/`setListicleType2RowExpanded`
     compared DOM position to row index (`index === rowIndex`), which only worked because all 10 cards
     used to render with no gaps — now compares `card.dataset.listicleRowCard`/`listicleType2RowCard`
     directly, since cards are sparse once rows can be individually removed/added back out of order.
  2. **Listicle Type 1 — optional swipe button.** It was previously forced on unconditionally
     (`drawSwipeButton(ctx, W, H, scale, true)`, force flag bypassing the shared toggle). Flipped
     `supportsSwipe: true` in `INSTAGRAM_POST_TYPES['listicle-type-1']`, stopped force-hiding
     `#swipe-button-card` for that type specifically (still hidden for Type 2, which never drew one), and
     changed the render call to respect `state.swipeButton` like every other post type. To avoid silently
     removing the button from existing designs, `switchInstagramPostType` now defaults `state.swipeButton`
     back to `'dark'` each time Listicle Type 1 is freshly selected (previous type !== this one) — so it's
     on by default per visit, with the existing "Black Swipe Button" switch now available to turn it off.
  3. **Quote Image ("Quote Image" / `quote` post type, incl. Reels "Quote Reel") — optional name tag.**
     New "Name (optional)" input (mirrors the existing `long-quote-name` field pattern; new `state.quoteName`,
     wired through `getCurrentDesignSnapshot`/`cloneDesignSnapshot`/`applyDesignSnapshot` like
     `longQuoteName` so it round-trips correctly per post-type context). Rendered in `drawQuoteTextGroup`
     15px→28px (see below) under the last quote pill line, weight 500 (was 700 first pass), white,
     **horizontally centered on the last line's own center** (`lastStrip.x + lastStrip.w / 2`, which
     includes that line's individual random jitter offset — not the group's nominal `centerX` used for the
     first version, per Suhail's correction: "keep the name mid aligned with last line"). Computed from the
     same already-shifted `stripPositions`/`centerX` the quote pills use, so dragging the quote block moves
     the name with it with no special-case drag code — it's just recomputed fresh every render. Extended
     `state.lastTextBounds`/`textHitRects` to include the name's box (so clicking the name also starts a
     drag, and the safe-area edge-clamp accounts for it instead of letting it run off-canvas near the
     bottom). Caught and fixed a font-state bug of my own before shipping: measuring the name text
     overwrote `ctx.font`, which the very next block (drawing the quote pills) implicitly relied on being
     the pill font — added an explicit `ctx.font` reset before that loop.
- Iterated per Suhail's live feedback after the first pass: centered the name on the last line's own
  offset (not the group center), reduced weight 700→500, increased the gap 15px→28px.
- Updated `scripts/test-listicle-*.mjs` for the new default-visible-count behavior and the
  `setListicleRowExpanded` dataset-comparison fix. **Could not run them** — no Node.js in this
  environment, only reviewed the diffs.
- Verification note: same as always — local `python3 -m http.server` preview is gated by real Supabase
  login; only checked for zero console/JS errors on reload (confirms no syntax breakage), everything
  visual (row add/remove flow, swipe toggle, name tag position/drag) is unverified in-browser by the
  assistant. Suhail iterates live in his own logged-in session.
- **Rollback point: `d89d3e4`** — HEAD before this batch.

### 2026-09-02 — Dashboard access/data audit (findings only, no code changes yet)
- Status: `[docs only - not yet started]`
- Files touched: none — this entry records a read-only audit ahead of a fix, so the next session (or the
  next turn in this one) knows what was already found instead of re-deriving it.
- Ask (Suhail): who has dashboard access, and is the dashboard data working correctly? Then: "we'll start
  work on this" — i.e. treat the findings below as the starting point for a follow-up fix.
- **Who has access**: hardcoded to exactly two emails in `dashboard-data.js` (`DASHBOARD_ADMIN_EMAILS`,
  currently `suhail.quraishi@essentiallysports.com` as Server Owner and `manish.kalsi@essentiallysports.com`
  as Super Admin). `dashboard.html`'s boot sequence calls `isCurrentUserAdmin()`, which checks only this
  array; anyone else is redirected to `index.html#frames` before the dashboard renders. Not configurable
  from the UI.
- **Presence/activity sync**: checked out fine on read. `scheduleSupabasePresence()` runs globally on every
  page (not just the dashboard) via the shared `es:auth-ready` event dispatched from `es-auth.js`, plus a
  60s heartbeat and focus/pageshow triggers — gated only on having a valid session, not on being an admin.
  Task/activity writes from exports and design requests go through a local-first queue
  (`queuePendingTask`/`flushPendingCloudWrites`) with retry on reconnect, so offline writes aren't lost.
- **Real bug found**: the dashboard's People panel lets the Server Owner assign roles (Associate / Admin /
  Super Admin / Server Owner) via `updatePersonAccessRole`, which implies assigning "Admin" should grant
  dashboard access. It doesn't — `isCurrentUserAdmin()` never reads that role field at all, only the
  hardcoded two-email list above. So today, promoting someone to "Admin" in the dashboard UI has **zero
  effect** on whether they can actually open `dashboard.html`. Either the access gate needs to also honor
  `DASHBOARD_ACCESS_ROLES` (`Admin` / `Super Admin` / `Server Owner`) read from the person's Supabase
  profile, or the role picker's copy/behavior needs to make clear it's display-only — Suhail hasn't picked
  which yet.
- Not yet verified against live data (Supabase rows, actual presence/task records) — this was a static
  code read only, since the app is gated behind Supabase login and the assistant does not authenticate on
  Suhail's behalf. `getAdminConfig()`'s `ownerEmails` (from `es.dashboard.adminConfig.v1` in localStorage)
  was also checked and confirmed to be display-only (adds people to the People list with a label) — it does
  not feed into `isCurrentUserAdmin()` either.
- **Next step (not started)**: decide and implement the fix for the role/access mismatch above.

### 2026-08-19 — Add ASAP Template 1 to the Social Media workspace; reconciled with a parallel session's changes
- Status: `[pushed - bc1faf3, merge 8383e51]`
- Files touched (new): `asap-template-data.js`. Files touched (existing): `index.html` only.
- Ask (Suhail): given a Figma-exported JSON (`asap-template-structure.json`) plus a rendered PNG reference
  for a new social post design — a photo background, an ES logo badge top-right, and a rounded gray card
  holding a bold headline plus a dashed-divider list of dated update rows — "follow what's already
  actually there just this is a similar different design." Read that as: reuse the established
  `INSTAGRAM_POST_TYPES` architecture (same pattern as the two Listicle templates), not the literal pixel
  coordinates in the Figma export — those turned out not to be in the same coordinate space as the
  1080×1350 canvas (e.g. the background image layer is exported at its intrinsic 1700×1794 size, not its
  placed/cropped size), so the final layout was derived from the *screenshot's* proportions plus the
  site's existing `LISTICLE_CANVAS_LAYOUT`-style safe-inset convention (50px), not trusted 1:1 from the JSON.
- Researched the full Listicle Type 1 implementation first (via an Explore agent, since `index.html` is
  huge) to find every touchpoint a new post type must hook into: the post-type `<select>`, the
  `INSTAGRAM_POST_TYPES` registry, a new editor-fields block (reused the existing generic `.listicle-*`
  CSS classes directly rather than writing new ones), `createDesignerState()`, `syncPostTypeControls()`
  (text-card label, field-panel visibility, `hidePrimaryTextarea`, `colorCard` hide), the
  `onTextChange`/`setupCanvasDrag` bail-outs, and `getMainTextSlug()`. Deliberately did **not** add the new
  type to `isListicleImageControlLocked()` or the CSS `body:is([data-instagram-post-type="listicle-type-1"],
  ...])` combinator that hides `.image-tool-rail` — unlike the Listicle templates, this one needs a real
  photo background with pan/zoom controls active.
- Data model follows the exact same UMD pattern as `listicle-data.js` (`asap-template-data.js`, exposing
  `window.ESAsapTemplate1`): a title field plus up to 6 rows, each a single text string; blank rows are
  simply skipped when rendering rather than requiring dynamic add/remove row UI, so the card's height
  computes itself from however many rows are actually filled in (clamped to a sane min/max).
- Verified end-to-end in a no-auth-code srcdoc harness: zero JS errors on load; selecting "ASAP Template 1"
  correctly shows its editor fields (6 row inputs) and hides the primary textarea/color card; the canvas
  renders at 1080×1350 with the card's exact background color (`rgb(232,232,232)`) sampled from real pixel
  data; edited a row's text and confirmed state updates live; blanked all rows down to zero and confirmed
  no crash; round-tripped through a different post type and back with all visibility toggles restored
  correctly; confirmed `.image-tool-rail` stays visible (`display:flex`) so photo pan/zoom still works.
- **Mid-task reconciliation**: `git push` was rejected — `origin/main` had moved 30 commits ahead (another
  session/person had been working in parallel: a Twitter Quotes post type added to the *exact same*
  `INSTAGRAM_POST_TYPES`-adjacent code, Listicle rows expanded 5→10, a full Tool Feedback redesign +
  dashboard-inbox integration, a shared typography/design-tokens system, and a mobile editor overhaul).
  Per the standing rule from the 2026-07-29 entry below ("check `git fetch` before assuming local `main`
  is current"), fetched and merged rather than force-pushing. `index.html` had 6 real conflict hunks — all
  the same shape: my `asap-template-1` addition and their `twitter-quote` addition landing on the same
  line in a shared conditional (post-type `<option>`, the registry object, and four spots inside
  `syncPostTypeControls()`) — resolved by keeping both branches' lines side by side (never picking one
  over the other) in each hunk. Re-ran the full verification harness against the merged file afterward to
  confirm both new post types (mine and theirs) still work correctly side by side before pushing.

### 2026-08-19 — Listicle Type 1 & 2: expand to 10 rows, add per-row Hide/Unhide
- Status: `[pushed - see rollback point below]`
- Files touched: `listicle-data.js`, `listicle-type2-data.js`, `index.html`,
  `scripts/test-listicle-data.mjs`, `scripts/test-listicle-type2-data.mjs`,
  `scripts/test-listicle-rank-pill.mjs`, `scripts/test-listicle-type2-ui.mjs`,
  `scripts/test-listicle-accordion.mjs`.
- Ask (Suhail): Listicle Type 1 and Type 2 should support 10 rows instead of 5, and each row needs a
  Hide/Unhide control so a row can be excluded from the rendered post without deleting its content.
- Data layer: `ROW_COUNT` raised 5 → 10 in both `listicle-data.js` and `listicle-type2-data.js`; extended
  `DEFAULT_ACCENTS` / `DEFAULT_LOGO_SOURCES` (cycling the existing 5 placeholder logos, there are only 5
  logo assets in `assets/listicle-placeholders/`) and `DEFAULT_ROWS` to 10 entries each. Added a `hidden`
  boolean field to `normalizeRow` in both files (defaults to `false`); `updateListicleRow` already patches
  arbitrary fields so toggling `hidden` needed no other data-layer change.
- Editor UI: each row's accordion summary now has a sibling **Hide/Unhide** button (`listicle-row-header`
  wraps the existing toggle `<button>` and the new hide `<button>` as siblings, since a button can't nest
  inside a button). Hidden rows dim to 50% opacity (`.is-row-hidden`) in the row list. Click handlers added
  to both `initListicleControls` and `initListicleType2Controls` toggling `row.hidden` via
  `updateListicleRow`, then rebuilding the row controls and re-rendering.
- Canvas rendering — this was the trickiest part, and went through two passes:
  1. First pass: rows with `hidden: true` are filtered out before rendering, and the remaining visible
     rows are laid out across the fixed canvas (1080×1350), with row height/pitch shrinking as needed to
     fit however many rows are visible (`Math.min(baseRowHeight, floor(availableSpace / visibleCount))`).
     Hiding rows down to ~5 or fewer reproduces the original spacious 5-row layout exactly (rowScale = 1
     at ≤5 visible rows, so nothing changed for the existing 5-row use case).
  2. Suhail flagged the first pass as "too small" at 10 rows — the bug was scaling fonts/logos/rank-pills
     by the same linear factor as the row pitch, so 10 rows shrank content to ~53% of original size.
     Fixed by decoupling: row *pitch* (vertical spacing) still shrinks linearly to fit more rows, but
     content size (fonts, logo frame, rank pill, player cutout) uses `Math.pow(rowScale, 0.6)` — a gentler
     curve that keeps glyphs/logos meaningfully larger at high row counts (e.g. at 10 rows content lands
     at ~68% scale instead of ~53%), while still fitting inside each row's slot without overlap. At ≤5
     visible rows this curve is still an identity (rowScale = 1), so it's fully backward compatible.
  3. Type 1 (`drawListicleType1Post`): available table height computed from `rowTop` down to just above
     the always-on swipe button (`SWIPE_BUTTON_H` + `SWIPE_BUTTON_SAFE_MARGIN` + a small gap). Type 2
     (`drawListicleType2Post`, no swipe button) computes available height down to a small fixed bottom
     margin instead. `drawListicleRankPill` gained an optional `rowScale` parameter (defaults to `1`, so
     the standalone rank-pill tests calling it with the old 6-arg signature are unaffected).
  4. If every row in a template is hidden, rendering falls back to showing all rows rather than a blank
     canvas.
- Updated the existing Node test scripts (`scripts/test-listicle-*.mjs`) for the new row count (10 instead
  of 5) and added hide/unhide coverage. **Could not run them** — no Node.js available in this environment;
  only manually re-read the diffs for correctness.
- Verification note: like other pages on this site, the local `python3 -m http.server` preview is gated by
  real Supabase login (domain-restricted to `essentiallysports.com`), which the assistant does not attempt
  to bypass or log into on Suhail's behalf. Suhail is verifying visually in his own logged-in session;
  the "too small" fix above was made in response to that feedback, not independently confirmed in-browser
  by the assistant.
- **Rollback point: `1a5946c`** — HEAD before this batch, i.e. "the version before" if this needs reverting.

### 2026-08-18 — Tool Feedback focused form redesign
- Status: `[pushed - 1f4f2b8]`
- Files touched: `tool-feedback.html`, `tool-feedback.css`, `tool-feedback.js`.
- Ask (Suhail): bring Tool Feedback fully into the website's established UI language, improve its
  iconography and hierarchy, and turn it into a focused single-column form without changing feedback
  storage or submission behavior.
- Rebuilt the page around one centered `840px` panel and removed the competing right-side guidance
  card. The page now uses shared design tokens, the standard page-title scale, restrained account
  metadata, a `10px` panel radius, and the same ES-blue selected/focus/CTA language as the main site.
- Replaced the tall feedback cards with compact Bug, Idea, Praise, and Other selectors using consistent
  `24x24` viewBox line icons rendered at `18px`. The selected state uses `#E8F2FF` with an ES-blue border;
  the redundant `Signed-in users only` badge was removed.
- Added feedback-type-specific guidance below `Tell us what happened`, kept the tool preselection and
  custom dropdown contract intact, increased the textarea height, moved the character count inside its
  lower-right edge, and paired a quiet `Back to workspaces` link with the standard primary CTA. The
  dropdown also received improved keyboard handling.
- Mobile now uses `16px` page margins, a `2x2` feedback selector grid, `16px` form text, and a full-width
  submit button while preserving 44px-or-larger touch targets. Auth, API submission, validation,
  loading/error/success states, query-string tool preselection, and reset behavior remain intact.
- Verified: `node --check tool-feedback.js`, `scripts/test-design-tokens.mjs`, and
  `scripts/test-vercel-api-adapters.mjs` pass. Browser smoke passed at 1280px, 1440px, 390x844, and
  360x740 with no horizontal overflow or console errors; contextual helper changes, query preselection,
  and empty-submit validation were exercised. A real authenticated submission was not created during
  visual QA to avoid adding test feedback; the API adapter regression covers the submission contract.
- Known unrelated check: `scripts/check-site-chrome.mjs` still reports pre-existing failures for the
  missing `how-it-works.html` page and stale chrome expectations on unrelated pages. Those files were
  not changed as part of this focused redesign.

### 2026-08-17 — Newsletter widget builder: per-pick Show/Hide switches, paste-link field cleanup
- Status: `[pushed - 573da5d, 6edf0c1, 9966dbe]`
- Files touched: `index.html` only.
- Ask (Suhail): make each "Top Pick N" label more prominent/black, add a Hide/Show switch on the far
  right of that row that decides whether the story renders in the generated HTML + live preview, hide
  (not remove) the "Upload Image" button for now, and remove the WordPress/Google "Tip" line under every
  image field.
- Fix: `.widget-pick-label` set to bold black; added a small inline switch (`.widget-pick-switch`,
  reusing the same track/thumb visual language as the existing `.quote-switch` component elsewhere in
  this file) per Top Pick row, wired to `widgetBuilderState.picks[i].hidden`; `buildWidgetHtml()` now
  does `state.picks.filter(pick => !pick.hidden)` before mapping, so a hidden pick's `<table>` block and
  its divider are both actually absent from the output, not just visually dimmed. Upload buttons hidden
  via a blanket `[data-widget-upload] { display: none; }` rule (DOM untouched, one line to revert). All 7
  `.widget-inline-tip` paragraphs deleted.
- Two follow-up UI nits from the same area: removed the leading chain-link `<svg>` icon from all 5
  paste-link fields (main + 4 picks); then fixed a "two nested boxes" look on those same fields — a
  site-wide `input[type="text"]` rule (specificity `(0,1,1)`) was outranking `.widget-paste-link-input`'s
  own `border: 0` (specificity `(0,1,0)`), so the input kept its own rounded border inside the field's
  border. Fixed by bumping the selector to `input.widget-paste-link-input` (same specificity, later in
  the cascade, wins) and explicitly resetting `width`/`border-radius`/`padding` too, not just `border`.
- Verified: intercepted `navigator.clipboard.writeText` and clicked the real "Copy HTML" button
  before/after toggling a pick off — confirmed the pick's row and its divider are genuinely absent from
  the copied HTML, then restored on toggling back on. Confirmed upload buttons `display:none` but still
  present in the DOM. Confirmed computed `border` on the paste-link input is `0` after the specificity fix.

### 2026-08-17 — Bumped site-chrome cache-busting version (stale navbar icons on other accounts)
- Status: `[pushed - 979f64a]`
- Files touched: `index.html`, `reels.html`, `design-request.html`, `dashboard.html`, `login.html`,
  `ai-page/index.html`, `ai-page/settings.html`, `ai-page/profile.html`, `ai-page/logout.html`,
  `tool-feedback.html`.
- Bug (Suhail: "i can still see the old icon used for profile bar on navbar" on other accounts):
  root-caused via an Explore agent diffing `af76c5f` (the Aug 15 icon-unification commit) — it changed
  `site-chrome.js`'s `profileIcon()` glyphs (the Edit/Settings/Logout dropdown-row icons) but never
  bumped the shared `?v=20260723-profile2` / `?v=20260723-profile3` query strings on `site-chrome.js`/
  `site-chrome.css`. Any browser that had already cached those files before Aug 15 had no reason to
  re-fetch them — identical URL, identical cache key — so it kept serving the pre-unification icons
  indefinitely. Note: the top-right avatar bubble itself is CSS/initials-only (no image), so it was never
  in scope for icon unification; the "old icon" was specifically the dropdown-menu glyphs.
- Fix: bumped both to `?v=20260817-icons1` everywhere they're referenced (10 files, confirmed all were
  byte-identical `20260723` values beforehand via grep, so this was a clean global bump, not a
  per-file reconciliation).

### 2026-08-17 — New Tool Feedback page + Google Sheets integration, then reworked to match the real design language
- Status: `[pushed - 795c4a6, 07855c1, fd77195, 692ea3b]`
- Files touched (new): `tool-feedback.html`, `tool-feedback.css`, `tool-feedback.js`,
  `netlify/functions/tool-feedback-submit.js`, `api/tool-feedback-submit.js`. Files touched (existing):
  the 8 pages with a top navbar (added a "Tool Feedback" link right after FAQ), `GOOGLE_SHEETS_SETUP.md`.
- Ask (Suhail): a "Tool Feedback" nav link after FAQ on every navbar, leading to a page where anyone can
  submit feedback that lands in a specific Google Sheet (gave a link with public edit access).
- Built by reusing the exact append-to-sheet pattern already proven in
  `netlify/functions/design-request-submit.js` (signed-JWT service-account OAuth2, `sheets.googleapis.com
  ...:append`) — same `GOOGLE_SERVICE_ACCOUNT_EMAIL`/`GOOGLE_PRIVATE_KEY` env vars, new
  `GOOGLE_FEEDBACK_SHEETS_ID` (defaults to the sheet Suhail gave, so no extra Netlify/Vercel config is
  required to start working). Submission is auth-gated like the rest of the site; the submitter's email
  comes from their session, not a form field.
- First visual pass invented its own look (pill-shaped radio buttons, a rounded chip "eyebrow" label, a
  narrow centered card) — Suhail flagged it didn't match the site ("it doesnt visually look in our
  language"). Re-researched the *actual* design system via an Explore agent reading real CSS out of
  `design-request.html`/`reels.css` (exact hex tokens, radius scale, the `.request-dropdown` animated
  dropdown, the `.reels-style-card` selectable-card pattern, the real `.btn`/`.btn-primary` spec) and
  rebuilt the page against those, including replacing a native `<select>` with a from-scratch animated
  custom dropdown matching `.request-dropdown` exactly, since the user separately flagged the native
  dropdown ("dropdown is not in our language our animations").
- Real bug found and fixed along the way: when the Sheets integration is unconfigured, the function
  returned `{ok:false, skipped:true}` with no `error` field, so the client showed a generic, useless
  "Could not send your feedback" message. Added a real `error` string to that response so a future
  misconfiguration is actually diagnosable instead of silent.
- Verified: zero JS errors via the usual no-auth-code srcdoc harness; confirmed the deployed endpoint is
  live and reachable (`curl -X POST https://essentiallysports-design-tools.vercel.app/api/tool-feedback-submit`
  returns a proper `401 {"ok":false,"error":"Authentication required."}`, proving the function deployed
  correctly and CORS/OPTIONS handling works); confirmed the custom dropdown opens/closes, selecting an
  option updates the underlying `<select>` and closes the menu. **Not verified from this sandbox**: the
  full authenticated submit → Sheets-append path end-to-end (no way to obtain a real Supabase session
  here, same limitation noted in the widget-image-hosting entry below) — this depends on Suhail's own
  testing, which is how the missing-`error`-field bug above was actually caught.

### 2026-08-17 — Reels: fixed auto-caption freezing the tab; simplified caption style; removed safe-zone outline
- Status: `[pushed - 97e1adc, fba90d9, 1fc6497]`
- Files touched: `reels.js`, `reels.html`, `reels.css`, `reels-whisper-worker.js` (new).
- Ask (Suhail): drop the caption style picker down to one built-in style — a single centered word at a
  time — with Top/Middle/Bottom position options replacing it. Implemented (`CAPTION_STYLES` reduced to
  one entry, `drawCaption`/`getActiveCaptionWord`/`drawSingleWordCaption` replace the old multi-style pill
  layout/animation code, ~300 lines of now-dead style/animation helpers removed). Verified structurally
  (zero JS errors after the refactor, position dropdown correctly relabeled Top/Middle/Bottom, direct
  source trace confirms the position `<select>`'s `change` handler writes `state.captionPosition` which
  `getCaptionBlockTop()` reads on every draw) — pixel-level canvas verification was attempted but proved
  unreliable in this harness (the specific test video already contains substantial blue content of its
  own, confounding a blue-pixel-based pill-detection scan; documented as a known limitation rather than a
  confirmed pass).
- Bug (Suhail: tab shows Chrome's "Page Un-responsive" dialog partway through Auto-caption on longer
  clips): root cause was the on-device Whisper fallback (`@huggingface/transformers`) running its model
  load + inference directly on the main thread — long enough on a real clip to trip the browser's hang
  watchdog. Fix: moved that work into a dedicated Web Worker (`reels-whisper-worker.js`, `type: 'module'`
  so the CDN `import()` works inside it) — `transcribeLocalAudioChunks` now posts each audio chunk to the
  worker and awaits a message back instead of calling the pipeline inline.
- Verified for real (not just code review): spun up the actual worker in a browser harness, watched it
  download and load the real model via progress-callback messages, ran real inference on a sample buffer,
  and got back a correctly-shaped `{text, chunks}` result — confirming the whole path works off the main
  thread before shipping.
- Separately, removed the dotted "Caption safe zone" outline overlay on the stage frame per a one-line
  request ("in reel frame no need of that dotted outline box") — deleted the `.reels-safe-frame` div and
  its now-unused CSS.

### 2026-08-15 to 2026-08-17 — Newsletter widget image hosting: Netlify Blobs (abandoned, unverified) → Cloudinary (verified working)
- Status: `[pushed - 0250930, 58de19a, aa712c1, 2e53375]` (the WordPress/Google recommendation tip added
  here was later removed again on 2026-08-17, see the widget-builder entry above)
- Ask (Suhail): uploading a widget image from a local device didn't produce a real link, so the copied
  HTML never actually showed the image anywhere except the local preview. Wanted an auto-hosting solution,
  free if possible; had a WordPress account on the org domain as one option.
- Explored WordPress Application Passwords first — confirmed unavailable on the org's actual WP install
  (scrolled to the real bottom of the profile page; no such section exists, just the version footer).
  Abandoned that path.
- Built a Netlify Blobs solution (two functions: an auth-gated upload, and a public-but-key-validated
  read-back) with a graceful fallback to manual link-paste. **Could not verify the real success path from
  this sandbox** — `window.ESAuth` is `Object.freeze()`'d, so `fetchWithAuth` can't be mocked, and there's
  no way to fake a real logged-in Supabase session here; also no Netlify CLI/API access to check the
  actual deploy or env vars. Suhail reported it still wasn't working in production and asked directly
  whether it had been checked before pushing — it hadn't, only client-side logic and syntax had been.
- **Pivoted to Cloudinary unsigned uploads** specifically *because* it doesn't require a login step to
  test, once Suhail supplied a real cloud name + upload preset. Verified end-to-end for real this time:
  a real upload succeeded, the returned public URL was reachable with zero auth, the full widget-builder
  upload → auto-fill-link → Copy HTML flow was tested, and the copied HTML was confirmed to contain the
  real Cloudinary link. The Netlify Blobs functions and the temporary `@netlify/blobs` dependency were
  fully removed as part of the pivot (package.json is back to zero dependencies).
- **Lesson for whoever picks this up next**: when a fix can't be verified end-to-end from this sandbox
  (usually anything behind real auth or requiring a live deploy), say so plainly rather than shipping a
  second unverified guess — especially once the user has already flagged frustration with back-and-forth.
  Prefer pivoting to an approach that *can* be fully tested here over iterating blind on one that can't.

### 2026-08-15 — Icon unification, sliding hero carousel, nav label renames
- Status: `[pushed - af76c5f and others same day, see `git log --oneline` around this date]`
- This entry predates this log's most recent AI session and is reconstructed from commit subjects only
  (no first-hand verification detail available to record): unified site icons into one Lucide-based line
  family (`af76c5f`); rebuilt the homepage hero into an always-forward sliding carousel with real banner
  art across several follow-up commits; renamed nav labels site-wide ("Reels"→"Reel Captions", "Home
  Page"→"Home", "YouTube Assets"→"YouTube", "Newsletter Assets"→"Newsletter") and added a Reel Captions
  showcase card to the login page (`2c72461`); made Reels caption pills square instead of rounded
  (`8f142c8`). The hero carousel later needed a real bug fix (blank banner after navigating away and back
  while autoplay was running unboundedly in the background — fixed 2026-08-17, `f286b54`) and a top-padding
  tweak on workspace cards (`5879ea0`) — both one-off, low-context fixes not otherwise detailed here.

### 2026-07-29 — Fix caption pill shape: word/pill boxes didn't actually look like pills
- Status: `[pending push]`
- Files touched: `reels.js` only.
- Bug (Suhail: "pill styling is not right"): confirmed visually via a throwaway QA harness (no auth
  code, same approach as always) with a real uploaded clip and both a short and a longer caption.
  Two separate rendering paths both drew what's supposed to be a "pill" as a shape that didn't read as
  one at all:
  - `drawAnimatedWordBox` (the per-word animated boxes used by all 5 caption styles — ES Word Pop,
    Karaoke Box Sweep, Broadcast Step, Punch Box, Snap Stack, since they all share this one function):
    hardcoded a 6px corner radius regardless of box size. At the actual rendered box height (~120px),
    6px is imperceptible — each word rendered as a near-rectangle, and consecutive words looked like
    disconnected bricks in a row rather than a cohesive pill/capsule shape.
  - `drawCaptionPills` (the fallback path for captions with no word-level timing): used a plain
    `ctx.fillRect` with **zero** rounding — not a pill at all. In practice this path is close to
    unreachable today (word timings get synthesized for any non-empty caption text in
    `getCaptionWordBoxes`), but fixed it anyway since it's clearly the same bug in spirit.
- Fix: both now use `roundRect(..., height / 2)` — a true capsule/pill shape. Also hardened the shared
  `roundRect` helper itself to clamp `radius` to `min(radius, width/2, height/2)`, since a naive
  `height/2` radius on a *narrow* box (single short word like "A" or "IS", width can clamp down to
  54px while height is ~120px) would make the capsule ends overlap into a lens/eye shape without that
  clamp — verified this specifically by testing a caption with several short words side by side.
- Verified visually: captured actual canvas pixels (not just code review) at multiple points during
  playback, before and after the fix, for both a short one-word caption and a longer multi-word one
  that wraps to two lines. Confirmed all words — including narrow ones — now render as clean rounded
  pills with no lens artifacts, consistent across styles (spot-checked ES Word Pop and Karaoke Box
  Sweep; the other 3 styles share the same box-drawing function so inherit the fix identically).
- Note on process: initially suspected the caption wasn't rendering *at all* (a sparse full-canvas
  pixel scan missed the small text region) — don't trust a coarse scan for "is anything drawn," sample
  the actual expected region, or better, just look at a real crop of the canvas.

### 2026-07-29 — Reconciled with a major Reels rewrite pushed by someone else; reapplied 2 of 3 fixes
- Status: `[pending push]`
- Files touched: `reels.js` only.
- Context: had a local, unpushed commit (`c534991`, since discarded — see below) fixing three things in
  the *old* stub-based Reels: the invisible-video seek bug, the prompt's team-name matching, and MP4
  export preference. Before pushing it, `git push` was rejected — `origin/main` had moved 15 commits
  past what this session's local `main` was based on. Someone else (unclear who/what — possibly Suhail
  directly, possibly another AI session picking up the `reels-handoff.md` next-steps list) had built a
  **substantially more complete Reels** in the meantime: real speech-to-text via a new
  `netlify/functions/es-video-intelligence.js` backend (Groq Whisper / OpenAI / ES MCP, with graceful
  fallback), a proper 4-step UI ("Reels Studio": Upload → Speech Recognition → Transcript Review →
  Brand Styling), SRT export, and more — a near-total rewrite of `reels.js`/`reels.css`/`reels.html`.
- Rather than merge a stale 3-line-conflict-prone patch over a rewritten file, checked each of the 3
  fixes against the new code before touching anything:
  - **Seek bug**: still present, same pattern, just renamed (`onVideoReady` → `onVideoMetadata`). Reapplied
    the same fix (non-zero seek offset + 1.2s timeout fallback).
  - **Team-name matching**: already independently fixed there, and arguably better than mine — theirs
    (`findBrandCandidates`) splits the prompt into words and matches against `sport + team + variation`
    combined, not just the team name alone. Did **not** reapply my version — theirs is what's live.
  - **MP4 export preference**: still missing (their export was WebM-only, but had gained something mine
    didn't have — merging the original video's audio track into the canvas capture via
    `createCaptionedExportStream`). Reapplied MP4-preference **on top of** their audio-merging logic,
    not by reverting to my simpler export.
- Reconciliation method: `git reset --hard origin/main` (safe — the discarded local commit is fully
  described here and in the prior entries, and is recoverable via reflog if ever needed; nothing
  uncommitted was lost since it was already committed before the reset).
- Re-verified both reapplied fixes against the **actual current** `reels.html`/`reels.js` structure
  (element IDs changed — `mapElements()` now maps a different set) using a fresh throwaway QA harness,
  same no-auth-code approach as before: real video renders after upload (seek fix confirmed), and
  export produces a genuine 15KB `video/mp4;codecs=avc1,mp4a.40.2` blob downloaded as
  `es-captioned-reel.mp4` (MP4 preference confirmed). Did not attempt to test the real transcription
  backend itself (would require hitting their live Vercel deployment / real API keys, out of scope for
  verifying these two specific fixes).
- **Takeaway for whoever reads this next**: check `git fetch && git log origin/main` before assuming
  local `main` is current — this repo is apparently being worked on by more than one
  session/person right now, and the "always give a local preview before pushing" rule doesn't cover
  "check if origin moved," which is a real gap this incident exposed.

### 2026-07-28 — Reels: fix invisible video on upload, add loading feedback
- Status: `[pending push]`
- Files touched: `reels.js`, `reels.css`.
- Bug (reported by Suhail: "I can't see it even if it's getting uploaded"): `drawFrame()` ran on the
  video's `loadedmetadata` event, which only guarantees known dimensions — not an actually decoded
  frame. `drawImage` on a video with no decoded frame yet paints nothing, so the canvas just showed its
  `#05070d` background fill with the placeholder text already hidden — i.e. nothing visibly wrong, just
  nothing there. There was also no feedback at all between choosing a file and (maybe) seeing it.
- Fix: after `loadedmetadata`, force `video.currentTime = 0` and wait for the `seeked` event (which
  browsers only fire once a real frame at that time is decoded) before revealing the canvas and drawing.
  Added a spinner + "Loading clip…" state in the stage from the moment a file is chosen until that first
  real frame lands, an error state if the file fails to load (bad format/codec), and the upload button
  now reads "Change Clip" once something's loaded (previously gave no indication a clip was active).
- Still unverified in-browser (same login-gate limitation as every prior Reels entry).

### 2026-07-28 — Reels UX rework: auto-generate + timeline, contextual prompt (not a tab)
- Status: `[pushed - 6f2c831, combined with the MVP entry below into one commit]`
- Files touched: `reels.html`, `reels.js`, `reels.css` (all uncommitted, layered on top of the entry
  right below this one — no separate commit boundary between them yet).
- Suhail corrected the first pass after linking [Riverside 2.0](https://riverside.com/blog/riverside-2-0)
  as a reference product. Changes made:
  - Removed the manual "add caption" form (text box + Sport/Team/color-swatch picker). Replaced with
    a single **Auto-Generate Captions** button. Since there's no real transcription backend yet (open
    question in the plan), generation is currently a **stub**: it chunks the clip into ~2.6s segments
    with placeholder text ("Caption 1 — tap to edit", etc.) at a neutral default color. This is
    explicitly not real speech-to-text — swapping in a real provider is the very next step once that's
    decided.
  - Added an Instagram-style **caption timeline**: segments laid out proportionally along the clip's
    duration, click to select, drag either edge (pointer events, no library) to retime. Selecting a
    segment reveals a detail card with the caption's **text and start/end time still manually
    editable** — that part intentionally stayed manual, matching how Instagram's own Reel editor works.
  - Removed the standalone "Prompt" tab entirely (was the 3rd tab). There are now only two tabs
    (Captions, Lower Thirds). A **contextual "restyle with a prompt" box** appears only once something
    exists to restyle: under a selected caption's detail card, or under a lower third once one's been
    placed/selected. It's now the *only* way to change color/position — the old manual Sport/Team/color
    dropdown and manual x/y position controls were removed in favor of prompt-only restyling (per
    Suhail: "edit those without manual intervention").
  - The prompt logic itself (team-name match via `brand-kit.js` for recolor, keyword match for lower-
    third position) is unchanged from the first pass — still a local heuristic, not Claude/MCP-backed.
- Re-verified after the rewrite: bracket balance in `reels.js`, and a full `getElementById` ↔ HTML `id`
  cross-check — no mismatches. Still unverified in an actual browser (same login-gate limitation as
  before; did not attempt to bypass it).
- Plan doc (`reels-workspace-plan.md`) updated with a note on this UX correction and the Riverside
  research, so the "why" isn't lost if someone reads the plan without this log entry.

### 2026-07-28 — Reels workspace MVP (new, uncommitted)
- Status: `[pushed - 6f2c831]`
- Files touched (all new, nothing existing removed): `reels.html`, `reels.css`, `reels.js`,
  `brand-kit.js` (new). Small edits to existing `index.html` (4th `frame-card` for Reels, nav
  dropdown entry, "3 design workspaces" → "4") and `how-it-works.html` (nav dropdown entry).
- Followed the plan in [reels-workspace-plan.md](reels-workspace-plan.md), decisions confirmed by
  Suhail: client-side render/export (canvas + MediaRecorder, no new backend infra) and placement as a
  4th workspace card.
- Built as its **own top-level page** (`reels.html`), not a route inside `index.html`'s shared
  canvas-editor SPA — that shared app (`.app[data-workspace]`, one canvas/state model across
  Instagram/YouTube/Newsletter) is a ~15k-line single file and a video timeline is a different enough
  UI paradigm that bolting it on risked destabilizing the existing workspaces. Matches how
  `how-it-works.html`/`dashboard.html`/`design-request.html` already sit outside that SPA.
- `brand-kit.js`: extracted the exact `BRAND_KIT` source verbatim out of `index.html` (163 teams across
  8 sports/leagues + 4 tennis-surface variations) into a standalone shared file so Reels' team-color
  picker reads the same real data instead of a duplicate/placeholder set. `index.html` was **not**
  changed to consume this file — it keeps its own inline copy for now, so this is a live duplication.
  Follow-up noted in the plan doc: point `index.html` at the same shared file so there's one source of
  truth, once this is confirmed stable.
- MVP scope implemented: single clip upload, playhead-based caption add/edit/delete with Sport → Team
  → color-swatch picker (reusing the real brand palette), 6 lower-third templates (Name & Title, Score
  Bug, Quote Strip, Team Matchup, Location Tag, Social Handle) placed at the current playhead and
  listed/deletable, and a prompt box that edits the **selected** caption/lower-third.
- Prompt box is explicitly a stub, not real AI: local heuristic only — regex-matches a team name
  against `brand-kit.js` for recolor, and keyword-matches top/bottom/left/right/center for
  repositioning. Every apply logs what it did (or didn't) understand. Real Claude/MCP-backed
  understanding is the next step (see plan doc §3) — needs a Netlify/Vercel function decision and API
  key, not done here.
- Export: `canvas.captureStream(30)` + `MediaRecorder` records a real-time play-through of the
  composited canvas (video + active captions/lower-thirds), downloads as `.webm` on stop/end. Not yet
  validated on a real clip — MediaRecorder browser support/quality on longer footage is a real risk
  flagged in the plan and still unverified.
- Auto-transcription is **not implemented** — captions are manually typed at the current playhead.
  Needs a provider decision (plan §7, open question 2) before wiring that up.
- Verification note: same login-gate limitation as `how-it-works.html` — couldn't get past
  Supabase auth locally (no Node/`netlify dev`), and per earlier guidance did **not** attempt to bypass
  the auth gate again, even for this brand-new unpushed page. Verified what's possible without a
  browser: bracket-balance check on `reels.js`, and a full cross-check that every `getElementById` in
  `reels.js` matches an id that actually exists in `reels.html` (no mismatches found). Everything else
  (does it actually record video, does the canvas render correctly, does the swatch/prompt UI work) is
  unverified until Suhail logs in and tries it.

### 2026-07-28 — fresh clone + baseline
- Status: `[no edits yet]`
- Cloned fresh from `https://github.com/essentiallysports-tech/essentiallysports-design-tools.git`
  into `/Users/suhailquraishi/Downloads/AI Meet/essentiallysports-design-tools`.
- Baseline commit: `f744cf8` — "Rotate the hero headline word, drop the hero image".
- Confirmed local preview works at http://localhost:8935 (login page shows current "Frameup" branding).
- **Rollback point: `f744cf8`** — this is "the version before" for the first push we make.

### 2026-07-28 — How It Works hero art + newsletter ticker + first-login redirect
- Status: `[pushed - 506e2cd]`
- Files touched: `how-it-works.html`, `how-it-works.css`, `login.html`,
  `assets/how-it-works/how-hero-bg.jpg` (new), `assets/how-it-works/logos/*.svg` (new, 10 files).
- Hero (`.how-hero--art`): added the "hands reaching" dot-matrix background image supplied by Suhail,
  compressed via `sips` (4.7MB → ~750KB), with a dark scrim gradient fading to `#05070d` so it hands off
  seamlessly into the strip below. Fixed a specificity bug where `.how-hero h1 { color: var(--how-ink) }`
  (defined later in the file) was overriding the new white-text rule — resolved with `!important`.
- Hero kicker copy: "FrameUp Workflow" → "Welcome to FrameUp".
- New `.how-brand-strip` section: an infinite-scroll marquee (pure CSS `@keyframes`, respects
  `prefers-reduced-motion`) directly below the hero, same `#05070d` tone. Carries the ES mark
  (`brand-logo-blue.svg` — blue box/white text, matches the nav) plus 10 real newsletter logos supplied
  by Suhail: Essentially CFB, Essentially Golf, Essentially Dunk, Essentially W (formerly "She Got Game" —
  renamed), Break Point, The Huddle, Steelers/Cowboys/Chiefs Huddle, Lucky Dog on Track. Logos keep their
  native corners (no border-radius), all normalized to the same height via `clamp()` so mixed aspect
  ratios don't stick up/down. Strip is full-bleed at any resolution via the `left:50%; width:100vw;
  margin-left:-50vw` break-out pattern, sizing scales with `clamp()` instead of fixed breakpoints.
- `frameup-intro__credit` byline: 3px gap added between the two lines; "Suhail Quraishi" → "- Suhail Quraishi".
- First-login routing: `login.html`'s create-account submit now sends new signups' confirmation email to
  `how-it-works.html` instead of `index.html` (`auth-callback.html` already honors `?redirect=` faithfully).
  Every login after that first confirmation already falls through to the existing default (`index.html`) —
  no extra "seen onboarding" flag was needed since the confirmation link only fires once per account.
- Hero loop effect: tried a scanline-sweep + flicker first, Suhail called it "absurd and childish" —
  replaced with a slow breathing glow (`filter: brightness/saturate` pulse, 4.8s ease-in-out, peak
  brightness 1.28/saturate 1.65) so only the existing blue dots pulse brighter, no moving overlay.
- Hero CTA: "Open a Workspace" → "Learn More", now scrolls to `#intro` (added that id to
  `.frameup-intro`) instead of linking to `index.html#frames`. Style switched from `--primary` (blue
  fill) to `--secondary` (white), with a scoped smaller/down-facing chevron (`.how-arrow--down`) — kept
  scoped so the shared `.ui-arrow-right` class used elsewhere on the site is untouched.
- Viewport fit: `.how-hero--art .how-hero-stage` has `min-height: calc(100svh - header - 64px)` so hero
  + ticker together fill exactly the first screenful at any resolution — ticker stays visible on load,
  no white from the section below shows pre-scroll. (Tried a dark-to-transparent fade at the top of
  `.frameup-intro` to soften that seam — Suhail wanted a hard clean edge instead, so that fade was
  reverted.)
- Kicker color: "Welcome to FrameUp" set to white (`.how-hero--art .how-hero-kicker`), scoped so the
  blue kicker color elsewhere is unaffected.
- `.claude/launch.json` port (8934→8935) was changed locally to avoid clashing with the sibling
  session's dev server on this machine — deliberately left **out** of this commit since it's a personal
  local-dev convenience, not a real product change.
- Verification note: this page is gated by real Supabase login, which can't run against the local
  `python3 -m http.server` preview (no Node/`netlify dev` available in this environment). Suhail verified
  visually by logging in himself and screenshotting back; every fix above was made in response to those
  screenshots, not independently confirmed by the assistant in-browser.
- **Rollback point: `506e2cd`** — current HEAD, pushed to `origin/main`. Previous rollback point was
  `f744cf8` if this whole batch needs reverting.

### 2026-10-31 — Dashboard metric range filter (1d/7d/30d/90d); "Stars of the week" ticker on Home (top 3)
- Status: `[pushed - see rollback point below]`
- **Dashboard range filter** (`dashboard.html`, `dashboard-ui-system.css`): a 1d/7d/30d/90d toggle above the
  four overview cards, reusing the charts' existing `.chart-range-toggle` markup/style. It drives
  "Exports · last N" and "Visitors · last N"; the other two cards became all-time totals ("Designs exported ·
  all time", "Visitors · all time") so the row doesn't double up. Choice persists in localStorage
  (`frameup.dashboard.metricRange`), default 1d (same numbers as before). "Visitors this month" (calendar
  month) was replaced; the now-unused `isThisMonth()` was removed. Visitor counts are people whose last-seen
  falls in the window (same method as before, just a variable window).
- **Stars of the week ticker** (`app-shell.js`, `es-ui.css`, new migration
  `supabase/migrations/20261031120000_add_frameup_star_user.sql`): shows the top 3 people by exports (all
  workspaces) in the rolling last 7 days — Suhail first asked for one star, then "stars of the week" with 3 names. First built for every page; Suhail then asked for **Home only**
  (`index.html#frames`) — it loads only on the main `index.html` and hides/shows on `hashchange`, so it's
  gone on the editor routes that share that file. Design (after "design can be much better"): sports-broadcast
  style — 40px ink (`#0e1014`) strip, a fixed slanted brand-blue "🏆 Stars of the week" tag on the left, then a
  scrolling loop of #1/#2/#3, each with rank, initials avatar, name in
  Roboto Condensed caps and count — ringed/coloured gold, silver, bronze; diamond separators; faded edges, pauses on hover, static under reduced motion. Under
  600px the tag shortens to "Stars". (A "Last 7 days" pill was tried and dropped at Suhail's request.) Editor height calc subtracts `--es-ticker-h` (0 unless
  the ticker is showing).
- Data: new SECURITY DEFINER RPC `get_frameup_star_user(p_days)` (returns up to 3 rows), same model as the gallery RPCs — approved
  ES users only, returns just a display name + count (never emails), windowed on `created_at` (not
  `metadata.exportedAt`, see the gallery date fix). Cached 10 min in sessionStorage. If the RPC errors or
  nobody exported, no ticker renders. **Suhail applied the migration to production Supabase himself via the
  SQL editor on 2026-10-31** and confirmed the ticker working before the redesign. The top-3 change (`limit 1` → `limit 3`, same
  columns) was **re-run in the SQL editor by Suhail on 2026-10-31**.
- Cache-busting: `app-shell.js` / `es-ui.css` → `?v=20261031-ticker1` on all 11 app-shell pages,
  `dashboard-ui-system.css` → `?v=20261031-range1`.
- Verified: `node --check app-shell.js` and the dashboard inline script parse clean. Ran the real
  `app-shell.js` + `es-ui.css` locally with a stubbed Supabase client: renders on `#frames`, hidden on
  `#instagram`, back on `#frames`; name formatting, singular/plural, caching, RPC-error → no ticker, 375px with
  no horizontal scroll. Dashboard range filter not seen in-browser (login-gated).
- **Not in this push**: separate local Listicle Type 2 / Infographic 1 work stays unpushed until Suhail
  approves it; it gets its own entry when it ships.
- **Rollback point: `1afec65`**.

### 2026-11-11 — Editor basics: autosave, reopen designs, template picker, export check, spell check, What's new, shortcuts
- Status: `[local, awaiting "push"]`
- Asked for: "check what basics we're missing … go all in, work cleanly with a checklist, utter safety".
  Working checklist: `project-docs/basics-checklist.md` (local). Feature guide: `project-docs/editor-basics.md`.
- New files: `frameup-autosave.js`, `frameup-designs.js`, `frameup-templates.js`, `frameup-extras.js`,
  `assets/template-thumbs/*.webp` (28), no database migration.
- Changed: `index.html` (render hooks for autosave, export capture, export check + Copy link check,
  spell check attributes, export options, "New" tag in dropdowns, Recent + options buttons),
  `dashboard-data.js` (design copy goes to the cloud record only; `fetchGalleryDesign`; Gallery asks for
  every workspace and falls back), `gallery.html` (workspace filter, landscape thumbs, Open in editor),
  `app-shell.js` (What's new), `design-tokens.css` / `es-ui.css` (styles), `frameup-spec.js` (Generate
  "Edit" waits for the restore and uses an empty slide). Cache-busting bumped on every page that loads them.
- Fixed on the way: the export "still loading" check looked at the Newsletter template while exporting
  from Social Media; Pill colour swatches now follow a brand change (earlier today).
- Verified locally: restore of every workspace incl. photos and widget forms; broken-save recovery; Start
  fresh; export check on 9 newsletter assets + Social/YouTube; reopen from Recent and from Gallery; shared
  copy (8 KB, no files); picker on desktop and 375 px; What's new dot; shortcuts; export options; dark theme;
  every page console-clean; 476 renders across all brands error-free; 32 designs pixel-identical to the
  previous version (remaining differences are the browser's own image cache/anti-aliasing, reproduced in
  the old version too).
- Gallery stays Social Media only (Suhail, 2026-11-11): no database change. Reopen works for posts exported on the same browser.
- "New" badges made uniform: picker, dropdowns and What's new use the sidebar's .es-badge--new; Locked / Current tags match its size.

### 2026-11-11 — Round 2: icon family, panel sizes, Content · Photos · Style, ⌘K templates, Jump back in, names, phone menu, ESPN logos
- Status: `[pushed]`
- Icons: stroke 1.8 everywhere (15 files + icon CSS). Right panel: `editor-polish.css` (44 / 36 / 40 px system, desktop).
- Phase 4: ⌘K palette sources (`FrameUpShell.addPaletteSource`), Home "Jump back in" (`#home-recent`).
- Phase 3: inspector tabs Content · Photos · Style (`STUDIO_SECTION_TABS`, `data-studio-tab`); ES Image Pool inside Photos; empty tabs hide.
- Phase 5: phone menu from `NAV` (`buildMobileNav`); dead `.studio-rail` / `.studio-panel-head` CSS removed.
- Template names: Section Header (Left / Centred), Video FI (Play Button), Tag FI (Corner Label), Trivia, Headline List (Big Numbers / Simple).
- ESPN 500px team logos resized to 240px for the listicle placeholders (Suhail approved the download).
- Verified: 476 renders error-free, all pages console-clean, desktop + phone. Details: project-docs/editor-basics.md.

### 2026-11-13 — Generate: prompt caching, backup-AI spend tracking, dashboard label fix
- Status: `[local, awaiting "push"]` (nothing committed). Files: `netlify/functions/_ai-gateway.js`,
  `netlify/functions/es-generate.js`, `netlify/functions/trend-design.js`, `dashboard.html`.
- Ask (Suhail): make Generate the hero — best designs in our style (Generate + Trend angles), an engine that
  learns from mistakes, routes models by task level, and a Dashboard that tracks every AI spend. Only ~8% of the
  weekly Claude budget was left, so this is the small, safe first slice; the rest is planned below.
- Also: removed Generate's four dead page-level icon sizes (`generate.html`) and added `.gen-card__actions .es-icon-btn`
  to the compact-control icon list in `design-tokens.css` (32px buttons → 16px icons, others 18px), from the
  `improve-ui` audit; `design-tokens.css` link bumped to `?v=20261113-genicons1` on generate.html only.
- Done:
  1. **Prompt caching.** `buildPrompt` now ends its unchanging part (rules, templates, model answers) with
     `PROMPT_CACHE_BREAK`; `chat()` splits there (`splitPrompt`) and sends that part as a cached `system` block
     (`aiText({ system, cacheSystem: true })` → `cache_control: ephemeral`). Groq/backup calls strip the marker
     and get the same text as before. `anthropicCall` retries once without the cache hint if the Gateway
     returns 400. The "Plan up to N designs" count moved after the break (`Return up to N designs.`) so the
     cached prefix is identical for every request (including "Again").
  2. **Backup AI is now tracked.** New `logBackupCall()` in `_ai-gateway.js`; Generate's Groq/OpenAI fallback
     and Trend Design's Groq/OpenAI fallback log rows as `generate-backup` / `trend-headlines-backup`
     (model `groq/<model>`, tokens recorded, cost 0 while Groq is free tier). No schema change.
  3. **Dashboard labels.** `AI_FEATURE_LABELS` now maps the real feature names (`generate-photo-pick`,
     `generate-scene-image`) plus the two new backup features.
- Verified (no Node here, so in the browser): all three function files + dashboard scripts parse; with a mocked
  network, `aiText` sends `system` as `[{text, cache_control}]`, retries as a plain string on a 400, and costs
  cache reads at the cache-read price; `splitPrompt` splits correctly and passes through un-marked/multi-message
  prompts. NOT verified live: real Gateway caching (needs a live, logged-in Generate run — check that
  `cacheRead` tokens appear / cost per click drops), the Dashboard rows (login-gated).
- Still untracked: transcription (`es-video-intelligence.js`: Groq Whisper, OpenAI transcribe, ES MCP) and the
  ES MCP "think" path — need audio-seconds + a `track` through that handler.
- **Plan for the rest (not started)**: (1) usage table columns (request id, provider, workspace, template,
  tier, fallback reason, cache tokens, audio seconds) + SQL aggregation functions/indexes + dashboard range
  picker, daily trend, per-request drill-down, CSV, editable budget/alerts; (2) model router — Light
  (`openai/gpt-oss-20b`) / Main (Haiku 5.5) / escalate to Sonnet 5.5 only when repair fails or on a "best
  quality" click, `pickTier()` from brief shape/research size/retries, shared response cache, "Again" skips
  research, A/B gpt-6-luna / deepseek-v4.1-flash / qwen3.8-flash on past briefs before any swap; (3) learning
  loop — `frameup_generate_events` table (request id, per-card id, shown/exported/edited diff/Again/thumbs/
  validation failures/trend origin) + distilled "lessons" injected after the rules (keep lesson text in the DB,
  not the repo — it's public); (4) hero features — Trend angle/traffic/source links in the brief, parallel card
  rendering, per-card refine-by-chat, widget auto-fill from article links, more formats.
- Models (Gateway list, USD/1M in/out, 2026-11): Haiku 5.5 0.10/0.50 (current main), Sonnet 5.5 2/10,
  gpt-oss-20b 0.03/0.14 (light), gpt-6-luna 0.10/0.50, deepseek-v4.1-flash 0.30/1.20, qwen3.8-flash 0.15/0.47,
  flux-3-image-klein $0.009/image (current), recraft-v4.1-flash $0.007/image.
- Also noted: a read-only `improve-ui` design audit of the Generate page was run as a separate agent (no files
  changed); its findings go to Suhail for selection.
- **Rollback point:** current `origin/main` HEAD at the time of the push.

### 2026-11-13 — Generate: keyboard focus, steady progress spinner, download feedback (interaction + UI-engineering review)
- Status: `[local, awaiting "push"]`. File: `generate.html` only.
- From a read-only review of the Generate page against the supplied `interaction-design` and
  `frontend-ui-engineering` guidance (FrameUp's own rulebook took precedence; nothing new invented):
  1. **Focus no longer lost.** New `restoreFocus()`; after results render focus goes to the first card's Edit button
     (or Generate if none), and Download / Try again return focus to their button after re-enabling. Picking a photo
     or making a scene image re-focuses the same thumb / Scene button after the panel re-renders (it used to drop to
     `<body>`). Only acts when focus was actually lost, so it never steals focus the person moved elsewhere.
  2. **Progress spinner steady.** The "Generating…" rows were rebuilt every 500 ms, restarting the spinner mid-turn;
     they now rebuild only when the step changes and each tick only updates the seconds.
  3. **Download feedback.** The button shows the existing `.gen-spinner` while exporting and the status line says
     "PNG downloaded." for 3 s, then restores the results summary.
- Not done: dark-mode override colours in generate.html (:124-137 area) that restate tokens — needs a rendered
  before/after dark check.
- Verified (browser, mocked API): page scripts parse; spinner node identical across ticks, seconds update, focus
  returns to Generate after a failed run; photo pick keeps focus on the same thumb. Not verified: real Download /
  Scene button flows (need a logged-in session), screen-reader announcements.

### 2026-11-13 — Full FrameUp UI/UX pass, micro-motion, long inspector menu, Layers collapse, Tweet team colours
- Status: `[pushed to main on Suhail's "push"]` (worked on branch ui-pass/uipro-frameup).
- **UI/UX Pro Max skill**: security-reviewed (ui-ux-pro-max-cli v2.15.0: default `init --ai claude` copies bundled
  files, no network, no install scripts, no hooks/settings). Only the core skill was copied to
  `.claude/skills/ui-ux-pro-max/` (68 files, local Python search, no network). The 6 sub-skills were NOT installed
  (`design` loads `.env` and calls Gemini/MUAPI/AtlasCloud; `brand` sync writes design-tokens files; `ui-styling`
  runs shadcn). Used as reference only; FrameUp's rulebook stayed the source of truth.
- **Audit fixes (≈60 findings, 4 batches)**: focus rings restored where `outline:none` beat the global ring
  (navbar icons, Jump back in, toggles, feedback cards, prompt box, chips, menus); 44px tap targets on coarse
  pointers; keyboard support (custom select arrows/Home/End/Escape, inspector tabs, ⌘K palette ARIA, hero dots);
  dark-mode fixes (reset-password inputs, AI spend panel, login); radii/labels moved to tokens
  (`--es-radius-control`/`--es-radius-container`, field-label tokens); icon sizes (logout 28px, prompt chip remove
  16px); request-list Status/Assignee menus no longer clipped (dashboardViewEnter keyframe ends on
  `transform:none`); Design Request has a real page header; swatches are buttons with `aria-pressed`.
- **New today on top of the audit**:
  1. `es-motion.css` (new, linked after es-ui.css on every shell page): press feedback on icon buttons/chips/nav/
     search/cards, a one-time chip pop, active nav pill settle, unread-dot pulse (3×), short cascade on card grids
     (Home, Jump back in, Gallery, Generate results), image drift on card hover, "Create Now" arrow nudge, Generate
     sparkle turn. All inside `prefers-reduced-motion: no-preference`; hovers inside `(hover: hover)`; entrances
     use fill-mode `backwards` so no transform is left behind. Legacy cta-hover.css classes untouched.
  2. Sidebar: 4px between nav rows; the native "Generate" tooltip only shows in the collapsed rail
     (`data-tip` → `title` in `setCollapsed`). Collapsed rail: 8px side insets, full-size expand button, centred
     account avatar, more air at dividers.
  3. Editor undo/redo/history float to the right of the Layers column instead of over the "LAYERS" heading.
  4. **Layers panel collapse** (index.html): button in the Layers header, 48px rail when collapsed, remembered in
     `localStorage['frameup.layers.collapsed']`.
  5. **One long inspector menu on desktop** (≥901px): `setStudioInspectorMode` keeps
     `body[data-studio-inspector="all"]`; the Content/Photos/Style tab bar is hidden; order is Export + Post Type →
     folding sections (Content, Photo Layers, Text Placement, Brand & Colors) → photo tools → ES Image Pool
     (editor-polish.css unwraps `.studio-control-dock` with `display:contents`). Requests for a tab
     (`'ai'`/`'image'`/`'style'`) scroll to that block. Canvas image editing is allowed in "all".
     Phones keep their bottom tabs. `scripts/test-image-controls-contextual.mjs` updated to the new rule.
  6. **Tweet / X Post team colours**: the colour card (Sport, Team, Pill & Text) now shows for `twitter-quote`
     (removed from the hide list in JS and CSS); its headline pill already used `state.pillPalette`.
     Multiple Tweets still hides it (no pill).
  7. `logUsage` in `_ai-gateway.js`: `authConfig()` moved inside the try (fixes test-es-generate-flow; production
     robustness — tracking can never break a feature).
- Cache keys: changed assets bumped to `?v=20261113-uipass1/2/3`, `es-motion.css?v=20261113-motion1`.
- Tests (on the exact pushed files): 21 pass / 7 fail. All 7 failed before this work (auth-security, canvas-action-dock, color-swatch-states,
  newsletter-header-options, reels-transcription, check-dashboard-ui and check-site-chrome both pin old cache keys).
- Not verified: Dashboard with real data (needs login), screen readers, Safari. Left alone: Suhail's uncommitted
  Listicle Type 2 / infographic work in index.html, listicle-type2-data.js and its tests.
- Open choice: settings/profile field labels use the 13px field-label token; the dashboard rule asks ≥14px.
  8. **Clean right menu (beehiiv-style)**: Export / settings / Copy link row is sticky; Post Type sits 16px below
     it; Sport is a dropdown like Team (was 10 chips); the swipe-arrow toggle and the photo block are flat rows, not
     boxes; ES Image Pool shows title + search only until there are results; quieter field hints.
  9. **Final sweep fixes**: canvas bottom bar may wrap to 2–3 rows on 1024–1300px screens (old fixed 54px height
     hid Upload / slide arrows); Layers column dark in dark mode; How It Works phone "On this page" strip fits the
     16px gutter with a fade edge. Overflow/clipped-text sweep of every page at 1440 / 820 / 375 px came back clean.
- Pushed without Suhail's local Listicle Type 2 column toggles / Infographic 1 work (index.html hunks,
  listicle-type2-data.js, its tests and its log entry stay local, uncommitted).
- **Rollback point:** `main` at 736ce0b (the commit before this UI pass).

### 2026-11-17 — FrameUp tours: Welcome offer, page tours, Tours picker, automatic What's new tour on every update
- Status: `[branch feature/frameup-tour, not pushed; owner review first]`, rebased on `0443bbb` (Video Ads v2,
  Generate format cards, AI usage card, quiet focus, UI Library).
- Asked (Suhail): "the best possible tour of FrameUp; whenever we push a new update, it should automatically reflect
  as a new tour", then "keep options to skip as well, a nice tour experience, make it look the best."
- New: `frameup-tour.js` + `frameup-tour.css` (vanilla spotlight engine: soft rounded cut-out that glides between
  targets, card with a Lucide icon tile, Roboto 600 title, step dots, "Skip tour" on every step, Back / Next with the
  es-btn system, Esc always exits; top-layer popover, focus trap, aria-live, reduced motion, dark, bottom-docked on
  phones; multi-page resume via sessionStorage; missing targets skipped; never runs inside iframes),
  `tours/tours.js` (Welcome, Generate, Trends, Video Ads v2, Editor; targets checked against today's markup),
  `tours/updates.json` (release notes, newest first; today's "Video Ads v2, Ask AI and tours" note),
  `tours/updates.js` (comparison, generated tour, corner card, deploy check), `tours/tour-launcher.js` (Welcome
  offer: new people get a small "Take the tour / Not now / Don't show again" choice, existing people a corner card
  once; "Tours" picker in the profile menu, "?" buttons, What's new "Show me" + Tours, ⌘K), `api/version.js` +
  `netlify/functions/version.js` (signed-in only, live commit sha + subject), `scripts/add-release-note.mjs`,
  `scripts/test-tour.mjs`, `project-docs/release-tours.md`.
- Changed: `app-shell.js` — WHATS_NEW moved to `tours/updates.json` (fetched with `cache: no-cache`), What's new
  panel unchanged otherwise, fires `frameup:whatsnew-open`; NAV groups got ids `create`/`work`/`help` (sidebar
  classes for tour targets). All 13 app-shell pages (incl. index.html, include lines only) load the tour CSS +
  4 scripts right after app-shell.js. app-shell.js's own `?v=` was not bumped (files are served must-revalidate).
- Release workflow: `node scripts/add-release-note.mjs`, edit, remove `"draft": true`, push. See release-tours.md.
- Verified locally (auth stripped in a scratch mirror, headless Chrome): Welcome offer (Take / Not now / Esc /
  Don't show again, new and existing person), Welcome end to end Home → editor → Generate → Video Ads, Skip tour and
  Esc at every step of the Generate and Video Ads tours, keyboard only, replay from the Tours picker (navigates to
  the tour's page), What's new toast → generated tour across pages, light/dark, 1280 and 375.
  Not verified: real login (ESAuth session key), the AI usage step with real data, `/api/version` on Vercel,
  Safari/Firefox, screen readers.

### 2026-11-20 — Generate v3 (C, gen-director): a smarter art director for composed sets
- Status: `[branch feature/gen-director, not pushed]`. Parallel with gen-looks (A) and gen-imagery (B).
- Asked (Suhail): sets an ES senior designer would ship; fix the live golf set (coverage counts as stats, "2027" as the
  hero number and repeated in the headline, "2027 SEASON WHY FANS", three dark designs, no cut-out of a named star),
  and fix each failure CLASS for every brief and sport.
- `_composer.js`: content sense (coverage counts and years/dates/identifiers are never stats; labels cut at the next
  sentence; ratios "14 of 15", ordinals "4th MVP", ranks "No. 1" as facts; Trends coverage meta stripped), stat weights
  pick the hero, code headlines never chopped before their number, scene-based "say it once" check, ES families
  (stats / cover / quote / grid / listicle / bar-graph / lifestyle / extra, from the ES Figma board) with one per family,
  tones (`input.tone`: light / paper / vivid / dark / duotone / editorial / esblue) mixed light and dark, a cut-out-led
  design for a named star, image-led sets, empty-area check (3x3 cells) with a swap, set scorecard `plan.review`.
  Art director: Haiku first, Sonnet once if the plan is thin (`GENERATE_ART_DIRECTOR_MODEL`). Judge: rubric adds
  image / labels / stats and a set `toneVariety`; fixes map to assistant ops (palette flip, remove, text, assist).
- `_creative-memory.js`: topics stat-meaning, label-sense, duplicate, tone-monotone, no-cutout, image-weak; 7 house
  lessons (seeds) under their own heading in the director and judge prompts.
- Tests: `scripts/test-gen-director.mjs` (23 briefs, 8 sports, every class asserted), `test-generate-creative.mjs`
  updated for the say-it-once rule. Suite: only the 7 baseline failures.

### 2026-11-27 — Reels v4 (AI lane): script-first director, critic, learning loop
- Status: `[branch feature/reels4-ai, not pushed]`. Lane AI of reels4-contract.md.
- Owner decision (mid-lane): the person writes the script; the AI never writes or rewrites the voiceover.
- New `netlify/functions/_reel-director4.js` (re-exported by `_reel-director.js`): the script is cut into segments
  by code; the model (Haiku, Sonnet only when weak) only picks where each beat starts and what it shows (chapters,
  headline with one *word*, media kind + subject, module per beat with numbers from script + sources, stamps, tags,
  yourCall close). Every beat's vo is rebuilt from the script, so it is word for word by construction.
  `scriptToV4` = the same chapters by code ($0, AI off / free mode / fallback). Reference reels reach the prompt as
  structure only (QA's `scripts/fixtures/reels4/reference-plans.json` when present, else 6 built-in shapes).
  `critiqueV4` (Haiku, cached 30 min): scores hook / oneIdea / mediaWords / moduleClaim / pacing / close, applies
  safe fixes (headline, stamp, tag, media kind/subject, drop module, close), never the vo; script edits are notes.
  `draftScript`: the small "Need a script?" helper.
- New `netlify/functions/_reel-lessons.js` + client `reel-feedback.js` (`window.ReelFeedback.log`): feedback rows,
  daily distillation (code summary, hash-skip, one Haiku call) into `frameup_reel_lessons`; top lessons go into the
  director and critic prompts. The job rides the `ai-budget-watch` cron (two-cron rule) and an admin button.
- `reel-maker.js`: plan v4 (`v: 4` or a v4 esStyle; `script` required), revise v4, `critique`, `script-draft`,
  `feedback`, `lessons` (admins). `_ai-gateway.js`: FEATURE_NAMES only. `ai-budget-watch.js`: soft-fail lessons call.
- Migration written, NOT run: `supabase/migrations/20261130120000_frameup_reel_feedback.sql`.
- Tests: `scripts/test-reel-director-v4.mjs` (24, AI and fetch mocked). Not yet in `npm run test:reels`.
