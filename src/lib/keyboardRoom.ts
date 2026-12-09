// THE BOX ABOVE THE KEYBOARD (13 October, Roman).
//
// On the iPad every box — name the project, rename, sign in, forgot password —
// is centred on the WHOLE screen, and the keyboard then takes the lower part:
// the box, and its text field, end up under the keys. Roman: "we need to push
// the modal up, or find another solution, so you can type into it" — and not
// glued to the top edge either, "which is weird".
//
// The browser says how much of the screen the keyboard leaves (the visual
// viewport). While a text field has focus and the keyboard is up, the overlay
// that holds it is sized to exactly that part, so the box is centred in the
// free area — on an iPad roughly the upper half. When the keyboard goes, the
// overlay is put back as it was. One mechanism, for every box there is and
// every box to come: it finds the overlay from the focused field itself.

import { trace } from './syncTrace';

const KEYBOARD_MIN_PX = 120;   // less than this is a toolbar, not a keyboard
/** A free area lower than this is a false reading, not a screen (15 Oct: with a
 *  hardware keyboard iPadOS says 0). IT WAS 100 — AND AN iPHONE HELD SIDEWAYS
 *  REALLY HAS LESS THAN THAT ABOVE ITS KEYBOARD (9 Dec, Roman's iPhone: the WRITE
 *  box in landscape — OK under the keys, the box would not scroll, the page behind
 *  did; the only way out was turning the phone). 320 high, the keys take about
 *  230: some 90 are left, which was thrown away as "noise", so the box was never
 *  fitted. A false reading is 0 or next to it. */
const NOISE_PX = 40;

/** THE FRAMEHOW APP SAYS HOW TALL THE KEYBOARD IS (4 Nov). In the app shell
 *  the keyboard lies over the page but the page is not told — the visual
 *  viewport keeps its full height. The shell's keyboard plugin reports the
 *  height instead (window events keyboardWillShow / keyboardWillHide), and
 *  while it is set, the free area is the window minus that. Never set in
 *  Safari or on the iPad home-screen version — those read as before. */
let _shellKeyboardPx: number | null = null;
export function setShellKeyboardHeight(px: number | null): void {
  _shellKeyboardPx = px && px > 0 ? px : null;
  setTimeout(fit, 0);
}
/** The free part of the screen: what the browser says, or what the shell says. */
function freeArea(): { top: number; height: number } | null {
  const vv = window.visualViewport;
  if (_shellKeyboardPx !== null) return { top: 0, height: window.innerHeight - _shellKeyboardPx };
  if (!vv) return null;
  return { top: vv.offsetTop, height: vv.height };
}

let _held: HTMLElement | null = null;
let _was: { top: string; height: string; bottom: string; paddingTop: string } | null = null;

/** The top safe-area inset in pixels (the clock / Dynamic Island), measured
 *  through a throw-away element so it works wherever env() does. */
function safeTopPx(): number {
  const p = document.createElement('div');
  p.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px);';
  document.body.appendChild(p);
  const px = parseFloat(getComputedStyle(p).paddingTop) || 0;
  p.remove();
  return px;
}
/** The box inside the overlay — capped to the free height so its bottom
 *  buttons stay above the keys (Roman, 13 Oct: the needs, notes and table
 *  boxes were pushed up and their buttons covered). Height only; the width is
 *  never touched, so in portrait nothing widens. */
let _box: HTMLElement | null = null;
let _boxWas: { maxHeight: string; overflowY: string; overscroll: string } | null = null;

/** A field being typed into: a text field, OR AN EDITABLE BLOCK (15 Oct,
 *  Roman: the text under a card in 3x2 is one — it was never watched here, so
 *  the pin and the log lines never switched on for it, and it kept jumping
 *  while PIC/TXT, a plain field, had stopped). */
function isTyping(el: Element | null): el is HTMLElement {
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || (el as HTMLElement).isContentEditable === true;
}

function overlayOf(el: Element | null): HTMLElement | null {
  let node = el as HTMLElement | null;
  while (node && node !== document.body) {
    if (getComputedStyle(node).position === 'fixed') {
      // Not the big picture view: shrinking it would resize the drawing
      // surface under the note. Left alone until Roman asks.
      if (node.classList.contains('fs-overlay')) return null;
      // ONLY A BOX THAT COVERS THE SCREEN IS AN OVERLAY (14 Oct, Roman): the
      // SETUPS bar is fixed too, a thin strip — sizing it to the free screen
      // stretched it into a tall box. A bar is left alone.
      if (node === _held) return node;          // already fitted by us — still the overlay
      const r = node.getBoundingClientRect();
      const coversScreen = r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.9;
      return coversScreen ? node : null;
    }
    node = node.parentElement;
  }
  return null;
}

/** The page, pinned while a field on it is typed into with a hardware
 *  keyboard: the body is fixed at the current scroll position, so the window
 *  has nothing to scroll. Unpinned on leaving the field, at the same place. */
let _pinned: { x: number; y: number } | null = null;
function pinPage(): void {
  if (_pinned) return;
  // HANDS OFF A PAGE SOMEBODY ELSE HOLDS (19 Oct, Roman's log 15:47): the
  // break name on the SORT BY page holds the page its own way (25 % from the
  // top, since #496). The pin then wrote its own position over that one — the
  // field jumped off the screen and every key scrolled the held page.
  if (document.body.style.position === 'fixed') return;
  _pinned = { x: window.scrollX, y: window.scrollY };
  const b = document.body.style;
  b.position = 'fixed';
  b.top = `${-_pinned.y}px`;
  b.left = `${-_pinned.x}px`;
  b.width = '100%';
}
function unpinPage(): void {
  if (!_pinned) return;
  const back = _pinned;
  _pinned = null;
  const b = document.body.style;
  b.position = ''; b.top = ''; b.left = ''; b.width = '';
  window.scrollTo(back.x, back.y);
}

/** THE BOX STAYS PUT FOR A MOMENT AFTER THE KEYBOARD GOES (17 Oct, Roman:
 *  "press OK, the keyboard closes, the box jumps, you have to press OK
 *  again"). The tap on OK first takes the cursor out of the field, the
 *  keyboard drops, and the box re-centred under the finger before the tap
 *  itself landed. So the box is let go a moment later; a tap that was already
 *  on its way lands first. A field focused again within that moment (the
 *  colour dots, a second field in the same box) simply keeps the box. */
const RELEASE_GRACE_MS = 400;
let _releaseTimer: number | null = null;
function releaseSoon(): void {
  if (!_held) return;
  if (_releaseTimer !== null) return;
  _releaseTimer = window.setTimeout(() => {
    _releaseTimer = null;
    const fa = freeArea();
    const stillUp = !!fa && fa.height >= NOISE_PX && window.innerHeight - fa.height >= KEYBOARD_MIN_PX;
    if (isTyping(document.activeElement) && stillUp) return;   // back in a field — keep the box
    release();
  }, RELEASE_GRACE_MS);
}
function keepHeld(): void {
  if (_releaseTimer !== null) { clearTimeout(_releaseTimer); _releaseTimer = null; }
}

function release(): void {
  keepHeld();
  if (_held && _was) {
    _held.style.top = _was.top;
    _held.style.height = _was.height;
    _held.style.bottom = _was.bottom;
    _held.style.paddingTop = _was.paddingTop;
  }
  if (_box && _boxWas) {
    _box.style.maxHeight = _boxWas.maxHeight;
    _box.style.overflowY = _boxWas.overflowY;
    _box.style.overscrollBehavior = _boxWas.overscroll;
  }
  _held = null; _was = null; _box = null; _boxWas = null;
}

/** The box is the overlay's child that contains the field being typed in. */
function boxOf(overlay: HTMLElement, field: Element): HTMLElement | null {
  let node = field as HTMLElement | null;
  while (node && node.parentElement !== overlay) node = node.parentElement;
  return node && node !== overlay ? node : null;
}

// A TALL NOTE IS MADE SHORT WHILE IT IS TYPED IN (11 Nov, Roman's logs).
//
// NOTES on the iPhone: the note field is as tall as the card. When the keyboard
// comes, Safari slides the screen to show the MIDDLE of the focused field — so
// the first line, where the typing is, went off the top. Four attempts at
// moving the page or the screen back all fought Safari's own slide (flicker,
// overshoot, nothing at all). The cause is the field's height, so that is
// what changes: while it is typed in on a phone, the field ends above the
// keyboard. A field that is wholly in view gives Safari nothing to slide.
// On leaving the field it is as tall as before. Nothing is scrolled by us.
let _short: HTMLTextAreaElement | null = null;
let _shortWas = '';
function isPhoneTouch(): boolean {
  return navigator.maxTouchPoints > 0 && Math.min(window.innerWidth, window.innerHeight) <= 430;
}
/** Make the field `h` pixels tall for as long as it is typed in. Done ONCE,
 *  at the touch — never again while the keyboard is up (Roman's log, run 673:
 *  re-measuring it on every move of the screen made it grow and shrink, and
 *  Safari slid the screen after each change: "back and forth"). */
function makeShort(ta: HTMLTextAreaElement, h: number): void {
  if (_short !== ta) { letTall(); _short = ta; _shortWas = ta.style.maxHeight; }
  ta.style.maxHeight = `${h}px`;
  ta.style.height = `${h}px`;
  ta.parentElement?.classList.add('fh-typing');   // the card keeps the field's look below it
}
function letTall(): void {
  if (!_short) return;
  _short.style.maxHeight = _shortWas;
  _short.style.height = '';
  _short.parentElement?.classList.remove('fh-typing');
  _short = null; _shortWas = '';
}

function fit(): void {
  const vv = freeArea();
  if (!vv) return;
  // A READING OF (NEAR) ZERO IS NOISE (15 Oct, Roman's log): with a hardware
  // keyboard attached, iPadOS reports the visible area as 0 pixels high.
  // Taken at face value that is "a keyboard as tall as the screen", and the
  // box was fitted into nothing — zero height, at the top edge. No keyboard
  // leaves less than this; the reading is ignored, nothing changes.
  const active = document.activeElement;
  const typing = isTyping(active);
  // NOBODY IS TYPING → THE PAGE IS FREE (17 Oct, Roman: after writing, the
  // page would not scroll). The pin was let go on "field left" only — and when
  // a sync redraw rebuilt the card under the field, Safari never said so, and
  // the page stayed held. Now the pin is let go the moment no field is being
  // typed into, whoever took the field away.
  if (!typing) unpinPage();
  if (_short && active !== _short) letTall();
  if (vv.height < NOISE_PX) {
    // THE HARDWARE-KEYBOARD SIGNATURE (15 Oct, Roman's logs): the zero reading
    // comes right at focus, before the first key. Safari then scrolls the PAGE
    // on every key to lift the caret above a keyboard that is not there — the
    // boxes are spared only because a fixed thing cannot be scrolled. So a
    // field that lives on the page gets the same protection: the page is
    // pinned where it stands until the field is left.
    if (typing && !overlayOf(active)) pinPage();
    return;
  }
  const keyboardUp = window.innerHeight - vv.height >= KEYBOARD_MIN_PX;
  if (!typing || !keyboardUp) { releaseSoon(); return; }
  const overlay = overlayOf(active);
  if (!overlay) {
    release();
    // A FIELD ON THE PAGE, UNDER THE KEYS (5 Nov, Roman: a NEEDS item — the
    // keyboard came up over it and nothing moved; every box moves, the page
    // did not). Safari's own nudge does not reach a field inside the app's
    // scroll column, and the shell (resize 'none') nudges nothing. Only when
    // the field is actually outside the free area, so a visible field is
    // never moved (#363); the same brings back a field lost to a turn (F9).
    const r = (active as HTMLElement).getBoundingClientRect();
    const low = vv.top + vv.height;
    if (r.bottom > low - 8 || r.top < vv.top + 8) {
      (active as HTMLElement).scrollIntoView({ block: 'center', behavior: 'auto' });
    }
    return;
  }
  keepHeld();
  if (_held !== overlay) {
    release();
    _held = overlay;
    _was = { top: overlay.style.top, height: overlay.style.height, bottom: overlay.style.bottom, paddingTop: overlay.style.paddingTop };
  }
  overlay.style.top = `${vv.top}px`;
  overlay.style.height = `${vv.height}px`;
  overlay.style.bottom = 'auto';
  const box = boxOf(overlay, active!);
  if (box && _box !== box) {
    if (_box && _boxWas) { _box.style.maxHeight = _boxWas.maxHeight; _box.style.overflowY = _boxWas.overflowY; _box.style.overscrollBehavior = _boxWas.overscroll; }
    _box = box;
    _boxWas = { maxHeight: box.style.maxHeight, overflowY: box.style.overflowY, overscroll: box.style.overscrollBehavior };
    trace(`keyboard: a box is fitted above the keys — ${Math.round(vv.height)} px free of ${window.innerHeight}${window.innerWidth > window.innerHeight ? ', landscape: the box is cut to that and scrolls in itself' : ''}`);
  }
  // (a drag that reaches the box's end stays in the box — it does not move the page behind)
  if (box) box.style.overscrollBehavior = 'contain';
  // LANDSCAPE ONLY (Roman, 13 Oct): in portrait the box keeps its size and is
  // only moved into the free part of the screen.
  const landscape = window.innerWidth > window.innerHeight;
  if (box && landscape) {
    // (never taller than the room there is — on a phone held sideways that is under 100 px)
    box.style.maxHeight = `${Math.max(60, Math.min(Math.max(120, vv.height - 16), vv.height - 6))}px`;
    box.style.overflowY = 'auto';
  } else if (box && _boxWas) {
    // PORTRAIT, A BOX TALLER THAN THE FREE AREA (5 Nov, Roman: the Groups box —
    // its title and name field slid up under the clock, nothing to see where
    // you type). The box keeps its width and its size when it fits; only when
    // it is taller than the free area is it capped, with its own scroll, and
    // the overlay leaves the clock / island clear above it.
    const sat = safeTopPx();
    const padTop = 16 + sat;
    overlay.style.paddingTop = `${padTop}px`;
    const room = Math.max(120, vv.height - padTop - 16);
    box.style.maxHeight = `${room}px`;
    box.style.overflowY = 'auto';
  }
  // THE FIELD ITSELF IN VIEW (4 Nov, Roman: the Groups box — ticked shots
  // down the list, tapped the name field at the top, and the field was
  // scrolled out of the fitted box). 'nearest' moves nothing when it is
  // already visible.
  if (box) (active as HTMLElement).scrollIntoView({ block: 'nearest' });
}

/** Wire once at start. Harmless where there is no on-screen keyboard. */
export function keepBoxesAboveTheKeyboard(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  // The app shell's keyboard plugin (see setShellKeyboardHeight above).
  // WHAT THE SHELL SAYS, WRITTEN DOWN (7 Dec, Roman's iPad from TestFlight: with
  // a pencil paired, a finger tap brings the big keyboard and the page does not
  // make room; with no pencil all is well). Log lines only — nothing here
  // changes what the page does. The cause is read from these, not guessed.
  const said = (what: string, e?: any): void => {
    const a = document.activeElement as HTMLElement | null;
    const r = a && isTyping(a) ? a.getBoundingClientRect() : null;
    trace(`keyboard: shell says ${what}${e ? ` — height ${e?.keyboardHeight ?? 'none'}` : ''} · window ${window.innerWidth}x${window.innerHeight} · visible ${Math.round(vv.height)} high from ${Math.round(vv.offsetTop)} · `
      + (r ? `typing in ${a!.tagName.toLowerCase()}${a!.id ? '#' + a!.id : ''} at ${Math.round(r.top)}–${Math.round(r.bottom)}${overlayOf(a) ? ' (in a box)' : ' (on the page)'}` : 'no field has the cursor'));
  };
  // The shell's own words (FramehowViewController.swift, 7 Dec): written to the log as they come.
  window.addEventListener('fhShellSays', (e: any) => trace(`shell: ${String(e?.detail ?? '')}`));
  // THE SHELL'S OWN MEASURE WINS (7 Dec, Roman's log 20:37–20:38): after a
  // pencil tap the plugin said "height 0" while iPadOS's own frame said 422 —
  // the box stayed under the keys. A shell that sends 'fhShellKeyboard' (the
  // real overlap, from FramehowViewController.swift) is believed from its first
  // word on, and the plugin's heights are then only written down. An older
  // shell never sends it, and the plugin is believed as before.
  let shellMeasures = false, lastTold = -1;
  window.addEventListener('fhShellKeyboard', (e: any) => {
    const px = Math.max(0, Math.round(Number(e?.detail) || 0));
    shellMeasures = true;
    if (px !== lastTold) { lastTold = px; trace(`keyboard: the shell measures ${px} px covered`); }
    setShellKeyboardHeight(px > 0 ? px : null);
  });
  window.addEventListener('keyboardWillShow', (e: any) => { said('WILL SHOW', e); if (!shellMeasures) setShellKeyboardHeight(e?.keyboardHeight ?? null); });
  window.addEventListener('keyboardDidShow', (e: any) => { said('DID SHOW', e); if (!shellMeasures) setShellKeyboardHeight(e?.keyboardHeight ?? null); });
  window.addEventListener('keyboardWillHide', () => { said('WILL HIDE'); if (!shellMeasures) setShellKeyboardHeight(null); });
  window.addEventListener('keyboardDidHide', () => { said('DID HIDE'); if (!shellMeasures) setShellKeyboardHeight(null); });
  document.addEventListener('focusin', (e) => {
    // BEFORE the keyboard is up, so Safari finds a short field when it decides
    // what to slide: the keyboard is taken as the lower 57 % of the screen
    // until its real height is known (fit, a moment later).
    const t = e.target as HTMLElement | null;
    if (t && t.tagName === 'TEXTAREA' && isPhoneTouch() && !overlayOf(t)
        && t.getBoundingClientRect().height > window.innerHeight * 0.25) {
      // SIMPLE (Roman, 11 Nov): "The moment the user taps into the note it goes
      // to the first position below the bar and stays there. If the keyboard
      // comes, nothing happens. That's it."
      //
      // At the touch, while the page still scrolls like any page, the note's
      // card is put right under the bar(s) — where the first card of a page
      // sits. For the keyboard to move nothing: Safari slides the screen until
      // the field being typed in is in the MIDDLE of the space the keyboard
      // leaves (his logs: twice, to the pixel). So the field is given, once,
      // the height that puts its middle there already. Left alone after that;
      // as tall as before when the field is left.
      const H = window.innerHeight;
      const card = (t.closest('.notes-card') as HTMLElement | null) ?? t;
      const barsEnd = (): number => {
        let end = 0;
        document.querySelectorAll('.view-bar, .detail-bar, .setup-bar').forEach((b) => {
          const r = (b as HTMLElement).getBoundingClientRect();
          if (r.height > 0 && r.top < H * 0.3) end = Math.max(end, r.bottom);
        });
        return end;
      };
      const was = window.scrollY;
      // Twice: the first move may take the top bar off the screen, and the
      // bars then stand higher than they did.
      for (let i = 0; i < 2; i++) {
        const by = Math.round(card.getBoundingClientRect().top - (barsEnd() + 6));
        if (Math.abs(by) > 2) window.scrollBy(0, by);
      }
      const top = t.getBoundingClientRect().top;
      const freeMiddle = H * 0.43 / 2;
      const h = Math.round(Math.min(160, Math.max(80, 2 * (freeMiddle - top))));
      makeShort(t as HTMLTextAreaElement, h);
      trace(`notes: field touched — card put under the bar (page moved by ${Math.round(window.scrollY - was)}), field at ${Math.round(top)}, made ${h} px tall`);
    }
    if (t && isTyping(t)) {
      const r = t.getBoundingClientRect();
      trace(`keyboard: cursor went into ${t.tagName.toLowerCase()}${t.id ? '#' + t.id : ''} at ${Math.round(r.top)}–${Math.round(r.bottom)}${overlayOf(t) ? ' (in a box)' : ' (on the page)'} · shell keyboard ${_shellKeyboardPx ?? 'not reported'} · window ${window.innerHeight} high, visible ${Math.round(vv.height)}`);
    }
    setTimeout(fit, 50);
  });
  document.addEventListener('focusout', () => { unpinPage(); letTall(); setTimeout(fit, 50); });
  // The first touch after the field went away: a pinned page with nobody
  // typing is let go before the finger moves (see fit).
  const freeIfIdle = () => { if (_pinned && !isTyping(document.activeElement)) unpinPage(); };
  document.addEventListener('touchstart', freeIfIdle, { passive: true, capture: true });
  document.addEventListener('pointerdown', freeIfIdle, { passive: true, capture: true });
  // And a redraw that removes the field without a word: looked at shortly after.
  new MutationObserver(() => { if (_pinned) setTimeout(freeIfIdle, 0); })
    .observe(document.body, { childList: true, subtree: true });
}
