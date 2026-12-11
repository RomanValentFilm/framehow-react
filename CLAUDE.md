# Framehow React — Project Notes

## THE SHORT RULES — when Roman says "rules", re-read THIS block and say so (4 Nov)

Every one of these was agreed in a working session. Breaking one costs an hour.

1. READ FIRST: CLAUDE.md, TOMORROW.md, and FACTS.md before any advice that costs time or money.
2. NO GUESSING. Trace the path, grep every place. End an answer that asks him to act,
   decide or pay with "checked: <what>" or "NOT checked: <what>".
3. SHORT ANSWERS. Only notes that are interesting. Plain words.
4. ONLY A COMMAND GOES IN A CODE BOX. The three label lines stay PLAIN TEXT above it:
   what changed · `vX.Y.ZZZ · #N` · `run R ~time to dev (not live)`.
5. APPROX TIME above every command and every test run — always.
6. THE DEPLOY COMMAND IS THE SCRIPT, one line, nothing else:
   `cd ~/Desktop/"Framehow Files"/framehow-react && FH_NOTEST=1 npm run deploy -- <run> "<what changed>"`
   It ends with a SOUND and the line `--- Dev is up (vX · #N, run R) — say zzz — sound played ---`.
   If the box shows anything else, Roman says "script" and does not run it.
   EVERY LINE ENDS WITH ITS NUMBER (Roman, 9 Nov): deploy or test, the last line in the
   Terminal names the run and says zzz — `--- Dev is up (vX · #N, run R) — say zzz … ---` or
   `--- Run R tests done (green|RED) — say zzz — sound played ---` — so Roman always knows
   which one just finished. The same number stands above the command Claude handed over.
   THE SERVER has its own one line with the same ending (9 Nov): `npm run server -- <run> "<what>"`
   (`FH_MIGRATION=00NN_x.sql` in front runs that migration first). Never a bare `wrangler deploy`.
   CAFFEINATED (5 Nov, Roman): every deploy or test line keeps the Mac awake for its whole
   length — `npm run deploy` is `caffeinate -dims sh scripts/deploy.sh`, and e2e.sh runs its
   tests under caffeinate too. Never a bare `npx playwright` or `sh scripts/deploy.sh`.
7. "4 STEPS SAVE": 1 check the current version in state.ts · 2 the one command (rule 6) ·
   3 Roman pastes the output · 4 ONLY THEN bump state.ts AND syncTrace.ts, add the release note.
8. RUN NUMBERS count up by one per deploy or test run; the app's #N must match syncTrace.ts.
   Roman reads the number in the app log (tap the logo three times) — he checks it, so get it right.
9. "zzz" = Roman is done with what he was asked to do; continue.
10. NEVER LOSE WORK: every deploy commits and pushes to GitHub, copies to framehow-react-versions.
11. ALL NEW TEXT IS CENTRED (Roman, 10 Nov): every box, card, notice or line added to the app has its text — and its buttons — centred. No left-aligned text in anything new.
12. TEXTS ARE AGREED FIRST (10 Nov, a box went out with words Roman never saw): every sentence the user will read is shown to Roman and agreed before the deploy line — headline, body, buttons.
11. ROMAN IS IN PRAGUE (CET). Run `date` before any time-of-day word.
12. iPad scrolling and bar rules are hard-won (#481 and friends): iPhone-only fixes stay iPhone-only.
13. Do ONLY what was asked; if something next to it is worth doing, say so and wait.
    DECISIONS (6 Nov, Roman): small layout/wording calls (where a button sits, a label) I make
    and say so; anything creative or logical — how a moment looks or behaves, picture quality,
    what is kept or dropped, the order of things — is AGREED FIRST, in words, BEFORE any deploy
    line is given. The deploy line comes only after "yes".
14. The app runs on Roman's Mac/phone; I never run his commands. He pastes the output.


## HOW WE WORK — READ THIS FIRST, EVERY SESSION

Agreed with Roman on 8 September, after a run of days where things settled weeks
ago were quietly undone. The cause is not mysterious: nothing carries over
between sessions except what is written in these files. A rule that only ever
lived in a conversation is gone.

**1. Nothing counts until it is written down here, in Roman's words.**
When he settles a rule, write it that minute and show him the line. If it is
only in the chat, treat it as not agreed. He says **"write the rule"**; the
right home is:
  - how we work together → this file
  - how the app must behave → the top of `test/resort-bench.ts`
  - where things stand and what is next → `TOMORROW.md`
He says **"show me the rule"** → paste the line back with the file it is in.

**2. Read this file and TOMORROW.md at the start of every session**, and say
back the three things that constrain the day before touching anything. Twenty
seconds. It is what would have caught "WE WORK ON DEV".

**3. Before making a change, name the rule being followed and where it is
written.** If there is no line to point at, ask — do not guess.

**4. Do ONLY what was asked.** Not the neighbouring thing. He said iPad and got
iPad and phone; he asked what an item WAS and the work was started instead. If
something next to it looks worth doing, say so and wait.

**5. Roman's check, and he should use it freely: "did you trace it, or are you
reasoning?"** The honest answer is "reasoning" more often than it should be, and
that answer means: go and read the code before saying another word.

A sixth thing, honestly: long sessions get worse, not better. Ending one while
the notes are good and starting fresh beats pushing through — the notes are the
memory, not the conversation.

## READ TOMORROW.md FIRST

`TOMORROW.md` in this folder holds where the work stopped, what is deployed, what
is broken and why, and the plan in order. Read it before doing anything else at
the start of a session — it is written to be the handover.

## TWO RULES THAT WOULD HAVE CAUGHT EVERY MISTAKE OF 7 SEPTEMBER

**1. Before saying a fault EXISTS — trace the path a person takes to reach it.**

Reading one function and reasoning forward is not evidence. On 7 September I read
"the push only sends a picture when there is one", concluded that clearing a
picture leaves it on the server, and told Roman it was an everyday fault. It is
not: there is no button that clears a picture and leaves the card. Deleting a
card records a note and the server deletes it properly (`actions.ts:622-627`).
One grep would have shown that. If the path has not been traced, say **"not
traced"** instead of stating it as fact.

**2. Before saying a fix is DONE — grep for every other place doing the same job.**
The long version is below.

**3. A change that DELETES anything gets its danger traced BEFORE the deploy
command is handed over, not after.**

Write down the sentence "this could wipe X if Y", then go and prove Y cannot
happen — in the code, with line numbers. #476 taught this: the honest fear was
"a device that does not know about a drawing tells the server there isn't one".
It is safe (the app reads strokes from the MERGED answer, `accountFlow.ts:2760`,
never from the bare one) — but that was checked after Roman had already run the
deploy. Right answer, wrong order.

Neither takes a minute. Between them they cover the whole failure mode: filling a
gap with reasoning instead of reading.

## NEVER FIX ONE OF TWO. GREP FIRST.

**Before saying a fix is done, search the codebase for every other place that
does the same thing.** Not "the place I found" — every place.

This is the fault that has cost the most days on this project, and it keeps
coming back in the same shape: one job, two copies, and only one of them mended.

- `decideResort` had the rules; the SORT NOW button had a private copy that
  didn't. Every icon fault for a day lived in that gap (#445).
- Red was painted in TWO places. #443 gated one and missed the other, so red
  still appeared while the sheet was being built (#444).
- `startFromScratch()` was called from the project list's delete AND from the
  deleted-project dialog. #471 and #472 mended the first; the second went on
  pushing at a deleted project until Roman's log caught it in one minute (#473).
- `clearPushedFingerprints()` emptied the guard three hundred lines above the
  code that relied on it, so one project's frames were adopted by another (#417).

So: when a symbol, a string, a status code or a decision is changed, run
`grep -rn` for it across `src/`, `backend/src/`, `test/` and `e2e/` and read
EVERY hit before reporting. The five seconds that costs is the cheapest thing
in this project.

## READ FACTS.md FIRST — before ANY advice that makes Roman act, pay or ask others
(2 Nov: Claude sent him to change tingefilms.com and get a new mailbox — he
started paying people in Germany — while framehow.com already named Tinge
Films and info@framehow.com already existed. Both were in TOMORROW.md.)
Rule: grep the notes and code for the thing first, quote what is already
there, THEN advise. New accounts/domains/mails go into FACTS.md at once.
EVERY answer that asks Roman to act, decide or pay ENDS with one line:
  checked: <file/line, log line, test run, or link>   — or —
  NOT checked: <what is a guess>
No such line = Roman treats it as a guess and does not act (2 Nov).
NO INTERNALS IN ANSWERS (6 Nov, Roman): no commit ids, hashes, file paths or line numbers in
the text he reads — after "zzz" the answer is "deploy worked" or what went wrong, plus the
version that is up (vX · #N) and the next step he has to do. Such details belong in the checked line only when they say something to him.
SHORT (5 Nov, Roman: "a bit vague... shorten"): one line, at most two
sources, no explanations in brackets. "checked: changeStamps.ts, your log 21:05."
If nothing in the answer is a guess, the NOT-checked half is left out.

## FACTS, NOT ASSUMPTIONS (29 Oct, Roman: "you guess and touch only the surface")
1. Before saying anything: read the CURRENT code and the LATEST log. Say only
   what is in them; anything not proven is said to be not proven.
2. No change without the cause shown in the code or the log. Look in our own
   code first (29 Oct: the cause was our own 27 Oct finger block, found last).
3. Durations from the last real run (e2e-log), never from old notes. BIG DAY = file 29 only, 11 tests, 15.7 min (run 552). The FULL run (npm run t, 288 tests, 52 files) is a different thing — about 1 hour per Roman, not measured by Claude yet.
4. Before handing over a test: check it measures the right thing at the right
   moment (29 Oct: card measured before the click; middle shot found "none").
5. A pasted log: check its times are new before reading anything into it.
6. EVERY line handed over (test or deploy) starts with one header line:
   "Run <n> · <what it does> · about <time>" — the number and the time ALWAYS,
   the time from the last real run, or "not measured yet" plus a rough figure.
7. ANSWERS: only what is interesting — short notes, no lists of what went fine
   unless asked (30 Oct, Roman). A deploy line is given EXACTLY like this:
     new export, Main Frame + One Selected Frame, PDF and Keynote,
     v5.0.132 · #684,
     run 558 1 min to dev (not live)
   then the code block. Nothing else.
   THE THREE LINES ARE PLAIN TEXT — NEVER inside a code block. ONLY the command to
   paste goes in the box (2 Nov, Roman: he pasted the label lines into the Terminal
   because they sat in a box and got "command not found").

## TURNING THE DEVICE WHILE A BUTTON'S SCREEN IS OPEN — docs/turn-rules.md
DRAW, CAM, WRITE, MAX VIEW — the interaction with the pictures/canvases, only these four: the page ignores turns until it is closed, then
lands in the view where the button was pressed, the card at the same place;
3x2 never comes back by itself. Read docs/turn-rules.md before touching any of them.

## NOTHING SCROLLS BEHIND WHAT IS OPEN ON TOP (11 Dec, Roman — a product rule)
- No page scrolls behind a layer, box, notice or menu that is open on top (draw view, full view, camera, framing screen, WRITE, every box, the picture box, the Menu, SORT BY…).
- Everything INSIDE the open thing scrolls: its lists, its fields, the picture box.
- A menu longer than the screen scrolls itself — never the page behind.
- SETUPS is NOT a layer: with SETUPS open, the storyboard behind it scrolls.
- Done in ONE place: src/lib/modalScrollGuard.ts (LAYERS). A new box, sheet or menu goes into LAYERS (or is named …Modal / …Overlay / …Sheet). Test 98.

## ALWAYS SAY HOW LONG A TEST RUN WILL TAKE

Roman is waiting at the other end with nothing to look at. Every time a run is
handed over, say the expected time with it. Rough figures:

- the whole suite — about 10 minutes
- the sync core (01, 02, 03, 05, 06, 07) — about 2.5 minutes
- one file — 30 seconds to a minute
- the random day on its own — about 2 minutes

## A CODE BLOCK MEANS "PASTE THIS" — NOTHING ELSE EVER GOES IN ONE

Roman reads a fenced block as a command to run, every time. So the ONLY thing
that may appear in one is a command he is meant to paste. Never git log output,
never a file listing, never a snippet of code being discussed, never a version
history. All of that goes in plain words in the reply.

## CHECK THE STATE BEFORE HANDING OVER A COMMAND — ESPECIALLY A GIT ONE

A command is only correct for the state the folder is actually in. On 8
September a `git commit --amend` was handed over twice: the first run did the
job, the second renamed the WRONG commit and force-pushed it. Nothing was lost,
but the history had to be mended twice.

So: before any command that amends, resets, force-pushes, deletes or tags, run
`git log -3 --format="%h %s"` and `git status --porcelain` FIRST, and write the
command for what is really there. Never re-offer a command that may already have
been run.

## NEVER HAND OVER A COMMAND WITH A PLACEHOLDER IN IT

Roman pastes what he is given, and he is right to. A template with `MESSAGE` or
`vX.Y.ZZZ` in it will be run exactly as written — it happened on 8 September and
put a commit called "MESSAGE" into the history. Every command handed over is
COMPLETE and ready to paste: the real commit message, the real version, the real
branch. Templates belong in this file, never in the chat.

## HOW ROMAN WANTS TO BE ANSWERED — NOT NEGOTIABLE

Agreed 9 September, after being asked several times.

- **WORDS ONLY. No log excerpts, no code, no file paths, no line numbers, no
  version numbers pasted back at him.** He does not read them and they bury the
  answer. Say what happened in plain sentences.
- **THE ONLY THING THAT EVER GOES IN A CODE BLOCK IS A DEPLOY COMMAND HE MUST
  PASTE.** Nothing else. Not a test command, not git output, not a snippet being
  discussed. He has mistaken these for commands before and run them.
- **THREE SENTENCES MAXIMUM** unless he asks for more.
- Findings go in the files and in TOMORROW.md, where they belong — not into the
  chat.
- **EVERY COMMAND HANDED OVER IS LABELLED, ABOVE THE BOX, WITH WHAT IT IS, THE
  RUN NUMBER AND HOW LONG IT TAKES.** Two kinds only:
      SIMULATOR TEST — RUN 152 — about 90 seconds
      DEPLOY — v4.9.188 · #491
  Without the label he cannot tell a test from a deploy, and he has run the
  wrong one. Forgotten once on 9 September; do not forget it again.

## NEVER SEARCH-AND-REPLACE ACROSS A FILE THAT CONTAINS THE NEW HELPER

9 September, and it reached Roman's devices. A helper `isStoryFlow(orderId)` was
added to replace thirteen copies of `orderId === '__storyflow__'`. The same
blanket replace then rewrote the helper's OWN body into `return isStoryFlow(...)`
— it called itself. Every shooting order and every story flow crashed on opening,
and it went out in a deploy.

Write the helper, then replace the callers, then READ THE HELPER BACK. A one-line
check that its body does not contain its own name costs nothing and would have
caught it before the build.

## ROMAN IS IN PRAGUE (CET) — LOOK AT THE CLOCK BEFORE NAMING THE TIME OF DAY

Run `date` before writing "tonight", "tomorrow morning", "good night" or any
other time-of-day word. 4 Nov: I wished him good night in the morning, from a
guess. The sandbox clock is already CET; there is no excuse for guessing.

## THE DEVICE SAVE NAMES ITS PICTURES SINCE v5.0.265 (12 Nov) — NO OLDER BUILD ON A DEVICE THAT RAN IT
From v5.0.265 the project saved on the device (IndexedDB `framehow` › state › currentProject) and every copy in
`pending` hold `fhpic:<name>` where a picture was; the pictures are in the database `framehow-pics`, one each
(src/lib/picStore.ts). A build older than v5.0.265 would read those names as pictures. Never deploy an older
build to an address where v5.0.265+ has run (dev since 12 Nov; LIVE SINCE v5.0.270, 12 Nov 21:43 — no live release below v5.0.265 ever again).
`npm run bench:save` must be green before any change to persistence.ts or picStore.ts goes out.

## THE DEPLOY COMMAND IS THE SCRIPT, NEVER HAND-WRITTEN (4 Nov, Roman)

On 4 Nov I hand-wrote the deploy chain all afternoon and dropped the beep,
the version echo and once the GitHub push. The script has all of it. The ONLY
deploy command ever handed over is:

    FH_NOTEST=1 npm run deploy -- <run> "<what changed>"

(FH_T="…" instead of FH_NOTEST=1 when tests should run first; FH_LIVE=1 for
live.) It commits, pushes to GitHub, copies to framehow-react-versions, builds,
uploads to dev, prints `--- Dev is up (vX · #N, run R) — say zzz — sound played ---`.
Shell steps (`npx cap sync ios`, `npm i …`) go BEFORE it in the same line.
The three plain-text label lines above the box stay as they are.

## THE DEPLOY LINE MUST PRINT WHAT IT DEPLOYED

Roman asked for this and it is not optional: every deploy command ends by
echoing the version and build number it just put up, read out of the source
files — not typed by hand, which is how the log came to say 404 for a 410
(#474). The two greps target the CONSTANTS, not the comments above them:

    V="$(grep -o "APP_VERSION = 'v[0-9.]*'" src/store/state.ts | grep -o "v[0-9.]*") · $(grep -o "SYNC_BUILD_TAG = '#[0-9]*'" src/lib/syncTrace.ts | grep -o '#[0-9]*')"
    … the deploy … ; echo "DEPLOYED: $V"

`V` is captured at the START, while the shell is still in the project folder —
the deploy `cd`s to /tmp/fhdeploy before it finishes.

## Deployment

Git branch is `v4.4`. Cloudflare Pages production branch is `main`.

### 4 STEPS SAVE — when user says "4 steps save", ALWAYS do exactly this:

**Step 1.** Claude checks the CURRENT version in `src/store/state.ts` is the one being saved (NOT bumped yet). Claude tells the user the CURRENT VERSION number.

**Step 2.** Claude gives the user ONE terminal command — THE SCRIPT (4 Nov):
  `cd ~/Desktop/"Framehow Files"/framehow-react && FH_NOTEST=1 npm run deploy -- <run> "<what changed>"`
  It commits, pushes to GitHub, copies to framehow-react-versions/v{CURRENT}, builds,
  uploads to dev and ends with "--- Dev is up (vX · #N, run R) — say zzz — sound played ---".
  Never the steps typed out by hand (that dropped the beep and the push on 4 Nov).

**Step 3.** User pastes the terminal output. Claude confirms it worked.

**Step 4.** Claude bumps APP_VERSION in `src/store/state.ts` and `CLAUDE.md`. Claude shows the user the new version number.

CRITICAL: This procedure is ALWAYS exactly the same. Only the commit message and version number change.

### Dev / preview (commit + build + deploy)
```
cd ~/Desktop/"Framehow Files"/framehow-react && FH_NOTEST=1 npm run deploy -- <run> "<what changed>"
```
(the old hand-typed chain is gone — scripts/deploy.sh does every step, 4 Nov)
- Deploys to preview URL (e.g. `dev.framehow-react.pages.dev`)
- Every deploy MUST be committed to git first so we can diff/rollback

### Production (live — framehow.com/app) — PUSH TO `main`, Cloudflare builds it (12 Oct 2026)
```
cd ~/Desktop/Framehow\ Files/framehow-react && git push origin v4.4:main
```
- The Pages project is CONNECTED TO GITHUB with automatic deployments: production = whatever lands on the `main` branch there. Cloudflare clones, builds (`npm run build`) and publishes it itself, ~2 minutes; watch Workers & Pages → framehow-react → Deployments, Production line.
- 6 Nov: the GitHub push to main did NOT publish (live stayed on v109 for 20+ min, cause unseen). A DIRECT UPLOAD worked that day: `npx wrangler pages deploy dist --project-name=framehow-react --branch=main --commit-dirty=true` → "Deployment complete" in 1 s. USE THAT as the live command after the push; keep the push so main matches.
- (12 Oct) A DIRECT UPLOAD to `--branch main` FAILED on this project ("Failed to publish your Function. Got error: Unknown internal error") — tried three times on 12 Oct; dev direct uploads work. Do not use `wrangler pages deploy … --branch main`.
- `main` is an ancestor of `v4.4`, so the push is a plain fast-forward. Only push a commit a FULL RUN has proven green.
- Serves on **framehow.com/app** (custom domain). First launch: v5.0.000 · #552, 12 Oct 2026. Last live: v5.0.270 · #822, 12 Nov 2026 21:43 (d26b7e4; full run 720: 161 passed, 1 red = the harness's 300-line log, fixed; run 721 that test green, then FH_LIVE push). Before: v5.0.262 · #814, 11 Nov 2026 (8211dd2, FH_LIVE push after green full run 708; 154 passed). Before: v5.0.152 · #704, 6 Nov 2026 (e28bdc6, push + direct upload). Dev: v5.0.171 · #723 (native camera, 6 Nov evening).
- Deploy to production ONLY when user explicitly says so

### Version numbering
- `APP_VERSION` constant in `src/store/state.ts` — displayed in toolbar next to logo
- Format: `v4.6.0XX` where XX increments with each deploy
- Current: `v4.9.088`
- Production: `v4.9.001`

### Clean rebuild (if changes don't appear)
```
cd ~/Desktop/Framehow\ Files/framehow-react && rm -rf dist tsconfig.tsbuildinfo && npm run build && npx wrangler pages deploy dist --project-name framehow-react --branch main
```
- Use when TypeScript incremental build (`tsc -b`) caches stale output
- Deletes `dist` and `tsconfig.tsbuildinfo` to force full recompilation

## Build

- `npm run build` = `tsc -b && vite build && node scripts/postbuild.mjs`
- postbuild writes `_redirects` for SPA routing under /app/ and names the app files in the service worker. NOTHING ELSE: the app's bundle is the app (9 Oct).

## The website — framehow.com, /terms, /privacy — is SEPARATE (9 Oct, Roman)

Three things, three deploys, none touches the others:
- **the website** — `site/public/` (front page `index.html`, `img/framehow-hero.png`, `terms.html`, `privacy.html`). An assets-only Worker named `framehow-site`, routed ONLY to `framehow.com/`, `/terms*`, `/privacy*`, `/img/*`. Deploy from the project root: `npx wrangler deploy --config site/wrangler.toml`. Change a word on the Terms → this deploy only; the app is not rebuilt.
- **the app** — Pages project `framehow-react` at /app (dev branch = dev, main = framehow.com/app).
- **the server** — `backend/`, `cd backend && npx wrangler deploy`.
NEVER add a `framehow.com/*` route to the site Worker — it would take /app with it. The tick box in the account box links to `https://framehow.com/terms` and `/privacy` (absolute), so dev and live read one copy.
- Build must run on Mac (node_modules are darwin-arm64)

## "4 STEPS SAVE" — triggered when user says "4 steps save", "save", "new version", or "save everywhere"
## → the section "4 STEPS SAVE" under Deployment above is the only one. The command is the
##   script (FH_NOTEST=1 npm run deploy -- <run> "…"); bump the version in state.ts AND
##   syncTrace.ts only AFTER the output says "Dev is up". (Old duplicate removed 4 Nov.)

## CRITICAL RULES
- User controls when to deploy. NEVER deploy without explicit permission.
- First-time import flow must NEVER be changed.
- `_v3.4` backup files must NOT be changed.
- Build must run on user's Mac — sandbox can't build.
- `isPhone = Math.min(w, h) <= 430` — iPad is NOT isPhone.
- Git can't use `git checkout --` due to mounted filesystem. Use `git show HEAD:file > /tmp/file && cat /tmp/file > file`.
- Git commit must run on user's Mac (sandbox can't write .git).
- `bumpRenderTick()` needed after in-place state mutations.
- `(window as any).__fh_renderAll` pattern for calling renderAll from imperative code.
- Chrome cache can serve stale JS bundles — fix with DevTools → Application → Storage → Clear site data.

## PENDING WORK (as of v4.6.013)

### Implemented (needs testing on device):
1. **iPad: setup-bar follows view-bar on scroll** — uses CSS `.view-bar.tb-hide + .setup-bar` adjacent sibling selector to adjust `top` when toolbar hides. Scoped under `body.setup-lock`, no `!important`.
2. **iPhone LANDSCAPE: setup-bar sticky below view-bar** — `top:calc(env(safe-area-inset-top) + 26px)` matches actual view-bar height (26px on iPhone).
3. **iPhone PORTRAIT: setup-bar wraps to two lines** — `flex-wrap:wrap` on `.setup-bar-inner` in portrait media query.

### Not yet implemented:
1. **iPhone PORTRAIT: SAVE/DELETE inline with color squares** — in edit/create forms, SAVE/DELETE should sit inline with the last color square row rather than wrapping to a separate line.

### Key technical context for setup-bar positioning:
- iPad media query: `@media (hover:none) and (pointer:coarse)` — view-bar is `position:fixed`
- iPhone media query: `@media (hover:none) and (pointer:coarse) and (max-width:430px), (max-height:430px)`
- CSS class `setup-lock` on body disables all UI except setup controls
- The view-bar and setup-bar use `position:sticky` on desktop
- iPad scroll-hide: toolbar+viewbar get `tb-hide` class via JS in view.ts; setup-bar follows via CSS `+` sibling selector
- View-bar height: 28px on iPad (13px font), 26px on iPhone (11px font)

## Versions

### v4.8.001 — 2026-06-27 (dev — working copy)
Next version, continues from v4.7.017.

### v4.7.017 — 2026-06-27 (dev — deployed)
**Note sync fixes: remove keepAlive, flush on OK, markFrameDirty, 409 conflict pull+retry**

Changes:
- `src/lib/helpers.ts` — Removed keepAlive interval from note modal (typing naturally keeps heartbeat alive via capture-phase keydown listener). Added `flushSyncNow()` on OK for immediate push. Added `markFrameDirty()` to protect in-place note mutations during pull merges.
- `src/lib/currentProject.ts` — New `markFrameDirty(serverFrameId)` export for explicit dirty tracking of in-place mutations. `flushSyncNow()` now handles 409 conflicts: pulls to merge (with dirty frame protection), updates `lastKnownUpdatedAt`, schedules retry push.

### v4.7.012 — 2026-06-26 (dev — deployed)
Continues from v4.7.011.

### v4.7.016 — 2026-06-26 (dev — deployed)
**DRAW button opens fullscreen canvas everywhere, global color/thickness memory**

Changes:
- `src/lib/actions.ts` — DRAW button (`handleMainAction` + `handleAction`) now calls `openFullscreen()` instead of toggling inline draw mode. Covers all views: list, grid 3x2, groups, setups, main frames, version strips, cross-compare.
- `src/lib/fullscreen.ts` — Global `_lastColor` / `_lastWidth` track last used color+thickness across frames. Defaults: blue (#3080e0) + middle (12px). Eraser always off on open. Color and thickness stay highlighted together.

### v4.7.015 — 2026-06-26 (dev — deployed)
**CLAUDE.md 4-step save docs update — backup path fix, reporting format**

### v4.7.014 — 2026-06-26 (dev — deployed)
**R2 orphan cleanup, daily expired project purge, restore modal UI polish**

Changes:
- `backend/src/routes/cleanup.ts` — New admin endpoints: `POST /admin/cleanup/orphans` (batched R2 orphan scan+delete, 500 per call), `POST /admin/cleanup/expired-projects` (purge projects deleted >7 days), `GET /admin/cleanup/preview` (dry-run).
- `backend/src/index.ts` — Wired cleanup routes, added `scheduled` cron handler for daily purge at 3 AM UTC.
- `backend/wrangler.toml` — Added `[triggers] crons = ["0 3 * * *"]`.
- `src/lib/accountFlow.ts` — Restore modal: hide overlay before confirm dialog (z-index fix), simplified button labels to actual time + clock time (gray/white), improved `formatTimeAgo` wording.

### v4.7.013 — 2026-06-26 (dev — deployed)
**Restore Project feature — backend snapshots + frontend modal**

Changes:
- `backend/migrations/0010_project_snapshots.sql` — New `project_snapshots` table for storing project tree JSON at points in time.
- `backend/src/routes/projects.ts` — `maybeCreateSnapshot` (every 10 min during push), `forceCreateSnapshot`, `thinSnapshots` (retention policy), `GET /snapshots`, `POST /restore/:snapshotId`.
- `src/lib/accountFlow.ts` — `openRestoreModal` (fetches snapshots, groups into time buckets, dark modal UI), `performRestore` (progress bar, applies restored tree), `flowRestoreProject` entry point.
- `src/components/Toolbar.tsx` — Restore Project menu button with separator gaps.
- `src/lib/init.ts` — Click handler for Restore Project button.

### v4.7.012 — 2026-06-26 (dev — deployed)
**Incomplete load overlay — blocks interaction when images fail to download**

Changes:
- `src/lib/accountFlow.ts` — Added fullscreen overlay ("Couldn't load all content — check your connection") with Retry/Dismiss buttons when R2 image fetches fail; overlay shows after progress bar hides (no overlap); Retry triggers fresh pull; Dismiss lets user browse but _pullIncomplete stays true (no push/save of half-loaded state).

### v4.9.040 — 2026-07-31 (dev — deployed)
**Full Overview rebuilt as quadrants; NOTES + TABLES no longer mutually exclusive**

Changes:
- `src/lib/exports.ts` — Full Overview is now four quadrants owned by one frame: TL main, BL description + NEEDS (2 cols) + note, TR 2x2 versions or the table, BR versions continuing from TR. Overflow goes to continuation pages where the main frame isn't repeated, so all four quadrants hold versions. Versions pack 2 per row and each strip starts a fresh row. Two simple frames share a page when neither needs the bottom half. Geometry solves so the row spans the full content width — the earlier "zoomed out" look came from shrinking version cells, which shrank the whole row. `vRowH` now includes LABEL_H (labels sit above tiles, so row 2's label was drawn over row 1) and cell height was resized to match, keeping a quadrant exactly one main-height tall.
- `src/lib/exports.ts` — **`noteContent()` no longer gates on `fn.mode`.** A frame stores BOTH `noteText` and `tableData`; `mode` only picks what the app displays. Gating on it meant ticking Include NOTES *and* Include TABLES still only ever produced one. Now returns both and the toggles decide. Separate `Include TABLES` toggle added (was sharing the NOTES switch).
- `src/lib/exports.ts` — tables draw every column and row including blank ones (empty-row filtering made headers/first rows vanish); header row + first column `#4E4E4E` with light text, matching `.notes-table`. NEEDS line step 3.9→2.15mm; NOTES/caption steps restored after a blanket replace wrongly tightened them too.
- `src/lib/exports.ts` — version picker buttons renamed (Current view only / All versions), Deselect all removed.
- `src/styles/globals.css` — checkbox rows tightened, section headers get room above, version picker 240→340px with permanently visible scrollbar.

### v4.9.039 — 2026-07-29 (dev — deployed)
**Double Strip: NEEDS/NOTES/TABLE as strips, Tagged pairing mode**

Changes:
- `src/lib/exports.ts` — `DATA_STRIPS` (`__needs__`/`__notes__`/`__table__`); `buildStripPicker()` takes `withDataStrips` so Double Strip offers HOW/SKETCH/REFS/NEEDS/NOTES/TABLE. Picking a data strip fills the right-hand cell with that content instead of a version, labelled like a version label. NEEDS there renders as in the SORT BY card — bold table name, value beside it, wrapped lines pushing the next entry down. TABLE draws a real table (jsPDF + pptx `addTable`), NOTES wrapped text. New `pickDoubleVersion()` shared by both exporters: starred / tagged (`setupTagged` — the TAG pill) / active. Include NEEDS + Include NOTES toggles hidden for Double Strip (they're strips now), kept for Full Overview; dead `drawDoubleExtras()` removed.
- `src/components/Modals.tsx` — pairing options renamed and reordered: Main Frame + 1st Starred Frame / + 1st Tagged Frame / + Active Frame.

### v4.9.038 — 2026-07-29 (dev — deployed)
**Sort By export rebuilt to mirror the on-screen shooting-order view**

Changes:
- `src/lib/exports.ts` — Sort By is now portrait (A4) with one bordered card per frame, following the view's own CSS: grid `44px 25% 17% 1fr`, card `#d9d9d9` on `#aaa`, main image bordered / strips not, VERSN+SKETCH = `ver[0]`+`floor[0]` hardcoded as the view does. Number column matches `.sort-card-col-num` — label ellipsised, trailing text beneath, SETUP pill pinned to the bottom (`margin-top:auto`). Breaks render as the grey `#808080` bar with white text (the inset box in the CSS is `.sort-break-active` only — a drag state, not the resting one). NEEDS built per TABLE not per tab, counters as `total (n NAME + …)`, two columns split by tab — matching `renderNeedsInfo`. Wrapped values push following entries down and grow the card. Strip picker + NEEDS toggle hidden for Sort By (layout fixes both). HEADER_H 12.5→10.5mm, FOOTER_H 6→2mm — the page number draws below the reserved band, so 10mm was dead space; ~8.5mm/page recovered.
- `src/lib/exports.ts` (PPTX) — Sort By gets a true A4 portrait layout (8.27×11.69in; rotating LAYOUT_WIDE gave 1:1.78, far taller than paper). Each card is flattened to one canvas image via `renderSortCardCanvas()` so it moves as a single object — PptxGenJS has no grouping API. Header/page number now derive from `SLIDE_W`/`SLIDE_H` rather than hardcoded 13.333.
- `src/components/Modals.tsx` — Sort By pictogram redrawn: portrait page of enclosed cards, no red break bars.

### v4.9.037 — 2026-07-29 (dev — deployed)
**Export rework: page header, 3x2 + Sort By layouts, NEEDS/NOTES, embedded DM Sans, baked borders**

Changes:
- `src/store/state.ts` — `ExportMeta` (shootingOrder / userName / version / date) + `createDefaultExportMeta()`; persisted per project, reset on new project
- `src/lib/exports.ts` — new page header (project name centred bold, two meta rows, page number); 3x2 View replaces Main Frames (FIXED layout, 5-line caption band, text clipped — never resizes the page); new Sort By layout (story flow or any shooting order, breaks as red section headings, each section starts a fresh page); Double Strip + Full Overview gain NEEDS/NOTES (Include Table removed); version picker rows hidden, action buttons drive it; `normalizeForPdf` + `hardWrapLines` — own greedy wrapper, measures with getTextWidth so measure and render can never disagree, breaks mid-word rather than overflow; PPTX mirrors all layouts, uses Arial (pptx can't embed fonts), header boxes sized to their text, captions auto-size + shrink-on-overflow so nothing is cut
- `src/lib/pdfFont.ts` + `src/assets/fonts/dmSansBase64.ts` — DM Sans subset (regular + bold, 56 KB) embedded in PDFs. jsPDF's Helvetica is WinAnsi-only and silently dropped č/ľ/ť; also makes PDFs match the app
- `src/lib/rasterize.ts` — `withBakedBorder()`: 0.6% of the long edge, drawn fully inside the bounds, baked into the bitmap for PDF/PPTX/ZIP (plain strokeRect centres on the edge and loses half)
- `src/lib/persistence.ts` / `src/lib/accountFlow.ts` — exportMeta in IDB snapshot + cloud sync

### v4.9.036 — 2026-07-29 (dev — deployed)
**3×2 drag-to-reorder (desktop + iOS), card lock during re-order, canvas tap removed**

Changes:
- `src/lib/overview.ts` — `_addGrid3x2DragReorder()`: drag-to-reorder for mouse AND touch, wired once per wrap (re-render would otherwise stack listeners). Floating clone follows the pointer while other cards `translate` into their new slots — same interaction as SORT BY, adapted to a 2-D grid (nearest-slot-centre hit test, full grid reflow across rows). Armed only on the frame with re-order active, re-checked from the DOM on every press. `mousedown` calls `preventDefault()` to stop native image drag swallowing `mousemove` (desktop fix). Auto-scroll now drives `#overviewScroll` instead of `window`, band measured from the scroll container's own edges, EDGE_ZONE 130 + quadratic ramp (iOS vertical drag fix). `_commitGrid3x2Order()` rearranges only visible frames, group-aware. `_wireGrid3x2ReorderBlur()`: document-level capture-phase click ends re-order and flushes — toolbars, strips, menu, anywhere. Removed canvas click → MAIN strip navigation. `_firstVisibleVersionIdx()` used by nav.
- `src/styles/globals.css` — `.g3-reorder-mode` locks every card; only the active card's `.reorder-group` responds. `.nav-arrow` disabled with `!important` (it ships `pointer-events:auto!important`). `touch-action:none` + `-webkit-user-drag:none` on the active card. `.g3-drag-clone` + `.g3-reordering` transition styles.

### v4.9.035 — 2026-07-28 (dev — deployed)
**Camera RATIO presets, 3x2 CAM creates new version, arrow enters at v1**

Changes:
- `src/store/state.ts` — `CamRatioKey` type + `CAM_RATIOS` presets (2.39:1, 2:1, 1.85:1, CANVAS, 16:9, 4:3, 1:1); `camAspectRatio` state field, defaults to 'canvas'; reset on new project
- `src/lib/camera.ts` — `canvasAspectRatio()` / `effectiveAspectRatio()` resolve the saved preset against the frame canvas; RATIO button toggles preset menu, selection re-positions the white guide and persists; menu closes on capture/cancel
- `src/components/Modals.tsx` — RATIO button + menu markup in camera overlay
- `src/styles/globals.css` — `.camera-ratio-btn` (top-left, no text-shadow) + `.camera-ratio-menu` / `.camera-ratio-item` styles
- `src/lib/helpers.ts` — removed `overviewAction` short-circuit from `autoNewStripVersionIfNeeded` + `autoNewVersionIfNeeded` so CAM/upload from 3x2 creates v2, v3… like the main strip
- `src/lib/overview.ts` — `_firstVisibleVersionIdx()`; arrow/swipe from MAIN into versions now enters at v1 instead of the last-viewed version
- `src/lib/persistence.ts` / `src/lib/accountFlow.ts` — `camAspectRatio` in IDB snapshot + cloud sync metadata


**SORT NOW hybrid order, auto-increment order names, delete button, bracket persist**

Changes:
- `src/lib/sortOrder.ts` — SORT NOW hybrid: applies bracket order for unaffected branches, preserves manual positions for affected frames; snapshot set to raw bracket order so affected pills stay red; ancestor reselect warning when unaffected node has affected descendants; auto-increment order names (SHOOTING ORDER 2, 3, etc.); delete button with confirmation modal (first order undeletable); bracket persisted on closeSortMode + beforeunload; rerenderBracket persists bracket to IDB+cloud on every change; EDIT ORDER button brighter outline
- `src/styles/globals.css` — EDIT ORDER button white outline + lighter text; .sort-dd-delete button styles
- `src/lib/accountFlow.ts` — closeSortMode calls on project open, logout, account delete, new project, restore, sync


**Sort bracket: auto-naming, SORT NOW, frozen bracket, manual reorder detection, red pills, confirmation modal**

Changes:
- `src/lib/sortOrder.ts` — Auto-name single-frame nodes by parent category (e.g. "LOCATION 2") or "REMAINING"; skip auto-select when expanded (fix reselect click); flattenBracketOrder extracts frame order from tree; SORT NOW button applies bracket order to frameOrder; frozen bracket after SORT NOW (read-only, 45% opacity); sortedSnapshot tracks sorted order for manual-change detection; red warning text + red pills for manually moved frames; reorderPillsByCurrentOrder moves only changed pills cross-group; confirmation modal on re-EDIT ("Your previous frame order will be overwritten"); Yes re-applies bracket order and stays in edit mode; dropdown scrolls to previously selected item on reselect
- `src/styles/globals.css` — Bracket hint 11px/#aaa; SORT NOW button same size as ADD BREAK; .sort-bracket-frozen, .sort-bracket-warning, .sort-bracket-pill-moved, .sort-bracket-confirm overlay styles; .sort-cards-dimmed

### v4.9.031 — 2026-07-23 (dev — deployed)
**Sort bracket: swap fixes, KEEP ORDER, pills column, auto-select single frames**

Changes:
- `src/lib/sortOrder.ts` — fixInputIds after swap (correct inputIds without changing matchedIds), KEEP ORDER dropdown option, always show pills in column 5, auto-select single-frame pending nodes, fixed collectNodes column tracking, fixed subtreeHeight for auto-selected nodes
- `src/styles/globals.css` — KEEP ORDER dropdown style, pill height matched to boxes

### v4.9.030 — 2026-07-21 (dev — deployed)
### v4.9.033 — 2026-07-27 (dev — deployed)
**Fix project-open in sort mode, bracket dropdown scroll-to-selected, iPhone portrait bracket hide, confirm modal top layer**

Changes:
- `src/lib/accountFlow.ts` — Import closeSortMode; call it before project open/restore/sync/logout/delete/new-project so sort-edit view closes and new project renders
- `src/lib/sortOrder.ts` — Bracket dropdown: scroll to and highlight previously selected item (red left border, brighter bg) on reselect. iPhone portrait: deactivate bracket on rotation, closeSortMode not needed since sort view stays. Confirm modal appended to document.body instead of bracket for proper z-index layering, removed on Yes/No click
- `src/styles/globals.css` — `.sort-bracket-dd-scrollto` highlight style. iPhone portrait: hide `.sort-bracket,.sort-bracket-frozen`. Confirm modal `position:fixed;z-index:9999` for top layer visibility

### v4.9.030 — 2026-07-22 (dev — deployed)
**Rename VERSN→HOW, 3x2 HOW opens camera when empty, auto-focus notes on desktop**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.030, DEFAULT_STRIP_DEFS ver buttonLabel 'HOW', defaultFrameLabel 'versn'
- `src/components/ViewBar.tsx` — Detail bar MAIN button renamed to FRAME
- `src/lib/overview.ts` — 3x2 quick buttons: VERSN/VRSN→HOW. HOW button opens camera (initialMode 'cam') when ver strip has no content, otherwise opens last active tab. Notes modal auto-focuses textarea on desktop after opening animation.
- `src/lib/accountFlow.ts` — Imported DEFAULT_STRIP_DEFS. Migration patch for saved projects: only updates old known labels (VERSN→HOW, vers→versn), preserves user customizations.

### v4.9.029 — 2026-07-20 (dev — deployed)
**Real image-count progress bar during project loading**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.029
- `src/lib/accountFlow.ts` — `applyCloudTreeToStore` now accepts optional `onImageProgress(loaded, total)` callback. Both main and version image fetch loops report progress (including on failure). Wired into openProject (50→85%), performRestore (60→95%), and sync pull callers. Label shows "Loading image N of M…" with proportional bar movement.

### v4.9.028 — 2026-07-20 (dev — deployed)
**3x2 iPhone short labels, NOTES has-content fix, strip toggle fixes, remove MAIN quick button**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.028
- `src/lib/overview.ts` — 3x2 quick buttons: short labels on iPhone (VRSN, SKTCH, NEED, NOTE), removed MAIN button, tighter CSS padding on iPhone landscape
- `src/lib/notes.ts` — `frameHasNoteContent()` now skips headers and first column (Table Settings structure) — only content cells (col 1+) and noteText count
- `src/lib/init.ts` — Desktop/iPad strip toggle counts NEEDS/NOTES in totalVisible; 3x2 save/restore includes notesStripVisible; 3x2 exit enforces iPhone landscape max-2; clears notesStripBtn on 3x2 entry
- `src/styles/globals.css` — iPhone landscape media query for tighter g3-quick-btn padding

### v4.9.027 — 2026-07-20 (dev — deployed)
**iPhone label truncation, remove NEEDS memo, strip toggle fixes, pill height match, notes default mode, 3x2 exit enforcement**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.027
- `src/lib/view.ts` — `_truncatePhoneLabels()`: on iPhone, truncates frame labels to first 3 chars of extra text (e.g. "1A OPTIONAL" → "1A OPT"). Handles combo labels (NEEDS/NOTES). Called from `syncCardHeights()` and after overview/grid renders. Restored pill height matching code in STEP 2b.
- `src/lib/needs.ts` — Removed memo textarea and event handler. Moved setup pill to `needs-bottom-left` for left alignment. Added `setup-pill` class to needs pill for size matching. Restored pill height re-application from stored data.
- `src/lib/notes.ts` — Table Settings no longer forces `mode: 'table'` on all cards; keeps existing mode.
- `src/lib/init.ts` — Desktop/iPad strip toggle-off now counts NEEDS/NOTES in totalVisible. 3x2 save/restore includes `notesStripVisible`. 3x2 exit enforces iPhone landscape max-2 strips. Clears notesStripBtn when entering 3x2.
- `src/styles/globals.css` — Removed `.needs-memo` CSS. `.needs-setup-pill` now inherits from `.setup-pill`.

### v4.9.026 — 2026-07-19 (dev — deployed)
**Detail bar visible on DETAIL press at any scroll position**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.026
- `src/lib/init.ts` — DETAIL toggle handler now forces all bars visible (removes `tb-hide`, resets scroll handler's `hidden` flag, sets `scrollHideGuard`) and dispatches resize event to trigger `syncDetailTopIPad()` recalculation. Applies to both iPad/desktop and phone 3x2 landscape paths.

### v4.9.025 — 2026-07-19 (dev — deployed)
**PDF re-adjust preserving work, orphaned frame handling**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.025, added `orphaned?: boolean` to Frame interface
- `src/lib/pdfAdjust.ts` — PDF re-adjust merge: center-crop 8×8 grayscale fingerprint matching preserves versions/strokes/needs/stars/tags/setups/notes for matched frames. Unmatched old frames kept near original position as orphaned.
- `src/lib/modals.ts` — `showOrphanChoice()` modal: KEEP/HIDE/DELETE options for orphaned frames.
- `src/lib/init.ts` — Capture-phase click interceptor for orphaned frames showing choice modal.
- `src/lib/render.ts` — Orphaned class toggling on frame cards.
- `src/lib/overview.ts` — Orphaned class toggling on 3x2 cards.
- `src/styles/globals.css` — Orphaned frame styling (dimmed canvas, red label).

### v4.9.024 — 2026-07-19 (dev — deployed)
**Camera fly-to animation, NEEDS modal zoom, 3x2 portrait rotation fixes**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.024
- `src/lib/overview.ts` — NEEDS modal (`_openNeedsModal`) now has zoom-from/zoom-to animation matching fullscreen (0.18s ease-out open, 0.18s ease-in close), animating from/to the source 3x2 card.
- `src/lib/fullscreen.ts` — `findSourceCard` uses `origin` + `stripScrollId` to locate correct strip canvas-wrap in multi-strip views.
- `src/lib/actions.ts` — Camera capture fly-to animation: captured image zooms out from full-screen to target frame card. Targets version strip card when visible, falls back to main card in single-strip/portrait mode. Skipped when fullscreen overlay is active.
- `src/lib/camera.ts` — `closeCamera` forces all bars visible instead of calling `resetToolbarState` (which would hide them when scrolled).
- `src/lib/view.ts` — iPad 3x2→portrait rotation: switches to MAIN+VERSN immediately, shows rotate overlay, activates detail bar + detail button + strip toggles. `_returnTo3x2` flag restores 3x2 when rotating back to landscape. `resetToolbarState` now respects `scrollHideGuard`. `_scrollHideReset(false)` + `scrollTo(0,0)` on rotation to prevent bar hiding. `g3RotateMsg` only auto-dismissed on landscape (not killed by portrait resize events).

### v4.9.023 — 2026-07-19 (dev — deployed)
**Two fullscreen modes: draw-only + full neutral**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.023
- `src/lib/fullscreen.ts` — Two fullscreen modes: draw-only (triggered by DRAW buttons, shows only toolbar) and full (triggered by VERSN buttons, starts neutral with no draw active). Added `drawOnly` flag based on `initialMode === 'draw'`. Added `fsMode: 'none'` for neutral state. Canvas gets `pointer-events:none` in neutral mode. DRAW button toggles on/off in full mode. After CAM/WRITE actions, returns to neutral in full mode. `initCanvas()` completely untouched.
- `src/lib/actions.ts` — Main DRAW and strip DRAW handlers now pass `'draw'` as `initialMode` to `openFullscreen()`.

### v4.9.020 — 2026-07-18 (dev — deployed)
**Detail bar: persistent on iPhone/iPad portrait, dynamic positioning, setup-lock blocks DETAIL**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.020
- `src/lib/init.ts` — DETAIL toggle: no-op on phone (CSS manages bar), blocked during setup mode. iPad portrait: detail bar stays open. 3×2VIEW in portrait keeps detail bar open. Strip-toggle buttons reflect active strips when opening detail bar (skip in 3×2).
- `src/lib/view.ts` — Rotation handler: iPad portrait keeps detail bar open. iPhone rotation keeps detail-open + DETAIL active. Dynamic detail bar positioning: JS measures view bar height via `offsetHeight` + computed `top`, positions detail bar below it on scroll/resize. Applied to both iPhone and iPad.
- `src/lib/render.ts` — `renderAll()` skips DETAIL button active state (managed by toggle, not view mode). Added `body.view-grid3x2` class toggle for CSS.
- `src/styles/globals.css` — iPhone: detail bar always visible (`display:flex!important`), hidden in 3×2 (`body.view-grid3x2`), shown when detail-open in 3×2. View bar visible in portrait (removed `display:none`). iPad: removed hardcoded detail bar `top` and `tb-hide` transforms (JS handles positioning). Removed DETAIL button exemption from setup-lock dimming.

### v4.9.019 — 2026-07-16 (dev — deployed)
**Fullscreen DRAW/CAM/WRITE buttons, version tabs, smart opening, has-content button styling**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.019
- `src/lib/fullscreen.ts` — Added DRAW/CAM/WRITE mode buttons below canvas in fullscreen overlay. DRAW shows color/thickness toolbar to its right. CAM triggers camera capture. WRITE opens text modal. Added version tabs (v1, v2, +) centered above canvas with frame label. Smart tab opening: remembers last active tab per strip. Camera auto-triggers for VERSN when strip has no content. Added `stripHasContent()` helper. Closing fullscreen resets `crossCompare` so 3x2 card shows main frame.
- `src/lib/overview.ts` — VERSN/SKETCH/REFS buttons use smart tab selection (last active tab if content exists). NEEDS button gets `has-content` class when frame has toggles/counters/memos set. Re-renders card on NEEDS modal close to update button state.
- `src/lib/actions.ts` — `applyCapturedImage` dispatches `fs-refresh` event when fullscreen overlay is active, so canvas refreshes after camera capture.
- `src/styles/globals.css` — `.fs-strip-tabs` centered with `justify-content:center`. `.vtab-add` red in fullscreen. New `.fs-bottom-bar`, `.fs-mode-btn` styles. `.g3-quick-btn.has-content` reversed colors (dark fill, bright text). Camera overlay z-index 500→10000, text modal z-index 300→10000 (above fullscreen overlay's 9999).

### v4.9.018 — 2026-07-16 (dev — deployed)
**Scribble sync fix, two-finger scroll in scribble mode**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.018
- `backend/src/routes/projects.ts` — Fixed scribble sync: `parseSyncPayload` was silently dropping the `scribbles` field from push payloads. Added `scribbles` to `SyncPayload` interface and parser. Added `scribbles` to `ProjectTree` interface.
- `src/lib/scribble.ts` — Fixed two-finger scroll in scribble mode when not zoomed: was calling `scrollEl.scrollBy()` on `overviewScroll` which has no overflow (not a scroll container). Changed to `window.scrollBy()`. Reduced scroll intent threshold from 12px to 6px. Removed scrolling during undecided phase to prevent jitter. Switched to `Math.round` for smoother sub-pixel handling.

### v4.9.017 — 2026-07-08 (dev — deployed)
**Drawings visible in SORT BY, new frames in all sort orders, strip restore from sort/3x2**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.017
- `src/lib/sortOrder.ts` — Sort cards now show stroke overlays (drawings) on MAIN, VERSN, and SKETCH via async rasterization. Added `fillRasterizedImages()` replacing `fillSketchImages()` — handles all three strip types including stroke-only versions (no bgImage). Imported `rasterizeMain`. Added `addFrameToSortOrders(frameId, afterFrameId)` — inserts new frames into all existing custom sort orders after the reference frame. Added `removeFrameFromSortOrders(frameId)` — removes deleted frames from all sort orders with break position adjustment.
- `src/lib/actions.ts` — Calls `addFrameToSortOrders` after every frame creation (new, portrait new, duplicate). Calls `removeFrameFromSortOrders` on permanent delete.
- `src/lib/init.ts` — Strip toggle from sort mode: detects `wasSort`, ensures pressed strip is activated without toggle-off. 3x2 entry saves pre-3x2 strip combination to `window.__pre3x2Strips`. Pressing MAIN from 3x2 restores previous strip combo (e.g. MAIN+REFS) instead of going to MAIN-only.

### v4.9.016 — 2026-07-07 (dev — deployed)
**Break text input: iOS scroll-to-input fix across all devices**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.016
- `src/lib/sortOrder.ts` — Break text input always rendered with `readonly` attribute. Device-specific focus handling: iPhone lets iOS handle naturally + scrolls break to 25% from top on blur; iPad uses `focus({ preventScroll: true })`, detects physical vs software keyboard after 500ms (visualViewport check), locks body with `position:fixed` for physical keyboard, `scrollIntoView` for software keyboard; Desktop removes readonly on mousedown for native cursor positioning. Break default text "BREAK NAME".
- `src/styles/globals.css` — Break text input width reduced to 60% (`flex:0 1 60%`). Active break text uses `box-shadow: inset 0 0 0 1px` instead of `border` to avoid layout shift triggering iOS scroll. `.sort-dragging` class prevents text selection during drag.

### v4.9.015 — 2026-07-02 (dev — deployed)
**Break cards, auto-deactivate, iPhone portrait layout, column/padding tweaks**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.015, added `storyFlowBreaks: SortBreak[]` field for story flow breaks
- `src/lib/sortOrder.ts` — Break cards redesigned: 50% grey (#808080) with white text, combined/active arrow pattern (matching frame cards), auto-activated on insert at middle of list. ADD BREAK button moved to header (right side of breadcrumb), works for both custom orders and story flow. Auto-deactivate on outside tap for both frame cards and break cards. Break rename/move/add all handle story flow via `storyFlowBreaks` state with `|| []` fallback for existing data.
- `src/styles/globals.css` — iPhone portrait: reduced 3-column sort card layout (38px|1fr|30px), hides VERSN/SKETCH/NEEDS/description. Card padding: 3px left, 9px right. Main frame image: 2px black outline, no border-radius. VERSN/SKETCH: no border-radius. Column 1 widened to 44px (38px iPhone). Break card: #808080 bg, white text, red outline when active. ADD BREAK header button styled.

### v4.9.014 — 2026-07-02 (dev — deployed)
**Drag-only on active card, auto-scroll edges, card shift animation**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.014
- `src/lib/sortOrder.ts` — Rewrote `setupDragAndDrop()`: drag restricted to active card only (non-active cards are inert, touch scrolling works normally). Added auto-scroll when finger is within 90px of top/bottom screen edge. Uses document-relative midpoints so drop calculation stays accurate during scroll. Other cards shift with smooth `translateY` animation to show drop position.
- `src/styles/globals.css` — `.sort-card`: removed `cursor:grab`, added `transition:transform .18s ease` for shift animation. `.sort-card-active`: added `touch-action:none` for iOS drag control. `.sort-card-dragging`: changed from opacity to `visibility:hidden` (original hides, clone is visible). `.sort-card-drag-clone`: added `visibility:visible` override so clone stays visible.

### v4.9.013 — 2026-07-01 (dev — deployed)
**Fix iPad sort-edit-view hidden under bars + dropdown not working when scrolled**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.013
- `src/styles/globals.css` — Fixed CSS cascade bug: iPad/iPhone `.sort-edit-view` overrides (padding-top) were at line 544 but base `padding:0` was at line 933, overriding them. Moved sort-edit-view device overrides AFTER the base sort CSS. Changed `.sort-dropdown` from `position:absolute` to `position:fixed` so viewport coords from getBoundingClientRect work correctly when page is scrolled (fixes dropdown not appearing when toolbar is hidden on iPad).

### v4.9.012 — 2026-06-30 (dev — deployed)
**Revert sync to v4.9.010 baseline + fix Write modal sync**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.012
- `src/lib/accountFlow.ts` — reverted to v4.9.010 sync logic (removed pullNeeded blocking, subscriber rewrite, renderTick tracking, post-pull setTimeout hack from v4.9.011/012 experiments)
- `src/lib/currentProject.ts` — reverted to v4.9.010 sync logic
- `src/lib/actions.ts` — added missing `bumpRenderTick()` after Write modal text save in both main-strip and version-strip (ver/floor/refs) paths; text changes now properly trigger Zustand subscriber → IDB save + dirty flag + cloud sync
- `src/lib/syncLog.ts` — temporary sync debug panel (added but unused — no imports)

### v4.9.011 — 2026-06-29 (dev — deployed)
**3x2VIEW default for landscape, broken img fix, syncing overlay on reload**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.012
- `src/lib/view.ts` — autoPhoneMainView() now defaults landscape projects to grid3x2 view; added guard to skip setViewMode when mode is already correct (prevents redundant renders)
- `src/lib/accountFlow.ts` — applyCloudTreeToStore sets currentViewMode to 'grid3x2' for landscape projects (was hardcoded 'both'); added autoPhoneMainView() after applyCloudTreeToStore and project restore; bootstrapAccountSystem shows "Syncing…" overlay during cloud pull on reload (blocks interaction until final state ready, removed 1.5s delay)
- `src/lib/overview.ts` — renderGrid3x2Card MAIN branch: show canvas instead of broken <img> when f.src is empty; all 3 overview render locations fixed
- `src/lib/render.ts` — Both main frame render locations: show canvas instead of broken <img> when f.src is empty
- `src/lib/pdfAdjust.ts` — Added autoPhoneMainView() call after PDF adjustment apply (switches to grid3x2 for landscape projects)

### v4.9.010 — 2026-06-29 (dev — deployed)
**SKETCH/NEEDS quick buttons in 3x2 view, floor prefix f→s, layout tightening**

Changes:
- `src/store/state.ts` — APP_VERSION v4.9.010; floor strip prefix changed from 'f' to 's' (s1, s2, etc.)
- `src/lib/overview.ts` — Added SKETCH/NEEDS quick-access buttons above each frame card in 3x2 view; SKETCH opens fullscreen draw on s1 of floor/sketch strip; NEEDS opens modal overlay at 75vh with needs card; vertical margins changed from 3vw to 2vw; imported openFullscreen, buildNeedsCard, ensureFrameNeeds, ensureStripVersions
- `src/styles/globals.css` — Added .g3-quick-btns/.g3-quick-btn styles (semitransparent, hover reveal on desktop, always visible on touch); added .g3-needs-overlay/.g3-needs-modal styles (bottom-sheet modal); text block reduced from 5 to 3 lines; grid container top padding 2vw

### v4.7.011 — 2026-06-26 (dev — deployed)
**Cross-device sync fixes (idle-wake, focus/blur ordering, delta push, frame guard)**

Changes:
- `src/lib/accountFlow.ts` — Idle-wake pull: detects 10+ seconds of inactivity then safePull on first user interaction (mousemove/touchstart/scroll/keydown/wheel); 5s cooldown prevents rapid-fire. Focus/blur ordering: safePull cancels pending pushes and blocks new ones during pull. versionTags now collected from ALL frames (not just dirty) in partial mode. Metadata-only changes (groups, setups) no longer skip push. Frame count guard prevents frame count decrease without matching tombstones. Setup origin markers cleared in clearCopyTaggedVersions.
- `src/lib/currentProject.ts` — Added cancelPendingPush() export; scheduleSyncPush() blocked during pulls; SYNC_MAX_INTERVAL_MS reduced to 5s for delta payloads.
- `src/lib/setups.ts` — clearCopyTaggedVersions also clears 'origin' markers when frame leaves setup.
- `src/store/state.ts` — APP_VERSION v4.7.011

### v4.6.028 — 2026-06-24 (dev)
**Prevent image loss during cross-device sync**

Changes from v4.6.027:
- `src/lib/accountFlow.ts` — Added `countCurrentImages()` helper counting all non-null images across frames and strip versions; `syncCurrentToServer()` refuses to push if `_pullIncomplete` is true or if image count dropped to 0 from >0; `_lastKnownImageCount` updated after successful push and pull; `applyCloudTreeToStore()` tracks expected vs fetched image count — if any R2 fetch fails, sets `_pullIncomplete=true` and schedules auto-retry in 5s; retry also wired for merge path in `tryPullFromCloud()`
- `src/lib/currentProject.ts` — Added `_pullIncomplete` flag with `setPullIncomplete()`/`isPullIncomplete()` exports; `runAutosave()` blocks IDB snapshot when `_pullIncomplete` is true; `isLoadInFlight()` includes `_pullIncomplete`
- `src/store/state.ts` — APP_VERSION bumped to v4.6.028

Three-layer safeguard:
1. `_pullInFlight` — blocks all saves/syncs during entire pull+image-load window
2. `_pullIncomplete` — blocks saves/syncs when R2 fetches partially fail, auto-retries
3. Image count guard — refuses push if all images vanished unexpectedly

### v4.6.027 — 2026-06-23 (dev)
**Fix iPhone view-bar disappearing on scroll**

Changes from v4.6.022:
- `src/styles/globals.css` — Removed `overflow-x:hidden` and `overflow-x:clip` from `body` (kept only on `html`) in touch device and iPhone media queries to prevent WebKit formatting context issues with `position:sticky`; added `-webkit-sticky` fallback and explicit `background:var(--surface)` to iPhone view-bar rule
- `src/lib/currentProject.ts` — `runAutosave()` blocks IDB snapshot while `_pullInFlight || _projectSwitchInFlight` is true (prevents saving imageless state during cloud pull)
- `src/store/state.ts` — APP_VERSION bumped to v4.6.027

### v4.6.022 — 2026-06-22 (dev + production)
**Loading bar during pull-on-focus sync**

Changes from v4.6.021:
- `src/lib/accountFlow.ts` — `tryPullFromCloud()` now shows progressOverlay ("Syncing…" → "Updating…" → done) during `applyCloudTreeToStore`, covering image download flicker; loading bar hidden during conflict dialog, re-shown for merge/cloud apply; catch block hides overlay on error
- `src/store/state.ts` — APP_VERSION bumped to v4.6.022

### v4.6.021 — 2026-06-22 (dev + production)
**Fix concurrent sync race in saveNow**

Changes from v4.6.020:
- `src/lib/accountFlow.ts` — `saveNow()` now wraps `syncCurrentToServer` with `setCloudSyncInFlight(true/false)` to prevent 5-second `runCloudSync` interval from firing a concurrent sync during image uploads (caused 409 conflict → "Something went wrong"); `startNewProject()` resets `lastKnownUpdatedAt = null` so new projects don't carry stale timestamps; removed duplicate zero-frame guard from accidental sed double-insert
- `src/lib/currentProject.ts` — Added `setCloudSyncInFlight()` export so `saveNow` can block background sync
- `src/store/state.ts` — APP_VERSION bumped to v4.6.021

### v4.6.020 — 2026-06-19 (dev)
**Strip tag polish — click fix, TAG text, overlay redesign**

Changes from v4.6.017:
- `src/lib/init.ts` — Added document-level delegated click handler for `[data-striptag-fid]` (fixes strip tag pill not triggering when canvas has image content); imported `handleStripTagClick` from setups
- `src/lib/setups.ts` — Exported `handleStripTagClick`; empty pill now shows "TAG" text
- `src/lib/render.ts` — Removed `wireStripTagClicks` import and call (delegation in init.ts handles it)
- `src/styles/globals.css` — `.strip-tag-empty` color changed from transparent to `#fff` (shows TAG text); `.strip-tag-overlay-box` background → transparent, border → none (matches rotate-screen style); `.strip-tag-overlay-desc` margin-top 0 → 16px (gap between sentences)
- `src/store/state.ts` — APP_VERSION bumped through v4.6.018→019→020

### v4.6.017 — 2026-06-19 (dev)
**Separator spacing + setup CANCEL button**

Changes from v4.6.015:
- `src/styles/globals.css` — `.vb-sep` margin 2px → 6px on each side
- `src/lib/setups.ts` — CANCEL button always shown in create form (was hidden when no setups exist); exits setup mode if no setups
- `src/store/state.ts` — APP_VERSION bumped to v4.6.017

### v4.6.016 — 2026-06-19 (dev)
**View bar separator spacing (not deployed)**

Changes from v4.6.015:
- `src/styles/globals.css` — `.vb-sep` margin 2px → 4px on each side
- `src/store/state.ts` — APP_VERSION bumped to v4.6.016

### v4.6.015 — 2026-06-19 (dev)
**iOS Save race fix + load guard + view bar reorganization**

Changes from v4.6.013:
- `src/lib/accountFlow.ts` — `saveNow()` waits for in-flight background sync before syncing (shows "WAIT…" / "SAVED."); blocks save entirely if project still loading ("Project still loading…")
- `src/lib/currentProject.ts` — `flushSyncNow()` now checks `_pullInFlight` and `_projectSwitchInFlight` (was missing); added `isLoadInFlight()` export
- `src/components/ViewBar.tsx` — 3×2VIEW moved from left group to middle group with `.vb-sep` vertical separator before MAIN
- `src/styles/globals.css` — added `.vb-sep` rule (1px wide, 16px tall, border-colored vertical line)
- `src/store/state.ts` — APP_VERSION bumped to v4.6.015

### v4.6.013 — 2026-06-19 (dev)
**Setup-bar positioning + touch targets**

Changes from v4.6.011:
- `src/styles/globals.css` — 3×2VIEW button gap removed; arrow+DONE invisible 10px touch zone (`::after` pseudo-element) on pointer:coarse; iPad `body.setup-lock .view-bar.tb-hide + .setup-bar{top:calc(safe+25px)}` so setup-bar follows view-bar on scroll; iPhone setup-bar top 28px→26px (matches actual view-bar height); iPhone portrait `.setup-bar-inner{flex-wrap:wrap}` so DONE stays visible
- `src/store/state.ts` — APP_VERSION bumped to v4.6.013
- `src/components/ViewBar.tsx` — 3×2 VIEW text: removed space between 3×2 and VIEW

### v4.6.011 — 2026-06-19 (dev)
**Frame card padding + setup-bar first positioning attempt**

Changes from v4.6.010:
- `src/styles/globals.css` — `.version-actions` padding: `3px 10px 10px` → `3px 10px` (equal top/bottom); iPad: `body.setup-lock .setup-bar{position:fixed;top:calc(80px+safe*0.5)}` inside touch query; iPhone: `body.setup-lock .setup-bar{position:sticky;top:calc(safe+28px)}` inside iPhone query
- `src/store/state.ts` — APP_VERSION bumped to v4.6.011

### v4.6.010 — 2026-06-19 (dev, committed but deploy had issues)
**Setup polish — re-applied all good changes from session**

Changes from v4.6.009:
- `src/store/state.ts` — APP_VERSION constant; color palette: #6→#E23A2F, #9→#1974D2, #10→#2E7D56, #11→#8B5E3C
- `src/styles/globals.css` — hover #b03b25→#b01f2a (3 spots); active pill box-shadow; DONE btn red fill; dropdown padding 8px/gap 10px; +NEW btn styling; +ADD text bigger/bolder; taken colors X marks (white + dark); active dropdown item box-shadow
- `src/lib/setups.ts` — arrow toggle ▶/▼; _closeDropdown() helper; click-outside-to-close; max 12 setups; +NEW no space; remove title tooltips; light class on taken colors
- `src/components/ViewBar.tsx` — 3×2 → 3×2 VIEW with hair space (U+200A)
- `src/components/Toolbar.tsx` — APP_VERSION label next to logo
- `site/public/index.html` (was landing.html) — hover #b03b25→#b01f2a (2 spots)

### v4.6.001 — 2026-06-16 (dev)
**3x2 grid view — text scroll fix, cross-compare arrows, iPhone landscape, equal spacing**

Changes from v4.6.000:
- `src/styles/globals.css` — Text block: overflow hidden by default, scroll only on focus; left+right arrows always visible & tappable in 3x2; 3x2 button visible on iPhone landscape (removed opacity:0.5 rule); narrower button padding for iPad fit
- `src/lib/overview.ts` — Text block click/blur handler (g3-text-active class toggle, scroll reset on blur); "HIDE" button text in 3x2; extracted `recalcGrid3x2Margins()` — all vertical gaps = 3vw
- `src/lib/init.ts` — Floor/Refs from 3x2 use renderAll(); 3x2 allowed on iPhone landscape (portrait shows toast); recalcGrid3x2Margins registered as window global
- `src/lib/view.ts` — Resize recalc wrapped in rAF; portrait rotation exits 3x2 and clears crossCompare
- `src/lib/actions.ts` — CAM photo in main strip single view: state-level crossCompare instead of per-strip

### v4.6.000 — 2026-06-12 (live on framehow.com/app)
**Menu responsiveness + iPhone 9:16 strip labels + tab windowing removal + default strip names**

Changes from v4.5.030:
- `src/lib/init.ts` — Menu responsiveness: `stopPropagation` on `#mainMenu` container to prevent iOS tap races; non-blocking save on New Project (fire-and-forget `flushSyncNow`)
- `src/styles/globals.css` — `touch-action:manipulation` on `.load-menu` and `.new-project-modal .np-btn`
- `src/lib/render.ts` — iPhone 9:16 strip labels: `_phonePortraitProject()` helper hides repeated main-frame name from strip cards (VERSN/FLOOR/REFS); `windowedTabIndices` simplified to always return all tabs (CSS overflow handles scrolling)
- `src/store/state.ts` — Default strip button labels: STRIP1→VERSN, STRIP2→FLOOR, STRIP3→REFS
- `CLAUDE.md` — Corrected git branch name (`v4.4`), added `--branch dev` to dev deploy command

### v4.0 — 2026-05-26
**Fresh start from v3.8** — clean codebase, no v3.9 FLOOR/REFS changes.
Identical to v3.8 code. v3.9 (FLOOR/REFS strips experiment) preserved at `framehow-react-versions/v3.9` and on `dev2.framehow-react.pages.dev`.

### v3.8 — 2026-05-26 (live on framehow.com/app)
**Frame Groups + #-label system**

Files changed vs v3.7:
- `src/store/state.ts` — FrameGroup interface with `hiddenFrameIds`
- `src/lib/groups.ts` — group sidebar, editor, reorder, add/remove, getVisibleFrames
- `src/lib/actions.ts` — group-aware create/delete, #-label system
- `src/lib/render.ts` — hidden only in ALL view (groups ignore f.hidden)
- `src/lib/overview.ts` — same hidden-in-ALL-only logic
- `src/lib/modals.ts` — group delete choice modal (unused now), showConfirm for remove
- `src/lib/exports.ts` — group name in export titles (Project / GroupName)
- `src/lib/init.ts` — GROUP button wiring, image export modal
- `src/styles/globals.css` — view bar centering (flex:1), group label styling
- `src/components/Modals.tsx` — image export modal with group picker

Changes:
1. **Frame Groups** — create named groups (locations, scenes, cutdowns), toggle between ALL and groups, each group has its own frame order via `frameIds` array
2. **#-label system** — new frames get `3#1`, `3#2`, `3#3` labels (base = previous frame's number). Only #-labelled frames sync their ALL position when reordered in a group. Original/PDF frames keep fixed ALL position.
3. **Per-group independence** — hiding in ALL (`f.hidden`) does NOT affect groups. Groups only care about `frameIds` membership. Frames created inside a group are auto-hidden in ALL.
4. **Remove from group** — delete button inside a group removes frame from that group only (not from project or other groups)
5. **Group editor** — select/deselect all, 115×77px thumbnails with strokes visible (async rasterize), frame list from ALL
6. **Export with group name** — PDF, PPTX, image exports append " / GroupName" to project title when exporting from a group
7. **View bar centering** — vb-left/vb-right flex:1, group label inside vb-left as normal flex child, center buttons stay centered on all devices
8. **Removed letter-suffix dialog** — "5a" → next frame auto-gets "6" (no more popup asking "5b or 6?")

### v3.7 — 2026-05-24
**Custom analytics + tracking system**

Files changed vs v3.6:
- `src/lib/tracking.ts` (rewritten)
- `src/lib/session.ts`
- `src/lib/actions.ts`
- `src/lib/accountFlow.ts`
- `src/lib/init.ts`
- `src/lib/exports.ts`
- `backend/migrations/0006_analytics.sql` (new)
- `backend/src/routes/analytics.ts` (new)
- `backend/src/index.ts`

Changes:
1. **Frontend tracking rewrite** — `tracking.ts` sends rich events via `sendBeacon`: device (phone/tablet/desktop), browser, PWA status, user ID, country (from CF header), session ID, heartbeat every 2min
2. **User identity wiring** — `session.ts` calls `setTrackingUser()` on login/signup/load so events are tied to user accounts
3. **New tracked events** — signup, login, project_created, project_opened, project_saved, draw_used, write_used, signpost_choice (which project type), export_pdf, export_pptx, export_images, export_portrait_pdf, export_portrait_pptx, export_portrait_images
4. **D1 analytics tables** — `analytics_events` (timestamped event log) + `analytics_sessions` (upserted per session with duration/event count)
5. **Backend analytics API** — POST /track (event ingestion), GET endpoints for summary/users/funnel (Bearer auth)
6. **HTML analytics dashboard** — dark-themed dashboard at `/analytics?token=` with: overview cards (registered users, active users, sessions, device breakdown), clickable buttons (all users, projects, desktop/PWA tablet/PWA iPhone/browser mobile users), funnel visualization, signpost choices, top users by sessions, top events, recent sessions, recent events. All times in Prague timezone.
7. **Subpages** — user detail (profile + clickable sessions list), session timeline (step-by-step events), all users list, projects breakdown, device-filtered user lists with email copy, browser mobile users

### v3.6 — 2026-05-21
**Scroll anchoring + orientation snap-back fix**

Files changed vs v3.5:
- `src/lib/view.ts`
- `src/lib/helpers.ts`
- `src/lib/actions.ts`

Changes:
1. **Desktop 9:16 scroll anchoring** — `navigateStrip()` now calls `scrollAnchorTo(fid)` after cross-compare arrow clicks so the frame stays centered
2. **iPhone scroll anchoring after draw/write/camera** — frame re-centers after closing modals (multi-delay anchoring, iPhone only via `scrollFrameIntoView`)
3. **Removed aggressive anchoring from `clearAllDrawActive`** — was causing jumps on brush/color changes and other re-renders
4. **Removed redundant anchoring from resize/orientationchange handlers** — `handleOrientationFlip()` already does multi-delay anchoring; extra calls caused double-fire on iPad
5. **Orientation snap-back fix** — anchor timers cancelled on `touchstart` so user can scroll immediately after rotating without being yanked back
6. **iPhone TWIN→portrait frame tracking** — removed mid-transition `_updateCenterFid()` calls that picked wrong frame; now uses scroll-tracker value captured during normal scrolling

### v3.5 — 2026-05-21 (live on framehow.com/app)
**iOS portrait canvas stability + signpost fix**

Files changed vs v3.4:
- `src/lib/view.ts` (backup: `view_v3.4.ts`)
- `src/styles/globals.css` (backup: `globals_v3.4.css`)
- `src/lib/init.ts` (backup: `init_v3.4.ts`)

Changes:
1. **iOS Safari portrait 9:16 jump fix** — locked `window.innerHeight` on first use; blocked all resize events for iOS portrait projects (only real orientation changes get through)
2. **iPad detection** — fixed for iPadOS 13+ which spoofs Mac user agent (`navigator.platform === 'MacIntel' && maxTouchPoints > 1`)
3. **Per-device portrait 9:16 canvas sizing** — Safari iPhone +28%, Safari iPad +12%, PWA iPhone +3%, PWA iPad +6%
4. **Orientation change** — properly recalculates when rotating iPad between portrait/landscape
5. **iPhone portrait** — GRID/GRID4 buttons hidden; frame badge hidden for landscape projects
6. **Signpost modal race condition** — no more double-modal when loading a project while logged in (`.finally()` check now only fires for not-logged-in users)

### v3.4 — 2026-05-20
Previous stable version (GRID4 view mode, iOS fullscreen overlay fix, etc.)

## COMPLETED: "Never Empty" Sync Architecture (done as of v4.7.011)

All items implemented and deployed:
- r2Key tracking on Frame + Version (diff-based pull skips unchanged images)
- Diff-and-patch pull (applyCloudTreeToStore compares r2Keys, never wipes images)
- Tombstones (deleted frames/versions tracked and synced, filtered on pull)
- Delta push (fingerprint-based, only changed frames sent)
- Safety guards kept as belt-and-suspenders: image count guard, frame count guard, _pullIncomplete flag

## Backend

- Cloudflare Worker at `backend/`
- Separate wrangler.toml, separate deploy: `cd backend && npx wrangler deploy`
- D1 database: `framehow-db`
- R2 bucket: `framehow-storage`

## Analytics (DEPLOYED)

Custom analytics built on existing Cloudflare D1 + Worker. Tracks user journeys, feature usage, sessions.

Dashboard: `https://framehow-api.roman-cbd.workers.dev/analytics?token=ADMIN_API_TOKEN`

### Status
- [x] D1 migration: `0006_analytics.sql` (analytics_events + analytics_sessions tables)
- [x] Backend route: `src/routes/analytics.ts` (POST /track, HTML dashboard, subpages)
- [x] Wired into `src/index.ts`
- [x] Frontend `tracking.ts` rewritten — sends device, browser, PWA, user ID, country (from CF header)
- [x] `session.ts` wired to `setTrackingUser` on login/signup/load
- [x] Events: signup, login, project_created, project_opened, project_saved, draw_used, write_used, signpost_choice, export_pdf, export_pptx, export_images, export_portrait_pdf, export_portrait_pptx, export_portrait_images
- [x] HTML dashboard with subpages (user detail, session timeline, projects, device users, browser mobile)
- [x] D1 migration applied, backend + frontend deployed
- [ ] Landing page tracking (landing_visit, cta_click) — needs landing page changes
- [ ] PWA install tracking (pwa_installed)
- [ ] frame_added event

### Deploy steps
1. Deploy backend: `cd backend && npx wrangler deploy`
2. Build + deploy frontend: `cd ~/Desktop/Framehow\ Files/framehow-react && npm run build && npx wrangler pages deploy dist --project-name framehow-react --branch main`

### Analytics API (protected by ADMIN_API_TOKEN)
- `GET /analytics/summary` — overview stats, top events, recent sessions
- `GET /analytics/users` — all users with activity summary
- `GET /analytics/user/:uid` — single user's full journey
- `GET /analytics/funnel` — conversion funnel (landing → app → signup → project → export)

## A NEW NUMBER FOR EVERY DEPLOY

Roman reads the strip in the corner to know what he is looking at. Both parts —
the version AND the # number — get bumped for EVERY deploy, even a one-line
change, even a colour. #411 went out six times in one afternoon and there was no
way to tell the builds apart; he asked for it and he is right.
