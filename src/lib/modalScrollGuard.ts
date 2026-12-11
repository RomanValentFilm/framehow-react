// THE RULE (Roman, 11 Dec): NOTHING SCROLLS BEHIND A LAYER, BOX OR MENU THAT IS
// OPEN ON TOP. Everything INSIDE it scrolls (lists, fields, the picture box); a
// menu longer than the screen scrolls itself. SETUPS is not a layer: the
// storyboard behind it scrolls. A new box, sheet or menu goes into LAYERS below
// (or is named …Modal / …Overlay / …Sheet, which are in it already).
//
// A BOX ON TOP: THE BOX MOVES, NEVER THE PAGE BEHIND IT (16 Nov, Roman, iPad:
// "when I want to move the project list, the page behind it moves instead").
//
// The boxes ask the browser to keep a scroll to themselves (overscroll-behavior
// — 4 Nov). The iPad only honours that for something that can actually scroll:
// a list short enough to fit, or one already at its end, hands the finger on to
// the page behind. So it is said in one place, for every such box: while one is
// open, a finger or a wheel moves what can move INSIDE the box in that
// direction — and if nothing can, nothing moves.

function openBox(): HTMLElement | null {
  // (the one on top: a question may stand over the project list)
  const open = document.querySelectorAll<HTMLElement>('.account-modal:not(.hidden)');
  return open.length ? open[open.length - 1] : null;
}
/** …and the WRITE box (9 Dec, Roman's iPhone: "no scrolling of the page in the
 *  background when the write modal is open"). For the finger only — the page is
 *  not pinned behind it as it is behind the other boxes: a turn of the phone with
 *  WRITE open must still be able to bring the shot back on screen. */
function boxUnderTheFinger(from: EventTarget | null): HTMLElement | null {
  // the layer the finger is ON (11 Dec: before, an open box elsewhere won and a
  // finger on the draw view was let through)
  return layerUnderTheFinger(from)
    ?? openBox()
    ?? document.querySelector<HTMLElement>('.text-modal:not(.hidden)');
}

/** …AND EVERY OTHER LAYER THAT COVERS THE PAGE (11 Dec, Roman's iPhone: in the
 *  draw view a finger moved outside the picture scrolled the 3x2 behind it, and
 *  closing the draw view landed somewhere else). A finger that starts on any of
 *  these layers moves only what can scroll inside that layer — never the page
 *  behind. The layer is found from the touched element itself, so it counts only
 *  while it is on screen. */
const LAYERS = [
  '.fs-overlay',                 // the draw view
  '#maxView',                    // the full view
  '.camera-overlay', '.crop-overlay',
  '.label-modal', '.confirm-modal',
  '.export-chooser', '.export-modal',
  '.strip-tag-overlay', '.setup-pill-hint',
  '.g3-needs-overlay', '.g3-notes-overlay',
  '.notes-tbl-settings-overlay', '.sort-bracket-confirm',
  '.group-sidebar', '.progress-overlay',
  '#pictsLibrary',               // the picture box at the bottom
  // every box, sheet and notice by its name, and the menus (same list as quietMoment's ON_TOP)
  '[id$="Modal"]', '[id$="Overlay"]', '[id$="Sheet"]',
  '#importantNote', '.new-project-overlay',
  '#mainMenu', '#sortDropdown', '#cameraModeMenu', '#cameraRatioMenu', '#cropModeMenu', '#cropRatioMenu',
  // NOT HERE: SETUPS. SETUPS is not a layer — it is the page in setup mode, and
  // the storyboard behind it must scroll (Roman, 11 Dec).
].join(',');
function layerUnderTheFinger(from: EventTarget | null): HTMLElement | null {
  return from instanceof Element
    ? from.closest<HTMLElement>(`.account-modal:not(.hidden),.text-modal:not(.hidden),${LAYERS}`)
    : null;
}

/** Something between the touched element and the box that can still scroll that way. */
function canScrollInside(from: EventTarget | null, box: HTMLElement, dy: number): boolean {
  let el = from instanceof Element ? (from as HTMLElement) : null;
  while (el && box.contains(el)) {
    const room = el.scrollHeight - el.clientHeight;
    if (room > 1) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll') {
        if (dy > 0 && el.scrollTop < room - 1) return true;    // content can still go up
        if (dy < 0 && el.scrollTop > 0) return true;           // content can still go down
      }
    }
    if (el === box) break;
    el = el.parentElement;
  }
  return false;
}

// …AND THE PAGE ITSELF IS HELD (16 Nov, an hour later — Roman, v5.0.286: "why is
// the page moving behind the box? we said we don't want that"). The guard below
// was not enough on his iPad, and I do not know which way the swipe got past
// it. So the page is held the way it is held behind the export boxes, where
// the same fault was cured before (exports.ts, lockPageScroll): while a box is
// open the page is pinned in place and CANNOT scroll, whatever reaches it. It
// is let go, at the same place, when the last box closes.
// …AND WHILE A MENU IS OPEN (11 Dec, Roman's iPhone, 3x2 with SORT BY open: "you
// can still scroll the page behind… when you scroll fast it keeps scrolling and
// when you touch the menu in the same moment it moves the page behind instead").
// A menu does not cover the page, so a finger beside it reached the page, and a
// page set gliding takes the next touch for itself. Now a finger beside an open
// menu moves nothing (so the page can never start gliding), and the menu
// scrolls under the finger. The page is NOT pinned as behind the boxes: picking
// an order draws a new view, and letting a pinned page go would scroll that new
// view to where the old one was.
function openMenu(): HTMLElement | null {
  const sort = document.getElementById('sortDropdown');
  if (sort && sort.style.display !== 'none' && sort.childElementCount > 0) return sort;
  const main = document.getElementById('mainMenu');
  if (main && main.classList.contains('open')) return main;
  return null;
}

let _held = false;
function holdOrLetGo(): void {
  const open = !!openBox();
  if (open === _held) return;
  _held = open;
  void import('./exports').then(({ lockPageScroll, unlockPageScroll }) => {
    if (open) lockPageScroll(); else unlockPageScroll();
    void import('./syncTrace').then(({ trace }) => trace(open ? `box open: the page behind is held at ${Math.round(parseFloat(document.body.dataset.fhLockTop || '0'))} px` : 'box closed: the page is let go'));
  });
}
function watchTheBoxes(): void {
  const boxes = document.querySelectorAll<HTMLElement>('.account-modal');
  if (!boxes.length) { window.setTimeout(watchTheBoxes, 1000); return; }
  const mo = new MutationObserver(holdOrLetGo);
  boxes.forEach((b) => mo.observe(b, { attributes: true, attributeFilter: ['class'] }));
  holdOrLetGo();
}

let _wired = false;
export function wireModalScrollGuard(): void {
  if (_wired) return;
  _wired = true;
  watchTheBoxes();
  let startY = 0;
  let startX = 0;
  let toldThisTouch = false;
  document.addEventListener('touchstart', (e) => {
    startY = e.touches[0]?.clientY ?? 0;
    startX = e.touches[0]?.clientX ?? 0;
    toldThisTouch = false;
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', (e) => {
    // a finger BESIDE an open menu moves nothing
    const menu = openMenu();
    if (menu && e.target instanceof Node && !menu.contains(e.target)
        && !(e.target instanceof Element && e.target.closest('#sortByBtn,#mainMenuBtn'))) {
      if (e.cancelable) e.preventDefault();
      if (!toldThisTouch) {
        toldThisTouch = true;
        void import('./syncTrace').then(({ trace }) => trace(`page behind held: a finger moved beside the open menu (${menu.id}), nothing moved`));
      }
      return;
    }
    const box = boxUnderTheFinger(e.target);
    if (!box || e.touches.length !== 1) return;
    if (!box.contains(e.target as Node)) return;               // something above the box (a notice): its own business
    if (e.target instanceof HTMLInputElement && e.target.type === 'range') return;   // a slider moves itself
    const dy = startY - e.touches[0].clientY;                   // > 0: the finger goes up, the content should too
    const dx = startX - e.touches[0].clientX;
    if (Math.abs(dy) < 2) return;
    if (Math.abs(dx) > Math.abs(dy)) return;                    // sideways: the page behind cannot go sideways
    if (!canScrollInside(e.target, box, dy) && e.cancelable) {
      e.preventDefault();
      if (!toldThisTouch) {
        toldThisTouch = true;
        const name = box.id ? `#${box.id}` : `.${(box.className || '').toString().split(' ')[0]}`;
        void import('./syncTrace').then(({ trace }) => trace(`page behind held: a finger moved on ${name}, the page did not move (at ${Math.round(window.scrollY)} px)`));
      }
    }
  }, { passive: false, capture: true });
  document.addEventListener('wheel', (e) => {
    const menu = openMenu();
    if (menu && e.target instanceof Node && !menu.contains(e.target)) { if (e.cancelable) e.preventDefault(); return; }
    const box = boxUnderTheFinger(e.target);
    if (!box || !box.contains(e.target as Node) || e.ctrlKey) return;
    if (!canScrollInside(e.target, box, e.deltaY) && e.cancelable) e.preventDefault();
  }, { passive: false, capture: true });
}
