// MAX SCREEN (23 October, Roman).
//
// A half-transparent double-arrow in the top right corner of every picture.
// Tap it and that picture — the photo with its drawings and text, exactly as
// the card shows it — fills the screen: the long side touches the edge, black
// around it, the app's bars gone. Two fingers zoom, one finger moves the
// zoomed picture, a double tap goes back to fit. Not zoomed, a swipe goes to
// the next version of the same look. A preview only: nothing is drawn,
// nothing is changed, nothing is sent. The double-arrow in the top right
// closes it (the same corner as in the draw screen), so does a tap on the
// picture when it is not zoomed, and Escape.
//
// A crop function may come here later (Roman, 23 Oct) — not now.

import { screenDensity, screenStretch } from './screenFit';
import { state, bumpRenderTick } from '../store/state';
import type { Stroke } from '../store/state';
import { getStripVersions, getStripActiveTab, setStripActiveTab, followVersion, stripScrollId, versionStars, reorderByStars, relabelStripVersions } from './helpers';
import { drawMainStrokes, drawVersionStrokes } from './drawing';
import { trace } from './syncTrace';
import { getCurrentProject, flushSyncNow, markSomethingToSend } from './currentProject';

// THE DYNAMIC ISLAND (10 Nov): on an iPhone sideways the picture has the screen
// minus the island's side (island.ts puts the two numbers on <html>); the room
// and its middle are measured from there, not from the whole window.
function islandSides(): { l: number; r: number } {
  const cs = getComputedStyle(document.documentElement);
  const l = parseFloat(cs.getPropertyValue('--il')) || 0, r = parseFloat(cs.getPropertyValue('--ir')) || 0;
  if (l + r === 0) return { l: 0, r: 0 };
  // ...and on the side WITHOUT the island, room for the screen's round corners
  // (Roman, 10 Nov: a wide photo ran into them) — as in globals.css.
  const both = Math.max(l, r);   // the SAME room on both sides (Roman): the picture sits in the middle
  return { l: both, r: both };
}
function roomW(): number { const i = islandSides(); return window.innerWidth - i.l - i.r; }
function midX(): number { const i = islandSides(); return i.l + (window.innerWidth - i.l - i.r) / 2; }

type Item = { src: string | null | undefined; strokes: Stroke[] | undefined; main: boolean; w: number; h: number; label: string;
  strip?: 'ver' | 'floor' | 'refs'; vi?: number;
  /** the shot it belongs to, and — for a version — the version itself (18 Nov: the stars are
   *  set on it, and it is found again after the versions were put in star order) */
  fid?: number; ver?: ReturnType<typeof getStripVersions>[number] };

// ── THE MAX VIEW REMEMBERS, WHILE IT IS OPEN (18 Nov, job 3 of the list) ──────────────
// WHERE EACH SHOT WAS LEFT: going down to the next shot and coming back up lands on the
// version one was on, not on the shot's main picture (Roman, 14 Nov). A shot not visited
// in this viewing still opens on the shot itself.
const _leftOn = new Map<number, { main: boolean; ver?: Item['ver'] }>();
// WHICH STRIPS WERE RATED: three stars can be given in the viewer; the picture stays where
// it is while one looks, and the versions are put in star order only when the shot is left
// — the viewer closed, or up / down to another shot (Roman, 13 Nov).
const _rated = new Set<string>();
const STAR_ON = '<svg viewBox="0 0 24 24" fill="#fff" stroke="#fff" stroke-width="1.5"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>';
const STAR_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.5"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.27 5.82 21 7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>';

/** The versions of this shot that were rated in the viewer are put in star order now.
 *  The cards go on showing the same PICTURES (their pointers follow the versions to
 *  their new places), `it` learns its new place, and the strip's card is drawn again.
 *  True if anything was put in order. */
function settleStars(fid: number, it: Item): boolean {
  let any = false;
  const st = state();
  for (const key of [..._rated]) {
    const [f, strip] = key.split('|') as [string, Strip];
    if (Number(f) !== fid) continue;
    _rated.delete(key);
    const vers = getStripVersions(fid, strip);
    const onTab = vers[getStripActiveTab(fid, strip)];
    const crossIsHere = (st.crossCompare[fid] ?? -1) >= 0 && ((st.crossCompareStrip[fid] || 'ver') as Strip) === strip;
    const onCross = crossIsHere ? vers[st.crossCompare[fid]] : undefined;
    reorderByStars(fid, strip);
    if (onTab && vers.indexOf(onTab) >= 0) setStripActiveTab(fid, strip, vers.indexOf(onTab));
    if (onCross && vers.indexOf(onCross) >= 0) st.crossCompare[fid] = vers.indexOf(onCross);
    relabelStripVersions(fid, strip);
    if (it.ver && it.strip === strip && vers.indexOf(it.ver) >= 0) it.vi = vers.indexOf(it.ver);
    const vd = document.querySelector<HTMLElement>(`#${stripScrollId(strip)} .frame-card[data-vfid="${fid}"]`);
    if (vd) (window as unknown as Record<string, (el: HTMLElement, fid: number, strip: Strip) => void>).__fh_renderVersionFrame?.(vd, fid, strip);
    trace(`max screen: the ${strip} versions of shot ${st.frames.findIndex((x) => x.id === fid) + 1} are put in star order now (rated in the viewer)`);
    any = true;
  }
  if (any) { bumpRenderTick(); markSomethingToSend(); void flushSyncNow(); }
  return any;
}

const EXPAND = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
// Drawn at 18 pt, the share icons at 23 pt: a thicker line here (2.55 = 2 × 23/18)
// so all the top-right icons have the same line weight on screen (26 Oct).
const COLLAPSE = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.55" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6M20 10h-6V4M10 14l-7 7M14 10l7-7"/></svg>';

/** Put the corner button on a card's canvas (called by the painter). Once. */
export function attachMaxButton(cvs: HTMLCanvasElement | HTMLImageElement, hasPicture: boolean): void {
  const wrap = cvs.parentElement;
  if (!wrap || !wrap.classList.contains('canvas-wrap')) return;
  if (wrap.closest('.fs-overlay, #maxView')) return;          // not inside the draw screen or itself
  let btn = wrap.querySelector<HTMLButtonElement>(':scope > .max-btn');
  if (!hasPicture) { btn?.remove(); return; }
  if (btn) return;
  btn = document.createElement('button');
  btn.className = 'max-btn';
  btn.type = 'button';
  btn.title = 'Max screen';
  btn.innerHTML = EXPAND;
  btn.addEventListener('click', (e) => {
    e.stopPropagation(); e.preventDefault();
    openFromCanvas(cvs);
  });
  // The card's own handlers must not see this tap (drag, swipe, draw).
  ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup'].forEach((ev) =>
    btn!.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));
  wrap.appendChild(btn);
}

/** A main card with a plain photo and nothing drawn shows an <img>, not a
 *  canvas, so the painter never sees it. Those are found whenever the page
 *  changes and get their button too. Wired once at start. */
export function watchForPlainPictures(): void {
  let queued = false;
  const sweep = () => {
    queued = false;
    document.querySelectorAll<HTMLImageElement>('.canvas-wrap > img:not([data-maxed])').forEach((img) => {
      img.dataset.maxed = '1';
      attachMaxButton(img, true);
    });
  };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(sweep); } })
    .observe(document.body, { childList: true, subtree: true });
  sweep();
}

type Strip = 'ver' | 'floor' | 'refs';

/**
 * Which look, which strip and WHICH PICTURE this canvas shows, from where it
 * sits. It opens on the picture that was pressed — period (Roman, 24 Oct: a
 * main card showing a fresh shot opened on the main picture instead, because
 * "main card" was taken for "main picture"). And when the viewer is closed on
 * another picture after swiping, the card is turned to that one, the same way
 * the card's own arrows would do it.
 */
function openFromCanvas(cvs: HTMLCanvasElement | HTMLImageElement): void {
  // IN 3×2 THE CARD IS THE WRAP, NOT THE FRAME INSIDE IT (13 Nov, Roman's iPad:
  // no up and down there — and on closing, the card was drawn again INSIDE
  // itself, a second row of buttons on top of the first). The wrap is what the
  // 3×2 view counts, orders and redraws.
  const card = cvs.closest<HTMLElement>('.grid3x2-card-wrap') ?? cvs.closest<HTMLElement>('.frame-card');
  const shot = card ? shotOf(card, false) : null;
  if (!shot) return;
  _leftOn.clear();                 // (a new viewing: no shot has been left yet)
  trace(`max screen: shot ${shot.shotNo}, ${shot.items.length} picture(s), opens on ${shot.items[shot.index].label || 'main'}`);
  openMaxView(shot.items, shot.index, shot.onClose, shot.fileBase, shot.other, shot.card);
}

/** What the viewer shows for one card: its pictures, where to start, what to
 *  do with the card when the viewer leaves it — and the way to the shot above
 *  or below. `arriving` = come here from another shot (up / down). */
type Shot = { items: Item[]; index: number; onClose: (it: Item, moved: boolean) => void; fileBase: string; shotNo: number; card: HTMLElement;
  other: (dir: 1 | -1) => Shot | null };

// STORY GRID, STEP 1 (Roman, 12 Nov): "when we are in the max screen, we can
// swipe left, right … if we would add arrows up and down, we could easily swap
// to the next main shot below." UP AND DOWN GO TO THE SHOT BEFORE AND AFTER —
// in the order the cards stand on the screen, so inside a group it is the next
// shot OF THAT GROUP, and a hidden shot is passed over. "You land on the shot,
// next shot. Not any version": coming from another shot the viewer opens on
// the shot's MAIN picture (in a version column, which has no main picture, on
// the version that column shows). Left and right stay what they were.
function neighbourCard(card: HTMLElement, dir: 1 | -1): HTMLElement | null {
  const kind = card.dataset.mfid !== undefined ? '.frame-card[data-mfid]'
    : card.dataset.g3fid !== undefined ? '.grid3x2-card-wrap[data-g3fid]'
    : card.dataset.vfid !== undefined ? '.frame-card[data-vfid]' : null;
  if (!kind) return null;                                   // an overview row: no up and down
  const column = card.closest<HTMLElement>('[id$="Scroll"]') ?? card.parentElement?.closest<HTMLElement>('.grid3x2, .columns') ?? document.body;
  const all = Array.from(column.querySelectorAll<HTMLElement>(kind)).filter((c) => c.getClientRects().length > 0);
  const at = all.indexOf(card);
  return at === -1 ? null : all[at + dir] ?? null;
}

function shotOf(card: HTMLElement, arriving: boolean): Shot | null {
  const s = state();
  const fidStr = card?.dataset.mfid ?? card?.dataset.vfid ?? card?.dataset.g3fid ?? card?.dataset.ovfid ?? card?.dataset.fid;
  const fid = fidStr ? Number(fidStr) : NaN;
  const f = s.frames.find((x) => x.id === fid);
  if (!f) return null;
  const w = f.cropW || 960, h = f.cropH || 540;
  const items: Item[] = [];
  let start = 0;
  const mainItem = (): Item => ({ src: f.src, strokes: f.strokes, main: true, w, h, label: f.label || '', fid });
  const verItem = (v: ReturnType<typeof getStripVersions>[number], strip: Strip, vi: number): Item =>
    ({ src: v.bgImage, strokes: v.strokes, main: false, w, h, label: v.label || '', strip, vi, fid, ver: v });
  const hasSomething = (v: ReturnType<typeof getStripVersions>[number]) => !!v.bgImage || (v.strokes?.length ?? 0) > 0;

  const mainOrG3 = card.dataset.mfid !== undefined || card.dataset.g3fid !== undefined;
  let leave: ((it: Item) => void) | undefined;
  if (mainOrG3) {
    // Main picture first, then the versions of the strip the card cross-shows
    // (VERSN when it shows nothing but main). Showing = the cross pointer.
    const cross = s.crossCompare[fid] ?? -1;
    const strip = (s.crossCompareStrip[fid] || 'ver') as Strip;
    items.push(mainItem());
    getStripVersions(fid, strip).forEach((v, i) => {
      if (!hasSomething(v)) return;
      if (i === cross) start = items.length;
      items.push(verItem(v, strip, i));
    });
    const isG3 = card.dataset.g3fid !== undefined;
    leave = (it) => {
      const st = state();
      if (isG3 || st.currentViewMode === 'main') {
        // This card shows the picture itself (cross pointer), like its arrows.
        if (it.main) { st.crossCompare[fid] = -1; st.crossCompareStrip[fid] = 'ver'; }
        else { st.crossCompare[fid] = it.vi!; st.crossCompareStrip[fid] = it.strip!; st.activeTab[fid] = it.vi!; }
        const w3 = (window as unknown as Record<string, (el: HTMLElement, fid: number) => void>);
        if (isG3) w3.__fh_renderGrid3x2Card?.(card, fid); else w3.__fh_renderMainFrame?.(card, fid);
      } else if (!it.main) {
        // Main next to its strips: the strip's column turns to that version.
        followVersion(fid, it.strip!, it.vi!);
        const vd = document.querySelector<HTMLElement>(`#${stripScrollId(it.strip!)} .frame-card[data-vfid="${fid}"]`);
        if (vd) (window as unknown as Record<string, (el: HTMLElement, fid: number, strip: Strip) => void>).__fh_renderVersionFrame?.(vd, fid, it.strip!);
      }
    };
  } else {
    // A version column says its strip; an overview row shows the companion column.
    const strip = (card.dataset.strip
      || (card.dataset.ovfid ? (s.activeStrips.find((st: string) => st !== 'main') || 'ver') : null)
      || 'ver') as Strip;
    const showing = card.dataset.ovi !== undefined ? Number(card.dataset.ovi) : getStripActiveTab(fid, strip);
    getStripVersions(fid, strip).forEach((v, i) => {
      if (!hasSomething(v)) return;
      if (i === showing) start = items.length;
      items.push(verItem(v, strip, i));
    });
    if (card.dataset.vfid !== undefined) leave = (it) => {
      followVersion(fid, strip, it.vi!);
      (window as unknown as Record<string, (el: HTMLElement, fid: number, strip: Strip) => void>).__fh_renderVersionFrame?.(card, fid, strip);
    };
  }
  // the shot above / below: the nearest one that has something to show
  const other = (dir: 1 | -1): Shot | null => {
    for (let c = neighbourCard(card, dir); c; c = neighbourCard(c, dir)) {
      const there = shotOf(c, true);
      if (there && there.items.some((it) => !!it.src || (it.strokes?.length ?? 0) > 0)) return there;
    }
    return null;
  };
  if (!items.length) return null;
  if (arriving && mainOrG3) start = 0;                       // the shot itself, not a version of it
  // …UNLESS THIS SHOT WAS LEFT ON A VERSION IN THIS VIEWING (Roman, 14 Nov: "coming back
  // up to a shot, land on the version you were on").
  const was = arriving ? _leftOn.get(fid) : undefined;
  if (was) {
    const k = items.findIndex((x) => (was.main ? x.main : !!was.ver && x.ver === was.ver));
    if (k >= 0) start = k;
  }
  const shotNo = s.frames.indexOf(f) + 1;
  const fileBase = `${(getCurrentProject().name || 'Framehow').replace(/[\\/:*?"<>|]+/g, ' ').trim()} – shot ${shotNo}`;
  const came = start;
  return {
    items, index: start, fileBase, shotNo, other, card,
    onClose: (it, moved) => {
      // (the page goes to the shot the viewer was left on, when it is another one)
      if (arriving) card.scrollIntoView({ block: 'center' });
      // (versions rated in the viewer go into star order now, as the shot is left)
      const sorted = settleStars(fid, it);
      if (((!moved && items.indexOf(it) === came) && !sorted) || !leave) return;
      trace(`max screen: left on ${it.label || 'main'} — the card follows`);
      leave(it);
    },
  };
}


// --- sharing (26 Oct, Roman) ------------------------------------------------
// The picture as the viewer shows it — photo with its drawings and text —
// rendered at up to 2400 px on its long side. iPhone/iPad: the system share
// sheet (AirDrop, WhatsApp, Messages, Mail, Save to Photos, Copy). Mac/PC:
// download and copy.

const SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
const DOWNLOAD = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M8 11l4 4 4-4"/><path d="M5 19h14"/></svg>';
const COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';

/** iPhone and iPad: a touch device whose browser can hand files to the share sheet. */
function canShareSheet(): boolean {
  try {
    const probe = new File([new Blob(['x'], { type: 'image/jpeg' })], 'x.jpg', { type: 'image/jpeg' });
    return navigator.maxTouchPoints > 1 && !!navigator.canShare && navigator.canShare({ files: [probe] });
  } catch { return false; }
}

function renderForShare(it: Item): Promise<HTMLCanvasElement> {
  return new Promise((resolve) => {
    const k = 2400 / Math.max(it.w, it.h);
    const cvs = document.createElement('canvas');
    cvs.width = Math.round(it.w * k); cvs.height = Math.round(it.h * k);
    const ctx = cvs.getContext('2d')!;
    const finish = (img: HTMLImageElement | null) => {
      ctx.setTransform(k, 0, 0, k, 0, 0);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, it.w, it.h);
      if (img) {
        const sc = Math.min(it.w / img.width, it.h / img.height);
        const dw = img.width * sc, dh = img.height * sc;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, (it.w - dw) / 2, (it.h - dh) / 2, dw, dh);
      }
      (it.main ? drawMainStrokes : drawVersionStrokes)(ctx, it.strokes || []);
      resolve(cvs);
    };
    if (!it.src) { finish(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = it.src;
  });
}
const toBlob = (c: HTMLCanvasElement, type: string) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('no picture'))), type, 0.92));

/** In the iPhone / iPad app: no clock and battery over the picture (Roman,
 *  13 Nov). An app from before this (no such door in its shell) simply keeps them. */
function clockAndBattery(shown: boolean): void {
  try {
    const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { FramehowCamera?: { statusBar?: (o: { hidden: boolean }) => Promise<unknown> } } } };
    if (!w.Capacitor?.isNativePlatform?.()) return;
    void w.Capacitor.Plugins?.FramehowCamera?.statusBar?.({ hidden: !shown })?.catch?.(() => undefined);
  } catch { /* the bar stays */ }
}

// --- the viewer -------------------------------------------------------------
let _root: HTMLElement | null = null;

// THE PAGE BEHIND THE VIEWER DOES NOT MOVE WHEN THE CLOCK AND BATTERY GO AND COME
// BACK (8 Dec, Roman on the iPad: opening — "the whole page jumps up, the battery
// bar disappears, and then you see the animation"; closing — the picture landed
// beside the card and the card jumped to it. "It's something with when exactly
// the battery bar disappears… rethink where the closing aims to").
//
// In the app the viewer sends the clock and battery away. The whole page takes
// its top edge from ONE figure, the room they need (--sat): when they go it
// becomes 0 and every bar and card moves up; when they return, down again — some
// frames after being asked, at a moment the page cannot know. The picture grew
// out of where the card had been, and shrank into where it no longer was.
// Aiming ahead (run 886) missed: the page did not move by the figure I assumed.
//
// So nothing is aimed any more. While the viewer is up, the page keeps the
// figure it had with the clock showing; the viewer itself takes the live one
// (set on the viewer as it opens). The page is let go only when the clock is truly back
// and the two figures agree — letting go then moves nothing.
function insetOf(expr: string): number {
  const p = document.createElement('div');
  p.style.cssText = `position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;padding-top:${expr};`;
  document.body.appendChild(p);
  const px = parseFloat(getComputedStyle(p).paddingTop) || 0;
  p.remove();
  return px;
}
let _heldTop: number | null = null;
let _letGoTimer: number | null = null;
function holdThePageTop(): void {
  if (_letGoTimer !== null) { clearInterval(_letGoTimer); _letGoTimer = null; }
  if (_heldTop !== null) return;                      // still held from a viewer just closed
  _heldTop = insetOf('var(--sat, 0px)');
  document.documentElement.style.setProperty('--sat', `${_heldTop}px`);
}
function letThePageTopGo(): void {
  if (_heldTop === null || _letGoTimer !== null) return;
  const held = _heldTop, since = Date.now();
  const free = (why: string): void => {
    if (_letGoTimer !== null) { clearInterval(_letGoTimer); _letGoTimer = null; }
    document.documentElement.style.removeProperty('--sat');
    _heldTop = null;
    const now = insetOf('var(--sat, 0px)');
    if (Math.abs(now - held) > 0.5) trace(`max screen: the page's top is let go ${why} — it was held at ${Math.round(held)} px and is ${Math.round(now)} now (the page moves by ${Math.round(now - held)})`);
  };
  _letGoTimer = window.setInterval(() => {
    if (_root) return;                                // a viewer is up again: it holds
    const live = insetOf('env(safe-area-inset-top, 0px)');
    if (Math.abs(live - held) <= 0.5) free('with the clock back');
    else if (Date.now() - since > 2500) free('after waiting 2.5 s for the clock');
  }, 60);
}

function paintItem(cvs: HTMLCanvasElement, it: Item, painted?: () => void): void {
  const dpr = Math.min(3 * screenStretch(), screenDensity());   // 3 of the glass's own pixels at most, the stretch counted in
  const ctx = cvs.getContext('2d')!;
  let img: HTMLImageElement | null = null;
  const draw = () => {
    // A PLAIN PHOTO FILLS THE SCREEN IN ITS OWN SHAPE (18 Nov, Roman: "the 4:3 and 1:1
    // aspect ratio don't fill the screen. They are kind of small"). The viewer's
    // surface was always the CARD's shape, with the picture fitted inside it — a 4:3
    // or 1:1 photo on a 16:9 card sat in a 16:9 box with black beside it, and that box
    // was fitted to the screen: smaller than the screen allows. A picture with nothing
    // drawn on it needs no card: its surface is its own shape, as large as the screen
    // takes. A picture WITH a drawing keeps the card's surface — the strokes are
    // measured on the card, and must stay where they were drawn.
    const plain = !!img && img.naturalWidth > 0 && !(it.strokes && it.strokes.length);
    const bw = plain ? img!.naturalWidth : it.w, bh = plain ? img!.naturalHeight : it.h;
    const fitK = Math.min(roomW() / bw, window.innerHeight / bh);
    const k = fitK * dpr * 1.5;                           // room to zoom in sharply
    cvs.width = Math.round(bw * k); cvs.height = Math.round(bh * k);
    cvs.style.width = `${bw * fitK}px`; cvs.style.height = `${bh * fitK}px`;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, bw, bh);
    if (plain) { ctx.drawImage(img!, 0, 0, bw, bh); return; }
    if (img && img.naturalWidth > 0) {
      const sc = Math.min(it.w / img.width, it.h / img.height);
      const dw = img.width * sc, dh = img.height * sc;
      ctx.drawImage(img, (it.w - dw) / 2, (it.h - dh) / 2, dw, dh);
    }
    (it.main ? drawMainStrokes : drawVersionStrokes)(ctx, it.strokes || []);
  };
  if (it.src) {
    img = new Image();
    img.onload = () => { draw(); painted?.(); };
    img.onerror = () => painted?.();
    img.src = it.src;
    if (img.complete && img.naturalWidth) { draw(); painted?.(); }
    else { const waiting = img; img = null; draw(); img = waiting; }   // (the card's shape, empty, until the picture is unpacked)
  } else { draw(); painted?.(); }
}

/** THE CLOCK AND BATTERY STAY AWAY WHILE THE VIEWER IS UP (18 Nov, Roman's iPad: opened
 *  from the camera's picture box, "we see the battery bar"). The viewer hides them when
 *  it opens — but there it opens BEHIND the camera, and the camera, on leaving, puts
 *  them back. Whoever knows the camera has just gone calls this. */
export function maxViewKeepsTheClockAway(): void {
  if (_root) clockAndBattery(false);
}

export function openMaxView(items: Item[], index: number, onClose?: (it: Item, moved: boolean) => void, fileBase = 'Framehow',
                            otherShot?: (dir: 1 | -1) => { items: Item[]; index: number; onClose: (it: Item, moved: boolean) => void; fileBase: string; shotNo: number; other: (dir: 1 | -1) => unknown } | null,
                            card?: HTMLElement | null): void {
  closeMaxView();
  void import('./tracking').then((m) => m.fhUsed('max_view_opened'));
  let i = Math.max(0, Math.min(index, items.length - 1));
  let startI = i;
  const root = document.createElement('div');
  root.id = 'maxView';
  root.innerHTML = `<div class="max-stage"><canvas></canvas></div>
    <button class="max-close" type="button" title="Close">${COLLAPSE}</button>
    <button class="max-nav max-prev" type="button" title="Previous">‹</button>
    <button class="max-nav max-next" type="button" title="Next">›</button>
    <button class="max-nav max-up" type="button" title="Shot before">‹</button>
    <button class="max-nav max-down" type="button" title="Next shot">›</button>
    <div class="max-share-row"></div>
    <div class="max-label"></div>
    <div class="max-stars"></div>
    <div class="max-flash"></div>`;
  document.body.appendChild(root);
  _root = root;
  document.body.classList.add('max-view-open');
  holdThePageTop();                      // before the clock and battery are sent away
  // The viewer's own buttons keep the LIVE figure, exactly as before today (the page's
  // rule: the iPhone counts none — html.fh-opaque-bar — everything else the system's).
  root.style.setProperty('--sat', document.documentElement.classList.contains('fh-opaque-bar') ? '0px' : 'env(safe-area-inset-top)');
  clockAndBattery(false);
  const stage = root.querySelector<HTMLElement>('.max-stage')!;
  const cvs = root.querySelector('canvas')!;
  const label = root.querySelector<HTMLElement>('.max-label')!;
  const prevBtn = root.querySelector<HTMLButtonElement>('.max-prev')!;
  const nextBtn = root.querySelector<HTMLButtonElement>('.max-next')!;
  const upBtn = root.querySelector<HTMLButtonElement>('.max-up')!;
  const downBtn = root.querySelector<HTMLButtonElement>('.max-down')!;

  let scale = 1, tx = 0, ty = 0;
  // THE TAP THAT OPENED IT MUST NOT CLOSE IT (Roman, 24 Oct: "you have to tap
  // twice"). After a touch, iOS sends a late mouse click to whatever is under
  // the finger — by then the viewer. So: no closing in the first half second,
  // and mouse events within a second of a touch are the touch's echo.
  const openedAt = Date.now();
  let lastTouch = 0;
  const settled = () => Date.now() - openedAt > 500;
  // WHILE THE SHARE SHEET IS UP, NO TAP CLOSES THE VIEWER (26 Oct, Roman on
  // the iPad: pressing share closed it). The taps that dismiss the sheet, and
  // iOS's late mouse echo of the button tap, reached the viewer as "a tap on
  // the picture". Only the close button and Escape close it meanwhile.
  let holdUntil = 0;
  const mayClose = () => settled() && Date.now() > holdUntil;
  // Declared before show(), which clears it on every picture change.
  let ready: { at: number; file: File } | null = null;
  let prepareLater: (() => void) | null = null;
  const apply = () => { stage.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`; };
  // OPENING GROWS OUT OF THE CARD (8 Dec, Roman: "when opening we have the
  // animation in DRAW... have the same opening also on full screen"). Only when
  // the viewer is opened from a card. Until the first picture is unpacked the
  // viewer is up but clear — the page shows through — then the picture grows
  // from its card to the screen while the black comes in, 0.18 s as in DRAW.
  // A picture that will not come (or a card that cannot be found) opens at once.
  const others = () => Array.from(root.querySelectorAll<HTMLElement>(':scope > :not(.max-stage)'));
  const openAtOnce = (): void => {
    root.style.background = ''; stage.style.opacity = '';
    others().forEach((el) => { el.style.opacity = ''; el.style.transition = ''; });
  };
  let grow: (() => void) | null = null;
  // NOT FROM THE CAMERA'S PICTURE BOX (10 Dec, Roman, build 12: "the animation came,
  // opened up from where the photos land, instead of the dissolve"). There the full
  // view is put up UNDER the camera's screen, which then fades away over it (the
  // shell, 0.25 s) — the view has to stand there whole, not grow out of a card.
  // The card is still known: closing shrinks into it as always.
  const atOnce = (window as unknown as { __fh_maxOpenAtOnce?: boolean }).__fh_maxOpenAtOnce === true;
  (window as unknown as { __fh_maxOpenAtOnce?: boolean }).__fh_maxOpenAtOnce = false;
  if (atOnce) trace('max screen: opened whole, no growing — the camera dissolves into it');
  if (card && card.isConnected && !atOnce) {
    root.style.background = 'transparent';
    stage.style.opacity = '0';
    others().forEach((el) => { el.style.opacity = '0'; });
    const from = Array.from(card.querySelectorAll<HTMLElement>('.canvas-wrap')).find((el) => !!el.offsetParent) ?? card;
    const src = from.getBoundingClientRect();           // where the card's picture stands, taken before anything moves
    grow = () => {
      if (root !== _root) return;
      const c = cvs.getBoundingClientRect();
      if (src.width < 2 || src.height < 2 || c.width < 2 || c.height < 2) { openAtOnce(); return; }
      const k = Math.min(src.width / c.width, src.height / c.height);
      const dx = (src.left + src.width / 2) - (c.left + c.width / 2), dy = (src.top + src.height / 2) - (c.top + c.height / 2);
      cvs.style.transformOrigin = 'center center';
      cvs.style.transition = '';
      cvs.style.transform = `translate(${dx}px, ${dy}px) scale(${k})`;
      stage.style.opacity = '';
      requestAnimationFrame(() => { requestAnimationFrame(() => {
        if (root !== _root) return;
        root.style.transition = 'background 0.18s ease-out';
        root.style.background = '';
        cvs.style.transition = 'transform 0.18s ease-out';
        cvs.style.transform = '';
        others().forEach((el) => { el.style.transition = 'opacity 0.1s ease-out 0.08s'; el.style.opacity = ''; });
        setTimeout(() => {
          root.style.transition = ''; cvs.style.transition = '';
          others().forEach((el) => { el.style.transition = ''; });
        }, 220);
      }); });
      trace(`max screen: opening — the picture grows out of its card (${Math.round(src.width)}×${Math.round(src.height)} → ${Math.round(c.width)}×${Math.round(c.height)})`);
    };
    // Never left clear: if the picture has not come in half a second, it opens as it is.
    setTimeout(() => { if (grow && root === _root) { grow = null; openAtOnce(); } }, 500);
  }
  const show = () => {
    scale = 1; tx = 0; ty = 0; apply();
    paintItem(cvs, items[i], () => { const f = grow; grow = null; f?.(); });
    // Only the name of what is on screen (Roman, 24 Oct): the shot's number
    // for the main picture, the version's label (L2, v3) for a version.
    label.textContent = items[i].label;
    paintStars();
    // THE SIDE ARROWS (26 Oct, Roman): as on the cards — shown only where there
    // is somewhere to go.
    prevBtn.style.display = i > 0 ? '' : 'none';
    nextBtn.style.display = i < items.length - 1 ? '' : 'none';
    // UP AND DOWN: only where there is a shot to go to (and none in a viewer
    // that was not opened from a card — it has no neighbours).
    upBtn.style.display = otherShot?.(-1) ? '' : 'none';
    downBtn.style.display = otherShot?.(1) ? '' : 'none';
    ready = null;
    if (prepareLater) prepareLater();
  };
  // THREE STARS, BOTTOM LEFT, AS ON THE CARDS (agreed 13 and 18 Nov): a row in a wide
  // project, a column (3 at the top) in an upright one or a fitting. Only a version is
  // rated — the shot's own picture has no stars. A tap on the level it already has takes
  // the stars away, as on the cards. Nothing moves while one looks: the star order is
  // made when the shot is left (settleStars).
  const starsEl = root.querySelector<HTMLElement>('.max-stars')!;
  function paintStars(): void {
    const it = items[i];
    if (!it.ver || it.fid === undefined || !it.strip) { starsEl.style.display = 'none'; starsEl.innerHTML = ''; return; }
    const upright = state().projectType === 'fitting' || state().projectType === 'portrait';
    const rating = versionStars(it.ver);
    starsEl.style.display = '';
    starsEl.classList.toggle('max-stars-col', upright);
    starsEl.innerHTML = (upright ? [3, 2, 1] : [1, 2, 3])
      .map((n) => `<button type="button" class="star-lvl" data-starlevel="${n}" title="${n} star${n > 1 ? 's' : ''}">${rating >= n ? STAR_ON : STAR_OFF}</button>`).join('');
    starsEl.querySelectorAll<HTMLButtonElement>('.star-lvl').forEach((b) => {
      ['touchstart', 'touchend', 'mousedown', 'mouseup'].forEach((ev) => b.addEventListener(ev, (e) => { e.stopPropagation(); if (ev.startsWith('touch')) lastTouch = Date.now(); }, { passive: true }));
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const now = items[i];
        if (!now.ver || now.fid === undefined || !now.strip) return;
        const level = Number(b.dataset.starlevel);
        const next = versionStars(now.ver) === level ? 0 : level;
        now.ver.stars = next;
        now.ver.starred = next > 0;          // (the old single-star flag, kept in step for exports and sync)
        _rated.add(`${now.fid}|${now.strip}`);
        bumpRenderTick();                    // the device's save hears of it; the order waits
        trace(`max screen: ${now.label || 'this version'} rated ${next} star(s) — it stays where it is until the shot is left`);
        paintStars();
      });
    });
  }
  const go = (d: number) => { const n = i + d; if (n < 0 || n >= items.length) return; i = n; show(); };
  /** To the shot before (-1) or after (1): the card of the shot being left
   *  follows as if the viewer had been closed on it; the viewer stays open. */
  const goShot = (d: 1 | -1) => {
    const there = otherShot?.(d);
    if (!there) return;
    // (where this shot is left, for coming back to it in this viewing)
    { const it = items[i]; if (it.fid !== undefined) _leftOn.set(it.fid, { main: it.main, ver: it.ver }); }
    onClose?.(items[i], i !== startI);
    trace(`max screen: ${d === 1 ? 'down' : 'up'} to shot ${there.shotNo} — opens on ${there.items[there.index].label || 'main'}`);
    items = there.items; onClose = there.onClose; fileBase = there.fileBase;
    card = (there as { card?: HTMLElement }).card ?? null;   // the closing shrinks into THIS shot's card
    otherShot = there.other as typeof otherShot;
    i = Math.max(0, Math.min(there.index, items.length - 1));
    startI = i;
    show();
  };
  show();

  // SHARE / DOWNLOAD / COPY (26 Oct). The JPEG for the picture on screen is
  // made ahead, whenever the picture changes, so the share sheet can open
  // inside the tap itself (iOS refuses it after a wait).
  const flash = root.querySelector<HTMLElement>('.max-flash')!;
  const say = (msg: string) => { flash.textContent = msg; flash.classList.add('on'); setTimeout(() => flash.classList.remove('on'), 1400); };
  const fileName = () => `${fileBase} – ${items[i].label || 'main'}.jpg`;
  const prepare = () => {
    const at = i;
    void renderForShare(items[at]).then((c) => toBlob(c, 'image/jpeg')).then((b) => {
      if (at === i) ready = { at, file: new File([b], fileName(), { type: 'image/jpeg' }) };
    }).catch(() => { /* the button says so when pressed */ });
  };
  prepareLater = prepare;
  prepare();
  const row = root.querySelector<HTMLElement>('.max-share-row')!;
  const button = (svg: string, title: string, act: () => void) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'max-share'; b.title = title; b.innerHTML = svg;
    ['touchstart', 'touchend', 'mousedown', 'mouseup'].forEach((ev) => b.addEventListener(ev, (e) => { e.stopPropagation(); lastTouch = ev.startsWith('touch') ? Date.now() : lastTouch; }, { passive: true }));
    b.addEventListener('click', (e) => { e.stopPropagation(); act(); });
    row.appendChild(b);
  };
  if (canShareSheet()) {
    button(SHARE, 'Share', () => {
      if (!ready || ready.at !== i) { say('One moment…'); prepare(); return; }
      trace(`max screen: share sheet — ${ready.file.name}`);
      void import('./tracking').then((m) => m.fhUsed('picture_shared'));
      holdUntil = Infinity;
      navigator.share({ files: [ready.file] }).catch(() => { /* closed without sharing */ })
        .finally(() => { holdUntil = Date.now() + 1000; });
    });
  } else {
    button(COPY, 'Copy picture', () => {
      // PNG: the only picture type every browser's clipboard takes. The promise
      // goes straight into the clipboard item, inside the click (Safari).
      try {
        const png = renderForShare(items[i]).then((c) => toBlob(c, 'image/png'));
        void navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
          .then(() => { trace('max screen: picture copied'); say('Copied — paste it with ⌘V'); })
          .catch(() => say('Copy is not allowed here — use download'));
      } catch { say('Copy is not allowed here — use download'); }
    });
    button(DOWNLOAD, 'Download', () => {
      const go = (file: File) => {
        const url = URL.createObjectURL(file);
        const a = document.createElement('a'); a.href = url; a.download = file.name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        trace(`max screen: downloaded ${file.name}`); say('Downloaded');
      };
      if (ready && ready.at === i) go(ready.file);
      else void renderForShare(items[i]).then((c) => toBlob(c, 'image/jpeg')).then((b) => go(new File([b], fileName(), { type: 'image/jpeg' })));
    });
  }

  // Two fingers: zoom around the pinch. One finger: move when zoomed, swipe when not.
  let pinch: { d: number; s: number; cx: number; cy: number; tx: number; ty: number } | null = null;
  let drag: { x: number; y: number; tx: number; ty: number; t: number } | null = null;
  let lastTap = 0;
  const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = (t: TouchList) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  root.addEventListener('touchstart', (e) => {
    lastTouch = Date.now();
    if (e.touches.length === 2) {
      const m = mid(e.touches);
      pinch = { d: dist(e.touches), s: scale, cx: m.x - midX(), cy: m.y - window.innerHeight / 2, tx, ty };
      drag = null;
    } else if (e.touches.length === 1) {
      drag = { x: e.touches[0].clientX, y: e.touches[0].clientY, tx, ty, t: Date.now() };
    }
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const ns = Math.max(1, Math.min(6, pinch.s * dist(e.touches) / pinch.d));
      // keep the point under the fingers where it is
      tx = pinch.cx - (pinch.cx - pinch.tx) * (ns / pinch.s);
      ty = pinch.cy - (pinch.cy - pinch.ty) * (ns / pinch.s);
      scale = ns; apply();
    } else if (drag && e.touches.length === 1 && scale > 1) {
      e.preventDefault();
      tx = drag.tx + (e.touches[0].clientX - drag.x);
      ty = drag.ty + (e.touches[0].clientY - drag.y);
      apply();
    }
  }, { passive: false });
  root.addEventListener('touchend', (e) => {
    lastTouch = Date.now();
    if (pinch && e.touches.length < 2) { pinch = null; if (scale <= 1.02) { scale = 1; tx = 0; ty = 0; apply(); } return; }
    if (!drag || e.touches.length) return;
    const dx = e.changedTouches[0].clientX - drag.x, dy = e.changedTouches[0].clientY - drag.y;
    const quick = Date.now() - drag.t < 400;
    drag = null;
    if (scale === 1 && Math.abs(dx) > 50 && Math.abs(dy) < Math.abs(dx) * 0.7) { go(dx < 0 ? 1 : -1); return; }
    // up and down: the finger moves up, the next shot comes — as a page scrolls
    if (scale === 1 && Math.abs(dy) > 60 && Math.abs(dx) < Math.abs(dy) * 0.7) { goShot(dy < 0 ? 1 : -1); return; }
    if (Math.hypot(dx, dy) < 10 && quick) {
      const now = Date.now();
      if (now - lastTap < 320) { scale = 1; tx = 0; ty = 0; apply(); lastTap = 0; return; }   // double tap: fit
      lastTap = now;
      if (scale === 1 && mayClose()) setTimeout(() => { if (lastTap === now && mayClose()) closeMaxView(true); }, 330);   // single tap, not zoomed: close
    }
  });
  // Mouse / trackpad: wheel zooms, drag moves, click closes when not zoomed.
  root.addEventListener('wheel', (e) => {
    e.preventDefault();
    const ns = Math.max(1, Math.min(6, scale * (e.deltaY < 0 ? 1.1 : 0.9)));
    const cx = e.clientX - midX(), cy = e.clientY - window.innerHeight / 2;
    tx = cx - (cx - tx) * (ns / scale); ty = cy - (cy - ty) * (ns / scale); scale = ns;
    if (scale === 1) { tx = 0; ty = 0; }
    apply();
  }, { passive: false });
  let mdrag: { x: number; y: number; tx: number; ty: number; moved: boolean } | null = null;
  const touchEcho = () => Date.now() - lastTouch < 1000;
  root.addEventListener('mousedown', (e) => { if (touchEcho()) return; mdrag = { x: e.clientX, y: e.clientY, tx, ty, moved: false }; });
  root.addEventListener('mousemove', (e) => {
    if (!mdrag) return;
    if (Math.hypot(e.clientX - mdrag.x, e.clientY - mdrag.y) > 4) mdrag.moved = true;
    if (scale > 1) { tx = mdrag.tx + e.clientX - mdrag.x; ty = mdrag.ty + e.clientY - mdrag.y; apply(); }
  });
  root.addEventListener('mouseup', (e) => {
    if (!mdrag || touchEcho() || !mayClose()) { mdrag = null; return; }
    const dx = e.clientX - mdrag.x; const moved = mdrag.moved; mdrag = null;
    if ((e.target as HTMLElement).closest('.max-close')) return;
    if (scale === 1 && Math.abs(dx) > 50) { go(dx < 0 ? 1 : -1); return; }
    if (!moved && scale === 1) closeMaxView(true);
  });
  root.querySelector('.max-close')!.addEventListener('click', (e) => { e.stopPropagation(); closeMaxView(true); });
  ([[prevBtn, -1], [nextBtn, 1]] as [HTMLButtonElement, number][]).forEach(([b, d]) => {
    ['touchstart', 'touchend', 'mousedown', 'mouseup'].forEach((ev) => b.addEventListener(ev, (e) => { e.stopPropagation(); if (ev.startsWith('touch')) lastTouch = Date.now(); }, { passive: true }));
    b.addEventListener('click', (e) => { e.stopPropagation(); go(d); });
  });
  ([[upBtn, -1], [downBtn, 1]] as [HTMLButtonElement, 1 | -1][]).forEach(([b, d]) => {
    ['touchstart', 'touchend', 'mousedown', 'mouseup'].forEach((ev) => b.addEventListener(ev, (e) => { e.stopPropagation(); if (ev.startsWith('touch')) lastTouch = Date.now(); }, { passive: true }));
    b.addEventListener('click', (e) => { e.stopPropagation(); goShot(d); });
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') closeMaxView(true);
    if (e.key === 'ArrowRight') go(1);
    if (e.key === 'ArrowLeft') go(-1);
    if (e.key === 'ArrowDown') { e.preventDefault(); goShot(1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); goShot(-1); }
  };
  document.addEventListener('keydown', onKey);
  (root as HTMLElement & { __fhKey?: (e: KeyboardEvent) => void }).__fhKey = onKey;
  const onResize = () => show();
  window.addEventListener('resize', onResize);
  (root as HTMLElement & { __fhResize?: () => void }).__fhResize = onResize;
  (root as HTMLElement & { __fhClose?: () => void }).__fhClose = () => onClose?.(items[i], i !== startI);
  (root as HTMLElement & { __fhCard?: () => HTMLElement | null }).__fhCard = () => card ?? null;
}

/**
 * CLOSING SHRINKS THE PICTURE INTO ITS CARD (8 Dec, Roman: "I want the animation
 * also when closing full screen view … so the user knows where he/she is").
 *
 * As the DRAW view does: the picture goes into the card of the shot the viewer
 * is on AT THAT MOMENT — after going up or down, that is another card than the
 * one it was opened from. If that card is not on the screen, the page is put
 * on it first, behind the viewer, and the picture shrinks into it.
 *
 * `animate` is true only for the person's own closing (tap, the button,
 * Escape). Everything else that closes the viewer — opening it anew, the
 * camera, the library, which has no card — closes at once, as before.
 */
export function closeMaxView(animate = false): void {
  if (!_root) return;
  const r = _root as HTMLElement & { __fhKey?: (e: KeyboardEvent) => void; __fhResize?: () => void; __fhClose?: () => void; __fhCard?: () => HTMLElement | null };
  if (r.__fhKey) document.removeEventListener('keydown', r.__fhKey);
  if (r.__fhResize) window.removeEventListener('resize', r.__fhResize);
  _root = null;
  document.body.classList.remove('max-view-open');
  clockAndBattery(true);
  letThePageTopGo();                     // (only once the clock is really back — nothing moves)
  const card = animate ? (r.__fhCard?.() ?? null) : null;
  const cvs = r.querySelector('canvas');
  if (!card || !card.isConnected || !cvs) { r.remove(); r.__fhClose?.(); return; }
  // The viewer still covers the screen; nothing under it takes a tap meanwhile.
  r.style.pointerEvents = 'none';
  // The card is put on the picture the viewer was left on, and the page on the
  // shot when it is another one — as on every closing, only now behind the viewer.
  try { r.__fhClose?.(); } catch (e) { r.remove(); throw e; }
  const shown = (el: Element): boolean => !!(el as HTMLElement).offsetParent;
  const target = (Array.from(card.querySelectorAll<HTMLElement>('.canvas-wrap')).find(shown)) ?? (card.isConnected && shown(card) ? card : null);
  if (!target) { r.remove(); return; }
  let t = target.getBoundingClientRect();
  const inSight = (b: DOMRect): boolean => {
    const mx = b.left + b.width / 2, my = b.top + b.height / 2;
    return mx > 0 && mx < window.innerWidth && my > 0 && my < window.innerHeight;
  };
  if (!inSight(t)) {
    card.scrollIntoView({ block: 'center', inline: 'center', behavior: 'auto' });
    t = target.getBoundingClientRect();
    trace(`max screen: the card was not on the screen — the page is put on it before the picture shrinks into it (top now ${Math.round(t.top)})`);
  }
  const c = cvs.getBoundingClientRect();
  if (t.width < 2 || t.height < 2 || c.width < 2 || c.height < 2 || !inSight(t)) { r.remove(); return; }
  const tTop = t.top;                    // the page is held still (holdThePageTop): where the card stands is where it stays
  // Everything but the picture goes first, then the picture into the card.
  r.querySelectorAll<HTMLElement>(':scope > :not(.max-stage)').forEach((el) => { el.style.transition = 'opacity 0.08s'; el.style.opacity = '0'; });
  const zoom = cvs.offsetWidth > 0 ? c.width / cvs.offsetWidth : 1;      // the viewer's own zoom, if any
  const dx = (t.left + t.width / 2) - (c.left + c.width / 2), dy = (tTop + t.height / 2) - (c.top + c.height / 2);
  r.style.transition = 'background 0.18s ease-in';
  r.style.background = 'transparent';
  cvs.style.transformOrigin = 'center center';
  cvs.style.transition = 'transform 0.18s ease-in';
  const k = Math.min(t.width / c.width, t.height / c.height);   // (a plain 4:3 photo keeps its shape on the way into a 16:9 card)
  cvs.style.transform = `translate(${dx / zoom}px, ${dy / zoom}px) scale(${k})`;
  trace(`max screen: closing — the picture shrinks into its card (${Math.round(c.width)}×${Math.round(c.height)} → ${Math.round(t.width)}×${Math.round(t.height)})`);
  setTimeout(() => r.remove(), 200);
  // WHERE THE CARD REALLY STOOD AFTERWARDS — said only if it was not where the picture went.
  const aimed = Math.round(tTop);
  setTimeout(() => {
    if (!target.isConnected) return;
    const now = Math.round(target.getBoundingClientRect().top);
    if (Math.abs(now - aimed) > 2) trace(`max screen: the picture was sent to top ${aimed} — half a second later the card stands at ${now} · OFF BY ${now - aimed}`);
  }, 500);
}
