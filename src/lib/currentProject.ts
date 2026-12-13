// "Current project" coordination. Tracks the in-flight project — its server
// id (if saved), name, dirty flag — and debounces persistence to IndexedDB
// whenever the storyboard changes.
//
// ═══════════════════════════════════════════════════════════════════════════
// SYNC RULES (v4.7.010) — in plain English
// ═══════════════════════════════════════════════════════════════════════════
//
// PUSH (sending your changes to the server):
//  1. When you make a change, it waits 5 seconds then pushes — so rapid
//     actions batch into one push instead of flooding the server.
//  1b. During continuous work (changes every few seconds), the 5s timer
//      keeps resetting. To prevent data from never reaching the cloud,
//      a push fires every 5 seconds regardless of debounce.
//  1c. DELTA PUSH: only frames that changed since the last push are sent.
//      A fingerprint (lightweight string hash) tracks each frame's state.
//      The server UPSERTs dirty frames without touching clean ones.
//  2. When you leave the tab (blur), it pushes immediately — your work is
//     saved before you switch to another device.
//  3. Only NEW images get uploaded — images already in R2 reuse their key.
//  4. If the push fails (offline), it retries when you come back online.
//  5. If the server says "conflict" (409), it pulls first, then you can push.
//  6. Never pushes while a pull is loading or the project is still opening.
//
// PULL (getting the other device's changes):
//  7. When you open/switch to the tab, it checks for newer cloud data.
//  8. After the app boots from saved state, it pulls once (1.5s delay).
//  9. Per-frame merge: your dirty frames stay, clean frames take cloud.
// 10. If the same frame was changed on both devices → side-by-side picker.
// 11. Images that haven't changed are kept from local cache (no re-download).
//
// HEARTBEAT (device lock — prevents two people editing at once):
// 12. While you're active, your device sends a "heartbeat" every 5 seconds.
// 13. When you switch devices, the new device sees the heartbeat and waits.
// 14. When the first device goes idle (10s), heartbeat stops → lock clears.
// 15. Pull runs in parallel with the lock wait — data is ready instantly.
//
// SAFETY:
// 16. System actions (pulls, loads, renders) are wrapped so they don't
//     accidentally trigger a push of stale data.
// 17. Tombstones track frame/version deletions so they sync across devices.
// 18. Image-count guard refuses to push zero-image state over good data.
// ═══════════════════════════════════════════════════════════════════════════

import { forgetArriving } from './lazyPictures';
import { useStore } from '../store/state';
import { trace } from './syncTrace';
import { markWork } from './whereTheTimeGoes';
import { clearSnapshot, saveSnapshot, lastSaveWasWhole, snapshotFromStore, savePending, clearPending, listPending, markPendingWarned, markPendingUploaded, sweepUploaded, isArchived, storageEstimate } from './persistence';
import { isLoggedIn } from './session';
import { stampChangedSettings, exportSettingStamps, settingsNeedPush } from './projectSettings';
import { stampChangedContent, exportChangeStamps } from './changeStamps';
import { makeRetryClock } from './retryWait';
import { isStorageFull, storageFullFromServer, onStorageFreed } from './storageMeter';
import { goneForGood, whatWentWrong } from './projectGone';
import { provisionalName } from './provisionalName';

interface CurrentProject {
  /** Server-side UUID once the project has been saved. Null = local-only. */
  projectId: string | null;
  /** User-given name, or null until the user names the project. */
  name: string | null;
  /** ms timestamp of last successful cloud sync; null if never synced. */
  lastSavedAt: number | null;
  /** True when local has unpersisted changes vs. last cloud save. */
  dirty: boolean;
}

let cp: CurrentProject = { projectId: null, name: null, lastSavedAt: null, dirty: false };

/**
 * Identity of the open project ON THIS DEVICE, which exists even before the
 * project has ever reached the cloud. Without it, a project that has never
 * been saved has nothing to be filed under, and starting a second project
 * would overwrite it — the exact case we must never lose.
 */
let _localId: string = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** Key the open project is filed under while its work is unsent. */
function unsentKey(): string {
  return cp.projectId ?? _localId;
}

/** A different project is becoming the open one — give it its own identity. */
export function newLocalProjectIdentity(): void {
  _localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
const listeners = new Set<() => void>();

/** While the screen is held (see render.ts) nobody is told that "the open
 *  project" changed — it has not, for the person; they are told once after. */
let _listenersHeld = false;
export function holdProjectListeners(on: boolean): void {
  _listenersHeld = on;
  if (!on) for (const l of listeners) { try { l(); } catch (e) { console.error('[currentProject] listener', e); } }
}

function emit(): void {
  if (!_listenersHeld) for (const l of listeners) {
    try { l(); } catch (e) { console.error('[currentProject] listener', e); }
  }
}

export function getCurrentProject(): CurrentProject { return { ...cp }; }

export function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function setCurrentProject(p: { projectId: string | null; name: string | null; lastSavedAt?: number | null }): void {
  cp = {
    projectId: p.projectId,
    name: p.name,
    lastSavedAt: p.lastSavedAt ?? (p.projectId ? Date.now() : null),
    dirty: false,
  };
  if (!p.projectId) newLocalProjectIdentity();   // a project of its own on this device
  scheduleAutosave();
  emit();
}

export function setProjectName(name: string): void {
  cp = { ...cp, name };
  cp.dirty = true;
  scheduleAutosave();
  emit();
}

export function markSaved(projectId: string): void {
  cp = { ...cp, projectId, lastSavedAt: Date.now(), dirty: false };
  scheduleAutosave();
  emit();
  try { _afterSaved?.(); } catch { /* never in the way of a save */ }
}

/**
 * @param keepDeviceSave true when the device's save of the open project must
 *   stay: at START, after an unsent copy of ANOTHER project stood in (12 Oct,
 *   run 364). This used to wipe that save too — so every start that tried a
 *   copy, sent or not, then found no project to restore and opened the list.
 *   Roman's iPad: "the start ended on an empty screen".
 */
export function clearCurrentProject(opts: { keepDeviceSave?: boolean } = {}): void {
  forgetArriving();          // the pictures still coming for the project that leaves, their bar, their previews
  cp = { projectId: null, name: null, lastSavedAt: null, dirty: false };
  _dirty = false;
  _dirtyFrameIds.clear();
  _saveOffered = false;                       // the next project gets its own reminder first (#524)
  _unnamedTraced = false;
  // The next project is a different thing on this device and must be filed
  // separately — otherwise two projects that never reached the cloud would
  // share one key and the second would overwrite the first.
  newLocalProjectIdentity();
  emit();
  // Only the "currently open" record is cleared. Anything the server has not
  // confirmed stays exactly where it is, under its own key.
  if (!opts.keepDeviceSave) void clearSnapshot();
}

// ---------------------------------------------------------------------------
// Autosave: persist the storyboard to IDB with debounce.
// ---------------------------------------------------------------------------

const AUTOSAVE_DEBOUNCE_MS = 2_000;  // Was 800 — give rapid actions room to finish
let autosaveTimer: number | null = null;
let cloudSyncInFlight = false;

// Lazy-loaded to avoid circular imports (accountFlow → currentProject).
let _syncFn: ((projectId: string) => Promise<void>) | null = null;

/** Creates the project on the server and uploads it — used for a project made
 *  offline that has no cloud id yet, so a plain push cannot carry it. */
let _createAndSyncFn: (() => Promise<void>) | null = null;
export function registerCreateAndSync(fn: () => Promise<void>): void {
  _createAndSyncFn = fn;
}
let _pullFn: ((force?: boolean) => Promise<void>) | null = null;
let _pullInFlight = false;

/**
 * Called once from accountFlow.ts at boot to hand us the sync function
 * without creating a circular import.
 */
export function registerCloudSync(fn: (projectId: string) => Promise<void>): void {
  _syncFn = fn;
}

/**
 * Called once from accountFlow.ts at boot to hand us the pull function
 * so we can trigger a pull when a push gets a 409 conflict.
 */
export function registerPullFn(fn: (force?: boolean) => Promise<void>): void {
  _pullFn = fn;
}

/** Ask for whatever is waiting, now. Used when a shooting order closes (#380):
 *  the fetching was held while it was open, and this is it catching up. */
export function pullNow(): void {
  // NOT ON TOP OF A SAVE THAT IS STILL GOING UP (10 Dec, Roman's iPad). The order
  // is closed with "send, and only then catch up" — but when a save is already
  // in the air the sending returns at once ("push skipped: a push is already
  // running") and this fetch, being forced, went past every guard: the server's
  // answer landed on 135 shots it had not been given yet. Now it waits for the
  // save to come back, sends what changed meanwhile, and only then fetches.
  if (cloudSyncInFlight) {
    if (_catchUpWaits !== null) return;                    // already waiting — one is enough
    trace('  the catch-up waits: a save is still going up');
    const since = Date.now();
    _catchUpWaits = window.setInterval(() => {
      if (cloudSyncInFlight && Date.now() - since < 15 * 60_000) return;
      if (_catchUpWaits !== null) { window.clearInterval(_catchUpWaits); _catchUpWaits = null; }
      if (cloudSyncInFlight) { trace('  the catch-up is dropped: the save is still going up after 15 minutes — the next ordinary fetch brings it'); return; }
      void flushSyncNow().finally(() => pullNow());
    }, 500);
    return;
  }
  // FORCED, on purpose. An ordinary ask is turned away by the "not too often"
  // guard, and then nothing arrives at all — holding the fetching is only
  // holding, it has to catch up the moment the order is closed (#380).
  void _pullFn?.(true);
}
let _catchUpWaits: number | null = null;

/** Called by accountFlow to tell push-sync to pause during a pull. */
export function setPullInFlight(v: boolean): void {
  _pullInFlight = v;
}

/** Pause all cloud sync (used during project switches to prevent cross-contamination). */
let _projectSwitchInFlight = false;
/** A PROJECT IS BEING OPENED: from the tap in the list until every picture is
 *  in. For all of that time the screen already holds the NEW project while the
 *  app still calls the OLD one "open" — so nothing may be fetched, sent or
 *  saved under the old one's name meanwhile (12 Nov, see tryPullFromCloud). */
export function isProjectSwitchInFlight(): boolean { return _projectSwitchInFlight; }
let _projectSwitches = 0;
/** How many times a project has been opened from the list — to notice, after
 *  waiting for the server, that one was opened in the meantime. */
export function projectSwitchCount(): number { return _projectSwitches; }
let _projectOpenedAt = 0;
/** ms since a project was last put on the screen (opened, or its opening finished). */
export function msSinceProjectOpened(): number { return Date.now() - _projectOpenedAt; }

/**
 * WHICH PROJECT A LONG JOB IS FOR (12 Nov, Roman: "we have to keep track of
 * these commands that are still somewhere").
 *
 * A save, a fetch, an upload: each starts for the project on the screen, waits
 * for the server, and comes back. In between the person may have opened
 * another project, begun a new one, or be in the middle of opening one. The
 * job takes this token when it starts and asks `isAnotherProjectNow(token)`
 * every time it comes back from waiting; if the answer is yes it steps back and
 * touches nothing — not the open project's name, not its shots, not its memory.
 */
export function openProjectToken(): string { return `${_projectSwitches}|${_localId}`; }
export function isAnotherProjectNow(token: string): boolean {
  return _projectSwitchInFlight || openProjectToken() !== token;
}
/** Thrown by a push that found another project on the screen when it came back. */
export class AnotherProjectNow extends Error {
  constructor() { super('another project was opened while this was in the air'); this.name = 'AnotherProjectNow'; }
}

export function setProjectSwitchInFlight(v: boolean): void {
  if (v) _projectSwitches++;
  _projectOpenedAt = Date.now();
  _projectSwitchInFlight = v;
}

/** True when the last cloud pull failed to load all images from R2.
 *  While set, both IDB autosave and cloud sync push are blocked. */
let _pullIncomplete = false;
export function setPullIncomplete(v: boolean): void { _pullIncomplete = v; }
export function isPullIncomplete(): boolean { return _pullIncomplete; }

// ---------------------------------------------------------------------------
// SYNC ENGINE — event-driven, no interval
// ---------------------------------------------------------------------------
//
// _isSystemAction: true while applying cloud data / loading projects.
//   When true, Zustand subscriber skips marking changes as dirty.
//
// _dirty: true when user has made changes that need pushing.
//
// _dirtyFrameIds: server UUIDs of frames modified by the user since last push.
//   Used during pull to decide which frames to keep (local) vs take (cloud).
// ---------------------------------------------------------------------------

let _isSystemAction = false;
let _dirty = false;
const _dirtyFrameIds = new Set<string>();

/** Wrap system operations (pull, load, apply snapshot) to prevent
 *  their setState calls from being treated as user changes. */
export function beginSystemAction(): void { _isSystemAction = true; }
export function endSystemAction(): void { _isSystemAction = false; }
export function isSystemAction(): boolean { return _isSystemAction; }

/** True when user has made unpushed changes. */
export function isDirty(): boolean { return _dirty; }

/** Get the set of server frame UUIDs modified locally since last push. */
export function getDirtyFrameIds(): ReadonlySet<string> { return _dirtyFrameIds; }

// The fingerprint record lives in accountFlow; these are registered at boot so
// the snapshot can carry it without the two modules importing each other.
let _fingerprintsOut: (() => Record<string, string>) | null = null;
/** Deletions still to send, for the local save (#327). */
let _tombstonesOut: (() => Array<{ id: string; entity_type: 'frame' | 'version';
  entity_id: string; deleted_at: number; device_id: string }>) | null = null;
export function registerTombstoneBridge(out: typeof _tombstonesOut): void {
  _tombstonesOut = out;
}
let _fingerprintsIn: ((m: Record<string, string>) => void) | null = null;

/** Told about a push that got no answer, so the connection can be watched.
 *  Registered from accountFlow at boot — the two modules must not import each
 *  other. */
let _lastRememberedTraced = -1;
let _watchForConnection: (() => void) | null = null;
export function registerConnectionWatch(fn: () => void): void { _watchForConnection = fn; }

/** Asked when the server says a project is not there any more (#465). Lives in
 *  accountFlow, where the dialog and the re-save can reach each other. */
let _projectGoneOut: ((projectId: string, forGood: boolean) => void) | null = null;
export function registerProjectGone(fn: (projectId: string, forGood: boolean) => void): void {
  _projectGoneOut = fn;
}

/** Projects the server has told us are not there. Nothing is retried for these
 *  — a 404 does not heal — but nothing is thrown away either. */
const _goneProjectIds = new Set<string>();

/** Told when the question has been answered, or when something got through for
 *  a project we had written off — see `noteTheProjectIsAlive` (#468). */
let _projectAliveOut: ((projectId: string) => void) | null = null;
export function registerProjectAlive(fn: (projectId: string) => void): void {
  _projectAliveOut = fn;
}

/** Called when the answer has been given, or the project saved as a new one. */
export function projectIsBackFromTheDead(projectId: string): void {
  _goneProjectIds.delete(projectId);
}

/**
 * SOMETHING GOT THROUGH — SO IT IS NOT DELETED (#468).
 *
 * A project can be deleted, RECOVERED from the project list, and deleted again.
 * Two things went wrong without this:
 *
 *   1. once written off, the background retry skipped it for ever, so this
 *      device never noticed the recovery — it simply stopped talking
 *   2. the question was remembered as answered, so a SECOND deletion was never
 *      mentioned at all
 *
 * Any success at all — a push, a pull — is proof the project is there, and puts
 * everything back as it was.
 */
export function noteTheProjectIsAlive(projectId: string): void {
  if (!_goneProjectIds.has(projectId)) { _projectAliveOut?.(projectId); return; }
  _goneProjectIds.delete(projectId);
  trace('the project is on the server again — back to normal');
  _projectAliveOut?.(projectId);
}

/**
 * The server does not have this project. Stop pushing at it, say so in the log,
 * and let accountFlow ask the question. NOT an outage — so no offline notice,
 * which is the message that was lying to Roman all morning.
 */
export function noteTheProjectIsGone(projectId: string, forGood = false): void {
  const first = !_goneProjectIds.has(projectId);
  _goneProjectIds.add(projectId);
  if (first) trace(`the server does not have this project any more${forGood ? ' — deleted for good' : ''} — not trying again`);
  _projectGoneOut?.(projectId, forGood);
}

export function registerFingerprintBridge(
  out: () => Record<string, string>,
  into: (m: Record<string, string>) => void,
): void {
  _fingerprintsOut = out;
  _fingerprintsIn = into;
}

/** "Does any shot differ from what the server was last given?" — answered by
 *  accountFlow, which keeps that record; asked here when the flag is off (#521). */
let _anyShotUnsent: (() => boolean) | null = null;
export function registerUnsentCheck(fn: () => boolean): void { _anyShotUnsent = fn; }

/** The server's clock at the last answer, read the same indirect way (#284). */
let _heardAtOut: (() => number) | null = null;
export function registerHeardAtBridge(out: () => number): void { _heardAtOut = out; }

/** Restore what the server already had, saved before the app was closed. */
export function adoptPushedFingerprints(m: Record<string, string> | undefined): void {
  if (m && _fingerprintsIn) _fingerprintsIn(m);
}

/** Restore the unconfirmed-frame list saved before the app was closed. */
export function adoptDirtyFrameIds(ids: string[] | undefined | null): void {
  if (!ids || ids.length === 0) return;
  for (const id of ids) _dirtyFrameIds.add(id);
  _dirty = true;   // there is work here the server has not taken
}

/** Explicitly mark a frame dirty by its server UUID.
 *  Use this for in-place mutations (e.g. setting noteHolder.note) where
 *  the object reference doesn't change so the ref-based subscriber can't
 *  detect the change automatically. */
/**
 * A HAND ON THE PAGE HOLDS THE FETCHING BACK (#371).
 *
 * Roman's rule, and a better one than the two I tried: "a device you write on in
 * scribble does not need to pull new stuff from the server while your pen is
 * down — and maybe pause for five seconds after the last stroke."
 *
 * Both earlier attempts held back the REDRAW, which tears the screen: the layer
 * ends up not rebuilt at all, or rebuilt from notes taken before the person
 * finished. Holding the FETCH instead costs nothing — nothing is torn down,
 * nothing goes stale, and the fetch simply happens a moment later when the
 * heartbeat comes round again.
 *
 * The grace period matters as much as the stroke itself: a series of quick marks
 * has gaps between them, and a rebuild landing in one of those gaps is the same
 * interruption.
 */
let _lastStrokeAt = 0;
const HAND_STILL_WARM_MS = 5_000;

/** Called when a stroke ends, wherever it was drawn. */
export function noteStrokeEnded(): void { _lastStrokeAt = Date.now(); }

/** Is somebody drawing, or have they only just stopped? */
export function handIsBusy(): boolean {
  if (useStore.getState().drawingInProgress) return true;
  return Date.now() - _lastStrokeAt < HAND_STILL_WARM_MS;
}

/**
 * For the log only (#463). Item 8 on the list is "a forced fetch ignores the
 * hand-busy guard", and the one path that matters is the fetch after the server
 * refused a push as stale. Before changing anything there we want to SEE it:
 * how long ago the hand stopped, each time that fetch fires. Infinity means no
 * stroke has been drawn on this device at all.
 */
export function msSinceLastStroke(): number {
  return _lastStrokeAt === 0 ? Infinity : Date.now() - _lastStrokeAt;
}

export function markFrameDirty(serverFrameId: string): void {
  _dirtyFrameIds.add(serverFrameId);
  _changeSerial++;
}

/**
 * THE FRAME LOST — LET IT GO (#307).
 *
 * The server refused this frame because its own copy was changed later. Ours is
 * not work to protect any more; it is simply out of date.
 *
 * Without this it stayed marked as unsent, so the very next pull PROTECTED it —
 * `keep-local <id>: local frame FOUND` — and the server's newer copy could never
 * land. Two devices each sat on their own drawing, for ever, each believing it
 * had the last word. Exactly what "newer wins" is supposed to prevent.
 */
export function dropDirtyFrame(serverFrameId: string): void {
  _dirtyFrameIds.delete(serverFrameId);
}

/**
 * Treat everything currently in the store as local work the server does not
 * have. Used when the user deliberately opens a copy held on this device: they
 * chose that version, so it must win over the cloud and be uploaded — without
 * this, the next pull quietly replaced it with the cloud copy again.
 */
export function claimStoreAsLocalWork(): void {
  for (const f of useStore.getState().frames) {
    if (f.serverFrameId) _dirtyFrameIds.add(f.serverFrameId);
  }
  _dirty = true;
  cp = { ...cp, dirty: true };
  emit();
}

/**
 * A DELETION IS WORK TOO (#317).
 *
 * Deleting a frame recorded a tombstone and then relied on something else to
 * cause a push. Nothing did. `flushSyncNow` returns immediately when nothing is
 * dirty, and a deletion marked nothing — there is no frame left to mark.
 *
 * So a frame deleted while offline never left the device. On the other device it
 * lived on, and every edit made to it there was thrown away in silence, because
 * the server discards writes to something it has been told is dead. Close the
 * app before the tombstone happened to ride along with some other change and it
 * was gone for good.
 *
 * This says only "there is something to send". It deliberately does NOT add a
 * frame to the unsent set: unsent FRAMES hold a pull back (#305), and a
 * deletion has no reason to.
 */
export function markSomethingToSend(): void {
  _dirty = true;
  _changeSerial++;
  cp = { ...cp, dirty: true };
  emit();
}

/** Called after a successful push to clear dirty state. */
export function clearDirtyState(): void {
  _dirty = false;
  _dirtyFrameIds.clear();
}

/**
 * WORK DONE WHILE A PUSH IS IN THE AIR IS STILL WORK (#496).
 *
 * A push reads the store when it starts and clears "there is something to
 * send" when it returns. Anything changed in between — a break named a second
 * after the previous change sent — was marked clean without ever having been
 * sent, and sat on the device until some unrelated change happened to carry
 * it. Run 158 caught it: a group's break renamed on the desktop, still called
 * BREAK NAME on the iPad a minute later.
 *
 * So a push remembers how many changes it had seen when it began, and on
 * return clears only if nothing has happened since. If something has, the
 * flag stays up and another push follows at once.
 */
let _changeSerial = 0;

/** Where the count stood when a push began. */
export function pushBegan(): { serial: number; frames: string[] } {
  return { serial: _changeSerial, frames: [..._dirtyFrameIds] };
}

/** The push got through. Clear what it carried; keep what came after. Returns
 *  true when there is more to send. */
export function pushSucceeded(began: { serial: number; frames: string[] }): boolean {
  for (const id of began.frames) _dirtyFrameIds.delete(id);
  if (_changeSerial === began.serial) { _dirty = false; _dirtyFrameIds.clear(); return false; }
  trace('  something changed while the push was in the air — sending again');
  _dirty = true;
  return true;
}


// ---------------------------------------------------------------------------
// Action-complete sync: pushes happen at end-of-action via flushSyncNow().
// The debounce below is a SAFETY NET only — catches any state change that
// somehow didn't get an explicit end-of-action sync point.  30 seconds is
// long enough to never interfere with normal operation, short enough to
// catch a missed sync within a reasonable window.
// ---------------------------------------------------------------------------

const SYNC_SAFETY_NET_MS = 30_000;  // 30s safety-net fallback (almost never fires)
let _syncDebounceTimer: number | null = null;

/** Cancel any pending safety-net push timer. Called when the device gains
 *  focus so we don't push stale data before pulling from the server. */
export function cancelPendingPush(): void {
  if (_syncDebounceTimer !== null) {
    clearTimeout(_syncDebounceTimer);
    _syncDebounceTimer = null;
  }
}

/** Safety-net fallback: schedule a push 30s from now.
 *  In normal operation, flushSyncNow() fires at every end-of-action and
 *  cancels this timer — so it almost never reaches zero.  If it does fire,
 *  it means a state change slipped through without an explicit sync point. */
function scheduleSyncSafetyNet(): void {
  if (_pullInFlight) return;
  if (_syncDebounceTimer !== null) clearTimeout(_syncDebounceTimer);
  _syncDebounceTimer = window.setTimeout(() => {
    _syncDebounceTimer = null;
    void runCloudSync();
  }, SYNC_SAFETY_NET_MS);
}

/** The same refusal, at most once every few seconds — a stuck push asks often. */
let _lastRefusal = '';
let _lastRefusalAt = 0;
function traceOnce(msg: string): void {
  if (msg === _lastRefusal && Date.now() - _lastRefusalAt < 5000) return;
  _lastRefusal = msg; _lastRefusalAt = Date.now();
  trace(`  ${msg}`);
}

/**
 * Immediately push if dirty (used on blur and before project switch).
 *
 * `askedByTheFetch` (#496, run 166): the fetch will not fetch on top of unsent
 * work, so it asks for a push first — and the focus path had already raised
 * "a fetch is running" before asking, so this push was refused by the fetch's
 * own flag. Then "pull held back: local work is not on the server yet", and
 * nothing pushed at all: the safety-net timer is cancelled on every focus, and
 * the blur push is refused by the same flag. Both devices sat like that for a
 * minute in the simulator. The fetch has not begun applying anything at the
 * point it asks, so the push it asks for is safe and must not be turned away.
 */
/**
 * NOTHING IS SAVED OR FETCHED FROM THE SHUTTER UNTIL THE PICTURE HAS LANDED (Roman,
 * 11 Nov) — see camera.ts, takeNativePhoto. Not while the camera is merely
 * open: then the app works on as usual. His screen recording showed why: The picture's move into the card is set to 0.3 s. On the phone it
 * stood still for a full second and then simply vanished: in that very second
 * the app started three or four saves, one after the other, and the page had
 * no time to draw a single step of the move. The saves are not lost and not
 * skipped — the one that was asked for is made the moment the hold is over,
 * and the real photo, which arrives a second after the shutter, asks again.
 */
let _heldUntil = 0;
let _heldAsk: number | null = null;
/** Hold saves and fetches for this long from now (a new call replaces the old time). */
export function holdSyncFor(ms: number): void { _heldUntil = Date.now() + ms; }
export function syncIsHeld(): boolean { return syncHeldBecause() !== null; }
/** Is a photo on its way into its card right now (shutter → landed)? */
export function photoIsLanding(): boolean { return Date.now() < _heldUntil; }
/** The hold is over now: whatever was asked for meanwhile is done at once. */
export function releaseSync(): void {
  _heldUntil = 0;
  if (_heldAsk !== null) { clearTimeout(_heldAsk); _heldAsk = null; void flushSyncNow(); }
}

/**
 * …AND WHILE PROJECTS ARE BEING EDITED IN THE LIST (Roman, 11 Nov, his account full for the
 * first time: "when you start deleting projects, the app starts to jump and
 * reload … it should stay in the opened projects modal and let the user work,
 * until he pressed DONE"). Every DELETE NOW frees space, and the moment space
 * was free the app sent what had been waiting and fetched again — redrawing
 * every shot behind the list, after each project. Now nothing is sent or
 * fetched from Edit Projects until Done or closing the list (the two "are
 * you sure" questions in between included); then everything goes at once.
 * Should the list ever vanish without saying so, the hold ends by itself
 * twenty seconds later.
 */
let _listOpen = false;
let _listUnseenSince = 0;
export function setProjectListOpen(open: boolean): void {
  const was = _listOpen;
  _listOpen = open;
  _listUnseenSince = 0;
  if (was && !open) { trace('  editing projects is done — catching up'); void flushSyncNow(); }
}
/** Why nothing may be saved or fetched just now — or null. */
export function syncHeldBecause(): string | null {
  if (Date.now() < _heldUntil) return 'a photo is landing';
  if (_listOpen) {
    const m = document.getElementById('projectListModal');
    const seen = !!m && !m.classList.contains('hidden');
    if (seen) _listUnseenSince = 0;
    else {
      if (!_listUnseenSince) _listUnseenSince = Date.now();
      if (Date.now() - _listUnseenSince > 20000) { _listOpen = false; _listUnseenSince = 0; }
    }
    if (_listOpen) return 'projects are being edited in the list';
  }
  return null;
}

export async function flushSyncNow(askedByTheFetch = false): Promise<void> {
  const held = syncHeldBecause();
  if (held) {
    if (_heldAsk === null) {
      trace(`  push held: ${held}`);
      // Asked again when the hold should be over — and again, while it lasts.
      const again = (): void => {
        if (syncHeldBecause()) { _heldAsk = window.setTimeout(again, 700); return; }
        _heldAsk = null;
        void flushSyncNow();
      };
      _heldAsk = window.setTimeout(again, 700);
    }
    return;
  }
  // Cancel any pending debounce
  if (_syncDebounceTimer !== null) {
    clearTimeout(_syncDebounceTimer);
    _syncDebounceTimer = null;
  }
  if (!_syncFn || !cp.projectId || !isLoggedIn()) {
    // No server id yet (never saved) or not signed in: there is nothing to push,
    // but the work still must not be lost when another project is opened. File
    // it on the device under this project's own key.
    if (_dirty && useStore.getState().frames.length > 0) {
      // Filed for safety, but silent: a project the user has not saved yet is
      // not "failing to reach the cloud" — it was never sent anywhere. The
      // notice belongs to the explicit Save that fails.
      void noticeUnsent(null, cp.name, withMemory(snapshotFromStore(cp.projectId, cp.name)), unsentKey(), false);
    }
    return;
  }
  // SAY WHY A PUSH IS REFUSED (#496, run 165). Two devices sat for a minute
  // each saying "pull held back: local work is not on the server yet" — and the
  // push asked for just before that line was turned away here without a word.
  // Only when there IS something to send, so a quiet device stays quiet.
  if (cloudSyncInFlight) {
    // ASKED WHILE A PUSH IS IN THE AIR (A9, 9 Nov; test 33 runs 581/582, test 55).
    // A picture loaded onto a card changes the card IN PLACE — the store never
    // says "work", only the fingerprint check below finds it, and only when
    // somebody asks for a push. This ask came while a push was running and
    // used to be dropped on the floor: nothing asked again, the picture sat
    // on the device until the next heartbeat — or, with three pictures in a
    // row, for ever. The ask is kept and repeated the moment the push is done.
    _askedWhileInFlight = true;
    if (_dirty) traceOnce('push skipped: a push is already running');
    return;
  }
  // TOLD TO STOP (19 Nov, the switch — appUpdate.ts): this version must not send
  // one more thing; the work stays on this device and goes up after the update.
  if (_sendingStopped?.()) { if (_dirty) traceOnce('push held: this version was told to stop sending — the work stays on this device until the update'); return; }
  // THE ACCOUNT IS FULL (#533): the server has said no, and every try would
  // upload the pictures again for the same no. The work is filed on the
  // device instead, and goes up by itself the moment space is freed.
  if (isStorageFull()) {
    if (_dirty) {
      traceOnce('push held: storage full — the work stays on this device until a project is deleted');
      _pendingSyncIds.add(cp.projectId);
      void noticeUnsent(cp.projectId, cp.name, withMemory(snapshotFromStore(cp.projectId, cp.name)), cp.projectId, false);
    }
    return;
  }
  if (_pullInFlight && !askedByTheFetch) { if (_dirty) traceOnce('push skipped: a fetch is running'); return; }
  if (_projectSwitchInFlight) { if (_dirty) traceOnce('push skipped: switching project'); return; }
  // A CHANGE MADE WHILE A SYNC WAS BEING APPLIED IS STILL A CHANGE (#517,
  // run 270). While a pull is applied — pictures fetched and all — every
  // store update is taken for the sync's own and not marked as work. A group
  // made in that window left "nothing to send" behind, and stayed on one
  // device. The settings memory knows a new or changed item by its content,
  // flag or no flag: ask it.
  if (!_dirty) {
    stampChangedSettings(cp.projectId);
    const settingsWaiting = settingsNeedPush();
    // ...AND THE SHOTS THE SAME WAY (#521): a drawing or text made in that
    // window is found by comparing the shot with what the server was given.
    const shotsWaiting = !settingsWaiting && !!_anyShotUnsent && _anyShotUnsent();
    if (!settingsWaiting && !shotsWaiting) return;            // nothing dirty, nothing to send
    trace(`  ${settingsWaiting ? 'settings' : 'a shot'} changed while a sync was being applied — sending`);
    markSomethingToSend();
  }
  const pid = cp.projectId;
  const forProject = openProjectToken();
  cloudSyncInFlight = true;
  const began = pushBegan();
  trace(`push start · online=${navigator.onLine}`);
  try {
    await _syncFn(pid);
    if (isAnotherProjectNow(forProject)) {
      trace(`  push of "${pid.slice(0, 8)}" came back after another project was opened — nothing of it is marked on the open one`);
      return;
    }
    trace('push OK');
    // WHAT THE SERVER NOW HAS IS WRITTEN TO THE DEVICE SOON, TOO (19 Nov, Roman's
    // iPhone 15:24–15:25: a photo, its push OK at 15:25:02, the app closed a few
    // seconds later — he had turned the phone, a fetch was running, the quiet two
    // seconds never came. The start at 15:25:12 found the photo on the card but no
    // word that it had been sent: "local frames not yet on the server: 1", the shot
    // pushed again and its picture uploaded A SECOND TIME, the first file left on
    // no card). The same short wait as the mark's, which nothing restarts.
    saveSoonForTheMark();

    // The server answered. Only now is the work known to be in the cloud, so
    // only now is it safe to drop the copy held on this device — and only the
    // work this push carried (#496).
    const more = pushSucceeded(began);
    const asked = _askedWhileInFlight;
    _askedWhileInFlight = false;
    if (more || asked) {
      if (!more) trace('  a push was asked for while this one was in the air — asking again');
      setTimeout(() => void flushSyncNow(), 300);
    }
    cp = { ...cp, lastSavedAt: Date.now(), dirty: more };
    _pendingSyncIds.delete(pid);
    // Clear both keys: a project saved to the cloud for the first time was
    // filed under its device-only id until it had a cloud id. Deleting a key
    // that is not there is harmless, and this only runs after confirmation.
    _unsentSince = null;                       // the run of failures is over
    forgetRetryFailures();                     // and so is the growing wait (#463)
    noteTheProjectIsAlive(pid);                // and it is plainly not deleted (#468)
    void markPendingUploaded(pid);
    void markPendingUploaded(_localId);
    hideOfflineBanner();
    emit();
  } catch (e: unknown) {
    const err = e as { status?: number; code?: string; message?: string };
    // (13 Dec: WHAT the server said, not only the number — a 400 is the server
    // refusing what was sent, and its answer names the place)
    trace(`push FAILED status=${err?.status ?? '(no response)'}${err?.status === 400 ? ` — the server refused what was sent: ${String(err?.code ?? '?')} · ${String(err?.message ?? '').slice(0, 120)}` : ''}`);
    // No answer at all is the one honest sign of being off — the browser's own
    // opinion is often wrong. Start watching for the connection to come back
    // (#298), so the check happens the moment it does.
    // (a step that was STOPPED for the open project is not a lost connection — 13 Nov)
    if (!err?.status && (err as { code?: string })?.code !== 'stopped') _watchForConnection?.();
    // THE STORE IS NOT THE PROJECT THAT WAS PUSHED (#524). Everything below
    // files "the unsent copy" from what the store holds NOW — and if another
    // project was put on screen while this push was in the air, that is the
    // other project's content under this project's name, with this project's
    // settings memory reading "deleted" for everything the new one lacks. A
    // copy like that, sent later, would wipe the project's groups, orders and
    // setups. The copy filed before the switch stands; nothing is filed here.
    if (cp.projectId !== pid || isAnotherProjectNow(forProject) || e instanceof AnotherProjectNow) {
      trace(`  the project changed while this push was in the air — not filing a copy of "${pid.slice(0, 8)}" from what is on screen now`);
      _pendingSyncIds.add(pid);
      return;
    }
    if (err?.status === 409 && _pullFn) {
      // 409 conflict: another device pushed since our last sync.
      // Pull to merge (our _dirtyFrameIds protect local changes),
      // then schedule a retry push with updated base_updated_at.
      cloudSyncInFlight = false; // release lock so pull can proceed
      try {
        // FORCED. An ordinary pull refuses while this device holds unsent
        // work — and after a 409 it always does, because the push that just
        // failed is that work. Push, refuse, retry, for ever. The 409 already
        // says the server is ahead, so taking its copy is the whole point.
        await _pullFn(true);
        // tryPullFromCloud calls clearDirtyState() after merge, but our
        // kept-local frames still need to be pushed. Re-mark dirty and
        // retry push quickly — base_updated_at is now up-to-date.
        _dirty = true;
        setTimeout(() => void flushSyncNow(), 500);
      } catch {
        _pendingSyncIds.add(pid);
        void noticeUnsent(pid, cp.name, withMemory(snapshotFromStore(pid, cp.name)), pid);
      }
      return; // skip the finally's cloudSyncInFlight = false (already cleared)
    }
    // Unsent. Keep this project's work under its own key so opening another
    // project cannot overwrite it, and so it survives closing the app. The work
    // is filed either way — including when the project is gone, because SAVE AS
    // NEW has to have something to save.
    _pendingSyncIds.add(pid);
    // STORAGE FULL (#533). Not an outage and not a deleted project: the server
    // said no because the account is at its limit. The work is filed on the
    // device without the "working offline" note (untrue), the user is told
    // once, and pushes wait until a project is deleted.
    if (err?.status === 413 && (e as { code?: string })?.code === 'storage_full') {
      void noticeUnsent(pid, cp.name, withMemory(snapshotFromStore(pid, cp.name)), pid, false);
      storageFullFromServer((e as { storage?: { used: number; limit: number; pending?: number } }).storage);
      return;
    }
    if (whatWentWrong(err?.status, (e as { code?: string })?.code) === 'gone') {
      // NOT an outage. No "you seem to be working offline" — that message was
      // untrue, and no amount of retrying will make this succeed (#465).
      void noticeUnsent(pid, cp.name, withMemory(snapshotFromStore(pid, cp.name)), pid, false);
      noteTheProjectIsGone(pid, goneForGood(err?.status, (e as { code?: string })?.code));
      return;
    }
    void noticeUnsent(pid, cp.name, withMemory(snapshotFromStore(pid, cp.name)), pid);
  } finally {
    cloudSyncInFlight = false;
  }
}

// ---------------------------------------------------------------------------
// Pending sync queue: projects whose flush failed (offline). Retried when
// the device comes back online.
// ---------------------------------------------------------------------------

const _pendingSyncIds = new Set<string>();
/** flushSyncNow was asked for while a push was running (A9). */
let _askedWhileInFlight = false;


/**
 * Told once per project, not on every failed attempt. The user needs to know
 * one thing: the work is safe on this device, and this is the device to open
 * the project on when there is a connection again.
 */
async function noticeUnsent(pid: string | null, name: string | null,
                            snapshot: ReturnType<typeof snapshotFromStore>,
                            key: string = pid ?? unsentKey(),
                            mayWarn = true): Promise<void> {
  // NEVER WHILE A PROJECT IS BEING OPENED (12 Nov 19:21, Roman's phone). In that
  // time the screen holds the NEW project's shots while "the open project" is
  // still the old one — here an unsaved one, with no place on the server. Its
  // ordinary "file my work on the device" ran in the middle and filed WF 7's 26
  // shots as that unsaved project's work; the new rule then made an "Untitled
  // 12 Nov 19:21" project for it and tried to send WF 7 into it (the server
  // refused the shots, #49). The project being left is filed BEFORE the opening
  // begins (fileOpenProjectAsUnsent); during it, nothing is.
  if (_projectSwitchInFlight) {
    traceOnce('  nothing is filed on the device while a project is being opened — what is on the screen is not the open project yet');
    return;
  }
  const firstTime = await savePending(key, pid, name, snapshot);

  // The work is filed either way. Whether to SAY anything is a separate
  // question — a dropped signal that recovers on the next action is not worth
  // interrupting for.
  if (!mayWarn || !firstTime) return;
  if (_unsentSince === null) _unsentSince = Date.now();
  if (Date.now() - _unsentSince < OFFLINE_NOTICE_DELAY_MS) return;

  await markPendingWarned(key);
  trace('  told the user: the device seems to be working offline (saves have not got through for 45 s)');
  const { showImportantNote } = await import('./modals');
  void showImportantNote(
    'IMPORTANT NOTE',
    'Your device seems to be working offline. Once THIS DEVICE is online again, ' +
    'open FRAMEHOW on THIS DEVICE and the project will upload to the cloud. ' +
    'Until then, your changes are not available on other devices.',
  );
}

/**
 * When the current run of failed saves began, or null if the last save worked.
 * The notice waits for this to pass OFFLINE_NOTICE_DELAY_MS, so a brief outage
 * that recovers on the next action is never mentioned.
 */
let _unsentSince: number | null = null;

/** How long the work must have been stuck before the user is told. Sits just
 *  past the retry cycle, so a retry has always been attempted and failed
 *  before the user is told — no warning about outages that clear themselves. */
const OFFLINE_NOTICE_DELAY_MS = 45_000;

/** How often the timer LOOKS. What it is allowed to do when it looks is
 *  decided by `timeToTryAgain` below — the wait grows while nothing is getting
 *  through, so a server that is down is not asked ninety times an hour (#463). */
const RETRY_INTERVAL_MS = 40_000;

/** How long to wait before trying again, and the remembering behind it. The
 *  rule itself lives in retryWait.ts, where the bench can drive it (#463). */
const _retryClock = makeRetryClock();
// Space freed (Delete now): go at once, not at the next timer tick (#533).
onStorageFreed(() => { forgetRetryFailures(); void retryPendingSyncs('now'); });

/** Anything that gets through puts the growing wait back to nothing. */
export function forgetRetryFailures(): void { _retryClock.succeeded(); }

/** Projects with unsent work found on the device, other than the open one. */
let _pendingOnDevice: Array<{ projectId: string | null; name: string | null; savedAt: number }> = [];

/** The device-only identity of the open project. */
export function localProjectId(): string { return _localId; }

/** Restore the identity a project had before the app was closed, so unsent
 *  work is not filed twice under two different keys. */
export function adoptLocalProjectId(id: string | undefined | null): void {
  if (id) _localId = id;
}

/** Does this device hold work of that project the server has not got yet?
 *  (16 Nov: a project was deleted from the list while its save was waiting.) */
export function hasUnsentWork(projectId: string): boolean {
  if (_pendingSyncIds.has(projectId)) return true;
  return cp.projectId === projectId && _dirty;
}

/** Unsent projects sitting on this device — shown in the project list. */
export function pendingOnDevice(): ReadonlyArray<{ projectId: string | null; name: string | null; savedAt: number }> {
  return _pendingOnDevice;
}

/**
 * Read back what the previous session could not send. The knowledge used to
 * live only in memory, so closing the app meant the app forgot there was
 * anything outstanding — the work stayed on the device but nothing ever tried
 * to send it again.
 */
async function restorePendingFromDevice(): Promise<void> {
  try {
    void sweepUploaded();                       // drop copies past their 24 hours
    const recs = (await listPending()).filter((r) => !isArchived(r));
    _pendingOnDevice = recs.map((r) => ({ projectId: r.projectId, name: r.name, savedAt: r.savedAt }));
    for (const r of recs) if (r.projectId) _pendingSyncIds.add(r.projectId);
    if (recs.length > 0) void retryPendingSyncs('now');
  } catch { /* nothing outstanding, or storage unavailable */ }
}

/**
 * `why` is the whole of the backoff rule.
 *
 *   'timer' — the background tick. It waits its turn, and the turn gets longer
 *             each time it fails.
 *   'now'   — something happened that the user can feel: the connection came
 *             back, or the app was just opened. Goes at once, and the growing
 *             wait is forgotten.
 */
/** The save reminder has been shown for the open project: from here on an
 *  unnamed project may go up under a provisional name (#524). */
let _saveOffered = false;
let _unnamedTraced = false;
const _saidOnce = new Map<string, string>();
/** One line per reason, again only when the wording changes. */
function sayOnce(key: string, line: string): void {
  if (_saidOnce.get(key) === line) return;
  _saidOnce.set(key, line);
  trace(line);
}
export function markSaveOffered(): void {
  if (_saveOffered) return;
  _saveOffered = true;
  void retryPendingSyncs('now');   // and go up now if there is signal, not at the timer's next tick
}

/** The connection is back — try now, not at the timer's next tick (#524). The
 *  browser's own "online" event never comes on the iPad; the watch that
 *  notices instead lives in accountFlow and asks here. */
export function retryNow(): void { void retryPendingSyncs('now'); }

/** THE START HAS THE PROJECT ON THE SCREEN — SEND WHAT IT STILL OWES, NOW (4 Dec, Roman's iPhone).
 *
 *  A drawing made with no signal, the app closed, then opened again with signal:
 *  nothing went up until he drew once more, 24 seconds later. The list of unsent
 *  copies is read when the app starts, and its "go now" came before the project
 *  was back in place — so it found no project to send and said nothing. The next
 *  try was the 40-second tick. Roman: "once you restart the app and there is
 *  connection, it should send the work."
 *
 *  Called by the start right after the open project is restored from the device.
 *  It waits until the list of unsent copies has been read, then goes at once. */
let _pendingRestored: Promise<void> | null = null;
export async function sendWhatTheStartOwes(): Promise<void> {
  try { await (_pendingRestored ?? Promise.resolve()); } catch { /* the list could not be read — the tick still tries */ }
  const pid = cp.projectId;
  if (!pid || !_pendingSyncIds.has(pid)) return;
  trace('start: this project has work the server has not got yet — sending it now, not at the next 40-second tick');
  // The start may still be holding saves or finishing a push of its own; the
  // retry then steps back without a word. So: ask, look whether it went, and
  // ask again a moment later — a dozen times at most, then the tick has it.
  for (let i = 0; i < 12; i++) {
    if (cp.projectId !== pid || !_pendingSyncIds.has(pid)) return;      // sent, or another project now
    if (!cloudSyncInFlight) {
      void retryPendingSyncs('now');
      if (cloudSyncInFlight) return;                                    // it is on its way
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  trace('start: the unsent work could not be sent in the first seconds — the 40-second tick carries on');
}

async function retryPendingSyncs(why: 'timer' | 'now' = 'timer'): Promise<void> {
  if (why === 'now') _retryClock.wokeUp();
  if (!_syncFn || !isLoggedIn() || !navigator.onLine) return;
  // A PROJECT MADE OFFLINE, ALONE, WENT UP ONLY WHEN SOMETHING ELSE WAS
  // WAITING TOO (#524). The list of failed pushes is what wakes this — and a
  // project that has never had a cloud id was never pushed, so it is not in
  // that list. With no other project's copy waiting, it sat on the device
  // until somebody pressed SAVE. Roman's FR 2 went up only because FR 1's
  // copy was waiting beside it.
  // NAMED OR NOT (#524). An unnamed project used to wait for its name — for
  // ever, if nobody pressed SAVE — and only the device held it. Roman: "named
  // or not named". Once the save reminder has been offered and waved away, it
  // goes up under a provisional name ("Untitled 18 Sep 12:40") and can be
  // renamed later like any project. Before the reminder, the name is still
  // the user's to give: the reminder comes after a minute of work.
  const unsavedWaiting = !cp.projectId && _dirty && (!!cp.name || _saveOffered) && !!_createAndSyncFn
    && useStore.getState().frames.length > 0;
  // SAY WHY AN UNNAMED PROJECT STAYS (#529) — once, not on every tick.
  if (!cp.projectId && _dirty && !cp.name && !_saveOffered && useStore.getState().frames.length > 0 && !_unnamedTraced) {
    _unnamedTraced = true;
    trace('an unnamed project waits: it goes up as "Untitled …" after a minute of work, or the moment it is named');
  }
  if (_pendingSyncIds.size === 0 && !unsavedWaiting) return;
  // The account is full (#533): asking again gets the same no. The retry
  // wakes the moment Delete now frees space (onStorageFreed → retryNow).
  if (isStorageFull()) return;
  // SAY WHY A WAITING PROJECT IS NOT CREATED (13 Oct, run 365): a named
  // project made offline sat on the device after a restart with nothing in
  // the log to read. Once per reason, not per tick.
  if (cloudSyncInFlight || _projectSwitchInFlight || _localSavesHeld) {
    if (unsavedWaiting) sayOnce('held', `retry: "${cp.name}" waits to be created — held (push in flight=${cloudSyncInFlight}, switching=${_projectSwitchInFlight}, saves held=${_localSavesHeld})`);
    return;
  }
  if (why === 'timer' && !_retryClock.mayTry(Date.now())) {
    if (unsavedWaiting) sayOnce('wait', `retry: "${cp.name}" waits to be created — not yet time (wait ${Math.round(_retryClock.waitNow() / 1000)}s)`);
    return;
  }
  _retryClock.tried(Date.now());
  // Made offline and never uploaded: it needs creating on the server first.
  // Only when it already has a name — otherwise saving would have to stop and
  // ask for one, and this runs in the background.
  if (unsavedWaiting) {
    if (!cp.name) {
      const provisional = provisionalName();
      trace(`unnamed project going up as "${provisional}" — rename it any time`);
      setProjectName(provisional);
    }
    trace(`retry: creating "${cp.name}" on the server (${why})`);
    cloudSyncInFlight = true;
    _retryIsCreating = true;
    try {
      await _createAndSyncFn!();
      _retryClock.succeeded();
      trace(`retry: "${cp.name}" ${cp.projectId ? 'is on the server' : 'was NOT created — the save returned without an id'}`);
    } catch (e) {
      _retryClock.failed();   /* still unreachable — the device copy stays put */
      trace(`retry: creating "${cp.name}" FAILED (${(e as { status?: number })?.status ?? 'no response'}) · trying again in ${Math.round(_retryClock.waitNow() / 1000)}s`);
    }
    finally { cloudSyncInFlight = false; _retryIsCreating = false; }
    return;
  }

  const currentPid = cp.projectId;
  // A project the server does not have is not coming back by asking again.
  if (currentPid && _goneProjectIds.has(currentPid)) return;
  if (_sendingStopped?.()) return;             // told to stop sending (the switch, 19 Nov)
  // A SHOT THE SERVER NEVER GOT IS STILL TO SEND (#533, run 312). A push
  // refused for storage, then a pull a second later: the pull gave the shot's
  // record to the server's copy and cleared the flag, while the per-version
  // merge rightly KEPT the picture only this device holds. Space freed, the
  // retry saw "nothing to send" and the picture sat on the device. The
  // ordinary push already asks the shots themselves (#521); so does this.
  if (currentPid && _pendingSyncIds.has(currentPid) && !_dirty && _anyShotUnsent && _anyShotUnsent()) {
    trace('retry: a shot differs from what the server was given — sending');
    markSomethingToSend();
  }
  if (currentPid && _pendingSyncIds.has(currentPid) && _dirty) {
    // Success below is the server's answer, not the browser's opinion.
    cloudSyncInFlight = true;
    const began = pushBegan();
    const forProject = openProjectToken();
    trace('retry push start');
    try {
      await _syncFn(currentPid);
      if (isAnotherProjectNow(forProject)) { trace('  retry push came back after another project was opened — nothing marked'); return; }
      trace('retry push OK');
      forgetRetryFailures();
      noteTheProjectIsAlive(currentPid);
      const more = pushSucceeded(began);          // #496
      if (more) setTimeout(() => void flushSyncNow(), 300);
      cp = { ...cp, lastSavedAt: Date.now(), dirty: more };
      _pendingSyncIds.delete(currentPid);
      void markPendingUploaded(currentPid);
      _pendingOnDevice = _pendingOnDevice.filter((p) => p.projectId !== currentPid);
      hideOfflineBanner();
      emit();
    } catch (e) {
      if (e instanceof AnotherProjectNow || isAnotherProjectNow(forProject)) return;   // not this project's failure to count
      const st = (e as { status?: number })?.status;
      const stCode = (e as { code?: string })?.code;
      if (whatWentWrong(st, stCode) === 'gone') {
        // The status is READ, never typed in. It said 404 for two builds after
        // the rule moved to 410, so the log was telling a story of its own (#474).
        trace(`retry push FAILED status=${st ?? '(no response)'} — the project is not on the server`);
        noteTheProjectIsGone(currentPid, goneForGood(st, stCode));
      } else {
        _retryClock.failed();
        trace(`retry push FAILED status=${st ?? '(no response)'}`
          + (st === 400 ? ` — the server refused what was sent: ${String(stCode ?? '?')} · ${String((e as { message?: string })?.message ?? '').slice(0, 120)}` : '')
          + ` · trying again in ${Math.round(_retryClock.waitNow() / 1000)}s`);
      }
    } finally {
      cloudSyncInFlight = false;
    }
  }
}

let _retryIsCreating = false;
/** The retry is creating the open project right now — the "push in flight"
 *  flag is its own, not another save to wait for (12 Nov: saveNow waited its
 *  full fifteen seconds for itself every time an Untitled project went up). */
export function retryIsCreating(): boolean { return _retryIsCreating; }

/**
 * THE PROJECT BEING LEFT IS FILED ON THE DEVICE, NOW (12 Nov). Called before
 * another project is put on the screen while this one's save is still going
 * up: whatever that save does not get through is on the device under this
 * project's own name, and goes up from there as unsent work always does.
 */
export async function fileOpenProjectAsUnsent(): Promise<void> {
  if (useStore.getState().frames.length === 0) return;
  trace(`  the project being left is filed on this device first ("${cp.name ?? 'unnamed'}")`);
  // with its memory up to this second: what changed and when (the autosave
  // that would have noted it may be two seconds away)
  stampChangedSettings(cp.projectId);
  stampChangedContent(cp.projectId);
  await noticeUnsent(cp.projectId, cp.name, withMemory(snapshotFromStore(cp.projectId, cp.name)), unsentKey(), false);
}

/** True when the push-sync is actively syncing to cloud. */
export function isPushInFlight(): boolean {
  return cloudSyncInFlight;
}

/** Block/unblock cloud sync from outside (used by saveNow). */
export function setCloudSyncInFlight(v: boolean): void {
  cloudSyncInFlight = v;
}

/** True when a pull (load from cloud) is in progress, or the last pull failed to load all images. */
export function isLoadInFlight(): boolean {
  return _pullInFlight || _projectSwitchInFlight || _pullIncomplete;
}
/** Which of the three it is — for the log, never for a decision. */
export function loadInFlightWhy(): string {
  return [_pullInFlight && 'pull in flight', _projectSwitchInFlight && 'switching project', _pullIncomplete && 'last pull incomplete']
    .filter(Boolean).join(', ') || 'nothing';
}

function scheduleAutosave(): void {
  if (autosaveTimer !== null) clearTimeout(autosaveTimer);
  autosaveTimer = window.setTimeout(runAutosave, AUTOSAVE_DEBOUNCE_MS);
}
/** Asked before anything is sent: has this version been told to stop? (the
 *  switch, 19 Nov — the answer lives in appUpdate.ts) */
let _sendingStopped: (() => boolean) | null = null;
export function registerSendingStopped(fn: () => boolean): void { _sendingStopped = fn; }
export function sendingStopped(): boolean { return !!_sendingStopped?.(); }

/** The mark of what was taken from the server has moved and nothing on the
 *  screen has (the device's own save came back as "nothing new"): the save on
 *  this device is written again, so the mark is in it (13 Nov). */
/* …AND WRITTEN SOON WHATEVER THE HANDS DO (19 Nov, job 4 item 9 — Roman's iPhone,
   15:21–15:22: three starts in a row said "holds everything the server had up to
   15:03:30", each fetched the same 49 rows again and rebuilt the storyboard from
   them — "pull: remote is newer" at every start). The mark went into the ordinary
   save, which waits for two seconds with NO change at all and starts waiting again
   at every touch: someone who keeps working, or puts the app away a few seconds
   after a fetch, never got it written (the one start that was left alone for two
   seconds did: "saving: 18 frame(s)…" at 15:22:05). So the mark has its own short
   wait that nothing restarts: 0.8 s after the fetch the save is written; while a
   fetch or a stand-in is still busy it looks again every half second, for 15 s. */
let _markTimer: number | null = null;
export function saveSoonForTheMark(): void {
  scheduleAutosave();
  if (_markTimer !== null) return;                 // one is on its way already
  let tries = 0;
  const go = (): void => {
    _markTimer = null;
    if (_pullInFlight || _projectSwitchInFlight || _localSavesHeld || _autosaveInFlight) {
      if (tries++ < 30) _markTimer = window.setTimeout(go, 500);
      return;
    }
    trace('  what the server has is written to the device now (not waiting for a quiet two seconds)');
    void saveLocalNow();
  };
  _markTimer = window.setTimeout(go, 800);
}

/**
 * Save to this device NOW, without waiting out the two-second pause (#269).
 *
 * The local save is debounced, and the timer is restarted by every change — so
 * anything done in the last couple of seconds exists only in memory. Putting the
 * app away then threw it out: rename a NEEDS category on an offline iPad, swipe
 * the app closed, and the rename was never written anywhere. The only copy went
 * with it.
 */
export async function saveLocalNow(): Promise<void> {
  if (autosaveTimer !== null) { clearTimeout(autosaveTimer); autosaveTimer = null; }
  await runAutosave();
}

/**
 * THE MEMORY RIDES WITH THE COPY (#522). A snapshot of the project alone —
 * frames, versions, settings — says nothing about WHEN each thing changed or
 * what the server already has. The local autosave has always added that;
 * the unsent copies filed for a project that could not be sent did not, so
 * whoever pushed such a copy later sent everything aged zero and lost to any
 * dated copy on the server. One place adds it now, for both.
 */
export function withMemory(snap: ReturnType<typeof snapshotFromStore>): ReturnType<typeof snapshotFromStore> {
  snap.localId = _localId;
  snap.dirtyFrameIds = [..._dirtyFrameIds];
  if (_fingerprintsOut) snap.pushedFingerprints = _fingerprintsOut();
  snap.settingStamps = exportSettingStamps();
  snap.contentStamps = exportChangeStamps();
  if (_tombstonesOut) snap.pendingTombstones = _tombstonesOut();
  if (_heardAtOut) snap.heardAt = _heardAtOut();
  return snap;
}

let _autosaveInFlight = false;
/**
 * NOT WHILE ANOTHER PROJECT'S COPY IS STANDING IN (#523). While an unsent copy
 * of another project is put in place to be sent, the store holds THAT project
 * — and the local save writes whatever the store holds as "the open project".
 * Two seconds into the upload it would have written the copy over the open
 * project's own save, and the next start would have opened the wrong one.
 */
let _localSavesHeld = false;
/** ...and no timer-driven push or retry either: they read "the open project"
 *  and would push the stand-in, or create it, on their own account. Explicit
 *  calls (the fetch's own flush, the upload's push) are not held. */
export function standInForAnotherProject(on: boolean, saveAfter = true): void {
  _localSavesHeld = on;
  if (on) return;
  if (saveAfter) { scheduleAutosave(); return; }
  // AT START (12 Oct, run 364): the store was just emptied and the open project
  // is restored next. A save already waiting from the reset would write an
  // empty project — or clear the device's save — if it fired before the
  // restore landed. Nothing here is ours to save: the timer is dropped.
  if (autosaveTimer !== null) { clearTimeout(autosaveTimer); autosaveTimer = null; }
}
export function isStandingIn(): boolean { return _localSavesHeld; }
/** Told after every save that reached the server (a push, a pull's mark, or
 *  SAVE) — the moment to look for unsent copies of OTHER projects (#523). */
let _afterSaved: (() => void) | null = null;
export function registerAfterSaved(fn: () => void): void { _afterSaved = fn; }

async function runAutosave(): Promise<void> {
  autosaveTimer = null;
  if (_autosaveInFlight) return;              // Don't overlap heavy IDB writes
  if (_pullInFlight || _projectSwitchInFlight || _localSavesHeld) {
    scheduleAutosave();
    return;
  }
  _autosaveInFlight = true;
  try {
    // Stamp any settings that changed since the last look. Done HERE, on the
    // local save, so the stamp is the time of the change — stamping at push
    // time would make every offline change look newest and win everything.
    stampChangedSettings(cp.projectId);
    stampChangedContent(cp.projectId);
    const _gatherFrom = performance.now();
    const snap = snapshotFromStore(cp.projectId, cp.name);
    markWork('device save: gathering the project', _gatherFrom);
    snap.localId = _localId;   // survives restarts, so the key stays the same
    // Which frames are still unconfirmed. Without this a pull after a restart
    // sees everything as clean and replaces local work with the cloud copy.
    snap.dirtyFrameIds = [..._dirtyFrameIds];
    // Remember what the server already has, so reopening the app does not push
    // the entire project again.
    if (_fingerprintsOut) snap.pushedFingerprints = _fingerprintsOut();
    // Say how much memory is going into the save. An iPad came back from a
    // restart with NOTHING remembered about the server and, by the old rule,
    // read that as a brand new project (#300). Whether the save was empty or
    // the load lost it, this line and the one at boot tell us which.
    // Count FRAMES, not entries. The server's timestamps ride along in the same
    // record under a reserved name (see exportPushedFingerprints), so counting
    // keys reported one frame more than the project has — a six-frame project
    // saying "7 frame(s) remembered", every time, for no reason. The line is
    // read to decide whether a restart lost its memory, so it has to be exact.
    const remembered = Object.keys(snap.pushedFingerprints ?? {})
      .filter((k) => k !== '__serverTimes').length;
    if (remembered !== _lastRememberedTraced) {
      _lastRememberedTraced = remembered;
      trace(`  saving: ${remembered} frame(s) remembered as matching the server`);
    }
    // When each setting last changed, so a restart does not forget and start
    // claiming everything is new.
    snap.settingStamps = exportSettingStamps();
    snap.contentStamps = exportChangeStamps();
    // Deletions this device has made and not yet sent. Without these a frame
    // deleted offline came back on the next pull (#327).
    if (_tombstonesOut) snap.pendingTombstones = _tombstonesOut();
    // When the server last answered. Saved so that reopening the app can ask
    // for changes only, instead of the whole project (#284).
    if (_heardAtOut) snap.heardAt = _heardAtOut();
    if (snap.frames.length === 0 && cp.name === null) {
      await clearSnapshot();
      return;
    }
    const saveFrom = Date.now();
    const _handFrom = performance.now();
    const _saving = saveSnapshot(snap);
    markWork('device save: handing it to the storage', _handFrom);
    await _saving;
    if (Date.now() - saveFrom > 150) trace(`  save on this device took ${Date.now() - saveFrom} ms`);
    _deviceSaveFailed = 0;
    // A SAVE THAT HAD TO BE WRITTEN WHOLE IS DONE AGAIN, the light way, without
    // waiting for the next change: after 10 s, 30 s, 90 s — then the next change
    // does it.
    if (lastSaveWasWhole()) {
      if (_wholeAgain < 3) window.setTimeout(() => scheduleAutosave(), [10_000, 30_000, 90_000][_wholeAgain++]);
    } else _wholeAgain = 0;
  } catch (e) {
    console.warn('[currentProject] autosave failed', e);
    trace(`  SAVE ON THIS DEVICE FAILED (${++_deviceSaveFailed}) — ${(e as Error)?.name ?? ''} ${String((e as Error)?.message ?? e)}`);
    // A local save failing is the one way work can disappear without anyone
    // noticing — almost always because the device has no room left. Say so.
    // ONE MORE TRY FIRST when it is not a matter of room (11 Nov): iOS closes
    // the database behind the app (camera on top, app in the background) and
    // the very next save works. Only a THIRD failure in a row is told (Roman's
    // phone, 19:40: two failed 3 s apart while iOS restarted its storage, the
    // next one worked — and the box had already said "not saved").
    const noRoom = e instanceof DOMException && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    if (noRoom || _deviceSaveFailed >= 3) void reportStorageFailure(e);
    else scheduleAutosave();
  } finally {
    _autosaveInFlight = false;
  }
}

let _storageWarned = false;
let _deviceSaveFailed = 0;
let _wholeAgain = 0;

/** Tell the user once that saving on this device has stopped working. */
async function reportStorageFailure(e: unknown): Promise<void> {
  if (_storageWarned) return;
  _storageWarned = true;
  const quotaish = e instanceof DOMException &&
    (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED');
  const { showImportantNote } = await import('./modals');
  void showImportantNote(
    'COULD NOT SAVE ON THIS DEVICE',
    quotaish
      ? 'This iPad has no room left for Framehow, so your latest changes are ' +
        'NOT saved. Connect to the internet so your work can upload, or free ' +
        'up space on the device before carrying on.'
      : 'Your latest changes could not be saved on this device. Connect to the ' +
        'internet so your work can upload to the cloud.',
  );
}

/**
 * Warn while there is still room, rather than at the moment a save fails.
 * Checked at startup and whenever the connection drops — the points where a
 * long offline stretch is about to begin.
 */
export async function checkStorageHeadroom(): Promise<void> {
  if (_storageWarned) return;
  const est = await storageEstimate();
  if (!est || !est.quota) return;
  if (est.usage / est.quota < 0.8) return;
  _storageWarned = true;
  const leftMb = Math.max(0, Math.round((est.quota - est.usage) / 1024 / 1024));
  const { showImportantNote } = await import('./modals');
  void showImportantNote(
    'RUNNING OUT OF SPACE',
    `Framehow has used 80% of the space this iPad allows — about ${leftMb} MB left. ` +
    'Connect to internet so your work can upload, or free up space on the iPad.',
  );
}

// ---------------------------------------------------------------------------
// Cloud sync push — triggered by debounce timer or flush.
// ---------------------------------------------------------------------------

async function runCloudSync(): Promise<void> {
  if (!_syncFn) return;
  if (!cp.projectId) return;
  if (!isLoggedIn()) return;
  if (cloudSyncInFlight) return;
  if (_pullInFlight) return;
  if (_projectSwitchInFlight) return;
  if (_localSavesHeld) return;               // another project's copy stands in (#523)
  if (!_dirty) return;

  cloudSyncInFlight = true;
  const began = pushBegan();
  try {
    await _syncFn(cp.projectId);

    const more = pushSucceeded(began);            // #496
    if (more) setTimeout(() => void flushSyncNow(), 300);
    cp = { ...cp, lastSavedAt: Date.now(), dirty: more };
    hideOfflineBanner();
    emit();
  } catch (e: any) {
    console.warn('[sync] push failed', e);
    if (e?.status === 409 && _pullFn) {
      // Conflict (409) — pull first, then user can push
      try { await _pullFn(true); } catch { /* pull handles its own errors */ }
    } else if (!navigator.onLine || (e instanceof TypeError)) {
      showOfflineBanner();
    }
  } finally {
    cloudSyncInFlight = false;
  }
}

// ---------------------------------------------------------------------------
// Offline banner
// ---------------------------------------------------------------------------

const OFFLINE_COOLDOWN_MS = 15 * 60 * 1000;
let offlineBanner: HTMLElement | null = null;
let isOffline = false;
let offlineDismissedAt = 0;

function showOfflineBanner(): void {
  if (isOffline) return;
  if (Date.now() - offlineDismissedAt < OFFLINE_COOLDOWN_MS) return;
  isOffline = true;
  if (!offlineBanner) {
    offlineBanner = document.createElement('div');
    offlineBanner.id = 'offlineBanner';
    offlineBanner.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:99999;' +
      'background:#d52632;color:#fff;text-align:center;' +
      'padding:8px 40px 8px 12px;font-size:13px;font-weight:500;' +
      'box-shadow:0 2px 8px rgba(0,0,0,0.3);';
    offlineBanner.innerHTML =
      'Offline — changes saved on this device only' +
      '<button style="position:absolute;right:8px;top:50%;transform:translateY(-50%);' +
      'background:none;border:none;color:#fff;font-size:18px;cursor:pointer;' +
      'padding:4px 8px;line-height:1;" id="offlineDismiss">×</button>';
    document.body.appendChild(offlineBanner);
    offlineBanner.querySelector('#offlineDismiss')!.addEventListener('click', dismissOfflineBanner);
  }
  offlineBanner.style.display = 'block';

  // It holds for five seconds so it is actually read — a tap during that time
  // does nothing to it. After that, tapping anywhere gets rid of it; the × is
  // easy to miss on a tablet. It stays gone for the cooldown, or until the
  // next time a save cannot get through.
  const onAnyTap = () => {
    document.removeEventListener('pointerdown', onAnyTap, true);
    dismissOfflineBanner();
  };
  window.setTimeout(() => document.addEventListener('pointerdown', onAnyTap, true), 5000);
}

function dismissOfflineBanner(): void {
  offlineDismissedAt = Date.now();
  isOffline = false;
  if (offlineBanner) offlineBanner.style.display = 'none';
}

function hideOfflineBanner(): void {
  if (!isOffline) return;
  isOffline = false;
  offlineDismissedAt = 0;
  if (offlineBanner) offlineBanner.style.display = 'none';
}

/**
 * Start the autosave and cloud-sync systems. Call once at app boot.
 *
 * IDB autosave: triggered by zustand subscriber.
 * Cloud sync: action-complete — pushes at the end of each discrete user action
 * via flushSyncNow(). A 30s safety-net timer catches anything missed.
 * System actions are wrapped to prevent false positives.
 */
/**
 * THE SCREEN'S OWN STATE IS NOT WORK (25 Oct, Roman's phone log). The store
 * holds the project AND the screen: which card is centred, whether the bars
 * are hiding on a scroll, which card is lit after a swipe. A scroll on the
 * phone wrote the bars' guard while a push was in the air, and that counted
 * as "something changed — sending again": every photo went up two or three
 * times. So a store change counts as work only if something OUTSIDE this list
 * changed — and a write that changed nothing by reference never counts.
 * Anything not listed here still counts (the safe side).
 */
const SCREEN_ONLY = new Set<string>([
  'scrollHideGuard', 'centerFid', 'swipeHighlightFid', 'ovExpandedFid', 'overviewAction',
  'drawingInProgress', 'drawSuppressClick', 'fsOverlayActive', 'currentViewMode', 'activeStrips',
  'layoutMode', 'crossCompare', 'crossCompareStrip', 'activeTab', 'stripActiveTab', 'stripCrossCompare',
  'floorActiveTab', 'floorCrossCompare', 'refsActiveTab', 'refsCrossCompare', 'drawActive', 'showText',
  'reorderFid', 'verReorderFid', 'verReorderStrip', 'verSlideDir', 'imgTarget', 'mainImgTarget',
  'setupMode', 'setupEditing', 'sortMode', 'scribbleMode', 'sortEditingId', 'needsStripVisible',
  'notesStripVisible', 'swipeHintShown', 'activeGroupId', 'activeSetupId', 'drawColor', 'penColor',
  'drawWidth', 'drawEraser', 'prevFrameState', 'stripPrevFrameState', 'floorPrevFrameState', 'refsPrevFrameState',
  'stripClipboard',
]);
function isWork(s: object, prev: object): boolean {
  for (const k of Object.keys(s) as (keyof typeof s)[]) {
    if (s[k] === prev[k]) continue;
    if (typeof s[k] === 'function') continue;
    if (!SCREEN_ONLY.has(k)) return true;
  }
  return false;   // only screen state moved, or nothing by reference
}

export function startAutosave(): void {
  // Zustand subscriber: schedule IDB autosave + detect user changes.
  // Also tracks WHICH frames changed so the pull-merge logic can keep
  // dirty local frames instead of blindly overwriting them with cloud data.
  let _prevFrameRefs = new Map<number, object>(); // frame.id → frame object ref
  let _prevStripVerRefs = new Map<string, object>(); // "strip:fid" → versions array ref
  useStore.subscribe((s, prev) => {
    scheduleAutosave();
    // Only mark dirty when a USER (not system) action changes the store
    if (!_isSystemAction && isWork(s, prev)) {
      _dirty = true;
      _changeSerial++;
      // WHAT CHANGED WHILE A PUSH WAS IN THE AIR (25 Oct): the next push says
      // "sending again" because of this — the log says which part moved.
      if (cloudSyncInFlight) {
        const keys = (Object.keys(s) as (keyof typeof s)[]).filter((k) => s[k] !== prev[k] && typeof s[k] !== 'function');
        trace(`  changed during the push: ${keys.join(', ')}`);
      }
      // Track which frames changed — wrapped in try/catch so the safety-net
      // timer is ALWAYS reached even if the tracking logic has an edge-case error.
      try {
        for (const f of s.frames) {
          if (!f.serverFrameId) continue;
          if (_prevFrameRefs.get(f.id) !== f) _dirtyFrameIds.add(f.serverFrameId);
          for (const strip of ['ver', 'floor', 'refs'] as const) {
            const curVers = s.stripVersions[strip]?.[f.id];
            if (_prevStripVerRefs.get(`${strip}:${f.id}`) !== curVers) {
              _dirtyFrameIds.add(f.serverFrameId);
            }
          }
        }
      } catch { /* tracking is best-effort — sync must never break */ }
      scheduleSyncSafetyNet();
    }
    // ALWAYS update refs — including after system actions (pulls, loads) —
    // so the next user action only marks actually-changed frames as dirty.
    try {
      _prevFrameRefs = new Map(s.frames.map((f) => [f.id, f]));
      const newRefs = new Map<string, object>();
      for (const strip of ['ver', 'floor', 'refs'] as const) {
        const m = s.stripVersions[strip];
        if (m) for (const fid of Object.keys(m)) newRefs.set(`${strip}:${fid}`, m[+fid]);
      }
      _prevStripVerRefs = newRefs;
    } catch { /* best-effort */ }
  });

  // The app is being put away. Two different things have to happen, in this
  // order, and only the first one works without a network:
  //   1. write to this device, so nothing is lost if it is closed or swiped away
  //   2. send to the server, so the other device can see it
  // Only the second used to happen. Offline, that meant losing the work (#269).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    void saveLocalNow();
    if (_dirty && cp.projectId) void flushSyncNow();
  });
  // On iOS a home-screen app is hidden before it can be swiped away, so the
  // handler above usually runs first. pagehide is the belt to that braces.
  window.addEventListener('pagehide', () => { void saveLocalNow(); });

  // Listen for browser online/offline events. The browser saying "online" only
  // means a network exists — hotel wifi and captive portals claim it while
  // nothing gets through — so it is a hint to try, never proof of success.
  window.addEventListener('offline', () => { showOfflineBanner(); void checkStorageHeadroom(); });
  // AT ONCE, and the growing wait is forgotten — a device that earned a
  // five-minute wait while the wifi was off must not sit through it once the
  // wifi is back (#463).
  window.addEventListener('online', () => { void retryPendingSyncs('now'); });

  // Anything the server has not confirmed is retried on startup and then at
  // intervals, because the browser's online event may never arrive (the app
  // can simply be reopened later, already connected).
  _pendingRestored = restorePendingFromDevice();
  void checkStorageHeadroom();
  window.setInterval(() => { void retryPendingSyncs(); }, RETRY_INTERVAL_MS);

}

