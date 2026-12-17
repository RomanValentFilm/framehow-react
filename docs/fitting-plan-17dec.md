# FITTING — what Roman and Claude agreed on 17 Dec 2026 (in words, before building)

"WE ARE DOING ONLY FITTING NOW" — every change below is for projects of kind `fitting` only.
Framehow's own projects (16:9, 9x16) stay exactly as they are. Work on DEV only (Fitting's doors are open on the
dev address since v5.0.416; framehow.com/app and the App Store app stay shut). Shared files (turn rules, grid,
camera, big view, sync) are Framehow's too → full run before anything goes live.

## 1. No main picture (Way B)
- A fitting has NO main picture. A talent's card is its stack of LOOKS.
- The camera's first shot becomes LOOK 1 (today: the TALENT picture "TL"). Swipe on a card goes 1, 2, 3 — look 1 never twice.
- CAST shows, for each talent, the look with the MOST STARS; if none has stars, look 1.
- Old fitting projects must still open and not crash; their old TALENT pictures are simply not shown. Nothing is
  deleted or converted. ("they will be deleted… I don't mind")
- PARKED, hidden but kept in the code and the data, to come back later: the TALENTS strip (main), REFS, NOTES.

## 2. The bar
- Desktop and iPad:  GROUP (left) — CAST · LOOKS · PICK (middle) — PHOTOS (right).
- iPhone: all five buttons visible at once, no sliding.
- Names: CAST BOARD → CAST · LOOKS GALLERY → PICK · LIBRARY → PHOTOS.

## 3. CAST (the grid)
- Upright iPad and iPhone: 2 cards in a row, filling the width. CAST works upright (today the grid needs landscape).
- Desktop and iPad sideways: 2 in a row, each card as big as if there were 3, the pair centred (same order everywhere).
- iPhone sideways: not used. A notice over the page: "TURN THE SCREEN VERTICAL", with the existing turn icon, arrows
  pointing the other way. (A web page cannot lock rotation; the Fitting store app will be locked upright.)
- Padding to start with: sides 1 %, between cards 1 %, top 1 % (was 3 / 3 / 2 %).
- A new project starts with ONE talent card, top left.
- Under a card: only HIDE and PICK. (NEW, LOAD, CAM, DRAW, WRITE, COPY, PASTE are gone there.)
- "+ NEW": its own place after the last card. The place may be as big as a card (background colour); the button in
  its middle is about a QUARTER of a card: 60 % black, no outline, white text, two lines, centred:  "+" / "NEW".
- Tap on a talent's photo (not on stars, full-screen arrow or swipe arrows) → LOOKS, on that talent.
- PICK under the card → PICK, on that talent. PICK in the bar → PICK on the talent one is on.
- Photos are shot in LOOKS, not in CAST. A brand-new talent shows an empty card; tapping it opens LOOKS with an
  empty look 1 ready for the camera.

## 4. Names
- A new talent is NAME1, the next NAME2, … (today every new one is "Name").
- Each talent has its own name; renaming changes only that talent — on its CAST card and on EVERY one of its look
  cards, where the word "LOOK" stands today. The tabs stay L1, L2, L3.

## 5. PICK (was LOOKS GALLERY)
- Talent by talent (A): the name, then only that talent's looks under it.
- Looks in a row: desktop and iPad sideways 5 · iPad upright 3 · iPhone upright 2.
- Dark background as today (so it reads differently from the light CAST page). No CLOSE button — one leaves with CAST or LOOKS.

## Build order (each step shown to Roman on DEV before the next)
1. Bar + CAST layout, including CAST upright.   2. No main picture (camera → look 1, card, swipe, star rule).
3. Names.   4. PICK 5 / 3 / 2.   5. iPhone sideways notice.
Rule 55 applies: built and tested for big projects. Rule 68: a plain screen recording on a real device when done.
