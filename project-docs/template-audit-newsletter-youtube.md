# Template audit: Newsletter and YouTube (2026-12-04)

Branch `suhail/audit-newsletter-youtube-templates`, off origin/main 70049d6.
Each template was rendered in the real editor (headless Chrome, no network) with sports copy:
golf winners and season stats, a Wimbledon headline, a Jordan quote, plus long-text cases.
Exports were saved to `.claude/shots/audit-nl-yt-*.png`, and the HTML widgets to `audit-nl-yt-widget-*.html`.
The checks are guidelines, brief-to-design, feature parity and rendering.

Severity: **High** means a wrong or missing word or fact reaches an export. **Medium** means a visible
defect or a missing feature. **Low** means polish, docs or an edge case.
Fix: **done** = fixed on this branch with tests. **proposed** = reported only, because it is a judgement call or in another person's files.

## Cross-cutting

| Area | Finding | Fix | Sev |
|---|---|---|---|
| Brief catalog | 10 infographic FIs can never be picked from a brief: three/two-player slant, two-photo split, four-photo sequence, player season stats, weekend winners, tournament fields, defending champion, three-panel and two-up collage. Feature Image and Desktop News Layout can't be picked either, because they are locked. (frameup-brief-core.js `TEMPLATES` ~69-262; brief-design.js rejects anything not in it.) A golf brief with three winners can't reach Weekend Winners. | proposed: add catalog entries, `checkFields` and `INFOGRAPHIC_FIELDS` (apply) with the real layer ids (`w1First/w1Last/w1Event`, `p1Name/p1Stat1..3`, `label1..3`, `c1Title1`, `c1p1Name/R1..3`, `name/subtitle/stat1..4`...) | Medium |
| Edit with AI on canvas | `fieldsFromCanvas` (frameup-brief-edit.js ~110-115) only reads `line1/line2` from an infographic. Quote of the Day and every golf FI return null, so Edit with AI can't open on them. | proposed (another agent owns frameup-brief-edit.js) | Medium |
| Fonts | The owner's rule of 2026-12-01 (es-guidelines `FONTS.artwork`) is Acumin Pro Condensed Black for all artwork text. The golf FIs (season stats, winners, fields, defending champion) use Roboto Condensed and Roboto for names, stats and weather, copied from Figma. Section headers draw Acumin at weight 700. HTML widgets use Roboto, which is correct for email. | proposed: owner decision (the Figma originals use Roboto) | Medium |
| Guideline doc | es-designer-brand-design-guide.md §10/§12/§17 says Video FI and Tag FI are 900×675, but the code exports 960×640 (the newsletter standard in infographic-templates.js). Archive Page FI is 834×555 (Figma). | proposed: doc update (design rules need owner approval) | Low |
| Photo slots | Infographic photo slots only offer upload (Replace). They have no ES Image Pool or player-headshot search (`/api/headshots`), unlike the Social Stat Table / Three-Up slots. Season stats, winners and fields are headshot-shaped. | proposed: reuse the Tpl4 slot picker | Medium |
| Team colours | The newsletter FIs follow the Newsletter Brand, not team colours. This is consistent and intended, so no change. | — | — |
| Undo / autosave / export guard | Infographic values and photos are in the newsletter design state (undo, autosave via frameup-autosave.js `infographic`). The export guard warns about sample photos left in slots. OK. | — | — |
| "Max 5 entries" | No newsletter FI has a variable list. Season stats has 3 cards, Weekend Winners 3, and Tournament Fields 2 columns of 3, all fixed slots. More entries than slots can't be entered; a brief can't reach them (above). List / List2 are exactly 5 (checker), and extra articles are dropped. Trivia is exactly 4 options. Nothing overflows. If they join the brief catalog, they need a "more than 3 → split or pick top 3" rule. | proposed with the catalog work | Low |

## Newsletter: feature images

| Template | Status | Finding | Fix | Sev |
|---|---|---|---|---|
| feature-image | OK | Renders cleanly; 2 pills, ES blue. Locked; not in the brief catalog (intended). | — | — |
| youtube-fi (Video FI) | Issue | The page fallback (`localOptions`, used when the design service is down) could never offer it. `add()` dropped any option with no lines, and Video FI has none. | **done**: frameup-brief-core.js `add()` accepts no lines for youtube-fi | Low |
| youtube-fi | Issue | The play disc is ES blue #0A7DFA at 46% opacity. Over warm photos (red shirt, maroon kit) it reads purple. See audit-nl-yt-youtube-fi-default.png and the template thumbnail. The guide says "brand colour at low opacity", and its avoid list says no purple. | proposed: raise the opacity (~0.7) or use ES navy for the ES brand (changes exports) | Medium |
| tag-fi | **Fixed** | A long tag ran past the frame at the 42 px minimum size ("…CAREER GRAND SL" cut off by the canvas edge). | **done**: whole words + "…" (`ellipsizeCanvasLabel`); short tags unchanged | Medium |
| archive-page-fi | **Fixed** | Same: the box width had no cap, so a very long label ran off the frame. | **done**: same helper | Low |
| archive-page-fi | Gap | No picker thumbnail (`assets/template-thumbs/newsletter-archive-page-fi.webp` is missing), so the card shows the text fallback. | proposed: render one | Low |

## Newsletter: infographic FIs (infographic-templates.js)

| Template | Status | Finding | Fix | Sev |
|---|---|---|---|---|
| three-player-slant | OK | Renders; photos only. Not briefable. | — | — |
| two-player-slant | OK | Renders; slant edge clean. | — | — |
| two-photo-split | OK | Renders. | — | — |
| four-photo-sequence | OK | Renders. | — | — |
| headline-photo | OK | "INSIDE THE CHIEFS' / THREE-PEAT PUSH" fits; the brief caps lines at 22 (template 40). | — | — |
| player-season-stats | OK | 3 cards; long names (XANDER SCHAUFFELE) shrink inside the 248 px pill; the long footnote fits. Fixed 3 entries. | — | — |
| weekend-winners | Polish | When the first and last name pills shrink by different amounts, they end up different sizes ("CHRISTIAAN" vs a smaller "BEZUIDENHOUT"). The 2-line event wraps fine. | proposed: shared size per card | Low |
| tournament-fields | OK | 2×3 rows; results pills fit. Fixed 3 per column. | — | — |
| defending-champion | **Fixed** | The name pill could grow to x=940, past the 920 right margin that the cards and rule use (it showed on "XANDER SCHAUFFELE"). | **done**: pill width 480 → 460 (export change only for names that were wider than 460 px) | Low |
| player-quote | Polish | The closing-quote art (quote-close.svg) is the same opening-quote glyph as quote-open.svg. Possibly as drawn in Figma. There's no attribution field, so a brief quote has no speaker on the image. | proposed: check against Figma; an optional name pill | Low |
| three-panel-collage | OK | Renders; logo badges centred. | — | — |
| two-up-collage | OK | Renders. | — | — |
| quote-of-the-day | OK | Quote and attribution verbatim from the brief (`readQuoteOfTheDay`); 960×350; Acumin. | — | — |

## Newsletter: section headers and HTML widgets

| Template | Status | Finding | Fix | Sev |
|---|---|---|---|---|
| section-header | Edge | The font is fixed at 37 px with no shrink. Text over ~55 chars would run past the 960 px strip. The brief caps it at 20, so this is only a risk for manual input. | proposed: same ellipsis helper | Low |
| section-header-2 | OK | Shrinks to 20 px, centred. | — | — |
| widgets (Desktop News Layout) | OK | Roboto/Arial, ES colours. Locked. | — | — |
| trivia | Issue | The brief requires `answer` but it is never stored. The default link stays the WNBA playzone link (`TRIVIA_DEFAULT_STATE.link`) whatever the topic. | proposed: set or clear the link from the brief; drop or keep `answer` | Medium |
| ticker | Issue | `link: f.url \|\| tickerBuilderState.link` (frameup-brief-apply.js ~562): a brief ticker with no ES link keeps the previous or default article link. | proposed: ask the owner whether an empty link or a required url is right (an empty href breaks "Read more") | Medium |
| list / list2 | **Fixed** | Rules fill cut headlines over 100 chars mid-word (`.slice(0, 100)`). | **done**: whole words + "…" (`wordsUpTo`) | Medium |

## YouTube

| Template | Status | Finding | Fix | Sev |
|---|---|---|---|---|
| variation-1 | OK | 1280×720; ES mark top-right inside 50 px; 2 long lines shrink and stay inside. | — | — |
| variation-2 / -3 | OK (empty state) | With no cut-out or background, the frame is black. The brief falls back to variation-1 when there are no cut-outs. | — | — |
| quote mode | **Fixed** | `onTextChange` used the workspace's 2-line limit. The quote template (placeholder, brief checker `lines` 1-3) allows 3, so a brief's third quote line was silently dropped and the image showed a cut quote. | **done**: Quote Mode keeps 3 lines (index.html `onTextChange`); 2-line quotes unchanged | High |
| quote mode (brief) | Issue | `applyYoutube` keeps variation-2/3 for a quote and reloads cut-outs into the quote context. Harmless on the quote image, but it clears the variation's cut-out when there are none. The quote has no attribution, and the substring check accepts a cut fragment of a quote. | proposed (frameup-brief-apply.js / brief-design.js) | Low |
| quote mode (brief) | Issue | Rules fill only reads quotes ≤ 60 chars and ≤ 3×18 chars, so longer quotes get no local quote option. | proposed: `leadLines` + flag "shortened" | Low |

## Intended export changes on this branch
- Tag FI / Archive Page FI: only labels that overflowed the frame change. They now end in a whole word and "…". Labels that fit are byte-identical.
- Defending Champion FI: only names whose pill was wider than 460 px change. They now shrink a little more and stay inside the 920 px margin.
- YouTube Quote Mode: a third typed line is now kept and drawn. 1-2 line quotes are unchanged.
- Social and the other Newsletter and YouTube templates are unchanged.
