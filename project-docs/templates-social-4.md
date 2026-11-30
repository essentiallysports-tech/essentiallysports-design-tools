# Stat Table, Bullets + Photo, Three-Up Panels, Power Rankings Grid (Social Media)

Four 4:5 (1080 x 1350) Social Media post types, added 2026-11-30 from the owner's reference
designs. Data models: `social-templates-4.js` (`window.ESSocialTemplates4`, UMD, Node-tested
by `scripts/test-social-templates-4.mjs`). Drawing, photo slots and panels:
`social-templates-4-editor.js` (`window.ESSocialTpl4`, drawn in the real editor by
`scripts/check-social-templates-4.mjs`). index.html only registers them.

| Dropdown value | Label | Draw function | State key | Fields container |
| --- | --- | --- | --- | --- |
| `stat-table` | Stat Table | `drawStatTablePost` | `state.statTableData` | `#stat-table-fields` |
| `bullets-photo` | Bullets + Photo | `drawBulletsPhotoPost` | `state.bulletsPhotoData` | `#bullets-photo-fields` |
| `three-up` | Three-Up Panels | `drawThreeUpPost` | `state.threeUpData` | `#three-up-fields` |
| `power-rankings` | Power Rankings Grid | `drawPowerRankingsPost` | `state.powerRankingsData` | `#power-rankings-fields` |

All four share the ES list look of the Rankings Table / Ranked List: paper texture
(`drawListicleTexture`), headline top-left + ES mark top-right ALWAYS, swipe button on or off
(owner decision 2026-11-30, an exception to SM-02 for these four only; the other templates move
the mark top-left with the swipe button; check-swipe-all-ig.mjs LOGO_RIGHT_WITH_SWIPE), a 4px rule 34px under the headline, content 30px under the rule, the
grey swipe button (`drawSwipeButton`) bottom-right. With the swipe button on, content stops at
y 1220 (button + 24px gap); off, at 1300 (the 50px safe area).

## Fields

```js
statTableData = {            // 2-5 rows, 1-4 columns
  title: 'UNSTOPPABLE ACROSS THE BOARD',  // <= 80, upper case, cut on a word
  league: 'nba',                          // nba | nfl | mlb | nhl | wnba (the panel's team lists)
  columns: ['PTS', 'REB', 'AST'],         // 1-4 labels, <= 5 chars
  rows: [{ name: 'TYRESE MAXEY',          // <= 28
           team: 'nba-phi',               // logo-library id (FrameUpLogos): colour + logo
           stats: ['31', '5', '8'],       // one per column, <= 6 chars
           photo }],
}
bulletsPhotoData = { title, bullets: ['… *emphasis* …'] }  // 1-4 bullets, <= 170 chars without the *
threeUpData = { title, panels: [{ name, caption, photo }] } // 2-4 panels; name <= 28, caption <= 48
powerRankingsData = {
  title: 'NFL WEEK 9 POWER RANKINGS', league: 'nfl',       // nfl | nba | mlb | nhl
  rows: [{ rank: '1', team: 'nfl-buf', change: '+2' }],    // change: '+n', '-n' or '' (level)
}
photo = { src, name, focus: { x, y, w, h } | null, zoom: 1-3, dx, dy }
```

- Photo `src`: an upload (kept as a `blob:` file link, scaled to 1600px: autosave stores the file
  once, the cloud copy leaves it out), an ES Image Pool link (`/api/es-image-search?…`), or a
  bundled sample. `focus` is the subject's box (0-1 of the image): from the ES photo check
  (`focus` / `head`), or a click on the panel thumbnail. Headshots scale the focus box to half
  the box height and centre it; panels centre it. The crop always covers its box and is drawn
  as the part inside the box only (`cropRect`, `drawSlotPhoto`).
- Bullets + Photo uses the editor's main photo (`state.photo`) and its image tools.
- Emphasis: `*words*` (the Reels caption convention); the panel's Highlight button wraps the
  selected words. Drawn as a grey marker behind the words.
- Power rankings: the grid is `gridFor(n)` (4x8 for 32, 5x6 for 30, no empty cells), each cell a
  rank tab in the team colour (white or black number by contrast), the logo, and the move in a
  white strip: the ES chevron (the swipe button's `>>`, turned up / down), green `#13A538` up,
  red `#E0262F` down, a grey dash when level. Paste parser: `parseRanking(text, league)`
  ("1 Bills -, 2 Bears +2", one team a line, "up 2", "↓1", records in brackets are ignored).

## AI

Design from a brief: `frameup-brief-core.js` TEMPLATES (purpose + field shape), `checkFields`,
`rulesFill` (free mode), `readAsk` formats `stat-rows` (several players' slash lines),
`panels` (injury report) and `ask.grid` (a league's power rankings), `askTemplates`.
`frameup-brief-apply.js` hands an option to `ESSocialTpl4.applyBrief`, which fills each empty
photo slot from the ES Image Pool by the player's name. Guidance for every AI feature:
`netlify/functions/_frameup-context.js` GUIDE + CHOOSING. Not in Generate's own pipeline
(`es-generate.js`), like the Timeline.
