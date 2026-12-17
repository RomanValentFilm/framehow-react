// Top-level wiring — installs all global event handlers, button click
// handlers, file inputs, and exposes cross-module render hooks via
// window.__fh_* (used to break circular import cycles between render,
import { applyCustomise, currentCustomiseValues } from './customise';
import { projectLimitReached, shotLimitReached } from './limits';
// overview, actions, and helpers).

import { state, useStore, isTouch, resetStoryboardState } from '../store/state';
import { renderAll, renderMainFrame, renderVersionFrame } from './render';
import { renderOverview, renderOverviewRow, renderGrid4, renderGrid4Row, renderGrid3x2, renderGrid3x2Card, recalcGrid3x2Margins, resetGrid3x2Zoom } from './overview';
import { handleAction, handleMainAction, insertPictureShotsAfter } from './actions';
import { setViewMode, autoPhoneMainView, wireScrollHandlers, scrollAnchorTo, captureFrameAnchor, restoreFrameAnchor, syncCardHeights, showBarsNow } from './view';
import {
  toggleStar,
  clearAllDrawActive,
  clearVerReorder,
  updateFrameBadge,
  autoNewVersionIfNeeded,
  autoNewStripVersionIfNeeded,
  getStripVersions,
  getStripActiveTab,
  setStripActiveTab,
  setStripCrossCompare,
  addNewStripVersion,
  stripScrollId,
  stripTabPrefix,
  setVersionStars,
  noteTextEdit,
} from './helpers';
import type { StripType } from '../store/state';
import { isDebugDevice, trace } from './syncTrace';
import { snapshotFrame } from './drawing';
import { drawFit } from './drawing';
import { setupDrawing } from './drawing';
import { showToast, showNewProjectModal, isNewProjectModalOpen, showOrphanChoice } from './modals';
import type { NewProjectChoice } from './modals';
import { handlePDF } from './pdf';
import { handleFolderImages, startFromScratch, startPortrait, startFitting } from './files';
import { installTestDoor } from './testHooks';
import { openExportModal, openPptxModal, runExport, runPptxExport, openImageExportModal, runImageExport, openPortraitExportModal, runPortraitExport, openPortraitImageExportModal, runPortraitImageExport, openFittingExportModal, runFittingExport, openFittingImageExportModal, runFittingImageExport, updateExportVisibility, buildVersionPicker, buildPptxVersionPicker, lockPageScroll, unlockPageScroll } from './exports';
import { wireCameraEvents, cameraBusy } from './camera';
import { loadPicturesIntoVersions } from './loadPictures';
// openFullscreen is now triggered by DRAW button (actions.ts), not the fs-btn
import { toggleGroupSidebar } from './groups';
import { toggleSetupMode, handleSetupFrameClick, handleSetupRemoveClick, handleStripTagClick, showSetupPillHint } from './setups';
import { toggleSortDropdown, closeSortMode } from './sortOrder';
import { startHeartbeat, fhTrack } from './tracking';
import {
  bootstrapAccountSystem,
  flowAccountOrSignIn,
  flowLoadProject,
  flowRestoreProject,
  flowSaveProject,
  isToasterShowing,
  showSaveToaster, resetSaveToaster, resetProjectSyncGuards, beginNewProject, nameItBeforeLeaving } from './accountFlow';
import { getActiveMs, onActivityTick, startActivityTracking } from './activity';
import { startAutosave, getCurrentProject, clearCurrentProject, flushSyncNow, markSaveOffered, subscribe as subscribeProject } from './currentProject';
import { subscribe as subscribeSession, isLoggedIn } from './session';

let initialized = false;

export function initFramehow(): void {
  if (initialized) return;
  initialized = true;

  // Cross-module render shims (avoid circular imports)
  (window as any).__fh_renderAll = renderAll;
  // The browser tests' one small door, only when ?fhtest=1 (#309).
  installTestDoor();
  (window as any).__fh_renderMainFrame = renderMainFrame;
  (window as any).__fh_renderVersionFrame = renderVersionFrame;
  (window as any).__fh_renderOverview = renderOverview;
  (window as any).__fh_renderOverviewRow = renderOverviewRow;
  (window as any).__fh_renderGrid4 = renderGrid4;
  (window as any).__fh_renderGrid4Row = renderGrid4Row;
  (window as any).__fh_renderGrid3x2 = renderGrid3x2;
  (window as any).__fh_renderGrid3x2Card = renderGrid3x2Card;
  (window as any).__fh_recalcGrid3x2Margins = recalcGrid3x2Margins;
  (window as any).__fh_resetGrid3x2Zoom = resetGrid3x2Zoom;
  (window as any).__fh_setViewMode = setViewMode;
  (window as any).__fh_handleMainAction = handleMainAction;
  (window as any).__fh_handleAction = handleAction;
  (window as any).__fh_clearAllDrawActive = clearAllDrawActive;
  (window as any).__fh_setupDrawing = setupDrawing;
  (window as any).__fh_scrollAnchorTo = scrollAnchorTo;
  (window as any).__fh_cameraBusy = cameraBusy;
  (window as any).__fh_flushSyncNow = flushSyncNow;

  // Drawing-suppress click cleanup (mouseup/touchend at document level)
  document.addEventListener('mouseup', () => {
    if (state().drawingInProgress) return;
    setTimeout(() => useStore.setState({ drawSuppressClick: false }), 0);
  });
  document.addEventListener('touchend', () => {
    if (state().drawingInProgress) return;
    setTimeout(() => useStore.setState({ drawSuppressClick: false }), 0);
  });

  // Orphaned frame click interceptor — capture phase blocks normal handlers
  document.addEventListener('click', (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const orphanedCard = target.closest('.frame-card.orphaned, .grid3x2-card-wrap.orphaned') as HTMLElement | null;
    if (!orphanedCard) return;
    // Don't intercept clicks on buttons inside the card (un-hide etc.)
    if (target.closest('button, .btn, .vtab, .act-btn')) return;
    e.stopPropagation();
    e.preventDefault();
    const fidStr = orphanedCard.dataset.mfid || orphanedCard.dataset.vfid || orphanedCard.dataset.g3fid;
    const fid = fidStr ? parseInt(fidStr) : 0;
    if (!fid) return;
    showOrphanChoice().then((choice) => {
      const s = state();
      const f = s.frames.find((fr) => fr.id === fid);
      if (!f) return;
      if (choice === 'keep') {
        f.orphaned = undefined;
        // Re-render the card
        const mainCard = document.querySelector(`.frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
        if (mainCard) { mainCard.classList.remove('orphaned'); renderMainFrame(mainCard, fid); }
        const verCard = document.querySelector(`.frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (verCard) { verCard.classList.remove('orphaned'); renderVersionFrame(verCard, fid); }
        const g3Card = document.querySelector(`.grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
        if (g3Card) { g3Card.classList.remove('orphaned'); renderGrid3x2Card(g3Card, fid); }
      } else if (choice === 'hide') {
        f.hidden = true;
        f.orphaned = undefined;
        renderAll();
      } else if (choice === 'delete') {
        s.frames = s.frames.filter((fr) => fr.id !== fid);
        delete s.versions[fid];
        delete s.activeTab[fid];
        delete s.drawColor[fid];
        delete s.drawWidth[fid];
        delete s.drawEraser[fid];
        delete s.frameNeeds[fid];
        updateFrameBadge();
        renderAll();
      }
    });
  }, true); // capture phase

  // Overview scroll click — collapse expanded version + close main draw on outside click
  document.getElementById('overviewScroll')!.addEventListener('click', (e: MouseEvent) => {
    const s = state();
    if (s.drawingInProgress || s.drawSuppressClick) return;
    if (!document.contains(e.target as Node)) return;
    const target = e.target as HTMLElement;
    const clickedMainCard = target.closest('.overview-main .frame-card') as HTMLElement | null;
    const clickedMainFid = clickedMainCard
      ? parseInt(clickedMainCard.dataset.mfid || clickedMainCard.dataset.omfid || '0')
      : null;
    const clickedVerCard = target.closest('.ov-ver-card .frame-card') as HTMLElement | null;
    const clickedVerFid = clickedVerCard ? parseInt(clickedVerCard.dataset.ovfid || '0') : null;
    const clickedVerIdx = clickedVerCard ? parseInt(clickedVerCard.dataset.ovi || '0') : null;
    const overviewScroll = document.getElementById('overviewScroll')!;
    for (const k in s.drawActive) {
      if (s.drawActive[+k] === 'main' && parseInt(k) !== clickedMainFid) {
        s.drawActive[+k] = null;
        s.drawEraser[+k] = false;
        if (clickedVerCard && clickedVerFid === parseInt(k)) {
          s.activeTab[clickedVerFid] = clickedVerIdx!;
          useStore.setState({ ovExpandedFid: clickedVerFid });
        }
        const mRow = overviewScroll.querySelector(`.overview-row[data-ofid="${k}"]`) as HTMLElement | null;
        if (mRow) renderOverviewRow(mRow, parseInt(k));
      }
    }
    if (s.ovExpandedFid === null) return;
    if (target.closest('.ov-ver-card')) return;
    // Collapse expanded
    const prevFid = s.ovExpandedFid;
    if (prevFid !== null) {
      if (s.drawActive[prevFid]) s.drawActive[prevFid] = null;
      s.drawEraser[prevFid] = false;
      useStore.setState({ ovExpandedFid: null });
      const oldRow = overviewScroll.querySelector(`.overview-row[data-ofid="${prevFid}"]`) as HTMLElement | null;
      if (oldRow) renderOverviewRow(oldRow, prevFid);
    }
  });

  // Live-save text edits + table edits
  // FRM-12/FRM-13: 5-second text inactivity timer — pushes text to server
  // before the heartbeat goes stale (10s), so the other device gets the latest.
  let _textFlushTimer: ReturnType<typeof setTimeout> | null = null;
  function _resetTextFlushTimer(): void {
    if (_textFlushTimer) clearTimeout(_textFlushTimer);
    _textFlushTimer = setTimeout(() => {
      _textFlushTimer = null;
      void flushSyncNow(); // FRM-12/FRM-13: 5s text inactivity → flush
    }, 5000);
  }
  document.addEventListener('input', (e: Event) => {
    const target = e.target as HTMLElement;
    if (target.matches('textarea.frame-text-edit[data-textfid]')) {
      const fid = parseInt(target.dataset.textfid!);
      const f = state().frames.find((fr) => fr.id === fid);
      if (f) {
        noteTextEdit(f, f.textContent !== (target as HTMLTextAreaElement).value);   // #516
        f.textContent = (target as HTMLTextAreaElement).value;
      }
      _resetTextFlushTimer();
    }
  });
  // FRM-12/FRM-13: blur = end of action → flush immediately
  document.addEventListener('focusout', (e: FocusEvent) => {
    const target = e.target as HTMLElement;
    if (target.matches('textarea.frame-text-edit[data-textfid]')) {
      if (_textFlushTimer) { clearTimeout(_textFlushTimer); _textFlushTimer = null; }
      void flushSyncNow(); // FRM-12/FRM-13: blur → end of text/table editing
    }
  });

  // Star button delegated handler
  document.addEventListener('click', (e: MouseEvent) => {
    const btn = (e.target as HTMLElement).closest('.star-btn') as HTMLElement | null;
    if (!btn) return;
    e.stopPropagation();
    const fid = +btn.dataset.starfid!,
      vi = +btn.dataset.starvi!;
    const starStrip = (btn.dataset.starstrip || 'ver') as StripType;
    const oldIdx = vi;
    // FITTING: three stacked stars — which one was pressed sets the rating.
    const lvlEl = (e.target as HTMLElement).closest('[data-starlevel]') as HTMLElement | null;
    if (lvlEl) setVersionStars(fid, vi, starStrip, +lvlEl.dataset.starlevel!);
    else toggleStar(fid, vi, starStrip);
    const newIdx = getStripActiveTab(fid, starStrip);
    // A fitting's CAST card shows the look with the most stars: a star given or
    // taken lets the card choose again (overview.ts, bestLookIdx).
    if (state().projectType === 'fitting' && starStrip === 'ver') delete state().crossCompare[fid];
    // A STAR IS ON ITS CARD AT ONCE (13 Nov, Roman's iPad: "they take a while till
    // they show … we want to have it instant"). A tap on a star drew every shot
    // of the project again — 880 ms for the 26 of WF 7 — before the star was to
    // be seen. A star only changes its own shot: that shot's cards are drawn,
    // nothing else. In a view where the shot has no card of its own (the lists),
    // everything is drawn as before.
    {
      let drawn = false;
      if (!state().sortEditingId) {
        document.querySelectorAll<HTMLElement>(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`).forEach((el) => { drawn = true; renderGrid3x2Card(el, fid); });
        // …AND ITS ROW IN THE VERSIONS VIEW (10 Dec, Roman in the App Store app: "I
        // cannot add stars in VERSIONS… the stars appeared then later"). His log: the
        // star was set and sent at every tap — and nothing was drawn. The shot's
        // cards of the strip views are in the page there too, only not shown; they
        // were drawn, that counted as "drawn", and the row he was looking at was
        // never touched. It showed when something else redrew the page.
        document.querySelectorAll<HTMLElement>(`#overviewScroll .overview-row[data-ofid="${fid}"]`).forEach((el) => {
          drawn = true;
          if (el.classList.contains('g4-row')) renderGrid4Row(el, fid); else renderOverviewRow(el, fid);
        });
        document.querySelectorAll<HTMLElement>(`.frame-card[data-mfid="${fid}"]`).forEach((el) => { drawn = true; renderMainFrame(el, fid); });
        document.querySelectorAll<HTMLElement>(`.frame-card[data-vfid="${fid}"]`).forEach((el) => {
          if (!el.dataset.strip) return;
          drawn = true;
          (renderVersionFrame as unknown as (el: HTMLElement, fid: number, strip: string) => void)(el, fid, el.dataset.strip);
        });
      }
      if (!drawn) renderAll();
      // …AND IT IS WRITTEN TO THIS DEVICE (13 Nov 19:50, found reading Roman's log).
      // The redraw of everything used to tell the store "something moved", and
      // that is what started the save on the device. Drawing one card says
      // nothing — a star set with no connection would have stayed in memory
      // only. Said here, plainly.
      else useStore.setState((prev) => ({ renderTick: prev.renderTick + 1 }));
    }
    if (oldIdx !== newIdx) {
      const dir = newIdx < oldIdx ? '-20px' : '20px';
      setTimeout(() => {
        const activeVtab =
          (document.querySelector(`.vtab.active[data-fid="${fid}"][data-tabstrip="${starStrip}"]`) as HTMLElement | null) ||
          (document.querySelector(`.vtab.active[data-idx="${newIdx}"][data-tabstrip="${starStrip}"]`) as HTMLElement | null);
        if (activeVtab) {
          activeVtab.style.setProperty('--slide-dir', dir);
          activeVtab.classList.add('reorder-highlight');
          activeVtab.addEventListener(
            'animationend',
            () => {
              activeVtab.classList.remove('reorder-highlight');
              activeVtab.style.removeProperty('--slide-dir');
            },
            { once: true }
          );
        }
      }, 50);
    }
  });


  // Setup frame assignment — delegated so it works regardless of render timing
  document.addEventListener('click', (e: MouseEvent) => {
    const btn = (e.target as HTMLElement).closest('[data-setup-fid]') as HTMLElement | null;
    if (!btn) return;
    e.stopPropagation();
    e.preventDefault();
    const fid = parseInt(btn.dataset.setupFid!, 10);
    handleSetupFrameClick(fid);
  });

  // Strip-tag pill — delegated so clicks work even when canvas has image content
  document.addEventListener('click', (e: MouseEvent) => {
    const btn = (e.target as HTMLElement).closest('[data-striptag-fid]') as HTMLElement | null;
    if (!btn) return;
    e.stopPropagation();
    e.preventDefault();
    const fid = parseInt(btn.dataset.striptagFid!, 10);
    const vi = parseInt(btn.dataset.striptagVi!, 10);
    const strip = btn.dataset.striptagStrip! as StripType;
    handleStripTagClick(fid, vi, strip);
  });

  // Setup pill hint — tap a setup pill on main frame in normal mode → show hint + pulse SETUPS btn
  document.addEventListener('click', (e: MouseEvent) => {
    const btn = (e.target as HTMLElement).closest('[data-setup-hint]') as HTMLElement | null;
    if (!btn) return;
    e.stopPropagation();
    e.preventDefault();
    showSetupPillHint();
  });

  // Setup pill remove — tap another setup's pill in edit mode → remove that setup from the frame
  document.addEventListener('click', (e: MouseEvent) => {
    const btn = (e.target as HTMLElement).closest('[data-setup-remove-fid]') as HTMLElement | null;
    if (!btn) return;
    e.stopPropagation();
    e.preventDefault();
    const fid = parseInt((btn as HTMLElement).dataset.setupRemoveFid!, 10);
    handleSetupRemoveClick(fid);
  });

  // Main Menu dropdown — flush-save on open (safety net before potential project switch)
  // Guard: on iOS/iPadOS, touch→click synthesis can let the document listener
  // fire in the same tick despite stopPropagation, instantly closing the menu.
  let _menuGuard = false;
  const menuBtn = document.getElementById('mainMenuBtn')!;
  menuBtn.style.touchAction = 'manipulation'; // remove 300ms double-tap delay
  // THE MENU SAYS WHAT HAPPENED TO A TAP (16 Nov, Roman's iPad: "when you click on
  // Menu, it didn't open — I had to click 3 times"; the log had not a word about
  // it). A finger on the button, and what became of it: opened, closed, locked —
  // or nothing, which then shows as a touch with no line after it.
  let _menuTouchedAt = 0;
  menuBtn.addEventListener('pointerdown', () => { _menuTouchedAt = performance.now(); void import('./syncTrace').then(({ trace }) => trace('menu: finger on the button')); }, { passive: true });
  // THE MENU OPENS WHEN THE FINGER LIFTS — IT DOES NOT WAIT FOR THE iPAD'S "CLICK"
  // (16 Nov, Roman's log 14:14:00: 'menu: finger on the button', then nothing —
  // and in that same second the white storage notice came on the screen; two
  // seconds later the next tap was taken in 63 ms). The iPad makes a click out
  // of a touch only afterwards, and drops it when something new appears on the
  // screen in between. The button no longer depends on that: finger up on the
  // button = the tap.
  menuBtn.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    const r = menuBtn.getBoundingClientRect();
    if (!t || t.clientX < r.left - 10 || t.clientX > r.right + 10 || t.clientY < r.top - 10 || t.clientY > r.bottom + 10) return;   // the finger left the button
    if (e.cancelable) e.preventDefault();          // (no second, made-up click after this one)
    menuBtn.click();
  }, { passive: false });
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    const after = _menuTouchedAt ? `${Math.round(performance.now() - _menuTouchedAt)} ms after the finger` : 'no finger seen';
    if (state().setupMode) { void import('./syncTrace').then(({ trace }) => trace(`menu: tap taken (${after}) — locked, SETUPS is open`)); return; } // locked while setup bar is open
    const menu = document.getElementById('mainMenu')!;
    menu.classList.toggle('open');
    { const now = menu.classList.contains('open'); void import('./syncTrace').then(({ trace }) => trace(`menu: tap taken (${after}) — ${now ? 'opened' : 'closed'}`)); }
    _menuGuard = true;
    setTimeout(() => { _menuGuard = false; }, 80);
    void flushSyncNow(); // non-blocking save — ensures current work is safe
  });
  // Prevent menu-item clicks from bubbling to the document close handler —
  // on iOS/iPadOS the bubble can race with the item handler and swallow taps.
  document.getElementById('mainMenu')!.addEventListener('click', (e) => {
    e.stopPropagation();
  });
  document.addEventListener('click', (e) => {
    if (_menuGuard) return;
    const m = document.getElementById('mainMenu')!;
    if (m.classList.contains('open')) void import('./syncTrace').then(({ trace }) => trace(`menu: closed by a tap elsewhere (${(e.target as HTMLElement)?.id || (e.target as HTMLElement)?.className?.toString().slice(0, 30) || (e.target as HTMLElement)?.tagName})`));
    m.classList.remove('open');
  });

  // ── Global: dismiss any active MOVE/reorder when clicking elsewhere ─
  document.addEventListener('click', (e: MouseEvent) => {
    if (state().verReorderFid === null) return;
    const t = e.target as HTMLElement;
    // Keep MOVE active only when clicking move arrows or the reorder label (MOVE/DONE)
    if (t.closest('.vtab-add, .reorder-label, [data-ovmove], [data-vmove], [data-cvmove]')) return;
    clearVerReorder();
  });

  // ── New Project modal handler ──────────────────────────────────────
  // Centralised handler: opens the New Project modal and acts on the
  // user's choice. The callback pattern (not Promise) preserves the
  // user-gesture chain so file-input .click() works on Safari / iOS.
  // Dispatch a new-project choice (shared by openNewProjectModal and Menu > New)
  function openNewProjectModal_dispatch(choice: NewProjectChoice): void {
    if (choice !== 'cancel') fhTrack('signpost_choice', { choice });
    switch (choice) {
      case 'pdf':
        clearAllDrawActive();
        // NOT ON THE PHONE (Roman, 4 Nov): the note comes BEFORE the file
        // picker, not after — no choosing a file for nothing.
        if (Math.min(window.innerWidth, window.innerHeight) <= 430) {
          void import('./modals').then(async ({ showImportantNote }) => {
            await showImportantNote('PDF IMAGE EXTRACTION\nAND IMPORT', 'is available only on a tablet or computer, because it needs a bigger screen.', { centred: true });
            // back to the NEW PROJECT menu (it has Open project too) — Roman, 4 Nov
            showNewProjectModal((again: NewProjectChoice) => {
              if (again !== 'cancel') openNewProjectModal_dispatch(again);
            });
          });
          break;
        }
        (document.getElementById('pdfInput') as HTMLInputElement).click();
        break;
      case 'images':
        clearAllDrawActive();
        (document.getElementById('folderImgInput') as HTMLInputElement).click();
        break;
      case 'scratch':
        startFromScratch();
        renderAll();
        autoPhoneMainView();
        break;
      case 'portrait':
        startPortrait();
        renderAll();
        autoPhoneMainView();
        break;
      case 'fitting':
        startFitting();
        renderAll();
        autoPhoneMainView();
        break;
      case 'open':
        trace('Open project: chosen on the start chooser');
        void flowLoadProject();
        break;
      case 'cancel':
      default:
        break;
    }
  }

  function openNewProjectModal(): void {
    showNewProjectModal((choice: NewProjectChoice) => {
      // 50 PROJECTS AN ACCOUNT (limits.ts, 23 Nov) — on the start chooser too.
      void (async () => {
        if (choice !== 'open' && choice !== 'cancel' && await projectLimitReached()) return;
        openNewProjectModal_dispatch(choice);
      })();
    });
  }

  // Let other modules (e.g. accountFlow) trigger the Signpost modal
  window.addEventListener('fh:open-signpost', () => openNewProjectModal());

  // Menu > New Project
  document.getElementById('menuNewProject')!.addEventListener('click', () => {
    document.getElementById('mainMenu')!.classList.remove('open');
    const cp = getCurrentProject();
    const hadFrames = state().frames.length > 0;

    // Helper: clear current work right before starting the new project.
    //
    // THE SAME PATH AS EVERY OTHER "NEW PROJECT" — AND WAITED FOR (#524).
    // This used to fire the outgoing push and reset the storyboard in the
    // same breath. Offline, the push failed a moment LATER, and its failure
    // handler filed "the unsent copy" of the OLD project from what the store
    // held by then: the new project's one empty frame, with the old project's
    // settings memory marking every group, order and setup as deleted. It
    // overwrote the good copy filed a minute before. Roman's Workflow edits
    // made on the iPad with no signal, 18 September 12:11–12:14, were lost
    // that way. beginNewProject waits for the push to come back first.
    const clearBeforeNew = async () => {
      if (!hadFrames) return;
      await nameItBeforeLeaving();      // (an unnamed project is asked for a name once, 13 Nov)
      await beginNewProject();
      renderAll();
      updateFrameBadge();
    };

    // (It used to ask here "Save your current work before starting a new
    // project?" and then for a name — two questions before the person had even
    // chosen. Now ONE, at the moment of really leaving: "Name this project?",
    // in clearBeforeNew above. 13 Nov.)
    void cp;

    // Show modal — clear only if user picks something (not cancel)
    showNewProjectModal((choice: NewProjectChoice) => {
      if (choice === 'cancel') return;
      // 50 PROJECTS AN ACCOUNT (limits.ts, 23 Nov): asked BEFORE the open project is left.
      void (async () => {
        if (choice !== 'open' && await projectLimitReached()) return;
        await clearBeforeNew();
        openNewProjectModal_dispatch(choice);
      })();
    });
  });
  document.getElementById('menuExport')!.addEventListener('click', () => {
    document.getElementById('mainMenu')!.classList.remove('open');
    if (!state().frames.length) {
      showToast('No frames to export');
      return;
    }
    if (state().portraitMode) {
      const title = document.querySelector('#portraitExportChooser .export-chooser-title');
      if (title) title.textContent = state().projectType === 'fitting' ? 'Export Fitting' : 'Export 9:16 Project';
      document.getElementById('portraitExportChooser')!.classList.remove('hidden');
    } else {
      document.getElementById('exportChooser')!.classList.remove('hidden');
      lockPageScroll();
    }
  });
  // Account-system menu entries (v1.6)
  document.getElementById('menuSaveProject')!.addEventListener('click', () => {
    document.getElementById('mainMenu')!.classList.remove('open');
    if (!state().frames.length) {
      showToast('Nothing to save yet — load or create some frames first.');
      return;
    }
    void flowSaveProject();
  });
  document.getElementById('menuLoadProject')!.addEventListener('click', () => {
    document.getElementById('mainMenu')!.classList.remove('open');
    trace('Open project: tapped in the menu');
    void flowLoadProject();
  });
  document.getElementById('menuAccount')!.addEventListener('click', () => {
    document.getElementById('mainMenu')!.classList.remove('open');
    void flowAccountOrSignIn();
  });

  // Restore Project
  document.getElementById('menuRestoreProject')!.addEventListener('click', () => {
    document.getElementById('mainMenu')!.classList.remove('open');
    void flowRestoreProject();
  });

  // Adjust PDF Import
  document.getElementById('menuAdjustPdf')!.addEventListener('click', () => {
    document.getElementById('mainMenu')!.classList.remove('open');
    import('./pdfAdjust').then(m => m.openPdfAdjust());
  });

  // Customise modal
  document.getElementById('menuCustomise')!.addEventListener('click', () => {
    document.getElementById('mainMenu')!.classList.remove('open');
    // Populate the six rows with the project's names now (#510).
    const v = currentCustomiseValues();
    const put = (id: string, val: string) => { (document.getElementById(id) as HTMLInputElement).value = val; };
    put('customMain', v.main);
    put('customStrip1', v.ver);   put('customFrameLabel1', v.verLabel);
    put('customStrip2', v.floor); put('customFrameLabel2', v.floorLabel);
    put('customStrip3', v.refs);  put('customFrameLabel3', v.refsLabel);
    put('customNeeds', v.needs);  put('customNeedsLabel', v.needsLabel);
    put('customNotes', v.notes);  put('customNotesLabel', v.notesLabel);
    document.getElementById('customiseModal')!.classList.remove('hidden');
  });
  // CAM SET UP (23 Oct, Roman): below Customise. Opens the Framehow camera
  // with the FH CAM / PHONE CAM panel already open — the one place the choice
  // can always be reached, since PHONE CAM shows no Framehow screen at all.
  document.getElementById('menuCamSetup')!.addEventListener('click', () => {
    document.getElementById('mainMenu')!.classList.remove('open');
    void import('./camera').then(({ openCameraSetup }) => openCameraSetup());
  });
  document.getElementById('customiseCancel')!.addEventListener('click', () => {
    document.getElementById('customiseModal')!.classList.add('hidden');
  });
  document.getElementById('customiseSave')!.addEventListener('click', () => {
    const get = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    applyCustomise({
      main: get('customMain'),
      ver: get('customStrip1'), floor: get('customStrip2'), refs: get('customStrip3'),
      needs: get('customNeeds'), notes: get('customNotes'),
      verLabel: get('customFrameLabel1'), floorLabel: get('customFrameLabel2'), refsLabel: get('customFrameLabel3'),
      needsLabel: get('customNeedsLabel'), notesLabel: get('customNotesLabel'),
    });
    document.getElementById('customiseModal')!.classList.add('hidden');
  });
  // Close customise on backdrop click
  document.getElementById('customiseModal')!.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).id === 'customiseModal') {
      document.getElementById('customiseModal')!.classList.add('hidden');
    }
  });

  // PDF input
  document.getElementById('pdfInput')!.addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;

    // A file kept in iCloud Drive but not downloaded to this iPad still appears
    // in the picker and can arrive empty or unreadable. handlePDF reads the
    // file before it touches the screen and says so in ONE box (23 Nov).
    await handlePDF(file);
    renderAll();
    autoPhoneMainView();
    (e.target as HTMLInputElement).value = '';
  });

  // Folder images input — handleFolderImages calls renderAll() itself when the
  // async FileReader chain completes, so no follow-up needed here.
  document.getElementById('folderImgInput')!.addEventListener('change', handleFolderImages);

  // Export chooser
  document.getElementById('exportFmtCancel')!.addEventListener('click', () => {
    document.getElementById('exportChooser')!.classList.add('hidden');
    unlockPageScroll();
  });
  document.getElementById('exportFmtPDF')!.addEventListener('click', () => {
    document.getElementById('exportChooser')!.classList.add('hidden');
    unlockPageScroll();
    openExportModal();
  });
  document.getElementById('exportFmtPPTX')!.addEventListener('click', () => {
    document.getElementById('exportChooser')!.classList.add('hidden');
    unlockPageScroll();
    openPptxModal();
  });
  document.getElementById('exportFmtImages')!.addEventListener('click', () => {
    document.getElementById('exportChooser')!.classList.add('hidden');
    unlockPageScroll();
    openImageExportModal();
  });

  // PDF export modal
  document.getElementById('exportCancel')!.addEventListener('click', () => {
    document.getElementById('exportModal')!.classList.add('hidden');
    unlockPageScroll();
  });
  document.querySelectorAll('input[name="exportLayout"]').forEach((r) =>
    r.addEventListener('change', () => {
      const layout = (document.querySelector('input[name="exportLayout"]:checked') as HTMLInputElement).value;
      updateExportVisibility(layout, 'export');
      if (layout === 'overview') buildVersionPicker();
    })
  );
  // Rebuild version picker when overview strip selection changes
  document.getElementById('exportOverviewStripPicker')?.addEventListener('change', () => buildVersionPicker());
  document.getElementById('exportGo')!.addEventListener('click', runExport);

  // PPTX export modal
  document.getElementById('pptxCancel')!.addEventListener('click', () => {
    document.getElementById('pptxModal')!.classList.add('hidden');
    unlockPageScroll();
  });
  document.querySelectorAll('input[name="pptxLayout"]').forEach((r) =>
    r.addEventListener('change', () => {
      const layout = (document.querySelector('input[name="pptxLayout"]:checked') as HTMLInputElement).value;
      updateExportVisibility(layout, 'pptx');
      if (layout === 'overview') buildPptxVersionPicker();
    })
  );
  document.getElementById('pptxOverviewStripPicker')?.addEventListener('change', () => buildPptxVersionPicker());
  document.getElementById('pptxGo')!.addEventListener('click', runPptxExport);

  // Image export modal
  document.getElementById('imageExportCancel')!.addEventListener('click', () => {
    document.getElementById('imageExportModal')!.classList.add('hidden');
    unlockPageScroll();
  });
  document.getElementById('imageExportGo')!.addEventListener('click', runImageExport);

  // Portrait (9:16) export chooser
  document.getElementById('portraitFmtCancel')!.addEventListener('click', () =>
    document.getElementById('portraitExportChooser')!.classList.add('hidden')
  );
  // A FITTING project shares the chooser and gets its own modals (#502). The
  // 9:16 modals are untouched — Roman: "keep other projects as they are".
  const fitting = () => state().projectType === 'fitting';
  document.getElementById('portraitFmtPDF')!.addEventListener('click', () => {
    document.getElementById('portraitExportChooser')!.classList.add('hidden');
    if (fitting()) openFittingExportModal('pdf'); else openPortraitExportModal('pdf');
  });
  document.getElementById('portraitFmtPPTX')!.addEventListener('click', () => {
    document.getElementById('portraitExportChooser')!.classList.add('hidden');
    if (fitting()) openFittingExportModal('pptx'); else openPortraitExportModal('pptx');
  });
  document.getElementById('portraitFmtImages')!.addEventListener('click', () => {
    document.getElementById('portraitExportChooser')!.classList.add('hidden');
    if (fitting()) openFittingImageExportModal(); else openPortraitImageExportModal();
  });
  document.getElementById('fittingExportCancel')!.addEventListener('click', () =>
    document.getElementById('fittingExportModal')!.classList.add('hidden'));
  document.getElementById('fittingExportGo')!.addEventListener('click', () => { void runFittingExport(); });
  document.getElementById('fittingImageExportCancel')!.addEventListener('click', () =>
    document.getElementById('fittingImageExportModal')!.classList.add('hidden'));
  document.getElementById('fittingImageExportGo')!.addEventListener('click', () => { void runFittingImageExport(); });
  document.getElementById('portraitImageExportCancel')!.addEventListener('click', () =>
    document.getElementById('portraitImageExportModal')!.classList.add('hidden')
  );
  document.getElementById('portraitImageExportGo')!.addEventListener('click', () => {
    void runPortraitImageExport();
  });
  // Portrait export modal
  document.getElementById('portraitExportCancel')!.addEventListener('click', () =>
    document.getElementById('portraitExportModal')!.classList.add('hidden')
  );
  document.getElementById('portraitExportGo')!.addEventListener('click', runPortraitExport);

  // Helper: show "max N strips" overlay with the right number
  function showMaxStripsOverlay(maxN: number) {
    const om = document.getElementById('maxStripsMsg')!;
    const txt = document.getElementById('maxStripsMsgText');
    if (txt) txt.innerHTML = `You can fit maximum ${maxN} STRIPS VIEW<br>on this device's screen.<br><br>Please toggle-off a strip's red button<br>to select another one.`;
    om.classList.add('show');
    const dismiss = (e?: Event) => { if (e) { e.stopPropagation(); e.preventDefault(); } om.classList.remove('show'); };
    om.addEventListener('click', dismiss, { once: true });
    // IT STAYS UNTIL IT IS TAPPED (8 Dec, Roman: "it stays too short, you cannot
    // read the text in full … let it stay till the user clicks on it"). It used
    // to go by itself after three seconds — four lines of text.
  }

  // View mode buttons (excludes strip toggles — they have their own handler)
  document.querySelectorAll('.view-btn:not(.strip-toggle)').forEach((b) =>
    b.addEventListener('click', () => {
      const w = window.innerWidth,
        h = window.innerHeight;
      const isPhone = Math.min(w, h) <= 430;
      const isPhonePortrait = isPhone && h > w;
      const view = (b as HTMLElement).dataset.view as string;

      // Block everything except SETUPS button while setup mode is open
      if (state().setupMode && view !== 'setups') return;

      // Close sort mode when pressing any non-sort view button
      // (except GROUP — opens as overlay; and 3x2 — handled inside its block after portrait check)
      if (view !== 'sortby' && view !== 'group' && view !== '3x2' && view !== 'detail' && state().sortMode) {
        closeSortMode();
      }

      // The detail bar used to be closed here whenever another view-bar button
      // was pressed. It is ALWAYS OPEN now (#483), so there is nothing to close
      // — and closing it would leave no way to open it again.

      // The DETAIL branch lived here and is gone (#483). The button no longer
      // exists on any device; the bar is always on screen.
      // Left-side buttons: iPad/Desktop only
      if (view === 'group') {
        if (isPhonePortrait) {
          // If stuck in a group on portrait, allow escaping back to ALL
          const gs = state();
          if (gs.activeGroupId !== null) {
            useStore.setState({ activeGroupId: null });
            (window as any).__fh_renderAll?.();
            showToast('Showing all frames');
            return;
          }
          showToast('Rotate to landscape to use Groups');
          return;
        }
        toggleGroupSidebar();
        return;
      }
      if (view === '3x2') {
        if (h > w) {
          // Portrait (phone or tablet): show rotate overlay
          const overlay = document.getElementById('g3RotateMsg');
          if (overlay) {
            overlay.classList.add('show');
            const dismiss = () => { overlay.classList.remove('show'); };
            overlay.addEventListener('click', dismiss, { once: true });
            setTimeout(dismiss, 5000);
          }
          return;
        }
        const wasSort = state().sortMode;
        if (wasSort) closeSortMode();
        const enter3x2 = (skipToggle: boolean) => {
          const s = state();
          // Toggle off if already in 3×2 (but not when coming from sort mode — user explicitly wants 3×2)
          if (!skipToggle && s.currentViewMode === 'grid3x2') return;
          // Save current strip combination so pressing MAIN from 3x2 restores it
          (window as any).__pre3x2Strips = { activeStrips: [...s.activeStrips], needsStripVisible: s.needsStripVisible, notesStripVisible: s.notesStripVisible };
          const companion = s.activeStrips.find((st: string) => st !== 'main') || 'ver';
          useStore.setState({ activeStrips: ['main', companion] as any, needsStripVisible: false, notesStripVisible: false });
          const needsBtn = document.getElementById('needsStripBtn');
          if (needsBtn) needsBtn.classList.remove('active');
          const notesBtn = document.getElementById('notesStripBtn');
          if (notesBtn) notesBtn.classList.remove('active');
          setViewMode('grid3x2' as any);
        };
        // If coming from sort mode, let DOM settle before switching view
        if (wasSort) { requestAnimationFrame(() => enter3x2(true)); } else { enter3x2(false); }
        return;
      }

      if (view === 'setups') {
        toggleSetupMode();
        return;
      }

      if (view === 'sortby') {
        toggleSortDropdown();
        return;
      }

      // NOTES and NEEDS add or remove a column just like the strip buttons do,
      // so keep the user on the same frame. Registered before the branch
      // because each one returns from several places.
      if (view === 'needs' || view === 'notes') {
        const _npAnchor = captureFrameAnchor();
        requestAnimationFrame(() => {
          syncCardHeights();
          void (document.querySelector('.columns') as HTMLElement | null)?.offsetHeight;
          restoreFrameAnchor(_npAnchor);
        });
      }
      if (view === 'needs') {
        const s = state();
        const cur = s.needsStripVisible;
        // If in 3×2, M+2, or M+3 view, exit to MAIN+NEEDS
        if (s.currentViewMode === 'grid3x2' || s.currentViewMode === 'overview' || s.currentViewMode === 'grid4') {
          useStore.setState({ activeStrips: ['main'] as any, needsStripVisible: true, notesStripVisible: false, crossCompare: {}, currentViewMode: 'both' });
          const btn = document.getElementById('needsStripBtn');
          if (btn) btn.classList.add('active');
          const notesBtn2 = document.getElementById('notesStripBtn');
          if (notesBtn2) notesBtn2.classList.remove('active');
          renderAll();
          return;
        }
        // iPhone portrait: single strip — show only NEEDS
        if (isPhonePortrait) {
          // A LONE COLUMN STAYS (5 Nov, Roman): NEEDS alone, NEEDS pressed again
          // used to leave a black page with only the bars. Like ANGLE alone, the
          // button of the only column on screen does nothing; another button
          // takes you elsewhere.
          if (cur && s.activeStrips.length === 0) return;
          const show = !cur;
          useStore.setState({ activeStrips: show ? [] as any : ['main'] as any, needsStripVisible: show, notesStripVisible: false, currentViewMode: show ? 'ver' as any : 'main' as any });
          const btn = document.getElementById('needsStripBtn');
          if (btn) btn.classList.toggle('active', show);
          const notesBtn2 = document.getElementById('notesStripBtn');
          if (notesBtn2) notesBtn2.classList.remove('active');
          // Deactivate all strip-toggle buttons
          document.querySelectorAll('.strip-toggle').forEach((b2) => b2.classList.remove('active'));
          if (!show) {
            // Toggled off — go back to MAIN
            useStore.setState({ activeStrips: ['main'] as any, currentViewMode: 'main' as any });
            document.querySelector('.strip-toggle[data-strip="main"]')?.classList.add('active');
          }
          renderAll();
          return;
        }
        if (!cur) {
          // Toggling NEEDS on — check strip limits
          const w = window.innerWidth, h = window.innerHeight;
          const isPhone = Math.min(w, h) <= 430;
          const isTablet = navigator.maxTouchPoints > 1 && !isPhone && Math.min(w, h) <= 830; // excludes iPad Pro
          const totalVisible = s.activeStrips.length + (s.notesStripVisible ? 1 : 0) + 1; // +1 for NEEDS about to be added
          if (isPhone && w > h && totalVisible > 2) { showMaxStripsOverlay(2); return; }
          if (isTablet && h > w && totalVisible > 3) { showMaxStripsOverlay(3); return; }
          if (isTablet && w > h && totalVisible > 4) { showMaxStripsOverlay(4); return; }
        }
        // THE LAST COLUMN STAYS (5 Nov, Roman: the same on the Mac and in
        // landscape): NEEDS the only thing on screen, its button leaves a
        // black page. Nothing happens; another button moves you on.
        if (cur && s.activeStrips.length === 0 && !s.notesStripVisible) return;
        useStore.setState({ needsStripVisible: !cur });
        const btn = document.getElementById('needsStripBtn');
        if (btn) btn.classList.toggle('active', !cur);
        renderAll();
        return;
      }

      if (view === 'notes') {
        const s = state();
        const cur = s.notesStripVisible;
        // If in 3×2, M+2, or M+3 view, exit to MAIN+NOTES
        if (s.currentViewMode === 'grid3x2' || s.currentViewMode === 'overview' || s.currentViewMode === 'grid4') {
          useStore.setState({ activeStrips: ['main'] as any, notesStripVisible: true, needsStripVisible: false, crossCompare: {}, currentViewMode: 'both' });
          const btn = document.getElementById('notesStripBtn');
          if (btn) btn.classList.add('active');
          const needsBtn2 = document.getElementById('needsStripBtn');
          if (needsBtn2) needsBtn2.classList.remove('active');
          renderAll();
          return;
        }
        // iPhone portrait: single strip — show only NOTES
        if (isPhonePortrait) {
          if (cur && s.activeStrips.length === 0) return;   // a lone column stays (see NEEDS)
          const show = !cur;
          useStore.setState({ activeStrips: show ? [] as any : ['main'] as any, notesStripVisible: show, needsStripVisible: false, currentViewMode: show ? 'ver' as any : 'main' as any });
          const btn = document.getElementById('notesStripBtn');
          if (btn) btn.classList.toggle('active', show);
          const needsBtn2 = document.getElementById('needsStripBtn');
          if (needsBtn2) needsBtn2.classList.remove('active');
          // Deactivate all strip-toggle buttons
          document.querySelectorAll('.strip-toggle').forEach((b2) => b2.classList.remove('active'));
          if (!show) {
            // Toggled off — go back to MAIN
            useStore.setState({ activeStrips: ['main'] as any, currentViewMode: 'main' as any });
            document.querySelector('.strip-toggle[data-strip="main"]')?.classList.add('active');
          }
          renderAll();
          return;
        }
        if (!cur) {
          // Toggling NOTES on — check strip limits
          const w = window.innerWidth, h = window.innerHeight;
          const isPhone = Math.min(w, h) <= 430;
          const isTablet = navigator.maxTouchPoints > 1 && !isPhone && Math.min(w, h) <= 830;
          const totalVisible = s.activeStrips.length + (s.needsStripVisible ? 1 : 0) + 1; // +1 for NOTES about to be added
          if (isPhone && w > h && totalVisible > 2) { showMaxStripsOverlay(2); return; }
          if (isTablet && h > w && totalVisible > 3) { showMaxStripsOverlay(3); return; }
          if (isTablet && w > h && totalVisible > 4) { showMaxStripsOverlay(4); return; }
        }
        if (cur && s.activeStrips.length === 0 && !s.needsStripVisible) return;   // the last column stays (see NEEDS)
        useStore.setState({ notesStripVisible: !cur });
        const btn = document.getElementById('notesStripBtn');
        if (btn) btn.classList.toggle('active', !cur);
        renderAll();
        return;
      }

      // OFF button — exit 1+2V/GRID4 back to normal columns with same strip pair
      if (view === 'off') {
        const s = state();
        let viewMode: 'main' | 'ver' | 'both' = 'both';
        if (s.activeStrips.length === 1 && s.activeStrips[0] === 'main') viewMode = 'main';
        else if (s.activeStrips.length === 1) viewMode = 'ver';
        useStore.setState({ currentViewMode: viewMode });
        renderAll();
        return;
      }

      // A fitting on an iPhone held sideways may open the LOOKS GALLERY (28 Oct,
      // Roman); turning to portrait drops back to the single MAIN strip as always.
      const fittingGalleryOnPhone = isPhone && view === 'grid4' && state().projectType === 'fitting' && window.innerWidth > window.innerHeight;
      if (isPhone && (view === 'overview' || view === 'grid4') && !fittingGalleryOnPhone) {
        const om = document.getElementById('overviewPhoneMsg')!;
        om.classList.add('show');
        const dismiss = (e?: Event) => {
          if (e) { e.stopPropagation(); e.preventDefault(); }
          om.classList.remove('show');
        };
        om.addEventListener('click', dismiss, { once: true });
        setTimeout(() => om.classList.remove('show'), 3000);
        return;
      }

      // 1+2V and GRID4: always MAIN + one companion strip
      if (view === 'overview' || view === 'grid4') {
        const s = state();
        // If already in this mode, toggle back to normal columns
        if (s.currentViewMode === view) {
          setViewMode('both');
          return;
        }
        // Pick companion: first non-main strip in activeStrips, or default to 'ver'
        const companion = s.activeStrips.find((st: string) => st !== 'main') || 'ver';
        // Deactivate NEEDS + NOTES strips in these views
        useStore.setState({ activeStrips: ['main', companion] as any, needsStripVisible: false, notesStripVisible: false });
        const needsBtn = document.getElementById('needsStripBtn');
        if (needsBtn) needsBtn.classList.remove('active');
        const notesBtn2 = document.getElementById('notesStripBtn');
        if (notesBtn2) notesBtn2.classList.remove('active');
        setViewMode(view as any);
        return;
      }

      setViewMode(view as any);
    })
  );

  // Strip toggle buttons (middle group) — toggle strips, auto-derive layout
  document.querySelectorAll('.strip-toggle').forEach((b) =>
    b.addEventListener('click', () => {
      if (state().setupMode) return; // locked while setup bar is open
      // Adding or removing a column rebuilds every card at a new width, so the
      // frame you were looking at ends up somewhere else. Remember the spot and
      // return to it once the new layout has settled.
      const _posAnchor = captureFrameAnchor();
      requestAnimationFrame(() => {
        // Card heights are normally recalculated two frames after the rebuild,
        // so centring here would measure provisional geometry that is then
        // replaced. Run that calculation now, force the layout, then centre —
        // no timers, no race. Same pattern setViewMode already uses.
        syncCardHeights();
        void (document.querySelector('.columns') as HTMLElement | null)?.offsetHeight;
        restoreFrameAnchor(_posAnchor);
      });
      // Close sort mode if active — remember we came from sort so strip buttons
      // should activate (not toggle off) the pressed strip
      const wasSort = state().sortMode;
      if (wasSort) closeSortMode();
      const strip = (b as HTMLElement).dataset.strip as 'main' | 'ver' | 'floor' | 'refs';
      // A FITTING HAS ONE STRIP VIEW: LOOKS (17 Dec 2026). The button does not add
      // or take away columns there — from CAST, from PICK or from LOOKS itself it
      // always lands on the looks alone.
      if (state().projectType === 'fitting') {
        useStore.setState({ activeStrips: ['ver'], currentViewMode: 'ver', needsStripVisible: false, notesStripVisible: false });
        renderAll();
        return;
      }
      const s = state();
      const w = window.innerWidth, h = window.innerHeight;
      const isPhone = Math.min(w, h) <= 430;
      const isPhonePortrait = isPhone && h > w;
      const isPhoneLandscape = isPhone && w > h;

      // Coming from sort mode: restore the strip view without toggling
      if (wasSort) {
        const current = [...s.activeStrips];
        if (!current.includes(strip)) current.push(strip);
        let viewMode: 'main' | 'ver' | 'both' = 'both';
        if (current.length === 1 && current[0] === 'main') viewMode = 'main';
        else if (current.length === 1) viewMode = 'ver';
        useStore.setState({ activeStrips: current, currentViewMode: viewMode });
        requestAnimationFrame(() => renderAll());
        return;
      }

      // In grid3x2: clicking any strip button exits to that strip's view
      // Must use renderAll() because strip scroll containers (floor/refs) may
      // not have frame cards — they're only built when the strip is in activeStrips.
      if (s.currentViewMode === 'grid3x2') {
        useStore.setState({ crossCompare: {} });
        const isPhone = Math.min(window.innerWidth, window.innerHeight) <= 430;
        const isPhoneLand = isPhone && window.innerWidth > window.innerHeight;
        if (strip === 'main') {
          // Restore the strip combination from before entering 3x2
          const saved = (window as any).__pre3x2Strips;
          if (saved) {
            let restoredStrips = saved.activeStrips;
            let restoredNeeds = saved.needsStripVisible || false;
            let restoredNotes = saved.notesStripVisible || false;
            // iPhone landscape: enforce max 2 visible strips
            if (isPhoneLand) {
              const total = restoredStrips.length + (restoredNeeds ? 1 : 0) + (restoredNotes ? 1 : 0);
              if (total > 2) {
                restoredStrips = restoredStrips.slice(0, 2);
                restoredNeeds = false;
                restoredNotes = false;
              }
            }
            useStore.setState({ activeStrips: restoredStrips, needsStripVisible: restoredNeeds, notesStripVisible: restoredNotes });
            const needsBtn = document.getElementById('needsStripBtn');
            if (needsBtn) needsBtn.classList.toggle('active', restoredNeeds);
            const notesBtn = document.getElementById('notesStripBtn');
            if (notesBtn) notesBtn.classList.toggle('active', restoredNotes);
            let viewMode: 'main' | 'ver' | 'both' = 'both';
            if (restoredStrips.length === 1 && restoredStrips[0] === 'main') viewMode = 'main';
            else if (restoredStrips.length === 1) viewMode = 'ver';
            useStore.setState({ currentViewMode: viewMode });
            (window as any).__pre3x2Strips = null;
          } else {
            useStore.setState({ activeStrips: ['main'], currentViewMode: 'main' });
          }
        } else {
          // iPhone landscape: just show the selected strip (max 2 = main + strip)
          useStore.setState({ activeStrips: ['main', strip] as any, currentViewMode: 'both', needsStripVisible: false, notesStripVisible: false });
        }
        renderAll();
        return;
      }

      // In 1+2V / GRID4 mode: MAIN locked on, switch companion strip
      if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4') {
        if (strip === 'main') return; // MAIN always on in these modes
        useStore.setState({ activeStrips: ['main', strip] as any });
        renderAll();
        return;
      }

      // ── iPhone portrait: single strip view only ──
      if (isPhonePortrait) {
        const viewMode = strip === 'main' ? 'main' as const : 'ver' as const;
        // Reset cross-compare so stale state from previous view doesn't bleed through
        const freshCC: Record<number, number> = {};
        // Turn off NEEDS/NOTES — only one strip at a time
        useStore.setState({ activeStrips: [strip], currentViewMode: viewMode, crossCompare: freshCC, stripCrossCompare: { ...s.stripCrossCompare, ver: freshCC }, needsStripVisible: false, notesStripVisible: false });
        const needsBtn = document.getElementById('needsStripBtn');
        if (needsBtn) needsBtn.classList.remove('active');
        const notesBtn2 = document.getElementById('notesStripBtn');
        if (notesBtn2) notesBtn2.classList.remove('active');
        renderAll();
        return;
      }

      // ── iPhone landscape: max 2 strips ──
      if (isPhoneLandscape) {
        const current = [...s.activeStrips];
        const idx = current.indexOf(strip);
        if (idx >= 0) {
          // Toggling off — don't allow removing if it's the last visible strip overall
          const totalVisible = current.length + (s.needsStripVisible ? 1 : 0) + (s.notesStripVisible ? 1 : 0);
          if (totalVisible <= 1) return;
          current.splice(idx, 1);
        } else {
          // Toggling on — enforce max 2 strips (NEEDS counts as one)
          // NOTES COUNTS TOO (#485). It takes a column like everything else, and
          // forgetting it here let one more column on than the screen can hold —
          // with no message, because the sum never reached the limit.
          const totalVisible = current.length + (s.needsStripVisible ? 1 : 0)
            + (s.notesStripVisible ? 1 : 0) + 1; // +1 for strip being added
          if (totalVisible > 2) { showMaxStripsOverlay(2); return; }
          current.push(strip);
        }
        let viewMode: 'main' | 'ver' | 'both' = 'both';
        if (current.length === 1 && current[0] === 'main') viewMode = 'main';
        else if (current.length === 1) viewMode = 'ver';
        // Reset cross-compare so stale state from previous view doesn't bleed through
        const freshCC2: Record<number, number> = {};
        useStore.setState({ activeStrips: current, currentViewMode: viewMode, crossCompare: freshCC2, stripCrossCompare: { ...s.stripCrossCompare, ver: freshCC2 } });
        renderAll();
        return;
      }

      // ── iPad / Desktop: normal toggle ──
      const isTablet = navigator.maxTouchPoints > 1 && !isPhone && Math.min(w, h) <= 830; // excludes iPad Pro
      const current = [...s.activeStrips];
      const idx = current.indexOf(strip);

      if (idx >= 0) {
        // Don't allow removing the last visible strip (NEEDS/NOTES count)
        const totalVisible = current.length + (s.needsStripVisible ? 1 : 0) + (s.notesStripVisible ? 1 : 0);
        if (totalVisible <= 1) return;
        current.splice(idx, 1);
      } else {
        // iPad: enforce max 3 portrait / 4 landscape (NEEDS counts as one)
        if (isTablet) {
          // NOTES COUNTS TOO (#485) — see the phone branch above. This is the one
          // Roman hit: four columns on an iPad Air in landscape, asking for a
          // fifth, and no message, because NOTES was not in the sum.
          const totalVisible = current.length + (s.needsStripVisible ? 1 : 0)
            + (s.notesStripVisible ? 1 : 0) + 1; // +1 for strip being added
          const maxStrips = h > w ? 3 : 4;
          if (totalVisible > maxStrips) { showMaxStripsOverlay(maxStrips); return; }
        }
        current.push(strip);
      }

      // Derive currentViewMode from active strips
      let viewMode: 'main' | 'ver' | 'both' = 'both';
      if (current.length === 1 && current[0] === 'main') viewMode = 'main';
      else if (current.length === 1) viewMode = 'ver';

      // Reset cross-compare so stale state from previous view doesn't bleed through
      const freshCC3: Record<number, number> = {};
      useStore.setState({ activeStrips: current, currentViewMode: viewMode, crossCompare: freshCC3, stripCrossCompare: { ...s.stripCrossCompare, ver: freshCC3 } });
      renderAll();
    })
  );

  // imgInput / mainImgInput change
  document.getElementById('mainImgInput')!.addEventListener('change', (e) => {
    // SEVERAL AT ONCE (A15, 9 Nov, Roman): the first file goes onto this shot
    // as before; every further one becomes a new shot right after it, in file
    // order — the way START FROM SCRATCH takes a folder, now inside a project.
    const picked = Array.from((e.target as HTMLInputElement).files ?? []);
    const file = picked[0];
    const more = picked.slice(1);
    const s = state();
    if (!file) return;
    if (!s.mainImgTarget) {
      trace('LOAD: a picture was chosen but no card to put it on — dropped');
      showToast('Could not place the picture — please press LOAD again.');
      return;
    }
    const { fid, toVersion } = s.mainImgTarget;
    const f = s.frames.find((fr) => fr.id === fid);
    if (!f) { trace('LOAD: the shot is no longer in the project — picture dropped'); showToast('That shot is no longer in the project.'); return; }
    // SEVERAL PICTURES ONTO A SHOT THAT ALREADY HAS ONE (Roman, 10 Nov): every
    // one of them becomes a NEW SHOT after it; the shot itself is not touched.
    // The first used to follow the one-picture rule and become a VERSION of the
    // shot — five pictures gave one new version and four new shots. One picture
    // alone still becomes a version, as it always has.
    // 300 SHOTS A PROJECT (limits.ts, 23 Nov): pictures that would become new shots
    // past the limit make none — and none is put on the card either.
    if (shotLimitReached(toVersion && more.length > 0 ? picked.length : more.length)) { (e.target as HTMLInputElement).value = ''; return; }
    if (toVersion && more.length > 0) {
      trace(`LOAD: ${picked.length} pictures on a shot that has one — all become new shots after it`);
      void (async () => {
        const { readPictureForSaving } = await import('./camMode');
        const pictures: string[] = [];
        for (const f2 of picked) {
          try { pictures.push(await readPictureForSaving(f2)); } catch (err) {
            trace(`picture: could not read "${f2.name}" — ${err instanceof Error ? err.message : String(err)}`);
            showToast(`Could not read "${f2.name}".`);
          }
        }
        if (pictures.length) insertPictureShotsAfter(fid, pictures);
      })();
      (e.target as HTMLInputElement).value = '';
      useStore.setState({ mainImgTarget: null });
      return;
    }
    // The card may have been redrawn while the picker was open (#533): find
    // it again by its shot id rather than trusting the element remembered.
    const remembered = s.mainImgTarget.div;
    const div = (document.contains(remembered)
      ? remembered
      : document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null) ?? remembered;
    // SAY IT WHEN A PICTURE CANNOT BE READ (#514). It failed in silence before;
    // the card simply stayed as it was. Shrunk to 2400 and re-encoded, metadata
    // gone (A12, 9 Nov) — see readPictureForSaving.
    void import('./camMode').then(({ readPictureForSaving }) => readPictureForSaving(file)).then((loaded) => {
      snapshotFrame(fid, 'main');
      if (toVersion) {
        const target = autoNewVersionIfNeeded(fid);
        target.type = 'upload';
        target.bgImage = loaded;
        target.r2Key = undefined; // Clear so sync uploads the new image
        if (state().currentViewMode === 'main') s.crossCompare[fid] = s.activeTab[fid];
        renderMainFrame(div, fid);
        const vd = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (vd) renderVersionFrame(vd, fid);
        // toast removed
      } else {
        f.src = loaded;
        f.r2Key = undefined; // Clear so sync uploads the new image
        f.drawMode = false;
        // Redraw with the renderer that matches the CURRENT view. Using the
        // strip-view renderer inside a gallery card produced the wrong markup,
        // which made the card the wrong shape until the view was changed.
        const vm = state().currentViewMode;
        if (vm === 'grid3x2') {
          const cw = document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
          if (cw) renderGrid3x2Card(cw, fid);
        } else if (vm === 'grid4' || vm === 'overview') {
          const ovRow = document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`) as HTMLElement | null;
          if (ovRow) (vm === 'grid4' ? renderGrid4Row : renderOverviewRow)(ovRow, fid);
        } else {
          renderMainFrame(div, fid);
          const vd = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
          if (vd) renderVersionFrame(vd, fid);
        }
      }
      void flushSyncNow(); // FRM-7: upload image to main → file selected
    }).catch((err: unknown) => {
      trace(`picture: could not read "${file.name}" — ${err instanceof Error ? err.message : String(err)}`);
      showToast('Could not read that picture.');
    }).then(async () => {
      if (!more.length) return;
      // The rest, in order, each read the same way; unreadable ones are skipped and said.
      const { readPictureForSaving } = await import('./camMode');
      const pictures: string[] = [];
      for (const f2 of more) {
        try { pictures.push(await readPictureForSaving(f2)); } catch (err) {
          trace(`picture: could not read "${f2.name}" — ${err instanceof Error ? err.message : String(err)}`);
          showToast(`Could not read "${f2.name}".`);
        }
      }
      if (pictures.length) insertPictureShotsAfter(fid, pictures);
    });
    (e.target as HTMLInputElement).value = '';
    useStore.setState({ mainImgTarget: null });
  });

  document.getElementById('imgInput')!.addEventListener('change', (e) => {
    // The body of this handler lives in loadPictures.ts now (#527), so a
    // dropped picture and a picked picture take the same path.
    loadPicturesIntoVersions((e.target as HTMLInputElement).files ?? []);
    (e.target as HTMLInputElement).value = '';
  });

  // Camera + crop UI
  wireCameraEvents();

  // Scroll/orientation
  wireScrollHandlers();

  // On opening, the bars must be there. iOS restores the previous scroll
  // position, so the app could come back with the page scrolled down and the
  // toolbar — and with it the MENU button — already hidden, with no obvious
  // way to get it back. Force them open, and again when returning from the
  // background, which is how an iPad usually "opens" the app.
  showBarsNow();
  window.addEventListener('pageshow', () => showBarsNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') showBarsNow();
  });
  window.addEventListener('focus', () => showBarsNow());

  // Set initial view mode (no project loaded yet — autoPhoneMainView will
  // switch to grid3x2 or main once a project loads)
  setViewMode('both');

  // Telemetry
  startHeartbeat();

  // Service worker — the offline cache.
  //
  // On the dev address it is normally torn down on every load, so dev always
  // runs the newest code. That also makes the dev address impossible to test
  // offline on — the app asks for the internet and there is nothing cached to
  // fall back to, which cost an evening. So debug mode (the three taps on the
  // version number that show the sync log) now keeps it (#274).
  if ('serviceWorker' in navigator) {
    const onDevAddress = window.location.hostname.startsWith('dev.');
    const debug = isDebugDevice();
    const isDev = import.meta.env.DEV || (onDevAddress && !debug);
    // SAY IT OUT LOUD (#287).
    //
    // "Will this app open with no signal?" was unanswerable from the outside:
    // the log said nothing, and on iOS a home-screen app keeps its own storage,
    // so debug mode turned on in Safari does NOT reach the installed app. An
    // evening went into guessing at that. Now the app states it at every start.
    //
    // `controller` is the honest signal: it is set only when this page is being
    // served BY the cache. Registered but not controlling means the cache is
    // installed and will take over on the next launch — not this one.
    const controlled = !!navigator.serviceWorker.controller;
    trace(`offline cache: ${isDev ? 'OFF' : 'on'}` +
          `${onDevAddress ? ' · dev address' : ''}` +
          `${isDev && onDevAddress ? ' · four taps on the version, then reload, to turn it on' : ''}` +
          ` · serving this launch: ${controlled ? 'yes' : 'no'}`);
    if (isDev) {
      // Unregister any existing SW so it never blocks fresh code
      navigator.serviceWorker.getRegistrations().then(regs => {
        regs.forEach(r => r.unregister());
      });
      // Clear all caches
      caches.keys().then(keys => keys.forEach(k => caches.delete(k)));
    } else {
      navigator.serviceWorker.register('/app/sw.js').then((reg) => {
        reg.update();
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          if (!w) return;
          w.addEventListener('statechange', () => {
            // A NEW OFFLINE COPY IS INSTALLED — AND NOTHING IS DONE ABOUT IT
            // (10 Nov). This reloaded the page on the spot, at the start of the
            // person's work. The copy is there for the next start; whether and
            // when to reload is the person's (appUpdate.ts).
            if (w.state === 'installed' && navigator.serviceWorker.controller) trace('offline cache: a new copy is installed — used from the next start');
          });
        });
      });
    }
  }

  // The Dynamic Island: sideways, the app starts where it ends (10 Nov).
  void import('./island').then((m) => m.watchTheIsland());

  // The newest version by itself, once a day, at a quiet moment (10 Nov).
  void import('./appUpdate').then((m) => m.startUpdateCheck());
  // THE SWITCH — its own piece of safety code, started by itself (19 Nov).
  void import('./safetySwitch').then((m) => m.startSafetySwitch());

  // MAX SCREEN (23 Oct): the corner button on plain photos too.
  void import('./maxView').then(({ watchForPlainPictures }) => watchForPlainPictures());
  void import('./picts').then(({ wirePictsButton }) => wirePictsButton());
  void import('./modalScrollGuard').then(({ wireModalScrollGuard }) => wireModalScrollGuard());
  // (13 Dec) the page watched for standing still — a log line, nothing else
  void import('./whereTheTimeGoes').then(({ watchForStandingStill }) => watchForStandingStill());
  void import('./modals').then((m) => m.watchTheFingerForNotices());
  window.setTimeout(() => { void import('./accountFlow').then((m) => m.sayAppMemory('six seconds after the start')); }, 6_000);
  (window as unknown as { __fh_fill25?: (say: (word: string) => void) => void }).__fh_fill25 = (say) => { void import('./fill25').then(({ fill25 }) => fill25(say)); };
  (window as unknown as { __fh_photoTest?: (say: (word: string) => void) => void }).__fh_photoTest = (say) => { void import('./photoProbe').then(({ photoTest }) => photoTest(say)); };
  (window as unknown as { __fh_dropFillTest?: (say: (word: string) => void) => void }).__fh_dropFillTest = (say) => { void import('./fill25').then(({ dropFillTest }) => dropFillTest(say)); };

  // iOS :active CSS enabler
  document.addEventListener('touchstart', () => {}, { passive: true });

  // Account system: bootstrap, activity, autosave, toaster trigger.
  startActivityTracking();
  startAutosave();

  // Update the menu's "Sign In" / "Account" label to reflect login state.
  function refreshAccountMenuLabel(): void {
    const btn = document.getElementById('menuAccount');
    if (btn) btn.textContent = isLoggedIn() ? 'Account' : 'Sign in / Log in';
  }
  refreshAccountMenuLabel();
  subscribeSession(refreshAccountMenuLabel);

  // Keep toolbar project name in sync with currentProject changes (save, load, rename)
  subscribeProject(() => updateFrameBadge());

  // Save toaster trigger logic
  // ------------------------------------------------------------------------
  // Production: 5 minutes of active use AND a storyboard is loaded.
  // Dev/preview only (localhost or import.meta.env.DEV): URL overrides
  //   ?toaster=now    → fire immediately
  //   ?toaster=test   → fire 5s after a storyboard is loaded
  // ------------------------------------------------------------------------
  // ONE MINUTE, NOT FIVE (#524). Roman: the moment that asks to save a project
  // made with no signal "should happen earlier". A minute of work is a real
  // project; after that the reminder shows, and if it is waved away the
  // project goes up by itself under a provisional name when there is signal.
  const FIVE_MIN = 60 * 1000;
  const TEST_DELAY = 5 * 1000;
  const isDevOrPreview =
    import.meta.env.DEV ||
    ['localhost', '127.0.0.1', '0.0.0.0'].includes(window.location.hostname);
  const toasterOverride = isDevOrPreview
    ? new URL(window.location.href).searchParams.get('toaster')
    : null;

  let toasterFired = false;
  function maybeFireToaster(): void {
    if (toasterFired) return;
    if (isToasterShowing()) return;
    if (state().frames.length === 0) return;
    toasterFired = true;
    showSaveToaster();
  }

  // Apply overrides immediately in dev/preview (without waiting for activity).
  if (toasterOverride === 'now') {
    // Fire as soon as React paints — small delay so the user can see frames first
    // if they're loaded by the bootstrap flow.
    setTimeout(() => {
      toasterFired = true;
      showSaveToaster();
    }, 100);
  } else if (toasterOverride === 'test') {
    // Fire 5s after a storyboard becomes loaded.
    let testTimer: number | null = null;
    const tryStart = () => {
      if (testTimer !== null) return;
      if (state().frames.length === 0) return;
      testTimer = window.setTimeout(() => {
        toasterFired = true;
        showSaveToaster();
      }, TEST_DELAY);
    };
    useStore.subscribe(tryStart);
    tryStart();
  } else {
    // ONE MINUTE OF WORK ON THIS PROJECT — NOT ON THE APP (#529). The clock
    // used to run from the app's start and the reminder fired once per
    // session: an iPad running all day never reminded about a project made
    // in the afternoon, and the "Untitled" upload, tied to the reminder,
    // never came either (Roman: "untitled seems not to travel"). Now the
    // clock restarts whenever a new unsaved project begins, and after the
    // minute the project counts as offered whether or not the reminder is
    // on screen — it goes up as Untitled either way.
    let projectBeganAtMs = getActiveMs();
    let wasUnsavedProject = false;
    const armForNewProject = () => {
      const cp = getCurrentProject();
      const unsaved = !cp.projectId && state().frames.length > 0;
      if (unsaved && !wasUnsavedProject) {
        projectBeganAtMs = getActiveMs();
        toasterFired = false;
        resetSaveToaster();
      }
      wasUnsavedProject = unsaved;
    };
    const minuteOfWork = () => getActiveMs() - projectBeganAtMs >= FIVE_MIN;
    onActivityTick(() => {
      if (!minuteOfWork()) return;
      if (!getCurrentProject().projectId && state().frames.length > 0) markSaveOffered();
      maybeFireToaster();
    });
    useStore.subscribe(() => {
      armForNewProject();
      if (state().frames.length > 0 && minuteOfWork()) maybeFireToaster();
    });
    subscribeProject(armForNewProject);
  }

  // THE DETAIL BAR IS ALWAYS OPEN, ON EVERY DEVICE (#483). `detail-open` is
  // what the columns' top padding is measured from, so it has to be on from the
  // first paint or the first row of cards sits under the bar.
  document.body.classList.add('detail-open');

  // Hide view-bar on initial empty state
  const viewBarEl = document.querySelector('.view-bar') as HTMLElement | null;
  if (viewBarEl && !state().frames.length) viewBarEl.style.display = 'none';

  // Startup flow: if empty, show loading line while bootstrap checks for
  // saved work / session.  Only show the Signpost modal if still empty after.
  if (!state().frames.length) {
    const loadingLine = document.getElementById('startupLoadingLine');
    if (loadingLine) loadingLine.classList.remove('hidden');

    bootstrapAccountSystem().then(() => {
      if (loadingLine) loadingLine.classList.add('hidden');
      // Bootstrap already handled the "logged in + no frames" case by
      // opening the project list (and the list's close handler re-opens
      // the Signpost if the user cancels). So we only need the Signpost
      // here for the NOT-logged-in-and-still-empty case.
      // DON'T re-open if a project load is in flight (frames not yet populated).
    }).catch(() => {}).finally(() => {
      if (loadingLine) loadingLine.classList.add('hidden');
      // Auto-open sign-in modal when arriving from landing page with ?signin=1
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('signin') === '1') {
        // Clean the URL so refreshing doesn't re-trigger
        const clean = new URL(window.location.href);
        clean.searchParams.delete('signin');
        window.history.replaceState({}, '', clean.pathname + clean.hash);
        if (!isLoggedIn()) {
          void flowAccountOrSignIn();
          return; // skip new-project modal
        }
      }
      if (!state().frames.length && !isNewProjectModalOpen() && !isLoggedIn()) {
        openNewProjectModal();
      }
    });
  } else {
    // Already have frames (shouldn't happen on fresh load, but be safe)
    void bootstrapAccountSystem();
  }
}
