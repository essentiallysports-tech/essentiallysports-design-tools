# Social Media template audit (2026-12-04)

Branch `suhail/audit-social-templates` (off origin/main 70049d6). Every Social (workspace `instagram`)
template in the Post Type dropdown: 17 templates. Each was filled through Design from a brief's own
apply path (`FrameUpBriefApply.applyNow`, the fields checked by the real checkers in
`frameup-brief-core.js` / `es-generate.js`) with realistic sports content, exported at 1080 x 1350
in headless Chrome (no AI, no Supabase, the ES Image Pool and headshots stubbed), and every drawn
word measured (off canvas, 50px safe margin, overlaps, fonts). Screenshots:
`.claude/shots/audit-social-<template>.png` (git-excluded) and `audit-social-editor-light|dark.png`.

Severity: **High** = wrong content or a broken asset on exported posts; **Medium** = a guideline
miss, a wrong pick or a missing feature people will hit; **Low** = polish / judgement.

## Fixed on this branch

| # | Fix | Files | Export change? | Test |
| --- | --- | --- | --- | --- |
| F1 | `assets/logos/nba/mil.webp` was a **0-byte file** since 2026-11-17: the Milwaukee Bucks showed initials (Ranked List / Rankings Table) or no logo (Player Stat Line, Team Record, Stat Table, Power Rankings Grid, logo picker). Replaced with the library's own `mil-dark.webp` (the full-colour Bucks head, readable on light and dark). | `assets/logos/nba/mil.webp` | **Yes, intended**: Bucks designs now show the Bucks logo. Nothing else changes. | `test-logo-library.mjs`: every vendored logo is a real WebP (RIFF/WEBP header) |
| F2 | Two players with the same **2-3** stats on one line ("LeBron 27.1 PPG 7.4 RPG 7.3 APG, Jordan 30.1 PPG ...") were read as ONE player's stat line: the brief offered Player Stats / Player Stat Line and dropped the second player. Now they are stat rows: the **Stat Table** leads (both players, the brief's own labels as columns). Exactly 4 shared stats stay the Head-to-Head; one player's two games ("he had ...") and different labels per player are unchanged. | `frameup-brief-core.js` `readStatRows` | Only which template a brief picks | `test-social-template-audit.mjs` §1 |
| F3 | A headline with bullet facts where one bullet holds a record ("- The Rams are 6-6") led with **Team Record / Score** ("It has a score or record") instead of the bullet card. A record in a bullet no longer makes the post a result; a record in the headline still does. | `frameup-brief-core.js` `readOneAsk` | Only which template a brief picks | `test-social-template-audit.mjs` §2 |
| F4 | **Long Quote** from a brief kept the template's default name tag **"BY ES STAFF"** under a player's words (a misattribution). The speaker from the brief now goes on the name tag (the full name when the design's subject has the same surname); a brief with no named speaker leaves the tag as it was. Updated 2026-12-10 (branch suhail/long-quote-speaker): `setLongQuoteName` is gone; `frameup-brief-apply.js` passes the brief's speaker as `fields.speaker` and `frameup-spec.js` `applyNameTag` sets the tag. A new design with no named speaker gets the default BY ES STAFF back (a name from an earlier quote never stays); an edit of a Long Quote keeps its name. | `frameup-brief-apply.js` `speakerOf`, `frameup-spec.js` `applyNameTag` | **Yes, intended**: brief-made Long Quotes print the speaker instead of BY ES STAFF. Editor template code untouched (index.html exports byte-identical for the same state). | `test-social-template-audit.mjs` §3 |
| - | Cache key: `frameup-brief.js?v=20261204-audit1` in index.html (it loads `-core` / `-apply` at its own key). `test-qotd-brief.mjs` (was failing on origin/main: it pinned the 2026-12-01 key) and `test-reload-banner.mjs` accept the later keys. | `index.html`, 2 tests | No | `test-social-template-audit.mjs` §4 |

## Cross-template findings (not fixed: judgement calls or other owners' files)

| # | Finding | Templates | Severity | Proposed |
| --- | --- | --- | --- | --- |
| X1 | **Fonts vs the owner rule of 2026-12-01** (`es-guidelines.js` font-family: "Acumin Pro Condensed Black for all artwork text ... no Roboto"). Roboto Condensed is drawn on: Two-Person Quote context lines; Head-to-Head first / last names; Rankings Table column headers; Ranked List subtitles; Timeline bullet rows. Roboto on the tweet cards (they copy the X look, a fair exception). The templates follow their Figma, so this is a rule-vs-template conflict. | double-entity-quote, stats-double-ent, listicle-type-1, listicle-type-2, asap-template-1, twitter-* | Medium | Owner decides: either exempt the classic Figma templates in es-guidelines, or switch those layers to Acumin (an intended export change to 5 templates). |
| X2 | **Team-colour text on the light list look**: the row accent is the team's primary, used for text and rank boxes even when it is light. Lakers gold subtitle on the grey paper (~1.4:1) in the Ranked List; Rams gold rank box with a white number (~1.5:1) in the Rankings Table. Power Rankings already picks black / white by contrast. | listicle-type-1, listicle-type-2 | Medium | Use the contrast pick Power Rankings uses (or the team's secondary) when the accent is under 3:1 on #E8E8E8. Ranked List rows are being changed by another session: hand over. |
| X3 | `TEMPLATES[...].photo` is `false` for templates that do draw photos: Two-Person Quote and Head-to-Head (a photo per person), Multiple Tweets (an optional blurred backdrop), Three-Up and Stat Table (their own slots). So **Swap photo** is hidden on them (`frameup-brief.js` `hasPhoto`), Edit with AI offers no "Different photo" chip, and a brief that only fits these never searches for a photo up front. | double-entity-quote, stats-double-ent, twitter-multi, three-up, stat-table | Medium | A separate `photos: 'two' | 'slots' | 'backdrop'` flag for the Swap / chip logic, so `photo: true` keeps meaning "one main photo that must not be blank" for `needsPhoto`. **Done 2026-12-04 (branch suhail/brief-photo-slots)**: `photos` flag + `photoKind` in frameup-brief-core.js; Swap photo: a Top / Bottom menu ('two'), the row / panel ES Image Pool picker ('slots'), each photo then none ('backdrop'); the chip follows; Edit with AI photo searches allowed on 'two' / 'backdrop'. Still open: the up-front photo search (brief-design.js `wantsPhoto`, not touched). |
| X4 | Edit with AI chips (`frameup-brief-edit-core.js` `suggestions`, report only): "Team colours" and "Darker" are offered on templates whose colour card is hidden (Rankings Table, Ranked List, Stat Table, Bullets + Photo, Three-Up, Power Rankings Grid, Multiple Tweets), where they change nothing visible; "Shorten the headline" is offered on Player Stat Line, Team Record and Two-Person Quote, which have no headline; there is no "Use the stat table" / "Use the head-to-head" switch between the two-player stat templates (only Player Stats -> stat line, Ranked List <-> Rankings Table). | many | Low | Gate the colour chips on a PALETTED-template set; drop "Shorten the headline" where there is no headline; add the two-player switch. |
| X5 | Size packs (`frameup-size-pack.js`): only Cover re-lays out; every other Social template is "Fitted" (whole post on a blurred backdrop) for square / story / X / YouTube. Honest and never cuts text, but list templates look small in 16:9. | all but cover | Low | Add templates to `RELAYOUT_POST_TYPES` one at a time after a browser check per size. |
| X6 | Logo files are served without a `?v=` key; a browser that cached the empty `mil.webp` keeps it until revalidation. | - | Low | None needed on Vercel (ETag changes on deploy); note only. |

## Per template

Columns: Guidelines (pills, logo, safe area, colours, type), Context (brief mapping and pick),
Features (team colours, photo, swap, chips, carousel, sizes, undo / autosave), Rendering.
Undo, autosave, carousel slides, safe-zone overlay and size packs are editor-wide and work on every
template (tpl4 undo / autosave is checked by `check-social-templates-4.mjs`; the others were not
re-checked here).

### Cover Image (`cover`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK | Pills Acumin Black, team highlight text on the team colour, staggered, ES mark top-right, mist in team colour, all text inside 50px. | - | - |
| Context | OK | A plain headline brief picks Cover (score 1, always last-resort). Pills 2-20 chars, 1-4 lines, never cut mid-word (`chunkWords`). | - | - |
| Features | OK | Team colours, photo + swap, chips (bigger headline, text to top, team colours, darker, carousel), the only template that re-lays out in size packs. | - | - |
| Rendering | OK | No clipping or overlap. | - | - |

### Quote (`quote`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK | Acumin Black pills, quote marks, wordmark bottom, logo-top layout option. | - | - |
| Context | OK | A short quote leads with Quote, a long one with Long Quote; "he/his" quotes are refused (the template shows no speaker). | - | - |
| Features | Issue | The optional **Name** pill (`state.quoteName`) is never filled from the brief or Generate, even when the brief names the speaker. | Proposed: fill it like the Long Quote fix (F4) if the owner wants named short quotes (adds a pill: an export change). | Low |
| Rendering | OK | - | - | - |

### Long Quote (`long-quote`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK | Quote card, name tag, wordmark bottom, inside the safe area. | - | - |
| Context | Fixed | Name tag read "BY ES STAFF" on every brief / Generate long quote. | F4 (brief path). Generate fixed 2026-12-04 (branch suhail/long-quote-speaker): the writer returns `speaker` (`writerShape`), kept only when the brief or research names that person (`quoteSpeaker`: the brief's own attribution wins unless the writer gives more of the same name; with no attribution, only the run's own person); a Generate Long Quote naming nobody is skipped, and the Generate page says to name the speaker. Both paths set the tag in `frameup-spec.js` `applyNameTag`. | High |
| Features | Fixed | A name typed for one quote stays for the next Long Quote made from a brief with no named speaker. | Fixed 2026-12-04: a new brief / Generate design with no speaker gets the default tag back; an edit of a Long Quote keeps its name (`ctx.edit`, `spec.keepName`). | Low |
| Rendering | OK | Letter-by-letter drawing (tracking) reads as overlaps to the measurer; visually clean. | - | - |

### Two-Person Quote (`double-entity-quote`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | Issue | Quote text, name and context start at x 29-34, inside the 50px safe area (Figma layout). No ES mark or wordmark at all (`NO_ES_MARK`, by design). Context line in Roboto Condensed (X1). | Owner decision (both are the Figma's choices). | Medium |
| Context | OK | Two quoted speakers pick it (score 8); quotes 4-48 chars, names 2-26, context 0-60. | - | - |
| Features | Fixed / Issue | A side with no photo printed a flat grey block (bottom-left, a third of the post); a photo whose person matched neither name went to side A. Swap photo hidden (X3). | Fixed 2026-12-04 (branch suhail/two-side-standin): an empty side draws an ES initials card (`index.html` `drawDoubleEntityStandIn`); an unmatched photo stays off both sides (`frameup-brief-apply.js` `setTwoPhotos`). X3 open. | Medium |
| Rendering | Fixed | The grey block above (`audit-social-double-entity-quote.png`) is now the initials card. | See Features. | - |

### Player Stats (`stats-single-ent`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK | Team mist, team-colour stat column, headline pill, ES mark top-right. | - | - |
| Context | Issue | A brief with exactly 3 stats ("31 PTS, 14 REB, 12 AST") leads with Player Stat Line (8.5) over Player Stats (8), though the stat line's own purpose is "4 or more stats". `frameup-editor-assist.js` suggestTemplates adds the extra weight. | Proposed: drop the stat-line bonus in `suggestTemplates` when the brief has 3 stats. | Low |
| Features | OK | Team colours, photo, swap, "Use the stat line" chip. | - | - |
| Rendering | OK | - | - | - |

### Head-to-Head Stats (`stats-double-ent`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | Issue | Names in Roboto Condensed (X1). | - | Medium |
| Context | Fixed / Issue | Takes exactly 4 stats a side; a 2-3 stat comparison used to fall to one-player templates (F2, now the Stat Table). | F2 | High |
| Features | Fixed / Issue | A side with no photo was a plain grey gradient: now the team colour + library logo when that side's Team select was picked for the player it names, else the ES initials card (2026-12-04, suhail/two-side-standin; pick bound to the player 2026-12-10). Swap photo hidden (X3); no chip to switch to the Stat Table. | X3, X4 | Medium |
| Rendering | OK | No clipping. | - | - |

### Player Stat Line (`player-stat-line`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK (documented exception) | ES mark always top-left (`LOGO_ALWAYS_LEFT`, from its Figma). Acumin Condensed Bold / Regular per `templates-player-stat-line.md`. | - | - |
| Context | OK | 4+ stats or long values lead with it; first / last name split, opponent line verbatim. | - | - |
| Features | OK | Team logo tile from Sport + Team (auto), team label colours, photo, swap. | Bucks logo fixed by F1. | - |
| Rendering | Low | A long surname (GILGEOUS-ALEXANDER) runs across the photo's face area; the photo is not repositioned for the text block. | Proposed: use the photo focus to keep the face clear of the name block. | Low |

### Team Record / Score (`team-record`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK (documented exception) | Wordmark only, no ES mark (by design). | - | - |
| Context | Fixed | Was hijacking bullet-fact briefs that mention a record in a bullet (F3). Record must be in the brief (`readRecord`, never "4-6 weeks"). | F3 | Medium |
| Features | OK | Team badge auto, photo, swap. | - | - |
| Rendering | OK | - | - | - |

### Stat Table (`stat-table`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK | List look, ES mark top-right always (owner decision 2026-11-30), blue labels, inside the safe area. | - | - |
| Context | Fixed | Now also picked for inline two-player comparisons (F2). Slash lines and one-player-a-line briefs unchanged. | F2 | - |
| Features | OK / Issue | Headshots from `/api/headshots`, then the pool; team colour + logo boxes when none. Swap photo hidden (X3). | - | Low |
| Rendering | OK | Existing `check-social-templates-4.mjs` covers clipping / columns. | - | - |

### Rankings Table (`listicle-type-1`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | Issue | Column headers in Roboto Condensed (X1); gold rank box with a white number (X2). | - | Medium |
| Context | Issue | "Top 5 QBs by passing yards: Rodgers 62,952 (20 seasons) ..." (values on one line, no pasted table) leads with the Ranked List; the Rankings Table is second. | Proposed: a list ask whose items carry numbers leads with the table. | Low |
| Features | OK | Team logos and accents per row. Table / list switch chip. | - | - |
| Rendering | OK | Bucks logo fixed (F1). | - | - |

### Ranked List (`listicle-type-2`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | Issue | Subtitles in Roboto Condensed (X1); Lakers-gold subtitle unreadable on grey (X2). | Hand over (rows are another session's area). | Medium |
| Context | OK | Top-N asks lead with it. (Split / max-5-per-slide rules: another session, not audited.) | - | - |
| Features | OK | Team logos; row headshots being added by another session. | - | - |
| Rendering | Fixed | Bucks row showed "GA" initials (empty logo file, F1). | F1 | High |

### Power Rankings Grid (`power-rankings`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK | List look, rank tabs in team colour with contrast-picked numbers, ES chevrons green / red. | - | - |
| Context | OK | "NFL week 13 power rankings" + 32 teams picks it (10); fewer than 12 -> Ranked List. | - | - |
| Features | OK | Top N / carousel split in the page (shipped 70049d6). No photo by design. | - | - |
| Rendering | OK | 4x8 grid, no clipping. | - | - |

### Timeline (`asap-template-1`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | Issue | Bullet rows in Roboto Condensed (X1). Rows are forced upper case (fine for the look; changes the brief's casing). | - | Low |
| Context | Fixed | A bullet holding a record no longer loses to Team Record (F3). Title / rows verbatim (title 2-140, rows 3-200, 1-6). | F3 | Medium |
| Features | OK | Photo, swap, team accent bar. | - | - |
| Rendering | OK | - | - | - |

### Bullets + Photo (`bullets-photo`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK | Acumin throughout, grey emphasis markers, ES mark top-right. | - | - |
| Context | Issue | Never leads: a headline + 3-4 point brief gives Timeline (9), Cover (6.5), Bullets + Photo (2) - by design ("follows, never leads"); third place means it rarely gets an option. | Owner decision. | Low |
| Features | OK | Main photo with image tools, swap. No team colours (by design). | - | - |
| Rendering | OK | - | - | - |

### Three-Up Panels (`three-up`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK | Blue ES name pills, list look. | - | - |
| Context | OK | "injury report" briefs pick it (9). Free-mode fill needs one panel per line; inline "(left knee, out)" lists go to the AI. | - | Low |
| Features | Issue | Panel photos from the ES Image Pool by name; export warns when any is empty. Swap photo hidden (X3). | - | Low |
| Rendering | Low | Captions can leave a one-word last line ("RIGHT KNEE, DAY TO / DAY"). | Proposed: balance the caption lines. | Low |

### Tweet / X Post (`twitter-quote`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | OK | Headline pill Acumin Black, ES mark top-right, card text in Roboto (the X look). | - | - |
| Context | OK | Only offered when the brief links an X post; the post text is never written by the AI. | - | - |
| Features | OK | Photo behind, swap. | - | - |
| Rendering | OK | - | - | - |

### Multiple Tweets (`twitter-multi`)
| Area | Status | Finding | Fix | Severity |
| --- | --- | --- | --- | --- |
| Guidelines | Low | Cards are 48px from the edges (`W - 96`), 2px inside the 50px safe area. | Proposed: `W - 100` (an export change; owner call). | Low |
| Context | OK | 2+ X links pick it (10). | - | - |
| Features | Issue | Takes an optional blurred photo backdrop, but `photo: false` so a brief never sets one and Swap photo is hidden (X3). | - | Low |
| Rendering | OK | Large empty band under 3 short tweets (fixed layout). | - | Low |

## Editor UI (light / dark, 1440)

`audit-social-editor-light.png`, `audit-social-editor-dark.png`: the Template step, the canvas and the
toolbar read correctly in both themes; no clipping. Dark: the "Next: Text" button is a pale
grey-blue with dark text, low emphasis next to the blue Design button (Low, not changed).

## Not verified

- Live production behaviour (no live briefs run; AI and Supabase mocked).
- Real ES photos and real ESPN headshots (sample photos and a stub were used).
- Undo / autosave for the ten classic templates (editor-wide; only tpl4 is covered by a check).
