# Newsletter infographics

Each infographic is an editable template under **Newsletter → Newsletter Asset**,
named "<Something> FI". People type their own text, swap photos (drag on the
canvas or use Zoom / Left-right / Up-down), then Export or Copy link.

## How it works

- `infographic-templates.js` holds one entry per infographic: frame size,
  `exportScale`, background, and a list of layers. Every newsletter FI exports at
  **960 × 640** (as do Video FI and Tag FI). Designs drawn at 960 × 640 in Figma
  use that frame at 1× (coordinates copy straight across); the older designs are
  640 × 426.67 at `exportScale` 1.5. A Figma frame with another shape must be
  laid out to fill the frame (extend photos, move bottom elements down).
  Layers can carry `shadow`, and `flowAfter`/`flowGap` place a layer right after
  another one's drawn width (result pills, a unit after a number). The format is documented at the top of the file. That file is the
  only thing that changes when an infographic is added.
- Images live in `assets/infographics/` as `.webp`: logos, badges, icons and
  composed static backgrounds. Every people-photo slot uses the same two sample
  photos (`sample-tennis.webp`, `sample-golf.webp`), placed by the `person()`
  helper so the face lands at the same spot in each slot and heads line up side
  by side. Video FI and Tag FI show the same samples until a photo is uploaded.
- The engine in `index.html` (search "NEWSLETTER INFOGRAPHICS") registers each
  template as asset `ig-<id>`, draws its layers, and builds the panel:
  - one collapsible card per `group` (ordered by `groups`) when there are two or
    more groups, otherwise a flat list; the card header shows the photo and name;
  - text layers that share an `id` share one field (e.g. column labels on every card);
  - short fields of one kind (`maxLength` ≤ 24, labels like "Stat 1/2/3") sit side
    by side; `labelFrom` labels a field with another field's value (stat → column name);
  - photo slots get Replace / Reset, with Zoom / Left-right / Up-down behind "Adjust";
    clicking a photo on the canvas opens its card.
  Text shrinks to fit, then ends in "…".
- Edits (text, photos, positions) are part of the design state, so Undo / Redo
  covers them. Typed text is also remembered per browser (localStorage); photos are not.
- A template's images load when it is first opened; Export waits until they have.
- `draft: true` shows a template only on localhost.

## Adding infographics from Figma (the usual way)

Suhail shares a Figma link (section or frame). With the Figma MCP tools:

1. `get_metadata` on the node to list the frames, then `get_design_context` on
   each frame for positions, fonts, colours and image URLs.
2. **Only visible images matter.** Images stacked under the top image in a
   slot are leftovers, so skip them. The top visible image becomes the slot's
   placeholder, with its box (`x, y, w, h`, rotation). Figma's `object-cover`
   means cover fit. An image with no `object-cover` (e.g. `object-bottom`) is
   stretched to its box, so use `anchor: 'fill'`.
3. Masks and slanted panels: download the mask SVG and use its path as the
   photo's `points`. A flipped or rotated vector: apply the CSS transform
   (translate, rotate, scale, then skew) to the points, around the element
   centre. A white edge = `path` with `outside: true`.
4. Static backgrounds made of several layers (textures, gradients): compose
   them once in the browser into one `.webp` at 2×.
5. Download assets with curl (the URLs expire), convert to `.webp` (max 1280px)
   in the browser pane, and save them through the scratchpad save-server.
6. **Check against Figma:** `get_screenshot` of each frame, then render each
   template at 1× in the editor and difference them (scratchpad tools
   `cmp` / `zoomCmp`). Calibrate text with `baseline` /
   `box.baselineFromBottom`, and `font.scaleX` when the design font is more
   condensed than Acumin Post.
7. Preview locally; push only when Suhail says push.

## Fonts

The site has Acumin Post (condensed black, the default), Acumin Pro Condensed
Local (bold) and Acumin Pro Condensed Web (regular). Anything else falls back to
a system font unless it is added to `fonts/` and `@font-face`.

## Current templates (Figma "ES Design Team Files")

Section 2070:145: Three Player Slant FI, Two Player Slant FI, Two Photo Split
FI, Four Photo Sequence FI, Headline Photo FI.

Section 2188:941 (golf cards, 960 × 640): Player Season Stats FI, Weekend
Winners FI, Tournament Fields FI, Defending Champion FI, Player Quote FI, Three
Panel Collage FI, Two Up Collage FI.

## Text blocks (Quote of the Day)

Templates with `menu: 'blocks'` are listed under **Newsletter asset > Text
blocks** instead of Infographic FIs and keep their own size (Quote of the Day:
960 × 350, owner reference `project-docs/refs/quote-of-the-day-ref.png`).
`brandPicker: false` hides the Newsletter Brand picker. A swatch field with
`options: 'es-brand'` offers every ES brand colour (ES Blue, ES Navy, Black from
`es-guidelines.js`, then every `NEWSLETTER_BRANDS` colour), text white when it
reads at 3:1, else black. Text layers with `panelOnly: true` are fields only; a
`custom` layer (`draw(ctx, api)`) lays the block out. Quote of the Day's layout
(`ES_INFOGRAPHIC_LAYOUTS.quoteOfTheDay`) draws every word as typed, sizes the
quote 52 → 32 px for 1-3 lines and never clips (it keeps shrinking instead of
adding "…"). Tests: `scripts/test-nl-quote.mjs`, `scripts/check-nl-quote.mjs`.

## Image blocks (Photo Collage)

`menu: 'images'` lists a template under **Newsletter asset > Image blocks**.
Photo Collage (Figma node 3298:6959) is a 600 × 186 strip (export 2×) of up to
10 photos on `theme.collage`, each photo drawn with `blend: 'lighten'` at `blendStrength: 0.5` (half the
Figma tint, so faces keep their colour) so its
dark areas take the brand colour. Its `relayout(api)` hook runs before every
draw: only slots with a photo (`api.hasPhoto(layer)`) are placed, in order, by
`ES_INFOGRAPHIC_LAYOUTS.photoCollage(n)` (1-4 one row; 5-10 two rows, top row
takes the odd one); the rest get `hidden`. With no photos, all 10 samples show.
`multiPhoto: true` adds an "Add photos" button above the slots: several files
at once fill the empty slots in order.
`theme.collage` is the brand ink lifted toward the brand colour until it is as
bright as the Figma #213D5C. Test: `scripts/test-nl-photo-collage.mjs`.

## Scorecards (NFL Scorecard)

`menu: 'scorecards'` lists a template under **Newsletter asset > Scorecards**.
NFL Scorecard (owner reference, 1425 x 663) has four things to change: left
team, right team, the two scores and the photo. A `team` layer is a grid of
every logo of a `league` in `logo-library-data.js` (NFL: 32); one click sets the
logo, city, nickname and colours. The higher score is the winner: its colour
tints the backdrop and card and underlines its score, and its logo sits faint
behind the photo. A see-through PNG stands whole on the bottom edge
(`fit: 'auto'`); any other photo covers the frame. `takesUpload: true` lets
Upload Image and ES Image Pool under the canvas fill that slot. Type is Roboto /
Roboto Condensed, as in the reference. Another league = one more entry with its
own `league`. Check: `scripts/check-nl-scorecard.mjs`.

**Cut out + ES black & white** (`aiCutout: true` on the photo slot, on by
default). A new photo in the slot (ES Image Pool, Upload Image, or the slot's
own Replace) is cut out automatically: `nl-cutout.js` sends it once to
`/api/fi-restyle` `op: 'cutout'` (GPT Image 2.6 Sunburst on the Vercel AI
Gateway, `background: 'transparent'`, `input_fidelity: 'high'`, ~$0.044,
~25 s; logged as `fi-cutout`, inside the weekly caps), then runs the Hero FI
pipeline in `fi-render.js` on the ORIGINAL photo: the AI image only says where
the players are and which colours stay (kit), every pixel shown is the photo's
own, graded B&W with defringed hard edges (newsletter extras: `thin: true`
keeps facemask bars whole, `firmKeep` makes a half-kept decal solid).
`tidyCutout` then drops a big out-of-focus body cut by the photo's side or top
edge (a blurred foreground player), specks, and fills tiny holes; the prompt
(`nl-cutout-2`) also asks the AI to leave blurred people out. `placeCutout`
crops to the players and places them on a see-through 1425 x 663 PNG: heads
near the top, bodies filling the height, centred on the card
(`cutoutCover: SCORE.card`); a second person mostly behind the card is left
out; a wide group cut by a photo edge runs off that slot edge, a narrow one
stays centred and its cut side fades out; a group that stops short of the
bottom has its last row run on down (the sample's streak); a group wider than
85% of the slot gets a "tighter photo" note. Uploads need a credit and "ES
holds the rights" first, for each photo (a new photo clears them; ES photos
are fetched by the server from ES hosts only). The plain photo shows meanwhile
and stays on any failure (AI paused, budget, timeout) with a message and Try
again. A reply over 3 MB (base64) is re-encoded smaller on the server
(`shrinkPng`: clear pixels zeroed, 6-bit colour; alpha exact); one still too big
to send is cached and answered `reason: 'too-large'` (no Try again, never paid
twice).
Results are kept in the browser (IndexedDB `frameup-fi`) and 30 min on the
server, so the same photo is never paid twice. Off switch: env
`FRAMEUP_NL_CUTOUT=off`. Tests: `scripts/test-nl-scorecard.mjs` (offline,
mocked Gateway) and `scripts/check-nl-scorecard.mjs` (headless editor).

## Brands

Every infographic FI follows the **Newsletter Brand** picker (shown on all FIs).
Templates never hard-code brand colours; they use tokens resolved from the
brand in `NEWSLETTER_BRANDS` (index.html, "INFOGRAPHIC BRAND THEME"):

| Token | Meaning |
|---|---|
| `theme.primary` / `theme.onPrimary` | brand colour and the text on it (pills, rings, accents) |
| `theme.ink` | deep shade of the brand for headings and numbers |
| `theme.strong` | brand colour if it reads on white, else ink (accent text) |
| `theme.bg` | shared light grey background (same for all brands) |
| `theme.card`, `theme.muted`, `theme.rule`, `theme.photoBg`, `theme.shadow` | neutrals |

Add `@0.4` for transparency (`theme.ink@0`). SVG icons can be recoloured with
`recolor: { "#003008": "theme.ink" }`. A colour-choice field
(`type: "swatches"`, `brandOption: true`) offers Brand colour, Brand second (the brand's second pill colour) and a
Social sport's variations (e.g. Tennis). To add a brand, add it to
`NEWSLETTER_BRANDS` once; every FI picks it up.

FI colours come from each brand's `fi` palette (primary + text, second + text,
ink), copied from the Newsletter Hub pills (essentiallysports.com/newsletter-hub)
and each newsletter's page. Brands without `fi` fall back to the header colours
(`background` / `foreground`).