// ONLY THE CARDS NEAR THE SCREEN SCROLL INSIDE THEMSELVES (13 Dec).
//
// Roman's iPad, 135 shots, three or four columns with NEEDS: a tap on a strip,
// NEEDS, NOTES or SETUPS took one to three seconds; the iPhone (two columns)
// and the Mac did not. MEASURED (whereTheTimeGoes, his log 21:32): after the
// app's own work (0.3 s) the page is FREE — its timers run on — and still the
// device does not show the next picture for 1 to 2.4 seconds. So the wait is
// not in the page at all; it is the iPad putting the page together. It comes
// only with NEEDS on, and grows as the columns get narrower (2 columns 0.2 s,
// 3 columns 1 s, 4 columns 2–2.9 s); four picture strips WITHOUT needs: 0.4 s.
//
// WHAT NEEDS HAS THAT PICTURES HAVE NOT: every needs card holds four kinds of
// boxes that scroll inside themselves (the tabs, the body, the tables sideways,
// each table's rows). On an iPad every such box that does not fit becomes a
// scrolling layer of its own, made by the system — and in a narrow column none
// of them fit: 135 cards × up to ten boxes, made anew at every redraw.
//
// So a card far from the screen is held still (its boxes do not scroll — nobody
// can touch them there), and the cards within one screen above and below are
// let scroll as always. A card held still keeps where it was scrolled to.
// Touch devices only: on a computer nothing changes.
//
// IF THIS IS NOT THE CAUSE, the same log line says so at the next tap ("then
// until the screen shows it"), and this file goes again.

import { isTouch } from '../store/state';
import { trace } from './syncTrace';

let _io: IntersectionObserver | null = null;

export function watchSideScrollers(): void {
  if (typeof IntersectionObserver === 'undefined') return;   // then every card scrolls, as before
  const root = document.documentElement;
  if (!root.classList.contains('fh-few-scrollers') && (isTouch || navigator.maxTouchPoints > 1)) {
    root.classList.add('fh-few-scrollers');
  }
  _io?.disconnect();
  const cards = document.querySelectorAll('#needsScroll .needs-card, #notesScroll .notes-card');
  if (!cards.length) { _io = null; return; }
  let said = false;
  _io = new IntersectionObserver((entries) => {
    for (const e of entries) (e.target as HTMLElement).classList.toggle('fh-near', e.isIntersecting);
    if (!said) {
      said = true;
      const near = document.querySelectorAll('#needsScroll .needs-card.fh-near, #notesScroll .notes-card.fh-near').length;
      trace(`  needs / notes: ${near} of ${cards.length} card(s) near the screen scroll inside themselves; the others are held still${root.classList.contains('fh-few-scrollers') ? '' : ' — not on this device (no touch): all scroll'}`);
    }
  }, { rootMargin: '100% 0px 100% 0px' });
  cards.forEach((c) => _io!.observe(c));
}
