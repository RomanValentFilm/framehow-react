// Main + version strip card rendering. Ported from the original `renderMainFrame`,
// `renderVersionFrame`, `buildMainFrame`, `buildVersionFrame`, `renderAll`.

import { state, useStore, bumpRenderTick, isTouch, columnName } from '../store/state';
import { applyFittingChrome } from './fitting';
import { trace } from './syncTrace';
import type { StripType } from '../store/state';
import {
  drawToolbarHTML,
  starHTML,
  saveOpenTextEdits,
  saveOpenTableEdits,
  addNewVersion,
  unhideVersion,
  relabelVersions,
  clearAllDrawActive,
  clearReorder,
  updateFrameBadge,
  getStripVersions,
  setStripVersions,
  ensureStripVersions,
  getStripActiveTab,
  setStripActiveTab,
  getStripCrossCompare,
  setStripCrossCompare,
  getStripPrevFrameState,
  relabelStripVersions, canMoveVersion, moveArrowOff,
  addNewStripVersion,
  autoNewStripVersionIfNeeded,
  stripTabPrefix,
  stripScrollId,
  stripDefaultLabel,
  getFrameStripLabel,
  setFrameStripLabel, canvasHintFor, talentHintHTML, scrollFrameIntoView, isNewlyAddedFrame, revealActiveVersionTab } from './helpers';
import { restoreCanvas, restoreMainCanvas, setupDrawing, setupMainDrawing } from './drawing';
import { addCrossSwipe, addNavArrows, scheduleSyncHeights, showTheCloseButton } from './view';
import { watchAfterRedraw, markWork } from './whereTheTimeGoes';
import { watchSideScrollers } from './fewScrollers';
import { showLabelEdit, showVerLabelEdit } from './modals';
import { getVisibleFrames, updateGroupButtonState } from './groups';
import { setupTagHTML, wireSetupClicks, stripTagHTML } from './setups';
import { buildNeedsCard } from './needs';
import { buildNotesCard } from './notes';
import { flushSyncNow } from './currentProject';
import { renameFrame } from './actions';

/** iPhone + 9:16 project → strip cards skip the repeated main-frame name. */
function _phonePortraitProject(): boolean {
  return Math.min(window.innerWidth, window.innerHeight) <= 430 && state().portraitMode;
}

/** Return all tab indices — CSS overflow-x:auto on .version-tabs handles scrolling. */
function windowedTabIndices(tabs: any[], _activeIdx: number, _isPortrait: boolean): number[] {
  return tabs.map((_, i) => i);
}

/** Timers that put the page back where it was after a redraw (#363). */
const _scrollBackTimers: number[] = [];

export function renderAll(): void {
  // THE SCREEN IS HELD AS IT IS (13 Nov): for a second another project stands
  // in behind it while its unsent work goes up (accountFlow, uploadUnsentCopies).
  // Nothing is drawn meanwhile — what is on the screen stays the open project.
  if ((window as any).__fh_screenHeld) return;
  // A storyboard left in M+3 by an older version (a device save, a restore
  // after an update) is shown in VERSIONS: the M+3 button is gone there (30 Nov).
  if (state().currentViewMode === 'grid4' && state().projectType !== 'fitting') {
    useStore.setState({ currentViewMode: 'overview' } as never);
  }
  // SAY HOW LONG A REDRAW TAKES (#517). Roman: "a bit slower on the strip
  // buttons and NEEDS". A number instead of a feeling: one line whenever a
  // whole redraw takes longer than 100 ms, with who asked for it.
  // (counted, so a test can say "one fetch, one redraw" — 16 Nov)
  { const w = window as unknown as { __fh_redraws?: number }; w.__fh_redraws = (w.__fh_redraws ?? 0) + 1; }
  const began = performance.now();
  // (who asked: the caller's own word when it left one — after a wait the
  // stack has forgotten, and the log said "(?)" for the redraws that mattered)
  const said = (window as unknown as { __fh_renderWhy?: string }).__fh_renderWhy;
  (window as unknown as { __fh_renderWhy?: string }).__fh_renderWhy = undefined;
  const who = said ?? new Error().stack?.split('\n')[2]?.trim().replace(/^at /, '') ?? '?';
  // (the last few, with who asked — a test that counts redraws can say whose they were)
  { const w = window as unknown as { __fh_redrawWho?: string[] }; (w.__fh_redrawWho ??= []).push(who.slice(0, 90)); if (w.__fh_redrawWho.length > 12) w.__fh_redrawWho.shift(); }
  try {
    renderAllNow();
  } finally {
    const took = Math.round(performance.now() - began);
    if (took > 100) {
      // (13 Dec: what the device does in the seconds after — a log line only)
      watchAfterRedraw(`${state().frames.length} shots, view ${state().currentViewMode}`);
      markWork('the redraw itself', began);
      trace(`redraw: ${state().frames.length} shots in ${took} ms   (${who.slice(0, 60)})`);
      // WHERE THE TIME GOES (9 Dec, Roman's iPad, 113 shots: a new frame and a
      // turn each take a quarter second). Measured, not guessed: the parts of
      // this one redraw, and how long the device then needs to lay the page out
      // and show it. A log line only — nothing is done differently.
      const parts = _parts.map(([name, ms]) => `${name} ${Math.round(ms)}`).join(' · ');
      const view = state().currentViewMode;
      const ended = performance.now();
      requestAnimationFrame(() => {
        const toFrame = Math.round(performance.now() - ended);
        requestAnimationFrame(() => {
          trace(`  redraw parts (ms, view ${view}): ${parts} · then until the screen shows it: ${toFrame} + ${Math.round(performance.now() - ended) - toFrame}`);
        });
      });
    }
  }
}

/** The parts of the last redraw and what each took (log only — see renderAll). */
let _parts: [string, number][] = [];
let _partFrom = 0;
function partDone(name: string): void {
  const now = performance.now();
  _parts.push([name, now - _partFrom]);
  _partFrom = now;
}

function renderAllNow(): void {
  _parts = []; _partFrom = performance.now();
  saveOpenTextEdits();
  saveOpenTableEdits();

  // ── Strip constraints by device ──
  const _w = window.innerWidth, _h = window.innerHeight;
  const _isPhone = Math.min(_w, _h) <= 430;
  const _isTablet = navigator.maxTouchPoints > 1 && !_isPhone && Math.min(_w, _h) <= 830; // excludes iPad Pro
  let s0 = state();
  // A FITTING'S STRIP VIEW IS ITS LOOKS AND NOTHING ELSE (17 Dec 2026, Roman:
  // "LOOKS and PICK still show the main card — no need for that"). The main
  // strip (TALENTS), REFS and NOTES are parked: whatever asks for a strip view in
  // a fitting — a button, a turn, a view remembered from before — gets LOOKS alone.
  // The grid (CAST) and the gallery (PICK) keep their own strips, as they need them.
  if (s0.projectType === 'fitting' && s0.currentViewMode !== 'grid3x2' && s0.currentViewMode !== 'grid4' && s0.currentViewMode !== 'overview'
      && (s0.activeStrips.length !== 1 || s0.activeStrips[0] !== 'ver' || s0.currentViewMode !== 'ver' || s0.needsStripVisible || s0.notesStripVisible)) {
    useStore.setState({ activeStrips: ['ver'], currentViewMode: 'ver', needsStripVisible: false, notesStripVisible: false });
    s0 = state();
  }
  if (_isPhone) {
    if (_h > _w && s0.activeStrips.length > 1) {
      // iPhone portrait: max 1 strip, hide NEEDS + NOTES
      useStore.setState({ activeStrips: [s0.activeStrips[0]], currentViewMode: s0.activeStrips[0] === 'main' ? 'main' : 'ver', needsStripVisible: false, notesStripVisible: false });
      const needsBtn = document.getElementById('needsStripBtn');
      if (needsBtn) needsBtn.classList.remove('active');
      const notesBtn0 = document.getElementById('notesStripBtn');
      if (notesBtn0) notesBtn0.classList.remove('active');
    } else if (_w > _h) {
      // iPhone landscape: max 2 total columns
      const extraCols = (s0.needsStripVisible ? 1 : 0) + (s0.notesStripVisible ? 1 : 0);
      const totalVisible = s0.activeStrips.length + extraCols;
      if (totalVisible > 2) {
        const visualOrder: Record<string, number> = { main: 0, ver: 1, floor: 2, refs: 3 };
        const sorted = [...s0.activeStrips].sort((a, b) => (visualOrder[a] ?? 9) - (visualOrder[b] ?? 9));
        const stripMax = Math.max(1, 2 - extraCols);
        useStore.setState({ activeStrips: sorted.slice(0, stripMax) });
      }
    }
  } else if (_isTablet) {
    // iPad portrait: max 3 / iPad landscape: max 4
    const maxStrips = _h > _w ? 3 : 4;
    const extraColsT = (s0.needsStripVisible ? 1 : 0) + (s0.notesStripVisible ? 1 : 0);
    const totalVisibleT = s0.activeStrips.length + extraColsT;
    if (totalVisibleT > maxStrips) {
      const stripMax = Math.max(1, maxStrips - extraColsT);
      const visualOrder: Record<string, number> = { main: 0, ver: 1, floor: 2, refs: 3 };
      const sorted = [...s0.activeStrips].sort((a, b) => (visualOrder[a] ?? 9) - (visualOrder[b] ?? 9));
      useStore.setState({ activeStrips: sorted.slice(0, stripMax) });
    }
  }

  const mainScroll = document.getElementById('mainScroll')!;
  const versionsScroll = document.getElementById('versionsScroll')!;
  const overviewScroll = document.getElementById('overviewScroll')!;
  const floorScroll = document.getElementById('floorScroll')!;
  const refsScroll = document.getElementById('refsScroll')!;
  const needsScroll = document.getElementById('needsScroll');
  // NOTE: Don't clear innerHTML here — build new content into fragments
  // first, then swap with replaceChildren() to avoid the blank-flash.
  const s = state();
  // Toggle portrait-mode class on body for CSS sizing
  document.body.classList.toggle('portrait-mode', !!s.portraitMode);
  applyFittingChrome();
  // Toggle view-grid3x2 on body so phone CSS can hide detail bar in 3×2
  document.body.classList.toggle('view-grid3x2', s.currentViewMode === 'grid3x2');
  // Sync column layout classes with current state
  const columnsEl = document.querySelector('.columns');
  if (columnsEl) {
    columnsEl.classList.remove('view-overview', 'view-grid4', 'view-grid3x2', 'strips-1', 'strips-2', 'strips-3', 'strips-4', 'strips-5');
    if (s.currentViewMode === 'overview') columnsEl.classList.add('view-overview');
    else if (s.currentViewMode === 'grid4') columnsEl.classList.add('view-grid4');
    else if (s.currentViewMode === 'grid3x2') columnsEl.classList.add('view-grid3x2');
    else {
      const totalCols = s.activeStrips.length + (s.needsStripVisible ? 1 : 0) + (s.notesStripVisible ? 1 : 0);
      columnsEl.classList.add(`strips-${totalCols}`);
    }
  }
  const mainCol = document.getElementById('mainCol') as HTMLElement;
  const verCol = document.getElementById('verCol') as HTMLElement;
  const floorCol = document.getElementById('floorCol') as HTMLElement;
  const refsCol = document.getElementById('refsCol') as HTMLElement;
  const needsCol = document.getElementById('needsCol') as HTMLElement;
  const notesCol = document.getElementById('notesCol') as HTMLElement;
  if (mainCol) mainCol.style.display = s.activeStrips.includes('main') ? '' : 'none';
  if (verCol) verCol.style.display = s.activeStrips.includes('ver') ? '' : 'none';
  if (floorCol) floorCol.style.display = s.activeStrips.includes('floor') ? '' : 'none';
  if (refsCol) refsCol.style.display = s.activeStrips.includes('refs') ? '' : 'none';
  if (needsCol) needsCol.style.display = s.needsStripVisible ? '' : 'none';
  if (notesCol) notesCol.style.display = s.notesStripVisible ? '' : 'none';
  // Skip button state sync when in sort mode — sort mode manages its own button states
  if (!s.sortMode) {
  document.querySelectorAll('.view-btn:not(.strip-toggle)').forEach((b) => {
    const bv = (b as HTMLElement).dataset.view;
    if (bv === 'detail') return; // managed by detail toggle, not view mode
    if (bv === 'needs') {
      b.classList.toggle('active', s.needsStripVisible);
    } else if (bv === 'notes') {
      b.classList.toggle('active', s.notesStripVisible);
    } else {
      b.classList.toggle('active', bv === s.currentViewMode || (bv === '3x2' && s.currentViewMode === 'grid3x2'));
    }
  });
  document.querySelectorAll('.strip-toggle').forEach((b) => {
    const strip = (b as HTMLElement).dataset.strip as StripType;
    // Only suppress strip toggles in grid3x2 (it always uses ver internally)
    // — and in a fitting's PICK: ONE red button, the view one is in (17 Dec, Roman).
    const isGridMode = s.currentViewMode === 'grid3x2' || (s.projectType === 'fitting' && s.currentViewMode === 'grid4');
    b.classList.toggle('active', !isGridMode && s.activeStrips.includes(strip));
    // Sync button label from stripDefs — and SHOT from the column names (#510)
    const def = s.stripDefs.find((d) => d.id === strip);
    if (def) b.textContent = def.buttonLabel;
    else if ((strip as string) === 'main') {
      // A FITTING project's main column is TALENTS (#530). The column name
      // (#510) overwrote the fitting wording on every render, so the button
      // read SHOT. The project's own name still wins when it was changed.
      const own = columnName('main').buttonLabel;
      b.textContent = (s.projectType === 'fitting' && own === 'SHOT') ? 'TALENTS' : own;
    }
  });
  // NEEDS and NOTES carry the project's names too (#510).
  const needsBtnEl = document.getElementById('needsStripBtn');
  if (needsBtnEl) needsBtnEl.textContent = columnName('needs').buttonLabel;
  const notesBtnEl = document.getElementById('notesStripBtn');
  if (notesBtnEl) notesBtnEl.textContent = columnName('notes').buttonLabel;
  } // end if (!s.sortMode)
  // Show/hide OFF button when in 1+2V or GRID4 mode
  showTheCloseButton();
  // Show/hide view-bar based on whether we have frames
  const viewBarEl = document.querySelector('.view-bar') as HTMLElement | null;
  if (viewBarEl) {
    const wasHidden = viewBarEl.style.display === 'none';
    viewBarEl.style.display = s.frames.length ? '' : 'none';
    // THE DETAIL BAR IS PLACED BY MEASURING THE VIEW BAR (#526). On the iPad
    // it is fixed at "just under the view bar", and that height was last
    // measured whenever the bars were wired or the device rotated. A project
    // opened from an EMPTY screen — where the view bar is hidden and has no
    // height — left the detail bar parked at the top edge, behind the
    // toolbar, until a reload. Roman saw it twice. Re-measure the moment the
    // view bar comes back.
    if (wasHidden && s.frames.length) (window as any)._fhSyncDetailTop?.();
  }
  // Show/hide setup-bar based on setup mode
  const setupBarEl = document.getElementById('setupBar') as HTMLElement | null;
  if (setupBarEl && !s.setupMode) setupBarEl.style.display = 'none';
  // Lock all other UI while setup mode is open
  document.body.classList.toggle('setup-lock', !!s.setupMode);

  const visibleFrames = getVisibleFrames();
  if (!visibleFrames.length) {
    // Empty state — swap in one shot
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'empty-state';
    emptyDiv.id = 'emptyStateMain';
    mainScroll.replaceChildren(emptyDiv);
    versionsScroll.replaceChildren();
    if (floorScroll) floorScroll.replaceChildren();
    if (refsScroll) refsScroll.replaceChildren();
    if (needsScroll) needsScroll.replaceChildren();
    const notesScroll = document.getElementById('notesScroll');
    if (notesScroll) notesScroll.replaceChildren();
    overviewScroll.replaceChildren();
    return;
  }
  // Build all frame cards into fragments FIRST (offscreen), then swap
  // into the DOM in one shot. Eliminates the blank-flash that happened
  // when innerHTML='' cleared everything before rebuilding.
  partDone('before the cards');
  let _tMain = 0, _tStrips = 0, _tSide = 0;
  const mainFrag = document.createDocumentFragment();
  const verFrag = document.createDocumentFragment();
  const floorFrag = document.createDocumentFragment();
  const refsFrag = document.createDocumentFragment();
  const needsFrag = document.createDocumentFragment();
  const notesFrag = document.createDocumentFragment();
  visibleFrames.forEach((f) => {
    const t0 = performance.now();
    mainFrag.appendChild(buildMainFrame(f));
    const t1 = performance.now();
    if (s.needsStripVisible) {
      needsFrag.appendChild(buildNeedsCard(f.id));
    }
    if (s.notesStripVisible) {
      notesFrag.appendChild(buildNotesCard(f.id));
    }
    const t2 = performance.now();
    verFrag.appendChild(buildVersionFrame(f.id));
    if (s.activeStrips.includes('floor')) {
      floorFrag.appendChild(buildVersionFrame(f.id, 'floor'));
    }
    if (s.activeStrips.includes('refs')) {
      refsFrag.appendChild(buildVersionFrame(f.id, 'refs'));
    }
    const t3 = performance.now();
    _tMain += t1 - t0; _tSide += t2 - t1; _tStrips += t3 - t2;
  });
  _parts.push(['main cards built', _tMain], ['strip cards built', _tStrips], ['needs/notes cards built', _tSide]);
  _partFrom = performance.now();
  // KEEP THE PAGE WHERE THE PERSON PUT IT (#363).
  //
  // Emptying a column sets its scroll back to the top, and building it again
  // does not put it back. So every redraw of 3x2 — after a photo, after a
  // drawing, after anything — dropped the page by a card or so. Roman described
  // it as the frame jumping to the middle after taking a picture; the picture
  // had nothing to do with it, and neither did the sync, which is where I looked
  // twice before measuring.
  //
  // Written down before the swap, put back after it, and again on the next frame
  // once the heights have settled.
  // INCLUDING THE WINDOW ITSELF, which is the one that actually scrolls in 3x2.
  // The first attempt wrote down the columns only, restored them faithfully, and
  // changed nothing — because none of them scroll. The test was made to say what
  // it was measuring, and answered "html".
  const whereEverythingWas = [
    document.scrollingElement as HTMLElement | null,
    mainScroll, versionsScroll, overviewScroll, floorScroll, refsScroll,
  ].map((el) => ({ el, top: el ? el.scrollTop : 0, lastSet: null as number | null }));

  // Atomic swap — old children removed and new ones inserted in one operation
  mainScroll.replaceChildren(mainFrag);
  versionsScroll.replaceChildren(verFrag);
  overviewScroll.replaceChildren();
  if (floorScroll) floorScroll.replaceChildren(floorFrag);
  if (refsScroll) refsScroll.replaceChildren(refsFrag);
  // DO NOT REBUILD A COLUMN SOMEBODY IS TYPING IN (#370).
  //
  // Roman: "the categories in NEEDS when renamed sometimes just jump back in the
  // middle of typing — the field closes and you stay there with half a name."
  //
  // Writing under a frame has always been safe: the redraw copies the box into
  // the frame before rebuilding. The little box you get when you click a
  // category NAME never had that. It is made on the spot and destroyed by the
  // next redraw, taking what was typed with it.
  //
  // Committing half a name would be worse than losing it, so the answer is not
  // to save it but to leave the column alone until the cursor has gone. A column
  // nobody is typing in is rebuilt exactly as before.
  const beingTypedIn = (el: HTMLElement | null): boolean => {
    const active = document.activeElement;
    if (!el || !active || active === document.body) return false;
    const tag = active.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !(active as HTMLElement).isContentEditable) return false;
    return el.contains(active);
  };
  if (needsScroll && !beingTypedIn(needsScroll)) {
    // A NEEDS card swiped sideways stays swiped through a full redraw too
    // (Roman, 11 Nov — see renderNeedsCard).
    const swiped = new Map<string, number>();
    needsScroll.querySelectorAll('.needs-card[data-needs-fid]').forEach((c) => {
      const left = (c.querySelector('.needs-tables') as HTMLElement | null)?.scrollLeft ?? 0;
      if (left) swiped.set((c as HTMLElement).dataset.needsFid!, left);
    });
    needsScroll.replaceChildren(s.needsStripVisible ? needsFrag : document.createDocumentFragment());
    swiped.forEach((left, fid) => {
      const t = needsScroll.querySelector(`.needs-card[data-needs-fid="${fid}"] .needs-tables`) as HTMLElement | null;
      if (t) t.scrollLeft = left;
    });
  }
  const notesScrollEl = document.getElementById('notesScroll');
  if (notesScrollEl && !beingTypedIn(notesScrollEl)) {
    notesScrollEl.replaceChildren(s.notesStripVisible ? notesFrag : document.createDocumentFragment());
  }
  watchSideScrollers();
  partDone('cards put on the page');
  if (s.currentViewMode === 'overview') {
    const fn = (window as any).__fh_renderOverview;
    if (fn) fn();
  } else if (s.currentViewMode === 'grid4') {
    const fn = (window as any).__fh_renderGrid4;
    if (fn) fn();
  } else if (s.currentViewMode === 'grid3x2') {
    const fn = (window as any).__fh_renderGrid3x2;
    if (fn) fn();
  }

  partDone('the view of its own (3x2 / versions)');
  // ...and back where it was (#363).
  //
  // Several times, as the layout settles. Putting it back immediately is not
  // enough: the cards do not have their final heights yet, so the page is not
  // yet tall enough to hold the old position and the browser quietly clamps it
  // to a smaller one. The 3x2 margins are worked out a frame later again. The
  // app already restores in this stepped way after a rotation, for the same
  // reason.
  // Keeps trying until the page is tall enough to hold the old position, and
  // stops the moment the person scrolls themselves — otherwise it would fight
  // them for a second and a half after every sync.
  let theyMovedItThemselves = false;
  const putItBack = () => {
    if (theyMovedItThemselves) return;
    for (const rec of whereEverythingWas) {
      const { el, top } = rec;
      if (!el || top <= 0) continue;
      if (rec.lastSet !== null && Math.abs(el.scrollTop - rec.lastSet) > 2) {
        theyMovedItThemselves = true;
        return;
      }
      if (el.scrollTop !== top) el.scrollTop = top;
      rec.lastSet = el.scrollTop;
    }
  };
  putItBack();
  requestAnimationFrame(() => { putItBack(); requestAnimationFrame(putItBack); });
  _scrollBackTimers.forEach(clearTimeout);
  _scrollBackTimers.length = 0;
  [60, 160, 320, 600, 1000, 1500].forEach((wait) => {
    _scrollBackTimers.push(window.setTimeout(putItBack, wait));
  });

  updateFrameBadge();
  updateGroupButtonState();
  // Wire setup toggle buttons if in setup edit mode
  if (state().setupEditing) wireSetupClicks();
  // Strip-tag pill clicks handled via document-level delegation in init.ts
  // Sync SETUPS button active state
  document.getElementById('setupsBtn')?.classList.toggle('active', state().setupMode);
  requestAnimationFrame(() => scheduleSyncHeights());
  partDone('page put back, badges');
}

export function buildMainFrame(f: any): HTMLElement {
  const div = document.createElement('div');
  div.className = 'frame-card' + (isNewlyAddedFrame(f.id) ? ' frame-just-added' : '');
  div.dataset.mfid = String(f.id);
  renderMainFrame(div, f.id);
  return div;
}

export function buildVersionFrame(fid: number, strip: StripType = 'ver'): HTMLElement {
  const div = document.createElement('div');
  // The red outline of a shot just made, on its card in a strip too (19 Nov).
  div.className = 'frame-card' + (isNewlyAddedFrame(fid) ? ' frame-just-added' : '');
  div.dataset.vfid = String(fid);
  div.dataset.sfid = String(fid);
  div.dataset.strip = strip;
  renderVersionFrame(div, fid, strip);
  return div;
}


/**
 * Card sizing (--ph, maxWidth, margin) is written inline onto .canvas-wrap by
 * syncCardHeights. Every renderer rebuilds that element through innerHTML,
 * which throws those values away — so until the next frame all cards fall back
 * to the CSS default and the page collapses to about two-thirds its height.
 * On iOS that makes the browser clamp the scroll position, and the clamp is
 * never undone: the user lands back at the first frame.
 *
 * These two helpers carry the sizing across the rebuild, so the card height
 * never changes and the page never shrinks.
 */
function grabWrapSizing(div: HTMLElement): [string, string, string] | null {
  const w = div.querySelector('.canvas-wrap') as HTMLElement | null;
  if (!w) return null;
  const ph = w.style.getPropertyValue('--ph');
  if (!ph && !w.style.maxWidth) return null;
  return [ph, w.style.maxWidth, w.style.margin];
}

function restoreWrapSizing(div: HTMLElement, saved: [string, string, string] | null): void {
  if (!saved) return;
  const [ph, maxWidth, margin] = saved;
  div.querySelectorAll('.canvas-wrap').forEach((el) => {
    const w = el as HTMLElement;
    if (ph) w.style.setProperty('--ph', ph);
    if (maxWidth) w.style.maxWidth = maxWidth;
    if (margin) w.style.margin = margin;
  });
}

// A NEW SHOT FROM A CARD THAT SHOWS A VERSION (19 Nov, Roman: "we do not have the
// NEW button in the version strips, only in MAIN SHOT … when you cross-swipe over
// to angle, then you are not able to do a new main shot"). A card showing the
// main shot has New; a card showing a version — in a strip, or the main card
// cross-swiped to one — had nothing. It must not read as "new version" (that is
// the + in the tab row), so it carries the shot's own name from the camera box
// — +SH, in a fitting +TL — and a thin line after it, as between REFS | NEEDS.
// It does exactly what New does: a new shot after this one.
export function newShotButtonHTML(fid: number): string {
  const label = state().projectType === 'fitting' ? '+TL' : '+SH';
  return `<button class="act-btn act-new-shot" data-newshot="${fid}">${label}</button><span class="act-sep"></span>`;
}
export function wireNewShotButton(div: HTMLElement, fid: number): void {
  div.querySelectorAll('[data-newshot]').forEach((b) =>
    b.addEventListener('click', () => {
      const mainDiv = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
      const fn = (window as any).__fh_handleMainAction;
      if (fn) fn('new', fid, mainDiv || div);
    })
  );
}

export function renderMainFrame(div: HTMLElement, fid: number): void {
  const _wrapSizing = grabWrapSizing(div);
  const s = state();
  const f = s.frames.find((fr) => fr.id === fid);
  if (!f) return;
  div.classList.toggle('orphaned', !!f.orphaned);

  // Only show as hidden in ALL mode — inside a group, frames are always visible
  if (f.hidden && s.activeGroupId === null) {
    div.style.background = 'rgba(51,51,51,0.4)';
    div.style.borderColor = 'rgba(255,255,255,0.12)';
    div.innerHTML = `
      <div class="frame-num">
        ${f.label ? `<span class="frame-label-tag">${f.label}</span>` : '<span style="color:var(--text-faint);font-style:italic;">hidden</span>'}
        <button class="btn" data-unhide="${fid}" style="margin-left:auto;font-size:10px;padding:2px 10px;">Un-Hide</button>
      </div>`;
    restoreWrapSizing(div, _wrapSizing);
    div.querySelector(`[data-unhide="${fid}"]`)!.addEventListener('click', () => {
      // Look up frame from CURRENT state — the closure's `f` may be stale
      // if a sync cycle replaced frame objects via useStore.setState.
      const currentF = state().frames.find((fr) => fr.id === fid);
      if (currentF) currentF.hidden = false;
      bumpRenderTick(); // Ensure Zustand subscriber fires → IDB save + dirty flag
      div.style.background = '';
      div.style.borderColor = '';
      updateFrameBadge();
      renderAll();
      void flushSyncNow(); // FRM-5: un-hide frame (main strip)
    });
    scheduleSyncHeights();
    return;
  }
  div.style.background = '';
  div.style.borderColor = '';
  const mcid = `mcvs_${fid}`;
  // A POINTER PAST THE END (30 Nov): the version the card showed can go — a
  // delete here, or one that arrives from the other device. The card then
  // shows the last version there is, or the main picture when none is left.
  let compareIdx = s.crossCompare[fid] ?? -1;
  if (compareIdx >= 0) {
    const n = getStripVersions(fid, (s.crossCompareStrip[fid] || 'ver') as StripType).length;
    if (compareIdx > n - 1) { compareIdx = n - 1; s.crossCompare[fid] = compareIdx; }
  }
  const isCompare = compareIdx >= 0 && s.currentViewMode === 'main';

  if (isCompare) {
    const ccStrip: StripType = (s.crossCompareStrip[fid] || 'ver') as StripType;
    s.activeTab[fid] = compareIdx;
    const tabs = getStripVersions(fid, ccStrip),
      ai = compareIdx,
      ver = tabs[ai],
      cid = `mcvs_${fid}_${ai}`;
    const isCReorder = s.verReorderFid === fid && s.verReorderStrip === ccStrip;
    const visIndices = windowedTabIndices(tabs, ai, s.portraitMode);
    const tabsHTML =
      visIndices
        .map(
          (i: number) => {
            const t = tabs[i];
            return `<button class="vtab ${
              i === ai ? 'active' + (isCReorder ? ' reorder-highlight' : '') : ''
            }${i === ai && s.swipeHighlightFid === fid ? ' swipe-highlight' : ''}" data-cfidtab="${fid}" data-cidx="${i}"${
              t.hidden ? ' style="opacity:0.3;"' : ''
            }>${t.label}</button>`;
          }
        )
        .join('') + `<button class="vtab-add" data-cvadd="${fid}">+</button>`;
    const reorderHTML =
      tabs.length > 1
        ? `<div class="reorder-group${isCReorder ? ' active' : ''}${
            s.reorderFid !== null ? ' locked' : ''
          }"><button class="vtab-add" data-cvmove="left" data-cfid="${fid}"${moveArrowOff(tabs, ai, 'left')} title="Move left">◀</button>${
            isCReorder
              ? `<span class="reorder-label" data-cvreorderdone="${fid}">DONE</span>`
              : `<span class="reorder-label" data-cvreorderstart="${fid}">move</span>`
          }<button class="vtab-add" data-cvmove="right" data-cfid="${fid}"${moveArrowOff(tabs, ai, 'right')} title="Move right">▶</button></div>`
        : '';
    const colorDots = drawToolbarHTML(fid, 'data-cfid', fid);
    const cCanvasBorder = isCReorder
      ? 'border:2px solid #d52632;border-radius:var(--radius-sm);'
      : 'border:2px solid var(--accent);border-radius:var(--radius-sm);';
    const cVerHidden = ver && ver.hidden;
    div.innerHTML = `
      <div class="frame-num ver-frame-num">${
        f.label ? `<span class="frame-label-tag">${(_phonePortraitProject() || state().projectType === 'fitting') ? '' : f.label + '&thinsp;'}${getFrameStripLabel(f, ccStrip)}</span>` : '<span></span>'
      }<div class="version-tabs${
        s.reorderFid === fid ? ' locked-dim' : s.verReorderFid === fid && s.verReorderStrip === ccStrip ? ' locked' : ''
      }">${tabsHTML}</div>${
        cVerHidden ? `<button class="btn" data-cvunhide="${fid}" style="margin-left:auto;font-size:10px;padding:2px 10px;">Un-Hide</button>` : reorderHTML
      }</div>
      <div style="${cVerHidden ? 'opacity:0.3;' : ''}">
        <div class="ver-canvas-area"><div class="canvas-wrap${
          !cVerHidden && s.drawActive[fid] === ccStrip ? ' draw-active' : ''
        }" style="aspect-ratio:${f.cropW || 16}/${f.cropH || 9};${cCanvasBorder}"><canvas id="${cid}" width="${
        f.cropW || 960
      }" height="${f.cropH || 540}"${cVerHidden ? ' style="pointer-events:none;"' : ''}></canvas>${
          !cVerHidden && ver.pictureDeleted && !ver.bgImage ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>` : !cVerHidden && ver.type === 'empty' ? `<div class="canvas-hint"><span>${canvasHintFor(ccStrip)}</span></div>` : ''
        }${!cVerHidden ? starHTML(fid, ai, ccStrip) : ''}${!cVerHidden ? stripTagHTML(fid, ai, ccStrip) : ''}</div></div>
      </div>
      ${!cVerHidden && s.drawActive[fid] === ccStrip ? `<div class="color-row">${colorDots}</div>` : ''}
      <div class="version-actions"${cVerHidden ? ' style="pointer-events:none;opacity:0.3;"' : ''}>
        ${newShotButtonHTML(fid)}
        <button class="act-btn${cVerHidden ? ' disabled' : ''}" data-cact="upload" data-cfid="${fid}">Load</button>
        <button class="act-btn${cVerHidden ? ' disabled' : s.drawActive[fid] === ccStrip ? ' active' : ''}" data-cact="draw" data-cfid="${fid}">DRAW</button>
        <button class="act-btn${cVerHidden ? ' disabled' : ''}" data-cact="camera" data-cfid="${fid}">◎ CAM</button>
        <button class="act-btn${cVerHidden ? ' disabled' : ''}" data-cact="text" data-cfid="${fid}">WRITE</button>
        <button class="act-btn${cVerHidden ? ' disabled' : ''}" data-cact="copy" data-cfid="${fid}">Copy</button>
        <button class="act-btn${cVerHidden ? ' disabled' : ''}" data-cact="paste" data-cfid="${fid}">Paste</button>
        <button class="act-btn" data-cact="clear" data-cfid="${fid}">HIDE</button>
        <button class="act-btn${cVerHidden ? ' disabled' : getStripPrevFrameState(fid, ccStrip) ? '' : ' disabled'}" data-cact="undo" data-cfid="${fid}"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 19v-2h7.1c1.15 0 2.13-.4 2.93-1.2.8-.8 1.2-1.78 1.2-2.93s-.4-2.13-1.2-2.93c-.8-.8-1.78-1.2-2.93-1.2H7.83l2.59 2.59L9 12.74 4 7.74l5-5 1.41 1.41L7.83 6.74H14.1c1.71 0 3.16.6 4.36 1.8s1.8 2.65 1.8 4.36-.6 3.16-1.8 4.36-2.65 1.8-4.36 1.8H7Z"/></svg></button>
      </div>`;
    restoreWrapSizing(div, _wrapSizing);

    div.querySelectorAll('[data-cfidtab]').forEach((t) =>
      t.addEventListener('click', () => {
        if (s.reorderFid === fid || s.verReorderFid === fid) return;
        clearAllDrawActive();
        const idx = parseInt((t as HTMLElement).dataset.cidx!);
        s.crossCompare[fid] = idx;
        s.activeTab[fid] = idx;
        renderMainFrame(div, fid);
        const vd = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (vd) renderVersionFrame(vd, fid);
      })
    );
    const addBtn = div.querySelector('[data-cvadd]') as HTMLElement | null;
    if (addBtn)
      addBtn.addEventListener('click', () => {
        if (s.reorderFid === fid || s.verReorderFid === fid) return;
        clearAllDrawActive();
        const ccS: StripType = (s.crossCompareStrip[fid] || 'ver') as StripType;
        const prefix = stripTabPrefix(ccS);
        const n = getStripVersions(fid, ccS).length + 1;
        addNewStripVersion(fid, ccS, { id: n, label: `${prefix}${n}`, type: 'empty', strokes: [], bgImage: null });
        s.crossCompare[fid] = s.activeTab[fid];
        renderMainFrame(div, fid);
        const scrollId = stripScrollId(ccS);
        const vd = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (vd) renderVersionFrame(vd, fid, ccS);
        void flushSyncNow(); // VER-2: add new version (cross-compare)
      });
    const cUnhideBtn = div.querySelector(`[data-cvunhide="${fid}"]`) as HTMLElement | null;
    if (cUnhideBtn)
      cUnhideBtn.addEventListener('click', () => {
        const ccS: StripType = (s.crossCompareStrip[fid] || 'ver') as StripType;
        unhideVersion(ver, fid, ccS);
        renderMainFrame(div, fid);
        const scrollId = stripScrollId(ccS);
        const vd = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (vd) renderVersionFrame(vd, fid, ccS);
      });
    const cStartBtn = div.querySelector('[data-cvreorderstart]') as HTMLElement | null;
    if (cStartBtn)
      cStartBtn.addEventListener('click', () => {
        for (const k in s.drawActive) s.drawActive[+k] = null;
        useStore.setState({ reorderFid: null, swipeHighlightFid: null });
        document.querySelectorAll('.frame-card.reorder-active').forEach((c) => c.classList.remove('reorder-active'));
        useStore.setState({ verReorderFid: fid, verReorderStrip: ccStrip });
        renderMainFrame(div, fid);
        document.querySelectorAll('.frame-card[data-mfid]').forEach((c) => {
          if (parseInt((c as HTMLElement).dataset.mfid!) !== fid) renderMainFrame(c as HTMLElement, parseInt((c as HTMLElement).dataset.mfid!));
        });
        document.querySelectorAll('.frame-card[data-vfid]').forEach((c) => {
          const el = c as HTMLElement;
          renderVersionFrame(el, parseInt(el.dataset.vfid!), (el.dataset.strip || 'ver') as StripType);
        });
      });
    const cDoneBtn = div.querySelector('[data-cvreorderdone]') as HTMLElement | null;
    if (cDoneBtn)
      cDoneBtn.addEventListener('click', () => {
        useStore.setState({ verReorderFid: null, verReorderStrip: null });
        renderMainFrame(div, fid);
        const vd = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (vd) renderVersionFrame(vd, fid);
        document.querySelectorAll('.frame-card[data-mfid]').forEach((c) => {
          if (parseInt((c as HTMLElement).dataset.mfid!) !== fid) renderMainFrame(c as HTMLElement, parseInt((c as HTMLElement).dataset.mfid!));
        });
        document.querySelectorAll('.frame-card[data-vfid]').forEach((c) => {
          const el = c as HTMLElement;
          if (parseInt(el.dataset.vfid!) !== fid)
            renderVersionFrame(el, parseInt(el.dataset.vfid!), (el.dataset.strip || 'ver') as StripType);
        });
        void flushSyncNow(); // VER-19: exit version reorder (cross-compare) → DONE
      });
    div.querySelectorAll('[data-cvmove]').forEach((b) =>
      b.addEventListener('click', () => {
        for (const k in s.drawActive) s.drawActive[+k] = null;
        useStore.setState({ reorderFid: null, swipeHighlightFid: null });
        document.querySelectorAll('.frame-card.reorder-active').forEach((c) => c.classList.remove('reorder-active'));
        const ccS: StripType = (s.crossCompareStrip[fid] || 'ver') as StripType;
        const dir = (b as HTMLElement).dataset.cvmove!;
        const t = getStripVersions(fid, ccS);
        const ci = s.crossCompare[fid];
        if (!canMoveVersion(t, ci, dir)) return;   // stars decide the group (10 Nov)
        if (dir === 'left' && ci > 0) {
          [t[ci - 1], t[ci]] = [t[ci], t[ci - 1]];
          s.crossCompare[fid] = ci - 1;
          s.activeTab[fid] = ci - 1;
        } else if (dir === 'right' && ci < t.length - 1) {
          [t[ci], t[ci + 1]] = [t[ci + 1], t[ci]];
          s.crossCompare[fid] = ci + 1;
          s.activeTab[fid] = ci + 1;
        }
        relabelStripVersions(fid, ccS);
        useStore.setState({ verReorderFid: fid, verReorderStrip: ccS });
        renderMainFrame(div, fid);
        const scrollId = stripScrollId(ccS);
        const vd = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (vd) renderVersionFrame(vd, fid, ccS);
        document.querySelectorAll('.frame-card[data-mfid]').forEach((c) => {
          if (parseInt((c as HTMLElement).dataset.mfid!) !== fid) renderMainFrame(c as HTMLElement, parseInt((c as HTMLElement).dataset.mfid!));
        });
        document.querySelectorAll('.frame-card[data-vfid]').forEach((c) => {
          if (parseInt((c as HTMLElement).dataset.vfid!) !== fid)
            renderVersionFrame(c as HTMLElement, parseInt((c as HTMLElement).dataset.vfid!), (c as HTMLElement).dataset.strip as StripType || 'ver');
        });
      })
    );
    div.querySelectorAll('.color-dot[data-cfid]').forEach((d) =>
      d.addEventListener('click', () => {
        const c = (d as HTMLElement).dataset.color!;
        s.drawColor[fid] = c;
        useStore.setState({ penColor: c });   // one pen (#336)
        s.drawEraser[fid] = false;
        renderMainFrame(div, fid);
      })
    );
    div.querySelectorAll('.thick-btn[data-cfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
        s.drawEraser[fid] = false;
        renderMainFrame(div, fid);
      })
    );
    div.querySelectorAll('.eraser-btn[data-cfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawEraser[fid] = !s.drawEraser[fid];
        renderMainFrame(div, fid);
      })
    );
    wireNewShotButton(div, fid);
    div.querySelectorAll('[data-cact]').forEach((b) =>
      b.addEventListener('click', () => {
        const ccS: StripType = (s.crossCompareStrip[fid] || 'ver') as StripType;
        s.activeTab[fid] = s.crossCompare[fid];
        const fn = (window as any).__fh_handleAction;
        if (fn) fn((b as HTMLElement).dataset.cact!, fid, div, true, ccS);
      })
    );
    const cvs = div.querySelector(`#${cid}`) as HTMLCanvasElement | null;
    if (cvs) {
      if (ver) restoreCanvas(cvs, ver);
      else {
        const ctx = cvs.getContext('2d')!;
        ctx.clearRect(0, 0, cvs.width, cvs.height);
      }
      if (s.drawActive[fid] === ccStrip && ver) setupDrawing(cvs, fid, ai, ccStrip);
    }
    if (!s.drawActive[fid]) {
      const cw = (div.querySelector('.ver-canvas-area') || div.querySelector('.canvas-wrap')) as HTMLElement | null;
      if (cw) addCrossSwipe(cw, fid, 'main');
      const nw = div.querySelector('.canvas-wrap') as HTMLElement | null;
      if (nw) addNavArrows(nw, fid, 'main');
    }
    scheduleSyncHeights();
    // THE MAIN CARD SHOWING A VERSION SCROLLS ITS TABS TOO (18 Nov, Roman: "in the single
    // strip view of shot or of talent … it shows the version you just took, but it
    // doesn't scroll the tab bar"). This way out of the function left before the step
    // at its end that brings the active tab into view.
    revealActiveVersionTab(div);
    return;
  }

  // ── NORMAL MODE ──
  const colorDots = drawToolbarHTML(fid, 'data-mfid', fid);
  let bodyHTML = '';
  const viewMode2 = s.showText[fid];
  if (viewMode2 === 'text') {
    bodyHTML = `<div class="canvas-wrap text-view" style="aspect-ratio:${f.cropW || 16}/${
      f.cropH || 9
    }"><textarea class="frame-text-edit" data-textfid="${fid}" placeholder="No text — click to add">${f.textContent || ''}</textarea></div>`;
  } else {
    bodyHTML = `<div class="canvas-wrap${
      s.drawActive[fid] === 'main' ? ' draw-active' : ''
    }" style="aspect-ratio:${f.cropW || 16}/${f.cropH || 9}">${
      (f.drawMode || !f.src)
        ? `<canvas id="${mcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas>`
        : `<img src="${f.src}" decoding="sync" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;">`
    }${f.pictureDeleted && !f.src ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>` : ''}${talentHintHTML(f)}${setupTagHTML(fid)}</div>`;
  }
  const btnLabel2 =
    viewMode2 === 'text'
      ? 'Pic/<span class="ptt-bold">Txt</span>'
      : '<span class="ptt-bold">Pic</span>/Txt';
  div.innerHTML = `
    <div class="frame-num"><span class="frame-label-tag" data-editlabel="${fid}">${f.label || '#'}</span><button class="vtab pictxt-btn${
    viewMode2 ? ' active' : ''
  }" data-mact="pictxt" data-mfid="${fid}">${btnLabel2}</button><div class="reorder-group${
    s.reorderFid === fid ? ' active' : ''
  }${s.verReorderFid !== null ? ' locked' : ''}"><button class="vtab-add" data-mact="moveup" data-mfid="${fid}" title="Move up">▲</button>${
    s.reorderFid === fid
      ? `<span class="reorder-label" data-mact="reorderdone" data-mfid="${fid}">DONE</span>`
      : `<span class="reorder-label" data-mact="reorderstart" data-mfid="${fid}">re-order</span>`
  }<button class="vtab-add" data-mact="movedown" data-mfid="${fid}" title="Move down">▼</button></div></div>
    <div class="version-body">${bodyHTML}</div>
    ${s.drawActive[fid] === 'main' ? `<div class="color-row">${colorDots}</div>` : ''}
    <div class="version-actions">
      <button class="act-btn" data-mact="new" data-mfid="${fid}">New</button>
      <button class="act-btn" data-mact="upload" data-mfid="${fid}">Load</button>
      ${(() => {
        const drawBtn = `<button class="act-btn${s.drawActive[fid] === 'main' ? ' active' : ''}" data-mact="draw" data-mfid="${fid}">DRAW</button>`;
        const camBtn = `<button class="act-btn" data-mact="camera" data-mfid="${fid}">◎ CAM</button>`;
        // TALENTS cards lead with the camera, so: New, Load, CAM, DRAW, ...
        return s.projectType === 'fitting' ? camBtn + drawBtn : drawBtn + camBtn;
      })()}
      <button class="act-btn" data-mact="write" data-mfid="${fid}">WRITE</button>
      <button class="act-btn" data-mact="copy" data-mfid="${fid}">Copy</button>
      <button class="act-btn" data-mact="paste" data-mfid="${fid}">Paste</button>
      <button class="act-btn" data-mact="delete" data-mfid="${fid}">HIDE</button>
      <button class="act-btn${s.prevFrameState[fid] && s.prevFrameState[fid]!.origin === 'main' ? '' : ' disabled'}" data-mact="undo" data-mfid="${fid}"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 19v-2h7.1c1.15 0 2.13-.4 2.93-1.2.8-.8 1.2-1.78 1.2-2.93s-.4-2.13-1.2-2.93c-.8-.8-1.78-1.2-2.93-1.2H7.83l2.59 2.59L9 12.74 4 7.74l5-5 1.41 1.41L7.83 6.74H14.1c1.71 0 3.16.6 4.36 1.8s1.8 2.65 1.8 4.36-.6 3.16-1.8 4.36-2.65 1.8-4.36 1.8H7Z"/></svg></button>
    </div>`;
  restoreWrapSizing(div, _wrapSizing);

  div.querySelectorAll('.color-dot[data-mfid]').forEach((d) =>
    d.addEventListener('click', () => {
      const c = (d as HTMLElement).dataset.color!;
      s.drawColor[fid] = c;
      useStore.setState({ penColor: c });   // one pen (#336)
      s.drawEraser[fid] = false;
      renderMainFrame(div, fid);
    })
  );
  div.querySelectorAll('.thick-btn[data-mfid]').forEach((d) =>
    d.addEventListener('click', () => {
      s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
      s.drawEraser[fid] = false;
      renderMainFrame(div, fid);
    })
  );
  div.querySelectorAll('.eraser-btn[data-mfid]').forEach((d) =>
    d.addEventListener('click', () => {
      s.drawEraser[fid] = !s.drawEraser[fid];
      renderMainFrame(div, fid);
    })
  );
  div.querySelectorAll('[data-mact]').forEach((b) =>
    b.addEventListener('click', () => {
      const fn = (window as any).__fh_handleMainAction;
      if (fn) fn((b as HTMLElement).dataset.mact!, fid, div);
    })
  );
  div.querySelectorAll('[data-editlabel]').forEach((el) =>
    el.addEventListener('click', async () => {
      // Re-read the frame from current state — the closure's `f` may be stale
      // after a sync pull replaced the frames array.
      const currentF = state().frames.find((fr) => fr.id === fid);
      if (!currentF) return;
      const result = await showLabelEdit(currentF.label);
      if (result === null) return;
      // Through the store, by id — never onto `currentF`: a sync answer that
      // lands while the box is open replaces every card object, and the name
      // would go onto the discarded one (#396; Roman, 29 Oct: a talent in a
      // fitting had to be renamed twice).
      renameFrame(fid, result);
      bumpRenderTick();
      renderAll();
    })
  );
  if (f.drawMode) {
    const cvs = div.querySelector(`#${mcid}`) as HTMLCanvasElement | null;
    if (cvs) {
      restoreMainCanvas(cvs, f);
      if (s.drawActive[fid] === 'main') setupMainDrawing(cvs, fid);
    }
  }
  if (!s.drawActive[fid]) {
    const cw = (div.querySelector('.canvas-wrap') || div.querySelector('.version-body')) as HTMLElement | null;
    if (cw) addCrossSwipe(cw, fid, 'main');
    const nw = div.querySelector('.canvas-wrap') as HTMLElement | null;
    if (nw) addNavArrows(nw, fid, 'main');
  }
  scheduleSyncHeights();
  revealActiveVersionTab(div);
}

export function renderVersionFrame(div: HTMLElement, fid: number, strip: StripType = 'ver'): void {
  const _wrapSizing = grabWrapSizing(div);
  const s = state();
  const _f = s.frames.find((fr) => fr.id === fid);
  div.classList.toggle('orphaned', !!(_f && _f.orphaned));
  if (strip !== 'ver') ensureStripVersions(fid, strip);
  let tabs = getStripVersions(fid, strip);
  // Guard: if the ver strip has no versions yet (e.g. just loaded from cloud
  // before image fetch), create a placeholder so we don't crash.
  if (tabs.length === 0) {
    ensureStripVersions(fid, strip);
    tabs = getStripVersions(fid, strip);
  }
  const ai = getStripActiveTab(fid, strip),
    ver = tabs[ai],
    cid = `cvs_${strip}_${fid}_${ai}`;
  const tabPrefix = stripTabPrefix(strip);
  const f = s.frames.find((fr) => fr.id === fid);

  // Only show as hidden in ALL mode — inside a group, frames are always visible
  if (f && f.hidden && s.activeGroupId === null) {
    div.style.background = 'rgba(51,51,51,0.4)';
    div.style.borderColor = 'rgba(255,255,255,0.12)';
    const tabsHTML = tabs
      .map(
        (t: any, i: number) =>
          `<span class="vtab${i === ai ? ' active' : ''}" style="pointer-events:none;opacity:0.4;">${t.label}</span>`
      )
      .join('');
    div.innerHTML = `
      <div class="frame-num ver-frame-num">
        ${f.label ? `<span class="frame-label-tag">${f.label}</span>` : '<span style="color:var(--text-faint);font-style:italic;">hidden</span>'}
        <div class="version-tabs" style="pointer-events:none;">${tabsHTML}</div>
        <button class="btn" data-unhide="${fid}" style="margin-left:auto;font-size:10px;padding:2px 10px;">Un-Hide</button>
      </div>`;
    restoreWrapSizing(div, _wrapSizing);
    div.querySelector(`[data-unhide="${fid}"]`)!.addEventListener('click', () => {
      // Look up frame from CURRENT state — the closure's `f` may be stale
      // if a sync cycle replaced frame objects via useStore.setState.
      const currentF = state().frames.find((fr) => fr.id === fid);
      if (currentF) currentF.hidden = false;
      bumpRenderTick(); // Ensure Zustand subscriber fires → IDB save + dirty flag
      div.style.background = '';
      div.style.borderColor = '';
      updateFrameBadge();
      renderAll();
      void flushSyncNow(); // FRM-5: un-hide frame (version strip)
    });
    scheduleSyncHeights();
    return;
  }
  div.style.background = '';
  div.style.borderColor = '';
  div.style.opacity = '';
  // Red outline when frame re-order is active
  if (s.reorderFid === fid) {
    div.style.borderColor = '#d52632';
  }
  const _verHidden = ver && ver.hidden;
  const isMainInline = strip === 'ver' && (s.crossCompare[fid] ?? -1) >= 0 && s.currentViewMode === 'ver';

  if (isMainInline && f) {
    const mcid = `vmcvs_${fid}`;
    const colorDotsM = drawToolbarHTML(fid, 'data-mfid', fid);
    let bodyHTML = '';
    const viewMode3 = s.showText[fid];
    if (viewMode3 === 'text') {
      bodyHTML = `<div class="canvas-wrap text-view" style="aspect-ratio:${f.cropW || 16}/${
        f.cropH || 9
      }"><textarea class="frame-text-edit" data-textfid="${fid}" placeholder="No text — click to add">${f.textContent || ''}</textarea></div>`;
    } else {
      bodyHTML = `<div class="canvas-wrap${
        s.drawActive[fid] === 'main' ? ' draw-active' : ''
      }" style="aspect-ratio:${f.cropW || 16}/${
        f.cropH || 9
      };border:2px solid var(--accent);border-radius:var(--radius-sm);">${
        f.drawMode
          ? `<canvas id="${mcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas>`
          : `<img src="${f.src}" decoding="sync" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;">`
      }${setupTagHTML(fid)}</div>`;
    }
    const btnLabel3 =
      viewMode3 === 'text'
        ? 'Pic/<span class="ptt-bold">Txt</span>'
        : '<span class="ptt-bold">Pic</span>/Txt';
    div.innerHTML = `
      <div class="frame-num"><span class="frame-label-tag" data-editlabel="${fid}">${f.label || '#'}</span><button class="vtab pictxt-btn${
      viewMode3 ? ' active' : ''
    }" data-mact="pictxt" data-mfid="${fid}">${btnLabel3}</button><div class="reorder-group${
      s.reorderFid === fid ? ' active' : ''
    }${s.verReorderFid !== null ? ' locked' : ''}"><button class="vtab-add" data-mact="moveup" data-mfid="${fid}" title="Move up">▲</button>${
      s.reorderFid === fid
        ? `<span class="reorder-label" data-mact="reorderdone" data-mfid="${fid}">DONE</span>`
        : `<span class="reorder-label" data-mact="reorderstart" data-mfid="${fid}">re-order</span>`
    }<button class="vtab-add" data-mact="movedown" data-mfid="${fid}" title="Move down">▼</button></div></div>
      <div class="version-body">${bodyHTML}</div>
      ${s.drawActive[fid] === 'main' ? `<div class="color-row">${colorDotsM}</div>` : ''}
      <div class="version-actions">
        <button class="act-btn" data-mact="new" data-mfid="${fid}">New</button>
        <button class="act-btn" data-mact="upload" data-mfid="${fid}">Load</button>
        <button class="act-btn${s.drawActive[fid] === 'main' ? ' active' : ''}" data-mact="draw" data-mfid="${fid}">DRAW</button>
        <button class="act-btn" data-mact="camera" data-mfid="${fid}">◎ CAM</button>
        <button class="act-btn" data-mact="write" data-mfid="${fid}">WRITE</button>
        <button class="act-btn" data-mact="copy" data-mfid="${fid}">Copy</button>
        <button class="act-btn" data-mact="paste" data-mfid="${fid}">Paste</button>
        <button class="act-btn" data-mact="delete" data-mfid="${fid}">HIDE</button>
        <button class="act-btn${s.prevFrameState[fid] && s.prevFrameState[fid]!.origin === 'main' ? '' : ' disabled'}" data-mact="undo" data-mfid="${fid}"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 19v-2h7.1c1.15 0 2.13-.4 2.93-1.2.8-.8 1.2-1.78 1.2-2.93s-.4-2.13-1.2-2.93c-.8-.8-1.78-1.2-2.93-1.2H7.83l2.59 2.59L9 12.74 4 7.74l5-5 1.41 1.41L7.83 6.74H14.1c1.71 0 3.16.6 4.36 1.8s1.8 2.65 1.8 4.36-.6 3.16-1.8 4.36-2.65 1.8-4.36 1.8H7Z"/></svg></button>
      </div>`;
    restoreWrapSizing(div, _wrapSizing);
    div.querySelectorAll('.color-dot[data-mfid]').forEach((d) =>
      d.addEventListener('click', () => {
        const c = (d as HTMLElement).dataset.color!;
        s.drawColor[fid] = c;
        useStore.setState({ penColor: c });   // one pen (#336)
        s.drawEraser[fid] = false;
        renderVersionFrame(div, fid);
        const md = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
        if (md) renderMainFrame(md, fid);
      })
    );
    div.querySelectorAll('.thick-btn[data-mfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
        s.drawEraser[fid] = false;
        renderVersionFrame(div, fid);
      })
    );
    div.querySelectorAll('.eraser-btn[data-mfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawEraser[fid] = !s.drawEraser[fid];
        renderVersionFrame(div, fid);
      })
    );
    div.querySelectorAll('[data-mact]').forEach((b) =>
      b.addEventListener('click', () => {
        const mainDiv = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
        const fn = (window as any).__fh_handleMainAction;
        if (fn) fn((b as HTMLElement).dataset.mact!, fid, mainDiv || div);
        const verDiv = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (verDiv) renderVersionFrame(verDiv, fid);
      })
    );
    div.querySelectorAll('[data-editlabel]').forEach((el) =>
      el.addEventListener('click', async () => {
        const currentF = state().frames.find((fr) => fr.id === fid);
        if (!currentF) return;
        const result = await showLabelEdit(currentF.label);
        if (result === null) return;
        renameFrame(fid, result);   // through the store, not onto a stale object (#396)
        bumpRenderTick();
        renderAll();
      })
    );
    if (f.drawMode) {
      const cvs = div.querySelector(`#${mcid}`) as HTMLCanvasElement | null;
      if (cvs) {
        restoreMainCanvas(cvs, f);
        if (s.drawActive[fid] === 'main') setupMainDrawing(cvs, fid);
      }
    }
    if (!s.drawActive[fid]) {
      const cw = (div.querySelector('.canvas-wrap') || div.querySelector('.version-body')) as HTMLElement | null;
      if (cw) addCrossSwipe(cw, fid, 'ver');
      const nw = div.querySelector('.canvas-wrap') as HTMLElement | null;
      if (nw) addNavArrows(nw, fid, 'ver');
    }
    scheduleSyncHeights();
    return;
  }

  const isVReorder = s.verReorderFid === fid && s.verReorderStrip === strip;
  const vVisIndices = windowedTabIndices(tabs, ai, s.portraitMode);
  const tabsHTML =
    vVisIndices
      .map(
        (i: number) => {
          const t = tabs[i];
          return `<button class="vtab ${
            i === ai
              ? 'active' + (isVReorder ? ' reorder-highlight' : '') + (s.swipeHighlightFid === fid ? ' swipe-highlight' : '')
              : ''
          }" data-fid="${fid}" data-idx="${i}" data-tabstrip="${strip}"${
            (i === ai && s.verSlideDir ? ` style="--slide-dir:${s.verSlideDir}"` : '') +
            (!s.verSlideDir && t.hidden ? ` style="opacity:0.3"` : '')
          }>${t.label}</button>`;
        }
      )
      .join('') + `<button class="vtab-add" data-vadd="${fid}">+</button>`;
  const reorderHTML =
    tabs.length > 1
      ? `<div class="reorder-group${isVReorder ? ' active' : ''}${
          s.reorderFid !== null ? ' locked' : ''
        }"><button class="vtab-add" data-vmove="left" data-fid="${fid}"${moveArrowOff(tabs, ai, 'left')} title="Move left">◀</button>${
          isVReorder
            ? `<span class="reorder-label" data-vreorderdone="${fid}">DONE</span>`
            : `<span class="reorder-label" data-vreorderstart="${fid}">move</span>`
        }<button class="vtab-add" data-vmove="right" data-fid="${fid}"${moveArrowOff(tabs, ai, 'right')} title="Move right">▶</button></div>`
      : '';
  const colorDots = drawToolbarHTML(fid, 'data-fid', fid);
  const canvasBorder = isVReorder
    ? 'border:2px solid #d52632;border-radius:var(--radius-sm);'
    : (getStripCrossCompare(fid, strip) ?? -1) >= 0 && s.currentViewMode === 'ver'
    ? 'border:2px solid var(--accent);border-radius:var(--radius-sm);'
    : '';
  div.innerHTML = `
    <div class="frame-num ver-frame-num">${
      f && f.label ? `<span class="frame-label-tag ver-label-combo" data-editverlabel="${fid}">${(_phonePortraitProject() || state().projectType === 'fitting') ? '' : f.label + '&thinsp;'}${getFrameStripLabel(f, strip)}</span>` : '<span></span>'
    }<div class="version-tabs${
    s.reorderFid === fid ? ' locked-dim' : s.verReorderFid === fid && s.verReorderStrip === strip ? ' locked' : ''
  }">${tabsHTML}</div>${
      _verHidden ? `<button class="btn" data-vunhide="${fid}" style="margin-left:auto;font-size:10px;padding:2px 10px;">Un-Hide</button>` : reorderHTML
    }</div>
    <div style="${_verHidden ? 'opacity:0.3;' : ''}">
      <div class="ver-canvas-area"><div class="canvas-wrap${
        !_verHidden && s.drawActive[fid] === strip ? ' draw-active' : ''
      }" data-fid="${fid}" style="aspect-ratio:${f?.cropW || 16}/${f?.cropH || 9};${canvasBorder}"><canvas id="${cid}" width="${
    f?.cropW || 960
  }" height="${f?.cropH || 540}"${_verHidden ? ' style="pointer-events:none;"' : ''}></canvas>${
      !_verHidden && ver && ver.pictureDeleted && !ver.bgImage ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>` : !_verHidden && ver && ver.type === 'empty' && (getStripCrossCompare(fid, strip) ?? -1) < 0 ? `<div class="canvas-hint"><span>${canvasHintFor(strip)}</span></div>` : ''
    }${!_verHidden ? starHTML(fid, ai, strip) : ''}${!_verHidden ? stripTagHTML(fid, ai, strip) : ''}</div></div>
      ${
        !_verHidden && s.drawActive[fid] === strip
          ? `<div class="color-row">${colorDots}</div>`
          : !_verHidden && s.drawActive[fid]
          ? `<div class="color-row" style="visibility:hidden">${colorDots}</div>`
          : ''
      }
      <div class="version-actions"${_verHidden ? ' style="pointer-events:none;opacity:0.3;"' : ''}>
        ${newShotButtonHTML(fid)}
        <button class="act-btn${_verHidden ? ' disabled' : ''}" ${_verHidden ? '' : 'data-action="upload" data-fid="' + fid + '"'}>Load</button>
        <button class="act-btn${_verHidden ? ' disabled' : !_verHidden && s.drawActive[fid] === strip ? ' active' : ''}" ${_verHidden ? '' : 'data-action="draw" data-fid="' + fid + '"'}>DRAW</button>
        <button class="act-btn${_verHidden ? ' disabled' : ''}" ${_verHidden ? '' : 'data-action="camera" data-fid="' + fid + '"'}>◎ CAM</button>
        <button class="act-btn${_verHidden ? ' disabled' : ''}" ${_verHidden ? '' : 'data-action="text" data-fid="' + fid + '"'}>WRITE</button>
        <button class="act-btn${_verHidden ? ' disabled' : ''}" ${_verHidden ? '' : 'data-action="copy" data-fid="' + fid + '"'}>Copy</button>
        <button class="act-btn${_verHidden ? ' disabled' : ''}" ${_verHidden ? '' : 'data-action="paste" data-fid="' + fid + '"'}>Paste</button>
        <button class="act-btn${_verHidden ? ' disabled' : ''}" ${_verHidden ? '' : 'data-action="clear" data-fid="' + fid + '"'}>HIDE</button>
        <button class="act-btn${_verHidden ? ' disabled' : getStripPrevFrameState(fid, strip) && getStripPrevFrameState(fid, strip)!.origin === strip ? '' : ' disabled'}" ${_verHidden ? '' : 'data-action="undo" data-fid="' + fid + '"'}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 19v-2h7.1c1.15 0 2.13-.4 2.93-1.2.8-.8 1.2-1.78 1.2-2.93s-.4-2.13-1.2-2.93c-.8-.8-1.78-1.2-2.93-1.2H7.83l2.59 2.59L9 12.74 4 7.74l5-5 1.41 1.41L7.83 6.74H14.1c1.71 0 3.16.6 4.36 1.8s1.8 2.65 1.8 4.36-.6 3.16-1.8 4.36-2.65 1.8-4.36 1.8H7Z"/></svg></button>
      </div>
    </div>`;
  restoreWrapSizing(div, _wrapSizing);
  wireNewShotButton(div, fid);
  div.querySelectorAll('.vtab[data-fid]').forEach((t) =>
    t.addEventListener('click', () => {
      if (s.reorderFid === fid || s.verReorderFid === fid) return;
      useStore.setState({ swipeHighlightFid: null });
      clearAllDrawActive();
      setStripActiveTab(fid, strip, parseInt((t as HTMLElement).dataset.idx!));
      renderVersionFrame(div, fid, strip);
    })
  );
  div.querySelector('[data-vadd]')!.addEventListener('click', () => {
    if (s.reorderFid === fid || s.verReorderFid === fid) return;
    useStore.setState({ swipeHighlightFid: null });
    clearAllDrawActive();
    const n = getStripVersions(fid, strip).length + 1;
    addNewStripVersion(fid, strip, { id: n, label: `${tabPrefix}${n}`, type: 'empty', strokes: [], bgImage: null });
    renderVersionFrame(div, fid, strip);
    void flushSyncNow(); // VER-2: add new version (+)
  });
  const vUnhideBtn = div.querySelector(`[data-vunhide="${fid}"]`) as HTMLElement | null;
  if (vUnhideBtn)
    vUnhideBtn.addEventListener('click', () => {
      unhideVersion(ver, fid);
      renderVersionFrame(div, fid, strip);
      if (s.currentViewMode === 'grid3x2') {
        const cw = document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
        const fn = (window as any).__fh_renderGrid3x2Card;
        if (cw && fn) fn(cw, fid);
      } else if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4') {
        const row = document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`) as HTMLElement | null;
        if (row) {
          if (s.currentViewMode === 'grid4') { const fn = (window as any).__fh_renderGrid4Row; if (fn) fn(row, fid); }
          else { const fn = (window as any).__fh_renderOverviewRow; if (fn) fn(row, fid); }
        }
      }
    });
  div.querySelectorAll('[data-editverlabel]').forEach((el) =>
    el.addEventListener('click', async () => {
      if (!f) return;
      const result = await showVerLabelEdit(f.label, getFrameStripLabel(f, strip));
      if (result === null) return;
      setFrameStripLabel(f, strip, result);
      // Re-render ALL version cards in this strip (label is global)
      document.querySelectorAll(`.frame-card[data-strip="${strip}"]`).forEach((el) => {
        const vfid = (el as HTMLElement).dataset.vfid;
        if (vfid) renderVersionFrame(el as HTMLElement, +vfid, strip);
      });
      void flushSyncNow(); // VER-16: rename strip label → OK
    })
  );
  const startBtn = div.querySelector('[data-vreorderstart]') as HTMLElement | null;
  if (startBtn)
    startBtn.addEventListener('click', () => {
      for (const k in s.drawActive) s.drawActive[+k] = null;
      useStore.setState({ reorderFid: null, swipeHighlightFid: null });
      document.querySelectorAll('.frame-card.reorder-active').forEach((c) => c.classList.remove('reorder-active'));
      useStore.setState({ verReorderFid: fid, verReorderStrip: strip });
      renderVersionFrame(div, fid, strip);
      document.querySelectorAll('.frame-card[data-mfid]').forEach((c) =>
        renderMainFrame(c as HTMLElement, parseInt((c as HTMLElement).dataset.mfid!))
      );
    });
  const doneBtn = div.querySelector('[data-vreorderdone]') as HTMLElement | null;
  if (doneBtn)
    doneBtn.addEventListener('click', () => {
      useStore.setState({ verReorderFid: null, verReorderStrip: null });
      renderVersionFrame(div, fid, strip);
      document.querySelectorAll('.frame-card[data-mfid]').forEach((c) =>
        renderMainFrame(c as HTMLElement, parseInt((c as HTMLElement).dataset.mfid!))
      );
      void flushSyncNow(); // VER-19: exit version reorder → DONE
    });
  div.querySelectorAll('[data-vmove]').forEach((b) =>
    b.addEventListener('click', () => {
      for (const k in s.drawActive) s.drawActive[+k] = null;
      useStore.setState({ reorderFid: null, swipeHighlightFid: null });
      document.querySelectorAll('.frame-card.reorder-active').forEach((c) => c.classList.remove('reorder-active'));
      const dir = (b as HTMLElement).dataset.vmove!;
      const tabs2 = getStripVersions(fid, strip);
      const ai2 = getStripActiveTab(fid, strip);
      if (!canMoveVersion(tabs2, ai2, dir)) return;   // stars decide the group (10 Nov)
      if (dir === 'left' && ai2 > 0) {
        [tabs2[ai2 - 1], tabs2[ai2]] = [tabs2[ai2], tabs2[ai2 - 1]];
        setStripActiveTab(fid, strip, ai2 - 1);
      } else if (dir === 'right' && ai2 < tabs2.length - 1) {
        [tabs2[ai2], tabs2[ai2 + 1]] = [tabs2[ai2 + 1], tabs2[ai2]];
        setStripActiveTab(fid, strip, ai2 + 1);
      }
      relabelStripVersions(fid, strip);
      useStore.setState({ verReorderFid: fid, verReorderStrip: strip, verSlideDir: dir === 'left' ? '20px' : '-20px' });
      renderVersionFrame(div, fid, strip);
      useStore.setState({ verSlideDir: null });
      document.querySelectorAll('.frame-card[data-mfid]').forEach((c) =>
        renderMainFrame(c as HTMLElement, parseInt((c as HTMLElement).dataset.mfid!))
      );
    })
  );
  div.querySelectorAll('.color-dot').forEach((d) =>
    d.addEventListener('click', () => {
      const c = (d as HTMLElement).dataset.color!;
      s.drawColor[fid] = c;
      useStore.setState({ penColor: c });   // one pen (#336)
      s.drawEraser[fid] = false;
      renderVersionFrame(div, fid, strip);
    })
  );
  div.querySelectorAll('.thick-btn').forEach((d) =>
    d.addEventListener('click', () => {
      s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
      s.drawEraser[fid] = false;
      renderVersionFrame(div, fid, strip);
    })
  );
  div.querySelectorAll('.eraser-btn').forEach((d) =>
    d.addEventListener('click', () => {
      s.drawEraser[fid] = !s.drawEraser[fid];
      renderVersionFrame(div, fid, strip);
    })
  );
  div.querySelectorAll('.act-btn').forEach((b) =>
    b.addEventListener('click', () => {
      const fn = (window as any).__fh_handleAction;
      if (fn) fn((b as HTMLElement).dataset.action!, fid, div, false, strip);
    })
  );
  const cvs = div.querySelector(`#${cid}`) as HTMLCanvasElement | null;
  if (cvs) {
    if ((getStripCrossCompare(fid, strip) ?? -1) >= 0 && s.currentViewMode === 'ver') {
      restoreMainCanvas(cvs, f!);
    } else if (ver) {
      restoreCanvas(cvs, ver);
      if (ver.type !== 'empty' && s.drawActive[fid] === strip) setupDrawing(cvs, fid, ai, strip);
    }
  }
  const swipeEl = (div.querySelector('.ver-canvas-area') || div.querySelector('.canvas-wrap[data-fid]')) as HTMLElement | null;
  if (swipeEl && !s.drawActive[fid]) {
    let sx = 0,
      sy = 0;
    swipeEl.addEventListener(
      'touchstart',
      (e) => {
        sx = e.touches[0].clientX;
        sy = e.touches[0].clientY;
      },
      { passive: true }
    );
    swipeEl.addEventListener(
      'touchend',
      (e) => {
        const dx = e.changedTouches[0].clientX - sx;
        const dy = e.changedTouches[0].clientY - sy;
        if (Math.abs(dx) < 40 || Math.abs(dy) > Math.abs(dx)) return;
        if (s.reorderFid !== null) return;
        const tabs2 = getStripVersions(fid, strip),
          ai2 = getStripActiveTab(fid, strip);
        if (s.verReorderFid === fid && s.verReorderStrip === strip) {
          if (dx < 0 && ai2 > 0) {
            [tabs2[ai2 - 1], tabs2[ai2]] = [tabs2[ai2], tabs2[ai2 - 1]];
            setStripActiveTab(fid, strip, ai2 - 1);
            relabelStripVersions(fid, strip);
            useStore.setState({ verSlideDir: '-20px' });
            renderVersionFrame(div, fid, strip);
            useStore.setState({ verSlideDir: null });
          } else if (dx > 0 && ai2 < tabs2.length - 1) {
            [tabs2[ai2], tabs2[ai2 + 1]] = [tabs2[ai2 + 1], tabs2[ai2]];
            setStripActiveTab(fid, strip, ai2 + 1);
            relabelStripVersions(fid, strip);
            useStore.setState({ verSlideDir: '20px' });
            renderVersionFrame(div, fid, strip);
            useStore.setState({ verSlideDir: null });
          }
          return;
        }
        if (dx < 0 && ai2 < tabs2.length - 1) {
          clearReorder();
          clearAllDrawActive();
          setStripActiveTab(fid, strip, ai2 + 1);
          useStore.setState({ verSlideDir: '20px', swipeHighlightFid: fid });
          renderVersionFrame(div, fid, strip);
          useStore.setState({ verSlideDir: null });
        } else if (dx > 0 && ai2 > 0) {
          clearReorder();
          clearAllDrawActive();
          setStripActiveTab(fid, strip, ai2 - 1);
          useStore.setState({ verSlideDir: '-20px', swipeHighlightFid: fid });
          renderVersionFrame(div, fid, strip);
          useStore.setState({ verSlideDir: null });
        } else if (strip === 'ver' && dx > 0 && ai2 === 0 && s.currentViewMode === 'ver' && (s.crossCompare[fid] ?? -1) < 0) {
          s.crossCompare[fid] = 0;
          renderVersionFrame(div, fid, strip);
        } else if (strip === 'ver' && dx < 0 && (s.crossCompare[fid] ?? -1) >= 0 && s.currentViewMode === 'ver') {
          s.crossCompare[fid] = -1;
          renderVersionFrame(div, fid, strip);
        }
        // Keep the swiped card in view. Every other action path anchors after
        // re-rendering; the swipe was the one that did not.
        scrollFrameIntoView(fid, strip);
      },
      { passive: true }
    );
  }
  if (!s.drawActive[fid]) {
    const nw = div.querySelector('.canvas-wrap') as HTMLElement | null;
    if (nw) addNavArrows(nw, fid, strip);
  }
  scheduleSyncHeights();
  revealActiveVersionTab(div);
}
