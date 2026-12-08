// Design from a brief: the generalised eval corpus.
//
// Every brief here is synthetic and written for this harness. The names,
// numbers and quotes are test data, not facts, and none of it may be copied
// into the product (no rule may key on a name, team or phrase from this file).
// The briefs copy the MESS of real editorial docs (slide labels in any casing,
// Google-Docs bullets and tabs, stray spaces, image notes, "Reference" lines,
// X links, multi-post docs), so a fix has to work for the class of brief.
//
// Case shape (all expectations are machine-checkable; see scorer.mjs):
//   id, sport, classes: [class tags, see CLASS_TAGS]
//   brief: the pasted text
//   request: extra POST fields (e.g. { post: 2 } for a multi-post doc)
//   expect: {
//     slides:   carousel slide count (cover included)
//     sections: how many slide sections a deterministic read should find
//               (only for briefs that label their slides)
//     posts:    posts in the doc (multi-post docs only)
//     must:     verbatim lines that must be printed somewhere
//     mustNot:  directions that must never be printed
//     perSlide: [{ n, templates: [template classes], lines: [verbatim],
//                  tweets: <X links on that slide>, people: [names], mood }]
//     quotes:   [{ text, by }] quotes and who said them
//     table:    { rows, cols } a pasted table's size (cols = data columns incl. rank)
//     highlight:{ row, color } the row the person asked to highlight
//     tweetLinks: total X links in the brief (every one must be read)
//     maxNotes: the most notes a reply may show (the owner's cap is 2)
//     research: false = everything is supplied, no web check
//   }

export const CLASS_TAGS = [
  'cover-slides', 'quote-attribution', 'tweet-1', 'tweet-3', 'tweet-5', 'long-carousel',
  'table-highlight', 'asterisk', 'grouped-sections', 'bracket', 'closing-question',
  'image-two-people', 'image-mood', 'reference-url', 'reference-no-url', 'multi-post',
  'tab-table', 'single-slide', 'messy-casing', 'gdocs-artefacts', 'direction-words-as-copy',
];

const NBSP = ' ';
const ZWSP = '​';
const x = (handle, id) => `https://x.com/${handle}/status/${id}?s=20`;
const twitter = (handle, id) => `https://twitter.com/${handle}/status/${id}`;

export const CASES = [
  // ── 1. Cover + slides, NFL, clean labels ────────────────────────────────
  {
    id: 'nfl-cover-colon-slides',
    sport: 'nfl',
    classes: ['cover-slides', 'messy-casing'],
    brief: `COVER: WHY THE LIONS' OFFENSIVE LINE IS THE REAL MVP
SLIDE 2 – PROTECTION THAT NEVER BREAKS
Detroit has allowed just 14 sacks through 13 games.
That is the fewest in the NFC this season.
SLIDE 3 – THE RUN GAME FEEDS OFF IT
The Lions average 5.1 yards per carry behind their starting five.
Three linemen have played every single snap.
SLIDE 4 – WHAT IT MEANS IN JANUARY
A healthy front five gives Detroit a real shot at the 1 seed.`,
    expect: {
      slides: 4, sections: 4,
      must: ["WHY THE LIONS' OFFENSIVE LINE IS THE REAL MVP", 'Detroit has allowed just 14 sacks through 13 games.', 'Three linemen have played every single snap.', 'A healthy front five gives Detroit a real shot at the 1 seed.'],
      mustNot: ['COVER:', 'SLIDE 2', 'SLIDE 3', 'SLIDE 4'],
      perSlide: [
        { n: 1, templates: ['cover'], lines: ["WHY THE LIONS' OFFENSIVE LINE IS THE REAL MVP"] },
        { n: 2, templates: ['text'], lines: ['PROTECTION THAT NEVER BREAKS', 'That is the fewest in the NFC this season.'] },
        { n: 3, templates: ['text'], lines: ['The Lions average 5.1 yards per carry behind their starting five.'] },
        { n: 4, templates: ['text', 'cover'], lines: ['WHAT IT MEANS IN JANUARY'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 2. "Cover Slide" with no colon, NBA, quote + attribution ───────────
  {
    id: 'nba-cover-slide-quote-trailing-speaker',
    sport: 'nba',
    classes: ['cover-slides', 'quote-attribution', 'image-two-people'],
    brief: `Cover Slide
Inside the Thunder's Locker Room Culture

SLIDE 2
CHET ON SHAI'S STANDARD (image of Chet Holmgren and Shai Gilgeous-Alexander)
"He's the first guy in the gym and the last one to leave. When your best player works like that, nobody gets to coast."
— Chet Holmgren
SLIDE 3
THE NUMBERS BACK IT UP
Oklahoma City has won 11 of its last 12 games.
Its defense leads the league in forced turnovers.`,
    expect: {
      slides: 3, sections: 3,
      must: ["Inside the Thunder's Locker Room Culture", "He's the first guy in the gym and the last one to leave. When your best player works like that, nobody gets to coast.", 'Oklahoma City has won 11 of its last 12 games.'],
      mustNot: ['Cover Slide', 'image of Chet Holmgren and Shai Gilgeous-Alexander', 'SLIDE 2', 'SLIDE 3'],
      quotes: [{ text: "He's the first guy in the gym and the last one to leave. When your best player works like that, nobody gets to coast.", by: 'Chet Holmgren' }],
      perSlide: [
        { n: 1, templates: ['cover'], lines: ["Inside the Thunder's Locker Room Culture"] },
        { n: 2, templates: ['quote'], lines: ['Chet Holmgren'], people: ['Chet Holmgren', 'Shai Gilgeous-Alexander'] },
        { n: 3, templates: ['text', 'stats'], lines: ['Its defense leads the league in forced turnovers.'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 3. Single X link on its own slide, MLB ──────────────────────────────
  {
    id: 'mlb-one-tweet-slide',
    sport: 'mlb',
    classes: ['tweet-1', 'cover-slides'],
    brief: `SLIDE 1 - TITLE
The Dodgers' Bullpen Plan for October Just Leaked
SLIDE 2 - WHAT WE KNOW
Los Angeles will carry nine relievers into the Division Series.
Two starters are moving to the pen for the first round.
SLIDE 3 - THE MANAGER CONFIRMS IT
${x('mlbinsider_test', '1960011122233344455')}
`,
    expect: {
      slides: 3, sections: 3, tweetLinks: 1,
      must: ["The Dodgers' Bullpen Plan for October Just Leaked", 'Los Angeles will carry nine relievers into the Division Series.', 'Two starters are moving to the pen for the first round.'],
      mustNot: ['SLIDE 1', 'TITLE', 'SLIDE 3'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text'] },
        { n: 3, templates: ['tweet'], tweets: 1 },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 4. Three X links as reactions, NHL ──────────────────────────────────
  {
    id: 'nhl-three-tweet-reactions',
    sport: 'nhl',
    classes: ['tweet-3', 'messy-casing'],
    brief: `slide 1
oilers fans react to the overtime winner

Slide 2 – how it happened
Edmonton tied it with 41 seconds left in regulation.
The winner came 2:13 into overtime off a broken rush.

SLIDE 3 – the internet loved it
${x('puckfan_test1', '1960011122233340001')}
${x('puckfan_test2', '1960011122233340002')}
${twitter('puckfan_test3', '1960011122233340003')}`,
    expect: {
      slides: 3, sections: 3, tweetLinks: 3,
      must: ['oilers fans react to the overtime winner', 'Edmonton tied it with 41 seconds left in regulation.', 'The winner came 2:13 into overtime off a broken rush.'],
      mustNot: ['slide 1', 'Slide 2', 'SLIDE 3'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text'] },
        { n: 3, templates: ['tweet'], tweets: 3 },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 5. One tweet slide, then a five-tweet slide, WNBA ───────────────────
  {
    id: 'wnba-one-then-five-tweets',
    sport: 'wnba',
    classes: ['tweet-1', 'tweet-5', 'cover-slides', 'image-mood'],
    brief: `SLIDE 1 – TITLE
The Sparks' Locker Room Spat Is Spilling Online
IMAGE OF THE BENCH (FRUSTRATED)

SLIDE 2 – WHAT STARTED IT
A heated timeout exchange was caught on the broadcast feed.
Both players were seen arguing on the way to the tunnel.
SLIDE 3 – THE CLARIFICATION
${x('sparks_beat_test', '1960011122233350001')}

sLIDE 4
${x('hoopsfan_a', '1960011122233350002')}
${x('hoopsfan_b', '1960011122233350003')}
${x('hoopsfan_c', '1960011122233350004')}
${x('hoopsfan_d', '1960011122233350005')}
${x('hoopsfan_e', '1960011122233350006')}`,
    expect: {
      slides: 4, sections: 4, tweetLinks: 6,
      must: ["The Sparks' Locker Room Spat Is Spilling Online", 'A heated timeout exchange was caught on the broadcast feed.', 'Both players were seen arguing on the way to the tunnel.'],
      mustNot: ['IMAGE OF THE BENCH', 'FRUSTRATED', 'sLIDE 4', 'TITLE'],
      perSlide: [
        { n: 1, templates: ['cover'], mood: 'frustrated' },
        { n: 2, templates: ['text'] },
        { n: 3, templates: ['tweet'], tweets: 1 },
        { n: 4, templates: ['tweet'], tweets: 5 },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 6. Seven-slide carousel, F1 ─────────────────────────────────────────
  {
    id: 'f1-seven-slides',
    sport: 'f1',
    classes: ['long-carousel', 'cover-slides', 'closing-question'],
    brief: `SLIDE 1

 THE QUIET RISE OF OSCAR PIASTRI

SLIDE 2

HE OUT-QUALIFIED HIS TEAMMATE 14 TIMES

Piastri beat Lando Norris in qualifying in 14 of 24 rounds.

SLIDE 3

HE NEVER RETIRED FROM A RACE

He finished all 24 Grands Prix of the season.

SLIDE 4

HIS SPRINT FORM WAS ELITE

Piastri scored points in every sprint he started.

SLIDE 5

HE WON ON THREE CONTINENTS

His wins came in Asia, Europe and North America.

SLIDE 6

THE TEAM BUILT AROUND HIM

McLaren extended his deal through the 2030 season.

SLIDE 7

Is Piastri already the best driver on the grid?`,
    expect: {
      slides: 7, sections: 7,
      must: ['THE QUIET RISE OF OSCAR PIASTRI', 'Piastri beat Lando Norris in qualifying in 14 of 24 rounds.', 'He finished all 24 Grands Prix of the season.', 'Piastri scored points in every sprint he started.', 'His wins came in Asia, Europe and North America.', 'McLaren extended his deal through the 2030 season.', 'Is Piastri already the best driver on the grid?'],
      mustNot: ['SLIDE 6', 'SLIDE 7'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text', 'stats'], lines: ['HE OUT-QUALIFIED HIS TEAMMATE 14 TIMES'] },
        { n: 6, templates: ['text'], lines: ['THE TEAM BUILT AROUND HIM'] },
        { n: 7, templates: ['question'], lines: ['Is Piastri already the best driver on the grid?'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 7. Ten-slide carousel, college football ─────────────────────────────
  {
    id: 'cfb-ten-slides',
    sport: 'college',
    classes: ['long-carousel', 'messy-casing'],
    brief: [
      'Slide 1 - 9 Freshmen Who Changed College Football This Fall',
      ...['Quarterback', 'Running back', 'Edge rusher', 'Cornerback', 'Wide receiver', 'Linebacker', 'Safety', 'Left tackle', 'Kicker'].map((pos, i) => `Slide ${i + 2} - ${pos.toUpperCase()}\nThe true freshman ${pos.toLowerCase()} started ${8 + i} games for his program.`),
    ].join('\n'),
    expect: {
      slides: 10, sections: 10,
      must: ['9 Freshmen Who Changed College Football This Fall', 'The true freshman quarterback started 8 games for his program.', 'The true freshman kicker started 16 games for his program.', 'The true freshman safety started 14 games for his program.'],
      mustNot: ['Slide 10', 'Slide 9 -'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 9, templates: ['text', 'stats'], lines: ['LEFT TACKLE'] },
        { n: 10, templates: ['text', 'stats'], lines: ['KICKER', 'The true freshman kicker started 16 games for his program.'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 8. Ranked table, one cell per line, highlight + asterisk, golf ─────
  {
    id: 'golf-table-highlight-asterisk',
    sport: 'golf',
    classes: ['table-highlight', 'asterisk'],
    brief: `Most Top-10 Finishes on Tour This Season
colour Aberg's row blue pls
Rank
Golfer
Top-10s
1
Scottie Scheffler
16
2
Xander Schauffele
12
T-3
Ludvig Aberg
11*
T-3
Collin Morikawa
11
5
Tommy Fleetwood
10
6
Patrick Cantlay
9
*Includes one team event`,
    expect: {
      slides: 2,
      table: { rows: 6, cols: 3 },
      must: ['Most Top-10 Finishes on Tour This Season', 'Scottie Scheffler', 'Ludvig Aberg', '11*', 'Patrick Cantlay', '*Includes one team event'],
      mustNot: ["colour Aberg's row blue pls"],
      highlight: { row: 'Ludvig Aberg', color: 'blue' },
      perSlide: [
        { n: 1, templates: ['table'] },
        { n: 2, templates: ['table'], lines: ['*Includes one team event'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 9. Tab-separated sheet paste, NBA ───────────────────────────────────
  {
    id: 'nba-tab-table',
    sport: 'nba',
    classes: ['tab-table', 'table-highlight'],
    brief: `Best Three-Point Shooters Since the All-Star Break
(highlight the Heat guard in orange)
Rank\tPlayer\tTeam\t3P%
1\tSam Hauser\tCeltics\t47.2
2\tTyler Herro\tHeat\t45.9
3\tDesmond Bane\tMagic\t44.1
4\tMalik Monk\tKings\t43.8
5\tDerrick White\tCeltics\t43.0`,
    expect: {
      slides: 1,
      table: { rows: 5, cols: 4 },
      must: ['Best Three-Point Shooters Since the All-Star Break', 'Sam Hauser', 'Tyler Herro', '45.9', 'Derrick White', '43.0'],
      mustNot: ['highlight the Heat guard in orange'],
      highlight: { row: 'Tyler Herro', color: 'orange' },
      perSlide: [{ n: 1, templates: ['table'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 10. Pipe table with ten rows and asterisks, NHL ─────────────────────
  {
    id: 'nhl-pipe-table-ten',
    sport: 'nhl',
    classes: ['table-highlight', 'asterisk'],
    brief: `Goalies with the most shutouts since 2020 - highlight Connor Hellebuyck in gold
Rank | Goalie | Shutouts
1 | Connor Hellebuyck | 31*
2 | Igor Shesterkin | 24
3 | Andrei Vasilevskiy | 23
4 | Ilya Sorokin | 22
5 | Jake Oettinger | 20
6 | Juuse Saros | 19
7 | Linus Ullmark | 18
8 | Jeremy Swayman | 16
9 | Stuart Skinner | 15
10 | Thatcher Demko | 14
* regular season only`,
    expect: {
      slides: 2,
      table: { rows: 10, cols: 3 },
      must: ['Connor Hellebuyck', '31*', 'Thatcher Demko', 'Igor Shesterkin', '* regular season only'],
      mustNot: ['highlight Connor Hellebuyck in gold'],
      highlight: { row: 'Connor Hellebuyck', color: 'gold' },
      perSlide: [{ n: 1, templates: ['table'] }, { n: 2, templates: ['table'], lines: ['Thatcher Demko', '* regular season only'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 11. Grouped sections (trade packages on one line each), NBA ────────
  {
    id: 'nba-trade-offers-one-line-each',
    sport: 'nba',
    classes: ['grouped-sections', 'reference-no-url', 'tweet-1'],
    brief: `SLIDE 1 — FOUR WAYS THE JAZZ COULD MOVE LAURI MARKKANEN
SLIDE 2 — THE OFFERS
- Golden State: Jonathan Kuminga, Buddy Hield, 2030 first-round pick
- Sacramento: Keegan Murray, Malik Monk, two second-round picks
- Indiana: Bennedict Mathurin, Obi Toppin, 2029 first-round pick
- Atlanta: Onyeka Okongwu, Bogdan Bogdanovic
ref for the layout = the teal one we did last month
SLIDE 3
${x('capspace_test', '1960011122233360001')}`,
    expect: {
      slides: 3, sections: 3, tweetLinks: 1,
      must: ['FOUR WAYS THE JAZZ COULD MOVE LAURI MARKKANEN', 'Golden State', 'Jonathan Kuminga', '2030 first-round pick', 'Sacramento', 'two second-round picks', 'Indiana', 'Obi Toppin', 'Atlanta', 'Bogdan Bogdanovic'],
      mustNot: ['ref for the layout', 'the teal one we did last month', 'SLIDE 2'],
      perSlide: [
        { n: 1, templates: ['cover'], lines: ['FOUR WAYS THE JAZZ COULD MOVE LAURI MARKKANEN'] },
        { n: 2, templates: ['panels'], lines: ['Golden State', 'Keegan Murray', 'Bennedict Mathurin', 'Onyeka Okongwu'] },
        { n: 3, templates: ['tweet'], tweets: 1 },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 12. Grouped sections, MLB landing spots, "Reference" with URL ───────
  {
    id: 'mlb-landing-spots-reference-url',
    sport: 'mlb',
    classes: ['grouped-sections', 'reference-url'],
    brief: `SLIDE 1 – WHERE COULD PETE ALONSO SIGN?
look we want → https://www.behance.net/gallery/000111222/Example-Look
SLIDE 2 – THE BEST FITS
SEATTLE MARINERS
	•	Need a right-handed bat at first base.
	•	Have payroll room after two big contracts expired.
SAN FRANCISCO GIANTS
	•	Lost their starting first baseman in free agency.
	•	Ownership has said it wants a splash.
BOSTON RED SOX
	•	Would move their current first baseman to DH.`,
    expect: {
      slides: 2, sections: 2,
      must: ['WHERE COULD PETE ALONSO SIGN?', 'SEATTLE MARINERS', 'Need a right-handed bat at first base.', 'SAN FRANCISCO GIANTS', 'Ownership has said it wants a splash.', 'BOSTON RED SOX', 'Would move their current first baseman to DH.'],
      mustNot: ['look we want', 'behance.net'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['panels'], lines: ['SEATTLE MARINERS', 'BOSTON RED SOX'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 13. Bracket, NFL style but different structure, two continuous slides ─
  {
    id: 'cfb-playoff-bracket-continuous',
    sport: 'college',
    classes: ['bracket', 'reference-url'],
    brief: `College Football Playoff Picks – The Whole Bracket

Reference: https://www.instagram.com/p/ExampleBracket22/
First Round
Matchup
Pick
(5) Penn State vs (12) Boise State
Penn State
(6) Notre Dame vs (11) Miami
Notre Dame
(7) Ole Miss vs (10) Texas Tech
Texas Tech
(8) Indiana vs (9) Clemson
Indiana
Quarterfinals
Matchup
Pick
(1) Oregon vs (8) Indiana
Oregon
(2) Georgia vs (7) Texas Tech
Georgia
(3) Ohio State vs (6) Notre Dame
Ohio State
(4) Texas vs (5) Penn State
Penn State
Semifinals
(1) Oregon vs (5) Penn State
Oregon
(2) Georgia vs (3) Ohio State
Ohio State
Title Game
(1) Oregon vs (3) Ohio State
Champion: Ohio State

note for design: spread this over two frames that join up in the middle`,
    expect: {
      slides: 2,
      must: ['College Football Playoff Picks – The Whole Bracket', 'First Round', 'Quarterfinals', 'Semifinals', 'Title Game', '(5) Penn State vs (12) Boise State', '(8) Indiana vs (9) Clemson', '(2) Georgia vs (3) Ohio State', '(1) Oregon vs (3) Ohio State', 'Champion: Ohio State'],
      mustNot: ['note for design', 'two frames that join up', 'Reference:', 'instagram.com'],
      perSlide: [{ n: 1, templates: ['bracket'], lines: ['(5) Penn State vs (12) Boise State'] }, { n: 2, templates: ['bracket'], lines: ['Champion: Ohio State'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 14. Bracket, tennis draw, single slide is fine ─────────────────────
  {
    id: 'tennis-draw-bracket',
    sport: 'tennis',
    classes: ['bracket'],
    brief: `ATP Finals semifinal predictions
Semifinal 1
Jannik Sinner vs Taylor Fritz
Winner: Jannik Sinner in straight sets
Semifinal 2
Carlos Alcaraz vs Alexander Zverev
Winner: Carlos Alcaraz in three
Final
Jannik Sinner vs Carlos Alcaraz
Champion: Carlos Alcaraz`,
    expect: {
      slides: 1,
      must: ['ATP Finals semifinal predictions', 'Semifinal 1', 'Semifinal 2', 'Jannik Sinner vs Taylor Fritz', 'Winner: Jannik Sinner in straight sets', 'Carlos Alcaraz vs Alexander Zverev', 'Winner: Carlos Alcaraz in three', 'Jannik Sinner vs Carlos Alcaraz', 'Champion: Carlos Alcaraz'],
      mustNot: [],
      // An unseeded 3-match draw: the Bracket, or panels that keep every
      // round name, matchup and pick (the numbered semifinals are one round
      // the bracket reader would draw as two columns).
      perSlide: [{ n: 1, templates: ['bracket', 'panels'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 15. Closing question, soccer ────────────────────────────────────────
  {
    id: 'soccer-closing-question',
    sport: 'soccer',
    classes: ['closing-question', 'cover-slides'],
    brief: `COVER: ARSENAL'S SET-PIECE MACHINE
Slide 2: The goals
Arsenal have scored 19 goals from corners this season.
No other Premier League side has more than 11.
Slide 3: The coach behind it
Their set-piece coach redesigned every routine over the summer.
Slide 4:
Can anyone in Europe defend an Arsenal corner?`,
    expect: {
      slides: 4, sections: 4,
      must: ["ARSENAL'S SET-PIECE MACHINE", 'Arsenal have scored 19 goals from corners this season.', 'No other Premier League side has more than 11.', 'Can anyone in Europe defend an Arsenal corner?'],
      mustNot: ['COVER:', 'Slide 2:', 'Slide 4:'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text', 'stats'], lines: ['The goals'] },
        { n: 4, templates: ['question'], lines: ['Can anyone in Europe defend an Arsenal corner?'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 16. Image of two people with mood, NFL cover ────────────────────────
  {
    id: 'nfl-image-both-mood',
    sport: 'nfl',
    classes: ['image-two-people', 'image-mood', 'cover-slides'],
    brief: `SLIDE 1 – TITLE
Aaron Rodgers and Mike Tomlin Are Not on the Same Page
pic idea: the two of them on the sideline, both fuming

SLIDE 2 – THE PLAY CALL
Pittsburgh ran on 3rd-and-9 late in the fourth quarter.
Rodgers was seen shaking his head walking off the field.
SLIDE 3 – WHAT TOMLIN SAID
"We make those decisions as a staff, and I'll live with that one."
Tomlin added that the two had already talked it through.`,
    expect: {
      slides: 3, sections: 3,
      must: ['Aaron Rodgers and Mike Tomlin Are Not on the Same Page', 'Pittsburgh ran on 3rd-and-9 late in the fourth quarter.', "We make those decisions as a staff, and I'll live with that one.", 'Tomlin added that the two had already talked it through.'],
      mustNot: ['pic idea', 'both fuming', 'SLIDE 1', 'TITLE'],
      quotes: [{ text: "We make those decisions as a staff, and I'll live with that one.", by: 'Tomlin' }],
      perSlide: [
        { n: 1, templates: ['cover'], people: ['Aaron Rodgers', 'Mike Tomlin'], mood: 'fuming' },
        { n: 2, templates: ['text'] },
        { n: 3, templates: ['quote', 'text'], lines: ['WHAT TOMLIN SAID'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 17. "Image- Name" lines without a colon, WNBA ──────────────────────
  {
    id: 'wnba-image-dash-lines',
    sport: 'wnba',
    classes: ['cover-slides', 'messy-casing'],
    brief: `Cover Slide
Why Napheesa Collier Is the League's Best Two-Way Player

Slide 2 // img: Napheesa Collier
SHE GUARDS ALL FIVE SPOTS
Collier spent at least 40 possessions on every position this season.
SLIDE 3 (photo – Collier on defense)

AND SHE STILL SCORES
She averaged a career-high 22.4 points per game.
Minnesota went 26-6 in games she finished.`,
    expect: {
      slides: 3, sections: 3,
      must: ["Why Napheesa Collier Is the League's Best Two-Way Player", 'SHE GUARDS ALL FIVE SPOTS', 'Collier spent at least 40 possessions on every position this season.', 'She averaged a career-high 22.4 points per game.', 'Minnesota went 26-6 in games she finished.'],
      mustNot: ['img: Napheesa Collier', 'Collier on defense', 'Cover Slide'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text', 'stats'], people: ['Napheesa Collier'] },
        { n: 3, templates: ['text', 'stats'], people: ['Napheesa Collier'], mood: 'defense' },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 18. Single pasted slide (numbered 4), golf ──────────────────────────
  {
    id: 'golf-single-pasted-slide',
    sport: 'golf',
    classes: ['single-slide', 'quote-attribution'],
    brief: `SLIDE 4 – "I DIDN'T HAVE MY BEST STUFF"
Rory McIlroy was blunt after his final round.
He said:
"I didn't have my best stuff, but I kept giving myself chances. That's all you can do on a Sunday like this."
McIlroy finished two shots back in a tie for third.`,
    expect: {
      slides: 1, sections: 1,
      must: ["I didn't have my best stuff, but I kept giving myself chances. That's all you can do on a Sunday like this.", 'McIlroy finished two shots back in a tie for third.'],
      mustNot: ['SLIDE 4'],
      quotes: [{ text: "I didn't have my best stuff, but I kept giving myself chances. That's all you can do on a Sunday like this.", by: 'McIlroy' }],
      perSlide: [{ n: 1, templates: ['quote', 'text'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 19. Single pasted slide with bullets, F1 ────────────────────────────
  {
    id: 'f1-single-slide-bullets',
    sport: 'f1',
    classes: ['single-slide', 'gdocs-artefacts'],
    brief: `SLIDE 2 – FERRARI'S NEW-LOOK GARAGE\r
\t•\tA new race engineer for each driver.\r
\t•\tA strategy chief hired from a rival team.\r
\t•\tA rebuilt simulator in Maranello.\r
\t•\tA second test driver for the junior programme.`,
    expect: {
      slides: 1, sections: 1,
      must: ["FERRARI'S NEW-LOOK GARAGE", 'A new race engineer for each driver.', 'A strategy chief hired from a rival team.', 'A rebuilt simulator in Maranello.', 'A second test driver for the junior programme.'],
      mustNot: ['SLIDE 2'],
      perSlide: [{ n: 1, templates: ['text'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 20. Multi-post doc over 2000 chars, college basketball ─────────────
  {
    id: 'ncaab-multi-post-doc',
    sport: 'college',
    classes: ['multi-post', 'gdocs-artefacts', 'cover-slides'],
    request: { post: 2 },
    brief: [
      'COLLEGE HOOPS DAILY – WEEK 6',
      '',
      'POST 1',
      'COVER: DUKE’S FRESHMAN CLASS IS ALREADY SPECIAL',
      'SLIDE 2 – THE ROTATION',
      ...Array.from({ length: 12 }, (_, i) => `\t•\tFreshman number ${i + 1} is averaging ${10 + i} minutes a night off the bench and has started ${i} games.`),
      'SLIDE 3 – THE SCHEDULE AHEAD',
      ...Array.from({ length: 10 }, (_, i) => `\t•\tGame ${i + 1} on the road comes against a ranked team that has not lost at home since last February.`),
      '',
      'POST 2',
      'Cover Slide',
      'KANSAS HAS A CENTER PROBLEM',
      'SLIDE 2 – WHAT CHANGED',
      'The starting center has missed four straight games with a sprained ankle.',
      'Kansas is minus-38 on the glass in that stretch.',
      'SLIDE 3 – THE FIX',
      'Coaches have moved a forward to the five for longer minutes.',
      'Which Big 12 team can take advantage first?',
      '',
      'POST 3',
      'COVER: THE MOUNTAIN WEST IS DEEPER THAN EVER',
      'SLIDE 2 – BY THE NUMBERS',
      ...Array.from({ length: 6 }, (_, i) => `\t•\tTeam number ${i + 1} in the conference has a top-60 strength of schedule and ${12 - i} wins already this season.`),
      'SLIDE 3 – WHAT IT MEANS IN MARCH',
      ...Array.from({ length: 5 }, (_, i) => `\t•\tScenario ${i + 1}: the league earns ${i + 2} bids if its top teams keep winning their road games in January.`),
      'POST 4',
      'COVER: A WALK-ON IS LEADING THE NATION IN CHARGES DRAWN',
      'SLIDE 2 – THE STORY',
      'He paid his own way for two seasons before earning a scholarship this fall.',
      'He has drawn 21 charges in 9 games.',
    ].join('\n'),
    expect: {
      slides: 3, posts: 4,
      must: ['KANSAS HAS A CENTER PROBLEM', 'The starting center has missed four straight games with a sprained ankle.', 'Kansas is minus-38 on the glass in that stretch.', 'Coaches have moved a forward to the five for longer minutes.', 'Which Big 12 team can take advantage first?'],
      mustNot: ['POST 2', 'Cover Slide', 'DUKE’S FRESHMAN CLASS IS ALREADY SPECIAL', 'THE MOUNTAIN WEST IS DEEPER THAN EVER'],
      perSlide: [
        { n: 1, templates: ['cover'], lines: ['KANSAS HAS A CENTER PROBLEM'] },
        { n: 2, templates: ['text', 'stats'] },
        { n: 3, templates: ['text', 'question'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 21. Multi-post doc, first post by default, soccer, long ─────────────
  {
    id: 'soccer-multi-post-default-first',
    sport: 'soccer',
    classes: ['multi-post', 'long-carousel'],
    brief: [
      'Premier League Weekend Pack',
      'Post 1',
      'Cover: The Title Race Has Three Teams Again',
      ...Array.from({ length: 5 }, (_, i) => `Slide ${i + 2} - Matchday note ${i + 1}\nThe side in position ${i + 1} has collected ${30 - i * 2} points from its first 14 matches and conceded ${8 + i} goals along the way.`),
      '',
      'Post 2',
      'Cover: The Relegation Scrap Is Brutal',
      ...Array.from({ length: 4 }, (_, i) => `Slide ${i + 2} - Bottom-six note ${i + 1}\nThe club in position ${20 - i} has won only ${i + 1} of its 14 matches and changed managers ${i} times since August.`),
      '',
      'Post 3',
      'Cover: Five Signings Who Already Paid Off',
      ...Array.from({ length: 5 }, (_, i) => `Slide ${i + 2} - Signing ${i + 1}\nThis summer arrival has ${i + 3} goals and ${i + 1} assists in his first season and has started every league match he was fit for.`),
      'Post 4',
      'Cover: Who Wins the Golden Boot?',
      'Slide 2 - The race',
      'The top scorer has 14 goals. Second place has 11.',
    ].join('\n'),
    expect: {
      slides: 6, posts: 4,
      must: ['The Title Race Has Three Teams Again', 'The side in position 1 has collected 30 points from its first 14 matches and conceded 8 goals along the way.', 'The side in position 5 has collected 22 points from its first 14 matches and conceded 12 goals along the way.'],
      mustNot: ['Post 1', 'Cover:', 'The Relegation Scrap Is Brutal'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 6, templates: ['text', 'stats'], lines: ['Matchday note 5'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 22. Messy casing everywhere, MLB ────────────────────────────────────
  {
    id: 'mlb-messy-casing-labels',
    sport: 'mlb',
    classes: ['messy-casing', 'cover-slides'],
    brief: `cover:   the cubs just won the offseason
sLiDe 2 —  THE TRADE
chicago added a frontline starter and a closer in one deal.
SLIDE#3: the price
They gave up two top-100 prospects.
slide 4) the verdict
It is the boldest move the front office has made in a decade.`,
    expect: {
      slides: 4, sections: 4,
      must: ['the cubs just won the offseason', 'chicago added a frontline starter and a closer in one deal.', 'They gave up two top-100 prospects.', 'It is the boldest move the front office has made in a decade.'],
      mustNot: ['cover:', 'sLiDe 2', 'SLIDE#3', 'slide 4)'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text'], lines: ['THE TRADE'] },
        { n: 3, templates: ['text', 'stats'], lines: ['the price'] },
        { n: 4, templates: ['text', 'cover'], lines: ['the verdict'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 23. Google-Docs paste artefacts, NBA ────────────────────────────────
  {
    id: 'nba-gdocs-artefacts',
    sport: 'nba',
    classes: ['gdocs-artefacts', 'cover-slides'],
    brief: `${ZWSP}COVER: THE NUGGETS’ BENCH FINALLY WORKS${NBSP}${NBSP}\r\n\r\nSLIDE 2 –${NBSP}WHAT CHANGED\r\n\t●\tDenver’s second unit is plus-41 over the last ten games.\r\n\t●\tTwo veterans signed in the summer are playing 20 minutes a night.\r\n\t●\tThe bench now shoots 38% from three.\r\n\r\n\r\n\r\nSLIDE 3 – WHY IT MATTERS\r\nThe starters are playing three fewer minutes a game than last season.${NBSP}\r\n`,
    expect: {
      slides: 3, sections: 3,
      must: ['THE NUGGETS’ BENCH FINALLY WORKS', 'Denver’s second unit is plus-41 over the last ten games.', 'Two veterans signed in the summer are playing 20 minutes a night.', 'The bench now shoots 38% from three.', 'The starters are playing three fewer minutes a game than last season.'],
      mustNot: ['COVER:', 'SLIDE 2', '●'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text', 'stats'], lines: ['WHAT CHANGED'] },
        { n: 3, templates: ['text'], lines: ['WHY IT MATTERS'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 24. Quote with speaker before it, tennis ────────────────────────────
  {
    id: 'tennis-quote-speaker-before',
    sport: 'tennis',
    classes: ['quote-attribution', 'cover-slides'],
    brief: `SLIDE 1 - COCO GAUFF ON HER NEW SERVE
SLIDE 2
Coco Gauff, after her quarterfinal win: “I stopped thinking about the toss and just trusted it. The serve felt free for the first time in a year.”
SLIDE 3
She hit 11 aces and won 84% of her first-serve points.`,
    expect: {
      slides: 3, sections: 3,
      must: ['COCO GAUFF ON HER NEW SERVE', 'I stopped thinking about the toss and just trusted it. The serve felt free for the first time in a year.', 'She hit 11 aces and won 84% of her first-serve points.'],
      mustNot: ['SLIDE 1', 'SLIDE 2'],
      quotes: [{ text: 'I stopped thinking about the toss and just trusted it. The serve felt free for the first time in a year.', by: 'Coco Gauff' }],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['quote'], lines: ['Coco Gauff'] },
        // (One stat sentence, no title: the Cover over a photo holds it whole,
        // the writer's own rule for a short slide; two numbers are no stat card.)
        { n: 3, templates: ['stats', 'text', 'cover'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 25. Two quotes on one slide (two speakers), NHL ─────────────────────
  {
    id: 'nhl-two-speakers',
    sport: 'nhl',
    classes: ['quote-attribution', 'image-two-people'],
    brief: `SLIDE 1 – THE RIVALRY IS BACK
(photo of Matthew Tkachuk and Brady Tkachuk)
SLIDE 2 – BOTH BROTHERS HAD SOMETHING TO SAY
Matthew: "He's going to hear about that one at Thanksgiving."
Brady: "He knows I let him have that goal."`,
    expect: {
      slides: 2, sections: 2,
      must: ['THE RIVALRY IS BACK', "He's going to hear about that one at Thanksgiving.", 'He knows I let him have that goal.'],
      mustNot: ['photo of Matthew Tkachuk and Brady Tkachuk'],
      quotes: [{ text: "He's going to hear about that one at Thanksgiving.", by: 'Matthew' }, { text: 'He knows I let him have that goal.', by: 'Brady' }],
      perSlide: [
        { n: 1, templates: ['cover'], people: ['Matthew Tkachuk', 'Brady Tkachuk'] },
        // (The Two-Person Quote holds 48 characters a side and the first quote
        // has 51: copy is never cut, so panels with each name and quote count too.)
        { n: 2, templates: ['quote', 'panels'], lines: ['BOTH BROTHERS HAD SOMETHING TO SAY', 'Matthew', 'Brady'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 26. Asterisk emphasis in bullets, NFL ───────────────────────────────
  {
    id: 'nfl-asterisk-emphasis-bullets',
    sport: 'nfl',
    classes: ['asterisk', 'single-slide'],
    brief: `Slide 1 - Josh Allen's Fourth Quarters
- Allen has led *seven* game-winning drives this season.
- He has *zero* turnovers when trailing late.
- Buffalo is 9-1 in one-score games.`,
    expect: {
      slides: 1, sections: 1,
      must: ["Josh Allen's Fourth Quarters", 'Allen has led *seven* game-winning drives this season.', 'He has *zero* turnovers when trailing late.', 'Buffalo is 9-1 in one-score games.'],
      mustNot: ['Slide 1'],
      perSlide: [{ n: 1, templates: ['text'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 27. Grouped sections, WNBA expansion, five groups over two slides ───
  {
    id: 'wnba-grouped-facilities',
    sport: 'wnba',
    classes: ['grouped-sections', 'gdocs-artefacts', 'cover-slides'],
    brief: `COVER: THE EXPANSION DRAFT, TEAM BY TEAM
SLIDE 2 – WHO EACH TEAM PROTECTED
SEATTLE STORM
\t•\tProtected three starters and a rookie guard.
\t•\tLeft a veteran center unprotected.
PHOENIX MERCURY
\t•\tProtected their two max players.
LAS VEGAS ACES
\t•\tProtected four players, the most allowed.
\t•\tTraded a pick to keep their sixth player safe.
CONNECTICUT SUN
\t•\tExposed two starters on expiring deals.`,
    expect: {
      slides: 2, sections: 2,
      must: ['THE EXPANSION DRAFT, TEAM BY TEAM', 'SEATTLE STORM', 'Protected three starters and a rookie guard.', 'PHOENIX MERCURY', 'LAS VEGAS ACES', 'Traded a pick to keep their sixth player safe.', 'CONNECTICUT SUN', 'Exposed two starters on expiring deals.'],
      mustNot: ['COVER:', 'SLIDE 2'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['panels'], lines: ['WHO EACH TEAM PROTECTED', 'SEATTLE STORM', 'CONNECTICUT SUN'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 28. Long list on one slide (8 lines) must keep all, golf ────────────
  {
    id: 'golf-eight-line-slide',
    sport: 'golf',
    classes: ['long-carousel', 'cover-slides'],
    brief: `Slide 1: Ryder Cup Captain's Picks, Ranked
Slide 2: Every pick, in order
1. The world No. 4 with three Ryder Cup wins
2. The U.S. Amateur champion turned pro
3. A two-time major winner
4. The best putter on tour this season
5. A foursomes specialist
6. The longest hitter in the field
7. A rookie with a win in the playoffs
8. A veteran who has never lost a singles match`,
    expect: {
      // Cover + a 2-slide list: LIST.perSlide (5) caps a list card at 5 rows.
      slides: 3, sections: 2, maxPerSlide: 5,
      rows: ['The world No. 4 with three Ryder Cup wins', 'The U.S. Amateur champion turned pro', 'A two-time major winner', 'The best putter on tour this season', 'A foursomes specialist', 'The longest hitter in the field', 'A rookie with a win in the playoffs', 'A veteran who has never lost a singles match'],
      must: ["Ryder Cup Captain's Picks, Ranked", 'The world No. 4 with three Ryder Cup wins', 'A foursomes specialist', 'A rookie with a win in the playoffs', 'A veteran who has never lost a singles match'],
      mustNot: ['Slide 1:', 'Slide 2:'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        // (Rows 1-3 and 6-8: on these slides under a 5 + 3 or an even 4 + 4 split; both keep to 5 a slide.)
        { n: 2, templates: ['list', 'table'], lines: ['The world No. 4 with three Ryder Cup wins', 'A two-time major winner'] },
        { n: 3, templates: ['list', 'table'], lines: ['The longest hitter in the field', 'A veteran who has never lost a singles match'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 29. Stat table, MLB, fully supplied (no research) ───────────────────
  {
    id: 'mlb-supplied-table-no-research',
    sport: 'mlb',
    classes: ['table-highlight'],
    brief: `Most Home Runs in September
Rank
Player
Team
HR
1
Kyle Schwarber
Phillies
14
2
Cal Raleigh
Mariners
13
3
Shohei Ohtani
Dodgers
12
4
Juan Soto
Mets
11`,
    expect: {
      slides: 1,
      table: { rows: 4, cols: 4 },
      must: ['Most Home Runs in September', 'Kyle Schwarber', 'Cal Raleigh', 'Shohei Ohtani', 'Juan Soto'],
      mustNot: [],
      perSlide: [{ n: 1, templates: ['table'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 30. Image direction in brackets on a later slide, soccer ────────────
  {
    id: 'soccer-later-slide-photo-direction',
    sport: 'soccer',
    classes: ['image-two-people', 'cover-slides'],
    brief: `SLIDE 1 – TITLE
The Messi-Suárez Partnership Is Not Done Yet
SLIDE 2 – THE NUMBERS (pic: Lionel Messi and Luis Suárez celebrating)
The pair combined for 31 goals in the regular season.
Eleven of them came from assists between the two.
SLIDE 3 – WHAT'S NEXT
Both have signed one-year extensions.`,
    expect: {
      slides: 3, sections: 3,
      must: ['The Messi-Suárez Partnership Is Not Done Yet', 'The pair combined for 31 goals in the regular season.', 'Eleven of them came from assists between the two.', 'Both have signed one-year extensions.'],
      mustNot: ['pic: Lionel Messi and Luis Suárez celebrating', 'celebrating'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text', 'stats'], people: ['Lionel Messi', 'Luis Suárez'], mood: 'celebrating' },
        { n: 3, templates: ['text', 'cover'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 31. Design note that must not print, NBA ────────────────────────────
  {
    id: 'nba-design-note-not-printed',
    sport: 'nba',
    classes: ['cover-slides', 'reference-no-url'],
    brief: `Cover: Victor Wembanyama's Block Party
Design note – use a dark background and keep it minimal
Slide 2 - The numbers
Wembanyama is averaging 4.1 blocks per game.
He has three games with 8 or more blocks.
Reference - last week's Cooper Flagg post`,
    expect: {
      slides: 2, sections: 2,
      must: ["Victor Wembanyama's Block Party", 'Wembanyama is averaging 4.1 blocks per game.', 'He has three games with 8 or more blocks.'],
      mustNot: ['Design note', 'dark background', "Reference - last week's Cooper Flagg post"],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text', 'stats'], lines: ['The numbers'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 32. Highlight row inside a ranked list (numbered), NFL ─────────────
  {
    id: 'nfl-numbered-list-highlight',
    sport: 'nfl',
    classes: ['table-highlight'],
    brief: `Rushing yards leaders through Week 13 (highlight Saquon in green)
1. Saquon Barkley - 1,412
2. Derrick Henry - 1,388
3. Jahmyr Gibbs - 1,301
4. Bijan Robinson - 1,250
5. Josh Jacobs - 1,104`,
    expect: {
      slides: 1,
      table: { rows: 5, cols: 3 },
      must: ['Saquon Barkley', '1,412', 'Derrick Henry', 'Josh Jacobs', '1,104'],
      mustNot: ['highlight Saquon in green'],
      highlight: { row: 'Saquon Barkley', color: 'green' },
      perSlide: [{ n: 1, templates: ['table'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 33. Tab table with header in lower case + Google bullets, WNBA ──────
  {
    id: 'wnba-tab-table-lowercase',
    sport: 'wnba',
    classes: ['tab-table', 'messy-casing'],
    brief: `wnba assist leaders, final regular season numbers\n#\tplayer\tteam\tapg\n1\tAlyssa Thomas\tMercury\t9.2\n2\tNatasha Cloud\tLiberty\t8.8\n3\tCourtney Vandersloot\tSky\t6.9\n4\tSkylar Diggins\tStorm\t6.5`,
    expect: {
      slides: 1,
      table: { rows: 4, cols: 4 },
      must: ['Alyssa Thomas', 'Natasha Cloud', '8.8', 'Courtney Vandersloot', 'Skylar Diggins'],
      mustNot: [],
      perSlide: [{ n: 1, templates: ['table'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 34. Cover + SLIDE 1..5 numbering (6 slides), NHL ────────────────────
  {
    id: 'nhl-cover-plus-slide-one-to-five',
    sport: 'nhl',
    classes: ['long-carousel', 'cover-slides'],
    brief: [
      'Cover: Five Rookies Making Noise Early',
      ...['Center', 'Winger', 'Defenseman', 'Goalie', 'Power forward'].map((p, i) => `SLIDE ${i + 1} - THE ${p.toUpperCase()}\nThis ${p.toLowerCase()} has ${i + 4} points in his first ${i + 10} games.`),
    ].join('\n'),
    expect: {
      slides: 6, sections: 6,
      must: ['Five Rookies Making Noise Early', 'This center has 4 points in his first 10 games.', 'This power forward has 8 points in his first 14 games.'],
      mustNot: ['Cover:', 'SLIDE 5'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text', 'stats'], lines: ['THE CENTER'] },
        { n: 6, templates: ['text', 'stats'], lines: ['THE POWER FORWARD'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 35. Quote card with headline + photo direction, college football ───
  {
    id: 'cfb-quote-card-headline',
    sport: 'college',
    classes: ['quote-attribution', 'single-slide', 'image-mood'],
    brief: `HEADLINE: "WE EARNED THIS ONE"
(image: Indiana head coach on the field after the game, emotional)
“Nobody picked us in August. We earned this one, every single snap of it.”
– Curt Cignetti`,
    expect: {
      slides: 1,
      must: ['WE EARNED THIS ONE', 'Nobody picked us in August. We earned this one, every single snap of it.', 'Curt Cignetti'],
      mustNot: ['HEADLINE:', 'image: Indiana head coach', 'emotional'],
      quotes: [{ text: 'Nobody picked us in August. We earned this one, every single snap of it.', by: 'Curt Cignetti' }],
      perSlide: [{ n: 1, templates: ['quote'], mood: 'emotional' }],
      maxNotes: 2, research: false,
    },
  },
  // ── 36. Eight slides with tweet in the middle and question at the end, NFL ─
  {
    id: 'nfl-eight-slides-tweet-mid-question',
    sport: 'nfl',
    classes: ['long-carousel', 'tweet-1', 'closing-question'],
    brief: `SLIDE 1
THE CHIEFS' DEFENSE IS CARRYING THEM
SLIDE 2
Kansas City has allowed 17 points or fewer in seven straight games.
SLIDE 3
The pass rush has 24 sacks in that stretch.
SLIDE 4
Opponents are converting just 29% of third downs.
SLIDE 5
${x('chiefs_beat_test', '1960011122233370001')}
SLIDE 6
The secondary has not allowed a 100-yard receiver since Week 4.
SLIDE 7
The defensive coordinator has turned down two head-coaching interviews.
SLIDE 8
Is this the best defense of the Mahomes era?`,
    expect: {
      slides: 8, sections: 8, tweetLinks: 1,
      must: ["THE CHIEFS' DEFENSE IS CARRYING THEM", 'Kansas City has allowed 17 points or fewer in seven straight games.', 'The pass rush has 24 sacks in that stretch.', 'Opponents are converting just 29% of third downs.', 'The secondary has not allowed a 100-yard receiver since Week 4.', 'The defensive coordinator has turned down two head-coaching interviews.', 'Is this the best defense of the Mahomes era?'],
      mustNot: ['SLIDE 5', 'SLIDE 8'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 5, templates: ['tweet'], tweets: 1 },
        { n: 8, templates: ['question'], lines: ['Is this the best defense of the Mahomes era?'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 37. Headline + narrative with a quote in the middle, MLB ────────────
  {
    id: 'mlb-narrative-with-inline-quote',
    sport: 'mlb',
    classes: ['quote-attribution', 'cover-slides'],
    brief: `SLIDE 1 – TITLE
Paul Skenes Has a Message for His Doubters
SLIDE 2 – WHAT HE SAID
After his 15th win, Skenes was asked about his innings limit.
He didn't hold back:
"Count the innings in October. That's the only number I care about."
Pittsburgh has not announced a shutdown date.`,
    expect: {
      slides: 2, sections: 2,
      must: ['Paul Skenes Has a Message for His Doubters', 'After his 15th win, Skenes was asked about his innings limit.', "Count the innings in October. That's the only number I care about.", 'Pittsburgh has not announced a shutdown date.'],
      mustNot: ['SLIDE 1', 'TITLE', 'SLIDE 2'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['quote', 'text'], lines: ['WHAT HE SAID'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 38. One-line comma list of landing spots + a mood-board link, NHL ──
  {
    id: 'nhl-comma-list-moodboard-url',
    sport: 'nhl',
    classes: ['reference-url', 'single-slide'],
    brief: `Where Could Mitch Marner Land? (cover)
5 fits, best to worst: Rangers, Golden Knights, Hurricanes, Kraken, Blackhawks
mood board → https://www.pinterest.com/pin/000000000000000001/`,
    expect: {
      slides: 1,
      must: ['Where Could Mitch Marner Land?', 'Rangers', 'Golden Knights', 'Hurricanes', 'Kraken', 'Blackhawks'],
      mustNot: ['(cover)', 'mood board', 'pinterest.com'],
      perSlide: [{ n: 1, templates: ['list', 'cover', 'panels'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 39. Two-slide bracket with seeds (NHL playoff pairs) ────────────────
  {
    id: 'nhl-playoff-bracket-two-slides',
    sport: 'nhl',
    classes: ['bracket', 'tab-table'],
    brief: `Stanley Cup Playoff Predictions
Eastern Conference
Round 1\tPick
(1) Panthers vs (8) Senators\tPanthers in 5
(2) Capitals vs (7) Canadiens\tCapitals in 6
(3) Hurricanes vs (6) Devils\tHurricanes in 7
(4) Maple Leafs vs (5) Lightning\tLightning in 6
Western Conference
Round 1\tPick
(1) Jets vs (8) Blues\tJets in 6
(2) Stars vs (7) Wild\tStars in 5
(3) Golden Knights vs (6) Kings\tKings in 7
(4) Oilers vs (5) Avalanche\tOilers in 7
Stanley Cup Final
Panthers vs Oilers\tPanthers in 6

-- bracket should flow over 2 frames, east first then west + the final --`,
    expect: {
      slides: 2,
      must: ['Stanley Cup Playoff Predictions', 'Eastern Conference', 'Western Conference', '(1) Panthers vs (8) Senators', 'Panthers in 5', '(4) Oilers vs (5) Avalanche', 'Oilers in 7', 'Stanley Cup Final', 'Panthers in 6'],
      mustNot: ['bracket should flow over 2 frames', 'east first then west'],
      perSlide: [
        { n: 1, templates: ['bracket'], lines: ['Eastern Conference', '(1) Panthers vs (8) Senators', '(4) Maple Leafs vs (5) Lightning', 'Lightning in 6'] },
        { n: 2, templates: ['bracket'], lines: ['Western Conference', '(1) Jets vs (8) Blues', '(4) Oilers vs (5) Avalanche', 'Panthers in 6'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 40. Story slides with "Slide One" words, tennis ─────────────────────
  {
    id: 'tennis-slide-word-numbers',
    sport: 'tennis',
    classes: ['messy-casing', 'cover-slides'],
    brief: `Slide One: Iga Swiatek's Clay Streak Is Over
Slide Two: How it ended
She lost in three sets after leading by a break in the decider.
It was her first loss on clay in 26 matches.
Slide Three: What's next
She heads to the grass season as the No. 2 seed.`,
    expect: {
      slides: 3, sections: 3,
      must: ["Iga Swiatek's Clay Streak Is Over", 'She lost in three sets after leading by a break in the decider.', 'It was her first loss on clay in 26 matches.', 'She heads to the grass season as the No. 2 seed.'],
      mustNot: ['Slide One', 'Slide Two', 'Slide Three'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text', 'stats'], lines: ['How it ended'] },
        { n: 3, templates: ['text', 'cover'], lines: ["What's next"] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 41. F1 tab table with highlight by team colour ──────────────────────
  {
    id: 'f1-tab-table-team-highlight',
    sport: 'f1',
    classes: ['tab-table', 'table-highlight'],
    brief: `Constructors' standings after Abu Dhabi\t\t\nmake Ferrari's row red\nPos\tTeam\tPoints\n1\tMcLaren\t666\n2\tFerrari\t652\n3\tRed Bull\t589\n4\tMercedes\t468\n5\tAston Martin\t94`,
    expect: {
      slides: 1,
      table: { rows: 5, cols: 3 },
      must: ['McLaren', '666', 'Ferrari', '652', 'Aston Martin'],
      mustNot: ["make Ferrari's row red"],
      highlight: { row: 'Ferrari', color: 'red' },
      perSlide: [{ n: 1, templates: ['table'] }],
      maxNotes: 2, research: false,
    },
  },
  // ── 42. Single slide that is only X links (3), soccer ───────────────────
  {
    id: 'soccer-links-only-brief',
    sport: 'soccer',
    classes: ['tweet-3', 'single-slide'],
    brief: `Fans after the derby
${x('derbyfan_one', '1960011122233380001')}
${x('derbyfan_two', '1960011122233380002')}
${x('derbyfan_three', '1960011122233380003')}`,
    expect: {
      slides: 1, tweetLinks: 3,
      must: [],
      mustNot: [],
      perSlide: [{ n: 1, templates: ['tweet'], tweets: 3 }],
      maxNotes: 2, research: false,
    },
  },
  // ── 43. Golf multi-panel by round (grouped), Google-Docs bullets ───────
  {
    id: 'golf-grouped-by-round',
    sport: 'golf',
    classes: ['grouped-sections', 'gdocs-artefacts'],
    brief: `SLIDE 1 – HOW THE MASTERS WAS WON\nSLIDE 2 – ROUND BY ROUND\nROUND 1\n\t•\tA bogey-free 66 to share the lead.\nROUND 2\n\t•\tTwo eagles on the back nine.\n\t•\tA three-shot lead at the halfway mark.\nROUND 3\n\t•\tA level-par 72 in swirling wind.\nROUND 4\n\t•\tBirdies on 13, 15 and 16 to pull away.`,
    expect: {
      slides: 2, sections: 2,
      must: ['HOW THE MASTERS WAS WON', 'ROUND 1', 'A bogey-free 66 to share the lead.', 'Two eagles on the back nine.', 'A level-par 72 in swirling wind.', 'Birdies on 13, 15 and 16 to pull away.'],
      mustNot: ['SLIDE 1', 'SLIDE 2'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['panels'], lines: ['ROUND BY ROUND', 'ROUND 4'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 44. Nine-slide carousel with a "POST 2" tail that must be ignored ───
  {
    id: 'mlb-nine-slides-with-post-two-tail',
    sport: 'mlb',
    classes: ['long-carousel', 'multi-post'],
    brief: [
      'POST 1',
      'Cover: 8 Pitchers Who Could Win the Cy Young Next Year',
      ...Array.from({ length: 8 }, (_, i) => `Slide ${i + 2} - Candidate ${i + 1}\nCandidate ${i + 1} posted a ${(2.1 + i * 0.15).toFixed(2)} ERA over his last 20 starts.`),
      'POST 2',
      'Cover: The Worst Contracts in Baseball',
      'Slide 2 - The list',
      'Every deal on this list runs through at least 2029.',
    ].join('\n'),
    expect: {
      slides: 9, posts: 2,
      must: ['8 Pitchers Who Could Win the Cy Young Next Year', 'Candidate 1 posted a 2.10 ERA over his last 20 starts.', 'Candidate 8 posted a 3.15 ERA over his last 20 starts.'],
      mustNot: ['POST 1', 'POST 2', 'The Worst Contracts in Baseball'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 9, templates: ['text', 'stats'], lines: ['Candidate 8'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 45-49. Negative controls: the person's own copy uses words that look
  //    like directions (highlight ... in, image of, reference, title, post N,
  //    slide). They must be PRINTED. A reader that strips harder loses here.
  {
    id: 'nhl-copy-highlight-in-overtime',
    sport: 'nhl',
    classes: ['direction-words-as-copy', 'cover-slides'],
    brief: `Cover: The Highlight of His Night Came in Overtime
Slide 2 - How it happened
Kirill Kaprizov scored twice in regulation, then won it 41 seconds into overtime.
Slide 3 - The bigger picture
It was his fourth overtime winner of the season.`,
    expect: {
      slides: 3, sections: 3,
      must: ['The Highlight of His Night Came in Overtime', 'Kirill Kaprizov scored twice in regulation, then won it 41 seconds into overtime.', 'It was his fourth overtime winner of the season.'],
      mustNot: ['Slide 2', 'Slide 3'],
      perSlide: [
        { n: 1, templates: ['cover'], lines: ['The Highlight of His Night Came in Overtime'] },
        { n: 2, templates: ['text', 'stats'], lines: ['How it happened'] },
        { n: 3, templates: ['text', 'stats', 'cover'], lines: ['The bigger picture'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  {
    id: 'wnba-copy-image-of-consistency',
    sport: 'wnba',
    classes: ['direction-words-as-copy', 'cover-slides'],
    brief: `SLIDE 1 – THE IMAGE OF CONSISTENCY
SLIDE 2 – THE STREAK
Kelsey Plum has scored in double figures in 40 straight games.
Image of consistency: she has not missed a game in three seasons.
(photo: Plum at the free-throw line)`,
    expect: {
      slides: 2, sections: 2,
      must: ['THE IMAGE OF CONSISTENCY', 'Kelsey Plum has scored in double figures in 40 straight games.', 'Image of consistency: she has not missed a game in three seasons.'],
      mustNot: ['photo: Plum at the free-throw line', 'SLIDE 2'],
      perSlide: [
        { n: 1, templates: ['cover'], lines: ['THE IMAGE OF CONSISTENCY'] },
        { n: 2, templates: ['text', 'stats'], lines: ['THE STREAK', 'Image of consistency: she has not missed a game in three seasons.'], people: ['Kelsey Plum'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  {
    id: 'soccer-copy-post-and-reference-point',
    sport: 'soccer',
    classes: ['direction-words-as-copy', 'closing-question'],
    brief: `COVER – HAALAND'S FASTEST FIFTY
SLIDE 2 – HOW HE GOT THERE
He hit the post 2 times before his first goal of the night.
Reference point: the previous record holder needed 65 games.
SLIDE 3
Can anyone catch him this season?`,
    expect: {
      slides: 3, sections: 3,
      must: ["HAALAND'S FASTEST FIFTY", 'He hit the post 2 times before his first goal of the night.', 'Reference point: the previous record holder needed 65 games.', 'Can anyone catch him this season?'],
      mustNot: ['SLIDE 2', 'SLIDE 3'],
      perSlide: [
        { n: 1, templates: ['cover'] },
        { n: 2, templates: ['text', 'stats'], lines: ['He hit the post 2 times before his first goal of the night.', 'Reference point: the previous record holder needed 65 games.'] },
        { n: 3, templates: ['question'], lines: ['Can anyone catch him this season?'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  {
    id: 'tennis-copy-title-race',
    sport: 'tennis',
    classes: ['direction-words-as-copy', 'messy-casing'],
    brief: `Title Race: Two Players, One Year-End No. 1
slide 2: where it stands
Aryna Sabalenka leads by 340 points with two events left.
The highlight of her year came in Melbourne.
slide 3: what's left
Iga Swiatek needs a title in Riyadh to pass her.`,
    expect: {
      slides: 3, sections: 3,
      must: ['Title Race: Two Players, One Year-End No. 1', 'Aryna Sabalenka leads by 340 points with two events left.', 'The highlight of her year came in Melbourne.', 'Iga Swiatek needs a title in Riyadh to pass her.'],
      mustNot: ['slide 2:', 'slide 3:'],
      perSlide: [
        { n: 1, templates: ['cover'], lines: ['Title Race: Two Players, One Year-End No. 1'] },
        { n: 2, templates: ['text', 'stats'], lines: ['where it stands', 'The highlight of her year came in Melbourne.'] },
        { n: 3, templates: ['text', 'stats', 'cover'], lines: ["what's left"] },
      ],
      maxNotes: 2, research: false,
    },
  },
  {
    id: 'mlb-copy-slide-into-home',
    sport: 'mlb',
    classes: ['direction-words-as-copy', 'cover-slides'],
    brief: `SLIDE 1 - THE SLIDE THAT SENT THEM TO THE SERIES
SLIDE 2 - THE PLAY
Bobby Witt Jr. scored from second on a shallow single.
His head-first slide beat the tag by inches.`,
    expect: {
      slides: 2, sections: 2,
      must: ['THE SLIDE THAT SENT THEM TO THE SERIES', 'Bobby Witt Jr. scored from second on a shallow single.', 'His head-first slide beat the tag by inches.'],
      mustNot: ['SLIDE 1 -', 'SLIDE 2 -'],
      perSlide: [
        { n: 1, templates: ['cover'], lines: ['THE SLIDE THAT SENT THEM TO THE SERIES'] },
        { n: 2, templates: ['text', 'stats'], lines: ['THE PLAY', 'His head-first slide beat the tag by inches.'] },
      ],
      maxNotes: 2, research: false,
    },
  },
  // ── 50-52. Brief hardening (2026-12-08): shapes the live probe broke ──
  // A ranking pasted as "1 Team" lines (no "." or "#"): it is the person's
  // list, never replaced by a web check of another ranking.
  {
    id: 'cfb-bare-numbered-ranking',
    sport: 'college',
    classes: ['messy-casing'],
    brief: `POLL TOP 10 - WEEK 12

1 Northfield State
2 Lakeside Tech
3 River Valley
4 Cedar Point
5 Mount Harmon
6 Pine Ridge
7 Westbrook
8 Eastgate
9 Summit Bay
10 Harbor City`,
    expect: {
      slides: 2,
      table: { rows: 10, cols: 2 },
      must: ['POLL TOP 10 - WEEK 12', 'Northfield State', 'Mount Harmon', 'Pine Ridge', 'Harbor City'],
      perSlide: [{ n: 1, templates: ['list'], lines: ['Northfield State'] }],
      maxNotes: 2, research: false,
    },
  },
  // The person's own "<" and ">" are copy ("<3", "<20 minutes", "3 < 5"),
  // never an HTML tag that takes the words between them (and a slide) away.
  {
    id: 'nba-angle-brackets-as-copy',
    sport: 'nba',
    classes: ['cover-slides', 'messy-casing'],
    brief: `Cover: Riley Vance <3 home fans
Slide 2: Bench minutes <20 for the starters, >35 for Vance
Slide 3: Score was 3 < 5 at half and 7 > 2 in OT`,
    expect: {
      slides: 3, sections: 3,
      must: ['Riley Vance <3 home fans', 'Bench minutes <20 for the starters, >35 for Vance', 'Score was 3 < 5 at half and 7 > 2 in OT'],
      mustNot: ['Cover:', 'Slide 2:', 'Slide 3:'],
      maxNotes: 2, research: false,
    },
  },
  // A carousel that writes each entry's number on its own slide supplies its
  // data: no paid web check (it found nothing and ran on every design).
  {
    id: 'nba-written-slides-no-research',
    sport: 'nba',
    classes: ['cover-slides', 'closing-question'],
    brief: `COVER: 5 rookies who already look like stars
Slide 2: Marcus Dell - 21.4 PPG, the No. 1 pick is living up to it
Slide 3: Owen Pratt - 17.8 PPG off the bench
Slide 4: Theo Lang - 19.0 PPG and highlight dunks nightly
Slide 5: Kai Brenner - 41% from three
Slide 6: Jace Moreau - 15.2 PPG in his first year
Slide 7: Which rookie wins ROY? Comment below
Note: use the blue ES style, keep it punchy`,
    expect: {
      slides: 7, sections: 7,
      must: ['5 rookies who already look like stars', 'Marcus Dell - 21.4 PPG, the No. 1 pick is living up to it', 'Kai Brenner - 41% from three'],
      mustNot: ['Note: use the blue ES style, keep it punchy'],
      maxNotes: 2, research: false,
    },
  },
  // A style wish in front of the copy ("Make it pop: …") is a direction; the
  // words after it are the post (round 2: it was refused as directions only).
  {
    id: 'nfl-style-wish-before-copy',
    sport: 'nfl',
    classes: ['direction-words-as-copy', 'single-slide'],
    brief: `Make it pop: Ravens clinch the AFC North
Baltimore has won six straight games.`,
    expect: {
      slides: 1,
      must: ['Ravens clinch the AFC North'],
      mustNot: ['Make it pop'],
      maxNotes: 2, research: false,
    },
  },
  // One stat a line under a headline is a stat line, not a ranked list.
  {
    id: 'nfl-stat-units-not-a-ranking',
    sport: 'nfl',
    classes: ['single-slide', 'messy-casing'],
    brief: `Rough night for the Jets QB
1 TD
2 INT
3 sacks`,
    expect: {
      slides: 1,
      must: ['Rough night for the Jets QB'],
      perSlide: [{ n: 1, templates: ['cover', 'stats', 'text'] }],
      maxNotes: 2, research: false,
    },
  },
];

export default CASES;
