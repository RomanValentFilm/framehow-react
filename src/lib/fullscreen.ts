// Fullscreen overlay (desktop/tablet only) — opens a frame or version
// in a large overlay with the same drawing toolbar.

import { COLORS, state, useStore, bumpRenderTick } from '../store/state';
import { openLoadPicturesSheet } from './loadPictures';
import type { StripType, Stroke } from '../store/state';
import { drawToolbarHTML, starHTML, toggleStar, setVersionStars, getStripVersions, stripTabPrefix, stripScrollId, ensureStripVersions, getStripActiveTab, setStripActiveTab, versionRemoved, addNewStripVersion, relabelStripVersions, revealActiveVersionTab, followVersion, liveVersionFor } from './helpers';
import { restoreCanvas, restoreMainCanvas, setupDrawing, setupMainDrawing, snapshotFrame } from './drawing';
import type { PenStep } from './drawing';
import { resetToolbarState } from './view';
import { stampChangedContent } from './changeStamps';
import { trace } from './syncTrace';
import { flushSyncNow, markFrameDirty } from './currentProject';
import { recordTombstone } from './accountFlow';
import { openCamera } from './camera';
import { openTextModal, showVersionChoice } from './modals';
import { stripTagHTML, handleStripTagClick } from './setups';

// Default draw settings: blue, middle thickness, no eraser
const DEFAULT_DRAW_COLOR = COLORS[4]; // #3080e0 blue
const DEFAULT_DRAW_WIDTH = 12;        // middle thickness

// Global "last used" — persists across frames within the session
// Fullscreen used to keep a colour of its own here, which nothing else knew
// about — that was half of why the pen kept changing (#336). The one pen
// colour now lives in the store, with everything else.
let _lastWidth: number = DEFAULT_DRAW_WIDTH;
// What undo took away in the open big view, to be brought back by redo (see wireEvents).
// WHAT WAS DONE IN THE OPEN BIG VIEW, AND WHAT UNDO TOOK BACK (see wireEvents).
let _done: PenStep[] = [];      // every line drawn or rubbed out here, newest last
let _undone: PenStep[] = [];    // what undo took back — redo's list
let _stepsFor: Stroke[] | null = null;   // the drawing these two lists are about…
let _stepsLen = -1;                      // …and how many lines it held when they were last true
// Which way the screen was held when the big view opened (see closeFullscreen: a turn while it is open).
let _openedWide: boolean | null = null;
// Set by ANY turn while it is open — also one that is turned back again (Roman, 7 Dec: "not always... when I do 2 turns").
let _turnedWhileOpen = false;

const fsCollapseSVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"><path d="M4 14h6v6M20 10h-6V4M10 14l-7 7M14 10l7-7"/></svg>';

/** Find the source card element for open/close animation */
function findSourceCard(fid: number, origin?: string): HTMLElement | null {
  // 3x2 card canvas
  const g3 = document.querySelector(`.grid3x2-card-wrap[data-g3fid="${fid}"] .canvas-wrap`) as HTMLElement | null;
  if (g3 && g3.offsetParent) return g3;
  // Main frame canvas
  if (origin === 'main') {
    const main = document.querySelector(`.frame-card[data-mfid="${fid}"] .canvas-wrap`) as HTMLElement | null;
    if (main && main.offsetParent) return main;
  }
  // Specific strip scroll container (finds the right canvas in multi-strip views)
  const strip = (!origin || origin === 'main') ? 'ver' : origin;
  const scrollId = stripScrollId(strip as StripType);
  const stripEl = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"] .canvas-wrap`) as HTMLElement | null;
  if (stripEl && stripEl.offsetParent) return stripEl;
  // Fallback: any version frame canvas
  const ver = document.querySelector(`.frame-card[data-vfid="${fid}"] .canvas-wrap`) as HTMLElement | null;
  if (ver && ver.offsetParent) return ver;
  return null;
}

/** Check if any visible version in a strip has content (image or strokes) */
export function stripHasContent(fid: number, strip: StripType): boolean {
  const vers = getStripVersions(fid, strip);
  return vers.some(v => !v.hidden && (v.bgImage || (v.strokes && v.strokes.length > 0)));
}

/** Extra breathing room under the button row when opened from a grid card. */
const FS_GRID_BOTTOM_GAP = 24;

export function openFullscreen(
  fid: number,
  startVi: number,
  origin: 'main' | 'ver' | 'floor' | 'refs',
  initialMode?: 'draw' | 'cam',
  /** Opened from a CAST BOARD / 3x2 grid card rather than a strip column.
   *  Those cards sit low on the page, so the picture is shrunk slightly to
   *  keep the button row clear of the bottom edge. */
  fromGrid = false,
): void {
  if (document.querySelector('.fs-overlay')) return;
  _done = []; _undone = []; _stepsFor = null; _stepsLen = -1;   // a view just opened has nothing to take back or bring back
  _openedWide = window.innerWidth > window.innerHeight;
  _turnedWhileOpen = false;
  useStore.setState({ fsOverlayActive: { fid, vi: startVi, origin } });
  const s = state();
  const f = s.frames.find((x) => x.id === fid)!;
  const strip: StripType = origin === 'main' ? 'ver' : origin as StripType;
  let vi = startVi;
  let ver = getStripVersions(fid, strip)[vi];
  const isMain = origin === 'main';
  const src: any = isMain ? f : ver;
  if (!src) return;

  // Draw-only mode: triggered by DRAW buttons — just toolbar, no mode buttons
  // Full mode: triggered by VERSN buttons — all buttons, starts neutral
  const drawOnly = initialMode === 'draw';

  // Current mode: none (neutral), draw, cam, write
  let fsMode: 'none' | 'draw' | 'cam' | 'write' = drawOnly ? 'draw' : 'none';
  let fsReorder = false;

  // Apply last-used color/width (carries across frames), eraser always off
  s.drawWidth[fid] = _lastWidth;
  s.drawEraser[fid] = false;

  const overlay = document.createElement('div');
  // FITTING and 9:16 projects only — landscape projects are untouched.
  const gridGap = fromGrid && state().portraitMode;
  overlay.className = 'fs-overlay';

  const cw = (f && f.cropW) || 960,
    ch = (f && f.cropH) || 540;
  const aspect = cw / ch;

  function getCid() { return 'fs_cvs_' + fid + '_' + vi; }

  function calcSize() {
    const maxW = window.innerWidth - 40;
    const maxH = window.innerHeight - 100 - (gridGap ? FS_GRID_BOTTOM_GAP : 0);
    let dw = maxW,
      dh = maxW / aspect;
    if (dh > maxH) {
      dh = maxH;
      dw = maxH * aspect;
    }
    return { dw, dh };
  }

  function buildVersionTabs(): string {
    if (isMain) return '';
    const vers = getStripVersions(fid, strip);
    const prefix = stripTabPrefix(strip);
    const isHidden = ver && ver.hidden;
    const tabs = vers.map((v, i) => {
      const activeClass = i === vi ? ' active' + (fsReorder ? ' reorder-highlight' : '') : '';
      const hiddenStyle = v.hidden ? ' style="opacity:0.3;"' : '';
      return `<button class="vtab${activeClass}" data-fstab="${i}"${hiddenStyle}>${v.label || prefix + (i + 1)}</button>`;
    }).join('');
    // Right side: Un-Hide (if hidden) or reorder-group (if multiple tabs)
    let rightHTML = '';
    if (isHidden) {
      rightHTML = `<button class="btn" data-fsunhide style="margin-left:auto;font-size:10px;padding:2px 10px;">Un-Hide</button>`;
    } else if (vers.length > 1) {
      const { dw } = calcSize();
      const offsetPx = Math.round(dw * 0.02);
      rightHTML = `<div class="reorder-group${fsReorder ? ' active' : ''}" style="margin-left:auto;margin-right:${offsetPx}px;"><button class="vtab-add" data-fsmove="left" title="Move left">◀</button>${
        fsReorder
          ? `<span class="reorder-label" data-fsreorderdone>DONE</span>`
          : `<span class="reorder-label" data-fsreorderstart>move</span>`
      }<button class="vtab-add" data-fsmove="right" title="Move right">▶</button></div>`;
    }
    const { dw: tabsW } = calcSize();
    return `<div class="fs-strip-tabs" style="width:${tabsW}px;max-width:${tabsW}px;"><span class="frame-label-tag">${f.label || '#'}</span><div class="version-tabs">${tabs}<button class="vtab-add" data-fsadd>+</button></div>${rightHTML}</div>`;
  }

  function buildBottomBar(): string {
    const isHidden = !isMain && ver && ver.hidden;
    const disabledAttr = isHidden ? ' disabled style="opacity:0.3;pointer-events:none;"' : '';

    // Draw-only mode: just the drawing toolbar, no mode buttons
    if (drawOnly) {
      return `<div class="fs-bottom-bar">
        <div class="color-row fs-color-row">${drawToolbarHTML(fid, 'data-fsfid', fid, true)}</div>
      </div>`;
    }

    // Full mode: all buttons, toolbar hidden until DRAW pressed
    const drawActive = fsMode === 'draw' ? ' active' : '';
    const camActive = fsMode === 'cam' ? ' active' : '';
    const writeActive = fsMode === 'write' ? ' active' : '';
    return `<div class="fs-bottom-bar">
      ${!isMain ? `<button class="fs-util-btn" data-fsutil="load"${disabledAttr}>Load</button>` : ''}
      <div class="fs-mode-btns">
        <button class="fs-mode-btn${drawActive}" data-fsmode="draw"${disabledAttr}>DRAW</button>
        <button class="fs-mode-btn${camActive}" data-fsmode="cam"${disabledAttr}>CAM</button>
        <button class="fs-mode-btn${writeActive}" data-fsmode="write"${disabledAttr}>WRITE</button>
      </div>
      ${!isMain ? `<button class="fs-util-btn" data-fsutil="hide"${disabledAttr}>Hide</button>` : ''}
      <div class="color-row fs-color-row" style="${fsMode === 'draw' && !isHidden ? '' : 'display:none;'}">${drawToolbarHTML(fid, 'data-fsfid', fid, true)}</div>
    </div>`;
  }

  function buildOverlay() {
    const { dw, dh } = calcSize();
    // Only pay out the bottom gap if the picture actually gave up height for
    // it; otherwise the block would just drift upwards for no reason.
    if (gridGap && dh >= window.innerHeight - 100 - FS_GRID_BOTTOM_GAP - 1) {
      overlay.classList.add('fs-from-grid');
    }

    const cid = getCid();
    const isHidden = !isMain && ver && ver.hidden;
    const canvasStyle = `width:${dw}px;height:${dh}px;${isHidden ? 'opacity:0.3;pointer-events:none;' : fsReorder ? 'pointer-events:none;' : fsMode === 'draw' ? 'cursor:crosshair;' : 'pointer-events:none;cursor:default;'}`;
    const wrapStyle = `width:${dw}px;height:${dh}px;${fsReorder ? 'outline:2px solid #d52632;outline-offset:-2px;' : ''}`;
    const wrapClass = `fs-canvas-wrap${fsMode === 'draw' ? ' draw-active' : ''}`;

    // Navigation arrows (skip hidden versions)
    let navLeft = '', navRight = '';
    if (!isMain && !fsReorder) {
      const allVers = getStripVersions(fid, strip);
      const hasPrev = allVers.slice(0, vi).some(v => !v.hidden);
      const hasNext = allVers.slice(vi + 1).some(v => !v.hidden);
      if (hasPrev) navLeft = '<button class="nav-arrow nav-arrow-left" data-fsnav="left">‹</button>';
      if (hasNext) navRight = '<button class="nav-arrow nav-arrow-right" data-fsnav="right">›</button>';
    }

    overlay.innerHTML = `
      <button class="fs-close">${fsCollapseSVG}</button>
      <div class="fs-inner">
        ${buildVersionTabs()}
        <div class="fs-canvas-area">
          <div class="${wrapClass}" style="${wrapStyle}"><canvas id="${cid}" width="${cw}" height="${ch}" style="${canvasStyle}"></canvas>${
      !isMain && !isHidden ? starHTML(fid, vi, strip) : ''
    }${!isMain && !isHidden ? stripTagHTML(fid, vi, strip) : ''}${navLeft}${navRight}</div>
        </div>
        ${buildBottomBar()}
      </div>`;
    // Make sure the active tab is on screen in its row — with many versions it
    // can otherwise sit off the end, hiding which Look you are drawing into.
    requestAnimationFrame(() => revealActiveVersionTab(overlay));
  }

  function switchTab(newVi: number) {
    vi = newVi;
    ver = getStripVersions(fid, strip)[vi];
    if (!ver) return;
    setStripActiveTab(fid, strip, vi);
    useStore.setState({ fsOverlayActive: { fid, vi, origin } });
    fsMode = drawOnly ? 'draw' : 'none';
    buildOverlay();
    initCanvas();
    wireEvents();
  }

  // Refresh after camera capture (called via custom event from applyCapturedImage)
  function onFsRefresh() {
    const vers = getStripVersions(fid, strip);
    const newVi = getStripActiveTab(fid, strip);
    vi = Math.min(newVi, vers.length - 1);
    ver = vers[vi];
    if (!ver) return;
    fsMode = drawOnly ? 'draw' : 'none';
    buildOverlay();
    initCanvas();
    wireEvents();
  }

  function triggerCamera() {
    fsMode = 'cam';
    // Highlight CAM button
    overlay.querySelectorAll('.fs-mode-btn').forEach(b => b.classList.remove('active'));
    const camBtn = overlay.querySelector('[data-fsmode="cam"]');
    if (camBtn) camBtn.classList.add('active');
    // Hide draw toolbar
    const toolbar = overlay.querySelector('.fs-color-row') as HTMLElement | null;
    if (toolbar) toolbar.style.display = 'none';
    // Open camera — pass overlay as anchor div, fromCompare=false, fromMain=false
    openCamera(fid, overlay, false, false, strip);
  }

  function triggerWrite() {
    if (!ver) return;
    ver.strokes = ver.strokes || [];
    const existing = ver.strokes.find((st: any) => st.type === 'text');
    const curColor = existing ? existing.color : s.penColor || '#fff';
    openTextModal(existing ? existing.text || '' : '', curColor || '#fff').then((result) => {
      if (result !== null) {
        snapshotFrame(fid, strip);
        const { text, color } = result;
        // THE VERSION AS IT IS NOW (17 Oct, Roman): a fetch while the box was
        // open may have replaced it; the text goes to the live one.
        const lv = liveVersionFor(fid, strip, vi, ver);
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
        bumpRenderTick();
      }
      // Refresh canvas to show text
      fsMode = drawOnly ? 'draw' : 'none';
      buildOverlay();
      initCanvas();
      wireEvents();
      void flushSyncNow();
    });
  }

  buildOverlay();
  // Lock body scroll so the page behind the overlay doesn't shift on iOS
  document.body.style.overflow = 'hidden';

  // Prepare opening animation (set transparent before appending so no flash)
  const sourceEl = findSourceCard(fid, origin);
  if (sourceEl) overlay.style.background = 'transparent';

  document.body.appendChild(overlay);

  function initCanvas() {
    const cid = getCid();
    const cvs = overlay.querySelector(`#${cid}`) as HTMLCanvasElement | null;
    if (!cvs) return;
    if (isMain && !f.drawMode) {
      f.drawMode = true;
      f.strokes = f.strokes || [];
      restoreMainCanvas(cvs, f);
      // Switch drawing on straight away. This used to wait for the frame's
      // image to finish loading — but a frame with no image, or one whose
      // image is already cached, never reports finishing, so drawing was
      // never switched on and the first open after loading a project was dead.
      setupMainDrawing(cvs, fid);
      if (f.src) {
        const _img = new Image();
        _img.onload = () => {
          // Not while a stroke is in progress — the repaint would wipe the
          // line under the user's finger. It is redrawn when the stroke ends.
          if (state().drawingInProgress) return;
          restoreMainCanvas(cvs, f);
        };
        _img.src = f.src;                              // set src AFTER onload
      }
    } else if (isMain) {
      restoreMainCanvas(cvs, f);
      setupMainDrawing(cvs, fid);
    } else if (!isMain && ver) {
      restoreCanvas(cvs, ver);
      setupDrawing(cvs, fid, vi, strip);
    }
  }
  initCanvas();

  /** Exit reorder mode if active, rebuild overlay */
  function exitReorder() {
    if (!fsReorder) return;
    fsReorder = false;
    relabelStripVersions(fid, strip);
    bumpRenderTick();
    void flushSyncNow();
    buildOverlay();
    initCanvas();
    wireEvents();
  }

  function wireEvents() {
    overlay.querySelector('.fs-close')!.addEventListener('click', () => closeFullscreen());
    // Version tab switching
    overlay.querySelectorAll('[data-fstab]').forEach((t) =>
      t.addEventListener('click', () => {
        exitReorder();
        const idx = parseInt((t as HTMLElement).dataset.fstab!);
        if (idx !== vi) switchTab(idx);
      })
    );
    // Add new version
    const addBtn = overlay.querySelector('[data-fsadd]');
    if (addBtn) addBtn.addEventListener('click', () => {
      const vers = ensureStripVersions(fid, strip);
      const prefix = stripTabPrefix(strip);
      const n = vers.length + 1;
      const newVer = { id: n, label: `${prefix}${n}`, type: 'empty' as const, strokes: [], bgImage: null };
      addNewStripVersion(fid, strip, newVer);
      // Switch to the newly added version (last visible)
      const updatedVers = getStripVersions(fid, strip);
      switchTab(updatedVers.length - 1);
    });
    // Load button — trigger file picker for this version
    overlay.querySelectorAll('[data-fsutil="load"]').forEach((btn) =>
      btn.addEventListener('click', () => {
        exitReorder();
        useStore.setState({ imgTarget: { fid, div: overlay, fromCompare: false, stripType: strip } });
        openLoadPicturesSheet();          // drop zone + the file picker (#527)
      })
    );
    // Hide button — hide current version (same as strip Hide)
    overlay.querySelectorAll('[data-fsutil="hide"]').forEach((btn) =>
      btn.addEventListener('click', () => {
        exitReorder();
        if (!ver) return;
        showVersionChoice().then((choice) => {
          if (!choice) return;
          if (choice === 'hide') {
            ver.hidden = true;
            const allVers = getStripVersions(fid, strip);
            const curIdx = allVers.indexOf(ver);
            if (curIdx >= 0) {
              allVers.splice(curIdx, 1);
              let lastVisible = -1;
              for (let i = 0; i < allVers.length; i++) {
                if (!allVers[i].hidden) lastVisible = i;
              }
              allVers.splice(lastVisible + 1, 0, ver);
              const visibleIdx = allVers.findIndex((v) => !v.hidden);
              followVersion(fid, strip, visibleIdx >= 0 ? visibleIdx : 0);
            }
            relabelStripVersions(fid, strip);
          } else {
            // Delete. The server is told (30 Nov — this door forgot, so the
            // version came back with the next pull), and both pointers follow.
            recordTombstone('version', ver.serverVersionId);
            snapshotFrame(fid, strip);
            const allVers = getStripVersions(fid, strip);
            const curIdx = allVers.indexOf(ver);
            if (curIdx >= 0) allVers.splice(curIdx, 1);
            if (allVers.length === 0) allVers.push({ id: 1, label: 'v1', type: 'empty', strokes: [], bgImage: null });
            versionRemoved(fid, strip, curIdx >= 0 ? curIdx : getStripActiveTab(fid, strip));
            relabelStripVersions(fid, strip);
          }
          bumpRenderTick();
          void flushSyncNow();
          // Switch to first visible version or close if none left
          const updatedVers = getStripVersions(fid, strip);
          const visibleVers = updatedVers.filter(v => !v.hidden);
          if (visibleVers.length === 0) {
            closeFullscreen();
          } else {
            const newVi = updatedVers.indexOf(visibleVers[0]);
            switchTab(newVi >= 0 ? newVi : 0);
          }
        });
      })
    );
    // Move arrows — swap version position (also activates reorder if not active)
    overlay.querySelectorAll('[data-fsmove]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!fsReorder) {
          vi = getStripActiveTab(fid, strip);
          ver = getStripVersions(fid, strip)[vi];
          fsReorder = true;
        }
        const dir = (btn as HTMLElement).dataset.fsmove as 'left' | 'right';
        const allVers = getStripVersions(fid, strip);
        const ai = getStripActiveTab(fid, strip);
        if (dir === 'left' && ai > 0) {
          [allVers[ai - 1], allVers[ai]] = [allVers[ai], allVers[ai - 1]];
          setStripActiveTab(fid, strip, ai - 1);
        } else if (dir === 'right' && ai < allVers.length - 1) {
          [allVers[ai], allVers[ai + 1]] = [allVers[ai + 1], allVers[ai]];
          setStripActiveTab(fid, strip, ai + 1);
        } else return;
        relabelStripVersions(fid, strip);
        vi = getStripActiveTab(fid, strip);
        ver = allVers[vi];
        useStore.setState({ fsOverlayActive: { fid, vi, origin } });
        buildOverlay();
        initCanvas();
        wireEvents();
      })
    );
    // Reorder start
    const startBtn = overlay.querySelector('[data-fsreorderstart]');
    if (startBtn) startBtn.addEventListener('click', () => {
      vi = getStripActiveTab(fid, strip);
      ver = getStripVersions(fid, strip)[vi];
      fsReorder = true;
      buildOverlay();
      initCanvas();
      wireEvents();
    });
    // Reorder done
    const doneBtn = overlay.querySelector('[data-fsreorderdone]');
    if (doneBtn) doneBtn.addEventListener('click', () => {
      fsReorder = false;
      relabelStripVersions(fid, strip);
      bumpRenderTick();
      void flushSyncNow();
      buildOverlay();
      initCanvas();
      wireEvents();
    });
    // Un-Hide button — restore hidden version
    const unhideBtn = overlay.querySelector('[data-fsunhide]');
    if (unhideBtn) unhideBtn.addEventListener('click', () => {
      if (!ver) return;
      ver.hidden = false;
      relabelStripVersions(fid, strip);
      bumpRenderTick();
      void flushSyncNow();
      buildOverlay();
      initCanvas();
      wireEvents();
    });
    // Mode buttons (DRAW / CAM / WRITE) — only in full mode
    overlay.querySelectorAll('[data-fsmode]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const mode = (btn as HTMLElement).dataset.fsmode as 'draw' | 'cam' | 'write';
        if (fsReorder) exitReorder();
        if (mode === 'draw') {
          if (fsMode === 'draw') {
            // Toggle off → neutral
            fsMode = 'none';
            overlay.querySelectorAll('.fs-mode-btn').forEach(b => b.classList.remove('active'));
            const toolbar = overlay.querySelector('.fs-color-row') as HTMLElement | null;
            if (toolbar) toolbar.style.display = 'none';
            const cvs = overlay.querySelector('canvas') as HTMLElement | null;
            if (cvs) { cvs.style.pointerEvents = 'none'; cvs.style.cursor = 'default'; }
            const wrap = overlay.querySelector('.fs-canvas-wrap') as HTMLElement | null;
            if (wrap) wrap.classList.remove('draw-active');
          } else {
            // Activate draw
            fsMode = 'draw';
            overlay.querySelectorAll('.fs-mode-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const toolbar = overlay.querySelector('.fs-color-row') as HTMLElement | null;
            if (toolbar) toolbar.style.display = '';
            const cvs = overlay.querySelector('canvas') as HTMLElement | null;
            if (cvs) { cvs.style.pointerEvents = ''; cvs.style.cursor = 'crosshair'; }
            const wrap = overlay.querySelector('.fs-canvas-wrap') as HTMLElement | null;
            if (wrap) wrap.classList.add('draw-active');
          }
        } else if (mode === 'cam') {
          triggerCamera();
        } else if (mode === 'write') {
          triggerWrite();
        }
      })
    );
    // Draw toolbar: colors
    overlay.querySelectorAll('.color-dot').forEach((d) =>
      d.addEventListener('click', () => {
        const c = (d as HTMLElement).dataset.color!;
        state().drawColor[fid] = c;
        useStore.setState({ penColor: c });   // one pen (#336)
        state().drawEraser[fid] = false;
        overlay.querySelectorAll('.color-dot').forEach((dd) =>
          dd.classList.toggle('selected', (dd as HTMLElement).dataset.color === c)
        );
        // re-highlight active thickness
        const tw = String(state().drawWidth[fid] || _lastWidth);
        overlay.querySelectorAll('.thick-btn').forEach((dd) =>
          dd.classList.toggle('selected', (dd as HTMLElement).dataset.tw === tw)
        );
        overlay.querySelectorAll('.eraser-btn').forEach((dd) => dd.classList.remove('selected'));
      })
    );
    overlay.querySelectorAll('.thick-btn').forEach((d) =>
      d.addEventListener('click', () => {
        const w = parseInt((d as HTMLElement).dataset.tw!);
        state().drawWidth[fid] = w;
        state().drawEraser[fid] = false;
        _lastWidth = w; // remember globally
        overlay.querySelectorAll('.thick-btn').forEach((dd) =>
          dd.classList.toggle('selected', (dd as HTMLElement).dataset.tw === (d as HTMLElement).dataset.tw)
        );
        overlay.querySelectorAll('.eraser-btn').forEach((dd) => dd.classList.remove('selected'));
        // re-highlight active color
        const cc = state().penColor;                 // one pen (#336)
        overlay.querySelectorAll('.color-dot').forEach((dd) =>
          dd.classList.toggle('selected', (dd as HTMLElement).dataset.color === cc)
        );
      })
    );
    overlay.querySelectorAll('.eraser-btn').forEach((d) =>
      d.addEventListener('click', () => {
        state().drawEraser[fid] = !state().drawEraser[fid];
        const on = state().drawEraser[fid];
        d.classList.toggle('selected', on);
        // ONE TOOL LIT AT A TIME (6 Nov, Roman: eraser and a pen both red at
        // once). Eraser on: the colour AND the pen go dark. Eraser off again:
        // the pen comes back as it was, the colour too.
        const cc = state().penColor;
        const tw = String(state().drawWidth[fid] || _lastWidth);
        overlay.querySelectorAll('.color-dot').forEach((dd) =>
          dd.classList.toggle('selected', !on && (dd as HTMLElement).dataset.color === cc));
        overlay.querySelectorAll('.thick-btn').forEach((dd) =>
          dd.classList.toggle('selected', !on && (dd as HTMLElement).dataset.tw === tw));
      })
    );
    // UNDO TAKES BACK THE LAST THING DONE; REDO DOES IT AGAIN (7 and 9 Dec, Roman).
    //
    // 7 Dec: "we have undo, but no redo". 9 Dec: "you do 4 strokes, you erase
    // stroke 3, you undo — it undoes the 4th. In my mind it should bring back
    // stroke 3." Undo meant "take the last line away". It now means what he
    // expects: the last thing the pen did here is taken back — a line drawn goes,
    // a line rubbed out comes back, to the place it had. Redo does it again.
    //
    // The pen tells what it did (drawing.ts, 'fhpen'); the two lists hold only
    // while they are still true of the drawing on screen: a text written, another
    // version, or a fetch that replaced the drawing makes the count or the list
    // differ — then they are let go, and undo falls back to what it always did
    // (the last line goes). Lines that were there before the view opened are
    // undone that old way too: nobody saw them being drawn.
    const drawing = (): Stroke[] | null => (isMain ? f.strokes : (ver ? ver.strokes : null)) ?? null;
    const stepsHold = (strokes: Stroke[] | null): boolean => !!strokes && _stepsFor === strokes && strokes.length === _stepsLen;
    const noteDrawing = (strokes: Stroke[]): void => { _stepsFor = strokes; _stepsLen = strokes.length; };
    const showRedo = (): void => {
      const strokes = drawing();
      const ok = stepsHold(strokes) && _undone.length > 0;
      overlay.querySelectorAll('.draw-redo-btn').forEach((b) => b.classList.toggle('disabled', !ok));
    };
    const repaint = (): void => {
      const cvs = overlay.querySelector('canvas') as HTMLCanvasElement | null;
      if (cvs) {
        if (isMain) restoreMainCanvas(cvs, f);
        else if (ver) restoreCanvas(cvs, ver);
      }
      // A change to the drawing like any other: the app has to know there is
      // something to send (#335). Strokes are changed in place, which the usual
      // watcher cannot see.
      if (f.serverFrameId) markFrameDirty(f.serverFrameId);
      stampChangedContent();
      bumpRenderTick();
    };
    showRedo();
    // The pen did something: it joins the list, and what undo had taken back is let go.
    overlay.querySelectorAll('canvas').forEach((c) => {
      if ((c as HTMLCanvasElement).dataset.fhPenHeard === '1') return;
      (c as HTMLCanvasElement).dataset.fhPenHeard = '1';
      c.addEventListener('fhpen', (e) => {
        const step = (e as CustomEvent<PenStep>).detail;
        const strokes = drawing();
        if (!strokes || !step) return;
        // Is the list still about this drawing as it stood before this step?
        const before = strokes.length + (step.kind === 'draw' ? -1 : 1);
        if (_stepsFor !== strokes || _stepsLen !== before) _done = [];
        _done.push(step);
        if (_done.length > 200) _done.shift();
        _undone = [];
        noteDrawing(strokes);
        showRedo();
      });
    });
    overlay.querySelectorAll('.draw-undo-btn').forEach((d) =>
      d.addEventListener('click', () => {
        const strokes = drawing();
        if (!strokes) return;
        if (!stepsHold(strokes)) { _done = []; _undone = []; }
        const step = _done.pop();
        if (step && step.kind === 'erase') {
          // The line rubbed out comes back, where it was.
          strokes.splice(Math.min(step.at, strokes.length), 0, step.stroke);
          _undone.push(step);
        } else {
          // A line drawn goes: the one the list names, or — nothing known of how
          // this drawing came about — the last line, as undo always did.
          let i = step ? strokes.lastIndexOf(step.stroke) : -1;
          if (i < 0) { for (let k = strokes.length - 1; k >= 0; k--) if (strokes[k].type !== 'text') { i = k; break; } }
          if (i < 0) { noteDrawing(strokes); showRedo(); return; }
          _undone.push({ kind: 'draw', at: i, stroke: strokes[i] });
          strokes.splice(i, 1);
        }
        noteDrawing(strokes);
        showRedo();
        // (The canvas is the same one and is already being listened to — asking
        // again is what made every stroke be recorded twice, then three times (#334).)
        repaint();
      })
    );
    overlay.querySelectorAll('.draw-redo-btn').forEach((d) =>
      d.addEventListener('click', () => {
        const strokes = drawing();
        if (!strokes || !stepsHold(strokes) || !_undone.length) { showRedo(); return; }
        const step = _undone.pop()!;
        if (step.kind === 'draw') {
          strokes.splice(Math.min(step.at, strokes.length), 0, step.stroke);   // the line drawn is drawn again
        } else {
          const i = strokes.lastIndexOf(step.stroke);                            // the line rubbed out goes again
          if (i >= 0) strokes.splice(i, 1);
        }
        _done.push(step);
        if (!isMain && ver && ver.type === 'empty' && strokes.length) ver.type = 'drawing';
        noteDrawing(strokes);
        showRedo();
        repaint();
      })
    );
    // Navigation arrows — switch to prev/next visible version
    overlay.querySelectorAll('[data-fsnav]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const dir = (btn as HTMLElement).dataset.fsnav as 'left' | 'right';
        const allVers = getStripVersions(fid, strip);
        let target = vi;
        if (dir === 'left') {
          for (let i = vi - 1; i >= 0; i--) { if (!allVers[i].hidden) { target = i; break; } }
        } else {
          for (let i = vi + 1; i < allVers.length; i++) { if (!allVers[i].hidden) { target = i; break; } }
        }
        if (target !== vi) switchTab(target);
      })
    );
    // Star button — toggle star, rebuild overlay
    overlay.querySelectorAll('.star-btn').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        // The level pressed (three stars in every project, 10 Nov); the old
        // single toggle only if the press missed every star.
        const lvl = (e.target as HTMLElement).closest('[data-starlevel]') as HTMLElement | null;
        if (lvl) setVersionStars(fid, vi, strip, +lvl.dataset.starlevel!);
        else toggleStar(fid, vi, strip);
        // After reorder, find where current version moved
        const allVers = getStripVersions(fid, strip);
        vi = getStripActiveTab(fid, strip);
        ver = allVers[vi];
        bumpRenderTick();
        buildOverlay();
        initCanvas();
        wireEvents();
      })
    );
    // TAG button — handle strip tag click, rebuild after modal closes
    overlay.querySelectorAll('[data-striptag-fid]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const verRef = ver; // capture reference before reorder
        handleStripTagClick(fid, vi, strip);
        // Poll for tag overlay removal, then find version's new position and rebuild
        const poll = setInterval(() => {
          if (!document.getElementById('stripTagOverlay')) {
            clearInterval(poll);
            setTimeout(() => {
              // Tagging/untagging reorders versions — find by reference
              const allVers = getStripVersions(fid, strip);
              const newIdx = allVers.indexOf(verRef);
              vi = newIdx >= 0 ? newIdx : 0;
              ver = allVers[vi];
              setStripActiveTab(fid, strip, vi);
              buildOverlay();
              initCanvas();
              wireEvents();
            }, 100);
          }
        }, 200);
      })
    );
    // Swipe between versions (touch only, only when not drawing)
    if (!isMain) {
      const canvasArea = overlay.querySelector('.fs-canvas-area') as HTMLElement | null;
      if (canvasArea) {
        let swipeX = 0, swipeY = 0;
        canvasArea.addEventListener('touchstart', (e) => {
          swipeX = e.touches[0].clientX;
          swipeY = e.touches[0].clientY;
        }, { passive: true });
        canvasArea.addEventListener('touchend', (e) => {
          if (fsMode === 'draw') return; // don't interfere with drawing
          const dx = e.changedTouches[0].clientX - swipeX;
          const dy = e.changedTouches[0].clientY - swipeY;
          if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
          const allVers = getStripVersions(fid, strip);
          let target = vi;
          if (dx < 0) { // swipe left → next
            for (let i = vi + 1; i < allVers.length; i++) { if (!allVers[i].hidden) { target = i; break; } }
          } else { // swipe right → prev
            for (let i = vi - 1; i >= 0; i--) { if (!allVers[i].hidden) { target = i; break; } }
          }
          if (target !== vi) switchTab(target);
        }, { passive: true });
      }
    }
  }
  wireEvents();

  // Opening animation: zoom from source card
  if (sourceEl) {
    const wrap = overlay.querySelector('.fs-canvas-wrap') as HTMLElement;
    if (wrap) {
      const sourceRect = sourceEl.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();
      const scaleX = sourceRect.width / wrapRect.width;
      const scaleY = sourceRect.height / wrapRect.height;
      const translateX = (sourceRect.left + sourceRect.width / 2) - (wrapRect.left + wrapRect.width / 2);
      const translateY = (sourceRect.top + sourceRect.height / 2) - (wrapRect.top + wrapRect.height / 2);

      // Initial state: canvas at source card position, controls hidden
      wrap.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scaleX}, ${scaleY})`;
      wrap.style.outline = 'none';

      // While the zoom runs the canvas is still scaled down to the size of the
      // source card, so a touch would be mapped through the wrong scale and the
      // stroke would land far outside the picture — drawing appears dead. Take
      // input off the canvas until the zoom has finished.
      const animCvs = overlay.querySelector('canvas') as HTMLElement | null;
      const cvsPointerEvents = animCvs ? animCvs.style.pointerEvents : '';
      if (animCvs) animCvs.style.pointerEvents = 'none';
      overlay.querySelectorAll('.fs-strip-tabs, .fs-bottom-bar, .fs-close').forEach((el) => {
        (el as HTMLElement).style.opacity = '0';
      });

      requestAnimationFrame(() => { requestAnimationFrame(() => {
        // Animate to fullscreen
        overlay.style.transition = 'background 0.18s ease-out';
        overlay.style.background = '';
        wrap.style.transition = 'transform 0.18s ease-out';
        wrap.style.transform = '';
        overlay.querySelectorAll('.fs-strip-tabs, .fs-bottom-bar, .fs-close').forEach((el) => {
          (el as HTMLElement).style.transition = 'opacity 0.1s ease-out 0.08s';
          (el as HTMLElement).style.opacity = '';
        });
        // Clean up inline styles after animation
        setTimeout(() => {
          overlay.style.transition = '';
          wrap.style.transition = '';
          wrap.style.outline = '';
          // Zoom finished — hand the canvas back exactly as it was.
          if (animCvs) animCvs.style.pointerEvents = cvsPointerEvents;
          overlay.querySelectorAll('.fs-strip-tabs, .fs-bottom-bar, .fs-close').forEach((el) => {
            (el as HTMLElement).style.transition = '';
          });
        }, 200);
      }); });
    }
  }

  // Listen for camera capture refresh
  window.addEventListener('fs-refresh', onFsRefresh);

  let heldWide = window.innerWidth > window.innerHeight;
  function onResize() {
    const wideNow = window.innerWidth > window.innerHeight;
    if (wideNow !== heldWide) { heldWide = wideNow; _turnedWhileOpen = true; }
    const { dw, dh } = calcSize();
    const wrap = overlay.querySelector('.fs-canvas-wrap') as HTMLElement | null;
    const cvs = overlay.querySelector('canvas') as HTMLCanvasElement | null;
    if (wrap) {
      wrap.style.width = dw + 'px';
      wrap.style.height = dh + 'px';
    }
    if (cvs) {
      cvs.style.width = dw + 'px';
      cvs.style.height = dh + 'px';
    }
    if (cvs) {
      if (isMain) restoreMainCanvas(cvs, f);
      else if (ver) restoreCanvas(cvs, ver);
      if (isMain) setupMainDrawing(cvs, fid);
      else setupDrawing(cvs, fid, vi, strip);
    }
  }
  window.addEventListener('resize', onResize);
  (overlay as any)._resizeHandler = onResize;
  (overlay as any)._fsRefreshHandler = onFsRefresh;
  (overlay as any)._escHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') closeFullscreen();
  };
  document.addEventListener('keydown', (overlay as any)._escHandler);

  // If initial mode is 'cam', trigger camera after overlay is ready
  if (initialMode === 'cam' && !isMain) {
    setTimeout(() => triggerCamera(), 100);
  }
}

export function closeFullscreen(): void {
  const overlay = document.querySelector('.fs-overlay') as HTMLElement | null;
  if (!overlay) return;
  if ((overlay as any)._closing) return; // prevent double-close during animation

  // #368, UNSOLVED, AND WRITTEN DOWN HERE SO THE NEXT ATTEMPT DOES NOT START
  // FROM NOTHING.
  //
  // With a device that catches up the moment it is touched (#366), a card can
  // stop showing the version just drawn on. Two explanations were tried and both
  // are wrong:
  //
  //   - reading the state fresh inside doRemove instead of at the top: cures the
  //     single-device case and breaks the two-device one
  //   - leaving it as it is: cures the two-device case and breaks the single one
  //
  // In BOTH directions the app's own line — "cards moved off what they were
  // showing", added in accountFlow for this — never appears. So no rebuild ever
  // moves the card. It is never put there in the first place, and which of the
  // two ways it fails depends on when the sync lands relative to this animation.
  //
  // Next attempt should start by tracing what fsOverlayActive and crossCompare
  // actually hold at the moment doRemove runs, rather than reasoning about it.
  const s = state();
  const fsInfo = s.fsOverlayActive;
  // THE PHONE WAS TURNED WHILE THE BIG VIEW WAS OPEN (7 Dec, Roman's iPhone:
  // opened upright, turned to draw with more room, closed — "the scroll does
  // not land on that card but somewhere above"). The page behind is laid out
  // anew by the turn while it is covered, and nothing put the card back in
  // sight; the view then shrank towards a card that was off the screen.
  // ONLY after a turn: the page is put on the card while the view still covers
  // it, so the view shrinks into the card and that is where the eye is left.
  // A close with no turn is untouched — the page stands where it stood.
  // Turned once, or turned and turned back: each turn lays the page out anew
  // (his log: "turn to portrait … scroll: centre on 9" while frame 10 was open).
  const turned = _turnedWhileOpen || (_openedWide !== null && _openedWide !== (window.innerWidth > window.innerHeight));
  _openedWide = null;
  _turnedWhileOpen = false;
  const cardInSight = (when: string, always: boolean): void => {
    // The turn may have changed the view (a phone turned upright goes to a single
    // strip): the shot's card is looked for where the view came from first, then
    // wherever the shot is on the page now.
    let el = fsInfo ? findSourceCard(fsInfo.fid, fsInfo.origin) : null;
    if (!el && fsInfo) {
      for (const sel of [`.frame-card[data-mfid="${fsInfo.fid}"]`, `.frame-card[data-vfid="${fsInfo.fid}"]`, `.grid3x2-card-wrap[data-g3fid="${fsInfo.fid}"]`, `[data-ofid="${fsInfo.fid}"]`]) {
        const c = Array.from(document.querySelectorAll(sel)).find((x) => (x as HTMLElement).offsetParent) as HTMLElement | undefined;
        if (c) { el = c; break; }
      }
    }
    if (!el) { trace(`big view: turned while open — no card found to go back to (${when})`); return; }
    const b = el.getBoundingClientRect();
    const seen = b.top >= 0 && b.bottom <= window.innerHeight && b.left >= 0 && b.right <= window.innerWidth;
    if (seen && !always) { trace(`big view: turned while open — the card is in sight ${when} (top ${Math.round(b.top)})`); return; }
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' });
    const a = el.getBoundingClientRect();
    trace(`big view: turned while open — the page is put on the card ${when}: its top was ${Math.round(b.top)}, now ${Math.round(a.top)} (screen ${window.innerWidth}×${window.innerHeight})`);
  };
  if (turned) {
    document.body.style.overflow = '';      // the lock would hold the page still; it goes in a moment anyway
    cardInSight('before the view closes', false);   // the turn itself put the page on this shot (view.ts); only if that did not hold
  }
  // RESCUE STROKES FROM A REPLACED VERSION (13 Oct) — before anything is torn down.
  overlay.querySelectorAll('canvas').forEach((c) => {
    const rescue = (c as HTMLCanvasElement & { __fhRescue?: () => void }).__fhRescue;
    if (rescue) { try { rescue(); } catch { /* never in the way of closing */ } }
  });

  const doRemove = () => {
    // THE CARD KEEPS SHOWING WHAT YOU JUST WORKED ON (#356).
    //
    // This used to put the card back to the MAIN frame whenever the big view was
    // closed in a grid. So: in 3x2 you press DRAW, the big view opens, you draw,
    // you close it — and the card shows the main frame again. The drawing is
    // safe in the version, but it is not in front of you, which is the same
    // thing to the person holding the iPad. That is Roman's "the moment you draw
    // it disappears", and it was never the sync.
    //
    // The camera already disagreed with this line: photograph a card in 3x2 and
    // the app deliberately switches the card to the new version so the picture
    // stays visible. Two rules, opposite answers, and which one won depended on
    // whether the big view happened to be involved. Now there is one rule: the
    // card shows the version you were just on.
    //
    // 3x2 ONLY. The strip views were never part of this — they always kept the
    // version — and 4-up and the overview stay exactly as they are. Roman asked
    // for the change where he works.
    //
    // Two exceptions even in 3x2, both because there is nothing sensible to show:
    //   - the big view was opened on the MAIN frame, so there is no version
    //   - it was opened on a strip the 3x2 card does not show, so the number
    //     would point at somebody else's version
    // WRITTEN THROUGH THE STORE, NOT INTO A COPY OF IT (#368).
    //
    // Closing zooms shut over about a fifth of a second and this runs at the end
    // of it. It used to reach into the map it had picked up when the close
    // STARTED and change it in place. Anything that replaces that map in
    // between — a sync rebuilding the project, and there are others — leaves the
    // write landing on a copy nothing reads, so the card falls back to the main
    // frame and the drawing looks lost.
    //
    // Four explanations were traced and discarded before this: the close sets
    // the right value, the project had not been replaced at that instant, the
    // rebuild never moves a card, and by the last moment before the rebuild the
    // card is already back on main. All of them are consistent with the write
    // going somewhere nobody reads.
    //
    // Taking the state fresh here is not enough either — it can be replaced a
    // millisecond later. Going through the store is the only version of this
    // that cannot be raced.
    const nowInGrid = () => {
      const v = state().currentViewMode;
      return v === 'grid3x2' || v === 'grid4' || v === 'overview';
    };
    if (fsInfo && nowInGrid()) {
      const keepIt = state().currentViewMode === 'grid3x2' && fsInfo.origin === 'ver';
      useStore.setState((prev) => {
        const cc = { ...(prev as never as { crossCompare: Record<number, number> }).crossCompare };
        const ccStrip = { ...(prev as never as { crossCompareStrip: Record<number, string> }).crossCompareStrip };
        cc[fsInfo.fid] = keepIt ? fsInfo.vi : -1;
        if (keepIt) ccStrip[fsInfo.fid] = 'ver';
        const strips = { ...(prev as never as { stripCrossCompare: Record<string, unknown> }).stripCrossCompare, ver: cc };
        return { crossCompare: cc, crossCompareStrip: ccStrip, stripCrossCompare: strips } as never;
      });
    }
    // WHAT WAS ACTUALLY TRUE AT THIS INSTANT (#368).
    //
    // Two explanations for the card falling back to the main frame, both wrong,
    // both reasoned rather than measured. So: say what is in hand at the moment
    // the decision is made, and whether it survived being written down.
    {
      const st = state();
      const live = fsInfo ? st.crossCompare[fsInfo.fid] ?? -1 : -1;
      const sameMaps = st.crossCompare === s.crossCompare;
      trace(`closing: frame ${fsInfo?.fid ?? '?'} version ${fsInfo?.vi ?? '?'} `
        + `from ${fsInfo?.origin ?? '?'} · view ${s.currentViewMode} · `
        + `card now shows ${live} · maps still the same: ${sameMaps ? 'yes' : 'NO — replaced under us'}`);
    }
    document.removeEventListener('keydown', (overlay as any)._escHandler);
    if ((overlay as any)._resizeHandler) window.removeEventListener('resize', (overlay as any)._resizeHandler);
    if ((overlay as any)._fsRefreshHandler) window.removeEventListener('fs-refresh', (overlay as any)._fsRefreshHandler);
    overlay.remove();
    document.body.style.overflow = '';
    useStore.setState({ fsOverlayActive: null });
    resetToolbarState();
    const renderAll = (window as any).__fh_renderAll;
    if (renderAll) renderAll();
    // The page was drawn again just now; if that moved the card out of sight, it is brought back once.
    if (turned) requestAnimationFrame(() => requestAnimationFrame(() => cardInSight('after the page was drawn again', false)));
    void flushSyncNow(); // DRW-5: close fullscreen canvas → end of drawing session
  };

  // Try animated close: zoom back to source card
  const targetEl = fsInfo ? findSourceCard(fsInfo.fid, fsInfo.origin) : null;
  const wrap = targetEl ? overlay.querySelector('.fs-canvas-wrap') as HTMLElement : null;

  if (targetEl && wrap) {
    (overlay as any)._closing = true;
    const targetRect = targetEl.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const scaleX = targetRect.width / wrapRect.width;
    const scaleY = targetRect.height / wrapRect.height;
    const translateX = (targetRect.left + targetRect.width / 2) - (wrapRect.left + wrapRect.width / 2);
    const translateY = (targetRect.top + targetRect.height / 2) - (wrapRect.top + wrapRect.height / 2);

    // Fade out controls
    overlay.querySelectorAll('.fs-strip-tabs, .fs-bottom-bar, .fs-close').forEach((el) => {
      (el as HTMLElement).style.transition = 'opacity 0.08s';
      (el as HTMLElement).style.opacity = '0';
    });
    // Animate canvas to source card + fade background
    overlay.style.transition = 'background 0.18s ease-in';
    overlay.style.background = 'transparent';
    wrap.style.transition = 'transform 0.18s ease-in';
    wrap.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scaleX}, ${scaleY})`;
    wrap.style.outline = 'none';

    setTimeout(doRemove, 200);
  } else {
    doRemove();
  }
}
