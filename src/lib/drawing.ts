// Canvas drawing primitives — ported verbatim from the original.
// Stroke + text rendering, hit-testing, image-fit drawing, and the
// pointer-event setup for live drawing on a canvas.

import { standInFor } from './lazyPictures';
import { COLORS, state, useStore } from '../store/state';
import type { Frame, Stroke, Version, StripType, FrameSnapshot } from '../store/state';
import { getStripVersions, getStripActiveTab, getStripCrossCompare, setStripPrevFrameState } from './helpers';
import { markFrameDirty, noteStrokeEnded } from './currentProject';
import { trace } from './syncTrace';
import { attachMaxButton } from './maxView';
import { stampChangedContent } from './changeStamps';

// HOW A LINE WENT, SAID WHEN IT WENT BADLY (13 Dec, Roman, SKETCH in 3x2 on the
// desktop: "super slow… almost frozen, and then it does all the movements after
// your mouse"; on the iPad no line at all). The logs of that hour hold no word
// from the drawing itself. So each line now keeps count: how many points, over
// how long, the longest wait between two points (the page was busy with
// something else for that long), and how long finishing the line took. One log
// line, only when a wait was over 150 ms or the finish over 100 ms. Nothing is
// drawn differently.
function lineClock(): { start(): void; point(): void; done(where: string, finishFrom: number): void } {
  let n = 0, t0 = 0, last = 0, worst = 0, worstAt = 0;
  return {
    start() { n = 1; t0 = last = performance.now(); worst = 0; worstAt = 0; },
    point() { const now = performance.now(); if (now - last > worst) { worst = now - last; worstAt = last - t0; } last = now; n++; },
    done(where, finishFrom) {
      const finish = performance.now() - finishFrom;
      if (n > 1 && (worst > 150 || finish > 100)) {
        trace(`drawing (${where}): a line of ${n} points over ${Math.round(last - t0)} ms — the longest wait between two points ${Math.round(worst)} ms (at +${Math.round(worstAt)}); finishing the line took ${Math.round(finish)} ms`);
      }
      n = 0;
    },
  };
}

export function _drawStrokeItem(tctx: CanvasRenderingContext2D, st: Stroke, cH: number): void {
  if (st.type === 'text') {
    const lineH = Math.round(cH / 10);
    const fontSize = Math.round(lineH * 0.7);
    tctx.font = `500 ${fontSize}px DM Sans,sans-serif`;
    const lines = (st.text || '').split('\n');
    const pad = Math.round(fontSize * 0.2);
    const maxW = Math.max(...lines.map((l) => tctx.measureText(l).width));
    const startY = lineH;
    const px = (st.x ?? 0) - pad,
      py = startY - Math.round(lineH * 0.75),
      pw = maxW + pad * 2,
      ph = lineH * lines.length;
    tctx.fillStyle = 'rgba(0,0,0,0.65)';
    tctx.fillRect(px, py, pw, ph);
    tctx.fillStyle = st.color || '#fff';
    lines.forEach((line, i) => tctx.fillText(line, st.x ?? 0, startY + i * lineH));
  } else {
    tctx.save();
    if (st.eraser) {
      tctx.globalCompositeOperation = 'destination-out';
      tctx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
      tctx.strokeStyle = st.color || '#fff';
    }
    tctx.beginPath();
    tctx.lineWidth = st.width || 6;
    tctx.lineCap = 'round';
    tctx.lineJoin = 'round';
    tracePath(tctx, st.points || []);
    tctx.stroke();
    tctx.restore();
  }
}

/**
 * A HAND-DRAWN LINE IS ROUND, NOT A CHAIN OF STRAIGHT PIECES (7 Dec, Roman on
 * the iPad: "when I draw a circle now, it has many edges"). The saved points
 * are joined by curves that pass THROUGH every point, leaving and arriving in
 * the direction of the line around it. Where the line really turns (more than
 * about 60 degrees between two pieces) it is a corner and stays one — a drawn
 * square keeps its corners, and a line of two points is a straight line as
 * before. Nothing saved changes: the same points, painted round.
 */
export function tracePath(ctx: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void },
  pts: { x: number; y: number }[]): void {
  const n = pts.length;
  if (n === 0) return;
  ctx.moveTo(pts[0].x, pts[0].y);
  if (n < 3) { for (let i = 1; i < n; i++) ctx.lineTo(pts[i].x, pts[i].y); return; }
  // The direction the line has AT each point (0,0 = a corner or an end: no rounding there).
  const ux = new Array<number>(n).fill(0), uy = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const ax = pts[i].x - pts[i - 1].x, ay = pts[i].y - pts[i - 1].y;
    const bx = pts[i + 1].x - pts[i].x, by = pts[i + 1].y - pts[i].y;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 0.01 || lb < 0.01) continue;
    if ((ax * bx + ay * by) / (la * lb) < 0.5) continue;      // a real corner
    const cx = pts[i + 1].x - pts[i - 1].x, cy = pts[i + 1].y - pts[i - 1].y;
    const lc = Math.hypot(cx, cy);
    if (lc < 0.01) continue;
    ux[i] = cx / lc; uy[i] = cy / lc;
  }
  for (let i = 0; i < n - 1; i++) {
    const p = pts[i], q = pts[i + 1];
    const third = Math.hypot(q.x - p.x, q.y - p.y) / 3;
    if ((ux[i] === 0 && uy[i] === 0) && (ux[i + 1] === 0 && uy[i + 1] === 0)) { ctx.lineTo(q.x, q.y); continue; }
    ctx.bezierCurveTo(p.x + ux[i] * third, p.y + uy[i] * third, q.x - ux[i + 1] * third, q.y - uy[i + 1] * third, q.x, q.y);
  }
}

// ---------------------------------------------------------------------------
// THE BIG VIEW IS PAINTED AS FINE AS THE SCREEN (7 Dec, Roman on the iPad)
// ---------------------------------------------------------------------------
//
// "In DRAW mode the photo below the drawing is in some smaller resolution,
// while in full screen view the photo is nice … even the drawing is poor."
//
// Every drawing surface was as many pixels as the picture's own grid (960 wide
// for a landscape shot) — right for a card, but the big view stretches it over
// the whole iPad (about 2360 pixels): photo and lines both came out soft.
//
// The surface of the BIG VIEW now gets the pixels it really covers on the
// screen, up to 2400 on its long side (the photo's own size; more adds nothing).
// The picture's own grid stays what it was: every saved point, every text and
// every line width is still measured on it, and painted through a scale — the
// way the MAX view and the exports already do. Nothing saved changes, old
// drawings come out fine too, another device sees no difference.
//
// Cards are left as they are: there are many of them on a page, and a card is
// about as many pixels on the screen as its surface has.
const SURFACE_LONG_SIDE = 2400;

/**
 * THE THREE PENS ARE THE SAME ON EVERY PICTURE (7 Dec, Roman: "are the lines
 * different width in every project depending on the size of the extracted
 * frames?" — they were: a pen was 6 units on whatever grid the picture had, so
 * a big PDF crop got a hair line and a small one a fat one). A pen is now a
 * SHARE of the picture's long side. His sizes, as they look in the big view on
 * his iPad: thin 4 points, middle 8, thick 14 — which is 3.5, 7 and 12 units
 * on a 960 grid (they were 6, 12 and 24). The toolbar still names the pens
 * 6 / 12 / 24; that is only which button is pressed. Lines already drawn keep
 * the width they were saved with.
 */
const PEN_ON_960: Record<number, number> = { 6: 3.5, 12: 7.6, 24: 12.6 };   // 4 / 9 / 15 points on his iPad (Roman, 7 Dec late: "4,9,15")
export function penWidth(cvs: HTMLCanvasElement, pen: number | undefined): number {
  const g = surfaceGrid(cvs);
  const on960 = PEN_ON_960[pen ?? 6] ?? PEN_ON_960[6];
  const long = Math.max(g.w, g.h) || 960;
  return Math.max(0.5, Math.round(on960 * (long / 960) * 100) / 100);
}

/** The picture's own grid — what points and widths are measured on. */
export function surfaceGrid(cvs: HTMLCanvasElement): { w: number; h: number } {
  const w = Number(cvs.dataset.fhGridW), h = Number(cvs.dataset.fhGridH);
  return w > 0 && h > 0 ? { w, h } : { w: cvs.width, h: cvs.height };
}
/** How many surface pixels one step on the grid is (1 for every card). */
export function surfaceScale(cvs: HTMLCanvasElement): number {
  const w = Number(cvs.dataset.fhGridW);
  return w > 0 ? cvs.width / w : 1;
}
function makeFine(cvs: HTMLCanvasElement): void {
  if (!cvs.closest('.fs-overlay')) return;
  if (state().drawingInProgress) return;          // resizing wipes: never under a stroke
  const g = surfaceGrid(cvs);
  const shownW = parseFloat(cvs.style.width) || cvs.offsetWidth;
  if (!(shownW > 0) || !(g.w > 0) || !(g.h > 0)) return;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  let k = (shownW * dpr) / g.w;
  k = Math.min(k, SURFACE_LONG_SIDE / Math.max(g.w, g.h));
  k = Math.max(1, Math.round(k * 4) / 4);
  const w = Math.round(g.w * k), h = Math.round(g.h * k);
  if (cvs.width === w && cvs.height === h) return;
  cvs.dataset.fhGridW = String(g.w);
  cvs.dataset.fhGridH = String(g.h);
  cvs.width = w;
  cvs.height = h;
  trace(`drawing: the big view's surface is ${w}×${h} (grid ${g.w}×${g.h}, shown ${Math.round(shownW)} wide, screen ×${dpr})`);
}

export function _drawStrokesLayered(ctx: CanvasRenderingContext2D, strokes: Stroke[]): void {
  if (!strokes || strokes.length === 0) return;
  const cW = ctx.canvas.width;
  // THE PICTURE'S OWN HEIGHT, NOT THE PIXELS (#504). An export draws at twice
  // the size for sharpness and scales the context by two — so the text, sized
  // from canvas.height, came out twice as big as on screen. Divide the scale
  // back out; on screen the scale is one and nothing changes.
  const cH = ctx.canvas.height / (ctx.getTransform().d || 1);
  const hasEraser = strokes.some((s) => s.eraser);
  if (!hasEraser) {
    strokes.forEach((st) => _drawStrokeItem(ctx, st, cH));
    return;
  }
  const off = document.createElement('canvas');
  off.width = cW;
  off.height = ctx.canvas.height;   // pixels, like the width (cH is the grid's height)
  const octx = off.getContext('2d')!;
  const tf = ctx.getTransform();
  octx.setTransform(tf);
  strokes.forEach((st) => _drawStrokeItem(octx, st, cH));
  const savedTf = ctx.getTransform();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(off, 0, 0);
  ctx.setTransform(savedTf);
}

export function _hitTestStroke(strokes: Stroke[], p: { x: number; y: number }, threshold: number): number {
  if (!strokes || strokes.length === 0) return -1;
  let bestIdx = -1,
    bestDist = threshold;
  for (let si = strokes.length - 1; si >= 0; si--) {
    const st = strokes[si];
    if (st.type === 'text') continue;
    const pts = st.points;
    if (!pts || pts.length < 2) continue;
    const hw = (st.width || 6) / 2 + 4;
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1].x,
        ay = pts[i - 1].y,
        bx = pts[i].x,
        by = pts[i].y;
      const dx = bx - ax,
        dy = by - ay,
        len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((p.x - ax) * dx + (p.y - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const cx = ax + t * dx,
        cy = ay + t * dy;
      const dist = Math.sqrt((p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy));
      if (dist < Math.max(hw, bestDist)) {
        bestDist = dist;
        bestIdx = si;
      }
    }
    if (bestIdx === si) return si;
  }
  return bestIdx;
}

export function drawMainStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[]): void {
  _drawStrokesLayered(ctx, strokes);
}

export function drawVersionStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[]): void {
  _drawStrokesLayered(ctx, strokes);
}

// ---------------------------------------------------------------------------
// THE FLASH (#360)
// ---------------------------------------------------------------------------
//
// Roman: "a short flashing of all content after each sync… it's distracting."
//
// It is not the sync. It is that every picture was decoded from scratch every
// single time a card was drawn. The old code made a NEW Image, wiped the canvas
// straight away, and painted only when the picture had finished decoding — so
// every card went blank first and filled in a moment later. A sync redraws every
// card at once, so all of them blanked together. That is the flash.
//
// Pictures here are whole photographs held as text, which are slow to decode, so
// the gap is easily long enough to see.
//
// A picture is now decoded ONCE and kept. The second time the same picture is
// asked for it is already there, so the card is painted in the same instant it
// is built and nothing ever blanks. Only a picture this device has never shown
// still has to wait — and then the canvas is left alone until it is ready,
// rather than being wiped first.
//
// The store keeps every picture in the project anyway, so what is kept here is
// the decoded copy, not a second copy of the data.

const _decoded = new Map<string, HTMLImageElement>();
/** Enough for every card on screen several times over, on the biggest project
 *  we have. Beyond that the oldest goes, which only costs one decode. */
const KEEP_DECODED = 150;

function decodedImage(src: string): HTMLImageElement {
  const had = _decoded.get(src);
  if (had) {
    // Freshen its place in the queue: what is on screen stays.
    _decoded.delete(src);
    _decoded.set(src, had);
    return had;
  }
  const img = new Image();
  img.src = src;
  _decoded.set(src, img);
  while (_decoded.size > KEEP_DECODED) {
    const oldest = _decoded.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    _decoded.delete(oldest);
  }
  return img;
}

/**
 * GET A PICTURE READY BEFORE IT IS SHOWN (Roman, 11 Nov: the moment the camera's
 * live frame is swapped for the real photo, "that is the frozen moment — can we
 * avoid that?"). A 2400 px photo takes the phone a few tenths of a second to
 * unpack, and it did that at the instant of drawing, with the whole page
 * waiting. Here it is unpacked beforehand and off to the side; the card then
 * draws a picture that is already ready. Never throws: a picture that will not
 * unpack is simply drawn the old way.
 */
export async function getPictureReady(src: string): Promise<void> {
  const img = decodedImage(src);
  try { await img.decode(); } catch { /* drawn the old way */ }
}

/** True once the picture can actually be painted. */
function ready(img: HTMLImageElement): boolean {
  return img.complete && img.naturalWidth > 0;
}

function fit(ctx: CanvasRenderingContext2D, cvs: HTMLCanvasElement, img: HTMLImageElement): void {
  const s = Math.min(cvs.width / img.width, cvs.height / img.height);
  const dw = img.width * s, dh = img.height * s;
  ctx.drawImage(img, 0, 0, img.width, img.height,
    (cvs.width - dw) / 2, (cvs.height - dh) / 2, dw, dh);
}

/**
 * Paint a canvas: the picture if there is one, then whatever was drawn on top.
 *
 * The canvas is wiped at the LAST possible moment — never before a picture is
 * ready — so it is either showing the old thing or the new thing, and never
 * nothing.
 */
function paint(cvs: HTMLCanvasElement, src: string | null | undefined, strokes: Stroke[] | undefined,
  drawStrokes: (ctx: CanvasRenderingContext2D, st: Stroke[]) => void, standIn = ''): void {
  attachMaxButton(cvs, !!src || (strokes?.length ?? 0) > 0);   // MAX SCREEN (23 Oct)
  // LAZY LOADING (13 Nov): the picture itself has not arrived yet — its small
  // preview is painted in its place. Shown only; the card has no picture yet
  // as far as anything else is concerned (no MAX button, nothing to save).
  if (!src && standIn) src = standIn;
  makeFine(cvs);                     // the big view only; a card is left as it is
  const ctx = cvs.getContext('2d')!;
  // The lines are measured on the picture's grid and painted through the scale.
  const lines = (): void => {
    const k = surfaceScale(cvs);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawStrokes(ctx, strokes || []);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!src) {
    ctx.clearRect(0, 0, cvs.width, cvs.height);
    lines();
    return;
  }
  const img = decodedImage(src);
  if (ready(img)) {
    ctx.clearRect(0, 0, cvs.width, cvs.height);
    if (surfaceScale(cvs) > 1) ctx.imageSmoothingQuality = 'high';
    fit(ctx, cvs, img);
    lines();
    return;
  }
  // Never shown on this device before. Leave whatever is there until it can be
  // replaced in one go.
  img.addEventListener('load', () => {
    // Not while a stroke is under the finger — the repaint would wipe the line
    // being drawn. It is painted again when the stroke ends.
    if (state().drawingInProgress) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cvs.width, cvs.height);
    if (surfaceScale(cvs) > 1) ctx.imageSmoothingQuality = 'high';
    fit(ctx, cvs, img);
    lines();
  }, { once: true });
}

export function restoreMainCanvas(cvs: HTMLCanvasElement, f: Frame): void {
  paint(cvs, f.src, f.strokes, drawMainStrokes, f.src ? '' : standInFor(f.r2Key));
}

export function restoreCanvas(cvs: HTMLCanvasElement, ver: Version): void {
  paint(cvs, ver.bgImage, ver.strokes, drawVersionStrokes, ver.bgImage ? '' : standInFor(ver.r2Key));
}

export function drawFit(cvs: HTMLCanvasElement, src: string): void {
  paint(cvs, src, [], drawVersionStrokes);
}

// snapshot + undo helpers — used by drawing setup and many action handlers.
export function snapshotFrame(fid: number, origin: 'main' | 'ver' | 'floor' | 'refs'): void {
  const s = state();
  const f = s.frames.find((fr) => fr.id === fid);
  if (!f) return;

  // For 'main' origin, snapshot the ver strip's version data (backward compat).
  // For strip origins (ver/floor/refs), use the strip-agnostic accessors.
  const effectiveStrip: StripType = origin === 'main' ? 'ver' : origin as StripType;
  const stripVers = getStripVersions(fid, effectiveStrip);
  const stripTab = getStripActiveTab(fid, effectiveStrip);
  const rawCC = getStripCrossCompare(fid, effectiveStrip);
  const stripCC = rawCC >= 0 ? rawCC : undefined;

  const snap: FrameSnapshot = {
    origin,
    main: {
      src: f.src,
      strokes: JSON.parse(JSON.stringify(f.strokes || [])),
      drawMode: f.drawMode,
      textContent: f.textContent,
      tableData: f.tableData ? JSON.parse(JSON.stringify(f.tableData)) : null,
    },
    versions: JSON.parse(JSON.stringify(stripVers || [])),
    activeTab: stripTab,
    crossCompare: stripCC,
  };

  setStripPrevFrameState(fid, origin === 'main' ? 'ver' : origin as StripType, snap);
}

export function updateUndoButtons(fid: number): void {
  const snap = state().prevFrameState[fid];
  const mainOK = !!(snap && snap.origin === 'main');
  const verOK = !!(snap && snap.origin === 'ver');
  document.querySelectorAll(`[data-mfid="${fid}"][data-mact="undo"]`).forEach((b) => b.classList.toggle('disabled', !mainOK));
  document.querySelectorAll(`[data-cfid="${fid}"][data-cact="undo"]`).forEach((b) => b.classList.toggle('disabled', !verOK));
  document.querySelectorAll(`[data-fid="${fid}"][data-action="undo"]`).forEach((b) => b.classList.toggle('disabled', !verOK));
}

/**
 * ONE PEN, LISTENED TO ONCE (#334).
 *
 * Both setup functions below simply start listening to the canvas, and nothing
 * ever stopped listening. Two places re-run them on a canvas that is still the
 * same one: the fullscreen undo button, after every press, and the resize
 * handler, on every rotation of an iPad or drag of a window.
 *
 * So the listening piled up. After five undos the app heard every stroke five
 * times and wrote it into the frame five times: the line came out thicker and
 * rougher, one press of undo removed one of the five copies so it looked like
 * undo did nothing, and every pointer movement did five times the work, so it
 * grew laggier the longer it was used. Exactly the "sloppy, does not delete
 * when there are more strokes" that Roman described — and self-feeding, since
 * undoing is what added another listener.
 *
 * A canvas now says whether it has already been wired, and a second attempt is
 * simply ignored.
 */
/**
 * THE PEN SAYS WHAT IT JUST DID (9 Dec, Roman: "you do 4 strokes, you erase
 * stroke 3, you undo — and it undoes the 4th. In my mind it should bring back
 * stroke 3"). Undo in the big view used to mean "take the last line away",
 * whatever was done last. For undo to mean "take back the last thing I DID",
 * each line drawn and each line rubbed out is told to whoever listens on the
 * surface — the big view keeps the list (fullscreen.ts). A card has nobody
 * listening, and nothing changes there.
 */
export type PenStep = { kind: 'draw' | 'erase'; at: number; stroke: Stroke };
function penDid(cvs: HTMLCanvasElement, kind: PenStep['kind'], at: number, stroke: Stroke | undefined): void {
  if (!stroke) return;
  cvs.dispatchEvent(new CustomEvent<PenStep>('fhpen', { detail: { kind, at, stroke } }));
}

function alreadyListening(cvs: HTMLCanvasElement, which: string): boolean {
  const key = `fhWired${which}`;
  if ((cvs.dataset as Record<string, string | undefined>)[key] === '1') return true;
  (cvs.dataset as Record<string, string | undefined>)[key] = '1';
  return false;
}

export function setupMainDrawing(cvs: HTMLCanvasElement, fid: number): void {
  if (alreadyListening(cvs, 'Main')) return;
  const _clock = lineClock();
  let isDrawing = false,
    isErasing = false,
    cur: Stroke | null = null;
  // THE SHOT AS IT IS NOW, NOT AS IT WAS WHEN THE CANVAS WAS WIRED (13 Oct,
  // Roman). A fetch landing while the big view is open rebuilds the shots —
  // the log says "replaced under us" — and a stroke written into the copy
  // taken at wiring time never reaches the project: gone on closing.
  const live = (): Frame | undefined => state().frames.find((fr) => fr.id === fid);
  function getPos(e: MouseEvent | TouchEvent): { x: number; y: number } {
    const r = cvs.getBoundingClientRect(), g = surfaceGrid(cvs),
      sx = g.w / r.width,
      sy = g.h / r.height;
    const t = (e as TouchEvent).touches;
    const cx = t ? t[0].clientX : (e as MouseEvent).clientX;
    const cy = t ? t[0].clientY : (e as MouseEvent).clientY;
    return { x: (cx - r.left) * sx, y: (cy - r.top) * sy };
  }
  function eraseAtPoint(p: { x: number; y: number }): void {
    const f = live();
    if (!f || !f.strokes || f.strokes.length === 0) return;
    const idx = _hitTestStroke(f.strokes, p, 20);
    if (idx < 0) return;
    snapshotFrame(fid, 'main');
    const [rubbed] = f.strokes.splice(idx, 1);
    penDid(cvs, 'erase', idx, rubbed);
    updateUndoButtons(fid);
    restoreMainCanvas(cvs, f);
  }
  function start(e: MouseEvent | TouchEvent): void {
    const s = state();
    if (s.drawEraser[fid]) {
      isErasing = true;
      eraseAtPoint(getPos(e));
      return;
    }
    isDrawing = true;
    useStore.setState({ drawingInProgress: true });
    cur = { color: s.penColor || COLORS[0], width: penWidth(cvs, s.drawWidth[fid]), points: [getPos(e)] };
    _clock.start();
  }
  function move(e: MouseEvent | TouchEvent): void {
    // Eraser drag: erase any stroke the pointer passes over
    if (isErasing) {
      e.preventDefault();
      eraseAtPoint(getPos(e));
      return;
    }
    if (!isDrawing || !cur) return;
    e.preventDefault();
    _clock.point();
    const p = getPos(e);
    cur.points!.push(p);
    const ctx = cvs.getContext('2d')!;
    const pts = cur.points!;
    const k = surfaceScale(cvs);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.strokeStyle = cur.color || '#fff';
    ctx.beginPath();
    ctx.lineWidth = cur.width || 6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.moveTo(pts[pts.length - 2].x, pts[pts.length - 2].y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  function end(): void {
    const _finishFrom = performance.now();
    const _wasDrawing = isDrawing;
    const f = live();
    let strokeDone: Frame | null = null;
    if (isDrawing && cur && cur.points && cur.points.length > 1 && f) {
      snapshotFrame(fid, 'main');
      f.strokes = f.strokes || [];
      f.strokes.push(cur);
      penDid(cvs, 'draw', f.strokes.length - 1, cur);
      updateUndoButtons(fid);
      strokeDone = f;
    }
    if (isDrawing || isErasing) {
      useStore.setState({ drawSuppressClick: true });
      // A DRAWING IS WORK, AND HAS TO SAY SO (#335).
      //
      // Strokes are added to the array in place, and the watcher that spots
      // changes looks for an object being REPLACED — so a drawing was never
      // counted as unsent. The scribble layer says so explicitly and has done
      // for a while; the drawing layer never did. A pull arriving before the
      // next push could therefore bring back strokes that had been rubbed out,
      // or take away ones just drawn.
      const drawn = state().frames.find((x) => x.id === fid);
      if (drawn?.serverFrameId) markFrameDirty(drawn.serverFrameId);
      stampChangedContent();
      // ONLY WHEN A STROKE REALLY HAPPENED (#376).
      //
      // This used to sit outside the test, so it fired whenever the pointer
      // merely LEFT the canvas — and "the hand is still warm" was then true for
      // five seconds at a time, for nothing. With a pointer moving about, the
      // app could believe somebody was drawing permanently and never fetch at
      // all. Roman spotted it from the outside: "isn't it because in the time of
      // writing we are not asking for a pull?"
      noteStrokeEnded();
    }
    useStore.setState({ drawingInProgress: false });
    isDrawing = false;
    isErasing = false;
    cur = null;
    // The line was laid down in straight pieces under the pen; now it is
    // painted as it is kept — round (see tracePath).
    if (strokeDone) restoreMainCanvas(cvs, strokeDone);
    if (_wasDrawing) _clock.done('the shot\'s own card', _finishFrom);
  }
  cvs.addEventListener('mousedown', start);
  cvs.addEventListener('mousemove', move);
  cvs.addEventListener('mouseup', end);
  cvs.addEventListener('mouseleave', end);
  cvs.addEventListener('touchstart', start, { passive: false });
  cvs.addEventListener('touchmove', move, { passive: false });
  cvs.addEventListener('touchend', end);
}

export function setupDrawing(cvs: HTMLCanvasElement, fid: number, ai: number, strip: StripType = 'ver'): void {
  if (alreadyListening(cvs, 'Strip')) return;
  const _clock = lineClock();
  let isDrawing = false,
    isErasing = false,
    cur: Stroke | null = null;
  // THE VERSION AS IT IS NOW (13 Oct, Roman): found by its server name when
  // it has one, else by its place. Roman left the big view open, a fetch
  // rebuilt the versions underneath ("maps still the same: NO — replaced
  // under us"), and every stroke after that went into a detached copy — so
  // the drawing showed for a second on closing and was gone.
  const wired = getStripVersions(fid, strip)[ai];
  const wiredName = wired?.serverVersionId;
  const live = (): Version | undefined => {
    const vers = getStripVersions(fid, strip);
    let now: Version | undefined;
    if (wiredName) now = vers.find((v) => v.serverVersionId === wiredName);
    if (!now && wired && vers.includes(wired)) now = wired;
    if (!now) now = vers[ai];
    // RESCUE (13 Oct): the version was swapped out underneath the open view.
    // Strokes that only the old copy holds are carried over, once each, and
    // the log says so — Roman's drawing vanished exactly this way.
    if (now && wired && now !== wired && wired.strokes?.length) {
      const carried = wired.strokes.filter((st) => !(now!.strokes ?? []).includes(st));
      if (carried.length) {
        now.strokes = [...(now.strokes ?? []), ...carried];
        if (now.type === 'empty') now.type = 'drawing';
        trace(`drawing: the ${strip} version under the open view was replaced — ${carried.length} stroke(s) carried over to the live one`);
      }
    }
    return now;
  };
  function getPos(e: MouseEvent | TouchEvent): { x: number; y: number } {
    const r = cvs.getBoundingClientRect(), g = surfaceGrid(cvs),
      sx = g.w / r.width,
      sy = g.h / r.height;
    const t = (e as TouchEvent).touches;
    const cx = t ? t[0].clientX : (e as MouseEvent).clientX;
    const cy = t ? t[0].clientY : (e as MouseEvent).clientY;
    return { x: (cx - r.left) * sx, y: (cy - r.top) * sy };
  }
  function eraseAtPoint(p: { x: number; y: number }): void {
    const ver = live();
    if (!ver || !ver.strokes || ver.strokes.length === 0) return;
    const idx = _hitTestStroke(ver.strokes, p, 20);
    if (idx < 0) return;
    snapshotFrame(fid, strip);
    const [rubbed] = ver.strokes.splice(idx, 1);
    penDid(cvs, 'erase', idx, rubbed);
    updateUndoButtons(fid);
    restoreCanvas(cvs, ver);
  }
  function start(e: MouseEvent | TouchEvent): void {
    const s = state();
    if (s.drawEraser[fid]) {
      isErasing = true;
      eraseAtPoint(getPos(e));
      return;
    }
    isDrawing = true;
    useStore.setState({ drawingInProgress: true });
    cur = { color: s.penColor || COLORS[0], width: penWidth(cvs, s.drawWidth[fid]), points: [getPos(e)] };
    _clock.start();
  }
  function move(e: MouseEvent | TouchEvent): void {
    // Eraser drag: erase any stroke the pointer passes over
    if (isErasing) {
      e.preventDefault();
      eraseAtPoint(getPos(e));
      return;
    }
    if (!isDrawing || !cur) return;
    e.preventDefault();
    _clock.point();
    const p = getPos(e);
    cur.points!.push(p);
    const ctx = cvs.getContext('2d')!;
    const pts = cur.points!;
    const k = surfaceScale(cvs);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.strokeStyle = cur.color || '#fff';
    ctx.beginPath();
    ctx.lineWidth = cur.width || 6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.moveTo(pts[pts.length - 2].x, pts[pts.length - 2].y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  function end(): void {
    const _finishFrom = performance.now();
    const _wasDrawing = isDrawing;
    const ver = live();
    let strokeDone: Version | null = null;
    if (isDrawing && cur && cur.points && cur.points.length > 1 && ver) {
      snapshotFrame(fid, strip);
      ver.strokes = ver.strokes || [];
      ver.strokes.push(cur);
      penDid(cvs, 'draw', ver.strokes.length - 1, cur);
      if (ver.type === 'empty') ver.type = 'drawing'; // clear "choose an action below" hint
      updateUndoButtons(fid);
      strokeDone = ver;
    }
    if (isDrawing || isErasing) {
      useStore.setState({ drawSuppressClick: true });
      // A DRAWING IS WORK, AND HAS TO SAY SO (#335).
      //
      // Strokes are added to the array in place, and the watcher that spots
      // changes looks for an object being REPLACED — so a drawing was never
      // counted as unsent. The scribble layer says so explicitly and has done
      // for a while; the drawing layer never did. A pull arriving before the
      // next push could therefore bring back strokes that had been rubbed out,
      // or take away ones just drawn.
      const drawn = state().frames.find((x) => x.id === fid);
      if (drawn?.serverFrameId) markFrameDirty(drawn.serverFrameId);
      stampChangedContent();
      // ONLY WHEN A STROKE REALLY HAPPENED (#376).
      //
      // This used to sit outside the test, so it fired whenever the pointer
      // merely LEFT the canvas — and "the hand is still warm" was then true for
      // five seconds at a time, for nothing. With a pointer moving about, the
      // app could believe somebody was drawing permanently and never fetch at
      // all. Roman spotted it from the outside: "isn't it because in the time of
      // writing we are not asking for a pull?"
      noteStrokeEnded();
    }
    useStore.setState({ drawingInProgress: false });
    isDrawing = false;
    isErasing = false;
    cur = null;
    if (strokeDone) restoreCanvas(cvs, strokeDone);   // round, as it is kept
    if (_wasDrawing) _clock.done(`a ${strip} card`, _finishFrom);
  }
  // THE CLOSE CAN RESCUE TOO (13 Oct): the swap may come after the last
  // stroke; the big view asks here before it tears the canvas down.
  (cvs as HTMLCanvasElement & { __fhRescue?: () => void }).__fhRescue = () => { live(); };
  cvs.addEventListener('mousedown', start);
  cvs.addEventListener('mousemove', move);
  cvs.addEventListener('mouseup', end);
  cvs.addEventListener('mouseleave', end);
  cvs.addEventListener('touchstart', start, { passive: false });
  cvs.addEventListener('touchmove', move, { passive: false });
  cvs.addEventListener('touchend', end);
}
