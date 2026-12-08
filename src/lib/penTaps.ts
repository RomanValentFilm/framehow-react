// WHAT BECOMES OF A PENCIL TAP — LOG LINES ONLY (8 December 2026).
//
// Roman on the iPad: "I had to tap with the pencil many times to confirm the
// name… then with the finger the OK" — and, with the log on: "a lot of taps to
// buttons, but nothing happens, except the buttons showed that I tapped on them
// / changed colour". His log at that moment says "iPadOS expects the pencil:
// YES", with a text field in the box.
//
// THIS ONLY WATCHES AND WRITES IT DOWN. IT PRESSES NOTHING.
//
// Twice on 8 Dec the app was made to press the button itself when "no click
// came", and twice that was wrong:
//   · the first version (any element, also touches the system took away) Roman
//     stopped before it was deployed: "that sounds dangerous";
//   · the second, narrowed to his rule (pencil down AND up on the same real
//     button), went to dev as v5.0.373 and BROKE THE MENU: "the menu opens and
//     closes the moment I lift the pen". The Menu button acts on the touch
//     itself and cancels its own click — so "no click came" is true there for a
//     tap that WORKED, and the app pressed it a second time.
// "No click came" does not mean "nothing happened". An app-made press cannot
// know which it is. So none is made. Do not build that a third time.
//
// What the same log showed besides: a pencil tap on ordinary things comes
// through whole — down, up, and its click ("its click came"). So the pencil is
// not held back everywhere; what happens on the buttons of a box with a text
// field is still to be read from these lines.

import { trace } from './syncTrace';

const TAP_MS = 700;        // longer than this is a press, not a tap
const TAP_MOVED_PX = 10;   // further than this is a stroke or a scroll
const WAIT_FOR_CLICK_MS = 400;

type Down = { el: Element; x: number; y: number; at: number; moved: number; id: number; clicked: boolean };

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

/** Wire once at start. Writes nothing on a device with no pencil. */
export function watchPencilTaps(): void {
  if (typeof window === 'undefined' || !('PointerEvent' in window)) return;
  let down: Down | null = null;
  let last: Down | null = null;

  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'pen') { down = null; return; }
    const el = e.target as Element | null;
    if (!el || !el.isConnected || leftAlone(el)) { down = null; return; }
    down = { el, x: e.clientX, y: e.clientY, at: Date.now(), moved: 0, id: e.pointerId, clicked: false };
  }, true);

  document.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id) return;
    down.moved = Math.max(down.moved, Math.hypot(e.clientX - down.x, e.clientY - down.y));
  }, true);

  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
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
    const btn = d.el.closest('button, [role="button"]');
    window.setTimeout(() => {
      if (last === d) last = null;
      trace(`pencil tap on ${what(btn ?? d.el)}: ${how} after ${took} ms, moved ${Math.round(d.moved)} px — ${d.clicked ? 'its click came' : 'no click came (the button may have acted on the touch itself)'}`);
    }, WAIT_FOR_CLICK_MS);
  };
  document.addEventListener('pointerup', (e) => { if (e.pointerType === 'pen') ended(e, 'up'); }, true);
  document.addEventListener('pointercancel', (e) => { if (e.pointerType === 'pen') ended(e, 'taken by the system'); }, true);
}
