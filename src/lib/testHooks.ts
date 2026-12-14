// THE SIMULATOR'S HANDS (#309).
//
// A test that clicks pixels breaks every time a button moves, and one that
// re-implements what a button does is a copy that drifts from the app — which is
// exactly the weakness of the benches we already have: their "device" is my
// impression of the app, not the app.
//
// So the browser tests drive the REAL functions, the same ones the buttons call,
// through this one small door. Nothing here contains a rule or a decision: every
// function is a pass-through. If a test passes, it passed against the code that
// ships.
//
// The door only exists when it is asked for — `?fhtest=1` in the address — so a
// real user never has it. And it is deliberately tiny: anything that grows a
// decision of its own belongs in the app, where the app's own tests can see it.

import { useStore, bumpRenderTick, state } from '../store/state';
import type { SortOrder, StripType } from '../store/state';
import { getVisibleFrames, createGroup, enterGroup, reorderFrameInGroup, saveGroupEdit, deleteGroup, hideFrameInGroup, removeFrameFromGroup } from './groups';
import { newFrameId } from './ids';
import { ensureStripVersions, getStripVersions, setFrameStripLabel, setStripActiveTab, stripScrollId, moveStripVersion } from './helpers';
import { openFullscreen, closeFullscreen } from './fullscreen';
import { setViewMode, navigateStrip, syncCardHeights, syncCardHeightsTheOldWay } from './view';
import { openSortEditView, closeSortMode, openOrderView, addNewOrder, toggleSortDropdown, addStoryFlowBreak, renameBreak, deleteSortOrder } from './sortOrder';
import { toggleScribbleMode, attachScribbleOverlays } from './scribble';
import { trace } from './syncTrace';
import { startFromScratch, startPortrait, startFitting, handleFolderImages } from './files';
import { applyCustomise } from './customise';
import { pickDoubleVersion, openExportModal, openPptxModal, openImageExportModal, openPortraitExportModal, openPortraitImageExportModal, openFittingExportModal, openFittingImageExportModal } from './exports';
import { handlePDF } from './pdf';
import { deleteFrameForGood, handleMainAction, handleAction, renameFrame, hideFrame, unhideFrame } from './actions';
import { createSetup, handleSetupFrameClick, handleStripTagClick } from './setups';
import { renameNeedTab, renameNeedTable, renameNeedItem, ensureFrameNeeds } from './needs';
import { saveNow, showSaveToaster, carryOnAsNewProject, openCloudProjectById, beginNewProject, untouchedStrip, makeRestorePoint, listRestorePoints, restoreToPoint, deleteCloudProject, recoverCloudProject, saveRestorePoint, deleteRestorePoint, deleteCloudProjectNow, openProjectList, openAccountSettings, openForgotModal, openAccountModal } from './accountFlow';
import { storageState, showStorageFullNotice } from './storageMeter';
import { closePicts } from './picts';
import { flushSyncNow, markFrameDirty, getDirtyFrameIds, pullNow } from './currentProject';
import { openNeedsModal } from './overview';
import { stampChangedContent } from './changeStamps';
import { stampChangedSettings } from './projectSettings';
import { setProjectName, getCurrentProject, markSaveOffered } from './currentProject';

function on(): boolean {
  try {
    if (/fhtest=1/.test(location.search)) { localStorage.setItem('fh_test', '1'); return true; }
    return localStorage.getItem('fh_test') === '1';
  } catch { return false; }
}

/** Everything the browser tests are allowed to do, and nothing more. */
/** The card for a shot on the page, or a clear complaint. */
function mainCardOf(fid: number, index: number): HTMLElement {
  const card = document.querySelector(`#mainScroll .frame-card[data-mfid="${fid}"]`) as HTMLElement | null;
  if (!card) throw new Error(`shot ${index + 1} has no card on the page`);
  return card;
}
function needsCardOf(index: number): HTMLElement {
  const f = useStore.getState().frames[index];
  if (!f) throw new Error(`no frame at ${index}`);
  const card = document.querySelector(`#needsScroll .needs-card[data-needs-fid="${f.id}"]`) as HTMLElement | null;
  if (!card) throw new Error(`shot ${index + 1} has no needs card on the page`);
  return card;
}
/** The hide/delete box: choose DELETE, press OK, answer Yes to "are you sure". */
async function answerDeleteYes(): Promise<void> {
  await new Promise((r) => setTimeout(r, 50));
  const del = document.querySelector('#choiceContent [data-choice="delete"]') as HTMLElement | null;
  if (!del || !document.getElementById('choiceOk3')) throw new Error('the hide/delete choice did not open');
  del.click();
  await new Promise((r) => setTimeout(r, 50));
  (document.getElementById('choiceOk3') as HTMLElement | null)?.click();
  await new Promise((r) => setTimeout(r, 150));
  const yes = document.getElementById('confirmYes') as HTMLElement | null;
  if (!yes || document.getElementById('confirmModal')?.classList.contains('hidden')) throw new Error('the "are you sure" question did not open');
  yes.click();
  await new Promise((r) => setTimeout(r, 150));
}

function stripCardOf(fid: number, index: number, strip: StripType): HTMLElement {
  const card = document.querySelector(`#${stripScrollId(strip)} .frame-card[data-vfid="${fid}"]`) as HTMLElement | null;
  if (!card) throw new Error(`shot ${index + 1} has no ${strip} card on the page`);
  return card;
}

export interface WholeProject {
  name: string | null;
  kind: string;
  strips: string[];
  /** SHOT / NEEDS / NOTES — button and card label (#510). */
  columns: string[];
  shots: Array<{
    name: string; label: string; text: string; note: string; hidden: boolean;
    picture: boolean; strokes: number; scribbles: number; setup: string | null;
    needsOn: string[]; counters: Record<string, number>; noteCard: string;
    versions: Record<string, Array<{ label: string; stars: number; hidden: boolean; picture: boolean; strokes: number; note: string; tag: string | null }>>;
  }>;
  setups: Array<{ name: string; color: number }>;
  categories: string[];
  groups: Array<{ name: string; shots: string[]; hidden: string[] }>;
  orders: Array<{ name: string; group: string | null; shots: string[]; breaks: Array<{ text: string; position: number }> }>;
  storyBreaks: Array<{ text: string; position: number; group: string | null }>;
}

export interface TestDoor {
  /** A new project of `count` frames, named, exactly as the New Project modal
   *  makes one. Then the real save, which creates it on the server. */
  newProject(name: string, count: number): Promise<string | null>;
  /** Open a project the server already has — what the second device does, and
   *  what the project list does when you tap a name. */
  openProject(id: string): Promise<void>;
  /** LAZY LOADING (13 Nov): open and return the moment the person is in — the
   *  pictures still coming. */
  openProjectAndBeIn(id: string): Promise<void>;
  /** What is still to come for the open project, what the bar says (null = no
   *  bar), and how many previews stand in. */
  picturesStillToCome(): Promise<{ arriving: { done: number; total: number } | null; bar: string | null; standIns: number; mains: number[] }>;
  /** BUILD a project and stop there — no save, no server.
   *
   *  `newProject` saves as part of making one, so with no signal it waits for
   *  ever. This is the half before that: exactly what a person has on a plane
   *  after pressing NEW PROJECT. It exists so the simulator can ask the one
   *  question #489 turned on — do the shots of a project built with no signal
   *  have their permanent names, so an order made there has something to say. */
  buildProjectWithoutSaving(name: string, count: number): Promise<void>;
  // --- BIG DAY doors (#509) ---------------------------------------------------
  /** A new project of a KIND — landscape, portrait or fitting — with `count`
   *  shots, saved. The app's own start functions, then the same filling-in
   *  newProject does. Returns the cloud id. */
  newProjectOfKind(name: string, kind: 'landscape' | 'portrait' | 'fitting', count: number): Promise<string | null>;
  /** A new project from a real PDF (base64), through the app's own PDF import
   *  and the ADJUST window's APPLY. Returns the cloud id. */
  importPdfProject(name: string, base64: string): Promise<string | null>;
  /** A PDF picked that did not arrive: empty, or one that cannot be read (23 Nov). */
  pickPdfThatDidNotArrive(how: 'empty' | 'unreadable'): void;
  /** A new project from `count` pictures made on the spot, through the app's
   *  own folder import. Returns the cloud id. */
  /** (`names`: the file names the pictures arrive with — default shot_01.jpg, shot_02.jpg… — 19 Nov) */
  importPicturesProject(name: string, count: number, names?: string[]): Promise<string | null>;
  /** THE WHOLE PROJECT, FLAT — everything a person could see, in the order the
   *  screen shows it, with no private numbers in it. Two devices holding the
   *  same project must return the same thing. */
  whole(): WholeProject;
  /** Save the project that is open, making it on the server if it is not there
   *  yet — what the app's own autosave does a moment after you make one.
   *  `push` is flushSyncNow, which gives up in silence when there is no project
   *  on the server to flush TO, so it cannot stand in for this. */
  saveThisProject(): Promise<void>;
  saveAsNewProject(name: string): Promise<void>;
  /** Write under a frame, by its place on screen (0 = first). The same store
   *  write the text editor makes, followed by the same stamping the autosave
   *  does — so the change carries an honest time. */
  writeUnder(index: number, text: string): void;
  /** Move a frame from one place to another. The arrangement is one item now
   *  (#294), so this is simply the order of the frames. */
  moveFrame(from: number, to: number): void;
  /** Rename a NEEDS category by its place in the list. */
  renameCategory(index: number, name: string): void;
  /** Rename a column inside a category, as clicking its heading does (#388). */
  renameNeedTable(tableId: string, name: string): void;
  /** Rename one item inside a column, as clicking its name does (#388). */
  renameNeedItem(tableId: string, itemId: string, name: string): void;
  /** Every column heading in a category, as they read on screen. */
  needTables(categoryIndex: number): string[];
  /** Every item name inside one column. */
  needItems(tableId: string): string[];
  /** Press NEW on a frame, as the button does. Returns the new frame's id (#392). */
  newFrameAfter(frameIndex: number): number;
  /** Rename a strip, as renaming a version does (#392). */
  renameOpenProject(name: string): void;
  /** Shots of a camera series as the open camera files them — on the device, with their note, on no card (18 Nov). */
  leaveASeriesBehind(frameIndex: number, strip: StripType, fromMain: boolean, pictures: string[]): Promise<string[]>;
  /** What the device notes about camera series that have not landed (18 Nov). */
  seriesNotes(): Array<{ fid: number; strip: string; names: number; landed: boolean }>;
  renameStrip(strip: StripType, label: string): void;
  /** What that strip's versions are called. */
  stripName(strip: StripType): string;
  /** Rename a frame, as tapping its label does (#392). */
  renameFrame(frameIndex: number, label: string): void;
  /** A frame's label found by its own id. null when there is no such frame. */
  frameLabelById(id: number): string | null;
  /** Rename a frame by its own id. */
  renameFrameById(id: number, label: string): void;
  /** A frame's label, as it reads on the card. */
  frameLabel(frameIndex: number): string;
  /** Every card the open sort view is showing (#400). */
  sortViewFrames(): string[];
  /** Open the big NEEDS card over 3x2, as tapping the needs area does (#391). */
  openNeedsCard(frameIndex: number): void;
  /** Show a tab on a frame's needs card, as tapping the tab does (#390). */
  openNeedsTab(frameIndex: number, tabId: string): void;
  /** Which tab that card is showing. */
  needsTab(frameIndex: number): string | null;
  /** Delete a frame for good, by its place on screen. The same function the
   *  DELETE choice calls, tombstones and all — not a copy of it. */
  deleteFrame(index: number): void;
  /** HIDE / UN-HIDE a frame by its place in the list — the app's own hideFrame/unhideFrame (#509). */
  hideFrame(index: number): void;
  unhideFrame(index: number): void;
  /** MOVE a shot one place with the app's own arrow: press to arm, press to
   *  move, then DONE — the three presses a person makes (#509). */
  moveShot(index: number, direction: 'up' | 'down', steps?: number): void;
  /** The app's private id of the shot at this place — for finding its box on the page. */
  frameIdAt(index: number): number;
  /** Press PIC/TXT on a shot — the app's own toggle that shows the text box under it. */
  pressPicTxt(index: number): void;
  /** PART 3 DOORS (#509) — every one presses the app's own button or answers
   *  its own dialog; none of them writes into the store by hand. */
  /** PART 4 DOORS (#509): needs and notes, through their own buttons and boxes. */
  /** Menu > Customise > Save, with these six names — the app's own save (#510). */
  customise(values: import('./customise').CustomiseValues): void;
  /** The strip buttons' names of the project that is open (26 Oct). */
  stripButtonNames(): string[];
  /** Press NEEDS / NOTES in the view bar if that column is not showing. */
  showNeeds(): void;
  showNotes(): void;
  /** The rows made level the old way and the new way: the same to the letter? and how long each took. */
  heightsOldVsNew(): { cards: number; same: boolean; firstDifference: string | null; oldMs: number; newMs: number; needs: boolean; notes: boolean; strips: string };
  /** The needs, as defined: every category, its columns and their items, with ids. */
  needsLayout(): Array<{ id: string; name: string; tables: Array<{ id: string; name: string; type: string; items: Array<{ id: string; name: string }> }> }>;
  /** Press a category tab on a shot's needs card. */
  pressNeedsTab(index: number, tabId: string): void;
  /** Press a toggle dot on a shot's needs card. */
  pressNeed(index: number, itemId: string): void;
  /** Type a number into a counter on a shot's needs card. */
  setNeedCounter(index: number, itemId: string, n: number): void;
  /** Type into a shot's note card and leave it. */
  typeNote(index: number, text: string): void;
  /** PART 7 (#513): open an export window the way the menu does and press its
   *  GO — the app's own modal and its own button; the file leaves as a download. */
  exportVia(kind: 'pdf' | 'pptx' | 'images' | 'portrait-pdf' | 'portrait-pptx' | 'portrait-images'
    | 'fitting-pdf' | 'fitting-pptx' | 'fitting-images'): void;
  /** 30 Oct: which version "Main Frame + One Selected Strip Frame" picks for
   *  shot i in each of its four modes (labels, or "none"). */
  doublePick(i: number, strip: string): { v1: string; last: string; starred: string; tagged: string };
  /** Opens the PDF export box as Menu → Export → PDF does (30 Nov). */
  openPdfExportBox(): Promise<void>;
  /** Star (1) or unstar (0) version vi of shot i's strip — the plain data, for tests. */
  setVersionStar(i: number, strip: string, vi: number, on: boolean): void;
  /** PART 9 (#515): restore points, delete and recover — the app's own functions. */
  makeRestorePoint(): Promise<void>;
  restorePoints(): Promise<Array<{ id: string; created_at: number; reason?: string; label?: string | null }>>;
  /** SAVE RESTORE POINT with a name, as the button in the Restore modal does (#523). */
  saveRestorePoint(label: string): Promise<void>;
  /** ...and delete a saved one, as its ✕ does. */
  deleteRestorePoint(id: string): Promise<void>;
  restoreTo(snapshotId: string): Promise<void>;
  /** Delete the OPEN project (the list's Delete after its confirms). */
  deleteThisProject(): Promise<void>;
  /** Recover a deleted project by id (the list's Recover after its confirm). */
  recoverProject(projectId: string): Promise<void>;
  /** DELETE NOW by id (the list's Delete now after its confirm) (#533). */
  deleteProjectNow(projectId: string): Promise<void>;
  /** The storage meter as the app holds it (#533). */
  storage(): { figure: { used: number; limit: number } | null; full: boolean; noticedStep: number };
  /** Show the STORAGE FULL notice again, so every button on it can be pressed (11 Nov). */
  storageFullNotice(): void;
  /** The device's save: pictures inside it (must be 0), named by it, on the device; and what reading it gives against the live project (12 Nov). */
  deviceSaveShape(): Promise<{ insideTheSave: number; namedByTheSave: number; onTheDevice: number; readBack: number; readBackLengths: number; live: number; liveLengths: number }>;
  /** The names in the list of device copies and the names in the store — they must agree (12 Nov). */
  copyListAndStore(): Promise<{ list: string[]; store: string[] }>;
  /** Close the LIBRARY if it is open (11 Nov). */
  closeLibrary(): void;
  /** Close the device's two databases the way iOS does behind the app (11 Nov). */
  closeDeviceStores(): Promise<void>;
  /** The shot names in the save on this device, read fresh (11 Nov). */
  deviceSaveLabels(): Promise<string[]>;
  /** Can the preview store still be written and read? (11 Nov) */
  previewStoreWorks(): Promise<boolean>;
  /** Open the project list (the OPEN button) — resolves when it closes (#533). */
  openProjectList(): Promise<void>;
  /** The start box (Load PDF / Images / 16×9 / 9x16 / Open Project), as Menu → New Project shows it; a choice does nothing here. */
  openStartBox(): void;
  /** Open the account settings box (22 Sept). */
  openAccountSettings(): Promise<void>;
  /** Open the forgot-password box, exactly as the link in the sign-in box
   *  does (9 Oct). The box does the asking and the sending itself. */
  openForgotBox(): void;
  /** Open the Create account / Sign in box, as the ACCOUNT menu does (9 Oct).
   *  Fires and forgets: the box stays until something in it is pressed. */
  openAccountBox(): void;
  /** Strip the settings memory from the local save — a save from before the
   *  memory existed, or one that lost it (22 Sept). Reload afterwards. */
  forgetSettingsMemoryInSave(): Promise<number>;
  /** Delete a shooting order — the confirm's Yes (#513). */
  deleteOrder(orderIndex: number): void;
  /** PART 5 DOORS (#513): groups, through the app's own functions. */
  /** The editor's Save on an existing group: name and shots (by place in ALL). */
  editGroup(groupId: number, name: string, frameIndexes: number[]): void;
  /** The editor's Delete. */
  deleteGroup(groupId: number): void;
  /** Hide a shot inside the OPEN group (place = in the group's list). */
  hideInGroup(frameIndex: number): void;
  /** Take a shot out of the OPEN group (place = in the group's list); it stays in ALL. */
  removeFromGroup(frameIndex: number): void;
  /** DRAG a card in the OPEN sort view from one place to another — the real
   *  mouse sequence on the real cards. */
  dragInSortView(fromIndex: number, toIndex: number): Promise<void>;
  /** Press the ▲/▼ arrow on a card in the OPEN sort view (story flow or order),
   *  as a person does — the sort view's own arrow, not the card's (#512). */
  pressSortArrow(frameIndex: number, direction: 'up' | 'down'): void;
  /** Press the strip's own button (ANGLE, SKETCH…) if that strip is not on
   *  the page yet — a person does the same before working on it. */
  showStrip(strip: StripType): void;
  /** Press UPLOAD on the main card ('main') or on a strip card. The file
   *  chooser then opens; the test hands it a picture. */
  pressUpload(index: number, strip: 'main' | StripType): void;
  /** Press the star on a strip card's version. */
  pressStar(index: number, strip: StripType, versionIndex: number): void;
  /** Press + on a strip card — a new, empty version. */
  pressNewVersion(index: number, strip: StripType): void;
  /** Choose HIDE for a version: the card's own clear/delete choice, answered. */
  hideVersion(index: number, strip: StripType, versionIndex: number): Promise<void>;
  /** Choose DELETE for a version, and answer Yes to "are you sure" (13 Oct). */
  deleteVersion(index: number, strip: StripType, versionIndex: number): Promise<void>;
  /** Cross-swipe the MAIN card until it shows that VERSN version (30 Nov) — the
   *  app's own function behind the swipe and the arrows; the simulator cannot
   *  build a finger. Needs the MAIN view. */
  crossShow(index: number, versionIndex: number): void;
  /** Press the real HIDE button on the cross-swiped MAIN card, choose DELETE, say Yes. */
  deleteOnMainCard(index: number): Promise<void>;
  /** Open the big view WITH ITS BUTTONS (Load, DRAW, CAM, WRITE, Hide) — as
   *  tapping a 3x2 card does. `openBigView` opens the draw-only one. */
  openBigViewWithButtons(frameIndex: number, strip: StripType, versionIndex: number): void;
  /** Press the real Hide button in the open big view, choose DELETE, say Yes. */
  deleteInBigView(): Promise<void>;
  /** Move the version on show one place (#531) — the overview's ◀ ▶, the app's own path. */
  moveVersion(index: number, strip: StripType, versionIndex: number, dir: 'left' | 'right'): void;
  /** A project made here and NOT saved — the state the save reminder is for (10 Nov). */
  newUnsavedProject(count: number): Promise<void>;
  /** The save reminder's clock has run out, now (10 Nov). */
  fireSaveReminder(): void;
  /** Ask about a new version now, as if `build` were the one running (10 Nov). */
  askForUpdate(build: string): Promise<void>;
  /** Read update-rules.json (the switch) now, as if `build` were running (19 Nov). */
  readTheSwitch(build: string): Promise<void>;
  /** WRITE on the main card ('main') or TEXT on a strip card's version — the
   *  app's own text box, filled and OK'd. */
  writeOnCard(index: number, strip: 'main' | StripType, versionIndex: number, text: string): Promise<void>;
  /** COPY on a version's card, and PASTE on a shot's own card (answering the "override?" question with yes) — 13 Dec. */
  copyVersion(index: number, strip: StripType, versionIndex: number): void;
  pasteOnMain(index: number): Promise<void>;
  /** PASTE on a shot's own card and leave the "override?" question open; then answer it. */
  pressPasteOnMain(index: number): void;
  answerOverride(yes: boolean): Promise<void>;
  /** The size of the picture on a shot's own card, or null. */
  mainPictureSize(index: number): Promise<{ w: number; h: number } | null>;
  /** Open the WRITE box and leave it open (17 Oct: a fetch may land while it
   *  is). finishWriteBox types and presses OK. textOnCard reads what the card
   *  carries now. */
  /** The picture on a version, measured: width, height, size in MB (23 Oct,
   *  PHONE CAM). Null when there is none. */
  pictureSize(index: number, strip: StripType, versionIndex: number): Promise<{ w: number; h: number; mb: number; frame: number } | null>;
  /** The camera choice, as the panel sets it. */
  setCamChoice(mode: 'fh' | 'phone', framelineLater: boolean): void;
  openWriteBox(index: number, strip: 'main' | StripType, versionIndex: number): void;
  finishWriteBox(text: string): Promise<void>;
  textOnCard(index: number, strip: 'main' | StripType, versionIndex: number): string;
  /** Make a setup, exactly as the CREATE button does. Returns its id. */
  newSetup(name: string, colorIndex?: number): string;

  // --- setups on frames and versions (#375) --------------------------------

  /** Put the currently chosen setup on a frame, as tapping the frame in SETUPS
   *  mode does. Choosing which setup is active is part of it. */
  putSetupOnFrame(frameIndex: number, setupId: string): void;
  /** Leave SETUPS mode, as pressing the SETUPS button does. The strips are
   *  locked while the setup bar is open, so a person closes it first. */
  leaveSetups(): void;

  /** Tag a version with the frame's setup, as tapping its TAG pill does. */
  tagVersion(frameIndex: number, strip?: StripType, versionIndex?: number): void;

  /** What the version's tag says now: 'none', or the name of the setup whose
   *  colour it is wearing. This is what the person actually sees. */
  versionTag(frameIndex: number, strip?: StripType, versionIndex?: number): string;
  /** Put a break in the STORY FLOW at a place in the frame order (#337). With a
   *  group id it is that group's story flow's break (#494/#496). */
  addStoryBreak(position: number, text: string, groupId?: number | null): string;
  /** Name a break, as typing in its box does. orderId is the story flow
   *  ('__storyflow__' or '__storyflow__:<group>') or a shooting order's id. */
  renameBreak(orderId: string, breakId: string, text: string): void;

  // --- shooting orders -----------------------------------------------------
  // An order is ONE settings item, breaks and all (see projectSettings, where
  // each order is pushed whole under `sortOrder:<id>`). So two devices editing
  // the same order do not merge — the later one wins entire. These doors exist
  // to prove that is what actually happens, and that nothing else is dragged
  // down with it.

  /** Press + ADD ORDER. The order holds every frame the view is showing, which
   *  inside a group means that group's frames. Returns its id. */
  newSortOrder(name?: string): string;
  // --- groups and the orders made inside them (#382) ------------------------
  /** Make a group holding the frames at these positions. Returns its id. */
  makeGroup(name: string, frameIndexes: number[]): number;
  /** Go into a group, or back to ALL with null — the sidebar's own call. */
  enterGroup(groupId: number | null): void;
  /** Move a shot UP or DOWN inside the group that is open — which is what
   *  dragging a card does when you are inside a group, and it reorders the
   *  GROUP's own list, not the storyboard (groups.ts, actions.ts). That list is
   *  written in this device's private numbers, so it is the story flow inside a
   *  group and it has to travel by name like everything else (#489). */
  moveInGroup(frameIndex: number, direction: 'up' | 'down'): boolean;
  /** Which group the view is in, null for ALL. */
  whichGroup(): number | null;
  /** The group name as it reads in the view bar, or null if it is not there. */
  groupLabelOnScreen(): string | null;
  /** Choose an order from the SORT BY menu, as clicking its line does. */
  pickOrder(orderIndex: number): void;
  /** Choose a story flow line: null for the project's, or a group's id. */
  pickStoryFlow(groupId: number | null): void;
  /** Each line of the SORT BY menu as text, e.g. "SHOOTING ORDER 2 / KITCHEN". */
  sortMenuLines(): string[];
  // THE ORDER IS NAMED, NOT COUNTED (9 Oct). Each of these three takes either
  // the order's NAME — which is what a test should give whenever it knows one,
  // because a place in the list can stop meaning what it meant a moment ago —
  // or, for the simple one-order case, its place.
  /** Move a frame inside an order — the drag in the sort edit view. */
  moveInOrder(which: number | string, from: number, to: number): void;
  /** ADD BREAK, at a place in the order. Returns the break's id. */
  addBreak(which: number | string, position: number, text: string): string;
  /** Drag a break to a different place. */
  moveBreak(which: number | string, breakIndex: number, toPosition: number): void;
  // --- the pen (#356) ------------------------------------------------------
  // Roman's report: "the moment you draw it disappears". Every guess I made
  // about it was a guess, because nothing in the simulator could hold a pencil.
  // These two doors are what let a test draw a real stroke on the real canvas,
  // through the app's own drawing code, and then ask the PROJECT whether the
  // stroke is actually in it.
  //
  // Nothing here decides anything. It opens the version the way the DRAW button
  // does, and it moves a finger across the canvas the way a finger does. Every
  // rule about what a stroke is, where it is kept and when it counts as unsent
  // belongs to the app.

  /** Draw one stroke on a version, and say how many strokes that version then
   *  holds. Opens the real fullscreen drawing view, dispatches real pointer
   *  events on the real canvas, and closes it again. */
  drawOnVersion(frameIndex: number, strip?: StripType, versionIndex?: number): Promise<number>;
  /** ONE STROKE INTO THE BIG VIEW THAT IS ALREADY OPEN (13 Oct) — no opening,
   *  no closing: what a person does who left the view open. */
  strokeInOpenBigView(frameIndex: number, strip: StripType, versionIndex: number): number;
  /** Open the big view in draw mode and LEAVE IT OPEN. */
  openBigView(frameIndex: number, strip: StripType, versionIndex: number): void;
  /** Close the big view and wait until it is gone. */
  closeBigView(): Promise<void>;

  /** How many strokes the PROJECT holds for that version — read from the store,
   *  not from the screen, so a test cannot be fooled by a stale picture. */
  strokeCount(frameIndex: number, strip?: StripType, versionIndex?: number): number;
  /** Each line's height on the picture, in tenths, in the order the project holds them. */
  strokeHeights(frameIndex: number, strip?: StripType, versionIndex?: number): number[];

  /** WHAT THE CARD IS SHOWING (#356). The other half of the question, and the
   *  half every test so far was blind to: 'main', or 'ver 2' and so on. Roman's
   *  drawings were never lost — the card simply stopped showing the version they
   *  were on, which to the person holding the iPad is the same thing. */
  cardShowing(frameIndex: number): string;

  /** Which view the app is in: 'grid3x2', 'main', 'overview'… */
  viewMode(): string;
  /** Which camera a tap on CAM would open now: 'fh' or 'phone' (24 Nov). */
  camModeNow(): Promise<string>;

  /** WHERE THE PAGE IS (#363). How far down whatever is scrolling right now.
   *  A test can watch this across an action and insist it did not move. */
  scrollPosition(): number;

  /** Scroll the page, as a finger does. */
  scrollTo(y: number): void;

  /** WHICH thing is doing the scrolling — so a test can say what it measured
   *  instead of me assuming (#363). */
  scrollerName(): string;

  /** Cross-swipe a card to its version, as a finger across the canvas does. */
  swipeCard(frameIndex: number): void;

  /** Press one of the view buttons. The app's own function, so the rule about
   *  what a view change does to the screen is the app's, not a copy. */
  setView(mode: string): void;

  /** Open a shooting order for editing, as tapping its name does (#357). */
  openOrder(orderIndex: number): void;

  /** Which shooting order is open for editing, or null. This is the thing a
   *  pull was quietly closing — and being thrown out of it is what put Roman
   *  back in 3x2 while he was naming a break. */
  orderBeingEdited(): string | null;

  /** Close it, as pressing done does. Fetching held while it was open catches
   *  up now (#380). */
  closeOrder(): void;
  openStoryFlow(): void;
  /** The device's own numbers of the shots, in order (10 Dec: a kept shot keeps its number). */
  frameNumbers(): number[];

  /** LOOK at a strip, as showing it on screen does (#358). Nothing is created
   *  by a person here — this is only the app preparing the strip to be drawn. */
  lookAtStrip(frameIndex: number, strip: StripType): void;

  /** The version tabs on a frame, as they read on screen: ['v1', 'v2'…]. */
  versionLabels(frameIndex: number, strip?: StripType): string[];

  // --- the flash (#360) ----------------------------------------------------

  /** Put a picture on a version, as loading one from the camera roll does. */
  putPicture(frameIndex: number, dataUrl: string): void;

  /** Is the card's canvas showing NOTHING at this instant? This is how a test
   *  sees the flash: watch it across a sync, and it must never be blank. */
  cardIsBlank(frameIndex: number, strip?: StripType, versionIndex?: number): boolean;

  // --- scribble (#361) -----------------------------------------------------

  /** Turn the pencil on or off, as the toolbar button does. */
  setScribbleMode(on: boolean): void;

  /** Draw one scribble stroke across a card, with real pointer events on the
   *  real overlay. Returns how many scribble strokes that frame then holds. */
  scribbleOn(frameIndex: number): number;

  /** The same stroke, but held open: put the pen down and move it, and stop.
   *  Whatever happens next — a sync, a redraw — happens with the pen down, which
   *  is the state nothing in the app currently knows about. */
  scribbleStart(frameIndex: number): void;
  /** Lift the pen. Returns how many strokes the frame then holds. */
  scribbleEnd(frameIndex: number): number;

  /** How many scribble strokes a frame holds. */
  scribbleCount(frameIndex: number): number;
  /** The scribble surface as it lies now (13 Dec): how many points it has, where on
   *  the 3x2 page it starts, how much of the page it covers, and the page's height. */
  scribbleSurface(): { points: number; width: number; height: number; top: number; covers: number; page: number } | null;
  /** Is there ink on the scribble surface at this place on a shot's card (0..1 across, 0..1 down)? */
  scribbleInkAt(frameIndex: number, dx: number, dy: number): boolean;
  /** One line with the pencil from a place on one card to a place on another. */
  scribbleAcross(fromIndex: number, toIndex: number): void;

  /** A quick small mark — a tick, a short dash — made with a finger. Fast, and
   *  it never gets far from where it started, which is what the app measures. */
  scribbleQuickTick(frameIndex: number): void;

  /** How far the frame's last scribble stroke travels, as a share of the card.
   *  A real mark has a span. A dot has none. */
  lastScribbleSpan(frameIndex: number): number;

  /** Send whatever is unsent, now, without waiting for the debounce. */
  push(): Promise<void>;
  /** Start a fetch and do not wait for it, so a project can be opened while
   *  the answer is still in the air (#425). */
  startPullWithoutWaiting(): void;
  /** What is on screen, in order, as plain facts a test can compare. */
  /** WAVE THE SAVE REMINDER AWAY (12 Oct): what pressing LATER on the reminder
   *  does — after it, an unnamed project goes up as "Untitled …" by itself. */
  waveSaveReminderAway(): void;
  /** THE DEVICE COPIES the project list would show (12 Oct): every unsent copy
   *  on this device that is neither archived nor deleted — name and whether it
   *  is parked (its project gone from the server). */
  deviceCopies(): Promise<Array<{ name: string | null; projectId: string | null; parked: boolean }>>;
  read(): {
    projectId: string | null;
    projectName: string | null;
    frames: Array<{ id: string; serverFrameId?: string; label: string; text: string }>;
    categories: string[];
    setups: string[];
    storyBreaks: Array<{ id: string; text: string; position: number; groupId: number | null }>;
    unsent: string[];
    /** Every group, its shots written as LABELS — same reason as the orders. */
    groups: Array<{ id: number; name: string; frames: string[]; hidden: string[] }>;
    orders: Array<{
      id: string;
      name: string;
      /** The frame LABELS in this order, not the internal numbers — a test that
       *  compares numbers compares things the two devices never agreed on. */
      frames: string[];
      breaks: Array<{ id: string; text: string; position: number }>;
    }>;
  };
}

/**
 * Whichever column or page is doing the scrolling right now (#363).
 *
 * Asked by MEASURING rather than by guessing from the view: the first attempt
 * named the column it thought was scrolling, set a position on it, and got
 * nothing — because in that view the whole window scrolls, not the column. So
 * this looks for something that is actually taller than its own frame, and
 * settles for the window if nothing is.
 */
function whatIsScrolling(): HTMLElement | null {
  const ids = ['overviewScroll', 'mainScroll', 'versionsScroll', 'floorScroll', 'refsScroll'];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el && el.scrollHeight > el.clientHeight + 4) return el;
  }
  const doc = document.scrollingElement as HTMLElement | null;
  if (doc && doc.scrollHeight > doc.clientHeight + 4) return doc;
  return null;
}

/** Where to put the pen for a given frame's card, on whichever scribble layer is
 *  on the page RIGHT NOW. Looked up fresh every time on purpose (#361). */
function scribbleAim(frameIndex: number): {
  cvs: HTMLCanvasElement;
  at: (dx: number, dy: number) => PointerEventInit;
} {
  const f = useStore.getState().frames[frameIndex];
  if (!f) throw new Error(`no frame at ${frameIndex}`);
  const card = document.querySelector(`.grid3x2-card-wrap[data-g3fid="${f.id}"]`) as HTMLElement | null;
  if (!card) throw new Error(`frame ${frameIndex} has no card in the 3x2 grid — `
    + `the pencil only exists there`);
  const cvs = document.querySelector('.scribble-page-canvas') as HTMLCanvasElement | null;
  if (!cvs) throw new Error('the scribble layer is not on the page');
  const r = card.getBoundingClientRect();
  return {
    cvs,
    at: (dx: number, dy: number) => ({
      clientX: r.left + r.width * dx,
      clientY: r.top + r.height * dy,
      bubbles: true,
      pointerId: 1,
      pointerType: 'pen',
      isPrimary: true,
    }),
  };
}

/**
 * Change one shooting order in place, then stamp it — every order door goes
 * through here so none of them can forget the "when".
 *
 * NAME IT, DON'T COUNT IT (9 Oct, run 346).
 *
 * This used to take only a PLACE IN THE LIST — "the third order" — and write
 * to whatever sat there. In run 346 the iPad asked for its break and its shot
 * move in the barn's order and both landed in the ALL order instead: the place
 * had stopped meaning what the test read a moment earlier. Nothing was lost,
 * but the simulator had quietly written somewhere nobody asked for.
 *
 * The app itself never does this — ADD BREAK finds the order by its own
 * identity, never by counting. So a name may be given here, and a name is
 * what every test that knows one gives. An index still works for the simple
 * case of a single order, and a name that is not there says so loudly rather
 * than writing next door.
 */
function findOrder(which: number | string): { order: SortOrder; index: number } {
  const all = useStore.getState().sortOrders;
  if (typeof which === 'string') {
    const index = all.findIndex((o) => o.name === which);
    if (index < 0) {
      throw new Error(`no shooting order called "${which}" — there are: `
        + (all.map((o) => `"${o.name}"`).join(', ') || '(none)'));
    }
    return { order: all[index], index };
  }
  const order = all[which];
  if (!order) throw new Error(`no shooting order at ${which} — there are ${all.length}`);
  return { order, index: which };
}

function editOrder(which: number | string, change: (o: SortOrder) => SortOrder): void {
  const { index } = findOrder(which);
  const s = useStore.getState();
  useStore.setState({
    sortOrders: s.sortOrders.map((o, i) => (i === index ? change(o) : o)),
  } as never);
  stampChangedSettings(getCurrentProject().projectId);
  (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
}

/**
 * WATCH WHO SENDS A CARD BACK TO THE MAIN FRAME (#368).
 *
 * Only with the test door open, so a real user never has this.
 *
 * Four explanations have been ruled out by tracing: the close sets the card
 * correctly and the project has not been replaced; the rebuild says it never
 * moved a card; and at the last instant before the rebuild the card is ALREADY
 * back on the main frame. So the write happens somewhere nobody has looked, and
 * naming suspects has cost four runs.
 *
 * This wraps the map itself and says who wrote what, from where. The map is
 * replaced wholesale on every pull, so it is re-wrapped whenever that happens.
 */
function watchWhoMovesCards(): void {
  let wrapped: object | null = null;
  const wrap = () => {
    const s = useStore.getState() as unknown as { crossCompare: Record<number, number> };
    const live = s.crossCompare;
    if (!live || live === wrapped) return;
    const spy = new Proxy(live, {
      set(target, prop, value) {
        const who = new Error().stack?.split('\n')[2]?.trim().replace(/^at /, '') ?? '?';
        trace(`card ${String(prop)} → ${String(value)}   (${who.slice(0, 70)})`);
        return Reflect.set(target, prop, value);
      },
    });
    wrapped = spy;
    useStore.setState({ crossCompare: spy, stripCrossCompare: {
      ...(useStore.getState() as never as { stripCrossCompare: Record<string, unknown> }).stripCrossCompare,
      ver: spy,
    } } as never);
  };
  wrap();
  setInterval(wrap, 200);
}

export function installTestDoor(): void {
  if (!on()) return;
  // watchWhoMovesCards() is deliberately NOT called: it replaces the map it is
  // watching, which is the very thing being investigated, so it changes the
  // answer. It stays for the next time a card moves for no visible reason —
  // useful, but only with that in mind.
  void watchWhoMovesCards;

  const door: TestDoor = {
    async newProject(name, count) {
      // THE APP'S OWN PATH (#423). This used to call startFromScratch, which
      // leaves the app pointing at the project that was open — so saveNow()
      // wrote into it instead of making a new one, and every test that made two
      // projects was quietly working on one.
      await beginNewProject();
      startFromScratch();
      // startFromScratch makes one frame; add the rest the same way the store holds them
      const first = useStore.getState().frames[0];
      if (!first) return null;
      // EVERY SHOT GETS ITS OWN NAME, AS THE APP GIVES THEM (#491).
      //
      // These were made with `serverFrameId: undefined`, from before #405 gave a
      // shot its name at birth. After #489 finished that job, exactly ONE shot
      // here had a name — the one startFromScratch makes — so the first save
      // wrote an arrangement naming one shot out of eight. Every device that
      // opened the project then "repaired" it, and the repairs fought each
      // other. Three attempts were spent on that fight before Roman said the
      // thing that ended it: the list can never be short. It cannot — in the
      // app. It could only be short here.
      //
      // The door is not the app, and when it drifts it invents faults.
      const extra = Array.from({ length: Math.max(0, count - 1) }, (_, i) => ({
        ...first,
        id: first.id + i + 1,
        label: String(i + 2),
        serverFrameId: newFrameId(),
        serverMainVersionId: undefined,
      }));
      // AND THE NEXT FREE NUMBER MOVES PAST THEM (#509). Without this the app's
      // own NEW handed out numbers already in use, and a shot vanished under
      // the new one. The app never gets here on its own — only this door did.
      useStore.setState({ frames: [first, ...extra], nextId: first.id + extra.length + 1 } as never);
      setProjectName(name);
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
      await saveNow();
      return getCurrentProject().projectId;
    },

    // (the tests written before lazy loading take "open" to mean "everything
    // is there": this door waits for the pictures too; openProjectAndBeIn does not)
    async openProject(id) {
      await openCloudProjectById(id);
      const { picturesArriving } = await import('./lazyPictures');
      for (let i = 0; i < 1200 && picturesArriving(); i++) await new Promise((r) => setTimeout(r, 100));
    },
    async openProjectAndBeIn(id) { await openCloudProjectById(id); },
    async picturesStillToCome() {
      const m = await import('./lazyPictures');
      const a = m.picturesArriving();
      const bar = document.getElementById('picturesBar');
      return { arriving: a, bar: bar ? (bar.textContent ?? '') : null, standIns: m.standInCount(), mains: useStore.getState().frames.map((f) => (f.src ? f.src.length : 0)) };
    },

    async buildProjectWithoutSaving(name, count) {
      await beginNewProject();
      startFromScratch();
      const first = useStore.getState().frames[0];
      if (!first) return;
      const extra = Array.from({ length: Math.max(0, count - 1) }, (_, i) => ({
        ...first,
        id: first.id + i + 1,
        label: String(i + 2),
        // A SHOT OF ITS OWN, WITH ITS OWN NAME. Copying `first` would copy its
        // name too, and eight shots sharing one name is not the app.
        serverFrameId: newFrameId(),
        serverMainVersionId: undefined,
      }));
      // AND THE NEXT FREE NUMBER MOVES PAST THEM (#509). Without this the app's
      // own NEW handed out numbers already in use, and a shot vanished under
      // the new one. The app never gets here on its own — only this door did.
      useStore.setState({ frames: [first, ...extra], nextId: first.id + extra.length + 1 } as never);
      setProjectName(name);
      // Nobody works behind the project list: the person closed it.
      document.getElementById('projectListModal')?.classList.add('hidden');
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
    },

    async newProjectOfKind(name, kind, count) {
      await beginNewProject();
      if (kind === 'portrait') startPortrait();
      else if (kind === 'fitting') startFitting();
      else startFromScratch();
      const first = useStore.getState().frames[0];
      if (!first) return null;
      const extra = Array.from({ length: Math.max(0, count - 1) }, (_, i) => ({
        ...first,
        id: first.id + i + 1,
        label: kind === 'landscape' ? String(i + 2) : first.label,
        serverFrameId: newFrameId(),
        serverMainVersionId: undefined,
      }));
      // AND THE NEXT FREE NUMBER MOVES PAST THEM (#509). Without this the app's
      // own NEW handed out numbers already in use, and a shot vanished under
      // the new one. The app never gets here on its own — only this door did.
      useStore.setState({ frames: [first, ...extra], nextId: first.id + extra.length + 1 } as never);
      setProjectName(name);
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
      await saveNow();
      return getCurrentProject().projectId;
    },

    pickPdfThatDidNotArrive(how) {
      const file = how === 'empty'
        ? new File([], 'IN ICLOUD.pdf', { type: 'application/pdf' })
        : Object.assign(new File([new Uint8Array([37, 80, 68, 70])], 'IN ICLOUD.pdf', { type: 'application/pdf' }),
            { arrayBuffer: () => Promise.reject(new DOMException('The file could not be read.', 'NotReadableError')) });
      void handlePDF(file);     // not waited for: it ends when the person presses OK
    },
    async importPdfProject(name, base64) {
      await beginNewProject();
      // ONE OF ROMAN'S OWN STORYBOARD PDFs, handed in by the test (run 184: a
      // PDF invented here matched nothing — the import is tuned to real ones).
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
      const file = new File([bytes], `${name}.pdf`, { type: 'application/pdf' });
      // handlePDF finds the shots and, on an iPad or desktop, opens the ADJUST
      // window with them; the shots are put in when APPLY is pressed there —
      // which is what a person does next. handlePDF awaits the window's pages,
      // so by the time it returns the button is ready.
      await handlePDF(file);
      // …but the window loads its pages AFTER it opens, in the background (run
      // 186: Apply pressed too early said "the PDF document is null"). Wait
      // until the counter reads its images — that is written once every page
      // is rendered and the boxes are placed — then press APPLY.
      const t0 = Date.now();
      const counter = () => document.getElementById('pdfAdjustCounter')?.textContent ?? '';
      while (Date.now() - t0 < 90_000 && !/Image/.test(counter())) {
        await new Promise((r) => setTimeout(r, 200));
      }
      await new Promise((r) => setTimeout(r, 500));
      const apply = document.getElementById('pdfAdjustApply') as HTMLElement | null;
      if (apply) {
        apply.click();
        const t1 = Date.now();
        while (Date.now() - t1 < 60_000 && useStore.getState().frames.length === 0) {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      setProjectName(name);
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
      await saveNow();
      return getCurrentProject().projectId;
    },

    async importPicturesProject(name, count, names) {
      await beginNewProject();
      const files: File[] = [];
      for (let i = 0; i < count; i++) {
        const c = document.createElement('canvas'); c.width = 960; c.height = 540;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = `hsl(${(i * 67) % 360},60%,45%)`; ctx.fillRect(0, 0, 960, 540);
        ctx.fillStyle = '#fff'; ctx.font = 'bold 120px sans-serif'; ctx.fillText(`PIC ${i + 1}`, 200, 320);
        const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9));
        files.push(new File([blob], names?.[i] ?? `shot_${String(i + 1).padStart(2, '0')}.jpg`, { type: 'image/jpeg' }));
      }
      // handleFolderImages reads the files off the input that fired the event,
      // so give it one — the same thing the picker hands it.
      const input = document.createElement('input'); input.type = 'file';
      const dt = new DataTransfer(); for (const f of files) dt.items.add(f);
      input.files = dt.files;
      handleFolderImages({ target: input } as unknown as Event);
      // The import reads the pictures asynchronously; wait until they are all in.
      const t0 = Date.now();
      while (Date.now() - t0 < 15_000) {
        const fr = useStore.getState().frames;
        if (fr.length === count && fr.every((f) => !!f.src)) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      setProjectName(name);
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
      await saveNow();
      return getCurrentProject().projectId;
    },

    whole() {
      const s = useStore.getState();
      const nameOf = (n: number) => s.frames.find((f) => f.id === n)?.serverFrameId ?? `?${n}`;
      const groupName = (gid: number | null | undefined) =>
        gid == null ? null : (s.groups.find((g) => g.id === gid)?.name ?? `?group ${gid}`);
      const strips = ['ver', 'floor', 'refs'] as const;
      return {
        name: getCurrentProject().name,
        kind: s.projectType,
        strips: s.stripDefs.map((d) => `${d.id}:${d.buttonLabel}/${d.defaultFrameLabel}/${d.prefix}`),
        columns: s.columnNames.map((c) => `${c.id}:${c.buttonLabel}/${c.cardLabel}`),
        shots: s.frames.map((f) => {
          const needs = s.frameNeeds[f.id];
          const on = needs ? Object.entries(needs.toggles ?? {}).filter(([, v]) => v).map(([k]) => k).sort() : [];
          const counters: Record<string, number> = {};
          if (needs) for (const [k, v] of Object.entries(needs.counters ?? {})) if (v) counters[k] = v as number;
          const versions: WholeProject['shots'][number]['versions'] = {};
          for (const st of strips) {
            // A strip nobody has touched is nothing, by the app's own rule
            // (#358): its one blank placeholder is neither sent nor kept, so
            // it must not count as a difference between devices either.
            const held = s.stripVersions[st]?.[f.id] ?? [];
            versions[st] = (untouchedStrip(held) ? [] : held).map((v) => ({
              label: v.label ?? '', stars: (v as { stars?: number }).stars ?? (v.starred ? 1 : 0),
              hidden: !!v.hidden, picture: !!v.bgImage, strokes: v.strokes?.length ?? 0,
              note: v.note ?? '', tag: v.setupTagged ?? null,
            }));
          }
          return {
            name: f.serverFrameId ?? `?${f.id}`, label: f.label ?? '', text: f.textContent ?? '',
            note: f.note ?? '', hidden: !!f.hidden, picture: !!f.src,
            strokes: f.strokes?.length ?? 0, scribbles: f.scribbles?.length ?? 0,
            setup: f.setupId ? (s.setups.find((su) => su.id === f.setupId)?.name ?? f.setupId) : null,
            needsOn: on, counters, noteCard: s.frameNotes[f.id]?.noteText ?? '',
            versions,
          };
        }),
        setups: s.setups.map((su) => ({ name: su.name, color: su.colorIndex })),
        // The category, its columns and their items — names are work too.
        categories: (s.needDefinitions?.tabs ?? []).map((t) =>
          `${t.name}: ${t.tables.map((tb) => `${tb.name}[${tb.items.map((i) => i.name).join(',')}]`).join(' ')}`),
        groups: s.groups.map((g) => ({
          name: g.name,
          shots: g.frameIds.map(nameOf),
          hidden: g.hiddenFrameIds.map(nameOf),
        })),
        orders: s.sortOrders.map((o) => ({
          name: o.name, group: groupName(o.groupId),
          shots: o.frameOrder.map(nameOf),
          breaks: o.breaks.map((b) => ({ text: b.text, position: b.position, ...(b.color ? { color: b.color } : {}) })),
        })),
        storyBreaks: (s.storyFlowBreaks ?? []).map((b) => ({ text: b.text, position: b.position, group: groupName(b.groupId), ...(b.color ? { color: b.color } : {}) })),
      };
    },

    writeUnder(index, text) {
      const s = useStore.getState();
      const f = s.frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      useStore.setState({
        frames: s.frames.map((x, i) => (i === index ? { ...x, textContent: text } : x)),
      } as never);
      if (f.serverFrameId) markFrameDirty(f.serverFrameId);
      stampChangedContent();          // the honest "when" — as the autosave does
    },

    moveFrame(from, to) {
      const s = useStore.getState();
      const frames = [...s.frames];
      const [moved] = frames.splice(from, 1);
      if (!moved) throw new Error(`no frame at ${from}`);
      frames.splice(to, 0, moved);
      useStore.setState({ frames } as never);
      stampChangedSettings(getCurrentProject().projectId);
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
    },

    // A COPY UNTIL #388, AND IT HID A REAL FAULT FOR WEEKS.
    //
    // This built new objects, put them in the store and stamped them — which is
    // what a rename SHOULD do, and not what any of the app's renames did. So
    // "a renamed category reaches the other device" passed while renaming one
    // by hand never left the device at all.
    renameCategory(index, name) {
      const tab = useStore.getState().needDefinitions?.tabs?.[index];
      if (!tab) throw new Error(`no category at ${index}`);
      renameNeedTab(tab.id, name);
    },

    /** Rename a column inside a category, as clicking its heading does. */
    renameNeedTable(tableId, name) {
      renameNeedTable(tableId, name);
    },

    /** Rename one item inside a column, as clicking its name does. */
    renameNeedItem(tableId, itemId, name) {
      renameNeedItem(tableId, itemId, name);
    },

    /** Every column heading in a category, as they read on screen. */
    needTables(categoryIndex) {
      const tab = useStore.getState().needDefinitions?.tabs?.[categoryIndex];
      if (!tab) throw new Error(`no category at ${categoryIndex}`);
      return tab.tables.map((t) => t.name);
    },

    // PRESSES NEW ON A FRAME (#392). The suite has never had this, which is
    // why "a frame I just created" has never been testable — and every fault
    // Roman has reported about a NEW frame has had to be found by hand.
    newFrameAfter(frameIndex) {
      const before = useStore.getState().frames.length;
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      handleMainAction('new', f.id, document.createElement('div'));
      const after = useStore.getState().frames;
      if (after.length !== before + 1) {
        throw new Error(`pressing NEW made ${after.length - before} frames, not 1`);
      }
      return after[frameIndex + 1].id;
    },

    // Rename a strip — what a person calls "renaming a version". The app's own
    // function, so the marking and the push that follow it are the app's (#392).
    /** The open project gets a new name on this device, as the name box does (16 Nov). */
    renameOpenProject(name: string) { setProjectName(name); },

    async leaveASeriesBehind(frameIndex, strip, fromMain, pictures) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const { keepSeriesShot } = await import('./picStore');
      const { localProjectId } = await import('./currentProject');
      const whose = { project: getCurrentProject().projectId ?? null, localProject: localProjectId() || null,
        fid: f.id, frame: ((f as never as { serverFrameId?: string }).serverFrameId ?? null), strip, fromMain };
      const names: string[] = [];
      for (let i = 0; i < pictures.length; i++) names.push(await keepSeriesShot(whose, i, pictures[i]));
      return names;
    },

    seriesNotes() {
      try {
        const raw = localStorage.getItem('fh_camera_series');
        const list = raw ? (JSON.parse(raw) as Array<{ fid: number; strip: string; names: string[]; landedAt?: number }>) : [];
        return list.map((n) => ({ fid: n.fid, strip: n.strip, names: n.names.filter(Boolean).length, landed: !!n.landedAt }));
      } catch { return []; }
    },

    renameStrip(strip, label) {
      const f = useStore.getState().frames[0];
      if (!f) throw new Error('no frames');
      setFrameStripLabel(f, strip, label);
      bumpRenderTick();
      void flushSyncNow();
    },

    stripName(strip) {
      const def = useStore.getState().stripDefs.find((d) => d.id === strip);
      return def ? def.defaultFrameLabel : '';
    },

    /** Rename a frame, as tapping its label does. */
    renameFrame(frameIndex, label) {
      const s = useStore.getState();
      const frames = s.frames.map((f, i) => (i === frameIndex ? { ...f, label } : f));
      useStore.setState({ frames } as never);
      stampChangedContent(getCurrentProject().projectId);
    },

    /** A frame's label found by its own id, not its place — a sync can move
     *  frames about, and reading by position then asks about a different one. */
    frameLabelById(id) {
      const f = useStore.getState().frames.find((x) => x.id === id);
      return f ? (f.label ?? '') : null;
    },

    // THE APP'S OWN RENAME, NOT A COPY OF ONE (#396).
    //
    // This built a new frames array and put it in the store — which is what a
    // rename ought to do, and not what the app did. So every test of renaming a
    // frame passed while renaming one by hand was broken, for the same reason
    // the needs rename hid behind its door in #388. Doors are pass-throughs.
    renameFrameById(id, label) {
      renameFrame(id, label);
    },

    /** A frame's label, as it reads on the card. */
    frameLabel(frameIndex) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      return f.label ?? '';
    },

    // WHAT THE SORT VIEW ACTUALLY LISTS, read off the screen (#400).
    //
    // Roman: a frame he had just made was not in the story flow or the shooting
    // order until he drew on it. Both build their list differently — the story
    // flow from every visible frame, an order from its own list — so this reads
    // the cards that are really on the page rather than either rule.
    sortViewFrames() {
      const view = document.getElementById('sortEditView');
      if (!view) return [];
      return Array.from(view.querySelectorAll('.sort-card'))
        .map((c) => (c.querySelector('.sort-card-num')?.textContent
          ?? c.getAttribute('data-sort-fid') ?? '').trim());
    },

    /** Open the big NEEDS card over 3x2, as tapping the needs area does. */
    openNeedsCard(frameIndex) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      openNeedsModal(f.id);
    },

    // Switching tab is a plain write to the frame's needs, exactly as the tab
    // buttons do it (needs.ts, wireNeedsCard).
    openNeedsTab(frameIndex, tabId) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      ensureFrameNeeds(f.id).activeTabId = tabId;
    },

    needsTab(frameIndex) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      return useStore.getState().frameNeeds[f.id]?.activeTabId ?? null;
    },

    /** Every item name inside one column. */
    needItems(tableId) {
      for (const tab of useStore.getState().needDefinitions?.tabs ?? []) {
        const t = tab.tables.find((x) => x.id === tableId);
        if (t) return t.items.map((i) => i.name);
      }
      throw new Error(`no column called ${tableId}`);
    },

    // PRESSES + ADD ORDER, IT DOES NOT BUILD AN ORDER (#382).
    //
    // This used to assemble a SortOrder here, field by field. It was a copy of
    // the app's own creation and it had already drifted: the app stamps the
    // group an order is made in, and a copy made here never would — so a test
    // could pass while the real button was broken. Every door is a pass-through
    // to the real function, and this one was not.
    //
    // The name is set afterwards, because the button names orders itself.
    newSortOrder(name) {
      // THE NAME GOES IN AT BIRTH, IT IS NOT SET AFTERWARDS (#382).
      //
      // Renaming after the fact looked harmless and was not: making an order
      // pushes it, so the placeholder name reached the server and the other
      // device before the real one replaced it. The tablet then had an order
      // that existed for a few seconds and vanished, which the random day
      // reports as `shooting order "SHOOTING ORDER 2" disappeared`. It is also
      // why a name set this way never seemed to travel.
      addNewOrder(name);
      const made = useStore.getState().sortOrders.slice(-1)[0];

      // + ADD ORDER also OPENS the order it just made, which the copy this
      // replaced did not do. Six tests written against the copy expect this
      // door to mean "an order now exists" and nothing more, so it is closed
      // again here. A test that wants it open opens it, as a person would.
      closeSortMode();

      stampChangedSettings(getCurrentProject().projectId);
      return made.id;
    },
    frameNumbers() { return useStore.getState().frames.map((f) => f.id); },

    // PICKS AN ORDER OUT OF THE SORT BY MENU — the same call the menu makes,
    // so whatever choosing an order does to the view happens here too (#382).
    // Choose a story flow line: null for the project's, or a group's id. The
    // same call the menu makes, so the switching is the app's, not the test's.
    pickStoryFlow(groupId) {
      openOrderView(groupId === null ? '__storyflow__' : `__storyflow__:${groupId}`);
    },

    pickOrder(orderIndex) {
      const o = useStore.getState().sortOrders[orderIndex];
      if (!o) throw new Error(`no shooting order at ${orderIndex}`);
      openOrderView(o.id);
    },

    makeGroup(name, frameIndexes) {
      const s = useStore.getState();
      const ids = frameIndexes.map((i) => {
        const f = s.frames[i];
        if (!f) throw new Error(`no frame at ${i}`);
        return f.id;
      });
      const gid = createGroup(name, ids);
      stampChangedSettings(getCurrentProject().projectId);
      return gid;
    },

    moveInGroup(frameIndex, direction) {
      const fid = getVisibleFrames()[frameIndex]?.id;
      if (fid === undefined) throw new Error(`no frame at ${frameIndex} in this group`);
      const moved = reorderFrameInGroup(fid, direction);
      stampChangedSettings(getCurrentProject().projectId);
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
      return moved;
    },

    enterGroup(groupId) {
      enterGroup(groupId);
    },

    whichGroup() { return useStore.getState().activeGroupId; },

    // WHAT THE VIEW BAR ACTUALLY SAYS, off the screen itself — not what the
    // store thinks (#383). Roman: picking a group's order opens the order but
    // the group's name does not appear next to the GROUP button. The store and
    // the screen have to be asked separately or there is no way to tell which
    // of the two is wrong.
    groupLabelOnScreen() {
      const el = document.getElementById('groupActiveLabel');
      if (!el) return null;
      // ASK WHETHER IT IS ON SCREEN, NOT WHETHER IT IS HIDDEN.
      //
      // This first asked getComputedStyle(el).display, which was worthless: an
      // element inside a hidden parent still reports its OWN display. The label
      // is written into the view bar, and the view bar is what gets hidden — so
      // the door said the name was on screen while Roman was looking at a
      // screen with no name on it, and the test passed on a real fault.
      //
      // getClientRects() is empty for anything that takes up no space on the
      // page, whatever the reason: itself hidden, a parent hidden, or never
      // laid out at all.
      if (el.getClientRects().length === 0) return null;
      return el.textContent ?? '';
    },

    // THE MENU AS IT IS ACTUALLY DRAWN (#383).
    //
    // This used to walk the store and build the lines itself, which is a copy
    // of renderDropdown and would have said nothing about whether the menu on
    // screen was right. It now opens the real menu, reads what is in it, and
    // closes it again — so a line that is missing here is missing on screen.
    //
    // A separator comes back as "---".
    sortMenuLines() {
      const dd = document.getElementById('sortDropdown');
      if (!dd) return [];
      const wasOpen = dd.style.display !== 'none';
      if (!wasOpen) toggleSortDropdown();

      const lines: string[] = [];
      dd.querySelectorAll('.sort-dd-sep, .sort-dd-item').forEach((el) => {
        if (el.classList.contains('sort-dd-sep')) { lines.push('---'); return; }
        if (el.classList.contains('sort-dd-add')) { lines.push('+ ADD ORDER'); return; }
        const title = el.querySelector('.sort-dd-title')?.textContent?.trim() ?? '';
        const grp = el.querySelector('.sort-dd-group')?.textContent?.trim() ?? '';
        lines.push(grp ? `${title} ${grp}` : title);
      });

      if (!wasOpen) toggleSortDropdown();
      return lines;
    },

    moveInOrder(which, from, to) {
      editOrder(which, (o) => {
        const frameOrder = [...o.frameOrder];
        const [moved] = frameOrder.splice(from, 1);
        if (moved === undefined) throw new Error(`no frame at ${from} in order "${o.name}"`);
        frameOrder.splice(to, 0, moved);
        return { ...o, frameOrder };
      });
    },

    addBreak(which, position, text) {
      const id = `brk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      editOrder(which, (o) => ({ ...o, breaks: [...o.breaks, { id, text, position }] }));
      return id;
    },

    moveBreak(which, breakIndex, toPosition) {
      editOrder(which, (o) => {
        if (!o.breaks[breakIndex]) throw new Error(`no break at ${breakIndex}`);
        return {
          ...o,
          breaks: o.breaks.map((b, i) => (i === breakIndex ? { ...b, position: toPosition } : b)),
        };
      });
    },

    deleteFrame(index) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      deleteFrameForGood(f.id);
    },
    hideFrame(index) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      hideFrame(f.id);
    },
    unhideFrame(index) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      unhideFrame(f.id);
    },
    moveShot(index, direction, steps = 1) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      const div = document.createElement('div');
      const action = direction === 'up' ? 'moveup' : 'movedown';
      handleMainAction(action, f.id, div);            // arms the arrows on this shot
      for (let i = 0; i < steps; i++) handleMainAction(action, f.id, div);   // one place per press
      handleMainAction('reorderdone', f.id, div);     // DONE — the one push
    },
    frameIdAt(index) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      return f.id;
    },
    pressPicTxt(index) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      const card = document.querySelector(`#mainScroll .frame-card[data-mfid="${f.id}"]`) as HTMLElement | null;
      if (!card) throw new Error(`shot ${index + 1} has no card on the page`);
      handleMainAction('pictxt', f.id, card);
    },
    customise(values) { applyCustomise(values); },
    stripButtonNames() { return useStore.getState().stripDefs.map((d) => d.buttonLabel); },
    showNeeds() {
      if (useStore.getState().needsStripVisible) return;
      const btn = document.getElementById('needsStripBtn');
      if (!btn) throw new Error('no NEEDS button on the page');
      btn.click();
    },
    // THE ROWS MADE LEVEL: THE OLD WAY AND THE NEW WAY, HELD AGAINST EACH OTHER
    // (11 Dec). Everything either of them sets on the page is written down after
    // the old way, after the new way, and after the old way again — the three
    // must be the same, to the letter. And how long each took.
    heightsOldVsNew() {
      const written = (): string[] => {
        const out: string[] = [];
        const cols = ['mainScroll', 'versionsScroll', 'floorScroll', 'refsScroll', 'needsScroll', 'notesScroll'];
        for (const col of cols) {
          document.querySelectorAll(`#${col} .frame-card, #${col} .needs-card, #${col} .notes-card`).forEach((c, i) => {
            const card = c as HTMLElement;
            const wrap = card.querySelector('.canvas-wrap') as HTMLElement | null;
            const nb = card.querySelector('.needs-body') as HTMLElement | null;
            const tb = card.querySelector('.notes-body') as HTMLElement | null;
            const pill = card.querySelector('.needs-setup-pill') as HTMLElement | null;
            const label = card.querySelector('.frame-label-tag') as HTMLElement | null;
            out.push([
              `${col} ${i}`,
              `card h ${card.style.height} min ${card.style.minHeight} line ${card.style.getPropertyValue('--connector-top')}`,
              `kept needs ${card.dataset.needsBodyH ?? '-'} notes ${card.dataset.notesBodyH ?? '-'} pill ${card.dataset.needsPillH ?? '-'}`,
              wrap ? `picture room ${wrap.style.getPropertyValue('--ph')} maxw ${wrap.style.maxWidth} maxh ${wrap.style.maxHeight} margin ${wrap.style.margin}` : 'no picture',
              nb ? `needs body ${nb.style.height} ${nb.style.flex}` : '',
              tb ? `notes body ${tb.style.height} ${tb.style.flex}` : '',
              pill ? `pill ${pill.style.height}` : '',
              label ? `label "${label.textContent}"` : '',
              `on the page ${Math.round(card.getBoundingClientRect().height * 100) / 100} high`,
            ].join(' | '));
          });
        }
        return out;
      };
      const timed = (fn: () => void): number => { const t = performance.now(); fn(); return Math.round(performance.now() - t); };
      syncCardHeightsTheOldWay();
      const oldMs = timed(syncCardHeightsTheOldWay);
      const a = written();
      const newMs = timed(syncCardHeights);
      const b = written();
      syncCardHeightsTheOldWay();
      const c = written();
      let firstDifference: string | null = null;
      for (let i = 0; i < Math.max(a.length, b.length, c.length); i++) {
        if (a[i] !== b[i]) { firstDifference = `old:  ${a[i]}\nnew:  ${b[i]}`; break; }
        if (b[i] !== c[i]) { firstDifference = `new:        ${b[i]}\nold again:  ${c[i]}`; break; }
      }
      // (the new way is left standing: it is what the app uses)
      syncCardHeights();
      return { cards: a.length, same: firstDifference === null, firstDifference, oldMs, newMs,
        needs: useStore.getState().needsStripVisible, notes: useStore.getState().notesStripVisible,
        strips: useStore.getState().activeStrips.join('+') };
    },
    showNotes() {
      if (useStore.getState().notesStripVisible) return;
      const btn = document.getElementById('notesStripBtn');
      if (!btn) throw new Error('no NOTES button on the page');
      btn.click();
    },
    needsLayout() {
      return (useStore.getState().needDefinitions?.tabs ?? []).map((t) => ({
        id: t.id, name: t.name,
        tables: t.tables.map((tb) => ({ id: tb.id, name: tb.name, type: tb.type, items: tb.items.map((i) => ({ id: i.id, name: i.name })) })),
      }));
    },
    pressNeedsTab(index, tabId) {
      const btn = needsCardOf(index).querySelector(`[data-needs-tab="${tabId}"]`) as HTMLElement | null;
      if (!btn) throw new Error(`no tab ${tabId} on shot ${index + 1}'s needs card`);
      btn.click();
    },
    pressNeed(index, itemId) {
      const dot = needsCardOf(index).querySelector(`[data-needs-toggle="${itemId}"]`) as HTMLElement | null;
      if (!dot) throw new Error(`no dot ${itemId} on shot ${index + 1}'s needs card (is its tab open?)`);
      dot.click();
    },
    setNeedCounter(index, itemId, n) {
      const inp = needsCardOf(index).querySelector(`[data-needs-counter="${itemId}"]`) as HTMLInputElement | null;
      if (!inp) throw new Error(`no counter ${itemId} on shot ${index + 1}'s needs card (is its tab open?)`);
      inp.focus();
      inp.value = String(n);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.blur();
    },
    typeNote(index, text) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      const ta = document.querySelector(`#notesScroll .notes-card[data-notes-fid="${f.id}"] [data-notes-text]`) as HTMLTextAreaElement | null;
      if (!ta) throw new Error(`shot ${index + 1} has no note card on the page`);
      ta.focus();
      ta.value = text;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.blur();
    },
    async makeRestorePoint() {
      const id = getCurrentProject().projectId;
      if (!id) throw new Error('no project on the server to make a restore point of');
      await makeRestorePoint(id);
    },
    async saveRestorePoint(label) {
      const id = getCurrentProject().projectId;
      if (!id) throw new Error('no project on the server to save a restore point of');
      await saveRestorePoint(id, label);
    },
    async deleteRestorePoint(snapshotId) {
      const id = getCurrentProject().projectId;
      if (!id) throw new Error('no project on the server');
      await deleteRestorePoint(id, snapshotId);
    },
    async restorePoints() {
      const id = getCurrentProject().projectId;
      if (!id) throw new Error('no project on the server');
      return listRestorePoints(id);
    },
    async restoreTo(snapshotId) {
      const id = getCurrentProject().projectId;
      if (!id) throw new Error('no project on the server');
      await restoreToPoint(id, snapshotId);
    },
    async deleteThisProject() {
      const cp = getCurrentProject();
      if (!cp.projectId) throw new Error('no project on the server to delete');
      await deleteCloudProject({ id: cp.projectId, name: cp.name ?? '', deleted_at: null } as never);
    },
    async recoverProject(projectId) {
      await recoverCloudProject({ id: projectId, name: '', deleted_at: Date.now() } as never);
    },
    async deleteProjectNow(projectId) {
      await deleteCloudProjectNow({ id: projectId, name: '', deleted_at: null } as never);
    },
    storage() { return storageState(); },
    storageFullNotice() { void showStorageFullNotice(); },
    closeLibrary() { closePicts(); },
    async closeDeviceStores() {
      const [{ closeDbAsIosDoes }, { closePictsDbAsIosDoes }] = await Promise.all([import('./persistence'), import('./pictsStore')]);
      await closeDbAsIosDoes(); await closePictsDbAsIosDoes();
      await (await import('./picStore')).closePicsDbAsIosDoes();
    },
    async deviceSaveLabels() {
      const { loadSnapshot } = await import('./persistence');
      const snap = await loadSnapshot();
      return (snap?.frames ?? []).map((f) => String((f as { label?: string }).label ?? ''));
    },
    async previewStoreWorks() {
      const { putPreview, getPreview, deletePreviews } = await import('./pictsStore');
      await putPreview({ id: '__probe', r2Key: '__probe', bytes: new Uint8Array([1, 2, 3]).buffer } as never);
      const back = await getPreview('__probe');
      await deletePreviews(['__probe']);
      return !!back;
    },
    openProjectList() { return openProjectList(); },
    openStartBox() { void import('./modals').then(({ showNewProjectModal }) => showNewProjectModal(() => { /* looked at only */ })); },
    openAccountSettings() { return openAccountSettings(); },
    openForgotBox() { void openForgotModal(''); },
    openAccountBox() { void openAccountModal('signup'); },
    async forgetSettingsMemoryInSave() {
      const { loadSnapshot, saveSnapshot } = await import('./persistence');
      const snap = await loadSnapshot();
      if (!snap) return 0;
      const n = snap.settingStamps?.length ?? 0;
      delete snap.settingStamps;
      await saveSnapshot(snap);
      return n;
    },
    async openPdfExportBox() { (await import('./exports')).openExportModal(); },
    doublePick(i, strip) {
      const f = state().frames[i];
      const lab = (m: string) => pickDoubleVersion(f.id, strip as StripType, m)?.label ?? 'none';
      return { v1: lab('v1'), last: lab('last'), starred: lab('starred'), tagged: lab('tagged') };
    },
    setVersionStar(i, strip, vi, on) {
      const f = state().frames[i];
      const v = getStripVersions(f.id, strip as StripType)[vi] as { starred?: boolean; stars?: number };
      v.starred = on; v.stars = on ? 1 : 0;
    },
    exportVia(kind) {
      const press = (id: string) => {
        const b = document.getElementById(id) as HTMLElement | null;
        if (!b) throw new Error(`no ${id} button — is the export window open?`);
        b.click();
      };
      switch (kind) {
        case 'pdf': openExportModal(); press('exportGo'); break;
        case 'pptx': openPptxModal(); press('pptxGo'); break;
        case 'images': openImageExportModal(); press('imageExportGo'); break;
        case 'portrait-pdf': openPortraitExportModal('pdf'); press('portraitExportGo'); break;
        case 'portrait-pptx': openPortraitExportModal('pptx'); press('portraitExportGo'); break;
        case 'portrait-images': openPortraitImageExportModal(); press('portraitImageExportGo'); break;
        case 'fitting-pdf': openFittingExportModal('pdf'); press('fittingExportGo'); break;
        case 'fitting-pptx': openFittingExportModal('pptx'); press('fittingExportGo'); break;
        case 'fitting-images': openFittingImageExportModal(); press('fittingImageExportGo'); break;
      }
    },
    deleteOrder(orderIndex) {
      const o = useStore.getState().sortOrders[orderIndex];
      if (!o) throw new Error(`no shooting order at ${orderIndex}`);
      deleteSortOrder(o.id);
    },
    editGroup(groupId, name, frameIndexes) {
      const s = useStore.getState();
      const ids = frameIndexes.map((i) => {
        const f = s.frames[i];
        if (!f) throw new Error(`no frame at ${i}`);
        return f.id;
      });
      saveGroupEdit(groupId, name, ids);
      void flushSyncNow();
    },
    deleteGroup(groupId) { deleteGroup(groupId); },
    hideInGroup(frameIndex) {
      const fid = getVisibleFrames()[frameIndex]?.id;
      if (fid === undefined) throw new Error(`no frame at ${frameIndex} in this group`);
      hideFrameInGroup(fid);
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
    },
    removeFromGroup(frameIndex) {
      const fid = getVisibleFrames()[frameIndex]?.id;
      if (fid === undefined) throw new Error(`no frame at ${frameIndex} in this group`);
      removeFrameFromGroup(fid);
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
      void flushSyncNow();
    },
    async dragInSortView(fromIndex, toIndex) {
      const view = document.getElementById('sortEditView');
      if (!view) throw new Error('the sort view is not open');
      const cards = () => Array.from(view.querySelectorAll('.sort-card')) as HTMLElement[];
      const from = cards()[fromIndex];
      const to = cards()[toIndex];
      if (!from || !to) throw new Error(`no card at ${fromIndex} or ${toIndex} in the sort view`);
      // The drag handle is the ACTIVE card — activate it first, as a person does.
      const fid = from.dataset.sortFid!;
      if (!view.querySelector(`.sort-arrow[data-sort-fid="${fid}"]`)) {
        (view.querySelector(`[data-sort-activate="${fid}"]`) as HTMLElement | null)?.click();
        await new Promise((r) => setTimeout(r, 50));
      }
      const active = cards().find((c) => c.dataset.sortFid === fid)!;
      const target = cards()[toIndex];
      const a = active.getBoundingClientRect();
      const t = target.getBoundingClientRect();
      const x = a.left + a.width / 2;
      const y0 = a.top + a.height / 2;
      // Past the target's midpoint, in the direction of travel.
      const y1 = toIndex > fromIndex ? t.top + t.height * 0.75 : t.top + t.height * 0.25;
      const ev = (type: string, cy: number) => new MouseEvent(type, { clientX: x, clientY: cy, bubbles: true, cancelable: true });
      active.dispatchEvent(ev('mousedown', y0));
      const steps = 6;
      for (let i = 1; i <= steps; i++) {
        document.dispatchEvent(ev('mousemove', y0 + ((y1 - y0) * i) / steps));
        await new Promise((r) => setTimeout(r, 30));
      }
      document.dispatchEvent(ev('mouseup', y1));
      await new Promise((r) => setTimeout(r, 100));
    },
    pressSortArrow(frameIndex, direction) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const view = document.getElementById('sortEditView');
      if (!view) throw new Error('the sort view is not open');
      let arrow = view.querySelector(`.sort-arrow[data-sort-move="${direction}"][data-sort-fid="${f.id}"]`) as HTMLElement | null;
      if (!arrow) {
        // The arrows show once the card is activated — press the card's arrows button first.
        const act = view.querySelector(`[data-sort-activate="${f.id}"]`) as HTMLElement | null;
        if (!act) throw new Error(`shot ${frameIndex + 1} is not in the open sort view`);
        act.click();
        arrow = view.querySelector(`.sort-arrow[data-sort-move="${direction}"][data-sort-fid="${f.id}"]`) as HTMLElement | null;
        if (!arrow) throw new Error(`no ${direction} arrow on shot ${frameIndex + 1} after activating it`);
      }
      arrow.click();
    },
    showStrip(strip) {
      if (useStore.getState().activeStrips.includes(strip)) return;
      const btn = document.querySelector(`.strip-toggle[data-strip="${strip}"]`) as HTMLElement | null;
      if (!btn) throw new Error(`no button for the ${strip} strip on the page`);
      btn.click();
    },
    pressUpload(index, strip) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      if (strip === 'main') {
        handleMainAction('upload', f.id, mainCardOf(f.id, index));
      } else {
        ensureStripVersions(f.id, strip);
        handleAction('upload', f.id, stripCardOf(f.id, index, strip), false, strip);
      }
    },
    pressStar(index, strip, versionIndex) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      const find = () => document.querySelector(
        `.star-btn[data-starfid="${f.id}"][data-starvi="${versionIndex}"][data-starstrip="${strip}"]`) as HTMLElement | null;
      let btn = find();
      if (!btn) {
        // (13 Dec) the card may be showing another version: go to this one, as a tap on its tab does
        ensureStripVersions(f.id, strip as StripType);
        setStripActiveTab(f.id, strip as StripType, versionIndex);
        (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
        btn = find();
      }
      if (!btn) throw new Error(`no star on shot ${index + 1} ${strip} version ${versionIndex + 1} on the page`);
      btn.click();
    },
    pressNewVersion(index, strip) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      ensureStripVersions(f.id, strip);
      const btn = stripCardOf(f.id, index, strip).querySelector('[data-vadd]') as HTMLElement | null;
      if (!btn) throw new Error(`no + on shot ${index + 1}'s ${strip} card`);
      btn.click();
    },
    moveVersion(index, strip, versionIndex, dir) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      ensureStripVersions(f.id, strip);
      setStripActiveTab(f.id, strip, versionIndex);
      if (!moveStripVersion(f.id, strip, dir)) throw new Error(`cannot move version ${versionIndex + 1} ${dir} on shot ${index + 1}`);
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
    },
    async hideVersion(index, strip, versionIndex) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      ensureStripVersions(f.id, strip);
      setStripActiveTab(f.id, strip, versionIndex);
      handleAction('clear', f.id, stripCardOf(f.id, index, strip), false, strip);
      const hide = document.querySelector('#choiceContent [data-choice="hide"]') as HTMLElement | null;
      const ok = document.getElementById('choiceOk3');
      if (!hide || !ok) throw new Error('the hide/delete choice did not open');
      hide.click();
      ok.click();
      await new Promise((r) => setTimeout(r, 100));   // the choice resolves on the next tick
    },
    async deleteVersion(index, strip, versionIndex) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      ensureStripVersions(f.id, strip);
      setStripActiveTab(f.id, strip, versionIndex);
      handleAction('clear', f.id, stripCardOf(f.id, index, strip), false, strip);
      const del = document.querySelector('#choiceContent [data-choice="delete"]') as HTMLElement | null;
      const ok = document.getElementById('choiceOk3');
      if (!del || !ok) throw new Error('the hide/delete choice did not open');
      del.click();
      await new Promise((r) => setTimeout(r, 50));
      (document.getElementById('choiceOk3') as HTMLElement | null)?.click();
      await new Promise((r) => setTimeout(r, 150));
      const yes = document.getElementById('confirmYes') as HTMLElement | null;
      if (!yes || document.getElementById('confirmModal')?.classList.contains('hidden')) throw new Error('the "are you sure" question did not open');
      yes.click();
      await new Promise((r) => setTimeout(r, 150));
    },
    crossShow(index, versionIndex) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      if (useStore.getState().currentViewMode !== 'main') throw new Error('crossShow needs the MAIN view');
      for (let i = 0; i < 40; i++) {
        const s = useStore.getState();
        const cur = s.crossCompare[f.id] ?? -1;
        const onVer = (s.crossCompareStrip[f.id] || 'ver') === 'ver';
        if (cur === versionIndex && onVer) return;
        navigateStrip(f.id, 'main', !onVer || cur > versionIndex ? 'left' : 'right');
      }
      throw new Error(`the main card of shot ${index + 1} never came to show version ${versionIndex + 1}`);
    },
    async deleteOnMainCard(index) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      const btn = document.querySelector(`#mainScroll .frame-card[data-mfid="${f.id}"] [data-cact="clear"]`) as HTMLElement | null;
      if (!btn) throw new Error(`shot ${index + 1}'s main card shows no version — no HIDE button on it`);
      btn.click();
      await answerDeleteYes();
    },
    openBigViewWithButtons(frameIndex, strip, versionIndex) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      ensureStripVersions(f.id, strip);
      closeFullscreen();
      openFullscreen(f.id, versionIndex, strip as never, undefined, true);
    },
    async deleteInBigView() {
      const btn = document.querySelector('[data-fsutil="hide"]') as HTMLElement | null;
      if (!btn) throw new Error('the big view is not open, or has no Hide button');
      btn.click();
      await answerDeleteYes();
    },
    async writeOnCard(index, strip, versionIndex, text) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      if (strip === 'main') {
        handleMainAction('write', f.id, mainCardOf(f.id, index));
      } else {
        ensureStripVersions(f.id, strip);
        setStripActiveTab(f.id, strip, versionIndex);
        handleAction('text', f.id, stripCardOf(f.id, index, strip), false, strip);
      }
      const area = document.getElementById('textModalArea') as HTMLTextAreaElement | null;
      const ok = document.getElementById('textModalOk');
      if (!area || !ok) throw new Error('the text box did not open');
      area.value = text;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      ok.click();
      await new Promise((r) => setTimeout(r, 100));
    },

    copyVersion(index, strip, versionIndex) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      ensureStripVersions(f.id, strip);
      setStripActiveTab(f.id, strip, versionIndex);
      handleAction('copy', f.id, stripCardOf(f.id, index, strip), false, strip);
    },
    async pasteOnMain(index) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      const had = !!f.src || (f.strokes?.length ?? 0) > 0;
      handleMainAction('paste', f.id, mainCardOf(f.id, index));
      // (run 946: on a busy machine the "override?" question came later than the
      // 150 ms this waited, was never answered, and the paste never happened —
      // the test's fault. A card with something on it ALWAYS asks: wait for the
      // question, answer it, and wait until it is gone.)
      if (had) {
        const box = () => document.getElementById('confirmModal');
        const t0 = Date.now();
        while ((!box() || box()!.classList.contains('hidden')) && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 50));
        if (!box() || box()!.classList.contains('hidden')) throw new Error('PASTE on a card with something on it did not ask whether to override');
        (document.getElementById('confirmYes') as HTMLElement | null)?.click();
        const t1 = Date.now();
        while (box() && !box()!.classList.contains('hidden') && Date.now() - t1 < 5000) await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise((r) => setTimeout(r, 150));
    },
    pressPasteOnMain(index) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      handleMainAction('paste', f.id, mainCardOf(f.id, index));
    },
    async answerOverride(yes) {
      const box = () => document.getElementById('confirmModal');
      const t0 = Date.now();
      while ((!box() || box()!.classList.contains('hidden')) && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 50));
      if (!box() || box()!.classList.contains('hidden')) throw new Error('the "override?" question is not on the screen');
      (document.getElementById(yes ? 'confirmYes' : 'confirmNo') as HTMLElement | null)?.click();
      await new Promise((r) => setTimeout(r, 200));
    },
    async mainPictureSize(index) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      if (!f.src) return null;
      const img = new Image();
      await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('picture did not load')); img.src = f.src; });
      return { w: img.naturalWidth, h: img.naturalHeight };
    },
    async pictureSize(index, strip, versionIndex) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      const v = getStripVersions(f.id, strip)[versionIndex];
      const src = v?.bgImage as string | null | undefined;
      if (!src) return null;
      const img = new Image();
      await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('picture did not load')); img.src = src; });
      const mb = src.startsWith('data:') ? (src.length * 0.75) / 1048576 : -1;
      return { w: img.naturalWidth, h: img.naturalHeight, mb: Math.round(mb * 100) / 100, frame: (f.cropW || 16) / (f.cropH || 9) };
    },
    setCamChoice(mode, framelineLater) {
      try {
        localStorage.setItem(useStore.getState().projectType === 'fitting' ? 'fh_camMode_fitting' : 'fh_camMode', mode);
        // The simulator's desktop stands in for a device with a phone camera
        // (24 Nov): a real desktop is FH CAM always — see camMode.ts.
        localStorage.setItem('fh_camForTests', mode);
        localStorage.setItem(useStore.getState().projectType === 'fitting' ? 'fh_camFramelineLater_fitting' : 'fh_camFramelineLater', framelineLater ? 'yes' : 'no');
      } catch { /* */ }
    },
    async newUnsavedProject(count) {
      await beginNewProject();
      startFromScratch();
      const first = useStore.getState().frames[0];
      if (!first) throw new Error('no first shot');
      const extra = Array.from({ length: Math.max(0, count - 1) }, (_, i) => ({
        ...first, id: first.id + i + 1, label: String(i + 2), serverFrameId: newFrameId(), serverMainVersionId: undefined,
      }));
      useStore.setState({ frames: [first, ...extra], nextId: first.id + extra.length + 1 } as never);
      // The start's "new project" chooser has been answered — by this.
      (await import('./modals')).dismissNewProjectModal();
      // …and nobody works behind the project list: the person closed it.
      document.getElementById('projectListModal')?.classList.add('hidden');
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
    },
    fireSaveReminder() { showSaveToaster(); },
    async askForUpdate(build) { const m = await import('./appUpdate'); await m.askNowAsIfRunning(build); },
    async readTheSwitch(build) { const m = await import('./safetySwitch'); await m.benchAskTheSwitch(build); },
    openWriteBox(index, strip, versionIndex) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      if (strip === 'main') {
        handleMainAction('write', f.id, mainCardOf(f.id, index));
      } else {
        ensureStripVersions(f.id, strip);
        setStripActiveTab(f.id, strip, versionIndex);
        handleAction('text', f.id, stripCardOf(f.id, index, strip), false, strip);
      }
      if (!document.getElementById('textModalArea')) throw new Error('the text box did not open');
    },
    async finishWriteBox(text) {
      const area = document.getElementById('textModalArea') as HTMLTextAreaElement | null;
      const ok = document.getElementById('textModalOk');
      if (!area || !ok) throw new Error('the text box is not open');
      area.value = text;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      ok.click();
      await new Promise((r) => setTimeout(r, 100));
    },
    textOnCard(index, strip, versionIndex) {
      const f = useStore.getState().frames[index];
      if (!f) throw new Error(`no frame at ${index}`);
      const strokes = strip === 'main' ? (f.strokes || []) : (getStripVersions(f.id, strip)[versionIndex]?.strokes || []);
      const t = strokes.find((st: any) => st.type === 'text') as { text?: string } | undefined;
      return t?.text ?? '';
    },

    newSetup(name, colorIndex = 0) { return createSetup(name, colorIndex); },

    putSetupOnFrame(frameIndex, setupId) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      // Being IN setups mode, with that setup chosen and open for editing, and
      // then tapping the frame. All three are required — the app quite properly
      // ignores a tap that arrives without them, which is why the first version
      // of this door did nothing at all.
      useStore.setState({
        setupMode: true, setupEditing: true, activeSetupId: setupId,
      } as never);
      handleSetupFrameClick(f.id);
    },
    leaveSetups() {
      if (!useStore.getState().setupMode) return;
      const btn = document.getElementById('setupsBtn');
      if (!btn) throw new Error('no SETUPS button on the page');
      btn.click();
    },

    tagVersion(frameIndex, strip = 'ver', versionIndex = 0) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      ensureStripVersions(f.id, strip);
      // The pill asks for confirmation the first time; a person who has said
      // "don't ask again" gets the tag straight away, and so does this.
      // Both the tag and the untag confirmation (#516) — the pill is one
      // button, and it untags when the version already carries a tag.
      useStore.setState({ stripTagInfoDismissed: true, stripUntagInfoDismissed: true } as never);
      handleStripTagClick(f.id, versionIndex, strip);
    },

    versionTag(frameIndex, strip = 'ver', versionIndex = 0) {
      const s = useStore.getState();
      const f = s.frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const ver = getStripVersions(f.id, strip)[versionIndex];
      if (!ver || !ver.setupTagged) return 'none';
      // A tag has no colour of its own — it wears whatever setup the MAIN frame
      // is currently in. That is exactly the thing under suspicion, so the door
      // reports what the person would see rather than what is stored.
      const setup = s.setups.find((su) => su.id === f.setupId);
      return setup ? setup.name : 'none';
    },

    addStoryBreak(position, text, groupId = null) {
      // The app's own path, not a copy of it (#496).
      const id = addStoryFlowBreak(groupId, position, text);
      stampChangedSettings(getCurrentProject().projectId);
      return id;
    },

    renameBreak(orderId, breakId, text) {
      renameBreak(orderId, breakId, text);
      stampChangedSettings(getCurrentProject().projectId);
    },

    async drawOnVersion(frameIndex, strip = 'ver', versionIndex = 0) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      // THE MAIN CARD TOO (#509): the app draws on it through the same big
      // view, with origin 'main'; its strokes live on the shot itself.
      const onMain = (strip as string) === 'main';
      if (!onMain) ensureStripVersions(f.id, strip);
      closeFullscreen();                       // in case one is already up
      openFullscreen(f.id, versionIndex, strip, 'draw');

      const cvs = document.getElementById(`fs_cvs_${f.id}_${versionIndex}`) as HTMLCanvasElement | null;
      if (!cvs) throw new Error(
        `the drawing canvas never appeared for frame ${frameIndex} (${strip} ${versionIndex + 1}). `
        + `On screen: ${Array.from(document.querySelectorAll('canvas')).map((c) => c.id).join(', ') || 'no canvas at all'}`);

      const r = cvs.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) throw new Error('the drawing canvas has no size on screen');
      const at = (dx: number, dy: number) => ({
        clientX: r.left + r.width * dx,
        clientY: r.top + r.height * dy,
        bubbles: true,
      });
      // A stroke is a press, a few movements and a release — one short line.
      cvs.dispatchEvent(new MouseEvent('mousedown', at(0.2, 0.2)));
      cvs.dispatchEvent(new MouseEvent('mousemove', at(0.4, 0.4)));
      cvs.dispatchEvent(new MouseEvent('mousemove', at(0.6, 0.6)));
      cvs.dispatchEvent(new MouseEvent('mousemove', at(0.8, 0.7)));
      cvs.dispatchEvent(new MouseEvent('mouseup', at(0.8, 0.7)));

      // THE BIG VIEW IS FINE, THE SAVED POINTS STAY ON THE PICTURE'S GRID (7 Dec).
      // The surface may have more pixels than the grid (sharp on a big screen);
      // a point must never be saved in those pixels — another device, a card and
      // an export all read it on the grid. Checked on every stroke the simulator draws.
      {
        const gridW = Number(cvs.dataset.fhGridW) || cvs.width, gridH = Number(cvs.dataset.fhGridH) || cvs.height;
        const shown = (parseFloat(cvs.style.width) || cvs.offsetWidth) * Math.min(3, window.devicePixelRatio || 1);
        if (shown > gridW * 1.25 && gridW * 1.25 <= 2400 && cvs.width <= gridW) {
          throw new Error(`the big view is ${Math.round(shown)} px wide on the screen but its surface is only ${cvs.width} — it was not made fine`);
        }
        const strokes = onMain ? useStore.getState().frames.find((x) => x.id === f.id)?.strokes : getStripVersions(f.id, strip)[versionIndex]?.strokes;
        const last = strokes?.[strokes.length - 1];
        const pts = last?.points ?? [];
        if (pts.length < 2) throw new Error('the stroke was not kept');
        const p0 = pts[0], p3 = pts[pts.length - 1];
        const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
        if (!near(p0.x, gridW * 0.2, gridW * 0.03) || !near(p0.y, gridH * 0.2, gridH * 0.03) || !near(p3.x, gridW * 0.8, gridW * 0.03) || !near(p3.y, gridH * 0.7, gridH * 0.03)) {
          throw new Error(`the stroke was saved off the picture's grid: starts ${Math.round(p0.x)},${Math.round(p0.y)} ends ${Math.round(p3.x)},${Math.round(p3.y)} on a ${gridW}×${gridH} grid (surface ${cvs.width}×${cvs.height})`);
        }
      }

      // CLOSING TAKES A MOMENT, AND THE TEST MUST NOT READ THROUGH IT.
      //
      // The big view zooms back into the card over about a fifth of a second,
      // and everything that happens on closing — including which version the
      // card is left showing — happens at the END of that. Reading straight
      // after the call caught the screen mid-animation and reported the state
      // from before, which looked exactly like the fix having failed.
      closeFullscreen();
      const until = Date.now() + 3000;
      while (document.querySelector('.fs-overlay') && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 50));
      }
      if (document.querySelector('.fs-overlay')) throw new Error('the big view would not close');

      if (onMain) return useStore.getState().frames.find((x) => x.id === f.id)?.strokes?.length ?? 0;
      return getStripVersions(f.id, strip)[versionIndex]?.strokes?.length ?? 0;
    },

    openBigView(frameIndex, strip, versionIndex) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      ensureStripVersions(f.id, strip);
      closeFullscreen();
      openFullscreen(f.id, versionIndex, strip, 'draw');
    },
    strokeInOpenBigView(frameIndex, strip, versionIndex) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const cvs = document.getElementById(`fs_cvs_${f.id}_${versionIndex}`) as HTMLCanvasElement | null;
      if (!cvs) throw new Error(`the big view is not open on frame ${frameIndex + 1} ${strip} ${versionIndex + 1}`);
      const r = cvs.getBoundingClientRect();
      const at = (dx: number, dy: number) => ({ clientX: r.left + r.width * dx, clientY: r.top + r.height * dy, bubbles: true });
      cvs.dispatchEvent(new MouseEvent('mousedown', at(0.3, 0.8)));
      cvs.dispatchEvent(new MouseEvent('mousemove', at(0.5, 0.6)));
      cvs.dispatchEvent(new MouseEvent('mousemove', at(0.7, 0.4)));
      cvs.dispatchEvent(new MouseEvent('mouseup', at(0.7, 0.4)));
      return getStripVersions(f.id, strip)[versionIndex]?.strokes?.length ?? 0;
    },
    async closeBigView() {
      closeFullscreen();
      const until = Date.now() + 3000;
      while (document.querySelector('.fs-overlay') && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    },
    // WHERE THE LINES STAND (9 Dec): each line's height on the picture, in tenths —
    // so a test can say WHICH line came back, not only how many there are.
    strokeHeights(frameIndex, strip = 'ver', versionIndex = 0) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const gridH = f.cropH || 540;
      const strokes = (strip as string) === 'main' ? (f.strokes ?? []) : (getStripVersions(f.id, strip)[versionIndex]?.strokes ?? []);
      return strokes.filter((st) => st.type !== 'text' && st.points?.length)
        .map((st) => Math.round((st.points![0].y / gridH) * 10));
    },
    strokeCount(frameIndex, strip = 'ver', versionIndex = 0) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      return getStripVersions(f.id, strip)[versionIndex]?.strokes?.length ?? 0;
    },

    cardShowing(frameIndex) {
      const s = useStore.getState();
      const f = s.frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const cc = s.crossCompare[f.id] ?? -1;
      return cc < 0 ? 'main' : `${s.crossCompareStrip[f.id] ?? 'ver'} ${cc + 1}`;
    },

    viewMode() { return String(useStore.getState().currentViewMode); },
    async camModeNow() { return (await import('./camMode')).getCamMode(); },

    setView(mode) { setViewMode(mode as never); },

    scrollPosition() {
      const el = whatIsScrolling();
      return el ? el.scrollTop : Math.round(window.scrollY);
    },

    scrollTo(y) {
      const el = whatIsScrolling();
      if (el) el.scrollTop = y; else window.scrollTo(0, y);
    },

    scrollerName() {
      const el = whatIsScrolling();
      if (!el) return 'the window';
      return el.id || el.tagName.toLowerCase();
    },

    swipeCard(frameIndex) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const holders = [
        `.grid3x2-card-wrap[data-g3fid="${f.id}"] .canvas-wrap`,
        `.frame-card[data-mfid="${f.id}"] .canvas-wrap`,
        `.frame-card[data-vfid="${f.id}"] .canvas-wrap`,
      ];
      let el: HTMLElement | null = null;
      for (const h of holders) {
        const found = document.querySelector(h) as HTMLElement | null;
        if (found) { el = found; break; }
      }
      if (!el) throw new Error(`no canvas to swipe on frame ${frameIndex}`);
      const r = el.getBoundingClientRect();
      const y = r.top + r.height / 2;
      // Proper Touch objects. A plain object looks close enough to read but
      // WebKit refuses it outright — "Type error" — which is what the first
      // attempt at this got.
      const touch = (x: number) => {
        const t = new Touch({ identifier: 1, target: el as EventTarget, clientX: x, clientY: y });
        return { bubbles: true, cancelable: true, touches: [t], changedTouches: [t], targetTouches: [t] };
      };
      // Right to left across the picture — the swipe that shows the version.
      el.dispatchEvent(new TouchEvent('touchstart', touch(r.right - 20)));
      el.dispatchEvent(new TouchEvent('touchmove', touch(r.left + r.width * 0.5)));
      el.dispatchEvent(new TouchEvent('touchmove', touch(r.left + 20)));
      el.dispatchEvent(new TouchEvent('touchend', touch(r.left + 20)));
    },

    openOrder(orderIndex) {
      const o = useStore.getState().sortOrders[orderIndex];
      if (!o) throw new Error(`no shooting order at ${orderIndex}`);
      openSortEditView(o.id);
    },
    /** The project's story flow, opened the way the SORT BY menu opens it (10 Dec). */
    openStoryFlow() { openOrderView('__storyflow__'); },

    orderBeingEdited() { return useStore.getState().sortEditingId ?? null; },

    closeOrder() { closeSortMode(); },

    lookAtStrip(frameIndex, strip) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      ensureStripVersions(f.id, strip);
    },

    versionLabels(frameIndex, strip = 'ver') {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      return getStripVersions(f.id, strip).map((v) => v.label ?? '');
    },

    putPicture(frameIndex, dataUrl) {
      const s = useStore.getState();
      const f = s.frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      // ON THE MAIN FRAME, which is what the card is showing.
      //
      // The first two attempts put it on a version, which is real but is not on
      // screen unless the card has been cross-swiped to it — so the test watched
      // a card that was showing the main frame and quite correctly reported
      // nothing there. The picture goes where the eye is.
      useStore.setState({
        frames: s.frames.map((x, i) => (i === frameIndex
          ? { ...x, src: dataUrl, r2Key: undefined } : x)),
      } as never);
      if (f.serverFrameId) markFrameDirty(f.serverFrameId);
      stampChangedContent();
      (window as never as { __fh_renderAll?: () => void }).__fh_renderAll?.();
    },

    cardIsBlank(frameIndex, strip = 'ver', versionIndex = 0) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const ids = [
        `g3_mc_${f.id}`,
        `g4_mc_${f.id}`,
        `ov_mc_${f.id}`,
        `mcvs_${f.id}`,
        `g3_vc_${f.id}_${versionIndex}`,
        `g4_vc_${f.id}_${versionIndex}`,
        `ov_vc_${f.id}_${versionIndex}`,
        `cvs_${strip}_${f.id}_${versionIndex}`,
      ];
      // ON SCREEN, not merely in the page. The strip columns stay in the
      // document while 3x2 is showing, so the first attempt at this measured a
      // hidden canvas that nothing had painted, and called it blank.
      const showing = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1;
      };
      let cvs: HTMLCanvasElement | null = null;
      for (const id of ids) {
        const el = document.getElementById(id) as HTMLCanvasElement | null;
        if (el && showing(el)) { cvs = el; break; }
      }

      // A MAIN FRAME HOLDING A PICTURE IS NOT A CANVAS AT ALL.
      //
      // It is a plain picture element, and there is no canvas on that card. The
      // test looked only for canvases and reported "nothing on screen" three
      // times before this was noticed — which is also why the flash was never
      // going to be explained by the canvas alone.
      if (!cvs) {
        const holders = [
          `[data-g3fid="${f.id}"]`, `[data-mfid="${f.id}"]`,
          `[data-ofid="${f.id}"]`, `[data-vfid="${f.id}"]`,
        ];
        for (const h of holders) {
          const img = document.querySelector(`${h} img`) as HTMLImageElement | null;
          if (img && showing(img)) {
            return !(img.complete && img.naturalWidth > 0);
          }
        }
      }

      if (!cvs) throw new Error(`no canvas visible for frame ${frameIndex}. `
        + `Looked for: ${ids.join(', ')}. `
        + `On the page: ${Array.from(document.querySelectorAll('canvas'))
          .map((c) => `${c.id}${showing(c as HTMLElement) ? '' : ' (hidden)'}`)
          .join(', ') || 'no canvas at all'}`);
      const ctx = cvs.getContext('2d');
      if (!ctx) throw new Error('the canvas has no drawing surface');
      const px = ctx.getImageData(0, 0, cvs.width, cvs.height).data;
      for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) return false;
      return true;
    },

    setScribbleMode(on) {
      if (useStore.getState().scribbleMode !== on) toggleScribbleMode();
      attachScribbleOverlays();
    },

    scribbleOn(frameIndex) {
      const { cvs, at } = scribbleAim(frameIndex);
      cvs.dispatchEvent(new PointerEvent('pointerdown', at(0.3, 0.3)));
      cvs.dispatchEvent(new PointerEvent('pointermove', at(0.4, 0.4)));
      cvs.dispatchEvent(new PointerEvent('pointermove', at(0.55, 0.5)));
      cvs.dispatchEvent(new PointerEvent('pointermove', at(0.7, 0.6)));
      cvs.dispatchEvent(new PointerEvent('pointerup', at(0.7, 0.6)));

      return useStore.getState().frames[frameIndex]?.scribbles?.length ?? 0;
    },

    scribbleStart(frameIndex) {
      const { cvs, at } = scribbleAim(frameIndex);
      cvs.dispatchEvent(new PointerEvent('pointerdown', at(0.3, 0.3)));
      cvs.dispatchEvent(new PointerEvent('pointermove', at(0.4, 0.4)));
      cvs.dispatchEvent(new PointerEvent('pointermove', at(0.5, 0.45)));
    },

    scribbleEnd(frameIndex) {
      // Deliberately asks the page for the layer AGAIN, rather than remembering
      // the one the stroke began on. If the app threw that canvas away and made
      // a new one, this is a pen coming up on a canvas that never saw it go
      // down — which is exactly what happens to a person's hand.
      const { cvs, at } = scribbleAim(frameIndex);
      cvs.dispatchEvent(new PointerEvent('pointermove', at(0.65, 0.55)));
      cvs.dispatchEvent(new PointerEvent('pointerup', at(0.65, 0.55)));
      return useStore.getState().frames[frameIndex]?.scribbles?.length ?? 0;
    },

    scribbleQuickTick(frameIndex) {
      // A FINGER, on purpose: a finger is allowed 400ms and 30 pixels before the
      // app calls it a tap. That is the generous branch, and the dangerous one.
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const card = document.querySelector(`.grid3x2-card-wrap[data-g3fid="${f.id}"]`) as HTMLElement | null;
      if (!card) throw new Error(`frame ${frameIndex} has no card in the 3x2 grid`);
      const cvs = document.querySelector('.scribble-page-canvas') as HTMLCanvasElement | null;
      if (!cvs) throw new Error('the scribble layer is not on the page');
      const r = card.getBoundingClientRect();
      // A tick: down, across and down by about twenty pixels, back up a little.
      // Never more than thirty from the start, and over in a few milliseconds.
      const px = (x: number, y: number) => ({
        clientX: r.left + r.width * 0.4 + x,
        clientY: r.top + r.height * 0.4 + y,
        bubbles: true, pointerId: 1, pointerType: 'touch', isPrimary: true,
      });
      cvs.dispatchEvent(new PointerEvent('pointerdown', px(0, 0)));
      cvs.dispatchEvent(new PointerEvent('pointermove', px(6, 8)));
      cvs.dispatchEvent(new PointerEvent('pointermove', px(12, 16)));
      cvs.dispatchEvent(new PointerEvent('pointermove', px(18, 6)));
      cvs.dispatchEvent(new PointerEvent('pointermove', px(22, -4)));
      cvs.dispatchEvent(new PointerEvent('pointerup', px(22, -4)));
    },

    lastScribbleSpan(frameIndex) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const all = f.scribbles ?? [];
      const last = all[all.length - 1];
      if (!last || !last.points || last.points.length === 0) return 0;
      let far = 0;
      const a = last.points[0];
      for (const p of last.points) {
        const dx = p.x - a.x, dy = p.y - a.y;
        far = Math.max(far, Math.sqrt(dx * dx + dy * dy));
      }
      return far;
    },

    scribbleCount(frameIndex) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      return f.scribbles?.length ?? 0;
    },

    scribbleSurface() {
      const cvs = document.querySelector('.scribble-page-canvas') as HTMLCanvasElement | null;
      const page = document.querySelector('.grid3x2-container') as HTMLElement | null;
      if (!cvs || !page) return null;
      return { points: cvs.width * cvs.height, width: cvs.width, height: cvs.height,
        top: parseFloat(cvs.style.top || '0') || 0, covers: parseFloat(cvs.style.height || '0') || 0, page: page.scrollHeight };
    },
    scribbleInkAt(frameIndex, dx, dy) {
      const f = useStore.getState().frames[frameIndex];
      if (!f) throw new Error(`no frame at ${frameIndex}`);
      const card = document.querySelector(`.grid3x2-card-wrap[data-g3fid="${f.id}"]`) as HTMLElement | null;
      const cvs = document.querySelector('.scribble-page-canvas') as HTMLCanvasElement | null;
      if (!card || !cvs) throw new Error('no card or no scribble surface on the page');
      const r = card.getBoundingClientRect();
      const c = cvs.getBoundingClientRect();
      if (c.width <= 0 || c.height <= 0) return false;
      const x = Math.round(((r.left + r.width * dx) - c.left) / c.width * cvs.width);
      const y = Math.round(((r.top + r.height * dy) - c.top) / c.height * cvs.height);
      const box = 8;
      if (x < -box || y < -box || x > cvs.width + box || y > cvs.height + box) return false;   // the surface does not lie there
      const ctx = cvs.getContext('2d');
      if (!ctx) return false;
      const x0 = Math.max(0, x - box), y0 = Math.max(0, y - box);
      const w = Math.max(1, Math.min(cvs.width, x + box) - x0), h = Math.max(1, Math.min(cvs.height, y + box) - y0);
      const px = ctx.getImageData(x0, y0, w, h).data;
      for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) return true;
      return false;
    },
    scribbleAcross(fromIndex, toIndex) {
      const a = scribbleAim(fromIndex);
      const b = scribbleAim(toIndex);
      const cvs = a.cvs;
      const A = a.at(0.6, 0.5), B = b.at(0.4, 0.5);
      const mid = (t: number) => ({ ...A, clientX: (A.clientX as number) + ((B.clientX as number) - (A.clientX as number)) * t,
        clientY: (A.clientY as number) + ((B.clientY as number) - (A.clientY as number)) * t });
      cvs.dispatchEvent(new PointerEvent('pointerdown', A));
      for (const t of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) cvs.dispatchEvent(new PointerEvent('pointermove', mid(t)));
      cvs.dispatchEvent(new PointerEvent('pointermove', B));
      cvs.dispatchEvent(new PointerEvent('pointerup', B));
    },

    async push() { await flushSyncNow(); },

    async saveThisProject() { await saveNow({ pressed: true }); },   // = the SAVE button
    /** SAVE AS NEW, on whatever is on screen — the app's own path (#523). */
    async saveAsNewProject(name: string) { await carryOnAsNewProject(name); },

    /** Start a fetch and DO NOT wait for it (#425).
     *
     *  A pull decides which project it is for at the top and then waits on the
     *  network; opening another project during that wait is the whole fault.
     *  The door does not simulate any of that — it calls the app's own pullNow
     *  and returns, so the test can open another project while the real answer
     *  is genuinely still in the air. */
    startPullWithoutWaiting() { pullNow(); },

    waveSaveReminderAway() { markSaveOffered(); },
    async deviceSaveShape() {
      const [{ rawSaveForTest, loadSnapshot, snapshotFromStore }, { countPictures, picNames }] = await Promise.all([import('./persistence'), import('./picStore')]);
      const cp = getCurrentProject();
      const lying = countPictures(await rawSaveForTest());
      const read = countPictures(await loadSnapshot());
      const live = countPictures(snapshotFromStore(cp.projectId, cp.name));   // exactly what a save is made from
      return { insideTheSave: lying.inside, namedByTheSave: lying.named, onTheDevice: (await picNames()).length,
               readBack: read.inside, readBackLengths: read.lengths, live: live.inside, liveLengths: live.lengths };
    },
    async copyListAndStore() {
      const { listPending, pendingIndexAndStore } = await import('./persistence');
      await listPending();                       // as the app does: mends the list if it must
      return pendingIndexAndStore();
    },
    async deviceCopies() {
      const { listPending, isArchived, isDeletedCopy } = await import('./persistence');
      const all = await listPending();
      return all.filter((r) => !isArchived(r) && !isDeletedCopy(r))
        .map((r) => ({ name: r.name, projectId: r.projectId, parked: !!r.parkedAt }));
    },
    read() {
      const s = useStore.getState();
      return {
        projectId: getCurrentProject().projectId,
        projectName: getCurrentProject().name,
        frames: s.frames.map((f) => ({
          id: String(f.id),
          serverFrameId: f.serverFrameId,
          label: f.label ?? '',
          text: f.textContent ?? '',
        })),
        categories: (s.needDefinitions?.tabs ?? []).map((t) => t.name),
        setups: s.setups.map((su) => su.name),
        storyBreaks: (s.storyFlowBreaks ?? []).map((b) => ({ id: b.id, text: b.text, position: b.position, groupId: b.groupId ?? null })),
        unsent: [...getDirtyFrameIds()],
        // THE GROUPS, BY LABEL, for exactly the reason the orders are (#489).
        // frameIds holds this device's private numbers, and a group is the
        // story flow when you are inside it — so a test has to be able to hold
        // one device's group against the other's.
        groups: s.groups.map((g) => ({
          id: g.id,
          name: g.name,
          frames: g.frameIds.map((n) => s.frames.find((f) => f.id === n)?.label ?? `?${n}`),
          hidden: g.hiddenFrameIds.map((n) => s.frames.find((f) => f.id === n)?.label ?? `?${n}`),
        })),
        orders: s.sortOrders.map((o) => ({
          id: o.id,
          name: o.name,
          // frameOrder holds this device's internal frame numbers, which mean
          // nothing on the other device. Turn them into the labels a person
          // reads, so a test compares what is actually on the two screens.
          frames: o.frameOrder.map((n) => s.frames.find((f) => f.id === n)?.label ?? `?${n}`),
          breaks: o.breaks.map((b) => ({ id: b.id, text: b.text, position: b.position })),
        })),
      };
    },
  };

  (window as never as { __fh_test?: TestDoor }).__fh_test = door;
}
