# Brief eval: does Design from a brief read every brief correctly?

This harness tests Design from a brief against a corpus of synthetic editorial briefs. It covers 44 cases, 10 sports and 20 brief classes. It measures whether the product:

- reads each brief correctly;
- prints the person's words exactly as written;
- keeps directions off the design and still acts on them;
- picks the right kind of slide.

The briefs are written for this harness. Their names, numbers and quotes are test data, not facts. **Never key a product rule on anything in `cases.mjs`.** Fix the class of brief instead. The corpus copies the mess of real docs:

- slide labels in any casing ("COVER:", "Cover Slide", "sLIDE 4", "Slide Two");
- Google Docs bullets, tabs, CRLF line endings, non-breaking and zero-width spaces;
- image notes, "Reference" lines with and without a link, and highlight wishes;
- X links, multi-post docs, brackets and closing questions.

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

# Scorer self-test
node scripts/brief-eval/test-scorer.mjs
```

Both modes exit 0 even when product checks fail, because failures are expected while the work lands. Add `--strict` to exit 1 on any failing case. A broken corpus always exits 1: a line that is not in its own brief, or a missing sport or class.

Live mode needs `--yes`. Each call costs about $0.02-0.31, so the full corpus can cost up to about $14. Start with `--max` or `--only`. Reports go to `scripts/brief-eval/reports/` (gitignored), or to the folder given with `--out`.

## What each case expects

| Field | Meaning |
|---|---|
| `slides` | Carousel slide count, cover included. |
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

A new layout (`ai-layout`) is also accepted for every class except `tweet`.

## Offline checks

Offline mode runs these once, against the shared contract:

- the carousel holds 10 slides in three places: `_brief-plan.js`, `brief-design.js` and `FrameUpRules.LIST`;
- the server reads 12000 chars and keeps tabs;
- the page textarea takes 12000 chars;
- `quote-card`, `multi-panel`, `bracket` and `question` are declared in `TEMPLATES.instagram`;
- a deterministic post splitter exists. Any of `readPosts`, `splitPosts`, `postsIn` or `readDocPosts` on brief-core or the plan counts.

Per case, it checks:

- nothing is cut off by `cleanBrief`;
- tab columns survive the server's cleanup;
- posts and labelled slides are found;
- directions are removed and lines are kept by `readSections` / `stripInstructions`;
- every X link is read;
- quotes are read whole, with the right speaker;
- tables keep their size, highlight row and asterisk markers;
- the carousel can hold the brief;
- `normalisePlan` keeps a well-formed plan (see below);
- a fixed template exists for each slide's class;
- `readAsk` does not ask for a web check on a fully supplied brief.

The plan test builds a well-formed plan from the case's own expectations and runs it through `normalisePlan`. The plan has verbatim copy per slide, plus each slide's `directions` and `tweets` from the shared contract. The test checks that the plan reader keeps:

- every slide (up to 10);
- each copy item on its own slide;
- the photo people, mood and highlight;
- the X links;
- the post index.

## Live checks (`scoreResponse`)

- **Slide count.** `slideCount`, or the highest slide in `options` / `slides` / `option.carousel`.
- **Posts.** `response.posts.length`.
- **Lines.** Every `must` line is printed somewhere, and every `perSlide` line is on its own slide.
- **Directions.** No `mustNot` string is printed. A generic leak check also catches slide/post/cover labels, "Reference", image or photo notes, "Highlight … in …", design notes and URLs, unless that text is the person's copy.
- **No invented copy.** Every printed line must be a substring of the brief or of the fetched X posts. Asterisks are ignored, and so are short numbers. Printed copy is:
  - for fixed templates, the copy fields (settings such as colour, league and highlight are skipped);
  - for new layouts, the literal text layers plus the data the layers bind.
- **Template.** Each slide's template is in its allowed class.
- **X posts.** An X-link slide uses a tweet card showing `min(links, 3)` posts. It reads `slide.tweets`, `option.tweets` and `fields.tweets`, or the reply's fetched `tweets`.
- **Photo people.** Every named person is found by last name. Names are read from:
  - `slide.directions.photo.people`, the option's photo fields;
  - for slide 1, `subject` and `sidePhotos`;
  - the plan's `photos` for that slide.
- **Photo mood.** The mood is found in `directions.photo.mood` or the plan photo's `moment`.
- **Highlight.** `fields.highlight.row` or `directions.highlight[].text` names the row, and a named colour matches.
- **Notes.** At most `maxNotes`, and none of the known jargon ("template limits", "keeps what it had", "image pool", "posts is 1", "labelled Slide 3 … designed as slide 1" and others).
- **No research call.** `intent.web` is absent.

The fake X links in the corpus cannot be fetched. On a live run, a tweet slide still passes if the server lists the slide's links in `slide.tweets` (shared contract). To test real cards, replace the links locally with reachable posts.

## Adding a case

1. Write a new brief in your own words. Do not paste an owner's brief, and do not reuse a name or phrase from one.
2. Use strings copied from the brief for `must`, `mustNot` and the `perSlide` lines. The runner refuses a case whose expectation is not in its own brief.
3. Tag it with one or more `CLASS_TAGS`. Add a new tag only for a genuinely new kind of brief.
4. Run `node scripts/brief-eval/run.mjs --offline --only <id> --verbose`.
