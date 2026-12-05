# Brief eval: does Design from a brief read every brief correctly?

This harness tests Design from a brief against a corpus of synthetic editorial briefs. It covers 49 cases, 10 sports and 21 brief classes. It measures whether the product:

- reads each brief correctly;
- prints the person's words exactly as written;
- keeps directions off the design and still acts on them;
- picks the right kind of slide.

The briefs are written for this harness. Their names, numbers and quotes are test data, not facts. **Never key a product rule on anything in `cases.mjs`.** Fix the class of brief instead. The corpus copies the mess of real docs:

- slide labels in any casing ("COVER:", "Cover Slide", "sLIDE 4", "Slide Two");
- Google Docs bullets, tabs, CRLF line endings, non-breaking and zero-width spaces;
- image notes, "Reference" lines with and without a link, and highlight wishes;
- X links, multi-post docs, brackets and closing questions.

Each kind of direction is written in more than one way ("pic idea: the two of them, both fuming", "colour Aberg's row blue pls", "make Ferrari's row red", "look we want → <link>", "ref for the layout = the teal one we did last month", "bracket should flow over 2 frames"), so a fix keyed to one phrasing doesn't pass.

Five **negative controls** (class `direction-words-as-copy`) use direction-like words as the person's own copy: "The Highlight of His Night Came in Overtime", "Image of consistency: …", "Reference point: …", "He hit the post 2 times …", "Title Race: …", "His head-first slide …". Those lines must be printed. A reader that strips too much fails them.

## Files

| File | What it is |
|---|---|
| `cases.mjs` | The corpus (`CASES`, `CLASS_TAGS`). Each case carries checkable expectations. |
| `scorer.mjs` | `scoreResponse(caseDef, response)` scores one `/api/brief-design` reply. Pure, so other scripts can import it. |
| `offline.mjs` | The checks that need no AI. They run the page and server code directly. |
| `run.mjs` | The command-line runner (offline or live). Writes JSON and Markdown reports. |
| `test-scorer.mjs` | Self-test. A good reply scores 100%, and each kind of failure is caught. |

## Running it

```sh
# No AI, no network: the deterministic readers and the shared contract
perl -e 'alarm 600; exec @ARGV' node scripts/brief-eval/run.mjs --offline
node scripts/brief-eval/run.mjs --offline --verbose          # every failing check
node scripts/brief-eval/run.mjs --offline --class bracket    # one brief class
node scripts/brief-eval/run.mjs --offline --only nba-tab-table
node scripts/brief-eval/run.mjs --offline --out /tmp/brief-eval   # also write a report
node scripts/brief-eval/run.mjs --offline --json             # machine-readable summary

# Live: POSTs each brief to <host>/api/brief-design (this costs AI money)
BRIEF_EVAL_TOKEN=<signed-in bearer token> node scripts/brief-eval/run.mjs --live https://<host> --yes [--max 10] [--concurrency 2] [--keep-replies]

# Live, with real X posts in place of the corpus's fake links
BRIEF_EVAL_TOKEN=... node scripts/brief-eval/run.mjs --live https://<host> --yes --class tweet-3 --tweet-map my-links.json
#   my-links.json: { "<corpus X link>": "<reachable X link>", ... }

# Scorer self-test
node scripts/brief-eval/test-scorer.mjs
```

`--live` with no host is an error (exit 1), so an offline run is never mistaken for a live one.

Some checks can't be judged on a given run. They are **skipped**: listed in the report but left out of the pass rate. Examples: an X link the server couldn't fetch, or no exported post splitter offline.

Both modes exit 0 even when product checks fail, because failures are expected while the work lands. Add `--strict` to exit 1 on any failing case. A broken corpus always exits 1: a line that is not in its own brief, or a missing sport or class.

Live mode needs `--yes`. Each call costs about $0.02-0.31, so the full corpus can cost up to about $14. Start with `--max` or `--only`. Reports go to `scripts/brief-eval/reports/` (gitignored), or to the folder given with `--out`.

## What each case expects

| Field | Meaning |
|---|---|
| `slides` | Carousel slide count, cover included. `slidesAllowed: [n, m]` accepts either. |
| `rows`, `maxPerSlide` | A list's rows, and the most a slide may hold (the owner's `LIST.perSlide` rule is 5). |
| `sections` | Labelled slides a deterministic read should find (only for briefs that label their slides). |
| `posts` | Posts in a multi-post doc. `request.post` picks one. |
| `must` | Lines that must be printed word for word. Casing, spacing, curly quotes and dash style may differ. |
| `mustNot` | Directions that must never be printed. |
| `perSlide` | Per slide: allowed template classes, lines that must be on that slide, the number of X links on it, the photo's people, and the photo's mood. |
| `quotes` | Each quote and its speaker. |
| `table` | Size of a pasted table (rows x data columns, rank included). |
| `highlight` | The row the person asked to highlight, and the colour. |
| `tweetLinks` | Total X links in the brief. Every one must be read. The 3-post cap applies per card, not per brief. |
| `maxNotes` | The most notes a good reply needs. |
| `research: false` | Everything is supplied, so no web check should run. |

Template classes (`TEMPLATE_CLASSES` in `scorer.mjs`) map to template ids:

| Class | Template ids |
|---|---|
| `cover` | `cover` |
| `quote` | `quote-card`, `long-quote`, `quote`, `double-entity-quote` |
| `text` | `asap-template-1`, `bullets-photo`, `multi-panel`, `quote-card` |
| `list` | `listicle-type-2`, `listicle-type-1`, `asap-template-1`, `bullets-photo`, `multi-panel`, `three-up` |
| `table` | `listicle-type-1`, `listicle-type-2`, `stat-table` |
| `stats` | `stats-single-ent`, `player-stat-line`, `stat-table`, `team-record`, `bullets-photo`, `asap-template-1` |
| `panels` | `multi-panel`, `three-up` |
| `bracket` | `bracket` |
| `question` | `question`, `cover` |
| `tweet` | `twitter-quote`, `twitter-multi` |

A new layout (`ai-layout`) is also accepted for every class except `tweet`. On a slide whose only class is `quote`, it counts only when it prints the quote **and** the speaker.

## Offline checks

Offline mode runs these once, against the shared contract:

- the carousel holds 10 slides in three places: `_brief-plan.js`, `brief-design.js` and `FrameUpRules.LIST`;
- the server reads 12000 chars and keeps tabs;
- the page textarea takes 12000 chars;
- `quote-card`, `multi-panel`, `bracket` and `question` are declared in `TEMPLATES.instagram`;
- a deterministic post splitter exists. The contract fixes only the reply (`posts`), not a function name, so any exported function named like `readPosts`, `splitPosts`, `parseDocPosts` or `postsIn` on brief-core, `_brief-plan.js` or `brief-design.js` `_test` counts. If none is found, the post checks are **skipped** offline and scored on a live run.

Per case, it reads the brief **as the server does**, after `cleanBrief` (tabs, the length cap). It then checks:

- nothing is cut off by `cleanBrief`;
- tab columns survive the server's cleanup;
- posts and labelled slides are found;
- directions are removed and lines are kept by `readSections` / `stripInstructions`;
- every X link is read;
- quotes are read whole, with the right speaker;
- tables keep their size, highlight row, asterisk markers and the footnote explaining a marker;
- the carousel can hold the brief;
- `normalisePlan` keeps a well-formed plan (see below);
- a fixed template exists for each slide's class;
- no web check for a fully supplied brief. This uses the real gate: `readIntent(words).needs` on the cleaned brief with its links removed. That is what `brief-design.js` runs `webJob` on.

The plan test builds a well-formed plan from the case's own expectations and runs it through `normalisePlan`. The plan has verbatim copy per slide, plus each slide's `directions` and `tweets` from the shared contract. The test checks that the plan reader keeps:

- every slide (up to 10);
- each copy item on its own slide;
- the photo people, mood and highlight;
- the X links;
- the post index.

## Live checks (`scoreResponse`)

- **Slide count.** Only slides that carry a design count, as an unbroken run from slide 1. The reply's own `slideCount` is not trusted, because the server can report the full count while it designed only 5. A second check, **every slide designed**, names any slide with no design.
- **Posts.** `response.posts.length`.
- **Lines.** Every `must` line is printed somewhere, and every `perSlide` line is on its own slide.
- **Directions.** No `mustNot` string is printed. A generic leak check also catches slide/post/cover labels, "Reference", image or photo notes, "Highlight … in …", design notes and URLs, unless that text is the person's copy. Both checks run on the chosen designs and, separately, on **every alternative** for slide 1 (`alternatives: …`).
- **No invented copy.** Every printed line must be a substring of the brief or of the fetched X posts. This runs on the chosen designs and on every alternative. Asterisks and short numbers are ignored. Printed copy is:
  - for fixed templates, the copy fields (settings such as colour, league and highlight are skipped);
  - for new layouts, the literal `text` of **any** layer (text, pill …) plus the data bound by `bind`, `labelBind` and `over`, including the server's `subject`.
- **No line printed twice** on a new layout (for example, the title repeated as the body).
- **Template.** Each slide's template is in its allowed class.
- **Template variety.** In a carousel of 4 or more slides, the later slides (tweet cards aside) don't all use one template. Slide 1's options are all different designs.
- **X posts.** An X-link slide uses a tweet card. It passes when `min(links, 3)` of that slide's links (`slide.tweets`, `option.tweets` or `fields.tweets`) were **fetched** (they appear in `response.tweets`). If none of the slide's links could be fetched, the check is skipped. An unfetched card is never counted as a pass.
- **Photo people.** Two checks:
  - **planned** (weaker): the plan names each person (`slide.directions.photo.people`, the plan's `photos` for that slide);
  - **shown**: a delivered photo of each person, or one photo naming them all. Photos are read from the design's `photo` / `photos` / `layoutPhotos`, the slide's photos, and for slide 1 the reply's `photos` (the subject's) and `sidePhotos`.

  Names match on the last name as a whole word, so "Love" is not found in "Lovett".
- **Photo mood (planned).** The mood is found in `directions.photo.mood` or in the plan photo's `moment`.
- **Highlight.** The highlight names the row, either whole or by its last word (3+ letters). The colour must be present when the brief names one, and must be in the same family: hex and `rgb()` are mapped to a hue, and "gold" counts as yellow. A team named in the brief also counts as a colour.
- **Notes.** At most `maxNotes`, and no jargon ("template limits", "keeps what it had", "image pool", "posts is 1", "carousel slot 3", "fields object" and others). Plain sports words like "field" and "slot" are fine. Two more checks:
  - slides left out, or X posts not shown, need a plain note saying so;
  - no note may contradict the reply, such as "slide 3 was left out" when slide 3 is there.
- **No research call.** `intent.web` is absent.

## Adding a case

1. Write a new brief in your own words. Do not paste an owner's brief, and do not reuse a name or phrase from one.
2. Use strings copied from the brief for `must`, `mustNot` and the `perSlide` lines. The runner refuses a case whose expectation is not in its own brief.
3. Tag it with one or more `CLASS_TAGS`. Add a new tag only for a genuinely new kind of brief.
4. Run `node scripts/brief-eval/run.mjs --offline --only <id> --verbose`.
