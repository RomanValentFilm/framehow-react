// View modes (main / ver / both / overview), cross-strip swipe, desktop
// nav arrows, sync heights, hide-toolbar-on-scroll, orientation flip.

import { state, useStore, isTouch } from '../store/state';
import type { ViewMode, StripType } from '../store/state';

import { hasVisibleVer, nextVisibleVer, ovCollapseExpanded, clearAllDrawActive, clearReorder, relabelVersions, saveOpenTextEdits, saveOpenTableEdits, _actionAnchorTimers, getStripVersions, getStripActiveTab, setStripActiveTab, getStripCrossCompare, setStripCrossCompare, relabelStripVersions, stripScrollId } from './helpers';
import { fhTrack } from './tracking';
import { trace } from './syncTrace';
import { markWork } from './whereTheTimeGoes';
import { resetGrid3x2Zoom } from './overview';
import { cleanupScribble } from './scribble';

let _syncRAF: number | null = null;
// Orientation-flip anchor timers — can be cancelled if user starts scrolling
const _orientAnchorTimers: number[] = [];

/** Return the visible companion (non-main) scroll element. Falls back to versionsScroll. */
function activeCompanionScrollEl(): HTMLElement | null {
  const s = state();
  const companion = s.activeStrips.find((st: string) => st !== 'main') as StripType | undefined;
  if (companion) {
    const el = document.getElementById(stripScrollId(companion));
    if (el) return el;
  }
  return document.getElementById('versionsScroll');
}
export function scheduleSyncHeights(): void {
  if (!_syncRAF) {
    _syncRAF = requestAnimationFrame(() => {
      _syncRAF = null;
      syncCardHeights();
    });
  }
}

/* ── iOS touch-device detection ──
   On iOS Safari/PWA, scrolling hides/shows the URL bar + toolbar, which
   changes window.innerHeight. For portrait (9:16) projects this causes
   visible layout jumps because canvas width is derived from height.
   We detect iOS and standalone (PWA) mode separately to tune behaviour. */
// iPadOS 13+ spoofs "Macintosh" in the UA string, so also check for
// touch-capable Mac (= iPad pretending to be desktop Safari).
const _isIOS = isTouch
  && (/iPad|iPhone/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const _isPWA = !!(window.navigator as any).standalone;   // "Added to Home Screen"

/* The app's own shell (not Safari, not a home-screen page): no browser bars. */
const _inTheApp = (): boolean => !!(window as any).Capacitor?.isNativePlatform?.();
/* The height the home bar takes at the bottom, read off a probe (px). */
let _safeBottomPx: number | null = null;
function _safeBottom(): number {
  if (_safeBottomPx !== null) return _safeBottomPx;
  const p = document.createElement('div');
  p.style.cssText = 'position:fixed;left:0;bottom:0;width:0;height:0;visibility:hidden;padding-bottom:env(safe-area-inset-bottom);';
  document.body.appendChild(p);
  _safeBottomPx = parseFloat(getComputedStyle(p).paddingBottom) || 0;
  p.remove();
  return _safeBottomPx;
}
let _fitSaid = 0;

/* Lock innerHeight on first call for iOS Safari portrait projects.
   Prevents jumps when bars hide and a later scheduleSyncHeights re-runs. */
let _lockedIH: number | null = null;
function _getLockedIH(): number {
  if (_lockedIH === null) _lockedIH = window.innerHeight;
  return _lockedIH;
}
/* Reset lock on real orientation change */
function _resetLockedIH(): void { _lockedIH = null; }


/**
 * Last known body height for each NOTES / NEEDS card, keyed by frame id.
 *
 * Those cards are sized by measuring the picture card in the same row. When
 * NOTES (or NEEDS) is the only column on screen there is no picture card to
 * measure, and a full redraw builds brand-new cards, so the previously applied
 * height is lost and the cards collapse to their content. Remembering the last
 * good value lets a lone column keep the height it had.
 */
const _notesBodyH: Record<number, number> = {};
const _needsBodyH: Record<number, number> = {};

// THE ROWS MADE LEVEL — MEASURE EVERYTHING FIRST, THEN SET EVERYTHING (11 Dec).
//
// Roman's iPhone, 135 shots: "when I'm in NEEDS and click NOTES it takes ages
// till it appears". His log: the whole page rebuilt in 0.07 s with NEEDS and
// NOTES off — and "heights before the turn's work 1410" ms with them on. This
// function was the wait, not the rebuild: for each of the 135 rows it measured
// a card and then set a height, and every measurement after a set makes the
// device lay the whole page out again — hundreds of layouts for one tap, and
// the function runs two or three times per tap.
//
// Now each step measures all its rows first and sets them afterwards: a handful
// of layouts. The numbers that come out are the same ones — a row's
// measurements never depended on the heights set for the rows before it. The
// old way is kept below, untouched, so a test can hold the two against each
// other (test 99); it goes when this has been live for a while.
//
// NOT changed here: the "picture room" step of an UPRIGHT project (a fitting),
// which still measures card by card. Its time is in the log line at the end;
// it is the next one to do, with numbers.
export function syncCardHeights(): void {
  // This function forces synchronous layout several times. If the page is
  // momentarily shorter than the current scroll offset, iOS clamps the scroll
  // and never restores it — the user gets thrown back to the first frame.
  // Remember where we were and put it back if the browser moved us.
  // A RUN ASKED FOR DIRECTLY ANSWERS THE ONE THAT WAS WAITING FOR THE NEXT
  // PICTURE (13 Dec, Roman's iPad: three runs per tap, 0.2 s each). A tap on a
  // strip / NEEDS / NOTES runs this at the start of the next picture, and the
  // redraw had asked for a run in that same picture — on the very same page,
  // with the very same result. The waiting one is called off. (The run one
  // picture later, for what settles late, stays.)
  if (_syncRAF) { cancelAnimationFrame(_syncRAF); _syncRAF = null; }
  const _scrollY = window.scrollY;
  const s = state();
  const _t0 = performance.now();
  let _tCaps = 0, _tNeeds = 0, _tNotes = 0, _tRows = 0;
  // Gather card lists from all visible strip columns
  const stripScrollIds = [
    { strip: 'main', scrollId: 'mainScroll' },
    { strip: 'ver', scrollId: 'versionsScroll' },
    { strip: 'floor', scrollId: 'floorScroll' },
    { strip: 'refs', scrollId: 'refsScroll' },
  ];
  const activeCardArrays: NodeListOf<Element>[] = [];
  for (const { strip, scrollId } of stripScrollIds) {
    if (!s.activeStrips.includes(strip as any)) continue;
    const el = document.getElementById(scrollId);
    if (!el) continue;
    const cards = el.querySelectorAll('.frame-card');
    activeCardArrays.push(cards);
  }
  // Tags column participates in height sync when visible
  if (s.needsStripVisible) {
    const tagsEl = document.getElementById('needsScroll');
    if (tagsEl) {
      const tagsCards = tagsEl.querySelectorAll('.needs-card');
      if (tagsCards.length) activeCardArrays.push(tagsCards);
    }
  }
  // Notes column participates in height sync when visible
  if (s.notesStripVisible) {
    const notesEl = document.getElementById('notesScroll');
    if (notesEl) {
      const notesCards = notesEl.querySelectorAll('.notes-card');
      if (notesCards.length) activeCardArrays.push(notesCards);
    }
  }
  // Aliases for backward compat in STEP 2 canvas capping
  const mainCards = document.getElementById('mainScroll')?.querySelectorAll('.frame-card') || document.querySelectorAll('#mainScroll .frame-card');
  const verCards = document.getElementById('versionsScroll')?.querySelectorAll('.frame-card') || document.querySelectorAll('#versionsScroll .frame-card');
  const allCards = activeCardArrays.flatMap((nl) => Array.from(nl));

  // STEP 1: Reset all cards to natural height
  allCards.forEach((c) => {
    (c as HTMLElement).style.height = 'auto';
    (c as HTMLElement).style.minHeight = 'auto';
    // Reset needs-body flex override from STEP 2b
    const nb = c.querySelector('.needs-body') as HTMLElement | null;
    if (nb) { nb.style.flex = ''; nb.style.height = ''; }
    delete (c as HTMLElement).dataset.needsBodyH;
    // Reset notes-body flex override from STEP 2b
    const notesB = c.querySelector('.notes-body') as HTMLElement | null;
    if (notesB) { notesB.style.flex = ''; notesB.style.height = ''; }
    delete (c as HTMLElement).dataset.notesBodyH;
  });

  // STEP 2: Measure non-canvas overhead per card and cap the canvas so the
  // full card (label + canvas + buttons) fits on screen without scrolling.
  // Works for both portrait (9:16) and landscape (16:9) projects.
  const toolbar = document.getElementById('mainToolbar');
  const viewBar = document.querySelector('.view-bar');
  const topChrome = (toolbar ? toolbar.getBoundingClientRect().height : 0)
                  + (viewBar ? viewBar.getBoundingClientRect().height : 0);
  // Touch devices: 90% (toolbar scrolls away). Desktop: 85%.
  const factor = isTouch ? 0.9 : 0.85;
  // iOS Safari + portrait: use locked innerHeight so bar toggling can't cause jumps.
  // Everything else (landscape, desktop, PWA): use live innerHeight.
  const vh = (_isIOS && !_isPWA && s.portraitMode) ? _getLockedIH() : window.innerHeight;
  const target = Math.floor((vh - topChrome) * factor);

  // Portrait: always cap (canvas is taller than wide, overflows everywhere).
  // Landscape: only cap in desktop MAIN view (full-width column causes overflow;
  //            TWIN/VRSN/GRID columns are narrow enough to self-constrain).
  const capLandscape = !s.portraitMode && !isTouch && s.activeStrips.length === 1;

  // THE HEIGHT A MAIN CARD GETS HERE, WITH NO MAIN CARD ON SCREEN (5 Nov, Roman:
  // NEEDS alone in iPhone portrait came up short). A lone NEEDS/NOTES column
  // used to reuse the height it had the LAST time a picture column stood next
  // to it — which was landscape, where the card is short; and on a first tap
  // there was nothing remembered at all. The main card in portrait is capped to
  // `target` (× the per-device multiplier below), so a lone column is given a
  // body that makes its card exactly that tall. The memory stays for the other
  // cases (iPad landscape, desktop), where nothing is capped.
  const isPhoneW = Math.min(window.innerWidth, window.innerHeight) <= 430;
  const phMult = (s.portraitMode && isTouch && _isIOS)
    ? (_isPWA ? (isPhoneW ? 1.03 : 1.06) : (isPhoneW ? 1.28 : 1.12)) : 1;
  // For a LANDSCAPE project (the usual one) nothing is capped on a phone: the
  // main card is as tall as its width makes it. So the hidden main column is
  // shown for one layout — invisible, out of the flow, at the lone column's
  // width — and the canvas bottom of its first card is read off, exactly as
  // the paired branch reads it off a visible one. (First attempt, #699, used
  // the portrait cap for every project and changed nothing for Roman's
  // landscape storyboard — `portraitMode` is the PROJECT's shape.)
  let _hiddenCanvasBottom: number | null | undefined;   // measured once per call
  const hiddenMainCanvasBottom = (width: number): number | undefined => {
    if (_hiddenCanvasBottom !== undefined) return _hiddenCanvasBottom ?? undefined;
    _hiddenCanvasBottom = null;
    const mc = document.getElementById('mainCol');
    const first = mc?.querySelector('.frame-card') as HTMLElement | null;
    const wrap = first?.querySelector('.canvas-wrap') as HTMLElement | null;
    if (!mc || !first || !wrap || mc.style.display !== 'none') return undefined;
    const was = mc.getAttribute('style') || '';
    mc.style.cssText = `${was};display:block;position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;width:${Math.round(width)}px;`;
    void mc.offsetHeight;
    const cr = first.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    _hiddenCanvasBottom = wr.bottom - cr.top;
    mc.setAttribute('style', was);
    return _hiddenCanvasBottom;
  };
  const loneBodyHeight = (card: HTMLElement, body: HTMLElement): number | undefined => {
    const cr = card.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const topOverhead = br.top - cr.top;
    if (s.portraitMode) {
      const overhead = topOverhead + (cr.bottom - br.bottom);
      return Math.max(50, Math.floor(target * phMult) - overhead);
    }
    const col = card.closest('.strip-col') as HTMLElement | null;
    const canvasBottom = hiddenMainCanvasBottom(col?.getBoundingClientRect().width || cr.width);
    if (canvasBottom === undefined) return undefined;
    return Math.max(50, canvasBottom - topOverhead);
  };

  if (s.portraitMode || capLandscape) {
    allCards.forEach((card) => {
      const wrap = card.querySelector('.canvas-wrap') as HTMLElement;
      if (!wrap) return;
      // Hide canvas so card height = pure overhead (label + buttons + padding)
      wrap.style.display = 'none';
      void (card as HTMLElement).offsetHeight;
      const overhead = card.getBoundingClientRect().height;
      wrap.style.display = '';
      const avail = Math.max(80, target - overhead);
      if (s.portraitMode && isTouch) {
        // Portrait TOUCH on iOS — per-device size tuning.
        // "avail" = viewport minus toolbars minus card overhead × 90%.
        // Multipliers tuned by user testing on real devices:
        const isPhone = Math.min(window.innerWidth, window.innerHeight) <= 430;
        let ph = avail;
        if (_isIOS) {
          if (_isPWA) {
            ph = Math.floor(avail * (isPhone ? 1.03 : 1.06));  // PWA iPhone +3%, iPad +6%
          } else {
            ph = Math.floor(avail * (isPhone ? 1.28 : 1.12));  // Safari iPhone +28%, iPad +12%
          }
        }
        // iPHONE SIDEWAYS: THE SAME PICTURE HEIGHT AS 3x2 (Roman, 11 Nov). 3x2
        // gives an upright picture half the screen height; "what is left" here
        // came out about 17 % lower, and the star column ran into the arrows.
        // Upright holding and the iPad keep the hand-tuned sums above.
        const sideways = isPhone && window.innerWidth > window.innerHeight;
        // IN THE APP, UPRIGHT, THE WHOLE CARD FITS THE SCREEN (19 Nov, Roman's iPhone,
        // a fitting: "now that we allowed for the glass look on the iphone, the space
        // is shorter for the frame card … make the card fit the screen, so the card is
        // not cut off at the bottom" — the second row of buttons was half out of sight).
        // The sums above were tuned by hand for Safari, whose bars come and go. The app
        // has no such bars, so it can be measured: from where the first card starts to
        // the bottom of the screen, less what the card needs around its picture, less
        // a little room above the home bar. Only ever SMALLER than the tuned height.
        // (the iPad too — Roman: "same for ipad" — upright and lying; only the phone held
        // sideways keeps its own rule, half the screen)
        if (!sideways && _inTheApp()) {
          const first = (card.parentElement?.querySelector('.frame-card') ?? card) as HTMLElement;
          const firstTop = first.getBoundingClientRect().top + window.scrollY;
          const room = Math.floor(window.innerHeight - firstTop - overhead - (_safeBottom() * 0.6 + 6));
          if (room >= 200 && room < ph) {
            if (_fitSaid !== room) { _fitSaid = room; trace(`card: fitted to the screen in the app — picture ${room} px high (was ${ph}); screen ${window.innerHeight}, card starts at ${Math.round(firstTop)}, around the picture ${Math.round(overhead)}, home bar ${Math.round(_safeBottom())}`); }
            ph = room;
          }
        }
        wrap.style.setProperty('--ph', sideways ? '50vh' : ph + 'px');
        wrap.style.maxWidth = '';
        wrap.style.maxHeight = '';
      } else if (s.portraitMode) {
        // Portrait DESKTOP: height-first (fit card on screen)
        wrap.style.setProperty('--ph', avail + 'px');
        wrap.style.maxWidth = '';
        wrap.style.maxHeight = '';
      } else {
        // Landscape desktop MAIN: cap width (derived from height × aspect ratio)
        // so that aspect-ratio naturally produces the right height.
        const ar = wrap.style.aspectRatio || '16 / 9';
        const parts = ar.split('/').map(Number);
        const aspect = (parts[0] || 16) / (parts[1] || 9);
        wrap.style.maxWidth = Math.floor(avail * aspect) + 'px';
        wrap.style.margin = '0 auto';
        wrap.style.maxHeight = '';
      }
    });
  } else {
    // Multi-strip landscape: clear any stale caps from a previous single-strip view
    allCards.forEach((card) => {
      const wrap = card.querySelector('.canvas-wrap') as HTMLElement;
      if (wrap) { wrap.style.maxHeight = ''; wrap.style.maxWidth = ''; }
    });
  }

  // STEP 2b: Pre-cap needs-body height to match canvas bottom BEFORE height sync.
  // Without this, unconstrained needs content drives the max row height.
  void document.body.offsetHeight; // force layout after canvas cap
  _tCaps = performance.now();
  if (s.needsStripVisible) {
    const needsEl = document.getElementById('needsScroll');
    if (needsEl) {
      const needsCards = needsEl.querySelectorAll('.needs-card');
      // Find a reference strip that has canvas-wraps
      let refCards: NodeListOf<Element> | null = null;
      for (const { strip, scrollId } of stripScrollIds) {
        if (!s.activeStrips.includes(strip as any)) continue;
        const el = document.getElementById(scrollId);
        if (!el) continue;
        const cards = el.querySelectorAll('.frame-card');
        if (cards.length && cards[0].querySelector('.canvas-wrap')) {
          refCards = cards;
          break;
        }
      }
      if (refCards) {
        const count = Math.min(needsCards.length, refCards.length);
        // MEASURED FIRST, ALL OF THEM — THEN SET, ALL OF THEM (see the top).
        const mainCardsForPills = document.getElementById('mainScroll')?.querySelectorAll('.frame-card');
        const toSet: { needsCard: HTMLElement; needsBody: HTMLElement; targetHeight: number; needsPill: HTMLElement | null; pillH: number | null }[] = [];
        for (let i = 0; i < count; i++) {
          const refCard = refCards[i] as HTMLElement;
          const needsCard = needsCards[i] as HTMLElement;
          const wrap = refCard.querySelector('.canvas-wrap') as HTMLElement;
          const needsBody = needsCard.querySelector('.needs-body') as HTMLElement;
          if (!wrap || !needsBody) continue;

          // Canvas bottom offset from card top
          const cardRect = refCard.getBoundingClientRect();
          const wrapRect = wrap.getBoundingClientRect();
          const canvasBottomFromCardTop = wrapRect.bottom - cardRect.top;

          // Needs card top overhead (header + tabs)
          const needsCardRect = needsCard.getBoundingClientRect();
          const needsBodyRect = needsBody.getBoundingClientRect();
          const topOverhead = needsBodyRect.top - needsCardRect.top;
          const targetHeight = Math.max(50, canvasBottomFromCardTop - topOverhead);

          // Match needs-setup-pill height to the MAIN strip's setup-tag pill.
          const needsPill = needsCard.querySelector('.needs-setup-pill') as HTMLElement | null;
          let pillH: number | null = null;
          if (needsPill) {
            const mainCard = mainCardsForPills?.[i] as HTMLElement | undefined;
            const mainPill = mainCard?.querySelector('.setup-tag') as HTMLElement | null;
            if (mainPill) pillH = mainPill.getBoundingClientRect().height;
          }
          toSet.push({ needsCard, needsBody, targetHeight, needsPill, pillH });
        }
        for (const { needsCard, needsBody, targetHeight, needsPill, pillH } of toSet) {
          // Set needs-body height so its bottom edge aligns with canvas bottom.
          // Store on card so renderNeedsCard can re-apply after re-render.
          needsBody.style.flex = 'none';
          needsBody.style.height = targetHeight + 'px';
          needsCard.dataset.needsBodyH = String(Math.round(targetHeight));
          const nfid = parseInt(needsCard.dataset.needsFid || '', 10);
          if (!isNaN(nfid)) _needsBodyH[nfid] = Math.round(targetHeight);
          if (needsPill && pillH !== null) {
            needsPill.style.height = pillH + 'px';
            needsCard.dataset.needsPillH = String(pillH);
          }
        }
      } else {
        // No picture column on screen — reuse the height this card had the last
        // time one was, so a lone NEEDS column keeps its proportions.
        const toSet: { needsCard: HTMLElement; needsBody: HTMLElement; h: number }[] = [];
        needsCards.forEach((c) => {
          const needsCard = c as HTMLElement;
          const nfid2 = parseInt(needsCard.dataset.needsFid || '', 10);
          const needsBody = needsCard.querySelector('.needs-body') as HTMLElement | null;
          if (!needsBody) return;
          const lone = loneBodyHeight(needsCard, needsBody);
          const h = lone ?? (isNaN(nfid2) ? undefined : _needsBodyH[nfid2]);
          if (!h) return;
          toSet.push({ needsCard, needsBody, h });
        });
        for (const { needsCard, needsBody, h } of toSet) {
          needsBody.style.flex = 'none';
          needsBody.style.height = h + 'px';
          needsCard.dataset.needsBodyH = String(h);
        }
      }
    }
  }

  _tNeeds = performance.now();
  // STEP 2c: Pre-cap notes-body height to match canvas bottom (mirrors STEP 2b for needs).
  if (s.notesStripVisible) {
    const notesEl = document.getElementById('notesScroll');
    if (notesEl) {
      const notesCards = notesEl.querySelectorAll('.notes-card');
      let refCards: NodeListOf<Element> | null = null;
      for (const { strip, scrollId } of stripScrollIds) {
        if (!s.activeStrips.includes(strip as any)) continue;
        const el = document.getElementById(scrollId);
        if (!el) continue;
        const cards = el.querySelectorAll('.frame-card');
        if (cards.length && cards[0].querySelector('.canvas-wrap')) {
          refCards = cards;
          break;
        }
      }
      if (refCards) {
        const count = Math.min(notesCards.length, refCards.length);
        const toSet: { notesCard: HTMLElement; notesBody: HTMLElement; targetHeight: number }[] = [];
        for (let i = 0; i < count; i++) {
          const refCard = refCards[i] as HTMLElement;
          const notesCard = notesCards[i] as HTMLElement;
          const wrap = refCard.querySelector('.canvas-wrap') as HTMLElement;
          const notesBody = notesCard.querySelector('.notes-body') as HTMLElement;
          if (!wrap || !notesBody) continue;
          const cardRect = refCard.getBoundingClientRect();
          const wrapRect = wrap.getBoundingClientRect();
          const canvasBottomFromCardTop = wrapRect.bottom - cardRect.top;
          const notesCardRect = notesCard.getBoundingClientRect();
          const notesBodyRect = notesBody.getBoundingClientRect();
          const topOverhead = notesBodyRect.top - notesCardRect.top;
          toSet.push({ notesCard, notesBody, targetHeight: Math.max(50, canvasBottomFromCardTop - topOverhead) });
        }
        for (const { notesCard, notesBody, targetHeight } of toSet) {
          notesBody.style.flex = 'none';
          notesBody.style.height = targetHeight + 'px';
          notesCard.dataset.notesBodyH = String(Math.round(targetHeight));
          const nfid = parseInt(notesCard.dataset.notesFid || '', 10);
          if (!isNaN(nfid)) _notesBodyH[nfid] = Math.round(targetHeight);
        }
      } else {
        // No picture column on screen — fall back to the height this card had
        // the last time one was, so a lone NOTES column keeps its proportions.
        const toSet: { notesCard: HTMLElement; notesBody: HTMLElement; h: number }[] = [];
        notesCards.forEach((c) => {
          const notesCard = c as HTMLElement;
          const nfid = parseInt(notesCard.dataset.notesFid || '', 10);
          const notesBody = notesCard.querySelector('.notes-body') as HTMLElement | null;
          if (!notesBody) return;
          const lone = loneBodyHeight(notesCard, notesBody);
          const h = lone ?? (isNaN(nfid) ? undefined : _notesBodyH[nfid]);
          if (!h) return;
          toSet.push({ notesCard, notesBody, h });
        });
        for (const { notesCard, notesBody, h } of toSet) {
          notesBody.style.flex = 'none';
          notesBody.style.height = h + 'px';
          notesCard.dataset.notesBodyH = String(h);
        }
      }
    }
  }

  _tNotes = performance.now();
  // STEP 3: Force layout, then sync card heights across all active strip columns
  // (every row measured first, then every row set)
  void document.body.offsetHeight;
  if (activeCardArrays.length > 1) {
    const rowCount = Math.max(...activeCardArrays.map((a) => a.length));
    const tallest: number[] = [];
    for (let i = 0; i < rowCount; i++) {
      let max = 0;
      for (const cards of activeCardArrays) {
        if (i < cards.length) {
          max = Math.max(max, Math.ceil(cards[i].getBoundingClientRect().height));
        }
      }
      tallest.push(max);
    }
    for (let i = 0; i < rowCount; i++) {
      const max = tallest[i];
      for (const cards of activeCardArrays) {
        if (i < cards.length) {
          (cards[i] as HTMLElement).style.height = max + 'px';
          (cards[i] as HTMLElement).style.minHeight = max + 'px';
        }
      }
    }
  }
  _tRows = performance.now();

  const centres: { card: Element; center: number }[] = [];
  allCards.forEach((card) => {
    const wrap = card.querySelector('.canvas-wrap');
    if (!wrap) return;
    const parent = wrap.parentElement;
    if (!parent) return;
    const pRect = parent.getBoundingClientRect();
    const wRect = wrap.getBoundingClientRect();
    centres.push({ card, center: wRect.top + wRect.height / 2 - pRect.top });
  });
  centres.forEach(({ card, center }) => {
    (card as HTMLElement).style.setProperty('--connector-top', Math.round(center * 100) / 100 + 'px');
    card.querySelectorAll('img').forEach((img) => {
      if (!(img as HTMLImageElement).complete && !(img as HTMLImageElement).dataset.syncBound) {
        (img as HTMLImageElement).dataset.syncBound = '1';
        img.addEventListener('load', scheduleSyncHeights, { once: true });
        img.addEventListener('error', scheduleSyncHeights, { once: true });
      }
    });
  });

  // iPhone: truncate labels after layout sync
  _truncatePhoneLabels();

  // Undo any scroll clamp caused by the reflows above.
  if (window.scrollY !== _scrollY) window.scrollTo(0, _scrollY);
  // HOW LONG IT TOOK, SAID (11 Dec) — only when it is felt.
  const _end = performance.now();
  markWork('row heights', _t0, _end);
  if (_end - _t0 > 50) {
    const r = (a: number, b: number) => Math.round(b - a);
    trace(`heights: ${allCards.length} cards made level in ${r(_t0, _end)} ms (NEEDS ${s.needsStripVisible ? 'on' : 'off'}, NOTES ${s.notesStripVisible ? 'on' : 'off'}, ${activeCardArrays.length} column(s)) — picture room ${r(_t0, _tCaps)} · needs ${r(_tCaps, _tNeeds)} · notes ${r(_tNeeds, _tNotes)} · rows ${r(_tNotes, _tRows)} · the rest ${r(_tRows, _end)}`);
  }
}


/** THE OLD WAY, UNTOUCHED — only for the comparison in test 99. */
export function syncCardHeightsTheOldWay(): void {
  // This function forces synchronous layout several times. If the page is
  // momentarily shorter than the current scroll offset, iOS clamps the scroll
  // and never restores it — the user gets thrown back to the first frame.
  // Remember where we were and put it back if the browser moved us.
  const _scrollY = window.scrollY;
  const s = state();
  // Gather card lists from all visible strip columns
  const stripScrollIds = [
    { strip: 'main', scrollId: 'mainScroll' },
    { strip: 'ver', scrollId: 'versionsScroll' },
    { strip: 'floor', scrollId: 'floorScroll' },
    { strip: 'refs', scrollId: 'refsScroll' },
  ];
  const activeCardArrays: NodeListOf<Element>[] = [];
  for (const { strip, scrollId } of stripScrollIds) {
    if (!s.activeStrips.includes(strip as any)) continue;
    const el = document.getElementById(scrollId);
    if (!el) continue;
    const cards = el.querySelectorAll('.frame-card');
    activeCardArrays.push(cards);
  }
  // Tags column participates in height sync when visible
  if (s.needsStripVisible) {
    const tagsEl = document.getElementById('needsScroll');
    if (tagsEl) {
      const tagsCards = tagsEl.querySelectorAll('.needs-card');
      if (tagsCards.length) activeCardArrays.push(tagsCards);
    }
  }
  // Notes column participates in height sync when visible
  if (s.notesStripVisible) {
    const notesEl = document.getElementById('notesScroll');
    if (notesEl) {
      const notesCards = notesEl.querySelectorAll('.notes-card');
      if (notesCards.length) activeCardArrays.push(notesCards);
    }
  }
  // Aliases for backward compat in STEP 2 canvas capping
  const mainCards = document.getElementById('mainScroll')?.querySelectorAll('.frame-card') || document.querySelectorAll('#mainScroll .frame-card');
  const verCards = document.getElementById('versionsScroll')?.querySelectorAll('.frame-card') || document.querySelectorAll('#versionsScroll .frame-card');
  const allCards = activeCardArrays.flatMap((nl) => Array.from(nl));

  // STEP 1: Reset all cards to natural height
  allCards.forEach((c) => {
    (c as HTMLElement).style.height = 'auto';
    (c as HTMLElement).style.minHeight = 'auto';
    // Reset needs-body flex override from STEP 2b
    const nb = c.querySelector('.needs-body') as HTMLElement | null;
    if (nb) { nb.style.flex = ''; nb.style.height = ''; }
    delete (c as HTMLElement).dataset.needsBodyH;
    // Reset notes-body flex override from STEP 2b
    const notesB = c.querySelector('.notes-body') as HTMLElement | null;
    if (notesB) { notesB.style.flex = ''; notesB.style.height = ''; }
    delete (c as HTMLElement).dataset.notesBodyH;
  });

  // STEP 2: Measure non-canvas overhead per card and cap the canvas so the
  // full card (label + canvas + buttons) fits on screen without scrolling.
  // Works for both portrait (9:16) and landscape (16:9) projects.
  const toolbar = document.getElementById('mainToolbar');
  const viewBar = document.querySelector('.view-bar');
  const topChrome = (toolbar ? toolbar.getBoundingClientRect().height : 0)
                  + (viewBar ? viewBar.getBoundingClientRect().height : 0);
  // Touch devices: 90% (toolbar scrolls away). Desktop: 85%.
  const factor = isTouch ? 0.9 : 0.85;
  // iOS Safari + portrait: use locked innerHeight so bar toggling can't cause jumps.
  // Everything else (landscape, desktop, PWA): use live innerHeight.
  const vh = (_isIOS && !_isPWA && s.portraitMode) ? _getLockedIH() : window.innerHeight;
  const target = Math.floor((vh - topChrome) * factor);

  // Portrait: always cap (canvas is taller than wide, overflows everywhere).
  // Landscape: only cap in desktop MAIN view (full-width column causes overflow;
  //            TWIN/VRSN/GRID columns are narrow enough to self-constrain).
  const capLandscape = !s.portraitMode && !isTouch && s.activeStrips.length === 1;

  // THE HEIGHT A MAIN CARD GETS HERE, WITH NO MAIN CARD ON SCREEN (5 Nov, Roman:
  // NEEDS alone in iPhone portrait came up short). A lone NEEDS/NOTES column
  // used to reuse the height it had the LAST time a picture column stood next
  // to it — which was landscape, where the card is short; and on a first tap
  // there was nothing remembered at all. The main card in portrait is capped to
  // `target` (× the per-device multiplier below), so a lone column is given a
  // body that makes its card exactly that tall. The memory stays for the other
  // cases (iPad landscape, desktop), where nothing is capped.
  const isPhoneW = Math.min(window.innerWidth, window.innerHeight) <= 430;
  const phMult = (s.portraitMode && isTouch && _isIOS)
    ? (_isPWA ? (isPhoneW ? 1.03 : 1.06) : (isPhoneW ? 1.28 : 1.12)) : 1;
  // For a LANDSCAPE project (the usual one) nothing is capped on a phone: the
  // main card is as tall as its width makes it. So the hidden main column is
  // shown for one layout — invisible, out of the flow, at the lone column's
  // width — and the canvas bottom of its first card is read off, exactly as
  // the paired branch reads it off a visible one. (First attempt, #699, used
  // the portrait cap for every project and changed nothing for Roman's
  // landscape storyboard — `portraitMode` is the PROJECT's shape.)
  let _hiddenCanvasBottom: number | null | undefined;   // measured once per call
  const hiddenMainCanvasBottom = (width: number): number | undefined => {
    if (_hiddenCanvasBottom !== undefined) return _hiddenCanvasBottom ?? undefined;
    _hiddenCanvasBottom = null;
    const mc = document.getElementById('mainCol');
    const first = mc?.querySelector('.frame-card') as HTMLElement | null;
    const wrap = first?.querySelector('.canvas-wrap') as HTMLElement | null;
    if (!mc || !first || !wrap || mc.style.display !== 'none') return undefined;
    const was = mc.getAttribute('style') || '';
    mc.style.cssText = `${was};display:block;position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;width:${Math.round(width)}px;`;
    void mc.offsetHeight;
    const cr = first.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    _hiddenCanvasBottom = wr.bottom - cr.top;
    mc.setAttribute('style', was);
    return _hiddenCanvasBottom;
  };
  const loneBodyHeight = (card: HTMLElement, body: HTMLElement): number | undefined => {
    const cr = card.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const topOverhead = br.top - cr.top;
    if (s.portraitMode) {
      const overhead = topOverhead + (cr.bottom - br.bottom);
      return Math.max(50, Math.floor(target * phMult) - overhead);
    }
    const col = card.closest('.strip-col') as HTMLElement | null;
    const canvasBottom = hiddenMainCanvasBottom(col?.getBoundingClientRect().width || cr.width);
    if (canvasBottom === undefined) return undefined;
    return Math.max(50, canvasBottom - topOverhead);
  };

  if (s.portraitMode || capLandscape) {
    allCards.forEach((card) => {
      const wrap = card.querySelector('.canvas-wrap') as HTMLElement;
      if (!wrap) return;
      // Hide canvas so card height = pure overhead (label + buttons + padding)
      wrap.style.display = 'none';
      void (card as HTMLElement).offsetHeight;
      const overhead = card.getBoundingClientRect().height;
      wrap.style.display = '';
      const avail = Math.max(80, target - overhead);
      if (s.portraitMode && isTouch) {
        // Portrait TOUCH on iOS — per-device size tuning.
        // "avail" = viewport minus toolbars minus card overhead × 90%.
        // Multipliers tuned by user testing on real devices:
        const isPhone = Math.min(window.innerWidth, window.innerHeight) <= 430;
        let ph = avail;
        if (_isIOS) {
          if (_isPWA) {
            ph = Math.floor(avail * (isPhone ? 1.03 : 1.06));  // PWA iPhone +3%, iPad +6%
          } else {
            ph = Math.floor(avail * (isPhone ? 1.28 : 1.12));  // Safari iPhone +28%, iPad +12%
          }
        }
        // iPHONE SIDEWAYS: THE SAME PICTURE HEIGHT AS 3x2 (Roman, 11 Nov). 3x2
        // gives an upright picture half the screen height; "what is left" here
        // came out about 17 % lower, and the star column ran into the arrows.
        // Upright holding and the iPad keep the hand-tuned sums above.
        const sideways = isPhone && window.innerWidth > window.innerHeight;
        // IN THE APP, UPRIGHT, THE WHOLE CARD FITS THE SCREEN (19 Nov, Roman's iPhone,
        // a fitting: "now that we allowed for the glass look on the iphone, the space
        // is shorter for the frame card … make the card fit the screen, so the card is
        // not cut off at the bottom" — the second row of buttons was half out of sight).
        // The sums above were tuned by hand for Safari, whose bars come and go. The app
        // has no such bars, so it can be measured: from where the first card starts to
        // the bottom of the screen, less what the card needs around its picture, less
        // a little room above the home bar. Only ever SMALLER than the tuned height.
        // (the iPad too — Roman: "same for ipad" — upright and lying; only the phone held
        // sideways keeps its own rule, half the screen)
        if (!sideways && _inTheApp()) {
          const first = (card.parentElement?.querySelector('.frame-card') ?? card) as HTMLElement;
          const firstTop = first.getBoundingClientRect().top + window.scrollY;
          const room = Math.floor(window.innerHeight - firstTop - overhead - (_safeBottom() * 0.6 + 6));
          if (room >= 200 && room < ph) {
            if (_fitSaid !== room) { _fitSaid = room; trace(`card: fitted to the screen in the app — picture ${room} px high (was ${ph}); screen ${window.innerHeight}, card starts at ${Math.round(firstTop)}, around the picture ${Math.round(overhead)}, home bar ${Math.round(_safeBottom())}`); }
            ph = room;
          }
        }
        wrap.style.setProperty('--ph', sideways ? '50vh' : ph + 'px');
        wrap.style.maxWidth = '';
        wrap.style.maxHeight = '';
      } else if (s.portraitMode) {
        // Portrait DESKTOP: height-first (fit card on screen)
        wrap.style.setProperty('--ph', avail + 'px');
        wrap.style.maxWidth = '';
        wrap.style.maxHeight = '';
      } else {
        // Landscape desktop MAIN: cap width (derived from height × aspect ratio)
        // so that aspect-ratio naturally produces the right height.
        const ar = wrap.style.aspectRatio || '16 / 9';
        const parts = ar.split('/').map(Number);
        const aspect = (parts[0] || 16) / (parts[1] || 9);
        wrap.style.maxWidth = Math.floor(avail * aspect) + 'px';
        wrap.style.margin = '0 auto';
        wrap.style.maxHeight = '';
      }
    });
  } else {
    // Multi-strip landscape: clear any stale caps from a previous single-strip view
    allCards.forEach((card) => {
      const wrap = card.querySelector('.canvas-wrap') as HTMLElement;
      if (wrap) { wrap.style.maxHeight = ''; wrap.style.maxWidth = ''; }
    });
  }

  // STEP 2b: Pre-cap needs-body height to match canvas bottom BEFORE height sync.
  // Without this, unconstrained needs content drives the max row height.
  void document.body.offsetHeight; // force layout after canvas cap
  if (s.needsStripVisible) {
    const needsEl = document.getElementById('needsScroll');
    if (needsEl) {
      const needsCards = needsEl.querySelectorAll('.needs-card');
      // Find a reference strip that has canvas-wraps
      let refCards: NodeListOf<Element> | null = null;
      for (const { strip, scrollId } of stripScrollIds) {
        if (!s.activeStrips.includes(strip as any)) continue;
        const el = document.getElementById(scrollId);
        if (!el) continue;
        const cards = el.querySelectorAll('.frame-card');
        if (cards.length && cards[0].querySelector('.canvas-wrap')) {
          refCards = cards;
          break;
        }
      }
      if (refCards) {
        const count = Math.min(needsCards.length, refCards.length);
        for (let i = 0; i < count; i++) {
          const refCard = refCards[i] as HTMLElement;
          const needsCard = needsCards[i] as HTMLElement;
          const wrap = refCard.querySelector('.canvas-wrap') as HTMLElement;
          const needsBody = needsCard.querySelector('.needs-body') as HTMLElement;
          if (!wrap || !needsBody) continue;

          // Canvas bottom offset from card top
          const cardRect = refCard.getBoundingClientRect();
          const wrapRect = wrap.getBoundingClientRect();
          const canvasBottomFromCardTop = wrapRect.bottom - cardRect.top;

          // Needs card top overhead (header + tabs)
          const needsCardRect = needsCard.getBoundingClientRect();
          const needsBodyRect = needsBody.getBoundingClientRect();
          const topOverhead = needsBodyRect.top - needsCardRect.top;

          // Set needs-body height so its bottom edge aligns with canvas bottom.
          // Store on card so renderNeedsCard can re-apply after re-render.
          const targetHeight = Math.max(50, canvasBottomFromCardTop - topOverhead);
          needsBody.style.flex = 'none';
          needsBody.style.height = targetHeight + 'px';
          needsCard.dataset.needsBodyH = String(Math.round(targetHeight));
          const nfid = parseInt(needsCard.dataset.needsFid || '', 10);
          if (!isNaN(nfid)) _needsBodyH[nfid] = Math.round(targetHeight);

          // Match needs-setup-pill height to the MAIN strip's setup-tag pill.
          const needsPill = needsCard.querySelector('.needs-setup-pill') as HTMLElement | null;
          if (needsPill) {
            const mainScroll = document.getElementById('mainScroll');
            const mainCard = mainScroll?.querySelectorAll('.frame-card')[i] as HTMLElement | undefined;
            const mainPill = mainCard?.querySelector('.setup-tag') as HTMLElement | null;
            if (mainPill) {
              const pillH = mainPill.getBoundingClientRect().height;
              needsPill.style.height = pillH + 'px';
              needsCard.dataset.needsPillH = String(pillH);
            }
          }
        }
      } else {
        // No picture column on screen — reuse the height this card had the last
        // time one was, so a lone NEEDS column keeps its proportions.
        needsCards.forEach((c) => {
          const needsCard = c as HTMLElement;
          const nfid2 = parseInt(needsCard.dataset.needsFid || '', 10);
          const needsBody = needsCard.querySelector('.needs-body') as HTMLElement | null;
          if (!needsBody) return;
          const lone = loneBodyHeight(needsCard, needsBody);
          const h = lone ?? (isNaN(nfid2) ? undefined : _needsBodyH[nfid2]);
          if (!h) return;
          needsBody.style.flex = 'none';
          needsBody.style.height = h + 'px';
          needsCard.dataset.needsBodyH = String(h);
        });
      }
    }
  }

  // STEP 2c: Pre-cap notes-body height to match canvas bottom (mirrors STEP 2b for needs).
  if (s.notesStripVisible) {
    const notesEl = document.getElementById('notesScroll');
    if (notesEl) {
      const notesCards = notesEl.querySelectorAll('.notes-card');
      let refCards: NodeListOf<Element> | null = null;
      for (const { strip, scrollId } of stripScrollIds) {
        if (!s.activeStrips.includes(strip as any)) continue;
        const el = document.getElementById(scrollId);
        if (!el) continue;
        const cards = el.querySelectorAll('.frame-card');
        if (cards.length && cards[0].querySelector('.canvas-wrap')) {
          refCards = cards;
          break;
        }
      }
      if (refCards) {
        const count = Math.min(notesCards.length, refCards.length);
        for (let i = 0; i < count; i++) {
          const refCard = refCards[i] as HTMLElement;
          const notesCard = notesCards[i] as HTMLElement;
          const wrap = refCard.querySelector('.canvas-wrap') as HTMLElement;
          const notesBody = notesCard.querySelector('.notes-body') as HTMLElement;
          if (!wrap || !notesBody) continue;
          const cardRect = refCard.getBoundingClientRect();
          const wrapRect = wrap.getBoundingClientRect();
          const canvasBottomFromCardTop = wrapRect.bottom - cardRect.top;
          const notesCardRect = notesCard.getBoundingClientRect();
          const notesBodyRect = notesBody.getBoundingClientRect();
          const topOverhead = notesBodyRect.top - notesCardRect.top;
          const targetHeight = Math.max(50, canvasBottomFromCardTop - topOverhead);
          notesBody.style.flex = 'none';
          notesBody.style.height = targetHeight + 'px';
          notesCard.dataset.notesBodyH = String(Math.round(targetHeight));
          const nfid = parseInt(notesCard.dataset.notesFid || '', 10);
          if (!isNaN(nfid)) _notesBodyH[nfid] = Math.round(targetHeight);
        }
      } else {
        // No picture column on screen — fall back to the height this card had
        // the last time one was, so a lone NOTES column keeps its proportions.
        notesCards.forEach((c) => {
          const notesCard = c as HTMLElement;
          const nfid = parseInt(notesCard.dataset.notesFid || '', 10);
          const notesBody = notesCard.querySelector('.notes-body') as HTMLElement | null;
          if (!notesBody) return;
          const lone = loneBodyHeight(notesCard, notesBody);
          const h = lone ?? (isNaN(nfid) ? undefined : _notesBodyH[nfid]);
          if (!h) return;
          notesBody.style.flex = 'none';
          notesBody.style.height = h + 'px';
          notesCard.dataset.notesBodyH = String(h);
        });
      }
    }
  }

  // STEP 3: Force layout, then sync card heights across all active strip columns
  void document.body.offsetHeight;
  if (activeCardArrays.length > 1) {
    const rowCount = Math.max(...activeCardArrays.map((a) => a.length));
    for (let i = 0; i < rowCount; i++) {
      let max = 0;
      for (const cards of activeCardArrays) {
        if (i < cards.length) {
          max = Math.max(max, Math.ceil(cards[i].getBoundingClientRect().height));
        }
      }
      for (const cards of activeCardArrays) {
        if (i < cards.length) {
          (cards[i] as HTMLElement).style.height = max + 'px';
          (cards[i] as HTMLElement).style.minHeight = max + 'px';
        }
      }
    }
  }

  allCards.forEach((card) => {
    const wrap = card.querySelector('.canvas-wrap');
    if (!wrap) return;
    const parent = wrap.parentElement;
    if (!parent) return;
    const pRect = parent.getBoundingClientRect();
    const wRect = wrap.getBoundingClientRect();
    const center = wRect.top + wRect.height / 2 - pRect.top;
    (card as HTMLElement).style.setProperty('--connector-top', Math.round(center * 100) / 100 + 'px');
    card.querySelectorAll('img').forEach((img) => {
      if (!(img as HTMLImageElement).complete && !(img as HTMLImageElement).dataset.syncBound) {
        (img as HTMLImageElement).dataset.syncBound = '1';
        img.addEventListener('load', scheduleSyncHeights, { once: true });
        img.addEventListener('error', scheduleSyncHeights, { once: true });
      }
    });
  });

  // iPhone: truncate labels after layout sync
  _truncatePhoneLabels();

  // Undo any scroll clamp caused by the reflows above.
  if (window.scrollY !== _scrollY) window.scrollTo(0, _scrollY);
}

/** On iPhone: truncate frame labels — keep identifier, show only first 3 chars of extra text.
 *  e.g. "1A OPTIONAL" → "1A OPT". Runs after every render/sync.
 *  Handles plain labels and combo labels (NEEDS/NOTES with child <span>). */
function _truncatePhoneLabels(): void {
  const w = window.innerWidth, h = window.innerHeight;
  if (Math.min(w, h) > 430) return; // not iPhone
  document.querySelectorAll('.frame-label-tag').forEach((el) => {
    const htm = el as HTMLElement;
    // Find the text node to truncate — either the first text node (combo labels) or the only one
    let targetNode: Text | null = null;
    for (let i = 0; i < htm.childNodes.length; i++) {
      if (htm.childNodes[i].nodeType === Node.TEXT_NODE && (htm.childNodes[i].textContent || '').trim()) {
        targetNode = htm.childNodes[i] as Text;
        break;
      }
    }
    if (!targetNode) return;
    const text = targetNode.textContent || '';
    // Store full text on first pass
    if (!htm.dataset.fullLabel && text) htm.dataset.fullLabel = text;
    const full = htm.dataset.fullLabel || text;
    if (!full) return;
    const spaceIdx = full.indexOf(' ');
    if (spaceIdx < 0) return; // no extra text
    const rest = full.substring(spaceIdx + 1);
    if (rest.length <= 3) return; // already short
    targetNode.textContent = full.substring(0, spaceIdx + 1) + rest.substring(0, 3);
  });
}

export function _updateCenterFid(): void {
  // Not while the camera is open: the page behind it reflows on a turn, and the
  // shot being photographed must stay the one the page comes back to (29 Oct).
  const cam = document.getElementById('cameraOverlay');
  if (cam && !cam.classList.contains('hidden')) return;
  const s = state();
  const scrollEl =
    s.currentViewMode === 'overview' || s.currentViewMode === 'grid4' || s.currentViewMode === 'grid3x2'
      ? document.getElementById('overviewScroll')
      : s.currentViewMode === 'ver'
      ? activeCompanionScrollEl()
      : document.getElementById('mainScroll');
  if (!scrollEl || !s.frames.length) return;
  const sel = s.currentViewMode === 'grid3x2' ? '.grid3x2-card-wrap'
    : s.currentViewMode === 'overview' || s.currentViewMode === 'grid4' ? '.overview-row' : '.frame-card';
  const cards = scrollEl.querySelectorAll(sel);
  const screenMid = window.innerHeight / 2;
  let best: HTMLElement | null = null,
    bestDist = Infinity;
  for (const card of cards) {
    const r = card.getBoundingClientRect();
    const mid = r.top + r.height / 2;
    const d = Math.abs(mid - screenMid);
    if (d < bestDist) {
      bestDist = d;
      best = card as HTMLElement;
    }
  }
  if (best) useStore.setState({ centerFid: best.dataset.g3fid || best.dataset.ofid || best.dataset.mfid || best.dataset.vfid || null });
}

/**
 * Find the card representing a frame in whichever view is current.
 * Shared by scrollAnchorTo and the relative-position anchor below.
 */
/**
 * The scroll container that is actually on screen for the current view.
 * The main column is still in the page when its strip is switched off, just
 * hidden — so assuming it silently broke anchoring for any layout without the
 * main strip (e.g. SKETCH + REFS).
 */
function visibleScrollEl(): HTMLElement | null {
  const s = state();
  if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4' || s.currentViewMode === 'grid3x2')
    return document.getElementById('overviewScroll');
  if (s.activeStrips.includes('main')) return document.getElementById('mainScroll');
  const companion = s.activeStrips.find((st: string) => st !== 'main');
  if (companion) return activeCompanionScrollEl();
  // No picture column at all — NOTES or NEEDS is the view.
  if (s.notesStripVisible) return document.getElementById('notesScroll');
  if (s.needsStripVisible) return document.getElementById('needsScroll');
  return activeCompanionScrollEl();
}

function anchorTargetFor(fid: string | number): HTMLElement | null {
  const s = state();
  if (s.currentViewMode === 'grid3x2')
    return document.querySelector(`#overviewScroll .grid3x2-card-wrap[data-g3fid="${fid}"]`);
  if (s.currentViewMode === 'overview' || s.currentViewMode === 'grid4')
    return document.querySelector(`#overviewScroll .overview-row[data-ofid="${fid}"]`);
  const scrollEl = visibleScrollEl();
  if (!scrollEl) return null;
  return (scrollEl.querySelector(`.frame-card[data-mfid="${fid}"]`) ||
          scrollEl.querySelector(`.frame-card[data-vfid="${fid}"]`) ||
          scrollEl.querySelector(`.notes-card[data-notes-fid="${fid}"]`) ||
          scrollEl.querySelector(`.needs-card[data-needs-fid="${fid}"]`)) as HTMLElement | null;
}

/**
 * Put a frame back where the user was looking at it.
 *
 * `rel` is how far into the card the top of the screen sat before the change
 * (0 = card top at screen top, 0.5 = halfway down the card). Restoring that
 * ratio keeps your place even though the card is now a different height —
 * whereas centring the card moves you by up to half a card, which is what
 * made switching strips feel like it jumped.
 */
/** Who just moved the page, and from where in the code (#363). */
function sayWhoScrolled(what: string): void {
  const who = new Error().stack?.split('\n')[3]?.trim().replace(/^at /, '') ?? '?';
  trace(`scroll: ${what}   (${who.slice(0, 60)})`);
}

/** Whatever actually scrolls around this element — a column, or the window. */
function scrollerAround(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement;
  while (node) {
    const how = getComputedStyle(node).overflowY;
    if ((how === 'auto' || how === 'scroll') && node.scrollHeight > node.clientHeight + 4) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * WHERE THE CONTENT STARTS: the bottom of the lowest bar on screen (#528).
 *
 * A card's place was remembered and put back as a distance from the TOP OF
 * THE WINDOW. The cards sit under the bars, and at open the bars are not
 * always at their final height when the place is put back — so the sum came
 * out a bar's height off, and every project opened with its first card
 * tucked under the bars (desktop) or its button row half hidden (iPad).
 * Measured from the bars' bottom on both ends, the bars cancel out.
 */
function contentTop(): number {
  let top = 0;
  for (const id of ['mainToolbar', 'detailBar']) {
    const el = document.getElementById(id);
    if (el && getComputedStyle(el).display !== 'none') top = Math.max(top, el.getBoundingClientRect().bottom);
  }
  const vb = document.querySelector('.view-bar') as HTMLElement | null;
  if (vb && getComputedStyle(vb).display !== 'none') top = Math.max(top, vb.getBoundingClientRect().bottom);
  return Math.max(0, top);
}

export function scrollAnchorToRel(fid: string | number | null, rel: number | null): void {
  if (!fid) return;
  sayWhoScrolled(`back to where it was, on ${fid}`);
  if (rel == null) { scrollAnchorTo(fid); return; }
  const target = anchorTargetFor(fid);
  if (!target) return;
  const rect = target.getBoundingClientRect();
  // How far the page has to move for that card to sit where it sat before.
  // Worked out as a NUDGE from where things are now, rather than as a position
  // from the top of the document: in 3x2 the storyboard scrolls inside a column,
  // not in the window, so a document position moved nothing at all while the
  // rebuild quietly shifted the column — which is precisely what was happening.
  const move = Math.round((rect.top - contentTop()) + rel * rect.height);
  if (Math.abs(move) < 2) return;
  const scroller = scrollerAround(target);
  if (scroller) scroller.scrollTop += move; else window.scrollBy(0, move);
}


/**
 * Remember which frame the user is looking at, and where in that frame the top
 * of the screen sits. Pair with restoreFrameAnchor() around anything that
 * rebuilds the columns — adding or removing a strip changes every card's width
 * and therefore its height, so without this the view lands somewhere random.
 */
export function captureFrameAnchor(): { fid: string; rel: number } | null {
  const s = state();
  const scroller = visibleScrollEl();
  if (!scroller) return null;
  const cards = scroller.querySelectorAll(
    '.frame-card, .overview-row, .grid3x2-card-wrap, .notes-card, .needs-card');
  let best: HTMLElement | null = null;
  let bestDist = Infinity;
  const mid = window.innerHeight / 2;
  for (const card of cards) {
    const r = card.getBoundingClientRect();
    const d = Math.abs(r.top + r.height / 2 - mid);
    if (d < bestDist) { bestDist = d; best = card as HTMLElement; }
  }
  if (!best) return null;
  const r = best.getBoundingClientRect();
  const fid = best.dataset.mfid || best.dataset.vfid || best.dataset.ofid
           || best.dataset.g3fid || best.dataset.notesFid || best.dataset.needsFid;
  if (!fid || r.height <= 0) return null;
  return { fid, rel: Math.max(-1, Math.min(2, -(r.top - contentTop()) / r.height)) };
}

/**
 * Put the view back on the frame captured by captureFrameAnchor().
 * The frame is CENTRED: adding or removing a column changes every card's
 * height, so keeping the old position within the card lands inconsistently —
 * centring the same frame is what reads as "staying where I was".
 */
/**
 * PUT THE PAGE BACK WHERE IT WAS, NOT IN THE MIDDLE (#363).
 *
 * captureFrameAnchor carefully measures WHERE on the screen the frame was — and
 * this then threw that measurement away and centred it. So after every sync the
 * page jumped, and since a photo or a drawing causes a push and a pull, it
 * looked as though photographing a card scrolled the page. Roman reported it
 * three times in three different words before I looked here.
 */
export function restoreFrameAnchor(a: { fid: string; rel: number } | null): void {
  if (!a) return;
  const _from = performance.now();
  scrollAnchorToRel(a.fid, a.rel);
  markWork('the page put back on its shot', _from);
}


export function scrollAnchorTo(fid: string | number | null, quiet = false): void {
  if (!fid) return;
  // Not while the PICTS library lies over the page (27 Oct, iPhone): a turn
  // scrolled the page behind it, the bars moved, the library sat elsewhere and
  // its buttons could not be pressed. On closing, the page goes back to its shot.
  if (document.body.classList.contains('picts-open')) { sayWhoScrolled(`centre on ${fid} — not now, the library is open`); return; }
  // SAY WHO MOVED THE PAGE (#363), the same way the app says who changed the
  // view. Roman reports the page jumping to the middle after a photo and after
  // a drawing; three readings of the code have each blamed the wrong caller.
  if (!quiet) sayWhoScrolled(`centre on ${fid}`);
  // Uses the shared lookup, which picks the column that is actually visible.
  // This used to carry its own copy that always looked in the main column, so
  // any layout without the main strip silently failed to anchor.
  const target = anchorTargetFor(fid);
  if (!target) return;
  target.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
}

export function setViewMode(mode: ViewMode, keepCompare?: boolean, forceAnchorFid?: string | null): void {
  // A STORYBOARD HAS NO M+3 ANY MORE (30 Nov, Roman): whatever asks for it gets
  // VERSIONS, the one view of a shot with its versions. A fitting keeps it.
  if (mode === 'grid4' && state().projectType !== 'fitting') mode = 'overview';
  fhTrack('view_' + mode);
  const s = state();
  // SAY WHO MOVED THE VIEW (#346).
  //
  // Roman reports being returned to 3x2 after almost anything, and three
  // readings of the code have each blamed the wrong thing. So the app now says
  // it out loud, with the two lines above and below in the log naming what was
  // happening at the time — a pull, a push, a rotation, or a button.
  if (s.currentViewMode !== mode) {
    const why = new Error().stack?.split('\n')[2]?.trim().replace(/^at /, '') ?? '?';
    trace(`view: ${s.currentViewMode} → ${mode}   (${why.slice(0, 60)})`);
  }
  // Reset pinch-zoom when leaving 3x2 grid view
  if (s.currentViewMode === 'grid3x2' && mode !== 'grid3x2') { resetGrid3x2Zoom(); cleanupScribble(); }
  ovCollapseExpanded();
  for (const k in s.drawActive) {
    if (s.drawActive[+k]) s.drawEraser[+k] = false;
  }
  clearAllDrawActive();

  let anchorFid: string | null = forceAnchorFid || null;
  let anchorRel: number | null = null;
  if (!anchorFid) {
    const visibleScroll =
      s.currentViewMode === 'overview' || s.currentViewMode === 'grid4' || s.currentViewMode === 'grid3x2'
        ? document.getElementById('overviewScroll')
        : s.currentViewMode === 'ver'
        ? activeCompanionScrollEl()
        : document.getElementById('mainScroll');
    if (visibleScroll) {
      const cards =
        s.currentViewMode === 'overview' || s.currentViewMode === 'grid4'
          ? visibleScroll.querySelectorAll('.overview-row')
          : s.currentViewMode === 'grid3x2'
          ? visibleScroll.querySelectorAll('.grid3x2-card-wrap')
          : visibleScroll.querySelectorAll('.frame-card');
      let anchorCard: HTMLElement | null = null;
      const screenMid = window.innerHeight / 2;
      let bestDist = Infinity;
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        const cardMid = rect.top + rect.height / 2;
        const dist = Math.abs(cardMid - screenMid);
        if (dist < bestDist) {
          bestDist = dist;
          anchorCard = card as HTMLElement;
        }
      }
      anchorFid = anchorCard ? (anchorCard.dataset.ofid || anchorCard.dataset.g3fid || anchorCard.dataset.mfid || anchorCard.dataset.vfid || null) : null;
      if (anchorCard) {
        const r = anchorCard.getBoundingClientRect();
        // Where the top of the screen sits within this card, as a fraction of
        // its height. Restored after the switch so the view does not shift.
        if (r.height > 0) anchorRel = Math.max(-1, Math.min(2, -r.top / r.height));
      }
    }
  }

  useStore.setState({ currentViewMode: mode });
  // Toggle body class so phone CSS can hide detail bar in 3×2
  document.body.classList.toggle('view-grid3x2', mode === 'grid3x2');
  // Show/hide OFF button for 1+2V / GRID4 modes
  showTheCloseButton();
  if (!keepCompare) {
    const affected = Object.keys(s.crossCompare).filter((k) => (s.crossCompare[+k] ?? -1) >= 0);
    affected.forEach((fid) => {
      const idx = s.crossCompare[+fid];
      if (idx >= 0 && s.versions[+fid] && idx < s.versions[+fid].length) s.activeTab[+fid] = idx;
    });
    if (affected.length) trace(`view: ${affected.length} main card(s) go back to their own picture (the view was changed to ${mode})`);
    useStore.setState({ crossCompare: {} });
    affected.forEach((fid) => {
      const md = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
      const renderMain = (window as any).__fh_renderMainFrame;
      if (md && renderMain) renderMain(md, +fid);
      const vd = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
      const renderVer = (window as any).__fh_renderVersionFrame;
      if (vd && renderVer) renderVer(vd, +fid);
    });
  }
  const columnsEl = document.querySelector('.columns')!;
  columnsEl.classList.remove('view-overview', 'view-grid4', 'view-grid3x2', 'strips-1', 'strips-2', 'strips-3', 'strips-4', 'strips-5');
  if (mode === 'overview') columnsEl.classList.add('view-overview');
  else if (mode === 'grid4') columnsEl.classList.add('view-grid4');
  else if (mode === 'grid3x2') columnsEl.classList.add('view-grid3x2');
  else {
    const totalCols = state().activeStrips.length + (state().needsStripVisible ? 1 : 0);
    columnsEl.classList.add(`strips-${totalCols}`);
  }
  document.querySelectorAll('.view-btn:not(.strip-toggle)').forEach((b) => {
    const bv = (b as HTMLElement).dataset.view;
    if (bv === 'detail') return; // managed by detail toggle, not view mode
    if (bv === 'needs') {
      b.classList.toggle('active', state().needsStripVisible);
    } else {
      b.classList.toggle('active', bv === mode || (bv === '3x2' && mode === 'grid3x2'));
    }
  });
  document.querySelectorAll('.strip-toggle').forEach((b) => {
    const strip = (b as HTMLElement).dataset.strip as string;
    const isGridMode = mode === 'grid3x2' || (state().projectType === 'fitting' && mode === 'grid4');   // a fitting: one red button only
    b.classList.toggle('active', !isGridMode && state().activeStrips.includes(strip as any));
  });

  // Sync column visibility when entering strip modes (after exiting grid)
  if (mode !== 'overview' && mode !== 'grid4' && mode !== 'grid3x2') {
    const strips = state().activeStrips;
    const mc = document.getElementById('mainCol');
    const vc = document.getElementById('verCol');
    const fc = document.getElementById('floorCol');
    const rc = document.getElementById('refsCol');
    if (mc) mc.style.display = strips.includes('main') ? '' : 'none';
    if (vc) vc.style.display = strips.includes('ver' as any) ? '' : 'none';
    if (fc) fc.style.display = strips.includes('floor' as any) ? '' : 'none';
    if (rc) rc.style.display = strips.includes('refs' as any) ? '' : 'none';
    const tc = document.getElementById('needsCol');
    if (tc) tc.style.display = state().needsStripVisible ? '' : 'none';
  }

  if (mode === 'overview' || mode === 'grid4' || mode === 'grid3x2') {
    const fn = mode === 'grid4'
      ? (window as any).__fh_renderGrid4
      : mode === 'grid3x2'
      ? (window as any).__fh_renderGrid3x2
      : (window as any).__fh_renderOverview;
    if (fn) fn();
  } else {
    document.getElementById('overviewScroll')!.innerHTML = '';
    document.querySelectorAll('.frame-card[data-mfid]').forEach((div) => {
      const fn = (window as any).__fh_renderMainFrame;
      if (fn) fn(div, parseInt((div as HTMLElement).dataset.mfid!));
    });
    // Re-render version cards per scroll container with the correct strip type
    const renderVer = (window as any).__fh_renderVersionFrame;
    if (renderVer) {
      (['ver', 'floor', 'refs'] as const).forEach((strip) => {
        const scrollId = strip === 'ver' ? 'versionsScroll' : strip + 'Scroll';
        const scrollEl = document.getElementById(scrollId);
        if (scrollEl) scrollEl.querySelectorAll('.frame-card[data-vfid]').forEach((div) => {
          renderVer(div, parseInt((div as HTMLElement).dataset.vfid!), strip);
        });
      });
    }
  }
  if (mode !== 'overview' && mode !== 'grid4' && mode !== 'grid3x2') syncCardHeights();
  else _truncatePhoneLabels(); // overview/grid views skip syncCardHeights but still need label truncation

  if (anchorFid) {
    void (columnsEl as HTMLElement).offsetHeight;
    scrollAnchorToRel(anchorFid, anchorRel);
    // Adding, removing or swapping a column changes every card's width and so
    // its height. iOS finishes that layout a frame later, so restore the same
    // position once it has settled — otherwise you lose your place.
    requestAnimationFrame(() => scrollAnchorToRel(anchorFid, anchorRel));
  }

  if (mode === 'main') setTimeout(showSwipeHint, 2000);
}

export function autoPhoneMainView(): void {
  const s = state();
  // Never override view while the user is in SORT BY mode
  if (s.sortMode) return;
  const w = window.innerWidth,
    h = window.innerHeight;
  const isPhone = Math.min(w, h) <= 430;
  if (isPhone && h > w) {
    // iPhone portrait: single strip MAIN view
    if (s.currentViewMode !== 'main') {
      useStore.setState({ activeStrips: ['main'], currentViewMode: 'main' });
      setViewMode('main');
    }
  } else if (s.projectType === 'fitting') {
    // FITTING opens on the LOOKS strip alone
    if (s.currentViewMode !== 'ver') {
      useStore.setState({ activeStrips: ['ver'], currentViewMode: 'ver' });
      setViewMode('ver');
    }
  } else if (!s.portraitMode) {
    // Landscape project: default to 3x2 grid view
    if (s.currentViewMode !== 'grid3x2') setViewMode('grid3x2');
  } else if (!s.activeStrips.includes('main') && s.currentViewMode !== 'grid3x2') {
    // A 9:16 PORTRAIT PROJECT OPENS WITH ITS SHOT COLUMN (#516, run 262).
    // It had no rule of its own, so it opened in whatever the project before
    // it had left — after a fitting, the LOOKS strip alone, with SHOT hidden.
    useStore.setState({ activeStrips: ['main'], currentViewMode: 'main' });
    setViewMode('main');
  }
}

export function showSwipeHint(): void {
  // GONE (Roman, 10 Nov): "we have arrows". The dark "swipe over the image" hint came up after
  // every fresh start in the SHOT view, three seconds each time — and on top of other words.
  // The arrows on the card say the same thing, all the time. Kept as a function so its callers
  // need no change; it shows nothing.
}

// Ordered list of cross-swipeable companion strips
const CROSS_STRIP_ORDER: StripType[] = ['ver', 'floor', 'refs'];

/** Return the next/prev strip that has at least 1 version for this frame. */
function adjacentCrossStrip(fid: number, currentStrip: StripType, dir: 'next' | 'prev'): StripType | null {
  const idx = CROSS_STRIP_ORDER.indexOf(currentStrip);
  if (idx < 0) return null;
  const step = dir === 'next' ? 1 : -1;
  for (let i = idx + step; i >= 0 && i < CROSS_STRIP_ORDER.length; i += step) {
    const candidate = CROSS_STRIP_ORDER[i];
    if (getStripVersions(fid, candidate).length > 0) return candidate;
  }
  return null;
}

export function navigateStrip(fid: number, fromStrip: StripType, dir: 'left' | 'right'): void {
  saveOpenTextEdits();
  saveOpenTableEdits();
  // THE PAGE STAYS WHERE IT IS (#516, Roman by hand, 15 September; and again
  // 23 October: "it should just not go back but stay where it is"). An arrow
  // used to centre the row; then it was "put back where it was" — and the
  // putting back measured from the top of the screen but placed from under the
  // bars, so every tap moved the page by the bars' height. Only this one card
  // is redrawn and nothing above it changes, so the page is simply left alone.
  const s = state();
  const cur = fromStrip === 'main' ? (s.crossCompare[fid] ?? -1) : (getStripCrossCompare(fid, fromStrip) ?? -1);
  const ccStrip = s.crossCompareStrip[fid] || 'ver';
  const numVer = getStripVersions(fid, fromStrip === 'main' ? ccStrip : fromStrip).length;
  const renderMain = (window as any).__fh_renderMainFrame;
  const renderVer = (window as any).__fh_renderVersionFrame;
  const scrollId = fromStrip === 'main' ? 'mainScroll' : stripScrollId(fromStrip);

  // Multi-column mode: navigate within the strip's versions
  if (s.activeStrips.length > 1 && fromStrip !== 'main') {
    const ai = getStripActiveTab(fid, fromStrip);
    if (dir === 'left' && ai > 0) {
      clearAllDrawActive();
      setStripActiveTab(fid, fromStrip, ai - 1);
      useStore.setState({ swipeHighlightFid: fid });
      const div = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
      if (div && renderVer) renderVer(div, fid, fromStrip);
    } else if (dir === 'right' && ai < numVer - 1) {
      clearAllDrawActive();
      setStripActiveTab(fid, fromStrip, ai + 1);
      useStore.setState({ swipeHighlightFid: fid });
      const div = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
      if (div && renderVer) renderVer(div, fid, fromStrip);
    }
    return;
  }
  // Single-column main: cross-compare swipe across strips
  if (fromStrip === 'main' && s.currentViewMode === 'main') {
    if (dir === 'right') {
      const nxt = cur + 1;
      if (nxt < numVer) {
        // Navigate within current strip
        s.crossCompare[fid] = nxt;
        s.activeTab[fid] = nxt;
        useStore.setState({ swipeHighlightFid: fid });
        const div = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
        if (div && renderMain) renderMain(div, fid);
      } else {
        // End of current strip — jump to next strip's first version
        const nextStrip = adjacentCrossStrip(fid, ccStrip, 'next');
        if (nextStrip) {
          s.crossCompareStrip[fid] = nextStrip;
          s.crossCompare[fid] = 0;
          s.activeTab[fid] = 0;
          useStore.setState({ swipeHighlightFid: fid });
          const div = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
          if (div && renderMain) renderMain(div, fid);
        }
      }
    } else if (dir === 'left' && cur >= 0) {
      const prv = cur - 1;
      if (prv >= 0) {
        // Navigate within current strip
        s.crossCompare[fid] = prv;
        s.activeTab[fid] = prv;
      } else {
        // At first version of current strip — jump to previous strip's last version, or back to main
        const prevStrip = adjacentCrossStrip(fid, ccStrip, 'prev');
        if (prevStrip) {
          const prevLen = getStripVersions(fid, prevStrip).length;
          s.crossCompareStrip[fid] = prevStrip;
          s.crossCompare[fid] = prevLen - 1;
          s.activeTab[fid] = prevLen - 1;
        } else {
          // Back to main frame (no previous strip)
          s.crossCompare[fid] = -1;
          s.crossCompareStrip[fid] = 'ver';
        }
      }
      useStore.setState({ swipeHighlightFid: fid });
      const div = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
      if (div && renderMain) renderMain(div, fid);
    }
  } else if (fromStrip !== 'main' && s.currentViewMode === 'ver') {
    // Single-column version strip: cross-compare swipe to show main inline
    if (cur >= 0) {
      if (dir === 'right') {
        setStripCrossCompare(fid, fromStrip, -1);
        useStore.setState({ swipeHighlightFid: fid });
        const div = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (div && renderVer) renderVer(div, fid, fromStrip);
      }
    } else {
      const ai = getStripActiveTab(fid, fromStrip);
      if (dir === 'left') {
        if (ai > 0) {
          clearAllDrawActive();
          setStripActiveTab(fid, fromStrip, ai - 1);
          useStore.setState({ swipeHighlightFid: fid });
          const div = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
          if (div && renderVer) renderVer(div, fid, fromStrip);
        } else if (fromStrip === 'ver') {
          // Cross-compare into main only for ver strip (at ai=0)
          s.crossCompare[fid] = 0;
          useStore.setState({ swipeHighlightFid: fid });
          const div = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
          if (div && renderVer) renderVer(div, fid, fromStrip);
        }
      } else if (dir === 'right' && ai < numVer - 1) {
        clearAllDrawActive();
        setStripActiveTab(fid, fromStrip, ai + 1);
        useStore.setState({ swipeHighlightFid: fid });
        const div = document.querySelector(`#${scrollId} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
        if (div && renderVer) renderVer(div, fid, fromStrip);
      }
    }
  }
}

export function addNavArrows(wrapEl: HTMLElement, fid: number, fromStrip: StripType): void {
  const s = state();
  if (s.activeStrips.length > 1 && fromStrip === 'main') return;
  const ccStrip = s.crossCompareStrip[fid] || 'ver';
  const strip = fromStrip === 'main' ? ccStrip : fromStrip;
  const numVer = getStripVersions(fid, strip).length;
  const cur = fromStrip === 'main' ? (s.crossCompare[fid] ?? -1) : (getStripCrossCompare(fid, strip) ?? -1);
  let showLeft = false,
    showRight = false;
  if (fromStrip === 'main') {
    // Can go right if more versions in current strip OR if there's a next strip
    showRight = (cur + 1 < numVer) || !!adjacentCrossStrip(fid, ccStrip, 'next');
    // Can go left if we're in a cross-compare state
    showLeft = cur >= 0;
  } else if (s.activeStrips.length > 1) {
    const ai = getStripActiveTab(fid, strip);
    showLeft = ai > 0;
    showRight = ai < numVer - 1;
  } else {
    if (cur >= 0) {
      showRight = true;
      showLeft = false;
    } else {
      const ai = getStripActiveTab(fid, strip);
      showLeft = ai > 0 || fromStrip === 'ver'; // ver: cross-compare to main at ai=0; others: just version nav
      showRight = ai < numVer - 1;
    }
  }
  if (!showLeft && !showRight) return;
  const leftHTML = showLeft ? '<button class="nav-arrow nav-arrow-left" data-navdir="left">‹</button>' : '';
  const rightHTML = showRight ? '<button class="nav-arrow nav-arrow-right" data-navdir="right">›</button>' : '';
  wrapEl.insertAdjacentHTML('beforeend', leftHTML + rightHTML);
  wrapEl.querySelectorAll('.nav-arrow').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const dir = (btn as HTMLElement).dataset.navdir as 'left' | 'right';
      navigateStrip(fid, fromStrip, dir);
    })
  );
}

export function addCrossSwipe(el: HTMLElement, fid: number, fromStrip: StripType): void {
  if (!isTouch) return;
  let sx = 0,
    sy = 0;
  el.addEventListener(
    'touchstart',
    (e) => {
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
    },
    { passive: true }
  );
  el.addEventListener(
    'touchend',
    (e) => {
      const dx = e.changedTouches[0].clientX - sx;
      const dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
      const s = state();
      if (s.currentViewMode !== 'main' && s.currentViewMode !== 'ver') return;
      if (s.reorderFid !== null) return;
      const cur = s.crossCompare[fid] ?? -1;
      const renderMain = (window as any).__fh_renderMainFrame;
      const renderVer = (window as any).__fh_renderVersionFrame;
      if (fromStrip === 'main' && s.currentViewMode === 'main') {
        const ccStrip = (s.crossCompareStrip[fid] || 'ver') as StripType;
        if (s.verReorderFid === fid && s.verReorderStrip === ccStrip && cur >= 0) {
          const tabs = getStripVersions(fid, ccStrip),
            ai = cur;
          if (dx < 0 && ai > 0) {
            [tabs[ai - 1], tabs[ai]] = [tabs[ai], tabs[ai - 1]];
            s.crossCompare[fid] = ai - 1;
            s.activeTab[fid] = ai - 1;
          } else if (dx > 0 && ai < tabs.length - 1) {
            [tabs[ai], tabs[ai + 1]] = [tabs[ai + 1], tabs[ai]];
            s.crossCompare[fid] = ai + 1;
            s.activeTab[fid] = ai + 1;
          } else return;
          relabelStripVersions(fid, ccStrip);
          const div = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
          if (div && renderMain) renderMain(div, fid);
          const vd = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
          if (vd && renderVer) renderVer(vd, fid);
          return;
        }
        // Delegate to navigateStrip for cross-strip continuation
        const dir = dx < 0 ? 'right' : 'left';
        navigateStrip(fid, fromStrip, dir);
      } else if (fromStrip === 'ver' && s.currentViewMode === 'ver') {
        // Ver strip cross-compare to main (swipe right to show main inline)
        if (dx > 0 && cur < 0) {
          s.crossCompare[fid] = 0;                          // the page stays put (#516, 23 Oct)
          const div = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
          if (div && renderVer) renderVer(div, fid);
        } else if (dx < 0 && cur >= 0) {
          s.crossCompare[fid] = -1;
          const div = document.querySelector(`#versionsScroll .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
          if (div && renderVer) renderVer(div, fid);
        }
      }
      // Floor/refs strips don't do main-inline cross-compare
    },
    { passive: true }
  );
}

// --- Tell the app's own scrolling apart from the user's -------------------
// The existing rule is right and stays exactly as it is: scrolled down means
// the bars hide. The only thing it cannot see is WHO scrolled. When the app
// moves the page itself (after a photo, after a swipe) the bars must stay as
// they were, because the user did nothing.
//
// No timer is involved. The flag is raised when the app scrolls and lowered
// by a real touch or wheel — the moment the user takes the page back.
let _appScroll = false;

export function markAppScroll(): void {
  _appScroll = true;
}

/**
 * Put the bars back on screen properly.
 *
 * Removing `tb-hide` is not enough on iPad: the detail bar is placed by
 * position, measured against the view bar. While the view bar is hidden that
 * measurement is off the top of the screen, so the detail bar is parked at a
 * negative offset. Nothing recomputes it afterwards, which is why the DETAIL
 * button stayed lit while its bar was nowhere to be seen.
 */
export function showBarsNow(): void {
  const isPhone = Math.min(window.innerWidth, window.innerHeight) <= 430;
  if (isPhone) return;
  document.getElementById('mainToolbar')?.classList.remove('tb-hide');
  document.querySelector('.view-bar')?.classList.remove('tb-hide');
  document.getElementById('detailBar')?.classList.remove('tb-hide');
  if ((window as any)._scrollHideReset) (window as any)._scrollHideReset(false);
  const sync = (window as any)._fhSyncDetailTop;
  if (sync) sync();                       // re-measure now the view bar is back
}

/**
 * THE "CLOSE" BUTTON OF THE VERSIONS VIEW — ONE RULE (8 Dec, Roman on the iPad:
 * "when I went from VERSIONS to SHOOTING ORDER the screen went there but did not
 * close the CLOSE › VERSIONS button"). It shows while the page is in the VERSIONS
 * view (or the old 4-up) — and NOT while a shooting order lies over that view:
 * there it closes nothing one can see. Leaving the order brings it back, the
 * page being in VERSIONS still. Asked from the three places that decide it.
 */
export function showTheCloseButton(): void {
  const offBtn = document.getElementById('vbOffBtn') as HTMLElement | null;
  if (!offBtn) return;
  const s = state();
  const inVersions = s.currentViewMode === 'overview' || s.currentViewMode === 'grid4';
  offBtn.style.display = inVersions && !s.sortEditingId ? '' : 'none';
}

export function resetToolbarState(): void {
  const isPhone = Math.min(window.innerWidth, window.innerHeight) <= 430;
  if (isPhone) return; // iPhone: toolbar scrolls naturally via CSS, no JS needed
  // Respect scrollHideGuard — don't touch bars during guarded period
  if (Date.now() < state().scrollHideGuard) return;

  const toolbar = document.getElementById('mainToolbar');
  const viewBar = document.querySelector('.view-bar');
  const detailBar = document.getElementById('detailBar');

  // Clear everything
  if (toolbar) toolbar.classList.remove('tb-hide');
  if (viewBar) viewBar.classList.remove('tb-hide');
  if (detailBar) detailBar.classList.remove('tb-hide');

  // NOTHING HIDES THE BARS ANY MORE (#481). This function is iPad-only (it
  // returns above on a phone), and on an iPad the bars now stay put whichever
  // way it is held. So this only ever CLEARS, above, and then tells the scroll
  // handler that nothing is hidden. It used to add tb-hide back when scrollY
  // was over 10 — that is what could strand the detail bar, because it never
  // repositioned it afterwards the way the scroll handler did.
  if ((window as any)._scrollHideReset) (window as any)._scrollHideReset(false);
}

/** The camera puts its own card back when the view did not change (actions.ts). */
export function cancelOrientAnchors(): void {
  _orientAnchorTimers.forEach(clearTimeout);
  _orientAnchorTimers.length = 0;
}

/* THE TURN, TIMED (9 Dec, Roman's iPad, 115 shots: a turn in 3x2 is "super
   slow"; his log: the redraw takes 250 ms, but the screen then needs 0.8 s and
   2.1 s more). LOG ONLY — nothing is done differently. From the moment the
   device says it turned, for three seconds: every stretch in which the screen
   stood still for more than 100 ms (when, how long), what the turn's own work
   took, and what each of the seven settling passes took. */
let _turnAt = 0;
let _turnNotes: string[] = [];
let _turnWatching = false;
function turnNote(text: string): void {
  if (!_turnAt) return;
  _turnNotes.push(`+${Math.round(performance.now() - _turnAt)} ${text}`);
}
function watchTheTurn(why: string): void {
  if (_turnWatching) { turnNote(why); return; }
  _turnWatching = true;
  _turnAt = performance.now();
  _turnNotes = [`+0 ${why}`];
  const redrawsBefore = (window as unknown as { __fh_redraws?: number }).__fh_redraws ?? 0;
  let last = _turnAt;
  const stills: string[] = [];
  const tick = () => {
    const now = performance.now();
    if (now - last > 100) stills.push(`+${Math.round(last - _turnAt)} for ${Math.round(now - last)} ms`);
    last = now;
    if (now - _turnAt < 3000) { requestAnimationFrame(tick); return; }
    const redraws = ((window as unknown as { __fh_redraws?: number }).__fh_redraws ?? 0) - redrawsBefore;
    trace(`THE TURN, three seconds of it (ms after the device said it turned) — ${redraws} redraw(s), ${document.querySelectorAll('.frame-card').length} cards on the page`);
    trace(`  the screen stood still: ${stills.length ? stills.join(' · ') : 'never for more than 100 ms'}`);
    trace(`  the work: ${_turnNotes.join(' · ')}`);
    _turnWatching = false; _turnAt = 0;
  };
  requestAnimationFrame(tick);
}

/* THE STRIPS ARE NOT DRAWN UNDER THE NOTICE (9 Dec, Roman's iPad, 117 shots).
   Turning the iPad upright in 3x2 drew the two strips at once — under the
   notice "Please rotate the screen…" — and turning back drew 3x2 again: his
   log, 1.4 s frozen one way and 2.7 s the other, for a page nobody had asked
   for. His idea: do not draw what lies under the notice unless the person
   stays upright.
     · turned back while the notice is up → 3x2 was never left; nothing is drawn.
     · a tap on the notice → the strips are drawn then.
     · five seconds (when the notice goes by itself, as before) → drawn then.
   Only for a turn of the device itself with the notice showing and nothing
   lying over the page. A turn that is SETTLED LATER (after the camera, after
   SETUPS or a shooting order) and a turn under the big view go as before. */
let _uprightOwed: { timer: number } | null = null;
function forgetUprightOwed(): void {
  if (_uprightOwed) { window.clearTimeout(_uprightOwed.timer); _uprightOwed = null; }
}

/* WHICH SHOT, AND WHERE IT STANDS (9 Dec, Roman: "not sure the scroll stayed
   where it should" after a photo and a turn there and back). The log named the
   card by its inner number ("centre on 89") and the camera by the shot's place
   ("shot 101") — nobody could tell whether they were the same card. LOG ONLY. */
function shotNo(fid: string | number | null): string {
  if (fid == null) return 'none';
  const i = state().frames.findIndex((f) => String(f.id) === String(fid));
  return i < 0 ? `card ${fid} (not in the project)` : `shot ${i + 1}`;
}
function whereIs(fid: string | number | null): string {
  const t = fid == null ? null : anchorTargetFor(fid);
  if (!t) return 'not on the page';
  const r = t.getBoundingClientRect();
  return `top ${Math.round(r.top)} of ${window.innerHeight}`;
}
function reallyInTheMiddle(): string {
  const mode = state().currentViewMode;
  const sel = mode === 'grid3x2' ? '#overviewScroll .grid3x2-card-wrap' : '#mainScroll .frame-card, #versionsScroll .frame-card';
  let best: HTMLElement | null = null, d = Infinity;
  document.querySelectorAll(sel).forEach((c) => {
    const el = c as HTMLElement; if (!el.offsetParent) return;
    const r = el.getBoundingClientRect(); const dist = Math.abs(r.top + r.height / 2 - window.innerHeight / 2);
    if (dist < d) { d = dist; best = el; }
  });
  const b = best as HTMLElement | null;
  return shotNo(b ? (b.dataset.g3fid || b.dataset.mfid || b.dataset.vfid || null) : null);
}

/** After a turn the shot is centred seven times in 1.2 s while the layout settles. */
function settleOn(fid: string | null): void {
  syncCardHeights();
  if (!fid) return;
  // Cancel any previous orientation-anchor timers
  _orientAnchorTimers.forEach(clearTimeout);
  _orientAnchorTimers.length = 0;
  // (after a turn the shot is centred seven times in 1.2 s while the layout settles —
  // on purpose; it is SAID once: list item 11, Roman's log 19 Nov 15:41:53)
  turnNote('the turn\'s own work done (view switched, page drawn)');
  [0, 50, 150, 300, 500, 800, 1200].forEach((delay) => {
    const tid = window.setTimeout(() => {
      const t0 = performance.now();
      syncCardHeights();
      const t1 = performance.now();
      const was = delay === 0 ? whereIs(fid) : '';
      scrollAnchorTo(fid, delay > 0);
      turnNote(`pass ${delay}: heights ${Math.round(t1 - t0)}, centre ${Math.round(performance.now() - t1)}`);
      if (delay === 0) trace(`  the turn keeps ${shotNo(fid)} (the card remembered as the middle one); it stood at ${was}, really in the middle was ${reallyInTheMiddle()} — after centring: ${whereIs(fid)}`);
      if (delay === 1200) trace(`  the turn has settled: ${shotNo(fid)} stands at ${whereIs(fid)}; in the middle: ${reallyInTheMiddle()}`);
    }, delay);
    _orientAnchorTimers.push(tid);
  });

  // Single toolbar reset after layout fully settles
  setTimeout(() => {
    resetToolbarState();
  }, 1600);
}

export function handleOrientationFlip(liveTurn = false): void {
  const newW = window.innerWidth,
    newH = window.innerHeight;
  const lastW = (window as any)._lastWinW || newW;
  const lastH = (window as any)._lastWinH || newH;
  const wasLandscape = lastW > lastH,
    nowLandscape = newW > newH;
  const flipped = wasLandscape !== nowLandscape;
  // STAY WHERE YOU ARE (#478).
  //
  // SETUPS, a SHOOTING ORDER and STORY FLOW are screens of their own. Turning
  // the iPad while you are in one of them must leave you in it, in portrait,
  // and say nothing.
  //
  // It did not. Opening a shooting order sets `sortMode` and never touches
  // `currentViewMode` (sortOrder.ts:1358) — so a shooting order opened from 3x2
  // still LOOKS like 3x2 to this function. Turning to portrait therefore ran
  // the branch below: it swapped the strips, forced the detail bar open,
  // re-rendered, scrolled to the top and put up "3x2 needs landscape" — all
  // behind a shooting order the user was working in. Same for SETUPS. The
  // buttons in init.ts have guarded on both flags for a long time
  // (init.ts:653, 657); this function never did.
  //
  // The size is NOT recorded while one of those is open, so the turn stays
  // OWED. Closing the screen calls this again, it sees the size still differs,
  // and settles the view for however the iPad is being held — which is why
  // leaving a shooting order in portrait does not drop you into 3x2 portrait.
  // IPAD ONLY. Roman asked for the iPad and only the iPad. On a phone, turning
  // to portrait forces the single MAIN strip, and that is unchanged.
  // THE CAMERA IS OPEN (29 Oct, Roman): the turn changes NOTHING in the view —
  // not the view mode, not the strips.
  // The size is NOT recorded: the page keeps the shape it had at CAM; when the
  // session ends (camera.ts) a turn still owed is settled once, or not at all
  // if the device is held as it was at CAM (landscape → CAM → portrait → back).
  if ((window as any).__fh_cameraBusy?.()) {
    if (flipped) trace(`turn while the camera is open — the view stays ${state().currentViewMode}`);
    syncCardHeights();
    return;
  }
  const busyElsewhere = Math.min(newW, newH) > 430
    && (state().sortMode || state().setupMode);
  if (!busyElsewhere) {
    (window as any)._lastWinW = newW;
    (window as any)._lastWinH = newH;
  }

  document.getElementById('rotateMsg')!.classList.remove('show');
  const g3Overlay = document.getElementById('g3RotateMsg');
  // Only auto-dismiss g3RotateMsg if rotating back to landscape (not during portrait resize events)
  if (g3Overlay && nowLandscape) g3Overlay.classList.remove('show');
  if (busyElsewhere) { g3Overlay?.classList.remove('show'); return; }
  if (!flipped) return;
  if (_uprightOwed && nowLandscape) {
    trace('turned back while the notice was up: 3x2 was never left — nothing is drawn again');
    forgetUprightOwed();
  }

  // Block scroll handler during the entire orientation transition.
  // Don't touch toolbar state now — scrollY is unreliable during resize.
  // Leave it as-is and do one clean reset after layout settles.
  useStore.setState({ scrollHideGuard: Date.now() + 1500 });

  // Use centerFid captured BEFORE the layout started shifting
  // (set by _updateCenterFid() in the resize/orientationchange handler)
  // The shot just photographed, until the person touches or scrolls (camera).
  // THE BIG VIEW IS OPEN (7 Dec, Roman's iPhone log: every turn said "scroll:
  // centre on 9" while he was drawing on frame 10): the page behind is put on
  // the shot of the big view, not on whichever card happened to be nearest the
  // middle before — that is the card the view closes into.
  const inBigView = state().fsOverlayActive?.fid;
  if (inBigView != null) trace(`turn with the big view open: the page behind goes to shot ${inBigView} (the middle card was ${state().centerFid ?? 'none'})`);
  const fid = (window as any)._camLandFid || (inBigView != null ? String(inBigView) : state().centerFid);
  if (inBigView != null) useStore.setState({ centerFid: String(inBigView) });
  const isPhone = Math.min(newW, newH) <= 430;
  const isPhonePortrait = isPhone && newH > newW;
  if (isPhonePortrait) {
    // iPhone portrait: ONE strip. It used to be always MAIN; a single strip
    // you were already in (ANGLE alone, say) stays (Roman, 4 Nov). Anything
    // wider — two strips, NEEDS/NOTES, 3x2 — becomes MAIN alone, as before.
    const s0 = state();
    const single = s0.activeStrips.length === 1 && !s0.needsStripVisible && !s0.notesStripVisible
      && (s0.currentViewMode === 'main' || s0.currentViewMode === 'ver');
    if (single) trace(`turn to portrait: staying on the single ${s0.activeStrips[0]} strip`);
    // THE VERSION ON THE CARD STAYS (Roman, 6 Nov): a photo just taken shows on the
    // main card as its version; a turn to portrait used to clear that and show the
    // main picture again. The cross pointer is kept; the card goes on showing it.
    useStore.setState({ activeStrips: single ? s0.activeStrips : ['main'], currentViewMode: single ? s0.currentViewMode : 'main', crossCompare: s0.crossCompare, needsStripVisible: false, notesStripVisible: false });
    // Also update the NEEDS/NOTES button visuals
    const needsBtn = document.getElementById('needsStripBtn');
    if (needsBtn) needsBtn.classList.remove('active');
    const notesBtn = document.getElementById('notesStripBtn');
    if (notesBtn) notesBtn.classList.remove('active');
    // Keep detail bar active on phone (CSS manages visibility)
    document.body.classList.add('detail-open');
    const detailBtnEl = document.getElementById('detailBtn');
    if (detailBtnEl) detailBtnEl.classList.add('active');
    const renderAll = (window as any).__fh_renderAll;
    if (renderAll) renderAll();
  } else if (isPhone && newW > newH) {
    // iPhone landscape: enforce max 2 total columns (activeStrips + NEEDS + NOTES)
    const s = state();
    const totalVisible = s.activeStrips.length + (s.needsStripVisible ? 1 : 0) + (s.notesStripVisible ? 1 : 0);
    if (totalVisible > 2) {
      const specialCount = (s.needsStripVisible ? 1 : 0) + (s.notesStripVisible ? 1 : 0);
      const visualOrder: Record<string, number> = { main: 0, ver: 1, floor: 2, refs: 3 };
      const sorted = [...s.activeStrips].sort((a, b) => (visualOrder[a] ?? 9) - (visualOrder[b] ?? 9));
      const stripMax = Math.max(1, 2 - specialCount);
      useStore.setState({ activeStrips: sorted.slice(0, stripMax) });
    }
    // Keep detail bar active on phone (CSS manages visibility, hides in 3×2)
    document.body.classList.add('detail-open');
    const detailBtnLand = document.getElementById('detailBtn');
    if (detailBtnLand) detailBtnLand.classList.add('active');
  } else if (!isPhone && newH > newW && state().currentViewMode === 'grid3x2') {
    // iPad/tablet rotated to portrait while in 3x2:
    // (FITTING projects hide the CAST BOARD button in portrait, so the message
    // would be telling the user about a view they cannot reach from here.
    // Nor while the LIBRARY lies over the page (28 Oct, Roman's iPad): the 3x2
    // view underneath is not what the person is looking at.)
    const g3Msg = state().projectType === 'fitting' || document.body.classList.contains('picts-open') ? null : document.getElementById('g3RotateMsg');
    const goUpright = () => {
    // Remember we came from 3x2 so rotating back restores it
    (window as any)._returnTo3x2 = true;
    // THE VERSIONS OPEN IN 3x2 ARE NOT FORGOTTEN BY A TURN (18 Nov, Roman: "when you are
    // in 3x2 view and you have some versions open and you change the device orientation,
    // then it's also no reset"). A card in 3x2 shows a version through the cross
    // pointer; the turn cleared it here and again on the way back, so every card came
    // back on its main picture. Now: which cards showed a version (and of which strip)
    // is noted; in the two strips of the upright view the version strip is put on that
    // same version; and the way back to 3x2 puts the pointers up again — on the version
    // the strip is on by then, so flipping while upright is followed too.
    {
      const s3 = state();
      const open: Record<number, StripType> = {};
      for (const k of Object.keys(s3.crossCompare)) {
        const idx = s3.crossCompare[+k] ?? -1;
        if (idx < 0) continue;
        const st = (s3.crossCompareStrip[+k] || 'ver') as StripType;
        open[+k] = st;
        if (idx < getStripVersions(+k, st).length) setStripActiveTab(+k, st, idx);
      }
      (window as any)._openIn3x2 = open;
    }
    // 1. Switch to MAIN+VERSN immediately (3x2 disappears)
    useStore.setState({ activeStrips: ['main', 'ver'] as any, currentViewMode: 'both', crossCompare: {} });
    // 2. Force detail bar visible with display + class + button
    const detailBar = document.getElementById('detailBar');
    if (detailBar) detailBar.style.display = '';
    document.body.classList.add('detail-open');
    const detailBtnEl = document.getElementById('detailBtn');
    if (detailBtnEl) detailBtnEl.classList.add('active');
    // 3. Render strips and set view mode (activates MAIN+VERSN toggle buttons)
    const renderAll = (window as any).__fh_renderAll;
    if (renderAll) renderAll();
    setViewMode('both');
    // 4. Force all bars visible — remove tb-hide AND reset scroll handler's hidden flag
    const toolbar = document.getElementById('mainToolbar');
    const viewBar = document.querySelector('.view-bar');
    if (toolbar) toolbar.classList.remove('tb-hide');
    if (viewBar) (viewBar as HTMLElement).classList.remove('tb-hide');
    if (detailBar) detailBar.classList.remove('tb-hide');
    if ((window as any)._scrollHideReset) (window as any)._scrollHideReset(false);
    useStore.setState({ scrollHideGuard: Date.now() + 2000 });
    // Scroll to top so bars stay visible naturally after guard expires
    window.scrollTo(0, 0);
    };
    if (liveTurn && g3Msg && inBigView == null) {
      // THE NOTICE FIRST, THE STRIPS ONLY IF THE PERSON STAYS (see _uprightOwed).
      forgetUprightOwed();
      const mine = { timer: 0 };
      const stay = (how: string) => {
        if (_uprightOwed !== mine) return;
        forgetUprightOwed();
        g3Msg.classList.remove('show');
        if (!(window.innerHeight > window.innerWidth) || state().currentViewMode !== 'grid3x2') return;
        trace(`staying upright (${how}): the strips are drawn now`);
        useStore.setState({ scrollHideGuard: Date.now() + 1500 });
        goUpright();
        // THE STRIPS ARE THE VIEW NOW (9 Dec, Roman: "this means the view has
        // changed… when turning back to horizontal you turn the same new/latest
        // on-screen view"). Turning back does not bring 3x2 by itself any more —
        // only pressing 3x2 does. (Turned back while the notice was still up,
        // 3x2 was never left: see above.)
        (window as any)._returnTo3x2 = false;
        (window as any)._openIn3x2 = undefined;
        settleOn(fid ?? null);
      };
      mine.timer = window.setTimeout(() => stay('five seconds passed'), 5000);
      _uprightOwed = mine;
      g3Msg.classList.add('show');
      g3Msg.addEventListener('click', () => stay('the notice was tapped'), { once: true });
      trace('turn to upright in 3x2: the notice is up and 3x2 stays underneath as it is — the strips are drawn at a tap or after five seconds, not at all if turned back');
    } else {
      goUpright();
      // 5. Show rotate overlay on top — user taps to dismiss.
      if (g3Msg) {
        g3Msg.classList.add('show');
        const dismiss = () => { g3Msg.classList.remove('show'); };
        g3Msg.addEventListener('click', dismiss, { once: true });
        setTimeout(dismiss, 5000);
      }
    }
    syncCardHeights();
  } else if (!isPhone && newW > newH && (window as any)._returnTo3x2) {
    // iPad rotated back to landscape — restore 3x2 view
    (window as any)._returnTo3x2 = false;
    // (the versions that were open in 3x2 before the turn are open again — see above)
    const back: Record<number, number> = {};
    const backStrip: Record<number, StripType> = { ...state().crossCompareStrip };
    const open = ((window as any)._openIn3x2 || {}) as Record<number, StripType>;
    (window as any)._openIn3x2 = undefined;
    for (const k of Object.keys(open)) {
      const st = open[+k];
      const n = getStripVersions(+k, st).length;
      if (!n || !state().frames.some((f) => f.id === +k)) continue;
      back[+k] = Math.max(0, Math.min(n - 1, getStripActiveTab(+k, st)));
      backStrip[+k] = st;
    }
    if (Object.keys(back).length) trace(`turn back to 3x2: ${Object.keys(back).length} card(s) show their version again`);
    useStore.setState({ currentViewMode: 'grid3x2', crossCompare: back, crossCompareStrip: backStrip });
    // The detail bar used to be closed here, because 3x2 does not use it. It is
    // ALWAYS OPEN now (#483) and there is no button to bring it back, so this
    // leaves it alone.
    setViewMode('grid3x2', true);      // (true: the pointers just put back are kept)
    const renderAll = (window as any).__fh_renderAll;
    if (renderAll) renderAll();
    syncCardHeights();
  }
  // iPad (non-Pro): enforce strip limits on orientation change
  // Use maxTouchPoints instead of isTouch — works even with Magic Keyboard attached
  // (not while the notice is up over 3x2: the strips are not what is shown)
  if (!_uprightOwed && !isPhone && navigator.maxTouchPoints > 1 && Math.min(newW, newH) <= 830) {
    const s = state();
    const maxStrips = newH > newW ? 3 : 4;
    // NOTES COUNTS TOO (#485) — the same omission as the two in init.ts.
    const totalVisible = s.activeStrips.length + (s.needsStripVisible ? 1 : 0)
      + (s.notesStripVisible ? 1 : 0);
    if (totalVisible > maxStrips) {
      const stripMax = maxStrips - (s.needsStripVisible ? 1 : 0);
      // Sort by visual position (MAIN→VER→FLOOR→REFS) before trimming rightmost
      const visualOrder: Record<string, number> = { main: 0, ver: 1, floor: 2, refs: 3 };
      const sorted = [...s.activeStrips].sort((a, b) => (visualOrder[a] ?? 9) - (visualOrder[b] ?? 9));
      useStore.setState({ activeStrips: sorted.slice(0, Math.max(1, stripMax)) });
      const renderAll = (window as any).__fh_renderAll;
      if (renderAll) renderAll();
    }
  }
  settleOn(fid ?? null);
}

export function wireScrollHandlers(): void {
  let _scrollTrackTimer: number | null = null;
  // (the shape of the window the turn rule last dealt with — see the scroll note below)
  let _lastOrient = window.innerWidth > window.innerHeight ? 'L' : 'P';
  let _saidTurning = false;
  window.addEventListener(
    'scroll',
    () => {
      if (_scrollTrackTimer) return;
      _scrollTrackTimer = window.setTimeout(() => {
        _scrollTrackTimer = null;
        // NOT WHILE THE DEVICE IS TURNING (10 Dec, Roman's iPhone, one strip: "when I
        // turn the phone it does not stay on the same frame"; his log: shot 23 in the
        // middle, turned, "the turn keeps shot 24"; then 22, 23, 31, 33 — a card
        // further at every turn). The turn lays the page out anew at the old scroll
        // position: another card stands in the middle for a moment, the browser says
        // "scrolled", and that card was written down as the middle one — just before
        // the turn rule asked which card to keep. From the moment the window has
        // another shape until the turn rule has dealt with it, the note is left alone.
        const shape = window.innerWidth > window.innerHeight ? 'L' : 'P';
        if (shape !== _lastOrient) {
          if (!_saidTurning) { _saidTurning = true; trace(`the middle card (${state().centerFid ?? 'none'}) is not renewed: the device is turning`); }
          return;
        }
        _saidTurning = false;
        _updateCenterFid();
      }, 100);
    },
    { passive: true }
  );

  // If user starts scrolling/touching, cancel any pending anchor timers
  // (both orientation and action) so they don't yank the scroll position back.
  const forgetCamShot = () => { (window as any)._camLandFid = null; };
  window.addEventListener('wheel', forgetCamShot, { passive: true });
  window.addEventListener('touchstart', () => {
    forgetCamShot();
    if (_orientAnchorTimers.length) {
      _orientAnchorTimers.forEach(clearTimeout);
      _orientAnchorTimers.length = 0;
    }
    if (_actionAnchorTimers.length) {
      _actionAnchorTimers.forEach(clearTimeout);
      _actionAnchorTimers.length = 0;
    }
  }, { passive: true });

  let resizeTimer: number | null = null;
  window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      const nowOrient = window.innerWidth > window.innerHeight ? 'L' : 'P';
      const orientChanged = nowOrient !== _lastOrient;
      _lastOrient = nowOrient;
      if (orientChanged) _resetLockedIH();   // new orientation → unlock height

      // On iOS with a portrait project, skip bar-toggle resize events.
      // But always allow real orientation changes through.
      if (_isIOS && state().portraitMode && !orientChanged) return;

      if (orientChanged) watchTheTurn('the window changed shape (150 ms ago)');
      const tH = performance.now();
      syncCardHeights();
      if (orientChanged) turnNote(`heights before the turn's work ${Math.round(performance.now() - tH)}`);
      handleOrientationFlip(true);  // does its own multi-delay anchoring when flipped
      // Recalc grid3x2 margins on resize — wrap in rAF so layout is settled
      if (state().currentViewMode === 'grid3x2') {
        requestAnimationFrame(() => {
          const fn = (window as any).__fh_recalcGrid3x2Margins;
          if (fn) fn();
        });
      }
    }, 150);
  });
  window.addEventListener('orientationchange', () => {
    watchTheTurn('the device says it turned');
    if (resizeTimer) clearTimeout(resizeTimer);
    _resetLockedIH();         // unlock so next sync picks up new orientation height
    // Don't call _updateCenterFid() here — window dimensions are mid-transition
    // and would pick the wrong frame. Use the value already tracked by the scroll listener.
    resizeTimer = window.setTimeout(() => {
      _lastOrient = window.innerWidth > window.innerHeight ? 'L' : 'P';
      turnNote('the 200 ms wait is over');
      const tH = performance.now();
      syncCardHeights();
      turnNote(`heights before the turn's work ${Math.round(performance.now() - tH)}`);
      handleOrientationFlip(true);  // does its own multi-delay anchoring when flipped
    }, 200);
  });

  if (!isTouch) return;

  // iPhone: toolbar scrolls naturally via CSS. No JS show/hide needed.
  const isPhoneAtInit = Math.min(window.innerWidth, window.innerHeight) <= 430;
  if (isPhoneAtInit) {
    // Landscape: toggle extra top padding on the view-bar when it's stuck at
    // the top (toolbar scrolled off). This pushes buttons below the iOS
    // status-bar tap zone that triggers scroll-to-top.
    const vb = document.querySelector('.view-bar') as HTMLElement | null;
    const tb = document.getElementById('mainToolbar');
    const db = document.getElementById('detailBar');
    // Sync detail bar sticky-top to sit right below the view bar
    const syncDetailTop = () => {
      if (vb && db) {
        // iPhone portrait: view-bar hidden via CSS, let detail-bar sticky handle itself
        if (window.innerWidth <= window.innerHeight && getComputedStyle(vb).display === 'none') {
          db.style.top = '';
          return;
        }
        const vbTop = parseFloat(getComputedStyle(vb).top) || 0;
        db.style.top = (vbTop + vb.offsetHeight - 1) + 'px';
      }
    };
    syncDetailTop();
    if (vb && tb) {
      window.addEventListener('scroll', () => {
        if (window.innerWidth <= window.innerHeight) {
          // Portrait: never stuck-pad
          vb.classList.remove('vb-stuck');
          syncDetailTop();
          return;
        }
        const tbBottom = tb.getBoundingClientRect().bottom;
        vb.classList.toggle('vb-stuck', tbBottom <= 0);
        syncDetailTop();
      }, { passive: true });
    }
    window.addEventListener('resize', syncDetailTop);
    return;
  }

  // iPad: JS-controlled show/hide
  let hidden = false;
  const toolbar = document.getElementById('mainToolbar');
  const viewBar = document.querySelector('.view-bar') as HTMLElement | null;
  const detailBar = document.getElementById('detailBar');
  if (!toolbar || !viewBar) return;
  (window as any)._scrollHideReset = function (h?: boolean) {
    hidden = h !== undefined ? h : false;
  };

  // A real touch or wheel = the user has taken the page back.
  (['touchstart', 'wheel', 'keydown'] as const).forEach((evt) =>
    window.addEventListener(evt, () => { _appScroll = false; }, { passive: true }));

  // Sync detail bar position to sit right below the view bar
  const syncDetailTopIPad = () => {
    if (!detailBar) return;
    if (hidden) {
      if (document.body.classList.contains('detail-open')) {
        // Detail bar stays visible below the hidden view bar
        const vbRect = viewBar.getBoundingClientRect();
        detailBar.style.top = (vbRect.bottom - 1) + 'px';
      } else {
        // Detail bar off screen
        detailBar.style.top = '-200px';
      }
    } else {
      // Below visible view bar
      const vbTop = parseFloat(getComputedStyle(viewBar).top) || 0;
      detailBar.style.top = (vbTop + viewBar.offsetHeight - 1) + 'px';
    }
  };

  (window as any)._fhSyncDetailTop = syncDetailTopIPad;

  // THE VIEW BAR MOVED WITHOUT TELLING ANYONE (13 Nov, Roman's iPad: SHOT · ANGLE
  // · SKETCH … pushed up under the 3×2VIEW row, a black band where it belonged).
  // The view bar stands below the clock-and-battery strip, and how tall that
  // strip is can change with no resize and no scroll — the camera screen comes
  // and goes over the page, the page starts anew beneath it. The detail bar was
  // measured once and stayed where the view bar had been. Now it is looked at
  // every half second, and measured again only when the view bar has moved.
  let viewBarWas = '';
  window.setInterval(() => {
    const now = `${getComputedStyle(viewBar).top}|${viewBar.offsetHeight}|${Math.round(viewBar.getBoundingClientRect().bottom)}`;
    if (now === viewBarWas) return;
    viewBarWas = now;
    syncDetailTopIPad();
  }, 500);

  // Apply initial state
  resetToolbarState();
  syncDetailTopIPad();
  window.addEventListener('resize', syncDetailTopIPad);

  window.addEventListener(
    'scroll',
    () => {
      if (_appScroll) return; // the app moved the page, not the user — leave bars alone
      if (Date.now() < state().scrollHideGuard) return;
      if (document.querySelector('.fs-overlay')) return;
      const camOvl = document.getElementById('cameraOverlay');
      if (camOvl && !camOvl.classList.contains('hidden')) return;
      // Don't hide bars when sort-edit view is active — header sticks below them
      if (state().sortEditingId) return;
      // THE BARS NEVER MOVE ON AN IPAD (#481).
      //
      // Roman: "show all the top view bars all the time: Tool Bar, View Mode
      // bar, Detail Bar… this means the top view bar does not move with
      // scrolling anymore" — and then: "these bars can be visible all the time
      // also in horizontal mode on iPAD ONLY (let the iphone in horizontal mode
      // as is)". So on an iPad they stay put whichever way it is held.
      //
      // Everything below this point only ever ran on an iPad (the phone returns
      // at the top of wireScrollHandlers), so this ends the hiding entirely
      // here. Anything already hidden is put back first, so a device that was
      // scrolled down when this shipped cannot keep a bar off screen. The
      // machinery is left in place rather than deleted: syncDetailTopIPad still
      // places the detail bar, and the iPhone landscape path is untouched.
      if (hidden) {
        hidden = false;
        toolbar.classList.remove('tb-hide');
        viewBar.classList.remove('tb-hide');
        if (detailBar) detailBar.classList.remove('tb-hide');
        syncDetailTopIPad();
      }
    },
    { passive: true }
  );
}
