// Sort Order — custom frame orderings for production scheduling.
// Imperative DOM pattern matching setups.ts.

import { state, useStore, bumpRenderTick, SETUP_COLORS } from '../store/state';
import type { SortOrder, SortBreak, Frame, NeedTable, BracketNodeData } from '../store/state';
import { uniqueId } from './ids';
import { trace } from './syncTrace';
// The sheet itself lives apart, so it can be put on the bench (#411).
import {
  serializeBracket, deserializeBracket, flattenBracketOrder, fixInputIds,
  syncBracketWithVisibleFrames, framesMatching, rematchToNeeds, boxOfEachFrame,
  placeChangedFrames, decideResort, shotsOutsideTheirBox, boxOrderOfSheet,
  withoutShotsThatAreGone, orderFromSheet, iconStates, boxNamesOfSheet, breaksAfterInsert,
  inCardOrder, tooEarlyToJudge,
} from './bracket';
import type { BracketNode } from './bracket';
import { stampChangedSettings } from './projectSettings';
import { getCurrentProject, markSomethingToSend, isPullIncomplete } from './currentProject';

// ─── Sort Bracket Types ──────────────────────────────────────────────


/** Category option for the dropdown. */
interface CategoryOption {
  id: string;          // 'setup' | needTable.id
  name: string;        // 'SETUP' | table.name
  type: 'setup' | 'need';
}

/** Item option within a category. */
interface ItemOption {
  id: string;
  name: string;
  count: number;
  matchedIds: number[];
}

/** Full bracket state. */
interface BracketState {
  root: BracketNode;
}



/**
 * THE ORDER FOLLOWS THE NEEDS (#411).
 *
 * A shooting order is built from a sorting sheet: a list of steps, each one
 * saying "first by SHOOT DAY, then by LOCATION". Each step remembers which
 * frames answered yes AT THE TIME it was made. So the moment somebody changes
 * a frame's needs, the order is quietly out of date — it is sorted by an answer
 * nobody would give today.
 *
 * These three do the whole job:
 *   framesMatching   — which frames answer yes to one step, TODAY
 *   rematchToNeeds   — ask every step again, from the top down
 *   keepHandMoves    — put the frames somebody moved by hand back where they
 *                      were put
 *
 * The principle, if this is ever reopened: an automatically re-sorted
 * arrangement is not data, it is a RESULT. Never fight over a result —
 * recompute it. The only thing in an order that is truly data is the hand
 * rearranging, because nothing else can recreate it.
 */





/**
 * THE FRAMES WAITING TO BE LOOKED AT (#411).
 *
 * A re-sorted frame is marked until somebody has seen where it landed and
 * pressed DONE. That mark is "this device has not looked at this yet" — a fact
 * about the device, not about the order — so it is kept HERE and never sent.
 * Putting it on the order would push a change every time a card was confirmed,
 * on the one thing in the app with a keep-both question behind it.
 *
 * Kept on the device, so you can leave the order green, come back tomorrow and
 * still see exactly what moved.
 */
function marksKey(orderId: string): string {
  return `fh_resorted_${getCurrentProject().projectId ?? 'local'}_${orderId}`;
}

export function framesWaitingToBeSeen(orderId: string): Set<number> {
  try {
    const raw = localStorage.getItem(marksKey(orderId));
    return new Set<number>(raw ? JSON.parse(raw) : []);
  } catch { return new Set(); }
}

function rememberWaiting(orderId: string, ids: Set<number>): void {
  try {
    if (ids.size === 0) localStorage.removeItem(marksKey(orderId));
    else localStorage.setItem(marksKey(orderId), JSON.stringify([...ids]));
  } catch { /* private mode — the marks just do not survive */ }
}

/** EDIT ORDER: the rules are being built again, so nothing is waiting. */
function forgetAllWaiting(orderId: string): void {
  try { localStorage.removeItem(marksKey(orderId)); } catch { /* ignore */ }
}

/** DONE on one card: it has been seen. */
function stopWaiting(orderId: string, fid: number): void {
  const ids = framesWaitingToBeSeen(orderId);
  const was = ids.has(fid);
  ids.delete(fid);
  rememberWaiting(orderId, ids);
  // SAY IT (#422). Roman: "so I did not press DONE on 5?" — and there was no
  // way to tell from the log whether he had pressed it and it failed, or never
  // pressed it. Now the green being cleared leaves a mark of its own.
  trace(`DONE on ${state().frames.find((f) => f.id === fid)?.label || fid}`
    + `${was ? '' : ' (was not green)'} · ${ids.size} still waiting`);
}

/** The note is shown once per device unless it is turned off for good. */
const NOTE_OFF_KEY = 'fh_resort_note_off';

function noteIsOff(): boolean {
  try { return localStorage.getItem(NOTE_OFF_KEY) === '1'; } catch { return false; }
}

/**
 * "This order was changed to match the needs — the moved shots are green."
 *
 * Built from the same pieces as every other modal in the app — account-modal,
 * account-card, account-hint, btn btn-accent — so it looks like one. The first
 * version borrowed the bracket's own confirm styling, which is a full black
 * sheet drawn over everything, and Roman saw a shooting order with no shots in
 * it. It is also shown AFTER the order is drawn, so the green cards are behind
 * it when it is dismissed.
 */
function showResortedNote(count: number): void {
  if (count <= 0 || noteIsOff()) return;
  if (document.querySelector('.sort-resort-note-modal')) return;

  const modal = document.createElement('div');
  modal.className = 'account-modal sort-resort-note-modal';
  modal.innerHTML = `
    <div class="account-card">
      <h2>Shooting order updated</h2>
      <p class="account-hint">
        This order was modified to match new criteria in NEEDS.
        Please check the ${count === 1 ? 'shot' : `${count} shots`} marked in green,
        and press DONE on each one.
      </p>
      <label class="sort-resort-note-off">
        <input type="checkbox" class="sort-resort-note-off-box" />
        <span>Don't show this again</span>
      </label>
      <div class="account-btns">
        <button class="btn btn-accent" type="button">OK</button>
      </div>
    </div>`;
  document.body.appendChild(modal);

  const close = (): void => {
    const off = (modal.querySelector('.sort-resort-note-off-box') as HTMLInputElement)?.checked;
    if (off) { try { localStorage.setItem(NOTE_OFF_KEY, '1'); } catch { /* ignore */ } }
    modal.remove();
  };
  modal.querySelector('.btn')!.addEventListener('click', (e) => { e.stopPropagation(); close(); });
  // Tapping the dark surround closes it too, as the other modals do.
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
}

/**
 * Opening an order: if the needs no longer agree with it, re-sort it and say so.
 *
 * Says HOW MANY frames it moved. Zero means the needs and the order agree, and
 * nothing at all happens — no marks, no note, no push. Nothing here runs while somebody is inside an order — see
 * openSortEditView, which is the one door in.
 */
/**
 * NO SHOT TWICE (#413).
 *
 * An order's list is a list of shots, and the same shot cannot be two places in
 * it. A build of #411 saved a sorting sheet that contradicted itself, and the
 * list it produced held some frames two and three times: Roman's log read
 * `showing 20 of 13`, and the screen drew the same card again and again.
 *
 * The fault is fixed, but the damage is saved on the server and comes back on
 * every device. So opening an order tidies it: duplicates are dropped, the first
 * of each is kept, and nothing else is touched. Frames the list mentions that
 * this device has not got are LEFT ALONE — they may simply not have arrived yet,
 * and dropping them is how an order loses shots for good.
 */
function noShotTwice(orderId: string): boolean {
  const s = state();
  const order = s.sortOrders.find((o) => o.id === orderId);
  if (!order) return false;
  const seen = new Set<number>();
  const clean = order.frameOrder.filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
  if (clean.length === order.frameOrder.length) return false;

  trace(`order "${order.name}": tidied ${order.frameOrder.length - clean.length}`
    + ` repeated shot(s) — ${order.frameOrder.length} → ${clean.length}`);
  useStore.setState({
    sortOrders: s.sortOrders.map((o) => (o.id === orderId ? { ...o, frameOrder: clean } : o)),
  });
  stampChangedSettings(getCurrentProject().projectId);
  markSomethingToSend();
  void flushSyncNow();
  return true;
}

/**
 * THE GHOSTS GO, BUT ONLY WHEN THE PROJECT IS ALL HERE (#442).
 *
 * A shot deleted while another device held the order — or deleted here before a
 * fix that has since landed — can stay in the order's list after it has left the
 * project. The order is then frozen: see withoutShotsThatAreGone.
 *
 * The one thing that makes this safe rather than dangerous is the test for
 * "gone": the shot is not in state().frames AT ALL. A shot that is merely hidden
 * or in another group is still there and is never touched; a shot that has not
 * downloaded yet is caught by isPullIncomplete, and by refusing to do anything
 * to a project with no frames in it.
 */
function noShotThatIsGone(orderId: string): void {
  if (isPullIncomplete()) return;          // still arriving — a gap proves nothing
  const s = state();
  if (s.frames.length === 0) return;       // nothing here to judge against
  const order = s.sortOrders.find((o) => o.id === orderId);
  if (!order) return;

  const tidy = withoutShotsThatAreGone(order.frameOrder, s.frames.map((f) => f.id), order.breaks ?? []);
  if (tidy.gone.length === 0) return;

  trace(`order "${order.name}": dropped ${tidy.gone.length} shot(s) no longer in the project`
    + ` — ${tidy.gone.join(', ')} · list ${order.frameOrder.length} → ${tidy.frameOrder.length}`);
  useStore.setState({
    sortOrders: s.sortOrders.map((o) => (o.id === orderId
      ? { ...o, frameOrder: tidy.frameOrder, breaks: tidy.breaks } : o)),
  });
  stampChangedSettings(getCurrentProject().projectId);
  markSomethingToSend();
  void flushSyncNow();
}

export function resortToNeedsOnOpen(orderId: string): number {
  noShotTwice(orderId);
  noShotThatIsGone(orderId);
  const s = state();
  const order = s.sortOrders.find((o) => o.id === orderId);
  if (!order) return 0;

  const said = decideResort(order, getVisibleFrames().map((f) => f.id));
  if (!said.frameOrder) {
    // SAY WHY NOTHING HAPPENED (#411). Several reasons all looked the same from
    // outside — silence. Roman changed a need, opened the order and was asked
    // nothing, and no line said which reason it was.
    trace(`resort ${orderId}: ${said.why}`);
    // GREEN MEANS "ITS NEEDS CHANGED", NOT "IT MOVED" (#417).
    //
    // Roman changed one shot from DAY 2 to DAY 1 in a three-shot order. DAY 1
    // was already first, so nothing moved and nothing went green — correct by
    // the old rule and useless to him. What he wants to see is which shots the
    // change touched, so he can check them. That is the same set either way.
    if (said.moved && said.moved.size > 0 && !isStoryFlow(orderId)) {
      const waiting = framesWaitingToBeSeen(orderId);
      for (const fid of said.moved) waiting.add(fid);
      rememberWaiting(orderId, waiting);
      showResortedNote(said.moved.size);
    }
    // Nothing moved, but the boxes may still have learned who they now hold.
    // Write that down quietly, or the same shots are reported as freshly
    // changed on every single open.
    if (said.sheet) {
      useStore.setState({
        sortOrders: s.sortOrders.map((o) => (o.id === orderId ? { ...o, bracketTree: said.sheet! } : o)),
      });
      stampChangedSettings(getCurrentProject().projectId);
      markSomethingToSend();
      void flushSyncNow();
    }
    return 0;
  }

  // The snapshot is "what the boxes produce", NOT "what the order is". Writing
  // the new order into it would tell the app the boxes produced the hand moves
  // too, and "You modified the order manually" would stop showing.
  //
  // The SHEET IS NOT WRITTEN BACK: working out today's answer prunes it to
  // whatever is on screen, which is right for the answer and quite wrong to
  // keep — that is what made an order come back short.
  useStore.setState({
    sortOrders: s.sortOrders.map((o) => (o.id === orderId
      ? { ...o, frameOrder: said.frameOrder!, sortedSnapshot: [...said.fresh!], bracketTree: said.sheet!,
          ...(said.breaks ? { breaks: said.breaks } : {}) }
      : o)),
  });

  // Marked until somebody has looked at each one. Frames still waiting from an
  // earlier change stay waiting — a second change adds to the green, it does
  // not wipe it.
  const waiting = framesWaitingToBeSeen(orderId);
  for (const fid of said.moved!) waiting.add(fid);
  rememberWaiting(orderId, waiting);

  // SAY WHICH ONES, NOT JUST HOW MANY (#421). Roman: "why was 9 and 10 green?"
  // — and the line said only "4 frame(s)", so neither of us could answer it.
  const named = [...said.moved!]
    .map((fid) => state().frames.find((f) => f.id === fid)?.label || String(fid))
    .join(', ');
  trace(`order "${order.name}": ${said.moved!.size} frame(s) moved to match NEEDS`
    + ` — ${named} · list ${order.frameOrder.length} → ${said.frameOrder.length}`
    + (said.why ? ` · ${said.why}` : ''));
  stampChangedSettings(getCurrentProject().projectId);
  markSomethingToSend();
  void flushSyncNow();
  return said.moved!.size;
}

/**
 * NOTHING ASKS "WHICH SHOTS DID YOU MOVE BY HAND?" ANY MORE (#457).
 *
 * That question could never be answered honestly — the app never recorded a
 * drag, and moving one shot shifts the number of every shot behind it. Four
 * things used to ask it, all from the rule Roman replaced:
 *
 *   · whole branches of the sheet dimmed
 *   · "You're about to overwrite your manual sorting", whose Yes re-sorted
 *     shots back BY THEIR OLD POSITION NUMBERS
 *   · "This change will redistribute manually ordered frames. Continue?"
 *   · the red banner "You modified the order manually"
 *
 * All four are gone, with getAffectedNodes and the pendingConfirm flag they
 * ran on. The app judges by BOXES now: a shot moves only when its box changed,
 * hand work survives by being left alone, and red says "this shot is not where
 * the boxes put it".
 *
 * `sortedSnapshot` IS STILL WRITTEN, here, and must stay. It is "what the boxes
 * produced the last time this order was sorted" — decideResort is gated on it,
 * and it is what tells red it may appear at all. Only the four readings above
 * went.
 */
/** Save bracket tree + snapshot into the SortOrder in the store. */
/**
 * NEVER WRITE THE SHEET DOWN OUT OF DATE (#434).
 *
 * The sheet on screen remembers which shots matched each box AT THE MOMENT THE
 * BOX WAS PICKED. Change a need afterwards and those matches are stale — and
 * SORT NOW saved them exactly as they were.
 *
 * The sheet is the app's only memory of "which shot was in which box last
 * time". Saving it out of date means the very next open compares today's needs
 * against a sheet that was already wrong and marks everything that disagrees.
 * That is a wall of green immediately AFTER a re-sort, surviving a reload —
 * which is exactly what Roman had, and why pressing SORT NOW never cured it.
 *
 * So the matches are brought up to date on the way in. The boxes, their order
 * and the shots entering them are untouched; only who each box holds today.
 */
function persistBracketToOrder(orderId: string, bracketState: BracketState, sortedSnapshot: number[] | undefined): void {
  const s = state();

  // NOT WHILE THE PROJECT IS STILL ARRIVING (#462).
  //
  // Working out the sheet's answer prunes it to whatever is on screen. That is
  // right for the answer and quite wrong to keep — an order opened halfway
  // through a load would have its sheet saved with the missing shots cut out of
  // it, and that is how an order came back short.
  //
  // decideResort has always refused to JUDGE in this state. The saving side
  // never refused, and saving is the half that leaves damage behind. Same
  // question, same words, one place: tooEarlyToJudge.
  const order0 = s.sortOrders.find((o) => o.id === orderId);
  if (order0 && tooEarlyToJudge(order0.frameOrder, getVisibleFrames().map((f) => f.id),
                               s.frames.length)) {
    trace(`order "${order0.name}": not saving the sheet —`
      + ` only ${s.frames.length} of ${order0.frameOrder.length} shots here yet`);
    return;
  }

  const fresh = deserializeBracket(serializeBracket(bracketState.root));
  rematchToNeeds(fresh);
  const orders = s.sortOrders.map((o) => {
    if (o.id !== orderId) return o;
    return {
      ...o,
      bracketTree: serializeBracket(fresh),
      sortedSnapshot: sortedSnapshot ? [...sortedSnapshot] : undefined,
    };
  });
  useStore.setState({ sortOrders: orders });
}

/** Sync the sort-edit header's sticky top to sit right below the last visible bar.
 *  Same pattern as syncDetailTop / syncDetailTopIPad in view.ts. */
function syncSortHeaderTop(): void {
  const header = document.querySelector('.sort-edit-header') as HTMLElement | null;
  if (!header) return;
  const detailBar = document.getElementById('detailBar');
  const viewBar = document.querySelector('.view-bar') as HTMLElement | null;
  // Find the last visible bar — detail-bar if visible, otherwise view-bar
  let anchor: HTMLElement | null = null;
  if (detailBar && getComputedStyle(detailBar).display !== 'none') {
    anchor = detailBar;
  } else if (viewBar && getComputedStyle(viewBar).display !== 'none') {
    anchor = viewBar;
  }
  if (anchor) {
    const anchorTop = parseFloat(getComputedStyle(anchor).top) || 0;
    header.style.top = (anchorTop + anchor.offsetHeight - 1) + 'px';
    // On touch devices with fixed bars, adjust sort-edit-view padding to clear them
    if (getComputedStyle(anchor).position === 'fixed') {
      const editView = document.getElementById('sortEditView');
      if (editView) editView.style.paddingTop = (anchorTop + anchor.offsetHeight) + 'px';
    }
  }
}

// ─── Sort Bracket Logic ──────────────────────────────────────────────

/** Collect category IDs used along the path from root to this node (ancestors). */
/** Find exclusions for a target node's dropdown.
 *  - Right →: direct parent's item is grayed (available again after one column)
 *  - Down ↓: all items picked above in the same column are grayed
 *  - SHOOT DAY special: once used and we've gone right, entire category hidden for rest of branch
 *    (but in the first column, other SHOOT DAY items remain available)
 *  - Grayed items still show in dropdown but are not clickable */
function collectAncestorExclusions(root: BracketNode, target: BracketNode): { excludeCats: string[]; grayItems: string[] } {
  const excludeCats: string[] = [];
  const grayItems: string[] = [];

  // Build path from root to target
  const path: BracketNode[] = [];
  const walkPath = (n: BracketNode): boolean => {
    path.push(n);
    if (n === target) return true;
    if (n.right && walkPath(n.right)) return true;
    if (n.down && walkPath(n.down)) return true;
    path.pop();
    return false;
  };
  walkPath(root);

  // Find direct parent and how we got here
  let parent = null as BracketNode | null;
  let viaRight = false;
  const findParent = (n: BracketNode): boolean => {
    if (n.right === target) { parent = n; viaRight = true; return true; }
    if (n.down === target) { parent = n; viaRight = false; return true; }
    if (n.right && findParent(n.right)) return true;
    if (n.down && findParent(n.down)) return true;
    return false;
  };
  findParent(root);

  // SHOOT DAY: if any ancestor in the path used it AND we've crossed a right link,
  // gray out ALL shoot day items (visible but not clickable).
  let crossedRight = false;
  let shootDayUsed = false;
  for (let i = 0; i < path.length - 1; i++) {
    if (path[i].right === path[i + 1]) crossedRight = true;
    if (path[i].categoryId === 'tbl_shootday' && path[i].itemId) shootDayUsed = true;
  }
  if (crossedRight && shootDayUsed) {
    // Find all shoot day item IDs and gray them all
    const defs = state().needDefinitions;
    for (const tab of defs.tabs) {
      const tbl = tab.tables.find(t => t.id === 'tbl_shootday');
      if (tbl) { for (const item of tbl.items) grayItems.push(item.id); break; }
    }
  }

  const p = parent;
  if (p && p.itemId) {
    if (viaRight) {
      // Right branch: gray out only the direct parent's item
      grayItems.push(p.itemId);
    } else {
      // Down branch: gray out all items picked above in the same column
      for (let i = 0; i < path.length - 1; i++) {
        if (path[i].down === path[i + 1] && path[i].itemId) {
          grayItems.push(path[i].itemId!);
        }
      }
    }
  }

  return { excludeCats, grayItems };
}

/** Get available categories from NEEDS + SETUPs for a set of frames. */
function getAvailableCategories(frameIds: number[], excludeIds: string[] = []): CategoryOption[] {
  const s = state();
  const cats: CategoryOption[] = [];

  const defs = s.needDefinitions;

  // THE ORDER OF THE BOX (Roman, 12 Oct): KEEP ORDER (drawn by the caller),
  // then SETUPS, then every NEEDS category in tab order. SETUP used to sit
  // between the first tab's tables and the rest.
  if (!excludeIds.includes('setup')) {
    cats.push({ id: 'setup', name: 'SETUP', type: 'setup' });
  }

  for (const tab of defs.tabs) {
    for (const table of tab.tables) {
      if (excludeIds.includes(table.id)) continue;
      cats.push({ id: table.id, name: table.name, type: 'need' });
    }
  }
  return cats;
}

/**
 * IS THIS VIEW A STORY FLOW — THE PROJECT'S OR A GROUP'S? (#491)
 *
 * There are two spellings: `__storyflow__` is the project's, `__storyflow__:12`
 * is the one inside group 12 (#383). Eight places asked `=== '__storyflow__'`
 * and so knew only the first, which meant a GROUP's story flow fell through
 * into the shooting-order branch every time: it looked up a shooting order with
 * that id, found none, and then either did nothing at all (pressing ADD BREAK
 * in a group's story flow silently added nothing) or read the wrong list of
 * breaks. Roman: "i've added breaks in story flow and they show in shooting
 * order... they should be separate."
 *
 * One question, asked the same way everywhere. NEVER FIX ONE OF TWO.
 */
/**
 * WHICH STORY FLOW IS THIS — the project's, or a group's? (#493)
 *
 * `null` for the project's own, a group id for a group's. Only ask this when
 * isStoryFlow() has already said yes.
 */
function storyFlowGroup(orderId: string): number | null {
  if (orderId === '__storyflow__') return null;
  const bit = orderId.slice('__storyflow__:'.length);
  const n = Number(bit);
  return Number.isFinite(n) ? n : null;
}

/** Does this break belong to the story flow the user is looking at right now?
 *  Used wherever positions shift, so a shot added in the barn cannot move the
 *  exteriors' lunch break (#493). */
function inTheOpenFlow(b: SortBreak): boolean {
  return (b.groupId ?? null) === (state().activeGroupId ?? null);
}

/** The breaks THIS view owns — a shooting order's own, or the story flow's for
 *  this group alone. A break with no group on it belongs to the project (#493). */
function breaksForView(orderId: string, order: { breaks: SortBreak[] } | null): SortBreak[] {
  // (in the order they stand on the page: breaks before the same shot by their
  // own place among each other — breakOrder.ts, 10 Dec)
  if (order) return inOrder(order.breaks);
  const want = storyFlowGroup(orderId);
  return inOrder((state().storyFlowBreaks || []).filter((b) => (b.groupId ?? null) === want));
}

function isStoryFlow(orderId: string): boolean {
  // Written out in full, deliberately. The first version of this was produced by
  // a search-and-replace that rewrote its own body into a call to itself — so
  // every shooting order and every story flow crashed the moment it opened, and
  // it went out in a deploy. A helper whose whole job is to answer one question
  // must not be edited by the same tool that edits its callers.
  return orderId === '__storyflow__' || orderId.indexOf('__storyflow__:') === 0;
}

/** Get items within a category with frame counts. */
function getItemsForCategory(categoryId: string, frameIds: number[]): ItemOption[] {
  const s = state();

  if (categoryId === 'setup') {
    // EVERY SETUP YOU HAVE MADE IS OFFERED, NOT ONLY THE ONES ALREADY ON A CARD
    // (#490).
    //
    // This list used to be built by walking the FRAMES and reading each one's
    // setup — so a setup that existed but had not been put on a card yet was
    // not in the list at all. Make three setups, put the third on some cards,
    // and EDIT ORDER offers only the third. Roman: "i think i see only the last
    // one created."
    //
    // The needs list right below does the opposite and is the model: it shows
    // every item in the table, and the ones nothing matches come out with a
    // count of nothing and are drawn greyed. A setup with no cards yet belongs
    // in the list the same way — you cannot sort by it, but you can see it is
    // there, which is the difference between "not yet used" and "gone".
    const setupCounts = new Map<string, { name: string; ids: number[] }>(
      s.setups.map((su) => [su.id, { name: su.name, ids: [] as number[] }]),
    );
    for (const fid of frameIds) {
      const f = s.frames.find((fr) => fr.id === fid);
      if (!f || !f.setupId) continue;
      const setup = s.setups.find((su) => su.id === f.setupId);
      if (!setup) continue;
      const entry = setupCounts.get(setup.id);
      if (!entry) continue;          // a setup the palette no longer holds
      entry.ids.push(fid);
    }
    return Array.from(setupCounts.entries()).map(([id, { name, ids }]) => ({
      id, name, count: ids.length, matchedIds: ids,
    })).sort((a, b) => b.count - a.count);
  }

  const defs = s.needDefinitions;
  let table: NeedTable | undefined;
  for (const tab of defs.tabs) { table = tab.tables.find((t) => t.id === categoryId); if (table) break; }
  if (!table) return [];

  // EVERY ITEM IN THE CATEGORY IS OFFERED (#491).
  //
  // There used to be a rule here: an item nobody had ever ticked on any shot
  // was left out of the list entirely. So a day added today — DAY 4 — could not
  // be chosen until some shot already had it, which is backwards: you add the
  // day BECAUSE you are about to sort by it. Roman: "day 4, or any needs
  // category added should be able to select in any box."
  //
  // The count is still the shots in THIS branch, so an item nothing matches
  // comes out at nothing and is drawn greyed — there, visible, not yet usable.
  // Same shape as the setups list above.

  // Then: count only from the current branch's frameIds
  const items: ItemOption[] = [];
  for (const item of table.items) {
    const matchedIds: number[] = [];
    for (const fid of frameIds) {
      const fn = s.frameNeeds[fid];
      if (!fn) continue;
      if (table.type === 'counter') {
        if ((fn.counters?.[item.id] || 0) > 0) matchedIds.push(fid);
      } else {
        if (fn.toggles?.[item.id]) matchedIds.push(fid);
      }
    }
    items.push({ id: item.id, name: item.name, count: matchedIds.length, matchedIds });
  }
  return items.sort((a, b) => b.count - a.count);
}

/** Get short frame label. */
/**
 * AN ICON NAMES ONE SHOT, AND ONLY ONE (#453).
 *
 * This used to cut every label down to its leading number — `6#1` became `6`,
 * `5C OPTIONAL` became `5`. So two different shots drew the SAME icon, and the
 * sheet looked like it was holding duplicates when it was only unable to tell
 * them apart. Roman spent two days chasing that. Roman: "full label on the
 * icons — always unique."
 */
function getFrameLabel(fid: number): string {
  const f = state().frames.find((fr) => fr.id === fid);
  return f ? (f.label || String(fid)) : String(fid);
}

/** Create an empty bracket node for a set of frames. */
function createEmptyNode(inputIds: number[]): BracketNode {
  return {
    inputIds, categoryId: null, categoryName: null,
    itemId: null, itemName: null, matchedIds: [],
    right: null, down: null, expanded: false,
  };
}

/** Find a node in the tree by traversal. */
function findInTree(root: BracketNode, target: BracketNode, via: 'down' | 'right' | 'any'): { node: BracketNode; link: 'right' | 'down' } | null {
  const walk = (n: BracketNode): { node: BracketNode; link: 'right' | 'down' } | null => {
    if ((via === 'down' || via === 'any') && n.down === target) return { node: n, link: 'down' };
    if ((via === 'right' || via === 'any') && n.right === target) return { node: n, link: 'right' };
    if (n.right) { const r = walk(n.right); if (r) return r; }
    if (n.down) { const r = walk(n.down); if (r) return r; }
    return null;
  };
  return walk(root);
}


/** Swap a node up — exchange it with its parent sibling in the same column.
 *  Groupings (matchedIds) stay the same, only schedule order changes.
 *  inputIds are fixed so dropdowns/re-selection work correctly. */
function swapUpInTree(bracketState: BracketState, target: BracketNode): void {
  const root = bracketState.root;
  const parentInfo = findInTree(root, target, 'down');
  if (!parentInfo) return;
  const parent = parentInfo.node;
  if (!parent.itemId || !target.itemId) return; // both must be selected
  const savedInputIds = [...parent.inputIds];
  const grandchild = target.down;

  if (parent === root) {
    target.down = parent;
    parent.down = grandchild;
    bracketState.root = target;
  } else {
    const anchorInfo = findInTree(root, parent, 'any');
    if (!anchorInfo) return;
    target.down = parent;
    parent.down = grandchild;
    if (anchorInfo.link === 'right') {
      anchorInfo.node.right = target;
    } else {
      anchorInfo.node.down = target;
    }
  }

  // Fix inputIds from swap point downward (matchedIds unchanged)
  target.inputIds = savedInputIds;
  fixInputIds(target);
}

/**
 * Which shots on screen the sheet does not hold. Returns their ids.
 *
 * ASKED OF EVERY BOX, NOT OF THE ANSWER (#445). This used to ask
 * flattenBracketOrder, which does not name everybody — a shot a box took but
 * the box inside it refused was left out, so this reported shots as "missing"
 * that were sitting in the sheet all along, and warned about them on the
 * console every time the sheet was drawn. Same mistake, and the same fix, as
 * syncBracketWithVisibleFrames (#416).
 */
function verifyBracketIntegrity(root: BracketNode, visibleIds: number[]): number[] {
  const held = new Set<number>();
  const gather = (n: BracketNode): void => {
    for (const id of n.inputIds) held.add(id);
    for (const id of n.matchedIds) held.add(id);
    if (n.right) gather(n.right);
    if (n.down) gather(n.down);
  };
  gather(root);
  return visibleIds.filter((id) => !held.has(id));
}

// ─── Grid-based layout ───────────────────────────────────────────────

interface GridCell {
  row: number;
  col: number;
  type: 'selected' | 'remaining' | 'pending-closed' | 'pending-cat' | 'pending-item' | 'pills' | 'arrow';
  node: BracketNode;
  html: string;
}

/** Compute subtree height (rows needed) for a node.
 *  isDownChild = true adds 1 row for the swap button above this node. */
function subtreeHeight(node: BracketNode, isDownChild: boolean = false): number {
  // Single-frame pending nodes get auto-selected in layoutNode:
  // known height = 1 (red box) + swap row if down child. No right, no remaining.
  const willAutoSelect = !node.itemId && node.inputIds.length === 1;
  const swapH = (isDownChild && (!!node.itemId || willAutoSelect)) ? 1 : 0;
  if (!node.itemId && !willAutoSelect) return 1; // pending node = 1 row (no swap — no itemId)
  if (willAutoSelect) return 1 + swapH; // auto-selected: red box + optional swap

  // Right child height
  const rightH = node.right ? subtreeHeight(node.right) : 0;
  // Down child height — render if remainingIds > 0 OR node.down exists (post-swap)
  const remainingIds = node.inputIds.filter((id) => !node.matchedIds.includes(id));
  let downH = 0;
  if (remainingIds.length > 0 || node.down) {
    if (node.down && (node.down.itemId || node.down.expanded)) {
      downH = subtreeHeight(node.down, true);
    } else {
      // Will the down child be auto-selected in layoutNode? (single frame = swap + red box = 2 rows)
      const willAutoDown = (node.down && node.down.inputIds.length === 1) || (!node.down && remainingIds.length === 1);
      downH = willAutoDown ? 2 : 1;
    }
  }
  return Math.max(1, rightH) + downH + swapH;
}


/** Recursively lay out nodes into grid cells. */
function layoutNode(node: BracketNode, col: number, startRow: number, cells: GridCell[], nodeId: number[], root: BracketNode, isDownChild: boolean = false): void {
  const nid = nodeId[0]++;

  const MAX_SORT_COLS = 4; // columns 0-3 for sorting, column 4 for frame pills

  // Auto-select single-frame pending nodes — determine naming from parent's category
  // Skip if expanded (user clicked reselect to pick a different category)
  if (!node.itemId && node.inputIds.length === 1 && !node.expanded) {
    let autoItemName = 'REMAINING';
    let autoCatId: string = '__remaining__';
    let autoCatName: string = 'REMAINING';
    let autoItemId: string = '__remaining__';

    // Check if the single remaining frame belongs to the same category as the parent
    const parentInfo = findInTree(root, node, 'down');
    if (parentInfo) {
      const parent = parentInfo.node;
      if (parent.categoryId && parent.categoryId !== '__keep__' && parent.categoryId !== '__remaining__') {
        const items = getItemsForCategory(parent.categoryId, node.inputIds);
        const matched = items.filter((it) => it.count > 0);
        if (matched.length === 1) {
          autoItemName = matched[0].name;
          autoItemId = matched[0].id;
          autoCatId = parent.categoryId;
          autoCatName = parent.categoryName || parent.categoryId;
        }
      }
    }

    node.categoryId = autoCatId;
    node.categoryName = autoCatName;
    node.itemId = autoItemId;
    node.itemName = autoItemName;
    node.matchedIds = [...node.inputIds];
  }

  if (!node.itemId) {
    const isRoot = node === root;
    if (!node.expanded) {
      // Closed gray box — triangle ◀ pointing toward count on right
      cells.push({
        row: startRow, col, type: 'pending-closed', node,
        html: `<div class="sort-bracket-gray-box" data-bn="${nid}" data-bact="expand"><span>REMAINING</span><span class="sort-bracket-rem-count">${node.inputIds.length} ◀</span></div>`,
      });
    } else {
      // Open — ▼ triangle pointing down at menu
      const { excludeCats, grayItems } = collectAncestorExclusions(root, node);
      const cats = getAvailableCategories(node.inputIds, excludeCats);
      const prevItemId = (node as any)._prevItemId as string | undefined;
      let listHtml = `<div class="sort-bracket-dd-item sort-bracket-dd-keepasis" data-bn="${nid}" data-bact="keepasis"><span>KEEP ORDER</span><span class="sort-bracket-item-count">${node.inputIds.length}</span></div>`;
      for (const cat of cats) {
        const items = getItemsForCategory(cat.id, node.inputIds);
        if (items.length === 0) {
          listHtml += `<div class="sort-bracket-dd-group sort-bracket-dd-group-empty">${cat.name}</div>`;
          continue;
        }
        const allZero = items.every((item) => item.count === 0);
        listHtml += `<div class="sort-bracket-dd-group${allZero ? ' sort-bracket-dd-group-empty' : ''}">${cat.name}</div>`;
        for (const item of items) {
          // An item nobody has ticked yet is listed but NOT tappable — Roman's
          // rule, confirmed #495: "tappable only things that have at least one
          // toggled on". It becomes tappable the next time EDIT ORDER is opened
          // after a shot has it, because the list is read fresh each time (#491).
          const isGrayed = item.count === 0 || grayItems.includes(item.id);
          const isScrollTarget = prevItemId === item.id;
          if (isGrayed) {
            listHtml += `<div class="sort-bracket-dd-item sort-bracket-dd-item-gray${isScrollTarget ? ' sort-bracket-dd-scrollto' : ''}"><span>${item.name}</span><span class="sort-bracket-item-count">${item.count}</span></div>`;
          } else {
            listHtml += `<div class="sort-bracket-dd-item${isScrollTarget ? ' sort-bracket-dd-scrollto' : ''}" data-bn="${nid}" data-bact="pick" data-bcat="${cat.id}" data-bcatn="${cat.name}" data-bid="${item.id}"><span>${item.name}</span><span class="sort-bracket-item-count">${item.count}</span></div>`;
          }
        }
      }
      cells.push({
        row: startRow, col, type: 'pending-cat', node,
        html: `<div class="sort-bracket-dropdown"><div class="sort-bracket-dd-header" data-bn="${nid}" data-bact="collapse"><span>REMAINING</span> <span class="sort-bracket-rem-count">${node.inputIds.length} ▼</span></div><div class="sort-bracket-dd-list">${listHtml}</div></div>`,
      });
    }
    // Always show frame pills in column 4 for pending nodes
    const pillsCol = MAX_SORT_COLS;
    const pillLabel = isRoot && !isDownChild ? 'to sort' : 'remaining';
    let pendPillsHtml = `<div class="sort-bracket-pills">`;
    for (const fid of node.inputIds) {
      pendPillsHtml += `<span class="sort-bracket-pill" data-fid="${fid}">${getFrameLabel(fid)}</span>`;
    }
    pendPillsHtml += `</div>`;
    cells.push({ row: startRow, col: pillsCol, type: 'pills', node, html: pendPillsHtml });
    return;
  }

  // Swap button — own grid row above the red box
  const showSwap = isDownChild && !!node.itemId;
  const contentRow = showSwap ? startRow + 1 : startRow;

  if (showSwap) {
    cells.push({
      row: startRow, col, type: 'selected', node,
      html: `<div class="sort-bracket-swap-btn" data-bn="${nid}" data-bact="swapup"><span class="sort-bracket-swap-label">swap</span><span class="sort-bracket-swap-arrows">▲▼</span></div>`,
    });
  }

  // Selected red box with ▶ triangle after it — at contentRow
  const hasRight = !!node.right || node.matchedIds.length > 0;
  cells.push({
    row: contentRow, col, type: 'selected', node,
    html: `<div class="sort-bracket-sel-wrap"><div class="sort-bracket-sel-box" data-bn="${nid}" data-bact="reselect"><span class="sort-bracket-sel-name">${node.itemName!.toUpperCase()}</span><span class="sort-bracket-sel-count">${node.matchedIds.length}</span></div>${hasRight ? '<span class="sort-bracket-harrow">▶</span>' : ''}</div>`,
  });

  // Right child or final pills — cap at MAX_SORT_COLS
  const atMaxCol = col >= MAX_SORT_COLS - 1;
  const rightH = node.right && !atMaxCol ? subtreeHeight(node.right) : 1;

  if (atMaxCol || !node.right) {
    // Show frame pills in the pills column
    if (node.matchedIds.length > 0) {
      const pillsCol = MAX_SORT_COLS;
      let pillsHtml = `<div class="sort-bracket-pills">`;
      for (const fid of node.matchedIds) {
        pillsHtml += `<span class="sort-bracket-pill" data-fid="${fid}">${getFrameLabel(fid)}</span>`;
      }
      pillsHtml += `</div>`;
      cells.push({ row: contentRow, col: pillsCol, type: 'pills', node, html: pillsHtml });
    }
  } else {
    layoutNode(node.right, col + 1, contentRow, cells, nodeId, root, false);
  }

  // Remaining (down) — placed below right-subtree rows
  // Check node.down too: after swap, remainingIds may be stale but down child exists
  const remainingIds = node.inputIds.filter((id) => !node.matchedIds.includes(id));
  if (remainingIds.length > 0 || node.down) {
    const remRow = contentRow + rightH;
    if (!node.down) {
      node.down = createEmptyNode(remainingIds);
    }
    layoutNode(node.down, col, remRow, cells, nodeId, root, true);
  }
}

/** Render the bracket area as a CSS grid. */
function renderBracketArea(bracketState: BracketState, _orderId: string): string {
  const cells: GridCell[] = [];
  const nodeId = [0]; // mutable counter
  layoutNode(bracketState.root, 0, 0, cells, nodeId, bracketState.root, false);

  // Find grid dimensions
  let maxRow = 0, maxCol = 0;
  for (const c of cells) {
    if (c.row > maxRow) maxRow = c.row;
    if (c.col > maxCol) maxCol = c.col;
  }

  // Build CSS grid — always 5 columns: 4 bracket + 1 pills (far right)
  const totalFrames = bracketState.root.inputIds.length;
  const colTemplate = '1fr 1fr 1fr 1fr 1.5fr';
  let html = `<div class="sort-bracket" style="display:grid;grid-template-columns:${colTemplate};gap:4px 0;align-items:start;">`;
  html += `<div style="grid-row:1;grid-column:1/5" class="sort-bracket-hint">click to sort ${totalFrames} frames by:</div>`;
  // Shift all rows down by 1 to make room for the hint

  for (const c of cells) {
    const style = `grid-row:${c.row + 2};grid-column:${c.col + 1}`;
    html += `<div style="${style}">${c.html}</div>`;
  }

  html += `</div>`;
  return html;
}

/**
 * THE SHEET HAS BEEN CHANGED BUT NOT APPLIED YET (#443).
 *
 * RED means one thing: you moved this shot out of the place the boxes gave it.
 * While the sheet is being BUILT, the boxes have not given anybody a place yet
 * — the order is still in the order it was in. Comparing the two then marks
 * half the order red for no reason at all. Roman, making an order for the first
 * time: "it gives me red icons... there is no reason for that."
 *
 * So from the first change to the sheet until SORT NOW is pressed, no red is
 * painted. Opening and closing a box is not a change; picking, keeping,
 * swapping or re-picking is.
 */
function sheetChangedSinceSort(editViewEl: HTMLElement): boolean {
  return (editViewEl as any).__sheetTouched === true;
}
function sheetWasTouched(editViewEl: HTMLElement): void {
  (editViewEl as any).__sheetTouched = true;
}

/** Wire bracket events — uses data-bn (node index) + data-bact (action). */
function wireBracketEvents(el: HTMLElement, bracketState: BracketState, orderId: string, editViewEl: HTMLElement): void {
  // Collect all nodes into a flat array matching layoutNode's traversal order
  const MAX_SORT_COLS = 4;
  const nodes: BracketNode[] = [];
  const collectNodes = (n: BracketNode, col: number = 0) => {
    nodes.push(n);
    if (!n.itemId) return; // pending node — no children rendered
    const atMaxCol = col >= MAX_SORT_COLS - 1;
    if (n.right && !atMaxCol) collectNodes(n.right, col + 1);
    if (n.down) collectNodes(n.down, col);
  };
  collectNodes(bracketState.root);

  // One-click pick: combined category + item selection
  el.querySelectorAll('[data-bact="pick"]').forEach((item) => {
    item.addEventListener('click', () => {
      const nid = parseInt((item as HTMLElement).dataset.bn!, 10);
      const catId = (item as HTMLElement).dataset.bcat!;
      const catName = (item as HTMLElement).dataset.bcatn!;
      const itemId = (item as HTMLElement).dataset.bid!;
      const node = nodes[nid];
      if (!node) return;
      // Set category + item in one go
      node.categoryId = catId;
      node.categoryName = catName;
      const items = getItemsForCategory(catId, node.inputIds);
      const sel = items.find((i) => i.id === itemId);
      if (!sel) return;
      node.itemId = sel.id;
      node.itemName = sel.name;
      node.matchedIds = sel.matchedIds;
      // Right child for sub-sorting matched frames
      if (sel.matchedIds.length > 1) {
        node.right = createEmptyNode(sel.matchedIds);
      }
      // Down child for remaining frames
      const rem = node.inputIds.filter((id) => !sel.matchedIds.includes(id));
      if (rem.length > 0) {
        node.down = createEmptyNode(rem);
      }
      trace(`sheet: picked ${catName} / ${sel.name} (${sel.matchedIds.length} shot(s))`);
      sheetWasTouched(editViewEl);
      rerenderBracket(editViewEl, bracketState, orderId);
    });
  });

  // Keep order — accept all frames as-is, show as pills
  el.querySelectorAll('[data-bact="keepasis"]').forEach((item) => {
    item.addEventListener('click', () => {
      const nid = parseInt((item as HTMLElement).dataset.bn!, 10);
      const node = nodes[nid];
      if (!node) return;
      node.categoryId = '__keep__';
      node.categoryName = 'KEEP ORDER';
      node.itemId = '__keep__';
      node.itemName = 'KEEP ORDER';
      node.matchedIds = [...node.inputIds];
      node.right = null;
      node.down = null;
      node.expanded = false;
      trace(`sheet: KEEP ORDER on ${node.inputIds.length} shot(s)`);
      sheetWasTouched(editViewEl);
      rerenderBracket(editViewEl, bracketState, orderId);
    });
  });

  // Expand gray box → open dropdown
  el.querySelectorAll('[data-bact="expand"]').forEach((item) => {
    item.addEventListener('click', () => {
      const nid = parseInt((item as HTMLElement).dataset.bn!, 10);
      const node = nodes[nid];
      if (!node) return;
      node.expanded = true;
      rerenderBracket(editViewEl, bracketState, orderId);
    });
  });

  // Collapse dropdown → back to gray box
  el.querySelectorAll('[data-bact="collapse"]').forEach((item) => {
    item.addEventListener('click', () => {
      const nid = parseInt((item as HTMLElement).dataset.bn!, 10);
      const node = nodes[nid];
      if (!node) return;
      node.expanded = false;
      rerenderBracket(editViewEl, bracketState, orderId);
    });
  });

  // Swap up — swap this node with its parent sibling in the column
  el.querySelectorAll('[data-bact="swapup"]').forEach((item) => {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      const nid = parseInt((item as HTMLElement).dataset.bn!, 10);
      const node = nodes[nid];
      if (!node) return;
      swapUpInTree(bracketState, node);
      sheetWasTouched(editViewEl);
      rerenderBracket(editViewEl, bracketState, orderId);
    });
  });

  // Re-select (click selected box to change selection)
  el.querySelectorAll('[data-bact="reselect"]').forEach((item) => {
    item.addEventListener('click', () => {
      const nid = parseInt((item as HTMLElement).dataset.bn!, 10);
      const node = nodes[nid];
      if (!node || !node.categoryId) return;

      // If this node is affected by manual reordering, show per-node dialog
      // Check if this node has affected descendants — reselecting would redistribute their manual order
      // Unaffected node with no affected descendants — allow reselect directly
      (node as any)._prevItemId = node.itemId;
      // Reset to combined dropdown — clear category + item + children
      node.categoryId = null;
      node.categoryName = null;
      node.itemId = null;
      node.itemName = null;
      node.matchedIds = [];
      node.right = null;
      node.down = null;
      node.expanded = true; // auto-open dropdown for immediate re-pick
      trace(`sheet: re-picking the box that held ${node.itemName || node.itemId}`);
      sheetWasTouched(editViewEl);
      rerenderBracket(editViewEl, bracketState, orderId);
    });
  });
}
/* The "Your previous frame order will be overwritten" question is gone (#445).
 * It had no callers at all, and its Yes button held a third copy of the
 * list-building that put a shot in Roman's order twice. Both went. */


/** Mark pills red for frames that moved from their sorted position. */
/**
 * PAINT THE ICONS (#430).
 *
 *   grey   the shot is in the box it belongs to, or among the leftovers
 *   green  the app moved it there because its needs changed — not approved yet
 *   red    it sits OUTSIDE its box, because somebody moved it there
 *
 * Red is worked out fresh from where the shots actually sit against the boxes,
 * so putting a shot back turns it grey again with nothing to remember.
 */
/** A shot's label, for the log. */
function shotName(fid: number): string {
  return state().frames.find((f) => f.id === fid)?.label || String(fid);
}

const _lastIconLine = new Map<string, string>();

function markOutOfBoxPills(container: HTMLElement, orderId: string,
                           currentOrder: number[], green?: Set<number>,
                           mayMarkRed = true): void {
  const order = state().sortOrders.find((o) => o.id === orderId);
  if (!order?.bracketTree) return;
  const root = deserializeBracket(order.bracketTree);
  // THE DECISION IS NOT MADE HERE (#447). iconStates says who is green and who
  // is red, and it is on the bench. This code only paints what it is told.
  const { green: isGreen, red: outside, outOfPlace } =
    iconStates(currentOrder, root, green ?? new Set<number>(), mayMarkRed);

  // THE ICONS SAY WHAT THEY ARE AND WHY (#448).
  //
  // Same reason the boxes started naming themselves in #440: "why is this shot
  // not red?" cannot be answered from a screenshot, and the sheet is redrawn
  // often enough that a line every time would drown the log. So it is written
  // only when the answer CHANGES, with each shot's box next to it.
  {
    const names = boxNamesOfSheet(root);
    const boxOf = boxOfEachFrame(root);
    const labelOf = (fid: number) =>
      state().frames.find((f) => f.id === fid)?.label || String(fid);
    const say = (fid: number) =>
      `${labelOf(fid)} (${names.get(boxOf.get(fid) ?? '') ?? 'no box'})`;
    const line = `green ${isGreen.size ? [...isGreen].map(say).join(', ') : '—'}`
      + ` · red ${outside.size ? [...outside].map(say).join(', ') : '—'}`
      + (mayMarkRed ? '' : ' · red is off: the sheet has not been applied yet');
    if (_lastIconLine.get(orderId) !== line) {
      _lastIconLine.set(orderId, line);
      trace(`icons ${orderId}: ${line}`);
    }
  }

  const pillOf = (fid: number) =>
    container.querySelector(`.sort-bracket-pill[data-fid="${fid}"]`) as HTMLElement | null;

  container.querySelectorAll('.sort-bracket-pill[data-fid]').forEach((pill) => {
    const fid = Number((pill as HTMLElement).dataset.fid);
    pill.classList.remove('sort-bracket-pill-moved', 'sort-bracket-pill-new');
    if (isGreen.has(fid)) pill.classList.add('sort-bracket-pill-new');
    else if (outside.has(fid)) pill.classList.add('sort-bracket-pill-moved');
  });

  // AND EVERY ROW READS IN THE CARD ORDER (#461).
  //
  // Not only the displaced ones. With a single KEEP ORDER box nobody is ever
  // out of place, so the loop below never ran and the icons never followed a
  // hand re-order at all. Roman: "they have to be the same, always matching the
  // manual reorder, even if they stay grey."
  container.querySelectorAll('.sort-bracket-pills').forEach((row) => {
    const pills = Array.from(row.querySelectorAll('.sort-bracket-pill[data-fid]'));
    if (pills.length < 2) return;
    const byFid = new Map(pills.map((p) => [Number((p as HTMLElement).dataset.fid), p]));
    for (const fid of inCardOrder([...byFid.keys()], currentOrder)) {
      const pill = byFid.get(fid);
      if (pill) row.appendChild(pill);
    }
  });

  // A MOVED SHOT'S ICON GOES WHERE THE SHOT WENT (#431).
  //
  // Roman: "basically by moving a frame manually you add it into a box result."
  // So the icon joins the row it now sits among — red, because it does not
  // belong there — and the sheet mirrors the real order.
  //
  // It is put next to the shot it now follows, so no mapping from box to row is
  // needed and, crucially, NO OTHER ICON MOVES. The old version worked from
  // position numbers and shuffled icons all over the sheet whenever one shot
  // was dragged.
  for (const fid of outOfPlace) {
    const pill = pillOf(fid);
    if (!pill) continue;
    const at = currentOrder.indexOf(fid);
    let before: HTMLElement | null = null;
    for (let i = at - 1; i >= 0; i--) {
      if (outOfPlace.has(currentOrder[i])) continue;     // also displaced — keep looking
      before = pillOf(currentOrder[i]);
      if (before) break;
    }
    if (before) { before.after(pill); continue; }
    // Nothing above it is staying put: it goes to the front of the row holding
    // the first shot that is.
    const firstStaying = currentOrder.find((id) => !outOfPlace.has(id));
    const row = firstStaying !== undefined ? pillOf(firstStaying)?.parentElement : null;
    if (row) row.insertBefore(pill, row.firstChild);
  }
}


/** Re-render bracket area. */
function rerenderBracket(editViewEl: HTMLElement, bracketState: BracketState, orderId: string): void {
  const existing = editViewEl.querySelector('.sort-bracket');
  if (!existing) return;
  // Auto-sync: add new frames, remove deleted ones
  const visibleIds = getVisibleFrames().map((f) => f.id);
  syncBracketWithVisibleFrames(bracketState.root, visibleIds);
  // Recompute affected nodes after tree changes (node reselect may redistribute frames)
  const sortedSnapshot = (editViewEl as any).__sortedSnapshot as number[] | undefined;
  const bracketHtml = renderBracketArea(bracketState, orderId);
  const temp = document.createElement('div');
  temp.innerHTML = bracketHtml;
  const newBracket = temp.firstElementChild as HTMLElement;
  existing.replaceWith(newBracket);
  wireBracketEvents(newBracket, bracketState, orderId, editViewEl);
  // Preserve red pills: reorder + mark moved after re-render
  {
    const s = state();
    const order = s.sortOrders.find((o) => o.id === orderId);
    const mayMarkRed = !!sortedSnapshot && !sheetChangedSinceSort(editViewEl);
    if (order) {
      // THE ICONS STAY UNDER THEIR OWN BOX (#430). They used to be lifted from
      // one box's row into another to follow the shot's position number, so
      // moving one shot made icons shift about and you could no longer see
      // which box a shot belonged to. Now every icon sits under its box and the
      // box's row simply grows when a shot joins it.
      const currentOrder = getOrderedFrames(order).map((f) => f.id);
      markOutOfBoxPills(newBracket, orderId, currentOrder,
                        isStoryFlow(orderId) ? undefined : framesWaitingToBeSeen(orderId),
                        mayMarkRed);
    }
  }
  // Integrity check — ensure all frames remain in bracket
  const missing = verifyBracketIntegrity(bracketState.root, visibleIds);
  if (missing.length > 0) {
    console.warn('[Bracket integrity] Missing frame IDs:', missing);
  }
  // Kept on the device after every tap, so it survives the app being closed.
  // NOT pushed here (#495): every tap on the sheet used to push, so building an
  // order was ten pushes in a row. Roman's rule: "when you leave the shooting
  // order you push your work to server" — closeSortMode does that.
  persistBracketToOrder(orderId, bracketState, sortedSnapshot);
  // Scroll open dropdown to previously selected item
  // Scroll dropdown list to previously selected item (centered)
  const scrollTarget = newBracket.querySelector('.sort-bracket-dd-scrollto') as HTMLElement | null;
  if (scrollTarget) {
    const list = scrollTarget.closest('.sort-bracket-dd-list') as HTMLElement | null;
    if (list) {
      list.scrollTop = scrollTarget.offsetTop - list.offsetTop - list.clientHeight / 2 + scrollTarget.offsetHeight / 2;
    }
  }
}

import { flushSyncNow, pullNow } from './currentProject';
import { inOrder, stepBreak, placesFromThePage } from './breakOrder';
import { getStripVersions, escH } from './helpers';
import { getVisibleFrames, enterGroup, reorderFrameInGroup } from './groups';
import { rasterizeMain, rasterizeVersion, versionHasContent } from './rasterize';

// ─── Helpers ──────────────────────────────────────────────────────────

/**
 * A counter here was the fault, not a detail of it (#322). Two devices apart
 * both counted from 1, so both called their first shooting order `sort_1` — and
 * the server holds one row per id, so one of the two orders simply stopped
 * existing. The number is kept only for the NAME the user reads.
 */
function genId(prefix: string, _n: number): string {
  return uniqueId(prefix);
}

/**
 * A NEW SHOT JOINS EVERY SHOOTING ORDER, AND IT ARRIVES GREEN (#438).
 *
 * Roman's rule for a shot created after an order was sorted:
 *   - it has NEEDS  → it belongs in the box those needs name, and it is green
 *   - it has none   → it stays where it was made, and it is green
 *
 * Both halves end green, because either way the user has to look at it once and
 * say yes. The two halves are handled in different places, which is worth
 * writing down because neither is obvious from the other:
 *
 *   POSITION is not decided here. Here the shot is only slipped in behind the
 *   shot it was made from — "where it was created". If it has needs, the next
 *   opening of the order re-sorts it into its box like any other shot whose box
 *   changed (decideResort sees it in no box before and in one after). If it has
 *   no needs it matches nothing, changes no box, and is therefore left exactly
 *   where this function put it. So the rule's two halves fall out of one line
 *   of code each, and neither needs a special case.
 *
 *   GREEN is decided here, for both halves. It cannot be left to the re-sort:
 *   a shot with no needs moves nothing, so rematchToNeeds reports no change and
 *   decideResort returns before it marks anybody. The mark is written now, and
 *   the re-sort marking the same shot again later is harmless — it is a set.
 *
 * Only orders that have been sorted are marked. In an order with no sheet there
 * is no such thing as "the place the boxes put it", so there is nothing for the
 * user to confirm and a green card would mean nothing.
 */
export function addFrameToSortOrders(frameId: number, afterFrameId?: number): void {
  const s = state();

  // The story flow's breaks move down when a frame is put in above them (#338),
  // for the same reason they move up when one is deleted: the break stays in the
  // same place on screen. Only the story flow's breaks are touched here; a
  // shooting order's are moved by breaksAfterResort when the order itself moves.
  if (afterFrameId !== undefined && (s.storyFlowBreaks?.length ?? 0) > 0) {
    const afterIdx = s.frames.findIndex((f) => f.id === afterFrameId);
    if (afterIdx >= 0) {
      useStore.setState({
        storyFlowBreaks: s.storyFlowBreaks.map((b) =>
          (inTheOpenFlow(b) && b.position > afterIdx
            ? { ...b, position: b.position + 1 } : b)),
      });
    }
  }

  if (!s.sortOrders.length) return;
  const joined: string[] = [];
  const updated = s.sortOrders.map((o) => {
    if (o.frameOrder.includes(frameId)) return o; // already present
    const newOrder = [...o.frameOrder];
    if (afterFrameId !== undefined) {
      const afterIdx = newOrder.indexOf(afterFrameId);
      if (afterIdx >= 0) {
        newOrder.splice(afterIdx + 1, 0, frameId);
      } else {
        newOrder.push(frameId);
      }
    } else {
      newOrder.push(frameId);
    }
    if (o.bracketTree) joined.push(o.id);
    // AND THE BREAKS COME WITH IT (#451). A shot put in above a break has to
    // push that break down by one, or the break ends up between the wrong two
    // shots. Removal already did this; adding never did.
    const at = afterFrameId !== undefined ? o.frameOrder.indexOf(afterFrameId) : o.frameOrder.length;
    return { ...o, frameOrder: newOrder,
             breaks: breaksAfterInsert(o.breaks ?? [], at) };
  });
  useStore.setState({ sortOrders: updated });

  for (const orderId of joined) {
    const waiting = framesWaitingToBeSeen(orderId);
    waiting.add(frameId);
    rememberWaiting(orderId, waiting);
  }
  if (joined.length > 0) {
    trace(`new shot ${state().frames.find((f) => f.id === frameId)?.label || frameId}`
      + ` added to ${joined.length} sorted order(s) — green in each`);
  }
}

/** Remove a deleted frame from all sort orders. */
export function removeFrameFromSortOrders(frameId: number): void {
  const s = state();

  // THE STORY FLOW'S BREAKS SHIFT TOO (#338).
  //
  // A shooting order's breaks have always been moved up when a frame above them
  // was deleted. The story flow's were not — so deleting a frame above LUNCH
  // slid LUNCH down by one, and deleting enough of them left it hanging past the
  // last frame with nothing under it.
  //
  // A break sits where the user put it. If the frame above it goes, the break
  // has to come with it to stay in the same place on screen.
  const flowIdx = s.frames.findIndex((f) => f.id === frameId);
  if (flowIdx >= 0 && (s.storyFlowBreaks?.length ?? 0) > 0) {
    useStore.setState({
      storyFlowBreaks: s.storyFlowBreaks.map((b) =>
        (inTheOpenFlow(b) && b.position > flowIdx
          ? { ...b, position: b.position - 1 } : b)),
    });
  }

  if (!s.sortOrders.length) return;
  const updated = s.sortOrders.map((o) => {
    if (!o.frameOrder.includes(frameId)) return o;
    return {
      ...o,
      frameOrder: o.frameOrder.filter((id) => id !== frameId),
      breaks: o.breaks.map((b) => {
        // Adjust break positions if needed
        const removedIdx = o.frameOrder.indexOf(frameId);
        if (b.position > removedIdx) return { ...b, position: b.position - 1 };
        return b;
      }),
    };
  });
  useStore.setState({ sortOrders: updated });
}

/** Get frames in a sort order's sequence, filtered by active group. */
function getOrderedFrames(order: SortOrder): Frame[] {
  const s = state();
  const visible = new Set(getVisibleFrames().map((f) => f.id));
  const frameMap = new Map(s.frames.map((f) => [f.id, f]));
  const result: Frame[] = [];
  for (const fid of order.frameOrder) {
    const f = frameMap.get(fid);
    if (f && visible.has(f.id)) result.push(f);
  }
  return result;
}

// ─── Toggle dropdown ──────────────────────────────────────────────────

// A TAP ELSEWHERE CLOSES THE MENU (8 Dec, Roman on the iPad: "while the shooting
// order menu was open and I clicked elsewhere, the menu stayed open"). It closed
// only by its own button. Now any tap that is not in the menu and not on SORT BY
// closes it — the same way the button does, nothing else changes. Wired once.
let _tapElsewhereWired = false;
function closeTheMenuOnATapElsewhere(): void {
  if (_tapElsewhereWired) return;
  _tapElsewhereWired = true;
  document.addEventListener('click', (e) => {
    const dd = document.getElementById('sortDropdown');
    if (!dd || dd.style.display === 'none') return;
    const t = e.target as HTMLElement | null;
    if (!t || !t.isConnected || t.closest('#sortDropdown, #sortByBtn')) return;
    trace('sort menu: a tap elsewhere — the menu closes');
    toggleSortDropdown();
  }, true);
}

export function toggleSortDropdown(): void {
  const s = state();
  const dropdown = document.getElementById('sortDropdown');
  if (!dropdown) return;

  // WHO OPENS AND CLOSES THE MENU, SAID (8 Dec, Roman on the iPad: "when I tap SORT
  // BY with my finger it does not work, I have to tap many times" — his log has a
  // "sortby tapped" for every tap, so the taps arrive; what becomes of the menu
  // was not written anywhere). Log lines only.
  const who = new Error().stack?.split('\n').slice(2, 4).map((l) => l.trim().replace(/^at /, '').slice(0, 40)).join(' ← ') ?? '?';
  // If dropdown is already visible, just hide it
  if (dropdown.style.display !== 'none') {
    trace(`sort menu: it was open — CLOSED by this call   (${who})`);
    dropdown.style.display = 'none';
    dropdown.innerHTML = '';
    if (!s.sortEditingId) {
      // No frame-set view open — fully exit sort mode
      useStore.setState({ sortMode: false });
      document.getElementById('sortByBtn')?.classList.remove('active');
    }
    return;
  }

  // Close setup mode if open
  if (s.setupMode) {
    const setupBtn = document.getElementById('setupsBtn');
    if (setupBtn) setupBtn.click();
  }

  useStore.setState({ sortMode: true });

  // Deactivate all other buttons — only SORT BY should be active
  document.querySelectorAll('.view-btn.active, .strip-toggle.active').forEach((b) => {
    if ((b as HTMLElement).id !== 'sortByBtn') b.classList.remove('active');
  });

  const sortBtn = document.getElementById('sortByBtn');
  sortBtn?.classList.add('active');
  dropdown.style.display = '';
  trace(`sort menu: OPENED   (${who})`);
  closeTheMenuOnATapElsewhere();

  // Position dropdown below the SORT BY button
  if (sortBtn) {
    const rect = sortBtn.getBoundingClientRect();
    dropdown.style.left = `${rect.left}px`;
    dropdown.style.top = `${rect.bottom}px`;
  }

  renderDropdown(dropdown);

  // ...AND ON THE SCREEN (Roman, 10 Nov). It opened from the button's left edge
  // rightwards; on an iPhone held upright SORT BY sits right of the middle and
  // the menu ran off the screen. Measured once it has its content: on a narrow
  // screen it opens in the MIDDLE; anywhere else it is only pulled back in if
  // it would stick out.
  {
    const w = dropdown.offsetWidth;
    const room = window.innerWidth;
    if (w > 0) {
      const from = parseFloat(dropdown.style.left) || 0;
      const left = room <= 430 ? Math.max(8, (room - w) / 2) : Math.max(8, Math.min(from, room - w - 8));
      dropdown.style.left = `${Math.round(left)}px`;
    }
  }

  // THE MENU SCROLLS, NOT THE PAGE BEHIND IT (10 Dec, Roman's iPhone, a menu with a
  // group and five orders: "page behind open SORT BY scrolls instead of the menu").
  // The menu had no end: longer than the screen, its lower lines could not be
  // reached, and a finger on it moved the page. Now it is never taller than the
  // room under its button and scrolls in itself; a drag on it that it cannot follow
  // moves nothing.
  {
    const top = dropdown.getBoundingClientRect().top;
    dropdown.style.maxHeight = `${Math.max(120, Math.round(window.innerHeight - top - 8))}px`;
    dropdown.style.overflowY = 'auto';
    dropdown.style.overscrollBehavior = 'contain';
    (dropdown.style as unknown as { webkitOverflowScrolling: string }).webkitOverflowScrolling = 'touch';
    dropdown.scrollTop = 0;
    if (!dropdown.dataset.fhHoldsItsDrag) {
      dropdown.dataset.fhHoldsItsDrag = '1';
      let startY = 0;
      dropdown.addEventListener('touchstart', (e) => { startY = e.touches[0]?.clientY ?? 0; }, { passive: true });
      dropdown.addEventListener('touchmove', (e) => {
        if (e.touches.length !== 1) return;
        const dy = startY - e.touches[0].clientY;               // > 0: the finger goes up, the list should too
        if (Math.abs(dy) < 2) return;
        const room = dropdown.scrollHeight - dropdown.clientHeight;
        const can = room > 1 && ((dy > 0 && dropdown.scrollTop < room - 1) || (dy < 0 && dropdown.scrollTop > 0));
        if (!can && e.cancelable) e.preventDefault();
      }, { passive: false });
    }
  }

  // Close on outside click
  setTimeout(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // If edit view is now open, remove this handler — edit view has its own close logic
      const editView = document.getElementById('sortEditView');
      if (editView && editView.style.display !== 'none') {
        document.removeEventListener('click', handler);
        return;
      }
      if (!dropdown.contains(target) && target.id !== 'sortByBtn' && !target.closest('#sortByBtn')) {
        trace(`sort menu: a click outside (on ${target.tagName.toLowerCase()}${target.id ? '#' + target.id : ''}) — the old listener closes sort mode`);
        closeSortMode();
        document.removeEventListener('click', handler);
      }
    };
    document.addEventListener('click', handler);
  }, 10);
}

export function closeSortMode(): void {
  { const dd = document.getElementById('sortDropdown'); if (dd && dd.style.display !== 'none') trace(`sort menu: closed with sort mode   (${new Error().stack?.split('\n').slice(2, 4).map((l) => l.trim().replace(/^at /, '').slice(0, 40)).join(' ← ') ?? '?'})`); }
  unlockBodyAfterBreakRename();   // never leave the page held still (#496)
  // Persist bracket state before closing so it survives reopen / browser close
  const editView = document.getElementById('sortEditView');
  if (editView) {
    const bracketState = (editView as any).__bracketState as BracketState | undefined;
    const sortedSnapshot = (editView as any).__sortedSnapshot as number[] | undefined;
    const editingId = state().sortEditingId;
    if (bracketState && editingId) {
      persistBracketToOrder(editingId, bracketState, sortedSnapshot);
    }
  }

  useStore.setState({ sortMode: false, sortEditingId: null });
  void import('./view').then((m) => m.showTheCloseButton());   // (back in the VERSIONS view, if that is where the order was opened from)
  // LEAVING THE ORDER IS THE PUSH (#495). The sheet is no longer pushed on
  // every tap, so this is where the work goes up — and only then is the
  // catch-up asked for (#380), so the fetch cannot land on top of unsent work.
  void flushSyncNow().finally(() => pullNow());
  const dropdown = document.getElementById('sortDropdown');
  if (dropdown) { dropdown.style.display = 'none'; dropdown.innerHTML = ''; }
  if (editView) {
    // Clean up header-sync listeners
    if ((editView as any).__sortHeaderObserver) {
      ((editView as any).__sortHeaderObserver as MutationObserver).disconnect();
      (editView as any).__sortHeaderObserver = null;
    }
    if ((editView as any).__sortHeaderListeners) {
      window.removeEventListener('resize', syncSortHeaderTop);
      window.removeEventListener('scroll', syncSortHeaderTop);
      if ((editView as any).__sortOrientHandler) {
        window.removeEventListener('resize', (editView as any).__sortOrientHandler);
        (editView as any).__sortOrientHandler = null;
      }
      (editView as any).__sortHeaderListeners = false;
    }
    // Clean up beforeunload handler
    if ((editView as any).__sortUnloadHandler) {
      window.removeEventListener('beforeunload', (editView as any).__sortUnloadHandler);
      (editView as any).__sortUnloadHandler = null;
    }
    editView.style.display = 'none'; editView.innerHTML = '';
  }
  document.getElementById('sortByBtn')?.classList.remove('active');

  // Restore normal content
  const columns = document.querySelector('.columns') as HTMLElement | null;
  if (columns) columns.style.display = '';

  // Restore strip button active states
  const s = state();
  document.querySelectorAll('.strip-toggle').forEach((b) => {
    const strip = (b as HTMLElement).dataset.strip;
    if (strip && (s.activeStrips as string[]).includes(strip)) {
      b.classList.add('active');
    }
  });
  if (s.needsStripVisible) {
    document.getElementById('needsStripBtn')?.classList.add('active');
  }

  // THE TURN THAT WAS OWED (#478). Rotating while a shooting order is open
  // leaves the view alone and does not record the new size, so this settles it
  // now — you come out into the right view for however the iPad is being held.
  void import('./view').then((m) => m.handleOrientationFlip());
}

// ─── Dropdown rendering ───────────────────────────────────────────────

/**
 * THE RED GROUP NAME AFTER AN ORDER'S NAME (#382).
 *
 * Roman: "when a shooting order is created in a group, it should be visible in
 * the normal SORT BY menu, marked with red text at the end of the name."
 *
 * Nothing at all for an order that belongs to the whole project — which is most
 * of them, and all of the ones made before #382.
 *
 * An order whose group has since been deleted keeps its groupId and finds
 * nothing here. It shows unmarked rather than saying the name of a group that
 * is gone, and it still opens: the frames are all still in the project.
 */
export function orderGroupName(order: SortOrder): string | null {
  if (order.groupId == null) return null;
  const group = state().groups.find((g) => g.id === order.groupId);
  return group ? group.name : null;
}

function groupSuffix(order: SortOrder): string {
  const name = orderGroupName(order);
  if (!name) return '';
  return ` <span class="sort-dd-group">/ ${escH(name)}</span>`;
}

/**
 * THE MENU IS IN TWO PARTS (#383).
 *
 * Roman: "we should have always at first position the STORY FLOW and all
 * shooting orders from ALL, then a black separator, and then the GROUP's story
 * flow and shooting order."
 *
 * Why it had to change: there is ONE list of orders for the whole project, and
 * an order made inside a group sat in it like any other. So the first order a
 * person made — inside a group — became the only one on show, and ALL had
 * nothing of its own left in the menu at all. "what's also missing in the SORT
 * BY is the shooting order of ALL."
 *
 * Above the line is the project: its story flow and every order belonging to no
 * group. Below it, every group: its own story flow, then its own orders. A
 * group's story flow is not a new thing — group.frameIds has always been the
 * group's own frame order — it simply had no way of being chosen until now.
 */
function renderDropdown(el: HTMLElement): void {
  const s = state();
  const activeId = s.activeSortOrderId;
  const here = s.activeGroupId;

  const ofGroup = (gid: number | null) =>
    s.sortOrders.filter((o) => (o.groupId ?? null) === gid);

  const orderLine = (order: SortOrder, deletable: boolean) => `
      <div class="sort-dd-item${activeId === order.id ? ' sort-dd-selected' : ''}" data-sort-id="${order.id}">
        <div class="sort-dd-item-left">
          <div class="sort-dd-title-row">
            <span class="sort-dd-title">${escH(order.name)}</span>${groupSuffix(order)}
          </div>
          <div class="sort-dd-hint">Your custom frame order</div>
        </div>
        ${deletable ? `<button class="sort-dd-delete" data-sort-delete="${order.id}" title="Delete order">&times;</button>` : ''}
      </div>`;

  const addLine = (gid: number | null) => `
      <div class="sort-dd-item sort-dd-add" data-sort-action="add"${gid === null ? '' : ` data-add-group="${gid}"`}>
        <span>+ ADD ORDER</span>
      </div>`;

  let html = `<div class="sort-dd-inner">`;

  // ── The project ────────────────────────────────────────────────────
  // Selected only when you are in ALL: story flow means "wherever I am", so in
  // a group it is the group's line below that is the one you are on.
  const onProjectFlow = activeId === null && here === null;
  html += `
    <div class="sort-dd-item${onProjectFlow ? ' sort-dd-selected' : ''}" data-sort-id="__storyflow__">
      <div class="sort-dd-item-left">
        <div class="sort-dd-title">STORY FLOW</div>
        <div class="sort-dd-hint">Your narrative sequence, as edited</div>
      </div>
    </div>`;

  const projectOrders = ofGroup(null);
  if (projectOrders.length === 0) {
    // Nothing of the project's own yet — the placeholder makes one on click.
    // It has to be here even when a group already has orders, or ALL has no way
    // of ever getting its first one.
    html += `
      <div class="sort-dd-item" data-sort-id="__shooting_new__">
        <div class="sort-dd-item-left">
          <div class="sort-dd-title-row">
            <span class="sort-dd-title">SHOOTING ORDER</span>
          </div>
          <div class="sort-dd-hint">Your custom frame order</div>
        </div>
      </div>`;
  } else {
    // The first one has no delete, as before: it is the one the app falls back
    // to and a person should not be able to leave the project with none.
    projectOrders.forEach((o, i) => { html += orderLine(o, i > 0); });
  }
  // ONE + ADD ORDER PER BLOCK (#383).
  //
  // There used to be a single one at the very bottom, which made an order in
  // whichever group you happened to be in. That was readable when the menu only
  // ever showed one set of orders. Now every group is on screen at once, a
  // button at the bottom cannot say what it would add to. Under each block it
  // can only mean one thing.
  html += addLine(null);

  // ── Each group ─────────────────────────────────────────────────────
  // ONE BREAK BEFORE EVERY GROUP. It started as a single line dividing the
  // project from the groups, which left two or three groups running together
  // as one column of names. Roman: "after each group has to be a dark break and
  // then another group."
  for (const g of s.groups) {
    html += `<div class="sort-dd-sep"></div>`;
    const onThisFlow = activeId === null && here === g.id;
    html += `
      <div class="sort-dd-item${onThisFlow ? ' sort-dd-selected' : ''}" data-sort-id="__storyflow__:${g.id}">
        <div class="sort-dd-item-left">
          <div class="sort-dd-title-row">
            <span class="sort-dd-title">STORY FLOW</span> <span class="sort-dd-group">/ ${escH(g.name)}</span>
          </div>
          <div class="sort-dd-hint">Your narrative sequence, as edited</div>
        </div>
      </div>`;
    for (const o of ofGroup(g.id)) html += orderLine(o, true);
    html += addLine(g.id);
  }

  html += `</div>`;
  el.innerHTML = html;

  // Wire delete buttons (stop propagation so it doesn't open the order)
  el.querySelectorAll('.sort-dd-delete').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const delId = (btn as HTMLElement).dataset.sortDelete!;
      // Confirmation modal
      if (document.querySelector('.sort-bracket-confirm')) return;
      const modal = document.createElement('div');
      modal.className = 'sort-bracket-confirm';
      modal.innerHTML = `
        <div class="sort-bracket-confirm-inner">
          <div class="sort-bracket-confirm-text">Are you sure you want to delete this shooting order?</div>
          <div class="sort-bracket-confirm-btns">
            <button class="sort-bracket-confirm-yes">Yes</button>
            <button class="sort-bracket-confirm-no">No</button>
          </div>
        </div>`;
      document.body.appendChild(modal);
      modal.querySelector('.sort-bracket-confirm-yes')!.addEventListener('click', (ev) => {
        ev.stopPropagation();
        modal.remove();
        deleteSortOrder(delId);
        renderDropdown(el);
      });
      modal.querySelector('.sort-bracket-confirm-no')!.addEventListener('click', (ev) => {
        ev.stopPropagation();
        modal.remove();
      });
    });
  });

  // Wire events — clicking any order opens its frame-set view
  el.querySelectorAll('.sort-dd-item[data-sort-id]').forEach((item) => {
    item.addEventListener('click', () => {
      const id = (item as HTMLElement).dataset.sortId!;
      openOrderView(id);
    });
  });

  // EACH + ADD ORDER ADDS TO ITS OWN BLOCK (#383). querySelector took only the
  // first one when there was only ever one; there is now one per block, and
  // each says which group it belongs to.
  el.querySelectorAll('.sort-dd-add').forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = (btn as HTMLElement).dataset.addGroup;
      const gid = raw === undefined ? null : Number(raw);
      // Go there first, so the order is built from that group's frames and is
      // stamped with it — addNewOrder reads both from where the app is.
      if (gid !== state().activeGroupId) enterGroup(gid);
      addNewOrder();
    });
  });
}

/** Open frame-set view for any order — handles story flow + auto-creates shooting order */
export function openOrderView(orderId: string): void {
  void import('./tracking').then((m) => m.fhUsed('shooting_order_used'));
  if (orderId === '__shooting_new__') {
    // THE PROJECT'S FIRST ORDER IS THE PROJECT'S (10 Dec, Roman's iPhone: "created
    // a group, did a shooting order, then went to SORT BY and the shooting order of
    // the main project… in the meantime I have 4 orders in that group"). This line
    // stands in the PROJECT's part of the menu, for a project that has no order of
    // its own yet. Tapped while a group was open, the order was made from the
    // GROUP's shots and stamped with the group: one more "SHOOTING ORDER 1" in the
    // group, the project still without one — so the line stayed and every tap made
    // another. "+ ADD ORDER" has always gone to its own place first; so does this.
    if (state().activeGroupId !== null) {
      trace('SORT BY: the project\'s first shooting order was asked for from inside a group — going out to the whole project first');
      enterGroup(null);
    }
    // Auto-create first shooting order on first click
    const s = state();
    const id = genId('sort', s.nextSortOrderId);
    const frameOrder = getVisibleFrames().map((f) => f.id);
    const newOrder: SortOrder = {
      id,
      name: 'SHOOTING ORDER 1',
      description: 'Your custom frame order',
      frameOrder,
      breaks: [],
      // frameOrder above came from getVisibleFrames(), so if a group is open
      // this order holds only that group's frames. Say so — and say nothing at
      // all when there is no group, see addNewOrder for why (#382).
      ...(s.activeGroupId !== null ? { groupId: s.activeGroupId } : {}),
    };
    useStore.setState({
      sortOrders: [...s.sortOrders, newOrder],
      activeSortOrderId: id,
      nextSortOrderId: s.nextSortOrderId + 1,
    });
    bumpRenderTick();
    void flushSyncNow();
    openSortEditView(id);
    return;
  }

  if (isStoryFlow(orderId)) {
    // A STORY FLOW BELONGS TO SOMEWHERE (#383).
    //
    // It used to be one line meaning "the flow of wherever I happen to be", so
    // choosing it did nothing at all — you stayed where you were. Roman: "when
    // you select story flow it does not take you to that flow."
    //
    // There is now one line per group plus the project's own, and choosing one
    // goes there: `__storyflow__` is the project, `__storyflow__:12` is group
    // 12. The flow itself is not new — group.frameIds has always been the
    // group's own frame order — it simply had no way of being chosen.
    const bit = orderId.slice('__storyflow__:'.length);
    const wantGroup = orderId === '__storyflow__' ? null : Number(bit);
    const stillThere = wantGroup === null
      || state().groups.some((g) => g.id === wantGroup);
    useStore.setState({ activeSortOrderId: null });
    // Through the app's one way of changing group, which redraws (#383).
    if (stillThere && wantGroup !== state().activeGroupId) enterGroup(wantGroup);
  } else {
    // PICKING A GROUP'S ORDER TAKES YOU INTO THAT GROUP (#382).
    //
    // Roman: "the moment the user selects it, it changes into that group view."
    // The order holds only that group's frames, so this is also what makes it
    // readable: without the switch you get a short list of frames sitting in
    // ALL with no explanation.
    //
    // The other way round is here for the same reason: picking a whole-project
    // order while a group is open goes back to ALL, otherwise the order is full
    // of frames the view is hiding. NOT SEPARATELY ASKED FOR — say so if it is
    // wrong and it comes straight back out.
    //
    // The group's name is in the view bar either way, put there by
    // updateGroupButtonState() on the redraw below.
    const order = state().sortOrders.find((o) => o.id === orderId);
    const wantGroup = order ? (order.groupId ?? null) : null;
    const goingSomewhereElse = order != null && wantGroup !== state().activeGroupId;
    // A group that has since been deleted is not somewhere to go. The order
    // still opens, in whatever view you are in.
    const groupStillThere = wantGroup === null
      || state().groups.some((g) => g.id === wantGroup);

    useStore.setState({ activeSortOrderId: orderId });
    // Through enterGroup, which is the app's one way of changing group and the
    // only thing that redraws the view bar with it (#383).
    if (goingSomewhereElse && groupStillThere) enterGroup(wantGroup);
  }
  bumpRenderTick();
  void flushSyncNow();
  openSortEditView(orderId);
}

// ─── Add new order ────────────────────────────────────────────────────

/**
 * + ADD ORDER.
 *
 * `name` is only ever passed by the test door (#382), and it exists so that an
 * order is never SENT under a name it is about to lose. Without it the door had
 * to make the order and rename it a moment later — but the making pushes, so
 * the placeholder name reached the server and the other device, and then
 * disappeared when the real name arrived. The random day caught exactly that:
 * `shooting order "SHOOTING ORDER 2" disappeared`.
 *
 * The button itself passes nothing and names orders as it always did.
 */
/** DELETE A SHOOTING ORDER — the body of the confirm's Yes, lifted out so the
 *  browser tests press the same thing (#513). */
export function deleteSortOrder(orderId: string): void {
  const s2 = state();
  const updated = s2.sortOrders.filter((o) => o.id !== orderId);
  const newActive = s2.activeSortOrderId === orderId ? null : s2.activeSortOrderId;
  useStore.setState({ sortOrders: updated, activeSortOrderId: newActive });
  bumpRenderTick();
  void flushSyncNow();
}

export function addNewOrder(name?: string): void {
  const s = state();
  const id = genId('sort', s.nextSortOrderId);
  const frameOrder = getVisibleFrames().map((f) => f.id);
  // Auto-increment name: SHOOTING ORDER 1 exists by default, so find next number
  const existingNames = s.sortOrders.map((o) => o.name);
  let num = 2;
  while (existingNames.includes(`SHOOTING ORDER ${num}`)) num++;
  const newOrder: SortOrder = {
    id,
    name: name ?? `SHOOTING ORDER ${num}`,
    description: 'Your custom frame order',
    frameOrder,
    breaks: [],
    // AN ORDER WITH NO GROUP CARRIES NO KEY AT ALL (#382).
    //
    // This said `groupId: s.activeGroupId`, which put `groupId: null` on every
    // ordinary order. The server is only sent the key when it is set, so the
    // same order was one shape here and another shape coming back — and the app
    // decides its settings have changed by comparing those. #337/#343 is the
    // same fault written up: change the SHAPE of a settings value and the app
    // thinks it has changed on every pass, pushes, and the two devices start
    // filing decisions against each other. The random day showed it as
    // `1 sort order decision(s) waiting` with each device keeping its own
    // frames and neither ever taking the other's.
    ...(s.activeGroupId !== null ? { groupId: s.activeGroupId } : {}),
  };
  useStore.setState({
    sortOrders: [...s.sortOrders, newOrder],
    activeSortOrderId: id,
    nextSortOrderId: s.nextSortOrderId + 1,
  });
  bumpRenderTick();
  void flushSyncNow();

  // Open edit view for the new order
  openSortEditView(id);
}

// ─── Sort edit view (frame sets) ──────────────────────────────────────

export function openSortEditView(orderId: string): void {
  const dropdown = document.getElementById('sortDropdown');
  if (dropdown) { dropdown.style.display = 'none'; dropdown.innerHTML = ''; }

  const editView = document.getElementById('sortEditView');
  if (!editView) return;

  // Clear previous order's bracket state — each order has its own
  (editView as any).__bracketState = undefined;
  (editView as any).__sortedSnapshot = undefined;
  (editView as any).__sheetTouched = false;
  (editView as any).__bracketActive = false;
  (editView as any).__activeReorderFid = null;
  (editView as any).__activeBreakId = null;

  // Hide normal content (columns area)
  const columns = document.querySelector('.columns') as HTMLElement | null;
  if (columns) columns.style.display = 'none';

  // THE ORDER FOLLOWS THE NEEDS (#411). Here and nowhere else: this is the one
  // door into an order, so it is the one place the needs can be re-asked
  // without anything moving under somebody's hand while they work.
  const movedByNeeds = resortToNeedsOnOpen(orderId);

  useStore.setState({ sortEditingId: orderId });
  void import('./view').then((m) => m.showTheCloseButton());   // (a shooting order lies over the view: its CLOSE button goes)
  editView.style.display = '';
  window.scrollTo(0, 0); // Start at top so toolbar is visible
  renderSortEditView(editView, orderId);
  // AFTER the order is on screen, never before — the note sits over it, and a
  // shooting order with nothing behind the note looks like a shooting order
  // with no shots in it.
  showResortedNote(movedByNeeds);

  // Persist bracket if browser closes mid-sort
  const unloadHandler = () => {
    const bs = (editView as any).__bracketState as BracketState | undefined;
    const snap = (editView as any).__sortedSnapshot as number[] | undefined;
    if (bs && orderId) persistBracketToOrder(orderId, bs, snap);
  };
  window.addEventListener('beforeunload', unloadHandler);
  (editView as any).__sortUnloadHandler = unloadHandler;

  // Keep sort-edit header synced on resize, scroll, and when detail-bar toggles
  if (!(editView as any).__sortHeaderListeners) {
    (editView as any).__sortHeaderListeners = true;
    window.addEventListener('resize', syncSortHeaderTop);
    window.addEventListener('scroll', syncSortHeaderTop, { passive: true } as any);
    // Watch for body.detail-open class changes so header repositions when detail-bar shows/hides
    const obs = new MutationObserver(() => syncSortHeaderTop());
    obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    (editView as any).__sortHeaderObserver = obs;
    // iPhone: show rotate overlay when switching to portrait while bracket is active
    const sortOrientHandler = () => {
      const isPhone = Math.min(window.innerWidth, window.innerHeight) <= 430;
      if (!isPhone) return;
      const ev = document.getElementById('sortEditView');
      if (!ev || !state().sortEditingId) return;
      if (window.innerHeight > window.innerWidth && (ev as any).__bracketActive) {
        // Rotated to portrait while bracket active — deactivate bracket, keep sort view
        (ev as any).__bracketActive = false;
        renderSortEditView(ev, state().sortEditingId!);
        const overlay = document.getElementById('sortRotateMsg');
        if (overlay) {
          overlay.classList.add('show');
          const dismiss = () => { overlay.classList.remove('show'); };
          overlay.addEventListener('click', dismiss, { once: true });
          setTimeout(dismiss, 4000);
        }
      }
    };
    window.addEventListener('resize', sortOrientHandler);
    (editView as any).__sortOrientHandler = sortOrientHandler;
  }
}

/**
 * REDRAW THE OPEN SHOOTING ORDER, WITHOUT CLOSING IT (#357).
 *
 * A pull used to close the order you were editing before rebuilding the project,
 * so anything that made a change — naming a break, moving one, making a group —
 * pushed, pulled, and threw you out of the order and into 3x2. Roman reported it
 * three times in three different words.
 *
 * The order does have to be redrawn after a rebuild, because the frames it lists
 * are new objects. Redrawing it is all that was ever needed.
 */
export function refreshOpenSortView(): void {
  const orderId = state().sortEditingId;
  if (!orderId) return;
  const el = document.getElementById('sortEditView');
  if (!el || el.style.display === 'none') return;
  // NOT WHILE A BREAK IS BEING NAMED (#496). A redraw arriving from a fetch
  // rebuilds every card, so the input being typed in is thrown away with the
  // typing — and on the iPad the body is held still while that input has the
  // keyboard, so the page was left stuck with nothing on screen to let go of
  // it. The fetch's work is not lost: the next redraw shows it.
  if (breakBeingNamed()) { trace('  not redrawing the order — a break is being named'); return; }
  // NOR WHILE SOMETHING IS BEING DRAGGED (#517). A redraw mid-drag takes the
  // card or break out of the page under the hand; its ghost then reads its
  // position as zero and jumps to the edge of the screen. Roman: the break,
  // grabbed on the grey part, "jumps to the side". The next redraw shows it.
  if (el.classList.contains('sort-dragging')) { trace('  not redrawing the order — something is being dragged'); return; }
  // NOR WHILE A BREAK OR A CARD IS BEING EDITED (Roman, 11 Nov: "while the
  // break is editable, don't reload the whole shooting order … wait until the
  // edits are done"). A sync landing in the middle redrew every card under
  // the hand. Each of the person's own taps — arrows, colour, DONE, a tap
  // outside — still draws what it changed, and DONE or the tap outside draws
  // the whole order, with whatever arrived meanwhile.
  if ((el as any).__activeBreakId != null || (el as any).__activeReorderFid != null) {
    trace('  not redrawing the order — a break or a card is being edited');
    return;
  }
  renderSortEditView(el, orderId);
}

/** Is the person typing a break's name right now? */
function breakBeingNamed(): boolean {
  const a = document.activeElement as HTMLElement | null;
  return !!a && a.classList.contains('sort-break-text');
}

/**
 * LET GO OF THE PAGE (#496). Naming a break on an iPad with a physical keyboard
 * holds the body still with position:fixed and lets go on blur. If the input
 * is removed by a redraw before it blurs, blur never comes and the page cannot
 * be moved again. So every redraw, and closing the order, lets go first.
 */
function unlockBodyAfterBreakRename(): void {
  if (document.body.style.position !== 'fixed') return;
  const lockY = Math.abs(parseInt(document.body.style.top || '0', 10));
  document.body.style.position = '';
  document.body.style.top = '';
  document.body.style.width = '';
  document.body.style.overflow = '';
  window.scrollTo(0, lockY);
}

/**
 * THE PICTURES ARE NOT WRITTEN INTO THE HTML (Roman, 11 Nov, his iPad: every
 * tap in a shooting order "takes time — it's not immediate"; on the Mac it
 * was fast).
 *
 * A card's HTML carried its three pictures as text — each one hundreds of
 * thousands of characters. To find out that 36 of 37 cards had NOT changed,
 * every redraw wrote all of that out, had the browser read it all back in,
 * and read it out once more per card to compare: megabytes, about a second on
 * an iPad, after every tap and every sync. The HTML now carries a short NAME
 * for each picture; the picture itself is handed to the few cards that are
 * actually new, after the comparison.
 *
 * The name changes when the picture does (its length and two samples of it),
 * so a card with a new picture still counts as changed.
 */
const _pictures = new Map<string, string>();
function pictureRef(kind: string, fid: number, src: string): string {
  const name = `${kind}${fid}:${src.length}:${src.slice(-28)}${src.slice(96, 112)}`.replace(/"/g, '');
  _pictures.set(name, src);
  return `data-fh-pic="${name}"`;
}
function handOutPictures(root: HTMLElement): void {
  root.querySelectorAll('img[data-fh-pic]').forEach((img) => {
    const im = img as HTMLImageElement;
    if (im.getAttribute('src')) return;             // a kept card already has it
    const src = _pictures.get(im.dataset.fhPic!);
    if (src) im.src = src;
  });
  _pictures.clear();
}

/**
 * Put `html` into `el`, but keep every card and break whose built HTML has
 * not changed since it was last built — THE NODE ITSELF, with the thumbnail
 * the raster step painted into it and with its buttons still wired.
 *
 * NOT A COPY ANY MORE (Roman, 11 Nov: "of course I want it as fast as
 * possible"). A kept card used to be cloned, so that wiring the events again
 * would not bind every button twice — and a clone carries its three pictures
 * along, to be read in once more: most of the 330 ms a redraw still took on
 * his iPad. Now the kept card stays the same card. It is marked as wired, and
 * the wiring (wireEditViewEvents) passes over what is inside it.
 *
 * Two things are still made anew every time, on purpose:
 *   · the card or break BEING EDITED — its drag is set up afresh on every
 *     redraw against the cards around it, and must not be set up twice;
 *   · everything, when the view shows another order: a kept card's buttons
 *     act on the order they were wired for.
 */
function reuseUnchangedItems(el: HTMLElement, html: string, orderId: string): void {
  const began = performance.now();
  const fresh = document.createElement('div');
  fresh.innerHTML = html;
  const keyOf = (n: Element): string | null =>
    (n as HTMLElement).dataset.sortFid ? `f:${(n as HTMLElement).dataset.sortFid}`
      : (n as HTMLElement).dataset.breakId ? `b:${(n as HTMLElement).dataset.breakId}` : null;
  const held = new Map<string, HTMLElement>();
  for (const n of el.querySelectorAll('.sort-card, .sort-break-card')) {
    const k = keyOf(n);
    if (k) held.set(k, n as HTMLElement);
  }
  let reused = 0;
  for (const n of Array.from(fresh.querySelectorAll('.sort-card, .sort-break-card'))) {
    const k = keyOf(n);
    const built = n.outerHTML;
    const old = k ? held.get(k) : undefined;
    const sameAsBefore = !!old && (old as any).__built === built && (old as any).__for === orderId;
    const beingEdited = n.classList.contains('sort-card-active') || n.classList.contains('sort-break-active');
    if (sameAsBefore && !beingEdited) {
      n.replaceWith(old!);                       // the card itself, still wired
      reused++;
    } else if (sameAsBefore) {
      const clone = old!.cloneNode(true) as HTMLElement;   // edited: fresh buttons, same thumbnail
      (clone as any).__built = built;
      (clone as any).__for = orderId;
      n.replaceWith(clone);
      reused++;
    } else {
      (n as any).__built = built;
      (n as any).__for = orderId;
    }
  }
  el.replaceChildren(...Array.from(fresh.childNodes));
  handOutPictures(el);
  if (reused) trace(`  order redrawn: ${reused} card(s) kept as they were · ${Math.round(performance.now() - began)} ms`);
}

/** Has this card or break already had its buttons wired (it was kept through
 *  a redraw)? Then nothing inside it is wired a second time. */
function alreadyWired(n: Element): boolean {
  return !!(n.closest('.sort-card, .sort-break-card') as any)?.__wired;
}

/** Whatever scrolls around this element — a column, or nothing (the window). */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = el.parentElement;
  while (node) {
    const how = getComputedStyle(node).overflowY;
    if ((how === 'auto' || how === 'scroll') && node.scrollHeight > node.clientHeight + 4) return node;
    node = node.parentElement;
  }
  return null;
}

function renderSortEditView(el: HTMLElement, orderId: string): void {
  // WHO DRAWS THE ORDER WHILE A BREAK IS BEING NAMED (10 Dec, Roman's iPad: "the
  // writing into the break didn't work, sometimes"; his log: the cursor went into
  // the name at 15:44:04, nothing was named, the order was drawn at 15:44:17 and
  // he tapped in again). A fetch is already kept from drawing then (#496); some
  // other caller is not. LOG ONLY — to see which, before anything is changed.
  if (breakBeingNamed()) {
    const who = new Error().stack?.split('\n').slice(2, 5).map((l) => l.trim().replace(/^at /, '').slice(0, 44)).join(' ← ') ?? '?';
    const a = document.activeElement as HTMLInputElement | null;
    trace(`  the order is drawn while a break is being named ("${a?.value ?? ''}"${a?.readOnly ? ', the field still read-only' : ''}) — asked by ${who}`);
  }
  unlockBodyAfterBreakRename();
  // (the space under the order while a break is named goes with the naming — a
  // redraw can take the field away without the field ever saying it was left)
  if (!breakBeingNamed()) el.style.paddingBottom = '';
  const s = state();

  let frames: Frame[];
  let order: SortOrder | null = null;
  let orderName: string;

  if (isStoryFlow(orderId)) {
    frames = getVisibleFrames();
    orderName = 'STORY FLOW';
  } else {
    order = s.sortOrders.find((o) => o.id === orderId) || null;
    if (!order) { closeSortMode(); return; }
    frames = getOrderedFrames(order);
    orderName = order.name;
  }

  // SAY WHAT THIS VIEW IS ABOUT TO SHOW (#400).
  //
  // Roman: frames he had just made are missing from the story flow and from a
  // shooting order until he draws on them — and still missing after a reload.
  // Reading the code says that cannot happen: the story flow lists
  // getVisibleFrames() with no filter of any kind, and 3x2 lists the same thing
  // and hides MORE (hidden frames), yet 3x2 shows them.
  //
  // So the reading is wrong somewhere. This says which list it is building, how
  // many frames it has, and which frames the project holds that did NOT make it
  // into that list — which is the answer, whatever it turns out to be.
  {
    const inProject = state().frames;
    const shown = new Set(frames.map((f) => f.id));
    const missing = inProject.filter((f) => !shown.has(f.id));
    const g = state().activeGroupId;
    const gName = g === null ? 'ALL' : (state().groups.find((x) => x.id === g)?.name ?? `group ${g}`);
    trace(`sort view: ${orderId} · in ${gName} · showing ${frames.length} of ${inProject.length}`
      + (missing.length
        ? ` · MISSING: ${missing.map((f) => `${f.label || f.id}${f.serverFrameId ? '' : ' (no id)'}${f.hidden ? ' (hidden)' : ''}`).join(', ')}`
        : ' · none missing'));
  }

  const activeReorderFid = (el as any).__activeReorderFid as number | null ?? null;
  // The frames the needs moved, still waiting to be looked at on THIS device.
  const waitingToBeSeen = isStoryFlow(orderId) ? new Set<number>() : framesWaitingToBeSeen(orderId);
  const activeBreakId = (el as any).__activeBreakId as string | null ?? null;
  const bracketActive = (el as any).__bracketActive as boolean ?? false;

  let html = `<div class="sort-edit-inner">`;

  // WHY THIS ORDER LOOKS DIFFERENT (#411).
  //
  // First thing in the view, above the header and the sorting sheet, so it is
  // read by somebody who only came in to LOOK and will never open EDIT.
  //
  // It follows the GREEN CARDS, not this particular opening — so it is still
  // there tomorrow if the shots have not been checked yet, and still there for
  // somebody who ticked "don't show this again" on the note. It goes when the
  // last DONE is pressed.
  if (waitingToBeSeen.size > 0) {
    html += `<div class="sort-resorted-note">Modified to match new criteria in NEEDS —`
          + ` ${waitingToBeSeen.size} shot${waitingToBeSeen.size === 1 ? '' : 's'} in green,`
          + ` press DONE on each when checked.</div>`;
  }

  // THE BAR SAYS WHICH GROUP, AS THE MENU DOES (10 Dec, Roman: "could the story
  // flow of a group not have the same '/ group' after the name in the text line
  // in the bar, like we have in the menu?" — "and yes" for shooting orders too).
  // Beside the name, not in it: the name of an order is still what is renamed.
  const inWhichGroup = ((): string => {
    if (order) return groupSuffix(order);
    const gid = storyFlowGroup(orderId) ?? s.activeGroupId ?? null;
    const g = gid == null ? null : s.groups.find((x) => x.id === gid);
    return g ? ` <span class="sort-dd-group">/ ${escH(g.name)}</span>` : '';
  })();

  // Header — breadcrumb + ADD BREAK button for custom orders
  // Name is always tappable to edit (independent of bracket state)
  html += `
    <div class="sort-edit-header">
      <div class="sort-edit-header-left">
        <span class="sort-edit-label">name:</span>
        <span class="sort-edit-sep">&rsaquo;</span>
        ${!isStoryFlow(orderId)
          ? `<span class="sort-edit-name-static" data-sort-namelabel="${orderId}">${orderName}</span>
             <input class="sort-edit-name sort-edit-name-hidden" value="${orderName}" data-sort-rename="${orderId}" />${inWhichGroup}`
          : `<span class="sort-edit-name-static">${orderName}</span>${inWhichGroup}`}
      </div>
      <div class="sort-edit-header-right">
        ${!isStoryFlow(orderId) ? (bracketActive
          ? `<div class="sort-edit-sort-wrap"><span class="sort-edit-sort-hint">sort frames by<br>bracket below</span><button class="sort-edit-rename-btn sort-edit-save-btn" data-sort-action="rename">SORT NOW</button></div>`
          : `<button class="sort-edit-rename-btn" data-sort-action="rename">EDIT ORDER</button>`)
        : ''}
        <button class="sort-edit-add-break-btn" data-sort-action="addbreak">ADD BREAK</button>
      </div>
    </div>`;

  // Bracket area — active (editable) or frozen (read-only after SORT NOW)
  // Restore persisted bracket from SortOrder if not already in DOM
  if (!(el as any).__bracketState && !isStoryFlow(orderId)) {
    const persistedOrder = order;
    if (persistedOrder?.bracketTree) {
      (el as any).__bracketState = { root: deserializeBracket(persistedOrder.bracketTree) };
      if (persistedOrder.sortedSnapshot && !(el as any).__sortedSnapshot) {
        (el as any).__sortedSnapshot = [...persistedOrder.sortedSnapshot];
      }
    }
  }
  const bracketState = (el as any).__bracketState as BracketState | undefined;
  if (bracketActive && !isStoryFlow(orderId)) {
    const allFrameIds = frames.map((f) => f.id);
    let bs = bracketState;
    if (!bs) {
      bs = { root: createEmptyNode(allFrameIds) };
      (el as any).__bracketState = bs;
    }
    // Auto-sync: add new frames, remove deleted ones
    syncBracketWithVisibleFrames(bs.root, allFrameIds);
    html += renderBracketArea(bs, orderId);
  } else if (bracketState && !bracketActive && !isStoryFlow(orderId)) {
    // Auto-sync frozen bracket too
    syncBracketWithVisibleFrames(bracketState.root, frames.map((f) => f.id));
    // Frozen bracket — show read-only after SORT NOW
    html += `<div class="sort-bracket-frozen">${renderBracketArea(bracketState, orderId)}</div>`;
  }

  // Frame sets — dimmed and non-interactive while bracket is active
  if (bracketActive) html += `<div class="sort-cards-dimmed">`;

  let orderIdx = 0;
  for (const f of frames) {
    // Check for breaks before this position
    const breaks = breaksForView(orderId, order);
    const breaksHere = breaks.filter((b) => b.position === orderIdx);
    for (const brk of breaksHere) {
      html += renderBreakCard(brk, activeBreakId, (el as any).__paletteBreakId ?? null);
    }

    html += renderFrameSetCard(f, orderIdx, activeReorderFid, waitingToBeSeen.has(f.id));
    orderIdx++;
  }

  // Trailing breaks
  {
    const breaks = breaksForView(orderId, order);
    const trailingBreaks = breaks.filter((b) => b.position >= orderIdx);
    for (const brk of trailingBreaks) {
      html += renderBreakCard(brk, activeBreakId, (el as any).__paletteBreakId ?? null);
    }
  }

  if (bracketActive) html += `</div>`;

  html += `</div>`;
  // NOTHING CHANGED, NOTHING REDRAWN (#517, Roman: "in the shooting order the
  // flashing was annoying"). The list was rebuilt from scratch on every action
  // AND on every sync — the pull after our own push too — even when the result
  // was the same list. The same words (and the same pill colours, which are
  // painted after the build) leave the screen exactly as it is.
  {
    const sortedForPills = isStoryFlow(orderId) ? null : s.sortOrders.find((o) => o.id === orderId);
    const signature = html + '\u0000' + JSON.stringify({
      waiting: [...waitingToBeSeen].sort(),
      canJudge: !!sortedForPills?.sortedSnapshot && !sheetChangedSinceSort(el),
      snapshot: sortedForPills?.sortedSnapshot ?? null,
      bracket: sortedForPills?.bracketTree ?? null,
    });
    if ((el as any).__lastDrawn === signature && el.childElementCount > 0) {
      trace('  not redrawing the order — nothing in it changed');
      return;
    }
    (el as any).__lastDrawn = signature;
  }
  // THE PAGE STAYS WHERE IT IS (#517, Roman by hand, 16 September). This
  // rebuilds the whole list, and the page landed wherever the new layout put
  // it — an arrow, a new break or DONE made it jump. The scroll position is
  // taken before and put back after, and once more on the next frame for the
  // thumbnails settling in. (First try held a NEIGHBOUR still, which nudged
  // the page by one card whenever the moved card swapped past it — Roman:
  // "still jumps a little bit up and down".)
  const scroller = scrollerOf(el);
  const wasAt = scroller ? scroller.scrollTop : window.scrollY;
  const putBack = () => {
    if (scroller) { if (scroller.scrollTop !== wasAt) scroller.scrollTop = wasAt; }
    else if (window.scrollY !== wasAt) window.scrollTo(0, wasAt);
  };
  // ONLY WHAT CHANGED IS BUILT (#517, Roman: "I did not change anything yet,
  // I just pressed a button"). Activating a card changes ONE card, and the
  // whole list of 44 was built again and every drawn thumbnail rasterised
  // again — placeholder first, picture a moment later: the millimetre jump.
  // A card or break whose built HTML is the same as last time is reused as it
  // stands, thumbnail included; only changed ones are made new.
  reuseUnchangedItems(el, html, orderId);
  putBack();
  requestAnimationFrame(putBack);

  // THE THREE STATES OF AN ICON (#427).
  //
  //   grey   the shot is in the box it belongs to, or among the leftover shots
  //   green  the app moved it there because its needs changed — not approved
  //   red    it sits OUTSIDE its box, because somebody moved it there
  //
  // Red is worked out fresh every time from where the shots actually sit
  // against the boxes, so putting a shot back in its box turns it grey again
  // with nothing to remember. Green IS remembered — it means "not looked at
  // yet" and has to survive leaving the order and coming back.
  {
    const bracketEl = el.querySelector('.sort-bracket-frozen') || el.querySelector('.sort-bracket');
    const order = isStoryFlow(orderId) ? null : s.sortOrders.find((o) => o.id === orderId);
    // …AND THE SAME HOLDS HERE (#444). This is the second place red is painted,
    // and #443 only gated the first. The sheet is written down on every change
    // while it is being built, so the moment a box was picked this render had a
    // sheet to compare the order against — and the order had not been sorted by
    // it yet, so half of it went red. Roman: "I'm doing boxes and suddenly red
    // frames appear." Red needs BOTH: the order has been sorted at least once,
    // and the sheet has not been touched since.
    const canJudge = !!order?.sortedSnapshot && !sheetChangedSinceSort(el);
    if (bracketEl && order?.bracketTree) {
      markOutOfBoxPills(bracketEl as HTMLElement, orderId, frames.map((f) => f.id),
                        waitingToBeSeen, canJudge);
    }
  }

  // Wire events
  wireEditViewEvents(el, orderId);

  // No auto-focus. Input is readonly in HTML; tap handler removes readonly + focuses with preventScroll.

  // Fill in sketch images that need rasterization (async, non-blocking)
  void fillRasterizedImages(el);

  // Sync header sticky top to sit right below the last visible bar
  syncSortHeaderTop();
}

/** A NEEDS or NOTES box opened from a frame-set card has been closed (Roman,
 *  11 Nov). The card shows the new text at once.
 *
 *  After NEEDS, a shooting order is asked again where its shots belong —
 *  straight away, by the same path as on opening the order: changed shots go
 *  green, the line on top says so.
 *
 *  WHERE THE PAGE ENDS UP (his rule, same day):
 *    · the order CHANGED → the top of the page, where the icon overview shows
 *      the green shot among the others;
 *    · nothing moved (the need plays no part in this order, or the shot was
 *      already in the right place) → exactly where it was, on the same shot;
 *    · NOTES → always exactly where it was. A note never moves anything.
 *
 *  STORY FLOW is never re-sorted. Rules that are being built in this view are
 *  left alone (the cards cannot be touched then anyway). */
function afterBoxClosed(el: HTMLElement, orderId: string, _fid: number, needsChanged: boolean): void {
  if (state().sortEditingId !== orderId) return;      // the view was left meanwhile
  const building = (el as any).__bracketActive || (el as any).__sheetTouched;
  const listOf = () => (state().sortOrders.find((o) => o.id === orderId)?.frameOrder ?? []).join(',');
  const was = listOf();
  const at = window.scrollY;
  let marked = 0;
  if (needsChanged && !building && !isStoryFlow(orderId)) {
    marked = resortToNeedsOnOpen(orderId);
    // Like opening the order: its rules are read afresh from what was just kept.
    (el as any).__bracketState = undefined;
    (el as any).__sortedSnapshot = undefined;
  }
  const orderChanged = listOf() !== was;
  renderSortEditView(el, orderId);
  showResortedNote(marked);
  if (orderChanged) {
    window.scrollTo(0, 0);
    trace(`sort by: needs changed from a card — the order changed (${marked} shot(s) green), page to the top`);
  } else if (Math.abs(window.scrollY - at) > 1) {
    window.scrollTo(window.scrollX, at);            // the redraw may not move the page
  }
}

function renderFrameSetCard(f: Frame, idx: number, activeReorderFid: number | null,
                            waiting = false): string {
  const s = state();
  // A frame the needs moved shows its arrows and DONE straight away, the same
  // controls a tapped card gets — so it can be nudged and confirmed in place.
  const isActive = activeReorderFid === f.id || waiting;
  const setup = f.setupId ? s.setups.find((su) => su.id === f.setupId) : null;
  const setupColor = setup ? SETUP_COLORS[setup.colorIndex]?.hex || '#999' : '';
  const setupName = setup ? setup.name : '';

  // Get first version image and first sketch image
  const verVersions = getStripVersions(f.id, 'ver');
  const sketchVersions = getStripVersions(f.id, 'floor');
  const verVer = verVersions?.[0];
  const verImg = verVer?.bgImage || '';
  const verHasStrokes = (verVer?.strokes || []).length > 0;
  const sketchVer = sketchVersions?.[0];
  const sketchImg = sketchVer?.bgImage || '';
  const sketchHasStrokes = versionHasContent(sketchVer) && (!sketchImg || (sketchVer?.strokes || []).length > 0);
  const mainHasStrokes = (f.strokes || []).length > 0;

  // THE DESCRIPTION, ALWAYS (Roman, 10 Nov — G12). This line used to show the
  // text WRITTEN ON the picture (WRITE) whenever there was one, and the
  // description only otherwise. The written text is already in the picture;
  // the line under it is for the shot's description.
  const descText = (f.textContent || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Parse label — number part vs extra text
  const labelParts = f.label.match(/^(\d+[A-Za-z]?\.?)\s*(.*)/);
  const labelNum = labelParts ? labelParts[1] : f.label;
  const labelExtra = labelParts ? labelParts[2] : '';

  // Needs info (simplified — show toggled-on items)
  const needsHtml = renderNeedsInfo(f.id);

  return `
    <div class="sort-card${isActive ? ' sort-card-active' : ''}${waiting ? ' sort-card-resorted' : ''}" data-sort-fid="${f.id}" data-sort-idx="${idx}">
      <div class="sort-card-grid">
        <div class="sort-card-col-num">
          <span class="sort-card-num">${labelNum}</span>
          ${labelExtra ? `<span class="sort-card-extra">${labelExtra}</span>` : ''}
          ${setupName ? `<span class="sort-card-pill" style="background:${setupColor}">${setupName}</span>` : ''}
        </div>
        <div class="sort-card-col-main">
          <div class="sort-card-main-img" ${mainHasStrokes ? `data-raster-main="${f.id}"` : ''}>
            ${f.src ? `<img ${pictureRef('m', f.id, f.src)} />` : mainHasStrokes ? `<div class="sort-card-empty sort-main-placeholder">MAIN</div>` : `<div class="sort-card-empty">MAIN</div>`}
          </div>
          <div class="sort-card-desc">${descText}</div>
        </div>
        <div class="sort-card-col-strips">
          <div class="sort-card-strip-img" ${verHasStrokes ? `data-raster-ver="${f.id}"` : ''}>
            ${verImg ? `<img ${pictureRef('v', f.id, verImg)} />` : verHasStrokes ? `<div class="sort-card-empty sort-ver-placeholder">VERSN</div>` : `<div class="sort-card-empty">VERSN</div>`}
          </div>
          <div class="sort-card-strip-img" ${sketchHasStrokes ? `data-sketch-fid="${f.id}"` : ''}>
            ${sketchImg ? `<img ${pictureRef('s', f.id, sketchImg)} />` : sketchHasStrokes ? `<div class="sort-card-empty sort-sketch-placeholder">SKETCH</div>` : `<div class="sort-card-empty">SKETCH</div>`}
          </div>
        </div>
        <div class="sort-card-col-needs">${needsHtml}</div>
        <div class="sort-card-col-arrows${isActive ? ' sort-col-active' : ''}">
          ${isActive
            ? `<span class="sort-arrow" data-sort-move="up" data-sort-fid="${f.id}">&#9650;</span>
               <span class="sort-done-btn" data-sort-deactivate="${f.id}">DONE</span>
               <span class="sort-arrow" data-sort-move="down" data-sort-fid="${f.id}">&#9660;</span>`
            : `<button class="sort-arrows-combined" data-sort-activate="${f.id}">
                 <span>&#9650;</span><span>&#9660;</span>
               </button>`
          }
        </div>
      </div>
    </div>`;
}

/** THE COLOURS A BREAK CAN HAVE (Roman, 11 Nov), in the order of the palette.
 *  The grey every break starts with is the last one, and is stored as "no
 *  colour". `light` says which way the text goes: dark on a light colour,
 *  white on a dark one — as on the swatches he sent. */
export const BREAK_COLORS: ReadonlyArray<{ hex: string; light: boolean }> = [
  { hex: '#D7E3EE', light: true },
  { hex: '#B9CBE0', light: true },
  { hex: '#D1E6DC', light: true },
  { hex: '#F8E8C7', light: true },
  { hex: '#FBD9A8', light: true },
  { hex: '#C9D8B4', light: true },
  { hex: '#A8C89B', light: true },
  { hex: '#D8B39C', light: true },
  { hex: '#C87963', light: false },
  { hex: '#B883A4', light: false },
  { hex: '#6D5F8C', light: false },
];
const BREAK_GREY = '#808080';
const breakColor = (brk: SortBreak) => BREAK_COLORS.find((c) => c.hex === brk.color) ?? null;
/** How a break is painted, for the exports: its fill, and whether the name on
 *  it is dark (a light colour) or white. Grey when it has no colour. */
export function breakPaint(brk: { color?: string }): { fill: string; light: boolean } {
  const c = BREAK_COLORS.find((x) => x.hex === brk.color);
  return c ? { fill: c.hex, light: c.light } : { fill: BREAK_GREY, light: false };
}

/** The palette row: the eleven colours and, last, the grey. `on` is the colour
 *  the break has now ('' for grey). */
function breakPaletteHTML(breakId: string, on: string): string {
  const swatch = (hex: string, value: string) =>
    `<button class="sort-break-swatch${on === value ? ' is-on' : ''}" data-break-color-set="${breakId}" data-color="${value}" style="background:${hex}"></button>`;
  return `<div class="sort-break-palette">${BREAK_COLORS.map((c) => swatch(c.hex, c.hex)).join('')}${swatch(BREAK_GREY, '')}</div>`;
}

function renderBreakCard(brk: SortBreak, activeBreakId: string | null, paletteFor: string | null = null): string {
  const isActive = activeBreakId === brk.id;
  const col = breakColor(brk);
  const palette = isActive && paletteFor === brk.id;
  return `
    <div class="sort-break-card${isActive ? ' sort-break-active' : ''}${col?.light ? ' sort-break-light' : ''}${palette ? ' sort-break-palette-open' : ''}" data-break-id="${brk.id}" data-break-color="${col?.hex ?? ''}"${col ? ` style="background:${col.hex};border-color:rgba(0,0,0,.25)"` : ''}>
      <input class="sort-break-text" value="${brk.text}" data-break-rename="${brk.id}" placeholder="BREAK NAME" readonly />
      <div class="sort-break-arrows${isActive ? ' sort-col-active' : ''}">
        ${isActive
          ? `<button class="sort-break-color-btn" data-break-color-open="${brk.id}">COLOR</button>
             <span class="sort-arrow sort-break-arrow" data-break-move="up" data-break-id="${brk.id}">&#9650;</span>
             <span class="sort-done-btn sort-break-done" data-break-deactivate="${brk.id}">DONE</span>
             <span class="sort-arrow sort-break-arrow" data-break-move="down" data-break-id="${brk.id}">&#9660;</span>
             <span class="sort-break-delete-btn" data-break-delete="${brk.id}">DEL</span>`
          : `<button class="sort-arrows-combined sort-break-combined" data-break-activate="${brk.id}">
               <span>&#9650;</span><span>&#9660;</span>
             </button>`
        }
      </div>
      ${palette ? breakPaletteHTML(brk.id, col?.hex ?? '') : ''}
    </div>`;
}

function renderNeedsInfo(fid: number): string {
  const s = state();
  // THE SHOT'S NOTE, ABOVE THE NEEDS (Roman, 10 + 11 Nov — G13): one block
  // across both columns, bold, all of it — the card grows with a long note.
  // Nothing when the shot has no note text.
  const note = (s.frameNotes[fid]?.noteText || '').trim();
  // The box is always there, one empty line high without a note (Roman, 11 Nov),
  // like the four blocks under it.
  const notesHtml = `<div class="sort-needs-notes" data-sort-open-notes="${fid}">${note
    ? escH(note).replace(/\n/g, '<br>')   // no "NOTES" in front of it (Roman, 11 Nov)
    : ''}</div>`;
  const frameNeeds = s.frameNeeds[fid] ?? { toggles: {}, counters: {} } as any;

  const defs = s.needDefinitions;
  const tabs = defs.tabs || [];
  if (tabs.length === 0) return notesHtml;

  // WHERE EACH BLOCK SITS (Roman, 11 Nov): left TALENTS over ART, right SHOOT
  // over GEAR — always, on every card, so the eye finds TALENTS in the same
  // place down the whole list. (Until now: the first half of the tabs left, the
  // second half right.) A tab the project added itself goes after them, left
  // and right in turn.
  const byId = (id: string) => tabs.filter((t) => t.id === id);
  const others = tabs.filter((t) => !['tab_talents', 'tab_art', 'tab_shoot', 'tab_gear'].includes(t.id));
  const col1Tabs = [...byId('tab_talents'), ...byId('tab_art'), ...others.filter((_, i) => i % 2 === 0)];
  const col2Tabs = [...byId('tab_shoot'), ...byId('tab_gear'), ...others.filter((_, i) => i % 2 === 1)];

  const renderColumn = (columnTabs: typeof tabs): string => {
    let out = '';
    for (const tab of columnTabs) {
      let lines = '';
      for (const table of tab.tables) {
        if (table.type === 'counter') {
          // Counter type — show total and breakdown
          const items: { name: string; count: number }[] = [];
          let total = 0;
          for (const item of table.items) {
            const count = frameNeeds.counters?.[item.id] || 0;
            if (count > 0) {
              items.push({ name: item.name, count });
              total += count;
            }
          }
          if (items.length > 0) {
            const breakdown = items.map((i) => `${i.count} ${i.name}`).join(' + ');
            lines += `<div class="sort-needs-line"><span class="sort-needs-cat-name">${table.name}</span>${total} (${breakdown})</div>`;
          }
        } else {
          // Toggle type — show comma-separated active items
          const onItems: string[] = [];
          for (const item of table.items) {
            if (frameNeeds.toggles?.[item.id]) {
              onItems.push(item.name);
            }
          }
          if (onItems.length > 0) {
            lines += `<div class="sort-needs-line"><span class="sort-needs-cat-name">${table.name}</span>${onItems.join(', ')}</div>`;
          }
        }
      }
      // One block per tab, on its own shade, so the blocks read apart. A tab
      // with nothing in it KEEPS ITS BOX, one empty line high (Roman, 11 Nov):
      // the four boxes stand in the same four places on every card.
      out += `<div class="sort-needs-block" data-sort-open-needs="${fid}" data-sort-needs-tab="${tab.id}">${lines}</div>`;
    }
    return out;
  };

  const col1Html = renderColumn(col1Tabs);
  const col2Html = renderColumn(col2Tabs);

  // Both columns always there, so a block never changes sides when the other
  // side is empty.
  let html = notesHtml + `<div class="sort-needs-cols">`;
  html += `<div class="sort-needs-col">${col1Html}</div>`;
  html += `<div class="sort-needs-col">${col2Html}</div>`;
  html += `</div>`;
  return html;
}

/** Async: rasterize images with stroke overlays for sort cards (MAIN, VERSN, SKETCH) */
async function fillRasterizedImages(el: HTMLElement): Promise<void> {
  const s = state();

  // MAIN frames with strokes — replace raw f.src or placeholder with composited image
  const mainContainers = el.querySelectorAll('[data-raster-main]');
  for (const container of Array.from(mainContainers)) {
    const fid = parseInt((container as HTMLElement).dataset.rasterMain!, 10);
    const f = s.frames.find((fr) => fr.id === fid);
    if (!f) continue;
    if ((container as HTMLElement).dataset.rastered) continue;   // reused as it was (#517)
    try {
      const canvas = await rasterizeMain(f, 1);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
      (container as HTMLElement).dataset.rastered = '1';
      const placeholder = container.querySelector('.sort-main-placeholder');
      const existingImg = container.querySelector('img');
      if (placeholder) {
        placeholder.remove();
        const img = document.createElement('img');
        img.src = dataUrl;
        container.appendChild(img);
      } else if (existingImg) {
        existingImg.src = dataUrl;
      }
    } catch { /* skip */ }
  }

  // VERSN with strokes — replace raw ver.bgImage or placeholder with composited image
  const verContainers = el.querySelectorAll('[data-raster-ver]');
  for (const container of Array.from(verContainers)) {
    const fid = parseInt((container as HTMLElement).dataset.rasterVer!, 10);
    const vers = getStripVersions(fid, 'ver');
    const ver = vers?.[0];
    const f = s.frames.find((fr) => fr.id === fid);
    if (!ver || !f) continue;
    if ((container as HTMLElement).dataset.rastered) continue;   // reused as it was (#517)
    try {
      const canvas = await rasterizeVersion(ver, f.cropW || 960, f.cropH || 540, 1);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
      (container as HTMLElement).dataset.rastered = '1';
      const placeholder = container.querySelector('.sort-ver-placeholder');
      const existingImg = container.querySelector('img');
      if (placeholder) {
        placeholder.remove();
        const img = document.createElement('img');
        img.src = dataUrl;
        container.appendChild(img);
      } else if (existingImg) {
        existingImg.src = dataUrl;
      }
    } catch { /* skip */ }
  }

  // SKETCH with strokes (stroke-only or bgImage+strokes)
  const sketchContainers = el.querySelectorAll('[data-sketch-fid]');
  for (const container of Array.from(sketchContainers)) {
    const fid = parseInt((container as HTMLElement).dataset.sketchFid!, 10);
    const f = s.frames.find((fr) => fr.id === fid);
    if (!f) continue;
    const vers = getStripVersions(fid, 'floor');
    const ver = vers?.[0];
    if (!ver) continue;
    if ((container as HTMLElement).dataset.rastered) continue;   // reused as it was (#517)
    try {
      const canvas = await rasterizeVersion(ver, f.cropW || 960, f.cropH || 540, 1);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
      (container as HTMLElement).dataset.rastered = '1';
      // If there's a placeholder (stroke-only), replace it; if there's an img (bgImage+strokes), update src
      const placeholder = container.querySelector('.sort-sketch-placeholder');
      const existingImg = container.querySelector('img');
      if (placeholder) {
        placeholder.remove();
        const img = document.createElement('img');
        img.src = dataUrl;
        container.appendChild(img);
      } else if (existingImg) {
        existingImg.src = dataUrl;
      }
    } catch { /* skip */ }
  }
}

// ─── Edit view event wiring ───────────────────────────────────────────

function wireEditViewEvents(el: HTMLElement, orderId: string): void {
  // A card kept through the redraw is the same card with the same buttons
  // (see reuseUnchangedItems): only what is NEW is wired here.
  const notYetWired = (selector: string): Element[] =>
    Array.from(el.querySelectorAll(selector)).filter((n) => !alreadyWired(n));
  // ─── Inline name editing (always available, independent of bracket) ───
  const nameLabel = el.querySelector('.sort-edit-name-static') as HTMLElement | null;
  const nameInput = el.querySelector('.sort-edit-name') as HTMLInputElement | null;
  if (nameLabel && nameInput && !isStoryFlow(orderId)) {
    const commitName = () => {
      const val = nameInput.value.trim();
      if (val && val !== nameLabel.textContent) {
        nameLabel.textContent = val;
        const s = state();
        const orders = s.sortOrders.map((o) =>
          o.id === orderId ? { ...o, name: val } : o
        );
        useStore.setState({ sortOrders: orders });
        bumpRenderTick();
        void flushSyncNow();
      }
      nameInput.classList.add('sort-edit-name-hidden');
      nameLabel.classList.remove('sort-edit-name-hidden');
    };
    const isPhoneName = Math.min(window.innerWidth, window.innerHeight) <= 430;
    const hasTouchName = navigator.maxTouchPoints > 0;

    const showNameInput = (e: Event) => {
      e.stopPropagation();
      nameLabel.classList.add('sort-edit-name-hidden');
      nameInput.classList.remove('sort-edit-name-hidden');

      if (isPhoneName) {
        nameInput.focus();
        nameInput.select();
      } else if (hasTouchName) {
        // iPad: prevent iOS scroll, focus manually without scrolling
        e.preventDefault();
        nameInput.focus({ preventScroll: true });
        nameInput.select();
        useStore.setState({ scrollHideGuard: Date.now() + 1200 });
        setTimeout(() => {
          const vv = window.visualViewport;
          if (!vv) return;
          const rect = nameInput.getBoundingClientRect();
          if (rect.bottom > vv.height) {
            useStore.setState({ scrollHideGuard: Date.now() + 800 });
            nameInput.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
          // Physical keyboard: NOTHING (#526). This header is sticky — it is on
          // screen wherever the page is. The old branch scrolled "to 25%" and
          // froze the page, and freezing the page un-sticks the header: it fell
          // back to its place at the top of the order, above the frozen
          // viewport. Roman: "the page scroll jumped to the top of the screen
          // and I could not see the field I'm typing in".
        }, 500);
      } else {
        nameInput.focus();
        nameInput.select();
      }
    };

    nameLabel.addEventListener('click', showNameInput);

    nameInput.addEventListener('blur', () => {
      // Unlock body if it was locked for physical keyboard
      if (document.body.style.position === 'fixed') {
        const lockY = Math.abs(parseInt(document.body.style.top || '0', 10));
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.width = '';
        document.body.style.overflow = '';
        window.scrollTo(0, lockY);
      }
      commitName();
    });
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); }
      if (e.key === 'Escape') { nameInput.value = nameLabel.textContent || ''; nameInput.blur(); }
    });
  }

  // ─── EDIT / SORT NOW button — toggles bracket area ───
  const renameBtn = el.querySelector('[data-sort-action="rename"]') as HTMLElement | null;
  if (renameBtn) {
    renameBtn.addEventListener('click', () => {
      const isSorting = renameBtn.textContent === 'SORT NOW';
      trace(isSorting ? `pressed SORT NOW on ${orderId}` : `pressed EDIT ORDER on ${orderId}`);
      if (isSorting) {
        const bracketState = (el as any).__bracketState as BracketState | undefined;
        const s = state();

        // SORT NOW APPLIES THE SHEET, THROUGH THE ONE FUNCTION THAT KNOWS THE
        // RULES (#445).
        //
        // This used to build the list itself, with none of the protections, and
        // it is what put two of Roman's shots in his order twice — `showing 57
        // of 55`. Its loop ended with a line that could only ever make the list
        // longer. See orderFromSheet, which every path now goes through.
        //
        // The "hybrid" that stood here has gone with it. It put shots the app
        // called "affected" back by their POSITION NUMBER — the rule we deleted.
        // Hand work is respected by leaving a shot alone, not by shuffling it
        // back afterwards; and SORT NOW is the user asking for the sheet
        // outright, the one moment the sheet wins over everything.
        let newFrameOrder: number[] | null = null;

        if (bracketState) {
          const sheetSays = flattenBracketOrder(bracketState.root);
          (el as any).__sortedSnapshot = sheetSays;
          // The sheet has now been applied, so red means something again (#443).
          (el as any).__sheetTouched = false;

          const order = s.sortOrders.find((o) => o.id === orderId);
          if (order) {
            const applied = orderFromSheet(
              order.frameOrder, sheetSays, getVisibleFrames().map((f) => f.id));
            if (applied.length !== order.frameOrder.length) {
              trace(`order "${order.name}": SORT NOW tidied the list`
                + ` ${order.frameOrder.length} → ${applied.length}`);
            }
            newFrameOrder = applied;
          }
        }

        // Clear pending state
        (el as any).__affectedNodes = undefined;

        const orders = s.sortOrders.map((o) => {
          if (o.id !== orderId) return o;
          const updated = { ...o };
          if (newFrameOrder) updated.frameOrder = newFrameOrder;
          return updated;
        });
        useStore.setState({ sortOrders: orders });
        if (bracketState) {
          persistBracketToOrder(orderId, bracketState, (el as any).__sortedSnapshot);
        }
        bumpRenderTick();

        // Freeze bracket (keep state, disable editing)
        (el as any).__bracketActive = false;
        void flushSyncNow();
        renderSortEditView(el, orderId);
      } else {
        // iPhone portrait: show rotate overlay instead of entering edit mode
        const isPhoneEdit = Math.min(window.innerWidth, window.innerHeight) <= 430;
        if (isPhoneEdit && window.innerHeight > window.innerWidth) {
          const overlay = document.getElementById('sortRotateMsg');
          if (overlay) {
            overlay.classList.add('show');
            const dismiss = () => { overlay.classList.remove('show'); };
            overlay.addEventListener('click', dismiss, { once: true });
            setTimeout(dismiss, 4000);
          }
          return;
        }
        // Enter edit mode.
        // EDIT ORDER IS A RESTART (#411). New rules are about to be built, so
        // whatever the needs moved a moment ago is beside the point — the green
        // marks go and nothing is left waiting to be checked.
        if (!isStoryFlow(orderId)) forgetAllWaiting(orderId);
        (el as any).__bracketActive = true;
        if ((el as any).__bracketState) {
          // Existing bracket in DOM — keep it, require confirmation before modifying
        } else {
          // Try to restore persisted bracket from SortOrder
          const order = state().sortOrders.find((o) => o.id === orderId);
          if (order?.bracketTree) {
            (el as any).__bracketState = { root: deserializeBracket(order.bracketTree) };
            (el as any).__sortedSnapshot = order.sortedSnapshot ? [...order.sortedSnapshot] : undefined;
          } else {
            // First time — fresh bracket
            (el as any).__sortedSnapshot = undefined;
          }
        }
        renderSortEditView(el, orderId);
        // Scroll to top so bracket area is visible
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }

  // Wire bracket events if bracket is visible
  const bracketEl = el.querySelector('.sort-bracket') as HTMLElement | null;
  if (bracketEl && (el as any).__bracketState) {
    wireBracketEvents(bracketEl, (el as any).__bracketState, orderId, el);
  }

  // Wire pill thumbnail tooltips (bracket + frozen bracket)
  const pillContainer = el.querySelector('.sort-bracket, .sort-bracket-frozen') as HTMLElement | null;
  if (pillContainer) {
    const s = state();
    const hasTouchPill = navigator.maxTouchPoints > 0;
    let activeThumb: HTMLElement | null = null;

    const removeThumb = () => {
      if (activeThumb) { activeThumb.remove(); activeThumb = null; }
    };

    const showThumb = (pill: HTMLElement) => {
      removeThumb();
      const fid = parseInt(pill.dataset.fid!, 10);
      const f = s.frames.find((fr) => fr.id === fid);
      if (!f || !f.src) return;

      // AND SAY WHY IT IS COLOURED (#436).
      //
      // The colour alone does not say what happened. Hovering already shows the
      // picture; this says, in the same colour, which of the two things it is —
      // so nobody has to remember what red means at seven in the morning.
      const wrap = document.createElement('span');
      wrap.className = 'sort-pill-thumb-wrap';
      const red = pill.classList.contains('sort-bracket-pill-moved');
      const green = pill.classList.contains('sort-bracket-pill-new');
      if (red || green) {
        const why = document.createElement('span');
        why.className = `sort-pill-why sort-pill-why-${red ? 'red' : 'green'}`;
        why.textContent = red
          ? 'You moved this shot manually to a new position, not matching the sort order'
          : "You changed the shot's NEEDS criteria, please confirm its new position";
        wrap.appendChild(why);
      }
      const img = document.createElement('img');
      img.src = f.src;
      wrap.appendChild(img);

      // Position above or below depending on space
      const rect = pill.getBoundingClientRect();
      wrap.classList.add(rect.top > 180 ? 'sort-pill-thumb-above' : 'sort-pill-thumb-below');
      pill.appendChild(wrap);
      activeThumb = wrap;
    };

    pillContainer.querySelectorAll('.sort-bracket-pill[data-fid]').forEach((pill) => {
      if (hasTouchPill) {
        pill.addEventListener('touchstart', (e) => {
          e.stopPropagation();
          if (activeThumb && activeThumb.parentElement === pill) {
            removeThumb();
          } else {
            showThumb(pill as HTMLElement);
          }
        }, { passive: true });
      } else {
        pill.addEventListener('mouseenter', () => showThumb(pill as HTMLElement));
        pill.addEventListener('mouseleave', removeThumb);
      }
    });

    // Dismiss on touch outside (iOS)
    if (hasTouchPill) {
      el.addEventListener('touchstart', (e) => {
        if (activeThumb && !(e.target as HTMLElement).closest('.sort-bracket-pill')) {
          removeThumb();
        }
      }, { passive: true });
    }
  }

  // Auto-deactivate active frame or break when tapping anywhere outside it
  const hasActiveFrame = (el as any).__activeReorderFid != null;
  const hasActiveBreak = (el as any).__activeBreakId != null;
  if (hasActiveFrame || hasActiveBreak) {
    el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-sort-action="addbreak"]')) return; // don't deactivate on ADD BREAK
      const activeEl = hasActiveFrame
        ? el.querySelector('.sort-card-active')
        : el.querySelector('.sort-break-active');
      if (activeEl && !activeEl.contains(target)) {
        (el as any).__activeReorderFid = null;
        (el as any).__activeBreakId = null;
        renderSortEditView(el, orderId);
      }
    });
  }

  // THE BOXES OPEN WHAT THEY SHOW (Roman, 11 Nov). A tap on the note opens the
  // shot's NOTES box, a tap on a needs block opens its NEEDS box on that
  // block's tab — the same two boxes 3x2 opens. A click, so a finger that
  // scrolls the page opens nothing. Not on a card that is being moved (arrows
  // and DONE showing): a slip of the finger must not pull you out of moving.
  notYetWired('[data-sort-open-notes], [data-sort-open-needs]').forEach((box) => {
    box.addEventListener('click', (e) => {
      const b = box as HTMLElement;
      if (b.closest('.sort-card-active')) return;
      // WHILE A BREAK (OR ANOTHER CARD) IS BEING EDITED, A TAP OUT HERE ONLY
      // ENDS THAT (Roman, 11 Nov): "a click outside the editable break has to
      // go out from its editing mode" — and must not open NEEDS on the way.
      // Nothing is stopped here, so the tap reaches the rule that ends it.
      if ((el as any).__activeBreakId != null || (el as any).__activeReorderFid != null) return;
      e.stopPropagation();
      const isNotes = b.dataset.sortOpenNotes !== undefined;
      const fid = parseInt((isNotes ? b.dataset.sortOpenNotes : b.dataset.sortOpenNeeds)!, 10);
      if (isNaN(fid)) return;
      const tabId = b.dataset.sortNeedsTab;
      void import('./overview').then(async (ov) => {
        // The box grows out of the box that was pressed, and shrinks back into
        // it — looked up afresh each time, the card may have been redrawn.
        const pressed = () => el.querySelector(`.sort-card[data-sort-fid="${fid}"] `
          + (isNotes ? '[data-sort-open-notes]' : `[data-sort-open-needs][data-sort-needs-tab="${tabId}"]`)) as HTMLElement | null;
        if (isNotes) { ov.openNotesModal(fid, () => afterBoxClosed(el, orderId, fid, false), pressed); return; }
        if (tabId) (await import('./needs')).ensureFrameNeeds(fid).activeTabId = tabId;
        // In a shooting order the closing box says what it is waiting for.
        ov.openNeedsModal(fid, () => afterBoxClosed(el, orderId, fid, true), pressed,
          isStoryFlow(orderId) ? undefined : 'Re-sorting…');
      });
    });
  });

  // Combined button — activate frame card for reordering (clears any active break)
  notYetWired('[data-sort-activate]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const fid = parseInt((btn as HTMLElement).dataset.sortActivate!, 10);
      (el as any).__activeReorderFid = fid;
      (el as any).__activeBreakId = null;
      renderSortEditView(el, orderId);
    });
  });

  // Arrow clicks — move frame up/down (only shown when active)
  notYetWired('.sort-arrow[data-sort-move]').forEach((arrow) => {
    arrow.addEventListener('click', (e) => {
      e.stopPropagation();
      const dir = (arrow as HTMLElement).dataset.sortMove!;
      const fid = parseInt((arrow as HTMLElement).dataset.sortFid!, 10);
      moveFrame(orderId, fid, dir as 'up' | 'down');
      renderSortEditView(el, orderId);
    });
  });

  // Done button on active frame card — sync when user finishes reordering
  // DONE has highest priority: always persist bracket + snapshot so reload restores this state.
  notYetWired('[data-sort-deactivate]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      // DONE on a green card means "I have seen where this landed" — the mark
      // goes, on this device. Pressed straight away it accepts what the boxes
      // decided; nudged with the arrows first, the frame is a hand move from
      // then on and no re-sort will touch it again unless ITS needs change.
      const doneFid = Number((btn as HTMLElement).dataset.sortDeactivate);
      if (!Number.isNaN(doneFid) && !isStoryFlow(orderId)) stopWaiting(orderId, doneFid);
      (el as any).__activeReorderFid = null;
      const bs = (el as any).__bracketState as BracketState | undefined;
      if (bs) {
        const snap = (el as any).__sortedSnapshot as number[] | undefined;
        persistBracketToOrder(orderId, bs, snap);
      }
      void flushSyncNow();
      renderSortEditView(el, orderId);
    });
  });

  // ─── Break events ───

  // ADD BREAK button in header
  el.querySelector('[data-sort-action="addbreak"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    addBreak(orderId, el);
    renderSortEditView(el, orderId);
  });

  // Break activate (combined arrows button)
  notYetWired('[data-break-activate]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const brkId = (btn as HTMLElement).dataset.breakActivate!;
      (el as any).__activeBreakId = brkId;
      (el as any).__activeReorderFid = null;
      renderSortEditView(el, orderId);
    });
  });

  // THE BREAK'S COLOUR (Roman, 11 Nov). The small round button left of the
  // arrows opens the palette, a row under the name; a colour closes it again.
  //
  // DONE ON THE CARD ITSELF, WITHOUT DRAWING THE ORDER AGAIN (same day, his
  // iPad: "you click, it takes time — it's not immediate"). Each tap redrew
  // all the cards of the order, about a second for 26 shots, to change one
  // colour. The card is repainted in place; the colour is kept and sent as
  // before, and the next full redraw finds the card already as it should be.
  const takeColour = (e: Event) => {
    e.stopPropagation();
    const sw = e.currentTarget as HTMLElement;
    const card = sw.closest('.sort-break-card') as HTMLElement | null;
    const hex = sw.dataset.color || '';
    const c = BREAK_COLORS.find((x) => x.hex === hex) ?? null;
    if (card) {
      card.style.background = c ? c.hex : '';
      card.style.borderColor = c ? 'rgba(0,0,0,.25)' : '';
      card.classList.toggle('sort-break-light', !!c?.light);
      card.classList.remove('sort-break-palette-open');
      card.dataset.breakColor = c?.hex ?? '';
      card.querySelector('.sort-break-palette')?.remove();
    }
    (el as any).__paletteBreakId = null;
    setBreakColor(orderId, sw.dataset.breakColorSet!, c?.hex ?? null);
  };
  notYetWired('[data-break-color-set]').forEach((sw) => sw.addEventListener('click', takeColour));
  notYetWired('[data-break-color-open]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = (btn as HTMLElement).dataset.breakColorOpen!;
      const card = (btn as HTMLElement).closest('.sort-break-card') as HTMLElement | null;
      if (!card) return;
      const open = card.querySelector('.sort-break-palette');
      if (open) {
        open.remove();
        card.classList.remove('sort-break-palette-open');
        (el as any).__paletteBreakId = null;
        return;
      }
      card.insertAdjacentHTML('beforeend', breakPaletteHTML(id, card.dataset.breakColor ?? ''));
      card.classList.add('sort-break-palette-open');
      (el as any).__paletteBreakId = id;
      card.querySelectorAll('[data-break-color-set]').forEach((sw) => sw.addEventListener('click', takeColour));
    });
  });

  // Break done button — sync when user finishes reordering break
  // DONE ACTS THE MOMENT THE FINGER TOUCHES IT (Roman, 11 Nov: "sometimes I just
  // have to tap DONE on a break twice"). While the name is being typed, the
  // tap first takes the cursor out of the field: the keyboard goes, the page
  // is let go and moves — and DONE is no longer under the finger when the tap
  // itself would land. The same thing the boxes had on 17 October. So DONE
  // does its work on the way DOWN: it keeps the name as typed, then closes.
  // The click stays for a keyboard's Enter and anything that sends no touch.
  notYetWired('[data-break-deactivate]').forEach((btn) => {
    let done = false;
    const finish = (e: Event) => {
      e.stopPropagation();
      if (done) return;
      done = true;
      const id = (btn as HTMLElement).dataset.breakDeactivate!;
      const field = (btn as HTMLElement).closest('.sort-break-card')?.querySelector('.sort-break-text') as HTMLInputElement | null;
      if (field) renameBreak(orderId, id, field.value);     // says nothing when the name is the same
      if (field && document.activeElement === field) field.blur();
      (el as any).__activeBreakId = null;
      void flushSyncNow();
      renderSortEditView(el, orderId);
    };
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); finish(e); });
    btn.addEventListener('click', finish);
  });

  // Break delete button
  notYetWired('[data-break-delete]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const brkId = (btn as HTMLElement).dataset.breakDelete!;
      deleteBreak(orderId, brkId);
      (el as any).__activeBreakId = null;
      renderSortEditView(el, orderId);
    });
  });

  // Break rename — input is always readonly in HTML to prevent iOS scroll-to-input.
  // Different handling per device:
  const isPhone = Math.min(window.innerWidth, window.innerHeight) <= 430;
  const hasTouchScreen = navigator.maxTouchPoints > 0;
  notYetWired('.sort-break-active .sort-break-text').forEach((input) => {
    const inp = input as HTMLInputElement;
    if (isPhone) {
      // iPhone: remove readonly on tap, let iOS handle focus + keyboard scroll naturally
      inp.addEventListener('touchstart', () => { inp.removeAttribute('readonly'); }, { passive: true });
      // When keyboard closes, slide break card to 25% from top of screen
      inp.addEventListener('blur', () => {
        const card = inp.closest('.sort-break-card');
        if (card) setTimeout(() => {
          const target = card.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.25;
          window.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
        }, 300);
      });
    } else if (hasTouchScreen) {
      // THE iPAD: THE CURSOR IS PUT IN AS THE FINGER LIFTS, WITH THE BREAK ALREADY
      // WHERE THE KEYBOARD WILL NOT COVER IT (10 Dec, Roman, in the App Store app:
      // "check the taps into break field" — and before, "I tapped like 3-5 times",
      // "the text field jumped off screen"). His log from the app shows both faults:
      //
      //   17:22:35  cursor went into input at 604–627 … and NO keyboard line from the
      //             shell at all; six seconds later "nothing was typed".
      //   17:22:43  cursor in, keyboard 422 px — and the field stands at -68: off the
      //             top of the screen.
      //
      // (1) The cursor was put in at the finger's FIRST TOUCH. iPadOS brings the
      // keyboard for a cursor the page sets itself only when a tap has really
      // happened — at the touch it sometimes did, sometimes not. And once the field
      // had the cursor without a keyboard, every further tap was taken for "placing
      // the cursor" and left alone: tap, tap, tap, nothing.
      // (2) Half a second later the page looked whether a keyboard had come, by a
      // measure the app shell never changes, concluded "a real keyboard is attached",
      // moved the break to a quarter from the top and held the page — on top of the
      // move iPadOS had already made for its keyboard. Twice moved: off the screen.
      //
      // Now: nothing at the touch. As the finger lifts from a tap, the break is
      // brought a quarter from the top FIRST (there is always room for that: the
      // order gets space below while a name is typed), then the cursor goes in.
      // The field is above any keyboard before the keyboard comes, so nobody has to
      // move it afterwards; and no guessing which keyboard it is. A real keyboard
      // attached is looked after by the rule every field on the page has
      // (keyboardRoom: the page is pinned when iPadOS says there is no room at all).
      // …AND A FIELD THAT IS STILL LOCKED NEVER KEEPS THE CURSOR (10 Dec, an hour
      // later, his log from the app again). Two taps took no typing, and both show
      // the same thing: the cursor went into the field a second BEFORE the tap this
      // code handled — put there by iPadOS itself, from a tap this code had let go
      // as "a drag" (the finger had slid more than 10 px; iPadOS still calls that a
      // tap). The field was locked then, so no keyboard; and the next tap found the
      // cursor already in, took it out and put it in again in one breath — which
      // iPadOS answers with no keyboard either. Every other tap in that log worked.
      //   · a tap is a tap up to 30 px of sliding, and without a remembered start;
      //   · a locked field that is handed the cursor gives it straight back, so
      //     that state cannot stand and the next tap starts clean.
      let down: { x: number; y: number } | null = null;
      inp.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        down = t ? { x: t.clientX, y: t.clientY } : null;
      }, { passive: true });
      inp.addEventListener('focus', () => {
        if (!inp.readOnly) return;
        trace('break name: the cursor was put into the locked field (not by a tap this code took) — given back, the next tap starts clean');
        inp.blur();
      });
      inp.addEventListener('touchend', (e) => {
        const t = e.changedTouches[0];
        const was = down; down = null;
        const slid = was && t ? Math.hypot(t.clientX - was.x, t.clientY - was.y) : 0;
        if (slid > 30) return;                               // a drag, not a tap
        // A TAP INTO A FIELD THAT IS BEING TYPED IN IS THE PERSON PLACING THE CURSOR
        // (#527) — left to iOS. Only when it really can be typed in.
        if (document.activeElement === inp && !inp.readOnly) return;
        e.preventDefault();
        inp.removeAttribute('readonly');
        el.style.paddingBottom = '70vh';                     // room to lift the last break of the order
        const card = (inp.closest('.sort-break-card') as HTMLElement | null) ?? inp;
        const top = card.getBoundingClientRect().top;
        const want = window.innerHeight * 0.25;
        useStore.setState({ scrollHideGuard: Date.now() + 1200 });
        if (top > want + 30) window.scrollBy(0, top - want);
        inp.focus({ preventScroll: true });
        trace(`break name: tapped (slid ${Math.round(slid)} px) — the break stood at ${Math.round(top)}, now at ${Math.round(card.getBoundingClientRect().top)} of ${window.innerHeight}; the cursor goes in as the finger lifts`);
      }, { passive: false });
      inp.addEventListener('blur', () => { el.style.paddingBottom = ''; unlockBodyAfterBreakRename(); });
    } else {
      // Desktop: just remove readonly on mousedown, native focus handles cursor position
      inp.addEventListener('mousedown', () => { inp.removeAttribute('readonly'); });
    }
  });
  notYetWired('.sort-break-text').forEach((input) => {
    // (log only, 10 Dec: does the typing arrive, and when does the cursor leave)
    let said = false;
    (input as HTMLInputElement).addEventListener('focus', () => { said = false; });
    (input as HTMLInputElement).addEventListener('input', () => { if (!said) { said = true; trace('break name: the first letter arrived'); } });
    (input as HTMLInputElement).addEventListener('blur', () => trace(`break name: the cursor left the field ("${(input as HTMLInputElement).value}"${said ? '' : ' — nothing was typed'})`));
    (input as HTMLInputElement).addEventListener('change', () => {
      const brkId = (input as HTMLElement).dataset.breakRename!;
      renameBreak(orderId, brkId, (input as HTMLInputElement).value);
    });
  });

  // Break move arrows
  notYetWired('.sort-arrow[data-break-move]').forEach((arrow) => {
    arrow.addEventListener('click', (e) => {
      e.stopPropagation();
      const dir = (arrow as HTMLElement).dataset.breakMove!;
      const brkId = (arrow as HTMLElement).dataset.breakId!;
      moveBreak(orderId, brkId, dir as 'up' | 'down');
      renderSortEditView(el, orderId);
    });
  });

  // Drag & drop
  el.querySelectorAll('.sort-card, .sort-break-card').forEach((c) => { (c as any).__wired = true; });

  setupDragAndDrop(el, orderId);
}

// ─── Reorder logic ────────────────────────────────────────────────────

function moveFrame(orderId: string, fid: number, dir: 'up' | 'down'): void {
  const s = state();
  if (isStoryFlow(orderId)) {
    // INSIDE A GROUP, THE STORY FLOW IS THE GROUP'S OWN ORDER (#512). This
    // moved the shot in the ALL list, and the group's view — which lists by
    // the group's order — drew the old place back: the arrows did nothing and
    // a drag snapped back. Roman, 14 September, iPad and desktop alike. The
    // card arrows in the main view already move within the group; same here.
    if (s.activeGroupId !== null) {
      if (!reorderFrameInGroup(fid, dir)) return;
      trace(`by hand: ${shotName(fid)} ${dir} in the group's story flow`);
      bumpRenderTick();
      void flushSyncNow();
      return;
    }
    // Move in actual frames array
    const frames = [...s.frames];
    const idx = frames.findIndex((f) => f.id === fid);
    if (idx < 0) return;
    const newIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (newIdx < 0 || newIdx >= frames.length) return;
    [frames[idx], frames[newIdx]] = [frames[newIdx], frames[idx]];
    useStore.setState({ frames });
    bumpRenderTick();
    void flushSyncNow();
    return;
  }
  const orders = s.sortOrders.map((o) => {
    if (o.id !== orderId) return o;
    const arr = [...o.frameOrder];
    const idx = arr.indexOf(fid);
    if (idx < 0) return o;
    const newIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (newIdx < 0 || newIdx >= arr.length) return o;
    [arr[idx], arr[newIdx]] = [arr[newIdx], arr[idx]];
    return { ...o, frameOrder: arr };
  });
  useStore.setState({ sortOrders: orders });
  const now = state().sortOrders.find((o) => o.id === orderId);
  if (now) trace(`by hand: ${shotName(fid)} ${dir} → place ${now.frameOrder.indexOf(fid) + 1}`);
  bumpRenderTick();
  void flushSyncNow();
}

function addBreak(orderId: string, editView: HTMLElement): void {
  const s = state();
  const breakId = `brk_${Date.now()}`;

  // Activate the new break for reordering
  (editView as any).__activeBreakId = breakId;
  (editView as any).__activeReorderFid = null;

  // Find the card closest to the viewport center — insert break there
  const viewMidY = window.innerHeight / 2;
  const cards = Array.from(editView.querySelectorAll('.sort-card')) as HTMLElement[];
  let position = Math.floor(cards.length / 2); // fallback
  let bestDist = Infinity;
  for (const card of cards) {
    const rect = card.getBoundingClientRect();
    const cardMid = rect.top + rect.height / 2;
    const dist = Math.abs(cardMid - viewMidY);
    if (dist < bestDist) {
      bestDist = dist;
      position = parseInt(card.dataset.sortIdx || '0', 10);
    }
  }

  // A STORY FLOW BREAK REMEMBERS WHICH FLOW IT WAS MADE IN (#493). A shooting
  // order's break does not need it — the order holds its own.
  const newBreak: SortBreak = isStoryFlow(orderId)
    ? { id: breakId, text: 'BREAK NAME', position, groupId: storyFlowGroup(orderId) }
    : { id: breakId, text: 'BREAK NAME', position };

  if (isStoryFlow(orderId)) {
    useStore.setState({ storyFlowBreaks: [...(s.storyFlowBreaks || []), newBreak] });
  } else {
    const order = s.sortOrders.find((o) => o.id === orderId);
    if (!order) return;
    const orders = s.sortOrders.map((o) =>
      o.id === orderId ? { ...o, breaks: [...o.breaks, newBreak] } : o
    );
    useStore.setState({ sortOrders: orders });
  }
  bumpRenderTick();
  void flushSyncNow();
}

/**
 * NAME A BREAK. Lifted out of the input's change handler (#496) so the
 * simulator can rename a break through the app's own path — a story flow's
 * break (the project's or a group's) or a shooting order's.
 */
/** Give a break a colour, or (null) the grey it started with. Written exactly
 *  as a new name is: into the story-flow break, or into the break inside its
 *  shooting order — so it is saved and sent the same way. */
export function setBreakColor(orderId: string, breakId: string, hex: string | null): void {
  const s = state();
  const known = BREAK_COLORS.some((c) => c.hex === hex) ? hex! : null;
  const dress = (b: SortBreak): SortBreak => {
    if (b.id !== breakId) return b;
    const { color: _was, ...rest } = b;
    return known ? { ...rest, color: known } : rest;
  };
  if (isStoryFlow(orderId)) {
    useStore.setState({ storyFlowBreaks: (s.storyFlowBreaks || []).map(dress) });
  } else {
    useStore.setState({
      sortOrders: s.sortOrders.map((o) => (o.id === orderId ? { ...o, breaks: o.breaks.map(dress) } : o)),
    });
  }
  trace(`break ${breakId.slice(0, 12)} colour ${known ?? 'grey'}`);
  bumpRenderTick();
  void flushSyncNow();
}

export function renameBreak(orderId: string, breakId: string, text: string): void {
  const s = state();
  // The same name again is no change: nothing written, nothing sent (DONE and
  // the field's own "changed" both come here for one edit).
  const was = (isStoryFlow(orderId) ? (s.storyFlowBreaks || [])
    : (s.sortOrders.find((o) => o.id === orderId)?.breaks ?? [])).find((b) => b.id === breakId);
  if (!was || was.text === text) return;
  if (isStoryFlow(orderId)) {
    const breaks = (s.storyFlowBreaks || []).map((b) =>
      b.id === breakId ? { ...b, text } : b
    );
    useStore.setState({ storyFlowBreaks: breaks });
  } else {
    const orders = s.sortOrders.map((o) => {
      if (o.id !== orderId) return o;
      return { ...o, breaks: o.breaks.map((b) => (b.id === breakId ? { ...b, text } : b)) };
    });
    useStore.setState({ sortOrders: orders });
  }
  trace(`break ${breakId.slice(0, 12)} named "${text}"`);
  bumpRenderTick();
  void flushSyncNow();
}

/** Put a break into a story flow — the project's (groupId null) or a group's —
 *  at a position, exactly as ADD BREAK does, minus finding the middle of the
 *  screen. Exported for the simulator (#496). */
export function addStoryFlowBreak(groupId: number | null, position: number, text: string): string {
  const s = state();
  const id = `brk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  useStore.setState({ storyFlowBreaks: [...(s.storyFlowBreaks || []), { id, text, position, groupId }] });
  bumpRenderTick();
  void flushSyncNow();
  return id;
}

function deleteBreak(orderId: string, breakId: string): void {
  const s = state();
  if (isStoryFlow(orderId)) {
    const breaks = (s.storyFlowBreaks || []).filter((b) => b.id !== breakId);
    useStore.setState({ storyFlowBreaks: breaks });
  } else {
    const orders = s.sortOrders.map((o) => {
      if (o.id !== orderId) return o;
      return { ...o, breaks: o.breaks.filter((b) => b.id !== breakId) };
    });
    useStore.setState({ sortOrders: orders });
  }
  bumpRenderTick();
  void flushSyncNow();
}

function moveBreak(orderId: string, breakId: string, dir: 'up' | 'down'): void {
  // ONE STEP: PAST THE BREAK NEXT TO IT, OR PAST A SHOT (10 Dec, Roman: "I could
  // not move the breaks in between each other"). It used to be "one shot earlier /
  // later" and nothing else, so two breaks before the same shot could never change
  // places. The rules are in breakOrder.ts; this view's breaks only — a shooting
  // order's own, or the story flow's of the group that is open.
  const s = state();
  const order = isStoryFlow(orderId) ? null : (s.sortOrders.find((o) => o.id === orderId) ?? null);
  if (!isStoryFlow(orderId) && !order) return;
  const mine = breaksForView(orderId, order);
  const last = order ? order.frameOrder.length : getVisibleFrames().length;
  const moved = stepBreak(mine, breakId, dir, last);
  if (moved.size === 0) return;
  const placed = (b: SortBreak): SortBreak => { const to = moved.get(b.id); return to ? { ...b, position: to.position, rank: to.rank } : b; };
  const ids = new Set(mine.map((b) => b.id));
  if (order) {
    useStore.setState({ sortOrders: s.sortOrders.map((o) => (o.id === orderId ? { ...o, breaks: o.breaks.map(placed) } : o)) });
  } else {
    useStore.setState({ storyFlowBreaks: (s.storyFlowBreaks || []).map((b) => (ids.has(b.id) ? placed(b) : b)) });
  }
  trace(`break ${breakId.slice(0, 12)} moved ${dir}: ${inOrder(mine.map(placed)).map((b) => `${b.id.slice(4, 10)}@${b.position}`).join(' ')}`);
  bumpRenderTick();
  void flushSyncNow();
}

// ─── Drag & drop (active card or break, with auto-scroll) ─────────────

function setupDragAndDrop(el: HTMLElement, orderId: string): void {
  // Find the active element — either a frame card or a break card
  const activeFrame = el.querySelector('.sort-card-active') as HTMLElement | null;
  const activeBreak = el.querySelector('.sort-break-active') as HTMLElement | null;
  const activeCard = activeFrame || activeBreak;
  if (!activeCard) return;

  const isBreakDrag = !!activeBreak;

  // All visual items (frame cards + break cards) in DOM order
  const allItems = Array.from(el.querySelectorAll('.sort-card, .sort-break-card')) as HTMLElement[];
  const activeItemIdx = allItems.indexOf(activeCard);
  if (activeItemIdx < 0) return;

  let startY = 0;
  let dragging = false;
  let dragClone: HTMLElement | null = null;
  let currentDropIdx = activeItemIdx;
  let lastMoveY = 0;
  let scrollRAF = 0;
  const itemDocMids: number[] = [];

  const EDGE_ZONE = 90;
  const SCROLL_SPEED = 8;

  const onStart = (clientY: number) => {
    startY = clientY;
    dragging = false;
    currentDropIdx = activeItemIdx;
    lastMoveY = clientY;

    const activeRect = activeCard.getBoundingClientRect();
    const draggedH = activeRect.height + 6;
    const cloneOffset = activeRect.height / 2;

    itemDocMids.length = 0;
    const sy = window.scrollY;
    for (const c of allItems) {
      const r = c.getBoundingClientRect();
      itemDocMids.push(r.top + sy + r.height / 2);
    }

    const shiftItems = (dropIdx: number) => {
      for (let i = 0; i < allItems.length; i++) {
        if (i === activeItemIdx) continue;
        let shift = 0;
        if (activeItemIdx < dropIdx) {
          if (i > activeItemIdx && i <= dropIdx) shift = -draggedH;
        } else if (activeItemIdx > dropIdx) {
          if (i >= dropIdx && i < activeItemIdx) shift = draggedH;
        }
        allItems[i].style.transform = shift ? `translateY(${shift}px)` : '';
      }
    };

    const updateDropIndex = () => {
      const touchDocY = lastMoveY + window.scrollY;
      let newDropIdx = activeItemIdx;

      // Scan downward: shift happens when finger passes each item's midpoint
      for (let i = activeItemIdx + 1; i < allItems.length; i++) {
        if (touchDocY >= itemDocMids[i]) {
          newDropIdx = i;
        } else {
          break;
        }
      }

      // Scan upward: only if we haven't moved down
      if (newDropIdx === activeItemIdx) {
        for (let i = activeItemIdx - 1; i >= 0; i--) {
          if (touchDocY < itemDocMids[i]) {
            newDropIdx = i;
          } else {
            break;
          }
        }
      }

      if (newDropIdx !== currentDropIdx) {
        currentDropIdx = newDropIdx;
        shiftItems(currentDropIdx);
      }
    };

    const autoScroll = () => {
      if (!dragging) return;
      const viewH = window.innerHeight;
      if (lastMoveY > viewH - EDGE_ZONE) {
        const intensity = Math.min((lastMoveY - (viewH - EDGE_ZONE)) / EDGE_ZONE, 1);
        window.scrollBy(0, Math.round(SCROLL_SPEED * intensity + 1));
        updateDropIndex();
      } else if (lastMoveY < EDGE_ZONE) {
        const intensity = Math.min((EDGE_ZONE - lastMoveY) / EDGE_ZONE, 1);
        window.scrollBy(0, -Math.round(SCROLL_SPEED * intensity + 1));
        updateDropIndex();
      }
      scrollRAF = requestAnimationFrame(autoScroll);
    };

    const onMove = (moveY: number) => {
      lastMoveY = moveY;
      if (!dragging && Math.abs(moveY - startY) > 10) {
        dragging = true;
        el.classList.add('sort-dragging');
        activeCard.classList.add('sort-card-dragging');
        dragClone = activeCard.cloneNode(true) as HTMLElement;
        dragClone.classList.add('sort-card-drag-clone');
        dragClone.style.position = 'fixed';
        dragClone.style.width = `${activeCard.offsetWidth}px`;
        dragClone.style.pointerEvents = 'none';
        dragClone.style.zIndex = '9999';
        // The column it came from, taken ONCE (#517): re-read on every move, it
        // read zero the moment the card was no longer on the page.
        dragClone.style.left = `${activeCard.getBoundingClientRect().left}px`;
        document.body.appendChild(dragClone);
        scrollRAF = requestAnimationFrame(autoScroll);
      }
      if (dragging && dragClone) {
        dragClone.style.top = `${moveY - cloneOffset}px`;
        updateDropIndex();
      }
    };

    const cleanup = () => {
      if (scrollRAF) { cancelAnimationFrame(scrollRAF); scrollRAF = 0; }
      document.removeEventListener('mousemove', mouseMove);
      document.removeEventListener('mouseup', mouseUp);
      document.removeEventListener('touchmove', touchMove);
      document.removeEventListener('touchend', touchEnd);
    };

    const onEnd = () => {
      for (const c of allItems) c.style.transform = '';
      cleanup();

      if (dragging) {
        el.classList.remove('sort-dragging');
        activeCard.classList.remove('sort-card-dragging');
        if (dragClone) { dragClone.remove(); dragClone = null; }

        if (currentDropIdx !== activeItemIdx) {
          // Build reordered visual list — source of truth for new arrangement
          const reordered = allItems.filter((_, i) => i !== activeItemIdx);
          reordered.splice(currentDropIdx, 0, activeCard);

          // Derive new frame order + new break positions from visual order
          const newFrameOrder: number[] = [];
          for (const item of reordered) {
            if (item.classList.contains('sort-card')) newFrameOrder.push(parseInt(item.dataset.sortFid!, 10));
          }
          // (each break: before which shot, AND which place among the breaks there —
          // a break can be dropped between two breaks now, 10 Dec)
          const newBreakPlaces = placesFromThePage(reordered
            .filter((item) => item.classList.contains('sort-card') || item.classList.contains('sort-break-card'))
            .map((item) => (item.classList.contains('sort-card') ? { shot: true as const } : { breakId: item.dataset.breakId! })));
          const dropped = <T extends SortBreak>(b: T): T => {
            const to = newBreakPlaces.get(b.id);
            return to ? { ...b, position: to.position, rank: to.rank } : b;
          };

          const s = state();
          if (isStoryFlow(orderId) && s.activeGroupId !== null) {
            // A GROUP'S STORY FLOW IS THE GROUP'S OWN ORDER (#512) — see
            // moveFrame above. The dragged cards take their new places within
            // the group's list; anything of the group not on screen keeps its slot.
            const group = s.groups.find((g) => g.id === s.activeGroupId);
            if (group) {
              const ids = [...group.frameIds];
              const visibleSet = new Set(newFrameOrder);
              const slots: number[] = [];
              for (let i = 0; i < ids.length; i++) if (visibleSet.has(ids[i])) slots.push(i);
              for (let i = 0; i < newFrameOrder.length && i < slots.length; i++) ids[slots[i]] = newFrameOrder[i];
              const newBreaks = (s.storyFlowBreaks || []).map(dropped);
              useStore.setState({
                groups: s.groups.map((g) => (g.id === group.id ? { ...g, frameIds: ids } : g)),
                storyFlowBreaks: newBreaks,
              });
              trace(`by hand: dragged in the group's story flow → ${ids.map(shotName).join(' ')}`);
            }
          } else if (isStoryFlow(orderId)) {
            // Rearrange visible frames within s.frames, preserving non-visible frame positions
            const frames = [...s.frames];
            const visibleSet = new Set(newFrameOrder);
            const visibleSlots: number[] = [];
            for (let i = 0; i < frames.length; i++) {
              if (visibleSet.has(frames[i].id)) visibleSlots.push(i);
            }
            const frameById = new Map(frames.map((f) => [f.id, f]));
            for (let i = 0; i < newFrameOrder.length; i++) {
              frames[visibleSlots[i]] = frameById.get(newFrameOrder[i])!;
            }
            // Update break positions
            const newBreaks = (s.storyFlowBreaks || []).map(dropped);
            useStore.setState({ frames, storyFlowBreaks: newBreaks });
          } else {
            const orders = s.sortOrders.map((o) => {
              if (o.id !== orderId) return o;
              const newBreaks = o.breaks.map(dropped);
              // A DRAG REARRANGES WHAT IS ON SCREEN AND NOTHING ELSE (#445).
              //
              // This used to replace the whole list with the cards it could see,
              // which silently DELETED every shot of the order that was not
              // being drawn — another group's shots, hidden ones — and wrote any
              // shot back twice if the list already held it twice. Same function
              // as SORT NOW, for the same three promises.
              const dragged = orderFromSheet(o.frameOrder, newFrameOrder, newFrameOrder);
              const before = o.frameOrder.filter((id) => dragged.includes(id));
              // THE SHOT THAT WAS IN THE HAND, not the first one whose place changed
              // (11 Nov: Roman dragged 3#1 one place up and the line said "dragged
              // 2" — the neighbour it had passed).
              const inHand = activeFrame ? parseInt(activeFrame.dataset.sortFid ?? '', 10) : NaN;
              const who = before.includes(inHand) && before.indexOf(inHand) !== dragged.indexOf(inHand)
                ? inHand : before.find((id, i) => dragged.indexOf(id) !== i);
              if (who !== undefined) {
                trace(`by hand: dragged ${shotName(who)}`
                  + ` from place ${before.indexOf(who) + 1} to ${dragged.indexOf(who) + 1}`);
              }
              return { ...o, breaks: newBreaks, frameOrder: dragged };
            });
            useStore.setState({ sortOrders: orders });
          }
          bumpRenderTick();
          void flushSyncNow();
        }
        renderSortEditView(el, orderId);
      }
    };

    const mouseMove = (e: MouseEvent) => onMove(e.clientY);
    const mouseUp = () => onEnd();
    const touchMove = (e: TouchEvent) => { e.preventDefault(); onMove(e.touches[0].clientY); };
    const touchEnd = () => onEnd();

    document.addEventListener('mousemove', mouseMove);
    document.addEventListener('mouseup', mouseUp);
    document.addEventListener('touchmove', touchMove, { passive: false });
    document.addEventListener('touchend', touchEnd);
  };

  activeCard.addEventListener('mousedown', (e) => {
    if ((e.target as HTMLElement).closest('.sort-arrow, .sort-done-btn, .sort-break-delete-btn, input')) return;
    // NOT THE BROWSER'S DRAG (#498). On the desktop, moving sideways over the
    // card's picture or text made Chrome start its own "drag this image" —
    // our mouse moves stopped arriving and the card "jumped out of the area".
    // Roman: up and down was fine, to the left it went. The card is ours.
    e.preventDefault();
    onStart(e.clientY);
  });
  activeCard.addEventListener('dragstart', (e) => e.preventDefault());
  activeCard.addEventListener('touchstart', (e) => {
    if ((e.target as HTMLElement).closest('.sort-arrow, .sort-done-btn, .sort-break-delete-btn, input')) return;
    onStart(e.touches[0].clientY);
  }, { passive: true });
}
