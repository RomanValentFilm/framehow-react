// Full Overview rendering — main + grid of versions for each frame, side-by-side.

import { state, useStore, isTouch, bumpRenderTick, columnName } from '../store/state';
import type { StripType } from '../store/state';
import {
  drawToolbarHTML,
  starHTML,
  addNewStripVersion,
  unhideVersion,
  relabelStripVersions,
  moveStripVersion,
  moveArrowOff,
  ovCollapseExpanded,
  updateFrameBadge,
  getStripVersions,
  getStripActiveTab,
  setStripActiveTab,
  getStripPrevFrameState,
  stripTabPrefix,
  stripDefaultLabel,
  stripScrollId,
  getFrameStripLabel,
  setFrameStripLabel,
  ensureStripVersions,
  clearReorder, canvasHintFor, talentHintHTML, isNewlyAddedFrame, revealActiveVersionTab } from './helpers';
import { restoreCanvas, restoreMainCanvas, setupMainDrawing } from './drawing';
import { versionStars } from './helpers';
import { trace } from './syncTrace';
import { renderVersionFrame, newShotButtonHTML, wireNewShotButton } from './render';
import { showLabelEdit, showVerLabelEdit, showDeleteChoice, showConfirm } from './modals';
import { renameFrame, unhideFrame } from './actions';
import { getVisibleFrames, removeFrameFromGroup } from './groups';
import { setupTagHTML, stripTagHTML } from './setups';
import { recordTombstone } from './accountFlow';
import { openFullscreen, stripHasContent } from './fullscreen';
import { buildNeedsCard, ensureFrameNeeds } from './needs';
import { buildNotesCard, ensureFrameNote, frameHasNoteContent } from './notes';
import { injectScribbleButton, attachScribbleOverlays } from './scribble';

export function renderOverview(): void {
  const overviewScroll = document.getElementById('overviewScroll')!;
  overviewScroll.innerHTML = '';
  const visibleFrames = getVisibleFrames();
  if (!visibleFrames.length) return;
  visibleFrames.forEach((f) => overviewScroll.appendChild(buildOverviewRow(f)));
}

export function buildOverviewRow(f: any): HTMLElement {
  const row = document.createElement('div');
  row.className = 'overview-row';
  row.dataset.ofid = String(f.id);
  renderOverviewRow(row, f.id);
  return row;
}

export function renderOverviewRow(row: HTMLElement, fid: number): void {
  const s = state();
  const f = s.frames.find((x) => x.id === fid);
  if (!f) return;
  const companionStrip: StripType = (s.activeStrips.find((st: string) => st !== 'main') || 'ver') as StripType;
  // Only show as hidden in ALL mode — inside a group, frames are always visible
  if (f.hidden && s.activeGroupId === null) {
    const tabs = getStripVersions(fid, companionStrip) || [];
    const ai = getStripActiveTab(fid, companionStrip) || 0;
    const tabsHTML = tabs
      .map(
        (t: any, i: number) =>
          `<span class="vtab${i === ai ? ' active' : ''}" style="pointer-events:none;">${t.label}</span>`
      )
      .join('');
    row.innerHTML = '';
    const hiddenDiv = document.createElement('div');
    hiddenDiv.style.cssText = 'width:100%;';
    hiddenDiv.innerHTML = `<div class="frame-card" style="padding:0;background:rgba(51,51,51,0.4);border-color:rgba(255,255,255,0.12);">
      <div class="frame-num" style="gap:8px;">
        ${f.label ? `<span class="frame-label-tag">${f.label}</span>` : '<span style="color:var(--text-faint);font-style:italic;">hidden</span>'}
        <div class="version-tabs" style="pointer-events:none;opacity:0.4;">${tabsHTML}</div>
        <button class="btn" data-unhide="${fid}" style="margin-left:auto;font-size:10px;padding:2px 10px;">Un-Hide</button>
      </div>
    </div>`;
    hiddenDiv.querySelector(`[data-unhide="${fid}"]`)!.addEventListener('click', () => {
      unhideFrame(fid);
      renderOverviewRow(row, fid);
    });
    row.appendChild(hiddenDiv);
    return;
  }
  const tabs = getStripVersions(fid, companionStrip) || [];
  const ai = getStripActiveTab(fid, companionStrip) || 0;
  const tabPrefix = stripTabPrefix(companionStrip);

  const mainDiv = document.createElement('div');
  mainDiv.className = 'overview-main';
  const mcid = 'ov_mc_' + fid;
  const colorDotsMain = drawToolbarHTML(fid, 'data-omfid', fid);
  let mainBody = '';
  const viewMode = s.showText[fid];
  if (viewMode === 'text') {
    mainBody = `<div class="canvas-wrap text-view" style="aspect-ratio:${f.cropW || 16}/${f.cropH || 9}"><textarea class="frame-text-edit" data-textfid="${fid}" placeholder="No text — click to add">${f.textContent || ''}</textarea></div>`;
  } else {
    mainBody = `<div class="canvas-wrap${s.drawActive[fid] === 'main' ? ' draw-active' : ''}" style="aspect-ratio:${f.cropW || 16}/${f.cropH || 9}">${
      (f.drawMode || !f.src)
        ? `<canvas id="${mcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas>`
        : `<img src="${f.src}" decoding="sync" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;">`
    }${f.pictureDeleted && !f.src ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>` : ''}${talentHintHTML(f)}${setupTagHTML(fid)}</div>`;
  }
  const btnLabel =
    viewMode === 'text'
      ? 'Pic/<span class="ptt-bold">Txt</span>'
      : '<span class="ptt-bold">Pic</span>/Txt';
  const mainReorder = s.reorderFid === fid;
  mainDiv.innerHTML = `<div class="frame-card${mainReorder ? ' ov-reorder' : ''}" data-mfid="${fid}">
    <div class="frame-num"><span class="frame-label-tag" data-editlabel="${fid}">${f.label || '#'}</span><button class="vtab pictxt-btn${
    viewMode ? ' active' : ''
  }" data-mact="pictxt" data-mfid="${fid}">${btnLabel}</button><div class="reorder-group${
    s.reorderFid === fid ? ' active' : ''
  }${s.verReorderFid !== null ? ' locked' : ''}"><button class="vtab-add" data-mact="moveup" data-mfid="${fid}">▲</button>${
    s.reorderFid === fid
      ? `<span class="reorder-label" data-mact="reorderdone" data-mfid="${fid}">DONE</span>`
      : `<span class="reorder-label" data-mact="reorderstart" data-mfid="${fid}">re-order</span>`
  }<button class="vtab-add" data-mact="movedown" data-mfid="${fid}">▼</button></div></div>
    <div class="version-body">${mainBody}</div>
    ${s.drawActive[fid] === 'main' ? `<div class="color-row">${colorDotsMain}</div>` : ''}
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
    </div>
  </div>`;

  const mainCard = mainDiv.querySelector('.frame-card')!;
  mainCard.querySelectorAll('.color-dot[data-omfid]').forEach((d) =>
    d.addEventListener('click', () => {
      const c = (d as HTMLElement).dataset.color!;
      s.drawColor[fid] = c;
      useStore.setState({ penColor: c });   // one pen (#336)
      s.drawEraser[fid] = false;
      const txt = f.strokes && f.strokes.find((stk: any) => stk.type === 'text');
      if (txt) txt.color = c;
      renderOverviewRow(row, fid);
    })
  );
  mainCard.querySelectorAll('.thick-btn[data-omfid]').forEach((d) =>
    d.addEventListener('click', () => {
      s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
      s.drawEraser[fid] = false;
      renderOverviewRow(row, fid);
    })
  );
  mainCard.querySelectorAll('.eraser-btn[data-omfid]').forEach((d) =>
    d.addEventListener('click', () => {
      s.drawEraser[fid] = !s.drawEraser[fid];
      renderOverviewRow(row, fid);
    })
  );
  mainCard.querySelectorAll('[data-mact]').forEach((b) =>
    b.addEventListener('click', () => {
      const fn = (window as any).__fh_handleMainAction;
      if (fn) fn((b as HTMLElement).dataset.mact!, fid, mainCard as HTMLElement);
      requestAnimationFrame(() => renderOverviewRow(row, fid));
    })
  );
  mainCard.querySelectorAll('[data-editlabel]').forEach((el) =>
    el.addEventListener('click', async () => {
      const currentF = state().frames.find((fr) => fr.id === fid);
      if (!currentF) return;
      const result = await showLabelEdit(currentF.label);
      if (result === null) return;
      renameFrame(fid, result);   // through the store, not onto a stale object (#396)
      bumpRenderTick();
      const fn = (window as any).__fh_renderAll;
      if (fn) fn();
    })
  );
  if (f.drawMode) {
    const cvs = mainCard.querySelector(`#${mcid}`) as HTMLCanvasElement | null;
    if (cvs) {
      restoreMainCanvas(cvs, f);
      if (s.drawActive[fid] === 'main') setupMainDrawing(cvs, fid);
    }
  }

  const verDiv = document.createElement('div');
  verDiv.className = 'overview-versions';

  tabs.forEach((ver: any, vi: number) => {
    const vcard = document.createElement('div');
    vcard.className = 'ov-ver-card';
    const vcid = 'ov_vc_' + fid + '_' + vi;
    const isVReorder = s.verReorderFid === fid && s.verReorderStrip === companionStrip;
    const isActive = vi === ai;
    const colorDotsVer = drawToolbarHTML(fid, 'data-ovfid', fid);
    const isExpanded = isActive && s.ovExpandedFid === fid;
    const cardClass =
      mainReorder ? 'ov-reorder' : (isVReorder && isActive ? 'ov-moving' : isActive ? 'ov-active' : '') + (isExpanded ? ' ov-expanded' : '');
    const reorderHTML =
      tabs.length > 1 && isActive
        ? `<div class="reorder-group${isVReorder ? ' active' : ''}"><button class="vtab-add" data-ovmove="left" data-fid="${fid}"${moveArrowOff(tabs, vi, 'left')} title="Move left">◀</button>${
            isVReorder
              ? `<span class="reorder-label" data-ovreorderdone="${fid}">DONE</span>`
              : `<span class="reorder-label" data-ovreorderstart="${fid}">move</span>`
          }<button class="vtab-add" data-ovmove="right" data-fid="${fid}"${moveArrowOff(tabs, vi, 'right')} title="Move right">▶</button></div>`
        : '';
    if (ver.hidden) {
      vcard.innerHTML = `<div class="frame-card${cardClass ? ' ' + cardClass : ''}" data-ovfid="${fid}" data-ovi="${vi}">
        <div class="ov-ver-label" style="pointer-events:auto;">${ver.label || tabPrefix + (vi + 1)}<button class="btn" data-ovunhide="${fid}" data-ovunhidevi="${vi}" style="margin-left:auto;font-size:10px;padding:2px 10px;">Un-Hide</button></div>
        <div style="opacity:0.3;pointer-events:none;"><div class="ver-canvas-area"><div class="canvas-wrap" style="aspect-ratio:${f.cropW || 16}/${f.cropH || 9}"><canvas id="${vcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas></div></div></div>
      </div>`;
      const uhBtn = vcard.querySelector(`[data-ovunhide="${fid}"]`) as HTMLElement | null;
      if (uhBtn)
        uhBtn.addEventListener('click', () => {
          unhideVersion(ver, fid, companionStrip);
          renderOverviewRow(row, fid);
          const vd = document.querySelector(`.frame-card[data-vfid="${fid}"][data-strip="${companionStrip}"]`) as HTMLElement | null;
          if (vd) renderVersionFrame(vd, fid, companionStrip);
        });
      const cvs = vcard.querySelector(`#${vcid}`) as HTMLCanvasElement | null;
      if (cvs) restoreCanvas(cvs, ver);
      verDiv.appendChild(vcard);
      return;
    }
    vcard.style.opacity = '';
    vcard.innerHTML = `<div class="frame-card${cardClass ? ' ' + cardClass : ''}" data-ovfid="${fid}" data-ovi="${vi}">
      <div class="ov-ver-label"><span class="frame-label-tag ver-label-combo" data-oveditver="${fid}">${state().projectType === 'fitting' ? '' : (f.label || '#') + ' '}${getFrameStripLabel(f, companionStrip)}</span><span class="g4-ver-tab">${ver.label || tabPrefix + (vi + 1)}</span>${reorderHTML}</div>
      <div class="ver-canvas-area"><div class="canvas-wrap${
        s.drawActive[fid] === companionStrip && isActive ? ' draw-active' : ''
      }" style="aspect-ratio:${f.cropW || 16}/${f.cropH || 9}"><canvas id="${vcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas>${
      ver.pictureDeleted && !ver.bgImage ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>` : ver.type === 'empty' ? `<div class="canvas-hint"><span>${canvasHintFor(companionStrip, 'click to choose action')}</span></div>` : ''
    }${starHTML(fid, vi, companionStrip)}${stripTagHTML(fid, vi, companionStrip)}</div></div>
      ${s.drawActive[fid] === companionStrip && isActive ? `<div class="color-row">${colorDotsVer}</div>` : ''}
      <div class="version-actions">
        <button class="act-btn" data-action="upload" data-fid="${fid}">Load</button>
        <button class="act-btn${s.drawActive[fid] === companionStrip && isActive ? ' active' : ''}" data-action="draw" data-fid="${fid}">DRAW</button>
        <button class="act-btn" data-action="camera" data-fid="${fid}">◎ CAM</button>
        <button class="act-btn" data-action="text" data-fid="${fid}">WRITE</button>
        <button class="act-btn" data-action="copy" data-fid="${fid}">Copy</button>
        <button class="act-btn" data-action="paste" data-fid="${fid}">Paste</button>
        <button class="act-btn" data-action="clear" data-fid="${fid}">HIDE</button>
        <button class="act-btn${getStripPrevFrameState(fid, companionStrip) ? '' : ' disabled'}" data-action="undo" data-fid="${fid}"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 19v-2h7.1c1.15 0 2.13-.4 2.93-1.2.8-.8 1.2-1.78 1.2-2.93s-.4-2.13-1.2-2.93c-.8-.8-1.78-1.2-2.93-1.2H7.83l2.59 2.59L9 12.74 4 7.74l5-5 1.41 1.41L7.83 6.74H14.1c1.71 0 3.16.6 4.36 1.8s1.8 2.65 1.8 4.36-.6 3.16-1.8 4.36-2.65 1.8-4.36 1.8H7Z"/></svg></button>
      </div>
    </div>`;
    const fc = vcard.querySelector('.frame-card') as HTMLElement;
    // Version label rename
    fc.querySelectorAll('[data-oveditver]').forEach((el) =>
      el.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!f) return;
        const result = await showVerLabelEdit(f.label, getFrameStripLabel(f, companionStrip));
        if (result === null) return;
        setFrameStripLabel(f, companionStrip, result);
        const fn = (window as any).__fh_renderAll;
        if (fn) fn();
      })
    );
    fc.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.act-btn,.color-dot,.thick-btn,.eraser-btn,.vtab-add,.reorder-label,[data-oveditver],[data-setup-fid],[data-striptag-fid],[data-setup-hint],[data-setup-remove-fid]')) return;
      if (!document.contains(fc)) return;
      if (state().drawingInProgress || state().drawSuppressClick) return;
      if ((e.target as HTMLElement).tagName === 'CANVAS' && s.drawActive[fid] && vi === getStripActiveTab(fid, companionStrip)) return;
      let mainDrawWasClosed = false;
      for (const k in s.drawActive) {
        if (s.drawActive[+k] === 'main') {
          s.drawActive[+k] = null;
          s.drawEraser[+k] = false;
          mainDrawWasClosed = true;
          if (parseInt(k) !== fid) {
            const mRow = document.querySelector(`#overviewScroll .overview-row[data-ofid="${k}"]`) as HTMLElement | null;
            if (mRow) renderOverviewRow(mRow, parseInt(k));
          }
        }
      }
      if (mainDrawWasClosed) {
        setStripActiveTab(fid, companionStrip, vi);
        useStore.setState({ ovExpandedFid: fid });
        renderOverviewRow(row, fid);
        return;
      }
      const prevFid = s.ovExpandedFid;
      if (prevFid !== null) {
        if (prevFid !== fid) ovCollapseExpanded();
        else if (s.drawActive[fid] || s.drawEraser[fid]) {
          s.drawActive[fid] = null;
          s.drawEraser[fid] = false;
        }
      }
      const wasActive = vi === getStripActiveTab(fid, companionStrip);
      const wasExpanded = prevFid === fid && wasActive;
      if (wasActive && wasExpanded) {
        ovCollapseExpanded();
        return;
      }
      useStore.setState({ ovExpandedFid: fid });
      if (!wasActive) {
        setStripActiveTab(fid, companionStrip, vi);
        renderOverviewRow(row, fid);
        return;
      }
      row.querySelectorAll('.ov-ver-card .frame-card.ov-expanded').forEach((c) => c.classList.remove('ov-expanded'));
      fc.classList.add('ov-expanded');
    });
    fc.querySelectorAll('.color-dot[data-ovfid]').forEach((d) =>
      d.addEventListener('click', () => {
        const c = (d as HTMLElement).dataset.color!;
        s.drawColor[fid] = c;
        useStore.setState({ penColor: c });   // one pen (#336)
        s.drawEraser[fid] = false;
        const txt = ver.strokes && ver.strokes.find((stk: any) => stk.type === 'text');
        if (txt) txt.color = c;
        renderOverviewRow(row, fid);
      })
    );
    fc.querySelectorAll('.thick-btn[data-ovfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
        s.drawEraser[fid] = false;
        renderOverviewRow(row, fid);
      })
    );
    fc.querySelectorAll('.eraser-btn[data-ovfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawEraser[fid] = !s.drawEraser[fid];
        renderOverviewRow(row, fid);
      })
    );
    fc.querySelectorAll('.act-btn[data-action]').forEach((b) =>
      b.addEventListener('click', () => {
        if (vi !== ai) setStripActiveTab(fid, companionStrip, vi);
        useStore.setState({ overviewAction: true });
        const scrollId = stripScrollId(companionStrip);
        const vStripCard = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        const fn = (window as any).__fh_handleAction;
        if (fn) fn((b as HTMLElement).dataset.action!, fid, vStripCard || fc, false, companionStrip);
        const action = (b as HTMLElement).dataset.action!;
        const asyncActions = ['upload', 'camera', 'text'];
        if (!asyncActions.includes(action)) {
          useStore.setState({ overviewAction: false });
          requestAnimationFrame(() => renderOverviewRow(row, fid));
        }
      })
    );
    fc.querySelectorAll('[data-ovmove]').forEach((b) =>
      b.addEventListener('click', () => {
        for (const k in s.drawActive) s.drawActive[+k] = null;
        useStore.setState({ reorderFid: null, swipeHighlightFid: null });
        const dir = (b as HTMLElement).dataset.ovmove! as 'left' | 'right';
        moveStripVersion(fid, companionStrip, dir);     // the one path (#531)
        useStore.setState({ verReorderFid: fid, verReorderStrip: companionStrip });
        renderOverviewRow(row, fid);
      })
    );
    const startBtn = fc.querySelector('[data-ovreorderstart]') as HTMLElement | null;
    if (startBtn)
      startBtn.addEventListener('click', () => {
        for (const k in s.drawActive) s.drawActive[+k] = null;
        useStore.setState({ reorderFid: null, swipeHighlightFid: null, verReorderFid: fid, verReorderStrip: companionStrip });
        renderOverviewRow(row, fid);
      });
    const doneBtn = fc.querySelector('[data-ovreorderdone]') as HTMLElement | null;
    if (doneBtn)
      doneBtn.addEventListener('click', () => {
        useStore.setState({ verReorderFid: null, verReorderStrip: null });
        renderOverviewRow(row, fid);
      });
    const cvs = fc.querySelector(`#${vcid}`) as HTMLCanvasElement | null;
    if (cvs) {
      restoreCanvas(cvs, ver);
      if (ver.type !== 'empty' && s.drawActive[fid] === companionStrip && isActive) {
        // setupDrawing in expanded version card
        const setupFn = (window as any).__fh_setupDrawing;
        if (setupFn) setupFn(cvs, fid, vi, companionStrip);
      }
    }
    verDiv.appendChild(vcard);
  });

  const addCard = document.createElement('div');
  addCard.className = 'ov-add-card';
  addCard.innerHTML = `<span class="ov-add-label">+ New ${state().projectType === 'fitting' ? 'Look' : 'Version'}</span>`;
  addCard.addEventListener('click', () => {
    const fn = (window as any).__fh_clearAllDrawActive;
    if (fn) fn();
    const n = tabs.length + 1;
    addNewStripVersion(fid, companionStrip, { id: n, label: tabPrefix + n, type: 'empty', strokes: [], bgImage: null });
    renderOverviewRow(row, fid);
    const vd = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
    if (vd) renderVersionFrame(vd, fid);
  });
  const firstHiddenIdx = tabs.findIndex((t: any) => t.hidden);
  if (firstHiddenIdx > 0) {
    verDiv.insertBefore(addCard, verDiv.children[firstHiddenIdx]);
  } else {
    verDiv.appendChild(addCard);
  }

  row.innerHTML = '';
  row.appendChild(mainDiv);
  row.appendChild(verDiv);
  revealActiveVersionTab(row);
}

/* ── GRID4 view ─────────────────────────────────────────────── */

export function renderGrid4(): void {
  const overviewScroll = document.getElementById('overviewScroll')!;
  overviewScroll.innerHTML = '';
  const visibleFrames = getVisibleFrames();
  if (!visibleFrames.length) return;
  visibleFrames.forEach((f) => {
    const row = document.createElement('div');
    row.className = 'overview-row g4-row' + (isNewlyAddedFrame(f.id) ? ' frame-just-added' : '');
    row.dataset.ofid = String(f.id);
    renderGrid4Row(row, f.id);
    overviewScroll.appendChild(row);
  });
}

export function renderGrid4Row(row: HTMLElement, fid: number): void {
  const s = state();
  const f = s.frames.find((x: any) => x.id === fid);
  if (!f) return;
  row.innerHTML = '';
  const companionStrip: StripType = (s.activeStrips.find((st: string) => st !== 'main') || 'ver') as StripType;

  // ── Hidden frame — collapsed bar with Un-Hide (only in ALL mode) ──
  if (f.hidden && s.activeGroupId === null) {
    const tabs = getStripVersions(fid, companionStrip) || [];
    const ai = getStripActiveTab(fid, companionStrip) || 0;
    const tabsHTML = tabs
      .map(
        (t: any, i: number) =>
          `<span class="vtab${i === ai ? ' active' : ''}" style="pointer-events:none;">${t.label}</span>`
      )
      .join('');
    const hiddenDiv = document.createElement('div');
    hiddenDiv.style.cssText = 'width:100%;';
    hiddenDiv.innerHTML = `<div class="frame-card" style="padding:0;background:rgba(51,51,51,0.4);border-color:rgba(255,255,255,0.12);">
      <div class="frame-num" style="gap:8px;">
        ${f.label ? `<span class="frame-label-tag">${f.label}</span>` : '<span style="color:var(--text-faint);font-style:italic;">hidden</span>'}
        <div class="version-tabs" style="pointer-events:none;opacity:0.4;">${tabsHTML}</div>
        <button class="btn" data-unhide="${fid}" style="margin-left:auto;font-size:10px;padding:2px 10px;">Un-Hide</button>
      </div>
    </div>`;
    hiddenDiv.querySelector(`[data-unhide="${fid}"]`)!.addEventListener('click', () => {
      unhideFrame(fid);
      renderGrid4Row(row, fid);
    });
    row.appendChild(hiddenDiv);
    return;
  }

  const tabs = getStripVersions(fid, companionStrip) || [];
  const tabPrefix = stripTabPrefix(companionStrip);
  const ar = `${f.cropW || 16}/${f.cropH || 9}`;

  // ── Main frame card ──
  const mainWrap = document.createElement('div');
  mainWrap.className = 'g4-main';
  const mcid = 'g4_mc_' + fid;
  const colorDotsMain = drawToolbarHTML(fid, 'data-omfid', fid);
  const viewMode = s.showText[fid];
  let mainBody = '';
  if (viewMode === 'text') {
    mainBody = `<div class="canvas-wrap text-view" style="aspect-ratio:${ar}"><textarea class="frame-text-edit" data-textfid="${fid}" placeholder="No text — click to add">${f.textContent || ''}</textarea></div>`;
  } else {
    mainBody = `<div class="canvas-wrap${s.drawActive[fid] === 'main' ? ' draw-active' : ''}" style="aspect-ratio:${ar}">${
      (f.drawMode || !f.src)
        ? `<canvas id="${mcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas>`
        : `<img src="${f.src}" decoding="sync" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;">`
    }${f.pictureDeleted && !f.src ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>` : ''}${talentHintHTML(f)}${setupTagHTML(fid)}</div>`;
  }
  const btnLabel =
    viewMode === 'text'
      ? 'Pic/<span class="ptt-bold">Txt</span>'
      : '<span class="ptt-bold">Pic</span>/Txt';
  const mainReorder = s.reorderFid === fid;
  mainWrap.innerHTML = `<div class="frame-card${mainReorder ? ' ov-reorder' : ''}" data-mfid="${fid}">
    <div class="frame-num"><span class="frame-label-tag" data-editlabel="${fid}">${f.label || '#'}</span><button class="vtab pictxt-btn${viewMode ? ' active' : ''}" data-mact="pictxt" data-mfid="${fid}">${btnLabel}</button><div class="reorder-group${
    s.reorderFid === fid ? ' active' : ''
  }${s.verReorderFid !== null ? ' locked' : ''}"><button class="vtab-add" data-mact="moveup" data-mfid="${fid}">▲</button>${
    s.reorderFid === fid
      ? `<span class="reorder-label" data-mact="reorderdone" data-mfid="${fid}">DONE</span>`
      : `<span class="reorder-label" data-mact="reorderstart" data-mfid="${fid}">order</span>`
  }<button class="vtab-add" data-mact="movedown" data-mfid="${fid}">▼</button></div></div>
    <div class="version-body">${mainBody}</div>
    ${s.drawActive[fid] === 'main' ? `<div class="color-row">${colorDotsMain}</div>` : ''}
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
    </div>
  </div>`;

  // Wire main card events
  const mainCard = mainWrap.querySelector('.frame-card')!;
  mainCard.querySelectorAll('.color-dot[data-omfid]').forEach((d) =>
    d.addEventListener('click', () => {
      s.drawColor[fid] = (d as HTMLElement).dataset.color!;
      useStore.setState({ penColor: (d as HTMLElement).dataset.color! });   // one pen (#336)
      s.drawEraser[fid] = false;
      renderGrid4Row(row, fid);
    })
  );
  mainCard.querySelectorAll('.thick-btn[data-omfid]').forEach((d) =>
    d.addEventListener('click', () => {
      s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
      s.drawEraser[fid] = false;
      renderGrid4Row(row, fid);
    })
  );
  mainCard.querySelectorAll('.eraser-btn[data-omfid]').forEach((d) =>
    d.addEventListener('click', () => {
      s.drawEraser[fid] = !s.drawEraser[fid];
      renderGrid4Row(row, fid);
    })
  );
  mainCard.querySelectorAll('[data-mact]').forEach((b) =>
    b.addEventListener('click', () => {
      const fn = (window as any).__fh_handleMainAction;
      if (fn) fn((b as HTMLElement).dataset.mact!, fid, mainCard as HTMLElement);
      requestAnimationFrame(() => renderGrid4Row(row, fid));
    })
  );
  mainCard.querySelectorAll('[data-editlabel]').forEach((el) =>
    el.addEventListener('click', async () => {
      const currentF = state().frames.find((fr) => fr.id === fid);
      if (!currentF) return;
      const result = await showLabelEdit(currentF.label);
      if (result === null) return;
      renameFrame(fid, result);   // through the store, not onto a stale object (#396)
      bumpRenderTick();
      const fn = (window as any).__fh_renderAll;
      if (fn) fn();
    })
  );
  if (f.drawMode) {
    const cvs = mainCard.querySelector(`#${mcid}`) as HTMLCanvasElement | null;
    if (cvs) {
      restoreMainCanvas(cvs, f);
      if (s.drawActive[fid] === 'main') setupMainDrawing(cvs, fid);
    }
  }
  row.appendChild(mainWrap);
  // A FITTING'S PICK shows no main card (globals.css) — the talent's name stands above its looks.
  if (s.projectType === 'fitting') {
    const nm = document.createElement('div');
    nm.className = 'g4-talent-name';
    nm.textContent = f.label || 'Name';
    row.appendChild(nm);
  }

  // ── Versions wrapper ──
  const versionsWrap = document.createElement('div');
  versionsWrap.className = 'g4-versions';

  // ── Version cards ──
  tabs.forEach((ver: any, vi: number) => {
    const colWrap = document.createElement('div');
    colWrap.className = 'g4-ver-col';
    const vcid = 'g4_vc_' + fid + '_' + vi;

    // ── Hidden version — dimmed with Un-Hide ──
    if (ver.hidden) {
      colWrap.innerHTML = `<div class="frame-card" data-ovfid="${fid}" data-ovi="${vi}">
        <div class="ov-ver-label" style="pointer-events:auto;">${ver.label || tabPrefix + (vi + 1)}<button class="btn" data-ovunhide="${fid}" data-ovunhidevi="${vi}" style="margin-left:auto;font-size:10px;padding:2px 10px;">Un-Hide</button></div>
        <div style="opacity:0.3;pointer-events:none;"><div class="ver-canvas-area"><div class="canvas-wrap" style="aspect-ratio:${ar}"><canvas id="${vcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas></div></div></div>
      </div>`;
      const uhBtn = colWrap.querySelector(`[data-ovunhide="${fid}"]`) as HTMLElement | null;
      if (uhBtn)
        uhBtn.addEventListener('click', () => {
          unhideVersion(ver, fid, companionStrip);
          renderGrid4Row(row, fid);
          const vd = document.querySelector(`.frame-card[data-vfid="${fid}"][data-strip="${companionStrip}"]`) as HTMLElement | null;
          if (vd) renderVersionFrame(vd, fid, companionStrip);
        });
      const cvs = colWrap.querySelector(`#${vcid}`) as HTMLCanvasElement | null;
      if (cvs) restoreCanvas(cvs, ver);
      versionsWrap.appendChild(colWrap);
      return;
    }

    const isActive = vi === (getStripActiveTab(fid, companionStrip) || 0);
    const isVReorder = s.verReorderFid === fid && s.verReorderStrip === companionStrip;
    const colorDotsVer = drawToolbarHTML(fid, 'data-ovfid', fid);
    const cardClass =
      mainReorder ? 'ov-reorder' : (isVReorder && isActive ? 'ov-moving' : isActive ? 'ov-active' : '');
    const reorderHTML =
      tabs.length > 1 && isActive
        ? `<div class="reorder-group${isVReorder ? ' active' : ''}"><button class="vtab-add" data-ovmove="left" data-fid="${fid}"${moveArrowOff(tabs, vi, 'left')} title="Move left">◀</button>${
            isVReorder
              ? `<span class="reorder-label" data-ovreorderdone="${fid}">DONE</span>`
              : `<span class="reorder-label" data-ovreorderstart="${fid}">move</span>`
          }<button class="vtab-add" data-ovmove="right" data-fid="${fid}"${moveArrowOff(tabs, vi, 'right')} title="Move right">▶</button></div>`
        : '';
    colWrap.innerHTML = `<div class="frame-card${cardClass ? ' ' + cardClass : ''}" data-ovfid="${fid}" data-ovi="${vi}">
      <div class="frame-num ver-frame-num"><span class="frame-label-tag ver-label-combo" data-g4verlabel="${fid}">${state().projectType === 'fitting' ? '' : (f.label || '#') + ' '}${getFrameStripLabel(f, companionStrip)}</span><span class="g4-ver-tab">${ver.label || tabPrefix + (vi + 1)}</span>${reorderHTML}</div>
      <div class="ver-canvas-area"><div class="canvas-wrap${
        s.drawActive[fid] === companionStrip && isActive ? ' draw-active' : ''
      }" style="aspect-ratio:${ar}"><canvas id="${vcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas>${
      ver.pictureDeleted && !ver.bgImage ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>` : ver.type === 'empty' ? `<div class="canvas-hint"><span>${canvasHintFor(companionStrip, 'click to choose action')}</span></div>` : ''
    }${starHTML(fid, vi, companionStrip)}${stripTagHTML(fid, vi, companionStrip)}</div></div>
      ${s.drawActive[fid] === companionStrip && isActive ? `<div class="color-row">${colorDotsVer}</div>` : ''}
      <div class="version-actions">
        <button class="act-btn" data-action="upload" data-fid="${fid}">Load</button>
        <button class="act-btn${s.drawActive[fid] === companionStrip && isActive ? ' active' : ''}" data-action="draw" data-fid="${fid}">DRAW</button>
        <button class="act-btn" data-action="camera" data-fid="${fid}">◎ CAM</button>
        <button class="act-btn" data-action="text" data-fid="${fid}">WRITE</button>
        <button class="act-btn" data-action="copy" data-fid="${fid}">Copy</button>
        <button class="act-btn" data-action="paste" data-fid="${fid}">Paste</button>
        <button class="act-btn" data-action="clear" data-fid="${fid}">HIDE</button>
        <button class="act-btn${getStripPrevFrameState(fid, companionStrip) ? '' : ' disabled'}" data-action="undo" data-fid="${fid}"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M7 19v-2h7.1c1.15 0 2.13-.4 2.93-1.2.8-.8 1.2-1.78 1.2-2.93s-.4-2.13-1.2-2.93c-.8-.8-1.78-1.2-2.93-1.2H7.83l2.59 2.59L9 12.74 4 7.74l5-5 1.41 1.41L7.83 6.74H14.1c1.71 0 3.16.6 4.36 1.8s1.8 2.65 1.8 4.36-.6 3.16-1.8 4.36-2.65 1.8-4.36 1.8H7Z"/></svg></button>
      </div>
    </div>`;

    const fc = colWrap.querySelector('.frame-card') as HTMLElement;
    // Click on version card → select it
    fc.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.act-btn,.color-dot,.thick-btn,.eraser-btn,[data-g4verlabel],[data-setup-fid],[data-striptag-fid],[data-setup-hint],[data-setup-remove-fid]')) return;
      if (state().drawingInProgress || state().drawSuppressClick) return;
      if ((e.target as HTMLElement).tagName === 'CANVAS' && s.drawActive[fid] && vi === getStripActiveTab(fid, companionStrip)) return;
      setStripActiveTab(fid, companionStrip, vi);
      renderGrid4Row(row, fid);
    });
    // Version label rename (same as TWIN mode)
    fc.querySelectorAll('[data-g4verlabel]').forEach((el) =>
      el.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!f) return;
        const result = await showVerLabelEdit(f.label, getFrameStripLabel(f, companionStrip));
        if (result === null) return;
        setFrameStripLabel(f, companionStrip, result);
        const fn = (window as any).__fh_renderAll;
        if (fn) fn();
      })
    );
    fc.querySelectorAll('.color-dot[data-ovfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawColor[fid] = (d as HTMLElement).dataset.color!;
        useStore.setState({ penColor: (d as HTMLElement).dataset.color! });   // one pen (#336)
        s.drawEraser[fid] = false;
        renderGrid4Row(row, fid);
      })
    );
    fc.querySelectorAll('.thick-btn[data-ovfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
        s.drawEraser[fid] = false;
        renderGrid4Row(row, fid);
      })
    );
    fc.querySelectorAll('.eraser-btn[data-ovfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawEraser[fid] = !s.drawEraser[fid];
        renderGrid4Row(row, fid);
      })
    );
    fc.querySelectorAll('.act-btn[data-action]').forEach((b) =>
      b.addEventListener('click', () => {
        if (vi !== (getStripActiveTab(fid, companionStrip) || 0)) setStripActiveTab(fid, companionStrip, vi);
        useStore.setState({ overviewAction: true });
        const scrollId = stripScrollId(companionStrip);
        const vStripCard = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        const fn = (window as any).__fh_handleAction;
        if (fn) fn((b as HTMLElement).dataset.action!, fid, vStripCard || fc, false, companionStrip);
        const action = (b as HTMLElement).dataset.action!;
        const asyncActions = ['upload', 'camera', 'text'];
        if (!asyncActions.includes(action)) {
          useStore.setState({ overviewAction: false });
          requestAnimationFrame(() => renderGrid4Row(row, fid));
        }
      })
    );
    // Version move handlers (◀▶)
    fc.querySelectorAll('[data-ovmove]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        for (const k in s.drawActive) s.drawActive[+k] = null;
        useStore.setState({ reorderFid: null, swipeHighlightFid: null });
        const dir = (b as HTMLElement).dataset.ovmove! as 'left' | 'right';
        moveStripVersion(fid, companionStrip, dir);     // the one path (#531)
        useStore.setState({ verReorderFid: fid, verReorderStrip: companionStrip });
        renderGrid4Row(row, fid);
      })
    );
    const startBtn = fc.querySelector('[data-ovreorderstart]') as HTMLElement | null;
    if (startBtn)
      startBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        for (const k in s.drawActive) s.drawActive[+k] = null;
        useStore.setState({ reorderFid: null, swipeHighlightFid: null, verReorderFid: fid, verReorderStrip: companionStrip });
        renderGrid4Row(row, fid);
      });
    const doneBtn = fc.querySelector('[data-ovreorderdone]') as HTMLElement | null;
    if (doneBtn)
      doneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        useStore.setState({ verReorderFid: null, verReorderStrip: null });
        renderGrid4Row(row, fid);
      });
    const cvs = fc.querySelector(`#${vcid}`) as HTMLCanvasElement | null;
    if (cvs) {
      restoreCanvas(cvs, ver);
      if (ver.type !== 'empty' && s.drawActive[fid] === companionStrip && isActive) {
        const setupFn = (window as any).__fh_setupDrawing;
        if (setupFn) setupFn(cvs, fid, vi, companionStrip);
      }
    }
    versionsWrap.appendChild(colWrap);
  });

  // ── "+ New Version" card ──
  const addCard = document.createElement('div');
  addCard.className = 'ov-add-card g4-add-card';
  addCard.innerHTML = `<span class="ov-add-label">+ New ${state().projectType === 'fitting' ? 'Look' : 'Version'}</span>`;
  addCard.addEventListener('click', () => {
    const fn = (window as any).__fh_clearAllDrawActive;
    if (fn) fn();
    const n = tabs.length + 1;
    addNewStripVersion(fid, companionStrip, { id: n, label: tabPrefix + n, type: 'empty', strokes: [], bgImage: null });
    renderGrid4Row(row, fid);
    const vd = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
    if (vd) renderVersionFrame(vd, fid);
  });
  versionsWrap.appendChild(addCard);

  row.appendChild(versionsWrap);
  revealActiveVersionTab(row);
}

/* ── GRID 3×2 view ─────────────────────────────────────────────── */
// 3-column grid of MAIN frame cards.  Hidden frames are completely
// invisible.  Groups are respected via getVisibleFrames().  A black
// page-separator line is inserted after every 6 visible cards.

export function renderGrid3x2(): void {
  const overviewScroll = document.getElementById('overviewScroll')!;
  overviewScroll.innerHTML = '';
  const s = state();
  // In 3×2, hidden frames are fully invisible (not a collapsed bar)
  const allFrames = getVisibleFrames();
  const visibleFrames = s.activeGroupId !== null
    ? allFrames
    : allFrames.filter((f: any) => !f.hidden);
  if (!visibleFrames.length) return;

  const container = document.createElement('div');
  container.className = 'grid3x2-container' + (s.reorderFid !== null ? ' g3-reorder-mode' : '');
  // A fitting's CAST, drawn afresh: every card shows its best look again (the star
  // rule) — a look one only peeked at with the arrows is not kept.
  if (s.projectType === 'fitting') for (const vf of visibleFrames) delete s.crossCompare[vf.id];

  visibleFrames.forEach((f: any, idx: number) => {
    // Page separator after every 6 frames
    if (idx > 0 && idx % 6 === 0) {
      const sep = document.createElement('div');
      sep.className = 'grid3x2-page-sep';
      container.appendChild(sep);
    }
    const cardWrap = document.createElement('div');
    cardWrap.className = 'grid3x2-card-wrap' + (isNewlyAddedFrame(f.id) ? ' g3-just-added' : '');
    cardWrap.dataset.g3fid = String(f.id);
    renderGrid3x2Card(cardWrap, f.id);
    container.appendChild(cardWrap);
  });
  // "+ NEW" — A FITTING'S OWN WAY TO ADD A TALENT (17 Dec 2026, Roman): the
  // buttons under a card are gone in CAST, so NEW gets the next free place
  // after the last card. The place is as big as a card (page colour); the button
  // in its middle is about a quarter of it: 60 % black, no outline, white, two
  // lines. NOT a .grid3x2-card-wrap — the drag-reorder and the scribble zones
  // count those. Not while a group is open, and not while re-ordering.
  if (s.projectType === 'fitting' && s.activeGroupId === null && s.reorderFid === null) {
    const last = visibleFrames[visibleFrames.length - 1];
    const tile = document.createElement('div');
    tile.className = 'g3-new-tile';
    tile.innerHTML = '<button type="button" class="g3-new-btn" id="g3NewTalentBtn"><span>+</span><span>NEW</span></button>';
    tile.querySelector('button')!.addEventListener('click', () => {
      const lastCard = container.querySelector(`.grid3x2-card-wrap[data-g3fid="${last.id}"] .frame-card`) as HTMLElement | null;
      const fn = (window as any).__fh_handleMainAction;
      if (fn && lastCard) fn('new', last.id, lastCard);
    });
    container.appendChild(tile);
  }
  overviewScroll.appendChild(container);

  // Set per-element margins: inter-row gap accounts for text area height
  requestAnimationFrame(() => recalcGrid3x2Margins());

  // Wire pinch-to-zoom (idempotent — only attaches listeners once)
  wireGrid3x2PinchZoom();

  // Scribble overlays + toggle button
  requestAnimationFrame(() => {
    attachScribbleOverlays();
    injectScribbleButton();
  });

  // Anything outside the reorder controls acts as DONE (blur)
  _wireGrid3x2ReorderBlur();
}

/** Recalculate grid3x2 per-element margins (call on render AND on resize).
 *  All vertical gaps = 3vw — matches column-gap and side padding. */
export function recalcGrid3x2Margins(): void {
  const container = document.querySelector('.grid3x2-container') as HTMLElement | null;
  if (!container) return;
  // (a fitting's CAST: 1 % everywhere — Roman, 17 Dec; all other projects 2 % as before)
  const vw2 = Math.round(window.innerWidth * (state().projectType === 'fitting' ? 0.01 : 0.02));
  container.style.rowGap = '0';
  // All card-wraps: uniform bottom margin = 2vw
  container.querySelectorAll('.grid3x2-card-wrap').forEach((cw: Element) => {
    (cw as HTMLElement).style.marginBottom = vw2 + 'px';
  });
  // Separator: same gap above and below (2vw).
  // Cards before separator keep their marginBottom (= vw2), so marginTop = 0.
  // The "+ NEW" place of a fitting is as tall as a card, so its button sits level with
  // the card beside it — and it holds its row open when it stands alone in one.
  const tile = container.querySelector('.g3-new-tile') as HTMLElement | null;
  const firstCard = container.querySelector('.grid3x2-card-wrap .frame-card') as HTMLElement | null;
  if (tile && firstCard) tile.style.height = firstCard.offsetHeight + 'px';
  container.querySelectorAll('.grid3x2-page-sep').forEach((sep: Element) => {
    const el = sep as HTMLElement;
    el.style.marginTop = '0';
    el.style.marginBottom = vw2 + 'px';
  });
}

/* ── A FITTING HAS NO MAIN PICTURE (17 Dec 2026, Roman — "Way B", docs/fitting-plan-17dec.md) ──
 * A talent's card in CAST is its stack of LOOKS. It shows the look with the MOST
 * STARS; none starred → the first. Arrows and swipe go 1, 2, 3 — look 1 never
 * twice, and never a "main" picture. A tap on the photo opens LOOKS on that
 * talent; PICK under the card opens PICK on it. The card keeps the main card's
 * frame (name, re-order, HIDE = the whole talent); only its picture is a look's.
 * Hidden looks are never shown. Old fittings keep their TALENT picture in the
 * data — it is simply not drawn. */
export function bestLookIdx(fid: number): number {
  const looks = getStripVersions(fid, 'ver') || [];
  // most stars first; among equals a look that HAS something on it before an empty one; then the earlier one
  let best = -1, bestScore = -1;
  for (let i = 0; i < looks.length; i++) {
    const v: any = looks[i];
    if (v.hidden) continue;
    const filled = v.type !== 'empty' || !!v.bgImage || (v.strokes && v.strokes.length > 0);
    const score = versionStars(v) * 2 + (filled ? 1 : 0);
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;                                   // -1: this talent has no look to show
}
function _nextLook(fid: number, from: number, dir: -1 | 1): number {
  const looks = getStripVersions(fid, 'ver') || [];
  for (let i = from + dir; i >= 0 && i < looks.length; i += dir) if (!looks[i].hidden) return i;
  return -1;
}
/** CAST → LOOKS, on this talent (and on the look the card was showing). */
export function fittingGoToLooks(fid: number, lookIdx: number): void {
  if (lookIdx >= 0) setStripActiveTab(fid, 'ver', lookIdx);
  useStore.setState({ activeStrips: ['ver'] as any, currentViewMode: 'ver' as any, needsStripVisible: false, notesStripVisible: false });
  (window as any).__fh_renderAll?.();
  const land = () => (document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null)?.scrollIntoView({ block: 'center' });
  requestAnimationFrame(() => requestAnimationFrame(land));
  trace(`fitting: CAST → LOOKS on talent ${fid}${lookIdx >= 0 ? `, look ${lookIdx + 1}` : ''}`);
}
/** CAST → PICK, on this talent. */
export function fittingGoToPick(fid: number): void {
  useStore.setState({ activeStrips: ['main', 'ver'] as any, needsStripVisible: false, notesStripVisible: false });
  (window as any).__fh_setViewMode?.('grid4');
  const land = () => (document.querySelector(`#overviewScroll .g4-row[data-ofid="${fid}"]`) as HTMLElement | null)?.scrollIntoView({ block: 'start' });
  requestAnimationFrame(() => requestAnimationFrame(land));
  trace(`fitting: CAST → PICK on talent ${fid}`);
}
function _addFittingLookNav(wrap: HTMLElement, fid: number, lookIdx: number): void {
  const cw = wrap.querySelector('.canvas-wrap') as HTMLElement | null;
  if (!cw) return;
  const step = (dir: -1 | 1) => {
    const n = _nextLook(fid, lookIdx, dir);
    if (n < 0) return;
    state().crossCompare[fid] = n;
    setStripActiveTab(fid, 'ver', n);
    renderGrid3x2Card(wrap, fid);
  };
  if (lookIdx >= 0) {
    const prev = _nextLook(fid, lookIdx, -1), next = _nextLook(fid, lookIdx, 1);
    cw.insertAdjacentHTML('beforeend',
      (prev >= 0 ? '<button class="nav-arrow nav-arrow-left" data-g3nav="left">‹</button>' : '') +
      (next >= 0 ? '<button class="nav-arrow nav-arrow-right" data-g3nav="right">›</button>' : ''));
    cw.querySelectorAll('[data-g3nav]').forEach((btn) =>
      btn.addEventListener('click', (e) => { e.stopPropagation(); step((btn as HTMLElement).dataset.g3nav === 'left' ? -1 : 1); }));
    if (isTouch) {
      let sx = 0, sy = 0;
      cw.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
      cw.addEventListener('touchend', (e) => {
        const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
        if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
        if (state().setupMode) return;
        step(dx < 0 ? 1 : -1);
      });
    }
  }
  // A TAP ON THE PHOTO → LOOKS. Not on the stars, the arrows, the full-screen
  // arrow or a tag; not while re-ordering.
  cw.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('.star-btn, .nav-arrow, .max-btn, .strip-tag, .setup-tag, button, a')) return;
    if (state().reorderFid !== null || state().setupMode) return;
    fittingGoToLooks(fid, lookIdx);
  });
}

export function renderGrid3x2Card(wrap: HTMLElement, fid: number): void {
  const s = state();
  const f = s.frames.find((x: any) => x.id === fid);
  if (!f) return;
  wrap.classList.toggle('orphaned', !!f.orphaned);
  // Reorder mode locks the rest of the UI until DONE is pressed. The container
  // flag drives the lock; the per-wrap flag marks the one draggable frame.
  wrap.classList.toggle('g3-reorder-target', s.reorderFid === fid);
  const g3Container = wrap.parentElement;
  if (g3Container) g3Container.classList.toggle('g3-reorder-mode', s.reorderFid !== null);
  wrap.innerHTML = '';

  // Grid 3×2 always uses 'ver' as companion — same as MAIN STRIP SINGLE VIEW
  const companionStrip: StripType = 'ver';
  const compareIdx = s.crossCompare[fid] ?? -1;
  // A fitting never takes the "version" branch below: its card is the main card's
  // frame with a look as its picture (see above).
  const fit = s.projectType === 'fitting';
  let lookIdx = -1;
  let look: any = null;
  if (fit) {
    const looks = getStripVersions(fid, companionStrip) || [];
    lookIdx = compareIdx >= 0 && compareIdx < looks.length && !looks[compareIdx].hidden ? compareIdx : bestLookIdx(fid);
    look = lookIdx >= 0 ? looks[lookIdx] : null;
    if (lookIdx >= 0) s.crossCompare[fid] = lookIdx;
  }
  const isCompare = !fit && compareIdx >= 0;
  const ar = `${f.cropW || 16}/${f.cropH || 9}`;

  if (isCompare) {
    // ── Showing VERSION content (after cross-swipe) ──
    const tabs = getStripVersions(fid, companionStrip) || [];
    const ai = Math.min(compareIdx, Math.max(tabs.length - 1, 0));
    if (!tabs.length) return;
    const ver = tabs[ai];
    if (!ver) return;
    const vcid = `g3_vc_${fid}_${ai}`;
    const tabPrefix = stripTabPrefix(companionStrip);
    const colorDots = drawToolbarHTML(fid, 'data-g3vfid', fid);

    // Version tabs row
    const tabsHTML = tabs.map((t: any, i: number) =>
      `<button class="vtab${i === ai ? ' active' : ''}" data-g3tab="${fid}" data-g3idx="${i}">${t.label || tabPrefix + (i + 1)}</button>`
    ).join('') + `<button class="vtab-add" data-g3vadd="${fid}">+</button>`;

    const mainReorder = s.reorderFid === fid;
    const vHas = stripHasContent(fid, 'ver') ? ' has-content' : '';
    const sHas = stripHasContent(fid, 'floor') ? ' has-content' : '';
    const rHas = stripHasContent(fid, 'refs') ? ' has-content' : '';
    const fn = s.frameNeeds[fid];
    const nHas = fn && (Object.values(fn.toggles).some(Boolean) || Object.values(fn.counters).some((c: number) => c > 0) || Object.values(fn.memos).some((m: string) => m.length > 0) || Object.values(fn.locationToggles).some(Boolean)) ? ' has-content' : '';
    const ntHas = frameHasNoteContent(fid) ? ' has-content' : '';
    const _ph = Math.min(window.innerWidth, window.innerHeight) <= 430;
    const quickBtnsVer = quickBtnsFor(fid, { ver: vHas, floor: sHas, refs: rHas, needs: nHas, notes: ntHas }, _ph);
    wrap.innerHTML = `${quickBtnsVer}<div class="frame-card${mainReorder ? ' g3-reorder-active' : ''}" data-g3fid="${fid}">
      <div class="frame-num ver-frame-num">
        <span class="frame-label-tag">${state().projectType === 'fitting' ? '' : (f.label || '#') + ' '}${getFrameStripLabel(f, companionStrip)}</span>
        <div class="version-tabs">${tabsHTML}</div>
      </div>
      <div class="ver-canvas-area"><div class="canvas-wrap${
        s.drawActive[fid] === companionStrip ? ' draw-active' : ''
      }" style="aspect-ratio:${ar}"><canvas id="${vcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas>${
        ver.pictureDeleted && !ver.bgImage ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>` : ver.type === 'empty' ? `<div class="canvas-hint"><span>${canvasHintFor(companionStrip)}</span></div>` : ''
      }${starHTML(fid, ai, companionStrip)}${stripTagHTML(fid, ai, companionStrip)}</div></div>
      ${s.drawActive[fid] === companionStrip ? `<div class="color-row">${colorDots}</div>` : ''}
      <div class="version-actions">
        ${newShotButtonHTML(fid)}
        <button class="act-btn" data-action="upload" data-fid="${fid}">Load</button>
        <button class="act-btn${s.drawActive[fid] === companionStrip ? ' active' : ''}" data-action="draw" data-fid="${fid}">DRAW</button>
        <button class="act-btn" data-action="camera" data-fid="${fid}">◎ CAM</button>
        <button class="act-btn" data-action="text" data-fid="${fid}">WRITE</button>
        <button class="act-btn" data-action="clear" data-fid="${fid}">HIDE</button>
      </div>
    </div>`;

    // VERSN / SKETCH / REFS / NEEDS buttons (same as main content branch)
    const versnBtnV = wrap.querySelector(`[data-g3versn="${fid}"]`) as HTMLElement | null;
    if (versnBtnV) versnBtnV.addEventListener('click', () => {
      ensureStripVersions(fid, 'ver');
      const hasCon = stripHasContent(fid, 'ver');
      const startVi = hasCon ? getStripActiveTab(fid, 'ver') : 0;
      openFullscreen(fid, startVi, 'ver', hasCon ? undefined : 'cam', true);
    });
    const sketchBtnV = wrap.querySelector(`[data-g3sketch="${fid}"]`) as HTMLElement | null;
    if (sketchBtnV) sketchBtnV.addEventListener('click', () => {
      ensureStripVersions(fid, 'floor');
      const hasCon = stripHasContent(fid, 'floor');
      const startVi = hasCon ? getStripActiveTab(fid, 'floor') : 0;
      openFullscreen(fid, startVi, 'floor', undefined, true);
    });
    const refsBtnV = wrap.querySelector(`[data-g3refs="${fid}"]`) as HTMLElement | null;
    if (refsBtnV) refsBtnV.addEventListener('click', () => {
      ensureStripVersions(fid, 'refs');
      const hasCon = stripHasContent(fid, 'refs');
      const startVi = hasCon ? getStripActiveTab(fid, 'refs') : 0;
      openFullscreen(fid, startVi, 'refs', undefined, true);
    });
    const needsBtnV = wrap.querySelector(`[data-g3needs="${fid}"]`) as HTMLElement | null;
    if (needsBtnV) needsBtnV.addEventListener('click', () => {
      _openNeedsModal(fid);
    });
    const notesBtnV = wrap.querySelector(`[data-g3notes="${fid}"]`) as HTMLElement | null;
    if (notesBtnV) notesBtnV.addEventListener('click', () => {
      _openNotesModal(fid);
    });
    // Wire version tab clicks
    wrap.querySelectorAll('[data-g3tab]').forEach((t) =>
      t.addEventListener('click', () => {
        const idx = parseInt((t as HTMLElement).dataset.g3idx!);
        s.crossCompare[fid] = idx;
        setStripActiveTab(fid, companionStrip, idx);
        renderGrid3x2Card(wrap, fid);
      })
    );
    // Wire + button
    const addBtn = wrap.querySelector(`[data-g3vadd="${fid}"]`) as HTMLElement | null;
    if (addBtn) addBtn.addEventListener('click', () => {
      const n = tabs.length + 1;
      addNewStripVersion(fid, companionStrip, { id: n, label: tabPrefix + n, type: 'empty', strokes: [], bgImage: null });
      const newTabs = getStripVersions(fid, companionStrip);
      s.crossCompare[fid] = newTabs.length - 1;
      setStripActiveTab(fid, companionStrip, newTabs.length - 1);
      renderGrid3x2Card(wrap, fid);
    });
    // Wire action buttons (same pattern as grid4 version cards)
    // +SH / +TL on a 3x2 card cross-swiped to a version (19 Nov) — not on the
    // phone, where the 3x2 row has no New either (globals.css, the 430 px rule).
    wireNewShotButton(wrap, fid);
    wrap.querySelectorAll('.act-btn[data-action]').forEach((b) =>
      b.addEventListener('click', () => {
        setStripActiveTab(fid, companionStrip, ai);
        useStore.setState({ overviewAction: true });
        const scrollId = stripScrollId(companionStrip);
        const vStripCard = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        const fc = wrap.querySelector('.frame-card') as HTMLElement;
        const fn = (window as any).__fh_handleAction;
        if (fn) fn((b as HTMLElement).dataset.action!, fid, vStripCard || fc, false, companionStrip);
        const action = (b as HTMLElement).dataset.action!;
        const asyncActions = ['upload', 'camera', 'text'];
        if (!asyncActions.includes(action)) {
          useStore.setState({ overviewAction: false });
          requestAnimationFrame(() => renderGrid3x2Card(wrap, fid));
        }
      })
    );
    // Color toolbar wiring
    wrap.querySelectorAll('.color-dot[data-g3vfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawColor[fid] = (d as HTMLElement).dataset.color!;
        useStore.setState({ penColor: (d as HTMLElement).dataset.color! });   // one pen (#336)
        s.drawEraser[fid] = false;
        renderGrid3x2Card(wrap, fid);
      })
    );
    wrap.querySelectorAll('.thick-btn[data-g3vfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
        s.drawEraser[fid] = false;
        renderGrid3x2Card(wrap, fid);
      })
    );
    wrap.querySelectorAll('.eraser-btn[data-g3vfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawEraser[fid] = !s.drawEraser[fid];
        renderGrid3x2Card(wrap, fid);
      })
    );
    // Restore version canvas
    const cvs = wrap.querySelector(`#${vcid}`) as HTMLCanvasElement | null;
    if (cvs && ver) {
      restoreCanvas(cvs, ver);
      if (ver.type !== 'empty' && s.drawActive[fid] === companionStrip) {
        const setupFn = (window as any).__fh_setupDrawing;
        if (setupFn) setupFn(cvs, fid, ai, companionStrip);
      }
    }
    // Cross-swipe/arrows: swipe left → back to main
    _addGrid3x2Nav(wrap, fid, true);

  } else {
    // ── Showing MAIN content (default state) ──
    const mcid = `g3_mc_${fid}`;
    const colorDots = drawToolbarHTML(fid, 'data-g3mfid', fid);
    const viewMode = s.showText[fid];
    let bodyHTML = '';
    const lcid = `g3_lk_${fid}`;
    if (fit) {
      // THE PICTURE OF A TALENT'S CARD IS A LOOK (words of the empty card: Roman, 17 Dec)
      const lookEmpty = !look || look.type === 'empty';
      bodyHTML = `<div class="canvas-wrap g3-look" style="aspect-ratio:${ar}"><canvas id="${lcid}" width="${f.cropW || 540}" height="${f.cropH || 960}"></canvas>${
        look && look.pictureDeleted && !look.bgImage ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>`
          : lookEmpty ? `<div class="canvas-hint main-hint"><span>tap to add<br><b>LOOKS</b><br>for this talent</span></div>` : ''
      }${look && !lookEmpty ? starHTML(fid, lookIdx, companionStrip) + stripTagHTML(fid, lookIdx, companionStrip) : ''}</div>`;
    } else if (viewMode === 'text') {
      bodyHTML = `<div class="canvas-wrap text-view" style="aspect-ratio:${ar}"><textarea class="frame-text-edit" data-textfid="${fid}" placeholder="No text — click to add">${f.textContent || ''}</textarea></div>`;
    } else {
      bodyHTML = `<div class="canvas-wrap${s.drawActive[fid] === 'main' ? ' draw-active' : ''}" style="aspect-ratio:${ar}">${
        (f.drawMode || !f.src)
          ? `<canvas id="${mcid}" width="${f.cropW || 960}" height="${f.cropH || 540}"></canvas>`
          : `<img src="${f.src}" decoding="sync" style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;">`
      }${f.pictureDeleted && !f.src ? `<div class="canvas-hint picts-deleted"><span>You deleted this picture</span></div>` : ''}${talentHintHTML(f)}${setupTagHTML(fid)}</div>`;
    }
    const btnLabel = viewMode === 'text'
      ? 'Pic/<span class="ptt-bold">Txt</span>'
      : '<span class="ptt-bold">Pic</span>/Txt';

    const g3Reorder = s.reorderFid === fid;
    // SKETCH / NEEDS quick-access buttons above card
    const vHas2 = stripHasContent(fid, 'ver') ? ' has-content' : '';
    const sHas2 = stripHasContent(fid, 'floor') ? ' has-content' : '';
    const rHas2 = stripHasContent(fid, 'refs') ? ' has-content' : '';
    const fn2 = s.frameNeeds[fid];
    const nHas2 = fn2 && (Object.values(fn2.toggles).some(Boolean) || Object.values(fn2.counters).some((c: number) => c > 0) || Object.values(fn2.memos).some((m: string) => m.length > 0) || Object.values(fn2.locationToggles).some(Boolean)) ? ' has-content' : '';
    const ntHas2 = frameHasNoteContent(fid) ? ' has-content' : '';
    const _ph2 = Math.min(window.innerWidth, window.innerHeight) <= 430;
    const quickBtnsHTML = quickBtnsFor(fid, { ver: vHas2, floor: sHas2, refs: rHas2, needs: nHas2, notes: ntHas2 }, _ph2);
    wrap.innerHTML = `${quickBtnsHTML}<div class="frame-card${g3Reorder ? ' g3-reorder-active' : ''}" data-g3fid="${fid}">
      <div class="frame-num"><span class="frame-label-tag" data-editlabel="${fid}">${f.label || '#'}</span>${fit && look && look.type !== 'empty' ? `<span class="g3-look-tab">${look.label || stripTabPrefix(companionStrip) + (lookIdx + 1)}</span>` : ''}<button class="vtab pictxt-btn${
      viewMode ? ' active' : ''
    }" data-mact="pictxt" data-mfid="${fid}">${btnLabel}</button><div class="reorder-group${
      s.reorderFid === fid ? ' active' : ''
    }${s.verReorderFid !== null ? ' locked' : ''}"><button class="vtab-add" data-mact="moveup" data-mfid="${fid}">◄</button>${
      s.reorderFid === fid
        ? `<span class="reorder-label" data-mact="reorderdone" data-mfid="${fid}">DONE</span>`
        : `<span class="reorder-label" data-mact="reorderstart" data-mfid="${fid}">re-order</span>`
    }<button class="vtab-add" data-mact="movedown" data-mfid="${fid}">►</button></div></div>
      <div class="version-body">${bodyHTML}</div>
      ${s.drawActive[fid] === 'main' ? `<div class="color-row">${colorDots}</div>` : ''}
      <div class="version-actions">
        <button class="act-btn" data-mact="new" data-mfid="${fid}">New</button>
        <button class="act-btn" data-mact="upload" data-mfid="${fid}">Load</button>
        <button class="act-btn${s.drawActive[fid] === 'main' ? ' active' : ''}" data-mact="draw" data-mfid="${fid}">DRAW</button>
        <button class="act-btn" data-mact="camera" data-mfid="${fid}">◎ CAM</button>
        <button class="act-btn" data-mact="write" data-mfid="${fid}">WRITE</button>
        <button class="act-btn" data-mact="delete" data-mfid="${fid}">HIDE</button>${fit ? `<button class="act-btn g3-pick-btn" data-g3pick="${fid}">PICK</button>` : ''}
      </div>
    </div>
    <div class="g3-text-block" data-g3text="${fid}" contenteditable="false">${f.textContent ? f.textContent.replace(/</g, '&lt;').replace(/>/g, '&gt;') : ''}</div>`;

    const card = wrap.querySelector('.frame-card')!;

    // THE TEXT UNDER THE CARD IS READ-ONLY (17 Oct, Roman): it used to turn
    // editable on a tap — a second way to change the same text, and the one
    // that fought the hardware keyboard. The text is changed through PIC/TXT
    // on the card only. Long text scrolls by finger, no tap needed.

    // VERSN button — open fullscreen on ver strip
    const versnBtn = wrap.querySelector(`[data-g3versn="${fid}"]`) as HTMLElement | null;
    if (versnBtn) versnBtn.addEventListener('click', () => {
      ensureStripVersions(fid, 'ver');
      const hasCon = stripHasContent(fid, 'ver');
      const startVi = hasCon ? getStripActiveTab(fid, 'ver') : 0;
      openFullscreen(fid, startVi, 'ver', hasCon ? undefined : 'cam', true);
    });
    // SKETCH button — open fullscreen draw on floor/sketch strip
    const sketchBtn = wrap.querySelector(`[data-g3sketch="${fid}"]`) as HTMLElement | null;
    if (sketchBtn) sketchBtn.addEventListener('click', () => {
      ensureStripVersions(fid, 'floor');
      const hasCon = stripHasContent(fid, 'floor');
      const startVi = hasCon ? getStripActiveTab(fid, 'floor') : 0;
      openFullscreen(fid, startVi, 'floor', undefined, true);
    });
    // REFS button — open fullscreen on refs strip
    const refsBtn = wrap.querySelector(`[data-g3refs="${fid}"]`) as HTMLElement | null;
    if (refsBtn) refsBtn.addEventListener('click', () => {
      ensureStripVersions(fid, 'refs');
      const hasCon = stripHasContent(fid, 'refs');
      const startVi = hasCon ? getStripActiveTab(fid, 'refs') : 0;
      openFullscreen(fid, startVi, 'refs', undefined, true);
    });
    // NEEDS button — open modal overlay with NEEDS card
    const needsBtn = wrap.querySelector(`[data-g3needs="${fid}"]`) as HTMLElement | null;
    if (needsBtn) needsBtn.addEventListener('click', () => {
      _openNeedsModal(fid);
    });
    // NOTES button — open modal overlay with NOTES card
    const notesBtn = wrap.querySelector(`[data-g3notes="${fid}"]`) as HTMLElement | null;
    if (notesBtn) notesBtn.addEventListener('click', () => {
      _openNotesModal(fid);
    });
    // Color toolbar wiring
    card.querySelectorAll('.color-dot[data-g3mfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawColor[fid] = (d as HTMLElement).dataset.color!;
        useStore.setState({ penColor: (d as HTMLElement).dataset.color! });   // one pen (#336)
        s.drawEraser[fid] = false;
        renderGrid3x2Card(wrap, fid);
      })
    );
    card.querySelectorAll('.thick-btn[data-g3mfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawWidth[fid] = parseInt((d as HTMLElement).dataset.tw!);
        s.drawEraser[fid] = false;
        renderGrid3x2Card(wrap, fid);
      })
    );
    card.querySelectorAll('.eraser-btn[data-g3mfid]').forEach((d) =>
      d.addEventListener('click', () => {
        s.drawEraser[fid] = !s.drawEraser[fid];
        renderGrid3x2Card(wrap, fid);
      })
    );
    // Action buttons
    card.querySelectorAll('[data-mact]').forEach((b) =>
      b.addEventListener('click', (e) => {
        const act = (b as HTMLElement).dataset.mact!;
        // HIDE in 3×2 — show same confirmation modal as other views
        if (act === 'delete') {
          e.stopPropagation();
          const s2 = state();
          if (s2.activeGroupId !== null) {
            // Inside a group: confirm removal from group
            const gid = s2.activeGroupId;
            showConfirm('Remove this frame and all its versions from this group?\nYou can still find the frame in group ALL.').then((ok) => {
              if (!ok) return;
              useStore.setState({ scrollHideGuard: Date.now() + 600 });
              removeFrameFromGroup(fid, gid);
              updateFrameBadge();
              const renderFn = (window as any).__fh_renderGrid3x2;
              if (renderFn) renderFn();
            });
          } else {
            // ALL view: hide or permanent delete
            showDeleteChoice().then((choice) => {
              if (!choice) return;
              useStore.setState({ scrollHideGuard: Date.now() + 600 });
              if (choice === 'hide') {
                f.hidden = true;
              } else {
                const s3 = state();
                // Record tombstones BEFORE removing from state
                recordTombstone('frame', f.serverFrameId);
                // Also tombstone all synced versions across all strips
                for (const stripId of Object.keys(s3.stripVersions)) {
                  const vers = s3.stripVersions[stripId]?.[fid];
                  if (!vers) continue;
                  for (const v of vers) recordTombstone('version', v.serverVersionId);
                }
                const idx2 = s3.frames.findIndex((x: any) => x.id === fid);
                if (idx2 >= 0) s3.frames.splice(idx2, 1);
                delete s3.versions[fid];
                delete s3.activeTab[fid];
                delete s3.drawColor[fid];
              }
              updateFrameBadge();
              const renderFn = (window as any).__fh_renderGrid3x2;
              if (renderFn) renderFn();
            });
          }
          return;
        }
        const fn = (window as any).__fh_handleMainAction;
        if (fn) fn(act, fid, card as HTMLElement);
        // Async actions (write, upload, camera) re-render in their own callbacks
        const asyncActs = ['write', 'upload', 'camera'];
        if (!asyncActs.includes(act)) {
          requestAnimationFrame(() => {
            // 'new' is deliberately excluded: handleMainAction already calls
            // renderAll(), which rebuilds this whole grid. Rebuilding it a
            // second time here threw away the freshly created card — including
            // its flash — before the browser had painted once.
            if (act !== 'new') renderGrid3x2Card(wrap, fid);
          });
        }
      })
    );
    // Label edit
    card.querySelectorAll('[data-editlabel]').forEach((el) =>
      el.addEventListener('click', async () => {
        const currentF = state().frames.find((fr) => fr.id === fid);
        if (!currentF) return;
        const result = await showLabelEdit(currentF.label);
        if (result === null) return;
        renameFrame(fid, result);   // through the store, not onto a stale object (#396)
        bumpRenderTick();
        const fn = (window as any).__fh_renderGrid3x2;
        if (fn) fn();
      })
    );
    // Canvas setup
    if (fit) {
      const lcvs = card.querySelector(`#${lcid}`) as HTMLCanvasElement | null;
      if (lcvs && look) restoreCanvas(lcvs, look);
      (card.querySelector(`[data-g3pick="${fid}"]`) as HTMLElement | null)?.addEventListener('click', (e) => { e.stopPropagation(); fittingGoToPick(fid); });
    } else if (f.drawMode) {
      const cvs = card.querySelector(`#${mcid}`) as HTMLCanvasElement | null;
      if (cvs) {
        restoreMainCanvas(cvs, f);
        if (s.drawActive[fid] === 'main') setupMainDrawing(cvs, fid);
      }
    }
    // NOTE: canvas click no longer exits 3×2 into the MAIN strip view — tapping
    // a card in 3×2 should do nothing. Navigation stays on the explicit buttons.
    // Cross-swipe/arrows: swipe right → show version content
    if (fit) _addFittingLookNav(wrap, fid, lookIdx);
    else if (!s.drawActive[fid]) _addGrid3x2Nav(wrap, fid, false);
  }
  // NOTE: wireSetupClicks is NOT called here — the global call in renderAll
  // (render.ts line 156) already wires all [data-setup-fid] buttons. Adding
  // a second handler here would cause double-toggle (assign then immediately
  // unassign) so the click appears to do nothing.

  // Desktop drag-and-drop reorder (arrows keep working alongside this)
  _addGrid3x2DragReorder(wrap, fid);

  // After card re-render, refresh the page-level scribble canvas
  requestAnimationFrame(() => {
    import('./scribble').then(({ refreshScribbleOverlays }) => refreshScribbleOverlays());
  });
  revealActiveVersionTab(wrap);
}

/**
 * Commit a new visible-frame order coming from a 3×2 drag. Mirrors the SORT BY
 * story-flow logic: rearranges only the visible frames and leaves any
 * non-visible frames sitting in their original slots.
 */

/**
 * The quick buttons above each CAST BOARD / grid card.
 * FITTING projects show only the strips they use, under fitting names.
 */
function quickBtnsFor(fid: number, has: Record<string, string>, short: boolean): string {
  const b = (cls: string, attr: string, label: string) =>
    `<button class="g3-quick-btn${cls}" ${attr}="${fid}">${label}</button>`;
  // THE PROJECT'S OWN NAMES (#510) — these read ANGLE/SKETCH/REFS/NEEDS/NOTES
  // whatever the strips were called; Roman, 12 September. Where the card is
  // narrow the name is cut to five letters, as SKTCH/NEED/NOTE were.
  const st = state();
  const strip = (id: StripType) => st.stripDefs.find((d) => d.id === id)?.buttonLabel ?? id.toUpperCase();
  const col = (id: 'needs' | 'notes') => columnName(id).buttonLabel;
  const fit = (label: string) => (short && label.length > 5 ? label.slice(0, 5) : label);
  if (st.projectType === 'fitting') {
    return `<div class="g3-quick-btns">${
      b(has.ver, 'data-g3versn', fit(strip('ver')))}${
      b(has.refs, 'data-g3refs', fit(strip('refs')))}${
      b(has.notes, 'data-g3notes', fit(col('notes')))}</div>`;
  }
  return `<div class="g3-quick-btns">${
    b(has.ver, 'data-g3versn', fit(strip('ver')))}${
    b(has.floor, 'data-g3sketch', fit(strip('floor')))}${
    b(has.refs, 'data-g3refs', fit(strip('refs')))}${
    b(has.needs, 'data-g3needs', fit(col('needs')))}${
    b(has.notes, 'data-g3notes', fit(col('notes')))}</div>`;
}

function _commitGrid3x2Order(newFids: number[]): void {
  const s = state();
  if (s.activeGroupId !== null) {
    const group = s.groups.find((g) => g.id === s.activeGroupId);
    if (!group) return;
    const movedSet = new Set(newFids);
    const slots: number[] = [];
    for (let i = 0; i < group.frameIds.length; i++) {
      if (movedSet.has(group.frameIds[i])) slots.push(i);
    }
    const ids = [...group.frameIds];
    for (let i = 0; i < newFids.length; i++) ids[slots[i]] = newFids[i];
    const newGroups = s.groups.map((g) => (g.id === group.id ? { ...g, frameIds: ids } : g));
    useStore.setState({ groups: newGroups });
    return;
  }
  const frames = [...s.frames];
  const movedSet = new Set(newFids);
  const slots: number[] = [];
  for (let i = 0; i < frames.length; i++) {
    if (movedSet.has(frames[i].id)) slots.push(i);
  }
  const byId = new Map(frames.map((f) => [f.id, f]));
  for (let i = 0; i < newFids.length; i++) {
    const f = byId.get(newFids[i]);
    if (f) frames[slots[i]] = f;
  }
  useStore.setState({ frames });
}

/**
 * Drag-to-reorder for 3×2 cards — mouse AND touch. Only active while reorder
 * mode is on. Uses the same interaction as the SORT BY view: a floating clone
 * follows the pointer while the remaining cards translate out of the way, so
 * the grid visibly reflows around the dragged frame.
 */
function _addGrid3x2DragReorder(wrap: HTMLElement, _fid: number): void {
  // Wire once per wrap element. renderGrid3x2Card only swaps innerHTML, so the
  // wrap survives re-renders — re-wiring would stack duplicate listeners that
  // keep firing after reorder mode ends.
  if ((wrap as any).__g3DragWired) return;
  (wrap as any).__g3DragWired = true;

  const DRAG_THRESHOLD = 8;
  const EDGE_ZONE = 130;
  const SCROLL_SPEED = 22;

  /** Draggable only while THIS frame is the one with re-order active (red outline). */
  const dragArmed = (): number | null => {
    const id = parseInt(wrap.dataset.g3fid || '', 10);
    if (!Number.isFinite(id)) return null;
    return state().reorderFid === id ? id : null;
  };

  const onStart = (startX: number, startY: number, fromTouch: boolean) => {
    const fid = dragArmed();
    if (fid === null) return;
    const container = wrap.parentElement;
    if (!container) return;

    const items = Array.from(container.querySelectorAll('.grid3x2-card-wrap')) as HTMLElement[];
    const activeIdx = items.indexOf(wrap);
    if (activeIdx < 0 || items.length < 2) return;

    // The grid may live inside #overviewScroll rather than scrolling the window,
    // so resolve which element actually scrolls and drive everything off that.
    const sp = _getScrollParent();
    const spScrolls = !!sp && sp.scrollHeight > sp.clientHeight + 1;
    const scrollY = () => (spScrolls ? sp!.scrollTop : window.scrollY);
    const scrollByY = (d: number) => {
      if (spScrolls) sp!.scrollTop += d;
      else window.scrollBy(0, d);
    };
    // Vertical band the finger must reach to trigger auto-scroll
    const band = () => {
      if (spScrolls) {
        const r = sp!.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      }
      return { top: 0, bottom: window.innerHeight };
    };

    // Slot geometry captured once, in scroll-space coordinates
    const sx = window.scrollX, sy = scrollY();
    const slots = items.map((it) => {
      const r = it.getBoundingClientRect();
      return { left: r.left + sx, top: r.top + sy, w: r.width, h: r.height };
    });

    let dragging = false;
    let clone: HTMLElement | null = null;
    let dropIdx = activeIdx;
    let lastX = startX, lastY = startY;
    let scrollRAF = 0;
    let grabDX = 0, grabDY = 0;

    const layout = (idx: number) => {
      // order[slot] = index of the item that should sit in that slot
      const order = items.map((_, i) => i).filter((i) => i !== activeIdx);
      order.splice(idx, 0, activeIdx);
      for (let slot = 0; slot < order.length; slot++) {
        const it = order[slot];
        if (it === activeIdx) continue;
        const dx = slots[slot].left - slots[it].left;
        const dy = slots[slot].top - slots[it].top;
        items[it].style.transform = dx || dy ? `translate(${dx}px, ${dy}px)` : '';
      }
    };

    const updateDrop = () => {
      // Nearest slot centre to the pointer — natural for a 2-D grid
      const px = lastX + window.scrollX, py = lastY + scrollY();
      let best = activeIdx, bestD = Infinity;
      for (let i = 0; i < slots.length; i++) {
        const cx = slots[i].left + slots[i].w / 2;
        const cy = slots[i].top + slots[i].h / 2;
        const d = Math.hypot(px - cx, py - cy);
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best !== dropIdx) { dropIdx = best; layout(dropIdx); }
    };

    const autoScroll = () => {
      if (!dragging) return;
      const b = band();
      const downEdge = b.bottom - EDGE_ZONE;
      const upEdge = b.top + EDGE_ZONE;
      if (lastY > downEdge) {
        const t = Math.min((lastY - downEdge) / EDGE_ZONE, 1);
        scrollByY(Math.round(SCROLL_SPEED * t * t + 2));
        updateDrop();
      } else if (lastY < upEdge) {
        const t = Math.min((upEdge - lastY) / EDGE_ZONE, 1);
        scrollByY(-Math.round(SCROLL_SPEED * t * t + 2));
        updateDrop();
      }
      scrollRAF = requestAnimationFrame(autoScroll);
    };

    const begin = () => {
      dragging = true;
      const r = wrap.getBoundingClientRect();
      grabDX = startX - r.left;
      grabDY = startY - r.top;
      container.classList.add('g3-reordering');
      wrap.classList.add('g3-dragging');
      clone = wrap.cloneNode(true) as HTMLElement;
      clone.classList.add('g3-drag-clone');
      clone.classList.remove('g3-dragging');
      clone.style.position = 'fixed';
      clone.style.width = `${r.width}px`;
      clone.style.height = `${r.height}px`;
      clone.style.pointerEvents = 'none';
      clone.style.zIndex = '9999';
      document.body.appendChild(clone);
      useStore.setState({ reorderFid: fid });
      scrollRAF = requestAnimationFrame(autoScroll);
    };

    const onMove = (x: number, y: number) => {
      lastX = x; lastY = y;
      if (!dragging && Math.hypot(x - startX, y - startY) > DRAG_THRESHOLD) begin();
      if (dragging && clone) {
        clone.style.left = `${x - grabDX}px`;
        clone.style.top = `${y - grabDY}px`;
        updateDrop();
      }
    };

    const cleanup = () => {
      if (scrollRAF) { cancelAnimationFrame(scrollRAF); scrollRAF = 0; }
      document.removeEventListener('mousemove', mouseMove);
      document.removeEventListener('mouseup', mouseUp);
      document.removeEventListener('touchmove', touchMove);
      document.removeEventListener('touchend', touchEnd);
      document.removeEventListener('touchcancel', touchEnd);
    };

    const onEnd = () => {
      cleanup();
      for (const it of items) it.style.transform = '';
      if (!dragging) return;
      _g3DragEndedAt = Date.now();
      container.classList.remove('g3-reordering');
      wrap.classList.remove('g3-dragging');
      if (clone) { clone.remove(); clone = null; }

      if (dropIdx !== activeIdx) {
        const order = items.map((_, i) => i).filter((i) => i !== activeIdx);
        order.splice(dropIdx, 0, activeIdx);
        const newFids = order.map((i) => parseInt(items[i].dataset.g3fid || '', 10)).filter(Number.isFinite);
        _commitGrid3x2Order(newFids);
        bumpRenderTick();
        void import('./currentProject').then(({ flushSyncNow }) => flushSyncNow());
      }
      const renderFn = (window as any).__fh_renderGrid3x2;
      if (renderFn) renderFn();
    };

    const mouseMove = (e: MouseEvent) => onMove(e.clientX, e.clientY);
    const mouseUp = () => onEnd();
    const touchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return; // let pinch-zoom through
      if (dragging) e.preventDefault();
      onMove(e.touches[0].clientX, e.touches[0].clientY);
    };
    const touchEnd = () => onEnd();

    if (fromTouch) {
      document.addEventListener('touchmove', touchMove, { passive: false });
      document.addEventListener('touchend', touchEnd);
      document.addEventListener('touchcancel', touchEnd);
    } else {
      document.addEventListener('mousemove', mouseMove);
      document.addEventListener('mouseup', mouseUp);
    }
  };

  // Ignore presses on controls so buttons/arrows keep working
  const IGNORE = '.act-btn,.fs-btn,.star-btn,.nav-arrow,.vtab,.vtab-add,.reorder-label,.color-dot,.thick-btn,.eraser-btn,.g3-quick-btn,input,textarea,[data-editlabel],[data-setup-fid],[data-striptag-fid],[data-setup-hint],[data-setup-remove-fid]';

  wrap.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (dragArmed() === null) return; // not the re-order frame → normal behaviour
    if ((e.target as HTMLElement).closest(IGNORE)) return;
    // Stop the browser's native image/text drag — it swallows mousemove and
    // would kill the custom drag entirely on desktop.
    e.preventDefault();
    onStart(e.clientX, e.clientY, false);
  });

  wrap.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return; // pinch-zoom wins
    if (dragArmed() === null) return; // not the re-order frame → normal scrolling
    if ((e.target as HTMLElement).closest(IGNORE)) return;
    onStart(e.touches[0].clientX, e.touches[0].clientY, true);
  }, { passive: true });
}

/** Timestamp of the last 3×2 drag end — used to swallow the trailing click. */
let _g3DragEndedAt = 0;
let _g3BlurWired = false;

/**
 * Ends 3×2 re-order mode ("blur") on any click that isn't the arrows or DONE —
 * elsewhere in the grid, the toolbars, the strips, the menu, anywhere. Runs in
 * the capture phase so it still fires when a handler stops propagation.
 */
function _wireGrid3x2ReorderBlur(): void {
  if (_g3BlurWired) return;
  _g3BlurWired = true;
  document.addEventListener(
    'click',
    (e) => {
      const s = state();
      if (s.reorderFid === null) return;
      if (s.currentViewMode !== 'grid3x2') return;
      const t = e.target as HTMLElement;
      if (t.closest('.reorder-group')) return; // arrows + DONE
      if (t.closest('.g3-reorder-target')) return; // the frame being moved
      if (Date.now() - _g3DragEndedAt < 300) return; // trailing click after a drag
      clearReorder();
      const renderFn = (window as any).__fh_renderGrid3x2;
      if (renderFn) renderFn();
      // Same as pressing DONE — persist the new order
      void import('./currentProject').then(({ flushSyncNow }) => flushSyncNow());
    },
    true
  );
}

/** Index of the first non-hidden version in a strip (falls back to 0). */
function _firstVisibleVersionIdx(fid: number, strip: StripType): number {
  const vers = getStripVersions(fid, strip);
  for (let i = 0; i < vers.length; i++) {
    if (!vers[i].hidden) return i;
  }
  return 0;
}

/** Add swipe (touch) and arrow (desktop) navigation for 3×2 cards.
 *  @param isVersion true when the card is currently showing version content */
function _addGrid3x2Nav(wrap: HTMLElement, fid: number, isVersion: boolean): void {
  const cw = wrap.querySelector('.canvas-wrap') as HTMLElement | null;
  if (!cw) return;
  const s = state();
  // Grid 3×2 always uses 'ver' — same as MAIN STRIP SINGLE VIEW
  const companionStrip: StripType = 'ver';

  if (isTouch) {
    // Touch: swipe handler
    let sx = 0, sy = 0;
    cw.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    cw.addEventListener('touchend', (e) => {
      const dx = e.changedTouches[0].clientX - sx;
      const dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
      if (state().drawingInProgress) return;
      if (state().setupMode) return; // Block swipe navigation during setup mode
      if (isVersion && dx > 0) {
        const cur = s.crossCompare[fid] ?? 0;
        if (cur > 0) {
          s.crossCompare[fid] = cur - 1;
          setStripActiveTab(fid, companionStrip, cur - 1);
        } else {
          s.crossCompare[fid] = -1; // back to main
        }
        renderGrid3x2Card(wrap, fid);
      } else if (!isVersion && dx < 0) {
        // Entering versions from MAIN — always start at the first version (v1)
        const first = _firstVisibleVersionIdx(fid, companionStrip);
        s.crossCompare[fid] = first;
        setStripActiveTab(fid, companionStrip, first);
        renderGrid3x2Card(wrap, fid);
      } else if (isVersion && dx < 0) {
        const cur = s.crossCompare[fid] ?? 0;
        const tabs = getStripVersions(fid, companionStrip);
        if (cur < tabs.length - 1) {
          s.crossCompare[fid] = cur + 1;
          setStripActiveTab(fid, companionStrip, cur + 1);
          renderGrid3x2Card(wrap, fid);
        }
      }
    });
  }

  // Arrow buttons — always show (touch AND desktop)
  if (isVersion) {
    const cur = s.crossCompare[fid] ?? 0;
    const leftHTML = '<button class="nav-arrow nav-arrow-left" data-g3nav="left">‹</button>';
    const tabs = getStripVersions(fid, companionStrip);
    const rightHTML = cur < tabs.length - 1 ? '<button class="nav-arrow nav-arrow-right" data-g3nav="right">›</button>' : '';
    cw.insertAdjacentHTML('beforeend', leftHTML + rightHTML);
  } else {
    const tabs = getStripVersions(fid, companionStrip);
    if (tabs.length > 0) {
      cw.insertAdjacentHTML('beforeend', '<button class="nav-arrow nav-arrow-right" data-g3nav="right">›</button>');
    }
  }
  cw.querySelectorAll('[data-g3nav]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const dir = (btn as HTMLElement).dataset.g3nav!;
      if (isVersion) {
        if (dir === 'left') {
          const cur = s.crossCompare[fid] ?? 0;
          if (cur > 0) {
            s.crossCompare[fid] = cur - 1;
            setStripActiveTab(fid, companionStrip, cur - 1);
          } else {
            s.crossCompare[fid] = -1; // back to main
          }
        } else {
          const cur = s.crossCompare[fid] ?? 0;
          const tabs = getStripVersions(fid, companionStrip);
          if (cur < tabs.length - 1) {
            s.crossCompare[fid] = cur + 1;
            setStripActiveTab(fid, companionStrip, cur + 1);
          }
        }
      } else {
        // Entering versions from MAIN — always start at the first version (v1)
        const first = _firstVisibleVersionIdx(fid, companionStrip);
        s.crossCompare[fid] = first;
        setStripActiveTab(fid, companionStrip, first);
      }
      renderGrid3x2Card(wrap, fid);
    })
  );
}

// ---------------------------------------------------------------------------
// Pinch-to-zoom for 3×2 grid view (touch devices only)
// ---------------------------------------------------------------------------
const MIN_SCALE = 1;
const MAX_SCALE = 2.5;

let _zoomScale = 1;
let _zoomTx = 0;
let _zoomTy = 0;

// Pinch tracking
let _pinchActive = false;
let _pinchStartDist = 0;
let _pinchStartScale = 1;
let _pinchCenterX = 0;
let _pinchCenterY = 0;
let _pinchStartTx = 0;
let _pinchStartTy = 0;

// One-finger pan tracking (when zoomed in)
let _panActive = false;
let _panStartX = 0;
let _panStartY = 0;
let _panStartTx = 0;
let _panStartTy = 0;


let _zoomWired = false;

function _getContainer(): HTMLElement | null {
  return document.querySelector('.grid3x2-container') as HTMLElement | null;
}

function _getScrollParent(): HTMLElement | null {
  return document.getElementById('overviewScroll');
}

function _applyTransform(container: HTMLElement): void {
  if (_zoomScale <= 1) {
    container.style.transform = '';
    container.style.transformOrigin = '';
  } else {
    container.style.transformOrigin = '0 0';
    container.style.transform = `translate(${_zoomTx}px, ${_zoomTy}px) scale(${_zoomScale})`;
  }
  // (13 Dec) the scribble surface lies over what is on screen — a pinch or a
  // pan moves what is on screen without any scroll, so it is told here.
  (window as unknown as { __fh_scribbleFollow?: () => void }).__fh_scribbleFollow?.();
}

function _clampTranslation(): void {
  const container = _getContainer();
  const scrollParent = _getScrollParent();
  if (!container || !scrollParent) return;

  if (_zoomScale <= 1) {
    _zoomTx = 0;
    _zoomTy = 0;
    return;
  }

  const sp = scrollParent.getBoundingClientRect();
  const scaledW = container.offsetWidth * _zoomScale;
  const scaledH = container.offsetHeight * _zoomScale;

  // Horizontal: content wider than viewport → clamp, otherwise center
  if (scaledW > sp.width) {
    const minTx = sp.width - scaledW;
    _zoomTx = Math.max(minTx, Math.min(0, _zoomTx));
  } else {
    _zoomTx = (sp.width - scaledW) / 2;
  }

  // Vertical: allow scrolling down into zoomed content, clamp top
  if (scaledH > sp.height) {
    const minTy = sp.height - scaledH;
    _zoomTy = Math.max(minTy, Math.min(0, _zoomTy));
  } else {
    _zoomTy = 0;
  }
}

function _touchDist(t1: Touch, t2: Touch): number {
  const dx = t1.clientX - t2.clientX;
  const dy = t1.clientY - t2.clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Get current zoom state (used by scribble module for pinch-zoom). */
export function getZoomState(): { scale: number; tx: number; ty: number } {
  return { scale: _zoomScale, tx: _zoomTx, ty: _zoomTy };
}

/** Set zoom state programmatically (used by scribble module for pinch-zoom). */
export function setZoomState(scale: number, tx: number, ty: number): void {
  _zoomScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
  _zoomTx = tx;
  _zoomTy = ty;
  _clampTranslation();
  const container = _getContainer();
  if (container) _applyTransform(container);
  const scrollParent = _getScrollParent();
  if (scrollParent) scrollParent.style.overflow = _zoomScale > 1 ? 'hidden' : '';
}

/** Reset zoom to 1x (called on view change, draw mode, etc.) */
export function resetGrid3x2Zoom(): void {
  _zoomScale = 1;
  _zoomTx = 0;
  _zoomTy = 0;
  _pinchActive = false;
  _panActive = false;
  const container = _getContainer();
  if (container) {
    container.style.transform = '';
    container.style.transformOrigin = '';
  }
  const scrollParent = _getScrollParent();
  if (scrollParent) {
    scrollParent.style.overflow = '';
  }
}

export function wireGrid3x2PinchZoom(): void {
  if (_zoomWired) return;
  const scrollParent = _getScrollParent();
  if (!scrollParent) return;

  // Check touch support
  if (!('ontouchstart' in window) && navigator.maxTouchPoints < 1) return;

  _zoomWired = true;

  scrollParent.addEventListener('touchstart', (e: TouchEvent) => {
    const container = _getContainer();
    if (!container) return;

    if (e.touches.length === 2) {
      // Start pinch
      e.preventDefault();
      _pinchActive = true;
      _panActive = false;
      _pinchStartDist = _touchDist(e.touches[0], e.touches[1]);
      _pinchStartScale = _zoomScale;
      _pinchStartTx = _zoomTx;
      _pinchStartTy = _zoomTy;

      // Pinch center relative to scroll parent
      const sp = scrollParent.getBoundingClientRect();
      _pinchCenterX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - sp.left;
      _pinchCenterY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - sp.top + scrollParent.scrollTop;

    } else if (e.touches.length === 1 && _zoomScale > 1) {
      // Start one-finger pan when zoomed in
      // Don't preventDefault here — that kills tap/click on buttons.
      // We'll preventDefault in touchmove once we know user is dragging.
      _panActive = true;
      _pinchActive = false;
      _panStartX = e.touches[0].clientX;
      _panStartY = e.touches[0].clientY;
      _panStartTx = _zoomTx;
      _panStartTy = _zoomTy;
    }
  }, { passive: false });

  scrollParent.addEventListener('touchmove', (e: TouchEvent) => {
    const container = _getContainer();
    if (!container) return;

    if (_pinchActive && e.touches.length >= 2) {
      e.preventDefault();
      const dist = _touchDist(e.touches[0], e.touches[1]);
      const ratio = dist / _pinchStartDist;
      let newScale = _pinchStartScale * ratio;
      newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, newScale));

      // Zoom toward pinch center
      const sp = scrollParent.getBoundingClientRect();
      const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - sp.left;
      const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - sp.top + scrollParent.scrollTop;

      // New translation: keep pinch center fixed
      _zoomTx = cx - (cx - _pinchStartTx) * (newScale / _pinchStartScale);
      _zoomTy = cy - (cy - _pinchStartTy) * (newScale / _pinchStartScale);
      _zoomScale = newScale;

      _clampTranslation();
      _applyTransform(container);

      // Disable native scroll when zoomed
      if (_zoomScale > 1) {
        scrollParent.style.overflow = 'hidden';
      }

    } else if (_panActive && e.touches.length === 1 && _zoomScale > 1) {
      e.preventDefault();
      const dx = e.touches[0].clientX - _panStartX;
      const dy = e.touches[0].clientY - _panStartY;
      _zoomTx = _panStartTx + dx;
      _zoomTy = _panStartTy + dy;
      _clampTranslation();
      _applyTransform(container);
    }
  }, { passive: false });

  const endTouch = () => {
    const container = _getContainer();
    _pinchActive = false;
    _panActive = false;

    // Snap back to 1x if near
    if (_zoomScale < 1.05) {
      _zoomScale = 1;
      _zoomTx = 0;
      _zoomTy = 0;
      if (container) {
        container.style.transform = '';
        container.style.transformOrigin = '';
      }
      const sp = _getScrollParent();
      if (sp) sp.style.overflow = '';
    }
  };
  scrollParent.addEventListener('touchend', endTouch);
  scrollParent.addEventListener('touchcancel', endTouch);
}

/** Open NEEDS card for a frame as a modal overlay (75% screen height).
 *  Exported for the test door (#391) — the two places that open it are both
 *  taps on a card, and a test has to be able to reach the same function. */
export function openNeedsModal(fid: number, onClosed?: () => void, from?: () => HTMLElement | null,
                               busyText?: string): void { void import('./tracking').then((m) => m.fhUsed('needs_used')); _openNeedsModal(fid, onClosed, from, busyText); }
/** The NOTES box, for a frame-set card in SORT BY (11 Nov). */
export function openNotesModal(fid: number, onClosed?: () => void, from?: () => HTMLElement | null): void { void import('./tracking').then((m) => m.fhUsed('notes_used')); _openNotesModal(fid, onClosed, from); }

/** WHERE THE BOX GROWS OUT OF, AND SHRINKS BACK INTO (Roman, 11 Nov: opened
 *  from a frame-set card it "appears from the left upper corner"). In 3x2 that
 *  is the shot's picture. Opened from elsewhere, the caller says what was
 *  pressed. Something that is not on screen (the hidden 3x2 card, measured as
 *  a point at 0,0 — the corner he saw) is no place at all: then no animation. */
function _growFrom(fid: number, from?: () => HTMLElement | null): HTMLElement | null {
  const el = from ? from()
    : document.querySelector(`.grid3x2-card-wrap[data-g3fid="${fid}"] .canvas-wrap`) as HTMLElement | null;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const onScreen = r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
  return r.width > 0 && r.height > 0 && onScreen ? el : null;
}

function _openNeedsModal(fid: number, onClosed?: () => void, from?: () => HTMLElement | null, busyText?: string): void {
  if (document.querySelector('.g3-needs-overlay')) return; // already open

  // Capture zoom level before resetting — used to enlarge the modal
  const wasZoomed = _zoomScale > 1.1;
  resetGrid3x2Zoom();

  ensureFrameNeeds(fid);

  // Find source card for animation
  const sourceCard = _growFrom(fid, from);

  // Block scroll/touch behind modal
  document.body.style.overflow = 'hidden';

  const overlay = document.createElement('div');
  overlay.className = 'g3-needs-overlay';

  // Block all events on the overlay backdrop — modal content stays interactive
  const blockBg = (e: Event) => {
    if (!(e.target as HTMLElement).closest('.g3-needs-modal')) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  overlay.addEventListener('click', blockBg, true);
  overlay.addEventListener('touchstart', blockBg, { capture: true, passive: false } as any);
  overlay.addEventListener('touchend', blockBg, { capture: true, passive: false } as any);
  overlay.addEventListener('wheel', blockBg, { capture: true, passive: false });
  overlay.addEventListener('touchmove', blockBg, { capture: true, passive: false });

  // Size = 2× the frame-card from the grid.
  const refFrameCard = document.querySelector('.grid3x2-card-wrap .frame-card') as HTMLElement | null;

  const container = document.createElement('div');
  container.className = 'g3-needs-modal';
  _sizeGridModal(container, refFrameCard, wasZoomed);

  const needsCard = buildNeedsCard(fid);
  container.appendChild(needsCard);

  overlay.appendChild(container);
  document.body.appendChild(overlay);

  // Move action row inside the scrollable needs-body so there's no gap.
  // This only affects the modal — strip view is untouched.
  requestAnimationFrame(() => {
    const needsBody = container.querySelector('.needs-body') as HTMLElement | null;
    const actionRow = container.querySelector('.needs-action-row') as HTMLElement | null;
    if (needsBody && actionRow) {
      needsBody.appendChild(actionRow);
    }
  });

  // Opening animation: zoom from source card
  if (sourceCard) {
    const sourceRect = sourceCard.getBoundingClientRect();
    const modalRect = container.getBoundingClientRect();
    const scaleX = sourceRect.width / modalRect.width;
    const scaleY = sourceRect.height / modalRect.height;
    const translateX = (sourceRect.left + sourceRect.width / 2) - (modalRect.left + modalRect.width / 2);
    const translateY = (sourceRect.top + sourceRect.height / 2) - (modalRect.top + modalRect.height / 2);
    container.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scaleX}, ${scaleY})`;
    container.style.opacity = '0.3';
    requestAnimationFrame(() => { requestAnimationFrame(() => {
      container.style.transition = 'transform 0.18s ease-out, opacity 0.18s ease-out';
      container.style.transform = '';
      container.style.opacity = '1';
      setTimeout(() => { container.style.transition = ''; }, 200);
    }); });
  }

  // Close helper with animation
  let closing = false;
  const doClose = async () => {
    if (closing) return;      // a second tap while it is closing
    closing = true;
    // FINISH WHAT IS BEING TYPED BEFORE THE CARD GOES (#391).
    //
    // A rename in here is committed when its input loses focus. Closing threw
    // the overlay away, and an input REMOVED from the page never fires blur —
    // so the new name was not saved, not sent, and not even kept on the device.
    // Roman: rename in 3x2, click out of the card, and nothing happened.
    //
    // Blurring first makes the app's own commit run, exactly as it does when
    // you click from the heading onto something else inside the card.
    const typing = document.activeElement as HTMLElement | null;
    if (typing && container.contains(typing)) typing.blur();

    // WHOEVER OPENED IT FROM ELSEWHERE REDRAWS ITSELF NOW, BEHIND THE BOX
    // (Roman, 11 Nov: the frame-set cards showed for a moment as they had
    // been, and only then were counted again — "the user can scroll already").
    // The box is still on screen and still takes every touch; when it has
    // shrunk away, what is behind it is already the finished page.
    //
    // AND IT SAYS SO (same day: "he's wondering why it's not closing"). The
    // loading bar of a project being opened, over this box: a line of text and
    // the red bar. Painted first — two frames — then the counting, which holds
    // the page for as long as it takes; never shorter than a quarter of a
    // second, so on a small project it does not just flash.
    if (busyText && onClosed) {
      const cover = document.createElement('div');
      cover.className = 'g3-busy-cover';
      cover.innerHTML = `<div class="progress-label"></div><div class="progress-bar-wrap"><div class="progress-bar" style="width:15%"></div></div>`;
      (cover.firstElementChild as HTMLElement).textContent = busyText;
      container.appendChild(cover);
      const bar = cover.querySelector('.progress-bar') as HTMLElement;
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      bar.style.width = '70%';
      const began = performance.now();
      onClosed();
      bar.style.width = '100%';
      const left = 250 - (performance.now() - began);
      if (left > 0) await new Promise((r) => setTimeout(r, left));
    } else {
      onClosed?.();
    }

    const target = _growFrom(fid, from);
    const doRemove = () => {
      overlay.remove();
      document.body.style.overflow = '';
      const cw = document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
      if (cw) renderGrid3x2Card(cw, fid);
    };
    if (target) {
      const targetRect = target.getBoundingClientRect();
      const modalRect = container.getBoundingClientRect();
      const scaleX = targetRect.width / modalRect.width;
      const scaleY = targetRect.height / modalRect.height;
      const translateX = (targetRect.left + targetRect.width / 2) - (modalRect.left + modalRect.width / 2);
      const translateY = (targetRect.top + targetRect.height / 2) - (modalRect.top + modalRect.height / 2);
      container.style.transition = 'transform 0.18s ease-in, opacity 0.18s ease-in';
      container.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scaleX}, ${scaleY})`;
      container.style.opacity = '0.3';
      setTimeout(doRemove, 200);
    } else {
      doRemove();
    }
  };

  // Tap outside the modal container → close (uses pointerup to avoid pass-through)
  overlay.addEventListener('pointerup', (e) => {
    if (!(e.target as HTMLElement).closest('.g3-needs-modal')) {
      e.preventDefault();
      e.stopPropagation();
      void doClose();
    }
  });
}


/**
 * Size a grid modal at 2.2x its source card, but never past the screen.
 * The zoom factor applied afterwards multiplies the visual size, so the
 * limit has to be divided by it — otherwise the modal grows off-screen.
 */
function _sizeGridModal(container: HTMLElement, refFrameCard: HTMLElement | null, wasZoomed: boolean): void {
  const isPhone = Math.min(window.innerWidth, window.innerHeight) <= 430;
  const z = wasZoomed ? (isPhone ? 1.2 : 1.4) : 1;
  const margin = 24;
  const maxW = (window.innerWidth - margin * 2) / z;
  const maxH = (window.innerHeight - margin * 2) / z;
  if (refFrameCard) {
    const rc = refFrameCard.getBoundingClientRect();
    if (rc.width > 0 && rc.height > 0) {
      container.style.width = Math.min(rc.width * 2.2, maxW) + 'px';
      container.style.height = Math.min(rc.height * 2.2, maxH) + 'px';
    }
  }
  // NO 3x2 CARD TO MEASURE (opened from a frame-set card in SORT BY, 11 Nov):
  // a size of its own, so the box is not just as big as what is in it.
  if (!container.style.width) {
    container.style.width = Math.min(620, maxW) + 'px';
    container.style.height = Math.min(Math.round(window.innerHeight * 0.75), maxH) + 'px';
  }
  container.style.maxWidth = maxW + 'px';
  container.style.maxHeight = maxH + 'px';
  if (wasZoomed) (container.style as any).zoom = String(z);
}

function _openNotesModal(fid: number, onClosed?: () => void, from?: () => HTMLElement | null): void {
  if (document.querySelector('.g3-notes-overlay')) return; // already open

  const wasZoomed = _zoomScale > 1.1;
  resetGrid3x2Zoom();

  ensureFrameNote(fid);

  // Find source card for animation
  const sourceCard = _growFrom(fid, from);

  document.body.style.overflow = 'hidden';

  const overlay = document.createElement('div');
  overlay.className = 'g3-notes-overlay';

  // Block all events on the overlay backdrop
  const blockBg = (e: Event) => {
    if (!(e.target as HTMLElement).closest('.g3-notes-modal')) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  overlay.addEventListener('click', blockBg, true);
  overlay.addEventListener('touchstart', blockBg, { capture: true, passive: false } as any);
  overlay.addEventListener('touchend', blockBg, { capture: true, passive: false } as any);
  overlay.addEventListener('wheel', blockBg, { capture: true, passive: false });
  overlay.addEventListener('touchmove', blockBg, { capture: true, passive: false });

  const refFrameCard = document.querySelector('.grid3x2-card-wrap .frame-card') as HTMLElement | null;

  const container = document.createElement('div');
  container.className = 'g3-notes-modal';
  _sizeGridModal(container, refFrameCard, wasZoomed);

  const notesCard = buildNotesCard(fid);
  container.appendChild(notesCard);

  overlay.appendChild(container);
  document.body.appendChild(overlay);

  // Opening animation: zoom from source card
  if (sourceCard) {
    const sourceRect = sourceCard.getBoundingClientRect();
    const modalRect = container.getBoundingClientRect();
    const scaleX = sourceRect.width / modalRect.width;
    const scaleY = sourceRect.height / modalRect.height;
    const translateX = (sourceRect.left + sourceRect.width / 2) - (modalRect.left + modalRect.width / 2);
    const translateY = (sourceRect.top + sourceRect.height / 2) - (modalRect.top + modalRect.height / 2);
    container.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scaleX}, ${scaleY})`;
    container.style.opacity = '0.3';
    requestAnimationFrame(() => { requestAnimationFrame(() => {
      container.style.transition = 'transform 0.18s ease-out, opacity 0.18s ease-out';
      container.style.transform = '';
      container.style.opacity = '1';
      setTimeout(() => { container.style.transition = ''; }, 200);
    }); });
  }

  // Auto-focus textarea on desktop (note mode only)
  const isPhone = Math.min(window.innerWidth, window.innerHeight) <= 430;
  const isTablet = !isPhone && navigator.maxTouchPoints > 1;
  if (!isPhone && !isTablet) {
    setTimeout(() => {
      const ta = container.querySelector('.notes-textarea') as HTMLTextAreaElement | null;
      if (ta) ta.focus();
    }, 220);
  }

  // Close helper with animation
  const doClose = () => {
    // Save any open note text before closing
    const ta = container.querySelector('.notes-textarea') as HTMLTextAreaElement | null;
    if (ta) {
      const fn = state().frameNotes[fid];
      if (fn) fn.noteText = ta.value;
    }
    // Save any open table edits
    const tbl = container.querySelector('.notes-table[data-notes-tblfid]') as HTMLElement | null;
    if (tbl) {
      const fn = state().frameNotes[fid];
      if (fn) {
        const headers: string[] = [];
        tbl.querySelectorAll('thead input').forEach((inp) => headers.push((inp as HTMLInputElement).value));
        const rows: string[][] = [];
        tbl.querySelectorAll('tbody tr').forEach((tr) => {
          const cells: string[] = [];
          tr.querySelectorAll('textarea').forEach((t) => cells.push((t as HTMLTextAreaElement).value));
          rows.push(cells);
        });
        fn.tableData = { headers, rows };
      }
    }
    bumpRenderTick();
    const flush = (window as any).__fh_flushSyncNow;
    if (flush) flush();

    onClosed?.();   // redrawn behind the box, before it goes (see the NEEDS box)

    const target = _growFrom(fid, from);
    const doRemove = () => {
      overlay.remove();
      document.body.style.overflow = '';
      const cw = document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`) as HTMLElement | null;
      if (cw) renderGrid3x2Card(cw, fid);
    };
    if (target) {
      const targetRect = target.getBoundingClientRect();
      const modalRect = container.getBoundingClientRect();
      const scaleX = targetRect.width / modalRect.width;
      const scaleY = targetRect.height / modalRect.height;
      const translateX = (targetRect.left + targetRect.width / 2) - (modalRect.left + modalRect.width / 2);
      const translateY = (targetRect.top + targetRect.height / 2) - (modalRect.top + modalRect.height / 2);
      container.style.transition = 'transform 0.18s ease-in, opacity 0.18s ease-in';
      container.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scaleX}, ${scaleY})`;
      container.style.opacity = '0.3';
      setTimeout(doRemove, 200);
    } else {
      doRemove();
    }
  };

  // Tap outside the modal container → close
  overlay.addEventListener('pointerup', (e) => {
    if (!(e.target as HTMLElement).closest('.g3-notes-modal')) {
      e.preventDefault();
      e.stopPropagation();
      doClose();
    }
  });
}
