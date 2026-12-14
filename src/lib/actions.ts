// Action handlers for Main strip and Version/Floor/Refs strip cards.

import { shotLimitReached } from './limits';
import { COLORS, state, useStore, bumpRenderTick } from '../store/state';
import type { Frame, StripType, Version } from '../store/state';
import { reorderFrameInGroup, addFrameToActiveGroup, removeFrameFromGroup, hideFrameInGroup } from './groups';
import {
  addNewVersion,
  applyReorderHighlight,
  autoNewVersionIfNeeded,
  clearAllDrawActive,
  clearReorder,
  isMainEmpty,
  ovCollapseExpanded,
  relabelVersions,
  restoreFrame,
  saveOpenTableEdits,
  saveOpenTextEdits,
  scrollFrameIntoView,
  updateFrameBadge,
  getStripVersions,
  setStripVersions,
  getStripActiveTab,
  setStripActiveTab,
  getStripCrossCompare,
  setStripCrossCompare,
  relabelStripVersions,
  addNewStripVersion,
  autoNewStripVersionIfNeeded,
  stripScrollId, firstVerLabel, flashNewFrame, followVersion, versionRemoved, liveVersionFor } from './helpers';
import { snapshotFrame } from './drawing';
import { renderAll, renderMainFrame, renderVersionFrame } from './render';
import { renderOverviewRow, renderGrid4Row, renderGrid3x2Card } from './overview';
import { showConfirm, showDeleteChoice, showGroupDeleteChoice, showToast, showVersionChoice, openTextModal } from './modals';
import { fhTrack } from './tracking';
import { trace } from './syncTrace';
import { newFrameId } from './ids';
import { drawFit } from './drawing';
import { openCamera, getCameraTarget, clearCameraTarget, setOnCapturedImage, setOnFinalPhoto, setOnSeriesShot, setLastLandingReader, cameraSessionEnd, cameraTurnedSinceCam } from './camera';
import { recordTombstone } from './accountFlow';
import { openFullscreen } from './fullscreen';
import { openLoadPicturesSheet } from './loadPictures';
import { markAppScroll, showBarsNow } from './view';
import { flushSyncNow, markSomethingToSend, getCurrentProject, saveLocalNow, markFrameDirty } from './currentProject';
import { stampChangedContent } from './changeStamps';
import { addFrameToSortOrders, removeFrameFromSortOrders } from './sortOrder';
import { nextFrameLabel } from './frameLabel';

/**
 * SEVERAL PICTURES ON A MAIN LOAD (A15, 9 Nov, Roman). The first file goes
 * onto the shot LOAD was pressed on (as before, with its override question);
 * every further file becomes a NEW SHOT right after it, in file order — the
 * same shot a press on NEW would make, with the picture already on it. One
 * redraw and one push for all of them. Version strips keep their own LOAD.
 */
export function insertPictureShotsAfter(fid: number, pictures: string[]): number[] {
  const made: number[] = [];
  let anchor = fid;
  for (const src of pictures) {
    const s2 = state();
    const f2 = s2.frames.find((fr) => fr.id === anchor);
    if (!f2) break;
    const idx2 = s2.frames.indexOf(f2);
    const nid = s2.nextId;
    useStore.setState({ nextId: nid + 1 });
    const newFrame: Frame = {
      id: nid,
      src,
      label: nextFrameLabel(s2.frames.map((fr) => fr.label || ''), idx2, s2.projectType),
      cropW: f2.cropW || (s2.portraitMode ? 540 : 960),
      cropH: f2.cropH || (s2.portraitMode ? 960 : 540),
      strokes: [],
      drawMode: false,
      textContent: '',
      tableData: null,
      serverFrameId: newFrameId(),   // its identity, from the start (#405)
    };
    if (s2.activeGroupId !== null) newFrame.hidden = true;
    s2.frames.splice(idx2 + 1, 0, newFrame);
    s2.versions[nid] = [{ id: 1, label: firstVerLabel(), type: 'empty', strokes: [], bgImage: null }];
    s2.activeTab[nid] = 0;
    s2.drawColor[nid] = COLORS[0];
    s2.drawWidth[nid] = 6;
    s2.drawEraser[nid] = false;
    addFrameToActiveGroup(nid, anchor);
    addFrameToSortOrders(nid, anchor);
    made.push(nid);
    anchor = nid;
  }
  if (made.length) {
    updateFrameBadge();
    renderAll();
    trace(`LOAD: ${made.length} more picture(s) became new shots after shot ${fid}`);
    markSomethingToSend();
    void flushSyncNow();
  }
  return made;
}

export function handleMainAction(action: string, fid: number, div: HTMLElement): void {
  const s = state();
  if (s.setupMode) return; // locked while setup bar is open
  const f = s.frames.find((fr) => fr.id === fid);
  if (!f) return;
  const idx = s.frames.indexOf(f);

  if (action === 'reorderstart') {
    for (const k in s.drawActive) s.drawActive[+k] = null;
    useStore.setState({ verReorderFid: null, verReorderStrip: null, swipeHighlightFid: null, reorderFid: fid });
    renderMainFrame(div, fid);
    document.querySelectorAll('.frame-card[data-vfid]').forEach((c) => {
      const el = c as HTMLElement;
      renderVersionFrame(el, parseInt(el.dataset.vfid!), (el.dataset.strip || 'ver') as StripType);
    });
    applyReorderHighlight(fid);
    return;
  }
  if (action === 'reorderdone') {
    clearReorder();
    void flushSyncNow(); // ORD-4 / GRP-7: exit reorder mode → DONE
    return;
  }
  if (action === 'moveup' || action === 'movedown') {
    if (s.reorderFid !== fid) {
      clearAllDrawActive();
      clearReorder();
      useStore.setState({ reorderFid: fid });
      renderMainFrame(div, fid);
      applyReorderHighlight(fid);
      return;
    }
    // If a group is active, reorder within the group's frameIds array
    if (s.activeGroupId !== null) {
      const dir = action === 'moveup' ? 'up' : 'down';
      if (!reorderFrameInGroup(fid, dir)) return;
      renderAll();
    } else {
      if (action === 'moveup' && idx <= 0) return;
      if (action === 'movedown' && idx >= s.frames.length - 1) return;
      if (action === 'moveup') [s.frames[idx - 1], s.frames[idx]] = [s.frames[idx], s.frames[idx - 1]];
      else [s.frames[idx], s.frames[idx + 1]] = [s.frames[idx + 1], s.frames[idx]];
      renderAll();
    }
    useStore.setState({ reorderFid: fid });
    applyReorderHighlight(fid);
    const mc = document.querySelector(`.frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
    if (mc) mc.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  if (action === 'undo') {
    restoreFrame(fid);
    const md = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
    if (md) renderMainFrame(md, fid);
    const vd = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
    if (vd) renderVersionFrame(vd, fid);
    void flushSyncNow(); // FRM-10: undo on main
    return;
  }
  if (action === 'pictxt') {
    saveOpenTextEdits();
    saveOpenTableEdits();
    for (const oid of Object.keys(s.showText)) {
      if (+oid !== fid && s.showText[+oid]) {
        s.showText[+oid] = null;
        const od = document.querySelector(`#mainScroll .frame-card[data-mfid="${oid}"]`) as HTMLElement | null;
        if (od) renderMainFrame(od, +oid);
      }
    }
    const cur = s.showText[fid];
    s.showText[fid] = cur ? null : 'text';
    renderMainFrame(div, fid);
    void flushSyncNow(); // FRM-11: toggle Pic/Text
    return;
  }

  saveOpenTextEdits();
  saveOpenTableEdits();
  s.showText[fid] = null;
  clearReorder();
  const wasDrawing = s.drawActive[fid] === 'main';
  clearAllDrawActive();

  if ((action === 'new' || action === 'duplicate') && shotLimitReached()) return;   // 300 shots a project (limits.ts)
  if (action === 'new') {
    // WHAT IT IS CALLED: one rule, in frameLabel.ts (9 Oct, Roman). Portrait
    // and landscape used to be two near-identical copies of this block that
    // differed only in the name and the card size; now there is one.
    const s2 = state();
    const f2 = s2.frames.find((fr) => fr.id === fid);
    if (!f2) return;
    const idx2 = s2.frames.indexOf(f2);
    const newLabel = nextFrameLabel(s2.frames.map((fr) => fr.label || ''), idx2, s2.projectType);
    const nid = s2.nextId;
    const insideGroup = s.activeGroupId !== null;
    useStore.setState({ nextId: nid + 1 });
    const newFrame: any = {
      id: nid,
      src: '',
      label: newLabel,
      cropW: f2.cropW || (s.portraitMode ? 540 : 960),
      cropH: f2.cropH || (s.portraitMode ? 960 : 540),
      strokes: [],
      drawMode: true,
      textContent: '',
      tableData: null,
    };
    // Frames created inside a group are auto-hidden in ALL view
    if (insideGroup) newFrame.hidden = true;
    newFrame.serverFrameId = newFrameId();   // its identity, from the start (#405)
    s2.frames.splice(idx2 + 1, 0, newFrame);
    s2.versions[nid] = [{ id: 1, label: firstVerLabel(), type: 'empty', strokes: [], bgImage: null }];
    s2.activeTab[nid] = 0;
    s2.drawColor[nid] = COLORS[0];
    s2.drawWidth[nid] = 6;
    s2.drawEraser[nid] = false;
    addFrameToActiveGroup(nid, fid);
    addFrameToSortOrders(nid, fid);
    updateFrameBadge();
    // ONE DRAWING OF THE PAGE, NOT TWO (9 Dec, Roman's log: "redraw: 107 shots in
    // 234 ms" and at once "…in 226 ms"). The page was drawn here and then again
    // inside flashNewFrame, which has to draw it itself so the new card is built
    // with its outline. The first drawing showed nothing the second did not.
    // The new card is usually created below the fold on phones and tablets,
    // so flashNewFrame also scrolls to it — otherwise nothing appears to have happened.
    flashNewFrame(nid);
    void flushSyncNow(); // FRM-1: create new frame
  } else if (action === 'duplicate') {
    const nid = s.nextId;
    useStore.setState({ nextId: nid + 1 });
    const newFrame = {
      id: nid,
      src: f.src,
      label: f.label ? f.label + ' copy' : '',
      cropW: f.cropW,
      cropH: f.cropH,
      strokes: JSON.parse(JSON.stringify(f.strokes || [])),
      scribbles: f.scribbles ? JSON.parse(JSON.stringify(f.scribbles)) : [],
      drawMode: false,
      textContent: f.textContent || '',
      tableData: f.tableData ? JSON.parse(JSON.stringify(f.tableData)) : null,
    };
    (newFrame as any).serverFrameId = newFrameId();   // its identity, from the start (#405)
    s.frames.splice(idx + 1, 0, newFrame);
    s.versions[nid] = [{ id: 1, label: firstVerLabel(), type: 'empty', strokes: [], bgImage: null }];
    s.activeTab[nid] = 0;
    s.drawColor[nid] = COLORS[0];
    s.drawWidth[nid] = 6;
    s.drawEraser[nid] = false;
    addFrameToActiveGroup(nid, fid);
    addFrameToSortOrders(nid, fid);
    updateFrameBadge();
    renderAll();
    void flushSyncNow(); // duplicate frame
  } else if (action === 'draw') {
    fhTrack('draw_used', { strip: 'main' });
    openFullscreen(fid, 0, 'main', 'draw');
  } else if (action === 'write') {
    fhTrack('write_used', { strip: 'main' });
    f.strokes = f.strokes || [];
    const existing = f.strokes.find((st: any) => st.type === 'text');
    const curColor = existing ? existing.color : s.penColor || '#fff';
    openTextModal(existing ? existing.text || '' : '', curColor || '#fff').then((result) => {
      if (result !== null) {
        snapshotFrame(fid, 'main');
        const { text, color } = result;
        // THE CARD AS IT IS NOW (17 Oct, Roman): the box was open while his own
        // change came back from the server and the cards were rebuilt — the
        // text went onto the old card, which was no longer the one on screen.
        const lf = state().frames.find((x: any) => x.id === fid) ?? f;
        if (lf !== f) trace('write: the shot under the box was replaced while it was open — writing to the live one');
        lf.strokes = lf.strokes || [];
        const ex = lf.strokes.find((st: any) => st.type === 'text');
        state().drawColor[fid] = color;
        useStore.setState({ penColor: color });   // one pen (#336)
        if (ex) {
          if (text) {
            ex.text = text;
            ex.color = color;
          } else {
            lf.strokes = lf.strokes.filter((stk: any) => stk !== ex);
          }
        } else if (text) {
          lf.strokes.push({ type: 'text', text, color, x: 20, y: 50 });
        }
        if ((lf.strokes || []).length > 0) lf.drawMode = true;
        bumpRenderTick(); // Ensure Zustand subscriber fires → IDB save + dirty flag
      }
      const cs = state();
      if (cs.currentViewMode === 'grid3x2') {
        // div may be detached — find wrap by fid instead
        const cardWrap = document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
        const renderFn = (window as any).__fh_renderGrid3x2Card;
        if (cardWrap && renderFn) renderFn(cardWrap, fid);
        useStore.setState({ overviewAction: false });
      } else {
        // THE CARD AS IT IS NOW, ON SCREEN TOO (4 Nov, Roman): the text went
        // onto the live shot (above) but was drawn into `div` — the card from
        // when WRITE was pressed, which a pull in the meantime had replaced.
        // Drawn into a card nobody sees, the new text showed only at the next
        // rebuild, seconds later. Draw into the card that is on screen.
        const mdiv = div.isConnected ? div
          : (document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null) ?? div;
        renderMainFrame(mdiv, fid);
        const vdiv2 = document.querySelector(`.frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (vdiv2) renderVersionFrame(vdiv2, fid);
        scrollFrameIntoView(fid, 'main');
      }
      void flushSyncNow(); // FRM-15: write text stroke → OK
    });
  } else if (action === 'upload') {
    if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4' || s.currentViewMode === 'grid3x2') {
      if (!isMainEmpty(f)) {
        showConfirm('Are you sure you want to override the content inside the Main Frame?').then((ok) => {
          if (!ok) return;
          useStore.setState({ mainImgTarget: { fid, div, toVersion: false, fromOverview: true } });
          (document.getElementById('mainImgInput') as HTMLInputElement).click();
        });
        return;
      }
      useStore.setState({ mainImgTarget: { fid, div, toVersion: false, fromOverview: true } });
    } else {
      useStore.setState({ mainImgTarget: { fid, div, toVersion: !isMainEmpty(f) } });
    }
    (document.getElementById('mainImgInput') as HTMLInputElement).click();
  } else if (action === 'copy') {
    useStore.setState({
      stripClipboard: {
        bgImage: f.src || null,
        strokes: JSON.parse(JSON.stringify(f.strokes || [])),
        cropW: f.cropW,
        cropH: f.cropH,
      },
    });
    // toast removed
  } else if (action === 'paste') {
    if (!s.stripClipboard) {
      showToast('Nothing to paste');
      return;
    }
    const doPaste = () => {
      // THE SHOT AS IT IS NOW (14 Dec, full run 946, test 103). The question
      // "override the original frame?" stands open for as long as the person
      // takes — and a fetch landing meanwhile rebuilds the shots. The answer
      // then pasted onto the shot object from BEFORE the fetch, which was no
      // longer the one in the project: the log said "paste: … a picture", the
      // card kept its old picture, and nothing of the paste was left. The same
      // thing WRITE had on 17 Oct (above), cured the same way: look the shot
      // up again when the answer comes, and what is on the clipboard too.
      const lf = state().frames.find((x) => x.id === fid) ?? f;
      if (lf !== f) trace('paste: the shot under the question was replaced while it was open — pasting onto the live one');
      const clip = state().stripClipboard ?? s.stripClipboard!;
      snapshotFrame(fid, 'main');
      // A PASTE ONTO A SHOT'S OWN CARD GOES UP (13 Dec, Roman's iPhone: a picture
      // copied from a version and pasted onto shot 7 — "it didn't sync"). The
      // card showed the pasted picture, but it kept the server's name of the OLD
      // picture (r2Key). A picture that has such a name is never sent — the name
      // is sent — and the shot did not even count as changed. So the other
      // device kept the old picture, and this one would have shown it again at
      // the next start. The paste onto a VERSION has always let the old name go
      // (below, "Clear so sync uploads the pasted image"); this one did not.
      const hadServerPicture = !!lf.r2Key;
      lf.src = clip.bgImage || '';
      lf.r2Key = undefined;
      lf.strokes = JSON.parse(JSON.stringify(clip.strokes || []));
      lf.drawMode = lf.strokes.length > 0;
      if (lf.serverFrameId) markFrameDirty(lf.serverFrameId);
      bumpRenderTick();   // the watcher sees a change (the shot was changed in place)
      trace(`paste: onto shot ${state().frames.findIndex((x) => x.id === fid) + 1}'s own card — ${lf.src ? 'a picture' : 'no picture'}, ${lf.strokes.length} line(s)${hadServerPicture ? ' · the old picture\'s place on the server is let go, the pasted one goes up' : ''}`);
      // (the card on screen now — the one from when PASTE was pressed may be gone)
      const mdiv = div.isConnected ? div
        : (document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null) ?? div;
      renderMainFrame(mdiv, fid);
      const vdiv = document.querySelector(`.frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
      if (vdiv) renderVersionFrame(vdiv, fid);
      if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4' || s.currentViewMode === 'grid3x2') {
        if (s.currentViewMode === 'grid3x2') {
          const cw = document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
          if (cw) renderGrid3x2Card(cw, fid);
        } else {
          const ovRow = document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`) as HTMLElement | null;
          if (ovRow) { s.currentViewMode === 'grid4' ? renderGrid4Row(ovRow, fid) : renderOverviewRow(ovRow, fid); }
        }
      }
      void flushSyncNow(); // FRM-8: paste to main
    };
    if (f.src || (f.strokes && f.strokes.length > 0)) {
      showConfirm('Are you sure you want to override the original frame?').then((ok) => {
        if (ok) doPaste();
      });
      return;
    }
    doPaste();
  } else if (action === 'camera') {
    openCamera(fid, div, false, true);
  } else if (action === 'delete') {
    if (s.activeGroupId !== null) {
      // Inside a group: confirm, then remove frame from this group (frame stays in ALL)
      const currentGroupId = s.activeGroupId;
      showConfirm('Remove this frame and all its versions from this group?\nYou can still find the frame in group ALL.').then((ok) => {
        if (!ok) return;
        useStore.setState({ scrollHideGuard: Date.now() + 600 });
        removeFrameFromGroup(fid, currentGroupId);
        updateFrameBadge();
        renderAll();
      });
    } else {
      // ALL view: HIDE or permanent DELETE
      showDeleteChoice().then((choice) => {
        if (!choice) return;
        useStore.setState({ scrollHideGuard: Date.now() + 600 });
        if (choice === 'hide') {
          hideFrame(fid);
        } else {
          deleteFrameForGood(fid);
        }
      });
    }
    return;
  }
}

/**
 * DELETE A FRAME FOR GOOD — the body of the DELETE choice, lifted out so the
 * browser tests can reach it (#316).
 *
 * It used to live inside the modal's callback, which meant the only way to
 * delete a frame in a test was to write a second copy of it — and a copy drifts
 * from the original, so the test would go on passing after the real thing
 * changed. Same code, moved, one caller more.
 *
 * The order matters and is why this is worth keeping in one place: the
 * tombstones are recorded BEFORE the frame leaves the store, because once it is
 * gone there is nothing left to read its server id from.
 */
/**
 * RENAME A FRAME (#396).
 *
 * All three places that renamed a frame did this:
 *
 *     const currentF = state().frames.find(...);
 *     const result = await showLabelEdit(currentF.label);   // waits for you
 *     currentF.label = result;                              // writes to it
 *
 * The wait in the middle is the whole problem. While that box is open a push
 * can come back, and writing the ids into the store REPLACES every frame
 * object. So `currentF` is a frame that is no longer in the project, the new
 * name is written onto a discarded object, and nothing happens on screen at
 * all. Roman: made a frame, renamed it, closed the box, no new name — renamed
 * again and it stuck, because by then no push was in the air.
 *
 * There is already a comment about this trap in needs.ts, on a different
 * button: "the closure's `f` may be stale if a sync cycle replaced frame
 * objects". It was true here too.
 *
 * So the frame is found again by id, NOW, and replaced through the store rather
 * than written over in place. Stamping it here also gives the rename an honest
 * time of its own instead of waiting for the next autosave.
 */
export function renameFrame(fid: number, label: string): void {
  const s = state();
  const before = s.frames.find((f) => f.id === fid);
  // SAY IT OUT LOUD (#404). Three theories about this rename have been wrong,
  // so from here on the app reports what it did rather than being reasoned
  // about: which frame, what it was called, what it is called now, and whether
  // the server has ever heard of it.
  trace(`rename: frame ${fid} "${before?.label ?? '(gone)'}" -> "${label}"`
    + ` · ${before?.serverFrameId ? `id ${before.serverFrameId.slice(0, 6)}` : 'NO ID YET'}`);
  if (!before) return;   // deleted while the box was open
  useStore.setState({ frames: s.frames.map((f) => (f.id === fid ? { ...f, label } : f)) });
  stampChangedContent(getCurrentProject().projectId);
  markSomethingToSend();
  // WRITTEN TO THE DEVICE AT ONCE (Roman, 29 Oct: reload right after OK, name
  // gone). The device copy waits two seconds after the last change, for fast
  // actions; a rename is one action, and a reload inside those seconds — before
  // the push had finished, too — found the name nowhere.
  void saveLocalNow();
  void flushSyncNow();
}

/**
 * HIDE A FRAME — the body of the HIDE choice, lifted out so the browser tests
 * can reach it (#509). Exactly what the dialog did before.
 */
export function hideFrame(fid: number): void {
  const f = state().frames.find((x) => x.id === fid);
  if (!f) return;
  f.hidden = true;
  updateFrameBadge();
  renderAll();
  // The flag is flipped on the shot itself, not through the store, so nothing
  // tells the sync there is work to send. Until #509 the dialog's scroll guard
  // happened to — say it here, by right (#509).
  markSomethingToSend();
  void flushSyncNow(); // FRM-4: hide frame
}

/**
 * UN-HIDE A FRAME — what the Un-Hide button in the overview does, lifted out
 * for the same reason (#509). The button still redraws its own row afterwards.
 */
export function unhideFrame(fid: number): void {
  const f = state().frames.find((x) => x.id === fid);
  if (!f) return;
  f.hidden = false;
  updateFrameBadge();
  // Same flag, same reason — and this one had nothing raising it at all, so an
  // un-hide waited for the next unrelated change before it travelled (#509).
  markSomethingToSend();
  void flushSyncNow(); // un-hide frame
}

export function deleteFrameForGood(fid: number): void {
  const s = state();
  const idx = s.frames.findIndex((x) => x.id === fid);
  if (idx < 0) return;
  const f = s.frames[idx];
  recordTombstone('frame', f.serverFrameId);
  // Every synced version of it, across every strip, goes too.
  for (const stripId of Object.keys(s.stripVersions)) {
    const vers = s.stripVersions[stripId]?.[fid];
    if (!vers) continue;
    for (const v of vers) recordTombstone('version', v.serverVersionId);
  }
  // BEFORE the frame leaves the list, not after (#338). The story flow's breaks
  // are placed by position, so working out which ones sit below this frame needs
  // the frame still to be in it.
  removeFrameFromSortOrders(fid);
  s.frames.splice(idx, 1);
  delete s.versions[fid];
  delete s.activeTab[fid];
  delete s.drawColor[fid];
  updateFrameBadge();
  renderAll();
  void flushSyncNow(); // FRM-3: delete frame (tombstone recorded)
}

export function handleAction(action: string, fid: number, div: HTMLElement, fromCompare?: boolean, strip: StripType = 'ver'): void {
  const s = state();
  if (s.setupMode) return; // locked while setup bar is open
  const ai = getStripActiveTab(fid, strip);
  const vers = getStripVersions(fid, strip);
  const ver = vers[ai];
  const scrollId = stripScrollId(strip);

  function rerender() {
    // THE CARD ON SCREEN (4 Nov): `div` is the card from when the button was
    // pressed; a pull while a box was open replaces the cards, and drawing
    // into the old one shows nothing until the next rebuild. Find the live one.
    const vd = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
    const md = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
    if (fromCompare) {
      renderMainFrame(div.isConnected ? div : (md ?? div), fid);
      if (vd) renderVersionFrame(vd, fid, strip);
    } else {
      renderVersionFrame(div.isConnected ? div : (vd ?? div), fid, strip);
      if (md) renderMainFrame(md, fid);
    }
  }

  if (action === 'undo') {
    restoreFrame(fid, strip);
    rerender();
    void flushSyncNow(); // VER-13: undo on version
    return;
  }
  if (s.showText[fid]) {
    saveOpenTextEdits();
    saveOpenTableEdits();
    s.showText[fid] = null;
    const mdiv = document.querySelector(`.frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
    if (mdiv) renderMainFrame(mdiv, fid);
  }
  clearReorder();
  const wasDrawing = s.drawActive[fid] === strip;
  clearAllDrawActive();

  if (action === 'draw') {
    fhTrack('draw_used', { strip });
    openFullscreen(fid, ai, strip, 'draw');
  } else if (action === 'upload') {
    useStore.setState({ imgTarget: { fid, div, fromCompare, stripType: strip } });
    openLoadPicturesSheet();          // drop zone + the file picker (#527)
  } else if (action === 'camera') {
    openCamera(fid, div, !!fromCompare, false, strip);
  } else if (action === 'text') {
    fhTrack('write_used', { strip });
    ver.strokes = ver.strokes || [];
    const existing = ver.strokes.find((st: any) => st.type === 'text');
    const curColor = existing ? existing.color : s.penColor || '#fff';
    const wasOverview = s.overviewAction;
    openTextModal(existing ? existing.text || '' : '', curColor || '#fff').then((result) => {
      if (result !== null) {
        snapshotFrame(fid, strip);
        const { text, color } = result;
        // THE VERSION AS IT IS NOW (17 Oct, Roman — see the main WRITE above).
        const lv = liveVersionFor(fid, strip, ai, ver);
        if (lv !== ver) trace(`write: the ${strip} version under the box was replaced while it was open — writing to the live one`);
        lv.strokes = lv.strokes || [];
        const ex = lv.strokes.find((st: any) => st.type === 'text');
        state().drawColor[fid] = color;
        useStore.setState({ penColor: color });   // one pen (#336)
        if (ex) {
          if (text) {
            ex.text = text;
            ex.color = color;
          } else {
            lv.strokes = lv.strokes.filter((stk: any) => stk !== ex);
          }
        } else if (text) {
          lv.strokes.push({ type: 'text', text, color, x: 20, y: 50 });
        }
        if (lv.type === 'empty' && lv.strokes.length > 0) lv.type = 'drawing';
        bumpRenderTick(); // Ensure Zustand subscriber fires → IDB save + dirty flag
      }
      rerender();
      if (wasOverview) {
        if (s.currentViewMode === 'grid3x2') {
          const cw = document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
          if (cw) renderGrid3x2Card(cw, fid);
        } else {
          const ovRow = document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`) as HTMLElement | null;
          if (ovRow) { s.currentViewMode === 'grid4' ? renderGrid4Row(ovRow, fid) : renderOverviewRow(ovRow, fid); }
        }
        useStore.setState({ overviewAction: false });
      } else {
        scrollFrameIntoView(fid, strip);
      }
      void flushSyncNow(); // VER-6: write text on version → OK
    });
  } else if (action === 'copy') {
    const f = state().frames.find((fr) => fr.id === fid) || ({ cropW: undefined, cropH: undefined } as any);
    useStore.setState({
      stripClipboard: {
        bgImage: ver.bgImage || null,
        strokes: JSON.parse(JSON.stringify(ver.strokes || [])),
        cropW: f.cropW,
        cropH: f.cropH,
      },
    });
  } else if (action === 'paste') {
    if (!s.stripClipboard) {
      showToast('Nothing to paste');
      return;
    }
    snapshotFrame(fid, strip);
    if (s.overviewAction) {
      ver.type = s.stripClipboard.bgImage ? 'upload' : 'drawing';
      ver.strokes = JSON.parse(JSON.stringify(s.stripClipboard.strokes || []));
      ver.bgImage = s.stripClipboard.bgImage || null;
      ver.r2Key = undefined; // Clear so sync uploads the pasted image
      rerender();
    } else {
      // If the current version is empty, paste INTO it instead of creating a new one
      if (ver && ver.type === 'empty') {
        ver.type = s.stripClipboard.bgImage ? 'upload' : 'drawing';
        ver.strokes = JSON.parse(JSON.stringify(s.stripClipboard.strokes || []));
        ver.bgImage = s.stripClipboard.bgImage || null;
        ver.r2Key = undefined; // Clear so sync uploads the pasted image
      } else {
        const allVers = getStripVersions(fid, strip);
        const n = allVers.length + 1;
        const newVer = {
          id: n,
          label: `v${n}`,
          type: (s.stripClipboard.bgImage ? 'upload' : 'drawing') as 'upload' | 'drawing',
          strokes: JSON.parse(JSON.stringify(s.stripClipboard.strokes || [])),
          bgImage: s.stripClipboard.bgImage || null,
        };
        addNewStripVersion(fid, strip, newVer);
      }
      if (fromCompare) setStripCrossCompare(fid, strip, getStripActiveTab(fid, strip));
      rerender();
    }
    void flushSyncNow(); // VER-8: paste to version
  } else if (action === 'clear') {
    showVersionChoice().then((choice) => {
      if (!choice) return;
      useStore.setState({ scrollHideGuard: Date.now() + 600 });
      if (choice === 'hide') {
        ver.hidden = true;
        if (s.ovExpandedFid === fid) useStore.setState({ ovExpandedFid: null });
        if (s.drawActive[fid]) {
          s.drawActive[fid] = null;
          s.drawEraser[fid] = false;
        }
        const allVers = getStripVersions(fid, strip);
        const curIdx = allVers.indexOf(ver);
        if (curIdx >= 0) {
          allVers.splice(curIdx, 1);
          let lastVisible = -1;
          for (let i = allVers.length - 1; i >= 0; i--) {
            if (!allVers[i].hidden) {
              lastVisible = i;
              break;
            }
          }
          allVers.splice(lastVisible + 1, 0, ver);
          const visibleIdx = allVers.findIndex((v) => !v.hidden);
          followVersion(fid, strip, visibleIdx >= 0 ? visibleIdx : 0);
        }
        relabelStripVersions(fid, strip);
        rerender();
        if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4' || s.currentViewMode === 'grid3x2') {
          const row = document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`) as HTMLElement | null;
          if (row) { s.currentViewMode === 'grid4' ? renderGrid4Row(row, fid) : renderOverviewRow(row, fid); }
        }
        void flushSyncNow(); // VER-9: hide version
      } else {
        // Record tombstone BEFORE removing from state
        recordTombstone('version', ver.serverVersionId);
        snapshotFrame(fid, strip);
        const allVers = getStripVersions(fid, strip);
        const curIdx = allVers.indexOf(ver);
        if (curIdx >= 0) allVers.splice(curIdx, 1);
        if (allVers.length === 0) allVers.push({ id: 1, label: 'v1', type: 'empty', strokes: [], bgImage: null });
        // Both pointers — the strip's own and the cross-swiped main card's.
        versionRemoved(fid, strip, curIdx >= 0 ? curIdx : getStripActiveTab(fid, strip));
        relabelStripVersions(fid, strip);
        // THE DELETION TRAVELS WHATEVER THE SCREEN DOES (30 Nov): a redraw that
        // threw used to take the send down with it.
        try { rerender(); } catch (e) { trace(`delete version: the redraw failed (${(e as Error)?.message ?? e}) — whole screen redrawn`); renderAll(); }
        if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4' || s.currentViewMode === 'grid3x2') {
          const row = document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`) as HTMLElement | null;
          if (row) { s.currentViewMode === 'grid4' ? renderGrid4Row(row, fid) : renderOverviewRow(row, fid); }
        }
        void flushSyncNow(); // VER-10: delete version (tombstone recorded)
      }
    });
    return;
  }
}

/** Where the last captured picture landed — the frame itself, or one version
 *  of one strip (6 Nov: the native camera's real photo replaces the live frame
 *  there a second later, whatever is on screen by then). */
export let lastCaptureLanding: { fid: number; main: boolean; strip: StripType; version: Version | null } | null = null;

export function applyCapturedImage(dataURL: string, target: any): void {
  const s = state();
  const { fid, fromCompare, fromMain } = target;
  const strip: StripType = target.stripType || 'ver';
  const scrollId = stripScrollId(strip);
  // THE CARD ON SCREEN NOW, not the one remembered when CAM was pressed (25
  // Oct, Roman: "it shows the last version card, and after a while the new
  // photo"). Pulls redraw the cards all the time; by the time the photo lands
  // the remembered element is often off the page, so the photo was drawn into
  // a card nobody saw until the next redraw built it from the store.
  const liveDiv = (fromMain || fromCompare
    ? document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`)
    : document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`)) as HTMLElement | null;
  const div: HTMLElement = (liveDiv && liveDiv.isConnected ? liveDiv : target.div) as HTMLElement;
  if (div !== target.div) trace('camera: the card was redrawn meanwhile — landing on the one on screen');
  // The CAM button was pressed ON the card, so the card is on screen already.
  // The page must therefore not move at all. Remember where it is and put it
  // back, because re-rendering the card changes its height for a moment.
  snapshotFrame(fid, fromMain ? 'main' : strip);
  let capturedToVersion = false;
  if (fromMain) {
    const f = s.frames.find((fr) => fr.id === fid);
    if (f && isMainEmpty(f)) {
      f.src = dataURL;
      f.drawMode = false;
      lastCaptureLanding = { fid, main: true, strip, version: null };
      const md = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
      if (md) renderMainFrame(md, fid);
    } else {
      capturedToVersion = true;
      const t = autoNewStripVersionIfNeeded(fid, strip);
      t.type = 'upload';
      t.bgImage = dataURL;
      t.r2Key = undefined; // Clear so sync uploads the new image
      lastCaptureLanding = { fid, main: false, strip, version: t };
      if (s.currentViewMode === 'main') {
        // Show captured version inline in main card (cross-compare)
        s.crossCompare[fid] = getStripActiveTab(fid, strip);
        s.crossCompareStrip[fid] = strip;
      }
      const md = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
      if (md) renderMainFrame(md, fid);
      const vd = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
      if (vd) renderVersionFrame(vd, fid, strip);
    }
  } else if (fromCompare) {
    capturedToVersion = true;
    const t = autoNewStripVersionIfNeeded(fid, strip);
    t.type = 'upload';
    t.bgImage = dataURL;
    t.r2Key = undefined; // Clear so sync uploads the new image
    lastCaptureLanding = { fid, main: false, strip, version: t };
    setStripCrossCompare(fid, strip, getStripActiveTab(fid, strip));
    // THE MAIN CARD GOES TO THE NEW VERSION (18 Nov, Roman's iPhone: main strip, the card
    // showing a version, CAM — "it stays on the last shot version instead of showing the
    // new"). CAM pressed on a main card that shows a version lands here. The line above
    // moves the STRIP's own pointer; the main card reads another one (crossCompare), and
    // that one stayed on the version shown before — so the new photo was made, and the
    // card went on showing the old one. Both pointers move now.
    s.crossCompare[fid] = getStripActiveTab(fid, strip);
    s.crossCompareStrip[fid] = strip;
    renderMainFrame(div, fid);
    const vd = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
    if (vd) renderVersionFrame(vd, fid, strip);
  } else {
    capturedToVersion = true;
    const t = autoNewStripVersionIfNeeded(fid, strip);
    t.type = 'upload';
    t.bgImage = dataURL;
    t.r2Key = undefined; // Clear so sync uploads the new image
    lastCaptureLanding = { fid, main: false, strip, version: t };
    // THE CARD SHOWS THE PHOTO JUST TAKEN (25 Oct, Roman, fittings): the new
    // version is the active one, but a card that was cross-showing main kept
    // showing main. The cross pointer is cleared, so the card turns to it.
    setStripCrossCompare(fid, strip, -1);
    renderVersionFrame(div, fid, strip);
    const nai = getStripActiveTab(fid, strip);
    const cvsPfx = `cvs_${strip}_${fid}_${nai}`;
    const vcvs = div.querySelector(`#${cvsPfx}`) as HTMLCanvasElement | null;
    if (vcvs) drawFit(vcvs, dataURL);
  }
  trace(`camera: landed on the card (shot ${s.frames.findIndex((fr) => fr.id === fid) + 1}${capturedToVersion ? `, ${strip} ${getStripActiveTab(fid, strip) + 1}` : ', main'})`
    // …and what the MAIN card of this shot shows now, and from where CAM was pressed (18 Nov)
    + ` · the main card shows ${(s.crossCompare[fid] ?? -1) >= 0 ? `${s.crossCompareStrip[fid] || 'ver'} ${(s.crossCompare[fid] ?? -1) + 1}` : 'its own picture'} · CAM from ${fromMain ? 'the main card' : fromCompare ? 'the main card showing a version' : 'a version card'} · view ${s.currentViewMode}`);
  useStore.setState({ centerFid: String(fid) });
  // If fullscreen overlay is open, refresh it instead of strip DOM
  if (s.fsOverlayActive && s.fsOverlayActive.fid === fid) {
    window.dispatchEvent(new Event('fs-refresh'));
  }
  if (s.currentViewMode === 'grid3x2') {
    // After camera capture in grid3x2, switch card to show the captured version
    // (unless image went directly to an empty main canvas)
    if (capturedToVersion) {
      s.crossCompare[fid] = getStripActiveTab(fid, strip as StripType);
    }
    const cw = document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
    if (cw) renderGrid3x2Card(cw, fid);
  } else if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4') {
    const ovRow = document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`) as HTMLElement | null;
    if (ovRow) { s.currentViewMode === 'grid4' ? renderGrid4Row(ovRow, fid) : renderOverviewRow(ovRow, fid); }
  }
  useStore.setState({ overviewAction: false });
  clearCameraTarget();
  // The shot just taken — the view follows it if the device is held the other
  // way now (camera.ts).
  (window as any)._camLandFid = String(fid);
  const turned = cameraSessionEnd();
  // No centring anywhere: the card was on screen when CAM was pressed, so
  // moving the page only costs the user their bearings. Hold the position
  // across the re-render instead.
  markAppScroll();
  // Bring the bars back properly (the detail bar needs repositioning, not just
  // its class removed) so you can still see which strips you are in.
  showBarsNow();
  // BACK WHERE IT WAS (29 Oct, Roman: "do not move the screen — give the photo
  // back to exactly the same position at which it was taken"). The card the
  // photo landed in — found by the shot's id, in the strip where CAM was
  // pressed — is put back at the height on the screen it had when CAM was
  // pressed. Without a turn that is no movement at all. After a turn the screen
  // has another shape: if that height is now below the screen, the card stops
  // at the bottom edge, still to be seen.
  // the card of this shot that is ON SCREEN — in the SHOT view on the iPhone the
  // version card exists but is hidden (run 534: put-back never ran there)
  const landedCard = (): HTMLElement | null => {
    const cands = [
      capturedToVersion ? `#${scrollId} .frame-card[data-vfid="${fid}"]` : '',
      `#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`,
      `#mainScroll .frame-card[data-mfid="${fid}"]`,
      `#${scrollId} .frame-card[data-vfid="${fid}"]`,
    ].filter(Boolean);
    for (const q of cands) {
      const el = document.querySelector(q) as HTMLElement | null;
      if (el && el.offsetParent && el.getBoundingClientRect().height > 0) return el;
    }
    return null;
  };
  const scrollerOf = (el: HTMLElement): HTMLElement | null => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const o = getComputedStyle(n).overflowY;
      if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 4) return n;
    }
    return null;
  };
  // TURNED WHILE THE CAMERA WAS OPEN: THE CARD GOES TO THE MIDDLE (9 Dec, Roman's
  // iPhone: "the card you press should go to the same position, or middle when you
  // turn the device"). The same height on a screen of another shape is another
  // place — his log: "wanted top 31 … now 32" of 645, the card up at the edge.
  // Not turned: exactly where it stood, as before (29 Oct).
  const heldTheOtherWay = cameraTurnedSinceCam();
  const putBack = () => {
    const el = landedCard();
    if (!el || target.cardTop == null) { trace(`camera: card back in place — ${!el ? 'no card of this shot on screen' : 'no place was noted at CAM'}`); return; }
    const r = el.getBoundingClientRect();
    const want = heldTheOtherWay
      ? Math.max(0, (window.innerHeight - r.height) / 2)
      : Math.max(0, Math.min(target.cardTop, window.innerHeight - Math.min(r.height, window.innerHeight)));
    const move = Math.round(r.top - want);
    if (Math.abs(move) < 1) return;
    const sc = scrollerOf(el);
    if (sc) sc.scrollTop += move; else window.scrollBy(0, move);
    const after = Math.round(el.getBoundingClientRect().top);
    trace(`camera: card ${heldTheOtherWay ? 'to the middle (the device was turned while the camera was open)' : 'back in place'} (remembered as the middle card: ${state().centerFid ?? 'none'}, this card: ${fid}) — wanted top ${Math.round(want)} (card ${Math.round(r.height)} px tall, screen ${window.innerHeight}), was ${Math.round(r.top)}, moved ${move} in ${sc ? (sc.id || sc.className.split(' ')[0] || 'a column') : 'the page'}, now ${after}`);
  };
  // AFTER the bars are back (run 533: placed before showBarsNow, the bars then
  // pushed the card down by their own height — 135 px on the iPad, 43 on the iPhone).
  // The VIEW changed because the device is held the other way than at CAM
  // (iPad 3x2 → portrait): the turn rule brings this shot on screen itself.
  if (!turned) {
  putBack();
  // The new layout may still change size (cards redrawn in the new width after
  // a turn): watched, not timed — the card is put back again only when sizes
  // really change, and the person's first touch or scroll ends it at once.
  {
    let quiet = 0;
    const ro = new ResizeObserver(() => { putBack(); clearTimeout(quiet); quiet = window.setTimeout(stop, 250); });
    const stop = () => { ro.disconnect(); clearTimeout(quiet);
      window.removeEventListener('touchstart', stop); window.removeEventListener('wheel', stop); };
    window.addEventListener('touchstart', stop, { passive: true, once: true });
    window.addEventListener('wheel', stop, { passive: true, once: true });
    requestAnimationFrame(() => {
      putBack();
      requestAnimationFrame(putBack);   // the bars settle their place in the next frame
      const col = document.querySelector('.columns') as HTMLElement | null; if (col) ro.observe(col);
      const ov = document.getElementById('overviewScroll'); if (ov) ro.observe(ov);
      const el = landedCard(); if (el) ro.observe(el);
      quiet = window.setTimeout(stop, 250);
    });
  }
  }
  void flushSyncNow(); // FRM-17/VER-14: camera capture → snap

  // Zoom-out animation: image zooms from full-screen down to target card
  // Skip when fullscreen overlay is open (camera from 3x2 fullscreen refreshes in place)
  if (s.fsOverlayActive) return;
  // THE NATIVE CAMERA COVERS THE PAGE (6 Nov): while it does, the page's frame clock
  // (requestAnimationFrame) does not tick — so the copy is placed at once and the
  // shrink is started by a plain timer, not a frame.
  // THE PICTURE BOX WAS TAPPED: NO MOVE (17 Nov, Roman: "we want to go to MAX right away
  // without any disturbance") — the shots are on their cards and the MAX view opens.
  if (target.noMove) return;
  const onFrame = target.startRect ? (fn: () => void) => fn() : requestAnimationFrame;
  onFrame(() => {
    let targetEl: HTMLElement | null = null;
    if (s.currentViewMode === 'grid3x2') {
      targetEl = document.querySelector(`.grid3x2-card-wrap[data-g3fid="${fid}"] .canvas-wrap`) as HTMLElement | null;
    } else if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4') {
      // THE VERSIONS VIEW HAS ITS OWN CARDS (10 Dec, Roman in the app: "where is the
      // animation after pressing DONE on cam? … it's missing in VERSIONS view").
      // This looked for the shot's cards of the strip views — which are in the page
      // there, unseen, and measure nothing — so the move was given up without a
      // word and the photo simply stood in its card. In the row of the shot: the
      // version the photo landed in, when that card is in sight; else the shot's
      // own picture at the left of the row.
      const row = document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`) as HTMLElement | null;
      if (row) {
        if (capturedToVersion) {
          const vi = getStripActiveTab(fid, strip);
          const v = row.querySelector(`.frame-card[data-ovfid="${fid}"][data-ovi="${vi}"] .canvas-wrap`) as HTMLElement | null;
          const r = v && v.offsetParent ? v.getBoundingClientRect() : null;
          if (v && r && r.width > 0 && r.right > 0 && r.left < window.innerWidth && r.bottom > 0 && r.top < window.innerHeight) targetEl = v;
        }
        if (!targetEl) targetEl = row.querySelector('.canvas-wrap') as HTMLElement | null;
      }
      if (!targetEl) trace(`camera: no card of shot ${s.frames.findIndex((fr) => fr.id === fid) + 1} found in the VERSIONS view to travel to`);
    } else if (fromMain && !capturedToVersion) {
      // Photo went directly to main (empty main frame)
      targetEl = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"] .canvas-wrap`) as HTMLElement | null;
    } else {
      // Photo went to version strip — but if strip card isn't visible, target main instead
      const verEl = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"] .canvas-wrap`) as HTMLElement | null;
      if (verEl && verEl.offsetParent) {
        const vr = verEl.getBoundingClientRect();
        if (vr.width > 0 && vr.top < window.innerHeight && vr.bottom > 0) {
          targetEl = verEl;
        }
      }
      // Fallback to main frame card (single-strip main view, portrait mode)
      if (!targetEl) {
        targetEl = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"] .canvas-wrap`) as HTMLElement | null;
      }
    }
    // (said, not silent — the move was given up here without a word in VERSIONS)
    if (!targetEl) { trace('camera: the picture does not travel — no card found for it in this view'); return; }
    let tr = targetEl.getBoundingClientRect();
    if (tr.width === 0 || tr.height === 0) { trace(`camera: the picture does not travel — its card measures nothing in the ${s.currentViewMode} view`); return; }
    const vw = window.innerWidth, vh = window.innerHeight;

    const thumb = document.createElement('img');
    thumb.src = dataURL;
    const sr = target.startRect as { left: number; top: number; width: number; height: number } | undefined;
    if (sr) {
      // THE NATIVE CAMERA — THE AGREED MOVE (Roman, 6 Nov, 18:00): after the frozen moment
      // the copy starts at 95% of the screen, centred, full brightness; moves towards the
      // card where it is AT THAT MOMENT (the page is put back ~140 px after the landing,
      // so the card is measured again at the start); the fade runs from the middle of
      // the move to 0% exactly at the landing — at that instant only the card's own
      // picture is there. Drawn by the graphics chip (a transform), and driven by the
      // Web Animations API, because a CSS transition's fade did not run on the phone.
      //
      // IT STARTS WHERE THE FRAME STOOD ON THE CAMERA SCREEN (Roman, 11 Nov). On 6 Nov
      // the camera's picture filled the screen, so "95 % of the screen" was nearly the
      // frozen shot itself. Since the island (11 Nov) the picture begins beside the
      // island and ends at the frame — smaller than the screen and off to one side —
      // and between the frozen shot and the move it JUMPED UP to 95 % of the screen,
      // stretched to the screen's shape: "suddenly the picture was full screen". The
      // camera says where its frame lay (points = CSS px here); the copy starts on
      // exactly that rectangle, in that size and shape. Only when the camera sent
      // nothing usable does it fall back to the 95 %.
      const usable = sr.width > 40 && sr.height > 40 && sr.left > -2 && sr.top > -2
        && sr.left + sr.width < vw + 2 && sr.top + sr.height < vh + 2;
      const startW = usable ? sr.width : vw * 0.95, startH = usable ? sr.height : vh * 0.95;
      const start0 = usable ? { left: sr.left, top: sr.top, width: startW, height: startH }
        : { left: (vw - startW) / 2, top: (vh - startH) / 2, width: startW, height: startH };
      // THE PICTURE KEEPS ITS OWN SHAPE ALL THE WAY (Roman, 11 Nov, his log: 2.0 into a
      // 2:1 card was right; 2.39 and 4:3 "showed the full screen and then zoomed out").
      // The copy was a box in the CARD's shape, filled with the picture and then
      // stretched to the start — fine while both had the same shape, and a picture
      // pulled out of shape by up to half when the ratio was another one. Now the box
      // has the PICTURE's shape: it starts as the frame stood on the camera, and it ends
      // sitting whole inside the card (where it has faded to nothing anyway).
      const shape = usable ? sr.width / sr.height : 0;
      const inside = (c: { left: number; top: number; width: number; height: number }) => {
        if (!shape) return { left: c.left, top: c.top, width: c.width, height: c.height };
        const w = c.width / c.height > shape ? c.height * shape : c.width;
        const h = w / shape;
        return { left: c.left + (c.width - w) / 2, top: c.top + (c.height - h) / 2, width: w, height: h };
      };
      const first = inside(tr);
      thumb.style.cssText = `position:fixed;z-index:100000;pointer-events:none;object-fit:cover;` +
        `left:${first.left}px;top:${first.top}px;width:${first.width}px;height:${first.height}px;border-radius:0;opacity:1;` +
        `transform-origin:0 0;transform:translate(${start0.left - first.left}px,${start0.top - first.top}px) scale(${startW / first.width},${startH / first.height});will-change:transform,opacity;`;
      // BLACK BEHIND IT, AS ON THE CAMERA (Roman, 11 Nov, his recording): when the
      // camera screen went, the picture stood on the bare app — its bars and cards
      // around it, "see-through … super weird". The screen behind the picture is
      // black now, as it was on the camera, and that black fades out over the whole
      // move, from its first instant; the picture itself fades from halfway.
      const shade = document.createElement('div');
      shade.style.cssText = 'position:fixed;inset:0;z-index:99999;pointer-events:none;background:#000;opacity:1;will-change:opacity;';
      document.body.appendChild(shade);
      document.body.appendChild(thumb);
      void thumb.offsetWidth;
      (window as any).__fh_startShrink = () => {
        (window as any).__fh_startShrink = undefined;
        const now = targetEl!.getBoundingClientRect();
        const to = inside((now.width > 0 && now.height > 0) ? now : tr);
        thumb.style.left = `${to.left}px`; thumb.style.top = `${to.top}px`;
        thumb.style.width = `${to.width}px`; thumb.style.height = `${to.height}px`;
        const from = `translate(${start0.left - to.left}px,${start0.top - to.top}px) scale(${startW / to.width},${startH / to.height})`;
        thumb.style.transform = from;
        void thumb.offsetWidth;
        const MOVE_MS = 300;     // Roman, 11 Nov (was 500)
        const t0 = Date.now();
        const anim = thumb.animate(
          [
            { transform: from, opacity: 1, offset: 0 },
            { opacity: 1, offset: 0.5, easing: 'linear' },
            { transform: 'translate(0px,0px) scale(1,1)', opacity: 0, offset: 1 },
          ],
          { duration: MOVE_MS, easing: 'ease-in', fill: 'forwards' },
        );
        shade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOVE_MS, easing: 'linear', fill: 'forwards' });
        anim.onfinish = () => {
          trace(`camera: shrink moved for ${Date.now() - t0} ms, from ${Math.round(startW)}×${Math.round(startH)} at ${Math.round(start0.left)},${Math.round(start0.top)} (${usable ? 'the frame on the camera screen' : '95% of the screen'}) to ${Math.round(to.width)}×${Math.round(to.height)} at ${Math.round(to.left)},${Math.round(to.top)}`);
          thumb.remove(); shade.remove();
        };
        setTimeout(() => { thumb.remove(); shade.remove(); }, MOVE_MS + 600);
      };
      setTimeout(() => (window as any).__fh_startShrink?.(), 1500);   // never stuck, whatever the camera says
      return;
    }
    // Place thumb at target card position, scaled up to fill screen
    const scaleX = vw / tr.width;
    const scaleY = vh / tr.height;
    const scale = Math.max(scaleX, scaleY);
    thumb.style.cssText = `position:fixed;z-index:100000;pointer-events:none;object-fit:cover;` +
      `left:${tr.left}px;top:${tr.top}px;width:${tr.width}px;height:${tr.height}px;` +
      `transform-origin:center center;transform:scale(${scale});border-radius:0;opacity:0.85;`;
    document.body.appendChild(thumb);

    // Animate zoom-out to card
    requestAnimationFrame(() => { requestAnimationFrame(() => {
      thumb.style.transition = 'transform 0.28s ease-in, opacity 0.28s ease-in, border-radius 0.28s ease-in';
      thumb.style.transform = 'scale(1)';
      thumb.style.borderRadius = '4px';
      thumb.style.opacity = '0';
      setTimeout(() => thumb.remove(), 320);
    }); });
  });
}

// Wire up the camera capture pipeline → applyCapturedImage
setOnCapturedImage(applyCapturedImage);

/** THE SECOND STEP OF THE LANDING (6 Nov, Roman): the camera's live frame went
 *  onto the card at the shutter (applyCapturedImage, with awaitingPhoto set by
 *  camera.ts); a second later the real 2400 px photo arrives and replaces it on
 *  the SAME frame or version — found by the objects remembered at the landing,
 *  not by what is on screen, so a turn, a scroll or a strip change in between
 *  does not matter. Strokes drawn meanwhile live beside the picture and stay.
 *  Only now is the picture uploaded (the live frame never was). */
export function applyFinalPhoto(landing: { fid: number; main: boolean; strip: StripType; version: Version | null; mainCopy?: string }, dataURL: string): void {
  const s = state();
  const f = s.frames.find((fr) => fr.id === landing.fid);
  if (!f) { trace('camera: the shot of the live frame is gone — real photo dropped'); return; }
  if (landing.main) {
    f.src = dataURL;
    f.r2Key = undefined;
    f.awaitingPhoto = false;
  } else if (landing.version) {
    landing.version.bgImage = dataURL;
    landing.version.r2Key = undefined;
    landing.version.awaitingPhoto = false;
    // …and the copy on the main card gets the real photo too (19 Nov) — if it still
    // is that copy: a picture put there since is not touched.
    if (landing.mainCopy && f.src === landing.mainCopy) {
      f.src = dataURL;
      f.r2Key = undefined;
      f.awaitingPhoto = false;
      landing.mainCopy = dataURL;
    }
  } else return;
  const fid = landing.fid;
  const md = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
  if (md) renderMainFrame(md, fid);
  if (!landing.main) {
    const vd = document.querySelector(`#${stripScrollId(landing.strip)} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
    if (vd) renderVersionFrame(vd, fid, landing.strip);
  }
  if (s.currentViewMode === 'grid3x2') {
    const cw = document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
    if (cw) renderGrid3x2Card(cw, fid);
  } else if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4') {
    const ovRow = document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`) as HTMLElement | null;
    if (ovRow) { s.currentViewMode === 'grid4' ? renderGrid4Row(ovRow, fid) : renderOverviewRow(ovRow, fid); }
  }
  if (s.fsOverlayActive && s.fsOverlayActive.fid === fid) window.dispatchEvent(new Event('fs-refresh'));
  bumpRenderTick();
  // THE REAL PHOTO MUST GO UP (6 Nov, Roman's log 16:46: it landed while a push was in
  // the air, the push was refused and nothing asked again — "nothing changed — not
  // sending", then silence). Marked as work by hand, asked now, and asked again
  // after the push in the air has had its time.
  markSomethingToSend();
  void flushSyncNow();
  window.setTimeout(() => void flushSyncNow(), 3000);
  window.setTimeout(() => void flushSyncNow(), 8000);
}
setOnFinalPhoto(applyFinalPhoto);

/** A SHOT OF A SERIES THAT LANDS WITHOUT THE MOVE (17 Nov, Roman: "the first on an
 *  empty card becomes the main picture, the rest V1, V2 …; if the first lands on
 *  V3, the next is V4"). The same rule as applyCapturedImage — an empty main card
 *  takes it when the camera was opened from there, otherwise the strip's empty
 *  version on screen, otherwise a new version — but nothing is drawn and nothing
 *  moves: the last shot of the series goes through applyCapturedImage and draws
 *  the cards, with these already in them. */
export function landSeriesShotQuietly(dataURL: string, target: any): { fid: number; main: boolean; strip: StripType; version: Version | null; mainCopy?: string } | null {
  const s = state();
  const fid = target.fid as number;
  const strip: StripType = target.stripType || 'ver';
  const f = s.frames.find((fr) => fr.id === fid);
  if (!f) return null;
  if (target.fromMain && isMainEmpty(f) && !target.mainGetsCopy) {
    f.src = dataURL;
    f.r2Key = undefined;
    f.drawMode = false;
    return { fid, main: true, strip, version: null };
  }
  // (two or more from an empty main card, 19 Nov: this one is a version AND its
  // picture is copied onto the main card — the same picture, one file on the server)
  const copyToMain = !!target.mainGetsCopy && !!target.fromMain && isMainEmpty(f);
  const t = autoNewStripVersionIfNeeded(fid, strip);
  t.type = 'upload';
  t.bgImage = dataURL;
  t.r2Key = undefined;
  if (copyToMain) {
    f.src = dataURL;
    f.r2Key = undefined;
    f.drawMode = false;
    return { fid, main: false, strip, version: t, mainCopy: dataURL };
  }
  return { fid, main: false, strip, version: t };
}
setOnSeriesShot(landSeriesShotQuietly);

/**
 * A CAMERA SERIES THAT WAS NEVER LANDED (18 Nov, Roman: "never lose work").
 *
 * The app was closed, or thrown out by iOS, while the camera was open with shots
 * in it. Each of those shots was filed on the device the moment it was taken
 * (picStore, keepSeriesShot), with a note saying whose they are. A start that
 * finds the note — and has that very project and shot open — puts the shots on
 * the card as the landing would have: the first onto an empty main card if the
 * camera was opened from there, the rest as versions. A picture the card already
 * has (the app went down AFTER the landing, before the note was cleared) is not
 * put there twice. Called by the start, once the project is on the screen — and
 * when a project is opened from the list, for a series that was left waiting for it.
 */
export async function recoverCameraSeries(atStart = true): Promise<void> {
  const { readSeriesNotes, forgetSeriesNote, getPicture } = await import('./picStore');
  const notes = readSeriesNotes();
  if (!notes.length) return;
  const { localProjectId } = await import('./currentProject');
  const cp = getCurrentProject();
  let putAll = 0;
  for (const note of notes) {
    const names = note.names.filter(Boolean);
    const sameProject = (!!note.project && cp.projectId === note.project) || (!note.project && !cp.projectId && note.localProject === localProjectId());
    if (!names.length) { forgetSeriesNote(note); continue; }
    if (Date.now() - note.at > 7 * 24 * 3600_000) { trace(`camera: a series of ${names.length} shot(s) noted more than a week ago — let go`); forgetSeriesNote(note); continue; }
    if (!sameProject) { if (!note.landedAt) trace(`camera: ${names.length} shot(s) of a series wait on this device for another project — kept until that project is the open one`); continue; }
    // A series that DID land is only looked at by a start (the app may have gone down
    // before its save was written). A project opened from the list was saved when it
    // was left, and its pictures are still arriving — nothing to compare with yet.
    if (note.landedAt && !atStart) { if (Date.now() - note.landedAt > 60_000) forgetSeriesNote(note); continue; }
    const s = state();
    const f = s.frames.find((fr) => (!!note.frame && fr.serverFrameId === note.frame) || fr.id === note.fid);
    if (!f) { trace(`camera: ${names.length} shot(s) of a series wait on this device, but their shot is no longer in the project — kept`); continue; }
    const strip = (note.strip || 'ver') as StripType;
    const has = (src: string): boolean => f.src === src || getStripVersions(f.id, strip).some((v) => v.bgImage === src);
    let put = 0, there = 0, missing = 0;
    // (the landing's own rule, 19 Nov: two or more from an empty main card are all
    // versions, the first copied onto the main card)
    const target = { fid: f.id, stripType: strip, fromMain: note.fromMain, mainGetsCopy: !!note.fromMain && isMainEmpty(f) && names.length >= 2 };
    for (const name of names) {
      const src = await getPicture(name);
      if (!src) { missing++; continue; }
      if (has(src)) { there++; continue; }
      if (landSeriesShotQuietly(src, target)) put++;
    }
    forgetSeriesNote(note);
    if (put === 0) { trace(`camera: the series noted on this device was already on its card (${there} of ${names.length}${missing ? `, ${missing} not found` : ''}) — nothing to do`); continue; }
    putAll += put;
    trace(`camera: ${put} shot(s) of a series that never landed are put on shot ${s.frames.indexOf(f) + 1} now (the app was closed while the camera was open)${there ? ` · ${there} were there already` : ''}${missing ? ` · ${missing} NOT FOUND on this device` : ''}`);
  }
  if (!putAll) return;
  (window as any).__fh_renderAll?.();
  bumpRenderTick();
  markSomethingToSend();
  void flushSyncNow();
}
(window as any).__fh_recoverCameraSeries = recoverCameraSeries;
setLastLandingReader(() => lastCaptureLanding);
