// A PENCIL TAP ON A REAL BUTTON PRESSES IT (8 December 2026).
//
// Roman on the iPad: "I had to tap with the pencil many times to confirm the
// name… then with the finger the OK" — and, with the log on: "a lot of taps to
// buttons, but nothing happens, except the buttons showed that I tapped on them
// / changed colour". His log at that moment says "iPadOS expects the pencil:
// YES", with a text field in the box.
//
// THE RULE, IN ROMAN'S WORDS (8 Dec): "it has to be only, when a pencil actually
// clicks a real button". A first version pressed anything the pencil had
// touched, also when the system had taken the touch away — he stopped it before
// it was deployed: "that sounds dangerous… I don't think this is smart".
//
// So the app presses a button itself ONLY when ALL of this is true:
//   1. it is a PENCIL (never a finger, never a mouse);
//   2. the pencil went DOWN on a real button and came UP on the same button —
//      a touch the system took away ("cancelled") never counts;
//   3. it was a tap: under 0.7 s, moved less than 10 px;
//   4. the button is a real one (<button>, or marked as a button) and not switched off;
//   5. and no click came by itself in the 0.15 s after (a click that comes, comes at once;
//      a tap that works is not slowed by anything here).
// Then that one button is pressed once. A click of the system's that still
// arrives afterwards is dropped, so nothing happens twice.
// Everything else — pencil on a card, a picture, a text field, a drawing — is
// only written to the log, with whether its click came.

import { trace } from './syncTrace';

const TAP_MS = 700;        // longer than this is a press, not a tap
const TAP_MOVED_PX = 10;   // further than this is a stroke or a scroll
const WAIT_FOR_CLICK_MS = 150;   // Roman, 8 Dec: "you don't want to wait 1 sec for a click" — a click that comes, comes within a few ms of the lift
const DROP_LATE_CLICK_MS = 1500;

/** The real button this is, or is inside of — and only if it can be pressed. */
function realButton(el: Element | null): HTMLElement | null {
  const b = el?.closest('button, [role="button"], input[type="button"], input[type="submit"]') as HTMLElement | null;
  if (!b || !b.isConnected) return null;
  if ((b as HTMLButtonElement).disabled || b.classList.contains('disabled') || b.getAttribute('aria-disabled') === 'true') return null;
  return b;
}

type Down = { el: Element; btn: HTMLElement | null; x: number; y: number; at: number; moved: number; id: number; clicked: boolean };

function what(el: Element): string {
  const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
  const txt = (el.textContent || '').trim().slice(0, 16);
  return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls}${txt ? ` "${txt}"` : ''}`;
}

/** Not watched: a pencil there draws, writes or places the cursor. */
function leftAlone(el: Element): boolean {
  if (el.closest('canvas, .scribble-page-canvas, #maxView')) return true;
  const field = el.closest('input, textarea, select, [contenteditable="true"]');
  if (!field) return false;
  if (field.tagName !== 'INPUT') return true;
  return !['checkbox', 'radio', 'button', 'submit'].includes((field as HTMLInputElement).type);
}

/** Wire once at start. Does nothing on a device with no pencil. */
export function watchPencilTaps(): void {
  if (typeof window === 'undefined' || !('PointerEvent' in window)) return;
  let down: Down | null = null;

  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'pen') { down = null; return; }
    const el = e.target as Element | null;
    if (!el || !el.isConnected || leftAlone(el)) { down = null; return; }
    down = { el, btn: realButton(el), x: e.clientX, y: e.clientY, at: Date.now(), moved: 0, id: e.pointerId, clicked: false };
  }, true);

  document.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id) return;
    down.moved = Math.max(down.moved, Math.hypot(e.clientX - down.x, e.clientY - down.y));
  }, true);

  // Each tap keeps its own note of whether its click came.
  let last: Down | null = null;
  let pressed: { btn: HTMLElement; at: number } | null = null;
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    // The system's own click, arriving after the app has pressed that button: dropped.
    if (pressed && Date.now() - pressed.at < DROP_LATE_CLICK_MS && pressed.btn.contains(e.target as Node)) {
      e.stopPropagation(); e.preventDefault();
      trace(`pencil tap: the system's own click came late, after the app's press — dropped (${what(pressed.btn)})`);
      pressed = null;
      return;
    }
    if (down) down.clicked = true;
    if (last) last.clicked = true;
  }, true);

  const ended = (e: PointerEvent, how: 'up' | 'taken by the system'): void => {
    const d = down;
    if (!d || e.pointerId !== d.id) return;
    down = null;
    last = d;
    const took = Date.now() - d.at;
    if (how === 'up') d.moved = Math.max(d.moved, Math.hypot(e.clientX - d.x, e.clientY - d.y));
    if (took > TAP_MS || d.moved > TAP_MOVED_PX) return;        // not a tap: nothing to say
    // Came up on the same real button it went down on? (rule 2 and 4)
    const upOn = how === 'up' ? realButton(document.elementFromPoint(e.clientX, e.clientY)) : null;
    const sameButton = !!d.btn && upOn === d.btn;
    window.setTimeout(() => {
      if (last === d) last = null;
      const said = `pencil tap on ${what(d.btn ?? d.el)}: ${how} after ${took} ms, moved ${Math.round(d.moved)} px`;
      if (d.clicked) { trace(`${said} — its click came`); return; }
      const btn = sameButton ? realButton(d.btn) : null;          // still there, still pressable
      if (!btn) { trace(`${said} — NO CLICK CAME (${!d.btn ? 'not a real button' : how !== 'up' ? 'the system took the touch' : 'it did not come up on the same button, or the button is gone'}: nothing is done)`); return; }
      trace(`${said} — NO CLICK CAME: down and up on this real button, so the app presses it once`);
      pressed = { btn, at: Date.now() };
      btn.click();
    }, WAIT_FOR_CLICK_MS);
  };
  document.addEventListener('pointerup', (e) => { if (e.pointerType === 'pen') ended(e, 'up'); }, true);
  document.addEventListener('pointercancel', (e) => { if (e.pointerType === 'pen') ended(e, 'taken by the system'); }, true);
}
